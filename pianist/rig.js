// Seated-pianist rig for the Experiment #032 character.
//
// Poses MakeHuman's 163-bone skeleton every frame from a handful of targets:
//  • the hands and arms from the fingering motion (hand-driver.js), measured
//    to this character's own hand so every knuckle and fingertip the solver
//    places is exactly where a bone goes;
//  • the pelvis fixed on the bench, the spine bending forward and leaning /
//    turning toward where the hands are playing (and further when a key is
//    out of the arms' reach), breathing;
//  • the head looking down at the hands (the eyes do the rest of the way);
//  • the legs as two-bone IK onto the pedals: right ball on the sustain,
//    left foot by the una corda, both riding the pedals when they move.
//
// Every bone gets a world rotation; bones that are not driven keep their
// rest pose relative to their parent (face, breasts, toes…). The result is
// written back as local quaternions, so the SkinnedMesh skins normally.
//
// Units: centimetres in the piano's frame (key tops at y = 73, key fronts at
// z = 0, the pianist at +z, floor at y = 0).

import * as THREE from 'three'
import { keyX } from '../fingering/keyboard.js'
import { createHandsDriver } from './hand-driver.js'
import { planGestures } from './gestures.js'

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const Y = v3(0, 1, 0)
const clamp = THREE.MathUtils.clamp
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = v3(), _w = v3(), _m = new THREE.Matrix4()

// pedals (concert-grand.js): pivots at x = -7.5 / 0 / 7.5, y 5.1, z -7.5,
// a plate ~11 cm long toward the pianist, tipping 0.09 rad when pressed
const PEDAL_X = [-7.5, 0, 7.5]
const pedalPoint = (i, v, d) => v3(PEDAL_X[i], 5.85 + d * Math.sin(0.05 - 0.09 * v), -7.5 + d * Math.cos(0.05 - 0.09 * v))

/** Measure the character's hand (in the hand frame avatar-hands.js uses). */
export function measureHand(J, side) {
  const S = side === 'R' ? '.R' : '.L', s = side === 'R' ? 1 : -1
  const j = n => J[n]
  const W = j(`wrist${S}____head`), k3 = j(`finger3-1${S}____head`)
  const fwd = _v.subVectors(k3, W).normalize().clone()
  const lat = j(`finger5-1${S}____head`).clone().sub(j(`finger2-1${S}____head`))
  lat.addScaledVector(fwd, -lat.dot(fwd)).normalize()
  const up = new THREE.Vector3().crossVectors(lat, fwd).multiplyScalar(s).normalize()
  const coords = p => { const c = p.clone().sub(k3); return [c.dot(lat), c.dot(up), -c.dot(fwd)] }
  const dirc = d => [d.dot(lat), d.dot(up), -d.dot(fwd)]
  const FINGERS = {}
  const AV = { 1: [1.45, 1.05, 0.92], 2: [0.92, 0.84, 0.76], 3: [0.95, 0.87, 0.78], 4: [0.9, 0.82, 0.74], 5: [0.8, 0.72, 0.66] }
  let mid = 0
  for (const f of [1, 2, 3, 4, 5]) {
    const P = [1, 2, 3].map(i => j(`finger${f}-${i}${S}____head`)).concat([j(`finger${f}-3${S}____tail`)])
    const len = [0, 1, 2].map(i => P[i].distanceTo(P[i + 1]))
    if (f === 3) mid = len[0] + len[1] + len[2]
    const d = P[1].clone().sub(P[0]).normalize()
    FINGERS[f] = { len, rad: AV[f].map(r => r * 0.82), base: coords(P[0]), dir: dirc(d), k: f === 1 ? 0.8 : 0.7, ...(f === 1 ? { tilt: 0.75 } : {}) }
  }
  // the thumb's neutral direction points along the hand, a little across
  FINGERS[1].dir = [-0.42, -0.3, -0.86]
  for (const f of [2, 3, 4, 5]) FINGERS[f].dir[1] = 0
  const r = mid / 10.1                 // vs the #030 avatar's middle finger
  // the forearm (elbow → wrist) as seen from the rest hand: a neutral wrist,
  // neither bent sideways nor up or down. FORE_DEV: its sideways angle off
  // the wrist → middle-knuckle line, positive toward the little finger;
  // FORE_ELEV: its angle up out of the back of the hand (radians)
  const fore = W.clone().sub(j(`lowerarm01${S}____head`)).normalize()
  const FORE_DEV = Math.atan2(fore.dot(lat), fore.dot(fwd)), FORE_ELEV = Math.atan2(fore.dot(up), fore.dot(fwd))
  return {
    FORE_DEV, FORE_ELEV,
    FINGERS, WRIST: coords(W), KNUCKLE_Y: 5.9 * r, KNUCKLE_Z: 3.6 * r,
    REACH: [0, 0, 7.4, 8, 7.4, 6.2].map(x => x * r),
    UPPER: j(`upperarm01${S}____head`).distanceTo(j(`lowerarm01${S}____head`)),
    FORE: j(`lowerarm01${S}____head`).distanceTo(W),
    frame: { lat, up, back: fwd.clone().negate() },   // rest hand frame (world)
    scale: r,
  }
}

/**
 * Build the rig for a loaded character (character.js).
 * opts: { seat: Vector3 (hip centre), lean }
 */
