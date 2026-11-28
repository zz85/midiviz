// Lesson mode for the pianist pages (#032, and #045, #049, #050, #054 through
// pathtrace/app.js): #030's falling notes on the keyboard she plays. Notes in
// the right / left hand's colour (from the fingering) travel down a lane behind
// the keys onto the hit line, with the finger number in a disc at the leading
// end; the keys they press light up in the hand's colour, with a halo and
// sparks. The notes can fall, rise, do both, change direction every few
// seconds, pick a direction each, or rise and fall back as a fountain, as
// #030's Lesson Notes.
//
// Two uses:
//   - the hands half of a stacked Short (the page calls placeCamera, update,
//     begin, draws the half, end);
//   - the main view, live and in exports: addLessonSettings() adds a Lesson
//     section to the page's settings store (ui/settings.js), which the studio
//     panel (ui/studio.js, Tweakpane) draws and the address bar keeps, and
//     createLessonMode() gives the page before() / after() around its render.
//
// Everything is a function of song time (the sparks too: hashed, not random),
// so a seek or the offline export draws the same picture. The lane is drawn
// only between begin() and end(): begin() can hide the piano's case and shows
// the lane, end() puts both back, so a still or the other half of a Short keeps
// the concert picture.
import * as THREE from 'three'

export const LANE_LEN = 150, LOOKAHEAD = 2.6   // cm of lane, seconds it shows
const PHASE = 6                                // seconds per direction in the phased notes
const FOUNT_H = LANE_LEN / 3                   // cm a fountain note climbs after its key is released
const GLYPHS = ['L', 'R', '1', '2', '3', '4', '5']
const BLACK = new Set([1, 3, 6, 8, 10])
const hash = (k, s = 0) => { const x = Math.sin(k * 127.1 + s * 311.7 + 0.5) * 43758.5453; return x - Math.floor(x) }

// the cameras, as #030's lesson views; the page moves each back along its line
// until the whole keyboard fits the picture's width. tilt: the lane's rise behind
// the keys (degrees; 0 = flat on the piano).
//   top:   high over the front of the keys, a little ahead of her head (so it
//          never hides the keys), the lane flat
//   first: as she sees the keys, the lane standing up behind them (#030's First
//          Person, tilt 62°) so the notes fall onto the keys like a wall of
//          light. From just in front of her face (her head is behind the lens,
//          her forearms come in from below), so this one keeps its place and
//          widens its lens instead (fit: 'fov')
export const LESSON_VIEWS = {
  first: { pos: [0, 182, 6], target: [0, 104, -58], fov: 50, tilt: 62, fit: 'fov' },
  top: { pos: [0, 190, 12], target: [0, 74, -50], fov: 42, tilt: 0 },
}
export const LESSON_VIEW = LESSON_VIEWS.top
// the main view's cameras: the page's own (the director, a fixed view, orbit), or one of the above
export const LESSON_CAMS = [['page', "The page's camera"], ['first', 'First person (upright lane)'], ['top', 'From above (flat lane)']]
// the lane's tilt with the page's camera: #030's concert views (view1..3) stand it up at 55°
const PAGE_TILT = 55
export const tiltOf = cam => LESSON_VIEWS[cam]?.tilt ?? PAGE_TILT
// #030's Lesson Notes
export const LESSON_DIRS = [
  ['fall', 'Falling (toward the keys)'], ['rise', 'Rising (out of the keys)'], ['both', 'Both: falling, with a dim rising trail'],
  ['phase', 'Phased: falls, then rises, every few bars'], ['random', 'Random: each note falls or rises'], ['fountain', 'Fountain: each note rises, then falls back onto its key'],
]
export const LESSON_COLORS = { R: '#ffc93c', L: '#2f8bff' }

/**
 * Where each note is on the lane at song time t, as #030 lays it out: calls
 * put(i, d0, d1, { rising, alpha, glyph, on, width }) for each bar (d0..d1, cm
 * from the hit line along the lane), and spark(i, t0, vel) for each burst of
 * sparks still alive (t0: when it started; a note's onset, or where a fountain
 * note lands back on its key). notes: sorted by time.
 * No three.js here: the tests run it alone.
 */
