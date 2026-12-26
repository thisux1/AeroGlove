// The river, its quays and two bridges, and everything beyond the last streets up to the hills.
import * as THREE from 'three'
import { GLSL, KIND } from './facade.js'
import { GRAIN, GRAIN_GLSL } from './grain.js'
import { BRIDGES, DECK, FLOOR, randomFrom, RIVER, WATER } from './plan.js'
import { GROUND } from './streets.js'

const [NEAR, FAR] = RIVER.y
const REACH = [-800, 950] // the river goes on into the hills
const TOWN = [-190, 262] // where the streets of the city end along x
const BED = WATER - 1
const HALF = DECK.width / 2
const RAMP = NEAR - DECK.from
const SOFFIT = DECK.top - DECK.thick
const LANDMARK = [300, 0]

/** What the surface of a solid is made of, as the shader knows it. */
const SURF = { flat: 0, ashlar: 1, leaf: 2, lamp: 3, soffit: 4, panes: 5, hill: 6 }

/** Collects flat coloured faces. Corners in metres of the city, counter-clockwise seen from outside. */
class Solid {
  constructor() {
    this.position = [], this.normal = [], this.color = [], this.surf = []
    this.tints = new Map()
  }

  tint(color) {
    if (!this.tints.has(color)) this.tints.set(color, new THREE.Color(color))
    return this.tints.get(color)
  }

  vertex([x, y, z], [nx, ny, nz], tint, u, v, kind) {
    this.position.push(-y, z, -x)
    this.normal.push(-ny, nz, -nx)
    this.color.push(tint.r, tint.g, tint.b)
    this.surf.push(u, v, kind)
  }

  tri(a, b, c, color, kind = 0, uv, normals) {
    const p = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], q = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
    const long = Math.hypot(...n)
    if (long < 1e-6) return
    const flat = n.map(v => v / long), tint = this.tint(color)
    // Walls run their courses level: u along the wall, v up.
    const map = ([x, y, z]) => Math.abs(flat[2]) > 0.7 ? [x, y] : [Math.abs(flat[0]) > Math.abs(flat[1]) ? y : x, z]
    ;[a, b, c].forEach((point, i) => this.vertex(point, normals?.[i] ?? flat, tint, ...(uv?.[i] ?? map(point)), kind))
  }

  quad(a, b, c, d, color, kind, uv) {
    this.tri(a, b, c, color, kind, uv && [uv[0], uv[1], uv[2]])
    this.tri(a, c, d, color, kind, uv && [uv[0], uv[2], uv[3]])
  }

  /** `skip` leaves out faces nobody can see, by letter: t, b, n, s (ends in y), w, e (ends in x). */
  box([x0, x1], [y0, y1], [z0, z1], color, kind, skip = 'b') {
    const has = face => !skip.includes(face)
    if (has('t')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, kind)
    if (has('b')) this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], color, kind)
    if (has('s')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, kind)
    if (has('n')) this.quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], color, kind)
    if (has('w')) this.quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], color, kind)
    if (has('e')) this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], color, kind)
  }

  /** A square beam between two points that do not differ in x only. */
  bar(a, b, wide, tall, color, kind) {
    const way = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()
    const side = new THREE.Vector3().crossVectors(way, new THREE.Vector3(0, 0, 1))
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
    side.normalize()
    const up = new THREE.Vector3().crossVectors(side, way)
    side.multiplyScalar(wide / 2), up.multiplyScalar(tall / 2)
    const ring = p => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, u]) => [p[0] + s * side.x + u * up.x, p[1] + s * side.y + u * up.y, p[2] + s * side.z + u * up.z])
    const from = ring(a), to = ring(b)
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      this.quad(from[i], from[j], to[j], to[i], color, kind)
    }
  }

  geometry() {
    const geometry = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['surf', 3]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size))
    }
    return geometry
  }
}

