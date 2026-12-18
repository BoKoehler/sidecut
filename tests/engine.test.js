// Run with: node --test tests/
// These tests ride real generated mountains with the autopilot to prove the
// generator never builds something broken and the physics never blows up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCourse, randomCourseCode } from '../src/engine/course.js';
import { Rider, MODE } from '../src/engine/rider.js';
import { Bot } from '../src/engine/bot.js';
import { TrickTracker } from '../src/engine/tricks.js';
import { makeRng } from '../src/engine/rng.js';
import { V3 } from '../src/engine/math.js';
import { G, LANDING } from '../src/engine/config.js';

const seeds = (n, label) => { const r = makeRng(label); return Array.from({ length: n }, () => randomCourseCode(r.next)); };

test('same code builds the same mountain (party sync relies on this)', () => {
  const a = generateCourse('OWL-482'), b = generateCourse('owl 482');
  assert.equal(a.code, b.code);
  assert.equal(a.name, b.name);
  for (let i = 0; i < 300; i++) {
    const x = (i * 37.1) % 160 - 80, z = (i * 13.7) % a.finishS;
    assert.equal(a.heightAt(x, z), b.heightAt(x, z));
  }
  assert.deepEqual(a.treesInRect(-60, 100, 60, 200).map((t) => [t.x, t.z]), b.treesInRect(-60, 100, 60, 200).map((t) => [t.x, t.z]));
});

test('terrain is finite, continuous and rideable on 60 random courses', () => {
  for (const code of seeds(60, 'terrain')) {
    const c = generateCourse(code);
    assert.ok(c.length > 1200 && c.length < 2400, `${code} length ${c.length}`);
    assert.ok(c.kickers.length >= 2, `${code} has ${c.kickers.length} kickers`);
    const n = new V3();
    for (let z = c.startS; z < c.finishS; z += 0.5) {
      const cx = c.centerX(z), w = c.halfWidthAt(z);
      for (const u of [-0.9, -0.45, 0, 0.45, 0.9]) {
        const x = cx + u * w;
        const h = c.heightAt(x, z);
        assert.ok(Number.isFinite(h), `${code} NaN at ${x},${z}`);
        // no steps: neighbouring samples 0.25 m apart never jump more than a lip can
        const dh = Math.abs(c.heightAt(x, z + 0.25) - h);
        assert.ok(dh < 0.6, `${code} step of ${dh.toFixed(2)} m at s=${z}`);
        c.normalAt(x, z, n);
        assert.ok(n.y > 0.5, `${code} wall on the run at s=${z.toFixed(1)} u=${u} (n.y=${n.y.toFixed(2)})`);
      }
      // the run never pitches back uphill along the fall line before the finish
      assert.ok(c.gradeAtS(z) > 1.5 * Math.PI / 180, `${code} flat/uphill at s=${z.toFixed(0)}`);
    }
  }
});

test('trees and rocks stay off the run', () => {
  for (const code of seeds(30, 'trees')) {
    const c = generateCourse(code);
    const trees = c.treesInRect(-150, c.startS, 150, c.finishS);
    assert.ok(trees.length > 200, `${code} only ${trees.length} trees`);
    for (const t of trees) {
      const rc = c.runCoords(t.x, t.z);
      // glades let trees into the run edges, but the middle of the run stays clear
      const minU = 1.15 - 0.46 * c.gladeAt(rc.s);
      assert.ok(Math.abs(rc.u) >= Math.min(minU, 1.15) - 0.02 && Math.abs(rc.u) >= 0.7, `${code} tree on the run at s=${t.z.toFixed(0)} u=${rc.u.toFixed(2)}`);
    }
  }
});

