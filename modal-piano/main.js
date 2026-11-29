// UI + audio graph: modal piano worklet → optional room (ConvolverNode) → out.

const PARAMS = [
  // id, label, min, max, step, default
  ['volume', 'Volume', 0, 1, 0.01, 0.4],
  ['brightness', 'Brightness (dB/oct tilt)', -3, 3, 0.05, 0],
  ['attackNoise', 'Attack noise (hammer thump)', 0, 2, 0.01, 1],
];

export const PRESETS = {
  'NY Steinway D (fitted)': { params: { volume: 0.4, brightness: 0, attackNoise: 1 }, roomMix: 0.12, rt60: 1.6 },
  'Soft & dark': { params: { volume: 0.35, brightness: -1.5, attackNoise: 0.6 }, roomMix: 0.2, rt60: 2.0 },
  'Bright & close': { params: { volume: 0.45, brightness: 1.5, attackNoise: 1.3 }, roomMix: 0.05, rt60: 1.2 },
  'Pure modal (analysis)': { params: { volume: 0.4, brightness: 0, attackNoise: 0 }, roomMix: 0, rt60: 1.0 },
  // Sombre-style (measured on the real engine): compressed dynamics, softer hammer = darker
  // excitation, slight low-mid lift — approximated here with tilt + reduced thump
  'Sombre': { params: { volume: 0.42, brightness: -2.2, attackNoise: 0.45 }, roomMix: 0.18, rt60: 2.0 },
};

let ctx, node, room, roomGain, dryGain, analyser, dataJson;
let sustainOn = false;
const held = new Set();
const lit = new Set();        // keys shown pressed on the canvas
let songEvents = [], songAt = 0, songTimer = 0;   // scheduled song, mirrored to the UI

// Synthetic hall IR (same recipe as the SWAM app): decorrelated noise, freq-dependent decay.
function makeHallIR(ac, rt60 = 1.6, predelayMs = 10) {
  const fs = ac.sampleRate, n = Math.floor(fs * Math.min(5, rt60 * 1.2));
  const buf = ac.createBuffer(2, n, fs);
  const pre = Math.floor((predelayMs / 1000) * fs);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / fs;
      const decay = Math.exp((-6.91 * t) / rt60);
      const damp = 0.2 + 0.75 * Math.min(1, t / rt60);
      lp = lp + (Math.random() * 2 - 1 - lp) * (1 - damp);
      d[i] = lp * decay;
    }
  }
  return buf;
}

export async function buildGraph(ac, { events = null, roomMix = 0.12, rt60 = 1.6 } = {}) {
  await ac.audioWorklet.addModule(new URL('worklet.js', import.meta.url));
  if (!dataJson) dataJson = await (await fetch(new URL('data/steinway-d.json', import.meta.url))).json();
  const g = {};
  g.node = new AudioWorkletNode(ac, 'modal-piano', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { data: dataJson, events } });
  g.room = new ConvolverNode(ac, { buffer: makeHallIR(ac, rt60), disableNormalization: false });
  g.roomGain = new GainNode(ac, { gain: roomMix });
  g.dryGain = new GainNode(ac, { gain: 1 });
  g.out = new GainNode(ac, { gain: 1 });
  g.node.connect(g.dryGain).connect(g.out);
  g.node.connect(g.room).connect(g.roomGain).connect(g.out);
  return g;
}

function setSlider(id, v) {
  const el = document.getElementById(id);
  el.value = String(v);
  el.dispatchEvent(new Event('input'));
}

function sendParams() {
  if (!node) return;
  const params = {};
  for (const [id] of PARAMS) params[id] = parseFloat(document.getElementById(id).value);
  node.port.postMessage({ type: 'params', params });
}

function noteOn(midi, vel) {
  node?.port.postMessage({ type: 'noteOn', midi, vel });
  lit.add(midi); drawKeys();
  document.getElementById('note').textContent = `MIDI ${midi} vel ${vel}`;
}
function noteOff(midi) { node?.port.postMessage({ type: 'noteOff', midi }); lit.delete(midi); drawKeys(); }
function setSustain(on) { sustainOn = on; node?.port.postMessage({ type: 'sustain', on }); document.getElementById('sus').textContent = on ? 'ON' : 'off'; }

async function applyPreset(name) {
  const p = PRESETS[name];
  for (const [id, v] of Object.entries(p.params)) setSlider(id, v);
  document.getElementById('roomMix').value = p.roomMix;
  document.getElementById('rt60').value = p.rt60;
  if (ctx) { roomGain.gain.value = p.roomMix; room.buffer = makeHallIR(ctx, p.rt60); }
}

