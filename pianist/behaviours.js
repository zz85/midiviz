// Every expressive motion of the #032 pianist as one behaviour of one
// registry, read from the piece's analysis (pianist/music-features.js) and a
// character's traits (pianist/characters.js), and mixed into one set of body
// channels that rig.js and hand-driver.js read.
//
// A behaviour is an event or continuous:
//  event       planned from the music: a start, an end and a shape (a float
//              of the hand, a shake of the head, a glance up, a blink at a
//              phrase end, a weight move, a jolt)
//  continuous  a function of song time and the music (the sway, the rocking,
//              the nod into accents, a held pose, a parody's writhing)
// Each writes into channels:
//  smooth      through the rig's springs, for weight: lean, side, turn, nod,
//              roll, shrug, and the head's gesture pitch gp, turn gy, tilt gr
//              and the torso's lean back with it gb
//  direct      added after the springs, for what is quick or locked to the
//              beat: head pitch, yaw, roll and torso lean (rad)
//  lid, jaw, cam  the eyelids and jaw (0..1, the largest wins), and how far
//              she looks into the camera (0..1)
//  hands       each hand's [lift (cm), tilt, roll (rad), open (0..1)], on the wrist strokes
// Pure functions of song time (a hash per event, no Math.random), so seeking,
// stills and exports replay the same performance. Angles in the traits are
// degrees; inside, radians.
import { CHARACTERS, makeCharacter } from './characters.js'

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x)
const smooth = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u))
const smoother = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (6 * u - 15) + 10))
const bump = u => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2)
export const hash = (k, s = 0) => { const x = Math.sin(k * 127.1 + s * 311.7 + 0.5) * 43758.5453; return x - Math.floor(x) }
const key = t => Math.round(t * 100)
const DEG = Math.PI / 180, TAU = 2 * Math.PI
// smooth noise from incommensurate sines
export const wander = (t, s) => (Math.sin(t * 0.61 + s) + 0.6 * Math.sin(t * 1.37 + 2.1 * s) + 0.35 * Math.sin(t * 2.71 + 3.3 * s)) / 1.95

