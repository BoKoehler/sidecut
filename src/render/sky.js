// Paper sky: an uneven watercolour wash, a vermilion riso sun, puffy clouds
// drawn with an ink outline and hatched bellies, and three far mountain ranges
// whose shaded flanks are hatched like an etching.
import * as THREE from 'three';
import { shared } from './materials.js';
import { INK } from './palette.js';
import { LAYER_NO_OUTLINE } from './pipeline.js';

export function buildSky(seed = 1) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSeed: { value: (seed % 1000) / 37.0 } },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun; uniform float uBoil; uniform float uSeed;
      varying vec3 vDir;
      float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
      float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      // periodic in azimuth so there is no seam behind you
      float n1p(float x, float P, float s) {
        float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(h11(mod(i, P) + s), h11(mod(i + 1.0, P) + s), f);
      }
      float ridge(float az, float s, float fr0) {
        float h = 0.0, amp = 0.55, fr = fr0;
        float u = az / 6.2831853 + 0.5;
        for (int i = 0; i < 5; i++) {
          float v = 1.0 - abs(n1p(u * fr, fr, s + float(i) * 3.1) * 2.0 - 1.0);
          h += v * v * amp; amp *= 0.5; fr *= 2.0;
        }
        return h;
      }
      float lines(float s, float freq, float wid, float w) {
        float f = abs(fract(s * freq) - 0.5);
        w *= freq;
        return (1.0 - smoothstep(wid - w, wid + w, f)) * (1.0 - smoothstep(0.15, 0.4, w));
      }
      void main() {
        vec3 d = normalize(vDir);
        float el = asin(clamp(d.y, -1.0, 1.0));
        float az = atan(d.x, d.z);
        vec3 ink = vec3(${INK.ink.join(',')});
        float boil = floor(uBoil);
        float pix = length(fwidth(d));          // one pixel, in radians

        // watercolour wash: warm at the horizon, soft blue above, uneven pigment
        vec3 low = vec3(0.94, 0.90, 0.82), high = vec3(0.63, 0.76, 0.87);
        float t = smoothstep(-0.02, 0.75, el + (n2(vec2(az * 2.0, el * 4.0) + uSeed) - 0.5) * 0.12);
        vec3 c = mix(low, high, t);
        float gran = n2(vec2(az, el) * 90.0) * 0.5 + n2(vec2(az, el) * 31.0) * 0.5;
        c *= 0.985 + gran * 0.03;
        // a pale pigment bloom around the sun
        float sd = acos(clamp(dot(d, normalize(uSun)), -1.0, 1.0));
        c = mix(c, vec3(0.97, 0.90, 0.78), (1.0 - smoothstep(0.08, 0.55, sd)) * 0.35);

        // sun: flat vermilion disc, slightly off-register ink ring
        float sunR = 0.07;
        c = mix(c, vec3(${INK.sun.join(',')}), 1.0 - smoothstep(sunR - 0.0025, sunR + 0.0025, sd));
        float ring = abs(sd - sunR - 0.006 - 0.0025 * sin(az * 31.0 + boil * 1.7));
        c = mix(c, ink, (1.0 - smoothstep(0.0012, 0.003, ring)) * 0.75);

        // clouds: unions of circles with flat-ish bottoms
        for (int i = 0; i < 7; i++) {
          float fi = float(i);
          float caz = (h11(fi * 7.1 + uSeed) - 0.5) * 6.2831853;
          float cel = 0.12 + h11(fi * 3.3 + uSeed * 1.7) * 0.32;
          float wdt = 0.16 + h11(fi * 5.9 + uSeed) * 0.22;
          float daz = az - caz; daz = daz - 6.2831853 * floor((daz + 3.14159265) / 6.2831853);
          vec2 p = vec2(daz * cos(el) / wdt, (el - cel) / wdt);
          float sdist = 1e3;
          for (int k = 0; k < 5; k++) {
            float fk = float(k);
            vec2 cc = vec2((fk - 2.0) * 0.32 + (h11(fi * 11.0 + fk) - 0.5) * 0.12, 0.0);
            float r = 0.2 + 0.22 * h11(fi * 13.0 + fk * 1.7) * (1.0 - abs(fk - 2.0) * 0.3);
            cc.y = r * 0.55;
            sdist = min(sdist, length(p - cc) - r);
          }
          sdist = max(sdist, -(p.y + 0.02));               // flat base
          float px = pix / wdt;
          float inside = 1.0 - smoothstep(-px, px, sdist);
          vec3 cloudCol = vec3(0.97, 0.95, 0.90);
          // hatched belly
          float belly = (1.0 - smoothstep(0.0, 0.22, p.y)) * inside;
          float h = lines(p.x * 0.7 + p.y, 14.0, 0.16, px * 1.2) * belly;
          cloudCol = mix(cloudCol, vec3(0.80, 0.84, 0.9), belly * 0.5);
          c = mix(c, cloudCol, inside);
          c = mix(c, ink, h * 0.35);
          float outline = 1.0 - smoothstep(px * 0.6, px * 2.2, abs(sdist + 0.004 * sin(p.x * 30.0 + boil)));
          c = mix(c, ink, outline * 0.7 * step(-0.015, p.y));
        }

        // three mountain ranges, far to near
        for (int i = 0; i < 1; i++) {
          float fi = float(i);
          float base = 0.012 - fi * 0.01;
          float height = 0.075 + fi * 0.03;
          float fr = 5.0 + fi * 3.0;
          float s = floor(uSeed * 10.0) * (fi + 1.0) + fi * 17.0;
          float u = az / 6.2831853 + 0.5;
          // big shapes from two smooth octaves, crags from three sharp ones
          float big = n1p(u * fr, fr, s) * 0.7 + n1p(u * fr * 2.0, fr * 2.0, s + 5.0) * 0.3;
          float crag = 1.0 - abs(n1p(u * fr * 4.0, fr * 4.0, s + 9.0) * 2.0 - 1.0);
          crag = crag * 0.6 + (1.0 - abs(n1p(u * fr * 11.0, fr * 11.0, s + 13.0) * 2.0 - 1.0)) * 0.4;
          float m = base + height * (big * big * 1.4 + crag * 0.22);
          // shading from the smooth shape only
          float e = 0.01;
          float bigR = n1p((u + e) * fr, fr, s) * 0.7 + n1p((u + e) * fr * 2.0, fr * 2.0, s + 5.0) * 0.3;
          float slope = (bigR - big) / e;        // >0: rising to the left (az grows to the left)
          float inside = 1.0 - smoothstep(-pix, pix, el - m);
          vec3 col = mix(vec3(0.76, 0.81, 0.88), vec3(0.58, 0.66, 0.78), fi / 2.0);
          float lit = smoothstep(-0.2, 0.4, slope);
          vec3 litCol = mix(vec3(0.93, 0.92, 0.88), vec3(0.88, 0.89, 0.9), fi / 2.0);
          col = mix(col, litCol, lit * 0.85);
          // snowy summits with a ragged snow line
          float snowLine = m - (0.02 + 0.012 * fi) - 0.012 * n1(az * 140.0 + fi * 7.0);
          float snow = smoothstep(snowLine - pix, snowLine + pix, el);
          col = mix(col, vec3(0.96, 0.95, 0.91), snow * (0.55 + 0.35 * lit));
          // etched hatching on the shaded flanks, slanted with the slope
          float hs = lines(az * 1.0 + el * (slope > 0.0 ? 2.2 : -2.2), 260.0 + fi * 80.0, 0.14, pix * 2.5);
          col = mix(col, ink, hs * (1.0 - lit) * (1.0 - snow) * (0.18 + 0.08 * fi));
          c = mix(c, col, inside);
          float edge = 1.0 - smoothstep(pix * 0.4, pix * (1.4 + fi * 0.5), abs(el - m));
          c = mix(c, ink, edge * (0.45 + fi * 0.2));
        }
        // the hazy valley floor, seen past the end of the world
        c = mix(c, vec3(0.83, 0.86, 0.88), 1.0 - smoothstep(-0.05, -0.02, el));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), mat);
  mesh.layers.set(LAYER_NO_OUTLINE);
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  return mesh;
}
