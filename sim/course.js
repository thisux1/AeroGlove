// The hoop course. World axes, as in quad.py: x forward at take-off, y left, z up, metres.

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
  constructor(best = null) {
    this.best = best
    this.reset()
  }

  reset() {
    this.next = 0
    this.startedAt = null
    this.lastLap = null
    this._was = null
  }

  /** Returns 'hoop', 'lap' or 'best' when something was scored, otherwise null. */
  update(position, t) {
    const from = this._was
    this._was = position
    if (!from || !crossing(HOOPS[this.next], from, position)) return null
    const first = this.next === 0
    this.next = (this.next + 1) % HOOPS.length
    if (!first) return 'hoop'
    const lap = this.startedAt === null ? null : t - this.startedAt
    this.startedAt = t
    if (lap === null) return 'hoop'
    this.lastLap = lap
    if (this.best !== null && lap >= this.best) return 'lap'
    this.best = lap
    return 'best'
  }

  elapsed(t) {
    return this.startedAt === null ? null : t - this.startedAt
  }
}
