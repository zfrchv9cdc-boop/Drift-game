// Things that happen on the road: trees that come down across it as you drive up, and boulders that roll in from the bank.
// Where they are comes from land.js (hazardsNear); this file moves them, draws them and makes them solid.
import * as THREE from 'three';
import { hazardsNear, hazardSolids, heightFast, clamp } from './world.js';
import { solids } from './physics.js';
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), A = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
export class Hazards {
  constructor(forest, fx, sound) { this.forest = forest; this.fx = fx; this.sound = sound; this.state = new Map(); this.list = []; this.z = 1e9; }
  reset() { this.state.clear(); this.z = 1e9; }
  // still: everything already lies where it ends up (races, the menu)
  update(me, dt, still) {
    if (Math.abs(me.p.z - this.z) > 12) { this.z = me.p.z; this.list = hazardsNear(this.z, 240).slice(0, 14); if (this.state.size > 300) this.state.clear(); }
    const trees = [], rocks = [], live = []; let shake = 0;
    for (const h of this.list) {
      let s = this.state.get(h.id); if (!s) this.state.set(h.id, s = { t: h.live && !still ? 0 : 1, a: .03, w: 0, on: false, new: true }); const fresh = s.new; s.new = false;
      const dx = h.x - me.p.x, dz = h.z - me.p.z, d = Math.hypot(dx, dz); if (fresh && d < 45) s.t = 1;      // never appears out of nowhere right in front of the car
      if (still && s.t < 1) s.t = 1;
      if (s.t < 1 && !s.on && d < clamp(12 + me.speed * 3.4, 30, 62) && dx * me.v.x + dz * me.v.z > 0) { s.on = true; this.sound.creak?.(h.type, clamp(1 - d / 90, .3, 1)); }
      const nx = Math.cos(h.yaw) * h.side, nz = -Math.sin(h.yaw) * h.side;      // from the middle of the road out to its side
      if (h.type === 'tree') {
        const L = 7 * h.s, r = L + h.tip, bx = h.x + nx * r, bz = h.z + nz * r, tx = h.x + nx * h.tip, tz = h.z + nz * h.tip, by = s.by ??= heightFast(bx, bz), ty = s.ty ??= heightFast(tx, tz), end = Math.PI / 2 - Math.atan2(ty + .22 - by, L);
        if (s.t >= 1) s.a = end; else if (s.on) { s.w += dt * 1.5 * 9.81 / L * Math.sin(s.a) * 1.25; s.a += s.w * dt;
          if (s.a >= end) { s.a = end; if (s.w > .5) { if (!s.hit) { s.hit = true; shake = clamp(1.2 - d / 45, 0, 1); this.sound.crash?.(clamp(1.1 - d / 70, .2, 1)); this.burst(bx, bz, tx, tz); } s.w *= -.16; } else { s.t = 1; } } }
        // the crown points at the road: tip over the axis that lies along the road
        X.set(-nz, 0, nx).negate(); A.setFromAxisAngle(X, s.a); if (X.set(0, 1, 0).applyQuaternion(A).dot(P.set(-nx, 0, -nz)) < 0) { X.set(-nz, 0, nx); A.setFromAxisAngle(X, s.a); }
        Q.setFromAxisAngle(Y, h.turn).premultiply(A); trees.push([M.compose(P.set(bx, by - .1, bz), Q, S.setScalar(h.s)).toArray(), h.turn]);
        if (s.a > 1.05) for (const o of s.solid ??= hazardSolids(h).map(o => ({ ...o, y1: heightFast(o.x, o.z) + 2.4 }))) live.push(o);
      } else {
        if (s.on && s.t < 1) { s.t = Math.min(1, s.t + dt / 2.1); if (!s.hit && s.t > .72) { s.hit = true; shake = .5 * clamp(1.2 - d / 40, 0, 1); this.sound.crash?.(.5 * clamp(1.1 - d / 70, .2, 1)); } }
        const u = s.t, k = u < .7 ? (u / .7) ** 1.7 * .86 : .86 + .14 * (1 - (1 - (u - .7) / .3) ** 2), o = 12 + (h.tip - 12) * k, x = h.x + nx * o, z = h.z + nz * o, hop = u < 1 ? Math.abs(Math.sin(k * 11)) * .7 * (1 - k) * (u > .05 ? 1 : 0) : 0;
        A.setFromAxisAngle(X.set(nz, 0, -nx), -(12 - o) / (.75 * h.s)); if (h.side) Q.setFromAxisAngle(Y, h.turn).premultiply(A); rocks.push([M.compose(P.set(x, heightFast(x, z) + .16 * h.s + hop, z), Q, S.setScalar(h.s)).toArray(), h.turn]);
        if (s.on && s.t < .95 && Math.random() < dt * 30) this.fx.d.add(x, P.y, z, -nx * 1.5, .6, -nz * 1.5, .25, 1.2, 1, .7);
        if (u > .1 || !h.live) live.push({ x, z, r: .74 * h.s, y1: P.y + 1.5 });
      }
    }
    this.forest.show(trees, rocks); solids.live = live; return shake;
  }
  burst(bx, bz, tx, tz) { for (let i = 0; i < 22; i++) { const u = Math.random(), x = bx + (tx - bx) * u, z = bz + (tz - bz) * u, y = heightFast(x, z) + .3; this.fx.d.add(x, y, z, (Math.random() - .5) * 5, .8 + Math.random() * 1.6, (Math.random() - .5) * 5, .30 + .3 * Math.random(), 1.4 + Math.random(), 1, .9); if (i % 2) { const g = this.fx.g, n = g.add(x, y, z, (Math.random() - .5) * 6, 2 + Math.random() * 3, (Math.random() - .5) * 6, .008 + .014 * Math.random(), 2.5, 0); g.seed[n] = Math.random() * .99; } } }
}
