// Immersive mode: full screen, screen kept awake, and the phone's sensors as the glove.
// Every browser feature here is optional, and each one may fail without stopping the rest.

const SENSOR_WAIT_MS = 1500
const SCREEN_WAIT_MS = 1200

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

const onPhone = () => matchMedia('(pointer: coarse)').matches

export const screenAngle = () => screen.orientation?.angle ?? (window.orientation + 360) % 360

function browserName() {
  const { userAgent } = navigator
  const names = ['MiuiBrowser', 'SamsungBrowser', 'DuckDuckGo', 'Firefox', 'OPR', 'EdgA', 'CriOS', 'FxiOS', 'Chrome', 'Version']
  const name = names.map(name => userAgent.match(new RegExp(`${name}/\\d+`))?.[0]).find(Boolean) ?? '?'
  return (navigator.brave ? 'Brave, ' : '') + name + (/; wv\)/.test(userAgent) ? ', WebView' : '')
}

/** Why the sensor says nothing, with what somebody far from the phone needs to find out more. */
export function sensorNote({ sensor, report }, t) {
  const { browser, answer, setting, heard, empty, tilts } = report
  return `${t(`sensor_${sensor}`)} (${browser}, ${t('sensorAsked')} ${answer}, ${t('sensorSetting')} ${setting}, ${t('sensorHeard')} ${heard}/${empty}/${tilts})`
}

export class Cockpit {
  /**
   * `ready` is called once it is known whether there is a sensor, `turned` when the screen
   * rotates, and `left` when the mode ends, whichever way it does.
   */
  constructor({ imu, ready, turned, left }) {
    this.on = false
    this.sensor = null // 'live', or why there is none: 'insecure', 'denied', 'deniedIos', 'deniedBrave', 'missing'
    this.starting = false
    this._imu = imu
    this._ready = ready
    this._left = left
    this._awake = null
    this._motion = e => {
      this.report.heard++
      if (e.accelerationIncludingGravity?.x == null) this.report.empty++
      imu.onMotion(e, performance.now())
      // Better late than never: the pilot may have allowed the sensor in the meantime.
      if (!this.failed || imu.silent(performance.now())) return
      this.sensor = 'live'
      ready()
      this._fillScreen()
    }
    this._nextTap = e => {
      // The screen may turn with it, and the pilot's hand after it: not at takeoff, not in the air.
      if (document.body.classList.contains('flying') || e.target.closest?.('#action')) return
      removeEventListener('pointerup', this._nextTap)
      this._fillScreen()
    }
    this._orientation = e => {
      if (e.beta != null) this.report.tilts++
      imu.onOrientation(e)
    }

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

  /** Is this a phone whose sensor says nothing? */
  get failed() {
    return this.on && onPhone() && Boolean(this.sensor) && this.sensor !== 'live'
  }

  /** Call from a tap: permission, full screen and sound all depend on one. */
  enter() {
    if (this.on) return
    this.on = true
    document.body.classList.add('immersive')
    history.pushState({ immersive: true }, '') // so that the back gesture only leaves the mode
    this._keepAwake()
    return this.start()
  }

  /** Looks for the sensor, for the first time or again. Call from a tap. */
  async start() {
    if (this.starting) return
    this.starting = true
    this.sensor = null
    const sensor = await this._listen()
    // Some browsers only ask when a page starts to listen, and the full screen would hide or
    // end the question. It would also hide the address bar, where a blocked sensor is allowed.
    if (sensor === 'live' || !onPhone()) await Promise.race([this._fillScreen(), pause(SCREEN_WAIT_MS)])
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
    this._deafen()
    removeEventListener('pointerup', this._nextTap)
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
      // After a long look at a question the tap no longer counts, but a later one does.
      if (document.fullscreenEnabled && !document.fullscreenElement) addEventListener('pointerup', this._nextTap)
    }
  }

  /** Did the pilot say no? Both questions have to be raised before the first await. */
  async _ask() {
    const answers = await Promise.allSettled([window.DeviceMotionEvent, window.DeviceOrientationEvent]
      .map(async kind => kind?.requestPermission?.()))
    this.report.answer = answers.map(({ value, reason }) => value ?? reason?.name ?? '–').join('/')
    return answers.some(({ value }) => value === 'denied')
  }

  _deafen() {
    removeEventListener('devicemotion', this._motion)
    removeEventListener('deviceorientation', this._orientation)
  }

  async _listen() {
    this._deafen()
    this.report = { browser: browserName(), answer: '–', setting: '–', heard: 0, empty: 0, tilts: 0 }
    if (!onPhone()) return 'missing'
    if (!isSecureContext) return 'insecure'
    if (!('DeviceMotionEvent' in window)) return 'missing'
    // Whatever the answer, only the readings tell: browsers disagree on what they reply.
    const refused = await this._ask()
    if (!this.on) return null
    this._imu.settle(screenAngle())
    addEventListener('devicemotion', this._motion)
    addEventListener('deviceorientation', this._orientation)
    const deadline = performance.now() + SENSOR_WAIT_MS
    while (this._imu.silent(performance.now())) {
      if (performance.now() > deadline) {
        const blocked = await this._blocked() || refused
        const apple = /iPhone|iPad/.test(navigator.userAgent)
        // Brave blocks it for every site until told otherwise, far from the address bar.
        if (navigator.brave && !apple) return 'deniedBrave'
        if (!blocked) return 'missing'
        return apple ? 'deniedIos' : 'denied'
      }
      await pause(50)
    }
    return 'live'
  }

  /** Chrome tells when its own settings hold the sensor back; the others do not know the name. */
  async _blocked() {
    try {
      const { state } = await navigator.permissions.query({ name: 'accelerometer' })
      this.report.setting = state
      return state !== 'granted'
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
