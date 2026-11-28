// Compares the model with a soundfont through OxiSynth: octave-band spectrum of a
// passage, and single notes' level and centroid by velocity.
//   node physical-piano/tools/compare.mjs midis/deb_clai.mid 'soundfonts/Motif_ES6_Concert_Piano.sf2' [seconds] [measured|modal]
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { render, spectrum, rms, dB, centroid, SR } from '../test/offline.mjs'
import { parseMidi } from './midi-parse.mjs'

const [file, sf, secs = '30', board = 'measured'] = process.argv.slice(2)
const mod = await import(pathToFileURL(process.cwd() + '/vendor/oxisynth/oxisynth.js'))
await mod.default({ module_or_path: readFileSync('vendor/oxisynth/oxisynth_bg.wasm') })
function refRender(events, seconds) {
  const synth = new mod.OxiSynthRaw(SR)
  synth.add_soundfont(new Uint8Array(readFileSync(sf)))
  for (let ch = 0; ch < 16; ch++) synth.control_change(ch, 7, 100)
  const n = Math.round(seconds * SR), mono = new Float32Array(n)
  let frame = 0, next = 0
  const ev = events.slice().sort((a, b) => a.t - b.t)
  while (frame < n) {
    while (next < ev.length && Math.round(ev[next].t * SR) <= frame) { const e = ev[next++]; if (e.type === 'on') synth.note_on(e.ch || 0, e.key, e.vel); else if (e.type === 'off') synth.note_off(e.ch || 0, e.key); else if (e.type === 'cc') synth.control_change(e.ch || 0, e.cc, e.value) }
    const nextF = next < ev.length ? Math.round(ev[next].t * SR) : n
    const m = Math.min(n, Math.max(frame + 1, nextF), frame + 4096) - frame
    const buf = synth.render(m)
    for (let i = 0; i < m; i++) mono[frame + i] = 0.5 * (buf[2 * i] + buf[2 * i + 1])
    frame += m
  }
  synth.free()
  return mono
}
function bands(x) {
  const size = 8192, acc = new Float64Array(size / 2)
  let n = 0
  for (let from = 0; from + size <= x.length; from += size) { const m = spectrum(x, from, size); for (let i = 0; i < m.length; i++) acc[i] += m[i] * m[i]; n++ }
  const edges = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000], out = []
  for (let e = 0; e < edges.length - 1; e++) { let s = 0; for (let i = Math.round(edges[e] * size / SR); i < Math.round(edges[e + 1] * size / SR); i++) s += acc[i]; out.push(dB(Math.sqrt(s / n))) }
  return out
}
const ev = parseMidi(readFileSync(file)).filter(e => e.t < +secs)
const model = render(ev, +secs, { soundboard: board }).mono, ref = refRender(ev, +secs)
const bm = bands(model), br = bands(ref)
const norm = dB(rms(ref)) - dB(rms(model))
console.log(`${file}: rms model (${board}) ${dB(rms(model)).toFixed(1)} dB, ${sf.split('/').pop()} ${dB(rms(ref)).toFixed(1)} dB`)
console.log('octave band     63   125   250   500    1k    2k    4k    8k Hz')
console.log('model (eq rms)', bm.map(v => (v + norm).toFixed(0).padStart(6)).join(''))
console.log('soundfont     ', br.map(v => v.toFixed(0).padStart(6)).join(''))
console.log('difference    ', bm.map((v, i) => (v + norm - br[i]).toFixed(0).padStart(6)).join(''))
for (const key of [36, 60, 84]) {
  const rows = []
  for (const vel of [30, 60, 90, 120]) {
    const e = [{ t: 0.01, type: 'on', key, vel }, { t: 1.5, type: 'off', key }]
    const m = render(e, 1.5, { soundboard: board }).mono, r = refRender(e, 1.5)
    rows.push(`v${vel}: ${dB(rms(m, 0, SR * 0.15)).toFixed(0)}/${dB(rms(r, 0, SR * 0.15)).toFixed(0)} dB, centroid ${centroid(m, 0.02 * SR, 8192).toFixed(0)}/${centroid(r, 0.02 * SR, 8192).toFixed(0)} Hz`)
  }
  console.log(`key ${key} (model/soundfont)`, rows.join('; '))
}
