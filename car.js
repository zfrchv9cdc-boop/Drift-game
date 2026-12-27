// Car models, built in code: lofted body shells, painted panel gaps, conforming lamps, full wheels.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { patch, clamp, lerp, smooth, LITE } from './world.js';

// smooth curve through [z, value] keys without overshoot
function curve(k) { const n = k.length, d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0])); m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]); return x => { if (x <= k[0][0]) return k[0][1]; if (x >= k[n - 1][0]) return k[n - 1][1]; let i = 0; while (x > k[i + 1][0]) i++; const h = k[i + 1][0] - k[i][0], t = (x - k[i][0]) / h, a = t * t, b = a * t; return (2 * b - 3 * a + 1) * k[i][1] + (b - 2 * a + t) * h * m[i] + (3 * a - 2 * b) * k[i + 1][1] + (b - a) * h * m[i + 1]; }; }
const NU = 5, NS = 34, NT = 20, TS = .12, TE = .56;   // ring: underside, side (t .12-.56), top (t .56-1)

function bodySection(s) {
  const b = s.body, W = curve(b.w), B = curve(b.yb), S = curve(b.ys), D = curve(b.yd), [z0, z1] = b.z, r = b.round;
  const sec = z => { const e = Math.min(z - z0, z1 - z), k = e < r ? 1 - Math.sqrt(Math.max(0, 1 - (1 - e / r) ** 2)) : 0; return { w: W(z) - k * r * .55, b: B(z) + k * r * .5, s: S(z) - k * r * .6, d: D(z) - k * r * .75 }; };
  const side = (v, q, z) => { // v 0 sill .. 1 shoulder
    const y = lerp(q.b, q.s, v); let x = 1 - .085 * (1 - v) ** 2.2 - .03 * v ** 5 - .018 * Math.exp(-(((v - .36) / .13) ** 2)) + .012 * Math.exp(-(((v - .76) / .07) ** 2));
    x *= q.w; for (const wz of [s.wb, -s.wb]) { const d = Math.hypot(z - wz, y - s.R); x += s.flare * (d < s.arch ? 1 : Math.exp(-(((d - s.arch) / .13) ** 2))) * smooth(0, .3, v) * (1 - smooth(.8, 1, v) * .6); } return [x, y];
  };
  const at = (z, t) => { const q = sec(z); if (t < TS) { const u = t / TS, e = side(0, q, z); return [e[0] * Math.sin(u * Math.PI / 2) ** .8, q.b + .0 * u]; } if (t <= TE) return side((t - TS) / (TE - TS), q, z); const a = (t - TE) / (1 - TE) * Math.PI / 2, e = side(1, q, z); return [e[0] * Math.cos(a) ** .42, q.s + (q.d - q.s) * Math.sin(a) ** .75]; };
  const half = (z, y) => { const q = sec(z); if (y < q.b || y > q.d) return 0; if (y <= q.s) return side((y - q.b) / (q.s - q.b), q, z)[0]; const a = Math.asin(((y - q.s) / (q.d - q.s)) ** (1 / .75)); return side(1, q, z)[0] * Math.cos(a) ** .42; };
  const bow = (x, z) => { const f = smooth(z1 - 1, z1, z), g = smooth(z0 + .9, z0, z), k = (x / .9) ** 2; return -b.bow[0] * k * f + b.bow[1] * k * g; };
  const endZ = (x, y, front) => { let lo = 0, hi = 1.2; x = Math.abs(x); const zz = h => front ? z1 - h : z0 + h; if (half(zz(0), y) >= x) hi = 0; else for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (half(zz(m), y) >= x) hi = m; else lo = m; } const z = zz(hi); return z + bow(x, z); };
  return { at, half, bow, endZ, z0, z1, sec };
}
function cabSection(s) {
  const c = s.cab, W = curve(c.w), R = curve(c.roof), [z0, z1] = c.z;
  const at = (z, t) => { const Hh = R(z) - c.yb, e = c.yb + Hh * .955, w = W(z), x1 = w - c.tumble * (e - c.yb) * (.75 + .25 * (e - c.yb)); if (t <= TE) { const v = t / TE; return [lerp(w, x1, v) + .02 * Math.sin(v * Math.PI), lerp(c.yb, e, v)]; } const a = (t - TE) / (1 - TE) * Math.PI / 2; return [x1 * Math.cos(a) ** .5, e + (R(z) - e) * Math.sin(a) ** .7]; };
  return { at, bow: (x, z) => -.16 * (x / .8) ** 2 * smooth(-.1, z1, z) + .07 * (x / .8) ** 2 * smooth(z0 + .7, z0, z), z0, z1, R };
}
function loft(sec, ts, nz, ease, caps = [1, 1], uvf = null) {
  const capList = [], pos = [], uv = [], idx = [], m = ts.length, all = [...ts.map((t, i) => [t, 1]), ...ts.slice(0, -1).reverse().map(t => [t, -1])], n = all.length;
  for (let j = 0; j <= nz; j++) { const u = ease(j / nz), z = lerp(sec.z0, sec.z1, u); for (const [t, sg] of all) { const [x, y] = sec.at(z, t); pos.push(x * sg, y, z + sec.bow(x, z)); uv.push(uvf ? uvf(z) : u, t); } }
  for (let j = 0; j < nz; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + n; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  for (const j of [0, nz]) { if (!caps[j ? 1 : 0]) continue; const st = j * n, z = j ? sec.z1 : sec.z0; let prev = st, cy = 0; for (let i = 0; i < n; i++) cy += pos[(st + i) * 3 + 1] / n; const base = pos.length / 3, K = 6; capList.push({ base, st, K, n, sg: j ? 1 : -1 }); for (let k = 0; k <= K; k++) for (let i = 0; i < n; i++) { const f = 1 - k / K, x = pos[(st + i) * 3] * f, y = cy + (pos[(st + i) * 3 + 1] - cy) * f; pos.push(x, y, z + sec.bow(x, z)); uv.push(j ? 1 : 0, uv[(st + i) * 2 + 1]); } for (let k = 0; k < K; k++) for (let i = 0; i < n - 1; i++) { const a = base + k * n + i, b = a + n; j ? idx.push(a, a + 1, b, b, a + 1, b + 1) : idx.push(a, b, a + 1, b, b + 1, a + 1); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); flatCaps(g, capList); return g;
}
// caps: blend the rim normal into a flat panel normal, so flat nose and tail caps shade without creases
function flatCaps(g, caps) { const N = g.attributes.normal.array; for (const c of caps) for (let k = 0; k <= c.K; k++) { const t = smooth(0, 1, k / c.K); for (let i = 0; i < c.n; i++) { const b = (c.st + i) * 3, v = (c.base + k * c.n + i) * 3, x = N[b] * (1 - t), y = N[b + 1] * (1 - t), z = N[b + 2] * (1 - t) + c.sg * t, l = Math.hypot(x, y, z) || 1; N[v] = x / l; N[v + 1] = y / l; N[v + 2] = z / l; } } g.attributes.normal.needsUpdate = true; }
const ringT = () => { const a = []; for (let i = 0; i < NU; i++) a.push(TS * i / NU); for (let i = 0; i < NS; i++) a.push(TS + (TE - TS) * i / NS); for (let i = 0; i <= NT; i++) a.push(TE + (1 - TE) * (i / NT) ** 1.5); return a; };
const endEase = u => { const e = .5 - .5 * Math.cos(Math.PI * u); return u * .45 + e * .55; };

/* three canvases painted together: colour, roughness/metal, height */
function painter(w, h, paint, metal, ref = 2048) {
  const sc = w / ref;
  const C = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }), G = C.map(c => c.getContext('2d')); G[0].fillStyle = paint; G[1].fillStyle = `rgb(255,95,${metal})`; G[2].fillStyle = '#808080'; G.forEach(g => g.fillRect(0, 0, w, h));
  const P = pts => { const p = new Path2D(); pts.forEach(([u, t], i) => p[i ? 'lineTo' : 'moveTo'](u * w, (1 - t) * h)); return p; };
  return {
    seam(pts, close, wd = 3) { const p = P(pts); if (close) p.closePath(); G[0].strokeStyle = 'rgba(0,0,0,.86)'; G[0].lineWidth = wd * sc; G[1].strokeStyle = 'rgb(255,230,0)'; G[1].lineWidth = (wd + 1) * sc; G[2].strokeStyle = '#000'; G[2].lineWidth = (wd + 2) * sc; G.forEach(g => { g.lineJoin = 'round'; g.stroke(p); }); },
    fill(pts, col, rough, met = 0, ht) { const p = P(pts); p.closePath(); G[0].fillStyle = G[0].strokeStyle = col; G[1].fillStyle = G[1].strokeStyle = `rgb(255,${rough * 255 | 0},${met * 255 | 0})`; for (const g of [G[0], G[1]]) { g.lineJoin = 'round'; g.lineWidth = 10 * sc; g.fill(p); g.stroke(p); } if (ht) { G[2].fillStyle = ht; G[2].fill(p); } },
    hole(pts) { const p = P(pts); p.closePath(); G[0].save(); G[0].globalCompositeOperation = 'destination-out'; G[0].fillStyle = '#000'; G[0].fill(p); G[0].globalCompositeOperation = 'source-over'; G[0].fillStyle = 'rgba(14,18,20,.3)'; G[0].fill(p); G[0].restore(); },
    tex() { return C.map((c, i) => { const t = new THREE.CanvasTexture(c); t.colorSpace = i ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 8; return t; }); },
  };
}
const dustGLSL = [
  ['vertexShader', 'common', 'varying vec3 vO; varying vec3 vWN;', 'after'], ['vertexShader', 'begin_vertex', 'vO=position; vWN=mat3(modelMatrix)*objectNormal;', 'after'],
  ['fragmentShader', 'common', 'varying vec3 vO,vWN; uniform sampler2D uNoise; uniform float uDirt,uLit; uniform vec4 uArch; float gD;', 'after'],
  ['fragmentShader', 'map_fragment', /* glsl */`
    if(uArch.x>0.){ vec2 a=vec2(abs(vO.z)-uArch.y,vO.y-uArch.z); float dd=length(a)-uArch.x, aa=max(fwidth(dd),1e-4); diffuseColor.a*=mix(1.,smoothstep(-aa,aa,dd),step(uArch.w,abs(vO.x))); }
    { float n=texture2D(uNoise,vO.zy*.55+vO.x*.2).r*.6+texture2D(uNoise,vO.zx*2.1+vO.y).r*.4; float low=1.-smoothstep(.15,.95,vO.y), up=smoothstep(.55,1.,vWN.y), arch=exp(-pow(max(0.,length(vec2(abs(vO.z)-uArch.y,vO.y-uArch.z))-uArch.x)*3.2,2.))*step(.01,uArch.x);
      gD=clamp((low*.9+up*.38+arch*.6+.1)*smoothstep(.75-uDirt*.75,1.25-uDirt*.5,n+low*.3+arch*.25)*uDirt*1.35,0.,.9); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.50,.27,.155),gD); }`, 'after'],
  ['fragmentShader', 'roughnessmap_fragment', 'roughnessFactor=mix(roughnessFactor,.96,gD);', 'after'],
  ['fragmentShader', 'metalnessmap_fragment', 'metalnessFactor*=1.-gD;', 'after'],
  ['fragmentShader', 'lights_physical_fragment', '#ifdef USE_CLEARCOAT\nmaterial.clearcoat*=1.-gD;\n#endif', 'after'],
  ['fragmentShader', 'aomap_fragment', 'reflectedLight.directDiffuse*=uLit; reflectedLight.directSpecular*=uLit; { float ao=mix(1.,.45+.55*smoothstep(.0,.75,vO.y),1.-smoothstep(-.2,.9,vWN.y)); reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=mix(ao,1.,.3);\n#ifdef USE_CLEARCOAT\nclearcoatSpecularDirect*=uLit; clearcoatSpecularIndirect*=ao;\n#endif\n}', 'after'],
];

