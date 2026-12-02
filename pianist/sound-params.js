// The piano models' parameters as studio settings (ui/settings.js, ui/studio.js): a section
// for the physical piano (#056, physical-piano/model.js DEFAULTS), one for the modal
// Steinway (#057, modal-piano/piano-core.js) and two for Dussek (#059, dussek/: its live
// parameters, and its tuning and microphones, which build a new engine), each shown while that
// model is the sound, each slider sent live to the active backend. The values live in the address bar as
// the other settings do (short keys with a pp- / mp- prefix), so a tuned voicing shares.
//
//   addSoundParams(settings, { engine, sound: () => $('sf').value })
//
// `engine` is the SoundFontEngine whose backend changes with the Sound menu; a change of
// the menu re-sends every parameter of the section to the new backend.
import { DEFAULTS as PHYSICAL } from '../physical-piano/model.js'

const PHYSICAL_ITEMS = [
  // key, url, label, min, max, step, title
  ['hammerHardness', 'pphard', 'Hammer hardness', 0.3, 3, 0.01, 'Multiplies the felt stiffness of every key (1 = calibrated to the Steinway B samples): harder is brighter'],
  ['softness', 'ppsoft', 'Felt softening at pp', 0, 1.5, 0.01, 'How much the felt softens for a light blow: the stiffness is scaled by (velocity/127)^softness'],
  ['brightness', 'ppbright', 'Soundboard brightness', 0, 2.5, 0.01, 'A shelf over 2 kHz on the soundboard, +-6 dB at the ends'],
  ['trebleLevel', 'pptreble', 'Treble level', 0, 1, 0.01, 'Undoes this much of the reference\'s fall in level above C5 (0 = the Steinway B\'s own, which is level)'],
  ['resonance', 'ppres', 'Sympathetic resonance', 0, 2, 0.01, 'How much every undamped string hears the bridge (0 = none; 1 = the other strings answer a struck C4 19 dB down)'],
  ['decay', 'ppdecay', 'String decay', 0.3, 2.5, 0.01, 'Multiplies every string\'s decay time'],
  ['unisonSpread', 'ppunison', 'Unison detuning', 0, 3, 0.01, 'Detuning of the unison strings (1 = about a cent)'],
  ['wander', 'ppwander', 'Line broadening', 0, 6, 0.01, 'Slow random wander of each string\'s pitch and level, which widens the partials into a floor between them (0 rings like struck metal)'],
  ['stretch', 'ppstretch', 'Stretch tuning', 0, 2, 0.01, 'Railsback stretch (1 = -22 cents at A0, +40 at C8)'],
  ['dynamics', 'ppdyn', 'Dynamic range', 0, 1.2, 0.01, 'Extra level range with velocity, beyond the hammer\'s own (0.8 = 36 dB from pp to ff)'],
  ['noise', 'ppnoise', 'Knock and damper noise', 0, 2, 0.01, 'The hammer\'s knock and the damper\'s hiss at release'],
  ['outGain', 'ppgain', 'Level', 0.1, 2, 0.01, 'The model\'s master level, before the hall'],
]
const PHYSICAL_SELECTS = [
  ['soundboard', 'ppboard', 'Soundboard', [['measured', 'Measured (Steinway B)'], ['modal', 'Modal (synthetic)']], 'The board fitted to the Steinway B samples, or the synthetic board of 100 resonances'],
]
const MODAL_ITEMS = [
  ['brightness', 'mpbright', 'Brightness', -3, 3, 0.05, 'A spectral tilt, dB an octave, over the fitted partials', 0],
  ['attackNoise', 'mpthump', 'Attack noise', 0, 2, 0.01, 'The fitted 5-band hammer thump', 1],
  ['unison', 'mpunison', 'Unison beating', 0, 2, 0.01, 'The fitted beating of the unison strings', 1],
  ['volume', 'mpvol', 'Level', 0.05, 1, 0.01, 'The model\'s master level, before the hall', 0.5],
]

