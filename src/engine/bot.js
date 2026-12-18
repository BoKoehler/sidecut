// Autopilot rider: used by the tests to ride every generated course, and by
// the title screen to show the mountain off. It only sends keyboard-style
// inputs, so it exercises exactly the same physics a player does.
import { clamp, wrapAngle, V3 } from './math.js';

import { AIR } from './config.js';

const by = new V3(), bz = new V3(), tv = new V3(), cr = new V3(), iv = new V3();
import { MODE } from './rider.js';

export class Bot {
  constructor(rider, { weave = 6, style = 1, rng = Math.random, popKickers = true, tricks = false, tuck = false } = {}) {
    this.r = rider; this.weave = weave; this.style = style; this.rng = rng;
    this.popKickers = popKickers; this.tricks = tricks; this.tuck = tuck;
    this.phase = rng() * 10;
    this.trick = null;
    this.lastD = 0;
    this.input = { x: 0, y: 0, q: 0, jump: false, tuck: false, grab: 0 };
  }

  update(dt) {
    const r = this.r, c = r.course, inp = this.input;
    inp.x = 0; inp.y = 0; inp.q = 0; inp.jump = false; inp.tuck = false; inp.grab = 0; inp.respawn = false;
    if (r.mode === MODE.CRASH) { inp.jump = r.crashTime > 1.5; return inp; }
    // stuck (stopped on a ramp or flat)? do what a player would: reset
    this.still = r.speed < 0.6 ? (this.still || 0) + dt : 0;
    if (this.still > 3) { this.still = 0; inp.respawn = true; return inp; }
    const s = r.pos.z;
    // Jump lines: ride one lane size (picked by style) row after row.
    this.size = this.size || (this.rng() < this.style - 0.25 ? 'L' : this.rng() < 0.55 ? 'M' : 'S');
    this.rows = this.rows || new Map();
    let k = null;
    for (const kk of c.kickers) {
      if (!(s > kk.sRamp - 70 && s < kk.sLip + 2)) continue;
      const key = Math.round(kk.sLand1);                  // one landing per row
      let pick = this.rows.get(key);
      if (!pick) {
        const row = c.kickers.filter((q) => Math.round(q.sLand1) === key);
        pick = row.find((q) => q.size === this.size) || row.reduce((a, q) => (Math.abs(q.d - this.lastD) < Math.abs(a.d - this.lastD) ? q : a));
        this.rows.set(key, pick);
      }
      if (pick === kk) k = kk;
    }
    // Rail garden: pick a lane, and in each row go for its jib (or skip it).
    let jib = null;
    if (this.style > 0.45) {
      for (const g of c.grindables) {
        if (!(s > g.a.z - 70 && s < g.b.z)) continue;
        const gd = c.runCoords(g.a.x, g.a.z).d;
        if (this.jibD == null) this.jibD = [-11, 0, 11][Math.floor(this.rng() * 3)];
        if (Math.abs(gd - this.jibD) > 4) continue;
        this.jibGo = this.jibGo || new Map();
        // go for it only if it can be lined up without a hard traverse
        if (!this.jibGo.has(g.id) && s > g.a.z - 40) {
          const dNow = c.runCoords(r.pos.x, r.pos.z).d;
          this.jibGo.set(g.id, this.rng() < this.style - 0.2 && Math.abs(dNow - gd) < 0.15 * (g.a.z - s) + 0.5);
        }
        if (this.jibGo.get(g.id)) { jib = g; break; }
      }
    }
    if (jib && k && jib.a.z > k.sRamp) jib = null;
    if (k) this.lastD = k.d;
    let targetD = Math.sin((s + this.phase * 20) / 22) * this.weave;
    let look = Math.max(6, r.speed * 0.9 + 4);
    if (k) { targetD = k.d; look = Math.max(8, r.speed * 1.2); }
    else if (jib) { targetD = null; }
    // glades: tree islands fill the run edges, so stay in the open middle
    if (targetD != null && !k && c.gladeAt && c.gladeAt(s + look) > 0.05) {
      const w = c.halfWidthAt(s + look);
      targetD = clamp(targetD, -0.5 * w, 0.5 * w);
    }
    let tx, tz = s + look;
    let jibPop = false;
    if (targetD == null) {
      // line up with the jib: aim at a point on its line well before it, then along it
      const dx = jib.b.x - jib.a.x, dz = jib.b.z - jib.a.z, L = Math.hypot(dx, dz) || 1;
      const back = Math.max(0, Math.min(14, jib.a.z - s - 4));
      tx = jib.a.x - dx / L * back; tz = jib.a.z - dz / L * back;
      if (back < 3) { tx = jib.b.x + dx / L * 4; tz = jib.b.z + dz / L * 4; }
      // ollie on: crouch, let go a beat before the start - if lined up with it
      const lead = r.speed * 0.28 + 0.6;
      const ax = (r.pos.x - jib.a.x) * dz / L - (r.pos.z - jib.a.z) * dx / L;   // off the line
      const hErr = Math.abs(wrapAngle(Math.atan2(r.vel.x, r.vel.z) - Math.atan2(dx, dz)));
      if (s > jib.a.z - lead - 5 && s < jib.a.z - lead && (this.jibPopping || (Math.abs(ax) < 0.7 && hErr < 0.2))) jibPop = true;
      this.jibPopping = jibPop;
    } else tx = c.runPoint(tz, targetD).x;

    if (r.mode === MODE.RIDE || r.mode === MODE.GRIND) {
      const vx = r.speed > 1 ? r.vel.x : r.heading.x, vz = r.speed > 1 ? r.vel.z : r.heading.z;
      const want = Math.atan2(tx - r.pos.x, tz - r.pos.z);
      const have = Math.atan2(vx, vz);
      const err = wrapAngle(want - have);   // >0: target to the left when looking +z
      inp.x = clamp(-err * 2.6, -1, 1);
      if (r.mode === MODE.GRIND) inp.x = clamp(r.grind.balance * 2, -1, 1);   // press away from the lean
      else if (jibPop) inp.jump = true;
      // speed check before kickers: aim for the middle of the takeoff window
      // (the ramp's climb costs some speed on the way up)
      if (k && s < k.sRamp - 6) {
        // speed needed at the ramp's foot for a given lip speed (the course's
        // own ramp model: climb, friction under the transition, drag)
        const atFoot = (vl) => Math.sqrt((vl * vl + k.rampB) / (1 - k.rampA));
        const vT = atFoot((k.vLo + k.vHi) / 2) + 0.3;
        const vMax = atFoot(k.vHi - 0.4);
        if (r.speed > vMax) this.braking = true;
        if (r.speed < vT) this.braking = false;
        if (this.braking) inp.y = -1;
        else if (r.speed < vT - 1 && this.tuck) inp.tuck = true;
      } else this.braking = false;
      if (this.tuck && !k) inp.tuck = true;
      // crouch on the ramp, pop at the lip
      if (k && this.popKickers && s > k.sLip - 7 && s < k.sLip - 0.25) {
        inp.jump = true;
        if (this.tricks && this.trick) inp.x = this.trick.spin;
      }
      if (k && s > k.sRamp - 1) inp.x = clamp(inp.x, -0.25, 0.25) + (this.tricks && this.trick && inp.jump ? this.trick.spin : 0);
      if (!k || s < k.sRamp - 10) this.trick = this.tricks ? { spin: this.rng() < 0.5 ? 0 : this.rng() < 0.5 ? -1 : 1, grab: 1 + Math.floor(this.rng() * 4) } : null;
      // the braver ones ollie off cat-track drops, same trick all the way in
      const ld = !k && c.ledges ? c.ledges.find((l) => s > l.sLip - 9 && s < l.sLip - 1.8) : null;
      if (ld && this.popKickers && this.style > 0.35) {
        if (this.ledgeFor !== ld.sLip) {
          this.ledgeFor = ld.sLip;
          this.ledgeTrick = this.tricks ? { spin: this.rng() < 0.5 ? 0 : this.rng() < 0.5 ? -1 : 1, grab: 1 + Math.floor(this.rng() * 4) } : null;
        }
        inp.jump = true;
        inp.x = this.ledgeTrick ? this.ledgeTrick.spin : clamp(inp.x, -0.2, 0.2);
        this.trick = this.ledgeTrick;
      }
      // crouched for a pop: steering now winds up a spin, so only nudge the line
      // (unless a spin is the plan)
      if (inp.jump && !(this.tricks && this.trick && this.trick.spin)) inp.x = clamp(inp.x, -0.2, 0.2);
      if (inp.jump) inp.y = 0;   // and holding brake would wind up a flip
    } else if (r.mode === MODE.AIR) {
      const a = r.air;
      const td = a && a.t > 0.1 ? r.predictTouchdown() : null;
      // grab once you're up, let go in time to spot the landing
      if (this.tricks && this.trick && td && a.t > 0.18 && td.t > 0.6) inp.grab = this.trick.grab;
      // spot the landing: steer the spin so the board comes round lined up
      // with the direction of travel (either way round: switch is fine)
      by.set(0, 1, 0).applyQuat(r.q); bz.set(0, 0, 1).applyQuat(r.q);
      // tucked or grabbing spins faster; plan with the rate you'll have once open
      const ws = r.omega.dot(by) * r.inertia(iv).y / AIR.inertiaOpen.spin;
      if (td && td.t < Math.abs(ws) / 7 + 0.45) {
        tv.set(r.vel.x, 0, r.vel.z);
        if (tv.lenSq() > 1) {
          tv.normalize();
          const err = Math.atan2(cr.crossVectors(bz, tv).dot(by), bz.dot(tv));
          // every half turn lines up (switch is fine). Of the ones ahead in the
          // spin's direction, aim for the one that needs the least change in rate.
          const dir = ws >= 0 ? 1 : -1, P = Math.PI;
          let rem = dir > 0 ? ((err % P) + P) % P : -((((-err) % P) + P) % P);
          let best = rem, bestCost = Infinity;
          for (let k = 0; k < 4; k++) {
            const cand = rem + dir * k * P;
            const cost = Math.abs(cand / Math.max(td.t, 0.15) - ws);
            if (cost < bestCost) { bestCost = cost; best = cand; }
          }
          if (Math.abs(ws) < 1.5) best = Math.abs(err) > P / 2 ? err - Math.sign(err) * P : err;
          const want = best / Math.max(td.t, 0.15);
          inp.x = clamp((ws - want) * 0.9, -1, 1);       // +x spins the other way
          if (Math.abs(inp.x) < 0.08) inp.x = 0;
        }
      }
    }
    return inp;
  }
}
