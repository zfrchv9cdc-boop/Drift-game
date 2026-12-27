// Race: AI drivers, drift scoring, race rules and the gate flags. No DOM.
import * as THREE from 'three';
import { course, gates, heightAt, patch } from './world.js';

const N = course.length, clamp = (x, a, b) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t;
const mod = k => ((k % N) + N) % N;

/* ---------- course geometry, computed once ---------- */
const STEP = (() => { let L = 0; for (let i = 0; i < N; i++) { const a = course[i], b = course[(i + 1) % N]; L += Math.hypot(b.x - a.x, b.z - a.z); } return L / N; })();
const TX = new Float32Array(N), TZ = new Float32Array(N);   // unit tangent along the course
for (let i = 0; i < N; i++) { const a = course[mod(i - 1)], b = course[mod(i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1; TX[i] = (b.x - a.x) / l; TZ[i] = (b.z - a.z) / l; }
const ALAT = 5, ABRAKE = 6, VTOP = 24, HORIZON = 40;        // lateral grip, braking, top speed (m/s), look-ahead points
const VMAX = new Float32Array(N);                           // corner speed limit per course point
{
  const K = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const p0 = course[mod(i - 3)], p1 = course[i], p2 = course[mod(i + 3)];
    const ax = p1.x - p0.x, az = p1.z - p0.z, bx = p2.x - p1.x, bz = p2.z - p1.z;
    K[i] = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) / ((Math.hypot(ax, az) + Math.hypot(bx, bz)) / 2);
  }
  for (let i = 0; i < N; i++) { let k = 0; for (let o = -3; o <= 3; o++) k = Math.max(k, K[mod(i + o)]); VMAX[i] = Math.min(VTOP, Math.sqrt(ALAT / Math.max(k, 1e-4))); }
}
// highest speed that still lets the car brake down to every corner ahead
function limitAhead(j) { let best = VTOP, d = 0; for (let k = 0; k <= HORIZON; k++) { const v = VMAX[mod(j + k)]; best = Math.min(best, Math.sqrt(v * v + 2 * ABRAKE * d)); d += STEP; } return best; }

/* ---------- AI driver ---------- */
function hash01(s, salt) { let h = 2166136261 ^ salt; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10007) / 10007; }
// nearest course index: windowed from the last index, global when lost (from < 0)
function nearest(x, z, from) {
  let best = -1, bd = Infinity;
  const scan = (a, b) => { for (let o = a; o <= b; o++) { const k = from < 0 ? o : mod(from + o), dx = course[k].x - x, dz = course[k].z - z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = k; } } };
  if (from < 0) scan(0, N - 1); else { scan(-10, 40); if (bd > 625) { bd = Infinity; scan(0, N - 1); } }
  return { k: best, d: Math.sqrt(bd) };
}
function aiOf(v) {
  if (!v.ai) { const name = v.s?.name ?? 'car'; v.ai = { k: -1, d: 0, pace: .95 + .05 * hash01(name, 1), off: (hash01(name, 2) - .5) * 2.8, slow: 0, recoveries: 0 }; }
  return v.ai;
}
function recover(v, ai, why) {
  const j = ai.k; ai.why = why;
  v.place(course[j].x + TZ[j] * ai.off, course[j].z - TX[j] * ai.off, Math.atan2(TX[j], TZ[j]));
  ai.slow = 0; ai.recoveries++;
}
export function aiInput(v, dt) {
  const ai = aiOf(v), near = nearest(v.p.x, v.p.z, ai.k);
  ai.k = near.k; ai.d = near.d;
  let sp = v.speed || 0;
  if (v.raceHold) ai.slow = 0;
  else {
    ai.slow = sp < 1.5 ? ai.slow + dt : 0;
    if (ai.slow > 3 || (v.flip || 0) > 2 || ai.d > 45) { recover(v, ai, ai.slow > 3 ? 'slow' : (v.flip || 0) > 2 ? 'flip' : 'off'); sp = 0; }
  }
  // pure pursuit toward a look-ahead point on this car's own line
  const yaw = v.yaw(), fx = Math.sin(yaw), fz = Math.cos(yaw);
  const ld = Math.max(6, 5 + .55 * sp), kt = mod(ai.k + Math.round(ld / STEP));
  const tx = course[kt].x + TZ[kt] * ai.off, tz = course[kt].z - TX[kt] * ai.off;
  const dx = tx - v.p.x, dz = tz - v.p.z, lx = dx * fz - dz * fx, lz = dx * fx + dz * fz;   // lx > 0 is left
  const delta = Math.atan(2 * (2 * v.s.wb) * lx / (lx * lx + lz * lz));
  const lock = lerp(.62, .30, clamp(sp / 32, 0, 1)), steer = clamp(delta / lock, -1, 1);
  if (v.raceHold) return { steer, throttle: 0, brake: 0, hand: true };
  const err = limitAhead(ai.k) * ai.pace - sp;
  let throttle = 0, brake = 0;
  if (err > 0) throttle = clamp(err * .5 + .1, 0, 1);
  else if (sp > 3) brake = clamp(-err * .3, 0, 1);   // never brake below 3 m/s: the gearbox would reverse
  return { steer, throttle, brake, hand: false };
}

