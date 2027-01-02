// Keeps the drone in sight: what stands between it and the camera opens up around it. Only for
// what does not stop the drone, trees and street furniture; the camera keeps out of the walls.
import * as THREE from 'three'

const CLOSEST = 0.2 // metres to the camera, from which on nothing fits in between

const view = new THREE.Quaternion()
/** Where the camera sees the drone, in metres from it, and whether to open anything. */
const sight = { value: new THREE.Vector4() }

export function lookFor(drone, camera) {
  const { value } = sight, away = drone.distanceTo(camera.position)
  const { x, y, z } = drone.clone().sub(camera.position).applyQuaternion(view.copy(camera.quaternion).invert())
  value.set(x, y, z, away > CLOSEST ? 1 : 0)
}

/** To call from `onBeforeCompile` of a material that has to open up. */
export function opensUp(shader) {
  shader.uniforms.sight = sight
  shader.fragmentShader = `uniform vec4 sight;\n${shader.fragmentShader}`.replace('#include <clipping_planes_fragment>', `
    #include <clipping_planes_fragment>
    if (sight.w > 0.0) {
      float way = dot(-vViewPosition, sight.xyz) / dot(sight.xyz, sight.xyz);
      if (way > 0.0 && way < 0.92) {
        float beside = length(vViewPosition + way * sight.xyz), room = 0.02 + 0.13 * way;
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (smoothstep(room, room * 1.9, beside) <= grain) discard;
      }
    }`)
}
