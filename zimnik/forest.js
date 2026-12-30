// Forest: endless snowbound Siberian taiga: spruce, Siberian pine, larch, birch, snags and the ground layer under them.
// makeForest(q, url, renderer?) -> {group, update(camera, sun, dt), near(x, z) -> [{x, z, r}] trunks within 8 m, stats()}
// At load: needle boughs, twigs and barks are rasterised from real geometry (thousands of needles) into texture arrays,
// tree variants are built as tapered trunks, branches and bent bough cards, and far impostors are rendered from them.
// At run time: 64 m chunks are planted from forestAt and a per-chunk seed (pooled arrays, one chunk a frame); every
// variant is one instanced draw per level: near < 35 m, mid < 110 m, then 8-view impostors to 450 m, dithered between.
import * as THREE from 'three';
import * as W from './world.js';

const { rng, noise, U, patch } = W;
const CH = 64, VIEW = 450, DROP = VIEW + 40, NEAR = 35, MID = 110, GROUND = 46, SHADOW = 25;
const TAU = Math.PI * 2, leafy = 'vT.w>.5&&vT.w<1.5', clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
const hash2 = (i, j) => { let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/* ================= textures: one layer per bough, bark and plant ================= */
const L_SPRUCE = 0, L_PINE = 1, L_LARCH = 2, L_BIRCH = 3, L_SHRUB = 4, L_GRASS = 5, L_STALK = 6, B_SPRUCE = 7, B_PINE = 8, B_PINETOP = 9, B_BIRCH = 10, B_DEAD = 11, B_ROCK = 12, LAYERS = 13;

// A small rasteriser: round, tapered strokes (needles, twigs, blades) and snow clumps with depth, normal and masks.
function painter(S) {
  const z = new Float32Array(S * S), sh = new Float32Array(S * S), col = new Uint8Array(S * S * 4), nrm = new Uint8Array(S * S * 4), G = 512, grain = new Float32Array(G * G);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) grain[j * G + i] = vnoise(i / 9, j / 9, 4096, 4096) * .65 + vnoise(i / 3.1, j / 3.1, 4096, 4096) * .35;
  const at = (i, j) => grain[((j * 512 / S) & 511) * G + ((i * 512 / S) & 511)];
  const reset = () => { z.fill(-1e9); sh.fill(0); col.fill(0); for (let i = 0; i < S * S; i++) { nrm[i * 4] = nrm[i * 4 + 1] = 128; nrm[i * 4 + 2] = nrm[i * 4 + 3] = 0; } };
  // coordinates in 0..1 (v up), radii in 1/512 of the tile; thick: how much light it stops
  function stroke(x0, y0, x1, y1, r0, r1, depth, c, thick) {
    x0 *= S; y0 *= S; x1 *= S; y1 *= S; r0 *= S / 512; r1 *= S / 512;
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1, R = Math.max(r0, r1, .6) + 1, len = Math.sqrt(L2), px = -dy / len, py = dx / len;
    const ay = Math.max(0, Math.floor(Math.min(y0, y1) - R)), by = Math.min(S - 1, Math.ceil(Math.max(y0, y1) + R));
    for (let y = ay; y <= by; y++) {
      let t0 = 0, t1 = 1;                                   // only the stretch of the stroke that crosses this row
      if (Math.abs(dy) > 1) { const a = (y - R - y0) / dy, b = (y + R - y0) / dy; t0 = clamp(Math.min(a, b), 0, 1); t1 = clamp(Math.max(a, b), 0, 1); }
      const xa = x0 + dx * t0, xb = x0 + dx * t1, ax = Math.max(0, Math.floor(Math.min(xa, xb) - R)), bx = Math.min(S - 1, Math.ceil(Math.max(xa, xb) + R));
      for (let x = ax; x <= bx; x++) {
        const t = clamp(((x + .5 - x0) * dx + (y + .5 - y0) * dy) / L2, 0, 1), ex = x + .5 - x0 - dx * t, ey = y + .5 - y0 - dy * t, r = Math.max(.6, r0 + (r1 - r0) * t), d2 = ex * ex + ey * ey;
        if (d2 > r * r) continue;
        const k = clamp((ex * px + ey * py) / r, -1, 1), up = Math.sqrt(1 - k * k), h = depth + up * r, i = y * S + x;
        if (h < z[i]) continue;
        z[i] = h; const o = i * 4, q = .66 + .34 * up;
        col[o] = c[0] * q; col[o + 1] = c[1] * q; col[o + 2] = c[2] * q; col[o + 3] = 255;
        nrm[o] = 128 + 110 * px * k; nrm[o + 1] = 128 + 110 * py * k; nrm[o + 2] = thick * 255;
      }
    }
  }
  // a rounded clump of snow: it only adds to a height field, so neighbouring clumps melt into one soft mass
  function snow(x, y, r) {
    x *= S; y *= S; r *= S / 512;
    for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(S - 1, y + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(S - 1, x + r); i++) {
      const dx = (i - x) / r, dy = (j - y) / r, q = dx * dx + dy * dy; if (q >= 1) continue;
      const k = j * S + i, h = (1 - q) * r; if (h > sh[k]) sh[k] = h;
    }
  }
  // turn the snow heights into cover, normals and ragged edges that break up into the needles
  function settle(under) {
    const u = S / 512, H = (i, j) => sh[clamp(j, 0, S - 1) * S + clamp(i, 0, S - 1)];
    // melt the clumps together: two box blurs turn separate domes into one soft drift
    const w = Math.round(4 * u), line = new Float32Array(S);
    for (let pass = 0; pass < 4; pass++) for (let a = 0; a < S; a++) {
      const at_ = pass & 1 ? b => b * S + a : b => a * S + b; let sum = 0;
      for (let b = 0; b < S; b++) line[b] = sh[at_(b)];
      for (let b = -w; b < S; b++) { if (b + w < S) sum += line[b + w]; if (b - w - 1 >= 0) sum -= line[b - w - 1]; if (b >= 0) sh[at_(b)] = sum / (2 * w + 1); }
    }
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const k = j * S + i, v = sh[k]; if (v <= 0) continue;
      const o = k * 4, g = at(i, j), body = col[o + 3] > 0, poke = body && v < 9 * u && at(i * 3 % S, j * 3 % S) > .6, m = poke ? 0 : clamp((v / u - 1.6 - 9 * (g - .25) + (body ? .6 : -1.4)) / 3.5, 0, 1);
      if (m <= 0) continue;
      if (!body) { if (m < .45) continue; col[o] = under[0]; col[o + 1] = under[1]; col[o + 2] = under[2]; col[o + 3] = 255; }
      const e = 3, sx = (H(i - e, j) - H(i + e, j)) / (2 * e) * 3 + (at(i - 2, j) - at(i + 2, j)) * .7, sy = (H(i, j - e) - H(i, j + e)) / (2 * e) * 3 + (at(i, j - 2) - at(i, j + 2)) * .7, q = 1 / Math.sqrt(sx * sx + sy * sy + 1);
      nrm[o] = 128 + 127 * sx * q * m; nrm[o + 1] = 128 + 127 * sy * q * m; nrm[o + 2] = Math.max(nrm[o + 2], 210 * m); nrm[o + 3] = 255 * m;
    }
  }
  return { col, nrm, reset, stroke, snow, settle };
}
const vary = (c, R, a = .2) => { const k = 1 - a + 2 * a * R(); return [c[0] * k, c[1] * k, c[2] * k]; };

