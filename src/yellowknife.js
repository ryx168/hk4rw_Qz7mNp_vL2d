import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mulberry32, makeNoise1D, GLSL_NOISE } from './util.js';
import { S } from './scenes.js';

// 光 Yellowknife: the frozen bay of Great Slave Lake on an aurora night. Black-spruce
// treelines on low granite shores, houseboats and a few canvas tipis glowing warm on the
// ice, two watchers with a tripod, the town's lights low on the right. Everything is
// code-built and, like the rest of the film, a pure function of time.

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const WARM = new THREE.Color().setRGB(1.6, 0.95, 0.42);      // > 1 so bloom catches the windows

// How strong the aurora is at time t, relative to its base (mirrors amtExpr in scenes.js).
export function auroraLevel(t) {
  return 1 + 0.8 * smoothstep(37, 41, t) * (1 - smoothstep(49, 54, t));
}

// ---------- black spruce ----------
// A skinny, ragged spruce outline: uneven tufts up a thin trunk, a club at the top.
function spruceOutline(h, w, rnd) {
  const tiers = 7 + Math.floor(rnd() * 5);
  const side = (sgn) => {
    const pts = [];
    for (let k = 0; k <= tiers; k++) {
      const f = k / tiers;
      const y = h * (0.10 + 0.80 * f);
      const wy = w * Math.pow(1 - f, 0.85) * (0.5 + 0.5 * rnd()) + w * 0.06;
      pts.push([sgn * wy, y], [sgn * wy * 0.3, y + (h * 0.8 / tiers) * 0.55]);
    }
    pts.push([sgn * w * 0.16, h * 0.93]);
    return pts;
  };
  const left = side(-1), right = side(1).reverse();
  return [[w * 0.05, 0], [-w * 0.05, 0], ...left, [0, h * 1.03], ...right];
}
const shapeGeo = (pts, ox = 0, oy = 0) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x + ox, y + oy))));

// A far treeline: low rolling granite shore with a dense row of spruce on top, as one
// merged flat silhouette. scene.fog greys the farther layers into the sky.
function treeline(z, W, hillH, treeH, color, seed, xOff = 0) {
  const rnd = mulberry32(seed), n = makeNoise1D(seed);
  const ridge = (x) => hillH * (0.35 + 0.65 * n((x + W / 2) / W * 6 + seed * 0.1, 4));
  const geos = [];
  const pts = [[-W / 2, -20]];
  for (let s = 0; s <= 200; s++) { const x = -W / 2 + (W * s) / 200; pts.push([x, ridge(x)]); }
  pts.push([W / 2, -20]);
  geos.push(shapeGeo(pts));
  for (let x = -W / 2; x < W / 2;) {
    const gap = rnd() < 0.08;                    // the odd clearing
    const h = treeH * (0.55 + 0.6 * rnd());
    if (!gap) geos.push(shapeGeo(spruceOutline(h, h * (0.16 + 0.08 * rnd()), rnd), x, ridge(x) - 0.3));
    x += treeH * (gap ? 1.2 : 0.10 + 0.22 * rnd());
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshBasicMaterial({ color, fog: true }));
  mesh.position.set(xOff, 0, z);
  return mesh;
}

// A near spruce: two crossed silhouettes, so it holds up as the camera moves past.
function nearSpruce(h, rnd, mat) {
  const w = h * (0.17 + 0.07 * rnd());
  const a = shapeGeo(spruceOutline(h, w, rnd));
  const b = shapeGeo(spruceOutline(h, w, rnd)); b.rotateY(Math.PI / 2);
  const m = new THREE.Mesh(mergeGeometries([a, b]), mat);
  m.rotation.y = rnd() * Math.PI;
  return m;
}

