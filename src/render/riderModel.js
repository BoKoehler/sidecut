// Riders in baggy park outfits, hung on the engine's 15-joint skeleton (or on
// the ragdoll after a slam). Pants, sleeves and the jacket are lofted tubes that
// are rebuilt every frame along the joints, so a knee or an elbow bends as one
// piece of cloth instead of two capsules meeting at a ball. Each tube carries a
// little fixed fold noise in its radius, and the ink pass turns those folds
// into crease lines. Outfits come from a seed (the "fit"), so riders in a party
// look different and the same seed always dresses the same way.
import * as THREE from 'three';
import { inkMaterial, flatMaterial } from './materials.js';
import { setInkId, LAYER_NO_OUTLINE } from './pipeline.js';
import { J } from '../engine/pose.js';
import { JACKETS } from './palette.js';
import { paintCanvas, wobblyRect, letter, seeded } from './geom.js';

const Y = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Vector3();

// ------------------------------------------------------------------ outfits
const PANTS = ['#c8b28a', '#5f6b45', '#3a3d4a', '#2b3a5c', '#b8bcc0', '#e6dcc2', '#26262c', '#8a5a3c', '#6e8fb0', '#a7472f'];
const ACCENTS = ['#e9b53f', '#d9472b', '#2c8a84', '#f2ead8', '#2b2f45', '#7d4a78', '#e8772e', '#d9718f', '#6b8b3a', '#2f53a0', '#9fc3d6'];
const LENSES = [['#e8772e', '#9c3d1d'], ['#3d7fc9', '#1d3f72'], ['#d9718f', '#8a3550'], ['#7fb04a', '#3e5a1f'], ['#e2b53b', '#8c6418'], ['#5a4a7a', '#2a2240']];
const SKIN = ['#e6b48f', '#c98f66', '#f0c9a4', '#a8714c', '#7a4f36', '#dba582'];
const HAIR = ['#3b2a20', '#6b4a2b', '#c99a4b', '#1f1b1a', '#9c4a2a', '#5a3a28'];
export const HEADWEAR = ['beanie', 'pom', 'slouch', 'helmet', 'hood', 'hoodHelmet'];
export const STYLES = ['plain', 'block', 'twotone', 'tall', 'anorak'];

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a, b) => { const x = rgb(a), y = rgb(b); return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) < 90; };

export function makeOutfit(colorIndex, fit = 0) {
  const base = JACKETS[colorIndex % JACKETS.length];
  const rnd = seeded((((fit >>> 0) * 2654435761) ^ (colorIndex * 40503 + 17)) >>> 0);
  for (let i = 0; i < 3; i++) rnd();
  const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
  const accent = (...avoid) => {
    for (let i = 0; i < 12; i++) { const c = pick(ACCENTS); if (!avoid.some((a) => near(a, c))) return c; }
    return '#f2ead8';
  };
  const jacket = base.jacket;
  let pants = pick(PANTS);
  if (near(pants, jacket)) pants = '#3a3d4a';
  const a1 = accent(jacket, pants), a2 = accent(jacket, a1);
  return {
    jacket, pants, accent: a1, accent2: a2,
    gaiter: rnd() < 0.5 ? a2 : accent(jacket),
    gaiterUp: rnd() < 0.5,
    skin: pick(SKIN),
    mitts: rnd() < 0.55 ? '#2b2f45' : a1,
    lens: pick(LENSES),
    hair: pick(HAIR),
    head: pick(HEADWEAR),
    style: pick(STYLES),
    board: base.board,
    // drawn after everything above, so older fits keep their colours
    knees: rnd() < 0.45,           // reinforced knee panels
    cargo: rnd() < 0.6,            // thigh pockets
    patch: Math.floor(rnd() * PATCHES.length) % PATCHES.length,
    hairLong: rnd() < 0.45,        // a ponytail out the back
    toggles: rnd() < 0.75,         // drawcord toggles at the hem
  };
}

const shade = (hex, k) => '#' + rgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join('');

// ------------------------------------------------------------------ patches
// a little sewn-on badge with a doodle, drawn per rider
const PATCHES = ['peak', 'sun', 'star', 'smile', 'bolt', 'wave', 'heart'];
function patchTexture(kind, bg, fg, seed) {
  const rnd = seeded(seed * 31 + 5);
  return paintCanvas(64, 64, (ctx, W) => {
    const j = (v) => v + (rnd() - 0.5) * 2.4;
    ctx.clearRect(0, 0, W, W);
    ctx.fillStyle = bg; wobblyRect(ctx, 5, 5, W - 10, W - 10, rnd, 3); ctx.fill();
    ctx.strokeStyle = '#1f2433'; ctx.lineWidth = 3; ctx.stroke();
    ctx.setLineDash([3, 3]); ctx.lineWidth = 1.6;
    wobblyRect(ctx, 10, 10, W - 20, W - 20, rnd, 2); ctx.stroke(); ctx.setLineDash([]);
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.fillStyle = fg;
    const poly = (pts, fill = true) => {
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(j(x), j(y)) : ctx.moveTo(j(x), j(y))));
      if (fill) { ctx.closePath(); ctx.fill(); } ctx.stroke();
    };
    if (kind === 'peak') { poly([[15, 46], [28, 21], [35, 31], [41, 24], [50, 46]]); poly([[24, 29], [28, 21], [32, 27]], false); }
    else if (kind === 'sun') { ctx.beginPath(); ctx.arc(32, 32, 9, 0, 7); ctx.fill(); ctx.stroke(); for (let i = 0; i < 8; i++) { const a = i * 0.785 + rnd() * 0.2; poly([[32 + Math.cos(a) * 13, 32 + Math.sin(a) * 13], [32 + Math.cos(a) * 19, 32 + Math.sin(a) * 19]], false); } }
    else if (kind === 'star') { const pts = []; for (let i = 0; i < 10; i++) { const a = -1.571 + i * 0.628, r = i % 2 ? 7.5 : 17; pts.push([32 + Math.cos(a) * r, 33 + Math.sin(a) * r]); } poly(pts); }
    else if (kind === 'smile') { ctx.beginPath(); ctx.arc(32, 32, 15, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#1f2433'; ctx.fillRect(j(26), j(26), 3, 5); ctx.fillRect(j(36), j(26), 3, 5); ctx.beginPath(); ctx.arc(32, 33, 8, 0.4, 2.7); ctx.stroke(); }
    else if (kind === 'bolt') poly([[36, 13], [21, 35], [31, 35], [26, 51], [43, 27], [33, 27], [38, 13]]);
    else if (kind === 'wave') { for (let r = 0; r < 3; r++) { const pts = []; for (let i = 0; i <= 8; i++) pts.push([14 + i * 4.5, 24 + r * 9 + Math.sin(i * 1.3 + r) * 3]); poly(pts, false); } }
    else { ctx.beginPath(); ctx.moveTo(32, 47); ctx.bezierCurveTo(10, 32, 18, 14, 32, 25); ctx.bezierCurveTo(46, 14, 54, 32, 32, 47); ctx.fill(); ctx.stroke(); }
  });
}

