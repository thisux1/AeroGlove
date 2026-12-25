import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

const CYAN = 0x38bdf8
const DRONE_SCALE = 3.2 // a 10 cm drone would be a speck in an 8 m room
const ROOM = 8

// World axes (x forward, y left, z up) to three.js axes (x right, y up, z backward).
const toScene = ([x, y, z], out) => out.set(-y, z, -x)
const toSceneQuaternion = ([w, x, y, z], out) => out.set(-y, z, -x, w)

const material = (color, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15, ...extra })

function mesh(geometry, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, mat)
  m.position.set(x, y, z)
  m.castShadow = true
  return m
}

function light(scene, shadows) {
  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x0b1220, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 2.4)
  sun.position.set(2.5, 6, 3)
  if (shadows) {
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 14 })
  }
  scene.add(sun)
}

function buildDrone() {
  const drone = new THREE.Group()
  const frame = material(0x1e293b)
  drone.add(mesh(new THREE.BoxGeometry(0.036, 0.012, 0.052), frame))
  drone.add(mesh(new THREE.BoxGeometry(0.022, 0.009, 0.034), material(0xe2e8f0), 0, -0.01, 0))
  for (const angle of [Math.PI / 4, -Math.PI / 4]) {
    const arm = mesh(new THREE.BoxGeometry(0.112, 0.005, 0.009), frame)
    arm.rotation.y = angle
    drone.add(arm)
  }
  // Same order as quad.py: front left, front right, rear right, rear left.
  const props = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz], i) => {
    const front = sz < 0
    const x = sx * 0.04, z = sz * 0.04
    drone.add(mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.016, 16), material(0x94a3b8), x, 0.003, z))
    drone.add(mesh(new THREE.SphereGeometry(0.0035, 12, 8),
      new THREE.MeshBasicMaterial({ color: front ? CYAN : 0xef4444 }), x, -0.007, z))
    const prop = new THREE.Group()
    prop.position.set(x, 0.013, z)
    prop.add(mesh(new THREE.BoxGeometry(0.05, 0.001, 0.005), material(front ? CYAN : 0xcbd5e1)))
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.026, 32),
      new THREE.MeshBasicMaterial({ color: front ? CYAN : 0xcbd5e1, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }))
    disc.rotation.x = -Math.PI / 2
    prop.add(disc)
    prop.userData = { disc, spin: i % 2 ? 1 : -1 }
    drone.add(prop)
    return prop
  })
  drone.scale.setScalar(DRONE_SCALE)
  return { drone, props }
}

export function createFlightView(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.shadowMap.enabled = true
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x030712)
  scene.fog = new THREE.Fog(0x030712, 7, 16)
  light(scene, true)

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM, ROOM), material(0x0b1220, { roughness: 0.95 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)
  const grid = new THREE.GridHelper(ROOM, ROOM * 2, 0x1e3a52, 0x13233a)
  grid.position.y = 0.002
  scene.add(grid)

  const pad = new THREE.Group()
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.32, 64), new THREE.MeshBasicMaterial({ color: CYAN }))
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(new THREE.Shape([[-0.07, 0.4], [0.07, 0.4], [0, 0.52]].map(p => new THREE.Vector2(...p)))),
    new THREE.MeshBasicMaterial({ color: CYAN }))
  pad.add(ring, arrow)
  pad.rotation.x = -Math.PI / 2
  pad.position.y = 0.004
  scene.add(pad)

  const { drone, props } = buildDrone()
  scene.add(drone)

  // Height is hard to judge in a 3D view, so a thin line drops to the floor.
  const drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]),
    new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.45 }))
  scene.add(drop)

  const camera = new THREE.PerspectiveCamera(46, 1, 0.05, 40)
  camera.position.set(0, 1.55, 2.7)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.minDistance = 1
  controls.maxDistance = 7
  controls.maxPolarAngle = Math.PI / 2 - 0.05
  controls.target.set(0, 0.45, 0)

  const goal = new THREE.Vector3()
  const step = new THREE.Vector3()
  return {
    update(s, dt) {
      toScene(s.pos, drone.position)
      drone.position.y += 0.05
      toSceneQuaternion(s.q, drone.quaternion)
      s.motors.forEach((power, i) => {
        const { disc, spin } = props[i].userData
        props[i].rotation.y += spin * Math.min(power * 70, 45) * dt
        disc.material.opacity = Math.min(0.28, power * 0.5)
      })
      drop.position.set(drone.position.x, 0, drone.position.z)
      drop.scale.y = Math.max(0.001, drone.position.y - 0.05)

      goal.copy(drone.position)
      goal.y = 0.45 + drone.position.y * 0.45
      step.subVectors(goal, controls.target).multiplyScalar(1 - Math.exp(-3 * dt))
      controls.target.add(step)
      camera.position.add(step)
      controls.update()
      fit(renderer, camera, true)
      renderer.render(scene, camera)
    },
  }
}

