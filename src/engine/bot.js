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
    // which kicker is coming up?
    let k = c.kickers.find((kk) => s > kk.sRamp - 70 && s < kk.sLip + 2);
    let jib = this.style > 0.5 ? c.grindables.find((g) => s > g.a.z - 70 && s < g.b.z) : null;
    // Jibs sit in a side lane beside a kicker: pick one line per feature, once.
    this.lines = this.lines || new Map();
    if (jib && !this.lines.has(jib.id)) {
      const next = c.kickers.find((kk) => kk.sRamp > jib.a.z && kk.sRamp - jib.b.z < 60);
      const go = this.rng() < this.style - 0.35;
      this.lines.set(jib.id, { go, skip: go && next ? next : null, d: c.runCoords(jib.b.x, jib.b.z).d });
    }
    const line = jib ? this.lines.get(jib.id) : null;
    if (line && !line.go) jib = null;
    // after a jib, stay in its lane past the kicker it skipped
    const lane = [...this.lines.values()].find((l) => l.skip && s < l.skip.sLand1 + 10 && s > l.skip.sRamp - 80);
    if (lane && k === lane.skip) k = null;
    if (jib && k && jib.a.z < k.sRamp) k = null;           // the jib comes first
    let targetD = Math.sin((s + this.phase * 20) / 22) * this.weave;
    let look = Math.max(6, r.speed * 0.9 + 4);
    if (lane && !jib) targetD = lane.d;
    if (k) { targetD = k.d; look = Math.max(8, r.speed * 1.2); }
    else if (jib) { targetD = null; }
    let tx, tz = s + look;
    let jibPop = false;
    if (targetD == null) {
      // line up with the jib: aim at a point on its line well before it, then along it
      const dx = jib.b.x - jib.a.x, dz = jib.b.z - jib.a.z, L = Math.hypot(dx, dz) || 1;
      const back = Math.max(0, Math.min(14, jib.a.z - s - 4));
      tx = jib.a.x - dx / L * back; tz = jib.a.z - dz / L * back;
      if (back < 3) { tx = jib.b.x + dx / L * 4; tz = jib.b.z + dz / L * 4; }
      // ollie on: wind up, let go a beat before the start
      const lead = r.speed * 0.28 + 0.6;
      jibPop = s > jib.a.z - lead - 5 && s < jib.a.z - lead;
    } else tx = c.runPoint(tz, targetD).x;

    if (r.mode === MODE.RIDE || r.mode === MODE.GRIND) {
      const vx = r.speed > 1 ? r.vel.x : r.heading.x, vz = r.speed > 1 ? r.vel.z : r.heading.z;
      const want = Math.atan2(tx - r.pos.x, tz - r.pos.z);
      const have = Math.atan2(vx, vz);
      const err = wrapAngle(want - have);   // >0: target to the left when looking +z
      inp.x = clamp(-err * 2.6, -1, 1);
      if (r.mode === MODE.GRIND) inp.x = clamp(r.grind.balance * 2, -1, 1);   // press away from the lean
      else if (jibPop) inp.jump = true;
      // speed control before kickers: aim for the middle of the design window
      if (k && s < k.sRamp - 6) {
        const vT = (k.vLo + k.vHi) / 2 + 0.5;
        if (r.speed > k.vHi - 0.5) this.braking = true;
        if (r.speed < vT) this.braking = false;
        if (this.braking) inp.y = -0.45;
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
