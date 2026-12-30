// The endless land, as pure functions of world position. No three.js here: a background worker runs this same file.
/* ---------- noise ---------- */
export function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const P = new Uint8Array(512), GX = new Float32Array(256), GY = new Float32Array(256);
function shuffle(seed) { const r = rng(62 + seed), p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) P[i] = p[i & 255]; for (let i = 0; i < 256; i++) { const a = r() * 6.2832; GX[i] = Math.cos(a); GY[i] = Math.sin(a); } } shuffle(0);
// every visit gets its own number, and with it its own road, hills, lakes and forest. The background worker must be given the same one
export let SEED = 0; export function setSeed(n) { SEED = n | 0; shuffle(SEED); for (const m of [lakeMemo, pondMemo, deckMemo, sceneMemo, hzMemo, prof, bed, dug, siteMemo, bendMemo]) m.clear(); ways[0] = ways[1] = null; have.clear(); }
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


export const N = 512, CELL = 2, SIZE = N * CELL, HALF = SIZE / 2, TILE = 64, TM = TILE * CELL, EDGE = 1e9;   // a 1 km window that wraps round as the car moves
export const WATER = 3;                               // every stream and lake shares one level, so one mirror serves them all
const hash = (a, b = 0) => { let t = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(SEED, 1597334677) | 0; t = Math.imul(t ^ (t >>> 13), 1274126177); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };

