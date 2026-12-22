import * as THREE from 'three';
import type { WoodId } from './meta';
import { Kit, rock, tube, type Surf, type V3 } from './models';
import { TAU, lerp } from './math';

/**
 * Die drei Sonderbäume – im Gelände und (mit derselben Krone, nur größer) im
 * Holzfäll-Minispiel.
 *
 * Eisenholz: knorrig, dunkel, mit Bronzebändern und glimmenden Rissen.
 * Mondweide: schlank und silbern, mit hängenden Leuchtsträhnen.
 * Blutbaum: Schirmkrone in Karmin, aus der leuchtender Saft tropft.
 *
 * Jeder Baum besteht aus genau zwei Meshes (Stamm, Krone). Die Geometrien
 * werden pro Art einmal gebaut und geteilt.
 */

export interface WoodLook {
  bark: number;
  barkDark: number;
  /** helles Holz in der Kerbe */
  cut: number;
  ring: number;
  glow: number;
  leaf: [number, number, number];
}

export const WOOD_LOOK: Record<WoodId, WoodLook> = {
  eisen: { bark: 0x3b2e31, barkDark: 0x241c22, cut: 0xdba566, ring: 0x8a5a30, glow: 0xffa63a, leaf: [0x2f5a4a, 0x6e5a2c, 0x9a6a2e] },
  mond: { bark: 0xb4bbd4, barkDark: 0x454664, cut: 0xf0ecff, ring: 0x9d9ac8, glow: 0xa9c4ff, leaf: [0x6b74b8, 0x8f9ada, 0xc4ccf6] },
  blut: { bark: 0x45202a, barkDark: 0x2a1119, cut: 0xf0906a, ring: 0xa83a34, glow: 0xff4a32, leaf: [0x6e1426, 0x9c2130, 0xd0433a] },
};

/** Leuchtpunkt in der Krone (für Glow-Sprites im Minispiel) */
export interface Lamp {
  p: V3;
  size: number;
}

interface TreeParts {
  trunk: THREE.BufferGeometry;
  canopy: THREE.BufferGeometry;
  lamps: Lamp[];
}

/** Gemeinsame Uhr für Wind und Glimmen */
const TIME = { value: 0 };
const tick = () => {
  TIME.value = performance.now() * 0.001;
};

/**
 * Vertexfarben-Material mit Rauheit/Metall/Leuchten aus `aSurf`, dezentem Wind
 * und farbigem Randlicht, damit sich die Sonderbäume vom Wald abheben.
 */
