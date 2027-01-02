import { Coach } from './coach.js'
import { Cockpit, screenAngle, sensorNote } from './cockpit.js'
import { clamp, holdButton, Swipe, WRIST_SPEED } from './controls.js'
import { Course } from './course.js'
import { loadFirmware } from './firmware.js'
import { isCode, Link, newCode, phoneAddress } from './link.js'
import { createPanel, setText, showBattery } from './panel.js'
import { PhoneImu } from './phone.js'
import { RemoteHand } from './remote.js'
import { readBest, writeBest } from './save.js'
import { createFlightView, createHandView } from './scene.js'
import { createSound } from './sound.js'
import { browserLanguage, TEXT, translatePage } from './text.js'

const $ = id => document.getElementById(id)
const TICK = 0.01
const MAX_TILT = 35
const KEY_TILT = 22
const GAP_MS = 3000
const LAP_MS = 6000
const NEWS_MS = 200
const PHONE_MS = 4000 // it gives a sign of life every second
const GONE_MS = 1500 // on the ground, this long without the paired phone ends its turn
const PATIENCE_S = 4 // a tap on Take off waits this long for the glove to be ready
const TAP_S = 0.1
const LEVEL = 20 // degrees: the firmware does not take off from a hand that leans more
const RELAY_MS = 3000 // a direct way takes less than a second, or never comes

const touch = matchMedia('(pointer: coarse)').matches
const input = { roll: 0, pitch: 0, yaw: 0, up: false, down: false, action: false, left: false, right: false }
const swipe = new Swipe()
const keys = new Set()
const store = {
  get: key => { try { return JSON.parse(localStorage.getItem(`aeroglove.${key}`)) } catch { return null } },
  set: (key, value) => { try { localStorage.setItem(`aeroglove.${key}`, JSON.stringify(value)) } catch { /* private window */ } },
}

const PLACES = { city: async () => (await import('./city.js')).city, attic: async () => (await import('./interior.js')).attic }
const placeName = [new URLSearchParams(location.search).get('place'), store.get('place')].find(name => name in PLACES) ?? 'city'
const place = await PLACES[placeName]()
const bestKey = placeName === 'attic' ? 'best' : `best.${placeName}`

let language = browserLanguage()
let camera = 'chase'
let soundOn = store.get('sound') ?? false
let state = null
let sim = null
let flight = null
let crashedAt = null
let scoredAt = -Infinity
let finished = null // the lap that has just ended: { lap, gap, best, at }
let sensorSilent = false
let early = 0 // seconds that a tap on Take off, made too soon, still waits
let tapping = 0 // seconds left of that tap, once the glove is ready for it
let turnedInFlight = false
let link = null // to a phone that is the glove of this screen
let relayedSince = null
let phoneAt = -Infinity
let lastNews = { at: 0 }

const t = key => TEXT[language][key]
const imu = new PhoneImu()
const course = new Course(readBest(store.get(bestKey), place.hoops), place.hoops)
const coach = new Coach(place.hoops, store.get('known'))
const sound = createSound()
const panel = createPanel(t)
const cockpit = new Cockpit({
  imu,
  ready: level,
  turned,
  left: () => {
    unpair()
    turnedInFlight = false
    early = 0
    flight?.setMode('free')
    sound.enable(soundOn)
    if (sim) restart()
  },
})
const remote = new RemoteHand({ imu, gripped: turned, swiped: pixels => swipe.drag(pixels), instead: takeOver })
/** Is a phone in the pilot's hand, this one or a paired one? */
const sensing = () => link ? remote.known : cockpit.sensor === 'live'
// Until the phone has been held still, there is nothing to feed the glove with.
const settling = () => cockpit.starting || (sensing() && !imu.ready)

/**
 * iPhones cannot lock the rotation, and tilting to steer can set it off. The hand has not
 * changed its grip, so the flight goes on, and the new way up is levelled after landing.
 */
function turned() {
  if (state && state.state !== 'idle') turnedInFlight = true
  else level()
}

