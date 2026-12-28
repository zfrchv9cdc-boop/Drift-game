// Some phone apps keep every page upright. On a phone held upright the whole game is laid out sideways instead: turn the phone and it fills the screen.
// If the phone itself turns the page, nothing is done.
export const view = { w: 1, h: 1, turned: false };
const phone = () => (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1) && Math.min(screen.width, screen.height) < 600;
const plain = new WeakMap(), SIDE = { left: 'top', top: 'right', right: 'bottom', bottom: 'left' }, SWAP = { width: 'height', height: 'width', portrait: 'landscape', landscape: 'portrait' };
// the same style sheet for a page that lies on its side: width and height trade places wherever they mean the screen
const sideways = css => css.replace(/@media[^{]+/g, m => m.replace(/\b(width|height|portrait|landscape)\b/g, k => SWAP[k])).replace(/([\d.])(d|s|l)?v([wh])\b/g, (_, n, d, a) => n + (d || '') + 'v' + (a === 'w' ? 'h' : 'w')).replace(/safe-area-inset-(left|top|right|bottom)/g, (_, s) => 'safe-area-inset-' + SIDE[s]);
export function turnStyles() { for (const s of document.querySelectorAll('style')) { if (!plain.has(s)) plain.set(s, s.textContent); const want = view.turned ? sideways(plain.get(s)) : plain.get(s); if (s.textContent !== want) s.textContent = want; } }
export function measure() {
  const v = globalThis.visualViewport, z = v && Math.abs(v.scale - 1) < .02, W = innerWidth, H = z ? Math.min(innerHeight, Math.round(v.height)) : innerHeight,      // only what the browser's own bar leaves free
    t = phone() && H > W, b = document.body.style; view.w = t ? H : W; view.h = t ? W : H;
  if (t) Object.assign(b, { position: 'fixed', left: '0', top: '0', width: H + 'px', height: W + 'px', transformOrigin: '0 0', transform: `translateX(${W}px) rotate(90deg)` });
  else if (view.turned) for (const k of ['position', 'left', 'top', 'width', 'height', 'transformOrigin', 'transform']) b[k] = '';
  view.turned = t;
  // design unit of the driving controls: the drawing is 1672 x 941; it shrinks to whichever side is tight and stops growing on big screens
  // --m sizes the small things (map, buttons): on phones they give way to the wheel, pedals and lever. --g lifts the lever into the free height of a tall screen
  const S = document.documentElement.style, small = view.h < 480, s = Math.max(.33, Math.min(view.w / 1672, view.h / 941, matchMedia('(pointer: fine)').matches ? .58 : .67)), spare = Math.max(0, view.h - 941 * s);
  S.setProperty('--s', s.toFixed(4) + 'px'); S.setProperty('--m', (s * (small ? .83 : 1)).toFixed(4) + 'px'); S.setProperty('--g', (small ? 16 * s : Math.min(150, spare * .5)).toFixed(1) + 'px'); turnStyles();
}
// a touch and a box as the turned page sees them
export const touchAt = e => view.turned ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY };
export const boxOf = el => { const b = el.getBoundingClientRect(); return view.turned ? { left: b.top, top: innerWidth - b.right, width: b.height, height: b.width } : b; };
measure(); addEventListener('resize', measure); globalThis.visualViewport?.addEventListener('resize', () => { const h = view.h, w = view.w; measure(); if (h !== view.h || w !== view.w) dispatchEvent(new Event('resize')); });
