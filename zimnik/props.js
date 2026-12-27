// Props for the endless taiga track. Every site type is built once in local coordinates (origin at the
// centre, y=0 is the flat ground) and placed by slot: place(k, siteAt(k)) / release(k). Each site is merged into
// one mesh per material group (wood, paint, stone, metal, snow, cloth, lamp, win), so a placed site costs about
// eight draw calls. Roadside objects (marker posts, poles with wires, signs, drums) come from a pool of
// instanced meshes that follows trackX(z) within 250 m of the car, rewriting a few slots per frame.
// Colliders are {x,z,r,y1} in world metres.
import * as THREE from 'three';
import * as W from './world.js';

const heightAt = W.heightAt ?? (() => 0);
const patch = W.patch ?? (m => m);
const TRX = W.trackX ?? (() => 0), TRD = W.trackDir ?? (() => 0), WATER = W.WATER ?? 3;
const SKYU = W.U ?? {};
const NIGHT = { value: 0 };   // 1 at night: rooms behind windows light up, lamps go HDR
const LOGR = .19, LOGSTEP = .36, WIN = 250;

/* ---------- interior mapping for windows ----------
   Each pane is a thin glass box. Its vertices carry the pane centre (aKey) and half size (aSz), so the
   fragment shader ray-traces a box room behind the glass in the pane's own tangent space. No extra geometry. */
const WIN_VS = /* glsl */`
attribute vec3 aKey; attribute vec2 aSz;
varying vec3 vKey; varying vec2 vSz; varying vec3 vIW; varying vec3 vIN;`;
const WIN_VS_MAIN = 'vKey=aKey; vSz=aSz; vIW=(modelMatrix*vec4(transformed,1.)).xyz; vIN=normalize((modelMatrix*vec4(objectNormal,0.)).xyz);';
const WIN_FS = /* glsl */`
uniform vec3 uIZen,uIHor,uIGlow,uISun; uniform float uINight;
varying vec3 vKey; varying vec2 vSz; varying vec3 vIW; varying vec3 vIN;
float wh(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
const float RW=1.7, RB=-1.3, RT=1.3, RD=2.9;   // room half width, floor, ceiling, depth (m, from the glass)
// o: point on the glass (u,v); d: view ray in room axes; sd: room seeds; lit: 0/1 lamp on
vec3 room(vec2 o, vec3 d, vec3 sd, float lit){
  d=vec3(abs(d.x)<1e-3?1e-3:d.x, abs(d.y)<1e-3?1e-3:d.y, max(d.z,1e-3));
  float sx=d.x>0.?(RW-o.x)/d.x:(-RW-o.x)/d.x, sy=d.y>0.?(RT-o.y)/d.y:(RB-o.y)/d.y, sz=RD/d.z;
  float s=min(sz,min(sx,sy));
  vec3 q=vec3(o,0.)+s*d;
  vec3 wall=sd.x<.25?vec3(.42,.3,.2):sd.x<.5?vec3(.55,.45,.34):sd.x<.75?vec3(.36,.27,.18):vec3(.62,.58,.5);
  vec3 cush=sd.z<.33?vec3(.6,.15,.1):sd.z<.66?vec3(.8,.6,.25):vec3(.2,.45,.4);
  vec3 floorC=vec3(.3,.18,.1);
  vec3 L=vec3((sd.y-.5)*.6,RT-.5,1.4);
  float zc=.22/d.z; vec2 pc=o+d.xy*zc;   // curtain beside the glass
  if(sd.z>.5&&abs(pc.x)>.45&&abs(pc.x)<.9&&pc.y>RB&&pc.y<RT) return vec3(.5,.14,.1)*(.7+.3*sin(pc.x*38.));
  vec3 alb=wall;
  if(s==sz){   // back wall: icon corner (gold frame, red icon) and a brick stove with a lit mouth
    if(abs(q.x+.9)<.34&&q.y>RB+1.1&&q.y<RB+2.3) alb=(abs(q.x+.9)<.26&&q.y>RB+1.2&&q.y<RB+2.2)?vec3(.5,.12,.08):vec3(.85,.62,.22);
    if(abs(q.x-1.05)<.42&&q.y<RB+1.2){
      if(abs(q.x-1.05)<.22&&q.y>RB+.35&&q.y<RB+.75) return vec3(3.,1.1,.35)*lit+vec3(.03,.02,.02);
      alb=vec3(.4,.26,.2);
    }
  } else if(s==sx){   // side wall with a cushioned bench
    if(q.y<RB+.45&&q.z>.2&&q.z<1.6) alb=cush; else if(q.y<RB+.1) alb*=.6;
  } else if(d.y<0.){  // floor: rug and table
    alb=floorC;
    if(abs(q.x)<.9&&q.z>.7&&q.z<2.2){
      vec2 t=vec2((q.x+.9)/1.8,(q.z-.7)/1.5); float e=min(min(t.x,1.-t.x),min(t.y,1.-t.y)), dm=abs(t.x-.5)+abs(t.y-.5);
      vec3 rc=sd.y<.5?vec3(.5,.13,.07):vec3(.12,.2,.38);
      alb=e<.06?vec3(.8,.62,.3):dm<.2?vec3(.85,.7,.45):dm<.38?rc:vec3(.35,.12,.08);
    }
    if(abs(q.x+.1)<.35&&abs(q.z-1.6)<.3) alb=vec3(.5,.34,.2);
  } else {
    alb=wall*.9;   // ceiling
    if(length(q.xz-L.xz)<.14&&lit>0.) return vec3(7.,4.2,1.8)*lit;
  }
  float ld=dot(q-L,q-L);
  vec3 lampI=vec3(1.,.58,.28)*(3.2/(1.+1.6*ld))*lit;
  vec3 amb=mix(uIHor*(.15+.3*exp(-q.z*.7)),vec3(.012,.014,.03),uINight);
  return alb*(amb+lampI);
}`;
const WIN_FS_MAIN = /* glsl */`{
  vec3 n=normalize(vIN);
  vec3 uu=normalize(cross(vec3(0.,1.,0.),n)), vv=cross(n,uu);
  vec3 D=normalize(vIW-cameraPosition);
  vec3 rel=vIW-vKey;
  float pu=dot(rel,uu), pv=dot(rel,vv), dn=max(-dot(D,n),.05);
  vec3 sd=vec3(wh(vKey),wh(vKey+vec3(7.1,3.3,5.7)),wh(vKey+vec3(1.9,8.3,4.1)));
  float lit=step(wh(vKey+vec3(2.7,9.1,6.3)),.7)*uINight;   // about 70% of rooms are lit at night
  vec3 inter=room(vec2(pu,pv),vec3(dot(D,uu),dot(D,vv),dn),sd,lit);
  float F=.04+.96*pow(1.-clamp(dn,0.,1.),5.);
  vec3 R=reflect(D,n); float up=max(R.y,0.);
  vec3 skyR=mix(uIHor,uIZen,1.-exp(-up*3.6))+uIGlow*(.34*pow(max(dot(R,uISun),0.),5.)*exp(-up*2.4));
  vec3 col=inter*(1.-F)+skyR*F;
  col*=1.-.18*step(.55,wh(floor(vIW*1.7)));
  float fr=max(max(step(vSz.x-.07,abs(pu)),step(vSz.y-.07,abs(pv))),1.-step(.03,abs(pu)));
  col=mix(col,outgoingLight*.9+vec3(.02),fr);
  gl_FragColor=vec4(col,1.);
}`;
const WIN_EDITS = [
  ['vertexShader', 'common', WIN_VS, 'before'],
  ['vertexShader', 'worldpos_vertex', WIN_VS_MAIN, 'after'],
  ['fragmentShader', 'common', WIN_FS, 'before'],
  ['fragmentShader', 'opaque_fragment', WIN_FS_MAIN, 'replace'],
];

/* ---------- small helpers ---------- */
const H = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const MX = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function hf(i, j, px, py) {   // tileable hash
  i = ((i % px) + px) % px; j = ((j % py) + py) % py;
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vn(x, y, px, py) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hf(i, j, px, py), b = hf(i + 1, j, px, py), c = hf(i, j + 1, px, py), d = hf(i + 1, j + 1, px, py);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, px, py, oct = 4) { let s = 0, a = .5, n = 0; for (let k = 0; k < oct; k++) { s += a * vn(x, y, px, py); n += a; a *= .5; x *= 2; y *= 2; px *= 2; py *= 2; } return s / n; }
const len3 = a => Math.hypot(a[0], a[1], a[2]);
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = a => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mod = (n, m) => ((n % m) + m) % m;

