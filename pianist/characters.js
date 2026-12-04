// A character: the pianist's traits, every slider of her expression in one
// schema (TRAITS), and the named sets of them (CHARACTERS): the concert
// styles and the parodies of #060 alike. A trait is a behaviour's rate or
// shape (pianist/behaviours.js) or one of the body's settings the rig keeps
// in its state (posture, rocking, sway, …). #058 draws its sliders from the
// schema; #032's Character menu and #060's types pick from CHARACTERS.
//
// A trait: { key, label, group, min, max, step, def, unit, tip, state (the
// rig.state field it is, for the body's), plan (true: the events are planned
// again when it changes), behaviour (whose it is) }.
const T = (key, label, group, min, max, step, def, more = {}) => ({ key, label, group, min, max, step, def, unit: '', plan: true, ...more })
const rate = (key, label, group, tip) => T(key, label, group, 0, 2, 0.05, 1, { behaviour: key, tip: tip + ' (0 never, 1 the full rate, 2 more often and larger)' })
const shape = (b, f, label, min, max, step, def, unit) => T(`${b}.${f}`, label, null, min, max, step, def, { behaviour: b, unit, shape: true })
const body = (key, label, min, max, step, def, state, tip) => T(key, label, 'Body', min, max, step, def, { state, plan: false, tip })

