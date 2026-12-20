import * as THREE from 'three';
import type { Enemy } from '../enemies';
import { cone, cyl, deform, Kit, lathe, makeCharMaterial, rock, torus, tube, type Surf } from '../models';
import type { Hazard } from './hazards';

/**
 * Requisiten der Bosskämpfe: Monolithen, fallende Felsen, Glocken, Kristalle
 * und Sterne. Geometrien und Materialien werden geteilt und nie entsorgt.
 */

export type PropKind = 'monolith' | 'boulder' | 'bell' | 'crystal' | 'star';

let mat: THREE.MeshStandardMaterial | null = null;
const geos = new Map<PropKind, THREE.BufferGeometry>();

function material(): THREE.MeshStandardMaterial {
  return (mat ??= makeCharMaterial(0xffc090, 0.35, THREE.FrontSide, 0.45));
}

function build(kind: PropKind): THREE.BufferGeometry {
  const stone: Surf = { c: 0x7c7268, r: 0.92, v: 0.34 };
  const stoneD: Surf = { c: 0x4a423c, r: 0.95, v: 0.3 };
  const rune: Surf = { c: 0xff8a2a, r: 0.4, e: 2.6, v: 0 };
  const k = new Kit();
  if (kind === 'monolith') {
    // rauer Findling mit schiefer Bruchkante, durch den Glutadern laufen
    const warp = (v: THREE.Vector3) => {
      const n = 1 + Math.sin(v.y * 2.1 + Math.atan2(v.x, v.z) * 3) * 0.11 + Math.sin(v.y * 5.3 + v.x * 4) * 0.06;
      v.x = v.x * n + v.y * v.y * 0.014;
      v.z *= n;
      if (v.y > 3) v.y += v.x * 0.5;
    };
    const profile: [number, number][] = [[0, 0], [1.2, 0], [1.02, 0.55], [1.06, 1.3], [0.9, 2.1], [0.96, 2.9], [0.72, 3.6], [0.5, 4.3], [0, 4.45]];
    k.add(deform(lathe(profile, 7), warp), stone);
    for (let i = 0; i < 3; i++) {
      const base = (i * 2 + 1) / 7;
      const pts: [number, number, number][] = [];
      [0.5, 1.15, 1.6, 2.2, 2.6, 3.15].forEach((y, j) => {
        const ang = base * Math.PI * 2 + (j % 2 ? 0.2 : -0.14) * (i === 1 ? -1 : 1);
        const r = y < 2.1 ? 1.05 : 0.95;
        const v = new THREE.Vector3(Math.sin(ang) * r, y + i * 0.14, Math.cos(ang) * r);
        warp(v);
        pts.push([v.x, v.y, v.z]);
      });
      k.add(tube(pts, 0.07, 0.015, 5, 16), rune);
    }
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + 0.4;
      k.add(rock(0.3 + (i % 3) * 0.14, i + 21, 0.42), i % 2 ? stone : stoneD, { p: [Math.sin(ang) * 1.22, 0.12, Math.cos(ang) * 1.22], s: [1, 0.7 + (i % 2) * 0.5, 1] });
    }
  } else if (kind === 'boulder') {
    k.add(rock(0.95, 5, 0.34), stone);
    k.add(rock(0.45, 8, 0.4), stoneD, { p: [0.6, 0.45, 0.2] });
    k.add(rock(0.35, 12, 0.4), stoneD, { p: [-0.5, -0.35, 0.5] });
  } else if (kind === 'bell') {
    const bronze: Surf = { c: 0x6fbf9a, r: 0.35, m: 0.7, e: 0.5, v: 0.3 };
    const glow: Surf = { c: 0x6affc0, r: 0.3, e: 3, v: 0 };
    k.add(lathe([[0, 2.0], [0.5, 1.96], [0.74, 1.7], [0.86, 1.0], [1.05, 0.45], [1.5, 0.12], [1.52, 0], [1.3, 0]], 28), bronze);
    k.add(torus(0.3, 0.11, 8, 18), bronze, { p: [0, 2.2, 0] });
    k.add(torus(1.45, 0.09, 6, 32), glow, { p: [0, 0.12, 0], r: [Math.PI / 2, 0, 0] });
    k.add(torus(0.92, 0.05, 6, 28), glow, { p: [0, 0.85, 0], r: [Math.PI / 2, 0, 0] });
  } else if (kind === 'crystal') {
    const glass: Surf = { c: 0xc8a0ff, r: 0.1, m: 0.7, e: 0.7, v: 0.3 };
    const edge: Surf = { c: 0xff70f0, r: 0.3, e: 3, v: 0 };
    k.add(new THREE.OctahedronGeometry(1, 0), glass, { s: [0.34, 1.5, 0.34] });
    k.add(new THREE.OctahedronGeometry(1, 0), edge, { s: [0.14, 1.66, 0.14] });
    for (let i = 0; i < 3; i++) k.add(new THREE.OctahedronGeometry(1, 0), glass, { p: [Math.sin(i * 2.1) * 0.5, -0.2 + i * 0.3, Math.cos(i * 2.1) * 0.5], s: [0.13, 0.6, 0.13], r: [0.3, i, 0.4] });
  } else {
    const gold: Surf = { c: 0xffd070, r: 0.3, m: 0.6, e: 2.4, v: 0.2 };
    k.add(new THREE.IcosahedronGeometry(0.55, 0), gold);
    for (const d of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
      [0, 1, 0],
      [0, -1, 0],
    ]) {
      k.add(cone(0.22, 0.95, 4), gold, { p: [d[0] * 0.8, d[1] * 0.8, d[2] * 0.8], r: [d[2] * (Math.PI / 2), 0, d[1] === -1 ? Math.PI : -d[0] * (Math.PI / 2)] });
    }
    k.add(cyl(0.05, 0.22, 3.4, 6, true), { c: 0xffe8b0, r: 0.5, e: 1.6, v: 0 }, { p: [0, 2.2, 0] });
  }
  return k.build();
}

