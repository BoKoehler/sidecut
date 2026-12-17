// A party: everyone on the same course code, riding at once. Each player
// simulates their own rider and sends a compact snapshot 15 times a second;
// friends are drawn slightly in the past and interpolated, so they move
// smoothly even when packets arrive unevenly. The earliest joiner hosts:
// they pick the course and can call a race.
import * as THREE from 'three';
import { openRoom } from './transport.js';
import { JOINT_COUNT } from '../engine/pose.js';

const MODES = ['ride', 'air', 'grind', 'crash'];
const STATE_LEN = 16 + JOINT_COUNT * 3;
const SEND_HZ = 15;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no I or O

export function randomPartyCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
export const cleanPartyCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

export class Party {
  constructor({ code, me, local = false, hosting = false }) {
    this.code = code;
    this.me = me;                 // { name, color, fit, stance }
    this.local = local;
    this.uid = Math.random().toString(36).slice(2, 10);
    this.hosting = hosting;       // whoever opened the party claims host
    this.members = new Map();     // peerId -> { uid, name, color, stance, joinedAt, result, status }
    this.listeners = {};
    this.sendAcc = 0;
    this.buf = new Float32Array(STATE_LEN);
    this.connected = false;
    this.error = null;
    this.courseCode = null;
    this.round = 0;
    this.results = new Map();     // uid -> { name, time, score, round }
  }

  on(n, fn) { (this.listeners[n] ||= []).push(fn); }
  emit(n, d) { for (const fn of this.listeners[n] || []) fn(d); }

  async open() {
    this.room = await openRoom(this.code, { local: this.local });
    const r = this.room;
    r.onJoin((peer) => {
      r.send('hello', this.hello(), peer);
      if (this.isHost() && this.courseCode) r.send('course', { code: this.courseCode, round: this.round }, peer);
    });
    r.onLeave((peer) => {
      const m = this.members.get(peer);
      this.members.delete(peer);
      if (m) this.emit('leave', { peer, m });
      this.emit('change');
    });
    r.on('hello', (d, peer) => {
      if (!d || typeof d !== 'object') return;
      const fresh = !this.members.has(peer);
      const m = this.members.get(peer) || { status: 'here' };
      Object.assign(m, {
        uid: String(d.uid || peer).slice(0, 16), name: String(d.name || 'friend').slice(0, 14), color: (d.color | 0) % 8, fit: (Number(d.fit) || 0) >>> 0,
        stance: d.stance === 'goofy' ? 'goofy' : 'regular', claim: !!d.host,
      });
      this.members.set(peer, m);
      if (fresh) { r.send('hello', this.hello(), peer); this.emit('join', { peer, m }); }
      else this.emit('update', { peer, m });
      if (fresh && this.isHost() && this.courseCode) r.send('course', { code: this.courseCode, round: this.round }, peer);
      this.emit('change');
    });
    r.on('course', (d, peer) => {
      if (!d || typeof d.code !== 'string') return;
      if (!this.fromHost(peer)) return;
      this.round = d.round | 0;
      if (d.code !== this.courseCode) { this.courseCode = d.code; this.results.clear(); this.emit('course', d.code); }
    });
    r.on('race', (d, peer) => {
      if (!this.fromHost(peer)) return;
      this.round = d.round | 0;
      this.results.clear();
      this.emit('race', { inMs: Math.max(1500, Math.min(6000, +d.inMs || 4000)) });
    });
    r.on('fin', (d, peer) => {
      const m = this.members.get(peer);
      if (!m || !d) return;
      this.results.set(m.uid, { name: m.name, time: +d.time, score: +d.score | 0, round: d.round | 0 });
      m.status = fmt(+d.time);
      this.emit('fin', { peer, m, d });
      this.emit('change');
    });
    r.on('trick', (d, peer) => {
      const m = this.members.get(peer);
      if (m && d && typeof d.text === 'string') this.emit('trick', { m, text: d.text.slice(0, 60), points: +d.points | 0 });
    });
    r.on('status', (d, peer) => {
      const m = this.members.get(peer);
      if (m && d && typeof d.s === 'string') { m.status = d.s.slice(0, 12); this.emit('change'); }
    });
    r.onState((f, peer) => {
      if (!f || f.length < STATE_LEN) return;
      for (let i = 0; i < STATE_LEN; i++) if (!Number.isFinite(f[i])) return;
      this.emit('state', { peer, snap: decode(f, this.members.get(peer)) });
    });
    this.connected = true;
    setTimeout(() => this.emit('change'), 0);
    return this;
  }

