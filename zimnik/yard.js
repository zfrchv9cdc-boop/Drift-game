// The garage sheet: tune the engine, watch its power curve change, fit parts.
import { SLIDERS, PARTS } from './garage.js';
import { SPECS } from './specs.js';
function dyno(D, base) {
  const W = 320, H = 132, r0 = 800, r1 = Math.max(D.s.red, base.s.red), top = Math.max(D.T, D.P * 1.6, base.T, base.P * 1.6) * 1.08, X = r => 6 + (r - r0) / (r1 - r0) * (W - 12), Y = v => H - 16 - v / top * (H - 26), path = (d, i, k) => d.pts.map((p, n) => (n ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[i] * k).toFixed(1)).join('');
  let g = ''; for (let r = 1000; r < r1; r += 1000) g += `<path class="grid" d="M${X(r)} 8V${H - 16}"/><text x="${X(r)}" y="${H - 4}">${r}</text>`;
  return `<svg class="dyno" viewBox="0 0 ${W} ${H}" role="img" aria-label="Power curve over engine revs">${g}<path class="was" d="${path(base, 1, 1)}"/><path class="was" d="${path(base, 2, 1.6)}"/><path class="tq" d="${path(D, 1, 1)}"/><path class="hp" d="${path(D, 2, 1.6)}"/></svg><p class="dkey"><span class="tq">${Math.round(D.T)} Nm at ${D.Tr}</span><span class="hp">${Math.round(D.P)} hp at ${D.Pr}</span><span class="was">Dashed: as built</span></p>`;
}
export class Yard {
  constructor(el, garage, car, changed, hush) { Object.assign(this, { el, garage, car, changed, hush, tab: 'engine', open: false });
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; e.stopPropagation(); const d = b.dataset, k = car(); if (d.ytab) this.tab = d.ytab; else if (d.y === 'close') return this.close(); else if (d.y === 'reset') { garage.reset(k); changed(); } else if (d.part) { garage.set(k, d.part, +d.i); changed(); } this.draw(); });
    el.addEventListener('input', e => { const s = e.target.dataset?.slide; if (!s) return; garage.set(car(), s, +e.target.value); changed(); this.graph(); }); }
  show() { this.open = true; this.el.hidden = false; this.hush(true); this.draw(); }
  close() { this.open = false; this.el.hidden = true; this.hush(false); }
  curve() { const k = this.car(); return dyno(this.garage.dyno(k), this.garage.dyno(k, SPECS[k])); }
  graph() { this.el.querySelector('.ygraph').innerHTML = this.curve(); }
  draw() {
    const k = this.car(), c = this.garage.cars[k], tab = (t, n) => `<button type="button" class="btn" data-ytab="${t}" aria-pressed="${t === this.tab}">${n}</button>`;
    this.el.innerHTML = `<div class="panel"><header class="yhead"><h2>${SPECS[k].name}</h2><button type="button" class="btn" data-y="reset">As built</button></header><div class="seg ytabs">${tab('engine', 'Tuning')}${tab('parts', 'Parts')}</div><div class="ybody"><div class="ygraph">${this.curve()}</div><div class="yset">` +
      (this.tab === 'engine' ? Object.entries(SLIDERS).map(([s, [n, a, b]]) => `<label class="yslide"><span>${n}</span><input type="range" min="-2" max="2" step="1" value="${c[s]}" data-slide="${s}"><small>${a}</small><small>${b}</small></label>`).join('')
        : Object.entries(PARTS).map(([p, [n, o]]) => `<div class="ypart"><span class="label">${n}</span><div class="seg">${o.map((t, i) => `<button type="button" class="btn" data-part="${p}" data-i="${i}" aria-pressed="${c[p] === i}">${t}</button>`).join('')}</div></div>`).join('')) + `</div></div><button type="button" class="btn primary" data-y="close">Done</button></div>`;
  }
}
