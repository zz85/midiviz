// Physical piano: modal strings struck by a felt hammer, radiated by a modal
// soundboard, with dampers, three pedals and sympathetic resonance.
//
// After Bank, Zambon and Fontana, "A modal-based real-time piano synthesizer"
// (IEEE TASLP 2010) and Chaigne and Askenfelt, "Numerical simulations of piano
// strings" (JASA 1994): each string is a bank of second-order resonators at the
// frequencies f_k = k f0 sqrt(1 + B k^2) of a stiff string, with a decay rate per
// partial; the hammer is a point mass on a power-law felt spring, integrated
// against the strings' displacement at the striking point during contact (so
// velocity sets the contact time and so the spectrum, continuously); the bridge
// force T dy/dx of every string drives two modal soundboards (left and right);
// a fraction of the bridge force goes back into every undamped string, which is
// the sympathetic resonance and the pedal-down wash.
//
// Pure JavaScript, no DOM: the same code runs in an AudioWorklet (worklet.js),
// in Node for the offline tests (test/), and for video export.
//
// Units are SI inside the strings (metres, newtons, seconds); the output is
// scaled to audio by `outGain` (OUT_SCALE at the end of this file).

const TWO_PI = 2 * Math.PI
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v)
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Piecewise-linear table lookup, interpolating in the log of the values. */
function plLog(key, pts) {
  if (key <= pts[0][0]) return pts[0][1]
  for (let i = 1; i < pts.length; i++) {
    if (key <= pts[i][0]) {
      const [k0, v0] = pts[i - 1], [k1, v1] = pts[i]
      const t = (key - k0) / (k1 - k0)
      return Math.exp(Math.log(v0) + (Math.log(v1) - Math.log(v0)) * t)
    }
  }
  return pts[pts.length - 1][1]
}

export const FIRST_KEY = 21, LAST_KEY = 108, KEYS = 88
export const BLOCK = 128

/** Parameters a player may change live (setParams). */
export const DEFAULTS = {
  outGain: 1.0,          // master, applied to the stereo output
  stretch: 1.0,          // Railsback stretch tuning (0 = equal temperament)
  hammerHardness: 1.0,   // multiplies the felt stiffness K (1 = calibrated)
  brightness: 1.0,       // soundboard high-frequency path
  resonance: 1.0,        // sympathetic coupling strength (0 = off)
  resonanceBank: true,   // idle strings ring with the pedal down (costs CPU)
  unisonSpread: 1.0,     // detuning of unison strings (1 = ~1 cent)
  decay: 1.0,            // multiplies every string's decay time
  trebleVoicing: 1.0,    // lifts the upper partials of the treble at the bridge (0 = the bare model)
  keyLevel: 1.0,         // how much of the per-key level evening (key-level.js) to apply
  dynamics: 0.8,         // extra level range with velocity, as an exponent of vel/127 (0 = the hammer alone, ~24 dB; 0.8 = ~36 dB, between a sample set's compressed 30 and a grand's 45)
  damperStrength: 1.0,   // how fast the dampers stop a string
  noise: 1.0,            // hammer thump and key release noise
  maxVoices: 40,         // struck strings kept ringing at once (the quietest damped one is silenced for the next)
  soundboard: 'measured', // 'measured': the board fitted to the Steinway B samples (pawchestra's VCSL preset) (body-table.js, tools/fit_body.mjs); 'modal': the synthetic modal board
  body: null,            // a body table in place of body-table.js (the fitting tool's)
  ringUp: 1.0,           // the measured board's onset ring-up (0 = the bare FIR)
  trebleLevel: 0.0,      // how much of the reference's fall in level above C5 is undone (the Steinway B is level across the keys; the Full Grand fell 13-18 dB by C7)
  softness: 0.4,         // how much the felt softens for a light blow: the stiffness is scaled by (velocity/127)^softness (0 = the calibrated felt at every velocity)
  wander: 2.0,           // slow random wander of each string's pitch (+-0.5 cent) and level (+-1 dB): it broadens the partials into the floor the samples have between them (70-85 dB under the strongest; pure resonators 105-150, which rings metallic)
  inharmonicity: 1.0,    // multiplies the measured B of every key
  partialLoss: 0.03,     // each partial's extra decay rate above the first, as a fraction of the fundamental's per partial: 0.03 fits the Steinway B (its partials to k=35 decay within a few dB/s of the model's); the Full Grand's 0.15 killed the 2-5 kHz content in 300 ms, which plucked
}

// Felt stiffness K per key (N/m^p), from tools/calibrate.mjs: the hammer of each
// key, at 2 m/s, stays on its string for 4.0 ms at A0, 2.0 ms at C4, 0.8 ms at
// C8 (Askenfelt and Jansson 1990 measured 1-4 ms, shortening up the compass).
import { HAMMER_K } from './hammer-table.js'
import { KEY_LEVEL } from './key-level.js'
import { BODY } from './body-table.js'
import { INHARMONICITY } from './inharmonicity-table.js'
import { minimumPhaseFir, PartitionedConvolver } from './fir.js'

