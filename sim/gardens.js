// The square where the drone takes off, and the park: paving, fountain, obelisk, beds, lake and
// bandstand. Trees and street furniture are only placed here (PLACES), somebody else draws them.
import * as THREE from 'three'
import { BANDSTAND, FOUNTAIN, OBELISK, randomFrom } from './plan.js'
import { GROUND, groundMaterial } from './streets.js'

// Kinds of surface for the ground shader; the first ones are those of streets.js.
const SURF = { grass: GROUND.grass, solid: 9, square: 10, gravel: 11 }

const INK = {
  bone: '#d8d0bd', stone: '#b0a899', stoneDark: '#8f8778', surface: '#4a453e', pine: '#41604a', pineLit: '#4d7157',
  sage: '#8fa888', brick: '#8c5a46', terracotta: '#a5583c', plaster: '#d4b797', wood: '#8f7252', woodDark: '#6e573f',
  metal: '#6f716c', blue: '#4c7a94', yellow: '#c89c30', gravel: '#b4a283', sand: '#cbb890', earth: '#6d5c45', grass: '#66743f',
}

const RAD = Math.PI / 180
const PLAY = [87, -118]
const BRIDGE = { x: 62, y: [-126, -108], width: 2.6, rise: 1.5 }
const LAKE = { at: [55, -117], half: [19, 11], level: 0.12 }

// Octagonal beds, [x, y, half along x, half along y].
const BEDS = [-1, 1].flatMap(sx => [-1, 1].flatMap(sy => [
  [17.5 * sx, 18.5 * sy, 5.5, 5.5],
  [19 * sx, 53 * sy, 5, 8],
]))

// Swells of the lawn: [x, y, radius, height]. Low, because the drone lands on flat ground.
const MOUNDS = [
  [-17, -127, 9, 0.24], [-16, -94, 5.5, 0.14], [19, -93.5, 5, 0.14], [41, -102.5, 3.8, 0.12], [20, -134.5, 5, 0.16], [90, -133, 7, 0.22], [91, -106, 5.5, 0.16],
]

const PATHS = [
  { wide: 3.4, through: [[-30, -108], [-14, -102], [2, -101], [18, -103], [30, -98], [46, -96], [62, -98], [74, -101], [86, -96], [99, -99]] },
  { wide: 2.6, through: [[2, -101], [-3, -112], [-1, -125], [12, -129], [26, -125], [31, -114], [30, -98]] },
  { wide: 2.6, through: [[30, -110], [33, -128], [44, -134], [62, -134], [76, -128], [79, -115], [78, -105], [74, -101]] },
  { wide: 3, through: [[0, -86], [0, -94], [2, -101]] },
  { wide: 3, through: [[62, -86], [61, -92], [62, -98]] },
  { wide: 2.6, through: [[62, -98], [62, -103], [62, -108.4]] },
  { wide: 2.6, through: [[62, -125.6], [62, -130], [62, -134]] },
  { wide: 2.2, through: [[79, -115], [82, -117], [85, -118]] },
  { wide: 2.2, through: [[12, -102.5], [12, -106], [12, -110]] },
]

const smooth = points => new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'centripetal')
const sampled = PATHS.map(({ through, wide }) => {
  const curve = smooth(through)
  return { wide, points: curve.getSpacedPoints(Math.ceil(curve.getLength() / 1.6)), tangent: i => curve.getTangentAt(i), length: curve.getLength() }
})

/** Height of the lawn above its flat level, for whatever stands on it. */
export function heightAt(x, y) {
  let z = 0
  for (const [cx, cy, r, h] of MOUNDS) {
    const d = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r)
    if (d < 1) z += h * (1 - d) ** 2
  }
  return z
}

function lakePoint(angle, grow = 0) {
  const c = Math.cos(angle), s = Math.sin(angle)
  const wobble = 1 + 0.1 * Math.sin(2 * angle + 1) + 0.06 * Math.sin(3 * angle + 2.5) + 0.03 * Math.sin(7 * angle)
  const x = LAKE.at[0] + LAKE.half[0] * c * wobble
  const waist = 1 - 0.42 * Math.exp(-(((x - BRIDGE.x) / 4.5) ** 2))
  return [x + grow * c, LAKE.at[1] + LAKE.half[1] * s * wobble * waist + grow * s]
}

const around = (n, make) => Array.from({ length: n }, (_, i) => make(i / n * Math.PI * 2, i))
const circle = ([x, y], r, n, turn = 0) => around(n, a => [x + r * Math.cos(a + turn), y + r * Math.sin(a + turn)])
const octagon = ([x, y, hx, hy], grow = 0) => {
  const a = hx + grow, b = hy + grow, cut = Math.min(a, b) * 0.42
  return [[a, -b + cut], [a, b - cut], [a - cut, b], [-a + cut, b], [-a, b - cut], [-a, -b + cut], [-a + cut, -b], [a - cut, -b]]
    .map(([u, v]) => [x + u, y + v])
}

// ---------------------------------------------------------------- Geometry

/** Collects triangles. Everything is given in metres of the city, x ahead, y to the left, z up. */
class Mesher {
  constructor() {
    this.position = [], this.normal = [], this.color = [], this.road = []
  }

  vertex([x, y, z], [nx, ny, nz], tint, road) {
    this.position.push(-y, z, -x)
    this.normal.push(-ny, nz, -nx)
    this.color.push(tint.r, tint.g, tint.b)
    this.road.push(...road)
  }

