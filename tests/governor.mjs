// The sharpness of the picture on made-up devices: which one gets fewer pixels, and gets them back.
import { createGovernor } from '../sim/governor.js'

/** Flies for `seconds`. `gpu` is what a picture takes at full sharpness and `cpu` what the page takes, in ms. */
function fly(govern, seconds, { gpu, cpu, refresh = 1000 / 60 }, most = 2) {
  let ratio = govern(0), changes = 0, late = 0, count = 0
  for (let t = 0; t < seconds;) {
    const takes = Math.max(cpu, 1 + (gpu - 1) * (ratio / most) ** 2)
    const dt = Math.min(0.1, Math.ceil(takes / refresh - 1e-6) * refresh / 1000) // as the page does
    const next = govern(dt, cpu / 1000)
    if (next !== ratio) changes++
    ratio = next
    t += dt
    count++
    if (dt > 0.021) late++
  }
  return { ratio, changes, late: late / count }
}

function check(ok, what, got) {
  if (!ok) throw new Error(`governor: ${what}: ${JSON.stringify(got)}`)
}

export function testGovernor() {
  let got = fly(createGovernor(2), 60, { gpu: 9, cpu: 5 })
  check(got.ratio === 2 && !got.changes, 'a fast device keeps every pixel', got)

  got = fly(createGovernor(2), 60, { gpu: 30, cpu: 5 })
  check(got.ratio < 1.6 && got.ratio >= 1 && got.late < 0.12, 'a slow graphics card gets fewer', got)

  got = fly(createGovernor(2), 60, { gpu: 240, cpu: 5 })
  check(got.ratio === 1, 'one that is too slow for any sharpness gets the fewest', got)

  got = fly(createGovernor(2), 60, { gpu: 9, cpu: 25 })
  check(got.ratio === 2 && got.changes < 2, 'a slow processor does not cost sharpness', got)

  const govern = createGovernor(2)
  got = fly(govern, 15, { gpu: 32, cpu: 5 })
  check(got.ratio < 1.6, 'something else keeps the card busy', got)
  got = fly(govern, 60, { gpu: 9, cpu: 5 })
  check(got.ratio === 2, 'the pixels come back afterwards', got)

  got = fly(createGovernor(2), 120, { gpu: 7, cpu: 4, refresh: 1000 / 120 })
  check(got.ratio === 2 && !got.changes, 'a screen of 120 Hz', got)

  got = fly(createGovernor(2), 300, { gpu: 24, cpu: 5 })
  check(got.changes < 24 && got.late < 0.06, 'it does not go up and down all the time', got)

  got = fly(createGovernor(1), 60, { gpu: 40, cpu: 5 }, 1)
  check(got.ratio === 1, 'never below one pixel for one', got)
  console.log('    ok   eight devices keep their pixels, or their pace')
}
