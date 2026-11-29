// Candle flames for the candlelit chamber (pathtrace/candle-chamber.js): a
// camera-facing card for each flame, drawn by one of three looks:
//
//   shader    the flame drawn each frame by a fragment shader: a teardrop with
//             the bands of a real one (a blue base, the dark zone over the wick,
//             a white-hot core, yellow, an orange tip), its edge licked by noise
//             rising through it, more towards the tip (the default)
//   flipbook  the same cards playing a looping flipbook: candles/flame-flipbook.js's
//             (drawn once, with more turbulence than a shader can afford for 300
//             flames), or a filmed one in the same layout from ?flipbook=
//   classic   the small flame-coloured ellipsoids the chamber had before (and the
//             only look on the WebGPU renderer, whose node materials have no GLSL)
//
// What moves them, in every look: each flame's own flicker, from smooth noise
// (it never repeats as a sum of sines does), and draughts that cross the room
// now and then, leaning and stirring the candles they pass, a group at a time.
// The card bends with the lean (it has six rows), so the base stays on the wick.
//
// The path tracers (pathtrace/snapshot.js) don't draw a shader: they take the
// small ellipsoids instead, kept for them alone (`traceOnly`, colorWrite off),
// as emitters at each flame, flickering with it.
//
//   const F = createCandleFlames(THREE, { count, mode, gpu, lowQuality })
//   F.place(i, x, top, z, width, height)    // the wick's top (wax top), the flame's width and height, in cm
//   F.done()                                // after placing them all
//   F.group                                 // add it to the set
//   F.update(time)                          // each frame; F.flicker[i]: each flame's brightness, 1 at rest
//   F.setMode('flipbook')                   // live
//   F.setSize(1.3); F.setBrightness(1.5)    // 1 as made; DEFAULTS are what the chamber starts with
//
// URL: ?flames=shader|flipbook|classic, ?flipbook=<atlas url>&fbgrid=8x8&fbframes=64&fbfps=24

import { drawFlipbook } from './flame-flipbook.js'

export const FLAME_MODES = ['shader', 'flipbook', 'classic']
// what the chamber starts with: a little larger and brighter than first made (1 and 1),
// which read too small against the room on the wide shots
export const DEFAULTS = { size: 1.3, brightness: 1.5 }

const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()

// 1D smooth value noise for the CPU side, -1..1
const h1 = n => { let h = Math.imul(n | 0, 374761393) ^ 0x9e3779b9; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295 * 2 - 1 }
const noise1 = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return h1(i) + (h1(i + 1) - h1(i)) * u }

// The card: x across (-1..1 of its half width), y up (0 the wick, 1 its top)
const CARD = { width: 2.5, height: 1.3, base: 0.06 }   // (in flame widths and heights; the flame's wick sits CARD.base up the card)

const VERT = /* glsl */`
  attribute vec3 aBase; attribute vec2 aSize; attribute vec2 aSeed; attribute vec4 aMotion;
  uniform float uSize;
  varying vec2 vUv; varying vec2 vSeed; varying float vFlick;
  void main() {
    vec3 c = (modelMatrix * vec4(aBase, 1.0)).xyz;
    vec3 toCam = cameraPosition - c; toCam.y = 0.0;
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam) + vec3(1e-5, 0.0, 0.0));
    float h = uSize * aSize.y * (1.0 + aMotion.x), w = uSize * aSize.x * (1.0 - 0.35 * aMotion.x);
    float qw = w * ${CARD.width.toFixed(2)}, qh = h * ${CARD.height.toFixed(2)};
    float y = position.y;   // 0..1 up the card
    // the lean: the tip's offset, in the set's own frame, bending the card as it goes up
    vec3 lean = mat3(modelMatrix) * vec3(aMotion.y, 0.0, aMotion.z) * uSize;
    float k = max(0.0, (y - ${CARD.base.toFixed(2)}) / (1.0 - ${CARD.base.toFixed(2)}));
    vec3 p = c + right * position.x * qw + vec3(0.0, (y - ${CARD.base.toFixed(2)}) * qh, 0.0) + lean * k * k;
    vUv = vec2(position.x * 2.0, y); vSeed = aSeed; vFlick = aMotion.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`