// ------------------------------------------------------------------ lofted tubes
// n rings of m vertices around a moving centre line. Ring i is written with
// set(); finish() closes the ends and rebuilds normals. bands colour the
// stretch that starts at a ring with another material. windW: how loose the
// cloth is at each ring, for the air pressing and flapping it (see wind()).
class Loft {
  constructor(n, m, materials, { bands = [], capA = 0.5, capB = 0.5, power = 2, seed = 1, windW = null, pressW = null } = {}) {
    this.n = n; this.m = m; this.capA = capA; this.capB = capB;
    this.windW = windW; this.pressW = pressW || windW; this.wd = new THREE.Vector3(); this.wPress = 0; this.wFlut = 0; this.wPh = 0;
    const vCount = n * m + 2;
    this.pos = new Float32Array(vCount * 3);
    this.nrm = new Float32Array(vCount * 3);
    this.ca = new Float32Array(n * 3);
    this.ra = new Float32Array(n);
    this.cs = new Float32Array(m); this.sn = new Float32Array(m);
    for (let k = 0; k < m; k++) {
      const a = (k / m) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      this.cs[k] = Math.sign(c) * Math.pow(Math.abs(c), 2 / power);
      this.sn[k] = Math.sign(s) * Math.pow(Math.abs(s), 2 / power);
    }
    // fold noise: a few low lobes around each ring, different on every ring
    const rnd = seeded(seed * 7919 + 13);
    this.fold = new Float32Array(n * m);
    for (let i = 0; i < n; i++) {
      const p1 = rnd() * 6.28, p2 = rnd() * 6.28, p3 = rnd() * 6.28;
      for (let k = 0; k < m; k++) {
        const a = (k / m) * Math.PI * 2;
        this.fold[i * m + k] = 0.55 * Math.sin(2 * a + p1) + 0.35 * Math.sin(3 * a + p2) + 0.25 * Math.sin(5 * a + p3);
      }
    }
    const matOf = (i) => { let k = 0; for (const [a, b, mi] of bands) if (i >= a && i <= b) k = mi; return k; };
    const per = materials.map(() => []);
    for (let i = 0; i < n - 1; i++) {
      const list = per[matOf(i)];
      for (let k = 0; k < m; k++) {
        const a = i * m + k, b = i * m + (k + 1) % m, c = a + m, d = b + m;
        list.push(a, b, c, b, d, c);
      }
    }
    const A = n * m, B = n * m + 1;
    if (capA !== null) { const list = per[matOf(0)]; for (let k = 0; k < m; k++) list.push(A, (k + 1) % m, k); }
    if (capB !== null) {
      const list = per[matOf(n - 1)], o = (n - 1) * m;
      for (let k = 0; k < m; k++) list.push(B, o + k, o + (k + 1) % m);
    }
    const geo = new THREE.BufferGeometry();
    const idx = [];
    per.forEach((list, mi) => { if (list.length) { geo.addGroup(idx.length, list.length, mi); for (const v of list) idx.push(v); } });
    this.idx = new Uint16Array(idx);
    geo.setIndex(new THREE.BufferAttribute(this.idx, 1));
    this.pAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.nAttr = new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pAttr);
    geo.setAttribute('normal', this.nAttr);
    this.mesh = new THREE.Mesh(geo, materials.length > 1 ? materials : materials[0]);
    this.mesh.frustumCulled = false;
  }

  // Air rushing past at speed: on the windward side the cloth is pressed flat
  // against the body, on the lee side it balloons out and ripples, with waves
  // running back along the tube. d: unit direction the air comes from.
  wind(d, press, flutter, phase) { this.wd.copy(d); this.wPress = press; this.wFlut = flutter; this.wPh = phase; }

  // centre c, cross-section axes X and Y (unit, X x Y = tangent), radii, fold depth
  set(i, c, X, Yv, rx, ry, f = 0) {
    const m = this.m, P = this.pos, F = this.fold;
    this.ca[i * 3] = c.x; this.ca[i * 3 + 1] = c.y; this.ca[i * 3 + 2] = c.z;
    this.ra[i] = (rx + ry) * 0.5;
    const ww = this.windW && (this.wPress + this.wFlut) > 1e-4 ? this.windW[i] : 0;
    const d = this.wd, wx = ww ? X.x * d.x + X.y * d.y + X.z * d.z : 0, wy = ww ? Yv.x * d.x + Yv.y * d.y + Yv.z * d.z : 0;
    const press = this.wPress * (ww ? this.pressW[i] : 0), flut = this.wFlut * ww, ph = this.wPh - i * 0.85, kk = 12.566 / m;
    for (let k = 0; k < m; k++) {
      let w = 1 + f * F[i * m + k];
      if (ww) {
        const r = this.cs[k] * wx + this.sn[k] * wy;   // ~cos between this side and the wind
        w += r > 0 ? -press * r : -flut * r * (0.62 + 0.26 * Math.sin(ph + k * kk) + 0.12 * Math.sin(2.3 * ph - k * kk * 1.5));
      }
      const a = this.cs[k] * rx * w, b = this.sn[k] * ry * w, o = (i * m + k) * 3;
      P[o] = c.x + X.x * a + Yv.x * b;
      P[o + 1] = c.y + X.y * a + Yv.y * b;
      P[o + 2] = c.z + X.z * a + Yv.z * b;
    }
  }

  finish() {
    const { n, m, pos: P, nrm: N, ca, ra, idx } = this;
    // end caps: a centre vertex pushed out along the tube by a fraction of the radius
    const cap = (vi, i0, i1, dome) => {
      const tx = ca[i0 * 3] - ca[i1 * 3], ty = ca[i0 * 3 + 1] - ca[i1 * 3 + 1], tz = ca[i0 * 3 + 2] - ca[i1 * 3 + 2];
      const l = Math.hypot(tx, ty, tz) || 1, d = (dome || 0) * ra[i0] / l;
      P[vi * 3] = ca[i0 * 3] + tx * d; P[vi * 3 + 1] = ca[i0 * 3 + 1] + ty * d; P[vi * 3 + 2] = ca[i0 * 3 + 2] + tz * d;
    };
    cap(n * m, 0, 1, this.capA);
    cap(n * m + 1, n - 1, n - 2, this.capB);
    N.fill(0);
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
      const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz;
      N[b] += nx; N[b + 1] += ny; N[b + 2] += nz;
      N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    for (let v = 0; v < N.length; v += 3) {
      const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
      N[v] /= l; N[v + 1] /= l; N[v + 2] /= l;
    }
    this.pAttr.needsUpdate = true;
    this.nAttr.needsUpdate = true;
  }

  vert(i, k, out) { const o = (i * this.m + k) * 3; return out.set(this.pos[o], this.pos[o + 1], this.pos[o + 2]); }
  normal(i, k, out) { const o = (i * this.m + k) * 3; return out.set(this.nrm[o], this.nrm[o + 1], this.nrm[o + 2]); }
  centre(i, out) { return out.set(this.ca[i * 3], this.ca[i * 3 + 1], this.ca[i * 3 + 2]); }
  // the vertex of ring i that sticks out furthest along dir
  side(i, dir) {
    const m = this.m; let best = 0, bk = 0;
    const cx = this.ca[i * 3], cy = this.ca[i * 3 + 1], cz = this.ca[i * 3 + 2];
    for (let k = 0; k < m; k++) {
      const o = (i * m + k) * 3, v = (this.pos[o] - cx) * dir.x + (this.pos[o + 1] - cy) * dir.y + (this.pos[o + 2] - cz) * dir.z;
      if (v > best || k === 0) { best = v; bk = k; }
    }
    return bk;
  }
}

// ------------------------------------------------------------------ cloth motion
// A loose bit of cloth on a spring, kept as an offset from where the body puts
// it. The body's rest shape already hangs the cloth along the body at one g,
// so what moves it is the rest of the felt gravity (gravity minus the anchor's
// acceleration): it lags when the body jerks, sags into a landing, floats up in
// free fall, and stays put in a carve, where the rider leans so that the felt
// gravity runs down the body. The air streaming past pushes it back too.
// freq (Hz) and zeta set how it rings; max caps the offset.
class Flap {
  constructor(freq, zeta, max, drag) {
    const w = 2 * Math.PI * freq;
    this.k = w * w; this.c = 2 * zeta * w; this.max = max; this.drag = drag;
    this.o = new THREE.Vector3(); this.ov = new THREE.Vector3();
    this.prev = new THREE.Vector3(); this.av = new THREE.Vector3(); this.acc = new THREE.Vector3();
    this.t = new THREE.Vector3(); this.frames = -1;
  }

  // a: anchor (world), air: the air's velocity past the rider (world), up: the body's up
  step(a, dt, air, up) {
    if (this.frames < 0 || this.prev.distanceToSquared(a) > 1.5) {
      this.prev.copy(a); this.av.set(0, 0, 0); this.acc.set(0, 0, 0); this.o.set(0, 0, 0); this.ov.set(0, 0, 0);
      this.frames = 0;
      return this.o;
    }
    const H = Math.min(dt, 1 / 20);
    if (!(H > 1e-4)) return this.o;
    // anchor velocity and acceleration from its path, smoothed so the
    // render-rate jitter of interpolated joints doesn't shake the cloth
    const v = this.t.copy(a).sub(this.prev).multiplyScalar(1 / H);
    this.prev.copy(a);
    const kv = 1 - Math.exp(-H / 0.02), ka = 1 - Math.exp(-H / 0.035);
    const ax = (v.x - this.av.x) * kv / H, ay = (v.y - this.av.y) * kv / H, az = (v.z - this.av.z) * kv / H;
    this.av.addScaledVector(v.sub(this.av), kv);
    if (this.frames++ > 1) {
      this.acc.x += (ax - this.acc.x) * ka; this.acc.y += (ay - this.acc.y) * ka; this.acc.z += (az - this.acc.z) * ka;
      const l = this.acc.length();
      if (l > 70) this.acc.multiplyScalar(70 / l);
    }
    const ws = Math.hypot(air.x, air.y, air.z) * this.drag;
    const fx = -this.acc.x + 9.81 * up.x + air.x * ws;
    const fy = -this.acc.y - 9.81 + 9.81 * up.y + air.y * ws;
    const fz = -this.acc.z + 9.81 * up.z + air.z * ws;
    const o = this.o, ov = this.ov, h = H / 2;
    for (let s = 0; s < 2; s++) {
      ov.x += (fx - this.k * o.x - this.c * ov.x) * h;
      ov.y += (fy - this.k * o.y - this.c * ov.y) * h;
      ov.z += (fz - this.k * o.z - this.c * ov.z) * h;
      o.addScaledVector(ov, h);
    }
    const l = o.length();
    if (l > this.max) {
      o.multiplyScalar(this.max / l);
      const out = ov.dot(o) / (this.max * this.max);
      if (out > 0) ov.addScaledVector(o, -out);
    }
    return o;
  }
}

