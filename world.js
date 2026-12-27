// World: procedural dunes, sandstone jebels, sky, light and shared shader code.
import * as THREE from 'three';
// Phones start on the light preset; the menu can change it.
const saved = (() => { try { return localStorage.getItem('rum-quality'); } catch { return null; } })();
export const LITE = saved ? saved !== 'high' : !!globalThis.matchMedia?.('(pointer: coarse)').matches;

/* ---------- noise ---------- */
export function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const P = new Uint8Array(512), GX = new Float32Array(256), GY = new Float32Array(256);
{ const r = rng(62), p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) P[i] = p[i & 255]; for (let i = 0; i < 256; i++) { const a = r() * 6.2832; GX[i] = Math.cos(a); GY[i] = Math.sin(a); } }
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
// gradient noise, about -0.7..0.7; per > 0 makes it tile
export function noise(x, y, per = 256) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, m = v => ((v % per) + per) % per & 255;
  const a = m(x0), b = m(x0 + 1), c = m(y0), d = m(y0 + 1);
  const g = (i, j, dx, dy) => { const h = P[P[i] + j]; return GX[h] * dx + GY[h] * dy; };
  const u = fade(fx), v = fade(fy);
  const n0 = g(a, c, fx, fy), n1 = g(b, c, fx - 1, fy), n2 = g(a, d, fx, fy - 1), n3 = g(b, d, fx - 1, fy - 1);
  return (n0 + (n1 - n0) * u) * (1 - v) + (n2 + (n3 - n2) * u) * v;
}
export function fbm(x, y, oct = 4, per = 256) { let s = 0, a = 1, n = 0; for (let i = 0; i < oct; i++) { s += a * noise(x, y, per); n += a; a *= .5; x *= 2; y *= 2; per *= 2; } return s / n; }
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

/* ---------- layout ---------- */
export const N = 1024, CELL = 2, SIZE = N * CELL, HALF = SIZE / 2, EDGE = 900;   // height samples every 2 m
const RIM = 20;                                        // the land levels off at this height at the map border
export const START = { x: 0, z: 0 };
// smooth polyline through control points, resampled every `step` metres, with arc length s
function path(pts, step, closed = false) {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], 0, p[1])), closed, 'centripetal'), n = Math.round(c.getLength() / step);
  let s = 0; const out = c.getSpacedPoints(n).map((p, i, a) => { if (i) s += Math.hypot(p.x - a[i - 1].x, p.z - a[i - 1].z); return { x: p.x, z: p.z, s }; });
  if (closed) out.pop(); return out;
}
const CANYON = [[200, -545], [120, -528], [45, -462], [-35, -425], [-85, -372], [-130, -330]];
const canyon = path(CANYON, 3), CL = canyon[canyon.length - 1].s;
export const roadPts = path([[1040, 420], [700, 300], [430, 340], [160, 232], [-55, 192], [-250, 282], [-450, 298], [-610, 150], [-645, -120], [-770, -340], [-1040, -430]], 4);
export const railPts = path([[-1040, 640], [-600, 540], [-200, 470], [200, 468], [520, 525], [1040, 590]], 4);
export const course = path([[0, 40], [40, 150], [160, 232], [330, 285], [500, 160], [640, -90], [560, -330], [390, -440], ...CANYON, [-290, -265], [-405, -90], [-425, 115], [-450, 298], [-250, 282], [-135, 220], [-85, 120], [-30, -20]], 3, true);   // race line
export const gates = [];
for (let i = 0; i < 12; i++) { const k = Math.round((i + .35) * course.length / 12) % course.length, a = course[k], b = course[(k + 2) % course.length], l = Math.hypot(b.x - a.x, b.z - a.z); gates.push({ x: a.x, z: a.z, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l, k }); }
const nearest = (list, x, z) => { let m = 1e12; for (let i = 0; i < list.length; i += 3) { const d = (list[i].x - x) ** 2 + (list[i].z - z) ** 2; if (d < m) m = d; } return Math.sqrt(m); };
const courseDist = (x, z) => nearest(course, x, z);
export const sites = [
  { id: 'camp', x: -125, z: -105, yaw: .9, r: 20 }, { id: 'station', x: 20, z: 440, yaw: 0, r: 26 }, { id: 'village', x: -730, z: 40, yaw: 1.5, r: 45 },
  { id: 'arch', x: 330, z: -190, yaw: -.6, r: 26 }, { id: 'ruin', x: -330, z: -520, yaw: .4, r: 20 }, { id: 'palms', x: 250, z: 120, yaw: 0, r: 30 },
  { id: 'bridge', x: 520, z: 525, yaw: 1.77, r: 14 },
];
const PAN = { x: -400, z: 90, rx: 235, rz: 200 };
const panMask = (x, z) => 1 - smooth(.82, 1.12, Math.hypot((x - PAN.x) / PAN.rx, (z - PAN.z) / PAN.rz) + .25 * noise(x * .012, z * .012));
// canyon half width at arc length s, and wall height
const canW = s => 10.4 + 2.6 * noise(s * .03, 3.7), canH = s => 26 * smooth(0, 45, s) * smooth(0, 45, CL - s) * (1 + .35 * noise(s * .02, 9));
function canyonAt(x, z) {        // signed distance from the centreline and arc length
  if (x < -200 || x > 275 || z < -620 || z > -250) return null;
  let m = 1e12, k = 0; for (let i = 0; i < canyon.length - 1; i++) { const d = (canyon[i].x - x) ** 2 + (canyon[i].z - z) ** 2; if (d < m) { m = d; k = i; } }
  const a = canyon[k], b = canyon[k + 1], l = Math.hypot(b.x - a.x, b.z - a.z), tx = (b.x - a.x) / l, tz = (b.z - a.z) / l, t = (x - a.x) * tx + (z - a.z) * tz, lat = (x - a.x) * -tz + (z - a.z) * tx;
  return { lat, s: a.s + t, nx: -tz, nz: tx, end: a.s + t < 0 || a.s + t > CL };
}

/* ---------- jebels ---------- */
export const rocks = [], posts = [];     // posts: round obstacles (arch legs)
const arches = [{ x: -170, z: -640, yaw: .3, span: 17, h: 24, r: 5 }, { x: 760, z: 80, yaw: 1.2, span: 22, h: 30, r: 6.5 }];
for (const a of arches) for (const k of [-1, 1]) posts.push({ x: a.x + Math.cos(a.yaw) * a.span * k, z: a.z + Math.sin(a.yaw) * a.span * k, r: a.r * 1.35 });
{
  const r = rng(1917);
  for (let tries = 0; rocks.length < 52 && tries < 9000; tries++) {
    const a = r() * 6.283, d = 90 + Math.sqrt(r()) * 850, x = Math.cos(a) * d, z = Math.sin(a) * d, tower = r() < .2, R = tower ? 13 + r() * 8 : 16 + r() * r() * 44, reach = R * 1.6;
    if (courseDist(x, z) < reach + 14 || nearest(roadPts, x, z) < reach + 8 || nearest(railPts, x, z) < reach + 8 || nearest(canyon, x, z) < reach + 50 || panMask(x, z) > 0 || Math.hypot(x, z) < reach + 45) continue;
    if (sites.some(o => Math.hypot(o.x - x, o.z - z) < o.r + reach + 6) || arches.some(o => Math.hypot(o.x - x, o.z - z) < 40 + reach)) continue;
    if (rocks.some(o => Math.hypot(o.x - x, o.z - z) < (o.R + R) * 1.25)) continue;
    rocks.push({ x, z, R, H: tower ? R * (2 + r()) : R * (.8 + r() * .7) + 6, s: r() * 100, el: .7 + r() * .6, rot: r() * 3.14, split: tower || r() < .12, sa: r() * 6.28 });
  }
  for (let i = 0; i < 46; i++) { const a = (i + r() * .7) / 46 * 6.283, d = 1180 + r() * 170 + (i % 2) * 190, R = 60 + r() * 75; rocks.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, R, H: 75 + r() * 150, s: r() * 100, el: .7 + r() * .7, rot: a, far: true, split: r() < .25, sa: r() * 6.28 }); }
}
// outline radius of a jebel at angle th, at height fraction y: low talus apron, sheer faces, ledges, flat top
function rockR(o, th, y) {
  const c = Math.cos(th), s = Math.sin(th);
  const n1 = noise(c * 1.1 + o.s, s * 1.1 + o.s * 2), n2 = noise(c * 2.6 + o.s, s * 2.6 - o.s), buttress = smooth(-.04, .04, n2) - .5;
  const r = o.R * (1 + .4 * n1 + .18 * n2 + .16 * buttress + .08 * noise(c * 7 + o.s * 3, s * 7));
  let w = .9 + .5 * Math.pow(1 - Math.min(1, y / .2), 1.8);
  w -= .14 * smooth(.0, .03, y - .5 - .9 * noise(c * 1.7 - o.s, s * 1.7)) + .1 * smooth(0, .025, y - .76 - .6 * noise(c * 2.3 + 5, s * 2.3 + o.s));   // set-back ledges
  w *= 1 - .1 * smooth(.93, 1, y);
  if (o.split) w *= 1 - .8 * smooth(.3, .62, y) * Math.exp(-(Math.cos(th - o.sa) ** 2) * 22);
  return r * w;
}
const rockLocal = (o, x, z) => { const dx = x - o.x, dz = z - o.z, c = Math.cos(o.rot), s = Math.sin(o.rot); return [(dx * c + dz * s) / o.el, -dx * s + dz * c]; };
export function rockHit(x, z, pad = 0) {      // push-out vector if a point is inside a jebel, arch leg or canyon wall
  const q = canyonAt(x, z);
  if (q && !q.end && canH(q.s) > 4) { const w = canW(q.s) - pad, a = Math.abs(q.lat), outer = canW(q.s) + 30 + pad; if (a > w && a < outer) { const side = Math.sign(q.lat), inward = a - w < outer - a, k = inward ? -side : side; return { nx: q.nx * k, nz: q.nz * k, d: inward ? a - w : outer - a }; } }
  for (const o of posts) { const dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz), rr = o.r + pad; if (d < rr) return { nx: dx / (d || 1), nz: dz / (d || 1), d: rr - d }; }
  for (const o of rocks) {
    const dx = x - o.x, dz = z - o.z; if (dx * dx + dz * dz > (o.R * 2.6 + pad) ** 2) continue;
    const [lx, lz] = rockLocal(o, x, z), d = Math.hypot(lx, lz), rr = rockR(o, Math.atan2(lz, lx), .1) + pad;
    if (d < rr) { const l = Math.hypot(dx, dz) || 1; return { nx: dx / l, nz: dz / l, d: (rr - d) }; }
  }
  return null;
}

