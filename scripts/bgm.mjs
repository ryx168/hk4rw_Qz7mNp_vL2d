// Background music for the Yellowknife film, synthesised from code (no samples, no
// third-party recording): a slow D-minor pad, a sub drone, FM bells that thicken when the
// aurora breaks overhead (~37-48 s), a breath of wind, and a small stereo reverb.
// Deterministic: the same seed gives the same WAV, so a re-render matches.
//
//   node scripts/bgm.mjs --out bgm.wav [--seconds 57]
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', 'bgm.wav');
const DUR = +arg('seconds', 57);
const SR = 48000, N = Math.round(DUR * SR);
const TAU = Math.PI * 2;

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(2027);
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const storm = (t) => smoothstep(36, 41, t) * (1 - smoothstep(48, 53, t));   // follows the picture

const L = new Float32Array(N), R = new Float32Array(N);

// ---------- pad ----------
// [start s, bass, voicing] — Dm9, Bbmaj7, Fmaj9, Csus2, Dm9, Bbmaj9 (the substorm), Gm9, Dm(add9)
const CHORDS = [
  [0.0, 38, [57, 62, 65, 76]],
  [7.0, 34, [53, 57, 62, 69]],
  [14.0, 41, [60, 64, 67, 69]],
  [21.0, 36, [55, 60, 62, 67]],
  [28.5, 38, [57, 62, 64, 65, 72]],
  [36.0, 34, [53, 60, 62, 69, 72]],
  [44.0, 43, [50, 53, 57, 58, 65]],
  [50.0, 38, [57, 62, 64, 65, 74]],
];
const XF = 2.6;                                     // crossfade between chords, seconds
function chordGain(i, t) {
  const t0 = CHORDS[i][0], t1 = i + 1 < CHORDS.length ? CHORDS[i + 1][0] : 1e9;
  const a = i === 0 ? 1 : smoothstep(t0 - XF / 2, t0 + XF / 2, t);
  const b = 1 - smoothstep(t1 - XF / 2, t1 + XF / 2, t);
  return Math.sqrt(Math.max(0, a * b));             // equal-power
}
const HARM = 9, DETUNE = [-0.006, 0, 0.0065];
CHORDS.forEach((ch, ci) => {
  const notes = [ch[1] + 12, ...ch[2]];
  const t0 = Math.max(0, ch[0] - XF), t1 = ci + 1 < CHORDS.length ? CHORDS[ci + 1][0] + XF : DUR;
  const i0 = Math.floor(t0 * SR), i1 = Math.min(N, Math.ceil(t1 * SR));
  notes.forEach((m, ni) => {
    const f = midi(m), pan = 0.5 + (ni / (notes.length - 1) - 0.5) * 0.7;
    const gl = Math.cos(pan * Math.PI / 2), gr = Math.sin(pan * Math.PI / 2);
    const vel = (ni === 0 ? 0.45 : 0.6) / notes.length;
    for (const dt of DETUNE) {
      const ph = new Float64Array(HARM).map(() => rnd() * TAU);
      const fr = f * (1 + dt);
      for (let i = i0; i < i1; i++) {
        const t = i / SR;
        const g = chordGain(ci, t); if (g <= 0) continue;
        const k = 1.35 - 0.40 * storm(t);           // the filter opens with the storm
        const lfo = 1 + 0.15 * Math.sin(TAU * (0.07 + ni * 0.013) * t + ni);
        let s = 0;
        for (let h = 1; h <= HARM; h++) {
          if (fr * h > 9000) break;
          s += Math.sin(TAU * fr * h * t + ph[h - 1]) * Math.pow(h, -k);
        }
        s *= g * vel * lfo * 0.33;
        L[i] += s * gl; R[i] += s * gr;
      }
    }
  });
});

// ---------- low drone on D (D2 + D3; nothing below ~70 Hz, which small speakers can't play) ----------
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const s = (Math.sin(TAU * midi(38) * t) * 0.045 + Math.sin(TAU * midi(50) * t + 1.3) * 0.02) * (0.8 + 0.4 * storm(t));
  L[i] += s; R[i] += s;
}

