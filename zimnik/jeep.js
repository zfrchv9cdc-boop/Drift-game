// The expedition 4x4: an original body-on-frame wagon built in code. Body coordinates: y up from the static ground, z forward, x left.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { patch, LITE, FAST, U } from './world.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
let lv = 0;   // level being built: 0 full, 1 phones and tablets, 2 far cars
const PI = Math.PI, TAU = PI * 2, Y = V3(0, 1, 0), Z = V3(0, 0, 1);

/* ---------- own tiling noise (r: blotches, g: other blotches, b: grain) ---------- */
let noiseTex = null;
function jeepNoise() {
  if (noiseTex) return noiseTex;
  const n = 256, a = new Uint8Array(n * n * 4); let s = 77; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const layer = c => { const g = Float32Array.from({ length: c * c }, rnd); return (u, v) => { const x = u * c, y = v * c, i = x | 0, j = y | 0, f = x - i, h = y - j, sx = f * f * (3 - 2 * f), sy = h * h * (3 - 2 * h), at = (p, q) => g[((q % c) * c) + (p % c)]; return lerp(lerp(at(i, j), at(i + 1, j), sx), lerp(at(i, j + 1), at(i + 1, j + 1), sx), sy); }; };
  const set = () => { const l = [8, 16, 32, 64].map(layer); return (u, v) => (l[0](u, v) * 8 + l[1](u, v) * 4 + l[2](u, v) * 2 + l[3](u, v)) / 15; };
  const A = set(), B = set(), C = layer(128);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = (j * n + i) * 4, u = i / n, v = j / n; a[o] = clamp((A(u, v) - .5) * 420 + 128, 0, 255); a[o + 1] = clamp((B(u, v) - .5) * 420 + 128, 0, 255); a[o + 2] = C(u, v) * 200 + rnd() * 55; a[o + 3] = 255; }
  noiseTex = new THREE.DataTexture(a, n, n); noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping; noiseTex.magFilter = THREE.LinearFilter; noiseTex.minFilter = THREE.LinearMipmapLinearFilter; noiseTex.generateMipmaps = true; noiseTex.anisotropy = 4; noiseTex.needsUpdate = true; return noiseTex;
}

let drops = null;
function rainDrops() {   // tex/drops-n.png: normal xy of drops and trickles; the effect stays off until it has loaded
  if (!drops) { const has = { value: 0 }, map = { value: null }; drops = { map, has }; map.value = new THREE.TextureLoader().load(new URL('./tex/drops-n.png', import.meta.url).href, () => { has.value = 1; }, undefined, () => {}); map.value.wrapS = map.value.wrapT = THREE.RepeatWrapping; }
  return drops;
}

/* ---------- shader layer: clearcoat grain, edge chips, mud, snow, wet, sun factor ----------
   uMode 0 body, 1 wheel, 2 chassis and axles, 3 cabin (stays clean), 4 glass */
const EDITS = [
  ['vertexShader', 'common', 'attribute vec4 aP; varying vec3 vO,vWN,vON; varying vec4 vP;', 'after'],
  ['vertexShader', 'project_vertex', 'vO=position; vON=objectNormal; vP=aP; vWN=transformedNormal*mat3(viewMatrix);', 'after'],
  ['fragmentShader', 'common', `varying vec3 vO,vWN,vON; varying vec4 vP; uniform sampler2D uJN,jDropMap,jSplat; uniform mat3 normalMatrix; uniform vec4 uLamp; uniform float uRev,uDirt,uSnow,uWet,uLit,uMode,uPaint,jRain,jDropHas,jTime; float gM,gS,gChip,gT,gD; vec3 gDn;
    vec3 jBump(vec3 n,float h){ vec3 a=dFdx(-vViewPosition), b=dFdy(-vViewPosition), R1=cross(b,n), R2=cross(n,a); float det=dot(a,R1); return normalize(abs(det)*n-sign(det)*(dFdx(h)*R1+dFdy(h)*R2)); }`, 'after'],
  ['fragmentShader', 'color_fragment', /* glsl */`
    float n1=texture2D(uJN,vO.zy*.62+vO.x*.37).r, n2=texture2D(uJN,vO.zx*2.3+vO.y*1.7).g, grain=texture2D(uJN,vO.zy*5.+vO.x*4.3).b, streak=texture2D(uJN,vec2(vO.z*.22+n1*.05,vO.y*2.6+vO.x*1.9)).g;
    gM=0.; gS=0.; gChip=0.; gT=0.; gD=0.; gDn=vec3(0.);
    if(uPaint>.5){ gChip=step(.5,vP.x)*step(.66,grain*.55+n2*.45); diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.16,.16,.15),vec3(.13,.05,.02),step(.62,n1)),gChip); }
    else { float t=vP.w; if(t>.5&&t<1.5) diffuseColor.rgb*=.78+.44*grain; else if(t>1.5&&t<2.5) diffuseColor.rgb*=.72+.56*texture2D(uJN,vO.xy*11.+vO.z*9.).b; else if(t>2.5) diffuseColor.rgb*=.9+.2*grain; }
    vec4 sp=vec4(0.); if(uMode==0.||uMode==4.){ vec3 fa=abs(vON); vec2 q; if(fa.y>fa.x&&fa.y>fa.z) q=vec2(1.,1.)+vec2((vO.x+1.)*.5,(vO.z+2.2)/4.4); else if(fa.x>fa.z) q=vec2(vON.x>0.?0.:1.,0.)+vec2((vO.z+2.2)/4.4,vO.y*.5); else q=vec2(vON.z>0.?2.:0.,vON.z>0.?0.:1.)+vec2((vO.x+1.)*.5,vO.y*.5); vec2 cl=floor(clamp(q,vec2(0.),vec2(2.99,1.99))); sp=texture2D(jSplat,(cl+clamp(q-cl,.004,.996))/vec2(3.,2.)); sp.rg=smoothstep(.22,.55,sp.rg+(grain-.5)*.22*step(.05,sp.rg)); if(fa.y>.7&&vON.y<0.||abs(vO.x)>1.) sp=vec4(0.); }
    if(uMode!=3.){
      float thick=0., arch=0.;
      if(uMode==0.||uMode==4.){
        float low=1.-smoothstep(.42,1.55,vO.y), behind=0.;
        for(int i=0;i<2;i++){ float wz=i==0?1.3:-1.3, d=length(vec2(vO.z-wz,vO.y-.5))-.62; arch=max(arch,exp(-pow(max(d,0.)*3.6,2.))); float b=wz-vO.z; behind=max(behind,smoothstep(-.3,.45,b)*exp(-max(b-.6,0.)*1.5)); }
        thick=low*.55+behind*(1.-smoothstep(.6,1.75,vO.y))*.55+arch*.45+smoothstep(-1.7,-2.,vO.z)*(1.-smoothstep(.8,2.1,vO.y))*.3;
      } else thick=uMode==1.?.8:.9;
      float dn=thick*1.25+(n1-.5)*.75+(streak-.5)*.55+(n2-.5)*.3;
      float film=smoothstep(.55,.95,dn+(uDirt-.6)*.9), spot=step(.74,n2*.6+grain*.4)*smoothstep(.1,.7,thick+uDirt*.3-.25);
      gM=clamp(max(film,spot)*smoothstep(0.,.25,uDirt),0.,1.); gT=clamp(thick*1.1+(n1-.5)*.8+sp.a*.7,0.,1.); gM=max(gM,sp.r);
      vec3 mud=mix(vec3(.17,.12,.075),vec3(.040,.026,.016),clamp(gT*.85+uWet*.5-.15,0.,1.))*(.75+.5*grain);
      diffuseColor.rgb=mix(diffuseColor.rgb,mud,gM*(uMode==4.?.9:.62+.36*gT));
      vec3 wn=normalize(vWN); float up=smoothstep(.45,.93,wn.y);
      float sv=up*1.05+arch*(uMode==0.?.3:0.)+(n1-.5)*.75+(n2-.5)*.35;
      gS=smoothstep(.0,.2,sv-1.42+uSnow*1.05)*step(.01,uSnow); gS=max(gS*(1.-sp.r),sp.g);
      if(uMode==1.) gS*=.35;
      float swept=0.; if(uMode==4.&&vO.z>.3&&vO.y>1.38){ for(int i=0;i<2;i++){ vec2 q=vO.xy-vec2(i==0?.62:-.12,1.385); float r=length(q), a=atan(q.y,-q.x); swept=max(swept,step(.08,r)*(1.-smoothstep(.52,.55,r))*step(-.08,a)*(1.-smoothstep(1.62,1.7,a))); } gM*=1.-.92*swept; gS*=1.-swept; }
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.74,.77,.82)*(.92+.16*grain),gS);
      float rain=smoothstep(0.,.4,jRain)*jDropHas*(1.-gS);
      if(rain>0.&&(uMode==0.||uMode==4.)){
        vec3 an=abs(vON), T=vec3(1,0,0), Bn=vec3(0,1,0); vec2 q=vO.xy; float run=jTime*.035;
        if(an.y>an.x&&an.y>an.z){ q=vO.xz*1.3; Bn=vec3(0,0,1); run=0.; } else if(an.x>an.z){ q=vO.zy; T=vec3(0,0,1); }
        vec2 d=texture2D(jDropMap,q*2.1+vec2(0.,run)).rg*2.-1.; gD=smoothstep(.06,.18,length(d))*rain*(1.-.9*swept); gDn=normalMatrix*(T*d.x+Bn*d.y)*gD;
        diffuseColor.rgb*=1.-.12*gD;
      }
    }
    diffuseColor.rgb*=1.-.28*uWet*(1.-gS)*(uMode==3.?0.:1.);
    if(uMode==4.) diffuseColor.a=mix(diffuseColor.a+gD*.16,.96,max(gM*.9,gS));`, 'after'],
  ['fragmentShader', 'roughnessmap_fragment', `roughnessFactor=uPaint>.5?roughness:vP.y; if(uMode==4.) roughnessFactor=.02; roughnessFactor=mix(roughnessFactor,roughnessFactor*.45,uWet*(uMode==3.?0.:1.)); roughnessFactor=mix(roughnessFactor,.55,gChip); roughnessFactor=mix(roughnessFactor,mix(.95,.32,clamp(uWet+gT*.35-.2,0.,1.)),gM); roughnessFactor=mix(roughnessFactor,.72,gS); roughnessFactor=mix(roughnessFactor,.04,gD);`, 'after'],
  ['fragmentShader', 'metalnessmap_fragment', 'metalnessFactor=(uPaint>.5?metalness:(uMode==4.?0.:vP.z))*(1.-gM)*(1.-gS); metalnessFactor=mix(metalnessFactor,.6,gChip*(1.-gM));', 'after'],
  ['fragmentShader', 'normal_fragment_maps', `{ float h=gM*(texture2D(uJN,vO.zy*3.1+vO.x*2.).r*.012+.004)+gS*(.012+texture2D(uJN,vO.xz*2.2).r*.016);
      if(uPaint<.5&&vP.w>.5&&vP.w<2.5) h+=texture2D(uJN,vO.zy*9.+vO.x*7.).b*.0006; normal=normalize(jBump(normal,h)+gDn*.6); }`, 'after'],
  ['fragmentShader', 'emissivemap_fragment', '#ifdef USE_COLOR\nif(uPaint<.5) { float e=max(-vP.w,0.); vec3 ec=vColor.rgb; if(e>1.) e=.03+uLamp.x*3.4; else if(e>.4) e=.05+.5*min(uLamp.x,1.)+uLamp.y*2.6; else if(e>.3) e=.03+(vO.x>0.?max(uLamp.z,0.):max(uLamp.w,0.))*4.2; else if(e>.1) e=.02+uRev*3.; totalEmissiveRadiance+=ec*e*(1.-gM*.85)*(1.-gS); }\n#endif', 'after'],
  ['fragmentShader', 'lights_physical_fragment', '#ifdef USE_CLEARCOAT\nmaterial.clearcoat*=(1.-gM)*(1.-gS)*(1.-gChip);\n#endif', 'after'],
  ['fragmentShader', 'clearcoat_normal_fragment_maps', '#ifdef USE_CLEARCOAT\nclearcoatNormal=jBump(clearcoatNormal,texture2D(uJN,vO.zy*2.6+vO.x*2.2).b*.00045+gM*.004+gS*.012);\nclearcoatNormal=normalize(clearcoatNormal+gDn*.75);\n#endif', 'after'],
  ['fragmentShader', 'aomap_fragment', `reflectedLight.directDiffuse*=uLit; reflectedLight.directSpecular*=uLit; { float ao=mix(1.,.5+.5*smoothstep(.2,1.,vO.y),1.-smoothstep(-.3,.8,normalize(vWN).y)); if(uMode==1.||uMode==2.) ao=.7; reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=ao;
#ifdef USE_CLEARCOAT
    clearcoatSpecularDirect*=uLit; clearcoatSpecularIndirect*=mix(ao,1.,.3);
#endif
    }`, 'after'],
];

/* ---------- small geometry helpers ---------- */
const clean = g => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv', 'color', 'aP'].includes(k)) o.deleteAttribute(k); o.clearGroups(); if (!o.attributes.uv) o.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(o.attributes.position.count * 2), 2)); return o; };
const move = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz))); return g.translate(x, y, z); };
function mirrorX(g) { const o = g.index ? g.toNonIndexed() : g.clone(); o.scale(-1, 1, 1); for (const a of Object.values(o.attributes)) { const n = a.itemSize, A = a.array; for (let i = 0; i < a.count; i += 3) for (let k = 0; k < n; k++) { const p = (i + 1) * n + k, q = (i + 2) * n + k, t = A[p]; A[p] = A[q]; A[q] = t; } } return o; }
// box with flat chamfers on every edge
function cbox(w, h, d, b = .008) {
  if (lv > 1) return new THREE.BoxGeometry(w, h, d);
  b = Math.min(b, w * .45, h * .45, d * .45); const p = [], x = w / 2, y = h / 2, z = d / 2;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) p.push(V3(sx * x, sy * (y - b), sz * (z - b)), V3(sx * (x - b), sy * y, sz * (z - b)), V3(sx * (x - b), sy * (y - b), sz * z));
  return new ConvexGeometry(p);
}
const cyl = (r, len, axis = 'y', n = 16, r2 = r) => { const g = new THREE.CylinderGeometry(r2, r, len, lv > 1 ? Math.max(5, n * .4 | 0) : lv ? Math.max(6, n * .7 | 0) : n); if (axis === 'x') g.rotateZ(-PI / 2); if (axis === 'z') g.rotateX(PI / 2); return g; };
const tube = (pts, r, seg = 24, closed = false, sides = 7) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => V3(...p)), closed, 'catmullrom', .08), lv > 1 ? Math.max(3, seg / 4 | 0) : lv ? Math.ceil(seg * .65) : seg, r, lv > 1 ? 4 : lv ? 5 : sides, closed);
const rodBetween = (a, b, r, n = 8) => { const A = V3(...a), d = V3(...b).sub(A), L = d.length(), g = new THREE.CylinderGeometry(r, r, L, n); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d.normalize())); return g.translate(...A.addScaledVector(d, L / 2).toArray()); };
const poly = (pts, holes = []) => { const s = new THREE.Shape(pts.map(p => new THREE.Vector2(...p))); for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(...p)))); return s; };
// polygon with rounded corners
function round(pts, r, n = 3) {
  const out = [], m = pts.length;
  for (let i = 0; i < m; i++) { const p = pts[i], a = pts[(i + m - 1) % m], b = pts[(i + 1) % m], u = [a[0] - p[0], a[1] - p[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v), k = Math.min(r / lu, .45), l = Math.min(r / lv, .45), s = [p[0] + u[0] * k, p[1] + u[1] * k], e = [p[0] + v[0] * l, p[1] + v[1] * l];
    for (let j = 0; j <= n; j++) { const t = j / n, q = 1 - t; out.push([q * q * s[0] + 2 * q * t * p[0] + t * t * e[0], q * q * s[1] + 2 * q * t * p[1] + t * t * e[1]]); } }
  return out;
}
const rrect = (x0, x1, y0, y1, r) => round([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], r);
// offset a convex loop outward by d
function grow(l, d) { const cx = l.reduce((s, p) => s + p[0], 0) / l.length, cy = l.reduce((s, p) => s + p[1], 0) / l.length; return l.map(([x, y]) => [x + Math.sign(x - cx) * d, y + Math.sign(y - cy) * d]); }
// pressed panel: the outline is kept exactly, edges get a real bevel (flagged in aP for paint chips). Extrudes along +z from 0 to t.
function panel(shape, t, b = .009) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(.001, t - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 16, steps: 1 }); g.translate(0, 0, b);
  const N = g.attributes.normal, e = new Float32Array(N.count * 4); for (let i = 0; i < N.count; i++) { const nz = Math.abs(N.getZ(i)); if (nz > .15 && nz < .93) e[i * 4] = 1; } g.setAttribute('aP', new THREE.BufferAttribute(e, 4)); return g;
}
// panel drawn in side view (z, y), outer face at x
const sidePanel = (shape, x, t, b) => { const g = panel(shape, t, b); g.rotateY(-PI / 2); return g.translate(x, 0, 0); };
// panel drawn in plan view (x, z), top face at y
const planPanel = (shape, y, t, b) => { const g = panel(shape, t, b); g.rotateX(PI / 2); return g.translate(0, y, 0); };
// panel drawn in front view (x, y), from z back to z + t
const facePanel = (shape, z, t, b) => panel(shape, t, b).translate(0, 0, z);

