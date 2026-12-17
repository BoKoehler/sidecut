// A chunky, puffy-jacket rider built from capsules hung on the 15-joint
// skeleton the engine solves (or the ragdoll, after a slam). The same model
// draws local and remote riders.
import * as THREE from 'three';
import { inkMaterial, flatMaterial } from './materials.js';
import { setInkId, LAYER_NO_OUTLINE } from './pipeline.js';
import { J } from '../engine/pose.js';
import { JACKETS } from './palette.js';
import { paintCanvas, wobblyRect, letter, seeded } from './geom.js';

const Y = new THREE.Vector3(0, 1, 0);

function capsule(r, len, radial = 8) {
  const g = new THREE.CapsuleGeometry(r, len, 3, radial);
  return g; // centred, along Y
}

// Board outline with real sidecut and kicked nose/tail.
function boardGeometry() {
  const L = 1.56, W = 0.27, waist = 0.245, tip = 0.13;
  const shape = new THREE.Shape();
  const half = L / 2;
  const pts = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const z = -half + tip + (L - 2 * tip) * i / n;
    const t = (z) / (half - tip);
    const w = waist / 2 + (W - waist) / 2 * t * t;
    pts.push([w, z]);
  }
  shape.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts) shape.lineTo(p[0], p[1]);
  shape.absarc(0, half - tip, W / 2, 0, Math.PI, false);
  for (let i = pts.length - 1; i >= 0; i--) shape.lineTo(-pts[i][0], pts[i][1]);
  shape.absarc(0, -half + tip, W / 2, Math.PI, Math.PI * 2, false);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.006, bevelSegments: 1, curveSegments: 10 });
  // shape is in XY; lay it flat: X across, Z along, Y up
  g.rotateX(Math.PI / 2);
  g.translate(0, 0.022, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const k = Math.max(0, Math.abs(z) - (half - 0.2));
    p.setY(i, p.getY(i) + k * k * 2.2);
  }
  g.computeVertexNormals();
  return g;
}

function boardTexture(colors, seed) {
  const rnd = seeded(seed);
  return paintCanvas(64, 512, (ctx, W, H) => {
    ctx.fillStyle = colors.board; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f2ead8';
    ctx.fillRect(0, H * 0.46, W, 18);
    ctx.fillStyle = 'rgba(31,36,51,0.85)';
    for (let i = 0; i < 9; i++) ctx.fillRect(W * 0.2 + rnd() * W * 0.6, 40 + rnd() * (H - 80), 3 + rnd() * 4, 3 + rnd() * 4);
  });
}

