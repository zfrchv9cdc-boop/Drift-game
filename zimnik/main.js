// Game engine: loading, loop, input, cameras, modes.
import { view as page, turnStyles, touchAt } from './turn.js';
import * as THREE from 'three';
import { setSeed, NOW, WATER, tarBand, wildBand, makeTextures, makeTerrain, makeSky, sunAt, heightFast, trackX, trackDir, stream as streamDist, lakesNear, siteAt, U, clamp, lerp, LITE, FAST, loadSkies, scatter, detail, Stream } from './world.js';
import { Weather, LABEL } from './weather.js';
import { SPECS } from './specs.js';
import { Vehicle, ruts, solids } from './physics.js';
import { SandMap, SandFX } from './sand.js';
import { buildJeep } from './jeep.js';
import { makeForest } from './forest.js';
import { makeSnowfall, makeRain } from './snow.js';
import { makeProps } from './props.js';
import { Sound } from './audio.js';
import { aiInput, DriftScore, Race, makeGates, lend } from './race.js';
import { Hud } from './hud.js';
import { Cine } from './cine.js';
import { Dirt } from './dirt.js';
import { Hazards } from './hazards.js';
import { Garage, BARS } from './garage.js';
import { Yard } from './yard.js';
import { makeWater } from './water.js';
import * as Tex from './textures.js';

setSeed((Math.random() * 2 ** 31) | 0);      // a new road every time the game is opened
const store = { get(k, d) { try { return localStorage.getItem('zimnik-' + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('zimnik-' + k, v); } catch {} } };
const quality = LITE ? 'low' : 'high';
const Q = { high: { res: 2048, win: 88, cells: 420, grains: 9000, dust: 420, shadow: 2048, log: 240000, q: 1, px: 1.75 }, low: { res: 1536, win: 64, cells: 250, grains: 4200, dust: 220, shadow: 1536, log: 110000, q: 0, px: 1.5 } }[quality];
const TICK = 1 / 240, keys = Object.keys(SPECS);
const S = { car: SPECS[store.get('car')] ? store.get('car') : 'kedr', hour: +store.get('hour', 9.2), flow: store.get('flow', '1') === '1', weather: store.get('weather', 'auto'), km: 0, quality, best: +store.get('best', 0) || 0, mode: 'menu', inGame: false, cam: +store.get('cam', 0) || 0, assist: store.get('assist', 'assisted'), blur: store.get('blur', 'on'), lamps: null, paused: false, orbit: .7 };
const garage = new Garage(store); let yard = null;
const canvas = document.getElementById('game');
let hazards = null, land = null, weather = null, rain = null, forest = null, flakes = null, water = null, cine = null, props, renderer, scene, camera, sky, light, head, terrain, map, fx, gates, composer, race = null, hud, vehicles = [], models = [];
const sound = new Sound(), score = new DriftScore(), cache = new Map();
const wait = () => new Promise(r => setTimeout(r, 16));

/* ---------- loading ---------- */
async function load() {
  hud = new Hud(handlers); turnStyles(); const step = async (f, t) => { hud.loading(f, t); await wait(); };
  await step(.08, 'Laying the land');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw Error('WebGL 2 is not available');
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  if (FAST) { const sm = renderer.shadowMap, was = sm.render; sm.render = (...a) => { const on = sm.autoUpdate || sm.needsUpdate; if (on) for (const m of models) m.cast?.(true); was.apply(sm, a); if (on) for (const m of models) m.cast?.(false); }; }
  scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0xffffff, .001); camera = new THREE.PerspectiveCamera(60, 1, .12, 6000);
  makeTextures(renderer); const url = f => new URL('./' + f, import.meta.url).href, small = Math.min(page.w, page.h) < 600;
  const pbrWait = Tex.loadGround(url('tex/ground.ktx2'), renderer, LITE).catch(e => console.warn('Ground textures unavailable', e)), skyWait = loadSkies(url);
  land = new Stream(renderer); land.light(U.uSun.value.set(.8, .3, .5)); await land.fill(trackX(0), 0, k => hud.loading(.08 + .27 * k, 'Laying the land'));
  terrain = makeTerrain(Q.cells); scene.add(sky = makeSky(), terrain); terrain.userData.follow(trackX(0), 0); await step(.4, 'Growing the forest'); forest = await makeForest(Q.q, url, renderer); scene.add(forest.group, flakes = makeSnowfall(quality === 'low' ? 8500 : 15000), rain = makeRain(quality === 'low' ? 2600 : 5000)); await step(.55, 'Building the villages');
  light = new THREE.DirectionalLight(0xffffff, 1); light.castShadow = true; light.shadow.mapSize.set(Q.shadow, Q.shadow); light.shadow.radius = .67; light.shadow.bias = -.0003; light.shadow.normalBias = .03;
  Object.assign(light.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 81 }); scene.add(light, light.target);
  head = new THREE.SpotLight('#ffe9c4', 0, 170, 1.1, 0, 2); scene.add(head, head.target);   // always present so shaders never recompile
  map = new SandMap(renderer, Q.res, Q.win, Q.log); fx = new SandFX(map, Q.grains, Q.dust); fx.dirt = new Dirt(renderer, Q.q ? 1024 : 768); scene.add(fx.group);
  gates = makeGates(); scene.add(gates.group);
  props = makeProps(Q.q); scene.add(props.group); finish(props.group);
  water = makeWater(quality === 'low', () => [fx.group, flakes, rain, map.mesh]); scene.add(water); water.ground = terrain; water.light = on => models.forEach((o, i) => on ? o.lod?.(200, true) : o.lod?.(camera.position.distanceTo(vehicles[i].p), i > 0)); hazards = new Hazards(forest, fx, sound); solids.sources.push((x, z) => forest.near(x, z), (x, z) => props.near(x, z));
  yard = new Yard(document.getElementById('yard'), garage, () => S.car, rebuild, on => hud.pad.show(!on && S.mode === 'drive'));
  await step(.7, 'Warming the engine'); setCar(S.car); await Promise.all([skyWait, pbrWait]); await step(.8, 'Setting the sun'); weather = new Weather({ hour: S.hour }); weather.flow = S.flow; weather.set(LABEL[S.weather] ? S.weather : 'auto', true); sites(0);
  cine = new Cine(renderer, scene, camera, light, head, quality === 'low'); if (!cine.ok) cine = null;
  if (quality === 'high' && !cine) await post(); else if (!cine) { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;background:radial-gradient(ellipse at 50% 52%,transparent 55%,rgba(20,6,2,.42) 100%)'; canvas.after(d); }   // phones: vignette without a render pass
  climate(0); lamps(NOW.night > .5); await land.fill(trackX(0), 0); for (let i = 0; i < 400; i++) forest.update(camera, U.uSun.value, 0);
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

let ratio = Math.min(devicePixelRatio || 1, Q.px), pace = 1;
function resize() { if (!renderer) return; const w = page.w, h = page.h; renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); composer?.setPixelRatio(ratio); composer?.setSize(w, h); if (cine && !composer) cine.setSize(w * ratio, h * ratio); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize);

