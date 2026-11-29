// Stills of each flame look on candles/test/flames.html, and a check that they
// move: each look, each view, at two times; the page must log no errors.
//   node candles/test/shoot.mjs        (the folder served at BASE, as stages/test/sets.mjs)
const BASE = process.env.BASE || 'http://127.0.0.1:8000/midiviz/'
const PUP = process.env.PUPPETEER || `${process.env.HOME}/test/afterglow/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js`
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1194/chrome-linux/chrome`
const OUT = process.env.OUT || '/tmp/candle-flames'
const VIEWS = (process.env.VIEWS || 'close,tier,wide').split(',')
const { default: puppeteer } = await import(PUP)
const fs = await import('node:fs'); fs.mkdirSync(OUT, { recursive: true })
process.env.LIBGL_ALWAYS_SOFTWARE ??= '1'
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 0,
  args: ['--use-gl=angle', '--use-angle=gl-egl', '--ozone-platform=headless', '--ignore-gpu-blocklist', '--no-sandbox'] })
let fails = 0
const check = (ok, what) => { console.log((ok ? '  ok   ' : '  FAIL ') + what); if (!ok) fails++ }
for (const mode of ['shader', 'flipbook', 'classic']) for (const view of VIEWS) {
  const page = await browser.newPage()
  await page.setViewport({ width: 960, height: 540 })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text().slice(0, 400)) })
  await page.goto(`${BASE}candles/test/flames.html?flames=${mode}&view=${view}&t=2`)
  await page.waitForFunction(() => window.__ready, { timeout: 120000 })
  const shots = []
  for (const t of [2, 2.4]) {
    await page.evaluate(t => window.__frame(t), t)
    const file = `${OUT}/${mode}-${view}-${t}.png`
    await page.screenshot({ path: file }); shots.push(fs.readFileSync(file))
  }
  const got = await page.evaluate(() => window.__mode())
  check(got === mode && !errors.length && !shots[0].equals(shots[1]), `${mode} ${view}: on ${got}, moves ${!shots[0].equals(shots[1])}${errors.length ? ', errors: ' + errors.join(' | ') : ''}`)
  await page.close()
}
await browser.close()
console.log(fails ? `${fails} failed` : 'all pass', '- stills in', OUT)
process.exit(fails ? 1 : 0)
