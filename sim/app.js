import { loadMicroPython } from 'micropython'
import { FILES } from './files.js'
import { createFlightView, createHandView } from './scene.js'
import { TEXT } from './text.js'

const $ = id => document.getElementById(id)
const TICK = 0.01
const MAX_TILT = 35
const KEY_TILT = 22
const WRIST_SPEED = 110 // degrees per second while a wrist button is held
const HISTORY_S = 8

const input = { roll: 0, pitch: 0, yaw: 0, up: false, down: false, action: false, left: false, right: false }
const keys = new Set()
let language = (navigator.language || 'en').startsWith('pt') ? 'pt' : 'en'
let phone = null
let state = null
let sim = null

const t = key => TEXT[language][key]

function translate() {
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : 'en'
  document.title = t('title')
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t)
  for (const el of document.querySelectorAll('[data-t-label]')) el.setAttribute('aria-label', t(el.dataset.tLabel))
  $('language').textContent = t('otherLanguage')
  buildSticks()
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
    start: link => module.start(link),
    frame: (...args) => JSON.parse(module.frame(...args)),
    flick: () => module.flick(),
    faults: (...args) => module.faults(...args),
  }
}

function applyFaults() {
  $('lossValue').textContent = `${$('loss').value}%`
  sim?.faults($('loss').value / 100, $('cut').checked, $('unplug').checked)
}

function restart() {
  serial.length = 0
  history.length = 0
  Object.assign(input, { roll: 0, pitch: 0, yaw: 0 })
  sim.start($('link').value)
  applyFaults()
}

// ---------------------------------------------------------------- Input

function hold(id, name) {
  const button = $(id)
  const set = on => {
    input[name] = on
    button.classList.toggle('held', on)
  }
  button.addEventListener('pointerdown', e => {
    button.setPointerCapture(e.pointerId)
    set(true)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => set(false))
  button.addEventListener('keydown', e => { if (e.key === 'Enter') set(true) })
  button.addEventListener('keyup', e => { if (e.key === 'Enter') set(false) })
  button.addEventListener('blur', () => set(false))
  button.addEventListener('contextmenu', e => e.preventDefault())
}

function setupInput() {
  for (const name of ['action', 'up', 'down', 'left', 'right']) hold(name, name)
  $('flick').addEventListener('click', () => sim?.flick())
  $('restart').addEventListener('click', () => sim && restart())
  $('link').addEventListener('change', () => sim && restart())
  for (const id of ['loss', 'cut', 'unplug']) $(id).addEventListener('input', applyFaults)
  $('language').addEventListener('click', () => {
    language = language === 'pt' ? 'en' : 'pt'
    translate()
  })

  const pad = $('pad')
  const drag = e => {
    const box = pad.getBoundingClientRect()
    const clamp = v => Math.max(-1, Math.min(1, v))
    input.roll = MAX_TILT * clamp((e.clientX - box.left) / box.width * 2 - 1)
    input.pitch = MAX_TILT * clamp(1 - (e.clientY - box.top) / box.height * 2)
  }
  const release = () => { input.roll = input.pitch = 0 }
  pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); drag(e) })
  pad.addEventListener('pointermove', e => { if (pad.hasPointerCapture(e.pointerId)) drag(e) })
  pad.addEventListener('pointerup', release)
  pad.addEventListener('pointercancel', release)

  const flightKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'KeyG', 'Space',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  addEventListener('keydown', e => {
    const editing = e.target.matches('input, select')
    if (editing || e.ctrlKey || e.metaKey || e.altKey || !flightKeys.includes(e.code)) return
    e.preventDefault() // Space must not also click the focused button
    if (e.code === 'KeyG' && !e.repeat) sim?.flick()
    keys.add(e.code)
  })
  addEventListener('keyup', e => {
    if (e.code === 'Space' && keys.has('Space')) e.preventDefault()
    keys.delete(e.code)
  })
  addEventListener('blur', () => keys.clear())

  if ('DeviceOrientationEvent' in window && matchMedia('(hover: none)').matches) $('phone').hidden = false
  $('phone').addEventListener('click', togglePhone)
}