/* ---------- cars, time, modes ---------- */
function modelOf(key) { let m = cache.get(key); if (!m) { m = buildJeep(SPECS[key]); cache.set(key, m); scene.add(m.root); } return m; }
function lineUp(list) { for (const m of cache.values()) m.root.visible = false; models = list.map(modelOf); models.forEach(m => m.root.visible = true); vehicles = list.map((k, i) => { const v = new Vehicle(i ? SPECS[k] : garage.build(k)); v.assist = i || S.assist === 'assisted' ? 1 : 0; return v; }); for (let i = 0; i < 3; i++) { U.uCar.value[i].set(9999, 9999, 0, 1); U.uCarY.value.setComponent(i, 99); } vehicles[0].bar = vehicles[0].barWant = garage.cars[S.car].bar; }
// a change in the garage reaches the car on the spot
function rebuild() { const v = vehicles[0]; v.s = garage.build(S.car); v.barWant = garage.cars[S.car].bar; sound.name = null; }
function setCar(key) { eyeing.turn = eyeing.lift = 0; fx.dirt.clear(); S.car = key; store.set('car', key); const o = vehicles[0], p = o ? [o.p.x, o.p.z, o.yaw()] : [trackX(0), 0, trackDir(0)]; if (race) return; lineUp([key]); vehicles[0].place(...p); settle(); }
function settle() { for (let i = 0; i < 200; i++) for (const v of vehicles) v.step(TICK, { steer: 0, throttle: 0, brake: 0, hand: true }); }
let night = null, mist = new THREE.Color();
function climate(dt) { weather.step(dt, { renderer, scene, sky, light }, land); fx.light({ sun: NOW.sun, sunI: NOW.sunI, hor: NOW.hor, zen: NOW.zen, env: NOW.env }); cine?.grade(NOW); const n = NOW.night > .5; if (n !== night) { night = n; lamps(n); }
  mist.copy(NOW.hor).multiplyScalar(NOW.env * (1 - .35 * U.uCloud.value)); flakes.u.uLight.value.copy(mist); rain.u.uLight.value.copy(mist); flakes.u.uAmt.value = Math.max(weather.snow, .025); flakes.visible = weather.snow > .02 || weather.rain < .05; rain.visible = weather.rain > .02; }
// where the next stretch of old tarmac and of wild forest lies
function bands(z) { const t = tarBand(Math.round((z - 900) / 1500)), d = wildBand(Math.round((z - 1650) / 1500)), deep = Math.abs(z - d[0]) < d[1] - 20; U.uTar.value.set(t[0], t[1]); U.uWild.value.set(d[0], d[1]); if (deep !== S.wild) { S.wild = deep; if (deep && S.mode === 'drive') hud.toast('Wild forest: hard ground ahead', 'info'); } }
// places come and go beside the endless track
const up = new Map(); function sites(z) { const c = Math.round(z / 420); for (const k of up.keys()) if (Math.abs(k - c) > 1) { props.release(k); up.delete(k); } for (let k = c - 1; k <= c + 1; k++) if (!up.has(k)) { up.set(k, 1); props.place(k, siteAt(k)); return; } }
// headlamps: 0 off, 1 dipped, 2 main beam. The bulbs warm up and cool down, they do not jump
function lamps(on) { S.lamps = on === true ? Math.max(1, S.beam || 1) : on | 0; if (S.lamps) S.beam = S.lamps; for (const m of cache.values()) m.lamps?.(S.lamps > 0); }
let beam = 0, bulb = 0, blinkT = 0, armed = false; const glowB = [0, 0];
function signals(dt, me) {
  const e = r => Math.min(1, dt * r); bulb += ((S.lamps ? 1 : 0) - bulb) * e(S.lamps ? 14 : 20); beam += ((S.lamps === 2 ? 1 : 0) - beam) * e(16); head.intensity = bulb < .004 ? 0 : bulb * lerp(7600, 15000, beam); head.penumbra = beam; head.color.setRGB(1, .60 + .23 * bulb, .28 + .38 * bulb);
  // indicators: a relay at about 85 beats a minute, cancelled by the steering wheel coming back after the turn
  const b = S.blink || 0; if (b) { const t = blinkT; blinkT += dt; const on = blinkT % .7 < .37; if (on !== (t % .7 < .37) || !t) sound.tick?.(on || !t); if (b !== 2) { const k = me.steer / Math.max(.08, me.lockNow) * -b; if (k > .3) armed = true; else if (armed && k < .08) blink(0); } } else blinkT = 0;
  const lit = b && blinkT % .7 < .37 ? 1 : 0; [-1, 1].forEach((d, i) => { const v = lit && (b === 2 || b === d) ? 1 : 0; glowB[i] += (v - glowB[i]) * e(v ? 26 : 17); });
  vehicles.forEach((v, i) => { const u = models[i].u, L = u.uLamp.value; L.x = i ? (S.lamps ? 1 : 0) : Math.max(S.side ? .3 : 0, bulb * (1 + .6 * beam)); L.y += ((v.braking && S.mode === 'drive' ? 1 : 0) - L.y) * e(22); L.z = i ? 0 : glowB[0]; L.w = i ? 0 : glowB[1]; u.uRev.value += ((v.rev ? 1 : 0) - u.uRev.value) * e(18); });
  const L = models[0].u.uLamp.value, dark = 1.1; U.uGlowC.value.set((.05 * Math.min(1, L.x) + .40 * L.y) * dark, L.z * .7, L.w * .7, models[0].u.uRev.value * .8);
}
function blink(d) { S.blink = S.blink === d ? 0 : d; armed = false; blinkT = 0; }
// the gear lever: R, N and D, or + and - to pick gears yourself; D hands the gears back to the box
function shift(to) { const v = vehicles[0]; if (!v || S.mode !== 'drive') return; const f = v.v.x * Math.sin(v.yaw()) + v.v.z * Math.cos(v.yaw());
  v.park = false;
  if (to === 'R') { if (f > 1.6) return hud.toast('Stop before reverse', 'bad'); v.sel = -1; v.manual = false; } else if (to === 'P') { if (Math.abs(f) > 1.6) return hud.toast('Stop before park', 'bad'); v.sel = 0; v.park = true; return; } else if (to === 'N') { v.sel = 0; }
  else if (f < -1.6) return hud.toast('Stop first', 'bad'); else if (to === 'D') { v.sel = 1; v.manual = false; v.auto = false; }
  else { const up = to === '+'; if (v.sel < 1) { v.sel = 1; v.manual = true; v.gear = 0; return; } v.manual = true; const g = v.gear + (up ? 1 : -1); if (g < 0 || g > 4 || v.rev) return; const rpm = v.speed / v.s.R * 9.55 * v.s.final * (v.low ? 2.6 : 1) * [3.6, 2.2, 1.5, 1.12, .88][g]; if (!up && rpm > v.s.red * 1.02) return hud.toast('Too fast for that gear', 'bad'); v.gear = g; v.shift = .2; }
  sound.start(); }
