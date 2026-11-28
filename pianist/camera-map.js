// The Camera menu's map: every view drawn as a camera around a sketch of the
// piano and the pianist, in 3D, so a view is chosen by where it stands and
// where it looks rather than by its name in a long list.
//
// Drawn on a 2D canvas with its own small perspective projection (no second
// WebGL context). Drag turns the map, the wheel zooms, a double-click resets.
// Hover a camera: its name, and (through onHover) the main picture shows it
// until the pointer moves on. Click: that view.
//
// The cameras stand from 52 cm to 30 m from what they film, so their distance
// is drawn true out to 1.5 m and compressed past it (logarithmically); the
// rings on the floor (1, 2, 5, 10, 20 m from her) are drawn the same way, so
// they still read as distances. Direction and height are kept.
//
// Coordinates are the page's: centimetres, y up, the keys along x (treble at
// +x), she at z > 0 facing -z, the piano's tail toward -z.

const TRUE_R = 150, LOG_K = 100
const squash = d => d <= TRUE_R ? d : TRUE_R + LOG_K * Math.log(d / TRUE_R)
export const KIND_COLORS = { hands: '#f0b35a', pianist: '#ef7f9a', piano: '#6cb8f0' }
// a view's band on the map: 'x' for an extreme close-up (a spot's xcu), else its size
const band = c => c.xcu ? 'x' : c.size
const BAND_NAMES = { x: 'Extreme close', 0: 'Close', 1: 'Medium', 2: 'Far' }
const KIND_NAMES = { hands: 'Hands', pianist: 'Her', piano: 'Piano' }

// the sketch: a grand's rim (plan), the keyboard, the bench and a stick figure
const RIM = [[-78, -17], [78, -17], [78, -70], [62, -112], [30, -160], [8, -205], [-8, -245], [-30, -275], [-58, -280], [-78, -262]]
const FIGURE = [
  [[0, 108, 31], [0, 54, 42]],                 // spine
  [[-18, 106, 29], [18, 106, 29]],             // shoulders
  [[-18, 106, 29], [-22, 86, 16], [-14, 78, 2]],   // left arm to the keys
  [[18, 106, 29], [22, 86, 16], [14, 78, 2]],
  [[-11, 54, 42], [-12, 52, 2], [-12, 2, 0]],  // legs, the feet at the pedals
  [[11, 54, 42], [12, 52, 2], [12, 2, 0]],
]
const HEAD = [0, 122, 29]

/**
 * @param {object} o
 * @param {HTMLElement} o.mount      where the map goes
 * @param {() => object} o.views     the page's VIEWS (read on every draw: a Short reframes them)
 * @param {{k:string,label:string,size:number,kind:string,xcu?:boolean}[]} o.entries  the views on the map
 * @param {() => string} o.current   the view chosen now ('auto', 'orbit' or a key)
 * @param {() => ({shot?:string, pos?:{x,y,z}, target?:{x,y,z}})} [o.live] the camera as it is now
 * @param {(k:string) => boolean} [o.disabled]  views not to offer (portrait)
 * @param {(k:string) => void} o.onPick
 * @param {(k:string|null) => void} [o.onHover]
 */
