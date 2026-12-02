// #059: an instrument is built off the audio thread. Holds a pedalled chord on Grand A, switches to
// Harpsichord B (the slowest build, ~6 s) and, until it plays, samples the audio clock against the
// wall clock and the worklet's stats: the clock must not stall, the chord must go on sounding, and
// the new instrument must then play. Then a retune, the same way.
// CHROME=<chromium binary> node dussek/test/offthread.mjs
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
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()) })
await page.goto(`http://127.0.0.1:${server.address().port}/059_dussek.html`)
const r = await page.evaluate(async () => {
  const { DussekBackend } = await import('/soundfont-engine/src/backends/dussek.js')
  const b = new DussekBackend()
  await b.audioContext.resume()
  await b.loadSoundFont('dussek:grand_a')
  const ctx = b.audioContext
  const watch = async (label, work) => {
    b.controlChange(0, 64, 127)
    for (const k of [36, 48, 55, 64, 72]) b.noteOn(k, 0.75, 0)
    await new Promise(r => setTimeout(r, 400))
    const t0 = performance.now(), a0 = ctx.currentTime
    let stall = 0, last = [performance.now(), ctx.currentTime], quiet = 0, samples = 0, worst = 0, ringing = 0
    let done = false
    const p = work().then(() => { done = true })
    while (!done) {
      await new Promise(r => setTimeout(r, 100))
      const now = [performance.now(), ctx.currentTime]
      stall = Math.max(stall, (now[0] - last[0]) / 1000 - (now[1] - last[1]))
      last = now
      const s = await b.stats()
      samples++; if (!(s.peak > 1e-4)) quiet++
      worst = Math.max(worst, s.worstMs); ringing = Math.max(ringing, s.ringing)
    }
    await p
    const wall = (performance.now() - t0) / 1000, audio = ctx.currentTime - a0
    b.controlChange(0, 64, 0); b.allNotesOff()
    return { label, wall: +wall.toFixed(2), audio: +audio.toFixed(2), stall: +stall.toFixed(3), samples, quiet, worstBlockMs: worst, ringing, buildMs: b.buildMs, restoreMs: b.restoreMs }
  }
  const out = []
  out.push(await watch('load Harpsichord B', () => b.loadSoundFont('dussek:flemish')))
  b.noteOn(60, 0.8, 0); await new Promise(r => setTimeout(r, 300))
  out.push({ label: 'Harpsichord B plays', ...(await b.stats()), instrument: b.instrument })
  out.push(await watch('retune: meantone', () => b.setTuning('temperament=1')))
  return out
})
for (const x of r) console.log(JSON.stringify(x))
let fail = errors.length ? 'errors: ' + errors.join(' | ') : ''
for (const x of r.filter(x => x.wall)) {
  if (x.stall > 0.25) fail += ` ${x.label}: the audio clock stalled ${x.stall} s;`
  if (x.quiet > 1) fail += ` ${x.label}: silent in ${x.quiet} of ${x.samples} samples;`
}
if (!(r[1].voices > 0 && r[1].instrument === 'flemish')) fail += ' the harpsichord does not play;'
await browser.close(); server.close()
console.log(fail ? 'FAIL' + fail : 'PASS'); process.exitCode = fail ? 1 : 0
