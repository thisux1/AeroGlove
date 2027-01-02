// Runs the firmware on the real MicroPython interpreter (WebAssembly build):
// boots each board from the flat file layout that gets flashed, then flies. Names of parts
// on the command line run only those: node tests/micropython.mjs boot flight
import { loadMicroPython } from '@micropython/micropython-webassembly-pyscript/micropython.mjs'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FILES } from '../sim/files.js'
import { testAttic } from './attic.mjs'
import { testBluetooth } from './bluetooth.mjs'
import { testChase } from './chase.mjs'
import { testCity, testCrash } from './city.mjs'
import './course.mjs'
import { testGovernor } from './governor.mjs'
import { testLink } from './link.mjs'
import { flyLap, flyWithPhone, leanIntoCurves } from './phone.mjs'
import { flyFromAfar, testButtons, testSilence } from './remote.mjs'
import { testSensors } from './sensors.mjs'
import { testTraffic } from './traffic.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

async function board(name) {
  const mp = await loadMicroPython({ heapsize: 16e6, stdout: line => console.log('  ' + line) })
  mp.FS.mkdir('/flash')
  const list = execFileSync('python3', ['flash.py', name, '--list'], { cwd: root, encoding: 'utf8' })
  for (const file of list.trim().split('\n')) {
    mp.FS.writeFile(`/flash/${file.split('/').pop()}`, readFileSync(`${root}/${file}`, 'utf8'))
  }
  return mp
}

// The fakes live outside /flash, so a file missing from the board still fails to import.
const boot = expected => `
import sys
sys.path[:] = ['/sim']
import fakehw, quad
hw = fakehw.Hardware(lambda: 0.5, quad.DRONE)
class Stop(Exception): pass
def on_advance(us):
    if hw.clock.us > 3000000: raise Stop
hw.clock.on_advance = on_advance
for name in hw.modules: sys.modules[name] = hw.modules[name]
sys.path[:] = ['/flash']
try:
    import main
except Stop:
    pass
assert hw.clock.us > 3000000
${expected}
`

async function bootBoards() {
  for (const [name, expected] of [
    ['glove', 'assert hw.air.sent > 150, hw.air.sent'],
    ['drone', ''],
  ]) {
    console.log(`  ${name}`)
    const mp = await board(name)
    mp.FS.mkdir('/sim')
    for (const file of ['fakehw.py', 'room.py', 'quad.py']) {
      mp.FS.writeFile(`/sim/${file}`, readFileSync(`${root}/sim/${file}`, 'utf8'))
    }
    mp.runPython(boot(expected))
  }
}

// The web simulator loads exactly FILES, so a file missing from that list fails here.
async function simulator() {
  const mp = await loadMicroPython({ heapsize: 4 * 1024 * 1024, stdout: line => console.log('  ' + line) })
  mp.FS.mkdir('/flash')
  for (const file of FILES) {
    mp.FS.writeFile(`/flash/${file.split('/').pop()}`, readFileSync(`${root}/${file}`, 'utf8'))
  }
  mp.runPython('import sys\nsys.path[:] = ["/flash"]')
  return mp
}

async function webBridge() {
  const page = (await simulator()).pyimport('browser')
  page.start('espnow')
  const frame = action => JSON.parse(page.frame(1, 0, 0, 0, false, false, action))
  for (let i = 0; i < 200; i++) frame(false)
  const started = performance.now()
  for (let i = 0; i < 300; i++) frame(i < 10)
  const cost = (performance.now() - started) / 300
  console.log(`  ${cost.toFixed(2)} ms of work per 10 ms of flight`)
  if (frame(false).state !== 'flying') throw new Error('web bridge: the drone did not take off')
  if (cost > 8) throw new Error('web bridge: slower than real time')
}

async function phoneAsGlove() {
  const page = (await simulator()).pyimport('browser')
  const failures = []
  for (const options of [
    { screenAngle: 0, elevation: 45 },
    { screenAngle: 0, elevation: 5 },
    { screenAngle: 90, elevation: 70 },
    { screenAngle: 270, elevation: 85 },
    { screenAngle: 0, elevation: 45, ios: true },
    { screenAngle: 90, elevation: 70, ios: true },
    { screenAngle: 270, elevation: 85, ios: true, orientation: false },
    { screenAngle: 90, elevation: 50, gyro: false },
  ]) {
    try {
      flyWithPhone(page, options)
      console.log('  ok  ', JSON.stringify(options))
    } catch (error) {
      failures.push(error)
      console.log('  FAIL', JSON.stringify(options), error.message)
    }
  }
  if (failures.length) throw new Error(`${failures.length} ways of holding the phone failed`)
}

async function lap() {
  const page = (await simulator()).pyimport('browser')
  console.log(`  a lap through the hoops in ${flyLap(page).toFixed(1)} s`)
}

// The same file the pilot page runs, on the interpreter it runs on.
async function pilotPage() {
  const pilot = (await simulator()).pyimport('pilot')
  pilot.boot()
  pilot.motion(0, 0, 1, 0, 0, 0)
  const frame = action => JSON.parse(pilot.frame(1, true, false, false, action))
  for (let i = 0; i < 200; i++) frame(false)
  pilot.hear('80'.repeat(18) + 'a000')
  frame(false)
  for (let i = 0; i < 40; i++) frame(i < 10)
  const { ready, gloveFlying, packet, drone } = frame(false)
  if (!ready || !gloveFlying || drone?.factory !== false) throw new Error('pilot page: no take-off')
  if (!/^[0-9a-f]{16}$/.test(packet)) throw new Error(`pilot page: packet ${packet}`)
}

const parts = {
  boot: bootBoards,
  flight: async () => (await simulator()).runPython('import fly\nassert fly.main()'),
  bridge: webBridge,
  phone: phoneAsGlove,
  lap,
  lean: async () => {
    const page = (await simulator()).pyimport('browser')
    for (const options of [{}, { wheel: true }, { wheel: true, elevation: 65 }]) {
      console.log('  heading after a curve each way:', leanIntoCurves(page, options).map(Math.round).join(' '), JSON.stringify(options))
    }
  },
  pilot: pilotPage,
  bluetooth: testBluetooth,
  remote: async () => {
    testButtons()
    testSilence()
    flyFromAfar((await simulator()).pyimport('browser'))
  },
  link: testLink,
  sensors: testSensors,
  attic: async () => testAttic((await simulator()).pyimport('room')),
  city: () => testCity(simulator),
  crash: () => testCrash(simulator),
  traffic: testTraffic,
  governor: testGovernor,
  chase: testChase,
}
const wanted = process.argv.slice(2)
const unknown = wanted.filter(name => !(name in parts))
if (unknown.length) throw new Error(`no such part: ${unknown}; there are ${Object.keys(parts)}`)
for (const name of wanted.length ? wanted : Object.keys(parts)) {
  console.log(name)
  await parts[name]()
}