function solidMaterial(grain) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })
  material.onBeforeCompile = shader => {
    shader.uniforms.grainMap = { value: grain }
    shader.vertexShader = 'attribute vec3 surf;\nvarying vec3 vSurf;\n' + shader.vertexShader
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvSurf = surf;')
    shader.fragmentShader = `varying vec3 vSurf;\nconst vec3 HILL_AIR = vec3(0.60, 0.68, 0.70);\nconst float STONE = ${GRAIN.stone}.0;\n${GLSL}${GRAIN_GLSL}` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float surf = floor(vSurf.z + 0.5), matte = roughness;
        vec2 lean = vec2(0.0);
        vec2 at = vSurf.xy, px = max(fwidth(at), vec2(1e-4));
        float wide = max(px.x, px.y);
        if (surf == 1.0 || surf == 4.0) {
          float row = floor(at.y / 0.55);
          vec2 block = vec2(at.x / 1.25 + 0.5 * mod(row, 2.0), at.y / 0.55);
          vec2 edge = min(fract(block), 1.0 - fract(block)) * vec2(1.25, 0.55);
          float seen = clamp(1.5 - wide / 0.18, 0.0, 1.0);
          diffuseColor.rgb *= 1.0 + seen * 0.22 * (hash(floor(block)) - 0.5);
          diffuseColor.rgb *= 1.0 - 0.32 * seen * (1.0 - smoothstep(0.012, 0.03 + wide, min(edge.x, edge.y)));
          vec4 skin = grain(at, STONE), broad = grain(at.yx / 6.3 + 0.37, STONE);
          diffuseColor.rgb *= (0.98 + 1.0 * (broad.z - 0.47)) * (1.0 + 1.3 * (skin.z - 0.47));
          vec2 size = vec2(1.25, 0.55), tilt = vec2(hash(floor(block) + 5.0), hash(floor(block) + 31.0)) - 0.5;
          lean = skin.xy * 0.7 + seen * (0.12 * tilt + 0.7 * bevel(fract(block) * size, size, 0.05, wide));
          matte = skin.w;
        } else if (surf == 2.0) {
          diffuseColor.rgb *= 0.75 + 0.5 * mix(0.5, noise(at * 1.3), clamp(1.4 - wide, 0.0, 1.0));
        } else if (surf == 5.0) {
          vec2 cell = at / vec2(2.6, 3.1);
          float open = cover(fract(cell.x), 0.28, 0.72, px.x / 2.6) * cover(fract(cell.y), 0.3, 0.74, px.y / 3.1);
          open = mix(open, 0.19, clamp(wide / 1.6 - 0.4, 0.0, 1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.06), open * 0.8);
        } else if (surf == 6.0) {
          // Forest: stands of different trees, single crowns, and grass where it opens.
          float up = fract(at.y * 0.1) * 10.0;
          vec2 slope = vec2(at.x, up * (70.0 + 50.0 * floor(at.y * 0.1)));
          float stand = noise(slope * 0.021 + floor(at.y * 0.1) * 7.0), crown = mix(0.5, noise(slope * 0.16), clamp(1.5 - wide * 0.2, 0.0, 1.0));
          diffuseColor.rgb *= (0.62 + 0.5 * stand) * (0.55 + 0.9 * crown);
          float glade = smoothstep(0.66, 0.76, noise(slope * vec2(0.012, 0.02) + 31.0)) * (1.0 - smoothstep(0.6, 0.85, up));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.22, 0.075) * (0.8 + 0.4 * stand), glade * 0.75);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = matte;')
      .replace('#include <normal_fragment_maps>', 'if (lean != vec2(0.0)) normal = leaning(normal, -vViewPosition, vSurf.xy, lean);')
      // Haze settles at the feet of the hills. The warm haze of the sky all over would make dunes of them.
      .replace('#include <fog_fragment>', `
        if (surf == 6.0) {
          float ring = floor(vSurf.y * 0.1), up = vSurf.y - ring * 10.0;
          vec3 air = mix(hazeAt(vFogWay), HILL_AIR, 0.62);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, air, mix(0.6, 0.26, smoothstep(0.0, 0.9, up)) + 0.13 * ring);
        } else {
          #include <fog_fragment>
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (surf == 3.0) totalEmissiveRadiance += diffuseColor.rgb * 1.3;
        // Light off the water, or the underside of a bridge would be black.
        if (surf == 4.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(0.17, 0.15, 0.12);`)
  }
  return material
}

// ---------------------------------------------------------------- Banks

/** The parts of a range along x that the ramps of the bridges leave free. */
function between([from, to], holes = BRIDGES.map(x => [x - HALF, x + HALF])) {
  const parts = []
  let at = from
  for (const [a, b] of [...holes].sort((p, q) => p[0] - q[0])) {
    if (a > at && a < to) parts.push([at, a])
    at = Math.max(at, b)
  }
  if (to > at) parts.push([at, to])
  return parts
}

function quays(solid, ground) {
  const STEPS = [88, 90], stone = '#a39b8b', coping = '#c4bba8'
  for (const x of between(REACH)) {
    solid.quad([x[1], NEAR, BED], [x[0], NEAR, BED], [x[0], NEAR, 0.05], [x[1], NEAR, 0.05], stone, SURF.ashlar)
    solid.quad([x[0], FAR, BED], [x[1], FAR, BED], [x[1], FAR, 0.05], [x[0], FAR, 0.05], stone, SURF.ashlar)
    solid.box(x, [FAR - 0.2, FAR + 0.6], [0, 0.32], coping)
  }
  for (const x of between(REACH, [...BRIDGES.map(x => [x - HALF, x + HALF]), STEPS])) {
    solid.box(x, [NEAR - 0.6, NEAR + 0.2], [0, 0.32], coping)
  }
  const iron = '#3d3933'
  for (const part of between(TOWN, [...BRIDGES.map(x => [x - HALF, x + HALF]), STEPS])) {
    for (const z of [1.28, 0.8]) solid.box(part, [NEAR - 0.24, NEAR - 0.16], [z - 0.04, z + 0.04], iron, 0, 'we')
    for (let x = part[0] + 0.1; x < part[1]; x += 3.2) solid.box([x, x + 0.1], [NEAR - 0.25, NEAR - 0.15], [0.32, 1.3], iron)
  }
  for (const x of between(TOWN)) {
    ground.rect(x, [188, NEAR - 0.6], GROUND.paving, { level: 0.06 })
    ground.rect(x, [171, 173.4], GROUND.paving, { level: 0.06, color: '#a8967a' })
  }
  landing(solid)
}

/** Steps down the face of the quay to a small wooden stage. */
function landing(solid) {
  const level = WATER + 0.55, wood = '#8f7252', dark = '#5f4c38'
  const count = 9, from = 88, run = 1.1
  for (let i = 0; i < count; i++) {
    const z = -(i + 1) * -level / count
    solid.box([from + i * run, from + (i + 1) * run], [NEAR, NEAR + 1.6], [BED, z], '#b0a899', SURF.ashlar)
  }
  const stage = [from + count * run, from + count * run + 14]
  solid.box(stage, [NEAR, NEAR + 3.4], [level - 0.25, level], wood, 0, '')
  for (let x = stage[0]; x < stage[1]; x += 1) solid.box([x, x + 0.08], [NEAR, NEAR + 3.4], [level, level + 0.02], dark, 0, 'bwe')
  for (let x = stage[0] + 0.4; x < stage[1]; x += 4.3) solid.box([x, x + 0.4], [NEAR + 3, NEAR + 3.4], [BED, level + 0.7], dark)
}

// ---------------------------------------------------------------- Bridges