// needles along a twig, both sides, fanned forward; lower needles darker
function needles(p, R, x0, y0, x1, y1, n, len, r, c, z) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  for (let i = 0; i < n; i++) {
    const t = (i + R()) / n, x = lerp(x0, x1, t), y = lerp(y0, y1, t), side = i & 1 ? 1 : -1, b = a + side * (.4 + .85 * R()), L = len * (.6 + .75 * R()) * (1 - .3 * t), under = R(), v = R();
    const tone = v < .06 ? [86, 76, 50] : v > .86 ? [70, 90, 70] : c, k = (.66 + .5 * under) * (.85 + .3 * R());
    p.stroke(x, y, x + Math.cos(b) * L, y + Math.sin(b) * L, r, r * .35, z + under * 6, [tone[0] * k, tone[1] * k, tone[2] * k], .3 + .35 * under);
  }
}
const DRAW = [];
DRAW[L_SPRUCE] = DRAW_spruce; DRAW[L_PINE] = DRAW_pine; DRAW[L_LARCH] = DRAW_larch; DRAW[L_BIRCH] = DRAW_birch;
const WOOD = [56, 42, 32];
function DRAW_spruce(p, R) {   // a flat frond: main stem, alternating side twigs with their own twigs, all furred with fine needles
  const green = [47, 64, 49], under = [36, 50, 39], tips = [], limbs = [];
  p.stroke(.5, 0, .5, .97, 6, 1.2, 4, WOOD, 1);
  for (let k = 0; k < 15; k++) {
    const t = .03 + k * .062, y = t, L = (.5 - .03) * Math.pow(1 - t, .55) * (.85 + .25 * R()) + .05;
    for (const s of [-1, 1]) {
      const ex = .5 + s * L, ey = y + L * (.45 + .25 * R()) + .02 * R(), mx = .5 + s * L * .55, my = y + (ey - y) * .42;
      limbs.push([ex, y, ey]); p.stroke(.5, y, mx, my, 2.8, 1.6, 3, WOOD, .8); p.stroke(mx, my, ex, ey, 1.6, .7, 3, WOOD, .8);
      needles(p, R, .5, y, mx, my, 70, .036, 1.25, green, 6); needles(p, R, mx, my, ex, ey, 84, .036, 1.15, green, 8);
      for (let j = 1; j <= 4; j++) { const u = j / 5, bx = lerp(.5, ex, u), by = lerp(y, ey, u) - .01, dx = s * L * .15 * (1 - u * .5), dy = (j & 1 ? -.04 : .075) * (1 - u * .4);
        p.stroke(bx, by, bx + dx, by + dy, 1.2, .5, 3, WOOD, .7); needles(p, R, bx, by, bx + dx * 1.05, by + dy * 1.05, 34, .028, 1.05, green, 4); tips.push([bx + dx * .6, by + dy * .6]); }
      needles(p, R, ex - s * .02, ey - .02, ex + s * .012, ey + .016, 16, .03, 1.1, green, 9); tips.push([ex, ey]);
    }
  }
  needles(p, R, .5, .8, .5, .99, 130, .042, 1.2, green, 9);
  // snow: a narrow drift on the stem and streaks lying along the twigs, needles showing round and through it
  for (let i = 0; i < 40; i++) p.snow(.5 + (R() - .5) * .05, .03 + i * .021, (18 * (1 - i / 60) + 5) * (.55 + .7 * R()));
  for (const [ex, y, ey] of limbs) if (R() < .7) { const from = R() * .2, reach = .35 + .55 * R(); for (let i = 0; i <= 18; i++) { const u = from + i / 18 * reach; if (u > 1 || R() < .2) continue; p.snow(lerp(.5, ex, u) + (R() - .5) * .014, lerp(y, ey, u) + .008 + (R() - .5) * .012, (16 - 8 * u) * (.5 + .8 * R())); } }
  for (const [x, y] of tips) if (R() < .14) p.snow(x, y, 6 + R() * 7);
  p.settle(under);
}
function DRAW_pine(p, R) {    // Siberian pine: long soft needles in dense tufts on a forked shoot
  const green = [52, 70, 56], ends = [[.5, .66], [.25, .5], [.75, .52], [.33, .76], [.68, .78], [.5, .4]];
  p.stroke(.5, 0, .5, .45, 7, 4, 0, WOOD, 1);
  for (const [x, y] of ends) p.stroke(.5, .28, x, y - .05, 3.6, 2, 0, WOOD, 1);
  for (const [j, [x, y]] of ends.entries()) for (let i = 0; i < 380; i++) {
    const a = R() * TAU, L = .09 + .15 * R(), bx = x + (R() - .5) * .05, by = y - .07 + .1 * R(), lift = R();
    p.stroke(bx, by, bx + Math.cos(a) * L, by + Math.abs(Math.sin(a)) * L * (Math.sin(a) > -.3 ? 1 : -.4) + .02, 1.05, .45, lift * 12 + j, vary(green, R, .25).map(v => v * (.6 + .55 * lift)), .3 + .4 * lift);
  }
  for (const [x, y] of ends) for (let i = 0; i < 26; i++) p.snow(x + (R() - .5) * .15, y + .01 + (R() - .5) * .06, 6 + R() * 10);
  p.settle([36, 50, 40]);
}
function DRAW_larch(p, R) {   // winter larch: thin knobbed twigs, sparse golden tufts
  const wood = [92, 74, 56], gold = [[168, 134, 66], [146, 112, 60], [120, 100, 66], [176, 150, 90]];
  p.stroke(.5, 0, .5, .98, 4, .8, 4, wood, 1);
  for (let k = 0; k < 19; k++) for (const s of [-1, 1]) {
    const y = .03 + k * .05 + (s > 0 ? .022 : 0), L = .38 * (1 - y * .65) * (.6 + .6 * R()), ex = .5 + s * L, ey = y + L * (.2 + .55 * R()) - .04, c = gold[R() * 4 | 0], full = R();
    p.stroke(.5, y, ex, ey, 1.6, .55, 3, vary(wood, R), .9);
    for (let j = 0; j < 7; j++) { const u = (j + R()) / 7, x = lerp(.5, ex, u), q = lerp(y, ey, u), down = R() < .5 ? -1 : 1, tx = x + (R() - .5) * .06, ty = q + down * (.02 + .035 * R());
      p.stroke(x, q, tx, ty, .9, .45, 3, wood, .7);
      if (R() < full * .7) for (let n = 0; n < 9; n++) { const a = R() * TAU; p.stroke(tx, ty, tx + Math.cos(a) * .019, ty + Math.sin(a) * .019, .75, .35, 5, vary(c, R, .3), .25); } }
    if (R() < .25) p.snow(lerp(.5, ex, .4), lerp(y, ey, .4), 5 + R() * 6);
  }
  p.settle(wood);
}
function DRAW_birch(p, R) {   // hanging birch twigs (v = 1 is where they hang from): a fine dark red-brown veil
  const wood = [62, 48, 48];
  for (let k = 0; k < 17; k++) {
    let x = .5 + (R() - .5) * .6, y = .99, a = -Math.PI / 2 + (x - .5) * 1.8 + (R() - .5) * .6, w = 1.7;
    const n = 9 + (R() * 7 | 0);
    for (let i = 0; i < n && y > .04; i++) {
      const nx = x + Math.cos(a) * .068, ny = y + Math.sin(a) * .068; p.stroke(x, y, nx, ny, w, w * .9, k, vary(wood, R), .9);
      for (let j = 0; j < 2; j++) if (R() < .62) { const b = a + (R() < .5 ? 1 : -1) * (.45 + .8 * R()), L = .035 + .085 * R(), ex = x + Math.cos(b) * L, ey = y + Math.sin(b) * L - .02; p.stroke(x, y, ex, ey, .8, .45, k, vary(wood, R), .8); if (R() < .1) p.stroke(ex, ey, ex, ey - .028, 1.6, 1.2, k + 2, [112, 86, 62], .9); }
      x = nx; y = ny; w *= .9; a += (-Math.PI / 2 - a) * .2 + (R() - .5) * .4;
    }
  }
}
DRAW[L_SHRUB] = (p, R) => {   // lingonberry and heather: small leathery leaves on wiry stems, red berries, snow caught on top
  for (let k = 0; k < 46; k++) {
    const x0 = .5 + (R() - .5) * .3, x1 = x0 + (R() - .5) * .66, y1 = .3 + .62 * R() * (1 - Math.abs(x1 - .5)); p.stroke(x0, 0, x1, y1, 2.4, 1, k, WOOD, .8);
    for (let i = 0; i < 16; i++) { const u = .25 + .75 * i / 16, x = lerp(x0, x1, u), y = y1 * u, a = R() * TAU; p.stroke(x, y, x + Math.cos(a) * .035, y + Math.sin(a) * .028, 6, 2.5, k + R(), vary(R() < .2 ? [128, 62, 40] : [58, 84, 40], R), .8); }
    if (R() < .25) p.stroke(x1, y1, x1 + .004, y1, 6, 6, 60, [168, 34, 26], 1);
    if (R() < .4) p.snow(x1, y1 + .02, 10 + 11 * R());
  }
  p.settle([50, 68, 40]);
};
DRAW[L_GRASS] = (p, R) => {   // dead sedge standing through the snow
  for (let k = 0; k < 150; k++) {
    let x = .5 + (R() - .5) * .26, y = 0; const lean = (x - .5) * 2.2 + (R() - .5) * .5, H = .4 + .58 * R(), c = vary([112, 98, 70], R, .3);
    for (let i = 1; i <= 7; i++) { const u = i / 7, nx = x + lean * .075 * u, ny = y + H / 7 * (1 - .75 * u * u * Math.abs(lean)); p.stroke(x, y, nx, ny, 2.4 * (1 - u) + .9, 2.4 * (1 - u) + .6, k % 9, c, .5); x = nx; y = ny; }
  }
};
DRAW[L_STALK] = (p, R) => {   // dead fern fronds and umbel stalks
  for (let k = 0; k < 9; k++) {
    const x1 = .08 + .84 * k / 8, y1 = .5 + .45 * R() * (1 - Math.abs(x1 - .5) * .8), mx = lerp(.5, x1, .45), my = y1 * .75, c = vary([104, 74, 46], R);
    p.stroke(.5, 0, mx, my, 3, 2, k, c, .9); p.stroke(mx, my, x1, y1, 2, .8, k, c, .9);
    for (let i = 1; i < 15; i++) { const u = i / 15, x = u < .5 ? lerp(.5, mx, u * 2) : lerp(mx, x1, u * 2 - 1), y = u < .5 ? my * u * 2 : lerp(my, y1, u * 2 - 1), L = .085 * (1 - u * .8);
      for (const s of [-1, 1]) p.stroke(x, y, x + s * L, y + L * .25 - .02, 3.4, .7, k + .5, vary(c, R), .5); }
    if (R() < .5) p.snow(x1, y1, 9 + 7 * R());
  }
  p.settle([90, 66, 44]);
};

// tileable value noise with integer periods
function vnoise(x, y, px, py) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const a = hash2(x0, y0), b = hash2(x1, y0), c = hash2(x0, y1), d = hash2(x1, y1); return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
// scaly plates separated by furrows: distance between the two nearest of jittered points (tiles)
function plates(u, v, cu, cv) {
  const x = u * cu, y = v * cv, i = Math.floor(x), j = Math.floor(y); let f1 = 9, f2 = 9, id = 0;
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const p = ((i + a) % cu + cu) % cu, q = ((j + b) % cv + cv) % cv, d = Math.hypot(i + a + hash2(p, q) - x, j + b + hash2(q + 71, p) - y); if (d < f1) { f2 = f1; f1 = d; id = hash2(p + 9, q + 3); } else if (d < f2) f2 = d; }
  return [f2 - f1, id];
}
// bark and rock: (u, v) -> [r, g, b, height, lichen]
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const BARK = {
  [B_SPRUCE]: (u, v) => { const w = vnoise(u * 8, v * 8, 8, 8), [e, id] = plates(u + w * .09, v + vnoise(u * 20, v * 20, 20, 20) * .05, 11, 14), s = clamp(e * 2.6 + .4 * (vnoise(u * 48, v * 48, 48, 48) - .5), 0, 1), h = s * (.55 + .45 * id) + .15 * vnoise(u * 96, v * 48, 96, 48); return [...mix3([34, 24, 18], mix3([96, 76, 62], [130, 118, 108], id), s), h]; },
  [B_PINE]: (u, v) => { const w = vnoise(u * 6, v * 5, 6, 5), w2 = vnoise(u * 18, v * 12, 18, 12), [e, id] = plates(u + w * .12 + w2 * .04, v + w2 * .07, 9, 3), s = clamp(e * 2.4 - .12 + .3 * (w2 - .5), 0, 1), f = vnoise(u * 72, v * 40, 72, 40), crack = vnoise(u * 14, v * 70, 14, 70) > .7 ? 1 : 0, h = s * (.62 + .25 * id - .18 * crack) + .28 * f;
    return [...mix3([42, 29, 22], mix3([106, 76, 58], [132, 112, 100], id * .7 + f * .3), s * (.75 + .35 * f) * (1 - .25 * crack)), h]; },
  [B_PINETOP]: (u, v) => { const f = vnoise(u * 10, v * 30, 10, 30), g = vnoise(u * 24, v * 64, 24, 64), flake = f > .56 ? 1 : 0; return [...mix3(mix3([196, 112, 54], [232, 160, 92], g), [112, 66, 46], flake * .75), .4 + .35 * flake + .2 * g]; },
  [B_BIRCH]: (u, v) => { const g = vnoise(u * 12, v * 3, 12, 3), dash = vnoise(u * 7 + g, v * 56, 7, 56), patchy = vnoise(u * 5, v * 7, 5, 7) * .7 + vnoise(u * 20, v * 20, 20, 20) * .3, mark = patchy > .66 ? 1 : 0, peel = vnoise(u * 3, v * 40, 3, 40);
    let c = mix3([212, 206, 196], [240, 236, 228], vnoise(u * 40, v * 10, 40, 10)); if (peel > .66) c = mix3(c, [196, 164, 136], .6); if (dash > .74) c = mix3(c, [70, 60, 52], .75); if (mark) c = mix3([24, 22, 21], [70, 62, 54], vnoise(u * 60, v * 60, 60, 60)); return [...c, mark ? .15 : .55 + (peel > .66 ? .18 : 0) - (dash > .74 ? .2 : 0)]; },
  [B_DEAD]: (u, v) => { const w = vnoise(u * 6, v * 3, 6, 3), g = vnoise(u * 48 + w * 3, v * 4, 48, 4), [e] = plates(u, v, 5, 3), h = clamp(g * .8 + e * .3, 0, 1); return [...mix3([48, 40, 34], [164, 152, 138], h), h]; },
  [B_ROCK]: (u, v) => { const [e, id] = plates(u + .06 * vnoise(u * 9, v * 9, 9, 9), v, 5, 5), n = vnoise(u * 24, v * 24, 24, 24) * .5 + vnoise(u * 80, v * 80, 80, 80) * .5; return [...mix3([78, 80, 82], [136, 132, 124], n * .7 + id * .3).map(c => c * (e < .05 ? .6 : 1)), clamp(e * 1.4, 0, .6) + n * .4]; },
};
function makeTextures(S, SB) {
  const pack = (first, count, S) => {
    const col = new Uint8Array(S * S * 4 * count), nrm = new Uint8Array(S * S * 4 * count), p = painter(S), hgt = new Float32Array(S * S);
    for (let l = first; l < first + count; l++) {
      const o0 = (l - first) * S * S * 4;
      if (DRAW[l]) {
        p.reset(); DRAW[l](p, rng(31 + l * 7));
        const c = p.col; let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < S * S * 4; i += 4) if (c[i + 3]) { r += c[i]; g += c[i + 1]; b += c[i + 2]; n++; }
        r /= n; g /= n; b /= n; for (let i = 0; i < S * S * 4; i += 4) if (!c[i + 3]) { c[i] = r; c[i + 1] = g; c[i + 2] = b; }   // no dark fringes in the mips
        col.set(c, o0); nrm.set(p.nrm, o0);
      } else {
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const c = BARK[l](i / S, j / S), o = o0 + (j * S + i) * 4, k = l === B_ROCK ? 1 : .5 + .62 * Math.min(1, c[3] * 1.3); col[o] = c[0] * k; col[o + 1] = c[1] * k; col[o + 2] = c[2] * k; col[o + 3] = 255; hgt[j * S + i] = c[3]; }   // furrows are dark as well as deep
        const k = S / 50;
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
          const o = o0 + (j * S + i) * 4, dx = (hgt[j * S + (i - 1 + S) % S] - hgt[j * S + (i + 1) % S]) * k, dy = (hgt[((j - 1 + S) % S) * S + i] - hgt[((j + 1) % S) * S + i]) * k, q = 1 / Math.sqrt(dx * dx + dy * dy + 1);
          nrm[o] = 128 + 127 * dx * q; nrm[o + 1] = 128 + 127 * dy * q; nrm[o + 2] = hgt[j * S + i] * 255; nrm[o + 3] = vnoise(i / S * 9, j / S * 9, 9, 9) * 160 + vnoise(i / S * 64, j / S * 64, 64, 64) * 95;   // a: where lichen and moss take hold
        }
      }
    }
    return [col, nrm].map((d, n) => { const t = new THREE.DataArrayTexture(d, S, S, count); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (!n) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; });
  };
  const hi = pack(0, 4, SB), lo = pack(4, LAYERS - 4, S);
  return { fHi: { value: hi[0] }, fHiN: { value: hi[1] }, fCol: { value: lo[0] }, fNrm: { value: lo[1] } };
}
// layers 0..3 are the boughs
const PICK = `uniform sampler2DArray fHi, fHiN, fCol, fNrm; uniform float uMipB;
vec4 tCol(vec2 u, float l){ return l<3.5?texture(fHi,vec3(u,l),uMipB):texture(fCol,vec3(u,l-4.),uMipB); }
vec4 tNrm(vec2 u, float l){ return l<3.5?texture(fHiN,vec3(u,l),uMipB):texture(fNrm,vec3(u,l-4.),uMipB); }`;

