// The lake (#054) as a stage set for the solo pianist pages (#032, #045 and its plugins through
// pathtrace/app.js): Afterglow's world (lake/world/, MIT, github.com/Leonxlnx/afterglow) around
// her and the piano: the sky after sunset, mountains, a still lake whose rings start from the
// piano's legs and the lyre as she plays, and the water's reflection of her, the piano and the
// sky. Same interface as the park (park/stage.js):
//
//   const lakeStage = createLakeStage({ renderer, scene, camera, stageParts, foreground, hair })
//   (the duo, #038: center, the page point that stands at the rig's origin; pianoFrame, the group
//   the piano stands in, whose frame its legs are in; emitters, more feet in the water, page cm;
//   yaw, the rig's turn: 120 deg puts the glow behind the pianist pages' views across the water, 180 the duo's from the hall)
//   await lakeStage.set(true)          // builds the world the first time (a few seconds)
//   each frame: lakeStage.update(dt)   // the lake's clock, her lights
//   to draw:    lakeStage.draw()       // in place of the page's own composer
//   on resize:  lakeStage.setSize()
//   lakeStage.noteOn(midi, velocity), lakeStage.pedal(on)   // from the piano: the rings
//
// Units: the page's scene is in centimetres, the world in metres. The two are drawn as one
// scene so the water reflects her: for the length of draw() the page's scene is a child of
// `bridge` (scale 1/100, turned so the tail points the way Afterglow's does) in the lake's
// scene, and the page's camera is carried across the same transform. Afterwards the page's
// scene is detached and its matrices rebuilt, so nothing of the page sees the change.
// The hall's lights and parts (stageParts) are hidden; a key light from the horizon glow
// (world.glowLight) and the world's environment map light her and the piano. Tone mapping is
// Khronos PBR Neutral, the transform Afterglow's colours were tuned for.
import * as THREE from 'three'
import { create as createWorld } from './world/index.js'

// the sun's elevation (deg), Afterglow's film arc runs from +0.6 to -4.5
// (Afterglow pins the look above -1 deg, params.sunLook, so a higher sun looks like -1; the
// sun-up entries, 5-8, lift that pin, see sunUp below)
export const LAKE_TIMES = [[10, 'High sun, day (+45°)'], [9, 'Day (+25°)'], [5, 'Sun up (+10°)'], [6, 'Low sun (+6°)'], [7, 'Golden hour (+3°)'], [8, 'Sunset (+1°)'],
  [0, 'Afterglow (−1°)'], [1, 'Late glow (−1.6°)'], [2, 'Dusk (−2.5°)'], [3, 'Blue hour (−4.5°)'], [4, 'Over the song']]
const SUN = [-1, -1.6, -2.5, -4.5, null, 10, 6, 3, 1, 25, 45]
// what the piano stands on: the water itself (Afterglow's), or a platform over it, its top
// the page's floor, `h` cm above the water (as the hall of water's deck, waterhall/)
// her own light on the lake, for the studio (stages/sets.js): each key's default, range and step
export const LIGHTING = {
  ambient: { label: 'Ambient', default: 0.3, min: 0, max: 4, step: 0.05, url: 'lamb', title: 'A soft light from all over the sky onto her, the piano and the bench (the water and the sky are as they were)' },
  stage: { label: 'Stage key', default: 0.9, min: 0, max: 8, step: 0.05, url: 'lstage', title: 'A warm spot from in front of her and above, as a stage light over the water would be' },
  stageColor: { label: 'Stage key colour', default: '#ffd2a0', url: 'lstagec', type: 'color' },
  stageAz: { label: 'Stage key bearing', default: 35, min: -90, max: 90, step: 1, url: 'lstageaz', title: 'Where the stage key stands around her, in degrees from straight in front (positive: to her right)' },
  stageEl: { label: 'Stage key height', default: 40, min: 5, max: 85, step: 1, url: 'lstageel', title: 'How high the stage key stands, in degrees above her' },
  rim: { label: 'Rim light', default: 0.25, min: 0, max: 8, step: 0.05, url: 'lrim', title: 'A cool spot from behind her that draws her outline against the dark water' },
  rimColor: { label: 'Rim colour', default: '#a8c4ff', url: 'lrimc', type: 'color' },
  keyGain: { label: 'Glow key', default: 4, min: 0, max: 16, step: 0.1, url: 'keyGain', title: 'The light of the horizon glow on her (Afterglow\'s kicker)' },
  fillGain: { label: 'Sky fill', default: 1, min: 0, max: 6, step: 0.05, url: 'fillGain', title: 'The cool light of the open sky on the side away from the glow' },
  envGain: { label: 'Sky reflections', default: 1.6, min: 0, max: 5, step: 0.05, url: 'envGain', title: 'How strongly her, the lacquer and the plate reflect the lake\'s sky' },
  exposure: { label: 'Lake exposure', default: 1, min: 0.3, max: 3, step: 0.01, url: 'lexp', title: 'The lake\'s exposure, on top of the page\'s' },
}
const LIGHTING_DEFAULTS = Object.fromEntries(['ambient', 'stage', 'stageColor', 'stageAz', 'stageEl', 'rim', 'rimColor'].map(k => [k, LIGHTING[k].default]))
export const LAKE_PLATFORMS = [['water', 'In the water'], ['deck', 'A wooden deck'], ['stone', 'A stone plinth']]
const PLATFORM_H = { water: -3, deck: 32, stone: 48 }
const lum = v => 0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z

