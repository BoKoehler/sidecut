// Procedural rider skeleton.
//
// While riding, limbs are placed from the physics state (leg compression,
// lean, twist, grabs) with two-bone IK and a little spring lag on the arms.
// When the rider crashes the same 15 joints become Verlet particles (ragdoll),
// so the renderer and the network only ever deal with one skeleton.

import { V3, clamp } from './math.js';

export const J = {
  pelvis: 0, chest: 1, head: 2,
  shoulderF: 3, elbowF: 4, handF: 5,
  shoulderB: 6, elbowB: 7, handB: 8,
  kneeF: 9, footF: 10, kneeB: 11, footB: 12,
  nose: 13, tail: 14,
};
export const JOINT_COUNT = 15;

export const BONES = [
  // [a, b, length] - lengths in metres
  [J.pelvis, J.chest, 0.34], [J.chest, J.head, 0.27],
  [J.chest, J.shoulderF, 0.18], [J.chest, J.shoulderB, 0.18], [J.shoulderF, J.shoulderB, 0.36],
  [J.shoulderF, J.elbowF, 0.29], [J.elbowF, J.handF, 0.28],
  [J.shoulderB, J.elbowB, 0.29], [J.elbowB, J.handB, 0.28],
  [J.pelvis, J.kneeF, 0.46], [J.kneeF, J.footF, 0.44],
  [J.pelvis, J.kneeB, 0.46], [J.kneeB, J.footB, 0.44],
  [J.nose, J.tail, 1.56],
];

const L_THIGH = 0.44, L_SHIN = 0.44, L_UPPER = 0.29, L_FORE = 0.28;

