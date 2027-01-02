// The place: an attic late in the day, at the drone's real scale. Here is what is in it and
// where the light comes from; solids.js makes it one mesh, and tools/bake.mjs works out the
// light once, so that a phone only has to read it from a picture.
import * as THREE from 'three'
import { HOOPS, HOOP_RADIUS } from './course.js'
import { LightMap, Solids } from './solids.js'

const FLIGHT_AREA = 4 // half the width between the tapes, see ROOM in quad.py
// The walls and the roof are also in room.py, for the drone to see and to hit.
const HALF_WIDTH = 6
const KNEE_WALL = 1.6
const RIDGE = 6.6
const FAR = -7.2 // gable with the window, straight ahead at take-off
const BACK = 6
const LENGTH = BACK - FAR
const MIDDLE = (BACK + FAR) / 2
const SILL = 0.9, LINTEL = 3.3

const SLOPE = Math.atan2(RIDGE - KNEE_WALL, HALF_WIDTH)
const SLOPE_LENGTH = Math.hypot(RIDGE - KNEE_WALL, HALF_WIDTH)
const ROOF_ROWS = 26
const RAFTERS = { first: FAR + 0.5, every: 0.95, width: 0.085 }
const roofAt = x => RIDGE - Math.abs(x) * (RIDGE - KNEE_WALL) / HALF_WIDTH

/** Which share of the way from a to b is inside the room, in the axes of room.py. */
export function insideOf([x, y, z], b) {
  const pitch = (RIDGE - KNEE_WALL) / HALF_WIDTH, [dx, dy, dz] = [b[0] - x, b[1] - y, b[2] - z]
  let share = 1
  for (const [towards, left] of [[dx, -FAR - x], [-dx, BACK + x], [dy, HALF_WIDTH - y], [-dy, HALF_WIDTH + y], [-dz, z],
    [pitch * dy + dz, RIDGE - pitch * y - z], [dz - pitch * dy, RIDGE + pitch * y - z]]) {
    if (towards > 1e-9) share = Math.min(share, Math.max(0, left) / towards)
  }
  return share
}

export const WINDOW = { width: 2.8, height: LINTEL - SILL, center: new THREE.Vector3(0, (SILL + LINTEL) / 2, FAR) }
// Both on the right side of the roof, which the sun only grazes. Rows count from the ridge.
const SKYLIGHTS = [3, 8].map(rafter => ({
  rows: [11, 15],
  from: RAFTERS.first + rafter * RAFTERS.every + RAFTERS.width / 2,
  to: RAFTERS.first + (rafter + 1) * RAFTERS.every - RAFTERS.width / 2,
}))

/** Lights, in the units of three.js. Lamps in candelas, the sky as the radiance of the panes. */
export const SUN = { towards: new THREE.Vector3(-4, 6.2, -13.4).normalize(), color: new THREE.Color(0xffd3a0), intensity: 6.5 }
export const LAMPS = { at: [[-4.95, 1.75, 0.6], [4.9, 1.95, 3.4]], color: new THREE.Color(0xffb566), intensity: 9, radius: 0.03 }
export const SHADE_GLOW = 1.6
/** Stands for the many bounces that are not followed; crevices get less of it. */
export const AMBIENT = [0.42, 0.42, 0.41]
export const LIGHT_RANGE = 8 // light at full white in the light map
const SKY = { window: [6.4, 6.3, 5.9], skylight: [7, 8.2, 9.4] }

function randomFrom(seed) {
  let s = seed
  return (low = 0, high = 1) => {
    s = (s * 16807) % 2147483647
    return low + (high - low) * s / 2147483647
  }
}

