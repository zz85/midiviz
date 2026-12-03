// Fingertip → joint driver for the Experiment #032 pianist.
//
// This is the hand and arm solver of concertstage/avatar-hands.js (#030),
// lifted out of its mesh: the #029 motion model gives fingertip targets, the
// hand is fitted to them (position and yaw), each finger is solved with the
// coupled-joint IK of fingering/hands3d.js and the arm with a two-bone IK.
// What changes is the hand: its knuckles, finger lengths, wrist and arm come
// from the MakeHuman skeleton (measureHand() in rig.js), so the joints this
// solves are exactly where the character's bones go.
//
// Units: centimetres in the piano's frame (key tops at y = 73, key fronts at
// z = 0, the pianist at +z).

import * as THREE from 'three'
import { solveFinger } from '../fingering/hands3d.js'
import { buildMotion, KEY, LEAP, restOffset } from '../fingering/motion.js'
import { planStrokes, velocityRange } from './stroke.js'
import { withGestures } from './behaviours.js'
import { keyX, isBlack, LOW, HIGH, WHITE_W } from '../fingering/keyboard.js'
import { markCrossings, crossOver } from '../fingering/fingering.js'

const KEY_TOP = 73
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const lerp = (a, b, t) => a + (b - a) * t
// How far the hand may bend at the wrist from straight on the forearm
// (radians). A wrist moves ~30–35° toward the little finger (ulnar), ~20°
// toward the thumb (radial), ~70° back and ~80° down; at the piano far less:
// the hand turns with the arm rather than bending sideways, and the wrist
// stays near level. Past these the hand is turned or tilted with the forearm
// (keepWrist), whatever the fit would like.
export const WRIST_RANGE = { ulnar: 25 * Math.PI / 180, radial: 12 * Math.PI / 180, ext: 35 * Math.PI / 180, flex: 45 * Math.PI / 180 }
// The top of the keyboard under (x, z), above the white key tops: a black
// key's top where one is (with a fingertip's width of margin), else 0.
// Black keys run from the back to 5.5 cm behind the white key fronts.
const BLACK_XS = []
for (let m = LOW; m <= HIGH; m++) if (isBlack(m)) BLACK_XS.push(keyX(m))
function keySurface(x, z) {
  if (z > -5.1 || z < -16) return 0
  let lo = 0, hi = BLACK_XS.length - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (BLACK_XS[m] < x) lo = m; else hi = m }
  return Math.min(Math.abs(x - BLACK_XS[lo]), Math.abs(x - BLACK_XS[hi])) < 0.65 + 0.45 ? KEY.BLACK_Y : 0
}
// where on white key p's narrow part, between the black keys beside it, a
// fingertip can rest clear of them (keySurface's margin): x if it already
// is, else the middle of that part
function narrowX(p, x) {
  let lo = keyX(p) - WHITE_W / 2 + 0.2, hi = keyX(p) + WHITE_W / 2 - 0.2
  if (isBlack(p - 1)) lo = Math.max(lo, keyX(p - 1) + 1.15)
  if (isBlack(p + 1)) hi = Math.min(hi, keyX(p + 1) - 1.15)
  return lo <= x && x <= hi ? x : (lo + hi) / 2
}
const _f = v3(), _s = v3(), _u = v3(), _m = new THREE.Matrix4(), _a = v3(), _b = v3(), _c = v3()

function chainReach(L, k, p) {
  return Math.hypot(L[0] + L[1] * Math.cos(p) + L[2] * Math.cos((1 + k) * p), L[1] * Math.sin(p) + L[2] * Math.sin((1 + k) * p))
}

/**
 * Where this hand's fingertips land on a white key (cm into the key, z < 0),
 * from its own measurements: each finger, gently curved (chainReach at
 * 0.5 rad a joint), reaching down from the knuckle line to the key top, lands
 * this far forward of it; the whole set is placed so the thumb plays just
 * inside the key's front edge (THUMB_Z). KEY.WHITE_Z's depths are for the
 * #029 / #030 hand: on a smaller one they put the thumb's key out of its
 * reach, and the slide that rescued it carried the whole hand forward, so
 * the index (and middle) finger pressing a key just under its knuckle hooked.
 * Returns { whiteZ: [, z1..z5], deepZ, knuckleZ } (knuckleZ: the middle knuckle's
 * place at rest, in front of the key fronts when > 0).
 */
const THUMB_Z = -0.8, LITTLE_Z = -1.1
// the hand's move in over the keys for an octave: OCT_IN cm, from keys
// OCT_FROM cm apart (an octave's centres are 16.5 cm apart) to 3 cm more
const OCT_IN = 3, OCT_FROM = 12
// the hand's lowering for a stretch it can't reach, searched in steps of DOWN_STEP cm
const DOWN_STEP = 0.25, SIDE = 2.5, DOWN_GAIN = 0.5
export function handDepths(dims) {
  const { FINGERS, KNUCKLE_Y } = dims
  const nat = [0]
  for (const f of [1, 2, 3, 4, 5]) {
    const d = FINGERS[f], dy = KNUCKLE_Y + d.base[1] - d.rad[2] * 0.9, r = chainReach(d.len, d.k, 0.5)
    nat.push(d.base[2] - Math.sqrt(Math.max(0, r * r - dy * dy)))
  }
  // (no deeper than the black keys start, -5.1 less a fingertip: a finger
  // on a white key there would land on the black key beside it)
  // The hand goes as far in as its most demanding finger needs: the thumb
  // just inside its key's front edge, or the little finger LITTLE_Z inside
  // its own, whichever brings the knuckles further in. (A long thumb lands
  // far forward of the knuckles; placed by the thumb alone, it held the
  // hand so far out that the little finger's natural landing was in front
  // of the keys. The thumb still plays by the front edge, a little more
  // bent: there it is nearest its own base, which lies well behind the
  // knuckles, so it reaches furthest along the keys.)
  const knuckleZ = Math.min(THUMB_Z - nat[1], LITTLE_Z - nat[5])
  const at = (z, f, deepest) => f === 1 ? Math.max(THUMB_Z, knuckleZ + z) : Math.min(-0.6, Math.max(deepest, knuckleZ + z))
  const whiteZ = nat.map((z, f) => (f ? at(z, f, -4.6) : 0))
  // ...except on a key clear of the black keys (D, G, A: deepZ)
  const deepZ = nat.map((z, f) => (f ? at(z, f, -9) : 0))
  return { whiteZ, deepZ, knuckleZ }
}

/** Orthonormal frame: forward f, up as close to hint as possible, side = f × up. */
function frame(forward, upHint, outSide, outUp) {
  outSide.crossVectors(forward, upHint)
  if (outSide.lengthSq() < 1e-8) outSide.set(1, 0, 0)
  outSide.normalize()
  outUp.crossVectors(outSide, forward).normalize()
}

// ── Joint sets ─────────────────────────────────────────────────────────────
// J = { S, E, W, M, R (palm sideways, toward +x), fingers: {f: [p0..p3]} }
function makeJoints() {
  const J = { S: v3(), E: v3(), W: v3(), M: v3(), R: v3(), U: v3(), fingers: {} }
  for (const f of [1, 2, 3, 4, 5]) J.fingers[f] = [v3(), v3(), v3(), v3()]
  return J
}
// palm "forward point": between index and little knuckles, pulled to the middle one
function palmPoint(J, out) {
  const k2 = J.fingers[2][0], k5 = J.fingers[5][0], k3 = J.fingers[3][0]
  return out.addVectors(k2, k5).multiplyScalar(0.5).lerp(k3, 0.3)
}

/**
 * One hand. dims = { FINGERS, KNUCKLE_Y, KNUCKLE_Z, WRIST, UPPER, FORE, REACH }:
 * FINGERS[f] = { len[3], rad[3], base[3] (from the middle knuckle: toward the
 * little finger, up, toward the wrist), dir[3], k, tilt? }.
 */