// Dussek (#059): its live parameters (midi2wav's --param keys, 1 = as fitted), sent with setParams
const DUSSEK_ITEMS = [
  // key, url, label, min, max, step, default, title
  ['volume', 'dkvol', 'Level', 0, 3, 0.01, 1, 'The engine\'s level, before the hall (Dussek does not even out its instruments\' levels)'],
  ['room', 'dkroom', 'Its own room', 0, 3, 0.01, 0.5, 'The room of the recordings each instrument was fitted from, re its own radiation (1 as recorded); the hall comes after it'],
  ['hardness', 'dkhard', 'Hammer hardness', 0.25, 4, 0.01, 1, 'The felt\'s stiffness, x the fitted, from the next strike: harder is brighter'],
  ['sympathetic', 'dksym', 'Sympathetic resonance', 0, 3, 0.01, 1, 'How strongly the undamped strings ring along, x the fitted'],
  ['dynamics', 'dkdyn', 'Dynamic range', 10, 70, 0.5, 45, 'The level range over the velocity, dB from 1 to 127, from the next strike'],
  ['variation', 'dkvar', 'Strike variation', 0, 2, 0.01, 0, 'Each strike slightly different (1 as measured on Grand D\'s takes)'],
  ['knock', 'dkknock', 'Action knock', 0, 3, 0.01, 1, 'The key and hammer\'s knock at each strike'],
  ['release', 'dkrel', 'Release noise', 0, 3, 0.01, 1, 'The damper\'s thump as a key comes up'],
  ['pedal', 'dkpednoise', 'Pedal noise', 0, 3, 0.01, 1, 'The sustain pedal\'s thumps going down and up'],
  ['pedal_ring', 'dkpedring', 'Pedal ring', 0, 3, 0.01, 1, 'The strings\' ring as the pedal lifts their dampers'],
  ['damper_fall', 'dkfall', 'Damper fall time', 0, 3, 0.01, 1, 'The time a damper takes to land, x the normal (0 instant)'],
  ['hammer', 'dkwhammer', 'Worn: hammer felt', 0, 1, 0.01, 0, 'The felt compressed and hard'],
  ['voicing', 'dkwvoice', 'Worn: hammers uneven', 0, 1, 0.01, 0, 'The hammers worn unevenly, key to key'],
  ['damper', 'dkwdamper', 'Worn: dampers', 0, 1, 0.01, 0, 'The damper felt worn: notes stop slower'],
  ['action', 'dkwaction', 'Worn: noisy action', 0, 1, 0.01, 0, 'The action\'s noises louder'],
  ['phantom', 'dkphantom', 'Phantom partials', 0, 1, 0.01, 0, 'The tension modulation of old, stiff strings, in the bass'],
  ['grooves', 'dkgrooves', 'Hammer grooves', 0, 1, 0.01, 0, 'Grooved hammers: a rough attack'],
  ['buzz', 'dkbuzz', 'Damper buzz', 0, 1, 0.01, 0, 'A damper chattering as it lands'],
  ['rattle', 'dkrattle', 'Rattle', 0, 1, 0.01, 0, 'A loose part on the soundboard buzzing on loud passages'],
]
const HARPSICHORDS = ['flemish', 'harpsichord', 'harpsichord_e', 'harpsichord_f', 'french', 'italian']
const isDussek = v => String(v).startsWith('dussek:')
const dussekId = v => String(v).slice(7)
// its tuning and microphones (midi2wav's --tuning keys): compiled into the engine, so a change
// builds a new one in a worker, which takes over
const DUSSEK_TUNING = [
  // key, url, label, min, max, step, default, title
  ['spacing', 'dkspace', 'Microphone spacing', 0.1, 3, 0.01, 0.5, 'The pair\'s spacing (m), at every position but the recording\'s'],
  ['distance', 'dkdist', 'Microphone distance', 0, 10, 0.05, 0, 'From the soundboard\'s centre, or above it for the close positions (m; 0 the position\'s own)'],
  ['lid', 'dklid', 'Lid', 0, 2, 0.05, 1, '0 closed, 1 open on its full stick, 2 taken off'],
  ['pillow', 'dkpillow', 'Pillow', 0, 1, 0.01, 0, 'A pillow against the soundboard: muffled, short'],
  ['a4', 'dka4', 'A4 (Hz)', 415, 466, 0.5, 440, 'The concert pitch'],
  ['stretch', 'dkstretch', 'Stretch tuning', -1, 3, 0.05, 0, 'A tuner\'s stretch: 1 adds one, -1 takes the recording\'s own off, 0 as recorded'],
  ['width', 'dkwidth', 'Unison detuning', 0, 5, 0.05, 1, 'The unisons\' detuning, x as fitted (0 perfectly in tune)'],
  ['sustain', 'dksustain', 'String ring', 0.25, 8, 0.05, 1, 'How long the strings ring, x as fitted'],
  ['bass', 'dkbass', 'Soundboard bass (dB)', -12, 24, 0.5, 0, 'The board\'s bass on a hammer piano'],
  ['unisons', 'dkwunison', 'Worn: unisons apart', 0, 1, 0.01, 0, 'The unison strings drifted apart'],
  ['tuning', 'dkwtune', 'Worn: out of tune', 0, 1, 0.01, 0, 'The notes drifted from their pitch'],
  ['strings', 'dkwstrings', 'Worn: old strings', 0, 1, 0.01, 0, 'Old strings: duller, shorter'],
  ['board', 'dkwboard', 'Worn: soundboard', 0, 1, 0.01, 0, 'The soundboard and bridge aged'],
  ['falsebeats', 'dkwfalse', 'Worn: false beats', 0, 1, 0.01, 0, 'Single strings that beat with themselves'],
]
const MICS = [['0', 'Where it was recorded'], ['1', 'At the player'], ['2', 'In the audience'], ['3', 'Close: over the hammers'], ['4', 'Close: the tail, under the lid']]
const TEMPERAMENTS = ['Equal', 'Meantone 1/4 comma', 'Meantone 1/6 comma', 'Werckmeister III', 'Kirnberger III', 'Vallotti', 'Young II', 'Lehman (Bach)', 'As recorded'].map((n, i) => [String(i), n])
const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((n, i) => [String(i), n])

