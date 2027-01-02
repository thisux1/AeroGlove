// The city: puts together what plan.js lays out, and lights it.
import * as THREE from 'three'
import { createPigeons } from './birds.js'
import { landmark, layBuildings } from './buildings.js'
import { CITY_HOOPS, CITY_TARGETS } from './course.js'
import { BOATS, CRANES, dressGardens, dressRiverside, dressRoofs, dressStreets } from './dressing.js'
import { facadeMaterial } from './facade.js'
import { buildGardens, PLACES } from './gardens.js'
import { bakeGrain } from './grain.js'
import { flightPlan, layCity, SCALE, Volumes } from './plan.js'
import { Crowd, loadProps, propMaterial } from './props.js'
import { layRiver } from './river.js'
import { lookFor } from './sight.js'
import { hangSky, hazeInsteadOfFog, SUN } from './sky.js'
import { groundMaterial, layStreets, skyMap } from './streets.js'
import { createTrafficView } from './traffic-view.js'
import { createTraffic, createWalkers, SIGNALS } from './traffic.js'
import { foliageMaterial, growTrees } from './trees.js'

const plan = layCity()
const volumes = new Volumes(plan.solids)

const signal = ({ x, y, heading }) => ({ name: 'signal', at: [x, y, 0], turn: heading - 90 })

export const city = {
  hoops: CITY_HOOPS,
  targets: CITY_TARGETS,
  rescue: { after: 1.5, start: { at: [0, 0, 0.8], heading: 0 } }, // a crash costs time, not the lap
  far: 130,
  exposure: 1.12,
  orbit: { from: [1.2, 0.7, 2.6], most: 14 },
  plan: flightPlan(plan.solids),
  floor: at => volumes.floor(at),
  free: (a, b) => volumes.free(a, b),

  async build(scene, { small, renderer }) {
    hazeInsteadOfFog()
    scene.fog = new THREE.FogExp2(0xffffff, 0.0125)
    const [dome, grain] = await Promise.all([hangSky(small), bakeGrain(renderer)])
    scene.add(dome)
    const sun = new THREE.DirectionalLight(SUN.color, SUN.intensity)
    sun.position.copy(SUN.towards).multiplyScalar(60).add(new THREE.Vector3(-5, 0, -4.5))
    sun.target.position.set(-5, 0, -4.5)
    sun.castShadow = true
    sun.shadow.mapSize.setScalar(small ? 2048 : 4096)
    Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 30, bottom: -30, near: 10, far: 110 })
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.02
    // Nothing that casts a shadow here ever moves, so once is enough.
    sun.shadow.autoUpdate = false
    sun.shadow.needsUpdate = true
    // The sunlit walls send warm light back into the shade of the streets.
    scene.add(sun, sun.target, new THREE.HemisphereLight(0xe9d6bd, 0x9a8468, 0.9))

    const town = new THREE.Group()
    town.scale.setScalar(SCALE)
    scene.add(town)
    const add = (geometry, material, cast = true) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = cast
      mesh.receiveShadow = true
      town.add(mesh)
      return mesh
    }
    const walls = landmark(layBuildings(plan.buildings)), ground = layStreets(), light = skyMap(plan.solids, SCALE)
    const river = layRiver(ground, walls, SUN.towards, dome.material.uniforms.map.value, grain), gardens = buildGardens({ sky: light, grain })
    add(walls.geometry(), facadeMaterial(SUN.towards, grain))
    add(ground.geometry(), groundMaterial(light, grain), false)
    add(river.solid.geometry, river.solid.material)
    add(river.water.geometry, river.water.material, false)
    town.add(gardens.group)

    const time = { value: 0 }, props = await loadProps(new URL('props.glb', import.meta.url).href), plants = growTrees()
    const things = [...dressStreets(), ...dressRiverside(), ...dressRoofs(plan.buildings), ...CRANES, ...BOATS, ...dressGardens(PLACES), ...SIGNALS.map(signal)]
    const crowds = [[props, propMaterial(time)], [plants, foliageMaterial(time)]].map(([models, material]) => {
      const own = things.filter(({ name }) => models.has(name)), crowd = new Crowd(models, material, own.length)
      for (const thing of own) crowd.add(thing.name, thing)
      crowd.mesh.castShadow = true
      town.add(crowd.mesh)
      return crowd
    })
    const life = createTrafficView(createTraffic(7), createWalkers(8, Object.values(PLACES).flat().map(({ at }) => at)), props, SUN.towards)
    const pigeons = createPigeons()
    town.add(life.group, pigeons.mesh)
    return {
      update(dt, { camera, drone, power }) {
        time.value += dt
        river.update(time.value)
        gardens.update(time.value)
        const { x, y, z } = camera.position
        for (const crowd of crowds) crowd.look(-z / SCALE, -x / SCALE, y / SCALE)
        lookFor(drone, camera)
        life.update(dt, camera)
        pigeons.update(dt, [-drone.z / SCALE, -drone.x / SCALE, drone.y / SCALE], power > 0)
      },
    }
  },
}
