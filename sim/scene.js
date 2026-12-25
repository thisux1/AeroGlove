import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildAttic, LAMPS } from './attic.js'
import { HOOPS, HOOP_RADIUS } from './course.js'

const BONE = 0xe4dcc9
const SAGE = 0x8fb492
const CHARCOAL = 0x26241f
const DRONE_SCALE = 1.5 // drawn a little larger than its 10 cm, or it gets lost on a phone
const REST_HEIGHT = 0.024
const RAD = Math.PI / 180

// World axes (x forward, y left, z up) to three.js axes (x right, y up, z backward).
const toScene = ([x, y, z], out) => out.set(-y, z, -x)
const toSceneQuaternion = ([w, x, y, z], out) => out.set(-y, z, -x, w)
// Same share of the way per second at any frame rate.
const ease = (rate, dt) => 1 - Math.exp(-rate * dt)

const material = (color, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, ...extra })

function mesh(geometry, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, mat)
  m.position.set(x, y, z)
  m.castShadow = true
  return m
}

// ---------------------------------------------------------------- Drone

function blade() {
  const shape = new THREE.Shape()
  shape.moveTo(0, -0.0015).quadraticCurveTo(0.01, -0.0042, 0.025, -0.0012)
    .lineTo(0.025, 0.001).quadraticCurveTo(0.012, 0.0028, 0, 0.0015)
  return new THREE.ExtrudeGeometry(shape, { depth: 0.0006, bevelEnabled: false })
}

function buildDrone() {
  const drone = new THREE.Group()
  const board = material(0x4b6150, { roughness: 0.8, metalness: 0 })
  const black = material(CHARCOAL, { roughness: 0.8 })
  const metal = material(0xb5ad9b, { metalness: 0.7, roughness: 0.35 })
  drone.add(mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.0018, 6), board))
  for (const angle of [Math.PI / 4, -Math.PI / 4]) {
    const arm = mesh(new THREE.BoxGeometry(0.113, 0.0018, 0.0095), board)
    arm.rotation.y = angle
    drone.add(arm)
  }
  drone.add(mesh(new THREE.BoxGeometry(0.012, 0.003, 0.014), metal, 0, 0.0025, 0.002)) // ESP32 can
  drone.add(mesh(new THREE.BoxGeometry(0.005, 0.0015, 0.005), black, 0.009, 0.0018, -0.007))
  drone.add(mesh(new THREE.BoxGeometry(0.021, 0.008, 0.036), material(BONE, { roughness: 0.7 }), 0, -0.0055, 0)) // battery
  drone.add(mesh(new THREE.BoxGeometry(0.0225, 0.0092, 0.006), black, 0, -0.0055, 0))
  drone.add(mesh(new THREE.BoxGeometry(0.008, 0.007, 0.005), black, 0, 0.003, -0.02)) // camera
  const lens = mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.002, 16), metal, 0, 0.003, -0.0232)
  lens.rotation.x = Math.PI / 2
  drone.add(lens)

  const bladeShape = blade()
  // Same order as quad.py: front left, front right, rear right, rear left.
  const props = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz], i) => {
    const front = sz < 0
    const x = sx * 0.04, z = sz * 0.04
    drone.add(mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.017, 16), metal, x, 0.001, z))
    drone.add(mesh(new THREE.CylinderGeometry(0.0034, 0.0044, 0.004, 12),
      new THREE.MeshBasicMaterial({ color: front ? 0xfff1d0 : 0xb4543c }), x, -0.009, z))
    const prop = new THREE.Group()
    prop.position.set(x, 0.0112, z)
    const plastic = material(front ? BONE : 0x6f685b, { side: THREE.DoubleSide })
    for (const turn of [0, Math.PI]) {
      const wing = new THREE.Mesh(bladeShape, plastic)
      wing.rotation.set(-Math.PI / 2, 0, turn)
      prop.add(wing)
    }
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.0255, 40), new THREE.MeshBasicMaterial({
      color: front ? BONE : 0x8f8675, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }))
    disc.rotation.x = -Math.PI / 2
    prop.add(disc)
    prop.userData = { disc, wings: prop.children.slice(0, 2), spin: i % 2 ? 1 : -1 }
    drone.add(prop)
    return prop
  })
  drone.scale.setScalar(DRONE_SCALE)
  return { drone, props }
}

