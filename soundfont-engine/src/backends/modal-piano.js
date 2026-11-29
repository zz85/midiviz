import { BaseBackend } from './base.js';

/**
 * Modal Steinway backend: #057's modal piano (modal-piano/piano-core.js, per-note
 * partial sets fitted from a reference engine's NY Steinway D) in an AudioWorklet on
 * the page's AudioContext (modal-piano/worklet.js).
 *
 * No soundfont: `loadSoundFont` accepts any path and ignores it; the instrument's
 * data (data/steinway-d.json, ~150 kB) is fetched once at init. Program changes are
 * ignored. Takes every channel's notes as one piano; CC 64 is the sustain pedal
 * (on at 64 and above: the model's damper is on or off); CC 7 and 11 scale the
 * output through a GainNode; pitch bend isn't taken. The worklet is mono; it plays
 * to both channels.
 *
 * Options beside BaseBackend's: `output`, an AudioNode to connect to instead of the
 * destination; `params`, the model's parameters (piano-core.js), changed later with
 * setParams.
 */
const PROCESSOR = 'modal-piano';
const registered = new WeakMap(); // AudioContext -> Promise (the module, once per context)
let dataPromise = null;           // the instrument's data, fetched once a page

export class ModalPianoBackend extends BaseBackend {
  constructor(options = {}) {
    super(options);
    this._output = options.output || null;
    this._params = { ...(options.params || {}) };
    this._node = null;
    this._gain = null;
    this._volume = new Float32Array(16).fill(100 / 127);
    this._expression = new Float32Array(16).fill(1);
    this._lastStats = null;
  }

  get capabilities() {
    return { sf3: true, controlChange: true, pitchBend: false };
  }

  static get moduleUrl() { return new URL('../../../modal-piano/worklet.js', import.meta.url).href; }
  static get dataUrl() { return new URL('../../../modal-piano/data/steinway-d.json', import.meta.url).href; }

  async _doInit() {
    const ctx = this.audioContext;
    if (!registered.has(ctx)) registered.set(ctx, ctx.audioWorklet.addModule(ModalPianoBackend.moduleUrl));
    dataPromise ??= fetch(ModalPianoBackend.dataUrl).then(r => { if (!r.ok) throw new Error(`steinway-d.json: HTTP ${r.status}`); return r.json(); });
    const [data] = await Promise.all([dataPromise, registered.get(ctx)]);
    this._node = new AudioWorkletNode(ctx, PROCESSOR, { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { data, events: [] } });
    if (Object.keys(this._params).length) this._node.port.postMessage({ type: 'params', params: this._params });
    this._node.port.onmessage = e => { this._lastStats = e.data; };
    this._gain = ctx.createGain();
    this._gain.channelCount = 2; this._gain.channelCountMode = 'explicit';
    this._node.connect(this._gain).connect(this._output || ctx.destination);
    this.ready = true;
  }

  async _doLoadSoundFont(_path, _data) { /* no soundfont: the instrument is the fitted data */ }

  async loadSoundFont(path) {
    await this.init();
    this._activeFont = path;
    this.ready = true;
    this.emit('loaded', { path });
    this._flushPending();
  }

  setParams(params) {
    Object.assign(this._params, params);
    this._node?.port.postMessage({ type: 'params', params });
  }

  /** The worklet's latest { voices, partials }, posted five times a second. */
  stats() { return Promise.resolve(this._lastStats); }

  get node() { return this._node; }

  _post(m) { this._node?.port.postMessage(m); }
  _doNoteOn(midi, velocity) { this._post({ type: 'noteOn', midi, vel: Math.max(1, Math.min(127, Math.round(velocity * 127))) }); }
  _doNoteOff(midi) { this._post({ type: 'noteOff', midi }); }
  _doProgramChange() {}
  _doControlChange(channel, controller, value) {
    const ch = channel & 15;
    if (controller === 64) this._post({ type: 'sustain', on: value >= 64 });
    else if (controller === 7) { this._volume[ch] = value / 127; this._applyGain(); }
    else if (controller === 11) { this._expression[ch] = value / 127; this._applyGain(); }
    else if (controller === 120 || controller === 123) this._post({ type: 'allOff' });
    else if (controller === 121) { this._volume[ch] = 100 / 127; this._expression[ch] = 1; this._applyGain(); this._post({ type: 'sustain', on: false }); }
  }
  _applyGain() {
    // one piano for every channel: the loudest channel's volume and expression set the gain
    let g = 0; for (let c = 0; c < 16; c++) g = Math.max(g, this._volume[c] * this._expression[c]);
    if (this._gain) this._gain.gain.setTargetAtTime(g / (100 / 127), this.audioContext.currentTime, 0.02);
  }
  _doPitchBend() {}
  _doAllNotesOff() { this._post({ type: 'allOff' }); }
  _doAllSoundOff() { this._post({ type: 'allOff' }); }

  _doDispose() {
    if (this._node) { this._post({ type: 'allOff' }); this._node.disconnect(); this._node.port.onmessage = null; this._node = null; }
    if (this._gain) { this._gain.disconnect(); this._gain = null; }
  }
}