  /** A flat convex polygon, counter-clockwise seen from its front. */
  face(corners, color, kind = SURF.solid, road) {
    const [a, b, c] = corners.map(p => new THREE.Vector3(...p))
    const normal = b.sub(a).cross(c.sub(a)).normalize().toArray()
    const tint = new THREE.Color(color)
    for (let i = 2; i < corners.length; i++) {
      for (const k of [0, i - 1, i]) this.vertex(corners[k], normal, tint, road?.[k] ?? [corners[k][0], corners[k][1], 0, kind])
    }
  }

  /** Walls around a counter-clockwise outline, and its lid. */
  prism(outline, z0, z1, color, lid = color) {
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]
      this.face([[...a, z0], [...b, z0], [...b, z1], [...a, z1]], color)
    })
    if (lid) this.face(outline.map(p => [...p, z1]), lid)
  }

  /** A wall with thickness that goes round: basins and rims of beds. */
  rim(outer, inner, z0, z1, color, lid = color) {
    outer.forEach((a, i) => {
      const j = (i + 1) % outer.length, b = outer[j], c = inner[j], d = inner[i]
      this.face([[...a, z0], [...b, z0], [...b, z1], [...a, z1]], color)
      this.face([[...c, z0], [...d, z0], [...d, z1], [...c, z1]], color)
      this.face([[...a, z1], [...b, z1], [...c, z1], [...d, z1]], lid)
    })
  }

  /** A shape of three.js, stood at `at` and turned `yaw` degrees to the left of x. */
  shape(geometry, color, at, { yaw = 0, pitch = 0, flat = false } = {}) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat) g.computeVertexNormals()
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch * RAD, yaw * RAD, 0, 'YXZ')))
    g.translate(-at[1], at[2], -at[0])
    const tint = new THREE.Color(color), p = g.attributes.position, n = g.attributes.normal
    for (let i = 0; i < p.count; i++) {
      this.position.push(p.getX(i), p.getY(i), p.getZ(i))
      this.normal.push(n.getX(i), n.getY(i), n.getZ(i))
      this.color.push(tint.r, tint.g, tint.b)
      this.road.push(0, 0, 0, SURF.solid)
    }
  }

  /** A box standing on `at`: `long` along its own front, `wide` across. */
  box([x, y, z], long, wide, tall, color, options) {
    this.shape(new THREE.BoxGeometry(wide, tall, long), color, [x, y, z + tall / 2], options)
  }

  cylinder([x, y, z], below, above, tall, sides, color, open = false) {
    this.shape(new THREE.CylinderGeometry(above, below, tall, sides, 1, open), color, [x, y, z + tall / 2], { flat: sides <= 8 })
  }

  lathe(at, profile, sides, color, yaw = 0, flat = false) {
    this.shape(new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), sides), color, at, { yaw, flat })
  }

  /** A straight bar of square section between two points. */
  bar(a, b, thick, color) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], run = Math.hypot(d[0], d[1])
    this.shape(new THREE.BoxGeometry(thick, thick, Math.hypot(run, d[2])), color, [0, 1, 2].map(i => (a[i] + b[i]) / 2), {
      yaw: Math.atan2(d[1], d[0]) / RAD, pitch: Math.atan2(d[2], run) / RAD,
    })
  }

  geometry() {
    const geometry = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['road', 4]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size))
    }
    return geometry
  }
}

// ---------------------------------------------------------------- Ground

function layGround(ground) {
  ground.face([[-30, -72, 0.04], [30, -72, 0.04], [30, 72, 0.04], [-30, 72, 0.04]], '#8f877a', SURF.square)
  // What was a road through the park still has its pavements underneath.
  ground.face([[25.8, -140, 0.045], [46.2, -140, 0.045], [46.2, -88, 0.045], [25.8, -88, 0.045]], INK.grass, SURF.grass)

  for (const [cx, cy, r, h] of MOUNDS) {
    const rings = 7, sides = 24, tint = new THREE.Color(INK.grass)
    const put = (i, j) => {
      const a = j / sides * Math.PI * 2, d = i / rings * r
      const x = cx + d * Math.cos(a), y = cy + d * Math.sin(a)
      const slope = -4 * h / (r * r) * (1 - (d / r) ** 2)
      const n = new THREE.Vector3(-slope * (x - cx), -slope * (y - cy), 1).normalize().toArray()
      ground.vertex([x, y, 0.055 + h * (1 - (d / r) ** 2) ** 2], n, tint, [x, y, 0, SURF.grass])
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < sides; j++) {
        put(i, j), put(i + 1, j), put(i + 1, j + 1)
        if (i) put(i, j), put(i + 1, j + 1), put(i, j + 1)
      }
    }
  }

  const ribbon = ({ points, tangent, wide }, extra, z, color) => {
    const sides = points.map((p, i) => {
      const t = tangent(i / (points.length - 1)), half = wide / 2 + extra
      return [[p.x + t.y * half, p.y - t.x * half, z], [p.x - t.y * half, p.y + t.x * half, z]]
    })
    for (let i = 1; i < sides.length; i++) {
      ground.face([sides[i - 1][0], sides[i][0], sides[i][1], sides[i - 1][1]], color, SURF.gravel)
    }
  }
  for (const path of sampled) ribbon(path, 0.22, 0.07, INK.stoneDark)
  for (const path of sampled) ribbon(path, 0, 0.085, INK.gravel)

  const disc = (at, r, z, color) => ground.face(circle(at, r, 32).map(p => [...p, z]), color, SURF.gravel)
  disc(BANDSTAND, 6.8, 0.078, INK.stoneDark)
  disc(BANDSTAND, 6.5, 0.095, INK.gravel)
  disc(PLAY, 7, 0.09, INK.sand)
}

// ---------------------------------------------------------------- Square