export function makeTreeMaterial(type: WoodId, opts: { sway?: number; fill?: number; rim?: number } = {}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, flatShading: true });
  const uniforms = {
    uTime: TIME,
    uSway: { value: opts.sway ?? 0 },
    uHang: { value: type === 'mond' ? 1 : 0 },
    uRim: { value: new THREE.Color(WOOD_LOOK[type].glow).multiplyScalar(opts.rim ?? 0.28) },
    uFill: { value: opts.fill ?? 0.2 },
  };
  mat.customProgramCacheKey = () => 'sonderbaum-v1';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSurf;\nvarying vec3 vSurf;\nvarying float vPhase;\nuniform float uTime;\nuniform float uSway;\nuniform float uHang;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vSurf = aSurf;
        float ph = uTime * 1.3 + modelMatrix[3].x * 0.7 + modelMatrix[3].z * 0.9;
        vPhase = ph * 1.6 + position.x * 2.1 + position.y * 1.7;
        float wk = max(0.0, position.y - 2.3) * 0.45;
        wk += max(0.0, 3.7 - position.y) * smoothstep(0.75, 1.5, length(position.xz)) * uHang * 1.3;
        transformed.x += sin(ph + position.z * 1.9 + position.x * 0.7) * uSway * wk;
        transformed.z += cos(ph * 0.8 + position.x * 1.8) * uSway * wk;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurf;\nvarying float vPhase;\nuniform vec3 uRim;\nuniform float uFill;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vSurf.y;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vSurf.z * (0.84 + 0.16 * sin(vPhase));
        {
          float rimF = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
          totalEmissiveRadiance += uRim * pow(rimF, 3.0);
          float key = max(0.0, dot(normal, normalize(vec3(-0.45, 0.7, 0.55))));
          totalEmissiveRadiance += diffuseColor.rgb * uFill * (0.3 + key);
        }`,
      );
  };
  return mat;
}

// ------------------------------------------------------------ Bausteine
/** Fester Zufall, damit jeder Baum einer Art gleich aussieht */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const gem = (r: number, sx = 1, sy = 1.6, sz = 1) => new THREE.OctahedronGeometry(r).scale(sx, sy, sz);

/** Laubwolke: dunkler Kern, darauf ein Pelz aus gefalteten Blättern. */
function blob(k: Kit, p: V3, r: number, flat: number, seed: number, color: number, e = 0.04): void {
  const g = rock(r * 0.8, seed, 0.3);
  g.scale(1, flat, 1);
  const dim = new THREE.Color(color).multiplyScalar(0.42).getHex();
  k.add(g, { c: dim, r: 0.95, e: e * 0.4, v: 0.2 }, { p, r: [0, seed * 1.7, 0] });
  const rnd = seeded(seed * 977 + 13);
  const n = Math.round(46 + r * 120);
  const tones = [0.72, 1, 1.32];
  const verts: number[][] = [[], [], []];
  const dir = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const side = new THREE.Vector3();
  const at = new THREE.Vector3();
  const up = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 1.72;
    const a = i * 2.399963 + rnd() * 0.5;
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    dir.set(Math.cos(a) * q, y, Math.sin(a) * q);
    const len = (0.17 + rnd() * 0.12) * (0.75 + r * 0.45);
    at.copy(dir).multiplyScalar(r * (0.8 + rnd() * 0.18));
    at.y *= flat;
    // Blätter fallen nach außen und unten
    tip.copy(dir).addScaledVector(up.set(rnd() - 0.5, -0.55 + rnd() * 0.5, rnd() - 0.5), 0.9).normalize();
    side.crossVectors(tip, dir).normalize();
    if (!(side.lengthSq() > 0.5)) side.set(1, 0, 0);
    const w = len * (0.3 + rnd() * 0.08);
    const lift = up.copy(dir).multiplyScalar(len * 0.12);
    const A = [at.x, at.y, at.z];
    const B = [at.x + tip.x * len, at.y + tip.y * len, at.z + tip.z * len];
    const mx = at.x + tip.x * len * 0.45;
    const my = at.y + tip.y * len * 0.45;
    const mz = at.z + tip.z * len * 0.45;
    const L = [mx + side.x * w + lift.x, my + side.y * w + lift.y, mz + side.z * w + lift.z];
    const R = [mx - side.x * w + lift.x, my - side.y * w + lift.y, mz - side.z * w + lift.z];
    // oben heller als unten
    const out = verts[Math.min(2, Math.max(0, Math.floor((dir.y * 0.5 + 0.5) * 2.2 + rnd() * 0.9)))];
    out.push(...A, ...B, ...L, ...A, ...R, ...B);
  }
  verts.forEach((list, i) => {
    if (!list.length) return;
    const leaf = new THREE.BufferGeometry();
    leaf.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    leaf.computeVertexNormals();
    k.add(leaf, { c: new THREE.Color(color).multiplyScalar(tones[i]).getHex(), r: 0.72, e: e * (0.6 + i * 0.6), v: 0.16 }, { p });
  });
}

/** Stammachse: Versatz bei y = 0 und y = h ist null, dazwischen geschwungen */
interface Trunk {
  h: number;
  r0: number;
  r1: number;
  bend: number;
}

function axis(t: Trunk, y: number): [number, number] {
  const k = (y / t.h) * Math.PI;
  return [Math.sin(k * 2) * t.bend, Math.sin(k) * t.bend * 0.7];
}

const radiusAt = (t: Trunk, y: number) => lerp(t.r0, t.r1, Math.min(1, Math.max(0, y / t.h)));

function onTrunk(t: Trunk, y: number, ang: number, out = 1): V3 {
  const [x, z] = axis(t, y);
  const r = radiusAt(t, y) * out;
  return [x + Math.cos(ang) * r, y, z + Math.sin(ang) * r];
}

/** Knorriger Stamm mit Wurzelansatz */
function trunkBody(k: Kit, t: Trunk, surf: Surf, ripples: number, depth: number): void {
  const pts: V3[] = [];
  for (let i = 0; i <= 6; i++) {
    const y = -0.15 + (i / 6) * (t.h + 0.15);
    const [x, z] = axis(t, y);
    pts.push([x, y, z]);
  }
  const g = tube(pts, t.r0, t.r1, 11, 10);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const [x, z] = axis(t, v.y);
    const a = Math.atan2(v.z - z, v.x - x);
    const flare = Math.max(0, 0.55 - v.y) * 0.75;
    const s = 1 + Math.sin(a * ripples + v.y * 2.4) * depth + flare * (0.6 + 0.4 * Math.sin(a * 5));
    pos.setXYZ(i, x + (v.x - x) * s, v.y, z + (v.z - z) * s);
  }
  g.computeVertexNormals();
  k.add(g, surf);
}

function roots(k: Kit, n: number, reach: number, thick: number, surf: Surf, rnd: () => number): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd() * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r = reach * (0.8 + rnd() * 0.35);
    const bend = (rnd() - 0.5) * 0.5;
    k.add(
      tube(
        [
          [c * 0.26, 0.5, s * 0.26],
          [c * r * 0.66 - s * bend * 0.3, 0.1, s * r * 0.66 + c * bend * 0.3],
          [c * r, -0.12, s * r],
        ],
        thick,
        0.025,
        5,
        6,
      ),
      surf,
    );
  }
}

/** Zickzack-Ader auf der Rinde */
function vein(k: Kit, t: Trunk, ang: number, y0: number, y1: number, surf: Surf, rnd: () => number, out = 1.13): void {
  const pts: V3[] = [];
  let a = ang;
  for (let i = 0; i <= 5; i++) {
    a += (rnd() - 0.5) * 0.55;
    pts.push(onTrunk(t, lerp(y0, y1, i / 5), a, out));
  }
  k.add(tube(pts, 0.032, 0.008, 4, 10), surf);
}

// ------------------------------------------------------------ Eisenholz
function ironTree(): TreeParts {
  const look = WOOD_LOOK.eisen;
  const rnd = seeded(4711);
  const t: Trunk = { h: 2.4, r0: 0.5, r1: 0.34, bend: 0.11 };
  const bark: Surf = { c: look.bark, r: 0.82, m: 0.18, v: 0.22 };
  const dark: Surf = { c: look.barkDark, r: 0.8, m: 0.25, v: 0.18 };
  const bronze: Surf = { c: 0xb07a38, r: 0.34, m: 0.9, e: 0.12, v: 0.1 };
  const ember: Surf = { c: look.glow, r: 0.4, e: 2, v: 0.05 };

  const trunk = new Kit();
  trunkBody(trunk, t, bark, 5, 0.13);
  roots(trunk, 6, 1.02, 0.19, dark, rnd);
  // gedrehte Strebewülste
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    const pts: V3[] = [];
    for (let j = 0; j <= 4; j++) pts.push(onTrunk(t, 0.15 + j * 0.56, a + j * 0.42, 0.94));
    trunk.add(tube(pts, 0.13, 0.05, 5, 10), dark);
  }
  for (const y of [0.72, 1.86]) {
    const [x, z] = axis(t, y);
    const R = radiusAt(t, y) * 1.17;
    const band = new THREE.CylinderGeometry(R, R * 1.03, 0.17, 11, 1, true);
    trunk.add(band, bronze, { p: [x, y, z] });
    for (const dy of [-0.095, 0.095]) {
      const lip = new THREE.TorusGeometry(R * 1.02, 0.028, 4, 11);
      trunk.add(lip, bronze, { p: [x, y + dy, z], r: [Math.PI / 2, 0, 0] });
    }
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + y;
      trunk.add(gem(0.05, 1, 1.3, 1), ember, { p: [x + Math.cos(a) * R * 1.02, y, z + Math.sin(a) * R * 1.02] });
    }
  }
  for (let i = 0; i < 4; i++) vein(trunk, t, (i / 4) * TAU + 0.9, 0.9, 1.7, ember, rnd, 1.14);

  const canopy = new Kit();
  const lamps: Lamp[] = [];
  const limbs: V3[] = [
    [1.3, 3.55, 0.35],
    [-1.25, 3.4, -0.2],
    [0.15, 3.7, -1.2],
    [-0.35, 3.3, 1.15],
    [0.05, 4.05, 0.05],
  ];
  limbs.forEach(([x, y, z], i) => {
    canopy.add(
      tube(
        [
          [0, 2.2, 0],
          [x * 0.42, 2.85 + (y - 3.3) * 0.3, z * 0.42],
          [x * 0.68, y - 0.18, z * 0.68],
          [x, y, z],
        ],
        0.25 - i * 0.015,
        0.07,
        7,
        9,
      ),
      bark,
    );
    // bronzene Manschette am Ast
    canopy.add(new THREE.TorusGeometry(0.19, 0.04, 4, 8), bronze, { p: [x * 0.42, 2.85 + (y - 3.3) * 0.3, z * 0.42], r: [Math.PI / 2 - z * 0.5, 0, x * 0.5] });
    const big = i === 4;
    blob(canopy, [x, y + 0.22, z], big ? 0.98 : 0.76, 0.72, 11 + i, look.leaf[0]);
    blob(canopy, [x * 1.28, y + 0.02, z * 1.28 + 0.1], 0.46, 0.75, 31 + i, look.leaf[1]);
    blob(canopy, [x * 0.8 - 0.2, y + (big ? 0.72 : 0.55), z * 0.8 + 0.12], big ? 0.52 : 0.42, 0.8, 51 + i, look.leaf[2], 0.14);
    // Kantige Blattspitzen
    for (let s = 0; s < 6; s++) {
      const a = rnd() * TAU;
      const rr = big ? 0.95 : 0.74;
      canopy.add(new THREE.ConeGeometry(0.1, 0.4, 4), { c: look.leaf[s % 3], r: 0.6, m: 0.35, e: 0.1 }, {
        p: [x + Math.cos(a) * rr, y + 0.22 + (rnd() - 0.4) * 0.6, z + Math.sin(a) * rr],
        r: [Math.sin(a) * 1.35, 0, -Math.cos(a) * 1.35],
      });
    }
  });
  // glühende Harzlaternen
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3;
    const r = 0.85 + rnd() * 0.75;
    const y = 2.72 + rnd() * 0.4;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    canopy.add(new THREE.CylinderGeometry(0.012, 0.012, 0.4, 3), bronze, { p: [x, y + 0.28, z] });
    canopy.add(new THREE.ConeGeometry(0.1, 0.09, 5), bronze, { p: [x, y + 0.11, z] });
    canopy.add(gem(0.1, 1, 1.45, 1), { c: 0xffb648, r: 0.3, e: 2.6, v: 0 }, { p: [x, y - 0.06, z] });
    lamps.push({ p: [x, y - 0.06, z], size: 0.7 });
  }
  return { trunk: trunk.build(), canopy: canopy.build(), lamps };
}

// ------------------------------------------------------------ Mondweide
function moonTree(): TreeParts {
  const look = WOOD_LOOK.mond;
  const rnd = seeded(1234);
  const t: Trunk = { h: 2.7, r0: 0.44, r1: 0.24, bend: 0.2 };
  const bark: Surf = { c: look.bark, r: 0.6, m: 0.3, e: 0.06, v: 0.1 };
  const mark: Surf = { c: look.barkDark, r: 0.8, v: 0.1 };
  const moon: Surf = { c: 0xdbe8ff, r: 0.3, e: 2.2, v: 0 };

  const trunk = new Kit();
  trunkBody(trunk, t, bark, 4, 0.07);
  roots(trunk, 7, 1.05, 0.13, bark, rnd);
  for (let i = 0; i < 17; i++) {
    const y = 0.25 + rnd() * 2.1;
    const a = rnd() * TAU;
    const p = onTrunk(t, y, a, 1.01);
    trunk.add(gem(0.1, 1.25, 0.3, 0.3), mark, { p, r: [0, -a + Math.PI / 2, (rnd() - 0.5) * 0.35] });
  }
  for (let i = 0; i < 3; i++) vein(trunk, t, (i / 3) * TAU, 0.2, 1.5 + i * 0.3, { c: 0x9fc0ff, r: 0.3, e: 1.3 }, rnd, 1.08);
  // Mondsteine zwischen den Wurzeln
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.5;
    const r = 0.75 + rnd() * 0.35;
    trunk.add(gem(0.07, 1, 2, 1), moon, { p: [Math.cos(a) * r, 0.06, Math.sin(a) * r], r: [(rnd() - 0.5) * 0.6, 0, (rnd() - 0.5) * 0.6] });
  }

  const canopy = new Kit();
  const lamps: Lamp[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    canopy.add(
      tube(
        [
          [0, 2.45, 0],
          [c * 0.35, 3.45, s * 0.35],
          [c * 0.95, 4.0, s * 0.95],
          [c * 1.45, 3.85, s * 1.45],
        ],
        0.14,
        0.035,
        5,
        9,
      ),
      bark,
    );
    blob(canopy, [c * 0.95, 3.98 + (i % 2) * 0.12, s * 0.95], 0.66, 0.58, 71 + i, look.leaf[i % 2], 0.1);
    blob(canopy, [c * 1.42, 3.72, s * 1.42], 0.36, 0.7, 91 + i, look.leaf[1], 0.14);
  }
  blob(canopy, [0, 4.12, 0], 0.98, 0.62, 5, look.leaf[1], 0.1);
  blob(canopy, [0.15, 4.52, -0.1], 0.56, 0.68, 6, look.leaf[2], 0.2);
  // hängende Strähnen mit Blättchen und Leuchtperlen
  const strands = 30;
  for (let i = 0; i < strands; i++) {
    const a = (i / strands) * TAU + rnd() * 0.18;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r = i % 3 === 0 ? 1.0 + rnd() * 0.25 : 1.45 + rnd() * 0.4;
    const top = i % 3 === 0 ? 3.7 : 3.72 + rnd() * 0.2;
    const low = 1.6 + rnd() * 1.1;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(c * r * 0.72, top + 0.15, s * r * 0.72),
      new THREE.Vector3(c * r, top - 0.12, s * r),
      new THREE.Vector3(c * (r + 0.14), (top + low) / 2, s * (r + 0.14)),
      new THREE.Vector3(c * (r + 0.08), low, s * (r + 0.08)),
    ]);
    canopy.add(
      tube(
        curve.points.map((p) => [p.x, p.y, p.z] as V3),
        0.018,
        0.008,
        3,
        9,
      ),
      { c: look.leaf[1], r: 0.6, e: 0.45 },
    );
    const at = new THREE.Vector3();
    for (let j = 1; j < 8; j++) {
      curve.getPointAt(j / 8.3 + 0.03, at);
      canopy.add(gem(0.055, 0.8, 2.1, 0.35), { c: look.leaf[(i + j) % 3 === 0 ? 2 : 1], r: 0.55, e: 0.42 }, {
        p: [at.x + (rnd() - 0.5) * 0.08, at.y, at.z + (rnd() - 0.5) * 0.08],
        r: [(rnd() - 0.5) * 0.7, -a, (j % 2 ? 1 : -1) * 0.55],
      });
    }
    if (i % 2 === 0) {
      canopy.add(gem(0.07, 1, 1.35, 1), moon, { p: [c * (r + 0.08), low - 0.06, s * (r + 0.08)] });
      if (i % 4 === 0) lamps.push({ p: [c * (r + 0.08), low - 0.06, s * (r + 0.08)], size: 0.55 });
    }
  }
  return { trunk: trunk.build(), canopy: canopy.build(), lamps };
}

// ------------------------------------------------------------ Blutbaum
function bloodTree(): TreeParts {
  const look = WOOD_LOOK.blut;
  const rnd = seeded(999);
  const t: Trunk = { h: 2.3, r0: 0.5, r1: 0.37, bend: 0.06 };
  const bark: Surf = { c: look.bark, r: 0.75, m: 0.08, v: 0.2 };
  const dark: Surf = { c: look.barkDark, r: 0.8, v: 0.15 };
  const sap: Surf = { c: 0xff3a28, r: 0.2, e: 2.1, v: 0.05 };

  const trunk = new Kit();
  trunkBody(trunk, t, bark, 7, 0.09);
  roots(trunk, 8, 1.1, 0.16, dark, rnd);
  for (let i = 0; i < 6; i++) vein(trunk, t, (i / 6) * TAU + 0.3, 0.08, 1.1 + rnd() * 1.15, sap, rnd, 1.09);
  for (let i = 0; i < 7; i++) {
    const a = rnd() * TAU;
    const r = 0.6 + rnd() * 0.45;
    trunk.add(rock(0.09 + rnd() * 0.06, i, 0.2).scale(1.6, 0.35, 1.6), sap, { p: [Math.cos(a) * r, 0.02, Math.sin(a) * r] });
  }

  const canopy = new Kit();
  const lamps: Lamp[] = [];
  const ribs = 10;
  for (let i = 0; i < ribs; i++) {
    const a = (i / ribs) * TAU + rnd() * 0.2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r = i % 2 ? 1.72 : 1.3;
    const y = i % 2 ? 3.92 : 4.2;
    canopy.add(
      tube(
        [
          [c * 0.12, 2.1, s * 0.12],
          [c * 0.42, 2.9, s * 0.42],
          [c * r * 0.62, y - 0.45, s * r * 0.62],
          [c * r, y, s * r],
        ],
        0.17,
        0.045,
        6,
        9,
      ),
      bark,
    );
    if (i % 2) vein(canopy, { h: 3, r0: 0.3, r1: 0.3, bend: 0 }, a, 2.2, 2.9, sap, rnd, 0.95);
    blob(canopy, [c * r, y + 0.1, s * r], 0.6, 0.44, 111 + i, look.leaf[i % 2], 0.08);
    blob(canopy, [c * r * 0.82, y + 0.34, s * r * 0.82], 0.46, 0.42, 131 + i, look.leaf[2], 0.16);
    // Dornenkranz am Rand
    for (let j = -1; j <= 1; j++) {
      const b = a + j * 0.2;
      canopy.add(new THREE.ConeGeometry(0.085, 0.5, 4), { c: look.leaf[2], r: 0.55, e: 0.28 }, {
        p: [Math.cos(b) * (r + 0.52), y + 0.08, Math.sin(b) * (r + 0.52)],
        r: [Math.sin(b) * 1.25, 0, -Math.cos(b) * 1.25],
      });
    }
    // Safttropfen
    const len = 0.22 + rnd() * 0.55;
    const dx = c * (r + (rnd() - 0.5) * 0.3);
    const dz = s * (r + (rnd() - 0.5) * 0.3);
    canopy.add(new THREE.CylinderGeometry(0.014, 0.008, len, 3), sap, { p: [dx, y - 0.14 - len / 2, dz] });
    canopy.add(gem(0.085, 1, 1.4, 1), sap, { p: [dx, y - 0.2 - len, dz] });
    if (i % 2 === 0) lamps.push({ p: [dx, y - 0.2 - len, dz], size: 0.65 });
  }
  blob(canopy, [0, 4.28, 0], 1.15, 0.38, 7, look.leaf[1], 0.08);
  blob(canopy, [0, 4.55, 0], 0.72, 0.42, 8, look.leaf[2], 0.18);
  return { trunk: trunk.build(), canopy: canopy.build(), lamps };
}

const cache = new Map<WoodId, TreeParts>();

/** Geteilte Geometrien einer Art – nicht freigeben. */
export function treeParts(type: WoodId): Readonly<TreeParts> {
  let p = cache.get(type);
  if (!p) {
    p = type === 'eisen' ? ironTree() : type === 'mond' ? moonTree() : bloodTree();
    cache.set(type, p);
  }
  return p;
}

/**
 * Sonderbaum fürs Gelände: Ursprung am Boden, ca. 4,8 m hoch.
 * `canopy` und `trunk` gehören dieser einen Instanz (zum Ausblenden).
 */
export function buildWorldTree(type: WoodId): { group: THREE.Group; canopy: THREE.MeshStandardMaterial; trunk: THREE.MeshStandardMaterial } {
  const parts = treeParts(type);
  const trunk = makeTreeMaterial(type);
  trunk.transparent = true;
  const canopy = makeTreeMaterial(type, { sway: 0.05 });
  canopy.side = THREE.DoubleSide;
  canopy.transparent = true;
  canopy.opacity = 1;

  const group = new THREE.Group();
  group.name = `sonderbaum-${type}`;
  const stem = new THREE.Mesh(parts.trunk, trunk);
  stem.castShadow = true;
  stem.receiveShadow = true;
  const crown = new THREE.Mesh(parts.canopy, canopy);
  crown.castShadow = true;
  stem.onBeforeRender = tick;
  crown.onBeforeRender = tick;
  group.add(stem, crown);
  return { group, canopy, trunk };
}

/** Uhr weiterstellen (für Meshes, die selbst gebaut werden) */
export const tickTrees = tick;
