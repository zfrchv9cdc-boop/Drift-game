// Builds land and shadows off the main thread, nearest tiles first.
import { setSeed, makeTile, putTile, missing, bakeSun } from './land.js';
let at = [0, 0], sun = null, busy = false, dirty = false, last = 0;
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const half = a => { const o = new Uint16Array(a.length); for (let i = 0; i < a.length; i++) { f32[0] = a[i]; const x = u32[0], s = x >>> 16 & 0x8000, e = (x >>> 23 & 255) - 112, m = x >>> 13 & 1023; o[i] = e <= 0 ? s : e >= 31 ? s | 0x7bff : s | e << 10 | m; } return o; };
function bake() { if (!sun) return; dirty = false; last = Date.now(); const b = bakeSun(...sun, ...at), slope = half(b.slope), shade = half(b.shade); postMessage({ slope, shade, at }, [slope.buffer, shade.buffer]); }
function work() { const m = missing(...at); if (m.length) { const t = makeTile(m[0][0], m[0][1]); putTile(t); dirty = true; const c = { tx: t.tx, tz: t.tz, h: t.h, sf: t.sf, tr: t.tr, kd: t.kd }; postMessage({ tile: c, left: m.length - 1 }, [c.h.buffer, c.sf.buffer, c.tr.buffer, c.kd.buffer]); if (dirty && Date.now() - last > 2500 && m.length < 40) bake(); setTimeout(work); } else { if (dirty) bake(); busy = false; } }
onmessage = e => { const d = e.data; if (d.seed !== undefined) setSeed(d.seed); if (d.at) at = d.at; if (d.sun) { sun = d.sun; dirty = true; } if (!busy) { busy = true; setTimeout(work); } };
