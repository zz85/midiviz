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
import { createLessonStudy } from './lesson-study.js'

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
// with the lane off there is nothing behind the keys to show: the same two views aim at the
// keys themselves, so the keyboard fills the picture's middle (above her head, as before)
export const LESSON_KEY_VIEWS = {
  first: { pos: [0, 150, 12], target: [0, 73, -7], fov: 40, tilt: 62 },
  top: { pos: [0, 178, -2], target: [0, 73, -9], fov: 34, tilt: 0 },
}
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
export function layoutLane(notes, t, dir = 'fall', { put, spark = () => {}, sparkLife = 0.9, lookahead = LOOKAHEAD } = {}) {
  const LOOKAHEAD = lookahead, speed = LANE_LEN / LOOKAHEAD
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

// Curl noise (Bridson, Hourihan and Nordenstam, SIGGRAPH 2007): the curl of a vector potential
// made of three simplex noise fields (Ashima Arts / Stefan Gustavson's snoise, MIT), so the flow
// has no sources or sinks and swirls without bunching. Each particle is integrated in the vertex
// shader from its birth to now in fixed steps, through a field that drifts with song time, so a
// frame depends on song time alone, as the rest of the lane does (a seek or an export draws it
// the same), with nothing kept from frame to frame.
const SNOISE = /* glsl */`
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }
  vec3 potential(vec3 p) { return vec3(snoise(p), snoise(p + vec3(31.416, -47.853, 12.793)), snoise(p + vec3(-23.4, 19.1, 61.7))); }
  vec3 curlNoise(vec3 p) {
    const float e = 0.1;
    vec3 dx = vec3(e, 0.0, 0.0), dy = vec3(0.0, e, 0.0), dz = vec3(0.0, 0.0, e);
    vec3 px0 = potential(p - dx), px1 = potential(p + dx);
    vec3 py0 = potential(p - dy), py1 = potential(p + dy);
    vec3 pz0 = potential(p - dz), pz1 = potential(p + dz);
    return vec3((py1.z - py0.z) - (pz1.y - pz0.y), (pz1.x - pz0.x) - (px1.z - px0.z), (px1.y - px0.y) - (py1.x - py0.x)) / (2.0 * e);
  }`

const CURL_MAX = 8000, CURL_STEPS = 8
function createCurlPlume() {
  const aBirth = new Float32Array(CURL_MAX * 4)    // x, y, z where it starts; the song time it is born
  const aSeed = new Float32Array(CURL_MAX * 4)     // r, g, b; a hash in 0..1
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CURL_MAX * 3), 3))
  const bA = new THREE.BufferAttribute(aBirth, 4).setUsage(THREE.DynamicDrawUsage)
  const sA = new THREE.BufferAttribute(aSeed, 4).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aBirth', bA); geo.setAttribute('aSeed', sA)
  geo.setDrawRange(0, 0)
  const material = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uScale: { value: 600 }, uRise: { value: 38 }, uStrength: { value: 26 }, uScaleN: { value: 0.035 }, uEvolve: { value: 0.25 }, uLife: { value: 2.2 }, uSize: { value: 1 }, uBright: { value: 1 } },
    vertexShader: /* glsl */`
      attribute vec4 aBirth; attribute vec4 aSeed;
      uniform float uT, uScale, uRise, uStrength, uScaleN, uEvolve, uLife, uSize;
      varying vec3 vC; varying float vA;
      ${SNOISE}
      void main() {
        float age = uT - aBirth.w, life = uLife * (0.6 + 0.8 * aSeed.w);
        if (age < 0.0 || age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        // up: the plume's own rise, with a kick at birth that eases off (the key's strike);
        // across: the curl of the noise field, which drifts with song time
        vec3 p = aBirth.xyz;
        float h = age / ${CURL_STEPS}.0, kick = 1.5 + 2.0 * fract(aSeed.w * 7.31);
        for (int i = 0; i < ${CURL_STEPS}; i++) {
          float tau = (float(i) + 0.5) * h;
          vec3 v = curlNoise(p * uScaleN + vec3(aSeed.w * 13.0, -(aBirth.w + tau) * uEvolve, 0.0)) * uStrength;
          v *= smoothstep(0.0, 0.35, tau);                       // straight up out of the key, then swirling
          v.y += uRise * (1.0 + kick * exp(-tau * 4.0));
          p += v * h;
        }
        float k = age / life;
        vA = smoothstep(0.0, 0.06, k) * (1.0 - smoothstep(0.45, 1.0, k));
        vC = mix(vec3(1.0), aSeed.rgb, smoothstep(0.0, 0.25, k));   // white-hot at the key, its hand's colour as it rises
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uScale * 0.55 * uSize * (1.0 - 0.5 * k) * (0.6 + 0.8 * fract(aSeed.w * 3.7)) / -mv.z, 1.0, 14.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uBright; varying vec3 vC; varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        float s = 1.0 - d * 2.0; gl_FragColor = vec4(vC * (1.2 + 1.8 * s) * uBright, s * s * vA); }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  })
  const points = new THREE.Points(geo, material)
  points.frustumCulled = false; points.renderOrder = 7
  return {
    points, material,
    /** the particles alive at song time t: a burst at each onset and a stream while it is held */
    update(notes, t, viewportH, { colorOf, keyX, y, z, opts } = {}) {
      material.uniforms.uT.value = t; material.uniforms.uScale.value = viewportH
      let n = 0
      if (notes?.length) {
        const life = opts.curlLife * 1.4, burst = opts.curlBurst, rate = opts.curlStream
        let lo = 0, hi = notes.length
        while (lo < hi) { const m = (lo + hi) >> 1; notes[m].time < t - life - 8 ? lo = m + 1 : hi = m }
        const add = (i, j, tb, x, c) => {
          if (n >= CURL_MAX || t - tb > life || tb > t) return
          const hh = hash(i * 977 + j, 9)
          aBirth[n * 4] = x + (hash(i * 977 + j, 10) - 0.5) * 1.8; aBirth[n * 4 + 1] = y; aBirth[n * 4 + 2] = z - hash(i * 977 + j, 11) * 1.5; aBirth[n * 4 + 3] = tb
          aSeed[n * 4] = c.r; aSeed[n * 4 + 1] = c.g; aSeed[n * 4 + 2] = c.b; aSeed[n * 4 + 3] = hh
          n++
        }
        for (let i = lo; i < notes.length && notes[i].time <= t && n < CURL_MAX; i++) {
          const nt = notes[i], end = nt.time + Math.max(nt.duration, 0.06)
          if (end < t - life) continue
          const c = colorOf(i), x = keyX(nt.midi), vel = nt.velocity ?? 0.7
          // the burst, spread over the first 60 ms of the note, louder notes more
          const k = Math.round(burst * (0.35 + vel))
          for (let j = 0; j < k; j++) add(i, j, nt.time + 0.06 * hash(i * 977 + j, 12), x, c)
          // the stream while the key is held
          if (rate > 0) {
            const dt = 1 / rate, stop = Math.min(end, t)
            for (let j = Math.max(1, Math.ceil((t - life - nt.time) / dt)); nt.time + j * dt < stop && n < CURL_MAX; j++) add(i, 1000 + j, nt.time + j * dt, x, c)
          }
        }
      }
      geo.setDrawRange(0, n)
      bA.needsUpdate = sA.needsUpdate = true
      return n
    },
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
  const opts = {
    dir: 'fall', labels: true, lookahead: LOOKAHEAD, width: 1, sparks: 1, halos: true, keyGlow: true,
    // the lit keys: the lane can be off (lit keys alone), each key's brightness, a dim preview
    // of the keys coming next, and the finger's number on each lit key
    lane: true, keyWhite: 0.9, keyBlack: 1.4, keyAhead: 0, keyAheadLevel: 0.35, keyFingers: 'auto', keyFingerSize: 1, keyHold: 0,
    // the curl-noise plume: particles rising from each key as it is pressed, and while it is held
    curl: true, curlBurst: 24, curlStream: 12, curlLife: 2.2, curlRise: 38, curlStrength: 26, curlScale: 0.035, curlEvolve: 0.25, curlSize: 1, curlBright: 1,
  }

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
      uLane: { value: LANE_LEN }, uAtlas: { value: atlas }, uGlyphs: { value: GLYPHS.length }, uLabels: { value: 1 }, uGlow: { value: 1 }, uOpacity: { value: 1 },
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
      uniform sampler2D uAtlas; uniform float uGlyphs, uLane, uLabels, uGlow, uOpacity;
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
        vec3 col = vCol * (0.85 + 0.35 * lead) * (1.0 + isOn * 1.6) * uGlow;
        col += (vCol * edge * 0.9 + vec3(1.0) * edge * 0.15) * uGlow;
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
        gl_FragColor = vec4(col, a * fade * vInfo.z * uOpacity);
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
  bed.name = 'lesson-bed'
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
  const SPARK_N = 8, SPARK_LIFE = 0.9, MAX_SPARKS = 4000
  // the finger's number on each lit key (with the lane off, the only place it shows): a white
  // digit with a dark rim on a disc in its hand's colour, one sprite per lit key from a pool
  const fingerTex = GLYPHS.map(ch => {
    const c = document.createElement('canvas'); c.width = c.height = 64
    const g = c.getContext('2d')
    g.fillStyle = '#fff'; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill()
    g.globalCompositeOperation = 'destination-out'; g.font = '800 40px -apple-system, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(ch, 32, 35)
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4
    return t
  })
  const fingerTexIn = GLYPHS.map(ch => {
    const c = document.createElement('canvas'); c.width = c.height = 64
    const g = c.getContext('2d')
    g.fillStyle = '#fff'; g.font = '800 40px -apple-system, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 32, 35)
    return new THREE.CanvasTexture(c)
  })
  const FINGER_POOL = 24, fingerSprites = []
  for (let i = 0; i < FINGER_POOL; i++) {
    const disc = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, toneMapped: false }))
    const digit = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, color: 0xffffff, toneMapped: false }))
    disc.renderOrder = 8; digit.renderOrder = 9; disc.visible = digit.visible = false
    group.add(disc, digit); fingerSprites.push([disc, digit])
  }
  const fingersShown = () => opts.keyFingers === 'on' || (opts.keyFingers === 'auto' && !opts.lane)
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
  const plume = createCurlPlume()
  group.add(plume.points)
  // what is drawn over her and what she hides: off, the lane draws over everything (the
  // lesson cameras, where her arms come in from below); on, the scene's depth hides it
  const depthMats = [noteMat, sMat, plume.material, lines.material, hitBar.material, ...[...halos.values()].map(s => s.material)]

  const _c = new THREE.Color(), hidden = [], glowSaved = []
  let notes = [], hands = null
  const handOf = i => hands?.[i]?.[0] || (notes[i].midi < 60 ? 'L' : 'R')
  const colorOf = i => handColor[handOf(i)] || handColor.R
  const fit = { key: '' }
  const _cam = new THREE.Vector3(), _tgt = new THREE.Vector3(), _P = new THREE.Vector3(), _aim = new THREE.Vector3()
  const api = {
    group,
    /** the song's notes (sorted by time) and the fingering's [hand, finger] per note */
    setNotes(ns, hf) { notes = ns || []; hands = hf || null; api.notes = notes; api.hands = hands },
    setColors({ R, L }) { if (R) handColor.R.set(R); if (L) handColor.L.set(L) },
    /** dir: one of LESSON_DIRS; labels: the hand or finger in each note */
    setOptions(o = {}) {
      for (const k of Object.keys(o)) if (o[k] != null && k in opts) opts[k] = o[k]
      noteMat.uniforms.uLabels.value = opts.labels ? 1 : 0
      if (o.glow != null) noteMat.uniforms.uGlow.value = +o.glow
      if (o.noteOpacity != null) noteMat.uniforms.uOpacity.value = +o.noteOpacity
      // the background under the lane: grey (a coloured bed of any opacity) or clear (none)
      if (o.bg != null) bed.visible = o.bg !== 'clear'
      if (o.bgColor) bed.material.color.set(o.bgColor)
      if (o.bgAlpha != null) bed.material.opacity = +o.bgAlpha
      if (o.lines != null) lines.visible = !!o.lines
      if (o.hitLine != null) hitBar.visible = !!o.hitLine
      // the lane off: no notes, bed, lines or hit line; the lit keys, halos and particles stay
      notesMesh.visible = pivot.visible = !!opts.lane
      if (!opts.lane) hitBar.visible = false
      else if (o.lane != null && o.hitLine == null) hitBar.visible = true
      plume.material.uniforms.uStrength.value = opts.curlStrength
      plume.material.uniforms.uScaleN.value = opts.curlScale
      plume.material.uniforms.uRise.value = opts.curlRise
      plume.material.uniforms.uEvolve.value = opts.curlEvolve
      plume.material.uniforms.uLife.value = opts.curlLife
      plume.material.uniforms.uSize.value = opts.curlSize
      plume.material.uniforms.uBright.value = opts.curlBright
    },
    opts,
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
      const LV = (!opts.lane && LESSON_KEY_VIEWS[name]) || LESSON_VIEWS[name] || LESSON_VIEWS.first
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
        sparkLife: SPARK_LIFE, lookahead: opts.lookahead,
        put(i, d0, d1, o) {
          if (n >= MAX_NOTES) return
          const nt = notes[i], c = colorOf(i)
          aRect.setXYZW(n, piano.keyX(nt.midi), (BLACK.has(nt.midi % 12) ? 1.35 : 2.1) * (o.width || 1) * opts.width, d0, d1)
          aCol.setXYZ(n, c.r, c.g, c.b)
          const f = hands?.[i]?.[1], glyph = f ? 1 + f : (handOf(i) === 'L' ? 0 : 1)
          aInfo.setXYZW(n, o.glyph ? glyph : -1, o.on ? 1 : 0, o.alpha, o.rising ? 1 : 0)
          n++
        },
        spark(i, t0, vel) {
          const nt = notes[i], c = colorOf(i), age = t - t0
          if (opts.sparks <= 0) return
          const k = Math.max(1, Math.round(SPARK_N * (0.4 + vel) * opts.sparks))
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
        for (let i = lo; i < notes.length && notes[i].time <= t; i++) if (notes[i].time + Math.max(notes[i].duration, 0.06, opts.keyHold) > t) on.set(notes[i].midi, colorOf(i))
        // what the keys show: each held key at full strength with its finger, and with a preview
        // the keys of the next keyAhead seconds, dimmer the further off (the nearest note of a key)
        const glow = new Map()
        for (let i = lo; i < notes.length && notes[i].time <= t; i++) {
          const nt = notes[i]
          if (on.has(nt.midi) && nt.time + Math.max(nt.duration, 0.06, opts.keyHold) > t) glow.set(nt.midi, { c: on.get(nt.midi), k: 1, i })
        }
        if (opts.keyAhead > 0) for (let i = lo; i < notes.length && notes[i].time <= t + opts.keyAhead; i++) {
          const nt = notes[i]
          if (nt.time <= t || glow.has(nt.midi)) continue
          glow.set(nt.midi, { c: colorOf(i), k: opts.keyAheadLevel * (1 - 0.6 * (nt.time - t) / opts.keyAhead), i, ahead: true })
        }
        api.glow = glow
        let fs = 0
        if (fingersShown()) for (const [m, g] of glow) {
          if (fs >= FINGER_POOL) break
          const f = hands?.[g.i]?.[1], glyph = f ? 1 + f : (handOf(g.i) === 'L' ? 0 : 1)
          const [disc, digit] = fingerSprites[fs++], black = BLACK.has(m % 12)
          // on the near part of the key, where the finger lands (white keys in front of the blacks)
          const z = black ? DIM.KEY_BACK + DIM.BLACK_L * 0.55 : DIM.KEY_BACK + DIM.WHITE_L - 3.2
          const y = DIM.KEY_TOP + (black ? DIM.BLACK_RISE : 0) + 1.4, s = 2.5 * opts.keyFingerSize
          for (const sp of [disc, digit]) { sp.position.set(piano.keyX(m), y, z); sp.scale.setScalar(s); sp.visible = true; sp.material.opacity = g.ahead ? Math.min(1, 0.35 + g.k) : 1 }
          const fresh = !disc.material.map
          disc.material.map = fingerTex[glyph]; disc.material.color.copy(g.c); digit.material.map = fingerTexIn[glyph]
          if (fresh) disc.material.needsUpdate = digit.material.needsUpdate = true
        }
        for (let j = fs; j < FINGER_POOL; j++) fingerSprites[j][0].visible = fingerSprites[j][1].visible = false
        api.fingers = fs
        api.laneShown = !!opts.lane
      }
      noteGeo.instanceCount = n
      aRect.needsUpdate = aCol.needsUpdate = aInfo.needsUpdate = true
      for (let j = ns; j < MAX_SPARKS; j++) sLife[j] = 0
      sGeo.setDrawRange(0, Math.max(1, ns))
      sGeo.attributes.position.needsUpdate = sGeo.attributes.life.needsUpdate = sGeo.attributes.color.needsUpdate = true
      for (const [m, s] of halos) {
        const c = opts.halos && on.get(m)
        if (c) s.material.color.copy(c)
        s.material.opacity = c ? 0.85 : 0
        s.visible = !!c
      }
      api.particles = opts.curl ? plume.update(notes, t, viewportH, { colorOf, keyX: piano.keyX, y: HIT_Y + 0.5, z: HIT_Z - 0.5, opts }) : plume.update(null, t, viewportH)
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
      for (const [m, g] of opts.keyGlow ? api.glow || [] : []) {
        const k = piano.keys.get(m); if (!k?.top?.emissive) continue
        glowSaved.push([k.top, k.top.emissive.getHex(), k.top.emissiveIntensity])
        k.top.emissive.copy(_c.copy(g.c)); k.top.emissiveIntensity = (k.black ? opts.keyBlack : opts.keyWhite) * g.k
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
      // (the main menu's checkbox, where the page has one: #032 and pathtrace/shell.js put it in the Camera menu)
      { key: 'lesson', el: 'lessonOn', type: 'bool', default: false, url: 'lesson', label: 'Lesson mode',
        title: "#030's lesson mode: notes in each hand's colour travel down a lane onto the keys she plays, with the finger numbers on them, lit keys and particles" },
      { key: 'lessonCam', el: null, type: 'select', default: 'first', url: 'lcam', label: 'Camera', options: LESSON_CAMS,
        title: "First person: just in front of her face, as she sees the keys, the lane standing up behind them. From above: high over the keys, the lane flat. The page's camera: the director or the view chosen, the lane drawn behind her" },
      { key: 'lessonDir', el: null, type: 'select', default: 'fall', url: 'ldir', label: 'Notes', options: LESSON_DIRS,
        title: 'Falling: notes travel toward the keys and land when they sound. Rising: notes grow out of the key as it is played and float away. Both: falling notes, and a faint copy rises from the key once played. Phased: the direction flips every few seconds of the song. Random: each note picks a direction. Fountain: a note rises from its key as it is played, slows, and falls back onto the same key' },
      { key: 'lessonTilt', el: null, type: 'range', min: 0, max: 90, step: 1, default: tiltOf('first'), base: s => tiltOf(s.lessonCam), url: 'ltilt', label: 'Lane tilt', format: v => `${Math.round(v)}°`,
        title: "How far the lane rises behind the keys, about the line where the notes land: 0° flat on the piano, 62° nearly upright (#030's First Person), 90° a wall. Picking a camera sets its own angle" },
      { key: 'lessonAhead', el: null, type: 'range', min: 1, max: 6, step: 0.1, default: LOOKAHEAD, url: 'lahead', label: 'Seconds shown', format: v => `${(+v).toFixed(1)} s`,
        title: 'How far ahead the lane shows the notes: fewer seconds, faster notes' },
      { key: 'lessonAutoPause', el: null, type: 'bool', default: false, url: 'lautopause', label: 'Pause at each chord',
        title: 'Stop on every onset group so its lit keys and finger numbers can be studied; Resume continues to the next chord' },
      { key: 'lessonLabels', el: null, type: 'bool', default: true, url: 'llabels', label: 'Finger numbers', title: 'The finger (1 to 5) in a disc at the leading end of each note, or L / R where the fingering has none' },
      { key: 'lessonBare', el: null, type: 'bool', default: true, url: 'lbare', label: 'Keyboard only', title: "The piano's case hidden, as #030's lesson mode: the keys, her and the lane" },
      { key: 'lessonBg', el: null, type: 'select', default: 'grey', url: 'lbg', label: 'Background', options: [['grey', 'Grey bed under the lane'], ['clear', 'Transparent (the stage shows through)']],
        title: 'Under the notes: a bed of its own colour and opacity, or nothing, so the stage, the lid and the hall show between them' },
      { key: 'lessonBgColor', el: null, type: 'color', default: '#050505', url: 'lbgcol', label: 'Bed colour', when: s => s.lessonBg !== 'clear' },
      { key: 'lessonBgAlpha', el: null, type: 'range', min: 0, max: 1, step: 0.01, default: 0.88, url: 'lbga', label: 'Bed opacity', when: s => s.lessonBg !== 'clear', format: v => `${Math.round(v * 100)} %` },
      { key: 'lessonLines', el: null, type: 'bool', default: true, url: 'llines', label: 'Octave lines', title: 'A faint line on the lane at each C' },
      { key: 'lessonHit', el: null, type: 'bool', default: true, url: 'lhit', label: 'Hit line', title: 'The glowing bar where the notes land' },
      { key: 'lessonWidth', el: null, type: 'range', min: 0.4, max: 1.6, step: 0.05, default: 1, url: 'lwidth', label: 'Note width', format: v => `${(+v).toFixed(2)}x` },
      { key: 'lessonGlow', el: null, type: 'range', min: 0.3, max: 2.5, step: 0.05, default: 1, url: 'lglow', label: 'Note brightness', format: v => `${(+v).toFixed(2)}x`, title: 'How bright the notes are (with Bloom on, the brighter they glow)' },
      { key: 'lessonNoteAlpha', el: null, type: 'range', min: 0.1, max: 1, step: 0.01, default: 1, url: 'lnalpha', label: 'Note opacity', format: v => `${Math.round(v * 100)} %` },
      { key: 'lessonKeyGlow', el: null, type: 'bool', default: true, url: 'lkeys', label: 'Lit keys', title: "The keys she holds lit in their hand's colour" },
      { key: 'lessonHalos', el: null, type: 'bool', default: true, url: 'lhalo', label: 'Halos', title: 'A glow on the hit line over each sounding key' },
      { key: 'lessonRH', el: null, type: 'color', default: LESSON_COLORS.R, url: 'lrh', label: 'Right hand' },
      { key: 'lessonLH', el: null, type: 'color', default: LESSON_COLORS.L, url: 'llh', label: 'Left hand' },
    ],
  }
}

/**
 * The lit keys, in the studio (advanced): the lane off for lit keys alone, how bright the keys
 * are, a dim preview of the keys coming next, a least time a key stays lit, and the finger's
 * number on each lit key.
 */
export function lessonKeysSection({ available = true } = {}) {
  const lit = s => s.lessonKeyGlow
  return {
    id: 'lessonKeys', label: 'Lesson keys', when: () => available, items: [
      { key: 'lessonLane', el: null, type: 'bool', default: true, url: 'llane', label: 'Falling notes',
        title: 'Off: no lane, no notes, no hit line; the keys light up as they are played (with their finger numbers on them), the halos and particles as set' },
      { key: 'lessonKeyFingers', el: null, type: 'select', default: 'auto', url: 'lkfing', label: 'Fingers on the keys', when: lit,
        options: [['auto', 'With the lane off'], ['on', 'Always'], ['off', 'Never']], title: "The finger (1 to 5) in a disc of its hand's colour on each lit key" },
      { key: 'lessonKeyFingerSize', el: null, type: 'range', min: 0.5, max: 2.5, step: 0.05, default: 1, url: 'lkfsize', label: 'Finger label size', when: s => lit(s) && s.lessonKeyFingers !== 'off', format: v => `${(+v).toFixed(2)}x` },
      { key: 'lessonKeyWhite', el: null, type: 'range', min: 0, max: 3, step: 0.05, default: 0.9, url: 'lkwhite', label: 'White key glow', when: lit, format: v => `${(+v).toFixed(2)}` },
      { key: 'lessonKeyBlack', el: null, type: 'range', min: 0, max: 4, step: 0.05, default: 1.4, url: 'lkblack', label: 'Black key glow', when: lit, format: v => `${(+v).toFixed(2)}` },
      { key: 'lessonKeyAhead', el: null, type: 'range', min: 0, max: 3, step: 0.05, default: 0, url: 'lkahead', label: 'Show next keys', when: lit, format: v => +v ? `${(+v).toFixed(2)} s ahead` : 'off',
        title: 'Light the keys of the notes coming in the next seconds, dimly (dimmer the further off), with their fingers: what to play next, without the falling notes' },
      { key: 'lessonKeyAheadLevel', el: null, type: 'range', min: 0.05, max: 1, step: 0.01, default: 0.35, url: 'lkalevel', label: 'Next keys brightness', when: s => lit(s) && +s.lessonKeyAhead > 0, format: v => `${Math.round(v * 100)} %` },
      { key: 'lessonKeyHold', el: null, type: 'range', min: 0, max: 1, step: 0.01, default: 0, url: 'lkhold', label: 'Keep lit at least', when: lit, format: v => +v ? `${Math.round(v * 1000)} ms` : 'as played',
        title: 'A short note keeps its key lit this long, so a quick staccato note is seen' },
    ],
  }
}

/** The particles: #030's sparks, and a plume of curl noise rising from each key she presses. */
export function lessonFxSection({ available = true } = {}) {
  const on = s => s.lessonCurl
  const x2 = v => `${(+v).toFixed(2)}x`
  return {
    id: 'lessonFx', label: 'Lesson particles', when: () => available, items: [
      { key: 'lessonSparks', el: null, type: 'range', min: 0, max: 4, step: 0.05, default: 1, url: 'lsparks', label: 'Sparks', format: x2,
        title: "#030's sparks from where a note lands, thrown up and falling back: how many (0: none)" },
      { key: 'lessonCurl', el: null, type: 'bool', default: true, url: 'lcurl', label: 'Curl plume',
        title: "Particles rising straight up from each key as it is pressed, swirled by curl noise (the curl of a noise field, so they swirl without bunching); white at the key, its hand's colour as they rise" },
      { key: 'lessonCurlBurst', el: null, type: 'range', min: 0, max: 120, step: 1, default: 24, url: 'lcburst', label: 'Burst', when: on, title: 'Particles at each key stroke (louder notes more)' },
      { key: 'lessonCurlStream', el: null, type: 'range', min: 0, max: 80, step: 1, default: 12, url: 'lcstream', label: 'Stream', when: on, format: v => `${v}/s`, title: 'Particles a second while a key is held' },
      { key: 'lessonCurlRise', el: null, type: 'range', min: 0, max: 150, step: 1, default: 38, url: 'lcrise', label: 'Rise speed', when: on, format: v => `${v} cm/s` },
      { key: 'lessonCurlStrength', el: null, type: 'range', min: 0, max: 120, step: 1, default: 26, url: 'lcstr', label: 'Curl strength', when: on, format: v => `${v} cm/s`, title: 'How hard the noise swirls them: 0 rises in straight lines' },
      { key: 'lessonCurlScale', el: null, type: 'range', min: 0.005, max: 0.2, step: 0.001, default: 0.035, url: 'lcscale', label: 'Curl scale', when: on, format: v => `${Math.round(1 / v)} cm eddies`, title: 'The size of the eddies: smaller values, larger swirls' },
      { key: 'lessonCurlEvolve', el: null, type: 'range', min: 0, max: 2, step: 0.01, default: 0.25, url: 'lcevolve', label: 'Turbulence drift', when: on, format: x2, title: 'How fast the eddies change over the song (0: a still field, every plume follows the same paths)' },
      { key: 'lessonCurlLife', el: null, type: 'range', min: 0.3, max: 6, step: 0.1, default: 2.2, url: 'lclife', label: 'Lifetime', when: on, format: v => `${(+v).toFixed(1)} s` },
      { key: 'lessonCurlSize', el: null, type: 'range', min: 0.2, max: 4, step: 0.05, default: 1, url: 'lcsize', label: 'Size', when: on, format: x2 },
      { key: 'lessonCurlBright', el: null, type: 'range', min: 0.1, max: 3, step: 0.05, default: 1, url: 'lcbright', label: 'Brightness', when: on, format: x2 },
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
export function createLessonMode(settings, lesson, { camera, bokeh = null, available = true, transport = null } = {}) {
  if (!settings.item('lesson')) settings.add(lessonSection({ available }))
  if (!settings.item('lessonLane')) settings.add(lessonKeysSection({ available }))
  if (!settings.item('lessonCurl')) settings.add(lessonFxSection({ available }))
  const S = settings
  const keys = [...lessonSection().items, ...lessonKeysSection().items, ...lessonFxSection().items].map(it => it.key)
  const apply = () => {
    lesson.setOptions({
      dir: S.get('lessonDir'), labels: S.get('lessonLabels'), lookahead: +S.get('lessonAhead'),
      bg: S.get('lessonBg'), bgColor: S.get('lessonBgColor'), bgAlpha: +S.get('lessonBgAlpha'), lines: S.get('lessonLines'), hitLine: S.get('lessonHit'),
      width: +S.get('lessonWidth'), glow: +S.get('lessonGlow'), noteOpacity: +S.get('lessonNoteAlpha'), keyGlow: S.get('lessonKeyGlow'), halos: S.get('lessonHalos'),
      lane: S.get('lessonLane'), keyFingers: S.get('lessonKeyFingers'), keyFingerSize: +S.get('lessonKeyFingerSize'), keyWhite: +S.get('lessonKeyWhite'), keyBlack: +S.get('lessonKeyBlack'),
      keyAhead: +S.get('lessonKeyAhead'), keyAheadLevel: +S.get('lessonKeyAheadLevel'), keyHold: +S.get('lessonKeyHold'),
      sparks: +S.get('lessonSparks'), curl: S.get('lessonCurl'), curlBurst: +S.get('lessonCurlBurst'), curlStream: +S.get('lessonCurlStream'),
      curlRise: +S.get('lessonCurlRise'), curlStrength: +S.get('lessonCurlStrength'), curlScale: +S.get('lessonCurlScale'), curlEvolve: +S.get('lessonCurlEvolve'),
      curlLife: +S.get('lessonCurlLife'), curlSize: +S.get('lessonCurlSize'), curlBright: +S.get('lessonCurlBright'),
    })
    lesson.setColors({ R: S.get('lessonRH'), L: S.get('lessonLH') })
  }
  apply()
  for (const k of keys) if (k !== 'lesson' && k !== 'lessonCam' && k !== 'lessonTilt' && k !== 'lessonBare') S.subscribe(k, apply)
  // a camera brings its own tilt (the slider changes it after)
  S.subscribe('lessonCam', v => S.set('lessonTilt', tiltOf(v)))
  const saved = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 0, bokeh: false, moved: false }
  let drawn = false
  const api = {
    active: () => available && !!S.get('lesson'),
    before(t, viewportH = 600) {
      drawn = false
      api.study?.update(t)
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
  api.study = createLessonStudy(S, lesson, transport, { active: api.active })
  globalThis.__lesson = { mode: api, view: lesson }   // (for the tests)
  return api
}

/**
 * The Lesson pill's menu: the controls a student needs, bound both ways to the
 * settings store (the studio's Lesson folder keeps the rest). `root` is the
 * menu element; the page's own `lessonOn` checkbox, if inside it, stays bound
 * by the store as before.
 */
export function fillLessonMenu(settings, root) {
  if (!root || typeof document === 'undefined') return
  const S = settings
  const add = html => { root.insertAdjacentHTML('beforeend', html); return root.lastElementChild }
  const sel = (key, label, options, title = '') => {
    const f = add(`<div class="field" title="${title}"><label>${label}</label><select></select></div>`), s = f.querySelector('select')
    for (const [v, l] of options) s.add(new Option(l, v))
    s.value = S.get(key); s.onchange = () => S.set(key, s.value)
    S.subscribe(key, v => { s.value = v })
  }
  const chk = (key, label, title = '') => {
    const f = add(`<label class="chk" title="${title}"><input type="checkbox"> ${label}</label>`), c = f.querySelector('input')
    c.checked = !!S.get(key); c.onchange = () => S.set(key, c.checked)
    S.subscribe(key, v => { c.checked = !!v })
  }
  const range = (key, label, min, max, step, fmt) => {
    const f = add(`<div class="field"><label>${label} <span class="val"></span></label><input type="range" min="${min}" max="${max}" step="${step}"></div>`)
    const r = f.querySelector('input'), v = f.querySelector('.val'), show = () => { v.textContent = fmt(+r.value) }
    r.value = S.get(key); show(); r.oninput = () => { S.set(key, +r.value); show() }
    S.subscribe(key, x => { r.value = x; show() })
  }
  sel('lessonCam', 'View', [['top', 'From above (flat lane)'], ['first', 'First person (upright lane)'], ['page', "The page's camera"]], 'Top down over the keys, or as she sees them')
  sel('lessonDir', 'Notes', LESSON_DIRS)
  range('lessonAhead', 'Seconds shown', 1, 6, 0.1, v => `${v.toFixed(1)} s`)
  add('<div class="sect">Study</div>')
  chk('lessonAutoPause', 'Pause at each chord', 'Stop on every chord so its lit keys and finger numbers can be studied; Resume goes on to the next')
  chk('lessonLane', 'Falling notes', 'Off: lit keys alone, each with its finger number on it')
  chk('lessonLabels', 'Finger numbers')
  chk('lessonKeyGlow', 'Lit keys')
  chk('lessonBare', 'Keyboard only (case hidden)')
  add('<div class="hint" style="padding:4px 12px 8px;color:#888;font-size:11px">Colours, particles and the rest: the studio\'s Lesson folders (` key)</div>')
}
