// node --test pedal/test/auto-pedal.test.mjs
// The automatic sustain pedal (pedal/auto-pedal.js) on small passages written for it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { autoPedal, applyAutoPedal, hasSustainPedal, beatsFromMidi, describeAutoPedal, roughness, consonance } from '../auto-pedal.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { Midi } = createRequire(import.meta.url)(path.join(root, 'tonejs-midi.js'))
const n = (midi, time, duration, velocity = 0.6, channel = 0) => ({ midi, time, duration, velocity, channel })
const downAt = (events, t) => { let v = 0; for (const e of events) { if (e.time > t) break; v = e.value } return v >= 64 }
const releases = events => { const r = []; let d = false; for (const e of events) { const on = e.value >= 64; if (d && !on) r.push(e.time); d = on } return r }

// a broken chord, low to high, each note held until the next (a left hand's accompaniment figure)
const broken = (pitches, t0, step) => pitches.map((p, i) => n(p, t0 + i * step, step * 0.98))
const C = [36, 43, 48, 52, 55, 60, 64, 67], G = [31, 38, 43, 47, 50, 55, 59, 62], F = [29, 36, 41, 45, 48, 53, 57, 60]

test('intervals: semitone rough and fifth consonant; low clashes rougher than high', () => {
  assert.equal(roughness(60, 60), 0)
  assert.ok(roughness(60, 61) > roughness(60, 62) && roughness(60, 62) > roughness(60, 64))
  assert.ok(roughness(60, 67) < 0.05)
  assert.ok(roughness(40, 41) > 2 * roughness(80, 81))
  assert.ok(roughness(60, 61) > roughness(60, 73))   // a minor second worse than a minor ninth
  assert.ok(consonance(60, 67) > consonance(60, 66))
})

test('broken chords are pedalled, with a change at each new harmony', () => {
  const step = 0.125
  const notes = [...broken(C, 0, step), ...broken(G, 1, step), ...broken(F, 2, step), ...broken(C, 3, step)]
  const r = autoPedal(notes)
  // pedalled through each chord
  for (const t of [0.5, 1.5, 2.5, 3.5]) assert.ok(downAt(r.events, t), `down at ${t}`)
  // and changed within 0.2 s of each new bass note, nowhere else
  const ups = releases(r.events).filter(t => t < 4)
  assert.equal(ups.length, 3, `releases ${ups}`)
  for (const [i, t] of [1, 2, 3].entries()) assert.ok(Math.abs(ups[i] - t) < 0.2, `change near ${t}: ${ups[i]}`)
})

test('a legato change: up after the new bass note, down again while it is still held', () => {
  const notes = [n(36, 0, 1), n(52, 0, 1), n(55, 0, 1), n(31, 1, 1), n(50, 1, 1), n(53, 1, 1)]
  const r = autoPedal(notes)
  const up = r.events.find(e => e.time > 0.5 && e.value < 64), down = r.events.find(e => up && e.time > up.time && e.value >= 64)
  assert.ok(up && down, JSON.stringify(r.events))
  assert.ok(up.time > 1 && up.time < 1.1, `up at ${up.time}`)
  assert.ok(down.time - up.time >= 0.04, 'the dampers get time on the strings')
  assert.ok(down.time < 2, 'down while the new notes are held')
})

test('a chromatic scale in the bass, detached, is left dry', () => {
  const notes = []
  for (let i = 0; i < 24; i++) notes.push(n(36 + i, i * 0.15, 0.08))
  const r = autoPedal(notes)
  assert.ok(r.stats.pedalled < 0.15, `pedalled ${r.stats.pedalled}`)
})

test('staccato chords with rests between them are left dry', () => {
  const notes = []
  for (let i = 0; i < 8; i++) for (const p of [48, 52, 55]) notes.push(n(p + (i % 2) * 2, i * 0.5, 0.1))
  const r = autoPedal(notes)
  assert.ok(r.stats.pedalled < 0.15, `pedalled ${r.stats.pedalled}`)
})