function fountain(mesh) {
  const at = [...FOUNTAIN, 0]
  mesh.rim(circle(FOUNTAIN, 7.4, 48), circle(FOUNTAIN, 6.9, 48), 0, 0.2, INK.stoneDark, INK.stone)
  mesh.rim(circle(FOUNTAIN, 6.9, 48), circle(FOUNTAIN, 6.3, 48), 0, 0.62, INK.stone, INK.bone)
  mesh.face(circle(FOUNTAIN, 6.35, 48).map(p => [...p, 0.1]), '#4f625c')
  mesh.lathe(at, [[1.5, 0], [1.5, 0.55], [1.1, 0.7], [0.55, 0.9], [0.42, 1.5], [0.7, 1.7], [1.75, 1.95], [1.85, 2.12], [1.6, 2.14], [0.45, 2.0], [0.3, 2.45], [0.55, 2.62], [0.5, 2.72], [0, 2.7]], 24, INK.bone)
}

function obelisk(mesh) {
  const [x, y] = OBELISK
  const square = (z, side, tall, color) => mesh.box([x, y, z], side, side, tall, color)
  square(0, 8.4, 0.22, INK.stoneDark)
  square(0.22, 6.6, 0.22, INK.stone)
  square(0.44, 4.8, 0.22, INK.stone)
  square(0.66, 3, 0.35, INK.surface)
  square(1.01, 2.5, 1.7, INK.bone)
  square(2.71, 3, 0.3, INK.stone)
  const four = (z, below, above, tall, color) => {
    const half = Math.SQRT1_2
    mesh.shape(new THREE.CylinderGeometry(above * half, below * half, tall, 4, 1).rotateY(Math.PI / 4), color, [x, y, z + tall / 2], { flat: true })
  }
  four(3.01, 1.7, 1.05, 7.4, INK.bone)
  four(10.41, 1.05, 0, 1.1, INK.yellow)
  for (const [dx, dy] of [[1.26, 0], [-1.26, 0], [0, 1.26], [0, -1.26]]) {
    mesh.box([x + dx, y + dy, 1.4], dx ? 0.06 : 1.3, dy ? 0.06 : 1.3, 0.9, INK.brick)
  }
}

/** A curved colonnade behind the fountain, up three steps. */
function colonnade(mesh) {
  const [cx, cy] = FOUNTAIN, from = 50, to = 130, parts = 16
  const polar = (r, deg) => [cx + r * Math.cos(deg * RAD), cy + r * Math.sin(deg * RAD)]
  const band = (r0, r1, a, b) => [polar(r0, a), polar(r1, a), polar(r1, b), polar(r0, b)]
  for (let i = 0; i < parts; i++) {
    const a = from + i * (to - from) / parts, b = from + (i + 1) * (to - from) / parts
    for (const [r, z, color] of [[14.4, 0.17, INK.stone], [14.9, 0.34, INK.stone], [15.4, 0.51, INK.bone]]) {
      mesh.prism(band(r, r + 0.5, a, b), 0, z, color)
    }
    mesh.prism(band(15.9, 19.4, a, b), 0, 0.51, INK.stoneDark, INK.stone)
    mesh.prism(band(16.9, 18.3, a, b), 4.3, 4.75, INK.bone)
    mesh.prism(band(16.75, 18.45, a, b), 4.75, 4.95, INK.terracotta)
    // The underside of the beam, seen from below.
    mesh.face(band(16.9, 18.3, a, b).reverse().map(p => [...p, 4.3]), INK.stone)
  }
  for (let i = 0; i <= 8; i++) {
    const [x, y] = polar(17.6, from + 2.5 + i * (to - from - 5) / 8)
    mesh.box([x, y, 0.51], 0.95, 0.95, 0.25, INK.stone, { yaw: from + i * 10 })
    mesh.cylinder([x, y, 0.76], 0.34, 0.27, 3.3, 10, INK.bone, true)
    mesh.box([x, y, 4.06], 0.9, 0.9, 0.24, INK.stone, { yaw: from + i * 10 })
  }
}

function pergola(mesh) {
  const posts = [-10, -5, 0, 5, 10]
  for (const y of [-52, -56.5]) {
    for (const x of posts) {
      mesh.box([x, y, 0], 0.5, 0.5, 0.5, INK.stone)
      mesh.box([x, y, 0.5], 0.24, 0.24, 2.5, INK.wood)
    }
    mesh.box([0, y, 3], 21.6, 0.2, 0.26, INK.woodDark)
  }
  for (let x = -10.5; x <= 10.5; x += 1.5) mesh.box([x, -54.25, 3.26], 0.14, 5.9, 0.18, INK.wood)
}

function beds(mesh, ground) {
  for (const bed of BEDS) {
    mesh.rim(octagon(bed), octagon(bed, -0.5), 0, 0.42, INK.stone, INK.bone)
    ground.face(octagon(bed, -0.45).map(p => [...p, 0.33]), INK.grass, SURF.grass)
  }
}

// ---------------------------------------------------------------- Park