/* ---------- the track: a road that is written stretch by stretch, for ever ---------- */
// Each stretch is drawn from the seed: a long straight, a wall of a climb with a sharp bend behind the crest, a drop through hairpins, a bend out of
// nowhere, a long sweep, switchbacks, or a wandering piece. Lengths, angles, radii and heights are all drawn anew, so nothing comes round again.
// Along a piece the slope dx/dz goes from m0 to m1 like a smoothstep, so the way travelled sideways has an exact formula: no steps, no kinks.
const ways = [null, null];
class Way {      // one for each direction away from the start
  constructor(s) { this.s = s; this.r = []; this.h = []; this.x = 0; this.z = 0; this.m = 0; this.y = 0; this.hz = 0; this.k = 0; this.was = ''; this.i = this.j = 0; this.run(100, 0, 'plain'); this.rise(100, 0); }
  run(len, m1, kind) { const o = { z: this.z, len, x: this.x, m0: this.m, m1, kind }; this.r.push(o); this.x += len * (o.m0 + m1) / 2; this.z += len; this.m = m1; }
  bend(m1, R, kind) { const s = this.s ? -1 : 1, q = Math.round((s * this.z - 540) / 760); for (let j = q - 1; j <= q + 1; j++) if (Math.abs(s * (this.z + 30) - streamZ(j)) < 125) m1 = clamp(m1, -.4, .4); this.run(Math.max(16, 1.5 * Math.abs(m1 - this.m) * R), m1, kind); }      // the road crosses a stream, it never runs along it
  rise(len, y1) { this.h.push({ z: this.hz, len, y0: this.y, y1 }); this.hz += len; this.y = y1; }
  more() {
    const k = this.k++; let n = 0; const r = (a = 0, b = 1) => a + (b - a) * hash(k * 64 + n++, 401 + this.s), z0 = this.z, up = this.y; let kind;
    if (up > 40 && r() < .5) kind = 'drop'; else if (up < 14 && r() < .22) kind = 'climb'; else do kind = ['line', 'line', 'climb', 'drop', 'blind', 'blind', 'sweep', 'switch', 'switch', 'wander', 'wander'][Math.floor(r() * 11)]; while (kind === this.was || kind === 'drop' && up < 18 || kind === 'climb' && (up > 44 || this.old === 'climb'));
    this.old = this.was; this.was = kind; let side = Math.sign(this.m) || (r() < .5 ? 1 : -1); const zig = (n, lo, hi, R0, R1, gap) => { while (n-- > 0) { if (r() < .82) side = -side; this.bend(side * r(lo, hi), r(R0, R1), kind); const g = r() ** 2 * gap; if (g > 3) this.run(g, this.m, kind); } };
    if (kind === 'line') { this.bend(r(-1.15, 1.15), 30, kind); this.run(r(150, 420), this.m, kind); const L = this.z - z0, c = Math.floor(r(1, 4)); for (let i = 0; i < c; i++) this.rise(L / c, clamp(this.y + r(-13, 13), 0, 62)); }
    else if (kind === 'climb') { this.bend(r(-.55, .55), 30, 'line'); this.run(r(60, 190), this.m, 'line'); const a = this.z - z0, dy = r(24, 60), len = dy / r(.36, .43); this.rise(a, up + r(-2, 3)); this.run(len, this.m, kind); this.rise(len, this.y + dy); this.run(r(6, 26), this.m, 'plain'); side = r() < .5 ? 1 : -1; this.bend(side * r(1.2, 1.8), r(12.5, 17), 'plain'); this.rise(this.z - this.hz, this.y + r(-3, 2)); }
    else if (kind === 'drop') { this.run(r(15, 90), this.m, 'plain'); const a = this.z - z0; this.rise(a, this.y); zig(Math.floor(r(3, 6)), .8, 1.85, 12, 16.5, 46); const L = this.z - z0 - a; this.rise(L, Math.max(0, this.y - Math.min(r(36, 60), L * .42))); }
    else if (kind === 'blind') { this.bend(this.m * .35, 24, 'line'); this.run(r(55, 210), this.m, 'line'); side = r() < .5 ? 1 : -1; this.bend(side * r(1.3, 1.95), r(12, 14.5), kind); this.run(r(4, 42), this.m, kind); this.bend(-side * r(-.5, 1.5), r(13, 22), kind); const L = this.z - z0, f = r(.3, .8); this.rise(L * f, clamp(this.y + r(-14, 14), 0, 62)); this.rise(L * (1 - f), clamp(this.y + r(-18, 18), 0, 62)); }
    else if (kind === 'sweep') { this.bend(-side * r(.8, 1.5), r(42, 105), kind); this.run(r(10, 90), this.m, kind); if (r() < .4) this.bend(side * r(.2, 1), r(30, 60), kind); this.rise(this.z - z0, clamp(this.y + r(-22, 22), 0, 62)); }
    else if (kind === 'switch') { zig(Math.floor(r(3, 8)), .7, 1.75, 12, 19, 34); const L = this.z - z0; this.rise(L, clamp(this.y + r(-.16, .22) * L, 0, 62)); }
    else { zig(Math.floor(r(3, 7)), .1, 1.15, 20, 52, 75); const L = this.z - z0, c = Math.floor(r(2, 5)); for (let i = 0; i < c; i++) this.rise(L / c, clamp(this.y + r(-12, 12), 0, 62)); }
  }
  find(list, u, i) { if (i >= list.length || list[i].z > u || list[i].z + list[i].len <= u) { let a = 0, b = list.length - 1; while (a < b) { const c = (a + b + 1) >> 1; if (list[c].z <= u) a = c; else b = c - 1; } i = a; } return i; }
  at(u) { while (this.z <= u || this.hz <= u) this.more(); return this.r[this.i = this.find(this.r, u, this.i)]; }
  high(u) { this.at(u); const o = this.h[this.j = this.find(this.h, u, this.j)], t = (u - o.z) / o.len; return o.y0 + (o.y1 - o.y0) * t * t * (3 - 2 * t); }
}
const way = z => z < 0 ? ways[1] ||= new Way(1) : ways[0] ||= new Way(0);
export const trackX = z => { const u = Math.abs(z), o = way(z).at(u), t = (u - o.z) / o.len; return o.x + o.len * (o.m0 * t + (o.m1 - o.m0) * t * t * t * (1 - t / 2)); };
export const trackSlope = z => { const u = Math.abs(z), o = way(z).at(u), t = (u - o.z) / o.len; return (o.m0 + (o.m1 - o.m0) * t * t * (3 - 2 * t)) * (z < 0 ? -1 : 1); };
export const trackDir = z => Math.atan2(trackX(z + 1.5) - trackX(z - 1.5), 3);
export const legAt = z => way(z).at(Math.abs(z)).kind;
const swell = z => way(z).high(Math.abs(z));      // how high the road means to be here
// how much the road is turning: 0 on a straight, 1 in a tight bend. Remembered per metre
const bendMemo = new Map(); export const twist = z => { const k = Math.round(z); let v = bendMemo.get(k); if (v !== undefined) return v; v = 0; for (let q = -32; q <= 32; q += 8) v = Math.max(v, Math.abs(trackDir(k + q + 4) - trackDir(k + q - 4)) / 8 * Math.cos(trackDir(k + q)) * (1 - Math.abs(q) / 44)); v = smooth(.012, .05, v); if (bendMemo.size > 9000) bendMemo.clear(); bendMemo.set(k, v); return v; };
export const hardAt = z => Math.max(smooth(-.02, .16, noise(z * .0047, 140.5)), wildZ(z)) * smooth(140, 220, Math.abs(z)) * (1 - tarAt(z));
// streams cross the track every 760 m or so
const streamZ = j => j * 760 + 330 + 420 * hash(j, 5), streamAt = (j, x) => streamZ(j) + 50 * noise(x * .0055, j * 3.17) + 8 * noise(x * .024, j * 1.7);
export function stream(x, z) { let d = 1e9; const j0 = Math.floor((z - 330) / 760); for (let j = j0 - 1; j <= j0 + 1; j++) { const e = Math.abs(z - streamAt(j, x)); if (e < d) d = e; } return d; }
// lakes sit in a loose grid and keep clear of the whole road, every bend of it
const LG = 470, lakeMemo = new Map();
function lake(i, j) { const k = i * 100003 + j; let l = lakeMemo.get(k); if (l !== undefined) return l; l = null;
  if (hash(i, j) < .62) { const R = 48 + 55 * hash(i, j + 77), z = (j + .5) * LG + (hash(i + 9, j) - .5) * 200; let x = (i + .5) * LG + (hash(i, j + 31) - .5) * 200; const t = trackX(z), side = x > t ? 1 : -1, need = R * 1.4 + 20; let near = 1e9; if (Math.abs(x - t) < 460) { const road = []; for (let q = -need - 20; q <= need + 20; q += 6) road.push([trackX(z + q), q]); const gap = () => { let m = 1e9; for (const [rx, q] of road) m = Math.min(m, Math.hypot(rx - x, q)); return m; }; near = gap(); if (near < need + 50) { x = side > 0 ? -1e9 : 1e9; for (const [rx, q] of road) if (Math.abs(q) < need) { const e = rx + side * Math.sqrt(need * need - q * q); x = side > 0 ? Math.max(x, e) : Math.min(x, e); } near = gap(); } } if (Math.abs(z) > 90) l = { x, z, R, near, y: WATER, frozen: hash(i + 3, j + 3) < .3 ? 1 : hash(i, j + 5) * .6 }; }
  if (lakeMemo.size > 900) lakeMemo.clear(); lakeMemo.set(k, l); return l; }
