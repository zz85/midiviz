// Data-driven modal piano core. Plain ES module: runs in an AudioWorklet
// and under Node for offline verification.
//
// Architecture note (see README.md): the reference engine stores per-note pole
// sets and builds waveguide loops with scattering junctions at note-on.
// Until the pole→junction mapping is recovered, this core takes the honest data-driven path:
// per-partial complex resonators whose {freq, amp, two-stage decay} are fitted from dry
// headless renders of the reference engine — i.e. the same "pole data per note, interpolated"
// shape the engine uses, synthesized directly.
//
// Fidelity tags: [F] fitted from the reference renders, [C] calibrated/simplified here.

export const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const RATE = (dbPerSec, fs) => Math.pow(10, -dbPerSec / 20 / fs);   // per-sample amp multiplier

// minimal RBJ bandpass (constant peak gain) for the attack-noise bands
class BP {
  constructor(fs, fc, q) {
    const w = (2 * Math.PI * Math.min(fc, 0.45 * fs)) / fs, al = Math.sin(w) / (2 * q), cs = Math.cos(w);
    const a0 = 1 + al;
    this.b0 = al / a0; this.b2 = -al / a0; this.a1 = (-2 * cs) / a0; this.a2 = (1 - al) / a0;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
  }
  tick(x) {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}
export const THUMP_BANDS = [[150, 1.0], [550, 1.2], [1800, 1.2], [5000, 1.2], [11000, 1.2]];   // [fc, Q]

export class PianoModel {
  constructor(fs, data) {
    this.fs = fs;
    this.data = data;
    this.notes = data.notes.slice().sort((a, b) => a.midi - b.midi);
    this.voices = [];
    this.sustain = false;
    this.params = { volume: 0.5, brightness: 0, attackNoise: 1, unison: 1, useVelLaw: 'lowext', riseScale: 1,
      // treble attack [C]: fitted rise times bottom out at 0.3 ms, so a treble note's first 2 ms were
      // 2-5 dB over the next 28 (the Steinway B's are 4-12 dB under): a ping. A floor on each
      // partial's rise, 0 at C3 to `riseFloor` ms from C5 up
      riseFloor: 4,
      // the treble's wooden thud [C]: below 500 Hz the fit holds nothing after 3 ms from G5 up
      // (30-60 dB under the samples); a low noise burst, 35 ms, dB re the fundamental's attack
      thud: 1, thudDb: 0,
      // the top octave's fitted knock [C]: +16-33 dB over the samples at 4-16 kHz, +17-21 below
      // 500 Hz, against its 2-3 partials; cut from C7 up
      topKnock: 1 };
  }

  setParams(p) { Object.assign(this.params, p); }

  // piecewise-linear over the fitted notes
  interpNote(midi) {
    const ns = this.notes;
    if (midi <= ns[0].midi) return [ns[0], ns[0], 0];
    if (midi >= ns[ns.length - 1].midi) return [ns[ns.length - 1], ns[ns.length - 1], 0];
    let i = 0;
    while (ns[i + 1].midi < midi) i++;
    const t = (midi - ns[i].midi) / (ns[i + 1].midi - ns[i].midi);
    return [ns[i], ns[i + 1], t];
  }

  velThump(rec, vel) {
    if (!rec.thump) return null;
    const vs = this.data.vels;
    let j = 0;
    while (j + 1 < vs.length - 1 && vs[j + 1] < vel) j++;
    const t = Math.min(1.25, Math.max(0, (vel - vs[j]) / (vs[j + 1] - vs[j])));
    const a = rec.thump[vs[j]], b = rec.thump[vs[j + 1]];
    if (!a || !b) return a || b || null;
    return a.map((g, i) => g + (b[i] - g) * t);
  }