test('rails and boxes sit just above the snow along their whole length', () => {
  let count = 0;
  for (const code of seeds(40, 'jibs')) {
    const c = generateCourse(code);
    for (const g of c.grindables) {
      count++;
      // every straight piece of the (possibly kinked) bar
      for (let i = 0; i < g.pts.length - 1; i++) {
        const a = g.pts[i], b = g.pts[i + 1];
        for (let t = 0; t <= 1; t += 0.05) {
          const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
          if (z < g.a.z + 1) continue;                     // the first metre sits on its entry ramp
          const clear = y - c.heightAt(x, z);
          assert.ok(clear > 0.15 && clear < 1.1, `${code} ${g.type} clearance ${clear.toFixed(2)} at piece ${i} t=${t.toFixed(2)}`);
        }
      }
    }
  }
  assert.ok(count > 40);
});

// Fly ballistic riders off every kicker at the speeds its design covers and
// check the impact (equivalent fall height) on the real terrain.
test('every kicker lands softly across its design speed range', () => {
  let jumps = 0;
  for (const code of seeds(60, 'kickers')) {
    const c = generateCourse(code);
    const n = new V3();
    for (const k of c.kickers) {
      jumps++;
      const xLip = c.centerX(k.sLip) + k.d / Math.cos(c.headingAt(k.sLip));
      const yLip = c.heightAt(xLip, k.sLip);
      for (let v = k.vLo; v <= k.vHi + 1e-6; v += (k.vHi - k.vLo) / 6) {
        for (const pop of [0, 2.4]) {
          let px = xLip, py = yLip, pz = k.sLip;
          let vz = v * Math.cos(k.takeoff) - pop * Math.sin(k.takeoff), vy = v * Math.sin(k.takeoff) + pop * Math.cos(k.takeoff);
          const dt = 0.004;
          let landed = false;
          for (let i = 0; i < 2000; i++) {
            pz += vz * dt; vy -= G * dt; py += vy * dt;
            if (pz > k.sLip + 0.6 && py <= c.heightAt(xLip, pz)) {
              c.normalAt(xLip, pz, n);
              const vn = -(n.y * vy + n.z * vz);
              const efh = Math.max(0, vn) ** 2 / (2 * G);
              // no-pop riders: under the 1.5 m research threshold. A max pop at the very
              // top speed may be a hard landing, but never a crash.
              assert.ok(efh < (pop ? LANDING.hardEFH : LANDING.cleanEFH), `${code} kicker@${k.sLip.toFixed(0)} v=${v.toFixed(1)} pop=${pop}: EFH ${efh.toFixed(2)} m at s=${pz.toFixed(1)}`);
              landed = true;
              break;
            }
          }
          assert.ok(landed, `${code} rider never came down`);
        }
      }
    }
  }
  assert.ok(jumps > 150);
});

test('natural drops: a full rider lands every one, popped or not', () => {
  let drops = 0;
  for (const code of seeds(20, 'drops')) {
    const c = generateCourse(code);
    for (const l of c.ledges) {
      drops++;
      for (const [tuck, pop] of [[false, false], [true, false], [true, true]]) {
        const rng = makeRng(code + tuck + pop);
        const r = new Rider(c, { rng: rng.next });
        const s0 = l.sLip - 150;
        r.spawn(s0, 0, c.speedAtS(s0));
        const b = new Bot(r, { rng: rng.next, tricks: false, style: 0, tuck, weave: 0 });
        let worst = 0;
        for (let t = 0; t < 30 && r.pos.z < l.sLand + 40; t += 1 / 120) {
          const inp = b.update(1 / 120);
          if (pop) { const dist = l.sLip - r.pos.z; inp.jump = dist > 2 && dist < 2 + r.speed * 0.35; }
          r.step(inp, 1 / 120);
          for (const e of r.drainEvents()) {
            assert.notEqual(e.type, 'crash', `${code} drop@${l.sLip.toFixed(0)} tuck=${tuck} pop=${pop}: crashed (${e.reason})`);
            if (e.type === 'land' && r.pos.z > l.sLip) worst = Math.max(worst, e.efh);
          }
        }
        assert.ok(worst < LANDING.hardEFH, `${code} drop@${l.sLip.toFixed(0)} tuck=${tuck} pop=${pop}: EFH ${worst.toFixed(2)}`);
      }
    }
  }
  assert.ok(drops >= 6, `only ${drops} drops in 20 courses`);
});

