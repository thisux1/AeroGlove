// sim/bluetooth.js against a Bluetooth stack that is slow, refuses and disconnects.
import assert from 'node:assert/strict'
import { DroneRadio } from '../sim/bluetooth.js'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const PLAIN = 0, TAKE_OFF = 1, LAND = 2

class FakeDrone {
  constructor() {
    this.written = []
    this.writing = 0
    this.delay = 1
    this.refuse = 0
    this.away = 0
    this.tx = { startNotifications: async () => {} }
    const write = how => async packet => {
      assert.equal(this.writing++, 0, 'two writes at the same time')
      await pause(this.delay)
      this.writing--
      if (this.refuse > 0 || !this.gatt.connected) {
        this.refuse--
        throw new DOMException('GATT operation failed', 'NetworkError')
      }
      this.written.push(`${how}${packet[0]}`)
    }
    this.rx = { writeValueWithResponse: write('sure '), writeValueWithoutResponse: write('') }
    const gatt = this.gatt = {
      connected: false,
      connect: async () => {
        await pause(5)
        if (this.away-- > 0) throw new DOMException('out of range', 'NetworkError')
        gatt.connected = true
        return gatt
      },
      getPrimaryService: async () => ({ getCharacteristic: async id => id.startsWith('6e400002') ? this.rx : this.tx }),
    }
  }

  drop() {
    this.gatt.connected = false
    this.ongattserverdisconnected()
  }
}

async function connected() {
  const drone = new FakeDrone()
  const heard = []
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { bluetooth: { requestDevice: async () => drone } } })
  const radio = new DroneRadio({ heard: bytes => heard.push([...bytes]) })
  await radio.connect()
  assert.equal(radio.state, 'on')
  return { drone, radio, heard, send: (id, action = PLAIN) => radio.send(Uint8Array.of(id), action) }
}

const cases = {
  async 'the newest packet wins while a write is slow'() {
    const { drone, send } = await connected()
    drone.delay = 40
    for (let i = 1; i <= 20; i++) { send(i); await pause(2) }
    await pause(120)
    assert.equal(drone.written[0], '1')
    assert.equal(drone.written.at(-1), '20')
    assert.ok(drone.written.length <= 4, drone.written)
  },
  async 'a landing is not replaced by the packet after it'() {
    const { drone, send } = await connected()
    drone.delay = 30
    send(1); send(2, LAND); send(3); send(4)
    await pause(130)
    assert.deepEqual(drone.written, ['1', 'sure 2', '4'])
  },
  async 'a refused landing is tried again, refused sticks are not'() {
    const { drone, send } = await connected()
    drone.refuse = 3
    send(1)
    await pause(100)
    assert.deepEqual(drone.written, [])
    send(2, LAND)
    await pause(300)
    assert.deepEqual(drone.written, ['sure 2'])
  },
  async 'a take-off that waited too long is dropped, a landing is not'() {
    const { drone, send } = await connected()
    drone.delay = 400
    send(1); send(2, TAKE_OFF)
    await pause(450)
    assert.deepEqual(drone.written, ['1'])
    send(3); send(4, LAND)
    drone.delay = 1
    await pause(500)
    assert.deepEqual(drone.written, ['1', '3', 'sure 4'])
  },
  async 'silence stays silence'() {
    const { drone, send } = await connected()
    send(1)
    await pause(400)
    assert.deepEqual(drone.written, ['1'])
  },
  async 'finds the drone again, without the packets of before'() {
    const { drone, radio, heard, send } = await connected()
    drone.delay = 60
    send(1, LAND)
    drone.away = 1
    drone.drop()
    assert.equal(radio.state, 'lost')
    send(3)
    await pause(700)
    assert.equal(radio.state, 'on')
    drone.written.length = 0
    send(4)
    await pause(100)
    assert.deepEqual(drone.written, ['4'])
    drone.tx.oncharacteristicvaluechanged({ target: { value: new DataView(Uint8Array.of(9, 7, 8).buffer, 1) } })
    assert.deepEqual(heard, [[7, 8]])
  },
  async 'closing the list of devices is not an error'() {
    await connected()
    navigator.bluetooth.requestDevice = async () => { throw new DOMException('cancelled', 'NotFoundError') }
    const radio = new DroneRadio({ heard() {} })
    await radio.connect()
    assert.equal(radio.state, 'off')
    navigator.bluetooth.requestDevice = async () => { throw new DOMException('no adapter', 'SecurityError') }
    await assert.rejects(radio.connect())
    assert.equal(radio.state, 'off')
  },
}

export async function testBluetooth() {
  for (const [name, run] of Object.entries(cases)) {
    await run()
    console.log(`  ok   ${name}`)
  }
}
