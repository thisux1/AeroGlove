// The place: an attic at dusk, at the drone's real scale. Everything wooden is one unit
// box, instanced, so the whole room costs a handful of draw calls on a phone.
import * as THREE from 'three'

const FLIGHT_AREA = 4 // half the width between the tapes, see ROOM in quad.py
// The walls and the roof are also in room.py, for the drone to see and to hit.
const HALF_WIDTH = 6
const KNEE_WALL = 1.6
const RIDGE = 6.6
const FAR = -7.2 // gable with the window, straight ahead at take-off
const BACK = 6
const LENGTH = BACK - FAR
const MIDDLE = (BACK + FAR) / 2
const WINDOW = { width: 2.8, bottom: 0.9, top: 3.3 }

const SLOPE = Math.atan2(RIDGE - KNEE_WALL, HALF_WIDTH)
const SLOPE_LENGTH = Math.hypot(RIDGE - KNEE_WALL, HALF_WIDTH)
const roofAt = x => RIDGE - Math.abs(x) * (RIDGE - KNEE_WALL) / HALF_WIDTH

function random(seed) {
  let s = seed
  return (low = 0, high = 1) => {
    s = (s * 16807) % 2147483647
    return low + (high - low) * s / 2147483647
  }
}

function grain() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  const rnd = random(7)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 512, 64)
  for (let i = 0; i < 150; i++) {
    const y = rnd(0, 64)
    ctx.strokeStyle = `rgba(40, 28, 16, ${rnd(0.03, 0.2)})`
    ctx.lineWidth = rnd(0.4, 1.6)
    ctx.beginPath()
    ctx.moveTo(rnd(-100, 300), y)
    ctx.bezierCurveTo(rnd(100, 300), y + rnd(-3, 3), rnd(200, 400), y + rnd(-3, 3), rnd(250, 620), y + rnd(-2, 2))
    ctx.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function dusk() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  const sky = ctx.createLinearGradient(0, 0, 0, 256)
  sky.addColorStop(0, '#8d9694')
  sky.addColorStop(0.5, '#d9c7a4')
  sky.addColorStop(0.72, '#f1d7a6')
  sky.addColorStop(1, '#c9a274')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 256, 256)
  // Rooftops and hills across the street.
  ctx.fillStyle = '#7f8076'
  ctx.beginPath()
  ctx.moveTo(0, 200)
  ctx.bezierCurveTo(60, 176, 120, 206, 170, 190)
  ctx.bezierCurveTo(200, 180, 236, 192, 256, 186)
  ctx.lineTo(256, 256)
  ctx.lineTo(0, 256)
  ctx.fill()
  ctx.fillStyle = '#4a4840'
  for (const [x, w, h] of [[-10, 70, 34], [52, 58, 22], [118, 80, 40], [190, 76, 28]]) {
    ctx.beginPath()
    ctx.moveTo(x, 256)
    ctx.lineTo(x, 256 - h)
    ctx.lineTo(x + w / 2, 256 - h - 16)
    ctx.lineTo(x + w, 256 - h)
    ctx.lineTo(x + w, 256)
    ctx.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function weave() {
  const canvas = document.createElement('canvas')
  canvas.width = 1536
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const rnd = random(21)
  ctx.scale(4, 4)
  ctx.fillStyle = '#7d7566'
  ctx.fillRect(0, 0, 384, 256)
  for (const [x, w, color] of [[14, 6, '#cfc5b0'], [28, 22, '#5f7360'], [56, 4, '#cfc5b0'], [324, 4, '#cfc5b0'], [334, 22, '#5f7360'], [364, 6, '#cfc5b0']]) {
    ctx.fillStyle = color
    ctx.fillRect(x, 0, w, 256)
  }
  for (let y = 0; y < 256; y += 0.75) {
    ctx.fillStyle = `rgba(${rnd() > 0.5 ? '255,245,225' : '20,16,10'}, ${rnd(0.03, 0.13)})`
    ctx.fillRect(0, y, 384, 0.5)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** Collects unit shapes and turns each list into one instanced mesh. */
class Pile {
  constructor() {
    this.items = []
  }

  add(position, size, color, rotation = [0, 0, 0]) {
    this.items.push({ position, size, color, rotation })
  }

  mesh(geometry, material, casts) {
    const mesh = new THREE.InstancedMesh(geometry, material, this.items.length)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    this.items.forEach((item, i) => {
      dummy.position.set(...item.position)
      const [rx, ry, rz, order = 'XYZ'] = item.rotation
      dummy.rotation.set(rx, ry, rz, order)
      dummy.scale.set(...item.size)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, color.set(item.color))
    })
    mesh.castShadow = casts
    mesh.receiveShadow = true
    return mesh
  }
}

export function buildAttic(scene) {
  const rnd = random(42)
  const boards = new Pile() // long side along local x, where the grain runs
  const solid = new Pile() // painted, cardboard, metal: no grain
  const round = new Pile()

  const tone = (hex, spread = 0.12) => new THREE.Color(hex).multiplyScalar(1 + rnd(-spread, spread))
  const alongZ = [0, Math.PI / 2, 0]
  const upright = [0, 0, Math.PI / 2]

  // Floor
  const plank = 0.19
  for (let x = -HALF_WIDTH + plank / 2; x < HALF_WIDTH; x += plank) {
    let z = FAR - rnd(0, 2)
    while (z < BACK) {
      const length = rnd(1.8, 3.4)
      boards.add([x, -0.02 + rnd(-0.0015, 0.0015), z + length / 2], [length - 0.006, 0.04, plank - 0.006], tone('#8a7a66', 0.17), alongZ)
      z += length
    }
  }

  // Knee walls, roof boards and rafters
  for (const side of [-1, 1]) {
    for (let y = 0.1; y < KNEE_WALL + 0.3; y += 0.2) {
      boards.add([side * HALF_WIDTH, y, MIDDLE], [LENGTH, 0.2, 0.04], tone('#7f766a', 0.1), alongZ)
    }
    const rows = 26
    for (let i = 0; i < rows; i++) {
      const s = (i + 0.5) / rows
      boards.add([side * HALF_WIDTH * s, RIDGE - (RIDGE - KNEE_WALL) * s + 0.14, MIDDLE],
        [LENGTH, 0.03, SLOPE_LENGTH / rows], tone('#746859', 0.14), [side * SLOPE, Math.PI / 2, 0, 'YXZ'])
    }
    for (let z = FAR + 0.5; z < BACK; z += 0.95) {
      boards.add([side * HALF_WIDTH / 2, (RIDGE + KNEE_WALL) / 2, z], [SLOPE_LENGTH, 0.2, 0.085], tone('#8a7458', 0.1), [0, 0, -side * SLOPE])
    }
  }
  boards.add([0, RIDGE - 0.12, MIDDLE], [LENGTH, 0.3, 0.13], tone('#8a6d48'), alongZ)
  for (let z = FAR + 1.45; z < BACK; z += 1.9) boards.add([0, 4.5, z], [5.1, 0.17, 0.07], tone('#8f724c', 0.1))

  // Gables, the far one around the window
  const board = 0.24
  for (let x = -HALF_WIDTH + board / 2; x < HALF_WIDTH; x += board) {
    const top = roofAt(x) + 0.3 // hidden behind the roof boards
    const wall = (from, to, z) => boards.add([x, (from + to) / 2, z], [to - from, board, 0.04], tone('#857c70', 0.1), upright)
    wall(0, top, BACK)
    if (Math.abs(x) < WINDOW.width / 2) {
      wall(0, WINDOW.bottom, FAR)
      wall(WINDOW.top, top, FAR)
    } else {
      wall(0, top, FAR)
    }
  }
  const paint = '#ddd5c4'
  const middle = (WINDOW.bottom + WINDOW.top) / 2, tall = WINDOW.top - WINDOW.bottom
  for (const x of [-1.5, -0.5, 0.5, 1.5]) solid.add([x * WINDOW.width / 3, middle, FAR + 0.02], [Math.abs(x) > 1 ? 0.1 : 0.05, tall, 0.09], paint)
  for (const y of [WINDOW.bottom, middle, WINDOW.top]) solid.add([0, y, FAR + 0.02], [WINDOW.width + 0.1, y === middle ? 0.05 : 0.1, 0.09], paint)
  solid.add([0, WINDOW.bottom - 0.06, FAR + 0.04], [WINDOW.width + 0.34, 0.04, 0.1], paint)
  const view = new THREE.Mesh(new THREE.PlaneGeometry(WINDOW.width, tall), new THREE.MeshBasicMaterial({ map: dusk(), fog: false }))
  view.position.set(0, middle, FAR - 0.05)
  scene.add(view)

  furnish({ boards, solid, round, tone, rnd })

  const wood = new THREE.MeshStandardMaterial({ map: grain(), roughness: 0.82 })
  const matte = new THREE.MeshStandardMaterial({ roughness: 0.75 })
  scene.add(
    boards.mesh(new THREE.BoxGeometry(), wood, true),
    solid.mesh(new THREE.BoxGeometry(), matte, true),
    round.mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 24), matte, true),
  )

  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 2.2), new THREE.MeshStandardMaterial({ map: weave(), roughness: 1 }))
  rug.rotation.x = -Math.PI / 2
  rug.position.y = 0.006
  rug.receiveShadow = true
  scene.add(rug, tape())
}

