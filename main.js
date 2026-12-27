// Game engine: loading, loop, input, cameras, modes.
import * as THREE from 'three';
import { TIMES, gates as gateList, posts, makeTextures, makeTerrain, makeRocks, makeScatter, makeSky, setTime as applyTime, sunAt, heightFast, rockHit, course, U, clamp, lerp, LITE, EDGE, POOL, loadSkies, addCasters, scatter, detail, surfaceAt } from './world.js';
import { SPECS } from './specs.js';
import { Vehicle, ruts, solids } from './physics.js';
import { SandMap, SandFX } from './sand.js';
import { buildCar, poseCar } from './car.js';
import { loadHero, buildHero } from './hero.js';
import { makeProps } from './props.js';
import { Sound } from './audio.js';
import { aiInput, DriftScore, Race, makeGates } from './race.js';
import { Hud } from './hud.js';
import { Cine } from './cine.js';
import { makeWater } from './water.js';
import { loadPBR } from './textures.js';

const store = { get(k, d) { try { return localStorage.getItem('rum-' + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('rum-' + k, v); } catch {} } };
const quality = LITE ? 'low' : 'high';
const Q = { high: { res: 2048, win: 88, cells: 420, grains: 9000, dust: 420, shadow: 2048, log: 240000, q: 1, px: 1.75 }, low: { res: 1536, win: 64, cells: 330, grains: 5000, dust: 260, shadow: 2048, log: 140000, q: 0, px: 1.6 } }[quality];
const TICK = 1 / 240, keys = Object.keys(SPECS);
const S = { car: SPECS[store.get('car')] ? store.get('car') : 'samum', time: store.get('time', 'golden'), quality, best: +store.get('best', 0) || 0, mode: 'menu', inGame: false, cam: +store.get('cam', 0) || 0, assist: store.get('assist', 'assisted'), lamps: null, paused: false, orbit: .7 };
const canvas = document.getElementById('game');
let water = null, cine = null, props, renderer, scene, camera, sky, light, head, terrain, map, fx, gates, composer, race = null, hud, vehicles = [], models = [];
const sound = new Sound(), score = new DriftScore(), cache = new Map();
let heroOK = false;
const wait = () => new Promise(r => setTimeout(r, 16));

/* ---------- loading ---------- */
async function load() {
  hud = new Hud(handlers); const step = async (f, t) => { hud.loading(f, t); await wait(); };
  await step(.08, 'Shaping the dunes');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw Error('WebGL 2 is not available');
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0xffffff, .001); camera = new THREE.PerspectiveCamera(60, 1, .12, 6000);
  makeTextures(renderer); await step(.3, 'Carving the jebels');
  terrain = makeTerrain(Q.cells); scene.add(sky = makeSky(), terrain, makeRocks(Q.q)); await step(.45, 'Scattering stones'); scene.add(makeScatter(Q.q));
  light = new THREE.DirectionalLight(0xffffff, 1); light.castShadow = true; light.shadow.mapSize.set(Q.shadow, Q.shadow); light.shadow.radius = 1; light.shadow.bias = -.0005; light.shadow.normalBias = .03;
  Object.assign(light.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 41 }); scene.add(light, light.target);
  head = new THREE.SpotLight('#ffe9c4', 0, 90, .5, .7, 1.6); scene.add(head, head.target);   // always present so shaders never recompile
  map = new SandMap(renderer, Q.res, Q.win, Q.log); fx = new SandFX(map, Q.grains, Q.dust); scene.add(fx.group);
  gates = makeGates(); scene.add(gates.group); gates.update(0, -1);
  const pbrWait = loadPBR(f => new URL('./' + f, import.meta.url).href, Math.min(innerWidth, innerHeight) < 600).catch(e => console.warn('Ground textures unavailable', e));
  const skyWait = loadSkies(f => new URL('./' + f, import.meta.url).href);
  props = makeProps(Q.q); scene.add(props.group); addCasters(props.colliders); finish(props.group); 
  water = makeWater(quality === 'low', () => [terrain.isGroup || terrain.children.length ? null : terrain, fx.group].filter(Boolean)); scene.add(water); solids.push(...props.colliders, ...(posts || []));
  await step(.55, 'Bringing out the cars'); try { await loadHero(renderer, f => hud.loading(.55 + f * .15, 'Bringing out the cars')); heroOK = true; } catch (e) { console.warn('Detailed cars unavailable, using built-in ones', e); } await step(.7, 'Building the car'); setCar(S.car); await Promise.all([skyWait, pbrWait]); await step(.8, 'Setting the sun'); setTime(S.time);
  cine = new Cine(renderer, scene, camera, light, head, quality === 'low'); if (!cine.ok) cine = null;
  if (quality === 'high' && !cine) await post(); else if (!cine) { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;background:radial-gradient(ellipse at 50% 52%,transparent 55%,rgba(20,6,2,.42) 100%)'; canvas.after(d); }   // phones: vignette without a render pass
  resize(); await step(.92, 'Warming up'); toMenu(false); frame(1 / 60, null); draw(); hud.loading(1, 'Ready');
}
// cloth, leaves and hide let light through; stone, wood, metal and plaster get surface maps
function finish(group) {
  const done = new Set(); group.traverse(o => { for (const m of [].concat(o.material || [])) { if (done.has(m) || !m.isMeshStandardMaterial) continue; done.add(m); const n = (m.name || '').toLowerCase();
    if (/tent|cloth|stripe|rug|flag|canvas/.test(n)) scatter(m, 1.1, '#ff9a5a'); else if (/palm|frond|leaf|leaves|plant/.test(n)) scatter(m, 1.2, '#d8e060'); else if (/camel|hide|skin/.test(n)) scatter(m, .5, '#ff7a4a'); else if (m.metalness > .5) detail(m, 1.9, .003, .22); else if (!m.map) detail(m, .8, .02, .16); else detail(m, 1.3, .008, .12); } });
  return [...done].map(m => m.name);
}
async function post() {
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }] = await Promise.all(['EffectComposer', 'RenderPass', 'UnrealBloomPass', 'OutputPass', 'ShaderPass'].map(n => import(`three/addons/postprocessing/${n}.js`)));
  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: cine ? 0 : 4 }));
  composer.addPass(cine ? { enabled: true, needsSwap: true, clear: false, renderToScreen: false, setSize: (w, h) => cine.setSize(w, h), render: (r, out) => cine.render(out), dispose() {} } : new RenderPass(scene, camera)); composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), .22, .5, 1.1)); composer.addPass(new OutputPass()); composer.addPass(lens = new ShaderPass(LENS));
}
// Final picture: speed blur at the edges, heat shimmer over the sand, film grade, vignette, fine grain.
let lens = null; const LENS = { uniforms: { tDiffuse: { value: null }, uSpeed: { value: 0 }, uTime: { value: 0 }, uHeat: { value: 0 }, uHit: { value: 0 }, uHorizon: { value: .5 } },
  vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: /* glsl */`varying vec2 u; uniform sampler2D tDiffuse; uniform float uSpeed,uTime,uHeat,uHit,uHorizon;
    float rnd(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){ vec2 c=u-vec2(.5,.52), p=u; float e=dot(c,c);
      float band=exp(-pow((u.y-uHorizon)*16.,2.)); p.x+=uHeat*band*.0011*sin(u.y*420.+uTime*7.)*sin(u.x*36.+uTime*2.3); p.y+=uHeat*band*.0009*sin(u.x*170.+uTime*5.);
      float k=(uSpeed*.055+uHit*.05)*smoothstep(.03,.42,e), j=rnd(gl_FragCoord.xy); vec3 s=vec3(0.);
      for(int i=0;i<7;i++) s+=texture2D(tDiffuse,p-c*k*(float(i)+j)/7.).rgb; s/=7.;
      float l=dot(s,vec3(.2126,.7152,.0722)); s=mix(vec3(l),s,1.09);
      s=mix(s,s*s*(3.-2.*s),.32); s+=mix(vec3(-.006,.004,.012),vec3(.014,.004,-.010),smoothstep(.1,.8,l));      // cool shadows, warm light
      s*=1.-.62*smoothstep(.16,.62,e); s+=(rnd(gl_FragCoord.xy+fract(uTime)*91.)-.5)*.016; gl_FragColor=vec4(s,1.); }` };

