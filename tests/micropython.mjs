// Runs the firmware on the real MicroPython interpreter (WebAssembly build):
// boots each board from the flat file layout that gets flashed, then flies.
import { loadMicroPython } from '@micropython/micropython-webassembly-pyscript/micropython.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

async function board(folders, separate) {
  const mp = await loadMicroPython({ heapsize: 16e6, stdout: line => console.log('  ' + line) })
  for (const folder of folders) {
    const target = separate ? `/${folder}` : '/flash'
    if (!mp.FS.analyzePath(target).exists) mp.FS.mkdir(target)
    for (const file of readdirSync(`${root}/${folder}`).filter(f => f.endsWith('.py'))) {
      mp.FS.writeFile(`${target}/${file}`, readFileSync(`${root}/${folder}/${file}`, 'utf8'))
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
  const mp = await board(folders, false)
  mp.FS.mkdir('/sim')
  for (const file of ['fakehw.py', 'quad.py']) {
    mp.FS.writeFile(`/sim/${file}`, readFileSync(`${root}/sim/${file}`, 'utf8'))
  }
  mp.runPython(boot(expected))
}

console.log('flight')
const mp = await board(['controller', 'drone', 'shared', 'sim'], true)
mp.runPython(`
import sys
sys.path[:] = ['/controller', '/drone', '/shared', '/sim']
import fly
assert fly.main()
`)
