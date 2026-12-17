// Sidecut: wires the game, the paper UI, sound and the party together.
import { Game } from './game.js';
import { Keyboard } from './input.js';
import { Sound } from './audio.js';
import { loadSettings, saveSettings, getBest, recordRun } from './settings.js';
import { Menus, fmtTime, fmtPts } from './ui/menus.js';
import { Hud } from './ui/hud.js';
import { Party, randomPartyCode, cleanPartyCode } from './net/party.js';
import { randomCourseCode, normalizeCode } from './engine/course.js';
import { MODE } from './engine/rider.js';
import { RiderModel } from './render/riderModel.js';

const params = new URLSearchParams(location.search);
const settings = loadSettings();
const uiRoot = document.getElementById('ui');
const canvas = document.getElementById('view');

function webglOk() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}
if (!webglOk()) {
  document.body.innerHTML = '<div class="nogl">Sidecut needs WebGL 2. Try a recent Chrome, Firefox, Edge or Safari, and check that hardware acceleration is on.</div>';
  throw new Error('no webgl2');
}

await Promise.race([document.fonts.load('800 40px "Shantell Sans"'), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});

const game = new Game(canvas, settings);
const sound = new Sound();
sound.volume = settings.volume;
const kb = new Keyboard();
const hud = new Hud(uiRoot);
let party = null;
let state = 'title';
let countdown = null;
let resultsTimer = null;
let hintTimer = 0;
let lastResult = null;

// ---------------------------------------------------------------- course
function loadCourse(code) {
  game.loadCourse(normalizeCode(code));
  hud.setCourse(game.course);
  if (game.local) game.toStart(game.local);
  for (const a of game.avatars.values()) if (a.bot) game.toStart(a);
  const u = new URL(location.href);
  u.searchParams.set('course', game.course.code);
  history.replaceState(null, '', u);
}

loadCourse(params.get('course') ? normalizeCode(params.get('course')) : randomCourseCode());
game.addLocal({ name: settings.name, color: settings.color, fit: settings.fit, stance: settings.stance, realism: settings.realism });
game.frozen = true;
game.chase.mode = 'orbit';
game.start(kb);
window.__sidecut = game;

// ---------------------------------------------------------------- app api for the menus
const app = {
  settings,
  get party() { return party; },
  sfx: (n) => sound.play(n),
  course: () => game.course,
  best: () => getBest(game.course.code),
  canPickCourse: () => !party || party.isHost(),
  updateSettings(patch) {
    Object.assign(settings, patch);
    saveSettings(settings);
    const me = game.local;
    if ('volume' in patch) sound.setVolume(settings.volume);
    if ('stance' in patch) { me.rider.setStance(settings.stance); me.model.toeSign = me.rider.toeSign; }
    if ('realism' in patch) me.rider.setRealism(settings.realism);
    if ('quality' in patch) game.resize();
    if ('color' in patch || 'fit' in patch) rebuildLocalModel();
    if (party && ('color' in patch || 'fit' in patch || 'name' in patch || 'stance' in patch)) {
      Object.assign(party.me, { name: settings.name, color: settings.color, fit: settings.fit, stance: settings.stance });
      party.sayHello();
    }
  },
  newCourse(restart) { if (app.canPickCourse()) setCourse(randomCourseCode(), restart); },
  setCourse(code) { if (app.canPickCourse()) setCourse(normalizeCode(code), false); },
  rideSolo() {
    sound.unlock();
    if (party) { app.dropIn(); return; }
    game.setBots(settings.bots);
    beginRun();
  },
  hostParty() { sound.unlock(); openParty(randomPartyCode(), true); },
  joinParty(code) {
    sound.unlock();
    const c = cleanPartyCode(code);
    if (c.length !== 4) { hud.show(true); hud.toast('a party code is 4 letters'); setTimeout(() => { if (state === 'title') hud.show(false); }, 2500); return; }
    openParty(c, false);
  },
  inviteLink() {
    const u = new URL(location.href);
    u.search = '';
    u.searchParams.set('party', party.code);
    return u.toString();
  },
  dropIn() { sound.unlock(); beginRun(); },
  startRace() { if (party && party.isHost()) party.startRace(); },
  leaveParty() {
    if (party) party.leave();
    party = null;
    for (const a of [...game.avatars.values()]) if (!a.rider) game.removeRemote(a.id);
    const u = new URL(location.href); u.searchParams.delete('party'); history.replaceState(null, '', u);
    toTitle();
  },
  resume() { setState('ride'); },
  restartRun() { beginRun(); },
  quit() { if (party) app.leaveParty(); else toTitle(); },
};