let ratio = Math.min(devicePixelRatio || 1, Q.px);
function resize() { if (!renderer) return; const w = innerWidth, h = innerHeight; renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); composer?.setPixelRatio(ratio); composer?.setSize(w, h); if (cine && !composer) cine.setSize(w * ratio, h * ratio); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);

/* ---------- cars, time, modes ---------- */
function modelOf(key) { let m = cache.get(key); if (!m) { m = key === 'rimal' || !heroOK ? buildCar(SPECS[key]) : buildHero(SPECS[key]); cache.set(key, m); scene.add(m.root); } return m; }
function lineUp(list) { for (const m of cache.values()) m.root.visible = false; models = list.map(modelOf); models.forEach(m => m.root.visible = true); vehicles = list.map((k, i) => { const v = new Vehicle(SPECS[k]); v.assist = i || S.assist === 'assisted' ? 1 : 0; return v; }); for (let i = 0; i < 3; i++) { U.uCar.value[i].set(9999, 9999, 0, 1); U.uCarY.value.setComponent(i, 99); } }
// face the longest smooth stretch, so the first drift happens on the ground
function openYaw() { let best = 0, low = 1e9; for (let a = 0; a < 6.28; a += .1) { let s = 0, h = heightFast(0, 0), g = 0; for (let d = 3; d < 170; d += 3) { const y = heightFast(Math.sin(a) * d, Math.cos(a) * d), n = (y - h) / 3; s += Math.abs(n - g) * 4 + Math.abs(n) * .4; if (rockHit(Math.sin(a) * d, Math.cos(a) * d, 12)) s += 50; h = y; g = n; } if (s < low) { low = s; best = a; } } return best; }
function setCar(key) { S.car = key; store.set('car', key); const o = vehicles[0], p = o ? [o.p.x, o.p.z, o.yaw()] : [0, 0, openYaw()]; if (race) return; lineUp([key]); vehicles[0].place(...p); settle(); }
function settle() { for (let i = 0; i < 200; i++) for (const v of vehicles) v.step(TICK, { steer: 0, throttle: 0, brake: 0, hand: true }); }
function setTime(key) { S.time = key; U.uNight && (U.uNight.value = key === 'moon' ? 1 : 0); store.set('time', key); const t = applyTime(key, { renderer, scene, sky, light }); fx.light(t); cine?.grade(key); lamps(key === 'moon'); }
function lamps(on) { S.lamps = on; head.intensity = on ? 420 : 0; }
function toMenu(inGame) { S.mode = 'menu'; S.inGame = inGame; hud.showMenu({ car: S.car, time: S.time, quality, inGame, best: S.best, assist: S.assist }); }
function start(mode) {
  sound.start(); score.reset(); strokes = []; held.clear();
  if (mode === 'race') { map.clear(); ruts.clear(); hud.clearTrail(); lineUp([S.car, ...keys.filter(k => k !== S.car)]); race = new Race(vehicles, 2); race.grid(); settle(); }
  else { const r = race; race = null; if (r) { const v = vehicles[0], p = [v.p.x, v.p.z, v.yaw()]; lineUp([S.car]); vehicles[0].place(...p); } }
  S.mode = 'drive'; S.inGame = true; chase = null; intro = 1; hud.hideMenu();
}
const handlers = {
  onCar: k => { if (race) { race = null; gates.update(0, -1); } setCar(k); S.inGame = false; }, onTime: setTime, onPlay: start,
  onResume() { sound.start(); S.mode = 'drive'; hud.hideMenu(); }, onMenu() { S.mode === 'drive' ? toMenu(true) : S.inGame && handlers.onResume(); },
  onReset() { const v = vehicles[0]; if (!v || S.mode !== 'drive') return; let { x, z } = v.p, yaw = v.yaw(); if (race || rockHit(x, z, 4) || Math.hypot(x, z) > EDGE - 20) { let b = 0, d = 1e9; course.forEach((c, i) => { const q = (c.x - x) ** 2 + (c.z - z) ** 2; if (q < d) { d = q; b = i; } }); const a = course[b], n = course[(b + 2) % course.length]; x = a.x; z = a.z; yaw = Math.atan2(n.x - a.x, n.z - a.z); } v.place(x, z, yaw); chase = null; },
  onCamera() { S.cam = (S.cam + 1) % 4; store.set('cam', S.cam); chase = null; hud.toast(['Chase camera', 'Low camera', 'Driver\'s seat', 'Trail from above'][S.cam], 'info'); },
  onMute() { sound.start(); sound.setMuted(!sound.muted); return sound.muted; }, onQuality(q) { if (q !== quality) { store.set('quality', q); location.reload(); } }, onAssist(a) { S.assist = a; store.set('assist', a); if (vehicles[0]) vehicles[0].assist = a === 'assisted' ? 1 : 0; }, onClear() { map.clear(); ruts.clear(); hud.clearTrail(); },
};

