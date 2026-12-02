// Expressive gestures for the #032 pianist: single, timed movements read from
// the score, on top of the continuous expression in rig.js (lean, sway, the
// accent nod) and the functional wrist strokes in stroke.js.
//
// Hands (in a hand's free time after it lets go):
//  float   - after a soft or sustained chord, a phrase end or the last chord:
//            the wrist leads the hand up 8-18 cm, the forearm turns the palm
//            outward and up, the fingers uncurl, it hangs, and it comes back
//            down before the next note (Lang Lang, Grimaud, Cho)
//  flick   - after a loud short chord: a quick rebound up and back
//            (Yuja Wang, Argerich)
// Head:
//  intake  - the chin comes up just before a phrase or a loud entry and comes
//            down onto it (Lang Lang, Kissin)
//  throw   - head back, eyes closed, after a climax chord or the last chord
//            (Lang Lang, Grimaud)
//  beatNod - a nod on each beat in driving, regular passages (Argerich, Gould)
//  shake   - a burst of 3-5 side-to-side swings on the beat in a loud phrase,
//            the eyes staying on the keys (Alice Sara Ott)
//  tremble - a small roll vibrato of the head under a long melody note
//            (Uchida, Lang Lang)
//  sink    - the head curls toward the keys in quiet passages (Uchida, Pires)
//
// The timings and sizes are first guesses from memory of concert videos, not
// measured yet (research/02_gestures.md lists what to measure).
//
// Pure functions of the note list and song time (a hash per event, no
// Math.random), so seeking, stills and the MP4 export replay the same motion.
// Units: cm and radians. Hand: [lift, tilt (> 0 wrist up), roll (> 0 the
// little-finger side down, the palm turning up), open (0..1 the free fingers
// uncurl)]. Head: pitch (> 0 up), yaw (> 0 to her left), roll, lid (0..1
// closed), back (0..1, the torso leaning back with the head).
import { velocityRange } from './stroke.js'

// how much of each gesture a style has: 0 = never, 1 = the full rate and size
// (sizes go with the square root, rates with the value itself)
export const GESTURE_STYLES = {
  still:    { float: 0,    flick: 0,    intake: 0,    throw: 0,    beatNod: 0,    shake: 0,   tremble: 0,    sink: 0 },
  natural:  { float: 0.5,  flick: 0.4,  intake: 0.5,  throw: 0.45, beatNod: 0.35, shake: 0,   tremble: 0.3,  sink: 0.4 },
  lyrical:  { float: 0.85, flick: 0.15, intake: 0.55, throw: 0.35, beatNod: 0.15, shake: 0,   tremble: 0.9,  sink: 1 },
  romantic: { float: 1,    flick: 0.6,  intake: 1,    throw: 1,    beatNod: 0.4,  shake: 0.3, tremble: 0.6,  sink: 0.5 },
  rhythmic: { float: 0.25, flick: 1,    intake: 0.6,  throw: 0.4,  beatNod: 1,    shake: 0.5, tremble: 0.1,  sink: 0.2 },
  ott:      { float: 0.6,  flick: 0.8,  intake: 0.8,  throw: 0.8,  beatNod: 0.6,  shake: 1,   tremble: 0.3,  sink: 0.3 },
}
// the shape of each gesture, as the planner makes it at size 1 (#058's sliders):
// heights in cm, angles in degrees, times in seconds or as a factor
export const GESTURE_SHAPE = {
  float: { height: 12, palm: 35, wrist: 26, open: 1, hold: 1 },
  flick: { height: 8, palm: 9, rise: 0.16 },
  intake: { angle: 7, lead: 0.45 },
  throw: { angle: 15, hold: 1 },
  // (measured in a pianist's parody video, pianist/research/02_gestures.md: a nod takes the whole beat,
  // 45 % down, its lowest 30 ms before the onset; a shake swings once a beat, 13 degrees each way)
  beatNod: { angle: 2.5, down: 0.45, early: 0.03 },
  shake: { angle: 13, swings: 4, decay: 0.88 },
  tremble: { angle: 1.7, hz: 2.4 },
  sink: { angle: 6 },
}
export const GESTURE_KINDS = Object.keys(GESTURE_SHAPE)
export const GESTURE_LABELS = { float: 'Float', flick: 'Flick', intake: 'Intake', throw: 'Throw back', beatNod: 'Beat nod', shake: 'Head shake', tremble: 'Tremble', sink: 'Sink' }
const DEG = Math.PI / 180
export const GESTURE_STYLE_NAMES = { still: 'Still (Zimerman, Pollini)', natural: 'Natural', lyrical: 'Lyrical (Uchida)', romantic: 'Romantic (Lang Lang, Grimaud)', rhythmic: 'Rhythmic (Argerich, Gould)', ott: 'Head shakes (Alice Sara Ott)' }

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x)
const smooth = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u))
const smoother = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (6 * u - 15) + 10))
const bump = u => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2)
const hash = (k, s = 0) => { const x = Math.sin(k * 127.1 + s * 311.7 + 0.5) * 43758.5453; return x - Math.floor(x) }
const key = t => Math.round(t * 100)

