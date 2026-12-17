// The Sidecut riding engine: one rider on one board.
//
// Ground model (all forces act on the rider's centre of mass):
//   - legs: a spring-damper between COM and board. Compressions load you up,
//     crests unload you, and the board only leaves the snow when the legs run
//     out of reach. Absorbing a landing is literally the spring doing work.
//   - carving: an edged board follows the arc set by its sidecut, R = Rsc*cos(edge)
//     (Howe 2001), but never tighter than balance allows, R >= v^2 / (g_n tan(edge))
//     (the same balance a cyclist leans to). The tighter of the two wins.
//   - grip: the edge can supply lateral force up to mu(edge) * load. Ask for more
//     and the board skids: lateral friction scrubs speed and throws spray.
//   - base friction (mu ~0.045) and air drag 1/2 rho CdA v^2 with CdA set by posture.
// Air model: angular momentum is fixed at takeoff (wind-up + pop + lip), the body's
// inertia changes with tuck/grab (spins speed up when you grab), and orientation
// integrates exactly. A small, tunable air-control torque is the one arcade assist.

import { V3, Quat, clamp, lerp, smoothstep, approach, damp, sign, DEG } from './math.js';
import { G, RIDER, SNOW, BOARD, LEGS, POP, AIR, LANDING, GRIND, REALISM, FEEL } from './config.js';
import { PoseSolver } from './pose.js';
import { Ragdoll } from './ragdoll.js';

const UP = new V3(0, 1, 0);
const tmpA = new V3(), tmpB = new V3(), tmpC = new V3(), tmpD = new V3(), tmpQ = new Quat();
const qTmp = new Quat(), qTmp2 = new Quat();

export const MODE = { RIDE: 'ride', AIR: 'air', GRIND: 'grind', CRASH: 'crash' };

export class Rider {
  constructor(course, { stance = 'regular', realism = 1, rng = Math.random } = {}) {
    this.course = course;
    this.rng = rng;
    this.setStance(stance);
    this.setRealism(realism);
    this.m = RIDER.mass;

    this.pos = new V3();          // centre of mass
    this.vel = new V3();
    this.boardPos = new V3();     // centre of the board's base
    this.heading = new V3(0, 0, 1);
    this.n = new V3(0, 1, 0);     // snow normal under the rider
    this.side = new V3(1, 0, 0);
    this.q = new Quat();          // board orientation
    this.qPrev = new Quat();
    this.L = new V3();            // angular momentum in the air (world)
    this.omega = new V3();
    this.wGround = new V3();
    this.bodyUp = new V3(0, 1, 0);

    this.edge = 0; this.legLen = LEGS.restRide; this.legRest = LEGS.restRide;
    // The rider's weight shift (-1 heel .. +1 toe, in steering terms) is a body,
    // not a switch: it follows the keys through a critically damped spring, so a
    // tap leans a little and holding a key rolls you onto the edge over ~0.5 s.
    this.lean = 0; this.leanVel = 0;
    this.pivotYaw = 0;            // smoothed rider-driven yaw (skids, slashes, pivots)
    this.charge = 0; this.jumpHeld = false; this.spinPre = 0; this.flipPre = 0; this.rollPre = 0;
    this.coyote = 0;              // seconds since leaving the ground (late pop window)
    this.tuck = 0; this.fore = 0; this.twist = 0; this.armsOut = 0.3; this.carveAmt = 0;
    this.grab = 0; this.grabAmt = 0; this.lastGrab = 0;
    this.mode = MODE.RIDE;
    this.switchRiding = false;
    this.skid = 0; this.carving = 0; this.load = 1;
    this.wobble = 0;
    this.speed = 0;
    this.groomed = true;

    this.air = null;              // per-jump stats
    this.grind = null;
    this.crashTime = 0;
    this.lastSafeS = 0;
    this.time = 0;

    this.events = [];
    this.poseSolver = new PoseSolver();
    this.ragdoll = new Ragdoll();
    this.joints = this.poseSolver.joints;
    this.nearby = [];
  }

  setStance(stance) { this.stance = stance; this.toeSign = stance === 'goofy' ? 1 : -1; }
  setRealism(i) { this.realismIndex = clamp(i | 0, 0, REALISM.length - 1); this.rz = REALISM[this.realismIndex]; }

  // Put the rider on the run at distance s, standing, pointed down the fall line.
  spawn(s, d = 0, speed = 0) {
    const c = this.course;
    const p = c.runPoint(s, d);
    c.normalAt(p.x, p.z, this.n);
    this.heading.set(Math.sin(p.heading), 0, Math.cos(p.heading)).projectOnPlane(this.n).normalize();
    this.boardPos.set(p.x, p.y, p.z);
    this.legLen = LEGS.restRide - 0.05;
    this.pos.copy(this.boardPos).addScaled(this.n, this.legLen);
    this.vel.copy(this.heading).scale(speed);
    this.edge = 0; this.charge = 0; this.spinPre = this.flipPre = this.rollPre = 0;
    this.lean = 0; this.leanVel = 0; this.pivotYaw = 0;
    this.mode = MODE.RIDE; this.air = null; this.grind = null; this.grab = 0; this.grabAmt = 0;
    this.tuck = 0; this.fore = 0; this.twist = 0; this.wobble = 0; this.switchRiding = false;
    this.L.set(0, 0, 0); this.omega.set(0, 0, 0); this.wGround.set(0, 0, 0);
    this.bodyUp.copy(this.n);
    this.lastSafeS = s;
    this.updateBoardQuat(0);
    this.qPrev.copy(this.q);
    this.poseSolver.prevVel = null;
    this.events.push({ type: 'spawn', s });
  }

  // A shove off the start deck: a couple of skating strides' worth of speed.
  push(v = 4.2) {
    if (this.mode !== MODE.RIDE) return;
    this.vel.addScaled(this.heading, v);
    this.events.push({ type: 'push' });
  }

  // Back on your feet after a crash or a reset: a little behind where you were.
  respawn(sHint) {
    const c = this.course;
    const s = c.safeS(sHint != null ? sHint : this.lastSafeS - 6);
    this.spawn(s, 0, Math.min(c.speedAtS(s) * 0.75, 12));
  }

