// AudioWorklet processor for #059: Dussek's engine (dussek.wasm) on the audio thread, driven by
// MIDI-like messages on the port, as physical-piano/worklet.js is.
//
// Messages in:
//   { op: 'wasm', bytes }                          the module's bytes, once (a WebAssembly.Module
//                                                   posted to a worklet is dropped by Chrome)
//   { op: 'load', id, json, data, tuning, params } an instrument's two files (ArrayBuffers); builds
//                                                   an engine (1-4 s on this thread: the output is
//                                                   silent meanwhile) and plays it from then on
//   { op: 'tuning', tuning }                       a new engine at that tuning (midi2wav's --tuning
//                                                   text) takes over the sounding strings
//   { op: 'params', params }                       live parameters ({ room: 0.5 } or `room=0.5`)
//   { op: 'on', a: [ch, key, vel] } { op: 'off', a: [ch, key, relvel] } { op: 'cc', a: [ch, cc, v] }
//   { op: 'bend', a: [ch, value14] } { op: 'notesOff' } { op: 'soundOff' } { op: 'stats' }
// Messages out: { op: 'ready' } (the module), { op: 'loaded', id, ms } or { op: 'error', id, message },
//   { op: 'stats', voices, modes, load, peak, limited }
import { DussekModule, BLOCK, CONTROL } from './dussek-core.js'

class DussekProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.mod = null; this.engine = null; this.files = null
    this.queue = []
    this.load = 0; this.peak = 0; this.limited = 0
    this.gain = 1          // the safety limiter's gain (an instrument struck hard can pass 0 dBFS: the guitar ff)
    this.volume = 1        // CC 7 x CC 11
    this.cc7 = 1; this.cc11 = 1
    this.port.onmessage = e => this.message(e.data)
  }

  message(m) {
    try {
      switch (m.op) {
        case 'wasm':
          this.mod = new DussekModule(new WebAssembly.Module(m.bytes))
          this.port.postMessage({ op: 'ready' })
          break
        case 'load': {
          const w0 = Date.now()
          const json = new Uint8Array(m.json), data = new Uint8Array(m.data)
          const e = this.mod.create(json, data, sampleRate, m.tuning || '', BLOCK)
          if (m.params) e.setParams(m.params)
          this.engine?.destroy()
          this.engine = e; this.files = { json, data }; this.queue.length = 0
          this.port.postMessage({ op: 'loaded', id: m.id, ms: Date.now() - w0 })
          break
        }
        case 'tuning': {
          if (!this.files) break
          const e = this.mod.create(this.files.json, this.files.data, sampleRate, m.tuning || '', BLOCK)
          e.setParams(this.lastParams || {})
          e.adopt(this.engine)
          this.engine.destroy(); this.engine = e
          this.port.postMessage({ op: 'retuned' })
          break
        }
        case 'params':
          this.lastParams = { ...(this.lastParams || {}), ...(typeof m.params === 'string' ? Object.fromEntries(m.params.split(',').map(kv => kv.split('='))) : m.params) }
          this.engine?.setParams(m.params)
          break
        case 'stats':
          this.port.postMessage({ op: 'stats', ...(this.engine ? this.engine.stats() : {}), load: this.load, peak: this.peak, limited: this.limited }); this.peak = 0
          break
        default: this.queue.push(m)
      }
    } catch (err) {
      this.port.postMessage({ op: 'error', id: m.id, message: String(err?.message || err) })
    }
  }

  midi(e, m) {
    const a = m.a || []
    switch (m.op) {
      case 'on': if (a[2] > 0) e.noteOn(0, a[1], a[2]); else e.noteOff(0, a[1]); break
      case 'off': e.noteOff(0, a[1], a[2] || 0); break
      case 'cc': {
        const [, cc, v] = a
        if (cc === 64) e.control(0, CONTROL.sustain, v / 127)
        else if (cc === 66) e.control(0, CONTROL.sostenuto, v >= 64 ? 1 : 0)
        else if (cc === 67) e.control(0, CONTROL.soft, v / 127)
        else if (cc === 1) e.control(0, CONTROL.mod, v / 127)
        else if (cc === 7) { this.cc7 = v / 127; this.volume = this.cc7 * this.cc11 / (100 / 127) }
        else if (cc === 11) { this.cc11 = v / 127; this.volume = this.cc7 * this.cc11 / (100 / 127) }
        else if (cc === 120) e.silence()
        else if (cc === 123 || cc === 121) { e.allKeysUp(); if (cc === 121) e.control(0, CONTROL.sustain, 0) }
        break
      }
      case 'bend': e.control(0, CONTROL.bend, (a[1] - 8192) / 8192); break
      case 'notesOff': e.allKeysUp(); break
      case 'soundOff': e.silence(); break
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0]
    const e = this.engine
    if (!e) return true
    const t0 = Date.now()
    for (const m of this.queue) this.midi(e, m)
    this.queue.length = 0
    const n = L.length
    const [l, r] = e.process(n)
    const v = this.volume
    let g = this.gain
    for (let i = 0; i < n; i++) {
      const x = l[i] * v, y = r[i] * v
      const p = Math.max(Math.abs(x), Math.abs(y))
      if (p > this.peak) this.peak = p
      if (p * g > 0.98) { g = 0.98 / p; this.limited++ }
      L[i] = x * g; if (R !== L) R[i] = y * g
      g += (1 - g) * 2e-5   // ~1 s back to unity at 48 kHz
    }
    this.gain = g
    const ms = Date.now() - t0
    this.load += (ms / (n / sampleRate * 1000) - this.load) * 0.02
    return true
  }
}
registerProcessor('dussek', DussekProcessor)
