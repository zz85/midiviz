// midiviz #059: Dussek's engine (dussek/wasm, a WebAssembly build of github.com/ccoors/dussek's
// Rust engine) driven from JavaScript. The same code runs in the AudioWorklet (worklet.js) and
// in Node (test/). No imports: the module is instantiated from its bytes.
export const BLOCK = 128
export const CONTROL = { sustain: 0, soft: 1, sostenuto: 2, bend: 3, mod: 4, pressure: 5 }
// (no TextEncoder / TextDecoder in an AudioWorkletGlobalScope)
function utf8(s) {
  const out = []
  for (const ch of String(s)) {
    const c = ch.codePointAt(0)
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63)
    else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63)
    else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63)
  }
  return new Uint8Array(out)
}
function fromUtf8(b) {
  let s = ''
  for (let i = 0; i < b.length;) {
    const c = b[i++]
    if (c < 0x80) s += String.fromCharCode(c)
    else if (c < 0xe0) s += String.fromCharCode((c & 31) << 6 | b[i++] & 63)
    else if (c < 0xf0) s += String.fromCharCode((c & 15) << 12 | (b[i++] & 63) << 6 | b[i++] & 63)
    else s += String.fromCodePoint((c & 7) << 18 | (b[i++] & 63) << 12 | (b[i++] & 63) << 6 | b[i++] & 63)
  }
  return s
}

export class DussekModule {
  /** @param {WebAssembly.Module} module */
  constructor(module) {
    this.x = new WebAssembly.Instance(module, {}).exports
  }
  get mem() { return this.x.memory.buffer }
  error() { return fromUtf8(new Uint8Array(this.mem, this.x.dk_error_ptr(), this.x.dk_error_len())) }
  /** bytes into the module's memory: [pointer, length], freed with free() */
  put(bytes) {
    const p = this.x.dk_alloc(bytes.length)
    new Uint8Array(this.mem, p, bytes.length).set(bytes)
    return [p, bytes.length]
  }
  free([p, n]) { this.x.dk_free(p, n) }
  text(s) { return this.put(utf8(s || '')) }

  /** A copy of the whole module memory: with the engine pointer `create` gave, everything a fresh
   * instance of the same module needs to go on with that engine (restore). Call it between calls. */
  snapshot() { return new Uint8Array(this.mem).slice() }

  /** The engine at `p` of a snapshot this instance's memory was restored from (Restore). */
  attach(p, maxFrames = BLOCK) { return new DussekEngine(this, p, maxFrames) }

  /** An engine for an instrument's instrument.json and data.bin (Uint8Arrays). Throws the engine's message. */
  create(json, data, sampleRate, tuning = '', maxFrames = BLOCK) {
    const j = this.put(json), d = this.put(data), t = this.text(tuning)
    try {
      const p = this.x.dk_create(j[0], j[1], d[0], d[1], sampleRate, t[0], t[1], maxFrames)
      if (!p) throw new Error(this.error())
      return new DussekEngine(this, p, maxFrames)
    } finally { this.free(j); this.free(d); this.free(t) }
  }
}

export class DussekEngine {
  constructor(mod, p, maxFrames) {
    this.m = mod; this.x = mod.x; this.p = p; this.maxFrames = maxFrames
    this._stats = this.x.dk_alloc(12)
  }
  /** live parameters: { room: 0.5, volume: 1, ... } or midi2wav's --param text */
  setParams(params) {
    const s = typeof params === 'string' ? params : Object.entries(params).map(([k, v]) => `${k}=${+v}`).join(',')
    if (!s) return
    const t = this.m.text(s)
    try { if (!this.x.dk_set_params(this.p, t[0], t[1])) throw new Error(this.m.error()) } finally { this.m.free(t) }
  }
  /** this (fresh) engine takes over the sounding strings of `old` (the same instrument) */
  adopt(old) { return !!this.x.dk_adopt(this.p, old.p) }
  noteOn(frame, key, velocity) { this.x.dk_note_on(this.p, frame, key, velocity) }
  noteOff(frame, key, velocity = 0) { this.x.dk_note_off(this.p, frame, key, velocity) }
  control(frame, what, value) { this.x.dk_control(this.p, frame, what, value) }
  allKeysUp() { this.x.dk_all_keys_up(this.p) }
  silence() { this.x.dk_silence(this.p) }
  /** renders `frames` and answers [left, right] (views into the module's memory, valid until the next call) */
  process(frames = BLOCK) {
    this.x.dk_process(this.p, frames, false)
    const buf = this.m.mem
    return [new Float32Array(buf, this.x.dk_left(this.p), frames), new Float32Array(buf, this.x.dk_right(this.p), frames)]
  }
  stats() {
    this.x.dk_stats(this.p, this._stats)
    const s = new Uint32Array(this.m.mem, this._stats, 3)
    return { voices: s[0], modes: s[1], latency: s[2] }
  }
  destroy() { this.x.dk_free(this._stats, 12); this.x.dk_destroy(this.p); this.p = 0 }
}

/**
 * Restores a snapshot (DussekModule.snapshot) into a fresh instance of the same module, a slice at
 * a time, so an audio thread can spread the copy over its blocks: `step(bytes)` grows and copies
 * at most `bytes` and answers true once all of it is in. The instance's own data segments are
 * written at instantiation; the snapshot then overwrites the whole memory, the allocator's state
 * and every static with it. Its only mutable global, the stack pointer, is back at its initial
 * value between calls, so the instance is then the one the snapshot was taken from.
 */
export class Restore {
  constructor(module, bytes) {
    this.mod = new DussekModule(module)
    this.bytes = bytes; this.done = 0
  }
  step(max = 2 << 20) {
    const mem = this.mod.x.memory, n = this.bytes.length
    const end = Math.min(n, this.done + max)
    const have = mem.buffer.byteLength
    if (have < end) mem.grow(Math.ceil((end - have) / 65536))
    // (a page of zeros needs no copy: a fresh memory is zero above its data)
    new Uint8Array(mem.buffer, this.done, end - this.done).set(this.bytes.subarray(this.done, end))
    this.done = end
    return end >= n
  }
}