/* ================= geometry ================= */
// aT: layer, sway (bough bounce and flutter), ambient light reaching it, kind (0 solid, 1 foliage)
class Geo {
  constructor() { this.p = []; this.n = []; this.u = []; this.t = []; this.i = []; }
  v(x, y, z, nx, ny, nz, u, v, layer, sway, ao, kind) { const l = Math.hypot(nx, ny, nz) || 1; this.p.push(x, y, z); this.n.push(nx / l, ny / l, nz / l); this.u.push(u, v); this.t.push(layer, sway, ao, kind); return this.p.length / 3 - 1; }
  grid(base, rows, cols) { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = base + r * (cols + 1) + c, b = a + cols + 1; this.i.push(a, a + 1, b, a + 1, b + 1, b); } }
  get tris() { return this.i.length / 3; }
  build() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('aT', new THREE.Float32BufferAttribute(this.t, 4)); g.setIndex(this.i); g.computeBoundingSphere(); return g; }
}
// tapered tube along a list of [x, y, z, radius]
function tube(G, pts, sides, layer, ao = 1, sway = 0, uRep = 2, ridge = 0) {
  const base = G.p.length / 3; let len = 0;
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], P = pts[k];
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]; const d = Math.hypot(dx, dy, dz) || 1; dx /= d; dy /= d; dz /= d;
    let ux = Math.abs(dy) > .9 ? 1 : -dz, uy = 0, uz = Math.abs(dy) > .9 ? 0 : dx;
    const dot = ux * dx + uy * dy + uz * dz; ux -= dx * dot; uy -= dy * dot; uz -= dz * dot; const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    if (k) len += Math.hypot(P[0] - a[0], P[1] - a[1], P[2] - a[2]);
    for (let j = 0; j <= sides; j++) { const q = j / sides * TAU, c = Math.cos(q), s = Math.sin(q), nx = ux * c + vx * s, ny = uy * c + vy * s, nz = uz * c + vz * s; const w = P[3] * (1 + ridge * (hash2(j % sides, 7) - .5 + .5 * (hash2(j % sides, k + 11) - .5))); G.v(P[0] + nx * w, P[1] + ny * w, P[2] + nz * w, nx, ny, nz, j / sides * uRep, len / 1.6, layer, sway * k / (pts.length - 1), ao, 0); }
  }
  G.grid(base, pts.length - 1, sides);
}
// A bough: a bent card along its own axis, its two halves folded down (a V that reads from below and from the side),
// normals turned out from the crown. o: root, az: heading, el: rise, droop/curl: bend, w: width.
function bough(G, o, az, el, L, w, droop, curl, segs, layer, ao, fold = .34, curtain = 0) {
  const hx = Math.cos(az), hz = Math.sin(az), sx = -hz, sz = hx, ce = Math.cos(el), se = Math.sin(el), at = s => [o[0] + hx * L * ce * s, o[1] + L * (se * s - droop * s * s + curl * s * s * s), o[2] + hz * L * ce * s];
  const base = G.p.length / 3;
  for (let k = 0; k <= segs; k++) {
    const s = k / segs, P = at(s), light = ao * (.34 + .66 * s), sway = s * s * Math.min(L, 2.5) * .4;
    for (let c = -1; c <= 1; c++) G.v(P[0] + sx * w * .5 * c, P[1] - Math.abs(c) * w * fold * (.5 + .5 * s), P[2] + sz * w * .5 * c, hx * .75 + sx * c * .45, .75, hz * .75 + sz * c * .45, .5 + c * .5, s, layer, sway, light * (c ? 1 : .85), 1);
  }
  G.grid(base, segs, 2);
  if (!curtain) return;
  const b2 = G.p.length / 3;                            // twigs hanging under the bough give it depth seen from the side
  for (let k = 0; k <= segs; k++) {
    const s = k / segs, P = at(s), light = ao * (.3 + .55 * s), sway = s * s * Math.min(L, 2.5) * .4, d = w * curtain * (1 - .45 * s);
    G.v(P[0], P[1], P[2], hx * .7, .45, hz * .7, .5, s, layer, sway, light * .8, 1); G.v(P[0] + sx * d * .12, P[1] - d, P[2] + sz * d * .12, hx * .9, .1, hz * .9, .9, s + .07, layer, sway * 1.2, light, 1);
  }
  G.grid(b2, segs, 1);
}
// lumps of snow (kind 2): a flat mound, and a drift collar round the foot of a trunk
function mound(G, x, y, z, rx, ry, rz, n = 6) {
  const base = G.p.length / 3, rings = [[1, -.35], [.82, .45], [.45, .85]];
  for (const [rad, h] of rings) for (let j = 0; j <= n; j++) { const a = j / n * TAU, c = Math.cos(a), sn = Math.sin(a), k = 1 + .25 * (hash2(j % n, 3) - .5); G.v(x + c * rx * rad * k, y + h * ry, z + sn * rz * rad * k, c * rad * .8, .5 + h * .5, sn * rad * .8, c, sn, B_ROCK, 0, .9, 2); }
  G.grid(base, 2, n);
  const top = G.v(x, y + ry, z, 0, 1, 0, 0, 0, B_ROCK, 0, 1, 2); for (let j = 0; j < n; j++) G.i.push(base + 2 * (n + 1) + j + 1, base + 2 * (n + 1) + j, top);
}
function collar(G, r, n) {
  const base = G.p.length / 3, prof = [[r * 3 + .55, -.3, .5], [r * 2.4 + .34, .07, .9], [r * 1.6 + .14, .17, 1], [r * 1.05, .34, .85]];
  for (const [rad, y, up] of prof) for (let j = 0; j <= n; j++) { const a = -j / n * TAU, c = Math.cos(a), sn = Math.sin(a), k = 1 + .4 * (hash2(j % n, 5) - .5); G.v(c * rad * k, y * (1 + .6 * (hash2(j % n, 9) - .5)), sn * rad * k, c * (1.1 - up), up, sn * (1.1 - up), c, sn, B_ROCK, 0, y > .25 ? .6 : .95, 2); }
  G.grid(base, 3, n);
}
// a free card: centre, two half-axes; used for tufts, twigs curtains and plants
function quad(G, c, ax, ay, n, layer, sway, ao, segs = 1, bend = 0) {
  const base = G.p.length / 3;
  for (let k = 0; k <= segs; k++) { const s = k / segs, t = s * 2 - 1, out = bend * (1 - t * t);
    for (const e of [-1, 1]) G.v(c[0] + ax[0] * e + ay[0] * t + n[0] * out, c[1] + ax[1] * e + ay[1] * t + n[1] * out, c[2] + ax[2] * e + ay[2] * t + n[2] * out, n[0], n[1], n[2], (e + 1) / 2, s, layer, sway, ao, 1); }
  G.grid(base, segs, 1);
}
const trunkPts = (H, r, lean, rings, R, crook = 0) => { const pts = [[0, -.35, 0, r * 1.9]]; for (let i = 0; i <= rings; i++) { const f = Math.pow(i / rings, 1.15), k = crook * Math.sin(f * 7 + 1) * f; pts.push([lean * H * f * f + k, H * f, k * .6, r * (1 - .88 * f) + r * .75 * Math.exp(-f * H / .5) + .008]); } return pts; };
const axisAt = (pts, y) => { let i = 1; while (i < pts.length - 2 && pts[i + 1][1] < y) i++; const a = pts[i], b = pts[i + 1], t = clamp((y - a[1]) / (b[1] - a[1] || 1), 0, 1); return [lerp(a[0], b[0], t), y, lerp(a[2], b[2], t), lerp(a[3], b[3], t)]; };
const stub = (G, at, az, L, rise, r, layer, R) => tube(G, [[at[0], at[1], at[2], r], [at[0] + Math.cos(az) * L * .6, at[1] + L * rise * .4, at[2] + Math.sin(az) * L * .6, r * .6], [at[0] + Math.cos(az + .2 * R()) * L, at[1] + L * rise, at[2] + Math.sin(az) * L, r * .12]], 3, layer, .7, .2, 1);

