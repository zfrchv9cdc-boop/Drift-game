// Lakes and river: one planar mirror at the common water level. Still water between dark trees, clear over the shallows.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { U, FAST, WATER, HALF, N, CELL, lakesNear, stream, trackX } from './world.js';

export function makeWater(lite, hidden) {
  const shader = { name: 'Rainwater', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
    vertexShader: `uniform mat4 textureMatrix; varying vec4 vR; varying vec3 vW;
      void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vR=textureMatrix*vec4(position,1.); gl_Position=projectionMatrix*viewMatrix*w; gl_Position.z-=.00012*gl_Position.w; }`,
    fragmentShader: `uniform sampler2D tDiffuse,uNoise; uniform highp sampler2DArray uPbr; uniform highp sampler2D uShade; uniform float uTime,uRain; uniform vec3 uSun,uSunCol,uHor; uniform vec4 uCar[3]; uniform vec3 uWake; varying vec4 vR; varying vec3 vW;
      float rip(vec2 p){ float h=texture2D(uNoise,p*.05+vec2(-uTime*.02,uTime*.006)).a*.5+texture2D(uNoise,p*.13+vec2(uTime*.013,-uTime*.03)).r*.35;
        for(int i=0;i<3;i++){ float d=distance(p,uCar[i].xy); if(d<16.) h+=uWake[i]*.55*sin(d*5.5-uTime*17.)*exp(-d*.28)*smoothstep(.4,1.6,d); } if(uRain>.02){ vec2 q=p*3.2, id=floor(q), f=fract(q)-.5; float a=fract(sin(dot(id,vec2(41.3,289.1)))*43758.5), t=fract(uTime*1.4+a*9.), r=length(f); h+=uRain*1.6*sin((r-t*.45)*38.)*smoothstep(.1,0.,abs(r-t*.45))*(1.-t); } return h; }
      void main(){
        vec2 g=textureLod(uShade,(vW.xz/${CELL}.+.5)/${N}.,0.).rg; float deep=${WATER}.-g.y+.05*(texture2D(uNoise,vW.xz*.21).r-.5);
        float a=smoothstep(0.,.06,deep)*mix(.86,1.,smoothstep(0.,.35,deep)); if(a<.01) discard; vec3 V=cameraPosition-vW; float dist=length(V); V/=dist;
        float e=.12, amp=.010*smoothstep(0.,.12,deep)/(1.+dist*.012), h=rip(vW.xz); vec3 n=normalize(vec3((h-rip(vW.xz+vec2(e,0.)))*amp/e*4.,1.,(h-rip(vW.xz+vec2(0.,e)))*amp/e*4.));
        vec2 r=vR.xy/vR.w+n.xz*.16; vec3 mir=texture2D(tDiffuse,r).rgb; float f=.03+.97*pow(1.-max(dot(n,V),0.),4.2);
        float lit=smoothstep(g.x-1.,g.x+1.,vW.y+.5); vec3 nr=normalize(vec3(n.x*2.6,1.,n.z*2.6)), T=refract(-V,nr,.752); float d1=max(deep,.01); vec2 bp=vW.xz+T.xz/max(-T.y,.3)*d1; for(int i=0;i<2;i++){ d1=max(${WATER}.-textureLod(uShade,(bp/${CELL}.+.5)/${N}.,0.).g,.01); bp=vW.xz+T.xz/max(-T.y,.3)*d1; }
        float gv=smoothstep(.42,.6,texture2D(uNoise,bp*.07).r); vec3 b1=texture(uPbr,vec3(bp/1.9,3.)).rgb, b2=texture(uPbr,vec3(bp/2.6,1.)).rgb; vec3 bed=pow(mix(b2,b1,gv),vec3(2.2))*vec3(.62,.56,.42);
        float c1=texture2D(uNoise,bp*.16+vec2(uTime*.021,uTime*.013)).r, c2=texture2D(uNoise,bp*.19-vec2(uTime*.017,-uTime*.019)).b, ca=pow(1.-abs(c1-c2),14.);      // caustics: ripples focus the sun on the bed
        float path=d1*(1.+1./max(-T.y,.3))*.5; vec3 mud=bed*(uHor*.75+uSunCol*lit*(.35+1.5*ca*exp(-d1*.9))*max(uSun.y,.12)*2.)*exp(-path*vec3(2.0,1.15,.95)*1.25)+vec3(.010,.020,.018)*uHor*(1.-exp(-path*1.4));
        vec3 H=normalize(V+uSun); float sp=pow(max(dot(n,H),0.),900.)*14.*lit*smoothstep(-.02,.1,uSun.y);
        gl_FragColor=vec4(mix(mud,mir,clamp(f+.06,0.,.96))+uSunCol*sp,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` };
  const size = lite ? 512 : FAST ? 768 : 1024, m = new Reflector(new THREE.PlaneGeometry(860, 860), { shader, textureWidth: size, textureHeight: size, clipBias: .002, multisample: lite || FAST ? 0 : 4 });
  Object.assign(m.material.uniforms, { uPbr: U.uPbr, uNoise: U.uNoise, uShade: U.uShade, uTime: U.uTime, uRain: U.uRain, uSun: U.uSun, uSunCol: U.uSunCol, uHor: U.uHor, uCar: U.uCar, uWake: { value: new THREE.Vector3() } });
  m.material.transparent = true; m.material.depthWrite = true; m.renderOrder = 1; m.rotation.x = -Math.PI / 2; m.position.set(0, WATER, 0); m.updateMatrixWorld();
  // draw the mirror only while some water is in view
  const fr = new THREE.Frustum(), vp = new THREE.Matrix4(), sp = new THREE.Sphere(), spots = []; let sx = 1e9, sz = 1e9;
  const seek = c => { const { x, z } = c.position; if (Math.hypot(x - sx, z - sz) < 25) return; sx = x; sz = z; spots.length = 0; for (const l of lakesNear(x, z, 400)) spots.push([l.x, l.z, l.R * 1.4]); for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) { const X = x + i * 30, Z = z + j * 30; if (stream(X, Z) < 24) spots.push([X, Z, 24]); } };
  const seen = c => { seek(c); fr.setFromProjectionMatrix(vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)); return spots.some(([x, z, R]) => { const d = Math.hypot(x - c.position.x, z - c.position.z) - R; sp.center.set(x, WATER, z); sp.radius = R; return d < (lite ? 260 : 420) && fr.intersectsSphere(sp); }); };
  // mirror only what reads in a reflection: sky, mountains, cars and buildings
  const draw = m.onBeforeRender, last = new THREE.Vector3(1e9, 0, 0); let turn = 0; m.onBeforeRender = (r, s, c) => { if (c.position.y < WATER + .03 || !seen(c)) { last.x = 1e9; return; }
    if (FAST && (turn ^= 1) && last.distanceTo(c.position) < 2) return; last.copy(c.position);      // every second frame: the old mirror picture keeps its own projection, so it stays in place
    const was = hidden().map(o => [o, o.visible]); for (const [o] of was) o.visible = false; m.ground?.userData.mirror(true); m.light?.(true); const au = r.shadowMap.autoUpdate; draw.call(m, r, s, c); r.shadowMap.autoUpdate = au; m.ground?.userData.mirror(false); m.light?.(false); for (const [o, v] of was) o.visible = v; };
  m.follow = (x, z) => { m.position.set(Math.round(x), WATER, Math.round(z)); m.updateMatrixWorld(); }; m.wake = m.material.uniforms.uWake.value; return m;
}
