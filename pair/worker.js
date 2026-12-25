// Introduces a phone to the screen it will steer, and carries their messages while they have
// no direct connection. One room per pairing code; nothing is stored.
import { DurableObject } from 'cloudflare:workers'

const REPLACED = 4001
const MAX_LENGTH = 16 * 1024
const MAX_PER_SECOND = 200 // the sensor makes 60

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this._second = this._count = 0
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  fetch(request) {
    const role = new URL(request.url).searchParams.get('as')
    // Whoever comes back after losing the network is still sitting in the old socket.
    for (const old of this._open(role)) old.close(REPLACED, 'replaced')
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [role])
    const peers = this._open(other(role))
    if (peers.length) for (const socket of [server, ...peers]) socket.send('{"peer":true}')
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(socket, message) {
    if (socket.readyState !== WebSocket.OPEN) return // replaced, and still talking
    const second = Math.floor(Date.now() / 1000)
    if (second !== this._second) {
      this._second = second
      this._count = 0
    }
    if (++this._count > 2 * MAX_PER_SECOND) return socket.close(1008, 'too fast')
    if (typeof message !== 'string' || message.length > MAX_LENGTH) return socket.close(1009, 'too long')
    for (const peer of this._open(other(this._role(socket)))) peer.send(message)
  }

  webSocketClose(socket) {
    socket.close()
    const role = this._role(socket)
    if (this._open(role).length) return // replaced, not gone
    for (const peer of this._open(other(role))) peer.send('{"peer":false}')
  }

  _role(socket) {
    return this.ctx.getTags(socket)[0]
  }

  _open(role) {
    return this.ctx.getWebSockets(role).filter(socket => socket.readyState === WebSocket.OPEN)
  }
}

const other = role => role === 'phone' ? 'screen' : 'phone'

// Only the site reaches the rooms, through functions/pair.
export default { fetch: () => new Response(null, { status: 404 }) }
