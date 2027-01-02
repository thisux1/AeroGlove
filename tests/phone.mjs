// A physical phone, held in the usual ways, flying the real firmware through sim/phone.js.
import { Course } from '../sim/course.js'
import { PhoneImu } from '../sim/phone.js'
import { Pilot } from './pilot.mjs'

const RAD = Math.PI / 180
const G = 9.80665
const mul = (a, b) => a.map(row => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)))
const transpose = m => m[0].map((_, j) => m.map(row => row[j]))
const around = ([x, y, z], angle) => {
  const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD), t = 1 - c
  return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c]]
}
const apply = (m, v) => m.map(row => row.reduce((s, x, k) => s + x * v[k], 0))

function rotation(roll, pitch, yaw) {
  const [cr, sr, cp, sp, cy, sy] = [roll, pitch, yaw].flatMap(d => [Math.cos(d * RAD), Math.sin(d * RAD)])
  return mul(mul([[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]], [[cp, 0, sp], [0, 1, 0], [-sp, 0, cp]]),
    [[1, 0, 0], [0, cr, -sr], [0, sr, cr]])
}

// Columns: the phone's x, y, z in the world (x forward, y left, z up).
function grip(screenAngle, elevation) {
  const c = Math.cos(elevation * RAD), s = Math.sin(elevation * RAD)
  const top = [c, 0, s], out = [-s, 0, c], right = [0, -1, 0]
  const ct = Math.cos(screenAngle * RAD), st = Math.sin(screenAngle * RAD)
  const y = top.map((v, i) => ct * v - st * right[i])
  const x = top.map((v, i) => st * v + ct * right[i])
  return transpose([x, y, out])
}

export class Phone {
  /** With `wheel` a roll is a turn around the middle of the screen, as of a steering wheel. */
  constructor({ screenAngle = 0, elevation = 45, ios = false, gyro = true, tremor = 1, wheel = false }) {
    Object.assign(this, { grip: grip(screenAngle, elevation), ios, gyro, tremor })
    this.axle = wheel ? [Math.sin(elevation * RAD), 0, -Math.cos(elevation * RAD)] : null // into the screen
    this.angles = [0, 0, 0]
    this.target = [0, 0, 0]
    this.t = 0
    this.flickAt = Infinity
  }

  pose(t) {
    // Physiological tremor: around 9 Hz, a few degrees per second.
    const shake = [0, 2, 4].map(phase => this.tremor * 0.045 * Math.sin(2 * Math.PI * 9 * t + phase))
    const [roll, pitch, yaw] = this.angles.map((a, i) => a + shake[i])
    return mul(this.axle ? mul(rotation(0, pitch, yaw), around(this.axle, roll)) : rotation(roll, pitch, yaw), this.grip)
  }

  /** Move for one 60 Hz period and return the two events a browser would fire. */
  step(dt = 1 / 60) {
    const before = this.pose(this.t)
    this.angles = this.angles.map((a, i) => a + (this.target[i] - a) * (1 - Math.exp(-10 * dt)))
    this.t += dt
    const now = this.pose(this.t)
    const spin = mul(transpose(before), now)
    const rate = [spin[2][1] - spin[1][2], spin[0][2] - spin[2][0], spin[1][0] - spin[0][1]].map(v => v / 2 / dt / RAD)
    const since = this.t - this.flickAt
    const lift = since < 0 || since > 0.2 ? 0 : since < 0.1 ? 1.5 : -1.5
    const up = apply(transpose(now), [0, 0, 1])
    const sign = this.ios ? -1 : 1
    const [x, y, z] = up.map(v => v * (1 + lift) * G * sign)
    return {
      orientation: { alpha: 0, beta: Math.asin(up[1]) / RAD, gamma: Math.atan2(-up[0], up[2]) / RAD },
      motion: {
        accelerationIncludingGravity: { x, y, z },
        rotationRate: this.gyro ? { alpha: rate[0], beta: rate[1], gamma: rate[2] } : { alpha: null, beta: null, gamma: null },
      },
    }
  }
}

function check(ok, what) {
  if (!ok) throw new Error(`phone: ${what}`)
}

export function flyWithPhone(page, options) {
  const phone = new Phone(options)
  const imu = new PhoneImu()
  imu.settle(options.screenAngle ?? 0)
  let state = null, owed = 0, started = false
  const run = (seconds, turn = 0) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      const { orientation, motion } = phone.step()
      if (options.orientation !== false) imu.onOrientation(orientation)
      imu.onMotion(motion, phone.t * 1000)
      if (!imu.ready) continue
      if (!started) {
        page.start('espnow', 1)
        started = true
      }
      owed += 100 / 60
      const ticks = Math.floor(owed)
      owed -= ticks
      const hand = imu.read(1 / 60, turn)
      if (imu.hasGyro) page.motion(...hand.imu)
      state = JSON.parse(page.frame(ticks, hand.roll, hand.pitch, hand.yaw, false, false, false))
    }
    return state
  }
  const near = (got, want) => got.every((v, i) => want[i] === 0 ? v === 0 : Math.sign(v) === want[i] && Math.abs(v) > 25)
  const expect = (what, seconds, want, turn) => {
    const { sent } = run(seconds, turn)
    check(near(sent.slice(0, 3), want), `${what}: sticks ${sent}, wanted signs ${want}`)
  }

  check(run(3).ready, 'the firmware never finished calibrating')
  expect('level', 0.5, [0, 0, 0])
  if (options.gyro !== false) {
    phone.flickAt = phone.t
    check(run(1).state === 'flying', 'a flick did not take off')
  }
  for (const [what, target, want] of [
    ['tilt forward', [0, 20, 0], [0, 1, 0]],
    ['tilt back', [0, -20, 0], [0, -1, 0]],
    ['tilt right', [20, 0, 0], [1, 0, 0]],
    ['tilt left', [-20, 0, 0], [-1, 0, 0]],
  ]) {
    phone.target = target
    expect(what, 1.2, want)
    check(Math.abs(state.estimate[0] - target[0]) < 2.5 && Math.abs(state.estimate[1] - target[1]) < 2.5,
      `${what}: the firmware estimated ${state.estimate}, the phone is at ${target}`)
    phone.target = [0, 0, 0]
    expect('level again', 1.2, [0, 0, 0])
  }
  if (options.gyro !== false) {
    phone.target = [0, 0, -40]
    expect('turn clockwise', 0.12, [0, 0, 1])
    run(1)
  }
  expect('swipe to the right', 0.4, [0, 0, 1], -80)
}

