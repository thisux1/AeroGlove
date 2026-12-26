// The two things in the pilot's hands, built from their real measures, in metres: the pyDrone
// (65 mm between motors, 130 mm across the guard) and the glove.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const BLACK = '#1d1d1f', BLUE = '#3f9fcb', FOIL = '#c3c6c6', STEEL = '#b9b4aa', CREAM = '#e4dcc9'

/** Parts painted one by one and drawn together, one draw call for each kind of surface. */
class Kit {
  constructor() {
    this.kinds = new Map()
  }

  add(kind, color, geometry, { at = [0, 0, 0], turn = [0, 0, 0] } = {}) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry
    part.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(...at))
    const { r, g, b } = new THREE.Color(color), count = part.attributes.position.count
    part.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => [r, g, b][i % 3]), 3))
    for (const name of Object.keys(part.attributes)) if (!['position', 'normal', 'color'].includes(name)) part.deleteAttribute(name)
    if (!this.kinds.has(kind)) this.kinds.set(kind, [])
    this.kinds.get(kind).push(part)
    return this
  }

  build(group, materials) {
    for (const [kind, parts] of this.kinds) {
      const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, ...materials[kind] }))
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    }
    return group
  }
}

const box = (x, y, z) => new THREE.BoxGeometry(x, y, z)
const rod = (top, bottom, height, sides = 16, open = false) => new THREE.CylinderGeometry(top, bottom, height, sides, 1, open)
const wire = (points, radius) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 16, radius, 6)

/** A flat outline with softened edges, lying down with its top at y = 0. */
function plate(shape, thick, bevel) {
  return new THREE.ExtrudeGeometry(shape, { depth: thick - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 10 })
    .rotateX(-Math.PI / 2).translate(0, bevel - thick, 0)
}

function softSpot(inner = 0) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d'), fade = ctx.createRadialGradient(32, 32, inner, 32, 32, 32)
  fade.addColorStop(0, '#fff')
  fade.addColorStop(0.25, 'rgba(255,255,255,0.45)')
  fade.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(canvas)
}

// ---------------------------------------------------------------- Drone

const MOTOR = 0.0325
const BLADE = 0.0245
// Same order as quad.py: front left, front right, rear right, rear left. The nose is at -z.
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
// Lamps of the board, in the corners and colours that it really has.
const LAMPS = { link: [-1, -1, 0x53d18a], charge: [1, -1, 0xe2b34a], power: [1, 1, 0xe0573f], ready: [-1, 1, 0x4f8dff] }

/** One blade, wide in the middle and flatter towards the tip. */
function blade(way) {
  const steps = 12, position = [], index = []
  for (let i = 0; i <= steps; i++) {
    const s = i / steps, reach = 0.0018 + s * (BLADE - 0.0018)
    const chord = 0.0085 * Math.sin(Math.PI * Math.min(1, 0.16 + s * 0.8)) ** 0.7 * (s > 0.96 ? 0.55 : 1)
    const pitch = way * (0.62 - 0.4 * s)
    for (const side of [-0.38, 0.62]) position.push(reach, -side * chord * Math.sin(pitch), side * chord * Math.cos(pitch) * way)
    if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** What the eye makes of two blades that are too fast: darker where they spend more time. */
function blur() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  const sweep = ctx.createConicGradient(0, 128, 128)
  for (let k = 0; k <= 8; k++) sweep.addColorStop(k / 8, `rgba(255,255,255,${k % 4 === 0 ? 1 : k % 2 ? 0.55 : 0.42})`)
  ctx.fillStyle = sweep
  ctx.beginPath()
  ctx.arc(128, 128, 126, 0, 7)
  ctx.fill()
  ctx.globalCompositeOperation = 'destination-in'
  const fade = ctx.createRadialGradient(128, 128, 8, 128, 128, 127)
  for (const [at, alpha] of [[0, 1], [0.2, 0.62], [0.75, 0.5], [0.93, 0.62], [0.97, 0.3], [1, 0]]) fade.addColorStop(at, `rgba(255,255,255,${alpha})`)
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 256, 256)
  return new THREE.CanvasTexture(canvas)
}

