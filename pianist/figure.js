// The character's MakeHuman controls, for any page: her figure and face
// (character.js setBody, MakeHuman's modifier targets, -1..1 from its average),
// the face's ethnic mix (setFace), the skin texture (setSkin) and its shading
// (pianist/skin.js), as settings sections of ui/settings.js, so the studio
// panel (ui/studio.js) draws them and links keep them. #047 Wardrobe draws the
// same lists in its own panel, with the same query keys, so a look made there
// opens the same on #032 and #045.
//
//   import { figureFromUrl, addFigureSettings } from './pianist/figure.js'
//   figureFromUrl(ch, params)            // before she is dressed, so nothing is built twice
//   ...
//   addFigureSettings(settings, ch, {    // after the page's schema, before settings.read and mountStudio
//     rig, smoother,
//     rebuild: ({ figure, face, skin }) => ...,   // what the page makes again: the dress for
//   })                                            // the figure, strand hair for both, the look for the skin
//
// A slider changes her at once; `rebuild` runs once the slider has rested
// (REST_MS), since a garment is cut from, or sunk into, the body as it was.
// A setting the page has already (its own skin menu, its own face sliders) is
// left to the page: only its missing skins are added to its menu.

import { setSkinShading } from './skin.js'

// [character.js's key, the setting's key, the link's key, the label, what - and + do]
export const BODY_SLIDERS = [
  ['cup', 'bust', 'bust', 'Bust', 'smaller / larger'], ['firmness', 'firmness', 'firm', 'Firmness', 'softer / firmer'],
  ['breastTrans', 'breastTrans', 'btrans', 'Bust height', 'lower / higher'], ['breastDist', 'breastDist', 'bdist', 'Bust spacing', 'closer / wider'],
  ['breastPoint', 'breastPoint', 'bpoint', 'Bust point', 'rounder / more pointed'], ['breastVolumeVert', 'breastVolumeVert', 'bvol', 'Bust fullness', 'fuller below / fuller above'],
  ['nipplePoint', 'nipplePoint', 'npoint', 'Nipples, point', 'flatter / more prominent'], ['nippleSize', 'nippleSize', 'nsize', 'Nipples, size', 'smaller / larger'],
  ['pectoral', 'pectoral', 'pect', 'Pectorals', 'less / more'], ['dorsi', 'dorsi', 'dorsi', 'Back (lats)', 'less / more'],
  ['stomachTone', 'stomachTone', 'stone', 'Stomach tone', 'softer / flatter'], ['stomachPregnant', 'stomachPregnant', 'preg', 'Pregnant', 'flatter / fuller'],
  ['navelDepth', 'navelDepth', 'ndepth', 'Navel depth', 'deeper / shallower'], ['navelHeight', 'navelHeight', 'nheight', 'Navel height', 'lower / higher'],
  ['buttocks', 'buttocks', 'butt', 'Buttocks', 'smaller / larger'],
  ['shoulderMuscle', 'shoulderMuscle', 'shmus', 'Shoulders (deltoids)', 'less / more muscle'],
  ['upperarmMuscle', 'upperarmMuscle', 'uamus', 'Upper arms, muscle', 'less / more (biceps, triceps)'], ['upperarmFat', 'upperarmFat', 'uafat', 'Upper arms, fat', 'leaner / fuller'],
  ['lowerarmMuscle', 'lowerarmMuscle', 'lamus', 'Forearms, muscle', 'less / more'], ['lowerarmFat', 'lowerarmFat', 'lafat', 'Forearms, fat', 'leaner / fuller'],
  ['upperlegMuscle', 'upperlegMuscle', 'ulmus', 'Thighs, muscle', 'less / more (quads, hamstrings)'], ['upperlegFat', 'upperlegFat', 'ulfat', 'Thighs, fat', 'leaner / fuller'],
  ['lowerlegMuscle', 'lowerlegMuscle', 'llmus', 'Calves, muscle', 'less / more'], ['lowerlegFat', 'lowerlegFat', 'llfat', 'Calves, fat', 'leaner / fuller'],
]
// the face's (the head only: no garment but the hair needs making again)
export const FACE_SLIDERS = [
  ['noseWidth', 'noseWidth', 'nwidth', 'Nose width', 'narrower / wider'], ['noseLength', 'noseLength', 'nlen', 'Nose length', 'shorter / longer'],
  ['noseHump', 'noseHump', 'nhump', 'Nose bridge', 'straighter / more humped'], ['noseTip', 'noseTip', 'ntip', 'Nose tip', 'lower / upturned'],
  ['nostrils', 'nostrils', 'nflare', 'Nostrils', 'narrower / flared'],
  ['eyeSize', 'eyeSize', 'esize', 'Eye size', 'smaller / larger'], ['eyeTilt', 'eyeTilt', 'etilt', 'Eye tilt', 'outer corners down / up'],
  ['epicanthus', 'epicanthus', 'efold', 'Eyelid fold', 'less / more (epicanthic)'],
  ['browHeight', 'browHeight', 'bheight', 'Brow height', 'lower / higher'], ['browAngle', 'browAngle', 'bangle', 'Brow angle', 'down / up at the ends'],
  ['cheekbones', 'cheekbones', 'cbones', 'Cheekbones', 'flatter / higher'], ['cheeks', 'cheeks', 'cheeks', 'Cheeks', 'hollower / fuller'],
  ['mouthWidth', 'mouthWidth', 'mwidth', 'Mouth width', 'narrower / wider'], ['upperLip', 'upperLip', 'ulip', 'Upper lip', 'thinner / fuller'],
  ['lowerLip', 'lowerLip', 'llip', 'Lower lip', 'thinner / fuller'], ['mouthCorners', 'mouthCorners', 'mcorner', 'Mouth corners', 'down / up'],
  ['chinWidth', 'chinWidth', 'cwidth', 'Chin width', 'narrower / wider'], ['chinProminent', 'chinProminent', 'cprom', 'Chin', 'receding / prominent'],
  ['chinHeight', 'chinHeight', 'cheight', 'Chin height', 'shorter / longer'],
]
// the face's ethnic mix (character.js setFace): [its key, the setting's, the link's, the label]
export const FACE_MIX = [['asian', 'faceAsian', 'fasian', 'East Asian face'], ['african', 'faceAfrican', 'fafrican', 'African face']]
// the skin textures (character.js setSkin); the last three are the MakeHuman community's (CC0, skins01)
export const SKINS = [['caucasian', 'European'], ['asian', 'East Asian'], ['african', 'African'], ['freckled', 'Freckled'], ['ginger', 'Ginger'], ['zoey', 'Zoey']]
// the skin's shading (pianist/skin.js); Subsurface needs the page to run pianist/skin-sss.js
export const SKIN_SHADE_OPTIONS = [['plain', 'Plain'], ['wrap', 'Soft'], ['curve', 'Curvature'], ['sss', 'Subsurface']]
const REST_MS = 400
const FACE_DETAIL = new Set(FACE_SLIDERS.map(([k]) => k))

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const num = (params, q) => (params.has(q) && Number.isFinite(+params.get(q)) ? +params.get(q) : null)