// shallow lakes lie right across the road, one every kilometre or so: no way round, axle deep, firm at the bottom
export function pond(k) { let p = pondMemo.get(k); if (p !== undefined) return p; p = null; let z = k * 850 + 400 + 560 * hash(k, 91); if (Math.abs(z) > 380 && hash(k, 95) > .22) { for (const q of [0, 90, -90, 180, -180]) { const s = z + q; if (stream(trackX(s), s) > 150 && !tarAt(s) && !tarAt(s - 80) && !tarAt(s + 80)) { p = { k, x: trackX(s) + 14 * (hash(k, 92) - .5), z: s, R: 25 + 13 * hash(k, 93), dep: .34 + .16 * hash(k, 94) }; break; } } } if (pondMemo.size > 200) pondMemo.clear(); pondMemo.set(k, p); return p; }
const pondMemo = new Map(), pondsNear = (z, r) => { const o = []; for (let k = Math.floor((z - r - 1200) / 850); k <= Math.ceil((z + r - 180) / 850); k++) { const p = pond(k); if (p && Math.abs(p.z - z) < r + p.R) o.push(p); } return o; };
export function lakesNear(x, z, R = 700) { const o = []; for (let i = Math.floor((x - R) / LG); i <= Math.floor((x + R) / LG); i++) for (let j = Math.floor((z - R) / LG); j <= Math.floor((z + R) / LG); j++) { const l = lake(i, j); if (l) o.push(l); } return o; }

/* ---------- stretches of old tarmac road, and the wild forest: old, dark and dense, on broken ground, with a road that is mostly mud, roots and stone ---------- */
export const tarBand = k => [k * 1500 + 900 + 500 * (hash(k, 71) - .5), hash(k, 73) < .28 ? -60 : 70 + 130 * hash(k, 72)], wildBand = k => [k * 1500 + 1650 + 260 * (hash(k, 81) - .5), hash(k, 83) < .2 ? -90 : 110 + 210 * hash(k, 82)];
export const tarAt = z => { const b = tarBand(Math.round((z - 900) / 1500)); return smooth(b[1] + 4, b[1] - 4, Math.abs(z - b[0])); };
export const wildAt = (x, z) => { const b = wildBand(Math.round((z - 1650) / 1500)); return smooth(b[1] + 34, b[1] - 34, Math.abs(z - b[0] + 30 * Math.sin(x * .021) + 14 * Math.sin(x * .057))); };
const wildZ = z => { const b = wildBand(Math.round((z - 1650) / 1500)); return smooth(b[1] + 40, b[1] - 40, Math.abs(z - b[0])); };      // the same, along the road only

/* ---------- scenes: the road changes its character every 130 m, and never twice the same in a row ---------- */
// fast: wide and smooth; crests: a roller coaster; trees: fallen across, dodge them; gorge: a cutting between rock walls; ridge: a causeway with a drop on
// both sides; shelf: wall on one hand, drop on the other; ice: the road itself is frozen; rocks: boulders come down from the bank
const SCENES = ['fast', 'crests', 'trees', 'gorge', 'rocks', 'ridge', 'ice', 'shelf'], SLEN = 130, deckMemo = new Map(), sceneMemo = new Map();
const deck = b => { let d = deckMemo.get(b); if (!d) { d = [...SCENES]; for (let i = 7; i > 0; i--) { const j = (hash(b * 8 + i, 301) * (i + 1)) | 0; [d[i], d[j]] = [d[j], d[i]]; } if (deckMemo.size > 200) deckMemo.clear(); deckMemo.set(b, d); } return d; };
// wide open scenes belong on straights, and now and then the road is simply a road
export const sceneKind = k => { const c = (k + .5) * SLEN; if (hash(k, 305) < .14) return 'plain'; const s = deckKind(k), t = Math.max(twist(c - 40), twist(c), twist(c + 40)); return s === 'fast' && t > .35 ? 'plain' : (s === 'trees' || s === 'ice') && t < .05 && hash(k, 306) < .4 ? 'fast' : s; };
const deckKind = k => { const b = Math.floor(k / 8), i = k - b * 8, d = deck(b); return i === 0 && deck(b - 1)[7] === d[0] ? d[1] : i === 1 && deck(b - 1)[7] === d[0] ? d[0] : d[i]; };
const NONE = { kind: 'plain', a: 0, side: 1, k: 0 };
export function sceneAt(z) { const key = Math.round(z * 2); let s = sceneMemo.get(key); if (s) return s; const k = Math.floor(z / SLEN), u = z - k * SLEN; s = NONE;
  if (z > 190 || z < -190) { let a = smooth(0, 20, Math.min(u, SLEN - u)) * (1 - tarAt(z)) * smooth(38, 70, stream(trackX(z), z)); for (const p of pondsNear(z, 60)) a *= smooth(p.R + 14, p.R + 44, Math.abs(z - p.z)); if (a > 0) s = { kind: sceneKind(k), a, side: hash(k, 302) > .5 ? 1 : -1, k }; }
  if (sceneMemo.size > 9000) sceneMemo.clear(); sceneMemo.set(key, s); return s; }
const as = (s, kind) => s.kind === kind ? s.a : 0;
// what lies or lands on the road: { id, type, x, z, yaw, side (+1 left), tip (how far from the middle it ends), s size, live (comes down as the car arrives), turn }
const hzMemo = new Map();
function hazardsOf(k) { let o = hzMemo.get(k); if (o) return o; o = []; const kind = sceneKind(k), wild = wildZ((k + .5) * SLEN) > .5, tree = kind === 'trees' || wild && kind !== 'rocks' && kind !== 'ridge' && kind !== 'ice', n = kind === 'trees' || kind === 'rocks' ? 3 : tree ? 1 : 0; let side = hash(k, 311) > .5 ? 1 : -1;
  for (let i = 0; i < n; i++) { const z = k * SLEN + (n === 1 ? 65 : 30 + i * 36) + 6 * (hash(k * 4 + i, 312) - .5), sc = sceneAt(z); if (sc.a < .8) continue; if (kind === 'rocks') side = sc.side; const x = trackX(z); o.push({ id: k * 4 + i, type: kind === 'rocks' ? 'rock' : 'tree', x, z, yaw: trackDir(z), side, tip: kind === 'rocks' ? 1.55 + .5 * hash(k * 4 + i, 313) : .45, s: kind === 'rocks' ? .95 + .35 * hash(k * 4 + i, 314) : 1.15 + .3 * hash(k * 4 + i, 314), live: hash(k * 4 + i, 315) < .62, turn: hash(k * 4 + i, 316) * 6.28 }); side = -side; }
  if (hzMemo.size > 200) hzMemo.clear(); hzMemo.set(k, o); return o; }
