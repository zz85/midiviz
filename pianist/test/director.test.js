// bun test pianist/test
// Regression checks for the camera director (pianist/director.js) on made-up
// songs: phrases of 4–7 s and a rising and falling energy curve.
import { test, expect, mock } from 'bun:test'

// the page gets three.js from a CDN; here a stand-in with the bits the director uses
// (a module object, not import(): a factory that imports hangs bun 1.3 once another test file has mocked 'three')
const shim = await import('./three-shim.mjs')
mock.module('three', () => shim)
const { Vector3 } = shim
const { planShots, planShort, createDirector, SPOTS, stringsShare, STRINGS_LEVELS, showsFeet, sunSpot, LONG_CLOSE } = await import('../director.js')

function song(k, duration = 600) {
  const phrases = []
  let t = 1 + k * 0.37
  while (t < duration) { const L = 4 + 3 * Math.abs(Math.sin(t * 1.3 + k)); phrases.push([t, t + L - 0.3, 0]); t += L }
  return { duration, phrases, glances: [], energyAt: t => 0.45 + 0.4 * Math.sin(t / 25 + k) }
}
const songs = Array.from({ length: 20 }, (_, k) => song(k))
const films = songs.map(s => planShots(s))

test('the film covers the song with real spots, and repeats for the same song', () => {
  for (const sh of films) {
    expect(sh[0].t0).toBe(0)
    for (let i = 1; i < sh.length; i++) {
      expect(SPOTS[sh[i].name]).toBeDefined()
      expect(sh[i].t0).toBe(sh[i - 1].t1)
      expect(sh[i].name).not.toBe(sh[i - 1].name)
    }
  }
  expect(planShots(song(3))).toEqual(planShots(song(3)))
  expect(planShots(song(3))[3].name + planShots(song(3))[4].name).not.toBe(planShots(song(4))[3].name + planShots(song(4))[4].name)
})

test('never much more than a minute without a wide shot or her face', () => {
  const faceSeen = s => ['head', 'figure'].includes(s.subj) && Math.abs(((s.az + 540) % 360) - 180) >= 80 && s.el < 45
  for (const sh of films) {
    let wide = 0, face = 0
    for (const s of sh) {
      expect(s.t0 - wide).toBeLessThan(75)
      expect(s.t0 - face).toBeLessThan(75)
      if (SPOTS[s.name].size === 2) wide = s.t1
      if (faceSeen(SPOTS[s.name])) face = s.t1
    }
  }
})

test('Across the piano gets the most screen time; top down stays rare', () => {
  const time = {}
  for (const sh of films) for (const s of sh.slice(1)) time[s.name] = (time[s.name] || 0) + s.t1 - s.t0
  const total = Object.values(time).reduce((a, b) => a + b, 0), pct = n => 100 * (time[n] || 0) / total
  expect(Object.keys(time).sort((a, b) => time[b] - time[a])[0]).toBe('tail')
  expect(pct('top')).toBeLessThan(7)
  expect(pct('shoulder')).toBeLessThan(10)
})

test('the camera stays outside the piano and holds still within a shot', () => {
  const d = createDirector()
  d.setSong(song(2, 120))
  const live = { head: new Vector3(0, 122, 32), hands: new Vector3(0, 76, 0) }
  let shot = null, aim = null
  for (let i = 0; i < 120 * 60; i++) {
    const t = i / 60
    live.head.set(8 * Math.sin(i / 50), 122, 32); live.hands.set(30 * Math.sin(i / 90), 76, 0)
    const o = d.update(t, 1 / 60, live), p = o.pos
    expect(Math.abs(p.x) < 82 && p.y > 58 && p.y < 106 && p.z > -215 && p.z < 4).toBe(false)   // (the case: rim bottom to rim top; under the keybed is open)
    const sh = d.shots.find(s => s.t0 <= t && s.t1 > t)
    if (sh !== shot || t < sh.t0 + sh.glide + 0.05) { shot = sh; aim = o.target.clone() }
    else expect(o.target.distanceTo(aim)).toBeLessThan(2)   // (the handheld sway moves it a few mm)
  }
})

