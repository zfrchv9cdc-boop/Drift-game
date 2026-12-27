// Hero cars built from assets/car.glb (Khronos "Car Concept", CC BY 4.0; logos removed, see test-hero/tools/prep.mjs).
// The model is measured once, then fitted per spec: body scaled to track/height/wheelbase, each wheel re-centred and scaled to R and tw.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { patch, U } from './world.js';

// model measurements (metres, model space: forward +z, left +x, ground y=0)
const MODEL = { halfWB: 1.40, zc: .086, halfTrack: .98 };   // wheel centres z 1.486 / -1.314, x +-0.98
const WHEELS = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'];   // physics order: FL, FR, RL, RR
const KEEP = ['position', 'normal', 'uv'];
let TPL = null, BY_NAME = {};

// dust and uLit edits, the same block as car.js (copied so this file stands alone)
const dustGLSL = [
  ['vertexShader', 'common', 'varying vec3 vO; varying vec3 vWN;', 'after'], ['vertexShader', 'begin_vertex', 'vO=position; vWN=mat3(modelMatrix)*objectNormal;', 'after'],
  ['fragmentShader', 'common', 'varying vec3 vO,vWN; uniform sampler2D uNoise; uniform float uDirt,uLit; uniform vec4 uArch; float gD;', 'after'],
  ['fragmentShader', 'map_fragment', /* glsl */`
    if(uArch.x>0.){ vec2 a=vec2(abs(vO.z)-uArch.y,vO.y-uArch.z); float dd=length(a)-uArch.x, aa=max(fwidth(dd),1e-4); diffuseColor.a*=mix(1.,smoothstep(-aa,aa,dd),step(uArch.w,abs(vO.x))); }
    { float n=texture2D(uNoise,vO.zy*.55+vO.x*.2).r*.6+texture2D(uNoise,vO.zx*2.1+vO.y).r*.4; float low=1.-smoothstep(.15,.95,vO.y), up=smoothstep(.55,1.,vWN.y), arch=exp(-pow(max(0.,length(vec2(abs(vO.z)-uArch.y,vO.y-uArch.z))-uArch.x)*3.2,2.))*step(.01,uArch.x);
      gD=clamp((low*.9+up*.38+arch*.6+.1)*smoothstep(.75-uDirt*.75,1.25-uDirt*.5,n+low*.3+arch*.25)*uDirt*1.35,0.,.9); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.50,.27,.155),gD); }`, 'after'],
  ['fragmentShader', 'roughnessmap_fragment', 'roughnessFactor=mix(roughnessFactor,.96,gD);', 'after'],
  ['fragmentShader', 'metalnessmap_fragment', 'metalnessFactor*=1.-gD;', 'after'],
  ['fragmentShader', 'lights_physical_fragment', '#ifdef USE_CLEARCOAT\nmaterial.clearcoat*=1.-gD;\n#endif', 'after'],
  ['fragmentShader', 'aomap_fragment', 'reflectedLight.directDiffuse*=uLit; reflectedLight.directSpecular*=uLit; { float ao=mix(1.,.45+.55*smoothstep(.0,.75,vO.y),1.-smoothstep(-.2,.9,vWN.y)); reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=mix(ao,1.,.3);\n#ifdef USE_CLEARCOAT\nclearcoatSpecularDirect*=uLit; clearcoatSpecularIndirect*=ao;\n#endif\n}', 'after'],
];

/* ---------- loading ---------- */
export async function loadHero(renderer, onProgress) {
  // The model travels as text so that everyone with the link gets it; count bytes for the progress bar.
  const res = await fetch(new URL('./car.json', import.meta.url)); if (!res.ok) throw Error('car model ' + res.status);
  let text = ''; if (res.body?.getReader) { const rd = res.body.getReader(), dec = new TextDecoder(); let got = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; got += value.length; text += dec.decode(value, { stream: true }); onProgress?.(Math.min(1, got / 10200000)); } } else text = await res.text();
  const parts64 = JSON.parse(text).glb.map(p => atob(p)); text = ''; const bytes = new Uint8Array(parts64.reduce((n, p) => n + p.length, 0)); let at0 = 0; for (const p of parts64) for (let i = 0; i < p.length; i++) bytes[at0++] = p.charCodeAt(i);
  const loader = new GLTFLoader(); loader.register(parser => { parser.textureLoader = new THREE.TextureLoader(parser.options.manager); return { name: 'plain-images' }; });   // images through <img>, which the page's rules allow
  const gltf = await loader.parseAsync(bytes.buffer, '');
  const aniso = Math.min(8, renderer?.capabilities.getMaxAnisotropy?.() ?? 4);
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o => { if (!o.isMesh) return; BY_NAME[o.material.name || ''] ??= o.material; for (const k in o.material) if (o.material[k]?.isTexture) o.material[k].anisotropy = aniso; });
  TPL = gltf; return gltf;
}