  // ------------------------------------------------------------------ step
  // input: { x: -1..1 (A/D), y: -1..1 (W/S), q: -1..1 (Q/E), jump, tuck, grab: 0-4 }
  step(input, dt) {
    this.time += dt;
    if (this.grindCool) { this.grindCool.t -= dt; if (this.grindCool.t <= 0) this.grindCool = null; }
    if (input.respawn && this.mode !== MODE.CRASH) { this.respawn(this.lastSafeS); this.events.push({ type: 'reset' }); }
    this.qPrev.copy(this.q);
    if (this.mode === MODE.RIDE) this.stepGround(input, dt);
    else if (this.mode === MODE.AIR) this.stepAir(input, dt);
    else if (this.mode === MODE.GRIND) this.stepGrind(input, dt);
    else this.stepCrash(input, dt);

    if (this.mode !== MODE.CRASH) {
      this.collideObstacles();
      if (!this.pos.isFinite() || !this.vel.isFinite() || !this.q.isFinite()) {
        // never let a bad number escape: drop the rider back on the run
        this.respawn(this.lastSafeS);
      }
      this.solvePose(dt);
    }
    // left the mountain? put them back
    const rc = this.course.runCoords(this.pos.x, this.pos.z);
    if (Math.abs(rc.d) > 190 || this.pos.z < this.course.startS - 60 || this.pos.z > this.course.sMax - 40) this.respawn(this.lastSafeS);
  }

