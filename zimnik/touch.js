// On-screen steering wheel, pressure-style pedals and a handbrake lever.
// The art is modelled in three.js and rendered once by Touch.paint() at 2x; the SVG below is the fallback until then.
import { touchAt, boxOf } from './turn.js';
const LOCK = 180, CV = .25;             // degrees from centre to full lock (one full turn from side to side), and how much finer it is about the middle
const CSS = `
.pad{position:fixed;inset:0;z-index:5;pointer-events:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;--w:min(230px,44vw,52vh);--u:calc(var(--w)/230)}
.pad[hidden]{display:none}
.pad>*{position:absolute;pointer-events:auto;touch-action:none}
.pad svg{display:block;width:100%;height:100%;overflow:visible;pointer-events:none}
.pad .wheel{width:var(--w);height:var(--w);left:calc(18px + env(safe-area-inset-left));bottom:calc(18px + env(safe-area-inset-bottom));border-radius:50%;filter:drop-shadow(0 5px 10px rgba(0,0,0,.45))}
.pad .wheel svg{will-change:transform}
.pad .ped{bottom:calc(14px + env(safe-area-inset-bottom));perspective:420px}
.pad .ped svg{transform-origin:50% 100%;will-change:transform;filter:drop-shadow(0 5px 8px rgba(0,0,0,.45))}
.pad .gas{right:calc(16px + env(safe-area-inset-right));width:calc(86*var(--u));height:calc(176*var(--u))}
.pad .brk{right:calc(16px + 100*var(--u) + env(safe-area-inset-right));width:calc(112*var(--u));height:calc(124*var(--u))}
.pad .hnd{right:calc(16px + 118*var(--u) + env(safe-area-inset-right));bottom:calc(26px + 132*var(--u) + env(safe-area-inset-bottom));width:calc(76*var(--u));height:calc(96*var(--u))}
.pad .hnd svg{transform-origin:50% 92%;transition:transform .08s}
.pad .wheel,.pad .ped,.pad .hnd{opacity:.86;transition:opacity .18s ease}
.pad .wheel:active,.pad .ped:active,.pad .hnd:active{opacity:1}
.pad .cs{position:absolute;z-index:-1;left:12%;right:12%;bottom:-5%;height:12%;border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.75),rgba(0,0,0,0));opacity:calc(.6 - var(--press,0)*.35);pointer-events:none}
.pad .wheel .cs{left:10%;right:10%;bottom:-3%;height:10%;opacity:.7}
.pad .wheel .glint{position:absolute;inset:0;border-radius:50%;pointer-events:none;background:radial-gradient(ellipse 30% 15% at 32% 22%,rgba(255,255,255,.6),rgba(255,255,255,0) 72%),radial-gradient(ellipse 16% 8% at 70% 82%,rgba(255,255,255,.22),rgba(255,255,255,0) 70%)}
`;
const WHEEL = `<svg viewBox="-115 -115 230 230" aria-hidden="true"><defs><radialGradient id="lea" r=".5"><stop offset=".78" stop-color="#0d0d0e"/><stop offset=".88" stop-color="#3b3a3a"/><stop offset=".95" stop-color="#1b1a1b"/><stop offset="1" stop-color="#050505"/></radialGradient><linearGradient id="alu" y2="1" x2="0"><stop stop-color="#c9ccd0"/><stop offset=".5" stop-color="#84888d"/><stop offset="1" stop-color="#5b5f64"/></linearGradient></defs>
<path fill="url(#alu)" d="M-86-14-28-20Q0-34 28-20L86-14 86 10 30 16 16 34 13 86H-13L-16 34-30 16-86 10Z"/><g fill="#26282b"><circle cx="-56" cy="-2" r="6"/><circle cx="56" cy="-2" r="6"/><circle cy="58" r="6"/></g>
<circle r="96" fill="none" stroke="url(#lea)" stroke-width="0"/><path fill-rule="evenodd" fill="url(#lea)" d="M0-112A112 112 0 1 1 0 112 112 112 0 1 1 0-112ZM0-84A84 84 0 1 0 0 84 84 84 0 1 0 0-84Z"/>
<circle r="98" fill="none" stroke="#7d2230" stroke-width="1.6" stroke-dasharray="5 4"/><path d="M-9-111 9-111 7-85-7-85Z" fill="#17a7a0"/><circle r="27" fill="#151516" stroke="#4a4d51" stroke-width="2"/><path d="M-13 8-4-9 2 2 6-4 13 8Z" fill="#c9ccd0"/></svg>`;
const plate = (w, h, holes) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true"><defs><linearGradient id="pl${w}" x2="0" y2="1"><stop stop-color="#d5d8db"/><stop offset=".55" stop-color="#8f9398"/><stop offset="1" stop-color="#5d6166"/></linearGradient></defs><rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="14" fill="url(#pl${w})" stroke="#2b2d30" stroke-width="3"/>${holes}</svg>`;
const studs = (w, h, nx, ny) => { let s = ''; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) s += `<rect x="${14 + i * (w - 28) / nx + 3}" y="${16 + j * (h - 32) / ny + 3}" width="${(w - 28) / nx - 6}" height="${(h - 32) / ny - 6}" rx="5" fill="#1a1b1d"/>`; return s; };
const LEVER = `<svg viewBox="0 0 76 96" aria-hidden="true"><path d="M27 92 31 34H45L49 92Z" fill="#35373a" stroke="#141516" stroke-width="2"/><rect x="21" y="4" width="34" height="50" rx="16" fill="#17181a" stroke="#6b6f74" stroke-width="2"/><path d="M27 18H49M27 27H49M27 36H49" stroke="#3f4246" stroke-width="3"/><circle cx="38" cy="6" r="6" fill="#b3202f"/></svg>`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---- three.js art: built once, rendered once ----
// Procedural maps: leather grain, leather wear, rubber, and the horn emblem.
function makeTextures(THREE) {
  const mk = (size, draw) => { const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const grain = mk(256, (g, n) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 9000; i++) { const v = (100 + Math.random() * 60) | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * n, Math.random() * n, 1 + Math.random() * 2, 1); }
  });
  const wear = mk(256, (g, n) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * n, y = Math.random() * n, r = 10 + Math.random() * 40, v = (170 + Math.random() * 85) | 0;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${v},${v},${v},.55)`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  });
  const emblem = mk(128, g => {
    g.fillStyle = '#e9eef2'; g.beginPath(); g.moveTo(14, 102); g.lineTo(52, 34); g.lineTo(70, 62); g.lineTo(86, 40); g.lineTo(114, 102); g.closePath(); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(52, 34); g.lineTo(60, 48); g.lineTo(52, 46); g.lineTo(44, 52); g.closePath(); g.fill();
  });
  return { grain, wear, emblem };
}
const M = {
  leather: (THREE, T) => new THREE.MeshStandardMaterial({ color: 0x2a2521, roughness: .6, map: T.wear, bumpMap: T.grain, bumpScale: 2 }),
  brushed: THREE => new THREE.MeshPhysicalMaterial({ color: 0xb4b9be, metalness: 1, roughness: .3, anisotropy: .7 }),
  chrome: THREE => new THREE.MeshStandardMaterial({ color: 0xe6e9ec, metalness: 1, roughness: .12 }),
  rubber: (THREE, T) => new THREE.MeshStandardMaterial({ color: 0x1b1b1e, roughness: .92, map: T.wear, bumpMap: T.grain, bumpScale: 1.5 }),
  stitch: THREE => new THREE.MeshStandardMaterial({ color: 0xd8c79c, roughness: .8 }),
  signal: THREE => new THREE.MeshStandardMaterial({ color: 0xff6a1f, roughness: .45, emissive: 0x7a2a06, emissiveIntensity: .5 }),
};
function roundRect(THREE, W, H, r) {
  const x = -W / 2, y = -H / 2, sh = new THREE.Shape();
  sh.moveTo(x + r, y); sh.lineTo(x + W - r, y); sh.quadraticCurveTo(x + W, y, x + W, y + r); sh.lineTo(x + W, y + H - r);
  sh.quadraticCurveTo(x + W, y + H, x + W - r, y + H); sh.lineTo(x + r, y + H); sh.quadraticCurveTo(x, y + H, x, y + H - r);
  sh.lineTo(x, y + r); sh.quadraticCurveTo(x, y, x + r, y); return sh;
}
function add(THREE, root, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); root.add(m); return m; }

// Steering wheel, centred on the origin, y up. 4x4 rim with stitching, three brushed spokes, horn button.
function buildWheel(THREE, s, T) {
  add(THREE, s, new THREE.TorusGeometry(98, 14, 28, 140), M.leather(THREE, T));
  const st = M.stitch(THREE), dash = new THREE.BoxGeometry(2.2, 6.5, 1.6);
  for (let i = 0; i < 72; i++) {
    const a = i / 72 * Math.PI * 2;
    if (Math.abs(a - Math.PI / 2) < .22) continue;          // gap for the mark
    add(THREE, s, dash, st, Math.cos(a) * 98, Math.sin(a) * 98, 14.4, 0, 0, a);
  }
  add(THREE, s, new THREE.BoxGeometry(9, 12, 3), M.signal(THREE), 0, 98, 15);   // orange mark at top
  const len = 62, brushed = M.brushed(THREE), chrome = M.chrome(THREE);
  for (const ang of [-Math.PI / 2, Math.PI / 6, 5 * Math.PI / 6]) {
    add(THREE, s, new THREE.BoxGeometry(len, 18, 9), brushed, Math.cos(ang) * (24 + len / 2), Math.sin(ang) * (24 + len / 2), 0, 0, 0, ang);
    for (const r of [30, 76]) add(THREE, s, new THREE.CylinderGeometry(4.2, 4.2, 3, 18), chrome, Math.cos(ang) * r, Math.sin(ang) * r, 5.5, Math.PI / 2);
  }
  add(THREE, s, new THREE.CylinderGeometry(26, 26, 10, 48), brushed, 0, 0, 0, Math.PI / 2);
  add(THREE, s, new THREE.CylinderGeometry(19, 19, 4, 40), M.rubber(THREE, T), 0, 0, 7, Math.PI / 2);
  add(THREE, s, new THREE.PlaneGeometry(26, 26), new THREE.MeshStandardMaterial({ map: T.emblem, transparent: true, roughness: .5, metalness: .2 }), 0, 0, 9.3);
}

// Pedal: steel plate with a worn rubber face and studs, on a steel arm. Svg coords: (x, y) from the top left.
function buildPedal(THREE, s, T, w, h, cols, rows) {
  const ph = h * .86 - 6, top = h / 2 - 3, cy = top - ph / 2;   // plate centre in world units; the arm fills the rest
  const plateG = new THREE.ExtrudeGeometry(roundRect(THREE, w - 6, ph, 14), { depth: 6, bevelEnabled: true, bevelThickness: 2.2, bevelSize: 2.2, bevelSegments: 3, curveSegments: 10 });
  plateG.translate(0, 0, -3);
  add(THREE, s, plateG, M.brushed(THREE), 0, cy, 0);
  const rw = w - 22, rh = ph - 16;
  const rubberG = new THREE.ExtrudeGeometry(roundRect(THREE, rw, rh, 10), { depth: 3, bevelEnabled: true, bevelThickness: .8, bevelSize: .8, bevelSegments: 2, curveSegments: 8 });
  rubberG.translate(0, 0, 4.5);
  add(THREE, s, rubberG, M.rubber(THREE, T), 0, cy, 0);
  const stud = new THREE.CylinderGeometry(4.2, 4.6, 2.4, 16), sm = new THREE.MeshStandardMaterial({ color: 0x4d4f55, roughness: .55, metalness: .1 });
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    add(THREE, s, stud, sm, -rw / 2 + (i + .5) * rw / cols, cy + rh / 2 - (j + .5) * rh / rows, 8.6, Math.PI / 2);
  }
  const yb = cy - ph / 2, L = yb + h / 2;                        // arm from the plate down to the bottom edge
  add(THREE, s, new THREE.BoxGeometry(14, L, 9), M.brushed(THREE), 0, yb - L / 2, -8);
}

// Handbrake lever: ribbed grip, steel shaft, chrome button. Svg coords (x, y) from the top left.
function buildLever(THREE, s, T, w, h) {
  const P = (x, y) => [x - w / 2, h / 2 - y];
  const [sx, sy] = P(38, 64);
  add(THREE, s, new THREE.CylinderGeometry(6.5, 8, 60, 24), M.brushed(THREE), sx, sy);
  const [gx, gy] = P(38, 29);
  add(THREE, s, new THREE.CapsuleGeometry(16, 18, 8, 28), M.rubber(THREE, T), gx, gy);
  for (const y of [17, 25, 33, 41]) { const [rx, ry] = P(38, y); add(THREE, s, new THREE.TorusGeometry(16.3, 1.2, 8, 40), new THREE.MeshStandardMaterial({ color: 0x3a3d41, roughness: .7 }), rx, ry, 0, Math.PI / 2); }
  const [bx, by] = P(38, 8);
  add(THREE, s, new THREE.SphereGeometry(7.5, 24, 16), M.chrome(THREE), bx, by, 4);
}

// Renders one part with transparent background at 2x, returns a PNG data URL in svg units.
function renderPart(THREE, renderer, env, build, w, h) {
  const S = 2, W = w * S, H = h * S;
  const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(); scene.environment = env || null;
  scene.add(new THREE.HemisphereLight(0xe8f0f4, 0x1a1410, .6));
  const key = new THREE.DirectionalLight(0xfff4e6, 2); key.position.set(-w * .8, h * .9, 260); scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe9ff, .6); fill.position.set(w * .7, -h * .2, 200); scene.add(fill);
  build(scene);
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, -500, 500); cam.position.z = 100;
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
  const px = new Uint8Array(W * H * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
  rt.dispose();
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);   // GL rows run bottom up
  g.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

export class Touch {
  // state.free is true while no hand holds the wheel: the road then turns it, as in a real car
  // state.low and state.lock mirror the 4L and Lock switches, set by the HUD
  constructor(parent) {
    this.state = { steer: 0, throttle: 0, brake: 0, hand: false, free: true, low: false, lock: false }; this.angle = 0; this.ends = [];
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    const el = this.el = document.createElement('div'); el.className = 'pad'; el.hidden = true;
    el.innerHTML = `<div class="wheel" role="slider" aria-label="Steering wheel">${WHEEL}</div><div class="ped brk" role="button" aria-label="Brake pedal">${plate(112, 124, studs(112, 124, 4, 3))}</div><div class="ped gas" role="button" aria-label="Gas pedal">${plate(86, 176, studs(86, 176, 2, 6))}</div><div class="hnd" role="button" aria-label="Handbrake">${LEVER}</div>`;
    parent.append(el); const q = s => el.querySelector(s); this.rim = q('.wheel svg');
    this.wheel(q('.wheel')); this.pedal(q('.gas'), 'throttle'); this.pedal(q('.brk'), 'brake'); this.lever(q('.hnd'));
    el.addEventListener('contextmenu', e => e.preventDefault()); for (const t of ['touchstart', 'touchmove']) el.addEventListener(t, e => e.cancelable && e.preventDefault(), { passive: false });
    addEventListener('blur', () => this.release()); document.addEventListener('visibilitychange', () => document.hidden && this.release());
  }

  // Renders the parts with three.js into their SVG slots, plus contact shadows and the glint. Call once the sky (and env map) is ready.
  // THREE: the three module; renderer: the main WebGLRenderer; env: a PMREM environment texture, or null.
  async paint(THREE, renderer, env) {
    const T = makeTextures(THREE);
    const parts = [
      ['.wheel svg', 230, 230, -115, -115, s => buildWheel(THREE, s, T)],
      ['.brk svg', 112, 124, 0, 0, s => buildPedal(THREE, s, T, 112, 124, 4, 3)],
      ['.gas svg', 86, 176, 0, 0, s => buildPedal(THREE, s, T, 86, 176, 2, 6)],
      ['.hnd svg', 76, 96, 0, 0, s => buildLever(THREE, s, T, 76, 96)],
    ];
    const prevRT = renderer.getRenderTarget(), prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    try {
      for (const [sel, w, h, x, y, build] of parts) {
        const url = renderPart(THREE, renderer, env, build, w, h);
        this.el.querySelector(sel).innerHTML = `<image href="${url}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"/>`;
      }
    } finally { renderer.setRenderTarget(prevRT); renderer.setClearColor(prevClear, prevAlpha); }
    this.el.querySelector('.wheel').insertAdjacentHTML('beforeend', '<i class="cs"></i><i class="glint"></i>');
    for (const sel of ['.brk', '.gas', '.hnd']) this.el.querySelector(sel).insertAdjacentHTML('beforeend', '<i class="cs"></i>');
  }

  grab(el, down, move, up) {
    let id = null; const end = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; up(); };
    el.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; try { el.setPointerCapture(id); } catch {} down(e); });
    el.addEventListener('pointermove', e => e.pointerId === id && move(e)); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end); this.ends.push(() => end());
  }
  // Turn the rim around its centre, exactly like a real wheel. Brushing against it does nothing: the finger has to land on the wheel and
  // clearly go round it before it takes hold, and it takes hold from there without a jump. A palm resting on it gives way to a finger that turns
  wheel(el) {
    let id = null, held = false, last = 0, swept = 0, cx = 0, cy = 0, R = 1; const at = q => Math.atan2(q.y - cy, q.x - cx) * 57.2958, far = q => Math.hypot(q.x - cx, q.y - cy) / R;
    const end = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; held = false; this.state.free = true; };
    el.addEventListener('pointerdown', e => { if (id !== null && held) return; const b = boxOf(el), q = touchAt(e); cx = b.left + b.width / 2; cy = b.top + b.height / 2; R = b.width / 2; const r = far(q); if (r < .28 || r > 1.12 || Math.max(e.width || 0, e.height || 0) > R * .85) return; id = e.pointerId; try { el.setPointerCapture(id); } catch {} last = at(q); swept = 0; });
    el.addEventListener('pointermove', e => { if (e.pointerId !== id) return; const q = touchAt(e); if (far(q) < .2) { last = at(q); return; } const a = at(q); let d = a - last; if (d > 180) d -= 360; if (d < -180) d += 360; last = a; if (Math.abs(d) > 70) return;      // a second contact, not a turn
      if (!held) { swept += d; if (Math.abs(swept) < 7) return; held = true; this.state.free = false; d = swept - Math.sign(swept) * 7; navigator.vibrate?.(4); }
      this.angle = clamp(this.angle + d, -LOCK, LOCK); this.turn(); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end); this.ends.push(() => end());
  }
  turn() { const k = this.angle / LOCK; { const m = Math.max(0, Math.abs(k) - .02) / .98; this.state.steer = -Math.sign(k) * m * (1 - CV + CV * m); } this.rim.style.transform = `rotate(${this.angle.toFixed(1)}deg)`; }
  // Pedals are analogue: touching half-presses, sliding the finger up presses harder, down eases off.
  // A pressed pedal tilts and sinks in perspective, and its contact shadow softens.
  pedal(el, key) {
    let y0 = 0, v0 = 0; const art = el.querySelector('svg');
    const set = v => {
      this.state[key] = v; el.style.setProperty('--press', v.toFixed(2));
      art.style.transform = `translateY(${(v * 6).toFixed(1)}%) rotateX(${(v * 34).toFixed(1)}deg) scaleY(${(1 - v * .06).toFixed(3)})`;
      art.style.filter = v ? `brightness(${1 - v * .2})` : '';
    };
    this.grab(el, e => { const b = boxOf(el); y0 = touchAt(e).y; v0 = clamp(1.12 - (y0 - b.top) / b.height * .85, .35, 1); set(v0); navigator.vibrate?.(6); }, e => set(clamp(v0 + (y0 - touchAt(e).y) / (el.clientHeight * .7), .06, 1)), () => set(0));
  }
  lever(el) { const art = el.querySelector('svg'), set = v => { this.state.hand = v; art.style.transform = v ? 'rotate(-24deg)' : ''; }; this.grab(el, () => { set(true); navigator.vibrate?.(14); }, () => {}, () => set(false)); }
  // Called every frame. With no hand on it, the wheel spins with the front tyres and the slide.
  follow(dt, front, speed) { if (this.el.hidden || !this.state.free) return; const m = Math.min(1, Math.abs(front)), goal = -Math.sign(front) * (Math.sqrt((1 - CV) ** 2 + 4 * CV * m) - (1 - CV)) / (2 * CV) * LOCK * Math.min(1, speed / 4), a = this.angle + (goal - this.angle) * Math.min(1, dt * (9 + speed * .3)); if (Math.abs(a - this.angle) > .05 || this.state.steer) { this.angle = a; this.rim.style.transform = `rotate(${a.toFixed(1)}deg)`; } this.state.steer = 0; }
  release() { this.ends.forEach(f => f()); this.angle = 0; this.turn(); }
  show(on) { this.el.hidden = !on; if (!on) this.release(); }
}
