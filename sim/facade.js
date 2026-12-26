// The walls of the city. A wall is only four corners: windows, reveals, bricks and lit rooms are
// worked out for each pixel, so they stay sharp up close and blend into their average far away.
import * as THREE from 'three'
import { GRAIN, GRAIN_GLSL } from './grain.js'
import { FLOOR } from './plan.js'

/** What a surface is made of, as the shader knows it. Up to `glass` it is a wall with windows. */
export const KIND = { plaster: 0, brick: 1, stone: 2, glass: 3, roof: 4, plain: 5, tile: 6, rail: 7, stripes: 8, lamp: 9 }

/** How the ground floor of a wall goes, added up. */
export const GROUND_FLOOR = { tall: 1, shops: 2 }
export const SHOP_RISE = FLOOR * 1.25

/** Noise, and lines that never flicker. */
export const GLSL = `
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/** Share of a pixel as wide as w around x that lies between a and b. */
float cover(float x, float a, float b, float w) {
  return clamp((min(x + w * 0.5, b) - max(x - w * 0.5, a)) / w, 0.0, 1.0);
}
float inside(vec2 p, vec4 box, vec2 w) {
  return cover(p.x, box.x, box.z, w.x) * cover(p.y, box.y, box.w, w.y);
}
`

// Colours written in the shader are linear, the palette is not.
const rgb = hex => `vec3(${new THREE.Color(hex).toArray().map(v => v.toFixed(4)).join(', ')})`

