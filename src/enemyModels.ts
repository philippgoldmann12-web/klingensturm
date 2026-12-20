import * as THREE from 'three';
import type { EnemyType } from './enemies';
import {
  box,
  cone,
  cyl,
  deform,
  ell,
  folds,
  Kit,
  lathe,
  limb,
  makeCharMaterial,
  Rig,
  rock,
  sphere,
  torus,
  tube,
  type CharParts,
  type Surf,
  type V3,
} from './models';
import { fbm } from './noise';
import {
  buildChain,
  buildDrummer,
  buildEye,
  buildGoblin,
  buildMimic,
  buildShepherd,
  buildSlime,
  buildSniper,
  buildTick,
  buildWorm,
  CORE_COLOR,
  GelMaterial,
} from './enemyModelsNew';

const PI = Math.PI;
const TAU = PI * 2;

interface Template {
  root: THREE.Group;
  mat: THREE.Material;
  /** Materialien, die pro Gegner kopiert werden müssen (animierte Leuchtkraft). */
  own: THREE.Material[];
  rim: number;
}

const templates = new Map<EnemyType, Template>();

/** Ein Mesh mit fertiger Geometrie (für mehrfach verwendete Teile wie Arme/Beine). */
function put(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  parent.add(m);
  return m;
}

// --------------------------------------------------------------- Grunt
function buildGrunt(R: Rig, root: THREE.Group): void {
  const skin: Surf = { c: 0x7d9158, r: 0.55, v: 0.28 };
  const skinD: Surf = { c: 0x4f5c38, r: 0.65, v: 0.2 };
  const cloth: Surf = { c: 0x5a4033, r: 0.95, v: 0.3 };
  const fur: Surf = { c: 0x5e4a38, r: 1, v: 0.4 };
  const leather: Surf = { c: 0x4a3326, r: 0.6 };
  const rust: Surf = { c: 0x7a5a44, r: 0.5, m: 0.6, v: 0.3 };
  const bone: Surf = { c: 0xd2c6a2, r: 0.45 };
  const eye: Surf = { c: 0xff3a22, r: 0.3, e: 3.5, v: 0 };

  const torso = R.joint(root, 'torso', [0, 0.95, 0], [0.35, 0, 0]);
  const tk = new Kit()
    .add(ell(0.26, 0.17, 0.2), cloth, { p: [0, 0.02, 0] })
    .add(lathe([[0, -0.02], [0.23, 0.02], [0.25, 0.15], [0.3, 0.34], [0.32, 0.49], [0.27, 0.61], [0.13, 0.69], [0, 0.71]]), skin, { s: [1, 1, 0.78] })
    .add(torus(0.155, 0.016, 5, 18), leather, { p: [0, 0.64, 0.02], r: [PI / 2 - 0.3, 0, 0] })
    .add(torus(0.265, 0.035, 6, 24), leather, { p: [0, 0.06, 0], r: [PI / 2, 0, 0], s: [1, 0.8, 1] })
    .add(box(0.09, 0.07, 0.04, 0.015), rust, { p: [0, 0.06, 0.215] })
    .add(deform(new THREE.BoxGeometry(0.26, 0.38, 0.025, 6, 6, 1), (v) => (v.y += v.y < -0.15 ? (Math.sin(v.x * 70) * 0.5 + 0.5) * -0.04 : 0)), cloth, { p: [0, -0.16, 0.19], r: [-0.12, 0, 0] })
    .add(deform(new THREE.BoxGeometry(0.3, 0.32, 0.025, 6, 6, 1), (v) => (v.y += v.y < -0.12 ? (Math.sin(v.x * 60 + 1) * 0.5 + 0.5) * -0.04 : 0)), cloth, { p: [0, -0.13, -0.19], r: [0.12, 0, 0] })
    // rostige Schulterplatte
    .add(new THREE.SphereGeometry(0.2, 14, 8, 0, TAU, 0, PI / 2), rust, { p: [-0.31, 0.58, 0], r: [0, 0, 0.45], s: [1, 0.75, 1.05] })
    .add(cone(0.035, 0.16, 6), bone, { p: [-0.37, 0.73, 0.04], r: [0, 0, 0.5] })
    .add(cone(0.03, 0.13, 6), bone, { p: [-0.43, 0.67, -0.08], r: [0, 0, 0.85] })
    .add(torus(0.3, 0.025, 5, 24), leather, { p: [-0.05, 0.4, 0], r: [PI / 2, 0.75, 0], s: [1, 0.8, 1] });
  for (let i = 0; i < 4; i++) tk.add(sphere(0.055, 8, 6), skinD, { p: [0, 0.2 + i * 0.12, -0.215 + Math.sin(i) * 0.01] });
  // Rippenbögen auf der Brust
  for (const [y, r] of [[0.3, 0.3], [0.38, 0.315], [0.46, 0.322]] as const) {
    tk.add(torus(r + 0.004, 0.014, 4, 18, Math.PI * 0.8), skinD, { p: [0, y, 0], r: [PI / 2, 0, PI * 0.1], s: [1, 0.79, 1] });
  }
  // Zahn-Halskette
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * 0.32;
    tk.add(cone(0.018, 0.07, 5), bone, { p: [Math.sin(a) * 0.15, 0.56, Math.cos(a) * 0.13 + 0.03], r: [PI, 0, 0] });
  }
  // Fellumhang über der rechten Schulter
  tk.add(ell(0.24, 0.11, 0.22), fur, { p: [0.27, 0.6, -0.03], r: [0, 0, -0.45] });
  tk.add(ell(0.2, 0.22, 0.06), fur, { p: [0.12, 0.42, -0.2], r: [0.2, 0, -0.2] });
  R.mesh(torso, tk);

  const head = R.joint(torso, 'head', [0, 0.7, 0.06], [-0.3, 0, 0]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.18, 0.17, 0.19), skin, { p: [0, 0.12, 0] })
      .add(ell(0.17, 0.055, 0.09), skinD, { p: [0, 0.155, 0.12] })
      .add(ell(0.065, 0.055, 0.07), skinD, { p: [0, 0.08, 0.175] })
      .add(box(0.25, 0.1, 0.19, 0.04), skin, { p: [0, 0.0, 0.08] })
      .addMirrored(() => cone(0.024, 0.11, 6), bone, { p: [0.075, 0.07, 0.165], r: [-0.15, 0, -0.15] })
      .addMirrored(() => cone(0.05, 0.22, 6), skin, { p: [0.19, 0.15, -0.01], r: [0, 0, -1.25] })
      .addMirrored(() => sphere(0.03, 8, 6), eye, { p: [0.062, 0.122, 0.17] }),
  );

  // Arme (gleiche Geometrie für beide Seiten)
  const upper = new Kit()
    .add(limb(0.085, 0.07, 0.36), skin)
    .add(ell(0.1, 0.13, 0.095), skin, { p: [0, -0.13, 0.015] })
    .add(torus(0.09, 0.018, 5, 14), leather, { p: [0, -0.24, 0], r: [PI / 2, 0, 0] })
    .build();
  const fk = new Kit()
    .add(limb(0.08, 0.065, 0.32), skin)
    .add(ell(0.09, 0.12, 0.085), skin, { p: [0, -0.09, 0.01] })
    .add(cyl(0.09, 0.08, 0.15, 10), leather, { p: [0, -0.2, 0] })
    .add(ell(0.085, 0.065, 0.095), skinD, { p: [0, -0.36, 0.02] });
  for (const x of [-0.04, 0, 0.04]) fk.add(tube([[x, -0.38, 0.06], [x, -0.45, 0.1], [x, -0.5, 0.08]], 0.02, 0.002, 6, 6), bone);
  const fore = fk.build();
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.36, 0.55, 0.02]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.36, 0]);
    put(f, fore, R.mat, R.shadow);
  }

  const thigh = new Kit()
    .add(limb(0.11, 0.08, 0.42), skin)
    .add(deform(cyl(0.12, 0.135, 0.26, 10, true), (v) => (v.y += v.y < -0.1 ? Math.sin(v.x * 60 + v.z * 40) * 0.025 : 0)), cloth, { p: [0, -0.1, 0] })
    .build();
  const sk = new Kit().add(limb(0.08, 0.06, 0.4), skin).add(ell(0.08, 0.12, 0.07), skin, { p: [0, -0.1, -0.02] }).add(box(0.13, 0.08, 0.24, 0.035), skinD, { p: [0, -0.43, 0.06] });
  for (const x of [-0.04, 0, 0.04]) sk.add(cone(0.018, 0.07, 5), bone, { p: [x, -0.45, 0.2], r: [PI / 2, 0, 0] });
  const shin = sk.build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.15, 0.92, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -0.42, 0]);
    put(s, shin, R.mat, R.shadow);
  }
}

