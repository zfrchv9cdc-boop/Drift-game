// On-screen steering wheel, pressure-style pedals and a handbrake lever.
const LOCK = 135;                       // degrees of wheel rotation from centre to full lock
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
`;
const WHEEL = `<svg viewBox="-115 -115 230 230" aria-hidden="true"><defs><radialGradient id="lea" r=".5"><stop offset=".78" stop-color="#0d0d0e"/><stop offset=".88" stop-color="#3b3a3a"/><stop offset=".95" stop-color="#1b1a1b"/><stop offset="1" stop-color="#050505"/></radialGradient><linearGradient id="alu" y2="1" x2="0"><stop stop-color="#c9ccd0"/><stop offset=".5" stop-color="#84888d"/><stop offset="1" stop-color="#5b5f64"/></linearGradient></defs>
<path fill="url(#alu)" d="M-86-14-28-20Q0-34 28-20L86-14 86 10 30 16 16 34 13 86H-13L-16 34-30 16-86 10Z"/><g fill="#26282b"><circle cx="-56" cy="-2" r="6"/><circle cx="56" cy="-2" r="6"/><circle cy="58" r="6"/></g>
<circle r="96" fill="none" stroke="url(#lea)" stroke-width="0"/><path fill-rule="evenodd" fill="url(#lea)" d="M0-112A112 112 0 1 1 0 112 112 112 0 1 1 0-112ZM0-84A84 84 0 1 0 0 84 84 84 0 1 0 0-84Z"/>
<circle r="98" fill="none" stroke="#7d2230" stroke-width="1.6" stroke-dasharray="5 4"/><path d="M-9-111 9-111 7-85-7-85Z" fill="#17a7a0"/><circle r="27" fill="#151516" stroke="#4a4d51" stroke-width="2"/><path d="M-13 8-4-9 2 2 6-4 13 8Z" fill="#c9ccd0"/></svg>`;
const plate = (w, h, holes) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true"><defs><linearGradient id="pl${w}" x2="0" y2="1"><stop stop-color="#d5d8db"/><stop offset=".55" stop-color="#8f9398"/><stop offset="1" stop-color="#5d6166"/></linearGradient></defs><rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="14" fill="url(#pl${w})" stroke="#2b2d30" stroke-width="3"/>${holes}</svg>`;
const studs = (w, h, nx, ny) => { let s = ''; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) s += `<rect x="${14 + i * (w - 28) / nx + 3}" y="${16 + j * (h - 32) / ny + 3}" width="${(w - 28) / nx - 6}" height="${(h - 32) / ny - 6}" rx="5" fill="#1a1b1d"/>`; return s; };
const LEVER = `<svg viewBox="0 0 76 96" aria-hidden="true"><path d="M27 92 31 34H45L49 92Z" fill="#35373a" stroke="#141516" stroke-width="2"/><rect x="21" y="4" width="34" height="50" rx="16" fill="#17181a" stroke="#6b6f74" stroke-width="2"/><path d="M27 18H49M27 27H49M27 36H49" stroke="#3f4246" stroke-width="3"/><circle cx="38" cy="6" r="6" fill="#b3202f"/></svg>`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Touch {
  // state.free is true while no hand holds the wheel: the road then turns it, as in a real car
  constructor(parent) {
    this.state = { steer: 0, throttle: 0, brake: 0, hand: false, free: true }; this.angle = 0; this.ends = [];
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    const el = this.el = document.createElement('div'); el.className = 'pad'; el.hidden = true;
    el.innerHTML = `<div class="wheel" role="slider" aria-label="Steering wheel">${WHEEL}</div><div class="ped brk" role="button" aria-label="Brake pedal">${plate(112, 124, studs(112, 124, 4, 3))}</div><div class="ped gas" role="button" aria-label="Gas pedal">${plate(86, 176, studs(86, 176, 2, 6))}</div><div class="hnd" role="button" aria-label="Handbrake">${LEVER}</div>`;
    parent.append(el); const q = s => el.querySelector(s); this.rim = q('.wheel svg');
    this.wheel(q('.wheel')); this.pedal(q('.gas'), 'throttle'); this.pedal(q('.brk'), 'brake'); this.lever(q('.hnd'));
    el.addEventListener('contextmenu', e => e.preventDefault()); for (const t of ['touchstart', 'touchmove']) el.addEventListener(t, e => e.cancelable && e.preventDefault(), { passive: false });
    addEventListener('blur', () => this.release()); document.addEventListener('visibilitychange', () => document.hidden && this.release());
  }
  grab(el, down, move, up) {
    let id = null; const end = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; up(); };
    el.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; try { el.setPointerCapture(id); } catch {} down(e); });
    el.addEventListener('pointermove', e => e.pointerId === id && move(e)); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end); this.ends.push(() => end());
  }
  // Turn the rim around its centre, exactly like a real wheel; grab it anywhere
  wheel(el) {
    let last = 0, cx = 0, cy = 0; const at = e => Math.atan2(e.clientY - cy, e.clientX - cx) * 57.2958;
    this.grab(el, e => { const b = el.getBoundingClientRect(); cx = b.left + b.width / 2; cy = b.top + b.height / 2; last = at(e); this.state.free = false; },
      e => { if (Math.hypot(e.clientX - cx, e.clientY - cy) < 16) return; const a = at(e); let d = a - last; if (d > 180) d -= 360; if (d < -180) d += 360; last = a; this.angle = clamp(this.angle + d, -LOCK, LOCK); this.turn(); }, () => { this.state.free = true; });
  }
  turn() { const k = this.angle / LOCK; this.state.steer = -Math.sign(k) * Math.abs(k) ** 1.15; this.rim.style.transform = `rotate(${this.angle.toFixed(1)}deg)`; }
  // Pedals are analogue: touching half-presses, sliding the finger up presses harder, down eases off
  pedal(el, key) {
    let y0 = 0, v0 = 0; const art = el.querySelector('svg'), set = v => { this.state[key] = v; art.style.transform = `rotateX(${(v * 34).toFixed(1)}deg) scaleY(${(1 - v * .06).toFixed(3)})`; art.style.filter = v ? `brightness(${1 - v * .25})` : ''; };
    this.grab(el, e => { const b = el.getBoundingClientRect(); y0 = e.clientY; v0 = clamp(1.12 - (e.clientY - b.top) / b.height * .85, .35, 1); set(v0); navigator.vibrate?.(6); }, e => set(clamp(v0 + (y0 - e.clientY) / (el.clientHeight * .7), .06, 1)), () => set(0));
  }
  lever(el) { const art = el.querySelector('svg'), set = v => { this.state.hand = v; art.style.transform = v ? 'rotate(-24deg)' : ''; }; this.grab(el, () => { set(true); navigator.vibrate?.(14); }, () => {}, () => set(false)); }
  // Called every frame. With no hand on it, the wheel spins with the front tyres and the slide.
  follow(dt, front, speed) { if (this.el.hidden || !this.state.free) return; const goal = clamp(-front / .6 * LOCK, -LOCK, LOCK) * Math.min(1, speed / 4), a = this.angle + (goal - this.angle) * Math.min(1, dt * (4 + speed * .25)); if (Math.abs(a - this.angle) > .05 || this.state.steer) { this.angle = a; this.rim.style.transform = `rotate(${a.toFixed(1)}deg)`; } this.state.steer = 0; }
  release() { this.ends.forEach(f => f()); this.angle = 0; this.turn(); }
  show(on) { this.el.hidden = !on; if (!on) this.release(); }
}
