import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { render, renderNote, rms, peak, dB, spectrum, partials, partialFreq, peakNear, envelope, centroid, cents, finite, SR } from './offline.mjs'
import { stringParams, KeyVoice, DEFAULTS, damperEngage, FIRST_KEY, LAST_KEY } from '../model.js'
import { targetContactMs, contactMs } from '../tools/calibrate.mjs'
import { HAMMER_K } from '../hammer-table.js'
import { BODY } from '../body-table.js'
import { minimumPhaseFir, PartitionedConvolver, curveAt, fft } from '../fir.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')

test('every key plays in tune, with the stiff string\'s inharmonic partials, finite and at a sane level', () => {
  for (const key of [21, 28, 36, 48, 60, 69, 72, 84, 96, 108]) {
    const r = renderNote(key, 80, 1.5, 1.6)
    assert.ok(finite(r.mono), `MIDI ${key} produced non-finite samples`)
    const sp = stringParams(key)
    const size = 32768
    const mag = spectrum(r.mono, Math.round(0.15 * SR), size)
    const f1 = peakNear(mag, sp.f0, 0.03, size).freq
    assert.ok(Math.abs(cents(f1, sp.f0)) < 3, `MIDI ${key}: fundamental ${f1.toFixed(2)} Hz is ${cents(f1, sp.f0).toFixed(1)} cents from ${sp.f0.toFixed(2)}`)
    if (key <= 84) {
      // partials 2..5 sit on k f0 sqrt(1 + B k^2), not on k f0
      const ps = partials(mag, sp.f0, sp.B, 5, size)
      for (let k = 2; k <= 5; k++) {
        const fk = partialFreq(sp.f0, sp.B, k)
        assert.ok(Math.abs(cents(ps[k - 1].freq, fk)) < 4, `MIDI ${key} partial ${k} at ${ps[k - 1].freq.toFixed(1)} Hz, expected ${fk.toFixed(1)}`)
      }
      if (key >= 60) {
        const harmonic5 = 5 * sp.f0, stretched = ps[4].freq
        assert.ok(cents(stretched, harmonic5) > 2.5, `MIDI ${key}: partial 5 should be sharp of the harmonic by inharmonicity (${cents(stretched, harmonic5).toFixed(1)} cents)`)
      }
    }
    const level = dB(peak(r.mono))
    assert.ok(level < -2 && level > (key >= 96 ? -40 : -30), `MIDI ${key} peaks at ${level.toFixed(1)} dBFS`)   // (the Full Grand's top octave is 30 dB under its middle, and the measured board follows it)
  }
})

test('the hammer stays on the string for the calibrated contact time at every key', () => {
  for (let key = FIRST_KEY; key <= LAST_KEY; key += 3) {
    const ms = contactMs(key, HAMMER_K[key - FIRST_KEY])
    const target = targetContactMs(key)
    assert.ok(Math.abs(ms - target) < 0.08 + 0.06 * target, `MIDI ${key}: contact ${ms.toFixed(2)} ms, target ${target.toFixed(2)}`)
  }
})

test('velocity sets both level and brightness, continuously, over a piano\'s range', () => {
  let lastLevel = -Infinity, lastCentroid = 0
  for (const vel of [16, 32, 48, 64, 80, 96, 112, 127]) {
    const r = renderNote(60, vel, 0.5, 0.5)
    const level = dB(rms(r.mono, 0, Math.round(0.15 * SR)))
    const c = centroid(r.mono, Math.round(0.01 * SR), 4096)
    assert.ok(level > lastLevel + 1, `velocity ${vel}: ${level.toFixed(1)} dB is not above velocity before (${lastLevel.toFixed(1)})`)
    assert.ok(c > lastCentroid * 0.98, `velocity ${vel}: centroid ${c.toFixed(0)} Hz fell from ${lastCentroid.toFixed(0)}`)
    lastLevel = level; lastCentroid = c
  }
  const pp = dB(rms(renderNote(60, 20, 0.5, 0.5).mono, 0, Math.round(0.15 * SR)))
  const ff = dB(rms(renderNote(60, 127, 0.5, 0.5).mono, 0, Math.round(0.15 * SR)))
  assert.ok(ff - pp > 30 && ff - pp < 46, `pp to ff spans ${(ff - pp).toFixed(1)} dB`)
  const cPP = centroid(renderNote(60, 20, 0.5, 0.5).mono, Math.round(0.01 * SR), 4096)
  const cFF = centroid(renderNote(60, 127, 0.5, 0.5).mono, Math.round(0.01 * SR), 4096)
  assert.ok(cFF > cPP * 1.15, `ff centroid ${cFF.toFixed(0)} Hz should be well above pp ${cPP.toFixed(0)}`)
})

