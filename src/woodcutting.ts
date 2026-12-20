import * as THREE from 'three';
import type { Game } from './game';
import { icon } from './icons';
import { isWood, type WoodId } from './meta';
import { Minigame } from './minigame';
import { TAU, clamp, damp, easeOutCubic, lerp, smoothstep } from './math';
import { Kit, makeCharMaterial, rock } from './models';
import { makeTreeMaterial, tickTrees, treeParts, WOOD_LOOK, type WoodLook } from './treeModels';
import './wood.css';

/**
 * Das Holzfäll-Minispiel: ein Ring zieht sich auf die Kerbe zusammen – im
 * richtigen Moment zuschlagen. Erst die Fallkerbe, dann der Baum gedreht für den
 * Fällschnitt; danach kippt er und die Stämme liegen bereit.
 */

/** Vergrößerung gegenüber dem Baum im Gelände */
const SCALE = 1.6;
const GROUND_Y = -2.1;
/** Schnitthöhe über dem Boden */
const CUT_Y = 1.45;
const TRUNK_TOP = 2.55 * SCALE;
const R_BASE = 0.84;
const R_TOP = 0.5;
/** halbe Höhe der Kerbe */
const NOTCH_H = 0.54;
const HITS_PER_SIDE = 3;
/** Azimut der beiden Kerben im Koordinatensystem des Stamms */
const NOTCH_AZ = [(78 * Math.PI) / 180, (258 * Math.PI) / 180];
/** Drehung der Insel je Seite: die aktive Kerbe zeigt erst rechts, dann links */
const TURN = [0, (-336 * Math.PI) / 180];
/** Sekunden, bis der Ring auf der Marke liegt – wird mit jedem Hieb schneller */
const BEATS = [1.1, 0.96, 0.86, 0.84, 0.76, 0.68];
const PERFECT = 0.075;
const GOOD = 0.175;
const PERFECT_NEEDED = 3;
/** Holmlänge der Axt bis zur Kopfmitte */
const AXE_L = 1.7;
const BLADE = 0.66;
const HEAD_SCALE = 1.25;

type Phase = 'intro' | 'chop' | 'turn' | 'creak' | 'fall' | 'down' | 'logs' | 'done';
type Quality = 'perfect' | 'good' | 'miss';

// ------------------------------------------------------------ Schnittbarer Körper
/** Fläche eines konvexen Körpers, Punkte gegen den Uhrzeigersinn von außen */
interface Face {
  pts: THREE.Vector3[];
  color: THREE.Color;
  emit: number;
  cut: boolean;
}

type Solid = Face[];

const CUT_WHITE = new THREE.Color(1, 1, 1);

/** Rindenfarbe auf der Bühne – die silberne Mondweide überstrahlt sonst das helle Kerbholz */
const stageBark = (type: WoodId) => new THREE.Color(WOOD_LOOK[type].bark).multiplyScalar(type === 'mond' ? 0.56 : 1).getHex();

/** Behält die Seite n·p <= c und verschließt die Schnittfläche mit hellem Holz. */
function clip(solid: Solid, n: THREE.Vector3, c: number): Solid {
  const out: Solid = [];
  const rim: THREE.Vector3[] = [];
  for (const f of solid) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < f.pts.length; i++) {
      const a = f.pts[i];
      const b = f.pts[(i + 1) % f.pts.length];
      const da = n.dot(a) - c;
      const db = n.dot(b) - c;
      if (da <= 0) pts.push(a);
      if (da <= 0 !== db <= 0) {
        const p = a.clone().lerp(b, da / (da - db));
        pts.push(p);
        if (!rim.some((q) => q.distanceToSquared(p) < 1e-8)) rim.push(p);
      }
    }
    if (pts.length >= 3) out.push({ ...f, pts });
  }
  if (rim.length >= 3 && out.length) {
    const mid = rim.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(rim.length);
    const up = n.clone().normalize();
    const e1 = Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(up).normalize() : new THREE.Vector3(1, 0, 0).cross(up).normalize();
    const e2 = up.clone().cross(e1);
    const angle = (p: THREE.Vector3) => {
      const d = p.clone().sub(mid);
      return Math.atan2(d.dot(e2), d.dot(e1));
    };
    rim.sort((a, b) => angle(a) - angle(b));
    out.push({ pts: rim, color: CUT_WHITE, emit: 0, cut: true });
  }
  return out;
}

/** Keilkerbe aus Richtung `az` – zwei Halbräume, der Rest sind bis zu zwei Stücke. */
function notch(solids: Solid[], az: number, depth: number): Solid[] {
  if (depth <= 0.001) return solids;
  const d = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
  const k = depth / NOTCH_H;
  const c0 = radiusAt(CUT_Y) - depth;
  const nA = new THREE.Vector3(d.x, -k, d.z);
  const nB = new THREE.Vector3(d.x, k, d.z);
  const cA = c0 - k * CUT_Y;
  const cB = c0 + k * CUT_Y;
  const out: Solid[] = [];
  for (const s of solids) {
    const below = clip(s, nA, cA);
    const above = clip(clip(s, nA.clone().negate(), -cA), nB, cB);
    if (below.length > 3) out.push(below);
    if (above.length > 3) out.push(above);
  }
  return out;
}

const radiusAt = (y: number) => lerp(R_BASE, R_TOP, clamp(y / TRUNK_TOP, 0, 1));

/** Achteckig-unregelmäßiger Kegelstumpf (bleibt konvex). */
function trunkSolid(color: number, seed: number): Solid {
  const n = 11;
  const bottom: THREE.Vector3[] = [];
  const top: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + Math.sin(i * 7.3 + seed) * 0.22) / n) * TAU;
    bottom.push(new THREE.Vector3(Math.sin(a) * R_BASE, 0, Math.cos(a) * R_BASE));
    top.push(new THREE.Vector3(Math.sin(a) * R_TOP, TRUNK_TOP, Math.cos(a) * R_TOP));
  }
  const faces: Solid = [];
  const face = (pts: THREE.Vector3[], k: number) => faces.push({ pts, color: new THREE.Color(color).multiplyScalar(k), emit: 0.03, cut: false });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    face([bottom[i], bottom[j], top[j], top[i]], 0.85 + ((i * 7919 + seed) % 10) * 0.035);
  }
  face(top.slice(), 0.9);
  face(bottom.slice().reverse(), 0.6);
  return faces;
}

/** Dünne Platte auf der Rinde (Borke, Adern, Male). */
function slab(az: number, y0: number, y1: number, width: number, lift: number, color: number, emit: number, lean = 0): Solid {
  const v = (y: number, side: number, out: number) => {
    const r = radiusAt(y) * out;
    const a = az + (side * width) / (2 * radiusAt(y)) + lean * (y - y0);
    return new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r);
  };
  const p = [v(y0, -1, 0.9), v(y0, 1, 0.9), v(y0, 1, lift), v(y0, -1, lift), v(y1, -1, 0.9), v(y1, 1, 0.9), v(y1, 1, lift), v(y1, -1, lift)];
  const col = new THREE.Color(color);
  return [
    [3, 2, 6, 7],
    [2, 1, 5, 6],
    [0, 3, 7, 4],
    [1, 0, 4, 5],
    [7, 6, 5, 4],
    [0, 1, 2, 3],
  ].map((ix) => ({ pts: ix.map((i) => p[i]), color: col, emit, cut: false }));
}

