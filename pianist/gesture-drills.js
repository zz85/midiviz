// Short passages that call for one gesture each (#058 Gestures): looped, with
// pianist/gestures.js planning `always` and that gesture alone, so it comes
// at the same moment on every pass. Notes as notation3d/midi-score.js gives
// them: { midi, time, duration, velocity, hand }, times in seconds.
const C = [60, 64, 67], F = [60, 65, 69], G = [59, 62, 67], Am = [60, 64, 69]
const chord = (out, ps, t, d, v, hand) => { for (const p of ps) out.push({ midi: p, time: t, duration: d, velocity: v, hand }) }
const bass = (out, p, t, d, v) => chord(out, [p, p + 12], t, d, v, 'L')

export const DRILLS = {
  // a soft chord held, let go, a breath: the right hand floats up, then the left
  float: { label: 'Float: soft chords with breaths', length: 9, make(o) {
    chord(o, C, 0.5, 1.6, 0.42, 'R'); bass(o, 48, 0.5, 2.2, 0.38)
    chord(o, F, 4.5, 1.6, 0.42, 'R'); bass(o, 41, 4.5, 2.2, 0.38)
  } },
  // loud short chords with rests after them
  flick: { label: 'Flick: loud staccato chords', length: 7, make(o) {
    // (soft notes first, in both hands, so the chords read as loud for the passage)
    for (let i = 0; i < 4; i++) { chord(o, [72 + 2 * i], 0.1 + i * 0.12, 0.1, 0.45, 'R'); chord(o, [48 + 2 * i], 0.1 + i * 0.12, 0.1, 0.4, 'L') }
    for (const t of [0.6, 2.6, 4.6]) { chord(o, [64, 67, 72, 76], t, 0.14, 0.98, 'R'); bass(o, 36, t, 0.14, 0.98) }
  } },
  // a quiet run, a breath, a loud entry
  intake: { label: 'Intake: a breath before each entry', length: 8, make(o) {
    for (let i = 0; i < 6; i++) chord(o, [72 + [0, 2, 4, 5, 7, 4][i]], 0.4 + i * 0.25, 0.24, 0.55, 'R')
    bass(o, 48, 0.4, 1.5, 0.45)
    chord(o, [67, 72, 76], 3.6, 1.4, 0.95, 'R'); bass(o, 36, 3.6, 1.4, 0.95)
  } },
  // a crescendo into a climax chord, held
  throw: { label: 'Throw back: a climax chord', length: 9, make(o) {
    for (let i = 0; i < 8; i++) { const v = 0.55 + i * 0.05; chord(o, i % 2 ? F : C, 0.3 + i * 0.35, 0.3, v, 'R'); bass(o, i % 2 ? 41 : 48, 0.3 + i * 0.35, 0.3, v) }
    chord(o, [72, 76, 79, 84], 3.2, 2.6, 1, 'R'); chord(o, [36, 43, 48], 3.2, 2.6, 1, 'L')
  } },
  // driving octaves on the beat
  beatNod: { label: 'Beat nod: driving chords on the beat', length: 8, make(o) {
    for (let i = 0; i < 4; i++) chord(o, [72], 0.2 + i * 0.5, 0.45, 0.4, 'R')
    for (let i = 0; i < 10; i++) { const t = 2.2 + i * 0.5; chord(o, i % 2 ? [67, 72] : [64, 72], t, 0.3, 0.92, 'R'); bass(o, i % 4 < 2 ? 36 : 43, t, 0.3, 0.9) }
  } },
  // a quiet bar, then loud and driving: a burst of shakes on the beat
  shake: { label: 'Head shake: loud driving phrase', length: 9, make(o) {
    for (let i = 0; i < 4; i++) chord(o, [72], 0.2 + i * 0.5, 0.45, 0.35, 'R')
    for (let i = 0; i < 12; i++) { const t = 2.2 + i * 0.45; chord(o, [[64, 67, 72], [65, 69, 72], [67, 71, 74]][Math.floor(i / 4) % 3], t, 0.32, 0.95, 'R'); bass(o, [36, 41, 43][Math.floor(i / 4) % 3], t, 0.32, 0.95) }
  } },
  // a long, singing melody note over soft chords
  tremble: { label: 'Tremble: a long melody note', length: 8, make(o) {
    chord(o, [76], 0.5, 3.6, 0.6, 'R'); chord(o, [74], 4.3, 0.5, 0.5, 'R'); chord(o, [72], 4.8, 2, 0.5, 'R')
    for (let i = 0; i < 12; i++) chord(o, [[[48, 55, 64], [45, 52, 60]][i < 8 ? 0 : 1][i % 3]], 0.5 + i * 0.55, 0.5, 0.3, 'L')
  } },
  // loud, then very quiet: the head sinks toward the keys
  sink: { label: 'Sink: loud, then very quiet', length: 10, make(o) {
    for (let i = 0; i < 6; i++) { chord(o, i % 2 ? G : C, 0.3 + i * 0.4, 0.35, 0.9, 'R'); bass(o, i % 2 ? 43 : 48, 0.3 + i * 0.4, 0.35, 0.85) }
    for (let i = 0; i < 12; i++) chord(o, [[Am, F][Math.floor(i / 6)][i % 3] + 12], 3.2 + i * 0.5, 0.48, 0.18, 'R')
    bass(o, 45, 3.2, 3, 0.15); bass(o, 41, 6.2, 3, 0.15)
  } },
}

/** The drill's notes, as a schedule (sorted), and its loop length. */
export function drillSong(kind) {
  const d = DRILLS[kind], notes = []
  d.make(notes)
  notes.sort((a, b) => a.time - b.time || a.midi - b.midi)
  return { title: d.label, notes, duration: d.length, controlChanges: [], drill: kind }
}
// (a jolt drill: the flick's passage, a phrase start and loud chords)
DRILLS.jolt = { label: 'Jolt: a phrase start and loud chords', length: 7, make: DRILLS.flick.make }
