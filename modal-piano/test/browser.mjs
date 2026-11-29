// Smoke test for #057: serve the repo, start audio, play keys + sustain + a song,
// assert the worklet reports voices and nothing errors.
// PLAYWRIGHT=<playwright-core/index.mjs> CHROME=<chromium binary> node modal-piano/test/browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = new URL('../..', import.meta.url).pathname;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.mid': 'audio/midi' };
const server = createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '');
    const data = await readFile(join(root, path || 'index.html'));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/pw/node_modules/playwright-core/index.mjs');
const browser = await chromium.launch({
  executablePath: process.env.CHROME || `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-mac-arm64/chrome-headless-shell`,
  args: ['--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(`${base}/057_modal_steinway.html`);
await page.click('#start');
await page.waitForFunction(() => document.getElementById('start').disabled, { timeout: 10000 });

// three keys + sustain via the keyboard
for (const key of ['a', 'f', 'k']) { await page.keyboard.down(key); await page.waitForTimeout(120); }
await page.keyboard.down(' ');
for (const key of ['a', 'f', 'k']) await page.keyboard.up(key);
const stats = await page.waitForFunction(() => {
  const t = document.getElementById('stats').textContent;
  return /^[3-9] voices/.test(t) ? t : null;
}, { timeout: 5000 }).then((h) => h.jsonValue());
const sus = await page.textContent('#sus');
await page.keyboard.up(' ');

// pointer on the canvas keyboard
const box = await page.locator('#keys').boundingBox();
await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8);
await page.mouse.down(); await page.waitForTimeout(150); await page.mouse.up();

// a few seconds of a song through the schedule
await page.click('#play');
await page.waitForFunction(() => document.getElementById('play').textContent === 'Stop', { timeout: 10000 });
await page.waitForFunction(() => parseInt(document.getElementById('stats').textContent) > 0, { timeout: 10000 });
const songStats = await page.textContent('#stats');
await page.click('#play');
await page.waitForFunction(() => document.getElementById('play').textContent === 'Play', { timeout: 5000 });

await browser.close();
server.close();
if (errors.length) { console.error('FAIL console/page errors:', errors); process.exit(1); }
console.log(`OK · held chord: "${stats}" (sustain ${sus}) · song: "${songStats}"`);
