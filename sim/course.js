// The hoop courses, one per place. World axes, as in quad.py: x forward at take-off, y left, z up, metres.

export const HOOP_RADIUS = 0.5

// `heading` is the direction of flight through the hoop, in degrees to the left of x.
export const HOOPS = [
  { at: [1.7, 0, 1.0], heading: 0 },
  { at: [3.1, 1.5, 1.4], heading: 75 },
  { at: [1.5, 3.0, 1.9], heading: 175 },
  { at: [-1.4, 2.7, 1.2], heading: 200 },
  { at: [-3.0, 0.4, 0.8], heading: 275 },
  { at: [-1.5, -1.9, 1.4], heading: 345 },
]

// Up the avenue, across town to the river, under the bridge and back by the houses.
export const CITY_HOOPS = [
  { at: [2.6, 0, 1.2], heading: 0 },
  { at: [9, 0, 2], heading: 0 },
  { at: [13.5, 4.6, 2.8], heading: 90 },
  { at: [13.5, 14.2, 3.2], heading: 90 },
  { at: [12.6, 22.8, 1.7], heading: 125 },
  { at: [7.2, 26.9, 0.3], heading: 180 },
  { at: [1.6, 26.9, 0.3], heading: 180 },
  { at: [-3.2, 23.2, 1.5], heading: 235 },
  { at: [-4.5, 14.2, 2.4], heading: 270 },
  { at: [-4.5, 5.2, 1.6], heading: 270 },
]

// Lap times to aim for, in seconds. They come from the simulated pilot of the tests at three
// speeds, not from people.
export const TARGETS = [45, 30, 22]
export const CITY_TARGETS = [120, 90, 70]

/** Point where the segment a-b goes through the hoop, or null. */
export function crossing({ at, heading }, a, b, radius = HOOP_RADIUS) {
  const h = heading * Math.PI / 180
  const side = p => (p[0] - at[0]) * Math.cos(h) + (p[1] - at[1]) * Math.sin(h)
  const before = side(a), after = side(b)
  if (before * after > 0 || before === after) return null
  const k = before / (before - after)
  const p = a.map((v, i) => v + (b[i] - v) * k)
  return Math.hypot(...p.map((v, i) => v - at[i])) <= radius ? p : null
}

/** Hoops in order; the clock runs from the first hoop until the first hoop again. */
export class Course {
  /** `best` is { lap, splits }: the time of the lap and at each of its hoops. */
  constructor(best = null, hoops = HOOPS) {
    this.best = best
    this.hoops = hoops
    this.reset()
  }

  reset() {
    this.next = 0
    this.startedAt = null
    this.lastLap = null
    this.gap = null // at the last hoop, seconds behind the best lap; negative is ahead of it
    this._splits = [0]
    this._was = null
  }

  /** The hoop flown through last in this lap, or null. */
  get last() {
    return this.startedAt === null ? null : this.hoops.at(this.next - 1)
  }

  /** The drone was put somewhere else: the way there is not a flight through anything. */
  jump() {
    this._was = null
  }

  /** Returns 'hoop', 'lap' or 'best' when something was scored, otherwise null. */
  update(position, t) {
    const from = this._was
    this._was = position
    if (!from || !crossing(this.hoops[this.next], from, position)) return null
    const hoop = this.next, time = this.elapsed(t), { best } = this
    this.next = (hoop + 1) % this.hoops.length
    if (hoop !== 0) {
      this._splits[hoop] = time
      this.gap = best?.splits ? time - best.splits[hoop] : null
      return 'hoop'
    }
    const splits = this._splits
    this._splits = [0]
    this.startedAt = t
    if (time === null) return 'hoop'
    this.lastLap = time
    this.gap = best && time - best.lap
    if (best && time >= best.lap) return 'lap'
    this.best = { lap: time, splits }
    return 'best'
  }

  elapsed(t) {
    return this.startedAt === null ? null : t - this.startedAt
  }
}
