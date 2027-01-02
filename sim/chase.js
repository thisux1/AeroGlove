// The camera that flies with the drone, behind it or on board.
import * as THREE from 'three'

const RAD = Math.PI / 180
const BACK = 0.72 // metres behind the drone, with room for it
const SLOPE = 0.32, STEEP = 1.3 // rad: how far over the drone it stands, with room and without
const TIGHT = 0.5 // share of the way back from which on it has to rise
const BELOW = 0.15 // rad: the drone is that far under the middle of the picture
const LOWEST = 0.25 // rad: never farther than that
const ASIDE = 16 * RAD // the most it looks aside for a hoop: ahead has to stay up
const NEAR = 0.12 // share of the way back that is always left
const CLOSE = 0.26 // metres: nearer than this the drone fills the picture
const GAP = 0.16 // metres to keep from a wall, for the awnings and ledges that stand out of it
const SOON = [0, 0.12, 0.24, 0.36] // s from now: a corner is seen before it is behind the drone
const LATER = [0, 0.2, 0.4, 0.6] // the same for the pilot's camera, which has farther to go
const ENOUGH = 1.2 // metres from the drone that the camera of the pilot rises for, rather than come closer
const RISES = [0, 0.25, 0.5, 0.75, 1, 1.25] // rad
const STEEPEST = 1.45

const UP = new THREE.Vector3(0, 1, 0)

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

/** How much of the way from the drone to a point the camera can go. */
function freeWay({ place, fromScene, beyond }, from, to) {
  const more = 1 + GAP / from.distanceTo(to)
  const share = place.free(fromScene(from), fromScene(beyond.lerpVectors(from, to, more)))
  return clamp(share * more - more + 1, NEAR, 1)
}

/** How high the pilot's camera looks: between the drone and the floor, as far as the drone stays in the picture. */
export const middleOf = height => Math.max(height * 0.6 + 0.3, height - 0.4)

/**
 * The camera that the pilot turns around the drone. It stands where they put it, and when a
 * building comes in between it rises and draws near, looking the same way all along.
 */
export class Roam {
  constructor(camera, place, fromScene) {
    Object.assign(this, { camera, place, fromScene })
    this.snap = true
    this.reach = new Spring() // share of the way that is free
    this.rise = new Spring()
    this.was = new THREE.Vector3()
    this.pace = new THREE.Vector3()
    this.away = new THREE.Vector3()
    this.at = new THREE.Vector3()
    this.to = new THREE.Vector3()
    this.beyond = new THREE.Vector3()
    this.round = new THREE.Spherical()
  }

  /** `seat` is where the pilot put the camera and `aim` what it looks at there. */
  update(dt, drone, seat, aim) {
    const { camera, snap } = this, at = drone.position
    dt = Math.max(dt, 1e-4)
    this.snap = false
    if (snap) this.was.copy(at), this.pace.set(0, 0, 0)
    this.pace.lerp(this.to.subVectors(at, this.was).divideScalar(dt), ease(12, dt))
    this.was.copy(at)

    const least = Math.min(1, ENOUGH / seat.distanceTo(at))
    let rise = 0, most = 0
    for (const higher of RISES) {
      const share = this.room(at, seat, aim, higher)
      if (share > most) rise = higher, most = share
      if (share >= least) break
    }
    if (snap) this.rise.set(rise)
    else this.rise.follow(rise, 5, dt)
    const reach = this.room(at, seat, aim, this.rise.at)
    if (snap) this.reach.set(reach)
    else this.reach.follow(reach, reach < this.reach.at ? 9 : 3, dt)
    this.stand(at, seat, aim, this.rise.at)
    camera.position.lerpVectors(at, this.to, this.reach.at)
    camera.position.y = Math.max(camera.position.y, this.place.floor(this.fromScene(camera.position)) + 0.15)
    camera.up.set(0, 1, 0)
    camera.lookAt(this.away.subVectors(camera.position, this.away))
  }

