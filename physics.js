// Vehicle: 6-DOF rigid body on four sprung wheels, with a combined-slip tyre model for loose sand.
import * as THREE from 'three';
import * as W from './world.js';
const { heightAt, normalAt, rockHit, clamp, lerp } = W, EDGE = W.EDGE || 430, MAP = W.SIZE || 1024;
const surfaceAt = W.surfaceAt || ((x, z, o) => { o.type = 0; o.grip = 1; o.soft = .8; o.rough = .3; return o; });

// Memory of the ground: where wheels have already pressed the sand down. Packed ruts roll easier and grip better.
const RN = 4096, packed = new Uint8Array(RN * RN), rk = RN / MAP;
export const ruts = {
  clear() { packed.fill(0); },
  at(x, z) { x = (x + MAP / 2) * rk - .5; z = (z + MAP / 2) * rk - .5; const i = Math.floor(x), j = Math.floor(z); if (i < 0 || j < 0 || i > RN - 2 || j > RN - 2) return 0; const u = x - i, v = z - j, o = j * RN + i; return ((packed[o] * (1 - u) + packed[o + 1] * u) * (1 - v) + (packed[o + RN] * (1 - u) + packed[o + RN + 1] * u) * v) / 255; },
  press(x, z, k) { const i = ((x + MAP / 2) * rk) | 0, j = ((z + MAP / 2) * rk) | 0; if (i < 0 || j < 0 || i >= RN || j >= RN) return; const o = j * RN + i; packed[o] = Math.min(255, packed[o] + k); },
};
// Round obstacles such as houses and poles: {x, z, r}
export const solids = [];
const V = () => new THREE.Vector3(), G = 9.81;
const f = V(), n = V(), up = V(), fw = V(), lf = V(), a = V(), r = V(), vp = V(), c = V(), wf = V(), wl = V(), F = V(), T = V(), tmp = V(), dq = new THREE.Quaternion(), qi = new THREE.Quaternion();
const GEARS = [3.4, 2.15, 1.55, 1.2, .96], REV = 3.3, IE = .2, IW = 1.7, IDLE = 95;   // rad/s, kg m2

