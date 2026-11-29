// The Candle flames controls on #032 and #045: shown with the candlelit chamber only, read from
// the address bar (?flames=, ?flamesize=, ?flameglow=), and changing the flames live.
//   node candles/test/menu.mjs        (the folder served at BASE, as stages/test/sets.mjs)
const BASE = process.env.BASE || 'http://127.0.0.1:8000/midiviz/'
const PUP = process.env.PUPPETEER || `${process.env.HOME}/test/afterglow/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js`
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1194/chrome-linux/chrome`
const OUT = process.env.OUT || '/tmp/candle-flames'
const { default: puppeteer } = await import(PUP)
const fs = await import('node:fs'); fs.mkdirSync(OUT, { recursive: true })
process.env.LIBGL_ALWAYS_SOFTWARE ??= '1'
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 0,
  args: ['--use-gl=angle', '--use-angle=gl-egl', '--ozone-platform=headless', '--ignore-gpu-blocklist', '--no-sandbox'] })
let fails = 0
const check = (ok, what) => { console.log((ok ? '  ok   ' : '  FAIL ') + what); if (!ok) fails++ }
for (const [name, url, key] of [['032', '032_pianist.html', 'stage'], ['045', '045_pathtracer.html', 'scene']]) {
  console.log(name)
  const page = await browser.newPage(); await page.setViewport({ width: 960, height: 540 })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text().slice(0, 300)) })
  await page.goto(`${BASE}${url}?q=low&hairsim=0&clothsim=0&start=0&sw=0&${key}=candle&flames=flipbook&flamesize=2&flameglow=2.5`)
  await page.waitForFunction(() => window.__stageSets && window.__pianist?.hair && document.getElementById('flameLook'), { timeout: 300000, polling: 500 })
  await new Promise(r => setTimeout(r, 1500))
  const read = () => page.evaluate(() => {
    const box = document.querySelector('.candleCtl'), $ = id => document.getElementById(id)
    return { shown: box?.style.display !== 'none', look: $('flameLook').value, size: +$('flameSize').value, glow: +$('flameGlow').value, sizeV: $('flameSizeV').textContent, url: location.search }
  })
  let s = await read()
  check(s.shown && s.look === 'flipbook' && s.size === 2 && s.glow === 2.5 && s.sizeV === '2.00x', `from the address bar: ${JSON.stringify(s)}`)
  await page.screenshot({ path: `${OUT}/menu-${name}-big.png` })
  await page.evaluate(() => { const $ = id => document.getElementById(id); $('flameLook').value = 'shader'; $('flameLook').dispatchEvent(new Event('change')); $('flameSize').value = '1'; $('flameSize').dispatchEvent(new Event('input')) })
  await new Promise(r => setTimeout(r, 800))
  s = await read()
  check(/flames=shader|^(?!.*flames=)/.test(s.url) && /flamesize=1\b/.test(s.url) && s.sizeV === '1.00x', `changed: look ${s.look}, size ${s.sizeV}, address bar ${s.url.match(/flame[a-z]*=[^&]*/g)}`)
  await page.screenshot({ path: `${OUT}/menu-${name}-1x.png` })
  await page.evaluate(() => { const s = document.getElementById('stageSet'); s.value = 'stage'; s.dispatchEvent(new Event('change')) })
  await new Promise(r => setTimeout(r, 1500))
  s = await read()
  check(!s.shown, 'hidden on the black stage')
  check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  await page.close()
}
await browser.close()
console.log(fails ? `${fails} failed` : 'all pass')
process.exit(fails ? 1 : 0)
