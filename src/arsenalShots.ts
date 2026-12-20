import * as THREE from 'three';
import { Kit, cone, ell, torus, tube, type V3 } from './models';

type Shot = 'seed' | 'note' | 'auger' | 'pellet' | 'feather';

// Eine Geometrie pro Geschosstyp, von sämtlichen Salven und Wachposten geteilt.
const templates = new Map<Shot, THREE.Mesh>();
const material = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2.4, 2.4, 2.4) });

export function arsenalShot(id: Shot): THREE.Mesh {
  const tpl = templates.get(id);
  if (tpl) return tpl.clone();
  const k = new Kit();
  const gold = { c: 0xffc33e };
  if (id === 'seed') {
    k.add(new THREE.IcosahedronGeometry(0.21), { c: 0xbfff64 });
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 0.4;
      k.add(ell(0.061, 0.1, 0.32, 6, 4), { c: 0x14b77a }, { p: [0.19 * Math.cos(a), 0.19 * Math.sin(a), -0.07], r: [0, 0, a] });
    }
  } else if (id === 'note') {
    k.add(new THREE.OctahedronGeometry(0.14), { c: 0xefafff }, { s: [1, 1, 5] });
    for (const z of [-0.32, 0.32]) k.add(torus(0.18, 0.028, 4, 12), { c: 0x9350ff }, { p: [0, 0, z] });
  } else if (id === 'pellet') {
    k.add(new THREE.IcosahedronGeometry(0.085), gold);
  } else if (id === 'auger') {
    k.add(cone(0.12, 0.55, 6), { c: 0x663197 }, { r: [Math.PI / 2, 0, 0] });
    const path: V3[] = [];
    for (let i = 0; i <= 16; i++) {
      const r = 0.12 * (1 - i / 16);
      path.push([r * Math.sin(i), r * Math.cos(i), -0.27 + i * 0.034]);
    }
    k.add(tube(path, 0.035, 0.007, 5, 24), { c: 0xe4acff });
  } else {
    k.add(new THREE.OctahedronGeometry(0.19), { c: 0xff4a17 }, { s: [1.32, 0.26, 3.3] });
    k.add(new THREE.OctahedronGeometry(0.09), gold, { s: [1, 1, 7] });
  }
  const mesh = new THREE.Mesh(k.build(), material);
  templates.set(id, mesh);
  return mesh.clone();
}