/* ---------- procedural textures: colour, normal from height, roughness ---------- */
// fn(u,v) -> [r,g,b (0..255), height (0..1), roughness (0..1)]; tileable, one repeat per metre
function tex(arr, w, h, srgb) {
  const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
function bake(w, h, fn, k = 3) {
  const S = new Float32Array(w * h * 5);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const s = fn((i + .5) / w, (j + .5) / h), o = (j * w + i) * 5; for (let c = 0; c < 5; c++) S[o + c] = s[c]; }
  const C = new Uint8Array(w * h * 4), Nm = new Uint8Array(w * h * 4), R = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i, q = o * 4;
    const hl = S[(j * w + (i + w - 1) % w) * 5 + 3], hr = S[(j * w + (i + 1) % w) * 5 + 3];
    const hd = S[(((j + h - 1) % h) * w + i) * 5 + 3], hu = S[(((j + 1) % h) * w + i) * 5 + 3];
    const dx = (hl - hr) * k, dy = (hd - hu) * k, L = Math.hypot(dx, dy, 1);
    C[q] = S[o * 5]; C[q + 1] = S[o * 5 + 1]; C[q + 2] = S[o * 5 + 2]; C[q + 3] = 255;
    Nm[q] = (dx / L * .5 + .5) * 255; Nm[q + 1] = (dy / L * .5 + .5) * 255; Nm[q + 2] = (1 / L * .5 + .5) * 255; Nm[q + 3] = 255;
    R[q] = R[q + 1] = R[q + 2] = S[o * 5 + 4] * 255; R[q + 3] = 255;
  }
  return { map: tex(C, w, h, true), normal: tex(Nm, w, h, false), rough: tex(R, w, h, false) };
}
const TX = {
  plank: (u, v) => {   // boards run along v, with seams, grain and knots
    const b = Math.floor(u * 4), fu = u * 4 - b, seam = Math.min(fu, 1 - fu) < .04, tint = hf(b, 3, 4, 4), g = vn(u * 64, v * 3, 64, 3);
    const kx = .3 + .4 * hf(b, 1, 4, 4), kv = hf(b, 2, 4, 4), kd = Math.hypot((fu - kx) * 6, (v - kv) * 1.5);
    let c = MX(H('#9a8567'), H('#65503a'), tint * .6 + .4 * g);
    if (kd < .3) c = H('#3a2a1c');
    if (seam) c = H('#2a2016');
    return [c[0], c[1], c[2], seam ? 0 : .5 + .5 * g, .8 + .15 * g];
  },
  paint: (u, v) => {   // white base so the vertex tint shows; chipped patches show the wood
    const wear = fbm(u * 4, v * 4, 4, 4, 3), c = wear > .58 ? MX(H('#f0ece0'), H('#7d6a52'), .6) : H('#ffffff');
    return [c[0], c[1], c[2], .5 + .5 * wear, .5 + .4 * wear];
  },
  stone: (u, v) => {   // fieldstone courses
    const row = Math.floor(v * 7), off = (row % 2) * .5, col = Math.floor(u * 4 + off), fu = (u * 4 + off) % 1, fv = (v * 7) % 1;
    const edge = fu < .04 || fv < .06, t = hf(col, row, 4, 7), c = MX(MX(H('#8f8c84'), H('#5f5c56'), t), H('#3d3b38'), .3 * vn(u * 8, v * 8, 8, 8));
    return [c[0], c[1], c[2], edge ? .1 : .5 + .4 * t, .95];
  },
  iron: (u, v) => {    // rusted sheet metal
    const r = fbm(u * 6, v * 6, 6, 6, 4), rust = Math.min(1, Math.max(0, (r - .45) * 3));
    const c = MX(MX(H('#6a6862'), H('#3a3936'), vn(u * 64, v * 64, 64, 64)), H('#8b4a24'), rust * .8);
    return [c[0], c[1], c[2], .5 + .5 * rust, .6 + .3 * rust];
  },
  snow: (u, v) => { const n = fbm(u * 8, v * 8, 8, 8, 3), c = MX(H('#f8fbff'), H('#cdd9e4'), n); return [c[0], c[1], c[2], n, .9]; },
  cloth: (u, v) => { const w = ((Math.floor(u * 64) + Math.floor(v * 64)) & 1) ? .93 : 1, n = vn(u * 16, v * 16, 16, 16), c = MX(H('#b9b08a'), H('#8f8866'), .3 * n); return [c[0] * w, c[1] * w, c[2] * w, .5 + .1 * n, 1]; },
};
function ctxTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
function signTex(ru, en) {
  return ctxTex(512, 192, (g, w, h) => {
    g.fillStyle = '#1d4f7a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#eef2f5'; g.lineWidth = 12; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#eef2f5'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 60px sans-serif'; g.fillText(ru, w / 2, h * .38);
    g.font = 'bold 46px sans-serif'; g.fillText(en, w / 2, h * .74);
  });
}
// the materials: four textured PBR groups use vertex colour, so one merged mesh holds many colours
function makeMaterials() {
  const T = {};
  for (const k of ['plank', 'paint', 'stone', 'iron', 'snow', 'cloth']) T[k] = bake(256, 256, TX[k]);
  const std = o => patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...o }), 'props-std', []);
  const mat = (set, o = {}) => std({ map: set.map, normalMap: set.normal, normalScale: new THREE.Vector2(.8, .8), roughnessMap: set.rough, roughness: 1, vertexColors: true, ...o });
  return {
    wood: mat(T.plank), paint: mat(T.paint), stone: mat(T.stone), metal: mat(T.iron, { metalness: .3 }),
    snow: mat(T.snow), cloth: mat(T.cloth),
    lamp: new THREE.MeshBasicMaterial({ color: 0xffc070 }),
    water: std({ color: 0x1d3a44, roughness: .1, metalness: .2 }),
    win: patch(new THREE.MeshStandardMaterial({ color: 0x20262c, roughness: .3 }), 'props-win', WIN_EDITS,
      { uIZen: SKYU.uZen, uIHor: SKYU.uHor, uIGlow: SKYU.uGlow, uISun: SKYU.uSun, uINight: NIGHT }),
    sign1: std({ map: signTex('Ледяная Заимка', 'Ice Homestead'), roughness: .6 }),
    sign2: std({ map: signTex('Кривой Яр', 'Crooked Gully'), roughness: .6 }),
  };
}

