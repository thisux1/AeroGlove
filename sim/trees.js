// The trees and plants of the city, made in code: trunks and limbs as geometry, crowns as
// alpha-tested cards of leaves that are lit as one soft volume. Metres of the city, y up.
import * as THREE from 'three'
import { randomFrom } from './plan.js'
import { opensUp } from './sight.js'

// Cells of the atlas in pixels: x, y, wide, high. Bark and plain stay below FOLIAGE_END.
const SIZE = 1024
const FOLIAGE_END = 896
const CELLS = {
  leafA: [0, 0, 320, 320], leafB: [320, 0, 320, 320], leafC: [640, 0, 320, 320],
  bloomA: [0, 320, 320, 320], bloomB: [320, 320, 320, 320], dense: [640, 320, 320, 320],
  frond: [0, 640, 768, 256], reed: [768, 640, 256, 256],
  bark: [0, 896, 512, 128], plain: [512, 896, 128, 128], thicket: [640, 896, 384, 128],
}
// Alpha from which a texel counts as leaf.
const CUT = 115

const grey = v => `rgb(${v | 0},${v | 0},${v | 0})`

/** A small pointed leaf from its stalk, with a paler midrib. */
function leaf(g, x, y, turn, long, wide, shade) {
  g.save()
  g.translate(x, y)
  g.rotate(turn)
  g.fillStyle = grey(shade)
  g.beginPath()
  g.moveTo(0, 0)
  g.quadraticCurveTo(long * 0.4, -wide, long, 0)
  g.quadraticCurveTo(long * 0.4, wide, 0, 0)
  g.fill()
  g.strokeStyle = grey(Math.min(255, shade + 22))
  g.lineWidth = 1.2
  g.beginPath()
  g.moveTo(2, 0)
  g.lineTo(long * 0.8, 0)
  g.stroke()
  g.restore()
}

function twig(g, from, to, width, shade = 105) {
  g.strokeStyle = grey(shade)
  g.lineWidth = width
  g.lineCap = 'round'
  g.beginPath()
  g.moveTo(...from)
  g.quadraticCurveTo((from[0] + to[0]) / 2 + (to[1] - from[1]) * 0.12, (from[1] + to[1]) / 2 - (to[0] - from[0]) * 0.12, ...to)
  g.stroke()
}

/** Spots spread over a ragged disc, with holes between them. */
function spots(rnd, count, reach) {
  return Array.from({ length: count }, (_, i) => {
    const turn = i * 2.4 + rnd(-0.4, 0.4), out = reach * Math.sqrt((i + 0.5) / count) * rnd(0.85, 1.12)
    return [Math.cos(turn) * out, Math.sin(turn) * out]
  })
}

function leafCluster(g, rnd, s, { clumps, leaves, long, spread }) {
  const at = spots(rnd, clumps, s * 0.35)
  for (const to of at) twig(g, [0, s * 0.06], to, 4)
  // Those below are drawn first and darker.
  for (let layer = 0; layer < 3; layer++) {
    for (const [x, y] of at) {
      for (let i = 0; i < leaves / 3; i++) {
        const turn = rnd(0, 6.283), out = Math.sqrt(rnd()) * s * spread
        const size = long * rnd(0.8, 1.2)
        leaf(g, x + Math.cos(turn) * out, y + Math.sin(turn) * out, turn + rnd(-0.8, 0.8), size, size * 0.36, 165 + layer * 32 + rnd(-14, 24))
      }
    }
  }
}

function bloom(g, rnd, s, clumps) {
  const at = spots(rnd, clumps, s * 0.36)
  for (const to of at) twig(g, [0, s * 0.08], to, 3.5)
  for (let layer = 0; layer < 3; layer++) {
    for (const [x, y] of at) {
      for (let i = 0; i < 13; i++) {
        const turn = rnd(0, 6.283), out = Math.sqrt(rnd()) * s * 0.1
        const cx = x + Math.cos(turn) * out, cy = y + Math.sin(turn) * out, r = rnd(7, 11)
        const shade = 148 + layer * 42 + rnd(-24, 26)
        g.fillStyle = grey(shade)
        g.beginPath()
        for (let p = 0; p < 5; p++) {
          const a = turn + p * 1.2566
          g.moveTo(cx, cy)
          g.arc(cx + Math.cos(a) * r * 0.6, cy + Math.sin(a) * r * 0.6, r * 0.55, 0, 6.3)
        }
        g.fill()
        g.fillStyle = grey(shade - 45)
        g.beginPath()
        g.arc(cx, cy, 1.5, 0, 6.3)
        g.fill()
      }
    }
  }
}

/** The heart of a crown: nearly closed, with a ragged rim. */
function dense(g, rnd, s) {
  g.fillStyle = grey(150)
  g.beginPath()
  g.arc(0, 0, s * 0.3, 0, 6.3)
  g.fill()
  for (let i = 0; i < 1500; i++) {
    const turn = rnd(0, 6.283), out = Math.sqrt(rnd()) * s * 0.44
    const long = rnd(13, 20)
    leaf(g, Math.cos(turn) * out, Math.sin(turn) * out, turn + rnd(-1.2, 1.2), long, long * 0.36, rnd(150, 235))
  }
}