function guard() {
  const middle = [], ring = MOTOR, from = -68, to = 158
  for (let k = 0; k < 4; k++) {
    for (let a = from; a <= to; a += 5.65) {
      const turn = (a + 90 * k) * Math.PI / 180, center = (45 + 90 * k) * Math.PI / 180
      middle.push(new THREE.Vector2(MOTOR * Math.SQRT2 * Math.cos(center) + ring * Math.cos(turn), MOTOR * Math.SQRT2 * Math.sin(center) + ring * Math.sin(turn)))
    }
  }
  const edge = side => middle.map((p, i) => {
    const way = middle[(i + 1) % middle.length].clone().sub(middle.at(i - 1)).normalize()
    return new THREE.Vector2(p.x + way.y * side, p.y - way.x * side)
  })
  const shape = new THREE.Shape().setFromPoints(edge(0.0007))
  shape.holes.push(new THREE.Path().setFromPoints(edge(-0.0007)))
  return plate(shape, 0.0046, 0.0004)
}

export function buildDrone() {
  const drone = new THREE.Group(), kit = new Kit()

  const cut = 0.0125, half = 0.0215
  const board = new THREE.Shape([[-cut, -half], [cut, -half], [half, -cut], [half, cut], [cut, half], [-cut, half], [-half, cut], [-half, -cut]].map(p => new THREE.Vector2(...p)))
  kit.add('plastic', BLACK, plate(board, 0.0016, 0.0002), { at: [0, 0.0008, 0] })
  kit.add('metal', STEEL, box(0.0155, 0.0028, 0.0175), { at: [0, 0.0022, 0.0075] }) // ESP32-S3
  kit.add('metal', STEEL, box(0.0088, 0.0032, 0.0072), { at: [0, 0.0024, -0.0185] }) // USB-C, at the nose
  for (const x of [-0.0175, 0.0175]) kit.add('plastic', '#2b2b2d', box(0.0024, 0.0085, 0.018), { at: [x * 0.68, 0.0048, 0] }) // pin rows that hold the battery
  for (const z of [-0.0045, 0.0045]) { // buttons
    kit.add('metal', STEEL, box(0.0034, 0.0014, 0.0034), { at: [0.0175, 0.0015, z] })
    kit.add('plastic', CREAM, rod(0.0009, 0.0009, 0.001, 10), { at: [0.0175, 0.0026, z] })
  }

  // Battery under its strap, with the lead that goes round to the board
  kit.add('foil', FOIL, new THREE.CapsuleGeometry(0.0036, 0.0165, 4, 10).rotateZ(Math.PI / 2).scale(1, 1, 5.1), { at: [0, 0.0098, 0.001] })
  kit.add('foil', '#a9adae', box(0.0165, 0.0045, 0.0045), { at: [0, 0.0098, 0.0205] })
  for (const z of [-0.007, 0, 0.007]) kit.add('plastic', BLACK, box(0.027, 0.0013, z ? 0.0034 : 0.0022), { at: [0, 0.0141, z] })
  for (const x of [-0.0122, 0.0122]) kit.add('plastic', BLACK, box(0.0034, 0.0014, 0.0176), { at: [x, 0.0141, 0] })
  kit.add('plastic', '#a8342b', wire([[0.004, 0.0105, 0.022], [0.012, 0.0125, 0.027], [0.0205, 0.009, 0.018], [0.0185, 0.002, 0.009]], 0.0007))
  kit.add('plastic', BLACK, wire([[0.0025, 0.0105, 0.022], [0.012, 0.0112, 0.0288], [0.0222, 0.0078, 0.018], [0.0195, 0.002, 0.0075]], 0.0007))

  for (const [sx, sz] of CORNERS) {
    const x = sx * MOTOR, z = sz * MOTOR, out = Math.atan2(-sz, sx)
    kit.add('plastic', BLUE, box(0.027, 0.0036, 0.0066), { at: [x * 0.63, -0.0018, z * 0.63], turn: [0, out, 0] })
    kit.add('plastic', BLACK, box(0.0125, 0.0004, 0.0042), { at: [x * 0.64, 0.0003, z * 0.64], turn: [0, out, 0] })
    kit.add('plastic', BLUE, rod(0.0053, 0.0053, 0.011, 20), { at: [x, -0.0035, z] })
    kit.add('metal', STEEL, rod(0.0043, 0.0043, 0.0045, 20), { at: [x, 0.0041, z] })
    kit.add('metal', '#6f6a62', rod(0.0008, 0.0008, 0.005, 8), { at: [x, 0.0082, z] })
    for (const turn of [-0.8, 0, 0.8]) { // feet
      const a = out + turn
      kit.add('plastic', BLUE, box(0.0045, 0.0105, 0.0012), { at: [x + 0.0062 * Math.cos(a), -0.0088, z - 0.0062 * Math.sin(a)], turn: [0, a, 0] })
    }
    for (const turn of [-1.9, 0, 1.9]) { // spokes of the guard
      const a = out + turn
      kit.add('plastic', BLACK, box(MOTOR - 0.0045, 0.0013, 0.0012), { at: [x + (MOTOR / 2 + 0.002) * Math.cos(a), 0.0022, z - (MOTOR / 2 + 0.002) * Math.sin(a)], turn: [0, a, 0] })
    }
  }
  kit.add('plastic', BLACK, guard(), { at: [0, 0.0045, 0] })
  kit.build(drone, {
    plastic: { roughness: 0.42, metalness: 0 }, metal: { roughness: 0.32, metalness: 0.85 }, foil: { roughness: 0.34, metalness: 0.55 },
  })

  const bladeShape = [1, -1].map(way => mergeGeometries([blade(way), blade(way).rotateY(Math.PI), rod(0.0021, 0.0024, 0.0032, 12).deleteAttribute('uv')]))
  const plastic = new THREE.MeshStandardMaterial({ color: BLACK, roughness: 0.35, side: THREE.DoubleSide })
  const blurred = blur()
  const props = CORNERS.map(([sx, sz], i) => {
    const spin = i % 2 ? 1 : -1
    const prop = new THREE.Group()
    prop.position.set(sx * MOTOR, 0.0105, sz * MOTOR)
    prop.rotation.y = i * 1.1 + 0.4
    const wings = new THREE.Mesh(bladeShape[i % 2], plastic)
    wings.castShadow = true
    const disc = new THREE.Mesh(new THREE.CircleGeometry(BLADE, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
      color: 0x15140f, map: blurred, transparent: true, opacity: 0, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false }))
    disc.position.y = 0.0004
    prop.add(wings, disc)
    prop.userData = { disc, wings, spin }
    drone.add(prop)
    return prop
  })

  const glow = softSpot()
  const lamps = {}
  for (const [name, [sx, sz, color]] of Object.entries(LAMPS)) {
    const lamp = new THREE.Group()
    lamp.position.set(sx * 0.0163, 0.0016, sz * 0.0163)
    const bulb = new THREE.Mesh(box(0.0022, 0.0012, 0.0022), new THREE.MeshBasicMaterial({ color }))
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    halo.scale.setScalar(0.017)
    lamp.add(bulb, halo)
    drone.add(lamp)
    lamps[name] = on => {
      halo.visible = on
      bulb.material.color.setHex(on ? color : 0x2a2926)
    }
    lamps[name](name === 'power')
  }
  return { drone, props, lamps }
}

