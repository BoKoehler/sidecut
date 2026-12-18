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

  start(joints, vel, spin, rng = Math.random, course = null) {
    this.time = 0; this.settled = 0;
    const dt = 1 / 120;
    // start above the snow (a crash can be detected a little way into it):
    // lift the whole body, so the bones stay their length
    let lift = 0;
    if (course) for (let i = 0; i < JOINT_COUNT; i++) lift = Math.max(lift, course.heightAt(joints[i].x, joints[i].z) + RADIUS[i] - joints[i].y);
    for (let i = 0; i < JOINT_COUNT; i++) {
      this.p[i].copy(joints[i]);
      this.p[i].y += lift;
      // prev = pos - v*dt  (plus a little random tumble so no two crashes match)
      const jx = (rng() - 0.5) * 0.6, jy = (rng() - 0.3) * 0.6, jz = (rng() - 0.5) * 0.6;
      const q = this.p[i];
      this.prev[i].set(
        q.x - (vel.x + jx + spin.x * (joints[i].y - joints[0].y)) * dt,
        q.y - (vel.y + jy) * dt,
        q.z - (vel.z + jz + spin.z * (joints[i].y - joints[0].y)) * dt,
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
      let vx = (a.x - b.x) * 0.995, vy = (a.y - b.y) * 0.995, vz = (a.z - b.z) * 0.995;
      // nothing in a wipeout moves faster than the rider was going
      const v2 = vx * vx + vy * vy + vz * vz, vmax = 32 * dt;
      if (v2 > vmax * vmax) { const k = vmax / Math.sqrt(v2); vx *= k; vy *= k; vz *= k; }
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
          const n = course.normalAt(a.x, a.z, this.n), b = prev[i];
          const pen = (h - a.y) * n.y;
          // push out of the snow, moving the previous position too: in Verlet a
          // correction becomes velocity, and a joint found deep in the snow (a
          // head-first landing) would otherwise be fired out of it
          a.x += n.x * pen; a.y += n.y * pen; a.z += n.z * pen;
          b.x += n.x * pen; b.y += n.y * pen; b.z += n.z * pen;
          // the snow stops motion into it...
          const vn = (a.x - b.x) * n.x + (a.y - b.y) * n.y + (a.z - b.z) * n.z;
          if (vn < 0) { b.x += n.x * vn; b.y += n.y * vn; b.z += n.z * vn; }
          // ...and grabs the tumbling body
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
