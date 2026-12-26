// The camera that flies with the drone, behind it or on board.
import * as THREE from 'three'

const RAD = Math.PI / 180
const BACK = 0.72 // metres behind the drone, with room for it
const SLOPE = 0.32, STEEP = 1.3 // rad: how far over the drone it stands, with room and without
const TIGHT = 0.5 // share of the way back from which on it has to rise
const BELOW = 0.15 // rad: the drone is that far under the middle of the picture
const ASIDE = 16 * RAD // the most it looks aside for a hoop: ahead has to stay up
const NEAR = 0.12 // share of the way back that is always left
const GAP = 0.16 // metres to keep from a wall, for the awnings and ledges that stand out of it
const SOON = [0, 0.12, 0.24, 0.36] // s from now: a corner is seen before it is behind the drone

const { clamp, smoothstep } = THREE.MathUtils
const turnOf = angle => Math.atan2(Math.sin(angle), Math.cos(angle))
// Same share of the way per second at any frame rate.
export const ease = (rate, dt) => 1 - Math.exp(-rate * dt)

/**
 * Follows a goal that went from `was` to `goal` during this picture. A plain step towards the goal
 * lags by another distance when a picture takes longer, and that shows as a tremble.
 */
function trail(now, was, goal, k) {
  const slip = (goal - was) / k
  return goal - slip + (now - was + slip) * Math.exp(-k)
}

/** A spring after a moving goal: it starts and ends a turn softly, and in a steady one it is 2 / `stiff` seconds late. */
class Spring {
  constructor() {
    this.at = this.speed = this.goal = 0
  }

  set(goal) {
    this.at = this.goal = goal
    this.speed = 0
  }

  follow(goal, stiff, dt) {
    // Exact for a goal that moves evenly during the picture, so uneven pictures do not show.
    const pace = (goal - this.goal) / dt, late = 2 * pace / stiff
    const off = this.at - this.goal + late, slip = this.speed - pace
    const fade = Math.exp(-stiff * dt), push = (slip + stiff * off) * dt
    this.at = goal - late + (off + push) * fade
    this.speed = pace + (slip - stiff * push) * fade
    this.goal = goal
  }
}

export class Chase {
  /** `place` knows what is in the way. `fromScene` gives its axes. */
  constructor(camera, place, fromScene) {
    Object.assign(this, { camera, place, fromScene })
    this.snap = true
    this.nod = this.lean = this.aside = 0
    this.heading = new Spring()
    this.slope = new Spring()
    this.slope.set(SLOPE)
    this.reach = 1 // share of the way back that is free
    this.pace = new THREE.Vector3()
    this.anchor = new THREE.Vector3() // where the drone was a moment ago
    this.was = new THREE.Vector3()
    this.nose = new THREE.Vector3()
    this.beyond = new THREE.Vector3()
    this.from = new THREE.Vector3()
    this.to = new THREE.Vector3()
  }

  /** `lean` is the roll of the picture in degrees, `next` where the next hoop is. */
  update(dt, drone, { aboard, lean, next }) {
    const { camera, nose, snap } = this
    dt = Math.max(dt, 1e-4)
    this.snap = false
    nose.set(0, 0, -1).applyQuaternion(drone.quaternion)
    const pitch = Math.asin(clamp(nose.y, -1, 1)), turn = Math.atan2(-nose.x, -nose.z)
    // Slowly, because behind each hoop there is another one to look at.
    this.aside += ((aboard ? 0 : this.pull(drone.position, turn, next)) - this.aside) * (snap ? 1 : ease(3, dt))
    if (snap) this.heading.set(turn + this.aside)
    else this.heading.follow(this.heading.goal + turnOf(turn + this.aside - this.heading.goal), aboard ? 60 : 14, dt)
    const heading = this.heading.at
    this.nod += (pitch - this.nod) * (snap ? 1 : ease(12, dt))
    // The picture leans with the hand, so the horizon stays put while the phone tilts.
    this.lean += (lean - this.lean) * (snap ? 1 : ease(18, dt))

    const sin = Math.sin(heading), cos = Math.cos(heading), at = drone.position
    if (aboard) {
      camera.position.set(at.x - sin * 0.078, at.y + 0.034, at.z - cos * 0.078)
      camera.rotation.set(this.nod * 0.45 - 0.08, heading, -this.lean * RAD, 'YXZ')
      this.was.copy(at), this.anchor.copy(at)
      return
    }
    if (snap) this.was.copy(at), this.pace.set(0, 0, 0)
    this.pace.lerp(this.to.subVectors(at, this.was).divideScalar(dt), ease(12, dt))
    for (const axis of ['x', 'y', 'z']) this.anchor[axis] = snap ? at[axis] : trail(this.anchor[axis], this.was[axis], at[axis], 9 * dt)
    this.was.copy(at)

    const room = Math.min(...SOON.map(time => this.room(at, heading, time)))
    this.reach += (room - this.reach) * (snap ? 1 : ease(room < this.reach ? 9 : 2.5, dt))
    // With a wall behind the drone there is no way back, so the camera rises and looks down on it.
    const steep = SLOPE + (STEEP - SLOPE) * smoothstep(1 - this.reach, 1 - TIGHT, 1 - NEAR)
    if (snap) this.slope.set(steep)
    else this.slope.follow(steep, 7, dt)
    const slope = this.slope.at, back = BACK * this.reach
    // It trails less the closer it is, or the drone would leave the picture.
    camera.position.lerpVectors(at, this.anchor, this.reach).add(this.to.set(sin * back, back * Math.tan(slope), cos * back))
    camera.position.y = Math.max(camera.position.y, this.place.floor(this.fromScene(camera.position)) + 0.2)
    const share = this.free(at, camera.position)
    if (share < 1) camera.position.lerpVectors(at, camera.position, share)
    camera.rotation.set(BELOW - slope, heading, -this.lean * RAD, 'YXZ')
  }

  /** How much of the way back will be free some time from now. */
  room(at, heading, time) {
    const turn = heading + this.heading.speed * time, from = this.from.copy(at).addScaledVector(this.pace, time)
    return this.free(from, this.to.set(from.x + Math.sin(turn) * BACK, from.y + BACK * Math.tan(SLOPE), from.z + Math.cos(turn) * BACK))
  }

  /** How much of the way from the drone to a point the camera can go. */
  free(from, to) {
    const more = 1 + GAP / from.distanceTo(to)
    const share = this.place.free(this.fromScene(from), this.fromScene(this.beyond.lerpVectors(from, to, more)))
    return clamp(share * more - more + 1, NEAR, 1)
  }

  /** How far to look aside so that a hoop that is about to leave the picture stays in it. */
  pull(at, turn, next) {
    const x = next.x - at.x, z = next.z - at.z, away = Math.hypot(x, z)
    const side = turnOf(Math.atan2(-x, -z) - turn), { fov, aspect } = this.camera
    const seen = Math.atan(Math.tan(fov * RAD / 2) * aspect) * 0.7
    // Neither for one that is being flown through nor for one that is behind.
    const wanted = smoothstep(away, 0.6, 1.4) * (1 - smoothstep(Math.abs(side), 60 * RAD, 85 * RAD))
    return Math.sign(side) * clamp(Math.abs(side) - seen, 0, ASIDE) * wanted
  }
}
