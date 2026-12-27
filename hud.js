// Rum Drift HUD: menu, light driving display, minimap and large map, results, toasts.
// Owned by the hud agent. Touch driving controls live in touch.js (lead).
// World constants are read at run time, with fallbacks until world.js exports them.
import * as world from './world.js';
import { SPECS } from './specs.js';
import { Touch } from './touch.js';

const WORLD = world.SIZE ?? 2048;             // metres across the whole map
const HALF = world.HALF ?? WORLD / 2;         // world x and z run -HALF..HALF
const EDGE = world.EDGE ?? 900;               // radius of the drivable area
const SITES = world.sites ?? [];
const ROADS = world.roadPts ?? [];
const RAILS = world.railPts ?? [];

const CAR_KEYS = ['samum', 'ghada', 'rimal'];
const TIMES = [['golden', 'Golden hour'], ['noon', 'Midday'], ['moon', 'Moonlight']];
const ASSIST = [['assisted', 'Assisted'], ['realistic', 'Realistic']];
const MAP_PX = 1024;                          // base and trail canvases, one canvas for the whole map
const K = MAP_PX / WORLD;                     // canvas px per metre
const VIEW = 250;                             // metres across the minimap
const MINI_CSS = 132;                         // minimap size in CSS px
const BIG_CSS_MAX = 640;                      // large map, CSS px
const RPM_MIN = 900, RPM_MAX = 7600;
const ARC_LEN = 276.5;                        // half circle, radius 88
const KEYS_LINE = 'Arrows or WASD drive. Space handbrake. C camera, H headlights, R reset, M mute, Escape menu.';
const TOUCH_LINE = 'Turn the wheel to steer. Press low on a pedal for light pressure, slide up for more. Pull the lever for the handbrake.';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const fmtInt = n => Math.round(n).toLocaleString('en-US');
const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const fmtTime = t => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
const makeCanvas = px => { const c = document.createElement('canvas'); c.width = c.height = px; return c; };