function buildHand() {
  const hand = new THREE.Group()
  const fabric = material(0x334155, { roughness: 0.9, metalness: 0 })
  const capsule = (r, len, x, y, z) => {
    const m = mesh(new THREE.CapsuleGeometry(r, len, 6, 16), fabric, x, y, z)
    m.rotation.x = Math.PI / 2
    return m
  }
  const palm = mesh(new THREE.SphereGeometry(0.5, 32, 20), fabric)
  palm.scale.set(0.95, 0.34, 1.05)
  hand.add(palm)
  ;[[-0.33, 0.44], [-0.115, 0.56], [0.105, 0.5], [0.31, 0.34]].forEach(([x, len]) =>
    hand.add(capsule(0.1, len, x, 0, -0.5 - len / 2)))
  const thumb = capsule(0.11, 0.34, -0.56, -0.03, -0.12)
  thumb.rotation.z = -0.75
  hand.add(thumb)
  hand.add(mesh(new THREE.CylinderGeometry(0.31, 0.33, 0.24, 32), material(0x1e293b)).rotateX(Math.PI / 2).translateY(0.52))

  hand.add(mesh(new THREE.BoxGeometry(0.42, 0.05, 0.5), material(0x0c4a6e), 0, 0.19, 0.02))
  hand.add(mesh(new THREE.BoxGeometry(0.2, 0.05, 0.22), material(0xcbd5e1, { metalness: 0.6, roughness: 0.35 }), 0, 0.23, 0.1))
  hand.add(mesh(new THREE.BoxGeometry(0.13, 0.04, 0.1), material(0x7c3aed), 0, 0.225, -0.13))
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), new THREE.MeshBasicMaterial({ color: 0x475569 }))
  led.position.set(0.15, 0.23, -0.15)
  hand.add(led)
  return { hand, led }
}

export function createHandView(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new THREE.Scene()
  light(scene, false)
  const { hand, led } = buildHand()
  scene.add(hand)
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20)
  camera.position.set(0, 4.1, 1.9)
  camera.lookAt(0, 0, -0.22)
  const rad = Math.PI / 180
  hand.rotation.order = 'YXZ'
  return {
    update([roll, pitch, yaw], ledColor) {
      hand.rotation.set(-pitch * rad, yaw * rad, -roll * rad)
      led.material.color.set(ledColor)
      fit(renderer, camera)
      renderer.render(scene, camera)
    },
  }
}

function fit(renderer, camera, shifted = false) {
  const { clientWidth: w, clientHeight: h } = renderer.domElement
  const ratio = Math.min(devicePixelRatio, 2)
  const size = renderer.getSize(new THREE.Vector2())
  if (size.x === w && size.y === h && renderer.getPixelRatio() === ratio) return
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  // On wide screens the controls cover the lower left, so aim the picture at the free area.
  if (shifted && w > 800) camera.setViewOffset(w, h, -w * 0.15, h * 0.1, w, h)
  else camera.clearViewOffset()
  camera.updateProjectionMatrix()
}