// A cord (hood string, hem toggle, ponytail): a short Verlet chain hanging
// from a point on the body, with gravity, air drag and a little flutter at
// speed, kept out of the body by keep(p). Drawn as a thin tube.
class Cord {
  // drag: air drag per unit speed (a light string streams back, a ponytail swings)
  constructor(n, len, radii, mat, { m = 4, seed = 1, bead = null, drag = 0.06 } = {}) {
    this.n = n; this.seg = len / (n - 1); this.radii = radii; this.seed = seed; this.drag = drag;
    this.p = vecs(n); this.q = vecs(n); this.a0 = new THREE.Vector3(); this.ready = false;
    this.loft = new Loft(n, m, [mat], { capA: 0.3, capB: 0.8, seed });
    this.loft.fold.fill(0);
    this.bead = bead;
    this.T = new THREE.Vector3(); this.X = new THREE.Vector3(); this.Yv = new THREE.Vector3(); this.d = new THREE.Vector3();
  }

  // a: where it is sewn on; hang: the way it falls on a still rider; v: the
  // rider's velocity; side: an axis across the cord for the flutter; t: time (s)
  step(a, hang, dt, v, side, t, keep, ref) {
    const { n, p, q, seg, d } = this;
    if (!this.ready || this.a0.distanceToSquared(a) > 1.5) {
      for (let i = 0; i < n; i++) { p[i].copy(a).addScaledVector(hang, seg * i); q[i].copy(p[i]); }
      this.a0.copy(a); this.ready = true;
    }
    const steps = 3, H = Math.min(dt, 1 / 20), h = H / steps;
    if (h > 1e-5) {
      const buzz = 7 * Math.min(1, Math.hypot(v.x, v.y, v.z) / 14), relax = Math.exp(-4 * h);
      for (let s = 1; s <= steps; s++) {
        p[0].copy(this.a0).lerp(a, s / steps);
        for (let i = 1; i < n; i++) {
          const P = p[i], Q = q[i];
          let vx = (P.x - Q.x) / h, vy = (P.y - Q.y) / h, vz = (P.z - Q.z) / h;
          const cd = this.drag * Math.hypot(vx, vy, vz);
          const f = buzz * Math.sin(t * 27 + i * 1.9 + this.seed * 2.3) * i / (n - 1);
          vx = v.x + (vx - v.x) * relax + (-cd * vx + side.x * f) * h;
          vy = v.y + (vy - v.y) * relax + (-9.81 - cd * vy + side.y * f) * h;
          vz = v.z + (vz - v.z) * relax + (-cd * vz + side.z * f) * h;
          Q.copy(P);
          P.x += vx * h; P.y += vy * h; P.z += vz * h;
        }
        for (let it = 0; it < 3; it++) {
          for (let i = 1; i < n; i++) {
            const A = p[i - 1], B = p[i];
            d.copy(B).sub(A);
            const L = d.length() || 1e-6, c = (L - seg) / L;
            if (i === 1) B.addScaledVector(d, -c);
            else { A.addScaledVector(d, c * 0.5); B.addScaledVector(d, -c * 0.5); }
          }
          if (keep) for (let i = 1; i < n; i++) keep(p[i]);
        }
      }
      this.a0.copy(a);
    }
    const { T, X, Yv } = this;
    for (let i = 0; i < n; i++) {
      T.copy(p[Math.min(i + 1, n - 1)]).sub(p[Math.max(i - 1, 0)]).normalize();
      X.crossVectors(T, ref);
      if (X.lengthSq() < 1e-6) X.crossVectors(T, Y);
      X.normalize(); Yv.crossVectors(T, X);
      const r = this.radii[Math.min(i, this.radii.length - 1)];
      this.loft.set(i, p[i], X, Yv, r, r, 0);
    }
    this.loft.finish();
    if (this.bead) this.bead.position.copy(p[n - 1]);
  }
}

// A limb: rings at distances along hip→knee→ankle (or shoulder→elbow→wrist),
// with the joint corner rounded off like cloth folding over a knee.
// table rows: [segment 0|1, fraction along that segment, radius, fold depth]
class Limb {
  constructor(table, materials, opts, hint) {
    this.table = table;
    this.loft = new Loft(table.length, opts.m || 12, materials, opts);
    this.axis = hint.clone().normalize();
    this.hang = opts.hang || 0;     // the last rings hang level (pant hems)
    this.offW = opts.offW || null;  // how far each ring follows the cloth offset `off`
    this.off = new THREE.Vector3();
    this.P = new THREE.Vector3(); this.T = new THREE.Vector3(); this.X = new THREE.Vector3(); this.Yv = new THREE.Vector3();
    this.u1 = new THREE.Vector3(); this.u2 = new THREE.Vector3(); this.n = new THREE.Vector3();
    this.p1 = new THREE.Vector3(); this.p2 = new THREE.Vector3();
  }

  // A, B, C: joints. hint: rough bend axis, used while the limb is straight.
  // up: the direction hems hang from
  update(A, B, C, hint, up, top = null) {
    const { u1, u2, n, P, T, X, Yv, p1, p2 } = this;
    u1.copy(B).sub(A); const L1 = u1.length() || 1e-4; u1.multiplyScalar(1 / L1);
    u2.copy(C).sub(B); const L2 = u2.length() || 1e-4; u2.multiplyScalar(1 / L2);
    // bend axis, held steady while the limb is nearly straight
    n.crossVectors(u1, u2);
    const s = n.length();
    const w = Math.min(1, Math.max(0, (s - 0.03) / 0.15));
    if (s > 1e-5) n.multiplyScalar(1 / s); else n.copy(this.axis);
    if (n.dot(this.axis) < 0 && w < 1) n.multiplyScalar(-1);
    const hs = hint.dot(this.axis) < 0 ? -0.02 : 0.02;
    this.axis.lerp(n, w).addScaledVector(hint, hs * (1 - w)).normalize();
    const rr = Math.min(0.11, 0.42 * L1, 0.42 * L2);
    p1.copy(B).addScaledVector(u1, -rr); p2.copy(B).addScaledVector(u2, rr);
    const rows = this.table, last = rows.length - 1;
    for (let i = 0; i <= last; i++) {
      const [seg, f, r, fold] = rows[i];
      const d = seg === 0 ? f * L1 : L1 + f * L2;
      if (d < 0 && top) { P.copy(A).addScaledVector(top, -d); T.copy(top).multiplyScalar(-1).lerp(u1, 0.35).normalize(); }
      else if (d <= L1 - rr) { P.copy(A).addScaledVector(u1, d); T.copy(u1); }
      else if (d >= L1 + rr) { P.copy(B).addScaledVector(u2, d - L1); T.copy(u2); }
      else {
        const t = (d - (L1 - rr)) / (2 * rr), a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
        P.set(p1.x * a + B.x * b + p2.x * c, p1.y * a + B.y * b + p2.y * c, p1.z * a + B.z * b + p2.z * c);
        T.copy(u1).multiplyScalar(1 - t).addScaledVector(u2, t).normalize();
      }
      if (this.hang && up && i > last - this.hang) {
        const k = 0.75 * (i - (last - this.hang)) / this.hang;
        T.multiplyScalar(1 - k).addScaledVector(up, T.dot(up) < 0 ? -k : k).normalize();
      }
      X.copy(this.axis).addScaledVector(T, -this.axis.dot(T)).normalize();
      Yv.crossVectors(T, X);
      if (this.offW) P.addScaledVector(this.off, this.offW[i]);
      this.loft.set(i, P, X, Yv, r, r, fold);
    }
    this.loft.finish();
  }
}

