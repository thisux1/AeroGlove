// Shadows of what moves. The shadow map is drawn once, for what stands still; under each car and
// each walker lies one square that works out for every pixel whether the body is before the sun.
import * as THREE from 'three'

const SHAPE = `
varying vec2 vAt;
varying vec4 vBody;
varying vec3 vToSun;

/** How far a ray from the ground to the sun runs through a box, in metres. Less than nothing beside it. */
float through(vec3 low, vec3 high) {
  vec3 from = vec3(vAt.x, 0.0, vAt.y);
  vec3 a = (low - from) / vToSun, b = (high - from) / vToSun, near = min(a, b), far = max(a, b);
  return min(far.x, min(far.y, far.z)) - max(near.x, max(near.y, near.z));
}
/** Distance to a line on the ground. */
float line(vec2 a, vec2 b) {
  vec2 along = b - a, from = vAt - a;
  return length(from - along * clamp(dot(from, along) / dot(along, along), 0.0, 1.0));
}
float shaded(float soft) {
  if (vBody.w < 0.0) {
    // Low boxes have a bonnet and a boot, tall ones are vans and buses.
    float tall = vBody.z, belt = tall < 2.0 ? tall * 0.62 : tall;
    vec2 half_ = vBody.xy * 0.48;
    float body = through(vec3(-half_.x, 0.14, -half_.y), vec3(half_.x, belt, half_.y));
    float cabin = through(vec3(-half_.x * 0.78, 0.14, -half_.y * 0.8), vec3(half_.x * 0.36, tall, half_.y * 0.8));
    return smoothstep(-soft, soft, max(body, cabin));
  }
  vec2 thrown = -vToSun.xz / vToSun.y;
  float ahead = 1.0 - 4.0 * abs(fract(vBody.w / 6.283185) - 0.5);
  float legs = min(line(vec2(-0.37 * ahead, 0.085), thrown * 0.88), line(vec2(0.37 * ahead, -0.085), thrown * 0.88)) - 0.062;
  float trunk = min(line(thrown * 0.92, thrown * 1.36) - 0.165, line(thrown * 1.5, thrown * 1.68) - 0.08);
  return 1.0 - smoothstep(-soft, soft, min(legs, trunk));
}`

/** Copies need `body`: length, width, height, and the steps of a walker in radians or -1. `sun` points at the sun. */
export function shadeMaterial(sun) {
  const material = new THREE.ShadowMaterial({ color: 0x1a212d, opacity: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  material.onBeforeCompile = shader => {
    shader.uniforms.towardsSun = { value: sun }
    shader.vertexShader = 'attribute vec4 body;\nuniform vec3 towardsSun;\nvarying vec2 vAt;\nvarying vec4 vBody;\nvarying vec3 vToSun;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `
        vBody = body;
        vToSun = transpose(mat3(instanceMatrix)) * towardsSun;
        vToSun.xz += vec2(1e-4);
        vec2 thrown = -vToSun.xz / vToSun.y * body.z, rim = body.xy * 0.5 + 0.35;
        vAt = mix(min(-rim, thrown - rim), max(rim, thrown + rim), position.xz + 0.5);
        vec3 transformed = vec3(vAt.x, 0.0, vAt.y);`)
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${SHAPE}\nvoid main() {`)
      .replace('gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );', `
        // Close under the body the sky is hidden too, sun or no sun.
        vec2 side = abs(vAt) / (vBody.xy * 0.5 + 0.35);
        float under = (vBody.w < 0.0 ? 0.62 : 0.3) * (1.0 - smoothstep(0.55, 1.0, side.x)) * (1.0 - smoothstep(0.5, 1.0, side.y));
        float pixel = max(fwidth(vAt.x), fwidth(vAt.y));
        float sunny = SUN_SHARE * getShadowMask() * shaded(max(0.035, pixel));
        gl_FragColor = vec4(color, 1.0 - (1.0 - under) * (1.0 - sunny));`.replace('SUN_SHARE', '0.55'))
  }
  material.customProgramCacheKey = () => 'shade'
  return material
}
