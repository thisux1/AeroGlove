// Pigeons in the square: they peck about until the drone comes near, fly a round and settle elsewhere.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { randomFrom } from './plan.js'

/** Open paving, [x, y] in metres of the city. The first two are where the flocks start, ahead of the pad. */
const SPOTS = [[9.5, 5.5], [-7, 16], [6, -20], [-14, -6], [2, 22]]
const FLOCK = 15, NEAR = 11, ROUND = 12 // birds, metres to the drone, seconds in the air
const FLOOR = 0.04
const { smoothstep, lerp } = THREE.MathUtils

function pigeon() {
  const part = (geometry, color, wing = 0) => {
    const { count } = geometry.attributes.position, tint = new THREE.Color(color)
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => tint.toArray()).flat(), 3))
    geometry.setAttribute('wing', new THREE.Float32BufferAttribute(new Array(count).fill(wing), 1))
    geometry.deleteAttribute('uv')
    return geometry.index ? geometry.toNonIndexed() : geometry
  }
  const sheet = corners => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(i => corners[i]), 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(12).fill(0), 2))
    geometry.computeVertexNormals()
    return geometry
  }
  const ball = (x, y, z, at) => new THREE.SphereGeometry(1, 7, 5).scale(x, y, z).rotateZ(0.22).translate(...at)
  return mergeGeometries([
    part(ball(0.155, 0.084, 0.08, [0, 0.16, 0]), '#8d9096'),
    part(ball(0.046, 0.041, 0.036, [0.158, 0.315, 0]), '#4d5659'),
    part(new THREE.ConeGeometry(0.012, 0.05, 4).rotateZ(-1.75).translate(0.215, 0.31, 0), '#2c2925'),
    part(new THREE.CylinderGeometry(0.032, 0.058, 0.15, 7, 1, true).rotateZ(-0.36).translate(0.118, 0.247, 0), '#56706a'),
    part(sheet([[-0.13, 0.13, -0.035], [-0.13, 0.13, 0.035], [-0.31, 0.1, 0.06], [-0.31, 0.1, -0.06]]), '#4b4e53'),
    ...[1, -1].flatMap(side => [
      part(sheet([[0.1, 0.2, 0.05 * side], [-0.1, 0.19, 0.05 * side], [-0.12, 0.19, 0.2 * side], [0.09, 0.2, 0.2 * side]]), '#a4a6aa', side),
      part(sheet([[0.09, 0.2, 0.2 * side], [-0.12, 0.19, 0.2 * side], [-0.13, 0.19, 0.37 * side], [-0.02, 0.2, 0.39 * side]]), '#5f6268', side),
    ]),
  ])
}

function pigeonMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float wing;\nattribute vec2 beat; // how far up the wings are, and how far open\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (wing != 0.0) {
          float out_ = abs(position.z) - 0.05;
          // Folded wings lie along the body.
          vec3 folded = vec3(position.x * 0.85 - 0.03 - out_ * 0.32, 0.0, wing * (0.08 - out_ * 0.12));
          folded.y = 0.205 + folded.x * 0.3 - out_ * 0.05;
          float up = beat.x * smoothstep(0.0, 0.2, out_ + 0.05);
          vec3 open = vec3(position.x, position.y + sin(up) * out_, wing * (0.05 + cos(up) * out_));
          transformed = mix(folded, open, beat.y);
        }`)
  }
  material.customProgramCacheKey = () => 'pigeons'
  return material
}

/** `mesh` is in metres of the city. */
export function createPigeons(seed = 4) {
  const rnd = randomFrom(seed), count = 2 * FLOCK
  const mesh = new THREE.InstancedMesh(pigeon(), pigeonMaterial(), count)
  const beats = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage)
  mesh.geometry.setAttribute('beat', beats)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  const plumage = ['#ffffff', '#ffffff', '#d8dbe0', '#8f8a86', '#f4efe6'].map(color => new THREE.Color(color))
  const flocks = [0, 1].map(at => ({
    at, to: at, air: Infinity, turn: rnd(0, 6.28), way: at ? -1 : 1,
    birds: Array.from({ length: FLOCK }, () => {
      const angle = rnd(0, 6.28), away = 3.4 * Math.sqrt(rnd())
      return {
        ground: [away * Math.cos(angle), away * Math.sin(angle)], heading: rnd(0, 6.28), late: rnd(0, 0.45), own: rnd(0, 50),
        air: [rnd(-2.6, 2.6), rnd(-2.6, 2.6), rnd(-1.3, 1.3)], size: rnd(1.05, 1.25),
      }
    }),
  }))
  flocks.flatMap(({ birds }) => birds).forEach((_, i) => mesh.setColorAt(i, plumage[Math.floor(rnd() * plumage.length)]))

  /** Where a bird is `t` seconds after it left: x, y and height. */
  const flown = ({ at, to, turn, way }, bird, t, out) => {
    const up = smoothstep(t, 0, 3) * (1 - smoothstep(t, ROUND - 4.5, ROUND)), over = smoothstep(t, 1, ROUND - 0.5)
    const angle = turn + way * t * 0.75, wide = 13 * up, own = bird.own
    out[0] = lerp(SPOTS[at][0], SPOTS[to][0], over) + bird.ground[0] + wide * (Math.cos(angle) - Math.cos(turn) * (1 - up)) + up * (bird.air[0] + Math.sin(t * 1.3 + own))
    out[1] = lerp(SPOTS[at][1], SPOTS[to][1], over) + bird.ground[1] + wide * (Math.sin(angle) - Math.sin(turn) * (1 - up)) + up * (bird.air[1] + Math.cos(t * 1.1 + own))
    out[2] = FLOOR + Math.max(0, 11.5 * up + smoothstep(t, 0, 0.5) * (1 - smoothstep(t, ROUND - 0.7, ROUND)) * 0.5 + up * (bird.air[2] + 0.6 * Math.sin(t * 0.9 + own)))
    return out
  }

  const at = [0, 0, 0], next = [0, 0, 0], place = new THREE.Object3D()
  let time = 0
  return {
    mesh,
    /** `drone` in metres of the city, `loud` while its motors run. */
    update(dt, drone, loud) {
      time += dt
      flocks.forEach((flock, f) => {
        flock.air += dt
        if (flock.air > ROUND + 0.5) {
          flock.at = flock.to
          const [x, y] = SPOTS[flock.at]
          if (loud && Math.hypot(drone[0] - x, drone[1] - y, drone[2]) < NEAR) {
            const free = SPOTS.map((_, i) => i).filter(i => i !== flock.at && i !== flocks[1 - f].to)
            flock.to = free.reduce((a, b) => Math.hypot(SPOTS[a][0] - drone[0], SPOTS[a][1] - drone[1]) > Math.hypot(SPOTS[b][0] - drone[0], SPOTS[b][1] - drone[1]) ? a : b)
            flock.air = 0
            flock.turn = Math.atan2(y - drone[1], x - drone[0]) // away from the drone
          }
        }
        flock.birds.forEach((bird, b) => {
          const i = f * FLOCK + b, t = flock.air - bird.late
          let heading, pitch = 0, beat = 0, open = 0
          if (t > 0 && t < ROUND) {
            flown(flock, bird, t, at)
            flown(flock, bird, Math.min(t + 0.06, ROUND), next)
            heading = Math.atan2(next[1] - at[1], next[0] - at[0])
            pitch = Math.max(-0.4, Math.min(0.7, Math.atan2(next[2] - at[2], Math.hypot(next[0] - at[0], next[1] - at[1]))))
            open = Math.min(1, t / 0.12, (ROUND - t) / 0.25)
            // Hard beats on the way up and to brake, glides in between.
            const work = Math.max(1 - smoothstep(t, 2.5, 4), smoothstep(t, ROUND - 2.5, ROUND - 1), 0.5 + 0.5 * Math.sin(t * 1.7 + bird.own) > 0.45 ? 0.75 : 0)
            beat = 0.12 + work * Math.sin(t * 38 + bird.own) * 0.95
            bird.heading = heading
          } else {
            const settled = t >= ROUND ? flock.to : flock.at, walk = time * 0.35 + bird.own
            at[0] = SPOTS[settled][0] + bird.ground[0]
            at[1] = SPOTS[settled][1] + bird.ground[1]
            at[2] = FLOOR
            heading = bird.heading + 0.9 * Math.sin(walk) + 0.5 * Math.sin(walk * 2.3)
            pitch = -0.75 * smoothstep(Math.sin(time * 1.9 + bird.own * 3), 0.35, 0.8) * (0.75 + 0.25 * Math.sin(time * 14 + bird.own))
          }
          place.position.set(-at[1], at[2], -at[0])
          place.rotation.set(0, heading + Math.PI / 2, pitch, 'YXZ')
          place.scale.setScalar(bird.size)
          place.updateMatrix()
          mesh.setMatrixAt(i, place.matrix)
          beats.setXY(i, beat, open)
        })
      })
      mesh.instanceMatrix.needsUpdate = beats.needsUpdate = true
    },
  }
}
