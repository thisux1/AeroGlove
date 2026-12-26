// The buildings of the plan, and what gives each one a face: parapets, balconies, shopfronts,
// tiled roofs. All of it goes into one Walls. Metres of the city, x ahead and y to the left.
import { GROUND_FLOOR, KIND, SHOP_RISE, Walls } from './facade.js'
import { blocks, FLOOR, randomFrom } from './plan.js'

const COLORS = {
  brick: ['#875b4a', '#826152', '#8f6650', '#7a5349', '#936f5d', '#856356'],
  plaster: ['#d9cdb6', '#c9b596', '#b7bba6', '#d4b797', '#e0d8c8', '#a6c4a4', '#c4a088', '#b0a899'],
  stone: ['#bcb29f', '#a8a294', '#cfc5b0', '#99928a', '#c4b59a'],
  glass: ['#41604a', '#35453c', '#6b6455', '#4a5a60', '#8f8a7c', '#2f3a36', '#59503f'],
}
const TRIM = ['#ece6d8', '#d9cdb6', '#b0a899', '#c9b596']
const AWNINGS = [['#8c5a46', KIND.plain], ['#41604a', KIND.plain], ['#a5583c', KIND.stripes], ['#41604a', KIND.stripes], ['#9c4434', KIND.stripes]]
const SIGNS = ['#ece6d8', '#2c2925', '#41604a', '#9c4434', '#e0b030', '#4c7a94', '#c9b596']
const TILES = ['#9d5f46', '#925843', '#a56950', '#8c5a46']
const METAL = '#6f716c', DARK = '#2c2925', ROOF = '#8b8375'

const flat = [[0, 0], [0, 0], [0, 0], [0, 0]]

/** A point of the city in the axes of the scene. */
const at3 = (x, y, z) => [-y, z, -x]

/** A level rectangle, seen from above or from below. */
function level(walls, x0, x1, y0, y1, z, color, kind, seed = 0, down = false) {
  const ring = [at3(x0, y1, z), at3(x0, y0, z), at3(x1, y0, z), at3(x1, y1, z)]
  const map = [[x0, y1], [x0, y0], [x1, y0], [x1, y1]]
  if (down) ring.reverse(), map.reverse()
  walls.face(ring, map, color, kind, seed)
}

/**
 * One side of a box, with `u` along it (left to right seen from outside), `z` up and `out`
 * away from the wall.
 */