function setCourse(code, restart) {
  loadCourse(code);
  if (party) party.setCourse(game.course.code);
  if (restart) beginRun();
  else if (menus.current) menus.refresh();
}

function rebuildLocalModel() {
  const me = game.local;
  game.scene.remove(me.model.group, me.model.shadowRoot);
  me.model.dispose();
  me.model = new RiderModel({ colorIndex: settings.color, name: settings.name, fit: settings.fit, showTag: false });
  me.model.toeSign = me.rider.toeSign;
  me.color = settings.color;
  game.scene.add(me.model.group, me.model.shadowRoot);
}

const menus = new Menus(uiRoot, app);

// ---------------------------------------------------------------- states
function setState(s) {
  state = s;
  game.paused = s === 'paused';
  kb.enabled = s === 'ride' || s === 'results';
  hud.show(s === 'ride' || s === 'countdown' || s === 'results');
  if (s === 'ride') { menus.clear(); canvas.focus(); }
  else { hud.hint(null); hintTimer = 0; }
  if (s === 'paused') menus.show('pause');
  if (s !== 'title' && s !== 'lobby') game.chase.mode = 'chase';
  if (s !== 'ride' && s !== 'results' && s !== 'countdown') sound.silence();
  if (party) party.status(s === 'ride' || s === 'countdown' ? 'riding' : s === 'paused' ? 'paused' : s === 'results' ? party._lastStatus || 'done' : 'in the lodge');
}

function toTitle() {
  clearTimeout(resultsTimer);
  countdown = null;
  game.setBots(0);
  game.toStart(game.local);
  game.frozen = true;
  game.chase.mode = 'orbit';
  hud.message(null); hud.hint(null); hud.clearStamps();
  setState('title');
  menus.show('title');
}

function beginRun() {
  clearTimeout(resultsTimer);
  menus.clear();
  hud.clearStamps();
  hud.message(null);
  lastResult = null;
  for (const a of game.avatars.values()) if (a.bot) { game.toStart(a); a.delay = 2.4 + Math.random() * 3; }
  game.chase.mode = 'chase';
  game.chase.snap();
  startCountdown(2.4);
}

function startCountdown(seconds) {
  game.local.slot = party ? party.slot() : 0;
  game.toStart(game.local);
  game.frozen = true;
  game.chase.mode = 'chase';
  countdown = { t: seconds, last: 99 };
  setState('countdown');
}

function tickCountdown(dt) {
  if (!countdown) return;
  countdown.t -= dt;
  const n = Math.ceil(countdown.t);
  if (n !== countdown.last && n > 0) { countdown.last = n; hud.message(String(n)); sound.play('tick'); }
  if (countdown.t <= 0) {
    countdown = null;
    game.frozen = false;
    game.local.rider.push(4.2);
    hud.message('drop!');
    sound.play('go');
    setTimeout(() => { if (state === 'ride' && !game.local.run.finished) hud.message(null); }, 750);
    setState('ride');
    if (!settings.seenHelp) {
      hintTimer = 10;
      hud.hint([{ key: 'A' }, { key: 'D' }, 'turn  ·', { key: 'space' }, 'hold, let go to jump  ·', { key: 'esc' }, 'all controls']);
    }
  }
}

