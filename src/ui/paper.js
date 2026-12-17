// Hand-drawn bits for the interface: wobbly circles, scribbled underlines,
// torn paper edges and keycaps. Everything is seeded so a given element
// always looks the same, like it was drawn once.
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function seedOf(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(w, h, cls = '') {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', `0 0 ${w} ${h}`);
  el.setAttribute('preserveAspectRatio', 'none');
  if (cls) el.setAttribute('class', cls);
  return el;
}
export function path(d, cls = '') {
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  if (cls) p.setAttribute('class', cls);
  return p;
}

// A loop drawn by hand: doesn't quite close, overshoots a little.
export function scribbleEllipse(w, h, seed) {
  const r = rng(seed);
  const cx = w / 2, cy = h / 2, rx = w / 2 - 4, ry = h / 2 - 4;
  const start = -0.6 + r() * 0.4, turns = 1.12 + r() * 0.1;
  const n = 28;
  let d = '';
  for (let i = 0; i <= n; i++) {
    const t = start + (i / n) * Math.PI * 2 * turns;
    const wob = 1 + (r() - 0.5) * 0.06 + 0.03 * Math.sin(t * 3 + seed);
    const x = cx + Math.cos(t) * rx * wob, y = cy + Math.sin(t) * ry * wob * (1 + 0.05 * (i / n));
    d += (i ? ' L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
  }
  return d;
}

// A quick underline with a hooked end.
export function scribbleLine(w, seed, h = 10) {
  const r = rng(seed);
  let d = `M2 ${h / 2 + (r() - 0.5) * 3}`;
  const n = 8;
  for (let i = 1; i <= n; i++) d += ` L${(w - 4) * i / n + 2} ${(h / 2 + (r() - 0.5) * 4 + Math.sin(i) * 1).toFixed(1)}`;
  d += ` L${w - 10} ${h / 2 + 3}`;
  return d;
}

// Torn/cut paper outline as a CSS polygon.
export function tornClip(seed, rough = 1) {
  const r = rng(seed);
  const pts = [];
  const step = 4;
  for (let x = 0; x <= 100; x += step) pts.push([x, r() * 1.4 * rough]);
  for (let y = 0; y <= 100; y += step) pts.push([100 - r() * 1.1 * rough, y]);
  for (let x = 100; x >= 0; x -= step) pts.push([x, 100 - r() * 1.4 * rough]);
  for (let y = 100; y >= 0; y -= step) pts.push([r() * 1.1 * rough, y]);
  return `polygon(${pts.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(',')})`;
}

// Decorate a card: torn edge, a slight tilt, maybe a strip of tape.
export function paperize(el, seed, { tilt = 1.2, tape = true, tapeColor } = {}) {
  const r = rng(seed);
  el.style.clipPath = 'none';
  el.style.setProperty('--tilt', `${((r() - 0.5) * 2 * tilt).toFixed(2)}deg`);
  const inner = el.querySelector(':scope > .sheet');
  if (inner) inner.style.clipPath = tornClip(seed);
  if (tape && !el.querySelector(':scope > .tape')) {
    const t = document.createElement('div');
    t.className = 'tape';
    t.style.left = `${(15 + r() * 50).toFixed(0)}%`;
    t.style.setProperty('--tape-tilt', `${((r() - 0.5) * 14).toFixed(1)}deg`);
    if (tapeColor) t.style.setProperty('--tape', tapeColor);
    el.appendChild(t);
  }
  return el;
}

// Circle a chosen option with a pen loop that draws itself in.
export function circleMark(target, seed) {
  const old = target.querySelector(':scope > svg.circle');
  if (old) old.remove();
  const s = svg(100, 60, 'circle');
  s.appendChild(path(scribbleEllipse(100, 60, seed)));
  target.appendChild(s);
}

export function underline(target, seed) {
  if (target.querySelector(':scope > svg.uline')) return;
  const s = svg(200, 12, 'uline');
  s.appendChild(path(scribbleLine(200, seed, 12)));
  target.appendChild(s);
}

// A drawn keycap.
export function keycap(label, seed, wide = false) {
  const k = document.createElement('span');
  k.className = 'key' + (wide ? ' wide' : '');
  const w = wide ? 120 : 44, h = 40;
  const r = rng(seed);
  const s = svg(w, h);
  const j = () => (r() - 0.5) * 2.4;
  const d = `M${4 + j()} ${6 + j()} Q${4 + j()} ${3} ${8} ${3 + j()} L${w - 8 + j()} ${3 + j()} Q${w - 3} ${3 + j()} ${w - 3 + j()} ${8}` +
    ` L${w - 3 + j()} ${h - 9 + j()} Q${w - 3} ${h - 4} ${w - 8 + j()} ${h - 4 + j()} L${8 + j()} ${h - 4 + j()} Q${3 + j()} ${h - 4} ${3 + j()} ${h - 9}Z`;
  s.appendChild(path(d, 'cap'));
  s.appendChild(path(`M${6} ${h - 2 + j() * 0.3} L${w - 6} ${h - 2 + j() * 0.3}`, 'capshadow'));
  k.appendChild(s);
  const t = document.createElement('b');
  t.textContent = label;
  k.appendChild(t);
  return k;
}

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') el.className = v;
    else if (k === 'style') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  return el;
}
