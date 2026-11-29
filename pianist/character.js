// The Experiment #032 pianist: loads the MakeHuman-derived character built by
// pianist/build/build-character.mjs and turns it into three.js meshes on one
// skeleton.
//
// Coordinates: the build writes the figure standing on y = 0 facing +z; the
// loader turns it round (x → -x, z → -z) so it faces the keyboard in the
// piano's frame (keys at z ≤ 0, the pianist at +z), in centimetres. Bones are
// a real hierarchy (MakeHuman's 163-bone default rig); rig.js poses them.
//
// Materials:
//  • skin — MeshPhysicalMaterial on MakeHuman's young light-skinned female
//    diffuse, with a fine procedural pore normal map, a little sheen for the
//    peach fuzz the rim light catches, and a wrapped, red-shifted diffuse
//    term (light bleeds past the terminator further in red than in blue: the
//    cheap stand-in for subsurface scattering);
//  • eyes — the high-poly eye proxy with a wet clearcoat;
//  • eyebrows and eyelashes — alpha-tested cards, tinted to the hair.

import * as THREE from 'three'
import { addCurvature, patchSkinShader, setSkinShading, skinShadeFromUrl } from './skin.js'

/** Patch a physical material so its direct diffuse is skin's (pianist/skin.js):
 * ?skinshade= plain, wrap, curve (the default) or sss, which shades as curve
 * and is blurred on screen where the page runs pianist/skin-sss.js. */
export function useSkinWrap(material) {
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (shader, r) => {
    prev?.(shader, r)
    patchSkinShader(shader)
  }
  setSkinShading(material, skinShadeFromUrl())
  const key = material.customProgramCacheKey?.bind(material)
  material.customProgramCacheKey = () => (key ? key() : '') + '|skin'
  return material
}

// Tiling pore / fine-wrinkle normal map (canvas): many small dimples and a
// faint cross-hatch, converted from a height field.
function poreNormalMap(size = 512, seed = 7) {
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  const H = new Float32Array(size * size)
  const add = (cx, cy, r, d) => {
    const r2 = r * r
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const dx = x - cx, dy = y - cy, q = (dx * dx + dy * dy) / r2
      if (q >= 1) continue
      const xx = (x + size) % size, yy = (y + size) % size
      H[yy * size + xx] -= d * (1 - q) * (1 - q)
    }
  }
  for (let i = 0; i < 5200; i++) add(rnd() * size, rnd() * size, 1.2 + rnd() * 1.8, 0.6 + rnd() * 0.6)
  // fine lines
  for (let i = 0; i < 260; i++) {
    let x = rnd() * size, y = rnd() * size
    const a = (rnd() < 0.5 ? 0.6 : 2.2) + rnd() * 0.4, len = 10 + rnd() * 30
    for (let k = 0; k < len; k++) { add(x, y, 1.1, 0.12); x += Math.cos(a); y += Math.sin(a) }
  }
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d'), img = g.createImageData(size, size)
  const h = (x, y) => H[((y + size) % size) * size + ((x + size) % size)]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const nx = (h(x - 1, y) - h(x + 1, y)) * 0.9, ny = (h(x, y - 1) - h(x, y + 1)) * 0.9
    const l = Math.hypot(nx, ny, 1), i = (y * size + x) * 4
    img.data[i] = (nx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255
  }
  g.putImageData(img, 0, 0)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.NoColorSpace
  return t
}

// How much longer her thumbs are than the MakeHuman model's: its thumb is
// 8.6 cm from the base of the metacarpal to the tip against a 17.1 cm hand
// (wrist to the middle fingertip), where a woman's of that hand length is
// about 10 cm (a hand's thumb ray is ~0.58 of its length; Greiner, Hand
// Anthropometry of U.S. Army Personnel, 1991). Short, it fell up to 3.5 cm
// short of its key in an ordinary 1-2-3-5 arpeggio and its octaves.
export const THUMB = 1.17

