// bun test pianist/test/behaviours.test.js
// The behaviours (pianist/behaviours.js) of the characters (pianist/characters.js) on made-up passages.
import { test, expect } from 'bun:test'
import { planBehaviours, createMixer, BEHAVIOURS, EVENT_KINDS } from '../behaviours.js'
import { CHARACTERS, PARODY_ORDER, TRAITS, makeCharacter } from '../characters.js'
import { analyseMusic } from '../music-features.js'

const chord = (t, d, v, hand = 'R', ps = [60, 64, 67]) => ps.map(p => ({ on: t, off: t + d, velocity: v, pitch: p + (hand === 'L' ? -24 : 0), hand, finger: 1 }))
// soft chords with breaths, loud short ones with rests, a loud driving middle
const piece = () => [
  ...[0, 1, 2, 3].flatMap(i => chord(1 + i * 3, 1, 0.4)),
  ...[0, 1, 2, 3].flatMap(i => chord(14 + i * 1.2, 0.2, 0.95)),
  ...Array.from({ length: 40 }, (_, i) => chord(20 + i * 0.25, 0.2, 0.85, i % 2 ? 'L' : 'R', [60])).flat(),
  ...chord(32, 2, 0.7), ...chord(32, 2, 0.7, 'L'),
]
const F = analyseMusic(piece())
const GESTURES = EVENT_KINDS.filter(k => !['glance', 'weight', 'blink'].includes(k))

test('the same notes give the same plan', () => {
  const a = planBehaviours(analyseMusic(piece()), 'romantic'), b = planBehaviours(analyseMusic(piece()), 'romantic')
  expect(a.events.filter(e => GESTURES.includes(e.kind)).length).toBeGreaterThan(3)
  expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events))
})

test('Still has no gestures; every concert character plans some', () => {
  expect(planBehaviours(F, 'still').events.filter(e => GESTURES.includes(e.kind)).length).toBe(0)
  for (const [k, c] of Object.entries(CHARACTERS)) if (c.group === 'Concert' && k !== 'still') expect(planBehaviours(F, k).events.some(e => GESTURES.includes(e.kind))).toBe(true)
})

test('a hand gesture never lifts a hand off a held key, and is down before the next note', () => {
  for (const k of Object.keys(CHARACTERS)) {
    const notes = piece(), p = planBehaviours(analyseMusic(notes), { base: k, size: 2 })
    for (const n of notes) for (let t = n.on - 0.1; t <= n.off - 0.02; t += 0.01) expect(p.hand(n.hand, t)[0]).toBeLessThan(0.05)
  }
})

test('head shakes swing to both sides, within 25 degrees', () => {
  const p = planBehaviours(F, 'ott'), sh = p.events.filter(e => e.kind === 'shake')
  expect(sh.length).toBeGreaterThan(0)
  let lo = 0, hi = 0
  for (const e of sh) for (let t = e.t; t <= e.end; t += 0.01) { const y = p.head(t).yaw; lo = Math.min(lo, y); hi = Math.max(hi, y) }
  expect(lo).toBeLessThan(-0.05); expect(hi).toBeGreaterThan(0.05)
  expect(Math.max(-lo, hi)).toBeLessThan(25 / 57.3)
})

test('each #058 drill plans its own gesture', async () => {
  const { DRILLS, drillSong } = await import('../gesture-drills.js')
  for (const k of Object.keys(DRILLS)) {
    const s = drillSong(k), notes = s.notes.map(n => ({ pitch: n.midi, on: n.time, off: n.time + n.duration, velocity: n.velocity, hand: n.hand }))
    const G = analyseMusic(notes)
    if (k === 'sink') G.energyAt = t => (t < 3 ? 0.8 : 0.1)
    const p = planBehaviours(G, { base: 'still', certain: 1, [k]: 1 }), mine = p.events.filter(e => GESTURES.includes(e.kind))
    expect(mine.some(e => e.kind === k)).toBe(true)
    expect(mine.every(e => e.kind === k)).toBe(true)
  }
})

// a steady piece: a chord on each beat, 0.6 s apart, two hands
const steady = analyseMusic(Array.from({ length: 24 }, (_, i) => [...chord(0.5 + i * 0.6, 0.5, 0.7), ...chord(0.5 + i * 0.6, 0.5, 0.7, 'L')]).flat())
const channels = (c, from = 3, to = 9) => {
  const p = planBehaviours(steady, c), o = {}, out = []
  for (let t = from; t < to; t += 1 / 60) { p.targets(t, { E: 0.6, A: 0, g: 1, gg: 1, gd: 1, x: 1, b: steady.beatAt(t), prev: { gb: 0, gy: 0, side: 0 } }, o); out.push({ ...o }) }
  return out
}
const p2p = (rows, k) => (Math.max(...rows.map(r => r[k])) - Math.min(...rows.map(r => r[k]))) * 180 / Math.PI

