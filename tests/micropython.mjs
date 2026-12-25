// Runs the firmware on the real MicroPython interpreter (WebAssembly build):
// boots each board from the flat file layout that gets flashed, then flies.
import { loadMicroPython } from '@micropython/micropython-webassembly-pyscript/micropython.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FILES } from '../sim/files.js'

const root = fileURLToPath(new URL('..', import.meta.url))

async function board(folders) {
  const mp = await loadMicroPython({ heapsize: 16e6, stdout: line => console.log('  ' + line) })
  mp.FS.mkdir('/flash')
  for (const folder of folders) {
    for (const file of readdirSync(`${root}/${folder}`).filter(f => f.endsWith('.py'))) {
      mp.FS.writeFile(`/flash/${file}`, readFileSync(`${root}/${folder}/${file}`, 'utf8'))
    }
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

for (const [name, folders, expected] of [
  ['glove', ['controller', 'shared'], 'assert hw.air.sent > 150, hw.air.sent'],
  ['drone', ['drone', 'shared'], ''],
]) {
  console.log(`boot: ${name}`)
  const mp = await board(folders)
  mp.FS.mkdir('/sim')
  for (const file of ['fakehw.py', 'quad.py']) {
    mp.FS.writeFile(`/sim/${file}`, readFileSync(`${root}/sim/${file}`, 'utf8'))
  }
  mp.runPython(boot(expected))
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

console.log('flight')
;(await simulator()).runPython('import fly\nassert fly.main()')

console.log('web bridge')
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