  /** Where it would stand with all the room there is, in `to`, and which way from what it looks at, in `away`. */
  stand(at, seat, aim, rise) {
    this.round.setFromVector3(this.away.subVectors(seat, aim))
    this.round.phi = Math.min(this.round.phi, Math.max(Math.PI / 2 - STEEPEST, this.round.phi - rise))
    this.to.copy(aim).add(this.away.setFromSpherical(this.round))
  }

  /** How much of the way to there is free, now and soon. */
  room(at, seat, aim, rise) {
    this.stand(at, seat, aim, rise)
    return Math.min(...LATER.map(time => {
      const ahead = this.pace.clone().multiplyScalar(time)
      return freeWay(this, this.at.copy(at).add(ahead), ahead.add(this.to))
    }))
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
    this.dip = new Spring() // how much farther down it looks when it is nearly above the drone
    this.slope.set(SLOPE)
    this.reach = 1 // share of the way back that is free
    this.pace = new THREE.Vector3()
    this.anchor = new THREE.Vector3() // where the drone was a moment ago
    this.was = new THREE.Vector3()
    this.nose = new THREE.Vector3()
    this.beyond = new THREE.Vector3()
    this.from = new THREE.Vector3()
    this.to = new THREE.Vector3()
    this.over = new THREE.Vector3()
    this.look = new THREE.Quaternion()
    this.view = new THREE.Matrix4()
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
    camera.position.lerpVectors(at, this.anchor, this.reach)
    camera.position.add(this.to.set(sin * back, Math.max(back * Math.tan(slope), Math.sqrt(Math.max(0, CLOSE * CLOSE - back * back))), cos * back))
    camera.position.y = Math.max(camera.position.y, this.place.floor(this.fromScene(camera.position)) + 0.2)
    const share = this.free(at, camera.position)
    if (share < 1) {
      const left = share * at.distanceTo(camera.position)
      this.over.copy(at).setY(Math.max(camera.position.y, at.y + CLOSE))
      camera.position.lerpVectors(at, camera.position, share)
      // With its back against the wall there is only room above it.
      const pressed = 1 - smoothstep(left, 0.15, 0.35)
      if (pressed) camera.position.lerp(this.to.lerpVectors(at, this.over, this.free(at, this.over)), pressed)
    }
    const over = Math.atan2(camera.position.y - at.y, Math.hypot(camera.position.x - at.x, camera.position.z - at.z))
    const dip = Math.max(0, over - LOWEST - slope + BELOW)
    if (snap) this.dip.set(dip)
    else this.dip.follow(dip, 14, dt)
    camera.rotation.set(BELOW - slope - this.dip.at, heading, -this.lean * RAD, 'YXZ')
  }

  /** How much of the way back will be free some time from now. */
  room(at, heading, time) {
    const turn = heading + this.heading.speed * time, from = this.from.copy(at).addScaledVector(this.pace, time)
    return this.free(from, this.to.set(from.x + Math.sin(turn) * BACK, from.y + BACK * Math.tan(SLOPE), from.z + Math.cos(turn) * BACK))
  }

  free(from, to) {
    return freeWay(this, from, to)
  }

  /** Watches a fall from where it began: it only goes down after the drone and keeps it in sight. */
  fall(dt, drone) {
    const { camera } = this, at = drone.position
    const beside = Math.hypot(camera.position.x - at.x, camera.position.z - at.z)
    const low = Math.max(at.y + Math.max(0.4, beside), this.place.floor(this.fromScene(camera.position)) + 0.2)
    camera.position.y += Math.min(0, low - camera.position.y) * ease(5, dt)
    const share = this.free(at, camera.position)
    if (share < 1) camera.position.lerp(this.to.lerpVectors(at, camera.position, share), ease(10, dt))
    this.look.setFromRotationMatrix(this.view.lookAt(camera.position, at, UP))
    camera.quaternion.slerp(this.look, ease(8, dt))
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