  // ------------------------------------------------------------ on the snow
  stepGround(input, dt) {
    const c = this.course, m = this.m, rz = this.rz;
    const n = this.n;
    // The board is 1.56 m long and bridges anything shorter: take the snow plane
    // from nose, tail and both edges instead of a single point.
    const h = this.boardPlane(n);
    let L = (this.pos.y - h) * n.y;
    const Ldot = (L - this.legLen) / dt;

    // Legs ran out of reach: the board has left the snow.
    if (L > LEGS.max) { this.takeoff(input, false); return; }

    // Bottomed out: legs can't compress further, the snow stops you hard.
    if (L < LEGS.min) {
      this.pos.addScaled(n, LEGS.min - L);
      L = LEGS.min;
      const vn = this.vel.dot(n);
      if (vn < 0) {
        this.vel.addScaled(n, -vn);
        if (-vn > 7.5 * rz.landingForgive) { this.crash('bottomed out'); return; }
        if (-vn > 2.5) this.events.push({ type: 'thud', impact: -vn });
      }
    }
    this.legLen = L;

    // --- local frame on the snow
    const f = this.heading.projectOnPlane(n);
    if (f.lenSq() < 1e-6) f.copy(this.vel).projectOnPlane(n);
    if (f.lenSq() < 1e-6) f.set(0, 0, 1).projectOnPlane(n);
    f.normalize();
    const sd = this.side.crossVectors(n, f);          // board's +X side, in the snow plane
    const vn = this.vel.dot(n);
    const vt = tmpA.copy(this.vel).addScaled(n, -vn);
    const speed = vt.len();
    this.speed = speed;
    const vLong = vt.dot(f), vLat = vt.dot(sd);
    if (speed > 1.2) this.switchRiding = vLong < 0;
    const sigma = this.switchRiding ? -1 : 1;

    // --- rider inputs
    const jump = !!input.jump;
    const steerKey = clamp(input.x || 0, -1, 1);
    // weight shift: slower, smoother body moves at speed, quick feet when slow
    const wL = lerp(FEEL.leanOmegaSlow, FEEL.leanOmegaFast, smoothstep(2, 14, speed));
    const leanT = jump ? steerKey * 0.2 : steerKey;    // crouched, the arrows wind up a spin instead
    this.leanVel += (wL * wL * (leanT - this.lean) - 2 * wL * this.leanVel) * dt;
    this.lean = clamp(this.lean + this.leanVel * dt, -1.05, 1.05);
    const steer = clamp(this.lean, -1, 1);
    const brake = !jump && (input.y || 0) < -0.3 ? -(input.y) : 0;
    const press = !jump && (input.y || 0) > 0.3 ? input.y : 0;
    const tuckIn = !!input.tuck && !jump && !brake;
    this.tuck = approach(this.tuck, tuckIn ? 1 : 0, dt * 4);

    if (jump) {
      this.charge = Math.min(1, this.charge + dt / POP.chargeTime);
      // winding up: arrows load rotation instead of steering
      this.spinPre = approach(this.spinPre, steerKey, dt / AIR.windupTime);
      this.flipPre = approach(this.flipPre, clamp(input.y || 0, -1, 1), dt / AIR.windupTime);
      this.rollPre = approach(this.rollPre, clamp(input.q || 0, -1, 1), dt / AIR.windupTime);
    } else {
      this.spinPre = approach(this.spinPre, 0, dt * 3);
      this.flipPre = approach(this.flipPre, 0, dt * 3);
      this.rollPre = approach(this.rollPre, 0, dt * 3);
    }
    const released = this.jumpHeld && !jump;
    this.jumpHeld = jump;

    this.legRest = jump ? LEGS.restCrouch : this.tuck > 0.5 ? LEGS.restTuck : LEGS.restRide;
    const steerEff = steer;

    // --- edge angle
    const maxEdge = BOARD.maxEdge * clamp(0.42 + speed / 15, 0.42, 1) * (1 - 0.35 * this.tuck);
    let edgeTarget = -sigma * steerEff * maxEdge;
    let slashYaw = 0;
    if (brake > 0 && speed > 1.5) {
      // speed check: swing the board across the fall line and skid on the uphill edge
      const vdir = tmpB.copy(vt).normalize();
      const perp = tmpC.crossVectors(n, vdir);
      if (perp.dot(f) < 0) perp.scale(-1);
      const err = Math.atan2(tmpD.crossVectors(f, perp).dot(n), f.dot(perp));
      slashYaw = clamp(err * 5, -FEEL.slashRate, FEEL.slashRate) * brake;
      edgeTarget = Math.abs(vLat) > 0.6 ? -sign(vLat) * 18 * DEG * brake : 0;
    }
    // Sliding sideways? A real rider keeps the downhill (leading) edge up; only
    // 'real' mode lets a keyboard tap roll you onto it.
    if (this.realismIndex > 0 && Math.abs(vLat) > 2.5 && edgeTarget * vLat > 0) edgeTarget = 0;
    this.edge = approach(this.edge, edgeTarget, BOARD.edgeRate * dt);
    const absE = Math.abs(this.edge);
    const engage = smoothstep(BOARD.engageEdge, BOARD.fullEngageEdge, absE);

    // --- loads
    let Fleg = LEGS.stiffness * (this.legRest - L) - LEGS.damping * Ldot;
    Fleg = clamp(Fleg, 0, 6000);
    const gN = Math.max(Fleg / m, 1.5);
    this.load = Fleg / (m * G);

    // --- catching an edge: the downhill edge digs in while you're sliding sideways
    if (rz.edgeCatch > 0 && this.edge * vLat > 0 && absE > 10 * DEG && Math.abs(vLat) > 5.2 / rz.edgeCatch) {
      if (Math.abs(vLat) > 7 / rz.edgeCatch && speed > 6) { this.crash('caught an edge'); return; }
      this.vel.scale(0.6); this.edge = 0; this.wobble = 1;
      this.events.push({ type: 'stumble' });
    }

    // --- snow grip
    this.groomed = c.isGroomed(this.pos.x, this.pos.z);
    let gripMu = this.groomed ? lerp(SNOW.gripFlat, SNOW.gripCarve, engage) : lerp(SNOW.gripFlat * 1.5, SNOW.gripPowder, engage);
    gripMu *= 1 - 0.18 * press;
    const Gmax = gripMu * Fleg;

    // --- carving: sidecut geometry vs balance, whichever is wider
    let kappa = 0;
    if (engage > 0) {
      const rGeo = BOARD.sidecutRadius * Math.cos(absE);
      const rBal = (speed * speed) / (gN * Math.tan(absE));
      kappa = sign(this.edge) * engage / Math.max(rGeo, rBal);
    }
    const yawCarve = kappa * vLong;

    // --- lateral: the edge cancels sideways motion until grip runs out
    const Freq = -m * vLat / dt;
    let Flat, gripRatio = 1;
    if (Math.abs(Freq) <= Gmax) { Flat = Freq; this.skid = approach(this.skid, 0, dt * 6); }
    else {
      // sliding: snow is machined by the edge, kinetic resistance ~55% of static grip
      Flat = sign(Freq) * Gmax * 0.55;
      gripRatio = Gmax / Math.abs(Freq);
      this.skid = Math.min(1, Math.abs(vLat) / 6);
    }
    this.carving = engage * (1 - this.skid) * smoothstep(4, 9, speed);

    // --- yaw: carve rotation + rider pivot (skidded turns, butters) + slash
    const slow = 1 - smoothstep(2, 7, speed);
    const pivotFactor = (0.32 + 0.9 * slow) * (1 - 0.75 * engage * (1 - slow)) + 0.6 * press * slow;
    // Sliding with a flat, centred board it straightens out toward the direction
    // of travel (nose or tail first, whichever is closer).
    let alignYaw = 0;
    if (!brake && speed > 1.5 && Math.abs(vLat) > 0.4) {
      const slip = Math.atan2(vLat, Math.abs(vLong));        // + means sliding toward +sd
      const k = 3.2 * (1 - 0.8 * engage) * (1 - 0.6 * Math.min(1, Math.abs(steerEff)));
      alignYaw = slip * k * (vLong >= 0 ? 1 : -1);
    }
    // the board and rider have rotational inertia: rider-driven yaw builds up
    // and dies away instead of snapping (carving yaw comes from the arc itself)
    const pivotT = -steerEff * BOARD.pivotRate * pivotFactor + slashYaw + alignYaw;
    this.pivotYaw += (pivotT - this.pivotYaw) * damp(FEEL.yawResponse, dt);
    const yaw = yawCarve * gripRatio + this.pivotYaw;

    // --- longitudinal friction, drag, skating
    const mu = this.groomed ? SNOW.muGroomed : SNOW.muPowder;
    const Ff = -mu * Fleg * Math.tanh(vLong / 0.4);
    const cda = lerp(RIDER.cdaUpright, RIDER.cdaTuck, this.tuck);
    const vmag = this.vel.len();
    let skate = 0;
    if (press > 0 && speed < 3.5 && Math.abs(vLong) < 3.5) skate = 220 * sigma * (1 - speed / 3.5);

    // --- integrate (semi-implicit Euler)
    const F = tmpB.set(0, -m * G, 0);
    F.addScaled(n, Fleg).addScaled(f, Ff + skate).addScaled(sd, Flat);
    F.addScaled(this.vel, -0.5 * RIDER.airDensity * cda * vmag);
    if (!this.groomed) F.addScaled(this.vel, -SNOW.powderSinkDrag * m * Math.min(vmag, 25) * 0.08);
    this.vel.addScaled(F, dt / m);
    this.pos.addScaled(this.vel, dt);

    // rotate heading about the normal
    const ang = yaw * dt;
    const cs = Math.cos(ang), sn = Math.sin(ang);
    this.heading.set(f.x * cs + sd.x * sn, f.y * cs + sd.y * sn, f.z * cs + sd.z * sn);

    // --- pose drivers
    this.fore = approach(this.fore, press * 0.85 - brake * 0.35, dt * 4);
    this.twist = lerp(this.twist, -this.spinPre * 0.95 - sign(this.edge) * sigma * 0.15 * engage, damp(8, dt));
    this.armsOut = lerp(this.armsOut, 0.18 + 0.35 * this.skid + 0.25 * engage + 0.6 * this.wobble, damp(5, dt));
    this.carveAmt = lerp(this.carveAmt, engage * smoothstep(9, 16, speed) * (1 - this.tuck) * (1 - this.skid), damp(4, dt));
    this.wobble = approach(this.wobble, 0, dt * 1.5);
    this.grab = 0; this.grabAmt = approach(this.grabAmt, 0, dt * 8);
    // body leans with the net force: snow reaction + centripetal (balance)
    const ac = tmpC.crossVectors(n, vt).scale(yaw);
    const lean = tmpD.copy(n).scale(gN).add(ac).normalize();
    this.bodyUp.x += (lean.x - this.bodyUp.x) * damp(9, dt);
    this.bodyUp.y += (lean.y - this.bodyUp.y) * damp(9, dt);
    this.bodyUp.z += (lean.z - this.bodyUp.z) * damp(9, dt);
    this.bodyUp.normalize();

    this.updateBoardQuat(press);
    // smoothed rate the board is rotating on the snow (lip transitions, rollers)
    const wg = this.groundAngularVelocity(dt);
    const kq = damp(9, dt);
    this.wGround.x += (wg.x - this.wGround.x) * kq; this.wGround.y += (wg.y - this.wGround.y) * kq; this.wGround.z += (wg.z - this.wGround.z) * kq;
    if (this.wGround.len() > 1.6) this.wGround.normalize().scale(1.6);
    this.boardPos.copy(this.pos).addScaled(n, -this.legLen);
    this.boardPos.y = c.heightAt(this.boardPos.x, this.boardPos.z);

    // remember a safe place to come back to
    const rc = c.runCoords(this.pos.x, this.pos.z);
    if (Math.abs(rc.u) < 0.9 && speed > 2 && !c.inKickerZone(rc.s)) this.lastSafeS = rc.s;

    // rails/boxes can be ridden onto from the snow
    if (this.tryGrind()) return;

    // --- pop!
    if (released) {
      const impulse = lerp(POP.minImpulse, POP.maxImpulse, this.charge);
      this.vel.addScaled(n, impulse);
      this.events.push({ type: 'pop', charge: this.charge });
      this.charge = 0;
      this.takeoff(input, true);
      return;
    }
    if (!jump) this.charge = 0;
  }

