// What the cockpit makes of the ways browsers hand over the motion sensor, or do not.
import { Cockpit, sensorNote } from '../sim/cockpit.js'
import { PhoneImu } from '../sim/phone.js'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const reading = Object.assign(new Event('devicemotion'), {
  accelerationIncludingGravity: { x: 0, y: 5, z: 8 }, rotationRate: { alpha: 0, beta: 0, gamma: 0 },
})
const PROMPT = 400

/**
 * `answer` is what requestPermission does; the sensor speaks from `from` milliseconds on, but
 * never before it was allowed to. With
 * `shy`, the browser asks when the page starts to listen, and the full screen ends the question.
 * With `taps`, the first tap is too old for the full screen; each later one lands `on` something.
 */
async function enter({ answer, from = Infinity, setting, agent = 'Android', brave, shy = false, again, taps }) {
  const page = new EventTarget(), log = [], classes = new Set()
  let stale = Boolean(taps), pending = 0
  const settled = () => { pending-- }
  const ask = () => {
    log.push('asked')
    pending++
    const given = answer()
    given.then(settled, settled)
    return given
  }
  const kind = answer ? { requestPermission: ask } : {}
  const document = Object.assign(new EventTarget(), {
    body: { classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } }, fullscreenEnabled: true, fullscreenElement: null, exitFullscreen() {},
    documentElement: { requestFullscreen: async () => { if (stale) throw new TypeError(); log.push('full screen'); document.fullscreenElement = {} } },
  })
  const globals = {
    window: { DeviceMotionEvent: kind, DeviceOrientationEvent: kind }, document, isSecureContext: true,
    addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
    matchMedia: () => ({ matches: true }), history: { pushState() {}, back() {} },
    screen: { orientation: Object.assign(new EventTarget(), { angle: 90, lock: async () => {}, unlock() {} }) },
    navigator: { userAgent: agent, brave, permissions: { query: async () => { if (!setting) throw new TypeError(); return { state: setting } } } },
  }
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

  let readied = 0
  const imu = new PhoneImu(), started = performance.now()
  const cockpit = new Cockpit({ imu, ready: () => { readied++; imu.settle(90) }, turned() {}, left() {} })
  const speaking = setInterval(() => {
    if (pending || performance.now() - started < from || (shy && !log.includes('heard') && document.fullscreenElement)) return
    if (cockpit.report.heard === 0) log.push('heard')
    page.dispatchEvent(reading)
  }, 16)
  await cockpit.enter()
  const first = cockpit.sensor
  if (from > 1500 && from < Infinity) await pause(from - 1500 + 200)
  if (again) {
    from = 0
    answer = again
    await cockpit.start()
  }
  stale = false
  for (const { on, flying } of taps ?? []) {
    classes[flying ? 'add' : 'delete']('flying')
    log.push(flying ? 'tap in the air' : `tap on ${on}`)
    const tap = new Event('pointerup')
    Object.defineProperty(tap, 'target', { value: { closest: selector => selector === on } })
    page.dispatchEvent(tap)
  }
  clearInterval(speaking)
  const { sensor } = cockpit
  if (cockpit.failed && /undefined|NaN/.test(sensorNote(cockpit, key => key))) throw new Error(sensorNote(cockpit, key => key))
  cockpit.leave()
  return { first, sensor, readied, log: log.join(', ') }
}

const says = value => async () => value
const later = value => () => pause(PROMPT).then(() => value)
const CASES = [
  ['a browser that does not ask', { from: 0 }, 'live'],
  ['a yes', { from: 0, answer: says('granted') }, 'live'],
  ['a yes after a while', { from: PROMPT, answer: later('granted') }, 'live'],
  ['an odd answer from a sensor that works', { from: 0, answer: says('prompt') }, 'live'],
  ['an error from a sensor that works', { from: 0, answer: () => Promise.reject(new Error('NotAllowedError')) }, 'live'],
  ['a sensor that takes long to wake', { from: 2000 }, 'live', 'missing'],
  ['a no', { answer: says('denied') }, 'denied'],
  ['a no on an iPhone', { answer: says('denied'), agent: 'iPhone' }, 'deniedIos'],
  ['a block in the settings of Chrome', { setting: 'denied' }, 'denied'],
  ['Brave as it comes', { setting: 'denied', answer: says('denied'), brave: {} }, 'deniedBrave'],
  ['Brave without a word', { brave: {} }, 'deniedBrave'],
  ['Brave once it is allowed', { from: 0, brave: {} }, 'live'],
  ['a no to Brave on an iPhone', { answer: says('denied'), agent: 'iPhone', brave: {} }, 'deniedIos'],
  ['silence', { setting: 'granted' }, 'missing'],
  ['a question that the full screen would end', { from: 600, shy: true }, 'live'],
  ['a full screen that waits for a tap away from the takeoff', {
    from: 0, taps: [{ on: '#action' }, { flying: true }, { on: 'the scene' }, { on: 'the scene' }],
    order: 'heard, tap on #action, tap in the air, tap on the scene, full screen, tap on the scene',
  }, 'live'],
  ['a no, then a yes', { answer: says('denied'), again: says('granted') }, 'live', 'denied'],
]

export async function testSensors() {
  for (const [name, how, sensor, first = sensor] of CASES) {
    const got = await enter(how)
    const ask = how.answer ? ['asked', 'asked'] : []
    const order = how.order ?? [...ask, ...how.again ? ask : [], ...sensor === 'live' ? ['heard', 'full screen'] : []].join(', ')
    const ok = got.sensor === sensor && got.first === first && got.readied === (first === sensor ? 1 : 2) && got.log === order
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: ${got.sensor}`)
    if (!ok) throw new Error(`sensors: ${name}: ${JSON.stringify(got)}`)
  }
}
