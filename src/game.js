// The game: one course, your rider, anyone else on the hill (friends over the
// network or local bots), the camera, and the fixed-step loop that ties the
// engine to the renderer.
import * as THREE from 'three';
import { generateCourse } from './engine/course.js';
import { Rider, MODE } from './engine/rider.js';
import { TrickTracker } from './engine/tricks.js';
import { Bot } from './engine/bot.js';
import { PHYS_DT } from './engine/config.js';
import { makeRng, hashString } from './engine/rng.js';
import { JOINT_COUNT } from './engine/pose.js';
import { InkPipeline } from './render/pipeline.js';
import { shared } from './render/materials.js';
import { buildTerrain } from './render/terrain.js';
import { buildProps } from './render/props.js';
import { buildSky } from './render/sky.js';
import { buildRange } from './render/range.js';
import { RiderModel } from './render/riderModel.js';
import { Spray, Tracks, riderSpray, burst } from './render/effects.js';
import { ChaseCamera } from './render/camera.js';

const BOT_NAMES = ['Pika', 'Wren', 'Moose', 'Tern', 'Vole', 'Lynx', 'Hare'];

// What the renderer needs to draw a rider, from local physics or the network.
export class Avatar {
  constructor(game, { id, name, color, fit = 0, local = false, rider = null, bot = null }) {
    this.id = id; this.name = name; this.color = color; this.fit = fit; this.local = local;
    this.rider = rider; this.bot = bot;
    this.model = new RiderModel({ colorIndex: color, name, fit, showTag: !local });
    this.model.toeSign = rider ? rider.toeSign : -1;
    this.tracks = new Tracks();
    this.joints = new Float32Array(JOINT_COUNT * 3);
    this.prevJoints = new Float32Array(JOINT_COUNT * 3);
    this.q = new THREE.Quaternion(); this.prevQ = new THREE.Quaternion();
    this.view = {
      mode: 'ride', vel: new THREE.Vector3(), boardPos: new THREE.Vector3(), pos: new THREE.Vector3(), q: new THREE.Quaternion(),
      skid: 0, carving: 0, edge: 0, groomed: true, speed: 0, air: 0,
    };
    this.jv = Array.from({ length: JOINT_COUNT }, () => new THREE.Vector3());
    this.snaps = [];       // network snapshots
    this.carry = 0;
    this.tracker = rider ? new TrickTracker(rider) : null;
    this.input = { x: 0, y: 0, q: 0, jump: false, tuck: false, grab: 0, respawn: false };
    this.run = null;
    game.scene.add(this.model.group, this.model.shadowRoot, this.tracks.mesh);
  }

  capture(into) {
    const j = this.rider.joints;
    for (let i = 0; i < JOINT_COUNT; i++) { into[i * 3] = j[i].x; into[i * 3 + 1] = j[i].y; into[i * 3 + 2] = j[i].z; }
  }

  remove(game) {
    game.scene.remove(this.model.group, this.model.shadowRoot, this.tracks.mesh);
    this.model.dispose();
    this.tracks.mesh.geometry.dispose();
  }
}

