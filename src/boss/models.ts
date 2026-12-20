import * as THREE from 'three';
import type { EnemyModel } from '../enemyModels';
import { box, cone, cyl, deform, ell, folds, Kit, lathe, limb, makeCharMaterial, Rig, rock, sphere, torus, tube, type CharParts, type Surf, type V3 } from '../models';
import { fbm } from '../noise';

/**
 * Modelle der neuen Bosse. Jeder hat eine Silhouette, die man schon von Weitem
 * erkennt:
 *
 *  Grollhorn        – vierbeiniger Mauerbrecher mit Hörnern und Steinpanzer
 *  Totenglöckner    – hagerer Riese mit einer gewaltigen Glocke im Rücken
 *  Spiegelfürstin   – schwebende Gestalt mit Schwingen aus Spiegelscherben
 *  Sternenwächter   – Auge in einer dreifachen Ringsphäre
 */

export type BossModelId = 'grollhorn' | 'glockner' | 'spiegel' | 'sternwart' | 'anker';

const PI = Math.PI;
const TAU = PI * 2;

interface Template {
  root: THREE.Group;
  mat: THREE.MeshStandardMaterial;
  own: THREE.MeshStandardMaterial[];
}

const templates = new Map<BossModelId, Template>();

const RIM: Record<BossModelId, [number, number]> = {
  grollhorn: [0xff7a3a, 0.62],
  glockner: [0x6affc0, 0.6],
  spiegel: [0xd080ff, 0.75],
  sternwart: [0xffd070, 0.55],
  anker: [0xffd070, 0.7],
};

function glowMat(color: number, emissive: number, intensity: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness: 0.3, metalness: 0.1 });
}

/** Eigenes Leuchtteil (animierbar), heißt im Modell immer „core“ */
function coreMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, p: V3): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = 'core';
  m.position.set(...p);
  parent.add(m);
  return m;
}