// Lengthen each thumb's three bones (finger1-1, -2, -3 of each hand) by k
// about the base of the first, in the model's own frame, before anything is
// built from it: each bone's head and the joints move out along the chain,
// and every vertex the thumb carries is stretched along the bone that
// carries it (a skin-weighted blend of the three bones' stretches: nothing
// moves before a bone's head, a vertex past its tail moves with its tail).
// The skin grows longer, not thicker. Returns the vertex edit for each
// part's positions (meta frame), given its skin indices and weights.
// fingers: { 2: k, …, 5: k } lengthens those fingers' three phalanges the same way
// (pianist/hand-graft.js: the MakeHuman fingers are short for the palm)
function lengthenThumbs(meta, thumb, fingers = {}) {
  const chains = Object.entries({ 1: thumb, ...fingers }).filter(([, k]) => k && k !== 1)
  if (!chains.length) return pos => pos
  const idx = Object.fromEntries(meta.bones.map((b, i) => [b.name, i]))
  const J = meta.joints, v = a => a.slice(), sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const edits = new Map()   // bone index → { head (old), shift, axis, len }
  for (const S of ['L', 'R']) for (const [f, k] of chains) {
    const names = [1, 2, 3].map(i => `finger${f}-${i}.${S}`)
    if (!names.every(n => n in idx)) continue
    const P = [J[names[0] + '____head'], ...names.map(n => J[n + '____tail'])].map(v)
    const Q = [P[0]]
    for (let i = 1; i < 4; i++) Q.push(add(Q[i - 1], sub(P[i], P[i - 1]), k))
    names.forEach((n, i) => {
      const d = sub(P[i + 1], P[i]), len = Math.hypot(...d)
      edits.set(idx[n], { head: P[i], shift: sub(Q[i], P[i]), axis: d.map(x => x / len), len, k })
      J[n + '____head'] = Q[i]; J[n + '____tail'] = Q[i + 1]
      meta.bones[idx[n]].head = Q[i]
    })
  }
  const edit = (e, x, y, z) => {
    const s = Math.min(e.len, Math.max(0, (x - e.head[0]) * e.axis[0] + (y - e.head[1]) * e.axis[1] + (z - e.head[2]) * e.axis[2])) * (e.k - 1)
    return [e.shift[0] + s * e.axis[0], e.shift[1] + s * e.axis[1], e.shift[2] + s * e.axis[2]]
  }
  return (pos, si, sw) => {
    for (let i = 0, n = pos.length / 3; i < n; i++) {
      let dx = 0, dy = 0, dz = 0
      for (let c = 0; c < 4; c++) {
        const w = sw[i * 4 + c], e = w && edits.get(si[i * 4 + c]); if (!e) continue
        const d = edit(e, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])
        dx += w * d[0]; dy += w * d[1]; dz += w * d[2]
      }
      pos[i * 3] += dx; pos[i * 3 + 1] += dy; pos[i * 3 + 2] += dz
    }
    return pos
  }
}

const flip = (a, n = 3) => { for (let i = 0; i < a.length; i += n) { a[i] = -a[i]; a[i + 2] = -a[i + 2] } return a }

/**
 * Load the character. base: URL of the assets folder.
 * Returns { group, skeleton, bones, byName, meshes, materials, meta, parts }.
 */
// character.json gives offsets into the .bin files, so all of them must come
// from the same build: ask the server each time (a 304 when unchanged)
const NOCACHE = { cache: 'no-cache' }

