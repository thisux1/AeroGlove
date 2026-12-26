// The air of the attic: the light that the sun leaves in it on the way to the floor, and the
// dust that shows it. Both are worked out along the sun, where the beam of a pane is a box.
import * as THREE from 'three'
import { SUN, WINDOW } from './attic.js'

const MOTES = 260
const { towards } = SUN
const LONG = WINDOW.center.y + WINDOW.height / 2 // height the top of the beam comes down
/** From (across the window, up it, metres down along the beam) to the attic. */
const BEAM = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), towards.clone().negate()).setPosition(WINDOW.center)

const HALF = `vec2(${(WINDOW.width / 2).toFixed(3)}, ${(WINDOW.height / 2).toFixed(3)})`
const PANES = `
  const vec2 HALF = ${HALF};
  // One inside a pane, zero in the shadow of the bars.
  float through(vec2 at, float blur) {
    vec2 pane = (at / HALF * 0.5 + 0.5) * vec2(3.0, 2.0);
    vec2 edge = min(fract(pane), 1.0 - fract(pane)) * HALF * 2.0 / vec2(3.0, 2.0);
    vec2 open = smoothstep(vec2(0.02 - blur), vec2(0.03 + blur), edge) * step(abs(at), HALF);
    return open.x * open.y;
  }`

function shaft(uniforms) {
  const long = LONG / towards.y
  const box = new THREE.BoxGeometry(WINDOW.width, WINDOW.height, long).translate(0, 0, long / 2)
  const mesh = new THREE.Mesh(box, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    vertexShader: `
      varying vec3 far;
      varying vec3 eye;
      uniform mat4 toBeam;
      void main() {
        far = position;
        eye = (toBeam * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 far;
      varying vec3 eye;
      uniform float strength;
      uniform vec3 color;
      uniform mat4 fromBeam;
      const vec2 HALF = ${HALF};
      const float FADE = 0.16;
      void main() {
        vec3 way = far - eye;
        vec3 near = (vec3(-HALF, 0.0) - eye) / way, other = (vec3(HALF, ${long.toFixed(3)}) - eye) / way;
        vec3 low = min(near, other);
        float from = max(max(low.x, low.y), max(low.z, 0.0));
        // Stop at the floor, which cuts the beam at a slant.
        float up = (fromBeam * vec4(eye, 1.0)).y, down = up - (fromBeam * vec4(far, 1.0)).y;
        float to = down > 0.0 ? min(1.0, up / down) : 1.0;
        if (to <= from) discard;
        // The beam thins out on the way: this is the sum of exp(-FADE * z) along the stretch.
        float start = FADE * (eye.z + way.z * from), end = FADE * (eye.z + way.z * to), run = end - start;
        float light = abs(run) < 1e-3 ? exp(-start) : (exp(-start) - exp(-end)) / run;
        float metres = length((fromBeam * vec4(way, 0.0)).xyz) * (to - from);
        gl_FragColor = vec4(color * strength * metres * light, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  mesh.matrixAutoUpdate = false
  mesh.matrix.copy(BEAM)
  mesh.renderOrder = 2
  return mesh
}

function dust(uniforms) {
  const long = LONG / towards.y, seeds = new Float32Array(MOTES * 3)
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3))
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float time;
      uniform float pixels;
      uniform vec4 wash; // where the drone is, and how hard it blows
      varying float glow;
      ${PANES}
      void main() {
        vec3 slow = vec3(sin(position.y * 40.0) * 0.004, -0.0035 - 0.003 * position.x, 0.002);
        vec3 at = fract(position + time * slow) * vec3(HALF * 2.0, ${long.toFixed(3)}) - vec3(HALF, 0.0);
        at.xy += 0.05 * sin(time * vec2(0.31, 0.23) * (0.6 + position.yx) + position.zx * 50.0);
        vec4 world = modelMatrix * vec4(at, 1.0);
        vec3 off = world.xyz - wash.xyz;
        float close = exp(-dot(off.xz, off.xz) * 5.0) * smoothstep(1.2, 0.0, abs(off.y + 0.4)) * wash.w;
        world.xyz += close * vec3(normalize(off.xz + 0.001).x * 0.35, -0.3, normalize(off.xz + 0.001).y * 0.35);
        vec4 seen = viewMatrix * world;
        gl_Position = projectionMatrix * seen;
        float size = pixels * (0.0022 + 0.0022 * position.z) / -seen.z;
        gl_PointSize = clamp(size, 1.5, 7.0);
        glow = through(at.xy, 0.01) * step(0.01, world.y) * min(1.0, size * size / 2.0)
          * (0.45 + 0.55 * sin(time * (0.5 + position.x) + position.y * 60.0)) * smoothstep(0.12, 0.4, -seen.z);
      }`,
    fragmentShader: `
      uniform vec3 color;
      varying float glow;
      void main() {
        float round = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(color * glow * round * 0.55, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  points.matrixAutoUpdate = false
  points.matrix.copy(BEAM)
  points.frustumCulled = false
  points.renderOrder = 3
  return points
}

/** Adds the air to the scene and returns what moves it. */
export function buildAir(scene) {
  const uniforms = {
    color: { value: SUN.color }, strength: { value: 0.03 }, time: { value: 0 }, pixels: { value: 1000 },
    wash: { value: new THREE.Vector4() }, fromBeam: { value: BEAM }, toBeam: { value: BEAM.clone().invert() },
  }
  scene.add(shaft(uniforms), dust(uniforms))
  return (dt, drone, power, pixels) => {
    uniforms.time.value += dt
    uniforms.pixels.value = pixels
    const { value: wash } = uniforms.wash
    const w = wash.w + (Math.min(1, power * 1.6) - wash.w) * Math.min(1, dt * 3)
    wash.set(drone.x, drone.y, drone.z, w)
  }
}