// ---------- the frozen bay ----------
// Mostly wind-polished black ice, a true planar mirror (three's Reflector renders the scene
// from a camera below the ice), so the spruce, the tipis, the houseboats and the aurora all
// stand upside down in it. Drifted snow lies in patches; tipis and windows pool warm light.
function makeIce(U, fog, glows) {
  const shader = {
    name: 'YellowknifeIce',
    uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      uTime: { value: 0 }, uAur: { value: 1 }, uGlow: { value: glows },
      uFogColor: { value: fog.color }, uFogNear: { value: fog.near }, uFogFar: { value: fog.far },
    },
    vertexShader: /* glsl */`
      uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld;
      void main(){ vUv = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform vec3 uFogColor; uniform float uTime, uFogNear, uFogFar, uAur; uniform vec4 uGlow[8];
      varying vec4 vUv; varying vec3 vWorld;
      ${GLSL_NOISE}
      void main(){
        vec3 toP = vWorld - cameraPosition; float dist = length(toP); vec3 d = toP / dist;
        vec2 q = vWorld.xz;
        float drift = fbm(vec2(q.x * 0.05, q.y * 0.22));
        float ice = smoothstep(0.37, 0.46, fbm(q * 0.016 + 4.0));
        vec3 snow = mix(vec3(0.075, 0.10, 0.135), vec3(0.15, 0.19, 0.23), drift);
        snow += vec3(0.03, 0.16, 0.10) * (uAur - 0.6);
        // the mirror: a soft 5-tap read, nudged by the slightly uneven ice
        vec4 uv = vUv;
        uv.xy += (vec2(vnoise(q * 0.5), vnoise(q * 0.5 + 7.3)) - 0.5) * 0.003 * vUv.w;
        float s = 0.0025 * vUv.w;
        vec3 refl = texture2DProj(tDiffuse, uv).rgb * 0.4
                  + (texture2DProj(tDiffuse, uv + vec4(s, 0.0, 0.0, 0.0)).rgb + texture2DProj(tDiffuse, uv - vec4(s, 0.0, 0.0, 0.0)).rgb
                   + texture2DProj(tDiffuse, uv + vec4(0.0, s, 0.0, 0.0)).rgb + texture2DProj(tDiffuse, uv - vec4(0.0, s, 0.0, 0.0)).rgb) * 0.15;
        float fres = 0.45 + 0.55 * pow(1.0 - max(-d.y, 0.0), 3.0);
        vec3 iceCol = vec3(0.004, 0.007, 0.010) + refl * fres * 0.85;
        float crack = smoothstep(0.018, 0.0, abs(fbm(q * 0.08 + 9.0) - 0.5));
        iceCol += vec3(0.22, 0.32, 0.36) * crack * 0.12;
        vec3 col = mix(snow, iceCol, ice);
        for (int i = 0; i < 8; i++) {
          vec4 g = uGlow[i];
          float dd = length(q - g.xz);
          col += vec3(1.0, 0.58, 0.26) * exp(-dd * dd / max(g.w * g.w, 0.001)) * 0.35 * step(0.001, g.w) * (1.0 - 0.6 * ice);
        }
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col, 1.0);
      }`,
  };
  const ice = new Reflector(new THREE.PlaneGeometry(4000, 4000), {
    shader, clipBias: 0.003, multisample: 0,
    textureWidth: Math.round(innerWidth * 0.5), textureHeight: Math.round(innerHeight * 0.5),
  });
  ice.material.uniforms.uTime = U.uTime;      // Reflector clones the uniforms; share the live ones
  ice.material.uniforms.uAur = U.uAur;
  ice.rotation.x = -Math.PI / 2;
  return ice;
}

// ---------- houseboats ----------
function houseboat(rnd, palette) {
  const g = new THREE.Group();
  const w = 6 + rnd() * 3, d = 4 + rnd() * 1.5, h = 2.4 + rnd() * 0.8;
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.9 });
  const wallMat = new THREE.MeshStandardMaterial({ color: palette[Math.floor(rnd() * palette.length)], roughness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xa8bccb, roughness: 1 });  // snow on the roof
  const hull = new THREE.Mesh(new THREE.BoxGeometry(w * 1.1, 0.9, d * 1.15), hullMat); hull.position.y = 0.45; g.add(hull);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat); cab.position.y = 0.9 + h / 2; g.add(cab);
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(d * 0.62, d * 0.62, w * 1.06, 3, 1), roofMat);
  roof.rotation.z = Math.PI / 2; roof.rotation.x = Math.PI / 2 + Math.PI / 6;  // a ridge running along the boat
  roof.scale.set(1, 1, 0.55); roof.position.y = 0.9 + h + d * 0.16; g.add(roof);
  const win = new THREE.MeshBasicMaterial({ color: WARM, fog: true });
  const n = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    if (rnd() < 0.2) continue;                       // a dark room
    const pw = 0.7 + rnd() * 0.4, ph = 0.8 + rnd() * 0.3;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), win);
    p.position.set(-w / 2 + (w * (i + 0.5)) / n, 0.9 + h * 0.55, d / 2 + 0.02);
    g.add(p);
  }
  const chim = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.2, 0.35), hullMat);
  chim.position.set(w * 0.3, 0.9 + h + d * 0.3, 0); g.add(chim);
  return g;
}

