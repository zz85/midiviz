// bun test pianist/test/lesson.test.js
// The lesson lane's layout (pianist/lesson.js layoutLane): where each note is at a song
// time, for each of #030's directions, and the settings section the studio draws.
import { test, expect, mock } from 'bun:test'
const shim = await import('./three-shim.mjs')
mock.module('three', () => shim)
const { layoutLane, lessonSection, lessonFxSection, lessonKeysSection, tiltOf, LESSON_DIRS, LANE_LEN, LOOKAHEAD } = await import('../lesson.js')
const { groupLessonChords, adjacentLessonChord } = await import('../lesson-study.js')

const speed = LANE_LEN / LOOKAHEAD
const run = (notes, t, dir) => {
  const bars = [], sparks = []
  layoutLane(notes, t, dir, { put: (i, d0, d1, o) => bars.push({ i, d0, d1, ...o }), spark: (i, t0, v) => sparks.push({ i, t0, v }) })
  return { bars, sparks }
}
const note = (time, duration = 0.5, midi = 60) => ({ time, duration, midi, velocity: 0.7 })

test('falling: a note on its way is LOOKAHEAD ahead at most, and is swallowed by the key as it sounds', () => {
  const ns = [note(2, 0.5)]
  expect(run([note(3, 0.5)], 0, 'fall').bars).toEqual([])            // 3 s ahead: past the 2.6 s the lane shows
  expect(run(ns, 0, 'fall').bars[0].d0).toBeCloseTo(2 * speed, 6)   // 2 s ahead: on the lane, 2 s * speed from the keys
  const ahead = run(ns, 1, 'fall').bars[0]
  expect(ahead.d0).toBeCloseTo(1 * speed, 6); expect(ahead.d1).toBeCloseTo(1.5 * speed, 6)
  expect(ahead.rising).toBe(false); expect(ahead.on).toBe(false); expect(ahead.glyph).toBe(true)
  const held = run(ns, 2.25, 'fall')
  expect(held.bars[0].d0).toBe(0); expect(held.bars[0].d1).toBeCloseTo(0.25 * speed, 6); expect(held.bars[0].on).toBe(true)
  expect(held.sparks).toEqual([{ i: 0, t0: 2, v: 0.7 }])             // sparks from its onset
  expect(run(ns, 2.6, 'fall').bars).toEqual([])                      // released: gone
})

test('rising: grows out of the key while held, then floats away and off the lane', () => {
  const ns = [note(1, 1)]
  expect(run(ns, 0.5, 'rise').bars).toEqual([])
  const b = run(ns, 1.5, 'rise').bars[0]
  expect(b.rising).toBe(true); expect(b.d0).toBe(0); expect(b.d1).toBeCloseTo(0.5 * speed, 6)
  const away = run(ns, 3, 'rise').bars[0]
  expect(away.d0).toBeCloseTo(1 * speed, 6); expect(away.d1).toBeCloseTo(2 * speed, 6)
  expect(run(ns, 1 + 1 + LOOKAHEAD + 0.01, 'rise').bars).toEqual([])
})

test('both: the falling note and a dim, narrow rising copy', () => {
  const b = run([note(1, 1)], 1.5, 'both').bars
  expect(b.length).toBe(2)
  const rise = b.find(x => x.rising), fall = b.find(x => !x.rising)
  expect(rise.alpha).toBe(0.3); expect(rise.width).toBe(0.55); expect(rise.glyph).toBe(false)
  expect(fall.alpha).toBe(1); expect(fall.on).toBe(true)
})

test('phased: the direction flips every 6 s of the song; random keeps each note\'s pick from frame to frame', () => {
  expect(run([note(1, 1)], 1.5, 'phase').bars[0].rising).toBe(false)
  expect(run([note(7, 1)], 7.5, 'phase').bars[0].rising).toBe(true)
  const ns = Array.from({ length: 40 }, (_, k) => note(1 + k * 0.01, 1, 40 + k))
  const a = run(ns, 1.5, 'random').bars.map(x => x.rising), b = run(ns, 1.6, 'random').bars.map(x => x.rising)
  expect(a).toEqual(b)
  expect(a.some(Boolean) && a.some(x => !x)).toBe(true)
})

