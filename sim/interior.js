// Draws the attic of attic.js: one mesh for the wood, one for the painted things, and the light
// that tools/bake.mjs worked out. Only the sun is live, for the shadows of what flies.
import * as THREE from 'three'
import { buildAir } from './air.js'
import { DRAWINGS, insideOf, LAMPS, layAttic, LIGHT_RANGE, SHADE_GLOW, SUN, WINDOW } from './attic.js'
import { HOOPS, TARGETS } from './course.js'

const VIEW = { azimuth: 137, bottom: -9.6, top: 43.2 } // degrees that view.webp covers
const FLIGHT_AREA = 4
const JOINT = 0.0018 // metres, half of the gap between two boards
const FAR = WINDOW.center.z

function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d'), width, height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

async function picture(name, { color = true, repeat = false, flipY = true, mipmaps = true, fallback }) {
  let texture
  try {
    texture = await new THREE.TextureLoader().loadAsync(new URL(name, import.meta.url).href)
  } catch {
    // The flight goes on without a picture, only plainer.
    texture = new THREE.DataTexture(new Uint8Array(fallback), 1, 1)
    texture.needsUpdate = true
  }
  if (color) texture.colorSpace = THREE.SRGBColorSpace
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  Object.assign(texture, { flipY, anisotropy: mipmaps ? 8 : 1, generateMipmaps: mipmaps })
  texture.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  return texture
}

/**
 * All the light but the sun's is already in the map, so the lamps and the ambient light of what
 * flies are left out here, and reflections fade where little light arrives.
 */
function lit(material, lightMap) {
  Object.assign(material, { lightMap, lightMapIntensity: LIGHT_RANGE })
  material.onBeforeCompile = shader => {
    const { lights_fragment_begin: begin, lights_fragment_maps: maps } = THREE.ShaderChunk
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_fragment_begin>', begin.replaceAll('NUM_POINT_LIGHTS', '0'))
      .replace('#include <lights_fragment_maps>', maps
        .replace('irradiance += getIBLIrradiance( geometryNormal );', '')
        .replace('radiance += iblRadiance;', 'radiance += iblRadiance * min(1.0, dot(lightMapIrradiance, vec3(0.6)));'))
  }
  return material
}

/** Something flat on a patch of the attic, which takes its light from there. */
function flat(geometry, tile, size) {
  const { position } = geometry.attributes, uv1 = new Float32Array(position.count * 2), point = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) uv1.set(tile.uv(...tile.drop(point.fromBufferAttribute(position, i)), size), i * 2)
  geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
  return geometry
}

function weave(ctx, w, h) {
  const fringe = 0.022
  ctx.scale(w, h)
  const draw = (color, x, y, width, height) => { ctx.fillStyle = color; ctx.fillRect(x, y, width, height) }
  let seed = 21
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let y = 0.004; y < 1; y += 0.0085) {
    draw('#d8cdb6', rnd() * 0.004, y, fringe, 0.0045)
    draw('#d8cdb6', 1 - fringe - rnd() * 0.004, y, fringe, 0.0045)
  }
  const [x0, x1] = [fringe, 1 - fringe], wide = x1 - x0
  draw('#b7ab92', x0, 0, wide, 1)
  // Bands mirrored around the middle, with a row of diamonds in the green ones.
  for (const [at, size, color] of [[0.02, 0.014, '#d8cdb6'], [0.05, 0.085, '#4f6653'], [0.15, 0.01, '#d8cdb6'], [0.17, 0.02, '#6b4a3a'], [0.2, 0.01, '#d8cdb6']]) {
    draw(color, x0 + at * wide, 0, size * wide, 1)
    draw(color, x1 - (at + size) * wide, 0, size * wide, 1)
  }
  ctx.fillStyle = '#d8cdb6'
  for (const x of [x0 + 0.0925 * wide, x1 - 0.0925 * wide]) {
    for (let k = 0; k < 14; k++) {
      const y = (k + 0.5) / 14, rx = 0.022, ry = 0.024
      ctx.beginPath()
      ctx.moveTo(x - rx, y), ctx.lineTo(x, y - ry), ctx.lineTo(x + rx, y), ctx.lineTo(x, y + ry)
      ctx.fill()
      draw('#4f6653', x - 0.004, y - 0.006, 0.008, 0.012)
    }
  }
  for (let y = 0; y < 1; y += 1 / h * 3) draw(`rgba(${rnd() > 0.5 ? '255,245,225' : '20,16,10'},${0.03 + rnd() * 0.12})`, x0, y, wide, 1 / h * 1.6)
  for (let x = x0; x < x1; x += 1 / w * 4) draw(`rgba(20,16,10,${rnd() * 0.12})`, x, 0, 1 / w * 1.4, 1)
}