/** Everything fixed about one key's strings and hammer. */
export function stringParams(key, params = DEFAULTS) {
  const n = key - 60
  const stretchCents = 32 * Math.pow((key - 60) / 44, 3) * params.stretch     // Railsback: about -22 at A0, +40 at C8
  const f0 = 440 * Math.pow(2, (key - 69) / 12) * Math.pow(2, stretchCents / 1200)
  // Inharmonicity B: plain wire rises ~0.034 decades per semitone (Fletcher
  // 1964); the wrapped bass strings rise again going down (Conklin 1996).
  // measured from the Full Grand's partials (tools/fit_inharmonicity.mjs): the bass wound
  // strings at 4-7e-5, half of Fletcher's plain-wire rule, which rang like bells
  const B = INHARMONICITY[key - FIRST_KEY] * (params.inharmonicity ?? 1)
  // Speaking length: a little longer per octave than pitch scaling in the treble,
  // foreshortened in the bass (a concert grand: 0.62 m at C4, ~1.6 m at A0, ~10 cm at C7, ~6 cm at C8)
  const L = key >= 60 ? 0.62 * Math.pow(2, (-n / 12) * 0.86) : 0.62 * Math.pow(2, (-n / 12) * 0.42)
  const T = 700 + 300 * clamp01((40 - key) / 19)   // tension N; bass strings are heavier and tighter
  const c = 2 * L * f0
  const mu = T / (c * c)                             // linear density kg/m (A0 ~0.12, C4 ~0.006)
  const xh = (params.strikePoint ?? 1) * (0.125 - 0.045 * clamp01((key - 40) / 60)) // striking point, fraction of L (1/8 bass to 1/12 treble)
  // Effective striking mass of the hammer, kg (6.5 g bass, 4.3 g at C4, 1.7 g treble): about
  // 0.6 of the head's weight, since the hammer rotates about its flange. Lighter is brighter
  // with velocity: the felt, not the string's impedance, then sets the contact time.
  const mh = 0.0065 - 0.0048 * ((key - 21) / 87)
  const p = 2.5 + 0.5 * ((key - 21) / 87)             // felt power-law exponent (Chaigne and Askenfelt measured 2.2-3.5)
  const K = HAMMER_K[key - FIRST_KEY] * params.hammerHardness
  const unisons = key < 29 ? 1 : key < 41 ? 2 : 3
  // Aftersound decay time T60 of the fundamental (slow stage), s
  const t60 = plLog(key, [[21, 14], [36, 10], [48, 7], [60, 4.5], [72, 4.0], [84, 1.8], [96, 1.0], [108, 0.45]]) * params.decay
  const sigma1 = 6.9078 / t60
  // Damped: the dampers stop the bass slowly (T60 ~0.5 s) and the middle fast (~0.25 s)
  const sigmaDamp = (14 + 26 * clamp01((key - 21) / 70)) * params.damperStrength
  const hasDamper = key < 90   // above F#6 the strings ring undamped
  // Partials: up to 18 kHz and a cap that falls up the compass
  const nMax = key < 36 ? 96 : key < 48 ? 72 : key < 60 ? 56 : 48
  return { key, f0, B, L, T, mu, xh, mh, p, K, unisons, sigma1, sigmaDamp, hasDamper, nMax }
}

/** The resonator sets of one key: unison strings, or the two polarizations of a single string. */
function stringSets(sp, params, rnd) {
  const spread = params.unisonSpread * (0.7 + 0.6 * rnd())
  if (sp.unisons >= 3) {
    // three unison strings, slightly detuned, the first damped most (prompt sound) and the
    // last least (aftersound): Weinreich's two-stage decay from their coupling at the bridge
    return [
      { cents: 0, sigMul: 2.0, amp: 1, strike: 1, own: true },
      { cents: 1.1 * spread, sigMul: 1.35, amp: 1, strike: 1, own: true },
      { cents: -0.9 * spread, sigMul: 1.0, amp: 1, strike: 1, own: true },
    ]
  }
  if (sp.unisons === 2) {
    return [
      { cents: 0, sigMul: 1.8, amp: 1, strike: 1, own: true },
      { cents: 1.6 * spread, sigMul: 1.0, amp: 1, strike: 1, own: true },
    ]
  }
  // one wrapped string: its vertical polarization (struck) and its horizontal one,
  // which the bridge's motion feeds; 0.6-1.0 Hz apart (at most 6 cents, so the lowest
  // keys stay in tune) so the two beat as the Full Grand's bass partials do (1-4 dB
  // at 1-3 Hz: tools/decay.mjs)
  return [
    { cents: 0, sigMul: 1.6, amp: 1, strike: 1, own: true },
    { cents: Math.min(6, ((0.6 + 0.4 * rnd()) / sp.f0) * 1731), sigMul: 0.8, amp: 0.8, strike: 0.6, own: false },
  ]
}

