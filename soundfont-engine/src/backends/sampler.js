import { BaseBackend } from './base.js';
import { loadBank, samplerPath } from '../../../sampler/bank.js';

/**
 * Sampler backend: a recorded piano (sampler/sampler-core.js) in an AudioWorklet on the page's
 * AudioContext (sampler/worklet.js). `loadSoundFont('sampler:<folder>')` loads the bank whose
 * manifest.json is in that folder, such as `sampler:pianist/piano` (the Upright Piano KW,
 * FreePats, CC0): the samples are fetched and decoded on the main thread (sampler/bank.js) and
 * copied to the worklet. One piano plays every channel; program changes are ignored. CC 64
 * (continuous: half pedal), 67 (una corda), 7, 11, 120, 121, 123.
 *
 * Options beside BaseBackend's: `output`, an AudioNode to connect to instead of the destination.
 */
const PROCESSOR = 'sampler';
const registered = new WeakMap(); // AudioContext -> Promise (the module, once per context)

export class SamplerBackend extends BaseBackend {
  constructor(options = {}) {
    super(options);
    this._output = options.output || null;
    this._node = null;
    this._waits = [];
  }

  get capabilities() { return { sf3: true, controlChange: true, pitchBend: false }; }

  static get moduleUrl() { return new URL('../../../sampler/worklet.js', import.meta.url).href; }

  async _doInit() {
    const ctx = this.audioContext;
    if (!registered.has(ctx)) registered.set(ctx, ctx.audioWorklet.addModule(SamplerBackend.moduleUrl));
    await registered.get(ctx);
    this._node = new AudioWorkletNode(ctx, PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2] });
    this._node.connect(this._output || ctx.destination);
    await new Promise(resolve => {
      this._node.port.onmessage = ({ data: m }) => {
        if (m.op === 'ready') resolve();
        else { const w = this._waits.findIndex(x => x.op === m.op); if (w >= 0) this._waits.splice(w, 1)[0].resolve(m); }
      };
    });
  }

  _wait(op) { return new Promise(resolve => this._waits.push({ op, resolve })); }

  async _doLoadSoundFont() {}

  async loadSoundFont(path) {
    await this.init();
    if (this._activeFont === path) return;
    const dir = samplerPath(path);
    if (!dir) throw new Error(`not a sample bank: ${path} (sampler:<folder>)`);
    this.emit('loading', { path });
    try {
      const bank = await loadBank(dir, { onProgress: (done, total) => this.emit('progress', { path, done, total }) });
      const loaded = this._wait('loaded');
      // (copies: the page keeps its bank for another backend or the video export)
      this._node.port.postMessage({ op: 'bank', bank: { manifest: bank.manifest, files: [...bank.index.keys()], samples: bank.samples } });
      await loaded;
      this._activeFont = path;
      this.ready = true;
      this.emit('loaded', { path });
      this._flushPending();
    } catch (e) {
      this.emit('error', { path, error: e });
      throw e;
    }
  }

  /** { voices } from the audio thread. */
  stats() {
    if (!this._node) return Promise.resolve(null);
    const w = this._wait('stats'); this._node.port.postMessage({ op: 'stats' }); return w;
  }

  get node() { return this._node; }

  _post(op, a) { this._node?.port.postMessage({ op, a }); }
  _doNoteOn(midi, velocity, channel) { this._post('on', [channel, midi, Math.max(1, Math.min(127, Math.round(velocity * 127)))]); }
  _doNoteOff(midi, channel) { this._post('off', [channel, midi]); }
  _doProgramChange() {}
  _doControlChange(channel, controller, value) { this._post('cc', [channel, controller, value]); }
  _doPitchBend() {}
  _doAllNotesOff() { this._post('notesOff', []); }
  _doAllSoundOff() { this._post('soundOff', []); }
  _doDispose() { if (this._node) { this._post('soundOff', []); this._node.disconnect(); this._node.port.onmessage = null; this._node = null; } }
}

/** The sample banks a page's Sound menu lists, as [value, label]. */
export const SAMPLER_SOUNDS = [['sampler:pianist/piano', 'Upright Piano KW (samples, 3 MB)']];