function lakeside(mesh) {
  const rnd = randomFrom(311), n = 112
  // Rounded stones along the shore: a lumpy bank from under the water to the lawn.
  const lines = [[-0.25, 0.02], [0.05, 0.3], [0.6, 0.34], [1.05, 0.02]].map(([grow, z], k) => around(n, a => {
    const lump = k === 1 || k === 2
    return [...lakePoint(a, grow + (lump ? rnd(-0.14, 0.14) : 0)), z + (lump ? rnd(-0.09, 0.07) : 0)]
  }))
  const stones = [INK.stone, INK.stoneDark, '#9d9484', '#bdb4a2', '#7f776a']
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const color = stones[Math.floor(rnd(0, stones.length))]
      mesh.face([lines[k + 1][i], lines[k + 1][j], lines[k][j]], color)
      mesh.face([lines[k + 1][i], lines[k][j], lines[k][i]], color)
    }
  }
  for (let i = 0; i < 16; i++) {
    const [x, y] = lakePoint(rnd(0, Math.PI * 2), rnd(0.2, 0.9))
    if (Math.abs(x - BRIDGE.x) < 3) continue
    mesh.shape(new THREE.IcosahedronGeometry(rnd(0.3, 0.65), 0).scale(1.2, 0.6, 1), rnd() < 0.5 ? INK.stone : INK.stoneDark, [x, y, 0.2], { yaw: rnd(0, 180), flat: true })
  }
  const blade = new THREE.ConeGeometry(0.06, 1, 3, 1, true)
  for (const angle of [0.5, 0.9, 2.1, 2.5, 3.5, 3.9, 4.3, 5.7]) {
    const [cx, cy] = lakePoint(angle, -0.7)
    for (let i = 0; i < 22; i++) {
      const x = cx + rnd(-1.3, 1.3), y = cy + rnd(-0.8, 0.8), tall = rnd(0.6, 1.3)
      const cattail = i % 6 === 0, lean = rnd(-9, 9)
      mesh.shape(blade.clone().scale(1, tall, 1), rnd() < 0.5 ? INK.pineLit : INK.sage, [x, y, LAKE.level + tall / 2 - 0.05], { pitch: cattail ? 0 : lean, yaw: rnd(0, 360) })
      if (cattail) mesh.cylinder([x, y, LAKE.level + tall - 0.3], 0.07, 0.07, 0.28, 5, INK.brick)
    }
  }
}

function footbridge(mesh) {
  const { x, y: [y0, y1], width, rise } = BRIDGE, steps = 14
  const height = t => 0.2 + rise * (1 - (2 * t - 1) ** 2)
  const at = (i, side, z) => [x + side, y0 + (y1 - y0) * i / steps, height(i / steps) + z]
  for (let i = 0; i < steps; i++) {
    const half = width / 2, color = i % 2 ? INK.wood : '#86694b'
    mesh.face([at(i, half, 0), at(i + 1, half, 0), at(i + 1, -half, 0), at(i, -half, 0)], color)
    mesh.face([at(i, -half, -0.28), at(i + 1, -half, -0.28), at(i + 1, half, -0.28), at(i, half, -0.28)], INK.woodDark)
    mesh.face([at(i, half, -0.28), at(i + 1, half, -0.28), at(i + 1, half, 0), at(i, half, 0)], INK.stoneDark)
    mesh.face([at(i + 1, -half, -0.28), at(i, -half, -0.28), at(i, -half, 0), at(i + 1, -half, 0)], INK.stoneDark)
    for (const side of [-half + 0.08, half - 0.08]) {
      mesh.bar(at(i, side, 0.95), at(i + 1, side, 0.95), 0.12, INK.woodDark)
      if (i % 2 === 0) mesh.bar(at(i, side, -0.1), at(i, side, 0.95), 0.11, INK.woodDark)
    }
  }
  for (const side of [-width / 2 + 0.08, width / 2 - 0.08]) mesh.bar(at(steps, side, -0.1), at(steps, side, 0.95), 0.11, INK.woodDark)
}

function bandstand(mesh) {
  const [x, y] = BANDSTAND, turn = 22.5, at = [x, y, 0]
  const eight = r => circle(BANDSTAND, r, 8, turn * RAD)
  mesh.prism(eight(4.7), 0, 0.25, INK.stoneDark, INK.stone)
  mesh.prism(eight(4.35), 0.25, 0.95, INK.plaster, null)
  mesh.prism(eight(4.55), 0.95, 1.1, INK.bone)
  for (let i = 0; i < 5; i++) mesh.box([x, y + 4.15 + 0.32 * i, 0], 1.9, 0.34, 1.1 - 0.21 * (i + 0.5), INK.stone, { yaw: 90 })
  const posts = eight(4.05)
  posts.forEach(([px, py], i) => {
    mesh.cylinder([px, py, 1.1], 0.16, 0.12, 3.1, 8, INK.bone, true)
    mesh.box([px, py, 4.0], 0.4, 0.4, 0.2, INK.stone)
    const [qx, qy] = posts[(i + 1) % 8]
    // The side towards +y is the way in.
    if ((py + qy) / 2 > y + 3.5) return
    for (const z of [1.3, 1.95]) mesh.bar([px, py, z], [qx, qy, z], 0.09, INK.pine)
    for (let k = 1; k < 7; k++) {
      const bx = px + (qx - px) * k / 7, by = py + (qy - py) * k / 7
      mesh.bar([bx, by, 1.1], [bx, by, 1.95], 0.06, INK.pine)
    }
  })
  mesh.rim(eight(4.55), eight(3.75), 4.2, 4.5, INK.bone)
  mesh.face(eight(4.55).reverse().map(p => [...p, 4.35]), INK.wood)
  const bell = [[5.05, 4.45], [4.2, 4.72], [3.2, 5.2], [2.6, 5.9], [2.25, 6.6], [1.7, 7.05], [0.8, 7.4], [0.22, 7.8], [0, 7.82]]
  // A lathe starts towards -x, so half a side of turn lines its corners up with the posts.
  mesh.lathe(at, bell, 8, INK.pine, turn, true)
  mesh.lathe(at, [[4.55, 4.45], [5.12, 4.4], [5.05, 4.52]], 8, INK.bone, turn, true)
  mesh.lathe(at, [[0.1, 7.75], [0.3, 8.05], [0.08, 8.3], [0.05, 8.9], [0, 8.92]], 8, INK.yellow, 0, true)
}