function toMenu(inGame) { S.mode = 'menu'; S.inGame = inGame; store.set('hour', S.hour = weather ? weather.hour : S.hour); hud.showMenu({ car: S.car, hour: S.hour, flow: S.flow, weather: S.weather, quality, inGame, best: S.best, assist: S.assist, blur: S.blur }); }
function start(mode) {
  sound.start(); score.reset(); strokes = []; held.clear();
  if (mode === 'race') { const o0 = vehicles[0].p.clone(); map.clear(); ruts.clear(); hud.clearTrail(); lineUp([S.car, ...keys.filter(k => k !== S.car)]); race = new Race(vehicles, o0.z, 3000); race.grid(); gates.set(race); settle(); }
  else { const r = race; race = null; gates.set(null); if (r) { const v = vehicles[0], p = [v.p.x, v.p.z, v.yaw()]; lineUp([S.car]); vehicles[0].place(...p); } }
  S.mode = 'drive'; S.inGame = true; chase = null; intro = 1; hud.hideMenu();
}
const handlers = {
  onCar: k => { if (race) { race = null; gates.set(null); } setCar(k); S.inGame = false; }, onHour(h) { S.hour = weather.hour = h; weather.envT = 0; store.set('hour', h); }, onFlow(f) { S.flow = weather.flow = f; store.set('flow', f ? '1' : '0'); }, onWeather(k) { S.weather = k; store.set('weather', k); weather.set(k, true); }, onPlay: start,
  onResume() { sound.start(); S.mode = 'drive'; hud.hideMenu(); }, onMenu() { S.mode === 'drive' ? toMenu(true) : S.inGame && handlers.onResume(); },
  onReset() { const v = vehicles[0]; if (!v || S.mode !== 'drive') return; v.wear = 0; v.temp = Math.min(v.temp, 90); let { x, z } = v.p, yaw = v.yaw(); if (race || v.drown > 1 || v.flip > 1 || Math.abs(x - trackX(z)) > 60) { x = trackX(z); yaw = trackDir(z) + (Math.cos(yaw - trackDir(z)) < 0 && !race ? Math.PI : 0); } v.place(x, z, yaw); chase = null; },
  onCamera() { S.cam = (S.cam + 1) % 4; store.set('cam', S.cam); chase = null; hud.toast(['Chase camera', 'Low camera', 'Driver\'s seat', 'Trail from above'][S.cam], 'info'); },
  onTyres() { const v = vehicles[0], i = (BARS.indexOf(v.barWant) + 1) % 3; garage.set(S.car, 'bar', v.barWant = BARS[i]); sound.hiss1?.(BARS[i] < v.bar); hud.toast(['Hard tyres: roll easily on firm road', 'Trail pressure', 'Soft tyres: float on snow and mud'][i], 'info'); }, onGarage() { yard.show(); },
  onMute() { sound.start(); sound.setMuted(!sound.muted); return sound.muted; }, onBlur(b) { S.blur = b; store.set('blur', b); }, onQuality(q) { if (q !== quality) { store.set('quality', q); location.reload(); } }, onShift: shift, onSide() { S.side = !S.side; hud.toast(S.side ? 'Position lamps on' : 'Position lamps off', 'info'); }, onBlink: blink, onLights() { lamps((S.lamps + 1) % 3); hud.toast(['Headlights off', 'Dipped beam', 'Main beam'][S.lamps], 'info'); }, onLow() { const v = vehicles[0]; if (!v) return; v.lowWant = !v.lowWant; if (v.speed > (v.low ? 4.5 : 1.9) && v.lowWant !== v.low) hud.toast(v.lowWant ? 'Slow to a crawl for 4L' : 'Slow down for 4H', 'info'); }, onLock() { const v = vehicles[0]; if (!v) return; v.lockWant = !v.lockWant; if (v.lockWant && v.speed > 6) hud.toast('Slow below 20 km/h to lock', 'info'); }, onAssist(a) { S.assist = a; store.set('assist', a); if (vehicles[0]) vehicles[0].assist = a === 'assisted' ? 1 : 0; }, onClear() { map.clear(); ruts.clear(); hud.clearTrail(); },
};