/** Take the current way of holding the phone as neutral, and start over from there. */
function level() {
  turnedInFlight = false
  flight?.setMode(camera)
  if (sensing()) imu.settle(link ? remote.screenAngle : screenAngle())
  if (sim) restart()
}

function translate() {
  translatePage(language, 'title')
  $('immerseHint').textContent = t(touch ? 'immerseTouch' : 'immerseKeys')
  $('place').textContent = t(`place_${placeName}`)
  showCamera()
  showSound()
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
  const gap = course.gap !== null && performance.now() - scoredAt < GAP_MS ? course.gap : null
  const text = gap !== null ? `${gap < 0 ? '−' : '+'}${Math.abs(gap).toFixed(1)} s`
    : course.best ? `${t('best')} ${course.best.lap.toFixed(1)} s` : `${t('target')} ${place.targets[0]} s`
  setText('best', text)
  $('best').className = gap === null || Math.abs(gap) < 0.05 ? '' : gap < 0 ? 'ahead' : 'behind'
}

// ---------------------------------------------------------------- MicroPython

const serial = []
function print(line) {
  serial.push(line)
  if (serial.length > 7) serial.shift()
  $('serial').textContent = serial.join('\n')
}

async function boot() {
  const { python } = await loadFirmware('browser', print)
  return {
    start: (...args) => python.start(...args),
    place: plan => python.place(JSON.stringify(plan)),
    drain: () => python.drain(),
    revive: ({ at, heading }) => python.revive(...at, heading),
    recharge: () => python.recharge(),
    frame: (...args) => JSON.parse(python.frame(...args)),
    motion: (...reading) => python.motion(...reading),
    flick: () => python.flick(),
    faults: (...args) => python.faults(...args),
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
  finished = null
  Object.assign(input, { roll: 0, pitch: 0, yaw: 0 })
  swipe.reset()
  // The cockpit cameras turn with the drone, so "forward" has to turn with it too. So does
  // the brake, which only looks ahead.
  const brake = cockpit.on || $('brake').checked
  sim.start($('link').value, cockpit.on || brake ? 1 : 0, brake)
  applyFaults()
}

// ---------------------------------------------------------------- Input

const hold = (id, name, instead) => holdButton($(id), on => { input[name] = on }, instead)

/** The flight ended in a way that only new parts can fix. */
const spent = s => s.crashed || (s.state === 'idle' && Boolean(s.drone?.empty))

/** Without a link nobody could fly it, nor would it land by itself again. */
const comesBack = s => s.crashed && Boolean(place.rescue) && s.link === 'ok'

/** Does what the pilot means by a press that the glove would not understand. */
function takeOver() {
  if (state && spent(state)) {
    if (comesBack(state)) rescue()
    else restart()
    return true
  }
  if (state?.ready && !settling()) return false
  early = PATIENCE_S
  return true
}

/** Is the tap that came too soon being made now? */
function lateTap(dt) {
  if (early && state?.ready) {
    tapping = TAP_S
    early = 0
  }
  early = Math.max(0, early - dt) // in flight time, which a slow page stretches
  const on = tapping > 0
  tapping = Math.max(0, tapping - dt)
  return on
}

function setupButtons() {
  hold('action', 'action', takeOver)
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
  $('place').addEventListener('click', () => {
    const elsewhere = placeName === 'city' ? 'attic' : 'city', url = new URL(location)
    store.set('place', elsewhere)
    url.searchParams.set('place', elsewhere)
    location.replace(url)
  })
  $('relevel').addEventListener('click', () => {
    early = 0
    if (cockpit.failed) cockpit.start()
    else level()
  })
  $('leave').addEventListener('click', () => cockpit.leave())
  $('immerse').addEventListener('click', immerse)
  $('pair').addEventListener('click', pair)
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(phoneAddress(pairingCode()))
      $('copy').textContent = t('copied')
    } catch (error) {
      console.warn(error)
    }
  })
}