const PARS = `
varying vec4 vWall;
varying vec4 vLook;
varying vec3 vSee;
varying vec3 vSun;
varying float vHigh;
${GLSL}
${GRAIN_GLSL}
/** What a window pane mirrors: the sky, and below it the roofs across the street. */
vec3 mirrored(vec3 way, vec3 sun, float seed, float soft) {
  float up = way.y;
  float near = clamp(0.5 + 0.5 * dot(way, sun), 0.0, 1.0);
  vec3 haze = mix(${rgb('#9fabb6')}, ${rgb('#e2bf94')}, near * near) * 1.35;
  vec3 sky = mix(haze, vec3(0.24, 0.45, 0.8), pow(max(up, 0.0), 0.5));
  sky *= 0.9 + 0.2 * noise(vec2(way.x * 3.0 + seed, up * 9.0));
  // Blocks of different heights, by bearing and elevation so that edges stay upright and level.
  float level = max(length(way.xz), 0.2);
  float plot = way.x / max(way.z, 0.25) * 2.5 + seed * 0.37, rise = up / level;
  float blend = smoothstep(0.5 - 0.06 - soft, 0.5 + 0.06 + soft, fract(plot));
  vec2 pick = vec2(floor(plot - 0.5), floor(plot - 0.5) + 1.0);
  float next = smoothstep(0.5 - 0.04 - soft * 0.5, 0.5 + 0.04 + soft * 0.5, fract(plot - 0.5));
  float roofs = 0.08 + 0.4 * mix(mix(hash(vec2(pick.x, 0.5)), hash(vec2(pick.y, 0.5)), next), 0.5, soft);
  float floors = mix(step(0.45, fract(rise * 11.0)), 0.55, max(soft, 0.8));
  vec3 across = mix(${rgb('#4b4844')}, ${rgb('#a89f8e')}, mix(hash(vec2(pick.x, 3.5)), hash(vec2(pick.y, 3.5)), next)) * (0.8 + 0.3 * floors);
  across = mix(${rgb('#3d3933')}, across, smoothstep(-0.25, 0.05, rise));
  vec3 color = mix(across, sky, smoothstep(roofs - 0.015 - 0.15 * soft, roofs + 0.015 + 0.15 * soft, rise));
  return color + vec3(1.0, 0.7, 0.4) * pow(max(dot(way, sun), 0.0), 60.0);
}
/** Goods on shelves along a wall of a shop. */
vec3 shelves(vec2 q, float wide, float dice, float soft) {
  float goods = hash(vec2(floor(q.x / 0.42), floor(q.y / 0.6)) + dice * 40.0);
  vec3 ware = goods < 0.25 ? ${rgb('#8c5a46')} : goods < 0.5 ? ${rgb('#41604a')} : goods < 0.7 ? ${rgb('#4c7a94')} : goods < 0.85 ? ${rgb('#d4b797')} : ${rgb('#9c4434')};
  float seen = clamp(2.0 - soft / 0.12, 0.0, 1.0);
  float item = mix(0.6, cover(mod(q.x, 0.42), 0.05, 0.37, soft) * cover(mod(q.y, 0.6), 0.08, 0.42, soft), seen);
  float range = inside(q, vec4(0.25, 0.55, wide - 0.25, 2.35), vec2(soft));
  vec3 color = mix(${rgb('#c9b596')}, ware, item * range);
  return mix(color, ${rgb('#3d3933')}, mix(0.12, cover(mod(q.y, 0.6), 0.0, 0.07, soft), seen) * range);
}
/** The room behind a window, seen from a point of the pane: a box with a few things in it. */
vec3 interior(vec2 p, vec3 see, vec2 size, float dice, float other, float soft, bool shop) {
  float deep = shop ? 2.6 + other : 3.6 + 2.0 * other;
  vec3 way = -see / max(see.z, 0.12);
  way.xy = mix(way.xy, vec2(1e-4), vec2(lessThan(abs(way.xy), vec2(1e-4))));
  vec2 side = (step(0.0, way.xy) * size - p) / way.xy;
  float t = min(deep, min(side.x, side.y));
  vec3 hit = vec3(p + way.xy * t, t);
  vec3 paint = dice < 0.33 ? ${rgb('#d4b797')} : dice < 0.66 ? ${rgb('#b9bda8')} : ${rgb('#d9cdb6')};
  vec3 color;
  if (t >= deep - 1e-3) {
    vec2 q = hit.xy;
    color = paint;
    float x = size.x * (0.15 + 0.5 * fract(dice * 7.0)), y = size.x * (0.2 + 0.5 * fract(other * 5.0));
    color = mix(color, ${rgb('#8f7252')} * 0.55, inside(q, vec4(x, 0.0, x + 1.1, 0.9 + other), vec2(soft)));
    color = mix(color, dice > 0.5 ? ${rgb('#41604a')} : ${rgb('#8c5a46')}, inside(q, vec4(y, 1.6, y + 0.7, 2.15), vec2(soft)));
    color = mix(color, ${rgb('#2c2925')}, inside(q, vec4(size.x - 0.85, 0.0, size.x - 0.15, 2.1), vec2(soft)) * step(0.6, other));
    if (shop) {
      color = shelves(q, size.x, dice, soft);
      color = mix(color, ${rgb('#8f7252')} * 0.6, inside(q, vec4(size.x * other * 0.5, 0.0, size.x * other * 0.5 + 1.4, 1.05), vec2(soft)));
    }
  } else if (side.x < side.y) {
    color = shop ? shelves(vec2(hit.z, hit.y), deep, dice + 0.3, soft) * 0.8 : paint * 0.72;
  } else if (way.y > 0.0) {
    color = ${rgb('#ece6d8')} * 0.8;
    color = mix(color, vec3(2.2), inside(hit.xz, shop ? vec4(0.3, 0.8, size.x - 0.3, 1.15) : vec4(size.x * 0.3, 1.2, size.x * 0.7, 1.9), vec2(soft)));
  } else {
    color = ${rgb('#8f7252')} * 0.6;
  }
  return color * (1.0 - 0.07 * t);
}
`