const HIP = 0.085;   // hip joints either side of the pelvis
const LAP_TOP = 0.08; // below this height the jacket starts to rest on the thighs
const LEG = [
  [0, -0.32, 0.09, 0],
  [0, 0.0, 0.106, 0.02],
  [0, 0.24, 0.133, 0.05],
  [0, 0.5, 0.131, 0.05],
  [0, 0.72, 0.127, 0.06],
  [0, 0.88, 0.123, 0.07],
  [1, 0.0, 0.126, 0.08],
  [1, 0.13, 0.123, 0.07],
  [1, 0.3, 0.119, 0.05],
  [1, 0.5, 0.121, 0.05],
  [1, 0.66, 0.125, 0.06],
  [1, 0.76, 0.133, 0.09],
  [1, 0.83, 0.126, 0.05],
  [1, 0.9, 0.137, 0.09],
  [1, 0.96, 0.133, 0.05],
  [1, 1.03, 0.146, 0.04],
];
const ARM = [
  [0, -0.2, 0.07, 0],
  [0, 0.0, 0.088, 0.03],
  [0, 0.3, 0.085, 0.05],
  [0, 0.6, 0.081, 0.05],
  [0, 0.86, 0.081, 0.07],
  [1, 0.0, 0.083, 0.08],
  [1, 0.16, 0.081, 0.06],
  [1, 0.4, 0.078, 0.05],
  [1, 0.64, 0.079, 0.05],
  [1, 0.8, 0.083, 0.06],
  [1, 0.9, 0.087, 0.03],
  [1, 0.97, 0.084, 0],
];
// [height along the spine from the pelvis (m), half width, half depth, fold, forward offset]
const TORSO = [
  [-0.22, 0.205, 0.152, 0.03, -0.01],
  [-0.18, 0.208, 0.153, 0.04, -0.01],
  [-0.1, 0.205, 0.149, 0.05, 0],
  [0.0, 0.2, 0.146, 0.05, 0.005],
  [0.1, 0.205, 0.149, 0.05, 0.01],
  [0.19, 0.214, 0.153, 0.04, 0.012],
  [0.27, 0.218, 0.15, 0.03, 0.005],
  [0.33, 0.205, 0.136, 0.02, -0.005],
  [0.37, 0.165, 0.116, 0.01, 0],
  [0.405, 0.1, 0.086, 0, 0.01],
  [0.43, 0.08, 0.074, 0, 0.015],
  [0.47, 0.076, 0.071, 0, 0.02],
];
// How loose the cloth is ring by ring. WIND_*: how much the air can press and
// flap it (cuffs, waist and shoulders are held, the middles are baggy).
// SWAY_*: how far each ring follows the cloth spring (the knee and the boot
// hold the pants; the hem of the jacket swings most).
const F32 = (a) => new Float32Array(a);
const WIND_LEG = F32([0, 0.15, 0.3, 0.35, 0.4, 0.5, 0.55, 0.6, 0.85, 1, 1, 1, 0.9, 0.65, 0.45, 0.3]);
const SWAY_LEG = F32([0, 0, 0.12, 0.2, 0.2, 0.1, 0, 0.1, 0.35, 0.65, 0.9, 1, 0.9, 0.6, 0.3, 0.12]);
const WIND_ARM = F32([0, 0.4, 0.8, 0.9, 0.8, 0.55, 0.75, 1, 1, 0.75, 0.3, 0]);
const SWAY_ARM = F32([0, 0, 0.05, 0.12, 0.12, 0.05, 0.3, 0.6, 0.85, 0.75, 0.4, 0]);
const WIND_TORSO = F32([1, 1, 0.9, 0.8, 0.7, 0.6, 0.45, 0.3, 0.1, 0, 0, 0]);
const PRESS_TORSO = F32([0.3, 0.3, 0.35, 0.45, 0.6, 0.6, 0.45, 0.3, 0.1, 0, 0, 0]);   // the legs inside hold the hem out
const SWAY_TORSO = [1, 0.85, 0.5, 0.2, 0.05, 0, 0, 0, 0, 0, 0, 0];

// ------------------------------------------------------------------ board
function boardGeometry() {
  const L = 1.56, W = 0.27, waist = 0.245, tip = 0.13;
  const shape = new THREE.Shape();
  const half = L / 2;
  const pts = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const z = -half + tip + (L - 2 * tip) * i / n;
    const t = (z) / (half - tip);
    const w = waist / 2 + (W - waist) / 2 * t * t;
    pts.push([w, z]);
  }
  shape.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts) shape.lineTo(p[0], p[1]);
  shape.absarc(0, half - tip, W / 2, 0, Math.PI, false);
  for (let i = pts.length - 1; i >= 0; i--) shape.lineTo(-pts[i][0], pts[i][1]);
  shape.absarc(0, -half + tip, W / 2, Math.PI, Math.PI * 2, false);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.006, bevelSegments: 1, curveSegments: 10 });
  g.rotateX(Math.PI / 2);
  g.translate(0, 0.022, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const k = Math.max(0, Math.abs(z) - (half - 0.2));
    p.setY(i, p.getY(i) + k * k * 2.2);
  }
  g.computeVertexNormals();
  return g;
}

function boardTexture(colors, seed) {
  const rnd = seeded(seed);
  return paintCanvas(64, 512, (ctx, W, H) => {
    ctx.fillStyle = colors.board; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f2ead8';
    ctx.fillRect(0, H * 0.46, W, 18);
    ctx.fillStyle = 'rgba(31,36,51,0.85)';
    for (let i = 0; i < 9; i++) ctx.fillRect(W * 0.2 + rnd() * W * 0.6, 40 + rnd() * (H - 80), 3 + rnd() * 4, 3 + rnd() * 4);
  });
}

const mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; return m; };
const ball = (r, w = 12, h = 9) => new THREE.SphereGeometry(r, w, h);
const vecs = (n) => Array.from({ length: n }, () => new THREE.Vector3());