/** One key: its strings as resonators, its hammer, its damper. */
export class KeyVoice {
  constructor(key, sr, params, rnd) {
    this.key = key
    this.sr = sr
    this.dt = 1 / sr
    const sp = this.sp = stringParams(key, params)
    const sets = this.sets = stringSets(sp, params, rnd)
    const U = this.U = sets.length
    // partials
    const fNyq = Math.min(params.partialsTo || 18000, 0.45 * sr)
    let nPart = 0
    for (let k = 1; k <= sp.nMax; k++) {
      if (k * sp.f0 * Math.sqrt(1 + sp.B * k * k) > fNyq) break
      nPart = k
    }
    nPart = Math.max(1, nPart)
    this.nPart = nPart
    const nRes = this.nRes = nPart * U
    this.omega0 = new Float64Array(nRes)   // rad/s, unbent
    this.sigFree = new Float64Array(nRes)
    this.sigDamp = new Float64Array(nRes)
    this.gOut = new Float64Array(nRes)     // bridge force per unit displacement
    this.gIn = new Float64Array(nRes)      // modal velocity per unit hammer force x dt
    this.gInj = new Float64Array(nRes)     // sympathetic injection
    this.phi = new Float64Array(nPart)     // mode shape at the striking point
    this.a = new Float64Array(nRes); this.b = new Float64Array(nRes)        // full-step rotation
    this.aS = new Float64Array(nRes); this.bS = new Float64Array(nRes)      // sub-step rotation (contact)
    this.aW = new Float64Array(nRes); this.bW = new Float64Array(nRes); this.gW = new Float64Array(nRes)   // this block's, with the wander
    this.gPrev = new Float64Array(nRes)   // last block's gain, ramped to this block's over the block (a step was a 375 Hz zipper)
    this.x = new Float64Array(nRes); this.y = new Float64Array(nRes)        // state: y is displacement
    this.alive = new Uint8Array(nRes)
    this.thr = new Float64Array(nRes)      // culling threshold on x^2+y^2
    this.own = new Float64Array(BLOCK)     // this string's bridge force last block (left out of its sympathetic input)
    this.injBuf = new Float64Array(BLOCK)
    const two_muL = 2 / (sp.mu * sp.L)
    // with the measured soundboard, the sample's level by key and spectral tilt over partial
    // number against the model's (tools/fit_body.mjs), within bounds
    const body = params.soundboard === 'measured' ? (params.body || BODY) : null
    // (the top octave's tilt is read from two or three partials, one of them the sample's
    // knock, so its bound tapers from 20 dB an octave at C7 to 6 at C8; the level follows
    // the sample's level by key, smoothed over keys, within -30 and +12 dB)
    const tiltBound = 20 - 14 * clamp01((key - 96) / 12)
    const keyTilt = body?.keyTilt ? clamp(body.keyTilt[key - FIRST_KEY], -tiltBound, tiltBound) : 0
    const keyCurve = body?.keyCurve ? clamp(body.keyCurve[key - FIRST_KEY], -3, 3) : 0
    const keyFund = body?.keyFundamental ? clamp(body.keyFundamental[key - FIRST_KEY], -6, 16) : 0
    // the sample's level by key; above C5 only a part of its fall is kept (trebleLevel: 0 keeps
    // the sample's, 1 holds the treble at the middle's level), since its top octave sits 13-18
    // dB under middle C, which read as a weak treble under the hands
    const fitted = body?.keyGain ? clamp(body.keyGain[key - FIRST_KEY], -30, 12) : 0
    this.keyGainDb = fitted < 0 && key > 72 ? fitted * (1 - params.trebleLevel * clamp01((key - 72) / 24)) : fitted
    // a tuner sets the first partial, not the ideal string, on the pitch
    const tuned = sp.f0 / Math.sqrt(1 + sp.B)
    for (let k = 1; k <= nPart; k++) {
      const fk = k * tuned * Math.sqrt(1 + sp.B * k * k)
      const phi = Math.sin(k * Math.PI * sp.xh)
      this.phi[k - 1] = phi
      const sign = (k & 1) ? -1 : 1
      // Voicing: a lumped hammer on a short stiff string gives a smooth force pulse, so
      // the bare model's treble is darker than a piano's; lift partials 2..4 at the bridge,
      // up to 8 dB per partial at C7 and above, 14 dB in all
      // (the fitted tilt of the measured board replaces it)
      const liftDb = body?.keyTilt ? 0 : Math.min(14, Math.min(k - 1, 3) * 8 * clamp01((key - 66) / 30)) * params.trebleVoicing
      const lk = Math.log2(k)
      const voicing = Math.pow(10, (liftDb + keyTilt * lk + keyCurve * (lk * lk - lk) + (k === 1 ? keyFund : 0)) / 20)
      // decay: the fundamental's rate, plus 0.15 of it for each partial above the
      // first. The Full Grand's partials 2-8 decay 1-3 times as fast as its fundamental
      // in every register (tools/decay.mjs); a term in f^2 (Valette) killed a C6's
      // upper partials in 50 ms, which plucked
      const sigF = sp.sigma1 * (k - 1) * (params.partialLoss ?? DEFAULTS.partialLoss)
      for (let u = 0; u < U; u++) {
        const r = u * nPart + (k - 1), s = sets[u]
        const om = TWO_PI * fk * Math.pow(2, s.cents / 1200)
        this.omega0[r] = om
        this.sigFree[r] = sp.sigma1 * s.sigMul + sigF
        this.sigDamp[r] = this.sigFree[r] + sp.sigmaDamp * (1 + fk * 0.0004)
        this.gOut[r] = sp.T * (k * Math.PI / sp.L) * sign * s.amp * voicing
        this.gIn[r] = (two_muL * phi / om) * s.strike
        // bridge force back into the string, as a modal impulse per sample: the bridge's
        // motion under the whole instrument's force, projected on the mode's slope there
        this.gInj[r] = sign * k * two_muL / om * (1 / sr) * COUPLING
        // a resonator is culled below 2e-5 N of bridge force (about -95 dBFS at the output), 20 dB
        // above the first bound: with the pedal down a passage ran 2,300 resonators, past the
        // audio thread's budget on a laptop
        this.thr[r] = Math.pow(2e-5 / Math.abs(this.gOut[r]), 2)
      }
    }
    // The modes above the partial cap are not simulated, but the hammer still
    // feels their stiffness: their static compliance at the striking point
    // (converging as 1/k^2) is added to the contact, so a treble string, which
    // keeps only a few modes under 18 kHz, is not too soft under the hammer.
    let cRes = 0
    for (let k = nPart + 1; k <= nPart + 4000; k++) {
      const fk = k * tuned * Math.sqrt(1 + sp.B * k * k), om = TWO_PI * fk, ph = Math.sin(k * Math.PI * sp.xh)
      cRes += two_muL * ph * ph / (om * om)
    }
    this.cRes = cRes
    this.lastF = new Float64Array(U)
    // the first partials below ~2 kHz, at most 6, take the sympathetic input (the idle
    // strings' bank with the pedal down ran 2,100 resonators at 3 kHz and 12; now ~900)
    let nInj = 0
    for (let k = 1; k <= nPart && k * sp.f0 < 2000 && k <= 6; k++) nInj = k
    this.nInj = Math.max(1, nInj)
    this.bend = 1          // frequency multiplier from pitch bend
    this.d = 1             // damper engagement, 1 = fully damped
    this.dLevel = -1       // quantized d the coefficients were computed for
    this.keyDown = false
    this.sostenuto = false
    this.channel = 0
    this.contact = false
    this.active = false
    this.resonating = false // alive only as a sympathetic resonator
    this.velGain = 1        // dynamics expansion of the last blow
    // wander: per set a slow random walk in pitch (cents) and level, stepped once a block
    this.wanderP = new Float64Array(this.U); this.wanderA = new Float64Array(this.U); this.wanderRnd = rnd
    // hammer sub-steps per sample: the felt's stiffness asks for 3 on the long bass strings;
    // from C3 up a contact lasts under 2.5 ms and 2 suffice (the contact loop advances every
    // resonator a sub-step, so this halves the cost of a chord's onset)
    this.sub = key < 48 ? 3 : 2
    const pan = clamp((key - 64) / 44, -1, 1) * 0.55
    // the per-key evening (key-level.js) belongs to the modal board; the measured one takes the sample's level by key
    this.level = Math.pow(10, ((body ? 0 : KEY_LEVEL[key - FIRST_KEY] * params.keyLevel) + this.keyGainDb) / 20)
    this.gL = Math.cos((pan + 1) * Math.PI / 4)
    this.gR = Math.sin((pan + 1) * Math.PI / 4)
    this.setCoefficients(1, true)
  }