async function togglePhone() {
  if (phone) {
    removeEventListener('deviceorientation', onTilt)
    phone = null
  } else {
    // iOS only delivers orientation after an explicit permission.
    const ask = DeviceOrientationEvent.requestPermission
    if (ask && await ask.call(DeviceOrientationEvent) !== 'granted') return
    phone = { lastAlpha: null, roll: 0, pitch: 0 }
    addEventListener('deviceorientation', onTilt)
  }
  $('phone').classList.toggle('held', Boolean(phone))
  $('phone').textContent = t(phone ? 'phoneOff' : 'phone')
}

function onTilt({ alpha, beta, gamma }) {
  if (!phone || beta === null) return
  const limit = v => Math.max(-60, Math.min(60, v))
  phone.roll = limit(gamma)
  phone.pitch = limit(-beta)
  if (phone.lastAlpha !== null) input.yaw += ((alpha - phone.lastAlpha + 540) % 360) - 180
  phone.lastAlpha = alpha
}

function readHand(dt) {
  const on = (...codes) => codes.some(c => keys.has(c)) ? 1 : 0
  const right = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft')
  const forward = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown')
  const turn = (input.left || on('KeyQ') ? 1 : 0) - (input.right || on('KeyE') ? 1 : 0)
  input.yaw += turn * WRIST_SPEED * dt
  const base = phone ?? input
  return [
    right ? right * KEY_TILT : base.roll,
    forward ? forward * KEY_TILT : base.pitch,
    input.yaw,
    input.up || Boolean(on('KeyR')),
    input.down || Boolean(on('KeyF')),
    input.action || Boolean(on('Space')),
  ]
}

// ---------------------------------------------------------------- Readouts

const history = [] // { t, hand: [roll, pitch], estimate: [roll, pitch] }
const charts = [['rollChart', 0], ['pitchChart', 1]]
let hover = null

function buildSticks() {
  $('sticks').replaceChildren(...['rol', 'pit', 'yaw', 'thr'].map(name => {
    const row = document.createElement('div')
    const dt = document.createElement('dt')
    const bar = document.createElement('div')
    bar.className = 'bar'
    bar.append(document.createElement('i'))
    dt.textContent = t(name)
    row.append(dt, bar, document.createElement('dd'))
    return row
  }))
}

const css = getComputedStyle(document.documentElement)
const color = name => css.getPropertyValue(name).trim()

function drawChart(canvas, axis) {
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(devicePixelRatio, 2)
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const plot = w - 34
  const y = deg => h / 2 - Math.max(-45, Math.min(45, deg)) / 45 * (h / 2 - 6)
  const end = history.length ? history[history.length - 1].t : 0
  const x = time => plot - (end - time) / HISTORY_S * plot

  ctx.font = '11px system-ui'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 1
  for (const deg of [30, 0, -30]) {
    ctx.strokeStyle = color('--line')
    ctx.beginPath()
    ctx.moveTo(0, Math.round(y(deg)) + 0.5)
    ctx.lineTo(plot, Math.round(y(deg)) + 0.5)
    ctx.stroke()
    ctx.fillStyle = color('--ink-2')
    ctx.fillText(`${deg}°`, plot + 8, y(deg))
  }
  ctx.lineJoin = ctx.lineCap = 'round'
  for (const series of ['hand', 'estimate']) {
    // The two lines usually coincide, so the reference is a wide band under the estimate.
    ctx.lineWidth = series === 'hand' ? 6 : 2
    ctx.strokeStyle = color(`--${series}`)
    ctx.beginPath()
    for (const p of history) ctx.lineTo(x(p.t), y(p[series][axis]))
    ctx.stroke()
  }
  if (hover?.canvas === canvas && history.length) {
    const time = end - (1 - hover.x / plot) * HISTORY_S
    const point = history.reduce((a, b) => Math.abs(b.t - time) < Math.abs(a.t - time) ? b : a)
    ctx.strokeStyle = color('--ink-2')
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x(point.t), 0)
    ctx.lineTo(x(point.t), h)
    ctx.stroke()
    showTooltip(canvas, x(point.t), point, axis)
  }
}

