// What a new pilot is told: one thing at a time, when the way to the next hoop asks for it,
// and never again once a hoop that needed it has been flown.
const OFF_HEIGHT = 0.35 // m, well inside the radius of a hoop
const ON_HEIGHT = 0.15
const OFF_COURSE = 40 // degrees
const NEAR = 0.8 // m; closer than this the direction to a hoop means nothing

const turnTo = (from, to) => (to - from + 540) % 360 - 180

export class Coach {
  /** `known` is what `passed` left in the save. */
  constructor(hoops, known) {
    this.hoops = hoops
    this.known = new Set(Array.isArray(known) ? known : [])
    this.lesson = null // 'tilt', 'climb', 'descend' or 'turn'
    this.climb = 0 // the height button to press: 1, -1 or 0
  }

  /**
   * `way` names the controls in use: what one hand has learned, other controls have to teach
   * again. With the 'pad' forward is always the way of the take-off, so nobody has to turn.
   */
  look(s, next, way) {
    const { at } = this.hoops[next], up = at[2] - s.pos[2]
    const knows = lesson => this.known.has(`${way}.${lesson}`)
    const far = Math.abs(up) > (this.climb ? ON_HEIGHT : OFF_HEIGHT)
    this.climb = s.state === 'flying' && knows('tilt') && !knows('climb') && far ? Math.sign(up) : 0
    this.lesson = null
    if (s.state !== 'flying') return
    const away = [at[0] - s.pos[0], at[1] - s.pos[1]]
    const off = turnTo(-s.heading, Math.atan2(away[1], away[0]) * 180 / Math.PI)
    if (!knows('tilt')) this.lesson = 'tilt'
    else if (this.climb) this.lesson = this.climb > 0 ? 'climb' : 'descend'
    else if (way !== 'pad' && !knows('turn') && Math.abs(off) > OFF_COURSE && Math.hypot(...away) > NEAR) this.lesson = 'turn'
  }

  /** Hoop `i` was flown. Returns what is known by now if that is news, for the save. */
  passed(i, way) {
    const before = this.known.size, hoop = this.hoops[i], last = this.hoops[i - 1]
    this.known.add(`${way}.tilt`)
    if (last && Math.abs(hoop.at[2] - last.at[2]) > OFF_HEIGHT) this.known.add(`${way}.climb`)
    if (last && Math.abs(turnTo(last.heading, hoop.heading)) > OFF_COURSE) this.known.add(`${way}.turn`)
    return this.known.size > before ? [...this.known] : null
  }
}
