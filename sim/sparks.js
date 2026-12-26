import * as THREE from 'three'

const SPARKS = 96

/** Short-lived specks: off a hoop that was flown through, and off the floor at take-off and landing. */
export class Sparks {
  constructor(scene) {
    this.specks = Array.from({ length: SPARKS }, () => ({ at: new THREE.Vector3(), way: new THREE.Vector3(), left: 0, last: 1, size: 0 }))
    this.next = 0
    const geometry = this.geometry = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['look', 4]]) {
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(SPARKS * size), size).setUsage(THREE.DynamicDrawUsage))
    }
    this.uniforms = { pixels: { value: 1000 } }
    this.points = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec4 look; // colour, and size in metres
        uniform float pixels;
        varying vec3 color;
        void main() {
          vec4 seen = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * seen;
          gl_PointSize = min(pixels * look.w / -seen.z, 90.0);
          color = look.rgb;
        }`,
      fragmentShader: `
        varying vec3 color;
        void main() {
          gl_FragColor = vec4(color * smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)), 1.0);
          #include <colorspace_fragment>
        }`,
    }))
    this.points.frustumCulled = false
    this.points.visible = false
    this.points.renderOrder = 4
    scene.add(this.points)
  }

  _throw(at, way, seconds, size, color) {
    const speck = this.specks[this.next = (this.next + 1) % SPARKS]
    speck.at.copy(at), speck.way.copy(way)
    Object.assign(speck, { left: seconds, last: seconds, size, color })
    this.points.visible = true
  }

  /** Off the whole ring, outwards and along with the drone. */
  ring(ring, radius, velocity) {
    const at = new THREE.Vector3(), way = new THREE.Vector3(), color = new THREE.Color(0x9fd8a8)
    for (let k = 0; k < 40; k++) {
      const turn = 2 * Math.PI * (k + Math.random()) / 40
      way.set(Math.cos(turn), Math.sin(turn), 0).applyQuaternion(ring.quaternion)
      at.copy(ring.position).addScaledVector(way, radius)
      way.multiplyScalar(0.2 + 0.5 * Math.random()).addScaledVector(velocity, 0.25)
      this._throw(at, way, 0.45 + 0.4 * Math.random(), 0.012 + 0.014 * Math.random(), color)
    }
  }

  /** Off whatever was hit, every way, along with some of the speed. */
  burst(at, velocity) {
    const way = new THREE.Vector3(), color = new THREE.Color(0xffc98a)
    for (let k = 0; k < 34; k++) {
      way.randomDirection().multiplyScalar(0.5 + 1.1 * Math.random()).addScaledVector(velocity, 0.2)
      this._throw(at, way, 0.3 + 0.45 * Math.random(), 0.012 + 0.018 * Math.random(), color)
    }
  }

  /** A low cloud that the propellers push away. */
  floor(under, ground) {
    const at = new THREE.Vector3(), way = new THREE.Vector3(), color = new THREE.Color(0x1b1916)
    for (let k = 0; k < 28; k++) {
      const turn = 2 * Math.PI * (k + Math.random()) / 28
      way.set(Math.cos(turn), 0.1 + 0.15 * Math.random(), Math.sin(turn))
      at.copy(under).setY(ground + 0.02).addScaledVector(way, 0.08)
      this._throw(at, way.multiplyScalar(0.35 + 0.45 * Math.random()), 0.7 + 0.6 * Math.random(), 0.05 + 0.07 * Math.random(), color)
    }
  }

  update(dt, pixels) {
    if (!this.points.visible) return
    this.uniforms.pixels.value = pixels
    const { position, look } = this.geometry.attributes
    let alive = false
    this.specks.forEach((speck, i) => {
      speck.left = Math.max(0, speck.left - dt)
      const share = speck.left / speck.last
      if (speck.left) {
        alive = true
        speck.way.multiplyScalar(Math.exp(-2.5 * dt))
        speck.at.addScaledVector(speck.way, dt)
        look.setXYZW(i, speck.color.r * share, speck.color.g * share, speck.color.b * share, speck.size * (1.6 - 0.6 * share))
      } else {
        look.setW(i, 0)
      }
      position.setXYZ(i, speck.at.x, speck.at.y, speck.at.z)
    })
    position.needsUpdate = look.needsUpdate = true
    this.points.visible = alive
  }
}