  // per-partial params at (note record, velocity): interp between velocity layers
  velLayer(rec, vel) {
    const vs = this.data.vels;
    let j = 0;
    while (j + 1 < vs.length - 1 && vs[j + 1] < vel) j++;
    const v0 = vs[j], v1 = vs[j + 1];
    const t = Math.min(1.25, Math.max(0, (vel - v0) / (v1 - v0)));   // slight extrapolation beyond 127 cap
    const p0 = rec.vel[v0] || [], p1 = rec.vel[v1] || [];
    const byK = new Map();
    for (const p of p0) byK.set(p.k, [p, null]);
    for (const p of p1) (byK.get(p.k) || byK.set(p.k, [null, p]).get(p.k))[1] = p;
    const out = [];
    for (const [k, [a, b]] of byK) {
      const pa = a || b, pb = b || a;
      out.push({
        k,
        fr: (pa.fr ?? 1) + ((pb.fr ?? 1) - (pa.fr ?? 1)) * t,
        a0: pa.a0 + (pb.a0 - pa.a0) * t,
        d1: pa.d1 + (pb.d1 - pa.d1) * t,
        d2: pa.d2 + (pb.d2 - pa.d2) * t,
        tb: pa.tb + (pb.tb - pa.tb) * t,
        br: pa.br ?? pb.br ?? 0,
        bd: ((pa.bd ?? 0) + (pb.bd ?? 0)) / 2,
      });
    }
    return out.sort((x, y) => x.k - y.k);
  }

