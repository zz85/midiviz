// Browser smoke test for #059: serve the repo, start audio on 059_dussek.html, play keys with the
// pedal and a song, switch to the harpsichord and retune; assert the worklet reports voices, the
// output has signal and nothing errors.
// PLAYWRIGHT=<playwright-core/index.mjs> CHROME=<chromium binary> node dussek/test/browser.mjs
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const root = new URL('../..', import.meta.url).pathname
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.mid': 'audio/midi', '.wasm': 'application/wasm' }
const server = createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '')
    const data = await readFile(join(root, path || 'index.html'))
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' })
    res.end(data)
  } catch { res.writeHead(404); res.end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs')
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage()
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); if (process.env.VERBOSE) console.log('console:', m.type(), m.text()) })
page.on('pageerror', e => errors.push(String(e)))
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
const fail = async msg => { console.error('FAIL:', msg, errors, 'stats:', await page.textContent('#stats').catch(() => '')); process.exitCode = 1 }
const statsMatch = (re, timeout = 15000) => page.waitForFunction(r => { const t = document.getElementById('stats').textContent; return new RegExp(r).test(t) ? t : null }, re, { timeout }).then(h => h.jsonValue())

try {
  await page.addInitScript(() => { globalThis.DUSSEK_DEBUG = 1 })
  await page.goto(`${base}/059_dussek.html`)
  await page.click('#start')
  console.log(await statsMatch('built in'))
  for (const key of ['a', 'd', 'g', 'k']) { await page.keyboard.down(key); await page.waitForTimeout(100) }
  await page.keyboard.down(' ')
  for (const key of ['a', 'd', 'g', 'k']) await page.keyboard.up(key)
  const s1 = await statsMatch('^Grand A · [1-9]\\d* sounding voices', 8000)
  console.log(s1)
  if (!/peak -?\d/.test(s1)) fail('no signal at the output: ' + s1)
  await page.keyboard.up(' ')

  await page.click('#play')
  await page.waitForTimeout(3000)
  console.log('song:', await statsMatch('sounding voices'))
  await page.click('#play')

  await page.selectOption('#inst', 'flemish')
  console.log(await statsMatch('Harpsichord B built in', 20000))
  await page.locator('#extra input[type=checkbox]').nth(1).check()   // the 4' register
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.down('a')
  console.log(await statsMatch('^Harpsichord B · [1-9]', 8000))
  await page.keyboard.up('a')
  // retune: meantone; a new engine adopts the strings
  await page.locator('#tune select').first().selectOption('1')
  await statsMatch('Building the engine', 5000)
  await page.waitForFunction(() => !/Building/.test(document.getElementById('stats').textContent), null, { timeout: 20000 })
  console.log('after retune:', await page.textContent('#stats'))
  if (/failed/i.test(await page.textContent('#stats'))) fail('retune failed')
  await page.screenshot({ path: '/tmp/059.png', fullPage: true })
} catch (e) { await fail(String(e)) }
if (errors.filter(e => !/favicon/.test(e) && !/Failed to load resource/.test(e)).length) await fail('console errors')
await browser.close(); server.close()
if (!process.exitCode) console.log('PASS')