// ---------------------------------------------------------------- party
async function openParty(code, hosting) {
  if (party) party.leave();
  for (const a of [...game.avatars.values()]) if (!a.rider) game.removeRemote(a.id);
  game.setBots(0);
  party = new Party({ code, me: { name: settings.name, color: settings.color, fit: settings.fit, stance: settings.stance }, local: params.get('net') === 'local', hosting });
  if (hosting) party.courseCode = game.course.code;
  const u = new URL(location.href); u.searchParams.set('party', code); history.replaceState(null, '', u);
  state = 'lobby';
  menus.show('connecting', hosting ? 'opening the party…' : `looking for party ${code}…`);
  wireParty(party);
  try {
    await party.open();
  } catch (err) {
    console.error(err);
    if (!party) return;
    party.error = 'couldn\'t reach the matchmaking relays. check your connection and try again.';
    menus.show('connecting', party.error, true);
    return;
  }
  if (!party || party.code !== code) return;
  setState('lobby');
  menus.show('lobby');
  // No relay reachable after a few seconds: say so instead of waiting forever.
  setTimeout(() => {
    if (!party || party.code !== code || party.members.size || !party.room || !party.room.relays) return;
    if (party.room.relays().open === 0) {
      party.error = 'can\'t reach the matchmaking servers from this network. try home wi-fi or a phone hotspot.';
      menus.updateLobby();
    }
  }, 8000);
  if (!hosting) {
    setTimeout(() => {
      if (party && party.code === code && party.members.size === 0 && !party.error) {
        party.error = 'nobody here yet. double-check the code. some school and office networks block peer-to-peer games.';
        menus.updateLobby();
      }
    }, 15000);
  }
}

const clockOff = new Map();
function wireParty(p) {
  p.on('change', () => { if (p.members.size) p.error = null; menus.updateLobby(); });
  p.on('join', ({ peer, m }) => {
    game.addRemote(peer, m);
    hud.toast(`${m.name} joined`);
    sound.play('join');
    if (menus.current === 'lobby') menus.show('lobby');   // host may have changed
  });
  p.on('update', ({ peer, m }) => {
    const a = game.avatars.get(peer);
    if (a && (a.color !== m.color || a.name !== m.name || a.fit !== m.fit)) { game.removeRemote(peer); game.addRemote(peer, m); }
  });
  p.on('leave', ({ peer, m }) => {
    game.removeRemote(peer);
    clockOff.delete(peer);
    hud.toast(`${m.name} left`);
    sound.play('leave');
    if (menus.current === 'lobby') menus.show('lobby');
  });
  p.on('state', ({ peer, snap }) => {
    let a = game.avatars.get(peer);
    if (!a) { if (!snap.member) return; a = game.addRemote(peer, snap.member); }
    // map the sender's clock onto ours using the fastest packet seen
    const now = performance.now();
    const est = now - snap.sent;
    let off = clockOff.get(peer);
    if (off == null || est < off || est - off > 3000) off = est; else off += 0.03;
    clockOff.set(peer, off);
    snap.at = snap.sent + off;
    a.snaps.push(snap);
    if (a.snaps.length > 40) a.snaps.shift();
    a.netS = snap.s;
  });
  p.on('course', (code) => {
    if (code === game.course.code) return;
    loadCourse(code);
    hud.toast(`new course: ${game.course.name}`);
    if (state === 'ride' || state === 'results' || state === 'paused') beginRun();
    else menus.refresh();
  });
  p.on('race', ({ inMs }) => {
    clearTimeout(resultsTimer);
    menus.clear();
    hud.clearStamps();
    lastResult = null;
    game.chase.snap();
    startCountdown(inMs / 1000);
    hud.toast('race! everyone to the gate');
  });
  p.on('fin', ({ m, d }) => {
    hud.toast(`${m.name} finished · ${fmtTime(+d.time)}`);
    if (menus.current === 'results' && lastResult) { lastResult.board = p.board(); menus.show('results', lastResult); }
  });
  p.on('trick', ({ m, text, points }) => hud.toast(`${m.name}: ${text}${points ? ` +${fmtPts(points)}` : ''}`));
}

