// The Sidecut riding engine: one rider on one board, one simulation.
//
// Rider and board are a single rigid body: a mass, a posture-dependent inertia
// tensor and an angular momentum, carried on a leg suspension, touching the
// world only through contact points along the board's two edges. The same
// integrator runs on the snow, in the air and on rails. Nothing switches
// modes; `mode` is only a label for the HUD, sounds and trick names.
//
//   - Snow: each edge point that dips into the snow is pushed back out by a
//     compliant contact (firm on groomers; soft in powder, where a faster
//     board planes higher). The push reaches the body through the legs, a
//     ~2 Hz spring-damper, so knees soak up landings and bumps. The board
//     leaves the snow only when the snow stops pushing.
//   - Grip: every point resists sliding across its own edge tangent, up to
//     mu(edge) * load. The tangents follow the arc the sidecut bends into,
//     R = Rsc cos(edge) (Howe), never tighter than balance allows,
//     R >= v^2 / (g tan(edge)). A gripping edge therefore carves on its own;
//     ask more of it and the nose or the tail lets go and skids.
//   - Glide: base friction along the tangents, and air drag 1/2 rho CdA v^2.
//   - Rails and boxes: the base rests on the bar's top line. Friction is low
//     in every direction, so arriving crooked or leaning slides you off.
//   - The rider is muscles that need something to push against: ankles and
//     knees hold an edge angle and a pitch, hips pivot the board, legs crouch
//     and pop. In the air nothing pushes back, so angular momentum is fixed:
//     tucking spins you faster, and only a small shape-change steer is left.
//   - Balance: the body leans along the force the snow pushes back with. When
//     that force swings faster than a body can follow (a caught edge, a
//     crooked landing), the lean lags, the push acts off the centre of mass,
//     and you go down.
//   - Spins and flips are wound up against the snow before takeoff (most
//     rotation is made on the lip): the upper body stores it while the edge
//     holds the board, and hands it to the board as the board leaves.

import { V3, Quat, clamp, lerp, smoothstep, approach, damp, sign, wrapAngle, DEG } from './math.js';
import { G, RIDER, SNOW, BOARD, LEGS, POP, AIR, LANDING, GRIND, REALISM, FEEL, CONTACT, CONTROL } from './config.js';
import { PoseSolver } from './pose.js';
import { Ragdoll } from './ragdoll.js';

const UP = new V3(0, 1, 0);
export const MODE = { RIDE: 'ride', AIR: 'air', GRIND: 'grind', CRASH: 'crash' };

// Contact points in board coordinates: x across, y up from the base, z along
// the board (nose +). Five stations along each edge, and the upturned tips.
const halfWidth = (z) => CONTACT.halfWaist + (z * z) / (2 * BOARD.sidecutRadius);
const PTS = [];
for (const z of CONTACT.stations) { const w = halfWidth(z); PTS.push([w, 0, z], [-w, 0, z]); }
for (const z of [CONTACT.tipZ, -CONTACT.tipZ]) { const w = halfWidth(z) * 0.85; PTS.push([w, CONTACT.tipLift, z], [-w, CONTACT.tipLift, z]); }
const NP = PTS.length;
const MAX_CONTACTS = NP + 24;
const AIR_AFTER = 0.06;           // seconds without contact before it counts as air

const tA = new V3(), tB = new V3(), tC = new V3(), tD = new V3(), tE = new V3();
const tP = new V3(), tR = new V3(), tV = new V3(), tT = new V3(), tL = new V3();
const qTmp = new Quat();

export class Rider {
  constructor(course, { stance = 'regular', realism = 1, rng = Math.random } = {}) {
    this.course = course;
    this.rng = rng;
    this.setStance(stance);
    this.setRealism(realism);
    this.m = RIDER.mass;

    // rigid body
    this.pos = new V3();          // centre of mass
    this.vel = new V3();
    this.q = new Quat();          // board (and body) orientation
    this.qPrev = new Quat();
    this.L = new V3();            // angular momentum (world)
    this.omega = new V3();        // angular velocity (world)
    this.Iloc = new V3(AIR.inertiaOpen.flip, AIR.inertiaOpen.spin, AIR.inertiaOpen.roll);
    // legs: the board rides legLen below the centre of mass, along bodyUp
    this.legLen = LEGS.restRide; this.legVel = 0; this.legRest = LEGS.restRide;
    this.bodyUp = new V3(0, 1, 0);
    this.latX = 0; this.foreZ = 0;   // where over the board the mass sits (board coords)
    this.boardPos = new V3();        // centre of the board's base

    // the snow frame under the board
    this.n = new V3(0, 1, 0);
    this.heading = new V3(0, 0, 1);  // board nose, flattened onto the snow
    this.side = new V3(1, 0, 0);
    this.bx = new V3(1, 0, 0); this.by = new V3(0, 1, 0); this.bz = new V3(0, 0, 1);

    // rider intent
    this.lean = 0; this.leanVel = 0;
    this.charge = 0; this.jumpHeld = false; this.spinPre = 0; this.flipPre = 0; this.rollPre = 0;
    this.popT = 0; this.popF = 0; this.popAge = 9;
    this.Lstore = new V3();          // rotation wound up against the snow, not yet in the board
    this.storeAge = 0;
    this.edgeTarget = 0; this.pitchTarget = 0; this.yawTarget = 0; this.yawBoost = 1; this.press = 0; this.brake = 0;
    this.railLean = 0; this.railPress = 0;
    this.ax = 0; this.ay = 0; this.aq = 0;  // air steering inputs
    this.tuck = 0; this.fore = 0; this.twist = 0; this.armsOut = 0.3; this.carveAmt = 0;
    this.grab = 0; this.grabAmt = 0; this.lastGrab = 0;
    this.wobble = 0;

    // what the snow is doing
    this.edge = 0; this.engage = 0; this.kappa = 0;
    this.skid = 0; this.carving = 0; this.load = 1; this.support = 1;
    this.wTravel = 0; this.prevTravel = null;
    this.speed = 0; this.groomed = true; this.switchRiding = false;
    this.lift = 0;                   // seconds since anything touched the board
    this.snowLoad = 0; this.railLoad = 0;
    this.balErr = 0; this.balTime = 0;
    this.slide = new Uint8Array(NP);
    this.cp = Array.from({ length: MAX_CONTACTS }, () => ({ r: new V3(), l: new V3(), dir: new V3(), N: 0, cap: 0, acc: 0, idx: -1, rail: false }));
    this.nC = 0;
    this.Fc = new V3();              // total contact force this substep
    this.rail = null;                // the bar under the board this step, if any

    this.mode = MODE.RIDE;
    this.air = null;
    this.grind = null;
    this.crashTime = 0;
    this.lastSafeS = 0;
    this.time = 0;
    this.events = [];
    this.poseSolver = new PoseSolver();
    this.ragdoll = new Ragdoll();
    this.joints = this.poseSolver.joints;
    this.nearby = [];
    this.F = new V3(); this.tau = new V3();
  }

  setStance(stance) { this.stance = stance; this.toeSign = stance === 'goofy' ? 1 : -1; }
  setRealism(i) { this.realismIndex = clamp(i | 0, 0, REALISM.length - 1); this.rz = REALISM[this.realismIndex]; }

