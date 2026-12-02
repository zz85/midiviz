// node pedal/test/eval.mjs [--style classical] [--files regex] [--json out.json]
// The automatic pedal against the pedal players wrote, on every file in midis/ that has one:
// the file's own CC 64 is taken away, autoPedal writes one, and the two are compared
//   frame F1:  pedal down (value >= 64) or not, in 10 ms frames from the first onset to the last note's end,
//              each gap under 0.3 s (a change) closed, so it compares pedalled stretches with dry ones;
//              macro F1 is the mean of the F1 of the pedalled frames and of the dry ones
//   change F1: each pedal release of the file matched to one of ours within 0.25 s
//   coverage:  the share of time pedalled, ours and theirs
// beside three baselines: no pedal, held throughout, and a change on every new lowest note.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { midiToSchedule } from '../../notation3d/midi-score.js'
import { autoPedal, beatsFromMidi } from '../auto-pedal.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')
const { Midi } = createRequire(import.meta.url)(path.join(root, 'tonejs-midi.js'))
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const style = arg('--style', 'classical'), filter = new RegExp(arg('--files', '.')), jsonOut = arg('--json', null)
const opts = JSON.parse(arg('--opts', '{}'))

// the files whose pedal a player wrote or played: piano-midi.de (Bernd Krueger, sequenced by hand) and MAESTRO (recorded)
const SKIP = /^(beethoven_sym|mozart_sym|mozart_eine|dvorak|pachelbel|handel|vivaldi|river|bach_8|bach_toccata|grieg_morning|liszt_s164)/
const FRAME = 0.01

function framesOf(events, t0, t1) {
  const n = Math.ceil((t1 - t0) / FRAME), f = new Uint8Array(n)
  let v = 0, j = 0
  for (let i = 0; i < n; i++) {
    const t = t0 + i * FRAME
    while (j < events.length && events[j].time <= t) v = events[j++].value
    f[i] = v >= 64 ? 1 : 0
  }
  return f
}
// close the gaps shorter than 0.3 s (a pedal change) so the frames compare pedalled stretches with dry ones
function closeGaps(f, n = Math.round(0.3 / FRAME)) {
  const g = f.slice()
  let i = 0
  while (i < g.length) {
    if (g[i]) { i++; continue }
    let j = i; while (j < g.length && !g[j]) j++
    if (i > 0 && j < g.length && j - i < n) g.fill(1, i, j)
    i = j
  }
  return g
}
const releases = ev => { const r = []; let d = false; for (const e of ev) { const on = e.value >= 64; if (d && !on) r.push(e.time); d = on } return r }
function matchF1(ref, est, tol = 0.25) {
  let i = 0, j = 0, hit = 0
  while (i < ref.length && j < est.length) {
    if (Math.abs(ref[i] - est[j]) <= tol) { hit++; i++; j++ } else if (ref[i] < est[j]) i++; else j++
  }
  const p = est.length ? hit / est.length : 0, r = ref.length ? hit / ref.length : 0
  return { p, r, f: p + r ? 2 * p * r / (p + r) : 0 }
}
function frameF1(ref, est) {
  let tp = 0, fp = 0, fn = 0, tn = 0
  for (let i = 0; i < ref.length; i++) { if (est[i] && ref[i]) tp++; else if (est[i]) fp++; else if (ref[i]) fn++; else tn++ }
  const p = tp + fp ? tp / (tp + fp) : 0, r = tp + fn ? tp / (tp + fn) : 0
  const f = p + r ? 2 * p * r / (p + r) : (tp + fp + fn === 0 ? 1 : 0)
  // the same for the frames without pedal, and the mean of the two (a pedal held throughout scores half)
  const p0 = tn + fn ? tn / (tn + fn) : 0, r0 = tn + fp ? tn / (tn + fp) : 0
  const f0 = p0 + r0 ? 2 * p0 * r0 / (p0 + r0) : (tn + fp + fn === 0 ? 1 : 0)
  return { p, r, f, f0, macro: (f + f0) / 2 }
}
const mean = a => a.reduce((m, x) => m + x, 0) / Math.max(1, a.length)

function bassChange(notes, end) {
  // a change on every onset whose lowest note differs from the last, legato timing
  const ev = []; let last = null, t = -1, low = 128
  const flush = () => { if (t < 0) return; if (low !== last) { if (last != null) ev.push({ time: t + 0.05, value: 0 }); ev.push({ time: t + (last != null ? 0.17 : 0.03), value: 127 }); last = low } }
  for (const n of notes) { if (n.time - t > 0.035) { flush(); t = n.time; low = n.midi } else low = Math.min(low, n.midi) }
  flush(); ev.push({ time: end + 1, value: 0 })
  return ev.sort((a, b) => a.time - b.time)
}

