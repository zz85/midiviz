// Measures each key's inharmonicity B from a sampled piano and writes ../inharmonicity-table.js:
// the first 10 partials of each key are found, (f_k/k)^2 = f1^2 (1 + B k^2) is fitted by least
// squares, and log B is smoothed over keys (sigma 2 semitones).
//   node physical-piano/tools/fit_inharmonicity.mjs ['soundfonts/Full Grand Piano.sf2']
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { spectrum, partialFreq, peakNear, dB, SR } from '../test/offline.mjs'
import { stringParams, FIRST_KEY, LAST_KEY } from '../model.js'
const here = dirname(fileURLToPath(import.meta.url))
const SF = process.argv[2] || 'soundfonts/Full Grand Piano.sf2'
const mod = await import(pathToFileURL(resolve(process.cwd(), 'vendor/oxisynth/oxisynth.js')))
await mod.default({ module_or_path: readFileSync(resolve(process.cwd(), 'vendor/oxisynth/oxisynth_bg.wasm')) })
const synth = new mod.OxiSynthRaw(SR); synth.add_soundfont(new Uint8Array(readFileSync(SF))); synth.control_change(0, 7, 100)
const n = Math.round(0.9 * SR)
const raw = [], ok = []
for (let key = FIRST_KEY; key <= LAST_KEY; key++) {
  const x = new Float32Array(n); synth.note_on(0, key, 80); for (let f = 0; f < n; f += 4096) { const m = Math.min(4096, n - f), b = synth.render(m); for (let i = 0; i < m; i++) x[f + i] = 0.5 * (b[2 * i] + b[2 * i + 1]) } synth.note_off(0, key); synth.all_sound_off(0)
  const sp = stringParams(key), size = 32768, mag = spectrum(x, Math.round(0.1 * SR), size), pts = []
  for (let k = 1; k <= 10; k++) { const fk = partialFreq(sp.f0, sp.B, k); if (fk > 12000) break; const p = peakNear(mag, fk, Math.min(0.02, 0.4 / k), size); if (dB(p.mag) > -70) pts.push([k, p.freq]) }
  let sx = 0, sy = 0, sxx = 0, sxy = 0; for (const [k, f] of pts) { const X = k * k, Y = (f / k) ** 2; sx += X; sy += Y; sxx += X * X; sxy += X * Y }
  const N = pts.length, b = (N * sxy - sx * sy) / (N * sxx - sx * sx), a = (sy - b * sx) / N, B = b / a
  const good = N >= 4 && B > 1e-6 && B < 0.05
  raw.push(good ? Math.log(B) : NaN); ok.push(good)
  if (!good) console.log(`  key ${key}: ${N} partials, B ${B?.toExponential(2)} rejected, falls back to the model's ${sp.B.toExponential(2)}`)
}
const table = []
for (let ki = 0; ki < 88; ki++) {
  let num = 0, den = 0
  for (let kj = 0; kj < 88; kj++) { if (!ok[kj]) continue; const w = Math.exp(-0.5 * ((ki - kj) / 2) ** 2); num += w * raw[kj]; den += w }
  table.push(den > 0.3 ? Math.exp(num / den) : stringParams(ki + FIRST_KEY).B)
}
console.log('key   ' + [21, 33, 45, 57, 69, 81, 93, 105].map(k => String(k).padStart(9)).join(''))
console.log('B     ' + [21, 33, 45, 57, 69, 81, 93, 105].map(k => table[k - FIRST_KEY].toExponential(1).padStart(9)).join(''))
console.log('model ' + [21, 33, 45, 57, 69, 81, 93, 105].map(k => stringParams(k).B.toExponential(1).padStart(9)).join(''))
writeFileSync(resolve(here, '..', 'inharmonicity-table.js'), `// Inharmonicity B per key, A0..C8, measured from ${SF.split('/').pop()} by tools/fit_inharmonicity.mjs\n// (the first 10 partials of each key at velocity 80, smoothed over keys).\nexport const INHARMONICITY = [\n${table.map((v, i) => (i % 8 === 0 ? '  ' : '') + v.toExponential(3) + (i % 8 === 7 || i === 87 ? ',\n' : ', ')).join('')}]\n`)
console.log('wrote inharmonicity-table.js')