test('autopilot rides 25 random courses top to bottom without NaN', () => {
  let crashes = 0, kickerLandings = 0, kickerCrashes = 0;
  for (const code of seeds(25, 'ride')) {
    const c = generateCourse(code);
    const rng = makeRng('bot' + code);
    const r = new Rider(c, { rng: rng.next });
    r.spawn(c.startS, 0, 3);
    const bot = new Bot(r, { rng: rng.next });
    const tr = new TrickTracker(r);
    let t = 0;
    while (t < 300 && r.pos.z < c.finishS) {
      r.step(bot.update(1 / 120), 1 / 120);
      const ev = r.drainEvents();
      tr.update(ev, 1 / 120);
      for (const e of ev) {
        if (e.type === 'crash') crashes++;
        if (e.type === 'land' && e.airtime > 0.5 && c.kickers.some((k) => r.pos.z > k.sLip && r.pos.z < k.sLand1 + 20)) {
          kickerLandings++;
          if (e.quality === 'crash') kickerCrashes++;
        }
      }
      assert.ok(r.pos.isFinite() && r.vel.isFinite() && r.q.isFinite(), `${code} non-finite state`);
      t += 1 / 120;
    }
    assert.ok(r.pos.z >= c.finishS, `${code} did not finish (stopped at s=${r.pos.z.toFixed(0)}, mode ${r.mode})`);
    assert.ok(tr.score > 0, `${code} scored nothing`);
  }
  assert.ok(kickerLandings > 40, `only ${kickerLandings} kicker landings`);
  assert.ok(kickerCrashes / kickerLandings < 0.05, `${kickerCrashes}/${kickerLandings} kicker landings crashed`);
  assert.ok(crashes < 10, `${crashes} crashes on clean lines`);
});

test('physics survives a button-mashing rider on every realism setting', () => {
  for (let realism = 0; realism < 3; realism++) {
    const c = generateCourse('MASH-' + realism);
    const rng = makeRng('mash' + realism);
    const r = new Rider(c, { rng: rng.next, realism });
    r.spawn(c.startS, 0, 5);
    const inp = { x: 0, y: 0, q: 0, jump: false, tuck: false, grab: 0 };
    for (let i = 0; i < 120 * 120; i++) {
      if (i % 9 === 0) {
        inp.x = rng.int(-1, 1); inp.y = rng.int(-1, 1); inp.q = rng.int(-1, 1);
        inp.jump = rng.chance(0.3); inp.tuck = rng.chance(0.2); inp.grab = rng.chance(0.3) ? rng.int(1, 4) : 0;
      }
      r.step(inp, 1 / 120);
      r.drainEvents();
      assert.ok(r.pos.isFinite() && r.vel.isFinite(), `non-finite at step ${i}`);
      for (const j of r.joints) assert.ok(j.isFinite(), 'skeleton went non-finite');
    }
  }
});

test('carving follows sidecut geometry and balance', () => {
  // On a smooth slope, a held edge should settle near max(Rsc cos e, v^2/(g tan e)).
  const c = generateCourse('CARVE-1');
  const r = new Rider(c, { rng: () => 0.5 });
  r.spawn(c.startS + 60, 0, 12);
  const inp = { x: 0.6, y: 0, q: 0, jump: false, tuck: false, grab: 0 };
  let yawSum = 0, n = 0;
  for (let i = 0; i < 120; i++) {
    const h0 = Math.atan2(r.heading.x, r.heading.z);
    r.step(inp, 1 / 120);
    if (i > 60 && r.mode === MODE.RIDE) { yawSum += Math.abs(Math.atan2(r.heading.x, r.heading.z) - h0) * 120; n++; }
  }
  const yawRate = yawSum / n;
  const e = Math.abs(r.edge), v = r.speed;
  const R = Math.max(7.6 * Math.cos(e), (v * v) / (9.81 * Math.tan(e)));
  assert.ok(Math.abs(yawRate - v / R) / (v / R) < 0.15, `yaw ${yawRate.toFixed(2)} vs predicted ${(v / R).toFixed(2)}`);
});