  /** Recompute the rotation coefficients for damper engagement d (quantized to 32 levels). */
  setCoefficients(d, force = false) {
    const level = Math.round(d * 32)
    if (!force && level === this.dLevel && this.bendLevel === this.bend) return
    this.dLevel = level; this.bendLevel = this.bend
    // the damper's felt barely brushes the string until it is well down: half pedal
    // damps a little, not half as fast
    const dq = Math.pow(level / 32, 2.5)
    const dt = this.dt, dts = dt / this.sub
    for (let r = 0; r < this.nRes; r++) {
      const sig = this.sigFree[r] + (this.sigDamp[r] - this.sigFree[r]) * dq
      const om = this.omega0[r] * this.bend
      const rr = Math.exp(-sig * dt), th = om * dt
      this.a[r] = rr * Math.cos(th); this.b[r] = rr * Math.sin(th)
      const rs = Math.exp(-sig * dts), ths = om * dts
      this.aS[r] = rs * Math.cos(ths); this.bS[r] = rs * Math.sin(ths)
      this.aW[r] = this.a[r]; this.bW[r] = this.b[r]; this.gW[r] = this.gOut[r]; this.gPrev[r] = this.gOut[r]
    }
  }

  /** Start a hammer blow at velocity v (m/s). softPedal: una corda. */
  strike(v, softPedal) {
    const sp = this.sp
    this.yh = 0; this.vh = v
    this.K = sp.K * (softPedal ? 0.7 : 1) * (this.softness ?? 1)
    this.contactT = 0
    this.contact = true
    this.touched = false
    this.lastF.fill(0)
    this.struck = new Float64Array(this.U)
    for (let u = 0; u < this.U; u++) this.struck[u] = this.sets[u].strike
    if (softPedal && this.U === 3) this.struck[2] = 0   // the hammer shifts off one string
    for (let r = 0; r < this.nRes; r++) if (!this.alive[r]) { this.alive[r] = 1; this.x[r] = 0; this.y[r] = 0 }
    this.resonating = false
  }

  /** Per-sample integration while the hammer touches the strings. Returns the sample at which contact ended, or n. */
  processContact(out, n) {
    const { nPart, U, phi, x, y, aS, bS, gIn, gOut, alive, sets, cRes, lastF } = this
    const dts = this.dt / this.sub, p = this.sp.p, K = this.K, invM = 1 / this.sp.mh
    let yh = this.yh, vh = this.vh
    let i = 0
    for (; i < n; i++) {
      for (let s = 0; s < this.sub; s++) {
        // displacement of each struck string under the hammer
        let F = 0, anyPos = false
        for (let u = 0; u < U; u++) {
          const st = this.struck[u]
          if (st === 0) continue
          let ys = 0
          const base = (sets[u].own ? u : 0) * nPart
          for (let k = 0; k < nPart; k++) ys += phi[k] * y[base + k]
          ys += cRes * lastF[u]            // the unsimulated modes' static deflection under last step's force
          const comp = yh - ys
          let Fu = 0
          if (comp > 0) {
            anyPos = true
            Fu = K * Math.pow(comp, p)
            if (sets[u].own) F += Fu      // (a polarization set shares its string's force, and takes a fraction of it)
            const fin = Fu * dts, off = u * nPart
            for (let k = 0; k < nPart; k++) x[off + k] += gIn[off + k] * fin
          }
          lastF[u] = Fu
        }
        if (anyPos) this.touched = true
        vh -= F * invM * dts
        yh += vh * dts
        // advance every resonator a sub-step
        for (let r = 0; r < this.nRes; r++) {
          const xr = x[r], yr = y[r]
          x[r] = aS[r] * xr - bS[r] * yr
          y[r] = bS[r] * xr + aS[r] * yr
        }
        if (this.touched && !anyPos) { this.contact = false }
      }
      let o = 0
      for (let r = 0; r < this.nRes; r++) if (alive[r]) o += gOut[r] * y[r]
      out[i] += o
      this.contactT += this.dt
      if (!this.contact || this.contactT > 0.03) { this.contact = false; i++; break }
    }
    this.yh = yh; this.vh = vh
    return i
  }

  /** One block's wander step: pitch within +-wander cents, level within +-1 dB, each a random walk pulled to zero. */
  stepWander(wander) {
    const U = this.U, nPart = this.nPart, rnd = this.wanderRnd
    for (let u = 0; u < U; u++) {
      this.wanderP[u] += (rnd() - 0.5) * 0.25 * wander - this.wanderP[u] * 0.04
      this.wanderA[u] += (rnd() - 0.5) * 0.08 * wander - this.wanderA[u] * 0.04
      const cents = this.wanderP[u] / 1731   // a cent is a factor 2^(1/1200): 1731 cents a factor e, so this is the fractional pitch change
      const ga = Math.pow(10, this.wanderA[u] / 20)
      for (let k = 0; k < nPart; k++) {
        const r = u * nPart + k
        if (!this.alive[r]) continue
        const d = cents * this.omega0[r] * this.bend * this.dt   // the extra angle per sample
        const c = Math.cos(d), sn = Math.sin(d), ar = this.a[r], br = this.b[r]
        this.aW[r] = ar * c - br * sn; this.bW[r] = br * c + ar * sn
        this.gW[r] = this.gOut[r] * ga
      }
    }
  }

  /** Block path: rotate every live resonator, with sympathetic input `inj` (or null). */
  processFree(out, from, n, inj, injGain) {
    const { x, y, alive, thr, gInj, gPrev } = this
    const a = this.aW, b = this.bW, gOut = this.gW
    const nInj = inj ? this.nInj : 0, nPart = this.nPart
    const invN = 1 / Math.max(1, n - from)
    let any = false
    for (let r = 0; r < this.nRes; r++) {
      if (!alive[r]) continue
      let xr = x[r], yr = y[r]
      const ar = a[r], br = b[r], g1 = gOut[r], dg = (g1 - gPrev[r]) * invN
      let g = gPrev[r]
      if ((r % nPart) < nInj) {
        const gi = gInj[r] * injGain
        for (let i = from; i < n; i++) {
          const t = ar * xr - br * yr + gi * inj[i]
          yr = br * xr + ar * yr
          xr = t
          g += dg
          out[i] += g * yr
        }
        any = true
      } else {
        for (let i = from; i < n; i++) {
          const t = ar * xr - br * yr
          yr = br * xr + ar * yr
          xr = t
          g += dg
          out[i] += g * yr
        }
        if (xr * xr + yr * yr < thr[r]) alive[r] = 0
        else any = true
      }
      gPrev[r] = g1
      x[r] = xr; y[r] = yr
    }
    return any
  }

  silence() {
    this.x.fill(0); this.y.fill(0); this.alive.fill(0); this.own.fill(0)
    this.contact = false; this.active = false; this.resonating = false
  }
}