export function layoutLane(notes, t, dir = 'fall', { put, spark = () => {}, sparkLife = 0.9 } = {}) {
  const speed = LANE_LEN / LOOKAHEAD
  const g = speed * speed / (2 * FOUNT_H)      // a fountain note's deceleration: it peaks FOUNT_H up
  const risesOf = (nt, i) => dir === 'rise' ? true : dir === 'phase' ? Math.floor(nt.time / PHASE) % 2 === 1
    : dir === 'random' ? ((Math.imul(i ^ (nt.midi << 16), 2654435761) >>> 16) & 1) === 1 : false
  const clamp = (a, b) => [Math.max(0, a), Math.min(LANE_LEN, b)]
  const bar = (i, [d0, d1], o) => { if (d1 > d0 + 0.05) put(i, d0, d1, o) }
  // the first note that could still be on the lane or sparking (a fountain's longest flight:
  // up and back down, 2 * speed / g, after a note held at most 8 s)
  const tMin = t - 8 - (dir === 'fountain' ? 2 * speed / g + sparkLife : LOOKAHEAD + sparkLife)
  let lo = 0, hi = notes.length
  while (lo < hi) { const m = (lo + hi) >> 1; notes[m].time < tMin ? lo = m + 1 : hi = m }
  for (let i = lo; i < notes.length; i++) {
    const nt = notes[i]
    if (nt.time > t + LOOKAHEAD) break
    const end = nt.time + Math.max(nt.duration, 0.06)
    const on = nt.time <= t && end > t
    const age = t - nt.time
    if (age >= 0 && age < sparkLife) spark(i, nt.time, nt.velocity ?? 0.7)
    // rising: grows out of the key while held, then floats away
    const rise = nt.time <= t && end >= t - LOOKAHEAD ? clamp((t - end) * speed, (t - nt.time) * speed) : null
    // falling: travels toward the key and is swallowed by it while held
    const fall = end >= t ? clamp((nt.time - t) * speed, (end - t) * speed) : null
    const labelled = (nt.time - t) * speed >= 0.5
    if (dir === 'fountain') {
      // grows out of the key while held, like Rising; on release it keeps the
      // lane speed and decelerates under a constant g, so it peaks FOUNT_H up
      // and falls back onto its own key (dimmed sparks where it lands)
      if (nt.time > t) continue
      if (t <= end) { bar(i, clamp(0, (t - nt.time) * speed), { rising: true, alpha: 1, glyph: true, on }); continue }
      const L = Math.min(LANE_LEN, (end - nt.time) * speed)
      const y = tau => speed * tau - g * tau * tau / 2
      const tau = t - end, h = y(tau)
      if (h + L <= 0) {
        // landed at y(tau) = -L: tau = (speed + sqrt(speed^2 + 2 g L)) / g
        const land = end + (speed + Math.sqrt(speed * speed + 2 * g * L)) / g
        if (t - land < sparkLife) spark(i, land, 0.1)
        continue
      }
      // on the way down it dims to 35 % (over 0.3 s past the peak), so the
      // notes rising from the keys stay readable through it
      const past = tau - speed / g, up = past < 0
      bar(i, clamp(h, h + L), { rising: up, alpha: up ? 1 : 1 - 0.65 * Math.min(1, past / 0.3), glyph: true, on: false })
    } else if (dir === 'both') {
      if (rise) bar(i, rise, { rising: true, alpha: 0.3, glyph: false, on: false, width: 0.55 })
      if (fall) bar(i, fall, { rising: false, alpha: 1, glyph: labelled, on })
    } else if (risesOf(nt, i)) { if (rise) bar(i, rise, { rising: true, alpha: 1, glyph: true, on }) }
    else if (fall) bar(i, fall, { rising: false, alpha: 1, glyph: labelled, on })
  }
}

/**
 * piano: buildGrandPiano(), loadUprightPiano() or loadAfterglowPiano() (keyX, keys, root, bench);
 * DIM: the grand's dimensions; LOW..HIGH: the keyboard. colors: { R, L } css colours.
 */
