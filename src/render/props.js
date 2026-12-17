// Everything standing on the mountain: pines, rocks, park features, poles,
// bunting, the start hut and the finish arch.
import * as THREE from 'three';
import { inkMaterial, flatMaterial } from './materials.js';
import { setInkId, LAYER_NO_OUTLINE } from './pipeline.js';
import { drape } from './terrain.js';
import { colorize, merge, wobble, seeded, paintCanvas, wobblyRect, letter } from './geom.js';
import { INK } from './palette.js';

const rgb = (a) => new THREE.Color(a[0], a[1], a[2]);

// ---------------------------------------------------------------- pines
function pineGeometry(seed) {
  const rnd = seeded(seed);
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.03, 0.05, 0.22, 5);
  trunk.translate(0, 0.08, 0);
  parts.push(colorize(trunk, rgb(INK.bark)));
  const tiers = [[0.1, 0.42, 0.27], [0.33, 0.38, 0.2], [0.55, 0.45, 0.13]];
  for (const [y0, h, r] of tiers) {
    const rr = r * (0.9 + rnd() * 0.2);
    const cone = new THREE.ConeGeometry(rr, h, 8, 1);
    cone.translate(0, y0 + h / 2, 0);
    const g = wobble(cone, 0.022, seed * 7 + y0 * 10, [1, 0.6, 1]);
    // colour: underside dark, sides pine
    const n = g.attributes.normal, col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < n.count; i++) {
      const c = n.getY(i) < -0.5 ? INK.pineShadow : INK.pine;
      col.set(c, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
    // snow cap
    const ch = h * (0.34 + rnd() * 0.12);
    const cap = new THREE.ConeGeometry(rr * (ch / h) * 1.16, ch, 8, 1, true);
    cap.translate(0, y0 + h - ch / 2 + 0.006, 0);
    parts.push(colorize(wobble(cap, 0.012, seed * 13 + y0 * 31, [1, 1.4, 1]), rgb(INK.snowLit)));
  }
  return merge(parts);
}

