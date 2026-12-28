// The controls you hold: steering wheel, brake and gas, gear lever and handbrake. Same on a phone, a tablet and a computer (a mouse can hold them too).
// Every size is in design units, var(--s), measured by turn.js. Touch areas are much larger than the pictures and count from where the finger lands.
import { touchAt, boxOf } from './turn.js';
const LOCK = 180, CV = .25;             // degrees from centre to full lock (one full turn from side to side), and how much finer it is about the middle
const GEARS = ['P', 'R', 'N', 'D'], NOTCH = 53.5;
const art = f => new URL('./tex/ui-' + f + '.webp', import.meta.url).href;
const CSS = `
.pad{position:fixed;inset:0;z-index:5;pointer-events:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.pad[hidden]{display:none}
.pad>*{position:absolute;pointer-events:auto;touch-action:none;cursor:grab}
.pad>*:focus-visible{outline:2px solid #ff6a1f;outline-offset:-4px;border-radius:12px}
.pad img{display:block;position:absolute;pointer-events:none;-webkit-user-drag:none;user-select:none}
.pad .wheel{left:0;bottom:0;width:calc(600*var(--s) + var(--l));height:calc(600*var(--s))}
.pad .wheel i{position:absolute;left:calc(50*var(--s) + var(--l));bottom:calc(52*var(--s));width:calc(462*var(--s));height:calc(462*var(--s));border-radius:50%;filter:drop-shadow(0 4px 9px rgba(0,0,0,.5))}
.pad .wheel img{inset:0;width:100%;height:100%;will-change:transform}
.pad .gas{right:0;bottom:0;width:calc(205*var(--s) + var(--r));height:calc(296*var(--s))}
.pad .gas img{right:calc(48*var(--s) + var(--r));bottom:calc(46*var(--s));width:calc(119*var(--s));height:calc(229*var(--s))}
.pad .brk{right:calc(221*var(--s) + var(--r));bottom:0;width:calc(400*var(--s));height:calc(286*var(--s))}
.pad .brk img{right:calc(24*var(--s));bottom:calc(56*var(--s));width:calc(275*var(--s));height:calc(137*var(--s))}
.pad .ped{perspective:420px}
.pad .ped img{transform-origin:50% 100%;will-change:transform;filter:drop-shadow(0 4px 7px rgba(0,0,0,.5))}
.pad .gate{right:calc(66*var(--s) + var(--r));bottom:calc(305*var(--s) + var(--g));width:calc(250*var(--s));height:calc(346*var(--s));cursor:ns-resize}
.pad .gate>b{position:absolute;left:calc(22*var(--s));top:calc(7*var(--s));width:calc(206*var(--s));height:calc(332*var(--s));filter:drop-shadow(0 4px 8px rgba(0,0,0,.5))}
.pad .gate img{left:0;top:0;width:100%}
.pad .gate .knob{left:calc(76*var(--s));top:calc(168*var(--s));width:calc(112*var(--s));transform:translateY(calc((var(--n,3) - 3)*53.5*var(--s)));transition:transform .15s cubic-bezier(.3,1.5,.6,1);filter:drop-shadow(0 calc(5*var(--s)) calc(5*var(--s)) rgba(0,0,0,.65))}
.pad .gate.drag .knob{transition:none}
.pad .gate span{position:absolute;left:calc(32*var(--s));width:calc(34*var(--s));height:calc(38*var(--s));margin-top:calc(-19*var(--s));display:grid;place-items:center;border-radius:calc(8*var(--s));font:700 calc(27*var(--s))/1 Arial,Helvetica,sans-serif;color:#eceff1}
.pad .gate span.on{color:#c9ffb0;background:rgba(52,150,20,.55);box-shadow:0 0 calc(14*var(--s)) rgba(80,220,40,.6);text-shadow:0 0 calc(8*var(--s)) #7dff4a}
.pad .hnd{right:calc(322*var(--s) + var(--r));bottom:calc(316*var(--s) + var(--g));width:calc(98*var(--m));height:calc(98*var(--m))}
.pad .hnd svg{position:absolute;inset:calc(10*var(--m));width:calc(78*var(--m));height:calc(78*var(--m))}
`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Touch {
  // state.free is true while no hand holds the wheel: the road then turns it, as in a real car
  // onShift(letter) moves the gearbox; the lever itself always shows what the gearbox did
  constructor(parent, onShift) {
    this.state = { steer: 0, throttle: 0, brake: 0, hand: false, free: true, low: false, lock: false }; this.angle = 0; this.ends = []; this.press = {}; this.seen = {}; this.onShift = onShift;
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    const el = this.el = document.createElement('div'), img = (f, c = '') => `<img src="${art(f)}" alt="" draggable="false" class="${c}">`; el.className = 'pad'; el.hidden = true;
    el.innerHTML = `<div class="wheel" role="slider" aria-label="Steering wheel"><i>${img('wheel')}</i></div><div class="ped brk" role="button" aria-label="Brake pedal">${img('brake')}</div><div class="ped gas" role="button" aria-label="Gas pedal">${img('gas')}</div>
      <div class="gate" role="slider" tabindex="0" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="3" aria-label="Gear lever: swipe up or down">` + `<b>${img('gate')}${GEARS.map((g, i) => `<span style="top:calc(${70 + i * NOTCH}*var(--s))">${g}</span>`).join('')}${img('knob', 'knob')}</b></div>
      <div class="hnd key" role="button" aria-label="Handbrake" title="Handbrake (Space)"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.2"/><path d="M4.8 5.5a10 10 0 0 0 0 13M19.2 5.5a10 10 0 0 1 0 13"/><path d="M10.7 15.2V9h1.900a1.85 1.85 0 0 1 0 3.7h-1.900"/></svg></div>`;
    parent.append(el); const q = s => el.querySelector(s); this.rim = q('.wheel img');
    this.wheel(q('.wheel'), q('.wheel i')); this.pedal(q('.gas'), 'throttle'); this.pedal(q('.brk'), 'brake'); this.lever(q('.gate')); this.hold(q('.hnd'));
    el.addEventListener('contextmenu', e => e.preventDefault()); for (const t of ['touchstart', 'touchmove']) el.addEventListener(t, e => e.cancelable && e.preventDefault(), { passive: false });
    addEventListener('blur', () => this.release()); document.addEventListener('visibilitychange', () => document.hidden && this.release());
  }
  grab(el, down, move, up) {
    let id = null; const end = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; up(); };
    el.addEventListener('pointerdown', e => { if (id !== null || e.button > 0) return; id = e.pointerId; try { el.setPointerCapture(id); } catch {} down(e); });
    el.addEventListener('pointermove', e => e.pointerId === id && move(e)); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end); this.ends.push(() => end());
  }
  // Turn the rim around its centre, exactly like a real wheel. Brushing against it does nothing: the finger has to land on the wheel and
  // clearly go round it before it takes hold, and it takes hold from there without a jump. A palm resting on it gives way to a finger that turns
  wheel(el, rim) {
    let id = null, held = false, last = 0, swept = 0, cx = 0, cy = 0, R = 1; const at = q => Math.atan2(q.y - cy, q.x - cx) * 57.2958, far = q => Math.hypot(q.x - cx, q.y - cy) / R;
    const end = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; held = false; this.state.free = true; };
    el.addEventListener('pointerdown', e => { if (id !== null && held) return; const b = boxOf(rim), q = touchAt(e); cx = b.left + b.width / 2; cy = b.top + b.height / 2; R = b.width / 2; const r = far(q); if (r < .28 || Math.max(e.width || 0, e.height || 0) > R * .85) return; id = e.pointerId; try { el.setPointerCapture(id); } catch {} last = at(q); swept = 0; });
    el.addEventListener('pointermove', e => { if (e.pointerId !== id) return; const q = touchAt(e); if (far(q) < .2) { last = at(q); return; } const a = at(q); let d = a - last; if (d > 180) d -= 360; if (d < -180) d += 360; last = a; if (Math.abs(d) > 70) return;      // a second contact, not a turn
      if (!held) { swept += d; if (Math.abs(swept) < 7) return; held = true; this.state.free = false; d = swept - Math.sign(swept) * 7; navigator.vibrate?.(4); }
      this.angle = clamp(this.angle + d, -LOCK, LOCK); this.turn(); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end); this.ends.push(() => end());
  }
  turn() { const k = this.angle / LOCK; { const m = Math.max(0, Math.abs(k) - .02) / .98; this.state.steer = -Math.sign(k) * m * (1 - CV + CV * m); } this.rim.style.transform = `rotate(${this.angle.toFixed(1)}deg)`; }
  // Pedals are analogue and have no fixed point: wherever the finger lands is a firm press, sliding up presses harder, sliding down eases off
  pedal(el, key) {
    let y0 = 0, v0 = 0; const art = el.querySelector('img');
    const show = this.press[key] = v => { art.style.transform = v ? `translateY(${(v * 5).toFixed(1)}%) rotateX(${(v * 32).toFixed(1)}deg) scaleY(${(1 - v * .05).toFixed(3)})` : ''; art.style.filter = v ? `brightness(${(1 - v * .22).toFixed(2)})` : ''; };
    const set = v => { this.state[key] = v; this.seen[key] = v; show(v); };
    this.grab(el, e => { y0 = touchAt(e).y; v0 = .7; set(v0); navigator.vibrate?.(6); }, e => set(clamp(v0 + (y0 - touchAt(e).y) / (art.clientHeight || 90) * (key === 'brake' ? .75 : .55), .08, 1)), () => set(0));
  }
  // The gear lever goes up and down through its notches with the finger, from anywhere on the plate. A short flick moves it one notch; a tap moves nothing.
  // Where the gearbox refuses (reverse at speed), the lever springs back
  lever(el) {
    this.gate = el; this.at = 3; this.lit = el.querySelectorAll('span'); const unit = () => boxOf(el).height / 346 * NOTCH; let y0 = 0, n0 = 3, n = 3, was = 3; const put = v => el.style.setProperty('--n', v.toFixed(3));
    const go = i => { i = clamp(i, 0, 3); if (i !== this.at) this.onShift?.(GEARS[i]); };
    this.grab(el, e => { y0 = touchAt(e).y; n = n0 = was = this.at; el.classList.add('drag'); }, e => { n = clamp(n0 + (touchAt(e).y - y0) / unit(), 0, 3); const r = Math.round(n); put(r + (n - r) * .75); if (r !== was) { was = r; navigator.vibrate?.(9); } },
      () => { el.classList.remove('drag'); let i = Math.round(n); if (i === n0 && Math.abs(n - n0) > .3) i = n0 + Math.sign(n - n0); go(i); put(this.at); });
    el.addEventListener('keydown', e => { const d = e.code === 'ArrowUp' ? -1 : e.code === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); go(this.at + d); } });
    this.gear('D');
  }
  gear(g) { const i = Math.max(0, GEARS.indexOf(g === 'M' ? 'D' : g)); this.at = i; if (!this.gate.classList.contains('drag')) this.gate.style.setProperty('--n', i); this.lit.forEach((s, k) => s.classList.toggle('on', k === i)); this.gate.setAttribute('aria-valuenow', i); this.gate.setAttribute('aria-valuetext', GEARS[i]); }
  hold(el) { const set = v => { this.state.hand = v; el.setAttribute('aria-pressed', String(v)); }; this.grab(el, () => { set(true); navigator.vibrate?.(14); }, () => {}, () => set(false)); }
  // Called every frame. With no hand on it, the wheel spins with the front tyres and the slide.
  follow(dt, front, speed, inp) {
    if (this.el.hidden) return; if (inp) for (const k of ['throttle', 'brake']) if (!this.state[k]) { const v = Math.round((inp[k] || 0) * 20) / 20; if (this.seen[k] !== v) { this.seen[k] = v; this.press[k](v); } }      // keys and pads move the same pedals
    if (!this.state.free) return; const m = Math.min(1, Math.abs(front)), goal = -Math.sign(front) * (Math.sqrt((1 - CV) ** 2 + 4 * CV * m) - (1 - CV)) / (2 * CV) * LOCK * Math.min(1, speed / 4), a = this.angle + (goal - this.angle) * Math.min(1, dt * (9 + speed * .3)); if (Math.abs(a - this.angle) > .05 || this.state.steer) { this.angle = a; this.rim.style.transform = `rotate(${a.toFixed(1)}deg)`; } this.state.steer = 0; }
  release() { this.ends.forEach(f => f()); this.angle = 0; this.turn(); }
  show(on) { this.el.hidden = !on; if (!on) this.release(); }
}
