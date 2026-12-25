// Boxes and cylinders gathered into one mesh, so that a whole room is one draw call. Every
// face also gets its own place in the light map, always the same one for the same room:
// tools/bake.mjs paints the map and the page reads it.
import * as THREE from 'three'

const GRAIN = { along: 1.15, across: 0.74, seam: 0.8 } // metres in the wood picture, and where it has a joint
const SIDES = 20
const ON_FLOOR = 0.012 // a face this low is never seen

/** A patch of the light map, flat or wrapped around a cylinder. `at` tells what it covers. */
class Tile {
  constructor(origin, along, across, density, bend = null) {
    Object.assign(this, { origin, along, across, bend })
    this.normal = along.clone().cross(across).normalize()
    this.columns = Math.max(2, Math.round(along.length() * density) + 1)
    this.rows = Math.max(2, Math.round(across.length() * density) + 1)
  }

  at(s, t, point, normal) {
    if (this.bend) {
      const { center, axis, x, z } = this.bend, turn = 2 * Math.PI * s
      point.copy(center).addScaledVector(axis, t - 0.5).addScaledVector(x, Math.sin(turn)).addScaledVector(z, Math.cos(turn))
      normal.copy(x).multiplyScalar(Math.sin(turn) / x.lengthSq()).addScaledVector(z, Math.cos(turn) / z.lengthSq()).normalize()
    } else {
      point.copy(this.origin).addScaledVector(this.along, s).addScaledVector(this.across, t)
      normal.copy(this.normal)
    }
  }

  /** From the middle of one border texel to the middle of the other: neighbours never mix in. */
  uv(s, t, size) {
    return [(this.x + 0.5 + s * (this.columns - 1)) / size, (this.y + 0.5 + t * (this.rows - 1)) / size]
  }

  /** Where a point falls when it is dropped on this patch. */
  drop(point) {
    const from = point.clone().sub(this.origin)
    return [this.along, this.across].map(way => THREE.MathUtils.clamp(from.dot(way) / way.lengthSq(), 0, 1))
  }
}

export class LightMap {
  constructor(size) {
    this.size = size
    this.tiles = []
  }

  tile(...args) {
    const tile = new Tile(...args)
    this.tiles.push(tile)
    return tile
  }

  /** Rows of tiles, the tallest first. */
  pack() {
    let x = 0, y = 0, tall = 0
    for (const tile of this.tiles.map((tile, i) => ({ tile, i })).sort((a, b) => b.tile.rows - a.tile.rows || a.i - b.i).map(({ tile }) => tile)) {
      if (x + tile.columns > this.size) [x, y, tall] = [0, y + tall, 0]
      Object.assign(tile, { x, y })
      x += tile.columns
      tall = Math.max(tall, tile.rows)
    }
    this.used = y + tall
    if (this.used > this.size) throw new Error(`the light map is full: ${this.used} rows`)
  }
}

const NO_RIM = [9, 9, 9, 9] // nowhere near a joint

export class Solids {
  constructor(light, random) {
    Object.assign(this, { light, random })
    this.faces = []
  }

  _offset(width) {
    // A strip of the picture that does not cross its joint.
    const share = Math.min(0.9, width / GRAIN.across)
    return [this.random(), GRAIN.seam + this.random(0, 1 - share)]
  }