/** One palm leaf, base on the left, tip on the right. */
function frond(g, rnd, wide, high) {
  const x0 = -wide / 2 + 6, length = wide - 14
  for (let i = 0; i < 80; i++) {
    const t = i / 80, side = i % 2 ? 1 : -1
    const long = high * 0.62 * Math.min(1, 0.35 + t * 2.4) * (1 - 0.72 * t * t) * rnd(0.86, 1.08)
    const x = x0 + length * (0.04 + 0.92 * t), turn = side * (0.98 - 0.45 * t + rnd(-0.07, 0.07))
    leaf(g, x, 0, turn, long, Math.max(6, long * 0.1), rnd(172, 250))
  }
  twig(g, [x0, 0], [x0 + length * 0.55, 0], 9, 200)
  twig(g, [x0 + length * 0.5, 0], [x0 + length, 0], 4, 200)
}

function reed(g, rnd, s) {
  for (let i = 0; i < 30; i++) {
    const foot = rnd(-s * 0.16, s * 0.16), lean = foot * 1.6 + rnd(-s * 0.14, s * 0.14)
    const top = [foot + lean, s / 2 - rnd(s * 0.5, s * 0.94)]
    g.fillStyle = grey(rnd(160, 248))
    g.beginPath()
    g.moveTo(foot - 5, s / 2)
    g.quadraticCurveTo(foot + lean * 0.25 - 4, top[1] * 0.3, ...top)
    g.quadraticCurveTo(foot + lean * 0.25 + 6, top[1] * 0.3, foot + 5, s / 2)
    g.fill()
  }
}

/** Closed foliage in small leaves, for what has flat sides. */
function thicket(g, rnd, wide, high) {
  g.fillStyle = grey(140)
  g.fillRect(-wide / 2, -high / 2, wide, high)
  for (let i = 0; i < 850; i++) {
    const long = rnd(13, 21)
    leaf(g, rnd(-wide / 2, wide / 2), rnd(-high / 2, high / 2), rnd(0, 6.283), long, long * 0.38, rnd(125, 245))
  }
}

function paintAtlas() {
  const canvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
  const g = canvas.getContext('2d', { willReadFrequently: true })
  const rnd = randomFrom(71)
  const cell = (name, draw) => {
    const [x, y, wide, high] = CELLS[name]
    g.save()
    g.beginPath()
    g.rect(x + 3, y + 3, wide - 6, high - 6)
    g.clip()
    g.translate(x + wide / 2, y + high / 2)
    draw(wide, high)
    g.restore()
  }
  cell('leafA', s => leafCluster(g, rnd, s, { clumps: 14, leaves: 99, long: 21, spread: 0.115 }))
  cell('leafB', s => leafCluster(g, rnd, s, { clumps: 12, leaves: 120, long: 19, spread: 0.12 }))
  cell('leafC', s => leafCluster(g, rnd, s, { clumps: 10, leaves: 108, long: 25, spread: 0.125 }))
  cell('bloomA', s => bloom(g, rnd, s, 13))
  cell('bloomB', s => bloom(g, rnd, s, 10))
  cell('dense', s => dense(g, rnd, s))
  cell('frond', (wide, high) => frond(g, rnd, wide, high))
  cell('reed', s => reed(g, rnd, s))
  cell('thicket', (wide, high) => thicket(g, rnd, wide, high))
  const [bx, by, bw, bh] = CELLS.bark
  g.fillStyle = grey(196)
  g.fillRect(bx, by, bw, bh)
  for (let i = 0; i < 420; i++) {
    g.fillStyle = grey(rnd(150, 240))
    g.fillRect(bx + rnd(0, bw - 6), by + rnd(0, bh - 20), rnd(2, 6), rnd(8, 34))
  }
  g.fillStyle = grey(232)
  g.fillRect(...CELLS.plain)
  return g.getImageData(0, 0, SIZE, SIZE).data
}

/** Halves the level, colour weighted by what is opaque. */
function halve({ data, width }) {
  const half = width >> 1, out = new Uint8Array(half * half * 4)
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * width + x) * 8, to = (y * half + x) * 4
      let r = 0, g = 0, b = 0, a = 0, weight = 0
      for (const i of [from, from + 4, from + width * 4, from + width * 4 + 4]) {
        const w = data[i + 3] + 0.01
        r += data[i] * w, g += data[i + 1] * w, b += data[i + 2] * w
        a += data[i + 3], weight += w
      }
      out[to] = r / weight, out[to + 1] = g / weight, out[to + 2] = b / weight, out[to + 3] = a / 4
    }
  }
  return { data: out, width: half, height: half }
}

/** Alpha histogram of a cell at a level. */
function histogram({ data, width }, [x, y, wide, high], scale) {
  const counts = new Uint32Array(256)
  let total = 0
  for (let j = Math.floor(y * scale); j < Math.max(Math.floor(y * scale) + 1, (y + high) * scale); j++) {
    for (let i = Math.floor(x * scale); i < Math.max(Math.floor(x * scale) + 1, (x + wide) * scale); i++) {
      counts[data[(j * width + i) * 4 + 3]]++
      total++
    }
  }
  return { counts, total }
}