// v: {sp, H, R (crown radius), f0 (crown start), ...}; lod 0 near, 1 mid
function buildTree(v, lod) {
  const G = new Geo(), R = rng(v.seed), H = v.H, lean = v.lean || 0, ridge = lod ? 0 : .17;
  const pts = trunkPts(v.broken ? H * .86 : H, v.r, lean, lod ? 4 : 12, R, v.crook || 0), top = v.broken ? H * .86 : H, sides = lod ? 5 : 15;
  collar(G, v.r * 1.3, lod ? 6 : 14);
  if (v.sp === 'pine') {
    const cut = pts.findIndex(p => p[1] > H * .38);
    tube(G, pts.slice(0, cut + 1), sides, B_PINE, 1, 0, 3, ridge); tube(G, pts.slice(cut), sides, B_PINETOP, .95, 0, 2, ridge * .3);
  } else tube(G, pts, sides, v.sp === 'spruce' ? B_SPRUCE : v.sp === 'birch' ? B_BIRCH : v.sp === 'larch' ? B_PINE : B_DEAD, v.sp === 'birch' || v.sp === 'snag' ? 1 : .62, 0, v.sp === 'birch' ? 2 : 3, v.sp === 'birch' ? ridge * .25 : ridge);
  if (v.broken) stub(G, axisAt(pts, top - .1), R() * TAU, .7, 1.6, v.r * .2, B_DEAD, R);
  if (v.dead) for (let k = 0; k < (lod ? 4 : 16); k++) { const y = H * (.08 + (v.f0 - .02) * R()) + .5; const P = axisAt(pts, y), az = R() * TAU; stub(G, P, az, .4 + 1.3 * R(), R() * .5 - .3, .025 + .02 * R(), B_DEAD, R); if (!lod) mound(G, P[0] + Math.cos(az) * (P[3] + .07), P[1] + .04, P[2] + Math.sin(az) * (P[3] + .07), .1, .07, .1); }

  if (v.sp === 'spruce') {
    const nW = Math.round(v.whorls * (lod ? .52 : 1)), per = lod ? 5 : 7;
    for (let w = 0; w < nW; w++) {
      const f = v.f0 + (.965 - v.f0) * (w + .3 * R()) / nW, y = H * f; if (y > top) break;
      const k = 1 - (f - v.f0) / (1 - v.f0), Rw = v.R * Math.pow(k, .72) + .22, a0 = w * 2.4 + R(), P = axisAt(pts, y);
      for (let c = 0; c < per; c++) {
        if (v.sparse && R() < v.sparse) continue;
        const az = a0 + c / per * TAU + (R() - .5) * .55, L = Rw * (.78 + .4 * R()), el = lerp(-.12, .85, Math.pow(f, 2.2)) + (R() - .5) * .2;
        bough(G, [P[0], P[1] + (R() - .5) * H / nW, P[2]], az, el, L, L * (lod ? .9 : .72), .46 * k + .1, .26 * k, lod ? 2 : 4, L_SPRUCE, .55 + .45 * f, lod ? .3 : .34, lod ? 0 : f < .82 ? .42 : .25);
      }
    }
    const P = axisAt(pts, top - H * .075);                  // the spire
    if (!v.broken) for (let k = 0; k < (lod ? 2 : 4); k++) { const a = k / (lod ? 2 : 4) * Math.PI; quad(G, [P[0], P[1] + H * .045, P[2]], [Math.cos(a) * H * .022 + .12, 0, Math.sin(a) * H * .022], [0, H * .058, 0], [-Math.sin(a), .2, Math.cos(a)], L_SPRUCE, .4, .7); }
  } else if (v.sp === 'larch') {
    const nW = Math.round(v.whorls * (lod ? .5 : 1)), per = lod ? 4 : 6;
    for (let w = 0; w < nW; w++) {
      const f = v.f0 + (.95 - v.f0) * (w + R() * .5) / nW, y = H * f; if (y > top) break;
      const Rw = v.R * Math.pow(1 - (f - v.f0) / (1 - v.f0), .6) + .3, P = axisAt(pts, y), a0 = w * 2.4 + R();
      for (let c = 0; c < per; c++) {
        if (v.sparse && R() < v.sparse) continue;
        const az = a0 + c / per * TAU + (R() - .5) * .8, L = Rw * (.7 + .55 * R()), el = lerp(-.05, .6, f) + (R() - .5) * .3, yy = P[1] + (R() - .5) * H / nW;
        bough(G, [P[0], yy, P[2]], az, el, L, L * (lod ? .8 : .6), .34, .3, lod ? 1 : 3, L_LARCH, .7 + .3 * f, .2, lod ? 0 : .3);
        if (!lod) tube(G, [[P[0], yy, P[2], .035], [P[0] + Math.cos(az) * L * .4, yy + L * (Math.sin(el) * .4 - .06), P[2] + Math.sin(az) * L * .4, .014]], 3, B_DEAD, .8, .1, 1);
      }
    }
    const P = axisAt(pts, top - .9); for (const a of [0, 1.57]) quad(G, [P[0], P[1] + .2, P[2]], [Math.cos(a) * .45, 0, Math.sin(a) * .45], [0, 1.1, 0], [-Math.sin(a), .5, Math.cos(a)], L_LARCH, .4, 1);
  } else if (v.sp === 'pine') {
    // few crooked limbs sweeping up, each ending in a mass of tufts: an open, flat-topped crown
    const nB = v.limbs, tuft = (c, size, ao) => {
      const n = lod ? 2 : 4;
      for (let k = 0; k < n; k++) { const a = R() * TAU, tilt = k === 0 ? 1.45 : (R() - .5) * 1.1, ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(tilt), st = Math.sin(tilt), s = size * (.8 + .4 * R()) * (lod ? 1.25 : 1);
        quad(G, [c[0] + (R() - .5) * size * .5, c[1] + (R() - .5) * size * .35, c[2] + (R() - .5) * size * .5], [-sa * s * .62, 0, ca * s * .62], [ca * st * s * .6, ct * s * .6, sa * st * s * .6], [ca * ct * .8, .5 + st * .5, sa * ct * .8], L_PINE, .25, ao * (.75 + .25 * R()), lod ? 1 : 2, size * .16); }
    };
    for (let b = 0; b < nB; b++) {
      const f = v.f0 + (.93 - v.f0) * (b + R() * .6) / nB, y = H * f; if (y > top) break;
      const az = b * 2.4 + R() * .9, P = axisAt(pts, y), L = v.R * (.55 + .6 * R()) * (1 - .5 * Math.pow((f - v.f0) / (1 - v.f0), 2)), rise = .12 + .6 * f * R(), hx = Math.cos(az), hz = Math.sin(az), at = s => [P[0] + hx * L * s, y + L * rise * s * s - .06 * L * s, P[2] + hz * L * s];
      tube(G, [[P[0], y, P[2], P[3] * .45], [...at(.5), P[3] * .26], [...at(1), .025]], lod ? 3 : 5, B_PINETOP, .75, .08, 1);
      if (!lod) mound(G, P[0] + hx * (P[3] + .1), y + .06, P[2] + hz * (P[3] + .1), .15, .09, .15);
      const nT = lod ? 3 : 8;
      for (let t = 0; t < nT; t++) { const s = .38 + .68 * (t + R() * .5) / nT, c = at(s); c[0] += (R() - .5) * L * .45; c[2] += (R() - .5) * L * .45; c[1] += .2 + (R() - .3) * .7; tuft(c, (lod ? 1.5 : 1.05) * v.tuft, .5 + .5 * Math.min(1, s)); }
    }
    const P = axisAt(pts, top - .5); for (let k = 0; k < (lod ? 3 : 8); k++) tuft([P[0] + (R() - .5) * 1.4, P[1] + R() * .9, P[2] + (R() - .5) * 1.4], (lod ? 1.5 : 1.1) * v.tuft, 1);
  } else if (v.sp === 'birch') {
    const stems = [pts]; if (v.fork) { const at = axisAt(pts, H * .16); const s2 = [[at[0], at[1], at[2], v.r * .8]]; for (let i = 1; i <= 5; i++) { const f = i / 5; s2.push([at[0] - H * .14 * Math.sin(f * 1.7), at[1] + H * .7 * f, at[2] + H * .05 * f, v.r * .8 * (1 - .9 * f) + .01]); } tube(G, s2, sides, B_BIRCH, 1, 0, 2); stems.push(s2); }
    for (const st of stems) {
      const y0 = st === pts ? H * v.f0 : st[0][1] + H * .25, y1 = st[st.length - 1][1], nB = Math.round((lod ? 9 : 18) / stems.length) + 2;
      for (let b = 0; b < nB; b++) {
        const f = (b + R() * .7) / nB, y = lerp(y0, y1 * .97, f), P = axisAt(st, y), az = b * 2.4 + R(), L = v.R * (1.15 - .65 * f) * (.7 + .5 * R()), hx = Math.cos(az), hz = Math.sin(az), at = s => [P[0] + hx * L * s * .8, y + L * (1.05 * s - .55 * s * s), P[2] + hz * L * s * .8];
        tube(G, [[P[0], y, P[2], P[3] * .5 + .012], [...at(.45), P[3] * .28 + .008], [...at(1), .008]], lod ? 3 : 4, f < .4 ? B_BIRCH : B_DEAD, .85, .12, 1);
        if (!lod && b % 2 === 0) mound(G, P[0] + hx * (P[3] + .05), y + .07, P[2] + hz * (P[3] + .05), .085, .065, .085, 5);
        const nT = lod ? 3 : 8;
        for (let t = 0; t < nT; t++) {                        // weeping twig curtains
          const s = .25 + .8 * (t + R()) / nT, c = at(Math.min(1, s)), a = R() * TAU, len = (lod ? 1.5 : 1.05) * (.7 + .6 * R()), wid = len * (lod ? .34 : .27);
          quad(G, [c[0] + (R() - .5) * .6, c[1] - len * .42, c[2] + (R() - .5) * .6], [Math.cos(a) * wid, 0, Math.sin(a) * wid], [0, len * .5, 0], [-Math.sin(a) + hx * .7, .45, Math.cos(a) + hz * .7], L_BIRCH, .55 + .5 * R(), .75 + .25 * f, lod ? 1 : 2, .12);
        }
      }
    }
  } else {
    for (let k = 0; k < (lod ? 4 : 11); k++) { const y = H * (.3 + .66 * R()); stub(G, axisAt(pts, y), R() * TAU, .5 + 1.6 * R(), .2 + .6 * R(), .05 + .04 * R(), B_DEAD, R); }
    for (let k = 0; k < 3; k++) stub(G, axisAt(pts, top - .15), R() * TAU, .35, 2 + R(), v.r * .22, B_DEAD, R);
  }
  return G;
}
// variants; index order is what chunkPlant picks from
const VARIANTS = [
  { sp: 'spruce', H: 7, R: 1.75, r: .11, f0: .03, whorls: 17 }, { sp: 'spruce', H: 20, R: 3.1, r: .27, f0: .07, whorls: 30, dead: true }, { sp: 'spruce', H: 25, R: 2.7, r: .38, f0: .2, whorls: 28, dead: true, broken: true, sparse: .22, lean: .025 },
  { sp: 'pine', H: 9, R: 2.3, r: .14, f0: .3, limbs: 12, tuft: .8 }, { sp: 'pine', H: 21, R: 3.9, r: .31, f0: .56, limbs: 13, tuft: 1.15, dead: true, crook: .06 }, { sp: 'pine', H: 22, R: 4.5, r: .42, f0: .6, limbs: 10, tuft: 1.2, dead: true, crook: .35, lean: .05 },
  { sp: 'larch', H: 8, R: 1.8, r: .1, f0: .1, whorls: 13 }, { sp: 'larch', H: 19, R: 3.0, r: .25, f0: .18, whorls: 22, dead: true }, { sp: 'larch', H: 21, R: 2.8, r: .34, f0: .3, whorls: 18, sparse: .45, broken: true, dead: true, lean: .06 },
  { sp: 'birch', H: 7, R: 1.6, r: .07, f0: .3 }, { sp: 'birch', H: 15, R: 3.3, r: .19, f0: .36, crook: .05 }, { sp: 'birch', H: 14, R: 3.1, r: .2, f0: .34, fork: true, lean: .12, crook: .1 },
  { sp: 'snag', H: 11, R: 1.2, r: .24, f0: .5, broken: true, lean: .04 },
].map((v, i) => ({ ...v, seed: 101 + i * 37 }));
const SNAG = 12;

