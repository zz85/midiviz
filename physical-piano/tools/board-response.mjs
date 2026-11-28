// The soundboard's gain by octave band on white noise, and bridge force to output on a passage.
//   node physical-piano/tools/board-response.mjs [midis/deb_clai.mid]
import { readFileSync } from 'node:fs'
import { PianoModel } from '../model.js'
import { spectrum, dB, SR } from '../test/offline.mjs'
import { parseMidi } from './midi-parse.mjs'
export function bands(x) {
  const size = 8192, acc = new Float64Array(size / 2); let c = 0
  for (let from = 0; from + size <= x.length; from += size) { const s = spectrum(x, from, size); for (let i = 0; i < s.length; i++) acc[i] += s[i] ** 2; c++ }
  const edges = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000], o = []
  for (let e = 0; e < edges.length - 1; e++) { let s = 0; for (let i = Math.round(edges[e] * size / SR); i < Math.round(edges[e + 1] * size / SR); i++) s += acc[i]; o.push(dB(Math.sqrt(s / c))) }
  return o
}
const m = new PianoModel(SR)
{
  const n = 6 * SR, inp = new Float64Array(128), out = new Float64Array(128), X = new Float32Array(n), Y = new Float32Array(n)
  let seed = 1; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5
  for (let f = 0; f < n; f += 128) { for (let i = 0; i < 128; i++) inp[i] = rnd(); m.boardL.process(inp, out, 128); for (let i = 0; i < 128; i++) { X[f + i] = inp[i]; Y[f + i] = out[i] } }
  const bx = bands(X), by = bands(Y)
  console.log('octave band            63    125    250    500     1k     2k     4k     8k Hz')
  console.log('board on white noise', by.map((v, i) => (v - bx[i]).toFixed(1).padStart(7)).join(''), 'dB')
}
const file = process.argv[2] || 'midis/deb_clai.mid'
const ev = parseMidi(readFileSync(file)).filter(e => e.t < 20)
const mm = new PianoModel(SR), n = 20 * SR, bridge = new Float32Array(n), out = new Float32Array(n), L = new Float32Array(128), R = new Float32Array(128)
let next = 0
for (let f = 0; f < n; f += 128) {
  while (next < ev.length && ev[next].t * SR <= f) { const e = ev[next++]; if (e.type === 'on') mm.noteOn(0, e.key, e.vel); else if (e.type === 'off') mm.noteOff(0, e.key); else if (e.type === 'cc') mm.controlChange(0, e.cc, e.value) }
  mm.process(L, R, 128)
  for (let i = 0; i < 128; i++) { out[f + i] = 0.5 * (L[i] + R[i]); bridge[f + i] = mm.prevBridge[i] }
}
const bb = bands(bridge), bo = bands(out)
console.log(`bridge force, ${file}  `, bb.map(v => (v - bb[2]).toFixed(1).padStart(7)).join(''), 'dB re 250-500')
console.log('output                ', bo.map(v => (v - bo[2]).toFixed(1).padStart(7)).join(''))