  // Put the rider on the run at distance s, standing, pointed down the fall line.
  spawn(s, d = 0, speed = 0) {
    const c = this.course;
    const p = c.runPoint(s, d);
    c.normalAt(p.x, p.z, this.n);
    const f = this.heading.set(Math.sin(p.heading), 0, Math.cos(p.heading)).projectOnPlane(this.n).normalize();
    const sd = this.side.crossVectors(this.n, f);
    this.q.setFromBasis(sd, this.n, f);
    this.qPrev.copy(this.q);
    this.legLen = LEGS.restRide - 0.04; this.legVel = 0; this.legRest = LEGS.restRide;
    this.bodyUp.copy(this.n); this.latX = 0; this.foreZ = 0;
    this.boardPos.set(p.x, p.y + 0.008, p.z);
    this.pos.copy(this.boardPos).addScaled(this.n, this.legLen);
    this.vel.copy(f).scale(speed);
    this.L.set(0, 0, 0); this.omega.set(0, 0, 0); this.Lstore.set(0, 0, 0);
    this.lean = 0; this.leanVel = 0; this.edge = 0; this.charge = 0; this.jumpHeld = false;
    this.spinPre = this.flipPre = this.rollPre = 0; this.popT = 0; this.popAge = 9;
    this.mode = MODE.RIDE; this.air = null; this.grind = null; this.grab = 0; this.grabAmt = 0;
    this.tuck = 0; this.fore = 0; this.twist = 0; this.wobble = 0; this.switchRiding = false;
    this.lift = 0; this.support = 1; this.balErr = 0; this.balTime = 0; this.slide.fill(0);
    this.speed = speed;
    this.lastSafeS = s;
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

  // ------------------------------------------------------------- inertia
  // diagonal in the board frame: x = end over end, y = spin, z = roll
  inertia(out) {
    const a = AIR.inertiaOpen, b = AIR.inertiaTuck, t = this.tuck;
    return out.set(lerp(a.flip, b.flip, t), lerp(a.spin, b.spin, t), lerp(a.roll, b.roll, t));
  }
  // out = I^-1 v (world)
  invI(v, out) {
    const I = this.Iloc;
    qTmp.copy(this.q).conjugate();
    out.copy(v).applyQuat(qTmp);
    out.x /= I.x; out.y /= I.y; out.z /= I.z;
    return out.applyQuat(this.q);
  }
  // out = I v (world)
  mulI(v, out) {
    const I = this.Iloc;
    qTmp.copy(this.q).conjugate();
    out.copy(v).applyQuat(qTmp);
    out.x *= I.x; out.y *= I.y; out.z *= I.z;
    return out.applyQuat(this.q);
  }
  setAngularVelocity(w) { this.mulI(w, this.L); this.omega.copy(w); }
  angularVelocity(out) { return this.invI(this.L, out); }

  // ------------------------------------------------------------------ step
  // input: { x: -1..1 (A/D), y: -1..1 (W/S), q: -1..1 (Q/E), jump, tuck, grab: 0-4 }
  step(input, dt) {
    this.time += dt;
    if (input.respawn && this.mode !== MODE.CRASH) { this.respawn(this.lastSafeS); this.events.push({ type: 'reset' }); }
    this.qPrev.copy(this.q);
    if (this.mode === MODE.CRASH) { this.stepCrash(input, dt); this.boundsCheck(); return; }

    this.groomed = this.course.isGroomed(this.boardPos.x, this.boardPos.z);
    this.control(input, dt);
    const sub = CONTACT.substeps, h = dt / sub;
    this.stepSnow = 0; this.stepRail = 0; this.stepBottom = 0; this.stepSlide = 0; this.stepLoadW = 0;
    this.stepBal = 0; this.firstTouch = null; this.rail = null;
    for (let k = 0; k < sub && this.mode !== MODE.CRASH; k++) this.substep(h);
    if (this.mode !== MODE.CRASH) this.afterStep(input, dt);
    if (this.mode !== MODE.CRASH) {
      this.collideObstacles();
      if (!this.pos.isFinite() || !this.vel.isFinite() || !this.q.isFinite() || !this.L.isFinite()) this.respawn(this.lastSafeS);
      this.solvePose(dt);
    }
    this.boundsCheck();
  }

  boundsCheck() {
    const rc = this.course.runCoords(this.pos.x, this.pos.z);
    if (Math.abs(rc.d) > 190 || this.pos.z < this.course.startS - 60 || this.pos.z > this.course.sMax - 40) this.respawn(this.lastSafeS);
  }

  // ------------------------------------------------------------ the rider's intent
  control(input, dt) {
    const rz = this.rz;
    const grounded = this.lift < AIR_AFTER;
    const n = this.n, f = this.heading, sd = this.side;
    const vn = this.vel.dot(n);
    const vt = tA.copy(this.vel).addScaled(n, -vn);
    const speed = vt.len();
    const vLong = vt.dot(f), vLat = vt.dot(sd);
    if (grounded && speed > 1.2) this.switchRiding = vLong < 0;
    // how fast the direction of travel is turning (what a washed-out carve follows)
    const travelAng = Math.atan2(vt.x, vt.z);
    const wT = speed > 1.5 && this.prevTravel != null ? wrapAngle(travelAng - this.prevTravel) / dt : 0;
    this.wTravel += (clamp(wT, -6, 6) - this.wTravel) * Math.min(1, dt / 0.05);
    this.prevTravel = speed > 1.5 ? travelAng : null;
    const sigma = this.switchRiding ? -1 : 1;

    const jump = !!input.jump;
    const steerKey = clamp(input.x || 0, -1, 1);
    // weight shift: a body, not a switch. Slower, smoother at speed.
    const wL = lerp(FEEL.leanOmegaSlow, FEEL.leanOmegaFast, smoothstep(2, 14, speed));
    const leanT = grounded ? (jump ? steerKey * 0.2 : steerKey) : 0;
    this.leanVel += (wL * wL * (leanT - this.lean) - 2 * wL * this.leanVel) * dt;
    this.lean = clamp(this.lean + this.leanVel * dt, -1.05, 1.05);
    const steer = clamp(this.lean, -1, 1);
    const onRail = this.railLoad > this.snowLoad && this.railLoad > 0.15;
    this.brake = grounded && !onRail && !jump && (input.y || 0) < -0.3 ? -(input.y) : 0;
    this.press = grounded && !jump && (input.y || 0) > 0.3 ? input.y : 0;
    const tuckIn = !!input.tuck && !jump && !this.brake && grounded;

    // ---- crouch, wind up, pop
    if (jump) {
      this.charge = Math.min(1, this.charge + dt / POP.chargeTime);
      if (grounded) {
        this.spinPre = approach(this.spinPre, steerKey, dt / AIR.windupTime);
        this.flipPre = approach(this.flipPre, clamp(input.y || 0, -1, 1), dt / AIR.windupTime);
        this.rollPre = approach(this.rollPre, clamp(input.q || 0, -1, 1), dt / AIR.windupTime);
      }
    } else if (grounded) {
      this.spinPre = approach(this.spinPre, 0, dt * 3);
      this.flipPre = approach(this.flipPre, 0, dt * 3);
      this.rollPre = approach(this.rollPre, 0, dt * 3);
    }
    const released = this.jumpHeld && !jump;
    this.jumpHeld = jump;
    this.popAge += dt;
    if (released && this.charge > 0) {
      const dv = lerp(POP.minImpulse, POP.maxImpulse, this.charge);
      if (this.lift < 0.012) {
        // legs drive the board into the snow; the snow throws you up
        this.popT = POP.pushTime; this.popF = this.m * dv / POP.pushTime; this.popLate = false;
        this.windUp(1);
        this.popAge = 0;
        this.events.push({ type: 'pop', charge: this.charge });
      } else if (this.lift < rz.latePop && !(this.air && this.air.popped)) {
        // forgiveness: let go a few frames after the lip and it still counts
        // (given over the same push time as a real pop, not as a jolt)
        this.popT = POP.pushTime; this.popF = this.m * dv * 0.85 / POP.pushTime; this.popLate = true;
        this.windUp(0.9);
        this.popAge = 0;
        if (this.air) this.air.popped = true;
        this.events.push({ type: 'pop', charge: this.charge, late: true });
      }
      this.charge = 0;
    }
    if (!jump) this.charge = 0;

    // ---- legs: crouching and standing are controlled moves, not a free fall
    let legT;
    // an ollie: once the push is done, pull the knees up and bring the board with you
    const kneesUp = this.popAge < 0.3 && this.popT <= 0;
    this.kneesUp = kneesUp;
    if (kneesUp) legT = LEGS.restTuck - 0.06;
    else if (this.grind && this.grind.float > 0) legT = LEGS.max - 0.03;   // feet reach for the bar
    else if (grounded) legT = jump ? LEGS.restCrouch : this.tuck > 0.5 ? LEGS.restTuck : LEGS.restRide;
    else legT = this.tuck > 0.4 || this.lift < 0.3 ? LEGS.restTuck - 0.06 : LEGS.restRide + 0.04;   // knees up after the pop, reach for the landing
    // Standing up and crouching like a person: quick to start, easing in at the
    // end, so the body doesn't carry on past the legs and float off the board.
    const rateMax = kneesUp || (this.grind && this.grind.float > 0) ? LEGS.bendRate * 3 : grounded ? LEGS.bendRate : LEGS.bendRate * 2;
    this.legRest = approach(this.legRest, legT, dt * Math.min(rateMax, Math.abs(legT - this.legRest) * LEGS.ease + 0.03));
    // Absorbing a hit: the knees give under the load (muscles working
    // eccentrically) and the squash isn't thrown back up as a rebound.
    if (grounded && this.legVel < -0.5 && this.legLen < this.legRest - LEGS.yieldGap) {
      this.legRest = Math.max(this.legLen + LEGS.yieldGap, this.legRest - dt * LEGS.yieldRate);
    }
    if (this.popT > 0) this.legRest = Math.min(this.legRest, LEGS.restRide);

    // ---- tuck and grabs
    const g = grounded ? 0 : input.grab | 0;
    this.grab = g || (this.grabAmt > 0.05 ? this.lastGrab : 0);
    if (g) { this.lastGrab = g; if (this.air) { if (!this.air.firstGrab) this.air.firstGrab = g; this.air.grabs[g] += dt; } }
    this.grabAmt = approach(this.grabAmt, g ? 1 : 0, dt * (g ? 7 : 9));
    if (grounded) this.tuck = approach(this.tuck, tuckIn ? 1 : 0, dt * 4);
    else this.tuck = approach(this.tuck, input.jump || g ? 1 : 0, dt * 6);

    // ---- what the ankles and hips aim for on the snow
    const maxEdge = BOARD.maxEdge * clamp(0.42 + speed / 15, 0.42, 1) * (1 - 0.35 * this.tuck);
    let edgeT = -sigma * steer * maxEdge;
    let slashYaw = 0;
    if (this.brake > 0 && speed > 1.5) {
      // speed check: swing the board across the line of travel, as far as the
      // key is held (a light brake is a shallow drift, full brake is a 90 degree
      // slash), then skid on the uphill edge
      const vdir = tB.copy(vt).normalize();
      const fw = tC.copy(f).scale(sigma);
      const cur = Math.atan2(tD.crossVectors(vdir, fw).dot(n), fw.dot(vdir));
      if (!this.slashSide) {
        // the way the board is already turned, else onto the heel edge (toes downhill)
        const toe = tD.copy(this.bx).scale(this.toeSign).projectOnPlane(n);
        this.slashSide = Math.abs(cur) > 0.12 ? sign(cur) : sign(tE.crossVectors(n, toe).dot(fw)) || 1;
      }
      const want = this.slashSide * this.brake * 84 * DEG;
      const err = want - cur;
      slashYaw = clamp(err * 7, -FEEL.slashRate, FEEL.slashRate);
      edgeT = Math.abs(err) > 0.3 || Math.abs(vLat) < 0.6 ? 0 : -sign(vLat) * (8 + 14 * this.brake) * DEG;
    } else this.slashSide = 0;
    // Sliding sideways? Keep the downhill (leading) edge up. Only 'real' lets
    // a careless input roll you onto it.
    if (this.realismIndex > 0 && Math.abs(vLat) > 2.5 && edgeT * vLat > 0) edgeT = 0;
    this.edgeTarget = edgeT;
    this.pitchTarget = -0.12 * this.press * sigma;

    // hips: pivot the board (skidded turns at low speed, slashes, straightening a slide)
    const engage = this.engage;
    const slow = 1 - smoothstep(2, 7, speed);
    const pivotFactor = (0.32 + 0.9 * slow) * (1 - 0.75 * engage * (1 - slow)) + 0.6 * this.press * slow;
    let alignYaw = 0;
    if (!this.brake && speed > 1.5 && Math.abs(vLat) > 0.4) {
      const slip = Math.atan2(vLat, Math.abs(vLong));
      // a clean carve needs no help; a washed-out one gets straightened up
      const k = 3.2 * lerp((1 - 0.8 * engage) * (1 - 0.6 * Math.min(1, Math.abs(steer))), 1, this.skid);
      alignYaw = slip * k * (vLong >= 0 ? 1 : -1);
    }
    this.yawTarget = -steer * BOARD.pivotRate * pivotFactor + slashYaw + alignYaw;
    // slow, a rider can twist a board against its edge; at speed only a slash can
    this.yawBoost = 1 + 3 * slow + 3 * this.brake;

    // ---- on a bar: A/D tilts the board across it, W/S presses
    this.railLean = -sigma * steerKey;
    this.railPress = clamp(input.y || 0, -1, 1);

    // ---- in the air: rotate (spin, flip, roll)
    const floating = this.grind && this.grind.float > 0;
    this.ax = grounded || floating ? 0 : clamp(input.x || 0, -1, 1);
    this.ay = grounded || floating ? 0 : clamp(input.y || 0, -1, 1);
    this.aq = grounded || floating ? 0 : clamp(input.q || 0, -1, 1);
    this.speed = speed;
  }

  // Rotation wound up while crouched goes into the upper body against the
  // edge's grip, and reaches the board as it leaves the snow.
  windUp(k) {
    const by = this.by, I = AIR.inertiaOpen;
    const travel = tA.set(this.vel.x, 0, this.vel.z);
    if (travel.lenSq() < 1e-4) travel.set(this.bz.x, 0, this.bz.z);
    travel.normalize();
    const flipAxis = tB.crossVectors(UP, travel).normalize();
    const toe = tC.copy(this.bx).scale(this.toeSign);
    const rollAxis = tD.crossVectors(toe, by).normalize();
    // a wind-up is a deliberate twist of the shoulders: a quick tap to line up
    // a jump doesn't count, holding the key does
    const wound = (p) => sign(p) * Math.max(0, (Math.abs(p) - 0.25) / 0.75);
    this.Lstore.addScaled(by, -wound(this.spinPre) * AIR.windupSpinRate * I.spin * k);
    this.Lstore.addScaled(flipAxis, wound(this.flipPre) * AIR.windupFlipRate * I.flip * k);
    this.Lstore.addScaled(rollAxis, wound(this.rollPre) * AIR.windupFlipRate * I.roll * k);
    this.storeAge = 0;
    this.spinPre = this.flipPre = this.rollPre = 0;
  }

  // ------------------------------------------------------------ one substep
  substep(h) {
    const c = this.course, M = this.m, mb = CONTACT.boardMass, rz = this.rz;
    const X = this.pos, V = this.vel, u = this.bodyUp;
    const bx = this.bx.set(1, 0, 0).applyQuat(this.q);
    const by = this.by.set(0, 1, 0).applyQuat(this.q);
    const bz = this.bz.set(0, 0, 1).applyQuat(this.q);
    this.inertia(this.Iloc);
    this.invI(this.L, this.omega);
    const w = this.omega;

    // the board hangs legLen below the mass, shifted to where the mass sits over it
    const B = this.boardPos.copy(X).addScaled(u, -this.legLen).addScaled(bx, -this.latX).addScaled(bz, -this.foreZ);

    // snow frame under the board
    const n = c.normalAt(B.x, B.z, this.n);
    const f = this.heading.copy(bz).projectOnPlane(n);
    if (f.lenSq() < 1e-4) f.copy(V).projectOnPlane(n);
    if (f.lenSq() < 1e-6) f.set(0, 0, 1).projectOnPlane(n);
    f.normalize();
    const sd = this.side.crossVectors(n, f);
    const vn = V.dot(n);
    const vt2 = Math.max(0, V.lenSq() - vn * vn);
    const vLong = V.dot(f);

    // edge angle and the arc the sidecut bends into
    const e = Math.atan2(by.dot(sd), by.dot(n));
    this.edge = e;
    const absE = Math.abs(e);
    const engage = smoothstep(BOARD.engageEdge, BOARD.fullEngageEdge, absE) * (absE < 80 * DEG ? 1 : 0);
    this.engage = engage;
    let kappa = 0;
    if (engage > 0) {
      // the lean that balances the turn is set against gravity's push into the
      // slope (not the instant load, which would let a light moment straighten
      // the arc, lighten the board further, and so on)
      const gN = G * Math.max(n.y, 0.5);
      const rGeo = BOARD.sidecutRadius * Math.cos(absE);
      const rBal = vt2 / (gN * Math.tan(absE));
      kappa = sign(e) * engage / Math.max(rGeo, rBal);
    }
    this.kappa = kappa;

    const F = this.F.set(0, -M * G, 0);
    const tau = this.tau.set(0, 0, 0);
    this.Fc.set(0, 0, 0);
    let nC = 0, Nu = 0, Nsnow = 0, Nrail = 0, copX = 0, copZ = 0;
    this.Cu = 0;   // contact damping felt by the board along the legs (integrated implicitly)
    const groomed = this.groomed;
    const kS = groomed ? CONTACT.kGroomed : CONTACT.kPowder * (1 + vt2 / (CONTACT.powderPlaneV * CONTACT.powderPlaneV));
    const cS = groomed ? CONTACT.cGroomed : CONTACT.cPowder;
    const muG = groomed ? SNOW.muGroomed : SNOW.muPowder;
    const muL = (groomed ? lerp(SNOW.gripFlat, SNOW.gripCarve, engage) : lerp(SNOW.gripFlat * 1.5, SNOW.gripPowder, engage)) * (1 - 0.18 * this.press);

    // ---- snow contacts
    for (let i = 0; i < NP; i++) {
      const pt = PTS[i];
      const P = tP.copy(B).addScaled(bx, pt[0]).addScaled(by, pt[1]).addScaled(bz, pt[2]);
      const pen = (c.heightAt(P.x, P.z) - P.y) * n.y;
      if (pen <= 0) { this.slide[i] = 0; continue; }
      const r = tR.copy(P).sub(B);
      const vP = tV.crossVectors(w, r).add(V).addScaled(u, -this.legVel);
      // snow packs down but doesn't spring back: it resists the board lifting off far more
      const vNp = vP.dot(n);
      const cP = cS * (vNp > 0 ? CONTACT.unload : 1);
      let N = kS * Math.min(pen, 0.25) - cP * vNp;
      if (N <= 0) continue;
      if (N < CONTACT.maxPoint) { const nu = n.dot(u); this.Cu += cP * nu * nu; }
      N = Math.min(N, CONTACT.maxPoint);
      Nu += this.applyNormal(P, r, n, N, B, X, u, F, tau);
      // tangent of the carved arc at this station
      const ang = kappa * pt[2];
      const t = tT.copy(f).scale(Math.cos(ang)).addScaled(sd, Math.sin(ang));
      const Fg = -muG * N * Math.tanh(vP.dot(t) / 0.4);
      F.addScaled(t, Fg); tau.add(tA.crossVectors(r, tB.copy(t).scale(Fg)));
      this.Fc.addScaled(t, Fg);
      if (nC < MAX_CONTACTS) {
        const k = this.cp[nC++];
        k.r.copy(r); k.l.crossVectors(n, t); k.N = N; k.cap = muL * N * h; k.acc = 0; k.idx = i; k.rail = false;
      }
      Nsnow += N; copX += N * pt[0]; copZ += N * pt[2];
      if (!this.firstTouch) this.firstTouch = 'snow';
    }

    // ---- rails and boxes
    if (c.grindables.length) {
      const r0 = nC;
      nC = this.railContacts(B, X, u, bx, by, bz, h, nC, F, tau);
      for (let i = r0; i < nC; i++) Nrail += this.cp[i].N;
      Nu += this.railNu || 0;
      copX += this.railCopX || 0; copZ += this.railCopZ || 0;
    }

    const Ntot = Nsnow + Nrail;
    const sup = clamp(Ntot / (M * G), 0, 1.4);
    this.supportNow = sup;
    if (Nsnow > 0) this.stepSnow = Math.max(this.stepSnow, Nsnow);
    if (Nrail > 0) this.stepRail = Math.max(this.stepRail, Nrail);
    this.snowLoad = Nsnow / (M * G); this.railLoad = Nrail / (M * G);

    // ---- the rider's muscles (only with something to push against). They
    // work against the snow under the centre of pressure, the part being stood on.
    if (sup > 0.02) {
      let nm = n, fm = f, sm = sd;
      if (Nsnow > 0 && Math.abs(copZ / Ntot) > 0.12) {
        const zc = copZ / Ntot;
        nm = c.normalAt(B.x + bz.x * zc, B.z + bz.z * zc, this.nCtl || (this.nCtl = new V3()));
        fm = (this.fCtl || (this.fCtl = new V3())).copy(bz).projectOnPlane(nm);
        if (fm.lenSq() < 1e-6) { nm = n; fm = f; sm = sd; }
        else { fm.normalize(); sm = (this.sCtl || (this.sCtl = new V3())).crossVectors(nm, fm); this.edge = Math.atan2(by.dot(sm), by.dot(nm)); }
      }
      this.muscles(h, sup, nm, fm, sm, by, bz, vLong, Nrail > Nsnow);
    }

    // ---- legs: a spring-damper between body and board, plus the pop
    let Fleg = LEGS.stiffness * (this.legRest - this.legLen) - LEGS.damping * this.legVel;
    if (this.popT > 0) {
      if (Ntot === 0) {
        // the board left before the push was done: legs can't push on air.
        // Keep some of what was owed (popCarry), as a rider who pops at the lip would.
        V.addScaled(u, this.popF / M * h * (this.popLate ? 1 : this.rz.popCarry));
      } else Fleg += this.popF;
      this.popT -= h;
    }
    // legs push on the snow but can't pull it; in the air they can tuck the board up
    // (except right after a pop, when pulling the knees up lifts the board)
    Fleg = clamp(Fleg, Ntot > 0 && !this.kneesUp ? 0 : -800, 9000);
    F.addScaled(u, Fleg);
    const legAcc = Fleg * (1 / M + 1 / mb) - Nu / mb;

    // ---- air drag, powder
    const vmag = V.len();
    const cda = Ntot > 0 ? lerp(RIDER.cdaUpright, RIDER.cdaTuck, this.tuck) : RIDER.cdaAir * (1 - 0.3 * this.tuck);
    F.addScaled(V, -0.5 * RIDER.airDensity * cda * vmag);
    if (!groomed && Nsnow > 0) F.addScaled(V, -SNOW.powderSinkDrag * M * Math.min(vmag, 25) * 0.08 * Math.min(1, Nsnow / (M * G)));

    // ---- wound-up rotation reaches the board once it's off the snow
    this.storeAge += h;
    if (this.Lstore.lenSq() > 1e-6) {
      if (Ntot < 0.05 * M * G) {
        const k = Math.min(1, h / CONTROL.storeTime);
        this.L.addScaled(this.Lstore, k); this.Lstore.scale(1 - k);
      } else if (this.storeAge > 0.35) this.Lstore.scale(1 - Math.min(1, h * 6));   // never left: unwind
    }

    // ---- air: a little shape-change steering, then the landing spot
    if (Ntot === 0 && this.grind && this.grind.float > 0 && this.floatRail) {
      // over a kink: tip the nose down the next section of the bar
      const d = this.floatRail.dir, ax = tA.crossVectors(UP, d);
      if (ax.lenSq() > 1e-6 && this.grind.kind === '50-50') {
        ax.normalize();
        const want = tB.copy(d).scale(bz.dot(d) >= 0 ? 1 : -1);
        const e = Math.atan2(tC.crossVectors(bz, want).dot(ax), clamp(bz.dot(want), -1, 1));
        this.L.addScaled(ax, clamp(30 * e - 7 * w.dot(ax), -12, 12) * this.Iloc.x * h);
      }
    } else if (Ntot === 0 && this.lift > 0.05) this.airSteer(h);

    // ---- integrate velocities
    V.addScaled(F, h / M);
    this.L.addScaled(tau, h);
    this.invI(this.L, w);
    // the snow's damping on the light board is far too stiff for an explicit
    // step (it rings at the step rate), so that part is taken implicitly
    const cImp = this.Cu * h / mb;
    this.legVel = (this.legVel + legAcc * h + cImp * this.legVel) / (1 + cImp);

    // ---- friction: each contact resists sliding across its edge, up to its grip
    let slideW = 0, loadW = 0;
    for (let it = 0; it < 2; it++) {
      for (let i = 0; i < nC; i++) {
        const k = this.cp[i];
        const vP = tV.crossVectors(w, k.r).add(V);
        const vl = vP.dot(k.l);
        const rl = tA.crossVectors(k.r, k.l);
        const kEff = 1 / M + rl.dot(this.invI(rl, tB));
        let lam = -vl / kEff;
        const sliding = k.idx >= 0 && this.slide[k.idx];
        const cap = sliding ? k.cap * 0.55 : k.cap;
        let acc = k.acc + lam;
        if (Math.abs(acc) > cap) {
          acc = sign(acc) * cap;
          if (k.idx >= 0 && !sliding && cap > 0) this.slide[k.idx] = 1;
        } else if (k.idx >= 0 && sliding && Math.abs(vl) < 0.25) this.slide[k.idx] = 0;
        lam = acc - k.acc; k.acc = acc;
        V.addScaled(k.l, lam / M);
        this.L.addScaled(rl, lam);
        this.invI(this.L, w);
        if (it === 1) {
          this.Fc.addScaled(k.l, k.acc / h);
          if (!k.rail) { loadW += k.N; if (this.slide[k.idx]) slideW += k.N; }
        }
      }
    }
    if (loadW > 0) { this.stepSlide += slideW; this.stepLoadW += loadW; }

    // ---- integrate positions
    X.addScaled(V, h);
    this.q.integrate(w, h);
    this.legLen += this.legVel * h;
    if (this.legLen > LEGS.max) {
      // legs straight: the board is pulled along with the body
      this.legLen = LEGS.max;
      if (this.legVel > 0) { V.addScaled(u, -mb * this.legVel / (M + mb)); this.legVel = 0; }
    } else if (this.legLen < LEGS.min) {
      // bottomed out: knees can't bend further
      this.legLen = LEGS.min;
      if (this.legVel < 0) {
        this.stepBottom = Math.max(this.stepBottom, -this.legVel);
        V.addScaled(u, -mb * this.legVel / (M + mb)); this.legVel = 0;
      }
    }

    // ---- balance: the body leans along the snow's push, as fast as a body can
    const Fc = this.Fc;
    const target = tE;
    if (Ntot > 0.12 * M * G && Fc.lenSq() > 1) target.copy(Fc).normalize();
    else target.copy(by);
    // ankles and knees only angulate so far from the board
    const lim = 55 * DEG, cb = target.dot(by);
    if (cb < Math.cos(lim)) {
      const perp = tA.copy(target).addScaled(by, -cb).normalize();
      target.copy(by).scale(Math.cos(lim)).addScaled(perp, Math.sin(lim));
    }
    const err = Math.acos(clamp(u.dot(target), -1, 1));
    if (Ntot > 0.6 * M * G) this.stepBal = Math.max(this.stepBal, err);
    if (err > 1e-5) {
      const step = Math.min(err, Math.max(err * damp(CONTROL.balanceRate, h), 0), CONTROL.balanceMaxRate * h);
      const ax = tA.crossVectors(u, target);
      if (ax.lenSq() > 1e-12) {
        ax.normalize();
        // rotate u toward the target by `step`. A planted board stays put and
        // the body tips over it; in the air the board swings under the body.
        const cs = Math.cos(step), sn = Math.sin(step);
        const cr = tB.crossVectors(ax, u);
        const old = tC.copy(u);
        u.scale(cs).addScaled(cr, sn).normalize();
        if (Ntot > 0.25 * M * G) X.addScaled(u, this.legLen).addScaled(old, -this.legLen);
      }
    }
    this.cop = Ntot > 0.1 * M * G ? copZ / Ntot : 0;

    if (Ntot > 0) this.lift = 0; else this.lift += h;
  }

  // A contact pushing along `nrm` with force N at P: the part along the legs
  // goes through them, the rest straight into the body. The board turns about
  // its own centre: the rider balances the mass over the push (see bodyUp), so
  // the push itself doesn't topple the body. Returns the leg part.
  applyNormal(P, r, nrm, N, B, X, u, F, tau) {
    const nu = nrm.dot(u);
    F.add(tA.copy(nrm).addScaled(u, -nu).scale(N));
    tau.add(tB.crossVectors(r, tD.copy(nrm).scale(N)));
    this.Fc.addScaled(nrm, N);
    return N * nu;
  }

  // The rider's muscles: edge, pitch and pivot, scaled by how much the snow
  // (or the bar) is pushing back.
  muscles(h, sup, n, f, sd, by, bz, vLong, onRail) {
    const w = this.omega, tau = this.tau, C = CONTROL;
    const s = Math.min(1, sup);
    if (onRail && this.rail) {
      const R = this.rail, a = this.rz.railAssist;
      // frame on the bar: up perpendicular to it, roll about the board's long axis
      const d = R.dir;
      const ru = tA.copy(UP).addScaled(d, -d.y).normalize();
      const rf = tB.copy(bz).projectOnPlane(ru).normalize();
      const rs = tC.crossVectors(ru, rf);
      const e = Math.atan2(by.dot(rs), by.dot(ru));
      const pitch = Math.atan2(bz.dot(ru), bz.dot(rf));
      const along = R.slide ? 0 : 1;      // 50-50: lean across the bar is roll; boardslide: pitch
      const lean = this.railLean * 9 * DEG;
      const kE = C.edgeK * (0.35 + 0.65 * a), kP = C.pitchK * (0.35 + 0.65 * a);
      const eT = along ? lean : 0, pT = along ? -0.1 * this.railPress : this.toeSign * lean * 0.8;
      const eRate = -w.dot(rf), pRate = -w.dot(rs);
      tau.addScaled(rf, -clamp(kE * (eT - e) - C.edgeD * eRate, -C.edgeMax, C.edgeMax) * s);
      tau.addScaled(rs, -clamp(kP * (pT - pitch) - C.pitchD * pRate, -C.pitchMax, C.pitchMax) * s);
      // feet keep the board square to the bar (lined up for a 50-50, across for a boardslide)
      const dl = Math.atan2(d.dot(this.bx), d.dot(bz));
      const yErr = dl - Math.round(dl / (Math.PI / 2)) * (Math.PI / 2);
      tau.addScaled(by, clamp(C.railYawK * (0.4 + a) * yErr - C.yawD * 2 * w.dot(by), -C.yawMax, C.yawMax) * s);
      // a bar is never perfectly steady
      const noise = this.rz.railNoise;
      if (noise > 0) {
        this.railWob = (this.railWob || 0) * (1 - h * 2.5) + (this.rng() - 0.5) * 60 * noise * Math.sqrt(h) * 6;
        tau.addScaled(along ? rf : rs, this.railWob);
      }
      return;
    }
    // edge: roll about the board's long axis
    const eRate = -w.dot(f);
    tau.addScaled(f, -clamp(C.edgeK * (this.edgeTarget - this.edge) - C.edgeD * eRate, -C.edgeMax, C.edgeMax) * s);
    // pitch: nose up/down relative to the snow
    const pitch = Math.atan2(bz.dot(n), bz.dot(f));
    const pRate = -w.dot(sd);
    tau.addScaled(sd, -clamp(C.pitchK * (this.pitchTarget - pitch) - C.pitchD * pRate, -C.pitchMax, C.pitchMax) * s);
    // hips: help the carve along and pivot the board
    const yawNow = w.dot(n);
    // carving, the board turns with its arc; once the edge lets go the board
    // goes where the slide goes instead of being twisted on round
    const sk = this.brake ? 0 : this.skid;
    const want = this.kappa * vLong * (1 - sk) + this.wTravel * sk + this.yawTarget;
    const yMax = C.yawMax * this.yawBoost;
    tau.addScaled(n, clamp(C.yawD * (1 + 2 * this.brake) * (want - yawNow), -yMax, yMax) * s);
  }

  // ------------------------------------------------------------ rails & boxes
  // A bar is a polyline of straight pieces. Where a piece passes under the
  // board's base (inside its footprint) and its top is just above the base,
  // the base rests on it: contact points where the bar enters and leaves the
  // footprint. Boxes are wide, so they're three parallel lines.
  railContacts(B, X, u, bx, by, bz, h, nC, F, tau) {
    const c = this.course, M = this.m, FX = GRIND.footX, FZ = GRIND.footZ;
    this.railNu = 0; this.railCopX = 0; this.railCopZ = 0;
    let best = null, bestN = 0;
    for (const g of c.grindables) {
      if (B.z < g.a.z - 2 || B.z > g.b.z + 2) continue;
      if (Math.abs(B.x - (g.a.x + (g.b.x - g.a.x) * clamp((B.z - g.a.z) / Math.max(1e-3, g.b.z - g.a.z), 0, 1))) > 2) continue;
      const top = (g.kind === 'box' ? 0 : 0.02) + (g.look === 'tube' ? g.width / 2 - 0.035 : 0);
      const half = g.kind === 'box' ? Math.max(0, g.width / 2 - 0.06) : 0;
      const lines = half > 0.1 ? 3 : 1;
      for (let si = 0; si < g.pts.length - 1; si++) {
        const p0 = g.pts[si], p1 = g.pts[si + 1];
        const d = tL.set(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z).normalize();
        const hp = tE.crossVectors(UP, d).normalize();
        for (let li = 0; li < lines; li++) {
          const off = lines === 3 ? (li - 1) * half : 0;
          const ax0 = p0.x + hp.x * off - B.x, ay0 = p0.y + top + hp.y * off - B.y, az0 = p0.z + hp.z * off - B.z;
          const ax1 = p1.x + hp.x * off - B.x, ay1 = p1.y + top + hp.y * off - B.y, az1 = p1.z + hp.z * off - B.z;
          const lx0 = ax0 * bx.x + ay0 * bx.y + az0 * bx.z, ly0 = ax0 * by.x + ay0 * by.y + az0 * by.z, lz0 = ax0 * bz.x + ay0 * bz.y + az0 * bz.z;
          const lx1 = ax1 * bx.x + ay1 * bx.y + az1 * bx.z, ly1 = ax1 * by.x + ay1 * by.y + az1 * by.z, lz1 = ax1 * bz.x + ay1 * bz.y + az1 * bz.z;
          if (ly0 < -0.05 && ly1 < -0.05) continue;
          if (ly0 > 0.13 && ly1 > 0.13) continue;
          // clip the line to the footprint (Liang-Barsky)
          const dx = lx1 - lx0, dz = lz1 - lz0;
          let t0 = 0, t1 = 1, ok = true;
          for (const [p, qq] of [[-dx, lx0 + FX], [dx, FX - lx0], [-dz, lz0 + FZ], [dz, FZ - lz0]]) {
            if (Math.abs(p) < 1e-9) { if (qq < 0) { ok = false; break; } continue; }
            const t = qq / p;
            if (p < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
            else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
          }
          if (!ok || t1 < t0) continue;
          const pair = t1 - t0 < 0.02 ? [(t0 + t1) / 2] : [t0, t1];
          for (const t of pair) {
            const pen = ly0 + (ly1 - ly0) * t;
            if (pen <= 0 || pen > 0.13) continue;
            const xl = lx0 + dx * t, zl = lz0 + dz * t;
            const P = tP.copy(B).addScaled(bx, xl).addScaled(bz, zl);
            const r = tR.copy(P).sub(B);
            const vP = tV.crossVectors(this.omega, r).add(this.vel).addScaled(u, -this.legVel);
            let N = CONTACT.kRail * pen - CONTACT.cRail * vP.dot(by);
            if (N <= 0) continue;
            if (N < CONTACT.maxPoint) { const nu = by.dot(u); this.Cu += CONTACT.cRail * nu * nu; }
            N = Math.min(N, CONTACT.maxPoint);
            this.railNu += this.applyNormal(P, r, by, N, B, X, u, F, tau);
            // slides along the bar with little friction
            const tr = tT.copy(d).addScaled(by, -d.dot(by)).normalize();
            const Fg = -GRIND.friction * N * Math.tanh(vP.dot(tr) / 0.3);
            F.addScaled(tr, Fg); tau.add(tA.crossVectors(r, tB.copy(tr).scale(Fg)));
            this.Fc.addScaled(tr, Fg);
            if (nC < MAX_CONTACTS) {
              const k = this.cp[nC++];
              k.r.copy(r); k.l.crossVectors(by, tr); k.N = N; k.cap = GRIND.friction * N * h; k.acc = 0; k.idx = -1; k.rail = true;
              k.dir.copy(d);
            }
            this.railCopX += N * xl; this.railCopZ += N * zl;
            if (N > bestN) { bestN = N; best = { g, si, dir: d.clone(), off, x0: lx0, z0: lz0, dx, dz, p0, p1, top }; }
          }
        }
      }
    }
    if (best) {
      // where the bar crosses the board centre, sideways (50-50) or along (boardslide)
      const slide = Math.abs(best.dx) > Math.abs(best.dz);
      best.slide = slide;
      // the board's centre relative to the bar, measured across the bar in the world
      const p0 = best.p0, p1 = best.p1;
      const segX = p1.x - p0.x, segZ = p1.z - p0.z, segL = Math.hypot(segX, segZ) || 1;
      const tt = clamp(((B.x - p0.x) * segX + (B.z - p0.z) * segZ) / (segL * segL), 0, 1);
      const cx = p0.x + segX * tt, cz = p0.z + segZ * tt;
      const across = tA.set(segZ / segL, 0, -segX / segL);   // horizontal, perpendicular to the bar
      best.offset = (B.x - cx) * across.x + (B.z - cz) * across.z - (best.off || 0);
      best.across = across.clone();
      const assist = this.rz.railAssist;
      if (assist > 0) {
        // feet steer the board back over the bar
        const vAcross = this.vel.dot(best.across);
        const Fm = clamp(-2400 * assist * best.offset - 260 * assist * vAcross, -700 * assist, 700 * assist);
        F.addScaled(best.across, Fm);
      }
      if (!this.rail || this.rail.load < bestN) { this.rail = best; this.rail.load = bestN; }
    }
    return nC;
  }

  // ------------------------------------------------------------ in the air
  airSteer(h) {
    const rz = this.rz, a = this.air;
    const by = this.by, toe = tA.copy(this.bx).scale(this.toeSign);
    const flipAxis = a ? a.flipAxis : tB.crossVectors(UP, tC.set(this.vel.x, 0, this.vel.z).normalize()).normalize();
    const rollAxis = tC.crossVectors(toe, by).normalize();
    const w = this.omega, I = this.Iloc;
    const ac = AIR.airControl, k = rz.airControl;
    const ix = this.ax, iy = this.ay, iq = this.aq;
    const ws = w.dot(by), wf = w.dot(flipAxis), wr = w.dot(rollAxis);
    if (ix && -ix * ws < 11) this.L.addScaled(by, -ix * ac.spin * k * I.y * h);
    if (iy && iy * wf < 7.5) this.L.addScaled(flipAxis, iy * ac.flip * k * I.x * h);
    if (iq && iq * wr < 7.5) this.L.addScaled(rollAxis, iq * ac.roll * k * I.z * h);
    this.L.scale(1 - 0.08 * h);
    // spotting the landing (a shape change, not a torque): settle in when nearly lined up
    if (rz.autoLevel > 0 && !iy && !iq && this.vel.y < 0 && this.lift > 0.15) {
      const as = this.landingAssist(!ix);
      if (as) this.q.integrate(as, h);
    }
  }

  // Gentle corrective rotation toward the nearest landable orientation once
  // the landing is close. Scaled by realism; never does more than ~70 degrees.
  landingAssist(yawToo = true) {
    const c = this.course, B = this.boardPos;
    const hAbove = B.y - c.heightAt(B.x + this.vel.x * 0.2, B.z + this.vel.z * 0.2);
    const tti = hAbove / Math.max(-this.vel.y, 0.5);
    if (tti > 0.55) return null;
    const n = c.normalAt(B.x, B.z, tA);
    const by = this.by, bz = this.bz;
    const vt = tB.copy(this.vel).projectOnPlane(n).normalize();
    const fz = tC.copy(bz).projectOnPlane(n).normalize();
    const want = vt.dot(fz) >= 0 ? vt : vt.scale(-1);
    const tilt = Math.acos(clamp(by.dot(n), -1, 1));
    const yawErr = Math.atan2(tD.crossVectors(fz, want).dot(n), fz.dot(want));
    if (tilt > 70 * DEG) return null;
    const axTilt = tE.crossVectors(by, n);
    const out = this._assist || (this._assist = new V3());
    out.set(0, 0, 0);
    if (axTilt.lenSq() > 1e-8) out.addScaled(axTilt.normalize(), tilt * 5 * this.rz.autoLevel);
    if (yawToo && Math.abs(yawErr) < 70 * DEG) out.addScaled(n, yawErr * 4 * this.rz.autoLevel);
    return out;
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

  // ------------------------------------------------------------ bookkeeping
  afterStep(input, dt) {
    const c = this.course, rz = this.rz, M = this.m;
    const n = this.n, by = this.by, bz = this.bz;
    const onSnow = this.stepSnow > 0, onRail = this.stepRail > 0;
    this.support = (this.stepSnow + this.stepRail) / (M * G);
    this.load = this.support;
    const sigma = this.switchRiding ? -1 : 1;
    const prevMode = this.mode;

    // skid: how much of the load is on points that are sliding sideways
    // speed along the snow while on it; in the air the snow below (a kicker's
    // back wall, a drop) says nothing about how fast you're going
    const vn = onSnow ? this.vel.dot(n) : 0;
    const vt = tA.copy(this.vel).addScaled(n, -vn);
    const speed = vt.len();
    this.speed = speed;
    const vLat = vt.dot(this.side);
    const slideFrac = this.stepLoadW > 0 ? this.stepSlide / this.stepLoadW : 0;
    this.skid = onSnow ? approach(this.skid, slideFrac * Math.min(1, Math.abs(vLat) / 4 + 0.2), dt * 6) : approach(this.skid, 0, dt * 6);
    this.carving = onSnow ? this.engage * (1 - this.skid) * smoothstep(4, 9, speed) : 0;

    // ---- leaving the snow
    if (this.lift >= AIR_AFTER && !this.air && !(this.grind && this.grind.float > 0)) {
      const travel = tB.set(this.vel.x, 0, this.vel.z);
      if (travel.lenSq() < 1e-4) travel.set(bz.x, 0, bz.z);
      travel.normalize();
      const flipAxis = new V3().crossVectors(UP, travel).normalize();
      this.air = {
        t: this.lift, popped: this.popAge < 0.35, switchStart: this.switchRiding, maxH: 0,
        spin: 0, flip: 0, roll: 0, grabs: [0, 0, 0, 0, 0], firstGrab: 0,
        startS: this.pos.z, fromGrind: !!this.grindExit, flipAxis, travel: travel.clone(),
        wasSwitch: this.switchRiding,
      };
      this.grindExit = false;
      this.setTakeoffPitch();
      this.events.push({ type: 'takeoff', popped: this.air.popped });
    }

    // ---- in the air: count rotation for the trick name
    if (this.air && this.lift > 0) {
      const a = this.air;
      a.t += dt;
      qTmp.copy(this.q).conjugate();
      const wl = tC.copy(this.omega).applyQuat(qTmp);
      a.spin += wl.y * dt;
      const toe = tD.copy(this.bx).scale(this.toeSign);
      const rollAxis = tE.crossVectors(toe, by).normalize();
      a.flip += this.omega.dot(a.flipAxis) * dt;
      a.roll += this.omega.dot(rollAxis) * dt;
      a.maxH = Math.max(a.maxH, this.boardPos.y - c.heightAt(this.boardPos.x, this.boardPos.z));
    }

    // ---- touching down after an air
    if (this.air && this.lift === 0 && this.air.t >= AIR_AFTER) {
      if (onRail && !onSnow) { this.air = null; }
      else this.land();
      if (this.mode === MODE.CRASH) return;
    } else if (this.air && this.lift === 0) this.air = null;   // just a flutter

    // ---- rails: start, track, finish
    const grinding = onRail && this.stepRail >= this.stepSnow && this.rail;
    if (grinding) {
      const R = this.rail;
      if (!this.grind || this.grind.g !== R.g) {
        if (this.grind) this.endGrind(false);
        const bzH = Math.hypot(bz.x, bz.z) || 1;
        const dot = (bz.x * R.dir.x + bz.z * R.dir.z) / (bzH * Math.hypot(R.dir.x, R.dir.z));
        const kind = Math.abs(dot) > Math.cos(45 * DEG) ? '50-50' : 'boardslide';
        const u0 = this.railBelow(R.g);
        this.grind = { g: R.g, kind, seg: u0 ? u0.si : R.si, time: 0, dist: 0, kinks: 0, balance: 0, off: 0, press: 0, gone: 0, float: 0 };
        this.events.push({ type: 'grindStart', kind, rail: R.g.kind, look: R.g.look, fromAir: prevMode === MODE.AIR, air: null });
      }
      const gr = this.grind;
      gr.time += dt; gr.dist += speed * dt; gr.gone = 0; gr.float = 0;
      // a kink is the board's centre passing onto the next section
      const under = this.railBelow(gr.g);
      if (under && under.si !== gr.seg) { if (under.si > gr.seg) { gr.kinks++; this.events.push({ type: 'grindKink' }); } gr.seg = under.si; }
      // the HUD needle: how far the board has drifted off the bar (positive = screen left)
      const travel = tB.set(this.vel.x, 0, this.vel.z).normalize();
      const left = tC.crossVectors(UP, travel).normalize();
      const offW = R.offset * R.across.dot(left);
      const limit = R.slide ? 0.55 : GRIND.footX + (R.g.kind === 'box' ? Math.max(0, R.g.width / 2 - 0.06) : 0);
      gr.off = offW; gr.balance = clamp(offW / Math.max(0.08, limit) * 1.1, -1.3, 1.3);
      gr.press = this.railPress;
    } else if (this.grind) {
      // Off the bar for a moment with it still right below (floating over a
      // kink, a wobble): still the same grind. Feet reach for it.
      const gr = this.grind;
      const under = !onSnow && gr.float < 0.45 ? this.railBelow(gr.g) : null;
      if (under) {
        gr.float += dt; gr.time += dt; gr.dist += speed * dt; gr.gone = 0;
        this.floatRail = under;
      } else {
        gr.float = 0; this.floatRail = null;
        gr.gone += dt;
        if (gr.gone > 0.08 || onSnow) this.endGrind(true);
      }
    }

    // ---- crashes the body can't ride out
    if (this.stepBottom > 2.5) this.events.push({ type: 'thud', impact: this.stepBottom });
    if (this.stepBottom > 7.5 * rz.landingForgive) { this.crash('bottomed out'); return; }
    if (this.stepBal > CONTROL.balanceLoss * rz.landingForgive) this.balTime += dt; else this.balTime = Math.max(0, this.balTime - dt * 2);
    if (this.balTime > 0.1) {
      this.crash(Math.abs(vLat) > 3 && this.edge * vLat > 0 ? 'caught an edge' : 'lost balance');
      return;
    }
    if (onSnow && by.dot(n) < 0.17) { this.crash('fell over'); return; }
    if (onSnow && (this.pos.y - c.heightAt(this.pos.x, this.pos.z)) * n.y < 0.2) { this.crash('fell'); return; }
    // catching an edge while sliding sideways (only 'real' and 'balanced' let it happen)
    if (onSnow && rz.edgeCatch > 0 && this.edge * vLat > 0 && Math.abs(this.edge) > 10 * DEG && Math.abs(vLat) > 5.2 / rz.edgeCatch) {
      if (Math.abs(vLat) > 7 / rz.edgeCatch && speed > 6) { this.crash('caught an edge'); return; }
      if (!this.wobble) this.events.push({ type: 'stumble' });
      this.wobble = 1;
    }

    // ---- labels
    this.mode = grinding || (this.grind && (this.lift < AIR_AFTER || this.grind.float > 0)) ? MODE.GRIND : this.lift < AIR_AFTER ? MODE.RIDE : MODE.AIR;

    // remember a safe place to come back to
    if (onSnow) {
      const rc = c.runCoords(this.pos.x, this.pos.z);
      if (Math.abs(rc.u) < 0.9 && speed > 2 && !c.inKickerZone(rc.s)) this.lastSafeS = rc.s;
    }

    // ---- pose drivers
    const engage = this.engage;
    if (this.mode === MODE.RIDE) {
      this.fore = approach(this.fore, this.press * 0.85 - this.brake * 0.35, dt * 4);
      this.twist = lerp(this.twist, -this.spinPre * 0.95 - sign(this.edge) * sigma * 0.15 * engage + this.storeTwist(), damp(8, dt));
      this.armsOut = lerp(this.armsOut, 0.18 + 0.35 * this.skid + 0.25 * engage + 0.6 * this.wobble, damp(5, dt));
      this.carveAmt = lerp(this.carveAmt, engage * smoothstep(9, 16, speed) * (1 - this.tuck) * (1 - this.skid), damp(4, dt));
    } else if (this.mode === MODE.GRIND) {
      this.fore = approach(this.fore, this.railPress * 0.8, dt * 5);
      this.armsOut = lerp(this.armsOut, 0.75, damp(6, dt));
      this.twist = lerp(this.twist, (this.grind ? this.grind.balance : 0) * 0.4, damp(8, dt));
      this.carveAmt = lerp(this.carveAmt, 0, damp(6, dt));
    } else {
      const ws = this.omega.dot(by);
      this.twist = lerp(this.twist, clamp(ws * 0.06, -0.5, 0.5) + this.storeTwist(), damp(6, dt));
      this.armsOut = lerp(this.armsOut, 0.85 - 0.6 * this.tuck, damp(6, dt));
      const gf = this.grab === 3 ? 0.7 : this.grab === 4 ? -0.7 : 0;
      this.fore = approach(this.fore, gf * this.grabAmt, dt * 5);
      this.carveAmt = lerp(this.carveAmt, 0, damp(6, dt));
    }
    this.wobble = approach(this.wobble, 0, dt * 1.5);
  }

  // the upper body leads a wound-up spin
  storeTwist() {
    const s = this.Lstore.dot(this.by) / AIR.inertiaOpen.spin;
    return clamp(s * 0.08, -0.6, 0.6);
  }

  // Riders set their pitch at the lip so the board meets the landing: through
  // the feet while the tail is still on the snow. Handed over like a wind-up.
  setTakeoffPitch() {
    const a = this.air;
    if (a.fromGrind) return;
    const pred = this.predictTouchdown();
    if (!pred || pred.t < 0.12) return;
    const by = this.by, flipAxis = a.flipAxis;
    const cr = tA.crossVectors(by, pred.n);
    const ang = Math.atan2(cr.dot(flipAxis), clamp(by.dot(pred.n), -1, 1));
    const k = this.rz.pitchMatch;
    const dW = clamp((ang / pred.t - this.omega.dot(flipAxis)) * k, -2.5, 2.5);
    this.Lstore.addScaled(flipAxis, dW * this.Iloc.x);
  }

  // ------------------------------------------------------------ touchdown
  land() {
    const c = this.course, rz = this.rz, a = this.air;
    const n = c.normalAt(this.boardPos.x, this.boardPos.z, tA);
    const by = this.by, bz = this.bz;
    const vn = this.vel.dot(n);
    const efh = vn < 0 ? (vn * vn) / (2 * G) : 0;
    const vt = tB.copy(this.vel).projectOnPlane(n);
    const speedT = vt.len();
    const tilt = Math.acos(clamp(by.dot(n), -1, 1));
    const fz = tC.copy(bz).projectOnPlane(n);
    let yawOff = 0;
    if (speedT > 2 && fz.lenSq() > 1e-6) {
      fz.normalize();
      yawOff = Math.acos(clamp(Math.abs(fz.dot(vt) / speedT), 0, 1));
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
    this.air = null;
    this.events.push(result);
    if (quality === 'crash') {
      this.crash(tilt > LANDING.sketchyTilt * fg ? 'over-rotated' : yawOff > LANDING.sketchyYaw * fg ? 'landed sideways' : 'flat landing');
      return;
    }
    this.switchRiding = landedSwitch;
    this.Lstore.set(0, 0, 0);
    if (quality === 'sketchy') this.wobble = 1;
  }

  // The section of bar g right under the board's centre, if the board is over
  // it and not far above: { si, dir, gap, off }.
  railBelow(g) {
    const B = this.boardPos;
    const top = (g.kind === 'box' ? 0 : 0.02) + (g.look === 'tube' ? g.width / 2 - 0.035 : 0);
    const reach = 0.3 + (g.kind === 'box' ? g.width / 2 : 0);
    for (let si = 0; si < g.pts.length - 1; si++) {
      const p0 = g.pts[si], p1 = g.pts[si + 1];
      const sx = p1.x - p0.x, sz = p1.z - p0.z, L2 = sx * sx + sz * sz;
      const t = ((B.x - p0.x) * sx + (B.z - p0.z) * sz) / (L2 || 1);
      if (t < 0 || t > 1) continue;
      const L = Math.sqrt(L2) || 1;
      const off = ((B.x - p0.x) * sz - (B.z - p0.z) * sx) / L;
      if (Math.abs(off) > reach) return null;
      const gap = B.y - (p0.y + (p1.y - p0.y) * t + top);
      if (gap < -0.15 || gap > 0.75) return null;
      const out = this._rb || (this._rb = { si: 0, dir: new V3(), gap: 0, off: 0 });
      out.si = si; out.gap = gap; out.off = off;
      out.dir.set(sx, p1.y - p0.y, sz).normalize();
      return out;
    }
    return null;
  }

  endGrind(fellOrLeft) {
    const gr = this.grind;
    if (!gr) return;
    const limit = 0.85;
    const popped = this.popAge < 0.25;
    const fell = fellOrLeft && !popped && Math.abs(gr.balance) > limit && gr.time > 0.15;
    this.events.push({ type: 'grindEnd', kind: gr.kind, time: gr.time, dist: gr.dist, fell, popped, press: this.fore, kinks: gr.kinks, look: gr.g.look });
    if (fell) this.wobble = 1;
    this.grind = null;
    this.grindExit = true;
  }

  // ------------------------------------------------------------ wipeouts
  crash(reason) {
    if (this.mode === MODE.CRASH) return;
    this.solvePose(0);
    this.ragdoll.start(this.joints, this.vel, this.omega, this.rng, this.course);
    this.mode = MODE.CRASH;
    this.crashTime = 0;
    this.air = null; this.grind = null; this.Lstore.set(0, 0, 0);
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
