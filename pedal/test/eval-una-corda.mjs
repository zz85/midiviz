// node pedal/test/eval-una-corda.mjs [--opts '{"soft":0.4}'] [--rows]
// The automatic una corda against the files in midis/ whose players used one (CC 67: the MAESTRO
// recordings): 100 ms frames, down or up, from the first onset to the last note's end.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { midiToSchedule } from '../../notation3d/midi-score.js'
import { autoUnaCorda } from '../auto-pedal.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { Midi } = createRequire(import.meta.url)(path.join(root, 'tonejs-midi.js'))
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const opts = JSON.parse(arg('--opts', '{}'))
const F = 0.1
const frames = (ev, t0, t1) => { const f = []; let v = 0, j = 0; for (let t = t0; t < t1; t += F) { while (j < ev.length && ev[j].time <= t) v = ev[j++].value; f.push(v >= 64) } return f }
const rows = []
for (const f of fs.readdirSync(path.join(root, 'midis')).filter(f => /\.mid$/.test(f)).sort()) {
  const s = midiToSchedule(new Midi(fs.readFileSync(path.join(root, 'midis', f))))
  const ref = s.controlChanges.filter(c => c.controller === 67)
  if (!ref.some(c => c.value >= 64)) continue
  const ch = ref[0].channel, R0 = ref.filter(c => c.channel === ch)
  const notes = s.notes.filter(n => n.channel !== 9)
  const t0 = notes[0].time, t1 = notes.reduce((m, n) => Math.max(m, n.time + n.duration), 0)
  const R = frames(R0, t0, t1), E = frames(autoUnaCorda(notes, opts).events, t0, t1)
  let tp = 0, fp = 0, fn = 0, tn = 0
  R.forEach((r, i) => { if (r && E[i]) tp++; else if (E[i]) fp++; else if (r) fn++; else tn++ })
  const f1 = (a, b, c) => a ? 2 * a / (2 * a + b + c) : 0
  rows.push({ file: f, truth: (tp + fn) / R.length, auto: (tp + fp) / R.length, f: f1(tp, fp, fn), acc: (tp + tn) / R.length, macro: (f1(tp, fp, fn) + f1(tn, fn, fp)) / 2 })
}
const mean = k => rows.reduce((m, r) => m + r[k], 0) / rows.length
const pct = x => (100 * x).toFixed(1).padStart(5)
if (process.argv.includes('--rows')) for (const r of rows) console.log(r.file.padEnd(46), 'F1', pct(r.f), 'acc', pct(r.acc), 'down', pct(r.auto), '/', pct(r.truth))
console.log(`${rows.length} files  F1 ${pct(mean('f'))}  macro F1 ${pct(mean('macro'))}  accuracy ${pct(mean('acc'))}  down ${pct(mean('auto'))}% (theirs ${pct(mean('truth'))}%)`)