function immerse() {
  if (store.get('sound') === null) soundOn = true
  sound.enable(soundOn)
  showSound()
  flight?.setMode(camera)
  cockpit.enter()
}

// ---------------------------------------------------------------- A phone as the glove

/** One code for as long as the tab lives, so that the phone finds its way back. */
function pairingCode() {
  let code = null
  try { code = sessionStorage.getItem('aeroglove.pair') } catch { /* private window */ }
  if (!isCode(code ?? '')) code = newCode()
  try { sessionStorage.setItem('aeroglove.pair', code) } catch { /* private window */ }
  return code
}

async function pair() {
  const code = pairingCode()
  link = new Link('screen', code, message => {
    phoneAt = performance.now()
    if (message.id) remote.hear(message, phoneAt)
  })
  immerse()
  const { renderSVG } = await import('uqr')
  $('qr').innerHTML = renderSVG(phoneAddress(code), { border: 4, whiteColor: '#ece6d8', blackColor: '#171614' })
}

function unpair() {
  link?.close()
  link = null
  remote.forget()
}

/** The phone shows what this screen says, and vibrates when it is told to. */
function tellPhone(news) {
  const now = performance.now(), text = JSON.stringify(news)
  if (lastNews.text === text && now - lastNews.at < NEWS_MS) return
  lastNews = { text, at: now }
  link.send(news)
}

function watchPhone(s) {
  const now = performance.now()
  if (link.replaced) return cockpit.leave() // this pairing went on in another tab
  if (remote.known && s.state === 'idle' && imu.silent(now - GONE_MS)) {
    remote.forget()
    level()
  }
  relayedSince = link.state === 'relay' ? relayedSince ?? now : null
}

function switchCamera() {
  camera = camera === 'chase' ? 'aboard' : 'chase'
  flight?.setMode(camera)
  showCamera()
}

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
      swipe.drag(e.clientX - drag.x)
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
    if (e.code === 'Space' && takeOver()) return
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
  const turn = swipe.turn(dt) + WRIST_SPEED * ((input.left || on('KeyQ') ? 1 : 0) - (input.right || on('KeyE') ? 1 : 0))

  if (sensing()) {
    const hand = imu.read(dt, turn)
    if (imu.hasGyro) sim.motion(...hand.imu)
    return [hand.roll, hand.pitch, hand.yaw]
  }
  input.yaw += turn * dt
  return [right ? right * KEY_TILT : input.roll, forward ? forward * KEY_TILT : input.pitch, input.yaw]
}

function advance(ticks) {
  // Flight time, not picture time: on a fast screen some pictures pass without a tick, and the
  // glove would take a rotation that was spread over the picture for longer than that.
  const dt = ticks * TICK
  const silent = sensing() && imu.silent(performance.now())
  if (silent !== sensorSilent) {
    sensorSilent = silent
    applyFaults()
  }
  const was = state
  const far = link ? remote.buttons(performance.now()) : {}
  state = sim.frame(ticks, ...readHand(dt),
    input.up || far.up || keys.has('KeyR'), input.down || far.down || keys.has('KeyF'),
    input.action || far.action || keys.has('Space') || lateTap(dt))
  if (state.crashed && !was?.crashed) {
    crashedAt = state.t
    sound.thud(1)
    buzz(120)
  }
  if (state.state === 'idle' && !state.crashed && was?.state === 'landing') sound.thud(0)
  if (comesBack(state) && state.t - crashedAt > place.rescue.after) rescue()
  // What a vibration motor on the glove's ALERT_PIN would do.
  if (state.alert && !was?.alert) buzz(state.drone?.braking ? 40 : 100)
  if (state.drone?.low && was?.drone && !was.drone.low) sound.chime([-5, -12])

  const hoop = course.next
  const scored = course.update(state.pos, state.t)
  if (scored) {
    flight.bump(hoop)
    if (scored === 'hoop') sound.hoop(hoop)
    else sound.chime(scored === 'lap' ? [7, 12] : [7, 12, 16, 19])
    if (scored !== 'hoop' && place.rescue) sim.recharge() // a slow lap takes half a battery
    buzz(scored === 'hoop' ? 15 : 40)
    scoredAt = performance.now()
    if (scored !== 'hoop') finished = { lap: course.lastLap, gap: course.gap, at: scoredAt }
    if (scored === 'best') store.set(bestKey, writeBest(course.best, place.hoops))
    const known = coach.passed(hoop, controls())
    if (known) store.set('known', known)
  }
  coach.look(state, course.next, controls())
}