function rockGeometry(seed) {
  let g = new THREE.IcosahedronGeometry(1, 1);
  g = wobble(g, 0.22, seed, [1, 1, 1]);
  g.scale(1, 0.62, 1);
  g.computeVertexNormals();
  const n = g.attributes.normal, col = new Float32Array(n.count * 3);
  // a face is snowy if it faces up enough (faces share a normal in flat shading)
  for (let i = 0; i < n.count; i++) col.set(n.getY(i) > 0.55 ? INK.snowLit : INK.rock, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function buildForest(course, group) {
  const treeGeos = [pineGeometry(3), pineGeometry(11), pineGeometry(29)];
  const rockGeos = [rockGeometry(5), rockGeometry(17)];
  const treeMat = inkMaterial({ color: '#ffffff', shadow: '#8a9aac', vertexColors: true, hatchFreq: 7 });
  const rockMat = inkMaterial({ color: '#ffffff', shadow: '#7f8aa0', vertexColors: true, hatchFreq: 8 });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const tint = new THREE.Color();
  const CH = 48;
  let count = 0;
  for (let z0 = Math.floor(course.sMin / CH) * CH; z0 < course.sMax; z0 += CH) {
    const cx = course.centerX(z0 + CH / 2);
    const list = course.treesInRect(cx - 440, z0, cx + 440, z0 + CH - 0.001, []);
    const trees = [[], [], []], rocks = [[], []];
    for (const o of list) {
      const k = Math.floor(o.seed * 997) % (o.type === 'tree' ? 3 : 2);
      (o.type === 'tree' ? trees : rocks)[k].push(o);
    }
    const mk = (geo, mat, items, tree) => {
      if (!items.length) return;
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach((o, i) => {
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, o.seed * 40);
        if (tree) { s.set(o.r / 0.27, o.h, o.r / 0.27); p.set(o.x, o.y - 0.25, o.z); }
        else { s.set(o.r, o.r, o.r); p.set(o.x, o.y - o.r * 0.18, o.z); }
        m4.compose(p, q, s);
        im.setMatrixAt(i, m4);
        const v = 0.9 + 0.2 * ((o.seed * 7.13) % 1);
        tint.setRGB(v, v * (tree ? 1.02 : 1), v);
        im.setColorAt(i, tint);
      });
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      group.add(im);
      count += items.length;
    };
    trees.forEach((items, k) => mk(treeGeos[k], treeMat, items, true));
    rocks.forEach((items, k) => mk(rockGeos[k], rockMat, items, false));
  }
  return count;
}

// ---------------------------------------------------------------- poles
function poleGeometry() {
  const shaft = new THREE.CylinderGeometry(0.022, 0.026, 1.6, 5);
  shaft.translate(0, 0.8, 0);
  const g = colorize(shaft, '#d8b974');
  const top = new THREE.CylinderGeometry(0.03, 0.03, 0.32, 5);
  top.translate(0, 1.5, 0);
  return merge([flatTo(g), colorize(top, '#e2552f')]);
}
function flatTo(g) { if (!g.attributes.normal) g.computeVertexNormals(); return g; }

function buildPoles(course, group) {
  const pts = [];
  for (let s = course.startS + 6; s < course.finishS - 4; s += 14) {
    if (course.inKickerZone(s, -8)) continue;
    const w = course.halfWidthAt(s);
    for (const side of [-1, 1]) {
      const p = course.runPoint(s + (side > 0 ? 7 : 0), side * w * 1.07);
      pts.push(p);
    }
  }
  const geo = poleGeometry();
  const mat = inkMaterial({ color: '#ffffff', shadow: '#9a8f86', vertexColors: true, hatchAmt: 0.5 });
  const im = new THREE.InstancedMesh(geo, mat, pts.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  pts.forEach((p, i) => {
    e.set((Math.sin(i * 12.9) * 0.08), i, Math.cos(i * 7.7) * 0.08);
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(p.x, p.y - 0.15, p.z), q, new THREE.Vector3(1, 1, 1));
    im.setMatrixAt(i, m4);
  });
  im.computeBoundingSphere();
  group.add(im);
}

// ---------------------------------------------------------------- bunting
const BUNTING = ['#d9472b', '#e2a73b', '#2c8a84', '#2f53a0', '#d9718f', '#f4eee0'];
function buildBunting(course, group, s, rnd, label) {
  const w = course.halfWidthAt(s) * 1.12;
  const A = course.runPoint(s, -w), B = course.runPoint(s, w);
  const H = 5.2;
  const parts = [];
  const poleGeo = (p) => {
    const g = new THREE.CylinderGeometry(0.06, 0.08, H + 0.6, 6);
    g.translate(p.x, p.y + (H + 0.6) / 2 - 0.4, p.z);
    return colorize(flatTo(g), '#8a6a4a');
  };
  parts.push(poleGeo(A), poleGeo(B));
  const ya = A.y + H, yb = B.y + H;
  const n = Math.round(Math.hypot(B.x - A.x, B.z - A.z) / 0.9);
  const sag = 1.6;
  const at = (t) => new THREE.Vector3(A.x + (B.x - A.x) * t, ya + (yb - ya) * t - sag * 4 * t * (1 - t), A.z + (B.z - A.z) * t);
  // rope
  const ropePts = [];
  for (let i = 0; i <= 24; i++) ropePts.push(at(i / 24));
  const rope = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ropePts), 24, 0.018, 4, false);
  parts.push(colorize(rope, '#2b2f45'));
  for (let i = 1; i < n; i++) {
    const t0 = (i - 0.42) / n, t1 = (i + 0.42) / n;
    const a = at(t0), b = at(t1), m = at((t0 + t1) / 2);
    const tri = new THREE.BufferGeometry();
    const tip = m.clone().add(new THREE.Vector3((rnd() - 0.5) * 0.1, -0.55 - rnd() * 0.1, 0.03));
    const v = [a, tip, b];
    tri.setAttribute('position', new THREE.Float32BufferAttribute(v.flatMap((p) => [p.x, p.y, p.z]), 3));
    tri.computeVertexNormals();
    parts.push(colorize(tri, BUNTING[(i + Math.floor(s)) % BUNTING.length]));
  }
  const g = merge(parts);
  const mesh = new THREE.Mesh(g, inkMaterial({ color: '#ffffff', shadow: '#a19aa6', vertexColors: true, side: THREE.DoubleSide, hatchAmt: 0.6 }));
  group.add(mesh);
  if (label) {
    // a small painted board hanging from the middle
    const mid = at(0.5);
    const tex = paintCanvas(512, 160, (ctx, W, Hh) => {
      ctx.fillStyle = '#f4eee0'; wobblyRect(ctx, 10, 10, W - 20, Hh - 20, rnd, 8); ctx.fill();
      ctx.strokeStyle = '#1f2433'; ctx.lineWidth = 6; ctx.stroke();
      letter(ctx, label, W / 2, Hh / 2 + 4, 78, rnd, { weight: 800 });
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.75), flatMaterial('#ffffff', { map: tex, side: THREE.DoubleSide }));
    plane.position.set(mid.x, mid.y - 0.7, mid.z - 0.02);
    plane.rotation.y = Math.PI;
    group.add(plane);
  }
}