/* ---------- input ---------- */
const held = new Set(); let kSteer = 0, padWas = 0;
const typing = e => e.target.closest?.('button,input,select,a') && (e.code === 'Space' || e.code === 'Enter');
addEventListener('keydown', e => { if (typing(e) && S.mode !== 'drive') return; if (S.mode === 'drive' && /Arrow|Space/.test(e.code)) e.preventDefault(); if (e.repeat) return; held.add(e.code); if (S.mode === 'drive') { if (e.code === 'KeyC') handlers.onCamera(); if (e.code === 'KeyR') handlers.onReset(); if (e.code === 'KeyH') lamps(!S.lamps); } if (e.code === 'KeyM') handlers.onMute(); if (e.code === 'Escape') handlers.onMenu(); });
addEventListener('keyup', e => held.delete(e.code)); addEventListener('blur', () => held.clear());
const on = (...c) => c.some(k => held.has(k)) ? 1 : 0;
function input(dt) {
  const want = on('ArrowLeft', 'KeyA') - on('ArrowRight', 'KeyD'), rate = want === 0 ? 7 : Math.sign(want) !== Math.sign(kSteer) ? 8 : 3.4; kSteer += clamp(want - kSteer, -rate * dt, rate * dt);
  const t = hud.touch || {}, o = { steer: kSteer + (t.steer || 0), throttle: Math.max(on('ArrowUp', 'KeyW'), t.throttle || 0), brake: Math.max(on('ArrowDown', 'KeyS'), t.brake || 0), hand: !!(on('Space') || t.hand) };
  const g = navigator.getGamepads?.().find?.(Boolean); if (g) { const x = g.axes[0] || 0, b = i => g.buttons[i]?.value || 0; if (Math.abs(x) > .1) o.steer -= Math.sign(x) * ((Math.abs(x) - .1) / .9) ** 1.4; o.throttle = Math.max(o.throttle, b(7)); o.brake = Math.max(o.brake, b(6)); o.hand ||= b(0) > .5 || b(5) > .5; const now = (b(3) > .5) | (b(1) > .5) << 1 | (b(9) > .5) << 2, hit = now & ~padWas; padWas = now; if (hit & 1) handlers.onCamera(); if (hit & 2) handlers.onReset(); if (hit & 4) handlers.onMenu(); }
  o.steer = clamp(o.steer, -1, 1); o.free = want === 0 && Math.abs(o.steer) < .04 && t.free !== false; return o;
}

