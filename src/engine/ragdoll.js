// Verlet ragdoll (Jakobsen, "Advanced Character Physics", GDC 2001 - the
// method behind Hitman's bodies): joints are particles, bones are distance
// constraints solved by relaxation, terrain is a position projection.
// The board stays strapped to the feet, so wipeouts tumble like real ones.

import { V3 } from './math.js';
import { J, JOINT_COUNT, BONES } from './pose.js';
import { G } from './config.js';

const RADIUS = [0.14, 0.15, 0.13, 0.07, 0.06, 0.06, 0.07, 0.06, 0.06, 0.07, 0.06, 0.07, 0.06, 0.05, 0.05];

export class Ragdoll {
  constructor() {
    this.p = Array.from({ length: JOINT_COUNT }, () => new V3());
    this.prev = Array.from({ length: JOINT_COUNT }, () => new V3());
    this.cons = [];
    this.time = 0;
    this.settled = 0;
    this.n = new V3();
  }

  start(joints, vel, spin, rng = Math.random) {
    this.time = 0; this.settled = 0;
    const dt = 1 / 120;
    for (let i = 0; i < JOINT_COUNT; i++) {
      this.p[i].copy(joints[i]);
      // prev = pos - v*dt  (plus a little random tumble so no two crashes match)
      const jx = (rng() - 0.5) * 0.6, jy = (rng() - 0.3) * 0.6, jz = (rng() - 0.5) * 0.6;
      this.prev[i].set(
        joints[i].x - (vel.x + jx + spin.x * (joints[i].y - joints[0].y)) * dt,
        joints[i].y - (vel.y + jy) * dt,
        joints[i].z - (vel.z + jz + spin.z * (joints[i].y - joints[0].y)) * dt,
      );
    }
    // bones from the current pose (keeps proportions exact), plus braces
    this.cons.length = 0;
    const link = (a, b, stiff = 1, min = false) => this.cons.push({ a, b, len: joints[a].clone().sub(joints[b]).len(), stiff, min });
    for (const [a, b] of BONES) link(a, b);
    // rigid board + bindings
    link(J.footF, J.nose); link(J.footF, J.tail); link(J.footB, J.nose); link(J.footB, J.tail); link(J.footF, J.footB);
    // torso box
    link(J.pelvis, J.shoulderF, 0.9); link(J.pelvis, J.shoulderB, 0.9); link(J.head, J.shoulderF, 0.8); link(J.head, J.shoulderB, 0.8);
    // soft limits: keep limbs from folding through the body
    link(J.pelvis, J.footF, 0.5, true); link(J.pelvis, J.footB, 0.5, true); link(J.head, J.pelvis, 0.6, true);
    link(J.handF, J.shoulderB, 0.3, true); link(J.handB, J.shoulderF, 0.3, true);
    for (const c of this.cons) if (c.min) c.len *= 0.55;
  }

  step(dt, course) {
    this.time += dt;
    const p = this.p, prev = this.prev;
    let motion = 0;
    for (let i = 0; i < JOINT_COUNT; i++) {
      const a = p[i], b = prev[i];
      const vx = (a.x - b.x) * 0.995, vy = (a.y - b.y) * 0.995, vz = (a.z - b.z) * 0.995;
      b.copy(a);
      a.x += vx; a.y += vy - G * dt * dt; a.z += vz;
      motion += vx * vx + vy * vy + vz * vz;
    }
    for (let it = 0; it < 8; it++) {
      for (const c of this.cons) {
        const a = p[c.a], b = p[c.b];
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        if (c.min && d >= c.len) continue;
        const diff = ((d - c.len) / d) * 0.5 * c.stiff;
        a.x += dx * diff; a.y += dy * diff; a.z += dz * diff;
        b.x -= dx * diff; b.y -= dy * diff; b.z -= dz * diff;
      }
      // terrain: push particles out along the surface normal, with friction
      for (let i = 0; i < JOINT_COUNT; i++) {
        const a = p[i];
        const h = course.heightAt(a.x, a.z) + RADIUS[i];
        if (a.y < h) {
          course.normalAt(a.x, a.z, this.n);
          const pen = (h - a.y) * this.n.y;
          a.x += this.n.x * pen; a.y += this.n.y * pen; a.z += this.n.z * pen;
          // friction: snow grabs the tumbling body
          const b = prev[i];
          b.x += (a.x - b.x) * 0.12; b.z += (a.z - b.z) * 0.12;
        }
      }
    }
    const speed = Math.sqrt(motion / JOINT_COUNT) / dt;
    this.settled = speed < 1.2 ? this.settled + dt : 0;
    return speed;
  }

  // velocity of the pelvis (m/s), for camera + respawn decisions
  velocity(out, dt) {
    return out.copy(this.p[0]).sub(this.prev[0]).scale(1 / dt);
  }
}
