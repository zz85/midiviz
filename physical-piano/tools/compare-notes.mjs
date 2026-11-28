// The model against a soundfont, note by note at one velocity: octave-band levels of the first
// 250 ms, every key, the RMS difference per band and overall.
//   node physical-piano/tools/compare-notes.mjs 'soundfonts/Full Grand Piano.sf2' [velocity] [soundboard]
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { render, spectrum, rms, dB, SR } from '../test/offline.mjs'
import { FIRST_KEY, LAST_KEY } from '../model.js'
const [sf, velArg = '80', board = 'measured'] = process.argv.slice(2)
const vel = +velArg
const mod = await import(pathToFileURL(process.cwd() + '/vendor/oxisynth/oxisynth.js'))
await mod.default({ module_or_path: readFileSync('vendor/oxisynth/oxisynth_bg.wasm') })
const synth = new mod.OxiSynthRaw(SR); synth.add_soundfont(new Uint8Array(readFileSync(sf))); synth.control_change(0, 7, 100)
const n = Math.round(0.3 * SR)
const EDGES = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
function bands(x) {
  const size = 8192, mag = spectrum(x, Math.round(0.03 * SR), size), out = []
  for (let e = 0; e < EDGES.length - 1; e++) { let s = 0; for (let i = Math.round(EDGES[e] * size / SR); i < Math.round(EDGES[e + 1] * size / SR); i++) s += mag[i] ** 2; out.push(dB(Math.sqrt(s))) }
  return out
}
const diffs = [], levels = []
for (let key = FIRST_KEY; key <= LAST_KEY; key++) {
  const S = new Float32Array(n); synth.note_on(0, key, vel); for (let f = 0; f < n; f += 4096) { const m = Math.min(4096, n - f), b = synth.render(m); for (let i = 0; i < m; i++) S[f + i] = 0.5 * (b[2 * i] + b[2 * i + 1]) } synth.note_off(0, key); synth.all_sound_off(0)
  const M = render([{ t: 0, type: 'on', key, vel }], 0.3, { soundboard: board, resonanceBank: false }).mono
  const bs = bands(S), bm = bands(M)
  const top = Math.max(...bs)
  diffs.push(bm.map((v, i) => (bs[i] > top - 20 ? v - bs[i] : null)))   // bands the sample's partials reach (its room and noise floor lie 25 dB and more below its top)
  levels.push(dB(rms(M, 0.03 * SR, 0.28 * SR)) - dB(rms(S, 0.03 * SR, 0.28 * SR)))
}
const rmsOf = a => { const v = a.filter(x => x !== null); return v.length ? Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length) : NaN }
console.log(`${sf.split('/').pop()} vs model (${board}) at velocity ${vel}, ${LAST_KEY - FIRST_KEY + 1} keys`)
console.log('band Hz        ' + EDGES.slice(0, -1).map(f => String(f).padStart(7)).join(''))
console.log('rms diff dB    ' + EDGES.slice(0, -1).map((_, i) => rmsOf(diffs.map(d => d[i])).toFixed(1).padStart(7)).join(''))
console.log('mean diff dB   ' + EDGES.slice(0, -1).map((_, i) => { const v = diffs.map(d => d[i]).filter(x => x !== null); return (v.reduce((a, x) => a + x, 0) / v.length).toFixed(1).padStart(7) }).join(''))
console.log(`level model - sample: mean ${(levels.reduce((a, x) => a + x, 0) / levels.length).toFixed(1)} dB, sd ${Math.sqrt(levels.reduce((a, x) => a + x * x, 0) / levels.length - (levels.reduce((a, x) => a + x, 0) / levels.length) ** 2).toFixed(1)} dB; by octave: ${[21, 33, 45, 57, 69, 81, 93, 105].map(k => k + ':' + levels[k - FIRST_KEY].toFixed(0)).join(' ')}`)
