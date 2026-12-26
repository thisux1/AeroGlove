// The sky over the city and the light that comes from it. The picture is the upper half of
// "Kloppenheim 06 (Pure Sky)" by Greg Zaal and Jarod Guest, from polyhaven.com, CC0.
import * as THREE from 'three'

/** Behind and to the left at take-off, over the river: the way out is lit, the way back glows. */
export const SUN = { towards: new THREE.Vector3(-0.72, 0.52, 0.5).normalize(), color: 0xffd3a0, intensity: 5.2 }
export const HAZE = { towards: 0xe2bf94, away: 0x9fabb6 }
const SUN_IN_PICTURE = 0.609 // share of its width

// Three.js adds the fog last, to colours that are ready for the screen.
const shown = hex => `vec3(${[16, 8, 0].map(bits => ((hex >> bits & 255) / 255).toFixed(4))})`
const HAZE_GLSL = `
  vec3 hazeAt(vec3 way) {
    float near = 0.5 + 0.5 * dot(normalize(way.xz), vec2(${SUN.towards.x.toFixed(4)}, ${SUN.towards.z.toFixed(4)}) / ${Math.hypot(SUN.towards.x, SUN.towards.z).toFixed(4)});
    return mix(${shown(HAZE.away)}, ${shown(HAZE.towards)}, near * near);
  }`

/** Fog takes the colour of the sky behind it. For every material that is made after this. */
export function hazeInsteadOfFog() {
  Object.assign(THREE.ShaderChunk, {
    fog_pars_vertex: '#ifdef USE_FOG\n  varying vec3 vFogWay;\n#endif',
    fog_vertex: '#ifdef USE_FOG\n  vFogWay = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif',
    fog_pars_fragment: `#ifdef USE_FOG\n  uniform vec3 fogColor;\n  uniform float fogDensity;\n  varying vec3 vFogWay;\n${HAZE_GLSL}\n#endif`,
    fog_fragment: `#ifdef USE_FOG
      float fogDepth = length(vFogWay);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeAt(vFogWay), 1.0 - exp(-fogDensity * fogDensity * fogDepth * fogDepth));
    #endif`,
  })
}

export async function hangSky(small) {
  const map = await new THREE.TextureLoader().loadAsync(new URL(small ? 'sky-small.webp' : 'sky.webp', import.meta.url).href)
  Object.assign(map, { colorSpace: THREE.SRGBColorSpace, wrapS: THREE.RepeatWrapping, generateMipmaps: false, minFilter: THREE.LinearFilter })
  // The picture is a finished photograph: no tone mapping on top.
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { map: { value: map } },
    vertexShader: 'varying vec3 way;\nvoid main() { way = position; gl_Position = (projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0)).xyww; }',
    fragmentShader: `
      varying vec3 way;
      uniform sampler2D map;
      ${HAZE_GLSL}
      void main() {
        vec3 d = normalize(way);
        float turn = atan(d.z, d.x) / ${(2 * Math.PI).toFixed(6)};
        vec2 uv = vec2(turn + ${(SUN_IN_PICTURE - Math.atan2(SUN.towards.z, SUN.towards.x) / 2 / Math.PI).toFixed(5)}, asin(clamp(d.y, 0.0, 1.0)) / ${(Math.PI / 2).toFixed(6)});
        // The jump of atan behind the back would blur one column of pixels.
        gl_FragColor = vec4(textureLod(map, uv, 0.0).rgb, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(hazeAt(d), gl_FragColor.rgb, smoothstep(-0.01, 0.13, d.y));
      }`,
  })
  const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), material)
  dome.renderOrder = 1 // last, for the little that the town leaves of it
  dome.frustumCulled = false
  return dome
}