// ---------- FM bells, D minor pentatonic ----------
const BELL = [74, 77, 79, 81, 84, 86, 89, 91];
const bells = [];
for (let t = 2.2; t < DUR - 4;) {
  bells.push([t, BELL[Math.floor(rnd() * BELL.length)], rnd(), 0.6 + 0.4 * rnd()]);
  const gap = 2.6 - 1.9 * storm(t);
  t += gap * (0.6 + 0.8 * rnd());
}
for (const [tb, m, pan, v] of bells) {
  const f = midi(m), fm = f * 3.5, len = 4.5;
  const i0 = Math.floor(tb * SR), i1 = Math.min(N, i0 + Math.floor(len * SR));
  const gl = Math.cos(pan * Math.PI / 2), gr = Math.sin(pan * Math.PI / 2);
  for (let i = i0; i < i1; i++) {
    const u = (i - i0) / SR;
    const env = (1 - Math.exp(-u * 300)) * Math.exp(-u * 1.1);
    const idx = 2.2 * Math.exp(-u * 2.5);
    const s = Math.sin(TAU * f * u + idx * Math.sin(TAU * fm * u)) * env * v * 0.075;
    L[i] += s * gl; R[i] += s * gr;
  }
}

// ---------- wind: band-passed noise with a drifting centre ----------
{
  let lp1 = 0, bp1 = 0, lp2 = 0, bp2 = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const fc = Math.max(150, 420 + 200 * Math.sin(TAU * 0.045 * t) + 120 * Math.sin(TAU * 0.11 * t + 2));
    const F = 2 * Math.sin(Math.PI * fc / SR), Q = 0.35;
    const n1 = rnd() * 2 - 1, n2 = rnd() * 2 - 1;
    lp1 += F * bp1; bp1 += F * (n1 - lp1 - Q * bp1);
    lp2 += F * bp2; bp2 += F * (n2 - lp2 - Q * bp2);
    const g = 0.016 * (0.7 + 0.3 * Math.sin(TAU * 0.06 * t)) * (1 + 0.6 * storm(t));
    L[i] += bp1 * g; R[i] += bp2 * g;
  }
}

// ---------- reverb: Freeverb-style combs + allpasses per channel ----------
function reverb(x, spread) {
  const combs = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map((d) => ({ b: new Float32Array(Math.round((d + spread) * SR / 44100)), i: 0, f: 0 }));
  const aps = [556, 441, 341, 225].map((d) => ({ b: new Float32Array(Math.round((d + spread) * SR / 44100)), i: 0 }));
  const y = new Float32Array(x.length), fb = 0.86, damp = 0.35;
  for (let n = 0; n < x.length; n++) {
    const inp = x[n] * 0.03;
    let s = 0;
    for (const c of combs) {
      const o = c.b[c.i];
      c.f = o * (1 - damp) + c.f * damp;
      c.b[c.i] = inp + c.f * fb;
      c.i = (c.i + 1) % c.b.length;
      s += o;
    }
    for (const a of aps) {
      const o = a.b[a.i];
      a.b[a.i] = s + o * 0.5;
      a.i = (a.i + 1) % a.b.length;
      s = o - s;
    }
    y[n] = s;
  }
  return y;
}
const wl = reverb(L, 0), wr = reverb(R, 23);

// ---------- master ----------
function highpass(x, fc) {
  const w = TAU * fc / SR, cw = Math.cos(w), al = Math.sin(w) / (2 * 0.707);
  const b0 = (1 + cw) / 2, b1 = -(1 + cw), b2 = b0, a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let n = 0; n < x.length; n++) {
    const y = (b0 * x[n] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[n]; y2 = y1; y1 = y; x[n] = y;
  }
}
for (const x of [L, R, wl, wr]) highpass(x, 55);

// set the drive from the raw peak so the tanh only rounds the loudest moments
let raw = 0;
for (let i = 0; i < N; i++) raw = Math.max(raw, Math.abs(L[i] * 0.75 + wl[i] * 0.55), Math.abs(R[i] * 0.75 + wr[i] * 0.55));
const DRIVE = 0.9 / raw;
let peak = 0;
const outL = new Float32Array(N), outR = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const fade = smoothstep(0, 3.0, t) * (1 - smoothstep(DUR - 3.8, DUR - 0.05, t)) * (0.62 + 0.38 * storm(t));   // swell with the substorm
  outL[i] = Math.tanh((L[i] * 0.75 + wl[i] * 0.55) * DRIVE) * fade;
  outR[i] = Math.tanh((R[i] * 0.75 + wr[i] * 0.55) * DRIVE) * fade;
  peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
}
const norm = 0.70 / peak;                            // about -3 dBFS sample peak, ~-16 LUFS
const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8);
buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, outL[i] * norm)) * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, outR[i] * norm)) * 32767), 46 + i * 4);
}
fs.writeFileSync(OUT, buf);
console.log(`${OUT}: ${DUR} s, ${bells.length} bells, raw peak ${raw.toFixed(3)}`);