// ---------- canvas tipis lit from inside ----------
function tipi(rnd, U) {
  const g = new THREE.Group();
  const r = 2.3 + rnd() * 0.6, h = 5.6 + rnd() * 1.0;
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: false,
    uniforms: { uTime: U.uTime, uSeed: { value: rnd() * 10 } },
    vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uSeed; varying vec2 vUv;
      void main(){
        float flick = 0.88 + 0.12 * sin(uTime * 7.0 + uSeed) * sin(uTime * 3.1 + uSeed * 2.0);
        float seam = 0.82 + 0.18 * smoothstep(0.0, 0.08, abs(fract(vUv.x * 10.0) - 0.5));
        float door = 1.0 - 0.75 * step(abs(vUv.x - 0.25), 0.035) * step(vUv.y, 0.32);
        vec3 c = vec3(0.62, 0.24, 0.07) * mix(1.0, 0.12, pow(vUv.y, 0.6)) * flick * seam * door;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 28, 1, true), mat);
  cone.position.y = h / 2; g.add(cone);
  const pole = new THREE.MeshBasicMaterial({ color: 0x0a0806, fog: true });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 2.2), pole);
    p.position.set(Math.cos(a) * 0.32, h + 0.7, Math.sin(a) * 0.32);
    p.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
    g.add(p);
  }
  return g;
}

// ---------- two watchers and a tripod, seen from behind ----------
function watchers() {
  const ink = new THREE.MeshBasicMaterial({ color: 0x030406, side: THREE.DoubleSide, fog: true });
  const flat = (pts) => new THREE.Mesh(shapeGeo(pts), ink);
  const disc = (r, cx, cy) => { const p = []; for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return flat(p); };
  const person = (s) => {
    const g = new THREE.Group();
    g.add(flat([[-0.13, 0], [-0.05, 0], [-0.07, 0.75], [0.07, 0.75], [0.05, 0], [0.13, 0], [0.16, 0.9], [-0.16, 0.9]]));   // legs
    g.add(flat([[-0.30, 0.78], [0.30, 0.78], [0.25, 1.42], [0.12, 1.50], [-0.12, 1.50], [-0.25, 1.42]]));                // parka
    g.add(disc(0.16, 0, 1.62));                                                                                             // hood
    const arm = new THREE.Group(); arm.position.set(0.24, 1.40, 0.01);
    arm.add(flat([[-0.05, 0], [0.05, 0], [0.06, -0.62], [-0.06, -0.62]]));
    g.add(arm);
    g.scale.setScalar(s);
    return { g, arm };
  };
  const g = new THREE.Group();
  const a = person(1.0), b = person(0.93);
  a.g.position.set(0, 0, 0); b.g.position.set(1.15, 0, -0.25);
  g.add(a.g, b.g);
  const tri = new THREE.Group(); tri.position.set(-0.9, 0, 0.1);
  for (const [x, z] of [[-0.25, 0.15], [0.25, 0.15], [0, -0.28]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 1.4), ink);
    leg.position.set(x / 2, 0.66, z / 2); leg.rotation.set(-z * 0.35, 0, x * 0.35); tri.add(leg);
  }
  const cam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.12), ink); cam.position.y = 1.36; cam.rotation.x = -0.6; tri.add(cam);
  g.add(tri);
  return { g, pointArm: b.arm };
}

