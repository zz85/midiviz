// The video export's offline synth with a Dussek sound (notation3d/video-export.js): an audio-only
// export of four notes on Grand A, decoded back; it must hold signal.
// CHROME=<chromium binary> node dussek/test/export.mjs
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
const root = new URL('../..', import.meta.url).pathname
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
const server = createServer(async (req, res) => { try { const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, ''); const data = await readFile(join(root, path)); res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' }); res.end(data) } catch { res.writeHead(404); res.end() } })
await new Promise(r => server.listen(0, '127.0.0.1', r))
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs')
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const page = await browser.newPage()
page.on('pageerror', e => console.log('pageerror', String(e)))
await page.goto(`http://127.0.0.1:${server.address().port}/059_dussek.html`)
const r = await page.evaluate(async () => {
  const { exportAudio } = await import('/notation3d/video-export.js')
  const notes = [48, 55, 60, 64].map((m, i) => ({ time: 0.2 + i * 0.2, duration: 1, channel: 0, midi: m, velocity: 0.7 }))
  const song = { duration: 2, schedule: { notes, controlChanges: [] }, programs: [] }
  const blob = await exportAudio({ song, fps: 30, start: 0, end: 2, width: 64, height: 64, audioOpts: { vendorPath: '/vendor', soundfonts: ['dussek:grand_a'], volume: 1 } })
  const buf = await new AudioContext().decodeAudioData(await blob.arrayBuffer())
  const d = buf.getChannelData(0); let p = 0; for (const x of d) p = Math.max(p, Math.abs(x))
  return { bytes: blob.size, seconds: buf.duration, peak: p }
})
console.log(JSON.stringify(r))
console.log(r.peak > 0.01 && r.seconds > 2 ? 'PASS' : 'FAIL'); process.exitCode = r.peak > 0.01 ? 0 : 1
await browser.close(); server.close()
