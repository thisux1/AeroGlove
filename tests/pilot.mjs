// Flies the course the way a person would: by moving a phone. Shared by the tests and by
// the recording of the preview in the README.
import { HOOPS } from '../sim/course.js'

const RAD = Math.PI / 180
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v))

export class Pilot {
  constructor(phone) {
    this.phone = phone
    this.hoop = 0
    this.through = false
  }

  /** Look at the drone, move the phone and return the height buttons to press. */
  steer(s, dt) {
    const hoop = HOOPS[this.hoop]
    const h = hoop.heading * RAD
    const out = [Math.cos(h), Math.sin(h)]
    const past = (s.pos[0] - hoop.at[0]) * out[0] + (s.pos[1] - hoop.at[1]) * out[1]
    const beside = -(s.pos[0] - hoop.at[0]) * out[1] + (s.pos[1] - hoop.at[1]) * out[0]
    const lifted = Math.abs(s.pos[2] - hoop.at[2]) < 0.2

    // First line up in front of the hoop, then go straight through it.
    if (!this.through && past < -0.3 && Math.abs(beside) < 0.15 && lifted) this.through = true
    const reach = this.through ? 0.45 : -0.75
    if (this.through && past > 0.25) {
      this.hoop = (this.hoop + 1) % HOOPS.length
      this.through = false
    }
    const goal = [0, 1].map(i => hoop.at[i] + out[i] * reach)
    const want = goal.map((g, i) => clamp(1.5 * (g - s.pos[i]), 1.1))
    const push = want.map((v, i) => 26 * (v - s.vel[i]) + 9 * v)

    const yaw = -s.heading * RAD
    const forward = push[0] * Math.cos(yaw) + push[1] * Math.sin(yaw)
    const left = -push[0] * Math.sin(yaw) + push[1] * Math.cos(yaw)
    const off = Math.atan2(Math.sin(h - yaw), Math.cos(h - yaw)) / RAD
    this.phone.target = [clamp(-left, 24), clamp(forward, 24), this.phone.target[2] + clamp(2 * off, 70) * dt]
    const climb = hoop.at[2] - s.pos[2]
    return { up: climb > 0.1, down: climb < -0.1 }
  }
}