const COMMON = /* glsl */`
  uniform float uTime; uniform float uIntensity;
  varying vec2 vUv; varying vec2 vSeed; varying float vFlick;
  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
`

const SHADER_FRAG = /* glsl */`
  ${COMMON}
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z) * 2.0 - 1.0;
  }
  float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int o = 0; o < OCTAVES; o++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
  void main() {
    float x = vUv.x, y = vUv.y;
    float yn = max(0.0, (y - ${CARD.base.toFixed(2)}) / (1.0 - ${CARD.base.toFixed(2)})) / 0.82;
    float t = uTime * (0.8 + 0.4 * vSeed.y) + vSeed.x * 10.0;
    // noise rising through the flame, stronger towards the tip
    float warp = fbm(vec3(x * 1.7 + vSeed.x * 7.0, yn * 3.2 - t * 1.6, t * 0.35)) * 0.16 * pow(yn, 1.4);
    float xs = x - warp;
    float r = 0.4 * pow(min(1.0, yn / 0.3), 0.5) * pow(max(0.0, 1.0 - yn), 0.62) * (1.05 - 0.25 * yn);
    if (r <= 0.0) discard;
    float d = abs(xs) / max(1e-4, r);
    float body = smoothstep(1.0, 0.62, d);
    float lum = 1.35 * body * smoothstep(0.1, 0.3, yn) * (1.0 - 0.65 * smoothstep(0.72, 1.02, yn));
    // the bands: white in the core, yellow, orange as it cools to the tip
    float hot = clamp(1.35 - yn * 1.25, 0.0, 1.0) * min(1.0, 0.25 + 1.1 * (1.0 - d));
    vec3 col = vec3(1.0, 0.45 + 0.52 * hot, 0.10 + 0.72 * hot * hot) * lum;
    // the blue base: a thin shell round the bottom
    float shell = smoothstep(1.25, 0.95, d) * smoothstep(0.45, 0.85, d) * (1.0 - smoothstep(0.04, 0.22, yn)) * smoothstep(-0.02, 0.04, yn);
    col += vec3(0.05, 0.09, 0.42) * shell;
    // the dark zone over the wick
    float dark = (1.0 - smoothstep(0.0, 0.45, d)) * smoothstep(0.0, 0.06, yn) * (1.0 - smoothstep(0.1, 0.24, yn));
    col *= 1.0 - vec3(0.7, 0.75, 0.4) * dark;
    col = toLinear(min(col, vec3(1.0)));
    if (max(col.r, max(col.g, col.b)) < 0.002) discard;
    gl_FragColor = vec4(col * uIntensity * vFlick, 1.0);
  }`

const FLIPBOOK_FRAG = /* glsl */`
  ${COMMON}
  uniform sampler2D uAtlas; uniform vec3 uGrid;   // cols, rows, frames
  uniform float uFps;
  vec3 frameAt(float f, vec2 uv) {
    float col = mod(f, uGrid.x), row = floor(f / uGrid.x);
    return texture2D(uAtlas, vec2((col + uv.x) / uGrid.x, (row + 1.0 - uv.y) / uGrid.y)).rgb;
  }
  void main() {
    // the card is wider than a flame; the atlas cell holds the flame as the card does (flame-flipbook.js: x -1..1, wick 6% up)
    vec2 uv = vec2(vUv.x * 0.5 + 0.5, vUv.y);
    if (uv.y > 0.999) discard;
    float t = uTime * uFps * (0.85 + 0.3 * vSeed.y) + vSeed.x * uGrid.z;
    float f0 = mod(floor(t), uGrid.z), f1 = mod(f0 + 1.0, uGrid.z);
    vec3 col = mix(frameAt(f0, uv), frameAt(f1, uv), fract(t));
    col = toLinear(col);
    if (max(col.r, max(col.g, col.b)) < 0.002) discard;
    gl_FragColor = vec4(col * uIntensity * vFlick, 1.0);
  }`