export class Vehicle {
  constructor(spec) {
    this.s = spec; this.p = V(); this.q = new THREE.Quaternion(); this.v = V(); this.w = V(); this.gear = 0; this.rpm = 900; this.steer = 0; this.shift = 0; this.flip = 0; this.hit = 0; this.beta = 0; this.speed = 0; this.boundary = false;
    this.we = IDLE; this.rev = false; this.wait = 0; this.assist = 1; this.g = V(); this.surface = 0; this.clutch = 0; this.pv = V(); this.sf = { type: 0, grip: 1, soft: 1, rough: 0 };
    const m = spec.mass, L = spec.len, W = 1.8, h = 1.25; this.I = new THREE.Vector3(m / 12 * (L * L + h * h), m / 12 * (L * L + W * W) * 1.05, m / 12 * (W * W + h * h) * 1.25);
    this.k = m * G / 4 / .11;                 // springs sag 11 cm at rest
    this.c = 2 * .42 * Math.sqrt(this.k * m / 4);
    // per-axle suspension: rate k (N/m per wheel), preload c0 so static comp stays .11 m, split damping, bump stop, ARB (N/m)
    const S = Object.assign({ kF: this.k, kR: this.k, zbF: .42, zrF: .42, zbR: .42, zrR: .42, stopF: .24, stopR: .24, stopK: 7, arbF: 0, arbR: 0 }, spec.susp), Wst = m * G / 4, q4 = m / 4;
    const axle = (k, zb, zr, stop, arb) => ({ k, c0: .11 - Wst / k, cb: 2 * zb * Math.sqrt(k * q4), cr: 2 * zr * Math.sqrt(k * q4), stop, stopK: S.stopK, arb });
    this.sF = axle(S.kF, S.zbF, S.zrF, S.stopF, S.arbF); this.sR = axle(S.kR, S.zbR, S.zrR, S.stopR, S.arbR);
    this.wheels = [0, 1, 2, 3].map(i => ({ front: i < 2, x: (i % 2 ? -1 : 1) * spec.track, z: (i < 2 ? 1 : -1) * spec.wb, om: 0, spin: 0, comp: .11, Fz: 0, on: false, slip: 0, st: 0, c: V(), sv: V(), gv: V(), n: V(0, 1, 0), px: 0, pz: 0, has: false, d: 0, sink: 0, ky: 0, dig: 0, type: 0, wet: 0 }));
    this.drv = this.wheels.filter(w => spec.awd || !w.front);
  }
  place(x, z, yaw) { this.p.set(x, heightAt(x, z) + this.s.com + .05, z); const N = normalAt(x, z, V()); this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), N).multiply(dq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)); this.v.set(0, 0, 0); this.w.set(0, 0, 0); this.steer = 0; this.gear = 0; this.flip = 0; this.we = IDLE; this.rev = false; this.g.set(0, 0, 0); this.pv.set(0, 0, 0); for (const w of this.wheels) { w.om = 0; w.ky = 0; w.dig = 0; w.has = false; } }
  step(dt, inp) {
    const s = this.s; up.set(0, 1, 0).applyQuaternion(this.q); fw.set(0, 0, 1).applyQuaternion(this.q); lf.set(1, 0, 0).applyQuaternion(this.q);
    const vf = this.v.dot(fw), vl = this.v.dot(lf), sp = this.v.length(); this.speed = sp;
    this.beta = sp > 2 ? Math.atan2(vl, Math.abs(vf)) * (vf < 0 ? 0 : 1) : 0;
    // Steering. Caster lets the front wheels follow the slide; the assisted mode adds a helping hand.
    const A1 = this.assist, lock = lerp(.60, .27, clamp(sp / 34, 0, 1)), self = clamp(this.beta, -.75, .75) * clamp(sp / 8, 0, 1) * (inp.free ? .92 : A1 ? .62 : .42), want = clamp(inp.steer * lock + self, -.70, .70);
    this.steer += clamp(want - this.steer, -4.6 * dt, 4.6 * dt);
    // Pedals. Reverse needs the car stopped and the brake held a moment, like moving a lever.
    let th = inp.throttle, br = inp.brake; const still = Math.abs(vf) < .9;
    if (!this.rev) { this.wait = still && br > .3 && th < .1 && !inp.hand ? this.wait + dt : 0; if (this.wait > .35) { this.rev = true; this.wait = 0; } }
    else if (th > .1 && vf > -.9) { this.rev = false; this.gear = 0; }
    if (this.rev) { const t = th; th = br * .7; br = t; }
    this.load = th;
    // Engine with its own inertia, joined to the wheels through a slipping clutch
    const drv = this.drv; let om = 0; for (const w of drv) om += w.om / drv.length;
    const ratio = (this.rev ? -REV : GEARS[this.gear]) * s.final, wg = om * ratio; this.shift -= dt;
    this.rpm = this.we * 9.55; const x = this.rpm / 7000;
    if (!this.rev && this.shift < -.35) {
      const road = Math.max(Math.abs(vf), 1) / s.R * 9.55 * s.final, up1 = 3300 + 3500 * th;
      if (this.gear < 4 && this.rpm > up1 && road * GEARS[this.gear + 1] > 1500 + 1300 * th) { this.gear++; this.shift = .16; }
      else if (this.gear > 0 && road * GEARS[this.gear] < 1500 + 1500 * th && this.rpm < 3600) { this.gear--; this.shift = .14; }
    }
    this.clutch = this.shift > 0 || inp.hand && still ? 0 : Math.min(1, this.clutch + dt * 7);
    let pull = th; if (A1) { const spin = Math.abs(om * s.R) - Math.abs(vf), lim = 4.5 + .42 * Math.abs(vf); if (spin > lim) pull *= Math.max(.12, 1 - (spin - lim) / 7); }
    const te = s.torque * (.60 + 1.28 * x - .93 * x * x) * pull * (this.rpm > 7350 || this.shift > 0 ? 0 : 1) - s.torque * .13 * x * (1 - th) - (this.we > IDLE ? 6 : -Math.min(120, (IDLE - this.we) * 9));
    const bite = this.clutch * clamp((this.we - IDLE * .75) / 90 + (Math.abs(wg) > IDLE ? 1 : 0), 0, 1), tc = clamp((this.we - wg) * 3.2, -s.torque * 1.7, s.torque * 1.7) * bite;
    this.we = clamp(this.we + dt * (te - tc) / IE, 40, 790);
    // Differentials: part-locked rear, softer front, viscous centre on the four-wheel-drive cars
    const drive = tc * ratio, w0 = this.wheels; let tF = 0, tR = drive;
    if (s.awd) { const c2 = clamp(((w0[2].om + w0[3].om) - (w0[0].om + w0[1].om)) * 90, -900, 900); tF = drive * .4 + c2; tR = drive * .6 - c2; if (inp.hand) { tF = drive * .5; tR = drive * .5; } }
    const lsd = (l, r2, t, k) => clamp((l.om - r2.om) * 70, -(50 + k * Math.abs(t)), 50 + k * Math.abs(t));
    const eF = s.awd ? lsd(w0[0], w0[1], tF, .15) : 0, eR = lsd(w0[2], w0[3], tR, .38);
    w0[0].dT = tF / 2 - eF; w0[1].dT = tF / 2 + eF; w0[2].dT = tR / 2 - eR; w0[3].dT = tR / 2 + eR;
    F.set(0, -s.mass * G, 0).addScaledVector(this.v, -.44 * sp).addScaledVector(up, -.28 * sp * sp); T.set(0, 0, 0);
    let onG = 0;
    // anti-roll bars act on last tick's compressions (240 Hz, so the lag is negligible)
    const Wst = s.mass * G / 4, W4 = this.wheels, dF = (W4[0].comp - W4[1].comp) * this.sF.arb, dR = (W4[2].comp - W4[3].comp) * this.sR.arb;
    for (const w of this.wheels) {
      r.set(w.x, s.hub, w.z).applyQuaternion(this.q); a.copy(this.p).add(r);
      const sf = surfaceAt(a.x, a.z, this.sf), old = ruts.at(a.x, a.z), soft = sf.soft * (1 - .5 * old);
      const h = heightAt(a.x, a.z) - .03 * old * sf.soft + sf.rough * .013 * Math.sin(a.x * 6.7 + 2 * Math.sin(a.z * 2.9)) * Math.sin(a.z * 5.9 + a.x * 1.7); normalAt(a.x, a.z, n); w.n.copy(n); const un = Math.max(.25, up.dot(n)), L = s.rest + s.R, d = (a.y - h) * n.y / un, comp = L - d;
      w.st = w.front ? this.steer : 0; vp.copy(this.w).cross(r).add(this.v); w.gv.copy(vp);
      const dT = w.dT, vr = vp.dot(fw); let bT = br * s.mass * 1.15 * (w.front ? 1.3 : .7) + 5; if (A1 && br > .05 && Math.abs(vr) > 3 && Math.abs(w.om * s.R) < Math.abs(vr) * .72) bT *= .25; if (inp.hand && !w.front) bT += 2800;
      const I = IW; w.type = sf.type;
      if (comp <= 0) { w.on = false; w.Fz = 0; w.comp = 0; w.slip = 0; w.om += dT / I * dt; w.om -= clamp(w.om, -bT / I * dt, bT / I * dt); w.om = clamp(w.om, -220, 220); w.spin += w.om * dt; continue; }
      onG++; const rate = -vp.dot(n) / un; w.comp = Math.min(comp, .34);
      const A = w.front ? this.sF : this.sR, xs = comp - A.stop;
      let Fz = A.k * (Math.min(comp, A.stop) - A.c0) + (rate > 0 ? A.cb : A.cr) * clamp(rate, -4, 4);
      if (xs > 0) Fz += A.k * xs * (A.stopK + 60 * xs);                          // progressive bump stop
      Fz += (w.front ? dF : dR) * (w.x > 0 ? 1 : -1);                             // anti-roll bar: more-compressed side gains load
      Fz = clamp(Fz, 0, s.mass * G * 2.4); w.Fz = Fz; w.on = true;
      c.copy(a).addScaledVector(up, -d); w.c.copy(c);
      wf.copy(fw).multiplyScalar(Math.cos(w.st)).addScaledVector(lf, Math.sin(w.st)); wf.addScaledVector(n, -wf.dot(n)).normalize(); wl.copy(n).cross(wf);
      // Tyre. Loose sand gives a broad, late peak; asphalt a sharp early one. Side force needs a little rolling distance to build.
      const vx = vp.dot(wf), vy = vp.dot(wl), sx = w.om * s.R - vx, sy = -vy, den = Math.max(4, Math.abs(vx), Math.abs(w.om * s.R) * .8), peak = lerp(.12, .25, sf.soft);
      const kx = sx / den / peak, kt = sy / den / peak; w.ky += (kt - w.ky) * Math.min(1, dt * Math.max(26, Math.abs(vx) / .32)); const ky = w.ky, k = Math.hypot(kx, ky) + 1e-6;
      const mu = s.mu * sf.grip * (1 + .10 * old * sf.soft) * (w.front ? s.bal : s.rear) * (1.09 - .09 * Fz / Wst), g = k < 1 ? k * (2 - k) : 1 - lerp(.24, .09, sf.soft) * Math.min(1, (k - 1) / 2.5);
      const Fx = mu * Fz * g * kx / k; let Fy = mu * Fz * g * ky / k; Fy += Fz * .13 * sf.soft * clamp(sy / 7, -1, 1);        // ploughing sideways through sand
      const Kx = mu * Fz * 2 / (den * peak) * s.R * s.R, imp = 1 + dt * Kx / I;
      w.om += dt * (dT - Fx * s.R) / I / imp; const b = bT / I * dt; w.om -= clamp(w.om, -b, b); w.om = clamp(w.om, -260, 260);
      w.spin += w.om * dt; w.slip = Math.hypot(sx, sy);
      w.sv.copy(wf).multiplyScalar(-sx).addScaledVector(wl, -sy);                       // tyre surface velocity over the ground
      // Spinning on the spot digs the wheel in; keep moving, or ease off, to climb out
      w.dig = clamp(w.dig + dt * (soft * clamp((w.slip - 4) / 10, 0, 1) * clamp(1 - Math.abs(vx) / 4, 0, 1) * (A1 ? .035 : .09) - Math.abs(vx) * .03), 0, A1 ? .05 : .12);
      w.sink = clamp((.022 + .012 * Fz / Wst + .016 * w.slip) * (.25 + .75 * soft) + w.dig, .004, .2); ruts.press(c.x, c.z, 1 + (w.slip > 4 ? 0 : 1));
      const roll = Fz * ((sf.type === 4 ? .04 + Math.abs(vx) * .003 : 0) + .013 + soft * (.014 + .13 * w.sink + 1.6 * w.dig));                     // sinking costs speed
      f.copy(n).multiplyScalar(Fz).addScaledVector(wf, Fx - roll * clamp(vx, -1, 1)).addScaledVector(wl, Fy); F.add(f);
      tmp.copy(c).sub(this.p); T.add(vp.copy(tmp).cross(n).multiplyScalar(Fz)); tmp.addScaledVector(up, s.com * (A1 ? .72 : .55)); // roll centre above ground
      f.addScaledVector(n, -Fz); T.add(vp.copy(tmp).cross(f));
    }
    this.grounded = onG;
    // body contact with sand
    for (const [x, y, z] of s.hull) { r.set(x, y, z).applyQuaternion(this.q); a.copy(this.p).add(r); const pen = heightAt(a.x, a.z) - a.y; if (pen > 0) { vp.copy(this.w).cross(r).add(this.v); normalAt(a.x, a.z, n); const vn = vp.dot(n), N1 = clamp(pen * s.mass * 130 - vn * s.mass * 5, 0, s.mass * 60); tmp.copy(vp).addScaledVector(n, -vn); const vt = tmp.length(); f.copy(n).multiplyScalar(N1).addScaledVector(tmp, -N1 * .62 / Math.max(vt, .6)); if (N1 > s.mass * 25) this.scrape = 1; F.add(f); T.add(tmp.copy(r).cross(f)); } }
    // keep a slide catchable
    const yaw = this.w.dot(up), big = clamp((Math.abs(this.beta) - .75) * 2, 0, 1.6), wrong = Math.sign(yaw) === -Math.sign(this.beta) ? 1 : 0;
    // No drift helper here: slides come from the tyres, the weight and the engine. Only scrub from sand piling against the sills.
    if (onG > 1) T.addScaledVector(up, -yaw * this.I.y * (A1 ? .34 + wrong * big * 1.3 : .14 + wrong * big * .5));
    // Assisted mode keeps the car level with the ground: in the air, on landings and up on two wheels
    if (A1 && up.y > .1) { normalAt(this.p.x, this.p.z, n); tmp.copy(up).cross(n); const tilt = tmp.length(), air = onG < 2 ? 1 : 0, k = air ? 7 : clamp((tilt - .10) * 9, 0, 1) * 16, d = air ? 2.6 : k * .28; if (k > 0) { tmp.multiplyScalar(k); const yw = this.w.dot(up); tmp.addScaledVector(this.w, -d).addScaledVector(up, d * yw); T.addScaledVector(tmp, this.I.z * (onG > 1 ? 1 : 1.6)); } }
    // mountains and the edge of the map
    const hit = rockHit(this.p.x, this.p.z, 1.25); this.hit = 0; if (hit) { const vn = this.v.x * hit.nx + this.v.z * hit.nz; this.p.x += hit.nx * Math.min(hit.d, .3); this.p.z += hit.nz * Math.min(hit.d, .3); if (vn < 0) { this.v.x -= hit.nx * vn * 1.35; this.v.z -= hit.nz * vn * 1.35; this.v.multiplyScalar(.93); this.hit = -vn; } }
    for (const o of solids) { const dx = this.p.x - o.x, dz = this.p.z - o.z, m = o.r + 1.1, d2 = dx * dx + dz * dz; if (d2 < m * m) { const d = Math.sqrt(d2) || 1, nx = dx / d, nz = dz / d, vn = this.v.x * nx + this.v.z * nz; this.p.x += nx * Math.min(m - d, .3); this.p.z += nz * Math.min(m - d, .3); if (vn < 0) { this.v.x -= nx * vn * 1.25; this.v.z -= nz * vn * 1.25; this.w.y += (Math.random() - .5) * vn * .08; this.hit = Math.max(this.hit, -vn); } } }
    const R = Math.hypot(this.p.x, this.p.z); this.boundary = R > EDGE - 15; if (R > EDGE) { const e = (R - EDGE) * .35 * s.mass; F.x -= this.p.x / R * e; F.z -= this.p.z / R * e; }
    this.v.addScaledVector(F, dt / s.mass);
    qi.copy(this.q).invert(); T.applyQuaternion(qi); tmp.copy(this.w).applyQuaternion(qi); tmp.x += dt * T.x / this.I.x; tmp.y += dt * T.y / this.I.y; tmp.z += dt * T.z / this.I.z; tmp.multiplyScalar(1 - .25 * dt); this.w.copy(tmp).applyQuaternion(this.q); this.w.clampLength(0, 9);
    this.p.addScaledVector(this.v, dt); const wl2 = this.w.length(); if (wl2 > 1e-5) this.q.premultiply(dq.setFromAxisAngle(tmp.copy(this.w).divideScalar(wl2), wl2 * dt)).normalize();
    // what the driver's body feels, in car axes: x left, y up, z forward (m/s2)
    tmp.copy(this.v).sub(this.pv).divideScalar(dt); this.pv.copy(this.v); tmp.applyQuaternion(qi); this.g.lerp(tmp, Math.min(1, dt * 9)); this.surface = w0[2].type;
    this.flip = up.y < .35 ? this.flip + dt * (sp < 5 ? 1 : .5) : 0;
  }
  yaw() { fw.set(0, 0, 1).applyQuaternion(this.q); return Math.atan2(fw.x, fw.z); }
}
