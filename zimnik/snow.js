// Falling snow: flakes live in a box that wraps round the camera, so a few thousand fill the whole forest.
import * as THREE from 'three';
import { U, patch } from './world.js';
export function makeSnowfall(count) {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const s = new Float32Array(count * 4); for (let i = 0; i < s.length; i++) s[i] = Math.random(); g.setAttribute('aS', new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = count;
  const u = { ...U, uAmt: { value: .5 }, uVel: { value: new THREE.Vector3() }, uLight: { value: new THREE.Color() } };
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, vertexShader: /* glsl */`
    attribute vec4 aS; uniform float uTime,uAmt; uniform vec2 uWind; uniform vec3 uVel,uDrift; varying vec2 vU; varying float vA; varying vec3 vP;
    void main(){ vU=position.xy; vec3 B=vec3(44.,22.,44.); float fall=1.1+aS.w*1.1; vec3 p=aS.xyz*B+vec3(uDrift.x*.9+sin(uTime*.9+aS.x*40.)*.35,-uTime*fall,uDrift.z*.9+cos(uTime*.7+aS.z*50.)*.35);
      p=mod(p-cameraPosition+B*.5,B)-B*.5; float d=length(p); vP=normalize(p); vec4 m=viewMatrix*vec4(p+cameraPosition,1.);
      vec3 v=mat3(viewMatrix)*(vec3(uWind.x,-fall,uWind.y)*.9-uVel); vec2 dir=v.xy, sd; float L=length(dir); dir/=max(L,.01); sd=vec2(-dir.y,dir.x); float w=(.009+.014*aS.w)*(1.+.7*smoothstep(.55,1.,uAmt))*smoothstep(.5,2.,d); w=max(w,d*.0008);
      m.xy+=dir*position.x*(w+min(L*.0052,.42))+sd*position.y*w; vA=smoothstep(22.,10.,d)*step(aS.y*.999,uAmt)*min(1.,w/(w+L*.0016)+.25); gl_Position=projectionMatrix*m; }`,
    fragmentShader: /* glsl */`uniform vec3 uLight,uSun,uSunCol; uniform float uSunI; varying vec2 vU; varying float vA; varying vec3 vP; void main(){ float a=(1.-smoothstep(.2,1.,length(vU)))*vA*.85; if(a<.01) discard; gl_FragColor=vec4(uLight*.8+uSunCol*uSunI*.2*(.35+1.2*pow(max(dot(vP,uSun),0.),6.)),a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` })); m.frustumCulled = false; m.renderOrder = 4; m.u = u; return m;
}

// Rain: thin streaks stretched along their path as the eye sees it, in the same wrapping box
export function makeRain(count) {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const s = new Float32Array(count * 4); for (let i = 0; i < s.length; i++) s[i] = Math.random(); g.setAttribute('aS', new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = count;
  const u = { ...U, uVel: { value: new THREE.Vector3() }, uLight: { value: new THREE.Color() } };
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: `attribute vec4 aS; uniform float uTime,uRain; uniform vec2 uWind; uniform vec3 uVel,uDrift; varying vec2 vU; varying float vA; varying vec3 vP;
    void main(){ vU=position.xy; vec3 B=vec3(30.,16.,30.); float f=8.5; vec3 p=aS.xyz*B+vec3(uDrift.x*.7,-uTime*f,uDrift.z*.7); p=mod(p-cameraPosition+B*.5,B)-B*.5; float d=length(p); vP=p/d; vec3 v=vec3(uWind.x*.7,-f,uWind.y*.7)-uVel; vec3 q=p+v*position.y*.028; vec3 side=normalize(cross(v,p)); q+=side*position.x*max(.0011,d*.00045); vA=step(aS.w,uRain)*smoothstep(15.,7.,d)*smoothstep(.4,1.4,d); gl_Position=projectionMatrix*viewMatrix*vec4(q+cameraPosition,1.); }`,
    fragmentShader: `uniform vec3 uLight,uSun,uSunCol; uniform float uSunI; varying vec2 vU; varying float vA; varying vec3 vP; void main(){ float a=vA*.34*(1.-vU.x*vU.x)*smoothstep(0.,.3,vU.y)*smoothstep(1.,.6,vU.y); if(a<.004) discard; gl_FragColor=vec4(uLight*1.25+uSunCol*uSunI*pow(max(dot(vP,uSun),0.),8.),a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` })); m.frustumCulled = false; m.renderOrder = 4; m.u = u; return m;
}