/** Every level keeps the share of each cell that passes the alpha test, so far crowns do not thin out. */
function mipChain(base) {
  const levels = [{ data: base, width: SIZE, height: SIZE }]
  while (levels.at(-1).width > 1) levels.push(halve(levels.at(-1)))
  // What is fully transparent takes the colour around it, against dark fringes.
  for (let k = levels.length - 2; k >= 0; k--) {
    const { data, width } = levels[k], above = levels[k + 1]
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 8) continue
      const at = i / 4, from = (Math.floor(at / width / 2) * above.width + Math.floor(at % width / 2)) * 4
      data[i] = above.data[from], data[i + 1] = above.data[from + 1], data[i + 2] = above.data[from + 2]
    }
  }
  const share = Object.values(CELLS).map(cell => {
    const { counts, total } = histogram(levels[0], cell, 1)
    return counts.subarray(CUT).reduce((sum, n) => sum + n, 0) / total
  })
  return levels.map((level, k) => {
    if (!k) return level
    const data = level.data.slice(), scale = level.width / SIZE
    Object.values(CELLS).forEach((cell, c) => {
      const { counts, total } = histogram(level, cell, scale)
      let edge = 255, passing = counts[255]
      while (edge > 1 && passing < share[c] * total) passing += counts[--edge]
      const gain = CUT / edge
      const [x, y, wide, high] = cell.map(v => v * scale)
      for (let j = Math.floor(y); j < y + high; j++) {
        for (let i = Math.floor(x); i < x + wide; i++) {
          const a = (j * level.width + i) * 4 + 3
          data[a] = Math.min(255, Math.ceil(level.data[a] * gain))
        }
      }
    })
    return { data, width: level.width, height: level.height }
  })
}

let atlas = null

/** One atlas for every plant, painted at start-up. */
export function foliageTexture() {
  if (atlas) return atlas.texture
  const levels = mipChain(new Uint8Array(paintAtlas().buffer))
  const texture = new THREE.DataTexture(levels[0].data, SIZE, SIZE)
  Object.assign(texture, {
    mipmaps: levels, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace, anisotropy: 4,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true,
  })
  atlas = { texture, pixels: levels[0].data, outlines: new Map() }
  return texture
}

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const UP = v3(0, 1, 0)
const solid = (x, y) => atlas.pixels[(y * SIZE + x) * 4 + 3] >= CUT

/** Six-cornered outline that holds all that is opaque in a cell, in shares of the cell from its middle. */
function outline(name) {
  if (atlas.outlines.has(name)) return atlas.outlines.get(name)
  const [x0, y0, wide, high] = CELLS[name]
  const ways = Array.from({ length: 6 }, (_, k) => [Math.cos(k * Math.PI / 3), Math.sin(k * Math.PI / 3)])
  const reach = ways.map(() => 0)
  for (let y = 0; y < high; y += 2) {
    for (let x = 0; x < wide; x += 2) {
      if (!solid(x0 + x, y0 + y)) continue
      ways.forEach(([c, s], k) => { reach[k] = Math.max(reach[k], (x / wide - 0.5) * c + (y / high - 0.5) * s) })
    }
  }
  const ring = ways.map(([c, s], k) => {
    const [d, e] = ways[(k + 1) % 6], cross = c * e - s * d
    return [(reach[k] * e - reach[(k + 1) % 6] * s) / cross, (reach[(k + 1) % 6] * c - reach[k] * d) / cross]
      .map(v => THREE.MathUtils.clamp(v, -0.5, 0.5))
  })
  atlas.outlines.set(name, ring)
  return ring
}

/** Where a point of a cell lies in the atlas; u and v in shares of the cell. */
const uvOf = (name, u, v) => {
  const [x, y, wide, high] = CELLS[name]
  return [(x + u * wide) / SIZE, (y + v * high) / SIZE]
}

/** Collects triangles; a corner is { p, n, c, uv }. */
class Mesh {
  constructor() {
    this.position = [], this.normal = [], this.color = [], this.uv = []
  }

  tri(...corners) {
    for (const { p, n, c, uv } of corners) {
      this.position.push(p.x, p.y, p.z)
      this.normal.push(n.x, n.y, n.z)
      this.color.push(c.r, c.g, c.b)
      this.uv.push(...uv)
    }
  }

  quad(a, b, c, d) {
    this.tri(a, b, c)
    this.tri(a, c, d)
  }

  /** A trunk or limb through `points`, without caps. */
  tube(points, radii, sides, color, cell = 'bark') {
    const tint = new THREE.Color(color)
    const rings = points.map((point, i) => {
      const way = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]).normalize()
      const side = v3(1, 0, 0).addScaledVector(way, -way.x).normalize(), other = way.clone().cross(side)
      return Array.from({ length: sides }, (_, k) => {
        const a = k / sides * Math.PI * 2
        const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a))
        return { p: point.clone().addScaledVector(n, radii[i]), n }
      })
    })
    for (let i = 1; i < rings.length; i++) {
      for (let k = 0; k < sides; k++) {
        const corner = (ring, at, u, v) => ({ ...rings[ring][at % sides], c: tint, uv: uvOf(cell, 0.05 + u * 0.9 / sides, 0.08 + v * 0.84) })
        this.quad(corner(i - 1, k, k, 0), corner(i - 1, k + 1, k + 1, 0), corner(i, k + 1, k + 1, 1), corner(i, k, k, 1))
      }
    }
  }

  geometry() {
    const geometry = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size))
    }
    return geometry
  }
}

/** Light and colour of a crown: one soft volume, darker inside and below, warmer on top. */
class Crown {
  constructor(middle, radii, low, high) {
    Object.assign(this, { middle, radii, low: new THREE.Color(low), high: new THREE.Color(high) })
  }

  shade(p, card, jitter) {
    const out = p.clone().sub(this.middle).divide(this.radii)
    const deep = THREE.MathUtils.smoothstep(out.length(), 0.25, 1)
    const up = THREE.MathUtils.clamp(out.y * 0.6 + 0.5, 0, 1)
    out.divide(this.radii).normalize()
    const side = card.dot(out) < 0 ? -0.35 : 0.35
    const n = out.multiplyScalar(0.8).addScaledVector(card, side).addScaledVector(UP, 0.18).normalize()
    // The grey of the leaves takes a third of the light, which the tint gives back.
    const c = this.low.clone().lerp(this.high, up).multiplyScalar((0.6 + 0.4 * deep) * jitter * 1.45)
    return { n, c }
  }
}