/* ---------- the ground layer ---------- */
function blob(G, R, sx, sy, sz, detail, layer, lift) {      // boulder or rock: a jittered icosphere
  const ico = new THREE.IcosahedronGeometry(1, detail), P = ico.attributes.position, key = R() * 100;
  for (let i = 0; i < P.count; i += 3) { const base = G.p.length / 3; for (let k = 0; k < 3; k++) { const x = P.getX(i + k), y = P.getY(i + k), z = P.getZ(i + k), s = 1 + .32 * noise(x * 1.7 + key, z * 1.7 + y * 1.3) + .16 * noise(x * 4 + y * 3, z * 4 + key);
      G.v(x * sx * s, y * sy * s + lift, z * sz * s, x / sx, y / sy, z / sz, (x + z * .7) * 1.2, (y + z * .5) * 1.2, layer, 0, .55 + .45 * clamp(y + .7, 0, 1), 0); } G.i.push(base, base + 1, base + 2); }
}
const cross = (G, R, n, w, h, layer, sway, ao, tilt = 0, spread = .06) => { for (let k = 0; k < n; k++) { const a = k / n * Math.PI + R() * .5, ca = Math.cos(a), sa = Math.sin(a), x = (R() - .5) * spread * 2, z = (R() - .5) * spread * 2; quad(G, [x - sa * tilt * h * .4, h * .48 - .04, z + ca * tilt * h * .4], [ca * w * .5, 0, sa * w * .5], [-sa * tilt * h * .5, h * .5, ca * tilt * h * .5], [-sa * .4, .9, ca * .4], layer, sway, ao); } };
const LOG = (G, R, len, r) => {
  const pts = []; for (let i = 0; i <= 8; i++) { const f = i / 8; pts.push([(f - .5) * len, r * .72 + Math.sin(f * 5 + 1) * .04, Math.sin(f * 3) * .12, r * (1.05 - .25 * f)]); }
  tube(G, pts, 9, B_DEAD, .9, 0, 3);
  for (const e of [0, 8]) { const p = pts[e], s = e ? 1 : -1, c = G.v(p[0], p[1], p[2], s, 0, 0, .5, .5, B_PINETOP, 0, .8, 0); for (let k = 0; k <= 9; k++) { const a = k / 9 * TAU; G.v(p[0], p[1] + Math.cos(a) * p[3], p[2] + Math.sin(a) * p[3], s, 0, 0, .5 + Math.cos(a) * .2, .5 + Math.sin(a) * .2, B_PINETOP, 0, .55, 0); } for (let k = 0; k < 9; k++) G.i.push(c, c + 1 + k, c + 2 + k); }
  for (let k = 0; k < 5; k++) { const p = pts[1 + k]; stub(G, p, R() * TAU, .2 + .5 * R(), .4 + R(), r * .22, B_DEAD, R); }
};
const GROUNDV = [
  (G, R) => { tube(G, [[0, -.1, 0, .03], [0, 1.2, 0, .008]], 4, B_SPRUCE, .7); for (let w = 0; w < 7; w++) { const f = w / 7, y = .08 + f * 1.05; for (let c = 0; c < 5; c++) { const L = .62 * (1 - f * .8) * (.8 + .4 * R()); bough(G, [0, y, 0], w * 2.4 + c / 5 * TAU, lerp(.05, .7, f), L, L * .8, .3, .15, 2, L_SPRUCE, .7 + .3 * f, .3); } } cross(G, R, 2, .2, .42, L_SPRUCE, .3, 1); G.p.forEach((_, i) => { if (i % 3 === 1 && i > G.p.length - 25) G.p[i] += 1.05; }); },   // 0 spruce sapling
  (G, R) => cross(G, R, 4, .72, .42, L_SHRUB, .15, .9, .35, .18),                  // 1 lingonberry and heather
  (G, R) => cross(G, R, 4, .62, .55, L_GRASS, .5, 1, .3, .08),                     // 2 dry grass
  (G, R) => cross(G, R, 3, .7, .85, L_STALK, .45, .95, .2, .06),                   // 3 ferns and dead stalks
  (G, R) => LOG(G, R, 4.6, .24),                                                   // 4 fallen log
  (G, R) => { tube(G, [[0, -.15, 0, .46], [0, .12, 0, .32], [.02, .5, 0, .27], [.02, .56, 0, .25]], 10, B_SPRUCE, .9, 0, 3); const c = G.v(.02, .6, 0, 0, 1, 0, .5, .5, B_PINETOP, 0, 1, 0); for (let k = 0; k <= 10; k++) { const a = -k / 10 * TAU; G.v(.02 + Math.cos(a) * .25, .56 + .03 * R(), Math.sin(a) * .25, 0, 1, 0, .5 + Math.cos(a) * .25, .5 + Math.sin(a) * .25, B_PINETOP, 0, .9, 0); } for (let k = 0; k < 10; k++) G.i.push(c, c + 1 + k, c + 2 + k); for (let k = 0; k < 4; k++) stub(G, [0, .14, 0], k * 1.6 + R(), .6 + .4 * R(), -.18, .09, B_SPRUCE, R); },   // 5 stump
  (G, R) => blob(G, R, .85, .55, .7, 2, B_ROCK, .2),                               // 6 boulder
  (G, R) => blob(G, R, .2, .13, .17, 1, B_ROCK, .05),                              // 7 rock on the track edge
  (G, R) => { for (let k = 0; k < 5; k++) { const a = R() * TAU, x = (R() - .5) * .8, z = (R() - .5) * .8, L = .4 + .7 * R(); tube(G, [[x, .02, z, .018], [x + Math.cos(a) * L * .5, .07, z + Math.sin(a) * L * .5, .012], [x + Math.cos(a + .3) * L, .01, z + Math.sin(a + .3) * L, .004]], 3, B_DEAD, .9); stub(G, [x + Math.cos(a) * L * .5, .07, z + Math.sin(a) * L * .5], a + 1, L * .3, .25, .008, B_DEAD, R); } },   // 8 twigs
];
const BIG = [0, 4, 5, 6];   // ground things that stay to the full ground range

/* ================= materials ================= */
const V_COMMON = `attribute vec4 aT; attribute vec4 iA; uniform float fTime, fGust; uniform vec2 fWind; uniform vec4 fBand;
varying vec2 vU; varying vec4 vT; varying vec3 vI; varying float vFade, vHt;`;
// wind: the whole tree leans with height, boughs bounce, needle tips flutter
const V_BEGIN = `vec3 transformed=position; vU=uv; vT=aT; vI=iA.xyz; vHt=position.y; vFade=0.;
#ifdef USE_INSTANCING
  { vec3 root=instanceMatrix[3].xyz; float sc2=dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz);
    float d=distance(root.xz,cameraPosition.xz); vFade=1.; vHt=position.y*sqrt(sc2);
    vec2 w=fWind*(.6+.8*fGust); float t=fTime, ph=iA.y, hh=max(position.y,0.)*.05;
    vec3 sw=vec3(w.x,0.,w.y)*hh*hh*(.07+.035*sin(t*1.3+ph)+.02*sin(t*2.9+ph*2.));
    sw.y+=aT.y*(.05+.11*fGust)*sin(t*2.3+ph+position.x*.9+position.z*1.1);
    sw.xz+=aT.y*w*.018*sin(t*3.1+position.y*1.7+ph);
    if(aT.w>.5) sw+=aT.y*(.012+.02*fGust)*sin(vec3(13.,11.,12.)*t+position.zxy*9.);
    transformed+=sw*mat3(instanceMatrix)/sc2;
    vFade=smoothstep(fBand.x,fBand.y,d)-2.*smoothstep(fBand.z,fBand.w,d); }
#endif`;
const F_COMMON = `${PICK}
uniform float fSnow, fWet;
varying vec2 vU; varying vec4 vT; varying vec3 vI; varying float vFade, vHt; vec4 fN; float fSn;
float fIgn(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
// dithered hand-over between levels: fading in takes one half of the pattern, fading out the complement
void fDither(float v){ float h=fIgn(gl_FragCoord.xy); if(v>=0.){ if(h>=v) discard; } else { if(h<-1.-v+1e-4||v<=-.999) discard; } }`;
const F_MAP = `fDither(vFade);
vec4 tx=tCol(vU,vT.x); fN=tNrm(vU,vT.x);
if(${leafy}){ vec2 q=vU*float(vT.x<3.5?textureSize(fHi,0).x:textureSize(fCol,0).x); float lod=max(0.,.5*log2(max(dot(dFdx(q),dFdx(q)),dot(dFdy(q),dFdy(q))))+uMipB); tx.a*=1.+lod*(vT.x>1.5&&vT.x<3.5?.17:.28); }
diffuseColor=vec4(tx.rgb,${leafy}?tx.a:1.);
// larches differ: some keep their gold, some are nearly bare
if(vT.x>1.5&&vT.x<2.5&&tx.r>tx.b*1.55){ if(vI.x<.93&&fIgn(floor(vU*14.)+vI.y)>(vI.x-.82)*9.) discard; diffuseColor.rgb=mix(vec3(dot(tx.rgb,vec3(.33)))*vec3(1.1,.95,.8),tx.rgb,clamp((vI.x-.86)*6.,.25,1.)); }
diffuseColor.rgb*=vI.x*vec3(1.,1.+(vI.x-1.)*.4,1.);`;
// snow lies on the upper side of boughs and on upward faces; moss and lichen climb the foot of the trunks
const F_SNOW = `{ vec3 wn=normalize(normal*mat3(viewMatrix));
  if(vT.w>1.5) fSn=1.;
  else if(vT.w>.5){ float top=gl_FrontFacing?1.:.1; fSn=smoothstep(.06,.8,fN.a*(.75+.5*fSnow))*top*clamp(.68+.5*fSnow,0.,1.)*vI.z; }
  else { float moss=smoothstep(.52,.72,fN.a)*(1.-smoothstep(.3,2.4,vHt))*step(6.5,vT.x); moss*=vT.x>11.5?smoothstep(-.1,.6,wn.y):1.;
    diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.035,.075,.012),vec3(.16,.2,.11),smoothstep(.7,.85,fN.a)),moss*.9);
    fSn=smoothstep(.62,.86,wn.y+(fN.a-.5)*.5)*clamp(.55+.6*fSnow,0.,1.)*vI.z; }
  diffuseColor.rgb*=1.-.34*fWet*(1.-fSn);
  diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.50,.58,.73),vec3(.76,.80,.86),clamp(wn.y*.8+fN.b*.3,0.,1.)),fSn); }`;