// ---------------------------------------------------------------- events
game.on('finish', (a) => {
  if (!a.local) { if (a.bot && state !== 'title') hud.toast(`${a.name} finished · ${fmtTime(a.run.result.time)}`); return; }
  const r = a.run.result;
  const rec = recordRun(game.course.code, r);
  sound.play('finish');
  hud.message(fmtTime(r.time), `${fmtPts(r.score)} pts`);
  lastResult = { ...r, pb: rec.newTime ? 'new best time!' : rec.newScore ? 'new high score!' : null };
  if (party) { party.finished(r); party.status(fmtTime(r.time)); }
  if (!settings.seenHelp) { settings.seenHelp = true; saveSettings(settings); }
  resultsTimer = setTimeout(() => {
    if (state !== 'ride') return;
    hud.message(null);
    if (party) lastResult.board = party.board();
    else {
      lastResult.board = [...game.avatars.values()].filter((x) => x.run && (x.bot || x.local))
        .map((x) => ({ name: x.local ? settings.name : x.name, time: x.run.result ? x.run.result.time : null, score: x.run.result ? x.run.result.score : null }))
        .sort((p, q) => (p.time == null) - (q.time == null) || p.time - q.time);
    }
    menus.show('results', lastResult);
    state = 'results';
  }, 1800);
});

game.on('riderEvent', ({ avatar, e }) => {
  if (!avatar.local || state === 'title' || state === 'lobby') return;
  switch (e.type) {
    case 'pop': sound.play('pop'); break;
    case 'land': if (e.quality !== 'crash') sound.play('land', { efh: e.efh }); break;
    case 'crash': sound.play('crash'); break;
    case 'thud': sound.play('thud'); break;
    case 'grindStart': sound.play('grindOn', { rail: e.rail === 'rail' }); break;
  }
});

hud.onStamp = (kind) => {
  if (kind === 'bank') sound.play('bank');
  else if (kind === 'bail') sound.play('bail');
  else sound.play('stamp');
};

const feedSeen = new WeakSet();
let bestCache = { code: null, v: null, t: 0 };
function getBestCached() {
  const now = performance.now();
  if (bestCache.code !== game.course.code || now - bestCache.t > 2000) bestCache = { code: game.course.code, v: getBest(game.course.code), t: now };
  return bestCache.v;
}

// If riding is choppy (under ~30 fps for a few seconds), step the quality down
// once at a time so a friend on an old laptop still gets a smooth run.
let slowFor = 0;
function autoQuality(dt) {
  if (state !== 'ride' || params.get('slow')) { slowFor = 0; return; }
  slowFor = game.frameMs > 34 ? slowFor + dt : Math.max(0, slowFor - dt * 2);
  if (slowFor < 4 || settings.quality === 'low' || params.get('auto')) return;
  slowFor = 0;
  const q = settings.quality === 'high' ? 'medium' : 'low';
  settings.quality = q;
  saveSettings(settings);
  game.resize();
  hud.toast(`quality set to ${q} to keep things smooth`);
}

