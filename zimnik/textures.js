// Loads the baked PBR sets (game/tex, tools/bake_tex.py) into one texture array, so they cost a single texture unit.
// Layers 0-4: colour + height (A). Layers 5-9: normal x, normal y, roughness*AO. Order: NAMES.
// If anything fails to load, uPbrK stays 0 and the procedural look remains.
import * as THREE from 'three';
import { U } from './world.js';
const NAMES = ['snow', 'mud', 'ice', 'trail', 'floor'], M = 256;

function fft(re, im, off, stride, n, sign) {
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j |= b; if (i < j) { const a = off + i * stride, c = off + j * stride; let t = re[a]; re[a] = re[c]; re[c] = t; t = im[a]; im[a] = im[c]; im[c] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const th = sign * 2 * Math.PI / len;
    for (let k = 0; k < len / 2; k++) { const wr = Math.cos(th * k), wi = Math.sin(th * k); for (let i = k; i < n; i += len) { const a = off + i * stride, b = a + (len / 2) * stride, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } } }
}
// height from the normal map: periodic least-squares integration of its slopes
function heights(px, size) {
  const gx = new Float64Array(M * M), gy = new Float64Array(M * M), ix = new Float64Array(M * M), iy = new Float64Array(M * M), k = size / M;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const o = (y * size + x) * 4, nx = px[o] / 127.5 - 1, ny = px[o + 1] / 127.5 - 1, nz = Math.sqrt(Math.max(.05, 1 - nx * nx - ny * ny)), c = ((y / k) | 0) * M + ((x / k) | 0); gx[c] -= nx / nz; gy[c] -= ny / nz; }
  const all = d => { for (let i = 0; i < M; i++) { fft(gx, ix, i * M, 1, M, d); fft(gy, iy, i * M, 1, M, d); } for (let i = 0; i < M; i++) { fft(gx, ix, i, M, M, d); fft(gy, iy, i, M, M, d); } };
  all(-1);
  const re = new Float64Array(M * M), im = new Float64Array(M * M);
  for (let v = 0; v < M; v++) for (let u = 0; u < M; u++) { const o = v * M + u, sx = Math.sin(2 * Math.PI * u / M), sy = Math.sin(2 * Math.PI * v / M), d = sx * sx + sy * sy; if (d > 1e-6) { re[o] = (sx * ix[o] + sy * iy[o]) / d; im[o] = -(sx * gx[o] + sy * gy[o]) / d; } }
  for (let i = 0; i < M; i++) fft(re, im, i * M, 1, M, 1); for (let i = 0; i < M; i++) fft(re, im, i, M, M, 1);
  const s = Float64Array.from(re).sort(), lo = s[M * M * .01 | 0], hi = s[M * M * .99 | 0];
  return (x, y) => { const fx = (x + .5) / k - .5, fy = (y + .5) / k - .5, i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, at = (p, q) => re[((q + M) % M) * M + ((p + M) % M)];
    return Math.max(0, Math.min(1, ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b - lo) / (hi - lo))); };
}

export async function loadPBR(url, lite) {
  const at = typeof url === 'function' ? url : f => url + f, size = lite ? 512 : 1024;
  try {
    const cv = document.createElement('canvas'); cv.width = cv.height = size; const g = cv.getContext('2d', { willReadFrequently: true });
    const imgs = await Promise.all(['c', 'n'].flatMap(s => NAMES.map(n => new THREE.ImageLoader().loadAsync(at(`tex/${n}-${s}.jpg`)))));
    const data = new Uint8Array(size * size * 4 * 10);
    imgs.forEach((im, l) => { g.drawImage(im, 0, 0, size, size); data.set(g.getImageData(0, 0, size, size).data, l * size * size * 4); });
    for (let l = 0; l < 5; l++) {
      const c = data.subarray(l * size * size * 4, (l + 1) * size * size * 4), n = data.subarray((l + 5) * size * size * 4, (l + 6) * size * size * 4), h = heights(n, size), m = [0, 0, 0, 0];
      for (let y = 0, o = 0; y < size; y++) for (let x = 0; x < size; x++, o += 4) { c[o + 3] = h(x, y) * 255; m[0] += c[o]; m[1] += c[o + 1]; m[2] += c[o + 2]; m[3] += n[o + 2]; }
      U.uPbrMean.value[l].fromArray(m).divideScalar(size * size * 255);
    }
    const t = new THREE.DataArrayTexture(data, size, size, 10); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = lite ? 4 : 8; t.needsUpdate = true;
    U.uPbr.value = t; U.uPbrK.value = 1; return true;
  } catch (e) { console.warn('PBR textures unavailable', e?.message || e); return false; }
}

// ground.ktx2: the same 10 layers as loadPBR, at full size with mips, UASTC (transcodes to ASTC/BC/ETC per device).
// Layers 0-4 colour + height (A), 5-9 normal xy + roughness*AO. Height is baked offline from the true height field (tools/bake_tex.py).
// Means per layer (rgb of colour, roughness*AO) are computed by tools/bake_tex.py; they are what loadPBR derives at run time.
const GROUND_MEAN = [
  [0.8939, 0.9221, 0.9523, 0.4360],   // snow
  [0.2921, 0.2428, 0.2031, 0.4521],   // mud
  [0.2117, 0.3606, 0.3628, 0.1287],   // ice
  [0.5884, 0.5676, 0.5266, 0.3681],   // trail
  [0.3917, 0.3490, 0.2691, 0.7465],   // floor
];
export async function loadGround(url, renderer, lite = false) {
  try {
    const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
    const loader = new KTX2Loader().setTranscoderPath(new URL('./basis/', import.meta.url).href).detectSupport(renderer);
    const t = await Promise.race([loader.loadAsync(url), new Promise((_, no) => setTimeout(() => no(Error('took too long')), 15000))]);   // some browsers block the decoder: plain images then
    if (!t.isCompressedArrayTexture || t.image.depth !== 10) throw new Error('ground.ktx2 must hold 10 layers');
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = lite ? 4 : 8; t.needsUpdate = true;
    GROUND_MEAN.forEach((m, l) => U.uPbrMean.value[l].fromArray(m));
    U.uPbr.value = t; U.uPbrK.value = 1; return true;
  } catch (e) {
    console.warn('ground.ktx2 unavailable, falling back to loadPBR', e?.message || e);
    return loadPBR(f => new URL('./' + f, import.meta.url).href, lite);
  }
}