/* ---------- input ---------- */
const held = new Set(); let kSteer = 0, padWas = 0;
const typing = e => e.target.closest?.('button,input,select,a') && (e.code === 'Space' || e.code === 'Enter');
addEventListener('keydown', e => { if (typing(e) && S.mode !== 'drive') return; if (S.mode === 'drive' && /Arrow|Space/.test(e.code)) e.preventDefault(); if (e.repeat) return; held.add(e.code); if (S.mode === 'drive') { if (e.code === 'KeyC') handlers.onCamera(); if (e.code === 'KeyR') handlers.onReset(); if (e.code === 'KeyH') handlers.onLights(); if (e.code === 'KeyE') shift('+'); if (e.code === 'KeyQ') shift('-'); if (e.code === 'KeyG') shift('D'); if (e.code === 'KeyN') shift('N'); if (e.code === 'KeyP') shift('P'); if (e.code === 'Comma') blink(-1); if (e.code === 'Period') blink(1); if (e.code === 'Slash') blink(2); if (e.code === 'KeyL') handlers.onLow(); if (e.code === 'KeyK') handlers.onLock(); if (e.code === 'KeyT') handlers.onTyres(); if (e.code === 'KeyB') yard.open ? yard.close() : yard.show(); } if (e.code === 'KeyM') handlers.onMute(); if (e.code === 'Escape') yard?.open ? yard.close() : handlers.onMenu(); });
addEventListener('keyup', e => held.delete(e.code)); addEventListener('blur', () => held.clear());
const on = (...c) => c.some(k => held.has(k)) ? 1 : 0;
function input(dt) {
  const want = on('ArrowLeft', 'KeyA') - on('ArrowRight', 'KeyD'), rate = want === 0 ? 6.5 : Math.sign(want) !== Math.sign(kSteer) ? 8 : 3.4; kSteer += clamp(want - kSteer, -rate * dt, rate * dt);
  const t = hud.touch || {}, o = { steer: kSteer + (t.steer || 0), throttle: Math.max(on('ArrowUp', 'KeyW'), t.throttle || 0), brake: Math.max(on('ArrowDown', 'KeyS'), t.brake || 0), hand: !!(on('Space') || t.hand) };
  const g = navigator.getGamepads?.().find?.(Boolean); if (g) { const x = g.axes[0] || 0, b = i => g.buttons[i]?.value || 0; if (Math.abs(x) > .1) o.steer -= Math.sign(x) * ((Math.abs(x) - .1) / .9) ** 1.4; o.throttle = Math.max(o.throttle, b(7)); o.brake = Math.max(o.brake, b(6)); o.hand ||= b(0) > .5 || b(5) > .5; const now = (b(3) > .5) | (b(1) > .5) << 1 | (b(9) > .5) << 2, hit = now & ~padWas; padWas = now; if (hit & 1) handlers.onCamera(); if (hit & 2) handlers.onReset(); if (hit & 4) handlers.onMenu(); }
  o.steer = clamp(o.steer, -1, 1); o.free = want === 0 && Math.abs(o.steer) < .04 && t.free !== false; return o;
}