export class RiderModel {
  constructor({ colorIndex = 0, name = '', showTag = false, fit = 0 } = {}) {
    this.group = new THREE.Group();
    const o = this.outfit = makeOutfit(colorIndex, fit);
    this.colors = { ...JACKETS[colorIndex % JACKETS.length], jacket: o.jacket };
    const seed = ((fit >>> 0) + colorIndex * 101) % 100003;

    const M = (color, opts = {}) => inkMaterial({ color, hatchFreq: 16, ...opts });
    const jacket = M(o.jacket), accent = M(o.accent), accent2 = M(o.accent2, { hatchAmt: 0.3 });
    const pants = M(o.pants, { hatchAmt: 0.6 });
    const hair = M(o.hair, { hatchFreq: 20 });
    const skin = M(o.skin, { hatchFreq: 18, hatchAmt: 0.5 });
    const dark = M('#2b2f45', { hatchAmt: 0.3 });
    const gaiter = M(o.gaiter, { hatchFreq: 18 });
    const mitt = M(o.mitts, { hatchAmt: 0.4 });
    const lens = M(o.lens[0], { shadow: o.lens[1], hatchAmt: 0 });
    const hoodIn = M(o.jacket, { side: THREE.DoubleSide });
    const bootMat = M(o.style === 'twotone' ? '#e6dcc2' : '#3a3530', { hatchAmt: 0.5 });
    this.materials = [jacket, accent, accent2, pants, hair, skin, dark, gaiter, mitt, lens, hoodIn, bootMat];

    // --- cloth
    const plainSleeves = o.style === 'plain' || o.style === 'tall';
    const sleeveBands = o.style === 'twotone' ? [[0, 11, 1]] : o.style === 'block' ? [[8, 11, 1]] : [[9, 11, 1]];
    const sleeveMats = plainSleeves ? [jacket, jacket] : [jacket, accent];
    const ax = new THREE.Vector3(0, 0, 1), ay = new THREE.Vector3(0, 1, 0);
    const knee = M(shade(o.pants, 0.8), { hatchAmt: 0.6 });
    const legOpts = { capA: 0.6, capB: 0, hang: 3, windW: WIND_LEG, offW: SWAY_LEG, bands: o.knees ? [[5, 6, 1]] : [] };
    this.legF = new Limb(LEG, [pants, knee], { ...legOpts, seed: seed + 1 }, ax);
    this.legB = new Limb(LEG, [pants, knee], { ...legOpts, seed: seed + 2 }, ax);
    const armOpts = { m: 10, capA: 0.6, capB: 0.25, bands: sleeveBands, windW: WIND_ARM, offW: SWAY_ARM };
    this.armF = new Limb(ARM, sleeveMats, { ...armOpts, seed: seed + 3 }, ay);
    this.armB = new Limb(ARM, sleeveMats, { ...armOpts, seed: seed + 4 }, ay);
    const torsoBands = o.style === 'block' ? [[4, 6, 1]] : o.style === 'twotone' ? [[0, 1, 1]] : [];
    this.torsoRows = TORSO.map((r) => r.slice());
    if (o.style === 'tall') { this.torsoRows[0][0] = -0.36; this.torsoRows[1][0] = -0.3; this.torsoRows[2][0] = -0.16; }
    this.torso = new Loft(TORSO.length, 16, [jacket, accent], { bands: torsoBands, capA: 0, capB: 0.4, power: 2.6, seed: seed + 5, windW: WIND_TORSO, pressW: PRESS_TORSO });
    for (const part of [this.legF.loft, this.legB.loft, this.armF.loft, this.armB.loft, this.torso]) this.group.add(part.mesh);

    // cloth springs: [Hz, damping ratio, max offset (m), air drag]
    this.flapJacket = new Flap(2.8, 0.2, 0.06, 0.05);
    this.flapLegF = new Flap(3.6, 0.2, 0.028, 0.045); this.flapLegB = new Flap(3.6, 0.2, 0.028, 0.045);
    this.flapArmF = new Flap(3.2, 0.2, 0.022, 0.05); this.flapArmB = new Flap(3.2, 0.2, 0.022, 0.05);
    this.flapHood = new Flap(2.1, 0.15, 0.045, 0.03);
    this.flare = 0; this.flareV = 0; this.spin = 0; this.prevSAx = new THREE.Vector3(); this.hasSAx = false;
    this.time = 0; this.windPh = 0;
    this.jOff = new THREE.Vector3(); this.air = new THREE.Vector3(); this.windDir = new THREE.Vector3();

    // zip placket down the front (half zip on an anorak), and its pull
    const zipMat = M(shade(o.jacket, 0.78), { hatchAmt: 0.5 });
    this.zipRows = o.style === 'anorak' ? [5, 6, 7, 8, 9, 10] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    this.zip = new Loft(this.zipRows.length, 4, [zipMat], { capA: 0.3, capB: 0.3, seed: seed + 6 });
    this.zip.fold.fill(0);
    this.group.add(this.zip.mesh);
    this.zipPull = mesh(new THREE.BoxGeometry(0.014, 0.03, 0.007), accent2);
    this.group.add(this.zipPull);

    // a sewn-on badge with a doodle on the chest
    this.patchTex = patchTexture(PATCHES[o.patch], o.accent2 === '#f2ead8' ? o.accent : '#f2ead8', o.accent2 === '#f2ead8' ? '#f2ead8' : o.accent2, seed);
    this.patch = mesh(new THREE.PlaneGeometry(0.072, 0.072), flatMaterial('#ffffff', { map: this.patchTex, cutout: true }));
    this.patch.layers.set(LAYER_NO_OUTLINE);
    this.group.add(this.patch);
    this.materials.push(zipMat, knee, this.patch.material);

    // cargo pockets on the outside of each thigh
    this.cargo = [];
    this.thighR = o.cargo ? 0.16 : 0.142;   // what the jacket hem has to clear round each thigh
    if (o.cargo) {
      const pm = M(shade(o.pants, 0.88), { hatchAmt: 0.6 });
      this.materials.push(pm);
      for (let i = 0; i < 2; i++) {
        const g = new THREE.Group();
        const body = mesh(new THREE.BoxGeometry(0.09, 0.11, 0.02), pm); body.position.y = -0.012; g.add(body);
        const flap = mesh(new THREE.BoxGeometry(0.096, 0.034, 0.026), pm); flap.position.set(0, 0.04, 0.002); g.add(flap);
        this.group.add(g); this.cargo.push(g);
      }
    }

    // kangaroo pouch, and a hood bunched behind the neck
    this.pocket = null;
    if (o.style === 'anorak') {
      this.pocket = mesh(ball(1, 12, 6), accent);
      this.pocket.scale.set(0.13, 0.075, 0.035);
      this.group.add(this.pocket);
    }
    const hoodUp = o.head === 'hood' || o.head === 'hoodHelmet';
    this.hoodDown = null;
    if (!hoodUp && o.style !== 'block') {
      this.hoodDown = mesh(ball(1, 12, 8), jacket);
      this.hoodDown.scale.set(0.16, 0.075, 0.1);
      this.group.add(this.hoodDown);
    }

    // --- head (local: +z forward, +y up)
    this.head = new THREE.Group();
    this.head.scale.setScalar(1.1);
    this.group.add(this.head);
    const add = (parent, geo, mat, x = 0, y = 0, z = 0) => { const m = mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
    add(this.head, ball(0.112, 14, 10), hair, 0, 0, -0.012).scale.set(1, 1.06, 1.02);
    add(this.head, ball(0.108, 14, 10), skin, 0, -0.008, 0.008).scale.set(0.98, 1.06, 1.02);
    const gz = o.gaiterUp
      ? [[0.082, -0.17], [0.092, -0.1], [0.108, -0.06], [0.113, -0.03], [0.108, -0.006]]
      : [[0.082, -0.17], [0.094, -0.12], [0.104, -0.085], [0.1, -0.07]];
    add(this.head, new THREE.LatheGeometry(gz.map(([r, y]) => new THREE.Vector2(r, y)), 14), gaiter, 0, 0, 0.004).scale.set(1, 1, 1.1);
    // goggles: a strap, a frame and a curved lens
    add(this.head, new THREE.TorusGeometry(0.121, 0.012, 5, 22).rotateX(Math.PI / 2), accent2, 0, 0.02, -0.004);
    add(this.head, new THREE.CylinderGeometry(0.131, 0.131, 0.074, 18, 1, true, -1.3, 2.6), dark, 0, 0.022, 0.006);
    add(this.head, new THREE.CylinderGeometry(0.135, 0.135, 0.058, 18, 1, true, -1.08, 2.16), lens, 0, 0.022, 0.006);
    this.pom = null;
    const hw = o.head;
    if (hw === 'helmet' || hw === 'hoodHelmet') {
      add(this.head, new THREE.SphereGeometry(0.142, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), accent, 0, 0.062, -0.006).scale.set(1, 0.95, 1.1);
      add(this.head, new THREE.CylinderGeometry(0.143, 0.146, 0.03, 18, 1, true), dark, 0, 0.065, -0.006).scale.set(1, 1, 1.1);
    } else {
      const slouch = hw === 'slouch';
      const dome = add(this.head, new THREE.SphereGeometry(0.122, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), accent, 0, 0.06, slouch ? -0.012 : 0);
      dome.scale.set(1, slouch ? 1.55 : 1.12, 1.02);
      if (slouch) dome.rotation.x = -0.32;
      add(this.head, new THREE.CylinderGeometry(0.125, 0.127, 0.046, 16, 1, true), accent, 0, 0.074, 0);
      if (hw === 'pom') { this.pom = mesh(ball(0.048, 9, 7), accent2); this.group.add(this.pom); }
    }
    if (hoodUp) {
      const r = hw === 'hoodHelmet' ? 0.17 : 0.158;
      add(this.head, new THREE.SphereGeometry(r, 16, 10, Math.PI / 2 + 1.22, Math.PI * 2 - 2.44, 0, Math.PI * 0.64), hoodIn, 0, 0.035, -0.03).scale.set(1.02, 1.1, 1.1);
    }
    this.pomPos = new THREE.Vector3(); this.pomVel = new THREE.Vector3(); this.pomInit = false;

    // cords: hood strings, drawcord toggles at the hem, a ponytail
    const cordMat = M(o.accent2 === o.jacket ? '#f2ead8' : o.accent2, { hatchAmt: 0.2 });
    this.materials.push(cordMat);
    this.cords = [];
    const cord = (kind, n, len, radii, mat, opts) => { const c = new Cord(n, len, radii, mat, opts); c.kind = kind; this.cords.push(c); this.group.add(c.loft.mesh); if (c.bead) this.group.add(c.bead); return c; };
    if (hoodUp || this.hoodDown) {
      for (const sgn of [1, -1]) {
        const c = cord('string', 5, 0.15, [0.0055], cordMat, { seed: seed + 7 + sgn, drag: 0.05, bead: mesh(ball(0.009, 6, 5), dark) });
        c.sgn = sgn;
      }
    }
    if (o.toggles) {
      for (const sgn of [1, -1]) {
        const c = cord('toggle', 3, 0.065, [0.005], dark, { seed: seed + 11 + sgn, drag: 0.08, bead: mesh(ball(0.015, 7, 5), accent) });
        c.sgn = sgn; c.bead.scale.set(1, 1.5, 1);
      }
    }
    if (o.hairLong && !hoodUp) cord('pony', 5, 0.17, [0.03, 0.03, 0.026, 0.02, 0.011], hair, { m: 6, seed: seed + 13, drag: 0.035 });
    // the body the cords can't pass through, refreshed every frame
    this.kPel = new THREE.Vector3(); this.kTop = new THREE.Vector3(); this.kHead = new THREE.Vector3(); this.kD = new THREE.Vector3();
    this.keep = (P) => {
      const d = this.kD.copy(P).sub(this.kHead);
      let l = d.lengthSq();
      if (l < 0.137 * 0.137) P.copy(this.kHead).addScaledVector(d, 0.137 / Math.sqrt(l || 1e-8));
      const A = this.kPel, B = this.kTop;
      const bx = B.x - A.x, by = B.y - A.y, bz = B.z - A.z;
      let t = ((P.x - A.x) * bx + (P.y - A.y) * by + (P.z - A.z) * bz) / (bx * bx + by * by + bz * bz || 1);
      t = Math.max(0, Math.min(1, t));
      d.set(P.x - A.x - bx * t, P.y - A.y - by * t, P.z - A.z - bz * t);
      l = d.lengthSq();
      if (l < 0.165 * 0.165) P.set(A.x + bx * t, A.y + by * t, A.z + bz * t).addScaledVector(d, 0.165 / Math.sqrt(l || 1e-8));
    };

    // --- mitts (local: +z along the forearm, +x the bend axis)
    const mittGroup = (thumbSide) => {
      const g = new THREE.Group();
      add(g, ball(1, 10, 8), mitt, 0, 0, 0.05).scale.set(0.05, 0.043, 0.072);
      add(g, new THREE.CylinderGeometry(0.056, 0.05, 0.05, 10, 1, true).rotateX(Math.PI / 2), mitt, 0, 0, -0.004).scale.set(1, 0.86, 1);
      add(g, ball(0.026, 7, 5), mitt, 0.036 * thumbSide, 0.012, 0.035);
      this.group.add(g);
      return g;
    };
    this.mittF = mittGroup(1); this.mittB = mittGroup(-1);

    // --- board, boots and bindings (built for toes on +x, mirrored by stance)
    const tex = boardTexture(this.colors, colorIndex * 31 + 7);
    this.board = new THREE.Group();
    this.board.add(mesh(boardGeometry(), M(o.board, { hatchAmt: 0.4 })));
    const topsheet = mesh(new THREE.PlaneGeometry(0.2, 1.1), flatMaterial('#ffffff', { map: tex }));
    topsheet.rotation.x = -Math.PI / 2; topsheet.position.y = 0.047; topsheet.visible = false;
    this.board.add(topsheet);
    this.bindings = new THREE.Group();
    for (const z of [-0.25, 0.25]) {
      const b = new THREE.Group();
      b.position.set(0, 0, z); b.rotation.y = z > 0 ? 0.26 : -0.16;   // duck stance
      add(b, new THREE.BoxGeometry(0.25, 0.022, 0.19), dark, 0, 0.058, 0);
      add(b, new THREE.CapsuleGeometry(0.064, 0.19, 3, 10).rotateZ(Math.PI / 2), bootMat, 0.03, 0.105, 0).scale.set(1, 0.85, 1.05);
      add(b, new THREE.CylinderGeometry(0.068, 0.074, 0.13, 10), bootMat, -0.015, 0.17, 0);
      add(b, new THREE.CylinderGeometry(0.088, 0.09, 0.17, 10, 1, true, Math.PI + 0.45, Math.PI - 0.9), dark, -0.01, 0.15, 0);
      add(b, new THREE.TorusGeometry(0.072, 0.014, 4, 12, Math.PI).rotateY(Math.PI / 2), accent2, 0.07, 0.1, 0).scale.set(1, 0.9, 1);
      this.bindings.add(b);
    }
    this.board.add(this.bindings);
    this.group.add(this.board);

    // hatched blob shadow (no outline)
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
      uniforms: { uAlpha: { value: 0.5 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform float uAlpha; varying vec2 vUv; varying vec3 vW;
        void main(){
          vec2 p = vUv * 2.0 - 1.0; float r = length(p);
          if (r > 1.0) discard;
          float h = abs(fract((vW.x + vW.z) * 7.0) - 0.5);
          float hatch = 1.0 - smoothstep(0.18, 0.28, h);
          float a = (1.0 - smoothstep(0.55, 1.0, r)) * (0.55 + 0.45 * hatch) * uAlpha;
          gl_FragColor = vec4(0.29, 0.36, 0.5, a);
        }`,
    }));
    this.shadow.layers.set(LAYER_NO_OUTLINE);
    this.shadow.frustumCulled = false;
    this.shadowRoot = new THREE.Group();
    this.shadowRoot.add(this.shadow);

    setInkId(this.group, 3 + colorIndex);

    this.tag = null;
    if (showTag) this.setName(name);

    this.v = vecs(32);
    // the waistband, thigh and shin of each leg: [start, run, radius], for the jacket to clear
    this.segV = vecs(12);
    this.legSegs = Array.from({ length: 6 }, (_, i) => [this.segV[i * 2], this.segV[i * 2 + 1], 0]);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this.headYaw = 0;
    this.toeSign = -1;
  }

  setName(name) {
    if (this.tag) { this.group.remove(this.tag); this.tag.material.map.dispose(); }
    if (!name) { this.tag = null; return; }
    const rnd = seeded(name.length * 97 + name.charCodeAt(0));
    const tex = paintCanvas(256, 80, (ctx, W, H) => {
      ctx.fillStyle = this.colors.jacket; wobblyRect(ctx, 6, 8, W - 12, H - 16, rnd, 6); ctx.fill();
      ctx.strokeStyle = '#1f2433'; ctx.lineWidth = 4; ctx.stroke();
      letter(ctx, name.slice(0, 12), W / 2, H / 2 + 2, 36, rnd, { weight: 700, color: '#f4eee0' });
    });
    const sm = new THREE.SpriteMaterial({ map: tex, depthTest: true, depthWrite: false, sizeAttenuation: false, transparent: true });
    this.tag = new THREE.Sprite(sm);
    this.tag.scale.set(0.15, 0.047, 1);
    this.tag.center.set(0.5, 0);
    this.tag.layers.set(LAYER_NO_OUTLINE);
    this.group.add(this.tag);
  }

  // j: 15 joints {x,y,z}; boardQuat: THREE.Quaternion, or null on the ragdoll;
  // ground: { y, n } under the board; vel: travel velocity (the head looks where it's going)
  update(j, boardQuat, dt, ground, vel) {
    const V = this.v;
    const at = (i, k) => V[k].set(j[i].x, j[i].y, j[i].z);
    const pel = at(J.pelvis, 0), chest = at(J.chest, 1), headP = at(J.head, 2);
    const shF = at(J.shoulderF, 3), shB = at(J.shoulderB, 4);
    const nose = at(J.nose, 5), tail = at(J.tail, 6);
    const along = V[7].copy(nose).sub(tail).normalize();

    // board
    this.board.position.copy(nose).add(tail).multiplyScalar(0.5);
    const bUp = V[8];
    if (boardQuat) {
      this.board.quaternion.copy(boardQuat);
      bUp.set(0, 1, 0).applyQuaternion(boardQuat);
      this.board.position.addScaledVector(bUp, -0.03);
    } else {
      bUp.copy(at(J.footF, 16)).add(at(J.footB, 17)).multiplyScalar(0.5).sub(this.board.position);
      bUp.addScaledVector(along, -bUp.dot(along)).normalize();
      this._m.makeBasis(V[9].crossVectors(bUp, along), bUp, along);
      this.board.quaternion.setFromRotationMatrix(this._m);
    }
    this.bindings.scale.x = this.toeSign;

    // torso frame: spine, the shoulder line, and the hip line along the board
    const spine = V[10].copy(chest).sub(pel);
    const sl = spine.length() || 1; spine.multiplyScalar(1 / sl);
    const sAx = V[11].copy(shF).sub(shB); sAx.addScaledVector(spine, -sAx.dot(spine)).normalize();
    const hAx = V[12].copy(along).addScaledVector(spine, -along.dot(spine));
    if (hAx.lengthSq() < 1e-4) hAx.copy(sAx); else hAx.normalize();
    if (hAx.dot(sAx) < 0) hAx.multiplyScalar(-1);
    const face = V[13].crossVectors(sAx, spine);
    const toeDir = V[14].set(1, 0, 0).applyQuaternion(this.board.quaternion).multiplyScalar(this.toeSign);
    if (face.dot(toeDir) < 0) face.multiplyScalar(-1);
    face.normalize();

    // the air streaming past, and the cloth's clock
    const h = dt > 0 ? Math.min(dt, 0.1) : 0;
    this.time += h;
    const air = this.air.set(0, 0, 0);
    if (vel) air.set(-vel.x, -vel.y, -vel.z);
    const sp = air.length();
    const windDir = this.windDir.copy(air).multiplyScalar(sp > 1e-3 ? -1 / sp : 0);   // where the air comes from
    const g = Math.min(1, Math.max(0, (sp - 2.5) / 14.5)), ws = g * g * (3 - 2 * g);
    this.windPh += h * (8 + 1.5 * sp);

    // spinning about the spine swings the jacket hem out like a skirt
    let wSpin = 0;
    if (this.hasSAx && h > 0) {
      const c = V[23].crossVectors(this.prevSAx, sAx);
      wSpin = Math.atan2(c.dot(spine), this.prevSAx.dot(sAx)) / h;
    }
    this.prevSAx.copy(sAx); this.hasSAx = true;
    this.spin += (Math.max(-25, Math.min(25, wSpin)) - this.spin) * (1 - Math.exp(-h / 0.06));
    const hf = Math.min(h, 1 / 30), flareT = Math.min(0.3, 0.0018 * this.spin * this.spin);
    this.flareV += ((flareT - this.flare) * 250 - this.flareV * 12) * hf;
    this.flare = Math.max(0, this.flare + this.flareV * hf);

    // the jacket hem on its spring: it lifts and swings, but barely stretches down
    const jo = this.jOff.copy(this.flapJacket.step(pel, dt, air, spine));
    const down = jo.dot(spine);
    if (down < -0.012) jo.addScaledVector(spine, -0.012 - down);

    // jacket: rings turn from the hip line to the shoulder line, so the
    // counter-rotation shows as a twist through the body
    const X = V[15], Yv = V[18], C = V[19];
    const sc = sl / 0.34;
    // below the waist the jacket rests on the thighs: its lower rings lean
    // along the average thigh and widen as far as the knees splay
    const thigh = V[20].set(0, 0, 0);
    let splay = 0;
    for (const k of [J.kneeF, J.kneeB]) {
      const d = C.set(j[k].x, j[k].y, j[k].z).sub(pel);
      const len = Math.max(0.2, d.length());
      thigh.addScaledVector(d, 0.5 / len);
      splay = Math.max(splay, Math.min(1, Math.max(0, Math.abs(d.dot(hAx)) - HIP) / len));
    }
    thigh.addScaledVector(hAx, -thigh.dot(hAx));
    if (thigh.dot(spine) > -0.2) thigh.addScaledVector(spine, -0.2 - thigh.dot(spine));
    thigh.normalize();
    const T = V[21];
    // where the thighs run, so the hem can drape round them instead of letting them through
    const legSegs = this.legSegs;
    for (let l = 0; l < 2; l++) {
      const [w, th, sh] = [legSegs[l * 3], legSegs[l * 3 + 1], legSegs[l * 3 + 2]];
      const kn = j[l ? J.kneeB : J.kneeF], ft = j[l ? J.footB : J.footF];
      th[0].copy(pel).addScaledVector(hAx, l ? -HIP : HIP);
      w[0].copy(th[0]).addScaledVector(spine, 0.15); w[1].copy(spine).multiplyScalar(-0.15); w[2] = 0.12;
      th[1].set(kn.x, kn.y, kn.z).sub(th[0]); th[2] = this.thighR;
      sh[0].set(kn.x, kn.y, kn.z); sh[1].set(ft.x, ft.y, ft.z).sub(sh[0]); sh[2] = this.thighR;
    }
    this.torso.wind(windDir, 0.12 * ws, 0.12 * ws, this.windPh);
    for (let i = 0; i < this.torsoRows.length; i++) {
      const [h, rx, ry, f, fo] = this.torsoRows[i];
      const w = Math.min(1, Math.max(0, (h + 0.05) / 0.35));
      const t = w * w * (3 - 2 * w);
      const depth = Math.max(0, (LAP_TOP - h) * sc), k = 0.5 * Math.min(1, depth / 0.14);
      T.copy(spine).multiplyScalar(1 - k).addScaledVector(thigh, -k).normalize();
      X.copy(hAx).multiplyScalar(1 - t).addScaledVector(sAx, t);
      X.addScaledVector(T, -X.dot(T)).normalize();
      Yv.crossVectors(T, X);
      C.copy(pel).addScaledVector(spine, Math.max(LAP_TOP, h) * sc - depth * (1 - k)).addScaledVector(thigh, depth * k).addScaledVector(face, fo);
      const wide = h < 0.05 ? HIP + 0.122 + Math.max(0, -h * sc) * splay : 0;
      const sw = SWAY_TORSO[i], fl = 1 + this.flare * sw;
      if (sw) C.addScaledVector(jo, sw);
      let RX = Math.max(rx, wide), RY = ry + 0.3 * depth;
      if (h < 0.2) {
        // the jacket reaches out over a leg that runs through its ring, on that
        // side only, so the back of the jacket stays where it was. It clears
        // the legs even where folds and the wind pull the cloth in.
        let px = RX, nx = RX, py = RY, ny = RY;
        const give = 1 / (1 - 1.15 * f - this.torso.wPress * PRESS_TORSO[i]);
        for (const [A, D, rr] of legSegs) {
          // the slice of this leg tube that lies within the ring's plane
          const r = rr * give;
          const s0 = (A.x - C.x) * T.x + (A.y - C.y) * T.y + (A.z - C.z) * T.z, s1 = D.dot(T);
          let u0 = 0, u1 = 1;
          if (Math.abs(s1) > 1e-6) {
            const ua = (-r - s0) / s1, ub = (r - s0) / s1;
            u0 = Math.max(0, Math.min(ua, ub)); u1 = Math.min(1, Math.max(ua, ub));
          } else if (Math.abs(s0) >= r) continue;
          if (u0 > u1) continue;
          for (let q = 0; q <= 4; q++) {
            const u = u0 + (u1 - u0) * q / 4;
            const dx = A.x + D.x * u - C.x, dy = A.y + D.y * u - C.y, dz = A.z + D.z * u - C.z;
            const sd = dx * T.x + dy * T.y + dz * T.z, rad = Math.sqrt(Math.max(0, r * r - sd * sd));
            const lx = (dx * X.x + dy * X.y + dz * X.z) * 1.08, ly = (dx * Yv.x + dy * Yv.y + dz * Yv.z) * 1.08;
            px = Math.max(px, lx + rad); nx = Math.max(nx, rad - lx); py = Math.max(py, ly + rad); ny = Math.max(ny, rad - ly);
          }
        }
        px = Math.min(px, RX + 0.22); nx = Math.min(nx, RX + 0.22); py = Math.min(py, RY + 0.22); ny = Math.min(ny, RY + 0.22);
        C.addScaledVector(X, (px - nx) * 0.5).addScaledVector(Yv, (py - ny) * 0.5);
        RX = (px + nx) * 0.5; RY = (py + ny) * 0.5;
      }
      this.torso.set(i, C, X, Yv, RX * fl, RY * fl, f);
    }
    this.torso.finish();

    // zip placket and its pull down the front of the jacket
    const kf = this.torso.side(6, face);
    const zr = this.zipRows, zP = V[23], zN = V[24], zT = V[25], zX = V[26], zB = V[27];
    for (let r = 0; r < zr.length; r++) {
      const i = zr[r];
      this.torso.vert(i, kf, zP); this.torso.normal(i, kf, zN);
      this.torso.vert(zr[Math.min(r + 1, zr.length - 1)], kf, zT).sub(this.torso.vert(zr[Math.max(r - 1, 0)], kf, zX));
      zT.addScaledVector(zN, -zT.dot(zN)).normalize();
      zX.crossVectors(zN, zT).normalize();
      zB.crossVectors(zT, zX);
      this.zip.set(r, zP.addScaledVector(zB, 0.002), zX, zB, 0.013, 0.006, 0);
    }
    this.zip.finish();
    this._m.makeBasis(zX.multiplyScalar(-1), zT, zB);
    this.zipPull.quaternion.setFromRotationMatrix(this._m);
    this.zipPull.position.copy(zP).addScaledVector(zB, 0.008).addScaledVector(zT, -0.016);
    // the badge, on the chest beside the zip
    const kp = (kf + 2) % this.torso.m;
    this.torso.vert(6, kp, zP); this.torso.normal(6, kp, zN);
    zT.copy(spine).addScaledVector(zN, -spine.dot(zN)).normalize();
    this._m.makeBasis(zX.crossVectors(zT, zN), zT, zN);
    this.patch.quaternion.setFromRotationMatrix(this._m);
    this.patch.position.copy(zP).addScaledVector(zN, 0.007);
    if (this.pocket) {
      this.pocket.position.copy(pel).addScaledVector(spine, 0.04 * sc).addScaledVector(face, 0.155);
      X.copy(hAx).lerp(sAx, 0.35).normalize();
      this._m.makeBasis(X, spine, Yv.crossVectors(X, spine));
      this.pocket.quaternion.setFromRotationMatrix(this._m);
    }
    if (this.hoodDown) {
      this._m.makeBasis(sAx, spine, Yv.crossVectors(sAx, spine));
      this.hoodDown.quaternion.setFromRotationMatrix(this._m);
      this.hoodDown.position.copy(chest).addScaledVector(spine, 0.065).addScaledVector(face, -0.115);
      this.hoodDown.position.add(this.flapHood.step(this.hoodDown.position, dt, air, spine));
    }

    // legs hang their hems along the board normal; sleeves bend at the elbow.
    // Each has a spring for the baggy middle, and the air presses and flaps it.
    const shin = (a, b) => V[28].copy(a).add(b).multiplyScalar(0.5);
    for (const [leg, flap, kn, ft, sgn] of [[this.legF, this.flapLegF, J.kneeF, J.footF, 1], [this.legB, this.flapLegB, J.kneeB, J.footB, -1]]) {
      const K = at(kn, 16), F = at(ft, 17);
      leg.off.copy(flap.step(shin(K, F), dt, air, bUp));
      leg.loft.wind(windDir, 0.2 * ws, 0.17 * ws, this.windPh + sgn);
      leg.update(C.copy(pel).addScaledVector(hAx, HIP * sgn), K, F, along, bUp, spine);
    }
    for (const [arm, flap, sh, el, hd, mt, ph] of [[this.armF, this.flapArmF, shF, J.elbowF, J.handF, this.mittF, 2], [this.armB, this.flapArmB, shB, J.elbowB, J.handB, this.mittB, 3]]) {
      const E = at(el, 16);
      arm.off.copy(flap.step(E, dt, air, spine));
      arm.loft.wind(windDir, 0.17 * ws, 0.14 * ws, this.windPh + ph);
      arm.update(sh, E, at(hd, 17), face, null);
      this.placeMitt(mt, arm);
    }
    // cargo pockets ride on the outside of each thigh
    for (let i = 0; i < this.cargo.length; i++) {
      const loft = (i ? this.legB : this.legF).loft;
      const lat = zN.copy(hAx).multiplyScalar(i ? -1 : 1);
      const k = loft.side(4, lat);
      loft.vert(4, k, zP); loft.normal(4, k, zN);
      loft.centre(3, zT).sub(loft.centre(5, zX));
      zT.addScaledVector(zN, -zT.dot(zN)).normalize();
      this._m.makeBasis(zX.crossVectors(zT, zN), zT, zN);
      this.cargo[i].quaternion.setFromRotationMatrix(this._m);
      this.cargo[i].position.copy(zP).addScaledVector(zN, 0.004);
    }

    // head: looks where the rider is going (over the lead shoulder), stays
    // more level than the body, and only turns as far as a neck can
    const up = Yv.copy(spine).lerp(Y, 0.45).normalize();
    const f0 = X.copy(face).addScaledVector(up, -face.dot(up)).normalize();
    let want = 0;
    if (vel && boardQuat) {
      const vh = C.copy(vel).addScaledVector(up, -up.dot(vel));
      const sp = vh.length();
      if (sp > 1.2) {
        const side = V[12].crossVectors(up, f0);
        const ang = Math.atan2(vh.dot(side), vh.dot(f0));
        want = Math.max(-1.35, Math.min(1.35, ang)) * Math.min(1, (sp - 1.2) / 3);
      }
    }
    this.headYaw += (want - this.headYaw) * (dt > 0 ? 1 - Math.exp(-7 * Math.min(dt, 0.1)) : 1);
    const hz = V[14].copy(f0).applyAxisAngle(up, this.headYaw).addScaledVector(up, -0.14).normalize();
    const hx = V[20].crossVectors(up, hz).normalize();
    const hy = V[21].crossVectors(hz, hx);
    this._m.makeBasis(hx, hy, hz);
    this.head.quaternion.setFromRotationMatrix(this._m);
    this.head.position.copy(headP);

    // pom on a spring
    if (this.pom) {
      const anchor = V[22].set(0, 0.236, -0.022).applyQuaternion(this.head.quaternion).add(headP);
      if (!this.pomInit || this.pomPos.distanceTo(anchor) > 1) { this.pomPos.copy(anchor); this.pomVel.set(0, 0, 0); this.pomInit = true; }
      if (dt > 0) {
        const k = 260, c = 9, h = Math.min(dt, 1 / 30);
        const acc = C.copy(anchor).sub(this.pomPos).multiplyScalar(k).addScaledVector(this.pomVel, -c);
        acc.y -= 9.81;
        this.pomVel.addScaledVector(acc, h);
        this.pomPos.addScaledVector(this.pomVel, h);
        const off = C.copy(this.pomPos).sub(anchor);
        if (off.length() > 0.06) this.pomPos.copy(anchor).addScaledVector(off.normalize(), 0.06);
      }
      this.pom.position.copy(this.pomPos);
    }

    // cords hang from the collar, the hood, the hem and the back of the head
    this.kPel.copy(pel).addScaledVector(spine, -0.05 * sc);
    this.kTop.copy(chest).addScaledVector(spine, -0.03);
    this.kHead.copy(headP);
    for (const c of this.cords) {
      const a = V[30], hang = V[31];
      if (c.kind === 'string') {
        // out of the collar, either side of the zip
        a.copy(chest).addScaledVector(spine, 0.1 * sc).addScaledVector(face, 0.095).addScaledVector(sAx, 0.042 * c.sgn);
        hang.copy(spine).multiplyScalar(-1).addScaledVector(face, 0.3).normalize();
      } else if (c.kind === 'toggle') {
        this.torso.vert(0, c.sgn > 0 ? 0 : this.torso.m / 2, a);
        hang.copy(spine).multiplyScalar(-1);
      } else {
        a.set(0, -0.045, -0.105).multiplyScalar(1.1).applyQuaternion(this.head.quaternion).add(headP);
        hang.copy(spine).multiplyScalar(-1).addScaledVector(face, -0.4).normalize();
      }
      c.step(a, hang, dt, vel || ZERO, sAx, this.time, this.keep, face);
    }

    if (this.tag) this.tag.position.copy(headP).y += 0.34;

    // shadow on the snow
    if (ground) {
      const h = Math.max(0, this.board.position.y - ground.y);
      const s = 1 + h * 0.12;
      this.shadowRoot.position.set(this.board.position.x, ground.y + 0.03, this.board.position.z);
      this._q.setFromUnitVectors(Y, ground.n);
      this.shadowRoot.quaternion.copy(this._q);
      this.shadow.rotation.set(-Math.PI / 2, 0, 0);
      this.shadow.rotation.z = Math.atan2(along.x, along.z);
      this.shadow.scale.set(0.8 * s, 1.75 * s, 1);
      this.shadow.material.uniforms.uAlpha.value = 0.55 * Math.max(0.15, 1 - h / 10);
    }
  }

  // a mitt at the end of the sleeve, pointing along the forearm
  placeMitt(g, limb) {
    const T = limb.u2, X = limb.X.copy(limb.axis).addScaledVector(T, -limb.axis.dot(T)).normalize();
    this._m.makeBasis(X, limb.Yv.crossVectors(T, X), T);
    g.quaternion.setFromRotationMatrix(this._m);
    g.position.copy(limb.P);
  }

  setVisible(v) { this.group.visible = v; this.shadowRoot.visible = v; }

  dispose() {
    this.patchTex.dispose();
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const m of this.materials) m.dispose();
  }
}
