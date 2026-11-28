// AudioWorklet processor for the physical piano: the PianoModel on the audio
// thread, driven by MIDI-like messages on the port.
//
// Messages in: { op: 'on', a: [ch, key, vel] } { op: 'off', a: [ch, key] }
//   { op: 'cc', a: [ch, cc, value] } { op: 'bend', a: [ch, value14] } { op: 'prog', a: [ch, prog] }
//   { op: 'notesOff', a: [ch | null] } { op: 'soundOff', a: [] } { op: 'params', params: {...} }
//   { op: 'stats' } -> posts { op: 'stats', ...model.stats(), load, shed } (load: the share of the block's budget the last blocks took; shed: 0-2, what the load governor has turned off)
// Messages out: { op: 'ready' } once the model is built.
//
// processorOptions: { params, seed, events: [{ t, type, key, vel, cc, value, ch }] }
// (events: a deterministic script for an OfflineAudioContext render).
import { PianoModel } from './model.js'

class PhysicalPianoProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const po = options?.processorOptions || {}
    this.model = new PianoModel(sampleRate, { ...(po.params || {}), warm: false }, po.seed ?? 1234)
    this.warming = true   // the warm-up runs a slice (one key) a block over the first 88 blocks (235 ms)
    this.queue = []
    this.events = (po.events || []).slice().sort((a, b) => a.t - b.t)
    this.load = 0
    this.shed = 0; this.sinceShed = 0; this.bank0 = this.model.params.resonanceBank; this.maxVoices0 = this.model.params.maxVoices
    this.port.onmessage = e => {
      const m = e.data
      if (m.op === 'params') { this.model.setParams(m.params); if ('resonanceBank' in m.params) this.bank0 = m.params.resonanceBank; if ('maxVoices' in m.params) this.maxVoices0 = m.params.maxVoices }
      else if (m.op === 'stats') this.port.postMessage({ op: 'stats', ...this.model.stats(), load: this.load, shed: this.shed })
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
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()   // (headless Chromium's worklet has no performance; Date.now is coarse but keeps the governor awake)
    if (this.warming) { this.warming = this.model.warmStep(); L.fill(0); R.fill(0); return true }   // (messages wait in the queue)
    for (const m of this.queue) this.apply(m)
    this.queue.length = 0
    while (this.events.length && this.events[0].t * sampleRate <= currentFrame) this.applyEvent(this.events.shift())
    this.model.process(L, R, L.length)
    {
      const dt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, budget = 1000 * L.length / sampleRate
      this.load = 0.9 * this.load + 0.1 * (dt / budget)
      // Load governor: a block past 70% of the budget on the audio thread means dropouts
      // soon (the browser stops the output rather than glitching for long), so shed: first
      // the resonance bank (the 88 idle strings under the pedal), then struck voices down
      // to 24; restore a step each 2 s the load stays under 35%.
      if (this.load > 0.7 && this.shed < 2) { this.shed++; this.model.setParams(this.shed === 1 ? { resonanceBank: false } : { maxVoices: 24 }); this.sinceShed = 0 }
      else if (this.shed > 0 && this.load < 0.35 && ++this.sinceShed > 2 * sampleRate / L.length) { this.model.setParams(this.shed === 2 ? { maxVoices: this.maxVoices0 } : { resonanceBank: this.bank0 }); this.shed--; this.sinceShed = 0 }
    }
    return true
  }
}

registerProcessor('physical-piano', PhysicalPianoProcessor)
