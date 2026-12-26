// Five minutes of town life, checked against the plan and not against the lane graph.
import { PLACES } from '../sim/gardens.js'
import { PARK, ROADS } from '../sim/plan.js'
import { createTraffic, createWalkers, overlap, PARKED, SIZES } from '../sim/traffic.js'

const ahead = ROADS.filter(road => road.along === 'x'), across = ROADS.filter(road => road.along === 'y')
const span = roads => [Math.min(...roads.map(r => r.at - r.road / 2)), Math.max(...roads.map(r => r.at + r.road / 2))]
const WEST_EAST = span(across), SOUTH_NORTH = span(ahead)

const SIDES = across.map(r => [r.at, r.road / 2]).sort((a, b) => a[0] - b[0]).map(([at, half], i, all) => i ? [all[i - 1][0] + all[i - 1][1] + 6, at - half - 6] : [0, 0])

function onAsphalt(x, y) {
  for (const road of ahead) {
    const off = Math.abs(y - road.at)
    if (off > road.road / 2 || x < WEST_EAST[0] || x > WEST_EAST[1]) continue
    if (road.median) {
      if (x > -30 && x < 30) continue
      // The island runs between crossings and stops 6 m short of them.
      if (off < road.median / 2 && SIDES.some(([a, b]) => x > a && x < b)) continue
    }
    return true
  }
  for (const road of across) {
    if (Math.abs(x - road.at) > road.road / 2 || y < SOUTH_NORTH[0] || y > SOUTH_NORTH[1]) continue
    if (road.at > PARK.x[0] && road.at < PARK.x[1] && y > -144 && y < -84) continue
    return true
  }
  return false
}

/** Which arm of a crossing with lights the front bumper is about to enter, if it is at the stop line. */
function atLine(lights, v) {
  const rad = v.heading * Math.PI / 180, dx = Math.cos(rad), dy = Math.sin(rad)
  const length = SIZES[v.kind][0]
  const fx = v.x + dx * length / 2, fy = v.y + dy * length / 2
  for (let i = 0; i < lights.length; i++) {
    const l = lights[i], h = l.heading * Math.PI / 180, ux = Math.cos(h), uy = Math.sin(h)
    if (dx * ux + dy * uy < 0.97) continue
    const past = (fx - l.x) * ux + (fy - l.y) * uy, side = (fx - l.x) * -uy + (fy - l.y) * ux
    if (past > -2 && past < 2 && side > 0 && side < 12) return [i, past]
  }
  return null
}

function run(seed, seconds, rate) {
  const traffic = createTraffic(seed), { vehicles, lights } = traffic
  const fail = (time, text) => {
    throw new Error(`traffic, seed ${seed}, at ${time.toFixed(1)} s: ${text}`)
  }
  const name = v => `${v.kind} ${v.id} at ${v.x.toFixed(1)},${v.y.toFixed(1)} heading ${v.heading.toFixed(0)}`
  const before = new Map(), last = vehicles.map(v => ({ x: v.x, y: v.y, still: 0 }))
  const parked = PARKED.map(p => ({ ...p, length: SIZES[p.kind][0], width: SIZES[p.kind][1] }))
  let still = 0, worst = 0, path = 0, crossed = 0
  for (let step = 0; step < seconds * rate; step++) {
    const time = step / rate
    traffic.update(1 / rate)
    let moving = false
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i], was = last[i], far = Math.hypot(v.x - was.x, v.y - was.y)
      if (far > 1.2) fail(time, `${name(v)} jumped ${far.toFixed(1)} m`)
      path += far
      was.still = far * rate > 0.3 ? 0 : was.still + 1 / rate
      moving ||= far * rate > 0.3
      worst = Math.max(worst, was.still)
      if (was.still > 90) fail(time, `${name(v)} has waited 90 s`)
      was.x = v.x, was.y = v.y
      const [length, width] = SIZES[v.kind], rad = v.heading * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad)
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b += 2) {
          const x = v.x + c * a * length / 2 - s * b * width / 2, y = v.y + s * a * length / 2 + c * b * width / 2
          if (!onAsphalt(x, y)) fail(time, `${name(v)} is off the asphalt at ${x.toFixed(1)},${y.toFixed(1)}`)
        }
      }
      for (let j = i + 1; j < vehicles.length; j++) {
        const o = vehicles[j]
        if (overlap(v, length, width, o, ...SIZES[o.kind].slice(0, 2))) fail(time, `${name(v)} overlaps ${name(o)}`)
      }
      // Less than 1 m between looks, and parked cars do not move.
      if (step % 4 === 0) for (const p of parked) if (overlap(v, length, width, p, p.length, p.width)) fail(time, `${name(v)} overlaps a parked ${p.kind} at ${p.x},${p.y}`)
      const line = atLine(lights, v), prior = before.get(v)
      if (line && prior && prior[0] === line[0] && prior[1] <= 0 && line[1] > 0) {
        crossed++
        if (lights[line[0]].state === 2) fail(time, `${name(v)} went through a red light`)
      }
      before.set(v, line)
    }
    still = moving ? 0 : still + 1 / rate
    if (still > 60) fail(time, 'gridlock, nobody has moved for 60 s')
  }
  const mean = path / seconds / vehicles.length
  if (mean < 3) fail(seconds, `the average speed is only ${mean.toFixed(2)} m/s`)
  return { vehicles: vehicles.length, mean, worst, crossed }
}

export function testTraffic() {
  const started = Date.now()
  const main = run(7, 300, 60)
  if (main.vehicles !== 70) throw new Error(`traffic: ${main.vehicles} vehicles instead of 70`)
  if (PARKED.length !== 140) throw new Error(`traffic: ${PARKED.length} parked cars instead of 140`)
  const walkers = createWalkers(8, Object.values(PLACES).flat().map(({ at }) => at))
  for (let i = 0; i < 600; i++) walkers.update(0.5)
  if (walkers.list.some(w => !Number.isFinite(w.x + w.y + w.heading))) throw new Error('traffic: a walker got lost')
  console.log(`  ${main.vehicles} vehicles, 300 s, mean ${main.mean.toFixed(2)} m/s, longest wait ${main.worst.toFixed(0)} s, ` +
    `${main.crossed} passes at lights, ${PARKED.length} parked, ${walkers.list.length} walkers, ${((Date.now() - started) / 1000).toFixed(1)} s`)
}