function playground(mesh) {
  const [x, y] = PLAY
  // Slide.
  for (const [dx, dy] of [[-3.2, 1], [-1.8, 1], [-3.2, 2.4], [-1.8, 2.4]]) mesh.box([x + dx, y + dy, 0], 0.16, 0.16, 2.7, INK.wood)
  mesh.box([x - 2.5, y + 1.7, 1.5], 1.6, 1.6, 0.14, INK.woodDark)
  mesh.lathe([x - 2.5, y + 1.7, 2.7], [[1.2, 0], [0, 0.7]], 4, INK.terracotta, 45, true)
  mesh.lathe([x - 2.5, y + 1.7, 2.7], [[0, -0.02], [1.2, -0.01]], 4, INK.woodDark, 45, true)
  mesh.bar([x - 1.7, y + 1.7, 1.55], [x + 1.6, y + 1.7, 0.25], 0.1, INK.blue)
  for (const side of [-0.45, 0.45]) mesh.bar([x - 1.7, y + 1.7 + side, 1.75], [x + 1.6, y + 1.7 + side, 0.45], 0.1, INK.blue)
  for (let k = -3; k <= 3; k++) mesh.bar([x - 1.7, y + 1.7 + k * 0.12, 1.55], [x + 1.6, y + 1.7 + k * 0.12, 0.25], 0.12, INK.blue)
  for (let k = 1; k <= 4; k++) mesh.box([x - 3.3 - (4 - k) * 0.2, y + 1.7, k * 0.33], 0.2, 0.9, 0.08, INK.wood)
  // Swings.
  for (const dx of [-1.6, 2.8]) {
    for (const lean of [-1, 1]) mesh.bar([x + dx, y - 2.6 + lean, 0], [x + dx, y - 2.6, 2.6], 0.13, INK.pine)
  }
  mesh.bar([x - 1.8, y - 2.6, 2.6], [x + 3, y - 2.6, 2.6], 0.13, INK.pine)
  for (const dx of [-0.3, 1.5]) {
    for (const side of [-0.25, 0.25]) mesh.bar([x + dx + side, y - 2.6, 2.6], [x + dx + side, y - 2.6, 0.6], 0.035, INK.metal)
    mesh.box([x + dx, y - 2.6, 0.55], 0.6, 0.28, 0.06, INK.terracotta)
  }
  // Seesaw.
  mesh.box([x + 3.4, y + 1.2, 0], 0.3, 0.5, 0.5, INK.metal)
  mesh.bar([x + 3.4, y - 0.6, 0.25], [x + 3.4, y + 3, 0.85], 0.2, INK.yellow)
}

// ---------------------------------------------------------------- Water

function waterGeometry() {
  const position = [], shore = [], index = []
  const fan = (outer, middle, z) => {
    const first = shore.length, rings = [outer, outer.map(p => p.map((v, i) => middle[i] + (v - middle[i]) * 0.8))]
    for (const [r, ring] of rings.entries()) for (const [x, y] of ring) position.push(-y, z, -x), shore.push(r)
    position.push(-middle[1], z, -middle[0]), shore.push(1)
    const n = outer.length, centre = first + 2 * n
    for (let i = 0; i < n; i++) {
      const a = first + i, b = first + (i + 1) % n
      index.push(a, b, b + n, a, b + n, a + n, a + n, b + n, centre)
    }
  }
  fan(around(112, a => lakePoint(a, -0.05)), LAKE.at, LAKE.level)
  fan(circle(FOUNTAIN, 6.32, 48), FOUNTAIN, 0.46)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => i % 3 === 1 ? 1 : 0), 3))
  geometry.setAttribute('shore', new THREE.Float32BufferAttribute(shore, 1))
  return geometry.setIndex(index)
}

/** Still water that mirrors the sky: the reflections come from the environment of the scene. */
function waterMaterial(time) {
  const material = new THREE.MeshStandardMaterial({ color: '#2c4644', roughness: 0.06 })
  material.onBeforeCompile = shader => {
    shader.uniforms.time = time
    shader.vertexShader = 'attribute float shore;\nvarying float vShore;\nvarying vec2 vTown;\n' + shader.vertexShader
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvShore = shore;\nvTown = vec2(-position.z, -position.x);')
    shader.fragmentShader = 'uniform float time;\nvarying float vShore;\nvarying vec2 vTown;\n' + shader.fragmentShader
      // The banks darken the water next to them, as their reflection would.
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(0.018, 0.028, 0.016), diffuseColor.rgb, smoothstep(0.0, 0.9, vShore));')
      .replace('#include <normal_fragment_maps>', `
        {
          vec2 p = vTown;
          float far = max(fwidth(p.x), fwidth(p.y));
          vec2 slope = vec2(0.0);
          vec4 waves[4] = vec4[4](vec4(1.9, 0.7, 0.9, 0.018), vec4(-0.8, 2.6, 1.3, 0.014), vec4(3.9, -2.9, 1.9, 0.01), vec4(-5.7, -4.1, 2.4, 0.007));
          for (int i = 0; i < 4; i++) {
            vec4 q = waves[i];
            float phase = dot(p, q.xy) + time * q.z + 1.7 * sin(dot(p, q.yx) * 0.31);
            slope += q.w * cos(phase) * normalize(q.xy) * clamp(1.5 - far * length(q.xy), 0.0, 1.0);
          }
          normal = normalize((viewMatrix * vec4(slope.y, 1.0, slope.x, 0.0)).xyz);
        }`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = vec3(0.12);\nmaterial.specularColorBlended = vec3(0.12);')
  }
  return material
}

