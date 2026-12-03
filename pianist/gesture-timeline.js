// A strip that shows the gestures pianist/gestures.js planned for a piece:
// the whole piece above (each gesture a tick in its row), the 12 s around the
// playhead below, each gesture a bar and her hands' and head's curves from
// the plan drawn over them. A click on either seeks there. #058 and #032.
import { TIMELINE_KINDS, BEHAVIOURS } from './behaviours.js'

// a row for each event behaviour (behaviours.js), in its colour
const GESTURE_KINDS = TIMELINE_KINDS
const GESTURE_LABELS = Object.fromEntries(GESTURE_KINDS.map(k => [k, BEHAVIOURS[k].label]))
export const GESTURE_COLORS = Object.fromEntries(GESTURE_KINDS.map(k => [k, BEHAVIOURS[k].color]))

/**
 * opts: { parent (element; document.body), plan () → the gestures plan or null,
 * time () → song time, duration () → s, seek (t), window (s, 12), className,
 * auto (draw on every animation frame while shown), gaze () → [Gaze mode, Glances]: the glances she takes }
 * Returns { el, draw(), show(on), get visible }.
 */
export function createGestureTimeline({ parent = document.body, plan, time, duration, seek, window: W = 12, className = '', auto = false, gaze = () => ['music', 1] } = {}) {
  const el = document.createElement('div')
  el.className = 'gesture-timeline ' + className
  el.innerHTML = `<style>
    .gesture-timeline { background: rgba(12,10,8,.82); border: 1px solid rgba(255,255,255,.12); border-radius: 8px; padding: 6px 8px 4px; color: #ddd; font: 11px/1.2 system-ui, sans-serif; user-select: none; box-sizing: border-box }
    .gesture-timeline canvas { display: block; width: 100%; cursor: pointer }
    .gesture-timeline .gtl-head { display: flex; gap: 10px; align-items: baseline; margin-bottom: 3px; flex-wrap: wrap }
    .gesture-timeline .gtl-now { margin-left: auto; color: #fff }
    .gesture-timeline .gtl-key { display: inline-flex; gap: 4px; align-items: center; opacity: .85 }
    .gesture-timeline .gtl-key i { width: 8px; height: 8px; border-radius: 2px; display: inline-block }
  </style>
  <div class="gtl-head"><b>Behaviours</b><span class="gtl-count"></span><span class="gtl-keys"></span><span class="gtl-now"></span></div>
  <canvas class="gtl-all" data-h="48"></canvas><canvas class="gtl-near" data-h="168"></canvas>`
  parent.appendChild(el)
  const all = el.querySelector('.gtl-all'), near = el.querySelector('.gtl-near')
  el.querySelector('.gtl-keys').innerHTML = GESTURE_KINDS.map(k => `<span class="gtl-key"><i style="background:${GESTURE_COLORS[k]}"></i>${GESTURE_LABELS[k]}</span>`).join(' ')
  const LABEL = 62
  let drag = null
  const atX = (c, x, t0, t1) => t0 + (x - LABEL) / (c.clientWidth - LABEL) * (t1 - t0)
  function onDown(c, e) {
    const r = c.getBoundingClientRect(), x = e.clientX - r.left
    if (x < LABEL) return
    const t = c === all ? atX(c, x, 0, duration()) : atX(c, x, time() - W / 2, time() + W / 2)
    seek(Math.max(0, Math.min(duration(), t)))
    drag = c; c.setPointerCapture(e.pointerId)
  }
  for (const c of [all, near]) {
    c.addEventListener('pointerdown', e => onDown(c, e))
    c.addEventListener('pointermove', e => { if (drag === c && c === all) onDown(c, e) })
    c.addEventListener('pointerup', () => { drag = null })
  }
  let visible = true, lastPlan = null, lastSrc = null, lastKey = null, shown = null
  // (the CSS height is the element's data-h, fixed: the drawing buffer is that times the pixel ratio)
  function fit(c) {
    const H = +c.dataset.h, dpr = Math.min(3, devicePixelRatio || 1)
    c.style.height = H + 'px'
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.round(H * dpr)
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, c.clientWidth, H)
    return g
  }
  const rows = GESTURE_KINDS.length
  function draw() {
    if (!visible) return
    const p0 = plan(), D = Math.max(1, duration()), T = time()
    // (the glance windows she takes, as the gaze stands)
    const [gm, gr] = gaze(), key = p0 && `${gm},${gr}`
    if (p0 !== lastSrc || key !== lastKey) { lastSrc = p0; lastKey = key; shown = p0 && { ...p0, events: p0.events.filter(e => e.kind !== 'glance' || p0.glanceTaken?.(e, gm, gr)) } }
    const p = shown
    if (p !== lastPlan) {
      lastPlan = p
      const n = {}; for (const e of p?.events || []) n[e.kind] = (n[e.kind] || 0) + 1
      el.querySelector('.gtl-count').textContent = p ? `${p.events.length} in ${Math.round(D)} s` + (p.events.length ? ' · ' + Object.entries(n).map(([k, v]) => `${v} ${GESTURE_LABELS[k].toLowerCase()}`).join(', ') : '') : 'none planned'
    }
    // the whole piece
    {
      const g = fit(all), w = all.clientWidth - LABEL, h = 48, rh = h / rows
      g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(LABEL, 0, w, h)
      g.fillStyle = '#999'; g.font = '9px system-ui'; g.fillText('whole piece', 2, 12)
      for (const e of p?.events || []) {
        const r = GESTURE_KINDS.indexOf(e.kind), x = LABEL + e.t / D * w
        g.fillStyle = GESTURE_COLORS[e.kind]; g.fillRect(x, r * rh, Math.max(1.5, (e.end - e.t) / D * w), rh - 0.5)
      }
      g.fillStyle = '#fff'; g.fillRect(LABEL + T / D * w - 1, 0, 2, h)
      // the window shown below
      g.strokeStyle = 'rgba(255,255,255,.5)'; g.strokeRect(LABEL + (T - W / 2) / D * w, 0.5, W / D * w, h - 1)
    }
    // the playhead's neighbourhood: bars, then the curves
    {
      const g = fit(near), w = near.clientWidth - LABEL, H = 168, top = 0, bh = 112, rh = bh / rows
      const t0 = T - W / 2, x = t => LABEL + (t - t0) / W * w
      g.font = '9px system-ui'
      for (let r = 0; r < rows; r++) {
        g.fillStyle = r % 2 ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.06)'; g.fillRect(LABEL, top + r * rh, w, rh)
        g.fillStyle = GESTURE_COLORS[GESTURE_KINDS[r]]; g.fillText(GESTURE_LABELS[GESTURE_KINDS[r]], 2, top + r * rh + rh - 2)
      }
      // seconds
      g.fillStyle = 'rgba(255,255,255,.25)'
      for (let s = Math.ceil(t0); s <= t0 + W; s++) g.fillRect(x(s), 0, 1, H)
      const now = []
      // (bars that start before the window stop at its edge, clear of the labels)
      g.save(); g.beginPath(); g.rect(LABEL, 0, w, H); g.clip()
      for (const e of p?.events || []) {
        if (e.end < t0 || e.t > t0 + W) continue
        const r = GESTURE_KINDS.indexOf(e.kind), y = top + r * rh + 1
        g.fillStyle = GESTURE_COLORS[e.kind]; g.globalAlpha = 0.85
        if (e.side) { g.fillRect(x(e.t), y + (e.side === 'L' ? rh / 2 : 0), Math.max(2, x(e.end) - x(e.t)), rh / 2 - 1.5) }
        else g.fillRect(x(e.t), y, Math.max(2, x(e.end) - x(e.t)), rh - 2)
        g.globalAlpha = 1
        if (e.side) { g.fillStyle = '#000'; if (x(e.end) - x(e.t) > 12) g.fillText(e.side, x(e.t) + 2, y + (e.side === 'L' ? rh - 2 : rh / 2 - 2)) }
        if (T >= e.t && T <= e.end) now.push(GESTURE_LABELS[e.kind].toLowerCase() + (e.side ? ' ' + e.side : ''))
      }
      g.restore()
      el.querySelector('.gtl-now').textContent = `${fmt(T)} ${now.length ? '· ' + now.join(', ') : ''}`
      // curves: the hands' lift (cm), the head's pitch and turn (degrees), from the plan
      const cy = bh + 4, ch = H - cy - 2
      g.fillStyle = 'rgba(255,255,255,.04)'; g.fillRect(LABEL, cy, w, ch)
      g.fillStyle = '#999'; g.fillText('lift L R', 2, cy + 10); g.fillText('head ↑ ↔', 2, cy + 22)
      if (p) {
        const curve = (f, col, scale) => {
          g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath()
          for (let i = 0; i <= w; i += 2) { const t = t0 + i / w * W, v = f(t); const y = cy + ch / 2 - Math.max(-1, Math.min(1, v / scale)) * (ch / 2 - 1); i ? g.lineTo(LABEL + i, y) : g.moveTo(LABEL + i, y) }
          g.stroke()
        }
        curve(t => p.hand('L', t)[0], '#e8b86a', 20)
        curve(t => p.hand('R', t)[0], '#ffd9a0', 20)
        curve(t => p.head(t).pitch * 57.3, '#8fd0ff', 20)
        curve(t => p.head(t).yaw * 57.3, '#ff8fc0', 20)
      }
      g.fillStyle = '#fff'; g.fillRect(x(T) - 1, 0, 2, H)
    }
  }
  const fmt = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
  if (auto) { const loop = () => { if (visible) try { draw() } catch { /* the page not ready yet */ } requestAnimationFrame(loop) }; requestAnimationFrame(loop) }
  return {
    el, draw,
    show(on) { visible = on; el.style.display = on ? '' : 'none'; if (on && !auto) draw() },
    get visible() { return visible },
  }
}
