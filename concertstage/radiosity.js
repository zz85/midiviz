// Vertex radiosity, baked in the browser at load time, for #030's studio cove.
// After mrdoob's Codevember 2026 "Pendulum" (vertex radiosity ray traced with
// Garrett Johnson's three-mesh-bvh).
//
// What it bakes, per vertex of one receiver mesh (the cove's floor and wall):
//   - for each light, the indirect irradiance its light makes after bouncing
//     off the receiver 1..`bounces` times, for a white light of intensity 1.
//     The page lights direct light itself (with its shadow map), so only the
//     bounces are stored. Each light is its own layer, so the light's colour
//     and intensity are applied live in the shader (the Main Light slider and
//     lighting presets that keep the lights where they are need no new bake).
//   - the occlusion of the environment light within `aoDistance` cm: the
//     piano's soft contact shadow on the floor and the darker corner of the cove.
//
// Units are the page's: a SpotLight with decay 0 gives irradiance
// E = intensity * cos(theta) * cone, and a Lambert surface of albedo a sends
// back radiance a * E / pi, so a cosine-weighted gather of N rays gives
// E_indirect = mean(a * E(hit)) with no factor of pi. These are the same units
// three.js adds a light map's irradiance in.
//
// Limits: the occluders (the piano, the bench) count as black, so they cast
// bounce shadows but don't bounce light themselves; anything that moves (the
// hands, the body) is left out of the bake; the receiver's albedo is one grey.

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

// a small seeded generator, so a bake is the same on every load and in exports
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647 }

// world-space triangle soup of every visible mesh under `roots`
function collectTriangles(THREE, roots, exclude) {
  const parts = [], m = new THREE.Matrix4(), mi = new THREE.Matrix4(), v = new THREE.Vector3()
  let count = 0
  const visible = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true }
  for (const root of roots) {
    root.updateMatrixWorld(true)
    root.traverse(o => {
      if (!o.isMesh || exclude.has(o) || !visible(o)) return
      const mat = Array.isArray(o.material) ? o.material[0] : o.material
      if (mat && mat.transparent && mat.opacity < 0.5) return
      const g = o.geometry, pos = g.attributes.position
      if (!pos) return
      const idx = g.index, n = idx ? idx.count : pos.count
      const instances = o.isInstancedMesh ? o.count : 1
      const out = new Float32Array(n * 3 * instances)
      let k = 0
      for (let i = 0; i < instances; i++) {
        if (o.isInstancedMesh) { o.getMatrixAt(i, mi); m.multiplyMatrices(o.matrixWorld, mi) } else m.copy(o.matrixWorld)
        for (let j = 0; j < n; j++) {
          v.fromBufferAttribute(pos, idx ? idx.getX(j) : j).applyMatrix4(m)
          out[k++] = v.x; out[k++] = v.y; out[k++] = v.z
        }
      }
      parts.push(out); count += out.length
    })
  }
  const all = new Float32Array(count)
  let o = 0
  for (const p of parts) { all.set(p, o); o += p.length }
  return all
}

/**
 * Bake vertex radiosity onto `receiver`.
 * @param {object} o
 * @param {typeof import('three')} o.THREE
 * @param {Function} o.MeshBVH          three-mesh-bvh's MeshBVH
 * @param {THREE.Mesh} o.receiver       indexed geometry with position and normal
 * @param {number} o.albedo             the receiver's linear albedo, one grey
 * @param {THREE.Object3D[]} o.occluders  roots of the static meshes that shadow it
 * @param {{name: string, light: THREE.SpotLight, radius: number}[]} o.lights
 * @returns {Promise<{layers: Float32Array[], ao: Float32Array, stats: object}>}
 */
