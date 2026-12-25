// Flies a real drone: the phone's sensors, through the glove firmware, over Bluetooth.
// Whatever goes wrong here ends in silence, and the drone lands when it hears nothing.
import { DroneRadio } from './bluetooth.js'
import { Cockpit, screenAngle } from './cockpit.js'
import { holdButton, Swipe } from './controls.js'
import { loadFirmware } from './firmware.js'
import { setText, showBattery } from './panel.js'
import { PhoneImu } from './phone.js'
import { browserLanguage, TEXT, translatePage } from './text.js'

const $ = id => document.getElementById(id)
const TICK_MS = 10
const MAX_FRAME_MS = 100
const ANSWER_MS = 3000 // our program reports five times per second
const GROUND_CM = 15
const DOCS = 'https://github.com/thisux1/AeroGlove/blob/main/docs/'

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const unhex = text => Uint8Array.from(text.match(/../g) ?? [], pair => parseInt(pair, 16))

const input = { up: false, down: false, action: false }
const swipe = new Swipe()
const imu = new PhoneImu()
let language = browserLanguage()
let firmware = null
let state = null
let gentle = true
let failed = false
let connectedAt = 0
let sentCount = 0
let turnedInFlight = false
let lostInAir = false

const t = key => TEXT[language][key]
const radio = new DroneRadio({ heard: bytes => firmware.python.hear(hex(bytes)) })
const cockpit = new Cockpit({
  imu,
  ready: level,
  turned: () => {
    if (inAir()) turnedInFlight = true
    else level()
  },
  left: land,
})

const inAir = () => Boolean(state?.drone && (state.drone.airborne || state.drone.height > GROUND_CM))
const canFly = () => radio.state === 'on' && Boolean(state?.drone) && !state.drone.factory

/** Take the current way of holding the phone as neutral. */
function level() {
  turnedInFlight = false
  swipe.reset()
  if (cockpit.sensor !== 'live') return
  imu.settle(screenAngle())
  firmware.python.start()
}

/** The pilot is going away, by choice or not. */
function land() {
  if (!firmware) return
  firmware.python.land()
  advance(MAX_FRAME_MS)
}

// ---------------------------------------------------------------- Loop

function advance(ms) {
  // Without a gyroscope the estimate crawls after the hand, seconds late.
  const live = cockpit.sensor === 'live' && imu.ready && imu.hasGyro && !imu.silent(performance.now())
  if (live) firmware.python.motion(...imu.read(ms / 1000, swipe.turn(ms / 1000)).imu)
  const was = state
  state = JSON.parse(firmware.python.frame(Math.round(ms / TICK_MS), live, input.up, input.down, input.action))
  // Only what the glove just said goes out. Repeating the last packet would hide its silence.
  if (state.count !== sentCount) {
    sentCount = state.count
    radio.send(unhex(state.packet), state.action)
  }
  if (state.alert && !was?.alert) navigator.vibrate?.(state.drone?.braking ? 40 : 100)
  if (state.log && state.log !== was?.log) offerLog(state.log)
  if (radio.state === 'on') lostInAir = inAir()
  if (turnedInFlight && !inAir()) level()
}

function offerLog(name) {
  URL.revokeObjectURL($('log').href)
  $('log').href = URL.createObjectURL(new Blob([firmware.read(name)]))
  $('log').download = name
  $('log').hidden = false
}

// ---------------------------------------------------------------- Screen

function groundMessage() {
  if (!isSecureContext) return 'bluetoothInsecure'
  if (!navigator.bluetooth) return 'noBluetooth'
  if (radio.state === 'off') return failed ? 'connectFailed' : 'connectFirst'
  if (radio.state === 'connecting') return 'connecting'
  if (radio.state === 'lost') return lostInAir ? 'lostDrone' : 'reconnecting'
  if (state.drone?.factory) return 'factoryDrone'
  if (!state.drone) return performance.now() - connectedAt > ANSWER_MS ? 'factoryDrone' : 'waitingDrone'
  if (inAir()) return 'droneUp'
  if (state.drone.empty) return 'batteryChange'
  return state.drone.low ? 'lowReady' : 'droneReady'
}