  boardPlane(n) {
    const c = this.course, p = this.pos;
    let fx = this.heading.x, fz = this.heading.z;
    const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    const a = 0.66, b = 0.22;
    const hN = c.heightAt(p.x + fx * a, p.z + fz * a), hT = c.heightAt(p.x - fx * a, p.z - fz * a);
    const hL = c.heightAt(p.x - fz * b, p.z + fx * b), hR = c.heightAt(p.x + fz * b, p.z - fx * b);
    // along = (2a fx, hN-hT, 2a fz), across = (-2b fz, hL-hR, 2b fx); n = across x along
    const ax = 2 * a * fx, ay = hN - hT, az = 2 * a * fz;
    const cx = -2 * b * fz, cy = hL - hR, cz = 2 * b * fx;
    n.set(cy * az - cz * ay, cz * ax - cx * az, cx * ay - cy * ax);
    if (n.y < 0) n.scale(-1);
    n.normalize();
    if (!(n.y > 0.2)) { c.normalAt(p.x, p.z, n); return c.heightAt(p.x, p.z); }
    return (hN + hT) * 0.5;
  }

  updateBoardQuat(press) {
    const n = this.n, f = this.heading;
    // board up = snow normal rolled onto the active edge
    const e = this.edge;
    const sd = tmpC.crossVectors(n, f);
    const by = tmpD.copy(n).scale(Math.cos(e)).addScaled(sd, Math.sin(e)).normalize();
    const bz = tmpB.copy(f).projectOnPlane(by).normalize();
    const bx = tmpA.crossVectors(by, bz);
    this.q.setFromBasis(bx, by, bz);
    if (press) {
      qTmp.setAxisAngle(bx, 0.1 * press * (this.switchRiding ? -1 : 1));
      this.q.premultiply(qTmp);
    }
  }

  // ------------------------------------------------------------ leaving the snow
  takeoff(input, popped) {
    const sigma = this.switchRiding ? -1 : 1;
    const by = tmpA.set(0, 1, 0).applyQuat(this.q);
    const bz = tmpB.set(0, 0, 1).applyQuat(this.q);
    const toe = tmpC.set(this.toeSign, 0, 0).applyQuat(this.q);
    // travel direction (horizontal)
    const travel = tmpD.set(this.vel.x, 0, this.vel.z);
    if (travel.lenSq() < 1e-4) travel.set(bz.x * sigma, 0, bz.z * sigma);
    travel.normalize();
    const flipAxis = new V3().crossVectors(UP, travel).normalize();
    const rollAxis = new V3().crossVectors(toe, by).normalize();

    // Spin and roll already happening on the snow carry over (a carve's yaw, an
    // edge change). Pitch is different: on a ramp the snow's own curvature (and
    // the lip, where the surface drops away) would throw the rider end over end.
    // Riders manage pitch at takeoff instead, rotating just enough that the board
    // meets the landing slope at touchdown. The flight itself is ballistic (the
    // assumption jump-design research builds landings around: Petrone et al.
    // 2017), so we predict the touchdown and set the pitch rate to match it.
    const w = new V3().copy(this.wGround);
    w.addScaled(flipAxis, -w.dot(flipAxis)).scale(AIR.lipPitchCarry);
    const pred = this.predictTouchdown();
    if (pred) {
      // signed angle (about flipAxis) that brings the board's up onto the landing normal
      const cr = tmpB.crossVectors(by, pred.n);
      const ang = Math.atan2(cr.dot(flipAxis), clamp(by.dot(pred.n), -1, 1));
      const matched = this.rz.pitchMatch != null ? this.rz.pitchMatch : 0.9;
      w.addScaled(flipAxis, clamp(ang / Math.max(pred.t, 0.25), -2.5, 2.5) * matched);
    }
    // wind-up: arrows held while crouched preload rotation (most rotation is made before takeoff)
    w.addScaled(by, -this.spinPre * AIR.windupSpinRate);
    w.addScaled(flipAxis, this.flipPre * AIR.windupFlipRate);
    w.addScaled(rollAxis, this.rollPre * AIR.windupFlipRate);
    this.setAngularVelocity(w, 0);

    this.mode = MODE.AIR;
    this.coyote = 0;
    this.air = {
      t: 0, popped, switchStart: this.switchRiding, startY: this.boardPos.y, maxH: 0,
      spin: 0, flip: 0, roll: 0, grabs: [0, 0, 0, 0, 0], firstGrab: 0,
      startS: this.pos.z, fromGrind: !!this.grindExit, flipAxis, travel: travel.clone(),
      edge: this.edge, wasSwitch: this.switchRiding,
    };
    this.grindExit = false;
    this.spinPre = this.flipPre = this.rollPre = 0;
    this.events.push({ type: 'takeoff', popped });
  }