// ---------------------------------------------------------------- signs
function signTexture(kind, text, rnd) {
  return paintCanvas(256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#f2ead8'; wobblyRect(ctx, 14, 14, W - 28, H - 28, rnd, 9); ctx.fill();
    ctx.strokeStyle = '#1f2433'; ctx.lineWidth = 7; ctx.stroke();
    ctx.save(); ctx.translate(W / 2, 96);
    ctx.lineWidth = 6;
    if (kind === 'park') {
      ctx.fillStyle = '#e8772e'; ctx.beginPath(); ctx.ellipse(0, 0, 58, 40, (rnd() - 0.5) * 0.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else if (kind === 'steep') {
      ctx.fillStyle = '#1f2433'; ctx.rotate(Math.PI / 4 + (rnd() - 0.5) * 0.1); ctx.fillRect(-34, -34, 68, 68);
    } else if (kind === 'drop') {
      // a step: flat, then over the edge
      ctx.rotate((rnd() - 0.5) * 0.1);
      ctx.fillStyle = '#e8772e'; ctx.beginPath(); ctx.moveTo(0, -52); ctx.lineTo(56, 44); ctx.lineTo(-56, 44); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(-34, 2); ctx.lineTo(-2, 2); ctx.quadraticCurveTo(6, 2, 12, 14); ctx.lineTo(26, 34); ctx.stroke();
    } else if (kind === 'cruise') {
      ctx.fillStyle = '#2f53a0'; ctx.rotate((rnd() - 0.5) * 0.12); ctx.fillRect(-38, -38, 76, 76); ctx.strokeRect(-38, -38, 76, 76);
    } else {
      ctx.fillStyle = '#d9472b'; ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    letter(ctx, text, W / 2, 190, text.length > 6 ? 38 : 46, rnd, { weight: 800 });
  });
}

function buildSign(course, group, s, side, kind, text, rnd) {
  const w = course.halfWidthAt(s);
  const p = course.runPoint(s, side * (w * 1.12 + 1));
  const post = new THREE.CylinderGeometry(0.05, 0.06, 2.4, 5);
  post.translate(p.x, p.y + 0.9, p.z);
  const mesh = new THREE.Mesh(colorize(flatTo(post), '#7a5a3a'), inkMaterial({ color: '#ffffff', vertexColors: true }));
  group.add(mesh);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), flatMaterial('#ffffff', { map: signTexture(kind, text, rnd), side: THREE.DoubleSide }));
  board.position.set(p.x, p.y + 1.85, p.z - 0.07);
  board.rotation.set(0, Math.PI + side * 0.25, (rnd() - 0.5) * 0.08);
  group.add(board);
}

