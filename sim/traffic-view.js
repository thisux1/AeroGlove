// Shows traffic.js: one instanced draw per kind of vehicle, one for the soft shadows under
// everything, one for the tail lights, one for the traffic lights and one for the people.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { ROAD_LEVEL } from './streets.js'
import { KINDS, PAINTS, PARKED, SIZES } from './traffic.js'

const RAD = Math.PI / 180

/** Middle height and half distance of the tail lights of tools/props/vehicles.py. */
const TAILS = {
  hatch: [0.88, 0.71], sedan: [0.9, 0.62], suv: [1.01, 0.76], pickup: [0.68, 0.79],
  van: [1.01, 0.89], taxi: [0.9, 0.62], bus: [0.93, 1.11], truck: [0.8, 0.86],
}

/** A box from `x`, `y` (up), `z` middle points; `paint` 1 takes the colour of the copy, 2 a skin tone, 3 is glass. */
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

/** 48 triangles. */
function person() {
  return mergeGeometries([
    box([0.16, 0.82, 0.14], [0, 0.41, 0.1], '#3d3933'),
    box([0.16, 0.82, 0.14], [0, 0.41, -0.1], '#3d3933'),
    box([0.24, 0.62, 0.44], [0, 1.12, 0], '#ffffff', 1),
    box([0.22, 0.25, 0.21], [0, 1.575, 0], '#ffffff', 2),
  ])
}

function paintedMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float paint;\nvarying float vGlass;\n' + shader.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
      vGlass = step(2.5, paint);
      if (paint > 2.5) vColor.rgb = color.rgb;
      else if (paint > 1.5) vColor.rgb = mix(vec3(0.09, 0.04, 0.02), vec3(0.62, 0.38, 0.24), fract(float(gl_InstanceID) * 0.618));
      else vColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, paint);`)
    shader.fragmentShader = 'varying float vGlass;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.08, vGlass);')
  }
  material.customProgramCacheKey = () => 'traffic-paint'
  return material
}

function shadowMaterial() {
  const material = new THREE.MeshBasicMaterial({ color: 0x171614, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vSpot;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = position.xz * 2.0;')
    shader.fragmentShader = 'varying vec2 vSpot;\n' + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.a = 0.62 * (1.0 - smoothstep(0.6, 1.0, abs(vSpot.x))) * (1.0 - smoothstep(0.5, 1.0, abs(vSpot.y)));`)
  }
  return material
}

function instanced(geometry, material, count, group) {
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = !material.transparent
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

/** `props` has the models. `group` is in metres of the city, so it goes where the rest of the town is. */
export function createTrafficView(traffic, walkers, props) {
  const group = new THREE.Group()
  const { vehicles } = traffic, people = walkers.list
  const paints = PAINTS.map(color => new THREE.Color(color))
  const material = paintedMaterial()

  const shadows = instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadowMaterial(), vehicles.length + PARKED.length + people.length, group)
  const shade = (i, v, level) => place(shadows, i, v.x, v.y, level, v.heading, SIZES[v.kind][0] + 0.7, 1, SIZES[v.kind][1] + 0.7)

  const meshes = {}, slot = []
  for (const kind of KINDS) {
    const moving = vehicles.filter(v => v.kind === kind), parked = PARKED.filter(p => p.kind === kind)
    if (!moving.length && !parked.length) continue
    const mesh = meshes[kind] = instanced(vehicle(props.get(kind)), material, moving.length + parked.length, group)
    moving.concat(parked).forEach((v, i) => {
      mesh.setColorAt(i, paints[v.color])
      place(mesh, i, v.x, v.y, ROAD_LEVEL, v.heading)
    })
    moving.forEach((v, i) => slot[v.id] = i)
  }
  PARKED.forEach((p, i) => shade(vehicles.length + i, p, ROAD_LEVEL + 0.02))

  const lamps = mergeGeometries([box([0.06, 0.13, 0.24], [0, 0, 1], '#ffffff'), box([0.06, 0.13, 0.24], [0, 0, -1], '#ffffff')])
  const tails = instanced(lamps, new THREE.MeshBasicMaterial(), vehicles.length, group)
  const dim = new THREE.Color(0.2, 0.02, 0.015), bright = new THREE.Color(1.1, 0.02, 0.01)
  const lit = vehicles.map(v => {
    tails.setColorAt(v.id, dim)
    return false
  })

  const folk = instanced(person(), material, people.length, group)
  people.forEach((w, i) => folk.setColorAt(i, paints[w.color]))
  const first = vehicles.length + PARKED.length

  const showLights = signalLamps(traffic.lights, group)

  const draw = () => {
    showLights()
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i], mesh = meshes[v.kind], [length] = SIZES[v.kind]
      place(mesh, slot[v.id], v.x, v.y, ROAD_LEVEL, v.heading)
      mesh.instanceMatrix.needsUpdate = true
      shade(i, v, ROAD_LEVEL + 0.02)
      const back = length / 2 + 0.02
      place(tails, i, v.x - Math.cos(v.heading * RAD) * back, v.y - Math.sin(v.heading * RAD) * back,
        ROAD_LEVEL + TAILS[v.kind][0], v.heading, 1, 1, TAILS[v.kind][1])
      if (lit[i] !== v.braking) {
        lit[i] = v.braking
        tails.setColorAt(i, v.braking ? bright : dim)
        tails.instanceColor.needsUpdate = true
      }
    }
    for (let i = 0; i < people.length; i++) {
      const w = people[i]
      place(folk, i, w.x, w.y, w.bob, w.heading, w.size, w.size, w.size)
      place(shadows, first + i, w.x, w.y, 0.02, w.heading, 0.8, 1, 0.8)
    }
    folk.instanceMatrix.needsUpdate = tails.instanceMatrix.needsUpdate = shadows.instanceMatrix.needsUpdate = true
  }
  draw()

  return {
    group,
    update(dt) {
      traffic.update(dt)
      walkers.update(dt)
      draw()
    },
  }
}