const F_LIGHT = `{ float ao=vT.w>1.5?vT.z:mix(vT.z,.6+.4*vT.z,fSn*.6); reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=ao*ao; reflectedLight.directDiffuse*=.3+.7*ao; reflectedLight.directSpecular*=ao*ao;
#if NUM_DIR_LIGHTS > 0
  if(${leafy}){ vec3 sl=directionalLights[0].direction, sv=-normalize(vViewPosition); float back=pow(max(dot(sv,sl),0.),3.), wrap=max(0.,dot(sl,-geometryNormal));
    float tl=(vT.x<.5?.7:vT.x<1.5?.45:vT.x<2.5?.6:.25)*(1.-fSn);
    reflectedLight.directDiffuse+=tl*diffuseColor.rgb*directionalLights[0].color*vec3(1.1,1.15,.78)*(back*.5+wrap*.14+.02)*(1.-.75*fN.b)*(.25+.75*vT.z); }
#endif
}`;
// normal from the baked map, in the frame of the uv gradients; boughs keep their outward crown normal from either side
const F_NORMAL = `#include <normal_fragment_begin>
if(${leafy}) normal=normalize(vNormal);
{ vec3 dp1=dFdx(-vViewPosition), dp2=dFdy(-vViewPosition); vec2 du1=dFdx(vU), du2=dFdy(vU);
  vec3 p2=cross(dp2,normal), p1=cross(normal,dp1), T=p2*du1.x+p1*du2.x, B=p2*du1.y+p1*du2.y; float m=max(dot(T,T),dot(B,B));
  if(m>0.){ vec2 n=fN.xy*2.-1.; if(vT.w>1.5) n*=.25; float k=(${leafy}?.6+.9*fN.a:vT.x>11.5?1.:2.2)/sqrt(m); normal=normalize(normal+(T*n.x+B*n.y)*k); } }`;

function material(share, band, key = 'taiga', depth = false) {
  const extra = { ...share, fBand: { value: new THREE.Vector4(...band) } };
  if (depth) return patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), key + 'D', [
    ['vertexShader', 'common', V_COMMON, 'after'], ['vertexShader', 'begin_vertex', V_BEGIN, 'replace'],
    ['fragmentShader', 'common', PICK + ' varying vec2 vU; varying vec4 vT;', 'after'],
    ['fragmentShader', 'alphamap_fragment', `if(${leafy}&&tCol(vU,vT.x).a<.3) discard;`, 'after'],
  ], extra);
  const m = patch(new THREE.MeshStandardMaterial({ roughness: .86, side: THREE.DoubleSide, alphaTest: .5, envMapIntensity: .8 }), key, [
    ['vertexShader', 'common', V_COMMON, 'after'], ['vertexShader', 'begin_vertex', V_BEGIN, 'replace'],
    ['fragmentShader', 'common', F_COMMON, 'after'],
    ['fragmentShader', 'map_fragment', F_MAP, 'replace'],
    ['fragmentShader', 'normal_fragment_begin', F_NORMAL, 'replace'],
    ['fragmentShader', 'emissivemap_fragment', F_SNOW, 'after'],
    ['fragmentShader', 'aomap_fragment', F_LIGHT, 'after'],
  ], extra);
  m.alphaToCoverage = true; return m;
}

/* ---------- far impostors: eight views of every variant, colour+alpha and normal ---------- */
const COLS = 16;
function bakeImpostors(geos, tex, cw, shared) {   // shared: the game's renderer, to avoid a second WebGL context
  const ch = cw * 2, rows = Math.ceil(geos.length * 8 / COLS), w = COLS * cw, h = rows * ch;
  const rend = shared || new THREE.WebGLRenderer({ antialias: false, alpha: true }), was = { rt: rend.getRenderTarget(), auto: rend.autoClear, color: rend.getClearColor(new THREE.Color()), alpha: rend.getClearAlpha() }; rend.autoClear = false;
  const make = normal => new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { ...tex },
    vertexShader: 'attribute vec4 aT; varying vec2 vU; varying vec4 vT; varying vec3 vN; void main(){ vU=uv; vT=aT; vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `precision highp sampler2DArray; ${PICK} varying vec2 vU; varying vec4 vT; varying vec3 vN;
      void main(){ vec4 c=tCol(vU,vT.x); if(${leafy}&&c.a*1.25<.4) discard; vec4 n=tNrm(vU,vT.x); vec3 N=normalize(vN)*((vT.w<.5||vT.w>1.5)&&!gl_FrontFacing?-1.:1.);
      ${normal ? 'float s=vT.w>.5?smoothstep(.45,.9,n.a):0.; gl_FragColor=vec4(normalize(mix(N,vec3(0.,1.,0.),s*.6))*.5+.5,1.);'
        : 'float s=vT.w>1.5?1.:vT.w>.5?smoothstep(.2,.8,n.a)*.95:smoothstep(.7,.9,N.y); vec3 a=c.rgb*(.35+.65*vT.z); a=mix(a,vec3(.72,.76,.84)*(.6+.4*vT.z),s); gl_FragColor=vec4(pow(a,vec3(1./2.2)),1.);'} }` });
  const mats = [make(false), make(true)], rts = [0, 1].map(() => new THREE.WebGLRenderTarget(w, h));
  rts.forEach((rt, i) => { rend.setRenderTarget(rt); rend.setClearColor(i ? new THREE.Color(.5, .7, .8) : new THREE.Color(.13, .17, .15), 0); rend.clear(); });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 200), size = [];
  geos.forEach((geo, v) => {
    geo.computeBoundingBox(); const b = geo.boundingBox, hw = Math.max(Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z) * .95, (b.max.y + .4) * 1.02 / 4), y0 = -.4; size.push([hw, hw * 4, y0]);
    const scene = new THREE.Scene(), mesh = new THREE.Mesh(geo, mats[0]); mesh.frustumCulled = false; scene.add(mesh);
    for (let a = 0; a < 8; a++) {
      const q = a * Math.PI / 4, k = v * 8 + a, x = (k % COLS) * cw, y = (k / COLS | 0) * ch;
      cam.left = -hw; cam.right = hw; cam.top = hw * 2; cam.bottom = -hw * 2; cam.updateProjectionMatrix(); cam.position.set(Math.sin(q) * 80, y0 + hw * 2, Math.cos(q) * 80); cam.lookAt(0, y0 + hw * 2, 0);
      rts.forEach((rt, i) => { rt.viewport.set(x, y, cw, ch); rt.scissor.set(x, y, cw, ch); rt.scissorTest = true; rend.setRenderTarget(rt); mesh.material = mats[i]; rend.render(scene, cam); });
    }
  });
  const out = rts.map((rt, i) => { const d = new Uint8Array(w * h * 4); rend.readRenderTargetPixels(rt, 0, 0, w, h, d); rt.dispose(); const t = new THREE.DataTexture(d, w, h); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (!i) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; });
  rend.setRenderTarget(was.rt); rend.autoClear = was.auto; rend.setClearColor(was.color, was.alpha); mats.forEach(m => m.dispose());
  if (!shared) { rend.dispose(); rend.forceContextLoss(); }
  return { col: out[0], nrm: out[1], size, rows };
}
function farMaterial(share, imp) {
  const n = VARIANTS.length;
  return patch(new THREE.MeshStandardMaterial({ roughness: .9, alphaTest: .5, side: THREE.DoubleSide, envMapIntensity: .8 }), 'taigaFar', [
    ['vertexShader', 'common', `attribute vec4 iP, iQ; uniform vec3 fSize[${n}]; varying vec2 vOff; varying vec4 vQ; varying float vBl, vFade; varying vec2 vCell; varying vec2 vRot;`, 'after'],
    ['vertexShader', 'begin_vertex', `vec3 sz=fSize[int(iQ.x+.5)]*iP.w, tc=cameraPosition-iP.xyz; vec3 rgt=normalize(vec3(tc.z,0.,-tc.x)+vec3(1e-4,0.,0.));
      float fi=mod((atan(tc.x,tc.z)-iQ.y)/.7853982+16.,8.), c0=floor(fi); vCell=vec2(c0,mod(c0+1.,8.))+iQ.x*8.; vBl=fi-c0; vOff=uv; vQ=iQ; vRot=vec2(cos(iQ.y),sin(iQ.y));
      vec3 transformed=iP.xyz+rgt*position.x*sz.x+vec3(0.,sz.z+position.y*sz.y,0.); float d=length(tc.xz); vFade=smoothstep(${MID - 6}.,${MID + 6}.,d)*(1.-smoothstep(${VIEW - 40}.,${VIEW}.,d));`, 'replace'],
    ['fragmentShader', 'common', `uniform sampler2D fCol, fNrm; uniform float fSnow, fWet; varying vec2 vOff; varying vec4 vQ; varying float vBl, vFade; varying vec2 vCell, vRot; vec3 fWn;
      float fIgn(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }`, 'after'],
    ['fragmentShader', 'map_fragment', `{ float h=fIgn(gl_FragCoord.xy); if(h>=vFade) discard;
      float cell=vBl>fIgn(gl_FragCoord.xy*1.7+3.1)?vCell.y:vCell.x; vec2 at=(vec2(mod(cell,${COLS}.),floor((cell+.5)/${COLS}.))+clamp(vOff,.01,.99))/vec2(${COLS}.,${imp.rows}.);
      vec4 c=texture2D(fCol,at); vec2 px=at*vec2(textureSize(fCol,0)); float lod=max(0.,.5*log2(max(dot(dFdx(px),dFdx(px)),dot(dFdy(px),dFdy(px))))); c.a*=1.+min(lod,3.)*.2;
      vec3 n=texture2D(fNrm,at).xyz*2.-1.; fWn=normalize(vec3(n.x*vRot.x+n.z*vRot.y,n.y,n.z*vRot.x-n.x*vRot.y));
      diffuseColor=vec4(c.rgb*vQ.z*(1.-.3*fWet),c.a); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.74,.78,.86),smoothstep(.3,.8,fWn.y)*fSnow*vQ.w*.5); }`, 'replace'],
    ['fragmentShader', 'normal_fragment_maps', 'normal=normalize((viewMatrix*vec4(fWn,0.)).xyz);', 'after'],
    ['fragmentShader', 'aomap_fragment', `#if NUM_DIR_LIGHTS > 0
      { float back=pow(max(dot(-normalize(vViewPosition),directionalLights[0].direction),0.),3.); reflectedLight.directDiffuse+=diffuseColor.rgb*directionalLights[0].color*vec3(1.3,1.25,.65)*(back*.24+.05); }
