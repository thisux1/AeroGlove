// Works out the light of the attic once and saves it as the picture sim/light.webp. Run it after
// changing sim/attic.js, sim/solids.js or sim/course.js:
//
//   node tools/bake.mjs          needs ImageMagick
//   node tools/bake.mjs 24       a rough one
//
// First every texel gets what comes straight from the lamps, the panes and the sun. Then the
// light bounces: each texel looks around and reads, from the picture so far, how bright the
// things it sees are. The sun that comes in directly is left out in the end: the page draws it,
// because the drone and the hoops cast a shadow in it.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { isMainThread, Worker, workerData } from 'node:worker_threads'
import { Vector3 } from 'three'
import { AMBIENT, LAMPS, layAttic, LIGHT_RANGE, SHADE_GLOW, SUN, WINDOW } from '../sim/attic.js'

const ROOT = new URL('../', import.meta.url)
const BOUNCES = 5
const LIGHT_SAMPLES = 40
const LIFT = 0.004 // metres off the surface

/** Changes when the picture has to be made again. */
export function fingerprint(attic) {
  const hash = createHash('sha256')
  for (const part of [attic.boards, attic.solid, attic.shades]) {
    const { attributes } = part.geometry()
    // Rounded, or the last bit of a sine would tell one processor from another.
    for (const name of ['position', 'uv1', 'color']) hash.update(Int32Array.from(attributes[name].array, v => Math.round(v * 1e4)))
  }
  const lights = [SUN, LAMPS, AMBIENT, SHADE_GLOW, LIGHT_RANGE, attic.panes.map(({ radiance }) => radiance)]
  return hash.update(JSON.stringify(lights, (_, v) => typeof v === 'number' ? Number(v.toPrecision(6)) : v)).digest('hex').slice(0, 16)
}

// ---------------------------------------------------------------- Rays

/** Triangles in a tree of boxes, all in flat arrays. */
export class Room {
  constructor(attic) {
    const corners = [], albedo = [], glow = [], places = []
    for (const part of [attic.boards, attic.solid, attic.shades]) {
      const { attributes: { position, color, uv1 }, index } = part.geometry()
      for (let i = 0; i < index.count; i += 3) {
        for (let k = 0; k < 3; k++) {
          corners.push(...position.array.slice(index.array[i + k] * 3, index.array[i + k] * 3 + 3))
          places.push(uv1.getX(index.array[i + k]) * attic.light.size - 0.5, uv1.getY(index.array[i + k]) * attic.light.size - 0.5)
        }
        albedo.push(...color.array.slice(index.array[i] * 3, index.array[i] * 3 + 3))
        glow.push(part === attic.shades ? SHADE_GLOW : 0)
      }
    }
    const count = glow.length
    const box = i => {
      const low = [0, 1, 2].map(a => Math.min(corners[i * 9 + a], corners[i * 9 + 3 + a], corners[i * 9 + 6 + a]))
      const high = [0, 1, 2].map(a => Math.max(corners[i * 9 + a], corners[i * 9 + 3 + a], corners[i * 9 + 6 + a]))
      return { i, low, high, middle: low.map((v, a) => (v + high[a]) / 2) }
    }
    const order = []
    const nodes = [] // low xyz, high xyz, then: first triangle and count, or right child and 0 (the left one comes next)
    const build = items => {
      const at = nodes.length
      const low = [0, 1, 2].map(a => Math.min(...items.map(t => t.low[a]))), high = [0, 1, 2].map(a => Math.max(...items.map(t => t.high[a])))
      nodes.push([...low, ...high, 0, 0])
      const cut = items.length > 3 && this._cut(items)
      if (!cut) {
        nodes[at][6] = order.length
        nodes[at][7] = items.length
        order.push(...items.map(t => t.i))
      } else {
        build(cut[0])
        nodes[at][6] = nodes.length
        build(cut[1])
      }
    }
    build(Array.from({ length: count }, (_, i) => box(i)))
    this.nodes = Float64Array.from(nodes.flat())
    this.triangles = new Float64Array(count * 9)
    this.normals = new Float64Array(count * 3)
    this.albedo = Float64Array.from(order.flatMap(i => albedo.slice(i * 3, i * 3 + 3)))
    this.glow = Float64Array.from(order.map(i => glow[i]))
    this.places = Float64Array.from(order.flatMap(i => places.slice(i * 6, i * 6 + 6)))
    this.u = this.v = this.t = 0
    order.forEach((i, k) => {
      const [a, b, c] = [0, 3, 6].map(o => new Vector3(...corners.slice(i * 9 + o, i * 9 + o + 3)))
      b.sub(a), c.sub(a)
      this.triangles.set([...a.toArray(), ...b.toArray(), ...c.toArray()], k * 9)
      this.normals.set(b.cross(c).normalize().toArray(), k * 3)
    })
    this.stack = new Int32Array(64)
  }