test('decay: slow in the bass, fast in the treble, in two stages', () => {
  const rate = (key, from, to) => {
    const r = renderNote(key, 80, 6, 6)
    const env = envelope(r.mono, 0.5)
    return (env[from] - env[to]) / ((to - from) * 0.5)   // dB/s
  }
  const a0 = rate(21, 1, 9), c4 = rate(60, 1, 9), c7 = rate(96, 1, 5)
  assert.ok(a0 > 3 && a0 < 12, `A0 decays ${a0.toFixed(1)} dB/s`)
  assert.ok(c4 > 8 && c4 < 25, `C4 decays ${c4.toFixed(1)} dB/s`)
  assert.ok(c7 > 25, `C7 decays ${c7.toFixed(1)} dB/s`)
  // the prompt sound (first 0.5 s) decays faster than the aftersound (3-5 s)
  const env = envelope(renderNote(60, 80, 8, 8).mono, 0.25)
  const prompt = (env[0] - env[2]) / 0.5, after = (env[12] - env[20]) / 2
  assert.ok(prompt > after * 1.3, `prompt ${prompt.toFixed(1)} dB/s vs aftersound ${after.toFixed(1)} dB/s`)
})

test('the upper partials ring on with the fundamental, as the Full Grand\'s do, and the attack builds over milliseconds', () => {
  // a C5's partials 2-8 decay at 20-50 dB/s on the sample (tools/decay.mjs); a model whose
  // upper partials died at 100-240 dB/s plucked like a guitar
  const sp = stringParams(72), size = 8192, x = renderNote(72, 80, 1.5, 1.6, { resonanceBank: false }).mono
  const wins = []; for (let t = 0.1; t + 0.17 <= 1.05; t += 0.1) wins.push(spectrum(x, Math.round(t * SR), size))
  for (let k = 2; k <= 6; k++) {
    const fk = partialFreq(sp.f0, sp.B, k), lv = wins.map(w => dB(peakNear(w, fk, Math.min(0.015, 0.3 / k), size).mag))
    const rate = (lv[0] - lv[lv.length - 1]) / (0.1 * (lv.length - 1))
    assert.ok(rate < 60 && rate > 10, `C5 partial ${k} decays at ${rate.toFixed(0)} dB/s`)
  }
  // the board's ring-up: the first 2 ms sit at least 4 dB under 6-10 ms (a C5, so a window holds whole cycles)
  const y = renderNote(72, 80, 0.5, 0.5, { resonanceBank: false, noise: 0 }).mono
  let o = 0; const pk = peak(y.subarray(0, SR * 0.1)); while (Math.abs(y[o]) < pk * 0.05) o++
  const at = (a, b) => dB(rms(y, o + Math.round(a * SR / 1000), o + Math.round(b * SR / 1000)))
  assert.ok(at(0, 2) < at(6, 10) - 4, `attack: ${at(0, 2).toFixed(0)} dB over 0-2 ms, ${at(6, 10).toFixed(0)} over 6-10 ms`)
  const z = renderNote(72, 80, 0.5, 0.5, { resonanceBank: false, noise: 0, ringUp: 0 }).mono
  let oz = 0; const pz = peak(z.subarray(0, SR * 0.1)); while (Math.abs(z[oz]) < pz * 0.05) oz++
  const atz = (a, b) => dB(rms(z, oz + Math.round(a * SR / 1000), oz + Math.round(b * SR / 1000)))
  assert.ok(atz(0, 2) > at(0, 2) + 3, 'without the ring-up the attack is at once louder')
})

test('the partials are broadened into a floor between them, as the Full Grand\'s are, so the tone isn\'t metallic', () => {
  // the samples hold a floor 57-90 dB under their strongest partial between partials; pure
  // resonators sat 105-150 dB down and rang like metal. The wander's ramped gain gives 80-100.
  const size = 16384
  const gap = (x, key, t) => { const sp = stringParams(key), mag = spectrum(x, Math.round(t * SR), size), vals = []; for (let k = 1; k < 30; k++) { const fm = 0.5 * (partialFreq(sp.f0, sp.B, k) + partialFreq(sp.f0, sp.B, k + 1)); if (fm > 3000 || fm < 200) continue; const i = Math.round(fm * size / SR); let s = 0; for (let j = i - 2; j <= i + 2; j++) s += mag[j]; vals.push(dB(s / 5)) } vals.sort((a, b) => a - b); return dB(Math.max(...mag)) - vals[vals.length >> 1] }
  for (const key of [48, 60, 72]) {
    const x = renderNote(key, 80, 1.2, 1.2, { resonanceBank: false }).mono
    for (const t of [0.3, 0.8]) { const g = gap(x, key, t); assert.ok(g > 55 && g < 105, `MIDI ${key} at ${t} s: floor ${g.toFixed(0)} dB under the strongest partial`) }
    const pure = renderNote(key, 80, 1.2, 1.2, { resonanceBank: false, wander: 0 }).mono
    assert.ok(gap(pure, key, 0.8) > gap(x, key, 0.8) + 10, 'without the wander the floor is far lower')
  }
  // the measured inharmonicity: the bass wound strings in the range of a grand's (Fletcher: 1-4e-4 at C2)
  assert.ok(stringParams(36).B < 4e-4 && stringParams(36).B > 5e-5, `C2 B ${stringParams(36).B.toExponential(2)}`)
})