/** Deck or ramp from y0 to y1, its level going from z0 to z1: road, pavements and kerbs. */
function roadway(solid, ground, x, [y0, y1], [z0, z1]) {
  const patch = (a, b, kind, lift, road) => ground.patch(
    [[x + a, y0, z0 + lift], [x + b, y0, z0 + lift], [x + b, y1, z1 + lift], [x + a, y1, z1 + lift]], kind,
    road ? { length: 2000, road: [[a, y0 + 500], [b, y0 + 500], [b, y1 + 500], [a, y1 + 500]] } : {})
  patch(-6, 6, GROUND.street, 0.01, true)
  for (const side of [-1, 1]) {
    const [a, b] = [side * 6, side * 7.65].sort((p, q) => p - q)
    patch(a, b, GROUND.pavement, 0.16)
    const k = x + side * 6, ends = [[k, y0, z0], [k, y1, z1], [k, y1, z1 + 0.16], [k, y0, z0 + 0.16]]
    solid.quad(...(side > 0 ? [ends[1], ends[0], ends[3], ends[2]] : ends), '#8f8778')
  }
}

/** The climb from the ground at `foot` to the deck at `head`, solid underneath, as the plan has it. */
function ramp(solid, ground, x, foot, head, wall) {
  const top = DECK.top, way = Math.sign(head - foot)
  roadway(solid, ground, x, way > 0 ? [foot, head] : [head, foot], way > 0 ? [0.02, top] : [top, 0.02])
  const level = y => top * (y - foot) / (head - foot)
  for (const side of [-1, 1]) {
    const at = x + side * HALF, outward = side * way > 0
    const face = corners => outward ? corners : [...corners].reverse()
    solid.tri(...face([[at, foot, -0.2], [at, head, -0.2], [at, head, top]]), wall, SURF.ashlar)
    solid.tri(...face([[at, foot, -0.2], [at, head, top], [at, foot, 0]]), wall, SURF.ashlar)
    // Parapet along the slope, and blind arches where the wall is tall enough.
    solid.bar([at - side * 0.17, foot, 0.6], [at - side * 0.17, head, top + 0.6], 0.36, 1.1, wall, SURF.ashlar)
    solid.bar([at - side * 0.17, foot, 1.22], [at - side * 0.17, head, top + 1.22], 0.55, 0.14, '#c4bba8')
    for (const share of [0.5, 0.68, 0.86]) {
      const mid = foot + share * (head - foot), half = 2.2
      const crown = level(mid - way * half) - 0.5, spring = Math.max(0.3, crown - half * 0.8)
      const points = [[mid - half, 0], [mid + half, 0]]
      for (let i = 0; i <= 6; i++) {
        const a = Math.PI * i / 6
        points.push([mid + Math.cos(a) * half, spring + Math.sin(a) * (crown - spring)])
      }
      const out = at + side * 0.04, ring = points.map(([y, z]) => [out, y, z])
      for (let i = 1; i < ring.length - 1; i++) {
        const tri = [ring[0], ring[i], ring[i + 1]]
        solid.tri(...(side > 0 ? tri : [tri[0], tri[2], tri[1]]), '#80776a', SURF.ashlar)
      }
    }
  }
}

/** An abutment at a bank, pointed up and down the river to part the water. */
function cutwater(solid, x, bank, into, top, color) {
  const y = d => bank + into * d
  const plan = [[x - HALF, y(0)], [x - HALF - 2.6, y(1.3)], [x - HALF, y(2.6)], [x + HALF, y(2.6)], [x + HALF + 2.6, y(1.3)], [x + HALF, y(0)]]
  // Counter-clockwise seen from above, whichever way it faces.
  if (into > 0) plan.reverse()
  for (let i = 0; i < plan.length; i++) {
    const [ax, ay] = plan[i], [bx, by] = plan[(i + 1) % plan.length]
    if (Math.abs(ay - bank) < 0.01 && Math.abs(by - bank) < 0.01) continue
    solid.quad([ax, ay, BED], [bx, by, BED], [bx, by, top], [ax, ay, top], color, SURF.ashlar)
    solid.tri([ax, ay, top], [bx, by, top], [x, y(1.1), top + 0.8], '#c4bba8')
  }
}

function stoneBridge(solid, ground, x) {
  const stone = '#b0a899', pale = '#c4bba8', dim = '#958f84', top = DECK.top, long = FAR - NEAR
  const arch = y => SOFFIT - 2 * Math.abs(2 * (y - NEAR) / long - 1) ** 4
  const STEPS = 32, ys = Array.from({ length: STEPS + 1 }, (_, i) => NEAR + long * (0.5 - 0.5 * Math.cos(Math.PI * i / STEPS)))
  let run = 0
  for (let i = 0; i < STEPS; i++) {
    const a = ys[i], b = ys[i + 1], za = arch(a), zb = arch(b)
    const next = run + Math.hypot(b - a, zb - za)
    solid.quad([x - HALF, a, za], [x - HALF, b, zb], [x + HALF, b, zb], [x + HALF, a, za], stone, SURF.soffit,
      [[x - HALF, run], [x - HALF, next], [x + HALF, next], [x + HALF, run]])
    run = next
    for (const side of [-1, 1]) {
      const face = (y0, y1, z0, z1, z2, z3, out, color, kind) => {
        const at = x + side * out, corners = [[at, y0, z0], [at, y1, z1], [at, y1, z2], [at, y0, z3]]
        solid.quad(...(side > 0 ? corners : [corners[1], corners[0], corners[3], corners[2]]), color, kind)
      }
      // The ring of arch stones stands proud of the wall above it.
      face(a, b, za, zb, zb + 0.6, za + 0.6, HALF + 0.22, i % 2 ? '#cfc5b0' : '#958f84')
      face(a, b, za + 0.6, zb + 0.6, top - 0.35, top - 0.35, HALF, stone, SURF.ashlar)
      const [p, q] = [x + side * HALF, x + side * (HALF + 0.22)].sort((m, n) => m - n)
      solid.quad([p, a, za], [p, b, zb], [q, b, zb], [q, a, za], dim, SURF.soffit)
    }
  }
  // Ribs across the underside, proud of the arch.
  for (let y = NEAR + 7.75; y < FAR - 2; y += 7.75) {
    const z = arch(y) - 0.16
    solid.box([x - HALF + 0.05, x + HALF - 0.05], [y - 0.45, y + 0.45], [z, arch(y) + 0.1], pale, SURF.soffit, 't')
  }
  for (const side of [-1, 1]) {
    const across = (from, to) => [x + side * from, x + side * to].sort((p, q) => p - q)
    solid.box(across(HALF - 0.1, HALF + 0.45), [NEAR, FAR], [top - 0.35, top + 0.12], pale, 0, 'sn')
    solid.box(across(HALF - 0.36, HALF), [NEAR, FAR], [top, top + 1.1], stone, SURF.ashlar, 'bsn')
    solid.box(across(HALF - 0.48, HALF + 0.12), [NEAR, FAR], [top + 1.1, top + 1.26], pale, 0, 'sn')
    for (let i = 0; i <= 4; i++) {
      const y = NEAR + long * i / 4
      solid.box(across(HALF - 0.55, HALF + 0.5), [y - 0.5, y + 0.5], [top + 0.1, top + 1.5], pale)
      lamp(solid, x + side * (HALF - 0.1), y, top + 1.5)
    }
  }
  for (const [bank, into] of [[NEAR, 1], [FAR, -1]]) {
    cutwater(solid, x, bank, into, 2.6, stone)
    const y = [bank, bank + into * 2.2].sort((p, q) => p - q)
    solid.box([x - HALF - 0.3, x + HALF + 0.3], y, [2.6, arch(bank) + 0.05], dim, SURF.ashlar)
    for (const side of [-1, 1]) {
      const at = [x + side * (HALF + 0.1), x + side * (HALF + 0.6)].sort((p, q) => p - q)
      solid.box(at, [bank - 0.9, bank + 0.9], [2.6, top + 0.1], pale, SURF.ashlar)
    }
  }
}

