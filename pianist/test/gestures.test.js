// bun test pianist/test/gestures.test.js
// The gesture planner (pianist/gestures.js) on made-up passages.
import { test, expect } from 'bun:test'
import { planGestures, GESTURE_STYLES } from '../gestures.js'

const chord = (t, d, v, hand = 'R', ps = [60, 64, 67]) => ps.map(p => ({ on: t, off: t + d, velocity: v, pitch: p + (hand === 'L' ? -24 : 0), hand }))
// soft chords with breaths, loud short ones with rests, a loud driving middle
const piece = () => [
  ...[0, 1, 2, 3].flatMap(i => chord(1 + i * 3, 1, 0.4)),
  ...[0, 1, 2, 3].flatMap(i => chord(14 + i * 1.2, 0.2, 0.95)),
  ...Array.from({ length: 40 }, (_, i) => chord(20 + i * 0.25, 0.2, 0.85, i % 2 ? 'L' : 'R', [60])).flat(),
  ...chord(32, 2, 0.7), ...chord(32, 2, 0.7, 'L'),
]
const opts = { phrases: [[1, 11], [14, 18.5], [20, 30], [32, 34]], energyAt: t => (t > 19 && t < 31 ? 0.9 : 0.4) }

test('the same notes give the same gestures', () => {
  const a = planGestures(piece(), { ...opts, style: 'romantic' }), b = planGestures(piece(), { ...opts, style: 'romantic' })
  expect(a.events.length).toBeGreaterThan(3)
  expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events))
})

test('still has no gestures, and every style plans some', () => {
  expect(planGestures(piece(), { ...opts, style: 'still' }).events.length).toBe(0)
  for (const s of Object.keys(GESTURE_STYLES)) if (s !== 'still') expect(planGestures(piece(), { ...opts, style: s }).events.length).toBeGreaterThan(0)
})

test('a hand gesture never lifts a hand off a held key, and is down before the next note', () => {
  for (const style of Object.keys(GESTURE_STYLES)) {
    const notes = piece(), g = planGestures(notes, { ...opts, style, amount: 2 })
    for (const n of notes) {
      for (let t = n.on - 0.1; t <= n.off - 0.02; t += 0.01) expect(g.hand(n.hand, t)[0]).toBeLessThan(0.05)
    }
  }
})

test('head shakes swing to both sides, within 25 degrees', () => {
  const g = planGestures(piece(), { ...opts, style: 'ott', amount: 1 })
  const sh = g.events.filter(e => e.kind === 'shake')
  expect(sh.length).toBeGreaterThan(0)
  let lo = 0, hi = 0
  for (const e of sh) for (let t = e.t; t <= e.end; t += 0.01) { const y = g.head(t).yaw; lo = Math.min(lo, y); hi = Math.max(hi, y) }
  expect(lo).toBeLessThan(-0.05); expect(hi).toBeGreaterThan(0.05)
  expect(Math.max(-lo, hi)).toBeLessThan(25 / 57.3)
})

test('each #058 drill plans its own gesture', async () => {
  const { DRILLS, drillSong } = await import('../gesture-drills.js')
  for (const k of Object.keys(DRILLS)) {
    const s = drillSong(k)
    const notes = s.notes.map(n => ({ pitch: n.midi, on: n.time, off: n.time + n.duration, velocity: n.velocity, hand: n.hand }))
    const energyAt = k === 'sink' ? t => (t < 3 ? 0.8 : 0.1) : () => 0.7
    const g = planGestures(notes, { style: { [k]: 1 }, always: true, phrases: [[0, s.duration]], energyAt })
    expect(g.events.some(e => e.kind === k)).toBe(true)
    expect(g.events.every(e => e.kind === k)).toBe(true)
  }
})

test('#060: every parody type gives finite values, and Yes and No have the measured size', async () => {
  const { PARODIES, PARODY_ORDER } = await import('../parodies.js')
  expect(PARODY_ORDER.every(k => PARODIES[k])).toBe(true)
  const range = (k, f) => { let lo = Infinity, hi = -Infinity; for (let t = 0; t < 4; t += 0.01) { const P = 0.6, b = { P, ph: (t % P) / P, k: Math.floor(t / P), u: t, onsetAgo: t % 0.15 }; const v = PARODIES[k].at(t, b); for (const x of Object.values(v)) expect(Number.isFinite(x)).toBe(true); lo = Math.min(lo, f(v)); hi = Math.max(hi, f(v)) } return (hi - lo) * 180 / Math.PI }
  for (const k of PARODY_ORDER) range(k, v => v.pitch ?? 0)
  expect(range('yes', v => v.pitch)).toBeGreaterThan(22); expect(range('yes', v => v.pitch)).toBeLessThan(26)
  expect(range('no', v => v.yaw)).toBeGreaterThan(24); expect(range('no', v => v.yaw)).toBeLessThan(28)
})