// A blind rollover gets a flagged pole on each side of the run at the lip.
function buildLipFlags(course, group, sLip) {
  const parts = [];
  const w = course.halfWidthAt(sLip);
  for (const side of [-1, 1]) {
    const p = course.runPoint(sLip - 0.5, side * w * 0.98);
    const g = new THREE.CylinderGeometry(0.04, 0.045, 3.0, 5); g.translate(p.x, p.y + 1.35, p.z);
    parts.push(colorize(flatTo(g), '#d8b974'));
    for (let i = 0; i < 2; i++) {
      const y = p.y + 2.75 - i * 0.6;
      const flag = new THREE.BufferGeometry();
      flag.setAttribute('position', new THREE.Float32BufferAttribute([p.x, y, p.z, p.x - side * 0.95, y - 0.25, p.z + 0.08, p.x, y - 0.52, p.z], 3));
      flag.computeVertexNormals();
      parts.push(colorize(flag, i ? '#1f2433' : '#e8772e'));
    }
  }
  group.add(new THREE.Mesh(merge(parts), inkMaterial({ color: '#ffffff', vertexColors: true, side: THREE.DoubleSide, hatchAmt: 0.4 })));
  // dashed dye line just before the rollover, so the lip reads from the approach
  const dye = flatMaterial('#e8772e');
  dye.polygonOffset = true; dye.polygonOffsetFactor = -2; dye.polygonOffsetUnits = -4;
  const n = 9, span = 2 * w * 0.9;
  for (let i = 0; i < n; i++) {
    const d0 = -w * 0.9 + span * i / n, d1 = d0 + span / n * 0.62;
    const m = new THREE.Mesh(drape(course, sLip - 1.2, sLip - 0.7, d0, d1, 2, 4, 0.02), dye);
    m.layers.set(LAYER_NO_OUTLINE);
    group.add(m);
  }
}

// ---------------------------------------------------------------- park
function buildKickerMarks(course, group, k) {
  const dye = flatMaterial('#2f62b8');
  dye.polygonOffset = true; dye.polygonOffsetFactor = -2; dye.polygonOffsetUnits = -4;
  const sLip = k.sRamp + k.Lr;
  const half = k.widthRamp / 2 - 0.15;
  const lip = new THREE.Mesh(drape(course, sLip - 0.34, sLip - 0.06, k.d - half, k.d + half, 2, 16, 0.02), dye);
  lip.layers.set(LAYER_NO_OUTLINE);
  group.add(lip);
  // dashed knuckle line
  const kh = k.widthDeck / 2 - 0.4;
  for (let i = 0; i < 7; i++) {
    const d0 = -kh + (2 * kh) * i / 7, d1 = d0 + (2 * kh) / 7 * 0.6;
    const m = new THREE.Mesh(drape(course, k.sK - 0.25, k.sK + 0.05, k.d + d0, k.d + d1, 2, 3, 0.02), dye);
    m.layers.set(LAYER_NO_OUTLINE);
    group.add(m);
  }
  // marker poles either side of the lip
  const parts = [];
  for (const side of [-1, 1]) {
    const p = course.runPoint(sLip - 0.5, k.d + side * (k.widthRamp / 2 + 1.4));
    const g = new THREE.CylinderGeometry(0.03, 0.035, 1.9, 5); g.translate(p.x, p.y + 0.8, p.z);
    parts.push(colorize(flatTo(g), '#d8b974'));
    const flag = new THREE.BufferGeometry();
    flag.setAttribute('position', new THREE.Float32BufferAttribute([p.x, p.y + 1.72, p.z, p.x + side * 0.5, p.y + 1.55, p.z + 0.05, p.x, p.y + 1.36, p.z], 3));
    flag.computeVertexNormals();
    parts.push(colorize(flag, '#e8772e'));
  }
  group.add(new THREE.Mesh(merge(parts), inkMaterial({ color: '#ffffff', vertexColors: true, side: THREE.DoubleSide, hatchAmt: 0.4 })));
}

