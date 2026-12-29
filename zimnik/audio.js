// All sound is synthesised: a firing-order engine model, tyres on six kinds of ground, weather, and a forest that sounds from where things are.
const VOICE = { // orders are multiples of crank speed; gains shape each engine's character
  Kedr: { cyl: 4, orders: [[2, 1], [1, .42], [4, .40], [3, .22], [6, .14]], drive: 2.8, bright: .82 },
  Baikal: { cyl: 6, orders: [[3, 1], [1.5, .55], [.5, .40], [6, .36], [4.5, .24]], drive: 3.4, bright: .66 },
  Sobol: { cyl: 8, orders: [[4, .9], [2, .75], [1, .42], [1.5, .3], [6, .26]], drive: 3.6, bright: 1.05 },
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, Number.isFinite(x) ? x : a));

export class Sound {
  constructor() { this.muted = false; try { this.muted = localStorage.getItem('zimnik-mute') === '1'; } catch {} this.air = 0; this.last = 0; }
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
    // tyres: squelch of mud, splash of water. Weather and forest have their own places left and right
    this.mud = loop(b, 'bandpass', 210, 3.2); this.splash = loop(b, 'highpass', 1400, .3);
    const place = (buf, type, freq, q, to = this.cab) => { const s = c.createBufferSource(), f = c.createBiquadFilter(), v = g(0, to), p = c.createStereoPanner ? c.createStereoPanner() : g(1, v); s.buffer = buf; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; s.connect(f).connect(p); if (p !== v) p.connect(v); s.start(0, Math.random() * 1.8); return { v, f, p }; };
    this.pines = [place(b, 'bandpass', 420, .7), place(b, 'bandpass', 560, .6)]; this.howl = place(b, 'bandpass', 640, 11); this.howl2 = place(b, 'bandpass', 410, 14); this.shower = [place(b, 'highpass', 2600, .2), place(b, 'highpass', 3300, .2)]; this.roof = place(gb, 'bandpass', 900, .8, this.out); this.brook = place(b, 'bandpass', 950, .9); this.brook2 = place(gb, 'bandpass', 620, 3);
    this.next = 3; this.phase = 0;
  }
  // one sound in the forest: heading is measured in the world, so it stays put when the car turns
  call(heading, far, notes) {
    const c = this.ctx, rel = heading - (this.yaw || 0), p = c.createStereoPanner?.(), v = c.createGain(), f = c.createBiquadFilter(), d = c.createDelay(.5), e = c.createGain(); f.type = 'lowpass'; f.frequency.value = (Math.cos(rel) < 0 ? 2600 : 5200) * (1 - .5 * far); v.gain.value = (this.isIn ? .35 : 1) * (1 - .75 * far); d.delayTime.value = .19 + .2 * far; e.gain.value = .22 + .3 * far; f.connect(v); v.connect(d).connect(e); if (p) { p.pan.value = -Math.sin(rel) * .9; v.connect(p); e.connect(p); p.connect(this.out); } else { v.connect(this.out); e.connect(this.out); }
    let t = c.currentTime + .05; for (const n of notes) { const o = c.createOscillator(), a = c.createGain(); o.type = n.w || 'sine'; o.frequency.setValueAtTime(n.f, t); o.frequency.linearRampToValueAtTime(n.m ?? n.f, t + n.d * .5); o.frequency.linearRampToValueAtTime(n.e ?? n.f, t + n.d); a.gain.setValueAtTime(.0001, t); a.gain.linearRampToValueAtTime(n.a, t + Math.min(.05, n.d * .3)); a.gain.exponentialRampToValueAtTime(.0004, t + n.d); o.connect(a).connect(f); o.start(t); o.stop(t + n.d + .02);
      if (n.r) { const l = c.createOscillator(), lg = c.createGain(); l.type = 'sawtooth'; l.frequency.value = n.r; lg.gain.value = n.f * .22; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + n.d); } t += n.d + (n.g || 0); }
    setTimeout(() => { p?.disconnect(); e.disconnect(); d.disconnect(); v.disconnect(); f.disconnect(); }, 9000);
  }
  nature(n, dt) {
    if (!this.ctx) return; this.yaw = n.yaw; const w = clamp(n.wind / 14, 0, 1), k = n.cabin ? .5 : 1; this.phase += dt;
    this.pines.forEach((q, i) => { const s = .5 + .5 * Math.sin(this.phase * (.23 + i * .11) + i * 2); this.set(q.v.gain, (.015 + .20 * w * (.5 + .7 * n.gust) * (.6 + .6 * s)) * k, .3); this.set(q.f.frequency, 340 + 420 * n.gust + 160 * s, .4); if (q.p.pan) this.set(q.p.pan, -Math.sin((i ? 2.2 : -.9) - n.yaw) * .8, .15); });
    const h = clamp((n.wind - 6) / 9, 0, 1); this.set(this.howl.v.gain, h * n.gust * .30 * k, .4); this.set(this.howl.f.frequency, 480 + 420 * n.gust + 60 * Math.sin(this.phase * 1.7), .3); this.set(this.howl2.v.gain, h * .22 * k * (.4 + .6 * n.gust), .5); this.set(this.howl2.f.frequency, 300 + 240 * n.gust, .5); if (this.howl.p.pan) { this.set(this.howl.p.pan, Math.sin(this.phase * .4) * .6, .3); this.set(this.howl2.p.pan, -Math.sin(this.phase * .3) * .6, .3); }
    this.shower.forEach((q, i) => { this.set(q.v.gain, n.rain * .11 * k, .4); if (q.p.pan) q.p.pan.value = i ? .7 : -.7; }); this.set(this.roof.v.gain, n.rain * (n.cabin ? .55 : .12) + (n.cabin ? n.snow * .015 : 0), .3);
    this.set(this.brook.v.gain, n.water ** 1.6 * .16 * k, .4); this.set(this.brook2.v.gain, n.water ** 1.6 * .30 * k, .4); this.set(this.brook.f.frequency, 820 + 180 * Math.sin(this.phase * 2.1), .2); if (this.brook.p.pan) { this.set(this.brook.p.pan, n.wpan * .85, .15); this.set(this.brook2.p.pan, n.wpan * .85, .15); }
    if ((this.next -= dt) > 0) return; const quiet = 1 - clamp(w * 1.3 + n.rain * .7, 0, .95), r = Math.random(), a = Math.random() * 6.28, far = Math.random(); this.next = 3.5 + Math.random() * 9; if (Math.random() > quiet + .15) { if (n.wind > 4) this.creak(a, far); return; }
    if (n.night > .5) { if (r < .30) this.call(a, far, [{ f: 390, m: 402, e: 372, d: .42, a: .10, g: .22 }, { f: 380, m: 392, e: 360, d: .22, a: .09, g: .08 }, { f: 380, m: 392, e: 345, d: .85, a: .11 }]); else if (r < .42) { const f = 330 + Math.random() * 90; this.call(a, .6 + far * .4, [{ f: f * .7, m: f * 1.25, e: f * 1.2, d: 1.3, a: .10 }, { f: f * 1.2, m: f * 1.22, e: f * .62, d: 2.4, a: .11 }]); } else this.creak(a, far); }
    else if (r < .26) this.call(a, far, Array.from({ length: 2 + (Math.random() * 3 | 0) }, () => ({ f: 640, m: 590, e: 470, d: .26, a: .07, w: 'sawtooth', r: 74, g: .16 })));                          // crow
    else if (r < .60) { const f = 3300 + Math.random() * 1300; this.call(a, far * .7, Array.from({ length: 4 + (Math.random() * 5 | 0) }, (_, i) => ({ f: f * (i & 1 ? .78 : 1), m: f * (i & 1 ? .8 : 1.04), d: .075, a: .035, g: .055 }))); }      // tits
    else if (r < .78) this.call(a, far, Array.from({ length: 13 }, (_, i) => ({ f: 520, e: 240, d: .022, a: .16 * (1 - i / 22), w: 'triangle', g: .032 })));                                             // woodpecker
    else this.creak(a, far);
  }
  creak(a, far) { this.call(a, far, [{ f: 118, m: 150, e: 96, d: .5, a: .05, w: 'sawtooth', r: 23, g: .1 }, { f: 104, m: 128, e: 90, d: .34, a: .04, w: 'sawtooth', r: 27 }]); }
  voice(name) {
    this.name = name; const v = this.V = VOICE[name] || VOICE.Kedr, sum = v.orders.reduce((a, o) => a + o[1], 0);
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
    // every surface has a voice: dry snow creaks in step with the tread, mud sucks, water sprays, gravel rattles
    const sf = car.surface, tread = .72 + .28 * Math.sin((this.tp = (this.tp || 0) + sp * dt * 9)); if (sf === 0) { this.set(this.hiss.v.gain, g * Math.min(.34, r * 1.1) * tread, .02); this.set(this.hiss.f.frequency, 1500 + r * 1500); this.set(this.grit.v.gain, g * (r * .55 + slip * .3) * tread, .02); }
    const suck = .5 + .5 * Math.sin((this.mp = (this.mp || 0) + (sp * 2.2 + slip * 22) * dt)); this.set(this.mud.v.gain, sf === 1 ? g * (Math.min(.5, r * 1.6) + slip * .5) * (.35 + .8 * suck) : 0, .03); this.set(this.mud.f.frequency, 150 + 230 * suck + slip * 180, .03);
    this.set(this.splash.v.gain, sf === 4 ? g * Math.min(.55, r * 2.6 + slip * .3) : 0, .05); if (sf === 4 && this.wasSf !== 4 && sp > 3) this.burst(0, 0, .7, Math.min(.7, sp / 14), 2400); this.wasSf = sf; if (sf === 3 || sf === 5) this.set(this.grit.v.gain, g * (r * .5 + slip * .5), .05);
    // ice squeaks instead of crunching; gears whine under load; a lifted throttle pops
    const road = car.surface === 2 ? .22 : sf === 6 ? .55 : 0; if (sf === 6) { this.set(this.hiss.v.gain, g * Math.min(.12, r * .35)); this.set(this.hiss.f.frequency, 380 + r * 700); } this.set(this.squeal.v.gain, g * road * Math.max(0, slip - .12) ** .7 * .9, .05); this.set(this.squeal.f.frequency, 950 + slip * 500, .05);
    if (road) { this.set(this.roar.v.gain, g * slip ** .8 * .5 * (1 - road * .8), .07); this.set(this.grit.v.gain, g * r * .05, .06); }
    this.set(this.whine.v.gain, r * (.05 + load * .1), .1); this.set(this.whine.f.frequency, 300 + sp * 42, .06);
    // an open pipe is louder, brighter and spits more
    const loud = car.s.loud || 1;
    if (loud > 1) { this.set(this.engV.gain, (.10 + load * .13 + rpm / 8000 * .07) * loud, .06); this.set(this.engLP.frequency, (260 + rpm * .16 + load * (900 + rpm * .34)) * V.bright * (1 + (loud - 1) * .7), .06); }
    if (this.was > .7 && load < .15 && rpm > 4200 / loud) this.pops = 2 + (Math.random() * 4 | 0); this.was = load; if (this.pops > 0 && Math.random() < dt * 14) { this.pops--; this.burst(130, 60, .07, .22 + Math.random() * .2, 1500); }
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
  hiss1(out) { if (this.ctx) this.burst(0, 0, out ? .9 : .5, .16, out ? 7000 : 2600); }
  tick(hi) { if (this.ctx) this.burst(hi ? 1500 : 1050, hi ? 900 : 700, .022, this.isIn ? .13 : .06, 4200); }
  clunk() { if (this.ctx) { this.burst(105, 48, .13, .30, 1100); this.burst(260, 120, .05, .12, 2600); } }
  // a trunk giving way, or stones breaking loose; then the blow
  snap(type, k) { if (!this.ctx) return; const n = type === 'tree' ? 7 : 5; for (let i = 0; i < n; i++) setTimeout(() => this.ctx && this.burst(type === 'tree' ? 520 - i * 40 : 90, type === 'tree' ? 180 : 50, .05 + .05 * i, (.10 + .05 * i) * k, type === 'tree' ? 3800 : 900), i * i * 38 + 60 * Math.random()); }
  crash(k) { if (!this.ctx) return; this.burst(78, 30, .7, .8 * k, 700); this.burst(0, 0, .9, .45 * k, 2600); }
  thump(k) { this.burst(95, 38, .28, .35 + .4 * k, 500 + 500 * k); }
  hit(speed) { if (!this.ctx || this.ctx.currentTime - this.last < .15) return; this.last = this.ctx.currentTime; const k = clamp(speed / 14, .1, 1); this.burst(140, 45, .3, .8 * k, 2600); this.burst(0, 0, .5, .35 * k, 900); }
  beep(high) { if (this.ctx) this.burst(high ? 880 : 440, high ? 878 : 439, high ? .5 : .18, .22); }
  setMuted(m) { this.muted = !!m; try { localStorage.setItem('zimnik-mute', m ? '1' : '0'); } catch {} if (this.ctx) this.set(this.out.gain, m ? 0 : .6, .02); }
}