export function makeProp(kind: PropKind): THREE.Mesh {
  let g = geos.get(kind);
  if (!g) {
    g = build(kind);
    geos.set(kind, g);
  }
  const m = new THREE.Mesh(g, material());
  m.userData.shared = true;
  m.castShadow = kind === 'monolith';
  return m;
}

export function warmupProps(): THREE.Object3D {
  const g = new THREE.Group();
  for (const k of ['monolith', 'boulder', 'bell', 'crystal', 'star'] as PropKind[]) {
    const m = makeProp(k);
    m.position.y = -70;
    m.frustumCulled = false;
    g.add(m);
  }
  return g;
}

/**
 * Lässt eine Requisite in `dur` Sekunden vom Himmel auf (x, y, z) fallen. Nur
 * Optik – der Schaden kommt aus der Fläche darunter.
 */
export function falling(
  scene: THREE.Scene,
  owner: Enemy | null,
  kind: PropKind,
  x: number,
  y: number,
  z: number,
  dur: number,
  opts: { height?: number; scale?: number; spin?: number; stay?: number } = {},
): Hazard {
  const m = makeProp(kind);
  const h = opts.height ?? 16;
  const s = opts.scale ?? 1;
  const spin = opts.spin ?? 0;
  const stay = opts.stay ?? 0;
  m.scale.setScalar(s);
  m.position.set(x, y + h, z);
  m.rotation.y = Math.random() * 6.28;
  scene.add(m);
  let t = 0;
  return {
    owner,
    update: (dt) => {
      t += dt;
      const k = Math.min(1, t / dur);
      m.position.y = y + h * (1 - k * k * k);
      if (k < 1) {
        m.rotation.y += spin * dt;
        m.rotation.x += spin * 0.6 * dt;
        return true;
      }
      // kurz liegen bleiben und im Boden versinken
      const after = t - dur;
      if (after < stay) return true;
      return false;
    },
    threatens: () => false,
    free: () => scene.remove(m),
  };
}
