// Ink & paper shading.
// Every surface is lit in three flat tones (lit, mid, shadow) and the dark side
// gets pen hatching drawn in world space, so strokes stick to surfaces instead
// of sliding across the screen. Outlines come from the post pass (pipeline.js).
import * as THREE from 'three';
import { INK } from './palette.js';

// Colours in this game are authored in display space and written straight out.
THREE.ColorManagement.enabled = false;

export const shared = {
  uSun: { value: new THREE.Vector3(-0.78, 0.5, 0.36).normalize() },
  uBoil: { value: 0 },             // steps at ~8 fps: hand-drawn line boil
  uFogColor: { value: new THREE.Vector3(...INK.haze) },
  uFogDensity: { value: 0.0021 },
  uTime: { value: 0 },
};

const COMMON = /* glsl */`
uniform vec3 uSun;
uniform float uBoil;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec3 vN;
varying vec3 vW;

float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }

// Parallel pen strokes in world space. density 0..1 thickens the lines.
float strokes(vec3 p, vec3 dir, float freq, float density) {
  float wob = sin(dot(p, vec3(1.7, 2.3, 1.3)) + uBoil * 2.1) * 0.12 + sin(dot(p, vec3(-0.9, 0.7, 2.9)) * 1.9) * 0.06;
  float s = dot(p, dir) * freq + wob;
  float f = abs(fract(s) - 0.5);
  float w = fwidth(s);
  float half_ = 0.04 + density * 0.2;
  float line = 1.0 - smoothstep(half_ - w, half_ + w, f);
  // broken strokes: a pen lifts now and then
  float gap = step(0.18, fract(sin(floor(s) * 12.9898 + floor(dot(p, dir.zxy) * 1.3)) * 43758.5453));
  return line * gap * (1.0 - smoothstep(0.22, 0.55, w));
}

vec3 inkShade(vec3 base, vec3 shadow, vec3 n, float hatchFreq, float hatchAmt) {
  float ndl = dot(n, uSun);
  float wrap = ndl * 0.5 + 0.5;
  float lit = smoothstep(0.55, 0.59, wrap);
  float mid = smoothstep(0.33, 0.37, wrap);
  vec3 midC = mix(shadow, base, 0.58);
  vec3 c = mix(shadow, mix(midC, base, lit), mid);
  float dark = 1.0 - smoothstep(0.2, 0.5, wrap);
  float h = strokes(vW, normalize(vec3(0.72, 0.5, 0.48)), hatchFreq, dark);
  float h2 = strokes(vW, normalize(vec3(-0.55, 0.62, 0.56)), hatchFreq * 0.9, dark);
  float ink = h * smoothstep(0.05, 0.4, dark) + h2 * smoothstep(0.55, 0.85, dark);
  c = mix(c, vec3(${INK.ink.join(',')}), clamp(ink, 0.0, 1.0) * 0.55 * hatchAmt);
  return c;
}

vec3 applyFog(vec3 c) {
  float d = length(vW - cameraPosition);
  float f = 1.0 - exp(-d * uFogDensity);
  return mix(c, uFogColor, clamp(f, 0.0, 1.0));
}
`;

const VERT = /* glsl */`
varying vec3 vN;
varying vec3 vW;
#if defined(USE_COLOR) || defined(USE_INSTANCING_COLOR)
varying vec3 vCol;
#endif
void main() {
  vec4 wp = vec4(position, 1.0);
  vec3 nrm = normal;
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
    nrm = mat3(instanceMatrix) * nrm;
  #endif
  wp = modelMatrix * wp;
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * nrm);
  #if defined(USE_COLOR) || defined(USE_INSTANCING_COLOR)
    vCol = vec3(1.0);
  #endif
  #ifdef USE_COLOR
    vCol = color;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vCol *= instanceColor;
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// General toon+hatch material. Colours are display-space RGB arrays or hex strings.
export function inkMaterial({ color, shadow, hatchFreq = 9, hatchAmt = 1, vertexColors = false, side = THREE.FrontSide, fog = true, fogScale = 1 } = {}) {
  const c = new THREE.Color(color), s = new THREE.Color(shadow || color).multiplyScalar(shadow ? 1 : 0.55);
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Vector3(c.r, c.g, c.b) },
      uShadow: { value: new THREE.Vector3(s.r, s.g, s.b) },
      uHatchFreq: { value: hatchFreq },
      uHatchAmt: { value: hatchAmt },
      uFogScale: { value: fogScale },
    },
    vertexColors,
    side,
    vertexShader: VERT,
    fragmentShader: /* glsl */`
      ${COMMON}
      uniform vec3 uColor; uniform vec3 uShadow; uniform float uHatchFreq; uniform float uHatchAmt; uniform float uFogScale;
      #ifdef USE_COLOR
      varying vec3 vCol;
      #endif
      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        vec3 base = uColor, sh = uShadow;
        #ifdef USE_COLOR
          base *= vCol; sh *= mix(vec3(1.0), vCol, 0.6);
        #endif
        vec3 c = inkShade(base, sh, n, uHatchFreq, uHatchAmt);
        ${fog ? 'float fd = length(vW - cameraPosition); c = mix(c, uFogColor, clamp(1.0 - exp(-fd * uFogDensity * uFogScale), 0.0, 1.0));' : ''}
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

