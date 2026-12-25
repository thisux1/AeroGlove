// Loads MicroPython and the repository's own .py files, laid out flat as on a board.
import { loadMicroPython } from 'micropython'
import { FILES } from './files.js'

export async function loadFirmware(module, print = () => {}) {
  const mp = await loadMicroPython({ heapsize: 4 * 1024 * 1024, stdout: print })
  const sources = await Promise.all(FILES.map(async file => {
    const response = await fetch(`../${file}`)
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
    return response.text()
  }))
  mp.FS.mkdir('/flash')
  FILES.forEach((file, i) => mp.FS.writeFile(`/flash/${file.split('/').pop()}`, sources[i]))
  mp.runPython('import sys\nsys.path[:] = ["/flash"]')
  return { python: mp.pyimport(module), read: name => mp.FS.readFile(name) }
}