/* ---------- drift scoring ---------- */
const DRIFT_K = 300 / (60 / 3.6 * 35);   // 35 degrees at 60 km/h scores 300 points per second at 1x
export class DriftScore {
  constructor() { this.reset(); }
  reset() { this.total = 0; this.best = 0; this.run = 0; this.mult = 1; this.angle = 0; this.active = false; this.held = 0; this.idle = 0; this.events = []; }
  bank() {
    if (this.run >= 100) { const p = Math.round(this.run); this.total += p; this.best = Math.max(this.best, p); this.events.push({ type: 'bank', points: p }); }
    this.run = 0; this.held = 0; this.mult = 1; this.idle = 0;
  }
  update(v, dt) {
    const ab = Math.abs(v.beta || 0), deg = ab * 180 / Math.PI;
    this.angle = deg;
    if ((v.hit || 0) > 4) {
      if (this.run >= 100) this.events.push({ type: 'lost', points: Math.round(this.run) });
      this.run = 0; this.held = 0; this.mult = 1; this.idle = 0; this.active = false; return;
    }
    const on = v.speed > 6 && ab >= .22 && ab <= 2.2 && (v.grounded || 0) >= 2;
    this.active = on;
    if (on) {
      this.idle = 0; this.mult = Math.min(5, 1 + .3 * this.held);
      this.run += v.speed * deg * DRIFT_K * this.mult * dt; this.held += dt;
    } else if (this.run > 0 && (this.idle += dt) >= .9) this.bank();   // 0.9 s grace before banking
  }
}

/* ---------- race rules ---------- */
export class Race {
  constructor(vehicles, laps = 2) {
    this.vehicles = vehicles; this.laps = laps; this.n = vehicles.length; this.total = 12 * laps + 1;   // checkpoints: start, then 12 per lap
    this.state = 'countdown'; this.count = null; this.cd = 0; this.time = 0;
    this.gate = 0; this.lap = 1; this.place = 1; this.dist = 0; this.results = []; this.events = [];
    this.cars = vehicles.map(() => ({ cp: 0, px: undefined, pz: undefined, lapsDone: 0, lap: 1, dist: 0, place: 1, finished: false, finishTime: null, splits: [] }));
  }
  // staggered two-wide grid behind gate 0
  grid() {
    const g = gates[0];
    this.vehicles.forEach((v, i) => {
      const row = i >> 1, side = i & 1 ? 1 : -1, back = 6 + 9 * row + (side > 0 ? 4.5 : 0);
      const k = mod(g.k - Math.round(back / STEP)), x = course[k].x + TZ[k] * 2.3 * side, z = course[k].z - TX[k] * 2.3 * side;
      v.place(x, z, Math.atan2(TX[k], TZ[k]));
      Object.assign(this.cars[i], { px: x, pz: z, cp: 0, lapsDone: 0, lap: 1, finished: false, finishTime: null, splits: [] });
    });
  }
  update(dt) {
    this.vehicles.forEach(v => { v.raceHold = this.state === 'countdown'; });
    if (this.state === 'countdown') {
      this.cd += dt;
      if (this.cd < 3) { const n = Math.ceil(3 - this.cd); if (n !== this.count) { this.count = n; this.events.push({ type: 'count', n }); } return; }
      this.state = 'go'; this.count = 0; this.events.push({ type: 'go' });
    }
    this.time += dt;
    for (let i = 0; i < this.n; i++) this.cross(i, dt);
    this.rank();
    const p = this.cars[0];
    this.gate = p.cp % 12; this.lap = p.lap; this.dist = p.dist;
    if (this.state === 'go' && p.finished) {
      this.state = 'done'; this.place = p.place;
      this.results = this.standings();
      this.events.push({ type: 'finish', place: p.place, time: p.finishTime });
    }
    this.place = p.place;
  }
  // gates count only in order; a segment from last to current position is tested, so fast cars cannot skip one
  cross(i, dt) {
    const v = this.vehicles[i], c = this.cars[i], x = v.p.x, z = v.p.z;
    if (c.px === undefined) { c.px = x; c.pz = z; }
    const px = c.px, pz = c.pz;
    while (!c.finished && c.cp < this.total) {
      const k = c.cp % 12, g = gates[k];
      const sa = (px - g.x) * g.dx + (pz - g.z) * g.dz, sb = (x - g.x) * g.dx + (z - g.z) * g.dz;
      if (!(sa < 0 && sb >= 0)) break;
      const f = sa / (sa - sb), cx = px + (x - px) * f, cz = pz + (z - pz) * f;
      if (Math.abs((cx - g.x) * g.dz - (cz - g.z) * g.dx) > 13) break;   // crossed too far from the gate centre
      const t = this.time - dt * (1 - f);
      c.cp++;
      if (i === 0) this.events.push({ type: 'gate', i: k });
      if (k === 0 && c.cp > 1) {
        c.lapsDone = (c.cp - 1) / 12; c.splits.push(t);
        if (c.cp < this.total && i === 0) this.events.push({ type: 'lap', lap: c.lapsDone });
        if (c.cp === this.total) { c.finished = true; c.finishTime = t; }
      }
    }
    c.lap = Math.min(this.laps, c.lapsDone + 1);
    if (c.finished) c.dist = 0;
    else { const g = gates[c.cp % 12]; c.dist = Math.hypot(g.x - x, g.z - z); }
    c.px = x; c.pz = z;
  }
  rank() {
    const order = this.cars.map((_, i) => i).sort((a, b) => {
      const A = this.cars[a], B = this.cars[b];
      if (A.finished || B.finished) return A.finished && B.finished ? A.finishTime - B.finishTime : A.finished ? -1 : 1;
      return B.cp - A.cp || A.dist - B.dist;
    });
    order.forEach((i, k) => { this.cars[i].place = k + 1; });
  }
  standings() {
    return this.cars.map((c, i) => ({ i, name: this.vehicles[i].s?.name, place: c.place, finished: c.finished, time: c.finished ? c.finishTime : null })).sort((a, b) => a.place - b.place);
  }
}