#endif`, 'after'],
  ], { ...share, fCol: { value: imp.col }, fNrm: { value: imp.nrm }, fSize: { value: imp.size.map(s => new THREE.Vector3(...s)) } });
}

/* ================= planting: chunks ================= */
const REC = 8, TREE_CAP = 220, GROUND_CAP = 900, TRUNK_CAP = 220;   // record: x, y, z, scale, yaw, kind, tint, lean
const chunkSeed = (cx, cz) => 1 + Math.floor(hash2(cx * 7919 + 13, cz * 104729 + 7) * 1e9);
const makeChunk = () => ({ cx: 0, cz: 0, trees: new Float32Array(TREE_CAP * REC), nt: 0, ground: new Float32Array(GROUND_CAP * REC), ng: 0, trunks: Array.from({ length: TRUNK_CAP }, () => ({ x: 0, z: 0, r: 0 })), nk: 0 });
const put = (a, n, x, y, z, s, yaw, kind, tint, lean) => { const o = n * REC; a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = s; a[o + 4] = yaw; a[o + 5] = kind; a[o + 6] = tint; a[o + 7] = lean; };
const sf = {};
function* plantTrees(ch, T, Q) {
  const R = rng(chunkSeed(ch.cx, ch.cz)), x0 = ch.cx * CH, z0 = ch.cz * CH, STEP = 3.2, n = CH / STEP, PT = Q ? .46 : .36;
  ch.nt = ch.nk = 0; const mx = T.trackX(0);
  for (let j = 0; j < n; j++, yield) for (let i = 0; i < n; i++) {
    const x = x0 + (i + .05 + .9 * R()) * STEP, z = z0 + (j + .1 + .8 * R()) * STEP, d = T.forestAt(x, z), u = R(), a = R(), b = R(), c = R(), e = R(), wild = d > .1 && T.wildAt ? T.wildAt(x, z) : 0;
    if (u >= d * PT * (1 + wild * (Math.abs(x - T.trackX(z)) < 14 ? .25 : W.FAST ? -.42 : -.05)) * (1 + .9 * clamp(1 - Math.abs(Math.abs(x - T.trackX(z)) - 11) / 9, 0, 1)) || ch.nt >= TREE_CAP || (x - mx) ** 2 + z * z < 81) continue;   // thickest along the road: a wall of trees
    // species from broad noise fields: birch patches, pine ridges, larch lowlands, the rest spruce
    const bn = .5 + .75 * noise(x * .0062 + 9, z * .0062 + 5), pn = .5 + .75 * noise(x * .0031 + 50, z * .0031 + 3), ln = .5 + .75 * noise(x * .0047 + 200, z * .0047);
    let sp = a < .025 + .07 * wild ? -1 : wild > .5 && b < .8 ? 0 : bn > .63 && b < .78 ? 3 : pn > .6 && b < .72 ? 1 : ln > .63 && b < .65 ? 2 : b > .93 ? 3 : b > .86 ? 1 : 0;
    const age = c < (sp === 0 ? .3 : .16) ? 0 : c > .86 - .3 * wild ? 2 : 1, kind = sp < 0 ? SNAG : sp * 3 + age, V = VARIANTS[kind], s = (.72 + .55 * e) * (age === 0 ? .55 + .7 * e : 1);
    const y = T.heightAt(x, z) - .08;
    put(ch.trees, ch.nt++, x, y, z, s, R() * TAU, kind, .82 + .34 * R(), (R() < .06 + .12 * wild ? .16 : .025) * R());
    const r = V.r * s * 1.1; if (r > .07 && ch.nk < TRUNK_CAP) { const t = ch.trunks[ch.nk++]; t.x = x; t.z = z; t.r = r; }
  }
}
function* plantGround(ch, T) {
  const R = rng(chunkSeed(ch.cx, ch.cz) ^ 0x5bd1e995), x0 = ch.cx * CH, z0 = ch.cz * CH, STEP = 2.3, n = Math.floor(CH / STEP);
  ch.ng = 0;
  const mx = T.trackX(0), clear = (x, z) => (x - mx) ** 2 + z * z < 81, add = (k, x, z, s, yaw, sink = 0) => { if (ch.ng < GROUND_CAP && !clear(x, z)) put(ch.ground, ch.ng++, x, T.heightAt(x, z) - sink, z, s, yaw, k, .8 + .4 * R(), 0); };
  for (let j = 0; j < n; j++, yield) for (let i = 0; i < n; i++) {
    const x = x0 + (i + R()) * (CH / n), z = z0 + (j + R()) * (CH / n), lat = Math.abs(x - T.trackX(z)) * Math.cos(T.trackDir(z)), d = T.forestAt(x, z), u = R(), s = .65 + .75 * R(), yaw = R() * TAU;
    const verge = lat > 3 && lat < 13;
    if (d < .03 && !verge) continue;
    if (lat > 3.6 && T.wildAt && T.wildAt(x, z) > .5) { const q = R(); if (q < .035) { add(6, x, z, .7 + 1.5 * R(), yaw, .2); continue; } if (q < .055) { add(5, x, z, s * 1.2, yaw, .03); continue; } if (q < .085) { const dx = Math.cos(yaw) * 2.1 * s, dz = -Math.sin(yaw) * 2.1 * s; if (Math.abs(x + dx - T.trackX(z + dz)) > 3.4 && Math.abs(x - dx - T.trackX(z - dz)) > 3.4) { const h0 = T.heightAt(x - dx, z - dz), h1 = T.heightAt(x + dx, z + dz); if (ch.ng < GROUND_CAP && !clear(x, z)) put(ch.ground, ch.ng++, x, (h0 + h1) / 2 - .06, z, s, yaw, 4, .8 + .4 * R(), Math.atan2(h1 - h0, 4.2 * s)); } continue; } }
    if (u < .06) add(0, x, z, s, yaw); else if (u < .2) add(1, x, z, s, yaw, .03); else if (u < .34) add(2, x, z, s, yaw, .03); else if (u < .4) add(3, x, z, s, yaw); else if (u < .47) add(8, x, z, s, yaw);
    else if (u < .4785) { const dx = Math.cos(yaw) * 2.1 * s, dz = -Math.sin(yaw) * 2.1 * s, h0 = T.heightAt(x - dx, z - dz), h1 = T.heightAt(x + dx, z + dz); if (ch.ng < GROUND_CAP && !clear(x, z)) put(ch.ground, ch.ng++, x, (h0 + h1) / 2 - .06, z, s, yaw, 4, .8 + .4 * R(), Math.atan2(h1 - h0, 4.2 * s)); } else if (u < .488) add(5, x, z, s, yaw, .03); else if (u < (verge ? .515 : .496)) add(6, x, z, s * (.5 + R()), yaw, .14); else if (verge && u < .62) add(u & 1 ? 2 : 1, x, z, s * .8, yaw, .03);
  }
  // stones kicked to the edges of the track, more where the ground is stony
  for (let z = z0; z < z0 + CH; z += .7, yield) for (const side of [-1, 1]) {
    const lat = side * (1.9 + 2.2 * R() * R()), x = T.trackX(z) + lat / Math.cos(T.trackDir(z)), u = R(), s = .5 + R() * R() * 1.5; if (x < x0 || x >= x0 + CH || T.tarAt && T.tarAt(z) > .3 && Math.abs(lat) < 3.2) continue;
    const rough = T.surfaceAt ? T.surfaceAt(x, z, sf).rough : .4;
    if (u < .08 + .25 * rough) add(7, x, z + R() * .5, s, R() * TAU, .04 * s); else if (u > .93 && Math.abs(lat) > 2.6) add(2, x, z, s * .6, R() * TAU, .04);
  }
}

