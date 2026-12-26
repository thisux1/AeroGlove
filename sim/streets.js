// The ground of the city: roads with their paint, pavements, grass, and how much sky the
// buildings leave to each spot. As with the walls, the shader draws the detail.
import * as THREE from 'three'
import { GLSL } from './facade.js'
import { GRAIN, GRAIN_GLSL } from './grain.js'
import { blocks, PARK, RIVER, ROADS, SQUARE } from './plan.js'

export const GROUND = { pavement: 0, street: 1, avenue: 2, crossing: 3, grass: 4, paving: 5 }
export const ROAD_LEVEL = -0.14 // below the pavement
const COLORS = ['#a39a8a', '#625e58', '#625e58', '#625e58', '#66743f', '#b3a78f']

// The light that reaches the ground, seen from above: a square map around the middle of town.
const SKY_MAP = { size: 512, metres: 680, x: 40, y: 20 }

/** Collects flat patches. Corners are in metres of the city, x ahead and y to the left. */
export class Ground {
  constructor() {
    this.position = [], this.normal = [], this.color = [], this.road = [], this.index = []
  }

  /** `road` gives, for each corner, the distance to the middle of the road and along it. */
  patch(corners, kind, { level = 0, color = COLORS[kind], road = corners.map(([x, y]) => [x, y]), length = 0 } = {}) {
    const first = this.position.length / 3, tint = new THREE.Color(color)
    corners.forEach(([x, y, z = level], i) => {
      this.position.push(-y, z, -x)
      this.normal.push(0, 1, 0)
      this.color.push(tint.r, tint.g, tint.b)
      this.road.push(...road[i], length, kind)
    })
    for (let i = 2; i < corners.length; i++) this.index.push(first, first + i - 1, first + i)
  }

  rect([x0, x1], [y0, y1], kind, options) {
    this.patch([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], kind, options)
  }

  /** The kerb around a patch. */
  skirt([x0, x1], [y0, y1], from, to, color = '#8f8778') {
    const tint = new THREE.Color(color)
    const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % 4], first = this.position.length / 3
      const normal = new THREE.Vector3(-(by - ay), 0, -(bx - ax)).normalize()
      for (const [x, y, z] of [[ax, ay, from], [bx, by, from], [bx, by, to], [ax, ay, to]]) {
        this.position.push(-y, z, -x)
        this.normal.push(-normal.z, 0, normal.x)
        this.color.push(tint.r, tint.g, tint.b)
        this.road.push(0, 0, 0, 9)
      }
      this.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
    })
  }

  geometry() {
    const geometry = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['road', 4]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size))
    }
    return geometry.setIndex(this.index)
  }
}