/** Zahlenfolge ohne Math.random, damit die Modelle immer gleich aussehen */
function hash(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// ============================================================ Grollhorn
function buildGrollhorn(R: Rig, root: THREE.Group, core: THREE.Material): void {
  const hide: Surf = { c: 0x4a3236, r: 0.82, v: 0.3 };
  const hideD: Surf = { c: 0x2c1e24, r: 0.9, v: 0.25 };
  const stone: Surf = { c: 0x8a7d70, r: 0.92, v: 0.35 };
  const stoneD: Surf = { c: 0x55493f, r: 0.95, v: 0.3 };
  const bone: Surf = { c: 0xe0d2ac, r: 0.42, v: 0.14 };
  const boneD: Surf = { c: 0x8a7658, r: 0.55 };
  const iron: Surf = { c: 0x3a3a44, r: 0.38, m: 0.85 };
  const lava: Surf = { c: 0xff6a14, r: 0.4, e: 3.2, v: 0 };
  const eye: Surf = { c: 0xffc040, r: 0.3, e: 5, v: 0 };

  const torso = R.joint(root, 'torso', [0, 2.0, 0]);
  const tk = new Kit()
    // Rumpf: hoher Buckel vorn, schmales Becken hinten
    .add(ell(1.5, 1.34, 1.25, 26, 18), hide, { p: [0, 0.3, 0.55] })
    .add(ell(1.12, 0.98, 1.3, 22, 16), hide, { p: [0, -0.05, -0.75] })
    .add(ell(1.0, 0.62, 1.7, 20, 12), hideD, { p: [0, -0.55, -0.05] })
    .add(ell(1.0, 0.8, 0.8), hideD, { p: [0, 0.15, 1.45] });
  // Steinplatten entlang des Rückgrats, nach hinten kleiner
  const plates: [number, number, number][] = [
    [1.28, 1.5, 0.66],
    [0.55, 1.62, 0.72],
    [-0.25, 1.26, 0.6],
    [-0.95, 0.98, 0.52],
    [-1.6, 0.72, 0.42],
  ];
  plates.forEach(([z, y, s], i) => {
    tk.add(rock(s, i + 3, 0.3), stone, { p: [0, y, z], s: [1.45, 0.55, 1], r: [0.12 * (i - 2), hash(i), 0] });
    tk.add(cone(s * 0.3, s * 1.35, 6), bone, { p: [0, y + s * 0.62, z - 0.05], r: [-0.5, 0, 0] });
    for (const x of [-1, 1]) {
      tk.add(rock(s * 0.6, i * 7 + x + 9, 0.34), stoneD, { p: [x * s * 1.45, y - s * 0.55, z], s: [1, 0.55, 1.1], r: [0, hash(i + x), x * -0.6] });
      tk.add(cone(s * 0.17, s * 0.75, 5), boneD, { p: [x * s * 1.8, y - s * 0.32, z], r: [-0.3, 0, x * -0.85] });
    }
  });
  // Glutrisse an den Flanken
  for (const x of [-1, 1]) {
    tk.add(tube([[x * 1.44, 0.7, 1.0], [x * 1.52, 0.2, 0.6], [x * 1.4, 0.45, 0.15], [x * 1.3, -0.1, -0.2]], 0.055, 0.02, 6, 20), lava);
    tk.add(tube([[x * 1.52, 0.25, 0.62], [x * 1.45, -0.25, 0.85], [x * 1.3, -0.5, 0.7]], 0.04, 0.012, 5, 10), lava);
    tk.add(tube([[x * 1.08, 0.3, -0.5], [x * 1.14, -0.1, -0.9], [x * 0.98, 0.1, -1.35]], 0.045, 0.014, 5, 12), lava);
  }
  // Eisenreif mit gerissenen Ketten um den Hals
  tk.add(torus(1.04, 0.11, 8, 32), iron, { p: [0, 0.06, 1.55], s: [1, 0.9, 1] });
  for (const x of [-1, 1]) {
    for (let k = 0; k < 4; k++) tk.add(torus(0.12, 0.038, 5, 10), iron, { p: [x * (0.92 + k * 0.03), -0.62 - k * 0.19, 1.58], r: [0, k % 2 ? PI / 2 : 0, 0] });
  }
  R.mesh(torso, tk);
  // Glutherz im Rücken – die Schwachstelle
  const heart = new Kit().add(rock(0.34, 41, 0.45), { c: 0xffffff }, { p: [0, 0, 0] });
  for (let i = 0; i < 5; i++) heart.add(cone(0.09, 0.55, 5), { c: 0xffffff }, { p: [Math.sin(i * 1.26) * 0.2, 0.22, Math.cos(i * 1.26) * 0.2], r: [Math.cos(i * 1.26) * 0.55, 0, -Math.sin(i * 1.26) * 0.55] });
  coreMesh(torso, heart.build(), core, [0, 1.88, 0.14]);

  const head = R.joint(torso, 'head', [0, -0.05, 1.85]);
  const hk = new Kit()
    .add(box(1.25, 0.95, 1.05, 0.3, 4), hide, { p: [0, 0.02, 0.3] })
    .add(box(0.92, 0.6, 0.7, 0.22, 3), hideD, { p: [0, -0.14, 0.92] })
    // Stirnschild
    .add(deform(ell(0.82, 0.62, 0.3, 18, 12), (v) => (v.z += v.y > 0 ? v.x * v.x * -0.25 : 0)), stone, { p: [0, 0.34, 0.72], r: [-0.5, 0, 0] })
    .add(box(1.34, 0.17, 0.3, 0.07), stoneD, { p: [0, 0.2, 0.92], r: [-0.3, 0, 0] })
    .addMirrored(() => sphere(0.1, 10, 8), eye, { p: [0.4, 0.06, 0.96] })
    .addMirrored(() => tube([[0.55, 0.15, 0.25], [1.3, 0.02, 0.6], [1.6, 0.34, 1.35], [1.28, 0.86, 2.0]], 0.3, 0.015, 10, 26), bone, {})
    .addMirrored(() => torus(0.27, 0.06, 6, 16), iron, { p: [0.98, 0.07, 0.43], r: [0, 1.2, 0] })
    .add(tube([[0, 0.05, 1.1], [0, 0.25, 1.55], [0, 0.72, 1.72], [0, 1.08, 1.6]], 0.2, 0.012, 9, 18), bone)
    // Unterkiefer mit Hauern
    .add(box(0.86, 0.26, 0.9, 0.11), hide, { p: [0, -0.55, 0.62] })
    .addMirrored(() => tube([[0.34, -0.55, 0.95], [0.5, -0.45, 1.3], [0.48, -0.12, 1.42]], 0.1, 0.01, 7, 12), bone, {});
  for (let i = -2; i <= 2; i++) hk.add(cone(0.045, 0.17, 5), bone, { p: [i * 0.14, -0.4, 1.02], r: [0, 0, 0] });
  R.mesh(head, hk);

  const leg = (name: string, shinName: string, p: V3, r0: number, r1: number, len: number, shin: number) => {
    const l = R.joint(root, name, p);
    R.mesh(
      l,
      new Kit()
        .add(limb(r0, r1, len, 14), hide)
        .add(ell(r0 * 1.12, r0 * 1.3, r0 * 1.12), hide, { p: [0, -0.1, 0] })
        .add(rock(r0 * 0.75, p[0] * 3 + p[2], 0.3), stone, { p: [Math.sign(p[0]) * r0 * 0.75, -0.05, 0], s: [0.55, 1, 1] }),
    );
    const s = R.joint(l, shinName, [0, -len, 0]);
    R.mesh(
      s,
      new Kit()
        .add(limb(r1, r1 * 0.95, shin, 14), hideD)
        .add(lathe([[0, -0.34], [r1 * 1.38, -0.34], [r1 * 1.3, -0.16], [r1 * 1.02, 0.02], [0, 0.04]], 16), stoneD, { p: [0, -shin + 0.02, 0.06] })
        .add(torus(r1 * 1.1, 0.06, 6, 18), iron, { p: [0, -shin * 0.45, 0], r: [PI / 2, 0, 0] })
        .addMirrored(() => cone(0.08, 0.26, 5), bone, { p: [r1 * 0.55, -shin - 0.26, r1 * 1.25], r: [PI / 2 + 0.2, 0, 0] }),
    );
  };
  leg('legL', 'shinL', [-1.18, 1.95, 0.85], 0.58, 0.4, 0.92, 0.72);
  leg('legR', 'shinR', [1.18, 1.95, 0.85], 0.58, 0.4, 0.92, 0.72);
  leg('hindL', 'hshinL', [-0.95, 1.75, -1.2], 0.46, 0.3, 0.84, 0.6);
  leg('hindR', 'hshinR', [0.95, 1.75, -1.2], 0.46, 0.3, 0.84, 0.6);

  const tail = R.joint(torso, 'tail', [0, 0.1, -1.85]);
  const tl = new Kit()
    .add(tube([[0, 0, 0], [0, -0.15, -0.55], [0, -0.35, -1.0], [0, -0.3, -1.45]], 0.26, 0.11, 9, 18), hide)
    .add(rock(0.38, 17, 0.4), stone, { p: [0, -0.3, -1.65] });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    tl.add(cone(0.08, 0.4, 5), bone, { p: [Math.cos(a) * 0.4, -0.3 + Math.sin(a) * 0.4, -1.65], r: [0, 0, a - PI / 2] });
  }
  R.mesh(tail, tl);
}