let builtInAtlas = null
function flipbookTexture(THREE) {
  const url = params.get('flipbook')
  if (url) {
    const [cols, rows] = (params.get('fbgrid') || '8x8').split('x').map(Number)
    const tex = new THREE.TextureLoader().load(url)
    tex.flipY = false; tex.colorSpace = THREE.NoColorSpace
    return { tex, cols, rows, frames: +(params.get('fbframes') || cols * rows), fps: +(params.get('fbfps') || 24) }
  }
  if (!builtInAtlas) {
    const book = drawFlipbook()
    const tex = new THREE.DataTexture(book.data, book.cols * book.width, book.rows * book.height, THREE.RGBAFormat)
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true
    builtInAtlas = { tex, cols: book.cols, rows: book.rows, frames: book.frames, fps: 20 }
  }
  return builtInAtlas
}

export function createCandleFlames(THREE, { count, mode = null, gpu = false, lowQuality = false, seed = 11 } = {}) {
  const group = new THREE.Group(); group.name = 'candle-flames'
  let state = seed
  const random = () => (state = state * 16807 % 2147483647) / 2147483647
  // per flame: [x, top, z, width, height]
  const place = new Float32Array(count * 5)
  const phase = Float32Array.from({ length: count }, () => random()), rate = Float32Array.from({ length: count }, () => random())
  const flicker = new Float32Array(count).fill(1)

  // the classic ellipsoids, also the path tracers' emitters
  const core = new THREE.InstancedMesh(new THREE.SphereGeometry(0.75, 7, 5), new THREE.MeshBasicMaterial({ color: 0xffbd61, toneMapped: false }), count)
  core.name = 'candle-flame-cores'; core.renderOrder = 4; core.castShadow = false
  group.add(core)

  // the cards: one instanced quad of six rows
  const plane = new THREE.PlaneGeometry(1, 1, 1, 6); plane.translate(0, 0.5, 0)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.index = plane.index; geometry.setAttribute('position', plane.attributes.position)
  const aBase = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3)
  const aSize = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
  const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
  const aMotion = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4); aMotion.setUsage(THREE.DynamicDrawUsage)
  for (const [n, a] of Object.entries({ aBase, aSize, aSeed, aMotion })) geometry.setAttribute(n, a)
  geometry.instanceCount = count
  const uniforms = { uTime: { value: 0 }, uIntensity: { value: 1.25 * DEFAULTS.brightness }, uSize: { value: DEFAULTS.size } }
  const blend = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }
  const materials = {
    shader: () => new THREE.ShaderMaterial({ name: 'candle-flames-shader', uniforms, vertexShader: VERT, fragmentShader: SHADER_FRAG, defines: { OCTAVES: lowQuality ? 2 : 3 }, ...blend }),
    flipbook: () => {
      const fb = flipbookTexture(THREE)
      return new THREE.ShaderMaterial({ name: 'candle-flames-flipbook', vertexShader: VERT, fragmentShader: FLIPBOOK_FRAG, ...blend,
        uniforms: { ...uniforms, uAtlas: { value: fb.tex }, uGrid: { value: new THREE.Vector3(fb.cols, fb.rows, fb.frames) }, uFps: { value: fb.fps } } })
    },
  }
  const made = {}
  const cards = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  cards.name = 'candle-flame-cards'; cards.frustumCulled = false; cards.renderOrder = 4
  group.add(cards)

  let current = null
  function setMode(m) {
    if (!FLAME_MODES.includes(m) || gpu) m = gpu ? 'classic' : 'shader'
    current = m
    const classic = m === 'classic'
    cards.visible = !classic
    if (!classic) { made[m] ??= materials[m](); cards.material = made[m] }
    // (the ellipsoids: seen in the classic look, otherwise kept for the path tracers alone)
    Object.assign(core.material, { colorWrite: classic, depthWrite: classic }); core.material.userData.traceOnly = !classic
    core.material.needsUpdate = true
    return m
  }
  setMode(mode ?? params.get('flames') ?? 'shader')
  core.material.color.multiplyScalar(DEFAULTS.brightness)

  // draughts: fronts that cross the room now and then, each its own way
  const draughts = Array.from({ length: 3 }, (_, i) => {
    const a = random() * Math.PI * 2
    return { dx: Math.cos(a), dz: Math.sin(a), period: 9 + 7 * random() + 4 * i, start: random() * 20, speed: 70 + 60 * random(), width: 90 + 80 * random(), strength: 0.6 + 0.5 * random() }
  })
  const draughtAt = (x, z, time, out) => {
    out[0] = out[1] = out[2] = 0
    for (const d of draughts) {
      const t = (time + d.start) % (d.period + 1200 / d.speed), front = -600 + t * d.speed   // (it crosses some 12 m, then waits)
      const s = x * d.dx + z * d.dz - front, e = d.strength * Math.exp(-s * s / (2 * d.width * d.width))
      out[0] += e * d.dx; out[1] += e * d.dz; out[2] += e
    }
    return out
  }

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), g = [0, 0, 0]
  const api = {
    group, core, cards, flicker,
    get mode() { return current },
    /** where flame i stands: its wick's top, its width and height (cm, in the set's frame) */
    at: i => ({ x: place[i * 5], top: place[i * 5 + 1], z: place[i * 5 + 2], width: place[i * 5 + 3], height: place[i * 5 + 4] }),
    setMode,
    /** the flames' size and brightness, 1 as they were made; the path tracers' cores follow both */
    get size() { return uniforms.uSize.value },
    get brightness() { return uniforms.uIntensity.value / 1.25 },
    setSize(k) { uniforms.uSize.value = Math.max(0.2, +k || 1); api.update(uniforms.uTime.value) },
    setBrightness(k) { k = Math.max(0, +k || 0); uniforms.uIntensity.value = 1.25 * k; core.material.color.setHex(0xffbd61).multiplyScalar(k) },
    place(i, x, top, z, width, height) {
      place.set([x, top, z, width, height], i * 5)
      aBase.setXYZ(i, x, top + 0.15, z); aSize.setXY(i, width, height); aSeed.setXY(i, phase[i], rate[i])
    },
    done() {
      aBase.needsUpdate = aSize.needsUpdate = aSeed.needsUpdate = true
      api.update(0)
    },
    update(time) {
      uniforms.uTime.value = time
      for (let i = 0; i < count; i++) {
        const o = i * 5, x = place[o], top = place[o + 1], z = place[o + 2], w = place[o + 3], h = place[o + 4]
        const r = 0.8 + 0.5 * rate[i], ph = phase[i] * 100
        draughtAt(x, z, time, g)
        const stir = g[2]
        // its own flicker: a slow breath, a quick shiver, stronger in a draught
        const f = 0.05 * noise1(time * 1.3 * r + ph) + (0.025 + 0.09 * stir) * noise1(time * 7 * r + ph + 50) + 0.05 * stir * noise1(time * 15 * r + ph + 90)
        // the lean: a little of its own, and the draught's push, a tip's offset in cm
        const lx = h * (0.05 * noise1(time * 0.7 * r + ph + 20) + 0.28 * g[0] + 0.05 * stir * noise1(time * 5 + ph))
        const lz = h * (0.05 * noise1(time * 0.7 * r + ph + 40) + 0.28 * g[1])
        const shrink = -0.12 * stir   // (a draught shortens the flame)
        flicker[i] = 1 + 1.6 * f - 0.3 * stir * Math.max(0, -noise1(time * 9 + ph))
        aMotion.setXYZW(i, f + shrink, lx, lz, Math.max(0.3, flicker[i]))
        // the ellipsoid where the flame's middle is
        const k = uniforms.uSize.value, hh = k * h * (1 + f + shrink), ww = k * w
        v.set(x + k * lx * 0.3, top + 0.15 + hh * 0.42, z + k * lz * 0.3)
        sc.set(ww * 0.5 * (1 - 0.35 * f), hh * 0.5, ww * 0.5 * (1 - 0.35 * f))
        core.setMatrixAt(i, m4.compose(v, q, sc.divideScalar(0.75)))
      }
      aMotion.needsUpdate = true; core.instanceMatrix.needsUpdate = true
    },
  }
  return api
}