// --------------------------------------------------------------- Runner
function buildRunner(R: Rig, root: THREE.Group): void {
  const skin: Surf = { c: 0xa0443a, r: 0.55, v: 0.18 };
  const skinD: Surf = { c: 0x5e2422, r: 0.6 };
  const cloth: Surf = { c: 0x2e1a1a, r: 0.95 };
  const bone: Surf = { c: 0xe2d3b0, r: 0.4 };
  const horn: Surf = { c: 0x3a2a24, r: 0.4 };
  const eye: Surf = { c: 0xffc83a, r: 0.3, e: 3.5, v: 0 };

  const torso = R.joint(root, 'torso', [0, 0.9, 0], [0.55, 0, 0]);
  const tk = new Kit()
    .add(lathe([[0, -0.03], [0.15, 0], [0.16, 0.12], [0.21, 0.3], [0.22, 0.43], [0.17, 0.54], [0.08, 0.6], [0, 0.61]]), skin, { s: [1, 1, 0.8] })
    .add(box(0.24, 0.22, 0.03, 0.01), cloth, { p: [0, -0.1, 0.13], r: [-0.2, 0, 0] })
    .add(torus(0.16, 0.025, 5, 20), cloth, { p: [0, 0.02, 0], r: [PI / 2, 0, 0], s: [1, 0.8, 1] });
  for (let i = 0; i < 3; i++) tk.add(ell(0.1 - i * 0.01, 0.035, 0.04), skinD, { p: [0, 0.12 + i * 0.1, 0.15] });
  for (let i = 0; i < 4; i++) {
    const y = 0.12 + i * 0.12;
    tk.add(tube([[0, y, -0.12], [0, y + 0.08, -0.2], [0, y + 0.1, -0.33 - i * 0.02]], 0.035, 0.0, 6, 8), bone);
  }
  R.mesh(torso, tk);

  const head = R.joint(torso, 'head', [0, 0.6, 0.08], [-0.6, 0, 0]);
  const hk = new Kit()
    .add(ell(0.13, 0.12, 0.15), skin, { p: [0, 0.08, 0.02] })
    .add(ell(0.085, 0.065, 0.11), skin, { p: [0, 0.04, 0.13] })
    .add(box(0.15, 0.05, 0.15, 0.02), skinD, { p: [0, -0.02, 0.1] })
    .addMirrored(() => sphere(0.026, 8, 6), eye, { p: [0.055, 0.1, 0.13] })
    .addMirrored(() => tube([[0.07, 0.15, 0], [0.13, 0.24, -0.08], [0.15, 0.27, -0.25]], 0.035, 0.0, 7, 10), horn, {})
    .addMirrored(() => cone(0.04, 0.16, 5), skin, { p: [0.13, 0.1, -0.03], r: [0, 0, -1.1] });
  for (let i = 0; i < 4; i++) hk.add(cone(0.012, 0.05, 4), bone, { p: [-0.045 + i * 0.03, 0.0, 0.2], r: [PI, 0, 0] });
  R.mesh(head, hk);

  const upper = new Kit().add(limb(0.052, 0.042, 0.32), skin).build();
  const fore = new Kit()
    .add(limb(0.048, 0.038, 0.3), skin)
    .add(ell(0.05, 0.045, 0.06), skinD, { p: [0, -0.32, 0.01] })
    .add(tube([[0, -0.32, 0.03], [0, -0.48, 0.1], [0, -0.62, 0.26]], 0.04, 0.0, 6, 10), bone)
    .add(cone(0.025, 0.12, 5), bone, { p: [0, 0, -0.06], r: [-PI / 2, 0, 0] })
    .build();
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.24, 0.5, 0.02]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.32, 0]);
    put(f, fore, R.mat, R.shadow);
  }

  const tail = R.joint(root, 'tail', [0, 0.88, -0.12]);
  R.mesh(
    tail,
    new Kit()
      .add(tube([[0, 0, 0], [0, -0.08, -0.28], [0, -0.02, -0.56], [0, 0.12, -0.8]], 0.06, 0.012, 7, 16), skin)
      .add(cone(0.05, 0.13, 4), bone, { p: [0, 0.16, -0.86], r: [-1.0, 0, 0] }),
  );

  const thigh = new Kit().add(limb(0.075, 0.055, 0.37), skin).add(cyl(0.08, 0.085, 0.12, 8), cloth, { p: [0, -0.04, 0] }).build();
  const sk = new Kit().add(limb(0.058, 0.045, 0.38), skin).add(box(0.1, 0.06, 0.22, 0.025), skinD, { p: [0, -0.41, 0.06] });
  for (const x of [-0.03, 0, 0.03]) sk.add(cone(0.014, 0.06, 4), bone, { p: [x, -0.42, 0.19], r: [PI / 2, 0, 0] });
  const shin = sk.build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.12, 0.84, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -0.37, 0]);
    put(s, shin, R.mat, R.shadow);
  }
}

