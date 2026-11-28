// Fits the soundboard to a sampled piano, as strings/test/fit_body.js fitted the
// violin bodies to the Iowa recordings:
//
//   node physical-piano/tools/fit_body.mjs ['soundfonts/Steinway_B_VCSL.sf2'] [--quick]
//
// The soundfont plays every key through OxiSynth at velocities 56, 80 and 104;
// the model plays the same notes, and its bridge force (before any soundboard,
// the sum of every string's force at the bridge, left and right) is measured the
// same way: a 250 ms window from 30 ms after the blow, past the hammer's knock.
// For each partial k of each note, found near the model's stiff-string frequency
// in both spectra, the level difference sample - bridge is the body's response
// at that frequency, plus a per-note level:
//
//   r(n, k) = g(n) + B(f_k)
//
// solved by alternating robust estimates: g per note (median over its partials),
// B by kernel regression on a 1/48-octave grid (sigma 1/24 octave; 1/12 below
// 200 Hz where only the bass fundamentals reach), trimming residuals beyond 2.5
// MAD. Partials in a notch of either spectrum (more than 12 dB below the local
// trend) or below the noise are dropped. Left and right are fitted apart from
// the soundfont's own stereo samples, so the measured board has its stereo image.
//
// Validated by 2-fold cross-validation over keys (even / odd): the held-out
// partial residual against the same residual for the modal board. Writes
// physical-piano/body-table.js: the curves, in dB on the grid, with the gain
// that puts a C4 at velocity 80 at the modal board's level.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { PianoModel, stringParams, FIRST_KEY, LAST_KEY, DEFAULTS } from '../model.js'
import { spectrum, partialFreq, peakNear, rms, dB, SR } from '../test/offline.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const SF = args.find(a => !a.startsWith('--')) || 'soundfonts/Steinway_B_VCSL.sf2'
const QUICK = args.includes('--quick')
const VELS = QUICK ? [80] : [56, 80, 104]
const KEYS = []; for (let k = FIRST_KEY; k <= LAST_KEY; k += QUICK ? 2 : 1) KEYS.push(k)
const FROM = 0.03, WIN = 0.25, SIZE = 16384, FMAX = 16000

// ── the sampled piano ──
const mod = await import(pathToFileURL(resolve(process.cwd(), 'vendor/oxisynth/oxisynth.js')))
await mod.default({ module_or_path: readFileSync(resolve(process.cwd(), 'vendor/oxisynth/oxisynth_bg.wasm')) })
const synth = new mod.OxiSynthRaw(SR)
synth.add_soundfont(new Uint8Array(readFileSync(SF)))
synth.control_change(0, 7, 100)
function sampleNote(key, vel) {
  const n = Math.round((FROM + WIN + 0.05) * SR), L = new Float32Array(n), R = new Float32Array(n)
  synth.note_on(0, key, vel)
  let f = 0
  while (f < n) { const m = Math.min(4096, n - f), b = synth.render(m); for (let i = 0; i < m; i++) { L[f + i] = b[2 * i]; R[f + i] = b[2 * i + 1] } f += m }
  synth.note_off(0, key); synth.all_sound_off(0)
  return { L, R }
}

// ── the model's bridge force ──
function bridgeNote(key, vel) {
  const m = new PianoModel(SR, { resonanceBank: false, noise: 0, warm: false, soundboard: 'modal' })
  const n = Math.round((FROM + WIN + 0.05) * SR), L = new Float32Array(n), R = new Float32Array(n), oL = new Float32Array(128), oR = new Float32Array(128)
  m.noteOn(0, key, vel)
  for (let f = 0; f < n; f += 128) { const k = Math.min(128, n - f); m.process(oL, oR, k); for (let i = 0; i < k; i++) { L[f + i] = m.bridgeL[i]; R[f + i] = m.bridgeR[i] } }
  return { L, R }
}

/** Level of each partial of a note in a spectrum: its frequency, level, how far above its
 * neighbours' median (a notch test) and above the note's strongest partial (a floor test).
 * `from` and `size` set the window: the sustained one for the body, the onset for the tilt. */