/** Drawings of this very drone, pinned up by whoever built it. */
const sketches = [
  (ctx, w, h) => {
    ctx.fillStyle = '#e4dcc9'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#3d4a40'
    ctx.lineWidth = 2.5
    ctx.strokeRect(18, 18, w - 36, h - 36)
    const top = [w * 0.33, h * 0.5], arm = h * 0.27
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = top[0] + sx * arm * 0.72, y = top[1] + sy * arm * 0.72
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(top[0] + side * sy * 9, top[1] - side * sx * 9)
        ctx.lineTo(x + side * sy * 9, y - side * sx * 9)
        ctx.stroke()
      }
      for (const r of [0.075, 0.33]) {
        ctx.setLineDash(r > 0.1 ? [10, 7] : [])
        ctx.beginPath()
        ctx.arc(x, y, h * r * 0.62, 0, 7)
        ctx.stroke()
      }
      ctx.setLineDash([])
    }
    ctx.fillStyle = '#e4dcc9'
    ctx.fillRect(top[0] - 44, top[1] - 44, 88, 88)
    ctx.strokeRect(top[0] - 44, top[1] - 44, 88, 88)
    ctx.strokeRect(top[0] - 18, top[1] - 26, 36, 42)
    const side = [w * 0.77, h * 0.36]
    ctx.strokeRect(side[0] - 105, side[1] - 5, 210, 10)
    ctx.strokeRect(side[0] - 34, side[1] + 5, 68, 26)
    for (const s of [-1, 1]) {
      ctx.strokeRect(side[0] + s * 92 - 9, side[1] - 28, 18, 66)
      ctx.beginPath()
      ctx.moveTo(side[0] + s * 92 - 62, side[1] - 34)
      ctx.lineTo(side[0] + s * 92 + 62, side[1] - 34)
      ctx.stroke()
    }
    ctx.lineWidth = 1.5
    for (const [y, length] of [[0.6, 210], [0.65, 160], [0.7, 190], [0.75, 120]]) {
      ctx.beginPath()
      ctx.moveTo(side[0] - 105, h * y)
      ctx.lineTo(side[0] - 105 + length, h * y)
      ctx.stroke()
    }
  },
  (ctx, w, h) => {
    ctx.fillStyle = '#4f6653'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = ctx.fillStyle = '#e4dcc9'
    // The course, seen from above.
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.ellipse(w / 2, h * 0.44, w * 0.3, h * 0.25, 0.25, 0, 7)
    ctx.stroke()
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 + 0.4
      ctx.beginPath()
      ctx.arc(w / 2 + w * 0.3 * Math.cos(a), h * 0.44 + h * 0.25 * Math.sin(a), 19, 0, 7)
      ctx.fill()
    }
    ctx.fillRect(w * 0.2, h * 0.84, w * 0.6, 7)
    ctx.fillRect(w * 0.32, h * 0.88, w * 0.36, 7)
  },
]

