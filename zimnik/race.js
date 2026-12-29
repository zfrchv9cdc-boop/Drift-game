// Race: AI drivers, drift scoring, race rules and the gate flags. No DOM.
import * as THREE from 'three';
import { trackX, trackDir, heightAt, patch, dodge } from './world.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t;
/* ---------- the endless track as points every 3 m of z ---------- */
const STEP = 3, ALAT = 3.0, ABRAKE = 2.6, VTOP = 17, HORIZON = 40, memo = new Map();        // lateral grip, braking, top speed (m/s), look-ahead points
const pt = k => { let p = memo.get(k); if (p) return p; const z = k * STEP, a = trackDir(z), kk = o => Math.abs(trackDir(z + o + 4.5) - trackDir(z + o - 4.5)) / (9 / Math.max(.3, Math.cos(trackDir(z + o)))); let c = 0; for (let o = -9; o <= 9; o += 3) c = Math.max(c, kk(o)); p = { x: trackX(z), z, tx: Math.sin(a), tz: Math.cos(a), len: STEP / Math.cos(a), v: Math.min(Math.abs(dodge(z)) > .4 ? 7 : VTOP, Math.sqrt(ALAT / Math.max(c, 1e-4))) }; if (memo.size > 5000) memo.clear(); memo.set(k, p); return p; };
export const onTrack = z => pt(Math.round(z / STEP));
// highest speed that still lets the car brake down to every corner ahead
function limitAhead(j) { let best = VTOP, d = 0; for (let k = 0; k <= HORIZON; k++) { const p = pt(j + k); best = Math.min(best, Math.sqrt(p.v * p.v + 2 * ABRAKE * d)); d += p.len; } return best; }