/** Everything that never moves, with a place for each face in the light map. */
export function layAttic() {
  const rnd = randomFrom(42)
  const light = new LightMap(1024)
  const boards = new Solids(light, randomFrom(7)) // wood, with the grain along x
  const solid = new Solids(light, randomFrom(8)) // painted, cardboard, metal
  const shades = new Solids(light, randomFrom(9))
  const v = (...p) => new THREE.Vector3(...p)

  const inside = 0.02 // half the thickness of a board
  const up = v(HALF_WIDTH, RIDGE - KNEE_WALL, 0), upRight = v(-HALF_WIDTH, RIDGE - KNEE_WALL, 0)
  const surfaces = {
    floor: light.tile(v(-HALF_WIDTH, 0, FAR), v(0, 0, LENGTH), v(2 * HALF_WIDTH, 0, 0), 44),
    left: light.tile(v(-HALF_WIDTH + inside, 0, FAR), v(0, KNEE_WALL + 0.2, 0), v(0, 0, LENGTH), 24),
    right: light.tile(v(HALF_WIDTH - inside, 0, FAR), v(0, 0, LENGTH), v(0, KNEE_WALL + 0.2, 0), 24),
    roofLeft: light.tile(v(-HALF_WIDTH, KNEE_WALL + 0.12, FAR), up, v(0, 0, LENGTH), 18),
    roofRight: light.tile(v(HALF_WIDTH, KNEE_WALL + 0.12, FAR), v(0, 0, LENGTH), upRight, 18),
    far: light.tile(v(-HALF_WIDTH, 0, FAR + inside), v(2 * HALF_WIDTH, 0, 0), v(0, RIDGE + 0.2, 0), 24),
    back: light.tile(v(-HALF_WIDTH, 0, BACK - inside), v(0, RIDGE + 0.2, 0), v(2 * HALF_WIDTH, 0, 0), 24),
  }

  const tone = (hex, spread = 0.12) => new THREE.Color(hex).multiplyScalar(1 + rnd(-spread, spread))
  const alongZ = [0, Math.PI / 2, 0]
  const upright = [0, 0, Math.PI / 2]
  // Nobody sells a board as long as the attic.
  const lengths = (from, to, lay, short = 2, long = 3.6) => {
    let at = from - rnd(0, short)
    while (at < to) {
      const end = at + rnd(short, long)
      const a = Math.max(at, from), b = Math.min(end, to)
      if (b - a > 0.02) lay((a + b) / 2, b - a)
      at = end
    }
  }

  const plank = 0.19
  for (let x = -HALF_WIDTH + plank / 2; x < HALF_WIDTH; x += plank) {
    lengths(FAR, BACK, (z, length) =>
      boards.box([x, -0.02, z], [length, 0.04, plank], tone('#a88b69', 0.15), { turn: alongZ, on: surfaces.floor }), 1.8, 3.4)
  }

  const lime = '#b5afa3'
  for (const [side, wall, roof] of [[-1, surfaces.left, surfaces.roofLeft], [1, surfaces.right, surfaces.roofRight]]) {
    for (let y = 0.1; y < KNEE_WALL + 0.3; y += 0.2) {
      lengths(FAR, BACK, (z, length) =>
        boards.box([side * HALF_WIDTH, y, z], [length, 0.2, 0.04], tone(lime, 0.07), { turn: alongZ, on: wall }))
    }
    for (let i = 0; i < ROOF_ROWS; i++) {
      const s = (i + 0.5) / ROOF_ROWS
      const holes = side > 0 ? SKYLIGHTS.filter(({ rows }) => i >= rows[0] && i < rows[1]) : []
      const edges = [FAR, ...holes.flatMap(({ from, to }) => [from, to]), BACK]
      for (let k = 0; k < edges.length; k += 2) {
        lengths(edges[k], edges[k + 1], (z, length) =>
          boards.box([side * HALF_WIDTH * s, RIDGE - (RIDGE - KNEE_WALL) * s + 0.14, z], [length, 0.03, SLOPE_LENGTH / ROOF_ROWS],
            tone('#aaa294', 0.08), { turn: [side * SLOPE, Math.PI / 2, 0, 'YXZ'], on: roof }))
      }
    }
    for (let z = RAFTERS.first; z < BACK; z += RAFTERS.every) {
      boards.box([side * HALF_WIDTH / 2, (RIDGE + KNEE_WALL) / 2, z], [SLOPE_LENGTH, 0.2, RAFTERS.width], tone('#8f7252', 0.1),
        { turn: [0, 0, -side * SLOPE], density: 14, bare: '+y+x-x' })
    }
  }
  boards.box([0, RIDGE - 0.12, MIDDLE], [LENGTH, 0.3, 0.13], tone('#8f7252'), { turn: alongZ, density: 12, bare: '+y+x-x' })
  for (let z = FAR + 1.45; z < BACK; z += 1.9) boards.box([0, 4.5, z], [5.1, 0.17, 0.07], tone('#8f7252', 0.1), { density: 14, bare: '+x-x' })

  const board = 0.24
  for (let x = -HALF_WIDTH + board / 2; x < HALF_WIDTH; x += board) {
    const top = roofAt(x) + 0.25 // hidden behind the roof boards
    const wall = (from, to, z, on) => lengths(from, to, (y, length) =>
      boards.box([x, y, z], [length, board, 0.04], tone(lime, 0.07), { turn: upright, on }), 2.4, 4.2)
    wall(0, top, BACK, surfaces.back)
    if (Math.abs(x) < WINDOW.width / 2) {
      wall(0, SILL, FAR, surfaces.far)
      wall(LINTEL, top, FAR, surfaces.far)
    } else {
      wall(0, top, FAR, surfaces.far)
    }
  }
  // Skirting
  for (const side of [-1, 1]) solid.box([side * (HALF_WIDTH - 0.03), 0.06, MIDDLE], [LENGTH, 0.12, 0.025], '#cfc7b6', { turn: alongZ, density: 16 })
  for (const z of [FAR + 0.03, BACK - 0.03]) solid.box([0, 0.06, z], [2 * HALF_WIDTH - 0.06, 0.12, 0.025], '#cfc7b6', { density: 16 })

  laySheathing(solid)
  const panes = [layWindow(solid), ...SKYLIGHTS.map(skylight => laySkylight(solid, skylight))]
  furnish({ boards, solid, shades, tone, rnd })
  layCourse({ boards, solid })
  light.pack()
  return { light, surfaces, boards, solid, shades, panes }
}

