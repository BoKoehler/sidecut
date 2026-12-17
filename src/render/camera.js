// Chase camera: follows the direction of travel (not the board, which spins),
// lags a touch in the air so jumps feel big, and never dips into the snow.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

export class ChaseCamera {
  constructor(camera, course) {
    this.cam = camera;
    this.course = course;
    this.heading = new THREE.Vector3(0, 0, 1);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.lookVel = new THREE.Vector3();
    this.roll = 0;
    this.fov = 64;
    this.shake = 0;
    this.groundY = 0;
    this.init = false;
    this.mode = 'chase';     // 'chase' | 'orbit' (menu) | 'crash'
    this.orbitT = 0;
    this._t = new THREE.Vector3(); this._d = new THREE.Vector3();
  }

  snap() { this.init = false; }

  addShake(a) { this.shake = Math.min(1, this.shake + a); }

  // target: { pos, vel, mode, speed, carving, edge, airHeight }
  update(t, dt) {
    const cam = this.cam;
    const sp = Math.hypot(t.vel.x, t.vel.z);
    if (this.mode === 'orbit') {
      // title shot: drift in front of the rider, who sits right of centre
      this.orbitT += dt * 0.09;
      const a = Math.sin(this.orbitT) * 0.75;           // swing across the front
      const r = 6.2;
      const p = this._t.set(t.pos.x + Math.sin(a) * r, t.pos.y + 0.5, t.pos.z + Math.cos(a) * r);
      const gy = this.course.heightAt(p.x, p.z) + 1.2;
      if (p.y < gy) p.y = gy;
      cam.position.copy(p);
      cam.up.copy(UP);
      cam.lookAt(t.pos.x, t.pos.y + 0.9, t.pos.z);
      cam.rotateY(0.24);                                   // pan left: rider ends up on the right
      if (cam.fov !== 48) { cam.fov = 48; cam.updateProjectionMatrix(); }
      this.init = false;
      return;
    }
    // heading follows horizontal velocity; hold it when slow, in the air or crashing
    if (sp > 1.5 && t.mode !== 'crash') {
      const want = this._d.set(t.vel.x, 0, t.vel.z).normalize();
      const k = 1 - Math.exp(-(t.mode === 'air' ? 0.9 : 2.1) * dt);   // slow swing: turns read as arcs, not snaps
      this.heading.lerp(want, k).normalize();
    }
    // in the air the camera hangs back and stays low, so the rider climbs the
    // frame and you can see the landing coming
    const air = t.mode === 'air' ? Math.max(0, t.airHeight - 0.3) : 0;
    this.airAmt = (this.airAmt || 0) + (Math.min(air, 4) - (this.airAmt || 0)) * (1 - Math.exp(-(air > (this.airAmt || 0) ? 2.5 : 4) * dt));
    const A = this.airAmt;
    // offsets are relative to the rider, so the camera never trails further
    // behind at speed: springs only smooth changes of heading and height
    const dist = 3.8 + Math.min(sp, 25) * 0.07 + A * 0.55;
    const height = 1.3 + Math.min(sp, 25) * 0.016;
    const off = this._t.copy(this.heading).multiplyScalar(-dist);
    off.y = height - A * 0.62 + (t.mode === 'crash' ? 0.8 : 0);
    const lookOff = this._d.copy(this.heading).multiplyScalar(3.5 + A * 0.4);
    lookOff.y = 0.15 - Math.min(0.6, sp * 0.015) - A * 0.28;

    if (!this.init) {
      this.off = (this.off || new THREE.Vector3()).copy(off); this.vel.set(0, 0, 0);
      this.lookOff = (this.lookOff || new THREE.Vector3()).copy(lookOff); this.lookVel.set(0, 0, 0);
      this.py = t.pos.y + off.y;
      this.init = true;
    }
    // critically damped springs
    const spring = (x, v, target, w) => {
      const f = 1 + 2 * dt * w, oo = w * w, hoo = dt * oo, hhoo = dt * hoo;
      const det = 1 / (f + hhoo);
      const vx = (v.x + hoo * (target.x - x.x)) * det, vy = (v.y + hoo * (target.y - x.y)) * det, vz = (v.z + hoo * (target.z - x.z)) * det;
      v.set(vx, vy, vz);
      x.addScaledVector(v, dt);
    };
    spring(this.off, this.vel, off, t.mode === 'crash' ? 5 : 6.2);
    spring(this.lookOff, this.lookVel, lookOff, 7.5);
    // height: on the snow the camera rides along with the rider's own climb or
    // drop and only smooths out bumps; in the air it holds back so the rider
    // climbs the frame
    if (t.mode !== 'air') this.py += t.vel.y * dt;
    this.py += (t.pos.y + off.y - this.py) * (1 - Math.exp(-(t.mode === 'air' ? 3.0 : 5.5) * dt));
    this.pos.set(t.pos.x + this.off.x, this.py, t.pos.z + this.off.z);
    this.look.copy(t.pos).add(this.lookOff);

    // keep clear of the snow (and trees don't matter: we're on the piste)
    const gy = this.course.heightAt(this.pos.x, this.pos.z) + 0.9;
    if (this.pos.y < gy) this.pos.y = gy;

    // lean into carves a little
    const rollT = -Math.max(-1, Math.min(1, t.edge / 1.0)) * 0.075 * (t.mode === 'ride' ? 1 : 0) * Math.min(1, sp / 10);
    this.roll += (rollT - this.roll) * (1 - Math.exp(-2.5 * dt));

    // shake
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const sh = this.shake * this.shake * 0.12;
    const time = performance.now() / 1000;
    cam.position.copy(this.pos);
    cam.position.x += Math.sin(time * 47) * sh; cam.position.y += Math.sin(time * 61 + 1) * sh;
    cam.up.copy(UP);
    cam.lookAt(this.look);
    cam.rotateZ(this.roll);
    const fovT = 58 + Math.min(1, sp / 28) * 12 + A * 1.5;
    this.fov += (fovT - this.fov) * (1 - Math.exp(-2 * dt));
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