export function addSoundParams(settings, { engine, sound }) {
  const slider = ([key, url, label, min, max, step, title, dflt], prefix) => ({ key: prefix + key, el: null, type: 'range', min, max, step, default: dflt ?? PHYSICAL[key], url, label, title, tail: true })
  const physical = {
    id: 'physical', label: 'Physical piano (#056)', when: st => (st.sf ?? sound()) === 'physical-piano',
    items: [
      ...PHYSICAL_SELECTS.map(([key, url, label, options, title]) => ({ key: 'physical.' + key, el: null, type: 'select', options, default: PHYSICAL[key], url, label, title, tail: true })),
      ...PHYSICAL_ITEMS.map(it => slider(it, 'physical.')),
    ],
  }
  const modal = { id: 'modal', label: 'Modal Steinway (#057)', when: st => (st.sf ?? sound()) === 'modal-piano', items: MODAL_ITEMS.map(it => slider(it, 'modal.')) }
  const sf = st => st.sf ?? sound()
  const dkSlider = ([key, url, label, min, max, step, dflt, title], prefix) => ({ key: prefix + key, el: null, type: 'range', min, max, step, default: dflt, url, label, title, tail: true })
  const dkBool = (key, url, label, title, when) => ({ key: 'dussek.' + key, el: null, type: 'bool', default: false, url, label, title, tail: true, when })
  const harpsichord = st => isDussek(sf(st)) && HARPSICHORDS.includes(dussekId(sf(st)))
  const dussek = {
    id: 'dussek', label: 'Dussek (#059)', when: st => isDussek(sf(st)),
    items: [
      ...DUSSEK_ITEMS.map(it => dkSlider(it, 'dussek.')),
      dkBool('reg2', 'dkreg2', 'Second register', 'The harpsichord\'s second row of jacks with the first: the 4\u2032 on Harpsichord B, the 8\u2032 II on E', harpsichord),
      dkBool('reg3', 'dkreg3', 'Third register', 'Harpsichord B\'s 8\u2032 II', st => harpsichord(st) && dussekId(sf(st)) === 'flemish'),
      dkBool('buff', 'dkbuff', 'Buff stop', 'Pads on the strings: short and dark', harpsichord),
      dkBool('lute', 'dklute', 'Lute stop', 'Plucked near the nut: nasal (Harpsichord B)', st => harpsichord(st) && dussekId(sf(st)) === 'flemish'),
      { ...dkSlider(['bebung', 'dkbebung', 'Bebung (cents)', 0, 60, 1, 30, 'The clavichord\'s vibrato at full pressure (mod wheel, aftertouch)'], 'dussek.'), when: st => sf(st) === 'dussek:clavichord' },
    ],
  }
  const dussekTune = {
    id: 'dussekMics', label: 'Dussek: microphones and tuning', when: st => isDussek(sf(st)),
    items: [
      { key: 'dussekT.mic', el: null, type: 'select', options: MICS, default: '0', url: 'dkmic', label: 'Microphones', title: 'Where the pair stands: as recorded, at the player\'s ears, in the audience before the open lid, close over the hammers, or under the lid at the tail', tail: true },
      { key: 'dussekT.direct', el: null, type: 'bool', default: false, url: 'dkdirect', label: 'Level by the direct sound', title: 'Over the distance, keep the direct sound\'s level (else the total, direct and room)', tail: true },
      ...DUSSEK_TUNING.map(it => dkSlider(it, 'dussekT.')),
      { key: 'dussekT.temperament', el: null, type: 'select', options: TEMPERAMENTS, default: '0', url: 'dktemp', label: 'Temperament', tail: true },
      { key: 'dussekT.key', el: null, type: 'select', options: KEYS, default: '0', url: 'dkkey', label: 'Its key', tail: true },
    ],
  }
  settings.add(physical); settings.add(modal); settings.add(dussek); settings.add(dussekTune)

  const backendOf = () => engine._backend
  const send = (sec, key, value) => {
    const b = backendOf(); if (!b?.setParams) return
    if ((sec === physical) !== (b.constructor.name === 'PhysicalPianoBackend')) return
    const p = key.slice(sec.id.length + 1)
    b.setParams({ [p]: sec.items.find(it => it.key === key).type === 'select' ? value : +value })
  }
  for (const sec of [physical, modal]) for (const it of sec.items) settings.subscribe(it.key, v => send(sec, it.key, v))

  // Dussek: the live parameters as one --param set, the stops from the register switches
  const isDk = () => backendOf()?.constructor.name === 'DussekBackend'
  const dussekParams = () => {
    const p = {}
    for (const [k] of DUSSEK_ITEMS) p[k] = +settings.get('dussek.' + k)
    p.stops = 1 | (settings.get('dussek.reg2') ? 2 : 0) | (settings.get('dussek.reg3') ? 4 : 0)
    p.buff = settings.get('dussek.buff') ? 1 : 0
    p.lute = settings.get('dussek.lute') ? 1 : 0
    p.bebung = +settings.get('dussek.bebung')
    return p
  }
  const dussekTuning = () => [
    `mic=${settings.get('dussekT.mic')}`, `direct=${settings.get('dussekT.direct') ? 1 : 0}`,
    `temperament=${settings.get('dussekT.temperament')}`, `key=${settings.get('dussekT.key')}`,
    ...DUSSEK_TUNING.map(([k]) => `${k}=${+settings.get('dussekT.' + k)}`),
  ].join(',')
  for (const it of dussek.items) settings.subscribe(it.key, () => { if (isDk()) backendOf().setParams(dussekParams()) })
  let retune = null
  for (const it of dussekTune.items) settings.subscribe(it.key, () => {
    if (!isDk()) return
    clearTimeout(retune)
    // (a slider dragged builds one engine, once it rests)
    retune = setTimeout(() => { if (isDk()) backendOf().setTuning(dussekTuning()).catch(e => console.warn('Dussek tuning', e)) }, 400)
  })
  /** Send every parameter of the active model's section to its backend (after a change of the Sound menu). */
  const resend = () => {
    const b = backendOf(); if (!b?.setParams) return
    // (Dussek: before its first instrument loads, setTuning only keeps the text, so the build takes it)
    if (b.constructor.name === 'DussekBackend') { b.setParams(dussekParams()); b.setTuning(dussekTuning()); return }
    const sec = b.constructor.name === 'PhysicalPianoBackend' ? physical : b.constructor.name === 'ModalPianoBackend' ? modal : null
    if (!sec) return
    const params = {}
    for (const it of sec.items) { const v = settings.get(it.key); params[it.key.slice(sec.id.length + 1)] = it.type === 'select' ? v : +v }
    b.setParams(params)
  }
  return { resend, sections: [physical, modal, dussek, dussekTune] }
}