function showTooltip(canvas, x, point, axis) {
  const tip = $('tooltip')
  tip.replaceChildren(...['hand', 'estimate'].map(series => {
    const row = document.createElement('div')
    const key = document.createElement('i')
    const value = document.createElement('b')
    key.className = series
    value.textContent = `${point[series][axis].toFixed(1)}°`
    row.append(key, value, ` ${t(series === 'hand' ? 'trueHand' : 'estimate')}`)
    return row
  }))
  tip.hidden = false
  const box = canvas.getBoundingClientRect()
  const parent = tip.offsetParent.getBoundingClientRect()
  tip.style.left = `${Math.max(0, Math.min(x + 12, parent.width - tip.offsetWidth))}px`
  tip.style.top = `${box.top - parent.top - tip.offsetHeight - 4}px`
}

function setupCharts() {
  for (const [id] of charts) {
    $(id).addEventListener('pointermove', e => { hover = { canvas: e.target, x: e.offsetX } })
    $(id).addEventListener('pointerleave', () => { hover = null; $('tooltip').hidden = true })
  }
}

function message(s) {
  if (s.crashed) return 'crashed'
  if ($('unplug').checked && s.state !== 'idle') return 'imuLost'
  if (!s.ready) return 'calibrating'
  if (s.link === 'hold') return 'holding'
  if (s.link === 'lost') return s.state === 'idle' ? 'noLink' : 'failsafe'
  if (s.state === 'landing') return 'landing'
  if (s.state === 'flying') return 'flying'
  return s.gloveFlying ? 'outOfSync' : 'takeOff'
}

// The 14-byte ESP-NOW frame is easier to read split into its fields.
const FRAME_FIELDS = [4, 4, 4, 4, 4, 4, 2, 2]
function groupPacket(hex) {
  const fields = hex.length === 28 ? FRAME_FIELDS : Array(hex.length / 2).fill(2)
  let i = 0
  return fields.map(n => hex.slice(i, i += n)).join(' ')
}

function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text
}

function showReadouts(s) {
  setText('message', t(message(s)))
  setText('packet', groupPacket(s.packet))
  setText('height', `${s.pos[2].toFixed(2)} m`)
  setText('heading', `${Math.round(s.heading)}°`)
  setText('tilt', `${s.tilt.toFixed(0)}°`)
  $('linkState').dataset.link = s.link
  setText('linkState', t(`link_${s.link}`))
  ;[...$('sticks').children].forEach((row, i) => {
    const value = s.applied[i]
    const bar = row.querySelector('i')
    bar.style.left = `${value < 0 ? 50 + value / 2 : 50}%`
    bar.style.width = `${Math.abs(value) / 2}%`
    bar.style.borderRadius = value < 0 ? '4px 0 0 4px' : '0 4px 4px 0'
    const label = String(value)
    if (row.lastChild.textContent !== label) row.lastChild.textContent = label
  })
  for (const [id, axis] of charts) drawChart($(id), axis)
}

// ---------------------------------------------------------------- Main loop

async function main() {
  translate()
  setupInput()
  setupCharts()
  const flight = createFlightView($('flight'))
  const hand = createHandView($('hand'))
  sim = await boot()
  restart()

  let last = performance.now()
  let owed = 0
  const loop = now => {
    const dt = Math.min(0.1, (now - last) / 1000) // a hidden tab pauses instead of catching up
    last = now
    owed += dt
    const ticks = Math.floor(owed / TICK)
    owed -= ticks * TICK
    if (ticks > 0) {
      state = sim.frame(ticks, ...readHand(dt))
      history.push({ t: state.t, hand: state.hand.slice(0, 2), estimate: state.estimate })
      while (history[0].t < state.t - HISTORY_S) history.shift()
      showReadouts(state)
    }
    if (state) {
      const led = !state.ready ? '#fbbf24' : state.link === 'ok' ? '#34d399' : '#f87171'
      hand.update(state.hand, led)
      flight.update(state, dt)
    }
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

main().catch(error => {
  console.error(error)
  $('message').textContent = `${t('failed')} ${error.message}`
})