const WALL = `
float glassy = 0.0, matte = roughness;
vec2 lean = vec2(0.0);
vec3 glow = vec3(0.0);
{
  float kind = vLook.x, seed = vLook.y, bay = vLook.z;
  vec2 at = vWall.xy;
  vec2 w = max(fwidth(at), vec2(1e-4));
  float far = max(w.x, w.y);
  vec3 wall = diffuseColor.rgb;
  // Close by and, six times as large, in broad patches. No two buildings start at the same spot.
  float coat = (kind > 0.5 && kind < 2.5) || (kind > 5.5 && kind < 6.5) ? ${GRAIN.stone}.0 : kind > 3.5 && kind < 4.5 ? ${GRAIN.screed}.0 : ${GRAIN.plaster}.0;
  vec2 from = at + vec2(fract(seed * 0.377), fract(seed * 0.619)) * 24.0;
  vec4 skin = grain(from, coat), broad = grain(from / 6.1, coat);
  float stain = clamp(0.5 + 3.0 * (broad.z - 0.47), 0.0, 1.0);
  // Glass, lamps, awnings and rails have none of it.
  float worn = kind < 2.5 || (kind > 3.5 && kind < 4.5) ? 1.0 : kind > 4.5 && kind < 6.5 ? 0.7 : 0.0;
  if (kind > 3.5) {
    wall *= (0.88 + 0.22 * stain) * (1.0 + worn * 1.3 * (skin.z - 0.47));
    lean = skin.xy * worn * 0.7;
    if (kind < 4.5) {
      // Bitumen in sheets, bare screed, a pale coat or the red one, by building.
      float type = fract(seed * 0.1373);
      wall *= type < 0.32 ? vec3(0.56, 0.56, 0.58) : type < 0.62 ? vec3(1.0) : type < 0.84 ? vec3(1.3, 1.3, 1.28) : vec3(1.02, 0.62, 0.5);
      if (type < 0.32) {
        float seen = clamp(1.6 - w.x / 0.2, 0.0, 1.0);
        wall *= 1.0 + seen * (0.24 * (hash(vec2(floor(at.x), seed)) - 0.5) - 0.3 * cover(fract(at.x), 0.0, 0.06, w.x));
        // The sheets lap over each other.
        lean = lean * 0.5 + vec2(0.5 * seen * cover(fract(at.x), 0.0, 0.06, w.x), 0.0);
      }
      // Where water stands after rain, and the rim that it leaves.
      float pool = noise(at * 0.27 + seed) + 0.12 * noise(at * 1.9);
      matte = mix(skin.w, 0.62, smoothstep(0.6, 0.68, pool));
      wall *= 1.0 - 0.2 * smoothstep(0.6, 0.68, pool) - 0.12 * (smoothstep(0.56, 0.6, pool) - smoothstep(0.6, 0.66, pool));
    } else if (kind > 5.5 && kind < 6.5) {
      // Terracotta tiles: courses up the slope, each tile a half round.
      float row = floor(at.y / 0.34), across = at.x / 0.24 + 0.5 * mod(row, 2.0);
      float seenRow = clamp(2.0 - w.y / 0.11, 0.0, 1.0), seenTile = clamp(2.0 - w.x / 0.07, 0.0, 1.0);
      float course = 1.0 - 0.45 * cover(mod(at.y, 0.34), 0.0, 0.09, w.y) + 0.12;
      wall *= mix(1.0, course, seenRow);
      wall *= mix(1.0, 0.78 + 0.34 * sin(fract(across) * 3.14159), seenTile);
      wall *= mix(1.0, 0.82 + 0.36 * hash(vec2(floor(across), row) + seed), seenRow * seenTile);
      // The relief goes before the colour does: thin edges that catch the sun would flicker.
      lean = lean * 0.5 + vec2(0.45 * clamp(1.5 - w.x / 0.05, 0.0, 1.0) * cos(fract(across) * 3.14159),
        0.3 * clamp(1.5 - w.y / 0.07, 0.0, 1.0) * cover(mod(at.y, 0.34), 0.0, 0.09, w.y));
      matte = 0.8;
    } else if (kind > 6.5 && kind < 7.5) {
      float seen = clamp(2.0 - w.x / 0.05, 0.0, 1.0);
      float bars = mix(0.3, cover(mod(at.x, 0.16), 0.0, 0.045, w.x), seen);
      bars = max(bars, cover(at.y, 0.94, 1.1, w.y));
      wall = mix(wall * 0.34, ${rgb('#2c2925')}, bars);
    } else if (kind > 7.5 && kind < 8.5) {
      float seen = clamp(2.0 - w.x / 0.25, 0.0, 1.0);
      wall = mix(wall, ${rgb('#d9cdb6')}, mix(0.5, cover(mod(at.x, 0.8), 0.0, 0.4, w.x), seen));
    } else if (kind > 8.5) {
      float seen = clamp(2.0 - w.x / 0.3, 0.0, 1.0);
      float slot = mix(0.6, cover(mod(at.x, 1.1), 0.2, 0.9, w.x), seen);
      glow = ${rgb('#ffd09a')} * slot * 1.7;
      wall *= 0.35;
    }
    diffuseColor.rgb = wall;
  } else {
    float flags = vLook.w + 0.5;
    bool tall = mod(flags, 2.0) >= 1.0, shops = flags >= 2.0;
    float rise = tall ? ${SHOP_RISE.toFixed(3)} : 0.0;
    bool shop = at.y < rise;
    float storey = shop ? rise : vWall.z;
    vec2 cell = vec2(bay, storey);
    vec2 id = vec2(floor(at.x / bay), shop ? -1.0 : floor((at.y - rise) / storey));
    vec2 p = vec2(mod(at.x, bay), shop ? at.y : mod(at.y - rise, storey));
    bool windows = shop || rise + (id.y + 1.0) * storey < vWall.w + 0.05;
    windows = windows && at.y < vWall.w;
    bool storefront = shop && shops;

    // left, bottom, right and top of the opening, and how deep it sits
    float tallness = storey / ${FLOOR.toFixed(2)};
    vec4 box = kind < 0.5 ? vec4(bay * 0.27, 0.95 * tallness, bay * 0.73, 2.55 * tallness)
      : kind < 1.5 ? vec4(bay * 0.24, 0.8 * tallness, bay * 0.76, 2.7 * tallness)
      : kind < 2.5 ? vec4(bay * 0.16, 0.7 * tallness, bay * 0.84, 2.8 * tallness) : vec4(0.04, 0.05, bay - 0.04, storey - 0.55);
    float depth = kind < 2.5 ? 0.3 : 0.05;
    if (shop) box = vec4(bay * 0.07, shops ? 0.45 : 1.1, bay * 0.93, rise - 1.0), depth = 0.4;

    // Bricks and joints, only where they are wider than a pixel.
    if (kind > 0.5 && kind < 1.5) {
      float row = floor(at.y / 0.16);
      vec2 brick = vec2(at.x / 0.46 + 0.5 * mod(row, 2.0), at.y / 0.16);
      vec2 edge = min(fract(brick), 1.0 - fract(brick)) * vec2(0.46, 0.16);
      float seen = clamp(1.5 - far / 0.05, 0.0, 1.0);
      wall *= mix(1.0, 0.88 + 0.24 * hash(floor(brick) + seed), seen);
      wall = mix(wall, wall * 0.6 + 0.09, seen * (1.0 - smoothstep(0.006, 0.02, min(edge.x, edge.y))));
      lean = skin.xy * 0.5 + 0.8 * seen * bevel(fract(brick) * vec2(0.46, 0.16), vec2(0.46, 0.16), 0.026, far);
    } else if (kind > 1.5 && kind < 2.5) {
      vec2 slab = vec2(at.x / bay, (at.y - rise) / storey);
      vec2 edge = min(fract(slab), 1.0 - fract(slab)) * cell;
      float seen = clamp(1.4 - far / 0.3, 0.0, 1.0);
      wall *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.05 + far, min(edge.x, edge.y))) * seen;
      lean = skin.xy * 0.5 + 0.7 * seen * bevel(fract(slab) * cell, cell, 0.09, far);
    } else if (kind > 2.5) {
      // Spandrels weather unevenly.
      float each = hash(vec2(id.x * 0.37, id.y) + seed);
      wall *= mix(1.0, 0.78 + 0.46 * each, clamp(2.0 - far / 0.9, 0.0, 1.0));
      wall *= 0.9 + 0.25 * noise(vec2(at.y * 0.09, seed));
      wall = mix(wall, wall * 1.9 + 0.02, cover(p.y, storey - 0.14, storey, w.y) * clamp(2.0 - far / 0.3, 0.0, 1.0));
    } else {
      lean = skin.xy;
    }
    wall *= (0.9 + 0.18 * stain) * (1.0 + worn * (coat < 0.5 ? 1.5 : 1.0) * (skin.z - 0.47));
    matte = mix(roughness, skin.w, worn);
    // Rain runs down from the sills and the roof.
    float run = noise(vec2(at.x * 2.3, at.y * 0.12) + seed);
    run = mix(run, 0.5, smoothstep(0.2, 0.8, far));
    wall *= 1.0 - 0.13 * run * step(kind, 2.5);
    wall *= 1.0 - (0.14 + 0.3 * run) * exp(-max(vWall.w - at.y, 0.0) / 1.4) * step(at.y, vWall.w);

    if (windows) {
      vec3 see = normalize(vSee), sun = normalize(vSun);
      vec2 behind = p - see.xy / max(see.z, 0.15) * depth;
      float open = inside(p, box, w), glass = open * inside(behind, box, w);
      float mean = (box.z - box.x) * (box.w - box.y) / (cell.x * cell.y);
      float blur = smoothstep(0.35, 1.1, max(w.x / cell.x, w.y / cell.y));
      open = mix(open, mean, blur), glass = mix(glass, mean * 0.8, blur);

      // The reveal shades the glass and itself.
      vec2 towards = behind + sun.xy / max(sun.z, 0.08) * depth;
      float sunny = sun.z > 0.0 ? mix(inside(towards, box, w + 0.03), 0.6, blur) : 1.0;

      float dice = hash(id + seed), other = hash(id * 1.7 + seed + 9.0);
      // Frame and bars.
      vec2 size = box.zw - box.xy, q = behind - box.xy;
      float bars = shop ? 1.0 : kind > 2.5 ? 1.0 : 2.0;
      float pane = size.x / bars, bar = kind > 2.5 ? 0.04 : 0.06;
      float frame = 1.0 - cover(mod(q.x, pane), bar, pane - bar, w.x) * cover(q.y, bar, size.y - bar, w.y);
      if (storefront) frame = max(frame, cover(q.y, size.y * 0.74, size.y * 0.74 + 0.08, w.y));
      frame = mix(frame, 0.12, blur);
      vec3 frames = kind > 2.5 ? ${rgb('#3d3933')} : other > 0.5 ? ${rgb('#b0a899')} : ${rgb('#3d3933')};

      float lit = storefront ? 0.3 : 0.857;
      float on = mix(step(lit, dice), 1.0 - lit, blur);
      float close = 1.0 - smoothstep(0.035, 0.12, far);
      vec3 room = ${rgb('#8f8676')} * (0.7 + 0.5 * other) * (0.5 + 0.8 * mix(clamp(behind.y / storey, 0.0, 1.0), 0.6, blur));
      if (close > 0.0 && glass > 0.0) {
        vec3 near = interior(behind, see, cell, dice, other, far * 1.5, storefront);
        room = mix(room, near, close);
      }
      float drop = other < 0.55 || kind > 2.5 || shop ? 0.0 : (other - 0.55) * 1.6; // how far the blind is down
      float blind = mix(cover(q.y, size.y * (1.0 - drop), size.y, w.y) * step(0.01, drop), 0.16 * step(kind, 2.5), blur);
      room = mix(room, ${rgb('#c9b596')} * (0.75 + 0.4 * dice), blind * 0.85);
      vec3 lamp = mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.68, 0.36), other);
      glow = room * lamp * on * glass * (1.0 - frame) * (storefront ? 1.15 : 0.95);
      room *= storefront ? 0.3 : 0.11;

      // Each pane sits a little askew, so the sky in it differs from its neighbours.
      vec2 tilt = (vec2(hash(id * 3.1 + seed), hash(id * 5.3 + seed)) - 0.5) * (kind > 2.5 ? 0.11 : 0.07);
      tilt += (vec2(p.x / cell.x, p.y / cell.y) - 0.5) * 0.04;
      vec3 face = normalize(vec3(tilt * (1.0 - blur), 1.0));
      vec3 way = reflect(-see, face);
      float facing = clamp(dot(see, face), 0.0, 1.0);
      float fresnel = (kind > 2.5 ? 0.54 : 0.2) + 0.6 * pow(1.0 - facing, 3.0);
      if (storefront) fresnel *= 0.55;
      vec3 tint = kind > 2.5 ? mix(vec3(0.82, 0.95, 0.93), vec3(1.0, 0.9, 0.76), step(0.55, fract(seed * 0.173))) : vec3(1.0);
      glow += mirrored(way, sun, seed, smoothstep(0.03, 0.15, far)) * tint * fresnel * glass * (1.0 - frame) * (1.0 - 0.75 * blind);

      vec3 reveal = wall * 0.62;
      vec3 deep = mix(room, frames, frame);
      wall = mix(wall, mix(reveal, deep, glass / max(open, 1e-3)) * mix(0.62, 1.0, sunny), open);
      glassy = glass * (1.0 - frame);
      lean *= 1.0 - open;
      // A sill that catches the light, and the dirt that runs from it.
      if (!shop && kind < 2.5) {
        float under = cover(p.x, box.x - 0.1, box.z + 0.1, w.x) * cover(p.y, box.y - 0.9, box.y - 0.14, w.y);
        wall *= 1.0 - 0.16 * (1.0 - blur) * under * run * smoothstep(box.y - 0.9, box.y - 0.14, p.y);
        wall = mix(wall, ${rgb('#c9bfa9')}, (1.0 - blur) * cover(p.x, box.x - 0.12, box.z + 0.12, w.x) * cover(p.y, box.y - 0.15, box.y, w.y));
      }
    }
    diffuseColor.rgb = wall;
  }
  diffuseColor.rgb *= 1.0 - 0.38 * exp(-max(vHigh, 0.0) / 2.6);
}
`

