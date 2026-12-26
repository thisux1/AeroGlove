// Where the things of the city stand: along the pavements, at the corners and on the roofs.
// Each is { name, at: [x, y, z], turn, size }, in metres of the city; none of it stops the drone.
import { blocks, BRIDGES, PARK, randomFrom, RIVER, ROADS, SQUARE, WATER } from './plan.js'

const KERB_TO_TREE = 1.3
const CORNER = 9 // nothing tall this close to a crossing, where people turn
const SPECIES = ['tree_a', 'jacaranda', 'tree_b', 'ipe', 'tree_c', 'tree_a2', 'ipe_pink']

/** The pavements of a block, one per side: where it runs, along which way and which way the road is. */
function pavements({ x, y }) {
  const road = (along, at) => ROADS.filter(r => r.along === along).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0]
  return [
    { along: 0, range: x, wall: y[0], out: -1, road: road('x', y[0]) },
    { along: 0, range: x, wall: y[1], out: 1, road: road('x', y[1]) },
    { along: 1, range: y, wall: x[0], out: -1, road: road('y', x[0]) },
    { along: 1, range: y, wall: x[1], out: 1, road: road('y', x[1]) },
  ]
}

/** Everything on the pavements. `species` go by street, as they do in a planted city. */
export function dressStreets() {
  const rnd = randomFrom(77), things = []
  const pick = list => list[Math.floor(rnd() * list.length)]
  for (const plot of blocks()) {
    for (const side of pavements(plot)) {
      const { along, range, out, road } = side
      const kerb = road.at - out * road.road / 2, inward = -out
      const put = (name, down, fromKerb, turn = 0, size = 1) => {
        const at = along ? [kerb + inward * fromKerb, down] : [down, kerb + inward * fromKerb]
        things.push({ name, at: [...at, 0], turn, size })
      }
      const toRoad = (along ? 0 : 90) + (out > 0 ? 0 : 180), toWall = toRoad + 180, parallel = along ? 90 : 0
      const open = plot.use !== 'built', avenue = Boolean(road.median)
      const lane = Math.abs(Math.round(road.at / 36)) + (along ? 3 : 0)
      const kind = avenue ? 'palm' : SPECIES[lane % SPECIES.length]
      const from = range[0] + CORNER - 4, to = range[1] - CORNER + 4, step = avenue ? 13 : 11.5
      const count = Math.max(1, Math.floor((to - from) / step)), pitch = (to - from) / count
      for (let i = 0; i <= count; i++) {
        const down = from + i * pitch
        if (i % 2 === (avenue ? 1 : 0) || i === count) put('lamp', down - 1.6, 0.6, toRoad)
        if (!(plot.use === 'square' && Math.abs(down) < 14) && rnd() < 0.86) {
          put(kind, down + 1 + rnd(-0.8, 0.8), KERB_TO_TREE, rnd(0, 360), rnd(0.8, 1.08) * (avenue ? 0.92 : 0.86))
        }
        if (i === count) break
        // Between two trees there is room for one thing, near the kerb.
        const middle = down + pitch / 2 + 1, dice = rnd()
        if (dice < 0.16) put('bench', middle, 1.2, toWall)
        else if (dice < 0.27) put('bin', middle, 0.7, 0)
        else if (dice < 0.33) put('hydrant', middle, 0.6, toRoad)
        else if (dice < 0.38) put('phone', middle, 1.1, toWall)
        else if (dice < 0.48 && !open) put('cafe', middle, avenue ? 3.2 : 2.7, rnd(0, 360))
        else if (dice < 0.52) put('cart', middle, 1.5, parallel)
      }
      if (avenue) put('bus_stop', (from + to) / 2 + 3, 1.4, toRoad)
      if (rnd() < 0.3) put('newsstand', range[0] + 7 + (range[1] - range[0] - 14) * pick([0, 1]), 1.9, parallel + pick([0, 180]))
    }
  }
  // Low plants on the island of the avenue, so that they never hide the hoops.
  const avenue = ROADS.find(road => road.median), across = ROADS.filter(road => road.along === 'y').map(road => road.at).sort((a, b) => a - b)
  for (let i = 1; i < across.length; i++) {
    for (let x = across[i - 1] + 15; x < across[i] - 14; x += 3.4) {
      if (x > SQUARE.x[0] - 10 && x < SQUARE.x[1] + 10) continue
      const name = rnd() < 0.45 ? 'flowers' : 'bush'
      things.push({ name, at: [x, avenue.at + rnd(-0.5, 0.5), 0], turn: rnd(-12, 12), size: rnd(0.8, 1.15) })
    }
  }
  const within = ({ x, y }, [px, py], rim) => px > x[0] + rim && px < x[1] - rim && py > y[0] + rim && py < y[1] - rim
  return things.filter(({ at }) => !within(PARK, at, 0) && !within(SQUARE, at, 0))
}