/** A card of leaves facing `facing`, domed so that it never turns into a line. */
function card(mesh, rnd, crown, at, facing, size, name, { dome = 0.16, turn = rnd(0, 6.283), flat = false, square = false, squash = 1, shade = 1, jitter = 0.1 } = {}) {
  const normal = facing.clone().normalize()
  const side = v3(0, 1, 0).cross(normal)
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
  side.normalize().applyAxisAngle(normal, turn)
  const other = normal.clone().cross(side)
  const tone = shade * rnd(1 - jitter, 1 + jitter)
  const corner = ([x, y], lift = 0) => {
    const p = at.clone().addScaledVector(side, x * size).addScaledVector(other, -y * size * squash).addScaledVector(normal, lift * size)
    return { p, ...crown.shade(p, normal, tone), uv: uvOf(name, x + 0.5, y + 0.5) }
  }
  const ring = outline(name)
  if (flat || square) {
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const box = [corner([x0, y0]), corner([x1, y0]), corner([x1, y1]), corner([x0, y1])]
    if (flat) return mesh.quad(...box)
    const heart = corner([0, 0], dome)
    box.forEach((a, k) => mesh.tri(heart, a, box[(k + 1) % 4]))
    return
  }
  const heart = corner([0, 0], dome)
  const rim = ring.map(p => corner(p))
  rim.forEach((a, k) => mesh.tri(heart, a, rim[(k + 1) % 6]))
}

/** Points spread evenly over a sphere, from the top down to `lowest`. */
const sphere = (i, count, lowest = -1) => {
  const y = 1 - (i + 0.5) / count * (1 - lowest), r = Math.sqrt(1 - y * y), a = i * 2.39996
  return v3(Math.cos(a) * r, y, Math.sin(a) * r)
}

const wobble = (rnd, by) => v3(rnd(-by, by), rnd(-by, by), rnd(-by, by))

/** A clump of cards around a point. */
function puff(mesh, rnd, crown, { at, radius, count, size, cells, dome, green }) {
  const away = at.clone().sub(crown.middle).divide(crown.radii)
  const start = rnd(0, 6.283)
  for (let i = 0; i < count; i++) {
    const way = sphere(i, count, -0.75).applyAxisAngle(UP, start).addScaledVector(away, 0.6).normalize()
    const facing = way.clone().add(wobble(rnd, 0.55))
    const leafy = green && i === 1
    card(mesh, rnd, leafy ? green : crown, at.clone().addScaledVector(way, radius * rnd(0.4, 0.68)), facing, size * rnd(0.86, 1.14) * (leafy ? 0.72 : 1),
      leafy ? 'leafB' : cells[i % cells.length], { dome })
  }
}

/** A limb from `from` to `to` that first goes up, then out. */
function limb(mesh, rnd, from, to, radius, sides, color) {
  const bend = from.clone().lerp(to, 0.5).add(v3(rnd(-0.2, 0.2), (to.y - from.y) * 0.16, rnd(-0.2, 0.2)))
  mesh.tube([from, bend, to], [radius, radius * 0.62, radius * 0.22], sides, color)
}

/**
 * A broad-leaved tree and its distant version. `clumps` lists where the clumps are, in shares
 * of the crown's radii; `limbs` says to which of them a limb goes.
 */
function tree(seed, spec) {
  const { fork, girth, lean = 0.2, middle, radii, clumps, limbs, cards, size, clump = 0.48, cells, low, high, bark = '#8a735c', sides = 6, core = 0, dome, leafy = 0 } = spec
  const mesh = new Mesh(), rnd = randomFrom(seed)
  const c = v3(0, middle, 0), r = v3(radii[0], radii[1], radii[0])
  const crown = new Crown(c, r, low, high), green = new Crown(c, r, '#44572f', '#7c8a46')
  const top = v3(rnd(-lean, lean), fork, rnd(-lean, lean))
  mesh.tube([v3(), v3(top.x * 0.3, fork * 0.45, top.z * 0.3), top], [girth * 1.25, girth * 0.86, girth * 0.74], sides, bark)
  const at = clumps.map(share => v3(...share).multiply(r).add(c).add(wobble(rnd, 0.25)))
  for (const i of limbs) limb(mesh, rnd, top, at[i].clone().lerp(c, 0.12), girth * 0.56, 4, bark)
  at.forEach((point, i) => {
    const count = Math.floor(cards / at.length) + (i < cards % at.length ? 1 : 0)
    puff(mesh, rnd, crown, { at: point, radius: radii[0] * clump, count, size, cells, dome, green: i < leafy && green })
  })
  for (let i = 0; i < core; i++) {
    const point = c.clone().add(wobble(rnd, 0.4)).add(v3(0, -radii[1] * 0.1, 0))
    const facing = i ? v3(Math.cos(i * 2.1), 0.15, Math.sin(i * 2.1)) : v3(0, 1, 0)
    card(mesh, rnd, crown, point, facing, radii[0] * 1.3, 'dense', { dome: 0.08, shade: 0.92 })
  }
  const near = mesh.geometry()
  return [near, farTree(seed, near, crown, spec, at)]
}