// ---------------------------------------------------------------- Hoops

function buildHoops(scene) {
  const tube = new THREE.TorusGeometry(HOOP_RADIUS + 0.02, 0.017, 10, 56)
  const wood = material(0x6e5f4d, { roughness: 0.85 })
  return HOOPS.map(({ at, heading }) => {
    const group = new THREE.Group()
    toScene(at, group.position)
    group.rotation.y = heading * RAD
    const ring = mesh(tube, material(BONE, { roughness: 0.5 }))
    group.add(ring)
    const below = at[2] - HOOP_RADIUS - 0.03
    if (at[2] < 1.7) {
      group.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, below, 10), wood, 0, -HOOP_RADIUS - 0.03 - below / 2, 0))
      group.add(mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.035, 28), wood, 0, 0.018 - at[2], 0))
    } else {
      // The high ones hang from the rafters.
      for (const side of [-1, 1]) {
        const cord = mesh(new THREE.CylinderGeometry(0.003, 0.003, 3, 6), material(0xa3977f), side * 0.36, 0.38 + 1.5, 0)
        group.add(cord)
      }
    }
    scene.add(group)
    return ring
  })
}

function paintedMark() {
  const group = new THREE.Group()
  const paint = new THREE.MeshStandardMaterial({ color: BONE, roughness: 0.9 })
  group.add(new THREE.Mesh(new THREE.RingGeometry(0.2, 0.215, 64), paint))
  const arrow = new THREE.Shape([[-0.04, 0.25], [0.04, 0.25], [0, 0.32]].map(p => new THREE.Vector2(...p)))
  group.add(new THREE.Mesh(new THREE.ShapeGeometry(arrow), paint))
  group.rotation.x = -Math.PI / 2
  group.position.y = 0.009
  return group
}

/** Soft spot right below the drone: the one cue that tells its height at a glance. */
function contactShadow() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  fade.addColorStop(0, 'rgba(0,0,0,0.85)')
  fade.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 64, 64)
  const spot = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }))
  spot.rotation.x = -Math.PI / 2
  spot.position.y = 0.012
  return spot
}

// ---------------------------------------------------------------- Flight view