// ── The registry ─────────────────────────────────────────────────────────
// plan(F, P, push): P gives the character's traits (P.v(key)), its rate and
// size for an event kind (P.rate, P.size, both from the trait times Gesture
// size) and P.draw(hash, p) (with Every chance: whenever p > 0).
// head(e, t, o, F) and hand(e, t, o) shape an event; at(t, F, c, ctx, o)
// writes a continuous one. `row` puts an event kind on the timeline.
export const BEHAVIOURS = {
  // ── hands ──
  float: { kind: 'event', label: 'Float', group: 'Hands', row: true, color: '#e8b86a',
    tip: 'Her hand floats up after a soft or held chord, a phrase end or the last chord: the wrist leads, the palm turns out, the fingers open, and it is down before the next note',
    plan(F, P, push) {
      for (const side of ['L', 'R']) handFree(F, side, (g, r, w, last, loud, dur, hk) => {
        if (!((w >= 0.9 || last) && loud < 0.9)) return false
        const ph = F.nearPhraseEnd(g.up) || F.nearPhraseEnd(g.off), sus = g.off - r > 0.25 || (g.n >= 2 && dur >= 0.4)
        if (!P.draw(hash(hk, 3), P.rate('float') * (0.12 + 0.45 * ph + 0.25 * sus + (last ? 0.6 : 0)))) return false
        // (a hand going to her lap for a long rest leaves from 1.8 s after it lets go)
        const s = P.size('float'), D = Math.min(w - 0.3, (last ? 2.1 : Math.min(2.4, w >= 7 ? 1.7 : Infinity)) * P.v('float.hold'))
        const H = s * P.v('float.height') * (0.58 + 0.58 * clamp(D / 2.2, 0, 1) + 0.33 * (1 - loud)) * (0.8 + 0.4 * hash(hk, 4))
        push({ kind: 'float', side, t: r - 0.05, end: r - 0.05 + D, D, H, R: s * P.v('float.palm') * DEG * (0.8 + 0.4 * hash(hk, 5)), W: P.v('float.wrist') * DEG, O: P.v('float.open'), last })
        return true
      }, (g, r, w, last, loud, dur, hk) => BEHAVIOURS.flick.test(F, P, push, side, g, r, w, last, loud, dur, hk))
    },
    hand(e, t, o) {
      const u = (t - e.t) / e.D
      const up = smoother(u / 0.45), down = e.last ? 1 - 0.85 * smooth((u - 0.6) / 0.4) : 1 - smoother((u - 0.62) / 0.38)
      o[0] += e.H * Math.min(up, down) * (1 + 0.05 * Math.sin(Math.PI * clamp((u - 0.4) / 0.3, 0, 1)))
      o[1] += e.W * bump(clamp(u / 0.55, 0, 1)) - 0.27 * e.W * bump(clamp((u - 0.6) / 0.4, 0, 1))
      o[2] += e.R * Math.min(smooth((u - 0.1) / 0.4), down)
      o[3] += e.O * Math.min(smooth((u - 0.15) / 0.35), down)
    } },
  flick: { kind: 'event', label: 'Flick', group: 'Hands', row: true, color: '#f07a52',
    tip: 'A quick rebound of the hand up and back after a loud short chord with a rest after it',
    plan() {},   // (planned with the float, in each hand's free time: handFree)
    test(F, P, push, side, g, r, w, last, loud, dur, hk) {
      // (loud for the piece too: a piece played all at one level has no flicks)
      if (!(loud >= 0.6 && F.relOf(g.v) >= 0.75 && dur < 0.35 && w >= 0.35)) return false
      if (!P.draw(hash(hk, 1), P.rate('flick') * (0.3 + 0.6 * clamp((loud - 0.6) / 0.3, 0, 1)))) return false
      const s = P.size('flick'), D = Math.min(last ? 1.4 : w - 0.1, 0.9)
      push({ kind: 'flick', side, t: r - 0.02, end: r - 0.02 + D, D, H: s * P.v('flick.height') * (0.6 + 0.75 * loud) * (0.8 + 0.4 * hash(hk, 2)), R: s * P.v('flick.palm') * DEG, rise: P.v('flick.rise') })
      return true
    },
    hand(e, t, o) {
      const u = (t - e.t) / e.D, a = e.rise, s = t - e.t
      o[0] += e.H * (s < a ? smooth(s / a) : 1 - smoother((s - a) / (e.D - a)))
      o[1] += 0.35 * bump(clamp(s / 0.35, 0, 1)); o[2] += e.R * bump(clamp(u, 0, 1)); o[3] += 0.4 * bump(clamp(u, 0, 1))
    } },

  // ── head: events ──
  intake: { kind: 'event', label: 'Intake', group: 'Head', row: true, color: '#8fd0ff',
    tip: 'The chin comes up just before a phrase or a loud entry, and comes down onto it',
    plan(F, P, push) {
      let lastAt = -Infinity
      const intake = (t, hk, strength) => {
        if (t - lastAt < 2.5 || t < 0.4 || !P.draw(hash(hk, 11), P.rate('intake') * strength)) return
        const L = P.v('intake.lead')
        push({ kind: 'intake', t: t - L, end: t + 0.6, at: t, lead: L, amp: P.size('intake') * P.v('intake.angle') * DEG * (0.75 + 0.5 * hash(hk, 12)) })
        lastAt = t
      }
      for (const [k, [a]] of F.phrases.entries()) intake(a, key(a) + 1, 0.35 + 0.5 * clamp(F.energyAt(a + 0.3), 0, 1) + (k === 0 ? 0.2 : 0))
      const all = F.chords
      for (let k = 1; k < all.length; k++) { const g = all[k]; if (F.loudness(g.v) >= 0.75 && g.n >= 2 && g.t - all[k - 1].up >= 0.35) intake(g.t, key(g.t) + 2, 0.7) }
    },
    head(e, t, o) {
      const d = t - e.at
      o.gp += d < -0.06 ? e.amp * smooth((d + e.lead) / (e.lead - 0.06)) : e.amp * (1 - 1.4 * smooth((d + 0.06) / 0.2)) * (1 - smooth((d - 0.14) / 0.46))
      o.gb += 0.3 * bump(clamp((d + e.lead) / (e.lead + 0.15), 0, 1))
    } },
  throw: { kind: 'event', label: 'Throw back', group: 'Head', row: true, color: '#c9a2ff',
    tip: 'The head goes back, eyes closed, after a climax chord or the last chord',
    plan(F, P, push) {
      let lastAt = -Infinity
      const all = F.chords
      for (let k = 0; k < all.length; k++) {
        const g = all[k], next = all[k + 1], last = !next, gap = next ? next.t - g.t : 3
        const climax = F.loudness(g.v) >= 0.75 && g.n >= 3 && gap >= 0.7 && F.energyAt(g.t) > 0.6
        if (!(climax || (last && F.loudness(g.v) >= 0.35)) || g.t - lastAt < 6) continue
        if (!P.draw(hash(key(g.t), 13), P.rate('throw') * (last ? 0.9 : 0.55))) continue
        const D = (last ? 2.4 : clamp(gap - 0.3, 0.6, 2)) * P.v('throw.hold')
        push({ kind: 'throw', t: g.t + 0.04, end: g.t + 0.04 + D + 0.7, D, amp: P.size('throw') * P.v('throw.angle') * DEG * (0.8 + 0.4 * hash(key(g.t), 14)) })
        lastAt = g.t
      }
    },
    head(e, t, o) {
      const s = t - e.t, w = smooth(s / 0.5) * (1 - smoother((s - e.D) / 0.7))
      o.gp += e.amp * w; o.lid = Math.max(o.lid, 0.85 * w); o.gb += w; o.gr += 0.25 * e.amp * w * Math.sin(1.3 * s + e.t)
    } },
  beatNod: { kind: 'event', label: 'Beat nod', group: 'Head', row: true, color: '#7fd8a6',
    tip: 'A nod on the beat in driving passages: down over part of the beat to its lowest just before the note, up over the rest. Steady: on every beat, whatever the music (the Yes pianist)',
    plan(F, P, push) {
      const grid = F.beats, steady = P.v('beatNod.steady') >= 0.5
      for (let i = 0; i < grid.length; i++) {
        const b = grid[i], drive = steady ? 1 : clamp((F.energyAt(b.t) - 0.5) / 0.3, 0, 1)
        if (!steady) {
          if (drive <= 0 || !F.onsetNear(b.t)) continue
          if (!P.draw(hash(F.phraseAt(b.t) + 50, 15), 0.35 + 0.65 * P.rate('beatNod'))) continue
          // (a light style nods on the downbeats alone, a rhythmic one on every beat; fast beats on the strong ones)
          if (b.s < 1 - 0.5 * P.rate('beatNod') || (F.beatGap(i) < 0.3 && b.s < 0.75)) continue
        } else if (P.rate('beatNod') <= 0 || b.t > F.endT) continue
        const Pd = clamp(F.beatGap(i), 0.25, 1.2), at = b.t - P.v('beatNod.early')
        push({ kind: 'beatNod', t: at - P.v('beatNod.down') * Pd, end: at + (1 - P.v('beatNod.down')) * Pd, at, direct: steady, amp: P.size('beatNod') * drive * P.v('beatNod.angle') * DEG * (0.8 + 0.45 * b.s) })
      }
    },
    head(e, t, o) {
      // half a cosine each way, so a row of them joins into one even nodding
      const dn = e.at - e.t, d = t - e.t
      const v = e.amp * (d < dn ? 0.5 - 0.5 * Math.cos(Math.PI * d / dn) : 0.5 + 0.5 * Math.cos(Math.PI * (d - dn) / (e.end - e.at)))
      if (e.direct) o.dp -= v; else o.gp -= v
    } },
  shake: { kind: 'event', label: 'Head shake', group: 'Head', row: true, color: '#ff8fc0',
    tip: 'Bursts of side-to-side swings, one a beat, in loud phrases, her eyes left on the keys (Alice Sara Ott). Steady: all through every phrase (the No pianist)',
    plan(F, P, push) {
      const grid = F.beats, steady = P.v('shake.steady') >= 0.5
      for (const [k, [a, e]] of F.phrases.entries()) {
        if (steady) {
          if (P.rate('shake') <= 0) return
          const i = grid.findIndex(b => b.t >= a - 0.05 && b.t < e); if (i < 0) continue
          const T = clamp(F.beatGap(i), 0.25, 1.2), t0 = grid[i].t - 0.5 * T, swings = Math.floor((e + 0.3 - t0) / T)
          if (swings >= 2) push({ kind: 'shake', t: t0, end: t0 + swings * T, T, swings, decay: 1, dir: k % 2 ? 1 : -1, direct: true, amp: P.size('shake') * P.v('shake.angle') * DEG })
          continue
        }
        if (e - a < 2.2) continue
        let sum = 0, n = 0
        for (let t = a; t <= e; t += 0.1) { sum += F.energyAt(t); n++ }
        const mean = sum / n
        if (mean < 0.55) continue
        for (let burst = 0; burst < (e - a > 8 ? 2 : 1); burst++) {
          if (!P.draw(hash(k * 3 + burst, 16), P.rate('shake') * (0.4 + 0.8 * clamp(mean - 0.55, 0, 0.5)))) continue
          // on the first loud beat past the phrase's start (or its middle, for a second burst)
          const from = burst ? (a + e) / 2 : a + 0.3
          const i = grid.findIndex(b => b.t >= from && b.t < e - 1 && F.energyAt(b.t) >= 0.6)
          if (i < 0) continue
          let T = F.beatGap(i)
          while (T < 0.3) T *= 2
          while (T > 0.75) T /= 2
          const t0 = grid[i].t - 0.5 * T, swings = Math.max(2, Math.min(Math.floor((e + 0.5 - t0) / T), Math.round(P.v('shake.swings') - 1 + 2 * hash(k * 3 + burst, 17))))
          push({ kind: 'shake', t: t0, end: t0 + swings * T, T, swings, decay: P.v('shake.decay'), dir: hash(k * 3 + burst, 18) < 0.5 ? 1 : -1,
            amp: P.size('shake') * P.v('shake.angle') * DEG * (0.8 + 0.4 * hash(k * 3 + burst, 19)) })
        }
      }
    },
    head(e, t, o) {
      // sin(pi u) alternates sides each half swing; the far end of each on the beat
      const u = (t - e.t) / e.T, env = e.decay ** Math.floor(u) * smooth(u / 0.35) * smooth((e.swings - u) / 0.35)
      const y = e.dir * e.amp * env * Math.sin(Math.PI * u)
      if (e.direct) { o.dy += y; o.dr += 0.3 * y } else { o.gy += y; o.gr += 0.3 * y; o.gp += 0.15 * e.amp * env }
    } },
  tremble: { kind: 'event', label: 'Tremble', group: 'Head', row: true, color: '#d8d27a',
    tip: 'A small roll of the head, like a singer\'s vibrato, under a long melody note',
    plan(F, P, push) {
      if (P.rate('tremble') <= 0) return
      for (const g of F.hands.R) {
        const L = g.topDur, ld = F.loudness(g.v)
        if (L < 1.2 || ld > 0.8 || ld < 0.15 || !P.draw(hash(key(g.t), 20), P.rate('tremble') * 0.45)) continue
        push({ kind: 'tremble', t: g.t + 0.15, end: g.t + Math.min(L, 3), amp: P.size('tremble') * P.v('tremble.angle') * DEG, f: P.v('tremble.hz') * (0.85 + 0.3 * hash(key(g.t), 21)) })
      }
    },
    head(e, t, o) {
      const s = t - e.t, env = smooth(s / 0.35) * smooth((e.end - t) / 0.3)
      o.gr += e.amp * env * Math.sin(TAU * e.f * s); o.gy += 0.3 * e.amp * env * Math.sin(TAU * e.f * s + 1.1)
    } },
  sink: { kind: 'event', label: 'Sink', group: 'Head', row: true, color: '#8a9cc8',
    tip: 'The head sinks toward the keys through a quiet passage, the eyes half closing',
    plan(F, P, push) {
      if (P.rate('sink') <= 0) return
      let a = null
      for (let t = 0; t <= F.endT + 0.1; t += 0.1) {
        const q = t <= F.endT && F.energyAt(t) < 0.32
        if (q && a == null) a = t
        if (!q && a != null) { if (t - a >= 1.5 && P.draw(hash(key(a), 22), P.rate('sink'))) push({ kind: 'sink', t: a, end: t, amp: P.size('sink') * P.v('sink.angle') * DEG }); a = null }
      }
    },
    head(e, t, o, F) {
      const w = smooth((t - e.t) / 0.8) * smooth((e.end - t) / 0.6), q = clamp((0.32 - F.energyAt(t)) / 0.25, 0, 1)
      o.gp -= e.amp * w * (0.4 + 0.6 * q); o.lid = Math.max(o.lid, 0.25 * w * Math.min(1, e.amp / (6 * DEG)))
    } },
  jolt: { kind: 'event', label: 'Jolt', group: 'Head', row: true, color: '#f4e04d',
    tip: 'A jolt as if from a shock on each phrase start, downbeat and loud chord: the head snaps aside and back in 80 ms, the body jerks back, a buzzing tremor dies away (the Electrocuted pianist)',
    plan(F, P, push) {
      if (P.rate('jolt') <= 0) return
      const gs = F.chords, vs = gs.map(g => g.v).sort((a, b) => a - b), vHi = vs[Math.floor(0.85 * (vs.length - 1))] ?? 1, vMed = vs[vs.length >> 1] ?? 1
      const cand = [...gs.filter(g => g.n >= 2 && g.v >= vHi && g.v > vMed + 0.04).map(g => ({ t: g.t, s: 1 })),
        ...F.phrases.map(([a]) => ({ t: a, s: 1 })), ...F.beats.filter(b => b.s >= 1 && b.t <= F.endT).map(b => ({ t: b.t, s: 0.6 }))].sort((a, b) => a.t - b.t)
      const out = []
      for (const c of cand) { const l = out[out.length - 1]; if (l && c.t - l.t < 0.2) l.s = Math.max(l.s, c.s); else out.push({ ...c }) }
      for (const [k, c] of out.entries()) if (P.draw(hash(key(c.t), 23), P.rate('jolt') * c.s)) push({ kind: 'jolt', t: c.t, end: c.t + 0.6, s: c.s * P.size('jolt'), dir: hash(k) < 0.5 ? 1 : -1, A: P.v('jolt.angle') * DEG, B: P.v('jolt.buzz') * DEG, direct: true })
    },
    head(e, t, o) {
      const d = t - e.t, snap = e.s * Math.exp(-d / 0.08) * Math.cos(d * 60), buzz = e.s * Math.exp(-d / 0.35) * Math.sin(d * TAU * 22)
      o.dp += 0.9 * e.A * snap + e.B * buzz; o.dy += e.dir * (e.A * snap + 0.8 * e.B * buzz); o.dr -= e.dir * 0.55 * e.A * snap
      o.jaw = Math.max(o.jaw, 0.2 * Math.max(0, snap)); o.dl -= 0.55 * e.A * Math.max(0, snap)
    } },

  // ── eyes: events ──
  glance: { kind: 'event', label: 'Glance', group: 'Eyes', row: true, color: '#b7e3d8', trait: 'glances',
    tip: 'Where the music lets go of the keys she looks up: at the audience, the far wall, a sweep across the hall, or inward with her eyes nearly closed',
    plan(F, P, push) {
      // candidate windows in free runs of a second or more, each its own chance (the Gaze
      // mode and Glances decide which she takes, at glanceAt)
      const free = F.free, N = free.length, HZ = 20
      for (let i = 0, run = 0; i <= N; i++) {
        if (i < N && free[i]) { run++; continue }
        if (run >= HZ) {
          const A = (i - run) / HZ, B = i / HZ
          for (let a = A; B - a >= 1;) {
            const k = Math.round(a * 10), b = B - a < 8 ? B : a + 3.5 + 3 * hash(k, 7)
            push({ kind: 'glance', t: a + 0.15, end: b - 0.2, a: a + 0.15, b: b - 0.2, r: hash(k, 1), quiet: F.energyAt((a + b) / 2) < 0.35, gk: hash(k, 2) })
            a = b
          }
        }
        run = 0
      }
    } },
  blink: { kind: 'event', label: 'Phrase blink', group: 'Eyes', row: true, color: '#e0e0e0',
    tip: 'A blink at the end of most phrases (her other blinks come every few seconds, and with big shifts of the gaze)',
    plan(F, P, push) { for (const [k, [, b]] of F.phrases.entries()) if (P.draw(hash(k, 8), Math.min(1, 0.4 * P.v('blink')))) push({ kind: 'blink', t: b + 0.12, end: b + 0.4 }) } },

  // ── body: events ──
  weight: { kind: 'event', label: 'Weight move', group: 'Body', row: true, color: '#c8a088', trait: 'hips',
    tip: 'Each phrase settles onto a sit bone: usually toward the register it is played in, sometimes away, or back to the middle',
    plan(F, P, push) {
      const cl = F.clusters
      for (const [k, [a, b]] of F.phrases.entries()) {
        let m = 0, n = 0
        for (const c of cl) { if (c.t < a) continue; if (c.t > b) break; m += c.mean; n++ }
        const reg = n ? Math.tanh((m / n - 62) / 10) : 0
        const r = hash(k, 3), dir = r < 0.15 ? 0 : r < 0.32 ? -Math.sign(reg || 1) : Math.sign(reg || (hash(k, 4) - 0.5))
        push({ kind: 'weight', t: a - 0.35, end: a + 0.45, dir: dir * (0.5 + 0.5 * hash(k, 5)) })
      }
    } },

  // ── continuous: the body ──
  rock: { kind: 'continuous', color: '#d9a066', label: 'Rocking', group: 'Body',
    tip: 'Forward into the keys with the energy, dips on accents, a little back at each phrase end',
    at(t, F, c, x, o) { o.lean += x.g * c.rock * (0.11 * (x.E - 0.45) + 0.07 * x.A + 0.03 * wander(t * 0.7, 1) - 0.06 * phraseEnd(F, t)) - 0.07 * x.prev.gb } },
  sway: { kind: 'continuous', color: '#a6c48a', label: 'Sway', group: 'Body',
    tip: 'Side to side, larger when the music moves; the shoulders follow a head shake a little',
    at(t, F, c, x, o) {
      o.side += x.g * c.sway * (0.03 + 0.04 * x.E) * wander(t * 0.35, 4)
      o.turn += x.g * c.sway * 0.05 * wander(t * 0.27, 7) + 0.12 * x.prev.gy
      o.roll += x.g * -0.6 * x.prev.side
    } },
  accentNod: { kind: 'continuous', color: '#6fb7c9', label: 'Accent nod', group: 'Head', trait: 'nod',
    tip: 'The head dips into accents and drifts with the music, lagging the torso',
    at(t, F, c, x, o) { o.nod += x.g * c.nod * (0.09 * x.A + 0.04 * (x.E - 0.4) + 0.025 * wander(t * 0.9, 9)); o.roll += x.g * 0.04 * c.nod * wander(t * 0.5, 12) } },
  breath: { kind: 'continuous', color: '#9d9db8', label: 'Breath and shoulders', group: 'Body',
    tip: 'Breathing deepens with the phrase; the shoulders lift in loud passages and drop on the accent',
    at(t, F, c, x, o) { o.shrug += x.g * (0.02 * x.E - 0.025 * x.A); o.breath = 1 + 1.2 * x.x * x.E } },

  // ── continuous: held poses and the parodies' own ──
  hold: { kind: 'continuous', color: '#c08aa8', label: 'Held pose', group: 'Pose',
    tip: 'A pose she keeps: the head up or down, tilted, the torso forward or back, the eyelids and the jaw, with a slow drift',
    at(t, F, c, x, o) {
      const d = c['hold.drift'] * DEG
      o.dp += c['hold.pitch'] * DEG + d * Math.sin(TAU * t / 1.7); o.dr += c['hold.roll'] * DEG + 2 * d * Math.sin(1.1 * t); o.dl += c['hold.lean'] * DEG
      o.lid = Math.max(o.lid, c['hold.lid']); o.jaw = Math.max(o.jaw, c['hold.jaw'] + (d ? 0.2 * Math.min(1, d / (4 * DEG)) * (Math.sin(2.3 * t) ** 2 - 0.5) : 0))
    } },
  writhe: { kind: 'continuous', color: '#e05a5a', label: 'Writhe', group: 'Pose',
    tip: 'The whole body lurching and rolling with the beat (the Possessed pianist)',
    at(t, F, c, x, o) {
      const a = c.writhe * DEG; if (!a) return
      const P = x.b.P
      o.dp += 0.43 * a * Math.sin(TAU * t / (2 * P)); o.dr += a * Math.sin(Math.PI * t / P); o.dy += 0.64 * a * Math.sin(TAU * t / (3 * P) + 1); o.dl += 0.57 * a * Math.sin(TAU * t / (2 * P) + 0.6)
    } },
  nodOff: { kind: 'continuous', color: '#7a8fd6', label: 'Nodding off', group: 'Pose',
    tip: 'The head droops over a couple of seconds, then she starts awake (the Sleepy pianist)',
    at(t, F, c, x, o) {
      const a = c.nodOff * DEG; if (!a) return
      const p = c['nodOff.period'], u = (t % p) / p, d = u < 0.85 ? smooth(u / 0.85) : 1 - smooth((u - 0.85) / 0.06)
      o.dp -= a * d; o.dr += 0.29 * a * d; o.dl += 0.14 * a * d; o.lid = Math.max(o.lid, 0.7 + 0.28 * d)
    } },
  beatRoll: { kind: 'continuous', color: '#e3b04b', label: 'Beat swing', group: 'Pose',
    tip: 'The head rolls with a two-beat swing and bobs on each beat (the Jazzifying pianist)',
    at(t, F, c, x, o) { const a = c.beatRoll * DEG; if (!a) return; o.dr += a * Math.sin(Math.PI * (x.b.k + x.b.ph)); o.dp -= 0.42 * a * Math.sin(Math.PI * x.b.ph) ** 2 } },
  sniff: { kind: 'continuous', color: '#b58a5c', label: 'Sniff', group: 'Pose',
    tip: 'Nose to the keys, a quick sniff three times a second, following the hands (the Sniffing pianist)',
    at(t, F, c, x, o) { const a = c.sniff * DEG; if (!a) return; o.dp += a * Math.max(0, Math.sin(TAU * 3 * t)) ** 4; o.dy += 2 * a * Math.sin(TAU * t / 2.2) } },
  lookCam: { kind: 'continuous', color: '#f2f2a0', label: 'Look at the camera', group: 'Eyes',
    tip: 'She looks round into the camera and holds it (Jazzifying, The stare)',
    at(t, F, c, x, o) { o.cam = Math.max(o.cam, c.lookCam) } },
}
export const EVENT_KINDS = Object.keys(BEHAVIOURS).filter(k => BEHAVIOURS[k].kind === 'event')
export const TIMELINE_KINDS = EVENT_KINDS.filter(k => BEHAVIOURS[k].row)
export const CONTINUOUS_KINDS = Object.keys(BEHAVIOURS).filter(k => BEHAVIOURS[k].kind === 'continuous')