  _cut(items) {
    const area = list => {
      const size = [0, 1, 2].map(a => Math.max(...list.map(t => t.high[a])) - Math.min(...list.map(t => t.low[a])))
      return size[0] * size[1] + size[1] * size[2] + size[2] * size[0]
    }
    let best = area(items) * items.length, cut = null
    for (const axis of [0, 1, 2]) {
      const sorted = [...items].sort((a, b) => a.middle[axis] - b.middle[axis])
      for (let k = 1; k < 12; k++) {
        const at = Math.round(items.length * k / 12)
        if (!at || at === items.length) continue
        const halves = [sorted.slice(0, at), sorted.slice(at)]
        const cost = area(halves[0]) * halves[0].length + area(halves[1]) * halves[1].length
        if (cost < best) [best, cut] = [cost, halves]
      }
    }
    return cut
  }

  /** Index of the nearest triangle, or -1; where it was hit is left in t, u and v. With `any`, the first found. */
  hit(ox, oy, oz, dx, dy, dz, reach, any) {
    const { nodes, triangles, stack } = this
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz
    // Which corner of a box a ray meets first depends only on its direction.
    const nx = ix < 0 ? 3 : 0, ny = iy < 0 ? 4 : 1, nz = iz < 0 ? 5 : 2, fx = 3 - nx, fy = 5 - ny, fz = 7 - nz
    const enter = n => {
      const near = Math.max((nodes[n + nx] - ox) * ix, (nodes[n + ny] - oy) * iy, (nodes[n + nz] - oz) * iz, 0)
      const far = Math.min((nodes[n + fx] - ox) * ix, (nodes[n + fy] - oy) * iy, (nodes[n + fz] - oz) * iz, t)
      return near <= far ? near : Infinity
    }
    let top = 0, n = 0, found = -1, t = reach
    for (;;) {
      const count = nodes[n + 7]
      if (!count) {
        const left = n + 8, right = nodes[n + 6] * 8
        const a = enter(left), b = enter(right)
        if (a < Infinity || b < Infinity) {
          if (a < Infinity && b < Infinity) stack[top++] = a <= b ? right : left
          n = a <= b ? left : right
          continue
        }
      } else {
        for (let k = nodes[n + 6], end = k + count; k < end; k++) {
          const i = k * 9
          const e1x = triangles[i + 3], e1y = triangles[i + 4], e1z = triangles[i + 5]
          const e2x = triangles[i + 6], e2y = triangles[i + 7], e2z = triangles[i + 8]
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
          const det = e1x * px + e1y * py + e1z * pz
          if (det > -1e-12 && det < 1e-12) continue
          const inv = 1 / det
          const sx = ox - triangles[i], sy = oy - triangles[i + 1], sz = oz - triangles[i + 2]
          const u = (sx * px + sy * py + sz * pz) * inv
          if (u < 0 || u > 1) continue
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x
          const v = (dx * qx + dy * qy + dz * qz) * inv
          if (v < 0 || u + v > 1) continue
          const d = (e2x * qx + e2y * qy + e2z * qz) * inv
          if (d > 1e-5 && d < t) {
            if (any) return k
            t = this.t = d
            this.u = u
            this.v = v
            found = k
          }
        }
      }
      if (!top) return found
      n = stack[--top]
    }
  }

  clear(from, to) {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]
    return this.hit(from[0], from[1], from[2], dx, dy, dz, 0.9999, true) < 0
  }
}

// ---------------------------------------------------------------- Light

class Tracer {
  constructor(attic) {
    this.room = new Room(attic)
    this.size = attic.light.size
    this.panes = attic.panes.map(({ center, along, across, radiance }) => ({
      center: center.toArray(), along: along.toArray(), across: across.toArray(), radiance,
      normal: along.clone().cross(across).normalize().toArray(), area: along.length() * across.length(),
    }))
    this.sunPower = SUN.color.toArray().map(c => c * SUN.intensity)
    this.lamps = LAMPS.at.map(([x, y, z]) => [x, y - 0.02, z])
    this.lampPower = LAMPS.color.toArray().map(c => c * LAMPS.intensity)
    this.shadeGlow = LAMPS.color.toArray().map(c => c * SHADE_GLOW * Math.PI)
    this.seed = 1
    this.target = [0, 0, 0]
  }

