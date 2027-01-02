// Turns the phone's own accelerometer and gyroscope into what an IMU strapped to the
// glove would read, so the firmware can do its real job with a real sensor.
//
// Glove axes: x forward, y left, z up. Phone axes: x right, y top, z out of the screen.

const G = 9.80665
const RAD = Math.PI / 180
const SETTLE_MS = 500
const SILENCE_MS = 250
const MAX_FRESH = 60 // a hidden page keeps hearing the phone, but reads nothing
const TURN_S = 0.05 // over how long a turn that arrived in one piece is paid out

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const scale = (a, k) => a.map(v => v * k)
const unit = a => scale(a, 1 / Math.hypot(...a))
const finite = (...values) => values.every(Number.isFinite)

export class PhoneImu {
  constructor() {
    this.settle(0)
  }

  /** Take the way the phone is being held now as the level hand. */
  settle(screenAngle) {
    const a = screenAngle * RAD
    this.screenTop = [Math.sin(a), Math.cos(a), 0]
    this.axes = null
    this.hasGyro = false
    this.yaw = 0
    this._sum = [0, 0, 0]
    this._since = null
    this._fresh = []
    this._last = null
    this._lastAt = null
    this._up = null
    this._turn = 0
  }

  get ready() {
    return this.axes !== null
  }

  onOrientation({ beta, gamma }) {
    if (!finite(beta, gamma)) return
    const b = beta * RAD, c = gamma * RAD
    this._up = [-Math.cos(b) * Math.sin(c), Math.sin(b), Math.cos(b) * Math.cos(c)]
  }

  /**
   * `spun` is for readings that come over a network: the degrees turned since the last one that
   * arrived, around the same axes as the rate. Then no delay and no loss bends the attitude.
   */
  onMotion({ accelerationIncludingGravity: a, rotationRate: r, spun = null }, now) {
    if (!a || !finite(a.x, a.y, a.z)) return
    const accel = [a.x / G, a.y / G, a.z / G]
    // After a silence the firmware starts again from gravity, so what was missed is over.
    if (this.silent(now)) {
      this._fresh = []
      this._turn = 0
      spun &&= [0, 0, 0]
    }
    this._lastAt = now
    if (!this.ready) {
      this._since ??= now
      this._sum = this._sum.map((v, i) => v + accel[i])
      if (now - this._since >= SETTLE_MS) this._align()
      return
    }
    this.hasGyro = Boolean(r) && finite(r.alpha, r.beta, r.gamma)
    const gyro = this.hasGyro ? [r.alpha * RAD, r.beta * RAD, r.gamma * RAD] : [0, 0, 0]
    this._spun = Boolean(spun)
    this._fresh.push([...this._toGlove(scale(accel, this._sign)), ...this._toGlove(spun ? scale(spun, RAD) : gyro)])
    if (this._fresh.length > MAX_FRESH) this._fresh.shift()
  }

  _align() {
    // Without an orientation event, assume the screen faces the pilot.
    const facing = [this.screenTop[0], this.screenTop[1], 1]
    // iOS reports gravity with the opposite sign of Android and of the specification.
    this._sign = dot(this._sum, this._up ?? facing) < 0 ? -1 : 1
    const z = unit(scale(this._sum, this._sign))
    // "Away from the pilot" for any grip: the screen's top when flat, its back when upright.
    const away = [this.screenTop[0], this.screenTop[1], -1]
    const x = unit(away.map((v, i) => v - dot(away, z) * z[i]))
    this.axes = [x, cross(z, x), z]
    this._screen = this._toGlove([0, 0, 1])
    // Nearly flat, turning the phone around its screen is how one turns. Upright it is how one tilts.
    this._wheel = Math.max(0, Math.min(1, (1 - this._screen[2] ** 2 - 0.12) / 0.2)) // from 20 to 35 degrees
  }

  _toGlove(v) {
    return this.axes.map(axis => dot(axis, v))
  }

  /** Has the sensor stopped talking? */
  silent(now) {
    return this._lastAt === null || now - this._lastAt > SILENCE_MS
  }

  /**
   * The reading for the next `dt` seconds of flight: accel in g, gyro in rad/s. `turn` adds a wrist
   * rotation in degrees per second, to the left, for pilots who cannot spin around.
   */
  read(dt, turn = 0) {
    const [ax, ay, az, ...spin] = this._spun ? this._catchUp(dt) : this._average()
    const up = this._up ? this._toGlove(this._up) : unit([ax, ay, az])
    let turned = this._turnOf(spin, up)
    const rest = spin.map((v, i) => v - dot(spin, up) * up[i])
    if (this._spun) { // the attitude wants all of it now, but the firmware flies by the speed of a turn
      this._turn += turned * dt
      turned = this._turn / Math.max(dt, TURN_S)
      this._turn -= turned * dt
    }
    turned += turn * RAD
    this.yaw += turned / RAD * dt
    return {
      imu: [ax, ay, az, ...rest.map((v, i) => v + turned * up[i])],
      // What the phone's own sensor fusion says, to compare with the firmware's estimate.
      roll: Math.atan2(up[1], up[2]) / RAD,
      pitch: Math.asin(Math.max(-1, Math.min(1, -up[0]))) / RAD,
      yaw: this.yaw,
    }
  }

  /** What arrived since the last picture, or the same again. */
  _average() {
    if (this._fresh.length) {
      this._last = this._fresh[0].map((_, i) => this._fresh.reduce((s, row) => s + row[i], 0) / this._fresh.length)
      this._fresh = []
    }
    return this._last ?? [0, 0, 1, 0, 0, 0]
  }

  /** Readings that arrive in bunches: half of those waiting, so that a jerk is not averaged away. */
  _catchUp(dt) {
    const rows = this._fresh.splice(0, Math.ceil(this._fresh.length / 2))
    const sum = [0, 1, 2, 3, 4, 5].map(i => rows.reduce((s, row) => s + row[i], 0))
    if (rows.length) this._last = [...sum.slice(0, 3).map(v => v / rows.length), 0, 0, 0]
    return [...(this._last ?? [0, 0, 1]).slice(0, 3), ...sum.slice(3).map(v => v / dt)]
  }

  /**
   * The turn in a rotation, in the same unit. Held upright like a steering wheel, a phone that is
   * tilted sideways also turns about the vertical: that much of it was not meant as a turn.
   */
  _turnOf(spin, up) {
    const turned = dot(spin, up), rise = dot(this._screen, up)
    const flat = this._screen.map((v, i) => v - rise * up[i])
    const wheel = this._wheel * rise * dot(spin, flat) / Math.max(dot(flat, flat), 0.1)
    return turned * wheel > 0 ? Math.sign(turned) * Math.max(0, Math.abs(turned) - Math.abs(wheel)) : turned
  }
}