/** A modal soundboard: ~100 resonances from 48 Hz to 4 kHz, a direct high-frequency path, a felt-soft top. */
class Soundboard {
  constructor(sr, seed, params) {
    const rnd = mulberry32(seed)
    const fs = [], qs = [], gs = []
    let f = 48 * (0.95 + 0.1 * rnd())
    while (f < 4200) {
      fs.push(f)
      qs.push(40 * Math.pow(50 / f, 0.25) * (0.75 + 0.5 * rnd()))
      // radiation rises to ~500 Hz, then is flat; modal amplitude +-4 dB
      const shape = Math.min(f / 500, 1)
      gs.push(shape * Math.pow(10, (rnd() - 0.5) * 0.8))
      f += (12 + 0.02 * f) * (0.6 + 0.8 * rnd())
    }
    const M = this.M = fs.length
    this.c1 = new Float64Array(M); this.c2 = new Float64Array(M); this.g = new Float64Array(M)
    this.y1 = new Float64Array(M); this.y2 = new Float64Array(M)
    for (let m = 0; m < M; m++) {
      const w = TWO_PI * fs[m] / sr, r = Math.exp(-w / (2 * qs[m]))
      this.c1[m] = 2 * r * Math.cos(w); this.c2[m] = r * r
      this.g[m] = gs[m] * (1 - r) * 0.9 / Math.sqrt(M) * 0.55
    }
    this.sr = sr
    // Direct path, standing in for the dense modes above the modelled ones: a
    // first-order highpass at 400 Hz, plus a shelf rising 4 dB from 1 to 6 kHz where the
    // string banks' partial cap thins the bridge force. On white noise the whole board
    // is level within 3 dB from 125 Hz to 8 kHz (tools/board-response.mjs); output
    // lowpass at 11 kHz.
    this.hpC = Math.exp(-TWO_PI * 400 / sr); this.hpX = 0; this.hpY = 0
    this.shC = Math.exp(-TWO_PI * 2500 / sr); this.shY = 0
    this.lpC = Math.exp(-TWO_PI * 11000 / sr); this.lpY = 0
    this.setParams(params)
  }

  setParams(params) { this.direct = 1.0; this.shelf = 0.6 * params.brightness }

  reset() { this.y1.fill(0); this.y2.fill(0); this.hpX = this.hpY = this.lpY = this.shY = 0 }

  process(input, out, n) {
    const { c1, c2, g, y1, y2, M } = this
    for (let i = 0; i < n; i++) out[i] = 0
    for (let m = 0; m < M; m++) {
      let a = y1[m], b2 = y2[m]
      const k1 = c1[m], k2 = c2[m], gm = g[m]
      for (let i = 0; i < n; i++) {
        const y = k1 * a - k2 * b2 + input[i]
        b2 = a; a = y
        out[i] += gm * y
      }
      y1[m] = a; y2[m] = b2
    }
    let hx = this.hpX, hy = this.hpY, ly = this.lpY, sy = this.shY
    const hc = this.hpC, lc = this.lpC, sc = this.shC, d = this.direct, sh = this.shelf
    for (let i = 0; i < n; i++) {
      const xi = input[i]
      hy = hc * (hy + xi - hx); hx = xi
      sy += (1 - sc) * (hy - sy)           // the shelf: the highpassed signal plus its own high band
      const v = out[i] + d * (hy + sh * (hy - sy))
      ly += (1 - lc) * (v - ly)
      out[i] = ly
    }
    this.hpX = hx; this.hpY = hy; this.lpY = ly; this.shY = sy
  }
}

/** The soundboard measured from a sampled piano (body-table.js): a minimum-phase FIR by partitioned convolution. */
class MeasuredBoard {
  constructor(sr, side, params) {
    const body = params.body || BODY
    const db = (side === 'R' ? body.right : body.left).map(v => v + body.gainDb)
    this.ir = minimumPhaseFir(body.freqs, db, Math.round(4096 * sr / 48000), sr)
    this.conv = new PartitionedConvolver(this.ir, BLOCK)
    this.sr = sr
    // brightness: a shelf over the FIR, +-6 dB above 2 kHz at the parameter's ends
    this.shC = Math.exp(-TWO_PI * 2000 / sr); this.shY = 0
    this.tmp = new Float64Array(BLOCK)
    this.ringLens = [0.0023, 0.0031, 0.0047, 0.0061].map(t => Math.round(t * sr))
    this.ringLen = 512 * Math.ceil(sr / 48000); this.ring = [0, 1, 2, 3].map(() => new Float64Array(this.ringLen)); this.rw = 0
    this.ringFb = Math.pow(10, -3 * 0.004 / 0.025)   // -60 dB in 25 ms for a 4 ms line
    this.setParams(params)
  }

  setParams(params) { this.shelf = Math.pow(10, (6 * (params.brightness - 1)) / 20) - 1; this.ringUp = params.ringUp ?? 1 }

  reset() { this.conv.reset(); this.shY = 0; for (const l of this.ring) l.fill(0); this.rw = 0 }

  process(input, out, n) {
    const tmp = this.tmp
    // Ring-up: a minimum-phase FIR puts all its energy at the front, so the board answered
    // the hammer in one sample where the Full Grand's samples take 8-15 ms to build. A
    // short feedback delay network (four lines, 2.3-6.1 ms, Householder mixing, -60 dB in
    // 25 ms) spreads the onset as a board's modes do, before the FIR.
    if (this.ringUp > 0) {
      const g = this.ringUp, lines = this.ring, lens = this.ringLens, M = this.ringLen, fb = this.ringFb
      let w = this.rw
      for (let i = 0; i < n; i++) {
        const x = input[i]
        const y0 = lines[0][(w - lens[0] + M) % M], y1 = lines[1][(w - lens[1] + M) % M], y2 = lines[2][(w - lens[2] + M) % M], y3 = lines[3][(w - lens[3] + M) % M]
        const sum = (y0 + y1 + y2 + y3) * 0.5
        lines[0][w] = x + fb * (y0 - sum); lines[1][w] = x + fb * (y1 - sum); lines[2][w] = x + fb * (y2 - sum); lines[3][w] = x + fb * (y3 - sum)
        tmp[i] = x * (1 - 0.7 * g) + 0.35 * g * (y0 + y1 + y2 + y3)
        w = (w + 1) % M
      }
      this.rw = w
    } else for (let i = 0; i < n; i++) tmp[i] = input[i]
    this.conv.process(tmp, tmp, n)
    let sy = this.shY
    const sc = this.shC, sh = this.shelf
    if (sh === 0) { for (let i = 0; i < n; i++) out[i] = tmp[i] }
    else for (let i = 0; i < n; i++) { const v = tmp[i]; sy += (1 - sc) * (v - sy); out[i] = v + sh * (v - sy) }
    this.shY = sy
  }
}

