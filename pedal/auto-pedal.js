// Automatic sustain pedal (CC 64) for a MIDI file that has none.
//
//   import { applyAutoPedal, hasSustainPedal, beatsFromMidi } from './pedal/auto-pedal.js'
//   const s = midiToSchedule(midi)                        // notation3d/midi-score.js
//   applyAutoPedal(s, { mode: 'missing', beats: beatsFromMidi(midi) })
//   // s.controlChanges now holds CC 64 events where the file had none; s.autoPedal says what was done
//
// How (pedal/README.md has the sources and the numbers):
// 1. The notes are grouped into onsets (chords within 35 ms). Every onset is a place the pedal may change.
// 2. A dynamic programme splits the piece into segments, each pedalled or dry, maximising over the
//    pedalled ones   harmony + open * length - blur * dissonance - silence * silent time,
//    less a cost per change (lower on a strong beat). Over each pair of notes the pedal makes sound
//    together that the fingers didn't, both decaying at a rate set by their register:
//      harmony:    the overlap weighted by consonance (fifths, thirds, octaves: the chord ringing);
//      dissonance: the overlap weighted by roughness (the semitone and its inversions worst, a
//                  minor second worse than a minor ninth, low clashes muddier than high ones);
//    open is the pedal's own resonance (every string free), and the silent time is when no key is
//    held, which the pedal would fill: a rest or a staccato undone. A key struck again ends its old
//    note's ring. So broken chords are pedalled and changed where the harmony moves (the new bass
//    note clashes with the old), staccato, rests and muddy low runs are left dry, and treble
//    passagework over a held bass is pedalled through.
// 3. Timing as measured on players (the MAESTRO files in midis/; Repp 1996): a change is a legato
//    ("syncopated") pedal, up just after the new onset (50 ms) and down again 120 ms later, so the
//    new notes are caught under the fingers and the old ones damped; where the new notes are let go
//    sooner than that, the pedal changes on the onset itself. The first press after a dry stretch is
//    just after its onset. Depth is full, or partial (half pedal) where the blur is near the gain.
//
// Pure JS, no DOM: runs in a page, a worker or Node. All times in seconds.

const PIANO_PROGRAMS = new Set([0, 1, 2, 3, 4, 5, 6, 7])

// presets: blur weighs the dissonance, change the cost of a pedal change, beat how much cheaper a change is on a beat
export const PEDAL_STYLES = {
  // fitted on the 113 pedalled piano files in midis/ (pedal/README.md): the default
  classical: { harmony: 1, ring: 0, blur: 10, silence: 10, open: 1, change: 0.35, beat: 0.8, offbeat: 0.3 },
  // more pedal, longer segments, less care for blur (Chopin, Liszt, Rachmaninoff)
  romantic: { harmony: 1, ring: 0, blur: 5, silence: 6, open: 1.6, change: 0.4, beat: 0.8, offbeat: 0.3 },
  // washes of sound held through passing dissonance (Debussy, Ravel, Satie)
  impressionist: { harmony: 1, ring: 0, blur: 6, silence: 6, open: 1.4, change: 0.4, beat: 0.8, offbeat: 0.3 },
  // little pedal: Baroque and early Classical, counterpoint, scales
  dry: { harmony: 1, ring: 0, blur: 20, silence: 15, open: 0.6, change: 0.25, beat: 0.8, offbeat: 0 },   // (an off-beat cost loses dry's changes on the beat too)
  // a change on every chord, on the beat (pop and film arrangements)
  pop: { harmony: 1, ring: 0, blur: 8, silence: 8, open: 1.2, change: 0.5, beat: 0.95, offbeat: 0.3 },
}