/* ================= public ================= */
export async function makeForest(q = 1, url, renderer) {
  const Q = q ? 1 : 0, T = W.forestAt ? W : await import('./land.js');
  const t0 = performance.now(), tex = makeTextures(Q ? 512 : 256, Q ? 1024 : 512), t1 = performance.now();
  const or = (k, v) => U[k] || { value: v };
  const share = { fTime: or('uTime', 0), fWind: or('uWind', new THREE.Vector2(1, .3)), fGust: or('uGust', .2), fSnow: or('uSnowOn', .2), fWet: or('uWetOn', 0), ...tex };
  const nearGeo = VARIANTS.map(v => buildTree(v, 0).build()), midGeo = VARIANTS.map(v => buildTree(v, 1).build());
  const groundGeo = GROUNDV.map((f, i) => { const G = new Geo(); f(G, rng(500 + i)); return G.build(); });
 
  const t2 = performance.now(), imp = bakeImpostors(nearGeo, tex, Q ? 128 : 96, renderer), t3 = performance.now();
  const nearMat = material(share, [-2, -1, NEAR - 3, NEAR + 3]), midMat = material(share, [NEAR - 3, NEAR + 3, MID - 6, MID + 6]), groundMat = material(share, [-2, -1, GROUND - 8, GROUND]), depthMat = material(share, [-2, -1, 1e4, 1e4 + 1], 'taiga', true);
  const group = new THREE.Group(); group.name = 'forest';

  // one instanced mesh per variant and level
  const instanced = (geo, mat, cap) => {
    const g = geo.clone(); const iA = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute('iA', iA);
    const m = new THREE.InstancedMesh(g, mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; m.visible = false; m.frustumCulled = false; m.receiveShadow = true; m.userData = { iA, cap, n: 0, tris: g.index.count / 3 }; group.add(m); return m;
  };
  const near3 = nearGeo.map(g => instanced(g, nearMat, 48)), mid3 = midGeo.map(g => instanced(g, midMat, 300)), ground3 = groundGeo.map((g, i) => instanced(g, groundMat, [260, 700, 700, 320, 90, 90, 160, 500, 300][i]));
  // shadows: the light mid model of trees near the camera, drawn into the shadow map only
  const shade = midGeo.map(g => {
    const m = instanced(g, midMat, 24); m.castShadow = true; m.receiveShadow = false; m.customDepthMaterial = depthMat;
    m.onBeforeShadow = () => { m.count = m.userData.n; }; m.onAfterShadow = () => { m.count = 0; };
    return m;
  });
  for (const i of BIG) if (i) { ground3[i].castShadow = true; ground3[i].customDepthMaterial = depthMat; }

  const FAR_CAP = 18000, fg = new THREE.InstancedBufferGeometry(), quadGeo = new THREE.PlaneGeometry(2, 1).translate(0, .5, 0);
  fg.index = quadGeo.index; fg.setAttribute('position', quadGeo.attributes.position); fg.setAttribute('normal', quadGeo.attributes.normal); fg.setAttribute('uv', quadGeo.attributes.uv);
  const iP = new THREE.InstancedBufferAttribute(new Float32Array(FAR_CAP * 4), 4).setUsage(THREE.DynamicDrawUsage), iQ = new THREE.InstancedBufferAttribute(new Float32Array(FAR_CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
  fg.setAttribute('iP', iP); fg.setAttribute('iQ', iQ); fg.instanceCount = 0;
  const far = new THREE.Mesh(fg, farMaterial(share, imp)); far.frustumCulled = false; group.add(far);

  const chunks = new Map(), spare = [], key = (x, z) => x * 65536 + z;
  const ring = []; for (let dz = -8; dz <= 8; dz++) for (let dx = -8; dx <= 8; dx++) ring.push([dx, dz]); ring.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
  const distTo = (cx, cz, px, pz) => Math.hypot(Math.max(cx * CH - px, 0, px - cx * CH - CH), Math.max(cz * CH - pz, 0, pz - cz * CH - CH));
  for (let i = 0; i < 230; i++) spare.push(makeChunk());

  const M4 = new THREE.Matrix4(), Qa = new THREE.Quaternion(), Qb = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), tilt = new THREE.Vector3(), fwd = new THREE.Vector3(), Zax = new THREE.Vector3(0, 0, 1);
  const place = (mesh, a, o, snow, along = false) => {
    const u = mesh.userData; if (u.n >= u.cap) return;
    const yaw = a[o + 4], lean = a[o + 7], s = a[o + 3];
    Qa.setFromAxisAngle(Y, yaw); if (along) Qa.multiply(Qb.setFromAxisAngle(Zax, lean)); else if (lean) Qa.premultiply(Qb.setFromAxisAngle(tilt.set(Math.cos(yaw * 3.7), 0, Math.sin(yaw * 3.7)), lean));
    mesh.setMatrixAt(u.n, M4.compose(P.set(a[o], a[o + 1], a[o + 2]), Qa, S.set(s, s, s)));
    const v = u.iA.array, k = u.n * 4; v[k] = a[o + 6]; v[k + 1] = yaw * 5.3; v[k + 2] = snow; v[k + 3] = 0; u.n++;
  };
  const commit = (mesh, shadowOnly) => { const u = mesh.userData; mesh.visible = u.n > 0; mesh.count = shadowOnly ? 0 : u.n; if (u.n) { mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, u.n * 16); mesh.instanceMatrix.needsUpdate = true; u.iA.clearUpdateRanges(); u.iA.addUpdateRange(0, u.n * 4); u.iA.needsUpdate = true; } };

  let px = 0, pz = 0, half = 1, cull = true;
  // inside the horizontal view cone, with a margin so turning does not show gaps
  const seen = (x, z, r) => { if (!cull) return true; const dx = x - px, dz = z - pz, along = dx * fwd.x + dz * fwd.z, side = Math.abs(dx * fwd.z - dz * fwd.x); return along > -r && side < Math.max(along, 0) * half + r; };

  function refreshNear() {
    for (const list of [near3, mid3, ground3, shade]) for (const m of list) m.userData.n = 0;
    for (const ch of chunks.values()) {
      const cd = distTo(ch.cx, ch.cz, px, pz); if (cd > MID + 8) continue;
      const a = ch.trees;
      for (let i = 0; i < ch.nt; i++) {
        const o = i * REC, x = a[o], z = a[o + 2], d = Math.hypot(x - px, z - pz); if (d > MID + 8) continue;
        const k = a[o + 5];
        if (d < SHADOW) place(shade[k], a, o, 1);
        if (!seen(x, z, d < 14 ? 16 : 9)) continue;
        if (d < NEAR + 5) place(near3[k], a, o, 1);
        if (d > NEAR - 5) place(mid3[k], a, o, 1);
      }
      if (cd > GROUND) continue;
      const g = ch.ground;
      for (let i = 0; i < ch.ng; i++) {
        const o = i * REC, x = g[o], z = g[o + 2], d = Math.hypot(x - px, z - pz), k = g[o + 5];
        // small plants thin out with distance
        if (d > GROUND || (!BIG.includes(k) && d > 22 && (i % 7) / 7 < (d - 22) / 26) || !seen(x, z, 4)) continue;
        place(ground3[k], g, o, 1, k === 4);
      }
    }
    for (const m of near3) commit(m); for (const m of mid3) commit(m); for (const m of ground3) commit(m); for (const m of shade) commit(m, true);
  }
  // the far list is filled a few chunks at a time into spare arrays, then handed over in one go
  const backP = new Float32Array(FAR_CAP * 4), backQ = new Float32Array(FAR_CAP * 4);
  function* refreshFar() {
    let n = 0;
    for (const ch of [...chunks.values()]) {
      if (Math.hypot(ch.cx * CH + 32 - px, ch.cz * CH + 32 - pz) < MID - 52) continue;
      const a = ch.trees;
      for (let i = 0; i < ch.nt && n < FAR_CAP; i++) {
        const o = i * REC, x = a[o], z = a[o + 2], d = Math.hypot(x - px, z - pz); if (d < MID - 12 || d > VIEW || !seen(x, z, d * .25 + 30)) continue;
        const k = n * 4; backP[k] = x; backP[k + 1] = a[o + 1]; backP[k + 2] = z; backP[k + 3] = a[o + 3]; backQ[k] = a[o + 5]; backQ[k + 1] = a[o + 4]; backQ[k + 2] = a[o + 6]; backQ[k + 3] = 1; n++;
      }
      yield;
    }
    iP.array.set(backP.subarray(0, n * 4)); iQ.array.set(backQ.subarray(0, n * 4));
    fg.instanceCount = n; for (const at of [iP, iQ]) { at.clearUpdateRanges(); at.addUpdateRange(0, n * 4); at.needsUpdate = true; }
    far.visible = n > 0;
  }
  function* plant(cx, cz) {
    const ch = spare.pop(); ch.cx = cx; ch.cz = cz; ch.nt = ch.ng = ch.nk = 0;
    yield* plantTrees(ch, T, Q); yield* plantGround(ch, T);
    chunks.set(key(cx, cz), ch); farDirty = true; if (distTo(cx, cz, px, pz) < MID) nearDirty = true;
  }
  // run a sliced job until the frame's share is used up; true when it has finished
  const run = (job, ms) => { const t = performance.now(); do { if (job.next().done) return true; } while (performance.now() - t < ms); return false; };

  const last = new THREE.Vector3(1e9, 0, 0), lastDir = new THREE.Vector3(), lastFar = new THREE.Vector3(1e9, 0, 0), farDir = new THREE.Vector3();
  let farDirty = false, nearDirty = false, planting = null, farJob = null;
  function update(camera, sun, dt) {
    if (!camera?.isCamera) camera = sun;                    // also accept update(time, camera, sun)
    px = camera.position.x; pz = camera.position.z;
    camera.getWorldDirection(fwd); const down = -fwd.y, fl = Math.hypot(fwd.x, fwd.z) || 1; fwd.x /= fl; fwd.z /= fl; cull = down < .6;
    half = Math.tan(Math.min(1.35, Math.atan(Math.tan((camera.fov || 60) * Math.PI / 360) * (camera.aspect || 1.6)) + .16));
    // release chunks left behind
    for (const [k, ch] of chunks) if (distTo(ch.cx, ch.cz, px, pz) > DROP) { chunks.delete(k); spare.push(ch); farDirty = true; }
    const ccx = Math.floor(px / CH), ccz = Math.floor(pz / CH), first = chunks.size === 0 && !planting;   // first: still behind the loading screen
    if (!planting) for (const [dx, dz] of ring) {
      const cx = ccx + dx, cz = ccz + dz; if (chunks.has(key(cx, cz)) || distTo(cx, cz, px, pz) > VIEW || !spare.length) continue;
      if (T.landed && !T.landed(cx * CH, cz * CH, CH)) continue;
      if (first && distTo(cx, cz, px, pz) <= 280) { run(plant(cx, cz), 1e9); continue; }
      planting = plant(cx, cz); break;
    }
    // at most one heavy thing a frame: the near lists, or a slice of planting, or a slice of the far list
    const turned = Math.hypot(px - last.x, pz - last.z) > 2 || lastDir.dot(fwd) < .996;
    if (nearDirty || turned || first) { refreshNear(); last.set(px, 0, pz); lastDir.copy(fwd); nearDirty = false; if (planting && run(planting, .6)) planting = null; }
    else if (farJob) { if (run(farJob, 1.2)) farJob = null; }
    else if (farDirty || Math.hypot(px - lastFar.x, pz - lastFar.z) > 8 || farDir.dot(fwd) < .99) { farJob = refreshFar(); lastFar.set(px, 0, pz); farDir.copy(fwd); farDirty = false; }
    else if (planting && run(planting, 1.2)) planting = null;
    if (first) run(refreshFar(), 1e9);
    return !!planting;
  }
  // trunks within 8 m of a point, from the chunks that are alive
  const near = (x, z) => {
    const out = [], cx = Math.floor(x / CH), cz = Math.floor(z / CH);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const ch = chunks.get(key(cx + i, cz + j)); if (!ch) continue; for (let k = 0; k < ch.nk; k++) { const t = ch.trunks[k]; if (Math.hypot(t.x - x, t.z - z) < 8) out.push(t); } }
    return out;
  };
  const stats = () => {
    const sum = list => list.reduce((s, m) => { s.n += m.userData.n; s.tris += m.userData.n * m.userData.tris; s.draws += m.userData.n ? 1 : 0; return s; }, { n: 0, tris: 0, draws: 0 });
    return { chunks: chunks.size, near: sum(near3), mid: sum(mid3), ground: sum(ground3), shadow: sum(shade), far: fg.instanceCount, triNear: nearGeo.map(g => g.index.count / 3), triMid: midGeo.map(g => g.index.count / 3), ms: [t1 - t0 | 0, t2 - t1 | 0, t3 - t2 | 0] };
  };
  // nearest planted tree of a variant (for tests and photo spots)
  const find = (kind, x, z) => { let best = null, bd = 1e9; for (const ch of chunks.values()) for (let i = 0; i < ch.nt; i++) { const o = i * REC, a = ch.trees; if (a[o + 5] !== kind) continue; const d = Math.hypot(a[o] - x, a[o + 2] - z); if (d < bd) { bd = d; best = { x: a[o], y: a[o + 1], z: a[o + 2], s: a[o + 3] }; } } return best; };
  // single trees and boulders that move: fallen trunks, rolling rocks. Each entry is [matrix, turn]
  const loose = [instanced(nearGeo[0], nearMat, 14), instanced(midGeo[0], midMat, 14), instanced(groundGeo[6], groundMat, 14)]; for (const m of loose.slice(1)) { m.castShadow = true; m.customDepthMaterial = depthMat; }
  const show = (trees, rocks) => loose.forEach((m, i) => { const l = i < 2 ? trees : rocks, u = m.userData; u.n = Math.min(l.length, u.cap); for (let k = 0; k < u.n; k++) { m.instanceMatrix.array.set(l[k][0], k * 16); u.iA.array.set([1, l[k][1], 1, 0], k * 4); } commit(m); });
  return { group, update, near, stats, find, show };
}