export const TRAITS = [
  // the whole character
  T('size', 'Gesture size', 'All', 0, 2, 0.05, 1, { tip: 'How often and how large all her gestures are' }),
  T('certain', 'Every chance', 'All', 0, 1, 1, 0, { tip: 'Take every gesture the music allows, with no chance in it: the drills and the parodies' }),
  body('expr', 'Body expression', 0, 2, 0.05, 1, 'expression', 'How much she moves with the music, all of it'),
  body('posture', 'Posture', -0.5, 1.6, 0.05, 0.5, 'posture', '-0.5 leaning back, 0 upright, 1 well forward over the keys, 1.6 hunched'),
  body('reach', 'Lean toward the hands', 0, 2, 0.05, 1, 'reach', 'How far she leans and turns toward the register her hands are in'),
  body('rock', 'Rocking', 0, 5, 0.05, 1, 'rock', 'Forward and back with the music'),
  body('sway', 'Sway', 0, 5, 0.05, 1, 'sway', 'Side to side with the music'),
  body('hips', 'Weight shift', 0, 2, 0.05, 1, 'hipShift', 'Onto one sit bone with the register and each phrase'),
  // the head
  T('nod', 'Accent nod', 'Head', 0, 3, 0.05, 1, { state: 'nod', plan: false, behaviour: 'accentNod', tip: 'The head dips into accents and drifts with the music' }),
  rate('intake', 'Intake', 'Head', 'The chin up before a phrase or a loud entry'),
  shape('intake', 'angle', 'Angle', 0, 20, 0.5, 7, '°'), shape('intake', 'lead', 'Lead', 0.15, 0.9, 0.01, 0.45, 's'),
  rate('throw', 'Throw back', 'Head', 'Head back, eyes closed, after a climax or the last chord'),
  shape('throw', 'angle', 'Angle', 0, 45, 0.5, 15, '°'), shape('throw', 'hold', 'Length', 0.4, 3, 0.05, 1, '×'),
  rate('beatNod', 'Beat nod', 'Head', 'A nod on the beat in driving passages'),
  shape('beatNod', 'angle', 'Angle', 0, 30, 0.1, 2.5, '°'), shape('beatNod', 'down', 'Down share', 0.2, 0.8, 0.01, 0.45, '×'), shape('beatNod', 'early', 'Lowest before', 0, 0.15, 0.005, 0.03, 's'), shape('beatNod', 'steady', 'Every beat', 0, 1, 1, 0, ''),
  rate('shake', 'Head shake', 'Head', 'Bursts of side-to-side swings on the beat in loud phrases'),
  shape('shake', 'angle', 'Angle', 0, 35, 0.5, 13, '°'), shape('shake', 'swings', 'Swings', 2, 8, 1, 4, ''), shape('shake', 'decay', 'Each smaller', 0.6, 1, 0.01, 0.88, '×'), shape('shake', 'steady', 'All through', 0, 1, 1, 0, ''),
  rate('tremble', 'Tremble', 'Head', 'A small roll of the head under a long melody note'),
  shape('tremble', 'angle', 'Angle', 0, 5, 0.1, 1.7, '°'), shape('tremble', 'hz', 'Rate', 1, 5, 0.1, 2.4, 'Hz'),
  rate('sink', 'Sink', 'Head', 'The head toward the keys through a quiet passage'),
  shape('sink', 'angle', 'Angle', 0, 30, 0.5, 6, '°'),
  rate('jolt', 'Jolt', 'Head', 'A shock on each phrase start, downbeat and loud chord'),
  shape('jolt', 'angle', 'Snap', 0, 25, 0.5, 10, '°'), shape('jolt', 'buzz', 'Buzz', 0, 5, 0.1, 1.5, '°'),
  // the eyes
  T('glances', 'Glances', 'Eyes', 0, 2, 0.05, 1, { state: 'glances', plan: false, behaviour: 'glance', tip: 'How often she looks up from the keys (on top of the page\'s Gaze mode)' }),
  T('blink', 'Phrase blinks', 'Eyes', 0, 2.5, 0.05, 1, { behaviour: 'blink', tip: 'How many phrase ends she blinks at' }),
  T('lookCam', 'Look at the camera', 'Eyes', 0, 1, 0.05, 0, { plan: false, behaviour: 'lookCam', tip: 'She looks round into the camera and holds it' }),
  // the hands
  rate('float', 'Float', 'Hands', 'The hand floats up after a soft or held chord'),
  shape('float', 'height', 'Height', 0, 30, 0.5, 12, 'cm'), shape('float', 'palm', 'Palm turn', 0, 90, 1, 35, '°'), shape('float', 'wrist', 'Wrist lead', 0, 45, 1, 26, '°'), shape('float', 'open', 'Fingers open', 0, 1, 0.05, 1, ''), shape('float', 'hold', 'Length', 0.4, 2, 0.05, 1, '×'),
  rate('flick', 'Flick', 'Hands', 'A quick rebound after a loud short chord'),
  shape('flick', 'height', 'Height', 0, 20, 0.5, 8, 'cm'), shape('flick', 'palm', 'Palm turn', 0, 40, 1, 9, '°'), shape('flick', 'rise', 'Rise time', 0.05, 0.4, 0.01, 0.16, 's'),
  // a held pose, and the parodies' own movements
  T('hold.pitch', 'Head up / down', 'Pose', -40, 40, 0.5, 0, { plan: false, behaviour: 'hold', unit: '°' }),
  T('hold.roll', 'Head tilt', 'Pose', -20, 20, 0.5, 0, { plan: false, behaviour: 'hold', unit: '°' }),
  T('hold.lean', 'Torso forward', 'Pose', -20, 30, 0.5, 0, { plan: false, behaviour: 'hold', unit: '°' }),
  T('hold.lid', 'Eyes closed', 'Pose', 0, 1, 0.05, 0, { plan: false, behaviour: 'hold' }),
  T('hold.jaw', 'Mouth open', 'Pose', 0, 1, 0.05, 0, { plan: false, behaviour: 'hold' }),
  T('hold.drift', 'Drift', 'Pose', 0, 10, 0.5, 0, { plan: false, behaviour: 'hold', unit: '°', tip: 'A slow wander of the head, and the mouth working' }),
  T('writhe', 'Writhe', 'Pose', 0, 30, 0.5, 0, { plan: false, behaviour: 'writhe', unit: '°' }),
  T('nodOff', 'Nodding off', 'Pose', 0, 40, 0.5, 0, { plan: false, behaviour: 'nodOff', unit: '°' }),
  T('nodOff.period', 'Nodding off every', 'Pose', 1, 6, 0.1, 2.6, { plan: false, behaviour: 'nodOff', unit: 's' }),
  T('beatRoll', 'Beat swing', 'Pose', 0, 15, 0.5, 0, { plan: false, behaviour: 'beatRoll', unit: '°' }),
  T('sniff', 'Sniff', 'Pose', 0, 6, 0.1, 0, { plan: false, behaviour: 'sniff', unit: '°' }),
]
export const TRAIT = Object.fromEntries(TRAITS.map(t => [t.key, t]))
export const DEFAULTS = Object.fromEntries(TRAITS.map(t => [t.key, t.def]))
// the traits that are the rig's own state fields
export const STATE_TRAITS = TRAITS.filter(t => t.state)

const EVENTS = ['intake', 'throw', 'beatNod', 'shake', 'tremble', 'sink', 'jolt', 'float', 'flick']
const none = Object.fromEntries(EVENTS.map(k => [k, 0]))
// a parody: no concert gestures, every chance taken, no glances and few phrase blinks
const parody = (label, v) => ({ label, group: 'Parody', traits: { ...none, certain: 1, glances: 0, blink: 0.4, ...v } })

