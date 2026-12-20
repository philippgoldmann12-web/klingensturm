import * as THREE from 'three';
import { box, cone, cyl, deform, ell, folds, inside, Kit, lathe, limb, Rig, rock, sphere, torus, tube, type Surf, type V3 } from './models';
import { fbm } from './noise';

/**
 * Modelle der zehn neuen Gegner. Jedes Modell benutzt die gleichen
 * Gelenknamen wie die alten Gegner (torso, head, armL …), damit Treffer-
 * reaktionen, Leichen und Zerlegen ohne Sonderfälle funktionieren.
 * `core` ist jeweils ein eigenes Leuchtmaterial, das die KI animiert.
 */

const PI = Math.PI;
const TAU = PI * 2;

function put(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  parent.add(m);
  return m;
}

function core(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, p: [number, number, number] = [0, 0, 0]): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = 'core';
  m.position.set(...p);
  parent.add(m);
  return m;
}

// ----------------------------------------------------------- Pulverzecke
export function buildTick(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const shell: Surf = { c: 0x2a2220, r: 0.45, m: 0.55, v: 0.2 };
  const band: Surf = { c: 0x4a3a30, r: 0.35, m: 0.8 };
  const chitin: Surf = { c: 0x5a2e1a, r: 0.5, v: 0.25 };
  const leg: Surf = { c: 0x2e1c14, r: 0.55 };
  const eye: Surf = { c: 0xffe14a, r: 0.3, e: 4, v: 0 };
  const fuse: Surf = { c: 0xc8b48a, r: 0.9 };

  const torso = R.joint(root, 'torso', [0, 0.42, 0]);
  // glühender Pulversack, von Eisenbändern gehalten
  core(torso, new THREE.SphereGeometry(0.4, 18, 14).scale(1, 0.85, 1.15), coreMat, [0, 0.1, -0.12]);
  const tk = new Kit()
    .add(ell(0.2, 0.17, 0.22), chitin, { p: [0, 0.02, 0.32] })
    .addMirrored(() => sphere(0.045, 8, 6), eye, { p: [0.08, 0.08, 0.5] })
    .addMirrored(() => tube([[0.06, -0.02, 0.48], [0.1, -0.06, 0.6], [0.04, -0.1, 0.66]], 0.03, 0.005, 5, 8), chitin, {})
    .add(tube([[0, 0.44, -0.12], [0.04, 0.56, -0.18], [-0.02, 0.66, -0.26]], 0.025, 0.018, 5, 8), fuse);
  for (let i = 0; i < 4; i++) {
    const z = -0.42 + i * 0.22;
    const r = 0.36 * Math.sqrt(Math.max(0.15, 1 - ((z + 0.12) / 0.48) ** 2));
    tk.add(torus(r + 0.03, 0.035, 5, 22), band, { p: [0, 0.1, z], s: [1, 0.85, 1] });
  }
  tk.add(ell(0.3, 0.12, 0.4), shell, { p: [0, 0.38, -0.1] });
  for (let i = 0; i < 5; i++) tk.add(cone(0.035, 0.12, 5), shell, { p: [0, 0.46, -0.38 + i * 0.13], r: [-0.3, 0, 0] });
  R.mesh(torso, tk);

  // drei Beinpaare je Seite in einem Gelenk
  for (const side of [-1, 1]) {
    const lg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.18, 0.4, 0]);
    const k = new Kit();
    for (let i = 0; i < 3; i++) {
      const z = 0.25 - i * 0.25;
      k.add(tube([[0, 0, z], [side * 0.35, 0.18, z + 0.05], [side * 0.55, -0.38, z + 0.1]], 0.035, 0.012, 5, 10), leg);
    }
    put(lg, k.build(), R.mat, R.shadow);
  }
}

// ------------------------------------------------------------ Gierschlund
export function buildMimic(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const rockS: Surf = { c: 0x4a3c2e, r: 0.85, v: 0.3 };
  const gold: Surf = { c: 0xc9a24a, r: 0.3, m: 0.85 };
  const crystal: Surf = { c: 0xffd36e, r: 0.15, e: 1.6, v: 0 };
  const tooth: Surf = { c: 0xf0e6c8, r: 0.35 };
  const flesh: Surf = { c: 0x5a1a24, r: 0.5 };
  const eye: Surf = { c: 0xff3a2a, r: 0.3, e: 4, v: 0 };

  // Unterkiefer
  const base = new Kit()
    .add(box(1.25, 0.42, 1.05, 0.12), rockS, { p: [0, 0.58, 0] })
    .add(box(1.05, 0.08, 0.85, 0.04), flesh, { p: [0, 0.8, 0.02] })
    .add(torus(0.6, 0.04, 5, 24), gold, { p: [0, 0.58, 0], r: [PI / 2, 0, 0], s: [1.05, 0.9, 1] });
  for (let i = 0; i < 7; i++) base.add(cone(0.05, 0.16, 5), tooth, { p: [-0.48 + i * 0.16, 0.86, 0.48] });
  for (let i = 0; i < 5; i++) base.add(cone(0.045, 0.14, 5), tooth, { p: [0.56, 0.86, 0.36 - i * 0.18] });
  for (let i = 0; i < 5; i++) base.add(cone(0.045, 0.14, 5), tooth, { p: [-0.56, 0.86, 0.36 - i * 0.18] });
  R.mesh(root, base);

  // Oberkiefer (Scharnier hinten) – Kristalle obendrauf, der Köder
  const jaw = R.joint(root, 'head', [0, 0.8, -0.5]);
  const jk = new Kit()
    .add(box(1.25, 0.4, 1.05, 0.12), rockS, { p: [0, 0.2, 0.5] })
    .add(torus(0.6, 0.04, 5, 24), gold, { p: [0, 0.18, 0.5], r: [PI / 2, 0, 0], s: [1.05, 0.9, 1] })
    .addMirrored(() => sphere(0.07, 10, 8), eye, { p: [0.3, 0.32, 1.0] });
  for (let i = 0; i < 7; i++) jk.add(cone(0.05, 0.16, 5), tooth, { p: [-0.48 + i * 0.16, -0.06, 0.98], r: [PI, 0, 0] });
  const crystals: [number, number, number, number][] = [
    [0, 0.55, 0.45, 0.28],
    [0.32, 0.5, 0.6, 0.2],
    [-0.3, 0.5, 0.3, 0.22],
    [0.15, 0.48, 0.15, 0.16],
    [-0.12, 0.47, 0.75, 0.17],
    [0.38, 0.44, 0.2, 0.13],
  ];
  for (const [x, y, z, s] of crystals) jk.add(new THREE.OctahedronGeometry(s, 0), crystal, { p: [x, y, z], r: [Math.random(), Math.random(), 0], s: [0.7, 1.5, 0.7] });
  R.mesh(jaw, jk);

  // leuchtender Schlund
  core(root, new THREE.SphereGeometry(0.3, 14, 10).scale(1.4, 0.5, 1), coreMat, [0, 0.82, 0.05]);

  // Zunge
  const tongue = R.joint(root, 'tail', [0, 0.82, 0.25]);
  R.mesh(tongue, new Kit().add(tube([[0, 0, 0], [0, 0.02, 0.3], [0, -0.05, 0.55], [0, -0.15, 0.7]], 0.09, 0.03, 7, 12), { c: 0xb23a4a, r: 0.4 }));

  // vier Stummelbeine
  const lk = new Kit().add(limb(0.12, 0.09, 0.42), rockS).add(cone(0.05, 0.14, 5), tooth, { p: [0, -0.44, 0.08], r: [PI / 2 + 0.3, 0, 0] });
  const lg = lk.build();
  const legs: [string, number, number][] = [
    ['legL', -0.5, 0.32],
    ['legR', 0.5, 0.32],
    ['shinL', -0.5, -0.32],
    ['shinR', 0.5, -0.32],
  ];
  for (const [n, x, z] of legs) put(R.joint(root, n, [x, 0.45, z]), lg, R.mat, R.shadow);
}

