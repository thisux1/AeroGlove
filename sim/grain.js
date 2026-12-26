// What plaster, stone, asphalt, gravel and screed are like up close. The graphics card works the
// pictures out once, when the city opens: relief, dirt and gloss, four metres that repeat without
// a seam. Being pictures they cost a look-up each and rest quietly in the distance.
import * as THREE from 'three'

export const GRAIN = { plaster: 0, stone: 1, asphalt: 2, gravel: 3, screed: 4 }
const METRES = 4, SIZE = 512

const BAKE = `
uniform float layer;
varying vec2 vAt;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** Noise of n lumps across, the same at both ends. */
float lumps(vec2 u, vec2 n, float s) {
  vec2 p = u * n, i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 a = mod(i, n) + s, b = mod(i + 1.0, n) + s;
  return mix(mix(hash(a), hash(vec2(b.x, a.y)), f.x), mix(hash(vec2(a.x, b.y)), hash(b), f.x), f.y);
}
float cloud(vec2 u, float n, float s) {
  float sum = 0.0, part = 0.5;
  for (int i = 0; i < 5; i++) sum += part * lumps(u, vec2(n), s + float(i) * 37.0), part *= 0.5, n *= 2.0;
  return sum / 0.97;
}
/** Scattered points: how far the closest is and the next one, in cells, and the number of the closest. */
vec3 cells(vec2 u, float n, float s) {
  vec2 p = u * n, base = floor(p);
  vec3 found = vec3(9.0, 9.0, 0.0);
  for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) {
    vec2 at = base + vec2(i, j), who = mod(at, n) + s;
    float d = length(p - at - 0.5 - 0.95 * (vec2(hash(who), hash(who + 71.0)) - 0.5));
    if (d < found.x) found = vec3(d, found.x, hash(who + 23.0));
    else if (d < found.y) found.y = d;
  }
  return found;
}
/** Cracks between plates, n of them across, where the ground has given way. */
float cracks(vec2 u, float n, float wide, float s) {
  vec2 bent = u + (vec2(cloud(u, n * 2.0, s + 3.0), cloud(u, n * 2.0, s + 8.0)) - 0.5) * 0.9 / n;
  vec3 plate = cells(bent, n, s);
  return 1.0 - smoothstep(0.0, wide * n / ${METRES.toFixed(1)}, plate.y - plate.x);
}

/** Height in metres, brightness with 0.5 for none, roughness. */
vec3 surface(vec2 u) {
  if (layer < 0.5) {
    // Plaster: put on with a trowel, painted over, hair cracks here and there.
    vec2 sweep = u + 0.05 * vec2(lumps(u, vec2(3.0), 5.0), lumps(u, vec2(3.0), 9.0));
    float trowel = lumps(sweep, vec2(7.0, 34.0), 1.0) * 0.6 + lumps(sweep, vec2(38.0, 9.0), 2.0) * 0.4;
    float grit = lumps(u, vec2(170.0), 3.0), wide = cloud(u, 4.0, 11.0);
    float given = smoothstep(0.54, 0.62, cloud(u, 2.0, 41.0)), crack = cracks(u, 2.0, 0.02, 6.0) * given;
    float flake = smoothstep(0.66, 0.69, cloud(u, 7.0, 61.0));
    return vec3(0.02 * trowel + 0.0035 * grit + 0.03 * wide - 0.012 * crack - 0.008 * flake,
      0.5 + 0.2 * (wide - 0.5) + 0.12 * (trowel - 0.5) + 0.07 * (grit - 0.5) - 0.2 * crack - 0.07 * flake, 0.86 + 0.1 * grit);
  }
  if (layer < 1.5) {
    // Stone: worked with a point, with pits and veins.
    float rough = cloud(u, 12.0, 1.0), wide = cloud(u, 3.0, 5.0);
    vec3 point_ = cells(u + 0.02 * vec2(lumps(u, vec2(60.0), 3.0), lumps(u, vec2(60.0), 4.0)), 30.0, 7.0);
    float pit = (1.0 - smoothstep(0.0, 0.2 + 0.3 * point_.z, point_.x)) * smoothstep(0.45, 0.9, point_.z);
    float vein = 1.0 - smoothstep(0.0, 0.035, abs(cloud(u + 0.06 * rough, 3.0, 19.0) - 0.5));
    return vec3(0.085 * rough + 0.03 * wide - 0.012 * pit,
      0.5 + 0.3 * (rough - 0.5) + 0.24 * (wide - 0.5) - 0.13 * pit - 0.06 * vein, 0.8 + 0.16 * rough);
  }
  if (layer < 2.5) {
    // Asphalt: broken stone in tar, plates that have come apart, bald spots.
    vec3 stone = cells(u + 0.012 * vec2(lumps(u, vec2(31.0), 3.0), lumps(u, vec2(31.0), 4.0)), 68.0, 3.0);
    float dome = (1.0 - smoothstep(0.0, 0.62, stone.x)) * (0.25 + 0.75 * fract(stone.z * 7.0)), wide = cloud(u, 3.0, 13.0), bald = smoothstep(0.5, 0.64, cloud(u, 5.0, 31.0));
    float given = smoothstep(0.5, 0.58, cloud(u, 2.0, 52.0));
    float crack = max(cracks(u, 11.0, 0.03, 17.0) * given, cracks(u, 2.0, 0.035, 29.0));
    float show = 0.45 + 0.55 * bald;
    return vec3(0.02 * dome * show + 0.03 * wide - 0.022 * crack,
      0.45 + 0.36 * (wide - 0.5) + (0.34 * (stone.z - 0.4) * step(0.3, dome) + 0.1 * dome) * show - 0.27 * crack, 0.98 - 0.2 * (1.0 - bald) * (1.0 - dome));
  }
  if (layer < 3.5) {
    // Gravel: pebbles of two sizes in sand.
    vec3 big = cells(u, 40.0, 5.0), little = cells(u, 95.0, 25.0);
    float there = step(0.42, big.z), wide = cloud(u, 4.0, 3.0);
    float dome = there * sqrt(max(0.0, 1.0 - pow(big.x / 0.46, 2.0))), bead = sqrt(max(0.0, 1.0 - pow(little.x / 0.52, 2.0)));
    float tone = dome > 0.0 ? fract(big.z * 17.0) : little.z;
    return vec3(max(0.034 * dome, 0.012 * bead) + 0.02 * wide,
      0.36 + 0.24 * (wide - 0.5) + 0.2 * max(dome, bead * 0.7) + 0.26 * (tone - 0.5), 0.95);
  }
  // Screed of a flat roof: grit, shrinkage cracks, lichen.
  float wide = cloud(u, 3.0, 8.0), grit = lumps(u, vec2(120.0), 4.0), mid = cloud(u, 14.0, 21.0);
  float crack = cracks(u, 2.0, 0.03, 44.0), lichen = smoothstep(0.62, 0.68, cloud(u, 10.0, 77.0));
  return vec3(0.02 * mid + 0.006 * grit + 0.03 * wide - 0.014 * crack,
    0.5 + 0.34 * (wide - 0.5) + 0.2 * (mid - 0.5) + 0.16 * (grit - 0.5) - 0.2 * crack - 0.1 * lichen, 0.9 + 0.08 * mid);
}

void main() {
  float e = 1.0 / ${SIZE.toFixed(1)};
  vec3 here = surface(vAt);
  vec2 slope = (vec2(surface(vAt + vec2(e, 0.0)).x, surface(vAt + vec2(0.0, e)).x) - here.x) / (e * ${METRES.toFixed(1)});
  gl_FragColor = vec4(0.5 + 0.5 * clamp(slope, -1.0, 1.0), here.yz);
}
`

