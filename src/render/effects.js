// Snow spray (ink-outlined flecks) and the tracks boards leave in the snow.
import * as THREE from 'three';
import { sprayMaterial, trackMaterial } from './materials.js';
import { LAYER_NO_OUTLINE } from './pipeline.js';

export class Spray {
  constructor(max = 2400) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.size = new Float32Array(max);
    this.seed = new Float32Array(max);
    this.lifeN = new Float32Array(max);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('aLife', new THREE.BufferAttribute(this.lifeN, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    this.material = sprayMaterial();
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.layers.set(LAYER_NO_OUTLINE);
    this.points.renderOrder = 5;
    this.carry = 0;
  }

  emit(x, y, z, vx, vy, vz, spread, size, life) {
    const i = this.next; this.next = (this.next + 1) % this.max;
    const r = () => (Math.random() * 2 - 1);
    this.pos[i * 3] = x + r() * 0.08; this.pos[i * 3 + 1] = y + Math.random() * 0.05; this.pos[i * 3 + 2] = z + r() * 0.08;
    this.vel[i * 3] = vx + r() * spread; this.vel[i * 3 + 1] = vy + Math.random() * spread; this.vel[i * 3 + 2] = vz + r() * spread;
    this.life[i] = this.maxLife[i] = life * (0.6 + 0.8 * Math.random());
    this.size[i] = size * (0.5 + Math.random());
    this.seed[i] = Math.random();
  }

  update(dt, ground) {
    const p = this.pos, v = this.vel;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.lifeN[i] = 0; continue; }
      this.life[i] -= dt;
      const k = Math.exp(-2.2 * dt);
      v[i * 3] *= k; v[i * 3 + 1] = v[i * 3 + 1] * k - 9.81 * 0.55 * dt; v[i * 3 + 2] *= k;
      p[i * 3] += v[i * 3] * dt; p[i * 3 + 1] += v[i * 3 + 1] * dt; p[i * 3 + 2] += v[i * 3 + 2] * dt;
      this.lifeN[i] = Math.max(0, this.life[i] / this.maxLife[i]);
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aLife.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aSeed.needsUpdate = true;
  }

  setViewport(h) { this.material.uniforms.uScale.value = h * 0.11; }
}

const _bx = new THREE.Vector3(), _bz = new THREE.Vector3(), _by = new THREE.Vector3();

// Emits spray for one rider from what the board is doing.
export function riderSpray(spray, r, view, dt) {
  // view: { mode, vel, boardPos, q (THREE.Quaternion), skid, carving, edge, groomed, speed }
  if (view.mode !== 'ride') return;
  const sp = view.speed;
  if (sp < 2.5) return;
  _bx.set(1, 0, 0).applyQuaternion(view.q);
  _bz.set(0, 0, 1).applyQuaternion(view.q);
  _by.set(0, 1, 0).applyQuaternion(view.q);
  const vx = view.vel.x, vy = view.vel.y, vz = view.vel.z;
  const vLat = vx * _bx.x + vy * _bx.y + vz * _bx.z;
  const skid = view.skid, carve = view.carving;
  const powder = view.groomed ? 0 : 1;
  const rate = (skid * 380 + carve * 70 + powder * 120 + 8) * Math.min(1, sp / 12);
  r.carry = (r.carry || 0) + rate * dt;
  const bp = view.boardPos;
  while (r.carry >= 1) {
    r.carry -= 1;
    const along = (Math.random() - 0.5) * 1.3;
    const side = skid > 0.15 ? Math.sign(vLat) : (Math.sign(view.edge) || 1) * -1;
    const ex = bp.x + _bz.x * along + _bx.x * side * 0.14;
    const ey = bp.y + 0.03;
    const ez = bp.z + _bz.z * along + _bx.z * side * 0.14;
    const out = 1.4 + skid * 4 + carve * 1.5;
    spray.emit(ex, ey, ez,
      vx * 0.55 + _bx.x * side * out, 1.2 + skid * 2.2 + carve * 0.8 + powder * 1.2, vz * 0.55 + _bx.z * side * out,
      0.6 + skid, 0.22 + skid * 0.2 + powder * 0.15, 0.55 + skid * 0.4 + powder * 0.3);
  }
}

export function burst(spray, x, y, z, vx, vz, n, power = 1) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = (0.6 + Math.random()) * 2.4 * power;
    spray.emit(x, y + 0.05, z, vx * 0.3 + Math.cos(a) * s, 1.5 + Math.random() * 2.5 * power, vz * 0.3 + Math.sin(a) * s, 0.4, 0.3 + 0.2 * power, 0.7 + 0.4 * power);
  }
}

// Board tracks: a ring buffer of quads laid on the snow.
export class Tracks {
  constructor(maxQuads = 900) {
    this.max = maxQuads;
    this.pos = new Float32Array(maxQuads * 4 * 3);
    this.alpha = new Float32Array(maxQuads * 4);
    this.v = new Float32Array(maxQuads * 4);
    const idx = new Uint32Array(maxQuads * 6);
    for (let k = 0; k < maxQuads; k++) {
      const b = k * 4;
      idx.set([b, b + 2, b + 1, b + 1, b + 2, b + 3], k * 6);
      this.v[b] = -1; this.v[b + 1] = 1; this.v[b + 2] = -1; this.v[b + 3] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aV', new THREE.BufferAttribute(this.v, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, trackMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER_NO_OUTLINE);
    this.mesh.renderOrder = 2;
    this.next = 0;
    this.last = null;     // { lx, ly, lz, rx, ry, rz, a }
    this.dirty = false;
  }

  // Call each frame with the board's state; breaks the line in the air.
  add(onSnow, bx, by, bz, sideX, sideZ, halfW, depth, course) {
    if (!onSnow) { this.last = null; return; }
    if (this.last) {
      const dx = bx - this.last.cx, dz = bz - this.last.cz;
      if (dx * dx + dz * dz < 0.35 * 0.35) return;
      if (dx * dx + dz * dz > 6 * 6) { this.last = null; }
    }
    const lx = bx - sideX * halfW, lz = bz - sideZ * halfW;
    const rx = bx + sideX * halfW, rz = bz + sideZ * halfW;
    const ly = course.heightAt(lx, lz) + 0.012, ry = course.heightAt(rx, rz) + 0.012;
    const cur = { lx, ly, lz, rx, ry, rz, a: depth, cx: bx, cz: bz };
    if (this.last) {
      const k = this.next; this.next = (this.next + 1) % this.max;
      const p = this.pos, b = k * 12;
      const L = this.last;
      p[b] = L.lx; p[b + 1] = L.ly; p[b + 2] = L.lz;
      p[b + 3] = L.rx; p[b + 4] = L.ry; p[b + 5] = L.rz;
      p[b + 6] = lx; p[b + 7] = ly; p[b + 8] = lz;
      p[b + 9] = rx; p[b + 10] = ry; p[b + 11] = rz;
      const a = this.alpha, ab = k * 4;
      a[ab] = a[ab + 1] = L.a; a[ab + 2] = a[ab + 3] = depth;
      this.dirty = true;
    }
    this.last = cur;
  }

  reset() { this.alpha.fill(0); this.last = null; this.dirty = true; }

  flush() {
    if (!this.dirty) return;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aAlpha.needsUpdate = true;
    this.dirty = false;
  }
}