// Jibs are polylines: one straight piece per segment, legs on the snow below.
function buildJib(course, group, g) {
  const parts = [];
  const pts = g.pts.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  const up = new THREE.Vector3(0, 1, 0);
  const radius = g.look === 'tube' ? g.width / 2 : 0.04;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dir = b.clone().sub(a), len = dir.length();
    dir.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const place = (geo) => { geo.applyQuaternion(q); geo.translate(mid.x, mid.y, mid.z); return geo; };
    // pieces overlap a touch at the kinks so the joint reads as one bar
    const L = len + (i < pts.length - 2 ? radius * 1.2 : 0);
    if (g.kind === 'box') {
      const top = new THREE.BoxGeometry(g.width * 0.84, 0.06, L); top.translate(0, -0.03, 0);
      parts.push(colorize(place(top), '#e2a73b'));
      for (const sx of [-1, 1]) {
        const cop = new THREE.BoxGeometry(g.width * 0.09, 0.07, L); cop.translate(sx * g.width * 0.455, -0.03, 0);
        parts.push(colorize(place(cop), '#2b3040'));
      }
      const skirt = new THREE.BoxGeometry(g.width * 0.96, 0.32, L * 0.995); skirt.translate(0, -0.22, 0);
      parts.push(colorize(place(skirt), '#d9472b'));
    } else {
      const bar = new THREE.CylinderGeometry(radius, radius, L, g.look === 'tube' ? 14 : 8); bar.rotateX(Math.PI / 2);
      parts.push(colorize(place(bar), g.look === 'tube' ? '#3d7fc9' : '#d9472b'));
    }
  }
  // legs straight down to the snow (a box gets a solid stand instead)
  const total = g.len;
  const nLegs = Math.max(2, Math.round(total / 3.2) + 1);
  for (let k = 0; k < nLegs; k++) {
    let d = (k / (nLegs - 1)) * total * 0.94 + total * 0.03, i = 0;
    while (i < g.segLen.length - 1 && d > g.segLen[i]) { d -= g.segLen[i]; i++; }
    const t = Math.min(1, d / g.segLen[i]);
    const p = pts[i].clone().lerp(pts[i + 1], t);
    const ground = course.heightAt(p.x, p.z);
    const h = p.y - ground - (g.kind === 'box' ? 0.3 : radius) + 0.15;
    if (h <= 0.05) continue;
    const w = g.kind === 'box' ? g.width * 0.6 : 0.06;
    const leg = new THREE.BoxGeometry(w, h, g.kind === 'box' ? 0.12 : 0.06);
    leg.translate(p.x, ground - 0.15 + h / 2, p.z);
    parts.push(colorize(leg, '#2b3040'));
    const foot = new THREE.BoxGeometry(g.kind === 'box' ? g.width + 0.2 : 0.6, 0.06, 0.25);
    foot.translate(p.x, ground + 0.02, p.z);
    parts.push(colorize(foot, '#2b3040'));
  }
  const geo = merge(parts.map((p) => { p.computeVertexNormals(); return p; }));
  group.add(new THREE.Mesh(geo, inkMaterial({ color: '#ffffff', vertexColors: true, hatchAmt: 0.6 })));
}

// ---------------------------------------------------------------- start & finish
function buildArch(course, group, s, text, sub, rnd, colors) {
  const w = course.halfWidthAt(s) * 0.98;
  const A = course.runPoint(s, -w), B = course.runPoint(s, w);
  const H = 6.2;
  const parts = [];
  for (const P of [A, B]) {
    const g = new THREE.BoxGeometry(0.3, H + 1, 0.3); g.translate(P.x, P.y + (H + 1) / 2 - 0.5, P.z);
    parts.push(colorize(g, colors[0]));
  }
  group.add(new THREE.Mesh(merge(parts), inkMaterial({ color: '#ffffff', vertexColors: true })));
  const span = Math.hypot(B.x - A.x, B.z - A.z);
  const bh = 1.5;
  const W = 1024, Hc = Math.round(1024 * bh / span / 8) * 8 || 64;
  const tex = paintCanvas(W, Math.max(64, Hc), (ctx, Wc, Hh) => {
    ctx.fillStyle = colors[1]; wobblyRect(ctx, 4, 4, Wc - 8, Hh - 8, rnd, 4); ctx.fill();
    ctx.strokeStyle = '#1f2433'; ctx.lineWidth = 4; ctx.stroke();
    const big = Hh * (sub ? 0.5 : 0.7);
    letter(ctx, text, Wc / 2, sub ? Hh * 0.4 : Hh / 2 + 2, big, rnd, { weight: 800, color: colors[2] });
    if (sub) letter(ctx, sub, Wc / 2, Hh * 0.8, Hh * 0.24, rnd, { weight: 500, color: colors[2] });
  });
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(span, bh, 16, 1), flatMaterial('#ffffff', { map: tex, side: THREE.DoubleSide }));
  // sag the banner a little
  const pp = banner.geometry.attributes.position;
  for (let i = 0; i < pp.count; i++) { const x = pp.getX(i) / span; pp.setZ(i, 0.05 * Math.sin(x * Math.PI * 5)); pp.setY(i, pp.getY(i) - 0.45 * (1 - 4 * x * x)); }
  banner.position.set((A.x + B.x) / 2, Math.max(A.y, B.y) + H - bh / 2 + 0.2, (A.z + B.z) / 2);
  banner.rotation.y = Math.PI - Math.atan2(B.z - A.z, B.x - A.x);
  group.add(banner);
}