/** Behind the boards, so that neither the sun nor the sky comes in through the joints. */
function laySheathing(solid) {
  const lay = (at, size, turn) => solid.box(at, size, '#1c1814', { turn, density: 0.01 })
  const w = WINDOW.width / 2, back = 0.045
  lay([0, -0.06, MIDDLE], [2 * HALF_WIDTH, 0.02, LENGTH])
  lay([0, RIDGE / 2, BACK + back], [2 * HALF_WIDTH + 0.2, RIDGE + 0.6, 0.02])
  for (const side of [-1, 1]) {
    lay([side * (HALF_WIDTH + back), KNEE_WALL / 2, MIDDLE], [0.02, KNEE_WALL + 0.7, LENGTH + 0.2])
    lay([side * (w + 0.02 + (HALF_WIDTH - w) / 2), RIDGE / 2, FAR - back], [HALF_WIDTH - w + 0.1, RIDGE + 0.6, 0.02])
  }
  lay([0, SILL / 2 - 0.05, FAR - back], [2 * w + 0.1, SILL, 0.02])
  lay([0, (LINTEL + RIDGE) / 2 + 0.05, FAR - back], [2 * w + 0.1, RIDGE - LINTEL, 0.02])
  // Along the slope from the ridge, and along the attic.
  const roof = (side, from, to, z0, z1) => {
    const s = (from + to) / 2, down = [side * HALF_WIDTH * s, RIDGE - (RIDGE - KNEE_WALL) * s + 0.185, (z0 + z1) / 2]
    lay(down, [SLOPE_LENGTH * (to - from), 0.02, z1 - z0], [0, 0, -side * SLOPE])
  }
  roof(-1, -0.01, 1.03, FAR - 0.1, BACK + 0.1)
  const [top, bottom] = SKYLIGHTS[0].rows.map(row => row / ROOF_ROWS)
  roof(1, -0.01, top, FAR - 0.1, BACK + 0.1)
  roof(1, bottom, 1.03, FAR - 0.1, BACK + 0.1)
  const edges = [FAR - 0.1, ...SKYLIGHTS.flatMap(({ from, to }) => [from, to]), BACK + 0.1]
  for (let k = 0; k < edges.length; k += 2) roof(1, top, bottom, edges[k], edges[k + 1])
}

