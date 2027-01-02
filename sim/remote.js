// The phone as the glove of another screen. RemoteSensor runs on the phone and sends what its
// sensors and buttons say; RemoteHand runs next to the simulator and hands it to PhoneImu.
//
// Each packet carries the whole state, counters instead of events, so a lost one costs nothing.
import { MIN_PRESS_MS } from './controls.js'

const SILENCE_MS = 250
export const BUTTONS = ['up', 'down', 'action']

const finite = (...values) => values.every(Number.isFinite)
const short = values => values.map(v => Math.round(v * 1000) / 1000)

/** Takes the place of PhoneImu in the cockpit of the phone. */
export class RemoteSensor {
  constructor(send) {
    this.hasGyro = false
    this._send = send
    this._id = Math.random().toString(36).slice(2, 10)
    this._count = 0
    this._grip = 0
    this._screenAngle = 0
    this._edges = BUTTONS.map(() => 0) // odd while the button is held
    this._swiped = 0
    this._up = null
    this._lastAt = null
    this._spun = [0, 0, 0] // degrees, so that lost packets lose no rotation
  }

  /** The way the phone is held now is the level hand. */
  settle(screenAngle) {
    this._screenAngle = screenAngle
    this._grip++
    this._lastAt = null
  }

  press(name, on) {
    const i = BUTTONS.indexOf(name)
    if (Boolean(this._edges[i] % 2) === on) return
    this._edges[i]++
    this._tell()
  }

  swipe(pixels) {
    this._swiped += pixels
  }

  onOrientation({ beta, gamma }) {
    if (finite(beta, gamma)) this._up = short([beta, gamma])
  }

  // The fields of a sensor event are getters: JSON would write the event as {}.
  onMotion({ accelerationIncludingGravity: a, rotationRate: r }, now) {
    if (!a || !finite(a.x, a.y, a.z)) return
    const dt = this.silent(now) ? 0 : (now - this._lastAt) / 1000
    this._lastAt = now
    this.hasGyro = Boolean(r) && finite(r.alpha, r.beta, r.gamma)
    if (this.hasGyro) this._spun = [r.alpha, r.beta, r.gamma].map((v, i) => this._spun[i] + v * dt)
    this._tell(short([a.x, a.y, a.z, ...this.hasGyro ? [r.alpha, r.beta, r.gamma] : []]))
  }

  silent(now) {
    return this._lastAt === null || now - this._lastAt > SILENCE_MS
  }

  _tell(motion) {
    this._send({
      id: this._id,
      n: ++this._count,
      grip: [this._grip, this._screenAngle],
      edges: this._edges,
      swiped: Math.round(this._swiped),
      up: this._up,
      spun: short(this._spun),
      motion,
    })
  }
}

export class RemoteHand {
  /**
   * `gripped` is called when the phone is held in a new way, `swiped` with pixels, and
   * `instead`, as in holdButton, may take over a press of the action button.
   */
  constructor({ imu, gripped, swiped, instead }) {
    this.screenAngle = 0
    this._imu = imu
    this._gripped = gripped
    this._swiped = swiped
    this._instead = instead
    this.forget()
  }

  /** Start over, as if no phone had ever been there. */
  forget() {
    this.known = false // has a sensor been heard?
    this._last = null
    this._held = BUTTONS.map(() => ({ since: null, until: null }))
  }

  hear(packet, now) {
    const was = this._last
    const same = was?.id === packet.id
    if (same && packet.n <= was.n) return
    this._last = packet
    if (packet.motion) this.known = true
    if (!same || packet.grip[0] !== was.grip[0]) {
      this.screenAngle = packet.grip[1]
      this._gripped()
    }
    if (same) {
      if (packet.swiped !== was.swiped) this._swiped(packet.swiped - was.swiped)
      packet.edges.forEach((edges, i) => { if (edges !== was.edges[i]) this._press(i, edges - was.edges[i], edges % 2, now) })
    }
    if (packet.up) this._imu.onOrientation({ beta: packet.up[0], gamma: packet.up[1] })
    if (!packet.motion) return
    const [x, y, z, alpha, beta, gamma] = packet.motion
    // A phone that still shows an older page does not tell how far it has turned.
    const spun = same && packet.spun && was.spun && alpha !== undefined ? packet.spun.map((v, i) => v - was.spun[i]) : null
    this._imu.onMotion({ accelerationIncludingGravity: { x, y, z }, rotationRate: { alpha, beta, gamma }, spun }, now)
  }

  /** The buttons held right now. A silent phone holds none: a dropout must not cut the motors. */
  buttons(now) {
    if (this._imu.silent(now)) for (const button of this._held) button.since = null
    const held = this._held.map(({ since, until }) => since !== null && (until === null || now < until))
    return Object.fromEntries(BUTTONS.map((name, i) => [name, held[i]]))
  }

  _press(i, edges, on, now) {
    const button = this._held[i]
    if (on || edges > 1) { // more than one: a whole tap fell between two packets
      if (BUTTONS[i] === 'action' && this._instead()) {
        button.since = null
        return
      }
      button.since = now
      button.until = on ? null : now + MIN_PRESS_MS
    } else if (button.since !== null) {
      button.until = Math.max(now, button.since + MIN_PRESS_MS)
    }
  }
}