export function createHandDriver(side, dims) {
  const { FINGERS, KNUCKLE_Y, WRIST, UPPER, FORE, REACH } = dims
  // this hand's own strike depths and knuckle line (handDepths)
  const { whiteZ: WHITE_Z, knuckleZ: KNUCKLE_Z } = handDepths(dims)
  const s = side === 'R' ? 1 : -1
  const J = makeJoints()
  const shoulder = v3(), tip = v3(), base = v3()
  const SHOULDER = new THREE.Vector3(s * 20, 107, 45)
  let visible = false, pitch = 0, pitchGoal = 0
  // the hands crossed: the one over plays further in along the keys and
  // the one under nearer their fronts, so their fingers are not among each
  // other's (setDepth, cm; < 0 in toward the fallboard)
  let depth = 0, depthGoal = 0
  // ...and the one over is carried higher (setLift, cm): its palm clear of
  // the other hand's fingers, its own long fingers reaching down to the keys
  // (and the one under a little lower: < 0)
  let rise = 0, riseGoal = 0
  const RISE_IN = 5
  const riseIn = { x: 0, z: 0 }   // the move in over the keys, as it eases
  // the end of the piece: as the hands lift off the last chord they come in
  // to the middle, square to the keys, a hand's width either side of her
  // (ending(t) → 0..1, from the hands driver; null: never)
  let ending = null
  const END_X = s * 14
  const endBlend = (tr, t) => {
    const u = ending ? ending(t) : 0
    if (u <= 0) return tr
    return [tr[0] + (END_X - tr[0]) * u, tr[1], tr[2] * (1 - u), tr[3] * (1 - u), tr[4] * (1 - u), tr[5] * (1 - u)]
  }
  // the wrist stroke (pianist/stroke.js): knuckle lift and wrist tilt over
  // the song; ptot = the crossing pitch plus the stroke's tilt
  let stroke = null, lift = 0, ptot = 0
  // a gesture's opening of the free fingers (gestures.js: 0 curled .. 1 uncurled)
  let open = 0
  // an override of the wrist's height over the song (pianist/overrides.js, drawn in the studio): cm added at song time t
  let liftOver = null
  // forearm rotation (roll about the hand's long axis, through the middle
  // knuckle and the wrist): positive = the little-finger side down
  let hroll = 0
  // The hand's axes in the world for a yaw, pitch (ptot) and forearm roll:
  // toward the little finger, out of the back of the hand, toward the wrist
  // (the rig maps the rest hand frame onto these)
  const _hq = new THREE.Quaternion(), _hv = v3()
  function handAxes(yaw = hand.yaw, p = ptot, roll = hroll, out = { lat: v3(), up: v3(), back: v3() }) {
    const c = Math.cos(yaw), sn = Math.sin(yaw)
    out.lat.set(s * c, 0, s * sn); out.up.set(0, 1, 0); out.back.set(-sn, 0, c)
    if (p) { _hq.setFromAxisAngle(_hv.set(c, 0, sn), -p); out.up.applyQuaternion(_hq); out.back.applyQuaternion(_hq) }
    // (the rest frame's lateral axis points toward each hand's own little
    // finger, so the left hand's turn about the forward axis is mirrored)
    _hq.setFromAxisAngle(_hv.copy(out.back).negate(), s * roll)
    out.lat.applyQuaternion(_hq); out.up.applyQuaternion(_hq)
    return out
  }
  // The elbow (the rig's last frame: setElbow), null when unknown. The
  // hand's yaw and pitch are kept within WRIST_RANGE of straight on the
  // forearm, from there to the wrist: a wrist bent further turns or tilts
  // the hand with the arm.
  let elbow = null
  const FORE_DEV = dims.FORE_DEV ?? 0, FORE_ELEV = dims.FORE_ELEV ?? 0
  const wristBend = { ulnar: 0, ext: 0 }
  const _ax = { lat: v3(), up: v3(), back: v3() }
  // the wrist's bend for a yaw and pitch: ulnar (> 0 toward the little
  // finger, < 0 radial) and extension (> 0 the back of the hand up), radians
  function bendAt(yaw, p, out, fv, roll = hroll) {
    handAxes(yaw, p, roll, _ax)
    const f = -fv.dot(_ax.back)
    out.ulnar = FORE_DEV - Math.atan2(fv.dot(_ax.lat), f)
    out.ext = FORE_ELEV - Math.atan2(fv.dot(_ax.up), f)
    return out
  }
  // turn placement P ({ x, z, yaw }: the middle knuckle) by δ about pivot
  // (hand frame): where the fingertips are rather than the knuckle, so they
  // stay over their keys
  function turnAbout(P, pivot, d) {
    const [ax, az] = rot(pivot[0], pivot[1], P.yaw)
    P.yaw += d
    const [bx, bz] = rot(pivot[0], pivot[1], P.yaw)
    P.x += ax - bx; P.z += az - bz
  }
  // The same while baking, where the arm is not known yet: the forearm from
  // this driver's own arm IK (from the shoulder as last placed), on a level
  // hand with no roll. The fit then places the hand for the yaw it will
  // play with (and the slide reaches from there); keepWrist only corrects
  // what the rig's arm does differently.
  const _bw = v3(), _be = v3(), _bf = v3(), _bb = { ulnar: 0, ext: 0 }
  function bakeWrist(P) {
    const d = FINGERS[3]
    for (let it = 0; it < 4; it++) {
      const [bx, bz] = rot(s * d.base[0], d.base[2], P.yaw), [wx, wz] = rot(s * WRIST[0], WRIST[2], P.yaw)
      _bw.set(P.x + bx + wx, P.y + d.base[1] + WRIST[1], P.z + bz + wz)
      armIK(_bw, _be)
      bendAt(P.yaw, 0, _bb, _bf.subVectors(_bw, _be).normalize(), 0)
      const du = _bb.ulnar - THREE.MathUtils.clamp(_bb.ulnar, -WRIST_RANGE.radial, WRIST_RANGE.ulnar)
      if (Math.abs(du) < 1e-3) break
      turnAbout(P, [P.px, P.pz], -s * du)
    }
    return P
  }
  // the wrist, from the middle knuckle (basePos); raised by pitching the
  // hand about its knuckles (a hand crossing over the other: the fingers
  // drop onto the keys from a high wrist, setPitch; the stroke's tilt)
  const _k3 = v3()
  function wristOf(out) {
    basePos(3, _k3)
    const cp = Math.cos(ptot), sp = Math.sin(ptot)
    const wy = WRIST[1] * cp + WRIST[2] * sp, wzp = -WRIST[1] * sp + WRIST[2] * cp
    const [wx, wz] = rot(s * WRIST[0], wzp, hand.yaw)
    return out.set(_k3.x + wx, _k3.y + wy, _k3.z + wz)
  }
  const _kw = v3(), _kf = v3(), _ke = v3(), elbowOff = v3(), _kb = { ulnar: 0, ext: 0 }
  function keepWrist(pivot) {
    if (!elbow) { wristBend.ulnar = wristBend.ext = 0; return }
    const R = WRIST_RANGE, clamp = THREE.MathUtils.clamp
    const keep = [hand.x, hand.z, hand.yaw, ptot]
    // A few damped Newton steps, the forearm re-aimed from the elbow at
    // each: turning the hand by δ about the vertical changes its ulnar bend
    // by about s·δ (and a little more, as the wrist swings the other way and
    // takes the forearm with it); raising the wrist by δ lowers the
    // extension by about δ. The elbow: where the rig put it last frame...
    // ...moved with the wrist since as this driver's own arm IK has it
    // (the rig's elbow differs from that by elbowOff: steered round the
    // body, leading the hand). What that misses, the rig's redo catches.
    for (let it = 0; it < 8; it++) {
      wristOf(_kw); armIK(_kw, _ke).add(elbowOff)
      bendAt(hand.yaw, ptot, wristBend, _kf.subVectors(_kw, _ke).normalize())
      const du = wristBend.ulnar - clamp(wristBend.ulnar, -R.radial, R.ulnar)
      const de = wristBend.ext - clamp(wristBend.ext, -R.flex, R.ext)
      if (Math.abs(du) < 2e-3 && Math.abs(de) < 2e-3) break
      turnAbout(hand, pivot, -s * du * 0.7); ptot += de * 0.8
    }
    // (a degenerate arm, the elbow on the wrist: leave the hand as fitted)
    if (![hand.x, hand.z, hand.yaw, ptot].every(Number.isFinite)) { [hand.x, hand.z, hand.yaw, ptot] = keep; wristBend.ulnar = wristBend.ext = 0 }
  }
  const knuckleUp = d => d.base[1] * Math.cos(hroll) - d.base[0] * Math.sin(hroll)
  const thumbCurl = { side: new THREE.Vector3(s, 0, 0), tilt: FINGERS[1].tilt }
  // Where each fingertip sits in a relaxed hand, relative to the middle
  // knuckle (x across, z forward is negative): the same rest places the
  // motion model uses, so a hand with nothing to do fits itself exactly.
  const REST = [1, 2, 3, 4, 5].map(f => [restOffset(side, f), WHITE_Z[f] - KNUCKLE_Z])
  // Sideways limits (radians) around each finger's neutral direction: tight
  // for a finger that is not playing, looser while it holds a key; the thumb
  // swings much further (it passes under the hand).
  // free-finger box around its rest tip, in the hand frame: [toward the thumb, toward the little finger, ± forward/back] (cm)
  const FREE_BOX = [null, [-1.2, 5.5, 2.2], [-1, 1, 2], [-0.8, 0.8, 2], [-0.8, 0.8, 2], [-1, 1.2, 2]]
  const SPLAY = { free: [0, 0.4, 0.13, 0.1, 0.12, 0.16], held: [0, 0.95, 0.34, 0.28, 0.3, 0.4], max: [0, 1.2, 0.6, 0.5, 0.55, 0.75] }
  const NEUTRAL = [1, 2, 3, 4, 5].map(f => { const d = FINGERS[f].dir, l = Math.hypot(d[0], d[2]); return [s * d[0] / l, d[2] / l] })
  // smoothed hand placement: middle knuckle (x, z), yaw, plus a reach slide
  const hand = { x: s * 12, z: KNUCKLE_Z, yaw: 0, init: false }
  const slide = v3(), slideGoal = v3()
  // (pitch, vel, on, strike: the key each fingertip plays or is about to, its note's velocity and onset, and the tip's speed through the key in cm/s, from the pose; null between notes)
  const diag = { splay: [0, 0, 0, 0, 0], err: [0, 0, 0, 0, 0], press: [0, 0, 0, 0, 0], pitch: [null, null, null, null, null], vel: [0, 0, 0, 0, 0], on: [null, null, null, null, null], strike: [0, 0, 0, 0, 0], dip: [1, 1, 1, 1, 1], target: [v3(), v3(), v3(), v3(), v3()] }
  // rotate a hand-frame (x, z) offset by the yaw; θ > 0 turns the fingers toward +x
  const rot = (x, z, th) => { const c = Math.cos(th), n = Math.sin(th); return [x * c - z * n, x * n + z * c] }

  function armIK(W, out) {
    // two bones from the shoulder to the wrist; lean in when it cannot reach
    shoulder.copy(SHOULDER)
    const d = _a.subVectors(W, shoulder)
    let L = d.length()
    const maxL = UPPER + FORE - 0.3
    if (L > maxL) { shoulder.addScaledVector(d.normalize(), L - maxL); L = maxL; d.subVectors(W, shoulder) }
    const n = d.normalize()
    const cosA = THREE.MathUtils.clamp((UPPER * UPPER + L * L - FORE * FORE) / (2 * UPPER * L), -1, 1)
    const sinA = Math.sqrt(1 - cosA * cosA)
    const pole = _b.set(s * 0.6, -0.75, 0.3)
    pole.addScaledVector(n, -pole.dot(n)).normalize()
    J.S.copy(shoulder)
    return out.copy(shoulder).addScaledVector(n, UPPER * cosA).addScaledVector(pole, UPPER * sinA)
  }

  // Fit the hand to the fingertip targets: the rigid motion (x, z, yaw) that
  // best carries the relaxed fingertips onto the targets, weighted toward
  // the fingers that are pressing (closed-form 2D Procrustes).
  function fitHand(tips, anchor) {
    let W = 0, px = 0, pz = 0, qx = 0, qz = 0
    // pressing fingers count most; a free finger counts where it rests
    // around the motion model's hand anchor, not where it may be flying to
    const w = [], Q = []
    for (let i = 0; i < 5; i++) {
      const t = tips[i], held = t.press > 0.2
      w.push(held ? 0.25 + 1.2 * t.press : 0.12)
      Q.push(held ? [t.x, t.z] : [anchor.x + REST[i][0], KNUCKLE_Z + REST[i][1] - 2.5 * anchor.black + 2 * anchor.idle])
    }
    for (let i = 0; i < 5; i++) { W += w[i]; px += w[i] * REST[i][0]; pz += w[i] * REST[i][1]; qx += w[i] * Q[i][0]; qz += w[i] * Q[i][1] }
    px /= W; pz /= W; qx /= W; qz /= W
    let sc = 0, ss = 0
    for (let i = 0; i < 5; i++) {
      const ax = REST[i][0] - px, az = REST[i][1] - pz, bx = Q[i][0] - qx, bz = Q[i][1] - qz
      sc += w[i] * (ax * bx + az * bz); ss += w[i] * (ax * bz - az * bx)
    }
    let yaw = THREE.MathUtils.clamp(Math.atan2(ss, sc), -0.32, 0.32)
    // the forearm's line pulls the hand round a little (playing far out, the
    // fingers turn with the arm)
    const armYaw = Math.atan2(qx - SHOULDER.x, -(qz - SHOULDER.z))
    yaw = THREE.MathUtils.clamp(0.75 * yaw + 0.3 * armYaw, -0.4, 0.4)
    const [rx, rz] = rot(px, pz, yaw)
    // An octave (the keys it presses an octave or so apart): the hand goes
    // in over the keys, up to OCT_IN cm. Its fingers can't spread wider, and
    // there the thumb, whose base lies well behind the knuckles, reaches
    // sideways rather than forward; the little finger plays further in.
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < 5; i++) if (tips[i].press > 0.2) { lo = Math.min(lo, tips[i].x); hi = Math.max(hi, tips[i].x) }
    const wide = hi > lo ? OCT_IN * smooth(OCT_FROM, OCT_FROM + 3, hi - lo) : 0
    return { x: qx - rx, z: THREE.MathUtils.clamp(qz - rz - wide, KNUCKLE_Z - 6.5, KNUCKLE_Z + 4), yaw, y: KEY_TOP + KNUCKLE_Y + 1.2 * anchor.idle, px, pz }
  }

  function basePos(f, out) {
    const d = FINGERS[f]
    // rolled with the forearm, then pitched about the knuckle line (setPitch)
    const cr = Math.cos(hroll), sr = Math.sin(hroll)
    const lf = d.base[0] * cr + d.base[1] * sr, up = d.base[1] * cr - d.base[0] * sr
    const cp = Math.cos(ptot), sp = Math.sin(ptot)
    const by = up * cp + d.base[2] * sp, bzp = -up * sp + d.base[2] * cp
    const [bx, bz] = rot(s * lf, bzp, hand.yaw)
    return out.set(hand.x + bx, hand.y + by, hand.z + bz).add(slide)
  }

  // What the fit cannot cover, a slide does (and it relaxes back to zero):
  // a held key out of reach, or so far sideways the finger would splay.
  // how far the worst pressed finger is out of reach (or splayed past its
  // limit) with the hand as it is and slide as it is set
  // (outer: an object, whose .inner takes the turns of the fingers between the
  // thumb and the little finger, left out of the worst: turned past their
  // limit they are held at it and land at their keys' own depth a little to
  // the side, where a finger out of reach can't land)
  function worstOf(tips, spread, outer = null) {
    let worst = 0
    if (outer) outer.inner = 0
    for (const f of [1, 2, 3, 4, 5]) {
      const d = FINGERS[f], t = tips[f - 1]
      if (!(t.press > 0.2)) continue
      basePos(f, base)
      tip.set(t.x, KEY_TOP + t.y + d.rad[2] * 0.9, t.z)
      _b.subVectors(tip, base)
      worst = Math.max(worst, _b.length() - chainReach(d.len, d.k, 0.3))
      const [nx, nz] = rot(NEUTRAL[f - 1][0], NEUTRAL[f - 1][1], hand.yaw)
      const ang = Math.atan2(nx * _b.z - nz * _b.x, nx * _b.x + nz * _b.z), over = Math.abs(ang) - (SPLAY.held[f] + spread * (SPLAY.max[f] - SPLAY.held[f]))
      if (over > 0) { const e = Math.hypot(_b.x, _b.z) * Math.sin(over); if (outer && f > 1 && f < 5) outer.inner = Math.max(outer.inner, e); else worst = Math.max(worst, e) }
    }
    return worst
  }
  function computeSlideGoal(tips) {
    slideGoal.set(0, 0, 0)
    let worst = 0
    const saved = slide.clone(); slide.set(0, 0, 0)
    // (while two keys or more are held, a free finger doesn't pull the hand
    // after it: the held keys say where the hand is)
    const pressing2 = tips.filter(t => t.press > 0.2).length >= 2
    // (an octave spreads the hand as wide as it goes: the thumb and the
    // little finger to their limits, SPLAY.max, rather than SPLAY.held)
    let lo = Infinity, hi = -Infinity
    for (const t of tips) if (t.press > 0.2) { lo = Math.min(lo, t.x); hi = Math.max(hi, t.x) }
    const spread = hi > lo ? smooth(OCT_FROM, OCT_FROM + 3, hi - lo) : 0
    for (const f of [1, 2, 3, 4, 5]) {
      const d = FINGERS[f], t = tips[f - 1]
      // (a free finger only when it is about to land: one resting near the
      // keys, as the 'fall' touch holds them, is not reaching for anything)
      if (!(t.press > 0.2 || (!pressing2 && t.y < 0.6 && (t.rest ?? 0) < 0.3))) continue
      basePos(f, base)
      tip.set(t.x, KEY_TOP + t.y + d.rad[2] * 0.9, t.z)
      _a.subVectors(tip, base)
      // (out of reach = beyond a nearly straight finger, 0.3 rad a joint: the
      // hand is placed for the gently curved one, 0.5, so the fit's own
      // compromises do not count)
      const e = _a.length() - chainReach(d.len, d.k, 0.3)
      if (e > worst) { worst = e; slideGoal.copy(_a).setLength(e) }
      const [nx, nz] = rot(NEUTRAL[f - 1][0], NEUTRAL[f - 1][1], hand.yaw)
      const ang = Math.atan2(nx * _a.z - nz * _a.x, nx * _a.x + nz * _a.z), over = Math.abs(ang) - (SPLAY.held[f] + spread * (SPLAY.max[f] - SPLAY.held[f]))
      if (over > 0) {
        const h = Math.hypot(_a.x, _a.z), e2 = h * Math.sin(over)
        if (e2 > worst) { worst = e2; slideGoal.set(_a.x, 0, _a.z).setLength(e2) }
      }
    }
    slideGoal.y = THREE.MathUtils.clamp(slideGoal.y, -2, 1.5)
    // ...but never forward over the keys: that only hooks every finger
    slideGoal.z = THREE.MathUtils.clamp(slideGoal.z, -4.5, 2)
    // Slid all the way for the worst finger, another pressed one may come up
    // short instead (an octave: the hand slid toward the little finger leaves
    // the thumb out of reach): as far along it as leaves the worst of them
    // least out of reach
    if (worst > 0 && pressing2) {
      const full = slideGoal.clone(), need = lam => { slide.copy(full).multiplyScalar(lam); return worstOf(tips, spread) }
      let a = 0, b = 1
      for (let it = 0; it < 10; it++) { const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3; if (need(m1) <= need(m2)) b = m2; else a = m1 }
      slideGoal.copy(full).multiplyScalar((a + b) / 2)
    }
    // Still out of reach on a wide stretch (an octave on black keys: the
    // little finger hangs down to them from knuckles ~4 cm above, and a
    // 5.6 cm finger reaches ~4 cm out from there), the hand comes down over
    // the keys, as a pianist's flattens for it: to the highest place, down
    // to the clamp above, that leaves the worst finger least out of reach,
    // with the slide along the keys found again there (within SIDE cm), the
    // fingers between turned no further than before. Only where that brings
    // the worst finger DOWN_GAIN cm or more nearer: a little nearer, the
    // placement the fit chose did as well at the keys.
    if (worst > 0 && pressing2 && spread > 0) {
      const g = slideGoal.clone(), o = {}
      slide.copy(g); const w0 = worstOf(tips, spread, o), i0 = o.inner
      const cost = (x, y) => { slide.set(x, y, g.z); const w = worstOf(tips, spread, o); return Math.max(w, o.inner - i0) }
      if (w0 > 0.05) {
        const atY = y => {
          let a = g.x - SIDE, b = g.x + SIDE
          for (let it = 0; it < 10; it++) { const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3; if (cost(m1, y) <= cost(m2, y)) b = m2; else a = m1 }
          return [cost((a + b) / 2, y), (a + b) / 2]
        }
        let best = [w0, g.x], bestY = g.y
        for (let y = g.y; y >= -2 - 1e-6; y -= DOWN_STEP) { const r = atY(y); if (r[0] < best[0] - 0.05) { best = r; bestY = y } }
        if (best[0] < w0 - DOWN_GAIN) slideGoal.set(best[1], bestY, g.z)
      }
    }
    slide.copy(saved)
    return slideGoal
  }

  // Keys held down longer than the hand can keep them (a pianist lets go of
  // them, the pedal or the sound carrying on): at each sample, the hand is
  // placed and slid for the notes it is striking now, as if the older keys
  // it still holds (struck at least LET_GO_MIN s before the newest it
  // presses) were already up; each of those older keys now more than LET_GO
  // cm past its finger's reach (near straight, 0.15 rad a joint) is let go
  // there. (Placed for every key it holds, the slide reaches for whichever
  // is furthest, and a newly struck key could be the one left short.)
  // Returns Map(pitch@on -> time) of those keys. The written notes are as
  // they were: only the hand lets go.
  const LET_GO = 0.5, LET_GO_MIN = 0.1
  function letGoTimes(poseAt, t0, n, h) {
    const keep = { ...hand }, keepSlide = slide.clone(), keepP = ptot, keepR = hroll
    ptot = 0; hroll = 0
    const out = new Map()
    for (let i = 0; i < n; i++) {
      const t = t0 + i * h, pose = poseAt(t); if (!pose) continue
      const tips = pose.fingers
      let newest = -Infinity, count = 0
      for (const x of tips) if (x.press > 0.2 && x.on != null) { count++; newest = Math.max(newest, x.on) }
      if (count < 2) continue
      const old = x => x.press > 0.2 && x.on != null && x.on <= newest - 0.03 && t - x.on >= LET_GO_MIN
      if (!tips.some(old)) continue
      const now = tips.map(x => old(x) ? { ...x, press: 0 } : x)
      for (const set of [tips, now]) {
        const f = bakeWrist(fitHand(set, pose.anchor))
        hand.x = f.x; hand.z = f.z; hand.yaw = f.yaw; hand.y = KEY_TOP + KNUCKLE_Y + 1.2 * pose.anchor.idle
        slide.copy(computeSlideGoal(set))
        for (let k = 0; k < 5; k++) {
          const x = tips[k]
          if (!old(x)) continue
          const key = x.pitch + '@' + x.on
          if (out.has(key)) continue
          const d = FINGERS[k + 1]
          basePos(k + 1, base)
          tip.set(x.x, KEY_TOP + x.y + d.rad[2] * 0.9, x.z)
          if (base.distanceTo(tip) - chainReach(d.len, d.k, 0.15) > LET_GO) out.set(key, t)
        }
      }
    }
    Object.assign(hand, keep); slide.copy(keepSlide); ptot = keepP; hroll = keepR
    return out
  }

  // The hand's placement and slide, baked over the whole song ahead of time.
  // Smoothed as they play (a low-pass each frame) they make the hand trail
  // the notes on runs and leaps; baked, they are smoothed forward and
  // backward, which settles the hand just as well with no lag.
  // (Same as concertstage/avatar-hands.js.)
  let track = null
  const COLS = 6   // x, z, yaw, slide x, y, z
  const trackOut = new Float32Array(COLS)
  function trackAt(t) {
    if (!track || t == null) return null
    const u = (t - track.t0) / track.h, i = Math.floor(u)
    if (i < 0 || i >= track.n - 1) return null
    const a = i * COLS, b = a + COLS, w = u - i, X = track.X
    if (Number.isNaN(X[a]) || Number.isNaN(X[b])) return null
    for (let c = 0; c < COLS; c++) trackOut[c] = X[a + c] + (X[b + c] - X[a + c]) * w
    return trackOut
  }
  // forward-backward one-pole over columns [c0, c1) (zero phase); NaN = no pose
  function zeroPhase(X, n, c0, c1, k) {
    for (let c = c0; c < c1; c++) {
      for (const [from, to, step] of [[0, n, 1], [n - 1, -1, -1]]) {
        let y = NaN
        for (let i = from; i !== to; i += step) {
          const x = X[i * COLS + c]
          if (Number.isNaN(x)) { y = NaN; continue }
          y = Number.isNaN(y) ? x : y + (x - y) * k
          X[i * COLS + c] = y
        }
      }
    }
  }
  /** poseAt(t) → this hand's pose; samples [t0, t0 + (n-1)·h]. moves: its
   * planned leaps (fingering/motion.js LEAP), which keep their own timing */
  function bakeTrack(poseAt, t0, n, h, moves = []) {
    const X = new Float32Array(n * COLS).fill(NaN)
    const keep = { ...hand }, keepSlide = slide.clone()
    for (let i = 0; i < n; i++) {
      const pose = poseAt(t0 + i * h); if (!pose) continue
      const f = bakeWrist(fitHand(pose.fingers, pose.anchor))
      X[i * COLS] = f.x; X[i * COLS + 1] = f.z; X[i * COLS + 2] = f.yaw
    }
    // (a planned leap is already smooth, and timed: from the release, there
    // early. The smoothing, which settles the hand through runs, would start
    // it before the keys are up and land it late, its long tail still
    // creeping in at the onset. So it is left out of each leap, the fit kept
    // as it is there, and starts again from it on either side: the gap breaks
    // the filter, as zeroPhase's NaN does.)
    const keepRaw = []
    for (const m of moves) for (let i = Math.max(0, Math.ceil((m.depart - t0) / h)); i < n && t0 + i * h <= m.end; i++) {
      for (let c = 0; c < 3; c++) { const k = i * COLS + c; keepRaw.push(k, X[k]); X[k] = NaN }
    }
    zeroPhase(X, n, 0, 3, 1 - Math.exp(-14 * h))
    for (let j = 0; j < keepRaw.length; j += 2) X[keepRaw[j]] = keepRaw[j + 1]
    for (let i = 0; i < n; i++) {
      if (Number.isNaN(X[i * COLS])) continue
      const pose = poseAt(t0 + i * h)
      hand.x = X[i * COLS]; hand.z = X[i * COLS + 1]; hand.yaw = X[i * COLS + 2]
      hand.y = KEY_TOP + KNUCKLE_Y + 1.2 * pose.anchor.idle
      const g = computeSlideGoal(pose.fingers)
      X[i * COLS + 3] = g.x; X[i * COLS + 4] = g.y; X[i * COLS + 5] = g.z
    }
    zeroPhase(X, n, 3, 6, 1 - Math.exp(-18 * h))
    Object.assign(hand, keep); slide.copy(keepSlide)
    track = { t0, h, n, X }
  }
  function clearTrack() { track = null }
  // where the wrist will be at song time t, from the baked placement (no
  // finger IK: the middle knuckle at the hand's current height); null when
  // nothing is baked there. Lets the body lean in before a leap arrives.
  function wristAt(t, out) {
    let tr = trackAt(t); if (!tr) return null
    tr = endBlend(tr, t)
    const d = FINGERS[3], [bx, bz] = rot(s * d.base[0], d.base[2], tr[2]), [wx, wz] = rot(s * WRIST[0], WRIST[2], tr[2])
    const up = stroke ? stroke.at(t)[0] : 0
    return out.set(tr[0] + bx + tr[3] + wx, hand.y - lift + up + d.base[1] + tr[4] + WRIST[1], tr[1] + bz + tr[5] + wz)
  }

  // live (no plan): a slight roll toward whichever side of the hand presses
  let pr = 0
  function pressRoll(tips, dt) {
    const goal = 0.18 * ((tips[4].press + tips[3].press * 0.5) - (tips[0].press + tips[1].press * 0.5))
    pr += (goal - pr) * Math.min(1, dt / 0.05)
    return pr
  }

  let lastPose = null, lastT = 0
  function update(pose, dt, t) {
    lastPose = pose; lastT = t
    if (!pose) { visible = false; pitch = 0; depth = 0; rise = 0; lift = 0; ptot = 0; hroll = 0; open = 0; elbow = null; return }
    pitch += (pitchGoal - pitch) * Math.min(1, dt / (pitchGoal > pitch ? 0.05 : 0.12))
    depth += (depthGoal - depth) * Math.min(1, dt / 0.08)
    if (Math.abs(depth) < 0.02 && !depthGoal) depth = 0
    // (up quickly, as the hand comes over; down more slowly)
    rise += (riseGoal - rise) * Math.min(1, dt / (riseGoal > rise ? 0.04 : 0.12))
    if (Math.abs(rise) < 0.02 && !riseGoal) rise = 0
    visible = true
    const { anchor, fingers: tips } = pose
    const fit = fitHand(tips, anchor)
    const tr0 = trackAt(t), tr = tr0 && endBlend(tr0, t)
    if (tr) {
      // the stroke: carried above the keys between notes, the wrist tilting
      const st = stroke ? stroke.at(t) : null
      // (a hand carried over the other keeps its crossing lift alone: no gesture on top of it)
      lift = st ? st[0] - (riseGoal > 0.05 ? st[5] || 0 : 0) : 0
      ptot = THREE.MathUtils.clamp(pitch + (st ? st[1] : 0), -0.5, 1.1)
      // the forearm's rotation, planned from the fingering (stroke.js)
      hroll = st ? st[2] : pressRoll(tips, dt)
      open = st ? st[4] || 0 : 0
      hand.x = tr[0]; hand.z = tr[1]; hand.yaw = tr[2]; hand.y = fit.y + lift; hand.init = true
      slide.set(tr[3], tr[4], tr[5])
    } else {
      // live (or outside the baked song): smooth as it plays
      lift = 0; ptot = pitch; open = 0
      hroll = pressRoll(tips, dt)
      if (!hand.init) { Object.assign(hand, fit, { init: true }) }
      const k = Math.min(1, dt * 14)
      hand.x += (fit.x - hand.x) * k; hand.z += (fit.z - hand.z) * k
      hand.yaw += (fit.yaw - hand.yaw) * k; hand.y = fit.y
      slide.lerp(computeSlideGoal(tips), Math.min(1, dt * 18))
    }
    // the studio's lift curve (pianist/overrides.js): cm added to the wrist's height, baked or live
    if (liftOver) { const o = liftOver(t); if (o) { lift += o; hand.y += o } }
    // never past what a wrist can bend: the hand turns and tilts with the
    // forearm where the fit alone would bend it further
    keepWrist([fit.px, fit.pz])
    hand.z += depth; hand.y += rise
    // ...its pressed fingers still reaching their keys (a nearly straight
    // finger, 0.25 rad a joint): from higher up a finger reaches less far
    // forward, so the hand moves in over its keys (by up to RISE_IN cm, as a
    // crossing hand comes down onto them from above, fingers steep), and
    // what that cannot make up comes off the height
    let eased = false
    if (rise > 0) for (let pass = 0; pass < 2; pass++) {
      let need = 0, nx = 0, nz = 0, over = 0
      for (const f of [1, 2, 3, 4, 5]) {
        const t = tips[f - 1], d = FINGERS[f]
        if (!(t.press > 0.2)) continue
        basePos(f, base)
        const dx = t.x - base.x, dz = t.z + depth - base.z, dy = base.y - (KEY_TOP + t.y + d.rad[2] * 0.9)
        const R = chainReach(d.len, d.k, 0.25), h = Math.hypot(dx, dz), hMax = Math.sqrt(Math.max(0, R * R - dy * dy))
        if (h - hMax > need) { need = h - hMax; nx = dx / (h || 1); nz = dz / (h || 1) }
        over = Math.max(over, dy - Math.sqrt(Math.max(0, R * R - h * h)))
      }
      // (eased, from frame to frame: the keys it reaches for change as they
      // are struck and let go, and the hand would jump with them)
      if (pass === 0) {
        const m = Math.max(0, Math.min(need, RISE_IN)), k = Math.min(1, dt / 0.06)
        riseIn.x += (nx * m - riseIn.x) * k; riseIn.z += (nz * m - riseIn.z) * k
        hand.x += riseIn.x; hand.z += riseIn.z; eased = true; continue
      }
      if (need > 0 && over > 0) hand.y -= Math.min(rise, over)
    }
    // (and back out the same way once it isn't needed)
    if (!eased && (riseIn.x || riseIn.z)) {
      const k = Math.min(1, dt / 0.06)
      riseIn.x -= riseIn.x * k; riseIn.z -= riseIn.z * k
      if (Math.abs(riseIn.x) + Math.abs(riseIn.z) < 0.01) riseIn.x = riseIn.z = 0
      hand.x += riseIn.x; hand.z += riseIn.z
    }
    // fingertip targets in the hand frame (lx toward the little finger = s·x)
    const lx = [], lz = [], held = [], ty = []
    // the motion's own target of each free finger (hand frame), and how far it
    // is from settled (fingering/motion.js rest: 0 on its key, 1 settled)
    const rawX = [], rawZ = [], rawY = [], unsettled = []
    for (const f of [1, 2, 3, 4, 5]) {
      const d = FINGERS[f]
      let t = tips[f - 1]
      // (a held key struck further in or out with the hand: a white key
      // between the black keys on its narrow part, a black key along it)
      if (depth && t.press > 0.2 && t.pitch != null) {
        const black = isBlack(t.pitch)
        const z = THREE.MathUtils.clamp(t.z + depth, black ? -12.5 : -11, black ? -6 : -0.8)
        t = { ...t, z, x: !black && z < -4.6 ? narrowX(t.pitch, t.x) : t.x }
      }
      let [ax, az] = rot(t.x - hand.x - slide.x, t.z - hand.z - slide.z, -hand.yaw)
      // A finger pressing a key that lies too close under its knuckle (the
      // hand brought well in for a thumb on a black key, say) strikes it
      // further in instead of hooking back under itself: up to its natural
      // reach. A white key, between the black keys if it must (then on its
      // narrow part, clear of them); a black key, along its length.
      // (not for a hand carried high over the other: its fingers come down
      // steeply onto their keys from above, rise)
      if (f > 1 && t.press > 0.2 && t.pitch != null && az > REST[f - 1][1] + 1.2 && rise < 0.5) {
        const black = isBlack(t.pitch)
        const z = Math.max(black ? -12.5 : -11, t.z - (az - REST[f - 1][1] - 1.2) / Math.max(0.6, Math.cos(hand.yaw)))
        t = { ...t, z, x: !black && z < -4.6 ? narrowX(t.pitch, t.x) : t.x }
        ;[ax, az] = rot(t.x - hand.x - slide.x, t.z - hand.z - slide.z, -hand.yaw)
      }
      let x = s * ax, z = az
      held.push(t.press > 0.2)
      rawX.push(x); rawZ.push(z); rawY.push(KEY_TOP + t.y + d.rad[2] * 0.9); unsettled.push(held[f - 1] ? 0 : 1 - Math.min(1, Math.max(0, t.rest ?? 1)))
      if (!held[f - 1]) {
        // a free finger moves with the hand: keep it near its relaxed place
        // (the thumb may tuck under toward the fingers)
        const r = REST[f - 1], box = FREE_BOX[f]
        x = s * r[0] + THREE.MathUtils.clamp(x - s * r[0], box[0], box[1])
        z = r[1] + THREE.MathUtils.clamp(z - r[1], -box[2], box[2])
        // a relaxed finger reaches forward from its knuckle in a gentle curve;
        // a tip pulled in close under the knuckle makes it stand up hooked
        // (further out as a gesture opens the hand)
        if (f > 1) z = Math.min(z, d.base[2] - REACH[f] - 1.6 * open)
      }
      // (a free finger rides up with the hand when the stroke lifts it)
      // (a free finger rides with its knuckle as the forearm rolls)
      // (and with it as it is carried over the other hand: rise)
      let y = KEY_TOP + t.y + d.rad[2] * 0.9 + (held[f - 1] ? 0 : lift + rise + knuckleUp(d) - d.base[1])
      // ...where the arm already carries the hand up for the note, the
      // finger's own fall (fingering/motion.js touch 'fall') gives way to it
      if (!held[f - 1] && t.lift && lift > 0) y -= t.lift * Math.min(1, lift / 3)
      // a lifted finger stays curled: its tip never rises to knuckle height
      // (one rising for its own note may lift higher, raised from the knuckle
      // like a real finger: up to ~2 cm more)
      // (a gesture's open hand: the fingers nearly straight, the tips up toward the knuckles)
      if (!held[f - 1]) y = Math.min(y, hand.y + slide.y + knuckleUp(d) - (f === 1 ? 2.6 - 0.8 * open : 4.3 - Math.max(Math.min(2.1, t.lift || 0), 2.6 * open)))
      lx.push(x); lz.push(z); ty.push(y)
    }
    // a free finger's sideways turn from its neutral direction is limited
    // (in the hand frame: knuckle at (base[0], base[2]), lx toward the little finger)
    const turn = (i, lim) => {
      const d = FINGERS[i + 1], l = Math.hypot(d.dir[0], d.dir[2]), nx = d.dir[0] / l, nz = d.dir[2] / l
      const vx = lx[i] - d.base[0], vz = lz[i] - d.base[2]
      const ang = Math.atan2(nx * vz - nz * vx, nx * vx + nz * vz)
      diag.splay[i] = Math.abs(ang)
      if (Math.abs(ang) <= lim) return
      const [cx, cz] = rot(vx, vz, -(ang - Math.sign(ang) * lim))
      lx[i] = d.base[0] + cx; lz[i] = d.base[2] + cz
    }
    for (let i = 0; i < 5; i++) if (!held[i]) turn(i, SPLAY.free[i + 1])
    // a pressed finger may turn further, but not past what a hand can do:
    // when a held key is out of the hand's reach (a long note held while the
    // hand moves on) the limit wins and the finger falls short of the key
    // instead of pointing sideways along the keyboard
    // It falls short sideways, at its key's own depth: swung about the
    // knuckle it would also reach further in, under the black keys
    const offKey = [false, false, false, false, false]
    for (let i = 0; i < 5; i++) if (held[i]) {
      const x0 = lx[i], z0 = lz[i]
      turn(i, SPLAY.max[i + 1])
      if (lx[i] === x0 && lz[i] === z0) continue
      const d = FINGERS[i + 1], bx = d.base[0], bz = d.base[2], vx = lx[i] - bx, vz = lz[i] - bz, r = Math.hypot(vx, vz) || 1
      const ux = vx / r, uz = vz / r, k = (z0 - bz) / uz
      if (Math.abs(uz) > 0.3 && k > 0 && k < 1.6 * r) { lx[i] = bx + k * ux; lz[i] = z0 }
      // off its own key now? then it rests on whatever is under it
      const p = tips[i].pitch
      if (p != null) {
        const [wx, wz] = rot(s * lx[i], lz[i], hand.yaw)
        offKey[i] = Math.abs(hand.x + slide.x + wx - keyX(p)) > (isBlack(p) ? 0.65 : 1.17)
      }
    }
    // a free finger beside a pressed one keeps clear of it: it is swung
    // about its knuckle until its middle and tip lie a finger's width to its
    // own side of the pressed finger's line (a pressed finger reaching
    // sideways pushes its neighbours along, it never sweeps across them)
    const clearOf = (i, j) => {
      const bi = FINGERS[i + 1].base, bj = FINGERS[j + 1].base, side = Math.sign(i - j)
      let hx = lx[j] - bj[0], hz = lz[j] - bj[2]; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl
      const off = (x, z) => side * (hx * (z - bj[2]) - hz * (x - bj[0]))
      const r = Math.hypot(lx[i] - bi[0], lz[i] - bi[2]) || 1
      let ang = Math.atan2(lx[i] - bi[0], bi[2] - lz[i])
      for (let it = 0; it < 24; it++) {
        const sx = Math.sin(ang), cz = Math.cos(ang)
        const ok = off(bi[0] + r * sx, bi[2] - r * cz) >= GAP && off(bi[0] + 0.6 * r * sx, bi[2] - 0.6 * r * cz) >= GAP * 0.9
        if (ok) break
        ang += side * 0.05
      }
      lx[i] = bi[0] + r * Math.sin(ang); lz[i] = bi[2] - r * Math.cos(ang)
    }
    const GAP = 1.75
    // outward from the pressed fingers: each free finger clears the one
    // before it (pressed or already placed)
    for (let i = 2; i < 5; i++) if (!held[i]) clearOf(i, i - 1)
    for (let i = 3; i >= 1; i--) if (!held[i] && held[i + 1]) clearOf(i, i + 1)
    for (let i = 3; i >= 1; i--) if (!held[i] && !held[i + 1] && i < 3 && held[i + 2]) clearOf(i, i + 1)
    // fingers 2–5 keep their order across the hand and never overlap: a
    // pressed finger is a wall, the free fingers between two walls (or a wall
    // and the hand's edge) share the room; squeezed fingers ride higher and
    // tuck back, as a real hand does between a held 2 and 5
    const squeeze = [0, 0, 0, 0, 0]
    for (let i = 1; i < 5;) {
      if (held[i]) { i++; continue }
      let j = i; while (j + 1 < 5 && !held[j + 1]) j++
      const lo = i > 1 ? lx[i - 1] + GAP : -Infinity, hi = j < 4 ? lx[j + 1] - GAP : Infinity
      const n = j - i + 1
      // keep the run's own order with spacing, then fit it between the walls
      for (let m = i + 1; m <= j; m++) lx[m] = Math.max(lx[m], lx[m - 1] + GAP)
      if (lx[i] < lo) { const sh = lo - lx[i]; for (let m = i; m <= j; m++) lx[m] += sh; for (let m = i + 1; m <= j; m++) lx[m] = Math.max(lx[m], lx[m - 1] + GAP) }
      if (lx[j] > hi) { const sh = lx[j] - hi; for (let m = j; m >= i; m--) lx[m] -= sh; for (let m = j - 1; m >= i; m--) lx[m] = Math.min(lx[m], lx[m + 1] - GAP) }
      // (only between two walls: against one wall the shifts above always fit;
      // the tolerance keeps rounding from triggering it)
      if (isFinite(lo) && isFinite(hi) && (lx[i] < lo - 1e-6 || lx[j] > hi + 1e-6)) {
        // not enough room: spread evenly between the walls
        const span = hi - lo + 2 * GAP
        for (let m = i; m <= j; m++) {
          lx[m] = lo - GAP + span * (m - i + 1) / (n + 1)
          squeeze[m] = Math.min(1, ((n + 1) * GAP - span) / GAP)
        }
      }
      i = j + 1
    }
    for (let i = 1; i < 5; i++) if (squeeze[i] > 0) {
      ty[i] += 1.2 * squeeze[i]
      lz[i] = Math.max(lz[i], FINGERS[i + 1].base[2] - REACH[i + 1] + 1.5 * squeeze[i])
    }
    // A free finger leaving its key, or on its way to the next one, follows
    // the motion's own path there, from the key or onto it, and only settles
    // into its place in the hand as it gets there (rest): the place in the
    // hand alone would snap it off the key it has just let go, or onto the
    // one it is about to strike, in a frame (a legato key held while the
    // hand moved on: 6 cm in one frame)
    for (let i = 0; i < 5; i++) if (!held[i] && unsettled[i] > 0) {
      const w = unsettled[i]
      lx[i] += (rawX[i] - lx[i]) * w; lz[i] += (rawZ[i] - lz[i]) * w; ty[i] += (rawY[i] - ty[i]) * w
    }
    // joint IK per finger
    for (const f of [1, 2, 3, 4, 5]) {
      const d = FINGERS[f], P = J.fingers[f], i = f - 1
      basePos(f, P[0])
      const [wx2, wz2] = rot(s * lx[i], lz[i], hand.yaw)
      tip.set(hand.x + slide.x + wx2, ty[i], hand.z + slide.z + wz2)
      diag.press[i] = tips[i].press; diag.pitch[i] = tips[i].pitch ?? null; diag.vel[i] = tips[i].vel ?? 0; diag.on[i] = tips[i].on ?? null; diag.strike[i] = tips[i].strike ?? 0; diag.dip[i] = tips[i].dip ?? 1
      // a free fingertip never sinks into the keys: it stays a little above
      // the key top under it (a black key's where there is one), even when
      // the hand is carried low (a held key out of reach slides it down)
      const floor = () => KEY_TOP + keySurface(tip.x, tip.z) + d.rad[2] * 0.9 + 0.15
      if (!held[i]) tip.y = Math.max(tip.y, floor())
      else if (offKey[i]) tip.y = floor() - 0.15
      diag.target[i].copy(tip)
      diag.err[i] = solveFinger(P[0].clone(), tip, d.len, d.k, P, f === 1 ? thumbCurl : null)
      // knuckle limit: a finger may not bend back more than ~14° at the MCP.
      // A free finger's target is lowered until it doesn't, down to the keys;
      // there it reaches forward instead. A pressed finger stays on its key.
      if (f > 1 && !held[i]) for (let it = 0; it < 5; it++) {
        const ex = P[1].x - P[0].x, ey = P[1].y - P[0].y, ez = P[1].z - P[0].z
        const fwd = ex * Math.sin(hand.yaw) - ez * Math.cos(hand.yaw)
        // (a finger raised to fall onto its next key extends further, to ~35°)
        if (Math.atan2(ey, fwd) <= 0.25 + 0.36 * Math.min(1, (tips[i].lift || 0) / 1.5)) break
        if (tip.y - 0.8 >= floor()) tip.y -= 0.8
        else { tip.x += 0.7 * Math.sin(hand.yaw); tip.z -= 0.7 * Math.cos(hand.yaw); tip.y = Math.max(tip.y, floor()) }
        diag.err[i] = solveFinger(P[0].clone(), tip, d.len, d.k, P, null)
      }
      // where the fingertip really ended up: a pressed finger that cannot
      // reach its key (or a free one) never sinks into the key it lies over
      for (let it = 0; it < 4; it++) {
        const q = P[3], p = tips[i].pitch
        if (held[i] && p != null && Math.abs(q.x - keyX(p)) < (isBlack(p) ? 0.75 : 1.2) && (isBlack(p) || keySurface(q.x, q.z) === 0)) break
        const fl = KEY_TOP + keySurface(q.x, q.z) + d.rad[2] * 0.9
        if (q.y >= fl - 0.05) break
        tip.y += fl - q.y + 0.05
        diag.err[i] = solveFinger(P[0].clone(), tip, d.len, d.k, P, f === 1 ? thumbCurl : null)
      }
    }
    wristOf(J.W)
    palmPoint(J, J.M)
    // (the knuckle line carries the forearm's roll: basePos)
    J.R.subVectors(J.fingers[5][0], J.fingers[2][0]).multiplyScalar(s).normalize()
    armIK(J.W, J.E)
  }
  return { update, bakeTrack, letGoTimes, clearTrack, wristAt, get slide() { return slide }, setEnding: f => { ending = f }, setLiftOverride: f => { liftOver = f }, setPitch: p => { pitchGoal = p }, setDepth: d => { depthGoal = d }, setLift: h => { riseGoal = h }, get crossLift() { return rise },
    /** where the elbow is (the rig's arm; null: unknown): the wrist is kept within WRIST_RANGE of straight on the forearm */
    setElbow: v => { if (!v) { elbow = null; return } elbow = (elbow || v3()).copy(v); elbowOff.subVectors(v, J.E) },
    /** how far (radians) the wrist is bent past WRIST_RANGE on a forearm from elbow E to this frame's wrist */
    wristExcess(E) {
      if (!visible) return 0
      bendAt(hand.yaw, ptot, _kb, _kf.subVectors(J.W, E).normalize())
      const R = WRIST_RANGE
      return Math.max(_kb.ulnar - R.ulnar, -R.radial - _kb.ulnar, _kb.ext - R.ext, -R.flex - _kb.ext, 0)
    },
    /** this frame again (no time passing), for the elbow last given to setElbow */
    redo() { if (lastPose) update(lastPose, 0, lastT) }, wristBend, handAxes, get pitch() { return pitch }, setStroke: p => { stroke = p }, get stroke() { return stroke }, get strokeLift() { return lift }, get strokeTilt() { return ptot - pitch }, get handRoll() { return hroll }, side, diag, hand, joints: J, shoulder: SHOULDER, get visible() { return visible } }
}