/** The `count` points that lie furthest from one another: they make the outline. */
function outlying(points, count) {
  const picked = [points.reduce((a, b) => (b.y > a.y ? b : a))]
  const gap = p => Math.min(...picked.map(q => p.distanceToSquared(q)))
  while (picked.length < Math.min(count, points.length)) picked.push(points.reduce((a, b) => (gap(b) > gap(a) ? b : a)))
  return picked
}

/** A big card on each outlying clump of the near crown, on a thin trunk, so both have one outline. */
function farTree(seed, near, crown, { fork, girth, middle, radii, size, clump = 0.48, cells, bark = '#8a735c', far = {} }, clumps) {
  const { shade = 0.93, heart } = far
  const mesh = new Mesh(), rnd = randomFrom(seed + 1)
  mesh.tube([v3(), v3(0, Math.max(fork, middle - radii[1] * 0.4), 0)], [girth * 1.15, girth * 0.7], 3, bark)
  const wide = (radii[0] * clump * 0.55 + size * 0.5) * 2 * (far.size ?? 1)
  const put = (at, facing, scale, name, lift = 1) => card(mesh, rnd, crown, at, facing, wide * scale, name, { dome: 0.24, square: true, shade: shade * lift, jitter: 0.05 })
  outlying(clumps, heart ? 6 : 7).forEach((point, i) => {
    const out = point.clone().sub(crown.middle).normalize()
    put(point.clone().lerp(crown.middle, 0.04), out.add(v3(0, 0.35, 0)), 1, cells[i % 2])
  })
  if (heart) put(crown.middle, v3(0.6, 0.1, 0.8), 1.05, heart, 1.4)
  return mesh.geometry()
}

const LEAVES = ['leafA', 'leafB', 'leafA', 'leafC']
const BLOOMS = ['bloomA', 'bloomB']

/** A ring of clumps around the crown. */
const ring = (count, out, heights, turn = 0) => Array.from({ length: count }, (_, i) => {
  const a = turn + i / count * Math.PI * 2
  return [Math.cos(a) * out, heights[i % heights.length], Math.sin(a) * out]
})

const ipe = (seed, low, high) => tree(seed, {
  fork: 3, girth: 0.2, lean: 0.35, middle: 5.9, radii: [3.3, 1.9], size: 2.15, clump: 0.36, cards: 40,
  clumps: [...ring(6, 0.74, [-0.3, 0.2, -0.05]), [0.28, 0.7, 0.14], [-0.34, 0.62, -0.2], [0, 0.1, 0]],
  limbs: [0, 1, 2, 3, 4, 5, 6, 7], cells: BLOOMS, low, high, bark: '#85705f', leafy: 3, far: { size: 1.23, shade: 0.86 },
})

function palm(seed) {
  const mesh = new Mesh(), distant = new Mesh(), rnd = randomFrom(seed)
  const TRUNK = '#aaa497', SHAFT = '#6f8a45'
  mesh.tube([v3(), v3(0, 0.9, 0), v3(0, 4.5, 0), v3(0, 7.6, 0), v3(0, 10.4, 0)], [0.36, 0.3, 0.28, 0.23, 0.19], 6, TRUNK)
  mesh.tube([v3(0, 10.4, 0), v3(0, 11, 0), v3(0, 12.3, 0)], [0.22, 0.24, 0.11], 6, SHAFT, 'plain')
  distant.tube([v3(), v3(0, 10.4, 0)], [0.34, 0.2], 3, TRUNK)
  distant.tube([v3(0, 10.4, 0), v3(0, 12.3, 0)], [0.25, 0.14], 3, SHAFT, 'plain')
  const crown = new Crown(v3(0, 11.4, 0), v3(3.4, 2.4, 3.4), '#47603a', '#80954c')
  const [, y0, , high] = CELLS.frond
  // How far the leaflets reach at each step along the frond.
  const reachAt = t => {
    let most = 0.03
    for (let x = Math.max(0, (t - 0.13) * 768 | 0); x < Math.min(768, (t + 0.13) * 768); x += 3) {
      for (let y = 0; y < high; y += 2) if (solid(x, y0 + y)) most = Math.max(most, Math.abs(y / high - 0.5))
    }
    return most
  }
  /** One frond: `wings` -1, 0, 1 across folds it along the middle. */
  const blade = (into, { turn, age, length, rise, roll, steps, wings, broad }) => {
    const out = v3(Math.cos(turn), 0, Math.sin(turn)), side = v3(-out.z, 0, out.x)
    const at = v3(0, 12.1 - age * 0.35, 0).addScaledVector(out, 0.1)
    let angle = rise
    const rows = steps.map((t, k) => {
      if (k) {
        const step = t - steps[k - 1], bent = angle - (0.55 + 0.25 * age) * step
        at.addScaledVector(out, Math.cos(bent) * step * length).addScaledVector(UP, Math.sin(bent) * step * length)
        angle -= (1.1 + 0.5 * age) * step
      }
      const reach = reachAt(t), wide = reach * 2 * 1.45
      return wings.map(wing => {
        const q = at.clone().addScaledVector(side, wing * wide * broad).addScaledVector(UP, Math.abs(wing) * -wide * 0.4 + wing * roll * wide)
        const { n, c } = crown.shade(q, UP, 1.05)
        return { p: q, n, c, uv: uvOf('frond', t, 0.5 + wing * reach) }
      })
    })
    for (let k = 1; k < rows.length; k++) {
      for (let w = 1; w < wings.length; w++) into.quad(rows[k - 1][w - 1], rows[k][w - 1], rows[k][w], rows[k - 1][w])
    }
  }
  const frondOf = i => {
    const age = i / 13
    return {
      turn: i * 2.39996, age, length: rnd(4.1, 4.7) * (0.8 + 0.2 * Math.min(1, age * 3)),
      rise: 1.25 - 1.45 * age + rnd(-0.12, 0.12), roll: rnd(-0.3, 0.3),
    }
  }
  const fronds = Array.from({ length: 14 }, (_, i) => frondOf(i))
  for (const one of fronds) blade(mesh, { ...one, steps: [0, 0.2, 0.45, 0.72, 1], wings: [-1, 0, 1], broad: 0.85 })
  // In the distance a frond is three triangles, eight of them all around.
  for (let i = 0; i < 8; i++) {
    const { age, length, rise } = fronds[[1, 9, 4, 12, 6, 10, 2, 13][i]]
    const turn = i * Math.PI / 4 + 0.4, out = v3(Math.cos(turn), 0, Math.sin(turn)), side = v3(-out.z, 0, out.x)
    const corner = (far, up, across, t) => {
      const q = v3(0, 12.1 - age * 0.35, 0).addScaledVector(out, far * length).addScaledVector(UP, up * length)
      // Banked by turns, so that none of them vanishes when seen from the side.
      q.addScaledVector(side, across * 0.75).addScaledVector(UP, across * (i % 2 ? 0.66 : -0.66))
      return { p: q, ...crown.shade(q, UP, 1.05), uv: uvOf('frond', t, 0.5 + Math.sign(across) * reachAt(t)) }
    }
    const lift = Math.sin(rise), flat = Math.cos(rise)
    const foot = corner(0, 0, 0, 0), tipL = corner(0.9 * flat + 0.05, lift * 0.7 - 0.45, -0.8, 1), tipR = corner(0.9 * flat + 0.05, lift * 0.7 - 0.45, 0.8, 1)
    const midL = corner(0.55 * flat, lift * 0.55 - 0.06, -1.7, 0.5), midR = corner(0.55 * flat, lift * 0.55 - 0.06, 1.7, 0.5)
    distant.tri(foot, midL, midR)
    distant.quad(midL, tipL, tipR, midR)
  }
  return [mesh.geometry(), distant.geometry()]
}

