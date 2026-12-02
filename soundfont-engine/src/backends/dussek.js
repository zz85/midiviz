import { BaseBackend } from './base.js';

/**
 * Dussek backend: #059, the real-time engine of Dussek (github.com/ccoors/dussek, AGPL-3.0)
 * built to WebAssembly (dussek/dussek.wasm), in an AudioWorklet on the page's AudioContext
 * (dussek/worklet.js). Its instruments are physical models fitted from free recordings: nine
 * grands, four uprights, six harpsichords, a clavichord, harps, guitars, zithers, mallets and
 * thumb pianos (dussek/instruments/index.json), each 0.4-1.1 MB, under CC BY or CC BY-SA 4.0.
 *
 * `loadSoundFont(path)` takes an instrument as `dussek:<id>`, such as `dussek:grand_a` (or just
 * `dussek`, Grand A); a path of another form is refused. A worker builds it (dussek/build-worker.js,
 * 1-6 s), and the worklet restores the build's memory a slice per block while the instrument
 * before it goes on playing, which then rings out (dussek/worklet.js). Without workers it is built
 * on the audio thread, silent meanwhile. Program changes are ignored: one instrument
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

/**
 * The Dussek instruments a page's Sound menu lists, as [value, label]: every grand and upright, the
 * harpsichords B and E and the clavichord (dussek/instruments/index.json has the rest). The
 * engine is 1.6 MB once; each instrument 0.7-1.1 MB.
 */
export const DUSSEK_SOUNDS = [
  ...'ABCDEFGHI'.split('').map(l => [`dussek:grand_${l.toLowerCase()}`, `Dussek Grand ${l} (#059)`]),
  ...'ABCD'.split('').map(l => [`dussek:upright_${l.toLowerCase()}`, `Dussek Upright ${l} (#059)`]),
  ['dussek:flemish', 'Dussek Harpsichord B (#059, three registers)'],
  ['dussek:harpsichord_e', 'Dussek Harpsichord E (#059)'],
  ['dussek:clavichord', 'Dussek Clavichord (#059)'],
];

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
    this._calls = new Map();   // a build's number -> [resolve, reject], answered by the worker, then the worklet
    this._seq = 0;
    this._worker = null;       // dussek/build-worker.js, made at the first build (null: none could be made)
    this._wasmSent = false;
    this.instrument = null;
    (globalThis.__dussekBackends ??= []).push(this);   // (for tests: dussek/test/integration.mjs)
  }

  get capabilities() {
    return { sf3: true, controlChange: true, pitchBend: true };
  }

  static get moduleUrl() { return new URL('worklet.js', base).href; }
  static get workerUrl() { return new URL('build-worker.js', base).href; }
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
    this._wasmBytes = bytes;
    this._node = new AudioWorkletNode(ctx, PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2] });
    this._node.port.onmessage = e => {
      const m = e.data;
      if (globalThis.DUSSEK_DEBUG) console.log('[dussek]', m.op, m.message || '');
      if ((m.op === 'loaded' || m.op === 'retuned' || m.op === 'error') && this._calls.has(m.id)) {
        const [res, rej] = this._calls.get(m.id); this._calls.delete(m.id);
        return m.op === 'error' ? rej(new Error(m.message)) : res(m);
      }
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
      this._loading = (this._loading || 0) + 1;
      const tuned = this._tuning;
      let m;
      try { m = await this._build('load', json, data); } finally { this._loading--; }
      if (!m) return;
      this.instrument = id;
      this.loadMs = (this._worker ? this.buildMs || 0 : 0) + m.ms;   // (the worker's build, then the worklet's restore)
      this.restoreMs = m.ms;
      this._activeFont = path;
      this.ready = true;
      this.emit('loaded', { path });
      this._flushPending();
      if (this._tuning !== tuned) this.setTuning(this._tuning);   // (changed while it built)
    } catch (e) {
      this.emit('error', { path, error: e });
      throw e;
    }
  }

  /** The worker, made once; null where the page can't make one (then the worklet builds). */
  _getWorker() {
    if (this._worker === null && !this._noWorker) {
      try {
        this._worker = new Worker(DussekBackend.workerUrl, { type: 'module' });
        this._worker.onmessage = ({ data: m }) => {
          const call = this._calls.get(m.id);
          if (!call) return;
          if (m.op === 'error') { this._calls.delete(m.id); return call[1](new Error(m.message)); }
          // the snapshot goes on to the worklet, which answers this call once it plays it
          this._node?.port.postMessage({ op: 'built', id: m.id, kind: m.kind, ptr: m.ptr, memory: m.memory, params: this._params }, [m.memory]);
          this.buildMs = m.ms;
        };
        this._worker.onerror = e => { for (const [, [, rej]] of this._calls) rej(new Error('build worker: ' + (e.message || 'failed'))); this._calls.clear(); };
      } catch { this._noWorker = true; this._worker = null; }
    }
    return this._worker;
  }

  /** Build an engine for `kind` ('load' or 'tuning') of the instrument's files: answers the worklet's message once it plays it. */
  _build(kind, json, data) {
    const id = ++this._seq;
    const done = new Promise((res, rej) => this._calls.set(id, [res, rej]));
    const w = this._getWorker();
    // copies, so the cache keeps its buffers
    if (w) {
      w.postMessage({ op: 'build', id, kind, json: json.slice(0), data: data.slice(0), sampleRate: this.audioContext.sampleRate, tuning: this._tuning, wasm: this._wasmSent ? undefined : this._wasmBytes.slice(0) });
      this._wasmSent = true;
    } else if (kind === 'load') {
      this._node.port.postMessage({ op: 'load', id, json: json.slice(0), data: data.slice(0), tuning: this._tuning, params: this._params });
    } else {
      this._node.port.postMessage({ op: 'tuning', id, tuning: this._tuning });
    }
    return done;
  }

  /** Live parameters ({ room, volume, knock, release, pedal, sympathetic, hardness, motor, mallet, stops, ... }). */
  setParams(params) {
    Object.assign(this._params, params);
    this._node?.port.postMessage({ op: 'params', params });
  }

  /** A new tuning (midi2wav's --tuning text): a new engine takes over the sounding strings. */
  async setTuning(tuning) {
    this._tuning = tuning || '';
    // (no instrument yet, or one loading: the load's build takes the tuning)
    if (!this._node || !this.instrument || this._loading) return;
    const [json, data] = await dussekFiles(this.instrument);
    await this._build('tuning', json, data);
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
    this._worker?.terminate(); this._worker = null; this._noWorker = true;
    for (const [, [res]] of this._calls) res(null); this._calls.clear();   // (a build no one waits for now)
    if (this._node) { this._post('soundOff', []); this._node.disconnect(); this._node.port.onmessage = null; this._node = null; }
  }
}