// fingering/motion.js: a press runs from 12 ms before to 18 ms after the
// note; the hands run this far ahead so the fingertip bottoms out on it
const PRESS_LEAD = 0.018

/** Both hands, driven by a fingered song. */
// the end of the piece, after the last key is let go: from, to (s), with the
// final lift-off (stroke.js, ~2.4 s) and inside a film's 2 s tail at most of it
export const ENDING = [0.1, 2.2]
// A hand's rest mid-piece: silent for REST_GAP s or more, it goes down to her lap from REST_DOWN
// after its last key is let go, is there by REST_DOWN + REST_FALL, and comes back up over
// REST_RISE s so it is over the keys REST_READY s before its next onset.
export const REST_GAP = 7, REST_DOWN = 1.8, REST_FALL = 2.2, REST_RISE = 1.6, REST_READY = 0.8

export function createHandsDriver(dims) {
  const L = createHandDriver('L', dims), R = createHandDriver('R', dims)
  let motion = buildMotion([]), own = [], endT = Infinity, letGo = 0, detached = 0, leapDetached = 0
  // (a leap written legato: keys further apart than LEAP_SPAN cm can't be
  // held and reached together; LEAP_FREE s of free time for the jump
  // beyond its own, at most LEAP_SHARE of the time since the last onset)
  const LEAP_SPAN = 20, LEAP_FREE = 0.04, LEAP_SHARE = 0.45
  // (a held key let go once the hand has moved SHIFT cm on: after MIN_HOLD s,
  // and HOLD_SHARE of its written length, at least)
  const SHIFT = 3, MIN_HOLD = 0.1, HOLD_SHARE = 0.4
  // (repeated chords and octaves: the share of the time to the next one the hand is off the keys)
  const DETACH = 0.4
  // (a finger that plays another key next: the share of the time to it the key is let go before)
  const FINGER_FREE = 0.4
  const written = new WeakMap()   // each note's release as the fingering gave it
  // 0 while she plays, rising to 1 as the hands lift off the last chord
  // (the lift-off takes ~2.4 s, stroke.js): she comes back to the middle
  const endingAt = t => THREE.MathUtils.smootherstep(t, endT + ENDING[0], endT + ENDING[1])
  L.setEnding(endingAt); R.setEnding(endingAt)
  // each hand's long silences: [last key let go, next onset], sorted (restAt below)
  const rests = { L: [], R: [] }
  function planRests() {
    for (const h of ['L', 'R']) {
      const mine = own.filter(m => m.hand === h).sort((a, b) => a.on - b.on), out = []
      let off = -Infinity
      for (const m of mine) {
        if (m.on - off >= REST_GAP) out.push([off, m.on])
        off = Math.max(off, m.release ?? m.off)
      }
      rests[h] = out.filter(([a]) => a > -Infinity)
    }
  }
  /** 0..1: how far hand side ('L' | 'R') is down in her lap at song time t, mid-piece (the end is endingAt's). */
  function restAt(side, t) {
    const list = rests[side]
    let lo = 0, hi = list.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m][0] <= t) lo = m; else hi = m - 1 }
    const r = list[lo]
    if (!r || t < r[0] || t > r[1]) return 0
    const down = THREE.MathUtils.smootherstep(t, r[0] + REST_DOWN, r[0] + REST_DOWN + REST_FALL)
    const up = 1 - THREE.MathUtils.smootherstep(t, r[1] - REST_READY - REST_RISE, r[1] - REST_READY)
    return Math.min(down, up)
  }
  // wrist strokes: { armWeight, flex, liftOff, height } (research/01_biomechanics.md §3.5)
  const strokeOpts = { armWeight: 1, flex: 1, liftOff: 1, height: 1, rotation: 1 }
  // Where each hand plays across the other (fingering.js markCrossings: a
  // right-hand note below a left-hand one, or the other way round): that
  // hand goes over. crossAt(side, t) 0..1: rising from the moment the hand's
  // last keys before such a note are up (n.prep: it gets ready for the
  // crossing as soon as it is free, as quickly as the time there is asks;
  // at most CROSS_PREP s ahead, at least CROSS_MIN), 1 while it sounds,
  // falling over CROSS_AFTER s after
  const CROSS_PREP = 0.6, CROSS_MIN = 0.06, CROSS_AFTER = 0.25
  let crossing = { L: [], R: [] }
  const crossAt = (side, t) => {
    const a = crossing[side]
    let lo = 0, hi = a.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].off + CROSS_AFTER < t) lo = m + 1; else hi = m }
    let u = 0
    for (let i = lo; i < a.length && a[i].prep <= t; i++) {
      const n = a[i]
      const v = t < n.on ? (t - n.prep) / (n.on - n.prep) : t <= n.off ? 1 : 1 - (t - n.off) / CROSS_AFTER
      if (v > u) u = v
    }
    return THREE.MathUtils.smoothstep(u, 0, 1)
  }
  // (each crossing note's n.prep, from the releases the hand plays with)
  function prepCrossings() {
    for (const h of ['L', 'R']) {
      const mine = own.filter(m => m.hand === h).sort((a, b) => a.on - b.on)
      let up0 = -Infinity, i = 0
      for (const n of crossing[h]) {
        while (i < mine.length && mine[i].on < n.on - 0.02) { up0 = Math.max(up0, mine[i].release ?? mine[i].off); i++ }
        n.prep = Math.min(n.on - CROSS_MIN, Math.max(Math.min(up0, n.on), n.on - CROSS_PREP))
      }
    }
  }
  // the planned leaps (fingering/motion.js LEAP), each hand's in time order
  let moves = { L: [], R: [] }
  const moveAt = (side, t) => {
    const a = moves[side]
    let lo = 0, hi = a.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].end <= t) lo = m + 1; else hi = m }
    return a[lo] || null
  }
  // expressive gestures over the strokes (gestures.js; rig.js plans them with the phrases)
  let gestures = null
  const plan = () => { for (const d of [L, R]) d.setStroke(own.length ? withGestures(planStrokes(own.filter(n => n.hand === d.side), { ...strokeOpts, velRange: velocityRange(own) }), gestures, d.side) : null) }
  return {
    L, R,
    strokeOpts,
    /** 'fall' (fingers fall onto the keys, each its own way) or 'press' (as #029/#030); set before setNotes */
    touch: 'fall',
    get notes() { return own },
    /** Change the stroke settings (re-plans the strokes only, a few ms). */
    setStrokeOpts(o) { Object.assign(strokeOpts, o); plan() },
    /** The expressive gestures (gestures.js planGestures), or null: re-plans the strokes only. */
    setGestures(g) { gestures = g; plan() },
    get gestures() { return gestures },
    /** The studio's curves (pianist/overrides.js): each wrist's lift from them. */
    setOverrides(ov) { L.setLiftOverride(ov ? t => ov.at('liftL', t) : null); R.setLiftOverride(ov ? t => ov.at('liftR', t) : null) },
    setNotes(notes) {
      // (not the keys a finger shares with another: fingering.js sharedUnits)
      own = notes.filter(n => n.finger >= 1 && !n.shared)
      // (only a note past the middle of the other hand: the thumbs of two
      // hands side by side meet a key or two inside each other's ground
      // without either going over, markCrossings deep)
      markCrossings(own, { deep: true })
      // (a crossing marks both hands' notes: the left above the right is the
      // right below the left)
      // Which hand goes over (fingering.js crossOver, as the fingering
      // decided it: the hand that jumps across, over the one that keeps
      // playing). And a crossing is a passage, not one stray note: two or
      // more within 2 s
      // (decided again here with the fingers known: the hand on its thumb goes under)
      crossOver(own, { thumbs: true })
      crossing = { L: [], R: [] }
      for (const h of ['L', 'R']) {
        const c = own.filter(n => n.hand === h && n.cross && n.over).sort((a, b) => a.on - b.on)
        crossing[h] = c.filter((n, i) => (c[i - 1] && n.on - c[i - 1].on < 2) || (c[i + 1] && c[i + 1].on - n.on < 2))
      }
      // fingers fall onto the keys, each in its own way (motion.js TOUCH)
      const motionOpts = { touch: this.touch, leaps: true, ...handDepths(dims) }
      // (each note's release as the fingering left it: setNotes again starts there)
      for (const m of own) { if (!written.has(m)) written.set(m, m.release); else if (written.get(m) === undefined) delete m.release; else m.release = written.get(m) }
      motion = buildMotion(own, motionOpts)
      letGo = 0
      if (!own.length) { moves = { L: [], R: [] }; plan(); L.clearTrack(); R.clearTrack(); endT = Infinity; return }
      let t0 = Infinity, t1 = -Infinity
      for (const m of own) { t0 = Math.min(t0, m.on - 2); t1 = Math.max(t1, m.off + 6) }   // (to the end of the final lift-off)
      // the held keys each hand can't keep down let go early (letGoTimes,
      // at 30 Hz), and the motion made again with them
      {
        const hp = 1 / 30, np = Math.ceil((t1 - t0) / hp) + 1, ps = []
        for (let i = 0; i < np; i++) ps.push(motion.poseAt(t0 + i * hp))
        for (const d of [L, R]) {
          const at = d.letGoTimes(t => ps[Math.round((t - t0) / hp)]?.[d.side], t0, np, hp)
          for (const m of own) {
            const tl = m.hand === d.side ? at.get(m.pitch + '@' + m.on) : undefined
            if (tl != null && tl < (m.release ?? m.off)) { m.release = tl; letGo++ }
          }
          // A finger needn't stay on its key for the note's whole length: the
          // sound is struck, and the hand moves on. Once the hand has moved
          // SHIFT cm from where it struck the key (its anchor, as the motion
          // carries it), the finger lets go there, after MIN_HOLD s at least
          // (and at least HOLD_SHARE of the note): held on, the finger
          // stretched after the key and then flew back to the hand in a few
          // frames (the sound unchanged)
          for (const m of own) {
            if (m.hand !== d.side) continue
            const end = m.release ?? m.off, from = m.on + Math.max(MIN_HOLD, HOLD_SHARE * (end - m.on))
            if (from >= end) continue
            const i0 = Math.round((m.on - t0) / hp), x0 = ps[i0]?.[d.side]?.anchor.x
            if (x0 == null) continue
            for (let i = Math.round((from - t0) / hp); i < np && t0 + i * hp < end; i++) {
              const x = ps[i]?.[d.side]?.anchor.x
              if (x != null && Math.abs(x - x0) > SHIFT) { m.release = Math.max(from, t0 + i * hp); letGo++; break }
            }
          }
        }
        if (letGo) motion = buildMotion(own, motionOpts)
      }
      // Repeated chords and rows of octaves are played from the wrist: the
      // hand comes off the keys between them and drops onto the next (the
      // stroke planner bounces it there, stroke.js 'wrist', but only in a
      // gap the hand holds nothing in). Written legato, each one touching the
      // next, they left no gap. So every key the hand holds is let go DETACH
      // of the time to the next one before it (40-150 ms), the sound unchanged.
      // A single note repeated on one key is let go the same way: the key has
      // to come up before the finger can press it again (motion.js plans the
      // press in the finger's free time).
      detached = 0
      for (const side of ['L', 'R']) {
        const mine = own.filter(m => m.hand === side).sort((a, b) => a.on - b.on), groups = []
        for (const m of mine) { const g = groups[groups.length - 1]; if (g && m.on - g.t < 0.04) g.ps.push(m.pitch); else groups.push({ t: m.on, ps: [m.pitch], i: mine.indexOf(m) }) }
        for (const g of groups) g.ps.sort((a, b) => a - b)
        const same = (a, b) => a.ps.length === b.ps.length && a.ps.every((p, k) => p === b.ps[k])
        const octave = g => g.ps.length >= 2 && g.ps.length <= 3 && g.ps[g.ps.length - 1] - g.ps[0] >= 11 && g.ps[g.ps.length - 1] - g.ps[0] <= 14
        for (let k = 0; k + 1 < groups.length; k++) {
          const g = groups[k], q = groups[k + 1], ioi = q.t - g.t
          if (ioi >= 0.6 || !(same(g, q) || (octave(g) && octave(q)))) continue
          const at = q.t - Math.min(0.15, Math.max(0.04, DETACH * ioi))
          for (let i = q.i - 1; i >= 0 && mine[i].on > q.t - 8; i--) {
            const m = mine[i]
            if (m.on < at - 0.05 && (m.release ?? m.off) > at) { m.release = at; detached++ }
          }
        }
      }
      // A finger can't hold one key and press the next with the same finger:
      // each of a finger's notes is let go FINGER_FREE of the time to its next
      // one before it (40-120 ms), whatever the spacing, so the finger has
      // time to come up, move and press (motion.js plans the press in it;
      // a soft press wants 80 ms, the pedal covers the gap)
      for (const side of ['L', 'R']) for (let f = 1; f <= 5; f++) {
        const mine = own.filter(m => m.hand === side && m.finger === f).sort((a, b) => a.on - b.on)
        for (let i = 0; i + 1 < mine.length; i++) {
          const a = mine[i], b = mine[i + 1], ioi = b.on - a.on
          if (ioi <= 0) continue
          const at = b.on - Math.min(0.12, Math.max(0.04, FINGER_FREE * ioi))
          if (a.on < at && (a.release ?? a.off) > at) { a.release = at; detached++ }
        }
      }
      if (detached) motion = buildMotion(own, motionOpts)
      // A leap written legato, the keys held right up to the note it jumps to
      // while the two are further apart than the hand can span: a pianist
      // lets go early to get there (the pedal, or a short gap, covers it).
      // The hand lets go of what it holds LEAP_FREE + the jump's own time
      // (fingering/motion.js LEAP) before the onset, at most LEAP_SHARE of
      // the time since the last one, so the leap has time to leave and land
      // (the sound unchanged).
      leapDetached = 0
      for (const side of ['L', 'R']) {
        const mine = own.filter(m => m.hand === side).sort((a, b) => a.on - b.on), groups = []
        for (const m of mine) { const g = groups[groups.length - 1]; if (g && m.on - g.t < 0.03) g.ns.push(m); else groups.push({ t: m.on, ns: [m] }) }
        for (let k = 1; k < groups.length; k++) {
          const b = groups[k], prevT = groups[k - 1].t
          const held = mine.filter(m => m.on < b.t - 0.02 && (m.release ?? m.off) > b.t - 0.01 && m.on > b.t - 8)
          if (!held.length) continue
          const xs = [...held, ...b.ns].map(m => keyX(m.pitch)), span = Math.max(...xs) - Math.min(...xs)
          const cx = ns => ns.reduce((s, m) => s + keyX(m.pitch), 0) / ns.length, dx = Math.abs(cx(b.ns) - cx(held))
          // (or a move of the hand that, in the time left after the keys,
          // would be faster than LEAP.VMAX at its fastest: a smoothstep
          // peaks at 1.5x its mean speed)
          const quick = LEAP.ARRIVE + LEAP.LIFT_OFF + 1.5 * dx / LEAP.VMAX
          const free = b.t - Math.max(...held.map(m => m.release ?? m.off))
          if (span <= LEAP_SPAN && !(dx >= LEAP.FULL && free < quick)) continue
          const need = Math.min(Math.max(quick, LEAP_FREE + LEAP.T0 + LEAP.TV * dx + LEAP.ARRIVE + LEAP.LIFT_OFF), LEAP_SHARE * (b.t - prevT))
          for (const m of held) {
            const at = Math.max(m.on + 0.5 * (b.t - m.on), b.t - need)
            if (at < (m.release ?? m.off)) { m.release = at; leapDetached++ }
          }
        }
      }
      if (leapDetached) motion = buildMotion(own, motionOpts)
      moves = motion.moves || { L: [], R: [] }
      prepCrossings()
      plan()
      // the piece's end: the last key let go (its release, else its off)
      endT = own.reduce((e, m) => Math.max(e, m.release ?? m.off), -Infinity)
      planRests()
      // bake the hands' placement over the song (60 Hz, interpolated)
      const h = 1 / 60
      const n = Math.ceil((t1 - t0) / h) + 1, poses = []
      for (let i = 0; i < n; i++) poses.push(motion.poseAt(t0 + i * h))
      L.bakeTrack(t => poses[Math.round((t - t0) / h)]?.L, t0, n, h, moves.L)
      R.bakeTrack(t => poses[Math.round((t - t0) / h)]?.R, t0, n, h, moves.R)
    },
    clear() { motion = buildMotion([]); own = []; crossing = { L: [], R: [] }; moves = { L: [], R: [] }; endT = Infinity; rests.L = []; rests.R = []; plan(); L.clearTrack(); R.clearTrack() },
    /** 0 while she plays, 1 once she has lifted off the last chord and come back to the middle */
    endingAt,
    /** 0..1: how far hand side ('L' | 'R') is down in her lap in a long silence of its own mid-piece */
    restAt,
    /** each hand's long silences, [last key let go, next onset] */
    get rests() { return rests },
    /** song time of the last key let go (Infinity with no notes) */
    get endT() { return endT },
    /** how many held keys the hands let go of early (letGoTimes) */
    get letGo() { return letGo },
    /** how many keys the hands let go of before a repeated chord or the next octave */
    get detached() { return detached },
    /** how many keys the hands let go of early to leap */
    get leapDetached() { return leapDetached },
    /** 0..1: how much hand side ('L' | 'R') is playing across the other at song time t (it goes over) */
    crossAt: (side, t) => crossAt(side, t + PRESS_LEAD),
    /** the planned leap (fingering/motion.js LEAP) under way or next at hands' time t (song time + lead): { t, depart, end, r, x0, x1 } or null */
    moveAt,
    lead: PRESS_LEAD,
    update(t, dt) { const tm = t + PRESS_LEAD, p = motion.poseAt(tm); L.update(p.L, dt, tm); R.update(p.R, dt, tm) },
  }
}
