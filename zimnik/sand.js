// Snow and mud: a deformable surface that keeps every track and tread print, plus thrown snow, clods, spray and mist.
import * as THREE from 'three';
import { U, heightFast, clamp, rng, sunAt, smooth, surfaceAt } from './world.js';

const REC = 11, BATCH = 1024, CELL = 8;     // ax az bx bz halfWidth depth berm side lug phase kind (-1 clod, else rubber 0..1)
// per surface (snow, mud, ice, trail, water, forest floor): depth, berm, tread relief, thrown bits, mist, bit size, colour seed
// 6 tarmac, 7 sand
const MARK = [[1, 1, 1, 1, 1, 1.2, 0], [1, .8, 1.25, 1, .10, 1.7, 1], [0, 0, 0, .22, .30, .7, 0], [.7, .6, 1, .7, .55, 1, .5], [0, 0, 0, 1.8, .5, 1.6, 2], [.9, .35, .7, .45, .12, 1.4, 1], [0, 0, 0, .10, .22, .7, 1], [.95, 1, .55, 1.2, .9, .75, 3]], SF = {};
/* The surface is a texture window around the car (rut depth, berm height, disturbance).
   Marks combine with MAX, so order never matters, and every mark is also logged on the CPU:
   when the window moves back over old ground, that ground is redrawn from the log. */
