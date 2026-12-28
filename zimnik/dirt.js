// Dirt that really lands on the car: every clod, snowball and splash that meets the body leaves its own mark on a map wrapped round it.
// The newest mark lies on top, so mud covers snow and snow covers mud, until water takes both away.
import * as THREE from 'three';
import { U } from './world.js';
const MAX = 256, REC = 8;        // x y sx sy (clip space) | kind seed alpha angle
// body coordinates: x left, y up from the ground, z forward. Tiles: left, right, front / rear, top, top (3 x 2)
const TILE = { left: [0, 0], right: [1, 0], front: [2, 0], rear: [0, 1], top: [1, 1] };
export class Dirt {
  constructor(r, res = 768) {
    this.r = r; this.rt = new THREE.WebGLRenderTarget(res, res, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); this.n = 0; this.w = 0; this.line = 0; this.rate = 0; this.t = 0;
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * REC), REC); this.buf.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aA', new THREE.InterleavedBufferAttribute(this.buf, 4, 0)); g.setAttribute('aB', new THREE.InterleavedBufferAttribute(this.buf, 4, 4)); this.geo = g;
    const o = { depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation };
    this.mat = new THREE.ShaderMaterial({ ...o, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.SrcAlphaFactor, blendDstAlpha: THREE.OneFactor, uniforms: { uNoise: U.uNoise },
      vertexShader: 'attribute vec4 aA,aB; varying vec2 vU,vC; varying vec4 vB; varying vec4 vT; void main(){ vU=position.xy; vB=aB; vec2 q=(aA.xy*.5+.5)*vec2(3.,2.); vT.xy=floor(q)/vec2(3.,2.)*2.-1.; vT.zw=(floor(q)+1.)/vec2(3.,2.)*2.-1.; float c=cos(aB.w), s=sin(aB.w); vC=aA.xy+mat2(c,s,-s,c)*position.xy*aA.zw; gl_Position=vec4(vC,0.,1.); }',
      fragmentShader: 'uniform sampler2D uNoise; varying vec2 vU,vC; varying vec4 vB,vT; void main(){ if(vC.x<vT.x||vC.y<vT.y||vC.x>vT.z||vC.y>vT.w) discard; float r=length(vU), n=texture2D(uNoise,vU*.13+vB.y*vec2(3.1,7.7)).a, m=texture2D(uNoise,vU*.32+vB.y*5.3).r; float a=(1.-smoothstep(.30,.62,r+(n-.5)*.85+(m-.5)*.3))*vB.z; if(a<.02) discard; gl_FragColor=vec4(vB.x<.5?0.:1.,vB.x<.5?1.:0.,0.,a); }' });
    this.off = new THREE.ShaderMaterial({ ...o, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { uNoise: U.uNoise, uLine: { value: 0 }, uRate: { value: 0 }, uAll: { value: 0 }, uSeed: { value: 0 } }, vertexShader: 'varying vec2 u; void main(){ u=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: 'varying vec2 u; uniform sampler2D uNoise; uniform float uLine,uRate,uAll,uSeed; void main(){ vec2 q=u*vec2(3.,2.), t=floor(q), f=q-t; bool top=t.y>.5&&t.x>.5; float y=f.y*2., n=texture2D(uNoise,vec2(f.x*2.3+uSeed,f.y*.5-uSeed*.3)).r; float a=top?0.:uRate*(1.-smoothstep(uLine-.12,uLine+.22,y+(n-.5)*.5)); a+=uAll*(.3+1.4*n); if(a<.002) discard; gl_FragColor=vec4(0.,0.,0.,a); }' });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.off); this.full.frustumCulled = false; this.s1 = new THREE.Scene(); this.s1.add(this.mesh); this.s2 = new THREE.Scene(); this.s2.add(this.full); this.cam = new THREE.Camera(); this.fresh = true; this.q = new THREE.Quaternion(); this.v = new THREE.Vector3();
  }
  // kind 0 snow, 1 mud; size in metres
  mark(face, a, y, size, kind, k = .8) { if (this.n >= MAX) return; const [tx, ty] = TILE[face], long = face === 'left' || face === 'right', w = long ? 4.4 : 2, h = face === 'top' ? 4.4 : 2, u = (a + w / 2) / w, v = face === 'top' ? (y + 2.2) / 4.4 : y / 2; if (u < 0 || u > 1 || v < 0 || v > 1) return; const d = this.buf.array, o = this.n++ * REC; d[o] = (tx + u) / 3 * 2 - 1; d[o + 1] = (ty + v) / 2 * 2 - 1; d[o + 2] = size / w / 3 * 2; d[o + 3] = size / h / 2 * 2 * (1 + Math.random() * .5); d[o + 4] = kind; d[o + 5] = Math.random(); d[o + 6] = k; d[o + 7] = (Math.random() - .5) * .5; }
  // a flying bit in world space: does it meet the body? returns true when it stuck
  meet(car, x, y, z, vx, vz, size, seed) {
    const s = car.s, v = this.v.set(x - car.p.x, y - car.p.y, z - car.p.z); if (v.lengthSq() > 7.5) return false; v.applyQuaternion(this.q); const h = v.y + s.com, ax = Math.abs(v.x), L = s.len / 2; if (ax > 1.0 || h < .42 || h > 1.95 || Math.abs(v.z) > L + .12) return false;
    const face = h > 1.86 || v.z > .75 && h > 1.12 ? 'top' : v.z > L - .22 ? 'front' : v.z < -L + .22 ? 'rear' : ax > .74 ? (v.x > 0 ? 'left' : 'right') : null; if (!face) return false; if (Math.random() < .35) return face;
    if (seed >= 3) return true; const r = Math.min(.17, .025 + size * 4.2); if (seed >= 2) { this.wash(h, .10); return true; }
    this.mark(face, face === 'left' || face === 'right' ? v.z : v.x, face === 'top' ? v.z : h, r, seed >= 1 ? 1 : 0, .55 + Math.random() * .4); return true;
  }
  // what the player's own wheels fling along the sills, doors and tail
  fling(car, w, seed, speed) { const k = seed >= 1 ? 1 : 0, e = Math.min(1, speed / 10), side = w.x > 0 ? 'left' : 'right', y = .46 + Math.random() ** 2 * (.35 + .95 * e), sz = .018 + Math.random() ** 3 * .10; if (!w.front && Math.random() < .5) this.mark('rear', (Math.random() - .5) * 1.8, .5 + Math.random() ** 1.7 * 1.35 * (.4 + .6 * e), sz, k, .5 + Math.random() * .4); else this.mark(side, w.z - .42 - Math.random() ** 1.6 * 1.25, y, sz, k, .5 + Math.random() * .45); }
  wash(line, rate, all = 0) { this.line = Math.max(this.line, line); this.rate = Math.max(this.rate, rate); this.all = Math.max(this.all || 0, all); }
  clear() { this.fresh = true; this.n = 0; }
  follow(car) { this.q.copy(car.q).invert(); }
  update(dt) {
    this.t += dt; const washing = this.rate > 0 || this.all > 0; if (!this.fresh && !this.n && !washing || this.t < .06 && !this.fresh) return; this.t = 0; const r = this.r, old = r.getRenderTarget(), ac = r.autoClear, sh = r.shadowMap.autoUpdate; r.autoClear = false; r.shadowMap.autoUpdate = false; r.setRenderTarget(this.rt);
    if (this.fresh) { const c = new THREE.Color(), a = r.getClearAlpha(); r.getClearColor(c); r.setClearColor(0, 0); r.clear(); r.setClearColor(c, a); this.fresh = false; }
    if (this.n) { this.buf.clearUpdateRanges(); this.buf.addUpdateRange(0, this.n * REC); this.buf.needsUpdate = true; this.geo.instanceCount = this.n; r.render(this.s1, this.cam); this.n = 0; }
    if (washing) { const u = this.off.uniforms; u.uLine.value = this.line; u.uRate.value = this.rate; u.uAll.value = this.all || 0; u.uSeed.value = Math.random(); r.render(this.s2, this.cam); this.line = this.rate = this.all = 0; }
    r.setRenderTarget(old); r.autoClear = ac; r.shadowMap.autoUpdate = sh;
  }
}