test('fountain: rises while held, peaks a third of the lane up, falls back onto its key and sparks there', () => {
  const ns = [note(1, 0.2)], L = 0.2 * speed, H = LANE_LEN / 3, g = speed * speed / (2 * H)
  const peakT = 1.2 + speed / g
  const top = run(ns, peakT, 'fountain').bars[0]
  expect(top.d0).toBeCloseTo(H, 4); expect(top.d1).toBeCloseTo(H + L, 4)
  expect(run(ns, peakT + 0.3, 'fountain').bars[0].alpha).toBeCloseTo(0.35, 6)   // dimmed on the way down
  const land = 1.2 + (speed + Math.sqrt(speed * speed + 2 * g * L)) / g
  const after = run(ns, land + 0.1, 'fountain')
  expect(after.bars).toEqual([])
  expect(after.sparks).toEqual([{ i: 0, t0: land, v: 0.1 }])
  expect(run(ns, 0.9, 'fountain').bars).toEqual([])                  // nothing before it is played
})

test('a seek draws the same frame: the layout is a function of song time alone', () => {
  const ns = Array.from({ length: 200 }, (_, k) => note(k * 0.13, 0.2 + (k % 5) * 0.1, 30 + (k * 7) % 60))
  for (const [dir] of LESSON_DIRS) expect(run(ns, 9.37, dir)).toEqual(run(ns, 9.37, dir))
})

test('the Lesson section: off by default, each item kept in the link, the tilt following the camera', () => {
  const sec = lessonSection()
  const by = Object.fromEntries(sec.items.map(it => [it.key, it]))
  expect(by.lesson.default).toBe(false); expect(by.lesson.url).toBe('lesson')
  expect(sec.items.every(it => it.url && (it.el === null || it.key === 'lesson'))).toBe(true)
  expect(by.lesson.el).toBe('lessonOn')   // the main menu's checkbox
  expect(by.lessonBg.options.map(o => o[0])).toEqual(['grey', 'clear'])
  expect(by.lessonBgAlpha.when({ lessonBg: 'clear' })).toBe(false)
  expect(by.lessonTilt.base({ lessonCam: 'top' })).toBe(0)
  expect(by.lessonTilt.base({ lessonCam: 'first' })).toBe(62)
  expect(tiltOf('page')).toBe(55)
  expect(lessonSection({ available: false }).when()).toBe(false)
})

test('the particles section: curl plume on by default, its controls shown only with it, every key its own link key', () => {
  const sec = lessonFxSection(), urls = [...lessonSection().items, ...lessonKeysSection().items, ...sec.items].map(it => it.url)
  expect(new Set(urls).size).toBe(urls.length)
  const by = Object.fromEntries(sec.items.map(it => [it.key, it]))
  expect(by.lessonCurl.default).toBe(true)
  expect(by.lessonCurlStrength.when({ lessonCurl: false })).toBe(false)
  expect(by.lessonCurlScale.format(0.04)).toBe('25 cm eddies')
})

test('seconds shown: a shorter lookahead moves the notes faster', () => {
  const at = la => { const b = []; layoutLane([note(2, 0.5)], 1, 'fall', { put: (i, d0) => b.push(d0), lookahead: la }); return b[0] }
  expect(at(2.6)).toBeCloseTo(LANE_LEN / 2.6, 6)
  expect(at(1.3)).toBeCloseTo(LANE_LEN / 1.3, 6)
})

test('study controls group near-simultaneous notes as one chord and step between chord starts', () => {
  const groups = groupLessonChords([note(1), note(1.02, 0.5, 64), note(1.08), note(2)])
  expect(groups.map(g => [g.time, g.indices])).toEqual([[1, [0, 1]], [1.08, [2]], [2, [3]]])
  expect(adjacentLessonChord(groups, 1, 1)).toBe(1)
  expect(adjacentLessonChord(groups, 1.08, -1)).toBe(0)
  expect(adjacentLessonChord(groups, 0, -1)).toBe(0)
  expect(adjacentLessonChord(groups, 9, 1)).toBe(2)
})

test('the Lesson section keeps optional chord auto-pause off by default and in the link', () => {
  const item = lessonSection().items.find(x => x.key === 'lessonAutoPause')
  expect(item.default).toBe(false)
  expect(item.url).toBe('lautopause')
})

test('the Lesson keys section: the lane on by default, lit keys alone a link away, fingers on the keys with the lane off', () => {
  const by = Object.fromEntries(lessonKeysSection().items.map(it => [it.key, it]))
  expect(by.lessonLane.default).toBe(true); expect(by.lessonLane.url).toBe('llane')
  expect(by.lessonKeyFingers.default).toBe('auto')
  expect(by.lessonKeyAhead.default).toBe(0); expect(by.lessonKeyAhead.format(0)).toBe('off')
  expect(by.lessonKeyAheadLevel.when({ lessonKeyGlow: true, lessonKeyAhead: 0 })).toBe(false)
  expect(by.lessonKeyAheadLevel.when({ lessonKeyGlow: true, lessonKeyAhead: 0.5 })).toBe(true)
  expect(by.lessonKeyWhite.when({ lessonKeyGlow: false })).toBe(false)
})
