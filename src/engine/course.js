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
const RUNOUT_BLEND = 11;
export const V_DESIGN_MAX = 15.5; // fastest arrival a park landing is shaped for (m/s)    // half-length of a landing's bottom transition (m)
const S_MIN = -200;

const WORDS_A = ['OWL', 'FOX', 'ELK', 'LYNX', 'HARE', 'MOOSE', 'BEAR', 'WREN', 'PIKA', 'YETI', 'CROW', 'MINK', 'NEWT', 'VOLE', 'TERN', 'KITE'];
const NAME_ADJ = ['Lower', 'Upper', 'Lost', 'Sleepy', 'Crooked', 'Lazy', 'Wild', 'Hidden', 'Old', 'Sunny', 'Windy', 'Quiet', 'Big', 'Little', 'Second', 'Far'];
const NAME_NOUN = ['Pine', 'Fox', 'Owl', 'Elk', 'Marmot', 'Raven', 'Moose', 'Hare', 'Lynx', 'Spruce', 'Bear', 'Ptarmigan', 'Larch', 'Juniper', 'Badger', 'Wolverine'];
const NAME_PLACE = ['Chute', 'Bowl', 'Glade', 'Gully', 'Ridge', 'Run', 'Hollow', 'Basin', 'Line', 'Trail', 'Draw', 'Cirque'];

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
  const advanceSpeed = (st, len, grade) => {
    for (let i = 0; i < len; i += 1) {
      const step = Math.min(1, len - i);
      st.v2 += step * (2 * G * (Math.sin(grade) - SNOW.muGroomed * Math.cos(grade)) - dragK * st.v2);
      if (st.v2 < 0.5) st.v2 = 0.5;
    }
  };

  add(150, 27, 0, 'top');              // the peak behind the start hut
  add(50, 7, 14, 'start');              // start deck (s = 0 at its end)
  const startS = s - 8;
  add(40, 13, 10, 'start');            // the drop: short and steep so the run gets going
  advanceSpeed(sim, 40, 13 * DEG);

  const length = rng.int(1500, 1950);
  const sections = [];
  let parks = 0;
  let last = 'start';
  while (s < length - 170) {
    const remaining = length - s;
    let kind;
    if (remaining > 380 && s > 160 && last === 'cruise' && (rng.chance(0.45) || (parks === 0 && s > 420) || (parks < 2 && remaining < 700))) kind = 'mellow';
    else if (last === 'steep') kind = 'cruise';
    else kind = rng.chance(0.42) ? 'steep' : 'cruise';

    if (kind === 'cruise') {
      const len = rng.int(110, 190), gr = rng.range(13, 17.5);
      const seg = add(len, gr, rng.range(16, 24), 'cruise');
      advanceSpeed(sim, len, gr * DEG);
      sections.push(seg);
    } else if (kind === 'steep') {
      const len = rng.int(70, 120), gr = rng.range(19, 24);
      const seg = add(len, gr, rng.range(18, 24), 'steep');
      advanceSpeed(sim, len, gr * DEG);
      sections.push(seg);
    } else {
      parks++;
      buildPark();
      kind = 'park';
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

  function buildPark() {
    const nKickers = rng.int(2, 3);
    const vTarget = rng.range(11.5, 14.5);
    const parkStart = s;
    // lead-in that bleeds off speed from whatever came before
    const leadLa = 50, leadGa = 4.5 * DEG;
    const lead = chooseSlowdown([100, 140, 180, 220, 260, 300], [3, 3.5, 4, 4.5, 5, 6, 7], leadLa, leadGa, vTarget);
    add(lead.len, lead.grade, 18, 'mellow');
    advanceSpeed(sim, lead.len, lead.grade * DEG);
    for (let k = 0; k < nKickers; k++) {
      const ga = rng.range(4, 5.5) * DEG;
      const H = rng.range(1.0, 1.7);                 // lip height above the approach
      const takeoff = rng.range(13, 18) * DEG;       // lip angle above horizontal
      const rel = takeoff + ga;
      const R = H / (1 - Math.cos(rel));             // circular transition radius
      const Lr = R * Math.sin(rel);                  // ramp length along s
      const Hd = H - 0.28;                           // deck sits just under the lip
      let La = rng.int(44, 58);
      let design = null;
      for (let it = 0; it < 3; it++) {
        const st = { v2: sim.v2 };
        advanceSpeed(st, La, ga);
        design = designJump(Math.sqrt(st.v2), { H, Hd, takeoff, ga, Lr });
        const need = Lr + 0.5 + design.T + 22;
        if (La >= need) break;
        La = Math.ceil(need);
      }
      const approach = add(La, ga / DEG, k === 0 ? 12 : 10, 'approach');
      advanceSpeed(sim, La, ga);
      const sK = s;                                  // knuckle: deck ends, landing starts
      const sLip = sK - design.T - 0.5;
      const sRamp = sLip - Lr;
      const d0 = rng.range(-2.5, 2.5);
      const kicker = {
        type: 'kicker', s0: sRamp - 1, s1: sK + design.Ldrop + 2, sRamp, sLip, sK,
        sLand1: sK + design.Ldrop, d: d0, H, Hd, R, Lr, takeoff, ga,
        widthRamp: rng.range(4.6, 6.0), widthDeck: rng.range(9, 11), Ldrop: design.Ldrop,
        vHi: design.vHi, vLo: design.vLo, vSweet: design.vSweet, vRaw: design.vRaw, index: k,
      };
      features.push(kicker);
      const drop = add(design.Ldrop, design.gradeArr[0] / DEG, 1.4, 'drop', { kicker, gradeArr: design.gradeArr, gradeStep: design.gradeStep });
      drop.gEnd = design.gradeArr[design.gradeArr.length - 1];
      for (let i = 0; i < design.gradeArr.length; i++) advanceSpeed(sim, design.gradeStep, design.gradeArr[i]);
      // run-out: a bench that scrubs the landing's extra speed
      const last = k === nKickers - 1;
      const ro = chooseSlowdown([26, 34, 42, 52, 64, 76, 92, 110], [2.5, 3, 3.5, 4, 5], last ? 30 : 50, last ? 12 * DEG : 4.75 * DEG, last ? 16 : vTarget);
      add(ro.len, ro.grade, RUNOUT_BLEND, 'runout', { kicker });
      advanceSpeed(sim, ro.len, ro.grade * DEG);

      // a jib (box or rail) in a side lane of this approach
      if (La >= 40 && rng.chance(0.85)) {
        const side = rng.chance(0.5) ? -1 : 1;
        const isRail = rng.chance(0.4);
        const jl = rng.range(7, 11);
        const j0 = approach.s0 + rng.range(12, 16);
        const j1 = Math.min(j0 + jl, sK - 8);
        if (j1 - j0 >= 6) jibSpecs.push({ kind: isRail ? 'rail' : 'box', s0: j0, s1: j1, side, h: isRail ? rng.range(0.5, 0.65) : rng.range(0.4, 0.55) });
      }
    }
    sections.push({ s0: parkStart, s1: s, kind: 'park' });
  }

  // Size a tabletop for the arrival speeds this approach can produce, with a
  // constant-equivalent-fall-height landing (Petrone, Cognolato, McNeil &
  // Hubbard 2017): march down from the knuckle, choosing at each point the
  // slope that gives the rider who lands there the same impact as everyone.
  function designJump(vApp, { H, Hd, takeoff, ga, Lr }) {
    const rise = H - Lr * Math.tan(ga);
    const vRaw = Math.sqrt(Math.max(4, vApp * vApp - 2 * G * rise)) * 1.03 + 0.4;
    const vHi = Math.min(V_DESIGN_MAX, vRaw);
    const vLo = Math.max(6.5, vHi * 0.5);
    const ct = Math.cos(takeoff), sn = Math.sin(takeoff), tn = Math.tan(takeoff);
    const deckY = (x) => -(H - Hd) - x * Math.tan(ga);
    // where a slow, no-pop rider comes down on the deck
    let vy = vLo * sn, x = 0, y = 0;
    for (let i = 0; i < 4000; i++) { x += vLo * ct * 0.005; vy -= G * 0.005; y += vy * 0.005; if (x > 0.6 && y <= deckY(x)) break; }
    const T = clamp(x * 0.8 - 0.5, 3, 10);
    const xK = 0.5 + T, yK = deckY(xK);
    const hTarget = 0.75;                          // design EFH (m), well under 1.5
    const vn = Math.sqrt(2 * G * hTarget);
    const dx = 0.25;
    const land = [yK];
    let lx = xK, ly = yK, phi = ga;
    let vSweet = vLo;
    for (let i = 0; i < 400; i++) {
      // speed whose no-pop trajectory passes through (lx, ly)
      const denom = 2 * ct * ct * (lx * tn - ly);
      const v = Math.sqrt(G * lx * lx / Math.max(denom, 1e-6));
      if (i > 8 && v > Math.max(vHi, Math.min(vRaw, 17)) + 0.6) break;   // cover rare overshoots too
      if (i === Math.round(3 / dx)) vSweet = v;
      const vx = v * ct, vyl = v * sn - G * lx / vx;
      const V = Math.hypot(vx, vyl), psi = Math.atan2(-vyl, vx);
      const target = clamp(psi - Math.asin(Math.min(1, vn / V)), ga + 1.5 * DEG, 40 * DEG);
      phi += clamp(target - phi, -1.2 * DEG, 1.2 * DEG);   // keep the surface smooth
      ly -= Math.tan(phi) * dx; lx += dx; land.push(ly);
    }
    // a full pop at the top speed flies further than the no-pop design rider:
    // keep the landing going (at its final pitch) until that rider is down too
    {
      const pop = 2.6;
      let fx = 0, fy = 0, fvx = vHi * ct - pop * sn, fvy = vHi * sn + pop * ct;
      const surf = (x) => (x < xK ? deckY(x) : land[Math.min(land.length - 1, Math.floor((x - xK) / dx))] - Math.max(0, x - (xK + (land.length - 1) * dx)) * Math.tan(phi));
      for (let i = 0; i < 4000; i++) { fx += fvx * 0.005; fvy -= G * 0.005; fy += fvy * 0.005; if (fx > 0.6 && fy <= surf(fx)) break; }
      const need = fx - xK + 4;
      while ((land.length - 1) * dx < need) { ly -= Math.tan(phi) * dx; land.push(ly); }
    }
    // margin, plus room for the bottom transition (the run-out blends in over
    // RUNOUT_BLEND metres) so nobody lands on the flattening curve
    for (let i = 0; i < (3 + RUNOUT_BLEND) / dx; i++) { ly -= Math.tan(phi) * dx; land.push(ly); }
    const Ldrop = (land.length - 1) * dx;
    // the deck's extra height (Hd) fades out along the landing; the slope's own
    // profile supplies the rest
    const fade = (u) => Hd * (1 - (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI)));
    const gradeArr = new Float32Array(land.length - 1);
    for (let i = 0; i < gradeArr.length; i++) {
      const b0 = land[i] - fade(i / (land.length - 1)), b1 = land[i + 1] - fade((i + 1) / (land.length - 1));
      gradeArr[i] = Math.atan((b0 - b1) / dx);
    }
    return { T, Ldrop, gradeArr, gradeStep: dx, vHi, vLo, vSweet, vRaw };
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
    return k === 'approach' || k === 'drop' || k === 'runout' ? 0 : 1;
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
  const headT = new Float32Array(N), cxT = new Float64Array(N), wT = new Float32Array(N), bowlT = new Float32Array(N), wallT = new Float32Array(N);
  const phase = rng.range(0, 500);
  for (let i = 0; i < N; i++) {
    const sv = S_MIN + i * DS;
    const startCalm = smoothstep(startS + 10, startS + 90, sv) * (1 - smoothstep(finishS - 10, finishS + 30, sv) * 0.7);
    const wander = 0.40 * noise.noise1(sv / 240 + phase) + 0.13 * noise.noise1(sv / 85 + phase * 2.1);
    headT[i] = wander * startCalm * (1 - parkMask[i]);   // park lines run dead straight
    const baseW = lerp(19, 27, parkMask[i]) + 5 * noise.noise1(sv / 130 + 77);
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

  // ------------------------------------------------------- run-side features
  for (const sec of sections) {
    if (sec.kind !== 'cruise' && sec.kind !== 'steep') continue;
    const len = sec.s1 - sec.s0;
    if (sec.kind === 'cruise' && len > 90 && rng.chance(0.65)) {
      const lam = rng.range(11, 16), n = rng.int(3, 5), A = rng.range(0.45, 0.9);
      const s0 = sec.s0 + rng.range(25, Math.max(26, len - n * lam - 20));
      features.push({ type: 'rollers', s0, s1: s0 + n * lam, lam, A });
    }
    const nh = rng.int(0, 3);
    for (let i = 0; i < nh; i++) {
      const sc = sec.s0 + rng.range(20, len - 20);
      features.push({ type: 'sidehit', s0: sc - 12, s1: sc + 12, sc, side: rng.chance(0.5) ? -1 : 1, H: rng.range(0.9, 1.6) });
    }
  }

  // Rail/box entry ramps are snow features too.
  for (const j of jibSpecs) {
    j.type = 'jibramp';
    j.rampLen = 3.6;
    features.push({ type: 'jibramp', s0: j.s0 - j.rampLen - 0.5, s1: j.s0 + 0.01, jib: j });
  }

  // lane offsets for jibs (needed before any height query touches their ramps)
  for (const j of jibSpecs) {
    const wMid = interp(wT, (j.s0 + j.s1) / 2);
    j.d = j.side * clamp(wMid * 0.52, 9, 15);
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
        const q = d - f.d;
        const t = sv - f.sRamp;
        let h = 0;
        if (t < 0) return 0;
        const tLip = f.Lr;
        if (t <= tLip) h = f.R - Math.sqrt(Math.max(0, f.R * f.R - t * t));
        else if (t <= tLip + 0.5) h = lerp(f.H, f.Hd, smoothstep(0, 1, (t - tLip) / 0.5));
        else if (sv <= f.sK) h = f.Hd;
        else if (sv <= f.sLand1) { const x = (sv - f.sK) / (f.sLand1 - f.sK); h = f.Hd * (1 - (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI))); }
        else return 0;
        // ramp is narrow, the deck and landing are wide
        const half = t <= tLip ? f.widthRamp / 2 : lerp(f.widthRamp / 2, f.widthDeck / 2, smoothstep(tLip, tLip + 3, t));
        const sideLen = t <= tLip + 0.5 ? 1.2 + h * 0.9 : 2.6 + h * 1.6;
        return h * (1 - smoothstep(half, half + sideLen, Math.abs(q)));
      }
      case 'rollers': {
        if (sv < f.s0 || sv > f.s1) return 0;
        const ph = Math.sin(Math.PI * (sv - f.s0) / f.lam);
        return f.A * ph * ph * (1 - smoothstep(0.62, 0.95, Math.abs(u)));
      }
      case 'sidehit': {
        const du = (u - f.side * 0.93) * w / 3.2, ds = (sv - f.sc) / 5.5;
        const r2 = du * du + ds * ds;
        return r2 > 9 ? 0 : f.H * Math.exp(-r2);
      }
      case 'jibramp': {
        const j = f.jib;
        const q = d - j.d;
        const t = sv - (j.s0 - j.rampLen);
        if (t < -0.5 || sv > j.s0) return 0;
        const h = (j.h - 0.03) * smoothstep(-0.5, j.rampLen, t);
        return h * (1 - smoothstep(0.7, 1.9, Math.abs(q)));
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
    if (list) for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (skipJibRamps && f.type === 'jibramp') continue;
      h += featureHeight(f, sv, d, u, w);
    }
    return h;
  }

  // Height that park features and bumps add on top of the bare slope
  // (the renderer draws contour lines on it so jumps read clearly).
  function featureHeightAt(x, z) {
    runCoords(x, z, rc);
    const list = buckets[Math.floor(rc.s / BUCKET) - bucketBase];
    let h = 0;
    if (list) for (let i = 0; i < list.length; i++) h += featureHeight(list[i], rc.s, rc.d, rc.u, rc.w);
    return h;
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
  skipJibRamps = true;
  const grindables = jibSpecs.map((j, i) => {
    const xa = cxAt(j.s0) + j.d / Math.cos(interp(headT, j.s0));
    const xb = cxAt(j.s1) + j.d / Math.cos(interp(headT, j.s1));
    // a straight bar, so set its height from the bare slope (no entry ramp)
    const ya = heightAt(xa, j.s0) + j.h;
    const yb = heightAt(xb, j.s1) + j.h;
    return { id: i, kind: j.kind, a: { x: xa, y: ya, z: j.s0 }, b: { x: xb, y: yb, z: j.s1 }, h: j.h, width: j.kind === 'rail' ? 0.07 : 0.5 };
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
        if (au < 1.18) continue;
        if (z < startS + 25 && z > startS - 30 && Math.abs(tc.d) < tc.w * 1.5) continue; // keep the start hut clear
        const clump = 0.5 + 0.5 * noise.simplex2(x / 48 + 9, z / 48 - 4);
        const far = Math.abs(tc.d) > 150 ? 1 - smoothstep(150, 230, Math.abs(tc.d)) : 1;
        const density = smoothstep(1.18, 1.75, au) * (0.25 + 0.7 * clump) * far;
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
    isGroomed: (x, z) => Math.abs(runCoords(x, z, rc).u) < 1.04,
    treesInRect: cachedTrees, runPoint, safeS, inKickerZone, speedAtS,
    noise,
  };
}