export function layStreets() {
  const ground = new Ground()
  const along = way => ROADS.filter(road => road.along === way).sort((a, b) => a.at - b.at)
  const ahead = along('x'), across = along('y')
  const FIRST = across[0].at - across[0].road / 2, LAST = across.at(-1).at + across.at(-1).road / 2

  for (const { x, y, use } of blocks()) {
    const wide = [x, y].map((range, i) => {
      const roads = i ? ahead : across
      const [a, b] = [roads.findLast(road => road.at < range[0]), roads.find(road => road.at > range[1])]
      return [a.at + a.road / 2, b.at - b.road / 2]
    })
    const kind = use === 'square' ? GROUND.paving : GROUND.pavement
    ground.rect(...wide, kind)
    ground.skirt(...wide, ROAD_LEVEL, 0)
    if (use === 'park') ground.rect([x[0], x[1]], [y[0], y[1]], GROUND.grass, { level: 0.03 })
  }
  // Roads between two crossings, and the crossings.
  const cut = (range, taken) => taken.some(([a, b]) => range[0] < b && range[1] > a)
  for (const road of ahead) {
    for (let i = 1; i < across.length; i++) {
      const x = [across[i - 1].at + across[i - 1].road / 2, across[i].at - across[i].road / 2]
      if (road.at === 0 && cut(x, [SQUARE.x])) continue
      if (road.at === -78 - 72 / 2) continue
      const y = [road.at - road.road / 2, road.at + road.road / 2], length = x[1] - x[0]
      ground.rect(x, y, road.median ? GROUND.avenue : GROUND.street, {
        level: ROAD_LEVEL, length, road: [[-road.road / 2, 0], [-road.road / 2, length], [road.road / 2, length], [road.road / 2, 0]],
      })
      if (road.median) {
        const island = [[x[0] + 6, x[1] - 6], [-road.median / 2, road.median / 2]]
        ground.rect(...island, GROUND.grass)
        ground.skirt(...island, ROAD_LEVEL, 0)
      }
    }
  }
  for (const road of across) {
    for (let i = 1; i < ahead.length; i++) {
      const y = [ahead[i - 1].at + ahead[i - 1].road / 2, ahead[i].at - ahead[i].road / 2], length = y[1] - y[0]
      if (cut([road.at, road.at], [PARK.x]) && cut(y, [PARK.y])) {
        // The park has no road through it.
        ground.rect([road.at - road.road / 2, road.at + road.road / 2], y, GROUND.grass, { level: 0.03 })
        continue
      }
      const half = road.road / 2
      ground.rect([road.at - half, road.at + half], y, GROUND.street, {
        level: ROAD_LEVEL, length, road: [[half, 0], [-half, 0], [-half, length], [half, length]],
      })
    }
    for (const other of ahead) {
      ground.rect([road.at - road.road / 2, road.at + road.road / 2], [other.at - other.road / 2, other.at + other.road / 2], GROUND.crossing, { level: ROAD_LEVEL })
    }
  }
  // The avenue ends at the square, which is one piece.
  ground.rect([-30, 30], [-11, 11], GROUND.paving)
  // Out of town, and the bank of the river.
  const [near] = RIVER.y, right = ahead[0].at - ahead[0].road / 2, left = ahead.at(-1).at + ahead.at(-1).road / 2
  ground.rect([FIRST, LAST], [left, near], GROUND.grass)
  ground.rect([RIVER.from, FIRST], [-560, near], GROUND.grass)
  ground.rect([LAST, RIVER.to], [-560, near], GROUND.grass)
  ground.rect([FIRST, LAST], [-560, right], GROUND.grass)
  return ground
}

/** How much of the sky each spot on the ground sees, from the boxes around it. */
export function skyMap(boxes, scale) {
  const { size, metres } = SKY_MAP, texel = metres / size
  const tall = new Float32Array(size * size)
  for (const box of boxes) {
    const [x0, x1, y0, y1, , top] = box.map(v => v / scale)
    const range = (from, to, middle) => [from, to].map(v => THREE.MathUtils.clamp(Math.round((v - middle) / texel + size / 2), 0, size))
    const [i0, i1] = range(x0, x1, SKY_MAP.x), [j0, j1] = range(y0, y1, SKY_MAP.y)
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) tall[j * size + i] = Math.max(tall[j * size + i], Math.min(1, top / 16))
  }
  const blur = (from, radius) => {
    let data = from
    for (let pass = 0; pass < 4; pass++) {
      const out = new Float32Array(size * size), [step, line] = pass % 2 ? [size, 1] : [1, size]
      for (let k = 0; k < size; k++) {
        let sum = 0
        for (let i = -radius; i < size + radius; i++) {
          if (i + radius < size) sum += data[k * line + Math.max(0, i + radius) * step] ?? 0
          if (i - radius - 1 >= 0) sum -= data[k * line + (i - radius - 1) * step]
          if (i >= 0 && i < size) out[k * line + i * step] = sum / (2 * radius + 1)
        }
      }
      data = out
    }
    return data
  }
  const close = blur(tall, 2), wide = blur(tall, 9)
  const pixels = new Uint8Array(size * size)
  for (let i = 0; i < pixels.length; i++) pixels[i] = 255 * Math.max(0.12, (1 - 0.5 * close[i]) * (1 - 0.55 * wide[i]))
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RedFormat)
  Object.assign(texture, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true })
  return texture
}