function layWindow(solid) {
  const paint = '#ddd5c4'
  const { center, width, height } = WINDOW
  for (const x of [-1.5, -0.5, 0.5, 1.5]) {
    const jamb = Math.abs(x) > 1
    solid.box([x * width / 3, center.y, FAR + (jamb ? 0.03 : 0)], [jamb ? 0.1 : 0.045, height, jamb ? 0.13 : 0.05], paint)
  }
  for (const y of [SILL, center.y, LINTEL]) {
    const rail = y !== center.y
    solid.box([0, y, FAR + (rail ? 0.03 : 0)], [width + 0.1, rail ? 0.1 : 0.045, rail ? 0.13 : 0.05], paint)
  }
  solid.box([0, SILL - 0.07, FAR + 0.09], [width + 0.34, 0.035, 0.2], paint)
  return { center: center.clone(), along: new THREE.Vector3(width, 0, 0), across: new THREE.Vector3(0, height, 0), radiance: SKY.window }
}

function laySkylight(solid, { rows, from, to }) {
  const paint = '#ddd5c4'
  const down = new THREE.Vector3(HALF_WIDTH, KNEE_WALL - RIDGE, 0).normalize(), out = new THREE.Vector3(-down.y, down.x, 0)
  const middle = (rows[0] + rows[1]) / 2 / ROOF_ROWS * SLOPE_LENGTH, tall = (rows[1] - rows[0]) / ROOF_ROWS * SLOPE_LENGTH
  const center = new THREE.Vector3(0, RIDGE + 0.14, (from + to) / 2).addScaledVector(down, middle).addScaledVector(out, 0.05)
  const turn = [0, 0, -SLOPE]
  const part = (alongSlope, z, size) => solid.box(center.clone().addScaledVector(down, alongSlope).setZ(center.z + z).toArray(), size, paint, { turn })
  for (const end of [-1, 1]) {
    part(end * tall / 2, 0, [0.05, 0.16, to - from])
    part(0, end * (to - from) / 2, [tall, 0.16, 0.05])
  }
  const glass = center.clone().addScaledVector(out, 0.06)
  return { center: glass, along: down.clone().multiplyScalar(tall), across: new THREE.Vector3(0, 0, to - from), radiance: SKY.skylight }
}

/** What holds the hoops. The rings themselves move, and are in scene.js. */
function layCourse({ boards, solid }) {
  for (const { at: [forward, left, height], heading } of HOOPS) {
    const x = -left, z = -forward, below = height - HOOP_RADIUS - 0.03
    if (height < 1.7) {
      solid.cylinder([x, below / 2, z], [0.022, below, 0.022], '#4a4138', { sides: 10 })
      boards.cylinder([x, 0.016, z], [0.3, 0.032, 0.3], '#7d6248', { density: 40, taper: 0.93, sides: 32 })
      solid.cylinder([x, 0.045, z], [0.05, 0.03, 0.05], '#2b2824', { sides: 12 })
    } else {
      // The high ones hang from the rafters.
      const turn = heading * Math.PI / 180
      for (const side of [-0.36, 0.36]) {
        solid.cylinder([x + side * Math.cos(turn), height + 0.38 + 1.5, z - side * Math.sin(turn)], [0.006, 3, 0.006], '#a3977f', { density: 4, sides: 5 })
      }
    }
  }
}