/* ---------- AI driver ---------- */
function hash01(s, salt) { let h = 2166136261 ^ salt; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10007) / 10007; }
function nearest(x, z) { const c = Math.round(z / STEP); let best = c, bd = Infinity; for (let k = c - 14; k <= c + 14; k++) { const p = pt(k), d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = k; } } return { k: best, d: Math.sqrt(bd) }; }
function aiOf(v) {
  if (!v.ai) { const name = v.s?.name ?? 'car'; v.ai = { k: -1, d: 0, pace: .95 + .05 * hash01(name, 1), off: (hash01(name, 2) - .5) * .9, slow: 0, recoveries: 0 }; }
  return v.ai;
}
// Assisted driving: a light hand on the wheel that knows the road. It only leans the steering towards the track while the car is on it and pointing along it,
// and lets go as soon as the driver clearly wants to go somewhere else
export function lend(v, steer, hands) {
  const sp = v.speed, yaw = v.yaw(), fx = Math.sin(yaw), fz = Math.cos(yaw); if (v.rev || sp < 2) return steer;
  const n = nearest(v.p.x, v.p.z), o = pt(n.k), c = o.tx * fx + o.tz * fz, dir = c < 0 ? -1 : 1, on = clamp((7 - n.d) / 3, 0, 1) * clamp((Math.abs(c) - .55) / .25, 0, 1) * clamp((sp - 2) / 3, 0, 1); if (on <= 0) return steer;
  const P = pt(n.k + dir * Math.max(2, Math.round((5 + .6 * sp) * Math.abs(o.tz) / STEP))), off = dodge(P.z), dx = P.x + P.tz * off - v.p.x, dz = P.z - P.tx * off - v.p.z, lx = dx * fz - dz * fx, lz = dx * fx + dz * fz, want = clamp(Math.atan(4 * v.s.wb * lx / (lx * lx + lz * lz)) / Math.max(.08, v.lockNow || .6), -1, 1);
  const against = clamp((Math.abs(steer - want) - .7) / .5, 0, 1), k = on * (hands ? .16 * (1 - against) * (1 - .6 * Math.min(1, Math.abs(steer))) : .10);
  return steer + (want - steer) * k;
}
function recover(v, ai, why) {
  const p = pt(ai.k); ai.why = why;
  v.place(p.x + p.tz * ai.off, p.z - p.tx * ai.off, Math.atan2(p.tx, p.tz));
  ai.slow = 0; ai.recoveries++;
}
export function aiInput(v, dt) {
  const ai = aiOf(v), near = nearest(v.p.x, v.p.z);
  ai.k = near.k; ai.d = near.d;
  let sp = v.speed || 0;
  if (v.raceHold) ai.slow = 0;
  else {
    ai.slow = sp < 1.5 ? ai.slow + dt : 0;
    if (ai.slow > 3 || (v.flip || 0) > 2 || ai.d > 45) { recover(v, ai, ai.slow > 3 ? 'slow' : (v.flip || 0) > 2 ? 'flip' : 'off'); sp = 0; }
  }
  // pure pursuit toward a look-ahead point on this car's own line
  const yaw = v.yaw(), fx = Math.sin(yaw), fz = Math.cos(yaw);
  const ld = Math.max(6, 5 + .55 * sp), P = pt(ai.k + Math.round(ld / STEP));
  const dg = dodge(P.z), off = dg + ai.off * (1 - Math.abs(dg) / 1.9), tx = P.x + P.tz * off, tz = P.z - P.tx * off;
  const dx = tx - v.p.x, dz = tz - v.p.z, lx = dx * fz - dz * fx, lz = dx * fx + dz * fz;   // lx > 0 is left
  const delta = Math.atan(2 * (2 * v.s.wb) * lx / (lx * lx + lz * lz));
  const lock = Math.max(.08, v.lockNow || .6), steer = clamp(delta / lock, -1, 1);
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

/* ---------- race rules: a sprint along the track from wherever you are ---------- */
export class Race {
  constructor(vehicles, z0 = 0, length = 3000) { this.vehicles = vehicles; this.n = vehicles.length; this.length = length; this.k0 = Math.round(z0 / STEP); let L = 0, k = this.k0; while (L < length) L += pt(k++).len; this.k1 = k; this.z0 = this.k0 * STEP; this.z1 = k * STEP; this.state = 'countdown'; this.count = null; this.cd = 0; this.time = 0; this.place = 1; this.left = length; this.results = []; this.events = []; this.cars = vehicles.map(() => ({ finished: false, finishTime: null, place: 1, z: 0 })); }
  grid() { this.vehicles.forEach((v, i) => { const p = pt(this.k0 - 3 - i * 3), s = i & 1 ? .5 : -.5; v.place(p.x + p.tz * s, p.z - p.tx * s, Math.atan2(p.tx, p.tz)); }); }
  update(dt) {
    this.vehicles.forEach(v => { v.raceHold = this.state === 'countdown'; });
    if (this.state === 'countdown') { this.cd += dt; if (this.cd < 3) { const n = Math.ceil(3 - this.cd); if (n !== this.count) { this.count = n; this.events.push({ type: 'count', n }); } return; } this.state = 'go'; this.count = 0; this.events.push({ type: 'go' }); }
    this.time += dt; this.cars.forEach((c, i) => { const z = this.vehicles[i].p.z; if (!c.finished && z >= this.z1) { c.finished = true; c.finishTime = this.time - dt * clamp((z - this.z1) / Math.max(1e-3, z - c.z), 0, 1); } c.z = z; });
    this.cars.map((_, i) => i).sort((a, b) => { const A = this.cars[a], B = this.cars[b]; return A.finished && B.finished ? A.finishTime - B.finishTime : A.finished ? -1 : B.finished ? 1 : B.z - A.z; }).forEach((i, k) => { this.cars[i].place = k + 1; });
    const p = this.cars[0]; this.place = p.place; this.left = Math.max(0, (this.z1 - p.z) / (this.z1 - this.z0) * this.length);
    if (this.state === 'go' && p.finished) { this.state = 'done'; this.events.push({ type: 'finish', place: p.place, time: p.finishTime }); }
  }
}
/* ---------- start and finish: two spruce poles with a cloth banner ---------- */
export function makeGates() {
  const group = new THREE.Group(), wood = patch(new THREE.MeshStandardMaterial({ color: '#5a4636', roughness: .95 }), 'gate-pole', []), cloth = patch(new THREE.MeshStandardMaterial({ color: '#c4531c', roughness: .85, side: THREE.DoubleSide }), 'gate-flag', []), W = 7.6, gs = [0, 1].map(() => { const g = new THREE.Group(); for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.07, .11, 6.4, 9).translate(s * W / 2, 2.6, 0), wood); m.castShadow = true; g.add(m); } const b = new THREE.Mesh(new THREE.PlaneGeometry(W, .8, 24, 3).translate(0, 5, 0), cloth); b.castShadow = true; b.userData.p = Float32Array.from(b.geometry.attributes.position.array); g.add(b); g.userData.b = b; group.add(g); return g; });
  group.visible = false;
  return { group, set(race) { group.visible = !!race; if (race) [race.k0, race.k1].forEach((k, i) => { const p = pt(k); gs[i].position.set(p.x, heightAt(p.x, p.z), p.z); gs[i].rotation.y = Math.atan2(p.tx, p.tz); gs[i].userData.k = k; }); },
    update(time) { if (!group.visible) return; for (const g of gs) { const p = pt(g.userData.k); g.position.y = heightAt(p.x, p.z); const b = g.userData.b, a = b.geometry.attributes.position, q = b.userData.p; for (let i = 0; i < a.count; i++) { const u = q[i * 3] / W + .5, s = Math.sin(u * 3.1416); a.setXYZ(i, q[i * 3], q[i * 3 + 1] - .22 * s, .16 * s * Math.sin(time * 3.4 - u * 9 + q[i * 3 + 1] * 2)); } a.needsUpdate = true; b.geometry.computeVertexNormals(); } } };
}