export function hazardsNear(z, r) { const o = []; for (let k = Math.floor((z - r) / SLEN); k <= Math.floor((z + r) / SLEN); k++) for (const h of hazardsOf(k)) if (Math.abs(h.z - z) < r) o.push(h); return o.sort((a, b) => Math.abs(a.z - z) - Math.abs(b.z - z)); }
export function hazardSolids(h) { const nx = Math.cos(h.yaw) * h.side, nz = -Math.sin(h.yaw) * h.side, o = []; if (h.type === 'rock') return [{ x: h.x + nx * h.tip, z: h.z + nz * h.tip, r: .74 * h.s }]; for (let q = h.tip + .5; q < h.tip + 7 * h.s; q += .6) o.push({ x: h.x + nx * q, z: h.z + nz * q, r: .30 }); return o; }
// the clean line past them, metres to the left of the middle
export function dodge(z) { let o = 0; for (const h of hazardsNear(z, 22)) o -= h.side * 1.9 * smooth(21, 7, Math.abs(h.z - z)); return clamp(o, -1.9, 1.9); }

/* ---------- height ---------- */
const hills = (x, z) => 21 + 27 * fbm(x * .0021 + 4, z * .0021, 3) + 10 * fbm(x * .0085, z * .0085 + 7, 3) + 18 * Math.max(0, noise(x * .0011 + 9, z * .0011)) + 84 * fbm(x * .0046 + 40, z * .0046 + 11, 2);
// round the road the land takes the height the road was given; further off the hills do as they like
const land = (x, z) => { const o = Math.abs(x - trackX(z)) / Math.sqrt(1 + trackSlope(z) ** 2), h = hills(x, z); return o > 190 ? h : lerp(h, 20 + swell(z) + .22 * (h - 21), smooth(190, 50, o)); };
export const farHeight = (x, z) => { const h = land(x, z); return h < 6 ? 4.4 + 1.6 * Math.exp((h - 6) / 1.6) : h; };
function base(x, z, lk) {          // rolling moraine that dips to the water at streams and lakes
  let h = land(x, z); h = h < 6 ? 4.4 + 1.6 * Math.exp((h - 6) / 1.6) : h; h += 1.1 * noise(x * .045, z * .045) + .35 * noise(x * .14, z * .14);
  const du = wildAt(x, z); if (du > 0) h += du * (1.5 + 5 * Math.abs(noise(x * .021, z * .021 + 5)) + 1.5 * noise(x * .055 + 3, z * .055) + .7 * noise(x * .12, z * .12 + 8));
  h = lerp(h, WATER + 1.5 + .4 * noise(x * .03, z * .03), smooth(170, 16, stream(x, z)));
  for (const l of lk) { const e = Math.hypot(x - l.x, z - l.z); if (e < l.R * 2.4) h = lerp(h, WATER + 1.4, smooth(l.R * 2.4, l.R * 1.1, e)); }
  for (const p of pondsNear(z, 130)) { const e = Math.hypot(x - p.x, z - p.z); h = lerp(h, WATER + .9, smooth(p.R + 125, p.R + 6, e)); }
  const s = Math.hypot(x - trackX(z), z); return s < 95 ? lerp(h, 6.4 + .3 * noise(x * .05, z * .05), smooth(95, 28, s)) : h;
}
const prof = new Map(), dug = new Map(), bed = new Map();
// the steepest the road may be, per metre along z: walls of a climb are straight, drops go down through their bends
const steep = i => { const z = i * 3, k = legAt(z); return 3 * (k === 'climb' ? .37 : k === 'drop' ? .33 * Math.min(1.4, Math.sqrt(1 + trackSlope(z) ** 2)) : .32); };
const bedAt = i => { let y = bed.get(i); if (y === undefined) { const z = i * 3, x = trackX(z); y = base(x, z, lakesNear(x, z, 260)); if (bed.size > 9000) bed.clear(); bed.set(i, y); } return y; };
// steep, but never steeper than a loaded 4x4 can climb: where the land is, the road is dug in
const dugAt = i => { let y = dug.get(i); if (y !== undefined) return y; if (dug.size > 9000) dug.clear(); y = bedAt(i); let a = 0, b = 0; for (let o = 1; o <= 160 && Math.min(a, b) < y - WATER; o++) { a += steep(i - o); b += steep(i + o); y = Math.min(y, bedAt(i - o) + a, bedAt(i + o) + b); } dug.set(i, y); return y; };
function trackY(i) {              // graded height of the track every 3 m
  let y = prof.get(i); if (y !== undefined) return y; let t = 0; for (let o = -5; o <= 5; o++) t += dugAt(i + o);
  const z = i * 3, x = trackX(z), d = stream(x, z), open = as(sceneAt(z), 'fast'); if (open > 0) { let w = 0; for (let o = -24; o <= 24; o += 3) w += dugAt(i + o); t += clamp(w / 17 * 11 - t, -16, 16) * open; } const g = Math.abs(dugAt(i + 6) - dugAt(i - 6)) / 36, calm = 1 - .72 * smooth(.18, .33, g);      // a wall of a climb is hard enough without humps on it
  y = Math.max(WATER + 1.0, t / 11) + as(sceneAt(z), 'crests') * smooth(.24, .10, g) * 1.35 * Math.cos((z % SLEN) * .2094) + calm * (.55 * noise(z * .05, 11) + .3 * noise(z * .13, 3) + roughAt(z) * (.90 * noise(z * .062, 71) + .62 * noise(z * .155, 23) + .36 * smooth(.12, .4, noise(z * .011, 90)) * Math.sin(z * .62))); y = lerp(Math.max(WATER + .4, y), WATER - .30, smooth(26, 7, d)); for (const p of pondsNear(z, 40)) y = lerp(y, WATER + .30, smooth(p.R + 30, p.R - 2, Math.hypot(x - p.x, z - p.z))); if (prof.size > 6000) prof.clear(); prof.set(i, y); return y;
}
// How rough the track is here: smooth stretches to breathe, then humps, whoops and banked, twisted ground
export const roughAt = z => (.45 + .65 * smooth(-.12, .34, noise(z * .0052, 51.3)) + .28 * wildZ(z)) * smooth(24, 70, Math.abs(z)) * (1 - .92 * tarAt(z)) * (1 - .72 * as(sceneAt(z), 'fast') - .6 * as(sceneAt(z), 'crests') - .5 * as(sceneAt(z), 'ice'));
const bend = z => clamp((trackDir(z + 6) - trackDir(z - 6)) * .30, -.15, .15);      // bends are banked: the outside stands higher
const lean = z => -bend(z) * (1 - tarAt(z)) + (.16 * noise(z * .031, 8.2) + .12 * noise(z * .083, 61)) * roughAt(z) + hardAt(z) * .145 * Math.sin(z * .72 + 2 * noise(z * .05, 9));      // sideways tilt, metres per metre
/* ---------- places beside the track ---------- */
const KINDS = ['wreck', 'cabin', 'camp', 'tower', 'village', 'chapel', 'sawmill', 'wreck', 'cabin'], RAD = { cabin: 15, village: 50, sawmill: 27, jetty: 13, tower: 13, camp: 19, wreck: 9, chapel: 16 }, siteMemo = new Map();
export function siteAt(k) { let s = siteMemo.get(k); if (s) return s;
  if (k === 0) { const z = -14, x = trackX(z) - 27; s = { k, id: 'cabin', x, z, yaw: .9, r: 15, y: 6.4 }; }
  else { let z = k * 420 + 150 * (hash(k, 2) - .5), id = KINDS[(hash(k, 9) * KINDS.length) | 0]; const side = hash(k, 4) > .5 ? 1 : -1; if (stream(trackX(z), z) < 90) z += 130; for (const p of pondsNear(z, 90)) z = p.z + (z > p.z ? 1 : -1) * (p.R + RAD[id] + 30); let r = RAD[id], x = trackX(z) + side * (r + 10) / Math.cos(trackDir(z)); for (let n = 0; n < 40; n++) { let m = 1e9; for (let q = -r - 14; q <= r + 14; q += 3) m = Math.min(m, Math.hypot(trackX(z + q) - x, q)); if (m >= r + 8) break; x += side * 4; }
    const near = lakesNear(x, z, 200).find(l => Math.abs(l.z - z) < 120 && l.near < l.R * 1.4 + 45); let yaw = side > 0 ? -1.57 : 1.57, y;
    if (near) { id = 'jetty'; r = 13; const d = near.x > trackX(near.z) ? 1 : -1; x = near.x - d * near.R * .98; z = near.z; yaw = d > 0 ? 1.57 : -1.57; y = WATER + .7; } else y = Math.max(WATER + 1.3, base(x, z, lakesNear(x, z, 260)));
    s = { k, id, x, z, yaw, r, y }; }
  if (siteMemo.size > 400) siteMemo.clear(); siteMemo.set(k, s); return s; }