// ---------------------------------------------------------------- Brute
function buildBrute(R: Rig, root: THREE.Group): void {
  const hide: Surf = { c: 0x7a5a44, r: 0.7, v: 0.2 };
  const hideD: Surf = { c: 0x4e3a2c, r: 0.75 };
  const stone: Surf = { c: 0x6a6a66, r: 0.95, v: 0.3 };
  const moss: Surf = { c: 0x4d6236, r: 1, v: 0.3 };
  const leather: Surf = { c: 0x3b2a20, r: 0.65 };
  const iron: Surf = { c: 0x5a5a60, r: 0.4, m: 0.75 };
  const bone: Surf = { c: 0xd6c8a4, r: 0.45 };
  const eye: Surf = { c: 0xff8a2a, r: 0.3, e: 3.5, v: 0 };
  const crack: Surf = { c: 0xff6a1a, r: 0.5, e: 5, v: 0 };

  const torso = R.joint(root, 'torso', [0, 1.42, 0], [0.25, 0, 0]);
  const tk = new Kit()
    .add(lathe([[0, -0.1], [0.44, -0.05], [0.54, 0.2], [0.64, 0.52], [0.68, 0.78], [0.58, 0.98], [0.34, 1.08], [0, 1.1]], 22), hide, { s: [1, 1, 0.75] })
    .add(ell(0.46, 0.4, 0.36), hide, { p: [0, 0.26, 0.13] })
    .addMirrored(() => ell(0.26, 0.18, 0.12), hideD, { p: [0.2, 0.72, 0.42] })
    .addMirrored(() => rock(0.42, 3), stone, { p: [0.6, 0.95, -0.02], s: [1, 0.75, 0.95] })
    .addMirrored(() => ell(0.3, 0.08, 0.28), moss, { p: [0.6, 1.18, -0.02] })
    .addMirrored(() => box(0.035, 0.24, 0.035, 0.01), crack, { p: [0.8, 0.92, 0.22], r: [0, 0, 0.5] })
    .add(rock(0.3, 7), stone, { p: [0, 0.85, -0.45] })
    .add(rock(0.24, 9), stone, { p: [0.18, 0.5, -0.42] })
    .add(rock(0.2, 13), moss, { p: [-0.2, 0.62, -0.4] })
    .add(torus(0.62, 0.045, 6, 28), leather, { p: [0, 0.55, 0], r: [PI / 2, 0.6, 0], s: [1, 0.78, 1] })
    .add(torus(0.5, 0.06, 6, 28), leather, { p: [0, 0.0, 0.02], r: [PI / 2, 0, 0], s: [1, 0.8, 1] })
    .add(box(0.18, 0.14, 0.05, 0.02), iron, { p: [0, 0, 0.42] })
    .add(box(0.4, 0.45, 0.04, 0.015), leather, { p: [0, -0.25, 0.38], r: [-0.15, 0, 0] })
    .add(box(0.46, 0.4, 0.04, 0.015), leather, { p: [0, -0.22, -0.36], r: [0.15, 0, 0] });
  for (const x of [-0.12, 0.12]) tk.add(sphere(0.03, 6, 5), iron, { p: [x, -0.12, 0.41] });
  R.mesh(torso, tk);

  const head = R.joint(torso, 'head', [0, 1.02, 0.3], [-0.22, 0, 0]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.27, 0.24, 0.25), hide, { p: [0, 0.1, 0] })
      .add(ell(0.25, 0.08, 0.12), hideD, { p: [0, 0.17, 0.15] })
      .add(ell(0.08, 0.07, 0.08), hideD, { p: [0, 0.09, 0.23] })
      .add(box(0.42, 0.18, 0.3, 0.06), hide, { p: [0, -0.07, 0.11] })
      .addMirrored(() => tube([[0.13, -0.02, 0.24], [0.15, 0.08, 0.28], [0.13, 0.17, 0.25]], 0.035, 0.005, 6, 8), bone, {})
      .addMirrored(() => sphere(0.038, 8, 6), eye, { p: [0.1, 0.12, 0.21] })
      .addMirrored(() => cone(0.05, 0.14, 6), bone, { p: [0.16, 0.3, 0.02], r: [0, 0, -0.5] })
      .addMirrored(() => ell(0.05, 0.09, 0.04), hide, { p: [0.26, 0.1, -0.02], r: [0, 0, -0.4] }),
  );

  const upper = new Kit()
    .add(limb(0.2, 0.17, 0.6), hide)
    .add(cyl(0.21, 0.2, 0.14, 12), leather, { p: [0, -0.1, 0] })
    .build();
  const fore = new Kit()
    .add(limb(0.19, 0.23, 0.58), hide)
    .add(rock(0.33, 11), stone, { p: [0, -0.66, 0.02], s: [1, 0.9, 1] })
    .add(box(0.03, 0.2, 0.03, 0.01), crack, { p: [0.05, -0.62, 0.31], r: [0.3, 0, 0.3] })
    .add(cyl(0.2, 0.22, 0.12, 12), iron, { p: [0, -0.35, 0] })
    .build();
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.8, 0.82, 0]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.6, 0]);
    put(f, fore, R.mat, R.shadow);
  }

  const thigh = new Kit().add(limb(0.24, 0.2, 0.62), leather).build();
  const sk = new Kit()
    .add(limb(0.21, 0.18, 0.62), hide)
    .add(cyl(0.2, 0.21, 0.12, 12), leather, { p: [0, -0.52, 0] })
    .add(box(0.34, 0.18, 0.5, 0.07), hideD, { p: [0, -0.71, 0.08] });
  for (const x of [-0.1, 0, 0.1]) sk.add(box(0.07, 0.05, 0.06, 0.015), bone, { p: [x, -0.74, 0.33] });
  const shin = sk.build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.36, 1.44, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -0.62, 0]);
    put(s, shin, R.mat, R.shadow);
  }
}

