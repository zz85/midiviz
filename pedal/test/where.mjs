// node pedal/test/where.mjs [--files regex] [--auto]
// Where the players' pedal changes land, in the pedalled piano files of midis/: on which beats of
// the bar, on a chord change (#041's harmony/harmony.js), at a phrase end (the phrase rule of
// pianist/rig.js), each against how often an onset of the music lands there by chance. With
// --auto, the same for the automatic pedal (pedal/auto-pedal.js) on the same notes.
//   change: the pedal up and down again within 0.5 s (a legato change); lift: up longer than that.
//   Each is placed at the onset it follows: the last onset at or before the release, within 0.3 s.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { midiToSchedule } from '../../notation3d/midi-score.js'
import { beatGrid, analyze } from '../../harmony/harmony.js'
import { autoPedal, beatsFromMidi } from '../auto-pedal.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { Midi } = createRequire(import.meta.url)(path.join(root, 'tonejs-midi.js'))
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const filter = new RegExp(arg('--files', '.')), AUTO = process.argv.includes('--auto')
const SKIP = /^(beethoven_sym|mozart_sym|mozart_eine|dvorak|pachelbel|handel|vivaldi|river|bach_8|bach_toccata|grieg_morning|liszt_s164)/

// phrases as pianist/rig.js's analyseForm finds them: a gap long for the local pulse, or a long note then a breath
function phraseEnds(cl) {
  const ioi = cl.slice(1).map((c, k) => c.t - cl[k].t).sort((a, b) => a - b), med = ioi[ioi.length >> 1] || 0.25
  const starts = new Set()
  let start = cl[0].t, last = cl[0].t
  for (let k = 1; k < cl.length; k++) {
    const gap = cl[k].t - cl[k - 1].t, held = cl[k - 1].end - cl[k - 1].t
    const brk = gap > Math.max(0.32, 2.6 * med) || (held > Math.max(0.6, 3 * med) && gap > 1.6 * med)
    if ((brk && cl[k].t - start > 1.5) || cl[k].t - last > 9) { starts.add(k); start = last = cl[k].t }
  }
  return starts   // the onset index each new phrase starts at
}

function events(ccs) {
  // releases, each a change or a lift
  const out = []
  let down = false
  for (let i = 0; i < ccs.length; i++) {
    const on = ccs[i].value >= 64
    if (down && !on) {
      const next = ccs.slice(i + 1).find(c => c.value >= 64)
      out.push({ t: ccs[i].time, kind: next && next.time - ccs[i].time <= 0.5 ? 'change' : 'lift' })
    }
    down = on
  }
  return out
}