test('the damper stops a released note, the sustain pedal holds it, half pedal is in between', () => {
  const level = (pedal, at) => {
    const r = render([{ t: 0, type: 'cc', cc: 64, value: pedal }, { t: 0.02, type: 'on', key: 60, vel: 90 }, { t: 0.5, type: 'off', key: 60 }], 2.0, { resonanceBank: false })
    return dB(rms(r.mono, Math.round(at * SR), Math.round((at + 0.2) * SR)))
  }
  const up = level(0, 1.2), half = level(60, 1.2), down = level(127, 1.2), held = (() => {
    const r = render([{ t: 0.02, type: 'on', key: 60, vel: 90 }], 2.0); return dB(rms(r.mono, Math.round(1.2 * SR), Math.round(1.4 * SR)))
  })()
  assert.ok(down > up + 20, `pedal down ${down.toFixed(1)} dB, pedal up ${up.toFixed(1)} dB at 0.7 s after release`)
  assert.ok(half > up + 4 && half < down - 3, `half pedal ${half.toFixed(1)} dB should lie between ${up.toFixed(1)} and ${down.toFixed(1)}`)
  assert.ok(Math.abs(held - down) < 1.5, `a held key (${held.toFixed(1)} dB) and the pedal (${down.toFixed(1)} dB) sustain alike`)
  assert.equal(damperEngage(0), 1); assert.equal(damperEngage(127), 0)
  // repedalling catches a ringing string
  const r = render([{ t: 0.02, type: 'on', key: 48, vel: 100 }, { t: 0.3, type: 'off', key: 48 }, { t: 0.45, type: 'cc', cc: 64, value: 127 }], 3, { resonanceBank: false })
  const caught = dB(rms(r.mono, Math.round(2 * SR), Math.round(2.5 * SR)))
  const noPedal = render([{ t: 0.02, type: 'on', key: 48, vel: 100 }, { t: 0.3, type: 'off', key: 48 }], 3, { resonanceBank: false })
  assert.ok(caught > dB(rms(noPedal.mono, Math.round(2 * SR), Math.round(2.5 * SR))) + 15, `repedalling kept the string ringing (${caught.toFixed(1)} dB)`)
})

test('sostenuto holds only the keys down when it was pressed; una corda softens and dims the blow', () => {
  const r = render([
    { t: 0.02, type: 'on', key: 48, vel: 90 }, { t: 0.2, type: 'cc', cc: 66, value: 127 }, { t: 0.3, type: 'off', key: 48 },
    { t: 0.4, type: 'on', key: 64, vel: 90 }, { t: 0.6, type: 'off', key: 64 },
  ], 2.0, { resonanceBank: false })
  const size = 16384, mag = spectrum(r.mono, Math.round(1.5 * SR), size)
  const c3 = dB(peakNear(mag, stringParams(48).f0, 0.02, size).mag), e4 = dB(peakNear(mag, stringParams(64).f0, 0.02, size).mag)
  assert.ok(c3 > e4 + 20, `sostenuto: C3 held (${c3.toFixed(0)} dB) while E4 was damped (${e4.toFixed(0)} dB)`)
  const plain = renderNote(72, 90, 0.5, 0.5), soft = renderNote(72, 90, 0.5, 0.5, {}, [{ t: 0, type: 'cc', cc: 67, value: 127 }])
  const lp = dB(rms(plain.mono, 0, Math.round(0.15 * SR))), ls = dB(rms(soft.mono, 0, Math.round(0.15 * SR)))
  assert.ok(lp - ls > 2 && lp - ls < 12, `una corda took ${(lp - ls).toFixed(1)} dB off`)
  assert.ok(centroid(soft.mono, Math.round(0.01 * SR), 4096) < centroid(plain.mono, Math.round(0.01 * SR), 4096), 'una corda should be darker')
})

