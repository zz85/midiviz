// AudioWorklet processor for the physical piano: the PianoModel on the audio
// thread, driven by MIDI-like messages on the port.
//
// Messages in: { op: 'on', a: [ch, key, vel] } { op: 'off', a: [ch, key] }
//   { op: 'cc', a: [ch, cc, value] } { op: 'bend', a: [ch, value14] } { op: 'prog', a: [ch, prog] }
//   { op: 'notesOff', a: [ch | null] } { op: 'soundOff', a: [] } { op: 'params', params: {...} }
//   { op: 'stats' } -> posts { op: 'stats', ...model.stats(), load }
// Messages out: { op: 'ready' } once the model is built.
//
// processorOptions: { params, seed, events: [{ t, type, key, vel, cc, value, ch }] }
// (events: a deterministic script for an OfflineAudioContext render).
import { PianoModel } from './model.js'

class PhysicalPianoProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const po = options?.processorOptions || {}
    this.model = new PianoModel(sampleRate, po.params || {}, po.seed ?? 1234)
    this.queue = []
    this.events = (po.events || []).slice().sort((a, b) => a.t - b.t)
    this.load = 0
    this.port.onmessage = e => {
      const m = e.data
      if (m.op === 'params') this.model.setParams(m.params)
      else if (m.op === 'stats') this.port.postMessage({ op: 'stats', ...this.model.stats(), load: this.load })
      else this.queue.push(m)
    }
    this.port.postMessage({ op: 'ready' })
  }

  apply(m) {
    const s = this.model, a = m.a || []
    switch (m.op) {
      case 'on': s.noteOn(a[0], a[1], a[2]); break
      case 'off': s.noteOff(a[0], a[1]); break
      case 'cc': s.controlChange(a[0], a[1], a[2]); break
      case 'bend': s.pitchBend(a[0], a[1]); break
      case 'prog': break
      case 'notesOff': s.allNotesOff(a[0] ?? null); break
      case 'soundOff': s.allSoundOff(null); break
    }
  }

  applyEvent(e) {
    const s = this.model, ch = e.ch || 0
    if (e.type === 'on') s.noteOn(ch, e.key, e.vel ?? 80)
    else if (e.type === 'off') s.noteOff(ch, e.key)
    else if (e.type === 'cc') s.controlChange(ch, e.cc, e.value)
    else if (e.type === 'bend') s.pitchBend(ch, e.value)
  }

  process(_inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || L
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0
    for (const m of this.queue) this.apply(m)
    this.queue.length = 0
    while (this.events.length && this.events[0].t * sampleRate <= currentFrame) this.applyEvent(this.events.shift())
    this.model.process(L, R, L.length)
    if (t0) { const dt = performance.now() - t0; this.load = 0.9 * this.load + 0.1 * (dt / (1000 * L.length / sampleRate)) } else this.load = -1   // (no clock on this audio thread)
    return true
  }
}

registerProcessor('physical-piano', PhysicalPianoProcessor)