function lamp(solid, x, y, z) {
  const iron = '#2c2925'
  solid.box([x - 0.09, x + 0.09], [y - 0.09, y + 0.09], [z, z + 2.5], iron)
  solid.box([x - 0.25, x + 0.25], [y - 0.25, y + 0.25], [z + 2.5, z + 3], '#ffd09a', SURF.lamp, '')
  solid.box([x - 0.34, x + 0.34], [y - 0.34, y + 0.34], [z + 3, z + 3.14], iron, 0, '')
}

/** A tied arch of painted steel over a deck on girders. */
function steelBridge(solid, ground, x) {
  const paint = '#4d7157', dark = '#41604a', top = DECK.top, long = FAR - NEAR, rise = 12
  solid.quad([x - HALF, NEAR, top - 0.5], [x - HALF, FAR, top - 0.5], [x + HALF, FAR, top - 0.5], [x + HALF, NEAR, top - 0.5], '#8f8778', SURF.soffit)
  for (const at of [-HALF + 0.3, -2.7, 2.7, HALF - 0.3]) {
    const edge = Math.abs(at) > 5
    solid.box([x + at - 0.3, x + at + 0.3], [NEAR, FAR], [edge ? SOFFIT : SOFFIT + 0.25, top], edge ? paint : dark, SURF.soffit, 't')
  }
  for (let y = NEAR + 3.1; y < FAR - 1; y += 4.4286) {
    solid.box([x - HALF + 0.5, x + HALF - 0.5], [y - 0.18, y + 0.18], [SOFFIT + 0.3, top - 0.45], dark, SURF.soffit, 'tew')
  }
  const curve = y => top + 0.3 + rise * (1 - (2 * (y - NEAR) / long - 1) ** 2)
  const SEGMENTS = 20
  for (const side of [-1, 1]) {
    const at = x + side * (HALF - 0.25)
    for (let i = 0; i < SEGMENTS; i++) {
      const a = NEAR + long * i / SEGMENTS, b = NEAR + long * (i + 1) / SEGMENTS
      solid.bar([at, a, curve(a)], [at, b, curve(b)], 0.55, 0.75, paint)
    }
    for (let i = 1; i < 10; i++) {
      const y = NEAR + long * i / 10
      solid.box([at - 0.08, at + 0.08], [y - 0.08, y + 0.08], [top, curve(y)], '#6f716c', 0, 'bt')
    }
    const rail = x + side * (HALF + 0.05)
    solid.box([rail - 0.06, rail + 0.06], [NEAR, FAR], [top + 1.05, top + 1.17], dark, 0, 'sn')
    solid.box([rail - 0.04, rail + 0.04], [NEAR, FAR], [top + 0.55, top + 0.61], dark, 0, 'sn')
    for (let y = NEAR; y <= FAR; y += 2.48) solid.box([rail - 0.06, rail + 0.06], [y - 0.06, y + 0.06], [top, top + 1.1], dark)
  }
  for (const share of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const y = NEAR + long * share, z = curve(y)
    solid.bar([x - HALF + 0.25, y, z], [x + HALF - 0.25, y, z], 0.3, 0.3, paint)
    if (share < 0.7) solid.bar([x - HALF + 0.25, y, z], [x + HALF - 0.25, y + long * 0.1, curve(y + long * 0.1)], 0.16, 0.16, dark)
  }
  for (const [bank, into] of [[NEAR, 1], [FAR, -1]]) {
    cutwater(solid, x, bank, into, 3.2, '#a8a294')
    const y = [bank, bank + into * 2].sort((p, q) => p - q)
    solid.box([x - HALF, x + HALF], y, [3.2, SOFFIT + 0.02], '#a8a294', SURF.ashlar)
  }
}

