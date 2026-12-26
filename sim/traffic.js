// Life in the streets: vehicles on a lane graph of the roads in plan.js, parked cars and people on
// foot. Pure logic in metres of the city, x ahead and y to the left; traffic-view.js draws it.
import { blocks, randomFrom, ROADS, SQUARE, PARK } from './plan.js'

export const TIME = 1 // multiplies every speed, and the lights with it

export const SIZES = { // length, width, height
  hatch: [3.9, 1.75, 1.5], sedan: [4.5, 1.8, 1.45], suv: [4.5, 1.9, 1.7], pickup: [5.2, 1.9, 1.8],
  van: [5.5, 2, 2.4], taxi: [4.5, 1.8, 1.5], bus: [11.7, 2.5, 3.1], truck: [6.9, 2.2, 3],
}
export const KINDS = Object.keys(SIZES)
export const PAINTS = ['#ece6d8', '#b0a899', '#6f716c', '#2c2925', '#8c5a46', '#41604a', '#4c7a94', '#c9b596', '#a6c4a4', '#9c4434']
const RED_PAINT = 9
const FLEET = { bus: 5, truck: 4, taxi: 9, van: 6, pickup: 9, suv: 12, sedan: 12, hatch: 13 }

const STREET_LANES = [1.9], AVENUE_LANES = [4.4, 8.7], KERB_LANE = 4.9
const STOP = 6 // from the edge of the crossing to where the front bumper waits
const GREEN = 14, AMBER = 3, ALL_RED = 2
const HALF_CYCLE = GREEN + AMBER + ALL_RED
const DEG = 180 / Math.PI

// ---------------------------------------------------------------- The lane graph

function buildGraph() {
  const sorted = way => ROADS.filter(road => road.along === way).sort((a, b) => a.at - b.at)
  const ahead = sorted('x'), across = sorted('y')
  const nodes = [], lanes = [], connectors = []
  const at = new Map()
  for (const a of across) {
    for (const b of ahead) {
      const node = { x: a.at, y: b.at, hx: a.road / 2, hy: b.road / 2, in: [], out: [], active: [], signal: false, offset: 0, claim: null }
      at.set(`${a.at},${b.at}`, node)
      nodes.push(node)
    }
  }

  const lay = (from, to, road) => {
    const dx = Math.sign(to.x - from.x), dy = Math.sign(to.y - from.y)
    const edge = node => (dx ? node.hx : node.hy)
    const length = Math.abs(to.x - from.x + to.y - from.y) - edge(from) - edge(to)
    const avenue = road.median > 0
    ;(avenue ? AVENUE_LANES : STREET_LANES).forEach((offset, k) => {
      const lane = {
        id: lanes.length, from, to, dx, dy, length, k, avenue, half: road.road / 2,
        x: from.x + dx * edge(from) + dy * offset, y: from.y + dy * edge(from) - dx * offset,
        cars: [], last: null, lastAt: 0, lastOdo: 0, out: [],
      }
      lanes.push(lane)
      from.out.push(lane)
      to.in.push(lane)
    })
  }
  for (const road of ahead) {
    for (let i = 1; i < across.length; i++) {
      const a = at.get(`${across[i - 1].at},${road.at}`), b = at.get(`${across[i].at},${road.at}`)
      if (road.median && a.x + a.hx < SQUARE.x[1] && b.x - b.hx > SQUARE.x[0]) continue
      lay(a, b, road), lay(b, a, road)
    }
  }
  for (const road of across) {
    for (let i = 1; i < ahead.length; i++) {
      const a = at.get(`${road.at},${ahead[i - 1].at}`), b = at.get(`${road.at},${ahead[i].at}`)
      if (road.at > PARK.x[0] && road.at < PARK.x[1] && a.y < PARK.y[1] && b.y > PARK.y[0]) continue
      lay(a, b, road), lay(b, a, road)
    }
  }

  for (const node of nodes) {
    const arms = new Set(node.out.map(lane => `${lane.dx},${lane.dy}`))
    node.signal = arms.size === 4
    node.offset = (((node.x * 3 + node.y * 7) / 20) % (2 * HALF_CYCLE) + 2 * HALF_CYCLE) % (2 * HALF_CYCLE)
    for (const from of node.in) {
      for (const to of node.out) {
        const cross = from.dx * to.dy - from.dy * to.dx, dot = from.dx * to.dx + from.dy * to.dy
        if (dot < 0) continue
        const turn = cross > 0 ? 'left' : cross < 0 ? 'right' : 'straight'
        // No lane changes: the lane says which way one may go, the turn says where one ends up.
        if (from.avenue && turn === 'left' && from.k !== 0) continue
        if (from.avenue && turn === 'right' && from.k !== 1) continue
        if (to.avenue && to.k !== (turn === 'straight' ? from.k : turn === 'left' ? 0 : 1)) continue
        const connector = connect(node, from, to, turn)
        connector.id = connectors.length
        connectors.push(connector)
        from.out.push(connector)
      }
    }
  }
  return { nodes, lanes, connectors }
}