  // Ballistic flight from the current state until the board meets the snow.
  // Returns { t, n } (time and the snow normal there) or null if it's far off.
  predictTouchdown() {
    const c = this.course, h = 1 / 60;
    let x = this.boardPos.x, y = this.boardPos.y, z = this.boardPos.z;
    let vx = this.vel.x, vy = this.vel.y, vz = this.vel.z;
    for (let t = h; t < 6; t += h) {
      vy -= G * h; x += vx * h; y += vy * h; z += vz * h;
      if (t > 0.05 && y <= c.heightAt(x, z)) return { t, n: c.normalAt(x, z, new V3()) };
    }
    return null;
  }

  groundAngularVelocity(dt) {
    // w from qPrev -> q
    qTmp.copy(this.qPrev).conjugate();
    qTmp2.multiplyQuats(this.q, qTmp);
    if (qTmp2.w < 0) { qTmp2.x = -qTmp2.x; qTmp2.y = -qTmp2.y; qTmp2.z = -qTmp2.z; qTmp2.w = -qTmp2.w; }
    const s = Math.sqrt(Math.max(1e-12, 1 - qTmp2.w * qTmp2.w));
    const ang = 2 * Math.acos(clamp(qTmp2.w, -1, 1));
    const w = new V3(qTmp2.x / s, qTmp2.y / s, qTmp2.z / s).scale(ang / dt);
    if (!w.isFinite() || w.len() > 20) w.set(0, 0, 0);
    return w;
  }

  // inertia diagonal in the board frame: X = pitch (end-over-end), Y = spin, Z = roll (back/front flip)
  inertia(out) {
    const a = AIR.inertiaOpen, b = AIR.inertiaTuck, t = this.tuck;
    return out.set(lerp(a.flip, b.flip, t), lerp(a.spin, b.spin, t), lerp(a.roll, b.roll, t));
  }

  // world angular velocity w -> angular momentum L = R I R^T w
  setAngularVelocity(w) {
    const I = this.inertia(tmpA);
    qTmp.copy(this.q).conjugate();
    const wl = tmpB.copy(w).applyQuat(qTmp);
    wl.x *= I.x; wl.y *= I.y; wl.z *= I.z;
    this.L.copy(wl).applyQuat(this.q);
  }

  angularVelocity(out) {
    const I = this.inertia(tmpA);
    qTmp.copy(this.q).conjugate();
    out.copy(this.L).applyQuat(qTmp);
    out.x /= I.x; out.y /= I.y; out.z /= I.z;
    return out.applyQuat(this.q);
  }

  // ------------------------------------------------------------ in the air
  stepAir(input, dt) {
    const c = this.course, rz = this.rz, a = this.air;
    a.t += dt;
    this.coyote += dt;

    // late pop: forgive a release a few frames after the lip
    if (!input.jump && this.jumpHeld && !a.popped && this.coyote < 0.11) {
      const impulse = lerp(POP.minImpulse, POP.maxImpulse, this.charge) * 0.85;
      this.vel.addScaled(this.n, impulse);
      a.popped = true;
      this.events.push({ type: 'pop', charge: this.charge, late: true });
    }
    this.jumpHeld = !!input.jump;
    this.charge = 0;

    // tuck (space) or grab
    const g = input.grab | 0;
    this.grab = g || (this.grabAmt > 0.05 ? this.lastGrab : 0);
    if (g) { this.lastGrab = g; if (!a.firstGrab) a.firstGrab = g; }
    this.grabAmt = approach(this.grabAmt, g ? 1 : 0, dt * (g ? 7 : 9));
    if (g) a.grabs[g] += dt;
    const tuckT = input.jump || g ? 1 : 0;
    // tucking changes inertia; angular momentum is conserved, so spin speeds up
    this.tuck = approach(this.tuck, tuckT, dt * 6);

    // ballistic flight + drag
    const vmag = this.vel.len();
    const cda = RIDER.cdaAir * (1 - 0.3 * this.tuck);
    this.vel.y -= G * dt;
    this.vel.addScaled(this.vel, -0.5 * RIDER.airDensity * cda * vmag * dt / this.m);
    this.pos.addScaled(this.vel, dt);

    // rotation
    const by = new V3(0, 1, 0).applyQuat(this.q);
    const toe = new V3(this.toeSign, 0, 0).applyQuat(this.q);
    const flipAxis = a.flipAxis;
    const rollAxis = tmpC.crossVectors(toe, by).normalize().clone();
    const w = this.angularVelocity(new V3());
    const I = this.inertia(new V3());
    const ac = AIR.airControl, k = rz.airControl;
    const ix = clamp(input.x || 0, -1, 1), iy = clamp(input.y || 0, -1, 1), iq = clamp(input.q || 0, -1, 1);
    // air control: applied only while that axis is below a sane rate
    const ws = w.dot(by), wf = w.dot(flipAxis), wr = w.dot(rollAxis);
    if (ix && -ix * ws < 11) this.L.addScaled(by, -ix * ac.spin * k * I.y * dt);
    if (iy && iy * wf < 7.5) this.L.addScaled(flipAxis, iy * ac.flip * k * I.x * dt);
    if (iq && iq * wr < 7.5) this.L.addScaled(rollAxis, iq * ac.roll * k * I.z * dt);
    // tiny aerodynamic damping of rotation
    this.L.scale(1 - 0.08 * dt);
    this.angularVelocity(this.omega);

    // spotting the landing: if you're nearly lined up, settle into it (assist)
    // (holding a spin still gets the board levelled; flip/roll keys switch it off)
    let assist = null;
    if (rz.autoLevel > 0 && !iy && !iq && this.vel.y < 0) assist = this.landingAssist(dt, !ix);
    this.q.integrate(this.omega, dt);
    if (assist) this.q.integrate(assist, dt);

    // accumulate rotation in the board frame for trick naming
    qTmp.copy(this.q).conjugate();
    const wl = tmpA.copy(this.omega).applyQuat(qTmp);
    a.spin += wl.y * dt; a.pitch = (a.pitch || 0) + wl.x * dt; a.rollb = (a.rollb || 0) + wl.z * dt;
    a.flip += this.omega.dot(flipAxis) * dt;
    a.roll += this.omega.dot(rollAxis) * dt;

    // legs: extend a little to reach for the landing, pull up when tucked
    this.legLen = approach(this.legLen, this.tuck > 0.4 ? LEGS.restTuck - 0.06 : LEGS.restRide + 0.04, dt * 2.5);
    by.set(0, 1, 0).applyQuat(this.q);
    this.bodyUp.copy(by);
    this.boardPos.copy(this.pos).addScaled(by, -this.legLen);
    a.maxH = Math.max(a.maxH, this.boardPos.y - c.heightAt(this.boardPos.x, this.boardPos.z));

    // pose drivers
    this.twist = lerp(this.twist, clamp(ws * 0.06, -0.5, 0.5), damp(6, dt));
    this.armsOut = lerp(this.armsOut, 0.85 - 0.6 * this.tuck, damp(6, dt));
    const gf = this.grab === 3 ? 0.7 : this.grab === 4 ? -0.7 : 0;
    this.fore = approach(this.fore, gf * this.grabAmt, dt * 5);

    if (this.tryGrind()) return;

    // touchdown? test the board's base at nose, middle and tail
    const bz = tmpB.set(0, 0, 1).applyQuat(this.q);
    let touched = false;
    for (const o of [0, 0.72, -0.72]) {
      const px = this.boardPos.x + bz.x * o, py = this.boardPos.y + bz.y * o, pz = this.boardPos.z + bz.z * o;
      if (py <= c.heightAt(px, pz) + 0.02) { touched = true; break; }
    }
    if (touched && a.t > 0.05) this.land();
  }