function jetGeometry() {
  const position = [], flow = [], index = []
  const sheet = (rows, cols, point) => {
    const first = position.length / 3
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= cols; j++) {
        const [x, y, z] = point(i / rows, j / cols)
        position.push(-y, z, -x)
        flow.push(i / rows, j / cols)
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = first + i * (cols + 1) + j
        index.push(a, a + 1, a + cols + 2, a, a + cols + 2, a + cols + 1)
      }
    }
  }
  const round = (r, a, z) => [FOUNTAIN[0] + r * Math.cos(a), FOUNTAIN[1] + r * Math.sin(a), z]
  // What spills over the bowl, then the plume on top.
  sheet(6, 32, (t, s) => round(1.83 + 0.75 * t, s * Math.PI * 2, 2.1 - 1.65 * t * t))
  sheet(8, 10, (t, s) => round(0.1 + 0.55 * t ** 3, s * Math.PI * 2, 2.7 + 1.5 * Math.sin(Math.PI * Math.min(1, t * 1.25) / 2) - 1.3 * Math.max(0, t - 0.7)))
  for (let k = 0; k < 14; k++) {
    const a = k / 14 * Math.PI * 2
    sheet(10, 4, (t, s) => {
      const thick = 0.04 + 0.09 * t, around = s * Math.PI * 2
      const [x, y, z] = round(6.15 - 2.6 * t, a, 0.62 + 4 * 1.25 * t * (1 - t) - 0.16 * t)
      return [x - Math.sin(a) * Math.cos(around) * thick, y + Math.cos(a) * Math.cos(around) * thick, z + Math.sin(around) * thick]
    })
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('flow', new THREE.Float32BufferAttribute(flow, 2))
  return geometry.setIndex(index)
}

function jetMaterial(time) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), time },
    vertexShader: `
      attribute vec2 flow;
      varying vec2 vFlow;
      #include <fog_pars_vertex>
      void main() {
        vFlow = flow;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float time;
      varying vec2 vFlow;
      #include <fog_pars_fragment>
      void main() {
        float drops = 0.5 + 0.5 * sin(vFlow.x * 34.0 - time * 9.0 + 1.3 * sin(vFlow.y * 56.55));
        drops *= 0.6 + 0.4 * sin(vFlow.x * 13.0 - time * 5.0 + vFlow.y * 31.0);
        float alpha = (0.16 + 0.5 * drops) * (1.0 - 0.45 * vFlow.x);
        gl_FragColor = vec4(0.82, 0.83, 0.78, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
}

// ---------------------------------------------------------------- Ground shader

const f = v => v.toFixed(2)

// Calçada portuguesa. `paved` gives the share of basalt over a spot w metres wide, so the same
// function paints a sharp stone up close and the average of the pattern far away.
const PAVING = `
float upTo(float t, float share) { return floor(t) * share + min(fract(t), share); }
float stripes(float t, float share, float w) { return (upTo(t + w * 0.5, share) - upTo(t - w * 0.5, share)) / w; }
float below(float d, float w) { return clamp(0.5 - d / w, 0.0, 1.0); }

