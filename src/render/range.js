// The big mountains around the valley: faceted peaks far off the course,
// flat-shaded so their lit and shaded faces read like a woodcut.
import * as THREE from 'three';
import { inkMaterial } from './materials.js';
import { seeded } from './geom.js';
import { setInkId } from './pipeline.js';

function peak(rnd, H, R) {
  const radial = 9, rings = 4;
  const pos = [], col = [];
  const ringPts = [];
  const ox = (rnd() - 0.5) * R * 0.35, oz = (rnd() - 0.5) * R * 0.35;   // summit off-centre
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const ring = [];
    for (let i = 0; i < radial; i++) {
      const a = (i / radial) * Math.PI * 2 + rnd() * 0.25;
      const rad = R * (1 - t) * (0.65 + rnd() * 0.6) * (1 - 0.25 * t);
      const y = H * Math.pow(t, 0.8) * (0.9 + rnd() * 0.2) - (r === 0 ? H * 0.15 : 0);
      ring.push([Math.cos(a) * rad + ox * t, y, Math.sin(a) * rad + oz * t]);
    }
    ringPts.push(ring);
  }
  const top = [ox, H * (1.02 + rnd() * 0.1), oz];
  const snowLine = H * (0.45 + rnd() * 0.2);
  const tri = (a, b, c) => {
    pos.push(...a, ...b, ...c);
    const my = (a[1] + b[1] + c[1]) / 3;
    const snow = my > snowLine + (rnd() - 0.5) * H * 0.15;
    const k = snow ? [0.95, 0.94, 0.9] : [0.62, 0.68, 0.78];
    col.push(...k, ...k, ...k);
  };
  for (let r = 0; r < rings; r++) {
    for (let i = 0; i < radial; i++) {
      const a = ringPts[r][i], b = ringPts[r][(i + 1) % radial], c = ringPts[r + 1][i], d = ringPts[r + 1][(i + 1) % radial];
      tri(a, c, b); tri(b, c, d);
    }
  }
  for (let i = 0; i < radial; i++) tri(ringPts[rings][i], top, ringPts[rings][(i + 1) % radial]);
  return { pos, col };
}

export function buildRange(course) {
  const rnd = seeded(course.seed ^ 0x9e37);
  const pos = [], col = [];
  const add = (x, z, H, R) => {
    const base = course.elevAt(Math.max(course.sMin, Math.min(course.sMax, z))) - 120;
    const p = peak(rnd, H, R);
    for (let i = 0; i < p.pos.length; i += 3) pos.push(p.pos[i] + x, p.pos[i + 1] + base, p.pos[i + 2] + z);
    col.push(...p.col);
  };
  const cxEnd = course.centerX(course.sMax);
  // across the far end of the valley
  for (let i = 0; i < 9; i++) {
    const x = cxEnd + (i - 4) * 420 + (rnd() - 0.5) * 200;
    const z = course.sMax + 700 + rnd() * 700;
    add(x, z, 380 + rnd() * 420, 420 + rnd() * 260);
  }
  // down both sides
  for (const side of [-1, 1]) {
    for (let z = course.sMin - 300; z < course.sMax + 400; z += 330 + rnd() * 200) {
      const x = course.centerX(Math.max(course.sMin, Math.min(course.sMax, z))) + side * (950 + rnd() * 450);
      add(x, z, 450 + rnd() * 450, 380 + rnd() * 250);
    }
  }
  // behind the start
  for (let i = 0; i < 5; i++) add(course.centerX(course.sMin) + (i - 2) * 480, course.sMin - 900 - rnd() * 400, 500 + rnd() * 300, 450);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const mat = inkMaterial({ color: '#ffffff', shadow: '#7b8db0', vertexColors: true, hatchFreq: 0.09, hatchAmt: 0.7, fogScale: 0.28 });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  setInkId(mesh, 5);
  return mesh;
}
