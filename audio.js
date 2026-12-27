// All sound is synthesised: a firing-order engine model plus filtered noise for sand and wind.
const VOICE = { // orders are multiples of crank speed; gains shape each engine's character
  Samum: { cyl: 6, orders: [[3, 1], [1.5, .35], [6, .42], [4.5, .2], [9, .16]], drive: 2.6, bright: 1 },
  Ghada: { cyl: 4, orders: [[2, 1], [1, .3], [4, .55], [3, .34], [6, .26]], drive: 4.2, bright: 1.25 },
  Rimal: { cyl: 8, orders: [[4, .9], [2, .75], [1, .42], [1.5, .3], [6, .22]], drive: 3, bright: .72 },
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, Number.isFinite(x) ? x : a));

export class Sound {
  constructor() { this.muted = false; try { this.muted = localStorage.getItem('rum-mute') === '1'; } catch {} this.air = 0; this.last = 0; }
  start() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume?.().catch(() => {}); return; }
    try { this.build(new (window.AudioContext || window.webkitAudioContext)()); } catch { this.ctx = null; }
  }
  build(c) {
    this.ctx = c; const g = (v, to) => { const n = c.createGain(); n.gain.value = v; n.connect(to); return n; };
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -12; lim.ratio.value = 12; lim.attack.value = .004; lim.release.value = .18; lim.connect(c.destination);
    this.out = g(this.muted ? 0 : .6, lim);
    this.cab = c.createBiquadFilter(); this.cab.type = 'lowpass'; this.cab.frequency.value = 18000; this.cab.Q.value = .4; this.cab.connect(this.out); this.body = c.createBiquadFilter(); this.body.type = 'peaking'; this.body.frequency.value = 110; this.body.Q.value = .8; this.body.gain.value = 0; this.body.connect(this.cab);   // cabin: muffled outside, boomy inside
    // two seconds of noise, looped by every noise layer
    const n = c.sampleRate * 2, b = this.noise = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); let lp = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; lp = lp * .86 + w * .14; d[i] = w * .5 + lp * 1.4; }
    // sparse clicks: single grains hitting the wheel arches
    const gb = c.createBuffer(1, n, c.sampleRate), gd = gb.getChannelData(0); for (let k = 0; k < 420; k++) { const o = (Math.random() * (n - 200)) | 0, a = Math.random() ** 2; for (let i = 0; i < 90; i++) gd[o + i] += (Math.random() * 2 - 1) * a * Math.exp(-i / 14); }
    const loop = (buf, type, freq, q) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const v = g(0, this.body); s.connect(f).connect(v); s.start(0, Math.random()); return { f, v }; };
    this.hiss = loop(b, 'bandpass', 900, .5); this.roar = loop(b, 'bandpass', 420, .8); this.wind = loop(b, 'lowpass', 300, .3); this.grit = loop(gb, 'highpass', 1800, .4);
    // engine
    this.engV = g(0, this.body); this.engLP = c.createBiquadFilter(); this.engLP.type = 'lowpass'; this.engLP.Q.value = .9; this.engLP.connect(this.engV);
    this.shape = c.createWaveShaper(); this.shape.connect(this.engLP); this.pre = g(.4, this.shape);
    this.osc = [0, 1, 2, 3, 4].map(i => { const o = c.createOscillator(); o.type = i % 2 ? 'triangle' : 'sawtooth'; const v = g(0, this.pre); o.connect(v); o.start(); return { o, v }; });
    this.breath = loop(b, 'bandpass', 180, 1.2); this.squeal = loop(b, 'bandpass', 1150, 9); this.whine = loop(b, 'bandpass', 700, 14); this.name = null;
  }
  voice(name) {
    this.name = name; const v = this.V = VOICE[name] || VOICE.Samum, sum = v.orders.reduce((a, o) => a + o[1], 0);
    v.orders.forEach(([, a], i) => this.set(this.osc[i].v.gain, a / sum, .05));
    const k = new Float32Array(513); for (let i = 0; i < 513; i++) { const x = i / 256 - 1; k[i] = Math.tanh(x * v.drive + .18) - Math.tanh(.18); } this.shape.curve = k;
  }
  inside(on) { if (!this.ctx || on === this.isIn) return; this.isIn = on; this.set(this.cab.frequency, on ? 1700 : 18000, .08); this.set(this.body.gain, on ? 7 : 0, .08); }
  set(p, v, t = .05) { p.setTargetAtTime(v, this.ctx.currentTime, t); }
  update(car, dt) {
    if (!this.ctx) return; if (car.s.name !== this.name) this.voice(car.s.name);
    const V = this.V, load = clamp(car.load, 0, 1), rpm = clamp(car.rpm, 700, 8000), idle = clamp((2200 - rpm) / 1400, 0, 1), sp = clamp(car.speed, 0, 60);
    this.lump = (this.lump || 0) * .8 + (Math.random() - .5) * .2;                        // no two cycles fire alike
    const f = rpm / 60 * (1 + this.lump * (.012 + idle * .05));
    V.orders.forEach(([o], i) => this.set(this.osc[i].o.frequency, f * o, .025));
    this.set(this.pre.gain, .28 + load * .5); this.set(this.engLP.frequency, (260 + rpm * .16 + load * (900 + rpm * .34)) * V.bright, .06);
    this.set(this.engV.gain, .10 + load * .13 + rpm / 8000 * .07, .06); this.set(this.breath.f.frequency, f * V.cyl / 2, .04); this.set(this.breath.v.gain, .03 + load * .09, .06);
    let slip = 0; for (const w of car.wheels) if (w.on) slip = Math.max(slip, w.slip); slip = clamp(slip, 0, 25) / 25; const g = car.grounded ? 1 : 0, r = sp / 60;
    this.set(this.hiss.v.gain, g * Math.min(.22, r * .5)); this.set(this.hiss.f.frequency, 500 + r * 2200);
    this.set(this.roar.v.gain, g * slip ** .8 * .5, .07); this.set(this.roar.f.frequency, 260 + slip * 520, .1); this.set(this.grit.v.gain, g * (slip * .5 + r * .16), .06);
    // asphalt sings instead of hissing; gears whine under load; a lifted throttle pops
    const road = car.surface === 3 ? 1 : car.surface === 1 ? .35 : 0; this.set(this.squeal.v.gain, g * road * Math.max(0, slip - .12) ** .7 * .9, .05); this.set(this.squeal.f.frequency, 950 + slip * 500, .05);
    if (road) { this.set(this.roar.v.gain, g * slip ** .8 * .5 * (1 - road * .8), .07); this.set(this.grit.v.gain, g * r * .05, .06); }
    this.set(this.whine.v.gain, r * (.05 + load * .1), .1); this.set(this.whine.f.frequency, 300 + sp * 42, .06);
    if (this.was > .7 && load < .15 && rpm > 4200) this.pops = 2 + (Math.random() * 4 | 0); this.was = load; if (this.pops > 0 && Math.random() < dt * 14) { this.pops--; this.burst(130, 60, .07, .22 + Math.random() * .2, 1500); }
    if (this.gear !== undefined && car.gear !== this.gear && sp > 3) this.burst(70, 45, .08, .16, 700); this.gear = car.gear;
    if (car.scrape) { car.scrape = 0; this.hit(3); }
    this.set(this.wind.v.gain, r * r * .5, .2); this.set(this.wind.f.frequency, 200 + r * 700, .2);
    if (!g) this.air += dt; else { if (this.air > .22) this.thump(clamp(this.air, .2, 1.4) / 1.4); this.air = 0; }
  }
  burst(freq, end, dur, vol, noisy) {
    const c = this.ctx, t = c.currentTime, v = c.createGain(); v.gain.setValueAtTime(vol, t); v.gain.exponentialRampToValueAtTime(.0008, t + dur); v.connect(this.out);
    if (noisy) { const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = noisy; s.connect(f).connect(v); s.start(t, Math.random(), dur); }
    if (freq) { const o = c.createOscillator(); o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(end, t + dur); o.connect(v); o.start(t); o.stop(t + dur); }
  }
  thump(k) { this.burst(95, 38, .28, .35 + .4 * k, 500 + 500 * k); }
  hit(speed) { if (!this.ctx || this.ctx.currentTime - this.last < .15) return; this.last = this.ctx.currentTime; const k = clamp(speed / 14, .1, 1); this.burst(140, 45, .3, .8 * k, 2600); this.burst(0, 0, .5, .35 * k, 900); }
  beep(high) { if (this.ctx) this.burst(high ? 880 : 440, high ? 878 : 439, high ? .5 : .18, .22); }
  setMuted(m) { this.muted = !!m; try { localStorage.setItem('rum-mute', m ? '1' : '0'); } catch {} if (this.ctx) this.set(this.out.gain, m ? 0 : .6, .02); }
}