/* ---------- the window: arrays indexed by world sample modulo N ---------- */
export const H = new Float32Array(N * N), SURF = new Float32Array(N * N * 4), TREES = new Uint8Array(N * N), KIND = new Uint8Array(N * N);   // SURF: offset from the track centre, stoniness, distance, mud; KIND 2 = ice
export const tileOf = v => Math.floor(v / TM);
export function makeTile(tx, tz) {
  const n = TILE * TILE, h = new Float32Array(n), sf = new Float32Array(n * 4), tr = new Uint8Array(n), kd = new Uint8Array(n), x0 = tx * TM, z0 = tz * TM, cx = x0 + TM / 2, cz = z0 + TM / 2;
  const pn = pondsNear(cz, 150), lk = lakesNear(cx, cz, 330), st = []; for (let k = Math.floor((cz - 260) / 420) - 1; k <= Math.ceil((cz + 260) / 420) + 1; k++) { const s = siteAt(k); if (Math.abs(s.x - cx) < TM / 2 + s.r * 2.2 && Math.abs(s.z - cz) < TM / 2 + s.r * 2.2) st.push(s); }
  // nearest point of the track for every sample within 30 m of it
  const D = new Float32Array(n).fill(60), L = new Float32Array(n), Y = new Float32Array(n);
  for (let i = Math.floor((z0 - 40) / 3); i <= (z0 + TM + 40) / 3; i++) { const az = i * 3, ax = trackX(az), bx = trackX(az + 3), dx = bx - ax, len2 = dx * dx + 9, len = Math.sqrt(len2), ya = trackY(i), yb = trackY(i + 1), mx = Math.min(ax, bx) - 30, Mx = Math.max(ax, bx) + 30; if (Mx < x0 || mx > x0 + TM) continue;
    for (let j = Math.max(0, Math.ceil((az - 30 - z0) / CELL)); j <= Math.min(TILE - 1, (az + 33 - z0) / CELL); j++) for (let q = Math.max(0, Math.ceil((mx - x0) / CELL)); q <= Math.min(TILE - 1, (Mx - x0) / CELL); q++) { const px = x0 + q * CELL - ax, pz = z0 + j * CELL - az, t = clamp((px * dx + pz * 3) / len2, 0, 1), e = Math.hypot(px - dx * t, pz - 3 * t), o = j * TILE + q; if (e < D[o]) { D[o] = e; L[o] = (dx * pz - 3 * px) / len; Y[o] = lerp(ya, yb, t); } } }
  for (let j = 0, o = 0; j < TILE; j++) { const zr = z0 + j * CELL, sc = sceneAt(zr), wallL = sc.kind === 'gorge' ? 7.5 : sc.kind === 'ridge' ? -6.5 : sc.kind === 'shelf' ? sc.side * 7.5 : sc.kind === 'rocks' ? (sc.side > 0 ? 7 : 1) : 0, wallR = sc.kind === 'gorge' ? 7.5 : sc.kind === 'ridge' ? -6.5 : sc.kind === 'shelf' ? -sc.side * 7.5 : sc.kind === 'rocks' ? (sc.side < 0 ? 7 : 1) : 0, grade = Math.abs(trackY(Math.round(zr / 3) + 5) - trackY(Math.round(zr / 3) - 5)) / 30, frost = as(sc, 'ice') * smooth(.09, .045, grade), open = as(sc, 'fast'), firm = 1 - .75 * smooth(.20, .30, grade);
   for (let q = 0; q < TILE; q++, o++) {
    const x = x0 + q * CELL, z = z0 + j * CELL, d = D[o]; let y = base(x, z, lk);
    for (const s of st) { const e = Math.hypot(x - s.x, z - s.z); if (e < s.r * 2) y = lerp(y, s.y, smooth(s.r * 2, s.r * 1.05, e)); }
    const cut = smooth(19, 3.2, d); if (d < 30) y = lerp(y, Y[o] - clamp(L[o], -4, 4) * lean(z), cut);
    if (d < 34 && sc.a > 0 && (wallL || wallR)) { const w = lerp(wallR, wallL, smooth(1.5, -1.5, L[o])), e = sc.a * smooth(3.4, 11.5, d) * smooth(34, 19, d); y = lerp(y, Math.max(Y[o] + w * (.85 + .5 * noise(x * .06, z * .06)), WATER + .8), e); }
    // water: how far below the common level the bed lies (negative = dry land)
    let b = (3.4 + 2.2 * noise(x * .03, z * .03) - stream(x, z)) * .16, fr = 0; for (const l of lk) { const e = Math.hypot(x - l.x, z - l.z) + l.R * (.42 * noise(x * .011 + l.x, z * .011) + .14 * noise(x * .034, z * .034 + l.z)), c = Math.min(l.R - e, d - 13) * .06; if (c > b) { b = c; fr = l.frozen; } }
    let ice = false; if (b > -1.6) { const wade = d < 7; y = b < 0 ? lerp(y, Math.min(y, WATER + .45), smooth(-1.6, -.15, b) * (1 - cut)) - (wade ? 0 : .45 * smooth(-.2, 0, b)) : wade ? Math.min(y, WATER - .12) : WATER - Math.min(.12 + b * 1.15, 1.5); ice = b > .02 && !wade && (b < .14 + .4 * Math.max(0, noise(x * .03, z * .03)) || fr > .5 + .9 * noise(x * .014, z * .014)); if (ice) y = WATER + .05; }
    for (const p of pn) { const e = Math.hypot(x - p.x, z - p.z) + p.R * (.34 * noise(x * .021 + p.k, z * .021) + .10 * noise(x * .07, z * .07 + p.k)), c = p.R - e; if (c > -14) { y = c < 0 ? lerp(y, Math.min(y, WATER + .22), smooth(-14, -1, c)) : WATER - .03 - p.dep * smooth(0, 9, c) - .07 * noise(x * .10, z * .10) * smooth(0, 5, c) - .22 * smooth(4, 11, d) * smooth(0, 8, c); if (c > -1) ice = false; } }
    if (frost > .3 && d < 3.6 && frost * .55 + noise(x * .05, z * .045) > .22) ice = true;
    h[o] = y; kd[o] = ice ? 2 : 0; const ta = tarAt(z), du = wildAt(x, z), dry = (1 - ta * smooth(4.6, 3.2, d));
    const on = smooth(3.4, 1.6, d), low = smooth(9.5, 5.2, y) * smooth(WATER, WATER + .3, y), wet = ice ? 0 : 1, shore = smooth(WATER + .75, WATER + .15, y) * smooth(-.35, .1, noise(x * .03, z * .03));
    sf[o * 4] = d < 60 ? L[o] : 60; sf[o * 4 + 2] = d; sf[o * 4 + 3] = wet * Math.max(firm * du * on * smooth(-.22, .02, noise(z * .034, 15.3)), firm * on * smooth(-.12, .14, noise(z * .021, 5.3) + .5 * (low - .4)), shore * .9, .8 * smooth(.42, .56, noise(x * .012 + 30, z * .012)) * low) * dry;
    sf[o * 4 + 1] = clamp(smooth(.16, .42, noise(x * .017 + 60, z * .017)) + .7 * smooth(.2, .5, noise(z * .033, 21)) * smooth(6, 2, d) + .8 * hardAt(z) * smooth(5, 2.4, d) + .7 * du + (wallL > 2 || wallR > 2 ? sc.a * .9 * smooth(3.6, 6, d) * smooth(20, 13, d) : 0), 0, 1) * wet * dry * (1 - .6 * open);
    // trees crowd the track in narrow places and stand back in others
    const gap = lerp(3.7 + 3.4 * smooth(0, .4, noise(z * .011, 33)), 3.7, Math.max(du, .9 * twist(z), smooth(.05, .3, noise(z * .0063, 77.7)))) + 1.6 * ta; let t = smooth(-.34, .0, fbm(x * .0052 + 20, z * .0052, 3)) * (.55 + .45 * smooth(-.3, .3, noise(x * .03, z * .03 + 9))); t = Math.max(t, .85 * smooth(26, 8, d), du * .97) * smooth(gap + 5.5 * open, gap + 1.6 + 7 * open, d) * (1 - sc.a * (sc.kind === 'ridge' ? .92 : sc.kind === 'gorge' || sc.kind === 'rocks' ? .5 : 0) * smooth(20, 13, d)) * smooth(WATER + .5, WATER + .95, y);
    for (const s of st) { const e = Math.hypot(x - s.x, z - s.z); if (e < s.r * 1.5) t *= smooth(s.r * .95, s.r * 1.4, e); } t *= smooth(12, 26, Math.hypot(x - trackX(0), z)); tr[o] = t * 255;
  } }
  return { tx, tz, h, sf, tr, kd };
}
const M1 = N - 1, slot = t => ((t % (N / TILE)) + N / TILE) % (N / TILE);
export const have = new Map();     // slot -> "tx,tz" of the tile that lives there
export function putTile(t) { const a = slot(t.tx) * TILE, b = slot(t.tz) * TILE; for (let j = 0; j < TILE; j++) { const o = (b + j) * N + a, k = j * TILE; H.set(t.h.subarray(k, k + TILE), o); SURF.set(t.sf.subarray(k * 4, (k + TILE) * 4), o * 4); TREES.set(t.tr.subarray(k, k + TILE), o); KIND.set(t.kd.subarray(k, k + TILE), o); } have.set(slot(t.tz) * 64 + slot(t.tx), t.tx + ',' + t.tz); return [a, b]; }
export function missing(x, z) { const cx = tileOf(x - TM / 2) + 1, cz = tileOf(z - TM / 2) + 1, h = N / TILE / 2, o = []; for (let j = cz - h; j < cz + h; j++) for (let i = cx - h; i < cx + h; i++) if (have.get(slot(j) * 64 + slot(i)) !== i + ',' + j) o.push([i, j, Math.hypot((i + .5) * TM - x, (j + .5) * TM - z)]); return o.sort((a, b) => a[2] - b[2]); }
// is the real land there yet for this square, or still what lay a kilometre back?
export function landed(x0, z0, size) { for (let j = tileOf(z0 - 4); j <= tileOf(z0 + size + 4); j++) for (let i = tileOf(x0 - 4); i <= tileOf(x0 + size + 4); i++) if (have.get(slot(j) * 64 + slot(i)) !== i + ',' + j) return false; return true; }
export function fillSync(x, z) { for (const [i, j] of missing(x, z)) putTile(makeTile(i, j)); }