export function createCameraMap(o) {
  const wrap = document.createElement('div')
  wrap.className = 'camMap'
  wrap.innerHTML = `<div class="camMapChips"></div><canvas></canvas><div class="camMapTip"></div>`
  o.mount.append(wrap)
  const cv = wrap.querySelector('canvas'), g = cv.getContext('2d'), tip = wrap.querySelector('.camMapTip')
  const chips = wrap.querySelector('.camMapChips')

  // filters: shot size and subject; a view outside them is drawn faint and can't be picked
  const show = { size: new Set(['x', 0, 1, 2]), kind: new Set(['hands', 'pianist', 'piano']) }
  const chip = (group, val, text, color) => {
    const b = document.createElement('button')
    b.className = 'camChip on'; b.type = 'button'; b.textContent = text
    if (color) b.style.setProperty('--c', color)
    b.onclick = ev => {
      ev.stopPropagation()
      const s = show[group]
      // a click on the only one on turns them all on again
      if (s.has(val) && s.size === 1) { for (const c of chips.querySelectorAll(`[data-g="${group}"]`)) { s.add(c._v); c.classList.add('on') } }
      else { s.has(val) ? s.delete(val) : s.add(val); b.classList.toggle('on', s.has(val)) }
      draw()
    }
    b.dataset.g = group; b._v = val
    chips.append(b)
  }
  for (const s of ['x', 0, 1, 2]) chip('size', s, BAND_NAMES[s])
  chips.append(Object.assign(document.createElement('span'), { className: 'camChipGap' }))
  for (const k of ['hands', 'pianist', 'piano']) chip('kind', k, KIND_NAMES[k], KIND_COLORS[k])

  // the map's own camera: turned about a point over the piano's front
  const HOME = { yaw: 142, pitch: 34, dist: 760 }
  const eye = { ...HOME }, centre = [0, 80, -30]
  let W = 0, H = 0, dpr = 1, basis = null, hover = null, pts = []

  const D2R = Math.PI / 180
  function setBasis() {
    const y = eye.yaw * D2R, p = eye.pitch * D2R
    const f = [-Math.sin(y) * Math.cos(p), -Math.sin(p), -Math.cos(y) * Math.cos(p)]   // looking toward the centre
    const pos = [centre[0] - f[0] * eye.dist, centre[1] - f[1] * eye.dist, centre[2] - f[2] * eye.dist]
    const r = norm(cross(f, [0, 1, 0])), u = cross(r, f)
    basis = { pos, f, r, u, focal: H * 1.7 }
  }
  const proj = v => {
    const d = [v[0] - basis.pos[0], v[1] - basis.pos[1], v[2] - basis.pos[2]]
    const z = dot(d, basis.f)
    if (z < 5) return null
    return [W / 2 + dot(d, basis.r) * basis.focal / z, H / 2 - dot(d, basis.u) * basis.focal / z, z]
  }
  // a camera's place on the map: toward its target, at the squashed distance
  const placed = (pos, tgt) => {
    const d = [pos[0] - tgt[0], pos[1] - tgt[1], pos[2] - tgt[2]], n = Math.hypot(...d) || 1, s = squash(n) / n
    return [tgt[0] + d[0] * s, tgt[1] + d[1] * s, tgt[2] + d[2] * s]
  }

  function line(pts3, color, w = 1, dash) {
    g.beginPath()
    let on = false
    for (const v of pts3) { const p = proj(v); if (!p) { on = false; continue } on ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); on = true }
    g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash || []); g.stroke(); g.setLineDash([])
  }

  function drawScene() {
    // rings on the floor about her, at squashed radii, with their distances
    g.font = '10px ui-monospace, Menlo, monospace'; g.fillStyle = 'rgba(255,255,255,0.32)'
    for (const m of [1, 2, 5, 10, 20]) {
      const r = squash(m * 100), ring = []
      for (let a = 0; a <= 360; a += 6) ring.push([Math.sin(a * D2R) * r, 0, 30 + Math.cos(a * D2R) * r])
      line(ring, 'rgba(255,255,255,0.09)')
      const lp = proj([r * Math.SQRT1_2, 0, 30 + r * Math.SQRT1_2])
      if (lp) g.fillText(`${m} m`, lp[0] + 3, lp[1] - 2)
    }
    // where the hall is: an arrow on the floor toward the audience (+x, the open lid)
    line([[squash(450), 0, -60], [squash(700), 0, -60]], 'rgba(255,255,255,0.18)', 1.5)
    const hp = proj([squash(760), 0, -60]); if (hp) g.fillText('hall', hp[0] - 10, hp[1] + 3)
    // the piano: the rim's top and bottom, its legs, the lid line, the keys
    const rimAt = y => [...RIM, RIM[0]].map(([x, z]) => [x, y, z])
    line(rimAt(0), 'rgba(255,255,255,0.10)')
    for (const i of [0, 1, 6]) line([[RIM[i][0] * 0.88, 0, RIM[i][1] - 12], [RIM[i][0] * 0.88, 61, RIM[i][1] - 12]], 'rgba(255,255,255,0.25)')
    line(rimAt(61), 'rgba(255,255,255,0.35)'); line(rimAt(97), 'rgba(255,255,255,0.6)', 1.3)
    line([[-78, 97, -40], [-70, 175, -150], [-78, 97, -262]], 'rgba(255,255,255,0.22)')   // the open lid's prop line
    line([[-62, 73, 0], [62, 73, 0], [62, 73, -17], [-62, 73, -17], [-62, 73, 0]], 'rgba(255,255,255,0.75)', 1.3)
    // the bench and her
    line([[-30, 50, 34], [30, 50, 34], [30, 50, 66], [-30, 50, 66], [-30, 50, 34]], 'rgba(255,255,255,0.3)')
    for (const f of FIGURE) line(f, 'rgba(255,255,255,0.7)', 1.6)
    const hp2 = proj(HEAD)
    if (hp2) { g.beginPath(); g.arc(hp2[0], hp2[1], Math.max(2.5, 11 * basis.focal / hp2[2]), 0, 7); g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.6; g.stroke() }
  }

  // a camera: a body with a lens cone toward its target, and (when chosen or
  // under the pointer) its line of sight and its picture's frustum
  function drawCam(c) {
    const vs = o.views()[c.k]; if (!vs) return null
    const P = placed(vs.pos, vs.target), p = proj(P)
    if (!p) return null
    const f = norm([vs.target[0] - P[0], vs.target[1] - P[1], vs.target[2] - P[2]])
    const r = norm(cross(f, [0, 1, 0])), u = cross(r, f)
    const on = show.size.has(band(c)) && show.kind.has(c.kind) && !o.disabled?.(c.k)
    const sel = c.k === o.current(), live = c.k === o.live?.()?.shot, hot = c.k === hover
    const col = KIND_COLORS[c.kind] || '#ccc'
    g.globalAlpha = on ? (hot || sel || live ? 1 : 0.85) : 0.14
    if (on && (hot || sel || live)) {
      // the frustum, 40 map-cm long, and the line of sight to the target
      const L = 40, ty = Math.tan(vs.fov * D2R / 2) * L, tx = ty * 16 / 9
      const cn = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => P.map((v, i) => v + f[i] * L + r[i] * tx * a + u[i] * ty * b))
      for (const q of cn) line([P, q], col, 1)
      line([...cn, cn[0]], col, 1.2)
      line([P, vs.target], col, 1, [3, 4])
      const tp = proj(vs.target)
      if (tp) { g.beginPath(); g.arc(tp[0], tp[1], 3, 0, 7); g.fillStyle = col; g.fill() }
    } else if (on) {
      // a short lens stub shows where it points
      const q = proj(P.map((v, i) => v + f[i] * 22))
      if (q) { g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.strokeStyle = col; g.lineWidth = 2; g.stroke() }
    }
    const rad = (hot ? 6.5 : 5) - c.size * 0.6 - (c.xcu ? 1.2 : 0)
    g.beginPath(); g.arc(p[0], p[1], rad, 0, 7); g.fillStyle = col; g.fill()
    if (sel || live) { g.beginPath(); g.arc(p[0], p[1], rad + 3.5, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = sel ? 2 : 1; g.setLineDash(sel ? [] : [2, 2]); g.stroke(); g.setLineDash([]) }
    g.globalAlpha = 1
    return on ? { k: c.k, x: p[0], y: p[1], z: p[2] } : null
  }

  // the camera as it is now (the director's, an orbit, a drag): a white ring
  function drawLive() {
    const l = o.live?.(); if (!l?.pos || !l.target) return
    const P = placed([l.pos.x, l.pos.y, l.pos.z], [l.target.x, l.target.y, l.target.z]), p = proj(P)
    if (!p) return
    line([P, [l.target.x, l.target.y, l.target.z]], 'rgba(255,255,255,0.35)', 1, [1, 3])
    g.beginPath(); g.arc(p[0], p[1], 3, 0, 7); g.fillStyle = '#fff'; g.fill()
  }

  function draw() {
    const w = cv.clientWidth, h = cv.clientHeight
    if (!w || !h) return
    dpr = Math.min(2, devicePixelRatio || 1)
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
    W = w; H = h
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, W, H)
    setBasis()
    drawScene()
    // far cameras first, so the near ones are drawn (and picked) over them
    const vs = o.views()
    const order = o.entries.filter(c => vs[c.k]).map(c => ({ c, z: proj(placed(vs[c.k].pos, vs[c.k].target))?.[2] ?? 0 })).sort((a, b) => b.z - a.z)
    pts = []
    for (const { c } of order) { const p = drawCam(c); if (p) pts.push(p) }
    drawLive()
  }

  function pick(x, y) {
    // the nearest within 12 px; of two about as near, the one nearer the eye
    let best = null, bd = 144
    for (const p of pts) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < bd - 9 || (best && d < bd + 9 && p.z < best.z)) { bd = Math.min(bd, d); best = p }
    }
    return best?.k ?? null
  }
  function setHover(k, x, y) {
    if (k !== hover) { hover = k; o.onHover?.(k); draw() }
    if (!k) { tip.style.display = 'none'; return }
    const e = o.entries.find(c => c.k === k)
    tip.innerHTML = `<b>${e.label}</b><span>${BAND_NAMES[band(e)]} · ${KIND_NAMES[e.kind]}</span>`
    tip.style.display = 'block'
    const tw = tip.offsetWidth
    tip.style.left = Math.max(4, Math.min(W - tw - 4, x - tw / 2)) + 'px'
    tip.style.top = (y > 60 ? y - 46 : y + 14) + 'px'
  }

  // pointer: drag turns, a click without a drag picks
  let drag = null
  cv.addEventListener('pointerdown', ev => { drag = { x: ev.clientX, y: ev.clientY, yaw: eye.yaw, pitch: eye.pitch, moved: false }; cv.setPointerCapture(ev.pointerId) })
  cv.addEventListener('pointermove', ev => {
    const b = cv.getBoundingClientRect(), x = ev.clientX - b.left, y = ev.clientY - b.top
    if (drag) {
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true
      if (drag.moved) {
        eye.yaw = drag.yaw - dx * 0.45; eye.pitch = Math.max(-5, Math.min(88, drag.pitch + dy * 0.35))
        setHover(null); draw(); return
      }
    }
    setHover(pick(x, y), x, y)
  })
  cv.addEventListener('pointerup', ev => {
    const d = drag; drag = null
    if (d?.moved) return
    const b = cv.getBoundingClientRect(), k = pick(ev.clientX - b.left, ev.clientY - b.top)
    if (k) { hover = null; tip.style.display = 'none'; o.onPick(k) }
  })
  cv.addEventListener('pointerleave', () => { if (!drag) setHover(null) })
  cv.addEventListener('wheel', ev => { ev.preventDefault(); eye.dist = Math.max(350, Math.min(3000, eye.dist * Math.exp(ev.deltaY * 0.001))); draw() }, { passive: false })
  cv.addEventListener('dblclick', () => { Object.assign(eye, HOME); draw() })

  return { el: wrap, draw, cancelHover: () => setHover(null) }
}

function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
function norm(a) { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n] }