const makeBoard = (sr, side, seed, params) => (params.soundboard === 'measured' && (params.body || BODY) ? new MeasuredBoard(sr, side, params) : new Soundboard(sr, seed, params))

/** Damper engagement from the sustain pedal: cc <= 20 fully damped, cc >= 95 fully free, half-pedal between. */
export const damperEngage = cc => clamp01((95 - cc) / 75)

/** Hammer velocity (m/s) from MIDI velocity 1..127: ~0.6 pp, ~2.0 mf, ~4.0 ff (Askenfelt
 * and Jansson measured 0.5-5 m/s; a wider range doubled the ff's brightness). */
export const hammerVelocity = vel => 0.35 + 3.7 * Math.pow(vel / 127, 1.3)

export class PianoModel {
  /**
   * @param {number} sampleRate
   * @param {object} [params] overrides of DEFAULTS
   * @param {number} [seed] for the soundboard and the unison spreads
   */
  constructor(sampleRate, params = {}, seed = 1234) {
    this.sr = sampleRate
    this.params = { ...DEFAULTS, ...params }
    this.rnd = mulberry32(seed)
    this.voices = new Array(KEYS).fill(null)   // KeyVoice per key, made on first use
    this.active = []                           // keys sounding or resonating
    this.boardL = makeBoard(sampleRate, 'L', seed + 1, this.params)
    this.boardR = makeBoard(sampleRate, 'R', seed + 2, this.params)
    this.bridgeL = new Float64Array(BLOCK); this.bridgeR = new Float64Array(BLOCK)
    this.rawBridge = new Float64Array(BLOCK)   // this block's bridge force without the output gains, for the coupling
    this.voiceBuf = new Float64Array(BLOCK)
    this.prevBridge = new Float64Array(BLOCK)  // last block's bridge force, fed back to the strings
    this.outL = new Float64Array(BLOCK); this.outR = new Float64Array(BLOCK)
    this.sustain = new Uint8Array(16)          // per channel CC64
    this.soft = new Uint8Array(16)             // CC67
    this.sostenutoCC = new Uint8Array(16)      // CC66
    this.volume = new Float32Array(16).fill(100 / 127)
    this.expression = new Float32Array(16).fill(1)
    this.bend = new Float32Array(16).fill(1)
    this.bursts = []                           // hammer thumps and release noises
    this.noiseRnd = mulberry32(seed + 7)
    this.frame = 0
    this._interleaved = null
    // Build every key now (about 10 ms) rather than at the first pedal press on the
    // audio thread, and run a silent warm-up so the engine's compiled paths are hot
    // before the first note (an unwarmed first block can take 10 ms, four quanta).
    if (params.warm !== false) this.warmUp()
  }

  /** Build every key and run the whole warm-up at once (Node, offline renders): ~0.5 s. */
  warmUp() { while (this.warmStep()) { /* each step warms a few keys */ } }

  /**
   * One slice of the warm-up, for the audio thread: builds and strikes one key on a
   * scratch copy of the state, so each voice's contact path has run before a real blow
   * (a first blow on a cold key cost 5 ms in one block, two quanta). Returns false once done.
   * The worklet calls it from its first process() calls, a slice each, so no single block
   * stalls; the model stays silent and takes no notes until it has finished.
   */
  warmStep() {
    if (this.warmKey === undefined) this.warmKey = FIRST_KEY
    if (this.warmKey > LAST_KEY) return false
    const L = this._warmL ??= new Float32Array(BLOCK), R = this._warmR ??= new Float32Array(BLOCK)
    const saved = { sustain: this.sustain.slice(), active: this.active, bursts: this.bursts, frame: this.frame }
    this.active = []; this.bursts = []
    this.sustain.fill(0)
    for (let n = 0; n < 1 && this.warmKey <= LAST_KEY; n++, this.warmKey++) {
      const v = this._voice(this.warmKey)
      if (v.active) continue   // (a key sounding already is warm)
      this.noteOn(0, this.warmKey, 100); this.process(L, R, BLOCK); this.process(L, R, BLOCK)
      v.silence()
    }
    this.active = saved.active; this.bursts = saved.bursts; this.sustain.set(saved.sustain); this.frame = saved.frame
    this.prevBridge.fill(0); this.boardL.reset(); this.boardR.reset()
    return this.warmKey <= LAST_KEY
  }

  setParams(p) {
    Object.assign(this.params, p)
    if ('soundboard' in p) { this.boardL = makeBoard(this.sr, 'L', 1, this.params); this.boardR = makeBoard(this.sr, 'R', 2, this.params) }
    this.boardL.setParams(this.params); this.boardR.setParams(this.params)
    // string parameters are baked at voice creation: rebuild idle voices so the next notes take them
    for (const k of ['hammerHardness', 'stretch', 'unisonSpread', 'decay', 'damperStrength', 'trebleVoicing', 'keyLevel', 'partialsTo', 'soundboard', 'body']) {
      if (k in p) { for (let i = 0; i < KEYS; i++) if (this.voices[i] && !this.voices[i].active) this.voices[i] = null; break }
    }
  }

  _voice(key) {
    const i = key - FIRST_KEY
    let v = this.voices[i]
    if (!v) v = this.voices[i] = new KeyVoice(key, this.sr, this.params, this.rnd)
    return v
  }

  _activate(v) {
    if (!v.active) { v.active = true; this.active.push(v) }
  }

  /** Damper engagement of a key as the pedals and its own key stand. */
  _damper(v) {
    if (v.keyDown || v.sostenuto || !v.sp.hasDamper) return 0
    return damperEngage(this._sustainValue())
  }

  _sustainValue() { let m = 0; for (let c = 0; c < 16; c++) if (this.sustain[c] > m) m = this.sustain[c]; return m }
  _softValue() { for (let c = 0; c < 16; c++) if (this.soft[c] >= 64) return true; return false }

  // --- MIDI ---