// ============================================================ Glöckner
function buildGlockner(R: Rig, root: THREE.Group, core: THREE.Material): void {
  const robe: Surf = { c: 0x1d2b33, r: 0.95, v: 0.3 };
  const robeD: Surf = { c: 0x121a22, r: 1, v: 0.2 };
  const trim: Surf = { c: 0x6a5a34, r: 0.5, m: 0.7 };
  const skin: Surf = { c: 0x8a9a8a, r: 0.6, v: 0.25 };
  const bone: Surf = { c: 0xc8c4a4, r: 0.5, v: 0.2 };
  const bronze: Surf = { c: 0xa87c34, r: 0.34, m: 0.88, v: 0.24 };
  const bronzeD: Surf = { c: 0x5c4420, r: 0.45, m: 0.8, v: 0.3 };
  const verdi: Surf = { c: 0x3f7a62, r: 0.7, m: 0.3, v: 0.4 };
  const wood: Surf = { c: 0x3a2a20, r: 0.9, v: 0.35 };
  const iron: Surf = { c: 0x34363e, r: 0.4, m: 0.85 };
  const ghost: Surf = { c: 0x6affc0, r: 0.3, e: 3.4, v: 0 };

  const skirt = R.joint(root, 'skirt', [0, 0, 0]);
  const hem = (y: number, amp: number) => (v: THREE.Vector3) => {
    if (v.y < y) v.y += (fbm(Math.atan2(v.x, v.z) * 4, 2.1, 2, 9) - 0.45) * amp;
  };
  R.mesh(
    skirt,
    new Kit()
      .add(deform(folds(lathe([[1.5, 0.12], [1.22, 0.7], [0.9, 1.5], [0.7, 2.25], [0.58, 2.85]], 40), 11, 0.13, 0.12, 2.85), hem(0.2, 0.6)), robe)
      .add(deform(folds(lathe([[1.1, 0.35], [0.82, 1.3], [0.55, 2.4]], 28), 8, 0.16, 0.3, 2.4), hem(0.45, 0.5)), robeD)
      .add(torus(0.74, 0.085, 8, 28), trim, { p: [0, 2.2, 0], r: [PI / 2, 0, 0] })
      .add(box(0.5, 1.5, 0.07, 0.03), bronzeD, { p: [0, 1.5, 1.05], r: [-0.28, 0, 0] })
      .add(tube([[-0.7, 2.2, 0.2], [-0.6, 1.6, 0.85], [0.15, 1.75, 0.98], [0.72, 2.15, 0.25]], 0.05, 0.05, 6, 24), iron),
  );

  const torso = R.joint(root, 'torso', [0, 2.75, 0], [0.22, 0, 0]);
  const tk = new Kit()
    .add(lathe([[0, -0.1], [0.55, 0], [0.52, 0.5], [0.82, 1.1], [1.05, 1.55], [0.7, 1.9], [0, 2.0]], 24), robe, { s: [1, 1, 0.72] })
    .add(ell(0.6, 0.55, 0.42), skin, { p: [0, 0.95, 0.34] })
    .addMirrored(() => ell(0.55, 0.42, 0.5), robeD, { p: [0.95, 1.5, -0.02], r: [0, 0, -0.35] })
    .addMirrored(() => torus(0.46, 0.06, 6, 20, PI * 1.1), trim, { p: [0.98, 1.52, 0.04], r: [0, 0.3, -0.2] })
    .addMirrored(() => cone(0.11, 0.62, 6), bone, { p: [1.3, 1.92, -0.05], r: [0, 0, -0.6] });
  for (let i = 0; i < 4; i++) {
    const y = 0.62 + i * 0.22;
    tk.add(torus(0.55 + i * 0.03, 0.045, 5, 24, PI * 0.82), bone, { p: [0, y, 0.2], r: [PI / 2, 0, PI * 0.09], s: [1, 0.82, 1] });
  }
  // Joch auf den Schultern, daran hängt die Glocke
  tk.add(box(4.1, 0.3, 0.34, 0.07), wood, { p: [0, 1.78, -0.45] });
  tk.addMirrored(() => cyl(0.24, 0.24, 0.28, 12), iron, { p: [2.02, 1.78, -0.45], r: [0, 0, PI / 2] });
  tk.addMirrored(() => tube([[0.55, 0.2, -0.3], [0.85, 1.2, -0.75], [0.95, 2.0, -0.75], [0.8, 2.9, -1.0]], 0.13, 0.11, 8, 18), wood, {});
  tk.add(box(2.2, 0.28, 0.3, 0.07), wood, { p: [0, 3.0, -1.05] });
  R.mesh(torso, tk);
  coreMesh(torso, sphere(0.2, 16, 12), core, [0, 0.95, 0.78]);
  R.mesh(torso, new Kit().add(torus(0.25, 0.05, 6, 16), iron, { p: [0, 0.95, 0.78] }).add(torus(0.25, 0.04, 6, 16), iron, { p: [0, 0.95, 0.78], r: [0, PI / 2, 0] }));

  // Die Glocke: eigene Aufhängung, damit sie schwingen kann
  const bell = R.joint(torso, 'bell', [0, 2.95, -1.12]);
  const profile: [number, number][] = [
    [0, -0.32],
    [0.42, -0.34],
    [0.66, -0.5],
    [0.74, -1.0],
    [0.86, -1.55],
    [1.08, -1.92],
    [1.36, -2.14],
    [1.38, -2.26],
    [1.22, -2.28],
  ];
  const bk = new Kit()
    .add(lathe(profile, 36), bronze)
    .add(torus(0.22, 0.09, 8, 18), bronzeD, { p: [0, -0.14, 0] })
    .add(torus(0.69, 0.06, 6, 32), bronzeD, { p: [0, -0.58, 0], r: [PI / 2, 0, 0] })
    .add(torus(0.9, 0.05, 6, 36), verdi, { p: [0, -1.66, 0], r: [PI / 2, 0, 0] })
    .add(torus(1.31, 0.09, 8, 40), bronzeD, { p: [0, -2.14, 0], r: [PI / 2, 0, 0] });
  // Riss mit Geisterleuchten
  bk.add(tube([[0.3, -0.5, -0.64], [0.52, -1.0, -0.6], [0.3, -1.35, -0.82], [0.62, -1.8, -0.85], [0.5, -2.2, -1.22]], 0.035, 0.06, 5, 22), ghost);
  bk.add(tube([[-0.74, -1.0, 0.04], [-0.82, -1.45, 0.3], [-1.1, -1.9, 0.14]], 0.02, 0.05, 5, 12), ghost);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    bk.add(box(0.09, 0.17, 0.05, 0.015), ghost, { p: [Math.sin(a) * 0.885, -1.45, Math.cos(a) * 0.885], r: [-0.3, a, 0] });
  }
  bk.add(cyl(0.045, 0.045, 1.6, 6), iron, { p: [0, -1.3, 0] });
  bk.add(sphere(0.26, 14, 10), iron, { p: [0, -2.14, 0] });
  R.mesh(bell, bk);

  const head = R.joint(torso, 'head', [0, 1.9, 0.62]);
  R.mesh(
    head,
    new Kit()
      .add(deform(sphere(0.55, 22, 16), (v) => {
        if (v.z > 0.18 && v.y < 0.28) v.z = 0.18 - (v.z - 0.18) * 0.7;
        if (v.z < -0.2) v.y += (-v.z - 0.2) * 0.6;
      }), robeD, { p: [0, 0.22, -0.06], s: [1, 1.12, 1.05] })
      .add(torus(0.42, 0.07, 6, 24), robe, { p: [0, 0.2, 0.3], s: [1, 1.14, 1] })
      // Totenschädel
      .add(ell(0.27, 0.3, 0.24), bone, { p: [0, 0.24, 0.16] })
      .add(box(0.3, 0.24, 0.2, 0.07), bone, { p: [0, -0.04, 0.24] })
      .addMirrored(() => ell(0.085, 0.075, 0.05, 10, 8), robeD, { p: [0.11, 0.24, 0.375] })
      .addMirrored(() => sphere(0.047, 8, 6), ghost, { p: [0.11, 0.24, 0.41] })
      .add(cone(0.04, 0.09, 4), robeD, { p: [0, 0.12, 0.41], r: [PI, 0, 0] })
      .addMirrored(() => tube([[0.3, 0.55, 0], [0.7, 0.85, -0.1], [0.72, 1.35, 0.05]], 0.1, 0.008, 8, 14), bone, {}),
  );

  const upper = new Kit()
    .add(limb(0.27, 0.19, 1.3, 12), robe)
    .add(ell(0.3, 0.4, 0.3), robeD, { p: [0, -0.2, 0] })
    .build();
  const fore = () =>
    new Kit()
      .add(limb(0.17, 0.13, 1.25, 12), skin)
      .add(folds(lathe([[0.46, -0.6], [0.3, -0.25], [0.2, 0.05]], 18), 7, 0.18, -0.6, 0.05), robe)
      .add(torus(0.17, 0.05, 6, 16), iron, { p: [0, -1.02, 0], r: [PI / 2, 0, 0] })
      .add(ell(0.23, 0.26, 0.18), skin, { p: [0, -1.36, 0.02] });
  let handR: THREE.Group | null = null;
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 1.2, 1.45, 0.05]);
    const u = new THREE.Mesh(upper, R.mat);
    u.castShadow = true;
    arm.add(u);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -1.3, 0]);
    const k = fore();
    for (let i = 0; i < 4; i++) k.add(tube([[(i - 1.5) * 0.1, -1.5, 0.06], [(i - 1.5) * 0.13, -1.75, 0.16], [(i - 1.5) * 0.12, -1.86, 0.34]], 0.045, 0.006, 5, 8), bone);
    R.mesh(f, k);
    if (side > 0) handR = f;
  }
  // Klöppelhammer
  const weapon = R.joint(handR!, 'weapon', [0, -1.45, 0.12], [1.25, 0, 0]);
  R.mesh(
    weapon,
    new Kit()
      .add(cyl(0.08, 0.1, 3.0, 10), wood, { p: [0, 0.9, 0] })
      .add(cyl(0.45, 0.45, 1.0, 14), iron, { p: [0, 2.5, 0], r: [0, 0, PI / 2] })
      .add(torus(0.46, 0.07, 8, 24), bronzeD, { p: [0.38, 2.5, 0], r: [0, PI / 2, 0] })
      .add(torus(0.46, 0.07, 8, 24), bronzeD, { p: [-0.38, 2.5, 0], r: [0, PI / 2, 0] })
      .add(cyl(0.3, 0.3, 1.06, 12), ghost, { p: [0, 2.5, 0], r: [0, 0, PI / 2] })
      .add(cone(0.13, 0.42, 6), iron, { p: [0, -0.8, 0], r: [PI, 0, 0] }),
  );
}

