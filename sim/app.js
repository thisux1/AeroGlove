import { loadMicroPython } from 'micropython'
import { Cockpit, screenAngle } from './cockpit.js'
import { Course, HOOPS } from './course.js'
import { FILES } from './files.js'
import { createPanel, setText, showBattery } from './panel.js'
import { PhoneImu } from './phone.js'
import { createFlightView, createHandView } from './scene.js'
import { createSound } from './sound.js'
import { TEXT } from './text.js'

const $ = id => document.getElementById(id)
const TICK = 0.01
const MAX_TILT = 35
const KEY_TILT = 22
const WRIST_SPEED = 110 // degrees per second while a wrist button is held
const SWIPE_DEG = 0.35 // of wrist per pixel dragged
const HINT_MS = 6000
const MIN_PRESS_MS = 70 // a quick tap still has to outlast the firmware's debounce

const touch = matchMedia('(pointer: coarse)').matches
const input = { roll: 0, pitch: 0, yaw: 0, up: false, down: false, action: false, left: false, right: false, swipe: 0 }
const keys = new Set()
const store = {
  get: key => { try { return JSON.parse(localStorage.getItem(`aeroglove.${key}`)) } catch { return null } },
  set: (key, value) => { try { localStorage.setItem(`aeroglove.${key}`, JSON.stringify(value)) } catch { /* private window */ } },
}

let language = (navigator.language || 'en').startsWith('pt') ? 'pt' : 'en'
let camera = 'chase'
let soundOn = store.get('sound') ?? false
let state = null
let sim = null
let flight = null
let flyingSince = null
let sensorSilent = false
let turnedInFlight = false

const t = key => TEXT[language][key]
const imu = new PhoneImu()
const course = new Course(store.get('best'))
const sound = createSound()
const panel = createPanel(t)
const cockpit = new Cockpit({
  imu,
  ready: level,
  // iPhones cannot lock the rotation, and tilting to steer can set it off. The hand has not
  // changed its grip, so the flight goes on, and the new way up is levelled after landing.
  turned: () => {
    if (state && state.state !== 'idle') turnedInFlight = true
    else level()
  },
  left: () => {
    turnedInFlight = false
    flight?.setMode('free')
    sound.enable(soundOn)
    if (sim) restart()
  },
})
// Until the phone has been held still, there is nothing to feed the glove with.
const settling = () => cockpit.starting || (cockpit.sensor === 'live' && !imu.ready)

/** Take the current way of holding the phone as neutral, and start over from there. */
function level() {
  turnedInFlight = false
  flight?.setMode(camera)
  if (cockpit.sensor === 'live') imu.settle(screenAngle())
  if (sim) restart()
}

function translate() {
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : 'en'
  document.title = t('title')
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t)
  for (const el of document.querySelectorAll('[data-t-label]')) el.setAttribute('aria-label', t(el.dataset.tLabel))
  $('language').textContent = t('otherLanguage')
  $('immerseHint').textContent = t(touch ? 'immerseTouch' : 'immerseKeys')
  showCamera()
  showSound()
  showBest()
  panel.translate()
}

function showCamera() {
  $('camera').textContent = t(`camera_${camera}`)
}

function showSound() {
  $('sound').textContent = t(soundOn ? 'soundOn' : 'soundOff')
  $('sound').setAttribute('aria-pressed', soundOn)
}

function showBest() {
  $('best').textContent = course.best === null ? '' : `${t('best')} ${course.best.toFixed(1)} s`
}

// ---------------------------------------------------------------- MicroPython

const serial = []
function print(line) {
  serial.push(line)
  if (serial.length > 7) serial.shift()
  $('serial').textContent = serial.join('\n')
}

async function boot() {
  const mp = await loadMicroPython({ heapsize: 4 * 1024 * 1024, stdout: print })
  const sources = await Promise.all(FILES.map(async file => {
    const response = await fetch(`../${file}`)
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
    return response.text()
  }))
  mp.FS.mkdir('/flash')
  FILES.forEach((file, i) => mp.FS.writeFile(`/flash/${file.split('/').pop()}`, sources[i]))
  mp.runPython('import sys\nsys.path[:] = ["/flash"]\nimport browser')
  const module = mp.pyimport('browser')
  return {
    start: (...args) => module.start(...args),
    drain: () => module.drain(),
    frame: (...args) => JSON.parse(module.frame(...args)),
    motion: (...reading) => module.motion(...reading),
    flick: () => module.flick(),
    faults: (...args) => module.faults(...args),
  }
}

