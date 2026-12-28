// Some phone apps keep every page upright. On a phone held upright the whole game is laid out sideways instead: turn the phone and it fills the screen.
// If the phone itself turns the page, nothing is done.
export const view = { w: 1, h: 1, turned: false };
const phone = () => (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1) && Math.min(screen.width, screen.height) < 600;
const plain = new WeakMap(), SIDE = { left: 'top', top: 'right', right: 'bottom', bottom: 'left' }, SWAP = { width: 'height', height: 'width', portrait: 'landscape', landscape: 'portrait' };
// the same style sheet for a page that lies on its side: width and height trade places wherever they mean the screen
const sideways = css => css.replace(/@media[^{]+/g, m => m.replace(/\b(width|height|portrait|landscape)\b/g, k => SWAP[k])).replace(/([\d.])(d|s|l)?v([wh])\b/g, (_, n, d, a) => n + (d || '') + 'v' + (a === 'w' ? 'h' : 'w')).replace(/safe-area-inset-(left|top|right|bottom)/g, (_, s) => 'safe-area-inset-' + SIDE[s]);
export function turnStyles() { for (const s of document.querySelectorAll('style')) { if (!plain.has(s)) plain.set(s, s.textContent); const want = view.turned ? sideways(plain.get(s)) : plain.get(s); if (s.textContent !== want) s.textContent = want; } }
export function measure() {
  const W = innerWidth, H = innerHeight, t = phone() && H > W, b = document.body.style; view.w = t ? H : W; view.h = t ? W : H;
  if (t) Object.assign(b, { position: 'fixed', left: '0', top: '0', width: H + 'px', height: W + 'px', transformOrigin: '0 0', transform: `translateX(${W}px) rotate(90deg)` });
  else if (view.turned) for (const k of ['position', 'left', 'top', 'width', 'height', 'transformOrigin', 'transform']) b[k] = '';
  view.turned = t; turnStyles();
}
// a touch and a box as the turned page sees them
export const touchAt = e => view.turned ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY };
export const boxOf = el => { const b = el.getBoundingClientRect(); return view.turned ? { left: b.top, top: innerWidth - b.right, width: b.height, height: b.width } : b; };
measure(); addEventListener('resize', measure);