/* ---------- geometry ---------- */
const I4 = new THREE.Matrix4();
function tm(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
}
const mul = (a, b) => new THREE.Matrix4().multiplyMatrices(a, b);
const cyl = (rt, rb, h, s) => new THREE.CylinderGeometry(rt, rb, h, s, 1);
const sph = (r, w, h) => new THREE.SphereGeometry(r, w, h);
const cone = (r, h, s) => new THREE.ConeGeometry(r, h, s, 1);
const tor = (r, t, a, b) => new THREE.TorusGeometry(r, t, a, b);
// rounded-edge box: cross-section w x h with corner radius r, extruded along z and centred
const BG = new Map();
function roundRect(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
}
const BXG = new Map();
const boxG = (w, h, d) => { const k = [w, h, d].map(v => v.toFixed(3)).join(); let g = BXG.get(k); if (!g) { g = new THREE.BoxGeometry(w, h, d); BXG.set(k, g); } return g; };
function beamG(w, h, L, r = .03) {
  const k = [w, h, L, r].map(v => v.toFixed(3)).join(); let g = BG.get(k);
  if (!g) { g = new THREE.ExtrudeGeometry(roundRect(w, h, Math.min(r, w / 2 - .005, h / 2 - .005)), { depth: L, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -L / 2); BG.set(k, g); }
  return g;
}
// geometry with a colour attribute (for InstancedMesh prototypes under vertex-colour materials)
function withColor(g) { if (!g.attributes.color) { const n = g.attributes.position.count, c = new Float32Array(n * 3).fill(1); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); } return g; }
// seeded random numbers for the placement of details
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// one site (or pool piece): geometry accumulated per material group, colour per vertex
const GROUP = {   // key -> [material group, colour]
  log: ['wood', 0xb08a5c], plank: ['wood', 0xc9b596], plankNew: ['wood', 0xffe3b5], shingle: ['wood', 0xa89c8a],
  board: ['wood', 0xffe3b5], deckBoard: ['wood', 0xc9b596], jboard: ['wood', 0xc9b596], picket: ['wood', 0xd8c8a8], wood: ['wood', 0xb08a5c],
  stone: ['stone', 0xb9b6ae], iron: ['metal', 0x9a9a94], steel: ['metal', 0xb9bec4], wire: ['metal', 0x2c2e30], net: ['metal', 0x3e3d36],
  glass: ['metal', 0x22323a], rubber: ['metal', 0x1c1c1e], oil: ['metal', 0x5d6b4e], sign1: ['metal', 0xffffff],
  pWhite: ['paint', 0xe3dfd0], pRed: ['paint', 0x9a2e25], pBlue: ['paint', 0x2f5f86], pGreen: ['paint', 0x3b6a4a],
  pOchre: ['paint', 0xb88a4c], pTeal: ['paint', 0x3f7f78], dome: ['paint', 0x3f8a76],
  snow: ['snow', 0xffffff], ice: ['snow', 0xc3e8f5],
  canvas: ['cloth', 0xd8ceaa], rope: ['cloth', 0x9c8553], hay: ['cloth', 0xc9a056], sawdust: ['cloth', 0xcaa66e], ember: ['lamp', 0xff6619],
  lamp: ['lamp', 0xffffff], dust: ['cloth', 0xcaa66e],
};
function part(ch, key, g, O, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) { ch.add(key, g, mul(O, tm(x, y, z, rx, ry, rz, sx, sy, sz))); }
// bevelled block w x h x d centred at (x,y,z) in O, turned by ry about y
const blk = (ch, key, O, x, y, z, w, h, d, ry = 0) => part(ch, key, beamG(w, h, d), O, x, y, z, 0, ry, 0);
// tapered cylinder from a to b (object-local points)
function tube(ch, key, O, a, b, ra, rb, sides) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length(); if (L < 1e-4) return;
  const M = new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1));
  ch.add(key, new THREE.CylinderGeometry(rb, ra, L, sides, 1), mul(O, M));
}
// single triangle with corners in O-local coordinates (double sided)
function triO(ch, key, O, a, b, c) {
  const P = p => { const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(O); return [v.x, v.y, v.z]; };
  ch.tri(key, P(a), P(b), P(c));
}
// world-space point of an O-local point
const wpt = (O, x, y, z) => { const v = new THREE.Vector3(x, y, z).applyMatrix4(O); return { x: v.x, y: v.y, z: v.z }; };
// parametric sheet f(u,v) -> [x,y,z], uv in metres (lu x lv)
function sheet(ch, key, O, nu, nv, lu, lv, fn) {
  const P = [], U = [], I = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv, p = fn(u, v); P.push(p[0], p[1], p[2]); U.push(u * lu, v * lv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; I.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I); g.computeVertexNormals(); ch.add(key, g, O);
}
// snow lying on a surface: base(u,v) and its normal nrm(u,v). Thick in the middle, rolled over at every edge
// (radius R), so it reads as soft snow. wrapU: the sheet closes around u (no edge there).
function snowOn(ch, O, base, nrm, lu, lv, T, R, nu, nv, wrapU = false) {
  sheet(ch, 'snow', O, nu, nv, lu, lv, (u, v) => {
    const eu = wrapU ? Infinity : Math.min(u, 1 - u) * lu, e = Math.min(eu, Math.min(v, 1 - v) * lv), f = Math.min(e / R, 1);
    const s = T * Math.sqrt(1 - (1 - f) * (1 - f)) + .012, b = base(u, v), n = nrm(u, v);
    return [b[0] + n[0] * s, b[1] + n[1] * s, b[2] + n[2] * s];
  });
}
const flatSnow = (ch, O, w, d, y, T = .1, R = .12) => snowOn(ch, O, (u, v) => [(u - .5) * w, y, (v - .5) * d], () => [0, 1, 0], w, d, T, R, 6, 6);
// a plane between four corners (bilinear); ref is a point inside the building, for the outward normal
function quad(ch, O, c00, c10, c01, c11, ref, key = 'shingle', T = 0, R = .25, Q = 1) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const du = sub(c10, c00), dv = sub(c01, c00);
  let n = norm3(cross3(du, dv));
  const mid = [0, 1, 2].map(i => (c00[i] + c10[i] + c01[i] + c11[i]) / 4);
  if (n[0] * (mid[0] - ref[0]) + n[1] * (mid[1] - ref[1]) + n[2] * (mid[2] - ref[2]) < 0) n = n.map(x => -x);
  const lu = (len3(du) + len3(sub(c11, c01))) / 2, lv = (len3(dv) + len3(sub(c11, c10))) / 2;
  const pt = (u, v) => lerp(lerp(c00, c10, u), lerp(c01, c11, u), v);
  const nu = Q ? 12 : 8, nv = Q ? 6 : 4;
  sheet(ch, key, O, nu, nv, lu, lv, pt);
  if (T) snowOn(ch, O, pt, () => n, lu, lv, T, R, nu, nv);
}
// icicles hang from an eave line
function icicles(ch, O, x0, x1, y, z, n, Lmin = .22, Lvar = .4) {
  for (let i = 0; i < n; i++) {
    const x = x0 + (x1 - x0) * (i + .5) / n, L = Lmin + Lvar * ((i * 37) % 7) / 6;
    tube(ch, 'ice', O, [x, y, z], [x, y - L, z], .03, .004, 5);
  }
}
class Chunk {
  constructor() { this.geo = new Map(); }
  acc(grp) { let a = this.geo.get(grp); if (!a) this.geo.set(grp, a = { p: [], n: [], uv: [], i: [], k: [], c: [], v: 0 }); return a; }
  add(key, g, M, col) { const gc = GROUP[key] ?? ['wood', 0xffffff]; addGeo(this.acc(gc[0]), g, M, null, col ?? gc[1]); }
  paneAdd(key, g, M, kv) { addGeo(this.acc('win'), g, M, kv, 0xffffff); }
  tri(key, a, b, c) {
    const gc = GROUP[key] ?? ['wood', 0xffffff], A = this.acc(gc[0]), e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = norm3(cross3(e1, e2)), col = new THREE.Color(gc[1]);
    for (const p of [a, b, c]) { A.p.push(p[0], p[1], p[2]); A.n.push(n[0], n[1], n[2]); A.c.push(col.r, col.g, col.b); }
    A.uv.push(0, 0, 1, 0, 0, 1); A.i.push(A.v, A.v + 1, A.v + 2); A.v += 3;
  }
  // a prototype geometry merged into the site: transform M, colour from the key (or the given one)
  push(key, _unused, g, M, col) { this.add(key, g, M, col); }
}
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3(), _c = new THREE.Color();
function addGeo(a, g, M, kv, colHex) {
  const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, nm = _nm.getNormalMatrix(M), base = a.v, n = P.count;
  _c.setHex(colHex);
  for (let k = 0; k < n; k++) {
    _v.fromBufferAttribute(P, k).applyMatrix4(M); a.p.push(_v.x, _v.y, _v.z);
    _n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize(); a.n.push(_n.x, _n.y, _n.z);
    a.uv.push(U ? U.getX(k) : 0, U ? U.getY(k) : 0);
    a.c.push(_c.r, _c.g, _c.b);
    if (kv) a.k.push(...kv);   // pane centre xyz and half size xy, for interior mapping
  }
  const I = g.index;
  if (I) for (let k = 0; k < I.count; k++) a.i.push(base + I.getX(k)); else for (let k = 0; k < n; k++) a.i.push(base + k);
  a.v += n;
}
function toGeo(a) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(a.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(a.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(a.c, 3));
  g.setIndex(new THREE.Uint32BufferAttribute(a.i, 1));
  if (a.k.length) {
    const kc = [], ks = [];
    for (let k = 0; k < a.k.length; k += 5) { kc.push(a.k[k], a.k[k + 1], a.k[k + 2]); ks.push(a.k[k + 3], a.k[k + 4]); }
    g.setAttribute('aKey', new THREE.Float32BufferAttribute(kc, 3)); g.setAttribute('aSz', new THREE.Float32BufferAttribute(ks, 2));
  }
  return g;
}
// one mesh per material group; returns the triangle count
function emit(cx, ch, parent) {
  let tris = 0;
  for (const [grp, a] of ch.geo) {
    if (!a.i.length) continue;
    const m = new THREE.Mesh(toGeo(a), cx.MAT[grp]); m.name = grp; parent.add(m); tris += a.i.length / 3;
  }
  return tris;
}

/* ---------- local frame: sites are built at the origin on flat ground ---------- */
function frame() {
  return {
    X: (lx) => lx, Z: (lx, lz) => lz,
    at: (lx, lz, rot = 0, ly = 0) => tm(lx, ly, lz, 0, rot, 0),
    atY: (lx, lz, y, rot = 0) => tm(lx, y, lz, 0, rot, 0),
    W: (lx, lz, y) => [lx, y, lz],
  };
}
// the same frame for the function signatures that take a site
const frameOf = () => frame();
// resample a polyline every `step` metres
function resample(pts, step) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const out = []; let k = 0;
  for (let d = 0; d <= L[L.length - 1]; d += step) {
    while (k < L.length - 2 && L[k + 1] < d) k++;
    const a = pts[k], b = pts[k + 1], span = (L[k + 1] - L[k]) || 1, t = (d - L[k]) / span;
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z), s: d });
  }
  return out;
}

