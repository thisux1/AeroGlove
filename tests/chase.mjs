// The camera behind the drone: out of the walls, even when the pictures are not, and with the hoop in sight.
import { Object3D, PerspectiveCamera, ShaderLib, Vector3 } from 'three'
import { insideOf } from '../sim/attic.js'
import { Chase, middleOf, Roam } from '../sim/chase.js'
import { flightPlan, Volumes } from '../sim/plan.js'
import { lookFor, opensUp } from '../sim/sight.js'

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
function film(path, { wall = false, corner, place = placeWith(wall, corner), portrait = false, next = new Vector3(0, 2, -50), waits = [1 / 60], seconds = 4 }) {
  const camera = new PerspectiveCamera(portrait ? 78 : 62, portrait ? 390 / 844 : 844 / 390), drone = new Object3D()
  const chase = new Chase(camera, place, fromScene), shots = []
  for (let t = 0, i = 0; t < seconds; i++) {
    const dt = i ? waits[i % waits.length] : 1 / 60
    t += dt
    const { at, yaw = 0 } = path(t)
    drone.position.set(...at)
    drone.rotation.set(0, yaw, 0)
    chase.update(dt, drone, { aboard: false, lean: 0, next })
    camera.updateMatrixWorld()
    const seen = drone.position.clone().project(camera), hoop = next.clone().project(camera)
    shots.push({ t, at: camera.position.clone(), away: camera.position.distanceTo(drone.position), turn: camera.rotation.y, tilt: camera.rotation.x, seen, hoop, off: camera.rotation.y - yaw })
  }
  return shots
}

const inPicture = ({ seen }, edge = 0.9) => seen.z < 1 && Math.abs(seen.x) < edge && Math.abs(seen.y) < edge
/** The fastest the camera moves in metres and looks around in degrees, both per second. */
const haste = shots => shots.slice(1).reduce(([move, look], shot, i) => [
  Math.max(move, shot.at.distanceTo(shots[i].at) * 60), Math.max(look, shot.way.angleTo(shots[i].way) * 60 / DEG)], [0, 0])

const volumes = new Volumes(flightPlan().solids)
const city = { floor: at => volumes.floor(at), free: (a, b) => volumes.free(a, b) }

/** A crash at 3 m: the drone drops and slides on, and the camera stays up there. */
function testFall() {
  const camera = new PerspectiveCamera(62, 844 / 390), drone = new Object3D(), chase = new Chase(camera, placeWith(false), fromScene)
  drone.position.set(0, 3, 0)
  chase.update(1 / 60, drone, { aboard: false, lean: 0, next: new Vector3(0, 3, -50) })
  const began = camera.position.clone(), shots = []
  for (let t = 0; t < 1.5; t += 1 / 60) {
    drone.position.set(0.5 * Math.min(t, 0.8), Math.max(0, 3 - 4.9 * t * t), -1.2 * Math.min(t, 0.8))
    chase.fall(1 / 60, drone)
    camera.updateMatrixWorld()
    shots.push({ at: camera.position.clone(), way: camera.quaternion.clone(), seen: drone.position.clone().project(camera) })
  }
  check(shots.every(shot => inPicture(shot)), 'it sees the whole fall', shots.find(shot => !inPicture(shot))?.seen)
  const { at } = shots.at(-1)
  check(Math.hypot(at.x - began.x, at.z - began.z) < 0.01 && at.y > 0.3 && at.y < 2, 'from above where it began', at)
}

/** The camera that the pilot turns, in the real city: along a street narrower than its distance. */
function testRoam() {
  const camera = new PerspectiveCamera(46, 16 / 9), drone = new Object3D()
  const fly = (path, seconds, from) => {
    const roam = new Roam(camera, city, fromScene), shots = [], aim = new Vector3(), seat = new Vector3()
    for (let t = 0; t < seconds; t += 1 / 60) {
      const [x, y, z] = path(t)
      drone.position.set(-y, z, -x)
      aim.copy(drone.position).setY(middleOf(z))
      roam.update(1 / 60, drone, seat.copy(aim).add(from), aim)
      camera.updateMatrixWorld()
      shots.push({ t, at: camera.position.clone(), way: camera.quaternion.clone(), seen: drone.position.clone().project(camera),
        free: city.free(fromScene(drone.position), fromScene(camera.position)), away: camera.position.distanceTo(drone.position) })
    }
    return shots
  }
  for (const from of [[1.2, 0.7, 2.6], [-2.6, 0.7, 1.2], [2.6, 0.5, -1]].map(v => new Vector3(...v))) {
    const shots = fly(t => [8 + 1.6 * t, 0.2, 1.4 + 0.5 * Math.sin(t)], 5, from)
    const hidden = shots.filter(({ free }) => free < 1).length / shots.length, [move, look] = haste(shots)
    check(hidden < 0.06, 'no building comes in between', hidden)
    check(shots.every(shot => inPicture(shot) && shot.away > 0.3), 'the pilot\'s camera keeps the drone', shots.find(shot => !inPicture(shot) || shot.away <= 0.3))
    check(move < 18 && look < 150, 'and does not jump', [move, look])
  }
  const beside = fly(t => [10 + 0.4 * t, 1.7, 1.4], 2, new Vector3(-2.6, 0.7, 0)).at(-1)
  check(beside.free === 1 && beside.away > 1, 'beside a wall it rises instead of coming too near', beside)
  const open = new Vector3(0, 0.7, 2.6), high = fly(() => [0, 0, 5], 1, open).at(-1)
  check(inPicture(high, 0.8) && Math.abs(high.at.z - 2.6) < 0.02, 'with room it stands where it was put, also high up', high)
}

/** Trees and lamps open up around the drone, so the shader has to find what it hooks into. */
function testSight() {
  const shader = { uniforms: {}, fragmentShader: ShaderLib.standard.fragmentShader }
  opensUp(shader)
  check(/discard;\s*}\s*}\s*}?/.test(shader.fragmentShader) && shader.fragmentShader.includes('varying vec3 vViewPosition'), 'the opening is in the shader', null)
  const camera = new PerspectiveCamera(), drone = new Vector3(0, 0, -3)
  camera.position.set(3, 0, -3)
  camera.lookAt(drone)
  lookFor(drone, camera)
  const { x, y, z, w } = shader.uniforms.sight.value
  check(Math.hypot(x, y, z + 3) < 1e-6 && w === 1, 'it opens towards the drone', [x, y, z, w])
  lookFor(camera.position, camera)
  check(shader.uniforms.sight.value.w === 0, 'and not on board', null)
}

export function testChase() {
  testFall()
  testRoam()
  testSight()
  check(insideOf([5, 0, 1], [9, 0, 1]) === 0.55 && insideOf([0, 0, 1], [1, 1, 1]) === 1, 'the attic has walls', insideOf([5, 0, 1], [9, 0, 1]))

  // Down behind the edge of a roof, backwards, until it touches the wall: no room behind, only above.
  const pressed = film(t => ({ at: [-1.58 - 0.32 * Math.min(1, t / 0.6), 3.17 - 0.5 * Math.min(1.6, t), -9.2], yaw: -1.35 }), { place: city })
  const lost = pressed.find(({ seen, away }) => away < 0.25 || Math.abs(seen.x) > 0.5 || Math.abs(seen.y) > 1.6)
  check(!lost && Math.abs(pressed.at(-1).seen.y) < 0.75, 'pressed against a wall it looks from above', lost ?? pressed.at(-1))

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