// the engine tells you before it gives up: steam from the bonnet when it boils, a warning when it has taken too many knocks
const told = {}; function strain(dt, v, drive) {
  const say = (k, on, off, text) => { if (on && !told[k]) { told[k] = true; if (drive) hud.toast(text, 'bad'); } else if (off) told[k] = false; };
  say('hot', v.temp > 108, v.temp < 98, 'Engine is boiling: ease off'); say('worn', v.wear > .45, v.wear < .3, 'Engine is damaged: Reset repairs it');
  const nose = 2 * (v.q.y * v.q.z - v.q.w * v.q.x); told.t = nose > .2 && v.speed < 1.4 && v.fill > .5 && !v.low && !v.rev ? (told.t || 0) + dt : 0; say('steep', told.t > 1, nose < .1, 'Too steep for high gear: press 4L');
  const k = Math.max((v.temp - 105) / 8, v.wear - .4); if (k > 0 && Math.random() < dt * 22 * Math.min(1, k)) { const y = v.yaw(); fx.d.add(v.p.x + Math.sin(y) * 1.5, v.p.y + .45, v.p.z + Math.cos(y) * 1.5, v.v.x * .6, .9, v.v.z * .6, .16, 1.5, 0, .7); }
}
/* ---------- one frame of simulation ---------- */
const gearName = v => v.park ? 'P' : v.sel === 0 ? 'N' : v.rev ? 'R' : v.gear + 1;
const turn = new THREE.Quaternion(), GROUND = ['Deep snow', 'Mud', 'Ice', 'Packed trail', 'Water', 'Forest floor', 'Tarmac', 'Peat'];
const safe = new THREE.Vector3(); let slowmo = 0, airT = 0, intro = 0, rumbleT = 0;
function rumble(strong, weak, ms) { if (time < rumbleT) return; rumbleT = time + ms / 1000; const g = navigator.getGamepads?.().find?.(Boolean); g?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => {}); }
let acc = 0, tick = 0, time = 0, strokes = [], dirt = 0; const HOLD = { steer: 0, throttle: 0, brake: 0, hand: true };
function frame(dt, inp) {
  if (S.mode === 'drive') hud.pad?.follow?.(dt, (vehicles[0].steer + vehicles[0].kick * 1.6) / Math.max(.08, vehicles[0].lockNow || .6), vehicles[0].speed, inp);
  if (yard?.open) inp = null;
  dt = Math.min(dt, .12); time += dt;      // slow frames must not become slow motion
  if (slowmo > 0) { slowmo -= dt; dt *= .35; } const drive = S.mode === 'drive', me = vehicles[0];
  if (drive || !S.inGame) {
    if (drive && inp && S.assist === 'assisted' && !inp.hand) inp = { ...inp, steer: lend(me, inp.steer, !inp.free) };
    const ai = vehicles.map((v, i) => !drive || race?.state === 'countdown' ? HOLD : i || race?.state === 'done' ? aiInput(v, dt) : inp || HOLD); let hit = 0;
    acc += dt; while (acc >= TICK) { acc -= TICK; tick++; vehicles.forEach((v, i) => { v.step(TICK, ai[i]); if (!i) hit = Math.max(hit, v.hit); if (tick & 1) fx.wheels(v, TICK * 2, i ? .4 : 1); }); bump(); }
    vehicles.forEach((v, i) => { if (!Number.isFinite(v.p.x + v.p.y + v.speed + v.we)) { vehicles[i] = Object.assign(new Vehicle(v.s), { assist: v.assist }); const z = safe.z; vehicles[i].place(trackX(z), z, trackDir(z)); if (race) { race = null; gates.set(null); } } });
    safe.copy(vehicles[0].p); S.km += me.speed * dt / 1000;
    if (hit > 1.5) { sound.hit(hit); shake = Math.min(1, hit / 10); rumble(1, .6, 180); if (hit > 9 && drive) slowmo = .4; } if (me.flip > 1.8 || me.drown > 2.5) { if (me.drown > 2.5) hud.toast('Engine drowned', 'bad'); handlers.onReset(); }
    if (me.grounded) { if (airT > .3) { shake = Math.max(shake, Math.min(.8, airT * .8)); rumble(.8, .3, 160); } airT = 0; } else airT += dt;
    if (drive && score.active) rumble(.08, .22, 90);
    if (drive) { me.hit = hit; score.update(me, dt); for (const e of score.events.splice(0)) if (e.type === 'bank') { hud.toast(`+${Math.round(e.points).toLocaleString('en')}`, 'good'); if (score.best > S.best) { S.best = Math.round(score.best); store.set('best', S.best); } } else if (e.type === 'lost') hud.toast('Drift lost', 'bad'); }
    if (race) { race.update(dt); for (const e of race.events.splice(0)) { if (e.type === 'count') sound.beep(false); if (e.type === 'go') { sound.beep(true); } if (e.type === 'finish') hud.results({ place: e.place, n: vehicles.length, time: e.time, drift: Math.round(score.total) }); } }
    trail(me); dirt = Math.min(1, dirt + me.speed * dt / 4500); sound.inside(S.cam === 2 && drive); sound.update(me, dt);
    fx.body = me; fx.dirt.follow(me); if (me.surface === 4) fx.dirt.wash(clamp(WATER - me.p.y + me.s.com + .18 + Math.min(.6, me.speed * .06), 0, 1.7), Math.min(.12, dt * (1 + me.speed * .4))); if (weather.rain > .2) fx.dirt.wash(0, 0, weather.rain * .004); fx.update(dt, me.p.x, me.p.z); fx.dirt.update(dt); models[0].u.jSplat.value = fx.dirt.rt.texture;
  } else if (sound.ctx) sound.update({ s: me.s, rpm: 900, load: 0, speed: 0, grounded: 4, wheels: [] }, dt);
  // brakes ridden down a long hill smoke and fade
  if (me.heat > .6) { if (!S.hot) { S.hot = true; if (drive) hud.toast(me.low ? 'Brakes are hot' : 'Brakes are hot: use 4L', 'bad'); } if (Math.random() < dt * 14 * (me.heat - .5)) { const w = me.wheels[Math.random() < .5 ? 0 : 1]; if (w.on) fx.d.add(w.c.x, w.c.y + .35, w.c.z, me.v.x * .5, .5, me.v.z * .5, .10, 1.4, 0, .5); } } else if (me.heat < .35) S.hot = false;
  if (hazards) { const k = hazards.update(me, dt, !!race || !drive); if (k > .1) navigator.vibrate?.(Math.round(40 + 60 * k)); }
  strain(dt, me, drive);
  signals(dt, me); if (me.clunk) { me.clunk = 0; if (drive) { sound.clunk?.(); hud.toast(me.low !== S.was4 ? me.low ? 'Low range in' : 'High range' : me.lock ? 'Differentials locked' : 'Differentials open', 'info'); } S.was4 = me.low; }
  climate(dt); land.update(me.p.x, me.p.z); terrain.userData.follow(me.p.x, me.p.z); water.follow(me.p.x, me.p.z); ruts.follow(me.p.x, me.p.z); sites(me.p.z); bands(me.p.z); ambience(dt, me); chimneys(dt, me);
  U.uTime.value = time; vehicles.forEach((v, i) => { const y = v.yaw(); models[i].lod?.(camera.position.distanceTo(v.p), i > 0); models[i].pose(v); U.uCar.value[i].set(v.p.x, v.p.z, Math.sin(y), Math.cos(y)); U.uCarY.value.setComponent(i, v.p.y - v.s.com); models[i].u.uLit.value = lerp(models[i].u.uLit.value, sunAt(v.p.x, v.p.z), Math.min(1, dt * 10)); { const u = models[i].u, f = Math.min(v.speed, 12) * dt; if (v.surface === 1) u.uDirt.value = Math.min(1, u.uDirt.value + f * (i ? .0022 : .0009)); if (v.surface === 4) { u.uWet.value = 1; u.uDirt.value = Math.max(.1, u.uDirt.value - f * .004); } else u.uWet.value = Math.max(.12 + .7 * weather.wet, u.uWet.value - dt * .02); u.uSnow.value = clamp(u.uSnow.value + (v.surface === 0 ? f * .0016 : 0) + dt * (.0008 + .012 * weather.snow - .03 * weather.rain) - v.speed * dt * .0004, 0, 1); } });
  models[0].dash?.(S.mode === 'drive' && S.cam === 2, Math.round(me.speed * 3.6), gearName(me), me.rpm); if (models[0].gauge) { models[0].gauge.bl = glowB[0]; models[0].gauge.br = glowB[1]; } props.update(time, U.uSun.value, night, me.p); { const v = S.mode === 'drive' ? me.v : aim2.set(0, 0, 0); flakes.u.uVel.value.copy(v); rain.u.uVel.value.copy(v); } gates.update(time);
  const st = terrain.userData.step; U.uGrid.value.set(Math.round(me.p.x / st) * st, Math.round(me.p.z / st) * st);
  light.position.copy(me.p).addScaledVector(U.uSun.value, 40); light.target.position.copy(me.p); light.target.updateMatrixWorld();
  if (head.intensity) { head.position.set(0, 1.04 - me.s.com, me.s.len / 2 + .05).applyQuaternion(me.q).add(me.p); head.target.position.set(0, 1.04 - me.s.com, 20).applyQuaternion(me.q).add(me.p); head.target.updateMatrixWorld(); }
  if (swoop) camera.position.copy(base); const k = view(dt, me); air(dt, me); if (k) base.copy(k); forest.update(camera, U.uSun.value, dt); if (drive) hud.update({ trip: me, low: me.low, lock: me.lock, lowWait: me.lowWant !== me.low, lockWait: me.lockWant !== me.lock, sel: me.park ? 'P' : me.rev ? 'R' : me.sel === 0 ? 'N' : me.manual ? 'M' : 'D', blink: S.blink || 0, blinkOn: glowB[0] + glowB[1] > .4, lamps: S.lamps, side: !!S.side, red: me.s.red, sink: Math.max(...me.wheels.map(w => w.sink)) / .34, cockpit: S.cam === 2 && !!models[0].dash, assist: S.assist, surface: GROUND[me.surface], kmh: Math.round(me.speed * 3.6), gear: gearName(me), rpm: me.rpm, drift: score, race: race && { state: race.state, count: race.count, time: race.time, place: race.place, n: vehicles.length, left: race.left }, km: S.km, weather: LABEL[weather.kind], hour: weather.hour, x: me.p.x, z: me.p.z, yaw: me.yaw(), rivals: vehicles.slice(1).map(v => ({ x: v.p.x, z: v.p.z })) });
}
// where the sounds of the forest are, seen from the driver
let smokeT = 0; function chimneys(dt, me) { if ((smokeT -= dt) > 0) return; smokeT = .22; let n = 0; for (const s of props.smokes || []) { if (n > 2 || Math.hypot(s.x - me.p.x, s.z - me.p.z) > 130) continue; n++; fx.d.add(s.x, s.y, s.z, 0, .9, 0, .22, 5 + Math.random() * 3, 0, .55); } }
let ambT = 0; const amb = { water: 0, wpan: 0, forest: 1, yaw: 0, night: 0 }; function ambience(dt, me) { if ((ambT -= dt) < 0) { ambT = .4; let best = 1e9, bx = 0, bz = 0; for (let a = 0; a < 8; a++) for (const r of [0, 14, 30]) { const x = me.p.x + Math.cos(a * .785) * r, z = me.p.z + Math.sin(a * .785) * r, d = streamDist(x, z) + r; if (d < best) { best = d; bx = Math.cos(a * .785); bz = Math.sin(a * .785); } } amb.water = clamp(1 - best / 55, 0, 1); amb.bx = bx; amb.bz = bz; }
  camera.getWorldDirection(aim2); amb.yaw = Math.atan2(aim2.x, aim2.z); amb.wpan = clamp(amb.bz * aim2.x - amb.bx * aim2.z, -1, 1); sound.nature?.({ ...amb, night: NOW.night, wind: weather.wind, gust: weather.gust, snow: weather.snow, rain: weather.rain, cabin: S.cam === 2 && S.mode === 'drive', speed: me.speed }, dt); }
