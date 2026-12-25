// Turns the phone's own accelerometer and gyroscope into what an IMU strapped to the
// glove would read, so the firmware can do its real job with a real sensor.
//
// Glove axes: x forward, y left, z up. Phone axes: x right, y top, z out of the screen.

const G = 9.80665
const RAD = Math.PI / 180
const SETTLE_MS = 500
const SILENCE_MS = 250
const MAX_FRESH = 60 // a hidden page keeps hearing the phone, but reads nothing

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
  }

  get ready() {
    return this.axes !== null
  }

  onOrientation({ beta, gamma }) {
    if (!finite(beta, gamma)) return
    const b = beta * RAD, c = gamma * RAD
    this._up = [-Math.cos(b) * Math.sin(c), Math.sin(b), Math.cos(b) * Math.cos(c)]
  }

  onMotion({ accelerationIncludingGravity: a, rotationRate: r }, now) {
    if (!a || !finite(a.x, a.y, a.z)) return
    const accel = [a.x / G, a.y / G, a.z / G]
    this._lastAt = now
    if (!this.ready) {
      this._since ??= now
      this._sum = this._sum.map((v, i) => v + accel[i])
      if (now - this._since >= SETTLE_MS) this._align()
      return
    }
    this.hasGyro = Boolean(r) && finite(r.alpha, r.beta, r.gamma)
    const gyro = this.hasGyro ? [r.alpha * RAD, r.beta * RAD, r.gamma * RAD] : [0, 0, 0]
    this._fresh.push([...this._toGlove(scale(accel, this._sign)), ...this._toGlove(gyro)])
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
  }

  _toGlove(v) {
    return this.axes.map(axis => dot(axis, v))
  }

  /** Has the sensor stopped talking? */
  silent(now) {
    return this._lastAt === null || now - this._lastAt > SILENCE_MS
  }

  /**
   * The reading for the next `dt` seconds: accel in g, gyro in rad/s. `turn` adds a wrist
   * rotation in degrees per second, to the left, for pilots who cannot spin around.
   */
  read(dt, turn = 0) {
    if (this._fresh.length) {
      this._last = this._fresh[0].map((_, i) => this._fresh.reduce((s, row) => s + row[i], 0) / this._fresh.length)
      this._fresh = []
    }
    const [ax, ay, az, gx, gy, gz] = this._last ?? [0, 0, 1, 0, 0, 0]
    const up = this._up ? this._toGlove(this._up) : unit([ax, ay, az])
    this.yaw += (gz / RAD + turn) * dt
    return {
      imu: [ax, ay, az, ...[gx, gy, gz].map((v, i) => v + turn * RAD * up[i])],
      // What the phone's own sensor fusion says, to compare with the firmware's estimate.
      roll: Math.atan2(up[1], up[2]) / RAD,
      pitch: Math.asin(Math.max(-1, Math.min(1, -up[0]))) / RAD,
      yaw: this.yaw,
    }
  }
}