export class SandMap {
  constructor(renderer, res, win, maxLog) {
    this.r = renderer; this.res = res; this.win = win; U.uWin.value = win; U.uDefPx.value = 1 / res;
    const o = { type: renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.a = new THREE.WebGLRenderTarget(res, res, o); this.b = new THREE.WebGLRenderTarget(res, res, o);
    const lo = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }; this.far = { res: 1024, win: U.uWinW.value, a: new THREE.WebGLRenderTarget(1024, 1024, lo), b: new THREE.WebGLRenderTarget(1024, 1024, lo), org: U.uOrgW.value, def: U.uDefFar, far: true };
    this.org = U.uOrg.value;
    this.fine = { res: res, win: res >= 2048 ? 22 : 18, a: new THREE.WebGLRenderTarget(res, res, o), b: new THREE.WebGLRenderTarget(res, res, o), org: U.uOrgF.value, def: U.uDefF }; U.uWinF.value = this.fine.win; U.uDefPxF.value = 1 / res;
    this.wide = { res, win, a: this.a, b: this.b, org: this.org, def: U.uDef }; this.log = new Float32Array(maxLog * REC); this.max = maxLog; this.n = 0; this.cells = new Map(); this.q = [];
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(BATCH * REC), REC); this.buf.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aSeg', new THREE.InterleavedBufferAttribute(this.buf, 4, 0)); g.setAttribute('aA', new THREE.InterleavedBufferAttribute(this.buf, 4, 4)); g.setAttribute('aB', new THREE.InterleavedBufferAttribute(this.buf, 3, 8));
    const vs = far => /* glsl */`attribute vec4 aSeg,aA; attribute vec3 aB; uniform vec2 uO; uniform float uW; varying vec2 vP; varying float vL; varying vec4 vA; varying vec3 vB; varying vec2 vWd;
      void main(){ vec2 a=aSeg.xy,b=aSeg.zw,d=b-a; float L=length(d); d=L>1e-4?d/L:vec2(0.,1.); vec2 s=vec2(d.y,-d.x); float hw=${far ? 'max(aA.x*1.5,.8)' : 'aA.x'}; float e=hw*2.3+.06; vec2 m=(a+b)*.5; float al=position.y*(L*.5+e), ac=position.x*e; vec2 w=m+d*al+s*ac; vP=vec2(ac,al+L*.5); vL=L; vA=vec4(hw,aA.yzw); vB=aB; vWd=w; gl_Position=vec4((w-uO)/uW*2.-1.,0.,1.); }`;
    const blend = { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true };
    this.mat = new THREE.ShaderMaterial({ ...blend, uniforms: { uO: { value: this.org }, uW: { value: win }, uPx: { value: win / res }, uNoise: U.uNoise }, vertexShader: vs(false), fragmentShader: /* glsl */`
      uniform sampler2D uNoise; uniform float uPx; varying vec2 vP,vWd; varying float vL; varying vec4 vA; varying vec3 vB;
      // mud-terrain tread: staggered centre blocks, big shoulder lugs, a thin sipe through each; 1 where rubber presses
      float box1(float x,float a,float b,float e){ return smoothstep(a-e,a+e,x)*(1.-smoothstep(b-e,b+e,x)); }
      float treadAt(float x,float y){ float e=.05+uPx*7., q=abs(x), side=x>0.?.5:0.; float c=fract(y/.098+side+q*.55), h=fract(y/.098+side+.5-q*.35);
        float mid=box1(q,.05,.50,e*.6)*box1(c,.12,.80,e), sh=box1(q,.58,1.05,e*.6)*box1(h,.14,.72,e); float sipe=1.-.55*box1(abs(q-.28),0.,.03,.02+uPx)*step(uPx,.02); return max(mid*sipe,sh)*(1.-smoothstep(.02,.05,uPx)*.8); }
      void main(){ vec2 q=vec2(vP.x,vP.y-clamp(vP.y,0.,vL)); float hw=vA.x; vec4 n=texture2D(uNoise,vWd*.9), n2=texture2D(uNoise,vWd*3.7);
        float rough=(n.a-.5)*.5+(n2.b-.5)*.3; float d=length(q);
        if(vB.z<-.5){ float k=1.-smoothstep(.0,hw*1.6,d*(1.+rough)); if(k<=0.) discard; gl_FragColor=vec4(0.,vA.z*k,.35*k,1.); return; }      // landed clod
        float wob=d*(1.+rough*(1.-vB.x)*.55), depth=vA.y;
        // rut walls stand at about the angle of repose, so deep ruts are wider at the top
        float slope=max(depth*.62,.03)*(1.+rough*.8), in0=1.-smoothstep(hw-slope*.5,hw+slope*.5,wob);
        // walls slump a little and crumble; the floor carries the tread print, torn up where the wheel spun
        float print=treadAt(vP.x/hw,vB.y+vP.y)*vB.x, floorN=1.+(1.-vB.x)*(rough*.9), lug=(print-.45)*vB.x*min(.034,depth*.45);
        float rut=max(0.,(depth*floorN+lug)*in0), tread=print-.5;
        float side=vP.x>0.?1.:-1., as=clamp(1.+side*vA.w,.12,1.95), c=hw+slope*.7, sg=.028+slope*.32+vA.z*.45;
        float berm=vA.z*as*exp(-pow((wob-c)/sg,2.))*(1.+rough*1.3);
        gl_FragColor=vec4(rut,max(0.,berm),max(in0*(.8-.4*tread),.8*exp(-pow(max(0.,wob-c)/(sg*1.7),2.))*as*.6),vB.z*in0*(.75+.5*n2.a)); }` });
    this.matFar = new THREE.ShaderMaterial({ ...blend, uniforms: { uO: { value: new THREE.Vector2() }, uW: { value: 1 } }, vertexShader: vs(true), fragmentShader: 'varying vec2 vP; varying float vL; varying vec4 vA; varying vec3 vB; void main(){ if(vB.z<-.5) discard; float d=length(vec2(vP.x,vP.y-clamp(vP.y,0.,vL))); gl_FragColor=vec4((1.-smoothstep(vA.x*.5,vA.x*1.4,d))*clamp(.45+vA.y*4.,0.,1.)); }' });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.geo = g; this.scene = new THREE.Scene(); this.scene.add(this.mesh); this.cam = new THREE.Camera();
    this.copyMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, o: { value: new THREE.Vector2() } }, vertexShader: 'varying vec2 u; uniform vec2 o; void main(){ u=position.xy*.5+.5+o; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'varying vec2 u; uniform highp sampler2D t; void main(){ vec2 e=abs(u-.5); gl_FragColor=max(e.x,e.y)>.5?vec4(0.):texture2D(t,u); }' });
    this.copy = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.copyMat); this.copy.frustumCulled = false; this.cscene = new THREE.Scene(); this.cscene.add(this.copy);
    this.clear();
  }
  clear() { const r = this.r, old = r.getRenderTarget(), c = new THREE.Color(), a = r.getClearAlpha(); r.getClearColor(c); r.setClearColor(0, 0); for (const t of [this.wide.a, this.wide.b, this.fine.a, this.fine.b, this.far.a, this.far.b]) { t.scissorTest = false; r.setRenderTarget(t); r.clear(); } r.setClearColor(c, a); r.setRenderTarget(old); this.n = 0; this.cells.clear(); this.q.length = 0; for (const w of [this.wide, this.fine, this.far]) { w.org.set(-1e5, -1e5); w.def.value = w.a.texture; } }
  add(ax, az, bx, bz, hw, depth, berm, side, lug, phase, kind) {
    if (this.n >= this.max) this.trim();
    const i = this.n++, o = i * REC, l = this.log; l[o] = ax; l[o + 1] = az; l[o + 2] = bx; l[o + 3] = bz; l[o + 4] = hw; l[o + 5] = depth; l[o + 6] = berm; l[o + 7] = side; l[o + 8] = lug; l[o + 9] = phase; l[o + 10] = kind; this.index(i); this.q.push(i);
  }
  index(i) { const o = i * REC, l = this.log, k = Math.floor((l[o] + l[o + 2]) / 2 / CELL) * 100003 + Math.floor((l[o + 1] + l[o + 3]) / 2 / CELL); let a = this.cells.get(k); if (!a) this.cells.set(k, a = []); a.push(i); }
  trim() { const h = this.n >> 1; this.log.copyWithin(0, h * REC, this.n * REC); this.n -= h; this.cells.clear(); this.q = this.q.filter(i => i >= h).map(i => i - h); for (let i = 0; i < this.n; i++) this.index(i); }   // forget the oldest half
  draw(list, target, mat) { const r = this.r, d = this.buf.array, l = this.log; this.mesh.material = mat; r.setRenderTarget(target); for (let s = 0; s < list.length; s += BATCH) { const c = Math.min(BATCH, list.length - s); for (let i = 0; i < c; i++) { const o = list[s + i] * REC; for (let k = 0; k < REC; k++) d[i * REC + k] = l[o + k]; } this.buf.needsUpdate = true; this.geo.instanceCount = c; r.render(this.scene, this.cam); } }
  replay(w, x0, z0, x1, z1) { // redraw logged marks inside one rectangle of a window
    const px = w.res / w.win, t = w.a, X = Math.round((x0 - w.org.x) * px), Y = Math.round((z0 - w.org.y) * px), W = Math.round((x1 - x0) * px), Hh = Math.round((z1 - z0) * px); if (W <= 0 || Hh <= 0) return; const list = [];
    for (let i = Math.floor((x0 - 2) / CELL); i <= Math.floor((x1 + 2) / CELL); i++) for (let j = Math.floor((z0 - 2) / CELL); j <= Math.floor((z1 + 2) / CELL); j++) { const c = this.cells.get(i * 100003 + j); if (c) for (const k of c) list.push(k); }
    if (!list.length) return; t.scissorTest = true; t.scissor.set(X, Y, W, Hh); this.draw(list, t, w.far ? this.matFar : this.mat); t.scissorTest = false; t.scissor.set(0, 0, w.res, w.res);
  }
  update(cx, cz) {
    const r = this.r, old = r.getRenderTarget(), ac = r.autoClear, sh = r.shadowMap.autoUpdate; r.autoClear = false; r.shadowMap.autoUpdate = false;
    for (const v of [this.wide, this.fine, this.far]) {
      const w = v.win, M = v.far ? this.matFar : this.mat, u = M.uniforms; u.uO.value = v.org; u.uW.value = w; if (u.uPx) u.uPx.value = w / v.res;
      if (Math.max(Math.abs(cx - v.org.x - w / 2), Math.abs(cz - v.org.y - w / 2)) > w * .09) {
        const tx = w / v.res, nx = Math.round((cx - w / 2) / tx) * tx, nz = Math.round((cz - w / 2) / tx) * tx, ox = v.org.x, oz = v.org.y;
        this.copyMat.uniforms.t.value = v.a.texture; this.copyMat.uniforms.o.value.set(Math.round((nx - ox) / tx) / v.res, Math.round((nz - oz) / tx) / v.res); r.setRenderTarget(v.b); r.render(this.cscene, this.cam);
        [v.a, v.b] = [v.b, v.a]; v.org.set(nx, nz); v.def.value = v.a.texture; const dx = nx - ox, dz = nz - oz;
        if (Math.abs(dx) >= w || Math.abs(dz) >= w) this.replay(v, nx, nz, nx + w, nz + w);
        else { if (dx > 0) this.replay(v, ox + w, nz, nx + w, nz + w); else if (dx < 0) this.replay(v, nx, nz, ox, nz + w); if (dz > 0) this.replay(v, nx, oz + w, nx + w, nz + w); else if (dz < 0) this.replay(v, nx, nz, nx + w, oz); }
      }
      if (this.q.length) this.draw(this.q, v.a, M);
    }
    this.q.length = 0; r.setRenderTarget(old); r.autoClear = ac; r.shadowMap.autoUpdate = sh;
  }
}

