import { BaseBackend } from './base.js';

/**
 * Physical piano backend: the modal-string piano of physical-piano/model.js in
 * an AudioWorklet on the page's AudioContext (physical-piano/worklet.js).
 *
 * No soundfont: `loadSoundFont` accepts any path and ignores it, so a page can
 * list it beside its soundfonts. Program changes are ignored (it is a piano).
 * Takes every channel's notes as one piano; CC 64 (sustain, continuous: half
 * pedal), 66 (sostenuto), 67 (una corda), 7, 11, 120, 121, 123 and pitch bend
 * (+-2 semitones).
 *
 * Options beside BaseBackend's: `output`, an AudioNode to connect to instead of
 * the destination; `params`, the model's parameters (see DEFAULTS in model.js),
 * changed later with setParams.
 */
const PROCESSOR = 'physical-piano';
const registered = new WeakMap(); // AudioContext -> Promise (the module, once per context)

export class PhysicalPianoBackend extends BaseBackend {
  constructor(options = {}) {
    super(options);
    this._output = options.output || null;
    this._params = { ...(options.params || {}) };
    this._node = null;
    this._statsWaits = [];
  }

  get capabilities() {
    return { sf3: true, controlChange: true, pitchBend: true };
  }

  /** The worklet module's URL (physical-piano/worklet.js beside the soundfont-engine folder). */
  static get moduleUrl() { return new URL('../../../physical-piano/worklet.js', import.meta.url).href; }

  async _doInit() {
    const ctx = this.audioContext;
    if (!registered.has(ctx)) registered.set(ctx, ctx.audioWorklet.addModule(PhysicalPianoBackend.moduleUrl));
    await registered.get(ctx);
    this._node = new AudioWorkletNode(ctx, PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { params: this._params } });
    this._node.connect(this._output || ctx.destination);
    await new Promise(resolve => {
      this._node.port.onmessage = e => {
        const m = e.data;
        if (m.op === 'ready') resolve();
        else if (m.op === 'stats') { const w = this._statsWaits.shift(); if (w) w(m); }
      };
    });
    this.ready = true;   // plays without a soundfont
  }

  async _doLoadSoundFont(_path, _data) { /* no soundfont: the instrument is the model */ }

  /** Override loadSoundFont so no file is fetched. */
  async loadSoundFont(path) {
    await this.init();
    this._activeFont = path;
    this.ready = true;
    this.emit('loaded', { path });
    this._flushPending();
  }

  /** Change model parameters live (see DEFAULTS in physical-piano/model.js). */
  setParams(params) {
    Object.assign(this._params, params);
    this._node?.port.postMessage({ op: 'params', params });
  }

  /** { struck, resonating, resonators, bursts, load } from the audio thread. */
  stats() {
    if (!this._node) return Promise.resolve(null);
    return new Promise(resolve => { this._statsWaits.push(resolve); this._node.port.postMessage({ op: 'stats' }); });
  }

  /** The worklet node, to insert effects after it. */
  get node() { return this._node; }

  _post(op, a) { this._node?.port.postMessage({ op, a }); }
  _doNoteOn(midi, velocity, channel) { this._post('on', [channel, midi, Math.max(1, Math.min(127, Math.round(velocity * 127)))]); }
  _doNoteOff(midi, channel) { this._post('off', [channel, midi]); }
  _doProgramChange() {}
  _doControlChange(channel, controller, value) { this._post('cc', [channel, controller, value]); }
  _doPitchBend(channel, value) { this._post('bend', [channel, value]); }
  _doAllNotesOff(channel) { this._post('notesOff', [channel ?? null]); }
  _doAllSoundOff() { this._post('soundOff', []); }

  _doDispose() {
    if (this._node) { this._post('soundOff', []); this._node.disconnect(); this._node.port.onmessage = null; this._node = null; }
  }
}