export class RiderModel {
  constructor({ colorIndex = 0, name = '', showTag = false } = {}) {
    this.group = new THREE.Group();
    this.colors = JACKETS[colorIndex % JACKETS.length];
    const c = this.colors;
    const jacket = inkMaterial({ color: c.jacket, hatchFreq: 16 });
    const pants = inkMaterial({ color: c.pants, hatchFreq: 16, hatchAmt: 0.5 });
    const hat = inkMaterial({ color: c.hat, hatchFreq: 18 });
    const skin = inkMaterial({ color: '#e6b48f', hatchFreq: 18 });
    const dark = inkMaterial({ color: '#2b2f45', hatchAmt: 0.3 });
    const lens = inkMaterial({ color: '#e8772e', shadow: '#9c3d1d', hatchAmt: 0 });
    const mitt = inkMaterial({ color: '#2b2f45', hatchAmt: 0.3 });
    this.materials = [jacket, pants, hat, skin, dark, lens, mitt];

    const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; this.group.add(m); return m; };
    this.thighF = add(capsule(0.085, 0.3), pants);
    this.thighB = add(capsule(0.085, 0.3), pants);
    this.shinF = add(capsule(0.075, 0.3), pants);
    this.shinB = add(capsule(0.075, 0.3), pants);
    this.upperF = add(capsule(0.07, 0.17), jacket);
    this.upperB = add(capsule(0.07, 0.17), jacket);
    this.foreF = add(capsule(0.064, 0.16), jacket);
    this.foreB = add(capsule(0.064, 0.16), jacket);
    this.mittF = add(new THREE.SphereGeometry(0.078, 10, 8), mitt);
    this.mittB = add(new THREE.SphereGeometry(0.078, 10, 8), mitt);
    const torso = new THREE.CapsuleGeometry(0.16, 0.2, 4, 12);
    torso.scale(1.25, 1, 0.92);
    this.torso = add(torso, jacket);
    this.hips = add(new THREE.CapsuleGeometry(0.13, 0.12, 3, 10).rotateZ(Math.PI / 2), pants);
    this.collar = add(new THREE.CylinderGeometry(0.085, 0.12, 0.12, 10), jacket);
    this.head = new THREE.Group();
    this.group.add(this.head);
    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.128, 14, 10), skin);
    headMesh.scale.set(1, 1.08, 1);
    this.head.add(headMesh);
    const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.126, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hat);
    beanie.position.y = 0.02;
    this.head.add(beanie);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.026, 6, 16), hat);
    cuff.rotation.x = Math.PI / 2; cuff.position.y = 0.035;
    this.head.add(cuff);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.121, 0.018, 5, 18), dark);
    strap.rotation.x = Math.PI / 2; strap.position.y = 0.0; strap.scale.set(1, 1, 1);
    this.head.add(strap);
    const goggles = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.1, 3, 8).rotateZ(Math.PI / 2), lens);
    goggles.position.set(0, 0.0, 0.105);
    goggles.scale.set(1, 1, 0.55);
    this.head.add(goggles);
    this.pom = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), hat);
    this.group.add(this.pom);
    this.pomPos = new THREE.Vector3(); this.pomVel = new THREE.Vector3(); this.pomInit = false;
    this.head.children.forEach((m) => { m.frustumCulled = false; });

    // board
    const tex = boardTexture(c, colorIndex * 31 + 7);
    const boardMat = inkMaterial({ color: c.board, hatchAmt: 0.4 });
    this.board = new THREE.Group();
    const deck = new THREE.Mesh(boardGeometry(), boardMat);
    this.board.add(deck);
    const topsheet = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 1.1), flatMaterial('#ffffff', { map: tex }));
    topsheet.rotation.x = -Math.PI / 2; topsheet.position.y = 0.047;
    topsheet.visible = false;
    this.board.add(topsheet);
    for (const z of [-0.25, 0.25]) {
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.13, 0.3), dark);
      boot.position.set(0, 0.105, z);
      boot.rotation.y = z > 0 ? 0.2 : -0.1;
      this.board.add(boot);
      const binding = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.28), mitt);
      binding.position.set(0, 0.06, z);
      binding.rotation.y = boot.rotation.y;
      this.board.add(binding);
    }
    this.board.children.forEach((m) => { m.frustumCulled = false; });
    this.group.add(this.board);

    // hatched blob shadow (no outline)
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
      uniforms: { uAlpha: { value: 0.5 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform float uAlpha; varying vec2 vUv; varying vec3 vW;
        void main(){
          vec2 p = vUv * 2.0 - 1.0; float r = length(p);
          if (r > 1.0) discard;
          float h = abs(fract((vW.x + vW.z) * 7.0) - 0.5);
          float hatch = 1.0 - smoothstep(0.18, 0.28, h);
          float a = (1.0 - smoothstep(0.55, 1.0, r)) * (0.55 + 0.45 * hatch) * uAlpha;
          gl_FragColor = vec4(0.29, 0.36, 0.5, a);
        }`,
    }));
    this.shadow.layers.set(LAYER_NO_OUTLINE);
    this.shadow.frustumCulled = false;
    this.shadowRoot = new THREE.Group();
    this.shadowRoot.add(this.shadow);

    setInkId(this.group, 3 + colorIndex);

    this.tag = null;
    if (showTag) this.setName(name);

    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Vector3(); this._d = new THREE.Vector3();
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this.toeSign = -1;
  }

  setName(name) {
    if (this.tag) { this.group.remove(this.tag); this.tag.material.map.dispose(); }
    if (!name) { this.tag = null; return; }
    const rnd = seeded(name.length * 97 + name.charCodeAt(0));
    const tex = paintCanvas(256, 80, (ctx, W, H) => {
      ctx.fillStyle = this.colors.jacket; wobblyRect(ctx, 6, 8, W - 12, H - 16, rnd, 6); ctx.fill();
      ctx.strokeStyle = '#1f2433'; ctx.lineWidth = 4; ctx.stroke();
      letter(ctx, name.slice(0, 12), W / 2, H / 2 + 2, 36, rnd, { weight: 700, color: '#f4eee0' });
    });
    // fixed size on screen (a little paper label)
    const sm = new THREE.SpriteMaterial({ map: tex, depthTest: true, depthWrite: false, sizeAttenuation: false, transparent: true });
    this.tag = new THREE.Sprite(sm);
    this.tag.scale.set(0.15, 0.047, 1);
    this.tag.center.set(0.5, 0);
    this.tag.layers.set(LAYER_NO_OUTLINE);
    this.group.add(this.tag);
  }

  // orient a capsule mesh (built along Y) between two points
  bone(mesh, a, b) {
    const d = this._a.copy(b).sub(a);
    const len = d.length();
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    if (len > 1e-5) mesh.quaternion.setFromUnitVectors(Y, d.multiplyScalar(1 / len));
  }

  // j: array of 15 {x,y,z}; boardQuat: THREE.Quaternion or null (ragdoll)
  update(j, boardQuat, dt, ground) {
    const v = (i, out) => out.set(j[i].x, j[i].y, j[i].z);
    const A = this._b, B = this._c, C = this._d;
    const pel = v(J.pelvis, new THREE.Vector3()), chest = v(J.chest, new THREE.Vector3());
    const nose = v(J.nose, new THREE.Vector3()), tail = v(J.tail, new THREE.Vector3());
    const along = nose.clone().sub(tail).normalize();
    // hips either side of the pelvis along the board
    const hipF = pel.clone().addScaledVector(along, 0.1), hipB = pel.clone().addScaledVector(along, -0.1);
    this.bone(this.thighF, hipF, v(J.kneeF, A));
    this.bone(this.shinF, v(J.kneeF, A), v(J.footF, B));
    this.bone(this.thighB, hipB, v(J.kneeB, A));
    this.bone(this.shinB, v(J.kneeB, A), v(J.footB, B));
    this.bone(this.upperF, v(J.shoulderF, A), v(J.elbowF, B));
    this.bone(this.foreF, v(J.elbowF, A), v(J.handF, B));
    this.bone(this.upperB, v(J.shoulderB, A), v(J.elbowB, B));
    this.bone(this.foreB, v(J.elbowB, A), v(J.handB, B));
    this.mittF.position.copy(v(J.handF, A));
    this.mittB.position.copy(v(J.handB, A));

    // torso: full basis from spine + shoulder line
    const spine = chest.clone().sub(pel);
    const sl = spine.length() || 1; spine.multiplyScalar(1 / sl);
    const shoulder = v(J.shoulderF, A).sub(v(J.shoulderB, B));
    shoulder.addScaledVector(spine, -shoulder.dot(spine)).normalize();
    const face = new THREE.Vector3().crossVectors(shoulder, spine).multiplyScalar(-this.toeSign);
    // right-handed frame: x = shoulder line, y = spine, z = x cross y
    const zAx = new THREE.Vector3().crossVectors(shoulder, spine);
    this._m.makeBasis(shoulder, spine, zAx);
    this.torso.quaternion.setFromRotationMatrix(this._m);
    this.torso.position.copy(pel).addScaledVector(spine, sl * 0.55);
    this.hips.quaternion.copy(this.torso.quaternion);
    this.hips.position.copy(pel).addScaledVector(spine, 0.02);

    // head looks where the chest faces, tilted toward travel
    const head = v(J.head, A);
    this.collar.quaternion.copy(this.torso.quaternion);
    this.collar.position.copy(chest).addScaledVector(spine, 0.07);
    const fwd = face.normalize();
    const hz = fwd.clone();
    const hx = new THREE.Vector3().crossVectors(spine, hz).normalize();
    const hy = new THREE.Vector3().crossVectors(hz, hx);
    this._m.makeBasis(hx, hy, hz);
    this.head.quaternion.setFromRotationMatrix(this._m);
    this.head.position.copy(head);

    // pom on a spring
    const anchor = this._a.set(0, 0.16, -0.02).applyQuaternion(this.head.quaternion).add(head);
    if (!this.pomInit || this.pomPos.distanceTo(anchor) > 1) { this.pomPos.copy(anchor); this.pomVel.set(0, 0, 0); this.pomInit = true; }
    if (dt > 0) {
      const k = 260, c = 9;
      const acc = anchor.clone().sub(this.pomPos).multiplyScalar(k).addScaledVector(this.pomVel, -c);
      acc.y -= 9.81;
      this.pomVel.addScaledVector(acc, Math.min(dt, 1 / 30));
      this.pomPos.addScaledVector(this.pomVel, Math.min(dt, 1 / 30));
      const off = this.pomPos.clone().sub(anchor);
      if (off.length() > 0.07) this.pomPos.copy(anchor).addScaledVector(off.normalize(), 0.07);
    }
    this.pom.position.copy(this.pomPos);

    // board
    this.board.position.copy(nose).add(tail).multiplyScalar(0.5);
    if (boardQuat) {
      this.board.quaternion.copy(boardQuat);
      // the engine's board frame has its base 3 cm under nose/tail joints
      this.board.position.addScaledVector(this._a.set(0, 1, 0).applyQuaternion(boardQuat), -0.03);
    } else {
      // ragdoll: rebuild a frame from nose/tail and the feet
      const fwdB = along;
      const up = v(J.footF, A).add(v(J.footB, B)).multiplyScalar(0.5).sub(this.board.position);
      up.addScaledVector(fwdB, -up.dot(fwdB)).normalize();
      const x = new THREE.Vector3().crossVectors(up, fwdB);
      this._m.makeBasis(x, up, fwdB);
      this.board.quaternion.setFromRotationMatrix(this._m);
    }

    if (this.tag) this.tag.position.copy(head).y += 0.3;

    // shadow on the snow
    if (ground) {
      const h = Math.max(0, this.board.position.y - ground.y);
      const s = 1 + h * 0.12;
      this.shadowRoot.position.set(this.board.position.x, ground.y + 0.03, this.board.position.z);
      this._q.setFromUnitVectors(Y, ground.n);
      this.shadowRoot.quaternion.copy(this._q);
      this.shadow.rotation.set(-Math.PI / 2, 0, 0);
      const yaw = Math.atan2(along.x, along.z);
      this.shadow.rotation.z = yaw;
      this.shadow.scale.set(0.75 * s, 1.75 * s, 1);
      this.shadow.material.uniforms.uAlpha.value = 0.55 * Math.max(0.15, 1 - h / 10);
    }
  }

  setVisible(v) { this.group.visible = v; this.shadowRoot.visible = v; }

  dispose() {
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const m of this.materials) m.dispose();
  }
}
