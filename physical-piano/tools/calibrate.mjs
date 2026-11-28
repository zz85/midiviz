// Finds each key's felt stiffness K so that a 2 m/s blow stays on the string for
// the target contact time (4.0 ms at A0, 2.0 ms at C4, 0.8 ms at C8: Askenfelt
// and Jansson 1990), and writes ../hammer-table.js.
//   node physical-piano/tools/calibrate.mjs
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { KeyVoice, DEFAULTS, FIRST_KEY, LAST_KEY } from '../model.js'
import { HAMMER_K } from '../hammer-table.js'

const SR = 48000
// contact time at 2 m/s, ms. Askenfelt and Jansson measured 1-4 ms, shortening up the
// compass, on their grand; the Full Grand's samples ask for a softer voicing (its partials
// 2-6 sit 10-40 dB under the fundamental at onset, the first calibration's 0-18), which a
// contact about 1.4x longer gives: tools/fit_body.mjs and the probe in CHANGELOG 28 Nov
const TARGET = [[21, 6.0], [60, 2.7], [72, 1.9], [84, 1.08], [96, 0.62], [108, 0.44]]
export const targetContactMs = key => {
  if (key <= TARGET[0][0]) return TARGET[0][1]
  for (let i = 1; i < TARGET.length; i++) if (key <= TARGET[i][0]) {
    const [k0, v0] = TARGET[i - 1], [k1, v1] = TARGET[i]
    return Math.exp(Math.log(v0) + (Math.log(v1) - Math.log(v0)) * (key - k0) / (k1 - k0))
  }
  return TARGET[TARGET.length - 1][1]
}

/** Contact time (ms) of a fresh string struck at v m/s with felt stiffness K. */
export function contactMs(key, K, v = 2, sr = SR) {
  const base = HAMMER_K[key - FIRST_KEY]
  const voice = new KeyVoice(key, sr, { ...DEFAULTS, hammerHardness: K / base }, () => 0.5)
  voice.strike(v, false)
  const out = new Float64Array(128)
  let samples = 0
  while (voice.contact && samples < sr * 0.05) { out.fill(0); samples += voice.processContact(out, 128) }
  return voice.contactT * 1000
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const table = []
  for (let key = FIRST_KEY; key <= LAST_KEY; key++) {
    const target = targetContactMs(key)
    let lo = Math.log(1e5), hi = Math.log(1e14)
    for (let it = 0; it < 28; it++) {
      const mid = (lo + hi) / 2
      const ms = contactMs(key, Math.exp(mid))
      if (ms > target) lo = mid; else hi = mid   // stiffer felt -> shorter contact
    }
    const K = Math.exp((lo + hi) / 2)
    table.push(K)
    console.log(key, 'K', K.toExponential(3), 'contact', contactMs(key, K).toFixed(2), 'ms (target', target.toFixed(2) + ')')
  }
  const here = dirname(fileURLToPath(import.meta.url))
  const body = `// Felt stiffness K (N/m^p) per key, A0..C8, from tools/calibrate.mjs: a 2 m/s blow\n// stays on the string 6.0 ms at A0, 2.7 ms at C4, 1.08 ms at C6, 0.62 ms at C7, 0.44 ms at C8.\nexport const HAMMER_K = [\n${table.map((k, i) => (i % 4 === 0 ? '  ' : '') + k.toExponential(4) + (i % 4 === 3 || i === 87 ? ',\n' : ', ')).join('')}]\n`
  writeFileSync(resolve(here, '..', 'hammer-table.js'), body)
  console.log('wrote hammer-table.js')
}