// ============================================================ Spiegelfürstin
/** Ein Spiegelsplitter: flache Raute mit hellem Rand */
function shard(kit: Kit, len: number, wid: number, at: V3, rot: V3, face: Surf, edge: Surf): void {
  const blade = () =>
    deform(new THREE.OctahedronGeometry(1, 0), (v) => {
      v.x *= wid;
      v.y *= v.y > 0 ? len * 0.66 : len * 0.34;
      v.z *= 0.055;
    });
  kit.add(blade(), face, { p: at, r: rot });
  const o = new THREE.Object3D();
  o.position.set(...at);
  o.rotation.set(...rot);
  o.updateMatrix();
  const pts: V3[] = [
    [0, len * 0.66, 0],
    [wid, 0, 0],
    [0, -len * 0.34, 0],
    [-wid, 0, 0],
  ];
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const g = tube([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0], b], 0.022, 0.022, 4, 4);
    g.applyMatrix4(o.matrix);
    kit.add(g, edge);
  }
}

function buildSpiegel(R: Rig, root: THREE.Group, core: THREE.Material): void {
  const gown: Surf = { c: 0x2c1648, r: 0.6, m: 0.2, v: 0.25 };
  const gownD: Surf = { c: 0x160b28, r: 0.7, v: 0.2 };
  const silver: Surf = { c: 0xd8d8f0, r: 0.2, m: 0.95, v: 0.06 };
  const porcelain: Surf = { c: 0xe8e0f0, r: 0.28, v: 0.04 };
  const mirror: Surf = { c: 0x9ab4e8, r: 0.08, m: 0.9, e: 0.22, v: 0.3 };
  const edge: Surf = { c: 0xd890ff, r: 0.3, e: 2.6, v: 0 };
  const hair: Surf = { c: 0xe8e4ff, r: 0.45, m: 0.4, v: 0.12 };
  const eye: Surf = { c: 0xff50e0, r: 0.3, e: 5, v: 0 };

  const torso = R.joint(root, 'torso', [0, 2.75, 0]);
  const tk = new Kit()
    // Kleid: läuft unten in eine Spitze aus, sie schwebt
    .add(folds(lathe([[0.02, -2.25], [0.34, -1.7], [0.72, -0.95], [0.62, -0.4], [0.3, 0.02], [0.26, 0.1]], 36), 9, 0.17, -2.25, 0.1), gown)
    .add(folds(lathe([[0.02, -1.9], [0.52, -1.05], [0.34, -0.3], [0.2, 0.1]], 24), 6, 0.2, -1.9, 0.1), gownD, { r: [0.06, 0.4, 0] })
    .add(lathe([[0, 0], [0.26, 0.05], [0.24, 0.35], [0.4, 0.75], [0.42, 0.95], [0.16, 1.14], [0, 1.16]], 22), gown, { s: [1, 1, 0.7] })
    .add(torus(0.3, 0.045, 6, 24), silver, { p: [0, 0.08, 0], r: [PI / 2, 0, 0] })
    .add(cone(0.11, 0.36, 4), edge, { p: [0, 0.72, 0.3], r: [PI, 0, 0], s: [1, 1, 0.4] })
    // Stehkragen
    .addMirrored(() => cone(0.17, 0.95, 4), silver, { p: [0.33, 1.4, -0.17], r: [-0.25, 0, -0.5] })
    .addMirrored(() => cone(0.12, 0.66, 4), silver, { p: [0.55, 1.17, -0.14], r: [-0.15, 0, -1.0] });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    shard(tk, 0.75, 0.13, [Math.sin(a) * 0.72, -1.05 - (i % 2) * 0.25, Math.cos(a) * 0.72], [PI, a, 0], mirror, edge);
  }
  R.mesh(torso, tk);

  const head = R.joint(torso, 'head', [0, 1.38, 0.02]);
  const hk = new Kit()
    .add(ell(0.22, 0.29, 0.22), porcelain, { p: [0, 0.14, 0] })
    .add(cyl(0.07, 0.09, 0.22, 10), porcelain, { p: [0, -0.14, 0] })
    .addMirrored(() => ell(0.055, 0.022, 0.02, 8, 6), eye, { p: [0.082, 0.16, 0.205], r: [0, 0, 0.28] })
    .add(cone(0.012, 0.2, 4), edge, { p: [0, 0.3, 0.2], r: [PI, 0, 0] })
    .add(ell(0.26, 0.24, 0.24), hair, { p: [0, 0.22, -0.05] });
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * 0.075;
    hk.add(tube([[x, 0.3, -0.18], [x * 2.2, -0.05, -0.36], [x * 2.6, -0.6 - hash(i) * 0.3, -0.5], [x * 3.2, -1.1 - hash(i + 3) * 0.5, -0.42]], 0.065, 0.004, 6, 16), hair);
  }
  R.mesh(head, hk);

  // Krone: der Unterschied zwischen ihr und ihren Spiegelbildern
  const crown = R.joint(head, 'crown', [0, 0.52, -0.08]);
  const ck = new Kit().add(torus(0.34, 0.028, 6, 40), { c: 0xffffff }, { p: [0, 0, 0] });
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.42;
    const len = 0.56 - Math.abs(i) * 0.09;
    ck.add(deform(new THREE.OctahedronGeometry(1, 0), (v) => v.set(v.x * 0.065, v.y * len * 0.5, v.z * 0.03)), { c: 0xffffff }, { p: [Math.sin(a) * (0.36 + len * 0.45), Math.cos(a) * (0.36 + len * 0.45), 0], r: [0, 0, -a] });
  }
  coreMesh(crown, ck.build(), core, [0, 0, 0]);

  // Spiegelschwingen
  const spin = R.joint(torso, 'spin', [0, 0.85, -0.55]);
  for (const side of [-1, 1]) {
    const wing = R.joint(spin, side < 0 ? 'wingL' : 'wingR', [side * 0.25, 0, 0]);
    const wk = new Kit();
    const fan: [number, number, number, number][] = [
      // Winkel, Abstand, Länge, Breite
      [0.3, 1.45, 1.7, 0.26],
      [0.72, 1.75, 2.15, 0.33],
      [1.16, 1.85, 2.3, 0.35],
      [1.62, 1.65, 1.85, 0.29],
      [2.1, 1.35, 1.4, 0.23],
      [2.55, 1.05, 1.0, 0.17],
    ];
    fan.forEach(([a, d, len, wid], i) => {
      shard(wk, len, wid, [side * Math.sin(a) * d, Math.cos(a) * d, -i * 0.045], [0, 0, -side * a], mirror, edge);
    });
    R.mesh(wing, wk);
  }

  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.46, 0.92, 0], [0, 0, side * 0.3]);
    R.mesh(arm, new Kit().add(limb(0.11, 0.075, 0.68, 10), gown).add(ell(0.17, 0.13, 0.17), silver, { p: [0, 0.02, 0] }));
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.68, 0]);
    const k = new Kit()
      .add(limb(0.072, 0.045, 0.66, 10), porcelain)
      .add(lathe([[0.22, -0.46], [0.1, -0.12], [0.085, 0.02]], 14), gownD)
      .add(ell(0.065, 0.09, 0.045), porcelain, { p: [0, -0.73, 0] });
    for (let i = 0; i < 4; i++) k.add(tube([[(i - 1.5) * 0.028, -0.79, 0], [(i - 1.5) * 0.05, -0.93, 0.02], [(i - 1.5) * 0.056, -1.04, 0.07]], 0.018, 0.003, 4, 6), silver);
    R.mesh(f, k);
  }
}