/* ---------- one frame of simulation ---------- */
const turn = new THREE.Quaternion(), GROUND = ['Sand', 'Mud flat', 'Gravel', 'Road', 'Water'];
let slowmo = 0, airT = 0, intro = 0, rumbleT = 0;
function rumble(strong, weak, ms) { if (time < rumbleT) return; rumbleT = time + ms / 1000; const g = navigator.getGamepads?.().find?.(Boolean); g?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => {}); }
let acc = 0, tick = 0, time = 0, strokes = [], dirt = 0; const HOLD = { steer: 0, throttle: 0, brake: 0, hand: true };
function frame(dt, inp) {
  if (S.mode === 'drive') hud.pad?.follow?.(dt, vehicles[0].steer, vehicles[0].speed);
  dt = Math.min(dt, .05); time += dt; if (slowmo > 0) { slowmo -= dt; dt *= .35; } const drive = S.mode === 'drive', me = vehicles[0];
  if (drive || !S.inGame) {
    const ai = vehicles.map((v, i) => !drive || race?.state === 'countdown' ? HOLD : i || race?.state === 'done' ? aiInput(v, dt) : inp || HOLD); let hit = 0;
    acc += dt; while (acc >= TICK) { acc -= TICK; tick++; vehicles.forEach((v, i) => { v.step(TICK, ai[i]); if (!i) hit = Math.max(hit, v.hit); if (tick & 1) fx.wheels(v, TICK * 2, i ? .4 : 1); }); bump(); }
    vehicles.forEach((v, i) => { if (!Number.isFinite(v.p.x + v.p.y + v.speed + v.we)) { vehicles[i] = Object.assign(new Vehicle(v.s), { assist: v.assist }); const c = course[(i * 3) % course.length], n = course[(i * 3 + 2) % course.length]; vehicles[i].place(c.x, c.z, Math.atan2(n.x - c.x, n.z - c.z)); if (race) race = null; } });
    if (hit > 1.5) { sound.hit(hit); shake = Math.min(1, hit / 10); rumble(1, .6, 180); if (hit > 9 && drive) slowmo = .4; } if (me.flip > 1.5) handlers.onReset();
    if (me.grounded) { if (airT > .3) { shake = Math.max(shake, Math.min(.8, airT * .8)); rumble(.8, .3, 160); } airT = 0; } else airT += dt;
    if (drive && score.active) rumble(.08, .22, 90);
    if (drive) { me.hit = hit; score.update(me, dt); for (const e of score.events.splice(0)) if (e.type === 'bank') { hud.toast(`+${Math.round(e.points).toLocaleString('en')}`, 'good'); if (score.best > S.best) { S.best = Math.round(score.best); store.set('best', S.best); } } else if (e.type === 'lost') hud.toast('Drift lost', 'bad'); }
    if (race) { race.update(dt); for (const e of race.events.splice(0)) { if (e.type === 'count') sound.beep(false); if (e.type === 'go') { sound.beep(true); } if (e.type === 'lap') hud.toast('Lap ' + race.lap, 'info'); if (e.type === 'finish') hud.results({ place: e.place, n: vehicles.length, time: e.time, drift: Math.round(score.total) }); } }
    trail(me); dirt = Math.min(1, dirt + me.speed * dt / 4500); sound.inside(S.cam === 2 && drive); sound.update(me, dt); if (me.boundary && drive && !S.warned) hud.toast('Edge of the desert. Turn back', 'info'); S.warned = me.boundary;
    fx.update(dt, me.p.x, me.p.z);
  } else if (sound.ctx) sound.update({ s: me.s, rpm: 900, load: 0, speed: 0, grounded: 4, wheels: [] }, dt);
  U.uTime.value = time; vehicles.forEach((v, i) => { const y = v.yaw(); poseCar(models[i], v); U.uCar.value[i].set(v.p.x, v.p.z, Math.sin(y), Math.cos(y)); U.uCarY.value.setComponent(i, v.p.y - v.s.com); models[i].u.uLit.value = lerp(models[i].u.uLit.value, sunAt(v.p.x, v.p.z), Math.min(1, dt * 10)); models[i].u.uDirt.value = .12 + dirt * .88; });
  for (const [i, m] of models.entries()) if (m.steering) { const ax = m.steering.userData.axis; if (ax) { m.steering.userData.rest ||= m.steering.quaternion.clone(); m.steering.quaternion.copy(m.steering.userData.rest).multiply(turn.setFromAxisAngle(ax, vehicles[i].steer * 5.2)); } }
  models[0].dash?.(S.mode === 'drive' && S.cam === 2, Math.round(me.speed * 3.6), me.rev ? 'R' : me.gear + 1, me.rpm); props.update(time, U.uSun.value, S.time === 'moon'); gates.update(time, race ? race.gate : -1);
  const st = terrain.userData.step; U.uGrid.value.set(Math.round(me.p.x / st) * st, Math.round(me.p.z / st) * st);
  light.position.copy(me.p).addScaledVector(U.uSun.value, 20); light.target.position.copy(me.p); light.target.updateMatrixWorld();
  if (head.intensity) { head.position.set(0, .15, me.s.len / 2 + .25).applyQuaternion(me.q).add(me.p); head.target.position.set(0, -1.6, 16).applyQuaternion(me.q).add(me.p); head.target.updateMatrixWorld(); }
  if (swoop) camera.position.copy(base); const k = view(dt, me); air(dt, me); if (k) base.copy(k); if (drive) hud.update({ cockpit: S.cam === 2 && !!models[0].dash, assist: S.assist, surface: GROUND[me.surface], kmh: Math.round(me.speed * 3.6), gear: me.gear + 1, rpm: me.rpm, drift: score, race: race && { state: race.state, count: race.count, time: race.time, lap: race.lap, laps: 2, place: race.place, n: vehicles.length, gate: race.gate }, nextGate: race && race.state !== 'done' ? gateList[race.gate % gateList.length] : null, x: me.p.x, z: me.p.z, yaw: me.yaw(), rivals: vehicles.slice(1).map(v => ({ x: v.p.x, z: v.p.z })) });
}
// tell the picture pipeline how each car and wheel moved, and how much dust the player is raising
const seen = new Set();
function air(dt, me) {
  if (water) { water.wake.set(0, 0, 0); vehicles.forEach((v, i) => { if (Math.hypot(v.p.x - POOL.x, v.p.z - POOL.z) < POOL.R * 1.3 && surfaceAt(v.p.x, v.p.z).type === 4) water.wake.setComponent(i, Math.min(1.4, .06 + v.speed * .11)); }); }
  if (!cine) return; const cars = vehicles.map((v, i) => { const o = models[i].root; o.updateMatrixWorld(); const known = seen.has(o); return { matrix: o.matrixWorld, known, hx: 1.18, y0: .07 - v.s.com, y1: 1.6, hz: v.s.len / 2 + .3 }; }); seen.clear(); for (const m of models) seen.add(m.root);
  let slip = 0; for (const w of me.wheels) if (w.on) slip += Math.min(12, w.slip) / 48; const road = me.surface === 3 ? .15 : 1;
  cine.puff.x = me.p.x - me.v.x * .12; cine.puff.y = me.p.y + .5; cine.puff.z = me.p.z - me.v.z * .12;
  cine.update(dt, cars, me.wheels.map((w, i) => { const h = models[0].wheels[i].hub.position; return { x: h.x, y: h.y, z: h.z, turn: w.om * dt }; }), me.s.R, me.s.tw, S.mode === 'drive' ? Math.min(1, slip * 1.6 + me.speed * .012) * road : 0, S.time === 'moon');
}
function bump() { for (let i = 0; i < vehicles.length; i++) for (let j = i + 1; j < vehicles.length; j++) { const a = vehicles[i], b = vehicles[j], dx = b.p.x - a.p.x, dz = b.p.z - a.p.z, d = Math.hypot(dx, dz) || 1, o = 2.6 - d; if (o <= 0 || Math.abs(a.p.y - b.p.y) > 1.6) continue; const nx = dx / d, nz = dz / d, m = a.s.mass + b.s.mass, ka = b.s.mass / m, kb = a.s.mass / m, vn = (b.v.x - a.v.x) * nx + (b.v.z - a.v.z) * nz, k = Math.min(o, .05); a.p.x -= nx * k * ka; a.p.z -= nz * k * ka; b.p.x += nx * k * kb; b.p.z += nz * k * kb; if (vn < 0) { const J = -vn * 1.25; a.v.x -= nx * J * ka; a.v.z -= nz * J * ka; b.v.x += nx * J * kb; b.v.z += nz * J * kb; } } }
function trail(v) { const s = strokes; if (!v.grounded) { s.length = 0; return; } if (!s.length) { s[0] = v.p.x; s[1] = v.p.z; } else { const d = Math.hypot(v.p.x - s[0], v.p.z - s[1]); if (d > 1.5) { if (d < 12) hud.trail(s[0], s[1], v.p.x, v.p.z); s[0] = v.p.x; s[1] = v.p.z; } } }