// -------------------------------------------------------------- Shooter
function buildShooter(R: Rig, root: THREE.Group, orbMat: THREE.Material): void {
  const robe: Surf = { c: 0x2a3150, r: 0.9, v: 0.15 };
  const robeD: Surf = { c: 0x171b2e, r: 0.95 };
  const trim: Surf = { c: 0x7d6bd6, r: 0.6 };
  const gold: Surf = { c: 0xc9a24a, r: 0.32, m: 0.85 };
  const inner: Surf = { c: 0x05060a, r: 1, v: 0 };
  const skin: Surf = { c: 0x8e9ab0, r: 0.55 };
  const eye: Surf = { c: 0x8ff2ff, r: 0.3, e: 3.5, v: 0 };
  const rune: Surf = { c: 0x7fe8ff, r: 0.3, e: 3, v: 0 };

  const bk = new Kit()
    .add(folds(lathe([[0, 0.04], [0.5, 0.02], [0.47, 0.25], [0.38, 0.6], [0.29, 1.0], [0.26, 1.3], [0.3, 1.48], [0.18, 1.6], [0, 1.62]], 42), 7, 0.15, 0.0, 1.3), robe)
    .add(folds(torus(0.49, 0.028, 5, 42).rotateX(PI / 2).translate(0, 0.07, 0), 7, 0.15, 0.0, 1.3), gold)
    .add(folds(torus(0.45, 0.02, 5, 42).rotateX(PI / 2).translate(0, 0.2, 0), 7, 0.15, 0.0, 1.3), trim)
    .add(new THREE.OctahedronGeometry(0.06), rune, { p: [0, 1.32, 0.29], s: [0.8, 1.4, 0.4] })
    .add(torus(0.285, 0.035, 6, 24), gold, { p: [0, 1.0, 0], r: [PI / 2, 0, 0] })
    .add(box(0.1, 0.55, 0.02, 0.008), trim, { p: [0.06, 0.72, 0.37], r: [-0.22, 0, 0.05] })
    .add(folds(lathe([[0.44, 1.3], [0.42, 1.42], [0.33, 1.56], [0.18, 1.66], [0, 1.68]], 24), 8, 0.06, 1.3, 1.6), robeD)
    .add(sphere(0.05, 10, 8), gold, { p: [0, 1.56, 0.3] });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    bk.add(cone(0.06, 0.16 + (i % 3) * 0.05, 4), robeD, { p: [Math.sin(a) * 0.47, 0.1, Math.cos(a) * 0.47], r: [PI, 0, 0] });
  }
  R.mesh(root, bk);

  const head = R.joint(root, 'head', [0, 1.66, 0.02]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.24, 0.27, 0.25), robe, { p: [0, 0.12, -0.03] })
      .add(tube([[0, 0.3, -0.12], [0, 0.36, -0.3], [0, 0.28, -0.45]], 0.1, 0.0, 8, 10), robe)
      .add(ell(0.16, 0.19, 0.08), inner, { p: [0, 0.09, 0.17] })
      .add(ell(0.11, 0.13, 0.05), { c: 0xd8d0c0, r: 0.4 }, { p: [0, 0.09, 0.2] })
      .add(box(0.012, 0.08, 0.02, 0.004), inner, { p: [0, 0.03, 0.245] })
      .add(torus(0.18, 0.035, 6, 20), robeD, { p: [0, 0.09, 0.17], s: [1, 1.2, 1] })
      .addMirrored(() => sphere(0.026, 8, 6), eye, { p: [0.045, 0.11, 0.242] })
      .add(new THREE.OctahedronGeometry(0.045), { ...gold, e: 1.5 }, { p: [0, 0.29, 0.16], s: [1, 1.5, 0.6] }),
  );

  const sleeve = new Kit()
    .add(lathe([[0.15, -0.58], [0.12, -0.4], [0.08, -0.1], [0.07, 0.02], [0, 0.05]], 14), robe)
    .add(torus(0.15, 0.02, 5, 18), gold, { p: [0, -0.57, 0], r: [PI / 2, 0, 0] })
    .add(ell(0.05, 0.07, 0.05), skin, { p: [0, -0.62, 0.02] });
  for (const x of [-0.025, 0, 0.025]) sleeve.add(tube([[x, -0.66, 0.03], [x, -0.74, 0.05], [x * 1.4, -0.8, 0.02]], 0.012, 0.004, 5, 6), skin);
  const sg = sleeve.build();
  for (const side of [-1, 1]) {
    const arm = R.joint(root, side < 0 ? 'armL' : 'armR', [side * 0.32, 1.5, 0], [0, 0, -side * 0.6]);
    put(arm, sg, R.mat, R.shadow);
  }

  // kreisende Runen
  const spin = R.joint(root, 'spin', [0, 1.45, 0]);
  const rk = new Kit();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    rk.add(new THREE.OctahedronGeometry(0.06), rune, { p: [Math.sin(a) * 0.75, Math.sin(a * 2) * 0.12, Math.cos(a) * 0.75], s: [0.7, 1.8, 0.7] });
  }
  R.mesh(spin, rk);

  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 18, 14), orbMat);
  orb.name = 'orb';
  orb.position.set(0, 1.45, 0.52);
  root.add(orb);
}