/* ---------- gate flags ---------- */
const FW = 2.1, FH = 1.25, POLE_H = 6.2, FLAG_TOP = 5.9, HALF_W = 9;
export function makeGates() {
  const group = new THREE.Group(), poleGeo = new THREE.CylinderGeometry(.07, .1, POLE_H, 8, 1);
  poleGeo.translate(0, POLE_H / 2, 0);
  const poleMat = patch(new THREE.MeshStandardMaterial({ color: '#7d6a58', roughness: .95 }), 'gate-pole', []);
  const mk = c => patch(new THREE.MeshStandardMaterial({ color: c, roughness: .85, side: THREE.DoubleSide }), 'gate-flag', []);
  const on = mk('#2fd3c4'), off = mk('#6e3640');
  const gs = gates.map((g, gi) => {
    const grp = new THREE.Group(), flags = [], lx = g.dz, lz = -g.dx;   // left of the course
    for (const side of [-1, 1]) {
      const x = g.x + lx * HALF_W * side, z = g.z + lz * HALF_W * side, y = heightAt(x, z);
      const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.set(x, y, z); pole.castShadow = true; grp.add(pole);
      const geo = new THREE.PlaneGeometry(FW, FH, 10, 4); geo.translate(FW / 2, -FH / 2, 0);   // hangs from the pole top, blown toward +x
      const f = new THREE.Mesh(geo, off); f.position.set(x, y + FLAG_TOP, z); f.castShadow = true;
      f.userData.base = Float32Array.from(geo.attributes.position.array); f.userData.ph = gi * .7 + side * .4; flags.push(f); grp.add(f);
    }
    group.add(grp); return { grp, flags };
  });
  function ripple(f, t) {
    const p = f.geometry.attributes.position, b = f.userData.base;
    for (let i = 0; i < p.count; i++) {
      const x = b[i * 3], u = x / FW, w = Math.sin(t * 5.5 - u * 7 + f.userData.ph) + .25 * Math.sin(t * 13 - u * 20 + f.userData.ph);
      p.setXYZ(i, x, b[i * 3 + 1] - .12 * u * u, b[i * 3 + 2] + (.12 + .45 * u) * u * w);
    }
    p.needsUpdate = true; f.geometry.computeVertexNormals();
  }
  return {
    group,
    update(time, activeIndex) {
      gs.forEach(({ grp, flags }, i) => {
        grp.visible = activeIndex >= 0;
        for (const f of flags) { f.material = i === activeIndex ? on : off; if (grp.visible) ripple(f, time); }
      });
    },
  };
}