  /**
   * A box whose long side, x, follows the grain. `on` is a patch it lies flat against, like a
   * floorboard: then it only has the face that shows, and shares the light of the patch.
   */
  box(at, [sx, sy, sz], color, { turn = [0, 0, 0], on = null, density = 24, bare = '' } = {}) {
    const [rx, ry, rz, order = 'XYZ'] = turn
    const basis = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, order))
    const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), center = new THREE.Vector3(...at)
    basis.extractBasis(x, y, z)
    x.multiplyScalar(sx), y.multiplyScalar(sy), z.multiplyScalar(sz)
    const offset = this._offset(Math.min(sz, 0.6))
    for (const [name, out, along, across] of [['+x', x, y, z], ['-x', x, z, y], ['+y', y, z, x], ['-y', y, x, z], ['+z', z, x, y], ['-z', z, y, x]]) {
      const sign = name[0] === '+' ? 1 : -1
      if (bare.includes(name) || (on && out.dot(on.normal) * sign < out.length() * 0.5)) continue
      if (sign * out.y < 0 && center.y + sign * out.y / 2 < ON_FLOOR) continue
      const origin = center.clone().addScaledVector(out, sign / 2).addScaledVector(along, -0.5).addScaledVector(across, -0.5)
      const tile = on ?? this.light.tile(origin, along, across, density)
      const grain = across === x ? [across, along] : [along, across]
      const [long, wide] = grain.map(side => side.length())
      this.faces.push({
        color, tile,
        normal: out.clone().multiplyScalar(sign).normalize(),
        corners: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([s, t]) => {
          const point = origin.clone().addScaledVector(along, s).addScaledVector(across, t)
          const [u, v] = grain[0] === along ? [s, t] : [t, s]
          return {
            point, light: on ? on.drop(point) : [s, t],
            uv: [offset[0] + u * long / GRAIN.along, offset[1] + v * wide / GRAIN.across],
            rim: on ? [u * long, (1 - u) * long, v * wide, (1 - v) * wide] : NO_RIM,
          }
        }),
      })
    }
  }

  /** `size` is the two diameters with the height between them, as the scale of a unit cylinder. */
  cylinder(at, [sx, height, sz], color, { turn = [0, 0, 0], density = 24, taper = 1, sides = SIDES, open = false } = {}) {
    const [rx, ry, rz, order = 'XYZ'] = turn
    const basis = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, order))
    const x = new THREE.Vector3(), axis = new THREE.Vector3(), z = new THREE.Vector3(), center = new THREE.Vector3(...at)
    basis.extractBasis(x, axis, z)
    x.multiplyScalar(sx / 2), axis.multiplyScalar(height), z.multiplyScalar(sz / 2)
    const around = Math.PI * (sx + sz) / 2
    const side = this.light.tile(center, new THREE.Vector3(around, 0, 0), new THREE.Vector3(0, height, 0), density, { center, axis, x, z })
    const point = new THREE.Vector3(), normal = new THREE.Vector3()
    const corner = (s, t) => {
      side.at(s, t, point, normal)
      if (t) point.sub(center).sub(axis.clone().multiplyScalar(0.5)).multiplyScalar(taper).add(center).addScaledVector(axis, 0.5)
      return { point: point.clone(), normal: normal.clone(), light: [s, t], uv: [t * height / GRAIN.along, s * around / GRAIN.across] }
    }
    for (let i = 0; i < sides; i++) {
      const a = i / sides, b = (i + 1) / sides
      this.faces.push({ color, tile: side, corners: [corner(a, 0), corner(b, 0), corner(b, 1), corner(a, 1)] })
    }
    for (const end of [1, -1]) {
      if (open || (end < 0 && center.y - axis.y / 2 < ON_FLOOR)) continue
      const middle = center.clone().addScaledVector(axis, end / 2)
      const scale = end > 0 ? taper : 1
      const along = z.clone().multiplyScalar(2 * scale), across = x.clone().multiplyScalar(2 * scale * end)
      const cap = this.light.tile(middle.clone().addScaledVector(along, -0.5).addScaledVector(across, -0.5), along, across, density)
      const rim = Array.from({ length: sides }, (_, i) => {
        const turn = 2 * Math.PI * i / sides, s = Math.cos(turn) / 2 + 0.5, t = Math.sin(turn) / 2 + 0.5
        cap.at(s, t, point, normal)
        return { point: point.clone(), light: [s, t], uv: [s * sz / GRAIN.along, t * sx / GRAIN.across] }
      })
      this.faces.push({ color, tile: cap, normal: cap.normal, corners: rim })
    }
  }

  /** Call it after the light map is packed. `rim` is how far the ends and the sides of a board are. */
  geometry() {
    const position = [], normal = [], uv = [], uv1 = [], color = [], rim = [], index = []
    const linear = new THREE.Color()
    for (const face of this.faces) {
      const first = position.length / 3
      linear.set(face.color)
      for (const corner of face.corners) {
        position.push(...corner.point.toArray())
        normal.push(...(corner.normal ?? face.normal).toArray())
        uv.push(...corner.uv)
        uv1.push(...face.tile.uv(...corner.light, this.light.size))
        color.push(linear.r, linear.g, linear.b)
        rim.push(...(corner.rim ?? NO_RIM))
      }
      for (let i = 2; i < face.corners.length; i++) index.push(first, first + i - 1, first + i)
    }
    const geometry = new THREE.BufferGeometry()
    const add = (name, list, size) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(list, size))
    add('position', position, 3), add('normal', normal, 3), add('uv', uv, 2), add('uv1', uv1, 2), add('color', color, 3), add('rim', rim, 4)
    geometry.setIndex(index)
    return geometry
  }
}