function furnish({ boards, solid, shades, tone, rnd }) {
  const upright = [0, 0, Math.PI / 2]
  const alongZ = [0, Math.PI / 2, 0]

  // Workbench under the left slope: where this drone was soldered.
  const x = -5.2
  for (let i = 0; i < 4; i++) boards.box([x - 0.3 + i * 0.2, 0.88, 0.6], [3, 0.045, 0.194], tone('#a5845a', 0.07), { turn: alongZ, density: 32 })
  for (const z of [-0.8, 2]) for (const dx of [-0.32, 0.32]) boards.box([x + dx, 0.43, z], [0.86, 0.07, 0.07], tone('#8a6d48'), { turn: upright })
  boards.box([x, 0.22, 0.6], [2.8, 0.03, 0.62], tone('#8a6d48'), { turn: alongZ })
  solid.box([x + 0.12, 0.907, 0.5], [0.46, 0.008, 0.8], '#46594a') // cutting mat
  solid.box([x + 0.1, 0.925, 0.4], [0.05, 0.02, 0.07], '#26241f')
  solid.box([x + 0.2, 0.92, 0.62], [0.03, 0.012, 0.05], '#d8cfba')
  solid.box([x - 0.18, 1.02, -0.35], [0.24, 0.22, 0.3], '#3a3732') // power supply
  solid.box([x - 0.055, 1.05, -0.35], [0.01, 0.07, 0.16], '#cbbf9f')
  for (const dz of [-0.09, 0, 0.09]) solid.cylinder([x - 0.05, 0.95, -0.35 + dz], [0.022, 0.02, 0.022], ['#6b4a3a', '#b9ae98', '#26241f'][Math.round(dz / 0.09) + 1], { turn: upright, sides: 10 })
  for (let i = 0; i < 5; i++) solid.box([x - 0.26, 0.96, 1.15 + i * 0.13], [0.2, 0.12, 0.115], tone(i % 2 ? '#8c8371' : '#6a6357', 0.1))
  solid.cylinder([x + 0.2, 0.95, 1.55], [0.09, 0.1, 0.09], '#b9ae98') // mug
  solid.cylinder([x - 0.05, 0.94, 1.75], [0.12, 0.07, 0.12], '#565149') // solder reel
  for (let i = 0; i < 4; i++) solid.box([x, 0.33 + rnd(-0.02, 0.03), -0.45 + i * 0.7], [0.5, 0.2 + rnd(0, 0.08), 0.5], tone('#83735e', 0.12))
  boards.cylinder([x + 0.85, 0.52, 0.7], [0.36, 0.04, 0.36], '#94764f', { sides: 32 }) // stool
  for (const [dx, dz] of [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]]) solid.cylinder([x + 0.85 + dx, 0.25, 0.7 + dz], [0.03, 0.5, 0.03], '#6d5637', { sides: 8 })
  for (const [z, y] of [[-0.55, 1.3], [-0.2, 1.36], [0.05, 1.28]]) solid.box([-5.965, y, z], [0.012, 0.3, 0.05], tone('#5a5348', 0.2)) // tools on the wall

  // Lamps
  LAMPS.at.forEach(([lx, y, z], i) => {
    shades.cylinder([lx, y, z], [0.34, 0.2, 0.34], '#d9c9a3', { taper: 0.45, open: true, density: 40, sides: 36 })
    const foot = i ? 0 : 0.905
    solid.cylinder([lx, (y - 0.08 + foot) / 2, z], [0.018, y - 0.08 - foot, 0.018], '#2b2824', { sides: 10 })
    solid.cylinder([lx, foot + 0.015, z], i ? [0.34, 0.03, 0.34] : [0.18, 0.03, 0.18], '#2b2824', { sides: 28 })
  })

  // Shelves on the right, books by the metre
  const s = 5.45
  for (const y of [0.05, 0.42, 0.79, 1.16]) boards.box([s, y, -0.2], [3.4, 0.03, 0.32], tone('#8a6d48', 0.08), { turn: alongZ })
  for (const z of [-1.9, -0.77, 0.36, 1.5]) boards.box([s, 0.6, z], [1.15, 0.32, 0.03], tone('#7c6242', 0.08), { turn: upright })
  const spines = ['#5d6b58', '#a3977f', '#6b4a3a', '#3f3b34', '#c9bea6', '#7d6a4e', '#54594f']
  for (const y of [0.065, 0.435, 0.805]) {
    let z = -1.86
    while (z < 1.4) {
      const thick = rnd(0.02, 0.055), high = rnd(0.2, 0.31)
      if (rnd() > 0.1) {
        solid.box([s - 0.02 + rnd(-0.012, 0.012), y + high / 2, z + thick / 2], [0.2, high, thick * 0.94], tone(spines[Math.floor(rnd(0, 7))], 0.15),
          { density: 14, bare: '+x-y' })
      }
      z += rnd() > 0.93 ? 0.3 : thick
    }
  }
  solid.cylinder([s, 1.3, -1.4], [0.2, 0.24, 0.2], '#b9ae98', { taper: 0.7 })
  solid.cylinder([s, 1.26, -1.05], [0.13, 0.16, 0.13], '#5d6b58')
  solid.box([s, 1.215, 0.6], [0.26, 0.08, 0.34], '#6b4a3a', { turn: [0, 0.2, 0] })
  solid.box([s, 1.275, 0.61], [0.22, 0.04, 0.3], '#c9bea6', { turn: [0, -0.1, 0] })

  // Moving boxes, a trunk and rolled rugs in the corners
  for (const [bx, y, z, size, turn] of [
    [4.95, 0.25, -5.2, 0.5, 0.2], [5.45, 0.22, -4.2, 0.44, -0.1], [4.98, 0.69, -5.15, 0.38, 0.5], [4.2, 0.19, -5.9, 0.38, 0.9],
    [-5.1, 0.27, -4.6, 0.54, -0.2], [-4.6, 0.2, -5.6, 0.4, 0.4], [-5.15, 0.71, -4.65, 0.34, 0.3],
  ]) {
    const long = size * 1.25, top = y + size / 2
    const spot = (dx, dz) => [bx + dx * Math.cos(turn) + dz * Math.sin(turn), z - dx * Math.sin(turn) + dz * Math.cos(turn)]
    const lay = (dx, height, dz, box, color) => { const [px, pz] = spot(dx, dz); solid.box([px, height, pz], box, color, { turn: [0, turn, 0], density: 30, bare: '-y' }) }
    lay(0, y, 0, [long, size, size], tone('#9a8566', 0.08))
    lay(0, top + 0.002, 0, [long + 0.004, 0.004, 0.055], '#c9bea6') // tape, down both ends
    for (const end of [-1, 1]) lay(end * long / 2, top - 0.05, 0, [0.004, 0.1, 0.055], '#c9bea6')
    lay(long * 0.22, y + size * 0.12, size / 2, [size * 0.3, size * 0.2, 0.003], '#ddd5c4') // label
  }
  solid.box([-5.2, 0.22, 3.7], [0.6, 0.44, 1.1], '#46594a')
  solid.box([-5.2, 0.475, 3.7], [0.63, 0.07, 1.13], '#3f5143')
  for (const z of [3.35, 4.05]) solid.box([-5.2, 0.256, z], [0.64, 0.512, 0.05], '#7d6a4e')
  solid.box([-4.875, 0.42, 3.7], [0.015, 0.09, 0.1], '#a89468')
  for (const [i, color] of [[0, '#6b4a3a'], [1, '#a3977f'], [2, '#54594f']]) solid.cylinder([-4.4 + i * 0.27, 0.95, 5.65], [0.22, 1.9, 0.22], color, { turn: [0.16, 0, 0.04 * (i - 1)] })

  // Ladder against the back gable
  for (const dx of [-0.22, 0.22]) boards.box([2.2 + dx, 1.7, 5.35], [3.6, 0.035, 0.08], tone('#a5845a'), { turn: [0.32, 0, Math.PI / 2] })
  for (let i = 0; i < 10; i++) {
    const along = -1.5 + i * 0.33
    boards.box([2.2, 1.7 + along * Math.cos(0.32), 5.35 + along * Math.sin(0.32)], [0.42, 0.03, 0.05], tone('#a5845a'), { turn: [0.32, 0, 0] })
  }
  // Frames for the two drawings next to it, see DRAWINGS
  for (const { at: [px, y], size: [w, h] } of DRAWINGS) {
    for (const end of [-1, 1]) {
      boards.box([px, y + end * h / 2, BACK - 0.04], [w + 0.05, 0.03, 0.04], '#4e3d2d')
      boards.box([px + end * w / 2, y, BACK - 0.04], [h + 0.05, 0.03, 0.04], '#4e3d2d', { turn: upright })
    }
  }
}

export const DRAWINGS = [{ at: [-1.75, 1.75], size: [1.05, 0.75] }, { at: [-0.45, 1.8], size: [0.6, 0.85] }]