export async function bakeVertexRadiosity({ THREE, MeshBVH, receiver, albedo, occluders, lights, rays = 96, shadowSamples = 8, bounces = 3, aoDistance = 220, smooth = 2, probes = null, sliceMs = 12, onProgress = () => {}, isCancelled = () => false }) {
  const t0 = performance.now()
  receiver.updateMatrixWorld(true)
  const g = receiver.geometry, V = g.attributes.position.count, index = g.index.array, T = index.length / 3
  // receiver positions and normals in world space
  const P = new Float32Array(V * 3), N = new Float32Array(V * 3)
  const nm = new THREE.Matrix3().getNormalMatrix(receiver.matrixWorld), v = new THREE.Vector3()
  for (let i = 0; i < V; i++) {
    v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(receiver.matrixWorld); P.set([v.x, v.y, v.z], i * 3)
    v.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(nm).normalize(); N.set([v.x, v.y, v.z], i * 3)
  }
  // one soup: the receiver's triangles first (their soup index is their own), then the occluders'
  const occ = collectTriangles(THREE, occluders, new Set([receiver]))
  const soup = new Float32Array(T * 9 + occ.length)
  for (let t = 0; t < T; t++) for (let c = 0; c < 3; c++) soup.set(P.subarray(index[t * 3 + c] * 3, index[t * 3 + c] * 3 + 3), t * 9 + c * 3)
  soup.set(occ, T * 9)
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(soup, 3))
  const bvh = new MeshBVH(geom)
  const tBuild = performance.now() - t0

  const ray = new THREE.Ray(), o3 = new THREE.Vector3(), d3 = new THREE.Vector3()
  const DOUBLE = THREE.DoubleSide
  let last = performance.now()
  const yieldNow = async (phase, done) => {
    if (performance.now() - last < sliceMs) return
    onProgress(phase, done); await new Promise(r => setTimeout(r)); last = performance.now()
    if (isCancelled()) throw new Error('bake cancelled')
  }

  // ── direct light from each spot, for a white light of intensity 1, with soft shadows
  const D = lights.map(() => new Float32Array(V))
  const lp = new THREE.Vector3(), lt = new THREE.Vector3(), ld = new THREE.Vector3(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), s3 = new THREE.Vector3()
  for (let j = 0; j < lights.length; j++) {
    const { light, radius } = lights[j]
    light.updateMatrixWorld(true); light.target.updateMatrixWorld(true)
    light.getWorldPosition(lp); light.target.getWorldPosition(lt); ld.subVectors(lt, lp).normalize()
    ax.set(Math.abs(ld.y) < 0.9 ? 0 : 1, Math.abs(ld.y) < 0.9 ? 1 : 0, 0).cross(ld).normalize(); ay.crossVectors(ld, ax)
    const cosOuter = Math.cos(light.angle), cosInner = Math.cos(light.angle * (1 - light.penumbra))
    const rand = rng(17 + j)
    for (let i = 0; i < V; i++) {
      o3.set(P[i * 3] + N[i * 3] * 0.5, P[i * 3 + 1] + N[i * 3 + 1] * 0.5, P[i * 3 + 2] + N[i * 3 + 2] * 0.5)
      let e = 0
      const rot = rand() * Math.PI * 2
      for (let s = 0; s < shadowSamples; s++) {
        // a stratified point on the light's disc (its softbox)
        const r = radius * Math.sqrt((s + 0.5) / shadowSamples), a = rot + s * 2.39996
        s3.copy(lp).addScaledVector(ax, r * Math.cos(a)).addScaledVector(ay, r * Math.sin(a))
        d3.subVectors(s3, o3); const dist = d3.length(); d3.divideScalar(dist)
        const ndl = d3.x * N[i * 3] + d3.y * N[i * 3 + 1] + d3.z * N[i * 3 + 2]
        if (ndl <= 0) continue
        const cone = smoothstep(cosOuter, cosInner, -(d3.x * ld.x + d3.y * ld.y + d3.z * ld.z))
        if (cone <= 0) continue
        ray.origin.copy(o3); ray.direction.copy(d3)
        if (bvh.raycastFirst(ray, DOUBLE, 0, dist - 1)) continue
        e += ndl * cone
      }
      D[j][i] = e / shadowSamples
      if ((i & 63) === 0) await yieldNow(`direct ${lights[j].name}`, i / V)
    }
  }

  // ── gather: cosine-weighted rays from each vertex, kept as (triangle, barycentrics) on the receiver
  const R = rays, hitTri = new Int32Array(V * R).fill(-1), hitU = new Float32Array(V * R), hitW = new Float32Array(V * R)
  const ao = new Float32Array(V)
  const tri = new THREE.Triangle(), bary = new THREE.Vector3(), tx = new THREE.Vector3(), ty = new THREE.Vector3(), nz = new THREE.Vector3()
  const rand = rng(91)
  let raysCast = V * lights.length * shadowSamples
  for (let i = 0; i < V; i++) {
    nz.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2])
    tx.set(Math.abs(nz.y) < 0.9 ? 0 : 1, Math.abs(nz.y) < 0.9 ? 1 : 0, 0).cross(nz).normalize(); ty.crossVectors(nz, tx)
    o3.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).addScaledVector(nz, 0.5)
    const rot = rand() * Math.PI * 2, jitter = rand()
    let open = 0
    for (let k = 0; k < R; k++) {
      // a Fibonacci spiral on the unit disc lifted onto the hemisphere (Malley): cosine-weighted, stratified
      const r = Math.sqrt((k + jitter) / R), a = rot + k * 2.39996323
      const x = r * Math.cos(a), y = r * Math.sin(a), z = Math.sqrt(Math.max(0, 1 - r * r))
      ray.origin.copy(o3); ray.direction.set(0, 0, 0).addScaledVector(tx, x).addScaledVector(ty, y).addScaledVector(nz, z)
      const hit = bvh.raycastFirst(ray, DOUBLE)
      if (!hit || hit.distance > aoDistance) open++
      if (!hit) continue
      const t = Math.floor(hit.face.a / 3)
      if (t >= T) continue   // an occluder: black
      tri.a.fromArray(soup, t * 9); tri.b.fromArray(soup, t * 9 + 3); tri.c.fromArray(soup, t * 9 + 6)
      tri.getBarycoord(hit.point, bary)
      hitTri[i * R + k] = t; hitU[i * R + k] = bary.y; hitW[i * R + k] = bary.z
    }
    ao[i] = open / R
    if ((i & 31) === 0) await yieldNow('bounce rays', i / V)
  }
  raysCast += V * R

  // ── bounces, reusing the same rays: E(n+1)(v) = albedo * mean(E(n)(hit))
  const layers = []
  for (let j = 0; j < lights.length; j++) {
    let E = D[j]
    const total = new Float32Array(V)
    for (let b = 0; b < bounces; b++) {
      const next = new Float32Array(V)
      for (let i = 0; i < V; i++) {
        let sum = 0
        for (let k = 0; k < R; k++) {
          const t = hitTri[i * R + k]
          if (t < 0) continue
          const u = hitU[i * R + k], w = hitW[i * R + k]
          sum += (1 - u - w) * E[index[t * 3]] + u * E[index[t * 3 + 1]] + w * E[index[t * 3 + 2]]
        }
        next[i] = albedo * sum / R
      }
      for (let i = 0; i < V; i++) total[i] += next[i]
      E = next
      await yieldNow(`bounce ${b + 1} of ${lights[j].name}`, (b + 1) / bounces)
    }
    layers.push(total)
  }

  // ── a little smoothing over the mesh's edges takes the last of the sampling noise out
  if (smooth > 0) {
    const nbr = Array.from({ length: V }, () => new Set())
    for (let t = 0; t < T; t++) {
      const a = index[t * 3], b = index[t * 3 + 1], c = index[t * 3 + 2]
      nbr[a].add(b).add(c); nbr[b].add(a).add(c); nbr[c].add(a).add(b)
    }
    const flat = nbr.map(s => Int32Array.from(s))
    for (const arr of [...layers, ...D, ao]) {
      for (let pass = 0; pass < smooth; pass++) {
        const src = arr.slice()
        for (let i = 0; i < V; i++) {
          const ns = flat[i]; let s = 0
          for (let k = 0; k < ns.length; k++) s += src[ns[k]]
          arr[i] = ns.length ? 0.5 * src[i] + 0.5 * s / ns.length : src[i]
        }
      }
    }
  }
  // ── the receiver's light, direct and bounced, gathered into a grid of probes round the occluders
  let grid = null
  if (probes) {
    const total = layers.map((L, j) => L.map((x, i) => x + D[j][i]))
    grid = await bakeProbeGrid({ THREE, bvh, soup, index, T, total, albedo, ...probes, yieldNow })
    raysCast += grid.rays
  }
  geom.dispose()
  const stats = { vertices: V, triangles: T, occluderTriangles: occ.length / 9, rays: raysCast, probes: grid ? grid.res.join('x') : null, invalidProbes: grid?.invalid ?? null, buildMs: Math.round(tBuild), totalMs: Math.round(performance.now() - t0) }
  onProgress('done', 1)
  return { layers, ao, grid, stats }
}