// the end of a phrase, for the lean's small release (in during a phrase, back a little after)
function phraseEnd(F, t) {
  let s = 0
  for (const [, b] of F.phrases) { const d = t - b; if (d < -0.8) break; if (d > 1.5) continue; s = Math.max(s, Math.exp(-0.5 * ((d - 0.2) / 0.45) ** 2)) }
  return s
}
// each hand's free time after it lets go: a float or a flick, at most one per 1.2 s
function handFree(F, side, float, flick) {
  const gs = F.hands[side]
  let lastAt = -Infinity, r = -Infinity
  for (let k = 0; k < gs.length; k++) {
    const g = gs[k]
    // free from the last release of everything sounding before the next onset
    r = Math.max(r, g.up)
    const next = gs[k + 1], nOn = next ? next.t : Infinity
    if (next && next.t < r + 0.02) continue
    const w = nOn - r, last = !next, loud = F.loudness(g.v), dur = g.up - g.t, hk = key(g.t) + (side === 'L' ? 7 : 3)
    if (r - lastAt < 1.2) continue
    if (flick(g, r, w, last, loud, dur, hk) || float(g, r, w, last, loud, dur, hk)) lastAt = r
  }
}

// ── A plan: the events of a character on a piece, and its channels in time ──
const GLANCE_MODES = { music: 0.5, horizon: 0.92, hands: 0 }
const CHANNELS = ['lean', 'side', 'turn', 'nod', 'roll', 'shrug', 'gp', 'gy', 'gr', 'gb', 'dp', 'dy', 'dr', 'dl', 'lid', 'jaw', 'cam', 'breath']
/** F: pianist/music-features.js analyseMusic; character: a name, or traits (characters.js). */
export function planBehaviours(F, character = 'natural') {
  const c = typeof character === 'string' || !character?.__full ? makeCharacter(character) : character
  const A = k => Math.max(0, (c[BEHAVIOURS[k].trait || k] ?? 0) * c.size)
  const P = { v: k => c[k], rate: k => Math.min(1, A(k)), size: k => Math.sqrt(A(k)), draw: (h, p) => (c.certain >= 0.5 ? p > 0 : h < p) }
  const events = []
  if (F.chords.length) for (const k of EVENT_KINDS) {
    // (glances and weight moves are planned whatever their trait: the Gaze mode and Glances
    // choose among the glances as she plays, and Weight shift scales the moves in the rig)
    if (k === 'float' ? A('float') <= 0 && A('flick') <= 0 : !['glance', 'weight', 'blink', 'flick'].includes(k) && A(k) <= 0) continue
    BEHAVIOURS[k].plan(F, P, e => events.push(e))
  }
  events.sort((x, y) => x.t - y.t)
  const shaped = events.filter(e => BEHAVIOURS[e.kind].head || BEHAVIOURS[e.kind].hand)
  const maxD = shaped.reduce((m, e) => Math.max(m, e.end - e.t), 0)
  const firstAt = t => { let lo = 0, hi = shaped.length; while (lo < hi) { const m = (lo + hi) >> 1; if (shaped[m].t < t - maxD) lo = m + 1; else hi = m } return lo }
  const glances = events.filter(e => e.kind === 'glance'), weights = events.filter(e => e.kind === 'weight'), blinks = events.filter(e => e.kind === 'blink')
  const handOut = [0, 0, 0, 0]
  function hand(side, t) {
    handOut[0] = handOut[1] = handOut[2] = handOut[3] = 0
    for (let i = firstAt(t); i < shaped.length && shaped[i].t <= t; i++) { const e = shaped[i]; if (e.side === side && t <= e.end) BEHAVIOURS[e.kind].hand(e, t, handOut) }
    handOut[3] = Math.min(1, handOut[3])
    return handOut
  }
  // the events' head channels at t (smooth gp gy gr gb, direct dp dy dr dl, lid, jaw)
  const ev = { gp: 0, gy: 0, gr: 0, gb: 0, dp: 0, dy: 0, dr: 0, dl: 0, lid: 0, jaw: 0 }
  function eventsAt(t) {
    for (const k in ev) ev[k] = 0
    for (let i = firstAt(t); i < shaped.length && shaped[i].t <= t; i++) { const e = shaped[i]; if (!e.side && t <= e.end) BEHAVIOURS[e.kind].head?.(e, t, ev, F) }
    ev.gb = Math.min(1, ev.gb)
    return ev
  }
  // (the timeline's view of the head: pitch and turn, smooth and direct together)
  const headOut = { pitch: 0, yaw: 0, roll: 0, lid: 0, back: 0 }
  function head(t) { const e = eventsAt(t); headOut.pitch = e.gp + e.dp; headOut.yaw = e.gy + e.dy; headOut.roll = e.gr + e.dr; headOut.lid = e.lid; headOut.back = e.gb; return headOut }
  const CONT = Object.keys(BEHAVIOURS).filter(k => BEHAVIOURS[k].kind === 'continuous')
  /** All the channels' targets at t. x: { E, A, g (the body's gain), gg (the gestures'), gp (the parodies'), x (Body expression), prev (last frame's smoothed channels), b (the beat) }. */
  function targets(t, x, o) {
    for (const k of CHANNELS) o[k] = 0
    o.breath = 1
    const e = eventsAt(t)
    o.gp = x.gg * e.gp; o.gy = x.gg * e.gy; o.gr = x.gg * e.gr; o.gb = x.gg * e.gb
    o.dp = x.gd * e.dp; o.dy = x.gd * e.dy; o.dr = x.gd * e.dr; o.dl = x.gd * e.dl
    o.lid = x.gg * e.lid; o.jaw = x.gd * e.jaw
    const hold = { dp: 0, dy: 0, dr: 0, dl: 0, lid: 0, jaw: 0, cam: 0 }
    for (const k of CONT) {
      const B = BEHAVIOURS[k]
      if (B.group === 'Pose' || k === 'lookCam') B.at(t, F, c, x, hold)
      else B.at(t, F, c, x, o)
    }
    o.dp += x.gd * hold.dp; o.dy += x.gd * hold.dy; o.dr += x.gd * hold.dr; o.dl += x.gd * hold.dl
    o.lid = Math.max(o.lid, x.gd * hold.lid); o.jaw = Math.max(o.jaw, x.gd * hold.jaw); o.cam = x.gd * hold.cam
    return o
  }
  // a glance away while the music lets go of the keys: { w, g, u } or null (rig.js headPose)
  function glanceAt(t, mode = 'music', rate = c.glances) {
    const p = Math.min(1, (GLANCE_MODES[mode] ?? 0.5) * rate), horizon = mode === 'horizon'
    for (const [gi, g] of glances.entries()) {
      if (g.a > t) break
      if (t > g.b || g.r > p) continue
      if (horizon) {
        // back-to-back windows join into one held look, eased in and out over ~1 s
        let a = g.a, b = g.b
        for (let j = gi - 1; j >= 0 && glances[j].b > a - 0.5 && glances[j].r <= p; j--) a = glances[j].a
        for (let j = gi + 1; j < glances.length && glances[j].a < b + 0.5 && glances[j].r <= p; j++) b = glances[j].b
        const ez = Math.min(1, (b - a) / 3)
        return { w: smooth((t - a) / ez) * (1 - smooth((t - (b - ez)) / ez)), g, u: clamp((t - a) / (b - a), 0, 1) }
      }
      // a 1.2-3 s glance (music)
      const b = Math.min(g.b, g.a + (g.gk >= 0.7 ? 2.6 : 1.2) + 1.8 * hash(g.a * 7, 6))
      if (t > b) continue
      return { w: smooth((t - g.a) / 0.3) * (1 - smooth((t - (b - 0.25)) / 0.25)), g, u: clamp((t - g.a) / (b - g.a), 0, 1) }
    }
    return null
  }
  // the current weight move (smoothed over ~0.8 s around each phrase start)
  function weightAt(t) { let v = 0; for (const w of weights) { if (w.t > t) break; v = v + (w.dir - v) * smoother((t - w.t) / 0.8) } return v }
  // phrase-end blinks between two song times
  const blinkBetween = (t0, t1) => blinks.some(b => b.t > t0 && b.t <= t1)
  // whether she takes a glance window, in a Gaze mode at a rate of Glances
  const glanceTaken = (g, mode = 'music', rate = c.glances) => g.r <= Math.min(1, (GLANCE_MODES[mode] ?? 0.5) * rate)
  // one continuous behaviour alone at t, as the timeline shows it: how far it moves her, in
  // degrees (its angles together; the eyelids, jaw and camera look count 20° when whole, the
  // breath's depth 10° per step), and its signed main angle
  const one = {}, zero = { gb: 0, gy: 0, side: 0 }
  function continuousAt(k, t) {
    for (const ch of CHANNELS) one[ch] = 0
    one.breath = 1
    const xx = { E: F.energyAt(t), A: F.accentAt(t), g: c.expr, gg: c.expr, gd: 1, x: c.expr, b: F.beatAt(t), prev: zero }
    BEHAVIOURS[k].at(t, F, c, xx, one)
    const D = 180 / Math.PI, ang = ['lean', 'side', 'turn', 'nod', 'roll', 'shrug', 'dp', 'dy', 'dr', 'dl']
    let m2 = 0, main = 0
    for (const ch of ang) { const v = one[ch] * D; m2 += v * v; if (Math.abs(v) > Math.abs(main)) main = v }
    return { size: Math.sqrt(m2) + 20 * Math.max(one.lid, one.jaw, one.cam) + 10 * Math.abs(one.breath - 1), main }
  }
  // the continuous behaviours that move her at all in this character (sampled over the piece)
  const active = CONT.filter(k => { for (let i = 0; i <= 40; i++) if (continuousAt(k, (i / 40) * Math.max(1, F.endT)).size > 0.05) return true; return false })
  return { character: c, features: F, events, glances, weights, hand, head, targets, glanceAt, glanceTaken, weightAt, blinkBetween, continuousAt, continuous: active }
}

