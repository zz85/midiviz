import { BaseBackend } from './base.js';

/**
 * OxiSynth backend - Rust-based SoundFont2 synthesizer compiled to WASM.
 * Supports SF2 natively. SF3 is auto-converted via spessasynth_core (handled by BaseBackend).
 *
 * Features: noteOn, noteOff, programChange, controlChange, pitchBend, allNotesOff, allSoundOff
 */
// OxiSynth plays through an AudioContext its WASM builds and owns, which closes as the synth is
// freed, and wasm-bindgen frees a synth once its JS object is garbage collected. A page that
// wraps that context (concertstage/acoustics.js makes it the hall, #030, #032, #045) and switches
// to a worklet model (#056, #057, #059) plays the model in it: dropping the synth closed the hall
// some seconds later. So a disposed synth is silenced and kept, with its soundfonts, and the next
// OxiSynth backend of the page (same vendor path) takes it again.
const idle = new Map(); // vendorPath -> [{ synth, OxiSynth, fonts }]

export class OxiSynthBackend extends BaseBackend {
  constructor(options = {}) {
    super(options);
    this._synth = null;
    this._OxiSynth = null;
  }

  get capabilities() {
    return { sf3: false, controlChange: true, pitchBend: true };
  }

  async _doInit() {
    const modulePath = `${this.vendorPath}/oxisynth/oxisynth.js`;
    const kept = idle.get(this.vendorPath)?.pop();
    if (kept) {
      this._disposed = false;
      this._OxiSynth = kept.OxiSynth;
      this._synth = kept.synth;
      this._fontIndex = kept.fonts;
      return;
    }
    const mod = await import(modulePath);
    await mod.default(); // Initialize WASM
    this._OxiSynth = mod.OxiSynth;
    this._synth = new this._OxiSynth(this.audioContext.sampleRate || 44100);
    if (this._disposed) this._doDispose();   // (disposed while its WASM loaded: kept all the same)
  }

  async _doLoadSoundFont(path, data) {
    if (!this._synth) return;   // disposed while it fetched
    let idx = this._fontIndex.get(path);
    if (idx === undefined) {
      idx = this._synth.add_soundfont(data);
      this._fontIndex.set(path, idx);
    } else {
      this._synth.select_soundfont(idx);
    }
  }

  _doNoteOn(midi, velocity, channel) {
    this._synth.note_on(channel, midi, Math.round(velocity * 127));
  }

  _doNoteOff(midi, channel) {
    this._synth.note_off(channel, midi);
  }

  _doProgramChange(channel, program) {
    this._synth.program_change(channel, program);
  }

  _doControlChange(channel, controller, value) {
    this._synth.control_change(channel, controller, value);
  }

  _doPitchBend(channel, value) {
    this._synth.pitch_bend(channel, value);
  }

  _doAllNotesOff(channel) {
    if (channel === undefined) {
      for (let ch = 0; ch < 16; ch++) this._synth.all_notes_off(ch);
    } else {
      this._synth.all_notes_off(channel);
    }
  }

  _doAllSoundOff() {
    for (let ch = 0; ch < 16; ch++) this._synth.all_sound_off(ch);
  }

  _doDispose() {
    if (this._synth) {
      for (let ch = 0; ch < 16; ch++) { this._synth.all_sound_off(ch); this._synth.control_change(ch, 64, 0); }
      if (!idle.has(this.vendorPath)) idle.set(this.vendorPath, []);
      idle.get(this.vendorPath).push({ synth: this._synth, OxiSynth: this._OxiSynth, fonts: new Map(this._fontIndex) });
    }
    this._synth = null;
    this._OxiSynth = null;
    this._disposed = true;
  }
}
