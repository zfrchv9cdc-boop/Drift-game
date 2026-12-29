// Picture pipeline: volumetric light and shadow in dusty air, and true motion blur.
//  1. the scene is drawn once, with its depth
//  2. rays march through the air at reduced size, asking at each step "does the sun reach here?"
//  3. everything brighter than white bleeds light through a chain of shrinking copies (bloom)
//  4. rays are traced from every wet or icy pixel through the picture itself, and light bouncing off snow is gathered nearby
//  On tablets steps 1 to 5 run at reduced size with half the samples, moved a fraction of a pixel and re-drawn every frame.
//  Step 6 follows every point back to where it was and adds the new samples to all earlier ones, so the result has full sharpness.
//  5. one full-size step blurs each pixel along its real movement and lays the lit air over it,
//     then develops the picture: tone curve and a colour grade for each time of day
import * as THREE from 'three';
import { U, FAST, N, CELL } from './world.js';

const QUAD = 'varying vec2 u; void main(){ u=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }';
const NOISE = 'uniform float uFrame; float ign(vec2 p){ p+=5.588238*uFrame; return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }';

export class Cine {
  constructor(renderer, scene, camera, light, head, lite) {
    Object.assign(this, { r: renderer, scene, camera, light, head, lite }); this.ok = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.main = new THREE.WebGLRenderTarget(4, 4, { ...o, samples: FAST ? 0 : 4 }); this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.air = new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false });
    const M = () => new THREE.Matrix4(), V4 = () => new THREE.Vector4();
    this.occ = new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }); this.ray = new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false });
    this.vp = M(); this.path = M(); this.gone = M(); this.prev = M(); this.inv = M(); this.eye = new THREE.Vector3(1e9, 0, 0); this.carNow = [M(), M(), M()]; this.puff = V4(); this.fresh = true;
    const same = { tD: { value: this.main.depthTexture }, uInv: { value: this.inv } };
    this.vol = this.pass({ ...U, ...same, uEye: { value: new THREE.Vector3() }, tS: { value: null }, uSM: { value: M() }, uPow: { value: new THREE.Color() }, uAmt: { value: 1 }, uMist: { value: 1 }, uPuff: { value: this.puff }, uHead: { value: V4() }, uHeadD: { value: new THREE.Vector3() }, uGl: { value: [0, 1, 2, 3, 4, 5].map(V4) }, uGc: { value: [0, 1, 2, 3, 4, 5].map(() => new THREE.Color()) } }, /* glsl */`
      #include <packing>
      varying vec2 u; uniform highp sampler2D tD,uShade; uniform sampler2D tS,uNoise; uniform mat4 uInv,uSM; uniform vec3 uEye,uSun,uPow,uHor,uZen,uHeadD; uniform vec4 uPuff,uHead; uniform float uAmt,uTime,uMist; uniform vec4 uGl[6]; uniform vec3 uGc[6]; ${NOISE}
      vec2 shade(vec2 w){ return textureLod(uShade,(w/${CELL}.+.5)/${N}.,0.).rg; }
      // procedural noise: banks of dust that drift with the wind and churn with height
      float dust(vec3 p,float ground){ float h=max(p.y-ground,0.); vec2 w=p.xz+vec2(-uTime*3.2,0.)+h*vec2(.9,.35);
        float n=textureLod(uNoise,w*.0045,0.).r*.62+textureLod(uNoise,w*.021+vec2(h*.012,-h*.02),0.).b*.38;
        float bank=smoothstep(.36,.74,n); return uMist*(.0004+.0050*bank*exp(-h*.16)+.0014*exp(-h*.035)); }
      void main(){
        float d=texture2D(tD,u).r; vec4 q=uInv*vec4(vec3(u,d)*2.-1.,1.); vec3 ray=q.xyz/q.w-uEye; float far=length(ray); vec3 dir=ray/far; if(d>=1.) far=1e5;
        float j=ign(gl_FragCoord.xy), T=1., cs=dot(dir,uSun), ph=.20+.70*pow(max(cs,0.),6.)*1.6+.9*pow(max(cs,0.),40.); vec3 L=vec3(0.), sun=uPow*ph, amb=(uHor*.6+uZen*.4)*.26, warm=vec3(1.,.985,.96);
        // close range: the car's own shadow cuts through its dust, and headlights draw cones
        float e1=min(far,28.), ds=e1/float(NEAR);
        for(int i=0;i<NEAR;i++){ vec3 p=uEye+dir*ds*(float(i)+j); vec2 s=shade(p.xz); float lit=smoothstep(s.x-1.2,s.x+1.2,p.y);
          vec3 c=(uSM*vec4(p,1.)).xyz; if(all(greaterThan(c,vec3(0.)))&&all(lessThan(c,vec3(1.)))) lit*=step(c.z-.002,unpackRGBAToDepth(textureLod(tS,c.xy,0.)));
          vec3 a=p-uPuff.xyz; float n=textureLod(uNoise,p.xz*.09+p.y*.05-uTime*.05,0.).r, k=dust(p,s.y)+uPuff.w*.024*exp(-dot(a*vec3(1.,1.9,1.),a)*.045)*smoothstep(.3,.7,n);
          vec3 hd=p-uHead.xyz; float hl=length(hd), cone=smoothstep(.86,.97,dot(hd/hl,uHeadD))*uHead.w/(1.+hl*hl*.03);
          float at=exp(-k*ds); L+=T*(1.-at)*warm*(sun*lit+amb+vec3(1.,.86,.62)*cone); T*=at; }
        // long range: shadows of whole mountains and dunes hang in the haze
        float e2=min(far,620.); if(e2>28.) for(int i=0;i<FAR;i++){ float a=(float(i)+j)/float(FAR), b=a*a, t=28.+(e2-28.)*b, w=(e2-28.)*2.*a/float(FAR); vec3 p=uEye+dir*t; vec2 s=shade(p.xz); float soft=2.+t*.012, lit=smoothstep(s.x-soft,s.x+soft,p.y), k=dust(p,s.y), at=exp(-k*w); L+=T*(1.-at)*warm*(sun*lit+amb); T*=at; }
        // light hanging in the air round each lamp and fire, solved exactly along the ray
        for(int i=0;i<6;i++) if(uGl[i].w>0.){ vec3 o=uEye-uGl[i].xyz; float b=dot(dir,o), h=sqrt(max(dot(o,o)-b*b,.02)); L+=uGc[i]*uGl[i].w*.05*(atan((min(far,900.)+b)/h)-atan(b/h))/h; }
        gl_FragColor=vec4(L*uAmt,mix(1.,T,uAmt)); }`, { NEAR: FAST ? 7 : lite ? 8 : 14, FAR: FAST ? 8 : lite ? 9 : 18 });
    // Ambient occlusion from depth: how much of the open air above each point is blocked by what is next to it
    this.ao = this.pass({ ...same, uZ: { value: new THREE.Vector2() }, uPx: { value: new THREE.Vector2() }, uK: { value: 1 }, tC: { value: this.main.texture } }, /* glsl */`
      varying vec2 u; uniform sampler2D tC; uniform highp sampler2D tD; uniform mat4 uInv; uniform vec2 uZ,uPx; uniform float uK; ${NOISE}
      float lin(float d){ return uZ.x*uZ.y/(uZ.y-d*(uZ.y-uZ.x)); }
      vec3 at(vec2 s){ s=(floor(s/uPx)+.5)*uPx; vec4 q=uInv*vec4(vec3(s,texture2D(tD,s).r)*2.-1.,1.); return q.xyz/q.w; }
      void main(){ float d=texture2D(tD,u).r, z=lin(d); if(d>=1.||z>140.){ gl_FragColor=vec4(0.,0.,0.,1.); return; }
        vec2 e=uPx*2.; vec2 c0=(floor(clamp(u,e,1.-e)/uPx+.25)+.5)*uPx; vec3 P=at(c0), r1=at(c0+vec2(uPx.x,0.))-P, r2=P-at(c0-vec2(uPx.x,0.)), u1=at(c0+vec2(0.,uPx.y))-P, u2=P-at(c0-vec2(0.,uPx.y));
        vec3 n=normalize(cross(dot(r1,r1)<dot(r2,r2)?r1:r2,dot(u1,u1)<dot(u2,u2)?u1:u2)); float R=clamp(z*.07,.32,3.2), rs=min(uK*R/z,.22), a=ign(gl_FragCoord.xy)*6.2832, o=0.; vec3 gi=vec3(0.);
        for(int i=0;i<AOT;i++){ float t=(float(i)+.6)/float(AOT), g=a+float(i)*2.39996; vec2 q=u+rs*t*vec2(cos(g)*uPx.x/uPx.y,sin(g)); if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) continue; vec3 v=at(q)-P; float l=dot(v,v); float k=max(0.,dot(v,n)-.012*z*.12-.012)/(l+.02*R)*smoothstep(R*R*2.2,R*R*.2,l); o+=k; gi+=min(k*R,1.)*min(texture2D(tC,q).rgb,vec3(4.)); }
        gl_FragColor=vec4(gi/float(AOT)*(1.-smoothstep(60.,120.,z)),mix(clamp(1.-o*R*1.9/float(AOT),0.,1.),1.,max(smoothstep(80.,140.,z),1.-smoothstep(.01,.075,min(u.y,1.-u.y))))); }`, { AOT: FAST ? 8 : lite ? 9 : 16 });
    // Traced reflections. The ground writes how mirror-like it is into alpha; from each such pixel a ray walks the depth picture.
    this.ssr = this.pass({ ...same, tC: { value: this.main.texture }, uVP: { value: this.vp }, uZ: { value: new THREE.Vector2() }, uPx: { value: new THREE.Vector2() }, uEye: { value: new THREE.Vector3() }, uNoise: U.uNoise }, /* glsl */`
      varying vec2 u; uniform sampler2D tC,uNoise; uniform highp sampler2D tD; uniform mat4 uInv,uVP; uniform vec2 uZ,uPx; uniform vec3 uEye; ${NOISE}
      float lin(float d){ return uZ.x*uZ.y/(uZ.y-d*(uZ.y-uZ.x)); }
      vec3 at(vec2 s){ s=(floor(s/uPx)+.5)*uPx; vec4 q=uInv*vec4(vec3(s,texture2D(tD,s).r)*2.-1.,1.); return q.xyz/q.w; }
      void main(){ float m=1.-texture2D(tC,u).a, d=texture2D(tD,u).r; if(m<.04||d>=1.){ gl_FragColor=vec4(0.); return; }
        vec2 c0=(floor(u/uPx+.25)+.5)*uPx; vec3 P=at(c0), dx=at(c0+vec2(uPx.x*2.,0.))-P, ex=P-at(c0-vec2(uPx.x*2.,0.)), dy=at(c0+vec2(0.,uPx.y*2.))-P, ey=P-at(c0-vec2(0.,uPx.y*2.)); vec3 N=normalize(cross(dot(dx,dx)<dot(ex,ex)?dx:ex,dot(dy,dy)<dot(ey,ey)?dy:ey)); if(N.y<0.) N=-N; N=normalize(mix(N,vec3(0.,1.,0.),.75)+.05*(texture2D(uNoise,P.xz*.6).rgb-.5));
        vec3 V=normalize(P-uEye), R=reflect(V,N); float j=ign(gl_FragCoord.xy), F=.04+.96*pow(1.-max(dot(-V,N),0.),4.), t0=.06; vec3 col=vec3(0.); float hit=0.;
        for(int i=0;i<RAY;i++){ float t=.08+pow((float(i)+j)/float(RAY),2.2)*70.; vec4 c=uVP*vec4(P+R*t,1.); if(c.w<=0.) break; vec2 s=c.xy/c.w*.5+.5; if(s.x<0.||s.x>1.||s.y<0.||s.y>1.) break; float zs=lin(texture2D(tD,s).r), gap=c.w-zs;
          if(gap>0.&&gap<.35+(t-t0)*1.6){ float a=t0, b=t; for(int k=0;k<5;k++){ float h=(a+b)*.5; vec4 q=uVP*vec4(P+R*h,1.); vec2 e=q.xy/q.w*.5+.5; if(q.w>lin(texture2D(tD,e).r)) b=h; else a=h; } c=uVP*vec4(P+R*b,1.); s=c.xy/c.w*.5+.5; vec2 e=smoothstep(vec2(0.),vec2(.09),s)*smoothstep(vec2(0.),vec2(.09),1.-s); hit=e.x*e.y; col=min(texture2D(tC,s).rgb,vec3(8.)); break; } t0=t; }
        float A=hit*m*clamp(F*1.5,0.,1.); gl_FragColor=vec4(col*A,A); }`, { RAY: FAST ? 16 : lite ? 14 : 34 });
    this.fin = this.pass({ ...same, tC: { value: this.main.texture }, tA: { value: this.air.texture }, tO: { value: this.occ.texture }, tB: { value: null }, tR: { value: this.ray.texture }, uBloom: { value: .3 }, uAoK: { value: 1 }, uTime: { value: 0 }, uHeat: { value: 0 }, uHit: { value: 0 }, uHorizon: { value: .5 }, gLow: { value: new THREE.Vector3() }, gHigh: { value: new THREE.Vector3(1, 1, 1) }, gMix: { value: new THREE.Vector3(1, 1, 0) }, uPath: { value: this.path }, uNow: { value: this.vp }, uA: { value: new THREE.Vector2() }, uZ: { value: new THREE.Vector2() }, uShut: { value: .5 }, uCarI: { value: [M(), M(), M()] }, uCarP: { value: [M(), M(), M()] }, uBox: { value: [V4(), V4(), V4()] }, uWh: { value: [V4(), V4(), V4(), V4()] }, uWr: { value: new THREE.Vector2() } }, /* glsl */`
      varying vec2 u; uniform sampler2D tC,tA,tO,tB,tR; uniform float uAoK,uBloom,uTime,uHeat,uHit,uHorizon; uniform vec3 gLow,gHigh,gMix; uniform highp sampler2D tD; uniform mat4 uInv,uPath,uNow,uCarI[3],uCarP[3]; uniform vec4 uBox[3],uWh[4]; uniform vec2 uA,uZ,uWr; uniform float uShut; ${NOISE}
      float lin(float d){ return uZ.x*uZ.y/(uZ.y-d*(uZ.y-uZ.x)); }
      void main(){
        float d=texture2D(tD,u).r, z=lin(d); vec4 q=uInv*vec4(vec3(u,d)*2.-1.,1.); vec3 w=q.xyz/q.w, was=w;
        // cars move as solid bodies and wheels also turn, so each blurs by its own motion, not the ground's
        for(int i=0;i<3;i++){ vec3 l=(uCarI[i]*vec4(w,1.)).xyz; if(abs(l.x)<uBox[i].x&&l.y>uBox[i].w&&l.y<uBox[i].y&&abs(l.z)<uBox[i].z){
          if(i==0) for(int k=0;k<4;k++){ vec3 r=l-uWh[k].xyz; if(abs(r.x)<uWr.y&&length(r.yz)<uWr.x){ float c=cos(uWh[k].w), s=sin(uWh[k].w); l=uWh[k].xyz+vec3(r.x,c*r.y+s*r.z,c*r.z-s*r.y); break; } }
          was=(uCarP[i]*vec4(l,1.)).xyz; } }
        vec4 p=uPath*vec4(was,1.), p1=uNow*vec4(w,1.); vec2 v=p.w>.05?(p1.xy/p1.w-p.xy/p.w)*.5*uShut:vec2(0.); float len=length(v); v*=min(1.,.030/max(len,1e-5));
        v+=(u-.5)*uHit*.035*smoothstep(.05,.4,dot(u-.5,u-.5)); len=length(v); float hb=exp(-pow((u.y-uHorizon)*16.,2.))*uHeat*smoothstep(40.,160.,z); vec2 o=hb*vec2(.0011*sin(u.y*420.+uTime*7.)*sin(u.x*36.+uTime*2.3),.0009*sin(u.x*170.+uTime*5.));
        float j=ign(gl_FragCoord.xy)-.5, sum=1.; vec3 c=min(texture2D(tC,u+o).rgb,vec3(24.));
        if(len>.0007) for(int i=0;i<TAPS;i++){ vec2 s=u+o+v*((float(i)+.5+j*${FAST ? '.55' : '1.'})/float(TAPS)-.5); float zs=lin(texture2D(tD,s).r), k=zs<z*.8?0.:1.; c+=k*min(texture2D(tC,s).rgb,vec3(24.)); sum+=k; }
        c/=sum;
        vec4 a=vec4(0.); float n=0., oc=0.; vec3 gi=vec3(0.); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ if(LIGHT==1&&x*y!=0) continue; vec2 s=u+vec2(x,y)*uA; float k=(x==0&&y==0?2.:1.)/(.04+abs(lin(texture2D(tD,s).r)-z)/z); a+=k*texture2D(tA,s); vec4 oo=texture2D(tO,s); oc+=k*oo.a; gi+=k*oo.rgb; n+=k; } a/=n; oc=mix(1.,oc/n,uAoK); gi/=n; float hi=dot(c,vec3(.3,.6,.1)); c+=gi*(c/(hi+.35))*.55*uAoK; c*=mix(vec3(oc),vec3(1.),.12+.38*smoothstep(.25,1.6,hi))*mix(vec3(1.),vec3(1.05,1.,.96),1.-oc);   // bright sunlit spots keep more light than shaded ones
        vec4 rr=texture2D(tR,u); c=c*(1.-rr.a)+rr.rgb; gl_FragColor=vec4(c*a.a+a.rgb+texture2D(tB,u).rgb*uBloom,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // colour grade: contrast round mid-grey, tinted shadows and highlights, saturation, vignette, a breath of film grain
        vec3 g=gl_FragColor.rgb; float l=dot(g,vec3(.2126,.7152,.0722)); g=mix(vec3(l),g,gMix.x*(1.+.25*(1.-smoothstep(0.,.6,abs(l-.45))))-.0); g=(g-.42)*gMix.y+.42; g=max(g,0.);
        g+=gLow*(1.-smoothstep(0.,.55,l)); g*=mix(vec3(1.),gHigh,smoothstep(.35,1.,l)); vec2 q2=u-vec2(.5,.52); g*=1.-gMix.z*smoothstep(.14,.62,dot(q2,q2));
        gl_FragColor.rgb=g+(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.,vec2(12.9898,78.233)))*43758.5453)-.5)*${FAST ? '0.' : '.014'};
      }`, { TAPS: FAST ? 7 : lite ? 6 : 13, LIGHT: lite || FAST ? 1 : 0 });
    if (FAST) this.gather(same);
    this.mips = [0, 1, 2, 3, 4].map(() => new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false })); this.fin.uniforms.tB.value = this.mips[0].texture;
    this.down = this.pass({ t: { value: null }, px: { value: new THREE.Vector2() }, uCut: { value: 0 } }, `varying vec2 u; uniform sampler2D t; uniform vec2 px; uniform float uCut;
      vec3 g(vec2 o){ vec3 c=min(texture2D(t,u+o*px).rgb,vec3(30.)); if(uCut>0.){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(uCut,uCut*2.2,l)/(1.+l*.06); } return c; }
      void main(){ gl_FragColor=vec4((g(vec2(-1.,-1.))+g(vec2(1.,-1.))+g(vec2(-1.,1.))+g(vec2(1.,1.)))*.2+g(vec2(0.))*.2,1.); }`);
    this.up = this.pass({ t: { value: null }, px: { value: new THREE.Vector2() }, uW: { value: 1 } }, `varying vec2 u; uniform sampler2D t; uniform vec2 px; uniform float uW; void main(){ vec3 c=vec3(0.); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) c+=texture2D(t,u+vec2(x,y)*px).rgb*(x==0?2.:1.)*(y==0?2.:1.); gl_FragColor=vec4(c/16.*uW,1.); }`);
    Object.assign(this.up, { transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.cam2 = new THREE.Camera(); this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.vol); this.quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.quad);
  }
  pass(uniforms, fragmentShader, defines = {}) { return new THREE.ShaderMaterial({ uniforms: { ...uniforms, uFrame: U.uFrame }, vertexShader: QUAD, fragmentShader, defines, depthTest: false, depthWrite: false }); }
  // Temporal reconstruction. Cars and turning wheels are followed by their own movement, everything else by the camera's.
  gather(same) {
    const f = this.fin.uniforms, V2 = () => ({ value: new THREE.Vector2() }), rt = type => new THREE.WebGLRenderTarget(4, 4, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.comp = rt(THREE.UnsignedByteType); this.comp.isXRRenderTarget = true; this.comp.texture.colorSpace = THREE.SRGBColorSpace;      // makes three.js develop the picture here (tone curve, sRGB) exactly as it would for the screen
    this.hist = [rt(THREE.HalfFloatType), rt(THREE.HalfFloatType)]; this.jit = new THREE.Vector2(); this.frame = 0; this.scale = .68;
    this.taa = this.pass({ ...same, tC: { value: this.comp.texture }, tH: { value: null }, uPrev: { value: this.prev }, uJ: { value: this.jit }, uIn: V2(), uOut: V2(), uNew: { value: 1 }, uCarI: f.uCarI, uCarP: f.uCarP, uBox: f.uBox, uWh: f.uWh, uWr: f.uWr }, /* glsl */`
      varying vec2 u; uniform sampler2D tC,tH; uniform highp sampler2D tD; uniform mat4 uInv,uPrev,uCarI[3],uCarP[3]; uniform vec4 uBox[3],uWh[4]; uniform vec2 uWr,uJ,uIn,uOut; uniform float uNew;
      vec3 yc(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),.5*(c.r-c.b),dot(c,vec3(-.25,.5,-.25))); }
      vec3 rgb(vec3 c){ return vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z); }
      vec3 old(vec2 q){ vec2 p=q*uOut, c=floor(p-.5)+.5, f=p-c, w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w12=w1+w2, a=(c-1.)/uOut, b=(c+w2/w12)/uOut, d=(c+2.)/uOut;
        vec4 s=vec4(texture2D(tH,vec2(b.x,a.y)).rgb,1.)*w12.x*w0.y+vec4(texture2D(tH,vec2(a.x,b.y)).rgb,1.)*w0.x*w12.y+vec4(texture2D(tH,b).rgb,1.)*w12.x*w12.y+vec4(texture2D(tH,vec2(d.x,b.y)).rgb,1.)*w3.x*w12.y+vec4(texture2D(tH,vec2(b.x,d.y)).rgb,1.)*w12.x*w3.y; return max(s.rgb/s.a,0.); }
      void main(){ vec2 px=1./uIn, s=u+uJ, at=s; float d=texture2D(tD,s).r;
        for(int i=0;i<4;i++){ vec2 q=s+px*vec2(i<2?-1.:1.,(i==0||i==2)?-1.:1.); float e=texture2D(tD,q).r; if(e<d){ d=e; at=q; } }
        vec4 q=uInv*vec4(vec3(at,d)*2.-1.,1.); vec3 w=q.xyz/q.w, was=w;
        for(int i=0;i<3;i++){ vec3 l=(uCarI[i]*vec4(w,1.)).xyz; if(abs(l.x)<uBox[i].x&&l.y>uBox[i].w&&l.y<uBox[i].y&&abs(l.z)<uBox[i].z){
          if(i==0) for(int k=0;k<4;k++){ vec3 r=l-uWh[k].xyz; if(abs(r.x)<uWr.y&&length(r.yz)<uWr.x){ float c=cos(uWh[k].w), n=sin(uWh[k].w); l=uWh[k].xyz+vec3(r.x,c*r.y+n*r.z,c*r.z-n*r.y); break; } }
          was=(uCarP[i]*vec4(l,1.)).xyz; } }
        vec4 p=uPrev*vec4(was,1.); vec2 mv=p.w>0.?at-uJ-(p.xy/p.w*.5+.5):vec2(0.), h=u-mv;
        vec2 c0=floor(s*uIn)+.5; vec3 sum=vec3(0.), m1=vec3(0.), m2=vec3(0.), lo=vec3(9.), hi=vec3(-9.); float kn=mix(4.6,1.7,smoothstep(.7,6.,length(mv*uOut))), ws=0., best=0., b1=0., b2=0., bc=0.;
        for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=c0+vec2(x,y); vec3 c=yc(texture2D(tC,g*px).rgb); vec2 o=g-s*uIn; float o2=dot(o,o), k=exp(-kn*o2); sum+=c*k; ws+=k; best=max(best,exp(-1.9*o2*uOut.x*uOut.x/(uIn.x*uIn.x))); m1+=c; m2+=c*c; lo=min(lo,c); hi=max(hi,c); if(c.x>b1){ b2=b1; b1=c.x; } else b2=max(b2,c.x); if(x==0&&y==0) bc=c.x; }
        vec3 cur=sum/ws; if(uNew>.5||h.x<0.||h.y<0.||h.x>1.||h.y>1.){ gl_FragColor=vec4(rgb(cur),1.); return; }
        float spark=step(b1,bc)*smoothstep(.10,.28,b1-b2);      // a lone glint of snow: show it at once instead of averaging it away
        m1/=9.; vec3 sd=sqrt(max(m2/9.-m1*m1,0.)); float mo=length(mv*uOut); vec3 e=sd*mix(2.6,1.25,smoothstep(.3,6.,mo))+.004; vec3 H=yc(old(h)); H=clamp(H,max(lo-.03,m1-e),min(hi+.03,m1+e));
        gl_FragColor=vec4(max(rgb(mix(H,cur,max(mix(.012,.15,mix(best,.55,smoothstep(1.,8.,mo)))*mix(1.,1.9,smoothstep(2.,20.,mo)),spark*.8))),0.),1.); }`);
    this.show = this.pass({ t: { value: null }, uOut: this.taa.uniforms.uOut, uTime: f.uTime, uK: { value: 1. } }, /* glsl */`varying vec2 u; uniform sampler2D t; uniform vec2 uOut; uniform float uTime,uK;
      void main(){ vec2 p=1./uOut; vec3 c=texture2D(t,u).rgb, a=texture2D(t,u+vec2(p.x,0.)).rgb, b=texture2D(t,u-vec2(p.x,0.)).rgb, d=texture2D(t,u+vec2(0.,p.y)).rgb, e=texture2D(t,u-vec2(0.,p.y)).rgb, lo=min(c,min(min(a,b),min(d,e))), hi=max(c,max(max(a,b),max(d,e)));
        vec3 k=sqrt(clamp(min(lo,1.-hi)/max(hi,vec3(.02)),0.,1.))*-.2*uK; c=clamp((c+(a+b+d+e)*k)/(1.+4.*k),lo-.02,hi+.02);      // contrast-adaptive sharpening, never beyond the neighbours
        gl_FragColor=vec4(c+(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.,vec2(12.9898,78.233)))*43758.5453)-.5)*.014,1.); }`);
  }
  setSize(w, h) { const W = Math.max(4, Math.round(w)), H = Math.max(4, Math.round(h)); const kept = FAST && this.hist[0].width === W && this.hist[0].height === H && !this.fresh; if (FAST) { w = W * this.scale; h = H * this.scale; U.uMip.value = this.scale * .8; U.uMipB.value = Math.log2(this.scale) - .4;      // textures one step crisper than one frame could show; the frames together can
    } w = Math.max(4, Math.round(w)); h = Math.max(4, Math.round(h));
    if (FAST) { this.comp.setSize(w, h); for (const t of this.hist) if (t.width !== W || t.height !== H) t.setSize(W, H); this.taa.uniforms.uIn.value.set(w, h); this.taa.uniforms.uOut.value.set(W, H); } this.main.setSize(w, h); const k = this.lite ? 3 : 2; this.air.setSize(Math.ceil(w / k), Math.ceil(h / k)); this.occ.setSize(Math.ceil(w / k), Math.ceil(h / k)); this.ray.setSize(Math.ceil(w / (this.lite ? 2.5 : 1.6)), Math.ceil(h / (this.lite ? 2.5 : 1.6))); this.ssr.uniforms.uPx.value.set(1 / w, 1 / h); this.mips.forEach((m, i) => m.setSize(Math.max(4, (FAST ? W : w) >> (i + (this.lite ? 2 : 1))), Math.max(4, (FAST ? H : h) >> (i + (this.lite ? 2 : 1))))); this.ao.uniforms.uPx.value.set(1 / w, 1 / h); this.fin.uniforms.uA.value.set(k / w, k / h).multiplyScalar(.9); this.fresh = !kept; }
  draw(mat, out) { this.quad.material = mat; this.r.setRenderTarget(out); this.r.render(this.qs, this.cam2); }
  // cars: [{matrix, hx, y0, y1, hz}], wheels: [{x, y, z, turn}] of the player's car
  update(dt, cars, wheels, R, tw, dusty, night) {
    const f = this.fin.uniforms; for (let i = 0; i < 3; i++) { const c = cars[i], b = f.uBox.value[i]; if (!c) { b.set(-1, 0, 0, 0); continue; } b.set(c.hx, c.y1, c.hz, c.y0); f.uCarI.value[i].copy(c.matrix).invert(); if (this.fresh || !c.known) f.uCarP.value[i].copy(c.matrix); this.carNow[i].copy(c.matrix); }      // uCarP holds where the car was in the last picture, however many updates came between
    wheels.forEach((w, i) => f.uWh.value[i].set(w.x, w.y, w.z, Math.max(-.55, Math.min(.55, w.turn + f.uWh.value[i].w)))); f.uWr.value.set(R * 1.02, tw * .62);
    this.puff.w += (dusty - this.puff.w) * Math.min(1, dt * (dusty > this.puff.w ? 3 : .7)); this.night = night;
  }
  // one look per time of day: [shadow tint, highlight tint, [saturation, contrast, vignette], bloom, heat shimmer]
  grade(n) { const f = this.fin.uniforms; f.gLow.value.set(...n.lo); f.gHigh.value.set(...n.hi); { const dull = U.uCloud.value * (1 - .75 * U.uSnowing.value); f.gMix.value.set(n.sat + .06 + .20 * dull, n.con + .03 + .08 * dull, n.vig); } f.uBloom.value = n.bloom; this.vol.uniforms.uMist.value = n.mist * (1 - .5 * U.uCloud.value); this.heat = 0; }
  // nearest lamps and fires, only lit at night
  glow(list, eye, on, time) { const v = this.vol.uniforms, near = on ? list.map(g => [(g.x - eye.x) ** 2 + (g.y - eye.y) ** 2 + (g.z - eye.z) ** 2, g]).sort((a, b) => a[0] - b[0]).slice(0, 6) : []; for (let i = 0; i < 6; i++) { const g = near[i]?.[1]; if (!g) { v.uGl.value[i].w = 0; continue; } const fl = g.power > 2 ? .82 + .18 * Math.sin(time * 11 + i) * Math.sin(time * 7.3) : 1; v.uGl.value[i].set(g.x, g.y, g.z, g.power * fl); v.uGc.value[i].set(g.color ?? '#ffb060'); } }
  render(out) {
    const { r, camera: c, light, head } = this; const still = this.fresh || this.eye.distanceTo(c.position) > 6; let real = null;
    if (FAST) { const n = this.frame = (this.frame + 1) % 32, ha = (i, b) => { let f = 1, v = 0; while (i > 0) { f /= b; v += f * (i % b); i = Math.floor(i / b); } return v; }, e = c.projectionMatrix.elements, w = this.main.width, h = this.main.height; real = [e[8], e[9]]; this.jit.set((ha(n + 1, 2) - .5) / w, (ha(n + 1, 3) - .5) / h); e[8] -= 2 * this.jit.x; e[9] -= 2 * this.jit.y; c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); U.uFrame.value = n; }
    r.setRenderTarget(this.main); r.render(this.scene, c);
    this.vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); this.inv.copy(this.vp).invert();
    if (this.fresh || this.eye.distanceTo(c.position) > 6) this.prev.copy(this.vp); this.fresh = false; { const e = this.eye, d = this.gone.makeTranslation(c.position.x - e.x, 0, c.position.z - e.z); this.path.multiplyMatrices(this.vp, d); if (still) this.path.copy(this.vp); } this.eye.copy(c.position);      // camera cuts must not smear
    const v = this.vol.uniforms, f = this.fin.uniforms; v.uEye.value.copy(c.position); v.tS.value = light.shadow.map?.texture ?? null; v.uSM.value.copy(light.shadow.matrix); v.uPow.value.copy(light.color).multiplyScalar(light.intensity * (this.night ? .55 : .30));
    v.uHead.value.set(head.position.x, head.position.y, head.position.z, head.intensity / 420); v.uHeadD.value.copy(head.target.position).sub(head.position).normalize(); f.uZ.value.set(c.near, c.far);
    const au = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; this.ao.uniforms.uZ.value.set(c.near, c.far); this.ao.uniforms.uK.value = .5 / Math.tan(c.fov * Math.PI / 360); const odd = this.half && (this.n = (this.n || 0) + 1) & 1; if (!odd) this.draw(this.vol, this.air); if (odd || !this.half) this.draw(this.ao, this.occ); this.ssr.uniforms.uZ.value.set(c.near, c.far); this.ssr.uniforms.uEye.value.copy(c.position); this.draw(this.ssr, this.ray);
    const m = this.mips, d = this.down.uniforms, up = this.up.uniforms; for (let i = 0; i < m.length; i++) { const t = i ? m[i - 1] : this.main; d.t.value = t.texture; d.px.value.set(1 / t.width, 1 / t.height); d.uCut.value = i ? 0 : 1.15; this.draw(this.down, m[i]); }
    const ac = r.autoClear; r.autoClear = false; for (let i = m.length - 1; i > 0; i--) { up.t.value = m[i].texture; up.px.value.set(1 / m[i].width, 1 / m[i].height); up.uW.value = .85; this.draw(this.up, m[i - 1]); } r.autoClear = ac;
    if (!FAST) this.draw(this.fin, out); else {
      this.draw(this.fin, this.comp); const [a, b] = this.hist, t = this.taa.uniforms; t.tH.value = a.texture; t.uNew.value = still ? 1 : 0; this.draw(this.taa, b); this.hist = [b, a]; this.show.uniforms.t.value = b.texture; this.draw(this.show, out);
      c.projectionMatrix.elements[8] = real[0]; c.projectionMatrix.elements[9] = real[1]; c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); this.vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); }
    r.shadowMap.autoUpdate = au; this.prev.copy(this.vp); for (let i = 0; i < 3; i++) this.fin.uniforms.uCarP.value[i].copy(this.carNow[i]); for (const w of this.fin.uniforms.uWh.value) w.w = 0;      // drawn twice without a step: nothing moved
  }
}