  hello() { return { uid: this.uid, name: this.me.name, color: this.me.color, fit: this.me.fit >>> 0, stance: this.me.stance, host: this.hosting, v: 1 }; }
  sayHello() { if (this.room) this.room.send('hello', this.hello()); }

  // The host is whoever opened the party. If they leave, the rider with the
  // smallest id takes over, so a party never ends up without one.
  hostUid() {
    const all = [{ uid: this.uid, claim: this.hosting }, ...this.members.values()];
    const claimed = all.filter((m) => m.claim).sort((a, b) => (a.uid < b.uid ? -1 : 1));
    if (claimed.length) return claimed[0].uid;
    return all.map((m) => m.uid).sort()[0];
  }
  isHost() { return this.hostUid() === this.uid; }
  fromHost(peer) { const m = this.members.get(peer); return m && m.uid === this.hostUid(); }

  setCourse(code) {
    this.courseCode = code;
    this.results.clear();
    if (this.isHost() && this.room) this.room.send('course', { code, round: this.round });
  }

  startRace(inMs = 4500) {
    if (!this.isHost()) return;
    this.round++;
    this.results.clear();
    this.room.send('race', { inMs, round: this.round });
    this.emit('race', { inMs });
  }

  finished(result) {
    this.results.set(this.uid, { name: this.me.name, time: result.time, score: result.score, round: this.round });
    if (this.room) this.room.send('fin', { time: result.time, score: result.score, round: this.round });
  }
  trick(text, points) { if (this.room) this.room.send('trick', { text, points }); }
  status(s) { if (this.room && s !== this._lastStatus) { this._lastStatus = s; this.room.send('status', { s }); } }

  // Called every frame with the local avatar.
  tick(dt, a, runT) {
    if (!this.room) return;
    this.sendAcc += dt;
    if (this.sendAcc < 1 / SEND_HZ) return;
    this.sendAcc = 0;
    if (!this.room.peers().length) return;
    encode(this.buf, a, runT);
    this.room.sendState(this.buf);
  }

  // my place on the start line: everyone sorts the same ids the same way
  slot() {
    const ids = [this.uid, ...[...this.members.values()].map((m) => m.uid).filter(Boolean)].sort();
    return Math.max(0, ids.indexOf(this.uid));
  }

  roster() {
    const host = this.hostUid();
    const list = [{ name: this.me.name, color: this.me.color, me: true, host: host === this.uid }];
    for (const m of this.members.values()) list.push({ name: m.name, color: m.color, me: false, host: host === m.uid, status: m.status });
    return list;
  }

  board() {
    const rows = [...this.results.values()];
    for (const m of this.members.values()) if (!this.results.has(m.uid)) rows.push({ name: m.name, time: null, score: null });
    if (!this.results.has(this.uid)) rows.push({ name: this.me.name, time: null, score: null });
    return rows.sort((a, b) => (a.time == null) - (b.time == null) || a.time - b.time);
  }

  statusText() {
    if (this.error) return this.error;
    if (!this.connected) return 'finding the others…';
    const n = this.members.size;
    if (!n) return this.local ? 'waiting (local test mode)…' : 'waiting for friends… they can open your invite link';
    return `${n + 1} riders · ${this.isHost() ? 'you pick the course' : 'host picks the course'}`;
  }

  leave() { if (this.room) this.room.leave(); this.room = null; this.connected = false; }
}

const fmt = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`; };

function encode(f, a, runT) {
  const v = a.view, r = a.rider;
  f[0] = performance.now() % 1e7;
  f[1] = Math.max(0, MODES.indexOf(v.mode));
  f[2] = r.vel.x; f[3] = r.vel.y; f[4] = r.vel.z;
  f[5] = a.q.x; f[6] = a.q.y; f[7] = a.q.z; f[8] = a.q.w;
  f[9] = r.skid; f[10] = r.carving; f[11] = r.edge; f[12] = r.groomed ? 1 : 0;
  f[13] = a.tracker ? a.tracker.score : 0;
  f[14] = r.pos.z;
  f[15] = runT;
  f.set(a.joints, 16);
}

function decode(f, m) {
  return {
    sent: f[0],
    mode: MODES[f[1] | 0] || 'ride',
    vel: new THREE.Vector3(f[2], f[3], f[4]),
    q: new THREE.Quaternion(f[5], f[6], f[7], f[8]).normalize(),
    skid: f[9], carving: f[10], edge: f[11], groomed: f[12] > 0.5,
    score: f[13], s: f[14], runT: f[15],
    joints: f.slice(16, 16 + JOINT_COUNT * 3),
    member: m,
  };
}