/* ---------- particles: every grain clump is simulated with gravity and air drag ---------- */
const PV = /* glsl */`attribute vec4 aP,aV,aM; varying float vS; varying vec2 vU; varying vec3 vM; varying float vH; varying vec3 vPos;`;
class Pool {
  constructor(max, soft) {
    this.max = max; this.soft = soft; this.n = 0; const F = k => new Float32Array(max * k); this.p = F(3); this.v = F(3); this.life = F(1); this.age = F(1); this.size = F(1); this.kind = F(1); this.seed = F(1); this.grow = F(1);
    const g = this.geo = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [k, c] of [['aP', 4], ['aV', 4], ['aM', 4]]) { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * c), c); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); this[k] = a; }
    const uniforms = { ...U, uAmb: { value: new THREE.Color() }, uDir: { value: new THREE.Color() } }; this.u = uniforms;
    const light = /* glsl */`uniform vec3 uAmb,uDir; uniform vec3 uSun; uniform sampler2D uNoise; uniform float uTime;`;
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms, vertexShader: PV + (soft ? /* glsl */`
      void main(){ vU=position.xy; vM=aM.xyz; vS=aM.w; float a=aM.z*6.28+aM.y*.6*(aM.z-.5), c=cos(a), s=sin(a); vec4 m=viewMatrix*vec4(aP.xyz,1.); vec2 q=mat2(c,s,-s,c)*position.xy*aP.w; m.xy+=q; vPos=(transpose(mat3(viewMatrix))*m.xyz)+cameraPosition; vH=vPos.y-aV.w; gl_Position=projectionMatrix*m; }` : /* glsl */`
      void main(){ vU=position.xy; vM=aM.xyz; vS=aM.w; vec4 m=viewMatrix*vec4(aP.xyz,1.); vec3 v=mat3(viewMatrix)*aV.xyz; vec2 d=v.xy; float L=length(d); d=L>.01?d/L:vec2(1.,0.); vec2 s=vec2(-d.y,d.x); float px=-m.z*.00085; float w=max(aP.w,px)*smoothstep(.6,2.6,-m.z); vM.x*=min(1.,aP.w/max(w,1e-4)); m.xy+=d*position.x*(w+L*.0025)+s*position.y*w; vPos=aP.xyz; vH=1.; gl_Position=projectionMatrix*m; }`),
      fragmentShader: light + 'varying float vS; varying vec2 vU; varying vec3 vM; varying float vH; varying vec3 vPos;' + (soft ? /* glsl */`
      void main(){ float r=length(vU); if(r>1.) discard; vec2 u=vU*.21+vec2(vM.z*7.,vM.z*3.); vec4 n=texture2D(uNoise,u), k=texture2D(uNoise,u*2.7);
        float d=(1.-smoothstep(.15,1.,r))*smoothstep(.28,.74,n.r*.65+k.r*.45); if(vM.y>1.5) d*=.55+1.1*smoothstep(.40,.66,texture2D(uNoise,u*5.).r);
        vec3 V=normalize(vPos-cameraPosition); float f=max(dot(V,uSun),0.); float sh=.42+.58*clamp(vU.y*.7+.5+(n.b-.5)*1.6,0.,1.);
        float a=d*vM.x*smoothstep(0.,.35,vH+.05)*(1.-.4*f*f); if(a<.003) discard;
        vec3 c=mix(vec3(.90,.93,.97),vec3(.42,.36,.30),step(3.5,vM.y))*(uAmb*.85+uDir*vS*(sh*.22+.20*pow(f,5.)*(1.-d*.6)));` : /* glsl */`
      void main(){ float r=length(vU); if(r>1.) discard; float a=min(1.,vM.x)*(1.-smoothstep(.55,1.,r)); vec3 c=(vM.z>=3.?vec3(.52,.38,.23)*(.75+.5*(vM.z-3.)):vM.z>=2.?vec3(.50,.54,.56):vM.z>=1.?mix(vec3(.035,.024,.015),vec3(.10,.07,.045),vM.z-1.):mix(vec3(.80,.85,.92),vec3(.95,.96,.98),vM.z))*(uAmb*.8+uDir*vS*(.20+.10*vU.y)*(1.+.8*pow(max(dot(normalize(vPos-cameraPosition),uSun),0.),4.)*step(vM.z,1.)));`) + /* glsl */`
        gl_FragColor=vec4(c,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = soft ? 3 : 2;
  }
  add(x, y, z, vx, vy, vz, size, life, kind, grow = 0) { let i = this.n; if (i >= this.max) i = (Math.random() * this.max) | 0; else this.n++; const j = i * 3; this.p[j] = x; this.p[j + 1] = y; this.p[j + 2] = z; this.v[j] = vx; this.v[j + 1] = vy; this.v[j + 2] = vz; this.size[i] = size; this.life[i] = life; this.age[i] = 0; this.kind[i] = kind; this.seed[i] = Math.random(); this.grow[i] = grow; }
  kill(i) { const l = --this.n; if (i === l) return; for (let k = 0; k < 3; k++) { this.p[i * 3 + k] = this.p[l * 3 + k]; this.v[i * 3 + k] = this.v[l * 3 + k]; } for (const a of [this.life, this.age, this.size, this.kind, this.seed, this.grow]) a[i] = a[l]; }
  update(dt, onLand, body, dirt) {
    const { p, v } = this, wx = U.uWind.value.x * .5, soft = this.soft;
    for (let i = this.n - 1; i >= 0; i--) {
      this.age[i] += dt; if (this.age[i] > this.life[i]) { this.kill(i); continue; }
      const j = i * 3, rx = v[j] - wx, ry = v[j + 1], rz = v[j + 2], sp = Math.sqrt(rx * rx + ry * ry + rz * rz);
      if (soft && this.kind[i] < 1.5) { const k = Math.exp(-2.1 * dt); v[j] = wx + rx * k; v[j + 1] = .22 + (ry - .22) * k; v[j + 2] = rz * k; }
      else { const k = Math.min(.9, (soft ? .16 : .0011 / (this.size[i] + .004)) * sp * dt); v[j] -= rx * k; v[j + 1] -= ry * k + 9.81 * dt; v[j + 2] -= rz * k; }   // quadratic drag: finer sand slows sooner
      p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += v[j + 2] * dt; if (body && this.age[i] > .03 && dirt.meet(body, p[j], p[j + 1], p[j + 2], v[j], v[j + 2], this.size[i], this.seed[i])) { this.kill(i); continue; }
      if (!soft || this.kind[i] > 1.5) { if (v[j + 1] < 0 && p[j + 1] < heightFast(p[j], p[j + 2]) - .01) { if (!soft && sp > 9 && Math.random() < .25) { p[j + 1] += .03; v[j + 1] *= -.18; v[j] *= .4; v[j + 2] *= .4; } else { if (!soft) onLand(p[j], p[j + 2], this.size[i]); this.kill(i); } } }
    }
    const P = this.aP.array, Vv = this.aV.array, M = this.aM.array;
    for (let i = 0; i < this.n; i++) { const j = i * 3, q = i * 4, t = this.age[i] / this.life[i]; P[q] = p[j]; P[q + 1] = p[j + 1]; P[q + 2] = p[j + 2]; P[q + 3] = this.size[i] + this.grow[i] * Math.sqrt(this.age[i]); Vv[q] = v[j]; Vv[q + 1] = v[j + 1]; Vv[q + 2] = v[j + 2]; let a; if (soft) { Vv[q + 3] = heightFast(p[j], p[j + 2]); a = smooth(.03, .34, this.age[i]) * (1 - t) * (1 - t) * (this.kind[i] > 1.5 ? .42 : .24); } else a = 1; M[q] = a; M[q + 1] = soft ? this.kind[i] : 0; M[q + 2] = this.seed[i]; M[q + 3] = .15 + .85 * sunAt(p[j], p[j + 2]); }
    for (const a of [this.aP, this.aV, this.aM]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; } this.geo.instanceCount = this.n;
  }
}
export class SandFX {
  constructor(map, grains, dust) { this.map = map; this.g = new Pool(grains, false); this.d = new Pool(dust, true); this.group = new THREE.Group(); this.group.add(this.g.mesh, this.d.mesh); this.k = grains / 9000; this.land = 0; this.stamps = 0; }
  light(t) { for (const p of [this.g, this.d]) { p.u.uDir.value.copy(t.sun).multiplyScalar(t.sunI); p.u.uAmb.value.copy(t.hor).lerp(t.zen, .35).multiplyScalar(t.env * 1.15); } }
  // called once per physics tick for each car: turns wheel slip into tracks and flying sand
  wheels(car, dt, share) {
    const s = car.s, map = this.map;
    for (const w of car.wheels) {
      if (!w.on || w.Fz < 200) { w.has = false; continue; } const x = w.c.x, z = w.c.z, m = MARK[surfaceAt(x, z, SF).type]; if (!w.has) { w.has = true; w.px = x; w.pz = z; w.age = 0; if (w.air > .15) { for (let i = 0; i < 26 * share * m[3]; i++) { const a = Math.random() * 6.28, q = 1 + Math.random() * 4; this.g.add(x, w.c.y + .05, z, Math.cos(a) * q + w.gv.x * .4, 1 + Math.random() * 3.5, Math.sin(a) * q + w.gv.z * .4, .006 + Math.random() * .014, 2.5, 0); } for (let i = 0; i < 4 * m[4]; i++) this.d.add(x, w.c.y + .2, z, w.gv.x * .35 + (Math.random() - .5) * 4, .8, w.gv.z * .35 + (Math.random() - .5) * 4, .5, 1.6 + Math.random(), 1, 1.3); } w.air = 0; continue; }
      const dx = x - w.px, dz = z - w.pz, d = Math.hypot(dx, dz), load = w.Fz / (s.mass * 9.81 / 4); w.age += dt;
      const spinIn = d < .15 && w.slip > 2 && w.age > .12;
      if (m[0] && (d > .14 || spinIn) || !m[0] && d > .4) {
        // swept width: a tyre dragged sideways ploughs its length, not its width
        const ux = d > .01 ? dx / d : 0, uz = d > .01 ? dz / d : 1, yaw = car.yaw() + w.st, cs = Math.abs(ux * Math.sin(yaw) + uz * Math.cos(yaw)), sn = Math.sqrt(Math.max(0, 1 - cs * cs)), hw = .5 * (s.tw * cs + .46 * sn) * (.92 + .1 * load);
        const depth = clamp(w.sink * .92 + .018 + .05 * sn + .004 * Math.min(8, w.slip), .012, .36), berm = Math.min(.17, depth * (.30 + .45 * sn + .03 * Math.min(8, w.slip))), sg = (ux * Math.cos(yaw) - uz * Math.sin(yaw)) * (Math.sin(yaw) * ux + Math.cos(yaw) * uz >= 0 ? 1 : -1);
        const at = w.d % 170; w.d += d; map.add(w.px, w.pz, x, z, hw * (m[0] ? 1.02 : .8), depth * m[0], berm * m[1], clamp(sg * 1.5, -.9, .9), clamp(1.5 - w.slip / 6, 0, 1) * (1 - sn) * m[2], at, clamp((w.slip - 1.2) / 6 + sn * .2, 0, 1) * load); this.stamps++; w.px = x; w.pz = z; w.age = 0;
      }
      // thrown sand follows the tyre surface: back in wheelspin, outwards in a slide
      const seed0 = m[6], wet = SF.type === 4; const roll = Math.hypot(w.gv.x, w.gv.z), rate = (w.slip * w.slip * 9 + w.slip * 26 + roll * 5) * load * share * this.k * m[3]; w.em = (w.em || 0) + rate * dt; const c = w.em | 0; w.em -= c; const sv = w.sv, sl = w.slip;
      for (let i = 0; i < c && i < 60; i++) { const q = .25 + Math.random() * .75, j = .1 + .2 * sl; const e = Math.random(); this.g.add(x + (Math.random() - .5) * .3, w.c.y + .02, z + (Math.random() - .5) * .3, w.gv.x * .12 + sv.x * q * .62 + (Math.random() - .5) * j * 2, .4 + sl * .33 * e * (.5 + q) + roll * .04 * e, w.gv.z * .12 + sv.z * q * .62 + (Math.random() - .5) * j * 2, (.0035 + Math.random() ** 4 * .017) * m[5], 3, 0);  { const g = this.g, n = g.n - 1; g.seed[n] = wet ? 2.5 : seed0 === .5 ? (Math.random() < .55 ? Math.random() * .99 : 1 + Math.random() * .99) : seed0 + Math.random() * .99; if (seed0 >= 1 && Math.random() < .12) g.size[n] *= 2.6; if (share === 1 && this.dirt && g.seed[n] < 2 && Math.random() < .16) this.dirt.fling(car, w, g.seed[n], roll * .6 + sl); } if (wet) { const g = this.g, n = g.n - 1; g.v[n * 3 + 1] += 1 + roll * .10 * Math.random(); g.size[n] *= 1.7; } }
      w.dm = (w.dm || 0) + (sl * 2.6 + roll * .5) * load * share * Math.min(1, this.k * 1.2) * m[4] * dt; while (w.dm > 1) { w.dm--; const t = Math.random(); if (t < .5 && sl > 3) this.d.add(x, w.c.y + .1, z, w.gv.x * .15 + sv.x * (.2 + t * .7) + (t - .25), sl * .12 + t * 2.5, w.gv.z * .15 + sv.z * (.2 + t * .7) + Math.random() - .5, .16 + t * .2, .55 + t * .7, 2, .75); else this.d.add(x, w.c.y + .18, z, w.gv.x * .3 + sv.x * .22 + (Math.random() - .5) * 2, .5 + sl * .07, w.gv.z * .3 + sv.z * .22 + (Math.random() - .5) * 2, .28, 1.4 + Math.random() * 2.2, 1, 1.1 + sl * .05); }
    }
    for (const w of car.wheels) if (!w.on) w.air = (w.air || 0) + dt;
  }
  update(dt, cx, cz) { this.g.update(dt, (x, z, s) => { if ((this.land = (this.land + 1) % 7) === 0 && Math.abs(x - cx) < 25 && Math.abs(z - cz) < 25) this.map.add(x, z, x, z, .02 + s * 3.2, 0, .006 + s * .9, 0, 0, 0, -1); }, this.body, this.dirt); this.d.update(dt); this.map.update(cx, cz); }
}