function flightMessage() {
  if (radio.state !== 'on') return lostInAir ? 'lostDrone' : 'reconnecting'
  if (cockpit.starting) return 'settle'
  if (cockpit.sensor !== 'live') return 'noSensor'
  if (!imu.ready) return innerHeight > innerWidth ? 'settlePortrait' : 'settle'
  if (imu.silent(performance.now()) || !imu.hasGyro) return inAir() ? 'imuLost' : 'noSensor'
  if (!state.ready) return 'calibratingPhone'
  if (!state.drone) return 'waitingDrone'
  if (state.drone.empty) return inAir() ? 'batteryLanding' : 'batteryChange'
  if (state.drone.braking) return 'braking'
  if (state.drone.blind) return 'blind'
  if (state.drone.airborne) return state.drone.low ? 'batteryLow' : 'flyingPhone'
  if (inAir()) return 'landing'
  if (state.gloveFlying) return 'outOfSync'
  return state.drone.low ? 'lowReady' : 'takeOffTap'
}

function show() {
  const what = cockpit.on ? flightMessage() : groundMessage()
  setText('message', t(what))
  const why = cockpit.on && cockpit.sensor && cockpit.sensor !== 'live' ? `sensor_${cockpit.sensor}` : `note_${what}`
  setText('note', t(why) ?? '')
  $('note').hidden = !t(why)

  const drone = radio.state === 'on' ? state.drone : null
  $('gauges').hidden = !drone
  showBattery('battery', drone)
  setText('height', drone ? `${(drone.height / 100).toFixed(1)} m` : '–')
  $('aheadGauge').hidden = !drone?.ahead
  setText('ahead', drone?.ahead ? `${(drone.ahead / 100).toFixed(1)} m` : '–')

  const airborne = Boolean(drone?.airborne)
  document.body.classList.toggle('flying', airborne || state.gloveFlying)
  setText('actionLabel', t(airborne || state.gloveFlying ? 'land' : 'takeOffButton'))
  $('relevel').hidden = inAir()
  $('start').disabled = radio.state === 'off'
    ? !navigator.bluetooth
    : !canFly() || (Boolean(drone?.empty) && !inAir())
  setText('startLabel', t(radio.state === 'off' ? 'connect' : 'fly'))
  $('response').hidden = radio.state === 'off'

  const [rol, pit] = state.sticks
  $('level').firstElementChild.style.transform = `translate(${rol * 0.5}px, ${-pit * 0.5}px)`
}

function translate() {
  translatePage(language, 'pilotTitle')
  setText('response', t(gentle ? 'gentle' : 'agile'))
  $('checklist').href = DOCS + (language === 'pt' ? 'primeiro-voo.pt-BR.md' : 'first-flight.md')
}

async function start() {
  if (radio.state !== 'off') {
    cockpit.enter()
    return
  }
  failed = false
  try {
    await radio.connect()
    connectedAt = performance.now()
  } catch (error) {
    console.error(error)
    failed = true
  }
}

function setup() {
  for (const name of ['up', 'down', 'action']) holdButton($(name), on => { input[name] = on })
  $('start').addEventListener('click', start)
  $('leave').addEventListener('click', () => cockpit.leave())
  $('relevel').addEventListener('click', level)
  $('response').addEventListener('click', () => {
    gentle = !gentle
    firmware.python.gentle(gentle)
    translate()
  })
  $('language').addEventListener('click', () => {
    language = language === 'pt' ? 'en' : 'pt'
    translate()
  })
  let x = 0
  $('swipe').addEventListener('pointerdown', e => {
    $('swipe').setPointerCapture(e.pointerId)
    x = e.clientX
  })
  $('swipe').addEventListener('pointermove', e => {
    if (!$('swipe').hasPointerCapture(e.pointerId)) return
    swipe.drag(e.clientX - x)
    x = e.clientX
  })
  // A hidden page gets no more frames: a call, the lock button, another app.
  document.addEventListener('visibilitychange', () => { if (document.hidden) land() })
  addEventListener('pagehide', land)
}

async function main() {
  translate()
  firmware = await loadFirmware('pilot')
  firmware.python.boot()
  setup()
  let last = performance.now()
  let owed = 0
  const loop = now => {
    const passed = Math.max(0, now - last)
    last = now
    if (passed > MAX_FRAME_MS) firmware.python.skip(passed - MAX_FRAME_MS)
    owed += Math.min(MAX_FRAME_MS, passed)
    const ms = Math.floor(owed / TICK_MS) * TICK_MS
    owed -= ms
    if (ms) advance(ms)
    if (state) show()
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

main().catch(error => {
  console.error(error)
  $('message').textContent = `${t('failed')} ${error.message}`
})
