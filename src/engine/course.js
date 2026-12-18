// Procedural course generator.
//
// A course is a pure function of a short code like "OWL-482": every friend in a
// party builds the same mountain locally from the code. Height is an analytic
// function h(x, z), so physics never depends on mesh chunks and chunk seams
// can't exist.
//
// World: +y up, the run descends toward +z. "s" is the distance down the run
// (equal to z). "d" is the sideways offset from the run's centre line.

import { makeRng, hashString, hash2 } from './rng.js';
import { makeNoise } from './noise.js';
import { smoothstep, clamp, lerp, DEG } from './math.js';
import { G, RIDER, SNOW } from './config.js';

const DS = 0.25;            // resolution of the 1D profile tables (m)
export const V_DESIGN_MAX = 14.8; // fastest takeoff a park landing is shaped for (m/s)
const S_MIN = -200;

// Lip height, takeoff angle and the slowest speed that clears the table, by
// size, plus the fastest takeoff each landing is shaped for (go faster than
// that on a small jump and you overshoot it). Ranges follow typical park
// builds: small ~1 m lips and short tables, large 2-2.4 m lips with 12-16 m
// tables (see docs/PHYSICS.md). [lit+tune]
const SIZES = {
  S: { H: [0.75, 0.95], th: [14, 17], vLo: [6.8, 7.4], vHi: 12.0, wr: [3.8, 4.4], wd: [6.5, 7.5] },
  M: { H: [1.3, 1.6], th: [19, 23], vLo: [9.4, 10.2], vHi: 13.6, wr: [4.6, 5.2], wd: [8, 9] },
  L: { H: [1.9, 2.35], th: [24, 27.5], vLo: [11.6, 12.4], vHi: V_DESIGN_MAX, wr: [5.2, 6.0], wd: [9.5, 11] },
};

const JIBS = [['box', 3], ['widebox', 2], ['longbox', 1.4], ['rail', 3], ['tube', 1.6], ['flatdown', 2], ['downflat', 1.4], ['dfd', 1.1], ['kink', 1.2]];

const WORDS_A = ['OWL', 'FOX', 'ELK', 'LYNX', 'HARE', 'MOOSE', 'BEAR', 'WREN', 'PIKA', 'YETI', 'CROW', 'MINK', 'NEWT', 'VOLE', 'TERN', 'KITE'];
const NAME_ADJ = ['Lower', 'Upper', 'Lost', 'Sleepy', 'Crooked', 'Lazy', 'Wild', 'Hidden', 'Old', 'Sunny', 'Windy', 'Quiet', 'Big', 'Little', 'Second', 'Far'];
const NAME_NOUN = ['Pine', 'Fox', 'Owl', 'Elk', 'Marmot', 'Raven', 'Moose', 'Hare', 'Lynx', 'Spruce', 'Bear', 'Ptarmigan', 'Larch', 'Juniper', 'Badger', 'Wolverine'];
const NAME_PLACE = ['Chute', 'Bowl', 'Glade', 'Gully', 'Ridge', 'Run', 'Hollow', 'Basin', 'Line', 'Trail', 'Draw', 'Cirque'];

// ------------------------------------------------------------ natural drops
// A cat-track drop: a near-flat bench, a rounded rollover of radius R, then a
// straight landing pitched at phi. Slow riders roll over it; fast ones fly it.
// We pick the shape that flies furthest while every no-pop speed up to vHi
// lands at an equivalent fall height under 1.3 m, a good ollie (3 m/s) at
// vHi under 2.9 m and a maxed one (3.6 m/s) under 3.4 m.
function stepProfile(gb, R, phi, Ll) {
  const ph = [];
  for (let p = gb * DEG; p < phi * DEG; p += DS / R) ph.push(p);
  const roll = ph.length;
  for (let i = 0, n = Math.ceil(Ll / DS); i < n; i++) ph.push(phi * DEG);
  const ys = [0];
  for (let i = 0; i < ph.length; i++) ys.push(ys[i] - Math.tan(ph[i]) * DS);
  return { ph, ys, gb, roll };
}
function stepFly(d, v, pop, xStart = 0) {
  const th = -d.gb * DEG, n = d.ph.length;
  const slope = (x) => { const i = Math.floor(x / DS); return i < 0 ? d.gb * DEG : i >= n ? d.ph[n - 1] : d.ph[i]; };
  const surf = (x) => {
    const i = Math.floor(x / DS);
    if (i < 0) return x * Math.tan(th);
    if (i >= n) return d.ys[n] - (x - n * DS) * Math.tan(d.ph[n - 1]);
    return d.ys[i] + (d.ys[i + 1] - d.ys[i]) * (x / DS - i);
  };
  let x = xStart, sp = v, air = pop > 0, vx = 0, vy = 0, y = surf(xStart), x0 = xStart, ta = 0;
  if (air) { vx = v * Math.cos(th) - pop * Math.sin(th); vy = v * Math.sin(th) + pop * Math.cos(th); }
  const h = 0.004;
  for (let i = 0; i < 12000; i++) {
    if (!air) {
      const p0 = slope(x), k = (slope(x + DS) - p0) / DS;
      if (sp * sp * k > G * Math.cos(p0) * 0.98) { air = true; x0 = x; y = surf(x); vx = sp * Math.cos(p0); vy = -sp * Math.sin(p0); continue; }
      sp += G * Math.sin(p0) * h; x += sp * Math.cos(p0) * h;
      if (x > n * DS) return { efh: 0, x, dist: 0 };
    } else {
      vy -= G * h; x += vx * h; y += vy * h; ta += h;
      if (ta > 0.05 && y <= surf(x)) {
        const p = slope(x), vn = -(vx * Math.sin(p) + vy * Math.cos(p));
        return { efh: Math.max(0, vn) ** 2 / (2 * G), x, dist: x - x0 };
      }
    }
  }
  return { efh: 99, x, dist: 0 };
}
function stepDownDesign(gb, vHi) {
  let best = null;
  for (const R of [10, 13, 16, 20, 25, 32, 40]) for (const phi of [14, 16, 18, 20, 22, 25, 28, 31, 34]) {
    const prof = stepProfile(gb, R, phi, 80);
    // a good ollie (3 m/s) and a maxed one (3.6 m/s), popped just before the lip
    const pop = stepFly(prof, vHi, 3.0, -1.8);
    if (pop.efh > 2.9) continue;
    const popMax = stepFly(prof, vHi, 3.6, -1.8);
    if (popMax.efh > 3.4) continue;
    let worst = 0;
    for (let v = vHi; v > 3 && worst <= 1.3; v -= 1.25) worst = Math.max(worst, stepFly(prof, v, 0).efh);
    if (worst > 1.3) continue;
    const f = stepFly(prof, vHi, 0);
    if (!best || f.dist > best.dist) best = { R, phi, dist: f.dist, far: popMax.x, worst, pop: pop.efh, popMax: popMax.efh, rollLen: prof.roll * DS };
  }
  if (!best) {
    const prof = stepProfile(gb, 40, 14, 80);
    best = { R: 40, phi: 14, dist: 0, far: stepFly(prof, vHi, 3.6, -1.8).x, worst: 0, pop: 0, popMax: 0, rollLen: prof.roll * DS };
  }
  return best;
}