/** The path through a crossing. It starts `m` before the box and ends `m` after it. */
function connect(node, from, to, turn) {
  const m = turn === 'right' ? (from.avenue || to.avenue ? 3 : 2) : 0
  const p0 = [from.x + from.dx * (from.length - m), from.y + from.dy * (from.length - m)]
  const p3 = [to.x + to.dx * m, to.y + to.dy * m]
  const corner = from.dx ? [p3[0], p0[1]] : [p0[0], p3[1]]
  const bend = turn === 'straight' ? 1 / 3 : 0.55
  const p1 = turn === 'straight' ? p0.map((v, i) => v + (p3[i] - v) * bend) : p0.map((v, i) => v + (corner[i] - v) * bend)
  const p2 = turn === 'straight' ? p3.map((v, i) => v + (p0[i] - v) * bend) : p3.map((v, i) => v + (corner[i] - v) * bend)
  const steps = turn === 'straight' ? 1 : 24
  const points = new Float64Array(2 * (steps + 1)), along = new Float64Array(steps + 1)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = 1 - t
    for (let k = 0; k < 2; k++) points[2 * i + k] = u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]
    if (i) along[i] = along[i - 1] + Math.hypot(points[2 * i] - points[2 * i - 2], points[2 * i + 1] - points[2 * i - 1])
  }
  const speed = turn === 'left' ? 6.5 : turn === 'right' ? 4.5 : Infinity
  return { connector: true, node, from, to, turn, m, points, along, length: along[steps], speed, cars: [], last: null, lastAt: 0, lastOdo: 0 }
}

// ---------------------------------------------------------------- Where a vehicle is

function onConnector(c, s, out) {
  const { points, along } = c, n = along.length - 1
  let i = 1
  while (i < n && along[i] < s) i++
  const t = (s - along[i - 1]) / (along[i] - along[i - 1])
  out[0] = points[2 * i - 2] + (points[2 * i] - points[2 * i - 2]) * t
  out[1] = points[2 * i - 1] + (points[2 * i + 1] - points[2 * i - 1]) * t
  return out
}

function onLane(lane, s, out) {
  out[0] = lane.x + lane.dx * s
  out[1] = lane.y + lane.dy * s
  return out
}

/** The point `back` metres behind the front bumper, following the way the vehicle came. */
function trace(v, back, out) {
  let s = v.s - back
  if (v.path.connector) {
    const c = v.path
    return s < 0 ? onLane(c.from, c.from.length - c.m + s, out) : onConnector(c, s, out)
  }
  const c = v.came
  if (!c || s >= c.m) return onLane(v.path, s, out)
  s += c.length - c.m
  return s < 0 ? onLane(c.from, c.from.length - c.m + s, out) : onConnector(c, s, out)
}

const front = [0, 0], rear = [0, 0]
function pose(v, out) {
  trace(v, v.length * 0.18, front)
  trace(v, v.length * 0.82, rear)
  out.x = (front[0] + rear[0]) / 2
  out.y = (front[1] + rear[1]) / 2
  out.heading = Math.atan2(front[1] - rear[1], front[0] - rear[0]) * DEG
  return out
}

