// Connects a phone to the screen it steers. The two meet in a room on the site and talk
// through it at once; as soon as they find a direct way to each other, they take that one.

const SITE = 'https://aeroglove.pages.dev'
const PAGES_DEV_PORT = '8788' // `wrangler pages dev`
// Copies served from a computer have no rooms, so they borrow the ones of the site.
const HOME = /\.pages\.dev$/.test(location.hostname) || location.port === PAGES_DEV_PORT ? location.origin : SITE
const REPLACED = 4001
const PING_MS = 25000
const RETRY_MS = 8000
const CROWDED = 4096 // bytes waiting: whatever joins them would only arrive late
const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567'

export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), v => LETTERS[v % 32]).join('')
export const isCode = text => /^[a-z2-7]{16}$/.test(text)
export const phoneAddress = code => `${HOME}/sim/glove#${code}`

export class Link {
  /** `role` is 'screen' or 'phone'. `heard` gets every message of the other side. */
  constructor(role, code, heard) {
    this.online = false // reaches the room
    this.peer = false // the other side is in the room
    this.replaced = false // another one took this place
    this._role = role
    this._url = `${HOME.replace(/^http/, 'ws')}/pair/${code}?as=${role}`
    this._heard = heard
    this._attempts = 0
    this._round = 0
    this._signals = Promise.resolve()
    this._enter()
  }

  /** 'direct', 'relay' or, with nobody at the other end, 'waiting'. */
  get state() {
    if (this._channel?.readyState === 'open' && this._peer.connectionState === 'connected') return 'direct'
    return this.online && this.peer ? 'relay' : 'waiting'
  }

  /** Every message must stand on its own: some get lost, and none is sent twice. */
  send(message) {
    const way = { direct: this._channel, relay: this._socket }[this.state]
    if (way && way.bufferedAmount < CROWDED) way.send(JSON.stringify(message))
  }

  close() {
    this._closed = true
    clearTimeout(this._later)
    clearInterval(this._pinging)
    this._hangUp()
    this._socket?.close()
  }

  // -------------------------------------------------------------- The room

  _enter() {
    const socket = this._socket = new WebSocket(this._url)
    socket.onopen = () => {
      this.online = true
      this._attempts = 0
      this._pinging = setInterval(() => socket.send('ping'), PING_MS)
    }
    socket.onmessage = ({ data }) => { if (data !== 'pong') this._hear(JSON.parse(data)) }
    socket.onclose = ({ code }) => {
      clearInterval(this._pinging)
      this.online = this.peer = false
      this.replaced = code === REPLACED
      if (this.replaced) this._hangUp()
      else if (!this._closed) this._later = setTimeout(() => this._enter(), Math.min(5000, 500 * 2 ** this._attempts++))
    }
  }

  _hear(message) {
    if ('peer' in message) {
      this.peer = message.peer
      if (this.peer && this._role === 'screen') this._call()
    } else if ('round' in message) {
      this._signals = this._signals.then(() => this._signal(message)).catch(error => console.warn(error))
    } else {
      this._heard(message)
    }
  }

  // -------------------------------------------------------------- The direct way

  _hangUp() {
    clearTimeout(this._retry)
    this._peer?.close()
    this._peer = this._channel = null
  }

  /** Start over with a new connection. Until it stands, the room carries everything. */
  _connect(round) {
    this._hangUp()
    if (!window.RTCPeerConnection) return null
    this._round = round
    const peer = this._peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] })
    peer.onicecandidate = ({ candidate }) => { if (candidate) this._say({ candidate }) }
    peer.onconnectionstatechange = () => {
      if (peer.connectionState !== 'failed' || this._role !== 'screen') return
      this._retry = setTimeout(() => { if (this.peer) this._call() }, RETRY_MS)
    }
    return peer
  }

  _open(channel) {
    this._channel = channel
    channel.onmessage = ({ data }) => this._heard(JSON.parse(data))
  }

  _say(signal) {
    if (this.online) this._socket.send(JSON.stringify({ round: this._round, ...signal }))
  }

  async _call() {
    const peer = this._connect(this._round + 1)
    if (!peer) return
    this._open(peer.createDataChannel('hand', { ordered: false, maxRetransmits: 0 }))
    await peer.setLocalDescription()
    this._say({ description: peer.localDescription })
  }

  async _signal({ round, description, candidate }) {
    if (description?.type === 'offer') {
      const peer = this._connect(round)
      if (!peer) return
      peer.ondatachannel = ({ channel }) => this._open(channel)
      await peer.setRemoteDescription(description)
      await peer.setLocalDescription()
      this._say({ description: peer.localDescription })
    } else if (this._peer && round === this._round) {
      if (description) await this._peer.setRemoteDescription(description)
      else await this._peer.addIceCandidate(candidate)
    }
  }
}
