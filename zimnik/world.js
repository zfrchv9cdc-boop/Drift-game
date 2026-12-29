// World: procedural dunes, sandstone jebels, sky, light and shared shader code.
import * as THREE from 'three';
// Everything starts on High. Only small phones begin on Low; the menu can change it.
const saved = (() => { try { return localStorage.getItem('zimnik-quality'); } catch { return null; } })();
const touch = !!globalThis.matchMedia?.('(pointer: coarse)').matches || (globalThis.navigator?.maxTouchPoints || 0) > 1;
export const LITE = saved ? saved !== 'high' : touch && Math.min(globalThis.screen?.width || 999, globalThis.screen?.height || 999) < 600;
// Tablets draw the same High picture by the thrifty road: fewer pixels and samples in each frame, a different set every frame, gathered over time (see cine.js)
export const FAST = !LITE && ((() => { try { return localStorage.getItem('zimnik-fast'); } catch { return null; } })() ?? (touch ? '1' : '0')) === '1';
const POM_LITE = /* glsl */`      if(dist<15.&&uPbrK>0.){ vec3 V=normalize(cameraPosition-vW); float tot=0., D=0.; for(int i=0;i<5;i++){ tot+=W[i]; D+=W[i]*DEEP[i]; } D/=max(tot,.001); D*=1.-smoothstep(9.,15.,dist);
        vec2 ray=-V.xz/max(V.y,.3)*D; float prevD=0., prevT=0.;
        for(int k=0;k<=6;k++){ float t=float(k)/6.; vec2 q=w+ray*(t-.5); float h=0.; for(int i=0;i<5;i++) if(W[i]>.02) h+=W[i]*PT(i,TILE[i],q).a; float diff=t-(1.-h/max(tot,.001));
          if(diff>=0.){ float f=k==0?0.:prevD/(prevD-diff); pw=w+ray*(mix(prevT,t,f)-.5); break; } prevD=diff; prevT=t; pw=q; } }`;   // phones and tablets: a few steps, close range only

import * as Land from './land.js';
export * from './land.js';
import { N, CELL, SIZE, HALF, TILE, TM, WATER, H, SURF, TREES, KIND, rng, noise, fbm, clamp, lerp, smooth, farHeight, trackX, putTile, missing, makeTile, bakeSun, tileOf } from './land.js';

/* ---------- time of day ---------- */
const C = h => new THREE.Color(h);
// the look of the sky at some hours; every value in between is blended
const NIGHT = { sunI: 1.9, zen: '#0c1424', hor: '#26323f', glow: '#8b9cc0', sun: '#bccdf0', ground: '#2a303a', env: 2.4, exp: 1.9, fog: .0016, stars: 1, sky: 'moon', gain: .5, tint: '#8fa8e0', mist: .45, bloom: .6, sat: 1, con: 1.08, vig: .46, lo: [0, .008, .022], hi: [.96, 1, 1.04] };
const DUSK = { sunI: 3.2, zen: '#3b4a7c', hor: '#d8ab98', glow: '#ff8a55', sun: '#ff9f72', ground: '#77737f', env: 1.5, exp: 1.2, fog: .0021, stars: 0, sky: 'golden', gain: .62, tint: '#ecc6c0', mist: .8, bloom: .36, sat: .90, con: 1.08, vig: .42, lo: [.004, .002, .026], hi: [1.04, .985, .97] };
const MORN = { sunI: 4.6, zen: '#6f93b8', hor: '#e2cdb8', glow: '#ffb27a', sun: '#ffc794', ground: '#a4abb6', env: 1.35, exp: .98, fog: .0030, stars: 0, sky: 'golden', gain: .80, tint: '#f4f0f4', mist: 1.5, bloom: .34, sat: .94, con: 1.05, vig: .34, lo: [0, .006, .020], hi: [1.03, 1, .95] };
const DAY = { sunI: 4.4, zen: '#3f78b8', hor: '#c6d6e2', glow: '#fff4e2', sun: '#fff0dc', ground: '#c2ccd8', env: 1.45, exp: .92, fog: .0011, stars: 0, sky: 'noon', gain: 1.05, tint: '#ffffff', mist: .22, bloom: .22, sat: 1, con: 1.08, vig: .28, lo: [0, .004, .014], hi: [1.01, 1, .985] };
const BLUE = { ...NIGHT, sunI: 1.2, zen: '#22366a', hor: '#6b6f96', glow: '#a8708e', ground: '#424a66', exp: 1.5, env: 2, stars: .15, mist: .7, vig: .44 };
const DAYLINE = [[0, NIGHT], [5.2, NIGHT], [6.3, BLUE], [7.3, DUSK], [8.6, MORN], [11, DAY], [15.2, DAY], [17, DUSK], [18.4, BLUE], [19.8, NIGHT], [24, NIGHT]].map(([h, k]) => [h, Object.fromEntries(Object.entries(k).map(([a, v]) => [a, typeof v === 'string' && v[0] === '#' ? C(v) : v]))]);
export const NOW = { hour: 9, sunI: 1, env: 1, exp: 1, fog: .001, stars: 0, gain: 1, mist: 1, bloom: .3, sat: 1, con: 1, vig: .3, lo: [0, 0, 0], hi: [1, 1, 1], zen: C(), hor: C(), glow: C(), sun: C(), ground: C(), tint: C(), night: 0, sky: 'golden', hdr: 1 };
export const U = {
  uFrame: { value: 0 }, uGlowC: { value: new THREE.Vector4() }, uMip: { value: 1 }, uMipB: { value: 0 },   // uniforms shared by every material
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uZen: { value: C('#fff') }, uHor: { value: C('#fff') }, uGlow: { value: C('#fff') }, uGround: { value: C('#fff') }, uSunCol: { value: C('#fff') }, uSunI: { value: 1 },
  uFog: { value: .001 }, uStars: { value: 0 }, uTime: { value: 0 }, uEnvI: { value: 1 }, uCloud: { value: 0 }, uWind: { value: new THREE.Vector2(1, .3) }, uDrift: { value: new THREE.Vector3() }, uGust: { value: .2 }, uSnowOn: { value: .2 }, uWetOn: { value: 0 }, uRain: { value: 0 }, uSnowing: { value: 0 }, uNight: { value: 0 }, uAurora: { value: 1 },
  uNoise: { value: null }, uGrit: { value: null }, uSurf: { value: null }, uDetail: { value: null }, uHmap: { value: null }, uSlope: { value: null }, uShade: { value: null },
  uPbr: { value: (() => { const t = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1); t.needsUpdate = true; return t; })() }, uPbrK: { value: 0 }, uPbrMean: { value: [0, 1, 2, 3, 4].map(() => new THREE.Vector4(.5, .5, .5, .8)) }, uSplat: { value: null },
  uDef: { value: null }, uDefFar: { value: null }, uOrgW: { value: new THREE.Vector2() }, uTar: { value: new THREE.Vector2(1e6, 1) }, uDune: { value: new THREE.Vector2(1e6, 1) }, uWinW: { value: 400 }, uOrg: { value: new THREE.Vector2() }, uWin: { value: 80 }, uDefPx: { value: 1 / 2048 }, uDefF: { value: null }, uOrgF: { value: new THREE.Vector2() }, uWinF: { value: 20 }, uDefPxF: { value: 1 / 2048 },
  uGrid: { value: new THREE.Vector2() }, uCar: { value: [0, 1, 2].map(() => new THREE.Vector4(9999, 9999, 0, 1)) }, uCarY: { value: new THREE.Vector3(99, 99, 99) },
};
const SKY = /* glsl */`
uniform vec3 uSun,uZen,uHor,uGlow,uGround,uSunCol; uniform float uFog,uStars,uCloud;
// Atmospheric scattering: air molecules scatter blue light everywhere (Rayleigh), dust scatters warm light forward (Mie).
// Both light and view paths lose colour with the amount of air they cross, which reddens low suns and horizons.
const vec3 bR=vec3(.052,.121,.296); const float bM=.075;
float airMass(float y){ return 1./(max(y,0.)+.05*pow(max(y,0.)+.075,1.3)+.035); }
vec3 scatterSky(vec3 d){
  float mu=dot(d,uSun), m=airMass(d.y), ms=airMass(uSun.y), g=.76;
  vec3 sunE=exp(-(bR+bM)*min(ms,7.)*.42), ext=exp(-(bR+bM)*m*.9);
  float pR=.75*(1.+mu*mu), pM=min(.30*(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5),2.2);
  return (bR*pR+vec3(bM)*pM)/(bR+bM)*sunE*(1.-ext)*uSunCol;
}
vec3 skyCol(vec3 d){
  float y=max(d.y,0.), s=max(dot(d,uSun),0.);
  vec3 c=mix(uHor,uZen,1.-exp(-y*3.6)); c+=uGlow*(.34*pow(s,5.)*exp(-y*2.4)+.5*pow(s,90.));
  c=mix(c,scatterSky(vec3(d.x,y,d.z))*mix(1.15,.16,uStars),.42);
  return mix(c,vec3(dot(c,vec3(.25,.5,.25)))*mix(vec3(1.02,1.,.98),vec3(.86,.93,1.04),y)*mix(.95,.72,y),uCloud*.88);
}`;
// Fog = aerial perspective: distance fades to the sky colour in that direction.
THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vFogW;\n#endif';
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\nvFogW=mvPosition.xyz*mat3(viewMatrix);\n#endif';
THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\nvarying vec3 vFogW;\n' + SKY + '\n#endif';
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
{ float fd=length(vFogW); vec3 fdir=vFogW/fd, dd=fdir; dd.y=max(dd.y,.015); dd=normalize(dd);
  // aerial perspective: haze lies in the low ground and thins with height; blue is lost first and scattered in first
  float k=.0085, y0=cameraPosition.y*k, dy=fdir.y*fd*k, thick=exp(-clamp(y0,-1.,3.))*(abs(dy)>1e-3?(1.-exp(-clamp(dy,-4.,20.)))/dy:1.);
  vec3 od=pow(fd*uFog*clamp(thick,.05,2.),1.2)*vec3(.80,1.,1.32); vec3 ex=exp(-od);
  gl_FragColor.rgb=gl_FragColor.rgb*ex+skyCol(dd)*(1.-ex)*.965; }
