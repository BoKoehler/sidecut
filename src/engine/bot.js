// Autopilot rider: used by the tests to ride every generated course, and by
// the title screen to show the mountain off. It only sends keyboard-style
// inputs, so it exercises exactly the same physics a player does.
import { clamp, wrapAngle } from './math.js';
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
    const k = c.kickers.find((kk) => s > kk.sRamp - 70 && s < kk.sLip + 2);
    const jib = c.grindables.find((g) => s > g.a.z - 40 && s < g.a.z - 1);
    let targetD = Math.sin((s + this.phase * 20) / 22) * this.weave;
    let look = Math.max(6, r.speed * 0.9 + 4);
    if (k) { targetD = k.d; look = Math.max(8, r.speed * 1.2); }
    else if (jib && this.style > 0.5) { targetD = null; }
    let tx, tz = s + look;
    if (targetD == null) {
      // line up with the jib
      tx = jib.a.x + (jib.b.x - jib.a.x) * 0; tz = jib.a.z;
      if (s > jib.a.z - 25) { tx = jib.a.x; tz = jib.b.z; }
    } else tx = c.runPoint(tz, targetD).x;

    if (r.mode === MODE.RIDE || r.mode === MODE.GRIND) {
      const vx = r.speed > 1 ? r.vel.x : r.heading.x, vz = r.speed > 1 ? r.vel.z : r.heading.z;
      const want = Math.atan2(tx - r.pos.x, tz - r.pos.z);
      const have = Math.atan2(vx, vz);
      const err = wrapAngle(want - have);   // >0: target to the left when looking +z
      inp.x = clamp(-err * 2.6, -1, 1);
      if (r.mode === MODE.GRIND) inp.x = clamp(-r.grind.balance * 2, -1, 1);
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
      if (this.tricks && this.trick) {
        const a = r.air;
        if (a && a.t > 0.2 && a.t < 0.9) inp.grab = this.trick.grab;
      }
    }
    return inp;
  }
}