// coil-over spring: helix from y 0 to 1 (scaled per frame to the strut length)
function coilGeometry(R, r, turns) { const pts = [], n = turns * 10; for (let i = 0; i <= n; i++) { const t = i / n, a = t * turns * 6.2832; pts.push(new THREE.Vector3(Math.cos(a) * R, t, Math.sin(a) * R)); } return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, r, 5, false); }
function buildLegacy(s) {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body); body.position.y = -s.com;
  const uD = { uDirt: { value: .12 }, uLit: { value: 1 } }, arch = { uArch: { value: new THREE.Vector4(s.arch, s.wb, s.R, .42) } }, none = { uArch: { value: new THREE.Vector4(0, s.wb, s.R, 0) } };
  const Mt = (o, ex = none, T = THREE.MeshStandardMaterial) => Object.assign(patch(new T(o), 'car' + (T === THREE.MeshPhysicalMaterial), dustGLSL, { ...uD, ...ex }), { alphaToCoverage: true });
  const M = { black: Mt({ color: '#121314', roughness: .62 }), gloss: Mt({ color: '#07080a', roughness: .08 }), rubber: Mt({ color: '#141312', roughness: .92 }), rim: Mt({ color: s.rim === 'multi' ? '#d9d6cc' : s.rim === 'twin' ? '#8d9094' : '#2a2b2c', roughness: .3, metalness: .9 }), steel: Mt({ color: '#8b8c8e', roughness: .34, metalness: 1 }), cal: Mt({ color: '#c8a018', roughness: .4 }), lampOn: Mt({ color: '#dfe8f0', roughness: .05, emissive: '#eef4ff', emissiveIntensity: 1.6 }), tail: Mt({ color: '#5a0505', roughness: .12, emissive: '#ff1408', emissiveIntensity: .7 }), white: Mt({ color: '#e8e8e2', roughness: .4 }) };
  M.black.side = M.gloss.side = THREE.DoubleSide;
  const bin = new Map(), put = (g, m) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); (bin.get(m) || bin.set(m, []).get(m)).push(g); };
  const flush = (grp, cast = true) => { for (const [m, l] of bin) { const o = new THREE.Mesh(mergeGeometries(l), m); o.castShadow = cast; o.receiveShadow = true; grp.add(o); } bin.clear(); };
  const box = (w, h, d, x, y, z, m, rx = 0, ry = 0, rz = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)); put(g, m); };
  const rod = (pts, r, m, seg = 24) => put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', .15), seg, r, 6), m);

  /* shells */
  const B = bodySection(s), K = cabSection(s), uz = (z, S = B) => (z - S.z0) / (S.z1 - S.z0);
  const tex = painter(LITE ? 1536 : 2048, LITE ? 768 : 1024, s.color, 70), T = tex, sill = TS + .035;
  T.fill([[0, 0], [1, 0], [1, sill], [0, sill]], '#131415', .7);
  if (s.name !== 'Samum') T.fill([[0, 0], [1, 0], [1, TS + .075], [0, TS + .075]], '#17181a', .75);
  T.fill([[uz(B.z1 - .02), TS], [1, TS], [1, TS + .16], [uz(B.z1 - .02), TS + .16]], '#131415', .6); T.fill([[0, TS], [uz(B.z0 + .03), TS], [uz(B.z0 + .03), TS + .18], [0, TS + .18]], '#131415', .6);
  const dr = s.door, dl = (a, b) => T.seam([[uz(a), .555], [uz(a + .015), .30], [uz(a - .04), sill + .02], [uz(b + .03), sill + .02], [uz(b), .30], [uz(b - .03), .555]]);
  dl(dr[0], dr[1]); if (dr[2]) dl(dr[1], dr[2]);
  T.seam([[uz(s.hood[0]), 1], [uz(s.hood[0]), .60], [uz(s.hood[1] - .1), .60], [uz(s.hood[1]), .66], [uz(s.hood[1]), 1]]);
  T.seam([[uz(B.z1 - .34), TS], [uz(B.z1 - .30), .36], [uz(B.z1 - .14), .50], [uz(B.z1 - .1), .58]]); T.seam([[uz(B.z0 + .34), TS], [uz(B.z0 + .30), .36], [uz(B.z0 + .16), .47], [uz(B.z0), .47]]);
  if (s.trunk) T.seam([[uz(s.trunk[0]), 1], [uz(s.trunk[0]), .60], [uz(s.trunk[1]), .60], [uz(s.trunk[1]), 1]]);
  if (s.bed) { T.fill([[uz(s.bed[0]), .60], [uz(s.bed[1]), .60], [uz(s.bed[1]), 1], [uz(s.bed[0]), 1]], '#0f1010', .85, 0, '#606060'); T.seam([[uz(s.bed[1] + .06), .56], [uz(s.bed[1] + .06), TS]]); }
  if (s.name === 'Samum') for (const z of [1.18]) T.fill([[uz(z), .70], [uz(z + .22), .74], [uz(z + .22), .84], [uz(z), .88]], '#0b0b0c', .6, 0, '#303030');
  if (s.number) { T.fill([[uz(-1.5), .235], [uz(1.6), .30], [uz(1.6), .335], [uz(-1.88), .29], [uz(-1.88), .235]], '#c2301c', .3); T.fill([[uz(-1.88), .315], [uz(1.6), .355], [uz(1.6), .37], [uz(-1.88), .345]], '#1d6f78', .3); }
  { const u = uz(dr[1] + .16), v = .50; T.fill([[u, v], [u + .036, v], [u + .036, v + .012], [u, v + .012]], '#0a0a0b', .4, 0, '#d0d0d0'); if (dr[2]) { const q = uz(dr[2] + .14); T.fill([[q, v], [q + .03, v], [q + .03, v + .012], [q, v + .012]], '#0a0a0b', .4, 0, '#d0d0d0'); } }
  const [m0, m1, m2] = T.tex(), paint = Mt({ map: m0, roughnessMap: m1, metalnessMap: m1, metalness: 1, roughness: 1, bumpMap: m2, bumpScale: 1.6, clearcoat: 1, clearcoatRoughness: .05 }, arch, THREE.MeshPhysicalMaterial); paint.shadowSide = THREE.DoubleSide;
  const shell = new THREE.Mesh(loft(B, ringT(), 120, endEase), paint); shell.castShadow = shell.receiveShadow = true; body.add(shell);
  const Q = painter(LITE ? 768 : 1024, LITE ? 768 : 1024, s.color, 70, 1024), ck = z => uz(z, K), Rf = K.R, tFor = (z, y) => clamp((y - s.cab.yb) / ((Rf(z) - s.cab.yb) * .955), 0, 1) * TE;
  const glass = '#0b0e10', trim = '#0c0c0d', side = (a, b, pad) => { const top = [], bot = []; for (let i = 0; i <= 24; i++) { const z = lerp(a, b, i / 24), h = Rf(z) - s.cab.yb; top.push([ck(z), clamp(TE * (1 - (.055 - pad) / h), 0, .56)]); bot.push([ck(z), clamp(TE * (.05 - pad) / h, 0, .5)]); } return [...top, ...bot.reverse()]; };
  for (const [a, b] of s.cab.side) { Q.fill(side(a - .02, b + .02, .012), trim, .5); } for (const [a, b] of s.cab.side) Q.fill(side(a, b, 0), glass, .03);
  const scr = ([a, b]) => { Q.fill([[ck(a), .60], [ck(b), .585], [ck(b), 1], [ck(a), 1]], trim, .4); Q.fill([[ck(a + .02), .615], [ck(b - .03), .595], [ck(b - .03), 1], [ck(a + .02), 1]], glass, .03); }; scr(s.cab.glassF); scr(s.cab.glassR);
  Q.seam([[ck(dr[1]), 0], [ck(dr[1] - .02), .55]]);
  const [q0, q1, q2] = Q.tex(), cab = new THREE.Mesh(loft(K, ringT().map(t => t < TS ? t * .01 : t).map(t => Math.max(0, (t - TS) / (1 - TS) * 1)).filter((t, i, a) => !i || t > a[i - 1] + 1e-5).map(t => t), 80, u => u), Mt({ map: q0, roughnessMap: q1, metalnessMap: q1, metalness: 1, roughness: 1, bumpMap: q2, bumpScale: 1.2, clearcoat: 1, clearcoatRoughness: .04 }, none, THREE.MeshPhysicalMaterial)); cab.castShadow = cab.receiveShadow = true; body.add(cab);

  /* conforming patches on nose and tail; shape(u,v) in 0..1 -> [x,y] */
  const conf = (shape, front, off, m, nu = 14, nv = 6) => { const g = new THREE.PlaneGeometry(1, 1, nu, nv), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const u = p.getX(i) + .5, v = p.getY(i) + .5, [x, y] = shape(u, v), e = Math.min(1, 7 * Math.min(u, 1 - u, v * .6, (1 - v) * .6)); p.setXYZ(i, front ? x : -x, y, B.endZ(x, y, front) + (front ? 1 : -1) * (off * smooth(0, 1, e) - .006)); } g.computeVertexNormals(); put(g, m); };
  for (const sg of [1, -1]) {
    const L = s.lamp, [a, b] = L.x, [c, d] = L.y, fl = f => sg > 0 ? f : (u, v) => f(1 - u, v);
    conf(fl((u, v) => { const x = lerp(a, b, u); return [x * sg, lerp(c + (s.name === 'Samum' ? .03 * u : 0), d, v)]; }), true, .016, M.gloss);
    const n = s.name === 'Samum' ? 3 : 2; for (let i = 0; i < n; i++) { const x = lerp(a, b, (i + .5) / n) , y = (c + d) / 2 + (s.name === 'Samum' ? .015 * (i + .5) / n : 0), r = Math.min((d - c) * .36, (b - a) / n * .38), z = B.endZ(x, y, true) + .012; const g = new THREE.SphereGeometry(r, 16, 10); g.scale(1, 1, .35); g.translate(x * sg, y, z); put(g, M.lampOn); const t = new THREE.TorusGeometry(r * 1.12, r * .12, 6, 20); t.translate(x * sg, y, z); put(t, M.steel); }
    conf(fl((u, v) => [lerp(a, b, u) * sg, lerp(c - .022, c - .008, v)]), true, .02, M.lampOn, 14, 2);
    const t = s.tail, fr = (u, v) => [lerp(t.x[0], t.x[1], sg > 0 ? 1 - u : u) * sg, lerp(t.y[0], t.y[1], v)]; conf((u, v) => { const q = fr(u, v); return [q[0], q[1]]; }, false, .02, M.tail);
  }
  if (s.name === 'Samum') conf((u, v) => [lerp(.32, -.32, u), lerp(.762, .775, v)], false, .014, M.tail, 20, 2);
  const gr = s.grille; conf((u, v) => [lerp(-gr.x, gr.x, u) * lerp(.9, 1, v), lerp(gr.y[0], gr.y[1], v)], true, .004, M.gloss, 24, 6);
  for (let i = 1; i < 6; i++) { const y = lerp(gr.y[0], gr.y[1], i / 6), p = []; for (let k = 0; k <= 12; k++) { const x = lerp(-gr.x * .93, gr.x * .93, k / 12); p.push([x, y, B.endZ(x, y, true) + .008]); } rod(p, .007, s.name === 'Rimal' ? M.steel : M.black, 24); }
  { const p = [], y = B.sec(B.z1 - .1).b + .015, yr = B.sec(B.z0 + .1).b + .03; for (let k = 0; k <= 16; k++) { const x = lerp(-.74, .74, k / 16); p.push([x, y, B.endZ(x, y + .06, true) + .035]); } rod(p, .022, M.black, 32); if (s.name === 'Samum') for (const x of [-.45, -.15, .15, .45]) box(.012, .11, .34, x, yr, B.z0 + .22, M.black); }
  for (const x of s.name === 'Ghada' ? [.5] : [.52, -.52]) { const y = B.sec(B.z0 + .1).b + .05, g = new THREE.CylinderGeometry(.045, .045, .22, 20, 1, true); g.rotateX(Math.PI / 2); g.translate(x, y, B.z0 + .02); put(g, M.steel); const h = new THREE.CircleGeometry(.043, 16); h.rotateY(Math.PI); h.translate(x, y, B.z0 - .02); put(h, M.black); }
  { const x = .30, y = B.sec(B.z0 + .1).b + .2; conf((u, v) => [lerp(-x, x, u) * .9, lerp(y - .055, y + .055, v)], false, .014, M.white, 6, 2); }

  /* arches, wells, mirrors and fittings */
  for (const wz of [s.wb, -s.wb]) for (const sg of [1, -1]) {
    const p = []; const y0 = B.sec(wz).b, a0 = Math.asin(clamp((y0 - s.R) / s.arch, -1, 1)); for (let i = 0; i <= 28; i++) { const a = lerp(a0, Math.PI - a0, i / 28), y = s.R + Math.sin(a) * s.arch, z = wz + Math.cos(a) * s.arch; p.push([(B.half(z, Math.max(y, B.sec(z).b + .003)) + .002) * sg, y, z]); }
    rod(p, s.name === 'Samum' ? .013 : .026, s.name === 'Samum' ? M.gloss : M.black, 56);
    const g = new THREE.CylinderGeometry(s.arch + .012, s.arch + .012, .52, 28, 1, true); g.rotateZ(Math.PI / 2); g.translate(sg * (B.half(wz, s.R + s.arch * .8) - .27), s.R, wz); put(g, M.black); const c = new THREE.CircleGeometry(s.arch + .012, 28); c.rotateY(sg * Math.PI / 2); c.translate(sg * (B.half(wz, s.R + s.arch * .8) - .50), s.R, wz); put(c, M.black);
    if (s.name !== 'Samum') box(.27, .24, .008, sg * s.track, s.R - .05, wz - s.arch - .045, M.black);
  }
  for (const sg of [1, -1]) { const z = s.cab.glassF[1] - .34, y = s.cab.yb + .13, x = s.cab.w[s.cab.w.length - 1][1] + .16, g = new THREE.SphereGeometry(.1, 20, 14); g.scale(1.05, .68, .6); g.translate(sg * x, y, z); put(g, M.gloss); box(.16, .025, .05, sg * (x - .12), y - .05, z, M.black, 0, 0, sg * .3); const m = new THREE.PlaneGeometry(.17, .105); m.rotateY(Math.PI); m.translate(sg * x, y, z - .061); put(m, M.steel); }
  { const z = s.cab.glassF[1] - .02; for (const x of [.34, -.24]) rod([[x, Rf(z) + .0, z], [x - .22, Rf(z - .14) + .012, z - .15], [x - .42, Rf(z - .2) + .012, z - .21]], .007, M.black, 8); }
  const glossPaint = Mt({ color: s.color, roughness: .32, clearcoat: 1, clearcoatRoughness: .06 }, none, THREE.MeshPhysicalMaterial);
  if (s.spoiler) { const [y, z, w] = s.spoiler, sh = new THREE.Shape(); sh.moveTo(.16, 0); sh.quadraticCurveTo(.05, .045, -.15, .035); sh.lineTo(-.15, .02); sh.quadraticCurveTo(.02, .005, .16, 0); const g = new THREE.ExtrudeGeometry(sh, { depth: w * 2, bevelEnabled: false, curveSegments: 10 }); g.rotateY(-Math.PI / 2); g.translate(w, 0, 0); { const a = g.attributes.position; for (let i = 0; i < a.count; i++) { const q = a.getX(i) / w; a.setXYZ(i, a.getX(i), a.getY(i) + y - .03 * q * q, a.getZ(i) * 1 + z + .05 * q * q); } g.computeVertexNormals(); } put(g, s.name === 'Samum' ? M.gloss : glossPaint); const by = s.name === 'Samum' ? .98 : Rf(z + .1); for (const sg of [1, -1]) box(.018, Math.max(.05, y - by + .03), .15, sg * w * .72, (y + by) / 2, z + .03, M.black, .2); }
  if (s.scoop) box(.34, .055, .3, 0, Rf(-.2) + .02, -.12, M.black, -.06);
  if (s.pods) for (const x of [-.45, -.17, .17, .45]) { const y = .82, z = B.endZ(x, .74, true) + .10; const g = new THREE.CylinderGeometry(.098, .07, .09, 24); g.rotateX(Math.PI / 2); g.translate(x, y, z - .03); put(g, M.black); const l = new THREE.SphereGeometry(.09, 20, 10); l.scale(1, 1, .22); l.translate(x, y, z + .012); put(l, M.lampOn); rod([[x, y - .05, z - .04], [x, y - .16, z - .16]], .012, M.black, 4); }
  if (s.bar) { const r = .03, y = 1.22, t = 1.80; for (const z of [-1.18]) rod([[.74, y, z], [.70, t - .1, z], [.58, t, z], [-.58, t, z], [-.70, t - .1, z], [-.74, y, z]], r, M.black, 60); for (const x of [.62, -.62]) rod([[x, t - .02, -1.18], [x + Math.sign(x) * .1, y, -2.0]], r, M.black, 8);
    box(1.16, .075, .06, 0, 1.92, .28, M.black); for (let i = 0; i < 10; i++) { const l = new THREE.SphereGeometry(.028, 12, 8); l.scale(1.5, .95, .3); l.translate(-.5 + i * .111, 1.92, .315); put(l, M.lampOn); } for (const x of [.5, -.5]) box(.03, .08, .04, x, 1.86, .27, M.black);
    rod([[-.78, .52, 2.42], [-.72, .60, 2.62], [.72, .60, 2.62], [.78, .52, 2.42]], .038, M.black, 40); rod([[-.42, .62, 2.63], [-.40, 1.0, 2.66], [.40, 1.0, 2.66], [.42, .62, 2.63]], .028, M.black, 40); box(.9, .015, .34, 0, .56, 2.46, M.steel, .5);
    const sn = -1; rod([[sn * .95, 1.12, 1.25], [sn * .99, 1.22, 1.12], [sn * .90, 1.55, .78], [sn * .86, 1.90, .50], [sn * .86, 1.96, .52]], .035, M.black, 40); box(.10, .14, .09, sn * .86, 2.0, .53, M.black);
    const sp = tyre(s, .95); sp.rotateZ(Math.PI / 2 - .0); sp.rotateX(0); sp.translate(0, 1.42, -1.78); put(sp, M.rubber); const h = new THREE.CylinderGeometry(s.R * .6, s.R * .6, s.tw * .5, 28); h.translate(0, 1.42, -1.78); put(h, M.rim); }
  flush(body);

  if (s.number) { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#f7f5ee'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#111'; g.lineWidth = 9; g.strokeRect(10, 10, 236, 236); g.fillStyle = '#111'; g.textAlign = 'center'; g.font = '900 150px Arial, sans-serif'; g.fillText(s.number, 128, 158); g.font = '800 44px Arial, sans-serif'; g.fillText('٦٢', 128, 218); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const m = Mt({ map: t, roughness: .4 }); for (const sg of [1, -1]) { const pg = new THREE.PlaneGeometry(1, 1, 8, 8), a = pg.attributes.position; for (let i = 0; i < a.count; i++) { const z = .10 - sg * a.getX(i) * .42, y = .74 + a.getY(i) * .40; a.setXYZ(i, sg * (B.half(z, y) + .004), y, z); } pg.computeVertexNormals(); const d = new THREE.Mesh(pg, m); d.receiveShadow = true; body.add(d); } }

  /* wheels */
  const wheels = [0, 1, 2, 3].map(i => {
    const sg = i % 2 ? -1 : 1, hub = new THREE.Group(), spin = new THREE.Group(); hub.add(spin); root.add(hub); const R = s.R, w = s.tw, rr = R * (s.name === 'Rimal' ? .60 : s.name === 'Ghada' ? .64 : .73);
    put(tyre(s), M.rubber);
    const lat = (pts, m, n = 44) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), n); g.rotateZ(-Math.PI / 2 * sg); put(g, m); };   // profile y -> outward
    lat([[rr * .93, -w * .44], [rr * 1.02, -w * .46], [rr * .92, -w * .36], [rr * .88, 0], [rr * .90, w * .34], [rr * 1.03, w * .45], [rr * 1.04, w * .475], [rr * .96, w * .47], [rr * .90, w * .36], [rr * .87, 0]], M.rim, 56); M.rim.side = THREE.DoubleSide;
    lat([[0, w * .32], [rr * .17, w * .32], [rr * .22, w * .27], [rr * .24, w * .1]], M.rim, 24); lat([[0, w * .345], [rr * .09, w * .34], [rr * .11, w * .31]], M.black, 16);
    const n = s.rim === 'twin' ? 5 : s.rim === 'multi' ? 8 : 6; for (let k = 0; k < n; k++) for (const o of s.rim === 'twin' ? [-.17, .17] : [0]) { const sh = new THREE.Shape(), a = rr * .16, b = rr * .97, h1 = rr * (s.rim === 'twin' ? .075 : .12), h2 = rr * (s.rim === 'twin' ? .055 : s.rim === 'multi' ? .07 : .15); sh.moveTo(a, -h1); sh.lineTo(b, -h2); sh.lineTo(b, h2); sh.lineTo(a, h1); const g = new THREE.ExtrudeGeometry(sh, { depth: .022, bevelEnabled: true, bevelSize: .007, bevelThickness: .008, bevelSegments: 2 }); { const p = g.attributes.position; for (let q = 0; q < p.count; q++) p.setZ(q, p.getZ(q) + w * .25 + .035 * ((p.getX(q) / rr) ** 2) - .01); g.computeVertexNormals(); } g.rotateZ(k / n * 6.2832 + o); g.rotateY(sg * Math.PI / 2); put(g, M.rim); }
    if (s.rim === 'beadlock') for (let k = 0; k < 20; k++) { const a = k / 20 * 6.2832, g = new THREE.CylinderGeometry(.008, .008, .014, 6); g.rotateZ(Math.PI / 2); g.translate(sg * w * .48, Math.cos(a) * rr * .99, Math.sin(a) * rr * .99); put(g, M.steel); }
    for (let k = 0; k < 5; k++) { const a = k / 5 * 6.2832, g = new THREE.CylinderGeometry(.009, .009, .02, 6); g.rotateZ(Math.PI / 2); g.translate(sg * w * .33, Math.cos(a) * rr * .16, Math.sin(a) * rr * .16); put(g, M.steel); }
    lat([[rr * .2, w * .0], [rr * .80, 0], [rr * .80, -.026], [rr * .2, -.026]], M.steel, 40); flush(spin);
    { const g = new THREE.TorusGeometry(rr * .66, rr * .15, 8, 10, 1.1); g.scale(1, 1, .9); g.rotateZ(i < 2 ? 2.6 : -.5); g.rotateY(Math.PI / 2); g.translate(0, 0, 0); put(g, M.cal); flush(hub); }
    return { hub, spin, sg };
  });
  const head = new THREE.Object3D(); head.position.set(0, s.lamp.y[0] - s.com, B.z1 + .1); root.add(head);
  const sus = { arms: new THREE.InstancedMesh(new THREE.CylinderGeometry(.016, .016, 1, 8).translate(0, .5, 0), M.black, 12), coils: new THREE.InstancedMesh(coilGeometry(.052, .011, 7), M.cal, 4) };
  sus.arms.frustumCulled = sus.coils.frustumCulled = false; root.add(sus.arms, sus.coils);
  return { root, body, wheels, spec: s, mats: M, u: uD, head, sus };
}
// ---------- Rimal pickup: open bed, tailgate, layered front, see-through cab, full underside ----------
const BED_FLOOR = .62;   // bed floor height (spec units, ground = 0)
function buildPickup(s) {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body); body.position.y = -s.com;
  const uD = { uDirt: { value: .12 }, uLit: { value: 1 } }, arch = { uArch: { value: new THREE.Vector4(s.arch, s.wb, s.R, .42) } }, none = { uArch: { value: new THREE.Vector4(0, s.wb, s.R, 0) } };
  const Mt = (o, ex = none, T = THREE.MeshStandardMaterial) => Object.assign(patch(new T(o), 'car' + (T === THREE.MeshPhysicalMaterial), dustGLSL, { ...uD, ...ex }), { alphaToCoverage: true });
  const M = {
    black: Mt({ color: '#131415', roughness: .6 }), rubber: Mt({ color: '#151413', roughness: .92 }),
    rim: Mt({ color: '#2b2d2f', roughness: .32, metalness: .9 }), steel: Mt({ color: '#9a9c9f', roughness: .3, metalness: 1 }),
    disc: Mt({ color: '#5f6266', roughness: .5, metalness: .8 }), cal: Mt({ color: '#c8a018', roughness: .4 }),
    lampOn: Mt({ color: '#e6eef6', roughness: .05, emissive: '#f2f7ff', emissiveIntensity: 1.6 }),
    red: Mt({ color: '#5a0505', roughness: .15, emissive: '#ff1408', emissiveIntensity: .8 }),
    amber: Mt({ color: '#7a4300', roughness: .15, emissive: '#ff9a00', emissiveIntensity: .7 }),
    lens: Mt({ color: '#dfe6ea', roughness: .04, transparent: true, opacity: .3, depthWrite: false }, none, THREE.MeshPhysicalMaterial),
    liner: Mt({ color: '#2e2d2b', roughness: .9 }), canvas: Mt({ color: '#a58e62', roughness: .95 }),
    jerry: Mt({ color: '#b3221a', roughness: .42 }), seat: Mt({ color: '#2a1d15', roughness: .8 }), dash: Mt({ color: '#1d1c1b', roughness: .55 }),
    paintGloss: Mt({ color: s.color, roughness: .3, clearcoat: 1, clearcoatRoughness: .06 }, none, THREE.MeshPhysicalMaterial),
  };
  M.lens.alphaToCoverage = false; M.liner.side = THREE.DoubleSide;
  const bin = new Map(), put = (g, m) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); (bin.get(m) || bin.set(m, []).get(m)).push(g); };
  const flush = (grp, cast = true) => { for (const [m, l] of bin) { const o = new THREE.Mesh(mergeGeometries(l), m); o.castShadow = cast; o.receiveShadow = true; grp.add(o); } bin.clear(); };
  // bevelled box: edges round the light
  const rb = (w, h, d, r, x, y, z, m, rx = 0, ry = 0, rz = 0) => { const g = new RoundedBoxGeometry(w, h, d, 2, Math.max(.002, Math.min(r, w / 2 - .001, h / 2 - .001, d / 2 - .001))); g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)); put(g, m); };
  const cyl = (r, L, x, y, z, m, ax = 'y', seg = 16) => { const g = new THREE.CylinderGeometry(r, r, L, seg, 1); if (ax === 'z') g.rotateX(Math.PI / 2); if (ax === 'x') g.rotateZ(Math.PI / 2); g.translate(x, y, z); put(g, m); };
  const rod = (pts, r, m, seg = 24) => put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', .15), seg, r, 6), m);

  /* body shell: three lofts, so the bed and the cab zone are open-topped */
  const B = bodySection(s), K = cabSection(s), uz = z => (z - B.z0) / (B.z1 - B.z0), uvf = z => uz(z);
  const ring = ringT(), open = ring.filter(t => t <= TE + 1e-9), cz0 = s.cab.z[0], cz1 = s.cab.z[1];
  const span = (z0, z1) => ({ at: B.at, bow: B.bow, z0, z1 });
  const T = painter(LITE ? 1536 : 2048, LITE ? 768 : 1024, s.color, 20), sill = TS + .035;
  T.fill([[0, 0], [1, 0], [1, sill], [0, sill]], '#131415', .7);
  T.seam([[0, .42], [1, .42]], false, 2.5); T.seam([[0, .30], [1, .30]], false, 1.5);          // character lines
  const dr = s.door, dl = (a, b) => T.seam([[uz(a), .555], [uz(a + .015), .30], [uz(a - .04), sill + .02], [uz(b + .03), sill + .02], [uz(b), .30], [uz(b - .03), .555]]);
  dl(dr[0], dr[1]); dl(dr[1], dr[2]);
  T.seam([[uz(s.hood[0]), 1], [uz(s.hood[0]), .6], [uz(s.hood[1] - .1), .6], [uz(s.hood[1]), .66], [uz(s.hood[1]), 1]]);
  const [m0, m1, m2] = T.tex();
  const paint = Mt({ map: m0, roughnessMap: m1, metalnessMap: m1, metalness: 1, roughness: 1, bumpMap: m2, bumpScale: 1.6, clearcoat: 1, clearcoatRoughness: .05 }, arch, THREE.MeshPhysicalMaterial); paint.shadowSide = THREE.DoubleSide;
  for (const [sec, ts, nz, ease, caps] of [[span(B.z0, cz0), open, 70, endEase, [1, 0]], [span(cz0, cz1), open, 40, u => u, [0, 0]], [span(cz1, B.z1), ring, 80, endEase, [1, 1]]]) {
    const o = new THREE.Mesh(loft(sec, ts, nz, ease, caps, uvf), paint); o.castShadow = o.receiveShadow = true; body.add(o);
  }
  // bed liner: inner walls from the floor to the rail
  put(loft({ at: (z, t) => { const [x, y] = B.at(z, t); return [x - .06, Math.max(y, BED_FLOOR)]; }, bow: B.bow, z0: B.z0 + .05, z1: cz0 }, open.filter(t => t >= TS - 1e-9), 40, u => u, [0, 0], uvf), M.liner);
  rb(1.56, .04, 1.42, .012, 0, BED_FLOOR - .02, -1.76, M.liner);                                  // floor
  for (let k = 0; k < 9; k++) rb(1.6, .03, .04, .01, 0, BED_FLOOR + .012, -2.38 + k * .15, M.liner); // ribs
  for (const sg of [1, -1]) rb(.26, .35, .98, .03, sg * .56, BED_FLOOR + .17, -s.wb, M.liner);     // wheel boxes

  /* tailgate: body panel, recessed frame, pressed lettering, handle and latches */
  const zt = B.endZ(0, .9, false) - .02, gz = zt - .034;
  rb(1.54, .5, .06, .02, 0, .9, zt, M.paintGloss);
  rb(1.36, .014, .012, .004, 0, 1.08, gz, M.black); rb(1.36, .014, .012, .004, 0, .72, gz, M.black);
  for (const sg of [1, -1]) rb(.014, .37, .012, .004, sg * .68, .9, gz, M.black);
  rb(.44, .03, .04, .012, 0, .74, zt - .05, M.steel);
  for (const sg of [1, -1]) rb(.05, .05, .03, .01, sg * .62, .74, zt - .04, M.steel);
  const lc = document.createElement('canvas'); lc.width = 1024; lc.height = 256; const lg = lc.getContext('2d');
  lg.font = '900 190px Arial, sans-serif'; lg.textAlign = 'center'; lg.textBaseline = 'middle'; lg.fillStyle = '#0c0d0e'; lg.fillText('RIMAL', 512, 130);
  const lt = new THREE.CanvasTexture(lc); lt.colorSpace = THREE.SRGBColorSpace; lt.anisotropy = 8;
  const letters = new THREE.Mesh(new THREE.PlaneGeometry(1.2, .3), Mt({ map: lt, alphaTest: .5, roughness: .5 })); letters.rotation.y = Math.PI; letters.position.set(0, .95, gz - .008); body.add(letters);

  /* stacked tail lamps: red, amber and clear under a lens */
  for (const sg of [1, -1]) { const x = sg * .79, zl = B.endZ(x, .96, false) - .012;
    rb(.2, .34, .05, .02, x, .96, zl, M.black); rb(.17, .09, .02, .006, x, .84, zl - .03, M.red); rb(.17, .05, .02, .006, x, .905, zl - .03, M.amber); rb(.17, .14, .02, .006, x, 1.0, zl - .03, M.lampOn); rb(.22, .36, .012, .005, x, .96, zl - .055, M.lens); }

  /* front: projector headlamps, light strip, layered grille, bonnet with raised centre and vents */
  for (const sg of [1, -1]) { const x = sg * .66, y = .93, zf = B.endZ(x, y, true);
    const hs = new THREE.SphereGeometry(.105, 20, 12); hs.scale(1.1, 1, .5); hs.translate(x, y, zf - .03); put(hs, M.black);
    const lens = new THREE.CircleGeometry(.082, 24); lens.translate(x, y, zf + .012); put(lens, M.lampOn);
    const ring2 = new THREE.TorusGeometry(.086, .012, 8, 24); ring2.translate(x, y, zf + .01); put(ring2, M.steel);
    rb(.3, .018, .02, .006, x, .8, B.endZ(x, .8, true) + .01, M.lampOn); }
  const gy = s.grille.y, gc = (gy[0] + gy[1]) / 2;
  rb(.94, gy[1] - gy[0] + .02, .05, .02, 0, gc, B.endZ(0, gc, true) - .03, M.black);
  for (let i = 0; i < 6; i++) { const y = lerp(gy[0] + .02, gy[1] - .02, i / 5); rb(.9, .016, .03, .006, 0, y, B.endZ(0, y, true) + .01, M.steel); }
  rb(.12, .07, .02, .008, 0, gc, B.endZ(0, gc, true) + .03, M.steel);
  rb(1.72, .20, .16, .04, 0, .60, B.endZ(0, .66, true) + .02, M.black); for (const sg of [1, -1]) { rb(.16, .17, .3, .04, sg * .80, .60, B.endZ(.78, .66, true) - .08, M.black); rb(.05, .07, .09, .012, sg * .42, .60, B.endZ(0, .66, true) + .10, M.steel); } rb(1.1, .03, .4, .012, 0, .47, 2.24, M.steel, .35);
  const hy = z => B.sec(z).d;
  rb(.56, .03, 1.0, .012, 0, hy(1.7) + .012, 1.7, M.paintGloss);
  for (const z of [1.45, 1.7, 1.95]) rb(.36, .01, .05, .004, 0, hy(z) + .03, z, M.black);

  /* step bumper with step plate, flares with bolts, arch trims */
  rb(1.8, .17, .16, .035, 0, .62, B.endZ(0, .7, false) - .03, M.black);
  rb(1.3, .02, .13, .008, 0, .71, B.endZ(0, .7, false) - .05, M.steel);
  for (const wz of [s.wb, -s.wb]) for (const sg of [1, -1]) {
    const p = [], y0 = B.sec(wz).b, a0 = Math.asin(clamp((y0 - s.R) / s.arch, -1, 1));
    for (let i = 0; i <= 28; i++) { const a = lerp(a0, Math.PI - a0, i / 28), y = s.R + Math.sin(a) * s.arch, z = wz + Math.cos(a) * s.arch; p.push([(B.half(z, Math.max(y, B.sec(z).b + .003)) + .002) * sg, y, z]); }
    rod(p, .03, M.black, 56);
    for (let i = 0; i < 6; i++) { const a = lerp(.5, Math.PI - .5, i / 5), zb = wz + Math.cos(a) * (s.arch + .03), yb = s.R + Math.sin(a) * (s.arch + .03); cyl(.014, .016, sg * B.half(zb, Math.max(yb, B.sec(zb).b + .02)) + sg * .008, yb, zb, M.steel, 'x', 8); }
  }
  for (const sg of [1, -1]) { rb(.16, .03, .04, .012, sg * (B.half(.05, .98) + .014), .98, .05, M.black); rb(.16, .03, .04, .012, sg * (B.half(-.68, .98) + .014), .98, -.68, M.black); }
  cyl(.035, .02, B.half(-1.7, .72) + .01, .72, -1.7, M.steel, 'x');                               // fuel cap, left side
  for (const sg of [1, -1]) rb(.018, .38, .3, .006, sg * .7, .42, -2.22, M.black);                // mud flaps
  for (const sg of [1, -1]) rb(.2, .045, 1.9, .016, sg * (B.half(-.2, .47) + .07), .36, -.2, M.black); // side steps

  /* bed contents: jerry cans, rolled canvas, sand ladders */
  for (const [x, z] of [[-.46, -2.28], [-.46, -2.05], [.3, -2.3]]) rb(.28, .4, .18, .03, x, BED_FLOOR + .2, z, M.jerry);
  cyl(.14, 1.3, 0, BED_FLOOR + .14, -1.3, M.canvas, 'x', 20);

  /* underside: ladder frame, axles, diffs, driveshaft, exhaust, tank, skid plate */
  for (const sg of [1, -1]) rb(.1, .09, 4.6, .02, sg * .36, .34, 0, M.black);
  for (const z of [-2.0, -1.1, -.2, .7, 1.6, 2.2]) rb(.8, .08, .08, .02, 0, .33, z, M.black);
  for (const z of [-s.wb, s.wb]) { cyl(.05, 2 * s.track + .12, 0, s.R * .95, z, M.black, 'x'); cyl(.11, .24, 0, s.R * .95, z, M.black, 'x', 20); }
  cyl(.03, 2 * s.wb - .5, 0, .32, 0, M.steel, 'z');
  rod([[-.46, .36, 1.0], [-.46, .33, -.4], [-.56, .44, -1.7], [-.56, .52, -2.25]], .032, M.steel, 40);
  cyl(.075, .5, -.56, .44, -1.2, M.steel, 'z', 20);
  cyl(.2, .75, .28, .3, -.95, M.black, 'z', 20);
  rb(.72, .025, .7, .01, 0, .28, .95, M.black);

  /* cab: glass is alpha-holed in the paint so the interior shows through */
  const Q = painter(LITE ? 768 : 1024, LITE ? 768 : 1024, s.color, 20, 1024), ck = z => (z - K.z0) / (K.z1 - K.z0), glass = '#0b0e10', trim = '#0c0c0d';
  const sideW = (a, b, pad) => { const top = [], bot = []; for (let i = 0; i <= 24; i++) { const z = lerp(a, b, i / 24), h = K.R(z) - s.cab.yb; top.push([ck(z), clamp(TE * (1 - (.055 - pad) / h), 0, .56)]); bot.push([ck(z), clamp(TE * (.05 - pad) / h, 0, .5)]); } return [...top, ...bot.reverse()]; };
  for (const [a, b] of s.cab.side) Q.fill(sideW(a - .02, b + .02, .012), trim, .5);
  for (const [a, b] of s.cab.side) { Q.fill(sideW(a, b, 0), glass, .03); Q.hole(sideW(a, b, 0)); }
  const scr = ([a, b]) => { Q.fill([[ck(a), .60], [ck(b), .585], [ck(b), 1], [ck(a), 1]], trim, .4); const g = [[ck(a + .02), .615], [ck(b - .03), .595], [ck(b - .03), 1], [ck(a + .02), 1]]; Q.fill(g, glass, .03); Q.hole(g); };
  scr(s.cab.glassF); scr(s.cab.glassR);
  const [q0, q1, q2] = Q.tex();
  const cabMat = Mt({ map: q0, roughnessMap: q1, metalnessMap: q1, metalness: 1, roughness: 1, bumpMap: q2, bumpScale: 1.2, clearcoat: 1, clearcoatRoughness: .04, transparent: true }, none, THREE.MeshPhysicalMaterial); cabMat.alphaToCoverage = false;
  cabMat.side = THREE.DoubleSide; const cab = new THREE.Mesh(loft(K, ring, 80, u => u, [1, 1]), cabMat); cab.castShadow = cab.receiveShadow = true; body.add(cab);
  flush(body);

  /* interior: floor, dash, seats, column (all in spec coordinates) */
  const interior = new THREE.Group(); body.add(interior);
  rb(1.4, .03, 2.1, .01, 0, 1.13, .1, M.dash);
  rb(1.36, .22, .32, .05, 0, 1.36, .78, M.dash);
  rb(.34, .1, .16, .03, .3, 1.5, .62, M.dash);
  for (const sx of [.3, -.3]) { rb(.46, .14, .5, .05, sx, 1.26, .02, M.seat); rb(.44, .6, .14, .05, sx, 1.42, -.2, M.seat, -.12, 0, 0); }
  cyl(.028, .3, .3, 1.5, .5, M.black, 'z', 12);
  flush(interior);
  /* steering wheel: tilted column, the wheel itself turns about its own axis */
  const wt = new THREE.Group(); wt.position.set(.3, 1.40, .47); wt.scale.setScalar(.98); wt.rotation.x = -.45; body.add(wt);
  const steering = new THREE.Group(); steering.userData.axis = new THREE.Vector3(0, 0, 1); wt.add(steering);
  put(new THREE.TorusGeometry(.17, .016, 8, 32), M.black);
  for (let k = 0; k < 3; k++) rb(.32, .03, .03, .01, 0, 0, 0, M.black, 0, 0, k * 2.094 + .3);
  flush(steering);

  /* wheels: rims with depth, spokes, brake discs, calipers, beadlock bolts, sidewall lettering */
  const rr = s.R * .6, w = s.tw;
  const dc = document.createElement('canvas'); dc.width = 512; dc.height = 128; const dg = dc.getContext('2d'); dg.font = '800 84px Arial, sans-serif'; dg.textAlign = 'center'; dg.textBaseline = 'middle'; dg.fillStyle = '#e9e6dc'; dg.fillText('RUM A/T', 256, 66);
  const dt = new THREE.CanvasTexture(dc); dt.colorSpace = THREE.SRGBColorSpace; dt.anisotropy = 8; const decalMat = Mt({ map: dt, alphaTest: .5, roughness: .8 });
  const wheels = [0, 1, 2, 3].map(i => {
    const sg = i % 2 ? -1 : 1, hub = new THREE.Group(), spin = new THREE.Group(); hub.add(spin); root.add(hub);
    put(tyre(s), M.rubber);
    const lat = (pts, m, n = 48) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), n); g.rotateZ(-Math.PI / 2 * sg); put(g, m); };
    lat([[rr * .93, -w * .44], [rr * 1.02, -w * .46], [rr * .92, -w * .36], [rr * .88, 0], [rr * .9, w * .34], [rr * 1.03, w * .45], [rr * 1.04, w * .475], [rr * .96, w * .47], [rr * .9, w * .36], [rr * .87, 0]], M.rim, 56);
    lat([[0, w * .32], [rr * .17, w * .32], [rr * .22, w * .27], [rr * .24, w * .1]], M.rim, 24);
    lat([[0, w * .345], [rr * .09, w * .34], [rr * .11, w * .31]], M.black, 16);
    for (let k = 0; k < 6; k++) { const sh = new THREE.Shape(), a = rr * .16, b = rr * .97; sh.moveTo(a, -rr * .12); sh.lineTo(b, -rr * .15); sh.lineTo(b, rr * .15); sh.lineTo(a, rr * .12);
      const g = new THREE.ExtrudeGeometry(sh, { depth: .022, bevelEnabled: true, bevelSize: .007, bevelThickness: .008, bevelSegments: 2 });
      { const p = g.attributes.position; for (let q = 0; q < p.count; q++) p.setZ(q, p.getZ(q) + w * .25 + .035 * ((p.getX(q) / rr) ** 2) - .01); g.computeVertexNormals(); }
      g.rotateZ(k / 6 * 6.2832); g.rotateY(sg * Math.PI / 2); put(g, M.rim); }
    for (let k = 0; k < 20; k++) { const a = k / 20 * 6.2832, g = new THREE.CylinderGeometry(.008, .008, .014, 6); g.rotateZ(Math.PI / 2); g.translate(sg * w * .48, Math.cos(a) * rr * .99, Math.sin(a) * rr * .99); put(g, M.steel); }
    for (let k = 0; k < 5; k++) { const a = k / 5 * 6.2832, g = new THREE.CylinderGeometry(.009, .009, .02, 6); g.rotateZ(Math.PI / 2); g.translate(sg * w * .33, Math.cos(a) * rr * .16, Math.sin(a) * rr * .16); put(g, M.steel); }
    { const d = new THREE.CylinderGeometry(rr * .62, rr * .62, .03, 40); d.rotateZ(Math.PI / 2); d.translate(sg * w * .05, 0, 0); put(d, M.disc); }
    rb(.08, .12, .1, .015, sg * w * .05, rr * .58, 0, M.cal);
    const dec = new THREE.Mesh(new THREE.PlaneGeometry(.24, .06), decalMat); dec.rotation.y = sg * Math.PI / 2; dec.position.set(sg * (s.tw / 2 + .004), s.R * .72, 0); spin.add(dec);
    flush(spin);
    return { hub, spin, sg };
  });

  const head = new THREE.Object3D(); head.position.set(0, s.lamp.y[0] - s.com, B.z1 + .1); root.add(head);
  const sus = { arms: new THREE.InstancedMesh(new THREE.CylinderGeometry(.016, .016, 1, 8).translate(0, .5, 0), M.black, 12), coils: new THREE.InstancedMesh(coilGeometry(.052, .011, 7), M.cal, 4) };
  sus.arms.frustumCulled = sus.coils.frustumCulled = false; root.add(sus.arms, sus.coils);
  const eye = new THREE.Vector3(s.eye[0], s.eye[1] - s.com, s.eye[2]);   // driver's eye, root space (left-hand drive)
  return { root, body, wheels, spec: s, mats: M, u: uD, head, sus, steering, eye, interior };
}
export function buildCar(s) { return s.name === 'Rimal' ? buildPickup(s) : buildLegacy(s); }
function tyre(s) {
  const R = s.R, w = s.tw / 2, rr = R * (s.name === 'Rimal' ? .60 : s.name === 'Ghada' ? .64 : .73), k = R - rr, L = s.name === 'Rimal' ? .022 : .011, P = [[rr * .97, -w * .9], [rr + k * .12, -w * 1.0], [rr + k * .45, -w * 1.09], [rr + k * .76, -w * 1.04], [R - L - k * .06, -w * .88], [R - L, -w * .66], [R - L * .7, 0]], pts = [...P, ...P.slice(0, -1).reverse().map(p => [p[0], -p[1]])], cv = new THREE.SplineCurve(pts.map(p => new THREE.Vector2(...p)));
  const g = [new THREE.LatheGeometry(cv.getPoints(34), 48)], n = s.name === 'Rimal' ? 30 : 40, st = 6.2832 / n, rows = s.name === 'Samum' ? [[-.74, .30], [-.27, .34], [.27, .34], [.74, .30]] : [[-.80, .42], [-.24, .40], [.24, .40], [.80, .42]];
  for (let i = 0; i < n; i++) for (const [j, [x, ww]] of rows.entries()) { const b = new THREE.BoxGeometry(L * 2.2, w * ww, R * st * .62); b.rotateX((j < 2 ? 1 : -1) * .42); b.translate(R - L * 1.05 - (Math.abs(x) > .5 ? L * .55 : 0), w * x, 0); b.rotateY((i + (j % 2) * .5) * st); g.push(b); }
  const o = mergeGeometries(g.map(a => a.toNonIndexed())); o.rotateZ(-Math.PI / 2); return o;
}
// put the model where the physics says the car is
const up = new THREE.Vector3(), v = new THREE.Vector3(), q = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _m = new THREE.Matrix4(), _Y = new THREE.Vector3(0, 1, 0);
// stretch a unit member (base at 0, tip at 1 on Y) from a to b
function strut(mesh, i, a, b) { _d.subVectors(b, a); const L = Math.max(_d.length(), 1e-4); _d.multiplyScalar(1 / L); _q.setFromUnitVectors(_Y, _d); _s.set(1, L, 1); mesh.setMatrixAt(i, _m.compose(a, _q, _s)); }
function suspension(m) {
  const S = m.spec, { arms, coils } = m.sus; m.wheels.forEach((k, i) => {
    const h = k.hub.position, sg = Math.sign(h.x) || 1, z = h.z, yLow = S.R - S.com, yUp = yLow + .22, px = sg * S.track * .46;   // chassis pivots fixed in root space
    strut(arms, i * 3, _a.set(h.x, h.y - .07, z), _b.set(px, yLow, z + .30));
    strut(arms, i * 3 + 1, _a.set(h.x, h.y - .07, z), _b.set(px, yLow, z - .30));
    strut(arms, i * 3 + 2, _a.set(h.x, h.y + .20, z), _b.set(sg * S.track * .5, yUp, z));
    strut(coils, i, _a.set(h.x * .9, h.y - .02, z + .08), _b.set(sg * S.track * .56, yUp + .14, z + .09));
  });
  arms.instanceMatrix.needsUpdate = true; coils.instanceMatrix.needsUpdate = true;
}
export function poseCar(m, c) {
  m.root.position.copy(c.p); m.root.quaternion.copy(c.q);
  c.wheels.forEach((w, i) => { const k = m.wheels[i]; k.hub.position.set(w.x, c.s.hub - c.s.rest + w.comp - (w.on ? Math.min(.05, w.sink * .5) : 0), w.z); k.hub.rotation.y = w.st; k.spin.rotation.x = w.spin % 6.2832; });
  suspension(m);
  if (m.steering) { let f = m.wheels[0]; for (const k of m.wheels) if (k.hub.position.z > f.hub.position.z) f = k; m.steering.rotation.z = -f.hub.rotation.y * 4; }
}