/** Do two oriented rectangles overlap? `heading` in degrees. */
export function overlap(a, al, aw, b, bl, bw) {
  const dx = b.x - a.x, dy = b.y - a.y
  if (dx * dx + dy * dy > (al + aw + bl + bw) ** 2 / 4) return false
  const ac = Math.cos(a.heading / DEG), as = Math.sin(a.heading / DEG), bc = Math.cos(b.heading / DEG), bs = Math.sin(b.heading / DEG)
  const c = Math.abs(ac * bc + as * bs), s = Math.abs(ac * bs - as * bc)
  return Math.abs(dx * ac + dy * as) < al / 2 + (bl * c + bw * s) / 2 &&
    Math.abs(dy * ac - dx * as) < aw / 2 + (bl * s + bw * c) / 2 &&
    Math.abs(dx * bc + dy * bs) < bl / 2 + (al * c + aw * s) / 2 &&
    Math.abs(dy * bc - dx * bs) < bw / 2 + (al * s + aw * c) / 2
}

/** Everywhere a vehicle of one size goes, from the stop line until its tail is out. */
function sweep(c, length) {
  const poses = [], ghost = { path: c, came: null, length, s: 0 }
  for (let s = c.m - STOP; s < c.length + length + 1; s += 0.8) {
    if (s <= c.length) ghost.path = c, ghost.came = null, ghost.s = s
    else ghost.path = c.to, ghost.came = c, ghost.s = c.m + s - c.length
    poses.push(pose(ghost, {}))
  }
  return poses
}

function createConflicts() {
  const sweeps = new Map(), known = new Map()
  const swept = (c, kind) => {
    const key = c.id * 16 + kind
    if (!sweeps.has(key)) sweeps.set(key, sweep(c, SIZES[KINDS[kind]][0]))
    return sweeps.get(key)
  }
  return (a, i, b, j) => {
    const key = (a.id * 4096 + b.id) * 64 + i * 8 + j
    let hit = known.get(key)
    if (hit === undefined) {
      const [al, aw] = SIZES[KINDS[i]], [bl, bw] = SIZES[KINDS[j]]
      const others = swept(b, j)
      hit = swept(a, i).some(p => others.some(q => overlap(p, al + 0.6, aw + 0.4, q, bl + 0.6, bw + 0.4)))
      known.set(key, hit)
    }
    return hit
  }
}

// ---------------------------------------------------------------- Parked cars and poles

function parkedCars(lanes) {
  const rnd = randomFrom(911), slots = []
  for (const lane of lanes) {
    if (lane.avenue) continue
    for (let s = 9; s < lane.length - 9; s += 6.2) {
      const kind = ['hatch', 'hatch', 'hatch', 'sedan', 'sedan', 'suv', 'suv', 'pickup', 'van', 'taxi'][Math.floor(rnd() * 10)]
      const length = SIZES[kind][0], centre = s + length / 2 + rnd(0, 0.5)
      const color = kind === 'taxi' ? RED_PAINT : Math.floor(rnd() * (RED_PAINT - 0.01))
      if (centre + length / 2 > lane.length - 9) continue
      const [x, y] = onLane(lane, centre, [0, 0])
      const shift = KERB_LANE - STREET_LANES[0]
      const car = { x: x + lane.dy * shift, y: y - lane.dx * shift, heading: Math.atan2(lane.dy, lane.dx) * DEG, kind, color }
      // Most of them where the camera and the drone are.
      slots.push([rnd() + Math.hypot(car.x - 30, car.y) / 260, car])
    }
  }
  return slots.sort((a, b) => a[0] - b[0]).slice(0, 140).map(slot => slot[1])
}

const graph = buildGraph()

export const PARKED = parkedCars(graph.lanes)

/** One pole for each arm with lights, on the right kerb at the stop line. `heading` is the way the traffic it rules goes. */
export const SIGNALS = graph.nodes.filter(node => node.signal).flatMap(node =>
  node.in.filter(lane => lane.k === 0).map(lane => {
    const [x, y] = onLane(lane, lane.length - 5.5, [0, 0])
    const out = lane.half + 0.6 - (lane.avenue ? AVENUE_LANES[0] : STREET_LANES[0])
    return { x: x + lane.dy * out, y: y - lane.dx * out, heading: Math.atan2(lane.dy, lane.dx) * DEG, crossing: [node.x, node.y] }
  }))

// ---------------------------------------------------------------- Driving

const phase = (node, axis, time) => (time + node.offset + axis * HALF_CYCLE) % (2 * HALF_CYCLE)

