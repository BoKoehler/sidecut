// Turns what the physics did into trick names, points and combos.
// Names follow real snowboard vocabulary: frontside/backside spins (relative to
// which way your chest turns), Cab for switch frontside, corks/rodeos/mistys for
// off-axis flips, and the classic grabs.

import { MODE } from './rider.js';

const GRAB_NAMES = ['', 'Indy', 'Melon', 'Nose Grab', 'Tail Grab'];
const COMBO_WINDOW = 2.2;     // seconds to start the next trick and keep the combo

export class TrickTracker {
  constructor(rider) {
    this.r = rider;
    this.combo = null;        // { tricks: [], points, mult }
    this.window = 0;
    this.score = 0;
    this.best = null;
    this.feed = [];           // UI pops: { text, points, kind, t }
    this.press = 0; this.pressKind = 0; this.carve = 0; this.carveBank = 0;
    this.lastEdgeSign = 0; this.cleanCarves = 0;
    this.stats = { airs: 0, bestAir: 0, bestSpin: 0, crashes: 0, grindDist: 0 };
  }

  reset() { this.combo = null; this.window = 0; this.score = 0; this.feed.length = 0; this.stats = { airs: 0, bestAir: 0, bestSpin: 0, crashes: 0, grindDist: 0 }; }

  pop(text, points, kind = 'trick') { this.feed.push({ text, points, kind, t: 0 }); }

  addToCombo(name, points) {
    if (!this.combo) this.combo = { tricks: [], points: 0, mult: 0 };
    const c = this.combo;
    c.tricks.push(name);
    c.points += points;
    c.mult = Math.min(10, new Set(c.tricks).size);
    this.window = COMBO_WINDOW;
  }

  bank() {
    const c = this.combo;
    if (!c) return;
    const total = Math.round(c.points * c.mult);
    this.score += total;
    if (c.tricks.length > 1) this.pop(`${c.tricks.length} trick combo  x${c.mult}`, total, 'bank');
    if (!this.best || total > this.best.points) this.best = { points: total, tricks: c.tricks.slice() };
    this.combo = null;
  }

  bail(reason) {
    if (this.combo && this.combo.points > 0) this.pop('bailed', -Math.round(this.combo.points * this.combo.mult), 'bail');
    else this.pop(reason || 'bailed', 0, 'bail');
    this.combo = null; this.window = 0;
    this.stats.crashes++;
  }

  // Name an air from the landing event.
  nameAir(e) {
    const r = this.r;
    const sigma = e.switchStart ? -1 : 1;
    const spinDeg = Math.round(Math.abs(e.spin) / Math.PI) * 180;
    const fs = Math.sign(e.spin) === Math.sign(-r.toeSign * sigma);
    const flips = Math.round(Math.abs(e.roll) / (2 * Math.PI));
    const wild = Math.round(Math.abs(e.flip) / (2 * Math.PI));
    const nFlip = Math.max(flips, wild);
    const parts = [];
    let pts = 40 + e.airtime * 70 + Math.max(0, e.height) * 25;
    const dir = fs ? 'FS' : 'BS';
    if (nFlip > 0 && spinDeg >= 360) {
      const mult = ['', '', 'Double ', 'Triple ', 'Quad '][Math.min(4, nFlip)];
      let kind = 'Cork';
      if (flips >= wild) kind = e.roll > 0 ? (fs ? 'Rodeo' : 'Cork') : 'Misty';
      parts.push(`${e.switchStart && fs ? 'Cab' : dir} ${mult}${kind} ${spinDeg}`);
      pts += nFlip * 650 + spinDeg * 0.75;
    } else if (nFlip > 0) {
      const mult = ['', '', 'Double ', 'Triple ', 'Quad '][Math.min(4, nFlip)];
      const kind = flips >= wild ? (e.roll > 0 ? 'Backflip' : 'Frontflip') : (e.flip > 0 ? 'Tamedog' : 'Wildcat');
      parts.push(`${mult}${kind}`);
      pts += nFlip * 520;
      if (spinDeg) { parts.push(`${dir} ${spinDeg}`); pts += spinDeg * 0.6; }
    } else if (spinDeg > 0) {
      let name = `${dir} ${spinDeg}`;
      if (e.switchStart) name = fs ? (spinDeg === 180 ? 'Half Cab' : `Cab ${spinDeg}`) : `Switch BS ${spinDeg}`;
      parts.push(name);
      pts += (spinDeg / 180) * 115 * (e.switchStart ? 1.15 : 1);
    }
    // grabs, longest first
    const grabs = [];
    for (let g = 1; g <= 4; g++) if (e.grabs[g] > 0.12) grabs.push([g, e.grabs[g]]);
    grabs.sort((a, b) => b[1] - a[1]);
    if (grabs.length) {
      const g0 = grabs[0];
      parts.push((g0[1] > 0.7 ? 'Tweaked ' : '') + GRAB_NAMES[g0[0]] + (grabs[1] ? ' to ' + GRAB_NAMES[grabs[1][0]] : ''));
      for (const [, tg] of grabs) pts += 110 + Math.min(tg, 1.5) * 230;
    }
    if (!parts.length) parts.push(e.popped && e.airtime < 0.7 ? 'Ollie' : e.height > 2.5 ? 'Big Air' : 'Straight Air');
    return { name: parts.join(' '), points: pts, spinDeg, nFlip };
  }