// every mesh of the template with its ancestor names, so wheels, steering and the rest can be told apart
function parts() {
  if (!TPL) throw Error('loadHero() must finish before buildHero()');
  const out = [];
  TPL.scene.traverse(o => { if (!o.isMesh) return; const chain = []; for (let p = o; p; p = p.parent) chain.push(p.name); out.push({ o, name: o.material.name || '', mat: o.material, chain }); });
  return out;
}
const ROLE = { Glass: 'glass', Headlight: 'lamp', Signallight: 'lamp', Brakelight: 'tail', Mirror: 'mirror', Hardware: 'chrome', Mechanical: 'black', Brake: 'caliper', Disc: 'disc', Rim1: 'rim', Rim2: 'rim', Tireside: 'tyre', Tiretread: 'tyre', 'Interior 3 Carmine': 'seat' };
const roleOf = n => ROLE[n] ?? (n.startsWith('Paint') ? 'paint' : 'trim');
const bboxOf = o => { o.geometry.computeBoundingBox(); return new THREE.Box3().copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); };

// geometry helpers: keep position, normal, uv only, then merge (all indexed or all not)
function toFloat(a) {       // the model stores some normals and uvs as integers: merging needs one type
  if (a.array instanceof Float32Array && !a.normalized && a.gpuType === THREE.FloatType && a.array.buffer === undefined) return a;
  const f = new Float32Array(a.count * a.itemSize), n = a.itemSize;
  for (let i = 0; i < a.count; i++) for (let j = 0; j < n; j++) f[i * n + j] = n === 1 ? a.getX(i) : n === 2 ? (j ? a.getY(i) : a.getX(i)) : n === 3 ? (j === 0 ? a.getX(i) : j === 1 ? a.getY(i) : a.getZ(i)) : a.getW(i);
  const out = new THREE.BufferAttribute(f, n); out.gpuType = THREE.FloatType; return out;
}
function mergeList(list) {
  const L = list.map(g => { for (const k of Object.keys(g.attributes)) if (!KEEP.includes(k)) g.deleteAttribute(k); for (const k of KEEP) if (g.attributes[k]) g.setAttribute(k, toFloat(g.attributes[k])); if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(g.attributes.position.count * 2, 2)); if (!g.attributes.normal) g.computeVertexNormals(); return g; });
  const out = mergeGeometries(L.every(g => g.index) ? L : L.map(g => g.toNonIndexed()));
  if (!out) throw Error('hero: merge failed');
  return out;
}
const boxAt = (w, h, d, x, y, z, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); return g.translate(x, y, z); };
function limb(a, b, r) { const d = new THREE.Vector3().subVectors(b, a), len = d.length(), g = new THREE.CylinderGeometry(r, r, len, 10); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); }
function coilGeometry(R, r, turns) { const pts = [], n = turns * 10; for (let i = 0; i <= n; i++) { const t = i / n, a = t * turns * 6.2832; pts.push(new THREE.Vector3(Math.cos(a) * R, t, Math.sin(a) * R)); } return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, r, 5, false); }
function label(text, w, h, bg, fg, border) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  if (border) { g.strokeStyle = border; g.lineWidth = h * .05; g.strokeRect(h * .05, h * .05, w - h * .1, h * .9); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `900 ${h * .72}px Arial, sans-serif`; g.fillText(text, w / 2, h / 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/* ---------- one car from the model ---------- */
export function buildHero(s) {
  const P = parts();
  const kx = s.track / MODEL.halfTrack, ky = s.R / .384, kz = s.wb / MODEL.halfWB;
  const lift = s.name === 'Ghada' ? .06 : 0;                                   // rally: raised ride height (visual only)
  const toBody = new THREE.Matrix4().makeScale(kx, ky, kz).multiply(new THREE.Matrix4().makeTranslation(0, 0, -MODEL.zc));
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body); body.position.y = -s.com + lift - .055;
  const uD = { uDirt: { value: .12 }, uLit: { value: 1 } }, arch = { uArch: { value: new THREE.Vector4(0, s.wb, s.R, .42) } };   // arch cut-out off: the model has real wheel wells
  const dust = (m, phys) => patch(m, 'hero' + (phys ? 'P' : 'S'), dustGLSL, { ...uD, ...arch });
  const std = (o, phys = false) => dust(phys ? new THREE.MeshPhysicalMaterial(o) : new THREE.MeshStandardMaterial(o), phys);
  const M = {
    paint: std({ color: s.color, roughness: .34, metalness: .35, clearcoat: 1, clearcoatRoughness: .04 }, true),
    paint2: std({ color: s.name === 'Ghada' ? '#14474d' : '#17181b', roughness: .38, metalness: .3, clearcoat: 1, clearcoatRoughness: .08 }, true),
    black: std({ color: '#121314', roughness: .62 }), trim: std({ color: '#1b1c1e', roughness: .55 }), seat: std({ color: '#3a0c0a', roughness: .5 }),
    tyre: std({ color: '#151514', roughness: .9, normalMap: BY_NAME['Tiretread']?.normalMap ?? null }),
    rim: std({ color: s.rim === 'multi' ? '#d9d6cc' : '#8d9094', roughness: .3, metalness: .9 }),
    disc: std({ color: '#8b8c8e', roughness: .4, metalness: 1 }), caliper: std({ color: s.name === 'Ghada' ? '#b3121a' : '#c8a018', roughness: .4 }),
    chrome: std({ color: '#9a9da0', roughness: .22, metalness: 1 }), lamp: std({ color: '#dfe8f0', roughness: .05, emissive: '#eef4ff', emissiveIntensity: 1.6 }),
    tail: std({ color: '#5a0505', roughness: .12, emissive: '#ff1408', emissiveIntensity: .7 }),
    mirror: new THREE.MeshStandardMaterial({ color: '#c3ced6', roughness: .03, metalness: 1 }),
    glass: new THREE.MeshStandardMaterial({ color: '#0e1316', roughness: .06, transparent: true, opacity: .34, depthWrite: false }),
  };
  // every other surface keeps the model's own textures (dashboard, seats, lamps, tyres, brakes)
  const own = m => { const k = 'x' + m.uuid; if (!M[k]) { const c = m.clone(); c.transmission = 0; c.iridescence = 0; if (/Headlight/.test(m.name)) { c.emissive.set('#eef4ff'); c.emissiveIntensity = 2.2; } if (/Brakelight/.test(m.name)) { c.emissive.set('#ff1408'); c.emissiveIntensity = 1; } if (/^Brake$/.test(m.name) && s.name === 'Ghada') c.color.set('#b3121a'); M[k] = dust(c, c.isMeshPhysicalMaterial); M[k].customProgramCacheKey = () => 'hero-own-' + m.uuid; } return k; };
  const keyOf = p => p.name.startsWith('Paint 1') ? 'paint' : p.name.startsWith('Paint') ? 'paint2' : p.name === 'Glass' ? 'glass' : p.name === 'Mirror' ? 'mirror' : own(p.mat);
  const glove = std({ color: '#4a3b30', roughness: .8 }), sleeve = std({ color: '#2d3036', roughness: .8 });

  /* bin the model's parts: body by role, wheels by wheel and role, steering as one group */
  const bin = {}, wbin = [0, 1, 2, 3].map(() => ({})), sbin = {}, tread = [0, 1, 2, 3].map(() => new THREE.Box3());
  const wi = p => WHEELS.findIndex(k => p.chain.includes(k)), isSteer = p => p.chain.some(n => /^InteriorSteeringWheel0\d$/.test(n));
  for (const p of P) if (wi(p) >= 0 && roleOf(p.name) === 'tyre') tread[wi(p)].union(bboxOf(p.o));
  const add = (b, r, g) => (b[r] ||= []).push(g);
  let steerBox = new THREE.Box3(), column = null;
  for (const p of P) if (isSteer(p)) steerBox.union(bboxOf(p.o));
  for (const p of P) if (p.chain.includes('InteriorSteeringCylinder')) column = bboxOf(p.o).getSize(new THREE.Vector3());
  const pivot = steerBox.getCenter(new THREE.Vector3());
  for (const p of P) {
    const r = keyOf(p), role = roleOf(p.name), g = p.o.geometry.clone();
    if (wi(p) >= 0) { const T = tread[wi(p)], c = T.getCenter(new THREE.Vector3()), rr = (T.max.y - T.min.y) / 2, sx = s.tw / (T.max.x - T.min.x), kr = s.R / rr;
      const W = new THREE.Matrix4().makeScale(sx, kr, kr).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z)).multiply(p.o.matrixWorld);
      add(wbin[wi(p)], (role === 'caliper' ? 'fixed|' : '') + r, g.applyMatrix4(W)); }
    else if (isSteer(p)) add(sbin, r, g.applyMatrix4(new THREE.Matrix4().makeScale(kx, ky, kz).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z)).multiply(p.o.matrixWorld)));
    else add(bin, r, g.applyMatrix4(toBody.clone().multiply(p.o.matrixWorld)));
  }

  /* body: one merged mesh per role, plus hand-made fittings */
  const zRear = (-1.94 - MODEL.zc) * kz, frontZ = (2.25 - MODEL.zc) * kz;
  if (s.name === 'Ghada') for (const sg of [1, -1]) for (const wz of [s.wb, -s.wb]) add(bin, 'black', boxAt(.26, .26, .012, sg * s.track, .14, wz - .34));   // mud flaps
  if (s.name === 'Ghada') {
    add(bin, 'black', boxAt(.7, .03, .6, 0, .09, frontZ - .3));          // skid plate
    add(bin, 'black', boxAt(.34, .05, .3, 0, 1.07, -.15));                // roof scoop
    for (const x of [-.6, -.3, .3, .6]) add(bin, 'lamp', new THREE.SphereGeometry(.07, 14, 10).scale(1, 1, .5).translate(x, .54, frontZ + .02));   // four round lamps
  }
  const meshOf = (b, mats) => Object.entries(b).filter(([, l]) => l.length).map(([r, l]) => { const m = new THREE.Mesh(mergeList(l), mats[r]); m.castShadow = r !== 'glass'; m.receiveShadow = true; return m; });
  for (const m of meshOf(bin, M)) body.add(m);
  const paintMesh = body.children.find(m => m.material === M.paint);

  // number plate: plain "RUM 62", same for both cars
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(.34, .09), new THREE.MeshStandardMaterial({ map: label('RUM 62', 512, 136, '#f4f2ea', '#111', '#111'), roughness: .5 }));
  plate.rotation.y = Math.PI; plate.position.set(0, .3, zRear - .012); body.add(plate);

  /* Ghada livery: turquoise and red side stripe, and the number 62 on each door (decals projected onto the paint) */
  if (s.name === 'Ghada' && paintMesh) {
    root.updateMatrixWorld(true); body.updateMatrix(); const inv = body.matrix.clone().invert();
    const stripe = (() => { const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#1d6f78'; g.fillRect(0, 8, 1024, 44); g.fillStyle = '#c2301c'; g.fillRect(0, 60, 1024, 40); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
    const decalMat = (map) => dust(new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: .3 }), false);
    const project = (pos, euler, size, map) => { const g = new DecalGeometry(paintMesh, pos.clone().add(body.position), euler, size).applyMatrix4(inv); const m = new THREE.Mesh(g, decalMat(map)); m.renderOrder = 2; body.add(m); };
    for (const sg of [1, -1]) {
      project(new THREE.Vector3(sg * 1.4, .42, 0), new THREE.Euler(0, Math.PI / 2, 0), new THREE.Vector3(3.6, .12, 1.6), stripe);
      project(new THREE.Vector3(sg * 1.4, .62, -.25), new THREE.Euler(0, sg * Math.PI / 2, 0), new THREE.Vector3(.6, .36, 1.6), label('62', 512, 256, null, '#111'));
    }
  }

  /* steering: wheel rotates about the column axis; gloved hands and sleeves are its children */
  const steer = new THREE.Group(), interior = new THREE.Group();
  steer.position.set(pivot.x * kx, pivot.y * ky, (pivot.z - MODEL.zc) * kz);
  for (const m of meshOf(sbin, M)) steer.add(m);
  const axis = column ? new THREE.Vector3(0, column.y * ky, column.z * kz).normalize() : new THREE.Vector3(0, .6, .8);
  steer.userData.axis = axis;
  for (const sg of [1, -1]) {
    const hand = new THREE.Vector3(sg * .125, 0, -.03), shoulder = new THREE.Vector3(sg * .3, .2, -.34);
    const h = new THREE.SphereGeometry(.045, 14, 10).scale(1, 1.2, .8).translate(hand.x, hand.y, hand.z);
    add(sbin, 'glove', h); add(sbin, 'sleeve', limb(hand, shoulder, .05));
  }
  if (sbin.glove) steer.add(new THREE.Mesh(mergeList(sbin.glove), glove));
  if (sbin.sleeve) steer.add(new THREE.Mesh(mergeList(sbin.sleeve), sleeve));
  interior.add(steer); body.add(interior);

  /* wheels: hub steers, spin turns about x; brake calipers steer only */
  const wheels = [0, 1, 2, 3].map(i => {
    const hub = new THREE.Group(), spin = new THREE.Group(); hub.add(spin); root.add(hub);
    for (const [k, l] of Object.entries(wbin[i])) (k.startsWith('fixed|') ? hub : spin).add(new THREE.Mesh(mergeList(l), M[k.replace('fixed|', '')]));
    hub.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return { hub, spin, sg: i % 2 ? -1 : 1 };
  });

  /* suspension arms and coil-overs, posed by car.js poseCar() */
  const sus = { arms: new THREE.InstancedMesh(new THREE.CylinderGeometry(.016, .016, 1, 8).translate(0, .5, 0), M.black, 12), coils: new THREE.InstancedMesh(coilGeometry(.052, .011, 7), M.caliper, 4) };
  sus.arms.frustumCulled = sus.coils.frustumCulled = false; sus.coils.visible = false; root.add(sus.arms, sus.coils);   // coil-overs read as loops from outside: hidden

  /* live instrument screen, laid over the model's own dash display */
  const screen = P.find(p => p.name === 'Dashboard'), bx = screen && bboxOf(screen.o).applyMatrix4(toBody); let dash = null;
  if (bx) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; let was = '';
    const size = bx.getSize(new THREE.Vector3()), at = bx.getCenter(new THREE.Vector3()), eyeB = new THREE.Vector3(0, .92, steer.position.z - .42), pl = new THREE.Mesh(new THREE.PlaneGeometry(size.x * .60, size.x * .27), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
    pl.position.copy(at).lerp(eyeB, .16); pl.position.y -= .006; pl.lookAt(eyeB.clone().setY(at.y + (eyeB.y - at.y) * .8)); pl.visible = false; interior.add(pl);
    dash = (on, kmh, gear, rpm) => { pl.visible = on; if (!on) return; const r = Math.round(rpm / 150), k = kmh + '|' + gear + '|' + r; if (k === was) return; was = k; g.fillStyle = '#060607'; g.fillRect(0, 0, 512, 256);
      for (let i = 0; i < 50; i++) { g.fillStyle = i < r ? (i > 42 ? '#ff3b30' : '#ffb03a') : '#2a2521'; g.fillRect(16 + i * 9.7, 22 + Math.abs(25 - i) * .5, 6.5, 44); }
      g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; g.textAlign = 'right'; g.font = '800 142px Rubik, Arial, sans-serif'; g.fillText(kmh, 330, 220); g.textAlign = 'left'; g.font = '600 32px Rubik, Arial, sans-serif'; g.fillStyle = '#b9b2aa'; g.fillText('km/h', 340, 218); g.font = '800 88px Rubik, Arial, sans-serif'; g.fillStyle = '#ffb03a'; g.fillText(gear, 430, 170); t.needsUpdate = true; };
  }
  const head = new THREE.Object3D(); head.position.set(0, .6 - s.com, frontZ); root.add(head);
  const eye = new THREE.Vector3(0, .92 - s.com + lift, steer.position.z - .42);   // behind the wheel, driver's eye in root space
  root.updateMatrixWorld(true);
  return { root, body, wheels, spec: s, mats: M, u: uD, head, steering: steer, eye, interior, sus, dash };
}