/* ---------- height field ---------- */
export const H = new Float32Array(N * N);
const SURF = new Float32Array(N * N * 4);   // road: signed offset, arc length, edge distance; ground: +1 cracked pan, -1 gravel
function dune(x, z) {
  // transverse dunes: long windward slope, steep slip face; wind blows along +x
  const warp = 55 * noise(z * .0075, x * .003) + 16 * noise(z * .024 + 7, x * .01);
  const sea = smooth(150, 420, x - .25 * z) * (1 - smooth(-.5, -.1, -z / 1000));
  const amp = Math.max(smooth(-.18, .34, fbm(x * .0052 + 3, z * .0052, 3)), sea * .85) * (1 + .7 * sea);
  let p = (x + warp) / 82; p -= Math.floor(p);
  const f = p < .7 ? smooth(0, .7, p) * .75 + (p / .7) * .25 : 1 - smooth(.7, 1, p);
  let q = (x + warp * .4 + 9 * noise(z * .05, x * .02)) / 21; q -= Math.floor(q);
  const g = q < .68 ? q / .68 : 1 - smooth(.68, 1, q);
  return f * amp * 8.2 + g * .55 * smooth(.02, .3, noise(x * .012 + 40, z * .012) + .25) + 15 * fbm(x * .0034, z * .0034 + 9, 2) + .35 * noise(x * .06, z * .06);
}
{
  const gravel = new Float32Array(N * N), stamp = (cx, cz, R, fn) => { const i0 = Math.max(0, Math.floor((cx - R + HALF) / CELL)), i1 = Math.min(N - 1, Math.ceil((cx + R + HALF) / CELL)), j0 = Math.max(0, Math.floor((cz - R + HALF) / CELL)), j1 = Math.min(N - 1, Math.ceil((cz + R + HALF) / CELL)); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * N + i, i * CELL - HALF, j * CELL - HALF); };
  for (const o of rocks) if (!o.far) stamp(o.x, o.z, o.R * 3.2, (k, x, z) => { gravel[k] = Math.max(gravel[k], smooth(2.5, 1.6, Math.hypot(x - o.x, z - o.z) / o.R + .9 * noise(x * .02, z * .02))); });
  for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) {
    const x = i * CELL - HALF, z = j * CELL - HALF, d = Math.hypot(x, z), pan = panMask(x, z);
    const plain = smooth(.05, .22, noise(x * .004 + 11, z * .004 + 5)) * smooth(160, 320, -z - x * .2);
    const gv = Math.max(gravel[k], plain) * (1 - pan) * smooth(50, 100, d);
    let h = dune(x, z);
    h = lerp(h, 15 * fbm(x * .0034, z * .0034 + 9, 2) + .5 * noise(x * .05, z * .05) + .2 * noise(x * .17, z * .17), gv * .8);
    h = lerp(h, 2, 1 - smooth(14, 75, d));                 // calm start pan
    h = lerp(h, 1.4, smooth(0, .8, pan));                  // flat mud pan
    h += 14 * smooth(820, 990, d) ** 1.5;
    H[k] = lerp(h, RIM, smooth(940, 1018, Math.max(Math.abs(x), Math.abs(z))));
    gravel[k] = gv; SURF[k * 4] = 20; SURF[k * 4 + 2] = 20; SURF[k * 4 + 3] = pan > .02 ? pan : -gv;
  }
  for (const o of rocks) if (!o.far) stamp(o.x, o.z, o.R * 2.6, (k, x, z) => { H[k] += 2.6 * smooth(2.4, .9, Math.hypot(x - o.x, z - o.z) / o.R) * (o.R / 26); });   // sand banks up against rock
  for (const o of sites) if (o.id !== 'bridge') { const h0 = heightFast(o.x, o.z); stamp(o.x, o.z, o.r * 2.2, (k, x, z) => { H[k] = lerp(H[k], h0, smooth(o.r * 2.1, o.r, Math.hypot(x - o.x, z - o.z))); }); }
  // nearest point of a polyline for every sample within R of it
  const field = (pts, R) => { const d = new Float32Array(N * N).fill(1e9), lat = new Float32Array(N * N), s = new Float32Array(N * N), y = new Float32Array(N * N);
    const raw = pts.map(p => heightFast(p.x, p.z)), prof = raw.map((_, i) => { let t = 0, n = 0; for (let o = -14; o <= 14; o++) { t += raw[clamp(i + o, 0, raw.length - 1)]; n++; } return t / n; });
    for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; stamp((a.x + b.x) / 2, (a.z + b.z) / 2, R, (k, x, z) => { const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / L2, 0, 1), ex = x - a.x - dx * t, ez = z - a.z - dz * t, e = Math.hypot(ex, ez); if (e < d[k]) { d[k] = e; lat[k] = Math.sign(dx * ez - dz * ex) * e; s[k] = a.s + t * (b.s - a.s); y[k] = lerp(prof[i], prof[i + 1], t); } }); }
    return { d, lat, s, y };
  };
  const can = field(canyon, 40); for (let k = 0; k < N * N; k++) if (can.d[k] < 40) { H[k] = lerp(H[k], can.y[k] + .15 * noise(k % N * .4, (k / N | 0) * .4), smooth(38, 18, can.d[k])); if (can.d[k] < 16) SURF[k * 4 + 3] = 0; }   // soft wadi sand between the walls
  const road = field(roadPts, 30); for (let k = 0; k < N * N; k++) if (road.d[k] < 30) {
    H[k] = lerp(H[k], road.y[k], smooth(26, 5.5, road.d[k]));
    const s = road.s[k], drift = 3.3 * smooth(-.1, .38, noise(s * .07, road.lat[k] > 0 ? 3.3 : 17.7)) * smooth(1.2, 3.4, road.d[k]);   // sand creeping over the edges
    SURF[k * 4] = road.lat[k]; SURF[k * 4 + 1] = s; SURF[k * 4 + 2] = Math.min(20, road.d[k] + drift); if (road.d[k] < 7) SURF[k * 4 + 3] = 0;
  }
  const rail = field(railPts, 32); for (let k = 0; k < N * N; k++) if (rail.d[k] < 32) { H[k] = lerp(lerp(H[k], rail.y[k], smooth(30, 9, rail.d[k])), rail.y[k] + 1.3, smooth(6.5, 2.4, rail.d[k])); if (rail.d[k] < 5.5) SURF[k * 4 + 3] = -1; }
}
// cubic B-spline sample; the terrain shader does exactly the same, so wheels touch what you see
export function heightAt(x, z) {
  x = (x + HALF) / CELL; z = (z + HALF) / CELL; const i = Math.floor(x), j = Math.floor(z), a = x - i, b = z - j;
  const w0 = (1 - a) ** 3 / 6, w1 = (3 * a * a * a - 6 * a * a + 4) / 6, w3 = a * a * a / 6, w2 = 1 - w0 - w1 - w3;
  const v0 = (1 - b) ** 3 / 6, v1 = (3 * b * b * b - 6 * b * b + 4) / 6, v3 = b * b * b / 6, v2 = 1 - v0 - v1 - v3;
  const row = jj => { const o = clamp(jj, 0, N - 1) * N; return w0 * H[o + clamp(i - 1, 0, N - 1)] + w1 * H[o + clamp(i, 0, N - 1)] + w2 * H[o + clamp(i + 1, 0, N - 1)] + w3 * H[o + clamp(i + 2, 0, N - 1)]; };
  return v0 * row(j - 1) + v1 * row(j) + v2 * row(j + 1) + v3 * row(j + 2);
}
export function heightFast(x, z) { const fx = clamp((x + HALF) / CELL, 0, N - 1.001), fz = clamp((z + HALF) / CELL, 0, N - 1.001), i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = j * N + i; return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + N] * (1 - a) + H[o + N + 1] * a) * b; }
export function normalAt(x, z, out) { const e = .3; return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize(); }