// ============================================================ Sternenwächter
function buildSternwart(R: Rig, root: THREE.Group, core: THREE.Material): void {
  const gold: Surf = { c: 0xd4a648, r: 0.28, m: 0.92, v: 0.12 };
  const goldD: Surf = { c: 0x6e5424, r: 0.45, m: 0.85, v: 0.25 };
  const ivory: Surf = { c: 0xece4d0, r: 0.4, v: 0.14 };
  const dark: Surf = { c: 0x0e0c1c, r: 0.2, v: 0 };
  const star: Surf = { c: 0x8ab8ff, r: 0.3, e: 3.2, v: 0 };
  const stone: Surf = { c: 0x4a4660, r: 0.9, v: 0.35 };

  const torso = R.joint(root, 'torso', [0, 3.0, 0]);
  const tk = new Kit()
    .add(sphere(1.05, 36, 26), ivory)
    .add(torus(0.66, 0.11, 10, 40), gold, { p: [0, 0, 0.86] })
    .add(torus(0.5, 0.05, 8, 40), goldD, { p: [0, 0, 0.97] })
    .add(torus(1.07, 0.055, 6, 48), goldD, { p: [0, 0, 0], r: [PI / 2, 0, 0] })
    .add(torus(1.07, 0.04, 6, 48), goldD, { p: [0, 0, 0], r: [0, PI / 2, 0] })
    .add(cone(0.24, 0.9, 8), gold, { p: [0, 1.45, 0] })
    .add(cone(0.2, 0.75, 8), gold, { p: [0, -1.36, 0], r: [PI, 0, 0] })
    .add(sphere(0.14, 12, 8), star, { p: [0, 1.95, 0] })
    .add(sphere(0.12, 12, 8), star, { p: [0, -1.78, 0] });
  // Sternenadern auf der Schale
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.5;
    const pt = (t: number, da: number): V3 => [Math.sin(a + da) * Math.sin(t) * 1.06, Math.cos(t) * 1.06, Math.cos(a + da) * Math.sin(t) * 1.06];
    if (Math.abs(Math.sin(a / 2)) < 0.35) continue;
    tk.add(tube([pt(0.35, 0), pt(0.95, 0.22), pt(1.6, -0.08), pt(2.3, 0.16)], 0.02, 0.012, 4, 18), star);
  }
  R.mesh(torso, tk);

  // Iris und Pupille
  const iris = R.joint(torso, 'iris', [0, 0, 0]);
  coreMesh(iris, ell(0.56, 0.56, 0.3, 30, 18), core, [0, 0, 0.9]);
  R.mesh(
    iris,
    new Kit()
      .add(ell(0.11, 0.38, 0.1, 16, 14), dark, { p: [0, 0, 1.17] })
      .add(sphere(0.055, 8, 6), ivory, { p: [0.14, 0.17, 1.2] }),
  );
  // Lider, die sich beim Auftritt öffnen
  const lidGeo = () => new THREE.SphereGeometry(1.3, 32, 12, 0, TAU, 0, PI * 0.26).rotateX(PI / 2);
  for (const up of [true, false]) {
    const lid = R.joint(torso, up ? 'lidU' : 'lidL', [0, 0, 0], [up ? -1.45 : 1.45, 0, 0]);
    R.mesh(lid, new Kit().add(lidGeo(), goldD));
  }

  const ring = (name: string, radius: number, thick: number, gems: number, tilt: V3, surf: Surf) => {
    const holder = R.joint(torso, name + 'h', [0, 0, 0], tilt);
    const j = R.joint(holder, name, [0, 0, 0]);
    const k = new Kit().add(torus(radius, thick, 10, 80), surf).add(torus(radius + thick * 1.6, thick * 0.34, 6, 80), goldD);
    for (let i = 0; i < gems; i++) {
      const a = (i / gems) * TAU;
      const x = Math.cos(a) * radius;
      const y = Math.sin(a) * radius;
      k.add(box(thick * 3.2, thick * 3.2, thick * 2.6, thick * 0.5), goldD, { p: [x, y, 0], r: [0, 0, a] });
      k.add(new THREE.OctahedronGeometry(thick * 1.35, 0), star, { p: [x, y, thick * 1.5] });
      k.add(cone(thick * 0.8, thick * 4.5, 5), surf, { p: [x * (1 + (thick * 3.4) / radius), y * (1 + (thick * 3.4) / radius), 0], r: [0, 0, a - PI / 2] });
    }
    R.mesh(j, k);
  };
  ring('ring1', 1.62, 0.085, 4, [0.3, 0, 0], gold);
  ring('ring2', 2.1, 0.095, 6, [PI / 2 - 0.25, 0.3, 0], gold);
  ring('ring3', 2.62, 0.11, 8, [0.1, PI / 2, 0.35], gold);

  const spin = R.joint(torso, 'spin', [0, 0, 0]);
  const ok = new Kit();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    const y = (hash(i) - 0.5) * 2.2;
    const x = Math.sin(a) * 3.35;
    const z = Math.cos(a) * 3.35;
    ok.add(rock(0.24 + hash(i + 2) * 0.16, i + 11, 0.45), stone, { p: [x, y, z] });
    ok.add(new THREE.OctahedronGeometry(0.13, 0), star, { p: [x * 1.02, y + 0.33, z * 1.02], s: [0.7, 1.8, 0.7] });
  }
  R.mesh(spin, ok);
}