export function makeYellowknife(scene, U) {
  U.uAur = { value: 1 };
  const glows = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
  scene.add(makeIce(U, scene.fog, glows));

  // far shores, farthest first; the town sits on the right
  const shoreCols = [0x0d1a22, 0x0a151c, 0x071017, 0x040a0f];
  scene.add(treeline(-760, 2400, 26, 18, shoreCols[0], 11));
  scene.add(treeline(-520, 2000, 16, 17, shoreCols[1], 12, 120));
  scene.add(treeline(-330, 1500, 10, 16, shoreCols[2], 13, -200));
  scene.add(treeline(-200, 520, 6, 15, shoreCols[3], 14, -330));

  // town lights low on the right shore, and a few taller blocks
  {
    const rnd = mulberry32(31), pos = [], col = [];
    for (let i = 0; i < 520; i++) {
      const tower = rnd() < 0.18;
      const x = 330 + rnd() * 420, z = -505 - rnd() * 40;
      const y = 2 + rnd() * (tower ? 34 : 10);
      pos.push(x, y, z);
      const c = rnd() < 0.75 ? [1.0, 0.72, 0.38] : [0.85, 0.9, 1.0];
      col.push(...c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.6, vertexColors: true, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.85 })));
  }

  // two snowy granite points: spruce on the left, the tipi camp on the right
  const snowMat = new THREE.MeshStandardMaterial({ color: 0x9fb2c2, roughness: 1 });
  const isles = [
    { c: V(-24, -1.4, -8), s: V(22, 3.4, 15), trees: 46, seed: 41 },
    { c: V(34, -1.6, -50), s: V(30, 3.6, 16), trees: 30, seed: 42 },
  ];
  const sprMat = new THREE.MeshBasicMaterial({ color: 0x020406, side: THREE.DoubleSide, fog: true });
  const isleTop = (isle, x, z) => {
    const dx = (x - isle.c.x) / isle.s.x, dz = (z - isle.c.z) / isle.s.z;
    const k = 1 - dx * dx - dz * dz;
    return k > 0 ? isle.c.y + isle.s.y * Math.sqrt(k) : null;
  };
  for (const isle of isles) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), snowMat);
    m.scale.copy(isle.s); m.position.copy(isle.c); scene.add(m);
    const rnd = mulberry32(isle.seed);
    for (let i = 0; i < isle.trees; i++) {
      const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 0.8;
      const x = isle.c.x + Math.cos(a) * rr * isle.s.x, z = isle.c.z + Math.sin(a) * rr * isle.s.z;
      if (isle.seed === 42 && x < 38 && z > -54) continue;      // keep the camp clearing open
      const y = isleTop(isle, x, z); if (y === null) continue;
      const t = nearSpruce(6 + rnd() * 9, rnd, sprMat);
      t.position.set(x, y - 0.2, z); scene.add(t);
    }
  }

  // tipi camp in the clearing on the right point
  {
    const rnd = mulberry32(51);
    const spots = [[24, -44], [29.5, -46.5], [20, -48.5], [27, -51.5]];
    spots.forEach(([x, z], i) => {
      const tp = tipi(rnd, U);
      const y = isleTop(isles[1], x, z) ?? 0;
      tp.position.set(x, y - 0.15, z); scene.add(tp);
      glows[i].set(x, 0, z, 9);
    });
  }

  // houseboats frozen into the bay
  {
    const rnd = mulberry32(61);
    const palette = [0x3a1a18, 0x1c2a3c, 0x3b3420, 0x22301f, 0x2e2a33];
    const spots = [[-26, -92], [-8, -104], [8, -88], [22, -112], [-40, -120]];
    spots.forEach(([x, z], i) => {
      const hb = houseboat(rnd, palette);
      hb.position.set(x, 0, z); hb.rotation.y = (rnd() - 0.5) * 0.5; scene.add(hb);
      if (i < 4) glows[4 + i].set(x, 0, z + 4, 7);
    });
  }

  const w = watchers();
  w.g.position.set(4, 0, -7);
  scene.add(w.g);

  // ---------- camera ----------
  // looking straight up: lookAt needs a target that is not exactly overhead
  const SHOTS = [
    { t0: 0,  t1: 9,  fov: 46, a: [V(-6, 1.1, 22), V(14, 8, -200)],   b: [V(-2, 0.9, 17), V(10, 8.5, -200)] },
    { t0: 9,  t1: 17, fov: 40, a: [V(4, 0.6, 10), V(-20, 6, -60)],    b: [V(1, 0.6, 3), V(-14, 7, -70)] },
    { t0: 17, t1: 25, fov: 38, a: [V(10, 1.6, -26), V(26, 5, -48)],   b: [V(13, 1.7, -30), V(26, 6.5, -48)] },
    { t0: 25, t1: 32, fov: 40, a: [V(-6, 0.9, -58), V(-2, 6, -110)],  b: [V(2, 0.9, -64), V(0, 7, -110)] },
    { t0: 32, t1: 39, fov: 42, a: [V(6.5, 1.1, -1.0), V(5.0, 2.6, -14)], b: [V(4.4, 1.1, -0.6), V(5.0, 3.6, -14)] },
    { t0: 39, t1: 48, fov: 78, up: true, a: [V(4.6, 1.6, -5.5), 0], b: [V(4.6, 1.6, -5.5), 1.4] },
    { t0: 48, t1: 52, fov: 50, a: [V(-4, 0.3, 4), V(-40, 5, -120)], b: [V(2, 0.3, 2), V(-10, 6, -130)] },
    { t0: 52, t1: 57.5, fov: 44, a: [V(0, 0.5, 26), V(4, 8, -200)],   b: [V(0, 9, 62), V(4, 14, -200)] },
  ];
  U.uCenter.value.set(4, 6, -8);         // diamond dust around the watchers

  function setCam(camera, s, u) {
    if (s.up) {
      const p = s.a[0], ang = s.a[1] + (s.b[1] - s.a[1]) * u;
      camera.position.copy(p);
      camera.lookAt(p.x + Math.sin(ang) * 0.5, p.y + 10, p.z - Math.cos(ang) * 0.5);
      return true;
    }
    return false;
  }

  function update(t) {
    U.uAur.value = auroraLevel(t);
    w.pointArm.rotation.z = 2.5 * smoothstep(40.5, 42.5, t);     // the second watcher points up
  }

  return { shots: SHOTS, dips: [9, 32, 48], setCam, update };
}
