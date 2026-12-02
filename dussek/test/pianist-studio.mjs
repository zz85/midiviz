// #032 with Dussek: its Sound menu lists every Dussek grand and upright; Grand B loads; the
// studio's Dussek sections are there, a live parameter reaches the worklet and a change of
// microphones builds a new engine that plays, all through the page's settings store.
// CHROME=<chromium binary> node dussek/test/pianist-studio.mjs
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
const root = new URL('../..', import.meta.url).pathname
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
const server = createServer(async (req, res) => {
  try { const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, ''); const data = await readFile(join(root, path)); res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' }); res.end(data) } catch { res.writeHead(404); res.end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs')
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
page.on('console', m => { if (m.type() === 'error' && /[Dd]ussek|Sound failed/.test(m.text())) errors.push(m.text()) })
const base = `http://127.0.0.1:${server.address().port}`
await page.goto(`${base}/032_pianist.html?sf=dussek:grand_b&dkmic=2&dkroom=0.3&studio=1`, { waitUntil: 'domcontentloaded', timeout: 90000 })
await page.waitForFunction(() => window.__settings && [...document.querySelectorAll('#sf option')].some(o => o.value === 'dussek:grand_b'), null, { timeout: 60000 })
const r = await page.evaluate(async () => {
  const S = window.__settings
  const opts = [...document.querySelectorAll('#sf option')].map(o => o.value).filter(v => v.startsWith('dussek:'))
  const wait = async f => { for (let i = 0; i < 160; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 250)) } return null }
  const b = await wait(() => { const b = globalThis.__dussekBackends?.at(-1); return b?.instrument === 'grand_b' && b })
  if (!b) return { opts, error: 'Grand B did not load', sf: document.getElementById('sf').value }
  await b.audioContext.resume()
  const fromUrl = { tuning: b._tuning, room: b._params.room }
  const play = async () => { for (const k of [43, 55, 62, 71]) b.noteOn(k, 0.8, 0); await new Promise(r => setTimeout(r, 700)); const s = await b.stats(); b.allNotesOff(); return s }
  const s1 = await play()
  S.set('dussek.hardness', 2.5)
  const p = b._params.hardness
  const n0 = b._seq
  S.set('dussekT.mic', '3'); S.set('dussekT.lid', 0.4)
  const rebuilt = await wait(async () => b._seq > n0 && b._calls.size === 0)
  const s2 = await play()
  const studio = [...document.querySelectorAll('*')].some(e => e.children.length === 0 && /^Dussek: microphones and tuning$/.test(e.textContent.trim()))
  return { opts, fromUrl, hardness: p, builds: b._seq - n0, rebuilt: !!rebuilt, tuning: b._tuning, s1, s2, studio, url: location.search }
})
console.log(JSON.stringify(r, null, 1))
let fail = errors.length ? 'errors ' + errors.join(' | ') : ''
if (r.error) fail += r.error
else {
  if (r.opts.length < 13 || !r.opts.includes('dussek:grand_b')) fail += ' menu;'
  if (!/mic=2/.test(r.fromUrl.tuning) || r.fromUrl.room !== 0.3) fail += ' the address bar\'s settings;'
  if (r.hardness !== 2.5) fail += ' live parameter;'
  if (!r.rebuilt || r.builds !== 1 || !/mic=3/.test(r.tuning) || !/lid=0.4/.test(r.tuning)) fail += ' retune;'
  if (!(r.s1.voices > 0 && r.s2.voices > 0)) fail += ' silent;'
  if (!r.studio) fail += ' studio section;'
}
await browser.close(); server.close()
console.log(fail ? 'FAIL' + fail : 'PASS'); process.exitCode = fail ? 1 : 0
