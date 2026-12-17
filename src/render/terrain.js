// Builds the whole mountain once, as strips that follow the run. Samples are
// dense on the piste and in the park, and spread out over the far ridges.
import * as THREE from 'three';
import { snowMaterial } from './materials.js';
import { setInkId } from './pipeline.js';

const CHUNK = 24;            // metres of run per mesh (culling unit)

function lateralSamples() {
  const half = [0];
  let d = 0;
  while (d < 34) { d += 0.6; half.push(d); }
  let step = 0.6;
  while (d < 430) { step = Math.min(12, step * 1.09); d += step; half.push(d); }
  const out = [];
  for (let i = half.length - 1; i > 0; i--) out.push(-half[i]);
  for (const v of half) out.push(v);
  return out;
}

function rowPositions(course) {
  // fine rows (0.5 m) around kickers and jibs, 1 m elsewhere
  const fine = [];
  for (const k of course.kickers) fine.push([k.sRamp - 6, k.sLand1 + 6]);
  for (const f of course.features) if (f.type === 'jibramp') fine.push([f.jib.s0 - f.jib.rampLen - 3, f.jib.s0 + 2]);
  for (const f of course.features) if (f.type === 'sidehit') fine.push([f.sc - 14, f.sc + 14]);
  const isFine = (s) => fine.some(([a, b]) => s >= a && s <= b);
  const s0 = Math.ceil(course.sMin / CHUNK) * CHUNK, s1 = Math.floor(course.sMax / CHUNK) * CHUNK;
  const chunks = [];
  for (let cs = s0; cs < s1; cs += CHUNK) {
    const rows = [];
    let fineChunk = false;
    for (let s = cs; s < cs + CHUNK - 1e-6; s += 2) if (isFine(s) || isFine(s + 1)) fineChunk = true;
    const step = fineChunk ? 0.5 : 1;
    for (let s = cs; s <= cs + CHUNK + 1e-6; s += step) rows.push(s);
    chunks.push(rows);
  }
  return chunks;
}

export function buildTerrain(course) {
  const group = new THREE.Group();
  group.name = 'terrain';
  const mat = snowMaterial();
  const D = lateralSamples();
  const nd = D.length;
  const chunks = rowPositions(course);
  let verts = 0;
  for (const rows of chunks) {
    const ns = rows.length;
    const pos = new Float32Array(ns * nd * 3);
    const run = new Float32Array(ns * nd * 3);
    for (let j = 0; j < ns; j++) {
      const s = rows[j];
      const cx = course.centerX(s), ch = Math.cos(course.headingAt(s)), w = course.halfWidthAt(s);
      for (let i = 0; i < nd; i++) {
        const d = D[i];
        const x = cx + d / ch;
        const k = (j * nd + i);
        pos[k * 3] = x; pos[k * 3 + 1] = course.heightAt(x, s); pos[k * 3 + 2] = s;
        const u = Math.abs(d) / w;
        run[k * 3] = d;
        run[k * 3 + 1] = 1 - Math.min(1, Math.max(0, (u - 0.96) / 0.1));
        run[k * 3 + 2] = Math.abs(d) < 40 ? course.featureHeightAt(x, s) : 0;
      }
    }
    // normals from the grid (one extra sample beyond the chunk ends keeps seams smooth)
    const nrm = new Float32Array(ns * nd * 3);
    const P = (j, i, o) => {
      if (j < 0 || j >= ns) {
        const s = j < 0 ? rows[0] - (rows[1] - rows[0]) : rows[ns - 1] + (rows[ns - 1] - rows[ns - 2]);
        const x = course.centerX(s) + D[i] / Math.cos(course.headingAt(s));
        o[0] = x; o[1] = course.heightAt(x, s); o[2] = s; return o;
      }
      const k = (j * nd + i) * 3; o[0] = pos[k]; o[1] = pos[k + 1]; o[2] = pos[k + 2]; return o;
    };
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0], e = [0, 0, 0];
    for (let j = 0; j < ns; j++) {
      for (let i = 0; i < nd; i++) {
        P(j + 1, i, a); P(j - 1, i, b); P(j, Math.min(nd - 1, i + 1), c); P(j, Math.max(0, i - 1), e);
        const sx = a[0] - b[0], sy = a[1] - b[1], sz = a[2] - b[2];   // along the run
        const dx = c[0] - e[0], dy = c[1] - e[1], dz = c[2] - e[2];   // across
        let nx = sy * dz - sz * dy, ny = sz * dx - sx * dz, nz = sx * dy - sy * dx;
        const l = Math.hypot(nx, ny, nz) || 1;
        const k = (j * nd + i) * 3;
        nrm[k] = nx / l; nrm[k + 1] = ny / l; nrm[k + 2] = nz / l;
      }
    }
    const idx = new Uint32Array((ns - 1) * (nd - 1) * 6);
    let t = 0;
    for (let j = 0; j < ns - 1; j++) for (let i = 0; i < nd - 1; i++) {
      const v0 = j * nd + i, v1 = v0 + 1, v2 = v0 + nd, v3 = v2 + 1;
      // alternate the diagonal so long slopes don't show a grain
      if ((i + j) & 1) { idx[t++] = v0; idx[t++] = v2; idx[t++] = v1; idx[t++] = v1; idx[t++] = v2; idx[t++] = v3; }
      else { idx[t++] = v0; idx[t++] = v2; idx[t++] = v3; idx[t++] = v0; idx[t++] = v3; idx[t++] = v1; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('aRun', new THREE.BufferAttribute(run, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    group.add(m);
    verts += ns * nd;
  }
  setInkId(group, 1);
  group.userData.verts = verts;
  return group;
}

// A thin mesh laid on the snow, for dye lines and painted marks.
export function drape(course, sA, sB, dA, dB, ns, nd, lift = 0.025) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= ns; j++) {
    const s = sA + (sB - sA) * j / ns;
    const cx = course.centerX(s), ch = Math.cos(course.headingAt(s));
    for (let i = 0; i <= nd; i++) {
      const d = dA + (dB - dA) * i / nd;
      const x = cx + d / ch;
      pos.push(x, course.heightAt(x, s) + lift, s);
      uv.push(i / nd, j / ns);
    }
  }
  for (let j = 0; j < ns; j++) for (let i = 0; i < nd; i++) {
    const v0 = j * (nd + 1) + i, v1 = v0 + 1, v2 = v0 + nd + 1, v3 = v2 + 1;
    idx.push(v0, v2, v1, v1, v2, v3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