float paved(vec2 p, float w) {
  float u = p.y - 1.25 * sin(p.x * 0.5236);
  float dark = stripes((u + 1.0) / 4.4, 0.45, w * 1.25 / 4.4);

  vec2 edge = vec2(30.0, 72.0) - abs(p);
  float border = min(edge.x, edge.y);
  float along = edge.x < edge.y ? p.y : p.x;
  float teeth = abs(fract(along / 2.0) - 0.5) * 2.0;
  float frame = below(abs(border - 1.1) - 0.35, w) + below(abs(border - 3.9) - 0.3, w)
    + mix(below(abs(border - 2.5) - 0.9 * teeth, w * 1.5), 0.5 * below(abs(border - 2.5) - 0.9, w), smoothstep(0.3, 1.0, w));
  dark = mix(dark, clamp(frame, 0.0, 1.0), below(border - 4.6, w));

  vec2 q = p - vec2(${f(FOUNTAIN[0])}, ${f(FOUNTAIN[1])});
  float r = length(q);
  if (r < 14.0) {
    float turn = atan(q.y, q.x) / 6.28318 * 24.0;
    float rays = stripes(turn + (r - 7.4) * 0.22, 0.5, w * 24.0 / (6.28318 * r));
    float star = mix(0.0, rays, below(abs(r - 9.6) - 1.7, w)) + below(abs(r - 12.0) - 0.4, w);
    dark = mix(dark, star, below(r - 13.2, w));
  }
  q = abs(p - vec2(${f(OBELISK[0])}, ${f(OBELISK[1])}));
  r = q.x + q.y;
  if (r < 17.0) {
    dark = mix(dark, stripes((r - 0.4) / 2.6, 0.5, w * 1.4 / 2.6), below(r - 14.0, w * 1.4));
    dark = mix(dark, 0.0, below(abs(r - 14.5) - 0.5, w * 1.4));
  }

  // The take-off ring, with its arrow towards +x.
  r = length(p);
  if (r < 4.0) {
    float ring = below(abs(r - 2.42) - 0.19, w);
    float shaft = below(max(abs(p.x - 0.15) - 0.95, abs(p.y) - 0.07), w);
    float head = below(max(0.95 - p.x, abs(p.y) * 1.8 + p.x - 2.05), w * 1.5);
    float dot_ = below(length(p + vec2(1.05, 0.0)) - 0.17, w);
    float mark = 1.0 - clamp(ring + shaft + head + dot_, 0.0, 1.0);
    mark *= 1.0 - below(abs(r - 3.25) - 0.11, w);
    dark = mix(dark, mark, below(r - 3.6, w));
  }
  return clamp(dark, 0.0, 1.0);
}
`

const GARDEN = `
{
  float kind = vRoad.w;
  vec2 town = vTown;
  float px = max(max(fwidth(town.x), fwidth(town.y)), 1e-4);
  if (kind > 9.5 && kind < 10.5) {
    vec2 slope = fwidth(town);
    float w = max((slope.x + slope.y) * 0.6, 1e-4);
    float near = clamp(1.7 - px / 0.035, 0.0, 1.0);
    float dark = paved(town, w), tone = 1.0, joint = 0.0;
    lean = vec2(0.0);
    if (near > 0.0) {
      // Small stones laid by hand: the closest of the jittered centres around.
      vec2 cell = town / 0.15, base = floor(cell);
      float first = 9.0, second = 9.0;
      vec2 mine = vec2(0.0), id = vec2(0.0);
      for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) {
        vec2 at = base + vec2(i, j);
        vec2 centre = at + 0.5 + 0.7 * (vec2(hash(at), hash(at + 17.0)) - 0.5);
        vec2 off = abs(cell - centre);
        float d = mix(length(off), max(off.x, off.y), 0.6);
        if (d < first) second = first, first = d, mine = centre, id = at;
        else if (d < second) second = d;
      }
      float stone = step(0.5, paved(mine * 0.15, 0.04));
      dark = mix(dark, stone, near);
      tone = mix(1.0, 0.82 + 0.36 * hash(id + 5.0), near);
      joint = near * (1.0 - smoothstep(0.03, 0.03 + 1.5 * px / 0.15, second - first));
      // Each stone is worn round and sits its own way.
      lean = near * (0.7 * (mine - cell) + 0.16 * (vec2(hash(id + 9.0), hash(id + 27.0)) - 0.5));
    }
    vec3 bone = vec3(0.55, 0.5, 0.4), basalt = vec3(0.046, 0.045, 0.044);
    vec3 color = mix(bone, basalt, dark) * tone;
    color = mix(color, vec3(0.13, 0.115, 0.09), joint * 0.6);
    // Wear, in wide soft patches.
    color *= 0.99 + 0.8 * (broad.z - 0.47) + 0.35 * (skin.z - 0.47);
    matte = 0.9 - 0.25 * dark;
    diffuseColor.rgb = color;
  } else if (kind > 10.5) {
    diffuseColor.rgb *= (0.99 + 0.9 * (broad.z - 0.47)) * (1.0 + 1.7 * (skin.z - 0.47));
    lean = skin.xy * 0.8;
  }
}
`

/** The material of the streets, so that light and haze match, with the paints of the gardens on top. */
function gardenMaterial(sky, grain) {
  const material = groundMaterial(sky, grain)
  const streets = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    streets(shader, renderer)
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${PAVING}\nvoid main() {`)
      .replace('float roughnessFactor = matte;', `${GARDEN}\nfloat roughnessFactor = matte;`)
  }
  material.customProgramCacheKey = () => 'gardens'
  Object.assign(material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })
  return material
}

// ---------------------------------------------------------------- Together

/**
 * `sky` is the sky map of the streets. Everything is in the axes of the scene and in metres of
 * the city, so the group goes where the streets go. `update` takes the time in seconds.
 */
export function buildGardens({ sky, grain }) {
  const ground = new Mesher(), mesh = new Mesher()
  layGround(ground)
  beds(mesh, ground)
  for (const make of [fountain, obelisk, colonnade, pergola, lakeside, footbridge, bandstand, playground]) make(mesh)

  const time = { value: 0 }, material = gardenMaterial(sky, grain), group = new THREE.Group()
  const add = (geometry, look, { cast = false, receive = true } = {}) => {
    const thing = new THREE.Mesh(geometry, look)
    Object.assign(thing, { castShadow: cast, receiveShadow: receive })
    group.add(thing)
  }
  add(ground.geometry(), material)
  add(mesh.geometry(), material, { cast: true })
  add(waterGeometry(), waterMaterial(time))
  add(jetGeometry(), jetMaterial(time), { receive: false })
  return { group, update: seconds => { time.value = seconds % 3600 } }
}

// ---------------------------------------------------------------- Places for props

/**
 * Where props stand: `at` in metres of the city (z is the ground there), `turn` in degrees to
 * the left of x for a prop whose front is +x, `size` a factor on its own size.
 */
export const PLACES = layPlaces()