async function start() {
  if (ctx) return;
  ctx = new AudioContext({ latencyHint: 'interactive' });
  const g = await buildGraph(ctx, {
    roomMix: parseFloat(document.getElementById('roomMix').value),
    rt60: parseFloat(document.getElementById('rt60').value),
  });
  ({ node, room, roomGain, dryGain } = g);
  analyser = new AnalyserNode(ctx, { fftSize: 4096 });
  g.out.connect(ctx.destination);
  g.out.connect(analyser);
  node.port.onmessage = ({ data }) => {
    document.getElementById('stats').textContent = `${data.voices} voices · ${data.partials} partials`;
  };
  sendParams();
  draw();
  const btn = document.getElementById('start');
  btn.disabled = true; btn.textContent = 'Running';
  const play = document.getElementById('play');
  if (play) play.disabled = false;
}

const KEYMAP = 'awsedftgyhujkolp;\''.split('');   // chromatic, like the SWAM app
let baseMidi = 48;

function buildUI() {
  const box = document.getElementById('params');
  for (const [id, label, min, max, step, def] of PARAMS) {
    const row = document.createElement('label');
    row.innerHTML = `<span>${label}</span>
      <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${def}">
      <output id="${id}-v">${def}</output>`;
    box.appendChild(row);
    row.querySelector('input').addEventListener('input', (e) => {
      document.getElementById(`${id}-v`).textContent = e.target.value;
      sendParams();
    });
  }
  const ps = document.getElementById('preset');
  for (const name of Object.keys(PRESETS)) ps.add(new Option(name, name));
  ps.addEventListener('change', () => applyPreset(ps.value));
  document.getElementById('roomMix').addEventListener('input', (e) => { if (roomGain) roomGain.gain.value = parseFloat(e.target.value); });
  document.getElementById('rt60').addEventListener('change', (e) => { if (room) room.buffer = makeHallIR(ctx, parseFloat(e.target.value)); });
  document.getElementById('start').addEventListener('click', start);
  document.getElementById('octdown').addEventListener('click', () => { baseMidi = Math.max(21, baseMidi - 12); document.getElementById('base').textContent = baseMidi; });
  document.getElementById('octup').addEventListener('click', () => { baseMidi = Math.min(96, baseMidi + 12); document.getElementById('base').textContent = baseMidi; });

  const vel = () => parseInt(document.getElementById('vel').value, 10);
  document.getElementById('vel').addEventListener('input', (e) => { document.getElementById('vel-v').textContent = e.target.value; });

  window.addEventListener('keydown', async (e) => {
    if (e.repeat || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === ' ') { e.preventDefault(); await start(); setSustain(true); return; }
    const k = KEYMAP.indexOf(e.key.toLowerCase());
    if (k < 0) return;
    const midi = baseMidi + k + (e.shiftKey ? 12 : 0);
    held.add(midi);
    await start();
    noteOn(midi, vel());
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ') { setSustain(false); return; }
    const k = KEYMAP.indexOf(e.key.toLowerCase());
    if (k < 0) return;
    for (const m of [baseMidi + k, baseMidi + 12 + k]) if (held.delete(m)) noteOff(m);
  });

  if (document.getElementById('keys')) buildKeys();
  if (document.getElementById('song')) buildSongs();

  navigator.requestMIDIAccess?.().then((access) => {
    for (const input of access.inputs.values()) {
      input.onmidimessage = ({ data: [st, d1, d2] }) => {
        const cmd = st & 0xf0;
        if (!ctx) { start(); return; }
        if (cmd === 0x90 && d2 > 0) noteOn(d1, d2);
        else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) noteOff(d1);
        else if (cmd === 0xb0 && d1 === 64) setSustain(d2 >= 64);
      };
    }
  }).catch(() => {});
}

// --- on-screen keyboard (optional: a <canvas id="keys">) ---
const FIRST = 21, LAST = 108;
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const whites = [];
for (let m = FIRST; m <= LAST; m++) if (!isBlack(m)) whites.push(m);

function drawKeys() {
  const cv = document.getElementById('keys');
  if (!cv) return;
  const g = cv.getContext('2d');
  const ww = cv.width / whites.length;
  g.clearRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < whites.length; i++) {
    const m = whites[i];
    g.fillStyle = lit.has(m) ? '#e4b665' : '#ece8e0';
    g.fillRect(i * ww + 1, 0, ww - 2, cv.height);
    if (m % 12 === 0) { g.fillStyle = '#777'; g.font = '16px system-ui'; g.fillText('C' + (m / 12 - 1), i * ww + 4, cv.height - 8); }
  }
  for (let m = FIRST; m <= LAST; m++) if (isBlack(m)) {
    const i = whites.indexOf(m - 1);
    g.fillStyle = lit.has(m) ? '#e4b665' : '#1a1a1e';
    g.fillRect((i + 1) * ww - ww * 0.3, 0, ww * 0.6, cv.height * 0.62);
  }
}

