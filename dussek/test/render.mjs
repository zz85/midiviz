// Node: load an instrument, play a passage, report load time, the real-time factor and peak, write a WAV.
// node dussek/test/render.mjs [instrument] [out.wav]
import { readFileSync, writeFileSync } from 'node:fs'
import { DussekModule, BLOCK, CONTROL } from '../dussek-core.js'
const here = p => new URL(p, import.meta.url)
const name = process.argv[2] || 'grand_a', out = process.argv[3] || `/tmp/dussek-${name}.wav`
const SR = 48000
let t0 = performance.now()
const mod = new DussekModule(new WebAssembly.Module(readFileSync(here('../dussek.wasm'))))
const json = readFileSync(here(`../instruments/${name}/instrument.json`)), data = readFileSync(here(`../instruments/${name}/data.bin`))
const e = mod.create(json, data, SR)
const load = performance.now() - t0
// a passage: a pedalled C major arpeggio over 4 octaves, a ff chord, and a soft melody
const ev = []
const at = s => Math.round(s * SR)
ev.push([0, 'cc', CONTROL.sustain, 1])
for (let i = 0; i < 16; i++) { const k = [36, 40, 43, 48][i % 4] + 12 * Math.floor(i / 4); ev.push([at(i * 0.12), 'on', k, 70 + i * 2]); ev.push([at(i * 0.12 + 1.5), 'off', k]) }
ev.push([at(2.4), 'cc', CONTROL.sustain, 0]); ev.push([at(2.5), 'cc', CONTROL.sustain, 1])
for (const k of [48, 55, 60, 64, 67, 72, 76, 84]) { ev.push([at(2.5), 'on', k, 118]); ev.push([at(4.5), 'off', k]) }
ev.push([at(4.6), 'cc', CONTROL.sustain, 0])
for (let i = 0; i < 8; i++) { const k = [72, 74, 76, 77, 79, 77, 76, 74][i]; ev.push([at(5 + i * 0.3), 'on', k, 40]); ev.push([at(5.28 + i * 0.3), 'off', k]) }
ev.sort((a, b) => a[0] - b[0])
writeFileSync('/tmp/dussek-events.json', JSON.stringify({ sr: SR, frames: Math.round(9 * SR), events: ev }))
const dur = 9, frames = at(dur), L = new Float32Array(frames), R = new Float32Array(frames)
let i = 0, peak = 0, worst = 0, maxVoices = 0; const slow = []; const budget = BLOCK / SR * 1000
t0 = performance.now()
for (let f = 0; f < frames; f += BLOCK) {
  while (i < ev.length && ev[i][0] < f + BLOCK) {
    const [t, k, a, b] = ev[i++], o = t - f
    if (k === 'on') e.noteOn(o, a, b); else if (k === 'off') e.noteOff(o, a); else e.control(o, a, b)
  }
  const b0 = performance.now()
  const [l, r] = e.process(BLOCK)
  const dt = performance.now() - b0; worst = Math.max(worst, dt); if (dt > budget * 0.7) slow.push([+(f / SR).toFixed(3), +(dt / budget).toFixed(2)])
  L.set(l.subarray(0, Math.min(BLOCK, frames - f)), f); R.set(r.subarray(0, Math.min(BLOCK, frames - f)), f)
  for (let j = 0; j < BLOCK; j++) peak = Math.max(peak, Math.abs(l[j]), Math.abs(r[j]))
  maxVoices = Math.max(maxVoices, e.stats().voices)
}
const render = performance.now() - t0

console.log("slow blocks", JSON.stringify(slow)); console.log(JSON.stringify({ name, load_ms: Math.round(load), realtime_load: +(render / (dur * 1000)).toFixed(3), worst_block_load: +(worst / budget).toFixed(2), peak: +peak.toFixed(3), maxVoices, ...e.stats() }))
// 16-bit stereo WAV
const pcm = Buffer.alloc(44 + frames * 4)
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + frames * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22)
pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(frames * 4, 40)
for (let j = 0; j < frames; j++) { pcm.writeInt16LE(Math.max(-32767, Math.min(32767, L[j] * 32767)) | 0, 44 + j * 4); pcm.writeInt16LE(Math.max(-32767, Math.min(32767, R[j] * 32767)) | 0, 46 + j * 4) }
writeFileSync(out, pcm)
writeFileSync(out.replace(/\.wav$/, '.f32'), Buffer.from(new Float32Array([...L, ...R]).buffer))
console.log('wrote', out)
e.destroy()