/* ---------- finishes for the shared solid material: [colour, roughness, metalness, grain type or -glow] ---------- */
const F = {
  satin: ['#101112', .46, .35, 3], frame: ['#0c0d0e', .55, .4, 3], black: ['#0b0b0c', .7, 0, 0], plastic: ['#141516', .62, 0, 1], rubber: ['#151515', .86, 0, 1], seal: ['#070707', .55, 0, 0],
  steel: ['#8d9094', .38, .9, 3], cast: ['#4a4c4e', .55, .7, 1], chrome: ['#e8eaec', .07, 1, 0], disc: ['#74767a', .42, .9, 3], rust: ['#4a2a18', .72, .5, 1], copper: ['#7a5638', .42, .8, 3],
  red: ['#a01a12', .38, .2, 0], yellow: ['#d29a0c', .36, .3, 0], cal: ['#9d2016', .4, .2, 0], white: ['#d8d6ce', .42, 0, 0],
  lamp: ['#fff4d8', .2, 0, -1.6], tail: ['#c4120a', .12, 0, -.45], amber: ['#e07a00', .14, 0, -.35], reverse: ['#cfd3d6', .12, .2, -.12],
  seat: ['#2b2a27', .92, 0, 2], seat2: ['#6d5636', .9, 0, 2], stitch: ['#c9a86a', .8, 0, 0], trim: ['#35352f', .75, 0, 1], dash: ['#1b1c1d', .68, 0, 1], liner: ['#77736a', .95, 0, 2], carpet: ['#1c1a18', .98, 0, 2],
  skin: ['#3a2a1c', .75, 0, 1], sleeve: ['#3d4632', .92, 0, 2], canvas: ['#5c5a38', .95, 0, 2], tarp: ['#2d4352', .7, 0, 2], wood: ['#8a6238', .7, 0, 1], jerry: ['#48512a', .45, .2, 0], orange: ['#c4560c', .5, 0, 0], rope: ['#c23a12', .85, 0, 2],
};

// rings and balls with segment counts that follow the level
const torus = (R, r, a = 6, b = 18, arc) => new THREE.TorusGeometry(R, r, lv > 1 ? 3 : lv ? Math.max(4, a - 2) : a, lv > 1 ? Math.max(5, b / 3 | 0) : lv ? Math.max(8, b * .7 | 0) : b, arc);
const ball = (r, a = 12, b = 8, ...rest) => new THREE.SphereGeometry(r, lv > 1 ? Math.max(6, a / 3 | 0) : lv ? Math.max(8, a * .7 | 0) : a, lv > 1 ? Math.max(3, b / 3 | 0) : lv ? Math.max(5, b * .7 | 0) : b, ...rest);

/* ================= the steering wheel's travel, shared by every car ================= */
const GRIP = 1.75, REGRIP = .5, SLIDE = .7;   // hands go with the rim to about 100 degrees, then ease back and take it again
function handTurn(a, lag = 0) {
  const s = Math.sign(a), m = Math.abs(a) - GRIP - lag; if (m <= 0) return [a, 0];
  const top = GRIP + lag, back = REGRIP + lag, p = m % (SLIDE + top - back);
  if (p >= SLIDE) return [s * (back + p - SLIDE), 0];
  const k = p / SLIDE; return [s * (top - (top - back) * k * k * (3 - 2 * k)), Math.sin(k * PI)];
}