const ICON = {
  camera: '<path d="M3 8h3.5l2-3h7l2 3H21v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
  sound: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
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
    <header class="brand"><h1>Rum Drift</h1><span class="ar" lang="ar">درفت رم</span></header>
    <div class="cars" role="group" aria-label="Car">${CAR_KEYS.map(carCard).join('')}</div>
  </div>
  <div class="panel bottom">
    <div class="field"><span class="label" id="lblTime">Time of day</span>
      <div class="seg" role="group" aria-labelledby="lblTime">${TIMES.map(([k, n]) => `<button type="button" class="btn" data-time="${k}" aria-pressed="false">${n}</button>`).join('')}</div></div>
    <div class="field"><span class="label" id="lblDetail">Detail</span>
      <div class="seg" role="group" aria-labelledby="lblDetail"><button type="button" class="btn" data-quality="low" aria-pressed="false">Low</button><button type="button" class="btn" data-quality="high" aria-pressed="false">High</button></div></div>
    <div class="field"><span class="label" id="lblDrive">Driving</span>
      <div class="seg" role="group" aria-labelledby="lblDrive">${ASSIST.map(([k, n]) => `<button type="button" class="btn" data-assist="${k}" aria-pressed="false">${n}</button>`).join('')}</div></div>
    <div class="play"><button type="button" class="btn primary" data-play="free">Free drift</button><button type="button" class="btn primary" data-play="race">Race</button></div>
    <div class="actions"><button type="button" class="btn" data-act="resume" id="resume">Resume</button><button type="button" class="btn" data-act="clear" id="clear">Smooth the sand</button></div>
    <p class="best">Best drift <b id="best">0</b></p>
    <p class="controls" id="controls"></p>
    <p class="credit">Coupe and rally car based on Car Concept by Khronos Group, CC BY 4.0</p>
  </div>
</section>
<section class="hud" id="hud" aria-label="Driving readout" hidden>
  <div class="dash">
    <div class="surf" id="surf" aria-live="polite"></div>
    <div class="gauge" id="gauge">
      <svg viewBox="0 0 200 104" aria-hidden="true"><path class="track" d="M12 96A88 88 0 0 1 188 96"/><path class="arc" id="arc" d="M12 96A88 88 0 0 1 188 96"/></svg>
      <div class="num" id="kmh">0</div>
      <div class="units"><span>km/h</span><span>gear <b id="gear">1</b></span></div>
    </div>
  </div>
  <div class="util">
    <button type="button" class="round" data-act="camera" aria-label="Camera" title="Camera (C)">${svg(ICON.camera)}</button>
    <button type="button" class="round" data-act="reset" aria-label="Reset car" title="Reset (R)">${svg(ICON.reset)}</button>
    <button type="button" class="round" data-act="mute" id="mute" aria-label="Mute" aria-pressed="false" title="Mute (M)">${svg(ICON.sound)}</button>
    <button type="button" class="round" data-act="menu" aria-label="Menu" title="Menu (Esc)">${svg(ICON.menu)}</button>
  </div>
  <button type="button" class="mini" id="miniBtn" aria-label="Minimap. Tap for the large map"><canvas id="mini"></canvas></button>
  <div class="race" id="race" hidden>
    <div>Place <b id="rPlace">1 of 1</b></div>
    <div>Lap <b id="rLap">1 of 1</b></div>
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
    this.car = 'samum'; this.time = 'golden'; this.quality = 'high'; this.assist = 'assisted';
    this.inGame = false; this.best = 0; this.muted = false; this.bigOpen = false;
    this.cache = {}; this.lastRaceState = null; this.goUntil = 0; this.toastTimer = 0; this.surfTimer = 0; this.trailV = 0;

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

    // base: sand, roads and railway, drawn once. trail: tyre tracks, grows as the car drives.
    this.baseCv = makeCanvas(MAP_PX); this.trailCv = makeCanvas(MAP_PX);
    this.bctx = this.baseCv.getContext('2d');
    this.tctx = this.trailCv.getContext('2d');
    this.tctx.lineCap = 'round';
    this.tctx.lineJoin = 'round';
    this.tctx.lineWidth = 1.2;
    this.tctx.strokeStyle = 'rgba(58, 26, 16, .8)';
    this.drawBase();

    this.pad = new Touch(document.body);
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
      if (d.time) return this.pick('time', d.time);
      if (d.quality) return this.pick('quality', d.quality);
      if (d.assist) return this.pick('assist', d.assist);
      if (d.play) return this.play(d.play);
      switch (d.act) {
        case 'resume': this.hideMenu(); this.h.onResume?.(); break;
        case 'clear': this.clearTrail(); this.h.onClear?.(); break;
        case 'camera': this.h.onCamera?.(); break;
        case 'reset': this.h.onReset?.(); break;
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
    this.el.miniBtn.addEventListener('click', () => this.toggleBig());
    this.el.big.addEventListener('click', () => this.toggleBig(false));
  }

  pick(kind, key) {
    this[kind] = key;
    this.updateSelection();
    this.h[`on${kind[0].toUpperCase()}${kind.slice(1)}`]?.(key);
  }

  updateSelection() {
    for (const b of this.root.querySelectorAll('[data-car]')) b.setAttribute('aria-pressed', String(b.dataset.car === this.car));
    for (const b of this.root.querySelectorAll('[data-time]')) b.setAttribute('aria-pressed', String(b.dataset.time === this.time));
    for (const b of this.root.querySelectorAll('[data-quality]')) b.setAttribute('aria-pressed', String(b.dataset.quality === this.quality));
    for (const b of this.root.querySelectorAll('[data-assist]')) b.setAttribute('aria-pressed', String(b.dataset.assist === this.assist));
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
    this.showMenu({ car: this.car, time: this.time, quality: this.quality, assist: this.assist, inGame, best: this.best });
    this.h.onMenu?.();
  }

  showMenu(state = {}) {
    if (state.car) this.car = state.car;
    if (state.time) this.time = state.time;
    if (state.quality) this.quality = state.quality;
    if (state.assist) this.assist = state.assist;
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
    this.pad.show(this.coarse);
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

  update(s) {
    const c = this.cache;
    this.put('kmh', fmtInt(s.kmh));
    this.put('gear', String(s.gear ?? 1));
    const pct = Math.round(clamp((s.rpm - RPM_MIN) / (RPM_MAX - RPM_MIN), 0, 1) * 100);
    if (c.rpm !== pct) { c.rpm = pct; this.el.arc.style.strokeDashoffset = (ARC_LEN * (1 - pct / 100)).toFixed(1); }
    const hot = pct > 88;
    if (c.hot !== hot) { c.hot = hot; this.el.arc.classList.toggle('hot', hot); }

    const cockpit = !!s.cockpit;   // the car's own dash shows speed and revs
    if (c.cockpit !== cockpit) { c.cockpit = cockpit; this.el.gauge.hidden = cockpit; }

    if (s.surface !== undefined && s.surface !== c.surface) {
      if (c.surface !== undefined) this.flashSurface(s.surface);
      c.surface = s.surface;
    }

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
      this.put('rLap', `${r.lap} of ${r.laps}`);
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
    if (this.bigOpen) this.drawBig(s);
  }

  showCount(text) {
    if (this.cache.count === text) return;
    this.cache.count = text;
    this.el.count.hidden = text === null;
    this.el.count.textContent = text ?? '';
  }

  flashSurface(name) {
    const el = this.el.surf;
    el.textContent = name;
    el.classList.add('show');
    clearTimeout(this.surfTimer);
    this.surfTimer = setTimeout(() => el.classList.remove('show'), 1800);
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

  // Adds one stroke of tyre track; coordinates in metres.
  trail(ax, az, bx, bz) {
    const g = this.tctx;
    g.beginPath();
    g.moveTo((ax + HALF) * K, (az + HALF) * K);
    g.lineTo((bx + HALF) * K, (bz + HALF) * K);
    g.stroke();
    this.trailV++;
  }

  clearTrail() {
    this.tctx.clearRect(0, 0, MAP_PX, MAP_PX);
    this.trailV++;
  }

  // Roads and railway are fixed, so they are drawn once into the base canvas.
  drawBase() {
    const g = this.bctx;
    g.fillStyle = '#c99a6b';
    g.fillRect(0, 0, MAP_PX, MAP_PX);
    const line = pts => {
      g.beginPath();
      pts.forEach((p, i) => { const x = (p.x + HALF) * K, y = (p.z + HALF) * K; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    };
    if (RAILS.length > 1) {
      line(RAILS);
      g.setLineDash([2.5, 1.5]); g.strokeStyle = '#3d2c24'; g.lineWidth = 1.4; g.stroke(); g.setLineDash([]);
    }
    if (ROADS.length > 1) {
      line(ROADS);
      g.strokeStyle = '#4f4540'; g.lineWidth = 3.4; g.stroke();
    }
  }

  // Heading-up for the minimap (phi turns the map so the car points up), north-up for the large map.
  // view: {k device px per metre, phi, cx, cz centre in metres, u device px per CSS px, round, labels}
  paint(ctx, W, s, view) {
    const { k, phi, cx, cz, u, round, labels } = view;
    const cs = Math.cos(phi), sn = Math.sin(phi), c0 = W / 2;
    const at = (x, z) => { const dx = (x - cx) * k, dz = (z - cz) * k; return [c0 + dx * cs - dz * sn, c0 + dx * sn + dz * cs]; };
    const rim = c0 - 9 * u;
    const inside = (x, y) => round ? Math.hypot(x - c0, y - c0) <= rim : x >= 0 && y >= 0 && x <= W && y <= W;
    const th = Math.atan2(Math.cos(s.yaw), Math.sin(s.yaw));  // canvas angle of the car's forward vector

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#3b1f18';
    ctx.fillRect(0, 0, W, W);
    ctx.save();
    ctx.translate(c0, c0); ctx.rotate(phi); ctx.scale(k / K, k / K); ctx.translate(-(cx + HALF) * K, -(cz + HALF) * K);
    ctx.drawImage(this.baseCv, 0, 0);
    ctx.drawImage(this.trailCv, 0, 0);
    ctx.restore();

    // edge of the drivable area
    const [ex, ey] = at(0, 0);
    ctx.beginPath(); ctx.arc(ex, ey, EDGE * k, 0, Math.PI * 2);
    ctx.setLineDash([6 * u, 5 * u]); ctx.strokeStyle = 'rgba(255, 240, 220, .5)'; ctx.lineWidth = 1.2 * u; ctx.stroke(); ctx.setLineDash([]);

    for (const st of SITES) {
      const [x, y] = at(st.x, st.z);
      if (!inside(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, 3.2 * u, 0, Math.PI * 2);
      ctx.fillStyle = '#17a7a0'; ctx.strokeStyle = '#04201e'; ctx.lineWidth = u;
      ctx.fill(); ctx.stroke();
      if (labels) { ctx.fillStyle = '#fff'; ctx.font = `700 ${11 * u}px Rubik, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(st.id, x + 6 * u, y); }
    }

    for (const r of s.rivals || []) {
      const [x, y] = at(r.x, r.z);
      if (!inside(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, 3.5 * u, 0, Math.PI * 2);
      ctx.fillStyle = '#f1e3c8'; ctx.strokeStyle = '#2b0a12'; ctx.lineWidth = u;
      ctx.fill(); ctx.stroke();
    }

    if (s.nextGate) {
      let [gx, gy] = at(s.nextGate.x, s.nextGate.z);
      const dx = gx - c0, dy = gy - c0, d = Math.hypot(dx, dy);
      if (d > rim) { gx = c0 + dx * rim / d; gy = c0 + dy * rim / d; }
      const q = 6 * u;
      ctx.beginPath(); ctx.moveTo(gx, gy - q); ctx.lineTo(gx + q, gy); ctx.lineTo(gx, gy + q); ctx.lineTo(gx - q, gy); ctx.closePath();
      ctx.fillStyle = '#17a7a0'; ctx.strokeStyle = '#04201e'; ctx.lineWidth = 1.5 * u;
      ctx.fill(); ctx.stroke();
    }

    // north marker on the rim
    const [nx, ny] = at(cx, cz - 1), nd = Math.hypot(nx - c0, ny - c0);
    if (nd > 0) {
      const px = c0 + (nx - c0) / nd * rim, py = c0 + (ny - c0) / nd * rim;
      ctx.fillStyle = '#ffffff'; ctx.font = `800 ${12 * u}px Rubik, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('N', px, py);
    }

    // the car: arrow pointing along its heading
    const [cxp, cyp] = at(s.x, s.z);
    ctx.save();
    ctx.translate(cxp, cyp); ctx.rotate(th + phi);
    ctx.beginPath();
    ctx.moveTo(8 * u, 0); ctx.lineTo(-6 * u, -5.5 * u); ctx.lineTo(-3 * u, 0); ctx.lineTo(-6 * u, 5.5 * u); ctx.closePath();
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#1a0508'; ctx.lineWidth = 1.5 * u;
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  drawMini(s) {
    const W = this.miniPx, u = this.dpr, ctx = this.mctx;
    const th = Math.atan2(Math.cos(s.yaw), Math.sin(s.yaw));
    ctx.save();
    ctx.beginPath(); ctx.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2); ctx.clip();
    this.paint(ctx, W, s, { k: W / VIEW, phi: -Math.PI / 2 - th, cx: s.x, cz: s.z, u, round: true, labels: false });
    ctx.restore();
    ctx.beginPath(); ctx.arc(W / 2, W / 2, W / 2 - u, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, .85)'; ctx.lineWidth = 2 * u; ctx.stroke();
  }

  toggleBig(force) {
    this.bigOpen = force ?? !this.bigOpen;
    this.el.big.hidden = !this.bigOpen;
    if (this.bigOpen) {
      const css = Math.round(Math.min(BIG_CSS_MAX, Math.min(innerWidth, innerHeight) * 0.9));
      this.bigPx = Math.round(css * this.dpr);
      this.el.bigc.width = this.el.bigc.height = this.bigPx;
      this.el.bigc.style.width = this.el.bigc.style.height = css + 'px';
    }
  }

  // Whole area, north up, with the car's position marked.
  drawBig(s) {
    const W = this.bigPx, u = this.dpr * 1.25;
    this.paint(this.bigctx, W, s, { k: W / WORLD, phi: 0, cx: 0, cz: 0, u, round: false, labels: true });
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