test('the events are in order, alternate between up and down, and end up', () => {
  const notes = [...broken(C, 0, 0.1), ...broken(G, 0.8, 0.1), ...broken(C, 1.6, 0.1)]
  const r = autoPedal(notes)
  let d = false
  for (let i = 0; i < r.events.length; i++) {
    const e = r.events[i]
    assert.ok(e.value >= 0 && e.value <= 127)
    if (i) assert.ok(e.time >= r.events[i - 1].time)
    assert.notEqual(e.value >= 64, d, 'alternates')
    d = e.value >= 64
  }
  assert.equal(d, false)
})

test('applyAutoPedal: a file\'s own pedal is kept unless asked; drums and strings get none', () => {
  const notes = [...broken(C, 0, 0.12), ...broken(G, 1, 0.12)]
  const own = { time: 0, channel: 0, controller: 64, value: 127 }, off = { time: 2, channel: 0, controller: 64, value: 0 }
  const withPedal = () => ({ notes: notes.map(x => ({ ...x })), controlChanges: [own, off, { time: 0, channel: 0, controller: 7, value: 100 }], programs: new Map([[0, 0]]) })
  assert.ok(hasSustainPedal(withPedal()))
  const kept = applyAutoPedal(withPedal(), { mode: 'missing' })
  assert.deepEqual(kept.controlChanges.filter(c => c.controller === 64), [own, off])
  assert.equal(kept.autoPedal.applied, false)
  assert.match(describeAutoPedal(kept.autoPedal), /as written/)
  const replaced = applyAutoPedal(withPedal(), { mode: 'always' })
  assert.ok(replaced.controlChanges.some(c => c.auto) && !replaced.controlChanges.includes(own))
  assert.ok(replaced.controlChanges.some(c => c.controller === 7), 'other controllers stay')
  const none = applyAutoPedal(withPedal(), { mode: 'off' })
  assert.equal(none.controlChanges.filter(c => c.controller === 64).length, 0)

  const band = { notes: [...notes, n(80, 0, 2, 0.5, 1), n(36, 0, 0.1, 1, 9)], controlChanges: [], programs: new Map([[0, 0], [1, 48]]) }
  assert.ok(!hasSustainPedal(band))
  applyAutoPedal(band)
  const chans = new Set(band.controlChanges.map(c => c.channel))
  assert.deepEqual([...chans], [0], 'the piano channel alone')
  assert.ok(band.autoPedal.applied && band.autoPedal.stats.changes >= 1)
  assert.match(describeAutoPedal(band.autoPedal), /automatic/)
})

test('beatsFromMidi: bars and beats of a file on its grid; none for a recorded performance', () => {
  const m = new Midi()
  m.header.setTempo(120)
  m.header.timeSignatures.push({ ticks: 0, timeSignature: [3, 4] })
  const t = m.addTrack()
  for (let i = 0; i < 12; i++) t.addNote({ midi: 60, ticks: i * m.header.ppq, durationTicks: m.header.ppq })
  const b = beatsFromMidi(new Midi(m.toArray()))
  const downbeats = b.filter(x => x.strength === 1).map(x => +x.time.toFixed(3))
  assert.deepEqual(downbeats.slice(0, 3), [0, 1.5, 3])
  assert.ok(b.some(x => x.strength === 0.5 && Math.abs(x.time - 0.5) < 1e-6))

  const p = new Midi(), pt = p.addTrack()
  for (let i = 0; i < 40; i++) pt.addNote({ midi: 60, time: i * 0.237 + (i % 3) * 0.011, duration: 0.2 })
  assert.equal(beatsFromMidi(new Midi(p.toArray())), null)
})