/* ---------- what the tyres are on ---------- */
const GRIP = [1, 1.2, 1.05, 1.35], SOFT = [.8, .08, .3, 0], ROUGH = [.25, .15, .8, .03];
export function surfaceAt(x, z, out = {}) {
  const fx = clamp((x + HALF) / CELL, 0, N - 1.001), fz = clamp((z + HALF) / CELL, 0, N - 1.001), i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, o = (j * N + i) * 4, W = N * 4;
  const at = c => (SURF[o + c] * (1 - a) + SURF[o + 4 + c] * a) * (1 - b) + (SURF[o + W + c] * (1 - a) + SURF[o + W + 4 + c] * a) * b;
  const g = at(3), t = at(2) < 3.5 ? 3 : g > .5 ? 1 : g < -.5 ? 2 : 0;
  out.type = t; out.grip = GRIP[t]; out.soft = t ? SOFT[t] : .6 + .4 * smooth(-.2, .3, noise(x * .01, z * .01)); out.rough = ROUGH[t]; return out;
}

/* ---------- time of day ---------- */
const C = h => new THREE.Color(h);
export const TIMES = {
  golden: { name: 'Golden hour', el: 15, az: 38, sun: C('#ffb679'), sunI: 5.6, zen: C('#3f6f9f'), hor: C('#e9b48c'), glow: C('#ff9a4a'), ground: C('#a8613c'), env: .85, exp: .92, fog: .00082, stars: 0 },
  noon: { name: 'Midday', el: 58, az: 60, sun: C('#ffe4c4'), sunI: 3.7, zen: C('#2a68b0'), hor: C('#c2cbd0'), glow: C('#fff2d8'), ground: C('#b8764c'), env: .75, exp: .72, fog: .00062, stars: 0 },
  moon: { name: 'Moonlight', el: 34, az: 25, sun: C('#a9c4ff'), sunI: 2.1, zen: C('#0a1530'), hor: C('#2c3c5c'), glow: C('#7f9bd6'), ground: C('#1e1a20'), env: 1, exp: 1.4, fog: .00085, stars: 1 },
};
export const U = {   // uniforms shared by every material
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uZen: { value: C('#fff') }, uHor: { value: C('#fff') }, uGlow: { value: C('#fff') }, uGround: { value: C('#fff') }, uSunCol: { value: C('#fff') },
  uFog: { value: .001 }, uStars: { value: 0 }, uTime: { value: 0 }, uEnvI: { value: 1 },
  uNoise: { value: null }, uGrit: { value: null }, uSurf: { value: null }, uDetail: { value: null }, uHmap: { value: null }, uSlope: { value: null },
  uDef: { value: null }, uDefFar: { value: null }, uOrg: { value: new THREE.Vector2() }, uWin: { value: 80 }, uDefPx: { value: 1 / 2048 },
  uGrid: { value: new THREE.Vector2() }, uCar: { value: [0, 1, 2].map(() => new THREE.Vector4(9999, 9999, 0, 1)) }, uCarY: { value: new THREE.Vector3(99, 99, 99) },
};
const SKY = /* glsl */`
uniform vec3 uSun,uZen,uHor,uGlow,uGround,uSunCol; uniform float uFog,uStars,uTime;
vec3 skyCol(vec3 d){
  float y=max(d.y,0.), s=max(dot(d,uSun),0.);
  vec3 c=mix(uHor,uZen,1.-exp(-y*3.6));
  return c+uGlow*(.34*pow(s,5.)*exp(-y*2.4)+.5*pow(s,90.));
}`;
// Fog = aerial perspective: distance fades to the sky colour in that direction.
THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vFogW;\n#endif';
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\nvFogW=mvPosition.xyz*mat3(viewMatrix);\n#endif';
THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\nvarying vec3 vFogW;\n' + SKY + '\n#endif';
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
{ float fd=length(vFogW); vec3 dd=vFogW/fd; dd.y=max(dd.y,.015); dd=normalize(dd);
  gl_FragColor.rgb=mix(gl_FragColor.rgb,skyCol(dd)*mix(.93,.68,uStars),min(.86,1.-exp(-pow(fd*uFog,1.25)))); }
#endif`;
// Sun shadows: percentage-closer soft shadows. Blocker search sets the blur, so edges
// are sharp where the car touches sand and soften with distance, without stair-steps.
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment
  .replace('float getShadow(', /* glsl */`
  float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
  float pcss(sampler2D m, vec2 size, vec2 uv, float z, float rad){
    float rot=ign(gl_FragCoord.xy)*6.2832, sum=0., cnt=0.; 
    for(int i=0;i<${LITE ? 5 : 8};i++){ float r=sqrt((float(i)+.5)/${LITE ? '5' : '8'}.), a=float(i)*2.39996+rot; float d=unpackRGBAToDepth(texture2D(m,uv+r*.012*rad*vec2(cos(a),sin(a)))); if(d<z){sum+=d;cnt+=1.;} }
    if(cnt<.5) return 1.;
    float pen=clamp((z-sum/cnt)*.16*rad,1.1/size.x,.014*rad), s=0.;
    for(int i=0;i<${LITE ? 12 : 18};i++){ float r=sqrt((float(i)+.5)/${LITE ? '12' : '18'}.), a=float(i)*2.39996+rot; s+=texture2DCompare(m,uv+r*pen*vec2(cos(a),sin(a)),z); }
    return s/${LITE ? '12' : '18'}.;
  }
  float getShadow(`)
  .replace('#if defined( SHADOWMAP_TYPE_PCF )', '#if defined( SHADOWMAP_TYPE_PCF )\nshadow=pcss(shadowMap,shadowMapSize,shadowCoord.xy,shadowCoord.z,shadowRadius);\n#elif defined( SHADOWMAP_TYPE_OLD )');

// give a material the shared uniforms plus code edits
export function patch(mat, key, edits, extra = {}) {
  mat.onBeforeCompile = s => { Object.assign(s.uniforms, U, extra); for (const [k, find, rep, mode] of edits) { const at = '#include <' + find + '>'; if (!s[k].includes(at)) throw Error('chunk ' + find); s[k] = s[k].replace(at, mode === 'after' ? at + '\n' + rep : mode === 'replace' ? rep : rep + '\n' + at); } };
  mat.customProgramCacheKey = () => key; return mat;
}