const tally = () => ({ n: 0, down: 0, beat: 0, off: 0, chord: 0, phrase: 0 })
const T = { file: { change: tally(), lift: tally() }, auto: { change: tally(), lift: tally() }, base: tally() }
const cover = { chords: 0, chordsChanged: 0, chordsAuto: 0, phrases: 0, phrasesLift: 0, phrasesAny: 0, phrasesAutoAny: 0, downbeats: 0, downbeatsChanged: 0, downbeatsAuto: 0 }
let files = 0, gridFiles = 0
for (const f of fs.readdirSync(path.join(root, 'midis')).filter(f => /\.mid$/.test(f) && !SKIP.test(f) && filter.test(f)).sort()) {
  const midi = new Midi(fs.readFileSync(path.join(root, 'midis', f))), s = midiToSchedule(midi)
  const notes = s.notes.filter(n => n.channel !== 9)
  const ped = s.controlChanges.filter(c => c.controller === 64)
  if (ped.filter(c => c.value >= 64).length < 10) continue
  files++
  const ch = ped[0].channel, ref = ped.filter(c => c.channel === ch)
  // onsets
  const cl = []
  for (const n of notes) { const l = cl.at(-1); if (l && n.time - l.t < 0.04) l.end = Math.max(l.end, n.time + n.duration); else cl.push({ t: n.time, end: n.time + n.duration }) }
  const pStart = phraseEnds(cl)
  // beats (only a file on its grid: the MAESTRO recordings aren't)
  const g = beatGrid(midi), onGrid = g.aligned >= 0.6
  if (onGrid) gridFiles++
  const beatOf = t => {   // 'down' within 60 ms of a downbeat, 'beat' of another beat, else 'off'
    if (!onGrid) return null
    let best = null, d = 0.06
    for (const b of g.beats) { if (b.time > t + d) break; const e = Math.abs(b.time - t); if (e <= d) { d = e; best = b } }
    return !best ? 'off' : best.strength === 1 ? 'down' : 'beat'
  }
  // chord changes (#041), as times
  const H = analyze(notes.map(n => ({ pitch: n.midi, on: n.time, off: n.time + n.duration, velocity: n.velocity })), { beats: onGrid ? g.beats : null, aligned: g.aligned })
  const chordT = H.chords.slice(1).map(c => c.start)
  const near = (arr, t, tol) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; arr[m] < t - tol ? lo = m + 1 : hi = m } return lo < arr.length && arr[lo] <= t + tol }
  const onsetT = cl.map(c => c.t)
  const at = t => { let lo = 0, hi = cl.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (cl[m].t <= t + 1e-6) { a = m; lo = m + 1 } else hi = m - 1 } return a >= 0 && t - cl[a].t <= 0.3 ? a : -1 }
  const mark = (tl, k) => {
    tl.n++
    const b = beatOf(cl[k].t); if (b) tl[b]++
    if (near(chordT, cl[k].t, 0.12)) tl.chord++
    if (pStart.has(k)) tl.phrase++
  }
  for (let k = 0; k < cl.length; k++) mark(T.base, k)
  const fileEv = events(ref)
  const used = new Set()
  for (const e of fileEv) { const k = at(e.t); if (k >= 0) { mark(T.file[e.kind], k); used.add(k) } }
  const autoEv = AUTO ? events(autoPedal(notes, { beats: beatsFromMidi(midi) }).events) : []
  const autoUsed = new Set()
  for (const e of autoEv) { const k = at(e.t); if (k >= 0) { mark(T.auto[e.kind], k); autoUsed.add(k) } }
  // the other way round: of the chord changes, phrase starts and downbeats, how many get a pedal change
  const onsetAt = t => { const k = at(t + 0.12); return k >= 0 && Math.abs(cl[k].t - t) <= 0.12 ? k : -1 }
  for (const t of chordT) { const k = onsetAt(t); if (k < 0) continue; cover.chords++; if (used.has(k)) cover.chordsChanged++; if (autoUsed.has(k)) cover.chordsAuto++ }
  for (const k of pStart) {
    cover.phrases++
    const lifted = fileEv.some(e => e.kind === 'lift' && Math.abs(e.t - cl[k].t) < 0.6 || e.kind === 'lift' && e.t < cl[k].t && e.t > cl[k - 1].t)
    if (lifted) cover.phrasesLift++
    const any = ev => ev.some(e => e.t < cl[k].t + 0.3 && e.t > cl[k - 1].t)   // a release between the phrase's last onset and just after the next phrase's first
    if (any(fileEv)) cover.phrasesAny++
    if (any(autoEv)) cover.phrasesAutoAny++
  }
  if (onGrid) for (const b of g.beats) if (b.strength === 1) { const k = onsetAt(b.time); if (k < 0) continue; cover.downbeats++; if (used.has(k)) cover.downbeatsChanged++; if (autoUsed.has(k)) cover.downbeatsAuto++ }
}

const pc = (a, b) => b ? (100 * a / b).toFixed(0).padStart(3) + '%' : '  - '
const row = (name, t) => {
  const g = t.down + t.beat + t.off
  console.log(`  ${name.padEnd(22)} ${String(t.n).padStart(6)}   downbeat ${pc(t.down, g)}  other beat ${pc(t.beat, g)}  off the beat ${pc(t.off, g)}   on a chord change ${pc(t.chord, t.n)}   at a phrase start ${pc(t.phrase, t.n)}`)
}
console.log(`${files} pedalled files (${gridFiles} on a beat grid; the beats count only those)`)
row('every onset (chance)', T.base)
row('the files\' changes', T.file.change)
row('the files\' lifts', T.file.lift)
if (AUTO) { row('automatic changes', T.auto.change); row('automatic lifts', T.auto.lift) }
console.log(`  of the chord changes, the files change the pedal at ${pc(cover.chordsChanged, cover.chords)}${AUTO ? `, the automatic pedal at ${pc(cover.chordsAuto, cover.chords)}` : ''} (${cover.chords})`)
console.log(`  of the downbeats with an onset, the files change at ${pc(cover.downbeatsChanged, cover.downbeats)}${AUTO ? `, automatic ${pc(cover.downbeatsAuto, cover.downbeats)}` : ''} (${cover.downbeats})`)
console.log(`  of the phrase starts, the files lift before ${pc(cover.phrasesLift, cover.phrases)}, lift or change ${pc(cover.phrasesAny, cover.phrases)}${AUTO ? `, automatic ${pc(cover.phrasesAutoAny, cover.phrases)}` : ''} (${cover.phrases})`)
