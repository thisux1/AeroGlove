// What stands and drives in the city: cars, trees, lamps, things on roofs. The models come from
// tools/props.mjs in one file, and one draw call shows all of them.
import * as THREE from 'three'
import { GLSL } from './facade.js'
import { opensUp } from './sight.js'

/** What the shader does with a part, by the name of its material. */
const PARTS = {
  paint: 1, glass: 2, lamp: 3, leaf: 4, leaf_dark: 4, leaf_light: 4,
  concrete: 5, render: 5, stone: 5, plaster: 5, plaster2: 5, case: 6, bone: 6, tank: 6, tank_lid: 6, pvc: 6, door: 6,
}

/** Reads sim/props.glb: name -> geometry in metres of the city, front towards -z. */
export async function loadProps(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const bytes = await response.arrayBuffer(), size = new DataView(bytes).getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, size)))
  const read = index => {
    const { bufferView, componentType, count, type } = json.accessors[index]
    const Type = componentType === 5126 ? Float32Array : Uint16Array
    return new Type(bytes, 28 + size + json.bufferViews[bufferView].byteOffset, count * (type === 'VEC3' ? 3 : 1))
  }
  return new Map(json.nodes.map(({ name, mesh }) => [name, assemble(json.meshes[mesh].primitives.map(part => ({
    position: read(part.attributes.POSITION), index: read(part.indices), ...json.materials[part.material],
  })))]))
}

function assemble(parts) {
  const position = [], normal = [], color = [], part = []
  const crown = new THREE.Box3(), middle = new THREE.Vector3(), corner = [0, 1, 2].map(() => new THREE.Vector3())
  const side = new THREE.Vector3(), flat = new THREE.Vector3(), round = new THREE.Vector3()
  for (const { name, position: at } of parts) {
    if (PARTS[name] === 4) for (let i = 0; i < at.length; i += 3) crown.expandByPoint(side.fromArray(at, i))
  }
  if (!crown.isEmpty()) crown.getCenter(middle).lerp(side.set(middle.x, crown.min.y, middle.z), 0.6)
  for (const { name, position: at, index, pbrMetallicRoughness: { baseColorFactor } } of parts) {
    const kind = PARTS[name] ?? 0
    for (let i = 0; i < index.length; i += 3) {
      corner.forEach((p, k) => p.fromArray(at, index[i + k] * 3))
      flat.subVectors(corner[1], corner[0]).cross(side.subVectors(corner[2], corner[0])).normalize()
      for (const p of corner) {
        // Leaves catch the light as one soft crown, not as the facets they are made of.
        round.copy(flat)
        if (kind === 4) round.multiplyScalar(0.45).add(side.subVectors(p, middle).normalize()).normalize()
        position.push(p.z, p.y, -p.x)
        normal.push(round.z, round.y, -round.x)
        color.push(...baseColorFactor.slice(0, 3))
        part.push(kind)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  for (const [name, values, size] of [['position', position, 3], ['normal', normal, 3], ['color', color, 3], ['part', part, 1]]) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size))
  }
  return geometry
}

/** `time` is a uniform: leaves sway with it. */
export function propMaterial(time) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })
  // What rain and dust do to concrete (5) and to painted sheet and plastic (6), each copy its own way.
  const weather = `
    if (vPart > 4.5) {
      vec3 face = abs(vFace);
      bool level = face.y > 0.7;
      vec2 at = level ? vSpot.xz : vec2(face.x > face.z ? vSpot.z : vSpot.x, vSpot.y);
      vec2 own = at + vCopy;
      float wall = vPart < 5.5 ? 1.0 : 0.45, pixel = max(fwidth(at.x), fwidth(at.y));
      float blotch = noise(own * 0.9) * 0.65 + mix(0.5, noise(own * 3.7), clamp(1.4 - pixel * 3.0, 0.0, 1.0)) * 0.35;
      float dirt = 0.42 * (blotch - 0.42);
      if (!level) {
        float run = noise(vec2(own.x * 5.0, own.y * 0.35)) * noise(vec2(own.x * 1.6, 3.0));
        dirt += mix(0.12, run, clamp(1.5 - pixel * 4.0, 0.0, 1.0)) * 0.7 + 0.34 * exp(-vSpot.y * 3.0);
      }
      diffuseColor.rgb *= 1.0 - wall * clamp(dirt, -0.12, 0.6) * vec3(0.92, 1.0, 1.1);
    }`
  material.onBeforeCompile = shader => {
    opensUp(shader)
    shader.uniforms.time = time
    shader.vertexShader = `attribute float part;\nvarying float vPart;\nvarying vec3 vSpot;\nvarying vec3 vFace;\nvarying vec2 vCopy;\nuniform float time;\n${shader.vertexShader}`
      // Only `paint` takes the colour of the copy.
      .replace('#include <color_vertex>', `
        vPart = part;
        vColor = vec4(color, 1.0);
        #ifdef USE_BATCHING_COLOR
          if (part > 0.5 && part < 1.5) vColor.rgb = getBatchingColor(getIndirectIndex(gl_DrawID)).rgb;
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSpot = position;
        vFace = normal;
        vCopy = batchingMatrix[3].xz * 0.37;
        if (part > 3.5 && part < 4.5) {
          vec3 root = batchingMatrix[3].xyz;
          float sway = sin(time * 1.3 + root.x * 0.21 + root.z * 0.17) + 0.5 * sin(time * 2.9 + root.z * 0.4 + position.y);
          transformed.xz += vec2(0.7, 0.5) * sway * 0.006 * max(0.0, position.y - 1.5);
        }`)
    shader.fragmentShader = `varying float vPart;\nvarying vec3 vSpot;\nvarying vec3 vFace;\nvarying vec2 vCopy;\n${GLSL}${shader.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>\n${weather}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPart > 0.5 && vPart < 1.5 ? 0.42 : vPart > 1.5 && vPart < 2.5 ? 0.08 : roughness;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vPart > 2.5 && vPart < 3.5) totalEmissiveRadiance += vec3(1.0, 0.66, 0.34) * 1.6;
        // Light that comes through the leaves.
        if (vPart > 3.5 && vPart < 4.5) totalEmissiveRadiance += diffuseColor.rgb * vec3(0.16, 0.15, 0.06);`)
  }
  return material
}