// ----------------------------------------------------------------- Boss
function buildBoss(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const skin: Surf = { c: 0x5e2424, r: 0.6, v: 0.2 };
  const skinD: Surf = { c: 0x3a1517, r: 0.65 };
  const armor: Surf = { c: 0x2b2428, r: 0.36, m: 0.8, v: 0.15 };
  const gold: Surf = { c: 0xa07a3a, r: 0.3, m: 0.85 };
  const bone: Surf = { c: 0xd8c8a0, r: 0.45 };
  const horn: Surf = { c: 0x2e2622, r: 0.4, v: 0.2 };
  const ember: Surf = { c: 0xff5a1a, r: 0.5, e: 4, v: 0 };
  const eye: Surf = { c: 0xff3a1a, r: 0.3, e: 4.5, v: 0 };
  const cloth: Surf = { c: 0x3a1018, r: 0.95, v: 0.2 };
  const wood: Surf = { c: 0x3a2a1e, r: 0.8 };

  const torso = R.joint(root, 'torso', [0, 2.55, 0], [0.12, 0, 0]);
  const tk = new Kit()
    .add(lathe([[0, -0.2], [0.7, -0.1], [0.78, 0.3], [0.95, 0.9], [1.0, 1.3], [0.8, 1.6], [0.4, 1.72], [0, 1.75]], 24), skin, { s: [1, 1, 0.72] })
    .add(ell(0.86, 0.62, 0.5), armor, { p: [0, 1.12, 0.3] })
    .add(box(0.06, 0.9, 0.06, 0.02), gold, { p: [0, 1.12, 0.79] })
    .add(torus(0.2, 0.045, 6, 20), gold, { p: [0, 1.12, 0.76], s: [1, 1.3, 1] })
    .addMirrored(() => tube([[0.16, 1.32, 0.76], [0.35, 1.45, 0.72], [0.55, 1.5, 0.62]], 0.04, 0.015, 6, 8), gold, {})
    .addMirrored(() => tube([[0.16, 0.92, 0.76], [0.35, 0.8, 0.72], [0.55, 0.75, 0.6]], 0.04, 0.015, 6, 8), gold, {})
    .addMirrored(() => tube([[0.75, 0.2, 0.35], [0.85, 0.6, 0.4], [0.82, 0.95, 0.38]], 0.03, 0.01, 5, 10), ember, {})
    .addMirrored(() => ell(0.5, 0.36, 0.5), armor, { p: [1.02, 1.42, 0] })
    .addMirrored(() => torus(0.46, 0.04, 6, 24), gold, { p: [1.02, 1.3, 0], r: [PI / 2, 0, 0] })
    .addMirrored(() => cone(0.09, 0.6, 6), bone, { p: [1.1, 1.85, 0], r: [0, 0, -0.4] })
    .addMirrored(() => cone(0.08, 0.5, 6), bone, { p: [1.25, 1.65, -0.22], r: [-0.3, 0, -0.8] })
    .addMirrored(() => cone(0.07, 0.42, 6), bone, { p: [1.05, 1.78, 0.25], r: [0.3, 0, -0.3] })
    .add(torus(0.78, 0.08, 6, 32), armor, { p: [0, 0, 0], r: [PI / 2, 0, 0], s: [1, 0.74, 1] })
    .add(ell(0.16, 0.17, 0.12), bone, { p: [0, 0, 0.6] })
    .addMirrored(() => sphere(0.03, 6, 5), ember, { p: [0.05, 0.02, 0.71] });
  for (let i = 0; i < 3; i++) tk.add(box(0.55 - i * 0.06, 0.16, 0.08, 0.03), armor, { p: [0, 0.62 - i * 0.2, 0.6 - i * 0.04], r: [-0.1, 0, 0] });
  // zerfetzter Lendenschurz vorne
  const tabard = new THREE.BoxGeometry(0.62, 1.5, 0.04, 6, 10, 1);
  tabard.translate(0, -0.75, 0);
  deform(tabard, (v) => {
    if (v.y < -1.25) v.y += (fbm(v.x * 8, 7.7, 2, 9) - 0.5) * 0.5;
    v.z += -v.y * 0.12;
  });
  tk.add(tabard, cloth, { p: [0, -0.05, 0.66] });
  tk.add(new THREE.OctahedronGeometry(0.09), ember, { p: [0, -0.45, 0.77], s: [1, 1.5, 0.4] });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    const plate = box(0.42, 0.85, 0.06, 0.02);
    plate.rotateX(-0.2);
    const edge = box(0.44, 0.06, 0.08, 0.02);
    edge.translate(0, -0.42, 0);
    edge.rotateX(-0.2);
    const pos: V3 = [Math.sin(a) * 0.86, -0.42, Math.cos(a) * 0.64];
    tk.add(plate, armor, { p: pos, r: [0, a, 0] });
    tk.add(edge, gold, { p: pos, r: [0, a, 0] });
  }
  R.mesh(torso, tk);

  // pulsierender Glutkern
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 1), coreMat);
  core.name = 'core';
  core.position.set(0, 1.12, 0.74);
  core.scale.set(1, 1.25, 0.7);
  torso.add(core);

  // zerfetzter Umhang
  const cape = R.joint(torso, 'cape', [0, 1.6, -0.5], [0.12, 0, 0]);
  const capeGeo = new THREE.BoxGeometry(1.7, 2.9, 0.05, 8, 14, 1);
  capeGeo.translate(0, -1.45, 0);
  deform(capeGeo, (v) => {
    const t = -v.y / 2.9;
    v.x *= 1 + t * 0.25;
    v.z -= (v.x * v.x) * 0.18 + t * 0.15;
    if (t > 0.82) v.y += (fbm(v.x * 3, 3.3, 2, 5) - 0.3) * 0.7;
  });
  R.mesh(cape, new Kit().add(capeGeo, cloth));

  const head = R.joint(torso, 'head', [0, 1.72, 0.28]);
  const hk = new Kit()
    .add(ell(0.42, 0.44, 0.43), skin, { p: [0, 0.3, 0] })
    .add(ell(0.42, 0.12, 0.2), skinD, { p: [0, 0.42, 0.28] })
    .addMirrored(() => ell(0.12, 0.1, 0.1), skinD, { p: [0.22, 0.22, 0.3] })
    .add(box(0.6, 0.24, 0.42, 0.08), skinD, { p: [0, 0.03, 0.2] })
    .addMirrored(() => cone(0.035, 0.16, 6), bone, { p: [0.17, 0.2, 0.39] })
    .addMirrored(() => sphere(0.065, 10, 8), eye, { p: [0.16, 0.34, 0.37] })
    .addMirrored(() => tube([[0.28, 0.55, 0.0], [0.65, 0.75, -0.05], [0.88, 1.1, -0.3], [0.8, 1.5, -0.62]], 0.17, 0.01, 10, 20), horn, {});
  for (const b of [-1, -0.5, 0, 0.5, 1]) {
    hk.add(cone(0.04, 0.22 - Math.abs(b) * 0.06, 5), gold, { p: [Math.sin(b) * 0.3, 0.68, Math.cos(b) * 0.3 - 0.08], r: [Math.cos(b) * 0.25, 0, -Math.sin(b) * 0.35] });
  }
  R.mesh(head, hk);

  const upper = new Kit()
    .add(limb(0.34, 0.3, 1.0), skin)
    .add(ell(0.36, 0.4, 0.36), skin, { p: [0, -0.4, 0.05] })
    .add(torus(0.35, 0.045, 6, 20), gold, { p: [0, -0.72, 0], r: [PI / 2, 0, 0] })
    .add(tube([[0.2, -0.2, 0.25], [0.3, -0.45, 0.22], [0.22, -0.7, 0.24]], 0.025, 0.01, 5, 8), ember)
    .build();
  const fore = new Kit()
    .add(limb(0.31, 0.29, 0.92), skin)
    .add(cyl(0.34, 0.31, 0.55, 14), armor, { p: [0, -0.55, 0] })
    .add(cone(0.06, 0.28, 5), bone, { p: [0.36, -0.45, 0], r: [0, 0, -PI / 2] })
    .add(cone(0.06, 0.24, 5), bone, { p: [0.36, -0.7, 0], r: [0, 0, -PI / 2] })
    .add(ell(0.32, 0.3, 0.32), armor, { p: [0, -1.02, 0.02] })
    .build();
  const foreL = new Kit()
    .add(limb(0.31, 0.29, 0.92), skin)
    .add(cyl(0.34, 0.31, 0.55, 14), armor, { p: [0, -0.55, 0] })
    .add(cone(0.06, 0.28, 5), bone, { p: [-0.36, -0.45, 0], r: [0, 0, PI / 2] })
    .add(cone(0.06, 0.24, 5), bone, { p: [-0.36, -0.7, 0], r: [0, 0, PI / 2] })
    .add(ell(0.32, 0.3, 0.32), armor, { p: [0, -1.02, 0.02] })
    .build();
  let foreRGroup: THREE.Group | null = null;
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 1.18, 1.32, 0]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -1.0, 0]);
    put(f, side < 0 ? foreL : fore, R.mat, R.shadow);
    if (side > 0) foreRGroup = f;
  }

  // Glutaxt
  const weapon = R.joint(foreRGroup!, 'weapon', [0, -1.05, 0.12], [0.85, 0, 0]);
  const shape = new THREE.Shape();
  shape.moveTo(0.05, 0.3);
  shape.quadraticCurveTo(0.5, 0.35, 0.95, 0.75);
  shape.quadraticCurveTo(0.75, 0, 0.95, -0.75);
  shape.quadraticCurveTo(0.5, -0.35, 0.05, -0.3);
  shape.lineTo(0.05, 0.3);
  const blade = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 10 });
  blade.translate(0, 0, -0.04);
  const ak = new Kit()
    .add(cyl(0.075, 0.075, 3.3, 10), wood, { p: [0, 0.7, 0] })
    .add(cone(0.08, 0.3, 6), bone, { p: [0, -1.05, 0], r: [PI, 0, 0] })
    .add(blade, armor, { p: [0, 2.0, 0] })
    .add(tube([[0.95, 0.75, 0], [0.875, 0.375, 0], [0.85, 0, 0], [0.875, -0.375, 0], [0.95, -0.75, 0]], 0.035, 0.035, 6, 16), ember, { p: [0, 2.0, 0] })
    .add(tube([[0, 0, 0], [-0.3, 0.05, 0], [-0.55, -0.1, 0]], 0.08, 0.0, 6, 8), armor, { p: [0, 2.0, 0] })
    .add(cyl(0.11, 0.11, 0.3, 10), gold, { p: [0, 2.0, 0] });
  for (let i = 0; i < 3; i++) ak.add(torus(0.085, 0.02, 5, 14), { c: 0x2a1a14, r: 0.7 }, { p: [0, -0.2 + i * 0.18, 0], r: [PI / 2, 0, 0] });
  R.mesh(weapon, ak);

  const thigh = new Kit()
    .add(limb(0.38, 0.32, 1.1), skin)
    .add(cyl(0.4, 0.38, 0.2, 14), armor, { p: [0, -0.1, 0] })
    .add(ell(0.34, 0.5, 0.18), armor, { p: [0, -0.5, 0.24] })
    .add(torus(0.36, 0.035, 6, 20), gold, { p: [0, -0.22, 0], r: [PI / 2, 0, 0] })
    .build();
  const sk = new Kit()
    .add(limb(0.33, 0.28, 1.1), armor)
    .add(ell(0.26, 0.24, 0.2), armor, { p: [0, 0.02, 0.2] })
    .add(cone(0.06, 0.3, 6), bone, { p: [0, 0.05, 0.4], r: [PI / 2, 0, 0] })
    .add(box(0.5, 0.3, 0.76, 0.08), armor, { p: [0, -1.22, 0.12] });
  for (const x of [-0.15, 0, 0.15]) sk.add(cone(0.05, 0.2, 5), bone, { p: [x, -1.3, 0.56], r: [PI / 2, 0, 0] });
  const shin = sk.build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.5, 2.45, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -1.1, 0]);
    put(s, shin, R.mat, R.shadow);
  }

  const tail = R.joint(root, 'tail', [0, 2.45, -0.55]);
  R.mesh(
    tail,
    new Kit()
      .add(tube([[0, 0, 0], [0, -0.4, -0.5], [0, -0.8, -1.1], [0, -0.6, -1.8], [0, -0.2, -2.2]], 0.2, 0.03, 9, 24), skin)
      .add(cone(0.08, 0.35, 5), bone, { p: [0, -0.1, -2.3], r: [-1.2, 0, 0] }),
  );
}