#endif`;
// Sun shadows: percentage-closer soft shadows. Blocker search sets the blur, so edges
// are sharp where the car touches sand and soften with distance, without stair-steps.
// Headlamps: dipped beam with a sharp cut-off that rises to the kerb side, or main beam. The lamp's penumbra slides from one to the other
{ const c = THREE.ShaderChunk.lights_pars_begin, i = c.indexOf('void getSpotLightInfo('), j = c.indexOf('#endif', i); THREE.ShaderChunk.lights_pars_begin = c.slice(0, i) + `void getSpotLightInfo( const in SpotLight spotLight, const in vec3 geometryPosition, out IncidentLight light ){
    vec3 l=spotLight.position-geometryPosition; float d=length(l); light.direction=l/d; vec3 ax=-spotLight.direction, ray=-light.direction; float f=dot(ray,ax); light.color=vec3(0.); light.visible=false;
    if(f>.35&&d<spotLight.distance){ vec3 r=normalize(cross(ax,viewMatrix[1].xyz)), q=cross(r,ax); float h=dot(ray,r)/f, v=dot(ray,q)/f, hi=clamp((spotLight.penumbraCos-spotLight.coneCos)/(1.-spotLight.coneCos),0.,1.);
      float cut=.26*clamp(h,0.,.16)-.012, under=1.-smoothstep(cut-.010,cut+.012,v), dn=max(cut-v,0.), ribs=.93+.07*sin(h*58.)*sin(h*23.+1.);
      float low=under*(exp(-h*h*9.)*(.62*exp(-dn*13.)+.115*exp(-dn*2.2))+.55*exp(-(h-.05)*(h-.05)*60.-dn*34.))+.012*exp(-h*h*5.-v*v*7.);
      float high=1.4*exp(-h*h*46.-(v+.002)*(v+.002)*420.)+.20*exp(-h*h*9.-v*v*60.)+.5*low;
      float I=mix(low,high,hi)*ribs*smoothstep(.35,.6,f); light.color=spotLight.color*I*getDistanceAttenuation(d,spotLight.distance,2.); light.visible=I>1e-4; } }
` + c.slice(j); }
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment
  .replace('float getShadow(', /* glsl */`
  uniform float uFrame; float ign(vec2 p){ p+=5.588238*uFrame; return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
  float pcss(sampler2D m, vec2 size, vec2 uv, float z, float rad){
    float rot=ign(gl_FragCoord.xy)*6.2832, sum=0., cnt=0.; 
    for(int i=0;i<${LITE || FAST ? 5 : 8};i++){ float r=sqrt((float(i)+.5)/${LITE || FAST ? '5' : '8'}.), a=float(i)*2.39996+rot; float d=unpackRGBAToDepth(texture2D(m,uv+r*.012*rad*vec2(cos(a),sin(a)))); if(d<z){sum+=d;cnt+=1.;} }
    if(cnt<.5) return 1.;
    float pen=clamp((z-sum/cnt)*.60*rad,1.6/size.x,.026*rad), s=0.;
    for(int i=0;i<${FAST ? 9 : LITE ? 12 : 18};i++){ float r=sqrt((float(i)+.5)/${FAST ? '9' : LITE ? '12' : '18'}.), a=float(i)*2.39996+rot; s+=texture2DCompare(m,uv+r*pen*vec2(cos(a),sin(a)),z); }
    return s/${FAST ? '9' : LITE ? '12' : '18'}.;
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
  const mk = (arr, fmt, type, lin = THREE.LinearFilter) => { const t = new THREE.DataTexture(arr, N, N, fmt, type); t.minFilter = t.magFilter = lin; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t; };
  U.uSurf.value = mk(new Uint16Array(N * N * 4), THREE.RGBAFormat, THREE.HalfFloatType); U.uSplat.value = mk(new Uint8Array(N * N * 4), THREE.RGBAFormat, THREE.UnsignedByteType); U.uHmap.value = mk(H, THREE.RedFormat, THREE.FloatType, THREE.NearestFilter);
  U.uSlope.value = mk(new Uint16Array(N * N * 4), THREE.RGBAFormat, THREE.HalfFloatType); U.uShade.value = mk(new Uint16Array(N * N * 2), THREE.RGFormat, THREE.HalfFloatType);
}
/* ---------- the land arrives in tiles, made by a background worker ---------- */
const hf = THREE.DataUtils.toHalfFloat;
export function dress(t) { const n = t.h.length; t.hf = new Uint16Array(n * 4); t.sp = new Uint8Array(n * 4); for (let k = 0, o = 0; k < n; k++, o += 4) { for (let c = 0; c < 4; c++) t.hf[o + c] = hf(t.sf[o + c]); t.sp[o] = 255 * clamp(t.sf[o + 3], 0, 1); t.sp[o + 1] = t.kd[k] & 2 ? 255 : 0; t.sp[o + 2] = 255 * smooth(3.1, 1.3, t.sf[o + 2]); t.sp[o + 3] = t.tr[k]; } return t; }
export class Stream {
  constructor(renderer) { this.r = renderer; this.at = new THREE.Vector2(1e9, 0); this.queue = []; this.sun = null; this.count = 0; this.ready = false; this.pos = new THREE.Vector2(); this.stamp = 0;
    const part = (type, fmt, Arr, ch) => { const t = new THREE.DataTexture(new Arr(TILE * TILE * ch), TILE, TILE, fmt, type); t.needsUpdate = true; return t; };
    this.pH = part(THREE.FloatType, THREE.RedFormat, Float32Array, 1); this.pS = part(THREE.HalfFloatType, THREE.RGBAFormat, Uint16Array, 4); this.pP = part(THREE.UnsignedByteType, THREE.RGBAFormat, Uint8Array, 4);
    try { this.w = new Worker(new URL('./landworker.js', import.meta.url), { type: 'module' }); this.w.onmessage = e => { this.alive = true; const d = e.data; if (d.tile) this.queue.push(d.tile); else this.bake = d; }; this.w.onerror = () => { this.w = null; }; } catch { this.w = null; } }
  light(v) { if (this.sun && this.sun.distanceTo(v) < .022) return; this.sun = (this.sun || new THREE.Vector3()).copy(v); this.w ? this.w.postMessage({ sun: v.toArray() }) : this.dirty = true; }
  put(t) { if (!t.hf) dress(t); const [a, b] = putTile(t); this.pos.set(a, b); this.count++; for (const [src, dst, arr] of [[this.pH, U.uHmap, t.h], [this.pS, U.uSurf, t.hf], [this.pP, U.uSplat, t.sp]]) { const d = dst.value.image.data, c = arr.length / TILE / TILE; if (arr !== t.h) for (let j = 0; j < TILE; j++) d.set(arr.subarray(j * TILE * c, (j + 1) * TILE * c), ((b + j) * N + a) * c); if (!this.ready) continue; src.image.data.set(arr); this.r.copyTextureToTexture(src, dst.value, null, this.pos); } }
  shade(d) { if (this.ready) { for (const [u, a] of [[U.uSlope, d.slope], [U.uShade, d.shade]]) { u.value.image.data = a; u.value.needsUpdate = true; } } else { U.uSlope.value.image.data = d.slope; U.uShade.value.image.data = d.shade; U.uSlope.value.needsUpdate = U.uShade.value.needsUpdate = true; } }
  local(x, z) { const m = missing(x, z); if (m.length && (!this.ready || performance.now() - this.stamp > 120)) { this.stamp = performance.now(); this.put(makeTile(m[0][0], m[0][1])); this.dirty = true; } else if (!m.length && this.dirty && this.sun) { this.dirty = false; const b = bakeSun(...this.sun.toArray(), x, z), h = a => { const o = new Uint16Array(a.length); for (let i = 0; i < a.length; i++) o[i] = hf(a[i]); return o; }; this.shade({ slope: h(b.slope), shade: h(b.shade) }); } return m.length; }
  update(x, z) { if (!this.w) { this.local(x, z); return; } if (Math.hypot(x - this.at.x, z - this.at.y) > 20) { this.at.set(x, z); this.w.postMessage({ at: [x, z] }); } if (this.queue.length) this.put(this.queue.shift()); else if (this.bake) { this.shade(this.bake); this.bake = null; } }
  async fill(x, z, tell) { const t0 = performance.now(); this.at.set(x, z); this.w?.postMessage({ at: [x, z] }); let baked = this.ready && !missing(x, z).length; for (;;) { if (this.w) { if (!this.alive && performance.now() - t0 > 5000) { this.w.terminate(); this.w = null; continue; } while (this.queue.length) this.put(this.queue.shift()); if (this.bake && !missing(x, z).length) { this.shade(this.bake); this.bake = null; baked = true; } tell?.(this.count / 64); if (baked) break; await new Promise(r => setTimeout(r, 30)); } else { const left = this.local(x, z); tell?.(1 - left / 64); if (!left && !this.dirty) break; await new Promise(r => setTimeout(r)); } }
    this.ready = true; for (const u of [U.uHmap, U.uSurf, U.uSplat]) u.value.needsUpdate = true; }
}
export function sunAt(x, z) { const i = Math.round(x / CELL) & N - 1, j = Math.round(z / CELL) & N - 1; return THREE.DataUtils.fromHalfFloat(U.uSlope.value.image.data[(j * N + i) * 4 + 2]); }
/* ---------- terrain mesh: dense near the car, coarse far away ---------- */
export function makeTerrain(cells) {
  const near = LITE ? .11 : .09, core = Math.round(cells * .27), half = Math.round(cells * .47), ax = [0], A = LITE ? 150 : 230; let s = near, p = 0;
  let g = 1.02; for (; g < 1.3; g += .0005) { let q = core * near, t = near; for (let i = core; i < half; i++) { t *= g; q += t; } if (q > A) break; }
  for (let i = 1; i <= half; i++) { if (i > core) s *= g; p += s; ax.push(p); }
  const line = [...ax.slice(1).reverse().map(v => -v), ...ax], n = line.length, pos = new Float32Array(n * n * 3), idx = new Uint32Array((n - 1) * (n - 1) * 6);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++) { pos[k++] = line[i]; pos[k++] = 0; pos[k++] = line[j]; }
  // cut into blocks: only those in view are drawn
  const BL = 10, cut = Array.from({ length: BL + 1 }, (_, i) => Math.round(i * (n - 1) / BL)), blocks = []; let k = 0;
  for (let bj = 0; bj < BL; bj++) for (let bi = 0; bi < BL; bi++) { const k0 = k; for (let j = cut[bj]; j < cut[bj + 1]; j++) for (let i = cut[bi]; i < cut[bi + 1]; i++) { const a = j * n + i; idx[k++] = a; idx[k++] = a + n; idx[k++] = a + 1; idx[k++] = a + 1; idx[k++] = a + n; idx[k++] = a + n + 1; } blocks.push({ k0, n: k - k0, x0: line[cut[bi]], x1: line[cut[bi + 1]], z0: line[cut[bj]], z1: line[cut[bj + 1]] }); }
  // each column and row snaps to its own power-of-two lattice, so distant vertices do not swim as the mesh follows the car
  const snap = line.map((v, i) => { const gap = i ? v - line[i - 1] : line[1] - v; return near * 2 ** Math.max(0, Math.floor(Math.log2(Math.min(gap, i < n - 1 ? line[i + 1] - v : gap) / near + 1e-3))); });
  const sp = new Float32Array(n * n * 2); for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++) { sp[k++] = snap[i]; sp[k++] = snap[j]; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('aSp', new THREE.BufferAttribute(sp, 2)); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * n * 3).fill(1), 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const DEF = /* glsl */`
  uniform highp sampler2D uDef,uSlope; uniform vec2 uOrg; uniform float uWin;
  float inWin(vec2 w){ vec2 e=abs((w-uOrg)/uWin-.5); return 1.-smoothstep(.46,.495,max(e.x,e.y)); }
  float defH(vec4 s){ return s.g*(1.-smoothstep(.004,.045,s.r))-s.r; }`;
  const TRAIL = /* glsl */`
  uniform vec2 uTar,uDune; float tarAt(float z){ return 1.-smoothstep(uTar.y-4.,uTar.y+4.,abs(z-uTar.x)); }
  float duneAt(vec2 w){ return 1.-smoothstep(uDune.y-34.,uDune.y+34.,abs(w.y-uDune.x+30.*sin(w.x*.021)+14.*sin(w.x*.057))); }
  float rootAt(float lat,float s){ return sin(s*.9+lat*.55+2.*sin(s*.13)); }
  float trailDY(float lat,float s,float d,float mud,float st){ if(d>2.6) return 0.; float a=abs(lat), n=.5+.5*sin(s*.21+3.*sin(s*.05)), hole=sin(s*.83+1.7*sin(s*.11))*cos(lat*1.9+2.*sin(s*.17)), f=1.-smoothstep(1.9,2.6,d), r=(a-.80)/.23, m=a/.34, o=(a-1.45)/.24;
    return f*(-.13*smoothstep(.62,.92,hole)-(.070+.165*mud)*(.5+.9*n)*exp(-r*r)+.045*exp(-m*m)+.06*exp(-o*o)+(.034+.034*mud)*sin(s*1.7+lat*1.3)*sin(s*.63)+(.035+.10*st)*smoothstep(.88,1.,rootAt(lat,s))); }`;
  const make = far => patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), far ? 'terrainFar' : 'terrain', [
    ['vertexShader', 'common', DEF + /* glsl */`
    ${far ? '' : TRAIL + `uniform highp sampler2D uSurf; uniform sampler2D uSplat,uNoise,uDetail; uniform highp sampler2DArray uPbr; uniform float uPbrK;
    // real relief on the 9 cm grid around the car, centred on the true ground so tyres neither float nor sink
    float relief(vec2 w, float steep, float worn){
      vec2 uv=(w+1.)/${SIZE}.; vec4 sp=texture2D(uSplat,uv); vec4 sf=texture2D(uSurf,uv);
      float mud=sp.r*(1.-sp.g), trl=sp.b*(1.-sp.g)*(1.-mud), flo=sp.a*(1.-sp.g)*(1.-mud)*(1.-trl), snow=max(0.,1.-mud-trl-flo-sp.g);
      float lod=log2(float(textureSize(uPbr,0).x)*.045/2.5);
      #define PH(L,S) (textureLod(uPbr,vec3(w/(S),L),lod).a-.5)
      float d=(snow*PH(0.,3.4)*.03+mud*PH(1.,2.6)*.05+trl*PH(3.,3.)*.03+flo*PH(4.,2.4)*.05)*(1.-worn*.7);
      return clamp(d,-.04,.04)*min(1.,uPbrK)+trailDY(sf.x,w.y,sf.z,clamp(sf.w,0.,1.),sf.y)*(1.-.93*tarAt(w.y)); }`}
    uniform highp sampler2D uHmap; uniform vec2 uGrid; ${far ? '' : 'attribute vec2 aSp;'} varying vec3 vW;
    float hTap(ivec2 p){ return texelFetch(uHmap,p&ivec2(${N - 1}),0).r; }
    float hAt(vec2 w){ w=w/${CELL}.; ivec2 i=ivec2(floor(w)); vec2 f=w-vec2(i),g=1.-f;
      vec2 a=g*g*g/6., b=(3.*f*f*f-6.*f*f+4.)/6., d=f*f*f/6., c=1.-a-b-d; vec4 X=vec4(a.x,b.x,c.x,d.x), Y=vec4(a.y,b.y,c.y,d.y); float s=0.;
      for(int y=0;y<4;y++) s+=Y[y]*dot(X,vec4(hTap(i+ivec2(-1,y-1)),hTap(i+ivec2(0,y-1)),hTap(i+ivec2(1,y-1)),hTap(i+ivec2(2,y-1)))); return s; }`, 'after'],
    ['vertexShader', 'beginnormal_vertex', /* glsl */`${far ? 'vec2 wxz=(modelMatrix*vec4(position,1.)).xz;' : 'vec2 wxz=floor((position.xz+uGrid)/aSp+.5)*aSp;'} vec2 sl0=texture2D(uSlope,(wxz+1.)/${SIZE}.).xy; vec3 objectNormal=normalize(vec3(-sl0.x,1.,-sl0.y));`, 'replace'],
    ['vertexShader', 'begin_vertex', /* glsl */`vec3 transformed=vec3(wxz.x,hAt(wxz),wxz.y); ${far ? `if(max(abs(wxz.x-uGrid.x),abs(wxz.y-uGrid.y))<${A}.) transformed.y-=2.5; vW=transformed; transformed.xz=position.xz;` : `{ float k=inWin(wxz)*(1.-smoothstep(.12,.45,max(aSp.x,aSp.y))); if(k>0.) vec2 uv=(wxz-uOrg)/uWin; float o=.055/uWin; float near=(1.-smoothstep(16.,26.,distance(wxz,uGrid)))*(1.-smoothstep(.2,.5,max(aSp.x,aSp.y))); if(near>0.){ vec2 du=(wxz-uOrg)/uWin; float worn=clamp(texture2D(uDef,du).b*1.6*inWin(wxz),0.,1.); transformed.y+=near*relief(wxz,length(sl0),worn); } transformed.y+=k*.25*(defH(texture2D(uDef,uv+vec2(o,o*.4)))+defH(texture2D(uDef,uv+vec2(-o*.4,o)))+defH(texture2D(uDef,uv-vec2(o,o*.4)))+defH(texture2D(uDef,uv-vec2(-o*.4,o)))); } vW=transformed;`}`, 'replace'],
    ['fragmentShader', 'common', DEF + TRAIL + /* glsl */`
    uniform sampler2D uNoise,uDetail,uDefFar,uGrit; uniform highp sampler2D uSurf; uniform float uDefPx; ${far ? 'uniform vec2 uGrid;' : ''} uniform vec4 uCar[3]; uniform vec3 uCarY; uniform vec4 uGlowC; varying vec3 vW;
    float gAO,gSun,gGlint,gSnow,gWet,gMir; vec3 gN; uniform float uMip,uTime,uSunI,uSnowOn,uWetOn,uRain,uSnowing,uGust,uWinW; uniform vec3 uDrift; uniform vec2 uOrgW; uniform highp sampler2D uDefF; uniform vec2 uOrgF; uniform float uWinF,uDefPxF;
    uniform sampler2D uSplat; uniform highp sampler2DArray uPbr; uniform float uPbrK; uniform vec4 uPbrMean[5];
    // snow, mud, ice, trail, forest floor
    const float TILE[5]=float[5](3.4,2.6,7.,3.,2.4), DEEP[5]=float[5](.012,.045,.0,.03,.035), NSTR[5]=float[5](.75,1.1,.35,1.,1.);
    float sunSoft(vec2 w){ vec2 p=w/${CELL}., i=floor(p), f=p-i, f2=f*f, f3=f2*f; vec2 w0=(1.-f)*(1.-f)*(1.-f)/6., w1=(3.*f3-6.*f2+4.)/6., w3=f3/6., w2=1.-w0-w1-w3, g0=w0+w1, g1=w2+w3, a=(i-.5+w1/g0)/${N}., b=(i+1.5+w3/g1)/${N}.;
      return g0.y*(g0.x*texture2D(uSlope,a).b+g1.x*texture2D(uSlope,vec2(b.x,a.y)).b)+g1.y*(g0.x*texture2D(uSlope,vec2(a.x,b.y)).b+g1.x*texture2D(uSlope,b).b); }
    float dyAt(vec2 w){ vec4 q=texture2D(uSurf,(w+1.)/${SIZE}.); return trailDY(q.x,w.y,q.z,clamp(q.w,0.,1.),q.y)*(1.-.93*tarAt(w.y)); }`, 'after'],
    ['fragmentShader', 'color_fragment', /* glsl */`
    if(vW.y<${WATER}.-.42&&cameraPosition.y>${WATER}.) discard;      // under deep water: the water draws its own bed
    { vec2 w=vW.xz; float dist=length(vW-cameraPosition); vec3 V=(cameraPosition-vW)/dist; vec2 uvM=(w+1.)/${SIZE}.;
      vec4 base=texture2D(uSlope,uvM); gSun=sunSoft(w);
      vec4 n1=texture2D(uNoise,w*.013), n2=texture2D(uNoise,w*.21), n3=texture2D(uNoise,w*2.3);
      // fresh tracks: rut depth, berm, disturbance
      float k=inWin(w); vec4 s=vec4(0.); vec2 dg=vec2(0.);
      if(k>0.){ vec2 uv=(w-uOrg)/uWin; s=texture2D(uDef,uv)*k; float e=uDefPx, m=k/(2.*e*uWin);
        dg=vec2(defH(texture2D(uDef,uv+vec2(e,0.)))-defH(texture2D(uDef,uv-vec2(e,0.))),defH(texture2D(uDef,uv+vec2(0.,e)))-defH(texture2D(uDef,uv-vec2(0.,e))))*m; }
      // close to the car a finer map takes over: every tread block is there, about a centimetre per texel
      { vec2 uv=(w-uOrgF)/uWinF, q=abs(uv-.5); float kf=1.-smoothstep(.44,.49,max(q.x,q.y)); if(kf>0.){ vec4 sF=texture2D(uDefF,uv); float e=uDefPxF, m=1./(2.*e*uWinF); vec2 df=vec2(defH(texture2D(uDefF,uv+vec2(e,0.)))-defH(texture2D(uDefF,uv-vec2(e,0.))),defH(texture2D(uDefF,uv+vec2(0.,e)))-defH(texture2D(uDefF,uv-vec2(0.,e))))*m; s=mix(s,sF,kf); dg=mix(dg,clamp(df,-2.2,2.2),kf); } }
      vec2 fu=(w-uOrgW)/uWinW; vec2 fe=abs(fu-.5); float far=texture2D(uDefFar,fu).r*(1.-k)*(1.-smoothstep(.42,.49,max(fe.x,fe.y)));
      vec4 sf=texture2D(uSurf,uvM), sp=texture2D(uSplat,uvM); float bn=(n2.r-.5)*.8+(n3.r-.5)*.35, fade=1.-smoothstep(60.,240.,dist);
      vec2 tg=vec2(0.); if(sf.z<2.8&&dist<90.){ float e=.05; tg=vec2(dyAt(w+vec2(e,0.))-dyAt(w-vec2(e,0.)),dyAt(w+vec2(0.,e))-dyAt(w-vec2(0.,e)))/(2.*e); }
      // splatting: irregular borders from noise and from the height inside each texture
      float ice=smoothstep(.35,.65,sp.g+bn*.25), mud=smoothstep(.32,.68,sp.r+bn*.55*step(.02,sp.r))*(1.-ice), trail=smoothstep(.3,.75,sp.b+bn*.4*step(.02,sp.b))*(1.-ice)*(1.-mud), flo=smoothstep(.45,.85,sp.a+bn*.9*step(.02,sp.a))*(1.-ice)*(1.-mud)*(1.-trail);
      float rut=smoothstep(.02,.16,s.r), dig=smoothstep(.17,.30,s.r)*(1.-ice);                       // deep ruts break through the snow to the ground
      float W[5]; W[2]=ice; W[1]=max(mud,dig*.8*(1.-flo)); W[3]=trail*(1.-W[1]); W[4]=max(flo,dig*.5)*(1.-W[1])*(1.-W[3]); W[0]=max(0.,1.-W[1]-W[2]-W[3]-W[4]);
      // fresh snow settles on everything that tyres have not cleared; thaw and rain take it back to wet earth
      float cov=clamp(uSnowOn*1.55-.30+(n2.r-.5)*1.3+(n1.r-.5)*.9,0.,1.)*(1.-smoothstep(.01,.05,s.r)); W[1]*=1.-.55*cov; W[3]*=1.-.72*cov; W[4]*=1.-.80*cov;
      float thaw=clamp(uWetOn*(1.-uSnowOn)*1.5-.3+(n1.r-.5)*1.6,0.,.9)*(1.-W[2]); W[4]=max(W[4],thaw*(1.-W[1]-W[3])); W[0]=max(0.,1.-W[1]-W[2]-W[3]-W[4]);
      // embedded stones, and roots that cross the track
      float stony=sf.y*(1.-W[2]), root=sf.z<2.8?stony*smoothstep(.86,.97,rootAt(sf.x,w.y))*(1.-smoothstep(2.,2.7,sf.z)):0.;
      vec2 dFx=dFdx(w), dFy=dFdy(w), wdx=dFx*uMip, wdy=dFy*uMip;
      #define PT(L,S,P) textureGrad(uPbr,vec3((P)/(S),float(L)),wdx/(S),wdy/(S))
      vec2 pw=w; float pomSh=0.;
      float flat0=max(duneAt(w)*(1.-W[1]),tarAt(w.y)*(1.-smoothstep(2.4,2.6,sf.z)));      // no relief to search under tarmac or sand
      if(uPbrK>0.&&dist<${LITE ? '12.' : '30.'}&&W[2]<.9&&flat0<.99){ float D=0.; for(int i=0;i<5;i++) D+=W[i]*DEEP[i]; D*=1.-smoothstep(${LITE ? '7.,12.' : '18.,30.'},dist);
        ${FAST ? `float pl=.5*log2(max(length(wdx),1e-7)*max(length(wdy),1e-7))+10.;\n        #define PL(L,S,P) textureLod(uPbr,vec3((P)/(S),float(L)),max(0.,pl-log2(S)))\n        #define PH(q) ((W[0]>.03?W[0]*PL(0,TILE[0],q).a:0.)+(W[1]>.03?W[1]*PL(1,TILE[1],q).a:0.)+(W[3]>.03?W[3]*PL(3,TILE[3],q).a:0.)+(W[4]>.03?W[4]*PL(4,TILE[4],q).a:0.)` : `#define PH(q) ((W[0]>.03?W[0]*PT(0,TILE[0],q).a:0.)+(W[1]>.03?W[1]*PT(1,TILE[1],q).a:0.)+(W[3]>.03?W[3]*PT(3,TILE[3],q).a:0.)+(W[4]>.03?W[4]*PT(4,TILE[4],q).a:0.)`}+W[2]*.5)
        vec2 ray=-V.xz/max(V.y,.2)*D, px0=dFx, px1=dFy; float pr=length(vec2(dot(ray,px0)/dot(px0,px0),dot(ray,px1)/dot(px1,px1)));      // how many pixels the relief can shift anything: that is all the steps worth taking
        if(pr>.6){ float a0=0., a1=1., cnt=${LITE ? '6.' : 'floor(mix(' + (FAST ? '14.,7.' : '24.,10.') + ',clamp(V.y*1.4,0.,1.)))'};
        cnt=min(cnt,ceil(pr*1.3)+2.);
        for(float q=0.;q<=cnt;q++){ float t=q/cnt; if(t>=1.-PH(w+ray*(t-.5))){ a1=t; break; } a0=t; }
        ${LITE ? '' : 'for(int q=0;q<4;q++){ if((a1-a0)*pr<.2) break; float t=(a0+a1)*.5; if(t>=1.-PH(w+ray*(t-.5))) a1=t; else a0=t; }'}
        pw=w+ray*(a1-.5);
        ${LITE ? '' : 'if(dist<18.){ float h0=PH(pw); vec2 sr=uSun.xz/max(uSun.y,.2)*D; for(int q=1;q<=' + 6 + ';q++){ float t=float(q)/' + 6 + '.*(1.-h0); pomSh=max(pomSh,smoothstep(.02,.18,PH(pw+sr*t)-h0-t)*(1.-t*.5)); } pomSh*=1.-smoothstep(11.,18.,dist); }'} } }
      // height-aware blend of the texture sets; a second, larger scale hides repetition
      vec4 PC[5]; float top=0.; for(int i=0;i<5;i++){ PC[i]=vec4(.5); if(W[i]>.01){ PC[i]=PT(i,TILE[i],pw); PC[i].rgb=mix(PC[i].rgb,PC[i].rgb*PT(i,TILE[i]*5.3,pw+17.).rgb/uPbrMean[i].rgb,.5); top=max(top,PC[i].a*.6+W[i]); } }
      vec3 c=vec3(0.); vec2 ps=vec2(0.); float rough=0., ph=0., bsum=0., B[5]; for(int i=0;i<5;i++){ B[i]=W[i]>.01?max(PC[i].a*.6+W[i]-top+.25,0.):0.; bsum+=B[i]; }
      for(int i=0;i<5;i++){ if(B[i]<=0.) continue; float b=B[i]/bsum; vec4 nm=PT(i+5,TILE[i],pw); vec2 n=nm.rg*2.-1.; ps+=b*NSTR[i]*n/sqrt(max(.1,1.-dot(n,n))); rough+=b*nm.b; c+=b*pow(max(PC[i].rgb,vec3(.001)),vec3(2.2)); ph+=b*PC[i].a; W[i]=b; }
      for(int i=0;i<5;i++) if(B[i]<=0.) W[i]=0.;
      gSnow=clamp(W[0]+W[3]*.35+W[4]*.15,0.,1.); float disturbed=clamp(s.b,0.,1.);
      // snow: bright and faintly blue in hollows, wind-packed ripples in the open, crumbly where tyres pushed it aside
      vec3 snowC=mix(vec3(.76,.82,.90),vec3(.90,.92,.95),clamp(.5+n1.r*.6-.2-base.a*1.5,0.,1.)); c=mix(c,snowC*mix(1.,dot(c,vec3(.333))/.78,.6),W[0]*.75);
      vec2 du=w/2.6; du.x+=.15*n1.r; vec4 d1=texture2D(uDetail,du); vec2 rn=(d1.rg-.502)*.55*W[0]*smoothstep(.5,.75,n1.b)*(1.-disturbed)*(1.-sp.a)*exp(-dist*.02);
      vec2 gr=(vec2(n3.a,texture2D(uNoise,w*2.3+.31).a)-.5)*(.05+.85*clamp(s.g*6.+disturbed*.5,0.,1.)*(1.-W[2]))*exp(-dist*.05);
      c*=1.-.10*rut*W[0]; c=mix(c,c*vec3(.80,.72,.64),clamp(s.g*3.,0.,.5)*(1.-W[0])*(1.-W[2]));
      if(stony>.25&&sf.z<7.&&fade>0.){ vec4 pb=textureGrad(uGrit,w/4.,wdx/4.,wdy/4.); float pk=smoothstep(.12,.4,pb.g)*step(.62,pb.b)*smoothstep(.25,.8,stony)*smoothstep(7.,2.2,sf.z)*smoothstep(.42,.6,n2.r*.6+n1.b*.4)*(1.-.75*W[0])*fade; float e=.012; vec2 pg=vec2(textureGrad(uGrit,(w+vec2(e,0.))/4.,wdx/4.,wdy/4.).g-textureGrad(uGrit,(w-vec2(e,0.))/4.,wdx/4.,wdy/4.).g,textureGrad(uGrit,(w+vec2(0.,e))/4.,wdx/4.,wdy/4.).g-textureGrad(uGrit,(w-vec2(0.,e))/4.,wdx/4.,wdy/4.).g);
        c=mix(c,mix(vec3(.10,.10,.10),vec3(.30,.28,.25),pb.b)*(.75+.5*n3.r)*(.5+.5*pb.g),pk); gr-=pg*1.6*pk; rough=mix(rough,.72-.3*uWetOn,pk); }
      if(root>0.){ float bark=.6+.8*texture2D(uNoise,vec2(w.x*1.3,w.y*6.)).r; c=mix(c,vec3(.105,.070,.045)*bark,root*(1.-.5*cov)); rough=mix(rough,.8-.35*uWetOn,root); }
      // brush of needles and bark litter under the trees
      float litter=smoothstep(.74,.86,n3.g)*smoothstep(.2,.6,sp.a+.3*n2.b)*W[0]*exp(-dist*.05); c=mix(c,vec3(.10,.065,.04),litter*.7);
      // water in the mud: puddles fill the low parts and the ruts
      float level=.34+.42*W[1]*smoothstep(-.02,-.10,sf.z<2.6?dyAt(w):0.)+.38*rut*W[1]+.25*(n2.b-.5)+.22*uWetOn-.12*uSnowOn; float pud=smoothstep(0.,.10,level-ph)*W[1]*smoothstep(.5,.9,W[1]); pud=max(pud,smoothstep(.55,.75,uWetOn*(.7+.8*(n1.b-.5)+rut*.3)-ph*.3)*W[3]*.9);
      float shore=(1.-smoothstep(${WATER}.05,${WATER}.45+.2*n2.r,vW.y))*(1.-W[2]); gWet=clamp(max(pud,max(W[1]*.55,max(shore,uWetOn*.6*(1.-W[0])))),0.,1.); c*=1.-.30*uWetOn*(1.-W[0])*(1.-W[2]); c=mix(c,c*vec3(.74,.79,.86),uWetOn*W[0]*.7); rough=mix(rough,.35,uWetOn*.5*(1.-W[2]));
      c*=1.-.45*shore*(1.-pud); c=mix(c,vec3(.018,.014,.010),pud*.8); rough=mix(rough,.30,W[1]*.5); rough=mix(rough,.18,shore*.7); rough=mix(rough,.035,pud);
      // open sand: wind ripples, warm grain, snow caught only in the hollows
      float dne=duneAt(w)*(1.-W[2])*(1.-W[1]), tar=tarAt(w.y)*(1.-smoothstep(2.62,2.92,sf.z+(n3.r-.5)*.5))*(1.-W[2])*step(sf.z,3.4);
      if(dne>.01){ float sc=clamp(uSnowOn*1.3-.62+(n1.r-.5)*1.5+base.a*2.5+(n2.r-.5)*.5,0.,1.)*(1.-smoothstep(.02,.06,s.r)), sw=dne*(1.-sc*.92); vec4 r1=texture2D(uDetail,vec2(w.x+.15*n1.r,w.y)/2.6); vec3 sandC=mix(vec3(.43,.295,.165),vec3(.62,.46,.28),clamp(.5+(n1.r-.5)*1.2+(n3.r-.5)*.5+(r1.b-.4)*.35,0.,1.)); sandC*=mix(1.,.62,uWetOn); c=mix(c,sandC,sw); rough=mix(rough,.92-.35*uWetOn,sw); gr-=(r1.rg-.502)*1.05*sw*(1.-clamp(s.b,0.,1.))*exp(-dist*.02); gSnow*=1.-sw; ps*=1.-sw; W[0]*=1.-sw; W[4]*=1.-sw; W[3]*=1.-sw; }
      // old tarmac: cracked, patched, with a worn centre line and snow blown against its edges
      if(tar>.01){ vec4 ck=textureGrad(uGrit,w/6.,wdx/6.,wdy/6.); float agg=n3.a*.5+n3.r*.5, patchy=smoothstep(.60,.63,texture2D(uNoise,w*vec2(.05,.021)+.7).b), crack=(1.-smoothstep(.02,.10,ck.r))*smoothstep(.42,.6,n1.g*.0+n2.b)*(1.-patchy); float line=(1.-smoothstep(.05,.075,abs(sf.x)))*step(fract(w.y/7.),.42)*smoothstep(.36,.62,n2.r*.6+n3.r*.4+.12);
        vec3 tc=mix(vec3(.085,.085,.088),vec3(.045,.046,.050),patchy)*(.7+.6*agg); tc=mix(tc,vec3(.62,.60,.54),line*.8); tc*=1.-.75*crack; float sn2=clamp(uSnowOn*1.25-.55+(n2.r-.5)*1.1+smoothstep(1.7,2.8,sf.z)*.45-.35*exp(-pow((abs(sf.x)-.8)/.35,2.)),0.,1.)*(1.-smoothstep(.0,.3,s.b)); tc=mix(tc,snowC*.9,sn2); float tw=tar; c=mix(c,tc,tw); rough=mix(rough,mix(mix(.82,.20,uWetOn),.8,sn2),tw); ps*=1.-.85*tw; gr=mix(gr,vec2(n3.a-.5,n3.g-.5)*.10-vec2(dFdx(crack),dFdy(crack))*.0,tw); W[1]*=1.-tw; W[3]*=1.-tw; W[4]*=1.-tw; W[0]=mix(W[0],sn2,tw); gSnow=mix(gSnow,sn2,tw); }
      // a blizzard drags long snakes of loose snow over the ground
      { float bz=uSnowing*smoothstep(.55,1.,uSnowing)*(.45+.75*uGust); if(bz>.03){ vec2 q=w-uDrift.xz*.8; q=vec2(q.x*.825+q.y*.565,q.y*.825-q.x*.565); float a1=texture2D(uNoise,vec2(q.x*.010,q.y*.075)+n1.r*.05).r, a2=texture2D(uNoise,vec2(q.x*.021+.37,q.y*.19)).g; float sn=smoothstep(.50,.72,a1*.62+a2*.38)*bz; c=mix(c,vec3(.80,.85,.91),clamp(sn,0.,.85)); rough=mix(rough,.95,sn*.8); } }
      { float road=smoothstep(2.7,1.7,sf.z)*(1.-tar)*(1.-dne)*(1.-W[0])*(1.-W[2]); c*=mix(vec3(1.),vec3(.62,.55,.48),road*(.45+.4*uWetOn)); }
      // ice: cracks hang at different depths below a dark, polished surface
      if(W[2]>.02){ vec2 pr=-V.xz/max(V.y,.25); vec3 deepC=vec3(0.); for(int i=1;i<=3;i++){ vec3 t=PT(2,TILE[2],w+pr*.07*float(i*i)+float(i)*3.7).rgb; deepC+=pow(t,vec3(2.6))/float(i+1); } float dust=smoothstep(.48,.72,n1.r*.5+n2.r*.35+n3.r*.2);
        vec3 ic=mix(vec3(.012,.035,.045)+deepC*.75+c*.35,snowC*.9,dust*.85*(1.-.8*disturbed)); c=mix(c,ic,W[2]); rough=mix(rough,mix(.06+.1*n3.g,.7,dust*(1.-.8*disturbed)),W[2]); gSnow=max(gSnow,W[2]*dust*.8); }
      vec2 g=base.xy+dg*(1.-W[2])+tg-rn-gr-ps*uPbrK*fade*(1.-pud)*(1.-.5*clamp(s.r*8.,0.,1.)); g=mix(g,base.xy*.3,pud);
      if(uRain>.02&&pud>.05&&dist<25.){ vec2 q=w*7., id=floor(q), f=fract(q)-.5; float h=fract(sin(dot(id,vec2(41.3,289.1)))*43758.5), t=fract(uTime*1.7+h*7.), r=length(f); g+=normalize(f+1e-4)*sin((r-t*.45)*42.)*smoothstep(.08,0.,abs(r-t*.45))*(1.-t)*.35*uRain*pud*step(.35,h); } gN=normalize(vec3(-g.x,1.,-g.y));
      c=mix(c,c*vec3(.72,.70,.70),far*(1.-W[2])*.5);
      // ruts shade themselves toward the sun
      float rsh=0.; if(k>0.&&s.b>.01){ vec2 sd=uSun.xz/max(length(uSun.xz),1e-3); float tn=uSun.y/max(length(uSun.xz),1e-3), h0=defH(s); vec2 uv=(w-uOrg)/uWin; for(int i=0;i<4;i++){ float t=.03+.045*float(i*i+i)*.6; rsh=max(rsh,smoothstep(0.,.02,defH(texture2D(uDef,uv+sd*t/uWin))-h0-t*tn)); } }
      gSun*=1.-.85*rsh*k*(1.-W[2]); gSun*=1.-.75*pomSh;
      gAO=(1.-.55*smoothstep(.03,.25,s.r)*(1.-W[2]))*(1.-.35*uPbrK*fade*(1.-W[0])*(1.-smoothstep(.1,.5,ph))*(1.-pud)); gAO*=1.-.20*smoothstep(.2,1.,sp.a);
      for(int i=0;i<3;i++){ vec2 q=w-uCar[i].xy; if(dot(q,q)<25.){ vec2 f=uCar[i].zw, l=abs(vec2(dot(q,vec2(f.y,-f.x)),dot(q,f)))-vec2(.75,1.85); float dd=length(max(l,0.))+min(max(l.x,l.y),0.), air=clamp((uCarY[i]-vW.y)*.9,0.,1.); gAO*=1.-.78*(1.-smoothstep(-.5,.6,dd))*(1.-air); } }
      if(vW.y<${WATER}.-.02) c*=mix(vec3(1.),vec3(.45,.42,.33),smoothstep(0.,.5,${WATER}.-vW.y));
      gMir=max(max(pud*.95,W[2]*(1.-smoothstep(.12,.5,rough))*.9),gWet*.22);
      diffuseColor.rgb=c; roughnessFactorSand=clamp(rough,.03,1.);
      vec2 cell=floor(w*190.); float h=fract(sin(dot(cell,vec2(12.99,78.23)))*43758.5);
      gGlint=step(.990,h)*pow(max(0.,sin(h*9000.+dot(V,vec3(37.,51.,43.)))),22.)*exp(-dist*.09)*gSnow*(1.-rut*.6);
    }`, 'after'],
    ['fragmentShader', 'map_fragment', 'float roughnessFactorSand=.9;', 'before'],
    ['fragmentShader', 'roughnessmap_fragment', 'float roughnessFactor=roughnessFactorSand;', 'replace'],
    ['fragmentShader', 'normal_fragment_maps', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);', 'after'],
    ['fragmentShader', 'lights_fragment_begin', THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color*=gSun;'), 'replace'],   // baked shade dims the sun only, never the headlamps
    ['fragmentShader', 'dithering_fragment', 'gl_FragColor.a=1.-clamp(gMir,0.,1.);', 'after'],
    ['fragmentShader', 'aomap_fragment', /* glsl */`{ vec3 Ls=normalize(vec3(uSun.x,.3,uSun.z)); float side=clamp(1.+1.6*(dot(gN,Ls)-Ls.y),.5,1.7); reflectedLight.indirectDiffuse*=mix(side,1.,gSun*.7);
      reflectedLight.directDiffuse*=mix(1.,gAO,.5); reflectedLight.indirectDiffuse*=gAO; reflectedLight.indirectSpecular*=mix(gAO*.5,1.,gWet);
      // light travels through snow: soft wrap past the shadow edge, blue glow in ruts and shade
      float nl=dot(gN,uSun), wrap=max(0.,(nl+.45)/1.45)-max(nl,0.); reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(.55,.75,1.)*uSunCol*uSunI*gSnow*(wrap*.30*mix(.35,1.,gSun)+.035*(1.-gSun));
      reflectedLight.directDiffuse+=gGlint*uSunCol*uSunI*1.3*gSun;
      // the player's tail lamps, reversing lamps and indicators colour the snow around them
      vec2 cq=vW.xz-uCar[0].xy; if(dot(cq,cq)<64.&&dot(uGlowC,uGlowC)>0.){ vec2 cl=vec2(cq.x*uCar[0].w-cq.y*uCar[0].z,dot(cq,uCar[0].zw)); vec2 L0=cl-vec2(.8,-2.3), R0=cl-vec2(-.8,-2.3), L1=cl-vec2(.8,2.25), R1=cl-vec2(-.8,2.25); vec4 g=vec4(dot(L0,L0),dot(R0,R0),dot(L1,L1),dot(R1,R1)); g=1./((1.+1.6*g)*(1.+1.6*g)); g.xy*=smoothstep(-1.7,-2.3,cl.y); g.zw*=smoothstep(1.7,2.2,cl.y);
        reflectedLight.directDiffuse+=diffuseColor.rgb*((vec3(1.,.05,.02)*uGlowC.x+vec3(1.,.95,.85)*uGlowC.w)*(g.x+g.y)+vec3(1.,.38,.02)*(uGlowC.y*(g.x+g.z)+uGlowC.z*(g.y+g.w))); } }`, 'after'],
  ]);
  // fog declares the sky uniforms after <common>, so uTime/uSunCol are ready in main()
  const m = new THREE.Group(), nearMat = make(false), box = new THREE.Box3(), fr = new THREE.Frustum(), vp = new THREE.Matrix4(); m.userData.step = near;
  for (const b of blocks) { const g = new THREE.BufferGeometry(); for (const k of ['aSp', 'position', 'normal']) g.setAttribute(k, geo.attributes[k]); g.setIndex(geo.index); g.setDrawRange(b.k0, b.n); const o = b.o = new THREE.Mesh(g, nearMat); o.frustumCulled = false; o.receiveShadow = true; o.renderOrder = 1 + 1e-4 * Math.hypot(b.x0 + b.x1, b.z0 + b.z1); m.add(o); }
  m.userData.see = (c, hy) => { fr.setFromProjectionMatrix(vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)); const { x, y } = U.uGrid.value; for (const b of blocks) { box.min.set(x + b.x0 - 2, -4, y + b.z0 - 2); box.max.set(x + b.x1 + 2, 75, y + b.z1 + 2); const d = Math.max(Math.abs(b.x0), Math.abs(b.x1), Math.abs(b.z0), Math.abs(b.z1)); if (d < 40) { box.min.y = hy - 40; box.max.y = hy + 40; } b.o.visible = fr.intersectsBox(box); } };
  m.userData.mirror = on => { for (const b of blocks) if (on) { b.was = b.o.visible; b.o.visible = false; } else b.o.visible = b.was; };
  // coarse tiles that leapfrog ahead as the car moves, and a ring of far forested ridges behind them
  const g2 = new THREE.PlaneGeometry(TM, TM, 16, 16); g2.rotateX(-Math.PI / 2); g2.translate(TM / 2, 0, TM / 2); g2.boundingBox = new THREE.Box3(new THREE.Vector3(0, -10, 0), new THREE.Vector3(TM, 90, TM)); g2.boundingSphere = g2.boundingBox.getBoundingSphere(new THREE.Sphere());
  const farMat = make(true), tiles = []; for (let i = 0; i < 64; i++) { const t = new THREE.Mesh(g2, farMat); t.receiveShadow = true; t.renderOrder = 1; tiles.push(t); m.add(t); }
  const RA = 128, RR = 13, rg = new THREE.BufferGeometry(), rp = new Float32Array((RA + 1) * RR * 3), ri = [], rad = i => 400 * 1.17 ** i; for (let i = 0; i < RR - 1; i++) for (let a = 0; a < RA; a++) { const u = i * (RA + 1) + a, v = u + RA + 1; ri.push(u, u + 1, v, u + 1, v + 1, v); }
  rg.setAttribute('position', new THREE.BufferAttribute(rp, 3)); rg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(rp.length), 3)); rg.setIndex(ri);
  const ring = new THREE.Mesh(rg, patch(new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), 'ridges', [['vertexShader', 'common', 'varying vec3 vRw;', 'after'], ['vertexShader', 'begin_vertex', 'vRw=(modelMatrix*vec4(position,1.)).xyz;', 'after'], ['fragmentShader', 'common', 'uniform sampler2D uNoise; uniform float uSnowOn; varying vec3 vRw;', 'after'],
    ['fragmentShader', 'color_fragment', 'float tn=texture2D(uNoise,vRw.xz*.0041).r, tk=texture2D(uNoise,vRw.xz*.034).a, tj=texture2D(uNoise,vRw.xz*.0016+.3).b; diffuseColor.rgb=mix(mix(vec3(.018,.030,.026),vec3(.055,.070,.062),tk),vec3(.55,.60,.66),clamp(smoothstep(.62,.72,tn)*.8+uSnowOn*.35*tk+.25*smoothstep(.55,.8,tj),0.,1.));', 'after']])); ring.frustumCulled = false; ring.renderOrder = 1; m.add(ring);
  let ox = 1e9, oz = 1e9, rx = 1e9, rz = 1e9; m.userData.follow = (x, z) => {
    const cx = tileOf(x - TM / 2) + 1, cz = tileOf(z - TM / 2) + 1; if (cx !== ox || cz !== oz) { ox = cx; oz = cz; tiles.forEach((t, i) => { t.position.set((cx - 4 + i % 8) * TM, 0, (cz - 4 + (i >> 3)) * TM); t.updateMatrixWorld(); }); }
    if (Math.hypot(x - rx, z - rz) > 60) { rx = x; rz = z; ring.position.set(x, 0, z); ring.updateMatrixWorld(); for (let i = 0, o = 0; i < RR; i++) for (let a = 0; a <= RA; a++, o += 3) { const r = rad(i), t = (a % RA) / RA * 6.28318, X = Math.cos(t) * r, Z = Math.sin(t) * r; rp[o] = X; rp[o + 1] = farHeight(x + X, z + Z) + (i ? 11 + (a * 7919 + i * 31) % 5 : -14) + Math.max(0, r - 900) * .035; rp[o + 2] = Z; } rg.attributes.position.needsUpdate = true; rg.computeVertexNormals(); } };
  return m;
}

/* ---------- sky and sun ---------- */
export function makeSky() {
  const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { ...U, uEnv: { value: 0 }, tSky: { value: null }, uSkyK: { value: new THREE.Vector3() }, uSkyT: { value: new THREE.Color() } }, vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position.z=gl_Position.w*.99999; }',
    fragmentShader: SKY + /* glsl */`varying vec3 vD; uniform float uEnv,uAurora,uTime; uniform sampler2D uNoise,tSky; uniform vec3 uSkyK,uSkyT;
    void main(){ vec3 d=normalize(vD), c=skyCol(d); float s=dot(d,uSun);
      // photographed HDR sky, turned so its sun sits behind ours; the painted sky stays at the horizon to match the haze
      if(uSkyK.y>0.&&d.y>0.){ float az=atan(d.z,d.x)-atan(uSun.z,uSun.x); vec2 q=vec2(fract(az/6.28318+.5*uSkyK.z+1.),.5+.0); q.y=1.-(1.-asin(min(d.y,1.))/1.570796); vec3 e=(exp2(texture2D(tSky,vec2(q.x,q.y)).rgb*7.0112)-1.)/16.; c=mix(c,e*uSkyK.x*uSkyT,smoothstep(mix(.15,.37,uStars),mix(.36,.64,uStars),d.y)*uSkyK.y); }
      if(uEnv<.5){ float k=smoothstep(.99985,.99994,s); c+=uSunCol*(uStars>.5?3.:26.)*k*(1.-uCloud)*(1.-uCloud);
        if(d.y>0.){ vec2 u=d.xz/(d.y+.16); float n=texture2D(uNoise,u*.05+vec2(uTime*.0004,0.)).r*.6+texture2D(uNoise,vec2(u.x*.09,u.y*.32)).r*.4; float cl=smoothstep(.52-.4*uCloud,.80-.3*uCloud,n)*smoothstep(.03,.3,d.y)*.42; c=mix(c,mix(uHor,uSunCol,.45)*(uStars>.5?.45:1.05),cl);
          if(uStars>.02){ vec3 g=floor(d*210.); float h=fract(sin(dot(g,vec3(12.9,78.2,37.7)))*43758.5); vec3 f=fract(d*210.)-.5; c+=step(.9945,h)*smoothstep(.32,.0,length(f))*vec3(.9,.95,1.)*(.4+2.*fract(h*913.))*smoothstep(0.,.25,d.y)*(1.-cl)*uStars*(1.-uCloud); 
            // aurora: curtains folded by noise, green low and violet high, traced through a few layers of air
            if(d.y>.04){ vec3 au=vec3(0.); for(int i=0;i<14;i++){ float hgt=1.+float(i)*.085; vec2 p=d.xz/(d.y+.12)*hgt*.55; float wv=texture2D(uNoise,p*.05+vec2(uTime*.0011,0.)).r; float band=abs(fract(p.y*.22+p.x*.07+wv*1.5+uTime*.0016)-.5)*2.; float ray=.55+.75*texture2D(uNoise,vec2(p.x*.55+wv*2.,uTime*.012)).a; float a=pow(1.-band,9.)*ray*smoothstep(.36,.62,texture2D(uNoise,p*.022+.4).b); float q=float(i)/13.; au+=a*mix(vec3(.10,.95,.45),vec3(.45,.18,.85),q*q)*exp(-q*2.2); } c+=au*.17*smoothstep(.04,.22,d.y)*uStars*uAurora*(1.-uCloud*.95); }
            float mw=exp(-pow(dot(d,normalize(vec3(.6,.35,-.7)))*3.6,2.)); c+=uStars*(1.-uCloud)*mw*vec3(.05,.055,.08)*texture2D(uNoise,d.xz*.8).r*smoothstep(0.,.3,d.y); } } }
      else if(d.y<0.) c=mix(c,uGround,smoothstep(0.,-.12,d.y));
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat); m.frustumCulled = false; m.renderOrder = 2; return m;
}
// The sky at any hour and in any weather. Cheap: called every frame. wx: {cloud, fog}
const lerpKeys = ['sunI', 'env', 'exp', 'fog', 'stars', 'gain', 'mist', 'bloom', 'sat', 'con', 'vig'], colKeys = ['zen', 'hor', 'glow', 'sun', 'ground', 'tint'], grey = new THREE.Color();
export function skyAt(hour, wx, { renderer, scene, sky, light }) {
  hour = ((hour % 24) + 24) % 24; let i = 0; while (i < DAYLINE.length - 2 && DAYLINE[i + 1][0] <= hour) i++; const [h0, a] = DAYLINE[i], [h1, b] = DAYLINE[i + 1], t = smooth(0, 1, (hour - h0) / (h1 - h0));
  for (const k of lerpKeys) NOW[k] = lerp(a[k], b[k], t); for (const k of colKeys) NOW[k].copy(a[k]).lerp(b[k], t); for (let c = 0; c < 3; c++) { NOW.lo[c] = lerp(a.lo[c], b.lo[c], t); NOW.hi[c] = lerp(a.hi[c], b.hi[c], t); }
  NOW.hour = hour; NOW.sky = t < .5 ? a.sky : b.sky; NOW.hdr = a.sky === b.sky ? 1 : Math.abs(t - .5) * 2;
  const day = (hour - 6.6) / 11.4, up = day > 0 && day < 1, n = up ? day : ((hour - 18 + 24) % 24) / 12.6, el = Math.max(.02, (up ? 29 : 34) * Math.sin(Math.PI * clamp(n, 0, 1))) * Math.PI / 180, az = (up ? 20 + 120 * day : 10 + 90 * n) * Math.PI / 180, rise = smooth(.5, up ? 5 : 9, el * 57.3);
  U.uSun.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)); NOW.night = up ? smooth(4, 1, el * 57.3) : 1; const cl = wx.cloud, dim = 1 - .86 * cl; NOW.sunI *= rise * dim; NOW.env *= 1 + .55 * cl; NOW.exp *= (1 + .38 * cl) * (up ? 1.08 : 1);
  U.uZen.value.copy(NOW.zen); U.uHor.value.copy(NOW.hor); U.uGlow.value.copy(NOW.glow).multiplyScalar(dim * lerp(.35, 1, rise)); U.uGround.value.copy(NOW.ground); U.uSunCol.value.copy(NOW.sun); U.uSunI.value = NOW.sunI; U.uFog.value = NOW.fog + wx.fog; U.uStars.value = NOW.stars; U.uCloud.value = cl; U.uNight.value = NOW.night;
  light.color.copy(NOW.sun); light.intensity = NOW.sunI; renderer.toneMappingExposure = NOW.exp; scene.environmentIntensity = NOW.env;
  const k = sky.material.uniforms, tex = skies[NOW.sky]; k.tSky.value = tex || null; k.uSkyK.value.set(NOW.gain, tex ? .88 * NOW.hdr * (1 - .9 * cl) : 0, NOW.sky === 'golden' ? 1 : 0); k.uSkyT.value.copy(NOW.tint);
}
// light from the whole sky, refreshed now and then
let pm = null, envRT = null; export function bakeEnv({ renderer, scene, sky }) {
  pm ||= new THREE.PMREMGenerator(renderer); const s = new THREE.Scene(), par = sky.parent || scene, tm = renderer.toneMapping, u = sky.material.uniforms.uEnv; u.value = 1; s.add(sky); renderer.toneMapping = THREE.NoToneMapping; const rt = pm.fromScene(s, .01, .1, 10); renderer.toneMapping = tm; u.value = 0; par.add(sky); scene.environment = rt.texture; envRT?.dispose(); envRT = rt;
}

