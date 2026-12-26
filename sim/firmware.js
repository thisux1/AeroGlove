// Loads MicroPython and the repository's own .py files, laid out flat as on a board.
import { loadMicroPython } from 'micropython'
import { FILES } from './files.js'

/**
 * The published build is one for debugging: on every call it asks the table of functions twice,
 * once to check its own notes, which took half of the time of a flight. The table never changes,
 * so it answers from memory. Only the table of MicroPython is touched, the first one that is asked.
 */
function quickTable() {
  const { prototype } = WebAssembly.Table, { get } = prototype
  prototype.get = function (index) {
    prototype.get = get
    const known = []
    this.get = i => known[i] ??= get.call(this, i)
    return this.get(index)
  }
}

export async function loadFirmware(module, print = () => {}) {
  quickTable()
  const mp = await loadMicroPython({ heapsize: 4 * 1024 * 1024, stdout: print })
  const sources = await Promise.all(FILES.map(async file => {
    const response = await fetch(`../${file}`)
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
    return response.text()
  }))
  mp.FS.mkdir('/flash')
  FILES.forEach((file, i) => mp.FS.writeFile(`/flash/${file.split('/').pop()}`, sources[i]))
  // Left alone it collects garbage after every call from the page, so in every picture. A picture
  // leaves some 50 kB behind.
  mp.runPython('import gc, sys\ngc.threshold(1000000)\nsys.path[:] = ["/flash"]')
  return { python: mp.pyimport(module), read: name => mp.FS.readFile(name) }
}
