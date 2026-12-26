// What the simulator and the pilot page do alike with fingers.

export const WRIST_SPEED = 110 // degrees per second while a wrist button is held
const SWIPE_DEG = 0.35 // of wrist per pixel dragged
export const MIN_PRESS_MS = 70 // a quick tap still has to outlast the firmware's debounce

export const clamp = (v, limit = 1) => Math.max(-limit, Math.min(limit, v))

/** Calls `apply` with true while the button is held. `instead` may take over the press. */
export function holdButton(button, apply, instead) {
  let pressed = false
  let pressedAt = 0
  let release = 0
  const change = on => {
    pressed = on
    apply(on)
    button.classList.toggle('held', on)
  }
  const set = on => {
    if (on === (pressed && !release)) return
    clearTimeout(release)
    release = 0
    const left = pressedAt + MIN_PRESS_MS - performance.now()
    if (on) pressedAt = performance.now()
    if (on || left <= 0) change(on)
    else release = setTimeout(() => { release = 0; change(false) }, left)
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

/** Calls `moved` with the pixels a finger travels sideways over `area`. */
export function dragSideways(area, moved) {
  let x = 0
  area.addEventListener('pointerdown', e => {
    area.setPointerCapture(e.pointerId)
    x = e.clientX
  })
  area.addEventListener('pointermove', e => {
    if (!area.hasPointerCapture(e.pointerId)) return
    moved(e.clientX - x)
    x = e.clientX
  })
}

const LEAN_TURN = 2.6 // degrees per second of turn for each degree of lean

/**
 * Leaning into a curve turns the drone too, as on a bicycle, so that nobody has to spin around.
 * Only while also going forward: otherwise it slides sideways, as the real one does.
 */
export function leanTurn(roll, pitch) {
  return -LEAN_TURN * clamp(roll, 25) * clamp(Math.max(0, pitch) / 10, 1)
}

/** A swipe is paid out as a wrist turn the firmware can follow, not as a jump. */
export class Swipe {
  constructor() {
    this._owed = 0
  }

  drag(pixels) {
    this._owed -= pixels * SWIPE_DEG
  }

  reset() {
    this._owed = 0
  }

  /** Degrees per second for the next `dt` seconds. */
  turn(dt) {
    const speed = clamp(this._owed * 12, WRIST_SPEED)
    this._owed -= speed * dt
    return speed
  }
}
