// Seeded 2D simplex noise + 1D value noise. Deterministic across machines.
import { makeRng } from './rng.js';

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const GRAD = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

export function makeNoise(seed) {
  const rng = makeRng(seed);
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  // simplex2 returns roughly [-1, 1]
  function simplex2(xin, yin) {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s), j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) { const g = GRAD[perm[ii + perm[jj]] & 7]; t0 *= t0; n += t0 * t0 * (g[0] * x0 + g[1] * y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) { const g = GRAD[perm[ii + i1 + perm[jj + j1]] & 7]; t1 *= t1; n += t1 * t1 * (g[0] * x1 + g[1] * y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) { const g = GRAD[perm[ii + 1 + perm[jj + 1]] & 7]; t2 *= t2; n += t2 * t2 * (g[0] * x2 + g[1] * y2); }
    return 70 * n;
  }

  function fbm(x, y, octaves = 4, lac = 2.03, gain = 0.5) {
    let a = 1, f = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) { sum += a * simplex2(x * f + o * 17.3, y * f - o * 9.1); norm += a; a *= gain; f *= lac; }
    return sum / norm;
  }

  // ridged noise for rocky mountain silhouettes
  function ridged(x, y, octaves = 4) {
    let a = 1, f = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) { const n = 1 - Math.abs(simplex2(x * f + o * 31.7, y * f + o * 5.3)); sum += a * n * n; norm += a; a *= 0.5; f *= 2.1; }
    return sum / norm;
  }

  // smooth 1D noise in [-1,1] (cosine interpolated lattice)
  const lattice = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) lattice[i] = rng.next() * 2 - 1;
  function noise1(x) {
    const i = Math.floor(x), f = x - i;
    const a = lattice[i & 1023], b = lattice[(i + 1) & 1023];
    const u = f * f * f * (f * (f * 6 - 15) + 10);
    return a + (b - a) * u;
  }

  return { simplex2, fbm, ridged, noise1 };
}