const _d = new V3(), _p = new V3(), _t = new V3();
// Two-bone IK: writes the middle joint and the end effector.
function twoBone(root, target, l1, l2, pole, outMid, outEnd) {
  _d.copy(target).sub(root);
  let dist = _d.len();
  if (dist < 1e-5) { _d.set(0, -1, 0); dist = 1e-5; } else _d.scale(1 / dist);
  const reach = clamp(dist, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const cosA = clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _p.copy(pole).addScaled(_d, -pole.dot(_d));
  if (_p.lenSq() < 1e-8) _p.set(_d.y, -_d.x, 0);
  _p.normalize();
  outMid.copy(root).addScaled(_d, l1 * cosA).addScaled(_p, l1 * sinA);
  outEnd.copy(root).addScaled(_d, reach);
}

export class PoseSolver {
  constructor() {
    this.joints = Array.from({ length: JOINT_COUNT }, () => new V3());
    this.armOff = [new V3(), new V3()];
    this.armVel = [new V3(), new V3()];
    this.prevVel = null;
    this.look = new V3(0, 0, 1);
    // scratch
    this.bx = new V3(); this.by = new V3(); this.bz = new V3();
    this.toe = new V3(); this.up = new V3(); this.ax = new V3(); this.fwd = new V3();
    this.hipF = new V3(); this.hipB = new V3(); this.tmp = new V3(); this.tmp2 = new V3(); this.pole = new V3();
    this.ins = new V3(); this.reach = new V3();
  }

  // p: { boardPos, boardQuat, legLen, bodyUp, fore, twist, grab, grabAmt, armsOut, tuck, toeSign, vel, dt }
  solve(p) {
    const j = this.joints;
    const { bx, by, bz, toe, up, ax, fwd } = this;
    bx.set(1, 0, 0).applyQuat(p.boardQuat);
    by.set(0, 1, 0).applyQuat(p.boardQuat);
    bz.set(0, 0, 1).applyQuat(p.boardQuat);
    toe.copy(bx).scale(p.toeSign);                       // direction the rider faces
    up.copy(p.bodyUp).normalize();

    // board + feet
    j[J.nose].copy(p.boardPos).addScaled(bz, 0.78).addScaled(by, 0.03);
    j[J.tail].copy(p.boardPos).addScaled(bz, -0.78).addScaled(by, 0.03);
    j[J.footF].copy(p.boardPos).addScaled(by, 0.08).addScaled(bz, 0.25);
    j[J.footB].copy(p.boardPos).addScaled(by, 0.08).addScaled(bz, -0.25);

    // pelvis sits over the board, shifted by fore/aft weight and lean
    const pel = j[J.pelvis];
    pel.copy(p.boardPos).addScaled(up, Math.max(0.3, p.legLen - 0.05)).addScaled(bz, p.fore * 0.13).addScaled(toe, -0.03 - 0.05 * p.tuck);

    // spine leans a little toward the toes, more when tucked
    fwd.copy(toe).projectOnPlane(up).normalize();
    this.tmp.copy(up).addScaled(fwd, 0.22 + 0.45 * p.tuck).addScaled(bz, p.fore * 0.35).normalize();
    j[J.chest].copy(pel).addScaled(this.tmp, 0.34);
    const spine = this.tmp2.copy(this.tmp);
    j[J.head].copy(j[J.chest]).addScaled(spine, 0.25).addScaled(fwd, 0.04);

    // shoulder line follows the board, twisted by wind-up / counter-rotation
    const tw = 0.28 + p.twist;
    ax.copy(bz).projectOnPlane(spine).normalize();
    const side = this.pole.crossVectors(spine, ax);      // perpendicular in the shoulder plane
    const c = Math.cos(tw), s = Math.sin(tw);
    // rotate ax about spine by tw
    const axX = ax.x * c + side.x * s, axY = ax.y * c + side.y * s, axZ = ax.z * c + side.z * s;
    ax.set(axX, axY, axZ);
    j[J.shoulderF].copy(j[J.chest]).addScaled(ax, 0.18);
    j[J.shoulderB].copy(j[J.chest]).addScaled(ax, -0.18);
    const face = this.fwd.crossVectors(ax, spine).normalize();
    if (face.dot(toe) < 0) face.scale(-1);

    // springy arms: hands lag behind sudden board accelerations
    if (p.vel && p.dt > 0) {
      if (!this.prevVel) this.prevVel = p.vel.clone();
      const acc = this.tmp.copy(p.vel).sub(this.prevVel).scale(1 / p.dt);
      if (acc.len() > 120) acc.normalize().scale(120);
      for (let i = 0; i < 2; i++) {
        const o = this.armOff[i], v = this.armVel[i];
        v.addScaled(o, -70 * p.dt).addScaled(v, -10 * p.dt).addScaled(acc, -0.012 * (i ? 1.15 : 0.9) * p.dt * 10);
        o.addScaled(v, p.dt);
        if (o.len() > 0.28) o.normalize().scale(0.28);
      }
      this.prevVel.copy(p.vel);
    }

    // hand targets
    const hf = this.hipF, hb = this.hipB;  // reuse as scratch for hand targets
    const out = p.armsOut;
    hf.copy(j[J.shoulderF]).addScaled(ax, 0.2 + 0.28 * out).addScaled(face, 0.2 - 0.08 * out).addScaled(spine, -0.4 + 0.38 * out).add(this.armOff[0]);
    hb.copy(j[J.shoulderB]).addScaled(ax, -0.12 - 0.3 * out).addScaled(face, 0.12 - 0.06 * out).addScaled(spine, -0.42 + 0.36 * out).add(this.armOff[1]);
    if (p.grab && p.grabAmt > 0) {
      const g = this.tmp.copy(p.boardPos).addScaled(by, 0.06);
      let hand = hb;
      if (p.grab === 1) { g.addScaled(toe, 0.14).addScaled(bz, -0.06); hand = hb; }        // indy: back hand, toe edge
      else if (p.grab === 2) { g.addScaled(toe, -0.14).addScaled(bz, 0.04); hand = hf; }   // melon: front hand, heel edge
      else if (p.grab === 3) { g.addScaled(bz, 0.66); hand = hf; }                          // nose
      else { g.addScaled(bz, -0.66); hand = hb; }                                          // tail
      hand.x += (g.x - hand.x) * p.grabAmt; hand.y += (g.y - hand.y) * p.grabAmt; hand.z += (g.z - hand.z) * p.grabAmt;
    }
    // deep carve: the inside hand reaches for the snow (front hand ahead on a
    // toeside turn, back hand trailing on a heelside one)
    if (p.carve > 0.05 && p.n) {
      const ins = this.ins.copy(up).addScaled(p.n, -up.dot(p.n));
      const lean = ins.len();
      const k = p.carve * clamp((lean - 0.35) / 0.35, 0, 1);
      if (k > 0) {
        const toeTurn = ins.dot(toe) > 0;
        const hand = toeTurn ? hf : hb;
        const g = this.reach.copy(p.boardPos).addScaled(p.n, 0.12)
          .addScaled(toe, toeTurn ? 0.55 : -0.5).addScaled(bz, toeTurn ? 0.2 : -0.2);
        hand.x += (g.x - hand.x) * k; hand.y += (g.y - hand.y) * k; hand.z += (g.z - hand.z) * k;
      }
    }
    this.pole.copy(spine).scale(-0.6).addScaled(face, -0.3).addScaled(ax, 0.5);
    twoBone(j[J.shoulderF], hf, L_UPPER, L_FORE, this.pole, j[J.elbowF], j[J.handF]);
    this.pole.copy(spine).scale(-0.6).addScaled(face, -0.3).addScaled(ax, -0.5);
    twoBone(j[J.shoulderB], hb, L_UPPER, L_FORE, this.pole, j[J.elbowB], j[J.handB]);

    // legs: hips either side of the pelvis along the board, knees toward the toes
    const hipAx = this.tmp.copy(bz).projectOnPlane(up).normalize();
    const hipF = this.tmp2.copy(pel).addScaled(hipAx, 0.1);
    this.pole.copy(toe).addScaled(bz, 0.25).addScaled(up, 0.1);
    twoBone(hipF, j[J.footF], L_THIGH, L_SHIN, this.pole, j[J.kneeF], _t);
    const hipB = hipF.copy(pel).addScaled(hipAx, -0.1);
    this.pole.copy(toe).addScaled(bz, -0.1).addScaled(up, 0.1);
    twoBone(hipB, j[J.footB], L_THIGH, L_SHIN, this.pole, j[J.kneeB], _t);

    this.look.copy(p.look || face);
    return j;
  }
}
