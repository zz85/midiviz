// node --test sampler/test/sampler.test.mjs
// The sampled piano (sampler/sampler-core.js) on the Upright Piano KW (pianist/piano/), its mp3s
// decoded with ffmpeg: every key sounds at its pitch, louder with velocity, the dampers and the
// pedal act, the treble rings without dampers, una corda is softer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SamplerCore, damperEngage } from '../sampler-core.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), dir = path.join(root, 'pianist/piano')
const SR = 48000
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
const files = [...new Set(manifest.layers.flatMap(L => L.samples.map(s => s.file)))]
const decode = f => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, f), '-t', '6', '-f', 's16le', '-ac', '2', '-ar', '44100', '-'], { maxBuffer: 1 << 28 })
  const s = new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2), n = s.length / 2, L = new Int16Array(n), R = new Int16Array(n)
  for (let i = 0; i < n; i++) { L[i] = s[2 * i]; R[i] = s[2 * i + 1] }
  return { L, R, length: n, rate: 44100 }
}
const bank = { manifest, index: new Map(files.map((f, i) => [f, i])), samples: files.map(decode) }
const play = (fn, secs) => {
  const s = new SamplerCore(SR, bank), N = Math.round(secs * SR), L = new Float32Array(N), R = new Float32Array(N), B = 128
  const at = []; fn((t, f) => at.push([Math.round(t * SR), f]), s)
  at.sort((a, b) => a[0] - b[0]); let k = 0
  for (let f = 0; f < N; f += B) { while (k < at.length && at[k][0] < f + B) at[k++][1](); const l = new Float32Array(B), r = new Float32Array(B); s.render(l, r, B); L.set(l.subarray(0, Math.min(B, N - f)), f) }
  return L
}
const db = (x, a, b) => { let s = 0; const i0 = Math.round(a * SR), i1 = Math.round(b * SR); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (i1 - i0) + 1e-20) }
function pitch(x, a, b) {   // the fundamental by autocorrelation, 25-1100 Hz
  const i0 = Math.round(a * SR), n = Math.round((b - a) * SR), y = x.subarray(i0, i0 + n)
  const r = L => { let c = 0, e = 0; for (let i = 0; i + L < n; i++) { c += y[i] * y[i + L]; e += y[i + L] * y[i + L] } return c / Math.sqrt(e + 1e-12) }
  let best = 0, lag = 0
  for (let L = Math.floor(SR / 1100); L < SR / 25; L++) { const v = r(L); if (v > best * 1.02) { best = v; lag = L } }
  // (between the lags: a parabola through the three around the peak)
  const a0 = r(lag - 1), a1 = r(lag), a2 = r(lag + 1), d = (a0 - a2) / (2 * (a0 - 2 * a1 + a2))
  return SR / (lag + (Number.isFinite(d) ? d : 0))
}

test('each key between the samples is pitched to its own frequency', () => {
  for (const key of [40, 52, 58, 64, 69, 77]) {
    const x = play((at, s) => at(0, () => s.noteOn(key, 80)), 0.6)
    const f = pitch(x, 0.15, 0.55), want = 440 * Math.pow(2, (key - 69) / 12)
    const cents = 1200 * Math.log2(f / want)
    // (autocorrelation can lock an octave off on a piano's partials)
    const off = Math.min(...[-1200, 0, 1200].map(o => Math.abs(cents - o)))
    assert.ok(off < 25, `key ${key}: ${f.toFixed(1)} Hz, ${cents.toFixed(0)} cents from ${want.toFixed(1)}`)
  }
})

test('louder with velocity, within a layer and across the two', () => {
  const lv = v => db(play((at, s) => at(0, () => s.noteOn(60, v)), 0.4), 0.02, 0.3)
  const ls = [30, 60, 90, 120].map(lv)
  for (let i = 1; i < ls.length; i++) assert.ok(ls[i] > ls[i - 1], ls.map(x => x.toFixed(1)).join(' '))
  assert.ok(ls[3] - ls[0] > 18 && ls[3] - ls[0] < 30, `${(ls[3] - ls[0]).toFixed(1)} dB from velocity 30 to 120`)
})

test('dampers: a key up stops it, the pedal holds it, a 200 ms change takes the old note 20 dB down', () => {
  const held = play((at, s) => { at(0, () => { s.controlChange(64, 127); s.noteOn(48, 90) }); at(0.3, () => s.noteOff(48)) }, 2)
  const dry = play((at, s) => { at(0, () => s.noteOn(48, 90)); at(0.3, () => s.noteOff(48)) }, 2)
  assert.ok(db(held, 1.0, 1.3) - db(dry, 1.0, 1.3) > 40, 'key up without the pedal: down 40 dB in 0.7 s')
  const change = play((at, s) => { at(0, () => { s.controlChange(64, 127); s.noteOn(48, 90) }); at(0.3, () => s.noteOff(48)); at(1, () => s.controlChange(64, 0)); at(1.2, () => s.controlChange(64, 127)) }, 2)
  const drop = db(change, 1.3, 1.5) - db(held, 1.3, 1.5)
  assert.ok(drop < -18 && drop > -30, `a 200 ms change: ${drop.toFixed(1)} dB`)
  const half = play((at, s) => { at(0, () => { s.controlChange(64, 70); s.noteOn(48, 90) }); at(0.3, () => s.noteOff(48)) }, 2)
  const h = db(half, 1.0, 1.3)
  assert.ok(h < db(held, 1.0, 1.3) - 3 && h > db(dry, 1.0, 1.3) + 10, 'half pedal between')
  assert.equal(damperEngage(0), 1); assert.equal(damperEngage(127), 0)
})

test('no dampers from F#6 up; una corda softer; a restruck key does not pile up', () => {
  const up = play((at, s) => { at(0, () => s.noteOn(96, 90)); at(0.1, () => s.noteOff(96)) }, 1)
  const down = play((at, s) => at(0, () => s.noteOn(96, 90)), 1)
  assert.ok(Math.abs(db(up, 0.6, 0.9) - db(down, 0.6, 0.9)) < 0.5, 'C7 rings on after its key is up as if held')
  const loud = db(play((at, s) => at(0, () => s.noteOn(60, 90)), 0.4), 0.02, 0.3)
  const soft = db(play((at, s) => at(0, () => { s.controlChange(67, 127); s.noteOn(60, 90) }), 0.4), 0.02, 0.3)
  assert.ok(loud - soft > 2 && loud - soft < 5, `una corda ${(loud - soft).toFixed(1)} dB softer`)
  let peak = 0
  play((at, s) => { for (let i = 0; i < 20; i++) at(i * 0.05, () => { s.noteOn(60, 90); peak = Math.max(peak, s.voices.length) }) }, 1.2)
  assert.ok(peak <= 3, `${peak} voices for one key struck 20 times`)
})