async function buildInterior(scene) {
  const [light, wood, relief, view] = await Promise.all([
    picture('./light.webp', { flipY: false, mipmaps: false, fallback: [72, 70, 66, 255] }),
    picture('./wood.webp', { repeat: true, fallback: [188, 188, 188, 255] }),
    picture('./wood-relief.webp', { color: false, repeat: true, fallback: [128, 128, 255, 255] }),
    picture('./view.webp', { fallback: [214, 208, 190, 255] }),
  ])
  light.channel = 1
  const attic = layAttic(), { size } = attic.light

  // The picture holds half of each tint, to have room for the lighter veins.
  const board = lit(new THREE.MeshStandardMaterial({ color: new THREE.Color(2, 2, 2), map: wood, normalMap: relief, vertexColors: true, roughness: 0.62 }), light)
  board.normalScale.setScalar(0.55)
  const underLight = board.onBeforeCompile
  board.onBeforeCompile = shader => {
    underLight(shader)
    shader.vertexShader = 'attribute vec4 rim;\nvarying vec4 vRim;\n' + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvRim = rim;')
    // Limewash hides the veins: the paler the board, the less they show. A joint is thinner than
    // a pixel from a few metres away, so it darkens each pixel by the share that it covers.
    shader.fragmentShader = 'varying vec4 vRim;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 veins = texture2D(map, vMapUv).rgb;
      diffuseColor.rgb *= mix(veins, vec3(0.5), 0.55 * smoothstep(0.24, 0.42, vColor.g));
      vec4 reach = max(fwidth(vRim), 1e-5) * 0.5;
      vec4 joint = max((min(vRim + reach, ${JOINT}) - max(vRim - reach, -${JOINT})) / (2.0 * reach), 0.0);
      diffuseColor.rgb *= 1.0 - 0.88 * max(max(joint.x, joint.y), max(joint.z, joint.w));`)
  }
  const paint = lit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }), light)
  const shade = lit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide,
    emissive: LAMPS.color, emissiveIntensity: SHADE_GLOW }), light)
  for (const [part, material] of [[attic.boards, board], [attic.solid, paint], [attic.shades, shade]]) {
    const mesh = new THREE.Mesh(part.geometry(), material)
    mesh.receiveShadow = true
    mesh.castShadow = material !== shade
    scene.add(mesh)
  }

  const onFloor = (geometry, height, options) => {
    geometry.rotateX(-Math.PI / 2).translate(0, height, 0)
    const mesh = new THREE.Mesh(flat(geometry, attic.surfaces.floor, size), lit(new THREE.MeshStandardMaterial(options), light))
    mesh.receiveShadow = true
    scene.add(mesh)
  }
  onFloor(new THREE.PlaneGeometry(3.4, 2.2), 0.006, { map: canvasTexture(1536, 1024, weave), roughness: 1, transparent: true })
  onFloor(tape(), 0.003, { color: '#cfc5b0', roughness: 0.85 })
  onFloor(new THREE.RingGeometry(0.2, 0.215, 64), 0.009, { color: '#e4dcc9', roughness: 0.9 })
  onFloor(new THREE.ShapeGeometry(new THREE.Shape([[-0.04, 0.25], [0.04, 0.25], [0, 0.32]].map(p => new THREE.Vector2(...p)))), 0.009, { color: '#e4dcc9', roughness: 0.9 })

  DRAWINGS.forEach(({ at: [x, y], size: [w, h] }, i) => {
    const sheet = new THREE.PlaneGeometry(w, h).rotateY(Math.PI).translate(x, y, attic.surfaces.back.origin.z - 0.012)
    const map = canvasTexture(Math.round(w * 800), Math.round(h * 800), sketches[i])
    scene.add(new THREE.Mesh(flat(sheet, attic.surfaces.back, size), lit(new THREE.MeshStandardMaterial({ map, roughness: 0.6 }), light)))
  })

  outside(scene, view, attic.panes)
  return attic
}

/** What is outside: rooftops around the window, far enough to move when the drone does, and sky above. */
function outside(scene, view, [, ...skylights]) {
  const rad = Math.PI / 180, wide = VIEW.azimuth * rad, below = 30
  const total = VIEW.top - VIEW.bottom + below
  const dome = new THREE.SphereGeometry(60, 48, 24, 1.5 * Math.PI - wide / 2, wide, (90 - VIEW.top) * rad, total * rad)
  dome.scale(-1, 1, 1) // seen from inside
  const { uv } = dome.attributes
  // Under the picture, its last row goes on.
  for (let i = 0; i < uv.count; i++) uv.setY(i, Math.max(0.004, (uv.getY(i) * total - below) / (total - below)))
  const sight = new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ map: view, color: new THREE.Color(1.75, 1.6, 1.4) }))
  sight.position.copy(WINDOW.center)
  scene.add(sight)
  for (const { center, along, across, radiance } of skylights) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(along.length(), across.length()),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(...radiance), side: THREE.DoubleSide }))
    pane.position.copy(center)
    pane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along.clone().normalize(), across.clone().normalize(), along.clone().cross(across).normalize()))
    scene.add(pane)
  }
}

function tape() {
  // Open towards the window: there the wall is the limit.
  const e = FLIGHT_AREA + 0.12, i = e - 0.035
  return new THREE.ShapeGeometry(new THREE.Shape().moveTo(-e, -e).lineTo(e, -e).lineTo(e, -FAR).lineTo(i, -FAR).lineTo(i, -i).lineTo(-i, -i).lineTo(-i, -FAR).lineTo(-e, -FAR))
}

/**
 * Low sun through the window: a spot so far away that its rays are parallel, with a cone just
 * wide enough for the opening. Nothing outside the cone needs a shadow to stay dark.
 */
function sunbeam(resolution) {
  const away = 80
  const sun = new THREE.SpotLight(SUN.color, SUN.intensity, 0, 0, 0, 0)
  sun.target.position.copy(WINDOW.center)
  sun.position.copy(WINDOW.center).addScaledVector(SUN.towards, away)
  sun.angle = Math.atan2(Math.hypot(WINDOW.width, WINDOW.height) / 2, away)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(resolution)
  sun.shadow.focus = 1.04 // past the border of the map everything counts as lit
  sun.shadow.bias = -0.0002
  sun.shadow.normalBias = 0.01
  sun.shadow.camera.near = away - 4
  sun.shadow.camera.far = away + 16
  return [sun, sun.target]
}

export const attic = {
  hoops: HOOPS,
  targets: TARGETS,
  far: 100,
  exposure: 1.25,
  orbit: { from: [0.5, 0.3, 1.9], most: 4.5 },
  floor: () => 0,
  free: insideOf,

  async build(scene, { small }) {
    scene.add(...sunbeam(small ? 1024 : 2048))
    // For what flies. The room has the light of the lamps in its map.
    for (const [x, y, z] of LAMPS.at) {
      const bulb = new THREE.PointLight(LAMPS.color, LAMPS.intensity)
      bulb.position.set(x, y, z)
      scene.add(bulb)
    }
    const moveAir = buildAir(scene)
    await buildInterior(scene)
    return { update: (dt, { drone, power, pixels }) => moveAir(dt, drone, power, pixels) }
  },
}
