// The camera behind the drone: out of the walls, even when the pictures are not, and with the hoop in sight.
import { Object3D, PerspectiveCamera, Vector3 } from 'three'
import { Chase } from '../sim/chase.js'

const DEG = Math.PI / 180, WALL = 1
const check = (ok, what, got) => { if (!ok) throw new Error(`chase: ${what}: ${JSON.stringify(got)}`) }
const fromScene = ({ x, y, z }) => [-z, -x, y]

/** Everything more than a metre behind the start is a wall, if there is one, or from `corner` on to the right. */
const placeWith = (wall, corner = -Infinity) => ({
  floor: () => 0,
  free([from, side], [to, aside]) {
    if (!wall || to >= -WALL) return 1
    const share = Math.max(0, (from + WALL) / (from - to))
    return -(side + (aside - side) * share) > corner ? share : 1
  },
})

/** Flies `path`, seconds to { at, yaw } in scene axes, and returns what the camera did. */
function film(path, { wall = false, corner, portrait = false, next = new Vector3(0, 2, -50), waits = [1 / 60], seconds = 4 }) {
  const camera = new PerspectiveCamera(portrait ? 78 : 62, portrait ? 390 / 844 : 844 / 390), drone = new Object3D()
  const chase = new Chase(camera, placeWith(wall, corner), fromScene), shots = []
  for (let t = 0, i = 0; t < seconds; i++) {
    const dt = i ? waits[i % waits.length] : 1 / 60
    t += dt
    const { at, yaw = 0 } = path(t)
    drone.position.set(...at)
    drone.rotation.set(0, yaw, 0)
    chase.update(dt, drone, { aboard: false, lean: 0, next })
    camera.updateMatrixWorld()
    const seen = drone.position.clone().project(camera), hoop = next.clone().project(camera)
    shots.push({ t, at: camera.position.clone(), turn: camera.rotation.y, tilt: camera.rotation.x, seen, hoop, off: camera.rotation.y - yaw })
  }
  return shots
}

export function testChase() {
  // Backwards until 10 cm before the wall.
  const backwards = film(t => ({ at: [0, 2, 0.9 * Math.min(1, t / 2)] }), { wall: true })
  const deepest = Math.max(...backwards.map(shot => shot.at.z)), lowest = Math.min(...backwards.map(shot => shot.seen.y))
  check(deepest < WALL - 0.02, 'it stays out of the wall', deepest)
  check(lowest > -0.8, 'and sees all of the drone', lowest)
  const jump = Math.max(...backwards.slice(1).map((shot, i) => shot.at.distanceTo(backwards[i].at)))
  check(jump < 0.04, 'without a jump', jump)

  // Past the corner of a building, 35 cm in front of it.
  const past = film(t => ({ at: [2.4 * t - 4, 2, 0.65] }), { wall: true, corner: 0 })
  const nod = Math.max(...past.slice(1).map((shot, i) => Math.abs(shot.tilt - past[i].tilt) * 60 / DEG))
  check(nod < 100, 'a corner does not make it nod', nod)
  const far = past.map(({ at, t }) => at.distanceTo(new Vector3(2.4 * t - 4, 2, 0.65)))
  const pull = Math.max(...far.slice(1).map((away, i) => Math.abs(away - far[i]) * 60))
  check(pull < 8, 'nor jump at the drone', pull)
  check(past.every(({ at, seen }) => (at.x < 0 || at.z < WALL) && Math.abs(seen.x) < 0.5 && Math.abs(seen.y) < 0.7), 'nor lose the drone', past.find(({ seen }) => Math.abs(seen.x) >= 0.5 || Math.abs(seen.y) >= 0.7))

  // The same curve in even pictures and in uneven ones.
  const curve = t => ({ at: [Math.sin(t) * 2, 2, -3 * t], yaw: 0.6 * Math.sin(1.5 * t) })
  const even = film(curve, {}), uneven = film(curve, { waits: [0.012, 0.034, 0.016, 0.05, 0.017] })
  const apart = uneven.map(shot => {
    const i = even.findIndex(other => other.t >= shot.t), a = even[i - 1], b = even[i]
    return a && b ? shot.at.distanceTo(a.at.clone().lerp(b.at, (shot.t - a.t) / (b.t - a.t))) : 0
  })
  check(Math.max(...apart) < 0.012, 'a late picture does not shake it', Math.max(...apart))

  // A narrow picture and a hoop at 30 degrees to the left, then one behind.
  const hover = () => ({ at: [0, 2, 0] })
  const aside = angle => new Vector3(-Math.sin(angle * DEG) * 4, 2, -Math.cos(angle * DEG) * 4)
  const towards = film(hover, { portrait: true, next: aside(30) }).at(-1)
  check(Math.abs(towards.hoop.x) < 0.9 && Math.abs(towards.seen.x) < 0.6, 'the next hoop stays in the picture', towards)
  const behind = film(hover, { portrait: true, next: aside(170) }).at(-1)
  check(Math.abs(behind.off) < 0.01, 'one behind is left to the arrow', behind.off)
  console.log('    ok   out of the wall, steady, and with the hoop in sight')
}