// The six directions of an ambient cube, in the order the shader reads them.
export const CUBE_DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

/*
 A grid of probes over the occluders (the piano and the bench), each an
 ambient cube: for each of six directions, the irradiance each light's light
 makes there after it has lit the receiver (the cove) once or more, and the
 share of the environment light the occluders leave, within `aoDistance`.
 Rays that hit an occluder count as black, as on the cove. A surface reads
 the cube with its normal (weights n.x^2, n.y^2, n.z^2) a half cell out from
 it, as an irradiance volume is read.

 A probe inside a solid sees backfaces: where more than `backfaceLimit` of its
 rays hit one, it is invalid and takes the mean of its valid neighbours.
*/
async function bakeProbeGrid({ THREE, bvh, soup, index, T, total, albedo, min, max, cell = 12, rays = 128, aoDistance = 150, backfaceLimit = 0.3, yieldNow }) {
  const res = [0, 1, 2].map(a => Math.max(2, Math.ceil((max[a] - min[a]) / cell)))
  const size = [0, 1, 2].map(a => res[a] * cell)
  const P = res[0] * res[1] * res[2], L = total.length
  // per probe, per direction: L irradiances and one openness
  const E = new Float32Array(P * 6 * L), open = new Float32Array(P * 6), valid = new Uint8Array(P)
  const ray = new THREE.Ray(), tri = new THREE.Triangle(), bary = new THREE.Vector3(), dir = new THREE.Vector3()
  const rand = rng(53), wsum = new Float32Array(6), esum = new Float32Array(6 * L), osum = new Float32Array(6), hitE = new Float32Array(L)
  for (let p = 0; p < P; p++) {
    const ix = p % res[0], iy = Math.floor(p / res[0]) % res[1], iz = Math.floor(p / (res[0] * res[1]))
    ray.origin.set(min[0] + (ix + 0.5) * cell, min[1] + (iy + 0.5) * cell, min[2] + (iz + 0.5) * cell)
    wsum.fill(0); esum.fill(0); osum.fill(0)
    let back = 0
    const rot = rand() * Math.PI * 2, jitter = rand()
    for (let k = 0; k < rays; k++) {
      // a Fibonacci sphere, turned at random for each probe
      const z = 1 - 2 * (k + jitter) / rays, r = Math.sqrt(Math.max(0, 1 - z * z)), a = rot + k * 2.39996323
      dir.set(r * Math.cos(a), z, r * Math.sin(a)); ray.direction.copy(dir)
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide)
      hitE.fill(0)
      let isOpen = 1
      if (hit) {
        const t = Math.floor(hit.face.a / 3)
        if (t < T) {
          tri.a.fromArray(soup, t * 9); tri.b.fromArray(soup, t * 9 + 3); tri.c.fromArray(soup, t * 9 + 6)
          tri.getBarycoord(hit.point, bary)
          for (let j = 0; j < L; j++) hitE[j] = albedo * (bary.x * total[j][index[t * 3]] + bary.y * total[j][index[t * 3 + 1]] + bary.z * total[j][index[t * 3 + 2]])
        } else {
          if (hit.distance < aoDistance) isOpen = 0
          if (hit.face.normal.dot(dir) > 0) back++
        }
      }
      // spread the ray over the cube: each direction's cosine-weighted mean
      const c = [dir.x, -dir.x, dir.y, -dir.y, dir.z, -dir.z]
      for (let d = 0; d < 6; d++) {
        const w = c[d]; if (w <= 0) continue
        wsum[d] += w; osum[d] += w * isOpen
        for (let j = 0; j < L; j++) esum[d * L + j] += w * hitE[j]
      }
    }
    valid[p] = back / rays <= backfaceLimit ? 1 : 0
    for (let d = 0; d < 6; d++) {
      open[p * 6 + d] = wsum[d] ? osum[d] / wsum[d] : 1
      for (let j = 0; j < L; j++) E[(p * 6 + d) * L + j] = wsum[d] ? esum[d * L + j] / wsum[d] : 0
    }
    if ((p & 15) === 0) await yieldNow('probes', p / P)
  }
  // invalid probes (inside the case) take their valid neighbours' mean, outwards in passes
  let invalid = 0
  for (let p = 0; p < P; p++) if (!valid[p]) invalid++
  const at = (x, y, z) => x + res[0] * (y + res[1] * z)
  for (let pass = 0; pass < 8; pass++) {
    const fill = []
    for (let p = 0; p < P; p++) {
      if (valid[p]) continue
      const ix = p % res[0], iy = Math.floor(p / res[0]) % res[1], iz = Math.floor(p / (res[0] * res[1]))
      const ns = []
      for (const [dx, dy, dz] of CUBE_DIRS) {
        const x = ix + dx, y = iy + dy, z = iz + dz
        if (x < 0 || y < 0 || z < 0 || x >= res[0] || y >= res[1] || z >= res[2]) continue
        const q = at(x, y, z); if (valid[q]) ns.push(q)
      }
      if (ns.length) fill.push([p, ns])
    }
    if (!fill.length) break
    for (const [p, ns] of fill) {
      for (let d = 0; d < 6; d++) {
        let o = 0; for (const q of ns) o += open[q * 6 + d]; open[p * 6 + d] = o / ns.length
        for (let j = 0; j < L; j++) { let e = 0; for (const q of ns) e += E[(q * 6 + d) * L + j]; E[(p * 6 + d) * L + j] = e / ns.length }
      }
      valid[p] = 1
    }
  }
  return { res, min: [...min], size, cell, E, open, lights: L, invalid, rays: P * rays }
}