  // Call once per physics step with the rider's events.
  update(events, dt) {
    const r = this.r;
    for (const f of this.feed) f.t += dt;
    while (this.feed.length && this.feed[0].t > 3.5) this.feed.shift();

    for (const e of events) {
      if (e.type === 'land') {
        if (e.airtime < 0.32 && !e.popped) continue;           // just a bump
        if (e.airtime < 0.2) continue;                         // a hop, not an ollie
        if (e.quality === 'crash') continue;
        const t = this.nameAir(e);
        const q = { stomped: 1.25, clean: 1, sketchy: 0.55 }[e.quality];
        let pts = Math.round(t.points * q);
        if (e.airtime < 0.45 && t.name === 'Ollie') pts = Math.round(pts * 0.6);
        const label = e.quality === 'stomped' ? 'stomped!' : e.quality === 'sketchy' ? 'sketchy' : '';
        this.addToCombo(t.name, pts);
        this.pop(t.name, pts, label ? e.quality : 'trick');
        this.stats.airs++;
        this.stats.bestAir = Math.max(this.stats.bestAir, e.airtime);
        this.stats.bestSpin = Math.max(this.stats.bestSpin, t.spinDeg);
      } else if (e.type === 'grindStart') {
        this.window = 99;   // a grind holds the combo open
      } else if (e.type === 'grindEnd') {
        let name = e.kind === 'boardslide' ? 'Boardslide' : '50-50';
        if (Math.abs(e.press) > 0.45) name = (e.press > 0 ? 'Nose Press ' : 'Tail Press ') + name;
        const pts = Math.round(70 + e.dist * (e.kind === 'boardslide' ? 70 : 52) + (Math.abs(e.press) > 0.45 ? 120 : 0));
        if (e.fell) { this.bail('fell off'); continue; }
        this.addToCombo(name, pts);
        this.pop(name, pts, 'grind');
        this.stats.grindDist += e.dist;
      } else if (e.type === 'crash') {
        this.bail(e.reason);
      }
    }

    if (r.mode === MODE.RIDE) {
      // carving: holding a deep, clean edge at speed
      if (r.carving > 0.75 && Math.abs(r.edge) > 0.6 && r.speed > 8) {
        this.carve += dt;
        if (this.carve > 0.6) this.carveBank += dt * 60;
      } else if (this.carve > 0) {
        if (this.carve > 0.9) {
          const pts = Math.round(this.carveBank + 40);
          this.addToCombo(Math.abs(r.edge) > 0.85 || this.carveBank > 90 ? 'Trench Carve' : 'Carve', pts);
          this.pop(this.carveBank > 90 ? 'Trench Carve' : 'Carve', pts, 'carve');
        }
        this.carve = 0; this.carveBank = 0;
      }
      // presses / butters
      if (Math.abs(r.fore) > 0.6 && r.speed > 2.5) this.press += dt;
      else if (this.press > 0) {
        if (this.press > 0.7) {
          const pts = Math.round(this.press * 80);
          this.addToCombo('Nose Butter', pts);
          this.pop('Nose Butter', pts, 'trick');
        }
        this.press = 0;
      }
      if (this.window > 0 && this.window < 90) {
        this.window -= dt;
        if (this.window <= 0) this.bank();
      }
    }
  }
}