/* ---------- textures made from noise ---------- */
function dataTex(arr, n, type, fmt = THREE.RGBAFormat) { const t = new THREE.DataTexture(arr, n, n, fmt, type); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }
export function makeTextures(renderer) {
  const an = renderer.capabilities.getMaxAnisotropy();
  let n = 512, a = new Uint8Array(n * n * 4), r = rng(5);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = i / n, v = j / n, o = (j * n + i) * 4; a[o] = clamp(128 + 230 * fbm(u * 6, v * 6, 5, 6), 0, 255); a[o + 1] = r() * 255; a[o + 2] = clamp(128 + 230 * fbm(u * 5 + .5, v * 5, 3, 5), 0, 255); a[o + 3] = clamp(128 + 250 * noise(u * 32, v * 32, 32), 0, 255); }
  let t = dataTex(a, n, THREE.UnsignedByteType); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = Math.min(8, an); t.needsUpdate = true; U.uNoise.value = t;
  // sand detail over 2.6 m: normal.xz, ripple height, roughness
  n = 1024; const h = new Float32Array(n * n), rip = new Float32Array(n * n); a = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i / n, v = j / n; let p = u * 20 + 1.5 * noise(u * 4, v * 5, 20) + .8 * noise(u * 8 + 3, v * 11, 88); p -= Math.floor(p);
    const w = p < .66 ? p / .66 : 1 - smooth(.66, 1, p), am = .62 + .6 * noise(u * 5 + 9, v * 5, 5);
    rip[j * n + i] = w * am; h[j * n + i] = w * am * .0085 + (r() - .5) * .0007 + .003 * noise(u * 64, v * 64, 64);
  }
  const px = 2.6 / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = (j * n + i) * 4, L = h[j * n + (i + n - 1) % n], R = h[j * n + (i + 1) % n], D = h[((j + n - 1) % n) * n + i], Up = h[((j + 1) % n) * n + i];
    a[o] = clamp(128 + 127 * (L - R) / (2 * px), 0, 255); a[o + 1] = clamp(128 + 127 * (D - Up) / (2 * px), 0, 255); a[o + 2] = clamp(rip[j * n + i] * 220, 0, 255); a[o + 3] = clamp(255 * (.80 + .13 * rip[j * n + i] + .16 * (r() - .5)), 0, 255);
  }
  t = dataTex(a, n, THREE.UnsignedByteType); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = Math.min(12, an); t.needsUpdate = true; U.uDetail.value = t;
  // grit over 4 m: cracked mud (edge distance), pebble height, pebble tint, grain
  { const m = 512, g = new Uint8Array(m * m * 4), q = rng(12);
    const cells = c => { const pts = new Float32Array(c * c * 3); for (let i = 0; i < pts.length; i++) pts[i] = q(); return (u, v) => { const x = u * c, y = v * c, i = Math.floor(x), j = Math.floor(y); let f1 = 9, f2 = 9, id = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const k = (((j + b + c) % c) * c + (i + a + c) % c) * 3, d = Math.hypot(i + a + pts[k] - x, j + b + pts[k + 1] - y); if (d < f1) { f2 = f1; f1 = d; id = pts[k + 2]; } else if (d < f2) f2 = d; } return [f1, f2, id]; }; };
    const mud = cells(6), peb = cells(26);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const u = i / m, v = j / m, o = (j * m + i) * 4, w = .035 * noise(u * 24, v * 24, 24), c = mud((u + w + 1) % 1, (v - w + 1) % 1), p = peb(u, v); g[o] = clamp((c[1] - c[0]) * 420, 0, 255); g[o + 1] = 255 * Math.sqrt(Math.max(0, 1 - (p[0] / (.25 + .4 * p[2])) ** 2)); g[o + 2] = p[2] * 255; g[o + 3] = q() * 255; }
    const gt = dataTex(g, m, THREE.UnsignedByteType); gt.generateMipmaps = true; gt.minFilter = THREE.LinearMipmapLinearFilter; gt.magFilter = THREE.LinearFilter; gt.anisotropy = Math.min(8, an); gt.needsUpdate = true; U.uGrit.value = gt; }
  { const half = new Uint16Array(SURF.length); for (let i = 0; i < SURF.length; i++) half[i] = THREE.DataUtils.toHalfFloat(SURF[i]); const st = new THREE.DataTexture(half, N, N, THREE.RGBAFormat, THREE.HalfFloatType); st.minFilter = st.magFilter = THREE.LinearFilter; st.needsUpdate = true; U.uSurf.value = st; }
  t = new THREE.DataTexture(H, N, N, THREE.RedFormat, THREE.FloatType); t.needsUpdate = true; U.uHmap.value = t;
  t = new THREE.DataTexture(new Uint16Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; U.uSlope.value = t;
}
const solid = Float32Array.from(H);
{
  const put = (cx, cz, R, fn) => { for (let j = Math.max(0, Math.floor((cz - R + HALF) / CELL)); j < Math.min(N, (cz + R + HALF) / CELL); j++) for (let i = Math.max(0, Math.floor((cx - R + HALF) / CELL)); i < Math.min(N, (cx + R + HALF) / CELL); i++) { const h = fn(i * CELL - HALF, j * CELL - HALF); if (h > solid[j * N + i]) solid[j * N + i] = h; } };
  for (const o of rocks) { const b = heightFast(o.x, o.z); put(o.x, o.z, o.R * 2, (x, z) => { const [lx, lz] = rockLocal(o, x, z), d = Math.hypot(lx, lz) / rockR(o, Math.atan2(lz, lx), .4); return d < 1 ? b + o.H * (.94 - .25 * d ** 6) : -1e9; }); }
  for (const p of canyon) { const h = canH(p.s); if (h > 3) put(p.x, p.z, 30, (x, z) => { const q = canyonAt(x, z); if (!q) return -1e9; const d = Math.abs(q.lat) - canW(q.s); return d > 1 && d < 14 ? heightFast(x, z) + canH(q.s) * .9 : -1e9; }); }
}
export const sunVis = new Float32Array(N * N);
export function sunAt(x, z) { const i = clamp(Math.round((x + HALF) / CELL), 0, N - 1), j = clamp(Math.round((z + HALF) / CELL), 0, N - 1); return sunVis[j * N + i]; }
// running box blur along one axis
function box(src, out, r, stride, line) { const k = 1 / (2 * r + 1); for (let a = 0; a < N; a++) { const o = a * line; let t = 0; for (let i = -r; i <= r; i++) t += src[o + clamp(i, 0, N - 1) * stride]; for (let i = 0; i < N; i++) { out[o + i * stride] = t * k; t += src[o + Math.min(N - 1, i + r + 1) * stride] - src[o + Math.max(0, i - r) * stride]; } } }
// Long shadows of dunes and rock: sweep the height field away from the sun once. The penumbra widens with the distance to whatever casts it.
function bakeSun(sun) {
  const hx = Math.abs(sun.x) >= Math.abs(sun.z), M = hx ? sun.x : sun.z, m = (hx ? sun.z : sun.x) / Math.abs(M), drop = CELL * sun.y / Math.abs(M), step = CELL * Math.hypot(1, m), dir = M > 0 ? 1 : -1;
  const S = new Float32Array(N * N), D = new Float32Array(N * N), at = (a, b) => hx ? b * N + a : a * N + b;
  for (let k = 0; k < N; k++) { const a = dir > 0 ? N - 1 - k : k; for (let b = 0; b < N; b++) { const o = at(a, b); let s = solid[o], d = 0; const pa = a + dir; if (pa >= 0 && pa < N) { const pb = clamp(b + m, 0, N - 1.001), i = pb | 0, f = pb - i, u = at(pa, i), v = at(pa, i + 1), up = S[u] * (1 - f) + S[v] * f - drop; if (up > s) { s = up; d = D[f < .5 ? u : v] + step; } } S[o] = s; D[o] = d; const pen = .12 + d * .02; sunVis[o] = 1 - smooth(-.25 * pen, pen, s - H[o] - .03); } }
  const t = new Float32Array(N * N), soft = new Float32Array(N * N), wide = new Float32Array(N * N);
  box(sunVis, t, 1, 1, N); box(t, soft, 1, N, 1); box(soft, t, 3, 1, N); box(t, wide, 3, N, 1); box(D, t, 3, 1, N); box(t, D, 3, N, 1);
  for (let o = 0; o < N * N; o++) sunVis[o] = lerp(soft[o], wide[o], smooth(6, 80, D[o]));
  const d = U.uSlope.value.image.data, hf = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = j * N + i, l = H[j * N + Math.max(0, i - 1)], r = H[j * N + Math.min(N - 1, i + 1)], u = H[Math.max(0, j - 1) * N + i], v = H[Math.min(N - 1, j + 1) * N + i];
    d[o * 4] = hf((r - l) / (2 * CELL)); d[o * 4 + 1] = hf((v - u) / (2 * CELL)); d[o * 4 + 2] = hf(sunVis[o]); d[o * 4 + 3] = hf(clamp(((l + r + u + v) / 4 - H[o]) * .5, -1, 1));
  }
  U.uSlope.value.needsUpdate = true;
}

