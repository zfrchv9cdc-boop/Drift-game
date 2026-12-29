// Your own engine. For every car: how it is tuned and what is fitted, kept in the browser. Everything is free to change at any time.
// build(car) turns the choices into the numbers the physics runs on, so what the power curve shows is what the wheels get.
import { SPECS } from './specs.js';
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const SLIDERS = {
  ecu: ['Engine map', 'Pulls low', 'Revs high'], gear: ['Gearing', 'Climbs', 'Runs fast'], fly: ['Throttle', 'Calm', 'Sharp'], brake: ['Engine braking', 'Rolls free', 'Holds back'], ride: ['Suspension', 'Soft', 'Stiff'],
};
export const PARTS = {
  head: ['Engine', ['Standard', 'Ported head', 'High compression']],
  exhaust: ['Exhaust', ['Quiet', 'Sport', 'Open pipe']],
  cool: ['Radiator', ['Standard', 'Bigger', 'Expedition']],
  tyres: ['Tyres', ['All-terrain', 'Mud', 'Studded']],
};
export const BARS = [2.2, 1.6, 1.0];
const FRESH = () => ({ ecu: 0, gear: 0, fly: 0, brake: 0, ride: 0, head: 0, exhaust: 0, cool: 0, tyres: 0, bar: 1.6 });
export function curveAt(C, rpm) { for (let i = 1; i < C.length; i++) if (rpm < C[i][0]) return C[i - 1][1] + (C[i][1] - C[i - 1][1]) * clamp((rpm - C[i - 1][0]) / (C[i][0] - C[i - 1][0]), 0, 1); return C[C.length - 1][1]; }

export class Garage {
  constructor(store) { this.store = store; let d = null; try { d = JSON.parse(store.get('garage', 'null')); } catch { /* start fresh */ } this.cars = {}; for (const k in SPECS) { const c = this.cars[k] = FRESH(), o = d?.[k] || {}; for (const s in SLIDERS) if (Number.isFinite(o[s])) c[s] = clamp(Math.round(o[s]), -2, 2); for (const p in PARTS) if (PARTS[p][1][o[p]]) c[p] = o[p]; if (BARS.includes(o.bar)) c.bar = o.bar; } }
  save() { this.store.set('garage', JSON.stringify(this.cars)); }
  set(k, key, v) { this.cars[k][key] = v; this.save(); }
  reset(k) { this.cars[k] = FRESH(); this.save(); }
  build(k) {
    const b = SPECS[k], c = this.cars[k], S = b.susp, sp = 1 + c.ride * .13, dm = 1 + c.ride * .09, ex = [0, .045, .09][c.exhaust], hd = [1, 1.09, 1.17][c.head], red = Math.round(b.red + c.ecu * 280 + [0, 100, 250][c.head]);
    const curve = b.curve.map(([r, q]) => [r * (1 + c.ecu * .035), q * hd * (1 + c.ecu * .17 * (r / b.red - .52)) * (1 + ex * (r / b.red - .28) * 1.4)]);      // more at one end of the revs is paid for at the other
    return { ...b, key: k, red, curve, final: b.final * (1 - c.gear * .075), inertia: b.inertia * [1.75, 1.35, 1, .76, .58][c.fly + 2], hold: [.45, .7, 1, 1.35, 1.75][c.brake + 2] * [1, 1.03, 1.12][c.head], quick: [.55, .78, 1, 1.35, 1.8][c.fly + 2],
      cool: [1, 1.3, 1.65][c.cool] / [1, 1.08, 1.18][c.head], loud: [1, 1.35, 1.75][c.exhaust], grips: [[1, 1, 1, 1, 1, 1, 1, 1], [1.07, 1.20, .85, 1.03, 1.1, 1.06, .92, 1.14], [1.05, .95, 2.9, 1.10, 1, 1, .93, 1]][c.tyres],
      susp: { ...S, kF: S.kF * sp, kR: S.kR * sp, arbF: S.arbF * dm, arbR: S.arbR * dm } };
  }
  // what a dynamometer would print: torque (Nm) and power (hp) over the revs
  dyno(k, s = this.build(k)) { const o = []; let T = 0, P = 0, Tr = 0, Pr = 0; for (let r = 800; r <= s.red; r += 100) { const t = s.torque * 1.08 * curveAt(s.curve, r), p = t * r / 9549 * 1.36; o.push([r, t, p]); if (t > T) { T = t; Tr = r; } if (p > P) { P = p; Pr = r; } } return { s, pts: o, T, Tr, P, Pr }; }
}