/** The figure and face from a link (the same query keys as #047), on the character before she is dressed. */
export function figureFromUrl(ch, params = new URLSearchParams(globalThis.location?.search)) {
  if (!ch.setBody) return
  const body = {}
  for (const [k, , q] of [...BODY_SLIDERS, ...FACE_SLIDERS]) { const v = num(params, q); if (v !== null && ch.bodyMorphs.includes(k)) body[k] = clamp(v, -1, 1) }
  if (Object.keys(body).length) ch.setBody(body)
  const face = {}
  for (const [k, , q] of FACE_MIX) { const v = num(params, q); if (v !== null && ch.faceMorphs.includes(k)) face[k] = clamp(v, 0, 1) }
  if (Object.keys(face).length) ch.setFace(face)
}

/** The figure, face and skin sections (ui/settings.js), each item with no control of its own:
 * the studio panel draws them. `has(key)` leaves out a setting the page has already. */
export function figureSections(ch, { has = () => false, sss = false } = {}) {
  const slider = ([k, key, url, label, what]) => ({ key, el: null, type: 'range', min: -1, max: 1, step: 0.01, default: 0, url, label, title: `${label}: ${what} (MakeHuman's ${k} target)`, tail: true })
  const live = l => l.filter(([k, key]) => ch.bodyMorphs?.includes(k) && !has(key))
  const sections = [
    { id: 'figure', label: 'Figure', items: live(BODY_SLIDERS).map(slider) },
    { id: 'face', label: 'Face', items: [
      ...FACE_MIX.filter(([k, key]) => ch.faceMorphs?.includes(k) && !has(key)).map(([k, key, url, label]) =>
        ({ key, el: null, type: 'range', min: 0, max: 1, step: 0.01, default: 0, url, label, title: `MakeHuman's ${k} face, the rest European (the head only)`, tail: true })),
      ...live(FACE_SLIDERS).map(slider)] },
    { id: 'skin', label: 'Skin', items: [
      !has('skinTex') && ch.setSkin && { key: 'skinTex', el: null, type: 'select', options: SKINS, default: 'caucasian', url: 'skintex', label: 'Skin', tail: true },
      !has('skinShade') && { key: 'skinShade', el: null, type: 'select', options: SKIN_SHADE_OPTIONS.filter(([v]) => sss || v !== 'sss'), default: ch.materials.skin.userData.skinShade || 'curve', url: 'skinshade', label: 'Shading', title: 'How light falls on her skin (pianist/skin.js)', tail: true },
    ].filter(Boolean) },
  ]
  return sections.filter(s => s.items.length)
}

