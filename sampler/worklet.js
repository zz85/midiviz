// AudioWorklet processor for the sampled piano: sampler/sampler-core.js on the audio thread.
// Messages in: { op: 'bank', bank: { manifest, files, samples } } (the samples copied over),
//   { op: 'on', a: [ch, key, vel] } { op: 'off', a: [ch, key] } { op: 'cc', a: [ch, cc, value] }
//   { op: 'notesOff' } { op: 'soundOff' } { op: 'stats' }
// Messages out: { op: 'ready' }, { op: 'loaded' } once a bank is in, { op: 'stats', voices }.
import { SamplerCore, softLimit } from './sampler-core.js'

class SamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.core = new SamplerCore(sampleRate, null)
    this.port.onmessage = ({ data: m }) => {
      const s = this.core, a = m.a || []
      switch (m.op) {
        case 'bank': s.setBank({ manifest: m.bank.manifest, index: new Map(m.bank.files.map((f, i) => [f, i])), samples: m.bank.samples }); this.port.postMessage({ op: 'loaded' }); break
        case 'on': s.noteOn(a[1], a[2]); break
        case 'off': s.noteOff(a[1]); break
        case 'cc': s.controlChange(a[1], a[2]); break
        case 'notesOff': s.down.fill(0); break
        case 'soundOff': s.allSoundOff(); break
        case 'stats': this.port.postMessage({ op: 'stats', ...s.stats() }); break
      }
    }
    this.port.postMessage({ op: 'ready' })
  }
  process(_in, outputs) {
    const o = outputs[0]
    this.core.render(o[0], o[1] || o[0], o[0].length)
    softLimit(o[0], o[1] || o[0], o[0].length)
    return true
  }
}
registerProcessor('sampler', SamplerProcessor)
