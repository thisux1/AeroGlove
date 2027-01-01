// Opens the simulator in a real browser and plays the first minute: take off, a hoop, a crash,
// back in the air, a visit that remembers it, and one without the libraries. It needs Chrome
// (or its path in CHROME) and no packages. Everything after the name is optional:
//
//   node tests/smoke.mjs https://aeroglove.pages.dev --use-angle=vulkan --gl=vulkan
//
// Flags go to Chrome. Without any it draws in software, which is slow and works everywhere.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp' }
const CHROMES = [process.env.CHROME, '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe']
const args = process.argv.slice(2), site = args.find(arg => arg.startsWith('http')), flags = args.filter(arg => arg.startsWith('--'))
const software = !flags.length

function serve() {
  const server = createServer((request, response) => {
    let path = join(ROOT, normalize(decodeURIComponent(new URL(request.url, 'http://local').pathname)))
    if (path.endsWith('/')) path += 'index.html'
    if (!path.startsWith(ROOT) || !existsSync(path)) return response.writeHead(404).end()
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' })
    createReadStream(path).pipe(response)
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

/** Starts Chrome and returns a way to give one tab orders. */
async function open(profile) {
  const path = CHROMES.find(path => path && existsSync(path))
  if (!path) throw new Error('smoke: no Chrome found; put its path in CHROME')
  const chrome = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    `--window-size=${software ? '480,270' : '1280,720'}`, '--mute-audio', ...software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : flags, 'about:blank'])
  const port = await new Promise((resolve, reject) => {
    chrome.stderr.on('data', text => { const found = /ws:\/\/[^:]+:(\d+)/.exec(text); if (found) resolve(found[1]) })
    chrome.once('exit', code => reject(new Error(`smoke: Chrome left with ${code}`)))
  })
  const [tab] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(({ type }) => type === 'page')
  const socket = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise(resolve => socket.addEventListener('open', resolve))
  const waiting = new Map(), complaints = []
  let count = 0
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data)
    if (id) waiting.get(id)(error ? { error } : result)
    if (method === 'Runtime.exceptionThrown') complaints.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') complaints.push(params.args.map(a => a.value ?? a.description).join(' '))
  })
  const send = (method, params = {}) => new Promise(resolve => {
    waiting.set(++count, resolve)
    socket.send(JSON.stringify({ id: count, method, params }))
  })
  await Promise.all([send('Runtime.enable'), send('Page.enable')])
  return { chrome, send, complaints }
}

const server = site ? null : await serve()
const address = site ?? `http://127.0.0.1:${server.address().port}`
const profile = mkdtempSync(join(tmpdir(), 'aeroglove-'))
const { chrome, send, complaints } = await open(profile)
const read = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value
const key = (type, code) => send('Input.dispatchKeyEvent', { type, code, key: code === 'Space' ? ' ' : code.slice(3).toLowerCase() })
const text = id => `document.getElementById('${id}')?.textContent ?? ''`

async function until(what, expression, seconds = software ? 90 : 25) {
  const started = performance.now()
  while (!await read(expression)) {
    if (performance.now() - started > seconds * 1000) {
      throw new Error(`smoke: ${what}: not in ${seconds} s. It says "${await read(text('message'))}", ${await read(text('hoop'))}. ${complaints.join('\n')}`)
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  console.log(`  ok   ${what}, ${((performance.now() - started) / 1000).toFixed(1)} s`)
}

async function takeOff() {
  await until('the page is ready to fly', `/Take off/.test(${text('message')})`)
  await key('keyDown', 'Space')
  // Long enough for the firmware, and for a page that draws a frame per second.
  await send('Runtime.evaluate', { awaitPromise: true, expression: `(async () => {
    await new Promise(resolve => setTimeout(resolve, 150))
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
  })()` })
  await key('keyUp', 'Space')
  await until('it takes off', `!document.getElementById('race').hidden`)
}

try {
  console.log('smoke')
  await send('Emulation.setLocaleOverride', { locale: 'en-US' })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'language', { value: 'en-US' })` })
  await send('Page.navigate', { url: `${address}/sim/?place=city` })
  await takeOff()
  await until('a new pilot hears how to fly', `/^Tilt/.test(${text('message')})`)
  await key('keyDown', 'KeyW')
  await until('it flies through the first hoop', `/ 2\\//.test(${text('hoop')})`)
  await key('keyDown', 'KeyD')
  await until('a wall ends the flight', `/^Crashed/.test(${text('message')})`)
  await key('keyUp', 'KeyD')
  await key('keyUp', 'KeyW')
  await until('it is back in the air, on the same lap', `!document.getElementById('race').hidden && / 2\\//.test(${text('hoop')}) && parseFloat(${text('clock')}) > 2`)
  await key('keyDown', 'KeyW')
  await key('keyDown', 'KeyD')
  await until('it flies into a wall again', `/^Crashed/.test(${text('message')})`)
  await read(`document.getElementById('cut').click()`)
  await key('keyUp', 'KeyD')
  await key('keyUp', 'KeyW')
  await until('without a link it stays down', `/Restart/.test(${text('actionLabel')})`)
  await new Promise(resolve => setTimeout(resolve, 2000))
  if (!await read(`/Restart/.test(${text('actionLabel')})`)) throw new Error('smoke: back in the air without a link')
  await send('Page.reload')
  await until('the page loads again', `document.readyState === 'complete' && !/Climb/.test(${text('message')})`)
  await takeOff()
  await until('and remembers what the pilot knows', `/Hold Climb/.test(${text('message')})`)
  if (complaints.length) throw new Error(`smoke: the page complains: ${complaints.join('\n')}`)
  await Promise.all([send('Network.enable'), send('Network.setCacheDisabled', { cacheDisabled: true }), send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*'] })])
  for (const page of ['', 'pilot']) {
    await send('Page.navigate', { url: `${address}/sim/${page && `${page}.html`}` })
    await until(`without the libraries the ${page || 'simulator'} page says so`, `location.pathname.includes('/sim/${page}') && /could not start.*connection/.test(${text('message')})`)
  }
} finally {
  const gone = new Promise(resolve => chrome.once('exit', resolve))
  chrome.kill()
  await gone
  server?.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