const rows = []
const dir = path.join(root, 'midis')
for (const f of fs.readdirSync(dir).filter(f => /\.mid$/.test(f) && !SKIP.test(f) && filter.test(f)).sort()) {
  const midi = new Midi(fs.readFileSync(path.join(dir, f)))
  const s = midiToSchedule(midi)
  const notes = s.notes.filter(n => n.channel !== 9)
  const truth = s.controlChanges.filter(c => c.controller === 64)
  if (truth.filter(c => c.value >= 64).length < 10) continue
  // one channel's pedal (the files write the same on each piano track)
  const ch = truth[0].channel
  const ref = truth.filter(c => c.channel === ch).map(c => ({ time: c.time, value: c.value }))
  const t0 = notes[0].time, t1 = notes.reduce((m, n) => Math.max(m, n.time + n.duration), 0)
  const beats = beatsFromMidi(midi)
  const r = autoPedal(notes, { style, beats, ...opts })
  const R = closeGaps(framesOf(ref, t0, t1))
  // the share of the releases of `ev` (changes and lifts) off the beat: no beat or half beat within 60 ms of the onset before them
  const onsT = notes.map(n => n.time)
  const offShare = ev => {
    if (!beats) return null
    const rel = releases(ev); let off = 0, n = 0
    for (const t of rel) {
      let lo = 0, hi = onsT.length; while (lo < hi) { const m = (lo + hi) >> 1; onsT[m] <= t ? lo = m + 1 : hi = m }
      if (!lo || t - onsT[lo - 1] > 0.3) continue
      const o = onsT[lo - 1]; n++
      if (!beats.some(b => b.strength >= 0.5 && Math.abs(b.time - o) <= 0.06)) off++
    }
    return n ? off / n : null
  }
  const score = ev => { const E = closeGaps(framesOf(ev, t0, t1)); return { frame: frameF1(R, E), change: matchF1(releases(ref), releases(ev)), cover: mean(E), off: offShare(ev) } }
  rows.push({
    file: f, source: /^maestro/.test(f) ? 'maestro' : 'piano-midi.de', notes: notes.length, ms: r.stats.ms,
    truthCover: mean(R), truthChanges: releases(ref).length, truthOff: offShare(ref),
    auto: score(r.events), none: score([]), held: score([{ time: 0, value: 127 }]), bass: score(bassChange(notes, t1)),
  })
}

const summary = src => {
  const rs = rows.filter(r => !src || r.source === src)
  const m = k => ({ frame: mean(rs.map(r => r[k].frame.f)), macro: mean(rs.map(r => r[k].frame.macro)), change: mean(rs.map(r => r[k].change.f)), changeP: mean(rs.map(r => r[k].change.p)), changeR: mean(rs.map(r => r[k].change.r)), cover: mean(rs.map(r => r[k].cover)), off: (a => a.length ? mean(a) : NaN)(rs.map(r => r[k].off).filter(x => x != null)) })
  const meanOrNaN = a => a.length ? mean(a) : NaN
  return { files: rs.length, truthCover: mean(rs.map(r => r.truthCover)), truthOff: meanOrNaN(rs.map(r => r.truthOff).filter(x => x != null)), auto: m('auto'), none: m('none'), held: m('held'), bass: m('bass'), ms: mean(rs.map(r => r.ms)) }
}
const pct = x => Number.isFinite(x) ? (100 * x).toFixed(1).padStart(5) : '    -'
if (process.argv.includes('--rows')) for (const r of rows) console.log(r.file.padEnd(44), 'frame', pct(r.auto.frame.f), 'macro', pct(r.auto.frame.macro), 'P', pct(r.auto.frame.p), 'R', pct(r.auto.frame.r), ' change', pct(r.auto.change.f), ' cover', pct(r.auto.cover), '/', pct(r.truthCover), ' bass', pct(r.bass.frame.f), ' ', r.ms, 'ms')
for (const src of [null, 'piano-midi.de', 'maestro']) {
  const S = summary(src)
  console.log(`${(src || 'all').padEnd(14)} ${String(S.files).padStart(3)} files  truth pedalled ${pct(S.truthCover)}%, off the beat ${pct(S.truthOff)}%`)
  for (const k of ['auto', 'bass', 'held', 'none']) console.log(`   ${k.padEnd(6)} frame F1 ${pct(S[k].frame)}  macro F1 ${pct(S[k].macro)}  change F1 ${pct(S[k].change)} (P ${pct(S[k].changeP)} R ${pct(S[k].changeR)})  pedalled ${pct(S[k].cover)}%  off the beat ${pct(S[k].off)}%`)
  if (!src) console.log(`   ${S.ms.toFixed(0)} ms a file on average`)
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ style, opts, rows, summary: { all: summary(null), pianoMidi: summary('piano-midi.de'), maestro: summary('maestro') } }, null, 1))
