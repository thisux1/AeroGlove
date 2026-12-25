// Four motors, each heard at its own speed: the ear notices a tilt before the eye does.

export function createSound() {
  let ctx = null
  let master = null
  let motors = []

  function build() {
    ctx = new AudioContext()
    master = ctx.createGain()
    master.gain.value = 0
    const soften = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1500, Q: 0.4 })
    soften.connect(master).connect(ctx.destination)
    motors = [-6, 3, -2, 5].map(detune => {
      const tone = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 90, detune: detune * 3 })
      const gain = new GainNode(ctx, { gain: 0 })
      tone.connect(gain).connect(soften)
      tone.start()
      return { tone, gain }
    })
  }

  return {
    /** Browsers only allow sound that starts from a tap, so call this from one. */
    enable(on) {
      if (!ctx && !on) return
      if (!ctx) build()
      if (on) ctx.resume()
      master.gain.setTargetAtTime(on ? 0.5 : 0, ctx.currentTime, 0.05)
    },
    update(powers) {
      if (ctx?.state !== 'running') return
      motors.forEach(({ tone, gain }, i) => {
        tone.frequency.setTargetAtTime(90 + 430 * powers[i], ctx.currentTime, 0.03)
        gain.gain.setTargetAtTime(0.16 * Math.min(1, powers[i] * 1.6) ** 2, ctx.currentTime, 0.03)
      })
    },
    chime(steps) {
      if (ctx?.state !== 'running') return
      steps.forEach((semitones, i) => {
        const at = ctx.currentTime + i * 0.09
        const tone = new OscillatorNode(ctx, { type: 'triangle', frequency: 523 * 2 ** (semitones / 12) })
        const gain = new GainNode(ctx, { gain: 0 })
        gain.gain.setValueAtTime(0.25, at)
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.35)
        tone.connect(gain).connect(master)
        tone.start(at)
        tone.stop(at + 0.4)
      })
    },
  }
}