/** `sun` points at the sun, in the axes of the scene. `grain` is the picture of bakeGrain. */
export function facadeMaterial(sun, grain) {
  // Back faces alone let the sun leak round thin fins and ledges, in stripes.
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, shadowSide: THREE.DoubleSide })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { towardsSun: { value: sun }, grainMap: { value: grain } })
    shader.vertexShader = `attribute vec4 wall;\nattribute vec4 look;\nuniform vec3 towardsSun;
      varying vec4 vWall;\nvarying vec4 vLook;\nvarying vec3 vSee;\nvarying vec3 vSun;\nvarying float vHigh;\n` + shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
      vWall = wall;
      vLook = look;
      vHigh = position.y;
      vec3 side = abs(normal.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), normal));
      vec3 up = cross(normal, side);
      vec3 eye = cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz;
      vSee = vec3(dot(eye, side), dot(eye, up), dot(eye, normal));
      vSun = vec3(dot(towardsSun, side), dot(towardsSun, up), dot(towardsSun, normal));`)
    shader.fragmentShader = PARS + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>\n${WALL}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(matte, 0.25, glassy);')
      .replace('#include <normal_fragment_maps>', 'normal = leaning(normal, -vViewPosition, vWall.xy, lean);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow;')
  }
  return material
}

/** Collects walls as quads, with what the shader has to know about each. */
export class Walls {
  constructor() {
    this.position = [], this.normal = [], this.color = [], this.wall = [], this.look = [], this.index = []
    this.tints = new Map()
  }

  tint(color) {
    let tint = this.tints.get(color)
    if (!tint) this.tints.set(color, tint = new THREE.Color(color))
    return tint
  }

  /**
   * Corners counter-clockwise from the lower left, seen from outside; three of them make a
   * triangle. `map` gives each corner its metres along and up the surface. `storey` and `top`
   * matter to walls only: the pitch of the windows and the height up to which there are any.
   */
  face(corners, map, color, kind, seed = 0, bay = 3, storey = FLOOR, top = 0, ground = 0) {
    const [a, b] = corners, d = corners[corners.length - 1]
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const long = Math.hypot(nx, ny, nz) || 1
    const first = this.position.length / 3, { r, g, b: blue } = this.tint(color)
    for (let i = 0; i < corners.length; i++) {
      const p = corners[i]
      this.position.push(p[0], p[1], p[2])
      this.normal.push(nx / long, ny / long, nz / long)
      this.color.push(r, g, blue)
      this.wall.push(map[i][0], map[i][1], storey, top)
      this.look.push(kind, seed, bay, ground)
    }
    this.index.push(first, first + 1, first + 2)
    if (corners.length > 3) this.index.push(first, first + 2, first + 3)
  }

  get triangles() {
    return this.index.length / 3
  }

  geometry() {
    const geometry = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['wall', 4], ['look', 4]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size))
    }
    return geometry.setIndex(this.index)
  }
}