/* ---------- windows, log walls and roofs ---------- */
// window pane on a wall: outer face along local +z, turned by ry about y
function pane(ch, O, x, y, z, ry, w, h) {
  const M = mul(O, tm(x, y, z, 0, ry, 0)), c = new THREE.Vector3().applyMatrix4(M);
  ch.paneAdd('win', boxG(w, h, .06), M, [c.x, c.y, c.z, w / 2, h / 2]);
}
// carved and painted surround: architrave, cornice, pediment with a painted sun, sill with snow
function winFrame(ch, O, x, y, z, ry, w, h, pk) {
  const M = mul(O, tm(x, y, z, 0, ry, 0));
  part(ch, pk, boxG(.1, h + .1, .09), M, -(w / 2 + .05), 0, .045);
  part(ch, pk, boxG(.1, h + .1, .09), M, w / 2 + .05, 0, .045);
  part(ch, pk, boxG(w + .22, .1, .09), M, 0, h / 2 + .05, .045);
  part(ch, pk, boxG(w + .36, .06, .14), M, 0, h / 2 + .13, .06);
  const ped = new THREE.Shape(); ped.moveTo(-(w + .4) / 2, 0); ped.lineTo((w + .4) / 2, 0); ped.lineTo(0, .32); ped.closePath();
  part(ch, pk, new THREE.ExtrudeGeometry(ped, { depth: .05, bevelEnabled: false, curveSegments: 2 }).translate(0, 0, -.025), M, 0, h / 2 + .16, .07);
  part(ch, pk, sph(.05, 6, 4), M, 0, h / 2 + .24, .1);
  blk(ch, pk, M, 0, -h / 2 - .06, .1, w + .3, .08, .24);
  snowOn(ch, M, (u, v) => [(u - .5) * (w + .3), -h / 2 - .01, .1 + (v - .5) * .24], () => [0, 1, 0], w + .3, .24, .03, .03, 3, 2);
}
// notched log walls: even layers run past the front and back, odd layers past the sides, so the corners
// interlock. gF: [x0,x1,y0,y1] on the front wall; gS: [z0,z1,y0,y1] on both sides. Returns the wall top.
function runs(a0, a1, gaps, y) {
  let segs = [[a0, a1]];
  for (const g of gaps) {
    if (y + LOGR < g[2] || y - LOGR > g[3]) continue;
    const out = [];
    for (const [s0, s1] of segs) {
      if (g[1] <= s0 || g[0] >= s1) out.push([s0, s1]);
      else { if (g[0] > s0) out.push([s0, g[0]]); if (g[1] < s1) out.push([g[1], s1]); }
    }
    segs = out;
  }
  return segs.filter(([s0, s1]) => s1 - s0 > .12);
}
function logWalls(cx, ch, O, w, d, FL, H, gF = [], gS = []) {
  const S = cx.Q ? 10 : 7, n = Math.max(2, Math.round((H - .3) / LOGSTEP));
  let top = FL;
  for (let k = 0; k < n; k++) {
    const y = FL + LOGR + .01 + k * LOGSTEP, odd = k % 2 === 1;
    top = y + LOGR;
    for (const sz of [-1, 1]) {
      const zc = sz * (d / 2 - LOGR), span = odd ? [-(w / 2 - .38), w / 2 - .38] : [-(w / 2 + .3), w / 2 + .3];
      for (const [a, b] of runs(span[0], span[1], sz > 0 ? gF : [], y)) tube(ch, 'log', O, [a, y, zc], [b, y, zc], LOGR, LOGR, S);
    }
    for (const sx of [-1, 1]) {
      const xc = sx * (w / 2 - LOGR), span = odd ? [-(d / 2 + .3), d / 2 + .3] : [-(d / 2 - .38), d / 2 - .38];
      for (const [a, b] of runs(span[0], span[1], gS, y)) tube(ch, 'log', O, [xc, y, a], [xc, y, b], LOGR, LOGR, S);
    }
  }
  return top;
}
// gable roof, ridge along x: two planes with snow and icicles; ends: boarded triangles
function gable(cx, ch, O, w, d, hE, hR, ov, T, ends = true) {
  const a = d / 2 + ov, lu = w + 2 * ov, ref = [0, hE - 1, 0];
  for (const sz of [-1, 1]) {
    quad(ch, O, [-lu / 2, hE, sz * a], [lu / 2, hE, sz * a], [-lu / 2, hR, 0], [lu / 2, hR, 0], ref, 'shingle', T, .25, cx.Q);
    icicles(ch, O, -lu / 2 + .3, lu / 2 - .3, hE - .05, sz * (a - .05), Math.max(2, Math.round(lu / .8)));
  }
  if (ends) for (const sx of [-1, 1]) triO(ch, 'plank', O, [sx * (w / 2 + .02), hE - .05, -d / 2], [sx * (w / 2 + .02), hE - .05, d / 2], [sx * (w / 2 + .02), hR, 0]);
}
// log house: plinth, notched walls, door and windows cut into the walls, gable roof, stone chimney
function logHouse(cx, ch, O, o) {
  const { w, d, H, pk = 'pWhite', door = null, wins = [], sideWin = false, rise = 1.9, ov = .6, chim = null } = o, FL = .35;
  blk(ch, 'stone', O, 0, FL / 2, 0, w + .25, FL, d + .25);
  const gF = [], gS = [];
  if (door !== null) gF.push([door - .45, door + .45, FL, FL + 1.95]);
  for (const x of wins) gF.push([x - .42, x + .42, FL + .8, FL + 1.7]);
  if (sideWin) gS.push([-.42, .42, FL + .8, FL + 1.7]);
  const top = logWalls(cx, ch, O, w, d, FL, H, gF, gS);
  const hE = top + .04, hR = hE + rise;
  gable(cx, ch, O, w, d, hE, hR, ov, .24);
  for (const x of wins) { pane(ch, O, x, FL + 1.25, d / 2 - .12, 0, .8, .9); winFrame(ch, O, x, FL + 1.25, d / 2, 0, .8, .9, pk); }
  if (sideWin) for (const sx of [-1, 1]) { pane(ch, O, sx * (w / 2 - .12), FL + 1.25, 0, sx * Math.PI / 2, .8, .9); winFrame(ch, O, sx * w / 2, FL + 1.25, 0, sx * Math.PI / 2, .8, .9, pk); }
  if (door !== null) {
    blk(ch, pk, O, door, FL + .98, d / 2 - .07, .86, 1.96, .09);
    blk(ch, 'plank', O, door - .5, FL + 1, d / 2 + .04, .12, 2.0, .14);
    blk(ch, 'plank', O, door + .5, FL + 1, d / 2 + .04, .12, 2.0, .14);
    blk(ch, 'plank', O, door, FL + 2.04, d / 2 + .04, 1.12, .14, .14);
    lamp(cx, ch, O, door + .75, FL + 1.85, d / 2 + .3, 1);
  }
  if (chim) {
    const [cxp, czp] = chim, top2 = hR + .6;
    for (let y = top - .3, k = 0; y < top2; y += .42, k++) blk(ch, 'stone', O, cxp + (k % 2 ? .03 : -.03), y + .21, czp, .8, .42, .8);
    blk(ch, 'iron', O, cxp, top2 + .07, czp, .9, .12, .9);
    snowOn(ch, O, (u, v) => [cxp + (u - .5) * .9, top2 + .14, czp + (v - .5) * .9], () => [0, 1, 0], .9, .9, .12, .08, 4, 4);
    smokeAt(cx, O, cxp, top2 + .3, czp);
  }
  return { hE, hR, top };
}
// lantern on a bracket: an HDR globe, recorded as a glow point
function lamp(cx, ch, O, x, y, z, power = 1, col = '#ffc070') {
  part(ch, 'iron', beamG(.06, .06, .3), O, x, y + .15, z - .15);
  part(ch, 'lamp', sph(.16, cx.Q ? 10 : 7, 6), O, x, y, z);
  glowAt(cx, O, x, y, z, power, col);
}
function glowAt(cx, M, x, y, z, power, col = '#ffc070') { const p = wpt(M, x, y, z); cx.loc.glows.push({ x: p.x, y: p.y, z: p.z, power, color: col }); }
function smokeAt(cx, M, x, y, z) { const p = wpt(M, x, y, z); cx.loc.smokes.push({ x: p.x, y: p.y, z: p.z }); }
// fire: a flame cone and an ember ring, lit by a glow point
function addFire(cx, ch, O) {
  part(ch, 'lamp', cone(.45, 1.1, 6), O, 0, .6, 0);
  part(ch, 'lamp', cone(.3, .8, 6), O, .2, .5, .1, 0, 0, .2);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; part(ch, 'ember', sph(.07, 5, 4), O, Math.cos(a) * .8, .25, Math.sin(a) * .8); }
  glowAt(cx, O, 0, 1.0, 0, 3, '#ff9a40');
}
// sledge on the ground, origin at its centre
function sledge(ch, O) {
  blk(ch, 'steel', O, -.3, .06, 0, .06, .08, 1.9);
  blk(ch, 'steel', O, .3, .06, 0, .06, .08, 1.9);
  blk(ch, 'plank', O, 0, .2, 0, .95, .05, 1.5);
  for (const z of [-.6, .5]) blk(ch, 'plank', O, 0, .14, z, .95, .05, .1);
  snowOn(ch, O, (u, v) => [(u - .5) * .95, .23, (v - .5) * 1.5], () => [0, 1, 0], .95, 1.5, .05, .05, 4, 4);
}
// haystack with snow lying over the cone
function haystack(cx, ch, O, r, hgt) {
  const slope = Math.hypot(r, hgt), nu = cx.Q ? 12 : 8, nv = 5;
  const pt = (u, v) => { const th = u * Math.PI * 2, rr = r * (1 - v) ** .9 + .03; return [Math.cos(th) * rr, hgt * v, Math.sin(th) * rr]; };
  sheet(ch, 'hay', O, nu, nv, 2 * Math.PI * r, slope, pt);
  snowOn(ch, O, pt, u => { const th = u * Math.PI * 2; return norm3([Math.cos(th) * hgt, r * .6, Math.sin(th) * hgt]); }, 2 * Math.PI * r, slope, .22, .35, nu, nv, true);
}
// ridge tent: canvas roof planes with snow, triangular ends, ridge pole and guy ropes
function tent(cx, ch, O, L, Wd, E, H) {
  const hw = Wd / 2;
  for (const sx of [-1, 1]) quad(ch, O, [sx * hw, E, -L / 2], [sx * hw, E, L / 2], [0, H, -L / 2], [0, H, L / 2], [0, E * .5, 0], 'canvas', .05, .15, cx.Q);
  for (const z of [-L / 2, L / 2]) triO(ch, 'canvas', O, [-hw, E, z], [hw, E, z], [0, H, z]);
  tube(ch, 'log', O, [0, H, -L / 2], [0, H, L / 2], .04, .04, 5);
  for (const sx of [-1, 1]) for (const z of [-L / 2, L / 2]) tube(ch, 'rope', O, [sx * hw, E, z], [sx * (hw + 1.4), 0, z + (z > 0 ? .8 : -.8)], .02, .02, 4);
}
// old unbranded forestry truck: faded cab, stake bed with logs, snow, wheels; no marks
function truck(cx, ch, O) {
  blk(ch, 'iron', O, 0, .7, 0, 1.9, .34, 4.8);
  blk(ch, 'pGreen', O, 0, 1.55, 1.5, 2.1, 1.5, 1.8);
  blk(ch, 'glass', O, 0, 1.95, 2.42, 1.8, .8, .04);
  blk(ch, 'iron', O, 0, 2.35, 1.5, 2.2, .1, 1.9);
  flatSnow(ch, mul(O, tm(0, 0, 1.5)), 2.2, 1.9, 2.42, .08, .1);
  blk(ch, 'plank', O, 0, 1.22, -1.0, 2.2, .12, 2.8);
  for (const sx of [-1, 1]) blk(ch, 'plank', O, sx * 1.05, 1.58, -1.0, .1, .6, 2.8);
  blk(ch, 'plank', O, 0, 1.58, -2.35, 2.2, .6, .1);
  for (let k = 0; k < 3; k++) tube(ch, 'log', O, [-.7 + k * .7, 1.5, -2.2], [-.7 + k * .7, 1.5, .1], .18, .18, 6);
  snowOn(ch, O, (u, v) => [(u - .5) * 2, 1.7, -2.2 + v * 2.3], () => [0, 1, 0], 2, 2.3, .08, .1, 4, 4);
  for (const [x, z] of [[-1.1, 1.5], [1.1, 1.5], [-1.1, -1.6], [1.1, -1.6]]) part(ch, 'rubber', cyl(.5, .5, .3, 8).rotateZ(Math.PI / 2), O, x, .5, z);
}

