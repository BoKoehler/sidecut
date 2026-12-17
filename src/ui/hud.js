// In-run overlay: time, points, speed, a pencil progress line with everyone
// on it, trick stamps, the combo meter and the party sticky note.
import { h, svg, path, rng, keycap } from './paper.js';
import { JACKETS } from '../render/palette.js';
import { fmtTime, fmtPts } from './menus.js';

export class Hud {
  constructor(root) {
    this.el = h('div', { class: 'hud hidden' });
    root.appendChild(this.el);
    this.timer = h('div', { class: 'timer inked' }, '0:00.0', h('small', {}, ''));
    this.score = h('div', { class: 'score inked' }, '');
    this.speedNum = h('span', {}, '0');
    this.speedBar = h('span', { class: 'bar' });
    // speed check: the takeoff window of the jump you're lined up for, drawn on the bar
    this.win = h('span', { class: 'win hidden' });
    this.speed = h('div', { class: 'speed inked' }, this.speedNum, h('small', {}, 'km/h'), this.speedBar, this.win);
    this.jumpLbl = h('div', { class: 'jumplbl inked hidden' });
    this.progress = h('div', { class: 'progress' });
    this.feed = h('div', { class: 'feed' });
    this.combo = h('div', { class: 'combo inked hidden' }, h('span', {}), h('span', { class: 'meter' }));
    this.roster = h('div', { class: 'roster-hud hidden' });
    this.toastEl = h('div', { class: 'toast' });
    this.big = h('div', { class: 'big-msg inked hidden' });
    this.helper = h('div', { class: 'helper inked hidden' });
    this.net = h('div', { class: 'netbadge' });
    // grind balance: a pencil arc with a needle, red at both ends
    this.bal = h('div', { class: 'balance hidden' });
    const bs = svg(160, 70);
    const r = rng(777);
    let arc = '';
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI * (1.1 + 0.8 * i / 16), rr = 62 + (r() - 0.5) * 2.5;
      arc += `${i ? ' L' : 'M'}${(80 + Math.cos(a) * rr).toFixed(1)} ${(70 + Math.sin(a) * rr).toFixed(1)}`;
    }
    bs.appendChild(path(arc, 'arc'));
    bs.appendChild(path('M17 52 L31 40 M143 52 L129 40', 'ends'));
    this.needle = path('M80 68 L80 14', 'needle');
    bs.appendChild(this.needle);
    this.bal.append(bs, h('div', { class: 'lbl' }, 'balance · A / D'));
    this.el.append(this.bal);
    this.el.append(this.timer, this.score, this.speed, this.progress, this.feed, this.combo, this.roster, this.toastEl, this.big, this.helper, this.net, this.jumpLbl);
    this.stamps = [];
    this.course = null;
    this.lastText = {};
    this.rnd = rng(12345);
  }

  show(v) { this.el.classList.toggle('hidden', !v); }

  setCourse(course) {
    this.course = course;
    const W = 560, H = 40;
    const s = svg(W, H);
    const r = rng(course.seed);
    const pts = [];
    for (let i = 0; i <= 20; i++) pts.push([10 + (W - 20) * i / 20, 22 + (r() - 0.5) * 3]);
    const d = 'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join(' L');
    s.appendChild(path(d, 'track'));
    s.appendChild(path(d, 'track2'));
    this.donePath = path('', 'done');
    s.appendChild(this.donePath);
    this.trackPts = pts;
    const xOf = (sv) => 10 + (W - 20) * Math.max(0, Math.min(1, (sv - course.startS) / (course.finishS - course.startS)));
    this.xOf = xOf;
    for (const k of course.kickers) {
      const x = xOf(k.sRamp + k.Lr);
      s.appendChild(path(`M${x - 6} 24 L${x + 5} 24 L${x + 5} 15 Z`, 'kick'));
    }
    for (const g of course.grindables) {
      const x = xOf(g.a.z);
      s.appendChild(path(`M${x - 6} 19 L${x + 6} 19`, 'done'));
    }
    const fx = xOf(course.finishS);
    s.appendChild(path(`M${fx} 24 L${fx} 4`, 'done'));
    s.appendChild(path(`M${fx} 4 L${fx + 14} 8 L${fx} 13 Z`, 'flag'));
    this.riderLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    s.appendChild(this.riderLayer);
    this.progress.innerHTML = '';
    this.progress.appendChild(s);
    this.dots = new Map();
  }

  yAt(x) {
    const p = this.trackPts;
    const i = Math.max(0, Math.min(p.length - 2, Math.floor((x - 10) / (540 / 20))));
    const t = (x - p[i][0]) / (p[i + 1][0] - p[i][0]);
    return p[i][1] + (p[i + 1][1] - p[i][1]) * Math.max(0, Math.min(1, t));
  }

  set(key, el, text) { if (this.lastText[key] !== text) { this.lastText[key] = text; el.textContent = text; } }

  // state: { run, speed, tracker, avatars, best, party, grind }
  update(dt, st) {
    const run = st.run;
    // grind balance needle (balance > 0 leans to the rider's screen-left)
    const grinding = st.grind != null;
    this.bal.classList.toggle('hidden', !grinding);
    if (grinding) {
      const b = Math.max(-1.2, Math.min(1.2, st.grind));
      this.needle.setAttribute('transform', `rotate(${(-b * 52).toFixed(1)} 80 68)`);
      this.bal.classList.toggle('warn', Math.abs(b) > 0.8);
    }
    const t = run && run.started ? run.t : 0;
    this.set('timer', this.timer.firstChild, fmtTime(t));
    const bestTxt = st.best && st.best.time != null ? `best ${fmtTime(st.best.time)}` : '';
    this.set('best', this.timer.lastChild, run && run.finished ? 'finished!' : bestTxt);
    const tr = st.tracker;
    this.set('score', this.score, tr ? `${fmtPts(tr.score)} pts` : '');
    const kmh = Math.round(st.speed * 3.6);
    this.set('speed', this.speedNum, String(kmh));
    this.speedBar.style.width = `${Math.min(220, kmh * 2.4)}px`;
    // speed check for the jump ahead in your lane
    const j = st.jump;
    this.win.classList.toggle('hidden', !j);
    this.jumpLbl.classList.toggle('hidden', !j);
    if (j) {
      const lo = Math.round(j.lo * 3.6), hi = Math.round(j.hi * 3.6);
      this.win.style.left = `${lo * 2.4}px`;
      this.win.style.width = `${Math.max(8, (hi - lo) * 2.4)}px`;
      const state = kmh > hi ? 'fast' : kmh < lo ? 'slow' : 'good';
      const word = state === 'fast' ? 'check your speed' : state === 'slow' ? 'more speed' : 'good speed';
      this.set('jump', this.jumpLbl, `${j.name} jump · ${word}`);
      if (this.jumpLbl.dataset.state !== state) { this.jumpLbl.dataset.state = state; this.win.dataset.state = state; }
    }

    // combo
    if (tr && tr.combo && tr.combo.tricks.length) {
      this.combo.classList.remove('hidden');
      const c = tr.combo;
      this.set('combo', this.combo.firstChild, c.mult > 1 ? `${fmtPts(c.points)} × ${c.mult}` : fmtPts(c.points));
      const frac = tr.window > 90 ? 1 : Math.max(0, tr.window / 2.2);
      this.combo.lastChild.style.width = `${Math.round(frac * 160)}px`;
    } else this.combo.classList.add('hidden');

    // stamps from the trick feed
    if (tr) {
      for (const f of tr.feed) {
        if (f._shown) continue;
        f._shown = true;
        this.stamp(f.text, f.points, f.kind);
      }
    }
    this.ageStamps(dt);

    // progress dots
    if (this.course && st.avatars) {
      const seen = new Set();
      for (const a of st.avatars) {
        let dot = this.dots.get(a.id);
        if (!dot) {
          dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('r', a.local ? 7 : 5);
          dot.setAttribute('class', 'rider');
          dot.setAttribute('fill', JACKETS[a.color % 8].jacket);
          this.riderLayer.appendChild(dot);
          this.dots.set(a.id, dot);
        }
        seen.add(a.id);
        const x = this.xOf(a.s);
        dot.setAttribute('cx', x.toFixed(1));
        dot.setAttribute('cy', (this.yAt(x) - (a.local ? 0 : 0)).toFixed(1));
        if (a.local) {
          this.riderLayer.appendChild(dot);   // keep yourself on top
          const pts = this.trackPts.filter((p) => p[0] <= x);
          pts.push([x, this.yAt(x)]);
          this.donePath.setAttribute('d', 'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join(' L'));
        }
      }
      for (const [id, dot] of this.dots) if (!seen.has(id)) { dot.remove(); this.dots.delete(id); }
    }

    // party sticky note
    if (st.party && st.party.length > 1) {
      this.roster.classList.remove('hidden');
      const key = st.party.map((m) => `${m.name}|${m.color}|${m.status}`).join(';');
      if (key !== this.lastText.roster) {
        this.lastText.roster = key;
        this.roster.innerHTML = '';
        this.roster.appendChild(h('div', { class: 'ttl' }, st.partyCode ? `party ${st.partyCode}` : 'on the hill'));
        for (const m of st.party) this.roster.appendChild(h('div', { class: 'r' }, h('span', { class: 'dot', style: { '--c': JACKETS[m.color % 8].jacket } }), m.name, h('span', { class: 'st' }, m.status)));
      }
    } else this.roster.classList.add('hidden');
  }

  stamp(text, points, kind = 'trick', friend = false) {
    const r = this.rnd;
    const el = h('div', { class: `stamp ${kind}${points >= 900 && kind !== 'bank' ? ' big' : ''}${friend ? ' friend' : ''}`, style: { '--r': `${((r() - 0.5) * 9).toFixed(1)}deg`, left: `${((r() - 0.5) * 60).toFixed(0)}px` } },
      h('span', {}, text), points ? h('span', { class: 'pts' }, (points > 0 ? '+' : '') + fmtPts(points)) : null);
    this.feed.appendChild(el);
    this.stamps.unshift({ el, t: 0 });
    // newest at the bottom, older ones shrink and climb; three at most
    this.stamps.forEach((s, i) => { s.el.style.bottom = `${i * 40}px`; s.el.classList.toggle('old', i > 0); });
    if (this.onStamp) this.onStamp(kind);
  }

  ageStamps(dt) {
    for (const s of this.stamps) {
      s.t += dt;
      if (s.t > 2.6 && !s.fading) { s.fading = true; s.el.style.opacity = '0'; }
    }
    while (this.stamps.length && (this.stamps[this.stamps.length - 1].t > 3.2 || this.stamps.length > 3)) {
      const s = this.stamps.pop(); s.el.remove();
    }
  }

  clearStamps() { for (const s of this.stamps) s.el.remove(); this.stamps = []; }

  toast(text) {
    const el = h('div', { style: { '--r': `${((this.rnd() - 0.5) * 5).toFixed(1)}deg` } }, text);
    this.toastEl.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; }, 3600);
    setTimeout(() => el.remove(), 4200);
  }

  message(text, small = '', pop = true) {
    if (!text) { this.big.classList.add('hidden'); return; }
    this.big.classList.remove('hidden');
    this.big.innerHTML = '';
    this.big.append(text);
    if (small) this.big.appendChild(h('small', {}, small));
    this.big.classList.remove('pop');
    if (pop) { void this.big.offsetWidth; this.big.classList.add('pop'); }
  }

  hint(parts) {
    if (!parts) { this.helper.classList.add('hidden'); return; }
    this.helper.classList.remove('hidden');
    this.helper.innerHTML = '';
    for (const p of parts) this.helper.appendChild(p.key ? keycap(p.key, p.key.length * 7, p.key.length > 2) : h('span', {}, p));
  }

  setNet(text) { this.set('net', this.net, text || ''); }
}