const DEFAULTS = {
  style: 'classical',
  pivot: 76,           // roughness falls with register: 1 at a pivot-30 lower note, 0 at the pivot...
  floor: 0.5,          // ...but never below this
  offbeat: 0,          // the cost a change off the beat adds, where the file has beats
  chordWindow: 0.035,  // onsets this close are one chord
  upLag: 0.05,         // pedal up this long after the onset that changes it (MAESTRO median 53 ms)
  downGap: 0.12,       // and down again this long after it goes up (MAESTRO median 155 ms, piano-midi.de 111)
  minGap: 0.04,        // the dampers need this long on the strings to stop them at all
  clear: 0.2,          // and this long to take the old harmony down by about 20 dB (Dussek's grands and
                       // uprights: 12 dB after 120 ms, 20 after 200, 25 after 250; pedal/README.md)
  preLift: 0.15,       // the earliest the pedal comes up before a new onset, where the new notes are let
                       // go too soon to be caught after a full change
  maxEvents: 16,       // the longest pedal segment, in onsets... (16 and 5 s score as 32 and 8 do, 3x faster)
  maxSpan: 5,          // ...and in seconds (a single onset may be longer)
  tail: 1.2,           // the last chord rings this long after its written end under the pedal
  depth: 'auto',       // 'auto': partial pedal where the blur is close to the gain; 'full': 127 always
  minValue: 80,        // the shallowest partial pedal
  channels: null,      // the channels to write CC 64 on; else every piano channel that has notes
  beats: null,         // [{ time, strength }] strength 1 downbeat, 0.5 beat, 0.25 half beat (beatsFromMidi)
}

// a note's ring time constant by register (s): a bass string rings for many seconds, the top octave briefly
const TAU = [3.0, 1.6, 0.8, 0.4]
const tauClass = p => p < 40 ? 0 : p < 60 ? 1 : p < 80 ? 2 : 3

// roughness of an interval by its class (semitones mod 12); the semitone and major seventh worst
const IC_ROUGH = [0, 1, 0.55, 0.12, 0.06, 0.08, 0.3, 0.02, 0.08, 0.1, 0.45, 0.85]
// consonance of an interval: what the pedal adds when it holds two notes together (the harmony ringing)
const IC_CONS = [1, 0, 0.1, 0.6, 0.8, 0.6, 0.15, 0.9, 0.6, 0.7, 0.2, 0]
export function consonance(a, b) {
  const d = Math.abs(a - b)
  return d === 0 ? 0 : IC_CONS[d % 12] * (d < 24 ? 1 : 0.6)
}
export function roughness(a, b, pivot = 76, floor = 0.25) {
  const lo = Math.min(a, b), d = Math.abs(a - b)
  if (d === 0) return 0
  const close = d < 12 ? 1 : d < 24 ? 0.55 : 0.3
  const register = Math.min(1.6, Math.max(floor, (pivot - lo) / 30))
  return IC_ROUGH[d % 12] * close * register
}

/** Whether a schedule already presses the sustain pedal (a file that only resets it to 0 doesn't). */
export function hasSustainPedal(schedule) {
  return (schedule.controlChanges || []).some(c => c.controller === 64 && c.channel !== 9 && c.value >= 64)
}

/** Beat times and strengths from a tonejs Midi's time signatures, or null where the file isn't on a grid
 *  (a recorded performance at the default 120 bpm, as the MAESTRO files are). */
export function beatsFromMidi(midi) {
  const h = midi.header, ppq = h.ppq || 480
  const notes = midi.tracks.flatMap(t => t.notes)
  if (!notes.length) return null
  // is the music on the beat grid? (onsets within 1/24 beat of a sixteenth)
  const sub = ppq / 4
  let on = 0
  for (const n of notes) { const r = n.ticks % sub; if (Math.min(r, sub - r) <= ppq / 24) on++ }
  if (on / notes.length < 0.6) return null
  const lastTick = Math.max(...notes.map(n => n.ticks + n.durationTicks))
  const sigs = (h.timeSignatures?.length ? h.timeSignatures : [{ ticks: 0, timeSignature: [4, 4] }]).slice().sort((a, b) => a.ticks - b.ticks)
  const beats = []
  for (let i = 0; i < sigs.length; i++) {
    const [num, den] = sigs[i].timeSignature || [4, 4]
    const beat = ppq * 4 / den, end = i + 1 < sigs.length ? sigs[i + 1].ticks : lastTick + beat
    // compound metres (6/8, 9/8, 12/8) count in dotted beats
    const compound = den === 8 && num % 3 === 0 && num > 3
    const step = compound ? beat * 3 : beat, perBar = compound ? num / 3 : num
    let k = 0
    for (let t = sigs[i].ticks; t < end; t += step / 2, k++) {
      const inBar = k % (perBar * 2)
      const strength = inBar === 0 ? 1 : inBar % 2 === 1 ? 0.25 : perBar === 4 && inBar === 4 ? 0.75 : 0.5
      beats.push({ time: h.ticksToSeconds(t), strength })
    }
  }
  return beats
}