/* ---------- HDR skies, landmark shadows, light through thin things, surface maps ---------- */
export const skies = {};
export function loadSkies(url) { return Promise.all(['golden', 'noon', 'moon'].map(k => new THREE.TextureLoader().loadAsync(url('sky-' + k + '.jpg')).then(t => { t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; skies[k] = t; }).catch(() => {}))); }
const chain = (mat, key, fn) => { const was = mat.onBeforeCompile, k0 = mat.customProgramCacheKey?.() ?? ''; mat.onBeforeCompile = (s, r) => { was.call(mat, s, r); fn(s); }; const k = k0 + key; mat.customProgramCacheKey = () => k; mat.needsUpdate = true; return mat; };
// Subsurface scattering for thin or fleshy things: sunlight enters the far side and glows through, tinted by the material
export function scatter(mat, amount, tint = '#ffb070') { const t = new THREE.Color(tint); return chain(mat, 'sss' + amount + tint, s => { s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
  #if NUM_DIR_LIGHTS > 0
  { vec3 sl=directionalLights[0].direction, sv=normalize(vViewPosition); float back=max(dot(-normal,sl),0.), wrap=max(0.,(dot(normal,sl)+.5)/1.5)-max(dot(normal,sl),0.), thru=pow(max(dot(sv,-normalize(sl+normal*.35)),0.),3.);
    reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(${t.r.toFixed(3)},${t.g.toFixed(3)},${t.b.toFixed(3)})*directionalLights[0].color*(back*.30+wrap*.35+thru*.75)*${amount.toFixed(2)}; }
  #endif`); }); }
// Procedural normal and roughness map for things that never move, laid on from three sides
export function detail(mat, scale, bump, rough = .25) { return chain(mat, 'det' + [scale, bump, rough], s => { s.uniforms.uNoise = U.uNoise; if (!/uniform sampler2D [^;]*uNoise/.test(s.fragmentShader)) s.fragmentShader = 'uniform sampler2D uNoise;\n' + s.fragmentShader; s.fragmentShader = s.fragmentShader
  .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  vec3 dW=(-vViewPosition)*mat3(viewMatrix)+cameraPosition, dN=normalize(cross(dFdx(dW),dFdy(dW))), dB=pow(abs(dN),vec3(4.)); dB/=dB.x+dB.y+dB.z; vec4 dT=texture2D(uNoise,dW.zy*${scale.toFixed(3)})*dB.x+texture2D(uNoise,dW.xz*${scale.toFixed(3)})*dB.y+texture2D(uNoise,dW.xy*${scale.toFixed(3)})*dB.z;
  roughnessFactor=clamp(roughnessFactor+(dT.r-.5)*${(rough * 2).toFixed(3)},.05,1.); diffuseColor.rgb*=.84+.32*dT.b;`)
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { float dh=(dT.r*.6+dT.a*.4)*${bump.toFixed(4)}; vec2 dH=vec2(dFdx(dh),dFdy(dh)); vec3 a=dFdx(-vViewPosition), b=dFdy(-vViewPosition), R1=cross(b,normal), R2=cross(normal,a); float det=dot(a,R1); normal=normalize(abs(det)*normal-sign(det)*(dH.x*R1+dH.y*R2)); }`); }); }
