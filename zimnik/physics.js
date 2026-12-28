// Vehicle: 6-DOF rigid body on four sprung wheels, with a combined-slip tyre model for loose sand.
import * as THREE from 'three';
import * as W from './world.js';
const { heightAt, normalAt, clamp, lerp } = W, MAP = W.SIZE;
const surfaceAt = W.surfaceAt || ((x, z, o) => { o.type = 0; o.grip = 1; o.soft = .8; o.rough = .3; return o; });

// Memory of the ground: where wheels have already pressed the sand down. Packed ruts roll easier and grip better.
const RN = 4096, packed = new Uint8Array(RN * RN), rk = RN / MAP;
export const ruts = {      // wraps round with the land; ground far behind is forgotten so it is fresh when it comes round again
  z: 0, x: 0, clear() { packed.fill(0); },
  at(x, z) { x = x * rk - .5; z = z * rk - .5; const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, m = RN - 1, a = (j & m) * RN, b = (j + 1 & m) * RN, c = i & m, d = i + 1 & m; return ((packed[a + c] * (1 - u) + packed[a + d] * u) * (1 - v) + (packed[b + c] * (1 - u) + packed[b + d] * u) * v) / 255; },
  press(x, z, k) { const o = (Math.floor(z * rk) & RN - 1) * RN + (Math.floor(x * rk) & RN - 1); packed[o] = Math.min(255, packed[o] + k); },
  follow(x, z) { const m = RN - 1; while (Math.abs(z - this.z) > 8) { const d = Math.sign(z - this.z); this.z += d * 8; const r = Math.floor((this.z + d * 500) * rk); for (let j = -16; j < 16; j++) { const o = (r + j & m) * RN; packed.fill(0, o, o + RN); } if (Math.abs(z - this.z) > 900) { packed.fill(0); this.z = z; } } },
};
// Round obstacles (trunks, posts, houses): {x, z, r}. Kept in an 8 m grid so thousands of trees cost nothing.
export const solids = { sources: [], memo: new Map(), n: 0, near(x, z) { const k = Math.floor(x / 8) * 100003 + Math.floor(z / 8); let c = this.memo.get(k); if (!c || this.n - c.n > 480) { if (this.memo.size > 60) this.memo.clear(); c = { n: this.n, list: this.sources.flatMap(f => f(x, z) || []) }; this.memo.set(k, c); } this.n++; return c.list; } };
const V = () => new THREE.Vector3(), G = 9.81, KT = 165000, CT = 1100, WS = .52, REST = .11;   // tyre spring and damping, spring spacing, static compression
const f = V(), n = V(), up = V(), fw = V(), lf = V(), a = V(), r = V(), vp = V(), c = V(), wf = V(), wl = V(), F = V(), T = V(), tmp = V(), dq = new THREE.Quaternion(), qi = new THREE.Quaternion();
const GEARS = [3.6, 2.2, 1.5, 1.12, .88], REV = 3.6, LOW = 2.6, IE = .24, IW = 2.6, IDLE = 85;   // rad/s, kg m2

