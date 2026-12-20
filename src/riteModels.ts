import * as THREE from 'three';
import { Kit, cone, cyl, ell, torus, tube, type Surf, type V3 } from './models';

const jade: Surf = { c: 0x126164, e: 0.62, m: 0.25 };
const spirit: Surf = { c: 0x65ffdc, e: 2.4 };
const ivory: Surf = { c: 0xffe491, e: 1.6 };
const ink: Surf = { c: 0x381356, e: 0.46, r: 0.22 };
const pearl: Surf = { c: 0xff79ce, e: 1.48 };

export function stag(): THREE.BufferGeometry {
  const k = new Kit();
  k.add(ell(0.39, 0.49, 1.04, 10, 7), jade);
  k.add(ell(0.43, 0.55, 0.53, 9, 6), jade, { p: [0, 0, 0.55] });
  k.add(ell(0.32, 0.72, 0.36, 9, 6), jade, { p: [0, 0.49, 0.8], r: [0.52, 0, 0] });
  k.add(ell(0.28, 0.33, 0.49, 9, 6), jade, { p: [0, 1.07, 1.17], r: [0.34, 0, 0] });
  k.add(ell(0.18, 0.19, 0.32, 8, 6), jade, { p: [0, 0.94, 1.49], r: [0.4, 0, 0] });
  k.add(cone(0.18, 0.53, 6), spirit, { p: [0, 0.17, -1.02], r: [-1, 0, 0] });
  k.add(torus(0.36, 0.041, 5, 12), ivory, { p: [0, 0.37, 0.75], r: [2.05, 0, 0] });
  for (const s of [-1, 1]) {
    const v = (x: number, y: number, z: number): V3 => [s * x, y, z];
    k.add(ell(0.058, 0.069, 0.13, 7, 5), ivory, { p: v(0.24, 1.14, 1.33), r: [0.18, 0, 0] });
    k.add(cone(0.13, 0.52, 6), jade, { p: v(0.35, 1.28, 0.93), r: [-0.5, 0, -s * 1.08] });
    k.add(tube([v(0.1, 1.23, 1.12), v(0.31, 1.58, 1), v(0.79, 1.83, 0.73), v(1.02, 2.32, 0.42)], 0.093, 0.012, 6, 9), ivory);
    for (let i = 0; i < 3; i++) {
      const x = 0.32 + i * 0.26, y = 1.58 + i * 0.14, z = 1 - i * 0.16;
      k.add(tube([v(x, y, z), v(x - 0.04, y + 0.26, z + 0.05), v(x + 0.09, y + 0.61, z - 0.05)], 0.06, 0.004, 5, 5), ivory);
      k.add(new THREE.OctahedronGeometry(0.09), spirit, { p: v(0.38, 0.17, i * 0.29 - 0.38), s: [0.5, 1.45, 0.74] });
    }
  }
  return k.build();
}

export function leg(): THREE.BufferGeometry {
  const k = new Kit();
  k.add(ell(0.16, 0.45, 0.21, 7, 5), jade, { p: [0, -0.21, 0] });
  k.add(tube([[0, -0.34, 0.03], [0, -0.75, -0.11], [0, -1.23, 0.08]], 0.115, 0.061, 6, 5), jade);
  k.add(cyl(0.094, 0.115, 0.16, 6), spirit, { p: [0, -1.23, 0.08] });
  return k.build();
}

// Kurze, überlappende Segmente folgen der gekrümmten Bahn jedes Arms.
export function sucker(): THREE.BufferGeometry {
  const k = new Kit();
  k.add(ell(0.94, 1, 1, 10, 7), ink);
  for (const s of [-1, 1]) {
    k.add(torus(0.27, 0.075, 5, 9), pearl, { p: [0.39 * s, -0.86, 0], r: [Math.PI / 2, -0.45 * s, 0] });
    k.add(cone(0.16, 0.62, 5), pearl, { p: [s * 0.62, 0.71, 0], r: [0, 0, -s * 0.63] });
  }
  return k.build();
}

export function petal(): THREE.BufferGeometry {
  const k = new Kit();
  const leaf = new THREE.OctahedronGeometry(1, 1);
  const pos = leaf.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getZ(i) + 1) / 2;
    pos.setXYZ(i, pos.getX(i) * (0.25 + 1.35 * t), t * t * 1.4 + pos.getY(i) * 0.22, t * 4.2);
  }
  leaf.computeVertexNormals();
  k.add(leaf, { c: 0xd63162, e: 0.7, m: 0.44 });
  for (const s of [-1, 1]) {
    k.add(tube([[0, 0, 0], [s * 0.91, 0.36, 2.1], [s * 0.8, 1, 3.58], [0, 1.4, 4.2]], 0.064, 0.032, 5, 9), ivory);
  }
  k.add(tube([[0, 0, 0], [0, 0.6, 2.1], [0, 1.4, 4.2]], 0.081, 0.015, 6, 10), pearl);
  k.add(new THREE.OctahedronGeometry(0.15), ivory, { p: [0, 1.54, 4.52], s: [1, 1, 2.6], r: [-0.45, 0, 0] });
  return k.build();
}