export function createLessonView({ piano, DIM, LOW, HIGH, colors = LESSON_COLORS }) {
  const HIT_Z = DIM.KEY_BACK - 0.6, HIT_Y = DIM.KEY_TOP + DIM.BLACK_RISE + 0.35
  const group = new THREE.Group()
  group.visible = false
  const handColor = { R: new THREE.Color(colors.R), L: new THREE.Color(colors.L) }
  const opts = { dir: 'fall', labels: true }

  // glyph atlas: L R 1 2 3 4 5
  const atlas = (() => {
    const c = document.createElement('canvas'); c.width = 64 * GLYPHS.length; c.height = 64
    const g = c.getContext('2d')
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 44px -apple-system, Arial, sans-serif'
    GLYPHS.forEach((ch, i) => g.fillText(ch, i * 64 + 32, 35))
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4
    return t
  })()
  const MAX_NOTES = 1600
  const noteGeo = new THREE.InstancedBufferGeometry()
  {
    const base = new THREE.PlaneGeometry(1, 1)
    noteGeo.index = base.index
    noteGeo.setAttribute('position', base.attributes.position)
    noteGeo.setAttribute('uv', base.attributes.uv)
  }
  const aRect = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NOTES * 4), 4)
  const aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NOTES * 3), 3)
  const aInfo = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NOTES * 4), 4)
  for (const a of [aRect, aCol, aInfo]) a.setUsage(THREE.DynamicDrawUsage)
  noteGeo.setAttribute('aRect', aRect); noteGeo.setAttribute('aCol', aCol); noteGeo.setAttribute('aInfo', aInfo)
  noteGeo.instanceCount = 0
  const noteMat = new THREE.ShaderMaterial({
    uniforms: {
      uHit: { value: new THREE.Vector3(0, HIT_Y, HIT_Z) }, uAlong: { value: new THREE.Vector3(0, 0, -1) },
      uLane: { value: LANE_LEN }, uAtlas: { value: atlas }, uGlyphs: { value: GLYPHS.length }, uLabels: { value: 1 },
    },
    vertexShader: /* glsl */`
      attribute vec4 aRect; attribute vec3 aCol; attribute vec4 aInfo;   // glyph, on, alpha, rising
      uniform vec3 uHit, uAlong;
      varying vec2 vLocal; varying vec2 vSize; varying vec3 vCol; varying vec4 vInfo; varying float vAlong;
      void main() {
        float u = position.x, v = position.y + 0.5;
        float along = mix(aRect.z, aRect.w, v);
        vec3 p = uHit + vec3(aRect.x + u * aRect.y, 0.0, 0.0) + uAlong * along;
        vLocal = vec2(u * aRect.y, along - aRect.z);
        vSize = vec2(aRect.y, aRect.w - aRect.z);
        vCol = aCol; vInfo = aInfo; vAlong = along;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uAtlas; uniform float uGlyphs, uLane, uLabels;
      varying vec2 vLocal; varying vec2 vSize; varying vec3 vCol; varying vec4 vInfo; varying float vAlong;
      float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      void main() {
        vec2 c = vec2(0.0, vSize.y * 0.5);
        float r = min(0.55, vSize.x * 0.45);
        float d = rbox(vLocal - c, vSize * 0.5, r);
        float aa = fwidth(d) + 1e-4;
        float a = 1.0 - smoothstep(-aa, aa, d);
        if (a <= 0.0) discard;
        float edge = smoothstep(-0.35, 0.0, d);              // bright rim
        float isOn = vInfo.y, uRise = vInfo.w;
        // brighter toward the leading end: the key end when falling, the far end when rising
        float lead = mix(1.0 - vLocal.y / max(vSize.y, 1.0), vLocal.y / max(vSize.y, 1.0), uRise);
        vec3 col = vCol * (0.85 + 0.35 * lead) * (1.0 + isOn * 1.6);
        col += vCol * edge * 0.9 + vec3(1.0) * edge * 0.15;
        // label in a dark disc at the leading end
        if (uLabels > 0.5 && vInfo.x >= 0.0 && vSize.y > vSize.x * 1.05) {
          vec2 lc = vec2(0.0, mix(vSize.x * 0.5, vSize.y - vSize.x * 0.5, uRise));
          float rr = vSize.x * 0.36;
          float dd = length(vLocal - lc) - rr;
          float disc = 1.0 - smoothstep(-aa, aa, dd);
          vec2 g = (vLocal - lc) / (rr * 2.0) + 0.5;
          float glyph = texture2D(uAtlas, vec2((vInfo.x + g.x) / uGlyphs, 1.0 - g.y)).a * disc;
          col = mix(col, vec3(0.06), disc * 0.85);
          col = mix(col, vec3(1.0), glyph);
        }
        float fade = 1.0 - smoothstep(uLane * 0.8, uLane, vAlong);
        gl_FragColor = vec4(col, a * fade * vInfo.z);
      }`,
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
  })
  const notesMesh = new THREE.Mesh(noteGeo, noteMat)
  notesMesh.frustumCulled = false
  notesMesh.renderOrder = 5
  group.add(notesMesh)
  // the lane's bed and lines turn about the hit line with the tilt (the notes
  // follow through uAlong)
  const pivot = new THREE.Group()
  pivot.position.set(0, HIT_Y, HIT_Z)
  group.add(pivot)
  // a dark bed under the lane, and faint octave lines on it
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(132, LANE_LEN), new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide }))
  bed.rotation.x = -Math.PI / 2; bed.position.set(0, -0.4, -LANE_LEN / 2 - 0.2); bed.renderOrder = 4
  pivot.add(bed)
  const lines = (() => {
    const pts = []
    for (let m = 24; m <= 108; m += 12) { const x = piano.keyX(m) - 1.175; pts.push(x, 0, 0, x, 0, -LANE_LEN * 0.8) }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x5a5a5a, transparent: true, opacity: 0.35, depthTest: false }))
    l.position.set(0, -0.05, 0); l.renderOrder = 4
    pivot.add(l)
    return l
  })()
  // the hit line: a thin glowing bar where notes land
  const hitBar = new THREE.Mesh(new THREE.PlaneGeometry(126, 0.35), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthTest: false, blending: THREE.AdditiveBlending }))
  hitBar.rotation.x = -Math.PI / 2; hitBar.position.set(0, HIT_Y, HIT_Z); hitBar.renderOrder = 6
  group.add(hitBar)
  // a halo at the hit line over each sounding key
  const haloTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128)
    return new THREE.CanvasTexture(c)
  })()
  const halos = new Map()
  for (let m = LOW; m <= HIGH; m++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, opacity: 0 }))
    s.position.set(piano.keyX(m), HIT_Y + 0.6, HIT_Z + 0.6)
    s.scale.setScalar(9); s.renderOrder = 6; s.visible = false
    group.add(s); halos.set(m, s)
  }
  // sparks from where notes land: each burst is a function of the time since
  // it started (hashed by the note), so any frame can be drawn alone
  const SPARK_N = 8, SPARK_LIFE = 0.9, MAX_SPARKS = 1200
  const sPos = new Float32Array(MAX_SPARKS * 3), sCol = new Float32Array(MAX_SPARKS * 3), sLife = new Float32Array(MAX_SPARKS)
  const sGeo = new THREE.BufferGeometry()
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage))
  sGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage))
  sGeo.setAttribute('life', new THREE.BufferAttribute(sLife, 1).setUsage(THREE.DynamicDrawUsage))
  const sMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 } },
    vertexShader: `attribute vec3 color; attribute float life; uniform float uScale; varying vec3 vC; varying float vL;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = life > 0.0 ? clamp(uScale * 0.9 * life / -mv.z, 1.0, 9.0) : 0.0; vC = color; vL = life; }`,
    fragmentShader: `varying vec3 vC; varying float vL;
      void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5 || vL <= 0.0) discard;
        gl_FragColor = vec4(vC * (2.0 + 2.0 * vL), (1.0 - d * 2.0) * min(1.0, vL * 1.5)); }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  })
  const sparks = new THREE.Points(sGeo, sMat)
  sparks.frustumCulled = false; sparks.renderOrder = 7
  group.add(sparks)
  // what is drawn over her and what she hides: off, the lane draws over everything (the
  // lesson cameras, where her arms come in from below); on, the scene's depth hides it
  const depthMats = [noteMat, sMat, lines.material, hitBar.material, ...[...halos.values()].map(s => s.material)]

  const _c = new THREE.Color(), hidden = [], glowSaved = []
  let notes = [], hands = null
  const handOf = i => hands?.[i]?.[0] || (notes[i].midi < 60 ? 'L' : 'R')
  const colorOf = i => handColor[handOf(i)] || handColor.R
  const fit = { key: '' }
  const _cam = new THREE.Vector3(), _tgt = new THREE.Vector3(), _P = new THREE.Vector3(), _aim = new THREE.Vector3()
  const api = {
    group,
    /** the song's notes (sorted by time) and the fingering's [hand, finger] per note */
    setNotes(ns, hf) { notes = ns || []; hands = hf || null },
    setColors({ R, L }) { if (R) handColor.R.set(R); if (L) handColor.L.set(L) },
    /** dir: one of LESSON_DIRS; labels: the hand or finger in each note */
    setOptions({ dir, labels } = {}) {
      if (dir) opts.dir = dir
      if (labels != null) { opts.labels = !!labels; noteMat.uniforms.uLabels.value = labels ? 1 : 0 }
    },
    /** the lane's rise behind the keys, degrees (0 flat, #030's First Person 62) */
    setTilt(deg) {
      const a = deg * Math.PI / 180
      noteMat.uniforms.uAlong.value.set(0, Math.sin(a), -Math.cos(a))
      pivot.rotation.x = a
    },
    /** One of LESSON_VIEWS on `camera`, its aspect and zoom set: the whole keyboard (130 cm)
     * across the picture, moved back along its line, or for 'first' with its lens widened
     * until both ends fit and tilted so the keys' front edge sits near the bottom. */
    placeCamera(camera, name = 'first') {
      const LV = LESSON_VIEWS[name] || LESSON_VIEWS.first
      _tgt.fromArray(LV.target); _cam.fromArray(LV.pos)
      camera.fov = LV.fov; camera.updateProjectionMatrix()
      if (LV.fit === 'fov') {
        // (worked out once per picture's shape)
        const key = `${name},${camera.aspect.toFixed(3)},${camera.zoom.toFixed(3)}`
        if (fit.key !== key) {
          const ndc = (x, y, z) => _P.set(x, y, z).project(camera)
          let fov = LV.fov, ty = LV.target[1]
          for (; fov <= 90; fov += 1) {
            camera.fov = fov; camera.updateProjectionMatrix()
            let lo = DIM.KEY_TOP - 60, hi = DIM.KEY_TOP + 160
            for (let i = 0; i < 24; i++) {
              ty = (lo + hi) / 2
              camera.position.copy(_cam); camera.lookAt(_aim.set(0, ty, LV.target[2])); camera.updateMatrixWorld()
              if (ndc(0, DIM.KEY_TOP, 2).y < -0.84) hi = ty; else lo = ty
            }
            if (Math.abs(ndc(66, DIM.KEY_TOP, 2).x) < 0.96) break
          }
          fit.key = key; fit.fov = fov; fit.ty = ty
        }
        camera.fov = fit.fov; camera.updateProjectionMatrix()
        _tgt.set(0, fit.ty, LV.target[2])
      } else {
        const half = Math.tan(camera.fov * Math.PI / 360) / camera.zoom * camera.aspect, need = 66 / half
        _cam.sub(_tgt).setLength(Math.max(need, _cam.length())).add(_tgt)
      }
      camera.position.copy(_cam); camera.lookAt(_tgt); camera.updateMatrixWorld()
      return { position: _cam, target: _tgt }
    },
    /** lay out the lane for song time t; viewportH: the picture's height in pixels (spark size) */
    update(t, viewportH = 600) {
      sMat.uniforms.uScale.value = viewportH
      let n = 0, ns = 0
      const on = new Map()
      layoutLane(notes, t, opts.dir, {
        sparkLife: SPARK_LIFE,
        put(i, d0, d1, o) {
          if (n >= MAX_NOTES) return
          const nt = notes[i], c = colorOf(i)
          aRect.setXYZW(n, piano.keyX(nt.midi), (BLACK.has(nt.midi % 12) ? 1.35 : 2.1) * (o.width || 1), d0, d1)
          aCol.setXYZ(n, c.r, c.g, c.b)
          const f = hands?.[i]?.[1], glyph = f ? 1 + f : (handOf(i) === 'L' ? 0 : 1)
          aInfo.setXYZW(n, o.glyph ? glyph : -1, o.on ? 1 : 0, o.alpha, o.rising ? 1 : 0)
          n++
        },
        spark(i, t0, vel) {
          const nt = notes[i], c = colorOf(i), age = t - t0
          const k = Math.max(3, Math.round(SPARK_N * (0.4 + vel)))
          // (a landing's sparks hash apart from the onset's)
          const seed = i * 13 + (t0 > nt.time + nt.duration ? 7919 : 0)
          for (let j = 0; j < k && ns < MAX_SPARKS; j++) {
            const h = seed + j, life = (0.6 + 0.5 * hash(h, 1)) - age * 1.1
            if (life <= 0) continue
            // v·(1 − e^(−1.6 a))/1.6 with gravity, as #030's integration settles to
            const vx = (hash(h, 2) - 0.5) * 9, vy = 6 + hash(h, 3) * 22 * (0.5 + vel), vz = -4 - hash(h, 4) * 18
            const k1 = (1 - Math.exp(-1.6 * age)) / 1.6, gy = -18 * (age / 1.6 - k1 / 1.6)
            sPos.set([piano.keyX(nt.midi) + (hash(h, 5) - 0.5) * 1.6 + vx * k1, HIT_Y + 0.4 + vy * k1 + gy, HIT_Z - hash(h, 6) * 1.5 + vz * k1], ns * 3)
            sCol.set([c.r, c.g, c.b], ns * 3); sLife[ns] = life
            ns++
          }
        },
      })
      // the keys held now, in their hand's colour
      {
        let lo = 0, hi = notes.length
        while (lo < hi) { const m = (lo + hi) >> 1; notes[m].time < t - 8 ? lo = m + 1 : hi = m }
        for (let i = lo; i < notes.length && notes[i].time <= t; i++) if (notes[i].time + Math.max(notes[i].duration, 0.06) > t) on.set(notes[i].midi, colorOf(i))
      }
      noteGeo.instanceCount = n
      aRect.needsUpdate = aCol.needsUpdate = aInfo.needsUpdate = true
      for (let j = ns; j < MAX_SPARKS; j++) sLife[j] = 0
      sGeo.setDrawRange(0, Math.max(1, ns))
      sGeo.attributes.position.needsUpdate = sGeo.attributes.life.needsUpdate = sGeo.attributes.color.needsUpdate = true
      for (const [m, s] of halos) {
        const c = on.get(m)
        if (c) s.material.color.copy(c)
        s.material.opacity = c ? 0.85 : 0
        s.visible = !!c
      }
      api.on = on
      api.count = n
      return n
    },
    /** before drawing the lesson picture: the lane and lit keys; bare: the keyboard alone,
     * the case hidden; depth: the scene hides the lane where it is in front (her, the lid) */
    begin({ bare = true, depth = false } = {}) {
      hidden.length = 0
      if (bare) for (const c of piano.root.children) if (!c.userData.kb && c !== piano.bench && c.visible) { c.visible = false; hidden.push(c) }
      for (const m of depthMats) m.depthTest = depth
      group.visible = true
      glowSaved.length = 0
      for (const [m, c] of api.on || []) {
        const k = piano.keys.get(m); if (!k?.top?.emissive) continue
        glowSaved.push([k.top, k.top.emissive.getHex(), k.top.emissiveIntensity])
        k.top.emissive.copy(_c.copy(c)); k.top.emissiveIntensity = k.black ? 1.4 : 0.9
      }
    },
    end() {
      for (const c of hidden) c.visible = true
      hidden.length = 0
      group.visible = false
      for (const [m, hex, i] of glowSaved) { m.emissive.setHex(hex); m.emissiveIntensity = i }
      glowSaved.length = 0
    },
  }
  return api
}

/**
 * The Lesson section of a page's settings store (ui/settings.js): no controls of
 * its own, so the studio panel (Tweakpane) draws it and the address bar keeps it.
 *   lesson=1  lcam=page|first|top  ldir=fall|rise|both|phase|random|fountain
 *   ltilt=0..90 (the camera's own when left out)  llabels=0  lbare=0  lrh=ffc93c  llh=2f8bff
 * available: false hides the section (a renderer the lane's shaders don't run on).
 */
export function lessonSection({ available = true } = {}) {
  return {
    id: 'lesson', label: 'Lesson', when: () => available, items: [
      { key: 'lesson', el: null, type: 'bool', default: false, url: 'lesson', label: 'Lesson mode',
        title: "#030's lesson mode: notes in each hand's colour travel down a lane onto the keys she plays, with the finger numbers on them, lit keys and sparks" },
      { key: 'lessonCam', el: null, type: 'select', default: 'first', url: 'lcam', label: 'Camera', options: LESSON_CAMS,
        title: "First person: just in front of her face, as she sees the keys, the lane standing up behind them. From above: high over the keys, the lane flat. The page's camera: the director or the view chosen, the lane drawn behind her" },
      { key: 'lessonDir', el: null, type: 'select', default: 'fall', url: 'ldir', label: 'Notes', options: LESSON_DIRS,
        title: 'Falling: notes travel toward the keys and land when they sound. Rising: notes grow out of the key as it is played and float away. Both: falling notes, and a faint copy rises from the key once played. Phased: the direction flips every few seconds of the song. Random: each note picks a direction. Fountain: a note rises from its key as it is played, slows, and falls back onto the same key' },
      { key: 'lessonTilt', el: null, type: 'range', min: 0, max: 90, step: 1, default: tiltOf('first'), base: s => tiltOf(s.lessonCam), url: 'ltilt', label: 'Lane tilt', format: v => `${Math.round(v)}°`,
        title: "How far the lane rises behind the keys, about the line where the notes land: 0° flat on the piano, 62° nearly upright (#030's First Person), 90° a wall. Picking a camera sets its own angle" },
      { key: 'lessonLabels', el: null, type: 'bool', default: true, url: 'llabels', label: 'Finger numbers', title: 'The finger (1 to 5) in a disc at the leading end of each note, or L / R where the fingering has none' },
      { key: 'lessonBare', el: null, type: 'bool', default: true, url: 'lbare', label: 'Keyboard only', title: "The piano's case hidden, as #030's lesson mode: the keys, her and the lane" },
      { key: 'lessonRH', el: null, type: 'color', default: LESSON_COLORS.R, url: 'lrh', label: 'Right hand' },
      { key: 'lessonLH', el: null, type: 'color', default: LESSON_COLORS.L, url: 'llh', label: 'Left hand' },
    ],
  }
}

/**
 * Lesson mode on a page's main view. Adds the Lesson section to `settings` (before
 * settings.read, so a link's ?lesson=1 is read) and answers { active(), before(t, h), after() }:
 *
 *   const lessonMode = createLessonMode(settings, lesson, { camera, bokeh })
 *   ...
 *   const L = !stacked && lessonMode.before(t, viewportH)   // after the page placed its camera
 *   composer.render()
 *   if (L) lessonMode.after()
 *
 * before() lays out the lane for song time t; with a lesson camera it puts the camera there
 * and turns the depth of field off, and after() gives the page back its camera and bokeh, so
 * the director, orbit and stills carry on as if nothing was drawn.
 */
export function createLessonMode(settings, lesson, { camera, bokeh = null, available = true } = {}) {
  if (!settings.item('lesson')) settings.add(lessonSection({ available }))
  const S = settings
  const apply = () => {
    lesson.setOptions({ dir: S.get('lessonDir'), labels: S.get('lessonLabels') })
    lesson.setColors({ R: S.get('lessonRH'), L: S.get('lessonLH') })
  }
  apply()
  for (const k of ['lessonDir', 'lessonLabels', 'lessonRH', 'lessonLH']) S.subscribe(k, apply)
  // a camera brings its own tilt (the slider changes it after)
  S.subscribe('lessonCam', v => S.set('lessonTilt', tiltOf(v)))
  const saved = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 0, bokeh: false, moved: false }
  let drawn = false
  const api = {
    active: () => available && !!S.get('lesson'),
    before(t, viewportH = 600) {
      drawn = false
      if (!api.active()) return false
      const cam = S.get('lessonCam'), own = cam !== 'page'
      lesson.setTilt(+S.get('lessonTilt'))
      saved.moved = own
      if (own) {
        saved.pos.copy(camera.position); saved.quat.copy(camera.quaternion); saved.fov = camera.fov
        lesson.placeCamera(camera, cam)
        if (bokeh) { saved.bokeh = bokeh.enabled; bokeh.enabled = false }
      }
      lesson.update(t, viewportH)
      lesson.begin({ bare: !!S.get('lessonBare'), depth: !own })
      drawn = true
      return true
    },
    after() {
      if (!drawn) return
      lesson.end()
      if (saved.moved) {
        camera.position.copy(saved.pos); camera.quaternion.copy(saved.quat)
        if (camera.fov !== saved.fov) { camera.fov = saved.fov; camera.updateProjectionMatrix() }
        camera.updateMatrixWorld()
        if (bokeh) bokeh.enabled = saved.bokeh
      }
      drawn = false
    },
  }
  globalThis.__lesson = { mode: api, view: lesson }   // (for the tests)
  return api
}