function partialLevels(x, key, from = FROM, size = SIZE) {
  const sp = stringParams(key), mag = spectrum(x, Math.round(from * SR), size)
  const out = []
  for (let k = 1; k <= 60; k++) {
    const fk = partialFreq(sp.f0, sp.B, k)
    if (fk > FMAX) break
    const p = peakNear(mag, fk, Math.min(size < 8192 ? 0.04 : 0.015, 0.3 / k), size)
    out.push({ k, f: p.freq, level: dB(p.mag), cents: 1200 * Math.log2(p.freq / fk) })
  }
  const top = Math.max(...out.map(o => o.level))
  for (const [i, o] of out.entries()) {
    const nb = []; for (let j = Math.max(0, i - 2); j <= Math.min(out.length - 1, i + 2); j++) if (j !== i) nb.push(out[j].level)
    nb.sort((a, b) => a - b)
    o.aboveTrend = o.level - nb[nb.length >> 1]
    o.belowTop = top - o.level
  }
  return out
}

// ── collect the differences ──
console.log(`fitting ${SF.split('/').pop()}: ${KEYS.length} keys x ${VELS.length} velocities`)
const t0 = performance.now()
const obs = { L: [], R: [] }   // { key, vel, note, f, k, r }
let noteId = 0
for (const key of KEYS) for (const vel of VELS) {
  const s = sampleNote(key, vel), b = bridgeNote(key, vel)
  if (rms(s.L) < 1e-5) { console.log(`  key ${key} v${vel}: the soundfont is silent, skipped`); continue }
  for (const ch of ['L', 'R']) for (const onset of [false, true]) {
    // the body from the sustained window (30-280 ms); the tilt per key from the onset
    // (5-45 ms), where the ear reads a note's brightness and where the model's upper
    // partials, decaying faster than the fundamental, stand highest against it
    const ps = onset ? partialLevels(s[ch], key, 0.005, 2048) : partialLevels(s[ch], key), pb = onset ? partialLevels(b[ch], key, 0.005, 2048) : partialLevels(b[ch], key)
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i], m = pb[i]
      // a partial counts where both spectra show it at about the same frequency, in neither
      // a notch (12 dB under its neighbours) nor the floor (50 dB under the note's strongest)
      if (!Number.isFinite(a.level) || !Number.isFinite(m.level) || a.level < -100) continue
      if (!Number.isFinite(a.cents) || !Number.isFinite(m.cents)) continue
      if (a.aboveTrend < -12 || m.aboveTrend < -12) continue
      if (a.belowTop > 50 || m.belowTop > 50) continue
      if (Math.abs(a.cents) > 40 || Math.abs(m.cents) > 40) continue
      obs[ch].push({ key, vel, note: noteId * 2 + (onset ? 1 : 0), f: a.f, k: a.k, r: a.level - m.level, onset })
    }
  }
  noteId++
}
console.log(`  ${obs.L.length} left and ${obs.R.length} right partial differences in ${((performance.now() - t0) / 1000).toFixed(1)} s`)

// ── the grid and the fit ──
const F0 = 25, GRID = []
for (let f = F0; f <= FMAX; f *= Math.pow(2, 1 / 48)) GRID.push(f)
const sigmaAt = f => (f < 200 ? 1 / 12 : 1 / 24)   // octaves
const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s.length & 1 ? s[s.length >> 1] : 0.5 * (s[s.length / 2 - 1] + s[s.length / 2]) }

/**
 * Alternating fit of r(n, k) = g(n) + s(key) log2(k) + B(f_k): g, a level per note (median);
 * s, a tilt per key over partial number (a least-squares slope on the note's partials, smoothed
 * over keys with sigma 2 semitones: the hammer's spectrum against the model's); B, the body
 * (kernel regression on the grid). Residuals beyond 2.5 MAD are trimmed.
 */