test('every character gives finite channels; Yes and No have the measured size', () => {
  for (const k of Object.keys(CHARACTERS)) for (const r of channels(k)) for (const v of Object.values(r)) expect(Number.isFinite(v)).toBe(true)
  // measured from a parody video: a nod of 24 degrees peak to peak (16-28), a shake of 26 (15-31)
  const yes = p2p(channels('yes'), 'dp'), no = p2p(channels('no'), 'dy')
  expect(yes).toBeGreaterThan(18); expect(yes).toBeLessThan(28)
  expect(no).toBeGreaterThan(22); expect(no).toBeLessThan(30)
  // and at the measured rate: a nod a beat, its lowest 30 ms before the onset
  const rows = channels('yes', 3.2, 3.8), lowest = 3.2 + rows.reduce((m, r, i) => (r.dp < rows[m].dp ? i : m), 0) / 60
  expect(Math.abs(lowest - (0.5 + 5 * 0.6 - 0.03))).toBeLessThan(0.03)
})

test('Electrocuted jolts on phrase starts, downbeats and loud chords, not every note', () => {
  const p = planBehaviours(F, 'electrocuted'), j = p.events.filter(e => e.kind === 'jolt')
  expect(j.length).toBeGreaterThan(2)
  expect(j.length).toBeLessThan(F.chords.length / 3)
})

test('the mixer fades from one character into the next', () => {
  const m = createMixer(), a = planBehaviours(steady, 'mummified'), b = planBehaviours(steady, 'blind'), x = () => ({ E: 0.5, A: 0, g: 1, gg: 1, gd: 1, x: 1, b: steady.beatAt(4) })
  for (let i = 0; i < 60; i++) m.step(a, 4, 1 / 60, x())
  const before = m.step(a, 4, 1 / 60, x()).dp
  m.blend(a, 0.4)
  const first = m.step(b, 4, 1 / 60, x()).dp
  for (let i = 0; i < 30; i++) m.step(b, 4, 1 / 60, x())
  const after = m.step(b, 4, 1 / 60, x()).dp
  expect(Math.abs(first - before)).toBeLessThan(0.05)
  expect(Math.abs(after - (-20.5 * Math.PI / 180))).toBeLessThan(0.01)
})

test('every trait has a range, a default inside it and a label', () => {
  for (const t of TRAITS) { expect(t.min).toBeLessThan(t.max); expect(t.def).toBeGreaterThanOrEqual(t.min); expect(t.def).toBeLessThanOrEqual(t.max); expect(t.label.length).toBeGreaterThan(1) }
  for (const k of PARODY_ORDER) expect(makeCharacter(k).certain).toBe(1)
  for (const t of TRAITS) if (t.behaviour) expect(BEHAVIOURS[t.behaviour]).toBeTruthy()
})

test('a character saved from the sliders joins the characters, and is planned as tuned', async () => {
  const { saveCharacter, deleteCharacter, exportCharacters, importCharacters, CHARACTERS: C } = await import('../characters.js')
  const tuned = makeCharacter('romantic', { shake: 1.6, 'shake.angle': 20, rock: 2.2 })
  const key = saveCharacter('My Ott!', tuned)
  expect(key).toBe('my:my-ott')
  expect(C[key].group).toBe('Saved')
  const back = makeCharacter(key)
  expect(back.shake).toBe(1.6); expect(back['shake.angle']).toBe(20); expect(back.rock).toBe(2.2); expect(back.float).toBe(tuned.float)
  expect(planBehaviours(F, key).events.filter(e => e.kind === 'shake').length).toBeGreaterThanOrEqual(planBehaviours(F, 'romantic').events.filter(e => e.kind === 'shake').length)
  const json = exportCharacters()
  deleteCharacter(key); expect(C[key]).toBeUndefined()
  expect(importCharacters(json)).toBe(1); expect(C[key].label).toBe('My Ott!')
  deleteCharacter(key)
})

test('each continuous behaviour a character uses shows, with how far it moves her', () => {
  const nat = planBehaviours(steady, 'natural')
  expect(nat.continuous).toEqual(expect.arrayContaining(['rock', 'sway', 'accentNod', 'breath']))
  expect(nat.continuous).not.toContain('writhe')
  const pos = planBehaviours(steady, 'possessed'), sizes = []
  expect(pos.continuous).toContain('writhe')
  for (let t = 1; t < 8; t += 0.05) sizes.push(pos.continuousAt('writhe', t).size)
  expect(Math.max(...sizes)).toBeGreaterThan(10)   // (16 degrees of writhing, at its peak)
  expect(planBehaviours(steady, 'staring').continuous).toContain('lookCam')
  expect(planBehaviours(steady, 'still').continuous).not.toContain('hold')
})