  noteOnMidi(midi, vel = 96) {
    const fs = this.fs;
    const [nA, nB, t] = this.interpNote(midi);
    // pitch: equal temperament + interpolated stretch [F]
    const cents = nA.stretchCents + (nB.stretchCents - nA.stretchCents) * t;
    const f0 = midiToHz(midi) * Math.pow(2, cents / 1200);
    const B = Math.max(0, nA.B + (nB.B - nA.B) * t);
    // velocity handling [F]: within the measured layer range (32–127) the 18-note 4-layer
    // tables beat the parametric law on held-out velocities (6.4 vs 8.6 dB at v48), so they
    // stay primary. Below v32 the tables clamp (flat), so the dense law — fitted on 14-velocity
    // ladders — extrapolates relative to the v32 anchor: Δa0 = ΔG(v) + Δu(v)·B(f, note).
    // 'full' mode (useVelLaw: 'full') applies the law everywhere relative to the 96 layer.
    const mode = this.params.useVelLaw;
    const lawData = this.data.velLaw;
    const full = lawData && mode === 'full';
    const lowExt = lawData && mode !== false && !full && vel < 32;
    const law = full || lowExt ? lawData : null;
    const ampVel = full ? 96 : lowExt ? 32 : vel;
    const pA = this.velLayer(nA, ampVel), pB = this.velLayer(nB, ampVel);
    let lawG = 0, lawU = 0;
    if (law) {
      const lk = (v) => {
        const vs = law.vels;
        const vc = Math.min(Math.max(v, vs[0]), vs[vs.length - 1]);
        let j = 0;
        while (j + 1 < vs.length - 1 && vs[j + 1] < vc) j++;
        const tv = (vc - vs[j]) / (vs[j + 1] - vs[j]);
        return [law.G[j] + (law.G[j + 1] - law.G[j]) * tv, law.u[j] + (law.u[j + 1] - law.u[j]) * tv];
      };
      const [g1, u1] = lk(vel);
      const [g0, u0] = lk(full ? 98 : 32);
      lawG = g1 - g0; lawU = u1 - u0;
    }
    const lawBf = (f) => {
      if (!law) return 0;
      const at = (Bf) => {
        if (f <= Bf[0][0]) return Bf[0][1];
        if (f >= Bf[Bf.length - 1][0]) return Bf[Bf.length - 1][1];
        let b = 0;
        while (Bf[b + 1][0] < f) b++;
        const tt = Math.log(f / Bf[b][0]) / Math.log(Bf[b + 1][0] / Bf[b][0]);
        return Bf[b][1] + (Bf[b + 1][1] - Bf[b][1]) * tt;
      };
      const nb = law.notesB;
      if (midi <= nb[0].midi) return at(nb[0].Bf);
      if (midi >= nb[nb.length - 1].midi) return at(nb[nb.length - 1].Bf);
      let i = 0;
      while (nb[i + 1].midi < midi) i++;
      const tn = (midi - nb[i].midi) / (nb[i + 1].midi - nb[i].midi);
      return at(nb[i].Bf) * (1 - tn) + at(nb[i + 1].Bf) * tn;
    };
    const pAd = law ? this.velLayer(nA, vel) : pA, pBd = law ? this.velLayer(nB, vel) : pB;
    // The hammer+soundboard spectral shape lives in FREQUENCY, not partial index: interpolating
    // a0 by k across two notes smears the envelope. Sample each neighbour's piecewise-linear
    // envelopes (a0/d1/d2/tb as functions of partial frequency) at the target partial's
    // frequency, then mix by note fraction. Frequencies themselves interp by k (string identity).
    const envAt = (parts, f0n, f) => {
      if (!parts.length) return null;
      const fx = (p) => p.k * f0n * Math.sqrt(1 + (f0n === nA.f0 ? nA.B : nB.B) * p.k * p.k) * (p.fr ?? 1);
      if (f <= fx(parts[0])) return parts[0];
      const last = parts[parts.length - 1];
      if (f >= fx(last)) return f > fx(last) * 1.2 ? null : last;   // don't invent highs beyond the data
      let i = 0;
      while (fx(parts[i + 1]) < f) i++;
      const u = (f - fx(parts[i])) / (fx(parts[i + 1]) - fx(parts[i]));
      const p = parts[i], q = parts[i + 1];
      return { a0: p.a0 + (q.a0 - p.a0) * u, d1: p.d1 + (q.d1 - p.d1) * u, d2: p.d2 + (q.d2 - p.d2) * u, tb: p.tb + (q.tb - p.tb) * u,
        br: (p.br || q.br) ? (p.br || q.br) : 0, bd: ((p.bd ?? 0) + (q.bd ?? 0)) / 2 };
    };
    const byKA = new Map(pA.map((p) => [p.k, p])), byKB = new Map(pB.map((p) => [p.k, p]));
    // per-partial onset phase + rise time, measured at v96 from the nearest fitted note [F];
    // phase-0 partials with a global ramp sound like a pluck ("twang"): the real strike is a
    // hammer-contact wavelet into a dispersive string, every mode has its own phase and rise
    const attSrc = (t < 0.5 ? nA : nB).att || [];
    const attByK = new Map(attSrc.map(([k, ph, rt]) => [k, [ph, rt]]));
    const hashPh = (k) => {
      let h = (midi * 73 + k * 151) | 0;
      h = (h ^ (h >> 7)) * 2654435761;
      return (((h >>> 9) % 6283) / 1000) - Math.PI;   // deterministic per (note, k)
    };
    const ramp = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
    const riseFloorMs = (this.params.riseFloor || 0) * ramp(midi, 48, 72);
    const parts = [];
    for (let k = 1; k <= 72; k++) {
      const a = byKA.get(k), b = byKB.get(k);
      const fr = a && b ? (a.fr ?? 1) + ((b.fr ?? 1) - (a.fr ?? 1)) * t : (a?.fr ?? b?.fr ?? 1);
      const f = k * f0 * Math.sqrt(1 + B * k * k) * fr;
      if (f > fs * 0.47 || f > 19500) break;
      const eA = envAt(pA, nA.f0, f), eB = envAt(pB, nB.f0, f);
      if (!eA && !eB) continue;
      const ea = eA || eB, eb = eB || eA;
      // decay/beat fields from the velocity-interpolated layers when the law handles amps
      const dA = law ? (envAt(pAd, nA.f0, f) || ea) : ea, dB_ = law ? (envAt(pBd, nB.f0, f) || eb) : eb;
      const lawDelta = law ? lawG + lawU * lawBf(f) : 0;
      const a0 = ea.a0 + (eb.a0 - ea.a0) * t + lawDelta + this.params.brightness * Math.log2(Math.max(1, f / f0)) * 1.5;
      if (a0 < -90) continue;
      const [phM, rtM] = attByK.get(k) || [null, null];
      const ph = (phM ?? hashPh(k)) + Math.PI / 2;     // synth outputs sin; measured phase is cos-referenced
      const rtMs = Math.max(riseFloorMs, (rtM ?? Math.min(10, 1 + 0.15 * k)) * this.params.riseScale);  // fallback: rise grows with partial index
      const base = {
        amp: Math.pow(10, a0 / 20),
        g1: RATE(dA.d1 + (dB_.d1 - dA.d1) * t, fs),
        g2: RATE(dA.d2 + (dB_.d2 - dA.d2) * t, fs),
        nb: Math.floor((dA.tb + (dB_.tb - dA.tb) * t) * fs),
        ph,
        gr: Math.exp(-1 / (Math.max(0.0003, rtMs / 1000 / 1.23) * fs)),   // one-pole hits −3 dB at ≈1.23τ
      };
      // unison beating: the engine runs 1-3 coupled string loops per note; a fitted partial with
      // modulation {br Hz, bd dBpp} becomes two rotators at f ± br/2 with amplitude ratio m [F]
      const bd = (((dA.bd ?? 0) + ((dB_.bd ?? 0))) / 2) * this.params.unison;
      const br = dA.br || dB_.br || 0;
      if (bd > 1.5 && br > 0.1 && f > 20) {
        // the fitted decay line runs through the *average* of the beating envelope, so
        // normalize the pair to equal average power (else beating double-counts the dip)
        const D = Math.pow(10, Math.min(bd, 14) / 20);
        const m = (D - 1) / (D + 1);
        const norm = (1 + m) / Math.sqrt(1 + m * m);
        parts.push({ ...base, f: f - br / 2, amp: (base.amp / (1 + m)) * norm });
        parts.push({ ...base, f: f + br / 2, amp: ((base.amp * m) / (1 + m)) * norm });
      } else {
        parts.push({ ...base, f });
      }
    }
    const dRel = (nA.dRel ?? 70) + ((nB.dRel ?? 70) - (nA.dRel ?? 70)) * t;
    // attack noise ("thump"): fitted band gains, exp decay ~22 ms [F]
    const thA = this.velThump(nA, vel), thB = this.velThump(nB, vel);
    let thump = thA && thB ? thA.map((g, i) => g + (thB[i] - g) * t) : (thA || thB);
    // top octave: the fitted knock's high bands down 36 dB, its low ones 12 [C]
    const top = (this.params.topKnock || 0) * ramp(midi, 93, 96);
    if (thump && top > 0) thump = thump.map((g, i) => g - top * (i >= 3 ? 36 : i <= 1 ? 12 : 4));
    // the treble's thud, G4..A6, fading out where the fit has a knock of its own (D6 up) [C]
    const thudW = (this.params.thud || 0) * ramp(midi, 67, 79) * (1 - ramp(midi, 84, 88));
    const fundAmp = parts.length ? parts[0].amp : 0;
    const n = parts.length;
    const v = {
      midi, n, age: 0, released: false,
      gRel: dRel > 0 ? RATE(Math.max(dRel, 45), fs) : null,   // null = no damper (top octave) [F]
      re: new Float64Array(n), im: new Float64Array(n),
      cr: new Float64Array(n), ci: new Float64Array(n),
      amp: new Float64Array(n), g1: new Float64Array(n), g2: new Float64Array(n),
      nb: new Int32Array(n), rise: new Float64Array(n), gr: new Float64Array(n),
      energy: 1,
      thump: thump && this.params.attackNoise > 0
        ? { amp: thump.map((g) => this.params.attackNoise * Math.pow(10, g / 20)),
            bp: THUMP_BANDS.map(([fc, q]) => new BP(fs, fc, q)),
            g: Math.exp(-1 / (0.022 * fs)), env: 1, rise: 0, gr: Math.exp(-1 / (0.002 * fs)),
            n: Math.floor(0.12 * fs) }
        : null,
      thud: thudW > 0 && fundAmp > 0
        ? { amp: thudW * fundAmp * Math.pow(10, this.params.thudDb / 20), bp: [new BP(fs, 110, 0.8), new BP(fs, 320, 0.9)], lp: 0, lp2: 0, lpC: Math.exp(-2 * Math.PI * 600 / fs),
            g: Math.exp(-1 / (0.035 * fs)), env: 1, rise: 0, gr: Math.exp(-1 / (0.0015 * fs)), n: Math.floor(0.12 * fs) }
        : null,
    };
    for (let i = 0; i < n; i++) {
      const w = (2 * Math.PI * parts[i].f) / fs;
      v.cr[i] = Math.cos(w); v.ci[i] = Math.sin(w);
      v.re[i] = Math.cos(parts[i].ph); v.im[i] = Math.sin(parts[i].ph);   // measured onset phase [F]
      v.amp[i] = parts[i].amp;
      v.g1[i] = parts[i].g1; v.g2[i] = parts[i].g2; v.nb[i] = parts[i].nb;
      v.rise[i] = 0; v.gr[i] = parts[i].gr;           // per-partial one-pole rise [F]
    }
    // restrike: keep the old voice ringing but attenuated by 10^(−90·p/20), p = its decay
    // progress (the engine's restrike softening) — no hard cut, repeated notes blend [F form, C scale]
    for (const q of this.voices) {
      if (q.midi === midi) {
        const pgr = Math.min(1, (10 * Math.log10((q.e0 + 1e-20) / (q.energy + 1e-20))) / 90);
        const att = Math.pow(10, (-90 * Math.max(0, pgr)) / 20);
        for (let i = 0; i < q.n; i++) q.amp[i] *= att;
        q.released = true;
      }
    }
    this.voices = this.voices.filter((q) => q.midi !== midi || q.energy * 1 > 1e-10);
    let e0 = 0;
    for (let i = 0; i < n; i++) e0 += v.amp[i] * v.amp[i];
    v.e0 = e0; v.energy = e0;
    this.voices.push(v);
  }