// ============================================================ Sternanker
function buildAnker(R: Rig, root: THREE.Group, core: THREE.Material): void {
  const gold: Surf = { c: 0xd4a648, r: 0.3, m: 0.9 };
  const stone: Surf = { c: 0x4a4660, r: 0.9, v: 0.35 };
  const star: Surf = { c: 0x8ab8ff, r: 0.3, e: 3, v: 0 };
  const torso = R.joint(root, 'torso', [0, 0, 0]);
  const k = new Kit()
    .add(lathe([[0, 0], [0.9, 0], [0.72, 0.25], [0.4, 0.34], [0.3, 0.75], [0.46, 0.92], [0, 0.95]], 8), stone)
    .add(torus(0.55, 0.06, 6, 24), gold, { p: [0, 0.3, 0], r: [PI / 2, 0, 0] });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + PI / 4;
    k.add(tube([[Math.sin(a) * 0.82, 0.1, Math.cos(a) * 0.82], [Math.sin(a) * 0.9, 0.9, Math.cos(a) * 0.9], [Math.sin(a) * 0.5, 1.55, Math.cos(a) * 0.5]], 0.11, 0.02, 7, 12), gold);
    k.add(box(0.1, 0.18, 0.06, 0.02), star, { p: [Math.sin(a) * 0.44, 0.62, Math.cos(a) * 0.44], r: [0, a, 0] });
  }
  R.mesh(torso, k);
  const head = R.joint(torso, 'head', [0, 1.9, 0]);
  coreMesh(head, new THREE.OctahedronGeometry(0.46, 0).scale(1, 1.75, 1), core, [0, 0, 0]);
  const spin = R.joint(head, 'spin', [0, 0, 0], [0.35, 0, 0]);
  R.mesh(spin, new Kit().add(torus(0.82, 0.045, 6, 40), gold, { r: [PI / 2, 0, 0] }).add(new THREE.OctahedronGeometry(0.1, 0), star, { p: [0.82, 0, 0] }).add(new THREE.OctahedronGeometry(0.1, 0), star, { p: [-0.82, 0, 0] }));
}