function fit(points) {
  const notes = new Map(), tilt = new Float64Array(88)
  for (const p of points) if (!notes.has(p.note)) notes.set(p.note, 0)
  let B = new Float64Array(GRID.length), weight = new Float64Array(points.length).fill(1)
  const bodyAt = f => { let lo = 0, hi = GRID.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (GRID[mid] <= f) lo = mid; else hi = mid }; const t = Math.log(f / GRID[lo]) / Math.log(GRID[hi] / GRID[lo]); return B[lo] + (B[hi] - B[lo]) * Math.max(0, Math.min(1, t)) }
  const model = p => notes.get(p.note) + tilt[p.key - FIRST_KEY] * Math.log2(p.k) + bodyAt(p.f)
  for (let it = 0; it < 10; it++) {
    // gains: median residual per note
    const per = new Map()
    for (const [i, p] of points.entries()) { if (!weight[i]) continue; (per.get(p.note) || per.set(p.note, []).get(p.note)).push(p.r - tilt[p.key - FIRST_KEY] * Math.log2(p.k) - bodyAt(p.f)) }
    for (const [n, list] of per) notes.set(n, median(list))
    // tilt: slope of (r - g - B) over log2 k per key, then smoothed over keys; from the
    // velocity-80 notes alone, since the soundfont's filter changes a note's slope with velocity
    // (the model's own velocity curve stays its own)
    const sxy = new Float64Array(88), sxx = new Float64Array(88)
    for (const [i, p] of points.entries()) {
      if (!weight[i] || p.vel !== 80 || !p.onset) continue
      const x = Math.log2(p.k), y = p.r - notes.get(p.note) - bodyAt(p.f), ki = p.key - FIRST_KEY
      sxy[ki] += x * y; sxx[ki] += x * x
    }
    for (let ki = 0; ki < 88; ki++) {
      let num = 0, den = 0
      for (let kj = 0; kj < 88; kj++) { const w = Math.exp(-0.5 * ((ki - kj) / 2) ** 2); num += w * sxy[kj]; den += w * sxx[kj] }
      tilt[ki] = den > 0 ? num / den : 0
    }
    // the body: kernel regression of r - g - tilt over the grid, in log frequency
    const num = new Float64Array(GRID.length), den = new Float64Array(GRID.length)
    for (const [i, p] of points.entries()) {
      if (!weight[i] || p.onset) continue
      const v = p.r - notes.get(p.note) - tilt[p.key - FIRST_KEY] * Math.log2(p.k), lf = Math.log2(p.f)
      for (let gi = 0; gi < GRID.length; gi++) {
        const d = (lf - Math.log2(GRID[gi])) / sigmaAt(GRID[gi])
        if (Math.abs(d) > 3) continue
        const w = Math.exp(-0.5 * d * d)
        num[gi] += w * v; den[gi] += w
      }
    }
    const nb = new Float64Array(GRID.length)
    let last = null
    for (let gi = 0; gi < GRID.length; gi++) { if (den[gi] > 0.5) { nb[gi] = num[gi] / den[gi]; last = nb[gi] } else nb[gi] = last ?? NaN }
    for (let gi = GRID.length - 1, nextV = null; gi >= 0; gi--) { if (den[gi] > 0.5) nextV = nb[gi]; else if (Number.isNaN(nb[gi])) nb[gi] = nextV ?? 0 }
    B = nb
    // trim: residuals beyond 2.5 MAD
    const res = points.map(p => p.r - model(p))
    const med = median(res), mad = median(res.map(r => Math.abs(r - med))) || 1
    for (let i = 0; i < points.length; i++) weight[i] = Math.abs(res[i] - med) <= 2.5 * 1.4826 * mad ? 1 : 0
  }
  // the overall level goes into the body, so the curve carries it; the gain per key, from the
  // velocity-80 notes, is the sample's loudness by key against the model's
  const g0 = median([...notes.values()])
  for (let gi = 0; gi < GRID.length; gi++) B[gi] += g0
  for (const [n, g] of notes) notes.set(n, g - g0)
  // the level by key, from the velocity-80 notes, smoothed over keys as the tilt (sigma 2
  // semitones): the soundfont's sample levels jump by 10 dB between neighbouring keys, which
  // is its own unevenness, not the instrument's
  const rawGain = new Float64Array(88), hasGain = new Uint8Array(88), keyGain = new Float64Array(88)
  for (const p of points) if (p.vel === 80 && !p.onset) { rawGain[p.key - FIRST_KEY] = notes.get(p.note); hasGain[p.key - FIRST_KEY] = 1 }
  for (let ki = 0; ki < 88; ki++) {
    let num = 0, den = 0
    for (let kj = 0; kj < 88; kj++) { if (!hasGain[kj]) continue; const w = Math.exp(-0.5 * ((ki - kj) / 2) ** 2); num += w * rawGain[kj]; den += w }
    keyGain[ki] = den > 0 ? num / den : 0
  }
  // with the body fixed, what the tilt leaves of each key: a curvature over log2 k (the sample's
  // partials against the model's bend as well as slope), least squares on x^2 - x, which is 0 at
  // partials 1 and 2 so the tilt and the gain keep their meaning; smoothed over keys as the tilt
  const cxy = new Float64Array(88), cxx = new Float64Array(88), curve = new Float64Array(88)
  for (const [i, p] of points.entries()) {
    if (!weight[i] || p.vel !== 80 || !p.onset) continue
    const x = Math.log2(p.k), q = x * x - x, y = p.r - model(p), ki = p.key - FIRST_KEY
    cxy[ki] += q * y; cxx[ki] += q * q
  }
  for (let ki = 0; ki < 88; ki++) {
    let num = 0, den = 0
    for (let kj = 0; kj < 88; kj++) { const w = Math.exp(-0.5 * ((ki - kj) / 2) ** 2); num += w * cxy[kj]; den += w * cxx[kj] }
    curve[ki] = den > 0 ? num / den : 0
  }
  const res = points.map((p, i) => weight[i] ? Math.abs(p.r - model(p)) : null).filter(v => v !== null)
  const res2 = points.map((p, i) => weight[i] ? Math.abs(p.r - model(p) - curve[p.key - FIRST_KEY] * (Math.log2(p.k) ** 2 - Math.log2(p.k))) : null).filter(v => v !== null)
  return { B, notes, tilt, curve, keyGain, bodyAt, model, kept: weight.reduce((a, w) => a + w, 0), residual: Math.sqrt(res.reduce((a, v) => a + v * v, 0) / res.length), residualCurved: Math.sqrt(res2.reduce((a, v) => a + v * v, 0) / res2.length) }
}

