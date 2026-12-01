// Lesson mode on the pianist pages, headless: #032 and #045 with ?lesson=1 and each camera.
// Checks: the studio has a Lesson folder with its bindings; with a song playing, notes are on
// the lane; the page's camera comes back after the frame (a lesson camera borrows it); the
// address bar keeps lesson, lcam, ldir; no page errors. Screenshots go to tmp/lesson/.
//   node pianist/test/lesson-pages.mjs
// Needs the parent folder served (BASE), playwright-core (PLAYWRIGHT) and a Chromium (CHROME), as ui/test/studio-pages.mjs.
const BASE = process.env.BASE || 'http://127.0.0.1:8000/midiviz/'
const PW = process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs'
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1194/chrome-linux/chrome`
const OUT = new URL('../../tmp/lesson/', import.meta.url).pathname
const { chromium } = await import(PW)
const b = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
let fails = 0; const check = (ok, w) => { console.log(ok ? 'ok  ' : 'FAIL', w); if (!ok) fails++ }
const PAGES = [
  ['032_pianist.html', () => window.__stageSets && window.__settings && window.__pianist],
  ['045_pathtracer.html', () => window.__pianist?.pt && window.__settings],
]
const CASES = [['first', 'fall'], ['top', 'fountain'], ['page', 'both']]
for (const [page, ready] of PAGES) for (const [cam, dir] of CASES) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); p.setDefaultTimeout(0)
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 160)) })
  await p.goto(`${BASE}${page}?q=low&hairsim=0&clothsim=0&start=0&studio=1&lesson=1&lcam=${cam}&ldir=${dir}&at=12`)
  await p.waitForFunction(ready, null, { timeout: 300000 })
  await p.waitForFunction(() => [...document.querySelectorAll('.studio .tp-fldv_t')].some(e => e.textContent === 'Lesson'), null, { timeout: 60000 })
  const tag = `${page} lcam=${cam} ldir=${dir}:`
  // play a few seconds into the song
  await p.evaluate(() => document.getElementById('playBtn')?.click())
  await p.waitForTimeout(6000)
  const r = await p.evaluate(() => {
    const S = window.__settings, st = document.querySelector('.studio')
    const folderOf = name => [...st.querySelectorAll('.tp-fldv')].find(f => f.querySelector('.tp-fldv_t')?.textContent === name)
    const folder = folderOf('Lesson'), fx = folderOf('Lesson particles')
    const shown = f => f ? [...f.querySelectorAll('.tp-lblv')].filter(e => !e.closest('.tp-v-hidden')).length : 0
    const study = document.querySelector('.lessonStudy')
    return { on: S.get('lesson'), cam: S.get('lessonCam'), dir: S.get('lessonDir'), tilt: S.get('lessonTilt'), n: shown(folder), nfx: shown(fx), menu: document.getElementById('lessonOn')?.checked, particles: window.__lesson?.view.particles ?? -1, puffs: window.__lesson?.view.puffs ?? -1, q: S.query(location.search).toString(), notes: window.__lesson?.view.count ?? -1, keys: window.__lesson?.view.on?.size ?? -1, group: window.__lesson?.view.group.visible, look: S.get('lessonCurlLook'), study: !!study && !study.hidden, guide: study?.querySelector('.lessonGuide')?.textContent || '', fingerSource: window.__pianist?.fingeringSource || '' }
  })
  check(r.on && r.cam === cam && r.dir === dir, `${tag} read from the link (tilt ${r.tilt})`)
  check(r.notes > 0 && r.group === false, `${tag} ${r.notes} notes on the lane, ${r.keys} keys lit; the lane hidden between frames`)
  check(r.n >= 19 && r.nfx >= 14, `${tag} Lesson folder with ${r.n} bindings, Lesson particles with ${r.nfx}`)
  check(r.menu === true, `${tag} the Camera menu's Lesson mode checkbox is on`)
  check(r.study && /^Chord \d+ of \d+ ·/.test(r.guide), `${tag} study controls show notes and fingers: ${r.guide}`)
  check(r.fingerSource === 'baked', `${tag} bundled song uses baked fingering (${r.fingerSource || 'unknown'})`)
  if (cam === 'first') {
    const stepped = await p.evaluate(async () => {
      const root = document.querySelector('.lessonStudy'), before = root.querySelector('.lessonGuide').textContent
      root.querySelector('[data-step="1"]').click()
      for (let i = 0; i < 100 && root.querySelector('[data-play]').textContent !== 'Resume'; i++) await new Promise(r => setTimeout(r, 100))
      return { before, after: root.querySelector('.lessonGuide').textContent, play: root.querySelector('[data-play]').textContent }
    })
    check(/^Chord \d+ of \d+ ·/.test(stepped.after) && stepped.play === 'Resume', `${tag} Next chord pauses on the chord already previewed in the guide`)
    await p.evaluate(() => document.querySelector('.lessonStudy [data-play]').click())
    await p.evaluate(() => window.__settings.set('lessonAutoPause', true))
    let autoPaused = true
    try { await p.waitForFunction(() => document.querySelector('.lessonStudy [data-play]')?.textContent === 'Resume', null, { timeout: 15000 }) }
    catch { autoPaused = false }
    check(autoPaused, `${tag} Auto-pause stops at the following chord`)
    await p.evaluate(() => { window.__settings.set('lessonAutoPause', false); document.querySelector('.lessonStudy [data-play]').click() })
  }
  check(r.particles > 50 && r.puffs > r.particles && r.look === 'flame', `${tag} ${r.particles} flame particles alive, ${r.puffs} drawn with the tongues' trails`)
  check(/lesson=1/.test(r.q) && (cam === 'first' || r.q.includes(`lcam=${cam}`)) && (dir === 'fall' || r.q.includes(`ldir=${dir}`)), `${tag} kept in the address bar: ${r.q.split('&').filter(x => /^l/.test(x)).join('&')}`)
  await p.screenshot({ path: `${OUT}${page.slice(0, 3)}_${cam}_${dir}.png` })
  if (cam === 'first') {
    await p.evaluate(() => { const S = window.__settings; S.set('lessonBg', 'clear'); S.set('lessonCurlBurst', 90); S.set('lessonCurlStrength', 70) })
    await p.waitForTimeout(1500)
    await p.screenshot({ path: `${OUT}${page.slice(0, 3)}_${cam}_clear_curl.png` })
    // Lane forward: the hit line (lane, halos, particles) moves toward her; the keys stay
    const fwd = await p.evaluate(async () => { const S = window.__settings; S.set('lessonTilt', 90); S.set('lessonLaneForward', 6); await new Promise(r => setTimeout(r, 600))
      const v = window.__lesson.view, z = v.group.children.find(c => c.isMesh && c.geometry?.parameters?.height === 0.35)?.position.z
      return { z, q: S.query(location.search).toString() } })
    check(Math.abs(fwd.z - (-16.6 + 6)) < 0.01 && /lfwd=6/.test(fwd.q), `${tag} Lane forward moves the hit line to z ${fwd.z?.toFixed(1)} and is kept in the link`)
    await p.screenshot({ path: `${OUT}${page.slice(0, 3)}_${cam}_upright_forward.png` })
    await p.evaluate(() => { const S = window.__settings; S.set('lessonLaneForward', 0); S.set('lessonTilt', 62) })
    await p.evaluate(() => window.__settings.set('lessonCurlLook', 'sparkle'))
    await p.waitForTimeout(1500)
    await p.screenshot({ path: `${OUT}${page.slice(0, 3)}_${cam}_clear_sparkle.png` })
    const sp = await p.evaluate(() => ({ puffs: window.__lesson.view.puffs, alive: window.__lesson.view.particles }))
    check(sp.puffs === sp.alive, `${tag} Sparkle draws no trail (${sp.puffs} points for ${sp.alive} particles)`)
    const off = await p.evaluate(async () => { const c = document.getElementById('lessonOn'); c.click(); await new Promise(r => setTimeout(r, 500)); return { store: window.__settings.get('lesson'), bed: window.__lesson.view.group.getObjectByName('lesson-bed').visible } })
    check(off.store === false && off.bed === false, `${tag} the menu checkbox turns it off; Transparent hides the bed`)
  }
  check(!errs.length, `${tag} no page errors${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`)
  await p.close()
}
await b.close()
console.log(fails ? `${fails} failed` : 'all passed')
process.exit(fails ? 1 : 0)
