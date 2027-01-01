// Opens the program of a page, start.js?app or start.js?pilot, and says so when it cannot: the
// libraries come from another site, and without them the program would not even run to complain.
import { browserLanguage, TEXT } from './text.js'

const t = TEXT[browserLanguage()], message = document.getElementById('message')
message.textContent = t.loading
import(`./${new URL(import.meta.url).search.slice(1)}.js`).catch(error => {
  console.error(error)
  message.textContent = `${t.failed} ${t.failedOffline}`
})