export function createFlightView(canvas) {
  const small = Math.min(screen.width, screen.height) < 600
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x14120f)
  scene.fog = new THREE.Fog(0x2a241c, 6, 26)
  buildAttic(scene)

  // Low sun through the window. The walls block the rest, so the light draws the panes.
  const sun = new THREE.DirectionalLight(0xffd3a0, 7)
  sun.position.set(-3.4, 6.2, -14)
  sun.target.position.set(0.6, 0, -0.6)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048)
  sun.shadow.bias = -0.0008
  sun.shadow.normalBias = 0.02
  Object.assign(sun.shadow.camera, { left: -7.5, right: 7.5, top: 6, bottom: -6, near: 4, far: 24 })
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xcfd4cc, 0x7c6a55, 1.55))
  for (const [x, y, z] of LAMPS) {
    const bulb = new THREE.PointLight(0xffb566, 22, 11, 1.6)
    bulb.position.set(x, y - 0.03, z)
    const shade = mesh(new THREE.CylinderGeometry(0.07, 0.17, 0.17, 32, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xd9c9a3, emissive: 0xffb566, emissiveIntensity: 0.9, side: THREE.DoubleSide }), x, y, z)
    shade.castShadow = false
    scene.add(bulb, shade)
  }
  const reflections = new THREE.PMREMGenerator(renderer)
  scene.environment = reflections.fromScene(scene, 0.03, 0.1, 40, { position: new THREE.Vector3(0, 1.4, 0) }).texture
  scene.environmentIntensity = 0.7
  reflections.dispose()

  const hoops = buildHoops(scene)
  const { drone, props } = buildDrone()
  const spot = contactShadow()
  scene.add(paintedMark(), drone, spot)

  const camera = new THREE.PerspectiveCamera(46, 1, 0.02, 60)
  const orbit = new OrbitControls(camera, canvas)
  orbit.enablePan = false
  orbit.enableDamping = true
  orbit.minDistance = 0.5
  orbit.maxDistance = 4.5
  orbit.maxPolarAngle = Math.PI / 2 - 0.04

  const goal = new THREE.Vector3()
  const step = new THREE.Vector3()
  const ahead = new THREE.Vector3()
  let mode = null
  let heading = 0
  let lean = 0
  let nod = 0

  function setMode(next) {
    mode = next
    orbit.enabled = mode === 'free'
    if (mode === 'free') {
      camera.up.set(0, 1, 0)
      orbit.target.copy(drone.position).setY(drone.position.y * 0.6 + 0.3)
      camera.position.copy(orbit.target).add(step.set(0.5, 0.3, 1.9))
      orbit.update()
    }
    camera.userData.snap = true
  }

  function follow(dt, handRoll) {
    ahead.set(0, 0, -1).applyQuaternion(drone.quaternion)
    const nose = Math.asin(THREE.MathUtils.clamp(ahead.y, -1, 1))
    const turn = Math.atan2(-ahead.x, -ahead.z)
    const snap = camera.userData.snap
    camera.userData.snap = false
    const aboard = mode === 'aboard'
    const off = Math.atan2(Math.sin(turn - heading), Math.cos(turn - heading))
    heading += snap ? off : off * ease(aboard ? 30 : 7, dt)
    nod += (nose - nod) * (snap ? 1 : ease(12, dt))
    // The picture leans with the hand, so the horizon stays put while the phone tilts.
    lean += ((calm.matches ? 0 : handRoll) - lean) * (snap ? 1 : ease(18, dt))

    const sin = Math.sin(heading), cos = Math.cos(heading)
    if (aboard) {
      camera.position.copy(drone.position).add(step.set(-sin * 0.05, 0.025, -cos * 0.05))
      camera.rotation.set(nod * 0.45 - 0.08, heading, -lean * RAD, 'YXZ')
    } else {
      goal.copy(drone.position).add(step.set(sin * 0.72, 0.24, cos * 0.72))
      goal.y = Math.max(goal.y, 0.2)
      camera.position.lerp(goal, snap ? 1 : ease(9, dt))
      camera.rotation.set(-0.17, heading, -lean * RAD, 'YXZ')
    }
  }

  const governor = createGovernor()
  setMode('free')
  return {
    setMode,
    /** `lag` is how far the picture is ahead of the last simulated instant, in seconds. */
    update(s, dt, { lag = 0, handRoll = 0, next = 0, inset = 0 } = {}) {
      toScene(s.pos.map((p, i) => p + s.vel[i] * lag), drone.position)
      drone.position.y = Math.max(0, drone.position.y) + REST_HEIGHT
      toSceneQuaternion(s.q, drone.quaternion)
      s.motors.forEach((power, i) => {
        const { disc, wings, spin } = props[i].userData
        props[i].rotation.y += spin * Math.min(power * 90, 50) * dt
        disc.material.opacity = Math.min(0.3, power * 0.6)
        for (const wing of wings) wing.visible = power < 0.35
      })
      const height = drone.position.y
      spot.position.set(drone.position.x, spot.position.y, drone.position.z)
      spot.scale.setScalar(0.2 + height * 0.16)
      spot.material.opacity = 0.75 / (1 + height * 1.4)

      hoops.forEach((ring, i) => {
        const active = i === next
        ring.material.color.setHex(active ? SAGE : BONE)
        ring.material.emissive.setHex(active ? 0x3f6b48 : 0)
        const size = ring.scale.x + ((active ? 1.03 : 1) - ring.scale.x) * ease(8, dt)
        ring.scale.setScalar(size)
      })

      if (mode === 'free') {
        goal.copy(drone.position).setY(height * 0.6 + 0.3)
        step.subVectors(goal, orbit.target).multiplyScalar(ease(3, dt))
        orbit.target.add(step)
        camera.position.add(step)
        orbit.update()
      } else {
        follow(dt, handRoll)
      }
      const landscape = canvas.clientWidth > canvas.clientHeight
      fit(renderer, camera, {
        ratio: governor(dt),
        fov: mode === 'free' ? 46 : landscape ? 62 : 78,
        inset: mode === 'free' ? inset : 0,
      })
      renderer.render(scene, camera)
    },
    bump(i) {
      hoops[i].scale.setScalar(1.16)
    },
    /** Where a world point falls on the picture: x and y from -1 to 1, and whether it is ahead. */
    locate(at) {
      const p = toScene(at, new THREE.Vector3())
      const away = p.distanceTo(drone.position)
      p.applyMatrix4(camera.matrixWorldInverse)
      const front = p.z < 0
      p.applyMatrix4(camera.projectionMatrix)
      return { x: front ? p.x : -p.x, y: front ? p.y : -p.y, front, away }
    },
  }
}

