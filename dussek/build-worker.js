// #059: builds a Dussek engine off the audio thread. Each build runs in a fresh instance of
// dussek.wasm, so its memory holds that engine alone; the answer is the memory's snapshot and the
// engine's pointer, which the worklet restores into an instance of its own (dussek-core.js:
// Restore) while it goes on playing.
//
// In:  { op: 'build', id, wasm (ArrayBuffer, the module's bytes, at least once), json, data,
//        sampleRate, tuning }
// Out: { op: 'built', id, kind, ptr, memory (ArrayBuffer, transferred), ms } or { op: 'error', id, message }
import { DussekModule, BLOCK } from './dussek-core.js'

let module = null
onmessage = ({ data: m }) => {
  try {
    if (m.wasm) module = new WebAssembly.Module(m.wasm)
    if (m.op !== 'build') return
    const t0 = performance.now()
    const mod = new DussekModule(module)
    const e = mod.create(new Uint8Array(m.json), new Uint8Array(m.data), m.sampleRate, m.tuning || '', BLOCK)
    const memory = mod.snapshot().buffer
    postMessage({ op: 'built', id: m.id, kind: m.kind, ptr: e.p, memory, ms: Math.round(performance.now() - t0) }, [memory])
  } catch (err) {
    postMessage({ op: 'error', id: m.id, message: String(err?.message || err) })
  }
}