function layPlaces() {
  const rnd = randomFrom(907)
  const places = { trees: [], palms: [], ipes: [], jacarandas: [], benches: [], lamps: [], bushes: [], flowers: [], bins: [], carts: [], cafes: [] }
  const put = (kind, x, y, { z = heightAt(x, y), turn = rnd(0, 360), size = rnd(0.88, 1.14) } = {}) => {
    places[kind].push({ at: [x, y, z].map(v => Math.round(v * 100) / 100), turn: Math.round(turn), size: Math.round(size * 100) / 100 })
  }
  const facing = (x, y, [tx, ty]) => ({ turn: Math.atan2(ty - y, tx - x) / RAD, size: 1 })

  // The square: palms frame the avenue and the edges, one ipê in every bed.
  for (const side of [-1, 1]) {
    for (const [x, y] of [[26, 9.5], [26, 33], [26, 60], [-26, 14], [-26, 58]]) put('palms', x, y * side, { z: 0, size: rnd(0.95, 1.1) })
  }
  for (const [x, y, hx, hy] of BEDS) {
    put('ipes', x + rnd(-1, 1), y + rnd(-1, 1), { z: 0.33 })
    for (const [u, v] of [[-0.7, -0.55], [0.7, 0.5], [-0.55, 0.7]]) put('bushes', x + u * hx * 0.8, y + v * hy * 0.8, { z: 0.33, size: rnd(0.6, 0.95) })
    for (const [u, v] of [[0.6, -0.6], [0.15, -0.72], [-0.75, 0.05], [0.72, -0.05], [0, 0.72]]) {
      put('flowers', x + u * hx * 0.82, y + v * hy * 0.82, { z: 0.33, size: rnd(0.8, 1.2) })
    }
  }
  for (const deg of [200, 235, 305, 340, 25, 155]) {
    const x = FOUNTAIN[0] + 10.3 * Math.cos(deg * RAD), y = FOUNTAIN[1] + 10.3 * Math.sin(deg * RAD)
    put('benches', x, y, { z: 0, ...facing(x, y, FOUNTAIN) })
  }
  for (const [x, y] of [[-6.5, -26], [6.5, -26], [-6.5, -42], [6.5, -42]]) put('benches', x, y, { z: 0, ...facing(x, y, [x, OBELISK[1]]) })
  for (const x of [-24, 16, 27]) for (const y of [-7.8, 7.8]) put('lamps', x, y, { z: 0, turn: y > 0 ? -90 : 90, size: 1 })
  for (const x of [-11, 11]) for (const y of [-26, 26, -44, 44]) put('lamps', x, y, { z: 0, ...facing(x, y, [0, y]) })
  for (const [x, y] of [[-12, 27], [12, 41], [-8.5, -28], [9, -46], [24, -16]]) put('bins', x, y, { z: 0, size: 1 })
  put('carts', 13, 27, { z: 0, turn: 160, size: 1 })
  put('carts', -12.5, 41, { z: 0, turn: -25, size: 1 })
  for (const x of [-7.5, -2.5, 2.5, 7.5]) put('cafes', x, -54.3, { z: 0, size: 1 })
  put('cafes', 7, -61, { z: 0, size: 1 })
  put('cafes', -5, -61.5, { z: 0, size: 1 })

  // Along the paths of the park: a bench now and then, lamps on the other side.
  const nearPath = (x, y, gap) => sampled.some(({ points, wide }) => points.some(p => Math.hypot(p.x - x, p.y - y) < wide / 2 + gap))
  const inLake = (x, y, gap) => {
    const angle = Math.atan2((y - LAKE.at[1]) / LAKE.half[1], (x - LAKE.at[0]) / LAKE.half[0])
    const [ex, ey] = lakePoint(angle, gap)
    return Math.hypot(x - LAKE.at[0], y - LAKE.at[1]) < Math.hypot(ex - LAKE.at[0], ey - LAKE.at[1])
  }
  const onBridge = (x, y, gap) => Math.abs(x - BRIDGE.x) < BRIDGE.width / 2 + gap && y > BRIDGE.y[0] - 1 && y < BRIDGE.y[1] + 1
  const taken = (x, y, gap) => inLake(x, y, gap) || onBridge(x, y, gap) || Math.hypot(x - BANDSTAND[0], y - BANDSTAND[1]) < 6.5 + gap ||
    Math.hypot(x - PLAY[0], y - PLAY[1]) < 7 + gap || x < -25 || x > 97 || y < -139 || y > -89
  for (const { points, tangent, wide, length } of sampled.slice(0, 3)) {
    for (let s = 6, k = 0; s < length - 3; s += 9.5, k++) {
      const i = Math.round(s / length * (points.length - 1)), p = points[i], t = tangent(i / (points.length - 1))
      const side = k % 4 < 2 ? 1 : -1, off = wide / 2 + 0.9
      const x = p.x - t.y * off * side, y = p.y + t.x * off * side
      if (taken(x, y, 0.4) || nearPath(x, y, 0.5)) continue
      put(k % 2 ? 'lamps' : 'benches', x, y, facing(x, y, [p.x, p.y]))
      if (k % 6 === 0) put('bins', x + t.x * 1.8, y + t.y * 1.8, { size: 1 })
    }
  }
  put('carts', 22, -97.5, { turn: -100, size: 1 })
  put('cafes', -8, -96, { size: 1 })

  // Trees, scattered with room between them; the benches and lamps already there stay clear.
  const trees = []
  const clear = (x, y) => [...places.benches, ...places.lamps].every(({ at }) => Math.hypot(at[0] - x, at[1] - y) > 2.6)
  for (let tries = 0; tries < 4000 && trees.length < 60; tries++) {
    const x = rnd(-24, 96), y = rnd(-138.5, -89.5)
    if (taken(x, y, 1.8) || nearPath(x, y, 1.6) || !clear(x, y) || Math.abs(x - BRIDGE.x) < 4 && y < -103) continue
    if (trees.some(([a, b]) => Math.hypot(a - x, b - y) < 5.6)) continue
    trees.push([x, y])
    put(trees.length % 7 === 0 ? 'jacarandas' : trees.length % 11 === 0 ? 'ipes' : 'trees', x, y, { size: rnd(0.8, 1.2) })
  }
  for (let tries = 0, n = 0; tries < 3000 && n < 55; tries++) {
    const x = rnd(-25, 97), y = rnd(-139, -89)
    if (taken(x, y, 0.6) || nearPath(x, y, 0.5) || !clear(x, y) || trees.some(([a, b]) => Math.hypot(a - x, b - y) < 1.5)) continue
    put(n++ % 3 ? 'bushes' : 'flowers', x, y)
  }
  return places
}