function bridges(solid, ground) {
  BRIDGES.forEach((x, i) => {
    const wall = ['#b0a899', '#c2b59d'][i]
    ;[stoneBridge, steelBridge][i](solid, ground, x)
    roadway(solid, ground, x, [NEAR, FAR], [DECK.top, DECK.top])
    ramp(solid, ground, x, DECK.from, NEAR, wall)
    ramp(solid, ground, x, FAR + RAMP, FAR, wall)
    // Under the deck the ramp ends in a wall that stands in the water.
    solid.quad([x + HALF, NEAR, BED], [x - HALF, NEAR, BED], [x - HALF, NEAR, DECK.top], [x + HALF, NEAR, DECK.top], wall, SURF.ashlar)
    solid.quad([x - HALF, FAR, BED], [x + HALF, FAR, BED], [x + HALF, FAR, DECK.top], [x - HALF, FAR, DECK.top], wall, SURF.ashlar)
    // The street runs on into the foot of the ramp.
    ground.rect([x - 6, x + 6], [156, DECK.from], GROUND.street, { level: 0.02, length: 2000, road: [[6, 500], [-6, 500], [-6, 504], [6, 504]] })
    for (const side of [-1, 1]) ground.rect([x + side * 6, x + side * HALF].sort((p, q) => p - q), [156, DECK.from], GROUND.pavement, { level: 0.04 })
  })
}

// ---------------------------------------------------------------- Trees and houses

const BLOB = (() => {
  const p = new THREE.OctahedronGeometry(1, 0).attributes.position, list = []
  for (let i = 0; i < p.count; i += 3) list.push([0, 1, 2].map(j => [p.getX(i + j), p.getZ(i + j) * -1, p.getY(i + j)]))
  return list
})()

const LEAVES = ['#41604a', '#4d7157', '#4a6340', '#5d7048']

/** One crown among many, for where nobody gets near; the trees of the city are in trees.js. */
function tree(solid, rnd, x, y, size) {
  if (!onFlat(x, y)) return
  const color = rnd() < 0.05 ? '#c99a34' : LEAVES[Math.floor(rnd() * LEAVES.length)]
  const tall = size * rnd(0.8, 1.15), turn = rnd(0, 6.28), cos = Math.cos(turn), sin = Math.sin(turn)
  for (const face of BLOB) {
    const points = face.map(([a, b, c]) => {
      // The same corner moves the same way in every face that shares it.
      const lump = 1 + 0.22 * Math.sin(a * 7.1 + b * 13.7 + c * 5.3 + turn * 9)
      return [x + (a * cos - b * sin) * size * lump, y + (a * sin + b * cos) * size * lump, tall * 0.75 + c * tall * lump]
    })
    const normals = face.map(([a, b, c]) => [a * cos - b * sin, a * sin + b * cos, c])
    solid.tri(...points, color, SURF.leaf, points.map(p => [p[0] + p[1], p[2]]), normals)
  }
}

const ROOFS = ['#a5583c', '#8c5a46', '#9a6a50', '#8b8375']
const RENDER = ['#d9cdb6', '#c9b596', '#d4b797', '#e0d6c4', '#bfc3b0', '#b0a899']

/** A house as cheap as it gets: four walls and a hip roof. */
function house(solid, rnd, x, y) {
  const dx = rnd(4, 7), dy = rnd(3.5, 6), z = rnd(3.4, 6.6), color = RENDER[Math.floor(rnd() * RENDER.length)]
  const roof = ROOFS[Math.floor(rnd() * ROOFS.length)]
  solid.box([x - dx, x + dx], [y - dy, y + dy], [0, z], color, SURF.panes, 'tb')
  const a = [x - dx, y - dy, z], b = [x + dx, y - dy, z], c = [x + dx, y + dy, z], d = [x - dx, y + dy, z], peak = [x, y, z + rnd(1.6, 2.8)]
  solid.tri(a, b, peak, roof), solid.tri(b, c, peak, roof), solid.tri(c, d, peak, roof), solid.tri(d, a, peak, roof)
}

function apartments(solid, rnd, x, y) {
  const dx = rnd(6, 11), dy = rnd(5, 9), z = rnd(14, 34), color = RENDER[Math.floor(rnd() * RENDER.length)]
  solid.box([x - dx, x + dx], [y - dy, y + dy], [0, z], color, SURF.panes, 'b')
}

const nearLandmark = (x, y, room = 70) => Math.hypot(x - LANDMARK[0], y - LANDMARK[1]) < room

/** Flat land ends where the slope of the first hills begins. */
const onFlat = (x, y) => Math.hypot(x - 40, y - 20) < 445

/** Blocks of houses thinning out from the last streets. */
function suburbs(solid, ground) {
  const rnd = randomFrom(51)
  const areas = [
    [[-520, -204], [-540, 176]], [[-196, 276], [-540, -246]], [[276, 560], [-520, 168]], [[-400, 520], [386, 470]],
  ]
  for (const [[x0, x1], [y0, y1]] of areas) {
    for (let x = x0; x + 44 <= x1; x += 52) {
      for (let y = y0; y + 30 <= y1; y += 40) {
        const mx = x + 22, my = y + 15
        const out = Math.hypot(Math.max(TOWN[0] - mx, 0, mx - TOWN[1]), Math.max(-232 - my, 0, my - 260))
        if (nearLandmark(mx, my, 90) || !onFlat(mx, my)) continue
        const kind = rnd()
        if (kind < 0.14 + out / 900) {
          for (let i = 0; i < 2; i++) tree(solid, rnd, mx + rnd(-18, 18), my + rnd(-12, 12), rnd(4, 8))
          continue
        }
        ground.rect([x, x + 44], [y, y + 30], GROUND.pavement, { level: 0.16 })
        if (kind > 0.95) {
          apartments(solid, rnd, mx + rnd(-8, 8), my)
          continue
        }
        for (const [ax, ay] of [[11, 8], [33, 8], [11, 22], [33, 22]]) if (rnd() < 0.8 - out / 1200) house(solid, rnd, x + ax + rnd(-2, 2), y + ay)
        if (rnd() < 0.4) tree(solid, rnd, mx, my, rnd(2.5, 4))
      }
    }
  }
}

