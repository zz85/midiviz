// Renders every key at velocity 80 and writes ../key-level.js: a gain per key (dB)
// that evens the loudness of the first 150 ms across the compass (at most +10 dB), smoothed
// over three keys so the soundboard's unevenness is tamed and not erased.
//   node physical-piano/tools/levels.mjs
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { renderNote, rms, peak, dB, SR } from '../test/offline.mjs'
import { FIRST_KEY, LAST_KEY } from '../model.js'

const here = dirname(fileURLToPath(import.meta.url))
const rows = []
for (let key = FIRST_KEY; key <= LAST_KEY; key++) {
  const r = renderNote(key, 80, 0.6, 0.6, { keyLevel: 0 })
  rows.push({ key, rms: dB(rms(r.mono, 0, Math.round(0.15 * SR))), peak: dB(peak(r.mono)) })
}
// target: flat at the C4 level, +3 dB by A0 (a grand's bass is full), -2 dB by C8
const ref = rows.find(r => r.key === 60).rms
const target = key => ref + (key < 60 ? 3 * (60 - key) / 39 : -2 * (key - 60) / 48)
const raw = rows.map(r => Math.min(10, target(r.key) - r.rms))
const smooth = raw.map((_, i) => { const w = raw.slice(Math.max(0, i - 1), i + 2).sort((a, b) => a - b); return w[w.length >> 1] })
for (const [i, r] of rows.entries()) console.log(r.key, 'rms', r.rms.toFixed(1), 'peak', r.peak.toFixed(1), 'gain', smooth[i].toFixed(1))
const body = `// Gain per key (dB), A0..C8, from tools/levels.mjs: evens the loudness of the first\n// 150 ms at velocity 80 across the compass (+3 dB by A0, -2 dB by C8).\nexport const KEY_LEVEL = [\n${smooth.map((g, i) => (i % 8 === 0 ? '  ' : '') + g.toFixed(1) + (i % 8 === 7 || i === 87 ? ',\n' : ', ')).join('')}]\n`
writeFileSync(resolve(here, '..', 'key-level.js'), body)
console.log('wrote key-level.js')