test("Director's cut: orbit first, no two zooms or cranes in a row, a new framing every take", () => {
  const d = createDirector(), live = { head: new Vector3(0, 122, 32), hands: new Vector3(0, 76, 0) }
  const view = { pos: [-42, 178, 104], target: [8, 82, -12], fov: 40 }, takes = []
  for (let i = 0; i < 300 * 30; i++) { const o = d.sequence(view, 'cut', i / 30, live); if (o.shot !== takes.at(-1)) takes.push(o.shot) }
  expect(takes[0].move).toBe('orbit')
  for (let i = 1; i < takes.length; i++) {
    const a = takes[i - 1], b = takes[i]
    expect(a.move.startsWith('zoom') && b.move.startsWith('zoom')).toBe(false)
    expect(a.move === 'crane' && b.move === 'crane').toBe(false)
    expect(b.frame).not.toBe(a.frame)
  }
})

test('Inside the piano: avoided, every shot keeps the strings under its limit, and there is still a film', () => {
  // (the estimate itself: the hammers close-up is mostly strings, along the keys none)
  expect(stringsShare('hammers')).toBeGreaterThan(0.5)
  expect(stringsShare('keys')).toBeLessThan(0.01)
  expect(stringsShare('lowRight')).toBeLessThan(0.01)
  for (const [level, max] of Object.entries(STRINGS_LEVELS)) {
    for (let k = 1; k <= 4; k++) {
      const s = song(k, 300)
      const shots = planShots(s, { strings: max })
      expect(shots.length).toBeGreaterThan(10)
      for (const sh of shots) expect(stringsShare(sh.name)).toBeLessThanOrEqual(max)
      // her face and the keys both still get screen time
      expect(shots.some(sh => SPOTS[sh.name].subj === 'head')).toBe(true)
      expect(shots.some(sh => SPOTS[sh.name].subj === 'hands')).toBe(true)
      // a Short, one picture or each half of a stacked one
      for (const o of [{}, { half: 'her' }, { half: 'hands' }]) {
        const sh2 = planShort(s, { window: [60, 120], strings: max, ...o })
        expect(sh2.length).toBeGreaterThan(3)   // (her half cuts every 6–11 s)
        for (const x of sh2) expect(stringsShare(x.name, !o.half)).toBeLessThanOrEqual(max)
      }
    }
  }
})

test('Pedal shots off: no feet or pedal shots in the film or a Short', () => {
  for (let k = 1; k <= 4; k++) {
    const s = song(k, 600)
    const on = planShots(s), off = planShots(s, { pedals: false })
    expect(off.length).toBeGreaterThan(20)
    expect(off.some(sh => sh.name === 'feet' || sh.name === 'pedalsClose')).toBe(false)
    for (const o of [{}, { half: 'hands' }]) expect(planShort(s, { window: [60, 150], pedals: false, ...o }).some(sh => sh.name === 'pedalsClose' || sh.name === 'feet')).toBe(false)
    if (k === 1) expect(on.length).toBeGreaterThan(20)
  }
  // (with them on, some film of these four songs does use them)
  expect([1, 2, 3, 4].some(k => planShots(song(k, 600)).some(sh => sh.name === 'feet' || sh.name === 'pedalsClose'))).toBe(true)
})

test('Feet off: no planned shot shows her feet; opening wide: the first shot is the whole stage', () => {
  for (let k = 1; k <= 4; k++) {
    const s = song(k, 300)
    for (const sh of planShots(s, { pedals: false })) expect(showsFeet(sh.name, false)).toBe(false)
    for (const sh of planShort(s, { window: [60, 120], pedals: false })) expect(showsFeet(sh.name, true)).toBe(false)
    // the pedal spots themselves count as showing the feet
    expect(showsFeet('pedalsClose')).toBe(true); expect(showsFeet('feet')).toBe(true)
    // her face and the keys still both filmed in a Short without the feet
    const sh = planShort(s, { window: [60, 120], pedals: false })
    expect(sh.some(x => SPOTS[x.name].subj === 'head')).toBe(true)
    expect(sh.some(x => SPOTS[x.name].subj === 'hands')).toBe(true)
    // opening wide
    const film = planShots(s, { opening: 'wide' }), short = planShort(s, { window: [60, 120], opening: 'wide' })
    expect(film[0].name).toBe('stage'); expect(film[0].t1 - film[0].t0).toBeGreaterThanOrEqual(7)
    expect(short[0].name).toBe('stage'); expect(short[0].t1 - short[0].t0).toBeGreaterThanOrEqual(5.5)
    expect(film.slice(1).some(x => x.name === 'stage')).toBe(false)
    // never drawn otherwise
    expect(planShots(s).some(x => x.name === 'stage')).toBe(false)
    expect(planShort(s, { window: [60, 120] }).some(x => x.name === 'stage')).toBe(false)
  }
})