/* ---------- terrain mesh: dense near the car, coarse far away ---------- */
export function makeTerrain(cells) {
  const near = .09, core = Math.round(cells * .27), half = Math.round(cells * .47), ax = [0], A = 230; let s = near, p = 0;
  let g = 1.02; for (; g < 1.3; g += .0005) { let q = core * near, t = near; for (let i = core; i < half; i++) { t *= g; q += t; } if (q > A) break; }
  for (let i = 1; i <= half; i++) { if (i > core) s *= g; p += s; ax.push(p); }
  const line = [...ax.slice(1).reverse().map(v => -v), ...ax], n = line.length, pos = new Float32Array(n * n * 3), idx = new Uint32Array((n - 1) * (n - 1) * 6);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++) { pos[k++] = line[i]; pos[k++] = 0; pos[k++] = line[j]; }
  for (let j = 0, k = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx[k++] = a; idx[k++] = a + n; idx[k++] = a + 1; idx[k++] = a + 1; idx[k++] = a + n; idx[k++] = a + n + 1; }
  // each column and row snaps to its own power-of-two lattice, so distant vertices do not swim as the mesh follows the car
  const snap = line.map((v, i) => { const gap = i ? v - line[i - 1] : line[1] - v; return near * 2 ** Math.max(0, Math.floor(Math.log2(Math.min(gap, i < n - 1 ? line[i + 1] - v : gap) / near + 1e-3))); });
  const sp = new Float32Array(n * n * 2); for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++) { sp[k++] = snap[i]; sp[k++] = snap[j]; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('aSp', new THREE.BufferAttribute(sp, 2)); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * n * 3).fill(1), 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const DEF = /* glsl */`
  uniform highp sampler2D uDef,uSlope; uniform vec2 uOrg; uniform float uWin;
  float inWin(vec2 w){ vec2 e=abs((w-uOrg)/uWin-.5); return 1.-smoothstep(.46,.495,max(e.x,e.y)); }
  float defH(vec4 s){ return s.g*(1.-smoothstep(.004,.045,s.r))-s.r; }`;
  const make = far => patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), far ? 'terrainFar' : 'terrain', [
    ['vertexShader', 'common', DEF + /* glsl */`
    uniform highp sampler2D uHmap; uniform vec2 uGrid; ${far ? '' : 'attribute vec2 aSp;'} varying vec3 vW;
    float hTap(ivec2 p){ return texelFetch(uHmap,clamp(p,ivec2(0),ivec2(${N - 1})),0).r; }
    float hAt(vec2 w){ w=(w+${HALF}.)/${CELL}.; ivec2 i=ivec2(floor(w)); vec2 f=w-vec2(i),g=1.-f;
      vec2 a=g*g*g/6., b=(3.*f*f*f-6.*f*f+4.)/6., d=f*f*f/6., c=1.-a-b-d; vec4 X=vec4(a.x,b.x,c.x,d.x), Y=vec4(a.y,b.y,c.y,d.y); float s=0.;
      for(int y=0;y<4;y++) s+=Y[y]*dot(X,vec4(hTap(i+ivec2(-1,y-1)),hTap(i+ivec2(0,y-1)),hTap(i+ivec2(1,y-1)),hTap(i+ivec2(2,y-1)))); return s; }`, 'after'],
    ['vertexShader', 'beginnormal_vertex', /* glsl */`${far ? 'vec2 wxz=position.xz;' : 'vec2 wxz=floor((position.xz+uGrid)/aSp+.5)*aSp;'} vec2 sl0=texture2D(uSlope,(wxz+${HALF+1}.)/${SIZE}.).xy; vec3 objectNormal=normalize(vec3(-sl0.x,1.,-sl0.y));`, 'replace'],
    ['vertexShader', 'begin_vertex', /* glsl */`vec3 transformed=vec3(wxz.x,hAt(wxz),wxz.y); ${far ? `if(max(abs(wxz.x-uGrid.x),abs(wxz.y-uGrid.y))<${A}.) transformed.y-=2.5;` : `{ float k=inWin(wxz)*(1.-smoothstep(.12,.45,max(aSp.x,aSp.y))); if(k>0.) vec2 uv=(wxz-uOrg)/uWin; float o=.055/uWin; transformed.y+=k*.25*(defH(texture2D(uDef,uv+vec2(o,o*.4)))+defH(texture2D(uDef,uv+vec2(-o*.4,o)))+defH(texture2D(uDef,uv-vec2(o,o*.4)))+defH(texture2D(uDef,uv-vec2(-o*.4,o)))); }`} vW=transformed;`, 'replace'],
    ['fragmentShader', 'common', DEF + /* glsl */`
    uniform sampler2D uNoise,uDetail,uDefFar,uGrit; uniform highp sampler2D uSurf; uniform float uDefPx; ${far ? 'uniform vec2 uGrid;' : ''} uniform vec4 uCar[3]; uniform vec3 uCarY; varying vec3 vW;
    float gAO,gSun,gGlint; vec3 gN;
    float sunSoft(vec2 w){ vec2 p=(w+${HALF}.)/${CELL}., i=floor(p), f=p-i, f2=f*f, f3=f2*f;
      vec2 w0=(1.-f)*(1.-f)*(1.-f)/6., w1=(3.*f3-6.*f2+4.)/6., w3=f3/6., g0=w0+w1, g1=1.-g0, h0=(i-.5+w1/g0)/${N}., h1=(i+1.5+w3/g1)/${N}.;
      return g0.y*(g0.x*texture2D(uSlope,h0).b+g1.x*texture2D(uSlope,vec2(h1.x,h0.y)).b)+g1.y*(g0.x*texture2D(uSlope,vec2(h0.x,h1.y)).b+g1.x*texture2D(uSlope,h1).b); }`, 'after'],
    ['fragmentShader', 'color_fragment', /* glsl */`
    ${far ? `if(max(abs(vW.x-uGrid.x),abs(vW.z-uGrid.y))<${A - 16}.) discard;` : ''}
    { vec2 w=vW.xz; float dist=length(vW-cameraPosition);
      vec4 base=texture2D(uSlope,(w+${HALF+1}.)/${SIZE}.); gSun=sunSoft(w);
      vec4 n1=texture2D(uNoise,w*.013), n2=texture2D(uNoise,w*.21), n3=texture2D(uNoise,w*2.3);
      // fresh tracks
      float k=inWin(w); vec4 s=vec4(0.); vec2 dg=vec2(0.);
      if(k>0.){ vec2 uv=(w-uOrg)/uWin; s=texture2D(uDef,uv)*k; float e=uDefPx, m=k/(2.*e*uWin);
        dg=vec2(defH(texture2D(uDef,uv+vec2(e,0.)))-defH(texture2D(uDef,uv-vec2(e,0.))),defH(texture2D(uDef,uv+vec2(0.,e)))-defH(texture2D(uDef,uv-vec2(0.,e))))*m; }
      vec2 fu=(w+${HALF}.)/${SIZE}.; float far=texture2D(uDefFar,fu).r*(1.-k), fe=1./2048.;
      dg+=(1.-k)*-.22*vec2(texture2D(uDefFar,fu+vec2(fe,0.)).r-texture2D(uDefFar,fu-vec2(fe,0.)).r,texture2D(uDefFar,fu+vec2(0.,fe)).r-texture2D(uDefFar,fu-vec2(0.,fe)).r);
      // surface under this pixel
      vec4 sf=texture2D(uSurf,(w+${HALF+1}.)/${SIZE}.);
      float road=1.-smoothstep(3.3,3.65,sf.z+(n3.r-.5)*.6), pan=smoothstep(.35,.65,sf.w+(n2.r-.5)*.35)*(1.-road), grav=smoothstep(.3,.7,-sf.w+(n2.r-.5)*.6)*(1.-road), hard=max(road,pan);
      vec4 gt=texture2D(uGrit,w/4.), gp=texture2D(uGrit,w/1.45+.3);
      dg*=1.-.8*road;
      float dist0=max(s.b,far);
      // ruts and berms shade themselves: look a few steps toward the sun
      float rsh=0.;
      if(k>0.&&s.b>.01){ vec2 sd=uSun.xz/max(length(uSun.xz),1e-3); float tn=uSun.y/max(length(uSun.xz),1e-3), h0=defH(s); vec2 uv=(w-uOrg)/uWin;
        for(int i=0;i<4;i++){ float t=.025+.03*float(i*i+i)*.6; rsh=max(rsh,smoothstep(0.,.014,defH(texture2D(uDef,uv+sd*t/uWin))-h0-t*tn)); } }
      gSun*=1.-.82*rsh*k*(1.-road);
      // wind ripples, washed out on steep slip faces and wiped away by tyres
      float steep=length(base.xy), calm=(1.-smoothstep(.3,.5,steep))*smoothstep(.25,.6,n1.b+.18)*(1.-clamp(dist0*1.6,0.,1.))*(1.-hard)*(1.-.85*grav);
      vec2 du=w/2.6; du.x+=.15*n1.r; vec4 d1=texture2D(uDetail,du), d2=texture2D(uDetail,w/6.7+.37);
      vec2 rn=((d1.rg-.502)*.9+(d2.rg-.502)*.7)*calm;
      vec2 gr=(vec2(n3.a,texture2D(uNoise,w*2.3+.31).a)-.5)*(.16+.7*clamp(s.b+s.g*4.,0.,1.))*exp(-dist*.05)*(1.-.7*pan);
      // pebbles stand proud of the gravel; mud cracks fold inward
      float pebK=grav*(.5+.5*smoothstep(.3,.7,n2.b)); 
      if(pebK>.01){ vec2 u=w/1.45+.3; gr-=vec2(texture2D(uGrit,u+vec2(.006,0.)).g-gp.g,texture2D(uGrit,u+vec2(0.,.006)).g-gp.g)*1.6*pebK*exp(-dist*.02); }
      if(pan>.01){ vec2 u=w/4.; gr-=vec2(texture2D(uGrit,u+vec2(.004,0.)).r-gt.r,texture2D(uGrit,u+vec2(0.,.004)).r-gt.r)*.7*pan*exp(-dist*.03); }
      vec2 g=base.xy+dg-rn-gr; gN=normalize(vec3(-g.x,1.,-g.y));
      // colour: iron-red Rum sand, paler on crests, darker where turned over
      vec3 red=vec3(.56,.235,.105), pale=vec3(.69,.375,.20), c=mix(red,pale,clamp(n1.r*.75+n2.r*.35-.12-base.a*1.4,0.,1.));
      c*=.86+.28*n3.g*exp(-dist*.08)+.14*exp(-dist*.08)*-1.+.12*(d1.b-.3)*calm;
      float rut=smoothstep(.01,.12,s.r)*(1.-hard), berm=smoothstep(.01,.10,s.g)*(1.-rut)*(1.-hard);
      c*=mix(vec3(1.),vec3(.74,.68,.64)*(.62+.6*clamp(s.b/max(k,.01),.4,1.)),rut)*mix(vec3(1.),vec3(1.07,1.05,1.02),berm)*mix(vec3(1.),vec3(.80,.76,.74),far*(1.-hard));
      // gravel: loose dark and pale stones over packed sand; tyres throw them aside
      vec3 stone=mix(vec3(.24,.12,.075),vec3(.60,.40,.27),gp.b);
      c=mix(c,mix(vec3(.46,.24,.13),vec3(.57,.33,.19),n1.r),grav*.85);
      c=mix(c,stone,smoothstep(.05,.45,gp.g)*pebK*(1.-.75*rut));
      c=mix(c,stone*1.25,step(.62,gt.g)*step(.72,gt.b)*berm*grav);
      // cracked mud: pale clay plates, dark fissures, thin pale scuffs behind tyres
      vec3 clay=mix(vec3(.50,.33,.215),vec3(.66,.49,.34),clamp(n1.r*1.6-.3,0.,1.))*(.93+.14*gt.a);
      clay*=1.-.55*(1.-smoothstep(.04,.3,gt.r))*exp(-dist*.012);
      clay=mix(clay,vec3(.74,.58,.43),clamp(max(s.b,far)*.55,0.,1.)*(.4+.6*gt.a));
      c=mix(c,clay,pan);
      // asphalt: coarse grain, sun-bleached, a worn dashed centre line, rubber where tyres slid
      vec3 tar=vec3(.062,.052,.048)*(.7+.7*gp.a)*(.85+.45*n2.r)+vec3(.05,.035,.025)*smoothstep(.5,.85,n1.b);
      tar=mix(tar,vec3(.22,.19,.16),step(.55,gp.g)*gp.b*.5);
      float al=abs(sf.x), line=(1.-smoothstep(.07,.11,al))*step(fract(sf.y/9.),.45)*step(sf.z,3.);
      tar=mix(tar,vec3(.50,.40,.22),line*smoothstep(.25,.6,n3.r)*.75);
      tar=mix(tar,c,smoothstep(.55,.8,n2.b*.6+n3.r*.4)*smoothstep(1.6,3.5,sf.z)*.6);     // blown sand
      tar=mix(tar,vec3(.008),clamp(s.a*1.1,0.,.9));
      c=mix(c,tar,road);
      float blow=texture2D(uNoise,vec2(w.x*.012-uTime*.11,w.y*.05+.02*sin(w.x*.1))).r; c*=1.+.10*smoothstep(.55,.8,blow);
      // occlusion: rut walls and the space under each car
      gAO=1.-.68*smoothstep(.015,.15,s.r)*(1.-hard); gAO*=1.-.45*(1.-smoothstep(.0,.3,gt.r))*pan*exp(-dist*.02);
      for(int i=0;i<3;i++){ vec2 q=w-uCar[i].xy; if(dot(q,q)<25.){ vec2 f=uCar[i].zw, l=abs(vec2(dot(q,vec2(f.y,-f.x)),dot(q,f)))-vec2(.72,1.9); float dd=length(max(l,0.))+min(max(l.x,l.y),0.); float air=clamp((uCarY[i]-vW.y)*.9,0.,1.); gAO*=1.-.86*(1.-smoothstep(-.45,.55,dd))*(1.-air); } }
      diffuseColor.rgb=c;
      roughnessFactorSand=mix(mix(d1.a,.72,rut*.6),mix(.62,.5,clamp(s.a,0.,1.)),road);
      vec2 cell=floor(w*260.); float h=fract(sin(dot(cell,vec2(12.99,78.23)))*43758.5); vec3 vd=normalize(cameraPosition-vW);
      gGlint=step(.9965,h)*pow(max(0.,sin(h*9000.+dot(vd,vec3(37.,51.,43.)))),18.)*exp(-dist*.16)*(1.-rut)*(1.-hard)*(1.-grav);
    }`, 'after'],
    ['fragmentShader', 'map_fragment', 'float roughnessFactorSand=.9;', 'before'],
    ['fragmentShader', 'roughnessmap_fragment', 'float roughnessFactor=roughnessFactorSand;', 'replace'],
    ['fragmentShader', 'normal_fragment_maps', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);', 'after'],
    ['fragmentShader', 'aomap_fragment', /* glsl */`{ vec3 Ls=normalize(vec3(uSun.x,.3,uSun.z)); float side=clamp(1.+1.9*(dot(gN,Ls)-Ls.y),.45,1.8); reflectedLight.indirectDiffuse*=mix(side,1.,gSun*.7); } reflectedLight.directDiffuse*=gSun*mix(1.,gAO,.5); reflectedLight.directSpecular*=gSun; reflectedLight.indirectDiffuse*=gAO; reflectedLight.indirectSpecular*=gAO*.4; reflectedLight.directDiffuse+=gGlint*uSunCol*2.2*gSun;`, 'after'],
  ]);
  // fog declares the sky uniforms after <common>, so uTime/uSunCol are ready in main()
  const m = new THREE.Mesh(geo, make(false)); m.frustumCulled = false; m.receiveShadow = true; m.userData.step = near;
  // static grid: 14 m cells over the whole map in culled tiles, then huge flat cells out past the farthest rock
  const lines = []; for (let v = -HALF; v <= HALF + .1; v += SIZE / 144) lines.push(v);
  const outer = [1500, 2100, 3000], all = [...outer.slice().reverse().map(v => -v), ...lines, ...outer], cut = [0, 3]; for (let k = 1; k <= 8; k++) cut.push(3 + k * 18); cut.push(all.length - 1);
  const farMat = make(true);
  for (let b = 0; b < cut.length - 1; b++) for (let a = 0; a < cut.length - 1; a++) {
    const xs = all.slice(cut[a], cut[a + 1] + 1), zs = all.slice(cut[b], cut[b + 1] + 1), w = xs.length, pos = [], idx = [];
    for (const z of zs) for (const x of xs) pos.push(x, 0, z);
    for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < w - 1; i++) { const u = j * w + i; idx.push(u, u + w, u + 1, u + 1, u + w, u + w + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3)); g.setIndex(idx);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(xs[0], -30, zs[0]), new THREE.Vector3(xs[w - 1], 90, zs[zs.length - 1])); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const t = new THREE.Mesh(g, farMat); t.receiveShadow = true; m.add(t);
  }
  return m;
}

