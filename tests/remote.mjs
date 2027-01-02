// The phone as the glove of another screen, over a radio that loses, delays and bunches up
// packets, down to the real firmware.
import { PhoneImu } from '../sim/phone.js'
import { RemoteHand, RemoteSensor } from '../sim/remote.js'
import { Phone } from './phone.mjs'

function check(ok, what) {
  if (!ok) throw new Error(`remote: ${what}`)
  console.log(`  ok   ${what}`)
}

/** As a browser makes them: the values are getters of the prototype, which JSON leaves out. */
function asEvent(fields) {
  return Object.create(Object.defineProperties({}, Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, { get: () => value && typeof value === 'object' ? asEvent(value) : value }]))))
}

function pair({ random = () => 1, loss = 0, delay = () => 0 } = {}) {
  const air = []
  const log = { grips: 0, swiped: 0, restarts: 0, spent: false }
  const imu = new PhoneImu()
  const hand = new RemoteHand({
    imu,
    gripped: () => { log.grips++; imu.settle(hand.screenAngle) },
    swiped: pixels => { log.swiped += pixels },
    instead: () => {
      if (log.spent) log.restarts++
      return log.spent
    },
  })
  const rig = { now: 0, cut: false, imu, hand, log }
  const connect = () => new RemoteSensor(packet => {
    if (!rig.cut && random() >= loss) air.push([rig.now + delay(rig.now), JSON.stringify(packet)])
  })
  rig.sensor = connect()
  rig.reload = () => { rig.sensor = connect() }
  rig.deliver = () => {
    for (let i = 0; i < air.length;) {
      if (air[i][0] > rig.now) i++
      else hand.hear(JSON.parse(air.splice(i, 1)[0][1]), rig.now)
    }
  }
  return rig
}

export function testButtons() {
  const still = asEvent({ accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 }, rotationRate: { alpha: 0, beta: 0, gamma: 0 } })
  const rig = pair()
  const { sensor, hand, log } = rig
  const pass = ms => {
    for (let t = 0; t < ms; t += 10) {
      rig.now += 10
      if (!rig.quiet) sensor.onMotion(still, rig.now)
      rig.deliver()
    }
    return hand.buttons(rig.now)
  }
  sensor.settle(90)
  pass(20)
  check(hand.screenAngle === 90 && log.grips === 1, 'the angle of the screen is the one of the phone')

  sensor.press('up', true)
  check(pass(300).up, 'a button stays held')
  sensor.press('up', false)
  check(!pass(20).up, 'and is let go')

  sensor.press('action', true)
  sensor.press('action', false)
  rig.deliver()
  check(hand.buttons(rig.now).action && !pass(100).action, 'a press and its release in one bunch still make a tap')

  rig.cut = true
  sensor.press('action', true)
  sensor.press('action', false)
  rig.cut = false
  pass(10)
  check(hand.buttons(rig.now).action && !pass(100).action, 'a tap lost on the way arrives with the next packet')

  sensor.press('action', true)
  check(pass(100).action, 'action held')
  rig.quiet = true
  check(!pass(400).action, 'a silent phone holds nothing')
  rig.quiet = false
  check(!pass(100).action, 'nor takes the old press up again')
  sensor.press('action', false)
  check(!pass(10).action, 'nor makes a tap of its release')

  log.spent = true
  sensor.press('action', true)
  check(!pass(50).action && log.restarts === 1, 'after a crash the press restarts instead')
  sensor.press('action', false)
  check(!pass(50).action && log.restarts === 1, 'once')
  log.spent = false

  sensor.swipe(30)
  rig.cut = true
  pass(50)
  sensor.swipe(12)
  rig.cut = false
  pass(10)
  check(log.swiped === 42, 'no part of a swipe is lost')

  rig.reload()
  rig.sensor.settle(0)
  rig.sensor.onMotion(still, rig.now)
  rig.deliver()
  check(log.grips === 2 && log.swiped === 42 && hand.screenAngle === 0, 'a phone that reloaded the page is heard again')
}

