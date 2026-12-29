// Zimnik HUD: menu, winter driving display, minimap and large map, results, toasts.
// Owned by the hud agent. Touch driving controls live in touch.js (lead).
// The world is endless: maps are built from world exports read at run time, with fallbacks until they exist.
import { view as page } from './turn.js';
import * as world from './world.js';
import { SPECS } from './specs.js';
import { Touch } from './touch.js';

const trackX = typeof world.trackX === 'function' ? world.trackX : () => 0;     // track centre x for a given z
const heightAt = typeof world.heightAt === 'function' ? world.heightAt : () => 10;
const forestAt = typeof world.forestAt === 'function' ? world.forestAt : () => 0;
const siteAt = typeof world.siteAt === 'function' ? world.siteAt : () => null;  // site number k, or null
const WATER = world.WATER ?? 3;

const CAR_KEYS = Object.keys(SPECS).slice(0, 3);
const PLAYS = [['free', 'Drive']];
const ASSIST = [['assisted', 'Assisted'], ['realistic', 'Realistic']];
const WEATHER = [['auto', 'Auto'], ['clear', 'Clear'], ['snow', 'Snowfall'], ['blizzard', 'Blizzard'], ['fog', 'Fog'], ['rain', 'Rain']];
const SURF_NAMES = ['Deep snow', 'Mud', 'Ice', 'Packed trail', 'Water', 'Forest floor'];  // index = surfaceAt type
const TILE = 64, TILE_PX = 128;               // ground tiles: 64 m square, 2 px per m, cached per tile
const FOREST_CELL = 16, WATER_CELL = 8;       // forest shade on a 16 m grid, water on an 8 m grid
const TILE_BUILD = 3;                         // at most this many tiles built in one frame
const TILE_CAP = 1200;                        // tile cache is dropped above this many tiles
const SITE_GAP = 420;                         // sites are about this far apart along the track
const MINI_M = 250, BIG_M = 2000;             // metres across the minimap and the large map
const TRAIL_MAX = 1500;                       // tyre-track strokes kept
const MINI_CSS = 176;                         // minimap size in CSS px
const BIG_CSS_MAX = 640;                      // large map, CSS px
const RPM_MIN = 900, RPM_MAX = 7600;
const ARC_LEN = 276.5;                        // half circle, radius 88
const SINK_SHOW = .25;                        // the sink gauge appears above this
const WORD_MS = 2200;                         // how long a flashed weather word stays
const KEYS_LINE = 'Arrows or WASD drive. Space handbrake. L low range, K differential lock, T tyre pressure, B garage. P, N and G are park, neutral and drive, E and Q change gear by hand. C camera, H headlights, comma and full stop indicators, R reset, M mute, Escape menu.';
const TOUCH_LINE = 'Turn the wheel to steer. Hold a pedal, slide up for more and down for less. Swipe the gear lever up or down. The bar button lets air out of the tyres for soft ground. 4L goes in at a crawl, Lock below 20 km/h. The P in a circle is the handbrake.';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const fmtInt = n => Math.round(n).toLocaleString('en-US');
const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const fmtTime = t => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
const fmtClock = h => { const m = Math.round((((h % 24) + 24) % 24) * 60) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const makeCanvas = px => { const c = document.createElement('canvas'); c.width = c.height = px; return c; };
// surface may arrive as a number (surfaceAt type) or as a name
const surfName = v => (typeof v === 'number' ? SURF_NAMES[v] ?? '' : v);

// One 64 m ground tile: dark green forest floor, forest shade and water, in world metres.
function makeTile(ix, iz) {
  const x0 = ix * TILE, z0 = iz * TILE, cv = makeCanvas(TILE_PX), g = cv.getContext('2d'), sc = TILE_PX / TILE;
  g.fillStyle = '#27313a'; g.fillRect(0, 0, TILE_PX, TILE_PX);
  const f = FOREST_CELL * sc, nf = TILE / FOREST_CELL;
  for (let j = 0; j < nf; j++) for (let i = 0; i < nf; i++) {
    const d = forestAt(x0 + (i + .5) * FOREST_CELL, z0 + (j + .5) * FOREST_CELL);
    if (d > .04) { g.fillStyle = `rgba(13, 17, 22, ${Math.min(1, d).toFixed(2)})`; g.fillRect(i * f, j * f, f + 1, f + 1); }
  }
  const w = WATER_CELL * sc, nw = TILE / WATER_CELL;
  g.fillStyle = '#2f6285';
  for (let j = 0; j < nw; j++) for (let i = 0; i < nw; i++) {
    if (heightAt(x0 + (i + .5) * WATER_CELL, z0 + (j + .5) * WATER_CELL) < WATER) g.fillRect(i * w, j * w, w + 1, w + 1);
  }
  return cv;
}

const ICON = {
  camera: '<path fill="currentColor" fill-rule="evenodd" d="M3.5 7.500h3.700l1.7-2.500h6.200l1.7 2.500h3.700v11.500h-17zM12 9.200a4 4 0 1 0 0 8a4 4 0 1 0 0-8z"/><circle cx="12" cy="13.2" r="1.7" fill="currentColor"/>',
  reset: '<path d="M4 11a8 8 0 0 1 14.5-3.600L20.5 9.500M20.5 4.500v5h-5M20 13a8 8 0 0 1-14.5 3.600L3.5 14.500M3.5 19.500v-5h5"/>',
  sound: '<path fill="currentColor" d="M4 9.500h3.500L12 5.500v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path fill="currentColor" d="M4 9.500h3.500L12 5.500v13l-4.5-4H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  menu: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.3 4.9L10.5 1.9L13.5 1.9L13.7 4.9L15.8 5.8L18.1 3.8L20.2 5.9L18.2 8.2L19.1 10.3L22.1 10.5L22.1 13.5L19.1 13.7L18.2 15.8L20.2 18.1L18.1 20.2L15.8 18.2L13.7 19.1L13.5 22.1L10.5 22.1L10.3 19.1L8.2 18.2L5.9 20.2L3.8 18.1L5.8 15.8L4.9 13.7L1.9 13.5L1.9 10.5L4.9 10.3L5.8 8.2L3.8 5.9L5.9 3.8L8.2 5.8zM12 8.600a3.4 3.4 0 1 0 0 6.800a3.4 3.4 0 1 0 0-6.800z"/>',
};
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>`;

const carCard = key => {
  const s = SPECS[key];
  return `<button type="button" class="card" data-car="${key}" aria-pressed="false" style="--c:${s.color}">` +
    `<span class="swatch"></span><span class="cline"><b class="cname">${s.name}</b> <span class="ckind">${s.kind}</span></span>` +
    `<span class="cnote">${s.note}</span></button>`;
};

const TEMPLATE = `
<section class="menu" id="menu" aria-label="Menu">
  <div class="panel top">
    <header class="brand"><h1>Zimnik</h1><span class="ru" lang="ru">Зимник</span></header>
    <div class="cars" role="group" aria-label="Vehicle">${CAR_KEYS.map(carCard).join('')}</div>
  </div>
  <div class="panel bottom">
    <div class="field"><span class="label" id="lblHour">Time of day <output class="clock" id="hourOut">10:00</output></span>
      <input type="range" class="hour" id="hour" min="0" max="24" step="0.25" value="10" aria-labelledby="lblHour"></div>
    <div class="field"><button type="button" class="btn toggle" data-act="flow" id="flow" aria-pressed="false">Time passes</button></div>
    <div class="field"><span class="label" id="lblWx">Weather</span>
      <div class="seg" role="group" aria-labelledby="lblWx">${WEATHER.map(([k, n]) => `<button type="button" class="btn tri" data-weather="${k}" aria-pressed="false">${n}</button>`).join('')}</div></div>
    <div class="field"><span class="label" id="lblDetail">Detail</span>
      <div class="seg" role="group" aria-labelledby="lblDetail"><button type="button" class="btn" data-quality="low" aria-pressed="false">Low</button><button type="button" class="btn" data-quality="high" aria-pressed="false">High</button></div></div>
    <div class="field"><span class="label" id="lblDrive">Driving</span>
      <div class="seg" role="group" aria-labelledby="lblDrive">${ASSIST.map(([k, n]) => `<button type="button" class="btn" data-assist="${k}" aria-pressed="false">${n}</button>`).join('')}</div></div>
    <div class="field"><span class="label" id="lblBlur">Motion blur</span>
      <div class="seg" role="group" aria-labelledby="lblBlur"><button type="button" class="btn" data-blur="off" aria-pressed="false">Off</button><button type="button" class="btn" data-blur="on" aria-pressed="false">On</button></div></div>
    <div class="play">${PLAYS.map(([k, n]) => `<button type="button" class="btn primary" data-play="${k}">${n}</button>`).join('')}<button type="button" class="btn" data-act="garage" id="garage">Garage</button></div>
    <div class="actions"><button type="button" class="btn" data-act="resume" id="resume">Resume</button><button type="button" class="btn" data-act="clear" id="clear">Fresh snowfall</button></div>
    <p class="best">Best drift <b id="best">0</b></p>
    <p class="controls" id="controls"></p>
    <p class="credit">Vehicles, road and forest are original. No real brands.</p>
  </div>
</section>
<section class="hud" id="hud" aria-label="Driving readout" hidden>
  <div class="dash">
    <div class="wx" id="wx" role="status"></div>
    <div class="surf" id="surf" aria-live="polite"></div>
    <div class="sink" id="sink" hidden><span>Sinking</span><i class="sinktrack"><b id="sinkBar"></b></i></div>
    <div class="gauge" id="gauge">
      <svg viewBox="0 0 200 104" aria-hidden="true"><path class="track" d="M12 96A88 88 0 0 1 188 96"/><path class="arc" id="arc" d="M12 96A88 88 0 0 1 188 96"/></svg>
      <div class="num" id="kmh">0</div>
      <div class="units"><span>km/h</span><span>gear <b id="gear">1</b></span></div>
    </div>
  </div>
  <div class="util">
    <button type="button" class="key" data-act="camera" aria-label="Camera" title="Camera (C)">${svg(ICON.camera)}</button>
    <button type="button" class="key" data-act="reset" aria-label="Reset car" title="Reset (R)">${svg(ICON.reset)}</button>
    <button type="button" class="key" data-act="mute" id="mute" aria-label="Mute" aria-pressed="false" title="Mute (M)">${svg(ICON.sound)}</button>
    <button type="button" class="key" data-act="menu" aria-label="Menu" title="Menu (Esc)">${svg(ICON.menu)}</button>
  </div>
  <div class="sig">
    <button type="button" class="key" data-act="lights" id="lights" aria-pressed="false" aria-label="Headlights: off, dipped, main beam" title="Headlights (H)">${svg('<path d="M13 6c5 0 8 2.6 8 6s-3 6-8 6c-1.6-3.5-1.6-8.5 0-12z"/><path class="ray" d="M9.5 7H3M9 10.300H3M9 13.700H3M9.5 17H3"/>')}</button>
    <button type="button" class="key" data-act="hazard" id="hazard" aria-pressed="false" aria-label="Hazard lights" title="Hazard lights (/)">${svg('<path d="M12 3.5 21.5 20h-19zM12 9l4.6 8H7.400z"/><path d="M12 12.800l1.3 2.200h-2.600z"/>')}</button>
    <button type="button" class="key arrow" data-act="left" id="left" aria-pressed="false" aria-label="Left indicator" title="Left indicator (,)">${svg('<path d="M10.5 5 2.5 12l8 7v-4.300h11V9.300h-11z"/>')}</button>
    <button type="button" class="key arrow" data-act="right" id="right" aria-pressed="false" aria-label="Right indicator" title="Right indicator (.)">${svg('<path d="M13.5 5l8 7-8 7v-4.300h-11V9.300h11z"/>')}</button>
    <button type="button" class="key" data-act="side" id="side" aria-pressed="false" aria-label="Position lamps" title="Position lamps">${svg('<path d="M9.4 8.3v7.4c-2.7 0-4.2-1.5-4.2-3.7s1.5-3.7 4.2-3.7zM14.6 8.3v7.4c2.7 0 4.2-1.5 4.2-3.7s-1.5-3.7-4.2-3.7z"/><path d="M3.2 8.3 1.2 7.3M2.8 12H.6M3.2 15.7l-2 1M20.8 8.3l2-1M21.2 12h2.2M20.8 15.7l2 1"/>')}</button>
  </div>
  <div class="aux">
    <button type="button" class="key word" data-act="tyres" id="tyres" aria-pressed="false" aria-label="Tyre pressure" title="Tyre pressure (T)"><span id="barOut">1.6</span><em>bar</em></button>
    <button type="button" class="key word" data-act="low" id="low" aria-pressed="false" aria-label="Low range, 4L" title="Low range (L)"><span>4L</span></button>
    <button type="button" class="key word" data-act="lock" id="lock" aria-pressed="false" aria-label="Differential lock" title="Differential lock (K)"><span>LOCK</span></button>
  </div>
  <button type="button" class="mini" id="miniBtn" aria-label="Minimap. Tap for the large map"><canvas id="mini"></canvas><i class="north"><svg viewBox="0 0 24 24" id="needle" aria-hidden="true"><path fill="#f0463a" d="M12 3l3 9H9z"/><path fill="#e9edf0" d="M12 21l-3-9h6z"/></svg></i></button>
  <div class="xp" id="xp"><i class="xrow" id="xTempRow"><span>Heat</span><u><s id="xTemp"></s></u></i><i class="xrow" id="xWearRow" hidden><span>Engine</span><u><s id="xWear"></s></u></i></div>
  <div class="trip" id="km">0.0 km</div>
  <div class="race" id="race" hidden>
    <div>Place <b id="rPlace">1 of 1</b></div>
    <div>Left <b id="rLeft">3000 m</b></div>
    <b id="rTime">0:00.0</b>
  </div>
  <div class="drift" id="drift" hidden>
    <div class="dmain"><b id="dRun">0</b><b id="dMult">x1.0</b></div>
    <div class="dsub"><span id="dAngle">0°</span><span id="dTotal">Total 0</span></div>
  </div>
  <button type="button" class="big" id="big" aria-label="Large map. Tap to close" hidden><canvas id="bigc"></canvas></button>
  <div class="count" id="count" hidden></div>
  <div class="toast" id="toast" role="status" hidden></div>
</section>
<section class="yard" id="yard" aria-label="Garage" hidden></section>
<section class="results" id="results" aria-label="Race result" hidden>
  <div class="panel">
    <h2 id="resTitle">Finished</h2>
    <p id="resLine"></p>
    <div class="actions"><button type="button" class="btn primary" data-act="again">Race again</button><button type="button" class="btn" data-act="results-menu">Menu</button></div>
  </div>
</section>`;

export class Hud {
  constructor(handlers = {}) {
    this.h = handlers;
    this.coarse = matchMedia('(pointer: coarse)').matches;
    this.car = CAR_KEYS[0]; this.hour = 10; this.flow = false; this.weather = 'auto'; this.quality = 'high'; this.assist = 'assisted'; this.blur = 'on';
    this.inGame = false; this.best = 0; this.muted = false; this.bigOpen = false;
    this.cache = {}; this.lastRaceState = null; this.goUntil = 0; this.toastTimer = 0; this.surfTimer = 0; this.wordTimer = 0;
    this.tiles = new Map(); this.sites = new Map(); this.strokes = []; this.budget = 0; this.frame = 0;

    this.root = document.getElementById('ui');
    this.root.innerHTML = TEMPLATE;
    this.el = {};
    for (const e of this.root.querySelectorAll('[id]')) this.el[e.id] = e;
    this.el.controls.textContent = this.coarse ? TOUCH_LINE : KEYS_LINE;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.miniPx = Math.round(MINI_CSS * this.dpr);
    this.el.mini.width = this.el.mini.height = this.miniPx;
    this.mctx = this.el.mini.getContext('2d');
    this.bigctx = this.el.bigc.getContext('2d');
    this.setHour(this.hour);

    this.pad = new Touch(document.body, g => this.h.onShift?.(g));
    this.touch = this.pad.state;

    this.bind();
    this.updateSelection();
  }

  bind() {
    this.root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.car) return this.pick('car', d.car);
      if (d.weather) return this.pick('weather', d.weather);
      if (d.quality) return this.pick('quality', d.quality);
      if (d.assist) return this.pick('assist', d.assist);
      if (d.blur) return this.pick('blur', d.blur);
      if (d.play) return this.play(d.play);
      switch (d.act) {
        case 'resume': this.hideMenu(); this.h.onResume?.(); break;
        case 'clear': this.clearTrail(); this.h.onClear?.(); break;
        case 'camera': this.h.onCamera?.(); break;
        case 'reset': this.h.onReset?.(); break;
        case 'left': this.h.onBlink?.(-1); break;
        case 'right': this.h.onBlink?.(1); break;
        case 'hazard': this.h.onBlink?.(2); break;
        case 'lights': this.h.onLights?.(); break;
        case 'side': this.h.onSide?.(); break;
        case 'low': this.h.onLow?.(); break;
        case 'lock': this.h.onLock?.(); break;
        case 'tyres': this.h.onTyres?.(); break;
        case 'garage': this.h.onGarage?.(); break;
        case 'flow': this.flow = !this.flow; this.updateSelection(); this.h.onFlow?.(this.flow); break;
        case 'mute': {
          const m = this.h.onMute ? this.h.onMute() : !this.muted;
          this.setMute(typeof m === 'boolean' ? m : !this.muted);
          break;
        }
        case 'menu': this.openMenu(true); break;
        case 'again': this.play('race'); break;
        case 'results-menu': this.openMenu(false); break;
      }
    });
    this.el.hour.addEventListener('input', () => { this.setHour(parseFloat(this.el.hour.value)); this.h.onHour?.(this.hour); });
    this.el.miniBtn.addEventListener('click', () => this.toggleBig());
    this.el.big.addEventListener('click', () => this.toggleBig(false));
  }

  pick(kind, key) {
    this[kind] = key;
    this.updateSelection();
    this.h[`on${kind[0].toUpperCase()}${kind.slice(1)}`]?.(key);
  }

  setHour(h) {
    this.hour = clamp(h, 0, 24);
    this.el.hour.value = String(this.hour);
    this.el.hourOut.textContent = fmtClock(this.hour);
  }

  updateSelection() {
    for (const b of this.root.querySelectorAll('[data-car]')) b.setAttribute('aria-pressed', String(b.dataset.car === this.car));
    for (const b of this.root.querySelectorAll('[data-weather]')) b.setAttribute('aria-pressed', String(b.dataset.weather === this.weather));
    for (const b of this.root.querySelectorAll('[data-quality]')) b.setAttribute('aria-pressed', String(b.dataset.quality === this.quality));
    for (const b of this.root.querySelectorAll('[data-blur]')) b.setAttribute('aria-pressed', String(b.dataset.blur === this.blur));
    for (const b of this.root.querySelectorAll('[data-assist]')) b.setAttribute('aria-pressed', String(b.dataset.assist === this.assist));
    this.el.flow.setAttribute('aria-pressed', String(this.flow));
  }

  play(mode) {
    this.inGame = true;
    this.hideMenu();
    this.enterFullscreen();
    this.h.onPlay?.(mode);
  }

  // Only ever called from a click; a refusal is ignored.
  enterFullscreen() {
    if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
    try { document.documentElement.requestFullscreen().catch(() => {}); } catch { /* refused */ }
  }

  openMenu(inGame) {
    this.showMenu({ car: this.car, hour: this.hour, flow: this.flow, weather: this.weather, quality: this.quality, assist: this.assist, blur: this.blur, inGame, best: this.best });
    this.h.onMenu?.();
  }

  showMenu(state = {}) {
    if (state.car) this.car = state.car;
    if (state.hour !== undefined) this.setHour(state.hour);
    if (state.flow !== undefined) this.flow = !!state.flow;
    if (state.weather) this.weather = state.weather;
    if (state.quality) this.quality = state.quality;
    if (state.assist) this.assist = state.assist;
    if (state.blur) this.blur = state.blur;
    this.inGame = !!state.inGame;
    if (state.best !== undefined) this.best = state.best;
    this.el.best.textContent = fmtInt(this.best);
    this.el.resume.hidden = !this.inGame;
    this.el.clear.hidden = !this.inGame;
    this.updateSelection();
    this.el.menu.hidden = false;
    this.el.hud.hidden = true;
    this.el.results.hidden = true;
    this.toggleBig(false);
    this.pad.show(false);
  }

  hideMenu() {
    this.el.menu.hidden = true;
    this.el.results.hidden = true;
    this.el.hud.hidden = false;
    this.pad.show(true);
  }

  setMute(m) {
    this.muted = m;
    this.el.mute.innerHTML = svg(m ? ICON.mute : ICON.sound);
    this.el.mute.setAttribute('aria-label', m ? 'Unmute' : 'Mute');
    this.el.mute.setAttribute('aria-pressed', String(m));
  }

  // Per frame: only touches the DOM when a value actually changes.
  put(key, value) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    this.el[key].textContent = value;
  }

  // Lit state of a round toggle, changed only on a real change.
  lit(key, on) {
    if (this.cache[key] === on) return;
    this.cache[key] = on;
    this.el[key].setAttribute('aria-pressed', String(on));
  }

  update(s) {
    const c = this.cache;
    this.frame++; this.budget = TILE_BUILD;
    this.put('kmh', fmtInt(s.kmh));
    this.put('gear', String(s.gear ?? 1));
    const pct = Math.round(clamp((s.rpm - 600) / ((s.red || RPM_MAX) - 600), 0, 1) * 100);
    if (c.rpm !== pct) { c.rpm = pct; this.el.arc.style.strokeDashoffset = (ARC_LEN * (1 - pct / 100)).toFixed(1); }
    const hot = pct > 88;
    if (c.hot !== hot) { c.hot = hot; this.el.arc.classList.toggle('hot', hot); }

    const x = s.trip; if (c.xp !== !!x) { c.xp = !!x; this.el.xp.hidden = !x; }
    if (x) {
      const w = (k, v, col) => { const q = Math.round(clamp(v, 0, 1) * 50) * 2 + (col || ''); if (c[k] !== q) { c[k] = q; this.el[k].style.cssText = `width:${parseInt(q)}%;${col ? `background:${col}` : ''}`; } }, row = (k, on) => { if (c[k] !== on) { c[k] = on; this.el[k].hidden = !on; } };
      w('xTemp', (x.temp - 40) / 80, x.temp > 106 ? '#ff5a3a' : x.temp > 98 ? '#ffb52e' : ''); row('xWearRow', x.wear > .04); w('xWear', 1 - x.wear, x.wear > .4 ? '#ff5a3a' : '');
      this.put('barOut', x.bar.toFixed(1)); if (c.airing !== (Math.abs(x.bar - x.barWant) > .03)) { c.airing = !c.airing; this.el.tyres.classList.toggle('wait', c.airing); }
    }

    const cockpit = !!s.cockpit;   // the car's own dash shows speed and revs
    if (c.cockpit !== cockpit) { c.cockpit = cockpit; this.el.gauge.hidden = cockpit; }

    if (s.surface !== undefined) {
      const name = surfName(s.surface);
      if (name !== c.surface) {
        if (c.surface !== undefined) this.flashWord(this.el.surf, name, 'surfTimer', 1800);
        c.surface = name;
      }
    }

    if (s.weather !== undefined && s.weather !== c.weather) {   // a small word when the weather changes
      if (c.weather !== undefined) this.flashWord(this.el.wx, s.weather, 'wordTimer', WORD_MS);
      c.weather = s.weather;
    }

    if (s.km !== undefined) this.put('km', s.km.toFixed(1) + ' km');

    // sink gauge: shown only while the car is sinking
    const sink = clamp(s.sink ?? 0, 0, 1), sinking = sink > SINK_SHOW;
    if (c.sinking !== sinking) { c.sinking = sinking; this.el.sink.hidden = !sinking; }
    if (sinking) {
      const w = Math.round(sink * 100);
      if (c.sinkW !== w) { c.sinkW = w; this.el.sinkBar.style.width = w + '%'; }
    }

    this.lit('low', !!s.low); this.lit('lock', !!s.lock);
    for (const [k, w] of [['low', !!s.lowWait], ['lock', !!s.lockWait]]) if (c[k + 'W'] !== w) { c[k + 'W'] = w; this.el[k].classList.toggle('wait', w); }   // asked for, not in yet
    if (c.sel !== s.sel) { c.sel = s.sel; this.pad.gear(s.sel); }
    this.lit('left', !!s.blinkOn && (s.blink === -1 || s.blink === 2)); this.lit('right', !!s.blinkOn && (s.blink === 1 || s.blink === 2)); this.lit('hazard', !!s.blinkOn && s.blink === 2);
    this.lit('lights', s.lamps > 0); this.lit('side', !!s.side); if (c.beam !== s.lamps) { c.beam = s.lamps; this.el.lights.classList.toggle('main', s.lamps === 2); }
    this.touch.low = !!s.low; this.touch.lock = !!s.lock;   // mirrored into the touch state

    const d = s.drift || { run: 0, total: 0, mult: 1, angle: 0, active: false };
    const live = !!d.active;
    if (c.live !== live) { c.live = live; this.el.drift.hidden = !live; }
    if (live) {
      this.put('dRun', fmtInt(d.run));
      this.put('dMult', 'x' + (d.mult ?? 1).toFixed(1));
      this.put('dAngle', Math.round(d.angle) + '°');
      this.put('dTotal', 'Total ' + fmtInt(d.total));
    }

    const r = s.race;
    if (c.raceOn !== !!r) { c.raceOn = !!r; this.el.race.hidden = !r; }
    if (r) {
      this.put('rPlace', `${r.place} of ${r.n}`);
      this.put('rLeft', fmtInt(Math.max(0, r.left)) + ' m');
      this.put('rTime', fmtTime(r.time));
      if (this.lastRaceState === 'countdown' && r.state === 'go') this.goUntil = performance.now() + 900;
      this.lastRaceState = r.state;
      let cd = null;
      if (r.state === 'countdown') cd = r.count > 0 ? String(r.count) : 'GO';
      else if (r.state === 'go' && performance.now() < this.goUntil) cd = 'GO';
      this.showCount(cd);
    } else {
      this.lastRaceState = null;
      this.showCount(null);
    }
    this.drawMini(s);
    if (this.bigOpen && this.frame % 8 === 0) this.drawBig(s);
    if (this.tiles.size > TILE_CAP) this.tiles.clear();
  }

  showCount(text) {
    if (this.cache.count === text) return;
    this.cache.count = text;
    this.el.count.hidden = text === null;
    this.el.count.textContent = text ?? '';
  }

  // Shows a word in an element for a while; its timer is kept under timerKey.
  flashWord(el, text, timerKey, ms) {
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this[timerKey]);
    this[timerKey] = setTimeout(() => el.classList.remove('show'), ms);
  }

  toast(text, tone = 'info') {
    const el = this.el.toast;
    el.textContent = text;
    el.dataset.tone = tone;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  results(r) {
    this.el.resTitle.textContent = r.place === 1 ? 'Race won' : `Finished ${ordinal(r.place)} of ${r.n}`;
    this.el.resLine.textContent = `Time ${fmtTime(r.time)}, drift ${fmtInt(r.drift)} pts`;
    this.el.menu.hidden = true;
    this.el.hud.hidden = true;
    this.el.results.hidden = false;
    this.toggleBig(false);
    this.pad.show(false);
  }

  // Adds one stroke of tyre track; coordinates in metres, kept for the maps.
  trail(ax, az, bx, bz) {
    const q = this.strokes;
    q.push(ax, az, bx, bz);
    if (q.length > TRAIL_MAX * 4) q.splice(0, q.length - TRAIL_MAX * 4);
  }

  clearTrail() { this.strokes.length = 0; }

  // Ground tile (ix, iz): built on demand and cached, at most TILE_BUILD a frame. Null while out of budget.
  tileAt(ix, iz) {
    const key = ix + ',' + iz;
    const hit = this.tiles.get(key);
    if (hit) return hit;
    if (this.budget <= 0) return null;
    this.budget--;
    const cv = makeTile(ix, iz);
    this.tiles.set(key, cv);
    return cv;
  }

  siteFor(k) {
    if (!this.sites.has(k)) { if (this.sites.size > 400) this.sites.clear(); this.sites.set(k, siteAt(k)); }
    return this.sites.get(k);
  }

  // Heading-up for the minimap (phi turns the map so the car points up), north-up for the large map.
  // view: {k device px per metre, phi, cx, cz centre in metres, u device px per CSS px, round, labels, R half width in metres}
  paint(ctx, W, s, view) {
    const { k, phi, cx, cz, u, round, labels, R } = view;
    const cs = Math.cos(phi), sn = Math.sin(phi), c0 = W / 2;
    const at = (x, z) => { const dx = (x - cx) * k, dz = (z - cz) * k; return [c0 + dx * cs - dz * sn, c0 + dx * sn + dz * cs]; };
    const rim = c0 - 9 * u;
    const inside = (x, y) => round ? x > 4 * u && y > 4 * u && x < W - 4 * u && y < W * .8 : x >= 0 && y >= 0 && x <= W && y <= W;
    const th = Math.atan2(Math.cos(s.yaw), Math.sin(s.yaw));  // canvas angle of the car's forward vector

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#171d23';
    ctx.fillRect(0, 0, W, W);

    // world layer, in metres: ground tiles, the track, tyre tracks
    ctx.save();
    ctx.translate(c0, c0); ctx.rotate(phi); ctx.scale(k, k); ctx.translate(-cx, -cz);
    const ix0 = Math.floor((cx - R) / TILE), ix1 = Math.floor((cx + R) / TILE), iz0 = Math.floor((cz - R) / TILE), iz1 = Math.floor((cz + R) / TILE);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const t = this.tileAt(ix, iz);
      if (t) ctx.drawImage(t, ix * TILE, iz * TILE, TILE, TILE);
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const step = Math.max(4, R / 120);
    ctx.beginPath();
    for (let z = cz - R, i = 0; z <= cz + R; z += step, i++) { const x = trackX(z); if (i) ctx.lineTo(x, z); else ctx.moveTo(x, z); }
    ctx.strokeStyle = 'rgba(158, 166, 178, .95)'; ctx.lineWidth = Math.max(5, 5.5 / k); ctx.stroke();
    const q = this.strokes, reach = R + 20;
    ctx.beginPath();
    for (let i = 0; i < q.length; i += 4) {
      if (Math.abs(q[i] - cx) > reach || Math.abs(q[i + 1] - cz) > reach) continue;
      ctx.moveTo(q[i], q[i + 1]); ctx.lineTo(q[i + 2], q[i + 3]);
    }
    ctx.strokeStyle = 'rgba(236, 244, 246, .55)'; ctx.lineWidth = 1.2 / k; ctx.stroke();
    ctx.restore();

    // sites, about one every SITE_GAP metres along the track
    const kc = Math.floor(cz / SITE_GAP);
    for (let kk = kc - 4; kk <= kc + 4; kk++) {
      const st = this.siteFor(kk);
      if (!st) continue;
      const [x, y] = at(st.x, st.z);
      if (!inside(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, 3.2 * u, 0, Math.PI * 2);
      ctx.fillStyle = '#f2f6f7'; ctx.strokeStyle = '#070f0b'; ctx.lineWidth = u;
      ctx.fill(); ctx.stroke();
      if (labels) { ctx.fillStyle = '#f2f6f7'; ctx.font = `600 ${11 * u}px "Golos Text", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(st.id, x + 6 * u, y); }
    }

    // distance marks every 500 m along the track (large map)
    if (labels) {
      ctx.fillStyle = '#f2f6f7'; ctx.font = `600 ${11 * u}px "Golos Text", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      for (let z = Math.ceil((cz - R) / 500) * 500; z <= cz + R; z += 500) {
        const [x, y] = at(trackX(z), z);
        if (!inside(x, y)) continue;
        ctx.beginPath(); ctx.arc(x, y, 1.8 * u, 0, Math.PI * 2); ctx.fill();
        ctx.fillText(`${(z / 1000).toFixed(1)} km`, x + 6 * u, y);
      }
    }

    for (const r of s.rivals || []) {
      const [x, y] = at(r.x, r.z);
      if (!inside(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, 3.5 * u, 0, Math.PI * 2);
      ctx.fillStyle = '#c9d8df'; ctx.strokeStyle = '#070f0b'; ctx.lineWidth = u;
      ctx.fill(); ctx.stroke();
    }

    if (s.nextGate) {
      let [gx, gy] = at(s.nextGate.x, s.nextGate.z);
      const dx = gx - c0, dy = gy - c0, d = Math.hypot(dx, dy);
      if (d > rim) { gx = c0 + dx * rim / d; gy = c0 + dy * rim / d; }
      const q2 = 6 * u;
      ctx.beginPath(); ctx.moveTo(gx, gy - q2); ctx.lineTo(gx + q2, gy); ctx.lineTo(gx, gy + q2); ctx.lineTo(gx - q2, gy); ctx.closePath();
      ctx.fillStyle = '#ff6a1f'; ctx.strokeStyle = '#070f0b'; ctx.lineWidth = 1.5 * u;
      ctx.fill(); ctx.stroke();
    }

    if (round) { const [nx, ny] = at(cx, cz - 1), a = Math.round(Math.atan2(nx - c0, c0 - ny) * 57.3); if (this.cache.north !== a) { this.cache.north = a; this.el.needle.style.transform = `rotate(${a}deg)`; } }

    // the car: arrow pointing along its heading, signal orange
    const [cxp, cyp] = at(s.x, s.z);
    ctx.save();
    ctx.translate(cxp, cyp); ctx.rotate(th + phi);
    ctx.beginPath();
    ctx.moveTo(11 * u, 0); ctx.lineTo(-8 * u, -8 * u); ctx.lineTo(-4 * u, 0); ctx.lineTo(-8 * u, 8 * u); ctx.closePath();
    ctx.fillStyle = '#ffc31f'; ctx.strokeStyle = '#070f0b'; ctx.lineWidth = 1.5 * u;
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  drawMini(s) {
    const W = this.miniPx, u = this.dpr, ctx = this.mctx;
    const th = Math.atan2(Math.cos(s.yaw), Math.sin(s.yaw));
    this.paint(ctx, W, s, { k: W / MINI_M, phi: -Math.PI / 2 - th, cx: s.x, cz: s.z, u, round: true, labels: false, R: MINI_M * .72 });
  }

  toggleBig(force) {
    this.bigOpen = force ?? !this.bigOpen;
    this.el.big.hidden = !this.bigOpen;
    if (this.bigOpen) {
      const css = Math.round(Math.min(BIG_CSS_MAX, Math.min(page.w, page.h) * 0.9));
      this.bigPx = Math.round(css * this.dpr);
      this.el.bigc.width = this.el.bigc.height = this.bigPx;
      this.el.bigc.style.width = this.el.bigc.style.height = css + 'px';
    }
  }

  // 2 km square, north up: 1 km of track ahead and behind, with distance marks.
  drawBig(s) {
    const W = this.bigPx, u = this.dpr * 1.25;
    this.paint(this.bigctx, W, s, { k: W / BIG_M, phi: 0, cx: s.x, cz: s.z, u, round: false, labels: true, R: BIG_M / 2 });
  }

  loading(fraction, text) {
    const f = clamp(fraction, 0, 1);
    const bar = document.getElementById('loadBar');
    const label = document.getElementById('loadText');
    const loader = document.getElementById('loader');
    if (bar) bar.style.width = Math.round(f * 100) + '%';
    if (label && text !== undefined && label.textContent !== text) label.textContent = text;
    if (loader && f >= 1 && !loader.classList.contains('gone')) {
      loader.classList.add('gone');
      setTimeout(() => { loader.hidden = true; }, 600);
    }
  }
}
