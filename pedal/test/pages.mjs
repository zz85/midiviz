// node pedal/test/pages.mjs
// The automatic pedal on #032 and #045, headless: a file with no pedal gets one, the Sustain pedal
// menu takes it away and back, a link's ?pedal= is read, a file with its own pedal keeps it and
// gets an una corda in its soft passages, which the checkbox takes away.
// Needs the parent folder served (BASE, default http://127.0.0.1:8000/midiviz/), playwright-core
// (PLAYWRIGHT) and a Chromium (CHROME), as ui/test/pathtrace-url.mjs.
const BASE = process.env.BASE || 'http://127.0.0.1:8000/midiviz/'
const PW = process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs'
const CHROME = process.env.CHROME || `${process.env.HOME}/.cache/ms-playwright/chromium-1194/chrome-linux/chrome`
const { chromium } = await import(PW)
const b = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
let fails = 0
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails++ }

async function open(page, query) {
  const p = await b.newPage({ viewport: { width: 800, height: 450 } }); p.setDefaultTimeout(0)
  const errs = []; p.on('pageerror', e => errs.push(e.message))
  await p.goto(`${BASE}${page}?q=low&hairsim=0&clothsim=0&sw=0&${query}`)
  await p.waitForFunction(() => window.__pianist?.rig && document.getElementById('songTitle')?.textContent.trim(), null, { timeout: 300000 })
  await p.evaluate(() => document.getElementById('playBtn').click())
  await p.waitForFunction(() => window.__pianist.pedal?.(), null, { timeout: 120000 })
  const read = () => p.evaluate(() => ({ info: window.__pianist.pedal(), readout: document.getElementById('pedalV').textContent, mode: document.getElementById('pedalMode').value }))
  const pick = v => p.evaluate(v => { const el = document.getElementById('pedalMode'); el.value = v; el.dispatchEvent(new Event('change')) }, v)
  return { p, errs, read, pick }
}

for (const page of ['032_pianist.html', '045_pathtracer.html', '054_afterglow_lake.html']) {
  {
    const { p, errs, read, pick } = await open(page, 'song=midis/comptine.mid')
    let s = await read()
    check(s.info.applied && !s.info.had && s.info.stats.changes > 20 && /automatic/.test(s.readout), `${page} comptine (no pedal in the file): ${s.readout}`)
    await pick('off'); s = await read()
    check(!s.info.applied && s.readout === 'no pedal', `${page} None: ${s.readout}`)
    await pick('missing'); s = await read()
    check(s.info.applied, `${page} back to automatic: ${s.readout}`)
    await p.waitForTimeout(1500)
    const t = await p.evaluate(() => document.getElementById('tNow').textContent)
    check(t !== '0:00.000', `${page} still playing after the change (${t})`)
    check(!errs.length, `${page} no page errors ${errs.join(' | ')}`)
    await p.close()
  }
  {
    const { p, errs, read } = await open(page, 'song=midis/chpn-p4.mid')
    const s = await read()
    check(!s.info.applied && s.info.had && /as written/.test(s.readout), `${page} chpn-p4 (the file's pedal): ${s.readout}`)
    check(s.info.unaCorda.applied && s.info.unaCorda.stats.segments > 0 && /una corda \d+% \(automatic\)/.test(s.readout), `${page} chpn-p4 gets an automatic una corda: ${s.readout}`)
    await p.evaluate(() => { const el = document.getElementById('unaCorda'); el.checked = false; el.dispatchEvent(new Event('change')) })
    const u = await read()
    check(!u.info.unaCorda.applied && !/una corda/.test(u.readout), `${page} una corda off: ${u.readout}`)
    check(!errs.length, `${page} no page errors ${errs.join(' | ')}`)
    await p.close()
  }
  {
    const { p, read } = await open(page, 'song=midis/chpn-p4.mid&pedal=always&pedalstyle=romantic')
    const s = await read()
    check(s.mode === 'always' && s.info.applied && s.info.had && s.info.style === 'romantic', `${page} ?pedal=always&pedalstyle=romantic: ${s.readout}`)
    await p.close()
  }
}
await b.close()
console.log(fails ? `${fails} failed` : 'all passed')
process.exit(fails ? 1 : 0)