/** What the pilot steers with, as the hints have to name it. */
const controls = () => sensing() ? 'phone' : !cockpit.on ? 'pad' : touch ? 'swipe' : 'keys'

/** Back in the air at the last hoop, while the clock of the lap runs on. */
function rescue() {
  sim.revive(course.last ?? place.rescue.start)
  state = sim.frame(0, 0, 0, 0, false, false, false) // or this picture would still show the crash
  course.jump()
  flight.jump()
}

function buzz(ms) {
  if (link) link.send({ buzz: ms })
  else if (cockpit.on) navigator.vibrate?.(ms)
}

// ---------------------------------------------------------------- Readouts

const HINTS = {
  tilt: { phone: 'tiltPhone', keys: 'tiltKeys', swipe: 'tiltSwipe', pad: 'flying' },
  climb: { phone: 'climb', keys: 'climbKeys', swipe: 'climb', pad: 'climb' },
  descend: { phone: 'descend', keys: 'descendKeys', swipe: 'descend', pad: 'descend' },
  turn: { phone: 'turnPhone', keys: 'turnKeys', swipe: 'turnSwipe' },
}

function message(s) {
  if (link && !remote.known && s.state === 'idle') {
    const there = link.state !== 'waiting' && performance.now() - phoneAt < PHONE_MS
    return there ? 'tapPhone' : link.online ? 'scan' : 'connecting'
  }
  if (link && settling()) return 'settle'
  if (settling()) return !touch ? 'calibrating' : innerHeight > innerWidth ? 'settlePortrait' : 'settle'
  if (s.crashed) return comesBack(s) ? 'crashedBack' : 'crashed'
  if (($('unplug').checked || sensorSilent) && s.state !== 'idle') return link && sensorSilent ? 'phoneLost' : 'imuLost'
  if (!s.ready) return cockpit.on ? 'calibratingPhone' : 'calibrating'
  if (s.link === 'hold') return 'holding'
  if (s.link === 'lost') return s.state === 'idle' ? 'noLink' : 'failsafe'
  if (s.drone?.empty) return s.state === 'idle' ? 'batteryChange' : 'batteryLanding'
  if (s.state === 'landing') return 'landing'
  if (s.drone?.braking) return 'braking'
  if (s.drone?.blind) return 'blind'
  if (s.state === 'flying' && s.drone?.low) return 'batteryLow'
  if (s.state === 'flying') return coach.lesson ? HINTS[coach.lesson][controls()] : sensing() ? 'flyingLean' : 'flying'
  if (s.gloveFlying) return 'outOfSync'
  if (sensing()) return s.estimate.some(angle => Math.abs(angle) > LEVEL) ? 'levelFirst' : 'takeOffPhone'
  if (cockpit.on) return touch ? 'takeOffTap' : 'takeOffKeys'
  return 'takeOff'
}

/** How the lap went, and what to aim for in the next one. */
function lapNote({ gap }) {
  const how = gap === null ? t('lapFirst') : t(gap < 0 ? 'lapBest' : 'lapSlower').replace('{gap}', Math.abs(gap).toFixed(1))
  const target = place.targets.find(target => target < course.best.lap)
  return target ? `${how} ${t('lapTarget').replace('{target}', target)}` : how
}