/** For shaders that use the pictures. `at` is in metres along the surface, `lean` its slope. */
export const GRAIN_GLSL = `
uniform sampler2DArray grainMap;
/** Slope, brightness around 0.5, roughness. */
vec4 grain(vec2 at, float layer) {
  vec4 g = texture(grainMap, vec3(at / ${METRES.toFixed(1)}, layer));
  return vec4(g.xy * 2.0 - 1.0, g.zw);
}
/** The slope that the edges give to a block, a brick or a slab: at goes from 0 to size on it, in metres like the pixel. */
vec2 bevel(vec2 at, vec2 size, float real, float pixel) {
  float wide = max(real, 1.5 * pixel);
  vec2 near = 1.0 - smoothstep(vec2(0.0), vec2(wide), at), far = 1.0 - smoothstep(vec2(0.0), vec2(wide), size - at);
  return (near - far) * real / wide;
}
vec3 leaning(vec3 normal, vec3 eye, vec2 at, vec2 lean) {
  vec3 across = cross(dFdy(eye), normal), along = cross(normal, dFdx(eye));
  vec2 x = dFdx(at), y = dFdy(at);
  vec3 t = across * x.x + along * y.x, b = across * x.y + along * y.y;
  float size = max(dot(t, t), dot(b, b));
  // Some small faces have no measures.
  return size < 1e-16 ? normal : normalize(normal - (t * lean.x + b * lean.y) * inversesqrt(size));
}
`

/** One picture with a layer for each kind of GRAIN. */
export async function bakeGrain(renderer) {
  const count = Object.keys(GRAIN).length
  const target = new THREE.WebGLArrayRenderTarget(SIZE, SIZE, count, {
    depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  })
  const material = new THREE.ShaderMaterial({
    uniforms: { layer: { value: 0 } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vAt;\nvoid main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: BAKE,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), camera = new THREE.Camera()
  quad.frustumCulled = false
  if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(quad, camera)
  for (let i = 0; i < count; i++) {
    material.uniforms.layer.value = i
    target.texture.mipmapsAutoUpdate = i === count - 1 // once, for all of them
    renderer.setRenderTarget(target, i)
    renderer.render(quad, camera)
  }
  renderer.setRenderTarget(null)
  quad.geometry.dispose()
  material.dispose()
  return target.texture
}
