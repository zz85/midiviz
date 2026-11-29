// The piano models' parameters as studio settings (ui/settings.js, ui/studio.js): a section
// for the physical piano (#056, physical-piano/model.js DEFAULTS) and one for the modal
// Steinway (#057, modal-piano/piano-core.js), each shown while that model is the sound, each
// slider sent live to the active backend's setParams. The values live in the address bar as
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
  settings.add(physical); settings.add(modal)

  const backendOf = () => engine._backend
  const send = (sec, key, value) => {
    const b = backendOf(); if (!b?.setParams) return
    if ((sec === physical) !== (b.constructor.name === 'PhysicalPianoBackend')) return
    const p = key.slice(sec.id.length + 1)
    b.setParams({ [p]: sec.items.find(it => it.key === key).type === 'select' ? value : +value })
  }
  for (const sec of [physical, modal]) for (const it of sec.items) settings.subscribe(it.key, v => send(sec, it.key, v))
  /** Send every parameter of the active model's section to its backend (after a change of the Sound menu). */
  const resend = () => {
    const b = backendOf(); if (!b?.setParams) return
    const sec = b.constructor.name === 'PhysicalPianoBackend' ? physical : b.constructor.name === 'ModalPianoBackend' ? modal : null
    if (!sec) return
    const params = {}
    for (const it of sec.items) { const v = settings.get(it.key); params[it.key.slice(sec.id.length + 1)] = it.type === 'select' ? v : +v }
    b.setParams(params)
  }
  return { resend, sections: [physical, modal] }
}