/* ---------- cameras ---------- */
const headP = [0, 0, 0], headV = [0, 0, 0], eye0 = new THREE.Vector3(.36, .75, .1), UP = new THREE.Vector3(0, 1, 0), camUp = new THREE.Vector3(0, 1, 0); let gaze = 0;
let lowSide = 1, chase = null, shake = 0, roll = 0, swoop = null; const dir = new THREE.Vector3(), want = new THREE.Vector3(), look = new THREE.Vector3(), aim = new THREE.Vector3(), aim2 = new THREE.Vector3(), base = new THREE.Vector3(), keepPos = new THREE.Vector3();
function view(dt, v) {
  const tall = camera.aspect < 1, sp = v.speed, ease = k => chase ? 1 - Math.exp(-k * dt) : 1; let fov = 58, up = 0;
  if (S.mode === 'menu') { S.orbit += dt * .12; const r = tall ? 8.6 : innerHeight < 480 ? 11 : 6.4; want.set(Math.sin(S.orbit) * r, 1.5, Math.cos(S.orbit) * r).add(v.p); aim.copy(v.p); aim.y += tall ? -.2 : .15; camera.position.copy(want); look.copy(aim); fov = 42; chase = null; }
  else {
    dir.set(0, 0, 1).applyQuaternion(v.q); dir.y = 0; dir.normalize(); if (sp > 3 && v.v.dot(dir) > 0) { aim.copy(v.v).setY(0).normalize(); dir.lerp(aim, .62 * clamp((sp - 3) / 6, 0, 1)).normalize(); }   // follow travel, not the nose
    if (S.cam === 0) { const r = 5.7 + sp * .035 + (tall ? 1.4 : 0); want.copy(v.p).addScaledVector(dir, -r); want.y += 1.75 + (tall ? .5 : 0); aim.copy(v.p).addScaledVector(dir, 2.2); aim.y += .55; fov = 58 + clamp(sp, 0, 40) * .42; }
    else if (S.cam === 1) { want.copy(v.p).addScaledVector(dir, -2.4); { const s = lowSide += ((v.beta > .12 ? -1 : v.beta < -.12 ? 1 : Math.sign(lowSide) || 1) - lowSide) * Math.min(1, dt * 2.5); want.x += dir.z * 4.2 * s; want.z -= dir.x * 4.2 * s; } want.y += .35; aim.copy(v.p); aim.y -= .1; fov = 62; }
    else if (S.cam === 2) {
      // The driver's head: pushed by the car's accelerations, turned into the corner, fighting the bumps
      const e = models[0].eye || eye0, g = v.g, k = Math.min(1, dt * 60), step = (i, target, stiff, damp) => { headV[i] += ((target - headP[i]) * stiff - headV[i] * damp) * Math.min(dt, .033); headP[i] += headV[i] * Math.min(dt, .033); };
      step(0, clamp(-g.x * .0065, -.07, .07), 190, 17); step(1, clamp(-(g.y - 0) * .0035, -.05, .05), 260, 15); step(2, clamp(-g.z * .0075, -.09, .08), 170, 17);
      gaze += (clamp(v.steer * .55 + v.beta * .62, -.75, .75) - gaze) * Math.min(1, dt * 5);
      want.set(e.x + headP[0], e.y + headP[1], e.z + headP[2]).applyQuaternion(v.q).add(v.p); aim.set(e.x + headP[0] + Math.sin(gaze) * 12, e.y - .9 + headP[1] * 14, e.z + Math.cos(gaze) * 12).applyQuaternion(v.q).add(v.p); camUp.set(0, 1, 0).applyQuaternion(v.q).lerp(UP, .35).normalize(); fov = tall ? 66 : 68; }
    else { want.set(v.p.x, v.p.y + (tall ? 85 : 62), v.p.z - 14); aim.copy(v.p); fov = 52; }
    if (S.cam === 2) { camera.position.copy(want); look.copy(aim); } else { camera.position.lerp(want, ease(S.cam === 3 ? 4 : 7)); look.lerp(aim, ease(11)); if (S.cam !== 3) { const d = camera.position.distanceTo(v.p); if (d > 11) camera.position.lerpVectors(v.p, camera.position, 11 / d); } }
    if (intro > 0 && S.cam < 2) { intro = Math.max(0, intro - dt / 2.4); const k = intro * intro * (3 - 2 * intro), a = k * 2.5, dx = camera.position.x - v.p.x, dz = camera.position.z - v.p.z, cs = Math.cos(a), sn = Math.sin(a), s = 1 - .3 * k; want.set(v.p.x + (dx * cs - dz * sn) * s, lerp(camera.position.y, v.p.y + .35, k), v.p.z + (dx * sn + dz * cs) * s); swoop = want; } else swoop = null;
    roll += ((S.cam < 2 ? clamp(v.beta, -.8, .8) * .055 * clamp(sp / 15, 0, 1) : 0) - roll) * Math.min(1, dt * 3);
    chase = true; shake = Math.max(0, shake - dt * 2.2); const b = S.cam === 3 ? 0 : S.cam === 2 ? shake * .05 : (v.grounded ? sp * .0005 : 0) + shake * .12; up = b;
  }
  if (S.mode === 'menu' || S.cam < 2) { const h = rockHit(camera.position.x, camera.position.z, 1); if (h) { camera.position.x += h.nx * h.d; camera.position.z += h.nz * h.d; } const g = heightFast(camera.position.x, camera.position.z) + (S.cam === 1 ? .35 : .6); if (camera.position.y < g) camera.position.y = g; }
  const keep = swoop && keepPos.copy(camera.position); if (swoop) { camera.position.copy(swoop); camera.position.y = Math.max(camera.position.y, heightFast(swoop.x, swoop.z) + .4); look.copy(v.p); }
  const inside = S.mode === 'drive' && S.cam === 2; camera.up.copy(inside ? camUp : UP); const near = inside ? .04 : .12; if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  camera.lookAt(look); if (S.mode === 'drive') camera.rotateZ(roll); if (up) { camera.rotateX(Math.sin(time * 47) * up * .5); camera.rotateZ(Math.sin(time * 39 + 1) * up * .5); }
  fov = tall ? Math.min(82, fov * 1.22) : fov; if (Math.abs(camera.fov - fov) > .05) { camera.fov = lerp(camera.fov, fov, S.mode === 'menu' ? 1 : Math.min(1, dt * 5)); camera.updateProjectionMatrix(); }
  { const q = lens ? lens.uniforms : cine ? cine.fin.uniforms : null; if (q) { aim2.set(0, 0, -1).applyQuaternion(camera.quaternion); q.uTime.value = time % 100; q.uHit.value = shake; q.uHeat.value = S.cam === 3 && S.mode === 'drive' ? 0 : cine ? cine.heat ?? 0 : .5; q.uHorizon.value = .5 - Math.tan(Math.asin(clamp(aim2.y, -.99, .99))) / (2 * Math.tan(camera.fov * Math.PI / 360)); } }
  { const seat = S.mode === 'drive' && S.cam === 2; if (cine) { cine.fin.uniforms.uAoK.value = seat ? .4 : 1; cine.fin.uniforms.uShut.value = seat ? .28 : .5; } scene.environmentIntensity = TIMES[S.time].env * (seat ? S.time === 'moon' ? 2 : 1.35 : 1); }
  cine?.glow(props.glows || [], camera.position, S.time === 'moon', time);
  return keep;
}