// cubic B-spline sample; the terrain shader does exactly the same, so wheels touch what you see
export function heightAt(x, z) {
  x /= CELL; z /= CELL; const i = Math.floor(x), j = Math.floor(z), a = x - i, b = z - j;
  const w0 = (1 - a) ** 3 / 6, w1 = (3 * a * a * a - 6 * a * a + 4) / 6, w3 = a * a * a / 6, w2 = 1 - w0 - w1 - w3, v0 = (1 - b) ** 3 / 6, v1 = (3 * b * b * b - 6 * b * b + 4) / 6, v3 = b * b * b / 6, v2 = 1 - v0 - v1 - v3;
  const A = i - 1 & M1, B = i & M1, C = i + 1 & M1, E = i + 2 & M1, row = jj => { const o = (jj & M1) * N; return w0 * H[o + A] + w1 * H[o + B] + w2 * H[o + C] + w3 * H[o + E]; };
  return v0 * row(j - 1) + v1 * row(j) + v2 * row(j + 1) + v3 * row(j + 2);
}
const four = (x, z) => { x /= CELL; z /= CELL; const i = Math.floor(x), j = Math.floor(z); F[0] = x - i; F[1] = z - j; const o = (j & M1) * N, p = (j + 1 & M1) * N; K[0] = o + (i & M1); K[1] = o + (i + 1 & M1); K[2] = p + (i & M1); K[3] = p + (i + 1 & M1); }, F = [0, 0], K = [0, 0, 0, 0];
export function heightFast(x, z) { four(x, z); const a = F[0], b = F[1]; return (H[K[0]] * (1 - a) + H[K[1]] * a) * (1 - b) + (H[K[2]] * (1 - a) + H[K[3]] * a) * b; }
export function normalAt(x, z, out) { const e = .3; return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize(); }
export function forestAt(x, z) { return TREES[(Math.round(z / CELL) & M1) * N + (Math.round(x / CELL) & M1)] / 255; }

