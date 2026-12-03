// What the pianist's expressive motion reads from a piece, worked out once:
// rig.js's body expression, the behaviours (behaviours.js) and the pages that
// time things to the music (#060's jolts) all read this one analysis.
//
// From the notes as the hands play them ({ on, off, release?, velocity, pitch,
// hand, finger?, shared? }) and, where the file has one, the beat grid
// (pedal/auto-pedal.js beatsFromMidi: [{ time, strength }]):
//  energy     loudness × density over ~1.5 s, against the piece's own range, 20 a second
//  accents    onsets clearly louder than around them, and full chords
//  clusters   onsets within 40 ms, with each hand's pitches (for the phrases and the gaze)
//  phrases    [start, end, cluster index]: a gap long for the local pulse, or a long note and a breath
//  free       where the eyes may leave the keys: no leap coming and not too busy
//  chords     the played notes' onsets within 40 ms, with their loudness, length and release
//  hands      the same for each hand
//  beats      the beat grid ({ t, s }: s 1 a downbeat, 0.5 a beat), the file's or found from the onsets
// Pure: no three.js, no clock. Units: seconds.
import { velocityRange } from './stroke.js'

export const ER_HZ = 20
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x)

// onsets within 40 ms are one chord: time, loudest velocity, count, the latest
// release (up), the latest written end (off), the top pitch and its length
export function chordsOf(notes) {
  const on = notes.filter(n => (n.release ?? n.off) > n.on).sort((a, b) => a.on - b.on), out = []
  for (let i = 0; i < on.length;) {
    let j = i, v = 0, up = 0, off = 0, top = -1, topOff = 0
    while (j < on.length && on[j].on - on[i].on < 0.04) {
      const n = on[j]; v = Math.max(v, n.velocity ?? 0.7); up = Math.max(up, n.release ?? n.off); off = Math.max(off, n.off ?? up)
      if ((n.pitch ?? 0) > top) { top = n.pitch ?? 0; topOff = n.off ?? up }
      j++
    }
    out.push({ t: on[i].on, v, n: j - i, up, off, top, topDur: topOff - on[i].on })
    i = j
  }
  return out
}