/* ================= Kedr's cabin: a used Siberian 4x4, seen from the driver's seat ================= */
let kedrSheets = null;
// one printed sheet for faces, symbols and paper; a second one says what glows at night
function kedrPrint() {
  if (kedrSheets) return kedrSheets;
  const make = () => { const c = document.createElement('canvas'); c.width = 1024; c.height = 512; return [c, c.getContext('2d')]; };
  const [c, g] = make(), [e, h] = make(), both = fn => { fn(g, false); fn(h, true); };
  g.fillStyle = '#151617'; g.fillRect(0, 0, 1024, 512); h.fillStyle = '#000'; h.fillRect(0, 0, 1024, 512);
  const text = (x, t, px, X, Y, col, font = 'Arial, sans-serif') => { x.fillStyle = col; x.font = `bold ${px}px ${font}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, X, Y); };
  // instrument cluster: 2000 px a metre, x from body +.6 (screen left) to +.2, y from 1.47 down to 1.30
  const X = bx => (.6 - bx) * 2000, Yy = by => (1.47 - by) * 2000;
  both((x, lit) => {
    if (!lit) { x.fillStyle = '#1a1b1c'; x.fillRect(0, 0, 800, 340); }
    const ink = lit ? '#b9e6c0' : '#e6e1cf';
    const dial = (bx, by, r, label, nums, red) => {
      const cx = X(bx), cy = Yy(by), R = r * 2000;
      if (!lit) { x.fillStyle = '#08090a'; x.beginPath(); x.arc(cx, cy, R, 0, TAU); x.fill(); }
      const at = (f, k) => { const a = -PI * .75 + f * PI * 1.5; return [cx + Math.sin(a) * R * k, cy - Math.cos(a) * R * k]; };
      const n = (nums.length - 1) * (R > 80 ? 4 : 2);
      for (let i = 0; i <= n; i++) { const f = i / n, major = i % (n / (nums.length - 1)) === 0; x.strokeStyle = red && f >= red[0] && f <= red[1] ? '#e0452c' : ink; x.lineWidth = major ? Math.max(3, R * .035) : 2; x.beginPath(); x.moveTo(...at(f, .9)); x.lineTo(...at(f, major ? .73 : .81)); x.stroke(); }
      if (R > 80) nums.forEach((t, i) => text(x, t, R * .15 | 0, ...at(i / (nums.length - 1), .56), ink));
      else { text(x, nums[0], 15, ...at(.02, .45), ink); text(x, nums[nums.length - 1], 15, ...at(.98, .45), ink); }
      text(x, label, R > 80 ? 20 : 14, cx, cy + R * (R > 80 ? .42 : .48), ink);
    };
    dial(.505, 1.398, .058, 'km/h', ['0', '20', '40', '60', '80', '100', '120', '140', '160']);
    dial(.295, 1.398, .058, 'x1000', ['0', '1', '2', '3', '4', '5', '6'], [.8, 1]);
    dial(.4, 1.438, .027, 'FUEL', ['E', '', 'F'], [0, .15]);
    dial(.4, 1.38, .027, '\u00b0C', ['40', '', '120'], [.82, 1]);
    dial(.4, 1.322, .027, 'OIL', ['0', '', '8'], [0, .1]);
    if (!lit) { x.fillStyle = '#d8d3c0'; x.fillRect(X(.505) - 42, Yy(1.398) + 28, 84, 18); text(x, '0 8 6 4 1 2', 15, X(.505), Yy(1.398) + 37, '#111'); }
  });
  // paper map (folded, much used): 224 x 340 at x 800
  g.fillStyle = '#d9cfae'; g.fillRect(800, 0, 224, 340); g.fillStyle = '#b7c49a';
  for (const [x, y, r] of [[850, 60, 44], [960, 130, 58], [880, 250, 50], [990, 290, 30]]) { g.beginPath(); g.ellipse(x, y, r, r * .7, .6, 0, TAU); g.fill(); }
  g.strokeStyle = '#5f86a8'; g.lineWidth = 7; g.beginPath(); g.moveTo(800, 90); g.bezierCurveTo(900, 130, 850, 210, 1024, 230); g.stroke();
  g.strokeStyle = '#b0402c'; g.lineWidth = 3; g.setLineDash([9, 5]); g.beginPath(); g.moveTo(830, 320); g.lineTo(890, 200); g.lineTo(960, 170); g.lineTo(975, 40); g.stroke(); g.setLineDash([]);
  g.strokeStyle = 'rgba(80,60,30,.35)'; g.lineWidth = 2; for (const x of [875, 950]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 340); g.stroke(); } g.beginPath(); g.moveTo(800, 170); g.lineTo(1024, 170); g.stroke();
  text(g, 'ZIMNIK  1:100 000', 17, 912, 18, '#3a3226');
  // radio: 420 x 110 at (0, 340)
  g.fillStyle = '#1d1e20'; g.fillRect(0, 340, 420, 110); g.fillStyle = '#04110c'; g.fillRect(96, 354, 228, 52);
  both((x, lit) => { text(x, 'FM 101.4', 34, 210, 381, lit ? '#8cf7b0' : '#4fbf78', 'monospace'); for (let i = 0; i < 6; i++) { x.fillStyle = lit ? '#2b6b46' : '#2a2c2f'; x.fillRect(100 + i * 38, 418, 30, 18); text(x, String(i + 1), 13, 115 + i * 38, 427, lit ? '#cfe' : '#bbb'); } });
  for (const x of [48, 372]) { g.fillStyle = '#0c0c0d'; g.beginPath(); g.arc(x, 392, 34, 0, TAU); g.fill(); g.strokeStyle = '#8c8e90'; g.lineWidth = 4; g.stroke(); g.fillStyle = '#d8d6ce'; g.fillRect(x - 2, 362, 5, 18); }
  text(g, 'VOL', 13, 48, 440, '#bbb'); text(g, 'TUNE', 13, 372, 440, '#bbb');
  // heater panel: 420 x 130 at (420, 340): three sliders
  g.fillStyle = '#202123'; g.fillRect(420, 340, 420, 130);
  both((x, lit) => {
    const ink = lit ? '#7fae8a' : '#d8d6ce';
    [['AIR', 362], ['HEAT', 402], ['FAN', 442]].forEach(([t, y], i) => {
      text(x, t, 18, 460, y, ink); if (!lit) { x.fillStyle = '#050505'; x.fillRect(500, y - 4, 310, 8); }
      if (i === 1) { x.fillStyle = '#3d74c8'; x.fillRect(500, y + 9, 150, 6); x.fillStyle = '#c8432e'; x.fillRect(660, y + 9, 150, 6); }
      else for (let k = 0; k < 4; k++) text(x, i ? String(k) : ['o', '\u25bd', '\u25b3', '\u224b'][k], 13, 505 + k * 100, y + 13, ink);
    });
  });
  // switch legends, 64 x 62 each at y 450: headlamps, fog lamp, hazard, rear wiper, 4x4, cigar lighter
  for (let i = 0; i < 6; i++) both((x, lit) => {
    const cx = i * 64 + 32, cy = 481, ink = lit ? (i === 2 ? '#c2503a' : '#8fbf9a') : (i === 2 ? '#ff7a5c' : '#e6e2d4'); if (!lit) { x.fillStyle = i === 2 ? '#3a120d' : '#111214'; x.fillRect(i * 64, 450, 64, 62); }
    x.strokeStyle = ink; x.lineWidth = 4; x.beginPath();
    if (i < 2) { x.arc(cx - 2, cy, 13, -PI / 2, PI / 2); x.closePath(); for (let k = -1; k <= 1; k++) { x.moveTo(cx - 8, cy + k * 10); x.lineTo(cx - 24, cy + k * 10 + (i ? 0 : 5)); } if (i) { x.moveTo(cx - 17, cy - 16); x.lineTo(cx - 13, cy + 16); } }
    else if (i === 2) { x.moveTo(cx, cy - 19); x.lineTo(cx + 22, cy + 16); x.lineTo(cx - 22, cy + 16); x.closePath(); }
    else if (i === 3) { x.arc(cx, cy + 12, 25, PI * 1.2, PI * 1.8); x.moveTo(cx, cy + 14); x.lineTo(cx + 14, cy - 14); }
    else if (i === 4) { x.moveTo(cx - 15, cy - 14); x.lineTo(cx - 15, cy + 14); x.moveTo(cx + 15, cy - 14); x.lineTo(cx + 15, cy + 14); x.moveTo(cx - 15, cy); x.lineTo(cx + 15, cy); x.rect(cx - 21, cy - 19, 12, 9); x.rect(cx + 9, cy - 19, 12, 9); x.rect(cx - 21, cy + 10, 12, 9); x.rect(cx + 9, cy + 10, 12, 9); }
    else { x.arc(cx, cy, 14, 0, TAU); x.moveTo(cx + 5, cy); x.arc(cx, cy, 5, 0, TAU); }
    x.stroke();
  });
  // horn button badge (840, 340) and gear pattern (968, 340)
  g.fillStyle = '#161718'; g.fillRect(840, 340, 128, 128); g.strokeStyle = '#b9b6aa'; g.lineWidth = 4; g.beginPath(); g.arc(904, 404, 52, 0, TAU); g.stroke();
  g.beginPath(); g.moveTo(904, 366); g.lineTo(880, 420); g.lineTo(928, 420); g.closePath(); g.moveTo(904, 392); g.lineTo(904, 438); g.stroke(); text(g, 'KEDR', 18, 904, 450, '#d8d4c4');
  g.fillStyle = '#1b1b1c'; g.fillRect(968, 340, 56, 72); g.strokeStyle = '#ddd'; g.lineWidth = 2; g.beginPath(); for (const x of [980, 996, 1012]) { g.moveTo(x, 360); g.lineTo(x, 392); } g.moveTo(980, 376); g.lineTo(1012, 376); g.stroke();
  ['1', '3', '5'].forEach((t, i) => text(g, t, 12, 980 + i * 16, 351, '#eee')); ['2', '4', 'R'].forEach((t, i) => text(g, t, 12, 980 + i * 16, 402, '#eee'));
  const tex = cv => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  return kedrSheets = [tex(c), tex(e)];
}

function kedrCabin({ put, add, box, bins, flush, F, M, mk, interior, col, wetOn }) {
  const K = {
    vinyl: ['#26231f', .58, 0, 1], vinyl2: ['#191817', .66, 0, 1], paint: [col, .42, .25, 3], worn: ['#6e716c', .45, .6, 3], cloth: ['#3b3a36', .97, 0, 2], cloth2: ['#6a5138', .97, 0, 2], thread: ['#8d7750', .85, 0, 0],
    leather: ['#241a14', .5, 0, 1], knob: ['#0e0e0f', .38, .05, 0], boot: ['#121111', .55, 0, 1], mat: ['#121212', .93, 0, 1], snow: ['#9aa5b0', .5, 0, 3], mud: ['#2e2014', .62, 0, 3], skin: ['#8a5a44', .66, 0, 3], nail: ['#9a6e62', .4, 0, 0],
    jacket: ['#3b4230', .95, 0, 2], cuff: ['#23261f', .98, 0, 2], glove: ['#7a5a2c', .8, 0, 1], flask: ['#2f5560', .35, .65, 3], mirror: ['#8b9aa8', .05, 1, 0], liner: ['#6f6b62', .97, 0, 2],
  };
  const PRINT = { k: 'print' }, GLASS = { k: 'dial-glass' };
  const slab = (w, h, d, x, y, z, f, rx = 0, ry = 0, rz = 0) => put(move(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz), f);
  // a picture from the printed sheet on a quad that faces the driver
  const sheet = (px, py, pw, ph) => { const q = new THREE.PlaneGeometry(1, 1), a = q.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, (px + a.getX(i) * pw) / 1024, 1 - (py + (1 - a.getY(i)) * ph) / 512); return q; };
  const print = (px, py, pw, ph, w, h, x, y, z) => add(PRINT, sheet(px, py, pw, ph).scale(w, h, 1).rotateY(PI).translate(x, y, z), '#ffffff', .5, 0, 0);
  const screw = (x, y, z) => { put(cyl(.006, .004, 'z', 8).translate(x, y, z), K.worn); slab(.008, .0015, .002, x, y, z - .0028, F.seal, 0, 0, x * 31); };
  const stitches = (a, b, n, f = K.thread) => { const A = V3(...a), d = V3(...b).sub(A), L = d.length() / n * .55, q = new THREE.Quaternion().setFromUnitVectors(Z, d.clone().normalize()); for (let i = 0; i < n; i++) { const p = A.clone().addScaledVector(d, (i + .5) / n); put(new THREE.BoxGeometry(.0017, .0017, L).applyQuaternion(q).translate(p.x, p.y, p.z), f); } };
  const pad = (r, len, axis, x, y, z, f) => { const g = new THREE.CapsuleGeometry(r, len, 4, lv ? 9 : 12); if (axis === 'x') g.rotateZ(PI / 2); if (axis === 'z') g.rotateX(PI / 2); return put(g.translate(x, y, z), f); };
  const lump = (x, y, z, sx, sy, sz, f) => put(new THREE.IcosahedronGeometry(1, 0).scale(sx, sy, sz).rotateY(x * 40 + z * 17).translate(x, y, z), f);

  /* ---- shell: floor, firewall, doors, pillars, headliner ---- */
  box(1.7, .04, 1.9, 0, .8, -.36, F.carpet, .006); box(1.7, .04, .62, 0, 1.07, -1.6, F.carpet, .006); box(1.7, .3, .03, 0, .94, -1.3, K.paint, .008);
  box(.34, .2, 1.0, 0, .89, .1, F.carpet, .07); box(1.72, .5, .03, 0, 1.05, .545, K.paint, .006); box(1.6, .02, .25, 0, .84, .42, F.rubber, .004, -.5);
  for (const s of [1, -1]) {
    const X = v => s * v;
    box(.025, .5, .93, X(.853), 1.06, .04, K.paint, .012); box(.02, .36, .84, X(.838), 1.085, .03, K.vinyl, .012);             // door skin and card
    box(.012, .17, .62, X(.826), 1.08, -.01, K.cloth, .006);
    for (const y of [1.16, 1.0]) stitches([X(.819), y, -.31], [X(.819), y, .29], 30);
    box(.025, .025, .9, X(.838), 1.305, .03, K.paint, .008); for (const z of [-.38, -.12, .14, .4]) put(cyl(.006, .008, 'x', 8).translate(X(.824), 1.288, z), K.worn);
    pad(.032, .3, 'z', X(.805), 1.135, -.07, K.vinyl2); box(.035, .022, .3, X(.82), 1.103, -.07, K.vinyl2, .008); stitches([X(.785), 1.168, -.21], [X(.785), 1.168, .07], 14);   // armrest
    put(cyl(.03, .012, 'x', 14).translate(X(.822), 1.02, .2), K.worn); put(rodBetween([X(.81), 1.02, .2], [X(.81), .975, .13], .008), F.chrome); put(cyl(.015, .035, 'x', 12).translate(X(.79), .975, .13), K.knob);   // window crank
    box(.012, .045, .13, X(.824), 1.225, .24, F.black, .006); put(rodBetween([X(.815), 1.225, .19], [X(.812), 1.225, .28], .008), F.chrome);                             // door handle
    box(.04, .13, .44, X(.815), .93, .08, K.vinyl2, .014); put(torus(.055, .007, 5, 18).rotateY(PI / 2).translate(X(.826), .95, .39), F.satin); for (let i = -2; i <= 2; i++) slab(.004, .004, .085, X(.826), .95 + i * .018, .39, F.black);
    box(.025, .26, .82, X(.845), 1.17, -.87, K.paint, .012); box(.025, .34, .62, X(.845), 1.21, -1.63, K.paint, .012); box(.24, .18, .55, X(.73), 1.18, -1.3, K.vinyl, .06);
    // pillar trim, as slim as the pillars were
    put(rodBetween([X(.875), 1.34, .5], [X(.83), 1.94, .42], .03, 10), K.liner); for (const k of [.12, .5, .88]) put(ball(.006, 8, 6).translate(X(.875 - .045 * k) - s * .031, 1.34 + .6 * k, .5 - .08 * k), F.satin);
    put(rodBetween([X(.87), 1.33, -.44], [X(.83), 1.96, -.44], .033), K.liner); put(rodBetween([X(.87), 1.33, -1.33], [X(.83), 1.96, -1.33], .033), K.liner);
    for (const z of [.12, -.85]) put(tube([[X(.8), 1.93, z + .11], [X(.75), 1.875, z + .08], [X(.75), 1.875, z - .08], [X(.8), 1.93, z - .11]], .013, 14), F.black);
    put(tube([[X(.78), .82, -.5], [X(.8), 1.6, -.52], [X(.72), 1.9, -.52], [X(.4), 1.93, -.52], [0, 1.935, -.52]], .027, 30), F.satin);
    put(tube([[X(.72), 1.9, -.52], [X(.75), 1.55, -1.1], [X(.78), 1.12, -1.5]], .022, 20), F.satin);
    // sun visors with binding and a hinge rod
    box(.54, .03, .19, X(.38), 1.925, .3, K.vinyl, .013, -.12); stitches([X(.13), 1.899, .222], [X(.63), 1.899, .222], 26); put(rodBetween([X(.12), 1.93, .39], [X(.63), 1.93, .39], .006, 8), F.satin);
  }
  slab(.07, .002, .05, .37, 1.908, .3, K.thread);   // ticket tucked in the visor strap
  slab(.022, .006, .2, .34, 1.906, .3, F.black);
  box(1.66, .015, 2.34, 0, 1.955, -.76, K.liner, .004); for (const z of [-1.5, -.95, .05]) box(1.66, .012, .025, 0, 1.944, z, K.vinyl, .004);
  for (let i = -3; i <= 3; i++) stitches([i * .2, 1.946, -1.3], [i * .2, 1.946, .2], 24, F.trim);
  box(.2, .03, .12, 0, 1.94, -.3, F.plastic, .012); box(.13, .006, .07, 0, 1.922, -.3, F.reverse, .002);
  // mirror, where it always was
  put(rodBetween([0, 1.93, .4], [0, 1.83, .36], .008), F.satin); put(ball(.013, 10, 8).translate(0, 1.83, .36), F.satin); box(.24, .075, .025, 0, 1.815, .355, F.plastic, .012); box(.222, .06, .004, 0, 1.815, .34, K.mirror, .001);

  /* ---- dashboard ---- */
  box(1.7, .2, .19, 0, 1.22, .44, K.vinyl2, .045); box(1.7, .036, .24, 0, 1.324, .42, K.vinyl, .017);                          // moulding and stitched top
  stitches([-.83, 1.343, .318], [.17, 1.343, .318], 46); stitches([.63, 1.343, .318], [.83, 1.343, .318], 9); stitches([-.83, 1.343, .334], [.17, 1.343, .334], 46);
  for (const x of [-.42, .1]) slab(.003, .002, .2, x, 1.3425, .42, F.seal);
  for (let i = 0; i < 2; i++) for (let k = 0; k < 9; k++) slab(.008, .002, .05, (i ? .34 : -.5) + k * .024, 1.343, .475, F.seal);   // demister slots
  box(1.66, .11, .05, 0, 1.075, .42, K.paint, .012);                                                                             // painted steel underneath
  for (const x of [-.8, -.62, -.2, .2, .64, .8]) screw(x, 1.11, .393); for (const x of [-.8, -.2, .2, .8]) screw(x, 1.045, .393);
  for (const x of [-.7, -.31, .27, .7]) slab(.05 + .02 * Math.abs(x), .004, .002, x, 1.038 + .05 * Math.abs(x), .3945, K.worn);     // paint rubbed through
  // instrument binnacle
  box(.424, .19, .05, .4, 1.385, .356, K.vinyl2, .022); box(.45, .024, .09, .4, 1.494, .352, K.vinyl, .011); for (const d of [-.213, .213]) box(.022, .17, .075, .4 + d, 1.395, .346, K.vinyl, .009);
  stitches([.19, 1.507, .312], [.61, 1.507, .312], 24);
  print(0, 0, 800, 340, .4, .17, .4, 1.385, .329);
  const dials = [[.505, 1.398, .058], [.295, 1.398, .058], [.4, 1.438, .027], [.4, 1.38, .027], [.4, 1.322, .027]];
  for (const [x, y, r] of dials) {
    put(torus(r + .002, r > .04 ? .0058 : .0036, 8, r > .04 ? 40 : 22).translate(x, y, .322), F.chrome); put(torus(r + .007, .0035, 5, r > .04 ? 36 : 18).translate(x, y, .327), F.satin);
    add(GLASS, new THREE.CircleGeometry(r, 24).rotateY(PI).translate(x, y, .3155), '#ffffff', 0, 0, 0);
  }
  for (const x of [.58, .557, .243, .22]) put(torus(.0095, .0025, 5, 14).translate(x, 1.457, .327), F.chrome);
  for (const [x, y] of [[.592, 1.308], [.208, 1.308]]) screw(x, y, .326);
  // centre stack: radio, switches, heater
  box(.34, .27, .06, 0, 1.183, .328, K.paint, .014); for (const x of [-.155, .155]) for (const y of [1.065, 1.302]) screw(x, y, .297);
  box(.25, .07, .012, 0, 1.268, .298, F.chrome, .003); print(0, 340, 420, 110, .24, .063, 0, 1.268, .2905);
  for (const x of [-.0925, .0925]) { put(cyl(.0125, .016, 'z', 16).translate(x, 1.268, .283), K.knob); slab(.002, .011, .002, x, 1.274, .2745, F.white); }
  for (let i = 0; i < 6; i++) { const x = .112 - i * .0448; box(.036, .036, .016, x, 1.212, .295, F.black, .005); print(i * 64, 450, 64, 62, .03, .029, x, 1.212, .2862); }
  box(.29, .098, .008, 0, 1.135, .297, F.black, .003); print(420, 340, 420, 130, .274, .085, 0, 1.135, .2925);
  [[.362, .3], [.402, .62], [.442, .45]].forEach(([py, f]) => { const x = .137 - (80 + f * 310) / 420 * .274, y = 1.135 + .0425 - (py * 1000 - 340) / 130 * .085; put(rodBetween([x, y, .292], [x, y, .274], .004, 6), F.chrome); box(.016, .011, .009, x, y, .272, F.red, .004); });
  // vents
  for (const x of [-.73, -.23, .125, .73]) {
    const y = x > -.3 && x < .2 ? 1.268 : 1.24, r = x > -.3 && x < .2 ? .038 : .05, z = .338;
    put(cyl(r, .006, 'z', 24).translate(x, y, z), F.seal); put(torus(r + .004, .008, 8, 28).translate(x, y, z - .008), F.chrome);
    for (let i = -2; i <= 2; i++) slab(2 * Math.sqrt(1 - i * i / 7) * r * .92, .0045, .016, x, y + i * r * .34, z - .01, F.satin, .45);
    box(.012, .016, .012, x + r * .15, y, z - .022, K.knob, .003);
  }
  // passenger side: grab bar, glovebox with its lid line and lock, maker's plate
  put(tube([[-.68, 1.305, .345], [-.68, 1.305, .29], [-.3, 1.305, .29], [-.3, 1.305, .345]], .012, 20), K.knob); for (const x of [-.68, -.3]) put(cyl(.022, .012, 'z', 14).translate(x, 1.305, .34), F.chrome);
  box(.44, .13, .02, -.49, 1.198, .345, K.paint, .008); for (const y of [1.265, 1.131]) slab(.45, .004, .004, -.49, y, .342, F.seal); for (const x of [-.713, -.267]) slab(.004, .135, .004, x, 1.198, .342, F.seal);
  put(cyl(.018, .014, 'z', 18).translate(-.49, 1.235, .33), F.chrome); slab(.004, .014, .003, -.49, 1.235, .322, F.seal); slab(.1, .028, .003, -.6, 1.165, .333, F.chrome); for (let i = 0; i < 3; i++) slab(.08, .003, .002, -.6, 1.173 - i * .008, .3312, F.seal);
  for (const x of [-.69, -.29]) screw(x, 1.152, .332);
  // under the wheel: key, fuse box, hand-throttle knob, loose wires
  put(cyl(.02, .02, 'z', 16).translate(.22, 1.215, .338), F.chrome); slab(.006, .026, .014, .22, 1.215, .318, F.steel); put(torus(.014, .0025, 4, 14).translate(.22, 1.18, .318), F.chrome);
  put(cyl(.014, .03, 'z', 12).translate(.62, 1.17, .33), K.knob); box(.1, .07, .03, .7, 1.055, .39, F.black, .006);
  put(tube([[.68, 1.04, .39], [.6, .97, .42], [.55, 1.02, .48]], .005, 14, false, 4), F.red); put(tube([[.72, 1.04, .39], [.64, .94, .44], [.6, 1.0, .5]], .005, 14, false, 4), F.black);
  // steering column and stalks
  put(rodBetween([.4, 1.32, .23], [.4, 1.17, .47], .03, 16), F.satin); put(rodBetween([.4, 1.31, .248], [.4, 1.262, .33], .046, 18), K.vinyl2);
  for (const s of [1, -1]) { put(rodBetween([.4 + s * .04, 1.3, .265], [.4 + s * .175, 1.32, .24], .0075, 8), F.black); put(rodBetween([.4 + s * .15, 1.316, .2445], [.4 + s * .2, 1.324, .236], .0115, 10), K.knob); put(torus(.0118, .0018, 4, 12).rotateY(PI / 2).translate(.4 + s * .172, 1.3195, .241), F.chrome); }

  /* ---- tunnel: boots, gear plate, cup holders, thermos, handbrake base ---- */
  const boot = (x, y, z, r) => { let h = 0; for (let i = 0; i < 5; i++) { const q = r * (1 - i * .16); put(torus(q * .72, q * .36, 6, 16).rotateX(PI / 2).translate(x, y + h, z), K.boot); h += q * .3; } put(torus(r * .95, .006, 5, 24).rotateX(PI / 2).translate(x, y - .012, z), F.chrome); for (const a of [0, 1.57, 3.14, 4.71]) put(cyl(.005, .006, 'y', 8).translate(x + Math.cos(a) * r * 1.02, y - .008, z + Math.sin(a) * r * 1.02), F.steel); };
  boot(.0, .995, .12, .07); boot(-.11, .995, .0, .05); boot(.1, .995, -.05, .045);
  add(PRINT, sheet(968, 340, 56, 72).rotateX(PI / 2).rotateY(PI).scale(.05, 1, .065).translate(.09, .998, .11), '#ffffff', .4, 0, 0);
  for (const x of [-.07, .07]) { put(torus(.043, .011, 6, 20).rotateX(PI / 2).translate(x, .995, -.3), F.plastic); put(cyl(.04, .004, 'y', 18).translate(x, .992, -.3), F.seal); }
  put(cyl(.037, .19, 'y', 20).translate(-.07, 1.085, -.3), K.flask); for (const y of [1.03, 1.14]) put(torus(.0375, .004, 5, 22).rotateX(PI / 2).translate(-.07, y, -.3), F.chrome); put(cyl(.031, .05, 'y', 18, .026).translate(-.07, 1.205, -.3), F.chrome);
  put(tube([[-.035, 1.15, -.3], [-.012, 1.13, -.3], [-.012, 1.06, -.3], [-.035, 1.045, -.3]], .006, 12), F.black);

  /* ---- pedals, mats, snow and mud carried in on boots ---- */
  for (const [x, w] of [[.56, .062], [.42, .092], [.27, .056]]) { box(w, .1, .025, x, .93, .41, F.steel, .008, .5); for (let i = 0; i < 4; i++) slab(w * .92, .011, .011, x, .9 + i * .022, .387 + i * .0125, F.rubber, .5); put(rodBetween([x, .93, .43], [x, 1.08, .53], .011), F.satin); }
  for (const x of [.46, -.46]) { box(.54, .012, .56, x, .826, .13, K.mat, .005); for (let i = 0; i < 11; i++) slab(.46, .006, .016, x, .835, -.1 + i * .045, F.rubber); for (const d of [-.262, .262]) slab(.014, .016, .55, x + d, .838, .13, F.rubber); }
  let q = 9; const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) { const x = (i & 1 ? .46 : -.46) + (rnd() - .5) * .42, z = .12 + (rnd() - .5) * .46, r = .006 + rnd() * .018; lump(x, .838, z, r, r * .14, r * (.6 + rnd()), i % 5 < 2 ? K.snow : K.mud); }

  /* ---- seats ---- */
  for (const x of [.4, -.4]) {
    box(.4, .12, .4, x, .9, -.14, F.satin, .02); box(.46, .06, .5, x, 1.015, -.12, K.cloth, .028); box(.27, .05, .44, x, 1.062, -.11, K.cloth2, .022);
    for (const s of [1, -1]) {
      pad(.052, .4, 'z', x + s * .19, 1.065, -.12, K.cloth); put(tube([[x + s * .19, 1.118, -.33], [x + s * .19, 1.118, .09]], .006, 8, false, 6), K.leather);
      put(new THREE.CapsuleGeometry(.055, .44, 4, lv ? 9 : 12).rotateX(-.14).translate(x + s * .19, 1.36, -.43), K.cloth);
      put(rodBetween([x + s * .188, 1.14, -.345], [x + s * .188, 1.57, -.405], .006, 6), K.leather);
      stitches([x + s * .13, 1.0885, -.32], [x + s * .13, 1.0885, .1], 22); stitches([x + s * .13, 1.12, -.372], [x + s * .13, 1.63, -.444], 26);
      put(rodBetween([x + s * .07, 1.62, -.5], [x + s * .07, 1.73, -.52], .009, 8), F.chrome);
    }
    box(.38, .62, .08, x, 1.37, -.465, K.cloth, .035, -.14); box(.26, .54, .045, x, 1.36, -.42, K.cloth2, .02, -.14);
    for (let i = 0; i < 4; i++) { slab(.26, .004, .006, x, 1.18 + i * .12, -.3718 - i * .017, K.leather, -.14); stitches([x - .12, 1.19 + i * .12, -.372 - i * .017], [x + .12, 1.19 + i * .12, -.372 - i * .017], 12); }
    pad(.062, .16, 'x', x, 1.77, -.52, K.cloth); stitches([x - .09, 1.775, -.456], [x + .09, 1.775, -.456], 10);
    put(tube([[x + .2, 1.66, -.5], [x + .02, 1.36, -.36], [x - .17, 1.09, -.24]], .012, 12, false, 4), ['#4a4c50', .8, 0, 2]); box(.03, .07, .025, x - .19, 1.09, -.22, F.red, .006);
  }
  // on the passenger seat: the map and a pair of work gloves
  add(PRINT, sheet(800, 0, 224, 340).rotateX(PI / 2).rotateY(PI).scale(.2, 1, .29).rotateY(.35).translate(-.37, 1.092, -.09), '#ffffff', .9, 0, 0);
  for (const [gx, gz, a] of [[-.5, .02, .5], [-.47, .07, -.2]]) {
    const at = g => g.rotateY(a).translate(gx, 1.11, gz);
    put(at(new THREE.SphereGeometry(1, 10, 7).scale(.045, .018, .055)), K.glove); put(at(cyl(.032, .045, 'z', 12).scale(1, .5, 1).translate(0, 0, -.065)), K.cuff);
    for (let i = 0; i < 4; i++) put(at(new THREE.CapsuleGeometry(.0105, .05, 3, 8).rotateX(PI / 2).translate(-.031 + i * .021, 0, .065 - Math.abs(i - 1.5) * .006)), K.glove);
    put(at(new THREE.CapsuleGeometry(.012, .035, 3, 8).rotateX(PI / 2).rotateY(.8).translate(.05, 0, .012)), K.glove);
  }
  // rear bench and what rides behind it
  box(1.3, .11, .42, 0, 1.04, -1.02, K.cloth, .045); box(1.3, .5, .12, 0, 1.33, -1.28, K.cloth, .05, -.12); box(1.26, .12, .34, 0, .92, -1.02, F.satin, .02);
  for (const x of [-.42, 0, .42]) { box(.3, .03, .34, x, 1.1, -1.0, K.cloth2, .012); box(.3, .36, .02, x, 1.33, -1.215, K.cloth2, .008, -.12); box(.22, .12, .08, x, 1.64, -1.34, K.cloth, .035); }
  box(.5, .3, .42, -.45, 1.24, -1.66, F.canvas, .07); box(.42, .22, .36, .35, 1.2, -1.68, F.jerry, .02); put(cyl(.09, .6, 'x', 14).translate(.1, 1.41, -1.7), F.tarp);

  /* ---- static meshes ---- */
  const [sheetTex, glowTex] = kedrPrint();
  const pm = mk('cabin-print', THREE.MeshStandardMaterial, { map: sheetTex, emissiveMap: glowTex, emissive: '#ffffff', emissiveIntensity: .1, roughness: .55, vertexColors: true }, 3);
  const mesh = (g, m, parent = interior, cast = false) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const inst = (g, m, n) => { const o = new THREE.InstancedMesh(g, m, n); o.receiveShadow = true; o.frustumCulled = false; interior.add(o); return o; };
  const take = key => { const g = mergeGeometries(bins.get(key)); bins.delete(key); return g; };
  mesh(take(PRINT), pm);
  mesh(take(GLASS), new THREE.MeshStandardMaterial({ color: '#8fa0a8', roughness: .12, transparent: true, opacity: .055, depthWrite: false, envMapIntensity: .6 })).renderOrder = 2;
  flush(interior);

  /* ---- needles and warning lamps ---- */
  const nm = new THREE.MeshStandardMaterial({ color: '#e2511c', emissive: '#ff5a1c', emissiveIntensity: .25, roughness: .5 });
  const nshape = poly([[-.028, -.16], [.028, -.16], [.011, .86], [-.011, .86]]);
  const needles = inst(mergeGeometries([new THREE.ShapeGeometry(nshape).rotateY(PI).translate(0, 0, -.02), new THREE.CircleGeometry(.11, 14).rotateY(PI).translate(0, 0, -.03)].map(g => g.index ? g.toNonIndexed() : g)), nm, 5);
  const lm = new THREE.MeshBasicMaterial({ color: '#ffffff' }), lampsM = inst(new THREE.CircleGeometry(.0085, 14).rotateY(PI), lm, 6);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = V3(0, 0, 0), _s = V3(1, 1, 1), _e = new THREE.Euler(), _c = new THREE.Color();
  const lit = [['#ffb12a', .58], ['#ff6a1c', .557], ['#ff2a1c', .243], ['#3f8dff', .22], ['#35e06a', .534], ['#35e06a', .266]];
  lit.forEach(([, x], i) => { lampsM.setMatrixAt(i, _m.makeTranslation(x, 1.457, .322)); lampsM.setColorAt(i, _c.set('#111')); });

  /* ---- levers: gear, low range, handbrake ---- */
  put(rodBetween([0, 0, 0], [0, .19, 0], .0095, 10), F.steel); put(cyl(.015, .03, 'y', 12, .02).translate(0, .178, 0), F.chrome); put(ball(.03, 18, 12).scale(1, 1.12, 1).translate(0, .216, 0), K.knob); put(cyl(.019, .004, 'y', 16).translate(0, .249, 0), F.chrome);
  const levers = inst(take(M.cabin), M.cabin, 3);

  /* ---- steering wheel: leather wrap, stitching, three spokes, horn ---- */
  const tilt = new THREE.Group(); tilt.position.set(.4, 1.325, .215); tilt.rotation.x = .36; interior.add(tilt); tilt.updateMatrix();
  const wheel = new THREE.Group(), RW = .185; wheel.userData.axis = V3(0, 0, 1); tilt.add(wheel);
  put(new THREE.TorusGeometry(RW, .0175, lv ? 12 : 16, lv ? 72 : 96), K.leather);
  for (let i = 0; i < 90; i++) { const a = i / 90 * TAU; put(new THREE.BoxGeometry(.0022, .0085, .002).rotateZ(a % .14 > .07 ? .45 : -.45).translate(RW - .0172, 0, -.0035).rotateZ(a), K.thread); }   // cross stitch on the inner face
  for (const a of [.3, PI - .3]) put(new THREE.TorusGeometry(RW, .0198, 10, 12, .34).rotateZ(a - .02), K.leather);
  put(new THREE.TorusGeometry(RW, .0182, 10, 3, .045).rotateZ(PI / 2 - .022), F.yellow);                                      // centre mark at twelve
  for (const a of [-.06, PI + .06, -PI / 2]) {
    const P = r => [Math.cos(a) * r, Math.sin(a) * r, r > .1 ? 0 : -.008];
    put(move(cbox(.14, .032, .013, .006), Math.cos(a) * .112, Math.sin(a) * .112, -.002, 0, 0, a), F.satin); put(tube([P(.05), P(.11), P(.172)], .0085, 6, false, 8), K.vinyl2);
    for (const r of [.098, .128]) put(cyl(.0055, .004, 'z', 10).translate(Math.cos(a) * r, Math.sin(a) * r, -.0115), F.chrome);
  }
  put(cyl(.064, .038, 'z', 32, .058).translate(0, 0, -.006), K.vinyl2); put(torus(.05, .0035, 6, 32).translate(0, 0, -.028), F.chrome); put(cyl(.046, .012, 'z', 32).translate(0, 0, -.026), K.knob);
  add(PRINT, sheet(852, 352, 104, 104).scale(.066, .066, 1).rotateY(PI).translate(0, 0, -.0335), '#ffffff', .4, 0, 0);
  mesh(take(PRINT), pm, wheel);
  mesh(take(M.cabin), M.cabin, wheel);

  /* ---- hands: built at three o'clock on the rim (+x side), then turned to ten and two ---- */
  const GA = .55;
  const hand = () => {
    const rr = .0185, at = (a, r, y) => [RW + Math.cos(a) * r, y, Math.sin(a) * r];   // a: -90 deg is the driver's side, 0 outside, +90 the far side
    const limb = (pts, r0, r1, seg) => { const c = new THREE.CatmullRomCurve3(pts.map(p => V3(...p))), n = lv ? 8 : 10, g = new THREE.TubeGeometry(c, seg, 1, n), P = g.attributes.position, o = V3();
      for (let i = 0; i <= seg; i++) { const t = i / seg, r = lerp(r0, r1, t) * (1 + .09 * Math.max(0, Math.cos(t * PI * 5))); c.getPointAt(t, o); for (let j = 0; j <= n; j++) { const k = i * (n + 1) + j; P.setXYZ(k, o.x + (P.getX(k) - o.x) * r, o.y + (P.getY(k) - o.y) * r, o.z + (P.getZ(k) - o.z) * r); } }
      put(g, K.skin); const end = c.getPointAt(1); put(ball(r1 * 1.04, 8, 6).translate(end.x, end.y, end.z), K.skin); };
    for (let i = 0; i < 4; i++) {
      const y = .027 - i * .0205, r = .0103 - (i === 3 ? .0016 : 0), R0 = rr + r * .85, reach = [2.5, 2.75, 2.65, 2.3][i];
      limb([at(-1.75, R0 + .006, y * .8 - .004), at(-.75, R0 + .004, y), at(.15, R0 + .001, y), at(1.2, R0, y - .001), at(reach, R0 - .001, y - .003)], r * 1.12, r * .82, 16);
      put(ball(r * 1.18, 8, 6).translate(...at(-.8, R0 + .002, y)), K.skin);                                                  // knuckle
    }
    put(new THREE.SphereGeometry(1, 16, 12).scale(.022, .044, .025).rotateY(.55).translate(...at(-1.45, rr + .017, -.009)), K.skin);
    put(new THREE.SphereGeometry(1, 12, 10).scale(.018, .026, .019).translate(...at(-2.3, rr + .013, -.02)), K.skin);       // thumb pad
    limb([at(-2.0, rr + .018, -.025), at(-2.55, rr + .013, .008), at(-2.95, rr + .009, .032), at(-3.3, rr + .008, .048)], .0145, .0095, 12);
    limb([at(-1.45, rr + .018, -.012), [RW + .006, -.045, -.042], [RW + .012, -.062, -.05]], .027, .025, 8);                // heel of the hand and wrist
  };
  const hands = [1, -1].map((s, i) => {
    hand(); const l = bins.get(M.cabin); bins.delete(M.cabin);
    let g = mergeGeometries(l).rotateZ(GA); if (s < 0) g = mirrorX(g);
    return mesh(g, M.cabin, tilt);
  });
  const wrist = [1, -1].map(s => { const w = V3(RW + .012, -.062, -.05).applyAxisAngle(Z, GA); w.x *= s; return w; });
  // forearms: a creased jacket sleeve with a knitted cuff, 0.3 long along +y, stretched from each wrist to its elbow
  put(cyl(.027, .03, 'y', 14, .03).translate(0, .01, 0), K.cuff); for (let i = 0; i < 3; i++) put(torus(.0285, .0025, 4, 16).rotateX(PI / 2).translate(0, .002 + i * .009, 0), K.cuff);
  { const pts = []; for (let i = 0; i <= 22; i++) { const t = i / 22; pts.push(new THREE.Vector2(lerp(.036, .062, t) * (1 + (.075 - .05 * t) * Math.sin(t * 34)), .025 + t * .285)); } put(new THREE.LatheGeometry(pts, lv ? 12 : 18), K.jacket); }
  put(ball(.062, 12, 8).translate(0, .31, 0), K.jacket); put(cyl(.0075, .006, 'z', 10).translate(0, .04, -.037), F.black);
  const arms = inst(take(M.cabin), M.cabin, 2);
  const elbow = [V3(.64, 1.16, -.06), V3(.15, 1.16, -.06)];

  const st = { gx: 0, gz: 0, low: 0, hand: 0, kmh: 0, rpm: 900, temp: 0, t: 0 };
  function update(v, a, dt, dash, night, lampsOn) {
    const k = r => 1 - Math.exp(-r * dt);
    wheel.rotation.z = a; st.t += dt;
    for (let i = 0; i < 2; i++) {
      const [h, lift] = handTurn(a, i * .5), H = hands[i]; H.rotation.z = h; H.position.set(0, 0, -.028 * lift); H.scale.setScalar(1);
      _p.copy(wrist[i]).applyAxisAngle(Z, h); _p.z += H.position.z; _p.applyMatrix4(tilt.matrix);
      const d = V3(0, 0, 0).subVectors(elbow[i], _p), L = d.length(); _q.setFromUnitVectors(Y, d.divideScalar(L)); arms.setMatrixAt(i, _m.compose(_p, _q, _s.set(1, L / .3, 1)));
    }
    arms.instanceMatrix.needsUpdate = true;
    // gear lever in its gate (+x is the driver's left), low range and handbrake
    const g = v.sel === 0 ? 0 : v.rev ? 5 : v.gear ?? 0, gate = v.sel === 0 ? [0, 0] : [[1, 1], [1, -1], [0, 1], [0, -1], [-1, 1], [-1, -1]][clamp(g, 0, 5)], hb = !!(v.hand ?? v.handbrake);
    st.gx += (gate[0] - st.gx) * k(14); st.gz += (gate[1] - st.gz) * k(10); st.low += ((v.lowWant ? 1 : 0) - st.low) * k(8); st.hand += ((hb ? 1 : 0) - st.hand) * k(14);
    const lever = (i, x, y, z, rx, rz, sc) => levers.setMatrixAt(i, _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, 0, rz)), _s.set(sc, sc, sc)));
    lever(0, 0, .995, .12, -.42 + st.gz * .2, -st.gx * .2, 1); lever(1, -.11, .995, 0, -.45 + (st.low - .5) * -.5, .08, .7); lever(2, -.01, .98, -.31, 1.3 - st.hand * .42, 0, .92); levers.instanceMatrix.needsUpdate = true;
    // gauges
    const kmh = dash.kmh ?? (v.speed || 0) * 3.6, rpm = dash.rpm ?? v.rpm ?? 900;
    st.kmh += (kmh - st.kmh) * k(9); st.rpm += (rpm - st.rpm) * k(12); st.temp += (1 - st.temp) * k(.012);
    const wob = Math.sin(st.t * 37) * .004;
    [[0, st.kmh / 160], [1, st.rpm / 6000 + wob * .4], [2, .72 - Math.min(.3, st.t / 9000)], [3, .08 + .46 * st.temp], [4, clamp(.18 + st.rpm / 8000 + wob, 0, 1)]].forEach(([i, f]) => {
      const [x, y, r] = dials[i]; needles.setMatrixAt(i, _m.compose(_p.set(x, y, .325), _q.setFromAxisAngle(Z, lerp(-PI * .75, PI * .75, clamp(f, 0, 1.02))), _s.set(r * .92, r * .92, .16)));
    });
    needles.instanceMatrix.needsUpdate = true;
    [v.lowWant === v.low ? !!v.low : st.t % .5 < .25, v.lockWant === v.lock ? !!v.lock : st.t % .5 < .25, hb, lampsOn ?? night > .5, dash.bl > .4, dash.br > .4].forEach((on, i) => lampsM.setColorAt(i, on ? _c.set(lit[i][0]) : _c.set(lit[i][0]).multiplyScalar(.035)));
    lampsM.instanceColor.needsUpdate = true;
    pm.emissiveIntensity = .1 + .5 * night; nm.emissiveIntensity = .18 + .45 * night;
  }
  return { wheel, update };
}

function makeJeep(spec, level, shared) {
  lv = level;
  const S = spec, R = S.R, wb = S.wb, tr = S.track, com = S.com, kind = S.kind || 'stock', expe = kind === 'expedition', trophy = kind === 'trophy';
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body); body.position.y = -com;
  const interior = new THREE.Group(); body.add(interior);
  const u = shared || { uDirt: { value: .15 }, uSnow: { value: 0 }, uWet: { value: .2 }, uLit: { value: 1 }, uLamp: { value: new THREE.Vector4() }, uRev: { value: 0 } }, jn = { value: jeepNoise() }, drop = rainDrops();
  u.jSplat ||= { value: (() => { const t = new THREE.DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true; return t; })() };
  const wetOn = U.uWetOn || { value: 0 }, snowOn = U.uSnowOn || { value: 0 }, clock = U.uTime || { value: 0 };
  const mk = (name, T, o, mode, isPaint) => Object.assign(patch(new T(o), 'jeep-' + (T === THREE.MeshPhysicalMaterial), EDITS, { ...u, uJN: jn, jDropMap: drop.map, jDropHas: drop.has, jRain: wetOn, jTime: clock, uMode: { value: mode }, uPaint: { value: isPaint ? 1 : 0 } }), { name });
  const paint = mk('paint', THREE.MeshPhysicalMaterial, { vertexColors: true, roughness: kind === 'stock' ? .34 : .4, metalness: expe ? .25 : .15, clearcoat: 1, clearcoatRoughness: .07, side: THREE.DoubleSide }, 0, true);
  const solidOf = (name, mode) => mk(name, THREE.MeshStandardMaterial, { vertexColors: true, side: THREE.DoubleSide }, mode);
  const M = { paint, solid: solidOf('solid', 0), wheel: solidOf('wheel', 1), chassis: solidOf('chassis', 2), cabin: solidOf('cabin', 3) };
  M.glass = mk('glass', THREE.MeshPhysicalMaterial, { color: '#526a70', roughness: .02, transparent: true, opacity: .17, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 2.6 }, 4);
  const col = S.color || '#2f4a3a', col2 = trophy ? '#e4e2da' : col;

  /* ---- bins: geometry is gathered per material, coloured through vertex attributes, then merged ---- */
  const bins = new Map();
  const add = (mat, g, color, rough, metal, type) => {
    g = clean(g); const n = g.attributes.position.count, c = new THREE.Color(color), C = new Float32Array(n * 3), P = g.attributes.aP?.array || new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { C[i * 3] = c.r; C[i * 3 + 1] = c.g; C[i * 3 + 2] = c.b; if (mat !== paint) { P[i * 4] = 0; P[i * 4 + 1] = rough; P[i * 4 + 2] = metal; P[i * 4 + 3] = type; } }
    g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aP', new THREE.BufferAttribute(P, 4)); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    (bins.get(mat) || bins.set(mat, []).get(mat)).push(g); return g;
  };
  let target = M.solid;
  const put = (g, f, mat = target) => add(mat, g, f[0], f[1], f[2], f[3]);
  const skin = (g, c = col) => add(paint, g, c);
  const flush = (grp, cast = true) => { const out = []; for (const [m, l] of bins) { const o = new THREE.Mesh(mergeGeometries(l), m); o.castShadow = cast && m !== M.glass; o.receiveShadow = true; if (m === M.glass) o.renderOrder = 2; grp.add(o); out.push(o); } bins.clear(); return out; };
  const both = fn => { fn(1); fn(-1); };
  const sx = (g, s) => s > 0 ? g : mirrorX(g);   // build for the left side, mirror for the right
  const box = (w, h, d, x, y, z, f, b, rx, ry, rz) => put(move(cbox(w, h, d, b), x, y, z, rx, ry, rz), f);
  const bolt = (x, y, z, axis = 'x', r = .011) => lv < 2 && put(cyl(r, .012, axis, 6).translate(x, y, z), F.steel);
  const boltRow = (a, b, n, axis, r) => { for (let i = 0; i < n; i++) { const t = n > 1 ? i / (n - 1) : 0; bolt(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), axis, r); } };

  /* ================= BODY ================= */
  const W = .915, SILL = .62, BELT = 1.34, TOP = 1.98, AY = .5, AR = .59;
  const lean = y => 1 - Math.max(0, y - BELT) * .05;                      // slight tumblehome above the belt
  const tumble = g => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * lean(p.getY(i))); return g; };
  const archY = z => { for (const c of [wb, -wb]) { const d = z - c; if (Math.abs(d) < AR) return AY + Math.sqrt(AR * AR - d * d); } return -9; };
  // side outline with the wheel arch cut out of its lower edge; top is a list of [z,y] from front to rear
  const sideOutline = (z0, z1, y0, top) => { const pts = [], n = Math.ceil((z1 - z0) / .035); for (let i = 0; i <= n; i++) { const z = lerp(z0, z1, i / n); pts.push([z, Math.max(y0, archY(z))]); } return pts.concat(top); };
  const winRearQ = rrect(-1.87, -1.41, 1.45, 1.87, .07), winRear = rrect(-1.2, -.54, 1.43, 1.87, .06), winFront = round([[-.35, 1.43], [.425, 1.43], [.365, 1.87], [-.35, 1.87]], .06);
  const doorF = [[.53, BELT], [.455, 1.955], [-.437, 1.955]], doorR = [[-.443, 1.955], [-1.297, 1.955]];
  both(s => {
    const side = (shape, c, t = .05, x = W) => skin(sx(tumble(sidePanel(shape, x, t)), s), c);
    side(poly(sideOutline(-1.965, -1.302, SILL, [[-1.302, 1.975], [-1.965, 1.975]]), [winRearQ]), col);
    side(poly(sideOutline(-1.296, -.442, SILL + .045, doorR), [winRear]), col2);
    if (!trophy) side(poly(sideOutline(-.436, .525, SILL + .045, doorF), [winFront]), col2);
    else {   // cut-down door with a dropped top edge; open above it
      side(poly(sideOutline(-.436, .525, SILL + .045, [[.53, 1.3], [.2, 1.3], [.05, 1.17], [-.3, 1.17], [-.437, 1.3]])), col2);
      put(sx(tube([[W, 1.31, .5], [W, 1.31, .2], [W, 1.18, .05], [W, 1.18, -.3], [W, 1.31, -.42]], .022, 40), s), F.rubber);
      put(sx(tube([[.86, 1.32, .5], [.82, 1.9, .42], [.82, 1.93, -.35], [.86, 1.32, -.42]], .026, 30), s), F.satin);
      for (let i = 1; i < 4; i++) put(sx(rodBetween([.855, 1.3, .5 - i * .23], [.822, 1.91, .42 - i * .21], .006, 5), s), F.black);
    }
    // front wing side panel
    side(poly(sideOutline(.531, 1.965, SILL, [[1.965, 1.215], [.531, 1.215]])), col, .045);
    // inner backing behind the 4 mm gaps
    for (const z of [-1.299, -.439, .528]) box(.02, 1.3, .03, s * (W - .075), 1.3, z, F.black);
    // sill and rocker rail
    box(.07, .085, 1.34, s * (W - .045), SILL - .002, -.02, F.satin, .02); boltRow([s * (W - .006), SILL, -.62], [s * (W - .006), SILL, .6], 7, 'x');
    // glazing with rubber seals
    for (const [i, win] of [winRearQ, winRear, winFront].entries()) {
      if (trophy && i === 2) continue;
      const g = new THREE.ShapeGeometry(poly(grow(win, .006))); g.rotateY(-PI / 2); g.translate(W - .03, 0, 0); add(M.glass, sx(tumble(g), s), '#ffffff', 0, 0, 0);
      put(sx(tumble(sidePanel(poly(grow(win, .022), [grow(win, -.008)]), W + .008, .022, .007)), s), F.seal);
    }
    if (!trophy) box(.012, .41, .022, s * (W - .02) * lean(1.66), 1.65, .04, F.seal, .004);
    // door handles, lock barrels, hinges (exposed, on the leading edge)
    const doors = [[.525, -.34], [-.442, -1.2]];
    for (const [hz, gz] of doors) {
      box(.012, .07, .19, s * (W + .004), 1.245, gz + .06, F.black, .004);
      box(.028, .032, .16, s * (W + .028), 1.25, gz + .06, F.satin, .012); box(.03, .04, .03, s * (W + .016), 1.25, gz - .01, F.satin, .008);
      put(cyl(.012, .014, 'x', 10).translate(s * (W + .008), 1.175, gz + .06), F.chrome);
      for (const y of [.86, 1.24]) { put(cyl(.019, .09, 'y', 10).translate(s * (W + .02), y, hz - .004), F.satin); box(.008, .055, .1, s * (W + .006), y, hz - .06, F.satin, .003); box(.008, .055, .055, s * (W + .006), y, hz + .032, F.satin, .003); boltRow([s * (W + .012), y, hz - .085], [s * (W + .012), y, hz - .04], 2, 'x', .007); put(cyl(.009, .012, 'y', 8).translate(s * (W + .02), y + .05, hz - .004), F.steel); }
    }
    // pressed swage line along the flank
    for (const [z0, z1] of [[-.4, .5], [-1.26, -.66], [-1.94, -1.86]]) box(.012, .016, z1 - z0, s * W, 1.3, (z0 + z1) / 2, [col, .35, .3, 0], .006);
    // rivets along belt and rear corner
    boltRow([s * (W + .002), 1.375, -1.92], [s * (W + .002), 1.375, -1.34], 7, 'x', .006); boltRow([s * (W + .002), .9, -1.935], [s * (W + .002), 1.9, -1.935], 9, 'x', .006);
    // rain gutter
    put(sx(tube([[.905, 1.945, .5], [.915, 1.99, .3], [.918, 1.99, -1.6], [.905, 1.985, -1.96]], .016, 30), s), F.satin);
    // arch flares, bolted, and wheel wells
    for (const wz of [wb, -wb]) {
      const a0 = Math.asin((SILL - .03 - AY) / AR), n = 26, out = [], inn = [];
      for (let i = 0; i <= n; i++) { const a = lerp(a0, PI - a0, i / n); out.push([wz + Math.cos(a) * (AR + .085), AY + Math.sin(a) * (AR + .075)]); inn.unshift([wz + Math.cos(a) * (AR - .004), AY + Math.sin(a) * (AR - .004)]); }
      put(sx(sidePanel(poly(out.concat(inn)), 1.02, .125, .022), s), F.plastic);
      for (let i = 0; i < 9; i++) { const a = lerp(a0 + .12, PI - a0 - .12, i / 8); bolt(s * 1.022, AY + Math.sin(a) * (AR + .042), wz + Math.cos(a) * (AR + .042), 'x', .01); }
      const liner = new THREE.CylinderGeometry(AR + .002, AR + .002, .36, lv ? 14 : 28, 1, true, -PI / 2 + a0, PI - 2 * a0); liner.rotateZ(PI / 2); liner.rotateX(-PI / 2);
      const p = liner.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setY(i, -p.getY(i)); liner.computeVertexNormals(); put(liner.translate(s * .72, AY, wz), F.black);
      const back = new THREE.CircleGeometry(AR, lv ? 12 : 24, a0, PI - 2 * a0); back.rotateY(PI / 2); put(back.translate(s * .545, AY, wz), F.black);
    }
    // mud flaps behind every wheel
    for (const wz of [wb, -wb]) { const z = wz - .585, y = .47; box(.34, .3, .018, s * .81, y, z, F.rubber, .006, .06); box(.36, .03, .028, s * .81, y + .15, z, F.satin, .006); boltRow([s * .69, y + .15, z - .016], [s * .93, y + .15, z - .016], 4, 'z', .008); box(.2, .05, .006, s * .81, y - .08, z - .016, F.cast, .002); }
    // side steps with tread
    put(sx(tube([[.93, .5, .68], [1.0, .455, .6], [1.0, .455, -.6], [.93, .5, -.68]], .034, 30), s), F.satin);
    box(.13, .022, 1.02, s * .985, .49, 0, F.cast, .006); for (let i = 0; i < 12; i++) box(.11, .012, .024, s * .985, .505, -.46 + i * .083, F.satin, .004);
    for (const z of [-.45, .45]) put(sx(rodBetween([.98, .46, z], [.45, .6, z], .022), s), F.satin);
  });

  /* front face of each wing: headlamp, indicator */
  both(s => {
    const cx = .725, cy = 1.04, circ = [...Array(28).keys()].map(i => [cx + Math.cos(-i / 28 * TAU) * .128, cy + Math.sin(-i / 28 * TAU) * .128]);
    skin(sx(facePanel(poly(rrect(.535, W, .76, 1.215, .025), [circ]), 1.92, .048), s));
    // headlamp: bowl reflector, bulb, shield, lens, chrome ring, bezel screws
    const bowl = new THREE.LatheGeometry([[.001, -.085], [.04, -.078], [.08, -.055], [.105, -.025], [.118, 0]].map(p => new THREE.Vector2(...p)), lv ? 16 : 28); bowl.rotateX(PI / 2); put(bowl.translate(s * cx, cy, 1.955), ['#eef1f3', .12, 1, 0]);
    put(ball(.028, 12, 8).translate(s * cx, cy, 1.905), F.lamp); put(cyl(.014, .03, 'z', 8).translate(s * cx, cy, 1.885), F.chrome);
    put(ball(.02, 10, 6).translate(s * cx, cy, 1.938), F.chrome);
    const lens = ball(.22, lv ? 16 : 28, 6, 0, TAU, 0, Math.asin(.115 / .22)); lens.rotateX(PI / 2); add(M.glass, lens.translate(s * cx, cy, 1.962 - .22 * Math.cos(Math.asin(.115 / .22))), '#ffffff', 0, 0, 0);
    put(torus(.127, .016, 8, 32).translate(s * cx, cy, 1.968), F.chrome); put(torus(.148, .014, 6, 32).translate(s * cx, cy, 1.96), F.satin);
    for (let k = 0; k < 4; k++) { const a = PI / 4 + k * PI / 2; bolt(s * cx + Math.cos(a) * .148, cy + Math.sin(a) * .148, 1.975, 'z', .007); }
    put(cyl(.05, .03, 'z', 18).translate(s * .83, .84, 1.965), F.satin); put(ball(.041, 16, 8, 0, TAU, 0, PI / 2).rotateX(PI / 2).scale(1, 1, .6).translate(s * .83, .84, 1.975), F.amber);
    put(cyl(.03, .02, 'z', 14).translate(s * .65, .83, 1.97), F.satin); put(cyl(.023, .012, 'z', 14).translate(s * .65, .83, 1.982), F.reverse);
    // wing top with inspection plate, vent louvres on the wing side
    skin(sx(planPanel(poly([[.624, .535], [W, .535], [W, 1.968], [.624, 1.968]]), 1.255, .042), s));
    box(.2, .006, .52, s * .775, 1.258, 1.28, F.cast, .002); for (let i = 0; i < 8; i++) box(.16, .006, .02, s * .775, 1.264, 1.06 + i * .063, F.satin, .002); boltRow([s * .69, 1.264, 1.04], [s * .69, 1.264, 1.52], 5, 'y', .008); boltRow([s * .86, 1.264, 1.04], [s * .86, 1.264, 1.52], 5, 'y', .008);
    box(.014, .14, .3, s * (W + .002), 1.11, .72, F.black, .004); for (let i = 0; i < 4; i++) box(.018, .014, .27, s * (W + .012), 1.065 + i * .032, .72, F.satin, .005, 0, 0, s * .5);
    // bonnet side wall and latch
    skin(sx(sidePanel(poly([[.56, 1.21], [1.93, 1.21], [1.93, 1.268], [.56, 1.3]]), .618, .03), s));
    box(.02, .07, .045, s * .628, 1.255, 1.72, F.steel, .006); box(.03, .022, .05, s * .632, 1.295, 1.72, F.rubber, .008); bolt(s * .64, 1.23, 1.72, 'x', .009);
    // hinge blocks at the bonnet rear, washer jets
    box(.07, .02, .09, s * .45, 1.335, .66, F.satin, .006); put(cyl(.012, .07, 'x', 8).translate(s * .45, 1.345, .625), F.satin);
    box(.035, .016, .03, s * .24, 1.34, .93, F.plastic, .007); put(cyl(.005, .006, 'z', 6).translate(s * .24, 1.343, .912), F.chrome);
  });
  /* bonnet, centre pressing, scuttle */
  const bonnet = planPanel(poly(round([[-.62, .605], [.62, .605], [.62, 1.962], [-.62, 1.962]], .045)), 1.318, .045, .016); { const p = bonnet.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - Math.max(0, p.getZ(i) - .7) * .036); bonnet.computeVertexNormals(); } skin(bonnet, col2);
  const bulge = planPanel(poly(round([[-.3, .7], [.3, .7], [.36, 1.86], [-.36, 1.86]], .1)), 1.343, .04, .022); { const p = bulge.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - Math.max(0, p.getZ(i) - .7) * .036); bulge.computeVertexNormals(); } skin(bulge, col2);
  for (const x of [-.14, .14]) for (let i = 0; i < 5; i++) box(.16, .006, .016, x, 1.337 - i * .0018, .86 + i * .05, F.black, .002);
  skin(facePanel(poly([[-W, 1.2], [W, 1.2], [W, 1.335], [-W, 1.335]]), .545, .05));
  box(1.5, .02, .07, 0, 1.342, .57, F.plastic, .006); for (let i = 0; i < 22; i++) box(.018, .006, .045, -.32 + i * .03, 1.354, .57, F.black, .002);
  /* grille: deep frame, dark core, radiator fins, mesh bars */
  skin(facePanel(poly(rrect(-.531, .531, .76, 1.232, .02), [rrect(-.45, .45, .83, 1.17, .05)]), 1.915, .06), col);
  box(.96, .4, .02, 0, 1.0, 1.82, F.black); for (let i = 0; i < 30; i++) box(.006, .34, .012, -.435 + i * .03, 1.0, 1.836, F.cast, .002);
  put(facePanel(poly(rrect(-.458, .458, .822, 1.178, .055), [rrect(-.425, .425, .855, 1.145, .04)]), 1.93, .05, .012), F.satin);
  for (let i = 0; i < 6; i++) box(.86, .016, .03, 0, .885 + i * .046, 1.935, F.steel, .006);
  for (const x of [-.29, 0, .29]) box(.022, .3, .024, x, 1.0, 1.95, F.satin, .006);
  put(cyl(.052, .016, 'z', 6).translate(0, 1.0, 1.968), F.chrome); put(cyl(.036, .02, 'z', 6).translate(0, 1.0, 1.972), F.satin);
  boltRow([-.5, 1.2, 1.978], [.5, 1.2, 1.978], 6, 'z', .008);
  box(1.8, .06, .1, 0, .73, 1.91, F.satin, .012);

  /* ---- windscreen: raked frame, two wipers, seals ---- */
  const rake = g => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setZ(i, p.getZ(i) - Math.max(0, y - BELT) * .14); p.setX(i, p.getX(i) * lean(y)); } g.computeVertexNormals(); return g; };
  const ws = rrect(-.8, .8, 1.41, 1.885, .055);
  skin(rake(facePanel(poly(rrect(-W, W, 1.33, 1.99, .03), [ws]), .485, .06)), col);
  put(rake(facePanel(poly(grow(ws, .022), [grow(ws, -.01)]), .535, .024, .007)), F.seal);
  { const g = new THREE.ShapeGeometry(poly(grow(ws, .008))); add(M.glass, rake(g.translate(0, 0, .525)), '#ffffff', 0, 0, 0); }
  for (const x of [.62, -.12]) { put(cyl(.022, .04, 'z', 10).translate(x, 1.385, .565), F.satin); if (lv > 1) put(rodBetween([x, 1.385, .58], [x - .5, 1.45, .572], .009, 4), F.rubber); }
  boltRow([-.7, 1.355, .55], [.7, 1.355, .55], 8, 'z', .007);

  /* ---- roof, rear door, tail ---- */
  skin(tumble(planPanel(poly(round([[-.912, -1.985], [.912, -1.985], [.912, .485], [-.912, .485]], .11, 5)), 2.052, .085, .036)), col2);
  for (const x of [-.5, -.17, .17, .5]) skin(planPanel(poly(round([[x - .05, -1.8], [x + .05, -1.8], [x + .05, .2], [x - .05, .2]], .04)), 2.066, .03, .012), col2);
  both(s => { boltRow([s * .84, 2.055, -1.85], [s * .84, 2.055, .35], 12, 'y', .006); });
  const winT = rrect(-.62, .62, 1.45, 1.87, .07);
  skin(tumble(facePanel(poly(rrect(-W, W, .7, 1.975, .02), [rrect(-.722, .722, .735, 1.94, .04)]), -1.975, .045)), col);
  skin(tumble(facePanel(poly(rrect(-.718, .718, .739, 1.936, .037), [winT]), -1.982, .045)), col2);
  put(facePanel(poly(grow(winT, .022), [grow(winT, -.008)]), -1.99, .02, .006), F.seal);
  { const g = new THREE.ShapeGeometry(poly(grow(winT, .006))); add(M.glass, g.translate(0, 0, -1.965), '#ffffff', 0, 0, 0); }
  for (const y of [.9, 1.3, 1.76]) { put(cyl(.022, .11, 'y', 10).translate(-.722, y, -2.002), F.satin); box(.15, .055, .012, -.64, y, -1.99, F.satin, .004); box(.075, .055, .012, -.78, y, -1.982, F.satin, .004); boltRow([-.6, y, -2.0], [-.66, y, -2.0], 2, 'z', .007); }
  box(.16, .045, .028, .57, 1.3, -2.0, F.satin, .012); put(cyl(.013, .012, 'z', 10).translate(.57, 1.22, -1.987), F.chrome);
  put(rodBetween([.1, 1.45, -2.0], [.48, 1.55, -1.995], .007, 6), F.satin); put(rodBetween([-.1, 1.5, -1.992], [.55, 1.53, -1.992], .006, 6), F.rubber);
  box(.3, .045, .03, 0, 1.955, -1.99, F.satin, .01); box(.24, .024, .012, 0, 1.953, -2.007, F.tail, .004);
  both(s => {   // tail lamp cluster with ribbed lenses
    const x = s * .815; box(.135, .46, .045, x, 1.04, -1.99, F.satin, .014);
    for (const [y, h, f] of [[1.18, .13, F.tail], [1.04, .12, F.amber], [.905, .12, F.reverse]]) { box(.105, h - .012, .018, x, y, -2.018, f, .008); for (let i = 0; i < 4; i++) box(.098, .006, .008, x, y - h * .3 + i * h * .2, -2.028, f, .002); for (const dx of [-.035, 0, .035]) box(.005, h - .028, .006, x + dx, y, -2.03, f, .001); }
    boltRow([x, 1.26, -2.015], [x, .82, -2.015], 2, 'z', .008);
    put(cyl(.038, .02, 'z', 14).translate(s * .84, 1.6, -1.978), F.tail); put(torus(.04, .006, 5, 18).translate(s * .84, 1.6, -1.988), F.satin);
  });

  /* ---- bumpers, winch, hooks ---- */
  const heavy = expe || trophy;
  box(heavy ? 1.82 : 1.74, .17, .15, 0, .66, 2.06, F.satin, .035);
  both(s => {
    box(.16, .14, .24, s * .93, .665, 1.99, F.satin, .04, 0, s * .45);
    boltRow([s * .55, .7, 2.14], [s * .78, .7, 2.14], 3, 'z', .012);
    box(.05, .09, .1, s * .42, .65, 2.14, F.cast, .012); put(torus(.045, .016, 8, 16, PI * 1.5).rotateY(PI / 2).rotateX(-.6).translate(s * .42, .645, 2.21), trophy || expe ? F.red : F.steel);
    box(.24, .15, .13, s * .8, .68, -2.04, F.satin, .035); boltRow([s * .72, .68, -2.11], [s * .88, .68, -2.11], 2, 'z', .012);
    box(.05, .08, .09, s * .48, .62, -2.07, F.cast, .012); put(torus(.04, .014, 8, 16, PI * 1.5).rotateY(PI / 2).rotateX(PI - .5).translate(s * .48, .61, -2.135), F.red);
  });
  box(1.5, .11, .09, 0, .69, -2.03, F.satin, .025); for (let i = 0; i < 14; i++) box(.05, .008, .08, -.6 + i * .092, .75, -2.035, F.steel, .003);
  box(.12, .08, .1, 0, .6, -2.07, F.cast, .02); put(ball(.028, 12, 8).translate(0, .66, -2.1), F.chrome);
  // winch: drum with wound rope, motor, gearbox, fairlead, hook
  for (const x of [-.2, .2]) box(.045, .13, .13, x, .8, 2.06, F.cast, .015);
  put(cyl(.04, .36, 'x', 14).translate(0, .805, 2.06), F.cast);
  for (let i = 0; i < 17; i++) put(torus(.047, .0105, 6, 18).rotateY(PI / 2).translate(-.165 + i * .0206, .805, 2.06), F.rope);
  put(cyl(.062, .13, 'x', 18).translate(.29, .805, 2.06), F.satin); put(cyl(.052, .09, 'x', 14).translate(-.27, .805, 2.06), F.steel); box(.42, .025, .03, 0, .875, 2.01, F.satin, .008);
  box(.3, .075, .025, 0, .76, 2.145, F.steel, .01); box(.2, .024, .012, 0, .76, 2.16, F.black, .004); for (const x of [-.11, .11]) put(cyl(.012, .05, 'y', 8).translate(x, .76, 2.162), F.chrome);
  put(tube([[0, .76, 2.14], [0, .755, 2.19], [.1, .73, 2.19], [.25, .7, 2.17], [.34, .66, 2.165]], .009, 24, false, 5), F.rope);
  box(.05, .035, .025, .355, .645, 2.165, F.steel, .008, 0, 0, -.6); put(torus(.036, .012, 7, 16, PI * 1.45).rotateZ(PI * .8).translate(.385, .595, 2.165), F.red);

  /* ---- mirrors, aerial, fuel filler, plates ---- */
  both(s => {
    put(sx(tube([[.9, 1.36, .5], [1.04, 1.41, .52], [1.1, 1.5, .5]], .014, 12), s), F.satin); put(sx(tube([[.9, 1.62, .46], [1.04, 1.6, .5], [1.1, 1.56, .5]], .01, 10), s), F.satin); box(.012, .1, .08, s * .918, 1.36, .5, F.satin, .004);
    box(.15, .23, .075, s * 1.12, 1.54, .5, F.plastic, .03); box(.122, .19, .008, s * 1.12, 1.545, .458, ['#5f6c78', .07, 1, 0], .003); box(.12, .014, .08, s * 1.12, 1.66, .5, F.satin, .006);
  });
  put(cyl(.052, .022, 'x', 18).translate(W + .008, 1.18, -1.62), F.satin); put(cyl(.038, .03, 'x', 8).translate(W + .016, 1.18, -1.62), F.steel); boltRow([W + .02, 1.245, -1.62], [W + .02, 1.115, -1.62], 2, 'x', .007);
  put(cyl(.018, .07, 'y', 8).translate(.86, 1.29, .62), F.satin); put(rodBetween([.86, 1.32, .62], [.9, 2.3, .5], .0045, 5), F.black); put(ball(.012, 8, 6).translate(.9, 2.3, .5), F.black);

  /* ================= spare wheel ================= */
  const tread = [], TW = S.tw || .3;
  function tyreGeo() {
    const k = R / .42, w = TW / .3; let prof = [[.232, -.11], [.262, -.136], [.3, -.15], [.335, -.153], [.366, -.146], [.388, -.132], [.396, -.11], [.398, -.04], [.398, .04], [.396, .11], [.388, .132], [.366, .146], [.335, .153], [.3, .15], [.262, .136], [.232, .11]];
    if (lv > 1) prof = prof.filter((_, i) => [0, 2, 5, 7, 8, 10, 13, 15].includes(i));
    const out = [new THREE.LatheGeometry(prof.map(([r, a]) => new THREE.Vector2(r * k, a * w)), lv > 1 ? 18 : lv ? 30 : 56)], n = lv > 1 ? 14 : lv ? 22 : 26;
    // chunky blocks: staggered centre pairs, V-angled shoulders, side lugs wrapping down the wall
    const block = (dr, dax, dt, r, ax, th, skew) => { const g = lv ? new THREE.BoxGeometry(dr, dax, dt) : cbox(dr, dax, dt, .008); g.rotateX(skew); g.translate(r * k, ax * w, 0); g.rotateY(th); out.push(g); };
    for (let i = 0; i < n; i++) { const a = i / n * TAU, st = TAU / n;
      block(.03, .058, .062, .405, -.033, a, .42); block(.03, .058, .062, .405, .033, a + st * .5, -.42);
      block(.032, .066, .07, .403, -.107, a + st * .45, -.18); block(.032, .066, .07, .403, .107, a + st * .95, .18);
      if (lv > 1) continue;
      block(.014, .012, .05, .378, -.146, a + st * (i % 2 ? .45 : .5), 0); block(.014, .012, .05, .378, .146, a + st * (i % 2 ? .95 : 1), 0);
      block(.012, .02, .012, .398, .0, a + st * .25, .7);
    }
    const g = mergeGeometries(out.map(clean)); g.rotateZ(-PI / 2); return g;
  }
  const tyre = tyreGeo();
  // rim, hub and brake disc facing +x; parts list so they can go into any material
  function rimParts(put) {
    const k = R / .42, rr = .234 * k, w = TW / .3, wheelF = trophy ? F.satin : expe ? ['#15161a', .42, .6, 3] : ['#5f625f', .4, .75, 3];
    const lathe = (pts, f, n = lv > 1 ? 14 : lv ? 28 : 44) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), n); g.rotateZ(-PI / 2); put(g, f); };
    lathe([[rr * .98, -.13 * w], [rr * 1.04, -.125 * w], [rr * 1.02, -.105 * w], [rr * .9, -.09 * w], [rr * .86, .04 * w], [rr * .95, .09 * w], [rr * 1.02, .112 * w], [rr * 1.06, .132 * w], [rr * .99, .136 * w], [rr * .95, .12 * w], [rr * .86, .095 * w]], wheelF);
    const holes = lv > 1 ? [] : [...Array(8).keys()].map(i => { const a = i / 8 * TAU; return [...Array(12).keys()].map(j => { const b = -j / 12 * TAU; return [Math.cos(a) * rr * .63 + Math.cos(b) * rr * .14, Math.sin(a) * rr * .63 + Math.sin(b) * rr * .14]; }); });
    const disc = panel(poly([...Array(lv > 1 ? 14 : 40).keys()].map(i => [Math.cos(i / (lv > 1 ? 14 : 40) * TAU) * rr * .9, Math.sin(i / (lv > 1 ? 14 : 40) * TAU) * rr * .9]), holes), .022, .008); disc.rotateY(PI / 2); put(disc.translate(.048 * w, 0, 0), wheelF);
    lathe([[rr * .48, .06 * w], [rr * .42, .095 * w], [rr * .3, .105 * w], [0, .105 * w]], wheelF, 24);
    lathe([[rr * .2, .1 * w], [rr * .18, .15 * w], [rr * .12, .165 * w], [0, .168 * w]], trophy ? F.red : F.cast, 18);
    if (lv < 2) for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; put(cyl(.0145, .032, 'x', 6).translate(.117 * w, Math.cos(a) * rr * .36, Math.sin(a) * rr * .36), F.steel); put(cyl(.007, .05, 'x', 6).translate(.125 * w, Math.cos(a) * rr * .36, Math.sin(a) * rr * .36), F.chrome); }
    if (trophy) { lathe([[rr * 1.08, .13 * w], [rr * 1.085, .156 * w], [rr * .95, .16 * w], [rr * .93, .135 * w]], F.red); for (let i = 0; i < (lv > 1 ? 0 : 24); i++) { const a = i / 24 * TAU; put(cyl(.009, .018, 'x', 6).translate(.165 * w, Math.cos(a) * rr * 1.015, Math.sin(a) * rr * 1.015), F.chrome); } }
    put(cyl(.007, .035, 'x', 6).translate(.118 * w, rr * .9, 0), F.black);
    // brake disc, vented
    put(cyl(rr * .76, .014, 'x', 32).translate(-.04, 0, 0), F.disc); put(cyl(rr * .76, .014, 'x', 32).translate(-.068, 0, 0), F.disc);
    put(cyl(rr * .42, .06, 'x', 20).translate(-.045, 0, 0), F.cast);
  }
  const spareAt = [-.14, 1.2, -2.17];
  const toSpare = g => g.rotateY(PI / 2).translate(...spareAt);
  put(toSpare(tyre.clone()), F.rubber); rimParts((g, f) => put(toSpare(g), f));
  box(.1, .5, .06, spareAt[0], 1.1, -2.01, F.satin, .015); box(.46, .08, .05, spareAt[0], 1.2, -2.01, F.satin, .015); box(.6, .07, .06, -.4, .93, -2.005, F.satin, .015); boltRow([-.65, .93, -2.04], [-.2, .93, -2.04], 3, 'z', .012);

  /* ================= fit-out by kind ================= */
  const jerry = (x, y, z, f, ry = 0) => {
    const at = g => g.rotateY(ry).translate(x, y, z); put(at(cbox(.16, .36, .28, .035)), f);
    for (const s of [1, -1]) for (const a of [.62, -.62]) put(at(move(cbox(.012, .02, .3, .004), s * .082, 0, 0, a)), f);
    for (const dz of [-.07, 0, .07]) put(at(cbox(.03, .05, .025, .008).translate(0, .2, dz - .02)), f); put(at(cbox(.035, .025, .19, .01).translate(0, .23, -.02)), f); put(at(cyl(.028, .05, 'y', 10).translate(0, .2, .1)), F.black);
  };
  if (expe) {
    // roof rack
    const y = 2.18, x = .84, z0 = -1.85, z1 = .3;
    both(s => { put(tube([[s * x, y + .1, z0], [s * x, y + .1, z1]], .018, 4), F.satin); put(rodBetween([s * x, y, z0], [s * x, y, z1], .022), F.satin); for (let i = 0; i <= 5; i++) put(rodBetween([s * x, y, lerp(z0, z1, i / 5)], [s * x, y + .1, lerp(z0, z1, i / 5)], .012, 6), F.satin); for (const z of [-1.65, -.75, .15]) { box(.05, .16, .07, s * .9, 2.07, z, F.satin, .012); box(.03, .05, .09, s * .925, 1.99, z, F.cast, .008); } });
    for (const z of [z0, z1]) { put(rodBetween([-x, y + .1, z], [x, y + .1, z], .018), F.satin); put(rodBetween([-x, y, z], [x, y, z], .022), F.satin); }
    for (let i = 0; i <= 11; i++) box(1.68, .014, .06, 0, y, lerp(z0 + .05, z1 - .05, i / 11), F.satin, .005);
    // loads: tarp roll, jerry cans, spare fuel drum, shovel
    put(cyl(.15, 1.3, 'x', 18).translate(0, y + .16, -1.62), F.tarp); for (const s of [-.45, .45]) put(torus(.153, .012, 5, 24).rotateY(PI / 2).translate(s, y + .16, -1.62), F.orange); for (const s of [-.652, .652]) put(cyl(.1, .006, 'x', 16).translate(s, y + .16, -1.62), F.canvas);
    jerry(.62, y + .2, -1.18, F.jerry); jerry(.43, y + .2, -1.18, F.jerry); jerry(-.6, y + .2, -1.18, F.red);
    put(cyl(.17, .46, 'z', 20).translate(-.25, y + .18, -.62), ['#33465c', .4, .4, 0]); for (const dz of [-.17, .17]) put(torus(.172, .012, 5, 26).translate(-.25, y + .18, -.62 + dz), F.satin);
    box(.6, .2, .42, .38, y + .11, -.55, F.canvas, .06); box(.62, .02, .05, .38, y + .215, -.55, F.black);
    put(rodBetween([-.68, y + .045, -.9], [-.68, y + .045, .12], .018), F.wood); box(.17, .022, .24, -.68, y + .045, .22, F.cast, .01); put(torus(.045, .013, 6, 14).rotateX(PI / 2).translate(-.68, y + .045, -.95), F.wood);
    // sand ladders on the right side of the rack
    for (const dy of [0, .035]) { box(.016, .022, 1.5, -.905, y + .05 + dy * 3.4, -.8, F.orange, .006); box(.016, .022, 1.5, -.905, y - .02 + dy * 3.4, -.8, F.orange, .006); for (let i = 0; i < 12; i++) box(.02, .075, .06, -.905, y + .015 + dy * 3.4, -1.5 + i * .128, F.orange, .006); }
    // rolled awning on the left
    put(cyl(.075, 1.9, 'z', 16).translate(.95, y + .02, -.75), F.canvas); for (const z of [-1.7, .2]) put(cyl(.082, .05, 'z', 16).translate(.95, y + .02, z), F.satin); for (const z of [-1.25, -.3]) put(torus(.078, .009, 5, 18).translate(.95, y + .02, z), F.black);
    // ladder to the roof, rear left
    for (const x of [.48, .74]) put(tube([[x, .72, -2.05], [x, 1.0, -2.07], [x, 1.95, -2.06], [x, 2.22, -1.95], [x, 2.28, -1.84]], .018, 30), F.satin);
    for (let i = 0; i < 6; i++) put(rodBetween([.48, .9 + i * .23, -2.07], [.74, .9 + i * .23, -2.07], .016), F.satin);
  }
  if (expe || trophy) {   // light bar above the windscreen
    const y = trophy ? 2.17 : 2.17, z = .46; box(1.24, .085, .07, 0, y, z, F.satin, .02);
    for (let i = 0; i < 10; i++) { const x = -.54 + i * .12; box(.1, .062, .012, x, y, z + .034, F.chrome, .003); box(.038, .03, .012, x, y, z + .042, F.lamp, .01); add(M.glass, new THREE.PlaneGeometry(.1, .062).translate(x, y, z + .052), '#ffffff', 0, 0, 0); }
    both(s => { box(.03, .11, .05, s * .65, y - .05, z, F.satin, .008); for (let i = 0; i < 4; i++) box(.012, .1, .06, s * (.625 - i * .0), y, z - .02 - i * .002, F.satin, .003); });
  }
  // snorkel (expedition and trophy), right side
  if (expe || trophy) { put(tube([[-.91, 1.14, 1.0], [-.99, 1.18, .9], [-.99, 1.32, .68], [-.97, 1.5, .56], [-.95, 1.95, .5], [-.95, 2.14, .5]], .048, 40), F.plastic); box(.13, .14, .12, -.95, 2.18, .53, F.plastic, .035); for (let i = 0; i < 4; i++) box(.1, .012, .012, -.95, 2.135 + i * .028, .592, F.black, .003); for (const y of [1.55, 1.85]) box(.09, .025, .07, -.925, y, .51, F.steel, .006); }
  if (trophy) {
    const r = .03, c = F.satin;
    both(s => {
      put(sx(tube([[.99, .72, .62], [1.0, 1.32, .66], [.96, 2.0, .52], [.93, 2.14, .3], [.93, 2.14, -1.75], [.96, 1.95, -2.02], [.99, .78, -2.02]], r, 90), s), c);
      put(sx(rodBetween([.99, .78, -.45], [.935, 2.14, -.45], r), s), c); put(sx(rodBetween([.93, 2.14, -.45], [.985, 1.34, -1.75], r * .8), s), c); put(sx(tube([[.93, 2.14, .3], [.99, 1.55, .7], [.95, 1.33, 1.25]], r * .75, 20), s), c);
      for (const z of [.3, -.45, -1.4]) box(.09, .025, .08, s * .91, 2.075, z, F.cast, .006);
      put(sx(tube([[.45, .72, 2.12], [.5, 1.12, 2.16], [.82, 1.14, 2.1], [.93, .75, 2.02]], r, 30), s), c);
    });
    for (const z of [.3, -.45, -1.75]) put(rodBetween([-.93, 2.14, z], [.93, 2.14, z], r), c);
    put(rodBetween([-.93, 2.14, -.45], [.93, 2.14, -1.75], r * .7), c); put(rodBetween([-.5, 1.12, 2.16], [.5, 1.12, 2.16], r), c);
    both(s => { put(cyl(.085, .08, 'z', 20).translate(s * .3, 1.23, 2.14), F.satin); put(cyl(.072, .008, 'z', 20).translate(s * .3, 1.23, 2.182), F.chrome); put(torus(.076, .01, 6, 24).translate(s * .3, 1.23, 2.188), F.satin); put(ball(.022, 10, 8).translate(s * .3, 1.23, 2.19), F.lamp); for (const d of [0, PI / 2]) box(.16, .006, .006, s * .3, 1.23, 2.212, F.satin, .002, 0, 0, d); box(.03, .08, .03, s * .3, 1.14, 2.14, F.satin); });
    both(s => { box(.008, .09, 1.5, s * (W + .004), 1.0, -.45, F.white, .002); box(.009, .03, 1.5, s * (W + .005), .915, -.45, F.satin, .002); });
    jerry(.45, 1.05, -1.7, F.red, PI / 2); put(rodBetween([.62, 2.14, .1], [.62, 2.45, .1], .006, 5), F.black); put(cyl(.025, .06, 'y', 10).translate(.62, 2.45, .1), F.amber);
  }

  /* ================= underside: frame, drivetrain, exhaust, tank ================= */
  target = M.chassis;
  both(s => { box(.075, .12, 3.95, s * .39, .66, 0, F.frame, .014); boltRow([s * .43, .66, -1.7], [s * .43, .66, 1.7], 14, 'x', .012);
    box(.05, .1, .16, s * .42, .6, 1.95, F.frame, .012); });
  for (const z of [-1.9, -1.05, -.42, .38, 1.02, 1.82]) box(.72, .075, .09, 0, .65, z, F.frame, .02);
  // engine sump, gearbox, transfer case
  box(.42, .3, .5, 0, .76, 1.36, F.cast, .06); box(.3, .12, .34, 0, .6, 1.3, F.satin, .04); for (let i = 0; i < 6; i++) box(.44, .012, .02, 0, .64 + i * .0, 1.14 + i * .085, F.cast, .004);
  put(cyl(.15, .2, 'z', 18, .19).translate(0, .72, .95), F.cast); box(.25, .22, .42, 0, .7, .62, F.cast, .05); put(cyl(.06, .2, 'z', 12).translate(0, .68, .3), F.cast);
  box(.36, .25, .26, -.07, .65, .06, F.cast, .06); for (let i = 0; i < 6; i++) put(cyl(.01, .014, 'z', 6).translate(-.07 + Math.cos(i) * .12, .65 + Math.sin(i) * .08, .2), F.steel);
  box(.6, .02, .46, 0, .5, 1.75, F.steel, .006, -.2); for (const x of [-.18, 0, .18]) box(.06, .01, .34, x, .488, 1.75, F.black, .004, -.2);
  // exhaust: manifold pipe, muffler, tail pipe, hangers
  put(tube([[-.2, .78, 1.3], [-.27, .57, 1.0], [-.28, .55, .35], [-.28, .56, -.3], [-.3, .56, -.55]], .034, 36), F.rust);
  put(cyl(.095, .55, 'z', 20).scale(1.2, .85, 1).translate(-.3 + .06, .555 / .85 * .85, -.82), F.rust);
  put(tube([[-.25, .56, -1.08], [-.3, .66, -1.2], [-.5, .84, -1.45], [-.55, .72, -1.75], [-.56, .58, -2.02], [-.56, .57, -2.13]], .032, 40), F.rust);
  put(cyl(.042, .09, 'z', 14).translate(-.56, .57, -2.1), F.steel); put(cyl(.031, .092, 'z', 12).translate(-.56, .57, -2.103), F.black);
  // fuel tank with straps and skid, air tank, brake lines
  box(.52, .25, .62, .08, .69, -1.83 + .0, F.satin, .05); for (const z of [-2.0, -1.68]) box(.55, .265, .04, .08, .69, z, F.steel, .012);
  put(cyl(.085, .42, 'z', 16).translate(.25, .65, -.62), F.cast);
  put(tube([[.34, .74, 1.6], [.34, .73, .2], [.33, .73, -1.0], [.3, .78, -1.6]], .006, 30, false, 4), F.copper);
  target = M.solid;

  /* ================= cabin ================= */
  target = lv > 1 ? M.solid : M.cabin;
  if (lv > 1) { box(1.7, .04, 1.9, 0, .8, -.36, F.carpet); box(1.7, .2, .22, 0, 1.22, .43, F.dash); for (const x of [.4, -.4]) { box(.48, .14, .5, x, 1.04, -.12, F.seat); box(.44, .66, .12, x, 1.38, -.44, F.seat); } box(1.3, .5, .14, 0, 1.3, -1.28, F.seat); box(1.66, .015, 2.34, 0, 1.955, -.76, F.liner); }
  else if (kind !== 'stock') {
  // floor, tunnel, firewall, door cards, wheel boxes, pillars and roof lining
  box(1.7, .04, 1.9, 0, .8, -.36, F.carpet, .006); box(1.7, .04, .62, 0, 1.07, -1.6, F.carpet, .006); box(1.7, .3, .03, 0, .94, -1.3, F.trim, .008);
  box(.34, .2, 1.0, 0, .89, .1, F.carpet, .07); box(1.72, .5, .03, 0, 1.05, .545, F.trim, .006); box(1.6, .02, .25, 0, .84, .42, F.rubber, .004, -.5);
  both(s => {
    box(.025, .5, .93, s * .845, 1.06, .04, F.trim, .012); box(.025, .26, .82, s * .845, 1.17, -.87, F.trim, .012); box(.025, .34, .62, s * .845, 1.21, -1.63, F.trim, .012);
    box(.05, .05, .36, s * .815, 1.1, -.08, F.dash, .018); box(.028, .03, .11, s * .82, 1.22, .24, F.chrome, .008); box(.02, .14, .26, s * .83, .94, .25, F.plastic, .008);
    for (let i = 0; i < 8; i++) { put(cyl(.006, .006, 'x', 6).translate(s * .83, 1.28, -.34 + i * .11), F.steel); }
    box(.03, .03, .9, s * .855, 1.345, .04, F.dash, .01);
    box(.24, .18, .55, s * .73, 1.18, -1.3, F.trim, .06);
    if (!trophy) { put(sx(rodBetween([.875, 1.34, .5], [.83, 1.94, .42], .03), s), F.liner); }
    put(sx(rodBetween([.87, 1.33, -.44], [.83, 1.96, -.44], .033), s), F.liner); put(sx(rodBetween([.87, 1.33, -1.33], [.83, 1.96, -1.33], .033), s), F.liner);
    // grab handles
    for (const z of [.12, -.85]) put(sx(tube([[.8, 1.93, z + .11], [.75, 1.875, z + .08], [.75, 1.875, z - .08], [.8, 1.93, z - .11]], .013, 14), s), F.black);
    // roll bar legs
    put(sx(tube([[.78, .82, -.5], [.8, 1.6, -.52], [.72, 1.9, -.52], [.4, 1.93, -.52], [0, 1.935, -.52]], .027, 30), s), F.satin);
    put(sx(tube([[.72, 1.9, -.52], [.75, 1.55, -1.1], [.78, 1.12, -1.5]], .022, 20), s), F.satin);
  });
  box(1.66, .015, 2.34, 0, 1.955, -.76, F.liner, .004); for (const z of [-1.5, -.95, .05]) box(1.66, .012, .025, 0, 1.944, z, F.trim, .004);
  box(.2, .03, .12, 0, 1.94, -.3, F.plastic, .012); box(.13, .006, .07, 0, 1.922, -.3, F.reverse, .002);
  both(s => box(.56, .035, .2, s * .38, 1.925, .3, F.trim, .014, -.12));
  put(rodBetween([0, 1.93, .4], [0, 1.83, .36], .008), F.satin); box(.24, .075, .025, 0, 1.815, .355, F.plastic, .012); box(.22, .06, .004, 0, 1.815, .34, F.chrome, .001);
  // dashboard
  box(1.7, .2, .2, 0, 1.22, .435, F.dash, .045); box(1.7, .035, .24, 0, 1.325, .42, F.trim, .015); box(1.66, .1, .07, 0, 1.09, .47, F.dash, .025);
  box(.4, .175, .08, .4, 1.385, .37, F.dash, .035); box(.44, .022, .1, .4, 1.502, .352, F.trim, .01); for (const d of [-.21, .21]) box(.02, .05, .09, .4 + d, 1.475, .357, F.trim, .006);
  box(.32, .25, .06, 0, 1.19, .325, F.plastic, .015);
  for (const x of [-.09, 0, .09]) { put(cyl(.027, .025, 'z', 14).translate(x, 1.14, .285), F.black); box(.005, .02, .004, x, 1.155, .27, F.white, .001); }
  box(.22, .07, .012, 0, 1.235, .29, F.black, .004); box(.14, .025, .006, 0, 1.24, .282, ['#2a6c48', .2, 0, -.5], .002);
  for (let i = 0; i < 5; i++) box(.028, .03, .018, -.1 + i * .05, 1.295, .29, i === 2 ? F.red : F.black, .006);
  for (const x of [-.73, -.22, .12, .73]) { put(torus(.05, .01, 6, 20).translate(x, x === -.22 || x === .12 ? 1.42 - .12 : 1.245, .32), F.satin); for (let i = 0; i < 4; i++) box(.085, .006, .02, x, (x === -.22 || x === .12 ? 1.3 : 1.245) - .027 + i * .018, .33, F.black, .002); }
  put(tube([[-.66, 1.3, .29], [-.66, 1.3, .24], [-.3, 1.3, .24], [-.3, 1.3, .29]], .013, 16), F.black); box(.42, .1, .012, -.48, 1.17, .33, F.trim, .004); box(.06, .02, .014, -.48, 1.2, .32, F.chrome, .004);
  // gear lever, transfer lever, handbrake, cup holders, pedals
  const lever = (a, b, r, knob) => { put(rodBetween(a, b, r), F.steel); put(ball(knob, 14, 10).translate(...b), F.black); put(cyl(.055, .07, 'y', 14, .018).translate(a[0], a[1] + .035, a[2]), F.rubber); };
  lever([0, .98, .12], [.03, 1.22, -.02], .012, .034); lever([-.09, .98, 0], [-.11, 1.14, -.08], .01, .024); lever([.1, .98, -.02], [.09, 1.11, -.09], .009, .022);
  put(rodBetween([-.02, 1.0, -.3], [-.02, 1.08, -.1], .018), F.black); put(rodBetween([-.02, 1.075, -.12], [-.02, 1.095, -.07], .02), F.plastic);
  for (const x of [-.07, .07]) put(torus(.04, .012, 6, 18).rotateX(PI / 2).translate(x, .995, -.3), F.plastic);
  for (const [x, w] of [[.52, .06], [.39, .09], [.26, .055]]) { box(w, .1, .025, x, .93, .41, F.rubber, .008, .5); for (let i = 0; i < 3; i++) box(w * .9, .008, .008, x, .905 + i * .025, .39 + i * .014, F.steel, .002); put(rodBetween([x, .93, .43], [x, 1.1, .52], .01, 6), F.satin); }
  // front seats with bolsters, centre panels and stitching; rear bench
  const stitch = (x, y0, z0, y1, z1, n = 14) => { for (let i = 0; i < n; i++) { const t = (i + .5) / n; box(.004, .004, .016, x, lerp(y0, y1, t), lerp(z0, z1, t), F.stitch, .001, Math.atan2(y0 - y1, z1 - z0)); } };
  for (const x of [.4, -.4]) {
    box(.48, .07, .5, x, 1.02, -.12, F.seat, .03); box(.28, .05, .44, x, 1.075, -.11, F.seat2, .024);
    for (const s of [1, -1]) { box(.09, .1, .5, x + s * .2, 1.07, -.12, F.seat, .045); box(.085, .56, .12, x + s * .2, 1.36, -.42, F.seat, .04, -.14); stitch(x + s * .138, 1.103, -.32, 1.103, .1); stitch(x + s * .155, 1.14, -.335, 1.56, -.395, 16); }
    box(.42, .64, .09, x, 1.38, -.455, F.seat, .04, -.14); box(.28, .56, .04, x, 1.37, -.402, F.seat2, .02, -.14); for (let i = 0; i < 3; i++) box(.27, .007, .006, x, 1.22 + i * .14, -.36 - i * .02, F.stitch, .001, -.14);
    box(.26, .15, .09, x, 1.78, -.52, F.seat, .04, -.06); for (const s of [1, -1]) put(rodBetween([x + s * .07, 1.62, -.5], [x + s * .07, 1.73, -.52], .009, 6), F.chrome);
    box(.4, .12, .4, x, .9, -.14, F.satin, .02);
    put(tube([[x + .2, 1.66, -.5], [x + .02, 1.36, -.37], [x - .17, 1.09, -.24]], .012, 12, false, 4), ['#4a4c50', .8, 0, 2]); box(.03, .07, .025, x - .19, 1.09, -.22, F.red, .006);
  }
  box(1.3, .11, .42, 0, 1.04, -1.02, F.seat, .045); box(1.3, .5, .12, 0, 1.33, -1.28, F.seat, .05, -.12); box(1.26, .12, .34, 0, .92, -1.02, F.satin, .02);
  for (const x of [-.42, 0, .42]) { box(.3, .03, .34, x, 1.1, -1.0, F.seat2, .012); box(.3, .36, .02, x, 1.33, -1.215, F.seat2, .008, -.12); box(.22, .12, .08, x, 1.64, -1.34, F.seat, .035); }
  // cargo behind the bench
  box(.5, .3, .42, -.45, 1.24, -1.66, F.canvas, .07); box(.42, .22, .36, .35, 1.2, -1.68, F.jerry, .02); put(cyl(.09, .6, 'x', 14).translate(.1, 1.41, -1.7), F.tarp);
  }
  target = M.solid;
  flush(body);
  for (const o of [...body.children]) if (o.isMesh && o.material === M.cabin) interior.add(o);

  let dash = () => {}, kit = null; const gauge = {}; let steering = new THREE.Group(); const hands = new THREE.Group(); steering.userData.axis = V3(0, 0, 1);
  if (lv < 2) {
  /* ---- decals: plates and badge lettering on one atlas ---- */
  const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
  const texOf = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const decal = (map, o = {}) => mk('decal', THREE.MeshStandardMaterial, { map, vertexColors: true, alphaTest: .45, side: THREE.DoubleSide, ...o }, 0);
  const DECAL = { k: 'decal' }, tag = (g, rough = .5) => { add(DECAL, g, '#ffffff', rough, 0, 0); };
  {
    const [c, g] = cv(512, 256); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#eceae2'; g.fillRect(0, 0, 512, 128); g.strokeStyle = '#141414'; g.lineWidth = 8; g.strokeRect(8, 8, 496, 112); g.fillStyle = '#141414'; g.font = '900 88px Arial, sans-serif'; g.fillText(trophy ? '07' : expe ? 'ZM 204' : 'ZM 118', 256, 70);
    g.fillStyle = trophy ? '#111' : '#e8e4d8'; g.font = '900 76px Arial, sans-serif'; g.fillText(trophy ? '07' : 'T A I G A', 256, 196);
    if (trophy) { g.clearRect(0, 128, 512, 128); g.fillStyle = '#f2f0ea'; g.beginPath(); g.arc(256, 192, 60, 0, TAU); g.fill(); g.lineWidth = 6; g.strokeStyle = '#111'; g.stroke(); g.fillStyle = '#111'; g.fillText('07', 256, 196); }
    const map = texOf(c), mat = decal(map, { roughness: .45 });
    const quad = (w, h, v0, v1) => { const q = new THREE.PlaneGeometry(w, h), a = q.attributes.uv; for (let i = 0; i < a.count; i++) a.setY(i, lerp(v0, v1, a.getY(i))); return q; };
    tag(quad(.4, .1, .5, 1).rotateY(PI).translate(.42, .86, -2.02)); box(.43, .125, .014, .42, .86, -2.008, F.satin, .004);
    tag(quad(.34, .085, .5, 1).translate(-.6, .66, 2.142));
    if (trophy) for (const s of [1, -1]) tag(quad(1.6, .4, 0, .5).rotateY(s * PI / 2).translate(s * (W + .014), 1.2, -.83));
    else tag(quad(.5, .25, 0, .5).rotateY(PI).translate(.34, 1.07, -2.0));
    const m = new THREE.Mesh(mergeGeometries(bins.get(DECAL)), mat); m.receiveShadow = true; bins.delete(DECAL); body.add(m);
    flush(body);
  }

  if (kind === 'stock') {
    target = M.cabin; kit = kedrCabin({ put, add, box, bins, flush, F, M, mk, interior, col, wetOn }); steering = kit.wheel;
    dash = (on, kmh, gear, rpm) => { gauge.kmh = kmh; gauge.rpm = rpm; };
  } else {
  /* ---- gauges ---- */
  const [gc, gg] = cv(512, 224), gtex = texOf(gc);
  const gmat = mk('gauges', THREE.MeshStandardMaterial, { map: gtex, emissiveMap: gtex, emissive: '#ffffff', emissiveIntensity: .75, roughness: .35, vertexColors: true }, 3);
  { const q = clean(new THREE.PlaneGeometry(.36, .1575)), n = q.attributes.position.count, P = new Float32Array(n * 4); for (let i = 0; i < n; i++) P[i * 4 + 1] = .35; q.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3)); q.setAttribute('aP', new THREE.BufferAttribute(P, 4));
    const m = new THREE.Mesh(q.rotateY(PI).translate(.4, 1.385, .326), gmat); interior.add(m); }
  const dial = (x, y, r, frac, label, value, max, step) => {
    gg.fillStyle = '#0b0c0d'; gg.beginPath(); gg.arc(x, y, r, 0, TAU); gg.fill(); gg.strokeStyle = '#9a9c9e'; gg.lineWidth = 5; gg.stroke();
    const A = f => PI * .75 + f * PI * 1.5; gg.strokeStyle = gg.fillStyle = '#e8e4d4'; gg.font = `bold ${r * .16 | 0}px Arial, sans-serif`; gg.textAlign = 'center'; gg.textBaseline = 'middle';
    for (let v = 0; v <= max + 1e-6; v += step / 2) { const a = A(v / max), major = Math.abs(v / step - Math.round(v / step)) < .01; gg.lineWidth = major ? 4 : 2; gg.beginPath(); gg.moveTo(x + Math.cos(a) * r * .9, y + Math.sin(a) * r * .9); gg.lineTo(x + Math.cos(a) * r * (major ? .76 : .83), y + Math.sin(a) * r * (major ? .76 : .83)); gg.stroke(); if (major) gg.fillText(Math.round(v), x + Math.cos(a) * r * .6, y + Math.sin(a) * r * .6); }
    gg.fillText(label, x, y - r * .25); gg.fillText(value, x, y + r * .55);
    const a = A(clamp(frac, 0, 1)); gg.strokeStyle = '#ff5a1c'; gg.lineWidth = 6; gg.beginPath(); gg.moveTo(x - Math.cos(a) * r * .15, y - Math.sin(a) * r * .15); gg.lineTo(x + Math.cos(a) * r * .82, y + Math.sin(a) * r * .82); gg.stroke(); gg.fillStyle = '#222'; gg.beginPath(); gg.arc(x, y, r * .1, 0, TAU); gg.fill();
  };
  let last = '';
  dash = (on, kmh = 0, gear = 1, rpm = 900) => {
    if (!on && last) return; const key = `${kmh}|${gear}|${rpm / 100 | 0}`; if (key === last) return; last = key;
    gg.fillStyle = '#17181a'; gg.fillRect(0, 0, 512, 224);
    dial(112, 112, 104, kmh / 160, 'km/h', kmh, 160, 20); dial(400, 112, 104, rpm / 6000, 'x1000', (rpm / 1000).toFixed(1), 6, 1);
    gg.fillStyle = '#e8e4d4'; gg.textAlign = 'center'; gg.font = 'bold 56px Arial, sans-serif'; gg.fillText(String(gear), 256, 96); gg.font = 'bold 16px Arial, sans-serif'; gg.fillText('4WD LOW', 256, 46);
    gg.fillStyle = '#3ad070'; gg.fillRect(232, 140, 48, 10); gg.fillStyle = '#e8a020'; gg.fillRect(232, 160, 30, 10); gtex.needsUpdate = true;
  };
  dash(true);

  /* ---- steering wheel and hands ---- */
  const tilt = new THREE.Group(); tilt.position.set(.4, 1.285, .14); tilt.rotation.x = .36; interior.add(tilt);
  tilt.add(steering, hands);
  target = M.cabin;
  put(torus(.185, .019, 10, lv ? 32 : 48), F.black); for (const a of [-.6, .6]) put(torus(.185, .022, 8, 10, .45).rotateZ(PI / 2 + a - .22), F.skin);
  for (const a of [0, PI, -PI / 2]) box(.17, .036, .014, Math.cos(a) * .09, Math.sin(a) * .09, 0, F.satin, .006, 0, 0, a);
  put(cyl(.058, .05, 'z', 20), F.dash); put(cyl(.03, .056, 'z', 16), F.cast); for (let i = 0; i < 6; i++) put(cyl(.005, .06, 'z', 6).translate(Math.cos(i * 1.047) * .043, Math.sin(i * 1.047) * .043, 0), F.steel);
  flush(steering);
  for (const s of [1, -1]) {
    const x = s * .165, y = .078;
    put(cbox(.05, .085, .06, .022).translate(x, y, -.012), F.skin);                                             // palm
    for (let i = 0; i < 4; i++) { const yy = y - .034 + i * .023; put(tube([[x + s * .02, yy, -.03], [x + s * .03, yy, .012], [x, yy, .034], [x - s * .022, yy, .02]], .0105, 8, false, 5), F.skin); }
    put(tube([[x - s * .01, y + .04, -.03], [x - s * .04, y + .02, -.028], [x - s * .046, y - .01, -.008]], .013, 8, false, 6), F.skin);
    put(rodBetween([x + s * .01, y - .02, -.035], [s * .235, -.06, -.17], .033, 10), F.skin);
    put(rodBetween([s * .23, -.05, -.16], [s * .27, -.19, -.4], .048, 10), F.sleeve); put(torus(.043, .011, 6, 14).rotateX(-.55).translate(s * .231, -.053, -.163), F.sleeve);
  }
  flush(hands);
  put(rodBetween([.4, 1.285, .14], [.4, 1.16, .47], .028), F.satin); put(rodBetween([.4, 1.27, .19], [.56, 1.29, .17], .009, 6), F.black); put(rodBetween([.4, 1.265, .2], [.26, 1.27, .18], .009, 6), F.black);
  flush(interior);
  }
  target = M.solid;
  }

  /* ================= wheels ================= */
  const k = R / .42;
  add(M.wheel, tyre.clone(), F.rubber[0], F.rubber[1], 0, 1); rimParts((g, f) => put(g, f, M.wheel));
  const wheelGeo = mergeGeometries(bins.get(M.wheel)); bins.clear();
  let letters = null;
  if (lv < 2) {
    const lc = document.createElement('canvas'); lc.width = lc.height = 512; const lg = lc.getContext('2d'); lg.translate(256, 256); lg.fillStyle = '#8c8a84'; lg.textAlign = 'center'; lg.textBaseline = 'middle';
    const arcText = (str, at, r, size) => { lg.font = `900 ${size}px Arial, sans-serif`; const ws = [...str].map(c => lg.measureText(c).width + 3); let a = at - ws.reduce((s, w) => s + w, 0) / r / 2; [...str].forEach((c, i) => { a += ws[i] / r / 2; lg.save(); lg.rotate(a); lg.fillText(c, 0, -r); lg.restore(); a += ws[i] / r / 2; }); };
    arcText('TAIGA M/T', 0, 224, 44); arcText('TAIGA M/T', PI, 224, 44); arcText('35x12.5 R16 LT', PI / 2, 224, 22); arcText('MUD AND SNOW 121Q', -PI / 2, 224, 22);
    lg.strokeStyle = '#3a3936'; lg.lineWidth = 3; for (const r of [198, 250]) { lg.beginPath(); lg.arc(0, 0, r, 0, TAU); lg.stroke(); }
    const t = new THREE.CanvasTexture(lc); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const lmat = mk('lettering', THREE.MeshStandardMaterial, { map: t, vertexColors: true, alphaTest: .35, side: THREE.DoubleSide }, 1);
    const ring = clean(new THREE.RingGeometry(.272 * k, .37 * k, lv ? 36 : 64)); ring.rotateY(PI / 2).translate(.1545 * TW / .3, 0, 0);
    add(lmat, ring, '#ffffff', .85, 0, 0); letters = [bins.get(lmat)[0], lmat]; bins.clear();
  }
  // hub carrier: caliper, bearing housing, forged upright with both ball joints, steering arm (outer face +x)
  const carrier = (() => {
    const p = (g, f) => put(g, f, M.wheel);
    p(move(cbox(.085, .1, .17, .03), -.055, .155 * k, 0), F.cal); for (const z of [-.055, .055]) p(cyl(.012, .1, 'x', 8).translate(-.055, .19 * k, z), F.steel);
    p(cyl(.075, .09, 'x', 12).translate(-.1, 0, 0), F.cast);
    p(move(cbox(.05, .26, .08, .018), -.125, .01, 0), F.frame); p(move(cbox(.06, .07, .1, .02), -.12, .15, 0), F.frame); p(move(cbox(.06, .07, .11, .02), -.12, -.13, 0), F.frame);
    for (const y of [.16, -.14]) { p(ball(.032, 12, 8).translate(-.13, y, 0), F.cast); p(cyl(.012, .08, 'y', 6).translate(-.13, y, 0), F.steel); }
    p(move(cbox(.035, .035, .19, .01), -.12, .02, -.085), F.frame); p(ball(.022, 10, 6).translate(-.12, .02, -.17), F.cast);
    const g = mergeGeometries(bins.get(M.wheel)); bins.clear(); return g;
  })();
  const wheels = [0, 1, 2, 3].map(i => {
    const sg = i % 2 ? -1 : 1, hub = new THREE.Group(), spin = new THREE.Group(); hub.add(spin); root.add(hub);
    const turn = g => sg > 0 ? g : g.clone().rotateY(PI);
    for (const [g, m] of letters ? [[wheelGeo, M.wheel], letters] : [[wheelGeo, M.wheel]]) { const o = new THREE.Mesh(turn(g), m); o.castShadow = m === M.wheel; o.receiveShadow = true; spin.add(o); }
    if (lv < 2) { const o = new THREE.Mesh(sg > 0 ? carrier : mirrorX(carrier), M.wheel); o.castShadow = o.receiveShadow = true; hub.add(o); }
    hub.position.set(sg * tr, S.hub - S.rest + .11, (i < 2 ? 1 : -1) * wb);
    return { hub, spin, sg };
  });

  /* ================= suspension: double wishbones, coil-overs, half-shafts, fixed differentials ================= */
  target = lv > 1 ? M.solid : M.chassis;
  const DY = .44;   // differential centre height
  for (const wz of [wb, -wb]) {
    const f = wz > 0 ? 1 : -1;
    put(ball(.14, 24, 16).scale(1.05, 1, .92).translate(0, DY, wz), F.frame);
    put(cyl(.125, .03, 'z', 20).translate(0, DY, wz + f * .128), F.cast); for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; bolt(Math.cos(a) * .106, DY + Math.sin(a) * .106, wz + f * .146, 'z', .01); }
    put(cyl(.062, .12, 'z', 16, .05).translate(0, DY, wz - f * .15), F.cast);
    for (const x of [-1, 1]) {
      put(cyl(.07, .04, 'x', 16).translate(x * .14, DY, wz), F.cast);
      box(.05, .12, .06, x * .1, .585, wz, F.frame, .012);
      // lower cradle and upper pivot brackets on the frame, coil-over tower
      box(.05, .28, .05, x * .31, .52, wz - .17, F.frame, .012); box(.05, .28, .05, x * .31, .52, wz + .17, F.frame, .012);
      for (const d of [-.17, .17]) box(.09, .07, .06, x * .25, .4, wz + d, F.frame, .012);
      for (const d of [-.22, .22]) box(.07, .09, .06, x * .4, .715, wz + d, F.frame, .012);
      box(.14, .06, .1, x * .45, 1.0, wz + .095, F.frame, .012); box(.04, .32, .07, x * .41, .85, wz + .095, F.frame, .01);
      for (const d of [-.17, .17]) bolt(x * .345, .52, wz + d, 'x', .014);
    }
    for (const d of [-.17, .17]) box(.56, .04, .06, 0, .4, wz + d, F.frame, .012);
    box(.74, .07, .08, 0, .65, wz, F.frame, .016);
    put(cyl(.038, .42, 'x', 12).translate(0, .47, wz - .19), F.cast); for (const x of [-1, 1]) put(cyl(.05, .07, 'x', 10).translate(x * .21, .47, wz - .19), F.rubber);   // steering rack / toe link carrier
    put(rodBetween([-.4, .58, wz + f * .3], [.4, .58, wz + f * .3], .018), F.satin); for (const x of [-.3, .3]) box(.06, .07, .05, x, .6, wz + f * .3, F.frame, .012);   // anti-roll bar
  }
  flush(body);
  const unit = parts => { const mat = M.chassis; for (const [g, f] of parts) put(g, f, mat); const g = mergeGeometries(bins.get(mat)); bins.clear(); return g; };
  const inst = (g, n) => { const m = new THREE.InstancedMesh(g, M.chassis, n); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); body.add(m); return m; };
  const springF = trophy ? F.red : expe ? F.yellow : ['#1a1c1e', .4, .5, 0];
  const helix = (() => { const pts = [], turns = 7, n = turns * (lv > 1 ? 7 : lv ? 11 : 18); for (let i = 0; i <= n; i++) { const t = i / n, a = t * turns * TAU, e = clamp((Math.min(t, 1 - t)) * turns, 0, 1); pts.push(V3(Math.cos(a) * .062, lerp(t < .5 ? 0 : 1, t, .35 + .65 * e), Math.sin(a) * .062)); } return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, .012, lv > 1 ? 3 : lv ? 5 : 7, false); })();
  const coils = inst(unit([[helix, springF]]), 4);
  // arms, tie rods and anti-roll parts: a unit rod with a bush at each end
  const links = inst(unit(lv > 1 ? [[cyl(.026, 1, 'y', 10).translate(0, .5, 0), F.satin]] : [[cyl(.022, 1, 'y', 10).translate(0, .5, 0), F.satin], [cyl(.033, .06, 'y', 12).translate(0, .03, 0), F.cast], [cyl(.033, .06, 'y', 12).translate(0, .97, 0), F.cast]]), 28);
  const N = lv < 2;
  const shockLo = N && inst(unit([[cyl(.031, .27, 'y', 14).translate(0, .155, 0), trophy ? F.red : expe ? F.yellow : F.satin], [cyl(.02, .06, 'z', 10), F.cast], [cyl(.05, .016, 'y', 14).translate(0, .075, 0), F.steel]]), 4);
  const shockHi = N && inst(unit([[cyl(.016, .44, 'y', 10).translate(0, .23, 0), F.chrome], [cyl(.04, .12, 'y', 14).translate(0, .08, 0), F.plastic], [cyl(.02, .06, 'z', 10), F.cast]]), 4);
  const boot = y => [0, 1, 2, 3].map(i => [cyl(.062 - i * .009, .024, 'y', 12).translate(0, y < .5 ? y + i * .03 : y - i * .03, 0), F.rubber]);
  const halves = N && inst(unit([[cyl(.025, .9, 'y', 10).translate(0, .5, 0), F.steel], ...boot(.07), ...boot(.93), [cyl(.055, .04, 'y', 6).translate(0, .02, 0), F.cast], [cyl(.055, .04, 'y', 6).translate(0, .98, 0), F.cast]]), 4);
  const shaft = N && inst(unit([[cyl(.033, .94, 'y', 12).translate(0, .5, 0), F.satin], [cyl(.046, .025, 'y', 8).translate(0, .012, 0), F.cast], [cyl(.046, .025, 'y', 8).translate(0, .988, 0), F.cast], [cbox(.085, .045, .03, .008).translate(0, .055, 0), F.steel], [cbox(.03, .045, .085, .008).translate(0, .945, 0), F.steel], [cbox(.02, .12, .012, .003).translate(0, .4, .037), F.steel]]), 2);
  // wipers: one instanced arm and blade, swung about the windscreen normal
  const wipers = N && inst(unit([[rodBetween([0, 0, .006], [-.36, .085, -.006], .007, 6), F.satin], [rodBetween([-.09, .052, 0], [-.52, .067, -.002], .009, 6), F.rubber]]), 2);
  if (wipers) wipers.material = M.solid;
  target = M.solid;

  const _a = V3(), _d = V3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = V3(1, 1, 1), _spin = new THREE.Matrix4(), WN = V3(0, .14, 1).normalize();
  const span = (mesh, i, a, b) => { _d.subVectors(b, a); const L = Math.max(_d.length(), 1e-4); _q.setFromUnitVectors(Y, _d.divideScalar(L)); mesh.setMatrixAt(i, _m.compose(a, _q, _s.set(1, L, 1))); };
  const point = (mesh, i, from, to) => { _d.subVectors(to, from).normalize(); _q.setFromUnitVectors(Y, _d); mesh.setMatrixAt(i, _m.compose(from, _q, _s.set(1, 1, 1))); };
  const turning = (mesh, i, a, b, ang) => { span(mesh, i, a, b); mesh.getMatrixAt(i, _m); mesh.setMatrixAt(i, _m.multiply(_spin.makeRotationY(ang))); };
  // a point given on the hub carrier (outer face +x), in body coordinates
  const onHub = (w, x, y, z, out) => { out.set(x * w.sg, y, z).applyQuaternion(w.hub.quaternion).add(w.hub.position); out.y += com; return out; };
  const P = Array.from({ length: 6 }, () => V3()), spinAt = [0, 0, 0, 0];
  function suspension() {
    for (let i = 0; i < 4; i++) {
      const w = wheels[i], x = w.sg, wz = i < 2 ? wb : -wb, f = i < 2 ? 1 : -1, n = i * 7;
      const lo = onHub(w, -.13, -.14, 0, P[0]), up = onHub(w, -.13, .16, 0, P[1]);
      for (const [j, d] of [-1, 1].entries()) { span(links, n + j, _a.set(x * .24, .4, wz + d * .17), lo); span(links, n + 2 + j, _a.set(x * .4, .72, wz + d * .22), up); }
      span(links, n + 4, _a.set(x * .24, .47, wz - .19), onHub(w, -.12, .02, -.17, P[2]));                 // tie rod
      // coil-over from the lower arm to the tower
      const foot = P[3].set(x * .24, .4, wz).lerp(lo, .62); foot.y += .035; foot.z = wz + .095;
      const top = P[4].set(x * .45, .975, wz + .095);
      _a.subVectors(top, foot).normalize(); span(coils, i, P[5].copy(foot).addScaledVector(_a, .075), top);
      if (shockLo) { point(shockLo, i, foot, top); point(shockHi, i, top, foot); }
      // anti-roll bar lever and drop link
      const arm = P[5].set(x * .24, .4, wz + f * .13).lerp(lo, .55), tip = P[2].set(x * .42, clamp(.58 + (arm.y - .34) * .8, .42, .8), wz + f * .17);
      span(links, n + 5, _a.set(x * .4, .58, wz + f * .3), tip); span(links, n + 6, tip, arm);
      if (halves) turning(halves, i, _a.set(x * .16, DY, wz), onHub(w, -.15, 0, 0, P[2]), spinAt[i]);
    }
    if (shaft) for (let a = 0; a < 2; a++) { const f = a ? -1 : 1; turning(shaft, a, _a.set(-.07, .65, a ? -.08 : .2), P[2].set(0, DY, f * wb - f * .2), (spinAt[a * 2] + spinAt[a * 2 + 1]) * 1.85); }
    for (const m of [coils, links, shockLo, shockHi, halves, shaft]) if (m) m.instanceMatrix.needsUpdate = true;
  }
  let phase = 0, last = 0, turn2 = 0, lampsOn;
  function swing(a) { if (!wipers) return; _q.setFromAxisAngle(WN, a); for (let i = 0; i < 2; i++) wipers.setMatrixAt(i, _m.compose(_a.set(i ? -.12 : .62, 1.385, .585), _q, _s.set(1, 1, 1))); wipers.instanceMatrix.needsUpdate = true; }
  const qr = new THREE.Quaternion(), qs = new THREE.Quaternion();
  function pose(v) {
    root.position.copy(v.p); root.quaternion.copy(v.q);
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i], kw = wheels[i], comp = clamp(w.comp, 0, .34); kw.hub.position.set(w.x, S.hub - S.rest + comp, w.z); kw.spin.rotation.x = w.spin % TAU; spinAt[i] = w.spin % TAU;
      kw.hub.quaternion.copy(qr.setFromAxisAngle(Z, kw.sg * (comp - .11) * .2)).multiply(qs.setFromAxisAngle(Y, w.st || 0));   // a little negative camber in bump
    }
    suspension();
    const now = performance.now() / 1000, dt = Math.min(.1, now - last); last = now;
    // the wheel turns a full circle each way at full lock
    const want = -clamp((v.steer || 0) / Math.max(.08, v.lockNow || .6), -1.05, 1.05) * TAU * .75;
    turn2 += (want - turn2) * (1 - Math.exp(-12 * dt));
    if (kit) kit.update(v, turn2, dt, gauge, (u.uNight || U.uNight)?.value || 0, lampsOn);
    else { steering.rotation.z = turn2; hands.rotation.z = handTurn(turn2)[0] * .4; }   // their arms are one piece with the hands, so they swing less
    // wipers run in rain or snow, and finish their stroke to park
    if (Math.max(U.uRain?.value || 0, U.uSnowing?.value || 0) > .08 || phase > 0) { phase += dt * 4.2; if (phase >= TAU) phase = Math.max(U.uRain?.value || 0, U.uSnowing?.value || 0) > .08 ? phase - TAU : 0; swing(-1.6 * (.5 - .5 * Math.cos(phase))); }
  }
  // static stance until the first pose
  suspension(); swing(0);
  kit?.update({}, 0, 1, gauge, 0, false);
  const lamps = on => { lampsOn = on; };

  const head = new THREE.Object3D(); head.position.set(0, 1.04 - com, 2.05); root.add(head);
  const eye = V3(.4, 1.71 - com, -.2);
  return { root, body, wheels, spec, mats: M, u, head, steering, eye, interior, dash, pose, lamps, gauge };
}

/* The car as the game uses it: the near model (lighter on LITE) and a far one of a few meshes that shares its mud, snow and wet.
   jeep.lod(distance, rival) picks one: far beyond 25 m, and always for rivals on LITE. Without calls it follows the camera by itself. */
export function buildJeep(spec) {
  const near = makeJeep(spec, LITE ? 1 : 0), far = makeJeep(spec, 2, near.u);
  const own = [...near.root.children]; far.root.visible = false; near.root.add(far.root);
  let isFar = false, seen = 0, manual = false;
  const show = f => { if (f === isFar) return; isFar = f; for (const o of own) o.visible = !f; far.root.visible = f; };
  const lod = (distance, rival = false) => { manual = true; show((LITE && rival) || distance > (isFar ? 23 : 25)); return isFar ? 2 : LITE ? 1 : 0; };
  const at = V3(), eyeAt = V3();
  for (const m of [near, far]) { const mesh = m.body.children.find(o => o.material === m.mats.paint); mesh.onBeforeRender = (r, sc, cam) => { if (cam.isPerspectiveCamera) seen = at.setFromMatrixPosition(mesh.matrixWorld).distanceTo(eyeAt.setFromMatrixPosition(cam.matrixWorld)); }; }
  const still = { p: V3(), q: new THREE.Quaternion() };
  function pose(v) {
    if (!manual) show(seen > (isFar ? 23 : 25));
    near.pose(v); if (isFar || FAST) far.pose({ ...still, wheels: v.wheels });
  }
  // the plain model stands in for the detailed one where only its outline counts: in the shadow map
  const cast = on => { if (isFar) return; for (const o of own) o.visible = !on; far.root.visible = on; };
  return { ...near, pose, lod, cast };
}