// Snow: warm paper in the sun, watercolour-blue in shade, pencil corduroy on
// groomed runs, hachures down the fall line on shaded steeps, and glints.
export function snowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */`
      attribute vec3 aRun;      // x: lateral offset from run centre (m), y: groomed 0..1, z: feature height (m)
      varying vec3 vN; varying vec3 vW; varying vec3 vRun;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vRun = aRun;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      ${COMMON}
      varying vec3 vRun;
      void main() {
        vec3 n = normalize(vN);
        float ndl = dot(n, uSun);
        float wrap = ndl * 0.5 + 0.5;
        // soft watercolour bands
        vec3 c = mix(vec3(${INK.snowDeep.join(',')}), vec3(${INK.snowShadow.join(',')}), smoothstep(0.28, 0.36, wrap));
        c = mix(c, vec3(${INK.snowMid.join(',')}), smoothstep(0.44, 0.52, wrap));
        c = mix(c, vec3(${INK.snowLit.join(',')}), smoothstep(0.6, 0.66, wrap));
        // wash variation, like uneven pigment on paper
        float wash = sin(vW.x * 0.07 + sin(vW.z * 0.05) * 2.0) * sin(vW.z * 0.045 + 1.3);
        c *= 1.0 - 0.035 * wash;
        float dist = length(vW - cameraPosition);
        // groomer corduroy: faint pencil lines along the run
        float cx = vRun.x / 0.42;
        float cord = abs(fract(cx) - 0.5);
        float cw = fwidth(cx);
        float cl = 1.0 - smoothstep(0.32, 0.5, cord + cw * 0.5);
        cl *= vRun.y * (1.0 - smoothstep(6.0, 30.0, dist)) * (1.0 - smoothstep(0.12, 0.35, cw));
        // groomer passes: wider bands every few metres
        float pass = smoothstep(0.92, 0.99, abs(sin(vRun.x * 0.61 + 0.6 * sin(vW.z * 0.013))));
        c = mix(c, vec3(${INK.snowShadow.join(',')}), cl * 0.10 + pass * vRun.y * 0.05);
        // hachures down the fall line where it's steep and shaded
        float steep = 1.0 - n.y;
        float dark = 1.0 - smoothstep(0.25, 0.55, wrap);
        vec2 fall = n.xz / max(1e-3, length(n.xz));
        vec3 across = vec3(-fall.y, 0.0, fall.x);
        float hach = strokes(vW, across, 1.3, smoothstep(0.08, 0.4, steep) * 0.7 + dark * 0.4);
        float hachAmt = smoothstep(0.07, 0.22, steep) * (0.35 + 0.65 * dark) * (1.0 - vRun.y * 0.45) * (1.0 - smoothstep(160.0, 420.0, dist));
        c = mix(c, vec3(${INK.ink.join(',')}), hach * hachAmt * 0.4);
        // steep pitches (landings, drops) get a cool wash even in full sun,
        // so you can read a drop-off from above it
        c = mix(c, vec3(${INK.snowShadow.join(',')}), smoothstep(0.06, 0.2, steep) * 0.4);
        // loose pencil ticks in the half-tones, like quick shading on a sketch
        vec2 tp = vW.xz * vec2(0.9, 0.35) + vec2(0.0, floor(uBoil) * 0.0);
        vec2 tc = floor(tp);
        vec2 tf = fract(tp) - 0.5;
        float th = hash13(vec3(tc, 3.0));
        float ang = (hash13(vec3(tc, 4.0)) - 0.5) * 0.5 + atan(fall.y, fall.x) * step(0.05, steep);
        vec2 ta = vec2(cos(ang), sin(ang));
        float along = dot(tf, ta), acr = dot(tf, vec2(-ta.y, ta.x));
        float tick = (1.0 - smoothstep(0.012, 0.03, abs(acr))) * (1.0 - smoothstep(0.18, 0.3, abs(along)));
        float mid = smoothstep(0.62, 0.5, wrap) * smoothstep(0.25, 0.4, wrap);
        tick *= step(0.55, th) * mid * (1.0 - smoothstep(8.0, 45.0, dist));
        c = mix(c, vec3(${INK.snowDeep.join(',')}), tick * 0.45);
        // tiny sun glints: a dot in some cells, not the whole cell
        vec2 gp = vW.xz * 3.1;
        vec2 gc = floor(gp), gf = fract(gp) - 0.5;
        float gh = hash13(vec3(gc, 7.0));
        vec2 go = vec2(hash13(vec3(gc, 1.0)), hash13(vec3(gc, 2.0))) * 0.6 - 0.3;
        float gd = length(gf - go);
        float glint = step(0.985, gh) * (1.0 - smoothstep(0.04, 0.07, gd)) * smoothstep(0.6, 0.75, wrap) * (1.0 - smoothstep(5.0, 25.0, dist));
        c = mix(c, vec3(1.0, 0.99, 0.95), glint * 0.9);
        // park features and bumps: a cool wash and contour lines every 25 cm,
        // so ramps and landings read on white snow
        float fh = vRun.z;
        float feat = smoothstep(0.03, 0.25, fh);
        c = mix(c, c * vec3(0.9, 0.94, 1.0), feat * 0.6);
        float ct = fh / 0.25;
        float cwid = fwidth(ct);
        float contour = (1.0 - smoothstep(0.0, cwid * 1.5 + 0.01, abs(fract(ct + 0.5) - 0.5))) * feat * (1.0 - smoothstep(0.25, 0.6, cwid));
        c = mix(c, vec3(${INK.snowDeep.join(',')}), contour * 0.55 * (1.0 - smoothstep(25.0, 90.0, dist)));
        c = applyFog(c);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

// Writes view-space normal + an ink id for the outline pass.
export function normalPassMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uId: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vVN;
      void main() {
        vec4 wp = vec4(position, 1.0);
        vec3 nrm = normal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          nrm = mat3(instanceMatrix) * nrm;
        #endif
        vVN = normalize(normalMatrix * nrm);
        gl_Position = projectionMatrix * modelViewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uId;
      varying vec3 vVN;
      void main() {
        vec3 n = normalize(vVN);
        if (!gl_FrontFacing) n = -n;
        gl_FragColor = vec4(n * 0.5 + 0.5, uId / 255.0);
      }`,
  });
}