/* ---------- loop ---------- */
const draw = () => composer ? composer.render() : cine ? cine.render(null) : renderer.render(scene, camera);
let last = 0, slow = 0, fast = 0, avg = 16, raised = 0; const top = ratio;
function loop(t) {
  requestAnimationFrame(loop); if (S.paused || lost || document.hidden) { last = t; return; }
  const ms = Math.min(200, t - last); last = t;
  // Trade sharpness for frame rate in a few steps. Resizing clears the picture, so it happens before drawing, never after.
  avg += (ms - avg) * .05;
  if (avg > 22 && ratio > .7) { if (++slow > 60) { ratio = Math.max(.7, ratio * (avg > 40 ? .75 : .87)); slow = 0; avg = 16; raised = 0; resize(); } }
  else { slow = 0; if (avg < 14 && raised < 1 && ratio < top && ++fast > 1200) { ratio = Math.min(top, ratio * 1.1); raised++; fast = 0; resize(); } }
  frame(ms / 1000, input(ms / 1000)); draw();
}
let lost = false; canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; hud.loading(0, 'The graphics were reset by your device. Reload the page to go on.'); });
load().then(() => {
  window.__game = { get cine() { return cine; }, THREE, renderer, scene, camera, get vehicles() { return vehicles; }, get models() { return models; }, get race() { return race; }, S, map, fx, hud, sound, step: frame, render: draw, pause: b => S.paused = b, setTime, setCar, start, handlers };
  if (!window.__still) requestAnimationFrame(t => { last = t; loop(t); });
}).catch(e => { console.error(e); hud?.loading(0, 'This device could not start the 3D view: ' + e.message); });
