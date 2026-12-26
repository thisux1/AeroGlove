import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { HOOP_RADIUS } from './course.js'
import { buildDrone, buildHand } from './model.js'
import { Sparks } from './sparks.js'

const BONE = 0xe4dcc9
const DRONE_SCALE = 1.5 // drawn a little larger than its 13 cm, or it gets lost on a phone
const REST_HEIGHT = 0.021
const RAD = Math.PI / 180

// World axes (x forward, y left, z up) to three.js axes (x right, y up, z backward).
const toScene = ([x, y, z], out) => out.set(-y, z, -x)
const fromScene = ({ x, y, z }) => [-z, -x, y]
const toSceneQuaternion = ([w, x, y, z], out) => out.set(-y, z, -x, w)
// Same share of the way per second at any frame rate.
const ease = (rate, dt) => 1 - Math.exp(-rate * dt)

// ---------------------------------------------------------------- Hoops

/** Bone and pine tape wound around the ring. */
function windings() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 32
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 64, 32)
  ctx.fillStyle = '#8a8a86'
  ctx.beginPath()
  ctx.moveTo(0, 0), ctx.lineTo(14, 0), ctx.lineTo(30, 32), ctx.lineTo(16, 32)
  ctx.fill()
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(26, 1)
  texture.anisotropy = 4
  return texture
}

function halo() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d'), fade = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [at, alpha] of [[0, 0.05], [0.55, 0.05], [0.76, 0.4], [0.8, 0.75], [0.84, 0.4], [1, 0]]) fade.addColorStop(at, `rgba(255,255,255,${alpha})`)
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 256, 256)
  return new THREE.CanvasTexture(canvas)
}

const TUBE = 0.018 // m, half as thick as the hoop
const LINE = 0.0085 // of the height of the picture