// Leaves `lean` and `matte`, the slope and the roughness, for the light.
const PAINT = `
vec2 lean = vec2(0.0);
float matte = roughness;
float coat = vRoad.w > 10.5 ? ${GRAIN.gravel}.0 : vRoad.w > 0.5 && vRoad.w < 3.5 ? ${GRAIN.asphalt}.0 : ${GRAIN.stone}.0;
vec4 skin = grain(vTown, coat), broad = grain(vTown.yx / 7.3, coat);
{
  float across = vRoad.x, down = vRoad.y, len = vRoad.z, kind = vRoad.w;
  vec2 w = max(fwidth(vRoad.xy), vec2(1e-4));
  vec2 town = vTown;
  float far = max(fwidth(town.x), fwidth(town.y));
  vec3 base = diffuseColor.rgb;
  if (kind > 0.5 && kind < 3.5) {
    float relief = 0.9;
    base *= (0.95 + 1.1 * (broad.z - 0.47)) * (1.0 + 1.5 * (skin.z - 0.47));
    matte = skin.w;
    if (kind < 2.5) {
      float half_ = kind < 1.5 ? 6.0 : 11.0, white = 0.0, yellow = 0.0;
      // Tyres polish two tracks in each lane, and engines drip between them.
      float lane = abs(across) - (kind < 1.5 ? 1.9 : abs(across) < 6.5 ? 4.45 : 8.75);
      float track = 1.0 - smoothstep(0.12, 0.42, abs(abs(lane) - 0.82));
      float drip = (1.0 - smoothstep(0.1, 0.5, abs(lane))) * smoothstep(0.35, 0.75, noise(vec2(across * 0.9, down * 0.23)));
      base *= 1.0 + 0.09 * track - 0.2 * drip;
      matte -= 0.1 * track + 0.12 * drip;
      relief -= 0.35 * track;
      // Where the road was opened and closed again: a darker, newer square with a seam of tar.
      vec2 plot = vec2(floor(across / 3.0), floor(down / 8.0)), in_ = vec2(fract(across / 3.0) * 3.0, fract(down / 8.0) * 8.0);
      float luck = hash(plot + floor(vTown.x / 90.0) * 7.0 + 3.0);
      vec2 size = vec2(1.1 + 1.3 * hash(plot + 11.0), 1.6 + 4.6 * hash(plot + 29.0));
      vec2 edge = min(in_ - 0.3, size - (in_ - 0.3));
      float inner = min(edge.x, edge.y);
      float mended = step(0.8, luck) * smoothstep(-far, far, inner);
      base *= 1.0 - 0.2 * mended;
      base *= 1.0 - 0.4 * step(0.8, luck) * (1.0 - smoothstep(0.03, 0.05 + far, abs(inner))) * clamp(0.12 / far, 0.0, 1.0);
      // A manhole now and then, in the middle of a lane.
      vec2 lid = vec2(lane, mod(down, 34.0) - 9.0);
      float r = length(lid), iron = smoothstep(far, -far, r - 0.36) * step(8.0, min(down, len - down));
      float bars = smoothstep(0.35, 0.65, abs(fract(lid.y / 0.09) - 0.5) * 2.0);
      base = mix(base, vec3(0.075, 0.07, 0.065) * mix(1.0, 0.65 + 0.7 * bars, clamp(1.5 - far / 0.03, 0.0, 1.0)), iron);
      base *= 1.0 - 0.45 * (1.0 - smoothstep(0.02, 0.04 + far, abs(r - 0.38))) * step(8.0, min(down, len - down));
      matte = mix(matte, 0.5, iron);
      relief *= 1.0 - iron;
      float end = min(down, len - down), side = abs(across);
      float dashes = cover(mod(down, 6.0), 0.0, 3.0, w.y) * step(7.0, end);
      if (kind < 1.5) {
        yellow = cover(across, -0.08, 0.08, w.x) * step(6.2, end);
        white = cover(side, 3.72, 3.84, w.x) * dashes;
      } else {
        white = cover(side, 6.44, 6.58, w.x) * dashes + cover(side, 2.25, 2.4, w.x) * step(6.2, end);
      }
      // Where people cross, and where cars wait for them.
      white += cover(mod(across + half_, 1.1), 0.25, 0.85, w.x) * cover(end, 1.2, 4.4, w.y) * step(side, half_ - 0.3);
      float incoming = step(0.0, (down < len * 0.5 ? 1.0 : -1.0) * across);
      white += cover(end, 5.3, 5.75, w.y) * incoming * step(0.2, side) * step(side, half_ - 0.3);
      float worn = clamp(0.77 + 1.5 * (skin.z - 0.47) + 0.6 * (broad.z - 0.47), 0.3, 0.95);
      base = mix(base, vec3(0.62, 0.6, 0.55), clamp(white, 0.0, 1.0) * worn);
      base = mix(base, vec3(0.6, 0.4, 0.1), clamp(yellow, 0.0, 1.0) * worn);
    }
    lean = skin.xy * relief;
  } else if (kind < 0.5 || (kind > 4.5 && kind < 5.5)) {
    float slab = kind < 0.5 ? 1.2 : 1.8;
    vec2 q = town / slab, mine = floor(q), in_ = fract(q) * slab;
    vec2 joint = min(in_, slab - in_);
    float seen = clamp(1.4 - far / 0.35, 0.0, 1.0);
    base *= (0.94 + 0.7 * (broad.z - 0.47) + 0.18 * seen * (hash(mine) - 0.5)) * (1.0 + 1.1 * (skin.z - 0.47));
    base *= 1.0 - 0.3 * seen * (1.0 - smoothstep(0.01, 0.045 + far, min(joint.x, joint.y)));
    // No slab lies quite level.
    lean = skin.xy * 0.45 + seen * (0.09 * (vec2(hash(mine + 5.0), hash(mine + 31.0)) - 0.5) + 0.6 * bevel(in_, vec2(slab), 0.05, far));
    matte = skin.w;
  } else if (kind < 4.5) {
    float patchy = noise(town * 0.11) * 0.6 + noise(town * 0.6) * 0.4;
    float grain = mix(0.5, noise(town * 14.0), clamp(0.09 / far, 0.0, 1.0));
    // Mown in lanes there and back, which tells how fast one flies. Blades and daisies up close.
    float near_ = clamp(1.5 - far / 0.04, 0.0, 1.0), middle = clamp(1.5 - far / 0.22, 0.0, 1.0);
    base *= 0.66 + 0.5 * patchy + 0.24 * (grain - 0.5);
    base *= 1.0 + 0.15 * (smoothstep(-0.3, 0.3, sin(town.y * 1.5708 + 0.8 * noise(town * 0.3))) - 0.5) * clamp(1.6 - far / 0.9, 0.0, 1.0);
    base = mix(base, base * vec3(1.32, 1.12, 0.66), smoothstep(0.2, 0.9, noise(town * 0.05)));
    if (middle > 0.0) {
      float tuft = noise(town * vec2(4.1, 3.3) + 9.0);
      base *= 1.0 + middle * 0.34 * (tuft - 0.5) + near_ * 0.6 * (noise(vec2(town.x * 31.0 + town.y * 7.0, town.y * 12.0)) - 0.5);
      vec2 spot = fract(town * 1.7) - 0.5, cell = floor(town * 1.7);
      vec2 off = vec2(hash(cell), hash(cell + 51.0)) * 0.7 - 0.35;
      float daisy = step(0.9 + 0.09 * noise(town * 0.21), hash(cell + 17.0)) * (1.0 - smoothstep(0.05, 0.08 + far, length(spot - off)));
      base = mix(base, vec3(0.62, 0.56, 0.36), daisy * clamp(1.5 - far / 0.12, 0.0, 1.0) * 0.8);
    }
  }
  diffuseColor.rgb = base;
}
`

/** Takes the sky map into the light of anything that stands on the ground. `grain` is the picture of bakeGrain. */
export function groundMaterial(sky, grain) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { skyMap: { value: sky }, grainMap: { value: grain } })
    shader.vertexShader = 'attribute vec4 road;\nvarying vec4 vRoad;\nvarying vec2 vTown;\n' + shader.vertexShader
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvRoad = road;\nvTown = vec2(-position.z, -position.x);')
    shader.fragmentShader = `varying vec4 vRoad;\nvarying vec2 vTown;\nuniform sampler2D skyMap;\n${GLSL}${GRAIN_GLSL}` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAINT}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = matte;')
      .replace('#include <normal_fragment_maps>', 'if (lean != vec2(0.0)) normal = leaning(normal, -vViewPosition, vTown, lean);')
      .replace('#include <aomap_fragment>', `
        float openSky = texture2D(skyMap, (vTown - vec2(${SKY_MAP.x.toFixed(1)}, ${SKY_MAP.y.toFixed(1)})) / ${SKY_MAP.metres.toFixed(1)} + 0.5).r;
        reflectedLight.indirectDiffuse *= openSky;
        reflectedLight.indirectSpecular *= openSky;`)
  }
  return material
}