game.on('frame', (dt) => {
  tickCountdown(dt);
  autoQuality(dt);
  const me = game.local;
  if (hintTimer > 0) { hintTimer -= dt; if (hintTimer <= 0) hud.hint(null); }
  if (state === 'ride' || state === 'countdown' || state === 'results') {
    const avatars = [...game.avatars.values()].map((a) => ({ id: a.id, color: a.color, local: a.local, s: a.rider ? a.rider.pos.z : a.netS || game.course.startS }));
    let roster = null;
    if (party) roster = party.roster().map((m) => ({ ...m, status: m.me ? (me.run.result ? fmtTime(me.run.result.time) : 'riding') : m.status || '' }));
    else if (game.avatars.size > 1) roster = [...game.avatars.values()].map((a) => ({ name: a.local ? settings.name : a.name, color: a.color, status: a.run && a.run.result ? fmtTime(a.run.result.time) : '' }));
    hud.update(dt, { jump: jumpAhead(me.rider), grind: me.rider.grind ? me.rider.grind.balance : null, run: me.run, speed: me.view.speed, tracker: me.tracker, avatars, best: getBestCached(), party: roster, partyCode: party && party.code });
    if (party && me.tracker) for (const f of me.tracker.feed) {
      if (feedSeen.has(f)) continue;
      feedSeen.add(f);
      if ((f.kind === 'bank' && f.points >= 300) || (f.kind !== 'bank' && f.kind !== 'bail' && f.points >= 600)) party.trick(f.text, f.points);
    }
  }
  sound.update(state === 'ride' || state === 'results' ? me.view : null, me.rider.grind ? me.rider.grind.g.kind : null, dt);
  if (party) party.tick(dt, me, me.run && me.run.started ? me.run.t : -1);
  hud.setNet(party ? `party ${party.code} · ${party.members.size + 1} on the hill` : '');
});

// The jump you're lined up for (nearest lane, within 60 m of its ramp) and
// the approach speeds that put your takeoff inside its design window.
const JUMP_NAMES = { S: 'small', M: 'medium', L: 'big' };
function jumpAhead(r) {
  if (r.mode !== MODE.RIDE) return null;
  const c = r.course, s = r.pos.z;
  const d = c.runCoords(r.pos.x, s).d;
  let best = null;
  for (const k of c.kickers) {
    if (s < k.sRamp - 60 || s > k.sLip - 1) continue;
    const off = Math.abs(d - k.d);
    if (off < 6.5 && (!best || off < best.off)) best = { k, off };
  }
  if (!best) return null;
  const k = best.k, climb = 2 * 9.81 * (k.rise || 0);
  return { name: JUMP_NAMES[k.size] || 'the', lo: Math.sqrt(k.vLo * k.vLo + climb), hi: Math.sqrt(k.vHi * k.vHi + climb) };
}

// ---------------------------------------------------------------- keys
window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  sound.unlock();
  if (e.code === 'Escape') {
    if (state === 'ride') setState('paused');
    else if (state === 'paused') { if (menus.current === 'pause') setState('ride'); else menus.show('pause'); }
    else if (state === 'results') setState('ride');
    else if (state === 'title' && menus.current !== 'title') menus.show('title');
    else if (state === 'lobby' && party && menus.current !== 'lobby') menus.show('lobby');
  } else if (e.code === 'Enter' && state === 'results') app.restartRun();
  else if (e.code === 'KeyN' && state === 'results') app.newCourse(true);
});
window.addEventListener('pointerdown', () => sound.unlock());
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'ride' && !party) setState('paused'); });

// ---------------------------------------------------------------- go
const partyParam = cleanPartyCode(params.get('party'));
if (partyParam.length === 4) openParty(partyParam, false);
else { setState('title'); menus.show('title'); }

// hooks for the automated playtests
if (params.get('auto')) {
  const { Bot } = await import('./engine/bot.js');
  game.local.bot = new Bot(game.local.rider, { weave: 5, style: 0.8, rng: Math.random, popKickers: true, tricks: true });
}
if (params.get('play')) app.rideSolo();
if (params.get('slow')) game.timeScale = Math.max(0.05, Math.min(1, +params.get('slow') || 1));
if (params.get('at')) {
  const s = +params.get('at');
  setTimeout(() => { countdown = null; hud.message(null); game.frozen = false; setState('ride'); game.local.rider.spawn(s, 0, game.course.speedAtS(s) * 0.8); game.chase.snap(); }, 60);
}
window.__app = { app, menus, hud, get party() { return party; }, get state() { return state; } };
