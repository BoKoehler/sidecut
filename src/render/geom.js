// Small geometry helpers: merge pieces with vertex colours, wobble vertices so
// nothing is machine-perfect, and paint hand-lettered signs onto canvases.
import * as THREE from 'three';

export function colorize(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// Concatenate non-indexed geometries that all have position/normal/color.
export function merge(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3);
    nrm.set(g.attributes.normal.array.subarray(0, c * 3), o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array.subarray(0, c * 3), o * 3);
    else col.fill(1, o * 3, (o + c) * 3);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// Move every vertex by a hash of its position (shared corners move together),
// then recompute flat normals: crisp facets for the ink shading.
export function wobble(geo, amount, seed = 1, axes = [1, 1, 1]) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position;
  const h = (x, y, z, k) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19 + k * 3.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  for (let i = 0; i < p.count; i++) {
    const x = Math.round(p.getX(i) * 1000) / 1000, y = Math.round(p.getY(i) * 1000) / 1000, z = Math.round(p.getZ(i) * 1000) / 1000;
    p.setXYZ(i, x + h(x, y, z, 1) * amount * axes[0], y + h(x, y, z, 2) * amount * axes[1], z + h(x, y, z, 3) * amount * axes[2]);
  }
  g.computeVertexNormals();
  return g;
}

export function flatNormals(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  return g;
}

// A seeded random so props look the same for everyone in a party.
export function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export const FONT = '"Shantell Sans", "Comic Sans MS", cursive';

// Hand-lettered sign or banner on a canvas. Lines are jittered per letter.
export function paintCanvas(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

export function wobblyRect(ctx, x, y, w, h, rnd, jit = 3) {
  const pts = [];
  const steps = 6;
  for (let i = 0; i < steps; i++) pts.push([x + w * i / steps, y]);
  for (let i = 0; i < steps; i++) pts.push([x + w, y + h * i / steps]);
  for (let i = 0; i < steps; i++) pts.push([x + w - w * i / steps, y + h]);
  for (let i = 0; i < steps; i++) pts.push([x, y + h - h * i / steps]);
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const jx = px + (rnd() - 0.5) * jit, jy = py + (rnd() - 0.5) * jit;
    if (i === 0) ctx.moveTo(jx, jy); else ctx.lineTo(jx, jy);
  });
  ctx.closePath();
}

export function letter(ctx, text, x, y, size, rnd, { weight = 700, color = '#1f2433', align = 'center', jitter = 0.06 } = {}) {
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${size}px ${FONT}`;
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  [...text].forEach((ch, i) => {
    ctx.save();
    ctx.translate(cx + widths[i] / 2, y + (rnd() - 0.5) * size * jitter);
    ctx.rotate((rnd() - 0.5) * jitter * 2);
    ctx.textAlign = 'center';
    ctx.fillText(ch, 0, 0);
    ctx.restore();
    cx += widths[i];
  });
}
