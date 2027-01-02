// The plan of the city, as plain data: what is drawn is also what the drone sees and hits.
//
// The city is a scale model. The drone flies at 2 m/s, so a real street would take minutes; at
// 1:8 the same drone, with the same physics, crosses town. Everything here is written in metres
// of the real city, x ahead at take-off and y to the left, and leaves in metres of the model.

export const SCALE = 1 / 8
export const FLOOR = 3.4 // from one storey to the next
export const WATER = -2.4

/** Where the drone may go. The city goes on behind. */
export const BOUNDS = { x: [-112, 184], y: [-152, 240], top: 104 }
export const RIVER = { y: [194, 256], from: -520, to: 620 }

// Streets, by the middle of the road: `along` x or y. The kerbs are at half the road, the
// buildings start at half the width.
export const AVENUE = { width: 32, road: 22, median: 4 }
export const STREET = { width: 20, road: 12, median: 0 }
export const ROADS = [
  { along: 'x', at: 0, ...AVENUE },
  ...[-222, -150, -78, 78, 150].map(at => ({ along: 'x', at, ...STREET })),
  ...[-180, -108, -36, 36, 108, 180, 252].map(at => ({ along: 'y', at, ...STREET })),
]
export const BRIDGES = [36, 180] // the streets that go on over the river
export const DECK = { top: 7, thick: 1.2, width: 16, from: 160 } // it climbs from there to the water

/** The square where the drone takes off closes the avenue; the park takes two blocks. */
export const SQUARE = { x: [-26, 26], y: [-68, 68] }
export const PARK = { x: [-26, 98], y: [-140, -88] }
export const FOUNTAIN = [0, 34], OBELISK = [0, -34], BANDSTAND = [12, -115]

const around = ([x, y], half, from, to) => [x - half, x + half, y - half, y + half, from, to]
/** What is solid in the square and in the park, as gardens.js draws it. */
const MONUMENTS = [
  around(FOUNTAIN, 1.8, 0, 2.7), around(OBELISK, 1.5, 0, 3), around(OBELISK, 0.8, 3, 11.5),
  [-11.5, 11.5, 46.5, 52.5, 4.3, 4.95], [-10.8, 10.8, -57, -51.5, 3, 3.45], // colonnade and pergola
  around(BANDSTAND, 4.5, 0, 1.1), around(BANDSTAND, 4.5, 4.2, 7.8),
]

export function randomFrom(seed) {
  let s = seed
  return (low = 0, high = 1) => {
    s = (s * 16807) % 2147483647
    return low + (high - low) * s / 2147483647
  }
}

// Wall colours by kind of building, all from the palette of the page.
const WALLS = {
  brick: ['#8c5a46', '#9a6a50', '#7a4c3e', '#a57c5f'],
  plaster: ['#d9cdb6', '#c9b596', '#bfc3b0', '#d4b797', '#e0d6c4', '#a9b19c'],
  stone: ['#bcb29f', '#a8a294', '#cfc5b0', '#958f84'],
  glass: ['#4d5a58', '#5c6a66', '#6b6455', '#45524f'],
}

/** One building: `at` the middle of the plot, `size` along x and y, `tiers` from the ground up. */
function building(rnd, kind, at, size, height, facing) {
  const pick = list => list[Math.floor(rnd() * list.length)]
  const wall = kind === 'house' ? 'plaster' : kind === 'tower' ? pick(['glass', 'glass', 'stone', 'stone', 'brick']) : pick(['brick', 'brick', 'plaster', 'plaster', 'stone'])
  const floors = Math.max(2, Math.round(height / FLOOR))
  const tiers = []
  if (kind === 'tower' && floors > 11) {
    // Every few storeys a tower steps back.
    const steps = floors > 20 ? 3 : 2
    let from = 0, inset = 0
    for (let i = 0; i < steps; i++) {
      const to = i === steps - 1 ? floors : Math.round(floors * [0.3, 0.72][i] * (steps === 2 ? 1.5 : 1) * rnd(0.9, 1.1))
      tiers.push({ inset, from: from * FLOOR, to: to * FLOOR })
      from = to
      inset += rnd(1.6, 3.2)
    }
  } else {
    tiers.push({ inset: 0, from: 0, to: floors * FLOOR })
  }
  return {
    kind, wall, color: pick(WALLS[wall]), at, size, tiers, facing, floors,
    roof: kind === 'house' ? 'pitched' : 'flat',
    seed: Math.floor(rnd() * 1e6),
  }
}

/** How tall a plot may grow: the business end is ahead on the avenue, houses are behind. */
function skyline(x, y) {
  const downtown = Math.exp(-(((x - 120) / 70) ** 2) - ((y + 4) / 88) ** 2)
  return { downtown, height: 14 + 78 * downtown }
}

