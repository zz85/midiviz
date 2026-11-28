// Renders a MIDI file through the model to a WAV, for listening and tuning.
//   node physical-piano/tools/render-midi.mjs midis/deb_clai.mid out.wav [seconds] ['{"brightness":1.2}']
import { readFileSync } from 'node:fs'
import { render, writeWav, peak, rms, dB, SR } from '../test/offline.mjs'
import { parseMidi } from './midi-parse.mjs'

const [file, out, secs = '30', paramsJson = '{}'] = process.argv.slice(2)
const ev = parseMidi(readFileSync(file))
const seconds = Math.min(+secs, Math.max(...ev.map(e => e.t)) + 4)
const t0 = performance.now()
const r = render(ev.filter(e => e.t < seconds), seconds, JSON.parse(paramsJson))
const ms = performance.now() - t0
await writeWav(out, r.L, r.R)
console.log(`${out}: ${seconds.toFixed(1)} s, ${ev.length} events, peak ${dB(peak(r.mono)).toFixed(1)} dBFS, rms ${dB(rms(r.mono)).toFixed(1)} dB, rendered in ${(ms / 1000).toFixed(1)} s (${(ms / (seconds * 1000) * 100).toFixed(0)}% of real time)`)