/**
 * A candle's wax that glows near its flame, as light through wax does: an
 * InstancedMesh's material, patched. `aGlow` (an instance attribute it adds) is
 * each candle's flame's brightness, written each frame. The top is a melt pool
 * inside a raised rim, some 3 mm deep whatever the candle's height.
 */
export function waxCandles(THREE, count, { color = 0xf1cda0 } = {}) {
  // the profile, as (radius, y) on a unit candle, and the top's depth below its rim in cm (-1: the body)
  const prof = [[0, -0.5, -1], [0.92, -0.5, -1], [0.9, 0, -1], [0.87, 0.5, 0.25], [0.85, 0.5, 0], [0.76, 0.5, 0.12], [0.5, 0.5, 0.3], [0.0001, 0.5, 0.34]]
  const segments = 10
  const geometry = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), segments)
  const drop = new Float32Array(geometry.attributes.position.count)
  for (let s = 0; s <= segments; s++) for (let j = 0; j < prof.length; j++) drop[s * prof.length + j] = prof[j][2]
  geometry.setAttribute('aDrop', new THREE.BufferAttribute(drop, 1))
  const aGlow = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1); aGlow.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('aGlow', aGlow)
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62 })
  const glow = { value: 2.6 }
  material.onBeforeCompile = shader => {
    shader.uniforms.uWaxGlow = glow
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aDrop; attribute float aGlow; varying float vDepth; varying float vGlow;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float hInst = length(instanceMatrix[1].xyz);
        if (aDrop >= 0.0) transformed.y = 0.5 - aDrop / hInst;
        vDepth = aDrop >= 0.0 ? aDrop * 0.5 : (0.5 - transformed.y) * hInst;
        vGlow = aGlow;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWaxGlow; varying float vDepth; varying float vGlow;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += uWaxGlow * vGlow * vec3(1.0, 0.42, 0.12) * (0.9 * exp(-vDepth / 1.1) + 0.12 * exp(-vDepth / 5.0));`)
  }
  material.customProgramCacheKey = () => 'candle-wax-glow'
  const wax = new THREE.InstancedMesh(geometry, material, count)
  wax.name = 'candle-wax'
  const base = new THREE.Color(color)
  return { wax, aGlow, glow, tint: (i, random) => wax.setColorAt(i, base.clone().offsetHSL(0.012 * (random() - 0.5), 0.12 * (random() - 0.5), 0.06 * (random() - 0.6))) }
}

/** The wicks: short dark threads standing in each melt pool, a little bent. */
export function wicks(THREE, count) {
  const g = new THREE.CylinderGeometry(0.06, 0.09, 1, 5); g.translate(0, 0.5, 0)
  const mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0x120a06 }), count)
  mesh.name = 'candle-wicks'; mesh.renderOrder = 3
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler()
  return { mesh, place(i, x, top, z, random) {
    e.set(0.25 * (random() - 0.5), random() * 6.28, 0.25 * (random() - 0.5)); q.setFromEuler(e)
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, top - 0.35, z), q, new THREE.Vector3(1, 0.75 + 0.3 * random(), 1)))
  } }
}