/** The other half of the city: an embankment, streets and three rows of buildings behind trees. */
function farShore(solid, ground, walls) {
  const rnd = randomFrom(77)
  // Past these the hills stand, and a street would show through their feet.
  const WIDE = [-390, 460]
  const strips = [
    [FAR, 263, GROUND.paving], [263, 274, GROUND.grass], [274, 284, GROUND.street], [284, 312, GROUND.pavement],
    [312, 320, GROUND.street], [320, 350, GROUND.pavement], [350, 358, GROUND.street], [358, 384, GROUND.pavement], [384, 470, GROUND.grass],
  ]
  for (const [y0, y1, kind] of strips) {
    const street = kind === GROUND.street
    ground.rect(WIDE, [y0, y1], kind, street ? { length: 3000, road: [[-6, 500], [-6, 1640], [6, 1640], [6, 500]] } : {})
  }
  for (const x of [[-520, WIDE[0]], [WIDE[1], 620]]) ground.rect(x, [FAR, 470], GROUND.grass)
  const clear = x => BRIDGES.every(at => Math.abs(x - at) > HALF + 3)
  const rows = [
    { y: 290, depth: 15, x: [-330, 440], height: [8, 19], gap: 2 },
    { y: 322, depth: 16, x: [-360, 460], height: [11, 28], gap: 3 },
    { y: 361, depth: 17, x: [-300, 420], height: [12, 44], gap: 14 },
  ]
  const colors = ['#d9cdb6', '#c9b596', '#d4b797', '#e0d6c4', '#cfc5b0', '#bfc3b0', '#a57c5f', '#9a6a50']
  for (const row of rows) {
    let at = row.x[0]
    while (at < row.x[1]) {
      const wide = rnd(13, 25), x0 = at, x1 = at + wide
      at = x1 + rnd(0.3, row.gap)
      if (BRIDGES.some(b => x1 > b - HALF - 1 && x0 < b + HALF + 1)) {
        at = Math.max(at, BRIDGES.find(b => x1 > b - HALF - 1 && x0 < b + HALF + 1) + HALF + 2)
        continue
      }
      if (!onFlat((x0 + x1) / 2, row.y + row.depth)) continue
      const floors = Math.round(rnd(...row.height) / 3.4), h = floors * 3.4
      const color = colors[Math.floor(rnd() * colors.length)]
      const glass = floors > 9 && rnd() < 0.4
      const kind = glass ? KIND.glass : color.startsWith('#a5') || color.startsWith('#9a') ? KIND.brick : KIND.plaster
      building(walls, [x0, x1], [row.y, row.y + row.depth], h, glass ? '#5c6a66' : color, kind, Math.floor(rnd() * 997))
      const mid = (x0 + x1) / 2
      if (rnd() < 0.5) solid.box([mid - 2, mid + 2], [row.y + 4, row.y + 8], [h, h + 2.4], '#b0a899')
      if (rnd() < 0.55) solid.box([x0 + 2, x0 + 4.2], [row.y + 2, row.y + 4.2], [h, h + 1.6], '#4c7a94')
      solid.box([x0, x1], [row.y - 0.3, row.y + 0.1], [h - 0.1, h + 0.7], color, 0, 'b')
    }
  }
  for (let x = -320; x < 430; x += rnd(14, 34)) if (clear(x)) tree(solid, rnd, x, rnd(346, 348), rnd(2.4, 3.6))
  for (let i = 0; i < 130; i++) {
    const x = rnd(-460, 560)
    tree(solid, rnd, x, rnd(372, 386) + (rnd() < 0.3 ? rnd(60, 90) : 0), rnd(4, 8))
  }
}

function building(walls, [x0, x1], [y0, y1], h, color, kind, seed) {
  const sx0 = -y1, sx1 = -y0, z0 = -x1, z1 = -x0
  const put = (ax, az, bx, bz) => {
    const wide = Math.hypot(bx - ax, bz - az)
    const bay = wide / Math.max(1, Math.round(wide / (kind === KIND.glass ? 1.7 : 2.9)))
    walls.face([[ax, 0, az], [bx, 0, bz], [bx, h, bz], [ax, h, az]], [[0, 0], [wide, 0], [wide, h], [0, h]], color, kind, seed, bay, FLOOR, h)
  }
  put(sx0, z1, sx1, z1), put(sx1, z0, sx0, z0), put(sx1, z1, sx1, z0), put(sx0, z0, sx0, z1)
  walls.face([[sx0, h, z1], [sx1, h, z1], [sx1, h, z0], [sx0, h, z0]], [[sx0, z1], [sx1, z1], [sx1, z0], [sx0, z0]], '#8b8375', KIND.roof, seed)
}

// ---------------------------------------------------------------- Horizon

/** Flat land past the edge of the ground the streets lay, so that nothing ends in the void. */
function outerGround(ground) {
  const E = 1150
  for (const [x, y] of [
    [[-E, -520], [-E, NEAR]], [[620, E], [-E, NEAR]], [[-520, 620], [-E, -560]],
    [[-E, -520], [FAR, 470]], [[620, E], [FAR, 470]], [[-E, E], [470, E]],
  ]) ground.rect(x, y, GROUND.grass)
}

/** Smooth noise round a circle with `n` knots, from -1 to 1. */
function around(rnd, n) {
  const knots = Array.from({ length: n }, () => rnd(-1, 1))
  return angle => {
    const t = (angle / TURN % 1 + 1) % 1 * n, i = Math.floor(t)
    return THREE.MathUtils.lerp(knots[i % n], knots[(i + 1) % n], THREE.MathUtils.smoothstep(t - i, 0, 1))
  }
}
const TURN = Math.PI * 2