// ---------------------------------------------------------------- Vorlagen
function getTemplate(id: BossModelId): Template {
  let tpl = templates.get(id);
  if (tpl) return tpl;
  const [rim, rimS] = RIM[id];
  const mat = makeCharMaterial(rim, rimS, THREE.FrontSide, 0.5);
  const R = new Rig(mat, id !== 'anker');
  const root = new THREE.Group();
  const core =
    id === 'grollhorn'
      ? glowMat(0x4a1804, 0xff6a14, 1.6)
      : id === 'glockner'
        ? glowMat(0x0c4a34, 0x6affc0, 2)
        : id === 'spiegel'
          ? glowMat(0x8a6a20, 0xffd060, 2.6)
          : glowMat(0x6a4808, 0xffb830, 1.5);
  if (id === 'grollhorn') buildGrollhorn(R, root, core);
  else if (id === 'glockner') buildGlockner(R, root, core);
  else if (id === 'spiegel') buildSpiegel(R, root, core);
  else if (id === 'sternwart') buildSternwart(R, root, core);
  else buildAnker(R, root, core);
  root.traverse((o) => {
    o.userData.shared = true;
  });
  tpl = { root, mat, own: [core] };
  templates.set(id, tpl);
  return tpl;
}

/** Alle Geometrien vorab bauen, damit der erste Auftritt nicht ruckelt */
export function warmupBossModels(): THREE.Object3D {
  const g = new THREE.Group();
  for (const id of ['grollhorn', 'glockner', 'spiegel', 'sternwart', 'anker'] as BossModelId[]) {
    const m = createBossModel(id);
    m.parts.visual.position.set(0, -60, 0);
    m.parts.visual.traverse((o) => (o.frustumCulled = false));
    g.add(m.parts.visual);
  }
  return g;
}