/**
 * The probe grid as six 3D textures, one per cube direction: RGB each light's
 * irradiance (up to three), A the openness to the environment light. Half floats,
 * which WebGL 2 filters linearly everywhere.
 */
export function probeTextures(THREE, grid) {
  const { res, E, open, lights: L } = grid, P = res[0] * res[1] * res[2]
  return CUBE_DIRS.map((_, d) => {
    const data = new Uint16Array(P * 4)
    for (let p = 0; p < P; p++) {
      for (let j = 0; j < 3; j++) data[p * 4 + j] = THREE.DataUtils.toHalfFloat(j < L ? E[(p * 6 + d) * L + j] : 0)
      data[p * 4 + 3] = THREE.DataUtils.toHalfFloat(open[p * 6 + d])
    }
    const t = new THREE.Data3DTexture(data, res[0], res[1], res[2])
    t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType
    t.minFilter = t.magFilter = THREE.LinearFilter
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping
    t.unpackAlignment = 1; t.needsUpdate = true
    return t
  })
}

/**
 * The uniforms a probe grid's materials share (one set, so one update reaches
 * every material that reads it).
 */
export function probeUniforms(THREE) {
  const blank = new THREE.Data3DTexture(new Uint16Array([0, 0, 0, THREE.DataUtils.toHalfFloat(1)]), 1, 1, 1)
  blank.format = THREE.RGBAFormat; blank.type = THREE.HalfFloatType; blank.needsUpdate = true
  return {
    probeTex: CUBE_DIRS.map(() => ({ value: blank })),
    probeMin: { value: new THREE.Vector3() }, probeSize: { value: new THREE.Vector3(1, 1, 1) }, probeCell: { value: 12 },
    probeColors: { value: [0, 1, 2].map(() => new THREE.Vector3()) }, probeOn: { value: 0 },
  }
}