/** Lowers the resolution when the device cannot keep up. A soft picture beats a late one. */
function createGovernor() {
  let ratio = Math.min(devicePixelRatio, 2)
  let slow = 0
  return dt => {
    slow = Math.max(0, slow + (dt > 0.021 ? 1 : -0.5))
    if (slow > 45 && ratio > 1) {
      ratio = Math.max(1, ratio - 0.25)
      slow = 0
    }
    return ratio
  }
}

// ---------------------------------------------------------------- Hand view

function buildHand() {
  const hand = new THREE.Group()
  const fabric = material(0x4a453c, { roughness: 0.95, metalness: 0 })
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
  hand.add(mesh(new THREE.CylinderGeometry(0.31, 0.33, 0.24, 32), material(0x2f2b25)).rotateX(Math.PI / 2).translateY(0.52))

  hand.add(mesh(new THREE.BoxGeometry(0.42, 0.05, 0.5), material(0x3f5a45), 0, 0.19, 0.02))
  hand.add(mesh(new THREE.BoxGeometry(0.2, 0.05, 0.22), material(0xcbc3b2, { metalness: 0.6, roughness: 0.35 }), 0, 0.23, 0.1))
  hand.add(mesh(new THREE.BoxGeometry(0.13, 0.04, 0.1), material(BONE), 0, 0.225, -0.13))
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), new THREE.MeshBasicMaterial({ color: 0x6f685b }))
  led.position.set(0.15, 0.23, -0.15)
  hand.add(led)
  return { hand, led }
}

export function createHandView(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new THREE.Scene()
  const key = new THREE.DirectionalLight(0xffe2ba, 2.6)
  key.position.set(-2, 5, 2.5)
  scene.add(key, new THREE.HemisphereLight(0xd8dcd4, 0x3a3025, 1.5))
  const { hand, led } = buildHand()
  scene.add(hand)
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20)
  camera.position.set(0, 4.1, 1.9)
  camera.lookAt(0, 0, -0.22)
  hand.rotation.order = 'YXZ'
  return {
    update([roll, pitch, yaw], ledColor) {
      hand.rotation.set(-pitch * RAD, yaw * RAD, -roll * RAD)
      led.material.color.set(ledColor)
      fit(renderer, camera, { ratio: Math.min(devicePixelRatio, 2), fov: 34 })
      renderer.render(scene, camera)
    },
  }
}

// `inset` shifts the picture up by that share of the height, clear of the controls.
function fit(renderer, camera, { ratio, fov, inset = 0 }) {
  const { clientWidth: w, clientHeight: h } = renderer.domElement
  const key = [w, h, ratio, fov, inset].join()
  if (camera.userData.fit === key || !w || !h) return
  camera.userData.fit = key
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.fov = fov
  if (inset) camera.setViewOffset(w, h, 0, h * inset, w, h)
  else camera.clearViewOffset()
  camera.updateProjectionMatrix()
}
