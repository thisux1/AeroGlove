// People as one draw: a body of tubes that the vertex shader walks and dresses.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** What a part is, for its colour and for who wears it. */
const WEAR = { shirt: 1, sleeve: 2, leg: 3, skin: 4, shoe: 5, hair: 6, long: 7, skirt: 8, hat: 9, pack: 10 }
/** What a part hangs from. */
const JOINT = { none: 0, thigh: 1, shin: 2, foot: 3, arm: 4, forearm: 5 }

/** Half of a step and the length of a leg, in metres: with them the feet stay where they stand. */
const HALF_STEP = 0.374, LEG = 0.88
/** Steps come from the way walked: this many radians for each metre, two steps to a turn. */
export const GAIT = Math.PI / 2 / HALF_STEP

/** Skin over rings of [height, half depth, half width, ahead, aside]. A ring of no size closes an end. */
function loft(rings, around, wear, joint = JOINT.none, side = 1) {
  const position = [], index = []
  for (const [y, deep, wide, x = 0, z = 0] of rings) {
    for (let i = 0; i < around; i++) {
      const a = i / around * Math.PI * 2
      position.push(x + deep * Math.cos(a), y, z * side + wide * Math.sin(a))
    }
  }
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < around; i++) {
      const a = k * around + i, b = k * around + (i + 1) % around, c = a + around, d = b + around
      if (rings[k][1]) index.push(a, c, b)
      if (rings[k + 1][1]) index.push(b, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry(), count = position.length / 3
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('part', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [wear, joint * side]).flat(), 2))
  geometry.setIndex(index).computeVertexNormals()
  return geometry
}

/** 1.75 m tall, facing +x. */
export function personGeometry() {
  const limbs = [1, -1].flatMap(side => [
    loft([[0.49, 0.06, 0.056, 0, 0.085], [0.72, 0.074, 0.07, 0, 0.082], [0.9, 0.07, 0.066, 0, 0.074]], 6, WEAR.leg, JOINT.thigh, side),
    loft([[0.08, 0.044, 0.042, 0, 0.085], [0.34, 0.06, 0.054, -0.008, 0.085], [0.52, 0.058, 0.055, 0, 0.085]], 6, WEAR.leg, JOINT.shin, side),
    loft([[0, 0.135, 0.046, 0.06, 0.088], [0.05, 0.125, 0.048, 0.055, 0.088], [0.12, 0.052, 0.044, 0, 0.086]], 6, WEAR.shoe, JOINT.foot, side),
    loft([[1.12, 0.042, 0.04, 0, 0.215], [1.32, 0.052, 0.047, 0, 0.205], [1.41, 0.04, 0.034, 0, 0.18], [1.425, 0, 0, 0, 0.17]], 5, WEAR.sleeve, JOINT.arm, side),
    loft([[0.8, 0, 0, 0.01, 0.222], [0.84, 0.038, 0.02, 0.008, 0.222], [0.93, 0.026, 0.024, 0, 0.22], [1.14, 0.038, 0.036, 0, 0.215]], 5, WEAR.sleeve, JOINT.forearm, side),
  ])
  return mergeGeometries([
    ...limbs,
    loft([[0.82, 0.124, 0.168], [0.92, 0.112, 0.158], [1.02, 0.1, 0.142], [1.2, 0.116, 0.166], [1.36, 0.106, 0.19], [1.43, 0.066, 0.12], [1.465, 0, 0]], 8, WEAR.shirt),
    loft([[1.42, 0.054, 0.052], [1.54, 0.046, 0.045, 0.008]], 6, WEAR.skin),
    loft([[1.5, 0, 0, 0.03], [1.52, 0.05, 0.045, 0.025], [1.585, 0.086, 0.068, 0.012], [1.665, 0.094, 0.076], [1.725, 0.068, 0.058], [1.75, 0, 0]], 7, WEAR.skin),
    loft([[1.57, 0.05, 0.066, -0.045], [1.64, 0.084, 0.083, -0.022], [1.7, 0.099, 0.084, -0.01], [1.75, 0.072, 0.064, -0.01], [1.782, 0, 0, -0.01]], 7, WEAR.hair),
    loft([[1.36, 0.026, 0.06, -0.105], [1.48, 0.044, 0.088, -0.078], [1.62, 0.066, 0.09, -0.036], [1.68, 0.05, 0.07, -0.04]], 6, WEAR.long),
    loft([[0.52, 0.19, 0.205], [0.76, 0.158, 0.188], [0.97, 0.106, 0.15]], 8, WEAR.skirt),
    loft([[1.69, 0.165, 0.15], [1.705, 0.1, 0.09], [1.775, 0.088, 0.078], [1.79, 0, 0]], 8, WEAR.hat),
    loft([[1.02, 0, 0, -0.17], [1.03, 0.055, 0.115, -0.165], [1.3, 0.07, 0.125, -0.165], [1.4, 0.03, 0.09, -0.135], [1.41, 0, 0, -0.13]], 6, WEAR.pack),
  ])
}

