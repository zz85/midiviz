// AudioWorklet processor for #059: Dussek's engine (dussek.wasm) on the audio thread, driven by
// MIDI-like messages on the port, as physical-piano/worklet.js is.
//
// An engine is built off this thread (build-worker.js) and arrives as a snapshot of the memory of
// the instance that built it: the processor restores it into an instance of its own a slice per
// block (dussek-core.js: Restore) while the current engine goes on playing, then switches. The
// engine it replaces rings out: key-ups, pedals and controls reach both, new notes only the new
// one, until the old one is silent (at most RING_S, faded at the end). Where a page has no worker,
// 'load' and 'tuning' build here, silent meanwhile.
//
// Messages in:
//   { op: 'wasm', bytes }                          the module's bytes, once (a WebAssembly.Module
//                                                   posted to a worklet is dropped by Chrome)
//   { op: 'built', id, ptr, memory, params }       an engine built by build-worker.js: restored, then
//                                                   played from then on
//   { op: 'load', id, json, data, tuning, params } an instrument's two files: built here (1-6 s, silent)
//   { op: 'tuning', tuning }                       built here at that tuning; takes over the strings
//   { op: 'params', params }                       live parameters ({ room: 0.5 } or `room=0.5`)
//   { op: 'on', a: [ch, key, vel] } { op: 'off', a: [ch, key, relvel] } { op: 'cc', a: [ch, cc, v] }
//   { op: 'bend', a: [ch, value14] } { op: 'notesOff' } { op: 'soundOff' } { op: 'stats' }
// Messages out: { op: 'ready' } (the module), { op: 'loaded', id, ms } or { op: 'error', id, message },
//   { op: 'retuned', id }, { op: 'stats', voices, modes, load, peak, limited, ringing, restoring,
//   worstMs (the longest block since the last stats, ms) }
import { DussekModule, Restore, BLOCK, CONTROL } from './dussek-core.js'

const RESTORE_BYTES = 2 << 20   // a block's share of a restore (~0.7 ms of copying)
const RING_S = 8, RING_FADE_S = 0.3

class DussekProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.module = null; this.mod = null; this.engine = null; this.files = null
    this.ringing = []        // [{ engine, left, fade }] replaced engines ringing out
    this.restores = []       // [{ restore, ptr, id, t0 }] snapshots being copied in, oldest first
    this.queue = []
    this.load = 0; this.peak = 0; this.limited = 0; this.worst = 0
    this.gain = 1          // the safety limiter's gain (an instrument struck hard can pass 0 dBFS: the guitar ff)
    this.volume = 1        // CC 7 x CC 11
    this.cc7 = 1; this.cc11 = 1
    this.pedals = { sustain: 0, soft: 0, sostenuto: 0 }   // as they stand, for an engine that takes over
    this.lastParams = {}
    this.port.onmessage = e => this.message(e.data)
  }

  message(m) {
    try {
      switch (m.op) {
        case 'wasm':
          this.module = new WebAssembly.Module(m.bytes)
          this.mod = new DussekModule(this.module)
          this.port.postMessage({ op: 'ready' })
          break
        case 'built':
          if (m.params) this.mergeParams(m.params)
          this.restores.push({ restore: new Restore(this.module, new Uint8Array(m.memory)), ptr: m.ptr, id: m.id, kind: m.kind, t0: Date.now() })
          break
        case 'load': {
          const w0 = Date.now()
          const json = new Uint8Array(m.json), data = new Uint8Array(m.data)
          if (m.params) this.mergeParams(m.params)
          const e = this.mod.create(json, data, sampleRate, m.tuning || '', BLOCK)
          e.setParams(this.lastParams)
          this.dropAll()
          this.engine = e; this.files = { json, data }; this.queue.length = 0
          this.port.postMessage({ op: 'loaded', id: m.id, ms: Date.now() - w0 })
          break
        }
        case 'tuning': {
          if (!this.files) break
          const e = this.mod.create(this.files.json, this.files.data, sampleRate, m.tuning || '', BLOCK)
          e.setParams(this.lastParams)
          e.adopt(this.engine)
          this.engine.destroy(); this.engine = e
          this.port.postMessage({ op: 'retuned', id: m.id })
          break
        }
        case 'params':
          this.mergeParams(m.params)
          this.engine?.setParams(m.params)
          break
        case 'stats': {
          const s = this.engine ? this.engine.stats() : {}
          for (const r of this.ringing) { const t = r.engine.stats(); s.voices += t.voices; s.modes += t.modes }
          this.port.postMessage({ op: 'stats', ...s, load: this.load, peak: this.peak, limited: this.limited, ringing: this.ringing.length, restoring: this.restores.length, worstMs: this.worst })
          this.peak = 0; this.worst = 0
          break
        }
        default: this.queue.push(m)
      }
    } catch (err) {
      this.port.postMessage({ op: 'error', id: m.id, message: String(err?.message || err) })
    }
  }

  mergeParams(p) {
    Object.assign(this.lastParams, typeof p === 'string' ? Object.fromEntries(p.split(',').map(kv => kv.split('='))) : p)
  }

  /** Each engine but the current one is let go (an engine in another instance is freed with it). */
  dropAll() {
    if (this.engine && this.engine.m === this.mod) this.engine.destroy()
    this.ringing.length = 0
  }

  /** A restored engine takes over: the old one rings out, keeping its keys and pedals. */
  takeOver(r) {
    const mod = r.restore.mod
    const e = mod.attach(r.ptr, BLOCK)
    e.setParams(this.lastParams)
    if (this.pedals.sustain) e.control(0, CONTROL.sustain, this.pedals.sustain)
    if (this.pedals.soft) e.control(0, CONTROL.soft, this.pedals.soft)
    if (this.engine) {
      // (one ringing at a time: two old instances' memories are enough)
      this.ringing = [{ engine: this.engine, left: RING_S * sampleRate, fade: RING_FADE_S * sampleRate, quiet: 0 }]
    }
    this.engine = e; this.mod = mod; this.files = null
    this.port.postMessage({ op: r.kind === 'tuning' ? 'retuned' : 'loaded', id: r.id, ms: Date.now() - r.t0 })
  }

  midi(m) {
    const e = this.engine, all = [e, ...this.ringing.map(r => r.engine)]
    const a = m.a || []
    switch (m.op) {
      case 'on': if (a[2] > 0) e.noteOn(0, a[1], a[2]); else for (const x of all) x.noteOff(0, a[1]); break
      case 'off': for (const x of all) x.noteOff(0, a[1], a[2] || 0); break
      case 'cc': {
        const [, cc, v] = a
        const ctl = (what, value) => { for (const x of all) x.control(0, what, value) }
        if (cc === 64) { this.pedals.sustain = v / 127; ctl(CONTROL.sustain, v / 127) }
        else if (cc === 66) { this.pedals.sostenuto = v >= 64 ? 1 : 0; e.control(0, CONTROL.sostenuto, this.pedals.sostenuto) }
        else if (cc === 67) { this.pedals.soft = v / 127; ctl(CONTROL.soft, v / 127) }
        else if (cc === 1) ctl(CONTROL.mod, v / 127)
        else if (cc === 7) { this.cc7 = v / 127; this.volume = this.cc7 * this.cc11 / (100 / 127) }
        else if (cc === 11) { this.cc11 = v / 127; this.volume = this.cc7 * this.cc11 / (100 / 127) }
        else if (cc === 120) { e.silence(); this.ringing.length = 0 }
        else if (cc === 123 || cc === 121) { for (const x of all) x.allKeysUp(); if (cc === 121) { this.pedals.sustain = 0; ctl(CONTROL.sustain, 0) } }
        break
      }
      case 'bend': for (const x of all) x.control(0, CONTROL.bend, (a[1] - 8192) / 8192); break
      case 'notesOff': for (const x of all) x.allKeysUp(); break
      case 'soundOff': e.silence(); this.ringing.length = 0; break
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0]
    const t0 = Date.now()
    const r = this.restores[0]
    if (r && r.restore.step(RESTORE_BYTES)) { this.restores.shift(); this.takeOver(r) }
    const e = this.engine
    if (!e) return true
    for (const m of this.queue) this.midi(m)
    this.queue.length = 0
    const n = L.length
    const [l, rr] = e.process(n)
    L.set(l); if (R !== L) R.set(rr)
    for (let k = this.ringing.length - 1; k >= 0; k--) {
      const g = this.ringing[k]
      const [l2, r2] = g.engine.process(n)
      let p = 0
      for (let i = 0; i < n; i++) {
        const f = Math.min(1, (g.left - i) / g.fade)
        L[i] += l2[i] * f; if (R !== L) R[i] += r2[i] * f
        p = Math.max(p, Math.abs(l2[i]), Math.abs(r2[i]))
      }
      g.left -= n
      g.quiet = p < 1e-5 ? g.quiet + n : 0
      // done: faded out, or silent for 0.2 s with no voice left
      if (g.left <= 0 || (g.quiet > 0.2 * sampleRate && g.engine.stats().voices === 0)) this.ringing.splice(k, 1)
    }
    const v = this.volume
    let gn = this.gain
    for (let i = 0; i < n; i++) {
      const x = L[i] * v, y = R[i] * v
      const p = Math.max(Math.abs(x), Math.abs(y))
      if (p > this.peak) this.peak = p
      if (p * gn > 0.98) { gn = 0.98 / p; this.limited++ }
      L[i] = x * gn; if (R !== L) R[i] = y * gn
      gn += (1 - gn) * 2e-5   // ~1 s back to unity at 48 kHz
    }
    this.gain = gn
    const ms = Date.now() - t0
    if (ms > this.worst) this.worst = ms
    this.load += (ms / (n / sampleRate * 1000) - this.load) * 0.02
    return true
  }
}
registerProcessor('dussek', DussekProcessor)
