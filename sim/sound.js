// Four motors, each heard at its own speed: the ear notices a tilt before the eye does. The
// rest is what the flight does: air going by, hoops, the ground and walls. All of it is made here.

const SCALE = [0, 2, 4, 7, 9] // no two of these notes clash, whatever the order
const noteOf = hoop => SCALE[hoop % SCALE.length] + 12 * Math.floor(hoop / SCALE.length)

export function createSound() {
  let ctx = null
  let master = null
  let motors = []
  let noise = null
  let wind = null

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
    noise = new AudioBuffer({ length: 2 * ctx.sampleRate, sampleRate: ctx.sampleRate })
    const samples = noise.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1
    const air = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true })
    const band = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 300, Q: 0.6 })
    const gain = new GainNode(ctx, { gain: 0 })
    air.connect(band).connect(gain).connect(master)
    air.start()
    wind = { band, gain }
  }

  function chime(steps) {
    if (ctx?.state !== 'running') return
    steps.forEach((semitones, i) => {
      const at = ctx.currentTime + i * 0.09
      const tone = new OscillatorNode(ctx, { type: 'triangle', frequency: 523 * 2 ** (semitones / 12) })
      const gain = new GainNode(ctx, { gain: 0 })
      gain.gain.setValueAtTime(0.4, at)
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.35)
      tone.connect(gain).connect(master)
      tone.start(at)
      tone.stop(at + 0.4)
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
    /** `speed` in metres per second. */
    update(powers, speed) {
      if (ctx?.state !== 'running') return
      motors.forEach(({ tone, gain }, i) => {
        tone.frequency.setTargetAtTime(90 + 430 * powers[i], ctx.currentTime, 0.03)
        gain.gain.setTargetAtTime(0.16 * Math.min(1, powers[i] * 1.6) ** 2, ctx.currentTime, 0.03)
      })
      const rush = Math.min(1, speed / 3)
      wind.band.frequency.setTargetAtTime(250 + 900 * rush, ctx.currentTime, 0.15)
      wind.gain.gain.setTargetAtTime(0.32 * rush ** 2, ctx.currentTime, 0.15)
    },
    chime,
    /** One note per hoop, higher and higher along the lap. */
    hoop: i => chime([noteOf(i)]),
    /** Something solid was hit, from 0, a landing, to 1, a crash. */
    thud(force) {
      if (ctx?.state !== 'running') return
      const at = ctx.currentTime, end = at + 0.12 + 0.3 * force
      const body = new OscillatorNode(ctx, { type: 'sine', frequency: 130 })
      body.frequency.exponentialRampToValueAtTime(45, end)
      const crack = new AudioBufferSourceNode(ctx, { buffer: noise })
      const dull = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 300 + 2600 * force })
      crack.connect(dull)
      for (const [source, loud] of [[body, 0.3 + 0.6 * force], [dull, 0.12 + 0.5 * force]]) {
        const gain = new GainNode(ctx, { gain: 0 })
        gain.gain.setValueAtTime(loud, at)
        gain.gain.exponentialRampToValueAtTime(0.001, end)
        source.connect(gain).connect(master)
      }
      for (const source of [body, crack]) {
        source.start(at)
        source.stop(end)
      }
    },
  }
}