  noteOn(channel, key, vel) {
    if (key < FIRST_KEY || key > LAST_KEY) return
    if (vel <= 0) return this.noteOff(channel, key)
    this._stealIfNeeded()
    const v = this._voice(key)
    v.channel = channel & 15
    v.keyDown = true
    v.bend = this.bend[v.channel]
    const soft = this._softValue()
    // a soft blow meets the felt's compressed outer layer, which is harder than the
    // felt as a whole (Stulov): the stiffness falls at low velocity so a pp is darker,
    // as the samples' is (C4 centroid at 20 ms: 262 Hz at velocity 25, 356 at 110)
    v.softness = Math.pow(clamp01(vel / 127), this.params.softness)
    v.strike(hammerVelocity(vel) * (soft ? 0.85 : 1), soft)
    v.velGain = Math.pow(vel / 127, this.params.dynamics) * Math.pow(1 / 0.63, this.params.dynamics)   // unity at velocity 80
    v.d = 0
    v.setCoefficients(0)
    this._activate(v)
    // the hammer's knock: a short burst, louder and brighter with velocity, and
    // a larger part of the sound in the treble, where the strings are weak
    const chGain = this.volume[v.channel] * this.expression[v.channel]
    const a = Math.pow(vel / 127, 2) * 1.2 * this.params.noise * (1 + 1.5 * clamp01((key - 60) / 48)) * chGain
    // Two low-pass stages (12 dB an octave; one stage left 8-16 kHz 24 dB over the sample's in
    // the first 10 ms at C2), a 1.5 ms rise (a knock, not a click), and the key's level only
    // where it lowers it: the fitted level lifts the bass strings 15 dB, and lifted the knock with them.
    const kg = Math.min(1, v.level)
    if (a > 0) this.bursts.push({ amp: a * v.sp.T * 0.004, lp: 0, lp2: 0, lpC: Math.exp(-TWO_PI * (250 + 4 * vel) * (1 + 3 * clamp01((key - 48) / 60)) / this.sr), decay: Math.exp(-1 / (0.0035 * this.sr)), rise: 0, riseC: Math.exp(-1 / (0.0015 * this.sr)), left: Math.round(0.025 * this.sr), gL: v.gL * kg, gR: v.gR * kg })
  }

  noteOff(channel, key) {
    if (key < FIRST_KEY || key > LAST_KEY) return
    const v = this.voices[key - FIRST_KEY]
    if (!v || !v.keyDown) return
    v.keyDown = false
    if (v.active && v.sp.hasDamper && !v.sostenuto && this._sustainValue() < 95 && this.params.noise > 0) {
      // the damper settles on the string: a soft hiss, 30 dB under the string as it sounds
      // now (a fixed level was as loud as a pp note, which scratched)
      let e = 0; for (let r = 0; r < v.nRes; r++) if (v.alive[r]) { const f = v.gOut[r] * Math.hypot(v.x[r], v.y[r]); e += f * f }
      const stringAmp = Math.sqrt(e) * v.level
      this.bursts.push({ amp: 0.03 * stringAmp * this.params.noise * this.volume[v.channel] * this.expression[v.channel], lp: 0, lpC: Math.exp(-TWO_PI * 1200 / this.sr), decay: Math.exp(-1 / (0.012 * this.sr)), left: Math.round(0.05 * this.sr), gL: v.gL * v.level, gR: v.gR * v.level })
    }
  }

  controlChange(channel, cc, value) {
    const ch = channel & 15
    switch (cc) {
      case 64: this.sustain[ch] = value; this._pedalChanged(); break
      case 66: {
        const was = this.sostenutoCC[ch] >= 64, now = value >= 64
        this.sostenutoCC[ch] = value
        if (now && !was) for (const v of this.active) if (v.keyDown) v.sostenuto = true
        if (!now && was) { let anyOn = false; for (let c = 0; c < 16; c++) if (this.sostenutoCC[c] >= 64) anyOn = true; if (!anyOn) for (let i = 0; i < KEYS; i++) if (this.voices[i]) this.voices[i].sostenuto = false }
        break
      }
      case 67: this.soft[ch] = value; break
      case 7: this.volume[ch] = value / 127; break
      case 11: this.expression[ch] = value / 127; break
      case 120: this.allSoundOff(ch); break
      case 121: this.sustain[ch] = 0; this.soft[ch] = 0; this.sostenutoCC[ch] = 0; this.volume[ch] = 100 / 127; this.expression[ch] = 1; this.bend[ch] = 1; this._pedalChanged(); break
      case 123: this.allNotesOff(ch); break
    }
  }

  pitchBend(channel, value14) {
    const ch = channel & 15
    this.bend[ch] = Math.pow(2, ((value14 - 8192) / 8192) * 2 / 12)   // +-2 semitones
    for (const v of this.active) if (v.channel === ch) { v.bend = this.bend[ch]; v.setCoefficients(v.d, true) }
  }

  programChange() {}

  allNotesOff(channel) {
    for (const v of this.active) if (channel == null || v.channel === (channel & 15)) v.keyDown = false
  }

  allSoundOff(channel) {
    for (const v of this.active) if (channel == null || v.channel === (channel & 15)) v.silence()
    this.active = this.active.filter(v => v.active)
    if (channel == null) { this.bursts.length = 0; this.prevBridge.fill(0); this.boardL.reset(); this.boardR.reset() }
  }

  _pedalChanged() {
    // with the pedal down, every idle string may ring in sympathy
    if (this.params.resonanceBank && this.params.resonance > 0 && damperEngage(this._sustainValue()) < 0.9) {
      for (let key = FIRST_KEY; key <= LAST_KEY; key++) {
        const v = this._voice(key)
        if (!v.active) {
          const nInj = v.nInj
          for (let k = 0; k < nInj; k++) { v.alive[k] = 1; v.x[k] = 0; v.y[k] = 0 }   // (the first set alone: an idle string's unisons add nothing audible)
          v.resonating = true
          this._activate(v)
        }
      }
    }
  }

  _stealIfNeeded() {
    let struck = 0
    for (const v of this.active) if (!v.resonating) struck++
    if (struck < this.params.maxVoices) return
    // silence the quietest damped string
    let best = null, bestE = Infinity
    for (const v of this.active) {
      if (v.resonating || v.keyDown || v.contact) continue
      let e = 0
      for (let r = 0; r < v.nRes; r++) if (v.alive[r]) e += (v.x[r] * v.x[r] + v.y[r] * v.y[r]) * v.gOut[r] * v.gOut[r]
      if (e < bestE) { bestE = e; best = v }
    }
    if (best) { best.silence(); this.active = this.active.filter(v => v.active) }
  }

