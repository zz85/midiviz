// Renders a MIDI file through OxiSynth and a soundfont (the pianist's default) to a WAV,
// as a reference for the model's loudness and spectrum.
//   node physical-piano/tools/render-reference.mjs midis/deb_clai.mid 'soundfonts/Motif_ES6_Concert_Piano.sf2' out.wav [seconds]
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { writeWav, peak, rms, dB, SR } from '../test/offline.mjs'
import { parseMidi } from './midi-parse.mjs'

const [file, sf, out, secs = '30'] = process.argv.slice(2)
const mod = await import(pathToFileURL(process.cwd() + '/vendor/oxisynth/oxisynth.js'))
await mod.default({ module_or_path: readFileSync('vendor/oxisynth/oxisynth_bg.wasm') })
const synth = new mod.OxiSynthRaw(SR)
synth.add_soundfont(new Uint8Array(readFileSync(sf)))
for (let ch = 0; ch < 16; ch++) synth.control_change(ch, 7, 110)
const ev = parseMidi(readFileSync(file))
const seconds = Math.min(+secs, Math.max(...ev.map(e => e.t)) + 4)
const n = Math.round(seconds * SR), L = new Float32Array(n), R = new Float32Array(n)
let frame = 0, next = 0
while (frame < n) {
  while (next < ev.length && Math.round(ev[next].t * SR) <= frame) {
    const e = ev[next++]
    if (e.type === 'on') synth.note_on(e.ch, e.key, e.vel); else if (e.type === 'off') synth.note_off(e.ch, e.key); else if (e.type === 'cc') synth.control_change(e.ch, e.cc, e.value)
  }
  const nextF = next < ev.length ? Math.round(ev[next].t * SR) : n
  const m = Math.min(n, Math.max(frame + 1, nextF), frame + 4096) - frame
  const buf = synth.render(m)
  for (let i = 0; i < m; i++) { L[frame + i] = buf[2 * i]; R[frame + i] = buf[2 * i + 1] }
  frame += m
}
const mono = new Float32Array(n); for (let i = 0; i < n; i++) mono[i] = 0.5 * (L[i] + R[i])
await writeWav(out, L, R)
console.log(`${out}: ${seconds.toFixed(1)} s, peak ${dB(peak(mono)).toFixed(1)} dBFS, rms ${dB(rms(mono)).toFixed(1)} dB`)