/* ---------- rock meshes: one object per jebel, three distance levels ---------- */
function geom(pos, idx) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); return g; }
function jebel(o, rings, seg) {
  const pos = [], idx = [], c = Math.cos(o.rot), s = Math.sin(o.rot), CAP = 4, total = 2 + rings + CAP;
  for (let j = 0; j <= total; j++) for (let i = 0; i < seg; i++) {
    const th = i / seg * 6.2832, cx = Math.cos(th), sx = Math.sin(th), buried = j < 2, cap = Math.max(0, j - 2 - rings) / CAP, y = clamp((j - 2) / rings, 0, 1);
    let r = rockR(o, th, y);
    const yy = y * o.H, wall = smooth(.12, .25, y);
    // a few deep, unevenly spaced cracks and broad broken facets, not regular ribs
    const gate = smooth(.05, .3, noise(cx * 1.9 + o.s * 5, sx * 1.9)), joint = Math.pow(Math.max(0, 1 - Math.abs(noise(cx * 4.3 + o.s + yy * .006, sx * 4.3 + yy * .01)) * 9), 2);
    r *= 1 + wall * (-.17 * joint * gate + .07 * (Math.abs(noise(cx * 9 + yy * .03, sx * 9 - yy * .02 + o.s)) - .2) + .05 * smooth(-.05, .05, noise(yy * .09 + o.s, cx * .9 + sx * .4)))
      + .035 * noise(cx * 23 + yy * .2, sx * 23 - yy * .15) + (1 - smooth(.08, .2, y)) * .1 * noise(cx * 19 + yy * .5, sx * 19);
    if (buried) r *= j ? 1.12 : 1.3;
    r *= 1 - cap * .97;
    const lx = cx * r * o.el, lz = sx * r, top = y >= 1 ? o.H * (.035 * noise(lx * .05 + o.s, lz * .05) + .02 * cap) : 0;
    pos.push(lx * c - lz * s, buried ? (j ? -12 : -34) : yy + top, lx * s + lz * c);
  }
  for (let j = 0; j < total; j++) for (let i = 0; i < seg; i++) { const a = j * seg + i, b = j * seg + (i + 1) % seg; idx.push(a, a + seg, b, b, a + seg, b + seg); }
  return geom(pos, idx);
}
export function makeRocks(q) {
  const grp = new THREE.Group();
  const mat = patch(new THREE.MeshStandardMaterial({ roughness: .95 }), 'rock', [
    ['vertexShader', 'common', 'varying vec3 vW,vNW;', 'after'], ['vertexShader', 'begin_vertex', 'vW=(modelMatrix*vec4(transformed,1.)).xyz; vNW=normal;', 'after'],
    ['fragmentShader', 'common', 'varying vec3 vW,vNW; uniform sampler2D uNoise; float gR,gAO; vec3 gN;', 'after'],
    ['fragmentShader', 'map_fragment', /* glsl */`{ vec3 n=normalize(vNW); vec3 b=pow(abs(n),vec3(4.)); b/=b.x+b.y+b.z;
      #define TRI(s) (texture2D(uNoise,vW.zy*(s))*b.x+texture2D(uNoise,vW.xz*(s))*b.y+texture2D(uNoise,vW.xy*(s))*b.z)
      vec4 a=TRI(.018), c=TRI(.09), d=TRI(.45); float y=vW.y+5.*(a.r-.5)+1.2*(c.r-.5);
      float band=texture2D(uNoise,vec2(.13,y*.021)).r, fine=texture2D(uNoise,vec2(.71,y*.12)).r;
      vec3 col=mix(vec3(.37,.14,.07),vec3(.55,.265,.145),clamp(band*.9+.05,0.,1.)); col=mix(col,vec3(.66,.43,.29),smoothstep(.6,.75,fine)*.22); col*=1.-.12*smoothstep(.45,.36,fine);
      float flute=texture2D(uNoise,vec2((vW.x-vW.z)*.11,vW.y*.006)).r*(1.-b.y); col*=.93+.14*smoothstep(.3,.68,flute);
      float varn=smoothstep(.52,.7,texture2D(uNoise,vec2((vW.x+vW.z)*.03,vW.y*.004)).r)*(1.-b.y); col*=1.-.5*varn;           // desert varnish streaks
      float crev=smoothstep(.55,.32,c.r)*.4+smoothstep(.55,.3,d.r)*.22; gAO=1.-crev*.75; col*=1.-crev*.35;
      float sand=smoothstep(.55,.85,n.y+.3*(c.r-.5)); col=mix(col,vec3(.60,.30,.155),sand*.8);
      diffuseColor.rgb=col; gR=mix(.97,.72,varn); gN=normalize(n+vec3((c.r-.5)*.6+(d.a-.5)*.5,(fine-.5)*.6*(1.-b.y)+(d.r-.5)*.5,(c.b-.5)*.6+(d.r-.5)*.5)*(1.-sand*.7)); }`, 'after'],
    ['fragmentShader', 'roughnessmap_fragment', 'float roughnessFactor=gR;', 'replace'], ['fragmentShader', 'normal_fragment_maps', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);', 'after'],
    ['fragmentShader', 'aomap_fragment', 'reflectedLight.indirectDiffuse*=gAO; reflectedLight.directDiffuse*=.4+.6*gAO;', 'after'],
  ]);
  for (const o of rocks) {
    // the foot of the rock is the lowest ground under its whole footprint; the mesh goes a further 34 m down
    let base = heightFast(o.x, o.z); for (let f = .6; f < 1.9; f += .4) for (let i = 0; i < 20; i++) { const th = i * .3142, rr = o.R * f; base = Math.min(base, heightFast(o.x + Math.cos(th) * rr * o.el, o.z + Math.sin(th) * rr)); }
    const lod = new THREE.LOD(); lod.position.set(o.x, base, o.z);
    const levels = o.far ? [[q ? 18 : 14, q ? 44 : 34, 0], [9, 22, 1500]] : [[28 + q * 14, 60 + q * 36, 0], [20, 44, o.R * 2 + 120], [10, 24, o.R * 2 + 420]];
    for (const [rings, seg, d] of levels) lod.addLevel(new THREE.Mesh(jebel(o, rings, seg), mat), d);
    grp.add(lod);
  }
  // canyon: two fluted walls in short pieces so only what is in view gets drawn
  const prof = [[1.6, -.1], [.3, .05], [0, .22], [.2, .45], [.5, .68], [1.3, .85], [2.8, .96], [6, 1], [11, .92], [19, .66], [27, .36], [36, -.1], [37, -.1]];
  for (const side of [-1, 1]) for (let a = 0; a < canyon.length - 1; a += 16) {
    const pos = [], idx = [], end = Math.min(canyon.length, a + 17), n = end - a, cx = canyon[a + (n >> 1)].x, cz = canyon[a + (n >> 1)].z, m = prof.length * 2 - 1;
    for (let i = a; i < end; i++) {
      const p = canyon[i], A = canyon[Math.max(0, i - 1)], B = canyon[Math.min(canyon.length - 1, i + 1)], l = Math.hypot(B.x - A.x, B.z - A.z), nx = -(B.z - A.z) / l * side, nz = (B.x - A.x) / l * side, h = canH(p.s), w = canW(p.s), y0 = heightFast(p.x, p.z);
      for (let j = 0; j < m; j++) { const k = j >> 1, f = (j & 1) / 2, P = prof[k], Q = prof[Math.min(prof.length - 1, k + 1)], off = lerp(P[0], Q[0], f), y = lerp(P[1], Q[1], f);
        const flute = y > .05 && off < 4 ? 2.4 * Math.min(.35, Math.abs(noise(p.s * .14, side * 7 + y * .4))) + 1.1 * Math.abs(noise(p.s * .45, y * 1.3 + side)) : 0, d = w + off + flute * Math.min(1, h / 8);
        pos.push(p.x + nx * d - cx, (k >= prof.length - 2 && off > 36.5 ? y0 - 30 : y0 + y * h - (y < 0 ? 4 : 0)) + (y > .9 ? 1.5 * noise(p.s * .1, off * .2) * Math.min(1, h / 8) : 0), p.z + nz * d - cz); }
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < m - 1; j++) { const u = i * m + j, v = u + m; if (side < 0) idx.push(u, v, u + 1, u + 1, v, v + 1); else idx.push(u, u + 1, v, u + 1, v + 1, v); }
    const mesh = new THREE.Mesh(geom(pos, idx), mat); mesh.position.set(cx, 0, cz); grp.add(mesh);
  }
  // natural arches
  for (const o of arches) {
    const pos = [], idx = [], rings = 34, seg = 18, c = Math.cos(o.yaw), s = Math.sin(o.yaw), base = heightFast(o.x, o.z);
    for (let j = 0; j <= rings; j++) { const t = j / rings * Math.PI, sn = Math.sin(t), px = -Math.cos(t) * o.span, py = j === 0 || j === rings ? -30 : Math.pow(sn, .7) * o.h - 2, tx = Math.sin(t) * o.span, ty = Math.cos(t) * o.h, tl = Math.hypot(tx, ty), rad = o.r * (1 + .6 * (1 - sn) ** 2);
      for (let i = 0; i < seg; i++) { const a = i / seg * 6.2832, r = rad * (1 + .55 * noise(a * 1.3 + j * .23, j * .31 + o.h) + .2 * noise(a * 4, j * .9)), u = Math.cos(a) * r, w = Math.sin(a) * r * 1.15, lx = px - ty / tl * u, ly = py + tx / tl * u; pos.push(lx * c - w * s, ly, lx * s + w * c); } }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = j * seg + i, b = j * seg + (i + 1) % seg; idx.push(a, b, a + seg, b, b + seg, a + seg); }
    const g = geom(pos, idx);
    const mesh = new THREE.Mesh(g, mat); mesh.position.set(o.x, base, o.z); grp.add(mesh);
  }
  return grp;
}

