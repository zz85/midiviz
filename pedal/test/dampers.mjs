// node pedal/test/dampers.mjs [instrument] [--clear 0.065,0.12,0.2]
// How long a pedal change needs on Dussek's dampers (dussek/, #059), in Node:
// 1. a chord held under the pedal (C2 C3 G3 E4, velocity 90), the pedal lifted for 50 ms to 1 s:
//    how far the chord is down 0.1 s after the pedal is down again;
// 2. the auto pedal (pedal/auto-pedal.js) on arpeggios of C major then D flat major, slow (0.25 s
//    a note) and fast (0.1 s), with each change's dampers on the strings for `clear` seconds: the
//    old chord rendered alone under the same pedal, 0.25-0.5 s after the change, re just before it.
import { readFileSync } from 'node:fs'
import { DussekModule, BLOCK, CONTROL } from '../../dussek/dussek-core.js'
import { autoPedal } from '../auto-pedal.js'
const D = new URL('../../dussek/', import.meta.url), SR = 48000
const inst = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'grand_b'
const ci = process.argv.indexOf('--clear'), clears = ci > 0 ? process.argv[ci + 1].split(',').map(Number) : [0.065, 0.12, 0.2]
const mod = new DussekModule(new WebAssembly.Module(readFileSync(new URL('dussek.wasm', D))))
const J = readFileSync(new URL(`instruments/${inst}/instrument.json`, D)), B = readFileSync(new URL(`instruments/${inst}/data.bin`, D))
function render(ev, dur) {
  const e = mod.create(J, B, SR)
  ev = ev.map(([t, ...r]) => [Math.round(t * SR), ...r]).sort((a, b) => a[0] - b[0])
  const N = Math.round(dur * SR), out = new Float32Array(N); let i = 0
  for (let f = 0; f < N; f += BLOCK) {
    while (i < ev.length && ev[i][0] < f + BLOCK) { const [t, k, a, b] = ev[i++], o = Math.max(0, t - f); if (k === 'on') e.noteOn(o, a, b); else if (k === 'off') e.noteOff(o, a); else e.control(o, a, b) }
    const [l, r] = e.process(BLOCK); for (let j = 0; j < BLOCK && f + j < N; j++) out[f + j] = (l[j] + r[j]) / 2
  }
  e.destroy(); return out
}
const db = (x, a, b) => { let s = 0; const i0 = Math.round(a * SR), i1 = Math.round(b * SR); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (i1 - i0) + 1e-20) }
const chord = [36, 48, 55, 64]
const base = [[0, 'cc', CONTROL.sustain, 1], ...chord.map(k => [0.01, 'on', k, 90]), ...chord.map(k => [0.5, 'off', k])]
const ref = render(base, 3.5)
console.log(`${inst}: a chord under the pedal, the pedal lifted for`)
for (const gap of [0.05, 0.12, 0.2, 0.25, 0.5, 1]) {
  const x = render([...base, [2, 'cc', CONTROL.sustain, 0], [2 + gap, 'cc', CONTROL.sustain, 1]], 3.5), t = 2 + gap + 0.1
  console.log(`  ${String(Math.round(gap * 1000)).padStart(4)} ms: down ${(db(ref, t, t + 0.15) - db(x, t, t + 0.15)).toFixed(1)} dB`)
}
const notesOf = (p, step, b) => p.map((m, i) => ({ midi: m, time: b * p.length * step + i * step, duration: step * 0.95, velocity: 0.6, bar: b }))
const toEv = (notes, ped) => [...notes.flatMap(n => [[n.time, 'on', n.midi, 76], [n.time + n.duration, 'off', n.midi]]), ...ped.map(p => [p.time, 'cc', CONTROL.sustain, p.value / 127])]
for (const [label, step] of [['slow', 0.25], ['fast', 0.1]]) for (const clear of clears) {
  const C = [36, 48, 55, 60, 64, 67], Db = C.map(x => x + 1), bar = C.length * step
  const notes = [0, 1, 2, 3, 4, 5].flatMap(b => notesOf(b % 2 ? Db : C, step, b))
  const ped = autoPedal(notes, { clear }).events, leak = []
  for (let b = 1; b < 6; b++) { const t = b * bar, old = render(toEv(notes.filter(n => n.bar === b - 1), ped), t + 1); leak.push(db(old, t + 0.25, t + 0.5) - db(old, t - 0.15, t - 0.02)) }
  console.log(`  ${label} arpeggio, changes of ${Math.round(clear * 1000)} ms: the old chord ${(leak.reduce((a, b) => a + b) / leak.length).toFixed(1)} dB after the change`)
}