/** Three rings of wooded hills, each taller and farther, which the haze pulls apart. */
function hills(solid) {
  const rnd = randomFrom(9), middle = [40, 20], COUNT = 220, CROWNS = 760
  const rings = [
    { radius: 545, low: 10, high: 50, color: '#3f5c3c', valley: 1 },
    { radius: 655, low: 32, high: 98, color: '#46644a', valley: 0.8 },
    { radius: 772, low: 52, high: 186, color: '#4d6b55', valley: 0.35 },
  ]
  // Distance from the crest and share of its height, from the foot on this side to the back.
  const profile = [[-96, 0], [-78, 0.16], [-60, 0.36], [-42, 0.57], [-25, 0.77], [-11, 0.92], [0, 1], [9, 1.02], [40, 0.5]]
  rings.forEach(({ radius, low, high, color, valley }, ring) => {
    const crest = [[5, 0.5], [11, 0.34], [26, 0.17], [61, 0.08]].map(([n, share]) => [around(rnd, n), share])
    const bend = around(rnd, 7), spurs = around(rnd, 58), folds = around(rnd, 131), crowns = [around(rnd, 520), around(rnd, 210)]
    const on = (a, d) => [middle[0] + Math.cos(a) * d, middle[1] + Math.sin(a) * d]
    const far = a => radius + 26 * bend(a)
    const tall = a => {
      const open = 1 - valley * (1 - THREE.MathUtils.smoothstep(Math.abs(on(a, far(a))[1] - (NEAR + FAR) / 2), 40, 190))
      return Math.max(0.3, THREE.MathUtils.lerp(low, high, 0.5 + 0.85 * crest.reduce((sum, [wave, share]) => sum + share * wave(a), 0)) * open)
    }
    const grid = []
    for (let i = 0; i <= COUNT; i++) {
      const a = (i % COUNT) / COUNT * TURN, r = far(a), h = tall(a)
      // Spurs run down between gullies, deepest half way up.
      grid.push(profile.map(([d, share]) => {
        const gully = share * (1 - share) * 4 * (0.6 * spurs(a + d * 2e-4) + 0.3 * folds(a - d * 3e-4))
        return [...on(a, r + d - 16 * gully), h * Math.max(0, share + 0.2 * gully)]
      }))
    }
    const normal = (i, j) => {
      const at = k => grid[(k + COUNT) % COUNT]
      // The crest is lit like the slope below it, or it would shine as one long line.
      const a = at(i + 1)[j], b = at(i - 1)[j], c = grid[i][Math.min(j + 1, profile.length - 3)], d = grid[i][Math.min(Math.max(j - 1, 0), profile.length - 4)]
      const u = new THREE.Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2]), v = new THREE.Vector3(c[0] - d[0], c[1] - d[1], c[2] - d[2])
      const n = v.cross(u).normalize()
      return (n.z < 0 ? n.negate() : n).toArray()
    }
    // Metres along the ring, and the share of the height plus ten for each ring: the shader has no other way to tell.
    const uv = (i, j) => [i / COUNT * TURN * radius, profile[j][1] * 0.98 + ring * 10]
    for (let i = 0; i < COUNT; i++) {
      for (let j = 0; j < profile.length - 1; j++) {
        // Seen from the middle of town.
        const at = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]].map(([p, q]) => ({ point: grid[p][q], normal: normal(p % COUNT, q), uv: uv(p, q) }))
        for (const tri of [[at[0], at[1], at[2]], [at[0], at[2], at[3]]]) {
          solid.tri(...tri.map(v => v.point), color, SURF.hill, tri.map(v => v.uv), tri.map(v => v.normal))
        }
      }
    }
    // Crowns of trees against the sky.
    const row = Array.from({ length: CROWNS + 1 }, (_, i) => {
      const a = i / CROWNS * TURN, h = tall(a), [x, y] = on(a, far(a) - 1), wood = THREE.MathUtils.smoothstep(h, 6, 24)
      return { foot: [x, y, h - 5], top: [x, y, h + wood * (3 + 2.4 * crowns[0](a) + 2.2 * crowns[1](a))], uv: [a * radius, 0.98 + ring * 10], normal: [-Math.cos(a) * 0.9, -Math.sin(a) * 0.9, 0.42] }
    })
    for (let i = 0; i < CROWNS; i++) {
      const p = row[i], q = row[i + 1]
      for (const [points, ends] of [[[p.foot, p.top, q.top], [p, p, q]], [[p.foot, q.top, q.foot], [p, q, q]]]) {
        solid.tri(...points, color, SURF.hill, ends.map(v => v.uv), ends.map(v => v.normal))
      }
    }
  })
}

// ---------------------------------------------------------------- Water

const WATER_VERTEX = `
varying vec3 vWorld;
#include <fog_pars_vertex>
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vec4 mvPosition = viewMatrix * vec4(vWorld, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`

