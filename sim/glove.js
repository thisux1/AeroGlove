// The phone as the glove of the simulator on another screen: it only sends what its sensors
// and buttons say, and shows what the other side answers.
import { Cockpit, screenAngle } from './cockpit.js'
import { dragSideways, holdButton } from './controls.js'
import { isCode, Link } from './link.js'
import { setText } from './panel.js'
import { BUTTONS, RemoteSensor } from './remote.js'
import { browserLanguage, TEXT, translatePage } from './text.js'

const $ = id => document.getElementById(id)
const SCREEN_SILENT_MS = 1500 // it speaks five times per second
const SHOW_MS = 100
const ALIVE_MS = 1000

const code = location.hash.slice(1)
let language = browserLanguage()
let news = null // the last thing the screen said
let newsAt = -Infinity

const t = key => TEXT[language][key]
const link = isCode(code) ? new Link('phone', code, hear) : null
const sensor = new RemoteSensor(packet => link?.send(packet))
const level = () => sensor.settle(screenAngle())
// The screen decides whether a new grip counts now or after the landing.
const cockpit = new Cockpit({ imu: sensor, ready: level, turned: level, left: () => {} })

function hear(message) {
  if (message.buzz) navigator.vibrate?.(message.buzz)
  if (!message.say) return
  news = message
  newsAt = performance.now()
  show()
}

const screenSilent = () => link.state === 'waiting' || performance.now() - newsAt > SCREEN_SILENT_MS

function what() {
  if (!link) return 'noCode'
  if (link.replaced) return 'replaced'
  if (!link.online && link.state === 'waiting') return 'connecting'
  if (screenSilent()) return 'noScreen'
  if (!cockpit.on) return 'paired'
  if (cockpit.starting) return 'settle'
  if (cockpit.sensor !== 'live') return 'noSensor'
  return news.say
}

function show() {
  const message = what()
  setText('message', t(message))
  const why = cockpit.on && cockpit.sensor && cockpit.sensor !== 'live' ? `sensor_${cockpit.sensor}` : `note_${message}`
  setText('note', t(why) ?? '')
  $('note').hidden = !t(why)
  $('start').hidden = !link || link.replaced
  $('start').disabled = message !== 'paired'
  $('relevel').hidden = !news?.idle
  setText('actionLabel', t(news?.action ?? 'takeOffButton'))
  document.body.classList.toggle('flying', news?.idle === false)
}

function translate() {
  translatePage(language, 'gloveTitle')
  show()
}

for (const name of BUTTONS) holdButton($(name), on => sensor.press(name, on))
dragSideways($('swipe'), pixels => sensor.swipe(pixels))
$('start').addEventListener('click', () => cockpit.enter())
$('leave').addEventListener('click', () => cockpit.leave())
$('relevel').addEventListener('click', level)
$('language').addEventListener('click', () => {
  language = language === 'pt' ? 'en' : 'pt'
  translate()
})
addEventListener('hashchange', () => location.reload()) // another code was scanned
translate()
setInterval(show, SHOW_MS)
setInterval(() => link?.send({ alive: true }), ALIVE_MS)
