// Table sounds, all synthesized. Only the table calls this, so batch runs and the engine stay silent. Does nothing without Web Audio.
(function (root) {
  'use strict';
  const state = { volume: 0.7, muted: false };
  let ctx = null, master = null;
  const last = {};
  function audio() {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      try { ctx = new AC(); master = ctx.createGain(); master.gain.value = state.volume; master.connect(ctx.destination); }
      catch { ctx = null; master = null; return null; }
    }
    return ctx;
  }
  // Browsers keep audio silent until the first click or key press.
  function unlock() { const c = audio(); if (c && c.state === 'suspended') { const p = c.resume(); if (p && p.catch) p.catch(() => {}); } }
  if (root.addEventListener) for (const ev of ['pointerdown', 'keydown']) root.addEventListener(ev, unlock);

  function tone(c, freq, dur, { type = 'sine', gain = 0.3, to = null, at = 0 } = {}) {
    const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(c, dur, { gain = 0.25, freq = 1800, kind = 'lowpass', at = 0 } = {}) {
    const t = c.currentTime + at, n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = buf; f.type = kind; f.frequency.value = freq;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t);
  }
  const VOICES = {
    draw: c => noise(c, 0.14, { gain: 0.16, freq: 3200, kind: 'highpass' }),
    land: c => { tone(c, 130, 0.16, { to: 62, gain: 0.5 }); noise(c, 0.07, { gain: 0.16, freq: 700 }); },
    tap: c => tone(c, 620, 0.05, { type: 'triangle', gain: 0.16, to: 420 }),
    cast: c => { tone(c, 300, 0.26, { type: 'triangle', to: 720, gain: 0.2 }); noise(c, 0.2, { gain: 0.07, freq: 4000, kind: 'highpass' }); },
    resolve: c => { tone(c, 660, 0.2, { gain: 0.16 }); tone(c, 990, 0.26, { gain: 0.12, at: 0.06 }); },
    attack: c => { tone(c, 150, 0.2, { type: 'sawtooth', to: 200, gain: 0.14 }); noise(c, 0.09, { gain: 0.12, freq: 1200 }); },
    damage: c => { noise(c, 0.11, { gain: 0.34, freq: 1500 }); tone(c, 170, 0.1, { to: 80, gain: 0.3 }); },
    gain: c => tone(c, 520, 0.2, { to: 780, gain: 0.13 }),
    death: c => { tone(c, 280, 0.45, { type: 'sawtooth', to: 55, gain: 0.14 }); noise(c, 0.4, { gain: 0.1, freq: 800 }); },
    victory: c => [523, 659, 784, 1047].forEach((f, i) => tone(c, f, i === 3 ? 0.7 : 0.2, { type: 'triangle', gain: 0.24, at: i * 0.14 })),
    defeat: c => [392, 349, 311, 233].forEach((f, i) => tone(c, f, i === 3 ? 0.8 : 0.3, { type: 'triangle', gain: 0.22, at: i * 0.2 })),
  };
  function play(name) {
    if (state.muted || state.volume <= 0 || !VOICES[name]) return;
    const c = audio();
    if (!c || c.state !== 'running') return;
    // Tapping six lands is one quick patter, not one loud click.
    const now = c.currentTime;
    if (last[name] !== undefined && now - last[name] < 0.04) return;
    last[name] = now;
    VOICES[name](c);
  }
  function configure(s) {
    if (s && typeof s.volume === 'number') state.volume = Math.max(0, Math.min(1, s.volume));
    if (s && typeof s.muted === 'boolean') state.muted = s.muted;
    if (master) master.gain.value = state.volume;
    return { ...state };
  }
  root.MTG_SOUND = { play, configure, names: Object.keys(VOICES), get state() { return { ...state }; } };
})(globalThis);
