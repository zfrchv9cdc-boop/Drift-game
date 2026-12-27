// Props: Wadi Rum scenery built in code. Camp, station, village, ruin, palms, arch, bridge,
// plus the road (poles, wires, signs) and the railway (rails, sleepers).
// Each piece is merged per site and per material; repeats are InstancedMeshes. Each merged mesh has
// its own bounding sphere, so three.js frustum-culls per site. Colliders are circles {x,z,r} in metres.
import * as THREE from 'three';
import * as W from './world.js';

const heightAt = W.heightAt ?? (() => 0);
const patch = W.patch ?? (m => m);
const SITES = W.sites ?? [], ROAD = W.roadPts ?? [], RAIL = W.railPts ?? [];
const SKYU = W.U ?? {};
const NIGHT = { value: 0 };   // 1 at night: rooms behind windows light up, lamps go HDR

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
// o: point on the glass (u,v); d: view ray in room axes (u,v,depth into room); sd: room seeds; lit: 0/1 lamp on
vec3 room(vec2 o, vec3 d, vec3 sd, float lit){
  d=vec3(abs(d.x)<1e-3?1e-3:d.x, abs(d.y)<1e-3?1e-3:d.y, max(d.z,1e-3));
  float sx=d.x>0.?(RW-o.x)/d.x:(-RW-o.x)/d.x, sy=d.y>0.?(RT-o.y)/d.y:(RB-o.y)/d.y, sz=RD/d.z;
  float s=min(sz,min(sx,sy));
  vec3 q=vec3(o,0.)+s*d;
  vec3 wall=sd.x<.2?vec3(.55,.42,.29):sd.x<.4?vec3(.2,.38,.36):sd.x<.6?vec3(.62,.44,.2):sd.x<.8?vec3(.44,.17,.12):vec3(.66,.64,.58);
  vec3 cush=sd.z<.33?vec3(.6,.15,.1):sd.z<.66?vec3(.8,.6,.25):vec3(.2,.45,.4);
  vec3 floorC=sd.y<.5?vec3(.26,.15,.08):vec3(.42,.36,.29);
  vec3 L=vec3((sd.y-.5)*.6,RT-.5,1.4);
  // curtain drawn beside the glass, a little in front of the room
  float zc=.22/d.z; vec2 pc=o+d.xy*zc;
  if(sd.z>.5&&abs(pc.x)>.45&&abs(pc.x)<.9&&pc.y>RB&&pc.y<RT) return vec3(.5,.14,.1)*(.7+.3*sin(pc.x*38.));
  vec3 alb=wall;
  if(s==sz){   // back wall with a cupboard
    float cx0=(sd.y-.5)*1.1;
    if(abs(q.x-cx0)<.55&&q.y<RB+1.9) alb=vec3(.27,.16,.08)*(abs(q.x-cx0)<.03?.5:1.);
  } else if(s==sx){   // side wall with a cushioned bench
    if(q.y<RB+.45&&q.z>.2&&q.z<1.6) alb=cush; else if(q.y<RB+.1) alb*=.6;
  } else if(d.y<0.){  // floor with a patterned rug
    alb=floorC;
    if(abs(q.x)<.9&&q.z>.7&&q.z<2.2){
      vec2 t=vec2((q.x+.9)/1.8,(q.z-.7)/1.5); float e=min(min(t.x,1.-t.x),min(t.y,1.-t.y)), dm=abs(t.x-.5)+abs(t.y-.5);
      vec3 rc=sd.y<.5?vec3(.5,.13,.07):vec3(.12,.2,.38);
      alb=e<.06?vec3(.8,.62,.3):dm<.2?vec3(.85,.7,.45):dm<.38?rc:vec3(.35,.12,.08);
    }
  } else {
    alb=wall*.9;   // ceiling
    if(length(q.xz-L.xz)<.14&&lit>0.) return vec3(7.,4.2,1.8)*lit;   // hanging lamp bulb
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
  float lit=step(wh(vKey+vec3(2.7,9.1,6.3)),.6)*uINight;   // about 60% of rooms are lit at night
  vec3 inter=room(vec2(pu,pv),vec3(dot(D,uu),dot(D,vv),dn),sd,lit);
  float F=.04+.96*pow(1.-clamp(dn,0.,1.),5.);
  vec3 R=reflect(D,n); float up=max(R.y,0.);
  vec3 skyR=mix(uIHor,uIZen,1.-exp(-up*3.6))+uIGlow*(.34*pow(max(dot(R,uISun),0.),5.)*exp(-up*2.4));
  vec3 col=inter*(1.-F)+skyR*F;
  col*=1.-.18*step(.55,wh(floor(vIW*1.7)));   // slight dirt on the glass
  float fr=max(max(step(vSz.x-.07,abs(pu)),step(vSz.y-.07,abs(pv))),1.-step(.03,abs(pu)));   // frame and mullion
  col=mix(col,outgoingLight*.9+vec3(.02),fr);
  gl_FragColor=vec4(col,1.);
}`;
const WIN_EDITS = [
  ['vertexShader', 'common', WIN_VS, 'before'],
  ['vertexShader', 'worldpos_vertex', WIN_VS_MAIN, 'after'],
  ['fragmentShader', 'common', WIN_FS, 'before'],
  ['fragmentShader', 'opaque_fragment', WIN_FS_MAIN, 'replace'],
];
// glowing light point in world space (for the lead's beams and halos)
function glowAt(cx, M, x, y, z, power, color) { const p = new THREE.Vector3(x, y, z).applyMatrix4(M); cx.glows.push({ x: p.x, y: p.y, z: p.z, power, color }); }

/* ---------- small helpers ---------- */
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const c01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const H = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const MX = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
// tileable value noise: lattice periods px, py
function hf(i, j, px, py) {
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

/* ---------- procedural textures ---------- */
function mkTex(c) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
function paintTex(w, h, fn) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), img = g.createImageData(w, h), d = img.data;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = fn((i + .5) / w, (j + .5) / h), o = (j * w + i) * 4; d[o] = k[0]; d[o + 1] = k[1]; d[o + 2] = k[2]; d[o + 3] = 255; }
  g.putImageData(img, 0, 0); return mkTex(c);
}
function ctxTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return mkTex(c); }

function makeMaterials() {
  const T = {};
  T.goat = paintTex(256, 256, (u, v) => MX(H('#15100c'), H('#3d2e24'), .8 * fbm(u * 8, v * 32, 8, 32, 3) + .3 * vn(u * 128, v * 16, 128, 16)));
  T.stripe = paintTex(512, 128, (u, v) => { const pal = [H('#d7c6a0'), H('#4a2a1a'), H('#8b2e21'), H('#d7c6a0')]; return MX(pal[Math.floor(u * 10) % 4], [20, 12, 8], .12 * vn(u * 256, v * 32, 256, 32) + (v > .92 ? .4 : 0)); });
  T.rug = paintTex(256, 256, (u, v) => {
    const x = (u * 4) % 1, y = (v * 4) % 1, d = Math.abs(x - .5) + Math.abs(y - .5); let c = H('#7a2014');
    if (d < .42) c = H('#c58a2b'); if (d < .3) c = H('#2a4f7a'); if (d < .18) c = H('#e6d3a8'); if (d < .08) c = H('#1d1510');
    if (Math.min(u, 1 - u, v, 1 - v) < .04) c = H('#e6d3a8');
    return MX(c, [0, 0, 0], .12 * vn(u * 64, v * 64, 64, 64));
  });
  T.plaster = paintTex(256, 256, (u, v) => MX(MX(H('#d6b994'), H('#b99a74'), fbm(u * 6, v * 6, 6, 6, 4)), H('#8e7456'), Math.max(0, vn(u * 4, v * 32, 4, 32) - .55) * 1.6));
  T.stone = paintTex(512, 512, (u, v) => {
    const row = Math.floor(v * 7), off = (row % 2) * .5, col = Math.floor(u * 4 + off) % 4, fu = (u * 4 + off) % 1, fv = (v * 7) % 1;
    if (fu < .035 || fv < .05) return H('#7a5034');
    return MX(MX(H('#c98c5e'), H('#e0a878'), hf(col, row, 4, 7)), H('#5b3a24'), .35 * fbm(u * 8, v * 8, 8, 8, 3));
  });
  T.wood = paintTex(256, 256, (u, v) => (v * 4) % 1 < .025 ? H('#2e1e10') : MX(H('#7a5230'), H('#4c3019'), .6 * vn(u * 3, v * 48, 3, 48) + .4 * vn(u * 12, v * 96, 12, 96)));
  T.iron = paintTex(256, 256, (u, v) => { const r = fbm(u * 6, v * 6, 6, 6, 4); return MX(MX(H('#8a867d'), H('#5e5a52'), vn(u * 64, v * 64, 64, 64)), H('#8b4a24'), c01((r - .5) * 3) * .9); });
  T.fur = paintTex(256, 256, (u, v) => MX(H('#7d5a3a'), H('#c9a57a'), .5 * vn(u * 96, v * 16, 96, 16) + .5 * fbm(u * 4, v * 4, 4, 4, 3)));
  T.bark = paintTex(128, 256, (u, v) => { const r = .5 + .5 * Math.sin(v * 2 * Math.PI * 36 + 4 * vn(u * 8, v * 8, 8, 8)); return MX(H('#4e3a26'), H('#9a7650'), .6 * r * vn(u * 16, v * 64, 16, 64) + .1); });
  T.glow = ctxTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,200,120,1)'); gr.addColorStop(.4, 'rgba(255,130,50,.5)'); gr.addColorStop(1, 'rgba(255,90,20,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  T.flame = ctxTex(64, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, h, 0, 0);
    gr.addColorStop(0, 'rgba(255,230,140,1)'); gr.addColorStop(.35, 'rgba(255,150,40,.95)'); gr.addColorStop(1, 'rgba(200,40,0,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(w / 2, 0);
    g.bezierCurveTo(w, h * .35, w * .85, h, w / 2, h); g.bezierCurveTo(w * .15, h, 0, h * .35, w / 2, 0); g.fill();
  });
  // sign boards: generic green boards, bilingual place names
  const signTex = (ar, en) => ctxTex(512, 192, (g, w, h) => {
    g.fillStyle = '#1f5a3a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#f2f0e8'; g.lineWidth = 12; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#f2f0e8'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 72px sans-serif'; g.direction = 'rtl'; g.fillText(ar, w / 2, h * .38);
    g.direction = 'ltr'; g.font = 'bold 52px sans-serif'; g.fillText(en, w / 2, h * .76);
  });

  const std = o => patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...o }), 'props-std', []);
  const basic = o => patch(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...o }), 'props-basic', []);
  return {
    goat: std({ map: T.goat, roughness: .95 }),
    stripe: std({ map: T.stripe, roughness: .9 }),
    rug: std({ map: T.rug, roughness: .95 }),
    cloth: std({ color: 0x7a2418, roughness: 1 }),
    leather: std({ color: 0x4a2a18, roughness: .7 }),
    fur: std({ map: T.fur, roughness: 1 }),
    wood: std({ map: T.wood, roughness: .8 }),
    sleeper: std({ map: T.wood, color: 0x7a6050, roughness: .85 }),
    plaster: std({ map: T.plaster, roughness: .95 }),
    stone: std({ map: T.stone, roughness: .9 }),
    iron: std({ map: T.iron, roughness: .6, metalness: .25 }),
    paint: std({ map: T.iron, color: 0x2a2b2e, roughness: .5, metalness: .3 }),
    tank: std({ color: 0xd8d4c8, roughness: .45, metalness: .2 }),
    steel: std({ color: 0x9a9ca0, roughness: .35, metalness: .6 }),
    rubber: std({ color: 0x1b1b1d, roughness: .9 }),
    barrel: std({ map: T.iron, color: 0xffffff, roughness: .55, metalness: .25 }),
    frond: std({ color: 0x4d6b2b, roughness: .75 }),
    bark: std({ map: T.bark, roughness: .9 }),
    sign1: std({ map: signTex('وادي رم', 'Wadi Rum'), roughness: .6 }),
    sign2: std({ map: signTex('العقبة', 'Aqaba'), roughness: .6 }),
    sign3: std({ map: signTex('محطة الحجاز', 'Hejaz Station'), roughness: .6 }),
    win: patch(new THREE.MeshStandardMaterial({ color: 0x20262c, roughness: .3 }), 'props-win', WIN_EDITS,
      { uIZen: SKYU.uZen, uIHor: SKYU.uHor, uIGlow: SKYU.uGlow, uISun: SKYU.uSun, uINight: NIGHT }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xffc070 }),     // lanterns, station and door lamps (HDR at night)
    head: new THREE.MeshBasicMaterial({ color: 0xfff2dc }),     // locomotive headlight
    ember: new THREE.MeshBasicMaterial({ color: 0xff6619 }),    // fire embers
    void: std({ color: 0x2a1e16, roughness: 1 }),
    water: std({ color: 0x0d2a33, roughness: .08 }),
    glow: basic({ map: T.glow, color: 0xffa050, opacity: .9 }),
    flame: basic({ map: T.flame, color: 0xffd080, opacity: 1 }),
  };
}

/* ---------- geometry ---------- */
const I4 = new THREE.Matrix4();
function tm(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
}
const mul = (a, b) => new THREE.Matrix4().multiplyMatrices(a, b);
const bx = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, s) => new THREE.CylinderGeometry(rt, rb, h, s, 1);
const sph = (r, w, h) => new THREE.SphereGeometry(r, w, h);
const cone = (r, h, s) => new THREE.ConeGeometry(r, h, s, 1);
const tor = (r, t, a, b) => new THREE.TorusGeometry(r, t, a, b);
// add a geometry to the object transform O with local offset and rotation/scale
function part(ch, key, g, O, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) { ch.add(key, g, mul(O, tm(x, y, z, rx, ry, rz, sx, sy, sz))); }
// window pane on a wall: its outer face points along local +z, turned by ry about y (0 front, PI back, ±PI/2 sides)
function pane(ch, O, x, y, z, ry, w, h) {
  const M = mul(O, tm(x, y, z, 0, ry, 0)), c = new THREE.Vector3().applyMatrix4(M);
  ch.paneAdd('win', bx(w, h, .06), M, [c.x, c.y, c.z, w / 2, h / 2]);
}
// lantern on a bracket: an HDR globe, recorded as a glow point
function lamp(cx, ch, O, x, y, z, power = 1, col = '#ffc070') {
  part(ch, 'iron', bx(.06, .06, .3), O, x, y + .15, z - .15);
  part(ch, 'lamp', sph(.16, cx.Q ? 10 : 7, 6), O, x, y, z);
  glowAt(cx, O, x, y, z, power, col);
}
// tapered cylinder from a to b (object-local points)
function tube(ch, key, O, a, b, ra, rb, sides) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length(); if (L < 1e-4) return;
  const M = new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1));
  ch.add(key, new THREE.CylinderGeometry(rb, ra, L, sides, 1), mul(O, M));
}
// parametric surface f(u,v) -> [x,y,z], with normals and uv
function grid(nu, nv, f) {
  const P = [], U = [], I = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { P.push(...f(i / nu, j / nv)); U.push(i / nu, j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; I.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I); g.computeVertexNormals(); return g;
}
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();
function addGeo(a, g, M, kv) {
  const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, nm = _nm.getNormalMatrix(M), base = a.v, n = P.count;
  for (let k = 0; k < n; k++) {
    _v.fromBufferAttribute(P, k).applyMatrix4(M); a.p.push(_v.x, _v.y, _v.z);
    _n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize(); a.n.push(_n.x, _n.y, _n.z);
    a.uv.push(U ? U.getX(k) : 0, U ? U.getY(k) : 0);
    if (kv) a.k.push(...kv);   // pane centre xyz and half size xy, for interior mapping
  }
  const I = g.index;
  if (I) for (let k = 0; k < I.count; k++) a.i.push(base + I.getX(k)); else for (let k = 0; k < n; k++) a.i.push(base + k);
  a.v += n;
}
function toGeo(a) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(a.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(a.uv, 2)); g.setIndex(new THREE.Uint32BufferAttribute(a.i, 1));
  if (a.k.length) {
    const kc = [], ks = [];
    for (let k = 0; k < a.k.length; k += 5) { kc.push(a.k[k], a.k[k + 1], a.k[k + 2]); ks.push(a.k[k + 3], a.k[k + 4]); }
    g.setAttribute('aKey', new THREE.Float32BufferAttribute(kc, 3)); g.setAttribute('aSz', new THREE.Float32BufferAttribute(ks, 2));
  }
  return g;
}
// one site (or road/rail group): merged geometry per material, plus instanced repeats
class Chunk {
  constructor() { this.geo = new Map(); this.inst = new Map(); }
  acc(key) { let a = this.geo.get(key); if (!a) this.geo.set(key, a = { p: [], n: [], uv: [], i: [], k: [], v: 0 }); return a; }
  add(key, g, M) { addGeo(this.acc(key), g, M); }
  paneAdd(key, g, M, kv) { addGeo(this.acc(key), g, M, kv); }
  tri(key, a, b, c) {
    const A = this.acc(key), e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const L = Math.hypot(n[0], n[1], n[2]) || 1; n = n.map(x => x / L);
    for (const p of [a, b, c]) { A.p.push(p[0], p[1], p[2]); A.n.push(n[0], n[1], n[2]); }
    A.uv.push(0, 0, 1, 0, 0, 1); A.i.push(A.v, A.v + 1, A.v + 2); A.v += 3;
  }
  push(name, mat, g, M, col) {
    let I = this.inst.get(name); if (!I) this.inst.set(name, I = { mat, g, m: [], c: [] });
    I.m.push(M); if (col) I.c.push(col);
  }
}
function emit(cx, ch, parent) {
  for (const [key, a] of ch.geo) {
    if (!a.i.length) continue;
    const m = new THREE.Mesh(toGeo(a), cx.MAT[key]); m.castShadow = m.receiveShadow = true; parent.add(m);
    cx.tally.t += a.i.length / 3;
  }
  for (const I of ch.inst.values()) {
    if (!I.m.length) continue;
    const im = new THREE.InstancedMesh(I.g, cx.MAT[I.mat], I.m.length);
    I.m.forEach((M, k) => { im.setMatrixAt(k, M); if (I.c.length) im.setColorAt(k, I.c[k]); });
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = im.receiveShadow = true; parent.add(im);
    cx.tally.t += (I.g.index ? I.g.index.count : I.g.attributes.position.count) / 3 * I.m.length;
  }
}
const placeAt = (o, M) => { M.decompose(o.position, o.quaternion, o.scale); return o; };

/* ---------- placement frames ---------- */
// local frame of a site: x is across (left +x), z forward, yaw about y
function frame(s) {
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  const X = (lx, lz) => s.x + lx * c + lz * n, Z = (lx, lz) => s.z - lx * n + lz * c;
  return {
    s, X, Z,
    Y: (lx, lz) => heightAt(X(lx, lz), Z(lx, lz)),
    // object matrix at local (lx,lz), turned by rot, lifted ly above the ground
    at(lx, lz, rot = 0, ly = 0) { const x = X(lx, lz), z = Z(lx, lz); return tm(x, heightAt(x, z) + ly, z, 0, s.yaw + rot, 0); },
  };
}
// resample a polyline every `step` metres, with heading and arc length s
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
function nearestRail(x, z, maxD) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < RAIL.length; i++) { const d = Math.hypot(RAIL[i].x - x, RAIL[i].z - z); if (d < bd) { bd = d; best = i; } }
  if (best < 0 || bd > maxD) return null;
  const a = RAIL[Math.max(0, best - 2)], b = RAIL[Math.min(RAIL.length - 1, best + 2)];
  return { x: RAIL[best].x, z: RAIL[best].z, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}

/* ---------- objects ---------- */
function tent(cx, ch, O, L, Wd, H, E) {
  const S = cx.Q ? 6 : 4, hw = Wd / 2, roofY = x => E + (H - E) * (1 - (x / hw) ** 2);
  // black goat-hair roof, billowed and sagging along the ridge
  ch.add('goat', grid(cx.Q ? 14 : 10, cx.Q ? 18 : 12, (u, v) => {
    const x = (u - .5) * Wd, z = (v - .5) * L;
    return [x, roofY(x) - .14 * Math.sin(v * Math.PI) + .05 * Math.sin(u * 9 + v * 3), z];
  }), O);
  // gable ends: front striped, back black
  for (const e of [-1, 1]) ch.add(e > 0 ? 'stripe' : 'goat', grid(8, 4, (u, v) => [(u - .5) * Wd, v * roofY((u - .5) * Wd), e * L / 2]), O);
  // striped side cloths, below the roof edge
  for (const sx of [-1, 1]) ch.add('stripe', grid(10, 3, (u, v) => [sx * hw, v * E * .62, (u - .5) * L * .92]), O);
  for (const z of [-L * .25, L * .25]) tube(ch, 'wood', O, [0, 0, z], [0, H - .08, z], .06, .05, S + 2);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tube(ch, 'leather', O, [sx * hw, E * .95, sz * L * .3], [sx * (hw + 1.8), 0, sz * (L * .3 + 1.2)], .025, .025, 4);
  ch.add('rug', bx(Wd * .78, .03, L * .62), mul(O, tm(0, .02, 0)));
}

// camel: body, head (pivot at the neck base) and tail (pivot at the rump) are separate so they can move
function camel(cx, grp, x, y, z, yaw, rest, saddle, ph) {
  const S = cx.Q ? 14 : 9, SP = cx.Q ? [16, 12] : [10, 8];
  const body = new Chunk(), head = new Chunk(), tail = new Chunk();
  const yT = rest ? .95 : 1.35, yH = rest ? 1.45 : 2.0, pn = rest ? [0, 1.25, .95] : [0, 1.7, .95];
  const hc = rest ? [0, 1.9, 1.75] : [0, 2.6, 1.8], tp = rest ? [0, 1.15, -1.3] : [0, 1.6, -1.3], top = rest ? 1.42 : 1.9;
  const Oh = tm(-pn[0], -pn[1], -pn[2]), Ot = tm(-tp[0], -tp[1], -tp[2]);
  // body: torso, hump, chest
  part(body, 'fur', sph(1, ...SP), I4, 0, yT, 0, 0, 0, 0, .62, rest ? .45 : .55, 1.35);
  part(body, 'fur', sph(1, ...SP), I4, 0, yH, -.15, 0, 0, 0, .4, rest ? .38 : .42, .5);
  part(body, 'fur', sph(1, ...SP), I4, 0, yT - .05, .85, 0, 0, 0, .5, .5, .45);
  // legs: standing, or folded when resting
  for (const sx of [-1, 1]) for (const zf of [.7, -.8]) {
    const lx = sx * .26;
    if (!rest) {
      tube(body, 'fur', I4, [lx, 1.15, zf], [lx, .55, zf], .13, .1, S);
      tube(body, 'fur', I4, [lx, .55, zf], [lx, .08, zf + .03], .1, .07, S);
      part(body, 'leather', cyl(.085, .085, .08, S), I4, lx, .04, zf + .03);
    } else {
      const kz = zf + (zf > 0 ? .3 : -.15), fz = zf + (zf > 0 ? -.15 : .1);
      tube(body, 'fur', I4, [lx, .8, zf], [lx, .12, kz], .13, .1, S);
      tube(body, 'fur', I4, [lx, .12, kz], [lx, .06, fz], .1, .07, S);
    }
  }
  if (saddle) {
    part(body, 'cloth', bx(1, .06, 1.25), I4, 0, top + .03, .05);
    part(body, 'leather', bx(.5, .22, .7), I4, 0, top + .16, .05);
    for (const sx of [-1, 1]) part(body, 'cloth', bx(.06, .5, 1), I4, sx * .53, top - .22, .05);
  }
  // head and neck, pivot at the neck base
  tube(head, 'fur', Oh, pn, [0, hc[1] - .05, hc[2] - .25], .24, .17, S);
  part(head, 'fur', sph(1, ...SP), Oh, hc[0], hc[1], hc[2], 0, 0, 0, .16, .18, .36);
  part(head, 'fur', sph(1, ...SP), Oh, 0, hc[1] - .08, hc[2] + .32, 0, 0, 0, .13, .14, .18);
  for (const sx of [-1, 1]) part(head, 'fur', cone(.045, .22, 6), Oh, sx * .1, hc[1] + .2, hc[2] - .12, -.35, 0, sx * .3);
  // tail, pivot at the rump
  tube(tail, 'fur', Ot, tp, [0, tp[1] - .45, tp[2] - .5], .05, .03, S);
  part(tail, 'fur', sph(.13, 8, 6), Ot, 0, tp[1] - .5, tp[2] - .55, 0, 0, 0, .9, 1.4, .9);

  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw; grp.add(g);
  emit(cx, body, g);
  const hg = new THREE.Group(); hg.position.set(pn[0], pn[1], pn[2]); emit(cx, head, hg); g.add(hg);
  const tg = new THREE.Group(); tg.position.set(tp[0], tp[1], tp[2]); emit(cx, tail, tg); g.add(tg);
  cx.anim.camels.push({ hg, tg, ph });
}

const FLAME = new THREE.PlaneGeometry(1.2, 1.6).translate(0, .8, 0);
function addFire(cx, parent, M, ph) {
  const flames = [0, Math.PI / 2].map(r => { const m = new THREE.Mesh(FLAME, cx.MAT.flame); placeAt(m, M); m.rotateY(r); parent.add(m); return m; });
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 4.5).rotateX(-Math.PI / 2), cx.MAT.glow);
  placeAt(disc, mul(M, tm(0, .05, 0))); parent.add(disc);
  cx.anim.fires.push({ flames, disc, ph });
  glowAt(cx, M, 0, .9, 0, 3, '#ff9a40');
}

// steam locomotive, origin on rail top, nose along +z
function loco(cx, ch, O) {
  const S = cx.Q ? 12 : 8;
  part(ch, 'paint', bx(2.0, .4, 6.2), O, 0, .7, .4);
  part(ch, 'paint', cyl(.62, .62, 5, S), O, 0, 1.95, .4, Math.PI / 2);
  part(ch, 'paint', cyl(.62, .62, .9, S), O, 0, 1.95, 3.25, Math.PI / 2);
  part(ch, 'paint', cyl(.18, .3, .9, S), O, 0, 3.2, 3.2);
  part(ch, 'steel', cyl(.34, .34, .08, S), O, 0, 3.68, 3.2);
  part(ch, 'steel', sph(.33, S, 6), O, 0, 2.55, 1.3, 0, 0, 0, 1, .7, 1);
  part(ch, 'paint', bx(2.2, 2.5, 2.4), O, 0, 2.3, -2.6);
  part(ch, 'paint', bx(2.4, .15, 2.6), O, 0, 3.6, -2.6);
  part(ch, 'iron', bx(1.8, .5, 1.2), O, 0, .5, 4.3, -.45);
  part(ch, 'iron', bx(1.6, .18, .2), O, 0, .85, 4.2);
  for (const z of [-1.2, 0, 1.2]) for (const sx of [-1, 1]) part(ch, 'paint', cyl(.55, .55, .16, S), O, sx * 1.05, .55, z, 0, 0, Math.PI / 2);
  for (const z of [2.9, -2.6]) for (const sx of [-1, 1]) part(ch, 'paint', cyl(.42, .42, .16, S), O, sx * 1, .42, z, 0, 0, Math.PI / 2);
  part(ch, 'head', sph(.3, S, 6), O, 0, 1.95, 3.05);   // headlight on the smokebox
  glowAt(cx, O, 0, 1.95, 3.1, 2, '#fff2dc');
}
function wagon(cx, ch, O, z) {
  const S = cx.Q ? 12 : 8;
  part(ch, 'iron', bx(2.3, 1.5, 5.4), O, 0, 1.45, z);
  part(ch, 'iron', bx(2.4, .25, 5.6), O, 0, .6, z);
  for (const dz of [-1.9, 1.9]) for (const sx of [-1, 1]) part(ch, 'paint', cyl(.42, .42, .16, S), O, sx * .95, .42, z + dz, 0, 0, Math.PI / 2);
  // three windows a side
  for (const sx of [-1, 1]) for (const dz of [-1.8, 0, 1.8]) pane(ch, O, sx * 1.17, 1.75, z + dz, sx * Math.PI / 2, 1, .8);
}

/* ---------- sites ---------- */
function siteCamp(s, cx, ch, g) {
  const f = frame(s), S = cx.Q ? 12 : 8;
  tent(cx, ch, f.at(-4.2, -2, .2), 7.5, 4.6, 2.6, 1.5);
  tent(cx, ch, f.at(5.5, 1, -.45), 6, 3.9, 2.25, 1.35);
  ch.add('rug', bx(2.6, .03, 1.6), f.at(-3.2, 7, .2, .02));
  ch.add('rug', bx(2.2, .03, 1.4), f.at(4.4, 6.4, -.45, .02));
  // fire ring, logs, teapot
  const fo = f.at(.5, 4.4);
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; part(ch, 'stone', sph(.19, S, 6), fo, Math.cos(a) * .75, .08, Math.sin(a) * .75, 0, 0, 0, 1, .55, 1); }
  [0.4, 1.6, 2.7].forEach((r, i) => part(ch, 'wood', cyl(.055, .06, .9, 8), fo, (i - 1) * .18, .09, (i - 1) * .12, Math.PI / 2, r, 0));
  const to = f.at(1.35, 4.35, 0, .25);
  part(ch, 'steel', sph(.1, S, 6), to, 0, .1, 0, 0, 0, 0, 1, .85, 1);
  part(ch, 'steel', cyl(.05, .05, .02, 8), to, 0, .2, 0);
  tube(ch, 'steel', to, [.09, .1, 0], [.2, .24, 0], .022, .012, 5);
  part(ch, 'steel', tor(.06, .012, 6, 10), to, -.11, .12, 0);
  // water tank on four legs
  const wt = f.at(-9, 4);
  for (const [x, z] of [[-.55, -.55], [.55, -.55], [-.55, .55], [.55, .55]]) part(ch, 'iron', cyl(.05, .05, 1.5, 6), wt, x, .75, z);
  part(ch, 'tank', cyl(.85, .85, 1.5, S), wt, 0, 2.3, 0);
  part(ch, 'tank', cone(.9, .45, S), wt, 0, 3.275, 0);
  cx.colliders.push({ x: f.X(-9, 4), z: f.Z(-9, 4), r: 1 });
  // parked trailer, long axis along z
  const tr = f.at(9.5, -6.5, .3);
  part(ch, 'iron', bx(1.9, .25, 3.6), tr, 0, .62, 0);
  part(ch, 'paint', bx(1.8, 1.4, 3.4), tr, 0, 1.5, 0);
  part(ch, 'paint', bx(1.85, .1, 3.45), tr, 0, 2.23, 0);
  tube(ch, 'iron', tr, [0, .6, -1.8], [0, .6, -2.6], .05, .05, 6);
  for (const sx of [-1, 1]) for (const z of [-1.1, 1.1]) part(ch, 'rubber', cyl(.45, .45, .28, S), tr, sx * .98, .45, z, 0, 0, Math.PI / 2);
  cx.colliders.push({ x: f.X(9.5, -6.5), z: f.Z(9.5, -6.5), r: 2 });
  // barrels and tyres (instanced)
  const bc = ['#2f5f8a', '#a8402a', '#3c6b3c', '#8a7a3a'];
  [[-6.5, -1.5, .3], [-7.4, -.2, 1.1], [11.5, -2, 2]].forEach(([x, z, r], i) => ch.push('barrel', 'barrel', cx.PROTO.barrel, f.at(x, z, r, .475), new THREE.Color(bc[i % 4])));
  [[6, -9], [6.6, -8.6], [12, -9.5], [-12.8, 6]].forEach(([x, z]) => ch.push('tyre', 'rubber', cx.PROTO.tyre, f.at(x, z, x * .37, .11)));
  // fire, with embers drifting above the logs
  addFire(cx, g, fo, 0);
  const er = rng(41);
  for (let i = 0; i < 14; i++) {
    const a = er() * 6.283, d = .15 + er() * .6, k = .6 + er() * .6;
    ch.push('ember', 'ember', cx.PROTO.ember, mul(fo, tm(Math.cos(a) * d, .08 + er() * .5, Math.sin(a) * d, 0, 0, 0, k, k, k)));
  }
  // camels: resting and standing, some saddled
  [[-12, -6, .6, 1, 0], [-9.2, -8.3, 2.3, 1, 1], [-14.5, -1, -.8, 0, 0], [-15.8, -4.8, .3, 0, 1], [-12.8, -10.6, 1.8, 0, 0]]
    .forEach(([x, z, r, rest, sad], i) => camel(cx, g, f.X(x, z), f.Y(x, z), f.Z(x, z), s.yaw + r, !!rest, !!sad, i * 1.7));
}

function siteStation(s, cx, ch) {
  const S = cx.Q ? 12 : 8, t = nearestRail(s.x, s.z, 200);
  // when there is track nearby, the station is set beside it and lines up with it
  const f = t ? frame({ x: t.x - 9 * Math.cos(t.yaw), z: t.z + 9 * Math.sin(t.yaw), yaw: t.yaw }) : frame(s);
  const O = f.at(0, 0);
  part(ch, 'stone', bx(6.5, 4.4, 14), O, 0, 2.2, 0);
  part(ch, 'iron', bx(7, .3, 14.6), O, 0, 4.55, 0);
  for (const z of [-7.1, 7.1]) part(ch, 'stone', bx(7, .5, .35), O, 0, 4.9, z);
  for (const x of [-3.4, 3.4]) part(ch, 'stone', bx(.35, .5, 14.6), O, x, 4.9, 0);
  for (const sx of [1, -1]) for (const z of [-4.5, -1.5, 1.5, 4.5]) {
    pane(ch, O, sx * 3.27, 2.5, z, sx > 0 ? Math.PI / 2 : -Math.PI / 2, 1.1, 1.7);
    part(ch, 'stone', bx(.14, .22, 1.4), O, sx * 3.3, 3.5, z);
  }
  part(ch, 'wood', bx(.06, 2.6, 1.2), O, 3.27, 1.3, 0);
  for (const z of [-6.3, 6.3]) lamp(cx, ch, O, 3.6, 3.7, z, 1);   // wall lamps either side of the windows
  cx.colliders.push({ x: f.X(0, -4), z: f.Z(0, -4), r: 3.6 }, { x: f.X(0, 4), z: f.Z(0, 4), r: 3.6 });
  // platform beside the track, and a board facing the track
  part(ch, 'stone', bx(3.2, .6, 30), f.at(5.5, 0), 0, .3, 0);
  part(ch, 'sign3', bx(.12, 1, 3), f.at(3.6, -12), 0, 2.6, 0);
  for (const z of [-1.2, 1.2]) part(ch, 'iron', cyl(.05, .05, 2.2, 6), f.at(3.6, -12), 0, 1.1, z);
  // lamp post at the platform edge
  const fp = f.at(7.2, 6);
  part(ch, 'iron', cyl(.06, .06, 4, 6), fp, 0, 2, 0);
  lamp(cx, ch, fp, 0, 4.1, 0, 1);
  // water tower
  const wtw = f.at(-8, 6);
  for (const [x, z] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) part(ch, 'iron', cyl(.16, .16, 6.4, 6), wtw, x, 3.2, z);
  part(ch, 'tank', cyl(2.2, 2.2, 3, S), wtw, 0, 7.9, 0);
  part(ch, 'tank', cone(2.4, 1, S), wtw, 0, 9.9, 0);
  cx.colliders.push({ x: f.X(-8, 6), z: f.Z(-8, 6), r: 2.6 });
  // old locomotive and three wagons on the track
  if (t) {
    const ft = frame({ x: t.x, z: t.z, yaw: t.yaw }), Ot = ft.at(0, 0, 0, .33);
    loco(cx, ch, Ot);
    cx.colliders.push({ x: ft.X(0, 0), z: ft.Z(0, 0), r: 1.8 });
    for (let k = 0; k < 3; k++) {
      const z = -8 - k * 7.8;
      wagon(cx, ch, Ot, z);
      cx.colliders.push({ x: ft.X(0, z), z: ft.Z(0, z), r: 1.6 });
    }
  }
}

function siteVillage(s, cx, ch) {
  const f = frame(s), S = cx.Q ? 12 : 8, r = rng(77);
  const spots = [[-16, -10], [-4, -12], [8, -9], [-14, 3], [-2, 1], [11, 4], [2, 14], [-9, 15]];
  spots.forEach(([x, z], k) => {
    const w = 5 + r() * 3, d = 4.5 + r() * 2, h = 3 + r() * 1.2, wall = k % 3 === 2 ? 'stone' : 'plaster';
    const O = f.at(x, z, (r() - .5) * .3);
    part(ch, wall, bx(w, h, d), O, 0, h / 2, 0);
    part(ch, wall, bx(w + .3, .25, d + .3), O, 0, h + .12, 0);
    for (const sz of [-1, 1]) part(ch, wall, bx(w + .3, .5, .14), O, 0, h + .5, sz * (d / 2 + .07));
    for (const sx of [-1, 1]) part(ch, wall, bx(.14, .5, d + .3), O, sx * (w / 2 + .07), h + .5, 0);
    part(ch, 'paint', bx(.9, 2, .06), O, -w * .22, 1, d / 2 + .03);
    // panes: front beside the door, two at the back, one on each side wall
    pane(ch, O, w * .22, h * .58, d / 2 + .03, 0, .95, .85);
    for (const sx of [-1, 1]) pane(ch, O, sx * w * .25, h * .58, -d / 2 - .03, Math.PI, .85, .85);
    for (const sx of [-1, 1]) pane(ch, O, sx * (w / 2 + .03), h * .58, 0, sx * Math.PI / 2, .85, .85);
    if (k % 2 === 0) lamp(cx, ch, O, -w * .22, 2.4, d / 2 + .25, 1);   // lamp over the door
    part(ch, 'tank', cyl(.85, .85, 1.3, S), O, -w * .2, h + .9, -d * .15);
    part(ch, 'tank', cone(.9, .45, S), O, -w * .2, h + 1.8, -d * .15);
    part(ch, 'iron', cyl(.03, .03, 1.1, 6), O, w * .3, h + .8, -d * .25);
    part(ch, 'tank', sph(.5, S, 6), O, w * .3, h + 1.42, -d * .25, .7, 0, 0, 1, .3, 1);
    cx.colliders.push({ x: f.X(x, z), z: f.Z(x, z), r: Math.hypot(w, d) / 2 * .9 });
  });
}

function siteRuin(s, cx, ch) {
  const f = frame(s), O = f.at(0, 0), S = cx.Q ? 12 : 8, r = rng(13);
  part(ch, 'stone', bx(16, .9, 4.2), O, 0, .45, 0);                 // plinth
  part(ch, 'stone', bx(13.5, 8.2, 2.4), O, 0, 5, -.6);              // back wall
  part(ch, 'void', bx(2.4, 3.4, .3), O, 0, 2.9, .55);               // recessed niche
  for (const x of [-4.8, -1.6, 1.6, 4.8]) {
    part(ch, 'stone', cyl(.42, .4, 6.6, S), O, x, 4.2, 1.7);
    part(ch, 'stone', bx(1, .4, 1), O, x, 1.1, 1.7);
    part(ch, 'stone', bx(1, .5, 1), O, x, 7.75, 1.7);
    cx.colliders.push({ x: f.X(x, 1.7), z: f.Z(x, 1.7), r: .55 });
  }
  part(ch, 'stone', bx(13.8, 1, 1.4), O, 0, 8.2, 1.6);              // entablature
  part(ch, 'stone', bx(13.8, .5, 1.4), O, 0, 9, 1.6);               // frieze
  for (const x of [-5.6, -2.8, 0, 2.8, 5.6]) part(ch, 'stone', bx(.5, .4, .3), O, x, 9, 2.45);  // carved blocks
  const sh = new THREE.Shape(); sh.moveTo(-7, 9.25); sh.lineTo(7, 9.25); sh.lineTo(0, 11.4); sh.closePath();
  ch.add('stone', new THREE.ExtrudeGeometry(sh, { depth: 1.4, bevelEnabled: false }).translate(0, 0, .9), O);  // pediment
  // broken pillars and a fallen drum
  for (let k = 0; k < 4; k++) {
    const x = 8.2 + k * 1.2, hh = 1.2 + r() * 2.8;
    part(ch, 'stone', cyl(.42, .42, hh, S), O, x, hh / 2 + .9, 1.7);
    cx.colliders.push({ x: f.X(x, 1.7), z: f.Z(x, 1.7), r: .55 });
  }
  part(ch, 'stone', cyl(.42, .42, 1.2, S), O, 10.6, .42, -2.2, 0, 0, Math.PI / 2);
  for (let k = 0; k < 6; k++) part(ch, 'stone', bx(.6, .4, .5), O, -9.5 - r() * 3, .2, -3 + r() * 6, 0, r() * 6, 0);
}

function sitePalms(s, cx, ch) {
  const f = frame(s), S = cx.Q ? 12 : 8, r = rng(31);
  // stone well with a wooden frame and pulley
  part(ch, 'stone', cyl(1.5, 1.5, .9, S), f.at(0, 0), 0, .45, 0);
  part(ch, 'water', cyl(1.15, 1.15, .02, S), f.at(0, 0), 0, .8, 0);
  for (const sx of [-1, 1]) part(ch, 'wood', cyl(.08, .08, 2.6, 6), f.at(0, 0), sx * 1.1, 1.3, 0);
  part(ch, 'wood', bx(2.5, .14, .14), f.at(0, 0), 0, 2.62, 0);
  part(ch, 'iron', tor(.2, .035, 6, 12), f.at(0, 0), 0, 2.3, .2);
  tube(ch, 'leather', f.at(0, 0), [0, 2.4, .2], [0, .8, .2], .015, .015, 4);
  cx.colliders.push({ x: f.X(0, 0), z: f.Z(0, 0), r: 1.6 });
  // date palms, instanced
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * Math.PI * 2 + r() * .4, d = 7 + r() * 6.5, lx = Math.cos(a) * d, lz = Math.sin(a) * d;
    const M = f.at(lx, lz, r() * 6.28), sc = .9 + r() * .35;
    const SM = mul(M, tm(0, 0, 0, 0, 0, 0, sc, sc, sc));
    ch.push('palm-bark', 'bark', cx.PROTO.palmTrunk, SM);
    ch.push('palm-frond', 'frond', cx.PROTO.palmFrond, SM);
    cx.colliders.push({ x: f.X(lx, lz), z: f.Z(lx, lz), r: .4 });
  }
}

function siteArch(s, cx, ch) {
  const f = frame(s), r = rng(9);
  for (let i = 0; i < 6; i++) {
    const a = r() * 6.28, d = 5 + r() * 9, sc = .7 + r() * .5;
    ch.push('cairn', 'stone', cx.PROTO.cairn, mul(f.at(Math.cos(a) * d, Math.sin(a) * d, r() * 6.28), tm(0, 0, 0, 0, 0, 0, sc, sc, sc)));
  }
}

// stone arch bridge: arch barrel along x, deck along z, so the road crosses the wadi
function siteBridge(s, cx, ch) {
  const f = frame(s), O = f.at(0, 0), R = 3.6, Ri = 2.6, span = 7;
  ch.add('stone', grid(12, 12, (u, v) => { const th = v * Math.PI; return [(u - .5) * span, R * Math.sin(th), R * Math.cos(th)]; }), O);
  ch.add('stone', grid(12, 12, (u, v) => { const th = v * Math.PI; return [(u - .5) * span, Ri * Math.sin(th), Ri * Math.cos(th)]; }), O);
  for (const z of [-(R + .3), R + .3]) part(ch, 'stone', bx(span + .6, 3.6, 1.3), O, 0, 1.8, z);
  part(ch, 'stone', bx(span + .6, .6, 2 * R + 2), O, 0, 3.9, 0);
  for (const sx of [-1, 1]) part(ch, 'stone', bx(.35, .7, 2 * R + 2), O, sx * 3.6, 4.55, 0);
}

const SITE = { camp: siteCamp, station: siteStation, village: siteVillage, ruin: siteRuin, palms: sitePalms, arch: siteArch, bridge: siteBridge };

/* ---------- road and railway ---------- */
// poles with crossarms, three sagging wires per span, and road signs every nine poles
function buildRoad(cx, root) {
  if (ROAD.length < 2) return;
  const P = resample(ROAD, 55).slice(0, 121), per = 6;
  for (let c0 = 0; c0 < P.length; c0 += per) {
    const ch = new Chunk(), gr = new THREE.Group(); root.add(gr);
    for (let i = c0; i < Math.min(P.length, c0 + per); i++) {
      const p = P[i], c = Math.cos(p.yaw), s = Math.sin(p.yaw);
      const b1 = [p.x - c * 7.5, p.z + s * 7.5], y1 = heightAt(b1[0], b1[1]);
      const O = tm(b1[0], y1, b1[1], 0, p.yaw, 0);
      part(ch, 'wood', cyl(.13, .16, 10, cx.Q ? 10 : 6), O, 0, 5, 0);
      part(ch, 'wood', bx(2.2, .16, .16), O, 0, 9.3, 0);
      cx.colliders.push({ x: b1[0], z: b1[1], r: .35 });
      if (i + 1 < P.length) {
        const q = P[i + 1], c2 = Math.cos(q.yaw), s2 = Math.sin(q.yaw);
        const b2 = [q.x - c2 * 7.5, q.z + s2 * 7.5], y2 = heightAt(b2[0], b2[1]);
        for (const off of [-.9, 0, .9]) {
          const A = [b1[0] + c * off, y1 + 9.3, b1[1] - s * off], B = [b2[0] + c2 * off, y2 + 9.3, b2[1] - s2 * off];
          let prev = A;
          for (let k = 1; k <= 3; k++) {
            const t = k / 3, pt = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t - .9 * 4 * t * (1 - t), A[2] + (B[2] - A[2]) * t];
            tube(ch, 'steel', I4, prev, pt, .02, .02, 4); prev = pt;
          }
        }
      }
      if (i % 9 === 4) {
        const sb = [p.x - c * 5.5, p.z + s * 5.5], sy = heightAt(sb[0], sb[1]), SO = tm(sb[0], sy, sb[1], 0, p.yaw + Math.PI, 0);
        part(ch, 'iron', cyl(.05, .05, 2.4, 6), SO, -1, 1.2, 0);
        part(ch, 'iron', cyl(.05, .05, 2.4, 6), SO, 1, 1.2, 0);
        part(ch, i % 18 === 4 ? 'sign1' : 'sign2', bx(2.6, 1.3, .12), SO, 0, 2.8, 0);
      }
    }
    emit(cx, ch, gr);
  }
}

// rails on sleepers along railPts; sleepers are instanced, rails merged per 140 m group
function buildRail(cx, root) {
  if (RAIL.length < 2) return;
  const P = resample(RAIL, .7), n = P.length, Hs = P.map(p => heightAt(p.x, p.z));
  const groups = new Map();
  const chunkAt = k => { let ch = groups.get(k); if (!ch) { ch = new Chunk(); groups.set(k, ch); const gr = new THREE.Group(); root.add(gr); ch.gr = gr; } return ch; };
  for (let k = 0; k < n; k++) {
    const p = P[k], ch = chunkAt(Math.floor(p.s / 140));
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1), dl = Math.hypot(P[b].x - P[a].x, P[b].z - P[a].z) || 1;
    const pitch = Math.atan2(Hs[b] - Hs[a], dl);
    ch.push('sleeper', 'sleeper', cx.PROTO.sleeper, tm(p.x, Hs[k] + .12, p.z, -pitch, p.yaw, 0));
    if (k % 4 === 0 && k + 4 < n) {
      const q = P[k + 4], len = Math.hypot(q.x - p.x, q.z - p.z), yaw = Math.atan2(q.x - p.x, q.z - p.z);
      const pit = Math.atan2(Hs[k + 4] - Hs[k], len), mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2, my = (Hs[k] + Hs[k + 4]) / 2 + .265;
      const rc = Math.cos(yaw), rs = Math.sin(yaw);
      for (const sg of [-1, 1]) ch.add('steel', bx(.07, .13, len + .06), tm(mx - rc * .72 * sg, my, mz + rs * .72 * sg, -pit, yaw, 0));
    }
  }
  for (const ch of groups.values()) emit(cx, ch, ch.gr);
}

// shared prototypes for instanced repeats (sleepers, barrels, tyres, cairns, palms)
function protos(Q) {
  const S = Q ? 12 : 8, pal = palmProto(Q);
  const ch = new Chunk();
  [[.3, .14, .45], [.24, .36, .5], [.18, .52, .5], [.13, .64, .6]].forEach(([r, y, k]) => part(ch, 'stone', sph(1, S, 6), I4, 0, y, 0, 0, 0, 0, r, r * k, r));
  return {
    sleeper: bx(2.6, .16, .26), barrel: cyl(.42, .4, .95, S), tyre: tor(.3, .11, 8, Q ? 14 : 10).rotateX(Math.PI / 2),
    cairn: toGeo(ch.acc('stone')), palmTrunk: pal.bark, palmFrond: pal.frond, ember: sph(.045, 6, 4),
  };
}
function palmProto(Q) {
  const ch = new Chunk(), S = Q ? 10 : 7, r = rng(5);
  const pts = []; for (let k = 0; k <= 8; k++) { const t = k / 8; pts.push([.9 * t * t, 8.5 * t, .2 * Math.sin(t * 3)]); }
  for (let k = 0; k < 8; k++) tube(ch, 'bark', I4, pts[k], pts[k + 1], .32 - .16 * k / 8, .32 - .16 * (k + 1) / 8, S);
  const T = pts[8];
  for (let i = 0; i < 10; i++) {
    const phi = i / 10 * Math.PI * 2 + r() * .4, dx = Math.cos(phi), dz = Math.sin(phi), Lf = 4 + r() * 1.2;
    const sp = t => [T[0] + dx * Lf * t, T[1] + Lf * (.55 * t - .45 * t * t), T[2] + dz * Lf * t];
    for (let k = 1; k <= 11; k++) {
      const t = k / 12, Pp = sp(t), Pn = sp(t + .02), d = [Pn[0] - Pp[0], Pn[1] - Pp[1], Pn[2] - Pp[2]];
      const dl = Math.hypot(d[0], d[1], d[2]) || 1, D = d.map(x => x / dl), lf = 1.2 * (1 - .4 * t);
      for (const sg of [-1, 1]) {
        const side = [-dz * sg, 0, dx * sg];
        ch.tri('frond', Pp, [Pp[0] + D[0] * .3, Pp[1] + D[1] * .3, Pp[2] + D[2] * .3], [Pp[0] + side[0] * lf, Pp[1] - lf * .45, Pp[2] + side[2] * lf]);
      }
    }
  }
  return { bark: toGeo(ch.acc('bark')), frond: toGeo(ch.acc('frond')) };
}

function update(cx, time, night) {
  NIGHT.value = night ? 1 : 0;
  // emissives: HDR values (above 1) at night so the bloom catches them
  cx.MAT.lamp.color.setRGB(1, .75, .42).multiplyScalar(night ? 5 : 1.2);
  cx.MAT.head.color.setRGB(1, .97, .85).multiplyScalar(night ? 8 : 1.5);
  cx.MAT.ember.color.setRGB(1, .4, .1).multiplyScalar(night ? 6 : 1);
  cx.MAT.flame.color.setRGB(1, .82, .5).multiplyScalar(night ? 4 : 1.2);
  cx.MAT.glow.color.setRGB(1, .63, .31).multiplyScalar(night ? 3 : .8);
  for (const c of cx.anim.camels) {
    c.hg.rotation.x = .05 * Math.sin(time * .7 + c.ph);
    c.hg.rotation.z = .03 * Math.sin(time * .45 + c.ph * 1.7);
    c.tg.rotation.y = .25 * Math.sin(time * 1.3 + c.ph);
    c.tg.rotation.x = .08 * Math.sin(time * .9 + c.ph * 2);
  }
  for (const fi of cx.anim.fires) {
    const amp = night ? 1.25 : .8, sy = amp * (1 + .12 * Math.sin(time * 9 + fi.ph) + .06 * Math.sin(time * 23 + fi.ph * 2));
    for (const m of fi.flames) m.scale.set(1 + .04 * Math.sin(time * 7 + fi.ph), sy, 1);
    fi.disc.material.opacity = night ? .85 : .3;
  }
}

export function makeProps(q) {
  const Q = q ? 1 : 0;
  const MAT = makeMaterials(); for (const k in MAT) if (MAT[k]?.isMaterial) MAT[k].name = k;
  const root = new THREE.Group(); root.name = 'props';
  const cx = { Q, MAT, PROTO: protos(Q), colliders: [], glows: [], anim: { camels: [], fires: [] }, tally: { t: 0 } };
  for (const id of Object.keys(SITE)) {
    const s = SITES.find(v => v.id === id); if (!s) continue;   // a missing site is skipped
    const g = new THREE.Group(); g.name = id; root.add(g);
    const ch = new Chunk();
    SITE[id](s, cx, ch, g);
    emit(cx, ch, g);
  }
  buildRoad(cx, root);
  buildRail(cx, root);
  return {
    group: root,
    colliders: cx.colliders,
    glows: cx.glows.slice(0, 12),   // [{x,y,z,power,color}] world positions of fire, lamps and headlight
    tris: cx.tally.t,   // triangles drawn, instances counted
    update: (time, sunVec, night) => update(cx, time, !!night),   // sunVec is reserved for sun-driven shading
  };
}