/** The modal board's response at f, from white noise, for the comparison. */
function modalResponse() {
  const m = new PianoModel(SR, { warm: false }), n = 8 * SR, inp = new Float64Array(128), out = new Float64Array(128), X = new Float32Array(n), Y = new Float32Array(n)
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5
  for (let f = 0; f < n; f += 128) { for (let i = 0; i < 128; i++) inp[i] = rnd(); m.boardL.process(inp, out, 128); for (let i = 0; i < 128; i++) { X[f + i] = inp[i]; Y[f + i] = out[i] } }
  const size = 8192, ax = new Float64Array(size / 2), ay = new Float64Array(size / 2)
  for (let f = 0; f + size <= n; f += size) { const sx = spectrum(X, f, size), sy = spectrum(Y, f, size); for (let i = 0; i < ax.length; i++) { ax[i] += sx[i] ** 2; ay[i] += sy[i] ** 2 } }
  return f => { const i = Math.max(1, Math.min(ax.length - 1, Math.round(f * size / SR))); let x = 0, y = 0; for (let j = Math.max(1, i - 3); j <= Math.min(ax.length - 1, i + 3); j++) { x += ax[j]; y += ay[j] } return 10 * Math.log10(y / x) }
}

const results = {}
for (const ch of ['L', 'R']) {
  const all = fit(obs[ch])
  // cross-validation: fit on even keys, test on odd, and the reverse
  let cvFit = 0, cvModal = 0, cvN = 0
  const modal = modalResponse()
  for (const parity of [0, 1]) {
    const train = obs[ch].filter(p => p.key % 2 === parity), test = obs[ch].filter(p => p.key % 2 !== parity && !p.onset)
    const f = fit(train)
    // per held-out note, a gain is free in both cases (the median residual), as in the fit
    const byNote = new Map()
    for (const p of test) (byNote.get(p.note) || byNote.set(p.note, []).get(p.note)).push(p)
    for (const [, ps] of byNote) {
      const rf = ps.map(p => p.r - f.bodyAt(p.f) - f.tilt[p.key - FIRST_KEY] * Math.log2(p.k)), rm = ps.map(p => p.r - modal(p.f))
      const gf = median(rf), gm = median(rm)
      for (let i = 0; i < ps.length; i++) { cvFit += (rf[i] - gf) ** 2; cvModal += (rm[i] - gm) ** 2; cvN++ }
    }
  }
  results[ch] = { ...all, cvFit: Math.sqrt(cvFit / cvN), cvModal: Math.sqrt(cvModal / cvN) }
  console.log(`  ${ch}: ${all.kept} of ${obs[ch].length} partials kept, residual ${all.residual.toFixed(2)} dB (${all.residualCurved.toFixed(2)} with the curvature); held-out residual per partial: fitted ${results[ch].cvFit.toFixed(2)} dB, modal board ${results[ch].cvModal.toFixed(2)} dB`)
}