/* ---------- stones, bushes and the railway, in chunks with distance levels ---------- */
const CH = 160;
function chunked(grp, items, geos, mat, dist) {      // items {x,y,z,rx,ry,rz,sx,sy,sz}; geos from fine to coarse
  const map = new Map(); for (const it of items) { const k = Math.floor(it.x / CH) * 1000 + Math.floor(it.z / CH); if (!map.has(k)) map.set(k, []); map.get(k).push(it); }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  for (const list of map.values()) {
    const cx = (Math.floor(list[0].x / CH) + .5) * CH, cz = (Math.floor(list[0].z / CH) + .5) * CH, cy = heightFast(cx, cz), lod = new THREE.LOD(); lod.position.set(cx, cy, cz);
    geos.forEach((g, l) => { const m = new THREE.InstancedMesh(g, mat, list.length); list.forEach((t, i) => m.setMatrixAt(i, M.compose(p.set(t.x - cx, t.y - cy, t.z - cz), Q.setFromEuler(E.set(t.rx, t.ry, t.rz, 'YXZ')), s.set(t.sx, t.sy, t.sz)))); m.computeBoundingSphere(); lod.addLevel(m, l ? dist[l - 1] : 0); });
    lod.addLevel(new THREE.Object3D(), dist[geos.length - 1]); grp.add(lod);
  }
}
export function makeScatter(q) {
  const grp = new THREE.Group(), r = rng(77), p = new THREE.Vector3(), sf = {};
  const free = (x, z) => Math.hypot(x, z) > 18 && !rockHit(x, z, 1) && courseDist(x, z) > 6 && surfaceAt(x, z, sf).type !== 3 && sf.type !== 1 && nearest(railPts, x, z) > 6 && !sites.some(o => Math.hypot(o.x - x, o.z - z) < o.r);
  const stone = det => { const g = new THREE.IcosahedronGeometry(1, det), a = g.attributes.position; for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i); const k = 1 + .5 * noise(p.x * 1.4 + p.z, p.y * 1.6 + 4); a.setXYZ(i, p.x * k, p.y * k * .7, p.z * k); } g.computeVertexNormals(); return g; };
  const shade = [['vertexShader', 'common', 'varying vec2 vSt;', 'after'], ['vertexShader', 'begin_vertex', 'vSt=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xz;', 'after'],
    ['fragmentShader', 'common', 'varying vec2 vSt; uniform highp sampler2D uSlope;', 'after'], ['fragmentShader', 'aomap_fragment', `{ float sv=texture2D(uSlope,(vSt+${HALF+1}.)/${SIZE}.).b; reflectedLight.directDiffuse*=sv; reflectedLight.directSpecular*=sv; }`, 'after']];
  const stones = [], add = (x, z, k) => stones.push({ x, y: heightAt(x, z) + k * .12, z, rx: r() - .5, ry: r() * 6, rz: r() - .5, sx: k, sy: k, sz: k });
  const near = rocks.filter(o => !o.far);
  for (let n = 0, want = 1700 + q * 1800; n < want;) { const o = near[(r() * near.length) | 0], th = r() * 6.28, d = o.R * (1.25 + r() * r() * 1.3), x = o.x + Math.cos(th) * d, z = o.z + Math.sin(th) * d; n++; if (free(x, z)) add(x, z, .07 + r() * r() * r() * 1.1); }
  for (let n = 0, want = 2600 + q * 2600; n < want; n++) { const x = (r() - .5) * 1800, z = (r() - .5) * 1800; if (free(x, z) && (surfaceAt(x, z, sf).type === 2 || r() < .12)) add(x, z, .05 + r() * r() * .3); }
  for (const c of canyon) for (const side of [-1, 1]) if (r() < .7 && canH(c.s) > 5) { const d = side * (canW(c.s) - r() * 2.2); add(c.x + (r() - .5) * 3, c.z + d * .6 + (r() - .5) * 2, .08 + r() * r() * .5); const h = rockHit(stones[stones.length - 1].x, stones[stones.length - 1].z, 0); if (!h && courseDist(stones[stones.length - 1].x, stones[stones.length - 1].z) < 5) stones.pop(); }
  chunked(grp, stones, [stone(1), stone(0)], patch(new THREE.MeshStandardMaterial({ color: '#8a4f35', roughness: .95 }), 'stone', shade), [110, 380]);
  const tuft = n => { const bp = [], t = rng(3); for (let i = 0; i < n; i++) { const th = t() * 6.28, le = .3 + t() * .45, ti = .3 + t() * .9, w = .008 * 70 / n, x = Math.cos(th) * ti * le, z = Math.sin(th) * ti * le, bx = -Math.sin(th) * w, bz = Math.cos(th) * w, mx = x * .4, mz = z * .4, my = le * .62; bp.push(-bx, 0, -bz, bx, 0, bz, mx + bx, my, mz + bz, -bx, 0, -bz, mx + bx, my, mz + bz, mx - bx, my, mz - bz, mx - bx, my, mz - bz, mx + bx, my, mz + bz, x, le, z); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); g.computeVertexNormals(); return g; };
  const bushes = []; for (let i = 0, want = 1100 + q * 1300; i < want; i++) { const x = (r() - .5) * 1800, z = (r() - .5) * 1800, k = .7 + r(); if (free(x, z)) bushes.push({ x, y: heightAt(x, z) - .03, z, rx: 0, ry: r() * 6, rz: 0, sx: k, sy: k * .8, sz: k }); }
  chunked(grp, bushes, [tuft(70), tuft(24)], patch(new THREE.MeshStandardMaterial({ color: '#8d8055', roughness: 1, side: THREE.DoubleSide }), 'stone', shade), [90, 300]);
  // Hejaz railway: narrow gauge, weathered sleepers, rusty rails
  const ties = [], rails = [[], []];
  for (let i = 0; i < railPts.length - 1; i++) { const a = railPts[i], b = railPts[i + 1], l = Math.hypot(b.x - a.x, b.z - a.z), yaw = Math.atan2(b.x - a.x, b.z - a.z), n = Math.round(l);
    for (let k = 0; k < n; k++) { const t = (k + .5) / n, x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t), y = heightAt(x, z); if (Math.abs(x) < HALF - 4) { ties.push({ x, y: y + .03, z, rx: 0, ry: yaw + (r() - .5) * .08, rz: 0, sx: 1, sy: 1, sz: 1 });
        const rise = Math.atan2(heightAt(x + (b.x - a.x) / l, z + (b.z - a.z) / l) - heightAt(x - (b.x - a.x) / l, z - (b.z - a.z) / l), 2);
        for (let e = 0; e < 2; e++) { const d = e ? .55 : -.55; rails[e].push({ x: x + Math.cos(yaw) * d, y: y + .13, z: z - Math.sin(yaw) * d, rx: -rise, ry: yaw, rz: 0, sx: 1, sy: 1, sz: l / n * 1.03 }); } } } }
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  chunked(grp, ties, [box(2, .1, .24)], patch(new THREE.MeshStandardMaterial({ color: '#4a3327', roughness: 1 }), 'stone', shade), [420]);
  const steel = patch(new THREE.MeshStandardMaterial({ color: '#6e4a38', roughness: .45, metalness: .6 }), 'stone', shade);
  for (const list of rails) chunked(grp, list, [box(.07, .11, 1)], steel, [600]);
  return grp;
}

