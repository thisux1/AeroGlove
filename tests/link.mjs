// sim/link.js between two fake browsers and through the real room of pair/worker.js: the room
// is there first, the direct way comes later and may go away again.
import { registerHooks } from 'node:module'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/** What has to happen gets the time it takes; a busy machine is not a failure. */
async function until(happened, what) {
  for (const end = performance.now() + 5000; !happened();) {
    if (performance.now() > end) check(false, what)
    await wait(1)
  }
  console.log(`  ok   ${what}`)
}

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

/** functions/pair lets in the site and the copies of it on a network at home, and nobody else. */
async function testDoor() {
  const { onRequestGet } = await import('../functions/pair/[code].js')
  const knock = (origin, code = 'a'.repeat(16), as = 'phone') => onRequestGet({
    request: { url: `https://aeroglove.pages.dev/pair/${code}?as=${as}`, headers: new Headers({ origin, upgrade: 'websocket' }) },
    env: { ROOMS: { getByName: () => ({ fetch: () => ({ status: 101 }) }) } },
    params: { code },
  }).status
  const home = ['https://aeroglove.pages.dev', 'http://localhost:8000', 'https://192.168.0.7:8443', 'https://10.0.0.7:8443',
    'https://172.16.0.7:8443', 'https://172.20.10.2:8443', 'https://172.31.0.7:8443']
  const away = ['https://example.com', 'https://172.15.0.7', 'https://172.32.0.7', 'https://172.20.10.2.example.com', 'null']
  check(home.every(origin => knock(origin) === 101), 'the door opens to the site and to copies at home')
  check(away.every(origin => knock(origin) === 403), 'and to no other page')
  check(knock(home[0], 'short') === 404 && knock(home[0], undefined, 'other') === 404, 'nor to a code that is not one')
}

export async function testLink() {
  await testDoor()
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
  await until(() => screen.online && screen.state === 'waiting', 'the screen waits alone')
  screen.send({ v: 0 })
  Peer.blocked = true
  const phone = new Link('phone', code, message => heard.phone.push(message.v))
  await until(() => screen.state === 'relay' && phone.state === 'relay', 'they meet in the room at once')
  phone.send({ v: 1 })
  screen.send({ v: 2 })
  await until(() => relayed === 2 && heard.screen.join() === '1' && heard.phone.join() === '2', 'and hear each other')
  const { ordered, maxRetransmits } = Peer.all[0].options
  check(ordered === false && maxRetransmits === 0, 'the direct way never sends anything twice')

  Peer.blocked = false
  phone._socket.drop(1006)
  await until(() => phone.state === 'waiting' && screen.state === 'waiting', 'a lost network leaves both waiting')
  await until(() => screen.state === 'direct' && phone.state === 'direct', 'back again, they find the direct way')
  phone.send({ v: 3 })
  await until(() => heard.screen.at(-1) === 3 && relayed === 2, 'which spares the room')

  for (const peer of Peer.all) peer.connectionState = 'disconnected'
  phone.send({ v: 4 })
  await until(() => heard.screen.at(-1) === 4 && relayed === 3, 'when it breaks, the room takes over')

  const second = new Link('phone', code, () => {})
  const insisting = setInterval(() => phone.send({ v: 'old' }), 1)
  await until(() => phone.replaced && second.state === 'direct', 'a second phone takes the place of the first')
  heard.screen.length = 0
  await wait(20)
  clearInterval(insisting)
  check(!heard.screen.length, 'which is not heard any more')
  check(phone.state === 'waiting', 'and gives up')
  await wait(700)
  check(!second.replaced, 'which does not fight for it')
  screen._socket.bufferedAmount = second._channel.bufferedAmount = 1e6
  second.send({ v: 5 })
  await wait(5)
  check(!heard.screen.length, 'a crowded way drops instead of queueing')
  second.close()
  await until(() => screen.state === 'waiting', 'a phone that leaves is missed')
  screen.close()
  check(!warned.length, `no complaints ${warned}`)
}