// ── report the curve ──
const show = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 12000]
console.log('  Hz     ' + show.map(f => String(f).padStart(7)).join(''))
for (const ch of ['L', 'R']) console.log(`  body ${ch} ` + show.map(f => results[ch].bodyAt(f).toFixed(1).padStart(7)).join('') + ' dB (sample over bridge force)')
const keysShow = [21, 33, 45, 57, 69, 81, 93, 105]
console.log('  key    ' + keysShow.map(k => String(k).padStart(7)).join(''))
console.log('  tilt L ' + keysShow.map(k => results.L.tilt[k - FIRST_KEY].toFixed(1).padStart(7)).join('') + ' dB per octave of partial number (sample over model)')
console.log('  curve L' + keysShow.map(k => results.L.curve[k - FIRST_KEY].toFixed(1).padStart(7)).join('') + ' dB per (octave of partial number)^2')
console.log('  gain L ' + keysShow.map(k => results.L.keyGain[k - FIRST_KEY].toFixed(1).padStart(7)).join('') + ' dB at velocity 80')

// ── the gain that puts C4 at velocity 80 at the modal board's level ──
import { minimumPhaseFir, PartitionedConvolver } from '../fir.js'
function levelWith(board, body = null, key = 60) {
  const m = new PianoModel(SR, { warm: false, soundboard: board, body }), n = Math.round(0.5 * SR), L = new Float32Array(n), R = new Float32Array(n), oL = new Float32Array(128), oR = new Float32Array(128)
  m.noteOn(0, key, 80)
  for (let f = 0; f < n; f += 128) { const k = Math.min(128, n - f); m.process(oL, oR, k); L.set(oL.subarray(0, k), f); R.set(oR.subarray(0, k), f) }
  const mono = new Float32Array(n); for (let i = 0; i < n; i++) mono[i] = 0.5 * (L[i] + R[i])
  return dB(rms(mono, 0, Math.round(0.15 * SR)))
}
const table = {
  source: SF.split('/').pop(), keys: KEYS.length, velocities: VELS, partials: { L: obs.L.length, R: obs.R.length },
  heldOut: { fitted: { L: +results.L.cvFit.toFixed(2), R: +results.R.cvFit.toFixed(2) }, modal: { L: +results.L.cvModal.toFixed(2), R: +results.R.cvModal.toFixed(2) } },
  freqs: GRID.map(f => +f.toFixed(2)), left: Array.from(results.L.B, v => +v.toFixed(2)), right: Array.from(results.R.B, v => +v.toFixed(2)), gainDb: 0,
  // per key, A0..C8, the mean of left and right: the tilt over partial number and the level at velocity 80
  keyTilt: Array.from(results.L.tilt, (v, i) => +((v + results.R.tilt[i]) / 2).toFixed(2)),
  keyGain: Array.from(results.L.keyGain, (v, i) => +((v + results.R.keyGain[i]) / 2).toFixed(2)),
  keyCurve: Array.from(results.L.curve, (v, i) => +((v + results.R.curve[i]) / 2).toFixed(3)),
  keyFundamental: new Array(88).fill(0),   // per key, dB on the fundamental alone, from the loop below
}
const out = resolve(here, '..', 'body-table.js')
const write = () => writeFileSync(out, `// The soundboard measured from ${table.source} by tools/fit_body.mjs: the level of each\n// partial of every key over the model's bridge force, left and right, in dB on a 1/48-octave\n// grid; \`gainDb\` puts a C4 at velocity 80 at the sample's level; \`keyTilt\` and \`keyGain\`, per key,
// the sample's spectral tilt over partial number (dB an octave), its curvature (\`keyCurve\`, dB per\n// squared octave, on x^2 - x) and level (dB) against the model's; \`keyFundamental\`, dB on the fundamental alone. Held-out residual per\n// partial: fitted ${table.heldOut.fitted.L} / ${table.heldOut.fitted.R} dB (L / R), modal board ${table.heldOut.modal.L} / ${table.heldOut.modal.R} dB.\nexport const BODY = ${JSON.stringify(table)}\n`)
write()
// Close the level loop: the fit's level per key is read off the bridge force, and the body curve,
// the tilt and the FIR move it, so render each key at velocity 80 through the finished chain,
// compare its first 250 ms with the sample's, and correct keyGain by the difference (smoothed over
// keys as before), twice; then the overall gain below.
function outputLevel(key, body) {
  const m = new PianoModel(SR, { warm: false, body, resonanceBank: false }), n = Math.round(0.3 * SR), oL = new Float32Array(128), oR = new Float32Array(128), mono = new Float32Array(n)
  m.noteOn(0, key, 80)
  for (let f = 0; f < n; f += 128) { const k = Math.min(128, n - f); m.process(oL, oR, k); for (let i = 0; i < k; i++) mono[f + i] = 0.5 * (oL[i] + oR[i]) }
  return dB(rms(mono, Math.round(FROM * SR), Math.round((FROM + WIN) * SR)))
}
// Close the tilt loop the same way: render each key at velocity 80 through the finished chain,
// compare its onset partials (5-45 ms) with the sample's, fit the residual over log2 k as a
// slope and a curvature per key (smoothed over keys), and fold them into keyTilt and keyCurve,
// twice. The regression above reads the bridge force; the FIR, the ring-up and the per-key
// terms move the output, and the ear reads the output.
function outputOnset(key, body) {
  const m = new PianoModel(SR, { warm: false, body, resonanceBank: false, noise: 0 }), n = Math.round(0.1 * SR), oL = new Float32Array(128), oR = new Float32Array(128), mono = new Float32Array(n)
  m.noteOn(0, key, 80)
  for (let f = 0; f < n; f += 128) { const k = Math.min(128, n - f); m.process(oL, oR, k); for (let i = 0; i < k; i++) mono[f + i] = 0.5 * (oL[i] + oR[i]) }
  return partialLevels(mono, key, 0.005, 2048)
}
const sampleOnset = []
for (let key = FIRST_KEY; key <= LAST_KEY; key++) { const s = sampleNote(key, 80), mono = new Float32Array(s.L.length); for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (s.L[i] + s.R[i]); sampleOnset.push(partialLevels(mono, key, 0.005, 2048)) }
for (let pass = 0; pass < 3; pass++) {
  // Per key: the fundamental's excess over partials 2-4 (the sample's fundamental at C3-C5
  // stands 7-12 dB over its partials, the model's 4 dB under: the bridge drives the board
  // hardest at the string's first mode, which no smooth curve over frequency can give, since
  // C4's fundamental and C3's second partial share a frequency), and the slope over the rest.
  const sxy = new Float64Array(88), sxx = new Float64Array(88), fundRaw = new Float64Array(88), fundHas = new Uint8Array(88)
  let before = 0, cnt = 0
  for (let key = FIRST_KEY; key <= LAST_KEY; key++) {
    const so = sampleOnset[key - FIRST_KEY], mo = outputOnset(key, table), ki = key - FIRST_KEY
    const pts = []
    for (let i = 0; i < Math.min(so.length, mo.length, 10); i++) { const a = so[i], b = mo[i]; if (!Number.isFinite(a.level) || !Number.isFinite(b.level) || a.belowTop > 45 || b.belowTop > 45) continue; pts.push([a.k, a.level - b.level]) }
    if (pts.length < 3) continue
    const upper = pts.filter(([k]) => k >= 2 && k <= 4), p1 = pts.find(([k]) => k === 1)
    if (p1 && upper.length) { fundRaw[ki] = p1[1] - upper.reduce((a, [, y]) => a + y, 0) / upper.length; fundHas[ki] = 1 }
    const rest = pts.filter(([k]) => k >= 2)
    const g = rest.reduce((acc, [, y]) => acc + y, 0) / Math.max(1, rest.length)
    for (const [k, y0] of rest) { const x = Math.log2(k), y = y0 - g; sxy[ki] += x * y; sxx[ki] += x * x; before += y * y; cnt++ }
  }
  const tiltFix = new Float64Array(88), fundFix = new Float64Array(88)
  for (let ki = 0; ki < 88; ki++) {
    let num = 0, den = 0, fn = 0, fd = 0
    for (let kj = 0; kj < 88; kj++) { const w = Math.exp(-0.5 * ((ki - kj) / 2) ** 2); num += w * sxy[kj]; den += w * sxx[kj]; if (fundHas[kj]) { fn += w * fundRaw[kj]; fd += w } }
    tiltFix[ki] = den > 0 ? num / den : 0; table.keyTilt[ki] = +(table.keyTilt[ki] + tiltFix[ki]).toFixed(2)
    fundFix[ki] = fd > 0 ? fn / fd : 0; table.keyFundamental[ki] = +Math.max(-6, Math.min(16, table.keyFundamental[ki] + fundFix[ki])).toFixed(2)   // (the model's bound)
  }
  console.log(`  tilt loop pass ${pass + 1}: onset partials 2+ model vs sample, rms ${Math.sqrt(before / cnt).toFixed(1)} dB before; fundamental boost ${[21, 36, 48, 60, 72, 84, 96].map(k => k + ':' + table.keyFundamental[k - FIRST_KEY].toFixed(1)).join(' ')}`)
}