/* ---------- what the tyres are on ---------- */
// The old wheel ruts of the track, rocks and roots included; identical in the shader (trailDY)
export function trailDY(lat, s, d, mud, stony = 0) {
  if (d > 2.6) return 0; const a = Math.abs(lat), n = .5 + .5 * Math.sin(s * .21 + 3 * Math.sin(s * .05)), f = 1 - smooth(1.9, 2.6, d), root = Math.sin(s * .9 + lat * .55 + 2 * Math.sin(s * .13));
  const hole = Math.sin(s * .83 + 1.7 * Math.sin(s * .11)) * Math.cos(lat * 1.9 + 2 * Math.sin(s * .17));      // potholes, now under one wheel, now under the other
  return f * (-.13 * smooth(.62, .92, hole) - (.070 + .165 * mud) * (.5 + .9 * n) * Math.exp(-(((a - .80) / .23) ** 2)) + .045 * Math.exp(-((a / .34) ** 2)) + .06 * Math.exp(-(((a - 1.45) / .24) ** 2)) + (.034 + .034 * mud) * Math.sin(s * 1.7 + lat * 1.3) * Math.sin(s * .63) + (.035 + .10 * stony) * smooth(.88, 1, root));
}
export const cond = { wet: 0, snow: .2 };           // set by the weather
//            snow  mud   ice  trail water floor tarmac sand
const GRIP = [.62, .60, .16, .74, .55, .80, 1.08, .66], SOFT = [1, .9, 0, .16, .5, .35, 0, .72], ROUGH = [.2, .5, .03, .3, .3, 1, .05, .15];
export function surfaceAt(x, z, out = {}) {
  four(x, z); const a = F[0], b = F[1], w0 = (1 - a) * (1 - b), w1 = a * (1 - b), w2 = (1 - a) * b, w3 = a * b, k0 = K[0] * 4, k1 = K[1] * 4, k2 = K[2] * 4, k3 = K[3] * 4, at = c => SURF[k0 + c] * w0 + SURF[k1 + c] * w1 + SURF[k2 + c] * w2 + SURF[k3 + c] * w3;
  const near = K[(a > .5 ? 1 : 0) + (b > .5 ? 2 : 0)], d = at(2), mud = at(3), st = at(1), h = H[K[0]] * w0 + H[K[1]] * w1 + H[K[2]] * w2 + H[K[3]] * w3; let t;
  if (KIND[near] & 2) t = 2; else if (h < WATER - .04) t = 4; else if (mud > .5) t = 1; else if (d < 2.1) t = 3; else t = TREES[near] > 110 && noise(x * .06, z * .06) > -.12 ? 5 : 0;
  const ta = tarAt(z); if (t !== 2 && t !== 4) { if (ta > .5 && d < 2.85) t = 6; }
  const sn = t === 4 || t === 2 ? cond.snow * .4 : cond.snow, wt = cond.wet;
  out.type = t; out.grip = GRIP[t] * (1 - .14 * sn * (t !== 0 ? 1 : 0)) * (1 - (t === 1 ? .16 : t === 2 ? .3 : .08) * wt); out.soft = clamp(SOFT[t] + (t === 3 || t === 5 ? .32 * sn : 0) + (t === 1 || t === 3 ? .12 * wt : 0), 0, 1.1); out.rough = ROUGH[t] + .8 * st * (t > 1 && t !== 2 ? 1 : .4); out.deep = t === 4 ? WATER - h : 0; out.mud = mud; out.dy = trailDY(at(0), z, d, clamp(mud, 0, 1), st) * (1 - .93 * ta); return out;
}