test('opening wide: the whole stage first, pushing in, for at least 7 s', () => {
  for (const s of songs.slice(0, 5)) {
    const sh = planShots(s, { opening: 'wide' })
    expect(sh[0].name).toBe('stage')
    expect(sh[0].move).toBe('dollyIn')
    expect(sh[0].t1).toBeGreaterThanOrEqual(7)
    expect(sh.slice(1).some(x => x.name === 'stage')).toBe(false)
  }
})

test('sunSpot: the camera opposite a low sun, nothing for a high one or one down', () => {
  const dir = (az, el) => { const a = az * Math.PI / 180, e = el * Math.PI / 180; return { x: Math.cos(e) * Math.sin(a), y: Math.sin(e), z: Math.cos(e) * Math.cos(a) } }
  // the sun along +z (az 0 in the director's frame): the camera on -z, az 180, 7 deg off the line
  const v = sunSpot(dir(0, 9))
  expect(v.az).toBe(-173)
  expect(v.el).toBe(0)
  // the camera's look down plus the sun's height stay inside half the 36 deg frame
  for (const el of [1, 5, 9, 13, 17]) { const s = sunSpot(dir(40, el)); expect(s.el + el).toBeLessThanOrEqual(15); expect(s.el + el).toBeGreaterThan(3) }
  expect(sunSpot(dir(0, 30))).toBe(null)
  expect(sunSpot(dir(0, -2))).toBe(null)
  expect(sunSpot(null)).toBe(null)
})

test('into the sun: only with a sun, then a far shot that recurs, and no other spot changes', () => {
  const plain = films.slice(0, 8)
  for (const sh of plain) expect(sh.some(x => x.name === 'sunward')).toBe(false)
  const sun = { az: 120, el: 2 }
  let used = 0
  for (const s of songs.slice(0, 8)) {
    const sh = planShots(s, { sun, sizes: [1, 2], mix: { keys: 0.5, her: 0.38, piano: 0.12 } })
    const n = sh.filter(x => x.name === 'sunward').length
    used += n > 0
    for (let i = 1; i < sh.length; i++) expect(sh[i].name).not.toBe(sh[i - 1].name)
  }
  expect(used).toBeGreaterThanOrEqual(6)
  expect(SPOTS.sunward.az).toBe(120)
  expect(SPOTS.sunward.size).toBe(2)
})

test('one long take: far to her hands at the start, her hands to far at the end, no gaps', () => {
  for (const s of songs.slice(0, 6)) for (const long of ['in', 'out', 'both']) {
    const sh = planShots(s, { long, longLen: 45 })
    expect(sh[0].t0).toBe(0)
    for (let i = 1; i < sh.length; i++) { expect(sh[i].t0).toBe(sh[i - 1].t1); expect(sh[i].t1).toBeGreaterThan(sh[i].t0) }
    if (long !== 'out') {
      expect(sh[0]).toMatchObject({ move: 'journey', from: 'distant', name: LONG_CLOSE })
      expect(Math.abs(sh[0].t1 - 45)).toBeLessThanOrEqual(9)
      expect(sh[1].name).not.toBe(LONG_CLOSE)
    }
    if (long !== 'in') {
      const z = sh.at(-1)
      expect(z).toMatchObject({ move: 'journey', from: LONG_CLOSE, name: 'distant' })
      expect(z.t1).toBeGreaterThan(s.duration)
      expect(Math.abs(s.duration - z.t0 - 45)).toBeLessThanOrEqual(9)
    }
    expect(sh.filter(x => x.move === 'journey').length).toBe(long === 'both' ? 2 : 1)
  }
})

test('the long take moves smoothly from 26 m to her hands', () => {
  const d = createDirector({ long: 'in', longLen: 40 })
  d.setSong(songs[2])
  const live = { hands: new Vector3(0, 76, 0), head: new Vector3(0, 122, 32) }
  const dist = [], step = []
  let prev = null
  for (let t = 0; t <= 39; t += 0.5) {
    const c = d.update(t, 0.5, live)
    dist.push(c.pos.distanceTo(c.target))
    if (prev) step.push(c.pos.distanceTo(prev))
    prev = c.pos.clone()
  }
  expect(dist[0]).toBeGreaterThan(2000)
  expect(dist.at(-1)).toBeLessThan(140)
  for (let i = 1; i < dist.length; i++) expect(dist[i]).toBeLessThanOrEqual(dist[i - 1] * 1.03)
  // no jump: the camera never moves more than a fifth of its distance in half a second
  for (let i = 0; i < step.length; i++) expect(step[i]).toBeLessThan(0.2 * dist[i] + 5)
})
