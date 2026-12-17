// All sound is synthesised: filtered noise for wind, snow and rails, short
// envelopes for pops and landings, a few soft marimba notes for the UI.
export class Sound {
  constructor() {
    this.ctx = null;
    this.volume = 0.7;
    this.ready = false;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // shared noise
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.6 + b * 2.2; }
    this.noiseBuf = buf;
    const loop = (filters) => {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      src.playbackRate.value = 0.9 + Math.random() * 0.2;
      let node = src;
      for (const f of filters) { node.connect(f); node = f; }
      const g = ctx.createGain(); g.gain.value = 0;
      node.connect(g).connect(this.master);
      src.start(0, Math.random() * 2);
      return g;
    };
    const bp = (f, q) => { const n = ctx.createBiquadFilter(); n.type = 'bandpass'; n.frequency.value = f; n.Q.value = q; return n; };
    const lp = (f) => { const n = ctx.createBiquadFilter(); n.type = 'lowpass'; n.frequency.value = f; return n; };
    const hp = (f) => { const n = ctx.createBiquadFilter(); n.type = 'highpass'; n.frequency.value = f; return n; };
    this.windF = bp(500, 0.7);
    this.wind = loop([this.windF]);
    this.snowF = lp(3000);
    this.snow = loop([hp(700), this.snowF]);
    this.skidF = bp(700, 0.9);
    this.skid = loop([this.skidF]);
    this.grind = loop([bp(3100, 9), bp(3300, 4)]);
    this.box = loop([bp(900, 3)]);
    this.ready = true;
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  // Continuous layers follow the local rider.
  update(view, grindKind, dt) {
    if (!this.ready) return;
    const t = this.ctx.currentTime, k = 0.06;
    const sp = view ? view.speed : 0;
    const onSnow = view && view.mode === 'ride';
    const windAmt = Math.min(1, sp / 28);
    this.wind.gain.setTargetAtTime(0.02 + windAmt * windAmt * 0.32, t, 0.25);
    this.windF.frequency.setTargetAtTime(350 + windAmt * 900, t, 0.3);
    const glide = onSnow ? Math.min(1, sp / 14) : 0;
    this.snow.gain.setTargetAtTime(glide * (0.07 + 0.14 * (view ? view.carving : 0)) * (view && !view.groomed ? 1.6 : 1), t, k);
    this.snowF.frequency.setTargetAtTime(1800 + glide * 3500, t, k);
    const sk = onSnow ? view.skid * Math.min(1, sp / 8) : 0;
    this.skid.gain.setTargetAtTime(sk * (0.28 + 0.08 * Math.random()), t, 0.03);
    this.skidF.frequency.setTargetAtTime(500 + sk * 500 + Math.random() * 150, t, 0.03);
    const g = view && view.mode === 'grind';
    this.grind.gain.setTargetAtTime(g && grindKind === 'rail' ? 0.22 : 0, t, 0.02);
    this.box.gain.setTargetAtTime(g && grindKind === 'box' ? 0.25 : 0, t, 0.02);
  }

  silence() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    for (const g of [this.wind, this.snow, this.skid, this.grind, this.box]) g.gain.setTargetAtTime(0, t, 0.05);
  }

  // ---- one-shots
  env(node, t0, a, peak, dec) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dec);
    node.connect(g).connect(this.master);
    return g;
  }
  tone(freq, t0, dur, peak, type = 'sine', slideTo = null) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    this.env(o, t0, 0.004, peak, dur);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  noise(t0, dur, peak, type, freq, q = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    s.connect(f);
    this.env(f, t0, 0.003, peak, dur);
    s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  }

  play(name, p = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    switch (name) {
      case 'pop':
        this.tone(170, t, 0.12, 0.35, 'sine', 70);
        this.noise(t, 0.05, 0.25, 'highpass', 2500);
        break;
      case 'land': {
        const e = Math.min(1, (p.efh || 0.5) / 3);
        this.noise(t, 0.18 + e * 0.25, 0.25 + e * 0.5, 'lowpass', 500 + e * 400);
        this.tone(80, t, 0.15 + e * 0.1, 0.2 + e * 0.35, 'sine', 45);
        break;
      }
      case 'crash':
        this.noise(t, 0.7, 0.8, 'lowpass', 800);
        this.tone(70, t, 0.3, 0.5, 'sine', 38);
        this.noise(t + 0.18, 0.4, 0.4, 'lowpass', 600);
        break;
      case 'thud':
        this.noise(t, 0.12, 0.25, 'lowpass', 400);
        break;
      case 'grindOn':
        this.noise(t, 0.08, 0.35, 'bandpass', p.rail ? 3000 : 900, 3);
        break;
      case 'stamp':
        this.noise(t, 0.07, 0.35, 'lowpass', 350);
        this.tone(115, t, 0.08, 0.25, 'sine', 70);
        break;
      case 'bank':
        this.tone(784, t, 0.35, 0.12, 'triangle');
        this.tone(1175, t + 0.09, 0.45, 0.1, 'triangle');
        break;
      case 'bail':
        this.tone(330, t, 0.25, 0.1, 'triangle', 220);
        break;
      case 'tick':
        this.tone(660, t, 0.25, 0.16, 'triangle');
        this.tone(1980, t, 0.08, 0.03, 'sine');
        break;
      case 'go':
        this.tone(988, t, 0.5, 0.18, 'triangle');
        this.tone(1480, t + 0.02, 0.4, 0.06, 'sine');
        break;
      case 'finish':
        [523, 659, 784, 1046].forEach((f, i) => this.tone(f, t + i * 0.09, 0.5, 0.13, 'triangle'));
        break;
      case 'hover':
        this.noise(t, 0.04, 0.05, 'bandpass', 3500, 1.5);
        break;
      case 'click':
        this.noise(t, 0.07, 0.12, 'bandpass', 2600, 1.2);
        this.noise(t + 0.05, 0.05, 0.08, 'bandpass', 3200, 1.2);
        break;
      case 'join':
        this.tone(587, t, 0.3, 0.1, 'triangle'); this.tone(880, t + 0.1, 0.4, 0.1, 'triangle');
        break;
      case 'leave':
        this.tone(587, t, 0.3, 0.08, 'triangle'); this.tone(440, t + 0.1, 0.4, 0.08, 'triangle');
        break;
    }
  }
}