const sampleLevel = []
for (let key = FIRST_KEY; key <= LAST_KEY; key++) { const s = sampleNote(key, 80), mono = new Float32Array(s.L.length); for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (s.L[i] + s.R[i]); sampleLevel.push(dB(rms(mono, Math.round(FROM * SR), Math.round((FROM + WIN) * SR)))) }
for (let pass = 0; pass < 2; pass++) {
  const diff = []
  for (let key = FIRST_KEY; key <= LAST_KEY; key++) diff.push(sampleLevel[key - FIRST_KEY] - outputLevel(key, table))
  const mean = diff.reduce((a, v) => a + v, 0) / diff.length
  for (let ki = 0; ki < 88; ki++) {
    let num = 0, den = 0
    for (let kj = 0; kj < 88; kj++) { const w = Math.exp(-0.5 * ((ki - kj) / 2) ** 2); num += w * (diff[kj] - mean); den += w }
    table.keyGain[ki] = +(table.keyGain[ki] + num / den).toFixed(2)
  }
  const sd = Math.sqrt(diff.reduce((a, v) => a + (v - mean) ** 2, 0) / diff.length)
  console.log(`  level loop pass ${pass + 1}: model vs sample by key, sd ${sd.toFixed(1)} dB before the correction`)
}
// the gain: a C4 at velocity 80 at the modal board's level, so the two boards play at one loudness
// in the middle while the measured one keeps the sample's level by key
// the gain: C4 at velocity 80 at a fixed level, whatever the reference recording's own
const modalLevel = levelWith('modal'), measuredLevel = levelWith('measured', table)
const TARGET_C4 = -22   // dB rms over the first 150 ms: a passage plays 2-3 dB over the Motif, a C4 peaks near -10 dBFS
table.gainDb = +(TARGET_C4 - measuredLevel).toFixed(2)
write()
console.log(`  C4 at 80: sample ${sampleLevel[60 - FIRST_KEY].toFixed(1)} dB, modal board ${modalLevel.toFixed(1)}, measured ${measuredLevel.toFixed(1)} dB before the gain; gainDb ${table.gainDb}`)
console.log(`wrote ${out} in ${((performance.now() - t0) / 1000).toFixed(1)} s`)