/** Lowered until the lowest leaves reach into the ground. */
function grounded(geometry) {
  geometry.computeBoundingBox()
  return geometry.translate(0, -geometry.boundingBox.min.y - 0.22, 0)
}

function bush(seed) {
  const mesh = new Mesh(), distant = new Mesh(), rnd = randomFrom(seed)
  const crown = new Crown(v3(0, 0.45, 0), v3(0.9, 0.75, 0.9), '#354b31', '#728a47')
  card(mesh, rnd, crown, v3(0, 0.55, 0), v3(0, 1, 0), 1.3, 'dense', { dome: 0.3 })
  for (let i = 0; i < 8; i++) {
    const a = i * 2.39996, out = v3(Math.cos(a), i % 3 ? 0.35 : 1, Math.sin(a))
    card(mesh, rnd, crown, v3(out.x * 0.38, i % 3 ? 0.48 : 0.78, out.z * 0.38), out, rnd(0.95, 1.15), LEAVES[i % 4])
  }
  card(distant, rnd, crown, v3(0, 0.66, 0), v3(0.2, 1, 0.3), 1.75, 'dense', { dome: 0.3, shade: 1.1 })
  card(distant, rnd, crown, v3(0, 0.55, 0), v3(1, 0.3, -0.5), 1.6, 'dense', { dome: 0.3, shade: 1.1 })
  return [grounded(mesh.geometry()), grounded(distant.geometry())]
}

function flowers(seed) {
  const mesh = new Mesh(), distant = new Mesh(), rnd = randomFrom(seed)
  const green = new Crown(v3(0, -0.4, 0), v3(1.4, 0.8, 0.7), '#3c5434', '#6c8644')
  const petals = ['#e0b030', '#8a70a6'].map(tint => new Crown(v3(0, -0.6, 0), v3(1.4, 1, 0.7), tint, tint))
  for (let i = 0; i < 16; i++) {
    const at = v3(-0.96 + (i % 8) * 0.274 + rnd(-0.08, 0.08), rnd(0.1, 0.18), (i < 8 ? -0.22 : 0.22) + rnd(-0.07, 0.07))
    card(mesh, rnd, green, at, v3(rnd(-0.5, 0.5), 1, i < 8 ? -0.7 : 0.7), 0.62, LEAVES[i % 4], { flat: true })
  }
  for (let i = 0; i < 22; i++) {
    const at = v3(-1 + (i % 11) * 0.2 + rnd(-0.07, 0.07), rnd(0.24, 0.36), (i < 11 ? -0.2 : 0.2) + rnd(-0.14, 0.14))
    card(mesh, rnd, petals[Math.floor(i / 3) % 2], at, v3(rnd(-0.4, 0.4), 1, rnd(-0.6, 0.6)), rnd(0.34, 0.44), BLOOMS[i % 2], { flat: true })
  }
  for (const x of [-0.55, 0.55]) card(distant, rnd, green, v3(x, 0.2, 0), v3(0, 1, x > 0 ? 0.7 : -0.7), 1.5, 'dense', { flat: true, turn: 0 })
  for (let i = 0; i < 4; i++) {
    card(distant, rnd, petals[i % 2], v3(-0.75 + i * 0.5, 0.3, i % 2 ? 0.12 : -0.12), v3(0, 1, i % 2 ? 0.4 : -0.4), 1.05, BLOOMS[i % 2], { flat: true })
  }
  return [mesh.geometry(), distant.geometry()]
}