/** 0 green, 1 amber, 2 red, for traffic that goes along x (axis 0) or y (axis 1). */
function lightOf(node, axis, time) {
  const t = phase(node, axis, time)
  return t < GREEN ? 0 : t < GREEN + AMBER ? 1 : 2
}

const BUS_LOOPS = [
  [[180, 0], [180, 78], [36, 78], [36, 0]],
  [[-180, 0], [-180, -78], [-36, -78], [-36, 0]],
  [[36, -78], [180, -78], [180, 0], [36, 0]],
]

export function createTraffic(seed = 1) {
  const rnd = randomFrom(seed)
  // The graph holds who is where, so every simulation needs its own.
  const { nodes, lanes } = buildGraph()
  const conflicts = createConflicts()
  const vehicles = []
  let time = 0

  const choose = v => {
    const options = v.path.out
    if (v.loop) {
      const corner = v.loop.some(([x, y]) => x === v.path.to.x && y === v.path.to.y)
      return options.find(c => c.turn === (corner ? 'left' : 'straight'))
    }
    const weight = c => {
      // Long ones cannot take the tight right turns, unless there is no other way.
      if (v.length > 6 && c.turn === 'right' && options.some(o => o.turn !== 'right')) return 0
      const far = Math.hypot(c.to.to.x - 40, c.to.to.y)
      return (c.turn === 'straight' ? 2 : 1) * Math.exp(-far / 170)
    }
    let left = rnd() * options.reduce((sum, c) => sum + weight(c), 0)
    return options.find(c => (left -= weight(c)) <= 0 && weight(c) > 0) ?? options[0]
  }

  const add = (kind, lane, s, loop = null) => {
    const [length, width] = SIZES[kind]
    if (s - length < 1 || s > lane.length - STOP - 1) return false
    if (lane.cars.some(o => s > o.s - o.length - 3 && s - length - 3 < o.s)) return false
    const color = kind === 'taxi' || kind === 'bus' ? RED_PAINT : Math.floor(rnd() * (RED_PAINT - 0.01))
    const v = {
      id: vehicles.length, kind, type: KINDS.indexOf(kind), color, braking: false, x: 0, y: 0, heading: 0,
      length, width, loop, path: lane, came: null, next: null, held: null, s, speed: rnd(3, 7), odo: 0, waited: 0, late: false,
      cruise: rnd(kind === 'bus' || kind === 'truck' ? 9 : 10, kind === 'bus' || kind === 'truck' ? 10 : 12),
      pull: kind === 'bus' || kind === 'truck' ? 1.2 : 1.9,
    }
    v.next = choose(v)
    const i = lane.cars.findIndex(o => o.s < s)
    lane.cars.splice(i < 0 ? lane.cars.length : i, 0, v)
    vehicles.push(v)
    return true
  }

  const near = lanes.map(lane => [lane, Math.exp(-Math.hypot((lane.from.x + lane.to.x) / 2 - 40, (lane.from.y + lane.to.y) / 2) / 90)])
  const total = near.reduce((sum, [, w]) => sum + w, 0)
  const anyLane = () => {
    let left = rnd() * total
    return (near.find(([, w]) => (left -= w) <= 0) ?? near[0])[0]
  }
  for (const [kind, count] of Object.entries(FLEET)) {
    for (let n = 0, tries = 0; n < count && tries < 2000; tries++) {
      if (kind === 'bus') {
        const loop = BUS_LOOPS[n % BUS_LOOPS.length]
        const i = Math.floor(rnd() * 4), [ax, ay] = loop[i], [bx, by] = loop[(i + 1) % 4]
        const between = (v, a, b) => v >= Math.min(a, b) && v <= Math.max(a, b)
        const way = lanes.filter(l => l.k === 0 && l.dx === Math.sign(bx - ax) && l.dy === Math.sign(by - ay) &&
          between(l.from.x, ax, bx) && between(l.to.x, ax, bx) && between(l.from.y, ay, by) && between(l.to.y, ay, by))
        const lane = way[Math.floor(rnd() * way.length)]
        if (lane && add(kind, lane, rnd(12, lane.length - 8), loop)) n++
      } else {
        const lane = anyLane()
        if (add(kind, lane, rnd(6, lane.length - 8))) n++
      }
    }
  }

  // Filled by `ahead`: the nearest thing in front.
  let gap = 0, pace = 0
  const see = (room, speed) => {
    if (room < gap) gap = room, pace = speed
  }
  const departed = (path, v, s) => {
    const o = path.last
    if (o && o !== v) see(path.lastAt + (o.odo - path.lastOdo) - o.length - s, o.speed)
  }
  /** The vehicle in front of `v` on a path, or whoever came last if `v` is not on it. `s` is where `v` is, in that path's metres. */
  const behind = (path, v, s) => {
    const i = path.cars.indexOf(v)
    const o = path.cars[(i < 0 ? path.cars.length : i) - 1]
    if (o) see(o.s - o.length - s, o.speed)
    else departed(path, v, s)
  }
  const ahead = v => {
    gap = 1e9, pace = 0
    const path = v.path
    behind(path, v, v.s)
    if (path.connector) {
      behind(path.to, v, v.s - path.length + path.m)
    } else {
      const c = v.next
      if (v.held === c) {
        const s = v.s - path.length + c.m
        behind(c, v, s)
        behind(c.to, v, s - c.length + c.m)
      }
    }
  }

  const release = v => {
    const node = v.held.node
    node.active.splice(node.active.indexOf(v), 1)
    v.held = null
  }

  const roomAfter = (v, c) => {
    const last = c.to.cars[c.to.cars.length - 1]
    let room = last ? last.s - last.length : c.to.length
    for (const o of c.node.active) if (o !== v && o.held.to === c.to && o.path !== c.to) room -= o.length + 2.5
    return room >= c.m + v.length + 2
  }

  const oncoming = (v, c, light) => c.node.in.some(lane => {
    if (lane.dx !== -c.from.dx || lane.dy !== -c.from.dy) return false
    const o = lane.cars[0]
    if (!o || o.held || o.next.turn === 'left') return false
    const far = lane.length - STOP - o.s
    if (light === 1 && far > o.speed * o.speed / 7) return false
    if (o.speed < 0.5 && (o.waited > 4 || far > 2)) return false
    return far / Math.max(o.speed, 4) < 4
  })

  const green = v => !v.next.node.signal || lightOf(v.next.node, v.next.from.dx ? 0 : 1, time) === 0

  const mayEnter = (v, far) => {
    const c = v.next, node = c.node
    const light = node.signal ? lightOf(node, c.from.dx ? 0 : 1, time) : 0
    if (light === 2) return false
    // On amber only those who cannot stop, and a left turner already waiting at the line.
    const waiting = c.turn === 'left' && v.speed < 1 && far < 1.5 && phase(node, c.from.dx ? 0 : 1, time) < GREEN + 1
    if (light === 1 && !waiting && (v.speed < 2 || far > v.speed * v.speed / 7)) return false
    if (!roomAfter(v, c)) return false
    for (const o of node.active) {
      if (o.held.from === c.from) {
        // Nobody sets off late behind someone who is still in the way.
        if (light === 1 && waiting && o.s - o.length < 3) return false
        // Followed like any leader, as long as it goes the same way.
        if (o.held !== c && (o.path === c.from || (o.path === o.held && o.s - o.length < 3))) return false
      } else if (conflicts(c, v.type, o.held, o.type)) return false
    }
    // Whoever has waited longest goes first, as soon as its own light lets it.
    const first = node.claim
    if (first && first !== v && first.next.from !== c.from && green(first) && conflicts(c, v.type, first.next, first.type) &&
      // Without room it only keeps others out of the lane it waits for.
      (first.next.to === c.to || roomAfter(first, first.next))) return false
    return !(c.turn === 'left' && oncoming(v, c, light))
  }

  const drive = (v, dt) => {
    const path = v.path, c = v.next
    let far = Infinity
    if (!path.connector) {
      far = path.length - STOP - v.s
      if (!v.held && path.cars[0] === v) {
        if (far < v.speed * v.speed / 4 + 8) {
          if (mayEnter(v, far)) {
            v.late = c.node.signal && lightOf(c.node, c.from.dx ? 0 : 1, time) === 1
            v.held = c
            c.node.active.push(v)
            if (c.node.claim === v) c.node.claim = null
          } else if (v.speed < 1 && (v.waited += dt) > 8 && !(c.node.claim?.waited >= v.waited)) {
            c.node.claim = v
          }
        }
      } else if (v.held === c && !v.late && far > v.speed * v.speed / 7 && c.node.signal && lightOf(c.node, c.from.dx ? 0 : 1, time) !== 0) {
        release(v)
      }
    }
    let want = v.cruise
    if (path.connector) want = Math.min(want, path.speed)
    else if (c.speed < want) want = Math.min(want, Math.sqrt(c.speed * c.speed + 3 * Math.max(0, path.length - c.m - v.s)))
    ahead(v)
    let room = gap, lead = pace
    const stop = !path.connector && v.held !== c
    if (stop && far + 2 < room) room = far + 2, lead = 0
    const wish = 2 + Math.max(0, v.speed * 1.2 + v.speed * (v.speed - lead) / (2 * Math.sqrt(v.pull * 2.5)))
    const press = wish / Math.max(room, 0.3)
    const free = Math.max(-2 / v.pull, 1 - (v.speed / want) ** 4)
    const push = Math.max(-9, v.pull * (free - (room < 200 ? press * press : 0)))
    v.speed = Math.max(0, v.speed + push * dt)
    let step = v.speed * dt
    const limit = Math.min(gap - 0.5, stop ? far + 0.3 : Infinity)
    if (step > limit) step = Math.max(0, limit), v.speed = step / dt
    v.braking = push < -0.7 || v.speed < 0.4
    if (v.speed > 1) {
      v.waited = 0
      if (c.node.claim === v) c.node.claim = null
    }
    v.s += step
    v.odo += step
  }

  const leave = (path, v, at) => {
    path.cars.shift()
    path.last = v
    path.lastAt = at
    path.lastOdo = v.odo
  }

  const move = v => {
    const path = v.path
    if (path.connector) {
      if (v.s < path.length) return
      leave(path, v, path.length)
      v.came = path
      v.path = path.to
      v.s += path.m - path.length
      path.to.cars.push(v)
      v.next = choose(v)
    } else if (v.held === v.next && v.s >= path.length - v.next.m) {
      const c = v.next, over = v.s - (path.length - c.m)
      leave(path, v, path.length - c.m)
      c.cars.push(v)
      v.path = c
      v.came = null
      v.s = over
    } else if (v.held && v.held.to === path && v.s - v.length > v.held.m + 1) {
      release(v)
    }
  }

  const lights = SIGNALS.map(({ x, y, heading, crossing }) => ({
    x, y, heading, state: 0,
    node: nodes.find(node => node.x === crossing[0] && node.y === crossing[1]),
    axis: Math.abs(Math.cos(heading / DEG)) > 0.5 ? 0 : 1,
  }))

  const step = dt => {
    time += dt
    for (let i = 0; i < vehicles.length; i++) drive(vehicles[i], dt), move(vehicles[i])
  }
  const publish = () => {
    for (let i = 0; i < vehicles.length; i++) pose(vehicles[i], vehicles[i])
    for (let i = 0; i < lights.length; i++) lights[i].state = lightOf(lights[i].node, lights[i].axis, time)
  }
  const update = dt => {
    let left = Math.min(dt, 0.25) * TIME
    while (left > 1e-9) {
      const h = Math.min(left, 1 / 30)
      step(h)
      left -= h
    }
    publish()
  }
  // Start with the town already on the move.
  for (let i = 0; i < 600; i++) step(1 / 30)
  publish()
  return { vehicles, lights, update }
}