/**
 * Forward and sideways together is a curve; sideways alone is not. Neither is undone by levelling
 * the phone again, also when it is held like a steering wheel.
 */
export function leanIntoCurves(page, options) {
  const phone = new Phone({ screenAngle: 90, elevation: 50, ...options }), imu = new PhoneImu()
  imu.settle(90)
  let state = null
  const run = seconds => {
    for (let i = 0; i < seconds * 50; i++) {
      const { orientation, motion } = phone.step(1 / 50)
      imu.onOrientation(orientation)
      imu.onMotion(motion, phone.t * 1000)
      if (!imu.ready) continue
      if (!state) page.start('espnow', 1)
      const hand = imu.read(1 / 50)
      page.motion(...hand.imu)
      state = JSON.parse(page.frame(2, hand.roll, hand.pitch, hand.yaw, false, false, false))
    }
    return state
  }
  run(4)
  phone.flickAt = phone.t
  run(3)
  const turned = (target, seconds) => {
    phone.target = target
    const before = state.heading
    return (run(seconds).heading - before + 540) % 360 - 180
  }
  check(state.state === 'flying' && Math.abs(turned([0, 0, 0], 2)) < 2, 'turns with a level hand')
  const swung = turned([18, 0, 0], 0.5)
  check(Math.abs(swung) < 3, `the nose swings ${swung} when it should slide sideways`)
  turned([0, 0, 0], 1)
  const wrist = turned([0, 0, -60], 1)
  check(wrist > 20, `a turn of the whole phone only turned ${wrist}`)
  turned([0, 0, -60], 0.5)
  const against = turned([24, 0, -35], 1)
  check(phone.axle || against < -7, `turning left while leaning right turned ${against}`)
  turned([0, 0, -60], 1)
  const right = turned([18, 15, -60], 1.5), back = turned([0, 0, -60], 1), left = turned([-18, 15, -60], 3)
  check(back > -1, `levelling after the curve turned ${back}`)
  check(right > 25 && Math.sign(left) === -Math.sign(right), `a curve to the right turned ${right}, to the left ${left}`)
  return [right, left]
}

/**
 * A whole lap through the hoops, steered only by moving the phone and by two buttons. `crash`
 * is called once, on the way to hoop number `crashAt`, and the drone goes on from the last hoop.
 */
export function flyLap(page, { hoops, limit = 90, crash = null, crashAt = null, ...style } = {}) {
  const phone = new Phone({ screenAngle: 90, elevation: 50 })
  const imu = new PhoneImu()
  const pilot = new Pilot(phone, { hoops, ...style })
  const course = new Course(null, hoops)
  imu.settle(90)
  while (!imu.ready) {
    const { orientation, motion } = phone.step()
    imu.onOrientation(orientation)
    imu.onMotion(motion, phone.t * 1000)
  }
  page.start('espnow', 1)
  let state = null, press = {}, aloft = false, down = null
  for (let i = 0; i < limit * 50; i++) {
    const { orientation, motion } = phone.step(1 / 50)
    imu.onOrientation(orientation)
    imu.onMotion(motion, phone.t * 1000)
    const hand = imu.read(1 / 50)
    page.motion(...hand.imu)
    state = JSON.parse(page.frame(2, hand.roll, hand.pitch, hand.yaw, Boolean(press.up), Boolean(press.down), false))
    if (i === 100) phone.flickAt = phone.t
    if (crash && down === null && course.next === crashAt && course.startedAt !== null) {
      crash()
      down = state.t
      phone.flickAt = phone.t + 0.8 // out of habit, before the drone is back
      phone.target = [0, 0, phone.target[2]]
      continue
    }
    if (state.crashed && down !== null && state.t - down < 3) {
      if (state.t - down < 1.5) continue
      page.revive(...course.last.at, course.last.heading)
      course.jump()
      continue
    }
    check(!state.crashed, `crashed on the way to hoop ${course.next + 1}, at ${state.pos.map(v => v.toFixed(2))}`)
    aloft ||= state.pos[2] >= 0.6
    if (state.state !== 'flying' || !aloft) continue
    press = pilot.steer(state, 1 / 50)
    if (course.update(state.pos, state.t) === 'best') return course.best.lap
  }
  throw new Error(`phone: no lap in ${limit} s, stuck at hoop ${course.next + 1}, drone at ${state.pos.map(v => v.toFixed(2))}`)
}