test('a change on a strong beat costs less: the same passage, a beat on each chord, changes as often or more', () => {
  const step = 0.125
  const notes = [...broken(C, 0, step), ...broken(G, 1, step), ...broken(F, 2, step), ...broken(C, 3, step)]
  const beats = [0, 1, 2, 3].map(time => ({ time, strength: 1 }))
  const a = autoPedal(notes, { change: 3 }), b = autoPedal(notes, { change: 3, beats })
  assert.ok(b.stats.changes >= a.stats.changes, `${b.stats.changes} vs ${a.stats.changes}`)
  assert.ok(b.stats.changes >= 2)
})

test('applyAutoPedal again with other options starts from the file, in the same array', () => {
  const s = { notes: [...broken(C, 0, 0.12), ...broken(G, 1, 0.12)], controlChanges: [{ time: 0, channel: 0, controller: 7, value: 90 }] }
  const arr = s.controlChanges
  applyAutoPedal(s, { mode: 'always' })
  const n1 = s.controlChanges.length
  applyAutoPedal(s, { mode: 'always', style: 'dry' }); applyAutoPedal(s, { mode: 'always' })
  assert.equal(s.controlChanges, arr, 'the same array: schedules made from it follow')
  assert.equal(s.controlChanges.length, n1)
  applyAutoPedal(s, { mode: 'off' })
  assert.deepEqual(s.controlChanges, [{ time: 0, channel: 0, controller: 7, value: 90 }])
})

test('una corda: down through a long soft passage, up before the loud one; none for one velocity throughout', async () => {
  const { autoUnaCorda } = await import('../auto-pedal.js')
  const notes = []
  for (let i = 0; i < 40; i++) notes.push(n(60 + (i % 5), i * 0.25, 0.24, 0.75))           // 0-10 s loud
  for (let i = 0; i < 48; i++) notes.push(n(60 + (i % 5), 10 + i * 0.25, 0.24, 0.25))      // 10-22 s soft
  for (let i = 0; i < 40; i++) notes.push(n(60 + (i % 5), 22 + i * 0.25, 0.24, 0.75))      // 22-32 s loud
  const r = autoUnaCorda(notes)
  assert.equal(r.stats.segments, 1, JSON.stringify(r.events))
  const [d, u] = r.events
  assert.ok(d.value >= 64 && d.time > 9 && d.time < 12, `down at ${d.time}`)
  assert.ok(u.value < 64 && u.time > 20 && u.time <= 22, `up at ${u.time}`)
  // a short soft moment (2 s) gets none
  const blip = notes.filter(x => x.time < 10 || x.time >= 22).concat(notes.filter(x => x.time >= 10 && x.time < 12))
  assert.equal(autoUnaCorda(blip).stats.segments, 0)
  // a sequenced file at one velocity
  assert.equal(autoUnaCorda(notes.map(x => ({ ...x, velocity: 0.6 }))).stats.segments, 0)
})

test('applyAutoPedal: una corda judged apart from the sustain pedal, and unaCorda: false leaves CC 67 alone', () => {
  const notes = []
  for (let i = 0; i < 40; i++) notes.push(n(60 + (i % 3) * 4, i * 0.25, 0.24, 0.75))
  for (let i = 0; i < 48; i++) notes.push(n(60 + (i % 3) * 4, 10 + i * 0.25, 0.24, 0.25))
  const own = [{ time: 0, channel: 0, controller: 64, value: 127 }, { time: 30, channel: 0, controller: 64, value: 0 }]
  const s = applyAutoPedal({ notes, controlChanges: own.slice() })
  assert.ok(!s.autoPedal.applied && s.autoPedal.unaCorda.applied, 'the file\'s sustain kept, an una corda written')
  assert.ok(s.controlChanges.some(c => c.controller === 67 && c.value >= 64 && c.auto))
  assert.match(describeAutoPedal(s.autoPedal), /as written in the file; una corda \d+% \(automatic\)/)
  applyAutoPedal(s, { unaCorda: false })
  assert.equal(s.controlChanges.filter(c => c.controller === 67).length, 0)
  applyAutoPedal(s, { mode: 'off' })
  assert.equal(s.controlChanges.filter(c => c.controller === 67 || c.controller === 64).length, 0)
})