/** Ringband um den Stamm (Bronze beim Eisenholz). */
function bandSolid(y0: number, y1: number, color: number): Solid {
  const n = 11;
  const faces: Solid = [];
  const col = new THREE.Color(color);
  const ring = (y: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU;
      return new THREE.Vector3(Math.sin(a) * radiusAt(y) * 1.09, y, Math.cos(a) * radiusAt(y) * 1.09);
    });
  const lo = ring(y0);
  const hi = ring(y1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push({ pts: [lo[i], lo[j], hi[j], hi[i]], color: col, emit: 0.14, cut: false });
  }
  faces.push({ pts: hi.slice(), color: col, emit: 0.14, cut: false });
  faces.push({ pts: lo.slice().reverse(), color: col, emit: 0.14, cut: false });
  return faces;
}

function buildSolids(type: WoodId): Solid[] {
  const look = WOOD_LOOK[type];
  const bark = stageBark(type);
  const solids: Solid[] = [trunkSolid(bark, type.length * 3)];
  let s = 17;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const plates = type === 'mond' ? 0 : 40;
  const ridge = new THREE.Color(bark).lerp(new THREE.Color(look.barkDark), 0.55).getHex();
  for (let i = 0; i < plates; i++) {
    const y = -0.05 + (i % 6) * 0.66 + rnd() * 0.3;
    solids.push(slab((i / plates) * TAU * 7 + rnd(), y, y + 0.45 + rnd() * 0.75, 0.07 + rnd() * 0.08, 1.028 + rnd() * 0.022, i % 3 ? ridge : bark, 0.02, (rnd() - 0.5) * 0.3));
  }
  /** Ader aus kurzen, geknickten Stücken */
  const crack = (az: number, y: number, parts: number, emit: number) => {
    let a = az;
    let at = y;
    for (let i = 0; i < parts; i++) {
      const lean = (i % 2 ? -1 : 1) * (0.35 + rnd() * 0.5);
      const len = 0.16 + rnd() * 0.14;
      solids.push(slab(a, at, at + len, 0.028 - i * 0.004, 1.052, look.glow, emit, lean));
      a += lean * len;
      at += len;
    }
  };
  if (type === 'eisen') {
    solids.push(bandSolid(0.42, 0.66, 0xb07a38), bandSolid(2.72, 2.98, 0xb07a38));
    for (let i = 0; i < 6; i++) {
      crack((i / 6) * TAU + rnd() * 0.5, 1.8 + rnd() * 0.3, 4, 1.7);
      crack((i / 6) * TAU + 0.5, 0.68, 2, 1.5);
    }
  } else if (type === 'mond') {
    for (let i = 0; i < 30; i++) {
      const y = 0.1 + rnd() * 3.7;
      solids.push(slab(i * 2.4 + rnd(), y, y + 0.05 + rnd() * 0.06, 0.2 + rnd() * 0.24, 1.022, look.barkDark, 0, (rnd() - 0.5) * 0.4));
    }
    for (let i = 0; i < 5; i++) solids.push(slab((i / 5) * TAU + 0.2, 0.05, 0.85 + rnd() * 0.3, 0.035, 1.035, 0x8fb4ff, 1.4, (rnd() - 0.5) * 0.7));
  } else {
    for (let i = 0; i < 9; i++) crack((i / 9) * TAU, i % 2 ? 0.02 : 2.0 + rnd() * 0.8, 4, 1.7);
  }
  return solids;
}

/** Rinde (Vertexfarben) und Schnittholz als zwei Geometrien. */
function solidGeometry(solids: Solid[]): { bark: THREE.BufferGeometry; cut: THREE.BufferGeometry } {
  const pos: [number[], number[]] = [[], []];
  const col: number[] = [];
  const surf: number[] = [];
  for (const s of solids) {
    for (const f of s) {
      const t = f.cut ? 1 : 0;
      for (let i = 1; i < f.pts.length - 1; i++) {
        for (const p of [f.pts[0], f.pts[i], f.pts[i + 1]]) {
          pos[t].push(p.x, p.y, p.z);
          if (!f.cut) {
            col.push(f.color.r, f.color.g, f.color.b);
            surf.push(0.8, f.emit > 0.1 ? 0.5 : 0.1, f.emit);
          }
        }
      }
    }
  }
  const make = (p: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.computeVertexNormals();
    return g;
  };
  const bark = make(pos[0]);
  bark.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  bark.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 3));
  return { bark, cut: make(pos[1]) };
}

/**
 * Helles Holz mit Jahresringen um die lokale y-Achse und glimmendem Kern –
 * sichtbar in der Kerbe, am Stumpf und an den Stammenden.
 */