  // Gentle corrective rotation toward the nearest landable orientation once
  // the landing is close. Scaled by realism; never does more than ~70 degrees.
  landingAssist(dt, yawToo = true) {
    const c = this.course;
    // time to impact estimate
    const hAbove = this.boardPos.y - c.heightAt(this.boardPos.x + this.vel.x * 0.2, this.boardPos.z + this.vel.z * 0.2);
    const vy = -this.vel.y;
    const tti = hAbove / Math.max(vy, 0.5);
    if (tti > 0.55) return null;
    const n = c.normalAt(this.boardPos.x, this.boardPos.z, new V3());
    const by = new V3(0, 1, 0).applyQuat(this.q);
    const bz = new V3(0, 0, 1).applyQuat(this.q);
    const vt = new V3().copy(this.vel).projectOnPlane(n).normalize();
    const fz = bz.clone().projectOnPlane(n).normalize();
    const want = vt.dot(fz) >= 0 ? vt : vt.clone().scale(-1);
    const tilt = Math.acos(clamp(by.dot(n), -1, 1));
    const yawErr = Math.atan2(new V3().crossVectors(fz, want).dot(n), fz.dot(want));
    if (tilt > 70 * DEG) return null;
    const axTilt = new V3().crossVectors(by, n);
    const out = new V3();
    if (axTilt.lenSq() > 1e-8) out.addScaled(axTilt.normalize(), tilt * 5 * this.rz.autoLevel);
    if (yawToo && Math.abs(yawErr) < 70 * DEG) out.addScaled(n, yawErr * 4 * this.rz.autoLevel);
    return out;
  }

  // ------------------------------------------------------------ touchdown
  land() {
    const c = this.course, rz = this.rz, a = this.air;
    const n = c.normalAt(this.boardPos.x, this.boardPos.z, this.n);
    const by = new V3(0, 1, 0).applyQuat(this.q);
    const bz = new V3(0, 0, 1).applyQuat(this.q);
    const vn = this.vel.dot(n);
    const efh = vn < 0 ? (vn * vn) / (2 * G) : 0;
    const vt = new V3().copy(this.vel).projectOnPlane(n);
    const speedT = vt.len();
    const tilt = Math.acos(clamp(by.dot(n), -1, 1));
    const fz = bz.clone().projectOnPlane(n);
    let yawOff = 0;
    if (speedT > 2 && fz.lenSq() > 1e-6) {
      fz.normalize();
      const cosA = Math.abs(fz.dot(vt) / speedT);
      yawOff = Math.acos(clamp(cosA, 0, 1));
    }
    const fg = rz.landingForgive;
    const grabbing = this.grabAmt > 0.5;
    let quality;
    if (tilt > LANDING.sketchyTilt * fg || (yawOff > LANDING.sketchyYaw * fg && speedT > 4) || efh > LANDING.crashEFH * fg) quality = 'crash';
    else if (tilt > LANDING.cleanTilt * fg || yawOff > LANDING.cleanYaw * fg || efh > LANDING.hardEFH * fg || grabbing) quality = 'sketchy';
    else quality = tilt < LANDING.cleanTilt * 0.5 && yawOff < LANDING.cleanYaw * 0.5 && efh < LANDING.cleanEFH ? 'stomped' : 'clean';

    const landedSwitch = fz.dot(vt) < 0;
    const result = {
      type: 'land', quality, efh, tilt, yawOff, airtime: a.t, height: a.maxH, popped: a.popped,
      spin: a.spin, flip: a.flip, roll: a.roll, grabs: a.grabs.slice(), switchStart: a.switchStart,
      landedSwitch, speed: speedT, fromGrind: a.fromGrind,
    };
    if (quality === 'crash') {
      this.events.push(result);
      this.crash(tilt > LANDING.sketchyTilt * fg ? 'over-rotated' : yawOff > LANDING.sketchyYaw * fg ? 'landed sideways' : 'flat landing');
      return;
    }
    // onto the snow: heading from the board, legs take the normal impact
    this.mode = MODE.RIDE;
    this.heading.copy(bz).projectOnPlane(n).normalize();
    this.switchRiding = landedSwitch;
    // a tiny hop over a bump shouldn't interrupt the carve you were in
    this.edge = a.t < 0.25 && landedSwitch === a.wasSwitch ? a.edge : 0;
    this.L.set(0, 0, 0); this.omega.set(0, 0, 0);
    const L = (this.pos.y - c.heightAt(this.pos.x, this.pos.z)) * n.y;
    if (L > LEGS.max - 0.02) this.pos.addScaled(n, (LEGS.max - 0.03) - L);
    this.legLen = Math.min(L, LEGS.max - 0.03);
    if (quality === 'sketchy') { this.wobble = 1; this.vel.scale(0.88); }
    this.grab = 0; this.tuck = Math.min(this.tuck, 0.3);
    this.air = null;
    this.events.push(result);
  }

