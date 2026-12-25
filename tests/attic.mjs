// The room that is drawn, against the room that is flown in and the light that was worked out for it.
import { readFileSync } from 'node:fs'
import { Ray, Vector3 } from 'three'
import { layAttic } from '../sim/attic.js'
import { HOOPS } from '../sim/course.js'
import { fingerprint, Room } from '../tools/bake.mjs'

function check(ok, what) {
  if (!ok) throw new Error(`attic: ${what}`)
  console.log(`  ok   ${what}`)
}

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

/** The tree of boxes that makes the baker quick has to find what trying every triangle finds. */
function testRays(attic) {
  const quick = new Room(attic), ray = new Ray(), hit = new Vector3()
  const all = [attic.boards, attic.solid, attic.shades].flatMap(part => {
    const { attributes: { position }, index } = part.geometry()
    return Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map(k => new Vector3().fromBufferAttribute(position, index.getX(i * 3 + k))))
  })
  const point = new Vector3()
  let wrong = 0
  for (let k = 0; k < 400; k++) {
    const tile = attic.light.tiles[k * 7 % 90], turn = k * 2.4, up = ((k * 0.618) % 1) * 2 - 1, flat = Math.sqrt(1 - up * up)
    tile.at((k * 0.755) % 1, (k * 0.57) % 1, ray.origin, hit)
    ray.origin.addScaledVector(hit, 0.004)
    ray.direction.set(flat * Math.cos(turn), up, flat * Math.sin(turn))
    if (ray.direction.dot(hit) < 0) ray.direction.negate()
    let nearest = Infinity
    for (const [a, b, c] of all) if (ray.intersectTriangle(a, b, c, false, hit)) nearest = Math.min(nearest, hit.distanceTo(ray.origin))
    const found = quick.hit(...ray.origin, ...ray.direction, 100, false) < 0 ? Infinity : quick.t
    if (found !== nearest && !(Math.abs(found - nearest) < 1e-4)) wrong++
  }
  if (wrong) throw new Error(`attic: ${wrong} of 400 rays of the baker meet the wrong thing`)
  check(true, 'the rays of the baker meet the nearest thing')

  let strays = 0
  for (let k = 0; k < 20000; k++) {
    const turn = k * 2.399963, up = 1 - 2 * (k + 0.5) / 20000, flat = Math.sqrt(1 - up * up)
    ray.origin.set(0, 1.5, 0)
    ray.direction.set(flat * Math.cos(turn), up, flat * Math.sin(turn))
    if (quick.hit(...ray.origin, ...ray.direction, 100, false) >= 0) continue
    strays += !attic.panes.some(({ center, along, across }) => {
      hit.copy(along).cross(across)
      const far = hit.dot(point.subVectors(center, ray.origin)) / hit.dot(ray.direction)
      ray.at(far, point).sub(center)
      return far > 0 && [along, across].every(side => Math.abs(point.dot(side)) <= side.lengthSq() / 2 + 0.02)
    })
  }
  if (strays) throw new Error(`attic: ${strays} of 20000 looks around see outside through a wall`)
  check(true, 'the outside only shows through the window and the skylights')
}

/** `room` is sim/room.py, what the drone's distance sensor sees and what it hits. */
export function testAttic(room) {
  const attic = layAttic(), { light, surfaces, boards, solid, shades } = attic

  const parts = [boards, solid, shades].map(part => part.geometry().attributes)
  check(parts.every(({ position, uv1 }) => [...position.array].every(Number.isFinite) && [...uv1.array].every(v => v >= 0 && v <= 1)),
    'every face is somewhere, and has a place in the light map')

  const taken = new Uint8Array(light.size * light.size)
  let shared = 0
  for (const { x, y, columns, rows } of light.tiles) for (let j = y; j < y + rows; j++) for (let i = x; i < x + columns; i++) shared += taken[j * light.size + i]++
  check(!shared, 'no two faces share it')

  const point = new Vector3(), normal = new Vector3()
  for (const [name, tile] of Object.entries(surfaces)) {
    tile.at(0.5, 0.3, point, normal)
    point.addScaledVector(normal, 1)
    const world = v => [-v.z, -v.x, v.y]
    const gap = room.distance(world(point), world(normal.negate()))
    if (Math.abs(gap - 1) > 0.15) throw new Error(`attic: ${name} is drawn ${(gap - 1).toFixed(2)} m from where it stops the drone`)
  }
  check(true, 'the walls, the floor and the roof are where the drone finds them')

  const inTheWay = parts.flatMap(({ position }) => Array.from({ length: position.count }, (_, i) => point.fromBufferAttribute(position, i).clone()))
    .filter(({ x, y, z }) => Math.abs(x) < 4 && Math.abs(z) < 4 && y > 0.05 && y < 3)
    .filter(({ x, z }) => !HOOPS.some(({ at }) => Math.hypot(x + at[1], z + at[0]) < 0.4))
  check(!inTheWay.length, 'nothing but the hoops stands where the drone flies')

  testRays(attic)
  check(JSON.parse(read('sim/light.json')).room === fingerprint(attic), 'the light map is of this room, or run node tools/bake.mjs')
  const { devDependencies: { three } } = JSON.parse(read('package.json'))
  check(read('sim/index.html').includes(`/three@${three}/build/`), 'it was made with the three.js of the page')
}
