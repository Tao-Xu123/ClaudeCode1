// Procedural audio: every sound is synthesised, no sample files.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Sfx {
  constructor() {
    this.ctx = null;
    this.intensity = 0.2;
    this.step16 = 0;
    this.nextT = 0;
    this.timer = null;
    this.musicOn = false;
  }

  init() {
    if (this.ctx) { this.ctx.resume && this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.ratio.value = 6;
    this.master = c.createGain();
    this.master.gain.value = 0.75;
    this.master.connect(this.comp);
    this.comp.connect(c.destination);
    this.music = c.createGain();
    this.music.gain.value = 0.32;
    this.music.connect(this.master);

    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // short reverb tail
    const irLen = Math.floor(c.sampleRate * 1.4);
    const ir = c.createBuffer(2, irLen, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.2);
    }
    this.rev = c.createConvolver();
    this.rev.buffer = ir;
    this.revSend = c.createGain();
    this.revSend.gain.value = 0.22;
    this.revSend.connect(this.rev);
    this.rev.connect(this.master);
  }

  _out(vol, pan, wet = 1) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.value = vol;
    let node = g;
    if (c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = clamp(pan || 0, -1, 1);
      g.connect(p);
      node = p;
    }
    node.connect(this.master);
    if (wet > 0) {
      const w = c.createGain();
      w.gain.value = wet;
      node.connect(w);
      w.connect(this.revSend);
    }
    return g;
  }

  _noise(t, dur, o) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = o.type || 'bandpass';
    f.frequency.setValueAtTime(o.freq || 1000, t);
    if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(o.freqEnd, t + dur);
    f.Q.value = o.q || 0.8;
    const g = c.createGain();
    g.gain.setValueAtTime(o.vol || 1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(o.out);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  _tone(t, dur, o) {
    const c = this.ctx;
    const osc = c.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.vol || 0.5, t + (o.atk || 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(o.out);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  play(name, vol = 1, pan = 0) {
    if (!this.ctx) return;
    const fn = this['s_' + name];
    if (!fn) return;
    fn.call(this, this.ctx.currentTime, vol, pan);
  }

  s_rifle(t, v, p) {
    const o = this._out(0.9 * v, p, 0.7);
    this._noise(t, 0.16, { type: 'bandpass', freq: 2600, freqEnd: 700, q: 0.7, vol: 1, out: o });
    this._noise(t, 0.05, { type: 'highpass', freq: 5000, q: 0.5, vol: 0.8, out: o });
    this._tone(t, 0.14, { type: 'sine', f0: 170, f1: 45, vol: 1.1, out: o });
    this._tone(t, 0.07, { type: 'square', f0: 900, f1: 200, vol: 0.12, out: o });
  }
  s_shotgun(t, v, p) {
    const o = this._out(1.1 * v, p, 0.9);
    this._noise(t, 0.45, { type: 'lowpass', freq: 3200, freqEnd: 300, q: 0.6, vol: 1.3, out: o });
    this._noise(t, 0.12, { type: 'highpass', freq: 3500, vol: 0.9, out: o });
    this._tone(t, 0.3, { type: 'sine', f0: 110, f1: 30, vol: 1.5, out: o });
  }
  s_pump(t, v) {
    const o = this._out(0.5 * v, 0, 0.2);
    this._noise(t, 0.05, { type: 'bandpass', freq: 1400, q: 3, vol: 1, out: o });
    this._noise(t + 0.14, 0.07, { type: 'bandpass', freq: 800, q: 3, vol: 1, out: o });
  }
  s_shell(t, v) {
    const o = this._out(0.5 * v, 0, 0.2);
    this._noise(t, 0.04, { type: 'bandpass', freq: 2200, q: 4, vol: 1, out: o });
  }
  s_magout(t, v) {
    const o = this._out(0.55 * v, -0.1, 0.2);
    this._noise(t, 0.07, { type: 'bandpass', freq: 900, q: 3, vol: 1, out: o });
    this._tone(t, 0.06, { type: 'square', f0: 300, f1: 160, vol: 0.12, out: o });
  }
  s_magin(t, v) {
    const o = this._out(0.65 * v, -0.1, 0.2);
    this._noise(t, 0.09, { type: 'bandpass', freq: 1200, q: 2.5, vol: 1.1, out: o });
    this._tone(t, 0.08, { type: 'square', f0: 220, f1: 120, vol: 0.2, out: o });
    this._noise(t + 0.25, 0.06, { type: 'bandpass', freq: 2000, q: 4, vol: 0.9, out: o });
  }
  s_empty(t, v) {
    const o = this._out(0.5 * v, 0, 0);
    this._noise(t, 0.03, { type: 'bandpass', freq: 3200, q: 5, vol: 1, out: o });
  }
  s_swap(t, v) {
    const o = this._out(0.4 * v, 0, 0.1);
    this._noise(t, 0.12, { type: 'bandpass', freq: 600, freqEnd: 1500, q: 1.5, vol: 0.8, out: o });
  }
  s_hit(t, v, p) {
    const o = this._out(0.35 * v, p, 0.1);
    this._tone(t, 0.06, { type: 'triangle', f0: 1500, f1: 800, vol: 0.8, out: o });
  }
  s_head(t, v, p) {
    const o = this._out(0.45 * v, p, 0.3);
    this._tone(t, 0.18, { type: 'sine', f0: 2300, f1: 1900, vol: 0.7, out: o });
    this._tone(t, 0.12, { type: 'triangle', f0: 1100, f1: 900, vol: 0.5, out: o });
  }
  s_kill(t, v, p) {
    const o = this._out(0.7 * v, p, 0.6);
    this._tone(t, 0.35, { type: 'sawtooth', f0: 420, f1: 60, vol: 0.35, out: o });
    this._noise(t, 0.3, { type: 'lowpass', freq: 2200, freqEnd: 200, vol: 0.9, out: o });
    this._tone(t, 0.25, { type: 'sine', f0: 90, f1: 35, vol: 0.9, out: o });
  }
  s_boom(t, v, p) {
    const o = this._out(1.2 * v, p, 1);
    this._noise(t, 0.9, { type: 'lowpass', freq: 1400, freqEnd: 80, vol: 1.5, out: o });
    this._tone(t, 0.8, { type: 'sine', f0: 70, f1: 22, vol: 1.8, out: o });
  }
  s_hurt(t, v) {
    const o = this._out(0.9 * v, 0, 0.3);
    this._tone(t, 0.3, { type: 'sine', f0: 110, f1: 40, vol: 1.2, out: o });
    this._noise(t, 0.2, { type: 'lowpass', freq: 900, freqEnd: 150, vol: 0.9, out: o });
  }
  s_zap(t, v, p) {
    const o = this._out(0.5 * v, p, 0.5);
    this._tone(t, 0.28, { type: 'sawtooth', f0: 1100, f1: 240, vol: 0.4, out: o });
    this._tone(t, 0.2, { type: 'square', f0: 550, f1: 120, vol: 0.2, out: o });
  }
  s_spawn(t, v, p) {
    const o = this._out(0.35 * v, p, 0.8);
    this._tone(t, 0.5, { type: 'sine', f0: 140, f1: 520, vol: 0.5, atk: 0.2, out: o });
    this._noise(t, 0.4, { type: 'bandpass', freq: 400, freqEnd: 2400, q: 2, vol: 0.5, out: o });
  }
  s_pickup(t, v) {
    const o = this._out(0.5 * v, 0, 0.3);
    [523, 659, 784].forEach((f, i) => this._tone(t + i * 0.055, 0.14, { type: 'triangle', f0: f, vol: 0.5, out: o }));
  }
  s_step(t, v) {
    const o = this._out(0.22 * v, 0, 0.1);
    this._noise(t, 0.07, { type: 'lowpass', freq: 420, freqEnd: 140, q: 0.7, vol: 1, out: o });
  }
  s_jump(t, v) {
    const o = this._out(0.25 * v, 0, 0.1);
    this._noise(t, 0.12, { type: 'bandpass', freq: 500, freqEnd: 1100, q: 1, vol: 0.6, out: o });
  }
  s_land(t, v) {
    const o = this._out(0.5 * v, 0, 0.2);
    this._noise(t, 0.12, { type: 'lowpass', freq: 500, freqEnd: 100, vol: 1.2, out: o });
    this._tone(t, 0.1, { type: 'sine', f0: 90, f1: 40, vol: 0.6, out: o });
  }
  s_beat(t, v) {
    const o = this._out(0.7 * v, 0, 0);
    this._tone(t, 0.14, { type: 'sine', f0: 62, f1: 38, vol: 1, out: o });
    this._tone(t + 0.16, 0.12, { type: 'sine', f0: 55, f1: 36, vol: 0.7, out: o });
  }
  s_horn(t, v) {
    const o = this._out(0.5 * v, 0, 1);
    [110, 164.8, 220].forEach((f, i) => {
      this._tone(t, 1.6, { type: 'sawtooth', f0: f * 0.99, f1: f * 1.01, vol: 0.18 - i * 0.03, atk: 0.5, out: o });
    });
    this._noise(t, 1.3, { type: 'lowpass', freq: 300, freqEnd: 1800, vol: 0.5, out: o });
  }
  s_pulse(t, v, p) {
    const o = this._out(1.0 * v, p, 0.8);
    this._noise(t, 0.22, { type: 'bandpass', freq: 1500, freqEnd: 300, q: 0.8, vol: 1.2, out: o });
    this._tone(t, 0.26, { type: 'sine', f0: 150, f1: 38, vol: 1.5, out: o });
    this._tone(t, 0.5, { type: 'triangle', f0: 880, f1: 860, vol: 0.18, out: o });
  }
  s_rail(t, v, p) {
    const o = this._out(1.1 * v, p, 1);
    this._tone(t, 0.7, { type: 'sawtooth', f0: 2600, f1: 60, vol: 0.5, out: o });
    this._tone(t, 0.5, { type: 'sine', f0: 90, f1: 24, vol: 1.8, out: o });
    this._noise(t, 0.35, { type: 'highpass', freq: 3000, vol: 1, out: o });
    this._tone(t + 0.04, 0.9, { type: 'sine', f0: 1800, f1: 1700, vol: 0.12, out: o });
  }
  s_charge(t, v, p) {
    const o = this._out(0.35 * v, p, 0.5);
    this._tone(t, 1.1, { type: 'sine', f0: 300, f1: 2200, vol: 0.5, atk: 0.3, out: o });
  }
  s_beep(t, v, p) {
    const o = this._out(0.3 * v, p, 0.2);
    this._tone(t, 0.07, { type: 'square', f0: 1500, vol: 0.4, out: o });
  }
  s_ui(t, v) {
    const o = this._out(0.4 * v, 0, 0.1);
    this._tone(t, 0.08, { type: 'square', f0: 660, f1: 880, vol: 0.2, out: o });
  }
  s_death(t, v) {
    const o = this._out(1 * v, 0, 1);
    this._tone(t, 2.2, { type: 'sawtooth', f0: 220, f1: 30, vol: 0.4, out: o });
    this._noise(t, 1.6, { type: 'lowpass', freq: 1800, freqEnd: 60, vol: 1, out: o });
  }

  // ---- music: sparse synth pulse that thickens with `intensity` ----
  startMusic() {
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    this.step16 = 0;
    this.nextT = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => this._schedule(), 30);
  }
  stopMusic() {
    this.musicOn = false;
    clearInterval(this.timer);
  }
  setIntensity(v) { this.intensity = clamp(v, 0, 1); }

  _schedule() {
    const c = this.ctx;
    if (!c) return;
    const bpm = 98 + this.intensity * 26;
    const dt = 60 / bpm / 4;
    while (this.nextT < c.currentTime + 0.12) {
      this._step(this.nextT, this.step16 % 32);
      this.nextT += dt;
      this.step16++;
    }
  }

  _step(t, s) {
    const c = this.ctx;
    const I = this.intensity;
    const roots = [55, 55, 43.65, 49];            // A1 A1 F1 G1
    const root = roots[Math.floor(s / 8) % 4];
    const bassOn = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 0][s % 16];
    const out = this.music;
    if (bassOn) {
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = root * (s % 16 === 6 ? 1.5 : 1);
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(260 + I * 900, t);
      f.frequency.exponentialRampToValueAtTime(110, t + 0.2);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(f); f.connect(g); g.connect(out);
      osc.start(t); osc.stop(t + 0.25);
    }
    if (I > 0.12 && s % 4 === 0) {
      this._tone(t, 0.16, { type: 'sine', f0: 120, f1: 42, vol: 0.8, out: out });
    }
    if (I > 0.35 && s % 2 === 1) {
      this._noise(t, 0.04, { type: 'highpass', freq: 7000, vol: 0.2 + I * 0.15, out: out });
    }
    if (I > 0.55 && s % 8 === 4) {
      this._noise(t, 0.12, { type: 'bandpass', freq: 1800, q: 1.2, vol: 0.35, out: out });
    }
    if (s % 16 === 0) {
      // slow pad
      const pad = [root * 4, root * 6];
      pad.forEach((fr) => this._tone(t, 1.9, { type: 'triangle', f0: fr, vol: 0.07 + I * 0.04, atk: 0.6, out: out }));
    }
    if (I > 0.7 && s % 4 === 2) {
      this._tone(t, 0.1, { type: 'square', f0: root * 8 * [1, 1.2, 1.5, 1.2][(s >> 2) % 4], vol: 0.05, out: out });
    }
  }
}