function buildHoops(scene, hoops) {
  const tube = new THREE.TorusGeometry(HOOP_RADIUS + 0.02, TUBE, 12, 72), map = windings()
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).scale((HOOP_RADIUS + 0.02) / 0.4, (HOOP_RADIUS + 0.02) / 0.4, 1), new THREE.MeshBasicMaterial({
    map: halo(), color: 0x7fcf95, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
  const rings = hoops.map(({ at, heading }) => {
    const ring = new THREE.Mesh(tube, new THREE.MeshStandardMaterial({ color: BONE, map, emissiveMap: map, roughness: 0.55 }))
    toScene(at, ring.position)
    ring.rotation.y = heading * RAD
    ring.castShadow = ring.receiveShadow = true
    scene.add(ring)
    return ring
  })
  return { rings, glow, beacon: buildBeacon(tube) }
}

/** Two flat lines, light on dark, that keep the next hoop readable however far away it is. */
function buildBeacon(tube) {
  const line = (color, side) => {
    const thick = { value: 0 }, material = new THREE.MeshBasicMaterial({ color, side, fog: false, toneMapped: false })
    material.onBeforeCompile = shader => {
      shader.uniforms.thick = thick
      shader.vertexShader = `uniform float thick;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * thick;')}`
    }
    const mesh = new THREE.Mesh(tube, material)
    mesh.userData.thick = thick
    return mesh
  }
  const light = line(0xc4e6c4, THREE.FrontSide), dark = line(0x22382a, THREE.BackSide), both = new THREE.Group().add(light, dark)
  /** `height` is how much of the world the picture spans at the hoop, in metres. Close up the hoop itself is enough. */
  both.userData.show = height => {
    light.userData.thick.value = LINE / 2 * height - TUBE
    dark.userData.thick.value = light.userData.thick.value + LINE / 3 * height
    both.visible = light.userData.thick.value > 0.001
  }
  return both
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

/** `place` is the attic of interior.js or the city of city.js: what is around the drone. */
export function createFlightView(canvas, place) {
  const small = Math.min(screen.width, screen.height) < 600
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = place.exposure

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x14120f)
  const { rings, glow, beacon } = buildHoops(scene, place.hoops)
  const sparks = new Sparks(scene)
  const { drone, props, lamps } = buildDrone()
  drone.scale.setScalar(DRONE_SCALE)
  const spot = contactShadow()
  scene.add(drone, spot)
  for (const thing of [drone, ...rings]) thing.visible = false
  let around = null
  const ready = place.build(scene, { small, renderer }).then(async built => {
    const reflections = new THREE.PMREMGenerator(renderer)
    scene.environment = reflections.fromScene(scene, 0.03, 0.1, place.far, { position: new THREE.Vector3(0, 1.4, 0) }).texture
    reflections.dispose()
    for (const thing of [drone, ...rings]) thing.visible = true
    if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera)
    around = built
  })

  const camera = new THREE.PerspectiveCamera(46, 1, 0.02, place.far)
  const orbit = new OrbitControls(camera, canvas)
  orbit.enablePan = false
  orbit.enableDamping = true
  orbit.minDistance = 0.5
  orbit.maxDistance = place.orbit.most
  orbit.maxPolarAngle = Math.PI / 2 - 0.04

  const goal = new THREE.Vector3()
  const step = new THREE.Vector3()
  const ahead = new THREE.Vector3()
  let mode = null
  let heading = 0
  let lean = 0
  let nod = 0
  const still = new THREE.Quaternion() // where the camera looks, before it shakes
  let shake = 0 // from 0 to 1, after a crash
  let clock = 0
  let velocity = [0, 0, 0]
  let was = { flying: false, crashed: false }
  let hitAt = [0, 0, 0]
  let rush = 0 // from 0 to 1, how fast it feels

  function setMode(next) {
    mode = next
    orbit.enabled = mode === 'free'
    if (mode === 'free') {
      camera.up.set(0, 1, 0)
      orbit.target.copy(drone.position).setY(drone.position.y * 0.6 + 0.3)
      camera.position.copy(orbit.target).add(step.set(...place.orbit.from))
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
      camera.position.copy(drone.position).add(step.set(-sin * 0.078, 0.034, -cos * 0.078))
      camera.rotation.set(nod * 0.45 - 0.08, heading, -lean * RAD, 'YXZ')
    } else {
      goal.copy(drone.position).add(step.set(sin * 0.72, 0.24, cos * 0.72))
      goal.y = Math.max(goal.y, place.floor(fromScene(goal)) + 0.2)
      // A wall behind the drone pushes the camera closer.
      goal.lerpVectors(drone.position, goal, Math.max(0.12, place.free(fromScene(drone.position), fromScene(goal)) - 0.05))
      camera.position.lerp(goal, snap ? 1 : ease(9, dt))
      camera.rotation.set(-0.17, heading, -lean * RAD, 'YXZ')
    }
  }

  /** What a flight does to the place, told from one instant to the next. */
  function react(s) {
    const flying = s.state !== 'idle'
    if (!calm.matches) {
      if (flying !== was.flying && !s.crashed) sparks.floor(drone.position, place.floor(s.pos))
      if (s.crashed && !was.crashed) {
        shake = 0.8
        sparks.burst(drone.position, toScene(hitAt, step))
      }
    }
    was = { flying, crashed: s.crashed }
    if (!s.crashed) hitAt = s.vel // a crash stops it
  }

  const governor = createGovernor()
  setMode('free')
  return {
    /** Settled when there is something to see. */
    ready,
    setMode,
    /** `lag` is how far the picture is ahead of the last simulated instant, in seconds. */
    update(s, dt, { lag = 0, handRoll = 0, next = 0, inset = 0 } = {}) {
      velocity = s.vel
      toScene(s.pos.map((p, i) => p + s.vel[i] * lag), drone.position)
      const ground = place.floor(s.pos)
      drone.position.y = Math.max(ground, drone.position.y) + REST_HEIGHT
      toSceneQuaternion(s.q, drone.quaternion)
      s.motors.forEach((power, i) => {
        const { disc, wings, spin } = props[i].userData
        props[i].rotation.y += spin * Math.min(power * 90, 50) * dt
        disc.material.opacity = Math.min(0.8, power * 1.8)
        wings.visible = power < 0.3
      })
      react(s)
      lamps.link(s.link === 'ok')
      lamps.ready(Boolean(s.ready))
      const height = drone.position.y
      const above = height - ground
      spot.position.set(drone.position.x, ground + 0.012, drone.position.z)
      spot.scale.setScalar(0.2 + Math.min(above, 5) * 0.16)
      spot.material.opacity = 0.75 / (1 + above * 1.4)

      rings.forEach((ring, i) => {
        const active = i === next
        ring.material.color.setHex(active ? 0xa9d3ae : BONE)
        ring.material.emissive.setHex(active ? 0x2f6640 : 0)
        const size = ring.scale.x + ((active ? 1.03 : 1) - ring.scale.x) * ease(8, dt)
        ring.scale.setScalar(size)
      })
      if (glow.parent !== rings[next]) rings[next].add(glow, beacon)

      if (mode === 'free') {
        goal.copy(drone.position).setY(height * 0.6 + 0.3)
        step.subVectors(goal, orbit.target).multiplyScalar(ease(3, dt))
        orbit.target.add(step)
        camera.position.add(step)
        orbit.update()
      } else if (mode === 'aboard' || !s.crashed || camera.userData.snap) { // from behind, a fall is watched from where it began
        follow(dt, handRoll)
        still.copy(camera.quaternion)
      } else {
        camera.quaternion.copy(still)
      }
      if (shake) {
        clock += dt
        const push = shake * shake * 0.03
        camera.rotateX(push * Math.sin(clock * 61))
        camera.rotateZ(push * Math.sin(clock * 47 + 1))
        shake = Math.max(0, shake - 1.8 * dt)
      }
      const fast = calm.matches || mode === 'free' ? 0 : Math.min(1, Math.hypot(...s.vel) / 3)
      rush += (fast - rush) * ease(3, dt)
      const landscape = canvas.clientWidth > canvas.clientHeight
      fit(renderer, camera, {
        ratio: governor(dt),
        fov: mode === 'free' ? 46 : (landscape ? 62 : 78) + 8 * rush,
        inset: mode === 'free' ? inset : 0,
      })
      beacon.userData.show(2 * Math.tan(camera.fov * RAD / 2) * camera.position.distanceTo(rings[next].position))
      if (!around) return
      const { height: pixels } = renderer.domElement
      around.update(dt, { drone: drone.position, power: Math.max(...s.motors), pixels, camera })
      sparks.update(dt, pixels)
      renderer.render(scene, camera)
    },
    /** The drone is somewhere else all of a sudden, and the camera with it. */
    jump() {
      if (mode !== 'free') camera.userData.snap = true
    },
    /** A hoop was flown through. */
    bump(i) {
      rings[i].scale.setScalar(1.16)
      if (!calm.matches) sparks.ring(rings[i], HOOP_RADIUS, toScene(velocity, step))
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

export function createHandView(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new THREE.Scene()
  const key = new THREE.DirectionalLight(0xffe2ba, 2.6)
  key.position.set(-2, 5, 2.5)
  scene.add(key, new THREE.HemisphereLight(0xd8dcd4, 0x3a3025, 1.5))
  const { hand, light } = buildHand()
  scene.add(hand)
  const camera = new THREE.PerspectiveCamera(37, 1, 0.1, 20)
  camera.position.set(0, 4.1, 1.9)
  camera.lookAt(0, 0, 0.06)
  hand.rotation.order = 'YXZ'
  return {
    update([roll, pitch, yaw], ledColor) {
      hand.rotation.set(-pitch * RAD, yaw * RAD, -roll * RAD)
      light(ledColor)
      fit(renderer, camera, { ratio: Math.min(devicePixelRatio, 2), fov: 37 })
      renderer.render(scene, camera)
    },
  }
}

// `inset` shifts the picture up by that share of the height, clear of the controls.
function fit(renderer, camera, { ratio, fov, inset = 0 }) {
  const { clientWidth: w, clientHeight: h } = renderer.domElement
  if (!w || !h) return
  const size = [w, h, ratio].join(), lens = [w, h, fov, inset].join()
  if (camera.userData.size !== size) { // this empties the canvas, the lens may change all the time
    camera.userData.size = size
    renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
  }
  if (camera.userData.lens === lens) return
  camera.userData.lens = lens
  camera.aspect = w / h
  camera.fov = fov
  if (inset) camera.setViewOffset(w, h, 0, h * inset, w, h)
  else camera.clearViewOffset()
  camera.updateProjectionMatrix()
}
