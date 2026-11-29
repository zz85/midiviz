// AudioWorklet wrapper around the modal piano core.
import { PianoModel } from './piano-core.js';

class PianoProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.model = new PianoModel(sampleRate, options.processorOptions.data);
    // optional deterministic event script for offline rendering: [{t, type, midi?, vel?, params?}]
    this.events = (options.processorOptions.events || []).slice().sort((a, b) => a.t - b.t);
    this.timed = [];   // live-scheduled song events, in context seconds
    this.port.onmessage = ({ data }) => this.apply(data);
    this.sinceStats = 0;
  }

  apply(ev) {
    if (ev.type === 'params') this.model.setParams(ev.params);
    else if (ev.type === 'noteOn') this.model.noteOnMidi(ev.midi, ev.vel ?? 96);
    else if (ev.type === 'noteOff') this.model.noteOffMidi(ev.midi);
    else if (ev.type === 'sustain') this.model.setSustain(ev.on);
    // song playback: a batch of events timed in context seconds, and a stop
    else if (ev.type === 'schedule') { this.timed.push(...ev.events); this.timed.sort((a, b) => a.t - b.t); }
    else if (ev.type === 'allOff') {
      this.timed.length = 0;
      this.model.setSustain(false);
      for (const v of this.model.voices) v.released = true;
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0][0];
    while (this.events.length && this.events[0].t * sampleRate <= currentFrame + out.length) this.apply(this.events.shift());
    while (this.timed.length && this.timed[0].t * sampleRate <= currentFrame + out.length) this.apply(this.timed.shift());
    this.model.process(out, out.length);
    this.sinceStats += out.length;
    if (this.sinceStats >= sampleRate / 5) {
      this.sinceStats = 0;
      let parts = 0;
      for (const v of this.model.voices) parts += v.n;
      this.port.postMessage({ voices: this.model.voices.length, partials: parts });
    }
    return true;
  }
}

registerProcessor('modal-piano', PianoProcessor);