function applyFaults() {
  $('lossValue').textContent = `${$('loss').value}%`
  sim?.faults($('loss').value / 100, $('cut').checked, $('unplug').checked || sensorSilent)
}

function restart() {
  serial.length = 0
  panel.clear()
  course.reset()
  flyingSince = null
  Object.assign(input, { roll: 0, pitch: 0, yaw: 0, swipe: 0 })
  // The cockpit cameras turn with the drone, so "forward" has to turn with it too. So does
  // the brake, which only looks ahead.
  const brake = cockpit.on || $('brake').checked
  sim.start($('link').value, cockpit.on || brake ? 1 : 0, brake)
  applyFaults()
}

// ---------------------------------------------------------------- Input

function hold(id, name, instead) {
  const button = $(id)
  let pressedAt = 0
  let release = 0
  const apply = on => {
    input[name] = on
    button.classList.toggle('held', on)
  }
  const set = on => {
    if (on === (input[name] && !release)) return
    clearTimeout(release)
    release = 0
    const left = pressedAt + MIN_PRESS_MS - performance.now()
    if (on) pressedAt = performance.now()
    if (on || left <= 0) apply(on)
    else release = setTimeout(() => { release = 0; apply(false) }, left)
  }
  button.addEventListener('pointerdown', e => {
    if (instead?.()) return
    button.setPointerCapture(e.pointerId)
    set(true)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => set(false))
  button.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.repeat && !instead?.()) set(true) })
  button.addEventListener('keyup', e => { if (e.key === 'Enter') set(false) })
  button.addEventListener('blur', () => set(false))
  button.addEventListener('contextmenu', e => e.preventDefault())
}

/** The flight ended in a way that only new parts can fix. */
const spent = s => s.crashed || (s.state === 'idle' && Boolean(s.drone?.empty))

function restartIfSpent() {
  if (!state || !spent(state)) return false
  restart()
  return true
}

function setupButtons() {
  hold('action', 'action', restartIfSpent)
  for (const name of ['up', 'down', 'left', 'right']) hold(name, name)
  $('flick').addEventListener('click', () => sim?.flick())
  $('restart').addEventListener('click', () => sim && restart())
  for (const id of ['link', 'brake']) $(id).addEventListener('change', () => sim && restart())
  $('drain').addEventListener('click', () => sim?.drain())
  for (const id of ['loss', 'cut', 'unplug']) $(id).addEventListener('input', applyFaults)
  $('language').addEventListener('click', () => {
    language = language === 'pt' ? 'en' : 'pt'
    translate()
  })
  $('sound').addEventListener('click', () => {
    soundOn = !soundOn
    store.set('sound', soundOn)
    sound.enable(soundOn)
    showSound()
  })
  $('camera').addEventListener('click', switchCamera)
  $('relevel').addEventListener('click', level)
  $('leave').addEventListener('click', () => cockpit.leave())
  $('immerse').addEventListener('click', () => {
    if (store.get('sound') === null) soundOn = true
    sound.enable(soundOn)
    showSound()
    flight?.setMode(camera)
    cockpit.enter()
  })
}

function switchCamera() {
  camera = camera === 'chase' ? 'aboard' : 'chase'
  flight?.setMode(camera)
  showCamera()
}

const clamp = v => Math.max(-1, Math.min(1, v))

function setupPad() {
  const pad = $('pad')
  const drag = e => {
    const box = pad.getBoundingClientRect()
    input.roll = MAX_TILT * clamp((e.clientX - box.left) / box.width * 2 - 1)
    input.pitch = MAX_TILT * clamp(1 - (e.clientY - box.top) / box.height * 2)
  }
  const release = () => { input.roll = input.pitch = 0 }
  pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); drag(e) })
  pad.addEventListener('pointermove', e => { if (pad.hasPointerCapture(e.pointerId)) drag(e) })
  pad.addEventListener('pointerup', release)
  pad.addEventListener('pointercancel', release)
}

