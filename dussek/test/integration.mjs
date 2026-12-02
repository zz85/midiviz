// The Dussek sound on the pages that list it: choose it, wait for the instrument, play a few notes
// through the page's own engine and read the worklet's stats.
// PLAYWRIGHT=<playwright-core/index.mjs> CHROME=<chromium binary> node dussek/test/integration.mjs
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
const root = new URL('../..', import.meta.url).pathname
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
const server = createServer(async (req, res) => {
  try { const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, ''); const data = await readFile(join(root, path)); res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' }); res.end(data) } catch { res.writeHead(404); res.end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs')
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc'] })
let failed = 0
// (#030 and #032 play OxiSynth through the hall's AudioContext, which OxiSynth's WASM owns: a
// switch to a worklet model once closed it as the dropped synth was collected. gc() forces that
// collection, so the check is the same on every run)
const PAGES = (process.env.PAGES || '030_concert_stage.html,032_pianist.html').split(',')
for (const page_ of PAGES) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => { if (m.type() === 'error' && /dussek|Dussek|Sound failed/.test(m.text())) errors.push(m.text()); if (process.env.VERBOSE && !/WebGL/.test(m.text())) console.log(page_, m.type(), m.text().slice(0, 200)) })
  try {
    if (process.env.VERBOSE) await page.addInitScript(() => { const c = BaseAudioContext.prototype; const o = AudioContext.prototype.close; AudioContext.prototype.close = function () { console.error('CLOSE', new Error().stack); return o.call(this) } })
    await page.goto(`${base}/${page_}`, { timeout: 90000, waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => [...document.querySelectorAll('#sf option')].some(o => o.value === 'dussek:grand_a'), null, { timeout: 60000 })
    await page.waitForTimeout(15000)   // (the page's own first sound loaded: a switch during that load is another case)
    await page.evaluate(() => { const s = document.getElementById('sf'); s.value = 'dussek:grand_d'; s.dispatchEvent(new Event('change')) })
    // the page's engine: find it through the backend the option set
    const stats = await page.evaluate(async () => {
      const t0 = performance.now()
      for (;;) {
        await new Promise(r => setTimeout(r, 250))
        if (performance.now() - t0 > 30000) return 'timeout'
        // the module-scoped engine isn't global: ask the worklet through any DussekBackend the page made
        const b = globalThis.__dussekBackends?.at(-1)
        if (b?.instrument === 'grand_d') {
          for (let i = 0; i < 3; i++) { globalThis.gc?.(); await new Promise(r => setTimeout(r, 300)) }
          await b.audioContext.resume()   // (a page resumes it on its play button)
          for (const k of [48, 55, 64]) b.noteOn(k, 0.8, 0)
          await new Promise(r => setTimeout(r, 600))
          return b.stats()
        }
      }
    })
    console.log(page_, JSON.stringify(stats))
    if (!(stats?.voices > 0 && stats.peak > 0)) { failed++; console.error('FAIL', page_, errors) }
    if (errors.length) { failed++; console.error('errors', page_, errors) }
  } catch (e) { failed++; console.error('FAIL', page_, String(e), errors) }
  await page.close()
}
await browser.close(); server.close()
console.log(failed ? 'FAIL' : 'PASS'); process.exitCode = failed ? 1 : 0
