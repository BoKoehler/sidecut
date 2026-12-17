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
  };
}

// ------------------------------------------------------------------ lofted tubes
// n rings of m vertices around a moving centre line. Ring i is written with
// set(); finish() closes the ends and rebuilds normals. bands colour the
// stretch that starts at a ring with another material.
class Loft {
  constructor(n, m, materials, { bands = [], capA = 0.5, capB = 0.5, power = 2, seed = 1 } = {}) {
    this.n = n; this.m = m; this.capA = capA; this.capB = capB;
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

  // centre c, cross-section axes X and Y (unit, X x Y = tangent), radii, fold depth
  set(i, c, X, Yv, rx, ry, f = 0) {
    const m = this.m, P = this.pos, F = this.fold;
    this.ca[i * 3] = c.x; this.ca[i * 3 + 1] = c.y; this.ca[i * 3 + 2] = c.z;
    this.ra[i] = (rx + ry) * 0.5;
    for (let k = 0; k < m; k++) {
      const w = 1 + f * F[i * m + k];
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
    this.legF = new Limb(LEG, [pants], { capA: 0.6, capB: 0, hang: 3, seed: seed + 1 }, ax);
    this.legB = new Limb(LEG, [pants], { capA: 0.6, capB: 0, hang: 3, seed: seed + 2 }, ax);
    this.armF = new Limb(ARM, sleeveMats, { m: 10, capA: 0.6, capB: 0.25, bands: sleeveBands, seed: seed + 3 }, ay);
    this.armB = new Limb(ARM, sleeveMats, { m: 10, capA: 0.6, capB: 0.25, bands: sleeveBands, seed: seed + 4 }, ay);
    const torsoBands = o.style === 'block' ? [[4, 6, 1]] : o.style === 'twotone' ? [[0, 1, 1]] : [];
    this.torsoRows = TORSO.map((r) => r.slice());
    if (o.style === 'tall') { this.torsoRows[0][0] = -0.4; this.torsoRows[1][0] = -0.33; this.torsoRows[2][0] = -0.17; }
    this.torso = new Loft(TORSO.length, 16, [jacket, accent], { bands: torsoBands, capA: 0, capB: 0.4, power: 2.6, seed: seed + 5 });
    for (const part of [this.legF.loft, this.legB.loft, this.armF.loft, this.armB.loft, this.torso]) this.group.add(part.mesh);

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
      add(this.head, new THREE.SphereGeometry(r, 16, 10, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.64), hoodIn, 0, 0.035, -0.018).scale.set(1.02, 1.1, 1.1);
    }
    this.pomPos = new THREE.Vector3(); this.pomVel = new THREE.Vector3(); this.pomInit = false;

    // --- mitts (local: +z along the forearm, +x the bend axis)
    const mittGroup = (thumbSide) => {
      const g = new THREE.Group();
      add(g, ball(1, 10, 8), mitt, 0, 0, 0.05).scale.set(0.05, 0.043, 0.072);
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

    this.v = vecs(24);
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
    for (let i = 0; i < this.torsoRows.length; i++) {
      const [h, rx, ry, f, fo] = this.torsoRows[i];
      const w = Math.min(1, Math.max(0, (h + 0.05) / 0.35));
      const t = w * w * (3 - 2 * w);
      const depth = Math.max(0, (LAP_TOP - h) * sc), k = 0.85 * Math.min(1, depth / 0.14);
      T.copy(spine).multiplyScalar(1 - k).addScaledVector(thigh, -k).normalize();
      X.copy(hAx).multiplyScalar(1 - t).addScaledVector(sAx, t);
      X.addScaledVector(T, -X.dot(T)).normalize();
      Yv.crossVectors(T, X);
      C.copy(pel).addScaledVector(spine, Math.max(LAP_TOP, h) * sc - depth * (1 - k)).addScaledVector(thigh, depth * k).addScaledVector(face, fo);
      const wide = h < 0.05 ? HIP + 0.122 + Math.max(0, -h * sc) * splay : 0;
      this.torso.set(i, C, X, Yv, Math.max(rx, wide), ry + 0.3 * depth, f);
    }
    this.torso.finish();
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
    }

    // legs hang their hems along the board normal; sleeves bend at the elbow
    this.legF.update(C.copy(pel).addScaledVector(hAx, HIP), at(J.kneeF, 16), at(J.footF, 17), along, bUp, spine);
    this.legB.update(C.copy(pel).addScaledVector(hAx, -HIP), at(J.kneeB, 16), at(J.footB, 17), along, bUp, spine);
    this.armF.update(shF, at(J.elbowF, 16), at(J.handF, 17), face, null);
    this.placeMitt(this.mittF, this.armF);
    this.armB.update(shB, at(J.elbowB, 16), at(J.handB, 17), face, null);
    this.placeMitt(this.mittB, this.armB);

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
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const m of this.materials) m.dispose();
  }
}