/** Add the sections to the page's settings and apply each change to the character. */
export function addFigureSettings(settings, ch, { rig = null, smoother = null, rebuild = null, sss = false } = {}) {
  if (!ch.setBody) return null
  const has = key => !!settings.item(key)
  // a skin menu of the page's own: the skins it lacks, added to it
  const menu = has('skinTex') ? settings.element('skinTex') : null
  if (menu?.tagName === 'SELECT') for (const [v, label] of SKINS) if (![...menu.options].some(o => o.value === v)) menu.add(new Option(label, v))
  const sections = figureSections(ch, { has, sss })
  for (const s of sections) settings.add(s)
  const bodyKeys = new Map([...BODY_SLIDERS, ...FACE_SLIDERS].map(([k, key]) => [key, k]))
  const faceKeys = new Map(FACE_MIX.map(([k, key]) => [key, k]))
  const mine = new Set(sections.flatMap(s => s.items.map(it => it.key)))
  // what to make again once the sliders rest: the dress for the figure, the hair for either
  let pending = { figure: false, face: false, skin: false }, timer = 0
  const later = what => {
    Object.assign(pending, what)
    clearTimeout(timer)
    timer = setTimeout(() => { const p = pending; pending = { figure: false, face: false, skin: false }; rebuild?.(p) }, REST_MS)
  }
  const reshaped = () => { smoother?.refresh?.(); smoother?.update?.(); rig?.measureEyes?.() }
  // the store's values are the character's when added; a link read after applies its own
  for (const [key, k] of bodyKeys) if (mine.has(key) && ch.body[k]) settings.set(key, ch.body[k])
  for (const [key, k] of faceKeys) if (mine.has(key) && ch.face[k]) settings.set(key, ch.face[k])
  const off = settings.subscribe('*', (v, key) => {
    if (!mine.has(key)) return
    if (bodyKeys.has(key)) {
      const k = bodyKeys.get(key)
      if (Math.abs((ch.body[k] || 0) - v) < 1e-6) return
      ch.setBody({ [k]: v }); reshaped()
      later(FACE_DETAIL.has(k) ? { face: true } : { figure: true })
    } else if (faceKeys.has(key)) {
      const k = faceKeys.get(key)
      if (Math.abs((ch.face[k] || 0) - v) < 1e-6) return
      ch.setFace({ [k]: v })
      // (setFace holds the mix to 100 %: the other slider follows)
      for (const [k2, key2] of FACE_MIX) if (key2 !== key && mine.has(key2) && Math.abs(settings.get(key2) - (ch.face[k2] || 0)) > 1e-6) settings.set(key2, ch.face[k2] || 0)
      reshaped(); later({ face: true })
    } else if (key === 'skinTex') {
      Promise.resolve(ch.setSkin(v)).then(() => rebuild?.({ skin: true }))
    } else if (key === 'skinShade') {
      setSkinShading(ch.materials.skin, v); rebuild?.({ skin: true })
    }
  })
  return { sections, dispose: () => { off?.(); clearTimeout(timer) } }
}