function buildHut(course, group, s, rnd) {
  const w = course.halfWidthAt(s);
  const p = course.runPoint(s, -w * 0.62 - 4.5);
  const parts = [];
  const body = new THREE.BoxGeometry(3.4, 2.6, 2.8); body.translate(0, 1.2, 0);
  parts.push(colorize(wobble(body, 0.03, 4), '#b8643a'));
  const roof = new THREE.CylinderGeometry(0.01, 2.6, 1.6, 4, 1); roof.rotateY(Math.PI / 4); roof.scale(1.05, 1, 0.95); roof.translate(0, 3.25, 0);
  parts.push(colorize(wobble(roof, 0.05, 9), '#f2efe6'));
  const door = new THREE.BoxGeometry(0.9, 1.7, 0.05); door.translate(0.6, 0.85, 1.42);
  parts.push(colorize(door, '#2b2f45'));
  const win = new THREE.BoxGeometry(0.8, 0.6, 0.05); win.translate(-0.8, 1.5, 1.42);
  parts.push(colorize(win, '#e2a73b'));
  const chimney = new THREE.BoxGeometry(0.35, 1.2, 0.35); chimney.translate(-0.9, 3.4, -0.4);
  parts.push(colorize(chimney, '#6a5a52'));
  const mesh = new THREE.Mesh(merge(parts.map((g) => { if (!g.attributes.normal) g.computeVertexNormals(); return g; })), inkMaterial({ color: '#ffffff', vertexColors: true }));
  mesh.position.set(p.x, p.y - 0.3, p.z);
  mesh.rotation.y = 0.5 + rnd() * 0.2;
  group.add(mesh);
  return new THREE.Vector3(p.x - 0.9, p.y + 4.1, p.z - 0.4);
}

export function buildProps(course) {
  const group = new THREE.Group();
  group.name = 'props';
  const rnd = seeded(course.seed ^ 0x51ed);
  const treeCount = buildForest(course, group);
  buildPoles(course, group);
  for (const k of course.kickers) buildKickerMarks(course, group, k);
  for (const g of course.grindables) buildJib(course, group, g);
  const chimney = buildHut(course, group, course.startS + 2, rnd);
  buildArch(course, group, course.startS + 5, 'SIDECUT', course.name, rnd, ['#7a5a3a', '#f2ead8', '#1f2433']);
  buildArch(course, group, course.finishS, 'FINISH', null, rnd, ['#2b2f45', '#d9472b', '#f2ead8']);
  for (const cp of course.checkpoints.slice(1)) buildBunting(course, group, cp.s, rnd, null);
  // section signs
  for (const sec of course.sections) {
    if (sec.s0 < course.startS + 30) continue;
    const side = rnd() < 0.5 ? -1 : 1;
    if (sec.kind === 'park') buildSign(course, group, sec.s0 - 18, side, 'park', 'PARK', rnd);
    else if (sec.kind === 'steep') buildSign(course, group, sec.s0 - 12, side, 'steep', 'STEEP', rnd);
    else if (sec.kind === 'ledge') { buildSign(course, group, sec.s0 - 6, side, 'drop', 'DROP', rnd); buildLipFlags(course, group, sec.sLip); }
  }
  const finishBunting = course.finishS - 60;
  buildBunting(course, group, finishBunting, rnd, null);
  setInkId(group, 2);
  group.userData = { treeCount, chimney };
  return group;
}
