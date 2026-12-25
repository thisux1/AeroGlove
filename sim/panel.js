// The side panel: hand, radio and drone, in the order the signal travels.

const $ = id => document.getElementById(id)
const HISTORY_S = 8
const CHARTS = [['rollChart', 0], ['pitchChart', 1]]
const STICKS = ['rol', 'pit', 'yaw', 'thr']

// How each packet splits into fields, in bytes. See shared/protocol.py.
const ESPNOW_FIELDS = [['seq', 2], ['thr', 2], ['rol', 2], ['pit', 2], ['yaw', 2], ['temp', 2], ['act', 1], ['sum', 1]]
const BLE_FIELDS = [['pad', 1], ['rol', 1], ['pit', 1], ['yaw', 1], ['thr', 1], ['act', 1], ['pad', 1], ['pad', 1]]

export function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text
}

/** Volts, coloured by what the drone thinks of them rather than by thresholds of our own. */
export function showBattery(id, drone) {
  setText(id, drone ? `${drone.volts.toFixed(2)} V` : '–')
  $(id).dataset.tone = drone?.empty ? 'critical' : drone?.low ? 'warning' : ''
}

export function createPanel(t) {
  const css = getComputedStyle(document.documentElement)
  const color = name => css.getPropertyValue(name).trim()
  const history = [] // { t, hand: [roll, pitch], estimate: [roll, pitch] }
  let hover = null
  let fields = null

  for (const [id] of CHARTS) {
    $(id).addEventListener('pointermove', e => { hover = { canvas: e.target, x: e.offsetX } })
    $(id).addEventListener('pointerleave', () => { hover = null; $('tooltip').hidden = true })
  }

  function cell(tag, text, parent) {
    const el = document.createElement(tag)
    el.textContent = text
    parent.append(el)
    return el
  }

  function buildSticks() {
    $('sticks').replaceChildren(...STICKS.map(name => {
      const row = document.createElement('div')
      cell('dt', t(name), row)
      const bar = cell('div', '', row)
      bar.className = 'bar'
      cell('i', '', bar)
      cell('dd', '0', row)
      return row
    }))
  }

  function buildPacket(layout) {
    fields = layout
    $('packet').replaceChildren(...layout.map(([name, bytes]) => {
      const field = document.createElement('div')
      field.style.flexGrow = bytes
      cell('code', '', field)
      cell('small', t(`field_${name}`), field)
      return field
    }))
  }

  function drawChart(canvas, axis) {
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(devicePixelRatio, 2)
    if (!w) return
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

    ctx.font = '12px Archivo, system-ui'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 1
    for (const deg of [30, 0, -30]) {
      ctx.strokeStyle = color('--line')
      ctx.beginPath()
      ctx.moveTo(0, Math.round(y(deg)) + 0.5)
      ctx.lineTo(plot, Math.round(y(deg)) + 0.5)
      ctx.stroke()
      ctx.fillStyle = color('--stone')
      ctx.fillText(`${deg}°`, plot + 8, y(deg))
    }
    ctx.lineJoin = ctx.lineCap = 'round'
    for (const series of ['hand', 'estimate']) {
      // The two usually coincide, so the reference is a wide band under the estimate.
      ctx.lineWidth = series === 'hand' ? 7 : 2
      ctx.strokeStyle = color(`--${series}`)
      ctx.beginPath()
      for (const p of history) ctx.lineTo(x(p.t), y(p[series][axis]))
      ctx.stroke()
    }
    if (hover?.canvas === canvas && history.length) {
      const time = end - (1 - hover.x / plot) * HISTORY_S
      const point = history.reduce((a, b) => Math.abs(b.t - time) < Math.abs(a.t - time) ? b : a)
      ctx.strokeStyle = color('--stone')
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
      cell('i', '', row).className = series
      cell('b', `${point[series][axis].toFixed(1)}°`, row)
      row.append(` ${t(series === 'hand' ? 'trueHand' : 'estimate')}`)
      return row
    }))
    tip.hidden = false
    const box = canvas.getBoundingClientRect()
    const parent = tip.offsetParent.getBoundingClientRect()
    tip.style.left = `${Math.max(0, Math.min(x + 12, parent.width - tip.offsetWidth))}px`
    tip.style.top = `${box.top - parent.top - tip.offsetHeight - 4}px`
  }

  return {
    translate() {
      buildSticks()
      if (fields) buildPacket(fields)
    },
    clear() {
      history.length = 0
    },
    record(s) {
      history.push({ t: s.t, hand: s.hand.slice(0, 2), estimate: s.estimate })
      while (history[0].t < s.t - HISTORY_S) history.shift()
    },
    show(s, unplugged) {
      const layout = s.packet.length === 16 ? BLE_FIELDS : ESPNOW_FIELDS
      if (layout !== fields) buildPacket(layout)
      let at = 0
      layout.forEach(([, bytes], i) => {
        $('packet').children[i].firstChild.textContent = s.packet.slice(at, at += bytes * 2)
      })
      setText('height', `${s.pos[2].toFixed(2)} m`)
      setText('heading', `${Math.round(s.heading)}°`)
      setText('tilt', `${s.tilt.toFixed(0)}°`)
      showBattery('battery', s.drone)
      setText('ahead', s.drone?.ahead ? `${(s.drone.ahead / 100).toFixed(2)} m` : '–')
      $('ahead').dataset.tone = s.drone?.braking ? 'warning' : ''
      setText('heard', s.drone ? `${s.drone.volts.toFixed(2)} V, ${s.drone.height} cm` : '–')
      setText('linkState', t(`link_${s.link}`))
      $('hand-station').dataset.flow = unplugged ? 'broken' : 'ok'
      $('radio-station').dataset.flow = unplugged || s.link === 'lost' ? 'broken' : s.link
      $('drone-station').dataset.link = s.link
      $('hand-station').toggleAttribute('data-fault', unplugged)
      $('radio-station').toggleAttribute('data-fault', !unplugged && s.link === 'lost')
      ;[...$('sticks').children].forEach((row, i) => {
        const value = s.applied[i]
        const bar = row.querySelector('i')
        bar.style.left = `${value < 0 ? 50 + value / 2 : 50}%`
        bar.style.width = `${Math.abs(value) / 2}%`
        bar.style.borderRadius = value < 0 ? '3px 0 0 3px' : '0 3px 3px 0'
        const label = String(value)
        if (row.lastChild.textContent !== label) row.lastChild.textContent = label
      })
      for (const [id, axis] of CHARTS) drawChart($(id), axis)
    },
  }
}