const rgb = hex => `vec3(${new THREE.Color(hex).toArray().map(v => v.toFixed(4)).join(', ')})`
const pick = (dice, colors) => colors.slice(1).reduce((rest, color, i) => `mix(${rest}, ${rgb(color)}, step(${((i + 1) / colors.length).toFixed(3)}, ${dice}))`, rgb(colors[0]))

const BODY = `
attribute vec2 part;
attribute vec2 gait; // where the steps are, in radians, and who it is
float dice(float n) { return fract(sin(gait.y * 12.9898 + n * 78.233) * 43758.5453); }
bool wears(float n) { return abs(part.x - n) < 0.5; }

/** How far ahead of the hip a foot is, from 1 to -1, and how high the knee comes up. */
vec2 stride(float turn) {
  float u = fract(turn / 6.283185);
  return u < 0.5 ? vec2(1.0 - 4.0 * u, 0.0) : vec2(2.0 * smoothstep(0.5, 1.0, u) - 1.0, sin((u - 0.5) * 6.283185));
}
void swing(inout vec3 at, inout vec3 face, float high, float angle) {
  mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  at.xy = turn * (at.xy - vec2(0.0, high)) + vec2(0.0, high);
  face.xy = turn * face.xy;
}
void walk(inout vec3 at, inout vec3 face) {
  float side = sign(part.y), joint = abs(part.y);
  vec2 foot = stride(gait.x + (side < 0.0 ? 3.141593 : 0.0));
  float hip = asin(foot.x * ${(HALF_STEP / LEG).toFixed(4)}), knee = foot.y;
  if (joint > 0.5 && joint < 3.5) {
    float lift = 0.42 * knee, bend = -1.05 * knee;
    if (joint > 2.5) swing(at, face, 0.09, -hip - lift - bend * 0.8);
    if (joint > 1.5) swing(at, face, 0.5, bend);
    swing(at, face, ${LEG.toFixed(2)}, hip + lift);
  } else if (joint > 3.5) {
    if (joint > 4.5) swing(at, face, 1.13, 0.32 - 0.2 * foot.x);
    swing(at, face, 1.38, -0.42 * foot.x);
  }
  // The hips ride on the leg that stands.
  float stands = asin((1.0 - 4.0 * fract(gait.x / 3.141593) * 0.5) * ${(HALF_STEP / LEG).toFixed(4)});
  at.y -= ${LEG.toFixed(2)} * (1.0 - cos(stands));
}
`

const DRESS = `
  bool skirt = dice(1.0) < 0.26, longHair = dice(1.0) < 0.46;
  vec3 skin = mix(vec3(0.075, 0.035, 0.018), vec3(0.6, 0.36, 0.23), dice(4.0));
  vec3 shirt = instanceColor.rgb;
  if (wears(${WEAR.shirt}.0)) vColor.rgb = shirt;
  if (wears(${WEAR.sleeve}.0)) vColor.rgb = position.y < 0.94 || (abs(part.y) > 4.5 && dice(5.0) < 0.7) ? skin : shirt;
  if (wears(${WEAR.leg}.0)) vColor.rgb = skirt ? skin : ${pick('dice(6.0)', ['#33404f', '#2c2925', '#7d684c', '#4a5563', '#6f716c'])};
  if (wears(${WEAR.skin}.0)) vColor.rgb = skin;
  if (wears(${WEAR.shoe}.0)) vColor.rgb = ${pick('dice(7.0)', ['#2c2925', '#d9d2c4', '#5e4432'])};
  if (wears(${WEAR.hair}.0) || wears(${WEAR.long}.0)) vColor.rgb = ${pick('dice(8.0)', ['#17120f', '#2a1c14', '#4d3421', '#17120f', '#9a958c'])};
  if (wears(${WEAR.skirt}.0)) vColor.rgb = ${pick('dice(9.0)', ['#2c2925', '#41604a', '#8c5a46', '#33404f'])};
  if (wears(${WEAR.hat}.0)) vColor.rgb = ${pick('dice(9.0)', ['#c9b596', '#d9cdb6', '#41604a'])};
  if (wears(${WEAR.pack}.0)) vColor.rgb = ${pick('dice(10.0)', ['#33404f', '#8c5a46', '#2c2925', '#41604a'])};
  bool worn = wears(${WEAR.long}.0) ? longHair : wears(${WEAR.skirt}.0) ? skirt : wears(${WEAR.hat}.0) ? !longHair && dice(2.0) > 0.78 : wears(${WEAR.pack}.0) ? dice(3.0) > 0.66 : true;
`

/** Each copy needs `gait`: the steps in radians and a number of its own. */
export function personMaterial() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = BODY + shader.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>\n${DRESS}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal, walked = position;\nwalk(walked, objectNormal);')
      // What this one does not wear shrinks to a point inside the body.
      .replace('#include <begin_vertex>', 'vec3 transformed = worn ? walked : vec3(0.0, 1.0, 0.0);')
  }
  material.customProgramCacheKey = () => 'people'
  return material
}
