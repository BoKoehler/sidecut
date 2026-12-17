// Two scene passes (colour, then normals) and one full-screen ink pass that
// draws outlines from depth/normal/id edges, boils them at 8 fps like a
// hand-drawn animation, adds speed lines and prints everything onto paper.
import * as THREE from 'three';
import { normalPassMaterial, shared } from './materials.js';
import { INK } from './palette.js';

export const LAYER_NO_OUTLINE = 1;

export class InkPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.scale = 1;
    const opts = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.colorRT = new THREE.WebGLRenderTarget(4, 4, { ...opts, samples: 4 });
    this.colorRT.depthTexture = new THREE.DepthTexture(4, 4);
    this.colorRT.depthTexture.type = THREE.UnsignedIntType;
    this.normalRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.normalMat = normalPassMaterial();
    this.normalMat.side = THREE.DoubleSide;

    this.post = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.colorRT.texture },
        tDepth: { value: this.colorRT.depthTexture },
        tNormal: { value: this.normalRT.texture },
        uRes: { value: new THREE.Vector2(4, 4) },
        uNear: { value: 0.25 }, uFar: { value: 2600 },
        uLine: { value: 1.25 },
        uBoil: shared.uBoil,
        uTime: shared.uTime,
        uSpeedLines: { value: 0 },
        uFlash: { value: 0 },
        uFade: { value: 0 },
        uInk: { value: new THREE.Vector3(...INK.ink) },
        uPaper: { value: new THREE.Vector3(...INK.paper) },
      },
      depthTest: false, depthWrite: false,
      vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tColor, tDepth, tNormal;
        uniform vec2 uRes; uniform float uNear, uFar, uLine, uBoil, uTime, uSpeedLines, uFlash, uFade;
        uniform vec3 uInk, uPaper;
        varying vec2 vUv;

        float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
        }
        float lin(float d) { return uNear * uFar / (uFar - d * (uFar - uNear)); }

        void main() {
          vec2 px = 1.0 / uRes;
          // line boil: the whole drawing is re-traced 8 times a second
          float b = floor(uBoil);
          vec2 jit = (vec2(vnoise(vUv * uRes / 38.0 + b * 7.31), vnoise(vUv * uRes / 38.0 + b * 3.17 + 19.0)) - 0.5) * 2.4 * px * uLine;
          vec2 uv = vUv + jit;

          float dC = lin(texture2D(tDepth, uv).r);
          vec4 nC4 = texture2D(tNormal, uv);
          vec3 nC = nC4.xyz * 2.0 - 1.0;
          float idC = floor(nC4.a * 255.0 + 0.5);

          // pen width: a bit thicker up close, varies with "pressure" noise
          float press = 0.75 + 0.5 * vnoise(vUv * uRes / 90.0 + b * 1.7);
          float w = uLine * press * mix(1.35, 0.7, smoothstep(4.0, 90.0, dC));
          vec2 o[4];
          o[0] = vec2(w, 0.0) * px; o[1] = vec2(-w, 0.0) * px; o[2] = vec2(0.0, w) * px; o[3] = vec2(0.0, -w) * px;

          float dEdge = 0.0, nEdge = 0.0, iEdge = 0.0;
          float lap = 0.0;
          for (int i = 0; i < 4; i++) {
            float d = lin(texture2D(tDepth, uv + o[i]).r);
            lap += d - dC;
            vec4 n4 = texture2D(tNormal, uv + o[i]);
            vec3 n = n4.xyz * 2.0 - 1.0;
            nEdge = max(nEdge, 1.0 - dot(n, nC));
            float idN = floor(n4.a * 255.0 + 0.5);
            iEdge = max(iEdge, idN != idC ? 1.0 : 0.0);
            dEdge = max(dEdge, (dC - d) / dC);   // only the near side of a depth step gets the line
          }
          // grazing surfaces have steep depth gradients: raise the threshold there
          float facing = clamp(abs(nC.z), 0.05, 1.0);
          float dThr = 0.035 + 0.12 * (1.0 - facing);
          float line = smoothstep(dThr, dThr * 1.8, dEdge);
          line = max(line, smoothstep(0.28, 0.5, nEdge) * 0.85);
          line = max(line, iEdge * step(0.5, idC + 0.0) * 0.9);
          // sky (id 0) gets no lines of its own
          line *= step(0.5, max(idC, 0.0)) ;
          // lines fade into the distance like aerial perspective
          line *= 1.0 - smoothstep(180.0, 1400.0, dC) * 0.7;

          vec3 col = texture2D(tColor, vUv).rgb;
          col = mix(col, uInk, clamp(line, 0.0, 1.0));

          // speed lines: thin ink streaks rushing out of the centre
          if (uSpeedLines > 0.01) {
            vec2 c = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
            float r = length(c);
            float a = atan(c.y, c.x);
            float seg = floor(a * 70.0 / 6.2831);
            float rnd = h12(vec2(seg, floor(uTime * 9.0)));
            float fa = abs(fract(a * 70.0 / 6.2831) - 0.5);
            float streak = (1.0 - smoothstep(0.03, 0.09, fa)) * step(0.72, rnd);
            float start = 0.38 + 0.25 * h12(vec2(seg, 3.0 + floor(uTime * 9.0)));
            streak *= smoothstep(start, start + 0.12, r);
            col = mix(col, uInk, streak * uSpeedLines * 0.42);
          }

          // paper: fibres + tooth, fixed to the screen like a printed page
          vec2 sp = vUv * uRes;
          float fib = vnoise(sp * vec2(0.012, 0.05)) * 0.6 + vnoise(sp * vec2(0.05, 0.012)) * 0.4;
          float tooth = vnoise(sp * 0.45) * 0.6 + vnoise(sp * 1.3) * 0.4;
          float grain = (fib - 0.5) * 0.06 + (tooth - 0.5) * 0.07;
          col *= 1.0 + grain;
          // ink soaks into the paper: darks get a little paper texture
          col = mix(col, col * (0.9 + 0.2 * tooth), smoothstep(0.5, 0.1, dot(col, vec3(0.333))));
          // gentle vignette, like the edge of a page
          vec2 vc = vUv - 0.5;
          col *= 1.0 - 0.16 * smoothstep(0.35, 0.85, length(vc * vec2(1.1, 1.0)));
          col = mix(col, vec3(1.0, 0.98, 0.93), uFlash);
          col = mix(col, uPaper * (0.97 + 0.05 * tooth), uFade);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.post);
    this.quad.frustumCulled = false;
    this.postScene = new THREE.Scene();
    this.postScene.add(this.quad);
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  setSamples(n) {
    if (this.colorRT.samples === n) return;
    this.colorRT.samples = n;
    this.colorRT.dispose();          // reallocated on the next render
  }

  setSize(w, h, dpr) {
    const W = Math.max(4, Math.floor(w * dpr * this.scale)), H = Math.max(4, Math.floor(h * dpr * this.scale));
    this.colorRT.setSize(W, H);
    this.normalRT.setSize(W, H);
    this.post.uniforms.uRes.value.set(W, H);
    this.post.uniforms.uLine.value = Math.max(1, 1.1 * dpr * this.scale);
  }

  render(scene, camera) {
    const r = this.renderer;
    this.post.uniforms.uNear.value = camera.near;
    this.post.uniforms.uFar.value = camera.far;
    camera.layers.enable(LAYER_NO_OUTLINE);
    r.setRenderTarget(this.colorRT);
    r.setClearColor(0xf2ead8, 1);
    r.clear();
    r.render(scene, camera);

    camera.layers.disable(LAYER_NO_OUTLINE);
    const bg = scene.background; scene.background = null;
    scene.overrideMaterial = this.normalMat;
    r.setRenderTarget(this.normalRT);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, camera);
    scene.overrideMaterial = null;
    scene.background = bg;
    camera.layers.enable(LAYER_NO_OUTLINE);

    r.setRenderTarget(null);
    r.render(this.postScene, this.postCam);
  }
}

// Objects tag themselves with an ink id so outlines appear between different
// things even where their depths match (a board sitting on snow).
export function setInkId(obj, id) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    o.userData.inkId = id;
    o.onBeforeRender = (r, s, c, g, material) => {
      if (material.uniforms && material.uniforms.uId) {
        material.uniforms.uId.value = id;
        material.uniformsNeedUpdate = true;
      }
    };
  });
}
