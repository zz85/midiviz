// The physical piano (physical-piano/) in the shape #022's SynthManager loads:
// ctx, loadSoundfont (a no-op: the instrument is the model), noteOn(midi, velocity 0..1,
// channel), noteOff, programChange, controlChange, pitchBend, allNotesOff, allSoundOff,
// resume. Dispatches the soundfont-loading / -loaded events the page listens for.
import { PhysicalPianoBackend } from './soundfont-engine/src/backends/physical-piano.js';

class PhysicalPiano {
  constructor() {
    this.ctx = null;
    this.backend = null;
    this.ready = false;
    this.activeFont = null;
  }

  _ensureContext() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.backend = new PhysicalPianoBackend({ audioContext: this.ctx });
    }
    return this.ctx;
  }

  async loadSoundfont(path) {
    this._ensureContext();
    window.dispatchEvent(new CustomEvent('soundfont-loading', { detail: { path } }));
    try {
      await this.backend.loadSoundFont(path);
      this.activeFont = path;
      this.ready = true;
      window.dispatchEvent(new CustomEvent('soundfont-loaded', { detail: { path } }));
    } catch (e) {
      window.dispatchEvent(new CustomEvent('soundfont-error', { detail: { path, error: e } }));
      throw e;
    }
  }

  async loadSoundfontStack(paths) { await this.loadSoundfont(paths[paths.length - 1] || 'physical-piano'); }

  noteOn(midi, velocity = 0.7, channel = 0) { this._ensureContext(); this.backend.noteOn(midi, velocity, channel); }
  noteOff(midi, channel = 0) { this.backend?.noteOff(midi, channel); }
  programChange() {}
  controlChange(channel, ctrl, value) { this.backend?.controlChange(channel, ctrl, value); }
  pitchBend(channel, value) { this.backend?.pitchBend(channel, value); }
  allNotesOff() { this.backend?.allNotesOff(); }
  allSoundOff() { this.backend?.allSoundOff(); }
  setParams(p) { this.backend?.setParams(p); }
  resume() { return this._ensureContext().resume(); }
}

window.PhysicalPiano = PhysicalPiano;
export { PhysicalPiano };