const WATER_FRAGMENT = `
varying vec3 vWorld;
uniform vec3 sun;
uniform float time;
uniform sampler2D sky;
uniform float skyTurn;
#include <fog_pars_fragment>
${GLSL}

// Slope of one train of ripples, fading out before it gets finer than the pixels.
vec2 wave(vec2 p, vec2 way, float len, float steep, float pixel) {
  float k = 6.2832 / len;
  float seen = clamp(1.6 - 4.0 * pixel / len, 0.0, 1.0);
  return way * cos(dot(way, p) * k + time * sqrt(9.8 * k)) * steep * seen;
}

// The same lookup as the dome of sky.js, haze at the horizon included.
vec3 skyColor(vec3 d) {
  vec2 uv = vec2(atan(d.z, d.x) / 6.283185 + skyTurn, asin(clamp(d.y, 0.0, 1.0)) / 1.570796);
  vec3 color = linearToOutputTexel(vec4(textureLod(sky, uv, 0.0).rgb, 1.0)).rgb;
  return mix(hazeAt(d), color, smoothstep(-0.01, 0.13, d.y));
}

void main() {
  // Metres of the city: x ahead, y to the left.
  vec2 p = vec2(-vWorld.z, -vWorld.x) * 8.0;
  vec2 foot = fwidth(p);
  float pixel = max(foot.x, foot.y);
  vec2 bent = p + 4.5 * vec2(noise(p * 0.09 + time * 0.05), noise(p * 0.09 + 7.0 - time * 0.04))
    + 1.1 * vec2(noise(p * 0.55 - time * 0.11), noise(p * 0.55 + 3.0 + time * 0.09));
  vec2 slope = wave(bent, vec2(0.92, 0.39), 7.3, 0.018, pixel) + wave(bent, vec2(0.35, -0.94), 4.1, 0.022, pixel)
    + wave(bent, vec2(-0.71, -0.7), 2.3, 0.022, pixel) + wave(bent, vec2(-0.2, 0.98), 1.3, 0.024, pixel)
    + wave(bent, vec2(0.6, 0.8), 0.71, 0.022, pixel);
  slope *= 0.45 + 1.1 * noise(p * 0.06 + vec2(time * 0.06, 0.0));

  vec3 view = normalize(cameraPosition - vWorld);
  vec3 normal = normalize(vec3(slope.y, 1.0, slope.x));
  vec3 way = reflect(-view, normal);
  way.y = max(way.y, 0.015);
  way = normalize(way);

  float quay = min(p.y - ${NEAR.toFixed(1)}, ${FAR.toFixed(1)} - p.y);
  float shore = 1.0 - smoothstep(0.0, 11.0, quay);
  vec3 deep = mix(vec3(0.028, 0.066, 0.066), vec3(0.034, 0.062, 0.032), shore);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(normal, view), 0.0), 4.0);
  // The hills stand up to a tenth of the way to the zenith, in ridges nobody can tell apart in water.
  float ridge = 0.1 + 0.07 * noise(vec2(atan(way.z, way.x) * 5.0, 3.0));
  vec3 mirrored = mix(vec3(0.47, 0.55, 0.53), skyColor(way), smoothstep(ridge - 0.03, ridge + 0.03, way.y)) * mix(0.9, 0.66, shore);

  // What stands over the water: the quays and the two decks, traced in metres.
  vec3 still = reflect(-view, normalize(mix(normal, vec3(0.0, 1.0, 0.0), 0.55)));
  vec3 at = vec3(p, ${WATER.toFixed(2)}), ray = vec3(-still.z, -still.x, max(still.y, 0.015));
  float bank = ray.y > 0.0 ? ${FAR.toFixed(1)} : ${NEAR.toFixed(1)};
  float t = abs(bank - at.y) / max(abs(ray.y), 1e-4);
  float stone = 1.0 - smoothstep(-0.4, 0.5, at.z + ray.z * t);
  t = (${SOFFIT.toFixed(2)} - at.z) / ray.z;
  vec2 hit = at.xy + ray.xy * t;
  float across = min(abs(hit.x - ${BRIDGES[0].toFixed(1)}), abs(hit.x - ${BRIDGES[1].toFixed(1)}));
  float under = (1.0 - smoothstep(7.6, 8.8, across)) * step(${NEAR.toFixed(1)}, hit.y) * step(hit.y, ${FAR.toFixed(1)});
  // Far away the broken edges of a reflection read as litter on the water, so they fade.
  under *= 1.0 - 0.75 * smoothstep(0.08, 0.5, pixel);
  float solid = max(stone, under) * 0.72;
  float share = clamp(fresnel * 1.15, 0.0, 1.0);

  // The sky is a finished picture, so it is mixed in after tone mapping.
  vec3 color = mix(deep, vec3(0.1, 0.085, 0.062), solid * share);
  float open = 1.0 - max(stone, under);
  // The sun in the water: every small facet that happens to face it flashes. Facets finer than a
  // pixel cannot be told apart, so there the flashes give way to an even sheen.
  float toSun = max(dot(way, sun), 0.0);
  float fine = clamp(1.5 - pixel / 0.09, 0.0, 1.0), coarse = clamp(1.5 - pixel / 0.3, 0.0, 1.0);
  vec2 drift = vec2(time * 0.5, -time * 0.4);
  vec2 facet = (vec2(noise(p * 6.0 + drift * 5.0), noise(p * 6.0 + 17.0 - drift * 4.0)) - 0.5) * 0.34 * fine
    + (vec2(noise(p * 3.1 + drift * 2.0), noise(p * 3.1 + 5.0 - drift)) - 0.5) * 0.2 * coarse;
  vec3 flash = reflect(-view, normalize(normal + vec3(facet.y, 0.0, facet.x)));
  float faces = dot(flash, sun), blur = fwidth(faces);
  float hit_ = smoothstep(0.988 - blur, 0.999 + blur, faces) * coarse;
  float sheen = pow(toSun, mix(60.0, 90.0, coarse)) * mix(0.75, 0.3, coarse) + pow(toSun, 14.0) * 0.13;
  vec3 glint = vec3(1.0, 0.72, 0.42) * open * (hit_ * 1.1 + sheen);

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb = mix(gl_FragColor.rgb, mirrored, share * (1.0 - solid)) + glint;
  #include <fog_fragment>
}`

/** Where the sun is in the picture of the sky, as a share of its width: sky.js. */
const SUN_IN_PICTURE = 0.609

function water(sun, sky) {
  const [x0, x1] = REACH
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(
    [[x0, NEAR], [x1, NEAR], [x1, FAR], [x0, FAR]].flatMap(([x, y]) => [-y, WATER, -x]), 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  const material = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      time: { value: 0 }, sun: { value: new THREE.Vector3() }, sky: { value: null }, skyTurn: { value: SUN_IN_PICTURE - Math.atan2(sun.z, sun.x) / 2 / Math.PI },
    }]),
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
  })
  material.uniforms.sun.value.copy(sun)
  // Set after the merge, which would copy the picture.
  material.uniforms.sky.value = sky
  return { geometry, material }
}

/**
 * Adds the paving to `ground` and the far buildings to `walls`, which the city draws anyway, and
 * returns what needs its own draw: stone, steel, trees and hills in one mesh, and the water.
 * `sun` points at the sun, in the axes of the scene; `sky` is the picture of the dome.
 */
export function layRiver(ground, walls, sun, sky, grain) {
  const solid = new Solid()
  quays(solid, ground)
  bridges(solid, ground)
  farShore(solid, ground, walls)
  suburbs(solid, ground)
  outerGround(ground)
  hills(solid)
  const surface = water(sun, sky)
  return {
    solid: { geometry: solid.geometry(), material: solidMaterial(grain) },
    water: surface,
    update(time) {
      surface.material.uniforms.time.value = time % 3600
    },
  }
}