  // ------------------------------------------------------------ rails & boxes
  // Jibs are polylines (kinked rails have 2-3 straight pieces). You lock on
  // when the board meets a piece moving along it, close enough sideways and
  // not still rising past it.
  tryGrind() {
    const c = this.course;
    if (!c.grindables.length) return false;
    const B = this.boardPos;
    for (const g of c.grindables) {
      if (B.z < g.a.z - 2 || B.z > g.b.z + 2) continue;
      if (this.grindCool && this.grindCool.id === g.id) continue;   // just came off this one
      const snap = g.kind === 'rail' ? GRIND.snapRail + Math.max(0, g.width / 2 - 0.035) : GRIND.snapBox + Math.max(0, (g.width - 0.5) / 2);
      for (let si = 0; si < g.pts.length - 1; si++) {
        const p0 = g.pts[si], p1 = g.pts[si + 1], len = g.segLen[si];
        const dir = tmpA.set(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z).scale(1 / len);
        const t = ((B.x - p0.x) * dir.x + (B.y - p0.y) * dir.y + (B.z - p0.z) * dir.z) / len;
        if (t < 0 || t > (si === g.pts.length - 2 ? 0.96 : 1)) continue;
        const px = p0.x + dir.x * t * len, py = p0.y + dir.y * t * len, pz = p0.z + dir.z * t * len;
        const lat = Math.hypot(B.x - px, B.z - pz);
        const dy = B.y - py;
        if (lat > snap || dy < -0.22 || dy > GRIND.heightTol) continue;
        const along = this.vel.dot(dir);
        if (along < 1.2) continue;
        if (this.vel.y - dir.y * along > 1.5) continue;  // still rising past it
        // board orientation relative to the bar decides the trick
        const bz = tmpB.set(0, 0, 1).applyQuat(this.q);
        const hz = Math.hypot(bz.x, bz.z) || 1;
        const dot = (bz.x * dir.x + bz.z * dir.z) / (hz * Math.hypot(dir.x, dir.z));
        const ang = Math.acos(clamp(Math.abs(dot), 0, 1));
        let kind;
        if (ang < 34 * DEG) kind = '50-50';
        else if (ang > 52 * DEG) kind = 'boardslide';
        else continue;
        // if you arrive rotating hard or upside down, you don't stick it
        const up = new V3(0, 1, 0).applyQuat(this.q);
        if (up.y < 0.55) continue;
        this.enterGrind(g, si, t, kind, dir.clone(), dot >= 0, along);
        return true;
      }
    }
    return false;
  }

  // board basis on a bar piece: base square to the bar, nose along it (50-50)
  // or across it (boardslide), always the way it was already pointing
  grindQuat(gr, out) {
    const d = gr.dir;
    const by = new V3(0, 1, 0).addScaled(d, -d.y).normalize();
    const side = new V3().crossVectors(UP, d).normalize();
    let bz;
    if (gr.kind === '50-50') bz = gr.noseFirst ? d.clone() : d.clone().scale(-1);
    else {
      bz = side;
      const cur = new V3(0, 0, 1).applyQuat(this.q);
      if (cur.dot(bz) < 0) bz.scale(-1);
    }
    const bx = new V3().crossVectors(by, bz);
    return out.setFromBasis(bx, by, bz);
  }

  enterGrind(g, seg, t, kind, dir, noseFirst, along) {
    const wasAir = this.mode === MODE.AIR;
    this.mode = MODE.GRIND;
    this.grind = { g, seg, t, kind, dir, noseFirst, speed: along, time: 0, balance: (this.rng() - 0.5) * 0.3, dist: 0, len: g.segLen[seg], kinks: 0 };
    this.grindQuat(this.grind, this.q);
    this.L.set(0, 0, 0); this.omega.set(0, 0, 0);
    this.edge = 0;
    this.heading.set(0, 0, 1).applyQuat(this.q);
    this.switchRiding = kind === '50-50' ? !noseFirst : this.switchRiding;
    this.events.push({ type: 'grindStart', kind, rail: g.kind, look: g.look, fromAir: wasAir, air: wasAir ? this.air : null });
    this.air = null;
  }