// ----------------------------------------------------------- Lichtschütze
export function buildSniper(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const robe: Surf = { c: 0x2a1418, r: 0.9, v: 0.15 };
  const robeD: Surf = { c: 0x140a0c, r: 0.95 };
  const brass: Surf = { c: 0xb08a4a, r: 0.3, m: 0.85 };
  const steel: Surf = { c: 0x4a4a52, r: 0.35, m: 0.8 };
  const inner: Surf = { c: 0x050304, r: 1, v: 0 };
  const red: Surf = { c: 0xff3344, r: 0.3, e: 3, v: 0 };

  const bk = new Kit()
    .add(folds(lathe([[0, 0.04], [0.42, 0.02], [0.36, 0.4], [0.26, 0.9], [0.2, 1.4], [0.26, 1.62], [0.16, 1.78], [0, 1.8]], 36), 6, 0.12, 0, 1.4), robe)
    .add(torus(0.2, 0.03, 5, 20), brass, { p: [0, 1.15, 0], r: [PI / 2, 0, 0] })
    .add(box(0.08, 0.7, 0.02, 0.008), red, { p: [0, 0.8, 0.3], r: [-0.18, 0, 0] });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    bk.add(cone(0.05, 0.14 + (i % 3) * 0.05, 4), robeD, { p: [Math.sin(a) * 0.4, 0.08, Math.cos(a) * 0.4], r: [PI, 0, 0] });
  }
  R.mesh(root, bk);

  // Kopf: Kapuze mit einem einzigen großen Linsenauge
  const head = R.joint(root, 'head', [0, 1.92, 0.02]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.24, 0.27, 0.26), robe, { p: [0, 0.1, -0.03] })
      .add(tube([[0, 0.3, -0.12], [0, 0.42, -0.32], [0, 0.34, -0.5]], 0.11, 0.0, 8, 10), robe)
      .add(ell(0.17, 0.19, 0.08), inner, { p: [0, 0.1, 0.17] })
      .add(cyl(0.13, 0.15, 0.14, 18), brass, { p: [0, 0.2, 0.22], r: [PI / 2, 0, 0] })
      .add(torus(0.14, 0.025, 6, 20), steel, { p: [0, 0.2, 0.3] }),
  );
  core(head, new THREE.SphereGeometry(0.105, 16, 12), coreMat, [0, 0.2, 0.3]);
  const spin = R.joint(head, 'spin', [0, 0.2, 0.31]);
  const blades = new Kit();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    blades.add(box(0.03, 0.09, 0.012, 0.004), brass, { p: [Math.sin(a) * 0.18, Math.cos(a) * 0.18, 0], r: [0, 0, -a] });
  }
  R.mesh(spin, blades);

  // Arme mit langem Strahlgewehr (rechts)
  const sleeve = new Kit()
    .add(lathe([[0.12, -0.5], [0.1, -0.35], [0.07, -0.1], [0.06, 0.02], [0, 0.05]], 12), robe)
    .add(ell(0.05, 0.07, 0.05), { c: 0x8a7a70, r: 0.6 }, { p: [0, -0.55, 0.02] })
    .build();
  for (const side of [-1, 1]) {
    const arm = R.joint(root, side < 0 ? 'armL' : 'armR', [side * 0.26, 1.6, 0.02], [0, 0, -side * 0.15]);
    put(arm, sleeve, R.mat, R.shadow);
    if (side > 0) {
      const gun = new Kit()
        .add(cyl(0.045, 0.045, 1.5, 10), steel, { p: [0, -1.05, 0] })
        .add(cyl(0.08, 0.06, 0.35, 10), brass, { p: [0, -0.55, 0] })
        .add(box(0.12, 0.22, 0.2, 0.03), steel, { p: [0, -0.38, -0.08] })
        .add(torus(0.07, 0.02, 5, 14), brass, { p: [0, -1.65, 0], r: [PI / 2, 0, 0] })
        .add(sphere(0.05, 8, 6), red, { p: [0, -1.82, 0] });
      R.mesh(arm, gun);
    }
  }
}

// ---------------------------------------------------------- Gallertmutter
/**
 * Durchsichtige Gallerte: am Rand dicht und leuchtend, in der Mitte klar, damit
 * man sieht, was sie verschluckt hat. Eigene Klasse, weil `clone()` sonst den
 * Shader-Eingriff verliert.
 */
export class GelMaterial extends THREE.MeshStandardMaterial {
  constructor() {
    super({ color: 0x3fbf2e, roughness: 0.06, metalness: 0.05, transparent: true, depthWrite: false });
  }