function hedge(seed) {
  const mesh = new Mesh(), distant = new Mesh(), rnd = randomFrom(seed)
  const crown = new Crown(v3(0, 0.3, 0), v3(1.9, 0.75, 0.62), '#34492f', '#657d42')
  const [x, y, z] = [1.42, 0.82, 0.32]
  // A closed core of small leaves; cards on its edges break the box.
  const face = (into, corners, normal, wide = 1) => into.quad(...corners.map((p, k) => ({
    p: v3(...p), ...crown.shade(v3(...p), v3(...normal), 1.08), uv: uvOf('thicket', 0.02 + (k === 1 || k === 2 ? 0.96 * wide : 0), k > 1 ? 0.04 : 0.96),
  })))
  const long = into => {
    face(into, [[-x, 0, z], [x, 0, z], [x, y, z], [-x, y, z]], [0, 0.2, 1])
    face(into, [[x, 0, -z], [-x, 0, -z], [-x, y, -z], [x, y, -z]], [0, 0.2, -1])
    face(into, [[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]], [0, 1, 0])
  }
  long(mesh)
  face(mesh, [[x, 0, z], [x, 0, -z], [x, y, -z], [x, y, z]], [1, 0.2, 0], 0.3)
  face(mesh, [[-x, 0, -z], [-x, 0, z], [-x, y, z], [-x, y, -z]], [-1, 0.2, 0], 0.3)
  for (let i = 0; i < 8; i++) {
    const side = i % 2 ? 1 : -1
    card(mesh, rnd, crown, v3(-1.22 + i * 0.35, 0.76, side * 0.25), v3(rnd(-0.3, 0.3), 1, side * 0.9), 0.62, LEAVES[i % 4], { dome: 0.14 })
  }
  long(distant)
  for (let i = 0; i < 3; i++) card(distant, rnd, crown, v3(-0.95 + i * 0.95, 0.8, 0), v3(0, 1, i % 2 ? 0.7 : -0.7), 0.95, 'dense', { flat: true })
  return [mesh.geometry(), distant.geometry()]
}

function reeds(seed) {
  const mesh = new Mesh(), distant = new Mesh(), rnd = randomFrom(seed)
  const crown = new Crown(v3(0, 0, 0), v3(1, 1.6, 1), '#58683a', '#a3a05e')
  const tuft = (into, i, out, size, broad) => {
    const a = i * 2.39996
    const foot = v3(Math.cos(a) * out, 0, Math.sin(a) * out), side = v3(-Math.sin(a * 1.7), 0, Math.cos(a * 1.7))
    const bend = v3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(size * 0.14)
    const corner = (u, v) => {
      const p = foot.clone().addScaledVector(side, (u - 0.5) * size * broad).addScaledVector(bend, (1 - v) ** 2)
      p.y = (1 - v) * size
      return { p, ...crown.shade(p, UP, 1), uv: uvOf('reed', 0.04 + u * 0.92, 0.04 + v * 0.95) }
    }
    into.quad(corner(0, 1), corner(1, 1), corner(1, 0.03), corner(0, 0.03))
  }
  const sizes = Array.from({ length: 9 }, () => rnd(1.1, 1.6))
  sizes.forEach((size, i) => tuft(mesh, i, 0.12 + 0.07 * i, size, 1))
  for (let i = 0; i < 6; i++) tuft(distant, i, 0.18 + 0.1 * i, sizes[i], 1.3)
  return [mesh.geometry(), distant.geometry()]
}

/** Name -> geometry of every plant, trunk base at the origin; NAME_far is its distant version. */
export function growTrees() {
  foliageTexture()
  const broad = [...ring(6, 0.6, [-0.28, 0.12, -0.08]), [0.22, 0.6, 0.18], [-0.3, 0.5, -0.22], [0.05, -0.1, 0]]
  const plants = {
    tree_a: tree(11, {
      fork: 3, girth: 0.3, middle: 6.6, radii: [4.2, 2.7], clumps: broad, limbs: [0, 1, 2, 3, 4, 5],
      cards: 46, size: 2.75, clump: 0.46, cells: LEAVES, low: '#31472f', high: '#6d8448', core: 3, far: { size: 1.15, shade: 0.95, heart: 'dense' },
    }),
    tree_a2: tree(23, {
      fork: 2.6, girth: 0.33, middle: 6.4, radii: [4.3, 2.5], size: 2.8, clump: 0.45, cards: 46,
      clumps: [...ring(5, 0.66, [0, -0.3, 0.2, -0.15], 0.7), [-0.1, 0.66, 0.1], [0.36, 0.42, -0.34], [-0.4, 0.3, 0.3], [0, 0, 0]],
      limbs: [0, 1, 2, 3, 4, 5], cells: ['leafB', 'leafA', 'leafB', 'leafC'], low: '#364a30', high: '#73834a', core: 3, far: { size: 1.14, shade: 0.93, heart: 'dense' },
    }),
    tree_b: tree(37, {
      fork: 3.4, girth: 0.27, middle: 7.4, radii: [3, 3.5], size: 2.5, clump: 0.54, cards: 46,
      clumps: [...ring(4, 0.55, [-0.55, -0.42]), ...ring(4, 0.55, [0.05, 0.18], 0.8), [0.1, 0.66, 0], [-0.1, 0.4, -0.1]],
      limbs: [0, 1, 2, 3, 8], cells: LEAVES, low: '#2b4433', high: '#5f824c', core: 3, far: { size: 1.15, shade: 0.91, heart: 'dense' },
    }),
    tree_c: tree(41, {
      fork: 2.2, girth: 0.15, lean: 0.1, middle: 3.9, radii: [1.95, 1.5], size: 1.45, clump: 0.5, cards: 27, sides: 5,
      clumps: [...ring(4, 0.55, [-0.25, 0.1]), [0.1, 0.55, 0], [0, -0.05, 0]], limbs: [0, 1, 2, 3],
      cells: LEAVES, low: '#384e32', high: '#728a4c', core: 2, far: { size: 1.02, heart: 'dense' },
    }),
    ipe: ipe(53, '#b98a26', '#ebc13c'),
    ipe_pink: ipe(67, '#80606c', '#b8929a'),
    jacaranda: tree(79, {
      fork: 3.2, girth: 0.28, lean: 0.4, middle: 6.4, radii: [4.6, 1.7], size: 2.4, clump: 0.34, cards: 44,
      clumps: [...ring(7, 0.76, [-0.15, 0.1, -0.3, 0.05]), [0.3, 0.6, 0.2], [-0.32, 0.55, -0.15], [0.1, 0.35, -0.35], [-0.05, 0.15, 0.2]],
      limbs: [0, 1, 2, 3, 4, 5, 6], cells: BLOOMS, low: '#514470', high: '#857099', bark: '#85705f', leafy: 5, far: { size: 1.22, shade: 0.97 },
    }),
    palm: palm(83),
    bush: bush(89),
    flowers: flowers(97),
    hedge: hedge(101),
    reeds: reeds(103),
  }
  return new Map(Object.entries(plants).flatMap(([name, [near, far]]) => [[name, near], [`${name}_far`, far]]))
}