  stepGrind(input, dt) {
    const gr = this.grind, g = gr.g, rz = this.rz;
    gr.time += dt;
    // gravity along the bar, friction, drag
    const gAlong = -G * gr.dir.y;
    const gNorm = G * Math.sqrt(Math.max(0, 1 - gr.dir.y * gr.dir.y));
    gr.speed += (gAlong - GRIND.friction * gNorm - 0.5 * RIDER.airDensity * RIDER.cdaUpright * gr.speed * gr.speed / this.m) * dt;
    gr.t += gr.speed * dt / gr.len;
    gr.dist += gr.speed * dt;
    // over a kink onto the next piece: keep the speed that points along it
    while (gr.t >= 1 && gr.seg < g.pts.length - 2) {
      const over = (gr.t - 1) * gr.len;
      gr.seg++;
      const p0 = g.pts[gr.seg], p1 = g.pts[gr.seg + 1];
      const nd = new V3(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z).normalize();
      gr.speed *= Math.max(0.6, nd.dot(gr.dir));
      gr.dir.copy(nd); gr.len = g.segLen[gr.seg]; gr.t = over / gr.len;
      gr.kinks++;
      this.events.push({ type: 'grindKink' });
    }
    // balance: an unstable lean you correct with A/D (realism sets how twitchy)
    const twitch = [1.6, 0.7, 0][this.realismIndex];
    gr.balance += (gr.balance * twitch + (this.rng() - 0.5) * 1.4 * twitch) * dt - clamp(input.x || 0, -1, 1) * 2.4 * dt;
    if (twitch === 0) gr.balance *= 1 - 3 * dt;
    gr.balance = clamp(gr.balance, -1.2, 1.2);
    this.fore = approach(this.fore, clamp(input.y || 0, -1, 1) * 0.8, dt * 5);
    this.armsOut = lerp(this.armsOut, 0.75, damp(6, dt));
    this.twist = lerp(this.twist, gr.balance * 0.4, damp(8, dt));
    this.tuck = approach(this.tuck, 0, dt * 4);

    const p0 = g.pts[gr.seg], p1 = g.pts[gr.seg + 1];
    const px = p0.x + (p1.x - p0.x) * gr.t, py = p0.y + (p1.y - p0.y) * gr.t, pz = p0.z + (p1.z - p0.z) * gr.t;
    this.boardPos.set(px, py + (g.kind === 'box' ? 0.0 : 0.02) + (g.look === 'tube' ? g.width / 2 - 0.035 : 0), pz);
    // the board follows the bar's pitch (smoothly over kinks)
    this.q.slerp(this.grindQuat(gr, tmpQ), damp(18, dt));
    const side = tmpA.crossVectors(UP, gr.dir).normalize();
    this.bodyUp.set(0, 1, 0).addScaled(side, gr.balance * 0.35).normalize();
    this.legLen = approach(this.legLen, LEGS.restRide - 0.04, dt * 3);
    this.pos.copy(this.boardPos).addScaled(this.bodyUp, this.legLen);
    this.vel.copy(gr.dir).scale(gr.speed);

    const off = Math.abs(gr.balance) >= 1.2;
    const end = (gr.t >= 1 && gr.seg >= g.pts.length - 2) || gr.speed < 0.4;
    const popOff = this.jumpHeld && !input.jump;
    this.jumpHeld = !!input.jump;
    if (off || end || popOff) {
      this.events.push({ type: 'grindEnd', kind: gr.kind, time: gr.time, dist: gr.dist, fell: off, popped: popOff, press: this.fore, kinks: gr.kinks, look: g.look });
      this.grind = null;
      this.grindCool = { id: g.id, t: 0.45 };
      this.mode = MODE.AIR;
      if (popOff) this.vel.y += POP.minImpulse + 0.6;
      else this.vel.y += 0.4;
      if (off) this.vel.addScaled(side, sign(gr.balance) * 1.6);
      this.grindExit = true;
      this.n.set(0, 1, 0);
      this.takeoff({}, popOff);
      if (off) this.air.fell = true;
    }
  }

  // ------------------------------------------------------------ wipeouts
  crash(reason) {
    if (this.mode === MODE.CRASH) return;
    this.solvePose(0);
    const spin = this.mode === MODE.AIR ? this.omega : new V3(0, 0, 0);
    this.ragdoll.start(this.joints, this.vel, spin, this.rng);
    this.mode = MODE.CRASH;
    this.crashTime = 0;
    this.air = null; this.grind = null;
    this.events.push({ type: 'crash', reason, speed: this.vel.len() });
  }

  stepCrash(input, dt) {
    this.crashTime += dt;
    this.ragdoll.step(dt, this.course);
    const rp = this.ragdoll.p;
    for (let i = 0; i < rp.length; i++) this.joints[i].copy(rp[i]);
    this.pos.copy(rp[0]);
    this.ragdoll.velocity(this.vel, dt);
    this.boardPos.copy(rp[13]).add(rp[14]).scale(0.5);
    this.speed = this.vel.len();
    const ready = (this.ragdoll.settled > 0.6 && this.crashTime > 1.2) || this.crashTime > 4.5;
    if (ready && (input.jump || this.crashTime > 2.4 || input.respawn)) {
      const rc = this.course.runCoords(this.pos.x, this.pos.z);
      this.respawn(Math.abs(rc.u) < 1.6 ? rc.s - 4 : this.lastSafeS);
    }
  }

  // ------------------------------------------------------------ trees & rocks
  collideObstacles() {
    const p = this.pos;
    this.nearby.length = 0;
    this.course.treesInRect(p.x - 4, p.z - 4, p.x + 4, p.z + 4, this.nearby);
    for (const o of this.nearby) {
      if (o.type === 'tree') {
        const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz);
        const r = o.trunk + 0.28;
        if (d < r && p.y < o.y + o.h * 0.85 && p.y > o.y - 1) {
          const sp = this.vel.len();
          if (sp > 5) { this.vel.scale(-0.25); this.crash('tree'); return; }
          const k = (r - d) / (d || 1);
          p.x += dx * k; p.z += dz * k;
          this.vel.scale(0.5);
        }
      } else {
        const cy = o.y + o.r * 0.25;
        const dx = p.x - o.x, dy = p.y - cy, dz = p.z - o.z, d = Math.hypot(dx, dy, dz);
        const r = o.r * 0.85 + 0.35;
        if (d < r) {
          if (this.vel.len() > 6) { this.vel.scale(-0.3); this.crash('rock'); return; }
          const k = (r - d) / (d || 1);
          p.x += dx * k; p.y += dy * k; p.z += dz * k;
          this.vel.scale(0.6);
        }
      }
    }
  }

  // ------------------------------------------------------------ pose
  poseParams(dt) {
    return {
      boardPos: this.boardPos, boardQuat: this.q, legLen: this.legLen, bodyUp: this.bodyUp,
      fore: this.fore, twist: this.twist, grab: this.grab, grabAmt: this.grabAmt, armsOut: this.armsOut,
      tuck: this.tuck, toeSign: this.toeSign, vel: this.vel, dt,
      n: this.n, carve: this.mode === MODE.RIDE ? this.carveAmt : 0,
    };
  }
  solvePose(dt) { this.poseSolver.solve(this.poseParams(dt)); }

  drainEvents() { const e = this.events; this.events = []; return e; }
}