// ── The mixer: each channel through its spring (smooth) or straight (direct) ──
// Each channel's spring as the rig had it: [frequency (Hz), damping]
export const SPRINGS = { lean: [1.1, 0.5], side: [0.8, 0.6], turn: [0.8, 0.6], nod: [2.2, 0.45], roll: [1.2, 0.5], shrug: [2.5, 0.6], gp: [2.6, 0.55], gy: [3.4, 0.4], gr: [3, 0.5], gb: [1.4, 0.6] }
/** A mixer for one rig: step(plan, t, dt, x) → the channels; blend(from, secs): fade from another plan's targets over secs of play. */
export function createMixer() {
  const st = {}, out = {}, tg = {}, tg2 = {}
  for (const k in SPRINGS) { st[k] = [0, 0]; out[k] = 0 }
  let from = null, fade = 1, fadeS = 0.4
  function spring(k, target, dt) {
    const [f, z] = SPRINGS[k], w = TAU * f, s = st[k], h = Math.min(dt, 1 / 30)
    s[1] += (w * w * (target - s[0]) - 2 * z * w * s[1]) * h; s[0] += s[1] * h
    return s[0]
  }
  return {
    blend(prevPlan, secs = 0.4) { from = prevPlan; fade = 0; fadeS = Math.max(0.01, secs) },
    step(plan, t, dt, x) {
      x.prev = out
      plan.targets(t, x, tg)
      if (from && fade < 1) {
        fade = Math.min(1, fade + dt / fadeS); const w = smoother(fade)
        from.targets(t, x, tg2)
        for (const k in tg) tg[k] = tg2[k] + (tg[k] - tg2[k]) * w
        if (fade >= 1) from = null
      }
      for (const k in SPRINGS) out[k] = spring(k, tg[k], dt)
      for (const k of ['dp', 'dy', 'dr', 'dl', 'lid', 'jaw', 'cam', 'breath']) out[k] = tg[k]
      return out
    },
  }
}

/** A stroke plan (stroke.js) with a hand's gestures on top: at(t) → [lift, tilt, roll, arm lift, open, the gestures' own lift]. */
export function withGestures(stroke, plan, side) {
  if (!stroke || !plan) return stroke
  const out = [0, 0, 0, 0, 0, 0]
  return { ...stroke, gestures: true, at(t) {
    const s = stroke.at(t), g = plan.hand(side, t)
    out[0] = s[0] + g[0]; out[1] = clamp(s[1] + g[1], -0.45, 0.8); out[2] = clamp(s[2] + g[2], -1, 1); out[3] = s[3] + g[0]; out[4] = g[3]; out[5] = g[0]
    return out
  } }
}
export { CHARACTERS }