// ---------------------------------------------------------------- People

/** Rectangles of pavement to walk around, one inside the kerb of each block near the middle. */
function rounds() {
  const sorted = way => ROADS.filter(road => road.along === way).sort((a, b) => a.at - b.at)
  const kerbs = (range, roads) => {
    const a = roads.findLast(road => road.at < range[0]), b = roads.find(road => road.at > range[1])
    return [a.at + a.road / 2, b.at - b.road / 2]
  }
  return blocks()
    .filter(block => block.use !== 'square')
    .map(block => [kerbs(block.x, sorted('y')), kerbs(block.y, sorted('x'))])
    .sort((a, b) => off(a) - off(b))
    .slice(0, 16)
  function off([x, y]) {
    return Math.hypot((x[0] + x[1]) / 2 - 30, (y[0] + y[1]) / 2)
  }
}

function around([x0, x1, y0, y1], t, out) {
  const w = x1 - x0, h = y1 - y0, p = 2 * (w + h)
  t = ((t % p) + p) % p
  if (t < w) out[0] = x0 + t, out[1] = y0
  else if (t < w + h) out[0] = x1, out[1] = y0 + t - w
  else if (t < 2 * w + h) out[0] = x1 - (t - w - h), out[1] = y1
  else out[0] = x0, out[1] = y1 - (t - 2 * w - h)
  return out
}