export async function loadCharacter(base = new URL('./assets/', import.meta.url).href, { hairColor = 0x4a3324, thumb = THUMB, fingers } = {}) {
  const [meta, bin] = await Promise.all([
    fetch(base + 'character.json', NOCACHE).then(r => r.json()),
    fetch(base + 'character.bin', NOCACHE).then(r => r.arrayBuffer()),
  ])
  // her thumbs a little longer than MakeHuman's (THUMB): before the
  // skeleton is made, so every part skins to them and the rig measures them
  const thumbEdit = lengthenThumbs(meta, thumb, fingers)
  // community parts live in their own .bin files, fetched on demand (ensurePart)
  const bins = {}
  const arr = (T, ref, name) => new T(bins[name] || bin, ref.offset, ref.length)
  const tl = new THREE.TextureLoader()
  const tex = (f, srgb = true) => new Promise(res => tl.load(base + f, t => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; res(t) }, undefined, () => res(null)))
  const [skinMap, eyeMap, browMap, lashMap] = await Promise.all([tex('skin.jpg'), tex('eye.png'), tex('eyebrow.png'), tex('eyelashes.png')])
  for (const t of [skinMap, eyeMap, browMap, lashMap]) if (t) t.flipY = true

  // ── Skeleton (rest pose, turned to face -z) ──
  const bones = [], byName = {}, restWorld = []
  const m = new THREE.Matrix4(), inv = new THREE.Matrix4()
  for (const b of meta.bones) {
    const x = new THREE.Vector3(-b.x[0], b.x[1], -b.x[2]), y = new THREE.Vector3(-b.y[0], b.y[1], -b.y[2]), z = new THREE.Vector3(-b.z[0], b.z[1], -b.z[2])
    const head = new THREE.Vector3(-b.head[0], b.head[1], -b.head[2])
    const W = new THREE.Matrix4().makeBasis(x, y, z).setPosition(head)
    restWorld.push(W)
    const bone = new THREE.Bone()
    bone.name = b.name
    if (b.parent >= 0) { inv.copy(restWorld[b.parent]).invert(); m.multiplyMatrices(inv, W) } else m.copy(W)
    m.decompose(bone.position, bone.quaternion, bone.scale)
    if (b.parent >= 0) bones[b.parent].add(bone)
    bones.push(bone); byName[b.name] = bone
  }
  const group = new THREE.Group()
  group.name = 'pianist'
  group.add(bones[0])
  group.updateMatrixWorld(true)
  const skeleton = new THREE.Skeleton(bones)

  // ── Geometry ──
  const parts = {}
  const morphed = new Set(), face = Object.fromEntries((meta.faceMorphs || []).map(k => [k, 0]))
  // body sliders (build-character.mjs bodyMorphs: the breast), -1..1: morph <key>+ or <key>- at |w|
  const body = Object.fromEntries((meta.bodyMorphs || []).map(k => [k, 0]))
  // caps on the sliders while a garment is worn (holdBody): each key at most the lowest cap held
  const holds = new Map()
  const bodyNow = () => { const b = { ...body }; for (const c of holds.values()) for (const [k, x] of Object.entries(c)) if (k in b) b[k] = Math.min(b[k], x); return b }
  function morphGeometry(g) {
    const a = g.attributes.position.array
    a.set(g.userData.rest)
    const sg = w => (w > 0 ? '+' : '-'), bw = bodyNow()
    const ws = [...Object.entries(face), ...Object.entries(bw).map(([k, w]) => [k + sg(w), Math.abs(w)]),
      // (the corners of a pair's grid, as MakeHuman blends its breast macro: build-character.mjs)
      ...(meta.bodyCorners || []).map(([a, b]) => [a + sg(bw[a]) + b + sg(bw[b]), Math.abs(bw[a] * bw[b])])]
    for (const [k, w] of ws) {
      const m = w && g.userData.morphs[k]; if (!m) continue
      const { index: I, delta: D } = m
      for (let j = 0; j < I.length; j++) { const i = I[j] * 3; a[i] += w * D[j * 3]; a[i + 1] += w * D[j * 3 + 1]; a[i + 2] += w * D[j * 3 + 2] }
    }
    // (the skin sunk under a garment: pianist/shell.js coverBody; normals as modelled)
    const sink = g.userData.sinkDelta
    // (normals over every triangle: the index drawn leaves out the skin a
    // garment hides, whose vertices would get none, and the next garment
    // fitted to the body reads them; shell.js keeps the whole index as index0)
    const full = parts.body?.geometry === g && parts.body.index0, drawn = g.index
    if (full) g.setIndex(new THREE.BufferAttribute(full, 1))
    g.computeVertexNormals(); weldNormals(g)
    if (full) g.setIndex(drawn)
    if (sink) for (let i = 0; i < a.length; i++) a[i] += sink[i]
    g.attributes.position.needsUpdate = true
    g.computeBoundingSphere()
  }
  function geometry(name) {
    const p = meta.parts[name]
    const g = new THREE.BufferGeometry()
    const a = (T, ref) => arr(T, ref, name).slice()
    const skinIndex = a(Uint16Array, p.skinIndex), skinWeight = a(Float32Array, p.skinWeight)
    g.setAttribute('position', new THREE.BufferAttribute(flip(thumbEdit(a(Float32Array, p.position), skinIndex, skinWeight)), 3))
    g.setAttribute('uv', new THREE.BufferAttribute(a(Float32Array, p.uv), 2))
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4))
    g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4))
    g.setIndex(new THREE.BufferAttribute(p.indexType === 'u32' ? a(Uint32Array, p.index) : a(Uint16Array, p.index), 1))
    // smooth normals across UV seams: average by position
    g.computeVertexNormals()
    weldNormals(g)
    parts[name] = { geometry: g, source: arr(Uint16Array, p.source, name).slice() }
    // the skin's curvature, for its shading (pianist/skin.js), from the rest shape
    if (name === 'body') addCurvature(g)
    // face morphs (build-character.mjs: sparse deltas, cm, turned round like
    // the positions): kept with the
    // geometry, applied at the current weights now and on every setFace()
    if (p.morphs) {
      g.userData.rest = g.attributes.position.array.slice()
      g.userData.morphs = Object.fromEntries(Object.entries(p.morphs).map(([k, m]) => [k, {
        index: arr(m.indexType === 'u16' ? Uint16Array : Uint32Array, m.index, name),
        // (16-bit deltas times their morph's scale, build-character.mjs; or 32-bit floats)
        delta: flip(m.scale ? Float32Array.from(arr(Int16Array, m.delta, name), x => x * m.scale) : arr(Float32Array, m.delta, name).slice()) }]))
      morphed.add(g); g.addEventListener('dispose', () => morphed.delete(g))
      if ([...Object.values(face), ...Object.values(bodyNow())].some(w => w)) morphGeometry(g)
    }
    return g
  }

  const hair = new THREE.Color(hairColor)
  const skin = useSkinWrap(new THREE.MeshPhysicalMaterial({
    map: skinMap, roughness: 0.52, metalness: 0,
    normalMap: poreNormalMap(), normalScale: new THREE.Vector2(0.22, 0.22),
    sheen: 0.35, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xffd8c4),
    specularIntensity: 0.55, specularColor: new THREE.Color(0xffffff),
  }))
  skin.normalMap.repeat.set(36, 36)
  skin.color.setRGB(1.0, 0.94, 0.9)
  const eye = new THREE.MeshPhysicalMaterial({ map: eyeMap, alphaTest: 0.5, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.03 })
  const brow = new THREE.MeshStandardMaterial({ map: browMap, color: hair.clone().multiplyScalar(0.7), alphaTest: 0.25, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 })
  const lash = new THREE.MeshStandardMaterial({ map: lashMap, color: 0x120c08, alphaTest: 0.2, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.7 })

  const mk = (name, mat, shadow = true) => {
    const mesh = new THREE.SkinnedMesh(geometry(name), mat)
    mesh.name = name
    mesh.castShadow = shadow; mesh.receiveShadow = true
    mesh.frustumCulled = false
    group.add(mesh)
    mesh.bind(skeleton, new THREE.Matrix4())
    return mesh
  }
  const meshes = {
    body: mk('body', skin),
    eyes: mk('eyes', eye),
    eyebrows: mk('eyebrows', brow, false),
    eyelashes: mk('eyelashes', lash, false),
  }
  meshes.eyebrows.renderOrder = 2; meshes.eyelashes.renderOrder = 3
  // helper shells (hair roots, dress): geometry only, not rendered
  for (const h of ['helper_hair', 'helper_tights', 'helper_skirt']) geometry(h)

  // joints as world positions in the rest pose (turned round)
  const joints = {}
  for (const [k, v] of Object.entries(meta.joints)) joints[k] = new THREE.Vector3(-v[0], v[1], -v[2])

  // extra skinned parts on demand (the mesh hair styles)
  const addPart = (name, mat, shadow = true) => meta.parts[name] ? mk(name, mat, shadow) : null
  /** fetch a part's own .bin (community assets) before addPart / partArray */
  const ensurePart = async name => {
    const f = meta.parts[name]?.bin
    if (f && !bins[name]) bins[name] = await fetch(base + f, NOCACHE).then(r => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.arrayBuffer() })
  }
  /**
   * Face shape: { asian, african } weights, 0–1 each (the rest caucasian; the
   * sum is held to 1). Moves the vertices of every part made so far and of
   * every part made after. Parts that captured their rest shape when built
   * (simulated hair, a dress shell cut from the body) keep it until rebuilt.
   */
  function setFace(w) {
    for (const k of Object.keys(face)) face[k] = Math.max(0, w[k] ?? face[k])
    const sum = Object.values(face).reduce((a, b) => a + b, 0)
    if (sum > 1) for (const k of Object.keys(face)) face[k] /= sum
    for (const g of morphed) morphGeometry(g)
  }
  /** Body shape: { cup, firmness, nipplePoint, nippleSize }, -1..1 each (0 is
   * MakeHuman's average). The same parts move as for setFace, and the same
   * ones keep their rest shape until rebuilt. */
  function setBody(w) {
    for (const k of Object.keys(body)) body[k] = THREE.MathUtils.clamp(w[k] ?? body[k], -1, 1)
    for (const g of morphed) morphGeometry(g)
  }
  /** Caps on the body sliders while a garment is worn, under its own key:
   * holdBody(key, { nipplePoint: -1 }) keeps each slider at most that until
   * holdBody(key, null). The sliders' own values (`body`) stay as set. */
  function holdBody(key, caps) {
    const before = JSON.stringify(bodyNow())
    if (caps) holds.set(key, caps); else holds.delete(key)
    if (JSON.stringify(bodyNow()) === before) return
    for (const g of morphed) morphGeometry(g)
    const sm = parts.body?.smooth, g = parts.body?.geometry
    if (sm && g) sm.update(g.attributes.position.array, g.attributes.normal.array)
  }
  // Skin: MakeHuman's young women's skins (skin.jpg is caucasian; skin_<key>.jpg)
  const skins = { caucasian: skinMap }
  async function setSkin(key) {
    if (!(key in skins)) { const t = await tex(`skin_${key}.jpg`); if (t) t.flipY = true; skins[key] = t }
    if (!skins[key]) return false
    skin.map = skins[key]; skin.needsUpdate = true
    return true
  }
  return { group, skeleton, bones, byName, restWorld, meshes, materials: { skin, eye, brow, lash }, meta, parts, joints, addPart, ensurePart, loadTexture: tex, baseUrl: base,
    setFace, get face() { return { ...face } }, faceMorphs: Object.keys(face), setBody, holdBody, get body() { return { ...body } }, bodyMorphs: Object.keys(body), setSkin,
    /** a raw array of a part (e.g. a garment's deleteVerts) */
    partArray: (name, field, T) => meta.parts[name]?.[field] ? arr(T, meta.parts[name][field], name).slice() : null }
}

// Average normals of vertices that share a position (UV seams).
function weldNormals(g) {
  const p = g.attributes.position.array, n = g.attributes.normal.array
  const map = new Map()
  for (let i = 0; i < p.length / 3; i++) {
    const k = `${Math.round(p[i * 3] * 1000)},${Math.round(p[i * 3 + 1] * 1000)},${Math.round(p[i * 3 + 2] * 1000)}`
    let l = map.get(k); if (!l) map.set(k, l = []); l.push(i)
  }
  for (const l of map.values()) {
    if (l.length < 2) continue
    let x = 0, y = 0, z = 0
    for (const i of l) { x += n[i * 3]; y += n[i * 3 + 1]; z += n[i * 3 + 2] }
    const len = Math.hypot(x, y, z) || 1
    for (const i of l) { n[i * 3] = x / len; n[i * 3 + 1] = y / len; n[i * 3 + 2] = z / len }
  }
  g.attributes.normal.needsUpdate = true
}