const UP = new THREE.Vector3(0, 1, 0)
const FAR = 110 // metres of the city
const LOOKS = 24 // frames it takes to look at every copy once

/**
 * Many copies of the props as one mesh; those out of sight are skipped one by one. Copies too
 * small to see are not drawn, and NAME_far takes the place of NAME where nobody can tell.
 */
export class Crowd {
  constructor(props, material, room) {
    this.props = props
    this.ids = new Map()
    this.copies = []
    const used = [...props.values()].reduce((sum, geometry) => sum + geometry.attributes.position.count, 0)
    this.mesh = new THREE.BatchedMesh(room, used, 0, material)
    this.mesh.sortObjects = false
    this.mesh.receiveShadow = true
    this._matrix = new THREE.Matrix4()
    this._turn = new THREE.Quaternion()
    this._at = new THREE.Vector3()
    this._size = new THREE.Vector3()
  }

  /** `at` in metres of the city, `turn` in degrees to the left of x. Returns the copy, for move(). */
  add(name, { at, turn = 0, size = 1, color }) {
    const { id, far, reach } = this._shape(name), copy = this.mesh.addInstance(id)
    this.move(copy, at, turn, size)
    if (color) this.mesh.setColorAt(copy, color)
    this.copies[copy] = { x: at[0], y: at[1], z: at[2] ?? 0, id, far, reach: (reach * size) ** 2, near: true, seen: true }
    return copy
  }

  _shape(name) {
    if (!this.ids.has(name)) {
      const geometry = this.props.get(name), distant = this.props.get(`${name}_far`)
      if (!geometry) throw new Error(`there is no ${name}`)
      geometry.computeBoundingSphere()
      this.ids.set(name, {
        id: this.mesh.addGeometry(geometry), far: distant ? this.mesh.addGeometry(distant) : null, reach: geometry.boundingSphere.radius * 190,
      })
    }
    return this.ids.get(name)
  }

  /** Call once per frame with the camera, in metres of the city. A few copies are looked at each time. */
  look(x, y, z) {
    this._turnOf = ((this._turnOf ?? -1) + 1) % LOOKS
    for (let i = this._turnOf; i < this.copies.length; i += LOOKS) this._judge(i, x, y, z)
  }

  _judge(i, x, y, z) {
    const copy = this.copies[i], away = (copy.x - x) ** 2 + (copy.y - y) ** 2 + (copy.z - z) ** 2
    // A little slack both ways, or a copy at the limit would flicker.
    const seen = away < copy.reach * (copy.seen ? 1.1 : 1), near = away < FAR ** 2 * (copy.near ? 1.1 : 1)
    if (seen !== copy.seen) this.mesh.setVisibleAt(i, copy.seen = seen)
    if (copy.far !== null && near !== copy.near) this.mesh.setGeometryIdAt(i, (copy.near = near) ? copy.id : copy.far)
  }

  move(copy, [x, y, z = 0], turn, size = 1) {
    this._turn.setFromAxisAngle(UP, turn * Math.PI / 180)
    this.mesh.setMatrixAt(copy, this._matrix.compose(this._at.set(-y, z, -x), this._turn, this._size.setScalar(size)))
  }
}