// a small binary min-heap on .key
class Heap {
  constructor() { this.a = [] }
  get size() { return this.a.length }
  peek() { return this.a[0] }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].key <= a[i].key) break; [a[p], a[i]] = [a[i], a[p]]; i = p } }
  pop() {
    const a = this.a, top = a[0], last = a.pop()
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].key < a[m].key) m = l; if (r < a.length && a[r].key < a[m].key) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m } }
    return top
  }
}

/**
 * The sustain pedal for a list of notes.
 * @param {{midi:number,time:number,duration:number,velocity:number}[]} notes
 * @param {object} [options]  see DEFAULTS and PEDAL_STYLES; `amount` (0..1, 0.5 the style itself) scales the blur
 * @returns {{ events: {time:number,value:number}[], segments: {start:number,end:number,value:number,gain:number,blur:number}[], stats: object }}
 */
export function autoPedal(notes, options = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const style = PEDAL_STYLES[options.style || DEFAULTS.style] || PEDAL_STYLES.classical
  const o = { ...DEFAULTS, ...style, ...options }
  if (options.amount != null) o.blur = style.blur * Math.pow(4, 1 - 2 * Math.min(1, Math.max(0, options.amount)))
  const ns = notes.filter(n => n.duration > 0).slice().sort((a, b) => a.time - b.time)
  if (!ns.length) return { events: [], segments: [], stats: { onsets: 0, changes: 0, pedalled: 0, ms: 0 } }

  // 1. onsets
  const ev = []   // { t, notes: [] }
  for (const n of ns) {
    const last = ev[ev.length - 1]
    if (last && n.time - last.t <= o.chordWindow) last.notes.push(n)
    else ev.push({ t: n.time, notes: [n] })
  }
  const K = ev.length
  const songEnd = ns.reduce((m, n) => Math.max(m, n.time + n.duration), 0)
  const T = i => i < K ? ev[i].t : songEnd + o.tail

  // beat strength of each onset (the strongest beat within 40 ms)
  const strength = new Float64Array(K)
  if (o.beats?.length) {
    const B = o.beats; let j = 0
    for (let i = 0; i < K; i++) {
      while (j < B.length && B[j].time < ev[i].t - 0.04) j++
      let s = 0
      for (let k = j; k < B.length && B[k].time <= ev[i].t + 0.04; k++) s = Math.max(s, B[k].strength)
      strength[i] = s
    }
  }

  // carry-in: notes begun before onset a and still held as the pedal goes down after it
  const tones = ns.map(n => ({ p: n.midi, s: n.time, e: n.time + n.duration, v: n.velocity ?? 0.7, c: tauClass(n.midi) }))
  const toneOf = new Map(ns.map((n, i) => [n, tones[i]]))
  // a key struck again takes over its string: the old note's ring ends there (cap)
  { const last = new Map(); for (let i = tones.length - 1; i >= 0; i--) { const x = tones[i]; x.cap = last.get(x.p) ?? Infinity; last.set(x.p, x.s) } }
  const kOf = []  // pair class -> decay rate of the product of two envelopes
  for (let a = 0; a < 4; a++) { kOf[a] = []; for (let b = 0; b < 4; b++) kOf[a][b] = 1 / TAU[a] + 1 / TAU[b] }

  // the time no key is held under the fingers, as a prefix sum on a 10 ms grid (the pedal filling a
  // written silence undoes a staccato or a rest: piano-midi.de's players pedal 71% of the seconds with
  // no silence in them and 20% of those more than 40% silent)
  const G0 = ns[0].time, DT = 0.01, NG = Math.ceil((songEnd + o.tail + 1 - G0) / DT) + 2
  const cover = new Int32Array(NG + 1)
  for (const n of ns) { cover[Math.max(0, Math.floor((n.time - G0) / DT))]++; cover[Math.min(NG, Math.ceil((n.time + n.duration - G0) / DT))]-- }
  const silentPre = new Float64Array(NG + 1)
  for (let i = 0, c = 0; i < NG; i++) { c += cover[i]; silentPre[i + 1] = silentPre[i] + (c > 0 ? 0 : DT) }
  const silent = (t1, t2) => { const i = Math.max(0, Math.min(NG, Math.round((t1 - G0) / DT))), j = Math.max(0, Math.min(NG, Math.round((t2 - G0) / DT))); return j > i ? silentPre[j] - silentPre[i] : 0 }

  // 2. segment values, for the segment of onsets a..b-1 pedalled until onset b (P, just after it):
  //   ring(P)  = sum v tau (e^{-(e-s)/tau} - e^{-(P-s)/tau}) over notes whose written end is before P
  //   pair(P)  = sum w C (e^{-k(tw-t0)} - e^{-k(P-t0)}) over pairs whose written overlap ends (tw) before P,
  //              w the pair's roughness (blur) or its consonance (harmony)
  //   value    = harmony H + ring R + open (P - Ta) - blur D - silence S
  // Each sum is X - sum_class Y_c e^{-k_c (P - Ta)}, kept per decay class, a pending heap admitting
  // each note or pair as P passes its written end, so a segment costs O(1) once its notes are in.
  const W = o.maxEvents
  const value = [], gainOf = [], blurOf = []
  let held = []   // tones sounding under the fingers at the current onset
  let heldIdx = 0
  for (let a = 0; a < K; a++) {
    const Ta = ev[a].t, catchAt = Ta + o.upLag + o.downGap
    // notes held from before onset a, and still held when the pedal goes down
    while (heldIdx < tones.length && tones[heldIdx].s < Ta - 1e-9) held.push(tones[heldIdx++])
    held = held.filter(x => x.e > Ta)
    const carry = held.filter(x => x.e > catchAt)
    const inSeg = []
    let rX = 0, dX = 0, hX = 0
    const rY = new Float64Array(4), dY = new Float64Array(16), hY = new Float64Array(16)
    const pend = new Heap()
    // a term X - Y e^{-k(P - Ta)} admitted at P = from, frozen at P = to (a restrike)
    // (one whose time has come already goes straight into the sums: most pairs end their written
    // overlap before the next onset, and the heap was nine tenths of the time)
    let Pnow = -Infinity
    const admit = (kind, X, Y, c) => { if (kind === 0) { rX += X; rY[c] += Y } else if (kind === 1) { dX += X; dY[c] += Y } else { hX += X; hY[c] += Y } }
    const term = (from, to, kind, X, Y, c, k) => {
      if (to <= from) return
      if (from < Pnow) admit(kind, X, Y, c); else pend.push({ key: from, kind, X, Y, c })
      if (to < Infinity) { const fX = -Y * Math.exp(-k * (to - Ta)); if (to < Pnow) admit(kind, fX, -Y, c); else pend.push({ key: to, kind, X: fX, Y: -Y, c }) }
    }
    const addTone = x => {
      const tau = TAU[x.c]
      term(x.e, x.cap, 0, x.v * tau * Math.exp(-(x.e - x.s) / tau), x.v * tau * Math.exp(-(Ta - x.s) / tau), x.c, 1 / tau)
      for (const y of inSeg) {
        // a note faded below 3% of full by the time this one starts adds nothing to hear
        if (x.p === y.p || y.v * Math.exp(-(x.s - y.s) / TAU[y.c]) < 0.03) continue
        const r = roughness(x.p, y.p, o.pivot, o.floor), h = consonance(x.p, y.p)
        const s0 = Math.max(x.s, y.s), tw = Math.max(s0, Math.min(x.e, y.e)), cap = Math.min(x.cap, y.cap)
        if (cap <= tw) continue
        const k = kOf[x.c][y.c]
        const C = x.v * y.v * Math.exp(-(s0 - x.s) / TAU[x.c] - (s0 - y.s) / TAU[y.c]) / k
        const X = C * Math.exp(-k * (tw - s0)), Y = C * Math.exp(k * (s0 - Ta)), c = x.c * 4 + y.c
        if (r > 0) term(tw, cap, 1, r * X, r * Y, c, k)
        if (h > 0) term(tw, cap, 2, h * X, h * Y, c, k)
      }
      inSeg.push(x)
    }
    for (const x of carry) addTone(x)
    const vals = [], gs = [], bs = []
    for (let b = a + 1; b <= K && b - a <= W; b++) {
      if (b > a + 1 && T(b - 1) - Ta > o.maxSpan) break
      const P = (b < K ? T(b) + o.upLag : T(b))
      while (pend.size && pend.peek().key < P) { const q = pend.pop(); admit(q.kind, q.X, q.Y, q.c) }
      Pnow = P
      for (const n of ev[b - 1].notes) addTone(toneOf.get(n))
      let R = rX, D = dX, H = hX
      const dt = P - Ta
      for (let c = 0; c < 4; c++) if (rY[c]) R -= rY[c] * Math.exp(-dt / TAU[c])
      for (let c = 0; c < 16; c++) {
        if (!dY[c] && !hY[c]) continue
        const e = Math.exp(-kOf[c >> 2][c & 3] * dt)
        D -= dY[c] * e; H -= hY[c] * e
      }
      const gain = o.harmony * Math.max(0, H) + o.ring * Math.max(0, R) + o.open * dt
      const blur = Math.max(0, D)
      // (the last chord's ring after the end is wanted, not a silence)
      vals.push(gain - o.blur * blur - o.silence * silent(Ta, Math.min(P, songEnd))); gs.push(gain); bs.push(blur)
    }
    value.push(vals); gainOf.push(gs); blurOf.push(bs)
  }

  // the DP: best[b][s] over onsets 0..b-1, the last segment pedalled (s = 1) or not
  const best = [new Float64Array(K + 1).fill(-Infinity), new Float64Array(K + 1).fill(-Infinity)]
  const from = [new Int32Array(K + 1), new Int32Array(K + 1)], fromS = [new Int8Array(K + 1), new Int8Array(K + 1)]
  best[0][0] = 0
  const cost = (a, prev, cur) => {
    if (a === 0 || (!prev && !cur)) return 0
    // cheaper on a strong beat; dearer off the beat (`offbeat`: an onset on a half beat or on no beat)
    const c = o.change * (1 - o.beat * strength[a]) + (o.beats?.length && strength[a] < 0.5 ? o.offbeat : 0)
    return prev && cur ? c : c * 0.5
  }
  for (let a = 0; a < K; a++) {
    for (const prev of [0, 1]) {
      const base = best[prev][a]
      if (base === -Infinity) continue
      // a dry segment is always one onset (dry -> dry costs nothing, so longer ones are the same)
      { const v = base - cost(a, prev, 0); if (v > best[0][a + 1]) { best[0][a + 1] = v; from[0][a + 1] = a; fromS[0][a + 1] = prev } }
      const vals = value[a]
      for (let i = 0; i < vals.length; i++) {
        const b = a + 1 + i
        // a change faster than the pedal can go down and up again
        if (prev && a > 0 && b < K && T(b) - T(a) < o.upLag + o.downGap + o.minGap && i > 0) continue
        const v = base - cost(a, prev, 1) + vals[i]
        if (v > best[1][b]) { best[1][b] = v; from[1][b] = a; fromS[1][b] = prev }
      }
    }
  }
  // walk back
  const segs = []
  let b = K, s = best[1][K] > best[0][K] ? 1 : 0
  while (b > 0) { const a = from[s][b], ps = fromS[s][b]; segs.push({ a, b, on: s }); b = a; s = ps }
  segs.reverse()
  // merge consecutive dry segments
  const merged = []
  for (const g of segs) { const l = merged[merged.length - 1]; if (l && !l.on && !g.on) l.b = g.b; else merged.push({ ...g }) }

  // 3. timing and depth
  const events = [], segments = []
  let down = false
  // the longest-held note of the onset: the one the change catches (most often the bass)
  const minHeld = i => { let m = 0; for (const n of ev[i].notes) m = Math.max(m, n.duration); return m }
  for (let i = 0; i < merged.length; i++) {
    const g = merged[i], Ta = T(g.a)
    if (!g.on) {
      if (down) { events.push({ time: Ta + o.upLag, value: 0 }); down = false }
      continue
    }
    const len = g.b - g.a - 1, gain = gainOf[g.a][len], blur = blurOf[g.a][len]
    let val = 127
    if (o.depth === 'auto' && gain > 0) {
      const ratio = o.blur * blur / gain
      if (ratio > 0.3) val = Math.round(127 - Math.min(1, (ratio - 0.3) / 0.7) * (127 - o.minValue))
    }
    const hold = minHeld(g.a)
    if (down) {
      // legato change: up after the onset, down `clear` later while the new notes are still held;
      // where they are let go sooner, down before they go and up `clear` before that, as early as
      // `preLift` ahead of the onset (the old harmony then stops a moment early, as a pianist's
      // quick change does)
      const last = events.length ? events[events.length - 1].time : -Infinity
      let dn = Math.min(Ta + o.upLag + o.clear, Ta + Math.max(0.02, hold - 0.02))
      let up = Math.min(Ta + o.upLag, dn - o.clear)
      up = Math.max(up, Ta - o.preLift, last + 0.01)
      dn = Math.max(dn, up + o.minGap)
      events.push({ time: up, value: 0 }, { time: dn, value: val })
    } else {
      // pressed after the onset (catching it) or, for a very short note, with it
      events.push({ time: Math.max(0, Ta + Math.min(0.03, hold * 0.5)), value: val })
    }
    down = true
    segments.push({ start: Ta, end: T(g.b), value: val, gain: +gain.toFixed(4), blur: +blur.toFixed(4) })
  }
  if (down) events.push({ time: songEnd + o.tail, value: 0 })
  // keep the events in order and apart
  events.sort((x, y) => x.time - y.time)

  const pedalled = segments.reduce((m, x) => m + Math.min(x.end, songEnd) - x.start, 0)
  return {
    events, segments,
    stats: {
      onsets: K, segments: segments.length,
      changes: Math.max(0, segments.length - 1),
      pedalled: +(pedalled / Math.max(1e-9, songEnd - ns[0].time)).toFixed(3),
      partial: segments.filter(x => x.value < 127).length,
      ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
    },
  }
}

