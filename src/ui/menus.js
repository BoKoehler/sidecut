// Title screen, settings, controls, party lobby, pause and results.
// Everything is paper: torn sheets, tape, circled choices, drawn keycaps.
import { h, svg, path, paperize, circleMark, underline, keycap, scribbleLine, seedOf, rng } from './paper.js';
import { JACKETS } from '../render/palette.js';

const DOODLES = {
  solo: 'M5 25 Q17 21 30 14 M7 27 Q18 23 31 16 M4 16 L11 15 M6 11 L13 10 M9 6 L15 6',
  party: 'M2 8 Q17 15 32 7 M6 10 L9 19 L12 12 M15 13 L18 22 L21 13 M24 12 L26 20 L29 10',
  join: 'M4 17 H22 M16 10 L23 17 L16 24 M26 5 Q31 5 31 9 V26 Q31 30 26 30',
  settings: 'M7 28 L9 21 L24 6 Q26 4 28 6 L29 7 Q31 9 29 11 L14 26 Z M9 21 L14 26 M21 9 L26 14',
  help: 'M5 9 Q5 6 8 6 H26 Q29 6 29 9 V24 Q29 27 26 27 H8 Q5 27 5 24 Z M11 14 H23 M11 20 H18',
  back: 'M27 17 H8 M14 10 L7 17 L14 24',
};

function doodle(name, seed) {
  const s = svg(34, 34, 'doodle');
  const r = rng(seed);
  const d = DOODLES[name].replace(/-?\d+(\.\d+)?/g, (n) => (parseFloat(n) + (r() - 0.5) * 1.2).toFixed(1));
  s.appendChild(path(d));
  return s;
}

function item(label, icon, onclick, small) {
  const seed = seedOf(label);
  const b = h('button', { class: 'item', onclick, 'data-sfx': 'click' },
    icon ? doodle(icon, seed) : null,
    h('span', { class: 'lbl' }, label, small ? h('small', {}, small) : null));
  underline(b.querySelector('.lbl'), seed);
  return b;
}

function field(input, seed) {
  const f = h('span', { class: 'field' }, input);
  const s = svg(200, 10, 'uline');
  s.appendChild(path(scribbleLine(200, seed, 10)));
  f.appendChild(s);
  return f;
}

function options(list, value, onpick, cls = 'opt') {
  const wrap = h('div', { class: 'opts' });
  const btns = list.map(([v, label]) => {
    const b = h('button', { class: cls, 'data-sfx': 'click', onclick: () => { set(v); onpick(v); } }, label);
    return [v, b];
  });
  const set = (v) => {
    for (const [bv, b] of btns) {
      if (bv === v) circleMark(b, seedOf(String(label(bv)) + 'c'));
      else { const c = b.querySelector('svg.circle'); if (c) c.remove(); }
    }
  };
  const label = (v) => (list.find((x) => x[0] === v) || [v, v])[1];
  for (const [, b] of btns) wrap.appendChild(b);
  set(value);
  return wrap;
}

function card(cls, seed, opts = {}) {
  const sheet = h('div', { class: 'sheet' + (opts.ruled ? ' ruled' : '') });
  const c = h('div', { class: 'card ' + cls }, sheet);
  paperize(c, seed, opts);
  return [c, sheet];
}

