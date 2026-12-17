// Player settings and personal bests, kept in localStorage.
const KEY = 'sidecut.settings.v1';
const ANIMALS = ['Otter', 'Marmot', 'Puffin', 'Ibex', 'Stoat', 'Lemming', 'Pika', 'Badger', 'Heron', 'Gecko'];

export function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { s = {}; }
  const def = {
    name: ANIMALS[Math.floor(Math.random() * ANIMALS.length)],
    color: Math.floor(Math.random() * 8),
    fit: Math.floor(Math.random() * 1e9),   // outfit seed
    stance: 'regular',
    realism: 1,            // 0 real, 1 balanced, 2 arcade
    bots: 2,
    quality: 'medium',
    volume: 0.7,
    course: null,
    seenHelp: false,
  };
  return { ...def, ...s };
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

export function getBest(code) {
  try { return JSON.parse(localStorage.getItem('sidecut.best.' + code) || 'null'); } catch { return null; }
}

// Keeps the best time and best score separately.
export function recordRun(code, result) {
  const old = getBest(code) || {};
  const next = { ...old };
  let newTime = false, newScore = false;
  if (old.time == null || result.time < old.time) { next.time = result.time; newTime = true; }
  if (old.score == null || result.score > old.score) { next.score = result.score; newScore = true; }
  next.runs = (old.runs || 0) + 1;
  try { localStorage.setItem('sidecut.best.' + code, JSON.stringify(next)); } catch { /* ignore */ }
  return { best: next, newTime: newTime && old.time != null, newScore: newScore && old.score != null && result.score > 0, first: old.time == null };
}