// The traced water: rings from 2 m out to `r` cm, each 1.25 times the last, so the
// triangles near the piano stay small. One fan of 2 km triangles puts its hits only
// to about 0.02 cm, and three-gpu-pathtracer's reflected rays then hit it again.
function waterDisc(r, seg = 96) {
  const radii = [0]
  for (let x = 200; x < r; x *= 1.25) radii.push(x)
  radii.push(r)
  const pos = [], idx = []
  radii.forEach((rr, i) => {
    for (let j = 0; j <= seg; j++) { const t = j / seg * Math.PI * 2; pos.push(rr * Math.cos(t), 0, -rr * Math.sin(t)) }
    if (i) for (let j = 0; j < seg; j++) {
      const a = (i - 1) * (seg + 1) + j, b = i * (seg + 1) + j
      idx.push(a, b, b + 1, a, b + 1, a + 1)
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals()
  return g
}

export function createLakeStage({ renderer, scene, camera, stageParts = () => [], foreground = () => [], hair = () => null,
  center = [0, 0], pianoFrame = null, emitters: extraFeet = [], yaw = 120, stage: stageAt = {},
  piano = {}, progress = () => 0, onStatus = () => {} }) {
  let world = null, on = false, building = null
  const opts = { sun: null, platform: 'water', time: 0, keyGain: 4, fillGain: 1, envGain: 1.6, envEvery: 0.25, exposure: 1,
    // her own light, beside the sky's (LIGHTING, setLighting): an ambient, a stage key from in front and a rim from behind
    ...LIGHTING_DEFAULTS }
  const saved = {}, hidden = new Map()
  // the page's piano: legs and lyre in its centimetres (concertstage/concert-grand.js)
  const LEGS = piano.legs ?? [[-66.5, -12], [66.5, -12], [-36, -185]], LYRE = piano.lyre ?? [0, -11]

  const lake = new THREE.Scene(); lake.name = 'lake'
  // the rig (Afterglow's: yaw 120 deg, the pianist facing the glow) and the bridge into it
  const rig = new THREE.Group(); rig.name = 'lake rig'; rig.rotation.y = yaw * Math.PI / 180
  const bridge = new THREE.Group(); bridge.name = 'lake bridge'
  bridge.scale.setScalar(0.01); bridge.rotation.y = Math.PI; bridge.position.set(center[0] / 100, -0.03, center[1] / 100)   // the casters just under the surface; `center` at the rig's origin
  rig.add(bridge); lake.add(rig)
  const toRig = ([x, z]) => [-(x - center[0]) / 100, -(z - center[1]) / 100]   // page cm -> rig m (the bridge's turn and scale)
  // a point of the piano's (its own cm) in the page's scene
  const _pm = new THREE.Matrix4(), _pv = new THREE.Vector3()
  const onPiano = ([x, z]) => {
    if (!pianoFrame) return [x, z]
    scene.updateMatrixWorld(true)
    _pm.copy(scene.matrixWorld).invert().multiply(pianoFrame.matrixWorld)
    _pv.set(x, 0, z).applyMatrix4(_pm)
    return [_pv.x, _pv.z]
  }
  const cam = new THREE.PerspectiveCamera(); cam.name = 'lake camera'

  // the key: from the horizon glow, its colour pulled toward white (Afterglow's rimNeutral), soft shadows
  const key = new THREE.SpotLight(0xffffff, 1, 0, 0.12, 0.5, 0)   // (0.12 rad: 4.8 m across at 40 m, a platform under her and the piano too)
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.near = 36; key.shadow.camera.far = 45; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.01; key.shadow.radius = 4
  key.name = 'lake key'
  const keyAt = new THREE.Vector3(0, 0.8, 0.4)   // rig: between her and the piano
  key.target.position.copy(keyAt); rig.add(key.target)
  lake.add(key)
  // the fill: the open sky behind the camera side, cool, no shadows (the dusk sky lights the side away from the glow)
  const fill = new THREE.DirectionalLight(0xffffff, 0); fill.name = 'lake fill'
  fill.target.position.copy(keyAt); rig.add(fill.target); lake.add(fill)
  // ── her own light, as a stage would set it over the water (the sky's alone leaves her dark at
  // dusk): an ambient from above (a hemisphere, the sky's violet over the water's dark), a warm
  // key spot from in front and above, and a cool rim spot from behind, both aimed at her. The two
  // spots stand in the page's frame (they are the bridge's, in cm): `stage.target` is her chest,
  // `stage.front` the bearing she faces (degrees, 0 toward +z); the key's bearing is
  // opts.stageAz from it. They follow the platform with the bridge.
  const S_AT = new THREE.Vector3(...(stageAt.target ?? [0, 110, 30])), FRONT = stageAt.front ?? 180
  const amb = new THREE.HemisphereLight(0x8a78c0, 0x14121c, 0); amb.name = 'lake ambient'; lake.add(amb)
  const stageKey = new THREE.SpotLight(0xffffff, 0, 0, 0.42, 0.6, 0); stageKey.name = 'lake stage key'
  stageKey.castShadow = true; stageKey.shadow.mapSize.set(1024, 1024)
  stageKey.shadow.camera.near = 1.5; stageKey.shadow.camera.far = 14; stageKey.shadow.bias = -0.0006; stageKey.shadow.normalBias = 0.02; stageKey.shadow.radius = 3
  const rim = new THREE.SpotLight(0xffffff, 0, 0, 0.45, 0.7, 0); rim.name = 'lake rim'
  for (const l of [stageKey, rim]) { bridge.add(l, l.target); l.target.position.copy(S_AT) }
  function stageLights() {
    const D = Math.PI / 180, put = (l, az, el, dist) => l.position.set(S_AT.x + Math.sin(az * D) * Math.cos(el * D) * dist, S_AT.y + Math.sin(el * D) * dist, S_AT.z + Math.cos(az * D) * Math.cos(el * D) * dist)
    put(stageKey, FRONT + opts.stageAz, opts.stageEl, 600)
    put(rim, FRONT + 180 + opts.stageAz * 0.3, 65, 600)   // (high: an edge on her hair and shoulders, not a light on her back from a camera behind her)
    stageKey.color.set(opts.stageColor); stageKey.intensity = opts.stage
    rim.color.set(opts.rimColor); rim.intensity = opts.rim
    amb.intensity = opts.ambient
    for (const l of [stageKey, rim]) l.visible = l.intensity > 0
    amb.visible = amb.intensity > 0
  }
  stageLights()
  function lights(sunTrue = -1) {
    const g = world.glowLight
    rig.updateMatrixWorld(true)
    const c = keyAt.clone().applyMatrix4(rig.matrixWorld)
    const d = g.direction.clone(); d.y = Math.max(d.y, 0.12); d.normalize()
    // a sun above the horizon: the key comes from the sun itself, as bright again as the glow
    // for each 2 deg it stands up (and the exposure is down by the sky's gain, expOf)
    const up = sunUp(sunTrue) ? sunTrue : 0
    if (up) { const r = up * Math.PI / 180, hz = Math.hypot(d.x, d.z) || 1; d.set(d.x / hz * Math.cos(r), Math.max(Math.sin(r), 0.04), d.z / hz * Math.cos(r)).normalize() }
    key.position.copy(c).addScaledVector(d, 40)
    const li = lum(g.irradiance), n = 0.6
    key.color.setRGB(g.irradiance.x * (1 - n) + li * n, g.irradiance.y * (1 - n) + li * n, g.irradiance.z * (1 - n) + li * n)
    const lc = 0.2126 * key.color.r + 0.7152 * key.color.g + 0.0722 * key.color.b
    if (lc > 0) key.color.multiplyScalar(1 / lc)
    key.intensity = li * opts.keyGain * (up ? (1 + up / 2) / expOf(sunTrue) : 1)
    // by day: the sun itself, a warm white, 3.2 at the day exposure (the sky's own light is the environment's)
    const day = dayOf(sunTrue)
    if (day > 0) {
      key.color.lerp(new THREE.Color(1.0, 0.95, 0.86), day)
      key.intensity += (3.2 * opts.keyGain / 4 - key.intensity) * day
    }
    // opposite the glow in azimuth, 45 deg up; the blue of the sky away from the sun
    fill.position.copy(c).add(new THREE.Vector3(-d.x, 0, -d.z).normalize().multiplyScalar(28).setY(28))
    fill.color.setRGB(0.62, 0.72, 1.0)
    fill.intensity = li * 0.35 * opts.fillGain * (up ? 1 / expOf(sunTrue) : 1)
    if (day > 0) fill.intensity += (0.6 * opts.fillGain - fill.intensity) * day
    lake.environmentIntensity = opts.envGain
    const h = hair()
    if (h?.uniforms?.uAmbient) {
      if (!h.uniforms.uAmbient.userData) h.uniforms.uAmbient.userData = { stage: h.uniforms.uAmbient.value.clone() }
      h.uniforms.uAmbient.value.copy(key.color).multiplyScalar(li * 0.6)
        .add(amb.color.clone().multiplyScalar(opts.ambient * 0.3)).add(stageKey.color.clone().multiplyScalar(opts.stage * 0.08))
    }
  }

  // ── the rings: each key press shakes the legs, the pedal the lyre (Afterglow drives them
  // from its solver's leg and foot vibration; here from the notes as they sound)
  let clock = 0, ripples = [], ripplesDirty = false
  function ring(at, amp, src, ago = 0) { ripples.push({ t: clock - ago, pos: [at[0], 0, at[1]], amp, src }); ripplesDirty = true }
  const legsR = () => LEGS.map(p => toRig(edgeOf(onPiano(p)))), lyreR = () => toRig(edgeOf(onPiano(LYRE)))
  // (velocity 0-1, as the piano takes it, or MIDI 0-127)
  // (`ago`: seconds since it sounded, to seed a still with the rings already spreading)
  function noteOn(midi, v = 0.7, ago = 0) {
    if (!on) return
    const vel = Math.max(0, Math.min(1, v > 1 ? v / 127 : v)), a = 0.00018 + 0.0011 * vel * vel * (midi < 48 ? 1.4 : midi < 72 ? 1 : 0.6)
    const L = legsR(), f = (midi - 21) / 87   // bass leg, treble leg, the tail for the bass
    ring(f < 0.5 ? L[0] : L[1], a, 'leg', ago)
    if (midi < 45 && vel > 0.45) ring(L[2], a * 0.8, 'leg', ago)
  }
  function pedal(down) { if (on && down) ring(lyreR(), 0.0004, 'lyre') }
  function flushRipples() {
    if (!ripplesDirty) return
    ripples = ripples.filter(r => r.t > clock - 18)
    world.setPerfRipples(ripples)
    ripplesDirty = false
  }

  async function build() {
    onStatus('Filling the lake…')
    const s = renderer.getDrawingBufferSize(new THREE.Vector2())
    world = await createWorld({ renderer, width: s.x, height: s.y, quality: 'preview', rigGroup: rig, scene: lake,
      options: { world: { setSceneEnvironment: false } } })
    lake.add(world.group)
    world.setPerfRipples([])
    onStatus('')
  }
  const sunNow = () => opts.sun != null ? opts.sun : opts.time !== 4 ? SUN[opts.time] ?? -1 : 0.6 + (-4.5 - 0.6) * Math.max(0, Math.min(1, progress()))
  // ── the sun above the horizon. Afterglow's sky is a table measured at sun -1 deg and carried
  // to other elevations by exp(k (s + 1)) gains, which washes everything white a few degrees
  // up. So for a sun above the horizon the world gets a LOOK elevation that rises toward
  // LOOK_MAX (+2.5 deg, a golden sky) and stops, the exposure comes down by the sky's gain,
  // and the TRUE elevation places the sun's disk and the key light that lights her.
  const LOOK_MAX = 2.5, PIN = [-1.0, 0.15]
  const sunUp = s => s > 0 && (opts.sun != null || opts.time >= 5)
  const lookOf = s => sunUp(s) ? LOOK_MAX * (1 - Math.exp(-s / LOOK_MAX)) : s
  // and above +4 deg the daytime sky (lake/world/sky.js ag_daySky) takes over, all of it by +12: a blue
  // sky, white clouds, a cooler haze, at the exposure of day (1); the golden table fades out under it
  const dayOf = s => sunUp(s) ? Math.min(1, Math.max(0, (s - 4) / 8)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, (s - 4) / 8))) : 0
  const expOf = s => { const e = sunUp(s) ? Math.exp(-0.36 * (lookOf(s) + 1)) : 1, d = dayOf(s); return e + (1 - e) * d }
  let sunDisk = null
  function makeSunDisk() {
    const m = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(1, 0.62, 0.32) }, uGain: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // the disk (r < 0.12 of the quad: 0.6 deg across) and its halo (an exp fall-off over the
      // quad's 5 deg); HDR, so the tone mapping turns the core white
      fragmentShader: `uniform vec3 uCol; uniform float uGain; varying vec2 vUv;
        void main() { float r = length(vUv); if (r > 1.0) discard;
          float core = 1.0 - smoothstep(0.105, 0.125, r);
          float halo = exp(-r * 16.0) * 1.2 + exp(-r * 5.0) * 0.25;
          vec3 c = (vec3(1.0, 0.86, 0.66) * core * 80.0 + uCol * halo * 4.0) * uGain;
          gl_FragColor = vec4(c, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: true })
    const d = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); d.name = 'lake sun'; d.frustumCulled = false; d.renderOrder = -900
    lake.add(d); return d
  }
  const _sd = new THREE.Vector3()
  function placeSun(s) {
    sunDisk ??= makeSunDisk()
    sunDisk.visible = sunUp(s) || s > -0.6
    if (!sunDisk.visible) return
    const D = 20000, r = s * Math.PI / 180
    _sd.set(0, Math.sin(r), -Math.cos(r))            // A = 0 is the sun's azimuth, -z (Afterglow's frame)
    sunDisk.position.copy(cam.position).addScaledVector(_sd, D)
    sunDisk.quaternion.copy(cam.quaternion)
    sunDisk.scale.setScalar(2 * D * Math.tan(2.5 * Math.PI / 180))
    // lower: redder and dimmer (the air it crosses), and gone below the horizon
    const t = Math.max(0, Math.min(1, s / 10))
    sunDisk.material.uniforms.uCol.value.setRGB(1, 0.42 + 0.35 * t, 0.18 + 0.4 * t)
    sunDisk.material.uniforms.uGain.value = Math.max(0, Math.min(1, (s + 0.6) / 1.2)) * (0.5 + 0.5 * t)
  }

  // ── the platform: a deck or a plinth in the water under the piano and the bench, its top the
  // page's floor, the water `h` below it; the rings then start from its edges
  const platform = new THREE.Group(); platform.name = 'lake platform'; bridge.add(platform)
  let platKind = null, platRect = null
  function planksTex() {
    const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d')
    let seed = 7; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 16; i++) {
      const y = i * 64, v = 0.8 + R() * 0.35
      g.fillStyle = `rgb(${92 * v | 0},${62 * v | 0},${34 * v | 0})`; g.fillRect(0, y, 1024, 64)
      for (let k = 0; k < 40; k++) { g.strokeStyle = `rgba(${R() > 0.5 ? '140,100,60' : '30,18,8'},${0.08 + R() * 0.12})`; g.lineWidth = 0.5 + R() * 1.5; g.beginPath(); const yy = y + R() * 64; g.moveTo(0, yy); g.bezierCurveTo(340, yy + (R() - 0.5) * 8, 680, yy + (R() - 0.5) * 8, 1024, yy + (R() - 0.5) * 4); g.stroke() }
      for (let x = R() * 1024; x < 1024; x += 1024 * (0.4 + R() * 0.6)) { g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x, y, 2, 64) }
      g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(0, y, 1024, 2)
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8
    return t
  }
  function buildPlatform(kind) {
    for (const o of [...platform.children]) { platform.remove(o); o.traverse(m => { m.geometry?.dispose(); [m.material].flat().forEach(x => { x?.map?.dispose(); x?.dispose?.() }) }) }
    platKind = kind; platRect = null
    bridge.position.y = PLATFORM_H[kind] / 100
    if (kind === 'water') return
    // around the piano (its legs, page cm) and the bench, with a margin
    const pts = [...LEGS, ...(piano.bench ?? [[-26, 33], [26, 33], [-26, 61], [26, 61]])].map(onPiano)
    const pad = kind === 'deck' ? 70 : 55
    const x0 = Math.min(...pts.map(p => p[0])) - pad, x1 = Math.max(...pts.map(p => p[0])) + pad
    const z0 = Math.min(...pts.map(p => p[1])) - pad, z1 = Math.max(...pts.map(p => p[1])) + pad + 40
    platRect = [x0, x1, z0, z1]
    const h = PLATFORM_H[kind] + 60, w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2
    const add = (geo, mat, y, x = cx, z = cz) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; platform.add(m); return m }
    if (kind === 'deck') {
      const map = planksTex(); map.repeat.set(w / 256, d / 256); map.rotation = Math.PI / 2
      const top = new THREE.MeshStandardMaterial({ map, roughness: 0.6, metalness: 0 })
      const side = new THREE.MeshStandardMaterial({ color: 0x2a1c10, roughness: 0.7 })
      add(new THREE.BoxGeometry(w, 6, d), [side, side, top, side, side, side], -3)
      add(new THREE.BoxGeometry(w - 16, h - 6, d - 16), side, -6 - (h - 6) / 2)   // the frame under the boards
      for (const [px, pz] of [[x0 + 12, z0 + 12], [x1 - 12, z0 + 12], [x0 + 12, z1 - 12], [x1 - 12, z1 - 12]])   // posts at the corners
        add(new THREE.CylinderGeometry(7, 8, h + 20, 16), side, -(h + 20) / 2 + 2, px, pz)
    } else {
      const top = new THREE.MeshPhysicalMaterial({ color: 0x5b5a58, roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.4 })
      const side = new THREE.MeshStandardMaterial({ color: 0x3a3936, roughness: 0.8 })
      add(new THREE.BoxGeometry(w, 8, d), [side, side, top, side, side, side], -4)
      add(new THREE.BoxGeometry(w - 10, h - 8, d - 10), side, -8 - (h - 8) / 2)
      add(new THREE.BoxGeometry(w + 30, 18, d + 30), side, -h + 4)                // a wider footing in the water
    }
  }
  // a point of the page (cm) on the platform's nearest edge: where its rings start
  const edgeOf = ([x, z]) => {
    if (!platRect) return [x, z]
    const [x0, x1, z0, z1] = platRect, c = [[x0, z, x - x0], [x1, z, x1 - x], [x, z0, z - z0], [x, z1, z1 - z]].sort((a, b) => a[2] - b[2])[0]
    return [Math.max(x0, Math.min(x1, c[0])), Math.max(z0, Math.min(z1, c[1]))]
  }

  // the piano's legs and the bench's as continuous micro rings, the bed shallow under the piano;
  // on a platform, its corners and the middles of its sides
  function emitters() {
    const bench = piano.bench ?? [[-26, 33], [26, 33], [-26, 61], [26, 61]]
    let feet = [...[...LEGS, ...bench].map(onPiano), ...extraFeet]
    if (platRect) { const [x0, x1, z0, z1] = platRect, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2; feet = [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [mx, z0], [mx, z1], [x0, mz], [x1, mz]] }
    world.setEmitters(feet.map(([x, z], i) => { const [rx, rz] = toRig([x, z]); return { x: rx, z: rz, amp: world.params.water.microAmp * (0.7 + 0.15 * (i % 4)), wavelength: world.params.water.microLambda, radius: world.params.water.microRadius, phase: i * 1.7 } }))
  }
  function setPlatform(kind) {
    if (!PLATFORM_H[kind]) kind = 'water'
    opts.platform = kind
    if (kind === platKind) return
    buildPlatform(kind)
    if (world) emitters()
  }

  async function set(want) {
    if (want === on) return
    if (want) {
      if (!world) { building ??= build(); await building }
      platKind = null; setPlatform(opts.platform)
      for (const o of stageParts()) if (o) { hidden.set(o, o.visible); o.visible = false }
      // every light of the page's own goes out too (the lid's warm panel among them): the lake lights her
      scene.traverse(o => { if (o.isLight && o.visible && !hidden.has(o)) { hidden.set(o, true); o.visible = false } })
      on = true
      lastEnv = -1e9
      setSize()
    } else {
      on = false
      for (const [o, v] of hidden) o.visible = v
      hidden.clear()
      const h = hair(); if (h?.uniforms?.uAmbient?.userData?.stage) h.uniforms.uAmbient.value.copy(h.uniforms.uAmbient.userData.stage)
    }
  }

  // carry the page's camera into the lake (bridge x camera), the lens as it is
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3()
  function carryCamera() {
    camera.updateMatrixWorld()
    rig.updateMatrixWorld(true)
    _m.multiplyMatrices(bridge.matrixWorld, camera.matrixWorld).decompose(_p, _q, _s)
    cam.position.copy(_p); cam.quaternion.copy(_q); cam.scale.set(1, 1, 1)
    cam.fov = camera.fov; cam.aspect = camera.aspect; cam.zoom = camera.zoom
    cam.filmGauge = camera.filmGauge; cam.filmOffset = camera.filmOffset
    cam.view = camera.view ? { ...camera.view } : null
    cam.near = Math.max(0.02, camera.near / 100); cam.far = 60000
    cam.layers.mask = camera.layers.mask | 1
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true)
  }

  let lastEnv = -1e9, lastSun = NaN
  function draw() {
    carryCamera()
    const sunTrue = sunNow(), sun = lookOf(sunTrue)
    world.params.sunLook = sunUp(sunTrue) ? [90, 1] : PIN
    world.setSunElevation(sun)
    { const U = world.sky.uniforms, r = sunTrue * Math.PI / 180; U.uDay.value = dayOf(sunTrue); U.uDaySun.value.set(0, Math.sin(r), -Math.cos(r)) }
    placeSun(sunTrue)
    const env = clock - lastEnv >= opts.envEvery || sunTrue !== lastSun || clock < lastEnv
    if (env) { lastEnv = clock; lastSun = sunTrue }
    flushRipples()
    // the page's scene into the lake for this draw
    const parent = scene.parent
    Object.assign(saved, { tm: renderer.toneMapping, bg: scene.background, envS: scene.environment, fog: scene.fog })
    scene.background = null; scene.fog = null
    bridge.add(scene)
    // a VRM's ink (MToon) in world units would draw 100 times too wide at the bridge's scale
    const inks = []
    scene.traverseVisible(o => { for (const m of [o.material].flat()) if (m?.isMToonMaterial && m.outlineWidthMode === 'worldCoordinates' && !inks.includes(m)) inks.push(m) })
    for (const m of inks) m.outlineWidthFactor *= bridge.scale.x
    try {
      world.prepareFrame(clock, { camera: cam, env })
      lake.environment = world.envMap; lake.environmentIntensity = opts.envGain
      if (env) lights(sunTrue)
      // her materials read scene.environment of the root being drawn (the lake's); her own envMaps stay
      renderer.toneMapping = THREE.NeutralToneMapping
      const ex = renderer.toneMappingExposure
      renderer.toneMappingExposure = ex * opts.exposure * world.params.exposure * expOf(sunTrue)
      renderer.render(lake, cam)
      renderer.toneMappingExposure = ex
    } finally {
      for (const m of inks) m.outlineWidthFactor /= bridge.scale.x
      bridge.remove(scene)
      if (parent) parent.add(scene)
      renderer.toneMapping = saved.tm
      scene.background = saved.bg; scene.fog = saved.fog; scene.environment = saved.envS
      scene.updateMatrixWorld(true)
    }
  }

  // ── for the path tracers (pathtrace/still.js, video.js): the lake as they can trace it. The sky,
  // clouds and mountains are shaders no tracer runs, so they are baked from the world's own capture
  // into an equirect map in the page's frame (the background and the light); the water is a large
  // glossy disc at its height, which the tracers reflect her, the piano and that sky in (still: no
  // rings); her lights (the glow key, the sky fill, the stage key, the rim, the ambient) and the
  // platform are copied into the page's frame. Answers { envMap, background, extras, exposure }, or
  // null where the lake is off.
  let traced = null
  const TRACE_EXPOSURE = +(new URLSearchParams(globalThis.location?.search ?? '').get('ltrace') || 0.5)
  function forTrace({ width = 2048 } = {}) {
    if (!on || !world) return null
    rig.updateMatrixWorld(true)
    const cube = world.captureCube(Math.min(2048, width / 2))
    const W = width, H = width / 2
    const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType, depthBuffer: false })
    const rot = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().extractRotation(bridge.matrixWorld))
    const mat = new THREE.ShaderMaterial({
      uniforms: { tCube: { value: cube.texture }, uRot: { value: rot }, uSize: { value: new THREE.Vector2(W, H) } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      // (the equirect of pathtrace/snapshot.js bakeEnvironment: row 0 straight down, u from -pi)
      fragmentShader: `uniform samplerCube tCube; uniform mat3 uRot; uniform vec2 uSize;
        void main() { vec2 uv = gl_FragCoord.xy / uSize; float ph = (uv.x - 0.5) * 6.2831853, th = (uv.y - 0.5) * 3.1415927;
          vec3 d = vec3(cos(th) * cos(ph), sin(th), cos(th) * sin(ph));
          gl_FragColor = vec4(textureCube(tCube, uRot * d).rgb, 1.0); }`,
      depthTest: false, depthWrite: false, toneMapped: false })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat), sc = new THREE.Scene(); sc.add(quad)
    const oc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const prevRT = renderer.getRenderTarget(), prevTM = renderer.toneMapping
    renderer.toneMapping = THREE.NoToneMapping
    renderer.setRenderTarget(rt); renderer.render(sc, oc); renderer.setRenderTarget(prevRT)
    renderer.toneMapping = prevTM
    const data = new Float32Array(W * H * 4)
    renderer.readRenderTargetPixels(rt, 0, 0, W, H, data)
    rt.dispose(); cube.dispose(); mat.dispose(); quad.geometry.dispose()
    traced?.envMap.dispose()
    const envMap = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType)
    envMap.mapping = THREE.EquirectangularReflectionMapping; envMap.colorSpace = THREE.LinearSRGBColorSpace
    envMap.minFilter = envMap.magFilter = THREE.LinearFilter; envMap.generateMipmaps = false; envMap.needsUpdate = true
    // the extras, in the page's frame (cm): the water, the platform, the lights
    const extras = new THREE.Group(); extras.name = 'lake for the tracers'
    const toPage = new THREE.Matrix4().copy(bridge.matrixWorld).invert()
    const waterY = -bridge.position.y * 100
    const water = new THREE.Mesh(waterDisc(200000),
      new THREE.MeshPhysicalMaterial({ color: 0x04060a, roughness: 0.035, metalness: 0, ior: 1.33, specularIntensity: 0.6 }))   // (0.6: as dark as the live lake, whose rings and depth scatter some of the mirror)
    water.position.set(center[0], waterY, center[1]); water.name = 'lake water (traced)'
    extras.add(water)
    if (platform.children.length) extras.add(platform.clone())
    const inPage = (l, copy) => {
      copy.color.copy(l.color); copy.intensity = l.intensity
      copy.position.copy(l.getWorldPosition(new THREE.Vector3()).applyMatrix4(toPage))
      if (copy.target) { copy.target.position.copy(l.target.getWorldPosition(new THREE.Vector3()).applyMatrix4(toPage)); extras.add(copy.target) }
      extras.add(copy)
    }
    // (the glow key and the sky fill are left out: they stand in, on the live picture, for the light of
    // the sky the tracers take from the baked map itself; 40 m off, the key also showed in the mirror)
    for (const l of [stageKey, rim]) if (l.visible && l.intensity) inPage(l, new THREE.SpotLight(0xffffff, 1, 0, l.angle, l.penumbra, 0))
    if (amb.visible && amb.intensity) extras.add(new THREE.AmbientLight(amb.color.clone().lerp(amb.groundColor, 0.5), amb.intensity))
    // (TRACE_EXPOSURE: the tracers' AgX against the live picture's PBR Neutral, matched on the sky)
    traced = { envMap, background: envMap, extras, exposure: opts.exposure * world.params.exposure * TRACE_EXPOSURE * expOf(sunNow()) }   // (expOf: the sun-up skies, as the live draw)
    return traced
  }

  function setSize() {
    if (!world) return
    const s = renderer.getDrawingBufferSize(new THREE.Vector2())
    world.setSize(s.x, s.y)
  }

  return {
    get on() { return on },
    get world() { return world },
    lake, rig, bridge, camera: cam, key, pageScene: scene,
    opts,
    set,
    shows: o => !on || !hidden.has(o),
    keepHidden(o) { if (on) { hidden.set(o, hidden.get(o) ?? true); o.visible = false } },
    setTime(i) { opts.time = +i },
    setSun(deg) { opts.sun = deg == null || deg === '' ? null : +deg },
    setPlatform,
    forTrace,
    setKey(g) { opts.keyGain = +g },
    /** Her light (LIGHTING's keys: ambient, stage, stageColor, stageAz, stageEl, rim, rimColor; and
     * the sky's: keyGain, fillGain, envGain, exposure): any of them, at once. */
    setLighting(o) { for (const [k, v] of Object.entries(o)) if (k in opts && v != null && v !== '') opts[k] = typeof opts[k] === 'number' ? +v : v; stageLights(); lastEnv = -1e9 },
    noteOn, pedal,
    update(dt) { if (on) clock += dt },
    draw,
    setSize() { if (on) setSize() },
  }
}