/**
 * Teach a MeshStandard/PhysicalMaterial (not skinned) to read the probe grid:
 * the cove's bounce as diffuse irradiance, the cove's light in the reflection
 * direction as a soft reflection in the lacquer (base and clearcoat), and the
 * environment light occluded by the piano. The reflection is as soft as the
 * cube's cosine lobe: a glow of the floor in the case, not a sharp image of it.
 */
export function useProbeGrid(material, uniforms) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey?.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    before?.call(material, shader, renderer)
    shader.uniforms.probeT0 = uniforms.probeTex[0]; shader.uniforms.probeT1 = uniforms.probeTex[1]
    shader.uniforms.probeT2 = uniforms.probeTex[2]; shader.uniforms.probeT3 = uniforms.probeTex[3]
    shader.uniforms.probeT4 = uniforms.probeTex[4]; shader.uniforms.probeT5 = uniforms.probeTex[5]
    for (const k of ['probeMin', 'probeSize', 'probeCell', 'probeColors', 'probeOn']) shader.uniforms[k] = uniforms[k]
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vProbeW;
varying vec3 vProbeN;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
{
  vec4 pw = vec4(transformed, 1.0); vec3 pn = objectNormal;
  #ifdef USE_INSTANCING
    pw = instanceMatrix * pw; pn = mat3(instanceMatrix) * pn;
  #endif
  vProbeW = (modelMatrix * pw).xyz; vProbeN = mat3(modelMatrix) * pn;
}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
precision highp sampler3D;
uniform sampler3D probeT0, probeT1, probeT2, probeT3, probeT4, probeT5;
uniform vec3 probeMin, probeSize, probeColors[3];
uniform float probeCell, probeOn;
varying vec3 vProbeW;
varying vec3 vProbeN;
// the ambient cube at uvw, read in direction n: x the irradiance (lights mixed), w the openness
vec4 probeCube(vec3 uvw, vec3 n) {
  vec3 w = n * n;
  vec4 c = w.x * (n.x > 0.0 ? texture(probeT0, uvw) : texture(probeT1, uvw))
         + w.y * (n.y > 0.0 ? texture(probeT2, uvw) : texture(probeT3, uvw))
         + w.z * (n.z > 0.0 ? texture(probeT4, uvw) : texture(probeT5, uvw));
  return vec4(c.r * probeColors[0] + c.g * probeColors[1] + c.b * probeColors[2], c.a);
}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
if (probeOn > 0.5) {
  vec3 pn = normalize(vProbeN) * faceDirection;
  vec3 uvw = (vProbeW + pn * probeCell * 0.5 - probeMin) / probeSize;
  // fade out over the grid's last cell, so nothing steps at its edge
  vec3 edge = min(uvw, 1.0 - uvw) * probeSize / probeCell;
  float inside = clamp(min(edge.x, min(edge.y, edge.z)), 0.0, 1.0);
  if (inside > 0.0) {
    uvw = clamp(uvw, 0.0, 1.0);
    vec4 cube = probeCube(uvw, pn);
    float occ = mix(1.0, cube.w, inside);
    reflectedLight.indirectDiffuse *= occ;
    reflectedLight.indirectSpecular *= occ;
    #ifdef USE_CLEARCOAT
      clearcoatSpecularIndirect *= occ;
    #endif
    reflectedLight.indirectDiffuse += inside * cube.rgb * BRDF_Lambert(material.diffuseColor);
    // the lit cove seen in the reflection: its radiance, albedo * E / pi, from the cube toward r
    vec3 vw = normalize(cameraPosition - vProbeW), r = reflect(-vw, pn);
    vec3 Lr = inside * probeCube(uvw, r).rgb * RECIPROCAL_PI;
    reflectedLight.indirectSpecular += Lr * EnvironmentBRDF(pn, vw, material.specularColor, material.specularF90, material.roughness);
    #ifdef USE_CLEARCOAT
      clearcoatSpecularIndirect += Lr * EnvironmentBRDF(pn, vw, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness);
    #endif
  }
}`)
  }
  material.customProgramCacheKey = () => (key ? key() : '') + '|probe-grid'
  material.needsUpdate = true
}

/**
 * Teach a MeshStandard/PhysicalMaterial to read the baked attributes:
 * `bakeIrr` (vec3: one light per component) and `bakeAO` (float). Returns the
 * uniforms: `bakeColors` (vec3[3], each light's linear colour times its
 * intensity) and `bakeOn` (0 shows the material as it was).
 */
export function useBakedRadiosity(THREE, material) {
  const uniforms = { bakeColors: { value: [0, 1, 2].map(() => new THREE.Vector3()) }, bakeOn: { value: 1 } }
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 bakeIrr;
attribute float bakeAO;
uniform vec3 bakeColors[3];
varying vec3 vBakeIrr;
varying float vBakeAO;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vBakeIrr = bakeIrr.x * bakeColors[0] + bakeIrr.y * bakeColors[1] + bakeIrr.z * bakeColors[2];
vBakeAO = bakeAO;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float bakeOn;
varying vec3 vBakeIrr;
varying float vBakeAO;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
{
  // the environment light, occluded by what the bake saw within its reach
  float bakedOcclusion = mix(1.0, vBakeAO, bakeOn);
  reflectedLight.indirectDiffuse *= bakedOcclusion;
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), bakedOcclusion, material.roughness);
  #endif
  // the lights' bounces off the cove, as a light map's irradiance is added
  reflectedLight.indirectDiffuse += bakeOn * vBakeIrr * BRDF_Lambert(material.diffuseColor);
}`)
  }
  material.customProgramCacheKey = () => 'baked-radiosity'
  return uniforms
}