/* ---------- long shadows of hills and forest, for any sun ---------- */
export function bakeSun(sx, sy, sz, cx, cz) {   // returns slope+light and shadow-height textures for the whole window
  const hx = Math.abs(sx) >= Math.abs(sz), M = hx ? sx : sz, m = (hx ? sz : sx) / Math.abs(M || 1e-6), drop = CELL * sy / Math.abs(M || 1e-6), step = CELL * Math.hypot(1, m), dir = M > 0 ? 1 : -1, i0 = Math.round(cx / CELL) - N / 2, j0 = Math.round(cz / CELL) - N / 2;
  const at = (a, b) => hx ? (b + j0 & M1) * N + (a + i0 & M1) : (a + j0 & M1) * N + (b + i0 & M1), S = new Float32Array(N * N), D = new Float32Array(N * N), vis = new Float32Array(N * N);
  for (let k = 0; k < N; k++) { const a = dir > 0 ? N - 1 - k : k; for (let b = 0; b < N; b++) { const o = at(a, b), wi = o & M1, wj = o >> 9; let s = H[o], d = 0; const pa = a + dir; if (pa >= 0 && pa < N) { const pb = clamp(b + m, 0, N - 1.001), i = pb | 0, f = pb - i, u = at(pa, i), v = at(pa, i + 1), up = S[u] * (1 - f) + S[v] * f - drop; if (up > s) { s = up; d = D[f < .5 ? u : v] + step; } }
    // crowns throw broken shade: the canopy is a rough surface with holes in it
    const t = TREES[o]; let c = 0; if (t > 40) { const r = hash(wi, wj); if (r < t / 255 * .24) c = H[o] + 6 + 8 * hash(wj, wi + 7); }
    const pen = .15 + d * .03; vis[o] = 1 - smooth(-.25 * pen, pen, s - H[o] - .03) * (1 - .30 * smooth(12, 60, d)); S[o] = Math.max(s, c); if (c > s) D[o] = 0; else D[o] = d; } }
  const slope = new Float32Array(N * N * 4), shade = new Float32Array(N * N * 2);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const o = j * N + i, l = j * N + (i - 1 & M1), r = j * N + (i + 1 & M1), u = (j - 1 & M1) * N + i, v = (j + 1 & M1) * N + i;
    slope[o * 4] = (H[r] - H[l]) / (2 * CELL); slope[o * 4 + 1] = (H[v] - H[u]) / (2 * CELL); slope[o * 4 + 2] = (vis[o] * 4 + 2 * (vis[l] + vis[r] + vis[u] + vis[v]) + vis[(j - 1 & M1) * N + (i - 1 & M1)] + vis[(j - 1 & M1) * N + (i + 1 & M1)] + vis[(j + 1 & M1) * N + (i - 1 & M1)] + vis[(j + 1 & M1) * N + (i + 1 & M1)]) / 16; slope[o * 4 + 3] = clamp(((H[l] + H[r] + H[u] + H[v]) / 4 - H[o]) * .5, -1, 1); shade[o * 2] = S[o]; shade[o * 2 + 1] = H[o]; }
  return { slope, shade };
}
