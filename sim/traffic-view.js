// Shows traffic.js: one instanced draw per kind of vehicle, one for the shadows of everything, one
// for the tail lights, one for the traffic lights and one for the people. Only those in sight.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GAIT, personGeometry, personMaterial } from './people.js'
import { SCALE, SQUARE } from './plan.js'
import { shadeMaterial } from './shade.js'
import { ROAD_LEVEL } from './streets.js'
import { KINDS, PAINTS, PARKED, SIZES } from './traffic.js'

const RAD = Math.PI / 180

/** Middle height and half distance of the tail lights of tools/props/vehicles.py. */
const TAILS = {
  hatch: [0.88, 0.71], sedan: [0.9, 0.62], suv: [1.01, 0.76], pickup: [0.68, 0.79],
  van: [1.01, 0.89], taxi: [0.9, 0.62], bus: [0.93, 1.11], truck: [0.8, 0.86],
}

/** A box from `x`, `y` (up), `z` middle points; `paint` 1 takes the colour of the copy, 3 is glass. */
function box([w, h, d], [x, y, z], color, paint = 0) {
  const geometry = new THREE.BoxGeometry(w, h, d).translate(x, y, z)
  const tint = new THREE.Color(color), count = geometry.attributes.position.count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) tint.toArray(colors, i * 3)
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('paint', new THREE.BufferAttribute(new Float32Array(count).fill(paint), 1))
  geometry.deleteAttribute('uv')
  return geometry
}

/** A vehicle out of props.js, turned to face +x and with `paint` where the copy's colour goes. */
function vehicle(prop) {
  const geometry = prop.clone().rotateY(-Math.PI / 2), { part } = geometry.attributes
  geometry.setAttribute('paint', new THREE.BufferAttribute(part.array.map(kind => kind === 1 ? 1 : kind === 2 ? 3 : 0), 1))
  geometry.deleteAttribute('part')
  return geometry
}

// By state of the light: green, amber, red. Any brighter and the tone mapping turns them white.
const LIT = [[0.01, 0.62, 0.16], [1.1, 0.42, 0.01], [1, 0.02, 0.01]].map(color => new THREE.Color(...color))

/** The lamp that is on, in both heads of every signal of tools/props/signal.sculta. */
function signalLamps(lights, group) {
  const mesh = instanced(box([0.03, 0.2, 0.2], [0, 0, 0], '#ffffff'), new THREE.MeshBasicMaterial(), lights.length * 2, group)
  const shown = lights.map(() => null)
  return () => {
    let changed = false
    lights.forEach(({ x, y, heading, state }, i) => {
      if (shown[i] === state) return
      shown[i] = state
      changed = true
      const ahead = [Math.cos(heading * RAD), Math.sin(heading * RAD)]
      const put = (copy, left, back, middle, apart) => {
        place(mesh, copy, x - ahead[1] * left - ahead[0] * back, y + ahead[0] * left - ahead[1] * back, middle + (state - 1) * apart, heading)
        mesh.setColorAt(copy, LIT[state])
      }
      put(i * 2, 3.6, 0.17, 4.875, 0.225)
      put(i * 2 + 1, 0, 0.28, 3.4, 0.2)
    })
    if (changed) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true
  }
}

function paintedMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float paint;\nvarying float vGlass;\n' + shader.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
      vGlass = step(2.5, paint);
      if (paint > 2.5) vColor.rgb = color.rgb;
      else vColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, paint);`)
    shader.fragmentShader = 'varying float vGlass;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.08, vGlass);')
  }
  material.customProgramCacheKey = () => 'traffic-paint'
  return material
}

function instanced(geometry, material, count, group) {
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = true
  group.add(mesh)
  return mesh
}

/** Writes one copy in place: `x`, `y` of the city, its heading, and a scale. */
function place(mesh, i, x, y, level, heading, sx = 1, sy = 1, sz = 1) {
  const e = mesh.instanceMatrix.array, o = i * 16
  // A turn about the scene's y that takes +x to the heading.
  const c = -Math.sin(heading * RAD), s = Math.cos(heading * RAD)
  e[o] = c * sx, e[o + 1] = 0, e[o + 2] = -s * sx, e[o + 3] = 0
  e[o + 4] = 0, e[o + 5] = sy, e[o + 6] = 0, e[o + 7] = 0
  e[o + 8] = s * sz, e[o + 9] = 0, e[o + 10] = c * sz, e[o + 11] = 0
  e[o + 12] = -y, e[o + 13] = level, e[o + 14] = -x, e[o + 15] = 1
}

/** The mosaic of the square lies on the pavement. */
const floorAt = (x, y) => Math.abs(x) < SQUARE.x[1] + 4 && Math.abs(y) < SQUARE.y[1] + 4 ? 0.04 : 0

const WALKERS_REACH = 150 // metres: a person is three pixels tall there

/** What the camera can see, in metres of the city. */
class Sight {
  constructor() {
    this.frustum = new THREE.Frustum()
    this.ball = new THREE.Sphere()
    this.eye = [0, 0]
  }

  look(camera) {
    camera.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(this.matrix = (this.matrix ?? new THREE.Matrix4()).multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    this.eye = [-camera.position.z / SCALE, -camera.position.x / SCALE]
  }

  /** `room` is the radius around the thing that has to stay out of the picture, shadow included. */
  sees(x, y, room, reach = Infinity) {
    if (Math.hypot(x - this.eye[0], y - this.eye[1]) > reach) return false
    this.ball.center.set(-y * SCALE, 0, -x * SCALE)
    this.ball.radius = room * SCALE
    return this.frustum.intersectsSphere(this.ball)
  }
}

/** One more value for each copy of a mesh. */
function perCopy(mesh, name, size) {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * size), size)
  mesh.geometry.setAttribute(name, attribute.setUsage(THREE.DynamicDrawUsage))
  return attribute
}

/**
 * `props` has the models, `sun` points at the sun. `group` is in metres of the city, so it goes
 * where the rest of the town is.
 */
export function createTrafficView(traffic, walkers, props, sun) {
  const group = new THREE.Group(), sight = new Sight()
  const { vehicles } = traffic, people = walkers.list
  const paints = PAINTS.map(color => new THREE.Color(color))
  const material = paintedMaterial()

  const shades = instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadeMaterial(sun), vehicles.length + PARKED.length + people.length, group)
  const bodies = perCopy(shades, 'body', 4)
  const shade = (x, y, level, heading, long, wide, tall, steps) => {
    place(shades, shades.count, x, y, level + 0.02, heading)
    bodies.setXYZW(shades.count++, long, wide, tall, steps)
  }

  const meshes = {}
  for (const kind of KINDS) {
    const count = vehicles.filter(v => v.kind === kind).length + PARKED.filter(p => p.kind === kind).length
    if (!count) continue
    meshes[kind] = instanced(vehicle(props.get(kind)), material, count, group)
    meshes[kind].setColorAt(0, paints[0]) // makes room for the colours
  }

  const lamps = mergeGeometries([box([0.06, 0.13, 0.24], [0, 0, 1], '#ffffff'), box([0.06, 0.13, 0.24], [0, 0, -1], '#ffffff')])
  const tails = instanced(lamps, new THREE.MeshBasicMaterial(), vehicles.length, group)
  const dim = new THREE.Color(0.2, 0.02, 0.015), bright = new THREE.Color(1.1, 0.02, 0.01)
  tails.setColorAt(0, dim)

  const folk = instanced(personGeometry(), personMaterial(), people.length, group), gaits = perCopy(folk, 'gait', 2)
  folk.setColorAt(0, paints[0])

  const showLights = signalLamps(traffic.lights, group), drawn = [shades, tails, folk, ...Object.values(meshes)]

  const car = v => {
    const [long, wide, tall] = SIZES[v.kind], mesh = meshes[v.kind]
    if (!sight.sees(v.x, v.y, long / 2 + tall * 2.5)) return false
    mesh.setColorAt(mesh.count, paints[v.color])
    place(mesh, mesh.count++, v.x, v.y, ROAD_LEVEL, v.heading)
    shade(v.x, v.y, ROAD_LEVEL, v.heading, long, wide, tall, -1)
    return true
  }
  const draw = () => {
    showLights()
    for (const mesh of drawn) mesh.count = 0
    PARKED.forEach(car)
    for (const v of vehicles) {
      if (!car(v)) continue
      const back = SIZES[v.kind][0] / 2 + 0.02
      tails.setColorAt(tails.count, v.braking ? bright : dim)
      place(tails, tails.count++, v.x - Math.cos(v.heading * RAD) * back, v.y - Math.sin(v.heading * RAD) * back,
        ROAD_LEVEL + TAILS[v.kind][0], v.heading, 1, 1, TAILS[v.kind][1])
    }
    people.forEach((w, i) => {
      if (!sight.sees(w.x, w.y, 4, WALKERS_REACH)) return
      const level = floorAt(w.x, w.y), steps = (w.walked * GAIT / w.size % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
      folk.setColorAt(folk.count, paints[w.color])
      gaits.setXY(folk.count, steps, i)
      place(folk, folk.count++, w.x, w.y, level, w.heading, w.size, w.size, w.size)
      shade(w.x, w.y, level, w.heading, 0.2, 0.3, 1.75 * w.size, steps)
    })
    for (const mesh of drawn) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    bodies.needsUpdate = gaits.needsUpdate = true
  }

  return {
    group,
    update(dt, camera) {
      traffic.update(dt)
      walkers.update(dt)
      sight.look(camera)
      draw()
    },
  }
}