/** The glove starts again from gravity after a silence, so a rotation from before it would count twice. */
export function testSilence() {
  for (const [quiet, wanted] of [[200, 30], [400, 0]]) {
    const imu = new PhoneImu(), level = { accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 }, rotationRate: { alpha: 0, beta: 0, gamma: 0 } }
    imu.settle(0)
    for (let now = 0; now <= 600; now += 20) imu.onMotion({ ...level, spun: [0, 0, 0] }, now)
    while (imu._fresh.length) imu.read(0.02)
    imu.onMotion({ ...level, spun: [0, 30, 0] }, 600 + quiet)
    const turned = Math.hypot(...imu.read(0.02).imu.slice(3)) * 0.02 * 180 / Math.PI
    check(Math.abs(turned - wanted) < 0.1, `after ${quiet} ms without news it takes ${turned.toFixed(0)} of 30 degrees`)
  }
}

export function flyFromAfar(page) {
  let seed = 7
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const ways = {
    'the same Wi-Fi': { loss: 0.02, delay: () => 4 + 8 * random() },
    'a bad Wi-Fi': { loss: 0.15, delay: () => 5 + 60 * random() },
    // Nothing for 80 ms, then five packets at once, as TCP does after a loss.
    'the relay, in bunches': { delay: now => 120 + 80 - now % 80 },
    'a fast screen': { hz: 144, delay: () => 4 + 8 * random() },
    'a slow screen': { hz: 24, delay: () => 4 + 8 * random() },
    'a radio that hiccups': { delay: now => now % 2000 < 150 ? 157 - now % 2000 : 8 },
  }
  let straight = null
  for (const [name, way] of Object.entries(ways)) {
    const rig = pair({ random, ...way })
    const phone = new Phone({ screenAngle: 90, elevation: 60 })
    let state = null, owed = 0
    rig.sensor.settle(90)
    page.start('espnow', 1)
    const hz = way.hz ?? 60
    let clock = 0
    const run = seconds => {
      for (let i = 0; i < Math.round(seconds * hz); i++) {
        clock += 1 / hz
        while (phone.t + 1 / 60 <= clock + 1e-9) {
          const { orientation, motion } = phone.step()
          rig.now = phone.t * 1000
          rig.sensor.onOrientation(asEvent(orientation))
          rig.sensor.onMotion(asEvent(motion), rig.now)
        }
        rig.now = clock * 1000
        rig.deliver()
        if (!rig.imu.ready) continue
        owed += 100 / hz
        const ticks = Math.floor(owed + 1e-9)
        owed -= ticks
        if (!ticks) continue
        const read = rig.imu.read(ticks / 100)
        page.motion(...read.imu)
        const { up, down, action } = rig.hand.buttons(rig.now)
        state = JSON.parse(page.frame(ticks, read.roll, read.pitch, read.yaw, up, down, action))
      }
      return state
    }
    check(run(4).ready, `${name}: calibrated`)
    phone.flickAt = phone.t
    check(run(1.2).state === 'flying', `${name}: a flick takes off`)
    for (const [what, target] of [['forward', [0, 20, 0]], ['back', [0, -20, 0]], ['right', [20, 0, 0]], ['left', [-20, 0, 0]]]) {
      phone.target = target
      const { sent } = run(1.2)
      const want = [Math.sign(target[0]), Math.sign(target[1])]
      const off = Math.hypot(...state.estimate.map((v, i) => v - target[i]))
      check(off < 0.6, `${name}: ${what} is off by ${off.toFixed(1)} degrees`)
      check(want.every((v, i) => v ? Math.sign(sent[i]) === v && Math.abs(sent[i]) > 25 : sent[i] === 0), `${name}: ${what} ${sent}`)
      phone.target = [0, 0, 0]
      run(0.9 + 0.4 * random())
    }
    const before = state.heading
    phone.target = [0, 0, -40]
    const turned = run(1).heading - before
    check(Math.abs(turned - (straight ??= turned)) < 6, `${name}: turning the phone turns it ${turned.toFixed(0)} degrees`)
    rig.sensor.press('action', true)
    run(0.1)
    rig.sensor.press('action', false)
    check(run(0.5).state === 'landing', `${name}: a tap lands`)
  }
}
