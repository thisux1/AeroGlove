// sim/link.js between two fake browsers: the room is there first, the direct way comes later
// and may go away again.
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function check(ok, what) {
  if (!ok) throw new Error(`link: ${what}`)
  console.log(`  ok   ${what}`)
}

const room = { sockets: {}, relayed: 0 }

class Socket {
  constructor(url) {
    this.role = new URL(url).searchParams.get('as')
    this.bufferedAmount = 0
    setTimeout(() => {
      room.sockets[this.role]?.drop(4001)
      room.sockets[this.role] = this
      this.onopen()
      if (this.other) for (const socket of [this, this.other]) socket.onmessage({ data: '{"peer":true}' })
    })
  }

  get other() {
    return room.sockets[this.role === 'phone' ? 'screen' : 'phone']
  }

  send(data) {
    if (data === 'ping') return
    if (!/round/.test(data)) room.relayed++
    setTimeout(() => this.other?.onmessage({ data }))
  }

  drop(code) {
    if (room.sockets[this.role] === this) delete room.sockets[this.role]
    this.onclose({ code })
    if (code !== 4001) this.other?.onmessage({ data: '{"peer":false}' })
  }

  close() {
    this.drop(1000)
  }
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
  }

  async addIceCandidate() {
    if (!this.described) throw new Error('candidate before the description')
  }

  close() {
    this.connectionState = 'closed'
    if (this.channel) this.channel.readyState = 'closed'
  }
}

export async function testLink() {
  Object.assign(globalThis, { window: globalThis, location: new URL('http://localhost:8000/sim/'), WebSocket: Socket, RTCPeerConnection: Peer })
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
  let phone = new Link('phone', code, message => heard.phone.push(message.v))
  await wait(20)
  phone.send({ v: 1 })
  screen.send({ v: 2 })
  await wait(5)
  check(screen.state === 'relay' && phone.state === 'relay' && room.relayed === 2, 'they talk through the room at once')
  check(heard.screen.join() === '1' && heard.phone.join() === '2', 'and hear each other')
  const { ordered, maxRetransmits } = Peer.all[0].options
  check(ordered === false && maxRetransmits === 0, 'the direct way never sends anything twice')

  Peer.blocked = false
  room.sockets.phone.drop(1006)
  check(phone.state === 'waiting' && screen.state === 'waiting', 'a lost network leaves both waiting')
  await wait(600)
  check(screen.state === 'direct' && phone.state === 'direct', 'back again, they find the direct way')
  phone.send({ v: 3 })
  await wait(5)
  check(heard.screen.at(-1) === 3 && room.relayed === 2, 'which spares the room')

  for (const peer of Peer.all) peer.connectionState = 'disconnected'
  phone.send({ v: 4 })
  await wait(5)
  check(heard.screen.at(-1) === 4 && room.relayed === 3, 'when it breaks, the room takes over')

  const second = new Link('phone', code, () => {})
  await wait(20)
  check(phone.replaced && phone.state === 'waiting' && second.state === 'direct', 'a second phone takes the place of the first')
  await wait(700)
  check(!second.replaced, 'which does not fight for it')
  screen._socket.bufferedAmount = second._channel.bufferedAmount = 1e6
  second.send({ v: 5 })
  await wait(5)
  check(heard.screen.at(-1) === 4, 'a crowded way drops instead of queueing')
  second.close()
  screen.close()
  check(!warned.length, `no complaints ${warned}`)
}
