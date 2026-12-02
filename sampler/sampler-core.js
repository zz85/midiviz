// A sampled piano: recorded notes played back, pitched to the keys between them, with dampers.
// Pure JS, no DOM: the same code in the AudioWorklet (sampler/worklet.js) and in the video
// export (notation3d/video-export.js). The bank comes from sampler/bank.js.
//
//   const s = new SamplerCore(48000, bank)        // bank: { manifest, samples: [{ L, R, rate }] }
//   s.noteOn(key, vel127); s.noteOff(key); s.controlChange(64, v)
//   s.render(L, R, n)                             // adds n frames into L and R
//
// The manifest (pianist/piano/manifest.json): `layers`, each a velocity range [lo, hi] (0..1),
// its `centre`, and `samples`, each a `root` key, the `keys` [lo, hi] it plays, `cents` off
// pitch; `release`, how long a damper takes the sound down 60 dB (s); `gain`.
//
// The dampers act as Dussek's and the physical piano's do (dussek/engine/src/engine.rs
// pedal_engage): a key up, the pedal up, and its strings decay at 60 dB in `release` seconds;
// the sustain pedal (CC 64) is continuous, lifting the dampers from 38 to 89 (half pedal in
// between, the decay scaled by how much the felt touches); no dampers from F#6 up, as on a piano.
// Una corda (CC 67) plays the notes struck under it softer. CC 7 and 11 the level, 120 / 123 off.

const NO_DAMPER = 90          // F#6 and above ring to their end
const RESTRIKE_S = 0.06       // a key struck again: its old sound fades out this fast
const MAX_VOICES = 128
const LEVEL = 0.4             // a C4 at velocity 80 peaks at -12 dBFS, as the physical piano's (-10) and Dussek's do
const SOFT = 0.3              // una corda: 30% (about 3 dB) softer at full depth

/** A soft limiter over a block, in place: unchanged below -6 dBFS, approaching 0 dBFS above (a ff chord under the pedal). */
export function softLimit(L, R, n) {
  for (const x of [L, R]) for (let i = 0; i < n; i++) {
    const a = Math.abs(x[i])
    if (a > 0.5) x[i] = Math.sign(x[i]) * (0.5 + 0.5 * Math.tanh((a - 0.5) / 0.5))
  }
}

/** Damper engagement for a pedal value 0..127: 1 resting on the strings .. 0 lifted (smoothstep from 38 to 89). */
export function damperEngage(cc) {
  const x = Math.min(1, Math.max(0, (cc / 127 - 0.3) / 0.4))
  return 1 - x * x * (3 - 2 * x)
}

export class SamplerCore {
  constructor(sampleRate, bank) {
    this.sr = sampleRate
    this.voices = []
    this.down = new Uint8Array(128)
    this.pedal = 0; this.soft = 0; this.cc7 = 100; this.cc11 = 127
    this.setBank(bank)
  }

  setBank(bank) {
    this.bank = bank
    this.voices.length = 0
    if (!bank) return
    const m = bank.manifest
    this.gain = (m.gain ?? 1) * LEVEL
    this.dampRate = Math.log(1000) / Math.max(0.05, m.release ?? 0.6)   // per second, at full engagement
    // each layer's sample for each key
    this.layers = m.layers.map(L => {
      const byKey = new Array(128).fill(null)
      for (const s of L.samples) {
        const idx = bank.index.get(s.file)
        if (idx == null) continue
        for (let k = s.keys[0]; k <= s.keys[1]; k++) byKey[k] = { sample: bank.samples[idx], root: s.root, cents: s.cents || 0 }
      }
      // keys no sample's range covers: the nearest sample
      for (let k = 21; k <= 108; k++) if (!byKey[k]) for (let d = 1; d < 24 && !byKey[k]; d++) byKey[k] = byKey[k - d] || byKey[k + d] || null
      // its recorded level: the median over its samples of the first 0.3 s's RMS
      const lv = L.samples.map(x => bank.samples[bank.index.get(x.file)]).filter(Boolean).map(z => {
        const n = Math.min(z.length, Math.round(0.3 * z.rate)); let e = 0
        for (let i = 0; i < n; i++) e += z.L[i] * z.L[i] + z.R[i] * z.R[i]
        return 10 * Math.log10(e / (2 * n) + 1e-9)
      }).sort((a, b) => a - b)
      return { lo: L.velocity[0], hi: L.velocity[1], centre: L.centre ?? (L.velocity[0] + L.velocity[1]) / 2, byKey, level: lv[lv.length >> 1] ?? 0 }
    })
    this.top = this.layers.reduce((m, L) => Math.max(m, L.level), -Infinity)
  }