// tell the picture pipeline how each car and wheel moved, and how much dust the player is raising
const seen = new Set();
function air(dt, me) {
  if (water) { water.wake.set(0, 0, 0); vehicles.forEach((v, i) => { if (v.surface === 4) water.wake.setComponent(i, Math.min(1.4, .05 + v.speed * .12)); }); }
  if (!cine) return; const cars = vehicles.map((v, i) => { const o = models[i].root; o.updateMatrixWorld(); const known = seen.has(o); return { matrix: o.matrixWorld, known, hx: 1.18, y0: .06 - v.s.com, y1: 1.75, hz: v.s.len / 2 + .3 }; }); seen.clear(); for (const m of models) seen.add(m.root);
  let slip = 0; for (const w of me.wheels) if (w.on) slip += Math.min(12, w.slip) / 48; const road = me.surface === 0 ? 1 : me.surface === 2 ? .5 : .2;
  cine.puff.x = me.p.x - me.v.x * .12; cine.puff.y = me.p.y + .5; cine.puff.z = me.p.z - me.v.z * .12;
  cine.update(dt, cars, me.wheels.map((w, i) => { const h = models[0].wheels[i].hub.position; return { x: h.x, y: h.y, z: h.z, turn: w.om * dt }; }), me.s.R, me.s.tw, S.mode === 'drive' ? Math.min(1, slip * 1.6 + me.speed * .012) * road : 0, night);
}
function bump() { for (let i = 0; i < vehicles.length; i++) for (let j = i + 1; j < vehicles.length; j++) { const a = vehicles[i], b = vehicles[j], dx = b.p.x - a.p.x, dz = b.p.z - a.p.z, d = Math.hypot(dx, dz) || 1, o = 2.6 - d; if (o <= 0 || Math.abs(a.p.y - b.p.y) > 1.6) continue; const nx = dx / d, nz = dz / d, m = a.s.mass + b.s.mass, ka = b.s.mass / m, kb = a.s.mass / m, vn = (b.v.x - a.v.x) * nx + (b.v.z - a.v.z) * nz, k = Math.min(o, .05); a.p.x -= nx * k * ka; a.p.z -= nz * k * ka; b.p.x += nx * k * kb; b.p.z += nz * k * kb; if (vn < 0) { const J = -vn * 1.25; a.v.x -= nx * J * ka; a.v.z -= nz * J * ka; b.v.x += nx * J * kb; b.v.z += nz * J * kb; } } }
function trail(v) { const s = strokes; if (!v.grounded) { s.length = 0; return; } if (!s.length) { s[0] = v.p.x; s[1] = v.p.z; } else { const d = Math.hypot(v.p.x - s[0], v.p.z - s[1]); if (d > 1.5) { if (d < 12) hud.trail(s[0], s[1], v.p.x, v.p.z); s[0] = v.p.x; s[1] = v.p.z; } } }