/* ---------- site types (local, origin at centre, y=0 ground) ---------- */
function siteCabin(cx, ch) {
  const f = frameOf(), O = f.at(0, 0), w = 5.4, d = 4.4;
  const h = logHouse(cx, ch, O, { w, d, H: 2.2, door: -.35, wins: [-1.8, 1.5], sideWin: true, pk: 'pOchre', ov: .7, rise: 2.0, chim: [1.7, -.6] });
  // porch: plank deck, shed roof with snow and icicles, two posts
  const pz = d / 2, hp = h.hE - .25;
  blk(ch, 'plank', O, .2, .28, pz + .95, 3.6, .14, 1.9);
  quad(ch, O, [-1.6, hp, pz + .2], [1.6, hp, pz + .2], [-1.6, hp - .75, pz + 2.0], [1.6, hp - .75, pz + 2.0], [0, hp - 2, 0], 'shingle', .14, .2, cx.Q);
  icicles(ch, O, -1.5, 1.5, hp - .78, pz + 2.0, 6);
  for (const x of [-1.5, 1.7]) tube(ch, 'log', O, [x, .35, pz + 1.85], [x, hp - .75, pz + 1.85], .12, .12, cx.Q ? 10 : 7);
  // firewood along the right wall with snow on top
  const fx0 = w / 2 + .55;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const y = .35 + .15 + i * .26, x = fx0 + j * .3 + (i % 2) * .15;
    tube(ch, 'log', O, [x, y, -1.8], [x, y, .2], .14, .14, cx.Q ? 10 : 7);
  }
  snowOn(ch, O, (u, v) => [fx0 + u * 1.2, .35 + .15 + 3 * .26 + .16, -1.8 + v * 2.0], () => [0, 1, 0], 1.2, 2, .08, .08, 4, 6);
  // chopping block with an axe, and the sledge by the porch
  part(ch, 'log', cyl(.3, .32, .55, cx.Q ? 12 : 8), O, -4.0, .35 + .275, 3.4);
  tube(ch, 'log', O, [-4.0, .35 + .56, 3.4], [-3.85, .35 + 1.0, 3.5], .03, .025, 5);
  blk(ch, 'iron', O, -3.8, .35 + .95, 3.52, .22, .14, .08, .3);
  sledge(ch, f.at(-2.9, 2.6, .35, 0));
  snowOn(ch, O, (u, v) => [-w / 2 - .8 + u * .8, .4, -1.5 + v * 3.0], () => [0, 1, 0], .8, 3, .12, .2, 4, 6);
  cx.loc.colliders.push({ x: 0, z: 0, r: 3.4, h: h.hR + .5 }, { x: -4.0, z: 3.4, r: .35, h: .9 }, { x: fx0 + .6, z: -.8, r: 1.0, h: 1.2 });
}

// village: eight izbas on a street, a well, sheds, sledges, haystacks, fences
function siteVillage(cx, ch) {
  const f = frameOf(), r = rng(77), pal = ['pBlue', 'pRed', 'pGreen', 'pOchre', 'pTeal', 'pWhite'];
  const spots = [[-18, -12], [-6, -14], [7, -12], [19, -10], [-16, 4], [-4, 6], [9, 5], [21, 4]];
  spots.forEach(([x, z], k) => {
    const O = f.at(x, z, (r() - .5) * .25), w = 5.2 + r() * .8, d = 4.6 + r() * .6, H = 2.1 + r() * .3;
    const h = logHouse(cx, ch, O, { w, d, H, pk: pal[k % pal.length], door: 0, wins: [-w * .3, w * .3], sideWin: k % 2 === 0, rise: 1.6 + r() * .4, ov: .65, chim: [w * .22, -d * .18] });
    cx.loc.colliders.push({ x, z, r: .5 * Math.hypot(w, d) * .92, h: h.hR + .5 });
  });
  const Ow = f.at(-9, -2);
  for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; part(ch, 'stone', sph(.2, 6, 4), Ow, Math.cos(a) * .95, .22, Math.sin(a) * .95, 0, 0, 0, 1, .7, 1); }
  tube(ch, 'log', Ow, [-.9, .3, 0], [-.9, 2.1, 0], .07, .07, 6); tube(ch, 'log', Ow, [.9, .3, 0], [.9, 2.1, 0], .07, .07, 6);
  gable(cx, ch, Ow, 1.8, 1.8, 2.1, 2.6, .5, .12, false);
  cx.loc.colliders.push({ x: -9, z: -2, r: 1.1, h: 3 });
  for (const [x, z, rot] of [[-12, -6, .3], [4, -4, -.5]]) sledge(ch, f.at(x, z, rot, 0));
  for (const [x, z, rr, hh] of [[24, -16, 1.7, 2.6], [-22, 20, 1.6, 2.4]]) { haystack(cx, ch, f.at(x, z, 0, 0), rr, hh); cx.loc.colliders.push({ x, z, r: rr, h: hh }); }
  for (const [x, z, rot] of [[-26, -6, .15], [-26, 2, -.1]]) {
    const Os = f.at(x, z, rot, 0);
    blk(ch, 'plank', Os, 0, 1.0, 0, 2.6, 2.0, 2.2); gable(cx, ch, Os, 2.6, 2.2, 2.0, 2.6, .35, .18, true);
    blk(ch, 'pRed', Os, 0, .95, 1.12, .8, 1.8, .06);
    cx.loc.colliders.push({ x, z, r: 1.8, h: 3 });
  }
  for (const [a, b] of [[[-21, -6.5], [-1.5, -6.5]], [[-1.5, -6.5], [13, -6.5]], [[-21, 0.5], [-21, -6]]]) fence(cx, ch, a, b);
  // chapel at the north end, built as its own type too
  chapelIn(cx, ch, f.at(0, 24, .1, 0));
}
// picket fence between two local points, with two rails
function fence(cx, ch, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), n = Math.max(1, Math.round(L / .22));
  const thRail = Math.atan2(dx, dz), thPicket = Math.atan2(-dz, dx);
  for (let i = 0; i <= n; i++) { const t = i / n; ch.push('picket', null, cx.PROTO.picket, tm(a[0] + dx * t, .55, a[1] + dz * t, 0, thPicket, 0)); }
  for (const y of [.35, .95]) part(ch, 'plank', beamG(.1, .12, L), I4, (a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2, 0, thRail, 0);
}
// chapel with a drum and onion dome on the ridge; O is its ground matrix
function chapelIn(cx, ch, O) {
  const c = logHouse(cx, ch, O, { w: 4.6, d: 5.6, H: 2.7, pk: 'pWhite', door: 0, wins: [-1.6, 1.6], sideWin: true, rise: 1.7, ov: .6 });
  const S = cx.Q ? 12 : 8;
  part(ch, 'pWhite', cyl(1.05, 1.05, 2.0, 8), O, 0, c.hR + .4, 0);
  part(ch, 'shingle', cone(1.25, .8, 8), O, 0, c.hR + 1.8, 0);
  part(ch, 'dome', sph(1, S, 8), O, 0, c.hR + 2.3, 0, 0, 0, 0, .85, 1.25, .85);
  tube(ch, 'steel', O, [0, c.hR + 3.1, 0], [0, c.hR + 3.9, 0], .05, .04, 5);
  blk(ch, 'steel', O, 0, c.hR + 3.5, 0, .55, .06, .06);
  cx.loc.colliders.push({ x: 0, z: 0, r: 3.2, h: c.hR + 4 });
}
function siteChapel(cx, ch) { chapelIn(cx, ch, frameOf().at(0, 0)); }

