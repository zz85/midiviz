// #030's photo studio with a seamless cove (an "infinity cove"): one grey
// surface from the floor up the curve to the back wall, lit by vertex
// radiosity baked at load time (concertstage/radiosity.js). The cove's mesh
// is dense where the piano stands and sparse far off, since the bounce and the
// contact shadow change fastest there.
//
// The cove's light reaches the piano and the bench through a grid of probes
// over them (ambient cubes, 12 cm apart): its bounce as diffuse light, its glow
// in the lacquer's reflection, and the environment light the case shuts out.
//
// The bake runs again on its own when the lights move (another lighting
// preset), the lid opens or closes, or the bench comes or goes; the lights'
// colour and intensity change live with no bake.
import { bakeVertexRadiosity, useBakedRadiosity, probeTextures, probeUniforms, useProbeGrid } from './radiosity.js'

export const COVE = {
  width: 6400,        // x from -3200 to 3200, its ends out of every shot
  front: 1500,        // the floor's near edge (z)
  curveAt: -520,      // where the floor turns up into the curve (z)
  radius: 300,        // the curve's radius
  height: 1500,       // the wall's top (y)
  focus: [0, -95],    // (z, y = 0) the piano's middle, where the mesh is densest
  color: 0x6e6e6e,    // mid-grey seamless paper, about 15 % albedo
}

// steps from `from` to `to` (to > from), short near `at` and longer away from it
function steps(from, to, at, min, gain, max) {
  const out = [from]
  for (let s = from; s < to;) { s = Math.min(to, s + Math.min(max, min + gain * Math.abs(s - at))); out.push(s) }
  return out
}

export function coveGeometry(THREE, c = COVE) {
  const Lf = c.front - c.curveAt, La = c.radius * Math.PI / 2, Lw = c.height - c.radius, L = Lf + La + Lw
  // the profile from the front of the floor (s = 0) to the top of the wall
  const at = s => {
    if (s <= Lf) return [c.front - s, 0, 0, 1, 0]
    if (s <= Lf + La) { const a = (s - Lf) / c.radius; return [c.curveAt - c.radius * Math.sin(a), c.radius * (1 - Math.cos(a)), 0, Math.cos(a), Math.sin(a)] }
    return [c.curveAt - c.radius, c.radius + (s - Lf - La), 0, 0, 1]
  }
  // profile steps, by the distance in the (z, y) plane from the piano's middle
  const ss = [0]
  for (let s = 0; s < L;) {
    const [z, y] = at(s), d = Math.hypot(z - c.focus[0], y)
    s = Math.min(L, s + Math.min(80, 6 + 0.07 * d)); ss.push(s)
  }
  const half = steps(0, c.width / 2, 0, 6, 0.07, 90), xs = [...half.slice(1).reverse().map(x => -x), ...half]
  const nx = xs.length, ns = ss.length, V = nx * ns
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), col = new Float32Array(V * 3)
  for (let j = 0; j < ns; j++) {
    const [z, y, , ny, nz] = at(ss[j])
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = xs[i]
      pos.set([x, y, z], k * 3); nor.set([0, ny, nz], k * 3)
      // the paper melts into the studio's black at its sides, its near edge and its top
      const f = smoothstep01((c.width / 2 - Math.abs(x)) / 1400) * smoothstep01((c.front - z) / 500) * smoothstep01((c.height - y) / 450)
      col.set([f, f, f], k * 3)
    }
  }
  const idx = new Uint32Array((nx - 1) * (ns - 1) * 6)
  let q = 0
  for (let j = 0; j < ns - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, d = a + nx, e = d + 1
    idx.set([a, b, d, b, e, d], q); q += 6   // counter-clockwise seen from the side the normals face
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  g.setAttribute('bakeIrr', new THREE.BufferAttribute(new Float32Array(V * 3), 3))
  g.setAttribute('bakeAO', new THREE.BufferAttribute(new Float32Array(V).fill(1), 1))
  return g
}
function smoothstep01(x) { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }

const ROLES = [['key', 60], ['back', 45], ['fill', 70]]   // each light's softbox radius (cm), for the bake's soft shadows