// onsets within 40 ms are one chord: time, loudest velocity, count, the
// earliest release (up), the latest written end (off), the top pitch
function groupsOf(notes) {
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

/**
 * notes: [{ on, off, release?, velocity? (0..1), pitch?, hand ('L' | 'R') }]
 * opts: { style (a GESTURE_STYLES name or an object of amounts), amount (× every
 * gesture, 1 = the style as it is), beats ([{ time, strength }] from
 * pedal/auto-pedal.js beatsFromMidi, or null to estimate them),
 * phrases ([[start, end], ...], rig.js analyseForm), energyAt (t → 0..1.2),
 * shape (GESTURE_SHAPE's fields to change), always (every gesture whose rate isn't 0 is taken
 * wherever its music allows, with no draw: #058's drills) }
 * Returns { events, hand(side, t) → [lift, tilt, roll, open], head(t) → { pitch, yaw, roll, lid, back } }.
 */
export function planGestures(notes, { style = 'natural', amount = 1, beats = null, phrases = [], energyAt = () => 0.5, shape = null, always = false } = {}) {
  const SH = {}
  for (const k of GESTURE_KINDS) SH[k] = { ...GESTURE_SHAPE[k], ...(shape?.[k] || {}) }
  // (a draw: under p it happens; always: whenever p > 0)
  const draw = (h, p) => always ? p > 0 : h < p
  const S = typeof style === 'string' ? GESTURE_STYLES[style] || GESTURE_STYLES.natural : style
  const A = {}
  for (const k of Object.keys(GESTURE_STYLES.natural)) A[k] = Math.max(0, (S[k] ?? 0) * amount)
  const rate = k => Math.min(1, A[k]), size = k => Math.sqrt(A[k])
  const events = []
  const own = notes.filter(n => n.on != null)
  if (!own.length) return emptyPlan()
  const [vq, vl] = velocityRange(own)
  // (half against the piece's own range, half absolutely, as stroke.js: a piece played all at one level still has loud and soft)
  // (a file whose velocities are all alike, as many are, says nothing of loud and soft: medium)
  const relOf = v => vl - vq < 0.05 ? 0.5 : v >= vl ? 1 : clamp((v - vq) / (vl - vq), 0, 1)
  const loudness = v => 0.5 * relOf(v) + 0.5 * clamp((v - 0.3) / 0.7, 0, 1)
  const all = groupsOf(own)
  const endT = all.reduce((m, g) => Math.max(m, g.up), 0)
  const nearPhraseEnd = t => phrases.some(([, b]) => Math.abs(b - t) < 0.5)

  // ── Hands ──
  for (const side of ['L', 'R']) {
    const gs = groupsOf(own.filter(n => n.hand === side))
    let lastAt = -Infinity
    for (let k = 0; k < gs.length; k++) {
      const g = gs[k]
      // the hand is free from the last release of everything sounding before
      // the next onset (a chord let go while an earlier key is held isn't free)
      let r = g.up
      for (let j = 0; j <= k; j++) r = Math.max(r, gs[j].up)
      const next = gs[k + 1], nOn = next ? next.t : Infinity
      if (next && next.t < r + 0.02) continue
      const w = nOn - r, last = !next, loud = loudness(g.v), dur = g.up - g.t, hk = key(g.t) + (side === 'L' ? 7 : 3)
      if (r - lastAt < 1.2) continue
      // a flick: a loud short chord with a rest after it
      // (loud for the piece too: a piece played all at one level has no flicks)
      const rel = relOf(g.v)
      if (loud >= 0.6 && rel >= 0.75 && dur < 0.35 && w >= 0.35 && draw(hash(hk, 1), rate('flick') * (0.3 + 0.6 * clamp((loud - 0.6) / 0.3, 0, 1)))) {
        const s = size('flick'), D = Math.min(last ? 1.4 : w - 0.1, 0.9)
        events.push({ kind: 'flick', side, t: r - 0.02, end: r - 0.02 + D, D, H: s * SH.flick.height * (0.6 + 0.75 * loud) * (0.8 + 0.4 * hash(hk, 2)), R: s * SH.flick.palm * DEG, rise: SH.flick.rise })
        lastAt = r; continue
      }
      // a float: a phrase end, a chord left sounding (the pedal or a written
      // note longer than the hand holds it), the last chord
      if ((w >= 0.9 || last) && loud < 0.9) {
        const ph = nearPhraseEnd(g.up) || nearPhraseEnd(g.off), sus = g.off - r > 0.25 || (g.n >= 2 && dur >= 0.4)
        const p = rate('float') * (0.12 + 0.45 * ph + 0.25 * sus + (last ? 0.6 : 0))
        if (draw(hash(hk, 3), p)) {
          const s = size('float')
          // (a hand going to her lap for a long rest leaves from REST_DOWN, 1.8 s, after it lets go)
          const D = Math.min(w - 0.3, (last ? 2.1 : Math.min(2.4, w >= 7 ? 1.7 : Infinity)) * SH.float.hold)
          const H = s * SH.float.height * (0.58 + 0.58 * clamp(D / 2.2, 0, 1) + 0.33 * (1 - loud)) * (0.8 + 0.4 * hash(hk, 4))
          events.push({ kind: 'float', side, t: r - 0.05, end: r - 0.05 + D, D, H, R: s * SH.float.palm * DEG * (0.8 + 0.4 * hash(hk, 5)), W: SH.float.wrist * DEG, O: SH.float.open, last })
          lastAt = r
        }
      }
    }
  }

  // ── Beats: the MIDI file's grid, or found from the onsets ──
  let grid = []
  if (beats && beats.length) grid = beats.filter(b => b.strength >= 0.5).map(b => ({ t: b.time, s: b.strength }))
  else {
    const ioi = all.slice(1).map((g, k) => g.t - all[k].t).filter(x => x > 0.06).sort((a, b) => a - b)
    let P = ioi[Math.floor(ioi.length / 2)] || 0.5
    while (P < 0.35) P *= 2
    while (P > 1) P /= 2
    let last = -Infinity, n = 0
    for (const g of all) if (g.t - last >= 0.8 * P) { grid.push({ t: g.t, s: n++ % 4 === 0 ? 1 : 0.5 }); last = g.t }
  }
  const onsetNear = t => { let lo = 0, hi = all.length; while (lo < hi) { const m = (lo + hi) >> 1; if (all[m].t < t - 0.06) lo = m + 1; else hi = m } return lo < all.length && all[lo].t <= t + 0.06 }
  const beatGap = i => grid[i + 1] ? grid[i + 1].t - grid[i].t : grid[i] && grid[i - 1] ? grid[i].t - grid[i - 1].t : 0.5

  // ── Head ──
  // intake before a phrase or a loud entry after a breath
  let lastIntake = -Infinity
  const intake = (t, hk, strength) => {
    if (t - lastIntake < 2.5 || t < 0.4) return
    if (!draw(hash(hk, 11), rate('intake') * strength)) return
    const L = SH.intake.lead
    events.push({ kind: 'intake', t: t - L, end: t + 0.6, at: t, lead: L, amp: size('intake') * SH.intake.angle * DEG * (0.75 + 0.5 * hash(hk, 12)) })
    lastIntake = t
  }
  for (const [k, [a]] of phrases.entries()) intake(a, key(a) + 1, 0.35 + 0.5 * clamp(energyAt(a + 0.3), 0, 1) + (k === 0 ? 0.2 : 0))
  for (let k = 1; k < all.length; k++) {
    const g = all[k]
    if (loudness(g.v) >= 0.75 && g.n >= 2 && g.t - all[k - 1].up >= 0.35) intake(g.t, key(g.t) + 2, 0.7)
  }
  // throw the head back after a climax chord, and after the last chord
  let lastThrow = -Infinity
  for (let k = 0; k < all.length; k++) {
    const g = all[k], next = all[k + 1], last = !next, gap = next ? next.t - g.t : 3
    const climax = loudness(g.v) >= 0.75 && g.n >= 3 && gap >= 0.7 && energyAt(g.t) > 0.6
    if (!(climax || (last && loudness(g.v) >= 0.35)) || g.t - lastThrow < 6) continue
    if (!draw(hash(key(g.t), 13), rate('throw') * (last ? 0.9 : 0.55))) continue
    const D = (last ? 2.4 : clamp(gap - 0.3, 0.6, 2)) * SH.throw.hold
    events.push({ kind: 'throw', t: g.t + 0.04, end: g.t + 0.04 + D + 0.7, D, amp: size('throw') * SH.throw.angle * DEG * (0.8 + 0.4 * hash(key(g.t), 14)) })
    lastThrow = g.t
  }
  // nods on the beat in driving passages, a phrase at a time
  if (A.beatNod > 0) {
    for (let i = 0; i < grid.length; i++) {
      const b = grid[i], E = energyAt(b.t), drive = clamp((E - 0.5) / 0.3, 0, 1)
      if (drive <= 0 || !onsetNear(b.t)) continue
      const ph = phrases.findIndex(([a, e]) => b.t >= a - 0.2 && b.t <= e + 0.2)
      if (!draw(hash(ph + 50, 15), 0.35 + 0.65 * rate('beatNod'))) continue
      // (a light style nods on the downbeats alone, a rhythmic one on every beat; fast beats on the strong ones)
      if (b.s < 1 - 0.5 * rate('beatNod') || (beatGap(i) < 0.3 && b.s < 0.75)) continue
      const P = clamp(beatGap(i), 0.25, 1.2), at = b.t - SH.beatNod.early
      events.push({ kind: 'beatNod', t: at - SH.beatNod.down * P, end: at + (1 - SH.beatNod.down) * P, at, P, amp: size('beatNod') * drive * SH.beatNod.angle * DEG * (0.8 + 0.45 * b.s) })
    }
  }
  // head shakes: bursts of swings on the beat in loud phrases
  if (A.shake > 0) {
    for (const [k, [a, e]] of phrases.entries()) {
      if (e - a < 2.2) continue
      let sum = 0, n = 0
      for (let t = a; t <= e; t += 0.1) { sum += energyAt(t); n++ }
      const mean = sum / n
      if (mean < 0.55) continue
      for (let burst = 0; burst < (e - a > 8 ? 2 : 1); burst++) {
        if (!draw(hash(k * 3 + burst, 16), rate('shake') * (0.4 + 0.8 * clamp(mean - 0.55, 0, 0.5)))) continue
        // starts on the first loud beat past the phrase's start (or its middle, for a second burst)
        const from = burst ? (a + e) / 2 : a + 0.3
        const i = grid.findIndex(b => b.t >= from && b.t < e - 1 && energyAt(b.t) >= 0.6)
        if (i < 0) continue
        let T = beatGap(i)
        while (T < 0.3) T *= 2
        while (T > 0.75) T /= 2
        const swings = Math.max(2, Math.round(SH.shake.swings - 1 + 2 * hash(k * 3 + burst, 17))), t0 = grid[i].t - 0.5 * T
        events.push({ kind: 'shake', t: t0, end: t0 + swings * T, T, swings, decay: SH.shake.decay, dir: hash(k * 3 + burst, 18) < 0.5 ? 1 : -1,
          amp: size('shake') * SH.shake.angle * DEG * (0.8 + 0.4 * hash(k * 3 + burst, 19)) })
      }
    }
  }
  // a tremble under a long, not loud melody note
  if (A.tremble > 0) for (const g of groupsOf(own.filter(n => n.hand === 'R'))) {
    const L = g.topDur, ld = loudness(g.v)
    if (L < 1.2 || ld > 0.8 || ld < 0.15) continue
    if (!draw(hash(key(g.t), 20), rate('tremble') * 0.45)) continue
    events.push({ kind: 'tremble', t: g.t + 0.15, end: g.t + Math.min(L, 3), amp: size('tremble') * SH.tremble.angle * DEG, f: SH.tremble.hz * (0.85 + 0.3 * hash(key(g.t), 21)) })
  }
  // the head sinks toward the keys through a quiet passage (1.5 s or more)
  if (A.sink > 0) {
    let a = null
    for (let t = 0; t <= endT + 0.1; t += 0.1) {
      const q = t <= endT && energyAt(t) < 0.32
      if (q && a == null) a = t
      if (!q && a != null) {
        if (t - a >= 1.5 && draw(hash(key(a), 22), rate('sink'))) events.push({ kind: 'sink', t: a, end: t, amp: size('sink') * SH.sink.angle * DEG })
        a = null
      }
    }
  }
  events.sort((x, y) => x.t - y.t)
  const maxD = events.reduce((m, e) => Math.max(m, e.end - e.t), 0)

  // ── Shapes ──
  const handOut = [0, 0, 0, 0]
  function hand(side, t) {
    handOut[0] = handOut[1] = handOut[2] = handOut[3] = 0
    for (let i = firstAt(t); i < events.length && events[i].t <= t; i++) {
      const e = events[i]
      if (e.side !== side || t > e.end) continue
      const u = (t - e.t) / e.D
      if (e.kind === 'float') {
        // up with the wrist leading, hanging at the top as the palm turns,
        // then down (the last float comes down slower, into the ending)
        const up = smoother(u / 0.45), down = e.last ? 1 - 0.85 * smooth((u - 0.6) / 0.4) : 1 - smoother((u - 0.62) / 0.38)
        handOut[0] += e.H * Math.min(up, down) * (1 + 0.05 * Math.sin(Math.PI * clamp((u - 0.4) / 0.3, 0, 1)))
        handOut[1] += e.W * bump(clamp(u / 0.55, 0, 1)) - 0.27 * e.W * bump(clamp((u - 0.6) / 0.4, 0, 1))
        handOut[2] += e.R * Math.min(smooth((u - 0.1) / 0.4), down)
        handOut[3] += e.O * Math.min(smooth((u - 0.15) / 0.35), down)
      } else if (e.kind === 'flick') {
        // a snap up, then down over the rest it has
        const a = e.rise, s = t - e.t
        handOut[0] += e.H * (s < a ? smooth(s / a) : 1 - smoother((s - a) / (e.D - a)))
        handOut[1] += 0.35 * bump(clamp(s / 0.35, 0, 1))
        handOut[2] += e.R * bump(clamp(u, 0, 1))
        handOut[3] += 0.4 * bump(clamp(u, 0, 1))
      }
    }
    handOut[3] = Math.min(1, handOut[3])
    return handOut
  }
  const headOut = { pitch: 0, yaw: 0, roll: 0, lid: 0, back: 0 }
  function head(t) {
    const o = headOut
    o.pitch = o.yaw = o.roll = o.lid = o.back = 0
    for (let i = firstAt(t); i < events.length && events[i].t <= t; i++) {
      const e = events[i]
      if (e.side || t > e.end) continue
      if (e.kind === 'intake') {
        // up from 0.45 s before, highest just before the onset, a little down onto it
        const d = t - e.at
        o.pitch += d < -0.06 ? e.amp * smooth((d + e.lead) / (e.lead - 0.06)) : e.amp * (1 - 1.4 * smooth((d + 0.06) / 0.2)) * (1 - smooth((d - 0.14) / 0.46))
        o.back += 0.3 * bump(clamp((d + e.lead) / (e.lead + 0.15), 0, 1))
      } else if (e.kind === 'throw') {
        const s = t - e.t, w = smooth(s / 0.5) * (1 - smoother((s - e.D) / 0.7))
        o.pitch += e.amp * w; o.lid = Math.max(o.lid, 0.85 * w); o.back += w
        o.roll += 0.25 * e.amp * w * Math.sin(1.3 * s + e.t)
      } else if (e.kind === 'beatNod') {
        // down into the beat, its lowest just before the onset, and up over the rest of the beat:
        // half a cosine each way, so a row of them joins into one even nodding
        const dn = e.at - e.t, d = t - e.t
        o.pitch -= e.amp * (d < dn ? 0.5 - 0.5 * Math.cos(Math.PI * d / dn) : 0.5 + 0.5 * Math.cos(Math.PI * (d - dn) / (e.end - e.at)))
      } else if (e.kind === 'shake') {
        // sin(pi u) alternates sides each half swing, fastest through the
        // middle; each swing a little smaller than the one before
        const u = (t - e.t) / e.T, env = e.decay ** Math.floor(u) * smooth(u / 0.35) * smooth((e.swings - u) / 0.35)
        const y = e.dir * e.amp * env * Math.sin(Math.PI * u)
        o.yaw += y; o.roll += 0.3 * y; o.pitch += 0.15 * e.amp * env
      } else if (e.kind === 'sink') {
        // in over 0.8 s, deeper the quieter it is, back up over 0.6 s before it ends
        const w = smooth((t - e.t) / 0.8) * smooth((e.end - t) / 0.6), q = clamp((0.32 - energyAt(t)) / 0.25, 0, 1)
        o.pitch -= e.amp * w * (0.4 + 0.6 * q); o.lid = Math.max(o.lid, 0.25 * w * Math.min(1, e.amp / (6 * DEG)))
      } else if (e.kind === 'tremble') {
        const s = t - e.t, env = smooth(s / 0.35) * smooth((e.end - t) / 0.3)
        o.roll += e.amp * env * Math.sin(2 * Math.PI * e.f * s); o.yaw += 0.3 * e.amp * env * Math.sin(2 * Math.PI * e.f * s + 1.1)
      }
    }
    o.back = Math.min(1, o.back)
    return o
  }
  // (the first event that can still be running at t)
  function firstAt(t) {
    let lo = 0, hi = events.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (events[m].t < t - maxD) lo = m + 1; else hi = m }
    return lo
  }
  return { events, hand, head, amounts: A, shape: SH }
}

function emptyPlan() {
  const h = [0, 0, 0, 0], o = { pitch: 0, yaw: 0, roll: 0, lid: 0, back: 0 }
  return { events: [], hand: () => h, head: () => o, amounts: {} }
}

/** A stroke plan (stroke.js) with a hand's gestures on top: at(t) → [lift, tilt, roll, arm lift, open]. */
export function withGestures(stroke, gestures, side) {
  if (!stroke || !gestures) return stroke
  const out = [0, 0, 0, 0, 0]
  return { ...stroke, gestures: true, at(t) {
    const s = stroke.at(t), g = gestures.hand(side, t)
    out[0] = s[0] + g[0]; out[1] = clamp(s[1] + g[1], -0.45, 0.8); out[2] = clamp(s[2] + g[2], -1, 1); out[3] = s[3] + g[0]; out[4] = g[3]
    return out
  } }
}
