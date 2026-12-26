// Packs the things that stand and drive in the city into sim/props.glb. They are modelled in
// code: the vehicles in tools/props/vehicles.py, everything else in one .sculta script each,
// for Sculta (https://github.com/wrong-nebula/sculta):
//
//   SCULTA=path/to/sculta node tools/props.mjs
//
// The result is a plain GLB with one node per thing and one primitive per material, made small:
// flat colours, no normals, corners shared.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Matrix4, Quaternion, Vector3 } from 'three'

const here = fileURLToPath(new URL('.', import.meta.url))
const scripts = join(here, 'props')
const sculta = process.env.SCULTA ?? 'sculta'

const COMPONENTS = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }

function readGlb(bytes) {
  const size = bytes.readUInt32LE(12)
  return { json: JSON.parse(bytes.subarray(20, 20 + size)), bin: bytes.subarray(28 + size) }
}

function values({ json, bin }, index) {
  const { bufferView, byteOffset = 0, componentType, count, type } = json.accessors[index]
  const view = json.bufferViews[bufferView], Type = COMPONENTS[componentType], width = { SCALAR: 1, VEC3: 3 }[type]
  if (view.byteStride && view.byteStride !== width * Type.BYTES_PER_ELEMENT) throw new Error('interleaved buffers are not read here')
  const from = (view.byteOffset ?? 0) + byteOffset
  return new Type(bin.buffer.slice(bin.byteOffset + from, bin.byteOffset + from + count * width * Type.BYTES_PER_ELEMENT))
}

/** Triangles of a file by material: name -> { color, roughness, corners: [x, y, z, ...] }. */
function byMaterial(glb) {
  const parts = new Map(), { json } = glb
  const visit = (index, above) => {
    const { mesh, matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1], children = [] } = json.nodes[index]
    const own = matrix ? new Matrix4().fromArray(matrix)
      : new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale))
    const world = above.clone().multiply(own)
    for (const { attributes, indices, material } of mesh === undefined ? [] : json.meshes[mesh].primitives) {
      const { name = 'plain', pbrMetallicRoughness: { baseColorFactor = [1, 1, 1], roughnessFactor = 1 } = {} } = json.materials?.[material] ?? {}
      if (!parts.has(name)) parts.set(name, { color: baseColorFactor.slice(0, 3), roughness: roughnessFactor, corners: [] })
      const at = values(glb, attributes.POSITION), flip = world.determinant() < 0
      const order = indices === undefined ? at.map((_, i) => i).slice(0, at.length / 3) : values(glb, indices)
      for (let i = 0; i < order.length; i += 3) {
        for (const k of flip ? [0, 2, 1] : [0, 1, 2]) {
          parts.get(name).corners.push(...new Vector3().fromArray(at, order[i + k] * 3).applyMatrix4(world))
        }
      }
    }
    for (const child of children) visit(child, world)
  }
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, new Matrix4())
  return parts
}

/** Corners in the same place become one, and triangles without area go. */
function weld(corners) {
  const known = new Map(), position = [], index = []
  for (let i = 0; i < corners.length; i += 9) {
    const triangle = [0, 3, 6].map(k => {
      const p = corners.slice(i + k, i + k + 3).map(v => Math.round(v * 1000) / 1000), key = p.join()
      if (!known.has(key)) {
        known.set(key, position.length / 3)
        position.push(...p)
      }
      return known.get(key)
    })
    if (new Set(triangle).size === 3) index.push(...triangle)
  }
  return { position, index }
}

const json = {
  asset: { version: '2.0', generator: 'aeroglove tools/props.mjs' },
  scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
}
const chunks = []

function store(array, type, target) {
  const bytes = Buffer.from(array.buffer), padded = Buffer.concat([bytes, Buffer.alloc(-bytes.length & 3)])
  const accessor = {
    bufferView: json.bufferViews.push({ buffer: 0, byteOffset: json.buffers[0].byteLength, byteLength: bytes.length, target }) - 1,
    componentType: array instanceof Float32Array ? 5126 : 5123, count: type === 'VEC3' ? array.length / 3 : array.length, type,
  }
  if (type === 'VEC3') {
    const axis = k => array.filter((_, i) => i % 3 === k)
    accessor.min = [0, 1, 2].map(k => Math.min(...axis(k)))
    accessor.max = [0, 1, 2].map(k => Math.max(...axis(k)))
  }
  json.buffers[0].byteLength += padded.length
  chunks.push(padded)
  return json.accessors.push(accessor) - 1
}

/** `parts` as from byMaterial(). */
function pack(name, parts) {
  let triangles = 0
  const primitives = [...parts].map(([material, { color, roughness, corners }]) => {
    const { position, index } = weld(corners)
    triangles += index.length / 3
    return {
      attributes: { POSITION: store(new Float32Array(position), 'VEC3', 34962) },
      indices: store(new Uint16Array(index), 'SCALAR', 34963),
      material: json.materials.push({ name: material, pbrMetallicRoughness: { baseColorFactor: [...color.map(v => +v.toFixed(4)), 1], metallicFactor: 0, roughnessFactor: +roughness.toFixed(2) } }) - 1,
    }
  })
  json.scenes[0].nodes.push(json.nodes.push({ name, mesh: json.meshes.push({ name, primitives }) - 1 }) - 1)
  console.log(name.padEnd(14), String(triangles).padStart(5), 'triangles')
}

const vehicles = JSON.parse(execFileSync('python3', [join(scripts, 'vehicles.py')], { maxBuffer: 1 << 26 }))
for (const parts of Object.values(vehicles)) {
  // z is up there and y is up in a GLB.
  for (const part of Object.values(parts)) part.corners = part.corners.map((v, i, all) => [v, all[i + 1], -all[i - 1]][i % 3])
}
for (const [name, parts] of Object.entries(vehicles)) pack(name, Object.entries(parts))

const work = mkdtempSync(join(tmpdir(), 'props-'))
try {
  for (const file of readdirSync(scripts).filter(name => name.endsWith('.sculta')).sort()) {
    const name = file.replace('.sculta', ''), out = join(work, `${name}.glb`)
    execFileSync(sculta, ['eval', '--strict', '--scene', '--out', out], { input: readFileSync(join(scripts, file)), stdio: ['pipe', 'ignore', 'inherit'] })
    pack(name, byMaterial(readGlb(readFileSync(out))))
  }
} finally {
  rmSync(work, { recursive: true })
}

let head = Buffer.from(JSON.stringify(json))
head = Buffer.concat([head, Buffer.alloc(-head.length & 3, ' ')])
const bin = Buffer.concat(chunks)
const frame = (size, kind) => {
  const words = Buffer.alloc(8)
  words.writeUInt32LE(size, 0)
  words.write(kind, 4, 'latin1')
  return words
}
const start = Buffer.alloc(12)
start.write('glTF', 0, 'latin1')
start.writeUInt32LE(2, 4)
start.writeUInt32LE(28 + head.length + bin.length, 8)
writeFileSync(join(here, '../sim/props.glb'), Buffer.concat([start, frame(head.length, 'JSON'), head, frame(bin.length, 'BIN\0'), bin]))
console.log(`${json.nodes.length} things, ${((28 + head.length + bin.length) / 1024).toFixed(0)} KB`)