export class Vehicle {
  constructor(spec) {
    this.s = spec; this.p = V(); this.q = new THREE.Quaternion(); this.v = V(); this.w = V(); this.gear = 0; this.rpm = 900; this.steer = 0; this.shift = 0; this.flip = 0; this.hit = 0; this.beta = 0; this.speed = 0; this.boundary = false;
    this.we = IDLE; this.rev = false; this.wait = 0; this.assist = 1; this.g = V(); this.surface = 0; this.clutch = 0; this.pv = V(); this.sf = { type: 0, grip: 1, soft: 1, rough: 0 };
    const m = spec.mass, L = spec.len, W = 1.8, h = 1.25; this.I = new THREE.Vector3(m / 12 * (L * L + h * h), m / 12 * (L * L + W * W) * 1.05, m / 12 * (W * W + h * h) * 1.25);
    // double wishbones: every wheel rides on its own spring, damper and moving mass; only the anti-roll bar links left and right
    const S = spec.susp, q4 = m / 4, ax = (k, zb, zr, arb, i) => ({ k, c0: REST - q4 * G / k, cb: 2 * zb * Math.sqrt(k * q4), cr: 2 * zr * Math.sqrt(k * q4), arb, m: spec.axle * .42, w: [i, i + 1] });
    this.ax = [ax(S.kF, S.zbF, S.zrF, S.arbF, 0), ax(S.kR, S.zbR, S.zrR, S.arbR, 2)]; this.low = false; this.lock = false; this.drown = 0; this.scrape = 0;
    this.wheels = [0, 1, 2, 3].map(i => ({ front: i < 2, x: (i % 2 ? -1 : 1) * spec.track, z: (i < 2 ? 1 : -1) * spec.wb, om: 0, spin: 0, comp: REST, vh: 0, Fs: 0, Fz: 0, on: false, slip: 0, st: 0, c: V(), sv: V(), gv: V(), n: V(0, 1, 0), px: 0, pz: 0, has: false, d: 0, sink: 0, ky: 0, dig: 0, type: 0, wet: 0, dT: 0, Fy: 0, del: 0, soft: 0 }));
    this.drv = this.wheels; this.gE = .8; this.sE = .3; this.lockNow = .6; this.wheels.forEach(w => { w.mu = .8; });
  }
  place(x, z, yaw) { this.p.set(x, heightAt(x, z) + this.s.com + .05, z); const N = normalAt(x, z, V()); this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), N).multiply(dq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)); this.v.set(0, 0, 0); this.w.set(0, 0, 0); this.steer = 0; this.gear = 0; this.flip = 0; this.we = IDLE; this.rev = false; this.g.set(0, 0, 0); this.pv.set(0, 0, 0); for (const w of this.wheels) { w.om = 0; w.ky = 0; w.dig = 0; w.has = false; w.sink = 0; w.Fy = 0; w.del = 0; } for (const x of this.ax) { x.h = REST; x.vh = x.a = x.va = 0; } this.drown = 0; }
  step(dt, inp) {
    const s = this.s; up.set(0, 1, 0).applyQuaternion(this.q); fw.set(0, 0, 1).applyQuaternion(this.q); lf.set(1, 0, 0).applyQuaternion(this.q);
    const vf = this.v.dot(fw), vl = this.v.dot(lf), sp = this.v.length(); this.speed = sp;
    this.beta = sp > 2 ? Math.atan2(vl, Math.abs(vf)) * (vf < 0 ? 0 : 1) : 0;
    // Steering. Caster lets the front wheels follow the slide; the assisted mode adds a helping hand.
    // The faster you go, the less lock the tyres can use. In assisted mode the end of the wheel's travel is the point of most grip, never beyond it.
    const A1 = this.assist, full = lerp(.60, .27, clamp(sp / 34, 0, 1)); let gE = 0, sE = 0; for (const w of this.wheels) { gE += w.mu * .25; sE += w.soft * .25; } this.gE += (gE - this.gE) * Math.min(1, dt * 5); this.sE += (sE - this.sE) * Math.min(1, dt * 5);
    const lock = this.lockNow = A1 ? Math.min(full, Math.atan(2 * s.wb * this.gE * G * .95 / Math.max(sp * sp, 1)) + lerp(.10, .25, this.sE)) : full, self = clamp(this.beta, -.75, .75) * clamp(sp / 8, 0, 1) * (inp.free ? .9 : A1 ? .72 : .32), want = clamp(inp.steer * lock + self, -.70, .70);
    const back = Math.sign(want - this.steer) === Math.sign(this.beta) && Math.abs(this.beta) > .06 ? 2.2 : Math.abs(want) < Math.abs(this.steer) ? 1.5 : 1, sr = (A1 ? lock / lerp(.40, .58, clamp(sp / 18, 0, 1)) : lerp(1.8, .8, clamp(sp / 22, 0, 1))) * back; this.steer += clamp(want - this.steer, -sr * dt, sr * dt);   // a heavy wheel, slower with speed; quicker to unwind and quickest to catch a slide
    // Pedals. Reverse needs the car stopped and the brake held a moment, like moving a lever.
    let th = inp.throttle, br = inp.brake; const still = Math.abs(vf) < .9;
    if (!this.rev) { this.wait = still && br > .3 && th < .1 && !inp.hand ? this.wait + dt : 0; if (this.wait > .35) { this.rev = true; this.wait = 0; } }
    else if (th > .1 && vf > -.9) { this.rev = false; this.gear = 0; }
    if (this.rev) { const t = th; th = br * .7; br = t; }
    this.load = th; this.hand = !!inp.hand;
    // Engine with its own inertia, joined to the wheels through a slipping clutch
    const drv = this.drv; let om = 0; for (const w of drv) om += w.om / drv.length;
    const ratio = (this.rev ? -REV : GEARS[this.gear]) * s.final * (this.low ? LOW : 1), wg = om * ratio; this.shift -= dt;
    this.rpm = this.we * 9.55; const x = this.rpm / 7000;
    if (!this.rev && this.shift < -.35) {
      const road = Math.max(Math.abs(vf), 1) / s.R * 9.55 * s.final * (this.low ? LOW : 1), up1 = 3300 + 3500 * th;
      if (this.gear < 4 && this.rpm > up1 && road * GEARS[this.gear + 1] > 1500 + 1300 * th) { this.gear++; this.shift = .16; }
      else if (this.gear > 0 && road * GEARS[this.gear] < 1500 + 1500 * th && this.rpm < 3600) { this.gear--; this.shift = .14; }
    }
    this.clutch = this.shift > 0 || inp.hand && still ? 0 : Math.min(1, this.clutch + dt * 7);
    // traction control holds the wheels where they push hardest; more play is left in a corner, in a slide, with the lock or low range on
    let pull = th; if (A1 && !this.low && !this.lock) { const spin = Math.abs(om * s.R) - Math.abs(vf), lim = (lerp(1.3, 2.6, this.sE) + lerp(.13, .30, this.sE) * Math.abs(vf)) * (1 + 1.2 * clamp(Math.abs(this.beta) * 4, 0, 1)); if (spin > lim) pull *= Math.max(.18, 1 - (spin - lim) / 4); }
    const te = s.torque * (.84 + .72 * x - .86 * x * x) * pull * (this.rpm > 7350 || this.shift > 0 ? 0 : 1) - s.torque * .13 * x * (1 - th) - (this.we > IDLE ? 6 : -Math.min(120, (IDLE - this.we) * 9));
    const bite = this.clutch * clamp((this.we - IDLE * .75) / 55 + (Math.abs(wg) > IDLE ? 1 : 0), 0, 1), tc = clamp((this.we - wg) * 3.2, -s.torque * 1.7, s.torque * 1.7) * bite;
    this.we = clamp(this.we + dt * (te - tc) / IE, 40, 790);
    // Four driven wheels. Open-ish differentials send power to whatever spins; the lock ties all four together.
    // the converter multiplies torque while the car is still catching up with the engine: a strong, clean launch
    const drive = tc * ratio * (1 + (tc > 0 && !this.low ? .40 * clamp(1 - Math.abs(wg) / Math.max(this.we, 1), 0, 1) : 0)), w0 = this.wheels, L = this.lock, tie = (d, k, cap) => clamp(d * k, -cap, cap);
    const c2 = tie((w0[2].om + w0[3].om) - (w0[0].om + w0[1].om), L ? 260 : 45, L ? 9000 : 350 + .15 * Math.abs(drive)), tF = drive * .5 + c2, tR = drive * .5 - c2;
    const eF = tie(w0[0].om - w0[1].om, L ? 330 : 30, L ? 9000 : 60 + .10 * Math.abs(tF)), eR = tie(w0[2].om - w0[3].om, L ? 330 : 45, L ? 9000 : 90 + .22 * Math.abs(tR));
    w0[0].dT = tF / 2 - eF; w0[1].dT = tF / 2 + eF; w0[2].dT = tR / 2 - eR; w0[3].dT = tR / 2 + eR;
    F.set(0, -s.mass * G, 0).addScaledVector(this.v, -s.drag * sp).addScaledVector(up, -.28 * sp * sp); T.set(0, 0, 0);
    // stability control, as fitted to real cars: when the car turns more or less than the wheels ask, one brake is pinched. Assisted mode only.
    this.esc = 0; let esc = -1; if (A1 && sp > 5 && vf > 3 && !inp.hand) { const ask = clamp(vf * Math.tan(this.steer) / (2 * s.wb), -7 / vf, 7 / vf), e = this.w.dot(up) - ask, lim = .22 + .5 * clamp((sp - 5) / 20, 0, 1) * 0 + .10; if (Math.abs(e) > lim) { const over = Math.sign(e) === Math.sign(this.w.dot(up) || 1); this.esc = clamp((Math.abs(e) - lim) * 1.6, 0, 1); esc = over ? (e > 0 ? 1 : 0) : (ask > 0 ? 2 : 3); } }
    let onG = 0; const Wst = s.mass * G / 4, WAT = W.WATER ?? -99;
    // 1. where the ground is under each wheel, how far the tyre is squashed, and the forces at the contact
    for (const w of this.wheels) {
      r.set(w.x, s.hub, w.z).applyQuaternion(this.q); a.copy(this.p).add(r);
      const sf = surfaceAt(a.x, a.z, this.sf), old = ruts.at(a.x, a.z), soft = sf.soft * (1 - .45 * old); w.type = sf.type; w.soft = soft;
      const bump = sf.rough * .035 * Math.sin(a.x * 4.7 + 2 * Math.sin(a.z * 1.9)) * Math.sin(a.z * 3.9 + a.x * 1.7), h = heightAt(a.x, a.z) + (sf.dy || 0) + bump - w.sink; normalAt(a.x, a.z, n); w.n.copy(n);
      const un = Math.max(.25, up.dot(n)), d = (a.y - h) * n.y / un, del = s.rest + s.R - d - w.comp, rate = clamp((del - w.del) / dt, -5, 5); w.del = del;
      w.st = w.front ? this.steer : 0; vp.copy(this.w).cross(r).add(this.v); w.gv.copy(vp);
      const dT = w.dT, vr = vp.dot(fw); let bT = br * s.mass * 1.2 * (w.front ? 1.25 : .75) + 6; if (A1 && br > .05 && Math.abs(vr) > 2.5 && Math.abs(w.om * s.R) < Math.abs(vr) * .6) bT *= .2; if (inp.hand && !w.front) bT += 3400; if (esc >= 0 && this.wheels[esc] === w) bT += this.esc * 1500;
      const I = IW;
      if (del <= 0) { w.on = false; w.Fz = 0; w.Fy = 0; w.slip = 0; w.sink = Math.max(0, w.sink - dt * .4); w.om += dT / I * dt; w.om -= clamp(w.om, -bT / I * dt, bT / I * dt); w.om = clamp(w.om, -220, 220); w.spin += w.om * dt; continue; }
      onG++; w.on = true; const Fz = clamp(KT * del + (del > .12 ? 5e5 * (del - .12) : 0) + CT * rate, 0, Wst * 7); w.Fz = Fz;
      c.copy(a).addScaledVector(up, -d); w.c.copy(c);
      wf.copy(fw).multiplyScalar(Math.cos(w.st)).addScaledVector(lf, Math.sin(w.st)); wf.addScaledVector(n, -wf.dot(n)).normalize(); wl.copy(n).cross(wf);
      // Tyre: loose ground gives a broad late peak, ice almost none
      w.mu = s.mu * sf.grip; const vx = vp.dot(wf), vy = vp.dot(wl), sx = w.om * s.R - vx, sy = -vy, den = Math.max(3.5, Math.abs(vx), Math.abs(w.om * s.R) * .8), peak = lerp(.10, .30, sf.soft);
      const kx = sx / den / peak, kt = sy / den / peak; w.ky += (kt - w.ky) * Math.min(1, dt * Math.max(24, Math.abs(vx) / .35)); const ky = w.ky, k = Math.hypot(kx, ky) + 1e-6, lf2 = Fz / Wst;
      const mu = s.mu * sf.grip * (1 + .16 * old * sf.soft) * (w.front ? s.bal : s.rear) * (1.10 - .10 * Math.min(2.5, lf2)), g = k < 1 ? k * (2 - k) : 1 - lerp(.22, .10, sf.soft) * Math.min(1, (k - 1) / 2.5);
      const Fx = mu * Fz * g * kx / k; let Fy = mu * Fz * g * ky / k; Fy += Fz * (.10 * sf.soft + 1.5 * w.sink * soft) * clamp(sy / 5, -1, 1);          // ruts and banks hold the wheel sideways
      const Kx = mu * Fz * 2 / (den * peak) * s.R * s.R, imp = 1 + dt * Kx / I;
      w.om += dt * (dT - Fx * s.R) / I / imp; const b = bT / I * dt; w.om -= clamp(w.om, -b, b); w.om = clamp(w.om, -260, 260); w.spin += w.om * dt; w.slip = Math.hypot(sx, sy);
      w.sv.copy(wf).multiplyScalar(-sx).addScaledVector(wl, -sy);
      // Sinking: load and wheelspin press the tyre down, speed lets it float, packed ruts carry better
      const av = Math.abs(vx); w.dig = clamp(w.dig + dt * (soft * clamp((w.slip - 2.5) / 9, 0, 1) * clamp(1 - av / 3.5, 0, 1) * (A1 ? .05 : .10) - av * .025), 0, sf.type === 1 ? .16 : .19);
      const goal = clamp(soft * (sf.type === 1 ? .135 : sf.type === 0 ? .20 : sf.type === 7 ? .11 : .035) * Math.min(1.7, lf2) ** .7 / (1 + av / 24) + soft * .007 * Math.min(8, w.slip) + w.dig, 0, .34); w.sink += (goal - w.sink) * Math.min(1, dt * (goal > w.sink ? 9 : 3)); ruts.press(c.x, c.z, 1 + (w.slip > 4 ? 0 : 1));
      const roll = Fz * (.016 + soft * (.018 + .62 * w.sink) + (sf.type === 4 ? .03 + .20 * Math.min(1, sf.deep) * Math.min(1, av / 3) : 0));
      w.Fy = Fy; f.copy(wf).multiplyScalar(Fx - roll * clamp(vx * 1.5, -1, 1)).addScaledVector(wl, Fy); F.add(f);
      tmp.copy(c).sub(this.p); tmp.addScaledVector(up, s.R * (A1 ? .60 : .50)); T.add(vp.copy(tmp).cross(f));          // side force enters the body at the roll centre of the wishbones, below the hub
    }
    // 2. each corner: the tyre pushes the wheel up, spring, damper and anti-roll bar push it down and carry the body
    for (const A of this.ax) {
      const l = this.wheels[A.w[0]], q = this.wheels[A.w[1]], S = s.susp, bar = A.arb * (l.comp - q.comp);
      for (const w of [l, q]) { const cs = w.comp, cv = clamp(w.vh, -5, 5), slow = Math.abs(cv), knee = slow < .25 ? 1.35 : Math.max(.55, 1.35 - (slow - .25) * .42), prog = Math.max(0, cs - A.c0 - .11);       // dampers: firm while the body leans and pitches, blown open by sharp hits. Springs get stiffer the deeper they go
        let Fs = A.k * (cs - A.c0 + 2.1 * prog * prog) + (cv > 0 ? A.cb : A.cr) * cv * knee + (w === l ? bar : -bar); if (cs > S.stop) Fs += A.k * S.stopK * (cs - S.stop) * (1 + 6 * (cs - S.stop)) + Math.max(0, cv) * A.cb * 1.6; if (cs < .0) Fs += A.k * 5 * cs; Fs = clamp(Fs, cs < 0 ? -Wst * 3 : 0, Wst * 8); w.Fs = Fs;
        r.set(w.x, 0, w.z).applyQuaternion(this.q); f.copy(up).multiplyScalar(Fs); F.add(f); T.add(tmp.copy(r).cross(f)); }
      for (const w of [l, q]) { w.vh += dt * (w.Fz - w.Fs) / A.m; w.comp += dt * w.vh; if (w.comp > .34) { w.comp = .34; w.vh = Math.min(0, w.vh); } if (w.comp < -.02) { w.comp = -.02; w.vh = Math.max(0, w.vh); } }
    }
    this.grounded = onG;
    // Water: the hull floats, drags and finally drowns the engine
    const sub = this.sf && W.heightFast(this.p.x, this.p.z) < WAT - .1 ? WAT - (this.p.y - .30) : 0; if (sub > 0) { const k = Math.min(1, sub / 1.05); F.y += s.mass * G * .8 * k; F.addScaledVector(this.v, -s.mass * .9 * k); T.addScaledVector(this.w, -this.I.y * 1.6 * k); } this.drown = sub > .68 ? this.drown + dt : Math.max(0, this.drown - dt);
    // body contact with sand
    for (const [x, y, z] of s.hull) { r.set(x, y, z).applyQuaternion(this.q); a.copy(this.p).add(r); const pen = heightAt(a.x, a.z) - a.y; if (pen > 0) { vp.copy(this.w).cross(r).add(this.v); normalAt(a.x, a.z, n); const vn = vp.dot(n), N1 = clamp(pen * s.mass * 130 - vn * s.mass * 5, 0, s.mass * 60); tmp.copy(vp).addScaledVector(n, -vn); const vt = tmp.length(); f.copy(n).multiplyScalar(N1).addScaledVector(tmp, -N1 * .62 / Math.max(vt, .6)); if (N1 > s.mass * 25) this.scrape = 1; F.add(f); T.add(tmp.copy(r).cross(f)); } }
    // keep a slide catchable
    const yaw = this.w.dot(up), big = clamp((Math.abs(this.beta) - .75) * 2, 0, 1.6), wrong = Math.sign(yaw) === -Math.sign(this.beta) ? 1 : 0;
    // No drift helper here: slides come from the tyres, the weight and the engine. Only scrub from sand piling against the sills.
    if (onG > 1) T.addScaledVector(up, -yaw * this.I.y * (A1 ? .30 + wrong * big * .8 : .10 + wrong * big * .3));
    // Assisted mode keeps the car level with the ground: in the air, on landings and up on two wheels
    if (A1 && up.y > .1) { normalAt(this.p.x, this.p.z, n); tmp.copy(up).cross(n); const tilt = tmp.length(), air = onG < 2 ? 1 : 0, k = air ? 7 : clamp((tilt - .20) * 7, 0, 1) * 13, d = air ? 2.6 : k * .28; if (k > 0) { tmp.multiplyScalar(k); const yw = this.w.dot(up); tmp.addScaledVector(this.w, -d).addScaledVector(up, d * yw); T.addScaledVector(tmp, this.I.z * (onG > 1 ? 1 : 1.6)); } }
    // the driver's feet and hands: in assisted mode the turn settles on what the wheel asks for instead of swinging past it
    if (A1 && onG > 2 && sp > 4 && vf > 3 && !inp.hand) { const ask = vf * Math.tan(this.steer - clamp(this.beta, -.5, .5) * .72) / (2 * s.wb), lim = this.gE * G * 1.05 / vf, e = yaw - clamp(ask, -lim, lim); if (Math.sign(e) === Math.sign(yaw)) T.addScaledVector(up, -clamp(e, -.8, .8) * this.I.y * (2.6 + 2.2 * this.sE) * clamp((sp - 4) / 6, 0, 1)); }
    this.hit = 0;
    // trunks and walls against the car's rectangle, so narrow gaps between trees are drivable
    const fx = fw.x, fz = fw.z, lx = lf.x, lz = lf.z, list = solids.near(this.p.x, this.p.z); if (list) for (const o of list) { if (o.y1 !== undefined && this.p.y > o.y1) continue; const dx = o.x - this.p.x, dz = o.z - this.p.z, u = dx * lx + dz * lz, v = dx * fx + dz * fz, cu = clamp(u, -.88, .88), cv = clamp(v, -2.08, 2.08); let ex = u - cu, ez = v - cv, d = Math.hypot(ex, ez); if (d > o.r) continue;
      if (d < 1e-3) { if (.88 - Math.abs(u) < 2.08 - Math.abs(v)) { ex = Math.sign(u) || 1; ez = 0; } else { ex = 0; ez = Math.sign(v) || 1; } d = -Math.min(.88 - Math.abs(u), 2.08 - Math.abs(v)); } else { ex /= d; ez /= d; }
      const nx = -(ex * lx + ez * fx), nz = -(ex * lz + ez * fz), pen = o.r - d, rx = cu * lx + cv * fx, rz = cu * lz + cv * fz, vx = this.v.x + this.w.y * rz, vz = this.v.z - this.w.y * rx, vn = vx * nx + vz * nz; this.p.x += nx * Math.min(pen, .08); this.p.z += nz * Math.min(pen, .08);
      if (vn < 0) { const arm = rz * nx - rx * nz, J = -vn * 1.15 / (1 / s.mass + arm * arm / this.I.y); this.v.x += nx * J / s.mass; this.v.z += nz * J / s.mass; this.w.y += arm * J / this.I.y * .8; this.hit = Math.max(this.hit, -vn); o.shake = Math.min(1, -vn / 6); } }
    this.v.addScaledVector(F, dt / s.mass);
    qi.copy(this.q).invert(); T.applyQuaternion(qi); tmp.copy(this.w).applyQuaternion(qi); tmp.x += dt * T.x / this.I.x; tmp.y += dt * T.y / this.I.y; tmp.z += dt * T.z / this.I.z; tmp.multiplyScalar(1 - .25 * dt); this.w.copy(tmp).applyQuaternion(this.q); this.w.clampLength(0, 9);
    this.p.addScaledVector(this.v, dt); const wl2 = this.w.length(); if (wl2 > 1e-5) this.q.premultiply(dq.setFromAxisAngle(tmp.copy(this.w).divideScalar(wl2), wl2 * dt)).normalize();
    // what the driver's body feels, in car axes: x left, y up, z forward (m/s2)
    tmp.copy(this.v).sub(this.pv).divideScalar(dt); this.pv.copy(this.v); tmp.applyQuaternion(qi); this.g.lerp(tmp, Math.min(1, dt * 9)); this.surface = w0[2].type;
    this.flip = up.y < .35 ? this.flip + dt * (sp < 5 ? 1 : .5) : 0;
  }
  yaw() { fw.set(0, 0, 1).applyQuaternion(this.q); return Math.atan2(fw.x, fw.z); }
}