function tape() {
  const shape = new THREE.Shape()
  // Open towards the window: there the wall is the limit.
  const e = FLIGHT_AREA + 0.12, i = e - 0.035
  shape.moveTo(-e, -e).lineTo(e, -e).lineTo(e, -FAR).lineTo(i, -FAR).lineTo(i, -i).lineTo(-i, -i).lineTo(-i, -FAR).lineTo(-e, -FAR)
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({ color: '#cfc5b0', roughness: 0.9 }))
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 0.004
  mesh.receiveShadow = true
  return mesh
}

/** Lamp positions, for the lights in scene.js. */
export const LAMPS = [[-4.95, 1.75, 0.6], [4.9, 1.95, 3.4]]

function furnish({ boards, solid, round, tone, rnd }) {
  const upright = [0, 0, Math.PI / 2]
  const alongZ = [0, Math.PI / 2, 0]

  // Workbench under the left slope: where this drone was soldered.
  const x = -5.2
  for (let i = 0; i < 4; i++) boards.add([x - 0.3 + i * 0.2, 0.88, 0.6], [3, 0.045, 0.194], tone('#a5845a', 0.07), alongZ)
  for (const z of [-0.8, 2]) for (const dx of [-0.32, 0.32]) boards.add([x + dx, 0.43, z], [0.86, 0.07, 0.07], tone('#8a6d48'), upright)
  boards.add([x, 0.22, 0.6], [2.8, 0.03, 0.62], tone('#8a6d48'), alongZ)
  solid.add([x + 0.12, 0.907, 0.5], [0.46, 0.008, 0.8], '#46594a') // cutting mat
  solid.add([x + 0.1, 0.925, 0.4], [0.05, 0.02, 0.07], '#26241f')
  solid.add([x + 0.2, 0.92, 0.62], [0.03, 0.012, 0.05], '#d8cfba')
  solid.add([x - 0.18, 1.02, -0.35], [0.24, 0.22, 0.3], '#3a3732') // power supply
  solid.add([x - 0.055, 1.05, -0.35], [0.01, 0.07, 0.16], '#cbbf9f')
  for (let i = 0; i < 5; i++) solid.add([x - 0.26, 0.96, 1.15 + i * 0.13], [0.2, 0.12, 0.115], tone(i % 2 ? '#8c8371' : '#6a6357', 0.1))
  round.add([x + 0.2, 0.95, 1.55], [0.09, 0.1, 0.09], '#b9ae98') // mug
  round.add([x - 0.05, 0.94, 1.75], [0.12, 0.07, 0.12], '#565149') // solder reel
  for (let i = 0; i < 4; i++) solid.add([x, 0.32 + rnd(-0.03, 0.03), -0.45 + i * 0.7], [0.5, 0.2 + rnd(0, 0.08), 0.5], tone('#83735e', 0.12))
  round.add([x + 0.85, 0.52, 0.7], [0.36, 0.04, 0.36], '#94764f') // stool
  for (const [dx, dz] of [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]]) round.add([x + 0.85 + dx, 0.25, 0.7 + dz], [0.03, 0.5, 0.03], '#6d5637')

  // Lamps
  round.add([LAMPS[0][0] - 0.3, 1.33, LAMPS[0][2]], [0.02, 0.9, 0.02], '#2b2824')
  round.add([LAMPS[1][0], 0.95, LAMPS[1][2]], [0.03, 1.9, 0.03], '#2b2824')
  round.add([LAMPS[1][0], 0.015, LAMPS[1][2]], [0.34, 0.03, 0.34], '#2b2824')

  // Shelves on the right, books by the metre
  const s = 5.45
  for (const y of [0.05, 0.42, 0.79, 1.16]) boards.add([s, y, -0.2], [3.4, 0.03, 0.32], tone('#8a6d48', 0.08), alongZ)
  for (const z of [-1.9, -0.77, 0.36, 1.5]) boards.add([s, 0.6, z], [1.15, 0.32, 0.03], tone('#7c6242', 0.08), upright)
  const spines = ['#5d6b58', '#a3977f', '#6b4a3a', '#3f3b34', '#c9bea6', '#7d6a4e', '#54594f']
  for (const y of [0.065, 0.435, 0.805]) {
    let z = -1.86
    while (z < 1.4) {
      const thick = rnd(0.02, 0.055), high = rnd(0.2, 0.31)
      if (rnd() > 0.1) solid.add([s - 0.02, y + high / 2, z + thick / 2], [0.2, high, thick * 0.94], tone(spines[Math.floor(rnd(0, 7))], 0.15))
      z += rnd() > 0.93 ? 0.3 : thick
    }
  }
  round.add([s, 1.3, -1.4], [0.2, 0.24, 0.2], '#b9ae98')
  round.add([s, 1.26, -1.05], [0.13, 0.16, 0.13], '#5d6b58')

  // Moving boxes, a trunk and rolled rugs in the corners
  for (const [bx, y, z, size, turn] of [
    [4.95, 0.25, -5.2, 0.5, 0.2], [5.45, 0.22, -4.5, 0.44, -0.1], [4.98, 0.69, -5.15, 0.38, 0.5], [4.3, 0.19, -5.9, 0.38, 0.9],
    [-5.1, 0.27, -4.6, 0.54, -0.2], [-4.6, 0.2, -5.5, 0.4, 0.4], [-5.15, 0.71, -4.65, 0.34, 0.3],
  ]) {
    solid.add([bx, y, z], [size * 1.25, size, size], tone('#8b7b66', 0.1), [0, turn, 0])
    solid.add([bx, y + size / 2, z], [size * 1.26, 0.004, 0.06], '#c9bea6', [0, turn, 0])
  }
  solid.add([-5.2, 0.24, 3.7], [0.6, 0.48, 1.1], '#46594a')
  for (const z of [3.35, 4.05]) solid.add([-5.2, 0.24, z], [0.62, 0.5, 0.05], '#7d6a4e')
  for (const [i, color] of [[0, '#6b4a3a'], [1, '#a3977f'], [2, '#54594f']]) round.add([-4.4 + i * 0.27, 0.95, 5.65], [0.22, 1.9, 0.22], color, [0.16, 0, 0.04 * (i - 1)])

  // Ladder against the back gable
  for (const dx of [-0.22, 0.22]) boards.add([2.2 + dx, 1.7, 5.35], [3.6, 0.035, 0.08], tone('#a5845a'), [0.32, 0, Math.PI / 2])
  for (let i = 0; i < 10; i++) {
    const along = -1.5 + i * 0.33
    boards.add([2.2, 1.7 + along * Math.cos(0.32), 5.35 + along * Math.sin(0.32)], [0.42, 0.03, 0.05], tone('#a5845a'), [0.32, 0, 0])
  }
}
