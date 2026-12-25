// A physical phone, held in the usual ways, flying the real firmware through sim/phone.js.
import { Course } from '../sim/course.js'
import { PhoneImu } from '../sim/phone.js'
import { Pilot } from './pilot.mjs'

const RAD = Math.PI / 180
const G = 9.80665
const mul = (a, b) => a.map(row => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)))
const transpose = m => m[0].map((_, j) => m.map(row => row[j]))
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
  constructor({ screenAngle = 0, elevation = 45, ios = false, gyro = true, tremor = 1 }) {
    Object.assign(this, { grip: grip(screenAngle, elevation), ios, gyro, tremor })
    this.angles = [0, 0, 0]
    this.target = [0, 0, 0]
    this.t = 0
    this.flickAt = Infinity
  }

  pose(t) {
    // Physiological tremor: around 9 Hz, a few degrees per second.
    const shake = [0, 2, 4].map(phase => this.tremor * 0.045 * Math.sin(2 * Math.PI * 9 * t + phase))
    return mul(rotation(...this.angles.map((a, i) => a + shake[i])), this.grip)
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

/** A whole lap through the hoops, steered only by moving the phone and by two buttons. */
export function flyLap(page) {
  const phone = new Phone({ screenAngle: 90, elevation: 50 })
  const imu = new PhoneImu()
  const pilot = new Pilot(phone)
  const course = new Course()
  imu.settle(90)
  while (!imu.ready) {
    const { orientation, motion } = phone.step()
    imu.onOrientation(orientation)
    imu.onMotion(motion, phone.t * 1000)
  }
  page.start('espnow', 1)
  let state = null, press = {}
  for (let i = 0; i < 90 * 50; i++) {
    const { orientation, motion } = phone.step(1 / 50)
    imu.onOrientation(orientation)
    imu.onMotion(motion, phone.t * 1000)
    const hand = imu.read(1 / 50)
    page.motion(...hand.imu)
    state = JSON.parse(page.frame(2, hand.roll, hand.pitch, hand.yaw, Boolean(press.up), Boolean(press.down), false))
    if (i === 100) phone.flickAt = phone.t
    check(!state.crashed, 'crashed on the course')
    if (state.state !== 'flying' || state.pos[2] < 0.6) continue
    press = pilot.steer(state, 1 / 50)
    if (course.update(state.pos, state.t) === 'best') return course.best
  }
  throw new Error(`phone: no lap in 90 s, stuck at hoop ${course.next + 1}, drone at ${state.pos.map(v => v.toFixed(2))}`)
}
