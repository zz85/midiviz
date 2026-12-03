// The pianist's expressive motion as a trace, to check a change of the rig
// against: record one before, diff after (pianist/test/rigtrace.html).
//   node pianist/test/rigtrace.mjs record|diff [dir] [song …]
// Needs the parent folder served (BASE, default http://127.0.0.1:8000/midiviz/),
// playwright-core (PLAYWRIGHT) and a Chromium (CHROME). STYLE= a character preset.
import fs from 'node:fs'
const [mode = 'diff', dir = '/tmp/rigtrace', ...songsIn] = process.argv.slice(2)
const songs = songsIn.length ? songsIn : ['Prelude1.mid', 'midis/liz_rhap02.mid', 'midis/deb_arabesque_1.mid']
const BASE = process.env.BASE || 'http://127.0.0.1:8000/midiviz/'
const PW = process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs'
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1194/chrome-linux/chrome`
const { chromium } = await import(PW)
const browser = await chromium.launch({ executablePath: CHROME })
fs.mkdirSync(dir, { recursive: true })
let worst = 0
await Promise.all(songs.map(async song => {
  const page = await browser.newPage()
  page.on('pageerror', e => console.log(song, 'pageerror:', e.message))
  await page.goto(`${BASE}pianist/test/rigtrace.html?song=${encodeURIComponent(song)}&secs=${process.env.SECS || 40}${process.env.STYLE ? '&style=' + process.env.STYLE : ''}`)
  await page.waitForFunction(() => window.__trace, null, { timeout: 600000 })
  const tr = await page.evaluate(() => window.__trace)
  if (tr.error) { console.log(song, 'error', tr.error); await page.close(); return }
  const file = `${dir}/${song.replace(/\W+/g, '_')}.json`
  if (mode === 'record') { fs.writeFileSync(file, JSON.stringify(tr)); console.log(song, 'recorded', tr.rows.length, 'frames', tr.events, 'events') }
  else {
    const old = JSON.parse(fs.readFileSync(file, 'utf8')), d = tr.cols.map(() => 0), at = tr.cols.map(() => 0)
    for (let i = 0; i < Math.min(old.rows.length, tr.rows.length); i++) for (let k = 1; k < tr.cols.length; k++) { const x = Math.abs(tr.rows[i][k] - old.rows[i][k]); if (x > d[k]) { d[k] = x; at[k] = tr.rows[i][0] } }
    console.log(song, tr.cols.slice(1).map((c, k) => `${c} ${d[k + 1].toFixed(3)}@${at[k + 1]}`).join('  '))
    worst = Math.max(worst, ...d)
  }
  await page.close()
}))
await browser.close()
if (mode === 'diff') console.log('largest difference', worst.toFixed(3), '(radians for angles, cm for wrists)')