  random() {
    let s = this.seed
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.seed = s
    return (s >>> 0) / 4294967296
  }

  /** The sun is a point so far away that one ray tells it all. */
  sun(p, n, out) {
    const { target } = this, d = SUN.towards
    const cos = n[0] * d.x + n[1] * d.y + n[2] * d.z
    const reach = (WINDOW.center.z - p[2]) / d.z
    if (cos <= 0 || reach <= 0) return
    const across = p[0] + d.x * reach - WINDOW.center.x, up = p[1] + d.y * reach - WINDOW.center.y
    if (Math.abs(across) > WINDOW.width / 2 || Math.abs(up) > WINDOW.height / 2) return
    target[0] = p[0] + d.x * reach * 1.03, target[1] = p[1] + d.y * reach * 1.03, target[2] = p[2] + d.z * reach * 1.03
    if (this.room.clear(p, target)) for (let c = 0; c < 3; c++) out[c] += this.sunPower[c] * cos
  }

  /** What arrives straight from the lamps and the panes. */
  direct(p, n, out) {
    const { target } = this
    for (const lamp of this.lamps) {
      let seen = 0
      for (let s = 0; s < LIGHT_SAMPLES; s++) {
        const z = 2 * this.random() - 1, turn = 2 * Math.PI * this.random(), r = Math.sqrt(1 - z * z)
        target[0] = lamp[0] + LAMPS.radius * r * Math.cos(turn)
        target[1] = lamp[1] + LAMPS.radius * z
        target[2] = lamp[2] + LAMPS.radius * r * Math.sin(turn)
        const share = this._facing(p, n)
        if (share > 0 && this.room.clear(p, target)) seen += share
      }
      for (let c = 0; c < 3; c++) out[c] += this.lampPower[c] * seen / LIGHT_SAMPLES
    }
    for (const pane of this.panes) {
      let seen = 0
      const shiftS = this.random(), shiftT = this.random()
      for (let i = 0; i < LIGHT_SAMPLES; i++) {
        const s = (shiftS + i * 0.7548776662466927) % 1 - 0.5, t = (shiftT + i * 0.5698402909980532) % 1 - 0.5
        for (let a = 0; a < 3; a++) target[a] = pane.center[a] + pane.along[a] * s + pane.across[a] * t
        const share = this._facing(p, n)
        if (share <= 0) continue
        const dx = target[0] - p[0], dy = target[1] - p[1], dz = target[2] - p[2]
        const slant = Math.abs(dx * pane.normal[0] + dy * pane.normal[1] + dz * pane.normal[2]) / Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (this.room.clear(p, target)) seen += slant * share
      }
      for (let c = 0; c < 3; c++) out[c] += pane.radiance[c] * pane.area * seen / LIGHT_SAMPLES
    }
  }

  /** Cosine over the square of the distance, towards the target. */
  _facing(p, n) {
    const dx = this.target[0] - p[0], dy = this.target[1] - p[1], dz = this.target[2] - p[2]
    const far = dx * dx + dy * dy + dz * dz
    // The little that is added keeps a frame that touches its pane from being infinitely lit.
    return (dx * n[0] + dy * n[1] + dz * n[2]) / ((far + 0.003) * Math.sqrt(far))
  }