// Snow spray: ink-outlined flecks.
export function sprayMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uScale: { value: 300 } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      attribute float aSize; attribute float aLife; attribute float aSeed;
      varying float vLife; varying float vSeed; varying vec3 vW;
      uniform float uScale;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vLife = aLife; vSeed = aSeed;
        // a clump right by the lens would fill the screen: cap it, and fade it out
        gl_PointSize = min(aSize * uScale / max(0.5, -mv.z) * (0.4 + 0.6 * aLife), uScale * 0.16);
        vLife *= smoothstep(0.6, 1.6, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uFogColor; uniform float uFogDensity;
      varying float vLife; varying float vSeed; varying vec3 vW;
      void main() {
        if (vLife <= 0.0) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        // lumpy blob, not a perfect circle
        float a = atan(p.y, p.x);
        float r = length(p) * (1.0 + 0.18 * sin(a * 3.0 + vSeed * 20.0));
        if (r > 1.0) discard;
        vec3 c = mix(vec3(0.97, 0.95, 0.91), vec3(0.75, 0.82, 0.9), step(0.0, p.y) * 0.5);
        c = mix(c, vec3(${INK.ink.join(',')}), smoothstep(0.68, 0.8, r));
        float d = length(vW - cameraPosition);
        c = mix(c, uFogColor, 1.0 - exp(-d * uFogDensity));
        gl_FragColor = vec4(c, smoothstep(0.0, 0.25, vLife));
      }`,
  });
}

// Board tracks pressed into the snow.
export function trackMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    vertexShader: /* glsl */`
      attribute float aAlpha; attribute float aV;
      varying float vA; varying float vV; varying vec3 vW;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vA = aAlpha; vV = aV; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uFogColor; uniform float uFogDensity;
      varying float vA; varying float vV; varying vec3 vW;
      void main() {
        // two pencil lines (the board's edges) over a faint pressed-snow wash
        float av = abs(vV);
        float w = fwidth(vV) * 1.2;
        float line = 1.0 - smoothstep(0.86 - w, 0.86 + w, abs(av - 0.93) + 0.86 - 0.07);
        line = clamp(1.0 - smoothstep(0.0, 0.07 + w, abs(av - 0.92)), 0.0, 1.0);
        vec3 c = mix(vec3(${INK.snowShadow.join(',')}), vec3(${INK.ink.join(',')}), line * 0.7);
        float d = length(vW - cameraPosition);
        float a = vA * (0.10 + 0.42 * line) * (1.0 - smoothstep(30.0, 110.0, d));
        gl_FragColor = vec4(c, a);
      }`,
  });
}

// Flat-colour material for UI-ish 3D bits (banners) that should not hatch.
// cutout: drop the texels whose alpha is below one half (a badge's corners)
export function flatMaterial(color, { side = THREE.FrontSide, map = null, transparent = false, cutout = false } = {}) {
  const c = new THREE.Color(color);
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: new THREE.Vector3(c.r, c.g, c.b) }, uMap: { value: map } },
    side, transparent,
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main() { vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vN = normal; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform sampler2D uMap; uniform vec3 uFogColor; uniform float uFogDensity;
      varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main() {
        vec4 c = vec4(uColor, 1.0);
        ${map ? 'vec4 t = texture2D(uMap, vUv); c.rgb = mix(c.rgb, t.rgb, t.a); ' : ''}
        ${map && cutout ? 'if (t.a < 0.5) discard;' : ''}
        float d = length(vW - cameraPosition);
        c.rgb = mix(c.rgb, uFogColor, 1.0 - exp(-d * uFogDensity));
        gl_FragColor = c;
      }`,
  });
}
