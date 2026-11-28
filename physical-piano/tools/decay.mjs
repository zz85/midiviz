// How the sound moves in time, sample against model: each partial's decay rate over 0.1-1.0 s,
// the spectral centroid at 20 ms, 200 ms, 600 ms, and the first 30 ms envelope.
//   node physical-piano/tools/decay.mjs ['soundfonts/Full Grand Piano.sf2'] [velocity] ['{"noise":0}']
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { render, spectrum, partialFreq, peakNear, rms, dB, centroid, SR } from '../test/offline.mjs'
import { stringParams } from '../model.js'
const [sf = 'soundfonts/Full Grand Piano.sf2', velArg = '80', paramsJson = '{}'] = process.argv.slice(2)
const vel = +velArg, params = JSON.parse(paramsJson)
const mod = await import(pathToFileURL(process.cwd() + '/vendor/oxisynth/oxisynth.js'))
await mod.default({ module_or_path: readFileSync('vendor/oxisynth/oxisynth_bg.wasm') })
const synth = new mod.OxiSynthRaw(SR); synth.add_soundfont(new Uint8Array(readFileSync(sf))); synth.control_change(0, 7, 100)
const SECS = 1.6, n = Math.round(SECS * SR)
function sample(key) { const x = new Float32Array(n); synth.note_on(0, key, vel); for (let f = 0; f < n; f += 4096) { const m = Math.min(4096, n - f), b = synth.render(m); for (let i = 0; i < m; i++) x[f + i] = 0.5 * (b[2 * i] + b[2 * i + 1]) } synth.note_off(0, key); synth.all_sound_off(0); return x }
const model = key => render([{ t: 0, type: 'on', key, vel }], SECS, { resonanceBank: false, ...params }).mono
export function partialDecay(x, key, kMax = 8) {
  // level of each partial in 100 ms windows from 0.1 to 1.0 s; slope in dB/s by least squares
  const sp = stringParams(key), size = 8192, out = []
  const wins = []; for (let t = 0.1; t + 0.17 <= 1.05; t += 0.1) wins.push(spectrum(x, Math.round(t * SR), size))
  for (let k = 1; k <= kMax; k++) {
    const fk = partialFreq(sp.f0, sp.B, k); if (fk > 12000) { out.push(null); continue }
    const lv = wins.map(w => dB(peakNear(w, fk, Math.min(0.015, 0.3 / k), size).mag))
    let sx = 0, sy = 0, sxy = 0, sxx = 0; for (const [i, v] of lv.entries()) { const t = 0.1 * i; sx += t; sy += v; sxy += t * v; sxx += t * t }
    const N = lv.length, slope = (N * sxy - sx * sy) / (N * sxx - sx * sx)
    out.push({ k, level0: lv[0], rate: -slope })
  }
  return out
}
const onset = x => { let i = 0; const pk = Math.max(...Array.from(x.subarray(0, SR * 0.1), Math.abs)); while (Math.abs(x[i]) < pk * 0.05) i++; return i }
console.log(`${sf.split('/').pop()} vs model, velocity ${vel}${Object.keys(params).length ? ' ' + paramsJson : ''}`)
for (const key of [36, 48, 60, 72, 84]) {
  const s = sample(key), m = model(key)
  const ds = partialDecay(s, key), dm = partialDecay(m, key)
  console.log(`key ${key}`)
  console.log('  decay dB/s (0.1-1 s)  sample:', ds.map(d => d ? d.rate.toFixed(0).padStart(5) : '    -').join(''))
  console.log('                        model: ', dm.map(d => d ? d.rate.toFixed(0).padStart(5) : '    -').join(''))
  const cs = [0.02, 0.2, 0.6].map(t => centroid(s, Math.round(t * SR), 4096).toFixed(0)), cm = [0.02, 0.2, 0.6].map(t => centroid(m, Math.round(t * SR), 4096).toFixed(0))
  console.log(`  centroid @20/200/600 ms  sample ${cs.join(' / ')}   model ${cm.join(' / ')} Hz`)
  const os = onset(s), om = onset(m)
  const env = (x, o) => [1, 2, 4, 8, 15, 30].map(ms => dB(rms(x, o + Math.round((ms - 1) * SR / 1000), o + Math.round(ms * SR / 1000))).toFixed(0).padStart(5)).join('')
  console.log(`  envelope at 1/2/4/8/15/30 ms  sample ${env(s, os)}   model ${env(m, om)} dB`)
  const r = (x, o) => dB(rms(x, o, o + Math.round(0.3 * SR)))
  console.log(`  level 0-300 ms  sample ${r(s, os).toFixed(1)}  model ${r(m, om).toFixed(1)} dB`)
}