/* ---------- cameras ---------- */
const eyeing = { yaw: 0, y: 0, turn: 0, lift: 0, zoom: clamp(+store.get('zoom', 1) || 1, .7, 2), held: false, rest: 9 };
{ const pts = new Map(); let gap = 0; const spot = e => { const q = touchAt(e); return [q.x, q.y]; }, apart = () => { const [a, b] = [...pts.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  canvas.addEventListener('pointerdown', e => { if (S.mode !== 'drive' || S.cam !== 0) return; pts.set(e.pointerId, spot(e)); try { canvas.setPointerCapture(e.pointerId); } catch { /* gone already */ } eyeing.held = true; if (pts.size === 2) gap = apart(); });
  canvas.addEventListener('pointermove', e => { const o = pts.get(e.pointerId); if (!o) return; const n = spot(e); pts.set(e.pointerId, n); if (pts.size > 1) { const g = apart(); if (gap > 0) eyeing.zoom = clamp(eyeing.zoom * gap / Math.max(g, 1), .7, 2); gap = g; return; }
    const k = 3.6 / Math.min(page.w, page.h * 1.6); eyeing.turn -= (n[0] - o[0]) * k; eyeing.turn -= Math.round(eyeing.turn / 6.28319) * 6.28319; eyeing.lift = clamp(eyeing.lift + (n[1] - o[1]) * k * .7, -.36, .85); });
  const off = e => { if (!pts.delete(e.pointerId)) return; gap = 0; eyeing.held = pts.size > 0; eyeing.rest = 0; store.set('zoom', eyeing.zoom.toFixed(2)); }; for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, off);
  canvas.addEventListener('wheel', e => { if (S.mode === 'drive' && S.cam === 0) { eyeing.zoom = clamp(eyeing.zoom * Math.exp(e.deltaY * .001), .7, 2); store.set('zoom', eyeing.zoom.toFixed(2)); e.preventDefault(); } }, { passive: false }); }
const headP = [0, 0, 0], headV = [0, 0, 0], eye0 = new THREE.Vector3(.36, .75, .1), UP = new THREE.Vector3(0, 1, 0), camUp = new THREE.Vector3(0, 1, 0); let gaze = 0;
let lowSide = 1, chase = null, shake = 0, roll = 0, swoop = null; const dir = new THREE.Vector3(), want = new THREE.Vector3(), look = new THREE.Vector3(), aim = new THREE.Vector3(), aim2 = new THREE.Vector3(), base = new THREE.Vector3(), keepPos = new THREE.Vector3();
function view(dt, v) {
  const tall = camera.aspect < 1, sp = v.speed, ease = k => chase ? 1 - Math.exp(-k * dt) : 1; let fov = 58, up = 0;
  if (S.mode === 'menu') { S.orbit += dt * .12; const r = tall ? 8.6 : page.h < 480 ? 11 : 6.4; want.set(Math.sin(S.orbit) * r, 1.5, Math.cos(S.orbit) * r).add(v.p); aim.copy(v.p); aim.y += tall ? -.2 : .15; camera.position.copy(want); look.copy(aim); fov = 42; chase = null; }
  else {
    dir.set(0, 0, 1).applyQuaternion(v.q); dir.y = 0; dir.normalize(); if (sp > 3 && v.v.dot(dir) > 0) { aim.copy(v.v).setY(0).normalize(); dir.lerp(aim, .62 * clamp((sp - 3) / 6, 0, 1)).normalize(); }   // follow travel, not the nose
    if (S.cam === 0) {
      // The chase camera is bolted to the car: it never trails behind. Only its heading turns, quickly, and it leads into the bend. Drag to look around, pinch to zoom.
      const gx = Math.atan2(dir.x, dir.z), k = chase ? 1 - Math.exp(-dt * 11) : 1; let want0 = gx + clamp(v.w.y, -1.4, 1.4) * .10; let d0 = want0 - eyeing.yaw; d0 -= Math.round(d0 / 6.28319) * 6.28319; eyeing.yaw += d0 * k;
      const ky = chase ? 1 - Math.exp(-dt * 13) : 1; eyeing.y += (v.p.y - eyeing.y) * ky;      // small bumps stay in the car, not in the picture
      if (!eyeing.held && (eyeing.rest += dt) > 1.6 && sp > 1.5) { const b = Math.exp(-dt * 3.2); eyeing.turn *= b; eyeing.lift *= b; }
      const a = eyeing.yaw + eyeing.turn, r = (6.1 + clamp(v.g.z, -8, 6) * .022 + (tall ? 1.4 : 0)) * eyeing.zoom, tip = clamp(.40 + eyeing.lift, .04, 1.25), sx = Math.sin(a), sz = Math.cos(a), away = clamp(1 - Math.abs(eyeing.turn) * .9, 0, 1) * clamp(1 - Math.abs(eyeing.lift) * 1.2, 0, 1), base0 = eyeing.y + .35;
      want.set(v.p.x - sx * r * Math.cos(tip), base0 + r * Math.sin(tip) + (tall ? .5 : 0), v.p.z - sz * r * Math.cos(tip)); aim.set(v.p.x + sx * 2.6 * away, base0 + .22, v.p.z + sz * 2.6 * away); fov = 58 + clamp(sp, 0, 40) * .38; }
    else if (S.cam === 1) { want.copy(v.p).addScaledVector(dir, -2.4); { const s = lowSide += ((v.beta > .12 ? -1 : v.beta < -.12 ? 1 : Math.sign(lowSide) || 1) - lowSide) * Math.min(1, dt * 2.5); want.x += dir.z * 4.2 * s; want.z -= dir.x * 4.2 * s; } want.y += .35; aim.copy(v.p); aim.y -= .1; fov = 62; }
    else if (S.cam === 2) {
      // The driver's head: pushed by the car's accelerations, turned into the corner, fighting the bumps
      const e = models[0].eye || eye0, g = v.g, k = Math.min(1, dt * 60), step = (i, target, stiff, damp) => { headV[i] += ((target - headP[i]) * stiff - headV[i] * damp) * Math.min(dt, .033); headP[i] += headV[i] * Math.min(dt, .033); };
      step(0, clamp(-g.x * .0065, -.07, .07), 190, 17); step(1, clamp(-(g.y - 0) * .0035, -.05, .05), 260, 15); step(2, clamp(-g.z * .0075, -.09, .08), 170, 17);
      gaze += (clamp(v.steer * .55 + v.beta * .62, -.75, .75) - gaze) * Math.min(1, dt * 5);
      want.set(e.x + headP[0], e.y + headP[1], e.z + headP[2]).applyQuaternion(v.q).add(v.p); aim.set(e.x + headP[0] + Math.sin(gaze) * 12, e.y - .9 + headP[1] * 14, e.z + Math.cos(gaze) * 12).applyQuaternion(v.q).add(v.p); camUp.set(0, 1, 0).applyQuaternion(v.q).lerp(UP, .35).normalize(); fov = tall ? 66 : 68; }
    else { want.set(v.p.x, v.p.y + (tall ? 85 : 62), v.p.z - 14); aim.copy(v.p); fov = 52; }
    if (S.cam === 2 || S.cam === 0) { camera.position.copy(want); look.copy(aim); } else { camera.position.lerp(want, ease(S.cam === 3 ? 8 : 14)); look.lerp(aim, ease(18)); if (S.cam !== 3) { const d = camera.position.distanceTo(v.p); if (d > 11) camera.position.lerpVectors(v.p, camera.position, 11 / d); } }
    if (intro > 0 && S.cam < 2) { intro = Math.max(0, intro - dt / 2.4); const k = intro * intro * (3 - 2 * intro), a = k * 2.5, dx = camera.position.x - v.p.x, dz = camera.position.z - v.p.z, cs = Math.cos(a), sn = Math.sin(a), s = 1 - .3 * k; want.set(v.p.x + (dx * cs - dz * sn) * s, lerp(camera.position.y, v.p.y + .35, k), v.p.z + (dx * sn + dz * cs) * s); swoop = want; } else swoop = null;
    let rough = 0; for (const w of v.wheels) if (w.on) rough += Math.abs(w.vh); rough = Math.min(1, rough * .16);      // what the wheels go through reaches the picture
    roll += ((S.cam === 1 ? clamp(v.beta, -.8, .8) * .055 * clamp(sp / 15, 0, 1) : 0) - roll) * Math.min(1, dt * 3);
    chase = true; shake = Math.max(0, shake - dt * 2.2); const b = S.cam === 3 ? 0 : S.cam === 0 ? shake * .06 : S.cam === 2 ? shake * .05 : (v.grounded ? sp * .0004 + rough * .009 * clamp(sp / 8, 0, 1) : 0) + shake * .12; up = b;
  }
  if (S.mode === 'menu' || S.cam < 2) { const g = heightFast(camera.position.x, camera.position.z) + (S.cam === 1 ? .35 : .6); if (camera.position.y < g) camera.position.y = g; }
  const keep = swoop && keepPos.copy(camera.position); if (swoop) { camera.position.copy(swoop); camera.position.y = Math.max(camera.position.y, heightFast(swoop.x, swoop.z) + .4); look.copy(v.p); }
  const inside = S.mode === 'drive' && S.cam === 2; camera.up.copy(inside ? camUp : UP); const near = inside ? .04 : .12; if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  camera.lookAt(look); if (S.mode === 'drive') camera.rotateZ(roll); if (up) { camera.rotateX(Math.sin(time * 47) * up * .5); camera.rotateZ(Math.sin(time * 39 + 1) * up * .5); }
  fov = tall ? Math.min(82, fov * 1.22) : fov; if (Math.abs(camera.fov - fov) > .05) { camera.fov = lerp(camera.fov, fov, S.mode === 'menu' ? 1 : Math.min(1, dt * 5)); camera.updateProjectionMatrix(); }
  { const q = lens ? lens.uniforms : cine ? cine.fin.uniforms : null; if (q) { aim2.set(0, 0, -1).applyQuaternion(camera.quaternion); q.uTime.value = time % 100; q.uHit.value = shake; q.uHeat.value = S.cam === 3 && S.mode === 'drive' ? 0 : cine ? cine.heat ?? 0 : .5; q.uHorizon.value = .5 - Math.tan(Math.asin(clamp(aim2.y, -.99, .99))) / (2 * Math.tan(camera.fov * Math.PI / 360)); } }
  { const seat = S.mode === 'drive' && S.cam === 2; if (cine) { cine.fin.uniforms.uAoK.value = seat ? .4 : 1; cine.fin.uniforms.uShut.value = S.blur === 'off' || S.mode !== 'drive' ? 0 : clamp((seat ? .0055 : .0095) / Math.max(dt, 1 / 144), .08, 1); } scene.environmentIntensity = NOW.env * (seat ? night ? 2 : 1.35 : 1); }
  cine?.glow(props.glows || [], camera.position, night, time);
  return keep;
}

/* ---------- loop ---------- */
const draw = () => { terrain.userData.see(camera, vehicles[0].p.y); composer ? composer.render() : cine ? cine.render(null) : renderer.render(scene, camera); };
let last = 0, slow = 0, fast = 0, avg = 16, skip = 0, settleT = 3; const top = ratio; if (LITE) { ratio = Math.min(ratio, 1.15); }
// Frame rate comes first, in this order: a little sharpness, then slow effects every other frame, then a steady 30 pictures a second, then more sharpness.
// Tablets: a steady rhythm comes first, then as much sharpness as fits in it. 60 a second if that is easy, else a firm 30. When frames run late the
// size of the next ones is worked out from how late they are, so it takes half a second, not many small steps; it creeps back up while there is room.
const LEAST = .50; let cap = 1, calm = 0; function tuneFast(ms) {
  if ((settleT -= ms / 1000) > 0) return; avg += (Math.min(ms, 150) - avg) * .12; calm += ms / 1000; const sc = cine.scale, to = (s, wait = .35) => { cine.scale = s; resize(); settleT = wait; calm = 0; slow = 0; };
  if (avg > (pace === 2 ? 36.5 : 19)) { if (++slow < 9) return; if (pace === 1) { pace = 2; avg = 33; settleT = .5; slow = 0; calm = 0; } else if (sc > LEAST + .005) { cap = Math.min(cap, sc - .01); to(Math.max(LEAST, sc * clamp(Math.sqrt(31 / avg), .72, .95))); avg = 33; } }
  else { slow = 0; if (calm > 7 && avg < (pace === 2 ? 34.5 : 17.4) && sc + .05 <= Math.min(cap, 1) + 1e-6) to(sc + .05); }
}
function tune(ms) {
  if (FAST && cine) return tuneFast(ms);
  if ((settleT -= ms / 1000) > 0) return; avg += (Math.min(ms, 120) - avg) * .05; const goal = pace === 2 ? 35.5 : 18.6;
  if (avg > goal) { fast = 0; if (++slow < 45) return; slow = 0; settleT = .6; if (pace === 1 && ratio > 1.001) { ratio = Math.max(1, ratio * .87); resize(); } else if (cine && !cine.half) cine.half = true; else if (pace === 1 && ratio > .84) { ratio = .84; resize(); } else if (pace === 1) { pace = 2; avg = 33; ratio = Math.min(top, 1); resize(); } else if (ratio > .6) { ratio = Math.max(.6, ratio * .86); resize(); } }
  else { slow = 0; if (avg < goal - 1.2 && ratio < top && ++fast > 900) { fast = 0; settleT = 1; if (ratio < 1) { ratio = Math.min(top, ratio * 1.08); resize(); } } }
}
function loop(t) {
  requestAnimationFrame(loop); if (S.paused || lost || document.hidden) { last = t; settleT = 1; return; }
  if (pace === 2 && t - last < 26) return;
  const ms = Math.min(200, t - last); last = t; tune(ms); frame(ms / 1000, input(ms / 1000)); draw();
}
let lost = false; canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; hud.loading(0, 'The graphics were reset by your device. Reload the page to go on.'); });
load().then(() => {
  window.__game = { get yard() { return yard; }, garage, get hazards() { return hazards; }, get cine() { return cine; }, THREE, renderer, scene, camera, get vehicles() { return vehicles; }, get models() { return models; }, get race() { return race; }, S, map, fx, hud, sound, step: frame, render: draw, pause: b => S.paused = b, get weather() { return weather; }, land, get forest() { return forest; }, get props() { return props; }, setCar, start, handlers };
  if (!window.__still) requestAnimationFrame(t => { last = t; loop(t); });
}).catch(e => { console.error(e); hud?.loading(0, 'This device could not start the 3D view: ' + e.message); });
