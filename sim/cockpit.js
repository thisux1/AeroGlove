// Immersive mode: full screen, screen kept awake, and the phone's sensors as the glove.
// Every browser feature here is optional, and each one may fail without stopping the rest.

const SENSOR_WAIT_MS = 1500
const SCREEN_WAIT_MS = 1200

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export const screenAngle = () => screen.orientation?.angle ?? (window.orientation + 360) % 360

export class Cockpit {
  /**
   * `ready` is called once it is known whether there is a sensor, `turned` when the screen
   * rotates, and `left` when the mode ends, whichever way it does.
   */
  constructor({ imu, ready, turned, left }) {
    this.on = false
    this.sensor = null // 'live', or why there is none: 'insecure', 'denied', 'deniedIos', 'missing'
    this.starting = false
    this._imu = imu
    this._ready = ready
    this._left = left
    this._awake = null
    this._motion = e => {
      imu.onMotion(e, performance.now())
      // Better late than never: the pilot may have allowed the sensor in the meantime.
      if (!this.sensor || this.sensor === 'live' || imu.silent(performance.now())) return
      this.sensor = 'live'
      ready()
    }
    this._orientation = e => imu.onOrientation(e)

    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) this.leave()
    })
    addEventListener('popstate', () => this.leave())
    document.addEventListener('visibilitychange', () => {
      if (this.on && !document.hidden) this._keepAwake()
    })
    const rotated = () => { if (this.on && !this.starting) turned() }
    if (screen.orientation) screen.orientation.addEventListener('change', rotated)
    else addEventListener('orientationchange', rotated)
  }

  /** Call from a tap: permission, full screen and sound all depend on one. */
  async enter() {
    if (this.on) return
    this.on = this.starting = true
    this.sensor = null
    document.body.classList.add('immersive')
    history.pushState({ immersive: true }, '') // so that the back gesture only leaves the mode
    const refused = this._ask()
    const sensors = this._listen(refused)
    // A question on the screen can end the full screen, and with it the mode: one at a time.
    const wide = refused.then(() => Promise.race([this._fillScreen(), pause(SCREEN_WAIT_MS)]))
    this._keepAwake()
    const [sensor] = await Promise.all([sensors, wide])
    if (!this.on) return
    this.sensor = sensor
    this.starting = false
    this._ready()
  }

  leave() {
    if (!this.on) return
    this.on = this.starting = false
    this.sensor = null
    document.body.classList.remove('immersive')
    removeEventListener('devicemotion', this._motion)
    removeEventListener('deviceorientation', this._orientation)
    this._awake?.release()
    this._awake = null
    screen.orientation?.unlock?.()
    if (document.fullscreenElement) document.exitFullscreen()
    if (history.state?.immersive) history.back()
    this._left()
  }

  async _fillScreen() {
    if (!this.on) return
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      await screen.orientation.lock('landscape')
    } catch {
      // iPhones have neither, desktops have no lock: the page still fills the window.
      // After a long look at the question the tap no longer counts, but the next one does.
      if (document.fullscreenEnabled && !document.fullscreenElement) addEventListener('pointerup', () => this._fillScreen(), { once: true })
    }
  }

  /** Did the pilot say no? Both questions have to be raised before the first await. */
  async _ask() {
    const answers = await Promise.allSettled([window.DeviceMotionEvent, window.DeviceOrientationEvent]
      .map(async kind => kind?.requestPermission?.()))
    return answers.some(({ value }) => value === 'denied')
  }

  async _listen(refused) {
    if (!matchMedia('(pointer: coarse)').matches) return 'missing'
    if (!isSecureContext) return 'insecure'
    if (!('DeviceMotionEvent' in window)) return 'missing'
    // Whatever the answer, only the readings tell: browsers disagree on what they reply.
    const no = await refused
    if (!this.on) return null
    this._imu.settle(screenAngle())
    addEventListener('devicemotion', this._motion)
    addEventListener('deviceorientation', this._orientation)
    const deadline = performance.now() + SENSOR_WAIT_MS
    while (this._imu.silent(performance.now())) {
      if (performance.now() > deadline) {
        if (!no && !await this._blocked()) return 'missing'
        return /iPhone|iPad/.test(navigator.userAgent) ? 'deniedIos' : 'denied'
      }
      await pause(50)
    }
    return 'live'
  }

  /** Chrome tells when its own settings hold the sensor back; the others do not know the name. */
  async _blocked() {
    try {
      return (await navigator.permissions.query({ name: 'accelerometer' })).state !== 'granted'
    } catch {
      return false
    }
  }

  async _keepAwake() {
    try {
      const lock = await navigator.wakeLock.request('screen')
      if (this.on) this._awake = lock
      else lock.release()
    } catch {
      // Not supported or battery too low: the screen may dim.
    }
  }
}