  /** What arrives after a bounce, from things as bright as in `lit`. Returns the share of rays that started in the open. */
  around(p, n, lit, samples, out) {
    const { room, size } = this
    const sign = n[2] < 0 ? -1 : 1, k = -1 / (sign + n[2]), m = n[0] * n[1] * k
    const shiftU = this.random(), shiftV = this.random()
    let open = 0, red = 0, green = 0, blue = 0
    for (let s = 0; s < samples; s++) {
      const u = (shiftU + s * 0.7548776662466927) % 1, turn = 2 * Math.PI * ((shiftV + s * 0.5698402909980532) % 1)
      const r = Math.sqrt(u), up = Math.sqrt(1 - u), a = r * Math.cos(turn), b = r * Math.sin(turn)
      const dx = a * (1 + sign * n[0] * n[0] * k) + b * m + up * n[0]
      const dy = a * sign * m + b * (sign + n[1] * n[1] * k) + up * n[1]
      const dz = a * -sign * n[0] + b * -n[1] + up * n[2]
      const i = room.hit(p[0], p[1], p[2], dx, dy, dz, 100, false)
      if (i < 0) {
        open++
        continue
      }
      if (room.glow[i]) {
        open++
        red += this.shadeGlow[0], green += this.shadeGlow[1], blue += this.shadeGlow[2]
        continue
      }
      if (dx * room.normals[i * 3] + dy * room.normals[i * 3 + 1] + dz * room.normals[i * 3 + 2] > 0) {
        if (room.t > 0.6) open++ // the unlit back of a board, through a gap
        continue
      }
      open++
      const fill = Math.min(1, room.t / 1.4)
      red += AMBIENT[0] * fill, green += AMBIENT[1] * fill, blue += AMBIENT[2] * fill
      const w = 1 - room.u - room.v, q = i * 6
      const x = Math.round(w * room.places[q] + room.u * room.places[q + 2] + room.v * room.places[q + 4])
      const y = Math.round(w * room.places[q + 1] + room.u * room.places[q + 3] + room.v * room.places[q + 5])
      const o = (y * size + x) * 4
      red += lit[o] * room.albedo[i * 3], green += lit[o + 1] * room.albedo[i * 3 + 1], blue += lit[o + 2] * room.albedo[i * 3 + 2]
    }
    // The light a point receives is pi times the mean of what it sees; a surface gives back 1/pi of its own.
    if (open) out[0] += red / open, out[1] += green / open, out[2] += blue / open
    return open / samples
  }
}

/** One pass over all the texels, shared with the other workers. */
function work({ direct, lit, out, next, samples }) {
  const attic = layAttic(), { size, tiles } = attic.light
  const tracer = new Tracer(attic), row = new Int32Array(next)
  const maps = { direct: new Float32Array(direct), lit: new Float32Array(lit), out: new Float32Array(out) }
  const point = new Vector3(), normal = new Vector3(), sum = [0, 0, 0]
  const rows = tiles.flatMap(tile => Array.from({ length: tile.rows }, (_, j) => [tile, j]))
  // Not quite on the edge, where the neighbour is as near as the surface.
  const inset = (n, count) => Math.min(Math.max(n / (count - 1), 0.15 / count), 1 - 0.15 / count)
  for (let k; (k = Atomics.add(row, 0, 1)) < rows.length;) {
    const [tile, j] = rows[k]
    tracer.seed = 0x9e3779b9 ^ Math.imul(k + 1, 0x85ebca6b)
    for (let i = 0; i < tile.columns; i++) {
      tile.at(inset(i, tile.columns), inset(j, tile.rows), point, normal)
      const from = point.addScaledVector(normal, LIFT).toArray(), facing = normal.toArray()
      const at = ((tile.y + j) * size + tile.x + i) * 4
      sum.fill(0)
      if (samples) {
        maps.out[at + 3] = tracer.around(from, facing, maps.lit, samples, sum)
      } else {
        tracer.direct(from, facing, sum)
        for (let c = 0; c < 3; c++) maps.direct[at + c] = sum[c]
        tracer.sun(from, facing, sum)
        maps.direct[at + 3] = 1
      }
      for (let c = 0; c < 3; c++) maps.out[at + c] = sum[c]
    }
  }
}

// ---------------------------------------------------------------- Picture

/**
 * Texels buried in something take the light of their neighbours, and one that is brighter than
 * nearly all of those around it is brought down: a few rays met something small and bright.
 * Then the grain is smoothed out.
 */