function cutMaterial(look: WoodLook, radius: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: look.cut, roughness: 0.7, flatShading: true, transparent: true });
  const uniforms = {
    uRing: { value: new THREE.Color(look.ring) },
    uCore: { value: new THREE.Color(look.glow) },
    uRad: { value: radius },
    uHot: { value: 0 },
  };
  mat.userData.hot = uniforms.uHot;
  mat.customProgramCacheKey = () => 'schnittholz-v1';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nuniform vec3 uRing;\nuniform vec3 uCore;\nuniform float uRad;\nuniform float uHot;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float rr = length(vObj.xz) / uRad;
        float wob = sin(atan(vObj.x, vObj.z) * 5.0) * 0.018 + sin(vObj.y * 9.0) * 0.012;
        float ring = smoothstep(0.55, 0.92, fract((rr + wob) * 6.5));
        diffuseColor.rgb = mix(diffuseColor.rgb, uRing, ring * 0.75);
        // Fasern entlang des Stamms
        diffuseColor.rgb *= 0.9 + 0.14 * step(0.5, fract(atan(vObj.x, vObj.z) * 9.0 + rr * 2.0));
        float core = 1.0 - smoothstep(0.04, 0.5, rr);
        diffuseColor.rgb = mix(diffuseColor.rgb, uCore, core * 0.8);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += uCore * core * 0.9 + diffuseColor.rgb * (0.16 + uHot);`,
      );
  };
  return mat;
}

// ------------------------------------------------------------ Requisiten
/** Axt: Ursprung am Griffende, Kopf oben, Schneide nach -x. */
function buildAxe(): THREE.Group {
  const k = new Kit();
  const wood = { c: 0x8a5a32, r: 0.7, v: 0.2 };
  const leather = { c: 0x33201a, r: 0.9 };
  const steel = { c: 0x8793ab, r: 0.3, m: 0.85, e: 0.04, v: 0.08 };
  const edge = { c: 0xe6efff, r: 0.18, m: 0.9, e: 0.32, v: 0 };
  const gold = { c: 0xe8c37a, r: 0.3, m: 0.9, e: 0.14 };
  k.add(new THREE.CylinderGeometry(0.066, 0.078, AXE_L + 0.2, 8), wood, { p: [0, (AXE_L + 0.2) / 2, 0] });
  k.add(new THREE.CylinderGeometry(0.094, 0.094, 0.46, 8), leather, { p: [0, 0.26, 0] });
  for (let i = 0; i < 4; i++) k.add(new THREE.TorusGeometry(0.094, 0.016, 4, 8), gold, { p: [0, 0.07 + i * 0.13, 0], r: [Math.PI / 2, 0, 0] });
  k.add(gemGeo(0.11), gold, { p: [0, -0.04, 0] });

  const extrude = (shape: THREE.Shape, depth: number, bevel: number) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 10 });
    g.translate(0, 0, -depth / 2);
    g.scale(HEAD_SCALE, HEAD_SCALE, 1.2);
    g.translate(0, AXE_L, 0);
    return g;
  };
  const head = new THREE.Shape();
  head.moveTo(0.14, 0.17);
  head.lineTo(-0.12, 0.16);
  head.quadraticCurveTo(-0.3, 0.2, -0.45, 0.4);
  head.quadraticCurveTo(-0.6, 0.02, -0.42, -0.46);
  head.quadraticCurveTo(-0.24, -0.2, -0.1, -0.17);
  head.lineTo(0.14, -0.16);
  head.lineTo(0.27, -0.08);
  head.lineTo(0.27, 0.09);
  head.closePath();
  k.add(extrude(head, 0.09, 0.028), steel);
  const blade = new THREE.Shape();
  blade.moveTo(-0.44, 0.4);
  blade.quadraticCurveTo(-0.66, 0.02, -0.42, -0.46);
  blade.quadraticCurveTo(-0.5, 0.0, -0.44, 0.4);
  k.add(extrude(blade, 0.03, 0.012), edge);
  k.add(new THREE.BoxGeometry(0.23, 0.46, 0.25), gold, { p: [0.02, AXE_L, 0] });
  k.add(gemGeo(0.07), { c: 0x6fe7c8, r: 0.2, e: 1.6 }, { p: [0.02, AXE_L, 0.145] });
  k.add(gemGeo(0.07), { c: 0x6fe7c8, r: 0.2, e: 1.6 }, { p: [0.02, AXE_L, -0.145] });

  const mesh = new THREE.Mesh(k.build(), makeCharMaterial(0x8fb4ff, 0.45, THREE.FrontSide, 0.22));
  const g = new THREE.Group();
  g.add(mesh);
  return g;
}

function gemGeo(r: number): THREE.BufferGeometry {
  return new THREE.OctahedronGeometry(r);
}

/** Schwebendes Stück Waldboden mit Wurzeln, Steinen, Gras und Leuchtpilzen. */
function buildIsland(type: WoodId): THREE.BufferGeometry {
  const look = WOOD_LOOK[type];
  const k = new Kit();
  let s = 77;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  k.add(new THREE.CylinderGeometry(2.75, 2.55, 0.22, 13), { c: 0x26473a, r: 0.95, e: 0.05, v: 0.3 }, { p: [0, -0.11, 0] });
  k.add(new THREE.CylinderGeometry(2.55, 1.9, 0.5, 13), { c: 0x3a2b2c, r: 0.95, v: 0.25 }, { p: [0, -0.47, 0] });
  k.add(new THREE.ConeGeometry(1.9, 1.3, 9), { c: 0x231b22, r: 0.95, v: 0.2 }, { p: [0, -1.36, 0], r: [Math.PI, 0.4, 0] });
  // Wurzeln
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rnd() * 0.4;
    const len = 0.9 + rnd() * 0.5;
    const g = new THREE.ConeGeometry(0.24, len, 5);
    g.translate(0, len / 2, 0);
    g.rotateX(Math.PI / 2 + 0.2);
    k.add(g, { c: look.barkDark, r: 0.9, v: 0.2 }, { p: [Math.sin(a) * 0.62, 0.18, Math.cos(a) * 0.62], r: [0, a, 0] });
  }
  for (let i = 0; i < 13; i++) {
    const a = rnd() * TAU;
    const r = 1.55 + rnd() * 1.05;
    k.add(rock(0.09 + rnd() * 0.16, i, 0.25), { c: 0x6d6878, r: 0.9, v: 0.2 }, { p: [Math.sin(a) * r, 0.03, Math.cos(a) * r], r: [rnd() * 3, rnd() * 3, 0] });
  }
  for (let i = 0; i < 70; i++) {
    const a = rnd() * TAU;
    const r = 1.05 + rnd() * 1.6;
    const h = 0.12 + rnd() * 0.24;
    k.add(new THREE.ConeGeometry(0.035, h, 3), { c: i % 3 ? 0x3f7a55 : 0x62935a, r: 0.9, e: 0.16 }, { p: [Math.sin(a) * r, h / 2, Math.cos(a) * r], r: [(rnd() - 0.5) * 0.6, 0, (rnd() - 0.5) * 0.6] });
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + rnd() * 0.5;
    const r = 1.3 + rnd() * 1.0;
    const h = 0.12 + rnd() * 0.14;
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    k.add(new THREE.CylinderGeometry(0.025, 0.035, h, 5), { c: 0xd8d0c0, r: 0.8 }, { p: [x, h / 2, z] });
    k.add(new THREE.SphereGeometry(0.075 + rnd() * 0.04, 7, 4, 0, TAU, 0, Math.PI / 2), { c: look.glow, r: 0.5, e: 1.1 }, { p: [x, h, z] });
  }
  return k.build();
}

function ringTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(32, 3);
  g.quadraticCurveTo(56, 30, 32, 61);
  g.quadraticCurveTo(8, 30, 32, 3);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Leaf {
  p: THREE.Vector3;
  v: THREE.Vector3;
  rot: THREE.Vector3;
  spin: THREE.Vector3;
  t: number;
  life: number;
  size: number;
}

const LEAVES = 150;

interface Cam {
  az: number;
  dist: number;
  x: number;
  y: number;
  z: number;
  lift: number;
}

const VIEW: Record<'wide' | 'chop0' | 'chop1' | 'fall' | 'logs', Cam> = {
  wide: { az: 0, dist: 17, x: 0, y: 1.45, z: 0, lift: 1.2 },
  chop0: { az: 0.14, dist: 10.3, x: 0.12, y: 0.12, z: 0, lift: 0.72 },
  chop1: { az: -0.14, dist: 10.3, x: -0.12, y: 0.12, z: 0, lift: 0.72 },
  fall: { az: 0, dist: 16.5, x: 1.4, y: 0.7, z: -0.8, lift: 1.9 },
  logs: { az: 0, dist: 10.4, x: 0, y: 0.1, z: 0, lift: 0.9 },
};

export class Woodcutting extends Minigame {
  override readonly risky = true;
  override readonly worldSpeed = 0.25;
  private type: WoodId = 'eisen';
  private phase: Phase = 'done';
  private phaseT = 0;

  // Bühne
  private island = new THREE.Group();
  private tree = new THREE.Group();
  private upper: THREE.Group | null = null;
  private canopy: THREE.Group | null = null;
  private logs: THREE.Group | null = null;
  private barkMesh: THREE.Mesh | null = null;
  private cutMesh: THREE.Mesh | null = null;
  private barkMat: THREE.MeshStandardMaterial | null = null;
  private cutMat: THREE.MeshStandardMaterial | null = null;
  private canopyMat: THREE.MeshStandardMaterial | null = null;
  private upperMats: THREE.Material[] = [];
  private solids: Solid[] = [];
  private owned: { dispose(): void }[] = [];
  private lamps: THREE.Sprite[] = [];
  private motes: THREE.Sprite[] = [];

  // Kerbe
  private side = 0;
  private hits = 0;
  private cutDone = 0;
  private depth = [0, 0];
  private shownDepth = [0, 0];

  // Takt
  private beat = 1.2;
  private ringT = 0;
  private ringOn = false;
  private rest = 0;
  private perfects = 0;
  private misses = 0;
  private streak = 0;
  private pressed = false;
  private idle = 0;

  // Axt und Wirkung
  private axe = buildAxe();
  private trail: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private axeSide = 1;
  private theta = 1.3;
  private swingT = -1;
  private swingFrom = 1.3;
  private swingQ: Quality = 'good';
  private struck = true;
  private hitstop = 0;
  private wobble = 0;
  private wobbleT = 0;
  private hot = 0;
  private punch = 0;

  private fallAngle = 0;
  private fallSpeed = 0;
  private bounced = false;

  private cam: Cam = { ...VIEW.wide };
  private leaves: THREE.InstancedMesh;
  private leafData: Leaf[] = [];
  private leafNext = 0;
  private leafTex = ringTexture();
  private barkChip = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  private woodChip = new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true });

  private ringEl: HTMLElement;
  private shout: HTMLElement;
  private readonly dummy = new THREE.Object3D();

  constructor(game: Game) {
    super(game, { cls: 'mine-wood', kicker: 'Sonderholz', hint: 'Zuschlagen, wenn der Ring die Marke trifft · <b>Linksklick</b> oder <b>Leertaste</b><br><b>Die Horde läuft mit Vierteltempo weiter</b> – Esc bricht ab' });
    this.addDanger();
    this.stage.add(this.island);
    this.scene.add(this.axe);

    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(14 * 2 * 3), 3));
    trailGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(14 * 2 * 3), 3));
    const idx: number[] = [];
    for (let i = 0; i < 13; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    trailGeo.setIndex(idx);
    this.trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    this.scene.add(this.trail);

    this.leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.2, 0.2), new THREE.MeshBasicMaterial({ map: this.leafTex, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide }), LEAVES);
    this.leaves.frustumCulled = false;
    for (let i = 0; i < LEAVES; i++) {
      this.leafData.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Vector3(), spin: new THREE.Vector3(), t: 1, life: 0, size: 0 });
      this.leaves.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.scene.add(this.leaves);

    this.ringEl = document.createElement('div');
    this.ringEl.className = 'wc-ring';
    this.ringEl.innerHTML = `
      <svg viewBox="-150 -150 300 300">
        <circle class="wc-shade" r="30"></circle>
        <circle class="wc-good" r="30"></circle>
        <circle class="wc-perfect" r="30"></circle>
        <circle class="wc-mark" r="30"></circle>
        <circle class="wc-close" r="100"></circle>
      </svg>
      <div class="wc-pips"><i></i><i></i><i></i></div>`;
    this.shout = document.createElement('div');
    this.shout.className = 'wc-shout';
    this.shout.textContent = 'Baum fällt!';
    this.overlay.insertBefore(this.ringEl, this.q('.mine-floats'));
    this.overlay.insertBefore(this.shout, this.q('.mine-result'));
  }

  // ============================================================ Aufbau
  protected start(color: number): void {
    this.clearStage();
    this.type = isWood(this.kind) ? this.kind : 'eisen';
    const look = WOOD_LOOK[this.type];

    this.phase = 'intro';
    this.phaseT = 0;
    this.side = 0;
    this.hits = 0;
    this.cutDone = 0;
    this.depth = [0, 0];
    this.shownDepth = [0, 0];
    this.perfects = 0;
    this.misses = 0;
    this.streak = 0;
    this.pressed = false;
    this.idle = 0;
    this.ringOn = false;
    this.rest = 0;
    this.axeSide = 1;
    this.theta = 1.3;
    this.swingT = -1;
    this.struck = true;
    this.hitstop = 0;
    this.wobble = 0;
    this.hot = 0;
    this.punch = 0;
    this.fallAngle = 0;
    this.fallSpeed = 0;
    this.bounced = false;
    this.cam = { ...VIEW.wide };

    this.q('.mine-bonus').innerHTML = `
      <span class="wc-clean">${icon(`mat-${this.type}`)} Sauberer Schnitt <b>+1</b></span>
      <span class="wc-rhythm">${icon('ui-pick')} Taktgefühl <em>0/${PERFECT_NEEDED}</em> <b>+1</b></span>
      ${this.yieldChip()}`;
    this.shout.classList.remove('go');
    this.glow.position.set(0, 0.4, -1.4);
    this.light.position.set(0.3, 2.2, 2.4);
    this.light.intensity = 9;

    // Baum
    this.barkMat = makeTreeMaterial(this.type, { fill: 0.24, rim: 0.5 });
    this.barkMat.transparent = true;
    this.cutMat = cutMaterial(look, radiusAt(CUT_Y));
    this.canopyMat = makeTreeMaterial(this.type, { sway: 0.045, fill: 0.24, rim: 0.4 });
    this.canopyMat.transparent = true;
    this.barkChip.color.setHex(stageBark(this.type));
    this.woodChip.color.setHex(look.cut);
    this.woodChip.emissive.setHex(look.cut).multiplyScalar(0.25);

    const islandMat = makeTreeMaterial(this.type, { fill: 0.2, rim: 0.2 });
    const islandGeo = buildIsland(this.type);
    this.owned.push(this.barkMat, this.cutMat, this.canopyMat, islandMat, islandGeo);
    const ground = new THREE.Mesh(islandGeo, islandMat);
    this.island.add(ground);
    this.island.position.set(0, GROUND_Y, 0);
    this.island.rotation.set(0, TURN[0], 0);
    this.tree.rotation.set(0, 0, 0);
    this.island.add(this.tree);

    this.solids = buildSolids(this.type);
    this.barkMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.barkMat);
    this.cutMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.cutMat);
    this.tree.add(this.barkMesh, this.cutMesh);
    this.rebuildTrunk();

    const parts = treeParts(this.type);
    this.canopy = new THREE.Group();
    this.canopy.scale.setScalar(SCALE);
    const crown = new THREE.Mesh(parts.canopy, this.canopyMat);
    crown.onBeforeRender = tickTrees;
    this.canopy.add(crown);
    for (const l of parts.lamps) {
      const s = this.sprite(look.glow, l.size * 0.85, 0.55);
      s.position.set(...l.p);
      this.canopy.add(s);
      this.lamps.push(s);
    }
    this.tree.add(this.canopy);

    for (let i = 0; i < 16; i++) {
      const s = this.sprite(look.glow, 0.07 + Math.random() * 0.1, 0.8);
      s.userData.a = Math.random() * TAU;
      s.userData.r = 1.4 + Math.random() * 2.4;
      s.userData.h = -1.4 + Math.random() * 4;
      this.stage.add(s);
      this.motes.push(s);
    }
    for (const l of this.leafData) l.t = l.life = 0;

    this.axe.visible = true;
    this.trail.visible = false;
    this.ringEl.classList.remove('show', 'first');
    this.ringEl.style.setProperty('--c', `#${color.toString(16).padStart(6, '0')}`);
    this.updateHud();
    this.placeCamera(0);
  }

  private sprite(color: number, size: number, opacity: number): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({ map: this.glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity });
    this.owned.push(mat);
    const s = new THREE.Sprite(mat);
    s.scale.setScalar(size);
    return s;
  }

  protected clearStage(): void {
    this.phase = 'done';
    this.barkMesh?.geometry.dispose();
    this.cutMesh?.geometry.dispose();
    this.upper?.traverse((o) => {
      const m = o as THREE.Mesh;
      // Kronen-Geometrie ist geteilt, nur die abgetrennten Stammteile gehören uns
      if (m.isMesh && m.userData.own) m.geometry.dispose();
    });
    this.logs?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.upper?.removeFromParent();
    this.logs?.removeFromParent();
    this.upper = this.logs = this.canopy = null;
    this.barkMesh = this.cutMesh = null;
    this.tree.clear();
    this.island.clear();
    for (const m of this.motes) m.removeFromParent();
    this.motes.length = 0;
    this.lamps.length = 0;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.solids = [];
    this.upperMats = [];
    this.tree.visible = true;
    this.trail.visible = false;
    this.ringEl.classList.remove('show');
  }

  private rebuildTrunk(): void {
    let solids = this.solids;
    solids = notch(solids, NOTCH_AZ[0], this.shownDepth[0]);
    solids = notch(solids, NOTCH_AZ[1], this.shownDepth[1]);
    const geo = solidGeometry(solids);
    this.barkMesh!.geometry.dispose();
    this.cutMesh!.geometry.dispose();
    this.barkMesh!.geometry = geo.bark;
    this.cutMesh!.geometry = geo.cut;
  }

  /** Mitte der aktiven Kerbe in Bühnenkoordinaten (ohne Wackeln) */
  private cutPoint(side: number, out = 0.86): THREE.Vector3 {
    const az = NOTCH_AZ[side] + TURN[side];
    const r = radiusAt(CUT_Y) * out;
    return new THREE.Vector3(Math.sin(az) * r, GROUND_Y + CUT_Y, Math.cos(az) * r);
  }

  // ============================================================ Eingabe und Takt
  protected press(): void {
    if (this.phase === 'intro') {
      // ungeduldig: Kamerafahrt abkürzen
      this.phaseT = Math.max(this.phaseT, 0.82);
      return;
    }
    if (this.phase !== 'chop' || !this.ringOn || this.ringT < 0.22) return;
    const off = this.ringT - this.beat;
    const q: Quality = Math.abs(off) <= PERFECT ? 'perfect' : Math.abs(off) <= GOOD ? 'good' : 'miss';
    this.pressed = true;
    this.idle = 0;
    this.ringOn = false;
    this.ringEl.classList.remove('show', 'first');
    this.ringEl.classList.add(`hit-${q}`);
    this.swingQ = q;
    this.swingT = 0;
    this.swingFrom = this.theta;
    this.struck = false;
    // nach einem Fehlschlag braucht die Axt länger – Hämmern lohnt sich nicht
    this.rest = q === 'miss' ? 0.5 : 0.14;

    const at = this.screenPoint();
    if (q === 'miss') {
      this.misses++;
      this.streak = 0;
      this.float(at, off < 0 ? 'Zu früh!' : 'Zu spät!', 'bad');
    } else {
      if (q === 'perfect') {
        this.perfects++;
        this.streak++;
        this.float(at, this.streak > 1 ? `Perfekt ×${this.streak}` : 'Perfekt!', 'gold');
      } else {
        this.streak = 0;
        this.float(at, 'Gut!', 'good');
      }
    }
    this.game.audio.chop(q, this.cutDone);
    this.updateHud();
  }

  private screenPoint(): THREE.Vector3 {
    return this.cutPoint(this.side).add(new THREE.Vector3(0, 0.85, 0));
  }

  private newRing(): void {
    this.ringOn = true;
    this.ringT = 0;
    // wer mehrfach gar nicht reagiert hat, bekommt einen gemütlicheren Ring
    this.beat = BEATS[Math.min(this.cutDone, BEATS.length - 1)] * (this.idle >= 2 ? 1.45 : 1);
    this.ringEl.className = `wc-ring show${this.pressed ? '' : ' first'}`;
    this.game.audio.woodCue(this.cutDone);
  }

  /** Die Schneide trifft */
  private strike(): void {
    const q = this.swingQ;
    const at = this.cutPoint(this.side, 0.95);
    const look = WOOD_LOOK[this.type];
    const gain = q === 'miss' ? 0.34 : 1;
    this.hits = Math.min(HITS_PER_SIDE, this.hits + gain);
    this.depth[this.side] = radiusAt(CUT_Y) * 0.9 * Math.pow(this.hits / HITS_PER_SIDE, 0.85);
    if (q !== 'miss') this.cutDone++;

    const perfect = q === 'perfect';
    this.shake = Math.max(this.shake, perfect ? 0.26 : q === 'good' ? 0.15 : 0.06);
    this.wobble = (perfect ? 0.028 : q === 'good' ? 0.018 : 0.007) * -this.axeSide;
    this.wobbleT = 0;
    this.hitstop = perfect ? 0.085 : q === 'good' ? 0.045 : 0;
    this.punch = perfect ? 1 : q === 'good' ? 0.5 : 0;
    this.hot = perfect ? 1.1 : q === 'good' ? 0.6 : 0;

    const out = this.cutPoint(this.side, 1).setY(0).normalize();
    const chips = q === 'miss' ? 7 : perfect ? 30 : 18;
    for (let i = 0; i < chips; i++) {
      const vel = out.clone().multiplyScalar(1.2 + Math.random() * 3.6);
      vel.x += (Math.random() - 0.5) * 3.4 + this.axeSide * Math.random() * 1.4;
      vel.y = 1 + Math.random() * 4.6;
      vel.z += Math.random() * 1.6;
      const from = at.clone();
      from.y += (Math.random() - 0.5) * 0.3;
      const bark = q === 'miss' || i % 3 === 0;
      this.chip(from, vel, bark ? this.barkChip : this.woodChip, 0.4 + Math.random() * (perfect ? 0.95 : 0.65), 0.75 + Math.random() * 0.6, GROUND_Y + 0.05);
    }
    this.sparks(at, perfect ? 18 : q === 'good' ? 8 : 3, perfect ? 0xffe9a8 : look.glow);
    if (q !== 'miss') for (let i = 0; i < 3; i++) this.puff(at, look.cut, 0.45);
    this.shedLeaves(perfect ? 16 : q === 'good' ? 9 : 3);

    this.updateHud();
    if (this.hits >= HITS_PER_SIDE - 0.001) {
      this.ringOn = false;
      this.phase = this.side === 0 ? 'turn' : 'creak';
      if (this.side === 1) this.commit();
      this.phaseT = -0.4;
    }
  }

  private updateHud(): void {
    const total = (this.side * HITS_PER_SIDE + this.hits) / (HITS_PER_SIDE * 2);
    this.progress(total, this.side === 0 ? 'Fallkerbe · Seite 1 / 2' : 'Fällschnitt · Seite 2 / 2');
    this.q('.wc-clean').classList.toggle('lost', this.misses > 0);
    this.q('.wc-rhythm').classList.toggle('won', this.perfects >= PERFECT_NEEDED);
    this.q('.wc-rhythm em').textContent = `${Math.min(PERFECT_NEEDED, this.perfects)}/${PERFECT_NEEDED}`;
    this.ringEl.querySelectorAll('.wc-pips i').forEach((p, i) => {
      (p as HTMLElement).style.setProperty('--f', `${clamp(this.hits - i, 0, 1) * 100}%`);
    });
  }

  // ============================================================ Bild für Bild
  protected frame(dt: number): void {
    const stop = this.hitstop > 0;
    this.hitstop -= dt;
    const t = stop ? 0 : dt;
    this.phaseT += t;

    if (this.phase === 'intro') {
      if (this.phaseT > 1) {
        this.phase = 'chop';
        this.newRing();
      }
    } else if (this.phase === 'chop') {
      if (this.ringOn) {
        this.ringT += t;
        if (this.ringT > this.beat + GOOD + 0.04) {
          // verpasst
          this.ringOn = false;
          this.ringEl.classList.remove('show');
          this.rest = 0.35;
          this.idle++;
          if (this.pressed) {
            this.misses++;
            this.streak = 0;
            this.float(this.screenPoint(), 'Verpasst!', 'bad');
            this.updateHud();
          }
        }
      } else if (this.swingT < 0) {
        this.rest -= t;
        if (this.rest <= 0) this.newRing();
      }
    } else if (this.phase === 'turn') {
      this.updateTurn();
    } else if (this.phase === 'creak') {
      this.updateCreak();
    } else if (this.phase === 'fall') {
      this.updateFall(t);
    } else if (this.phase === 'down') {
      this.fadeTree(clamp((this.phaseT - 0.15) / 0.45, 0, 1));
      if (this.phaseT > 0.55) this.makeLogs();
    } else if (this.phase === 'logs') {
      this.fadeTree(1);
      if (this.phaseT > 0.85) this.reveal();
    }

    // Kerbe wächst zügig auf den Sollwert
    let changed = false;
    for (const s of [0, 1]) {
      if (Math.abs(this.depth[s] - this.shownDepth[s]) > 0.0005) {
        this.shownDepth[s] = damp(this.shownDepth[s], this.depth[s], 30, dt);
        if (Math.abs(this.depth[s] - this.shownDepth[s]) <= 0.002) this.shownDepth[s] = this.depth[s];
        changed = true;
      }
    }
    if (changed && !this.upper && this.barkMesh) this.rebuildTrunk();

    // nach der letzten Kerbe verschwindet auch der Nachhall samt Anzeige
    if (this.phase !== 'chop' && this.swingT < 0) this.ringEl.classList.remove('show', 'hit-perfect', 'hit-good', 'hit-miss');

    this.updateAxe(t);
    this.updateEffects(dt);
    this.placeCamera(dt);
    this.updateLogs();
    this.updateRing();
  }

  private updateTurn(): void {
    const k = smoothstep(0, 1, clamp(this.phaseT / 1.1, 0, 1));
    if (this.phaseT >= 0 && this.side === 0) {
      this.side = 1;
      this.hits = 0;
      this.updateHud();
      this.game.audio.swing(0, true, 'sweep');
    }
    if (this.phaseT < 0) return;
    this.island.rotation.y = lerp(TURN[0], TURN[1], k);
    if (this.phaseT > 1.12) {
      this.phase = 'chop';
      this.rest = 0;
      this.newRing();
    }
  }

  private updateCreak(): void {
    if (this.phaseT < 0) return;
    if (!this.upper) {
      this.splitTrunk();
      this.game.audio.treeCreak();
      this.shout.classList.add('go');
    }
    const k = clamp(this.phaseT / 0.75, 0, 1);
    this.tipUpper(k * k * 0.075 + Math.sin(this.phaseT * 46) * 0.008 * (1 - k * 0.5));
    this.shake = Math.max(this.shake, 0.03 + k * 0.06);
    if (Math.random() < 0.5) this.shedLeaves(1);
    if (Math.random() < k * 0.3) {
      const hinge = this.cutPoint(1, 0.3);
      this.chip(hinge, new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, 1 + Math.random() * 2), this.woodChip, 0.5 + Math.random() * 0.6, 0.6, GROUND_Y);
    }
    if (this.phaseT > 0.8) {
      this.phase = 'fall';
      this.phaseT = 0;
      this.fallAngle = 0.075;
      this.fallSpeed = 0.35;
    }
  }

  /** Stumpf bleibt stehen, der Rest hängt an einem Gelenk auf Schnitthöhe. */
  private splitTrunk(): void {
    let solids = this.solids;
    solids = notch(solids, NOTCH_AZ[0], this.depth[0]);
    solids = notch(solids, NOTCH_AZ[1], this.depth[1]);
    const up = new THREE.Vector3(0, 1, 0);
    const down = new THREE.Vector3(0, -1, 0);
    const lower: Solid[] = [];
    const upper: Solid[] = [];
    for (const s of solids) {
      const lo = clip(s, up, CUT_Y);
      const hi = clip(s, down, -CUT_Y);
      if (lo.length > 3) lower.push(lo);
      if (hi.length > 3) upper.push(hi);
    }
    const lowGeo = solidGeometry(lower);
    this.barkMesh!.geometry.dispose();
    this.cutMesh!.geometry.dispose();
    this.barkMesh!.geometry = lowGeo.bark;
    this.cutMesh!.geometry = lowGeo.cut;

    const az = NOTCH_AZ[0];
    const pivot = new THREE.Vector3(Math.sin(az) * 0.2, CUT_Y, Math.cos(az) * 0.2);
    this.upper = new THREE.Group();
    this.upper.position.copy(pivot);
    const inner = new THREE.Group();
    inner.position.copy(pivot).negate();
    const hiGeo = solidGeometry(upper);
    // eigene Materialien: nur der gefallene Teil blendet später aus
    this.upperMats = [this.barkMat!.clone(), this.cutMat!.clone()];
    for (const [i, src] of [this.barkMat!, this.cutMat!].entries()) {
      this.upperMats[i].onBeforeCompile = src.onBeforeCompile;
      this.upperMats[i].customProgramCacheKey = src.customProgramCacheKey;
      this.owned.push(this.upperMats[i]);
    }
    const bark = new THREE.Mesh(hiGeo.bark, this.upperMats[0]);
    const cut = new THREE.Mesh(hiGeo.cut, this.upperMats[1]);
    bark.userData.own = cut.userData.own = true;
    inner.add(bark, cut, this.canopy!);
    this.upper.add(inner);
    this.tree.add(this.upper);

    // Bruchfasern auf dem Stumpf
    const spike = new THREE.ConeGeometry(0.06, 0.34, 4);
    spike.translate(0, 0.14, 0);
    this.owned.push(spike);
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(spike, this.woodChip);
      const side = (Math.random() - 0.5) * 1.0;
      m.position.set(Math.cos(az) * side + (Math.random() - 0.5) * 0.14, CUT_Y - 0.04, -Math.sin(az) * side + (Math.random() - 0.5) * 0.14);
      m.scale.set(1, 0.5 + Math.random(), 1);
      m.rotation.set((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3);
      this.tree.add(m);
    }
  }

  private tipUpper(angle: number): void {
    // Kippachse im Stammsystem: senkrecht zur Fallrichtung (Seite der Fallkerbe)
    const az = NOTCH_AZ[0];
    const axis = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
    this.upper?.quaternion.setFromAxisAngle(axis, angle);
  }

  private updateFall(dt: number): void {
    // flacher als waagerecht geht nicht: die Krone setzt vorher auf
    const MAX = 1.4;
    this.fallSpeed += (0.3 + Math.sin(this.fallAngle)) * 5.4 * dt;
    this.fallAngle += this.fallSpeed * dt;
    if (this.fallAngle >= MAX && this.fallSpeed > 0) {
      this.fallAngle = MAX;
      if (!this.bounced) {
        this.bounced = true;
        this.crash();
        this.fallSpeed *= -0.16;
      } else {
        this.fallSpeed = 0;
        this.phase = 'down';
        this.phaseT = 0;
      }
    }
    this.tipUpper(this.fallAngle);
    if (!this.bounced && Math.random() < 0.8) this.shedLeaves(2);
  }

  /** Punkt entlang des liegenden Stamms in Bühnenkoordinaten */
  private alongTrunk(y: number): THREE.Vector3 {
    this.upper!.updateWorldMatrix(true, true);
    const p = this.upper!.children[0].localToWorld(new THREE.Vector3(0, y, 0));
    p.y = Math.max(GROUND_Y + 0.15, p.y);
    return p;
  }

  private crash(): void {
    this.game.audio.treeCrash();
    this.shake = 0.75;
    this.punch = 1.4;
    const look = WOOD_LOOK[this.type];
    for (let i = 0; i < 9; i++) {
      const at = this.alongTrunk(CUT_Y + 0.4 + (i / 8) * 5.4);
      at.y -= 0.35;
      for (let j = 0; j < 4; j++) this.puff(at, i % 2 ? 0x8a7f90 : look.cut, 0.9 + Math.random() * 1.1);
      this.chip(at, new THREE.Vector3((Math.random() - 0.5) * 5, 3 + Math.random() * 4, Math.random() * 3), i % 2 ? this.barkChip : this.woodChip, 1.4 + Math.random(), 1.1, GROUND_Y);
    }
    const top = this.alongTrunk(TRUNK_TOP + 1.4);
    this.sparks(top, 34, look.glow);
    this.shedLeaves(70, top);
  }

  private fadeTree(k: number): void {
    const o = 1 - k;
    for (const m of [...this.upperMats, this.canopyMat]) if (m) m.opacity = o;
    for (const s of this.lamps) (s.material as THREE.SpriteMaterial).opacity = 0.55 * o;
    if (this.upper) this.upper.visible = o > 0.01;
  }

  private makeLogs(): void {
    this.phase = 'logs';
    this.phaseT = 0;
    const look = WOOD_LOOK[this.type];
    const bark = makeTreeMaterial(this.type, { fill: this.type === 'mond' ? 0.12 : 0.3, rim: 0.7 });
    const cut = cutMaterial(look, 0.36);
    this.owned.push(bark, cut);
    this.logs = new THREE.Group();
    const from = this.alongTrunk(TRUNK_TOP * 0.75);
    const spots: [number, number, number][] = [
      [-0.39, -0.3, 0],
      [0.39, -0.3, 0],
      [0, 0.36, 0],
    ];
    spots.forEach((p, i) => {
      const log = new THREE.Group();
      const side = new Kit();
      const body = new THREE.CylinderGeometry(0.36, 0.37, 1.7, 10, 1, true).toNonIndexed();
      body.computeVertexNormals();
      side.add(body, { c: stageBark(this.type), r: 0.8, m: 0.1, e: 0.04, v: 0.25 });
      for (let j = 0; j < 9; j++) {
        const a = (j / 9) * TAU + i;
        side.add(new THREE.BoxGeometry(0.07, 0.5 + (j % 3) * 0.3, 0.035), { c: look.barkDark, r: 0.85 }, { p: [Math.sin(a) * 0.362, ((j % 4) - 1.5) * 0.18, Math.cos(a) * 0.362], r: [0, a, 0] });
      }
      for (const y of [-0.5, 0.5]) side.add(new THREE.TorusGeometry(0.372, 0.022, 4, 10), { c: look.glow, r: 0.4, e: 1.3 }, { p: [0, y, 0], r: [Math.PI / 2, 0, 0] });
      log.add(new THREE.Mesh(side.build(), bark));
      for (const e of [1, -1]) {
        const cap = new THREE.CylinderGeometry(0.34, 0.36, 0.04, 10);
        const m = new THREE.Mesh(cap, cut);
        m.position.y = e * 0.855;
        log.add(m);
      }
      log.rotation.x = Math.PI / 2;
      const holder = new THREE.Group();
      holder.add(log);
      holder.userData = { from: from.clone().add(new THREE.Vector3((i - 1) * 0.9, i * 0.2, 0)), to: new THREE.Vector3(...p), delay: i * 0.09, landed: false };
      holder.position.copy(holder.userData.from as THREE.Vector3);
      this.logs!.add(holder);
    });
    this.logs.position.set(0, 0.3, 1.3);
    this.stage.add(this.logs);
    this.game.audio.logsGet();
  }

  private updateLogs(): void {
    if (!this.logs) return;
    const t = this.phase === 'logs' ? this.phaseT : 9;
    for (const h of this.logs.children) {
      const u = h.userData as { from: THREE.Vector3; to: THREE.Vector3; delay: number; landed: boolean };
      const k = clamp((t - u.delay) / 0.5, 0, 1);
      const e = easeOutCubic(k);
      const from = u.from.clone().sub(this.logs.position);
      h.position.lerpVectors(from, u.to, e);
      h.position.y += Math.sin(Math.PI * e) * 1.3;
      h.rotation.set((1 - e) * 4, (1 - e) * 3, 0);
      h.scale.setScalar(0.3 + 0.7 * e);
      if (k >= 1 && !u.landed) {
        u.landed = true;
        this.game.audio.thud(0.8);
        this.shake = Math.max(this.shake, 0.14);
        const at = h.position.clone().add(this.logs.position);
        this.sparks(at, 9, WOOD_LOOK[this.type].glow);
      }
    }
    this.logs.rotation.y = 0.62 + Math.sin(this.time * 0.9) * 0.22;
    this.logs.rotation.x = 0.06;
    this.logs.position.y = 0.3 + Math.sin(this.time * 2) * 0.04;
  }

  private reveal(): void {
    this.phase = 'done';
    this.finish([
      { label: 'Geschlagen', n: 2, won: true },
      { label: 'Sauberer Schnitt', n: 1, won: this.misses === 0 },
      { label: 'Taktgefühl', n: 1, won: this.perfects >= PERFECT_NEEDED },
    ]);
  }

  // ------------------------------------------------------------ Axt
  private updateAxe(dt: number): void {
    const working = this.phase === 'intro' || this.phase === 'chop' || this.phase === 'turn' || (this.phase === 'creak' && this.phaseT < 0);
    // Seitenwechsel: Axt wandert beim Drehen hinüber
    const target = this.side === 0 ? 1 : -1;
    this.axeSide = damp(this.axeSide, target, 9, dt);

    const REST = 1.25;
    const BACK = 2.05;
    let hidden = 0;
    if (this.swingT >= 0) {
      this.swingT += dt;
      const HIT_AT = 0.075;
      const miss = this.swingQ === 'miss';
      const end = miss ? 0.14 : 0.04;
      if (this.swingT < HIT_AT) {
        this.theta = lerp(this.swingFrom, end, Math.pow(this.swingT / HIT_AT, 2));
      } else {
        if (!this.struck) {
          this.struck = true;
          this.theta = end;
          this.strike();
        }
        const back = this.swingT - HIT_AT - (miss ? 0 : 0.1);
        if (back > 0) {
          const k = smoothstep(0, 1, back / 0.24);
          this.theta = lerp(end, REST, k) + (miss ? Math.sin(back * 40) * 0.12 * (1 - k) : 0);
          if (k >= 1) this.swingT = -1;
        }
      }
    } else {
      // Ausholen folgt dem Ring – die Axt "spannt sich"
      const wind = this.ringOn ? smoothstep(0.1, 1, this.ringT / this.beat) : 0;
      const goal = lerp(REST, BACK, wind) + (this.ringOn && this.ringT > this.beat - 0.2 ? Math.sin(this.time * 60) * 0.015 : Math.sin(this.time * 2.4) * 0.025);
      this.theta = damp(this.theta, goal, 14, dt);
    }
    if (!working) {
      hidden = clamp((this.phase === 'creak' ? this.phaseT : 1) / 0.45, 0, 1);
    }

    const s = this.axeSide;
    const u = new THREE.Vector3(-0.92 * s, -0.12, 0.36).normalize();
    const v = new THREE.Vector3(-0.28 * s, -0.84, -0.46);
    v.addScaledVector(u, -v.dot(u)).normalize();
    // Drehachse der Schwungebene: rückwärts gedreht hebt sich der Kopf
    const n = u.clone().cross(v).normalize();
    const side = this.side;
    const az = NOTCH_AZ[side] + TURN[side];
    const r = radiusAt(CUT_Y) - this.shownDepth[side] * 0.55;
    const hit = new THREE.Vector3(Math.sin(az) * r, GROUND_Y + CUT_Y, Math.cos(az) * r);
    hit.x = Math.abs(hit.x) * s;
    const hands = hit.clone().addScaledVector(u, -AXE_L).addScaledVector(v, -BLADE);

    const basis = new THREE.Matrix4().makeBasis(v.clone().negate(), u, v.clone().negate().cross(u));
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(n, -this.theta));
    this.axe.quaternion.copy(q);
    this.axe.position.copy(hands).add(this.stage.position);
    // weicht nach dem letzten Hieb zur Seite aus
    this.axe.position.x += hidden * hidden * 9 * s;
    this.axe.position.y += hidden * 1.5;
    this.axe.visible = hidden < 1 && this.revealT < 0;

    this.updateTrail(hands, u, v);
  }

  private updateTrail(hands: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3): void {
    const swinging = this.swingT >= 0 && this.swingT < 0.19 && this.swingFrom > this.theta;
    this.trail.visible = swinging && this.axe.visible;
    if (!this.trail.visible) return;
    const pos = this.trail.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.trail.geometry.attributes.color as THREE.BufferAttribute;
    const c = new THREE.Color(this.swingQ === 'perfect' ? 0xffd36e : this.swingQ === 'good' ? 0xcfe2ff : 0x70707c);
    const fade = 1 - clamp((this.swingT - 0.075) / 0.11, 0, 1);
    const span = Math.min(1.5, this.swingFrom - this.theta);
    for (let i = 0; i < 14; i++) {
      const k = i / 13;
      const a = this.theta + span * k;
      const ux = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, -Math.sin(a));
      const vx = v.clone().multiplyScalar(Math.cos(a)).addScaledVector(u, Math.sin(a));
      const outer = hands.clone().addScaledVector(ux, AXE_L + 0.25).addScaledVector(vx, BLADE * 0.9).add(this.stage.position);
      const inner = hands.clone().addScaledVector(ux, AXE_L - 0.4).addScaledVector(vx, BLADE * 0.7).add(this.stage.position);
      pos.setXYZ(i * 2, outer.x, outer.y, outer.z);
      pos.setXYZ(i * 2 + 1, inner.x, inner.y, inner.z);
      const f = Math.pow(1 - k, 1.6) * fade * 0.9;
      col.setXYZ(i * 2, c.r * f, c.g * f, c.b * f);
      col.setXYZ(i * 2 + 1, c.r * f * 0.25, c.g * f * 0.25, c.b * f * 0.25);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  // ------------------------------------------------------------ Blätter, Licht, Kamera
  private shedLeaves(n: number, around?: THREE.Vector3): void {
    const look = WOOD_LOOK[this.type];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const j = this.leafNext++ % LEAVES;
      const l = this.leafData[j];
      const a = Math.random() * TAU;
      const r = Math.random() * 2.6;
      if (around) {
        l.p.set(around.x + (Math.random() - 0.5) * 3, around.y + (Math.random() - 0.5) * 1.6, around.z + (Math.random() - 0.5) * 2);
        l.v.set((Math.random() - 0.5) * 6, 1 + Math.random() * 4, (Math.random() - 0.5) * 4);
      } else {
        l.p.set(Math.cos(a) * r, 1.6 + Math.random() * 2.2, Math.sin(a) * r);
        l.v.set((Math.random() - 0.5) * 1.2, -Math.random(), (Math.random() - 0.5) * 1.2);
      }
      l.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      l.spin.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7);
      l.t = 0;
      l.life = 2 + Math.random() * 1.4;
      l.size = 0.55 + Math.random() * 0.8;
      this.leaves.setColorAt(j, c.setHex(look.leaf[1 + (j % 2)]).multiplyScalar(1.5));
    }
    this.leaves.instanceColor!.needsUpdate = true;
  }

  private updateEffects(dt: number): void {
    // Blätter segeln
    this.leafData.forEach((l, i) => {
      if (l.t < l.life) {
        l.t += dt;
        l.v.y = damp(l.v.y, -1.15, 2.2, dt);
        l.v.x = damp(l.v.x, Math.sin(l.t * 3 + i) * 0.8, 1.6, dt);
        l.v.z = damp(l.v.z, Math.cos(l.t * 2.4 + i) * 0.4, 1.6, dt);
        if (l.p.y > GROUND_Y + 0.04) {
          l.p.addScaledVector(l.v, dt);
          l.rot.addScaledVector(l.spin, dt);
        }
      }
      const s = l.t < l.life ? l.size * clamp((l.life - l.t) * 2, 0, 1) : 0;
      this.dummy.position.copy(l.p);
      this.dummy.rotation.set(l.rot.x, l.rot.y, l.rot.z);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.leaves.setMatrixAt(i, this.dummy.matrix);
    });
    this.leaves.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const a = (m.userData.a as number) + this.time * (i % 2 ? 0.22 : -0.16);
      const r = m.userData.r as number;
      m.position.set(Math.cos(a) * r, (m.userData.h as number) + Math.sin(this.time * 1.3 + i) * 0.3, Math.sin(a) * r * 0.6);
      (m.material as THREE.SpriteMaterial).opacity = 0.35 + Math.sin(this.time * 3 + i * 2) * 0.3;
    }

    this.wobbleT += dt;
    this.tree.rotation.z = this.wobble * Math.exp(-this.wobbleT * 6) * Math.cos(this.wobbleT * 28);
    this.hot = Math.max(0, this.hot - dt * 4);
    this.punch = Math.max(0, this.punch - dt * 5);
    if (this.cutMat) (this.cutMat.userData.hot as { value: number }).value = this.hot;

    this.glow.scale.setScalar(this.revealT >= 0 ? 5.2 + Math.sin(this.time * 3) * 0.2 : 5.6 + this.hot * 0.8);
    (this.glow.material as THREE.SpriteMaterial).opacity = this.revealT >= 0 ? 0.34 : 0.17 + this.hot * 0.07;
    this.rays.position.y = this.revealT >= 0 ? 0 : 0.4;
    if (this.revealT >= 0 && Math.random() < dt * 20) this.sparks(new THREE.Vector3((Math.random() - 0.5) * 2.6, Math.random() * 1.6 - 0.6, 1.8), 1, WOOD_LOOK[this.type].glow);
  }

  private placeCamera(dt: number): void {
    let view = this.side === 0 ? VIEW.chop0 : VIEW.chop1;
    if (this.phase === 'intro' && this.phaseT < 0.4) view = VIEW.wide;
    else if ((this.phase === 'creak' && this.phaseT >= 0) || this.phase === 'fall' || this.phase === 'down') view = VIEW.fall;
    else if (this.phase === 'logs' || this.revealT >= 0) view = VIEW.logs;
    const c = this.cam;
    const speed = this.phase === 'intro' ? 5.2 : this.phase === 'logs' ? 7 : 4.2;
    for (const k of ['az', 'dist', 'x', 'y', 'z', 'lift'] as const) c[k] = damp(c[k], view[k], speed, dt);
    // schmale Fenster: weiter weg, damit nichts abgeschnitten wird
    const narrow = Math.max(1, 1.55 / this.camera.aspect);
    const dist = c.dist * narrow - this.punch * 0.22;
    this.camera.position.set(c.x + Math.sin(c.az) * dist, c.y + c.lift, c.z + Math.cos(c.az) * dist);
    this.camera.lookAt(c.x, c.y, c.z);
    this.camera.updateMatrixWorld();
  }

  // ------------------------------------------------------------ Ring
  private updateRing(): void {
    const at = this.screenOf(this.cutPoint(this.side).add(this.stage.position));
    this.ringEl.style.left = `${at.x}px`;
    this.ringEl.style.top = `${at.y}px`;
    if (!this.ringOn) return;
    // Radien in SVG-Einheiten (300 Einheiten = 40 % der Fensterhöhe)
    const R = 30;
    const START = 118;
    const speed = (START - R) / this.beat;
    const r = Math.max(8, R - (this.ringT - this.beat) * speed);
    const off = Math.abs(this.ringT - this.beat);
    const set = (cls: string, attr: string, v: number) => this.ringEl.querySelector(cls)!.setAttribute(attr, v.toFixed(2));
    set('.wc-shade', 'r', R);
    set('.wc-good', 'stroke-width', speed * GOOD * 2);
    set('.wc-perfect', 'stroke-width', speed * PERFECT * 2);
    set('.wc-close', 'r', r);
    const close = this.ringEl.querySelector('.wc-close') as SVGElement;
    close.style.opacity = `${clamp(this.ringT / 0.18, 0, 1)}`;
    this.ringEl.classList.toggle('now', off <= GOOD);
    this.ringEl.classList.toggle('peak', off <= PERFECT);
  }
}