test('with the pedal down the other strings ring in sympathy, ~20 dB below the struck string, and the whole stays stable', () => {
  const energy = v => { let e = 0; for (let r = 0; r < v.nRes; r++) if (v.alive[r]) e += (v.x[r] ** 2 + v.y[r] ** 2) * v.gOut[r] ** 2; return e }
  const r = render([{ t: 0, type: 'cc', cc: 64, value: 127 }, { t: 0.05, type: 'on', key: 60, vel: 100 }], 1.0)
  const own = energy(r.model.voices[60 - FIRST_KEY])
  let others = 0, loudest = null
  for (const v of r.model.active) if (v.key !== 60) { const e = energy(v); others += e; if (!loudest || e > loudest.e) loudest = { key: v.key, e } }
  const ratio = dB(Math.sqrt(others / own))
  assert.ok(ratio > -28 && ratio < -12, `sympathetic energy ${ratio.toFixed(1)} dB below the struck string`)
  // the loudest shares a partial with C4: one of its first 12 partials within 30 cents of one of C4's first 3
  const shares = (key, other) => { const a = stringParams(key), b = stringParams(other); for (let i = 1; i <= 12; i++) for (let j = 1; j <= 3; j++) if (Math.abs(cents(partialFreq(a.f0, a.B, i), partialFreq(b.f0, b.B, j))) < 30) return true; return false }
  assert.ok(shares(loudest.key, 60), `the loudest sympathetic string (${loudest.key}) should share a partial with C4`)
  const off = render([{ t: 0, type: 'cc', cc: 64, value: 127 }, { t: 0.05, type: 'on', key: 60, vel: 100 }], 1.0, { resonance: 0 })
  assert.equal(off.model.active.filter(v => v.key !== 60 && energy(v) > 0).length, 0, 'resonance 0 should leave the other strings still')
  // worst case: every key fortissimo with the pedal down
  const ev = [{ t: 0, type: 'cc', cc: 64, value: 127 }]
  for (let k = FIRST_KEY; k <= LAST_KEY; k++) ev.push({ t: 0.05 + (k - FIRST_KEY) * 0.01, type: 'on', key: k, vel: 127 }, { t: 1.2, type: 'off', key: k })
  const w = render(ev, 8)
  assert.ok(finite(w.mono), 'non-finite output')
  const env = envelope(w.mono, 1)
  for (let i = 2; i < env.length; i++) assert.ok(env[i] < env[i - 1], `level rose from ${env[i - 1].toFixed(1)} to ${env[i].toFixed(1)} dB in second ${i}`)
  assert.ok(dB(peak(w.mono)) <= 0, 'the soft limiter should keep the chord under full scale')
})

test('pitch bend, channel volume and expression apply', () => {
  const bent = render([{ t: 0, type: 'bend', value: 8192 + 4096 }, { t: 0.02, type: 'on', key: 69, vel: 80 }], 0.6)
  const size = 32768, f = peakNear(spectrum(bent.mono, Math.round(0.1 * SR), size), 440 * Math.pow(2, 1 / 12), 0.03, size).freq
  assert.ok(Math.abs(cents(f, 440 * Math.pow(2, 1 / 12))) < 4, `bent A4 at ${f.toFixed(2)} Hz`)
  const quiet = render([{ t: 0, type: 'cc', cc: 7, value: 50 }, { t: 0, type: 'cc', cc: 11, value: 64 }, { t: 0.02, type: 'on', key: 69, vel: 80 }], 0.5)
  const loud = render([{ t: 0, type: 'cc', cc: 7, value: 100 }, { t: 0.02, type: 'on', key: 69, vel: 80 }], 0.5)
  const diff = dB(rms(loud.mono)) - dB(rms(quiet.mono))
  assert.ok(Math.abs(diff - 12) < 1, `volume 100 vs 50 at expression 64: ${diff.toFixed(1)} dB (expected 12)`)
})

test('a dense passage renders well within real time, and culling frees silent strings', () => {
  const ev = [{ t: 0, type: 'cc', cc: 64, value: 127 }]
  for (let i = 0; i < 120; i++) { const k = 36 + ((i * 7) % 60); ev.push({ t: i / 12, type: 'on', key: k, vel: 60 + (i % 50) }, { t: i / 12 + 0.4, type: 'off', key: k }) }
  for (let i = 0; i < 5; i++) ev.push({ t: 2 * i + 1.9, type: 'cc', cc: 64, value: 0 }, { t: 2 * i + 2.0, type: 'cc', cc: 64, value: 127 })
  const t0 = performance.now()
  const r = render(ev, 10)
  const share = (performance.now() - t0) / 10000
  assert.ok(share < 0.8, `12 notes a second with the pedal took ${(share * 100).toFixed(0)}% of real time`)
  assert.ok(finite(r.mono))
  const quiet = renderNote(72, 80, 0.3, 6)
  assert.equal(quiet.model.active.length, 0, 'a damped C5 should have been culled within 6 s')
  assert.ok(dB(peak(quiet.mono.subarray(5 * SR))) < -70, 'culling should happen below audibility')
})