export function studioCove(THREE, lowQuality, { piano, MeshBVH, lights, baked = true, status = () => {} } = {}) {
  const root = new THREE.Group(); root.name = 'studio cove'
  const material = new THREE.MeshStandardMaterial({ color: COVE.color, roughness: 0.86, metalness: 0, vertexColors: true })
  const uniforms = useBakedRadiosity(THREE, material)
  const mesh = new THREE.Mesh(coveGeometry(THREE), material)
  mesh.receiveShadow = true
  root.add(mesh)

  // the piano's own materials read the probe grid (only while this stage is shown)
  const probes = probeUniforms(THREE)
  const patched = new Set()
  piano.root.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh) return
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m?.isMeshStandardMaterial && !patched.has(m)) { useProbeGrid(m, probes); patched.add(m) }
  })
  let probeTex = null, active = true

  let enabled = baked, ready = false, baking = null, wanted = '', pendingSince = 0, done = '', cancel = false
  const state = { stats: null, error: null }
  const v = new THREE.Vector3()
  const signature = () => {
    const parts = []
    for (const [role] of ROLES) {
      const L = lights[role]; L.updateMatrixWorld(); L.target.updateMatrixWorld()
      parts.push(...L.getWorldPosition(v).toArray(), ...L.target.getWorldPosition(v).toArray(), L.angle, L.penumbra)
    }
    piano.root.updateMatrixWorld(true)
    parts.push(...piano.lid.matrixWorld.elements, piano.benchVisible ? 1 : 0)
    return parts.map(x => Math.round(x * 100) / 100).join(',')
  }

  async function bake(sig) {
    cancel = false
    const t0 = performance.now()
    try {
      const albedo = material.color.r   // linear, grey
      const box = new THREE.Box3().setFromObject(piano.root).expandByScalar(18)
      box.min.y = Math.max(box.min.y, 0.5)
      const res = await bakeVertexRadiosity({
        probes: { min: box.min.toArray(), max: box.max.toArray(), cell: 12, rays: lowQuality ? 64 : 128 },
        THREE, MeshBVH, receiver: mesh, albedo, occluders: [piano.root],
        lights: ROLES.map(([name, radius]) => ({ name, light: lights[name], radius })),
        rays: lowQuality ? 48 : 96, shadowSamples: lowQuality ? 4 : 8,
        onProgress: (phase, f) => { if (phase !== 'done') status(`Baking the cove's light: ${phase} ${Math.round(f * 100)} %`) },
        isCancelled: () => cancel,
      })
      const irr = mesh.geometry.attributes.bakeIrr, ao = mesh.geometry.attributes.bakeAO
      for (let i = 0; i < irr.count; i++) irr.setXYZ(i, res.layers[0][i], res.layers[1][i], res.layers[2][i])
      ao.array.set(res.ao)
      irr.needsUpdate = ao.needsUpdate = true
      probeTex?.forEach(t => t.dispose())
      probeTex = probeTextures(THREE, res.grid)
      probeTex.forEach((t, d) => { probes.probeTex[d].value = t })
      probes.probeMin.value.fromArray(res.grid.min); probes.probeSize.value.fromArray(res.grid.size); probes.probeCell.value = res.grid.cell
      state.grid = { res: res.grid.res, min: res.grid.min, size: res.grid.size, invalid: res.grid.invalid }
      ready = true; done = sig; state.stats = res.stats; state.error = null
      status(`Cove baked: ${res.stats.vertices} vertices, ${(res.stats.rays / 1e6).toFixed(1)} M rays, ${(res.stats.totalMs / 1000).toFixed(1)} s`, false, 4000)
      console.info('[cove] baked', res.stats)
    } catch (e) {
      if (!cancel) { state.error = e.message; console.warn('[cove] bake failed', e); status(`Cove bake failed: ${e.message}`, true, 6000) }
    } finally { baking = null; state.ms = Math.round(performance.now() - t0) }
  }

  const color = new THREE.Color()
  return {
    root,
    state,
    get ready() { return ready && done === wanted },
    // the piano's painted contact shadow isn't needed once the bake's occlusion is there
    get hidesContactShadow() { return enabled && ready },
    setEnabled(on) { enabled = !!on; uniforms.bakeOn.value = enabled && ready ? 1 : 0; probes.probeOn.value = enabled && ready && active ? 1 : 0 },
    // the piano's materials are every stage's: they read the grid only while the cove is shown
    setActive(on) { active = !!on; probes.probeOn.value = enabled && ready && active ? 1 : 0 },
    probes,
    update(dt) {
      ROLES.forEach(([role], i) => {
        const L = lights[role]
        color.copy(L.color).multiplyScalar(L.visible ? L.intensity : 0)
        uniforms.bakeColors.value[i].set(color.r, color.g, color.b)
        probes.probeColors.value[i].set(color.r, color.g, color.b)
      })
      uniforms.bakeOn.value = enabled && ready ? 1 : 0
      probes.probeOn.value = enabled && ready && active ? 1 : 0
      if (!enabled || !MeshBVH) return
      const sig = signature(), now = performance.now()
      if (sig !== wanted) { wanted = sig; pendingSince = now; if (baking) cancel = true }
      // wait for the lid's swing or a preset's change to settle, then bake once
      if (!baking && sig !== done && now - pendingSince > 400) baking = bake(sig)
    },
    // for tests and for an export, which waits on the bake before its first frame
    whenBaked() { return (async () => { while (enabled && MeshBVH && (baking || done !== wanted || !wanted)) await new Promise(r => setTimeout(r, 50)) })() },
  }
}
