// sim/link.js between two fake browsers and through the real room of pair/worker.js: the room
// is there first, the direct way comes later and may go away again.
import { registerHooks } from 'node:module'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function check(ok, what) {
  if (!ok) throw new Error(`link: ${what}`)
  console.log(`  ok   ${what}`)
}

const OPEN = 1, CLOSING = 2, CLOSED = 3
let room = null
let relayed = 0

/** The end of a socket that the room holds. */
class Server {
  readyState = OPEN

  send(data) {
    if (this.readyState !== OPEN) throw new TypeError('closing')
    setTimeout(() => this.client.onmessage({ data }))
  }

  close(code = 1000) {
    if (this.readyState !== OPEN) return
    this.readyState = CLOSING
    setTimeout(() => this.client.drop(code), 10)
  }
}

class Socket {
  static OPEN = OPEN

  constructor(url) {
    this.bufferedAmount = 0
    setTimeout(() => {
      this.server = room.fetch({ url }).webSocket
      this.server.client = this
      this.onopen()
    })
  }

  send(data) {
    if (data === 'ping') return
    if (!/round/.test(data)) relayed++
    setTimeout(() => room.webSocketMessage(this.server, data))
  }

  drop(code) {
    this.server.readyState = CLOSED
    room.webSocketClose(this.server)
    this.onclose({ code })
  }

  close() {
    this.drop(1000)
  }
}

async function openRoom() {
  registerHooks({
    resolve: (name, context, next) => name === 'cloudflare:workers'
      ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx) { this.ctx = ctx } }', shortCircuit: true }
      : next(name, context),
  })
  const sockets = []
  Object.assign(globalThis, {
    WebSocketRequestResponsePair: class {},
    WebSocketPair: function () { this[0] = this[1] = new Server() },
    Response: class { constructor(body, init) { Object.assign(this, init) } },
  })
  const { Room } = await import('../pair/worker.js')
  room = new Room({
    setWebSocketAutoResponse() {},
    acceptWebSocket: (socket, tags) => sockets.push([socket, tags]),
    getTags: socket => sockets.find(([other]) => other === socket)[1],
    getWebSockets: role => sockets.filter(([, tags]) => tags.includes(role)).map(([socket]) => socket),
  })
}

class Peer {
  static all = []
  static blocked = false

  constructor() {
    this.connectionState = 'new'
    Peer.all.push(this)
  }

  createDataChannel(name, options) {
    this.options = options
    return this.channel = { readyState: 'connecting', bufferedAmount: 0 }
  }

  async setLocalDescription() {
    this.localDescription = { type: this.channel ? 'offer' : 'answer', from: Peer.all.indexOf(this) }
    const { from } = this.localDescription
    setTimeout(() => this.onicecandidate({ candidate: { of: from } })) // never before the promise settles
  }

  async setRemoteDescription({ type, from }) {
    this.described = true
    if (type !== 'answer' || Peer.blocked) return
    const far = Peer.all[from], near = this
    far.channel = { readyState: 'open', bufferedAmount: 0, send: data => setTimeout(() => near.channel.onmessage?.({ data })) }
    Object.assign(near.channel, { readyState: 'open', send: data => setTimeout(() => far.channel.onmessage?.({ data })) })
    near.connectionState = far.connectionState = 'connected'
    far.ondatachannel({ channel: far.channel })
    Object.assign(near, { far }), Object.assign(far, { far: near })
  }

  async addIceCandidate() {
    if (!this.described) throw new Error('candidate before the description')
  }

  close() {
    this.connectionState = 'closed'
    for (const channel of [this.channel, this.far?.channel]) if (channel) channel.readyState = 'closed'
  }
}

export async function testLink() {
  Object.assign(globalThis, { window: globalThis, location: new URL('http://localhost:8000/sim/'), WebSocket: Socket, RTCPeerConnection: Peer })
  await openRoom()
  const { isCode, Link, newCode, phoneAddress } = await import('../sim/link.js')
  const code = newCode()
  check(isCode(code) && code !== newCode() && !isCode(`${code}a`) && !isCode(''), 'codes')
  check(phoneAddress(code) === `https://aeroglove.pages.dev/sim/glove#${code}`, 'a local copy sends the phone to the site')

  const warned = []
  console.warn = error => warned.push(error)
  const heard = { screen: [], phone: [] }
  const screen = new Link('screen', code, message => heard.screen.push(message.v))
  await wait(5)
  check(screen.online && screen.state === 'waiting', 'the screen waits alone')
  screen.send({ v: 0 })
  Peer.blocked = true
  const phone = new Link('phone', code, message => heard.phone.push(message.v))
  await wait(20)
  phone.send({ v: 1 })
  screen.send({ v: 2 })
  await wait(5)
  check(screen.state === 'relay' && phone.state === 'relay' && relayed === 2, 'they talk through the room at once')
  check(heard.screen.join() === '1' && heard.phone.join() === '2', 'and hear each other')
  const { ordered, maxRetransmits } = Peer.all[0].options
  check(ordered === false && maxRetransmits === 0, 'the direct way never sends anything twice')

  Peer.blocked = false
  phone._socket.drop(1006)
  await wait(5)
  check(phone.state === 'waiting' && screen.state === 'waiting', 'a lost network leaves both waiting')
  await wait(600)
  check(screen.state === 'direct' && phone.state === 'direct', 'back again, they find the direct way')
  phone.send({ v: 3 })
  await wait(5)
  check(heard.screen.at(-1) === 3 && relayed === 2, 'which spares the room')

  for (const peer of Peer.all) peer.connectionState = 'disconnected'
  phone.send({ v: 4 })
  await wait(5)
  check(heard.screen.at(-1) === 4 && relayed === 3, 'when it breaks, the room takes over')

  const second = new Link('phone', code, () => {})
  const insisting = setInterval(() => phone.send({ v: 'old' }), 1)
  await wait(4)
  heard.screen.length = 0
  await wait(20)
  clearInterval(insisting)
  check(!heard.screen.length, 'from the moment a second phone comes in, the first is not heard')
  check(phone.replaced && phone.state === 'waiting' && second.state === 'direct', 'the second takes its place')
  await wait(700)
  check(!second.replaced, 'which does not fight for it')
  screen._socket.bufferedAmount = second._channel.bufferedAmount = 1e6
  second.send({ v: 5 })
  await wait(5)
  check(!heard.screen.length, 'a crowded way drops instead of queueing')
  second.close()
  await wait(5)
  check(screen.state === 'waiting', 'a phone that leaves is missed')
  screen.close()
  check(!warned.length, `no complaints ${warned}`)
}