/** Cuts a block into plots around its edge, each with a front on a street. */
function block(rnd, [x0, x1], [y0, y1], list) {
  const { downtown } = skyline((x0 + x1) / 2, (y0 + y1) / 2)
  const houses = x1 < -40 && Math.abs(y0 + y1) / 2 > 90
  const depth = downtown > 0.45 ? 24 : houses ? 13 : 16
  const lay = (from, to, make) => {
    const least = downtown > 0.45 ? 20 : houses ? 9 : 13, most = downtown > 0.45 ? 28 : houses ? 13 : 21
    let at = from
    while (at < to - 1) {
      let end = at + rnd(least, most)
      if (to - end < least) end = to
      make((at + end) / 2, end - at)
      at = end
    }
  }
  const add = (at, size, facing) => {
    const near = skyline(at[0], at[1])
    const kind = houses ? 'house' : near.downtown > 0.38 ? 'tower' : 'block'
    const gap = houses ? 2.4 : 0
    const height = kind === 'house' ? rnd(6, 9) : near.height * rnd(0.72, 1.28)
    list.push(building(rnd, kind, at, [size[0] - (facing[0] ? 0 : gap), size[1] - (facing[0] ? gap : 0)], height, facing))
  }
  // Two rows facing the streets along x, and what is left between them on the other two sides.
  lay(x0, x1, (x, wide) => add([x, y0 + depth / 2], [wide, depth], [0, -1]))
  lay(x0, x1, (x, wide) => add([x, y1 - depth / 2], [wide, depth], [0, 1]))
  const inner = [y0 + depth, y1 - depth]
  if (inner[1] - inner[0] > 12) {
    add([x0 + depth / 2, (inner[0] + inner[1]) / 2], [depth, inner[1] - inner[0]], [-1, 0])
    add([x1 - depth / 2, (inner[0] + inner[1]) / 2], [depth, inner[1] - inner[0]], [1, 0])
  }
}

/** The free land between the streets, on both sides of the bounds. */
export function blocks() {
  const gaps = along => {
    const roads = ROADS.filter(road => road.along === along).sort((a, b) => a.at - b.at)
    return roads.slice(1).map((road, i) => [roads[i].at + roads[i].width / 2, road.at - road.width / 2])
  }
  const overlaps = (a, b) => a[0] < b[1] && a[1] > b[0]
  return gaps('y').flatMap(x => gaps('x').map(y => ({
    x, y,
    use: overlaps(x, SQUARE.x) && overlaps(y, SQUARE.y) ? 'square' : overlaps(x, PARK.x) && overlaps(y, PARK.y) ? 'park' : 'built',
  })))
}

export function layCity() {
  const rnd = randomFrom(20)
  const buildings = []
  for (const { x, y, use } of blocks()) if (use === 'built') block(rnd, x, y, buildings)
  return { buildings, solids: solids(buildings) }
}

/** What stops the drone, as boxes [x0, x1, y0, y1, z0, z1] in metres of the model. */
function solids(buildings) {
  const boxes = [...MONUMENTS]
  for (const { at, size, tiers, roof } of buildings) {
    for (const { inset, from, to } of tiers) {
      const [dx, dy] = size.map(side => side / 2 - inset)
      boxes.push([at[0] - dx, at[0] + dx, at[1] - dy, at[1] + dy, from, to + (roof === 'pitched' ? 1.6 : 0)])
    }
  }
  const { top, thick, width, from } = DECK, [near, far] = RIVER.y, STEPS = 7
  for (const x of BRIDGES) {
    const side = [x - width / 2, x + width / 2]
    boxes.push([...side, near, far, top - thick, top])
    // The feet of the bridge stand in the water at both banks.
    for (const y of [[near, near + 2.2], [far - 2.2, far]]) boxes.push([...side, ...y, WATER, top - thick])
    for (let i = 0; i < STEPS; i++) {
      const step = (near - from) / STEPS
      boxes.push([...side, from + i * step, from + (i + 1) * step, 0, top * (i + 0.5) / STEPS])
    }
  }
  return boxes.map(box => box.map(v => v * SCALE))
}

/** The city for place() of browser.py, in metres of the model. */
export function flightPlan(boxes = layCity().solids) {
  const model = range => range.map(v => v * SCALE)
  return { solids: boxes, bounds: [model(BOUNDS.x), model(BOUNDS.y)], ceiling: BOUNDS.top * SCALE, river: model(RIVER.y), water: WATER * SCALE, climb: 100 }
}

/** The same questions room.py answers for the drone, for the camera and the shadow. */
export class Volumes {
  constructor(boxes, cell = 2) {
    this.cell = cell
    this.grid = new Map()
    for (const box of boxes) {
      for (let i = Math.floor(box[0] / cell); i <= Math.floor(box[1] / cell); i++) {
        for (let j = Math.floor(box[2] / cell); j <= Math.floor(box[3] / cell); j++) {
          const key = i * 4096 + j
          if (!this.grid.has(key)) this.grid.set(key, [])
          this.grid.get(key).push(box)
        }
      }
    }
  }

  _at(x, y) {
    return this.grid.get(Math.floor(x / this.cell) * 4096 + Math.floor(y / this.cell)) ?? []
  }

  /** Height of whatever is right below a point. */
  floor([x, y, z]) {
    const [near, far] = RIVER.y
    let top = y > near * SCALE && y < far * SCALE ? WATER * SCALE : 0
    for (const [x0, x1, y0, y1, , z1] of this._at(x, y)) if (x > x0 && x < x1 && y > y0 && y < y1 && z1 <= z + 0.05 && z1 > top) top = z1
    return top
  }

  /** Which share of the way from a to b is free. */
  free(a, b) {
    let share = 1
    const seen = new Set(), steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / this.cell * 2)
    for (let k = 0; k <= steps; k++) {
      const s = k / Math.max(1, steps)
      for (const box of this._at(a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]))) {
        if (seen.has(box)) continue
        seen.add(box)
        let from = 0, to = 1
        for (let i = 0; i < 3 && from <= to; i++) {
          const way = b[i] - a[i], low = box[2 * i] - 0.06 - a[i], high = box[2 * i + 1] + 0.06 - a[i]
          if (Math.abs(way) < 1e-9) {
            if (low > 0 || high < 0) to = -1
            continue
          }
          const s = [low / way, high / way].sort((p, q) => p - q)
          from = Math.max(from, s[0])
          to = Math.min(to, s[1])
        }
        if (from <= to && from > 0) share = Math.min(share, from)
      }
    }
    return share
  }
}
