import { BaseBackend } from './base.js';

/**
 * Dussek backend: #059, the real-time engine of Dussek (github.com/ccoors/dussek, AGPL-3.0)
 * built to WebAssembly (dussek/dussek.wasm), in an AudioWorklet on the page's AudioContext
 * (dussek/worklet.js). Its instruments are physical models fitted from free recordings: nine
 * grands, four uprights, six harpsichords, a clavichord, harps, guitars, zithers, mallets and
 * thumb pianos (dussek/instruments/index.json), each 0.4-1.1 MB, under CC BY or CC BY-SA 4.0.
 *
 * `loadSoundFont(path)` takes an instrument as `dussek:<id>`, such as `dussek:grand_a` (or just
 * `dussek`, Grand A); a path of another form is refused. Loading builds the instrument on the
 * audio thread, 1-4 s, while the output is silent. Program changes are ignored: one instrument
 * plays every channel. CC 64 (sustain, continuous: half pedal), 66 (sostenuto), 67 (soft), 1
 * (the clavichord's bebung), 7, 11, 120, 121, 123 and pitch bend are taken.
 *
 * Options beside BaseBackend's: `output`, an AudioNode to connect to instead of the destination;
 * `params`, the engine's live parameters ({ room: 1, volume: 1, knock: 1, sympathetic: 1, ... },
 * as Dussek's midi2wav --param takes them), changed later with setParams; `tuning`, its tuning
 * (midi2wav's --tuning text, such as `a4=442,mic=2`), changed later with setTuning.
 */
const PROCESSOR = 'dussek';
const registered = new WeakMap(); // AudioContext -> Promise (the worklet module, once per context)
let wasmPromise = null;           // the module's bytes, fetched once a page
const filesCache = new Map();     // id -> Promise<[json, data]>

const base = new URL('../../../dussek/', import.meta.url);

export function dussekInstrumentId(path) {
  if (path === 'dussek' || path == null) return 'grand_a';
  const m = /^dussek:([a-z0-9_]+)$/.exec(String(path));
  return m ? m[1] : null;
}

/** The instruments, from dussek/instruments/index.json: [{ id, name, group, bytes, license, mallets? }]. */
export async function dussekInstruments() {
  const r = await fetch(new URL('instruments/index.json', base));
  if (!r.ok) throw new Error(`dussek/instruments/index.json: HTTP ${r.status}`);
  return (await r.json()).instruments;
}

function fetchBytes(url) {
  return fetch(url).then(r => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.arrayBuffer(); });
}

export function dussekFiles(id) {
  if (!filesCache.has(id)) {
    const p = Promise.all(['instrument.json', 'data.bin'].map(f => fetchBytes(new URL(`instruments/${id}/${f}`, base))));
    p.catch(() => filesCache.delete(id));
    filesCache.set(id, p);
  }
  return filesCache.get(id);
}

export class DussekBackend extends BaseBackend {
  constructor(options = {}) {
    super(options);
    this._output = options.output || null;
    this._params = { ...(options.params || {}) };
    this._tuning = options.tuning || '';
    this._node = null;
    this._waits = new Map();   // op -> [resolve, reject][]
    this.instrument = null;
    (globalThis.__dussekBackends ??= []).push(this);   // (for tests: dussek/test/integration.mjs)
  }

  get capabilities() {
    return { sf3: true, controlChange: true, pitchBend: true };
  }

  static get moduleUrl() { return new URL('worklet.js', base).href; }
  static get wasmUrl() { return new URL('dussek.wasm', base).href; }

  _wait(op) {
    return new Promise((resolve, reject) => { if (!this._waits.has(op)) this._waits.set(op, []); this._waits.get(op).push([resolve, reject]); });
  }

  _answer(op, value, error) {
    const w = this._waits.get(op)?.shift();
    if (w) error ? w[1](error) : w[0](value);
  }

