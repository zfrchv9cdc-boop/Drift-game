// Winter rain standing on the mud flat: a planar mirror, a few centimetres deep, that ripples in the wind and around the car.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { U, POOL, N, CELL } from './world.js';

export function makeWater(lite, hidden) {
  const shader = { name: 'Rainwater', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
    vertexShader: `uniform mat4 textureMatrix; varying vec4 vR; varying vec3 vW;
      void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vR=textureMatrix*vec4(position,1.); gl_Position=projectionMatrix*viewMatrix*w; gl_Position.z-=.00012*gl_Position.w; }`,
    fragmentShader: `uniform sampler2D tDiffuse,uNoise; uniform highp sampler2D uShade; uniform float uTime; uniform vec3 uSun,uSunCol,uHor; uniform vec4 uCar[3]; uniform vec3 uWake; varying vec4 vR; varying vec3 vW;
      float rip(vec2 p){ float h=texture2D(uNoise,p*.05+vec2(-uTime*.02,uTime*.006)).a*.5+texture2D(uNoise,p*.13+vec2(uTime*.013,-uTime*.03)).r*.35;
        for(int i=0;i<3;i++){ float d=distance(p,uCar[i].xy); if(d<16.) h+=uWake[i]*.55*sin(d*5.5-uTime*17.)*exp(-d*.28)*smoothstep(.4,1.6,d); } return h; }
      void main(){
        vec2 g=textureLod(uShade,(vW.xz/${CELL}.+${N / 2}.5)/${N}.,0.).rg; float deep=${POOL.y}-g.y+.035*(texture2D(uNoise,vW.xz*.03).r-.5)+.02*(texture2D(uNoise,vW.xz*.21).r-.5);
        float a=smoothstep(.0,.045,deep); if(a<.01) discard; vec3 V=cameraPosition-vW; float dist=length(V); V/=dist;
        float e=.12, amp=.030*smoothstep(0.,.12,deep)/(1.+dist*.012), h=rip(vW.xz); vec3 n=normalize(vec3((h-rip(vW.xz+vec2(e,0.)))*amp/e*4.,1.,(h-rip(vW.xz+vec2(0.,e)))*amp/e*4.));
        vec2 r=vR.xy/vR.w+n.xz*.16; vec3 mir=texture2D(tDiffuse,r).rgb; float f=.03+.97*pow(1.-max(dot(n,V),0.),4.2);
        float lit=smoothstep(g.x-1.,g.x+1.,vW.y+.5); vec3 mud=mix(vec3(.30,.155,.085),vec3(.10,.065,.045),smoothstep(0.,.2,deep))*(uHor*.55+uSunCol*lit*.8*max(uSun.y,.1));
        vec3 H=normalize(V+uSun); float sp=pow(max(dot(n,H),0.),900.)*14.*lit*smoothstep(-.02,.1,uSun.y);
        gl_FragColor=vec4(mix(mud,mir,clamp(f+.06,0.,.96))+uSunCol*sp,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` };
  const size = lite ? 512 : 1024, m = new Reflector(new THREE.CircleGeometry(POOL.R * 1.5, 72), { shader, textureWidth: size, textureHeight: size, clipBias: .002, multisample: lite ? 0 : 4 });
  Object.assign(m.material.uniforms, { uNoise: U.uNoise, uShade: U.uShade, uTime: U.uTime, uSun: U.uSun, uSunCol: U.uSunCol, uHor: U.uHor, uCar: U.uCar, uWake: { value: new THREE.Vector3() } });
  m.material.transparent = true; m.material.depthWrite = true; m.renderOrder = 1; m.rotation.x = -Math.PI / 2; m.position.set(POOL.x, POOL.y, POOL.z); m.updateMatrixWorld();
  // mirror only what reads in a reflection: sky, mountains, cars and buildings
  const draw = m.onBeforeRender; m.onBeforeRender = (r, s, c) => { if (c.position.distanceTo(m.position) > 620 || c.position.y < POOL.y + .03) return; const was = hidden().map(o => [o, o.visible]); for (const [o] of was) o.visible = false; const au = r.shadowMap.autoUpdate; draw.call(m, r, s, c); r.shadowMap.autoUpdate = au; for (const [o, v] of was) o.visible = v; };
  m.wake = m.material.uniforms.uWake.value; return m;
}