// ---------------------------------------------------------------- Glove

function knit() {
  const size = 64, data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = x / size * 16 * Math.PI, b = y / size * 16 * Math.PI
    data.set([128 + 70 * Math.sin(a + Math.sin(b)), 128 + 70 * Math.cos(b), 220, 255], (y * size + x) * 4)
  }
  const texture = new THREE.DataTexture(data, size, size)
  Object.assign(texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true })
  return texture
}

export function buildHand() {
  const hand = new THREE.Group()
  const relief = knit()
  relief.repeat.set(5, 5)
  const fabric = new THREE.MeshStandardMaterial({ color: 0x716a5e, roughness: 0.95, normalMap: relief, normalScale: new THREE.Vector2(0.5, 0.5) })
  const leather = new THREE.MeshStandardMaterial({ color: 0x4a443b, roughness: 0.7 })
  const put = (geometry, material, at, turn = [0, 0, 0], scale = [1, 1, 1]) => {
    const part = new THREE.Mesh(geometry, material)
    part.position.set(...at)
    part.rotation.set(...turn)
    part.scale.set(...scale)
    hand.add(part)
    return part
  }

  put(new THREE.SphereGeometry(0.5, 40, 24), fabric, [0, 0, 0.02], [0, 0, 0], [0.94, 0.36, 1.06])
  put(new THREE.SphereGeometry(0.42, 32, 16), fabric, [0, 0.02, -0.26], [0, 0, 0], [1.02, 0.36, 0.62])
  // Each finger in three pieces, bent a little: nobody holds a hand flat.
  for (const [x, spread, lengths, r] of [
    [-0.32, 0.1, [0.25, 0.17, 0.12], 0.098], [-0.11, 0.03, [0.29, 0.2, 0.13], 0.102], [0.1, -0.03, [0.27, 0.19, 0.12], 0.098], [0.295, -0.12, [0.2, 0.14, 0.1], 0.086],
  ]) {
    let bend = 0.06
    const at = new THREE.Vector3(x, 0.02, -0.44 + Math.abs(x) * 0.22), way = new THREE.Vector3()
    lengths.forEach((length, k) => {
      way.set(-Math.sin(spread), -Math.sin(bend), -Math.cos(bend)).normalize()
      const middle = at.clone().addScaledVector(way, length / 2)
      const part = put(new THREE.CapsuleGeometry(r * (1 - k * 0.07), length, 8, 18), k === 2 ? leather : fabric, middle.toArray())
      part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way)
      at.addScaledVector(way, length)
      bend += 0.17
    })
  }
  const thumb = [[-0.36, -0.03, 0.1], [-0.56, -0.06, -0.08], [-0.69, -0.09, -0.3], [-0.74, -0.11, -0.46]].map(p => new THREE.Vector3(...p))
  thumb.slice(1).forEach((end, k) => {
    const start = thumb[k], way = end.clone().sub(start)
    const part = put(new THREE.CapsuleGeometry(0.125 - k * 0.012, way.length(), 8, 18), k === 2 ? leather : fabric, start.clone().lerp(end, 0.5).toArray())
    part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize())
  })
  // Cuff, in ribs, and its strap
  for (let k = 0; k < 6; k++) put(new THREE.TorusGeometry(0.3 + k * 0.006, 0.042, 10, 36), leather, [0, -0.01, 0.52 + k * 0.058], [0, 0, 0], [1.06, 0.72, 1])
  put(rod(0.36, 0.36, 0.1, 36, true).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4f6653, roughness: 0.8, side: THREE.DoubleSide }), [0, -0.01, 0.67], [0, 0, 0], [1.06, 0.74, 1])

  // The electronics: controller, sensor and battery, on a printed tray
  const kit = new Kit(), top = 0.2
  const tray = new THREE.Shape(), [w, l, r] = [0.27, 0.36, 0.05]
  tray.moveTo(-w + r, -l).lineTo(w - r, -l).quadraticCurveTo(w, -l, w, -l + r).lineTo(w, l - r).quadraticCurveTo(w, l, w - r, l).lineTo(-w + r, l).quadraticCurveTo(-w, l, -w, l - r).lineTo(-w, -l + r).quadraticCurveTo(-w, -l, -w + r, -l)
  kit.add('plastic', '#4f6653', plate(tray, 0.07, 0.012), { at: [0, top, 0.04] })
  kit.add('plastic', BLACK, box(0.27, 0.025, 0.5), { at: [-0.08, top + 0.03, 0.04] })
  kit.add('metal', STEEL, box(0.17, 0.035, 0.19), { at: [-0.08, top + 0.058, -0.06] })
  kit.add('metal', STEEL, box(0.09, 0.045, 0.08), { at: [-0.08, top + 0.06, 0.27] })
  for (const x of [-0.13, -0.03]) kit.add('metal', '#d8cfba', box(0.034, 0.02, 0.034), { at: [x, top + 0.05, 0.16] })
  for (const x of [-0.2, 0.04]) kit.add('metal', '#a98d4f', box(0.018, 0.012, 0.44), { at: [x, top + 0.045, 0.04] })
  kit.add('plastic', '#2f5f86', box(0.14, 0.022, 0.2), { at: [0.17, top + 0.03, -0.17] }) // GY-91
  kit.add('plastic', BLACK, box(0.04, 0.016, 0.04), { at: [0.17, top + 0.048, -0.19] })
  kit.add('metal', STEEL, box(0.026, 0.014, 0.034), { at: [0.17, top + 0.047, -0.12] })
  kit.add('foil', FOIL, box(0.15, 0.06, 0.28), { at: [0.17, top + 0.032, 0.17] })
  for (const [k, color] of ['#a8342b', BLACK, '#d8cfba', '#4f6653'].entries()) {
    const z = -0.24 + k * 0.045
    kit.add('plastic', color, wire([[0.04, top + 0.05, z + 0.08], [0.075, top + 0.1, z + 0.05], [0.115, top + 0.05, z]], 0.008))
  }
  kit.build(hand, { plastic: { roughness: 0.5 }, metal: { roughness: 0.35, metalness: 0.7 }, foil: { roughness: 0.4, metalness: 0.4 } })

  const led = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 8), new THREE.MeshBasicMaterial({ color: 0x6f685b }))
  led.position.set(-0.17, top + 0.052, -0.19)
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: softSpot(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
  halo.scale.setScalar(0.2)
  led.add(halo)
  hand.add(led)
  return { hand, light: color => { led.material.color.set(color), halo.material.color.set(color) } }
}