test('tricks get real names', () => {
  const c = generateCourse('NAME-1');
  const r = new Rider(c, { stance: 'regular' });
  const t = new TrickTracker(r);
  const base = { airtime: 1.2, height: 2, popped: true, flip: 0, roll: 0, grabs: [0, 0, 0, 0, 0], switchStart: false, landedSwitch: false };
  assert.equal(t.nameAir({ ...base, spin: 2 * Math.PI }).name, 'FS 360');
  assert.equal(t.nameAir({ ...base, spin: -3 * Math.PI, grabs: [0, 0, 0.9, 0, 0] }).name, 'BS 540 Tweaked Melon');
  assert.equal(t.nameAir({ ...base, spin: -Math.PI, switchStart: true }).name, 'Half Cab');
  assert.equal(t.nameAir({ ...base, spin: 0, roll: 2 * Math.PI }).name, 'Backflip');
  assert.match(t.nameAir({ ...base, spin: -2 * Math.PI, roll: 4 * Math.PI }).name, /Double Cork 360/);
});

test('one engine everywhere: nothing jumps through takeoffs, landings and grinds', () => {
  // The same rigid body and contacts run on snow, in the air and on rails, so
  // switching between them can't teleport the rider or snap its speed.
  const prevP = new V3(), prevV = new V3();
  let transitions = 0;
  for (const code of ['OWL-482', 'ELK-100', 'FOX-777']) {
    const c = generateCourse(code);
    const rng = makeRng('bot' + code);
    const r = new Rider(c, { rng: rng.next });
    r.spawn(c.startS, 0, 3);
    const bot = new Bot(r, { rng: rng.next });
    for (let t = 0; t < 200 && r.pos.z < c.finishS; t += 1 / 120) {
      prevP.copy(r.pos); prevV.copy(r.vel);
      const m0 = r.mode, q0 = r.q.clone();
      r.step(bot.update(1 / 120), 1 / 120);
      const ev = r.drainEvents();
      if (m0 === MODE.CRASH || r.mode === MODE.CRASH || ev.some((e) => e.type === 'spawn')) continue;
      if (m0 !== r.mode) transitions++;
      const where = `${code} s=${r.pos.z.toFixed(0)} ${m0}>${r.mode}`;
      assert.ok(prevV.distanceTo(r.vel) < 1.5, `${where}: speed snapped by ${prevV.distanceTo(r.vel).toFixed(2)} m/s in one step`);
      assert.ok(prevP.distanceTo(r.pos) < r.vel.len() / 120 + 0.05, `${where}: position jumped`);
      const dq = 2 * Math.acos(Math.min(1, Math.abs(q0.x * r.q.x + q0.y * r.q.y + q0.z * r.q.z + q0.w * r.q.w)));
      assert.ok(dq * 120 < 25, `${where}: orientation snapped`);
    }
  }
  assert.ok(transitions > 20, `only ${transitions} mode changes`);
});