export const fmtTime = (t) => {
  if (t == null || !isFinite(t)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
};
export const fmtPts = (n) => Math.round(n).toLocaleString('en-US');

export class Menus {
  constructor(root, app) {
    this.root = root;
    this.app = app;          // callbacks + state from main.js
    this.layer = h('div', { class: 'menus' });
    root.appendChild(this.layer);
    this.current = null;
    // pencil sounds on hover/click
    root.addEventListener('mouseover', (e) => {
      const b = e.target.closest && e.target.closest('button');
      if (b && b !== this._lastHover) { this._lastHover = b; app.sfx('hover'); }
    });
    root.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-sfx]')) app.sfx('click'); });
  }

  clear() { this.layer.innerHTML = ''; this.current = null; }
  show(name, ...args) { this.clear(); this.current = name; this._args = args; this[name](...args); }

  // ------------------------------------------------------------ title
  title() {
    const a = this.app;
    const [c, s] = card('title-card', 11, { tilt: 1.4, tapeColor: 'rgba(44, 138, 132, .5)' });
    const logo = h('h1', { class: 'logo' }, 'Sidecut');
    const sw = svg(300, 30);
    sw.appendChild(path('M4 18 C40 30, 70 4, 110 14 S 170 30, 205 14 S 262 2, 296 12'));
    logo.appendChild(sw);
    s.appendChild(logo);
    s.appendChild(h('p', { class: 'tagline' }, 'a snowboarding game for you and your friends'));
    const menu = h('div', { class: 'menu' });
    menu.appendChild(item('ride', 'solo', () => a.rideSolo(), a.settings.bots ? `with ${a.settings.bots} bot${a.settings.bots > 1 ? 's' : ''}` : 'alone'));
    menu.appendChild(item('start a party', 'party', () => a.hostParty()));
    const joinBtn = item('join a party', 'join', () => { joinRow.classList.toggle('hidden'); input.focus(); });
    menu.appendChild(joinBtn);
    const input = h('input', { maxlength: 4, placeholder: 'code', autocomplete: 'off', spellcheck: 'false', style: { width: '120px' } });
    const go = h('button', { class: 'go', 'data-sfx': 'click', onclick: () => a.joinParty(input.value) }, 'hop in →');
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') a.joinParty(input.value); e.stopPropagation(); });
    const joinRow = h('div', { class: 'joinrow hidden' }, field(input, 77), go);
    menu.appendChild(joinRow);
    menu.appendChild(item('settings', 'settings', () => this.show('settings', 'title')));
    menu.appendChild(item('how to ride', 'help', () => this.show('help', 'title')));
    s.appendChild(menu);
    s.appendChild(this.ticket());
    this.layer.appendChild(c);
    this.layer.appendChild(h('div', { class: 'footnote' }, 'keyboard game · best with friends · ', h('span', {}, 'physics notes in docs/PHYSICS.md')));
  }

  ticket(editable = true) {
    const a = this.app;
    const course = a.course();
    const best = a.best();
    const t = h('div', { class: 'ticket' },
      h('span', { class: 'k' }, 'lift ticket · course'),
      h('span', { class: 'code' }, course.code),
      h('span', { class: 'name' }, course.name),
      h('span', { class: 'best' }, best && best.time != null ? `your best: ${fmtTime(best.time)} · ${fmtPts(best.score || 0)} pts` : 'not ridden yet'));
    if (editable && a.canPickCourse()) {
      const btns = h('div', { class: 'tbtns' },
        h('button', { class: 'tbtn', 'data-sfx': 'click', onclick: () => a.newCourse() }, 'new course'),
        h('button', { class: 'tbtn', 'data-sfx': 'click', onclick: () => {
          const code = t.querySelector('.code');
          const inp = h('input', { value: course.code, maxlength: 9, spellcheck: 'false' });
          code.replaceWith(inp); inp.focus(); inp.select();
          const done = () => a.setCourse(inp.value);
          inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(); if (e.key === 'Escape') this.refresh(); });
          inp.addEventListener('blur', done);
        } }, 'type a code'));
      t.appendChild(btns);
    }
    return t;
  }

  refresh() { if (this.current) this.show(this.current, ...(this._args || [])); }

  // ------------------------------------------------------------ settings
  settings(from = 'title') {
    this._args = [from];
    const a = this.app, st = a.settings;
    const [c, s] = card(from === 'title' ? 'side-card' : 'center-card', 23, { tilt: -1.1 });
    s.appendChild(h('h2', {}, 'settings'));
    const name = h('input', { class: 'plain', value: st.name, maxlength: 14, spellcheck: 'false', style: { width: '220px' } });
    name.addEventListener('keydown', (e) => e.stopPropagation());
    name.addEventListener('change', () => a.updateSettings({ name: name.value.trim().slice(0, 14) || st.name }));
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'name'), field(name, 31)));
    const sw = h('div', { class: 'swatches' });
    JACKETS.forEach((j, i) => {
      const b = h('button', { class: 'swatch', title: j.name, 'data-sfx': 'click', style: { '--c': j.jacket }, onclick: () => {
        a.updateSettings({ color: i });
        sw.querySelectorAll('svg.circle').forEach((x) => x.remove());
        circleMark(b, 99 + i);
      } }, h('i'));
      if (i === st.color) circleMark(b, 99 + i);
      sw.appendChild(b);
    });
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'jacket'), sw));
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'fit'),
      h('div', { class: 'opts' }, h('button', { class: 'opt', 'data-sfx': 'click', onclick: () => a.updateSettings({ fit: Math.floor(Math.random() * 1e9) }) }, 'shuffle outfit'))));
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'stance'),
      options([['regular', 'regular'], ['goofy', 'goofy']], st.stance, (v) => a.updateSettings({ stance: v }))));
    s.appendChild(h('div', { class: 'hint' }, 'regular: left foot forward. goofy: right foot forward.'));
    const feelHint = h('div', { class: 'hint' });
    const feelText = ['edges bite, no help in the air. hard and honest.', 'real carving, a little help landing.', 'floaty spins, forgiving landings.'];
    feelHint.textContent = feelText[st.realism];
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'feel'),
      options([[0, 'real'], [1, 'balanced'], [2, 'arcade']], st.realism, (v) => { a.updateSettings({ realism: v }); feelHint.textContent = feelText[v]; })));
    s.appendChild(feelHint);
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'bots'),
      options([[0, 'none'], [1, '1'], [2, '2'], [3, '3']], st.bots, (v) => a.updateSettings({ bots: v }))));
    s.appendChild(h('div', { class: 'hint' }, 'riders who share the hill with you when you ride alone.'));
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'quality'),
      options([['low', 'low'], ['medium', 'medium'], ['high', 'high']], st.quality, (v) => a.updateSettings({ quality: v }))));
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: st.volume });
    vol.addEventListener('input', () => a.updateSettings({ volume: +vol.value }));
    s.appendChild(h('div', { class: 'row' }, h('span', { class: 'lab' }, 'sound'), vol));
    s.appendChild(h('button', { class: 'back', 'data-sfx': 'click', onclick: () => this.show(from) }, '← back'));
    this.layer.appendChild(c);
  }

  // ------------------------------------------------------------ help
  help(from = 'title') {
    this._args = [from];
    const [c, s] = card((from === 'title' ? 'side-card' : 'center-card') + ' help-card', 47, { tilt: 0.9, ruled: true, tapeColor: 'rgba(217, 113, 143, .5)' });
    c.style.width = 'min(640px, calc(100vw - 32px))';
    s.appendChild(h('h2', {}, 'how to ride'));
    const row = (keys, text) => [h('span', { class: 'ks' }, ...keys.map((k, i) => typeof k === 'string' ? keycap(k, seedOf(k + text) + i, k.length > 2) : k)), h('span', {}, text)];
    const or = () => h('span', { style: { fontSize: '14px', color: 'var(--ink-soft)' } }, 'or');
    const left = h('div', {}, h('h3', {}, 'on the snow'), h('div', { class: 'keys' },
      ...row(['A', 'D'], 'turn: tip the board on edge'),
      ...row(['W'], 'lean forward · skate when slow'),
      ...row(['S'], 'speed check: slash sideways'),
      ...row(['shift'], 'tuck for speed'),
      ...row(['space'], 'hold to crouch, let go to pop'),
    ), h('h3', {}, 'on rails & boxes'), h('div', { class: 'keys' },
      ...row(['A', 'D'], 'balance: push against the needle'),
      ...row(['W', 'S'], 'nose / tail press'),
      ...row(['space'], 'pop off'),
    ));
    const right = h('div', {}, h('h3', {}, 'in the air'), h('div', { class: 'keys' },
      ...row(['A', 'D'], 'spin'),
      ...row(['W', 'S'], 'flip forward / back'),
      ...row(['Q', 'E'], 'roll: corks & rodeos'),
      ...row(['J', 'L'], 'indy / melon grab'),
      ...row(['I', 'K'], 'nose / tail grab'),
      ...row(['space'], 'hold: tuck, spin faster'),
    ), h('h3', {}, 'anytime'), h('div', { class: 'keys' },
      ...row(['R'], 'back to last safe spot'),
      ...row(['esc'], 'pause'),
    ));
    s.appendChild(h('div', { class: 'cols' }, left, right));
    s.appendChild(h('ul', { class: 'tips' },
      h('li', {}, 'hold A or D while you crouch on the ramp, then let go at the lip: you leave the jump already spinning.'),
      h('li', {}, 'pop late, right at the lip, to go higher. grab or tuck to spin faster.'),
      h('li', {}, 'land with the board pointing down the hill and your weight centred. a flat landing hurts.'),
      h('li', {}, 'chain tricks within two seconds for a combo multiplier.'),
    ));
    s.appendChild(h('button', { class: 'back', 'data-sfx': 'click', onclick: () => this.show(from) }, '← back'));
    this.layer.appendChild(c);
  }

  // ------------------------------------------------------------ party lobby
  lobby() {
    const a = this.app, p = a.party;
    const [c, s] = card('side-card', 61, { tilt: -1.3, tapeColor: 'rgba(217, 71, 43, .45)' });
    s.appendChild(h('h2', {}, 'party'));
    s.appendChild(h('div', { class: 'status' }, 'tell your friends this code:'));
    s.appendChild(h('div', { class: 'partycode' }, p.code));
    const copy = h('button', { class: 'go', 'data-sfx': 'click', onclick: async () => {
      try { await navigator.clipboard.writeText(a.inviteLink()); copy.textContent = 'copied ✓'; } catch { copy.textContent = a.inviteLink(); }
    } }, 'copy invite link');
    s.appendChild(h('div', {}, copy));
    this.status = h('div', { class: 'status' });
    s.appendChild(this.status);
    this.rosterEl = h('ul', { class: 'roster' });
    s.appendChild(this.rosterEl);
    s.appendChild(this.ticket(true));
    const btns = h('div', { class: 'btnrow' });
    if (p.isHost()) btns.appendChild(item('race!', 'party', () => a.startRace()));
    btns.appendChild(item('drop in', 'solo', () => a.dropIn()));
    btns.appendChild(item('leave', 'back', () => a.leaveParty()));
    s.appendChild(btns);
    s.appendChild(h('div', { class: 'status small' }, p.isHost()
      ? 'race! puts everyone on the start line. drop in to ride on your own.'
      : 'the host starts races. drop in to ride on your own until then.'));
    this.layer.appendChild(c);
    this.updateLobby();
  }

  updateLobby() {
    if (this.current !== 'lobby' || !this.rosterEl) return;
    const p = this.app.party;
    this.status.textContent = p.statusText();
    this.status.classList.toggle('err', !!p.error);
    this.rosterEl.innerHTML = '';
    for (const m of p.roster()) {
      this.rosterEl.appendChild(h('li', {}, h('span', { class: 'dot', style: { '--c': JACKETS[m.color % 8].jacket } }), m.name,
        h('span', { class: 'tag' }, [m.me ? '(you)' : '', m.host ? 'host' : ''].filter(Boolean).join(' · '))));
    }
  }

  // ------------------------------------------------------------ pause
  pause() {
    const a = this.app;
    const [c, s] = card('center-card', 83, { tilt: -0.8 });
    s.appendChild(h('h2', {}, 'paused'));
    if (a.party) s.appendChild(h('div', { class: 'status' }, `party ${a.party.code} · the hill keeps moving while you're here`));
    const m = h('div', { class: 'menu' });
    m.appendChild(item('keep riding', 'solo', () => a.resume()));
    m.appendChild(item('back to the top', 'back', () => a.restartRun()));
    if (a.canPickCourse()) m.appendChild(item('new course', 'party', () => a.newCourse(true)));
    m.appendChild(item('settings', 'settings', () => this.show('settings', 'pause')));
    m.appendChild(item('how to ride', 'help', () => this.show('help', 'pause')));
    m.appendChild(item(a.party ? 'leave party' : 'quit to title', 'join', () => a.quit()));
    s.appendChild(m);
    this.layer.appendChild(c);
  }

  // ------------------------------------------------------------ results
  results(r) {
    const a = this.app;
    const [c, s] = card('center-card receipt', seedOf(String(r.time)), { tilt: 1.2, tapeColor: 'rgba(47, 83, 160, .4)' });
    const course = a.course();
    s.appendChild(h('h2', {}, 'run done!'));
    s.appendChild(h('div', { class: 'status' }, `${course.name} · ${course.code}`));
    if (r.pb) s.appendChild(h('div', { class: 'pb' }, r.pb));
    const line = (k, v) => h('div', { class: 'line' }, h('span', {}, k), h('b', {}, v));
    s.appendChild(line('time', fmtTime(r.time)));
    s.appendChild(line('points', fmtPts(r.score)));
    if (r.best) s.appendChild(line('best combo', `${fmtPts(r.best.points)} · ${r.best.tricks.slice(0, 3).join(', ')}${r.best.tricks.length > 3 ? '…' : ''}`));
    if (r.stats) {
      s.appendChild(line('airs', `${r.stats.airs}${r.stats.bestAir ? ` · longest ${r.stats.bestAir.toFixed(1)}s` : ''}`));
      s.appendChild(line('bails', String(r.stats.crashes)));
    }
    if (r.board && r.board.length > 1) {
      s.appendChild(h('h3', {}, 'the party'));
      const tb = h('table');
      r.board.forEach((e, i) => tb.appendChild(h('tr', {}, h('td', {}, `${i + 1}.`), h('td', {}, e.name), h('td', { class: 'n' }, e.time != null ? fmtTime(e.time) : 'riding…'), h('td', { class: 'n' }, e.score != null ? fmtPts(e.score) : ''))));
      s.appendChild(tb);
    }
    const btns = h('div', { class: 'btnrow' });
    btns.appendChild(item('again', 'solo', () => a.restartRun(), 'enter'));
    if (a.canPickCourse()) btns.appendChild(item('new course', 'party', () => a.newCourse(true), 'N'));
    btns.appendChild(item('menu', 'back', () => a.quit()));
    s.appendChild(btns);
    this.layer.appendChild(c);
  }

  // ------------------------------------------------------------ messages
  connecting(text, err) {
    const [c, s] = card('side-card', 91, { tilt: 1 });
    s.appendChild(h('h2', {}, err ? 'hmm.' : 'connecting…'));
    s.appendChild(h('div', { class: 'status' + (err ? ' err' : '') }, text));
    s.appendChild(h('button', { class: 'back', 'data-sfx': 'click', onclick: () => this.app.leaveParty() }, '← back'));
    this.layer.appendChild(c);
  }
}