export function randomCourseCode(rand = Math.random) {
  return WORDS_A[Math.floor(rand() * WORDS_A.length)] + '-' + String(100 + Math.floor(rand() * 900));
}

export function normalizeCode(code) {
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  return c.slice(0, 16) || 'OWL-101';
}

export function generateCourse(codeIn) {
  const code = normalizeCode(codeIn);
  const seed = hashString(code);
  const rng = makeRng('sidecut:' + code);
  const noise = makeNoise(seed ^ 0x5bd1e995);
  const name = rng.pick(NAME_ADJ) + ' ' + rng.pick(NAME_NOUN) + ' ' + rng.pick(NAME_PLACE);

  // ---------------------------------------------------------------- profile
  // The fall line is a chain of constant-grade sections joined by smooth
  // blends. Jumps are built into it: a kicker sits on a mellow approach and
  // its landing is a real steep pitch, the way parks use natural rollovers.
  const segs = [];
  const features = [];
  const jibSpecs = [];
  let s = S_MIN;
  const add = (len, gradeDeg, blend, kind, info = {}) => {
    const seg = { s0: s, s1: s + len, grade: gradeDeg * DEG, blend, kind, ...info };
    segs.push(seg); s += len; return seg;
  };

  // 1D speed model used to size jumps: a rider straight-lining upright with no
  // turning is the fastest realistic arrival, so landings are built to fit it.
  const sim = { v2: 0 };
  const dragK = RIDER.airDensity * RIDER.cdaUpright / RIDER.mass;
  const dragTuck = RIDER.airDensity * RIDER.cdaTuck / RIDER.mass;
  const advanceSpeed = (st, len, grade, k = dragK) => {
    for (let i = 0; i < len; i += 1) {
      const step = Math.min(1, len - i);
      st.v2 += step * (2 * G * (Math.sin(grade) - SNOW.muGroomed * Math.cos(grade)) - k * st.v2);
      if (st.v2 < 0.5) st.v2 = 0.5;
    }
  };

  add(150, 27, 0, 'top');              // the peak behind the start hut
  add(50, 7, 14, 'start');              // start deck (s = 0 at its end)
  const startS = s - 8;
  add(40, 13, 10, 'start');            // the drop: short and steep so the run gets going
  advanceSpeed(sim, 40, 13 * DEG);

  const length = rng.int(1650, 2100);
  const sections = [];
  let parks = 0, ledges = 0;
  let last = 'start';
  while (s < length - 170) {
    const remaining = length - s;
    let kind;
    const parkReady = s > 160 && last === 'cruise';
    if (parkReady && parks === 0 && remaining > 760 && (s > 360 || rng.chance(0.4))) kind = 'park';
    else if (parkReady && parks === 1 && remaining > 600 && rng.chance(0.55)) kind = 'park';
    else if ((last === 'cruise' || last === 'steep') && ledges < 2 && s > 220 && remaining > 420 && rng.chance(0.34)) kind = 'ledge';
    else if (last === 'steep') kind = 'cruise';
    else kind = rng.chance(0.42) ? 'steep' : 'cruise';

    if (kind === 'cruise') {
      const len = rng.int(110, 190), gr = rng.range(13, 17.5);
      const seg = add(len, gr, rng.range(16, 24), 'cruise', { v0: Math.sqrt(sim.v2), glade: s > 260 && rng.chance(0.4) });
      advanceSpeed(sim, len, gr * DEG);
      seg.v1 = Math.sqrt(sim.v2);
      sections.push(seg);
    } else if (kind === 'steep') {
      const len = rng.int(70, 120), gr = rng.range(19, 24);
      const seg = add(len, gr, rng.range(18, 24), 'steep', { v0: Math.sqrt(sim.v2) });
      advanceSpeed(sim, len, gr * DEG);
      seg.v1 = Math.sqrt(sim.v2);
      sections.push(seg);
    } else if (kind === 'ledge') {
      buildLedge();
      ledges++;
      kind = 'cruise';
    } else {
      buildPark(parks === 0);
      parks++;
    }
    last = kind;
  }
  // finish straight, finish line, then a runout that tips uphill to stop riders
  add(Math.max(60, length - s), 11, 18, 'cruise');
  advanceSpeed(sim, 60, 11 * DEG);
  const finishS = s;
  add(70, 3, 16, 'runout');
  add(160, -12, 30, 'runout');
  add(200, -30, 20, 'wall');
  const S_MAX = s;

  // Pick a section length + grade that brings the straight-line speed close to
  // vTarget by the end of the next approach. This stops speed snowballing from
  // one jump into the next (each landing drop adds energy).
  function chooseSlowdown(lens, grades, La, ga, vT) {
    let best = null;
    for (const len of lens) for (const gd of grades) {
      const st = { v2: sim.v2 };
      advanceSpeed(st, len, gd * DEG);
      advanceSpeed(st, La, ga);
      const err = Math.abs(Math.sqrt(st.v2) - vT) + len * 0.002;
      if (!best || err < best.err) best = { len, grade: gd, err };
    }
    return best;
  }

  // ------------------------------------------------------------------ ledges
  // A cat track across the run that drops off a natural rollover (see
  // stepDownDesign). The bench is sized so the straight-line speed at the lip
  // lands in the design window, and a cruise pitch follows the landing.
  function buildLedge() {
    // Size the bench so even a rider who tucked all the way in (less drag
    // than the upright estimate: measured ~1.2x the speed) reaches the lip
    // inside the design window. Drag does most of the braking at speed.
    const vT = rng.range(17, 21);
    const vInTuck = Math.sqrt(sim.v2) * 1.14;
    let gb = 3, Lb = 20, vTuck = 0, bestErr = 1e9;
    for (const g of [2, 2.5, 3, 4, 5]) for (const L of [20, 26, 32, 40, 48, 56, 64, 72, 80]) {
      const st = { v2: vInTuck * vInTuck };
      advanceSpeed(st, L, g * DEG, dragTuck);
      const v = Math.sqrt(st.v2);
      const err = Math.max(0, v - vT) + Math.max(0, vT - 2 - v) + L * 0.012;
      if (err < bestErr) { bestErr = err; gb = g; Lb = L; vTuck = v; }
    }
    gb += rng.range(-0.3, 0.3);
    const bench = add(Lb, gb, 14, 'bench');
    advanceSpeed(sim, Lb, gb * DEG);
    const vHi = Math.min(28, Math.max(vTuck, Math.sqrt(sim.v2)) + 1.2);
    const d = stepDownDesign(gb, vHi);
    const sLip = s;
    const grades = [];
    for (let p = gb * DEG; p < d.phi * DEG; p += DS / d.R) grades.push(p);
    const straight = Math.max(12, d.far + 8 - grades.length * DS) + 10;   // + room for the next blend
    for (let i = 0, n = Math.ceil(straight / DS); i < n; i++) grades.push(d.phi * DEG);
    const len = grades.length * DS;
    add(len, d.phi, 0.5, 'ledge', { gradeArr: Float32Array.from(grades), gradeStep: DS, gEnd: d.phi * DEG });
    advanceSpeed(sim, d.rollLen, (gb + d.phi) * 0.5 * DEG);
    advanceSpeed(sim, len - d.rollLen, d.phi * DEG);
    sections.push({ kind: 'ledge', s0: bench.s0, s1: s, sLip, vHi, phi: d.phi, R: d.R, gb, sLand: sLip + d.far, design: d });
    const lenC = rng.int(90, 150), gr = rng.range(13, 16.5);
    const seg = add(lenC, gr, 10, 'cruise', { v0: Math.sqrt(sim.v2) });
    advanceSpeed(sim, lenC, gr * DEG);
    seg.v1 = Math.sqrt(sim.v2);
    sections.push(seg);
  }

  // ------------------------------------------------------------------ parks
  // A park is a rail & box garden, a jump line, or both. Jump lines have S, M
  // and L lanes side by side and keep the same lanes row after row, so you
  // pick a size and stay in your line.
  function buildPark(first) {
    const parkStart = s;
    const garden = first ? rng.chance(0.55) : rng.chance(0.6);
    const jumps = first || !garden || rng.chance(0.35);
    if (garden) buildGarden(!jumps);
    if (jumps) buildJumpLine();
    sections.push({ s0: parkStart, s1: s, kind: 'park' });
  }

  function buildJumpLine() {
    const r = rng.next();
    const sizes = r < 0.62 ? ['S', 'M', 'L'] : r < 0.81 ? ['S', 'M'] : ['M', 'L'];
    if (rng.chance(0.5)) sizes.reverse();
    const off = rng.range(-2, 2), gap = 13;
    const lanes = sizes.map((size, i) => ({ size, d: off + (i - (sizes.length - 1) / 2) * gap }));
    const nRows = rng.int(2, 3);
    for (let row = 0; row < nRows; row++) buildJumpRow(lanes, row);
    // run-out that brings the speed down before the run carries on
    const ro = chooseSlowdown([24, 34, 46, 60, 76, 96], [2.5, 3, 3.5, 4, 5], 30, 12 * DEG, 16);
    add(ro.len, ro.grade, 10, 'runout');
    advanceSpeed(sim, ro.len, ro.grade * DEG);
  }

  // Ramp: a circular arc tangent to the approach, ending at the takeoff angle.
  // Table: long enough that the slowest speed for this size clears it.
  function sizeLane(lane, ga) {
    const z = SIZES[lane.size];
    const H = rng.range(z.H[0], z.H[1]), th = rng.range(z.th[0], z.th[1]) * DEG;
    const R = H / (Math.cos(ga) - Math.cos(th) + (Math.sin(th) + Math.sin(ga)) * Math.tan(ga));
    const Lr = R * (Math.sin(th) + Math.sin(ga));
    const Hd = H - 0.28;                           // deck sits just under the lip
    const vLo = rng.range(z.vLo[0], z.vLo[1]);
    return { ...lane, H, Hd, th, R, Lr, vLo, vCap: z.vHi, T: tableFor(H, Hd, th, ga, vLo),
      widthRamp: rng.range(z.wr[0], z.wr[1]), widthDeck: rng.range(z.wd[0], z.wd[1]) };
  }
  function tableFor(H, Hd, th, ga, vLo) {
    // where a no-pop rider at vLo comes down on the deck
    let vy = vLo * Math.sin(th), x = 0, y = 0;
    for (let i = 0; i < 4000; i++) {
      x += vLo * Math.cos(th) * 0.005; vy -= G * 0.005; y += vy * 0.005;
      if (x > 0.6 && y <= -(H - Hd) - x * Math.tan(ga)) break;
    }
    return clamp(x * 0.85 - 0.5, 2.5, 18);
  }

  // One row of a jump line, built the way parks are: one landing hill shaped
  // (constant EFH) for the biggest takeoff, and smaller tables set further
  // down the knoll, each with its knuckle where the hill has dropped to its
  // deck height. All lanes share the hill below, so they sit level with each
  // other, and every takeoff is checked against the hill it lands on.
  function buildJumpRow(lanes, row) {
    const ga = rng.range(5, 6.5) * DEG;
    const L = lanes.map((ln) => sizeLane(ln, ga));
    const big = L.reduce((a, b) => (b.H > a.H ? b : a));
    // straight-line speed at the knuckle line: enough for the biggest lane;
    // the smaller lanes need a speed check, like a real line
    const vT = big.size === 'L' ? rng.range(15.5, 16.1) : rng.range(14.0, 14.6);
    const La = Math.ceil(big.Lr + big.T + 0.5 + rng.range(22, 28));
    const slow = chooseSlowdown([30, 45, 60, 80, 100, 130, 160, 200], [2.5, 3, 3.5, 4, 5, 6], La, ga, vT);
    add(slow.len, slow.grade, row === 0 ? 18 : 10, row === 0 ? 'mellow' : 'runout');
    advanceSpeed(sim, slow.len, slow.grade * DEG);
    const sA = s, sK = sA + La;
    const yApp = (sv) => -(sv - sK) * Math.tan(ga);   // approach line, 0 at the big knuckle
    const takeoffSpeed = (l) => {
      const st = { v2: sim.v2 };
      advanceSpeed(st, l.sRamp - sA, ga);
      l.vApp = Math.sqrt(st.v2);
      // up the ramp: the climb, plus snow friction under the transition's
      // extra load (v^2/R) and drag. v_lip^2 = v^2 (1 - rampA) - rampB.
      l.rampA = (2 * SNOW.muGroomed / l.R + dragK) * l.Lr;
      l.rampB = 2 * G * (l.H - l.Lr * Math.tan(ga)) + 2 * SNOW.muGroomed * G * l.Lr;
      l.vTake = Math.sqrt(Math.max(4, st.v2 * (1 - l.rampA) - l.rampB));
      l.vRaw = l.vTake * 1.03 + 0.4;
      l.vHi = Math.min(l.vCap, l.vRaw);
    };

    // the landing hill: the big lane's landing, straight on, then a fillet
    // (half-length Lt/2) into the run-out bench
    big.sK = sK; big.sLip = sK - big.T - 0.5; big.sRamp = big.sLip - big.Lr;
    takeoffSpeed(big);
    designLanding(big, ga);
    const gb = rng.range(2.5, 3.5) * DEG, tb = Math.tan(gb), Lt = 26, tp = Math.tan(big.phiEnd);
    const sD = sK + (big.land.length - 1) * DS, yD = big.lipY + big.land[big.land.length - 1];
    const sX = sD + Lt / 2, yX = yD - (Lt / 2) * tp, sMerge = sX + Lt / 2;
    const bench = (sv) => yX - (sv - sX) * tb;
    const nH = Math.ceil((sMerge - sK) / DS) + 2;
    const hillT = new Float64Array(nH);
    {
      let tPrev = tp;
      for (let j = 0; j < nH; j++) {
        const sv = sK + j * DS;
        if (sv <= sD) {
          const f = (sv - sK) / DS, i = Math.min(Math.floor(f), big.land.length - 2), t = f - i;
          hillT[j] = big.lipY + big.land[i] + (big.land[i + 1] - big.land[i]) * t;
        } else {
          const tau = tp + (tb - tp) * smoothstep(sX - Lt / 2, sX + Lt / 2, sv);
          hillT[j] = hillT[j - 1] - DS * 0.5 * (tau + tPrev);
          tPrev = tau;
        }
      }
    }
    const hillAt = (sv) => {
      if (sv >= sMerge) return bench(sv);
      const f = clamp((sv - sK) / DS, 0, nH - 1.001), i = Math.floor(f), t = f - i;
      return hillT[i] + (hillT[i + 1] - hillT[i]) * t;
    };

    // each lane: approach, ramp, lip, table, then a rounded knuckle onto the hill
    const KR = 1.5;
    const buildLane = (l) => {
      const y0 = l.sRamp - 0.5, n = Math.ceil((sMerge + 1 - y0) / DS) + 1;
      const Y = new Float64Array(n);
      const cx = l.sRamp + l.R * Math.sin(ga), cy = yApp(l.sRamp) + l.R * Math.cos(ga);
      const kr = l === big ? 0 : KR;
      const a0 = l.sK - kr, a1 = l.sK + kr;
      const ya = yApp(a0) + l.Hd, ma = -Math.tan(ga);
      const yb = hillAt(a1), mb = (hillAt(a1 + 0.05) - hillAt(a1 - 0.05)) / 0.1;
      for (let j = 0; j < n; j++) {
        const sv = y0 + j * DS;
        let y;
        if (sv <= l.sRamp) y = yApp(sv);
        else if (sv <= l.sLip) y = cy - Math.sqrt(Math.max(0, l.R * l.R - (sv - cx) * (sv - cx)));
        else if (sv <= a0) y = yApp(sv) + lerp(l.H, l.Hd, smoothstep(0, 0.5, sv - l.sLip));
        else if (sv < a1) {
          const h = a1 - a0, t = (sv - a0) / h, t2 = t * t, t3 = t2 * t;
          y = (2 * t3 - 3 * t2 + 1) * ya + (t3 - 2 * t2 + t) * h * ma + (-2 * t3 + 3 * t2) * yb + (t3 - t2) * h * mb;
        } else y = hillAt(sv);
        Y[j] = y;
      }
      l.Y = Y; l.y0 = y0; l.sMerge = sMerge;
    };
    const laneY = (l, sv) => {
      if (sv < l.y0) return yApp(sv);
      if (sv >= sMerge) return bench(sv);
      const f = (sv - l.y0) / DS, i = Math.min(Math.floor(f), l.Y.length - 2), t = f - i;
      return l.Y[i] + (l.Y[i + 1] - l.Y[i]) * t;
    };
    // fly riders off the lip across the speed window: worst impact (EFH, m)
    const worstImpact = (l, vLo, vHi) => {
      let worst = [0, 0];
      for (const pop of [0, 2.4]) {
        for (let k = 0; k <= 8; k++) {
          const v = vLo + (vHi - vLo) * k / 8;
          let x = l.sLip, y = l.lipY, vx = v * Math.cos(l.th) - pop * Math.sin(l.th), vy = v * Math.sin(l.th) + pop * Math.cos(l.th);
          for (let i = 0; i < 3000; i++) {
            x += vx * 0.004; vy -= G * 0.004; y += vy * 0.004;
            if (x > l.sLip + 0.6 && y <= laneY(l, x)) {
              const p = Math.atan((laneY(l, x - 0.1) - laneY(l, x + 0.1)) / 0.2);
              const vn = -(vx * Math.sin(p) + vy * Math.cos(p));
              worst[pop ? 1 : 0] = Math.max(worst[pop ? 1 : 0], Math.max(0, vn) ** 2 / (2 * G));
              break;
            }
          }
        }
      }
      return worst;
    };
    buildLane(big);
    // too hard at the top of a window? narrow the window (the tests check it again)
    const fitWindow = (l) => {
      for (let it = 0; it < 14; it++) {
        const w = worstImpact(l, l.vLo, l.vHi);
        if (w[0] < 1.3 && w[1] < 2.9) break;
        l.vHi = Math.max(l.vLo + 2, l.vHi - 0.3);
      }
      l.vSweet = (l.vLo + l.vHi) / 2;
    };
    fitWindow(big);
    for (const l of L) {
      if (l !== big) {
        // knuckle where the hill has dropped to this table's height
        let sv = sK;
        while (sv < sMerge && hillAt(sv) > yApp(sv) + l.Hd) sv += 0.05;
        l.sK = sv; l.sLip = sv - l.T - 0.5; l.sRamp = l.sLip - l.Lr;
        l.lipY = yApp(l.sLip) + l.H;
        takeoffSpeed(l);
        buildLane(l);
        fitWindow(l);
      }
    }

    // The ground between lanes: the approach rolling over into the hill, or the
    // lowest lane, with its corners rounded off so going around is rideable.
    const sB0 = Math.min(sK - 12, ...L.map((l) => l.sRamp - 4)), sB1 = sMerge + 14;
    const nB = Math.ceil((sB1 - sB0) / DS) + 1;
    const E = new Float64Array(nB);
    const sKlast = Math.max(...L.map((l) => l.sK));
    for (let j = 0; j < nB; j++) {
      const sv = sB0 + j * DS;
      let m = sv < sK ? yApp(sv) : lerp(yApp(sv), hillAt(sv), smoothstep(sK - 2, sKlast + 6, sv));
      for (const l of L) m = Math.min(m, laneY(l, sv));
      E[j] = m;
    }
    const B = Float64Array.from(E), tmp = new Float64Array(nB), W = 10;
    const at = (j) => (j < 0 ? B[0] + (B[0] - B[1]) * -j : j >= nB ? B[nB - 1] + (B[nB - 1] - B[nB - 2]) * (j - nB + 1) : B[j]);
    const iFree = Math.round((sK - 4 - sB0) / DS);
    for (let it = 0; it < 14; it++) {
      for (let j = 0; j < nB; j++) { let a = 0; for (let k = -W; k <= W; k++) a += at(j + k); tmp[j] = a / (2 * W + 1); }
      for (let j = 0; j < nB; j++) B[j] = j < iFree ? E[j] : Math.min(E[j], tmp[j]);
    }
    const gradeArr = new Float32Array(nB);
    for (let j = 0; j < nB; j++) gradeArr[j] = Math.atan((at(j - 1) - at(j + 1)) / (2 * DS));

    add(sB0 - sA, ga / DEG, 10, 'approach');
    advanceSpeed(sim, sB0 - sA, ga);
    const drop = add(sB1 - sB0, ga / DEG, 0.5, 'drop', { gradeArr, gradeStep: DS });
    drop.gEnd = gb;
    for (let j = 0; j < nB - 1; j++) advanceSpeed(sim, DS, gradeArr[j]);
    if (globalThis.__dbgRow) globalThis.__dbgRow(L, { sK, sMerge, yApp, laneY, worstImpact, B, sB0 });

    for (const l of L) {
      features.push({
        type: 'kicker', size: l.size, row, d: l.d,
        s0: l.sRamp - 1, s1: sMerge + 1, sRamp: l.sRamp, sLip: l.sLip, sK: l.sK, sLand1: sMerge,
        H: l.H, Hd: l.Hd, R: l.R, Lr: l.Lr, takeoff: l.th, ga,
        widthRamp: l.widthRamp, widthDeck: l.widthDeck, Ldrop: sMerge - l.sK,
        vHi: l.vHi, vLo: l.vLo, vSweet: l.vSweet, vRaw: l.vRaw, vApp: l.vApp, rise: l.H - l.Lr * Math.tan(ga),
        rampA: l.rampA, rampB: l.rampB,
        // absolute surface, measured from the approach line at sRef
        Y: l.Y, y0: l.y0, sRef: sA + 12, yRef: yApp(sA + 12), g: null,
      });
    }
  }

  // Constant-equivalent-fall-height landing (Petrone, Cognolato, McNeil &
  // Hubbard 2017): march down from the knuckle, choosing at each point the
  // slope that gives the rider who lands there the same impact as everyone.
  function designLanding(l, ga) {
    const { H, Hd, th, T } = l;
    l.vRaw = l.vTake * 1.03 + 0.4;
    l.vHi = Math.min(l.vCap, l.vRaw);
    if (l.vLo > l.vHi - 1.6) { l.vLo = Math.max(6.5, l.vHi - 1.6); }
    const ct = Math.cos(th), sn = Math.sin(th), tn = Math.tan(th);
    const deckY = (x) => -(H - Hd) - x * Math.tan(ga);
    const xK = 0.5 + T, yK = deckY(xK);
    const vn = Math.sqrt(2 * G * 1.05);            // design EFH ~1 m, under the 1.5 m limit
    const land = [yK];
    let lx = xK, ly = yK, phi = ga, vSweet = l.vLo;
    for (let i = 0; i < 800; i++) {
      // speed whose no-pop trajectory passes through (lx, ly)
      const denom = 2 * ct * ct * (lx * tn - ly);
      const v = Math.sqrt(G * lx * lx / Math.max(denom, 1e-6));
      if (i > 8 && v > l.vHi + 0.3) break;
      if (i === Math.round(3 / DS)) vSweet = v;
      const vx = v * ct, vyl = v * sn - G * lx / vx;
      const V = Math.hypot(vx, vyl), psi = Math.atan2(-vyl, vx);
      const target = clamp(psi - Math.asin(Math.min(1, vn / V)), ga + 1.5 * DEG, 36 * DEG);
      phi += clamp(target - phi, -1.2 * DEG, 1.2 * DEG);   // keep the surface smooth
      ly -= Math.tan(phi) * DS; lx += DS; land.push(ly);
    }
    // a full pop at the top speed flies further than the no-pop design rider:
    // keep the landing going (at its final pitch) until that rider is down too
    {
      const pop = 2.6;
      let fx = 0, fy = 0, fvx = l.vHi * ct - pop * sn, fvy = l.vHi * sn + pop * ct;
      const surf = (x) => (x < xK ? deckY(x) : land[Math.min(land.length - 1, Math.floor((x - xK) / DS))] - Math.max(0, x - (xK + (land.length - 1) * DS)) * Math.tan(phi));
      for (let i = 0; i < 4000; i++) { fx += fvx * 0.005; fvy -= G * 0.005; fy += fvy * 0.005; if (fx > 0.6 && fy <= surf(fx)) break; }
      const need = fx - xK + 2;
      while ((land.length - 1) * DS < need) { ly -= Math.tan(phi) * DS; land.push(ly); }
    }
    for (let i = 0; i < 2 / DS; i++) { ly -= Math.tan(phi) * DS; land.push(ly); }
    l.land = land; l.phiEnd = phi; l.vSweet = vSweet;
    l.lipY = -(l.sLip - l.sK) * Math.tan(ga) + H;     // lip height above the approach line at the knuckle
  }

  // --------------------------------------------------------- rail garden
  // Three lanes of jibs on a steady, mellow pitch: boxes, wide and long boxes,
  // round rails, fat tubes and kinked rails (flat-down, down-flat, down-flat-
  // down). Every one has a snow ramp up to it, so you can ride on or ollie on.
  function jibShape(kind) {
    switch (kind) {
      case 'box': return { grind: 'box', look: 'box', width: 0.5, h0: rng.range(0.36, 0.5), parts: [[rng.range(6, 9), 0]] };
      case 'widebox': return { grind: 'box', look: 'box', width: 1.0, h0: rng.range(0.3, 0.4), parts: [[rng.range(6, 8), 0]] };
      case 'longbox': return { grind: 'box', look: 'box', width: 0.5, h0: rng.range(0.4, 0.5), parts: [[rng.range(12, 14), 0]] };
      case 'rail': return { grind: 'rail', look: 'rail', width: 0.07, h0: rng.range(0.5, 0.62), parts: [[rng.range(6, 10), 0]] };
      case 'tube': return { grind: 'rail', look: 'tube', width: 0.3, h0: rng.range(0.45, 0.55), parts: [[rng.range(6, 9), 0]] };
      case 'flatdown': return { grind: 'rail', look: 'rail', width: 0.07, h0: rng.range(0.5, 0.58), parts: [[rng.range(3, 3.8), -7], [rng.range(2.8, 3.3), 11]] };
      case 'downflat': return { grind: 'box', look: 'box', width: 0.5, h0: rng.range(0.9, 1.0), parts: [[rng.range(2.8, 3.2), 10], [rng.range(3.5, 4.5), 0]] };
      case 'dfd': return { grind: 'rail', look: 'rail', width: 0.07, h0: rng.range(0.9, 0.98), parts: [[2.5, 9], [3, -7], [2.5, 11]] };
      default: return { grind: 'rail', look: 'rail', width: 0.07, h0: rng.range(0.5, 0.56), parts: [[3, -6], [2.5, 10], [3, 0]] };
    }
  }
  function pickJib() {
    let tot = 0; for (const [, w] of JIBS) tot += w;
    let r = rng.next() * tot;
    for (const [k, w] of JIBS) { r -= w; if (r <= 0) return k; }
    return 'box';
  }

  function buildGarden(alone) {
    const gg = rng.range(7, 8.5);
    const lead = chooseSlowdown([40, 60, 90, 120, 150, 190], [3, 4, 5, 6], 30, gg * DEG, 10.2);
    add(lead.len, lead.grade, 18, 'mellow');
    advanceSpeed(sim, lead.len, lead.grade * DEG);
    const nRows = rng.int(3, alone ? 5 : 4), gap = rng.range(28, 32);
    const len = 30 + (nRows - 1) * gap + 16 + 34;
    const seg = add(len, gg, 14, 'garden');
    advanceSpeed(sim, len, gg * DEG);
    const off = rng.range(-1.5, 1.5);
    const lanesD = [-11 + off, off, 11 + off];
    for (let r = 0; r < nRows; r++) {
      const used = new Set();
      for (let li = 0; li < 3; li++) {
        if (rng.chance(0.1)) continue;              // an empty lane now and then
        let kind = pickJib();
        for (let k = 0; k < 4 && used.has(kind); k++) kind = pickJib();
        used.add(kind);
        const shp = jibShape(kind);
        const s0 = seg.s0 + 30 + r * gap + rng.range(-2, 2);
        let len = 0; for (const p of shp.parts) len += p[0];
        jibSpecs.push({ ...shp, type: kind, s0, s1: s0 + len, d: lanesD[li] + rng.range(-0.8, 0.8), gg: gg * DEG });
      }
    }
  }

  // ---------------------------------------------------------- profile tables
  const N = Math.ceil((S_MAX - S_MIN) / DS) + 1;
  const gradeT = new Float32Array(N);
  const elevT = new Float64Array(N);
  let segIdx = 0;
  const segGrade = (sg, sv) => {
    if (!sg.gradeArr) return sg.grade;
    const f = clamp((sv - sg.s0) / sg.gradeStep, 0, sg.gradeArr.length - 1.001);
    const i = Math.floor(f), t = f - i;
    const a = sg.gradeArr[i], b = sg.gradeArr[Math.min(i + 1, sg.gradeArr.length - 1)];
    return a + (b - a) * t;
  };
  const segEnd = (sg) => (sg.gradeArr ? sg.gEnd : sg.grade);
  const gradeAt = (sv) => {
    while (segIdx < segs.length - 1 && sv >= segs[segIdx].s1) segIdx++;
    while (segIdx > 0 && sv < segs[segIdx].s0) segIdx--;
    const sg = segs[segIdx];
    let g = segGrade(sg, sv);
    if (segIdx > 0 && sv < sg.s0 + sg.blend) {
      const prev = segs[segIdx - 1];
      g = lerp(segEnd(prev), g, smoothstep(sg.s0 - sg.blend, sg.s0 + sg.blend, sv));
    }
    if (segIdx < segs.length - 1) {
      const nx = segs[segIdx + 1];
      if (sv > nx.s0 - nx.blend) g = lerp(g, nx.grade, smoothstep(nx.s0 - nx.blend, nx.s0 + nx.blend, sv));
    }
    return g;
  };
  const calm = (sv) => {
    while (segIdx < segs.length - 1 && sv >= segs[segIdx].s1) segIdx++;
    const k = segs[segIdx].kind;
    return k === 'approach' || k === 'drop' || k === 'runout' || k === 'garden' || k === 'bench' || k === 'ledge' ? 0 : 1;
  };
  for (let i = 0; i < N; i++) { const sv = S_MIN + i * DS; const g = gradeAt(sv); gradeT[i] = g + 0.6 * DEG * noise.noise1(sv / 37 + 400) * calm(sv); }
  elevT[0] = 380;
  for (let i = 1; i < N; i++) elevT[i] = elevT[i - 1] - DS * 0.5 * (Math.tan(gradeT[i - 1]) + Math.tan(gradeT[i]));
  // shift so the start deck sits at y = 0
  const startElev = interp(elevT, startS);
  for (let i = 0; i < N; i++) elevT[i] -= startElev;

  // run centre line: a heading angle that wanders, integrated into x
  const parkMask = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const sv = S_MIN + i * DS;
    let m = 0;
    for (const sec of sections) if (sec.kind === 'park') m = Math.max(m, smoothstep(sec.s0 - 40, sec.s0, sv) * (1 - smoothstep(sec.s1, sec.s1 + 40, sv)));
    parkMask[i] = m;
  }
  // glades: tree islands reach into the edges of some cruise sections
  const gladeT = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const sv = S_MIN + i * DS;
    let m = 0;
    for (const sec of sections) if (sec.glade) m = Math.max(m, smoothstep(sec.s0 + 10, sec.s0 + 40, sv) * (1 - smoothstep(sec.s1 - 40, sec.s1 - 10, sv)));
    gladeT[i] = m;
  }
  const headT = new Float32Array(N), cxT = new Float64Array(N), wT = new Float32Array(N), bowlT = new Float32Array(N), wallT = new Float32Array(N);
  const phase = rng.range(0, 500);
  for (let i = 0; i < N; i++) {
    const sv = S_MIN + i * DS;
    const startCalm = smoothstep(startS + 10, startS + 90, sv) * (1 - smoothstep(finishS - 10, finishS + 30, sv) * 0.7);
    const wander = 0.40 * noise.noise1(sv / 240 + phase) + 0.13 * noise.noise1(sv / 85 + phase * 2.1);
    headT[i] = wander * startCalm * (1 - parkMask[i]);   // park lines run dead straight
    const baseW = lerp(19, 31, parkMask[i]) + 5 * noise.noise1(sv / 130 + 77) * (1 - 0.6 * parkMask[i]);
    wT[i] = sv < startS + 20 ? lerp(13, baseW, smoothstep(startS - 40, startS + 20, sv)) : baseW;
    bowlT[i] = 0.032 + 0.018 * noise.noise1(sv / 190 + 13);
    wallT[i] = 3.2 + 2.4 * noise.noise1(sv / 70 + 31);
  }
  cxT[0] = 0;
  for (let i = 1; i < N; i++) cxT[i] = cxT[i - 1] + DS * 0.5 * (Math.tan(headT[i - 1]) + Math.tan(headT[i]));
  const startCx = interp(cxT, startS);
  for (let i = 0; i < N; i++) cxT[i] -= startCx;

  function interp(arr, sv) {
    const f = clamp((sv - S_MIN) / DS, 0, N - 1.0001);
    const i = Math.floor(f), t = f - i;
    return arr[i] + (arr[i + 1] - arr[i]) * t;
  }
  // Cubic Hermite on the elevation table using the analytic slope: C1-smooth.
  function elevAt(sv) {
    if (sv <= S_MIN) return elevT[0] - (sv - S_MIN) * Math.tan(gradeT[0]);
    if (sv >= S_MAX) return elevT[N - 1] - (sv - S_MAX) * Math.tan(gradeT[N - 1]);
    const f = (sv - S_MIN) / DS;
    const i = Math.min(Math.floor(f), N - 2), t = f - i;
    const y0 = elevT[i], y1 = elevT[i + 1];
    const m0 = -Math.tan(gradeT[i]) * DS, m1 = -Math.tan(gradeT[i + 1]) * DS;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
  }
  function cxAt(sv) {
    if (sv <= S_MIN) return cxT[0];
    if (sv >= S_MAX) return cxT[N - 1];
    const f = (sv - S_MIN) / DS;
    const i = Math.min(Math.floor(f), N - 2), t = f - i;
    const y0 = cxT[i], y1 = cxT[i + 1];
    const m0 = Math.tan(headT[i]) * DS, m1 = Math.tan(headT[i + 1]) * DS;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
  }

  // Jump lanes were designed as absolute surfaces; store them as height above
  // the finished slope so they sit exactly where they were designed.
  for (const k of features) {
    if (k.type !== 'kicker') continue;
    const e0 = elevAt(k.sRef) - k.yRef;
    const g = new Float32Array(k.Y.length);
    for (let j = 0; j < g.length; j++) g[j] = Math.max(0, k.Y[j] - (elevAt(k.y0 + j * DS) - e0));
    k.g = g; k.Y = null;
  }

  // ------------------------------------------------------- run-side features
  for (const sec of sections) {
    if (sec.kind !== 'cruise' && sec.kind !== 'steep') continue;
    const len = sec.s1 - sec.s0;
    // a crest of curvature k throws you off above v = sqrt(g / k): keep that
    // above the fastest straight-line speed here, so rollers pump and only
    // launch when you pop them yourself
    const v = Math.max(8, sec.v0 || 0, sec.v1 || 0) + 1;
    if (sec.kind === 'cruise' && len > 90 && rng.chance(0.65)) {
      const lam = rng.range(14, 22), n = rng.int(3, 5);
      const A = Math.min(rng.range(0.5, 1.1), 0.8 * G * lam * lam / (2 * Math.PI * Math.PI * v * v));
      const s0 = sec.s0 + rng.range(25, Math.max(26, len - n * lam - 20));
      if (A > 0.25 && s0 + n * lam < sec.s1 - 10) features.push({ type: 'rollers', s0, s1: s0 + n * lam, lam, A });
    }
    const nh = rng.int(0, 3);
    for (let i = 0; i < nh; i++) {
      const sc = sec.s0 + rng.range(20, len - 20);
      const L = rng.range(8, 12);
      const H = Math.min(rng.range(0.9, 1.6), 0.4 * G * L * L / (v * v));
      if (H > 0.4) features.push({ type: 'sidehit', s0: sc - 2.6 * L, s1: sc + 2.6 * L, sc, L, side: rng.chance(0.5) ? -1 : 1, H });
    }
  }

  // Rail/box entry ramps are snow features too: ride up, slide on.
  for (const j of jibSpecs) {
    j.rampLen = 3.6 + j.h0 * 2.6;
    features.push({ type: 'jibramp', s0: j.s0 - j.rampLen - 0.5, s1: j.s0 + 1.41, jib: j });
  }

  // bucket features by s for fast height queries
  const BUCKET = 8;
  const bucketBase = Math.floor(S_MIN / BUCKET);
  const buckets = [];
  for (const f of features) {
    for (let b = Math.floor(f.s0 / BUCKET); b <= Math.floor(f.s1 / BUCKET); b++) {
      const k = b - bucketBase;
      (buckets[k] || (buckets[k] = [])).push(f);
    }
  }

  // --------------------------------------------------------- height field
  const rc = { s: 0, d: 0, u: 0, w: 1, head: 0 };
  function runCoords(x, z, out = rc) {
    const sv = z;
    const head = interp(headT, sv);
    out.s = sv;
    out.head = head;
    out.w = interp(wT, sv);
    out.d = (x - cxAt(sv)) * Math.cos(head);
    out.u = out.d / out.w;
    return out;
  }

  function featureHeight(f, sv, d, u, w) {
    switch (f.type) {
      case 'kicker': {
        const fi = (sv - f.y0) / DS;
        if (fi < 0 || fi >= f.g.length - 1) return 0;
        const i = Math.floor(fi), t = fi - i;
        const h = f.g[i] + (f.g[i + 1] - f.g[i]) * t;
        if (h <= 0) return 0;
        // ramp is narrow, the deck and landing are wide; tall parts get long side slopes
        const deck = smoothstep(f.Lr, f.Lr + 3, sv - f.sRamp);
        const half = lerp(f.widthRamp / 2, f.widthDeck / 2, deck) + 1.6 * smoothstep(f.sK, f.sK + 12, sv);
        const side = lerp(1.2 + h * 0.9, 2.6 + h * 1.6, deck);
        return h * (1 - smoothstep(half, half + side, Math.abs(d - f.d)));
      }
      case 'rollers': {
        if (sv < f.s0 || sv > f.s1) return 0;
        const ph = Math.sin(Math.PI * (sv - f.s0) / f.lam);
        return f.A * ph * ph * (1 - smoothstep(0.62, 0.95, Math.abs(u)));
      }
      case 'sidehit': {
        const du = (u - f.side * 0.93) * w / 3.2, ds = (sv - f.sc) / f.L;
        const r2 = du * du + ds * ds;
        return r2 > 9 ? 0 : f.H * Math.exp(-r2);
      }
      case 'jibramp': {
        const j = f.jib;
        const q = d - j.d;
        const t = sv - (j.s0 - j.rampLen);
        if (t < -0.5 || sv > j.s0 + 1.4) return 0;
        // up to the bar, then tucked away underneath it (no wall if you miss)
        const h = (j.h0 - 0.03) * smoothstep(-0.5, j.rampLen, t) * (1 - smoothstep(j.s0, j.s0 + 1.4, sv));
        const flat = Math.max(0.7, j.width / 2 + 0.35);
        return h * (1 - smoothstep(flat, flat + 1.2, Math.abs(q)));
      }
    }
    return 0;
  }

  let skipJibRamps = false;
  function heightAt(x, z) {
    runCoords(x, z, rc);
    const sv = rc.s, d = rc.d, u = rc.u, w = rc.w;
    let h = elevAt(sv);
    const au = Math.abs(u);
    const k = interp(bowlT, sv);
    if (au <= 1) h += k * w * u * u;
    else {
      const e = au - 1;
      const wall = interp(wallT, sv) * (1 + 0.35 * noise.simplex2(x / 40, z / 40));
      h += k * w * (1 + 2 * e) + wall * smoothstep(0, 0.75, e) + e * w * 0.2;
    }
    const off = smoothstep(0.98, 1.7, au);
    h += noise.fbm(x / 60, z / 60, 3) * (0.22 + 3.6 * off);
    if (off > 0) h += off * 0.9 * noise.simplex2(x / 9, z / 9);
    const ad = Math.abs(d);
    if (ad > 60) {
      const far = smoothstep(60, 220, ad);
      h += far * ((ad - 60) * 0.42 + noise.ridged(x / 190, z / 190, 4) * 70);
    }
    const list = buckets[Math.floor(sv / BUCKET) - bucketBase];
    if (list) {
      // jump lanes overlap at their edges: the taller one wins
      let hk = 0;
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (skipJibRamps && f.type === 'jibramp') continue;
        const v = featureHeight(f, sv, d, u, w);
        if (f.type === 'kicker') { if (v > hk) hk = v; } else h += v;
      }
      h += hk;
    }
    return h;
  }

  // Height that park features and bumps add on top of the bare slope
  // (the renderer draws contour lines on it so jumps read clearly).
  function featureHeightAt(x, z) {
    runCoords(x, z, rc);
    const list = buckets[Math.floor(rc.s / BUCKET) - bucketBase];
    let h = 0, hk = 0;
    if (list) for (let i = 0; i < list.length; i++) {
      const v = featureHeight(list[i], rc.s, rc.d, rc.u, rc.w);
      if (list[i].type === 'kicker') hk = Math.max(hk, v); else h += v;
    }
    return h + hk;
  }

  function normalAt(x, z, out) {
    const e = 0.18;
    const hx = heightAt(x + e, z) - heightAt(x - e, z);
    const hz = heightAt(x, z + e) - heightAt(x, z - e);
    out.x = -hx; out.y = 2 * e; out.z = -hz;
    const l = Math.hypot(out.x, out.y, out.z);
    out.x /= l; out.y /= l; out.z /= l;
    return out;
  }

  // ------------------------------------------------------------ jibs
  // Each jib is a polyline: straight bars joined at kinks. Heights come from
  // the bare slope (no entry ramp) plus the clearance its shape calls for.
  skipJibRamps = true;
  const grindables = jibSpecs.map((j, id) => {
    const P = (sv, c) => { const x = cxAt(sv) + j.d / Math.cos(interp(headT, sv)); return { x, y: heightAt(x, sv) + c, z: sv }; };
    let sv = j.s0, c = j.h0;
    const pts = [P(sv, c)];
    for (const [len, dd] of j.parts) {
      c -= len * (Math.tan(j.gg + dd * DEG) - Math.tan(j.gg));
      sv += len;
      pts.push(P(sv, c));
    }
    const segLen = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const L = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y, pts[i + 1].z - pts[i].z);
      segLen.push(L); total += L;
    }
    return { id, kind: j.grind, look: j.look, type: j.type, pts, segLen, len: total, a: pts[0], b: pts[pts.length - 1], h: j.h0, width: j.width };
  });
  skipJibRamps = false;

  // ------------------------------------------------------------ trees + rocks
  const TREE_CELL = 6.5;
  const treeSeed = seed ^ 0x2a5d;
  function treesInRect(x0, z0, x1, z1, out = []) {
    const i0 = Math.floor(x0 / TREE_CELL), i1 = Math.floor(x1 / TREE_CELL);
    const j0 = Math.floor(z0 / TREE_CELL), j1 = Math.floor(z1 / TREE_CELL);
    const tc = { s: 0, d: 0, u: 0, w: 1, head: 0 };
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const r = hash2(i, j, treeSeed);
        const x = (i + 0.12 + 0.76 * hash2(i, j, treeSeed + 1)) * TREE_CELL;
        const z = (j + 0.12 + 0.76 * hash2(i, j, treeSeed + 2)) * TREE_CELL;
        if (z < S_MIN + 30 || z > S_MAX - 30) continue;
        runCoords(x, z, tc);
        const au = Math.abs(tc.u);
        const gl = interp(gladeT, z);
        const inner = 1.18 - 0.46 * gl;
        if (au < inner) continue;
        if (z < startS + 25 && z > startS - 30 && Math.abs(tc.d) < tc.w * 1.5) continue; // keep the start hut clear
        const clump = 0.5 + 0.5 * noise.simplex2(x / 48 + 9, z / 48 - 4);
        const far = Math.abs(tc.d) > 150 ? 1 - smoothstep(150, 230, Math.abs(tc.d)) : 1;
        let density = smoothstep(1.18, 1.75, au) * (0.25 + 0.7 * clump) * far;
        if (au < 1.18) density = Math.max(density, gl * 0.4 * (0.35 + 0.65 * clump) * smoothstep(inner, inner + 0.1, au));
        if (r > density) continue;
        const kind = hash2(i, j, treeSeed + 3);
        if (kind < 0.07) {
          out.push({ type: 'rock', x, z, y: heightAt(x, z), r: 0.8 + 1.6 * hash2(i, j, treeSeed + 4), seed: hash2(i, j, treeSeed + 5) });
        } else {
          const hgt = 5 + 9 * hash2(i, j, treeSeed + 4) * (0.6 + 0.4 * clump);
          out.push({ type: 'tree', x, z, y: heightAt(x, z), h: hgt, r: hgt * (0.2 + 0.07 * hash2(i, j, treeSeed + 6)), trunk: 0.18 + hgt * 0.022, seed: hash2(i, j, treeSeed + 5) });
        }
      }
    }
    return out;
  }

  // per-cell cache so collision queries at 120 Hz stay cheap
  const treeCache = new Map();
  function cachedTrees(x0, z0, x1, z1, out = []) {
    const i0 = Math.floor(x0 / TREE_CELL), i1 = Math.floor(x1 / TREE_CELL);
    const j0 = Math.floor(z0 / TREE_CELL), j1 = Math.floor(z1 / TREE_CELL);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 64) return treesInRect(x0, z0, x1, z1, out);
    if (treeCache.size > 30000) treeCache.clear();
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = i * 100003 + j;
      let list = treeCache.get(key);
      if (!list) {
        list = treesInRect(i * TREE_CELL + 0.01, j * TREE_CELL + 0.01, i * TREE_CELL + TREE_CELL - 0.01, j * TREE_CELL + TREE_CELL - 0.01, []);
        treeCache.set(key, list);
      }
      for (const t of list) out.push(t);
    }
    return out;
  }

  // --------------------------------------------------------- checkpoints
  const kickers = features.filter((f) => f.type === 'kicker');
  const inKickerZone = (sv, pad = 0) => kickers.some((k) => sv > k.sRamp - 14 - pad && sv < k.sLand1 + 18 + pad);
  function safeS(sv) {
    let out = clamp(sv, startS, finishS);
    for (let guard = 0; guard < 8 && inKickerZone(out); guard++) {
      const k = kickers.find((kk) => out > kk.sRamp - 14 && out < kk.sLand1 + 18);
      out = k.sRamp - 16;
    }
    return out;
  }
  const checkpoints = [{ s: startS, i: 0 }];
  for (let cs = startS + 300; cs < finishS - 120; cs += 300) {
    const sc = safeS(cs);
    if (sc - checkpoints[checkpoints.length - 1].s > 150) checkpoints.push({ s: sc, i: checkpoints.length });
  }

  // straight-line speed estimate along the run (used for respawn speed + bots)
  const vEstT = new Float32Array(N);
  {
    let v2 = 0.5;
    const iStart = Math.max(0, Math.floor((startS - S_MIN) / DS));
    for (let i = iStart; i < N; i++) {
      const g = gradeT[i];
      v2 += DS * (2 * G * (Math.sin(g) - SNOW.muGroomed * Math.cos(g)) - dragK * v2);
      if (v2 < 0.5) v2 = 0.5;
      vEstT[i] = Math.sqrt(v2);
    }
  }
  const speedAtS = (sv) => interp(vEstT, sv);

  function runPoint(sv, d = 0) {
    const head = interp(headT, sv);
    const x = cxAt(sv) + d / Math.cos(head);
    return { x, y: heightAt(x, sv), z: sv, heading: head };
  }

  return {
    code, seed, name,
    startS, finishS, length: finishS - startS, sMin: S_MIN, sMax: S_MAX,
    segments: segs, sections, features, kickers, grindables, checkpoints,
    heightAt, normalAt, featureHeightAt, runCoords: (x, z, out) => runCoords(x, z, out || { s: 0, d: 0, u: 0, w: 1, head: 0 }),
    elevAt, centerX: cxAt, headingAt: (sv) => interp(headT, sv), halfWidthAt: (sv) => interp(wT, sv),
    gradeAtS: (sv) => interp(gradeT, sv),
    isGroomed: (x, z) => Math.abs(runCoords(x, z, rc).u) < 1.04 - 0.3 * interp(gladeT, z),
    gladeAt: (sv) => interp(gladeT, sv),
    ledges: sections.filter((x) => x.kind === 'ledge'),
    treesInRect: cachedTrees, runPoint, safeS, inKickerZone, speedAtS,
    noise,
  };
}
