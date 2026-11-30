// Study transport shared by #032 and every path-traced pianist page.
// It keeps the teaching controls separate from each page's audio/scheduler code.
export const LESSON_CHORD_GAP = 0.035
const EPS = 0.045

/** Group sorted MIDI notes into onset chords. Each group keeps indices into `notes`. */
export function groupLessonChords(notes = [], gap = LESSON_CHORD_GAP) {
  const out = []
  for (let i = 0; i < notes.length; i++) {
    const t = +notes[i].time
    const g = out.at(-1)
    if (!g || t - g.time > gap) out.push({ time: t, indices: [i] })
    else g.indices.push(i)
  }
  return out
}

/** The adjacent chord to seek to from time `t`; -1 when there is none. */
export function adjacentLessonChord(groups, t, direction) {
  if (!groups.length) return -1
  if (direction > 0) {
    const i = groups.findIndex(g => g.time > t + EPS)
    return i < 0 ? groups.length - 1 : i
  }
  for (let i = groups.length - 1; i >= 0; i--) if (groups[i].time < t - EPS) return i
  return 0
}

const noteName = midi => {
  const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
  return names[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1)
}

function guideText(group, notes, hands, index, count) {
  if (!group) return 'No notes loaded'
  const labels = group.indices.map(i => {
    const n = notes[i], h = hands?.[i]?.[0] || (n.midi < 60 ? 'L' : 'R'), f = hands?.[i]?.[1]
    return `${noteName(n.midi)} ${h}${f || '–'}`
  })
  return `Chord ${index + 1} of ${count} · ${labels.join('  ·  ')}`
}

function installStyle() {
  if (document.getElementById('lessonStudyStyle')) return
  const style = document.createElement('style')
  style.id = 'lessonStudyStyle'
  style.textContent = `
    .lessonStudy{position:fixed;left:50%;bottom:82px;transform:translateX(-50%);z-index:32;display:flex;align-items:center;gap:8px;max-width:min(900px,calc(100vw - 24px));padding:8px 10px;border:1px solid rgba(255,255,255,.18);border-radius:13px;background:rgba(18,18,20,.9);box-shadow:0 8px 28px rgba(0,0,0,.35);backdrop-filter:blur(9px);color:#f5f5f5;font:500 12px/1.25 system-ui,sans-serif}
    .lessonStudy[hidden]{display:none}.lessonStudy button{min-width:38px;height:34px;padding:0 10px;border:1px solid #555;border-radius:8px;background:#29292d;color:#fff;font:600 13px system-ui,sans-serif;cursor:pointer}.lessonStudy button:hover{background:#38383e}.lessonStudy .lessonGuide{min-width:250px;max-width:520px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lessonStudy label{display:flex;align-items:center;gap:5px;white-space:nowrap}.lessonStudy input{accent-color:#ffc93c}
    body.touch .lessonStudy{bottom:max(86px,calc(70px + env(safe-area-inset-bottom)));flex-wrap:wrap;justify-content:center}.lessonStudy button:focus-visible,.lessonStudy input:focus-visible{outline:2px solid #ffc93c;outline-offset:2px}
  `
  document.head.append(style)
}

/**
 * `transport`: { time(), playing(), toggle(), pauseAt(time) }.
 * `lesson` is createLessonView(), whose public notes/hands are updated by setNotes().
 */
export function createLessonStudy(settings, lesson, transport, { active = () => true } = {}) {
  if (typeof document === 'undefined' || !transport) return null
  installStyle()
  const root = document.createElement('div')
  root.className = 'lessonStudy ui'; root.hidden = true
  root.innerHTML = `<button type="button" data-step="-1" title="Previous chord" aria-label="Previous chord">◀</button><button type="button" data-play title="Pause or resume the lesson">Pause</button><button type="button" data-step="1" title="Next chord" aria-label="Next chord">▶</button><span class="lessonGuide" aria-live="polite"></span><label title="Pause at every chord so its notes and fingering can be studied"><input type="checkbox" data-auto> Pause at each chord</label>`
  document.body.append(root)
  const guide = root.querySelector('.lessonGuide'), play = root.querySelector('[data-play]'), auto = root.querySelector('[data-auto]')
  let noteRef = null, handRef = null, groups = [], target = -1, wasPlaying = false, lastShown = -1

  const rebuild = () => {
    if (noteRef === lesson.notes && handRef === lesson.hands) return
    if (noteRef !== lesson.notes) { noteRef = lesson.notes; groups = groupLessonChords(noteRef || []); target = -1 }
    handRef = lesson.hands
    lastShown = -1
  }
  const setAuto = value => {
    settings.set('lessonAutoPause', !!value)
    target = -1
  }
  auto.checked = !!settings.get('lessonAutoPause')
  auto.onchange = () => setAuto(auto.checked)
  settings.subscribe('lessonAutoPause', v => { auto.checked = !!v; target = -1 })

  const pauseAt = i => {
    if (i < 0 || i >= groups.length) return
    transport.pauseAt(groups[i].time)
    target = i + 1
  }
  for (const button of root.querySelectorAll('[data-step]')) button.onclick = () => {
    rebuild()
    const i = adjacentLessonChord(groups, transport.time(), +button.dataset.step)
    pauseAt(i)
  }
  play.onclick = () => transport.toggle()

  const api = {
    root,
    update(t) {
      const on = !!active()
      root.hidden = !on
      if (!on) { target = -1; wasPlaying = false; return }
      rebuild()
      const now = Number.isFinite(transport.time?.()) ? transport.time() : t
      const playing = !!transport.playing()
      play.textContent = playing ? 'Pause' : 'Resume'
      if (auto.checked && playing) {
        if (!wasPlaying || target < 0) target = groups.findIndex(g => g.time > now + EPS)
        if (target >= 0 && target < groups.length && now >= groups[target].time - 0.002) {
          pauseAt(target)
          wasPlaying = false
        } else wasPlaying = true
      } else wasPlaying = playing
      let shown = groups.findIndex(g => g.time >= now - EPS)
      if (shown < 0 && groups.length) shown = groups.length - 1
      if (shown !== lastShown) {
        guide.textContent = guideText(groups[shown], lesson.notes || [], lesson.hands, shown, groups.length)
        lastShown = shown
      }
    },
    destroy() { root.remove() },
  }
  return api
}