export function createRig(ch, { seat: seat0 = v3(0, 64, 42) } = {}) {
  const seatP = v3()
  const { bones, restWorld, joints: J } = ch
  const N = bones.length
  const idx = Object.fromEntries(bones.map((b, i) => [b.name, i]))
  const parent = bones.map(b => (b.parent && b.parent.isBone ? idx[b.parent.name] : -1))
  const restQ = [], restLocalQ = [], restLocalP = [], restHead = []
  for (let i = 0; i < N; i++) {
    const p = v3(), q = new THREE.Quaternion(), s = v3()
    restWorld[i].decompose(p, q, s)
    restQ.push(q); restHead.push(p)
    restLocalQ.push(bones[i].quaternion.clone()); restLocalP.push(bones[i].position.clone())
  }
  const wQ = Array.from({ length: N }, () => new THREE.Quaternion())
  const wP = Array.from({ length: N }, () => v3())
  const set = new Uint8Array(N)
  let stamp = 0
  const done = new Uint32Array(N)
  // world transform of bone i (computed lazily, parents first)
  function solve(i) {
    if (done[i] === stamp) return
    const p = parent[i]
    if (p < 0) { done[i] = stamp; return }
    solve(p)
    wP[i].copy(restLocalP[i]).applyQuaternion(wQ[p]).add(wP[p])
    if (!set[i]) wQ[i].multiplyQuaternions(wQ[p], restLocalQ[i])
    done[i] = stamp
  }
  const B = n => idx[n]
  const pos = n => { const i = B(n); solve(i); return wP[i] }
  const quat = n => { const i = B(n); solve(i); return wQ[i] }
  /** base orientation of bone i: its parent's now times its rest offset */
  function base(i, out) { const p = parent[i]; solve(p); return out.multiplyQuaternions(wQ[p], restLocalQ[i]) }
  function setQ(i, q) { solve(parent[i]); wQ[i].copy(q); set[i] = 1; done[i] = 0; solve(i) }
  /** aim bone i's y axis along dir; optionally turn its hinge (a local axis) toward hingeTo. */
  function aim(i, dir, hingeLocal = null, hingeTo = null, q = new THREE.Quaternion()) {
    base(i, q)
    const cur = _w.copy(Y).applyQuaternion(q)
    _q.setFromUnitVectors(cur, _v.copy(dir).normalize())
    q.premultiply(_q)
    if (hingeLocal) twistToward(q, _v, hingeLocal, hingeTo)
    setQ(i, q)
    return q
  }
  function twistToward(q, axis, local, to) {
    const h = _w.copy(local).applyQuaternion(q)
    h.addScaledVector(axis, -h.dot(axis))
    const t = to.clone().addScaledVector(axis, -to.dot(axis))
    if (h.lengthSq() < 1e-8 || t.lengthSq() < 1e-8) return
    h.normalize(); t.normalize()
    const ang = Math.atan2(axis.dot(new THREE.Vector3().crossVectors(h, t)), h.dot(t))
    q.premultiply(_q2.setFromAxisAngle(axis, ang))
  }
  // hinge axes in each bone's local frame, from the rest pose
  const localOf = (i, worldVec) => worldVec.clone().applyQuaternion(restQ[i].clone().invert()).normalize()

  // ── Arms ──
  const handDims = { L: measureHand(J, 'L'), R: measureHand(J, 'R') }
  // the hand driver uses one set of dims for both hands; take the right one
  // (the build is symmetric)
  const hands = createHandsDriver(handDims.R)
  // the studio's curves over the song (pianist/overrides.js): her lean, and each wrist's lift through the hands
  let overrides = null
  const arm = {}
  for (const side of ['L', 'R']) {
    const S = side === 'R' ? '.R' : '.L', s = side === 'R' ? 1 : -1
    const ua = J[`upperarm01${S}____head`], el = J[`lowerarm01${S}____head`], wr = J[`wrist${S}____head`]
    const hinge = new THREE.Vector3().crossVectors(el.clone().sub(ua), wr.clone().sub(el))
    // a straight arm (a T-pose model): the elbow bends the forearm forward
    if (hinge.length() < 0.05 * el.distanceTo(ua) * wr.distanceTo(el)) hinge.crossVectors(el.clone().sub(ua), v3(0, 0, -1))
    hinge.normalize()
    const f = handDims[side].frame
    const restBasis = new THREE.Matrix4().makeBasis(f.lat, f.up, f.back)
    const i = n => B(n + S)
    arm[side] = {
      s, S, restBasis, restBasisInv: restBasis.clone().invert(),
      ua1: i('upperarm01'), ua2: i('upperarm02'), la1: i('lowerarm01'), la2: i('lowerarm02'), wrist: i('wrist'),
      hingeUA: localOf(i('upperarm01'), hinge), hingeUA2: localOf(i('upperarm02'), hinge),
      hingeLA: localOf(i('lowerarm01'), hinge), hingeLA2: localOf(i('lowerarm02'), hinge),
      UPPER: handDims[side].UPPER, FORE: handDims[side].FORE,
      fingers: [1, 2, 3, 4, 5].map(fg => [1, 2, 3].map(k => i(`finger${fg}-${k}`))),
      drv: hands[side],
    }
  }

  // ── Torso proxy: the elbows steer around the chest and ribs ──
  // Points on the body skin over the ribs and breasts (one per 2.5 cm cell),
  // each with its outward normal, carried by its bone; and each arm's
  // thickness, both measured from this character's mesh in the bind pose.
  // Each frame armPose swings the elbow round the shoulder–wrist line
  // (the wrist and hand stay put), keeping it low and letting the arm rest
  // lightly against the body (steerElbow); only a real overlap lifts it.
  const CLEAR = 0.3, CONTACT = 0.5
  const torso = (() => {
    const m = ch.meshes?.body, g = m?.geometry, si = g?.attributes.skinIndex, sw = g?.attributes.skinWeight
    if (!si || !sw || !ch.skeleton) return null
    const P = g.attributes.position, Nn = g.attributes.normal, sb = ch.skeleton.bones
    const dom = i => { let b = 0, w = -1; for (let k = 0; k < 4; k++) { const x = sw.getComponent(i, k); if (x > w) { w = x; b = si.getComponent(i, k) } } return idx[sb[b].name] }
    const TORSO = /^(breast\.[LR]|spine0[123])$/, cells = new Set(), bi = [], lp = [], ln = []
    const rad = { L: [[], []], R: [[], []] }, p = v3(), nn = v3(), qi = new THREE.Quaternion()
    for (let i = 0; i < P.count; i++) {
      const b = dom(i), name = bones[b].name
      p.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix)
      const am = name.match(/^(upper|lower)arm0[12]\.([LR])$/)
      if (am) { rad[am[2]][am[1] === 'upper' ? 0 : 1].push(p.clone()); continue }
      if (!TORSO.test(name)) continue
      const key = `${Math.floor(p.x / 2.5)},${Math.floor(p.y / 2.5)},${Math.floor(p.z / 2.5)}`
      if (cells.has(key)) continue
      cells.add(key)
      qi.copy(restQ[b]).invert()
      nn.fromBufferAttribute(Nn, i).normalize().applyQuaternion(qi)
      p.sub(restHead[b]).applyQuaternion(qi)
      bi.push(b); lp.push(p.x, p.y, p.z); ln.push(nn.x, nn.y, nn.z)
    }
    if (!bi.length) return null
    // arm radius: median distance of its skin from the bone line (rest pose)
    const radius = (pts, a0, a1) => {
      const A = restHead[B(a0)], ax = restHead[B(a1)].clone().sub(A), len = ax.length(); ax.normalize()
      const d = []
      for (const q of pts) { const r = q.clone().sub(A), u = r.dot(ax); if (u > 0.25 * len && u < 0.85 * len) d.push(r.addScaledVector(ax, -u).length()) }
      d.sort((x, y) => x - y); return d[d.length >> 1] || 4
    }
    for (const sd of ['L', 'R']) {
      arm[sd].rU = radius(rad[sd][0], 'upperarm01.' + sd, 'lowerarm01.' + sd)
      arm[sd].rF = radius(rad[sd][1], 'lowerarm01.' + sd, 'wrist.' + sd)
    }
    const n = bi.length
    return { n, bi: Int16Array.from(bi), lp: Float32Array.from(lp), ln: Float32Array.from(ln), wp: new Float32Array(n * 3), wn: new Float32Array(n * 3), cand: new Int32Array(n) }
  })()
  // shoulder state, also without a body mesh to measure (VRM / glTF models
  // have none: torso is null there). clavLen divides the shrug and the
  // protraction, so it must exist for every model
  for (const sd of ['L', 'R']) {
    arm[sd].phi = 0; arm[sd].protract = 0
    arm[sd].clavLen = Math.hypot(restHead[B('upperarm01.' + sd)].x - restHead[B('clavicle.' + sd)].x, restHead[B('upperarm01.' + sd)].z - restHead[B('clavicle.' + sd)].z) || 14
  }
  const _tp = v3(), _tn = v3()
  // the proxy in world space, after the spine is posed
  function placeTorso() {
    if (!torso) return
    const { n, bi, lp, ln, wp, wn } = torso
    let last = -1
    for (let j = 0; j < n; j++) {
      const b = bi[j]; if (b !== last) { solve(b); last = b }
      _tp.set(lp[j * 3], lp[j * 3 + 1], lp[j * 3 + 2]).applyQuaternion(wQ[b]).add(wP[b])
      _tn.set(ln[j * 3], ln[j * 3 + 1], ln[j * 3 + 2]).applyQuaternion(wQ[b])
      wp[j * 3] = _tp.x; wp[j * 3 + 1] = _tp.y; wp[j * 3 + 2] = _tp.z
      wn[j * 3] = _tn.x; wn[j * 3 + 1] = _tn.y; wn[j * 3 + 2] = _tn.z
    }
  }
  // how far a ball of radius r at (x, y, z) sinks below the skin (cm, > 0 =
  // inside), from the nearest proxy point and its normal; among cand[0..nc)
  function sinkAt(x, y, z, r, nc) {
    const { cand, wp, wn } = torso
    let bd = Infinity, bj = -1
    for (let k = 0; k < nc; k++) {
      const j = cand[k] * 3, dx = x - wp[j], dy = y - wp[j + 1], dz = z - wp[j + 2], d = dx * dx + dy * dy + dz * dz
      if (d < bd) { bd = d; bj = j }
    }
    if (bj < 0 || bd > (r + 6) ** 2) return -Infinity
    return r - ((x - wp[bj]) * wn[bj] + (y - wp[bj + 1]) * wn[bj + 1] + (z - wp[bj + 2]) * wn[bj + 2])
  }
  // the deepest the arm sinks with its elbow at E: along the upper arm from
  // 55% out (nearer the shoulder the arm rests against the side of the chest,
  // as a real one does) and the
  // first third of the forearm
  const U_AT = [0.55, 0.7, 0.85, 1], F_AT = [0.15, 0.3]
  function armSink(a, S, E, W, nc) {
    let worst = -Infinity
    for (const u of U_AT) worst = Math.max(worst, sinkAt(S.x + (E.x - S.x) * u, S.y + (E.y - S.y) * u, S.z + (E.z - S.z) * u, a.rU, nc))
    for (const u of F_AT) worst = Math.max(worst, sinkAt(E.x + (W.x - E.x) * u, E.y + (W.y - E.y) * u, E.z + (W.z - E.z) * u, a.rF, nc))
    return worst
  }
  // ── Hand over hand: the crossing arm goes over the other ──
  // When the hands cross (or come within a hand's width), the arm whose hand
  // is further across the body goes over: the other is posed first, and its
  // upper arm, forearm and hand become capsules the crossing arm steers its
  // elbow to clear, from above (a point under the other arm counts as
  // inside it).
  const under = { on: false, seg: Array.from({ length: 4 }, () => v3()), r: [0, 0, 2.2] }
  const _sa = v3(), _sb = v3(), _sc = v3()
  // distance from point p to segment ab, and how far p is above its nearest point
  function segDist(p, a, b) {
    _sa.subVectors(b, a); const L2 = _sa.lengthSq()
    const t = L2 > 1e-6 ? clamp(_sb.subVectors(p, a).dot(_sa) / L2, 0, 1) : 0
    _sc.copy(a).addScaledVector(_sa, t)
    return [p.distanceTo(_sc), p.y - _sc.y]
  }
  const O_U = [0.5, 0.75, 1], O_F = [0.2, 0.4, 0.6, 0.8]
  function overlapUnder(a, S, E, W) {
    if (!under.on || under.arm === a) return 0
    const g = under.seg
    let worst = -Infinity
    const test = (p, r) => {
      for (let k = 0; k < 3; k++) {
        const [d, up] = segDist(p, g[k], g[k + 1]), need = r + under.r[k] + 0.5
        // below the other arm: as if inside it, by how far it would have to rise
        const pen = up >= 0 ? need - d : need + d * 0.5
        if (pen > worst) worst = pen
      }
    }
    for (const u of O_U) test(_E2.copy(S).lerp(E, u), a.rU)
    for (const u of O_F) test(_E2.copy(E).lerp(W, u), a.rF)
    return Math.max(0, worst)
  }
  const _E2 = v3()
  const PHIS = Array.from({ length: 25 }, (_, i) => (i - 12) * 0.1)
  const PHI_RATE = 5
  const _bn = v3(), _p0 = v3(), _E = v3()
  /** Swing the elbow (pole0 ⟂ n) round n until the arm clears the torso. */
  function steerElbow(a, S, W, n, U, cosA, sinA, pole0, dt) {
    if (!torso || sinA < 0.05) { a.phi = 0; a.sink = -Infinity; if (torso) a.protract = Math.max(0, a.protract - dt * 4); return pole0 }
    // the proxy points this arm can touch
    const { n: N, wp, cand } = torso, R2 = (U + 12) ** 2
    let nc = 0
    for (let j = 0; j < N; j++) { const dx = wp[j * 3] - S.x, dy = wp[j * 3 + 1] - S.y, dz = wp[j * 3 + 2] - S.z; if (dx * dx + dy * dy + dz * dz < R2) cand[nc++] = j }
    _bn.crossVectors(n, pole0).normalize()
    const elbow = (phi, out) => out.copy(S).addScaledVector(n, U * cosA)
      .addScaledVector(pole0, U * sinA * Math.cos(phi)).addScaledVector(_bn, U * sinA * Math.sin(phi))
    // Elbows stay low (a pianist's upper arm hangs, "an egg under the
    // arm"), the forearm passing under the bust. So the angle is chosen by
    // cost: the arm resting against the body (up to CONTACT cm into the
    // skin: soft tissue gives) is cheap, sinking deeper is dear, and every
    // centimetre the elbow rises above where it would hang costs (a lot,
    // unless the hand is crossing the body: below). Swinging out or back
    // costs a little, and changing course a little more.
    // Lifting is for hands that cross the body: while the wrist is on its
    // own side, the elbow keeps to its hang (it may swing out or back); as
    // the hand passes the middle toward the other shoulder (hand over hand,
    // both hands close together) it may rise, freely once past that
    // shoulder, since only then would the upper arm cross the chest.
    const c = pos('spine01'), half = Math.abs(S.x - c.x) || 14
    const across = clamp(-a.s * (W.x - c.x) / half, 0, 1)
    const liftCost = under.on && under.arm !== a ? 2.5 : 2.5 + 40 * (1 - across) ** 2
    const y0 = elbow(0, _E).y
    let best = a.phi, bestCost = Infinity
    for (const phi of PHIS) {
      elbow(phi, _E)
      const sink = armSink(a, S, _E, W, nc)
      const cost = 3 * Math.max(0, sink + CLEAR) + 40 * Math.max(0, sink - CONTACT) + 30 * overlapUnder(a, S, _E, W)
        + liftCost * Math.max(0, _E.y - y0) + 0.3 * Math.abs(phi) + 0.5 * Math.abs(phi - a.phi)
      if (cost < bestCost) { bestCost = cost; best = phi }
    }
    // (and no faster than PHI_RATE rad/s: the elbow swings round, it doesn't
    // flip from one side of the arm to the other in a frame)
    const dphi = (best - a.phi) * (dt > 0 ? 1 - Math.exp(-dt / 0.06) : 1)
    a.phi += dt > 0 && dt < 0.2 ? clamp(dphi, -PHI_RATE * dt, PHI_RATE * dt) : dphi
    a.sink = armSink(a, S, elbow(a.phi, _E), W, nc)
    a.over = overlapUnder(a, S, _E, W)
    a.drv.lift = _E.y - y0   // how far the steering raised the elbow (cm)
    // Proximal leads distal: before the hand rises for a stroke the elbow is
    // already on its way up (swung up and out about the shoulder-wrist line,
    // the hand staying where it is), and on the way down it drops first, the
    // hand following. From the stroke the hand will make 80 ms from now.
    let lead = 0
    const st = a.drv.stroke
    if (st && state.elbowLead > 0) {
      // (the arm's own lift: a bounce from the wrist, repeated chords and
      // octaves, moves the hand alone, not the elbow)
      const tm = state.songT + hands.lead, y1 = st.at(tm)[3], y2 = st.at(tm + 0.08)[3]
      lead = clamp(0.045 * state.elbowLead * (y2 - y1), -0.12, 0.35)
      if (lead) {
        // which way round raises the elbow
        const up = elbow(a.phi + 0.1, _E2).y > elbow(a.phi - 0.1, _E).y ? 1 : -1
        lead *= up
      }
    }
    a.elbowLead = lead
    // what the elbow cannot clear, the shoulder does: it rolls forward
    // (protraction, up to 7 cm), which also lets the elbow bend more. Fed
    // back into the next frame's clavicle (pose)
    if (a.sink > CONTACT) a.protract = Math.min(7, a.protract + dt * 25 * (a.sink - CONTACT))
    else if (a.sink < 0) a.protract = Math.max(0, a.protract - dt * 4)
    // (the lead too: which way round raises the elbow can flip as the arm
    // turns, and the swing it adds must not)
    const goal = a.phi + lead
    a.ph = a.ph == null || !(dt > 0 && dt < 0.2) ? goal : a.ph + clamp(goal - a.ph, -PHI_RATE * dt, PHI_RATE * dt)
    const ph = a.ph
    return _p0.copy(pole0).multiplyScalar(Math.cos(ph)).addScaledVector(_bn, Math.sin(ph))
  }

  // ── Legs ──
  const leg = {}
  for (const side of ['L', 'R']) {
    const S = side === 'R' ? '.R' : '.L'
    const i = n => B(n + S)
    const hip = J[`upperleg01${S}____head`], knee = J[`lowerleg01${S}____head`], ank = J[`foot${S}____head`], ball = J[`toe2-1${S}____head`]
    leg[side] = {
      ul1: i('upperleg01'), ul2: i('upperleg02'), ll1: i('lowerleg01'), ll2: i('lowerleg02'), foot: i('foot'),
      T: hip.distanceTo(knee), Sh: knee.distanceTo(ank), F: ank.distanceTo(ball),
      footRest: ball.clone().sub(ank).normalize(),   // ankle → ball, world rest
      hingeX: [i('upperleg01'), i('upperleg02'), i('lowerleg01'), i('lowerleg02'), i('foot')].map(b => localOf(b, v3(1, 0, 0))),
      heelDrop: ank.y,                               // ankle above the floor with the foot flat
    }
  }

  // ── Spine, neck, head ──
  const SPINE = ['spine05', 'spine04', 'spine03', 'spine02', 'spine01'].map(B)
  const NECK = ['neck01', 'neck02', 'neck03'].map(B), HEAD = B('head')
  const EYES = [B('eye.L'), B('eye.R')]
  // the eyeballs turn about their centres (the eye bones sit at the cornea)
  const eyeCenter = [v3(), v3()], eyeCenterLocal = [v3(), v3()]
  // (re-read after a face morph moves the eyes: character.js setFace)
  function measureEyes() {
    const p = ch.parts.eyes.geometry.attributes.position.array, n = [0, 0]
    eyeCenter.forEach(c => c.set(0, 0, 0))
    for (let i = 0; i < p.length; i += 3) { const k = p[i] < 0 ? 0 : 1; eyeCenter[k].x += p[i]; eyeCenter[k].y += p[i + 1]; eyeCenter[k].z += p[i + 2]; n[k]++ }
    eyeCenter.forEach((c, k) => c.multiplyScalar(1 / n[k]))
    // centre in the eye bone's own frame (rest)
    EYES.forEach((i, k) => eyeCenterLocal[k].copy(eyeCenter[k]).sub(restHead[i]).applyQuaternion(restQ[i].clone().invert()))
  }
  measureEyes()
  const eyeMoved = new Uint8Array(N)
  const ROOT = B('root')
  const rootRestP = restHead[ROOT].clone()
  const hipMid = J['upperleg01.L____head'].clone().add(J['upperleg01.R____head']).multiplyScalar(0.5)
  const rootFromHip = rootRestP.clone().sub(hipMid)
  const state = {
    lean: 0.2, side: 0, turn: 0, demand: v3(), headYaw: 0, headPitch: 0, breath: 0,
    pedal: [0, 0, 0], leftOnUna: 0, eyeLimit: 0.16, lidClose: 0.56, lidSign: -1, gaze: v3(0, 76, 2), t: 0,
  }
  const Rb = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQ = new THREE.Quaternion()
  const bodyRot = (f, out) => out.setFromEuler(e.set(0, state.turn * f, 0, 'YXZ'))
    .multiply(_q2.setFromEuler(new THREE.Euler(-state.lean * f, 0, -state.side * f, 'YXZ')))

  function pose(dt) {
    stamp++
    set.fill(0)
    state.t += dt
    // root: hips on the bench, a slight forward tilt of the pelvis
    const r = ROOT
    const pelvisTilt = state.stand ? state.lean * 0.7 : 0.06 + state.lean * 0.25
    const seat = seatP.copy(seat0); seat.z -= state.reachSlide || 0
    if (state.stand) seat.set(seat0.x, hipMid.y - 0.6, seat0.z)
    wQ[r].setFromEuler(new THREE.Euler(-pelvisTilt, state.turn * 0.25, 0, 'YXZ')).multiply(restQ[r])
    wP[r].copy(rootFromHip).applyQuaternion(_q.setFromEuler(new THREE.Euler(-pelvisTilt, 0, 0))).add(seat)
    // weight on one sit bone: the pelvis rolls about the loaded one (7 cm off
    // centre, on the bench), so the other hip lifts
    const hr = state.hipRoll
    if (hr) {
      const pivot = v3(Math.sign(hr) * 7, seat.y - 8.6, seat.z), Rz = _q.setFromAxisAngle(v3(0, 0, 1), -hr)
      wQ[r].premultiply(Rz)
      wP[r].sub(pivot).applyQuaternion(Rz).add(pivot)
    }
    set[r] = 1; done[r] = stamp
    // spine: the bend is spread up the column (more in the chest), breathing in the chest
    const fr = [0.12, 0.3, 0.52, 0.78, 1.0]
    const breath = Math.sin(state.t * 2 * Math.PI * 0.23) * state.breathAmp
    for (let k = 0; k < 5; k++) {
      const i = SPINE[k]
      bodyRot(fr[k], Rb)
      if (hr) Rb.premultiply(_q.setFromAxisAngle(v3(0, 0, 1), -hr * (1 - 0.75 * fr[k])))
      if (k === 3) Rb.multiply(_q.setFromAxisAngle(v3(1, 0, 0), 0.012 * breath))
      if (k === 4) Rb.multiply(_q.setFromAxisAngle(v3(1, 0, 0), -0.008 * breath))
      wQ[i].multiplyQuaternions(Rb, restQ[i])
      wQ[i].premultiply(_q.setFromEuler(new THREE.Euler(-pelvisTilt, 0, 0)))
      set[i] = 1; done[i] = 0
      solve(i)
    }
    // shoulders rise a hair with each breath
    for (const sd of ['.L', '.R']) {
      const c = B('clavicle' + sd)
      base(c, tmpQ)
      tmpQ.premultiply(_q.setFromAxisAngle(v3(0, 0, 1).applyQuaternion(wQ[SPINE[4]]), (sd === '.L' ? 1 : -1) * -(0.01 * (breath + 1) + state.exShrug)))
      // the shoulder rolled forward to keep the upper arm off the chest (steerElbow)
      const am = arm[sd[1]]
      // proximal leads distal: the shoulder rises with the hand's stroke but
      // a moment earlier (and comes down earlier), carrying the elbow, so the
      // hand follows the arm (state.elbowLead)
      const st = am.drv.visible && state.elbowLead > 0 ? am.drv.stroke : null
      const up = st ? Math.min(2.5, 0.14 * state.elbowLead * st.at(state.songT + hands.lead + 0.1)[3]) : 0
      am.shoulderUp = up
      if (up) tmpQ.premultiply(_q.setFromAxisAngle(v3(0, 0, 1).applyQuaternion(wQ[SPINE[4]]), (sd === '.L' ? 1 : -1) * -up / am.clavLen))
      if (am.protract) tmpQ.premultiply(_q.setFromAxisAngle(Y, (sd === '.L' ? -1 : 1) * am.protract / am.clavLen))
      setQ(c, tmpQ)
    }

    // arms and hands
    placeTorso()
    // which arm goes over (see overlapUnder)
    under.on = false
    const dl = arm.L.drv, dr = arm.R.drv
    let order = ['L', 'R']
    // The gap between the wrists, now and where the hands are going (the
    // baked placement, CROSS_AHEAD s on): the crossing hand's wrist is
    // already rising as it comes over, not once it has arrived
    // ...and between the hands themselves: one hand's fingers among the
    // other's (the left hand reaching over to a key just above the right
    // hand's thumb) counts as crossed, wrists apart or not
    let gap = dl.visible && dr.visible ? Math.min(dr.joints.W.x - dl.joints.W.x, tipGap(dl, dr) + TIP_GAP) : Infinity
    // (further ahead, PREP_AHEAD s, the hand that will go over is already
    // being lifted: prep, the nearest the wrists come in that time)
    // and moveL / moveR, how far each hand travels across meanwhile: the one
    // that comes over is the one that travels)
    let prep = Infinity, moveL = 0, moveR = 0
    if (gap < Infinity) for (const tau of PREP_AHEAD) {
      const tm = state.songT + hands.lead + tau
      if (!dl.wristAt(tm, _cl) || !dr.wristAt(tm, _cr)) continue
      if (tau <= CROSS_AHEAD) gap = Math.min(gap, _cr.x - _cl.x)
      if (_cr.x - _cl.x < prep) { prep = _cr.x - _cl.x; moveL = _cl.x - dl.joints.W.x; moveR = dr.joints.W.x - _cr.x }
    }
    if (gap < 8) {
      const c = pos('spine01').x
      // how far across the body each hand reaches: its furthest pressed
      // fingertip (else its wrist), so the hand that has crossed over to a
      // key goes over, even when its wrist lags behind
      // ...and how far it has come over from where it plays around this
      // moment (its baked wrist over ±0.6 s): the hand that leaps across
      // and back goes over the one that stays, as Bach writes it (the left
      // hand's single notes over the right hand's run in Variation 5)
      const acrossOf = a => -a.s * (reachX(a.drv) - c) + 2 * excursion(a)
      // the arm further across the body goes over; the one that already is
      // stays over until the other is clearly further (no flicker as they pass)
      const dA = acrossOf(arm.L) - acrossOf(arm.R)
      // (as a crossing begins: the hand already lifted for it, coming over)
      // ...unless the score says which hand is playing across the other
      // (hands.crossAt): that one, as a pianist reads it
      const xL = hands.crossAt('L', state.songT), xR = hands.crossAt('R', state.songT)
      // A hand that has gone over stays the one over (and the other the one
      // under) through the crossing and into the next within KEEP_OVER s,
      // as a pianist keeps the same hand on top through a passage: either
      // hand can be on top in any crossing, so nothing in the passage needs
      // them to swap (the right hand's run passing below the left's held
      // note stays under it). A fresh crossing, after a pause: the hand the
      // score sends across (crossAt), else the one lifted for it, else the
      // one further across.
      // The score's say first (hands.crossAt: the hand that jumps over the one
      // that keeps playing), which only changes from one passage to the next;
      // between its notes, the hand that was over stays over
      const kept = state.overArm || (recentOver() ? state.lastOver : null)
      const other = h => (h === 'L' ? 'R' : 'L')
      const over = Math.abs(xL - xR) > 0.2 ? (xL > xR ? 'L' : 'R') : kept || state.prepArm || (dA > 0 ? 'L' : 'R'), below = other(over)
      state.overArm = over; state.lastOver = over; state.overT = state.songT
      order = [below, over]
      armPose(arm[below], dt)
      const b = arm[below], g = under.seg
      g[0].copy(pos(bones[b.ua1].name)); g[1].copy(pos(bones[b.la1].name)); g[2].copy(b.drv.joints.W); g[3].copy(b.drv.joints.M)
      under.r[0] = b.rU ?? 4; under.r[1] = b.rF ?? 2.7
      under.arm = b; under.on = true
      armPose(arm[over], dt)
      // the crossing hand comes in from above: its wrist rises as the hands
      // close in (up to ~50°) and the lower one flattens a little (~11°
      // down), set for the drivers' next frame
      // (less while its thumb plays: from a wrist that high the thumb, which
      // hangs from the side of the hand, cannot reach the key)
      const thumb = arm[over].drv.diag.press[0]
      const u = clamp((8 - gap) / 10, 0, 1)
      arm[over].drv.setDepth(-3.5 * u); arm[below].drv.setDepth(1.5 * u)
      // ...and higher: a little as it comes over, and as much more as its
      // palm and fingers still meet the other hand (measured on this frame's
      // joints, for the next; let down only once well clear, and remembered
      // for a second after, so a passage that crosses again and again comes
      // over at the height it needed the last time)
      const pen = handsOverlap(arm[over], arm[below])
      const ov = arm[over]
      ov.clearLift = pen > 0.3 ? Math.min(CROSS_LIFT_MAX, (ov.clearLift || 0) + 0.3 * pen) : pen < -0.3 ? Math.max(0, (ov.clearLift || 0) - dt * 2) : ov.clearLift || 0
      ov.drv.setLift(Math.min(CROSS_LIFT_MAX, CROSS_LIFT * Math.max(u, over === 'L' ? xL : xR) + ov.clearLift)); arm[below].drv.setLift(-CROSS_DROP * u)
      arm[over].drv.setPitch(0.85 * (1 - 0.6 * thumb) * u); arm[below].drv.setPitch(-0.2 * clamp((8 - gap) / 10, 0, 1))
    } else {
      for (const side of order) armPose(arm[side], dt); dl.setPitch(0); dr.setPitch(0); dl.setDepth(0); dr.setDepth(0)
      for (const a of [arm.L, arm.R]) a.clearLift = Math.max(0, (a.clearLift || 0) - dt)
      state.overArm = null
      // a crossing coming: the hand that will go over (the one coming
      // across from where it plays) rises toward it, the other stays
      // (the score's crossing first: hands.crossAt rises before its note)
      const xL = hands.crossAt('L', state.songT), xR = hands.crossAt('R', state.songT)
      let up = null, k = clamp((8 - prep) / 10, 0, 1)
      const recent = recentOver() ? state.lastOver : null
      // (inside a passage, the hand that has been over; a fresh one, as above)
      if (Math.max(xL, xR) > 0.05) { up = arm[Math.abs(xL - xR) > 0.2 ? (xL > xR ? 'L' : 'R') : recent || (xL > xR ? 'L' : 'R')]; k = Math.max(k, Math.max(xL, xR)) }
      else if (prep < 8) up = recent ? arm[recent] : moveL > moveR ? arm.L : arm.R
      state.prepArm = up === arm.L ? 'L' : up === arm.R ? 'R' : null
      for (const a of [arm.L, arm.R]) a.drv.setLift(a === up ? Math.min(CROSS_LIFT_MAX, CROSS_LIFT * k + a.clearLift) : 0)
    }
    // head: look toward the hands, partly (the eyes take the rest)
    headPose(dt)
    // legs onto the pedals
    for (const side of ['L', 'R']) legPose(side)
    // hands at rest (no song, or after the end): now that the thighs are placed
    for (const side of ['L', 'R']) {
      const a = arm[side]
      if (a.restPending) { a.restPending = false; restPose(a, restMode() || 'lap') }
      else if (state.lap > 0 && a.drv.visible) toLap(a, state.lap)
      else if (a.rest > 0 && a.drv.visible) toLap(a, a.rest, 'lap')   // (one hand's rest mid-piece: always the lap)
    }
    // write locals
    for (let i = 0; i < N; i++) {
      solve(i)
      const p = parent[i]
      if (p < 0) { bones[i].position.copy(wP[i]); bones[i].quaternion.copy(wQ[i]); continue }
      bones[i].quaternion.multiplyQuaternions(_q.copy(wQ[p]).invert(), wQ[i])
      if (eyeMoved[i]) bones[i].position.copy(wP[i]).sub(wP[p]).applyQuaternion(_q)
    }
  }

  const tE = v3(), tW = v3(), dir = v3(), pole = v3(), hingeNow = v3()
  // The hands crossed: how far (cm) the hand over still meets the one under,
  // as capsules on the drivers' joints (the end of the forearm, the palm
  // from the wrist to each knuckle, each phalanx); < 0: that far clear.
  // CROSS_LIFT: how much higher the hand over is carried as it comes over,
  // CROSS_LIFT_MAX at most, with what the overlap asks for (and as high as
  // its pressed fingers still reach their keys: hand-driver.js)
  const CROSS_LIFT = 1.2, CROSS_LIFT_MAX = 3
  // how long (s) the hand that went over stays the one to go over
  const KEEP_OVER = 3
  // (and not after a seek back past it)
  const recentOver = () => { const d = state.songT - (state.overT ?? -Infinity); return d >= 0 && d < KEEP_OVER }
  // ...and how much lower the hand under it is held (its fingers flatter)
  const CROSS_DROP = 1
  const R_FORE = 2.4, R_PALM = 1.6, R_PHAL = [0.9, 0.8, 0.7], R_THUMB = [1.1, 0.95, 0.85]
  const capsOf = (a, out) => {
    const J = a.drv.joints
    let n = 0
    const put = (p, q, r) => { const c = out[n] || (out[n] = [v3(), v3(), 0]); c[0].copy(p); c[1].copy(q); c[2] = r; n++ }
    put(_cw.copy(pos(bones[a.la1].name)).lerp(J.W, 0.6), J.W, R_FORE)
    for (let f = 1; f <= 5; f++) {
      const P = J.fingers[f]
      put(J.W, P[0], R_PALM)
      for (let k = 0; k < 3; k++) put(P[k], P[k + 1], (f === 1 ? R_THUMB : R_PHAL)[k])
    }
    out.n = n
    return out
  }
  const _capA = [], _capB = [], _cw = v3()
  function handsOverlap(over, under) {
    const A = capsOf(over, _capA), B = capsOf(under, _capB)
    let worst = -Infinity
    for (let i = 0; i < A.n; i++) for (let j = 0; j < B.n; j++) {
      const pen = A[i][2] + B[j][2] - segSegDist(A[i][0], A[i][1], B[j][0], B[j][1])
      if (pen > worst) worst = pen
    }
    return worst
  }
  // closest distance between segments p1q1 and p2q2
  const _sd1 = v3(), _sd2 = v3(), _sr = v3(), _sc1 = v3(), _sc2 = v3()
  function segSegDist(p1, q1, p2, q2) {
    _sd1.subVectors(q1, p1); _sd2.subVectors(q2, p2); _sr.subVectors(p1, p2)
    const a = _sd1.dot(_sd1), e = _sd2.dot(_sd2), f = _sd2.dot(_sr)
    let sc, tc
    if (a < 1e-9 && e < 1e-9) return _sr.length()
    if (a < 1e-9) { sc = 0; tc = clamp(f / e, 0, 1) }
    else {
      const c = _sd1.dot(_sr)
      if (e < 1e-9) { tc = 0; sc = clamp(-c / a, 0, 1) }
      else {
        const b = _sd1.dot(_sd2), den = a * e - b * b
        sc = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0
        tc = (b * sc + f) / e
        if (tc < 0) { tc = 0; sc = clamp(-c / a, 0, 1) } else if (tc > 1) { tc = 1; sc = clamp((b - c) / a, 0, 1) }
      }
    }
    _sc1.copy(p1).addScaledVector(_sd1, sc); _sc2.copy(p2).addScaledVector(_sd2, tc)
    return _sc1.distanceTo(_sc2)
  }
  // the gap between the hands' fingertips: the right hand's leftmost
  // pressed tip less the left hand's rightmost (negative: interleaved). Plus TIP_GAP it
  // compares with the gap between the wrists (crossed below 8 cm): only
  // fingers actually among the other hand's count, not two hands playing
  // side by side with their thumbs close
  const TIP_GAP = 8
  const tipX = (d, f) => d.joints.fingers[f][3].x
  // (pressed fingertips only, and only while both hands press: a free
  // finger hovering over the other hand's keys is not a crossing)
  const handX = (d, pick) => {
    let x = null
    for (let f = 1; f <= 5; f++) if (d.diag.press[f - 1] > 0.2) x = x == null ? tipX(d, f) : pick(x, tipX(d, f))
    return x
  }
  const tipGap = (dl, dr) => { const r = handX(dr, Math.min), l = handX(dl, Math.max); return r == null || l == null ? Infinity : r - l }
  function reachX(d) {
    const s = d.side === 'R' ? 1 : -1
    let x = null
    for (let f = 1; f <= 5; f++) if (d.diag.press[f - 1] > 0.2) { const t = tipX(d, f); if (x == null || -s * t > -s * x) x = t }
    return x ?? d.joints.W.x
  }
  const _ex = v3()
  function excursion(a) {
    let sx = 0, n = 0
    for (let tau = -0.6; tau <= 0.6 + 1e-6; tau += 0.15) if (a.drv.wristAt(state.songT + hands.lead + tau, _ex)) { sx += _ex.x; n++ }
    return n ? -a.s * (a.drv.joints.W.x - sx / n) : 0
  }
  // how far ahead (s) a crossing is seen coming (the last CROSS_AHEAD s of
  // it count as crossed; the rest only lifts the hand that will go over)
  const CROSS_AHEAD = 0.18, PREP_AHEAD = [0.06, 0.12, 0.18, 0.24, 0.3, 0.36]
  const _cl = v3(), _cr = v3()
  function armPose(a, dt) {
    const S = pos(bones[a.ua1].name)
    const d = a.drv
    d.shoulder.copy(S)
    const Jd = d.joints
    if (!d.visible || state.stand) {
      d.setElbow(null)
      // (seated: posed after the legs, restPose, as it rests on her thighs or the bench)
      if (state.stand) restArm(a); else a.restPending = true
      return
    }
    // two-bone IK, elbows out and down, as the driver
    const reach = () => {
      tW.copy(Jd.W)
      const v = _v.subVectors(tW, S)
      let L = v.length()
      const maxL = a.UPPER + a.FORE - 0.05
      a.deficit = L - maxL   // > 0: the wrist is out of this arm's reach (body() leans in)
      a.deficitDir = (a.deficitDir || v3()).copy(v).divideScalar(L || 1)   // ...and which way
      if (L > maxL) { tW.copy(S).addScaledVector(v.normalize(), maxL); L = maxL }
      dir.subVectors(tW, S).normalize()
      const cosA = clamp((a.UPPER ** 2 + L * L - a.FORE ** 2) / (2 * a.UPPER * L), -1, 1)
      return [cosA, Math.sqrt(1 - cosA * cosA)]
    }
    let [cosA, sinA] = reach()
    const n = dir
    pole.set(a.s * 0.6, -0.75, 0.3).addScaledVector(n, -pole.dot(n)).normalize()
    pole.copy(steerElbow(a, S, tW, n, a.UPPER, cosA, sinA, pole, dt))
    tE.copy(S).addScaledVector(n, a.UPPER * cosA).addScaledVector(pole, a.UPPER * sinA)
    // The elbow, for the driver: it keeps the wrist within what a wrist can
    // bend on this forearm (hand-driver.js WRIST_RANGE), from where the elbow
    // was last frame. When the arm has moved on too far for that (a leap, the
    // elbow leading a stroke), the hand is placed again for this elbow and
    // the arm follows it, keeping its swing.
    d.setElbow(tE)
    if (d.wristExcess(tE) > 0.01) {
      d.redo()
      ;[cosA, sinA] = reach()
      pole.addScaledVector(n, -pole.dot(n)).normalize()
      tE.copy(S).addScaledVector(n, a.UPPER * cosA).addScaledVector(pole, a.UPPER * sinA)
      d.setElbow(tE)
    }
    hingeNow.crossVectors(_v.subVectors(tE, S), _w.subVectors(tW, tE)).normalize()
    const up = tE.clone().sub(S)
    aim(a.ua1, up, a.hingeUA, hingeNow)
    aim(a.ua2, up, a.hingeUA2, hingeNow)
    const fo = tW.clone().sub(tE)
    aim(a.la1, fo, a.hingeLA, hingeNow)
    aim(a.la2, fo, a.hingeLA2, hingeNow)
    // hand: map the rest hand frame onto the driver's: its yaw, the wrist
    // raised about the knuckle line (the driver's setPitch for crossings
    // plus the wrist stroke's tilt: both moved the joints) and the forearm's
    // roll (the driver rolled the knuckles by it; positive = the
    // little-finger side down), as the driver itself keeps the wrist (handAxes)
    const pitch = d.pitch + (d.strokeTilt || 0)
    const roll = d.handRoll ?? Math.asin(clamp(-Jd.R.clone().multiplyScalar(a.s).y, -0.45, 0.45))
    const { lat: e0, up: e1, back: e2 } = d.handAxes(d.hand.yaw, pitch, roll)
    const Mh = new THREE.Matrix4().makeBasis(e0, e1, e2).multiply(a.restBasisInv)
    const qh = new THREE.Quaternion().setFromRotationMatrix(Mh).multiply(restQ[a.wrist])
    // forearm pronation: spread the twist between hand and forearm along the forearm
    const qb = base(a.wrist, new THREE.Quaternion())
    const D = qh.clone().multiply(qb.clone().invert())
    const ax = fo.clone().normalize()
    const proj = D.x * ax.x + D.y * ax.y + D.z * ax.z
    let tw = 2 * Math.atan2(proj, D.w)
    if (tw > Math.PI) tw -= 2 * Math.PI
    if (tw < -Math.PI) tw += 2 * Math.PI
    for (const [bi, f] of [[a.la1, 0.45], [a.la2, 0.85]]) {
      const q = wQ[bi].clone().premultiply(_q2.setFromAxisAngle(ax, tw * f))
      setQ(bi, q)
    }
    setQ(a.wrist, qh)
    // fingers: aim each phalanx along the driver's joints
    for (let f = 0; f < 5; f++) {
      const P = Jd.fingers[f + 1]
      for (let k = 0; k < 3; k++) aim(a.fingers[f][k], _w.subVectors(P[k + 1], P[k]).clone())
    }
  }
  // ── After the piece: the hands come down to rest in her lap ──
  // (state.lapRest, on by default.) Once the hands have lifted off the last
  // chord and come in to the middle (hand-driver.js ENDING, to ~2.2 s), they
  // go down to her lap over 2.2 s. The wrist travels a curve from where the
  // driver holds it, first back toward her and a little up (clear of the
  // keyboard's front edge, 73 cm high), then down onto her thigh: an arm
  // solved to each point on it (restArm's IK), the hand and fingers easing
  // to their relaxed rest pose on the forearm. Each arm bone is blended from
  // the driven pose into that over the first third, in world space, parent
  // first. On the page the picture runs on 6 s past the end (AFTER_END); an
  // export needs Render → Tail after the end of 4 s or more to show it.
  const LAP = [1.8, 4.0]
  state.lap = 0
  // where the hands go after the end: 'lap', 'sides' (on the bench beside her),
  // or 'none' (they stay where the last chord left them); state.lapRest (older
  // pages: true / false) when restAfter is not set
  const restMode = () => state.restAfter ? (state.restAfter === 'none' ? null : state.restAfter) : state.lapRest === false ? null : 'lap'
  const lapAt = t => restMode() && !state.stand ? THREE.MathUtils.smootherstep(t, (hands.endT ?? Infinity) + LAP[0], (hands.endT ?? Infinity) + LAP[1]) : 0

  // ── What a resting hand lies on ──
  // Her thighs as tapered elliptical tubes along the thigh bone (hip joint to
  // knee), their top (her front, standing) and side radii measured from the
  // body mesh in the bind pose; and the bench top beside her (the page's seat
  // is 8.6 cm above it, see 045_pathtracer.html SEAT). A dress adds PAD.
  const PAD = 1.2, BENCH_DROP = 8.6
  const thigh = (() => {
    const out = {}, m = ch.meshes?.body, g = m?.geometry, si = g?.attributes.skinIndex, sw = g?.attributes.skinWeight
    for (const sd of ['L', 'R']) {
      const top = [[], [], [], []], side = [[], [], [], []]
      const A = restHead[B('upperleg01.' + sd)], K = restHead[B('lowerleg01.' + sd)]
      if (si && sw && A && K) {
        const ax = K.clone().sub(A), len = ax.length(); ax.normalize()
        const P = g.attributes.position, sb = ch.skeleton.bones, p = v3(), q = v3()
        for (let i = 0; i < P.count; i++) {
          let bb = 0, w = -1; for (let k = 0; k < 4; k++) { const x = sw.getComponent(i, k); if (x > w) { w = x; bb = si.getComponent(i, k) } }
          if (!/^upperleg0[12]\.[LR]$/.test(sb[bb].name) || !sb[bb].name.endsWith(sd)) continue
          p.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix).sub(A)
          const u = p.dot(ax) / len; if (u < 0.05 || u > 0.95) continue
          q.copy(p).addScaledVector(ax, -u * len)
          const bin = Math.min(3, Math.floor(u * 4))
          // (standing, she faces -z: her front is the top of the seated thigh)
          if (-q.z > 0.6 * q.length()) top[bin].push(-q.z)
          if (Math.abs(q.x) > 0.6 * q.length()) side[bin].push(Math.abs(q.x))
        }
      }
      const p90 = (l, d) => { if (l.length < 5) return d; l.sort((x, y) => x - y); return l[Math.floor(0.9 * (l.length - 1))] }
      out[sd] = { top: top.map((l, k) => p90(l, [8, 7.5, 6.5, 5.5][k])), side: side.map((l, k) => p90(l, [9, 8, 7, 6][k])) }
    }
    return out
  })()
  // how much flesh each hand bone has on its palm side (the thumb: all round),
  // from the body mesh in the bind pose: wrist, the palm along each
  // metacarpal, each phalanx (90th percentile of its vertices' offset from
  // its bone, toward the palm)
  const flesh = (() => {
    const out = {}, m = ch.meshes?.body, g = m?.geometry, si = g?.attributes.skinIndex, sw = g?.attributes.skinWeight
    for (const sd of ['L', 'R']) {
      const f = handDims[sd].frame, down = f.up.clone().negate(), S = '.' + sd
      const segOf = { ['wrist' + S]: ['wrist' + S, 'finger3-1' + S] }
      for (let k = 1; k <= 5; k++) {
        segOf[`metacarpal${k}${S}`] = [`metacarpal${k}${S}`, `finger${k}-1${S}`]
        segOf[`finger${k}-1${S}`] = [`finger${k}-1${S}`, `finger${k}-2${S}`]
        segOf[`finger${k}-2${S}`] = [`finger${k}-2${S}`, `finger${k}-3${S}`]
        segOf[`finger${k}-3${S}`] = [`finger${k}-3${S}`, null]
      }
      const d = {}
      if (si && sw) {
        const P = g.attributes.position, sb = ch.skeleton.bones, p = v3(), q = v3(), ax = v3()
        for (let i = 0; i < P.count; i++) {
          let bb = 0, w = -1; for (let k = 0; k < 4; k++) { const x = sw.getComponent(i, k); if (x > w) { w = x; bb = si.getComponent(i, k) } }
          const name = sb[bb].name, seg = segOf[name]; if (!seg || !(B(seg[0]) >= 0)) continue
          const A = restHead[B(seg[0])]
          if (seg[1] && B(seg[1]) >= 0) ax.subVectors(restHead[B(seg[1])], A).normalize()
          else { const pa = restHead[parent[B(seg[0])]]; ax.subVectors(A, pa).normalize() }
          p.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix).sub(A)
          q.copy(p).addScaledVector(ax, -p.dot(ax))
          ;(d[name] ||= []).push(name.startsWith('finger1') ? q.length() : q.dot(down))
        }
      }
      const p90 = (l, def) => { if (!l || l.length < 4) return def; l.sort((x, y) => x - y); return Math.max(0.4, l[Math.floor(0.9 * (l.length - 1))]) }
      out[sd] = {
        wrist: p90(d['wrist' + S], 2.0), palm: [1, 2, 3, 4, 5].map(k => p90(d[`metacarpal${k}${S}`], 1.5)),
        finger: [1, 2, 3, 4, 5].map(k => [1, 2, 3].map(j => p90(d[`finger${k}-${j}${S}`], [1.1, 0.9, 0.8][j - 1]))),
      }
    }
    return out
  })()
  const _th = { H: v3(), K: v3(), T: v3(), U: v3(), S: v3(), q: v3() }
  // the thigh's frame now: hip H, direction T (to the knee), up U (her front), out S (away from her middle)
  function thighFrame(sd, o = _th) {
    const l = leg[sd]; solve(l.ul1); solve(l.ll1)
    o.H.copy(wP[l.ul1]); o.K.copy(wP[l.ll1]); o.len = o.H.distanceTo(o.K)
    o.T.subVectors(o.K, o.H).normalize()
    o.U.set(0, 1, 0).addScaledVector(o.T, -o.T.y).normalize()
    o.S.crossVectors(o.T, o.U).normalize(); if (o.S.x * (sd === 'R' ? 1 : -1) < 0) o.S.negate()
    return o
  }
  const radAt = (r, u) => { const x = clamp(u * 4 - 0.5, 0, 3), k = Math.min(2, Math.floor(x)); return r[k] + (r[k + 1] - r[k]) * (x - k) }
  // The thigh as it is this frame: its own vertices skinned here (from this
  // frame's bones, as the GPU will), binned along the thigh bone (2 cm) and
  // round it (10°), the furthest out in each bin; built once a frame, when a
  // hand rests (the measured tube above is the fallback, without a body mesh)
  const thighSkin = (() => {
    const m = ch.meshes?.body, g = m?.geometry, si = g?.attributes.skinIndex, sw = g?.attributes.skinWeight
    if (!si || !sw || !ch.skeleton) return null
    const sb = ch.skeleton.bones, P = g.attributes.position, p = v3(), out = {}
    const invRest = restWorld.map(M => M.clone().invert())
    for (const sd of ['L', 'R']) {
      const pos = [], bi = [], bw = []
      for (let i = 0; i < P.count; i++) {
        let bb = 0, w = -1; for (let k = 0; k < 4; k++) { const x = sw.getComponent(i, k); if (x > w) { w = x; bb = si.getComponent(i, k) } }
        const n = sb[bb].name; if (!/^upperleg0[12]\./.test(n) || !n.endsWith(sd)) continue
        p.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix); pos.push(p.x, p.y, p.z)
        for (let k = 0; k < 4; k++) { bi.push(idx[sb[si.getComponent(i, k)].name] ?? 0); bw.push(sw.getComponent(i, k)) }
      }
      out[sd] = { pos: Float32Array.from(pos), bi: Int16Array.from(bi), bw: Float32Array.from(bw), grid: new Map(), stamp: -1 }
    }
    out.invRest = invRest
    return out
  })()
  const _sk = { M: [], m: new THREE.Matrix4(), v: v3(), acc: v3(), q: v3() }
  // a bin's value, or its neighbours' (along and round) when it has none
  const binNear = (g, k) => { let R = g.get(k); if (R == null) for (const d of [1, -1, 1000, -1000]) { const x = g.get(k + d); if (x != null) R = Math.max(R ?? 0, x) } return R }
  const binKey = (u, a) => (Math.round(u / 2) + 200) * 1000 + Math.round(a / 0.1745) + 100
  function liveThigh(sd) {
    const L = thighSkin?.[sd]; if (!L) return null
    if (L.stamp === stamp) return L
    const f = thighFrame(sd, L.f ||= { H: v3(), K: v3(), T: v3(), U: v3(), S: v3(), q: v3() }), { v, acc, q } = _sk
    const Mof = i => { if (!_sk.M[i] || _sk.M[i].stamp !== stamp) { solve(i); const M = _sk.M[i] ||= new THREE.Matrix4(); M.compose(wP[i], wQ[i], _sk.ones ||= v3(1, 1, 1)).multiply(thighSkin.invRest[i]); M.stamp = stamp } return _sk.M[i] }
    L.grid.clear()
    for (let j = 0, n = L.pos.length / 3; j < n; j++) {
      acc.set(0, 0, 0)
      for (let k = 0; k < 4; k++) { const w = L.bw[j * 4 + k]; if (!w) continue; acc.addScaledVector(v.set(L.pos[j * 3], L.pos[j * 3 + 1], L.pos[j * 3 + 2]).applyMatrix4(Mof(L.bi[j * 4 + k])), w) }
      q.subVectors(acc, f.H); const u = q.dot(f.T); q.addScaledVector(f.T, -u)
      const key = binKey(u, Math.atan2(q.dot(f.S), q.dot(f.U))), r = q.length()
      if (!(L.grid.get(key) >= r)) L.grid.set(key, r)
    }
    // what she wears over it (state.restCover: the dress's object, set by the
    // page): per bin, the layer of it nearest the thigh, within 8 cm of the
    // skin (single-layer cloth, so a skirt simulated over her lap is where it
    // lies now; the furthest out would be the skirt across the other thigh)
    // (within COVER_MAX cm of the skin: a gown's skirt can lie well out over the lap)
    const COVER_MAX = 14
    L.cover ||= new Map(); L.cover.clear()
    const C = state.restCover
    if (C?.visible) {
      C.updateMatrixWorld(true)
      // (and each garment a group points to, userData.cover: community.js)
      // (a sleeve isn't what she rests on: vertices carried by an arm bone are
      // left out, community garments being skinned to her own bones)
      const armVert = (o, i) => {
        const si = o.isSkinnedMesh && o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight
        if (!si || !sw) return false
        let best = 0, bw = -1
        for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k) } }
        return ARM_BONE.test(o.skeleton.bones[best]?.name || '')
      }
      const each = fn => C.traverse(o => { fn(o); const g = o.userData?.cover; if (g && g !== o) { g.updateMatrixWorld(true); fn(g) } })
      each(o => {
        if (!o.isMesh || !o.visible || !o.geometry?.attributes.position) return
        for (let i = 0, n = o.geometry.attributes.position.count; i < n; i++) {
          if (armVert(o, i)) continue
          o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld)
          q.subVectors(v, f.H); const u = q.dot(f.T); if (u < 0 || u > f.len) continue
          q.addScaledVector(f.T, -u)
          const key = binKey(u, Math.atan2(q.dot(f.S), q.dot(f.U))), r = q.length(), skin = binNear(L.grid, key)
          if (skin == null || r < skin - 0.5 || r > skin + COVER_MAX) continue
          if (!(L.cover.get(key) <= r)) L.cover.set(key, r)
        }
      })
    }
    L.stamp = stamp
    return L
  }
  // the thigh's surface radius at (u cm along, angle a round from her front
  // toward her outside), with what covers it: the skin plus PAD (a dress the
  // rig cannot see), or the dress itself where it can (state.restCover) and a
  // few millimetres for the cloth's own thickness
  const ARM_BONE = /arm|wrist|hand|finger|metacarpal|clavicle|shoulder/i
  function liveRadius(sd, u, a) {
    const L = liveThigh(sd); if (!L) return null
    const k = binKey(u, a), near = g => binNear(g, k)
    const skin = near(L.grid); if (skin == null) return null
    const cov = state.restCover ? near(L.cover) : null
    return cov != null ? Math.max(skin + 0.3, cov + 0.35) : skin + PAD
  }
  // how far p is outside the thigh (negative: inside)
  function thighClear(sd, p) {
    if (thighSkin) {
      const f = thighFrame(sd), q = f.q.subVectors(p, f.H), u = q.dot(f.T)
      if (u < 1 || u > f.len - 1) return Infinity
      q.addScaledVector(f.T, -u)
      const R = liveRadius(sd, u, Math.atan2(q.dot(f.S), q.dot(f.U)))
      return R == null ? Infinity : q.length() - R
    }
    const f = thighFrame(sd), q = f.q.subVectors(p, f.H), u = clamp(q.dot(f.T) / f.len, 0, 1)
    q.addScaledVector(f.T, -u * f.len)
    const a = q.dot(f.U), b = q.dot(f.S), r = Math.hypot(a, b) || 1e-6
    const rt = radAt(thigh[sd].top, u) + PAD, rs = radAt(thigh[sd].side, u) + PAD
    return r - 1 / Math.sqrt((a / r / rt) ** 2 + (b / r / rs) ** 2)
  }
  const benchTop = () => state.benchTop ?? seat0.y - BENCH_DROP
  // clasped: the left hand, lying in her lap, is what the right one rests on
  // (its joints and the middles of its bones, each with its flesh: restPose)
  const lapUnder = { pts: [], on: false }
  function clearOf(p, mode) {
    let c = Math.min(thighClear('L', p), thighClear('R', p))
    if (mode === 'clasp' && lapUnder.on) for (const o of lapUnder.pts) c = Math.min(c, p.distanceTo(o.p) - o.r)
    // the bench (76 × 34 cm round her seat)
    if (Math.abs(p.x) < 38 && Math.abs(p.z - seat0.z) < 18) c = Math.min(c, p.y - benchTop() - (mode === 'sides' ? PAD * 0.5 : 0))
    return c
  }

  // ── A hand at rest, on her thigh or on the bench ──
  // The wrist goes just above the surface; the hand lies along it (on the
  // thigh: fingers toward the knee, turned a little in; on the bench: forward,
  // turned out), the fingers curled a little, the little-finger side a little
  // down; then the hand is pitched about the wrist until it just touches
  // (the lowest point of it, each bone with its own flesh, measured from the
  // mesh: 1 mm clear),
  // and if it can't help sinking in, the wrist is raised and the arm solved
  // again. The forearm takes the hand's twist, as when playing.
  const CURL = [[0.05, 0.12, 0.1], [0.2, 0.3, 0.18], [0.22, 0.32, 0.18], [0.24, 0.34, 0.2], [0.26, 0.36, 0.2]]
  const _r = { e0: v3(), e1: v3(), e2: v3(), F: v3(), W: v3(), C: v3(), ax: v3(), p: v3(), m: new THREE.Matrix4(), q0: new THREE.Quaternion(), q: new THREE.Quaternion() }
  // (bone i was moved: what hangs from it is to be placed again, the bones
  // nothing sets, the metacarpals, among them; solve() keeps a frame's answer)
  const kids = parent.map(() => [])
  parent.forEach((p, i) => { if (p >= 0) kids[p].push(i) })
  function dirty(i) { for (const c of kids[i]) { done[c] = 0; dirty(c) } }
  function placeHand(a, qHand, pitch) {
    setQ(a.wrist, _r.q.setFromAxisAngle(_r.ax, pitch).multiply(qHand))
    dirty(a.wrist)
    // the curl about the hand's own lateral axis, toward the palm
    const cx = _r.p.copy(_r.e2).cross(_r.e1).normalize().applyAxisAngle(_r.ax, pitch)
    for (let f = 0; f < 5; f++) for (let k = 0; k < 3; k++) {
      const i = a.fingers[f][k]
      setQ(i, base(i, _q2).premultiply(_q.setFromAxisAngle(cx, CURL[f][k])))
    }
  }
  const _hc = v3(), _hd = v3()
  function handClear(a, mode) {
    const F = flesh[a.s > 0 ? 'R' : 'L']
    solve(a.wrist)
    let c = clearOf(wP[a.wrist], mode) - F.wrist
    for (let f = 0; f < 5; f++) {
      const b = a.fingers[f]
      for (let k = 0; k < 3; k++) solve(b[k])
      // the palm: along each metacarpal (from the wrist) to its knuckle
      if (f > 0) for (const u of [0.4, 0.75]) c = Math.min(c, clearOf(_hc.lerpVectors(wP[a.wrist], wP[b[0]], u), mode) - F.palm[f])
      // each phalanx: its joint, its middle and (the last) its tip
      for (let k = 0; k < 3; k++) {
        const r = F.finger[f][k], A = wP[b[k]]
        const Bp = k < 2 ? wP[b[k + 1]] : _hd.subVectors(wP[b[2]], wP[b[1]]).multiplyScalar(0.85).add(wP[b[2]])
        if (k > 0 || f > 0) c = Math.min(c, clearOf(A, mode) - (k === 0 && f > 0 ? Math.max(r, F.palm[f]) : r))
        c = Math.min(c, clearOf(_hc.lerpVectors(A, Bp, 0.5), mode) - r)
        if (k === 2) c = Math.min(c, clearOf(Bp, mode) - 0.8 * r)
      }
    }
    return c
  }
  function twistForearm(a) {
    const qh = wQ[a.wrist].clone()
    const fo = _v.subVectors(wP[a.wrist], wP[a.la1]).normalize().clone()
    const D = qh.clone().multiply(base(a.wrist, new THREE.Quaternion()).invert())
    let tw = 2 * Math.atan2(D.x * fo.x + D.y * fo.y + D.z * fo.z, D.w)
    if (tw > Math.PI) tw -= 2 * Math.PI
    if (tw < -Math.PI) tw += 2 * Math.PI
    const keep = chainOf(a).slice(4).map(i => wQ[i].clone())
    for (const [bi, f] of [[a.la1, 0.45], [a.la2, 0.85]]) setQ(bi, wQ[bi].clone().premultiply(_q2.setFromAxisAngle(fo, tw * f)))
    dirty(a.la2)
    chainOf(a).slice(4).forEach((i, k) => { setQ(i, keep[k]); if (k === 0) dirty(i) })
  }
  /** pose a resting arm (mode 'lap' | 'sides' | 'clasp'); returns the wrist point it went to */
  function restPose(a, mode) {
    const sd = a.s > 0 ? 'R' : 'L', f = thighFrame(sd, { H: v3(), K: v3(), T: v3(), U: v3(), S: v3(), q: v3() })
    const { e0, e1, e2, F, W } = _r
    // (the left hand first, under; the right one lies on it)
    if (mode === 'clasp' && sd === 'L') lapUnder.on = false
    if (mode === 'clasp') {
      // together in her lap: each wrist on its thigh, halfway to the knee, the
      // fingers turned in across her lap (the left 60°, the right 50° and a
      // little further forward), so the right hand lies over the left one's fingers
      const u = sd === 'L' ? 0.48 : 0.55, ang = 0.3, rt = liveRadius(sd, u * f.len, -ang) ?? radAt(thigh[sd].top, u) + PAD
      const turn = sd === 'L' ? 1.05 : 0.88
      e1.copy(f.U).multiplyScalar(Math.cos(ang)).addScaledVector(f.S, -Math.sin(ang))
      F.copy(f.T).multiplyScalar(Math.cos(turn)).addScaledVector(f.S, -Math.sin(turn))
      W.copy(f.H).addScaledVector(f.T, u * f.len).addScaledVector(e1, rt + 2.4 + (sd === 'R' ? 2.5 : 0))
    } else if (mode === 'sides') {
      // by her side: the arm hanging, the palm against the outside of the thigh
      // by the hip (70° round from its top), the fingers along it toward the knee
      const u = 0.24, ang = 1.22, rs = liveRadius(sd, u * f.len, ang) ?? radAt(thigh[sd].side, u) + PAD
      e1.copy(f.U).multiplyScalar(Math.cos(ang)).addScaledVector(f.S, Math.sin(ang))
      F.copy(f.T)
      W.copy(f.H).addScaledVector(f.T, u * f.len).addScaledVector(e1, rs + 2.2)
    } else {
      // on top of her thigh, two fifths of the way to the knee, a little in from its top
      const u = 0.42, ang = 0.26, rt = liveRadius(sd, u * f.len, -ang) ?? radAt(thigh[sd].top, u) + PAD
      e1.copy(f.U).multiplyScalar(Math.cos(ang)).addScaledVector(f.S, -Math.sin(ang))
      F.copy(f.T).multiplyScalar(Math.cos(0.35)).addScaledVector(f.S, -Math.sin(0.35))
      W.copy(f.H).addScaledVector(f.T, u * f.len).addScaledVector(e1, rt + 2.4)
    }
    e2.copy(F).addScaledVector(e1, -F.dot(e1)).normalize().negate()
    e0.crossVectors(e1, e2).multiplyScalar(a.s)
    // the little-finger side a little down (as armPose's roll)
    // (by her side, level: the little finger's edge is the one toward the bench)
    const fwd = _r.C.copy(e2).negate(), qr = _q.setFromAxisAngle(fwd, mode === 'sides' ? 0 : a.s * 0.15)
    e0.applyQuaternion(qr); e1.applyQuaternion(qr)
    _r.m.makeBasis(e0, e1, e2).multiply(a.restBasisInv)
    _r.q0.setFromRotationMatrix(_r.m).multiply(restQ[a.wrist])
    // pitch about the lateral axis: positive = fingers down
    _r.ax.copy(e2).cross(e1).normalize()
    let best = 0
    for (let pass = 0; pass < 2; pass++) {
      restArm(a, W)
      dirty(a.la2)
      const at = th => { placeHand(a, _r.q0, th); return handClear(a, mode) - 0.1 }
      let lo = -0.6, hi = 1.0
      const fLo = at(lo), fHi = at(hi)
      // sinking in even tilted up: the wrist higher (off her thigh; by her side, up off the bench)
      if (fLo < 0 && pass === 0) { W.addScaledVector(mode === 'sides' || mode === 'clasp' ? _v.set(0, 1, 0) : e1, 0.3 - fLo); continue }
      if (fLo < 0) best = lo
      else if (fHi > 0) best = hi
      else { for (let n = 0; n < 9; n++) { const m = (lo + hi) / 2; if (at(m) > 0) lo = m; else hi = m } best = lo }
      break
    }
    placeHand(a, _r.q0, best)
    twistForearm(a)
    if (mode === 'clasp' && sd === 'L') {
      // the left hand as the right one's surface: its back (thinner than its palm)
      const F2 = flesh.L, pts = lapUnder.pts; pts.length = 0
      const add = (p, r) => pts.push({ p: p.clone(), r })
      solve(a.wrist); add(wP[a.wrist], 1.6)
      for (let k = 0; k < 5; k++) {
        const b = a.fingers[k]; for (let j = 0; j < 3; j++) solve(b[j])
        if (k > 0) for (const t of [0.4, 0.75]) add(_v.lerpVectors(wP[a.wrist], wP[b[0]], t), 1.3)
        for (let j = 0; j < 3; j++) { add(wP[b[j]], 0.75 * F2.finger[k][j]); if (j < 2) add(_v.lerpVectors(wP[b[j]], wP[b[j + 1]], 0.5), 0.7 * F2.finger[k][j]) }
      }
      lapUnder.on = true
    }
    return W.clone()
  }

  const _lapA = [], _lapB = [], _lapH = []
  const chainOf = a => a.chain || (a.chain = [a.ua1, a.ua2, a.la1, a.la2, a.wrist, ...a.fingers.flat()])
  const _lapP = v3(), _lapC = v3()
  function toLap(a, u, mode = restMode() || 'lap') {
    const ch = chainOf(a)
    // the pose as driven
    ch.forEach((i, k) => { solve(i); (_lapA[k] ||= new THREE.Quaternion()).copy(wQ[i]) })
    const W0 = a.drv.joints.W.clone()
    // where it ends: the rest pose, hand and all
    const L = restPose(a, mode)
    ch.forEach((i, k) => { solve(i); (_lapH[k] ||= new THREE.Quaternion()).copy(wQ[i]) })
    // the wrist's way there: a curve from the driven wrist, back toward her
    // and a little up (clear of the keyboard's front edge), then down to it
    // (beside her: straight down outside the thigh)
    if (mode === 'sides') _lapC.set(L.x, Math.max(W0.y, 78) + 6, L.z)
    else if (mode === 'clasp') _lapC.set((W0.x + L.x) / 2, Math.max(W0.y, 76) + 6, L.z)
    else _lapC.set((W0.x + L.x) / 2, Math.max(W0.y, 76) + 4, L.z)
    const e = u, f = 1 - e
    _lapP.set(f * f * W0.x + 2 * e * f * _lapC.x + e * e * L.x, f * f * W0.y + 2 * e * f * _lapC.y + e * e * L.y, f * f * W0.z + 2 * e * f * _lapC.z + e * e * L.z)
    restArm(a, _lapP)
    dirty(a.ua1)
    ch.slice(0, 4).forEach((i, k) => { solve(i); (_lapB[k] ||= new THREE.Quaternion()).copy(wQ[i]) })
    // the arm from as driven onto the curve over the first third, the hand from as driven to at rest
    const take = THREE.MathUtils.smoothstep(u, 0, 0.33)
    ch.slice(0, 4).forEach((i, k) => setQ(i, _q2.slerpQuaternions(_lapA[k], u >= 1 ? _lapH[k] : _lapB[k], take)))
    dirty(a.la2)
    ch.slice(4).forEach((i, j) => { setQ(i, _q2.slerpQuaternions(_lapA[j + 4], _lapH[j + 4], u)); if (j === 0) dirty(i) })
    twistForearm(a)
  }
  function restArm(a, at = null) {
    // no song: hands in the lap (at: the wrist to this point instead)
    const S = pos(bones[a.ua1].name)
    // (standing: hands together in front of her, following the bow down)
    // (#047's state.standArms: 'sides' arms hanging, the hands a little out from the thighs, as for a fitting; 'clasp' hands together, clear of the skirt)
    const lap = state.stand && state.standArms === 'sides' ? v3(S.x + Math.sign(S.x) * 7, S.y - (a.UPPER + a.FORE) * 0.96, S.z - 2)
      : state.stand && state.standArms === 'clasp' ? v3(a.s * 2.5, hipMid.y - 17, seat0.z - 22)   // (clasped clear of the skirt)
      : state.stand ? v3(a.s * 2.5, hipMid.y - 14 - 30 * state.lean, seat0.z - 13 - 32 * state.lean) : at ? at.clone() : v3(a.s * 9, 62, 26)
    const v = _v.subVectors(lap, S), L = Math.min(v.length(), a.UPPER + a.FORE - 1)
    const n = v.normalize().clone()
    const cosA = clamp((a.UPPER ** 2 + L * L - a.FORE ** 2) / (2 * a.UPPER * L), -1, 1), sinA = Math.sqrt(1 - cosA * cosA)
    pole.set(a.s * 0.5, -0.4, 0.8).addScaledVector(n, -pole.dot(n)).normalize()
    tE.copy(S).addScaledVector(n, a.UPPER * cosA).addScaledVector(pole, a.UPPER * sinA)
    tW.copy(S).addScaledVector(n, L)
    hingeNow.crossVectors(_v.subVectors(tE, S), _w.subVectors(tW, tE)).normalize()
    const up = tE.clone().sub(S), fo = tW.clone().sub(tE)
    aim(a.ua1, up, a.hingeUA, hingeNow); aim(a.ua2, up, a.hingeUA2, hingeNow)
    aim(a.la1, fo, a.hingeLA, hingeNow); aim(a.la2, fo, a.hingeLA2, hingeNow)
  }

  const look = v3(), handsAt = v3(0, 76, 2), glanceP = v3(), eyeT = v3(0, 76, 2), _d1 = v3(), _d2 = v3()
  // glance targets, by kind: the audience (her right, past the lid), the far
  // wall over the piano, up and away to the left
  const GLANCE_AT = [[0.3, v3(300, 150, -160)], [0.55, v3(-20, 160, -520)], [0.7, v3(-220, 168, -420)]]
  // or a slow sweep across the hall, far left to far right (or back)
  const SWEEP = [v3(-420, 162, -300), v3(-60, 158, -520), v3(380, 150, -180)]
  const sweepAt = (u, out) => { const x = u * 2, k = Math.min(1, Math.floor(x)); return out.lerpVectors(SWEEP[k], SWEEP[k + 1], x - k) }
  let glanceW = 0, lastSong = 0
  function headPose(dt) {
    // the hands: between them (or where they rest)
    const L = arm.L.drv, R = arm.R.drv
    if (L.visible || R.visible) {
      handsAt.set(0, 0, 0); let n = 0
      for (const d of [L, R]) if (d.visible) { handsAt.add(d.joints.M); n++ }
      handsAt.multiplyScalar(1 / n)
    }
    // a glance away while the music lets go of the keys
    const gl = state.playing && state.gazeMode !== 'hands' ? glanceAt(state.songT) : null
    let w = 0, inner = 0
    if (gl) {
      const k = gl.g.kind
      if (gl.g.quiet && hash(gl.g.a, 10) < 0.3) inner = gl.w          // eyes nearly closed, inward
      else {
        w = gl.w
        // horizon mode: one very slow pan across the hall, left to right and
        // back (~45 s a round trip), wherever she happens to look up
        if (state.gazeMode === 'horizon') sweepAt(0.5 - 0.5 * Math.cos(state.songT * 2 * Math.PI / 45), glanceP)
        else if (k < 0.7) glanceP.copy(GLANCE_AT.find(([lim]) => k < lim)[1])
        else { const u = THREE.MathUtils.smootherstep(gl.u, 0.1, 0.9); sweepAt(hash(gl.g.a, 9) < 0.5 ? u : 1 - u, glanceP) }
      }
    }
    const slow = state.gazeMode === 'horizon'
    glanceW += (w - glanceW) * (1 - Math.exp(-dt * (slow ? 1.6 : 6)))
    // (and a gesture's closed eyes: the head thrown back, gestures.js)
    state.lidDrop += (Math.max(inner * 0.8, state.gxLid || 0, state.lidExtra || 0) - state.lidDrop) * (1 - Math.exp(-dt * (Math.max(state.gxLid || 0, state.lidExtra || 0) > state.lidDrop ? 5 : 3)))
    look.copy(handsAt).lerp(glanceP, glanceW)
    // (hands going to the lap: her eyes lower partway toward them)
    if (state.lap > 0) look.lerp(_d1.set(0, 70, 22), (restMode() === 'sides' ? 0.25 : 0.5) * state.lap)
    if (state.lookAt) look.copy(state.lookAt)
    // eyes: a quick saccade when the target jumps, smooth pursuit otherwise;
    // the head follows more slowly. A big gaze shift often comes with a blink
    const top = pos('neck01')
    const shift = _d1.subVectors(eyeT, top).normalize().angleTo(_d2.subVectors(look, top).normalize())
    eyeT.lerp(look, 1 - Math.exp(-dt * (shift > 0.06 ? 28 : 7)))
    if (shift > 0.3) blinkSoon(0.5)
    if (slow) {
      // the head turns no faster than ~14°/s (the eyes lead, as they do)
      const g0 = _d1.subVectors(state.gaze, top), d0 = g0.length()
      state.gaze.lerp(look, 1 - Math.exp(-dt * 1.4))
      const g1 = _d2.subVectors(state.gaze, top), d1 = g1.length(), ang = g0.angleTo(g1), lim = 0.25 * dt
      if (ang > lim && d0 > 1) state.gaze.copy(top).add(g0.normalize().lerp(g1.normalize(), lim / ang).normalize().multiplyScalar(THREE.MathUtils.lerp(d0, d1, lim / ang)))
    } else state.gaze.lerp(look, 1 - Math.exp(-dt * (2.2 + 1.5 * glanceW)))
    // a blink at the end of most phrases
    const sT = state.songT
    if (state.playing) for (const [k, [, b]] of phrases.entries()) { if (b + 0.12 > lastSong && b + 0.12 <= sT && hash(k, 8) < 0.4) blinkSoon(1) }
    lastSong = sT
    const want = _v.subVectors(state.gaze, top).normalize()
    // current face direction (rest faces -z) after the spine
    const q0 = base(NECK[0], new THREE.Quaternion())
    const face = v3(0, 0, -1).applyQuaternion(q0.clone().multiply(restQ[NECK[0]].clone().invert()))
    let yaw = Math.atan2(-want.x, -want.z) - Math.atan2(-face.x, -face.z)
    let pitch = Math.asin(clamp(want.y, -1, 1)) - Math.asin(clamp(face.y, -1, 1))
    // the head takes a larger share of a glance than of looking at the keys
    yaw = clamp(yaw * (0.7 + 0.1 * glanceW), -0.55, 0.55); pitch = clamp(pitch * (0.5 + 0.25 * glanceW), -0.36, 0.2 + 0.15 * glanceW)
    // inward moments: the head drops and tilts a little
    pitch -= 0.08 * state.lidDrop
    const kh = 1 - Math.exp(-dt * 4.5)
    state.headYaw += (yaw - state.headYaw) * kh
    state.headPitch += (pitch - state.headPitch) * kh
    const fr = [0.18, 0.18, 0.2, 0.44]
    const list = [...NECK, HEAD]
    for (let k = 0; k < 4; k++) {
      const i = list[k]
      base(i, tmpQ)
      // (with the gestures' own turn of the head: gestures.js)
      // (and a page's own, state.headExtra { pitch, yaw, roll }: #060's parodies)
      const hx = state.headExtra
      _q.setFromEuler(new THREE.Euler((state.headPitch - state.exNod + state.gxPitch + (hx?.pitch || 0)) * fr[k], (state.headYaw + state.gxYaw + (hx?.yaw || 0)) * fr[k], (state.exRoll + state.gxRoll + (hx?.roll || 0)) * fr[k], 'YXZ'))
      // rotate about world axes through the body frame
      tmpQ.premultiply(_q)
      setQ(i, tmpQ)
    }
    // eyes onto the gaze point
    for (const [k, i] of EYES.entries()) {
      solve(i)
      const q = base(i, new THREE.Quaternion())
      const d = _v.subVectors(eyeT, wP[i]).normalize()
      const cur = _w.copy(Y).applyQuaternion(q)
      const sw = _q.setFromUnitVectors(cur, d)
      // limit how far the eyes turn
      const ang = 2 * Math.acos(clamp(sw.w, -1, 1))
      // (a head shake turns the head under eyes that stay on the keys)
      const lim = state.eyeLimit + 0.12 * glanceW + 0.9 * Math.abs(state.gxYaw)
      if (ang > lim) sw.slerp(new THREE.Quaternion(), 1 - lim / ang)
      // world centre stays where the unturned eye had it
      const c0 = eyeCenterLocal[k].clone().applyQuaternion(q).add(wP[i])
      setQ(i, q.premultiply(sw))
      wP[i].copy(c0).sub(eyeCenterLocal[k].clone().applyQuaternion(wQ[i]))
      eyeMoved[i] = 1
    }
    lidPose(dt)
  }

  // ── Blinks and lids ──
  // Blinks: ~every 4.5 s while playing (concentration lowers the rate), ~3 s
  // at rest, an occasional double blink, plus blinks on big gaze shifts and at
  // phrase ends. The shape is asymmetric: shut in ~75 ms, open over ~170 ms.
  // The upper lid also follows the eye's pitch (looking down at the keys
  // lowers it), and drops for the inward, eyes-closed moments.
  const LIDS = [['orbicularis03.L', 1], ['orbicularis03.R', 1], ['orbicularis04.L', -1], ['orbicularis04.R', -1]].map(([n, up]) => [B(n), up]).filter(([i]) => i !== undefined)
  let seed = 9371
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const blk = { t0: -9, next: 1.5 }
  function blinkSoon(p) { if (state.t - blk.t0 > 0.7 && rnd() < p) blk.next = Math.min(blk.next, state.t + 0.03 + 0.05 * rnd()) }
  function lidPose(dt) {
    const t = state.t
    if (t >= blk.next) {
      blk.t0 = t
      const mean = state.playing ? 5.5 : 3.4
      blk.next = t + 0.8 + mean * 0.8 * -Math.log(1 - 0.97 * rnd())
      if (rnd() < 0.12) blk.next = t + 0.36     // double blink
    }
    const d = t - blk.t0
    const b = d < 0.075 ? (d / 0.075) ** 2 : d < 0.11 ? 1 : d < 0.28 ? (1 - (d - 0.11) / 0.17) ** 2 : 0
    state.blink = b
    // eye pitch in the head's frame, from the left eye
    const hq = _q.copy(wQ[HEAD]).multiply(restQ[HEAD].clone().invert()).invert()
    const ed = _v.copy(Y).applyQuaternion(wQ[EYES[0]]).applyQuaternion(hq)
    const er = _w.copy(Y).applyQuaternion(restQ[EYES[0]])
    const ePitch = Math.asin(clamp(ed.y, -1, 1)) - Math.asin(clamp(er.y, -1, 1))
    const shut = Math.max(b, state.lidDrop)
    // the head's x axis (world) to swing the lids about
    const ax = v3(1, 0, 0).applyQuaternion(_q.copy(wQ[HEAD]).multiply(restQ[HEAD].clone().invert()))
    for (const [i, up] of LIDS) {
      base(i, tmpQ)
      // + closes: the upper lid comes down, the lower one up a little
      const close = up > 0
        ? state.lidClose * shut + (1 - shut) * (-0.6 * Math.min(0, ePitch) - 0.25 * Math.max(0, ePitch))
        : 0.12 * shut + (1 - shut) * 0.15 * Math.min(0, ePitch)
      const a = up * state.lidSign * close
      tmpQ.premultiply(_q.setFromAxisAngle(ax, a))
      setQ(i, tmpQ)
    }
  }

  const hipP = v3(), ank = v3(), ball = v3(), knee = v3()
  function legPose(side) {
    const l = leg[side], s = side === 'R' ? 1 : -1
    hipP.copy(pos(bones[l.ul1].name))
    // where the ball of the foot goes
    if (state.stand) ball.set(s * 8, 2.4, seat0.z - 11 + (s > 0 ? 2 : -2))
    else if (side === 'R') ball.copy(pedalPoint(2, state.pedal[2], 8.5)).add(v3(0.5, 1.2, 0))
    else {
      const una = pedalPoint(0, state.pedal[0], 8.5).add(v3(-1, 1.2, 0))
      const floor = v3(-17, 2.4, 6)
      state.leftOnUna += ((state.pedal[0] > 0.05 ? 1 : 0) - state.leftOnUna) * 0.1
      ball.lerpVectors(floor, una, state.leftOnUna)
    }
    // ankle: back from the ball along the foot, heel resting on the floor
    const F = l.F, hy = l.heelDrop
    const dy = clamp(hy - ball.y, -F * 0.9, F * 0.9)
    ank.set(ball.x + s * 1.2, ball.y + dy, ball.z + Math.sqrt(F * F - dy * dy))
    // two-bone IK, knee forward and up
    const v = _v.subVectors(ank, hipP)
    let L = v.length()
    const maxL = l.T + l.Sh - 0.1
    if (L > maxL) { ank.copy(hipP).addScaledVector(v.normalize(), maxL); L = maxL }
    const n = dir.subVectors(ank, hipP).normalize()
    const cosA = clamp((l.T ** 2 + L * L - l.Sh ** 2) / (2 * l.T * L), -1, 1), sinA = Math.sqrt(1 - cosA * cosA)
    pole.set(s * 0.18, 0.55, -1).addScaledVector(n, -pole.dot(n)).normalize()
    knee.copy(hipP).addScaledVector(n, l.T * cosA).addScaledVector(pole, l.T * sinA)
    const th = knee.clone().sub(hipP), sh = ank.clone().sub(knee)
    const hinge = new THREE.Vector3().crossVectors(th, sh).negate().normalize()
    aim(l.ul1, th, l.hingeX[0], hinge); aim(l.ul2, th, l.hingeX[1], hinge)
    aim(l.ll1, sh, l.hingeX[2], hinge); aim(l.ll2, sh, l.hingeX[3], hinge)
    // foot: rest ankle→ball direction onto the target one
    const qb = base(l.foot, new THREE.Quaternion())
    const cur = l.footRest.clone().applyQuaternion(qb.clone().multiply(restQ[l.foot].clone().invert()))
    const want = ball.clone().sub(pos(bones[l.foot].name)).normalize()
    qb.premultiply(_q.setFromUnitVectors(cur, want))
    const ax = want
    twistToward(qb, ax, l.hingeX[4], hinge)
    setQ(l.foot, qb)
  }

  // ── Expression: the torso moves with the music, not only with the hands ──
  // From the notes: an energy curve (loudness × density, ~1.5 s window,
  // normalised by the piece's own range) and the accents (onsets clearly
  // louder than their surroundings, and chords). Both are functions of song
  // time, so seeking and the offline export reproduce the same motion.
  const ER_HZ = 20
  let energy = new Float32Array(1), accents = [], emph = []
  function analyse(notes) {
    const end = notes.reduce((m, n) => Math.max(m, n.off ?? n.on), 0) + 2
    const N = Math.ceil(end * ER_HZ) + 1
    const raw = new Float32Array(N)
    for (const n of notes) { const i = Math.round(n.on * ER_HZ); if (i < N) raw[i] += (n.velocity ?? 0.7) }
    // gaussian window
    const W = Math.round(0.75 * ER_HZ), ker = []
    for (let k = -2 * W; k <= 2 * W; k++) ker.push(Math.exp(-0.5 * (k / W) ** 2))
    const sm = new Float32Array(N)
    for (let i = 0; i < N; i++) { if (!raw[i]) continue; for (let k = 0; k < ker.length; k++) { const j = i + k - 2 * W; if (j >= 0 && j < N) sm[j] += raw[i] * ker[k] } }
    const sorted = [...sm].filter(x => x > 0).sort((a, b) => a - b)
    const lo = sorted[Math.floor(sorted.length * 0.1)] || 0, hi = sorted[Math.floor(sorted.length * 0.95)] || 1
    energy = sm.map(x => clamp((x - lo) / (hi - lo || 1), 0, 1.2))
    // accents: group onsets within 40 ms; strong = loud for the context or a full chord
    const on = [...notes].sort((a, b) => a.on - b.on)
    accents = []
    for (let i = 0; i < on.length;) {
      let j = i, v = 0, c = 0
      while (j < on.length && on[j].on - on[i].on < 0.04) { v = Math.max(v, on[j].velocity ?? 0.7); c++; j++ }
      const e = energy[Math.min(N - 1, Math.round(on[i].on * ER_HZ))]
      const a = clamp((v - 0.55 - 0.25 * e) * 3 + (c >= 3 ? 0.35 : 0) + (c >= 5 ? 0.25 : 0), 0, 1)
      if (a > 0.15) accents.push([on[i].on, a])
      i = j
    }
    analyseForm(on)
    planGest()
    // Emphasis: loud chords pull the body toward their register (she leans
    // and turns into them), from a moment before they sound until a little
    // after; the piece's last chord most of all, held to the end.
    // [onset, end, register x (cm), strength]
    emph = []
    const groups = []
    for (let i = 0; i < on.length;) {
      let j = i, v = 0, end = 0, sx = 0
      while (j < on.length && on[j].on - on[i].on < 0.06) { v = Math.max(v, on[j].velocity ?? 0.7); end = Math.max(end, on[j].off ?? on[j].on + 0.3); sx += keyX(on[j].pitch); j++ }
      groups.push({ t: on[i].on, end, v, x: sx / (j - i), c: j - i })
      i = j
    }
    const vs = groups.map(g => g.v).sort((a, b) => a - b), vHi = vs[Math.floor(0.9 * (vs.length - 1))] || 0.8
    for (const [k, g] of groups.entries()) {
      const last = k === groups.length - 1
      const a = clamp((g.v - (vHi - 0.15)) / 0.15, 0, 1) * clamp((g.c - 1) / 3, 0, 1) * clamp((g.end - g.t) / 0.4, 0.4, 1)
      if (last) emph.push([g.t, Infinity, g.x, Math.max(0.6, a) * 1.6])
      else if (a > 0.2) emph.push([g.t, g.end, g.x, a])
    }
  }

  // ── Phrases, glances and weight moves, read from the score ──
  // All deterministic in song time (a hash per phrase / window, no Math.random),
  // so a seek or an export replays the same performance.
  let phrases = [], glances = [], hipMoves = [], free = new Uint8Array(1)
  const hash = (k, s = 0) => { const x = Math.sin(k * 127.1 + s * 311.7 + 0.5) * 43758.5453; return x - Math.floor(x) }
  function analyseForm(on) {
    // onset clusters (chords) with their range, per hand
    const cl = []
    for (let i = 0; i < on.length;) {
      let j = i, end = 0
      const h = { L: [], R: [] }
      while (j < on.length && on[j].on - on[i].on < 0.04) { h[on[j].hand === 'L' ? 'L' : 'R'].push(on[j].pitch); end = Math.max(end, on[j].off ?? on[j].on + 0.3); j++ }
      cl.push({ t: on[i].on, end, h, mean: on.slice(i, j).reduce((s, n) => s + n.pitch, 0) / (j - i) })
      i = j
    }
    phrases = []; glances = []; hipMoves = []
    if (!cl.length) return
    // phrase boundaries: a gap that is long for the local pulse, or a long
    // note followed by a breath; phrases shorter than 1.5 s are merged
    const ioi = cl.slice(1).map((c, k) => c.t - cl[k].t).sort((a, b) => a - b)
    const med = ioi[Math.floor(ioi.length / 2)] || 0.25
    let start = cl[0].t, lastSplit = cl[0].t
    for (let k = 1; k < cl.length; k++) {
      const gap = cl[k].t - cl[k - 1].t, held = cl[k - 1].end - cl[k - 1].t
      const brk = gap > Math.max(0.32, 2.6 * med) || (held > Math.max(0.6, 3 * med) && gap > 1.6 * med)
      // never longer than ~9 s without a breath: split at the biggest gap
      if ((brk && cl[k].t - start > 1.5) || cl[k].t - lastSplit > 9) {
        phrases.push([start, cl[k - 1].end, k]); start = lastSplit = cl[k].t
      }
    }
    phrases.push([start, cl[cl.length - 1].end, cl.length])
    // free time: no leap coming, not too busy, so the eyes can leave the keys
    const N = energy.length
    free = new Uint8Array(N)
    const busy = new Float32Array(N), need = new Uint8Array(N)
    const prev = { L: null, R: null }
    for (const c of cl) {
      const i = Math.round(c.t * ER_HZ); if (i >= N) break
      busy[i] += 1
      for (const s of ['L', 'R']) {
        const ps = c.h[s]; if (!ps.length) continue
        const m = ps.reduce((a, b) => a + b, 0) / ps.length
        // a jump of more than ~a sixth, or a hand coming in after a rest: look
        if (prev[s] === null || Math.abs(m - prev[s][0]) > 9 || c.t - prev[s][1] > 2.5) {
          for (let k = Math.max(0, i - Math.round(0.8 * ER_HZ)); k <= Math.min(N - 1, i + Math.round(0.25 * ER_HZ)); k++) need[k] = 1
        }
        prev[s] = [m, c.t]
      }
    }
    // onsets per second, over a second
    let acc = 0; const W = ER_HZ
    for (let i = 0; i < N; i++) {
      acc += busy[i] - (i >= W ? busy[i - W] : 0)
      free[i] = !need[i] && acc < 7 ? 1 : 0
    }
    // glances: candidate windows inside free runs of at least a second
    for (let i = 0, run = 0; i <= N; i++) {
      if (i < N && free[i]) { run++; continue }
      // a long run is cut into 3.5–6.5 s candidates, each its own chance; in
      // horizon mode they join up, with a quick check of the keys between
      if (run >= ER_HZ) {
        const A = (i - run) / ER_HZ, B = i / ER_HZ
        for (let a = A; B - a >= 1;) {
          const key = Math.round(a * 10), b = B - a < 8 ? B : a + 3.5 + 3 * hash(key, 7)
          glances.push({ a: a + 0.15, b: b - 0.2, r: hash(key, 1), quiet: energyAt((a + b) / 2) < 0.35, kind: hash(key, 2) })
          a = b
        }
      }
      run = 0
    }
    // weight moves: each phrase settles onto a sit bone — usually toward the
    // register it is played in, sometimes away (or back to centre)
    for (const [k, [a, b, ci]] of phrases.entries()) {
      let m = 0, n = 0
      for (const c of cl) { if (c.t < a) continue; if (c.t > b) break; m += c.mean; n++ }
      const reg = n ? Math.tanh((m / n - 62) / 10) : 0
      const r = hash(k, 3), dir = r < 0.15 ? 0 : r < 0.32 ? -Math.sign(reg || 1) : Math.sign(reg || (hash(k, 4) - 0.5))
      hipMoves.push([a - 0.35, dir * (0.5 + 0.5 * hash(k, 5))])
    }
  }
  // the expressive gestures (gestures.js), from the notes as the hands play
  // them (their releases), the phrases, the energy and the MIDI's beats
  let gest = null, beatsIn = null
  function planGest() {
    const notes = hands.notes
    gest = notes.length && state.gestureStyle !== 'still' && state.gestureAmount > 0
      ? planGestures(notes, { style: state.gestureStyle, amount: state.gestureAmount, beats: beatsIn, phrases, energyAt, shape: state.gestureShape, always: state.gestureAlways })
      : null
    hands.setGestures(gest)
  }
  const isFree = t => { const i = Math.round(t * ER_HZ); return i >= 0 && i < free.length && free[i] === 1 }
  // the current weight move (smoothed over ~0.8 s around each phrase start)
  function hipMoveAt(t) {
    let v = 0
    for (const [a, d] of hipMoves) { if (a > t) break; v = v + (d - v) * THREE.MathUtils.smootherstep(t, a, a + 0.8) }
    return v
  }
  // phrase shape for the lean: in during a phrase, a small release at its end
  function phraseEndAt(t) {
    let s = 0
    for (const [, b] of phrases) { const d = t - b; if (d < -0.8) break; if (d > 1.5) continue; s = Math.max(s, Math.exp(-0.5 * ((d - 0.2) / 0.45) ** 2)) }
    return s
  }
  // where the eyes go: 0 = the hands, 1 = the glance target (with its kind)
  const GLANCE = { music: 0.5, horizon: 0.92, hands: 0 }
  function glanceAt(t) {
    // glances: how often she looks up (× the gaze mode's own rate)
    const p = Math.min(1, (GLANCE[state.gazeMode] ?? 0.5) * state.glances)
    const horizon = state.gazeMode === 'horizon'
    for (const [gi, g] of glances.entries()) {
      if (g.a > t) break
      if (t > g.b || g.r > p) continue
      if (horizon) {
        // back-to-back windows join into one held look (no quick checks of
        // the keys between them), eased in and out over ~1 s
        let a = g.a, b = g.b
        for (let j = gi - 1; j >= 0 && glances[j].b > a - 0.5 && glances[j].r <= p; j--) a = glances[j].a
        for (let j = gi + 1; j < glances.length && glances[j].a < b + 0.5 && glances[j].r <= p; j++) b = glances[j].b
        const e = Math.min(1, (b - a) / 3)
        const w = THREE.MathUtils.smoothstep(t, a, a + e) * (1 - THREE.MathUtils.smoothstep(t, b - e, b))
        return { w, g, u: clamp((t - a) / (b - a), 0, 1) }
      }
      // a held glance (horizon mode) or a 1.2–3 s one (music)
      const b = state.gazeMode === 'horizon' ? g.b : Math.min(g.b, g.a + (g.kind >= 0.7 ? 2.6 : 1.2) + 1.8 * hash(g.a * 7, 6))
      if (t > b) continue
      const w = THREE.MathUtils.smoothstep(t, g.a, g.a + 0.3) * (1 - THREE.MathUtils.smoothstep(t, b - 0.25, b))
      return { w, g, u: clamp((t - g.a) / (b - g.a), 0, 1) }
    }
    return null
  }
  const energyAt = t => { const x = t * ER_HZ, i = Math.floor(x); if (i < 0 || i >= energy.length - 1) return 0; return energy[i] + (energy[i + 1] - energy[i]) * (x - i) }
  // the emphasis pull at t: { x, w } (register and weight 0..1.6)
  const _em = { x: 0, w: 0 }
  function emphAt(t) {
    let w = 0, x = 0
    for (const [a, b, ex, s] of emph) {
      if (a - 0.25 > t) break
      if (t > b + 1) continue
      // the latest chord takes over from the one before as it arrives
      const r = THREE.MathUtils.smoothstep(t, a - 0.25, a - 0.02), u = s * r * (1 - THREE.MathUtils.smoothstep(t, b, b + 1))
      x = w > 0 ? x + (ex - x) * r : ex; w = w + (u - w) * r
    }
    _em.x = x; _em.w = w; return _em
  }
  function accentAt(t) {
    // impulse response of a quick dip: rises in ~60 ms, decays over ~0.35 s
    let lo = 0, hi = accents.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (accents[m][0] <= t) lo = m + 1; else hi = m }
    let s = 0
    for (let k = lo - 1; k >= 0; k--) {
      const d = t - accents[k][0]; if (d > 1.5) break
      s += accents[k][1] * (1 - Math.exp(-d / 0.06)) * Math.exp(-d / 0.35)
    }
    return Math.min(1.2, s)
  }
  // smooth noise from incommensurate sines (deterministic in song time)
  const wander = (t, s) => (Math.sin(t * 0.61 + s) + 0.6 * Math.sin(t * 1.37 + 2.1 * s) + 0.35 * Math.sin(t * 2.71 + 3.3 * s)) / 1.95
  // an underdamped spring per channel gives the torso some weight
  const spr = { lean: [0, 0], side: [0, 0], turn: [0, 0], nod: [0, 0], roll: [0, 0], shrug: [0, 0], hip: [0, 0], gp: [0, 0], gy: [0, 0], gr: [0, 0], gb: [0, 0] }
  function spring(ch, target, dt, f = 1.6, z = 0.55) {
    const w = 2 * Math.PI * f, st = spr[ch], h = Math.min(dt, 1 / 30)
    st[1] += (w * w * (target - st[0]) - 2 * z * w * st[1]) * h
    st[0] += st[1] * h
    return st[0]
  }
  state.expression = 1
  function express(dt) {
    const t = state.songT, x = state.expression
    const E = energyAt(t), A = accentAt(t), playing = state.playing
    // (after the last chord: everything settles, see body())
    const g = x * (playing ? 1 : 0.35) * (1 - (state.ending || 0))
    // the gestures (gestures.js): the head's own moves, read from the score;
    // a throw of the head after the last chord outlasts the ending a while
    // (paused, she holds the gesture of that moment: it is a function of song time)
    const G = gest ? gest.head(t) : null, gg = x * (1 - (state.ending || 0) ** 3)
    state.gxPitch = spring('gp', G ? gg * G.pitch : 0, dt, 2.6, 0.55)
    state.gxYaw = spring('gy', G ? gg * G.yaw : 0, dt, 3.4, 0.4)
    state.gxRoll = spring('gr', G ? gg * G.roll : 0, dt, 3, 0.5)
    state.gxBack = spring('gb', G ? gg * G.back : 0, dt, 1.4, 0.6)
    state.gxLid = G ? gg * G.lid : 0
    // into the keys with the energy (back off in quiet passages), dips on accents
    // style: rock (forward / back), sway (side to side), nod (the head)
    state.exLean = spring('lean', g * state.rock * (0.11 * (E - 0.45) + 0.07 * A + 0.03 * wander(t * 0.7, 1) - 0.06 * phraseEndAt(t)) - 0.07 * state.gxBack, dt, 1.1, 0.5)
    // slow side-to-side sway, larger when the music is moving
    state.exSide = spring('side', g * state.sway * (0.03 + 0.04 * E) * wander(t * 0.35, 4), dt, 0.8, 0.6)
    // (the shoulders follow a head shake a little)
    state.exTurn = spring('turn', g * state.sway * 0.05 * wander(t * 0.27, 7) + 0.12 * state.gxYaw, dt, 0.8, 0.6)
    // the head nods into accents and lags the torso (follow-through)
    state.exNod = spring('nod', g * state.nod * (0.09 * A + 0.04 * (E - 0.4) + 0.025 * wander(t * 0.9, 9)), dt, 2.2, 0.45)
    state.exRoll = spring('roll', g * (-0.6 * state.exSide + 0.04 * state.nod * wander(t * 0.5, 12)), dt, 1.2, 0.5)
    // rocking onto one buttock: committed to a side (tanh) toward the register
    // the hands are working in, plus slow expressive rocking in moving passages
    // the reach (where the hands are) and the phrase's own weight move, which
    // may go toward the register or away from it
    const reach = Math.tanh(state.handSide / 0.04)
    // (the last phrase's move holds after the song ends)
    const move = playing || t > 0 ? hipMoveAt(t) : 0
    // A bigger lean puts more weight on that side: past the register lean
    // (which commits to a side early), the lean into a loud chord, the lean
    // and the turn toward keys out of reach each load that sit bone in
    // proportion (turning toward one end also brings the weight round)
    const hs = state.handSide, extra = Math.sign(hs) * Math.max(0, Math.abs(hs) - 0.04)
    const load = 0.45 * extra + 0.35 * (state.reachSide ?? 0) / 45 + 0.25 * (state.reachTurn ?? 0) / TURN_R
    const roll = 0.045 * reach * Math.min(1.5, state.reach) + 0.05 * move + Math.min(1.5, state.reach) * load + state.sway * (playing ? 0.02 + 0.02 * E : 0.01) * wander(t * 0.22, 15)
    // (× 1.6 from the first version: about 2–3 cm of hip lift on a strong lean, visible under a skirt)
    state.hipRoll = spring('hip', x * state.hipShift * clamp(1.6 * roll, -0.24, 0.24) * (1 - (state.ending || 0)), dt, 0.55, 0.7)
    // shoulders lift a little in loud passages, drop on the accent
    state.exShrug = spring('shrug', g * (0.02 * E - 0.025 * A), dt, 2.5, 0.6)
    // breathing deepens with the phrase
    state.breathAmp = 1 + 1.2 * x * E
  }
  Object.assign(state, { songT: 0, playing: false, exLean: 0, exSide: 0, exTurn: 0, exNod: 0, exRoll: 0, exShrug: 0, gxPitch: 0, gxYaw: 0, gxRoll: 0, gxBack: 0, gxLid: 0, gestureStyle: 'natural', gestureAmount: 1, gestureShape: null, gestureAlways: false, breathAmp: 1, hipRoll: 0, hipShift: 1, elbowLead: 1, posture: 0.5, reach: 1, rock: 1, sway: 1, nod: 1, glances: 1, gazeMode: 'music', blink: 0, lidDrop: 0, stand: 0, bowLean: 0, lookAt: null, lapRest: true, restAfter: 'lap' })

  const LOOK = 0.4, _fw = v3(), _sd = v3(), TURN_R = 25   // s ahead the body watches for keys out of reach
  /** Posture from the hands: lean / turn toward them, further when out of reach. */
  function body(dt) {
    const L = arm.L.drv, R = arm.R.drv
    let mx = 0, mz = 0, n = 0, dz = 0, dx = 0
    for (const d of [L, R]) {
      if (!d.visible) continue
      // where the hands are going: the register a moment ahead (from the
      // baked placement), so she turns with the music rather than after it.
      // A leap (hands.moveAt) she gets ready for once the hand is free: until
      // its last keys are up she doesn't look past it, and from then on she
      // turns to where it lands, ahead of the hand (the body leads the arm)
      let x = d.joints.W.x
      if (state.playing) {
        let sx = 0, sw = 0
        const tm = state.songT + hands.lead, m = hands.moveAt(d.side, tm)
        for (const tau of [0.12, 0.22, 0.32]) {
          let tt = tm + tau
          if (m && tm < m.depart) tt = Math.min(tt, m.depart)
          else if (m) tt = Math.max(tt, m.end + 0.02)
          if (d.wristAt(tt, _fw)) { sx += _fw.x; sw++ }
        }
        if (sw) x = 0.35 * x + 0.65 * sx / sw
      }
      mx += x; mz += d.joints.W.z; n++
      // the driver moves its shoulder when a key is out of reach
      dz += d.joints.S.z - d.shoulder.z; dx += d.joints.S.x - d.shoulder.x
    }
    const k = 1 - Math.exp(-dt * 3)
    // out of reach (a far or high bench, a wide leap): come forward until the
    // arms reach again, then ease back. Fed back from last frame's arms, in
    // cm of shoulder travel, settling with a centimetre to spare: first lean
    // in (1/40 rad per cm), then slide forward on the bench (up to 12 cm),
    // then lean further
    let short = -Infinity, shortA = null
    const sd = _sd.set(0, 0, -1)
    for (const a of [arm.L, arm.R]) if (a.drv.visible && a.deficit != null && a.deficit > short) { short = a.deficit; sd.copy(a.deficitDir); shortA = a }
    // ...and ahead of a wide leap: how far short each arm would be over the
    // next LOOK seconds from where her shoulders are now, nearer moments
    // counting a little more, so she is already forward when it lands
    // (not past a leap the hand hasn't left for yet: she gets ready for it
    // once its keys are up, hands.moveAt)
    if (state.playing) for (const a of [arm.L, arm.R]) {
      if (!a.drv.visible) continue
      const S = pos(bones[a.ua1].name), maxL = a.UPPER + a.FORE - 0.05
      const tm = state.songT + hands.lead, mv = hands.moveAt(a.drv.side, tm)
      for (let j = 1; j <= 12; j++) {
        const tau = LOOK * j / 12
        if (mv && tm < mv.depart && tm + tau > mv.depart) break
        if (!a.drv.wristAt(tm + tau, _fw)) break
        const d = _fw.distanceTo(S), sh = d - maxL - 2 * tau / LOOK
        if (sh > short) { short = sh; sd.subVectors(_fw, S).divideScalar(d); shortA = a }
      }
    }
    // Three ways to bring the short arm's shoulder toward its keys, each in
    // cm of shoulder travel, and each grown by how much it helps (the
    // shortfall direction sd projected on the way it moves the shoulder):
    //  • lean in (then slide forward on the bench): toward the keys, -z;
    //  • lean sideways (about 45 cm of spine above the seat): ±x;
    //  • turn the torso about the spine (turn = cm / TURN_R rad): the
    //    shoulder swings round the spine, so turning toward the keys at one
    //    end brings the other shoulder forward, and a hand crossing over
    //    gets its shoulder brought round.
    // Each settles with a centimetre to spare. Once the keys are in reach
    // they ease back slowly (a few cm/s, the slide slower still), so she
    // stays forward through a passage instead of bobbing between its leaps.
    const err = short === -Infinity ? -2 : clamp(short + 1, -2, 15)
    let rin = state.reachIn ?? 0, rs = state.reachSide ?? 0, rt = state.reachTurn ?? 0
    if (err > 0 && shortA) {
      const S = pos(bones[shortA.ua1].name), c = pos('spine05')
      // (leaning in also lowers the shoulders, so it helps keys below them
      // even when they are not ahead: a close, high bench)
      const hIn = clamp(-sd.z + 0.5 * Math.max(0, -sd.y), 0.3, 1)
      let hSide = sd.x
      let hTurn = ((S.z - c.z) * sd.x - (S.x - c.x) * sd.z) / TURN_R
      // the sideways lean only for keys that are off to the side (for a
      // shortfall straight down or back it wanders and sticks); the turn
      // wherever it helps
      const sw = clamp((Math.abs(sd.x) - 0.35) / 0.3, 0, 1)
      hSide *= sw
      const g = hIn * hIn + hSide * hSide + hTurn * hTurn || 1, k = dt * 10 * err / g
      rin += k * hIn; rs += k * hSide; rt += k * hTurn
    } else {
      const r = dt * 2.5 * Math.min(2, -err)
      for (const [x, set] of [[rin, v => rin = v], [rs, v => rs = v], [rt, v => rt = v]]) set(x - Math.sign(x) * Math.min(Math.abs(x), r))
    }
    state.reachIn = rin = clamp(rin, 0, 34)
    state.reachSide = clamp(rs, -12, 12)
    state.reachTurn = clamp(rt, -8, 8)
    // the bench slide is a slow move (a pianist does not scoot for each
    // leap): it follows what the lean cannot cover in about a second and
    // gives it back over several; the lean covers the difference meanwhile
    const slideGoal = clamp(rin - 8, 0, 12), sl = state.reachSlide ?? 0
    state.reachSlide = sl + (slideGoal - sl) * (1 - Math.exp(-dt / (slideGoal > sl ? 0.8 : 5)))
    state.reachLean = (Math.min(rin, 8) + Math.max(0, rin - 8 - state.reachSlide)) / 40
    let lean = 0.02 + 0.28 * state.posture, side = 0, turn = 0
    if (n) {
      mx /= n
      // posture: 0 upright (just off vertical) … 1 well over the keys
      // (the slider goes past both: −0.5 leaning back, 1.6 hunched over)
      const base = 0.02 + 0.28 * state.posture
      lean = clamp(base + Math.max(0, -dz) * 0.02, base - 0.06, 0.65)
      // reach: how far she leans and turns toward the register being played
      // (0 = stays square to the keyboard, 2 = leans well into it)
      side = clamp(mx * 0.004 + dx * 0.01, -0.16, 0.16)
      turn = clamp(mx * 0.004, -0.2, 0.2)
      // into a loud chord's register: she leans and turns into it
      _em.w = 0
      const em = state.playing || state.songT > 0 ? emphAt(state.songT + hands.lead) : null
      if (em && em.w > 0) {
        side = clamp(side + em.w * 0.0035 * em.x, -0.26, 0.26)
        turn = clamp(turn + em.w * 0.003 * em.x, -0.3, 0.3)
        lean += em.w * 0.04
      }
      side *= state.reach; turn *= state.reach
    }
    // (a move into a loud chord is quicker than the drift with the hands)
    const kq = 1 - Math.exp(-dt * (3 + 5 * Math.min(1, _em.w)))
    state.handLean = (state.handLean ?? 0.2) + (lean - (state.handLean ?? 0.2)) * kq
    state.handSide = (state.handSide ?? 0) + (side - (state.handSide ?? 0)) * kq
    state.handTurn = (state.handTurn ?? 0) + (turn - (state.handTurn ?? 0)) * kq
    express(dt)
    state.lean = Math.min(0.9, state.handLean + state.exLean + state.reachLean + (overrides ? overrides.at('lean', state.songT) : 0))
    state.side = clamp(state.handSide + state.exSide + state.reachSide / 45, -0.4, 0.4)
    state.turn = state.handTurn + state.exTurn + state.reachTurn / TURN_R
    // the end: as her hands lift off the last chord and come to the middle,
    // she sits up and comes back square to the keyboard, weight even
    const fin = state.ending = hands.endingAt?.(state.songT + hands.lead) ?? 0
    state.lap = lapAt(state.songT + hands.lead)
    // a hand silent for a while mid-piece rests in her lap, and comes back up before its next note
    // (hand-driver.js restAt); never while she stands, and only where the end's rest would be the lap too
    for (const side of ['L', 'R']) arm[side].rest = state.lapRest !== false && !state.stand ? hands.restAt?.(side, state.songT + hands.lead) ?? 0 : 0
    if (fin > 0) {
      const up = 0.02 + 0.28 * state.posture - 0.05
      state.lean += (up - state.lean) * fin
      state.side *= 1 - fin; state.turn *= 1 - fin
    }
  }

  return {
    hands, state, dims: handDims, form: () => ({ phrases, glances, hipMoves }),
    setOverrides(ov) { overrides = ov; hands.setOverrides(ov) }, get overrides() { return overrides },
    /** the music as read from the notes (for the camera director) */
    music: { energyAt: t => energyAt(t), accentAt: t => accentAt(t), glanceAt: t => glanceAt(t) },
    setNotes: notes => { hands.setNotes(notes); analyse(notes) },
    /** The piece's beat grid ([{ time, strength }], pedal/auto-pedal.js beatsFromMidi, or null to find it from the notes); before setNotes, or it plans the gestures again. */
    setBeats(b) { beatsIn = b || null; if (hands.notes.length) planGest() },
    /** Gesture style (gestures.js GESTURE_STYLES) and size: plans them again (a few ms). */
    // (style: a name or { float: 0..2, ... }; shape: gestures.js GESTURE_SHAPE's fields to change; always: take every gesture the music allows, #058's drills)
    setGestures({ style = state.gestureStyle, amount = state.gestureAmount, shape = state.gestureShape, always = state.gestureAlways } = {}) { Object.assign(state, { gestureStyle: style, gestureAmount: amount, gestureShape: shape, gestureAlways: always }); if (hands.notes.length) planGest() },
    get gestures() { return gest },
    clear: () => hands.clear(),
    setPedals(una, sost, sus) { const k = 0.35; state.pedal[0] += ((una ? 1 : 0) - state.pedal[0]) * k; state.pedal[1] += ((sost ? 1 : 0) - state.pedal[1]) * k; state.pedal[2] += ((sus ? 1 : 0) - state.pedal[2]) * k },
    /** t: song time (s), dt: frame time */
    update(t, dt, playing = true) {
      state.playing = playing && t !== state.songT
      state.songT = t
      hands.update(t, dt)
      body(dt)
      // standing (for a bow): the bend is all she does
      if (state.stand) { state.lean = state.bowLean || 0; state.side = 0; state.turn = 0 }
      pose(dt)
    },
    pos, quat, bone: n => bones[idx[n]],
    measureEyes,
  }
}