function note() {
  if (relayedSince !== null && performance.now() - relayedSince > RELAY_MS) return t('relayed')
  if (!cockpit.failed) return ''
  // Why there is no sensor is for the ground: in the air it would cover the drone.
  return state.state === 'flying' ? t('dragInstead') : `${t('dragInstead')} ${sensorNote(cockpit, t)}`
}

function showStage(s) {
  const what = message(s)
  const flying = s.state === 'flying'
  // Warnings go first; the end of a lap only takes the place of hints.
  const ended = flying && (coach.lesson || what.startsWith('flying')) && finished && performance.now() - finished.at < LAP_MS
  setText('message', ended ? `${finished.lap.toFixed(1)} s` : t(what))
  const text = ended ? lapNote(finished) : note()
  $('note').hidden = !text
  setText('note', text)
  const header = document.querySelector('header')
  header.classList.toggle('result', Boolean(ended))
  // A pilot who needs no hint gets a free view.
  header.classList.toggle('quiet', !ended && !coach.lesson && what.startsWith('flying'))
  $('up').classList.toggle('wanted', coach.climb > 0)
  $('down').classList.toggle('wanted', coach.climb < 0)
  document.body.classList.toggle('flying', flying)
  const action = comesBack(s) ? 'resume' : s.crashed ? 'again' : spent(s) ? 'newBattery' : flying ? 'land' : 'takeOffButton'
  setText('actionLabel', t(action))
  $('pairing').hidden = what !== 'scan'
  if (link) tellPhone({ say: what, action, idle: s.state === 'idle', climb: coach.climb })
  $('relevel').hidden = s.state !== 'idle'
  setText('relevel', t(cockpit.failed ? 'retry' : 'relevel'))
  $('camera').hidden = cockpit.failed && s.state === 'idle' // a narrow phone has no room for both

  $('race').hidden = !flying
  showBest()
  setText('hoop', `${t('hoop')} ${course.next + 1}/${place.hoops.length}`)
  const elapsed = course.elapsed(s.t)
  showBattery('charge', s.drone)
  setText('clock', elapsed === null ? '0.0 s' : `${elapsed.toFixed(1)} s`)

  const [rol, pit] = s.sent
  $('level').firstElementChild.style.transform = `translate(${rol * 0.28}px, ${-pit * 0.28}px)`
}

function showMarker(s) {
  const marker = $('marker')
  const { x, y, front } = flight.locate(place.hoops[course.next].at)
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
  flight = createFlightView($('flight'), place)
  if (cockpit.on) flight.setMode(camera)
  const hand = createHandView($('hand'))
  ;[sim] = await Promise.all([boot(), flight.ready])
  if (place.plan) sim.place(place.plan)
  restart()

  let last = performance.now()
  let owed = 0, busy = 0
  const loop = now => {
    const started = performance.now()
    const dt = Math.min(0.1, Math.max(0, now - last) / 1000) // a hidden tab pauses instead of catching up
    last = now
    if (!settling() || !state) {
      owed += dt
      const ticks = Math.floor(owed / TICK)
      owed -= ticks * TICK
      if (ticks > 0) {
        advance(ticks)
        panel.record(state)
        if (turnedInFlight && state.state === 'idle' && !state.crashed) level()
      }
    }
    if (state) {
      if (link) watchPhone(state)
      else relayedSince = null
      showStage(state)
      sound.update(state.motors, Math.hypot(...state.vel))
      if (!cockpit.on) {
        panel.show(state, $('unplug').checked)
        hand.update(state.hand, !state.ready ? '#dfb15b' : state.link === 'ok' ? '#a6c4a4' : '#e58a72')
      }
      flight.update(state, dt, {
        lag: state.state === 'idle' ? 0 : owed,
        handRoll: sensing() ? state.estimate[0] : 0,
        next: course.next,
        inset: innerWidth > 900 ? 0.08 : 0,
        busy,
      })
      showMarker(state)
    }
    busy = (performance.now() - started) / 1000
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

main().catch(error => {
  console.error(error)
  $('message').textContent = `${t('failed')} ${error.message}`
})