function clean(picture, { size, tiles }) {
  for (const { x, y, columns, rows } of tiles) {
    const at = (i, j) => ((y + j) * size + x + i) * 4
    const blend = (share, only) => {
      const before = new Float32Array(columns * rows * 4)
      for (let j = 0; j < rows; j++) before.set(picture.subarray(at(0, j), at(0, j) + columns * 4), j * columns * 4)
      let changed = false
      for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
        const o = (j * columns + i) * 4
        if (!only(before[o + 3])) continue
        const sum = [0, 0, 0]
        let total = 0
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
          if (i + di < 0 || i + di >= columns || j + dj < 0 || j + dj >= rows) continue
          const q = ((j + dj) * columns + i + di) * 4
          const w = share(before, o, q, di * di + dj * dj)
          for (let c = 0; c < 3; c++) sum[c] += w * before[q + c]
          total += w
        }
        if (!total) continue
        for (let c = 0; c < 3; c++) picture[at(i, j) + c] = sum[c] / total
        if (before[o + 3] < 0.5) picture[at(i, j) + 3] = 0.5
        changed = true
      }
      return changed
    }
    for (let k = 0; k < 40 && blend((from, o, q, far) => from[q + 3] >= 0.5 ? 1 / (1 + far) : 0, good => good < 0.5); k++);
    if (Math.max(columns, rows) > 4) {
      const level = new Float32Array(columns * rows).map((_, i) => {
        const o = at(i % columns, Math.floor(i / columns))
        return picture[o] + picture[o + 1] + picture[o + 2]
      })
      for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
        const around = []
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
          if ((di || dj) && i + di >= 0 && i + di < columns && j + dj >= 0 && j + dj < rows) around.push(level[(j + dj) * columns + i + di])
        }
        const most = around.sort((a, b) => b - a)[Math.floor(around.length / 6)], own = level[j * columns + i]
        if (own > most) for (let c = 0; c < 3; c++) picture[at(i, j) + c] *= most / own
      }
    }
    for (let k = 0; k < 2; k++) {
      blend((from, o, q, far) => {
        const a = from[o] + from[o + 1] + from[o + 2], b = from[q] + from[q + 1] + from[q + 2]
        return Math.exp(-far / 3 - ((a - b) / (0.16 * (a + b) + 1e-3)) ** 2)
      }, () => true)
    }
  }
}

function png(size, rows, pixels) {
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0), head.writeUInt32BE(rows, 4), head.set([8, 2], 8)
  const lines = Buffer.alloc((size * 3 + 1) * rows)
  for (let j = 0; j < rows; j++) lines.set(pixels.subarray(j * size * 3, (j + 1) * size * 3), j * (size * 3 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0))])
}

async function bake(samples) {
  const attic = layAttic(), { light } = attic, started = performance.now()
  const map = () => new SharedArrayBuffer(light.size * light.size * 16)
  const direct = map(), first = map(), bounced = map(), lit = map()
  const pass = (out, samples) => {
    const next = new SharedArrayBuffer(4)
    return Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 3) }, () => new Promise((done, failed) =>
      new Worker(fileURLToPath(import.meta.url), { workerData: { direct, lit, out, next, samples } }).on('error', failed).on('exit', done))))
  }
  const add = (out, a, b) => {
    const to = new Float32Array(out), x = new Float32Array(a), y = new Float32Array(b)
    for (let i = 0; i < to.length; i++) to[i] = x[i] + y[i]
  }
  await pass(first, 0) // with the sun, which is what bounces
  add(lit, first, bounced)
  for (let k = 1; k <= BOUNCES; k++) {
    await pass(bounced, k < BOUNCES ? Math.ceil(samples / 6) : samples)
    clean(new Float32Array(bounced), light)
    add(lit, first, bounced)
  }
  add(lit, direct, bounced)
  const picture = new Float32Array(lit)
  const pixels = Buffer.alloc(light.size * light.size * 3)
  let clipped = 0
  for (let i = 0; i < light.size * light.size; i++) for (let c = 0; c < 3; c++) {
    const v = picture[i * 4 + c] / LIGHT_RANGE
    if (v > 1) clipped++
    const e = Math.min(v, 1)
    pixels[i * 3 + c] = Math.round(255 * (e < 0.0031308 ? 12.92 * e : 1.055 * e ** (1 / 2.4) - 0.055))
  }
  mkdirSync(new URL('build/', ROOT), { recursive: true })
  const raw = fileURLToPath(new URL('build/light.png', ROOT)), out = fileURLToPath(new URL('sim/light.webp', ROOT))
  writeFileSync(raw, png(light.size, light.size, pixels))
  const { status, error } = spawnSync('magick', [raw, '-quality', '94', '-define', 'webp:method=6', out], { stdio: 'inherit' })
  if (status) throw error ?? new Error('ImageMagick could not write the picture')
  writeFileSync(new URL('sim/light.json', ROOT), JSON.stringify({ room: fingerprint(attic) }) + '\n')
  console.log(`${samples} rays per texel in ${((performance.now() - started) / 1000).toFixed(0)} s, ${clipped} values too bright for the picture`)
}

if (!isMainThread && workerData?.next) work(workerData)
else if (process.argv[1] === fileURLToPath(import.meta.url)) await bake(Number(process.argv[2] ?? 200))