// ── Una corda (CC 67) ───────────────────────────────────────────────────
// The soft pedal shifts the action so the hammers strike fewer strings: a quieter, veiled sound,
// used for whole soft passages rather than single notes. In the 12 MAESTRO files in midis/ that use
// it, the notes under it are a median 0.06-0.23 below the rest of the piece in velocity (0.31-0.51
// against 0.43-0.68), and it stays down a median 2-40 s (10 s across the files). So: the piece's
// loudness as the median velocity of the onsets within 2 s each side; una corda where that is
// below `pp` (0.3), or both below `soft` (0.5) and `drop` (0.05) under the piece's median, held at
// least `minHold` (4) seconds, joined across a louder moment shorter than `bridge`. A file whose notes
// all have one velocity (most sequenced files at 0.6-0.8) gets none. Pressed `lead` before the first soft
// onset and lifted just before the first louder one, as a pianist moves it between notes.
const UC_DEFAULTS = { soft: 0.5, drop: 0.05, pp: 0.3, window: 2, minHold: 4, bridge: 1.5, lead: 0.08 }

/** The una corda for a list of notes: { events: [{ time, value }], stats: { segments, share } }. */
export function autoUnaCorda(notes, options = {}) {
  const o = { ...UC_DEFAULTS, ...options }
  const ns = notes.filter(n => n.duration > 0).slice().sort((a, b) => a.time - b.time)
  if (ns.length < 8) return { events: [], stats: { segments: 0, share: 0 } }
  const ons = []
  for (const n of ns) { const l = ons[ons.length - 1], e = n.time + n.duration; if (l && n.time - l.t <= 0.035) { l.v = Math.max(l.v, n.velocity ?? 0.7); l.e = Math.max(l.e, e) } else ons.push({ t: n.time, v: n.velocity ?? 0.7, e }) }
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1] }
  const pieceMed = med(ons.map(x => x.v))
  const limit = Math.min(o.soft, pieceMed - o.drop)
  // windowed median (two pointers over the onsets)
  let lo = 0, hi = 0
  const soft = ons.map((x, i) => {
    while (ons[lo].t < x.t - o.window) lo++
    while (hi < ons.length && ons[hi].t <= x.t + o.window) hi++
    const m = med(ons.slice(lo, hi).map(y => y.v))
    return m < limit || m < o.pp
  })
  // runs of soft onsets: [first, last] by index
  let runs = []
  for (let i = 0; i < ons.length; i++) {
    if (!soft[i]) continue
    let j = i; while (j + 1 < ons.length && soft[j + 1]) j++
    runs.push([i, j]); i = j
  }
  // join across short louder moments, then keep the long runs
  const joined = []
  for (const r of runs) { const l = joined[joined.length - 1]; if (l && ons[r[0]].t - ons[l[1]].t < o.bridge) l[1] = r[1]; else joined.push(r.slice()) }
  const end = ns.reduce((m, n) => Math.max(m, n.time + n.duration), 0)
  const events = []
  let held = 0
  for (const [i, j] of joined) {
    // (held over a rest after the soft run only as long as its notes sound)
    let last = 0; for (let k = i; k <= j; k++) last = Math.max(last, ons[k].e)
    const t0 = ons[i].t, t1 = j + 1 < ons.length ? Math.min(ons[j + 1].t, last + o.bridge) : end
    if (t1 - t0 < o.minHold) continue
    events.push({ time: Math.max(0, t0 - o.lead), value: 127 }, { time: j + 1 < ons.length ? Math.max(t0, Math.min(t1, ons[j + 1].t - 0.03)) : end + 1, value: 0 })
    held += t1 - t0
  }
  return { events, stats: { segments: events.length / 2, share: +(held / Math.max(1e-9, end - ns[0].time)).toFixed(3) } }
}

