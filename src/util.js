// Deterministic PRNG + JS-side value noise, so every run of the film is identical.
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function makeNoise1D(seed) {
  const r = mulberry32(seed);
  const table = new Float32Array(1024).map(() => r());
  const lat = (i) => table[((i % 1024) + 1024) % 1024];
  const n = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lat(i) * (1 - u) + lat(i + 1) * u; };
  return (x, oct = 4) => { let s = 0, a = 0.5, fr = 1, norm = 0; for (let o = 0; o < oct; o++) { s += a * n(x * fr); norm += a; a *= 0.5; fr *= 2.1; } return s / norm; };
}
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
export const easeOut = (t) => { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); };

// GLSL noise shared by the sky, lake, mist and film passes.
export const GLSL_NOISE = /* glsl */`
  float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    float a=hash21(i), b=hash21(i+vec2(1,0)), c=hash21(i+vec2(0,1)), d=hash21(i+vec2(1,1));
    return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }
  float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.1,9.7); a*=0.5; } return s; }
`;

// The sky gradient is one function so the lake can mirror it exactly.
import { S, v3, f1 } from './scenes.js';
export const GLSL_SKY = /* glsl */`
  vec3 skyColor(vec3 d, vec3 sun){
    float h = d.y;
    vec3 cHor = ${v3(S.sky.hor)};
    vec3 cLow = ${v3(S.sky.low)};
    vec3 cMid = ${v3(S.sky.mid)};
    vec3 cUp  = ${v3(S.sky.up)};
    vec3 cTop = ${v3(S.sky.top)};
    float hh = max(h, 0.0);
    vec3 c = mix(cHor, cLow, smoothstep(0.0, 0.08, hh));
    c = mix(c, cMid, smoothstep(0.06, 0.22, hh));
    c = mix(c, cUp,  smoothstep(0.20, 0.45, hh));
    c = mix(c, cTop, smoothstep(0.45, 0.90, hh));
    float sd = max(dot(d, sun), 0.0);
    c += ${v3(S.sky.horGlow)} * pow(sd, 6.0) * ${f1(S.sky.horGlowAmt)} * (1.0 - smoothstep(0.0, 0.45, hh));
    c = mix(c, cHor * 0.92, smoothstep(0.0, -0.12, h));${S.aurora.amt > 0 ? `
    if (d.y > 0.0) {
      vec3 acc = vec3(0.0);
      float at = uTime * ${f1(S.aurora.speed)};
      // interleaved-gradient dither between the sheets: smooth, and steady from frame to frame
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float storm = ${S.aurora.boost};                 // 0..1: the substorm, when the sky breaks open
      float aCenter = ${f1(S.aurora.center)} + ${f1(S.aurora.boostShift)} * storm;
      for (int i = 0; i < ${S.aurora.layers}; i++) {
        float fi = (float(i) + jit) / ${f1(S.aurora.layers)};
        vec2 p = d.xz / (d.y + 0.035) * (1.0 + fi * 2.2) * 0.35;
        float curve = p.y + 0.55 * sin(p.x * 1.7 + at * 0.06) + 0.30 * sin(p.x * 4.1 - at * 0.09 + 1.7)
                    + 0.60 * (vnoise(vec2(p.x * 2.2 + 3.1, at * 0.04)) - 0.5);
        float b1 = exp(-abs(curve - aCenter) * 7.0);
        float b2 = 0.55 * exp(-abs(curve - (aCenter + 1.5)) * 5.0);
        float rays = vnoise(vec2(p.x * 14.0 + curve * 1.5, at * 0.25)); rays = 0.15 + 0.85 * rays * rays;
        rays *= 0.6 + 0.4 * vnoise(vec2(p.x * 2.3 - at * 0.06, 7.0));
        vec3 col = mix(${v3(S.aurora.low)}, ${v3(S.aurora.high)}, smoothstep(${f1(S.aurora.purpleFrom)}, 0.9, fi));
        col = mix(${v3(S.aurora.edge)}, col, smoothstep(0.0, 0.12, fi));
        vec3 col2 = mix(col, ${v3(S.aurora.high)}, ${f1(S.aurora.purple2)});   // the second curtain leans violet
        acc += (col * b1 + col2 * b2) * rays * (1.0 - fi * 0.8);
      }
      c += acc * (${f1(S.aurora.amt)} * (1.0 + ${f1(S.aurora.boostAmt)} * storm) / ${f1(S.aurora.layers)}) * smoothstep(0.0, 0.06, d.y);
    }` : ''}
    return c;
  }
`;