  noteOn(key, vel) {
    if (!this.bank || vel <= 0) return this.noteOff(key)
    const v = Math.min(1, vel / 127)
    const layer = this.layers.find(L => v >= L.lo && v <= L.hi) || this.layers[this.layers.length - 1]
    const z = layer.byKey[key]
    if (!z) return
    for (const x of this.voices) if (x.key === key && !x.fading) { x.fading = true; x.fadeRate = 1 / (RESTRIKE_S * this.sr) }
    if (this.voices.length >= MAX_VOICES) {
      // the quietest goes
      let q = 0; for (let i = 1; i < this.voices.length; i++) if (this.voices[i].g < this.voices[q].g) q = i
      this.voices.splice(q, 1)
    }
    // loudness by velocity on one curve whichever layer plays (the amplitude as velocity squared,
    // as General MIDI: pp at 20 to ff at 120 is 31 dB), each layer's recorded level taken out,
    // the loudest layer as recorded at velocity 100
    const db = 40 * Math.log10(Math.max(v, 1 / 127) / (100 / 127)) - (layer.level - this.top)
    const g = this.gain * Math.pow(10, db / 20) * (1 - SOFT * this.soft)
    const s = z.sample
    this.voices.push({ key, s, pos: 0, step: s.rate / this.sr * Math.pow(2, (key - z.root) / 12 - z.cents / 1200), g, amp: 1, fading: false, fadeRate: 0 })
    this.down[key] = 1
  }

  noteOff(key) { this.down[key] = 0 }

  controlChange(cc, v) {
    if (cc === 64) this.pedal = v
    else if (cc === 67) this.soft = v / 127
    else if (cc === 7) this.cc7 = v
    else if (cc === 11) this.cc11 = v
    else if (cc === 120) this.voices.length = 0
    else if (cc === 123 || cc === 121) { this.down.fill(0); if (cc === 121) this.pedal = 0 }
  }

  allSoundOff() { this.voices.length = 0; this.down.fill(0); this.pedal = 0; this.soft = 0 }

  /** Add n frames into L and R. */
  render(L, R, n) {
    if (!this.voices.length) return
    const vol = this.cc7 / 100 * this.cc11 / 127
    const engage = damperEngage(this.pedal)
    const perFrame = this.dampRate / this.sr
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const x = this.voices[i], s = x.s, sl = s.L, sr = s.R, len = s.length
      // the damper on this key's strings: from 1 per frame (held, or no damper) down
      const damp = x.fading ? 0 : (this.down[x.key] || x.key >= NO_DAMPER) ? 1 : Math.exp(-engage * perFrame)
      let pos = x.pos, amp = x.amp
      const step = x.step, g = x.g * vol / 32768
      for (let j = 0; j < n; j++) {
        const p = pos | 0
        if (p + 1 >= len) { amp = 0; break }
        const f = pos - p, a = amp * g
        L[j] += (sl[p] + (sl[p + 1] - sl[p]) * f) * a
        R[j] += (sr[p] + (sr[p + 1] - sr[p]) * f) * a
        pos += step
        amp = x.fading ? amp - x.fadeRate : amp * damp
        if (amp <= 0) { amp = 0; break }
      }
      x.pos = pos; x.amp = amp
      if (amp < 1e-4) this.voices.splice(i, 1)
    }
  }

  stats() { return { voices: this.voices.length } }
}
