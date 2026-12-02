// node sampler/test/pages.mjs
// The older upright's sound on #032 and #045, headless: with ?piano=upright the Sound menu starts on the
// Upright Piano KW's samples, the bank loads, a song plays notes through it, the address bar doesn't
// carry the sound; the concert grand keeps its own. Needs the folder served (BASE), playwright-core
// (PLAYWRIGHT) and a Chromium (CHROME), as pedal/test/pages.mjs.
const BASE = process.env.BASE || 'http://127.0.0.1:8000/midiviz/'
const PW = process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs'
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1194/chrome-linux/chrome`
const { chromium } = await import(PW)
const b = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
let fails = 0
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails++ }
for (const page of ['032_pianist.html', '045_pathtracer.html']) {
  for (const piano of ['upright', 'grand']) {
    const p = await b.newPage({ viewport: { width: 800, height: 450 } }); p.setDefaultTimeout(0)
    const errs = []; p.on('pageerror', e => errs.push(e.message))
    await p.goto(`${BASE}${page}?q=low&hairsim=0&clothsim=0&sw=0&piano=${piano}&song=midis/comptine.mid`)
    await p.waitForFunction(() => window.__pianist?.rig && document.getElementById('songTitle')?.textContent.trim(), null, { timeout: 300000 })
    const sf = await p.evaluate(() => document.getElementById('sf').value)
    if (piano === 'grand') { check(!sf.startsWith('sampler:'), `${page} grand: sound ${sf}`); await p.close(); continue }
    check(sf === 'sampler:pianist/piano', `${page} upright: sound ${sf}`)
    await p.evaluate(() => document.getElementById('playBtn').click())
    await p.waitForFunction(() => window.__pianist.engine?._backend?.constructor?.name === 'SamplerBackend' && window.__pianist.engine._backend.ready, null, { timeout: 120000 }).catch(() => {})
    let voices = 0
    for (let k = 0; k < 20 && !voices; k++) { await p.waitForTimeout(500); voices = (await p.evaluate(() => window.__pianist.engine?._backend?.stats?.()))?.voices || 0 }
    check(voices > 0, `${page} upright: the bank plays (${voices} voices sounding)`)
    check(!/[?&]sf=/.test(await p.evaluate(() => location.search)), `${page} upright: the link leaves the sound out (it is the upright's own)`)
    check(!errs.length, `${page} no page errors ${errs.join(' | ')}`)
    await p.close()
  }
}
await b.close()
console.log(fails ? `${fails} failed` : 'all passed')
process.exit(fails ? 1 : 0)