test('rails: lined up, a rider grinds every jib nearly end to end', () => {
  let clean = 0, total = 0;
  for (const code of ['OWL-482', 'ELK-100', 'FOX-777', 'MOSS-55']) {
    const c = generateCourse(code);
    for (const g of c.grindables) {
      total++;
      const r = new Rider(c, { rng: makeRng('j' + g.id).next });
      const dx = g.b.x - g.a.x, dz = g.b.z - g.a.z, L = Math.hypot(dx, dz);
      r.spawn(g.a.z - 16, c.runCoords(g.a.x - dx / L * 16, g.a.z - 16).d, 8.5);
      let longest = 0, bad = false;
      for (let t = 0; t < 6 && r.pos.z < g.b.z + 12 && r.mode !== MODE.CRASH; t += 1 / 120) {
        const inp = { x: 0, y: 0, q: 0, jump: false, tuck: false, grab: 0 };
        if (r.mode === MODE.GRIND) inp.x = Math.max(-1, Math.min(1, r.grind.balance * 2));
        else if (r.mode === MODE.RIDE && r.pos.z < g.a.z) {
          const back = Math.max(0, Math.min(14, g.a.z - r.pos.z - 4));
          const tx = back < 3 ? g.b.x : g.a.x - dx / L * back, tz = back < 3 ? g.b.z : g.a.z - dz / L * back;
          let err = Math.atan2(tx - r.pos.x, tz - r.pos.z) - Math.atan2(r.vel.x, r.vel.z);
          err = Math.atan2(Math.sin(err), Math.cos(err));
          inp.x = Math.max(-1, Math.min(1, -err * 2.6));
        }
        r.step(inp, 1 / 120);
        for (const e of r.drainEvents()) {
          if (e.type === 'grindEnd') { longest = Math.max(longest, e.dist); if (e.fell) bad = true; }
          if (e.type === 'crash') bad = true;
        }
      }
      if (!bad && longest > 0.8 * L) clean++;
    }
  }
  assert.ok(clean >= total - 1, `${clean}/${total} jibs ridden clean`);
});

test('a speed check scrubs speed without falling', () => {
  const c = generateCourse('OWL-482');
  for (const [y, maxEnd] of [[-1, 2.0], [-0.45, 9.0]]) {
    const k = c.kickers[0];
    const r = new Rider(c, { rng: () => 0.5 });
    r.spawn(k.sRamp - 60, k.d, 12);
    for (let i = 0; i < 360; i++) {
      r.step({ x: 0, y: i > 30 ? y : 0, q: 0, jump: false, tuck: false, grab: 0 }, 1 / 120);
      for (const e of r.drainEvents()) assert.notEqual(e.type, 'crash', `crashed braking (${y})`);
    }
    assert.ok(r.speed < maxEnd, `brake ${y}: still at ${r.speed.toFixed(1)} m/s after 3 s`);
  }
});

test('the course knows what a kicker ramp costs: lip speed matches its model', () => {
  // The bot's speed check and the landing design both use the ramp model
  // (climb + friction under the transition + drag). The engine must agree.
  for (const code of ['OWL-482', 'ELK-100']) {
    const c = generateCourse(code);
    for (const k of c.kickers.slice(0, 6)) {
      const r = new Rider(c, { rng: () => 0.5 });
      r.spawn(k.sRamp - 30, k.d, c.speedAtS(k.sRamp - 30) * 0.85);
      let vFoot = 0;
      while (r.pos.z < k.sLip && r.mode !== MODE.CRASH) {
        const tz = r.pos.z + 10, tx = c.runPoint(tz, k.d).x;
        let err = Math.atan2(tx - r.pos.x, tz - r.pos.z) - Math.atan2(r.vel.x, r.vel.z);
        err = Math.atan2(Math.sin(err), Math.cos(err));
        r.step({ x: Math.max(-1, Math.min(1, -err * 2.6)), y: 0, q: 0, jump: false, tuck: false, grab: 0 }, 1 / 120);
        r.drainEvents();
        if (!vFoot && r.pos.z > k.sRamp) vFoot = r.speed;
      }
      const model = Math.sqrt(Math.max(0, vFoot * vFoot * (1 - k.rampA) - k.rampB));
      assert.ok(Math.abs(r.vel.len() - model) < 1.0, `${code} ${k.size}: lip ${r.vel.len().toFixed(1)} vs model ${model.toFixed(1)} m/s`);
    }
  }
});