export class Game {
  constructor(canvas, settings) {
    this.settings = settings;
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    renderer.setPixelRatio(1);
    renderer.autoClear = false;
    this.renderer = renderer;
    this.pipeline = new InkPipeline(renderer);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(64, 1, 0.25, 2600);
    this.sky = buildSky(7);
    this.scene.add(this.sky);
    this.spray = new Spray();
    this.scene.add(this.spray.points);
    this.avatars = new Map();
    this.local = null;
    this.course = null;
    this.terrain = null; this.props = null;
    this.acc = 0;
    this.time = 0;
    this.last = performance.now();
    this.listeners = {};
    this.paused = false;
    this.frozen = false;     // held at the start gate (race countdown)
    this.timeScale = 1;      // < 1 for slow motion (debug / replays)
    this.frameMs = 16;
    this.keyboard = null;
    this.flash = 0;
    this.fade = 0;
    this.fps = 60;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  on(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, data) { for (const fn of this.listeners[name] || []) fn(data); }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.quality === 'high' ? 2 : 1.5);
    this.renderer.setSize(w, h, false);
    this.renderer.setPixelRatio(1);
    this.canvas.width = Math.floor(w * dpr); this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.renderer.setViewport(0, 0, this.canvas.width, this.canvas.height);
    this.pipeline.scale = this.settings.quality === 'low' ? 0.7 : 1;
    this.pipeline.setSamples(this.settings.quality === 'low' ? 0 : 4);
    this.pipeline.setSize(w, h, dpr);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.spray.setViewport(h * dpr * this.pipeline.scale);
  }

  // ------------------------------------------------------------ course
  loadCourse(code) {
    if (this.terrain) {
      this.scene.remove(this.terrain, this.props, this.range);
      for (const obj of [this.terrain, this.props, this.range]) obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    const t0 = performance.now();
    this.course = generateCourse(code);
    this.terrain = buildTerrain(this.course);
    this.props = buildProps(this.course);
    this.range = buildRange(this.course);
    this.scene.add(this.terrain, this.props, this.range);
    this.sky.material.uniforms.uSeed.value = (this.course.seed % 997) / 37;
    if (this.chase) this.chase.course = this.course; else this.chase = new ChaseCamera(this.camera, this.course);
    for (const a of this.avatars.values()) {
      if (a.rider) { a.rider.course = a.rider.ragdoll && a.rider.course ? this.course : this.course; }
      a.tracks.reset();
    }
    this.buildMs = performance.now() - t0;
    return this.course;
  }

  // ------------------------------------------------------------ riders
  addLocal({ name, color, fit = 0, stance, realism }) {
    const rider = new Rider(this.course, { stance, realism, rng: makeRng(hashString(name + Date.now())).next });
    const a = new Avatar(this, { id: 'me', name, color, fit, local: true, rider });
    this.local = a;
    this.avatars.set('me', a);
    this.toStart(a);
    return a;
  }

  setBots(n) {
    for (const [id, a] of this.avatars) if (a.bot) { a.remove(this); this.avatars.delete(id); }
    for (let i = 0; i < n; i++) {
      const rng = makeRng(hashString('bot' + i + this.course.code));
      const rider = new Rider(this.course, { stance: i % 2 ? 'goofy' : 'regular', realism: 1, rng: rng.next });
      const bot = new Bot(rider, { weave: 4 + i * 3, style: rng.next(), rng: rng.next, popKickers: true, tricks: true, tuck: i === 0 });
      const a = new Avatar(this, { id: 'bot' + i, name: BOT_NAMES[i % BOT_NAMES.length], color: (this.local ? this.local.color + 1 + i : i) % 8, fit: hashString('fit' + i), rider, bot });
      this.avatars.set(a.id, a);
      a.slot = i + 1;
      this.toStart(a);
      a.delay = 1.5 + i * 1.8;
    }
  }

  // Where a rider stands on the start deck: rows of five, side by side.
  gateSpot(slot = 0) {
    const row = Math.floor(slot / 5), col = slot % 5;
    return { s: this.course.startS - 4 - row * 2.6, d: [0, 2.2, -2.2, 4.4, -4.4][col] };
  }

  // Put a rider on the start deck and reset their run.
  toStart(a) {
    const c = this.course;
    const g = this.gateSpot(a.slot);
    a.rider.course = c;
    a.rider.spawn(g.s, g.d, 0);
    a.rider.lastSafeS = c.startS;
    a.tracker && a.tracker.reset();
    a.tracks.reset();
    a.run = { started: false, finished: false, t: 0, startedAt: 0, result: null };
    a.capture(a.joints); a.prevJoints.set(a.joints);
    a.q.set(a.rider.q.x, a.rider.q.y, a.rider.q.z, a.rider.q.w); a.prevQ.copy(a.q);
    if (a.local && this.chase) this.chase.snap();
  }

  addRemote(id, info) {
    if (this.avatars.has(id)) return this.avatars.get(id);
    const a = new Avatar(this, { id, name: info.name || 'friend', color: info.color | 0, fit: info.fit >>> 0 });
    a.model.toeSign = info.stance === 'goofy' ? 1 : -1;
    this.avatars.set(id, a);
    return a;
  }

  removeRemote(id) {
    const a = this.avatars.get(id);
    if (!a) return;
    a.remove(this);
    this.avatars.delete(id);
  }

  // ------------------------------------------------------------ loop
  start(keyboard) {
    this.keyboard = keyboard;
    const loop = (now) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stepRider(a, dt) {
    const r = a.rider;
    a.prevJoints.set(a.joints);
    a.prevQ.copy(a.q);
    let input = a.input;
    if (a.bot) {
      if (a.delay > 0) {
        a.delay -= dt;
        input = { x: 0, y: 0, q: 0, jump: false, tuck: false, grab: 0 };
        if (a.delay <= 0) r.push(3.6);
      }
      else input = a.bot.update(dt);
    }
    r.step(input, dt);
    input.respawn = false;
    const events = r.drainEvents();
    if (a.tracker) a.tracker.update(events, dt);
    for (const e of events) this.onRiderEvent(a, e);
    a.capture(a.joints);
    a.q.set(r.q.x, r.q.y, r.q.z, r.q.w);
    // run timing
    const run = a.run;
    if (run) {
      const s = r.pos.z;
      if (!run.started && s > this.course.startS + 5) { run.started = true; run.t = 0; this.emit('runStart', a); }
      if (run.started && !run.finished) {
        run.t += dt;
        if (s > this.course.finishS) {
          run.finished = true;
          if (a.tracker) a.tracker.bank();
          run.result = { time: run.t, score: a.tracker ? a.tracker.score : 0, best: a.tracker ? a.tracker.best : null, stats: a.tracker ? { ...a.tracker.stats } : null };
          this.emit('finish', a);
        }
      }
    }
  }

  onRiderEvent(a, e) {
    const r = a.rider;
    if (e.type === 'land') {
      const p = r.boardPos;
      const power = Math.min(2, 0.4 + e.efh * 0.5);
      burst(this.spray, p.x, p.y, p.z, r.vel.x, r.vel.z, Math.round(14 + e.efh * 10), power);
      if (a.local) this.chase.addShake(Math.min(0.9, e.efh * 0.18 + (e.quality === 'sketchy' ? 0.25 : 0)));
    } else if (e.type === 'crash') {
      const p = r.pos;
      burst(this.spray, p.x, p.y - 0.5, p.z, r.vel.x, r.vel.z, 60, 1.6);
      if (a.local) this.chase.addShake(0.8);
    } else if (e.type === 'spawn' || e.type === 'reset') {
      a.tracks.reset();
      if (a.local) this.chase.snap();
    }
    this.emit('riderEvent', { avatar: a, e });
  }

  frame(now) {
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!(dt > 0)) dt = 0;
    this.fps += (1 / Math.max(Math.min(dt, 0.1), 1e-3) - this.fps) * 0.05;
    if (dt > 0 && dt < 1) this.frameMs += (dt * 1000 - this.frameMs) * 0.04;   // real frame time, for auto quality
    dt = Math.min(dt, 0.1) * this.timeScale;
    this.time += dt;
    if (!this.course) return;

    const kb = this.keyboard;
    const me = this.local;
    if (me && kb && !this.paused) {
      kb.read(me.input);
      if (this.frozen) { me.input.x = me.input.y = me.input.q = 0; me.input.jump = me.input.tuck = false; me.input.grab = 0; }
      if (kb.hit('reset')) me.input.respawnQueued = true;
    }
    if (!this.paused) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= PHYS_DT && steps < 12) {
        if (me && me.input.respawnQueued) { me.input.respawn = true; me.input.respawnQueued = false; }
        for (const a of this.avatars.values()) if (a.rider) {
          if (a.local && this.frozen) { this.holdAtGate(a); continue; }
          this.stepRider(a, PHYS_DT);
        }
        this.acc -= PHYS_DT;
        steps++;
      }
      if (steps >= 12) this.acc = 0;
    }
    if (kb) kb.consume();
    const alpha = this.paused ? 1 : this.acc / PHYS_DT;

    // interpolate and pose every rider
    for (const a of this.avatars.values()) {
      if (a.rider) this.viewFromRider(a, alpha);
      else this.viewFromNet(a, now);
      this.drawAvatar(a, dt);
    }
    this.spray.update(dt);

    // camera
    if (me) {
      const v = me.view;
      const ground = this.course.heightAt(v.pos.x, v.pos.z);
      this.chase.update({ pos: v.pos, vel: v.vel, mode: v.mode, speed: v.speed, edge: v.edge, airHeight: v.pos.y - ground }, dt);
    }
    if (this.camOverride) this.camOverride(this.camera);   // dev hook for screenshots
    this.sky.position.copy(this.camera.position);

    shared.uTime.value = this.time;
    shared.uBoil.value = Math.floor(this.time * 8);
    const sp = me ? me.view.speed : 0;
    const speedLines = Math.max(0, Math.min(1, (sp - 18) / 12));
    const post = this.pipeline.post.uniforms;
    post.uSpeedLines.value += (speedLines - post.uSpeedLines.value) * Math.min(1, dt * 4);
    this.flash = Math.max(0, this.flash - dt * 3);
    post.uFlash.value = this.flash * 0.7;
    post.uFade.value = this.fade;
    this.pipeline.render(this.scene, this.camera);
    this.emit('frame', dt);
  }

  holdAtGate(a) {
    const r = a.rider;
    a.prevJoints.set(a.joints);
    const g = this.gateSpot(a.slot);
    r.spawn(g.s, g.d, 0);
    r.solvePose(PHYS_DT);
    r.drainEvents();
    a.capture(a.joints);
    a.q.set(r.q.x, r.q.y, r.q.z, r.q.w); a.prevQ.copy(a.q);
  }

  viewFromRider(a, alpha) {
    const r = a.rider, v = a.view;
    for (let i = 0; i < JOINT_COUNT; i++) {
      const k = i * 3;
      a.jv[i].set(
        a.prevJoints[k] + (a.joints[k] - a.prevJoints[k]) * alpha,
        a.prevJoints[k + 1] + (a.joints[k + 1] - a.prevJoints[k + 1]) * alpha,
        a.prevJoints[k + 2] + (a.joints[k + 2] - a.prevJoints[k + 2]) * alpha,
      );
    }
    v.q.copy(a.prevQ).slerp(a.q, alpha);
    v.mode = r.mode;
    v.vel.set(r.vel.x, r.vel.y, r.vel.z);
    v.pos.copy(a.jv[0]);
    v.boardPos.copy(a.jv[13]).add(a.jv[14]).multiplyScalar(0.5);
    v.skid = r.skid; v.carving = r.carving; v.edge = r.edge; v.groomed = r.groomed; v.speed = r.speed;
    v.grab = r.grab;
  }

  // Remote riders are drawn 100 ms in the past, between two snapshots.
  viewFromNet(a, now) {
    const snaps = a.snaps;
    if (!snaps.length) { a.model.setVisible(false); return; }
    a.model.setVisible(true);
    const t = now - 110;
    let i = snaps.length - 1;
    while (i > 0 && snaps[i - 1].at > t) i--;
    const s1 = snaps[i], s0 = snaps[Math.max(0, i - 1)];
    let k = s1.at === s0.at ? 1 : (t - s0.at) / (s1.at - s0.at);
    k = Math.max(0, Math.min(1.25, k));
    const v = a.view;
    for (let j = 0; j < JOINT_COUNT; j++) {
      const o = j * 3;
      a.jv[j].set(
        s0.joints[o] + (s1.joints[o] - s0.joints[o]) * k,
        s0.joints[o + 1] + (s1.joints[o + 1] - s0.joints[o + 1]) * k,
        s0.joints[o + 2] + (s1.joints[o + 2] - s0.joints[o + 2]) * k,
      );
    }
    v.q.copy(s0.q).slerp(s1.q, Math.min(1, k));
    v.mode = s1.mode;
    v.vel.copy(s1.vel);
    v.pos.copy(a.jv[0]);
    v.boardPos.copy(a.jv[13]).add(a.jv[14]).multiplyScalar(0.5);
    v.skid = s1.skid; v.carving = s1.carving; v.edge = s1.edge; v.groomed = s1.groomed; v.speed = s1.vel.length();
    while (snaps.length > 2 && snaps[1].at < t - 400) snaps.shift();
  }

  drawAvatar(a, dt) {
    const v = a.view;
    const c = this.course;
    const bp = v.boardPos;
    const gy = c.heightAt(bp.x, bp.z);
    const n = c.normalAt(bp.x, bp.z, { x: 0, y: 1, z: 0 });
    this._n = this._n || new THREE.Vector3();
    this._n.set(n.x, n.y, n.z);
    a.model.update(a.jv, v.mode === 'crash' ? null : v.q, dt, { y: gy, n: this._n }, v.vel);
    // someone else's rider right in the lens: step out of the shot instead of filling it
    if (!a.local) a.model.setVisible(this.camera.position.distanceToSquared(v.pos) > 1.6 * 1.6);
    // spray + tracks
    riderSpray(this.spray, a, v, dt);
    const onSnow = v.mode === 'ride' && bp.y - gy < 0.25;
    this._bx = this._bx || new THREE.Vector3();
    this._bx.set(1, 0, 0).applyQuaternion(v.q);
    const depth = Math.min(1, 0.35 + v.carving * 0.65 + v.skid * 0.4) * (v.groomed ? 1 : 1.3);
    a.tracks.add(onSnow, bp.x, bp.y, bp.z, this._bx.x, this._bx.z, 0.13 + v.skid * 0.1, depth, c);
    a.tracks.flush();
  }
}
