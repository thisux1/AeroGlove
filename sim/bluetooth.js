// The radio between this page and a real drone: the same Nordic UART service, and the same
// packets, as drone/ble_nus_server.py.

const SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
const TO_DRONE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'
const FROM_DRONE = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'
const STALE_MS = 300
const RETRY_MS = 60
const RECONNECT_MS = 500
const TAKE_OFF = 1

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export class DroneRadio {
  /** `heard` gets the bytes of every notification. */
  constructor({ heard }) {
    this.state = 'off' // 'off', 'connecting', 'on' or 'lost'
    this._heard = heard
    this._device = null
    this._rx = null
    this._busy = false
    this._sticks = null
    this._order = null
  }

  /** Call from a tap: the browser shows its own list of drones. */
  async connect() {
    if (this.state !== 'off') return
    this.state = 'connecting'
    try {
      this._device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] })
      this._device.ongattserverdisconnected = () => this._reconnect()
      await this._open()
    } catch (error) {
      if (this.state === 'connecting') this.state = 'off'
      if (error.name !== 'NotFoundError') throw error // that one is a pilot who closed the list
    }
  }

  async _open() {
    const gatt = await this._device.gatt.connect()
    const service = await gatt.getPrimaryService(SERVICE)
    const rx = await service.getCharacteristic(TO_DRONE)
    const tx = await service.getCharacteristic(FROM_DRONE)
    tx.oncharacteristicvaluechanged = ({ target: { value } }) =>
      this._heard(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
    await tx.startNotifications()
    if (!gatt.connected) throw new Error('disconnected during the handshake')
    this._rx = rx
    this.state = 'on'
  }

  async _reconnect() {
    if (this.state !== 'on') return // connect() or an earlier round is already on it
    this.state = 'lost'
    this._rx = null
    while (this.state === 'lost') {
      try {
        await this._open()
      } catch {
        await pause(RECONNECT_MS)
      }
    }
  }

  /**
   * Bluetooth takes one packet at a time and may take long, so only the newest waits. An
   * order, such as landing, waits apart: the packet after it must not take its place.
   */
  send(packet, action) {
    if (!this._rx) return
    const item = { packet, action, at: performance.now() }
    if (action) {
      this._order = item
      this._sticks = null
    } else {
      this._sticks = item
    }
    this._pump()
  }

  _next() {
    const item = this._order ?? this._sticks
    if (item === this._order) this._order = null
    else this._sticks = null
    return item
  }

  async _pump() {
    if (this._busy) return
    this._busy = true
    // Without a connection this empties the queue: what waited for it belongs to the past.
    for (let item = this._next(); item && this._rx; item = this._next()) {
      const orders = item.action > TAKE_OFF
      // Late sticks, and above all a late take-off, are worse than none. Landing never is.
      if (!orders && performance.now() - item.at > STALE_MS) continue
      try {
        if (orders) await this._rx.writeValueWithResponse(item.packet)
        else await this._rx.writeValueWithoutResponse(item.packet)
      } catch {
        if (orders) this._order ??= item
        await pause(RETRY_MS)
      }
    }
    this._busy = false
  }
}