function side([x0, x1, y0, y1], [nx, ny]) {
  const ox = nx > 0 || ny > 0 ? x1 : x0, oy = ny > 0 || nx < 0 ? y1 : y0
  const tx = -ny, ty = nx
  const wide = nx ? y1 - y0 : x1 - x0
  const point = (u, z, out = 0) => at3(ox + tx * u + nx * out, oy + ty * u + ny * out, z)
  return { nx, ny, wide, point, line: nx ? ox : oy }
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/** Upright rectangle in front of a side. */
function panel(walls, f, u0, u1, z0, z1, out, color, kind = KIND.plain, seed = 0) {
  walls.face([f.point(u0, z0, out), f.point(u1, z0, out), f.point(u1, z1, out), f.point(u0, z1, out)],
    [[u0, z0], [u1, z0], [u1, z1], [u0, z1]], color, kind, seed)
}

/** A sheet between two levels and two distances from the wall: slab tops, soffits, awnings. */
function sheet(walls, f, u0, u1, z0, out0, z1, out1, color, kind = KIND.plain, seed = 0) {
  walls.face([f.point(u0, z0, out0), f.point(u1, z0, out0), f.point(u1, z1, out1), f.point(u0, z1, out1)],
    [[u0, 0], [u1, 0], [u1, Math.abs(out1 - out0)], [u0, Math.abs(out1 - out0)]], color, kind, seed)
}

/** The flank of something standing out, at `u`, looking left or right. */
function flank(walls, f, u, z0, z1, out0, out1, right, color, kind = KIND.plain, seed = 0) {
  const [a, b] = right ? [out1, out0] : [out0, out1]
  walls.face([f.point(u, z0, a), f.point(u, z0, b), f.point(u, z1, b), f.point(u, z1, a)],
    [[0, z0], [out1 - out0, z0], [out1 - out0, z1], [0, z1]], color, kind, seed)
}

/** A box stuck to a wall. `no` leaves out the faces nobody sees. */
function stuck(walls, f, u0, u1, z0, z1, out0, out1, color, no = '', kind = KIND.plain) {
  panel(walls, f, u0, u1, z0, z1, out1, color, kind)
  if (!no.includes('l')) flank(walls, f, u0, z0, z1, out0, out1, false, color, kind)
  if (!no.includes('r')) flank(walls, f, u1, z0, z1, out0, out1, true, color, kind)
  if (!no.includes('t')) sheet(walls, f, u0, u1, z1, out1, z1, out0, color, kind)
  if (!no.includes('b')) sheet(walls, f, u0, u1, z0, out0, z0, out1, color, kind)
}

/** A free box, `no` as above with the sides of the city: f ahead, k back, l left, r right. */
function crate(walls, [x0, x1, y0, y1], z0, z1, color, kind = KIND.plain, no = 'b') {
  const box = [x0, x1, y0, y1]
  SIDES.forEach((way, i) => {
    if (no.includes('fklr'[i])) return
    const f = side(box, way)
    panel(walls, f, 0, f.wide, z0, z1, 0, color, kind)
  })
  if (!no.includes('t')) level(walls, x0, x1, y0, y1, z1, color, KIND.plain)
  if (!no.includes('b')) level(walls, x0, x1, y0, y1, z0, color, KIND.plain, 0, true)
}

/** How the windows are laid on a wall: the same numbers go to the shader and to the details. */
function grid(wall, wide, from, to, tall) {
  const bays = Math.max(1, Math.round(wide / (wall === 'glass' ? 1.7 : wall === 'stone' ? 3.2 : 2.9)))
  const rise = tall ? SHOP_RISE : 0
  const storeys = Math.max(1, Math.round((to - from - rise) / FLOOR))
  return { bays, bay: wide / bays, storeys, rise, storey: (to - from - rise) / storeys, base: from, floor: i => from + rise + i * (to - from - rise) / storeys }
}

/** A stretch of wall with windows, from u0 to u1 of its side; `over` is the parapet above. */
function windows(walls, f, g, u0, u1, z0, z1, over, out, color, kind, seed, ground) {
  const low = z0 - g.base, high = z1 - g.base + over
  walls.face([f.point(u0, z0, out), f.point(u1, z0, out), f.point(u1, z1 + over, out), f.point(u0, z1 + over, out)],
    [[u0, low], [u1, low], [u1, high], [u0, high]], color, kind, seed, g.bay, g.storey, z1 - g.base, ground)
}

/** Parapet with a coping around a flat roof, and the roof inside it, at the height of the plan. */
function parapet(walls, box, z, height, color, seed) {
  const [x0, x1, y0, y1] = box, thick = 0.35, lip = 0.1
  level(walls, x0 + thick, x1 - thick, y0 + thick, y1 - thick, z, ROOF, KIND.roof, seed)
  for (const way of SIDES) {
    const f = side(box, way), W = f.wide, top = z + height
    walls.face([f.point(W - thick, z, -thick), f.point(thick, z, -thick), f.point(thick, top, -thick), f.point(W - thick, top, -thick)],
      [[0, z], [W, z], [W, top], [0, top]], '#8f8676', KIND.plain)
    walls.face([f.point(-lip, top, lip), f.point(W + lip, top, lip), f.point(W - thick, top, -thick), f.point(thick, top, -thick)],
      flat, color, KIND.plain)
    panel(walls, f, -lip, W + lip, top - 0.18, top, lip, color)
  }
}

/** Which side of which building faces a street, and how high its neighbour hides it. */
function survey(buildings) {
  const plots = blocks()
  const box = ({ at, size }) => [at[0] - size[0] / 2, at[0] + size[0] / 2, at[1] - size[1] / 2, at[1] + size[1] / 2]
  const boxes = buildings.map(box)
  return buildings.map((b, i) => {
    const own = boxes[i]
    const plot = plots.find(({ x, y }) => b.at[0] > x[0] && b.at[0] < x[1] && b.at[1] > y[0] && b.at[1] < y[1])
    return SIDES.map(([nx, ny]) => {
      const axis = nx ? 0 : 2, far = nx + ny > 0
      const edge = own[axis + (far ? 1 : 0)]
      const limit = plot ? (nx ? plot.x : plot.y)[far ? 1 : 0] : edge
      let hidden = 0
      boxes.forEach((other, j) => {
        if (j === i || Math.abs(other[axis + (far ? 0 : 1)] - edge) > 0.6) return
        const along = nx ? 2 : 0
        if (Math.min(own[along + 1], other[along + 1]) - Math.max(own[along], other[along]) > 1) {
          hidden = Math.max(hidden, buildings[j].tiers[0].to)
        }
      })
      // Houses keep a gap between them, so their sides are a little inside the plot.
      return { street: Math.abs(limit - edge) < 1.6 && hidden === 0, hidden }
    })
  })
}

/** Balconies over chosen bays, one per storey: slab, and a solid parapet or a thin railing. */
function balconies(walls, f, g, b0, b1, from, out, look) {
  const u0 = b0 * g.bay + 0.25, u1 = b1 * g.bay - 0.25, deep = out + look.deep
  for (let i = from; i < g.storeys; i++) {
    const z = g.floor(i)
    stuck(walls, f, u0, u1, z - 0.06, z + 0.14, out, deep, look.slab)
    if (look.solid) {
      stuck(walls, f, u0, u1, z + 0.14, z + 1.05, deep - 0.12, deep, look.rail, 'b')
    } else {
      walls.face([f.point(u0, z + 0.14, deep), f.point(u1, z + 0.14, deep), f.point(u1, z + 1.24, deep), f.point(u0, z + 1.24, deep)],
        [[u0, 0], [u1, 0], [u1, 1.1], [u0, 1.1]], look.back, KIND.rail)
      walls.face([f.point(u1, z + 0.14, deep - 0.02), f.point(u0, z + 0.14, deep - 0.02), f.point(u0, z + 1.24, deep - 0.02), f.point(u1, z + 1.24, deep - 0.02)],
        [[u1, 0], [u0, 0], [u0, 1.1], [u1, 1.1]], look.back, KIND.rail)
      for (const [u, right] of [[u0, false], [u1, true]]) flank(walls, f, u, z + 0.14, z + 1.24, out, deep, right, look.back, KIND.rail)
    }
  }
}

function shopfront(walls, f, g, rnd, pick, trim) {
  const step = f.wide > 17 ? 2 : 1
  const awning = pick(AWNINGS), sign = pick(SIGNS)
  const door = Math.floor(rnd() * g.bays)
  stuck(walls, f, -0.3, f.wide + 0.3, SHOP_RISE - 0.22, SHOP_RISE + 0.08, 0, 0.3, trim)
  for (let i = 0; i < g.bays; i += step) {
    const u0 = i * g.bay + 0.18, u1 = Math.min(g.bays, i + step) * g.bay - 0.18
    if (door >= i && door < i + step) {
      // The way in: a frame standing out, a dark door and a step.
      const mid = (door + 0.5) * g.bay, half = Math.min(1.1, g.bay * 0.4)
      panel(walls, f, mid - half, mid + half, 0, 3.15, 0.04, DARK)
      panel(walls, f, mid - 0.04, mid + 0.04, 0, 3.15, 0.06, METAL)
      for (const s of [-1, 1]) stuck(walls, f, mid + s * half - 0.14, mid + s * half + 0.14, 0, 3.3, 0, 0.22, trim, 'b')
      stuck(walls, f, mid - half - 0.3, mid + half + 0.3, 3.3, 3.6, 0, 0.65, trim)
      stuck(walls, f, mid - half - 0.2, mid + half + 0.2, 0, 0.14, 0, 0.55, '#b0a899', 'b')
      continue
    }
    stuck(walls, f, u0 + 0.1, u1 - 0.1, 3.4, 3.92, 0, 0.13, rnd() < 0.7 ? sign : pick(SIGNS))
    if (rnd() < 0.62) {
      const [color, kind] = awning
      sheet(walls, f, u0, u1, 2.75, 0.95, 3.32, 0.02, color, kind)
      sheet(walls, f, u0, u1, 3.32, 0.02, 2.75, 0.95, '#6b6455')
      panel(walls, f, u0, u1, 2.52, 2.75, 0.95, color, kind)
      for (const [u, right] of [[u0, false], [u1, true]]) {
        const ring = [f.point(u, 2.75, 0), f.point(u, 2.75, 0.95), f.point(u, 3.32, 0)]
        walls.face(right ? [ring[1], ring[0], ring[2]] : ring, flat, color, KIND.plain)
      }
    }
  }
}

/** A flat-roofed building: a block of flats or a tower. */
function highrise(walls, b, info, index) {
  const rnd = randomFrom(b.seed + 77)
  const pick = list => list[Math.floor(rnd() * list.length)]
  const { wall, tiers, at, size, kind } = b
  const color = COLORS[wall][(index * 3 + b.seed) % COLORS[wall].length]
  const trim = wall === 'glass' ? pick(['#b0a899', '#6f716c', '#41604a', '#c9b596']) : pick(TRIM)
  const tower = kind === 'tower', tallest = tower && b.floors > 20
  // What this one is like.
  const balcony = !tower && wall !== 'glass' && rnd() < 0.55
  const bands = wall === 'glass' ? rnd() < 0.25 : rnd() < (wall === 'brick' ? 0.3 : 0.45)
  const pilasters = (wall === 'brick' && rnd() < 0.75) || (wall === 'stone' && tower)
  const cornice = wall !== 'glass' && rnd() < 0.6
  const stepped = wall !== 'glass' && !pilasters && rnd() < 0.6 ? pick(['centre', 'corner']) : null
  const fins = wall === 'glass' && !bands ? (rnd() < 0.55 ? 'upright' : 'shades') : null
  const look = {
    solid: rnd() < 0.5, deep: 0.55 + 0.25 * rnd(), slab: trim,
    rail: rnd() < 0.5 ? color : pick(TRIM), back: pick(TRIM),
  }
  const rhythm = pick(['ends', 'middle', 'alternate'])

  tiers.forEach(({ inset, from, to }, t) => {
    const [dx, dy] = size.map(s => s / 2 - inset)
    const box = [at[0] - dx, at[0] + dx, at[1] - dy, at[1] + dy]
    const roof = tower ? 1.1 : 0.7 + 0.6 * rnd()
    SIDES.forEach((way, s) => {
      const f = side(box, way), { street, hidden } = info[s]
      const g = grid(wall, f.wide, from, to, t === 0)
      const seed = (b.seed % 911) + s * 17.3 + t * 5.1
      const ground = t ? 0 : GROUND_FLOOR.tall + (street ? GROUND_FLOOR.shops : 0)
      windows(walls, f, g, 0, f.wide, from, to, roof, 0, color, KIND[wall], seed, ground)
      if (hidden >= to) return
      // The first storey that clears the neighbour.
      let first = 0
      while (first < g.storeys && g.floor(first) < hidden) first++
      const open = first < g.storeys
      const front = street || t > 0

      if (t === 0 && street) shopfront(walls, f, g, rnd, pick, trim)

      // A part of the front that steps out, over whole bays.
      let out = null
      if (stepped && t === 0 && street && g.bays >= 4) {
        const many = stepped === 'centre' ? (g.bays % 2 ? 1 : 2) + (g.bays > 7 ? 2 : 0) : 2
        const start = stepped === 'centre' ? (g.bays - many) / 2 : (b.seed + s) % 2 ? 0 : g.bays - many
        out = { b0: Math.floor(start), b1: Math.floor(start) + many, deep: 0.45 }
        const u0 = out.b0 * g.bay, u1 = out.b1 * g.bay, low = g.floor(0)
        windows(walls, f, g, u0, u1, low, to, roof + 0.35, out.deep, color, KIND[wall], seed, ground)
        for (const [u, right] of [[u0, false], [u1, true]]) flank(walls, f, u, low, to + roof + 0.35, 0, out.deep, right, color)
        sheet(walls, f, u0, u1, low, 0, low, out.deep, trim)
        sheet(walls, f, u0, u1, to + roof + 0.35, out.deep, to + roof + 0.35, -0.35, trim)
        panel(walls, f, u0, u1, to + roof + 0.17, to + roof + 0.35, out.deep + 0.03, trim)
      }

      if (balcony && open && front && g.bays >= 2) {
        const spans = rhythm === 'ends' ? (g.bays > 3 ? [[0, 1], [g.bays - 1, g.bays]] : [[0, 1]])
          : rhythm === 'middle' ? [[Math.floor(g.bays / 2) - (g.bays > 3 ? 1 : 0), Math.floor(g.bays / 2) + 1]]
            : [...Array(g.bays).keys()].filter(i => i % 2 === 1).map(i => [i, i + 1])
        const low = Math.max(first, t === 0 ? 0 : 1)
        for (const [b0, b1] of spans) {
          const proud = out && b0 >= out.b0 && b1 <= out.b1 ? out.deep : 0
          if (out && !proud && b0 < out.b1 && b1 > out.b0) continue
          balconies(walls, f, g, b0, b1, low, proud, look)
        }
      }

      if (bands && open) {
        for (let i = Math.max(first, t === 0 ? 1 : 0); i < g.storeys; i++) {
          if (out) {
            const u0 = out.b0 * g.bay, u1 = out.b1 * g.bay
            stuck(walls, f, u0 - 0.1, u1 + 0.1, g.floor(i) - 0.16, g.floor(i) + 0.14, out.deep, out.deep + 0.14, trim)
          }
          stuck(walls, f, -0.14, f.wide + 0.14, g.floor(i) - 0.16, g.floor(i) + 0.14, 0, 0.14, trim)
        }
      }

      if (pilasters && open) {
        const every = wall === 'stone' || g.bays > 6 ? 2 : 1
        const low = t === 0 ? g.floor(first) : from
        for (let i = 0; i <= g.bays; i += every) {
          const u = Math.min(f.wide - 0.3, Math.max(0.3, i * g.bay))
          stuck(walls, f, u - 0.28, u + 0.28, low, to + (tower ? roof + 0.6 : 0.1), 0, 0.22, wall === 'brick' ? color : trim, tower ? 'b' : 'tb')
        }
      }

      if (fins === 'upright' && open) {
        const every = g.bays > 6 ? 2 : 1, low = t === 0 ? g.floor(first) : from
        for (let i = 0; i <= g.bays; i += every) {
          const u = Math.min(f.wide - 0.08, Math.max(0.08, i * g.bay))
          stuck(walls, f, u - 0.08, u + 0.08, low, to + roof, 0, 0.38, trim, 'tb')
        }
      } else if (fins === 'shades' && open) {
        for (let i = Math.max(first, 0); i < g.storeys; i++) {
          const z = g.floor(i) + g.storey - 0.55
          stuck(walls, f, -0.55, f.wide + 0.55, z, z + 0.1, 0, 0.55, trim)
        }
      }

      if (cornice && t === tiers.length - 1) {
        stuck(walls, f, -0.38, f.wide + 0.38, to - 0.15, to + 0.2, 0, 0.38, trim)
        stuck(walls, f, -0.16, f.wide + 0.16, to - 0.42, to - 0.15, 0, 0.16, trim, 't')
      }
    })
    parapet(walls, box, to, roof, wall === 'glass' ? METAL : trim, b.seed % 997)

    // A terrace where the tower steps back.
    if (t < tiers.length - 1) {
      const gap = tiers[t + 1].inset - inset
      for (const way of SIDES) {
        const f = side(box, way)
        for (let u = 2; u < f.wide - 3; u += 4.5) {
          if (rnd() < 0.55) stuck(walls, f, u, u + 1.6, to, to + 0.55, -0.95, -0.4, '#8c5a46', 'b')
          else continue
          stuck(walls, f, u + 0.15, u + 1.45, to + 0.55, to + 1.25 + rnd() * 0.5, -Math.min(gap - 0.1, 0.9), -0.45, pick(['#41604a', '#4d7157']), 'b')
        }
      }
    }
  })

  if (tallest) crown(walls, b, trim)
}

/** A light frame on the tallest towers, kept to the edge so that the roof stays free. */
function crown(walls, { at, size, tiers }, color) {
  const { inset, to } = tiers.at(-1)
  const [dx, dy] = size.map(s => s / 2 - inset - 0.5)
  const box = [at[0] - dx, at[0] + dx, at[1] - dy, at[1] + dy]
  for (const way of SIDES) {
    const f = side(box, way)
    for (let u = 0; u <= f.wide; u += f.wide / 6) {
      stuck(walls, f, u - 0.15, u + 0.15, to, to + 3.4, -0.35, 0, color, 'b')
    }
    stuck(walls, f, 0, f.wide, to + 3.4, to + 3.75, -0.35, 0.15, color)
    panel(walls, f, 0.2, f.wide - 0.2, to + 3.47, to + 3.68, 0.17, '#ffd09a', KIND.lamp)
  }
}

/** A house: plaster walls, a tiled roof with eaves, a door and shutters. */
function house(walls, b, info, index) {
  const rnd = randomFrom(b.seed + 31)
  const pick = list => list[Math.floor(rnd() * list.length)]
  const { at, size, tiers, facing, seed } = b
  const [dx, dy] = size.map(s => s / 2)
  const box = [at[0] - dx, at[0] + dx, at[1] - dy, at[1] + dy]
  const to = tiers[0].to
  const color = COLORS.plaster[(index * 5 + seed) % COLORS.plaster.length]
  const tile = pick(TILES)
  const shutter = rnd() < 0.65 ? pick(['#41604a', '#4c7a94', '#8c5a46', '#8f7252', '#ece6d8']) : null

  SIDES.forEach((way, s) => {
    const f = side(box, way), { hidden } = info[s]
    const g = grid('plaster', f.wide, 0, to, false)
    windows(walls, f, g, 0, f.wide, 0, to, 0, 0, color, KIND.plaster, (seed % 911) + s * 17.3, 0)
    if (hidden >= to) return
    stuck(walls, f, 0, f.wide, 0, 0.5, 0, 0.06, '#8f8676', 'lrb')
    const front = way[0] === facing[0] && way[1] === facing[1]
    const door = front ? Math.floor(rnd() * g.bays) : -1
    if (shutter && (front || rnd() < 0.4)) {
      const tall = g.storey / FLOOR
      for (let i = 0; i < g.storeys; i++) {
        for (let j = 0; j < g.bays; j++) {
          if (i === 0 && j === door) continue
          const z0 = g.floor(i) + 0.95 * tall, z1 = g.floor(i) + 2.55 * tall
          for (const u of [j * g.bay + g.bay * 0.27 - 0.42, j * g.bay + g.bay * 0.73 + 0.02]) panel(walls, f, u, u + 0.4, z0, z1, 0.05, shutter)
        }
      }
    }
    if (front) {
      const mid = (door + 0.5) * g.bay, half = 0.75
      panel(walls, f, mid - half, mid + half, 0, 2.75, 0.07, '#ece6d8')
      panel(walls, f, mid - half + 0.18, mid + half - 0.18, 0.12, 2.5, 0.09, pick(['#8f7252', '#41604a', '#8c5a46', '#3d3933']))
      stuck(walls, f, mid - half - 0.2, mid + half + 0.2, 0, 0.12, 0, 0.6, '#b0a899', 'b')
      sheet(walls, f, mid - half - 0.3, mid + half + 0.3, 2.85, 0.85, 3.25, 0, tile, KIND.tile, seed % 97)
      sheet(walls, f, mid - half - 0.3, mid + half + 0.3, 3.25, 0, 2.85, 0.85, '#6b5844')
    }
  })
  tiledRoof(walls, box, to, color, tile, rnd() < 0.5, rnd)
}

/** Two or four slopes down to eaves that overhang, the ridge along the longer side. */
function tiledRoof(walls, [x0, x1, y0, y1], to, color, tile, hipped, rnd) {
  const long = x1 - x0 >= y1 - y0
  const out = 0.45, low = to - 0.12, high = to + 1.9 + rnd() * 0.6
  const [a0, a1, c0, c1] = long ? [x0, x1, y0, y1] : [y0, y1, x0, x1]
  const half = (c1 - c0) / 2 + out, mid = (c0 + c1) / 2
  const point = (a, c, z) => long ? at3(a, c, z) : at3(c, a, z)
  const hip = hipped ? Math.min(half, (a1 - a0) / 2 + out - 0.6) : 0
  const e0 = a0 - out, e1 = a1 + out, slope = Math.hypot(half, high - low)
  // Swapping the axes mirrors the plan, so the corners go round the other way.
  const put = (ring, map, c, kind) => {
    if (!long) ring.reverse(), map.reverse()
    walls.face(ring, map, c, kind, (x0 * 7 + y0) % 97)
  }
  for (const s of [-1, 1]) {
    const eave = mid + s * half
    const ring = [point(e0, eave, low), point(e1, eave, low), point(e1 - hip, mid, high), point(e0 + hip, mid, high)]
    const map = [[e0, 0], [e1, 0], [e1 - hip, slope], [e0 + hip, slope]]
    if (s > 0) ring.splice(0, 4, ring[1], ring[0], ring[3], ring[2]), map.splice(0, 4, map[1], map[0], map[3], map[2])
    put(ring, map, tile, KIND.tile)
    const end = s < 0 ? e0 : e1, a = s < 0 ? a0 : a1
    if (hipped) {
      const tri = [point(end, mid - s * half, low), point(end, mid + s * half, low), point(end - s * hip, mid, high)]
      put(tri, [[-half, 0], [half, 0], [0, Math.hypot(hip, high - low)]], tile, KIND.tile)
    } else {
      const gable = [point(a, mid - s * (half - out), to), point(a, mid + s * (half - out), to), point(a, mid, high - 0.2)]
      put(gable, [[0, to], [half, to], [half / 2, high]], color, KIND.plain)
    }
  }
  const soffit = [point(e0, mid + half, low), point(e1, mid + half, low), point(e1, mid - half, low), point(e0, mid - half, low)]
  put(soffit, [[0, 0], [1, 0], [1, 1], [0, 1]], '#8f7252', KIND.plain)
  // The ridge tiles and a chimney.
  const bar = (p0, p1, q0, q1) => long ? [p0, p1, q0, q1] : [q0, q1, p0, p1]
  crate(walls, bar(e0 + hip, e1 - hip, mid - 0.14, mid + 0.14), high - 0.08, high + 0.1, tile)
  if (rnd() < 0.6) {
    const a = a0 + (a1 - a0) * (0.2 + 0.6 * rnd()), c = mid + (rnd() < 0.5 ? -1 : 1) * half * 0.4
    crate(walls, bar(a - 0.35, a + 0.35, c - 0.3, c + 0.3), to + 0.4, high + 0.45, color)
    crate(walls, bar(a - 0.45, a + 0.45, c - 0.4, c + 0.4), high + 0.45, high + 0.62, '#8c5a46', KIND.plain, '')
  }
}

export function layBuildings(buildings) {
  const walls = new Walls()
  const info = survey(buildings)
  buildings.forEach((b, i) => (b.kind === 'house' ? house : highrise)(walls, b, info[i], i))
  return walls
}

/** A stepped tower of warm stone closing the avenue, far beyond where the drone may go. */
export function landmark(walls = new Walls()) {
  const x = 300, stone = '#d4bf9c', trim = '#e0d3b8', shade = '#b0a089'
  const square = half => [x - half, x + half, -half, half]
  // half width, from, to
  const stages = [[17, 0, 15], [12.5, 15, 45], [10, 45, 68], [7.6, 68, 85], [5.6, 85, 97]]
  stages.forEach(([half, from, to], t) => {
    const box = square(half)
    SIDES.forEach((way, s) => {
      const f = side(box, way)
      const bays = Math.max(3, Math.round(f.wide / 2.5) | 1), storeys = Math.max(1, Math.round((to - from - (t ? 0 : SHOP_RISE)) / FLOOR))
      const rise = t ? 0 : SHOP_RISE, storey = (to - from - rise) / storeys
      const g = { bays, bay: f.wide / bays, storeys, rise, storey, base: from }
      windows(walls, f, g, 0, f.wide, from, to, 0.9, 0, stone, KIND.plaster, 311 + s * 13 + t, t ? 0 : GROUND_FLOOR.tall + GROUND_FLOOR.shops)
      // Piers run up past each setback; the middle ones rise highest.
      const centre = Math.floor(bays / 2)
      for (let i = 0; i <= bays; i++) {
        const middle = i === centre || i === centre + 1, corner = i === 0 || i === bays
        const u = Math.min(f.wide - 0.45, Math.max(0.45, i * g.bay))
        const wide = middle || corner ? 0.45 : 0.24, deep = middle ? 0.95 : corner ? 0.6 : 0.42
        const top = to + (middle ? 4.2 : corner ? 2.6 : 1.5)
        stuck(walls, f, u - wide, u + wide, t ? from : rise, top, 0, deep, middle || corner ? trim : stone, 'b')
        if (middle || corner) stuck(walls, f, u - wide * 0.55, u + wide * 0.55, top, top + 1.1, 0.05, deep * 0.7, trim, 'b')
      }
      stuck(walls, f, -0.3, f.wide + 0.3, to - 0.5, to, 0, 0.3, shade)
      if (!t) {
        stuck(walls, f, -0.7, f.wide + 0.7, rise - 0.3, rise + 0.3, 0, 0.7, trim)
        const mid = f.wide / 2
        panel(walls, f, mid - 2.4, mid + 2.4, 0, 6.6, 1.0, '#ffd09a', KIND.lamp)
        for (const s2 of [-1, 1]) stuck(walls, f, mid + s2 * 3.1 - 0.7, mid + s2 * 3.1 + 0.7, 0, 7.6, 0, 1.4, trim, 'b')
        stuck(walls, f, mid - 4, mid + 4, 6.6, 7.8, 0, 1.6, trim)
      }
    })
    parapet(walls, box, to, 0.9, trim, 5)
  })
  // The crown: a lit lantern behind tall fins, then steps up to the mast.
  crate(walls, square(3.4), 97, 108, '#ffd09a', KIND.lamp, 'bt')
  for (const way of SIDES) {
    const f = side(square(3.9), way)
    for (let i = 0; i <= 4; i++) {
      const u = i * f.wide / 4, high = i === 2 ? 111 : i % 2 ? 108.6 : 109.6
      stuck(walls, f, u - 0.3, u + 0.3, 97, high, -0.55, 0.25, trim, 'b')
    }
    stuck(walls, f, 0, f.wide, 106.6, 107.4, -0.5, 0.1, stone)
  }
  for (const [half, from, to, color, kind] of [
    [3.5, 108, 109.6, trim], [2.7, 109.6, 111.6, '#ffd09a', KIND.lamp], [2.9, 111.6, 112.4, trim],
    [1.8, 112.4, 114.6, stone], [1.0, 114.6, 116.6, trim], [0.35, 116.6, 123, METAL], [0.14, 123, 131, METAL],
  ]) crate(walls, square(half), from, to, color, kind ?? KIND.plain, 'b')
  crate(walls, square(0.3), 131, 131.6, '#ffd09a', KIND.lamp, '')
  return walls
}
