// How sharp the picture is. A soft one beats a late one, but only when it does come sooner.

const WINDOW = 0.7 // seconds of pictures behind each decision
const LATE = 0.021 // s between pictures: less than 48 per second
const EASY = 0.0178 // everything is in time
const LOST = 0.1 // the page counts no picture as longer, so from here on none looks better than another
const STEP_UP = 1.18

const middle = list => list.sort((a, b) => a - b)[list.length >> 1]

/**
 * Returns a function to call once per picture with the seconds since the last one and how many of
 * them this page was busy. It gives the pixels to draw for each pixel of the page, up to `most`.
 */
export function createGovernor(most, least = Math.min(1, most)) {
  let ratio = most, waits = [], work = [], sum = 0
  let trial = null // the last change, until it is known what it did: { from, late }
  let patience = 6, rest = 0 // seconds without trouble before trying more, and how many so far
  let blunt = 0 // seconds in which fewer pixels are not worth trying
  const change = (to, late) => {
    trial = { from: ratio, late }
    ratio = to
  }
  return (dt, busy = 0) => {
    waits.push(dt), work.push(busy)
    sum += dt
    if (sum < WINDOW) return ratio
    const late = middle(waits), own = middle(work), passed = sum
    waits = [], work = [], sum = 0
    blunt = Math.max(0, blunt - passed)
    const was = trial
    trial = null
    if (was && was.from < ratio && late > EASY) {
      // More was too much: back, and wait longer before the next try.
      ratio = was.from
      patience = Math.min(120, patience * 2)
      rest = 0
    } else if (was && was.from > ratio && late > was.late * 0.94 && late < LOST) {
      // Fewer pixels did not help, so they are not what takes long.
      ratio = was.from
      blunt = 20
    } else if (late > LATE) {
      rest = 0
      if (ratio > least && !blunt && own < late * 0.7) change(Math.max(least, ratio * Math.max(0.7, Math.min(0.9, Math.sqrt(0.0155 / late)))), late)
    } else if (late < EASY && ratio < most) {
      rest += passed
      if (rest > patience) rest = 0, change(Math.min(most, ratio * STEP_UP), late)
    }
    return ratio
  }
}