export const CHARACTERS = {
  still: { label: 'Still (Zimerman, Pollini)', group: 'Concert', traits: { ...none } },
  natural: { label: 'Natural', group: 'Concert', traits: { float: 0.5, flick: 0.4, intake: 0.5, throw: 0.45, beatNod: 0.35, shake: 0, tremble: 0.3, sink: 0.4, jolt: 0 } },
  lyrical: { label: 'Lyrical (Uchida)', group: 'Concert', traits: { float: 0.85, flick: 0.15, intake: 0.55, throw: 0.35, beatNod: 0.15, shake: 0, tremble: 0.9, sink: 1, jolt: 0 } },
  romantic: { label: 'Romantic (Lang Lang, Grimaud)', group: 'Concert', traits: { float: 1, flick: 0.6, intake: 1, throw: 1, beatNod: 0.4, shake: 0.3, tremble: 0.6, sink: 0.5, jolt: 0 } },
  rhythmic: { label: 'Rhythmic (Argerich, Gould)', group: 'Concert', traits: { float: 0.25, flick: 1, intake: 0.6, throw: 0.4, beatNod: 1, shake: 0.5, tremble: 0.1, sink: 0.2, jolt: 0 } },
  ott: { label: 'Head shakes (Alice Sara Ott)', group: 'Concert', traits: { float: 0.6, flick: 0.8, intake: 0.8, throw: 0.8, beatNod: 0.6, shake: 1, tremble: 0.3, sink: 0.3, jolt: 0 } },
  // after the "Types of pianists" videos (#060). Yes and No are measured from one
  // (research/02_gestures.md): a nod a beat, 24° peak to peak, lowest 30 ms before the
  // onset; a shake once a beat, 26° peak to peak
  suffering: parody('Suffering', { posture: -0.3, rock: 0.6, sway: 0.8, nod: 0.3, expr: 0.8, 'hold.pitch': 29, 'hold.lean': -9, 'hold.lid': 0.95, 'hold.jaw': 0.45, 'hold.drift': 4 }),
  electrocuted: parody('Electrocuted', { posture: -0.35, rock: 0, sway: 0, nod: 0, expr: 0.2, jolt: 1, 'hold.pitch': 3.5, 'hold.lean': -3.5 }),
  mummified: parody('Mummified', { posture: -0.2, rock: 0, sway: 0, nod: 0, expr: 0, 'hold.pitch': 17, 'hold.lean': -3, 'hold.lid': 0.62 }),
  hunched: parody('Hunched', { posture: 1.6, rock: 1.4, sway: 0.6, nod: 0.6, 'hold.pitch': -12.5, 'hold.lean': 8, 'hold.lid': 0.2 }),
  possessed: parody('Possessed', { posture: 0.7, rock: 4, sway: 5, nod: 2, expr: 2, writhe: 16, 'hold.lid': 0.4, 'hold.jaw': 0.12 }),
  sleepy: parody('Sleepy', { posture: 0.6, rock: 0.3, sway: 0.3, nod: 0, expr: 0.4, nodOff: 24, 'hold.pitch': -4.5 }),
  blind: parody('Blind-as-a-bat', { posture: 1.6, rock: 0.5, sway: 0.4, nod: 0.4, expr: 0.6, 'hold.pitch': -20.5, 'hold.lean': 20.5, 'hold.lid': 0.5 }),
  yes: parody('Yes', { posture: 0.5, rock: 0.6, sway: 0.4, nod: 0, expr: 0.8, beatNod: 1, 'beatNod.steady': 1, 'beatNod.angle': 21, 'hold.pitch': 12 }),
  no: parody('No', { posture: 0.5, rock: 0.4, sway: 0.2, nod: 0, expr: 0.8, shake: 1, 'shake.steady': 1, 'shake.angle': 13, 'hold.pitch': 1.7 }),
  jazzy: parody('Jazzifying', { posture: 0.2, rock: 1.2, sway: 1.6, nod: 1, expr: 1.2, lookCam: 1, beatRoll: 7, 'hold.lid': 0.35, 'hold.jaw': 0.06, 'hold.lean': -2.3 }),
  sniffing: parody('Sniffing', { posture: 1.6, rock: 0.4, sway: 0.8, nod: 0.3, expr: 0.6, sniff: 2.3, 'hold.pitch': -27.5, 'hold.lean': 24, 'hold.lid': 0.3 }),
  staring: parody('The stare', { posture: 0.4, rock: 0.2, sway: 0.1, nod: 0, expr: 0.3, lookCam: 1, 'hold.pitch': -7, 'hold.roll': 3.5 }),
}
// (unset traits take Natural's: a character given as traits alone is Natural with them)
Object.assign(DEFAULTS, CHARACTERS.natural.traits)
for (const t of TRAITS) t.def = DEFAULTS[t.key]
// ── Saved characters: ones tuned in #058, kept in this browser (localStorage), shared by every page ──
// Each is { label, group: 'Saved', traits } under the key 'my:<name>', in CHARACTERS like the others,
// so a page's menu, makeCharacter('my:…') and a ?char=my:… link take it.
const STORE = 'midiviz.characters'
// (no localStorage, as under a test runner or a blocked page: kept in memory for the page's life)
const memory = { data: {}, getItem(k) { return this.data[k] ?? null }, setItem(k, v) { this.data[k] = String(v) } }
const store = () => { try { return globalThis.localStorage || memory } catch { return memory } }
export const savedKey = name => 'my:' + String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
function readSaved() { try { return JSON.parse(store()?.getItem(STORE) || '{}') } catch { return {} } }
function writeSaved(all) { store()?.setItem(STORE, JSON.stringify(all)) }
function register(all) {
  for (const k of Object.keys(CHARACTERS)) if (CHARACTERS[k].group === 'Saved') delete CHARACTERS[k]
  for (const [k, v] of Object.entries(all)) CHARACTERS[k] = { label: v.label, group: 'Saved', traits: v.traits }
}
register(readSaved())
/** Save traits (the ones that differ from Natural are kept) as a character named label: returns its key. */
export function saveCharacter(label, traits) {
  const key = savedKey(label)
  if (key === 'my:') throw new Error('a character needs a name')
  const all = readSaved()
  all[key] = { label: String(label).trim(), traits: { ...CHARACTERS.natural.traits, ...characterDiff(makeCharacter(traits)) }, saved: new Date().toISOString() }
  writeSaved(all); register(all)
  return key
}
export function deleteCharacter(key) { const all = readSaved(); delete all[key]; writeSaved(all); register(all) }
/** The saved characters as JSON (to keep, or to move to another browser), and back. */
export const exportCharacters = () => JSON.stringify(readSaved(), null, 2)
export function importCharacters(json) {
  const inc = typeof json === 'string' ? JSON.parse(json) : json, all = readSaved()
  for (const [k, v] of Object.entries(inc)) if (k.startsWith('my:') && v?.traits) all[k] = { label: v.label || k.slice(3), traits: v.traits, saved: v.saved }
  writeSaved(all); register(all)
  return Object.keys(inc).length
}
/** Fill a <select> with the characters, grouped (Concert, Parodies, Saved). */
export function fillCharacterMenu(sel, { custom = false } = {}) {
  const keep = sel.value
  sel.innerHTML = ''
  const og = {}
  const names = { Concert: 'Concert', Parody: 'Parodies (#060)', Saved: 'Saved (this browser)' }
  for (const [k, c] of Object.entries(CHARACTERS)) { const g = og[c.group] ||= Object.assign(sel.ownerDocument.createElement('optgroup'), { label: names[c.group] || c.group }); g.append(new Option(c.label, k)) }
  for (const g of ['Concert', 'Parody', 'Saved']) if (og[g]) sel.append(og[g])
  if (custom) sel.append(new Option('Custom (the sliders below)', 'custom'))
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep
}
export const PARODY_ORDER = Object.keys(CHARACTERS).filter(k => CHARACTERS[k].group === 'Parody')

/** A character's traits whole: a name, traits, or { base: a name, ...traits }; each trait clamped to its range. */
export function makeCharacter(c = 'natural', over = null) {
  const named = typeof c === 'string' ? CHARACTERS[c] || CHARACTERS.natural : null
  const base = named ? named.traits : c?.base ? CHARACTERS[c.base]?.traits || {} : {}
  const out = { ...DEFAULTS, ...base, ...(named ? {} : c || {}), ...(over || {}) }
  for (const t of TRAITS) out[t.key] = Math.min(t.max, Math.max(t.min, +out[t.key]))
  delete out.base
  Object.defineProperty(out, '__full', { value: true })
  Object.defineProperty(out, 'name', { value: typeof c === 'string' ? c : c?.base || 'custom', writable: true })
  return out
}
/** The traits of c that differ from a character's (natural's), for a link or a copy. */
export function characterDiff(c, from = 'natural') {
  const b = makeCharacter(from), d = {}
  for (const t of TRAITS) if (Math.abs(c[t.key] - b[t.key]) > 1e-9) d[t.key] = c[t.key]
  return d
}
