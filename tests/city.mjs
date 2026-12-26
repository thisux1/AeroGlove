// The city: its boxes stop the drone, its streets let it through and the course can be flown.
import { layBuildings } from '../sim/buildings.js'
import { CITY_HOOPS } from '../sim/course.js'
import { flightPlan, layCity, RIVER, SCALE, Volumes, WATER } from '../sim/plan.js'
import { flyLap } from './phone.mjs'

function check(ok, what) {
  if (!ok) throw new Error(`city: ${what}`)
}

/** What is drawn of each building, against the box that stops the drone. */
function testBuildings(buildings) {
  for (const building of buildings) {
    const { at, size, tiers } = building, { position } = layBuildings([building])
    const low = [Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < position.length; i += 3) {
      const p = [-position[i + 2], -position[i], position[i + 1]] // from the axes of the scene
      p.forEach((v, k) => { low[k] = Math.min(low[k], v); high[k] = Math.max(high[k], v) })
    }
    for (const k of [0, 1]) {
      for (const out of [at[k] - size[k] / 2 - low[k], high[k] - at[k] - size[k] / 2]) {
        check(out > -0.01 && out < 1.4, `the building at ${at.map(Math.round)} is drawn ${out.toFixed(2)} m outside its walls`)
      }
    }
    const above = high[2] - tiers.at(-1).to
    check(above > 0 && above < 4, `the building at ${at.map(Math.round)} is drawn ${above.toFixed(2)} m higher than its roof`)
  }
}

/** `simulator` starts a MicroPython with the files of the page. */
export async function testCity(simulator) {
  const { buildings, solids } = layCity(), volumes = new Volumes(solids)
  testBuildings(buildings)
  for (const [i, { at, heading }] of CITY_HOOPS.entries()) {
    const h = heading * Math.PI / 180, way = [Math.cos(h), Math.sin(h), 0]
    const [before, after] = [-0.7, 0.7].map(d => at.map((v, k) => v + d * way[k]))
    check(volumes.free(before, after) === 1, `hoop ${i + 1} is against a wall`)
  }

  const mp = await simulator(), page = mp.pyimport('browser'), room = mp.pyimport('room')
  page.place(JSON.stringify(flightPlan()))
  const box = solids.find(([x0, , , , z0]) => x0 > 4 && z0 === 0)
  const [x0, x1, y0, y1, , top] = box, middle = [(x0 + x1) / 2, (y0 + y1) / 2]
  const gap = room.distance([x0 - 1, middle[1], 0.5], [1, 0, 0])
  check(Math.abs(gap - 1) < 1e-3, `a wall 1 m ahead is measured at ${gap} m`)
  const roof = volumes.floor([...middle, top + 0.5])
  check(Math.abs(room.distance([...middle, roof + 0.5], [0, 0, -1]) - 0.5) < 1e-3, 'the roof is not where it is drawn')
  check(volumes.floor([0, (RIVER.y[0] + RIVER.y[1]) / 2 * SCALE, 1]) === WATER * SCALE, 'the river has no water')

  const started = performance.now()
  const lap = flyLap(page, { hoops: CITY_HOOPS, limit: 150, streets: true, speed: 1.6 })
  console.log(`  city lap by phone ${lap.toFixed(1)} s, ${((performance.now() - started) / 1000).toFixed(1)} s to simulate`)
}

/** A crash on the way costs time, not the lap, even with a jerk of the hand before the drone is back. */
export async function testCrash(simulator) {
  const mp = await simulator(), page = mp.pyimport('browser')
  page.place(JSON.stringify(flightPlan()))
  page.start('espnow', 1)
  page.frame(200, 0, 0, 0, false, false, false)
  for (const [i, { at, heading }] of CITY_HOOPS.entries()) {
    page.revive(...at, heading)
    const s = JSON.parse(page.frame(250, 0, 0, 0, false, false, false)), off = Math.hypot(...at.map((v, k) => v - s.pos[k]))
    check(s.state === 'flying' && off < 0.15, `put back at hoop ${i + 1}, it is ${s.state} ${off.toFixed(2)} m away`)
  }
  const crash = () => mp.runPython('import browser\nbrowser._world.craft.crashed = True\nbrowser._world.craft.state = "idle"')
  const lap = flyLap(page, { hoops: CITY_HOOPS, limit: 170, streets: true, speed: 1.6, crash, crashAt: 5 })
  console.log(`  city lap with a crash ${lap.toFixed(1)} s`)
}