/** What stands in the square, and the spot where the drone takes off: [x0, x1, y0, y1]. */
const IN_THE_WAY = [[-7, 7, -7, 7], [-8, 8, 26, 42], [-5, 5, -39, -29], [-12, 12, 46, 53], [-12, 12, -58, -51]]
// The flower beds of gardens.js: [x, y, half along x, half along y].
for (const sx of [-1, 1]) {
  for (const sy of [-1, 1]) {
    for (const [x, y, hx, hy] of [[17.5, 18.5, 5.5, 5.5], [19, 53, 5, 8]]) IN_THE_WAY.push([x * sx - hx, x * sx + hx, y * sy - hy, y * sy + hy])
  }
}

/** How much of a loop runs into something, or Infinity as soon as it is no better than `best`. */
function bumps(loop, avoid, best) {
  const at = [0, 0], length = 2 * (loop[1] - loop[0] + loop[3] - loop[2])
  let count = 0
  for (let t = 0; t < length; t += 0.8) {
    around(loop, t, at)
    const [x, y] = at
    if (IN_THE_WAY.some(([x0, x1, y0, y1]) => x > x0 && x < x1 && y > y0 && y < y1)) count += 100
    for (let i = 0; i < avoid.length; i++) if (Math.abs(avoid[i][0] - x) < 1 && Math.abs(avoid[i][1] - y) < 1) count++
    if (count >= best * length) return Infinity
  }
  return count / length
}