/** In the cockpit, dragging turns. Without a sensor, the left half of the screen tilts. */
function setupSwipe() {
  const view = $('flight')
  const drags = new Map()
  view.addEventListener('pointerdown', e => {
    if (!cockpit.on) return
    view.setPointerCapture(e.pointerId)
    const tilts = touch && cockpit.sensor !== 'live' && e.clientX < innerWidth / 2
    drags.set(e.pointerId, { tilts, x: e.clientX, y: e.clientY })
  })
  view.addEventListener('pointermove', e => {
    const drag = drags.get(e.pointerId)
    if (!drag) return
    if (drag.tilts) {
      input.roll = MAX_TILT * clamp((e.clientX - drag.x) / 90)
      input.pitch = MAX_TILT * clamp((drag.y - e.clientY) / 90)
    } else {
      input.swipe -= (e.clientX - drag.x) * SWIPE_DEG
      drag.x = e.clientX
    }
  })
  for (const type of ['pointerup', 'pointercancel']) {
    view.addEventListener(type, e => {
      if (drags.get(e.pointerId)?.tilts) input.roll = input.pitch = 0
      drags.delete(e.pointerId)
    })
  }
}

function setupKeys() {
  const flightKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'KeyG', 'KeyC', 'Space',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  addEventListener('keydown', e => {
    if (e.code === 'Escape') cockpit.leave()
    const editing = e.target.matches('input, select')
    if (editing || e.ctrlKey || e.metaKey || e.altKey || !flightKeys.includes(e.code)) return
    e.preventDefault() // Space must not also click the focused button
    if (e.repeat) return
    if (e.code === 'KeyG') sim?.flick()
    if (e.code === 'KeyC' && cockpit.on) switchCamera()
    if (e.code === 'Space' && restartIfSpent()) return
    keys.add(e.code)
  })
  addEventListener('keyup', e => {
    if (e.code === 'Space' && keys.has('Space')) e.preventDefault()
    keys.delete(e.code)
  })
  addEventListener('blur', () => keys.clear())
  // A control picked with the mouse gives the keyboard back, or Space would toggle it again.
  for (const type of ['click', 'change']) {
    document.querySelector('aside').addEventListener(type, e => {
      if (e.target.matches('input:not(:focus-visible), select:not(:focus-visible)')) e.target.blur()
    })
  }
}

/** Roll, pitch and yaw of the hand for the next `dt` seconds. */
function readHand(dt) {
  const on = (...codes) => codes.some(c => keys.has(c)) ? 1 : 0
  const right = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft')
  const forward = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown')
  // A swipe is paid out as a wrist turn the firmware can follow, not as a jump.
  const swipe = Math.max(-WRIST_SPEED, Math.min(WRIST_SPEED, input.swipe * 12))
  input.swipe -= swipe * dt
  const turn = swipe + WRIST_SPEED * ((input.left || on('KeyQ') ? 1 : 0) - (input.right || on('KeyE') ? 1 : 0))

  if (cockpit.sensor === 'live') {
    const hand = imu.read(dt, turn)
    if (imu.hasGyro) sim.motion(...hand.imu)
    return [hand.roll, hand.pitch, hand.yaw]
  }
  input.yaw += turn * dt
  return [right ? right * KEY_TILT : input.roll, forward ? forward * KEY_TILT : input.pitch, input.yaw]
}

function advance(ticks, dt) {
  const silent = cockpit.sensor === 'live' && imu.silent(performance.now())
  if (silent !== sensorSilent) {
    sensorSilent = silent
    applyFaults()
  }
  const was = state
  state = sim.frame(ticks, ...readHand(dt),
    input.up || keys.has('KeyR'), input.down || keys.has('KeyF'), input.action || keys.has('Space'))
  if (state.crashed && !was?.crashed) buzz(120)
  // What a vibration motor on the glove's ALERT_PIN would do.
  if (state.alert && !was?.alert) buzz(state.drone?.braking ? 40 : 100)
  if (state.drone?.low && was?.drone && !was.drone.low) sound.chime([-5, -12])
  if (state.state === 'idle') flyingSince = null
  else flyingSince ??= performance.now()

  const hoop = course.next
  const scored = course.update(state.pos, state.t)
  if (scored) {
    flight.bump(hoop)
    sound.chime(scored === 'hoop' ? [7] : scored === 'lap' ? [7, 12] : [7, 12, 16, 19])
    buzz(scored === 'hoop' ? 15 : 40)
  }
  if (scored === 'best') {
    store.set('best', course.best)
    showBest()
  }
}

function buzz(ms) {
  if (cockpit.on) navigator.vibrate?.(ms)
}

// ---------------------------------------------------------------- Readouts

