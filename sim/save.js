// The best lap, as it is kept in the browser.
const VERSION = 2

const idOf = hoops => hoops.map(({ at, heading }) => [...at, heading].join(' ')).join(', ')

/** The best lap of this course, or null. Times flown on other hoops do not count. */
export function readBest(saved, hoops) {
  if (typeof saved === 'number') return { lap: saved, splits: null } // version 1 had nothing but the time
  if (saved?.version !== VERSION || saved.course !== idOf(hoops)) return null
  return { lap: saved.lap, splits: saved.splits }
}

export const writeBest = ({ lap, splits }, hoops) => ({ version: VERSION, course: idOf(hoops), lap, splits })