/** `avoid` are points [x, y] to walk around, such as the trees. */
export function createWalkers(seed = 2, avoid = []) {
  avoid = avoid.filter(([x, y]) => Math.abs(x) < SQUARE.x[1] + 3 && Math.abs(y) < SQUARE.y[1] + 1)
  const rnd = randomFrom(seed), list = [], town = rounds()
  const here = [0, 0], before = [0, 0], after = [0, 0]
  for (let i = 0; i < 90; i++) {
    let loop
    if (i < 26) {
      // Across the square: of many tries, the one that runs into the least.
      let best = Infinity
      for (let n = 0; n < 200 && best > 0; n++) {
        const x = rnd(SQUARE.x[0] - 2, 12), y = rnd(SQUARE.y[0], 30)
        const tried = [x, Math.min(SQUARE.x[1] + 2, x + rnd(8, 44)), y, Math.min(SQUARE.y[1], y + rnd(8, 70))]
        const bad = bumps(tried, avoid, best)
        if (bad < best) best = bad, loop = tried
      }
    } else {
      // Between the wall and what stands nearer the kerb.
      const [x, y] = town[(i - 26) % town.length], inset = rnd(3.35, 3.75)
      loop = [x[0] + inset, x[1] - inset, y[0] + inset, y[1] - inset]
    }
    list.push({
      x: 0, y: 0, heading: 0, walked: 0, color: Math.floor(rnd() * PAINTS.length), size: rnd(0.93, 1.06),
      loop, t: rnd(0, 400), pace: rnd(1, 1.5) * (rnd() < 0.5 ? -1 : 1),
    })
  }
  const update = dt => {
    const h = Math.min(dt, 0.25) * TIME
    for (let i = 0; i < list.length; i++) {
      const w = list[i]
      w.t += w.pace * h
      around(w.loop, w.t, here)
      const way = Math.sign(w.pace)
      around(w.loop, w.t - 0.7 * way, before)
      around(w.loop, w.t + 0.7 * way, after)
      w.x = here[0]
      w.y = here[1]
      w.heading = Math.atan2(after[1] - before[1], after[0] - before[0]) * DEG
      w.walked = w.t * way // metres, for the steps
    }
  }
  update(0)
  return { list, update }
}