const NORMAL = `
  float faceDirection = 1.0;
  // Three.js takes a batched mesh with nothing in it yet for one without normals.
  #ifdef FLAT_SHADED
    vec3 normal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  #else
    vec3 normal = normalize(vNormal);
  #endif
  vec3 nonPerturbedNormal = normal;
`

/** One material for all plants. `time` is a uniform: { value: seconds }. */
export function foliageMaterial(time) {
  const material = new THREE.MeshStandardMaterial({
    map: foliageTexture(), vertexColors: true, roughness: 0.92, side: THREE.DoubleSide,
    alphaTest: CUT / 255 - 0.08, alphaToCoverage: true,
    // Alpha to coverage must not reach the alpha of the canvas, or the page shows through the rims.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  })
  material.onBeforeCompile = shader => {
    opensUp(shader)
    shader.uniforms.time = time
    shader.vertexShader = `uniform float time;\nvarying float vLeaf;\n${shader.vertexShader}`
      // Trunk and crown bend by height alone, so nothing comes apart; only leaves flutter.
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLeaf = step(uv.y, ${(FOLIAGE_END / SIZE - 0.001).toFixed(4)});
        #ifdef USE_BATCHING
          mat4 copy = batchingMatrix;
        #else
          mat4 copy = mat4(1.0);
        #endif
        float phase = copy[3].x * 0.21 + copy[3].z * 0.17;
        float swing = sin(time * 1.25 + phase) + 0.4 * sin(time * 2.7 + phase * 1.7);
        float bend = 0.016 * position.y * position.y / (position.y + 4.0);
        // One wind for all, however a copy is turned.
        vec3 wind = normalize(vec3(0.8, 0.0, 0.55) * mat3(copy));
        transformed += wind * (swing * bend);
        float beat = time * 4.3 + dot(position, vec3(2.1, 1.3, 2.7)) + phase;
        transformed += vLeaf * min(position.y, 1.0) * 0.022 * vec3(sin(beat), sin(beat * 1.31) * 0.7, cos(beat * 0.87));`)
      // The shadows are drawn once: looked up from the rest pose, and for leaves from a way
      // towards the sun, so that a crown does not blotch itself.
      .replace('#include <worldpos_vertex>', `
        transformed = position;
        #include <worldpos_vertex>
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          mat4 sunView = directionalShadowMatrix[0];
          vec3 toSun = -normalize(vec3(sunView[0][2], sunView[1][2], sunView[2][2]));
          worldPosition.xyz += toSun * vLeaf * min(position.y * 0.5, 3.6) * length(modelMatrix[1].xyz);
        #endif`)
    shader.fragmentShader = `varying float vLeaf;\n${shader.fragmentShader}`
      // The crown is one volume: the back of a card is lit like its front.
      .replace('#include <normal_fragment_begin>', NORMAL)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directSpecular *= 1.0 - 0.85 * vLeaf;
        reflectedLight.indirectSpecular *= 1.0 - 0.7 * vLeaf;
        #if NUM_DIR_LIGHTS > 0
          // Light that comes through the leaves, most when looking against the sun.
          vec3 sunWay = directionalLights[0].direction;
          float against = pow(saturate(-dot(geometryViewDir, sunWay)), 3.0);
          float behind = saturate(0.5 - dot(normal, sunWay));
          vec3 sunLight = mix(directLight.color, directionalLights[0].color, 0.3);
          vec3 through = diffuseColor.b > diffuseColor.g ? vec3(0.85, 0.8, 0.75) : vec3(1.1, 1.0, 0.55);
          reflectedLight.directDiffuse += vLeaf * diffuseColor.rgb * through * sunLight * (0.045 * behind + 0.13 * against);
        #endif`)
  }
  material.customProgramCacheKey = () => 'foliage'
  return material
}