  override onBeforeCompile(sh: THREE.WebGLProgramParametersWithUniforms): void {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
      {
        float f = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
        totalEmissiveRadiance += vec3(0.035, 0.13, 0.018) + vec3(0.35, 1.0, 0.2) * pow(f, 2.6) * 0.85;
        diffuseColor.a = mix(0.34, 0.94, pow(f, 1.35));
      }`,
    );
  }

  override customProgramCacheKey(): string {
    return 'gel-v1';
  }
}

export function buildSlime(R: Rig, root: THREE.Group, coreMat: THREE.Material, gelMat: THREE.Material): void {
  const gelD: Surf = { c: 0x2e7a24, r: 0.15 };
  const white: Surf = { c: 0xf4f4ea, r: 0.2, e: 0.25 };
  const black: Surf = { c: 0x050805, r: 0.1, v: 0 };
  const bone: Surf = { c: 0xe4d8b4, r: 0.45, e: 0.12 };
  const steel: Surf = { c: 0x9aa0a8, r: 0.3, m: 0.85 };
  const gold: Surf = { c: 0xe0b048, r: 0.25, m: 0.9, e: 0.15 };
  const grip: Surf = { c: 0x3a2014, r: 0.8 };

  const torso = R.joint(root, 'torso', [0, 0, 0]);

  // Verschlucktes: Heldenschwert, Schädel, Rippen, Münzen – der Kern glüht
  const sword = new Kit()
    .add(box(0.09, 1.15, 0.025, 0.01), steel, { p: [0, -0.2, 0] })
    .add(cone(0.05, 0.16, 4), steel, { p: [0, -0.84, 0], r: [PI, 0, 0], s: [1, 1, 0.3] })
    .add(box(0.38, 0.07, 0.08, 0.02), gold, { p: [0, 0.4, 0] })
    .add(cyl(0.035, 0.035, 0.27, 8), grip, { p: [0, 0.57, 0] })
    .add(sphere(0.06, 10, 8), gold, { p: [0, 0.74, 0] })
    .build();
  const sm = put(torso, sword, R.mat, false);
  sm.position.set(-0.4, 1.02, -0.22);
  sm.rotation.set(-0.25, 0.3, 0.5);
  const inner = new Kit()
    // Schädel
    .add(ell(0.19, 0.18, 0.2), bone, { p: [0.4, 0.55, 0.25], r: [0.2, 0.5, -0.3] })
    .add(box(0.17, 0.1, 0.14, 0.03), bone, { p: [0.45, 0.39, 0.33], r: [0.2, 0.5, -0.3] })
    .add(sphere(0.05, 8, 6), black, { p: [0.43, 0.57, 0.43] })
    .add(sphere(0.05, 8, 6), black, { p: [0.56, 0.54, 0.34] })
    // Knochen
    .add(cyl(0.04, 0.04, 0.62, 6), bone, { p: [-0.25, 0.32, 0.4], r: [0.3, 0.2, 1.3] })
    .add(sphere(0.07, 8, 6), bone, { p: [-0.55, 0.41, 0.4] })
    .add(sphere(0.07, 8, 6), bone, { p: [0.05, 0.24, 0.4] });
  for (let i = 0; i < 3; i++) inner.add(torus(0.2, 0.022, 4, 12, PI * 1.2), bone, { p: [0.15, 0.42 + i * 0.12, -0.45], r: [0.2, 0.4, -0.3] });
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    inner.add(cyl(0.08, 0.08, 0.025, 10), gold, { p: [Math.sin(a) * 0.5, 0.18 + (i % 3) * 0.09, Math.cos(a) * 0.45], r: [a, 0, a * 0.7] });
  }
  R.mesh(torso, inner);

  // Kern und Gasblasen
  const nucleus = new Kit().add(new THREE.IcosahedronGeometry(0.24, 1), { c: 0xd8ffb0, r: 0.3 }, { p: [0, 0.72, -0.05] });
  const spots: [number, number, number, number][] = [
    [0.55, 0.95, 0.2, 0.07],
    [-0.6, 0.7, 0.15, 0.05],
    [0.15, 1.18, -0.2, 0.08],
    [-0.3, 1.05, 0.35, 0.045],
    [0.6, 0.5, -0.3, 0.055],
    [-0.55, 0.35, -0.3, 0.04],
  ];
  for (const [x, y, z, r] of spots) nucleus.add(sphere(r, 8, 6), { c: 0xb8ff8a, r: 0.2 }, { p: [x, y, z] });
  core(torso, nucleus.build(), coreMat);

  // Gallerthülle: klumpig, mit zerlaufendem Fuß
  const body = lathe([[0, 0.02], [0.85, 0.02], [1.02, 0.22], [1.0, 0.68], [0.84, 1.08], [0.52, 1.38], [0, 1.5]], 40);
  deform(body, (v) => {
    const a = Math.atan2(v.x, v.z);
    const lump = 1 + (fbm(Math.sin(a) * 2.2 + 3, v.y * 2.4 + Math.cos(a) * 2.2, 2, 4) - 0.5) * 0.2;
    const drip = v.y < 0.2 ? 1 + Math.max(0, Math.sin(a * 6 + 0.7)) * 0.2 : 1;
    v.x *= lump * drip;
    v.z *= lump * drip;
    v.y *= 1 + (lump - 1) * 0.6;
  });
  put(torso, new Kit().add(body, gelD).build(), gelMat, false).renderOrder = 2;
  const blobs = new Kit();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.4;
    const r = 1.14 + (i % 3) * 0.08;
    blobs.add(ell(0.17 + (i % 2) * 0.06, 0.07, 0.15), gelD, { p: [Math.sin(a) * r, 0.05, Math.cos(a) * r] });
  }
  put(torso, blobs.build(), gelMat, false).renderOrder = 2;

  const head = R.joint(torso, 'head', [0, 0.95, 0.68]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.21, 0.25, 0.13), white, { p: [0.27, 0.07, 0.13] })
      .add(ell(0.15, 0.17, 0.11), white, { p: [-0.26, 0.0, 0.13] })
      .add(ell(0.085, 0.11, 0.06), black, { p: [0.25, 0.05, 0.24] })
      .add(ell(0.065, 0.08, 0.05), black, { p: [-0.24, -0.01, 0.23] })
      // schiefes, hungriges Maul
      .add(ell(0.34, 0.11, 0.08), black, { p: [0, -0.34, 0.22], r: [0, 0, 0.09] })
      .add(cone(0.045, 0.13, 5), bone, { p: [-0.17, -0.28, 0.28], r: [PI, 0, 0] })
      .add(cone(0.035, 0.1, 5), bone, { p: [0.1, -0.26, 0.29], r: [PI, 0, 0] })
      .add(cone(0.04, 0.11, 5), bone, { p: [0.2, -0.39, 0.27] }),
  );
}

// ------------------------------------------------------------ Kettenbrüder
export function buildChain(R: Rig, root: THREE.Group): void {
  const skin: Surf = { c: 0x715048, r: 0.62, v: 0.28 };
  const skinD: Surf = { c: 0x4a302c, r: 0.65 };
  const iron: Surf = { c: 0x3a3a40, r: 0.38, m: 0.8, v: 0.15 };
  const rust: Surf = { c: 0x6a4a34, r: 0.5, m: 0.5 };
  const leather: Surf = { c: 0x3a2618, r: 0.7 };
  const glow: Surf = { c: 0xff6a2a, r: 0.3, e: 4, v: 0 };

  const torso = R.joint(root, 'torso', [0, 1.08, 0], [0.22, 0, 0]);
  const tk = new Kit()
    .add(lathe([[0, -0.05], [0.3, 0], [0.36, 0.2], [0.44, 0.48], [0.46, 0.68], [0.36, 0.84], [0.16, 0.92], [0, 0.94]], 20), skin, { s: [1, 1, 0.78] })
    // Brustgurte mit Eisenring, an dem die Kette zerrt
    .add(torus(0.13, 0.04, 7, 18), iron, { p: [0, 0.34, 0.37], r: [-0.1, 0, 0] })
    .add(box(0.07, 0.62, 0.04, 0.012), leather, { p: [-0.18, 0.58, 0.31], r: [-0.12, 0, 0.62] })
    .add(box(0.07, 0.62, 0.04, 0.012), leather, { p: [0.18, 0.58, 0.31], r: [-0.12, 0, -0.62] })
    .add(box(0.07, 0.4, 0.04, 0.012), leather, { p: [0, 0.12, 0.34], r: [-0.08, 0, 0] })
    .add(torus(0.42, 0.05, 6, 24), iron, { p: [0, 0.03, 0], r: [PI / 2, 0, 0], s: [1, 0.8, 1] })
    .add(torus(0.22, 0.07, 6, 18), iron, { p: [0, 0.86, 0.02], r: [PI / 2, 0, 0] });
  // Kettenwickel quer über die Brust
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    tk.add(torus(0.07, 0.022, 4, 10), rust, { p: [-0.42 + t * 0.84, 0.25 + t * 0.55, 0.3 - Math.sin(t * PI) * 0.05], r: [0, i % 2 ? PI / 2 : 0, 0.6] });
  }
  tk.addMirrored(() => ell(0.24, 0.16, 0.22), iron, { p: [0.42, 0.78, 0], r: [0, 0, 0.4] });
  // zerrissener Lendenschurz aus einzelnen Lederbahnen
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU;
    const len = 0.3 + ((i * 7) % 5) * 0.055;
    tk.add(box(0.17, len, 0.035, 0.012), i % 3 ? leather : rust, { p: [Math.sin(a) * 0.33, -len / 2 + 0.02, Math.cos(a) * 0.27], r: [-Math.cos(a) * 0.14, a, 0] });
  }
  R.mesh(torso, tk);

  const head = R.joint(torso, 'head', [0, 0.92, 0.05], [-0.22, 0, 0]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.2, 0.22, 0.21), skinD, { p: [0, 0.14, 0] })
      // eiserne Kerkermaske mit glühenden Schlitzen
      .add(cyl(0.22, 0.21, 0.34, 14), iron, { p: [0, 0.16, 0.02] })
      .add(box(0.3, 0.035, 0.05, 0.01), glow, { p: [0, 0.2, 0.21] })
      .add(box(0.035, 0.16, 0.05, 0.01), iron, { p: [0, 0.12, 0.22] })
      .add(torus(0.22, 0.025, 5, 16), rust, { p: [0, 0.32, 0.02], r: [PI / 2, 0, 0] })
      .add(cone(0.05, 0.16, 6), iron, { p: [0, 0.4, 0.02] }),
  );

  const upper = new Kit().add(limb(0.12, 0.1, 0.42), skin).add(ell(0.13, 0.16, 0.12), skin, { p: [0, -0.15, 0.02] }).build();
  const fore = new Kit()
    .add(limb(0.11, 0.1, 0.38), skin)
    .add(cyl(0.14, 0.14, 0.16, 12), iron, { p: [0, -0.3, 0] })
    .add(torus(0.15, 0.025, 5, 14), rust, { p: [0, -0.24, 0], r: [PI / 2, 0, 0] })
    .add(ell(0.1, 0.09, 0.11), skinD, { p: [0, -0.46, 0.02] })
    .build();
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.5, 0.74, 0.02]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.42, 0]);
    put(f, fore, R.mat, R.shadow);
  }
  const thigh = new Kit().add(limb(0.14, 0.11, 0.46), leather).build();
  const shin = new Kit().add(limb(0.11, 0.09, 0.44), skin).add(box(0.16, 0.09, 0.28, 0.03), iron, { p: [0, -0.47, 0.06] }).add(torus(0.12, 0.03, 5, 12), rust, { p: [0, -0.36, 0], r: [PI / 2, 0, 0] }).build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.2, 1.0, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -0.46, 0]);
    put(s, shin, R.mat, R.shadow);
  }
}

// --------------------------------------------------------------- Grabwurm
/** Ruheneigung je Segment: unten zurückgelehnt, oben nach vorn gebeugt (Kobra) */
export const WORM_REST = [-0.2, -0.18, -0.08, 0.06, 0.2, 0.3, 0.32];

export function buildWorm(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const hide: Surf = { c: 0x4a1e26, r: 0.5, v: 0.35 };
  const hideD: Surf = { c: 0x240e14, r: 0.6, v: 0.25 };
  const plate: Surf = { c: 0x17121a, r: 0.3, m: 0.5, v: 0.3 };
  const belly: Surf = { c: 0x9a6a58, r: 0.55, v: 0.25 };
  const tooth: Surf = { c: 0xf0e4c4, r: 0.3, e: 0.15 };
  const inner: Surf = { c: 0x2a0408, r: 0.6, v: 0 };
  const eye: Surf = { c: 0xff5030, r: 0.2, e: 5, v: 0 };
  const soil: Surf = { c: 0x30251c, r: 1, v: 0.35 };

  // aufgeworfene Erde am Loch
  const dirt = new Kit();
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU;
    const r = 0.78 + (i % 3) * 0.12;
    dirt.add(rock(0.17 + (i % 4) * 0.045, i + 3, 0.4), soil, { p: [Math.sin(a) * r, 0.07, Math.cos(a) * r], r: [i, i * 2.1, 0] });
  }
  R.mesh(root, dirt);

  let parent: THREE.Object3D = root;
  let glowUsed = false;
  for (let i = 0; i < 7; i++) {
    const name = i === 0 ? 'torso' : `seg${i}`;
    const seg = R.joint(parent, name, [0, i === 0 ? 0.02 : 0.31, 0], [WORM_REST[i], 0, 0]);
    const r = 0.58 - i * 0.033;
    const k = new Kit()
      .add(lathe([[0, -0.08], [r * 0.82, -0.05], [r, 0.08], [r * 1.02, 0.2], [r * 0.84, 0.36], [0, 0.4]], 22), hide)
      .add(torus(r * 0.93, 0.045, 5, 26), hideD, { p: [0, 0.01, 0], r: [PI / 2, 0, 0] })
      // Rückenpanzer (hintere Hälfte)
      .add(new THREE.SphereGeometry(r * 1.11, 18, 8, PI + 0.2, PI - 0.4, PI * 0.24, PI * 0.42), plate, { p: [0, 0.13, -0.015], s: [1, 0.78, 1] })
      .add(cone(0.085, 0.4, 6), plate, { p: [0, 0.3, -r * 1.12], r: [-1.0, 0, 0] })
      .add(cone(0.05, 0.22, 5), tooth, { p: [r * 0.62, 0.24, -r * 0.86], r: [-0.9, 0, -0.7] })
      .add(cone(0.05, 0.22, 5), tooth, { p: [-r * 0.62, 0.24, -r * 0.86], r: [-0.9, 0, 0.7] })
      // Grabborsten
      .addMirrored(() => tube([[r * 0.88, 0.14, 0.04], [r * 1.28, 0.1, 0.1], [r * 1.36, -0.14, 0.2]], 0.052, 0.006, 5, 8), hideD, {})
      // Bauchschilde
      .add(ell(r * 0.64, 0.14, r * 0.2), belly, { p: [0, 0.15, r * 0.88] });
    R.mesh(seg, k);
    if (i >= 1 && i <= 5) {
      const g = new Kit().add(ell(r * 0.34, 0.035, 0.05), { c: 0xffb070, r: 0.4 }, { p: [0, 0.0, r * 0.97] }).build();
      const m = put(seg, g, coreMat, false);
      if (!glowUsed) {
        m.name = 'core';
        glowUsed = true;
      }
    }
    parent = seg;
  }

  // Kopf: Schädelpanzer, Schlund, vier Fangkiefer
  const head = R.joint(parent, 'head', [0, 0.34, 0], [-0.1, 0, 0]);
  const hk = new Kit()
    .add(lathe([[0, -0.12], [0.34, -0.08], [0.48, 0.12], [0.5, 0.3], [0.42, 0.5], [0.22, 0.6], [0, 0.62]], 24), hide, { p: [0, 0, 0.02] })
    .add(new THREE.SphereGeometry(0.56, 20, 10, PI - 0.15, PI + 0.3, 0, PI * 0.62), plate, { p: [0, 0.14, -0.02] })
    .add(cyl(0.4, 0.34, 0.2, 22), hideD, { p: [0, 0.18, 0.4], r: [PI / 2, 0, 0] })
    .add(cyl(0.33, 0.33, 0.03, 22), inner, { p: [0, 0.18, 0.51], r: [PI / 2, 0, 0] });
  for (let i = 0; i < 3; i++) {
    hk.add(cone(0.08, 0.36 - i * 0.06, 6), plate, { p: [0, 0.68 - i * 0.07, -0.02 - i * 0.2], r: [-0.45 - i * 0.3, 0, 0] });
  }
  // Augenreihe
  for (let i = 0; i < 3; i++) {
    hk.addMirrored(() => sphere(0.052 - i * 0.01, 8, 6), eye, { p: [0.19 + i * 0.1, 0.57 - i * 0.085, 0.3 - i * 0.08] });
  }
  R.mesh(head, hk);
  // Glut tief im Rachen
  put(head, new Kit().add(sphere(0.14, 12, 8), { c: 0xffb070, r: 0.4 }, { p: [0, 0.18, 0.49] }).build(), coreMat, false);

  // rotierender Zahnkranz im Schlund
  const spin = R.joint(head, 'spin', [0, 0.18, 0.54], [PI / 2, 0, 0]);
  const teeth = new Kit();
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * TAU;
    teeth.add(cone(0.04, 0.17, 5), tooth, { p: [Math.sin(a) * 0.27, 0, Math.cos(a) * 0.27], r: [0, a, PI / 2] });
  }
  R.mesh(spin, teeth);

  // Kiefer klappen wie Blütenblätter auf
  for (let j = 0; j < 4; j++) {
    const a = PI / 4 + (j * PI) / 2;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const jaw = R.joint(head, `jaw${j}`, [ux * 0.34, 0.18 + uy * 0.34, 0.46]);
    const pts: V3[] = [
      [0, 0, 0],
      [ux * 0.16, uy * 0.16, 0.24],
      [ux * 0.08, uy * 0.08, 0.5],
      [-ux * 0.16, -uy * 0.16, 0.66],
    ];
    const jk = new Kit().add(tube(pts, 0.17, 0.018, 7, 14), plate);
    for (let t = 0; t < 3; t++) {
      const off = [0.1, 0.02, -0.01][t];
      jk.add(cone(0.035, 0.13, 5), tooth, { p: [ux * (off - 0.13), uy * (off - 0.13), 0.16 + t * 0.15], r: [uy * 1.35, -ux * 1.35, 0] });
    }
    R.mesh(jaw, jk);
  }
}

// --------------------------------------------------------- Kriegstrommler
export function buildDrummer(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const skin: Surf = { c: 0x7a4a3a, r: 0.65, v: 0.2 };
  const skinD: Surf = { c: 0x4a2a22, r: 0.7 };
  const fur: Surf = { c: 0x3a2a1e, r: 1, v: 0.35 };
  const wood: Surf = { c: 0x5a3a22, r: 0.7 };
  const hide: Surf = { c: 0xd8c4a0, r: 0.6 };
  const bone: Surf = { c: 0xe0d4b4, r: 0.45 };
  const iron: Surf = { c: 0x4a4440, r: 0.4, m: 0.75 };
  const war: Surf = { c: 0xb02a1a, r: 0.6 };
  const eye: Surf = { c: 0xffa040, r: 0.3, e: 4, v: 0 };

  const torso = R.joint(root, 'torso', [0, 1.22, 0], [0.1, 0, 0]);
  const tk = new Kit()
    .add(lathe([[0, -0.1], [0.5, -0.05], [0.62, 0.22], [0.6, 0.55], [0.55, 0.8], [0.32, 0.98], [0, 1.0]], 22), skin, { s: [1.05, 1, 0.88] })
    .add(ell(0.55, 0.45, 0.5), skin, { p: [0, 0.2, 0.08] })
    .add(ell(0.5, 0.2, 0.42), fur, { p: [0, 0.92, -0.05] })
    .add(torus(0.58, 0.05, 6, 26), war, { p: [0, 0.35, 0], r: [PI / 2, 0.7, 0], s: [1, 0.85, 1] })
    .add(torus(0.5, 0.06, 6, 26), iron, { p: [0, -0.05, 0], r: [PI / 2, 0, 0], s: [1, 0.85, 1] });
  // Kriegsbemalung
  for (let i = 0; i < 3; i++) tk.add(box(0.06, 0.32, 0.02, 0.01), war, { p: [-0.18 + i * 0.18, 0.55, 0.47], r: [-0.25, 0, 0] });
  // die Trommel vor dem Bauch
  tk.add(cyl(0.48, 0.48, 0.42, 20), wood, { p: [0, -0.05, 0.62], r: [0.5, 0, 0] });
  tk.add(torus(0.48, 0.04, 6, 24), iron, { p: [0, 0.14, 0.72], r: [PI / 2 + 0.5, 0, 0] });
  tk.add(torus(0.48, 0.04, 6, 24), iron, { p: [0, -0.24, 0.52], r: [PI / 2 + 0.5, 0, 0] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    tk.add(cyl(0.012, 0.012, 0.42, 4), hide, { p: [Math.sin(a) * 0.47, -0.05 + Math.cos(a) * 0.47 * 0.48, 0.62 + Math.cos(a) * 0.47 * -0.0], r: [0.5, 0, 0] });
  }
  R.mesh(torso, tk);
  // Trommelfell mit Glutrune (leuchtet bei jedem Schlag)
  const skinDisc = new THREE.CylinderGeometry(0.45, 0.45, 0.02, 24);
  skinDisc.rotateX(0.5);
  core(torso, skinDisc, coreMat, [0, 0.16, 0.74]);

  const head = R.joint(torso, 'head', [0, 1.0, 0.12], [-0.1, 0, 0]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.24, 0.22, 0.24), skin, { p: [0, 0.12, 0] })
      .add(box(0.36, 0.14, 0.26, 0.05), skinD, { p: [0, 0.0, 0.08] })
      .addMirrored(() => sphere(0.035, 8, 6), eye, { p: [0.08, 0.14, 0.21] })
      .addMirrored(() => cone(0.03, 0.1, 5), bone, { p: [0.08, 0.0, 0.2], r: [-0.2, 0, 0] })
      .add(ell(0.28, 0.14, 0.28), iron, { p: [0, 0.26, -0.02] })
      .addMirrored(() => tube([[0.22, 0.3, 0], [0.42, 0.42, -0.05], [0.5, 0.65, -0.12]], 0.07, 0.01, 7, 10), bone, {}),
  );

  const upper = new Kit().add(limb(0.17, 0.14, 0.52), skin).add(torus(0.17, 0.03, 5, 14), iron, { p: [0, -0.1, 0], r: [PI / 2, 0, 0] }).build();
  const club = new Kit()
    .add(limb(0.15, 0.13, 0.46), skin)
    .add(ell(0.12, 0.1, 0.13), skinD, { p: [0, -0.5, 0.02] })
    // Knochenschlägel
    .add(cyl(0.035, 0.03, 0.7, 6), bone, { p: [0, -0.55, 0.32], r: [PI / 2, 0, 0] })
    .add(sphere(0.09, 8, 6), bone, { p: [0, -0.55, 0.68] })
    .build();
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.66, 0.8, 0]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.52, 0]);
    put(f, club, R.mat, R.shadow);
  }
  const thigh = new Kit().add(limb(0.2, 0.16, 0.6), fur).build();
  const shin = new Kit().add(limb(0.16, 0.13, 0.56), skin).add(box(0.24, 0.12, 0.36, 0.04), skinD, { p: [0, -0.6, 0.07] }).build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.3, 1.18, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -0.6, 0]);
    put(s, shin, R.mat, R.shadow);
  }
}

// ------------------------------------------------------------ Schlundauge
export function buildEye(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const sclera: Surf = { c: 0xe8e0d4, r: 0.25, v: 0.1 };
  const vein: Surf = { c: 0xb0203a, r: 0.4 };
  const flesh: Surf = { c: 0x4a1a3a, r: 0.5, v: 0.25 };
  const fleshD: Surf = { c: 0x2a0a22, r: 0.6 };
  const pupil: Surf = { c: 0x050008, r: 0.1, v: 0 };
  const bone: Surf = { c: 0xcbbfae, r: 0.4 };

  const head = R.joint(root, 'head', [0, 2.4, 0]);
  const hk = new Kit().add(sphere(0.78, 28, 22), sclera);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    const b = a + 0.5;
    const p0: [number, number, number] = [Math.sin(a) * 0.42, Math.cos(a) * 0.42, 0.66];
    const p1: [number, number, number] = [Math.sin(b) * 0.66, Math.cos(b) * 0.66, 0.42];
    const p2: [number, number, number] = [Math.sin(a + 0.2) * 0.78, Math.cos(a + 0.2) * 0.78, -0.05];
    hk.add(tube([p0, p1, p2], 0.018, 0.008, 4, 10), vein);
  }
  // das Auge steckt in einem runzligen Fleischsack (hintere Hälfte)
  const sac = new THREE.SphereGeometry(0.83, 36, 24, PI - 0.3, PI + 0.6, 0, PI);
  deform(sac, (v) => {
    const n = fbm(v.x * 3.4 + 9, v.y * 3.4 + v.z * 2.1, 3, 11) - 0.5;
    const k = 1 + n * 0.22 + (v.z > 0 ? Math.sin(v.y * 13) * 0.035 : 0);
    v.multiplyScalar(k);
  });
  hk.add(sac, flesh);
  // Wulstlippen oben und unten, leicht nach vorn gezogen
  for (const [y, tilt, w] of [[0.6, 0.42, 0.62], [-0.64, -0.3, 0.52]] as [number, number, number][]) {
    hk.add(torus(w, 0.1, 8, 24, PI), flesh, { p: [0, y * 0.86, 0.3], r: [PI / 2 - tilt, 0, 0] });
  }
  // Dornenkranz
  for (let i = 0; i < 7; i++) {
    const a = -1.2 + i * 0.4;
    hk.add(tube([[Math.sin(a) * 0.72, Math.cos(a) * 0.72, -0.1], [Math.sin(a) * 1.0, Math.cos(a) * 1.0, -0.14], [Math.sin(a) * 1.14, Math.cos(a) * 1.16, 0.08]], 0.075, 0.006, 6, 8), i % 2 ? fleshD : bone);
  }
  // Sehnerv hängt hinten heraus
  hk.add(tube([[0, 0, -0.75], [0.1, -0.1, -1.1], [-0.08, -0.45, -1.25], [0.05, -0.85, -1.1]], 0.15, 0.03, 8, 16), fleshD);
  // Iris-Rand und senkrechte Raubtierpupille
  hk.add(torus(0.43, 0.035, 6, 36), fleshD, { p: [0, 0, 0.755] });
  R.mesh(head, hk);
  const slit = new Kit().add(ell(0.062, 0.27, 0.035), pupil);
  put(head, slit.build(), R.mat, false).position.set(0, 0, 0.8);
  // leuchtende Iris mit Strahlen
  const iris = new Kit().add(new THREE.RingGeometry(0.06, 0.4, 36, 1), { c: 0xffffff }, {});
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * TAU;
    iris.add(box(0.016, 0.17, 0.012, 0.004), { c: 0xffffff }, { p: [Math.sin(a) * 0.28, Math.cos(a) * 0.28, 0.008], r: [0, 0, -a] });
  }
  core(head, iris.build(), coreMat, [0, 0, 0.768]);

  // Tentakel
  const tail = R.joint(root, 'tail', [0, 1.85, 0]);
  const tk = new Kit().add(ell(0.5, 0.3, 0.5), fleshD, { p: [0, 0.1, 0] });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    const r0 = 0.35;
    tk.add(
      tube(
        [
          [Math.sin(a) * r0, 0, Math.cos(a) * r0],
          [Math.sin(a) * 0.6, -0.5, Math.cos(a) * 0.6],
          [Math.sin(a + 0.4) * 0.5, -1.05, Math.cos(a + 0.4) * 0.5],
          [Math.sin(a + 0.9) * 0.7, -1.5, Math.cos(a + 0.9) * 0.7],
        ],
        0.09,
        0.01,
        6,
        16,
      ),
      i % 2 ? flesh : fleshD,
    );
  }
  R.mesh(tail, tk);
}

// ----------------------------------------------------------- Seelenhirte
export function buildShepherd(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const robe: Surf = { c: 0x1e2a2a, r: 0.95, v: 0.2 };
  const robeD: Surf = { c: 0x0e1616, r: 1 };
  const bone: Surf = { c: 0xe4dcc4, r: 0.45, v: 0.15 };
  const wood: Surf = { c: 0x3a2e22, r: 0.8 };
  const iron: Surf = { c: 0x3a4444, r: 0.4, m: 0.7 };
  const soul: Surf = { c: 0x6affd8, r: 0.3, e: 4, v: 0 };

  const bk = new Kit()
    .add(folds(lathe([[0, 0.04], [0.46, 0.02], [0.4, 0.5], [0.3, 1.1], [0.24, 1.7], [0.3, 1.98], [0.18, 2.12], [0, 2.15]], 36), 8, 0.14, 0, 1.6), robe);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU;
    bk.add(cone(0.06, 0.22 + (i % 4) * 0.07, 4), robeD, { p: [Math.sin(a) * 0.44, 0.1, Math.cos(a) * 0.44], r: [PI, 0, 0] });
  }
  // Knochenkette mit Seelenflämmchen
  for (let i = 0; i < 7; i++) {
    const a = (i - 3) * 0.35;
    bk.add(ell(0.04, 0.05, 0.03), bone, { p: [Math.sin(a) * 0.28, 1.86 - Math.abs(a) * 0.12, Math.cos(a) * 0.24] });
  }
  bk.add(sphere(0.05, 8, 6), soul, { p: [0, 1.62, 0.28] });
  R.mesh(root, bk);

  // zerfetzter Umhang, legt sich rund um den Rücken
  const cape = R.joint(root, 'cape', [0, 2.0, -0.02]);
  const capeGeo = new THREE.CylinderGeometry(0.27, 0.66, 1.75, 28, 12, true, PI * 0.56, PI * 0.88);
  capeGeo.translate(0, -0.875, -0.04);
  deform(capeGeo, (v) => {
    const t = -v.y / 1.75;
    const a = Math.atan2(v.x, v.z);
    const k = 1 + Math.sin(a * 11) * 0.09 * t;
    v.x *= k;
    v.z *= k;
    if (t > 0.72) v.y += (fbm(a * 5 + 1, 4.4, 2, 5) - 0.42) * 0.75;
  });
  const lining = inside(capeGeo.clone());
  R.mesh(cape, new Kit().add(capeGeo, robeD).add(lining, robeD));
  R.mesh(cape, new Kit().add(torus(0.25, 0.075, 7, 22), robe, { p: [0, -0.02, -0.03], r: [PI / 2 - 0.15, 0, 0] }));

  // Hirschschädel mit Geweih
  const head = R.joint(root, 'head', [0, 2.2, 0.05]);
  const hk = new Kit()
    .add(ell(0.15, 0.17, 0.2), bone, { p: [0, 0.08, 0] })
    .add(ell(0.08, 0.08, 0.2), bone, { p: [0, 0.0, 0.2] })
    .addMirrored(() => sphere(0.04, 8, 6), soul, { p: [0.065, 0.1, 0.14] })
    .add(ell(0.22, 0.2, 0.18), robeD, { p: [0, 0.02, -0.12] });
  for (const side of [-1, 1]) {
    hk.add(tube([[side * 0.1, 0.18, -0.02], [side * 0.3, 0.42, -0.08], [side * 0.42, 0.75, -0.12], [side * 0.36, 1.0, -0.2]], 0.035, 0.012, 5, 12), bone);
    hk.add(tube([[side * 0.3, 0.45, -0.08], [side * 0.5, 0.55, 0.05], [side * 0.6, 0.7, 0.08]], 0.025, 0.01, 5, 8), bone);
    hk.add(tube([[side * 0.4, 0.72, -0.12], [side * 0.6, 0.85, -0.18], [side * 0.68, 1.0, -0.16]], 0.022, 0.008, 5, 8), bone);
  }
  R.mesh(head, hk);

  const sleeve = new Kit()
    .add(lathe([[0.13, -0.6], [0.1, -0.4], [0.07, -0.1], [0.06, 0.02], [0, 0.05]], 12), robe)
    .add(ell(0.045, 0.07, 0.045), bone, { p: [0, -0.64, 0.02] })
    .build();
  for (const side of [-1, 1]) {
    const arm = R.joint(root, side < 0 ? 'armL' : 'armR', [side * 0.3, 1.92, 0.02], [0, 0, -side * 0.12]);
    put(arm, sleeve, R.mat, R.shadow);
    if (side > 0) {
      // Hirtenstab mit Seelenlaterne (gerade gehalten bei Armwinkel -0.5)
      const staffJ = R.joint(arm, 'staff', [0, -0.64, 0.04], [0.5, 0, 0]);
      R.mesh(
        staffJ,
        new Kit()
          .add(cyl(0.03, 0.035, 2.6, 8), wood, { p: [0, 0.55, 0] })
          .add(tube([[0, 1.85, 0], [0, 2.15, 0.08], [0, 2.22, 0.3], [0, 2.05, 0.42]], 0.032, 0.026, 6, 12), wood)
          .add(torus(0.05, 0.012, 4, 10), iron, { p: [0, 1.95, 0.42], r: [0, PI / 2, 0] })
          .add(cyl(0.09, 0.07, 0.05, 8), iron, { p: [0, 1.78, 0.42] })
          .add(cyl(0.06, 0.09, 0.05, 8), iron, { p: [0, 1.58, 0.42] }),
      );
      core(staffJ, new THREE.SphereGeometry(0.1, 14, 10), coreMat, [0, 1.68, 0.42]);
    }
  }
}

// ------------------------------------------------------------ Goldwichtel
export function buildGoblin(R: Rig, root: THREE.Group, coreMat: THREE.Material): void {
  const skin: Surf = { c: 0x7a9a4a, r: 0.55, v: 0.2 };
  const skinD: Surf = { c: 0x4e6a2e, r: 0.6 };
  const cloth: Surf = { c: 0x6a2a8a, r: 0.85 };
  const sack: Surf = { c: 0x8a6a40, r: 0.95, v: 0.3 };
  const rope: Surf = { c: 0x4a3420, r: 0.9 };
  const gold: Surf = { c: 0xe8b84a, r: 0.25, m: 0.9 };
  const eye: Surf = { c: 0xfff06a, r: 0.3, e: 3.5, v: 0 };

  const torso = R.joint(root, 'torso', [0, 0.62, 0], [0.45, 0, 0]);
  R.mesh(
    torso,
    new Kit()
      .add(lathe([[0, -0.02], [0.17, 0], [0.2, 0.15], [0.21, 0.3], [0.16, 0.42], [0.06, 0.47], [0, 0.48]], 16), cloth, { s: [1, 1, 0.85] })
      .add(torus(0.19, 0.03, 5, 16), rope, { p: [0, 0.08, 0], r: [PI / 2, 0, 0] })
      .addMirrored(() => tube([[0.15, 0.42, 0.08], [0.18, 0.2, 0.2], [0.12, -0.02, 0.18]], 0.018, 0.015, 4, 8), rope, {}),
  );
  const head = R.joint(torso, 'head', [0, 0.48, 0.06], [-0.45, 0, 0]);
  R.mesh(
    head,
    new Kit()
      .add(ell(0.17, 0.15, 0.17), skin, { p: [0, 0.1, 0] })
      .add(cone(0.05, 0.2, 6), skinD, { p: [0, 0.08, 0.22], r: [PI / 2, 0, 0] })
      .addMirrored(() => sphere(0.03, 8, 6), eye, { p: [0.065, 0.14, 0.14] })
      .addMirrored(() => cone(0.06, 0.32, 5), skin, { p: [0.22, 0.16, -0.02], r: [0, 0, -1.3], s: [1, 1, 0.45] })
      .add(ell(0.08, 0.03, 0.04), { c: 0x1a0a08, r: 0.5 }, { p: [0, 0.01, 0.15] })
      .add(cone(0.16, 0.38, 10), cloth, { p: [0, 0.38, -0.05], r: [-0.35, 0, 0] })
      .add(sphere(0.04, 8, 6), gold, { p: [0, 0.55, -0.15] }),
  );
  // riesiger Beutesack
  const cape = R.joint(torso, 'cape', [0, 0.35, -0.15]);
  const bag = ell(0.42, 0.47, 0.38, 28, 22);
  deform(bag, (v) => {
    // ausgebeult von der Beute, unten schwer, oben zusammengerafft
    const n = fbm(v.x * 5 + 2, v.y * 5 + v.z * 3, 2, 8) - 0.5;
    const neck = v.y > 0.2 ? 1 - (v.y - 0.2) * 1.5 : 1;
    const sag = v.y < 0 ? 1.14 : 1;
    v.x *= (1 + n * 0.34) * neck * sag;
    v.z *= (1 + n * 0.34) * neck * sag;
  });
  const patch: Surf = { c: 0x5a3a5a, r: 0.9 };
  const sk = new Kit()
    .add(bag, sack, { p: [0, 0.15, -0.38] })
    .add(box(0.2, 0.18, 0.03, 0.01), patch, { p: [0.13, 0.12, -0.8], r: [0, -0.2, 0.3] })
    .add(box(0.03, 0.17, 0.17, 0.01), patch, { p: [-0.45, 0.02, -0.42], r: [0.4, 0, 0] })
    // Kelch und Leuchter ragen aus Löchern
    .add(lathe([[0, 0], [0.07, 0], [0.02, 0.03], [0.02, 0.12], [0.08, 0.17], [0.1, 0.27], [0, 0.27]], 12), gold, { p: [0.33, 0.28, -0.52], r: [-0.3, 0, -1.0] })
    .add(cyl(0.022, 0.022, 0.34, 8), gold, { p: [-0.28, 0.5, -0.48], r: [0, 0, 0.7] })
    .add(torus(0.07, 0.016, 5, 14), gold, { p: [-0.41, 0.63, -0.48], r: [0, 0, 0.7] })
    .add(torus(0.13, 0.03, 5, 12), rope, { p: [0, 0.6, -0.38], r: [PI / 2, 0, 0] })
    .add(cone(0.12, 0.2, 8), sack, { p: [0, 0.72, -0.38] });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    sk.add(cyl(0.07, 0.07, 0.02, 10), gold, { p: [Math.sin(a) * 0.12, 0.62 + (i % 3) * 0.03, -0.38 + Math.cos(a) * 0.1], r: [Math.random(), 0, Math.random()] });
  }
  R.mesh(cape, sk);
  const glint = new Kit();
  for (let i = 0; i < 5; i++) glint.add(sphere(0.045, 8, 6), gold, { p: [(Math.random() - 0.5) * 0.3, 0.68 + Math.random() * 0.06, -0.38 + (Math.random() - 0.5) * 0.2] });
  core(cape, glint.build(), coreMat);

  const upper = new Kit().add(limb(0.045, 0.038, 0.24), skin).build();
  const fore = new Kit().add(limb(0.04, 0.035, 0.22), skin).add(ell(0.05, 0.045, 0.05), skinD, { p: [0, -0.24, 0.01] }).build();
  for (const side of [-1, 1]) {
    const arm = R.joint(torso, side < 0 ? 'armL' : 'armR', [side * 0.2, 0.38, 0.02]);
    put(arm, upper, R.mat, R.shadow);
    const f = R.joint(arm, side < 0 ? 'foreL' : 'foreR', [0, -0.24, 0]);
    put(f, fore, R.mat, R.shadow);
  }
  const thigh = new Kit().add(limb(0.06, 0.05, 0.3), skin).build();
  const shin = new Kit().add(limb(0.05, 0.04, 0.3), skin).add(box(0.1, 0.05, 0.2, 0.02), skinD, { p: [0, -0.32, 0.06] }).build();
  for (const side of [-1, 1]) {
    const leg = R.joint(root, side < 0 ? 'legL' : 'legR', [side * 0.1, 0.62, 0]);
    put(leg, thigh, R.mat, R.shadow);
    const s = R.joint(leg, side < 0 ? 'shinL' : 'shinR', [0, -0.3, 0]);
    put(s, shin, R.mat, R.shadow);
  }
}

/** Farbe des Leuchtmaterials je Gegner */
export const CORE_COLOR: Record<string, [number, number, number]> = {
  tick: [0x5a1a04, 0xff7a1a, 1.2],
  mimic: [0x4a3410, 0xffd36e, 1.4],
  sniper: [0x3a0408, 0xff2a3a, 1.4],
  slime: [0x2a6a14, 0x9aff6a, 0.9],
  worm: [0x5a2408, 0xff7a2a, 2.2],
  drummer: [0x3a1a0a, 0xff6a1a, 0.8],
  eye: [0x2a0c48, 0xa04cff, 1.5],
  shepherd: [0x0a3a30, 0x6affd8, 2],
  goblin: [0x5a4010, 0xffd040, 1.6],
};
