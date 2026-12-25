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
    this.sensor = null // 'live', or why there is none: 'insecure', 'denied', 'missing'
    this.starting = false
    this._imu = imu
    this._ready = ready
    this._left = left
    this._awake = null
    this._motion = e => imu.onMotion(e, performance.now())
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
    const sensors = this._listen()
    const wide = this._fillScreen()
    this._keepAwake()
    const [sensor] = await Promise.all([sensors, Promise.race([wide, pause(SCREEN_WAIT_MS)])])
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
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      await screen.orientation.lock('landscape')
    } catch {
      // iPhones have neither, desktops have no lock: the page still fills the window.
    }
  }

  async _listen() {
    if (!matchMedia('(pointer: coarse)').matches) return 'missing'
    if (!isSecureContext) return 'insecure'
    if (!('DeviceMotionEvent' in window)) return 'missing'
    try {
      // Only iOS asks. Both questions have to be raised before the first await.
      const answers = await Promise.all([DeviceMotionEvent, DeviceOrientationEvent]
        .map(kind => kind.requestPermission?.() ?? 'granted'))
      if (answers.some(answer => answer !== 'granted')) return 'denied'
    } catch {
      return 'denied'
    }
    if (!this.on) return null
    this._imu.settle(screenAngle())
    addEventListener('devicemotion', this._motion)
    addEventListener('deviceorientation', this._orientation)
    const deadline = performance.now() + SENSOR_WAIT_MS
    while (this._imu.silent(performance.now())) {
      if (performance.now() > deadline) return 'missing'
      await pause(50)
    }
    return 'live'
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