  async _doInit() {
    const ctx = this.audioContext;
    if (!registered.has(ctx)) registered.set(ctx, ctx.audioWorklet.addModule(DussekBackend.moduleUrl));
    // the module's bytes: Chrome drops a WebAssembly.Module posted to an AudioWorklet without an
    // error, so the worklet compiles the bytes itself
    wasmPromise ??= fetchBytes(DussekBackend.wasmUrl);
    const [bytes] = await Promise.all([wasmPromise, registered.get(ctx)]);
    this._node = new AudioWorkletNode(ctx, PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2] });
    this._node.port.onmessage = e => {
      const m = e.data;
      if (globalThis.DUSSEK_DEBUG) console.log('[dussek]', m.op, m.message || '');
      if (m.op === 'error') { this._answer('loaded', null, new Error(m.message)); this._answer('retuned', null, new Error(m.message)); this.emit('error', { error: new Error(m.message) }); }
      else this._answer(m.op, m);
    };
    this._node.connect(this._output || ctx.destination);
    const ready = this._wait('ready');
    this._node.port.postMessage({ op: 'wasm', bytes: bytes.slice(0) });
    await ready;
  }

  async _doLoadSoundFont() { /* loadSoundFont is overridden */ }

  /** `dussek:<id>`: fetch the instrument's files and build it in the worklet. */
  async loadSoundFont(path) {
    await this.init();
    const id = dussekInstrumentId(path);
    if (!id) throw new Error(`Dussek takes an instrument as dussek:<id>, not ${path}`);
    if (this._activeFont === path) return;
    this.emit('loading', { path });
    try {
      const [json, data] = await dussekFiles(id);
      if (!this._node) return;   // disposed while it fetched
      const loaded = this._wait('loaded');
      // copies, so the cache keeps its buffers
      this._node.port.postMessage({ op: 'load', id, json: json.slice(0), data: data.slice(0), tuning: this._tuning, params: this._params });
      const m = await loaded;
      this.instrument = id;
      this.loadMs = m.ms;
      this._activeFont = path;
      this.ready = true;
      this.emit('loaded', { path });
      this._flushPending();
    } catch (e) {
      this.emit('error', { path, error: e });
      throw e;
    }
  }

  /** Live parameters ({ room, volume, knock, release, pedal, sympathetic, hardness, motor, mallet, stops, ... }). */
  setParams(params) {
    Object.assign(this._params, params);
    this._node?.port.postMessage({ op: 'params', params });
  }

  /** A new tuning (midi2wav's --tuning text): a new engine takes over the sounding strings. */
  async setTuning(tuning) {
    this._tuning = tuning || '';
    if (!this._node || !this.instrument) return;
    const done = this._wait('retuned');
    this._node.port.postMessage({ op: 'tuning', tuning: this._tuning });
    await done;
  }

  /** { voices, modes, latency, load, peak, limited } from the audio thread. */
  stats() {
    if (!this._node) return Promise.resolve(null);
    const w = this._wait('stats');
    this._node.port.postMessage({ op: 'stats' });
    return w;
  }

  /** The worklet node, to insert effects after it. */
  get node() { return this._node; }

  _post(op, a) { this._node?.port.postMessage({ op, a }); }
  _doNoteOn(midi, velocity, channel) { this._post('on', [channel, midi, Math.max(1, Math.min(127, Math.round(velocity * 127)))]); }
  _doNoteOff(midi, channel) { this._post('off', [channel, midi, 0]); }
  _doProgramChange() {}
  _doControlChange(channel, controller, value) { this._post('cc', [channel, controller, value]); }
  _doPitchBend(channel, value) { this._post('bend', [channel, value]); }
  _doAllNotesOff() { this._post('notesOff', []); }
  _doAllSoundOff() { this._post('soundOff', []); }

  _doDispose() {
    if (this._node) { this._post('soundOff', []); this._node.disconnect(); this._node.port.onmessage = null; this._node = null; }
  }
}