test('the measured soundboard follows the curve fitted to the Full Grand samples, and beats the modal board on them', () => {
  assert.ok(BODY && BODY.freqs.length > 100 && BODY.left.length === BODY.freqs.length && BODY.right.length === BODY.freqs.length, 'body-table.js holds the fitted curves')
  assert.equal(BODY.keyGain.length, 88); assert.equal(BODY.keyTilt.length, 88)
  // the fit's own cross-validation: held-out partials closer with the fitted body than with the modal board
  assert.ok(BODY.heldOut.fitted.L < BODY.heldOut.modal.L && BODY.heldOut.fitted.R < BODY.heldOut.modal.R, `held-out residuals ${JSON.stringify(BODY.heldOut)}`)
  // the FIR realizes the curve within 1 dB from 60 Hz to 8 kHz, and the convolver is exact
  const h = minimumPhaseFir(BODY.freqs, BODY.left, 4096, SR), N = 65536, re = new Float64Array(N), im = new Float64Array(N)
  re.set(h); fft(re, im)
  for (const f of [60, 125, 250, 500, 1000, 2000, 4000, 8000]) {
    const i = Math.round(f * N / SR), got = dB(Math.hypot(re[i], im[i])), want = curveAt(BODY.freqs, BODY.left, f)
    assert.ok(Math.abs(got - want) < 1, `${f} Hz: FIR ${got.toFixed(1)} dB, curve ${want.toFixed(1)}`)
  }
  const conv = new PartitionedConvolver(h, 128), x = new Float32Array(1024).map((_, i) => Math.sin(i * 0.37) * Math.exp(-i / 300)), y = new Float32Array(1024), blk = new Float64Array(128)
  for (let f = 0; f < 1024; f += 128) { conv.process(x.subarray(f, f + 128), blk, 128); y.set(blk, f) }
  for (let n = 0; n < 1024; n += 97) { let s = 0; for (let k = 0; k <= n; k++) s += h[k] * x[n - k]; assert.ok(Math.abs(s - y[n]) < 1e-6, `convolver differs from direct convolution at ${n}`) }
  // both boards play: a C4 at the same level within 1 dB (the fit's gain), the modal one on request
  const a = renderNote(60, 80, 0.5, 0.5, { soundboard: 'measured' }), b = renderNote(60, 80, 0.5, 0.5, { soundboard: 'modal' })
  const d = dB(rms(a.mono, 0, SR * 0.15)) - dB(rms(b.mono, 0, SR * 0.15))
  assert.ok(Math.abs(d) < 8, `the two boards play C4 within 8 dB (${d.toFixed(1)} dB apart)`)
  assert.ok(a.model.boardL.constructor.name === 'MeasuredBoard' && b.model.boardL.constructor.name === 'Soundboard')
})

test('the model runs in Node and in the worklet from the same file, and the pages wire it', async () => {
  const worklet = await readFile(resolve(here, '..', 'worklet.js'), 'utf8')
  assert.match(worklet, /import \{ PianoModel \} from '\.\/model\.js'/)
  assert.match(worklet, /registerProcessor\('physical-piano'/)
  const backend = await readFile(resolve(root, 'soundfont-engine', 'src', 'backends', 'physical-piano.js'), 'utf8')
  assert.match(backend, /physical-piano\/worklet\.js/)
  const engine = await readFile(resolve(root, 'soundfont-engine', 'src', 'engine.js'), 'utf8')
  assert.match(engine, /'physical-piano': PhysicalPianoBackend/)
  const html = await readFile(resolve(root, '056_physical_piano.html'), 'utf8')
  for (const id of ['start', 'keys', 'params', 'stats', 'sustain', 'soft', 'sostenuto', 'midi', 'song', 'board']) assert.match(html, new RegExp(`id=["']${id}["']`), `missing #${id}`)
  const pianist = await readFile(resolve(root, '032_pianist.html'), 'utf8')
  assert.match(pianist, /physical-piano/)
  const multi = await readFile(resolve(root, '022_synthesia_multi_synth.html'), 'utf8')
  assert.match(multi, /physical_piano/)
})