function siteSawmill(cx, ch) {
  const f = frameOf(), O = f.at(0, 0), Wd = 12, D = 7, S = cx.Q ? 12 : 8, r = rng(5);
  for (const x of [-Wd / 2 + .25, Wd / 2 - .25]) for (const z of [-D / 2 + .25, D / 2 - .25]) {
    blk(ch, 'log', O, x, 1.6, z, .26, 3.2, .26);
    cx.loc.colliders.push({ x, z, r: .25, h: 3.3 });
  }
  gable(cx, ch, O, Wd, D, 3.2, 4.1, .6, .22, false);   // open shed
  const bx0 = -2.6;   // saw bench with a circular saw on its arbor
  blk(ch, 'plank', O, bx0, .95, 0, 2.2, .1, 1.1);
  for (const [x, z] of [[-.9, -.4], [.9, -.4], [-.9, .4], [.9, .4]]) blk(ch, 'plank', O, bx0 + x, .45, z, .12, .9, .12);
  part(ch, 'steel', cyl(.45, .45, .025, S), O, bx0 + .2, 1.35, 0, 0, 0, Math.PI / 2);
  blk(ch, 'iron', O, bx0 - 1.0, .6, .5, .6, .6, .6);
  tube(ch, 'iron', O, [bx0 - .6, 1.0, .5], [bx0 + .2, 1.35, 0], .03, .03, 5);
  for (let k = 0; k < 18; k++) ch.push('sawdust', null, cx.PROTO.dust, mul(O, tm(bx0 + (r() - .5) * 3.4, .05, (r() - .5) * 2.4, 0, r() * 6, 0, 1, .18, 1)));
  for (let lay = 0; lay < 3; lay++) for (let j = 0; j < 4; j++) {   // log piles along x
    const z = -2.7 + j * .52 + (lay % 2) * .26, y = .26 + lay * .44;
    tube(ch, 'log', O, [1.0, y, z], [5.2, y, z], .24, .24, S);
  }
  snowOn(ch, O, (u, v) => [1.0 + u * 4.2, 1.4, -2.9 + v * 2.8], () => [0, 1, 0], 4.2, 2.8, .1, .15, 6, 4);
  for (let lay = 0; lay < 6; lay++) for (let j = 0; j < 14; j++)   // plank stack, boards along x
    ch.push('board', null, cx.PROTO.board, mul(O, tm(4.5, .04 + lay * .07, -2.2 + j * .32, 0, Math.PI / 2, 0)));
  snowOn(ch, O, (u, v) => [3.0 + u * 3.0, .5, -2.2 + v * 4.4], () => [0, 1, 0], 3, 4.4, .08, .15, 4, 6);
  truck(cx, ch, f.at(-2.5, 8.6, 0, 0));
  cx.loc.colliders.push({ x: -2.5, z: 8.6, r: 2.4, h: 2.6 });
}

function siteWreck(cx, ch) {
  const f = frameOf(), O = f.at(0, 0);
  truck(cx, ch, mul(O, tm(0, 0, 0, 0, .5, 0)));
  // drums and a few logs spilled from the bed
  for (const [x, z] of [[-2.8, 1.2], [-3.4, -.6]]) ch.push('oil', null, cx.PROTO.barrel, tm(x, .42, z, 0, 0, Math.PI / 2), 0x6b5a3c);
  for (let k = 0; k < 3; k++) tube(ch, 'log', O, [-3.2, .2, -2.5 + k * .4], [-1.6, .2, -2.3 + k * .4], .18, .18, cx.Q ? 10 : 7);
  cx.loc.colliders.push({ x: 0, z: 0, r: 2.4, h: 2.6 });
}

// ford-side jetty: the lake lies in local +z, water level 0.7 m below the deck
function siteJetty(cx, ch) {
  const f = frameOf(), LJ = 14, DY = .6, WY = -.7;
  for (let lz = .1; lz <= LJ; lz += .2) ch.push('jboard', null, cx.PROTO.jboard, f.atY(0, lz, DY));
  for (const lx of [-1.1, 1.1]) {
    part(ch, 'log', beamG(.18, .2, LJ + .4), f.atY(lx, LJ / 2, DY - .16));
    for (let lz = 0; lz <= LJ; lz += 2.4) tube(ch, 'log', I4, [lx, WY - 2.2, lz], [lx, DY - .2, lz], .14, .12, cx.Q ? 10 : 7);
  }
  // rowing boat moored at the end: a bowl-shaped hull, thwarts and oars
  const Ob = f.atY(2.5, LJ - 3.5, WY + .04);
  sheet(ch, 'pRed', Ob, cx.Q ? 12 : 8, 6, 3.2, 1.2, (u, v) => {
    const z = (u - .5) * 3.2, hw = .62 * Math.pow(Math.sin(Math.PI * (.05 + .9 * u)), .7), a = 2 * v - 1;
    return [a * hw, .05 + .35 * Math.pow(Math.abs(a), 2.4), z];
  });
  for (const z of [-.6, .5]) blk(ch, 'plankNew', Ob, 0, .26, z, 1.1, .05, .24);
  for (const x of [-.8, .8]) blk(ch, 'plankNew', Ob, x, .42, 0, .05, .05, 3.4);
  tube(ch, 'rope', I4, f.W(2.5, LJ - 1.9, WY + .3), f.W(1.2, LJ - .2, DY + .1), .02, .02, 4);
  // ice-fishing hut on the shore with a stove pipe and a window
  const Oh = f.atY(-3.4, 3.0, 0), hw = 2.2;
  blk(ch, 'plank', Oh, 0, .95, 0, hw, 1.9, hw);
  pane(ch, Oh, -.45, 1.1, hw / 2 - .12, 0, .8, .7); winFrame(ch, Oh, -.45, 1.1, hw / 2, 0, .8, .7, 'pRed');
  blk(ch, 'pRed', Oh, .55, .95, hw / 2 + .03, .7, 1.8, .06);
  gable(cx, ch, Oh, hw, hw, 1.9, 2.55, .3, .16, true);
  tube(ch, 'iron', Oh, [.6, 2.1, -.6], [.6, 2.95, -.6], .08, .08, 6);
  smokeAt(cx, Oh, .6, 3.0, -.6);
  glowAt(cx, Oh, -.45, 1.1, hw / 2 + .25, 1.2);
  cx.loc.colliders.push({ x: -3.4, z: 3.0, r: 1.7, h: 2.6 });
  // drying nets on two poles
  for (const z of [-2.5, 2.5]) tube(ch, 'log', I4, f.W(3.6, z, 0), f.W(3.6, z, 2.2), .07, .07, 6);
  for (let k = 0; k <= 10; k++) { const z = -2.5 + k * .5; tube(ch, 'net', I4, f.W(3.6, z, .15), f.W(3.6, z, 2.0), .012, .012, 3); }
  for (let k = 0; k <= 4; k++) { const y = .15 + k * .46; tube(ch, 'net', I4, f.W(3.6, -2.5, y), f.W(3.6, 2.5, y), .012, .012, 3); }
  // the water surface, its own mesh so it can be moved per site
  cx.loc.water = new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2).translate(0, WY, 32);
}