  noteOffMidi(midi) {
    for (const v of this.voices) if (v.midi === midi) v.pendingRelease = true;
    if (!this.sustain) for (const v of this.voices) if (v.midi === midi) v.released = true;
  }

  setSustain(on) {
    this.sustain = on;
    if (!on) for (const v of this.voices) if (v.pendingRelease) v.released = true;
  }

  process(out, nFrames) {
    out.fill(0, 0, nFrames);
    const vol = this.params.volume;
    for (const v of this.voices) {
      let e = 0;
      for (let i = 0; i < v.n; i++) {
        let re = v.re[i], im = v.im[i], a = v.amp[i];
        const cr = v.cr[i], ci = v.ci[i];
        let g = v.age < v.nb[i] ? v.g1[i] : v.g2[i];
        if (v.released && v.gRel !== null && v.gRel < g) g = v.gRel;
        let rise = v.rise[i];
        const gr = v.gr[i];
        const rising = rise < 0.9999;
        for (let s = 0; s < nFrames; s++) {
          const nre = re * cr - im * ci;
          im = re * ci + im * cr;
          re = nre;
          if (rising) rise = 1 - (1 - rise) * gr;
          out[s] += a * rise * im * vol;
          a *= g;
        }
        v.re[i] = re; v.im[i] = im; v.amp[i] = a; v.rise[i] = rise;
        e += a * a;
      }
      if (v.thump && v.age < v.thump.n) {
        const th = v.thump;
        for (let s = 0; s < nFrames && v.age + s < th.n; s++) {
          th.rise = 1 - (1 - th.rise) * th.gr;        // 2 ms rise: a hammer knock is not a click
          const w = (Math.random() * 2 - 1) * th.env * th.rise;
          th.env *= th.g;
          let y = 0;
          for (let b = 0; b < th.bp.length; b++) y += th.amp[b] * th.bp[b].tick(w);
          out[s] += y * vol;
        }
      }
      if (v.thud && v.age < v.thud.n) {
        const th = v.thud;
        for (let s = 0; s < nFrames && v.age + s < th.n; s++) {
          th.rise = 1 - (1 - th.rise) * th.gr;
          const w = (Math.random() * 2 - 1) * th.env * th.rise;
          th.env *= th.g;
          // two one-pole low-passes at 600 Hz: the band-passes' skirts alone leaked to 8 kHz
          th.lp += (1 - th.lpC) * (th.bp[0].tick(w) + 0.7 * th.bp[1].tick(w) - th.lp);
          th.lp2 += (1 - th.lpC) * (th.lp - th.lp2);
          out[s] += th.amp * 2 * th.lp2 * vol;
        }
      }
      v.age += nFrames;
      v.energy = e;
    }
    this.voices = this.voices.filter((v) => v.energy > 1e-12 || v.age < this.fs * 0.3);
  }
}