// -------------------------------------------------------------- Vorlagen
const RIM: Record<EnemyType, [number, number]> = {
  grunt: [0xb08ae8, 0.28],
  runner: [0xff8a5a, 0.28],
  brute: [0xffa860, 0.25],
  shooter: [0x7fe8ff, 0.35],
  boss: [0xff6a3a, 0.3],
  tick: [0xffa04a, 0.32],
  mimic: [0xffe08a, 0.3],
  sniper: [0xff5a6a, 0.32],
  slime: [0xb8ff8a, 0.45],
  chain: [0xff8a4a, 0.28],
  worm: [0xff5a70, 0.24],
  drummer: [0xffa060, 0.28],
  eye: [0xd0a0ff, 0.35],
  shepherd: [0x8affe8, 0.38],
  goblin: [0xffe070, 0.32],
  wraith: [0x8affe8, 0.6],
  // Modelle kommen aus boss/models.ts
  spiegelbild: [0xd050ff, 0.4],
  anker: [0x6ab8ff, 0.4],
};

function getTemplate(type: EnemyType): Template {
  let tpl = templates.get(type);
  if (tpl) return tpl;
  const [rim, rimS] = RIM[type];
  const mat = makeCharMaterial(rim, rimS * 2.2, THREE.FrontSide, 0.5);
  const shadow = type === 'brute' || type === 'boss' || type === 'drummer' || type === 'worm' || type === 'eye';
  const R = new Rig(mat, shadow);
  const root = new THREE.Group();
  const own: THREE.Material[] = [];
  const cc = CORE_COLOR[type];
  const glow = cc ? new THREE.MeshStandardMaterial({ color: cc[0], emissive: cc[1], emissiveIntensity: cc[2], roughness: 0.35, metalness: 0.1 }) : null;
  if (glow) own.push(glow);
  if (type === 'grunt' || type === 'wraith') buildGrunt(R, root);
  else if (type === 'tick') buildTick(R, root, glow!);
  else if (type === 'mimic') buildMimic(R, root, glow!);
  else if (type === 'sniper') buildSniper(R, root, glow!);
  else if (type === 'slime') {
    const gel = new GelMaterial();
    own.push(gel);
    buildSlime(R, root, glow!, gel);
  }
  else if (type === 'chain') buildChain(R, root);
  else if (type === 'worm') buildWorm(R, root, glow!);
  else if (type === 'drummer') buildDrummer(R, root, glow!);
  else if (type === 'eye') buildEye(R, root, glow!);
  else if (type === 'shepherd') buildShepherd(R, root, glow!);
  else if (type === 'goblin') buildGoblin(R, root, glow!);
  else if (type === 'runner') buildRunner(R, root);
  else if (type === 'brute') buildBrute(R, root);
  else if (type === 'shooter') {
    const orbMat = new THREE.MeshStandardMaterial({ color: 0x4fb8d0, emissive: 0x3ad8ff, emissiveIntensity: 0.9, roughness: 0.2, metalness: 0.1 });
    own.push(orbMat);
    buildShooter(R, root, orbMat);
  } else {
    const coreMat = new THREE.MeshStandardMaterial({ color: 0x3a1a14, emissive: 0xff4a1a, emissiveIntensity: 1.6, roughness: 0.5 });
    own.push(coreMat);
    buildBoss(R, root, coreMat);
  }
  // Geometrien werden zwischen allen Gegnern geteilt und nie einzeln entsorgt
  root.traverse((o) => {
    o.userData.shared = true;
  });
  tpl = { root, mat, own, rim };
  templates.set(type, tpl);
  return tpl;
}

export interface EnemyModel {
  parts: CharParts;
  body: THREE.MeshStandardMaterial;
  owned: THREE.Material[];
}

/**
 * Dauerhafte Materialien für abgetrennte Körperteile: die eigenen Materialien
 * eines Gegners werden beim Tod entsorgt, die der Vorlage bleiben.
 */
export function gibMaterials(type: EnemyType): { body: THREE.Material; glow: THREE.Material } {
  const tpl = getTemplate(type);
  return { body: tpl.mat, glow: tpl.own[0] ?? tpl.mat };
}

/** Erzeugt eine Gegnerfigur (geteilte Geometrie, eigene Materialien). */
export function createEnemyModel(type: EnemyType): EnemyModel {
  const tpl = getTemplate(type);
  const visual = tpl.root.clone(true);
  const [rim, rimS] = RIM[type];
  const body = makeCharMaterial(rim, rimS * 2.2, THREE.FrontSide, 0.5);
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
    cape: g('cape'),
    spin: g('spin'),
    orb: visual.getObjectByName('orb') as THREE.Mesh | undefined,
    core: visual.getObjectByName('core') as THREE.Mesh | undefined,
  };
  return { parts, body, owned };
}