// fire tower: lattice legs, bracing, a ladder, a cab with four windows and a hip roof with snow
function siteTower(cx, ch) {
  const f = frameOf(), O = f.at(0, 0), H = 22, B = 2.2, T = 1.0, S = cx.Q ? 10 : 6, LV = 8;
  const wAt = y => B + (T - B) * y / H;
  const corners = y => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [a * wAt(y), y, b * wAt(y)]);
  for (let i = 0; i < 4; i++) tube(ch, 'iron', O, corners(0)[i], corners(H)[i], .09, .07, S);
  for (let k = 0; k <= LV; k++) { const c = corners(H * k / LV); for (let i = 0; i < 4; i++) tube(ch, 'steel', O, c[i], c[(i + 1) % 4], .05, .05, 5); }
  for (let k = 0; k < LV; k++) {
    const c0 = corners(H * k / LV), c1 = corners(H * (k + 1) / LV);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; tube(ch, 'steel', O, c0[i], c1[j], .035, .035, 4); tube(ch, 'steel', O, c0[j], c1[i], .035, .035, 4); }
  }
  for (const x of [-.35, .35]) tube(ch, 'steel', O, [x, .5, wAt(.5)], [x, H - 2.4, wAt(H - 2.4)], .03, .03, 4);
  for (let y = .6; y < H - 2.5; y += .4) tube(ch, 'steel', O, [-.35, y, wAt(y)], [.35, y, wAt(y)], .02, .02, 4);
  const Ot = mul(O, tm(0, H, 0));
  blk(ch, 'pWhite', Ot, 0, 1.2, 0, 2.8, 2.4, 2.8);
  for (const [x, z, ry] of [[0, 1.43, 0], [0, -1.43, Math.PI], [1.43, 0, Math.PI / 2], [-1.43, 0, -Math.PI / 2]]) {
    pane(ch, Ot, x, 1.2, z, ry, 2.0, 1.1); winFrame(ch, Ot, x, 1.2, z, ry, 2.0, 1.1, 'pRed');
  }
  const y0 = 2.4, ya = y0 + 1.3, c = [[-1.6, y0, -1.6], [1.6, y0, -1.6], [1.6, y0, 1.6], [-1.6, y0, 1.6]], apex = [0, ya, 0];
  for (let i = 0; i < 4; i++) quad(ch, Ot, c[i], c[(i + 1) % 4], apex, apex, [0, 0, 0], 'shingle', .22, .2, cx.Q);
  icicles(ch, Ot, -1.5, 1.5, y0 - .05, 1.62, 4, .18, .3);
  tube(ch, 'steel', Ot, [0, ya, 0], [0, ya + 1.2, 0], .04, .03, 5);
  const pb = wpt(Ot, 0, ya + 1.3, 0);
  part(ch, 'lamp', sph(.2, 8, 6), I4, pb.x, pb.y, pb.z);
  cx.loc.glows.push({ x: pb.x, y: pb.y, z: pb.z, power: 2, color: '#ff6040' });
  cx.loc.colliders.push({ x: 0, z: 0, r: 2.6, h: H + 3.6 });
}

function siteCamp(cx, ch) {
  const f = frameOf();
  for (const [x, z, rot, L, Wd] of [[-4.6, -2.6, .2, 4.2, 3.2], [4.8, -1.4, -.3, 4.0, 3.0], [-.4, -7.4, 0, 3.6, 2.8]]) {
    tent(cx, ch, f.at(x, z, rot, 0), L, Wd, .9, 2.2);
    cx.loc.colliders.push({ x, z, r: Math.max(L, Wd) / 2 + .2, h: 2.3 });
  }
  const fo = f.at(.6, 3.6), S = cx.Q ? 12 : 8;
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; part(ch, 'stone', sph(.19, S, 6), fo, Math.cos(a) * .75, .08, Math.sin(a) * .75, 0, 0, 0, 1, .55, 1); }
  [.4, 1.6, 2.7].forEach((r, i) => part(ch, 'log', cyl(.055, .06, .9, 8), fo, (i - 1) * .18, .09, (i - 1) * .12, Math.PI / 2, r, 0));
  addFire(cx, ch, fo);
  smokeAt(cx, fo, 0, 1.6, 0);
  // crates, two stacked; snow on the top one
  for (let k = 0; k < 3; k++) { const Oc = f.at(5.6 + (k % 2) * .9, 2.8 + (k > 1 ? 0 : -.05), .1, 0); blk(ch, 'plankNew', Oc, 0, .36 + (k > 1 ? .7 : 0), 0, 1.2, .7, .8); }
  flatSnow(ch, f.at(5.6, 2.8, .1, 0), 1.2, .8, 1.42, .06, .08);
  // antenna mast with three guys and an instrument box
  const Om = f.at(-6.5, 4.6, 0, 0);
  tube(ch, 'steel', Om, [0, 0, 0], [0, 7.5, 0], .05, .04, 5);
  blk(ch, 'iron', Om, 0, 6.5, 0, 1.4, .08, .08);
  for (const [x, z] of [[2.6, 0], [-1.3, 2.3], [-1.3, -2.3]]) tube(ch, 'wire', Om, [0, 6.9, 0], [x, 0, z], .012, .012, 3);
  blk(ch, 'iron', Om, 1.6, .3, 0, .7, .6, .6);
  for (const [x, z, rot] of [[2.8, 2.0, .6], [-2.2, 4.5, -.4]]) sledge(ch, f.at(x, z, rot, 0));
  for (const [x, z] of [[7.2, -1.5], [7.8, -.8]]) ch.push('oil', null, cx.PROTO.barrel, f.at(x, z, 0, .45), 0x5d6b4e);
  cx.loc.colliders.push({ x: -6.5, z: 4.6, r: .6, h: 7.5 });
}

const TYPE = { cabin: siteCabin, village: siteVillage, sawmill: siteSawmill, jetty: siteJetty, tower: siteTower, camp: siteCamp, wreck: siteWreck, chapel: siteChapel };