function message(s) {
  if (settling()) return !touch ? 'calibrating' : innerHeight > innerWidth ? 'settlePortrait' : 'settle'
  if (s.crashed) return 'crashed'
  if (($('unplug').checked || sensorSilent) && s.state !== 'idle') return 'imuLost'
  if (!s.ready) return cockpit.on ? 'calibratingPhone' : 'calibrating'
  if (s.link === 'hold') return 'holding'
  if (s.link === 'lost') return s.state === 'idle' ? 'noLink' : 'failsafe'
  if (s.drone?.empty) return s.state === 'idle' ? 'batteryChange' : 'batteryLanding'
  if (s.state === 'landing') return 'landing'
  if (s.drone?.braking) return 'braking'
  if (s.state === 'flying' && s.drone?.low) return 'batteryLow'
  if (s.state === 'flying') return cockpit.sensor === 'live' ? 'flyingPhone' : cockpit.on && !touch ? 'flyingKeys' : 'flying'
  if (s.gloveFlying) return 'outOfSync'
  if (cockpit.sensor === 'live') return 'takeOffPhone'
  if (cockpit.on) return touch ? 'takeOffTap' : 'takeOffKeys'
  return 'takeOff'
}

function note() {
  if (!cockpit.on || !touch || !cockpit.sensor || cockpit.sensor === 'live') return ''
  return `${t(`sensor_${cockpit.sensor}`)} ${t('dragInstead')}`
}

function showStage(s) {
  const what = message(s)
  const flying = s.state === 'flying'
  setText('message', t(what))
  const text = note()
  $('note').hidden = !text
  setText('note', text)
  // Once the pilot is under way, the instructions leave the view.
  const known = what.startsWith('flying') && performance.now() - flyingSince > HINT_MS
  document.querySelector('header').classList.toggle('quiet', known)
  document.body.classList.toggle('flying', flying)
  setText('actionLabel', t(s.crashed ? 'again' : spent(s) ? 'newBattery' : flying ? 'land' : 'takeOffButton'))
  $('relevel').hidden = s.state !== 'idle'

  $('race').hidden = !flying
  setText('hoop', `${t('hoop')} ${course.next + 1}/${HOOPS.length}`)
  const elapsed = course.elapsed(s.t)
  showBattery('charge', s.drone)
  setText('clock', elapsed === null ? '0.0 s' : `${elapsed.toFixed(1)} s`)

  const [rol, pit] = s.sent
  $('level').firstElementChild.style.transform = `translate(${rol * 0.28}px, ${-pit * 0.28}px)`
}

function showMarker(s) {
  const marker = $('marker')
  const { x, y, front } = flight.locate(HOOPS[course.next].at)
  const visible = front && Math.abs(x) < 0.92 && Math.abs(y) < 0.92
  marker.toggleAttribute('hidden', s.state !== 'flying' || visible)
  if (visible) return
  const w = $('flight').clientWidth / 2, h = $('flight').clientHeight / 2
  const angle = Math.atan2(-y * h, x * w)
  const reach = Math.min((w - 44) / Math.abs(Math.cos(angle)), (h - 96) / Math.abs(Math.sin(angle)))
  marker.style.transform = `translate(${w + reach * Math.cos(angle)}px, ${h + reach * Math.sin(angle)}px) rotate(${angle}rad)`
}

// ---------------------------------------------------------------- Main loop

async function main() {
  translate()
  setupButtons()
  setupPad()
  setupSwipe()
  setupKeys()
  flight = createFlightView($('flight'))
  if (cockpit.on) flight.setMode(camera)
  const hand = createHandView($('hand'))
  sim = await boot()
  restart()

  let last = performance.now()
  let owed = 0
  const loop = now => {
    const dt = Math.min(0.1, Math.max(0, now - last) / 1000) // a hidden tab pauses instead of catching up
    last = now
    if (!settling() || !state) {
      owed += dt
      const ticks = Math.floor(owed / TICK)
      owed -= ticks * TICK
      if (ticks > 0) {
        advance(ticks, dt)
        panel.record(state)
        if (turnedInFlight && state.state === 'idle' && !state.crashed) level()
      }
    }
    if (state) {
      showStage(state)
      sound.update(state.motors)
      if (!cockpit.on) {
        panel.show(state, $('unplug').checked)
        hand.update(state.hand, !state.ready ? '#dfb15b' : state.link === 'ok' ? '#a6c4a4' : '#e58a72')
      }
      flight.update(state, dt, {
        lag: state.state === 'idle' ? 0 : owed,
        handRoll: cockpit.sensor === 'live' ? state.estimate[0] : 0,
        next: course.next,
        inset: innerWidth > 900 ? 0.08 : 0,
      })
      showMarker(state)
    }
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

main().catch(error => {
  console.error(error)
  $('message').textContent = `${t('failed')} ${error.message}`
})