  // --- rendering ---

  /** Fill L and R (Float32Array or Float64Array) with n frames, n a multiple of anything. */
  process(L, R, n) {
    let off = 0
    while (off < n) {
      const m = Math.min(BLOCK, n - off)
      this._block(m)
      for (let i = 0; i < m; i++) { L[off + i] = this.outL[i]; R[off + i] = this.outR[i] }
      off += m
    }
  }

  /** OxiSynthRaw-style: n frames as interleaved stereo. */
  render(n) {
    if (!this._interleaved || this._interleaved.length < 2 * n) this._interleaved = new Float32Array(2 * n)
    const out = this._interleaved
    let off = 0
    while (off < n) {
      const m = Math.min(BLOCK, n - off)
      this._block(m)
      for (let i = 0; i < m; i++) { out[2 * (off + i)] = this.outL[i]; out[2 * (off + i) + 1] = this.outR[i] }
      off += m
    }
    return n * 2 === out.length ? out : out.subarray(0, 2 * n)
  }

  _block(n) {
    const bL = this.bridgeL, bR = this.bridgeR, vb = this.voiceBuf, prev = this.prevBridge, raw = this.rawBridge
    for (let i = 0; i < n; i++) { bL[i] = 0; bR[i] = 0; raw[i] = 0 }
    const sustain = this._sustainValue()
    const pedalDown = damperEngage(sustain) < 0.9
    const resOn = this.params.resonance > 0
    const injGain = this.params.resonance
    let compact = false
    for (const v of this.active) {
      const d = this._damper(v)
      if (d !== v.d) { v.d = d; v.setCoefficients(d) }
      if (this.params.wander > 0) v.stepWander(this.params.wander)
      for (let i = 0; i < n; i++) vb[i] = 0
      let from = 0
      if (v.contact) from = v.processContact(vb, n)
      const undamped = v.d < 0.5
      let inj = null
      if (resOn && undamped) { inj = v.injBuf; const own = v.own; for (let i = 0; i < n; i++) inj[i] = prev[i] - own[i] }
      let any = v.processFree(vb, from, n, inj, injGain)
      if (v.contact) any = true
      if (v.resonating && !(pedalDown && this.params.resonanceBank)) { v.silence(); any = false }
      if (!any) { v.silence(); compact = true; continue }
      // the output takes the channel's volume, the dynamics expansion and the key's level;
      // the coupling (prevBridge) takes the physical force alone, so neither changes its stability
      const g = this.volume[v.channel] * this.expression[v.channel] * v.velGain * v.level
      const gl = v.gL * g, gr = v.gR * g, gm = 0.5 * (v.gL + v.gR), own = v.own, raw = this.rawBridge
      for (let i = 0; i < n; i++) { const s = vb[i]; bL[i] += gl * s; bR[i] += gr * s; own[i] = gm * s; raw[i] += gm * s }
    }
    if (compact) this.active = this.active.filter(v => v.active)
    // noise bursts
    if (this.bursts.length) {
      const rnd = this.noiseRnd
      for (const b of this.bursts) {
        const m = Math.min(n, b.left)
        if (b.hpC) {
          for (let i = 0; i < m; i++) {
            b.lp += (1 - b.lpC) * ((rnd() * 2 - 1) - b.lp)
            b.hp += (1 - b.hpC) * (b.lp - b.hp)
            const s = b.amp * (b.lp - b.hp)
            b.amp *= b.decay
            bL[i] += b.gL * s; bR[i] += b.gR * s
          }
        } else if (b.lp2 !== undefined) for (let i = 0; i < m; i++) {
          b.lp += (1 - b.lpC) * ((rnd() * 2 - 1) - b.lp)
          b.lp2 += (1 - b.lpC) * (b.lp - b.lp2)
          b.rise = 1 - (1 - b.rise) * b.riseC
          const s = b.amp * b.rise * b.lp2 * 1.6   // (the second stage's loss in level, made up)
          b.amp *= b.decay
          bL[i] += b.gL * s; bR[i] += b.gR * s
        } else for (let i = 0; i < m; i++) {
          b.lp += (1 - b.lpC) * ((rnd() * 2 - 1) - b.lp)
          const s = b.amp * b.lp
          b.amp *= b.decay
          bL[i] += b.gL * s; bR[i] += b.gR * s
        }
        b.left -= m
      }
      this.bursts = this.bursts.filter(b => b.left > 0 && b.amp > 1e-9)
    }
    for (let i = 0; i < n; i++) prev[i] = raw[i]
    this.boardL.process(bL, this.outL, n)
    this.boardR.process(bR, this.outR, n)
    const g = this.params.outGain * OUT_SCALE
    const oL = this.outL, oR = this.outR
    for (let i = 0; i < n; i++) { oL[i] = soft(oL[i] * g); oR[i] = soft(oR[i] * g) }
    this.frame += n
  }

  /** How many resonators ran in the last block (for a CPU readout). */
  stats() {
    let res = 0, struck = 0, resonating = 0
    for (const v of this.active) {
      if (v.resonating) resonating++; else struck++
      for (let r = 0; r < v.nRes; r++) if (v.alive[r]) res++
    }
    return { struck, resonating, resonators: res, bursts: this.bursts.length }
  }
}

/** Soft limiter: linear to -10 dBFS, then tanh into the last 10 dB, so a fortissimo chord never clips. */
function soft(x) {
  const a = x < 0 ? -x : x
  if (a <= 0.32) return x
  const y = 0.32 + 0.68 * Math.tanh((a - 0.32) / 0.68)
  return x < 0 ? -y : y
}

// Sympathetic coupling: metres of bridge travel per newton of bridge force, per second
// (an effective admittance: with the pedal down, the other strings answer a struck C4
// 19 dB below it in all, the loudest 24 dB down; 2e-4 is unstable)
const COUPLING = 6e-5

// Bridge force (newtons, through the soundboard's gains) to full scale: a C4 at
// velocity 80 peaks near -10 dBFS and a passage plays 2-3 dB louder than the Motif
// soundfont through OxiSynth; a ten-note ff chord with the pedal reaches the soft
// limiter and stays under full scale (test/model.test.mjs checks the level).
const OUT_SCALE = 0.021