/** The analysis of a piece. notes: as the hands play them; beats: the file's grid or null. */
export function analyseMusic(notes, { beats = null } = {}) {
  const F = { notes, energy: new Float32Array(1), accents: [], clusters: [], phrases: [], free: new Uint8Array(1), chords: [], hands: { L: [], R: [] }, beats: [], onsets: [], endT: 0 }
  // (the played notes: a key two fingers share, and a note with no finger, aren't the hand's own)
  const played = notes.filter(n => n.on != null && !(n.finger === 0) && !n.shared)
  F.played = played
  const [vq, vl] = played.length ? velocityRange(played) : [0.4, 0.8]
  // loudness: half against the piece's own range, half absolutely (a piece played all at one
  // level still has loud and soft); a file whose velocities are all alike says nothing: medium
  F.relOf = v => vl - vq < 0.05 ? 0.5 : v >= vl ? 1 : clamp((v - vq) / (vl - vq), 0, 1)
  F.loudness = v => 0.5 * F.relOf(v) + 0.5 * clamp((v - 0.3) / 0.7, 0, 1)
  F.energyAt = t => { const e = F.energy, x = t * ER_HZ, i = Math.floor(x); if (i < 0 || i >= e.length - 1) return 0; return e[i] + (e[i + 1] - e[i]) * (x - i) }
  F.isFree = t => { const i = Math.round(t * ER_HZ); return i >= 0 && i < F.free.length && F.free[i] === 1 }
  // impulse response of a quick dip: rises in ~60 ms, decays over ~0.35 s
  F.accentAt = t => {
    const A = F.accents; let lo = 0, hi = A.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (A[m][0] <= t) lo = m + 1; else hi = m }
    let s = 0
    for (let k = lo - 1; k >= 0; k--) { const d = t - A[k][0]; if (d > 1.5) break; s += A[k][1] * (1 - Math.exp(-d / 0.06)) * Math.exp(-d / 0.35) }
    return Math.min(1.2, s)
  }
  F.phraseAt = t => F.phrases.findIndex(([a, e]) => t >= a - 0.2 && t <= e + 0.2)
  F.nearPhraseEnd = t => F.phrases.some(([, b]) => Math.abs(b - t) < 0.5)
  F.onsetNear = t => { const c = F.chords; let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m].t < t - 0.06) lo = m + 1; else hi = m } return lo < c.length && c[lo].t <= t + 0.06 }
  F.beatGap = i => { const g = F.beats; return g[i + 1] ? g[i + 1].t - g[i].t : g[i] && g[i - 1] ? g[i].t - g[i - 1].t : 0.5 }
  // the beat at t: its period P, how far through it (ph, 0..1), its index k, and since the last onset
  F.beatAt = t => {
    const g = F.beats; let lo = 0, hi = g.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g[m].t <= t) lo = m; else hi = m - 1 }
    const b0 = g[lo] || { t: 0, s: 1 }, P = clamp(F.beatGap(lo), 0.2, 2)
    const o = F.onsets; let i = 0, j = o.length; while (i < j) { const m = (i + j) >> 1; if (o[m] <= t) i = m + 1; else j = m }
    return { P, ph: clamp((t - b0.t) / P, 0, 1), k: lo, s: b0.s, onsetAgo: i ? t - o[i - 1] : 9 }
  }
  if (!notes.length) return F

  // ── energy and accents (all the notes) ──
  const end = notes.reduce((m, n) => Math.max(m, n.off ?? n.on), 0) + 2
  const N = Math.ceil(end * ER_HZ) + 1
  const raw = new Float32Array(N)
  for (const n of notes) { const i = Math.round(n.on * ER_HZ); if (i < N) raw[i] += (n.velocity ?? 0.7) }
  const W = Math.round(0.75 * ER_HZ), ker = []
  for (let k = -2 * W; k <= 2 * W; k++) ker.push(Math.exp(-0.5 * (k / W) ** 2))
  const sm = new Float32Array(N)
  for (let i = 0; i < N; i++) { if (!raw[i]) continue; for (let k = 0; k < ker.length; k++) { const j = i + k - 2 * W; if (j >= 0 && j < N) sm[j] += raw[i] * ker[k] } }
  const sorted = [...sm].filter(x => x > 0).sort((a, b) => a - b)
  const lo = sorted[Math.floor(sorted.length * 0.1)] || 0, hi = sorted[Math.floor(sorted.length * 0.95)] || 1
  F.energy = sm.map(x => clamp((x - lo) / (hi - lo || 1), 0, 1.2))
  const on = [...notes].sort((a, b) => a.on - b.on)
  F.sorted = on
  for (let i = 0; i < on.length;) {
    let j = i, v = 0, c = 0
    while (j < on.length && on[j].on - on[i].on < 0.04) { v = Math.max(v, on[j].velocity ?? 0.7); c++; j++ }
    const e = F.energy[Math.min(N - 1, Math.round(on[i].on * ER_HZ))]
    const a = clamp((v - 0.55 - 0.25 * e) * 3 + (c >= 3 ? 0.35 : 0) + (c >= 5 ? 0.25 : 0), 0, 1)
    if (a > 0.15) F.accents.push([on[i].on, a])
    i = j
  }

  // ── clusters and phrases ──
  const cl = F.clusters
  for (let i = 0; i < on.length;) {
    let j = i, e = 0
    const h = { L: [], R: [] }
    while (j < on.length && on[j].on - on[i].on < 0.04) { h[on[j].hand === 'L' ? 'L' : 'R'].push(on[j].pitch); e = Math.max(e, on[j].off ?? on[j].on + 0.3); j++ }
    cl.push({ t: on[i].on, end: e, h, mean: on.slice(i, j).reduce((s, n) => s + n.pitch, 0) / (j - i) })
    i = j
  }
  const ioi = cl.slice(1).map((c, k) => c.t - cl[k].t).sort((a, b) => a - b)
  const med = ioi[Math.floor(ioi.length / 2)] || 0.25
  let start = cl[0].t, lastSplit = cl[0].t
  for (let k = 1; k < cl.length; k++) {
    const gap = cl[k].t - cl[k - 1].t, held = cl[k - 1].end - cl[k - 1].t
    const brk = gap > Math.max(0.32, 2.6 * med) || (held > Math.max(0.6, 3 * med) && gap > 1.6 * med)
    // never longer than ~9 s without a breath
    if ((brk && cl[k].t - start > 1.5) || cl[k].t - lastSplit > 9) { F.phrases.push([start, cl[k - 1].end, k]); start = lastSplit = cl[k].t }
  }
  F.phrases.push([start, cl[cl.length - 1].end, cl.length])

  // ── free time for the eyes: no leap coming, not too busy ──
  const free = F.free = new Uint8Array(N), busy = new Float32Array(N), need = new Uint8Array(N)
  const prev = { L: null, R: null }
  for (const c of cl) {
    const i = Math.round(c.t * ER_HZ); if (i >= N) break
    busy[i] += 1
    for (const s of ['L', 'R']) {
      const ps = c.h[s]; if (!ps.length) continue
      const m = ps.reduce((a, b) => a + b, 0) / ps.length
      // a jump of more than ~a sixth, or a hand coming in after a rest: look
      if (prev[s] === null || Math.abs(m - prev[s][0]) > 9 || c.t - prev[s][1] > 2.5) for (let k = Math.max(0, i - Math.round(0.8 * ER_HZ)); k <= Math.min(N - 1, i + Math.round(0.25 * ER_HZ)); k++) need[k] = 1
      prev[s] = [m, c.t]
    }
  }
  let acc = 0
  for (let i = 0; i < N; i++) { acc += busy[i] - (i >= ER_HZ ? busy[i - ER_HZ] : 0); free[i] = !need[i] && acc < 7 ? 1 : 0 }

  // ── the played chords, each hand's, the onsets and the beat grid ──
  F.chords = chordsOf(played)
  for (const s of ['L', 'R']) F.hands[s] = chordsOf(played.filter(n => n.hand === s))
  F.onsets = F.chords.map(c => c.t)
  F.endT = F.chords.reduce((m, g) => Math.max(m, g.up), 0)
  if (beats && beats.length) F.beats = beats.filter(b => b.strength >= 0.5).map(b => ({ t: b.time, s: b.strength }))
  else {
    const all = F.chords, d = all.slice(1).map((g, k) => g.t - all[k].t).filter(x => x > 0.06).sort((a, b) => a - b)
    let P = d[Math.floor(d.length / 2)] || 0.5
    while (P < 0.35) P *= 2
    while (P > 1) P /= 2
    let last = -Infinity, n = 0
    for (const g of all) if (g.t - last >= 0.8 * P) { F.beats.push({ t: g.t, s: n++ % 4 === 0 ? 1 : 0.5 }); last = g.t }
  }
  return F
}