/* ---------- sky and sun ---------- */
export function makeSky() {
  const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { ...U, uEnv: { value: 0 } }, vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position.z=gl_Position.w*.99999; }',
    fragmentShader: SKY + /* glsl */`varying vec3 vD; uniform float uEnv; uniform sampler2D uNoise;
    void main(){ vec3 d=normalize(vD), c=skyCol(d); float s=dot(d,uSun);
      if(uEnv<.5){ float k=smoothstep(.99985,.99994,s); c+=uSunCol*(uStars>.5?3.:26.)*k;
        if(d.y>0.){ vec2 u=d.xz/(d.y+.16); float n=texture2D(uNoise,u*.05+vec2(uTime*.0004,0.)).r*.6+texture2D(uNoise,vec2(u.x*.09,u.y*.32)).r*.4; float cl=smoothstep(.52,.80,n)*smoothstep(.03,.3,d.y)*.42; c=mix(c,mix(uHor,uSunCol,.45)*(uStars>.5?.45:1.05),cl);
          if(uStars>.5){ vec3 g=floor(d*210.); float h=fract(sin(dot(g,vec3(12.9,78.2,37.7)))*43758.5); vec3 f=fract(d*210.)-.5; c+=step(.9945,h)*smoothstep(.32,.0,length(f))*vec3(.9,.95,1.)*(.4+2.*fract(h*913.))*smoothstep(0.,.25,d.y)*(1.-cl); 
            float mw=exp(-pow(dot(d,normalize(vec3(.6,.35,-.7)))*3.6,2.)); c+=mw*vec3(.05,.055,.08)*texture2D(uNoise,d.xz*.8).r*smoothstep(0.,.3,d.y); } } }
      else if(d.y<0.) c=mix(c,uGround,smoothstep(0.,-.12,d.y));
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat); m.frustumCulled = false; m.renderOrder = -1; return m;
}
export function setTime(key, { renderer, scene, sky, light }) {
  const t = TIMES[key], el = t.el * Math.PI / 180, az = t.az * Math.PI / 180;
  U.uSun.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  U.uZen.value.copy(t.zen); U.uHor.value.copy(t.hor); U.uGlow.value.copy(t.glow); U.uGround.value.copy(t.ground); U.uSunCol.value.copy(t.sun); U.uFog.value = t.fog; U.uStars.value = t.stars;
  light.color.copy(t.sun); light.intensity = t.sunI; renderer.toneMappingExposure = t.exp;
  bakeSun(U.uSun.value);
  const pm = new THREE.PMREMGenerator(renderer), s = new THREE.Scene(); sky.material.uniforms.uEnv.value = 1; const par = sky.parent; s.add(sky); const old = scene.environment; const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
  scene.environment = pm.fromScene(s, .01, .1, 10).texture; renderer.toneMapping = tm; scene.environmentIntensity = t.env; sky.material.uniforms.uEnv.value = 0; (par || scene).add(sky); old?.dispose(); pm.dispose();
  return t;
}