/**
 * Add an automatic sustain pedal, and an una corda, to a schedule (midiToSchedule's: { notes,
 * controlChanges, programs }). mode: 'missing' (only where the file has none of its own, the default),
 * 'always' (replace the file's), 'off' (take the file's away), 'file' (leave it); each pedal is judged
 * on its own, so a file with a sustain pedal and no una corda gets an automatic una corda.
 * `unaCorda: false` leaves CC 67 as the file has it. Changes the schedule in place and returns it, with
 * `autoPedal` saying what was done: { mode, applied, had, stats, segments, unaCorda: { applied, had,
 * stats } }. The file's own control changes are kept as `fileControlChanges`, so a second call with
 * other options starts from them again; the `controlChanges` array stays the same object (schedules made
 * from it, such as pianist/performed.js's, see the change), so a page reloads its scheduler and nothing else.
 */
export function applyAutoPedal(schedule, options = {}) {
  const mode = options.mode || 'missing'
  if (!schedule.fileControlChanges) schedule.fileControlChanges = (schedule.controlChanges || []).slice()
  const file = schedule.fileControlChanges
  const has = cc => file.some(c => c.controller === cc && c.channel !== 9 && c.value >= 64)
  const out = schedule.controlChanges || (schedule.controlChanges = [])
  const isPiano = ch => { const p = schedule.programs?.get?.(ch); return p == null || PIANO_PROGRAMS.has(p) }
  const notes = schedule.notes.filter(n => n.channel !== 9 && isPiano(n.channel ?? 0))
  const chans = options.channels || [...new Set(notes.map(n => n.channel ?? 0))].sort((a, b) => a - b)
  const toCC = (events, cc) => events.flatMap(e => chans.map(ch => ({ time: e.time, channel: ch, controller: cc, value: e.value, auto: true })))
  // for each pedal: keep the file's, take it away, or write one
  const plan = (cc, enabled) => {
    const had = has(cc)
    if (!enabled || mode === 'file' || (mode === 'missing' && had)) return { had, keep: true }
    return { had, keep: false, write: mode !== 'off' }
  }
  const sus = plan(64, true), uc = plan(67, options.unaCorda !== false)
  const list = file.filter(c => !(c.controller === 64 && !sus.keep) && !(c.controller === 67 && !uc.keep))
  schedule.autoPedal = { mode, applied: !!sus.write, had: sus.had }
  if (sus.write) {
    const r = autoPedal(notes, options)
    list.push(...toCC(r.events, 64))
    Object.assign(schedule.autoPedal, { style: options.style || DEFAULTS.style, stats: r.stats, segments: r.segments })
  }
  schedule.autoPedal.unaCorda = { applied: !!uc.write, had: uc.had }
  if (uc.write) {
    const r = autoUnaCorda(notes, options.unaCordaOptions)
    list.push(...toCC(r.events, 67))
    schedule.autoPedal.unaCorda.stats = r.stats
  }
  list.sort((a, b) => a.time - b.time)
  out.length = 0; out.push(...list)
  return schedule
}

/** One line for a readout: what the pedals are doing. */
export function describeAutoPedal(info) {
  if (!info) return ''
  const u = info.unaCorda
  const uc = u?.applied ? (u.stats.segments ? `; una corda ${Math.round(u.stats.share * 100)}% (automatic)` : '') : u?.had && info.mode !== 'off' ? '; una corda as written' : ''
  if (!info.applied) return (info.mode === 'off' ? 'no pedal' : info.had ? 'as written in the file' : 'none in the file') + uc
  const s = info.stats
  return `automatic: ${s.changes} change${s.changes === 1 ? '' : 's'}, pedalled ${Math.round(s.pedalled * 100)}% of the time${info.had ? " (in place of the file's)" : ''}${uc}`
}