/* ---------- roadside pool: marker posts, poles with wires, signs, drums ---------- */
// station n of a kind sits at trackX(z) with z = n*step (+phase); each slot holds one station and is rewritten
// when the car moves on. Up to MAXW slots are rewritten per frame.
const SIDE = (z, lx) => { const x0 = TRX(z), yaw = TRD(z); return [x0 + Math.cos(yaw) * lx, z - Math.sin(yaw) * lx, yaw]; };   // lx<0 is right of travel
const MAXW = 4;
function roadPoolGeo() {
  const S = 8, post = new Chunk(), pole = new Chunk(), sign = new Chunk(), drum = new Chunk();
  post.add('log', cyl(.06, .06, 1.3, 6), tm(0, .65, 0)); const postG = toGeo(post.acc('wood'));
  const top = new Chunk(); top.add('pRed', cyl(.1, .1, .22, 6), tm(0, 1.4, 0)); const topG = toGeo(top.acc('paint'));
  pole.add('log', cyl(.13, .16, 10, S), tm(0, 5, 0)); pole.add('log', beamG(2.4, .16, .16), tm(0, 9.3, 0)); const poleG = toGeo(pole.acc('wood'));
  const signG = new THREE.BoxGeometry(2.6, 1.3, .12).translate(0, 2.8, 0);
  sign.add('iron', cyl(.05, .05, 2.4, 6), tm(-1, 1.2, 0)); sign.add('iron', cyl(.05, .05, 2.4, 6), tm(1, 1.2, 0));
  const signPostG = toGeo(sign.acc('metal'));
  drum.add('oil', cyl(.42, .4, .9, S), tm(0, .45, 0)); const drumG = toGeo(drum.acc('metal'));
  return { postG, topG, poleG, signG: withColor(signG), signPostG, drumG, wireG: withColor(cyl(.02, .02, 1, 4)) };
}
function makeRoadPool(cx, root) {
  const G = roadPoolGeo();
  const mk = (geo, mat, n) => {
    const im = new THREE.InstancedMesh(withColor(geo), mat, n);
    for (let i = 0; i < n; i++) im.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); root.add(im); return im;
  };
  const K = {
    marker: { step: 60, n: 10, mesh: [mk(G.postG, cx.MAT.wood, 10), mk(G.topG, cx.MAT.paint, 10)], state: new Array(10).fill(NaN) },
    pole: { step: 55, n: 11, mesh: [mk(G.poleG, cx.MAT.wood, 11)], state: new Array(11).fill(NaN) },
    wire: { step: 55, n: 11, mesh: [mk(G.wireG, cx.MAT.metal, 11 * 9)], state: new Array(11).fill(NaN) },
    sign: { step: 495, phase: 220, n: 4, mesh: [mk(G.signG, cx.MAT.sign1, 4), mk(G.signPostG, cx.MAT.metal, 4)], state: new Array(4).fill(NaN) },
    drum: { step: 330, phase: 110, n: 4, mesh: [mk(G.drumG, cx.MAT.metal, 4)], state: new Array(4).fill(NaN) },
  };
  const setAll = (im, i, M) => im.setMatrixAt(i, M);
  const Z = new THREE.Matrix4().makeScale(0, 0, 0);
  const wr = {
    marker(n, idx) { const z = n * K.marker.step, [x, zz, yaw] = SIDE(z, -3.6), y = heightAt(x, zz), M = tm(x, y, zz, 0, yaw, 0); setAll(K.marker.mesh[0], idx, M); setAll(K.marker.mesh[1], idx, tm(x, y, zz, 0, yaw, 0)); },
    pole(n, idx) { const z = n * K.pole.step, [x, zz, yaw] = SIDE(z, -6); setAll(K.pole.mesh[0], idx, tm(x, heightAt(x, zz), zz, 0, yaw, 0)); },
    wire(n, idx) {   // three wires per span, each as three straight pieces following the sag
      const za = n * K.wire.step, zb = (n + 1) * K.wire.step;
      for (let w = 0; w < 3; w++) {
        const off = [-.9, 0, .9][w], A = SIDE(za, -6), B = SIDE(zb, -6);
        const pa = [A[0] + Math.cos(A[2]) * off, heightAt(A[0], A[1]) + 9.3, A[1] - Math.sin(A[2]) * off];
        const pb = [B[0] + Math.cos(B[2]) * off, heightAt(B[0], B[1]) + 9.3, B[1] - Math.sin(B[2]) * off];
        let prev = pa;
        for (let k = 1; k <= 3; k++) {
          const t = k / 3, p = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t - .9 * 4 * t * (1 - t), pa[2] + (pb[2] - pa[2]) * t];
          const d = new THREE.Vector3(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]), L = d.length() || 1e-3;
          const M = new THREE.Matrix4().compose(new THREE.Vector3((p[0] + prev[0]) / 2, (p[1] + prev[1]) / 2, (p[2] + prev[2]) / 2), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, L, 1));
          setAll(K.wire.mesh[0], idx * 9 + w * 3 + (k - 1), M); prev = p;
        }
      }
    },
    sign(n, idx) { const z = n * K.sign.step + K.sign.phase, [x, zz, yaw] = SIDE(z, -5.5), M = tm(x, heightAt(x, zz), zz, 0, yaw + Math.PI, 0); setAll(K.sign.mesh[0], idx, M); setAll(K.sign.mesh[1], idx, M); },
    drum(n, idx) { const z = n * K.drum.step + K.drum.phase, [x, zz, yaw] = SIDE(z, 3.4), lying = mod(n, 2) === 1; setAll(K.drum.mesh[0], idx, tm(x, heightAt(x, zz) + (lying ? .42 : .45), zz, 0, yaw, lying ? Math.PI / 2 : 0)); if (K.drum.mesh[0].setColorAt) K.drum.mesh[0].setColorAt(idx, new THREE.Color(lying ? 0x6b5a3c : 0x5d6b4e)); },
  };
  for (const k in K) { K[k].mesh.forEach(im => { if (im.instanceColor == null && k === 'drum') im.setColorAt(0, new THREE.Color(0xffffff)); }); }
  // rewrite changed slots; the window is 250 m each way
  function update(cz) {
    let used = 0, dirty = new Set();
    for (const name in K) {
      const k = K[name], lo = Math.floor((cz - WIN) / k.step), hi = Math.ceil((cz + WIN) / k.step);
      for (let n = lo; n <= hi; n++) {
        const idx = mod(n, k.n);
        if (k.state[idx] === n) continue;
        if (used >= MAXW) continue;
        if (name === 'wire') { for (let j = 0; j < 9; j++) K.wire.mesh[0].setMatrixAt(idx * 9 + j, Z); }   // cleared before rewrite
        wr[name](n, idx); k.state[idx] = n; used++;
        k.mesh.forEach(im => { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; });
        dirty.add(name);
      }
    }
    return used;
  }
  // poles in reach of a point (for colliders)
  function polesNear(x, z, R) {
    const out = [], n0 = Math.floor((z - R) / 55), n1 = Math.ceil((z + R) / 55);
    for (let n = n0; n <= n1; n++) { const zz = n * 55, [px, pz] = SIDE(zz, -6); if (Math.hypot(px - x, pz - z) < R) out.push({ x: px, z: pz, r: .35, h: 10 }); }
    return out;
  }
  return { update, polesNear };
}

/* ---------- public API ---------- */
export function makeProps(q) {
  const Q = q ? 1 : 0;
  const MAT = makeMaterials();
  const root = new THREE.Group(); root.name = 'taiga-props';
  const cx = { Q, MAT, PROTO: protos(Q), loc: null };
  const built = new Map();   // type -> { g, colliders, glows, smokes, water, tris }
  const placed = new Map();  // slot k -> { grp, colliders (world), glows, smokes }
  const glows = [], smokes = [];
  const build = id => {
    if (built.has(id)) return built.get(id);
    const fn = TYPE[id]; if (!fn) return null;
    const ch = new Chunk();
    cx.loc = { colliders: [], glows: [], smokes: [], water: null };
    fn(cx, ch);
    const g = new THREE.Group(); const tris = emit(cx, ch, g);
    if (cx.loc.water) { const wm = new THREE.Mesh(cx.loc.water, MAT.water); wm.name = 'water'; g.add(wm); }
    const T = { g, colliders: cx.loc.colliders, glows: cx.loc.glows, smokes: cx.loc.smokes, tris };
    built.set(id, T); return T;
  };
  const rebuildLists = () => {
    glows.length = 0; smokes.length = 0;
    for (const p of placed.values()) { glows.push(...p.glows); smokes.push(...p.smokes); }
  };
  const colliderList = [];   // flat list of placed colliders (world), rebuilt on place/release
  const rebuildColliders = () => { colliderList.length = 0; for (const p of placed.values()) colliderList.push(...p.colliders); };
  const roadPool = makeRoadPool(cx, root);
  function release(k) {
    const p = placed.get(k); if (!p) return;
    root.remove(p.grp); placed.delete(k); rebuildLists(); rebuildColliders();
  }
  return {
    group: root,
    glows, smokes,
    tris: () => { let t = 0; for (const p of placed.values()) t += p.tris; return t; },
    // site: {k,id,x,z,yaw,r,y} from siteAt(k); its built type is shared by every slot of that type
    place(k, s) {
      release(k);
      const T = build(s.id); if (!T) return;
      const grp = new THREE.Group(); grp.position.set(s.x, s.y ?? 0, s.z); grp.rotation.y = s.yaw ?? 0; grp.updateMatrix();
      for (const c of T.g.children) {
        const m = new THREE.Mesh(c.geometry, c.material); m.name = c.name; grp.add(m);
      }
      root.add(grp);
      const tv = v => { const p = new THREE.Vector3(v.x, v.y, v.z).applyMatrix4(grp.matrix); return { x: p.x, y: p.y, z: p.z }; };
      const cols = T.colliders.map(c => { const p = new THREE.Vector3(c.x, 0, c.z).applyMatrix4(grp.matrix); return { x: p.x, z: p.z, r: c.r, y1: (s.y ?? 0) + (c.h ?? 2) }; });
      placed.set(k, { grp, colliders: cols, glows: T.glows.map(v => ({ ...tv(v), power: v.power, color: v.color })), smokes: T.smokes.map(tv), tris: T.tris });
      rebuildLists(); rebuildColliders();
    },
    release,
    // colliders within reach of (x,z): placed sites and roadside poles
    near(x, z, R = 40) {
      const out = [];
      for (const c of colliderList) if (Math.hypot(c.x - x, c.z - z) < R + c.r) out.push(c);
      for (const c of roadPool.polesNear(x, z, R)) out.push({ ...c, y1: heightAt(c.x, c.z) + c.h });
      return out;
    },
    // time: seconds; sunVec reserved; night: bool; car: {x,z} for the roadside pool
    update(time, sunVec, night, car) {
      NIGHT.value = night ? 1 : 0;
      MAT.lamp.color.setRGB(1, .75, .42).multiplyScalar(night ? 5 : 1.2);
      roadPool.update(car ? car.z : 0);
    },
  };
}
function protos(Q) {
  const S = Q ? 12 : 8;
  return {
    board: withColor(new THREE.BoxGeometry(.14, .05, 3.0)), deckBoard: withColor(new THREE.BoxGeometry(5.0, .09, .26)), jboard: withColor(new THREE.BoxGeometry(2.6, .05, .17)),
    picket: withColor(new THREE.BoxGeometry(.12, 1.1, .035)), dust: withColor(sph(.5, 6, 4)), barrel: withColor(cyl(.42, .4, .9, S)),
  };
}