function buildKeys() {
  const cv = document.getElementById('keys');
  const ww = cv.width / whites.length;
  const keyAt = (x, y) => {
    const px = (x * cv.width) / cv.clientWidth, py = (y * cv.height) / cv.clientHeight;
    for (let m = FIRST; m <= LAST; m++) if (isBlack(m)) {
      const i = whites.indexOf(m - 1), kx = (i + 1) * ww - ww * 0.3;
      if (px >= kx && px < kx + ww * 0.6 && py < cv.height * 0.62) return m;
    }
    const i = Math.floor(px / ww);
    return whites[Math.max(0, Math.min(whites.length - 1, i))];
  };
  const pointers = new Map();
  cv.addEventListener('pointerdown', async (e) => {
    cv.setPointerCapture(e.pointerId);
    const r = cv.getBoundingClientRect();
    const m = keyAt(e.clientX - r.left, e.clientY - r.top);
    const vel = Math.round(40 + 87 * Math.min(1, (e.clientY - r.top) / r.height));
    pointers.set(e.pointerId, m);
    await start();
    if (m != null) noteOn(m, vel);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const r = cv.getBoundingClientRect();
    const m = keyAt(e.clientX - r.left, e.clientY - r.top);
    const was = pointers.get(e.pointerId);
    if (m !== was) { noteOff(was); pointers.set(e.pointerId, m); noteOn(m, parseInt(document.getElementById('vel').value, 10)); }
  });
  const up = (e) => { const m = pointers.get(e.pointerId); if (m != null) noteOff(m); pointers.delete(e.pointerId); };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  drawKeys();
}

// --- song playback (optional: <select id="song"> + <button id="play">), via the worklet's
// sample-accurate schedule; the UI mirrors it with a 30 ms poll ---
const SONGS = [
  ['midis/mond_3.mid', 'Beethoven - Moonlight, 3rd movement'],
  ['midis/deb_clai.mid', 'Debussy - Clair de lune'],
  ['midis/deb_arabesque_1.mid', 'Debussy - Arabesque 1'],
  ['midis/appass_1.mid', 'Beethoven - Appassionata I'],
  ['midis/alkan_op75_toccatina.mid', 'Alkan - Toccatina'],
  ['midis/amy_beach_op25_5_secrets.mid', 'Amy Beach - Secrets'],
];

function stopSong() {
  node?.port.postMessage({ type: 'allOff' });
  songEvents = []; songAt = 0;
  clearInterval(songTimer);
  lit.clear(); drawKeys();
  document.getElementById('sus').textContent = 'off';
  document.getElementById('play').textContent = 'Play';
}

function buildSongs() {
  const sel = document.getElementById('song');
  for (const [v, l] of SONGS) sel.add(new Option(l, v));
  const play = document.getElementById('play');
  play.addEventListener('click', async () => {
    if (songEvents.length) { stopSong(); return; }
    await start();
    const buf = await (await fetch(sel.value)).arrayBuffer();
    const midi = new Midi(buf);   // tonejs-midi.js global
    const t0 = ctx.currentTime + 0.25;
    const events = [];
    for (const tr of midi.tracks) {
      for (const n of tr.notes) {
        events.push({ t: t0 + n.time, type: 'noteOn', midi: n.midi, vel: Math.max(1, Math.round(n.velocity * 127)) });
        events.push({ t: t0 + n.time + n.duration, type: 'noteOff', midi: n.midi });
      }
      for (const cc of tr.controlChanges?.[64] || []) events.push({ t: t0 + cc.time, type: 'sustain', on: cc.value >= 0.5 });
    }
    events.sort((a, b) => a.t - b.t);
    node.port.postMessage({ type: 'schedule', events });
    songEvents = events; songAt = 0;
    play.textContent = 'Stop';
    songTimer = setInterval(() => {
      const t = ctx.currentTime;
      while (songAt < songEvents.length && songEvents[songAt].t <= t) {
        const ev = songEvents[songAt++];
        if (ev.type === 'noteOn') lit.add(ev.midi);
        else if (ev.type === 'noteOff') lit.delete(ev.midi);
        else if (ev.type === 'sustain') document.getElementById('sus').textContent = ev.on ? 'ON' : 'off';
      }
      drawKeys();
      if (songAt >= songEvents.length) stopSong();
    }, 30);
  });
}

function draw() {
  const cv = document.getElementById('scope');
  const g = cv.getContext('2d');
  const t = new Float32Array(analyser.fftSize);
  const f = new Float32Array(analyser.frequencyBinCount);
  const loop = () => {
    analyser.getFloatTimeDomainData(t);
    analyser.getFloatFrequencyData(f);
    const w = cv.width, h = cv.height;
    g.fillStyle = '#111'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#6cf'; g.beginPath();
    for (let i = 0; i < 1024; i++) { const x = (i / 1024) * w, y = h / 4 - t[i] * (h / 4); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
    g.strokeStyle = '#fc6'; g.beginPath();
    const maxBin = Math.floor((8000 / (ctx.sampleRate / 2)) * f.length);
    for (let i = 0; i < maxBin; i++) { const x = (i / maxBin) * w, y = h - ((f[i] + 110) / 110) * (h / 2); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
    requestAnimationFrame(loop);
  };
  loop();
}

if (typeof document !== 'undefined' && document.getElementById('params')) buildUI();