export function bossGibMaterials(id: BossModelId): { body: THREE.Material; glow: THREE.Material } {
  const tpl = getTemplate(id);
  return { body: tpl.mat, glow: tpl.own[0] };
}

/** Neue Figur: geteilte Geometrie, eigene Materialien */
export function createBossModel(id: BossModelId): EnemyModel {
  const tpl = getTemplate(id);
  const visual = tpl.root.clone(true);
  const [rim, rimS] = RIM[id];
  const body = makeCharMaterial(rim, rimS, THREE.FrontSide, 0.5);
  const owned: THREE.Material[] = [];
  const swap = new Map<THREE.Material, THREE.Material>();
  swap.set(tpl.mat, body);
  for (const m of tpl.own) {
    const c = m.clone();
    swap.set(m, c);
    owned.push(c);
  }
  visual.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) mesh.material = swap.get(mesh.material as THREE.Material) ?? mesh.material;
  });
  const g = (n: string) => (visual.getObjectByName(n) as THREE.Group | undefined) ?? undefined;
  const parts: CharParts = {
    visual,
    torso: g('torso'),
    head: g('head'),
    armL: g('armL'),
    armR: g('armR'),
    foreL: g('foreL'),
    foreR: g('foreR'),
    legL: g('legL'),
    legR: g('legR'),
    shinL: g('shinL'),
    shinR: g('shinR'),
    tail: g('tail'),
    spin: g('spin'),
    core: visual.getObjectByName('core') as THREE.Mesh | undefined,
  };
  return { parts, body, owned };
}