/** Trees along both banks of the river, denser past the last streets, and benches on the walk. */
export function dressRiverside() {
  const rnd = randomFrom(59), things = []
  const clear = x => BRIDGES.every(at => Math.abs(x - at) > 13)
  const put = (name, x, y, turn, size = 1) => clear(x) && things.push({ name, at: [x, y, 0], turn, size })
  const row = ['tree_a', 'tree_b', 'tree_a2', 'jacaranda', 'tree_a', 'ipe', 'tree_b']
  const plant = (x, y, i) => put(row[i % row.length], x, y, rnd(0, 360), rnd(0.8, 1.1))
  let i = 0
  for (let x = -180; x < 262; x += rnd(11, 16)) {
    plant(x, RIVER.y[0] - rnd(9.5, 12), i++)
    if (i % 2) put('bench', x + 6, RIVER.y[0] - 4.6, 90)
    else put('lamp_square', x + 6, RIVER.y[0] - 3.4, 0)
  }
  for (let x = -300; x < 400; x += rnd(9, 15)) plant(x, RIVER.y[1] + rnd(10, 14), i++)
  for (let n = 0; n < 40; n++) plant(n % 2 ? rnd(-340, -195) : rnd(272, 420), n % 4 < 2 ? rnd(178, 188) : rnd(270, 276), i++)
  return things
}

/** On the water, away from the line of the hoops. */
export const BOATS = [
  { name: 'barge', at: [112, 246, WATER], turn: 2 }, { name: 'barge', at: [-86, 240, WATER], turn: 181 },
  { name: 'sailboat', at: [-34, 243, WATER], turn: 24 }, { name: 'sailboat', at: [144, 240, WATER], turn: 200 }, { name: 'sailboat', at: [236, 228, WATER], turn: 160 },
  { name: 'rowboat', at: [84, 199, WATER], turn: 8 }, { name: 'rowboat', at: [115.5, 198.4, WATER], turn: 94 }, { name: 'rowboat', at: [-60, 199, WATER], turn: 176 },
]

/** Building sites beyond the bounds, in the yards of two blocks. */
export const CRANES = [
  { name: 'crane', at: [216, -114, 0], turn: 150 },
  { name: 'crane', at: [216, 114, 0], turn: 205 },
]

const ON_ROOFS = [
  // name, how much room it takes along x and y, how often
  ['ac', 2.6, 2, 5], ['ac_row', 2, 5, 3], ['tank', 2.4, 2.4, 4], ['vent', 2.4, 2, 3], ['dish', 2.4, 2.4, 1.4],
  ['solar', 2.6, 5, 3], ['skylight', 6, 2.6, 1.6], ['tank_tower', 4.4, 4.4, 1],
]

export function dressRoofs(buildings) {
  const rnd = randomFrom(31), things = []
  const flat = buildings.filter(({ roof }) => roof === 'flat')
  const tallest = flat.reduce((a, b) => a.tiers.at(-1).to > b.tiers.at(-1).to ? a : b)
  const total = ON_ROOFS.reduce((sum, [, , , often]) => sum + often, 0)
  const draw = () => {
    let dice = rnd() * total
    return ON_ROOFS.find(([, , , often]) => (dice -= often) < 0) ?? ON_ROOFS[0]
  }
  for (const building of flat) {
    const { at, size, tiers, kind } = building, { inset, to: z } = tiers.at(-1)
    const [hx, hy] = size.map(side => side / 2 - inset - 1.4)
    const put = (name, x, y, turn = 0, scale = 1) => things.push({ name, at: [at[0] + x, at[1] + y, z], turn, size: scale, roof: building })
    if (building === tallest) {
      put('helipad', 0, 0, 0, Math.min(1, Math.min(hx, hy) / 7.2))
      continue
    }
    const taken = []
    const place = ([name, wide, deep], tries = 7) => {
      for (let i = 0; i < tries; i++) {
        const turned = rnd() < 0.5, [w, d] = turned ? [deep, wide] : [wide, deep]
        if (w / 2 > hx || d / 2 > hy) continue
        const x = rnd(-hx + w / 2, hx - w / 2), y = rnd(-hy + d / 2, hy - d / 2)
        if (taken.some(([a, b, c, e]) => Math.abs(a - x) < (c + w) / 2 + 0.4 && Math.abs(b - y) < (e + d) / 2 + 0.4)) continue
        taken.push([x, y, w, d])
        put(name, x, y, (turned ? 90 : 0) + 180 * Math.floor(rnd(0, 2)))
        return
      }
    }
    place([building.seed % 5 < 2 ? 'stairhouse_tank' : 'stairhouse', 3.8, 3], 12)
    if (kind === 'tower' ? rnd() < 0.6 : rnd() < 0.12) place(['antenna', 2, 2])
    const amount = Math.min(9, Math.round(4 * hx * hy / 38))
    for (let i = 0; i < amount; i++) place(draw())
  }
  return things
}

const IN_GARDENS = {
  trees: ['tree_a', 'tree_b', 'tree_a2', 'tree_c'], palms: ['palm'], ipes: ['ipe', 'ipe_pink'], jacarandas: ['jacaranda'], benches: ['bench'],
  lamps: ['lamp_square'], bushes: ['bush'], flowers: ['flowers'], bins: ['bin'], carts: ['cart'], cafes: ['cafe'],
}

/** `places` are the PLACES of gardens.js: lists by kind. */
export function dressGardens(places) {
  return Object.entries(places).flatMap(([kind, list]) => list.map((place, i) => ({ name: IN_GARDENS[kind][i % IN_GARDENS[kind].length], ...place })))
}
