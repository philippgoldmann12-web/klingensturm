import * as THREE from 'three';
import { Kit, box, cone, cyl, ell, lathe, torus, tube, type Surf } from './models';
import type { WeaponDef, WeaponModel } from './weapons';

const gold: Surf = { c: 0xf3b24e, m: 0.8, r: 0.28 };
const iron: Surf = { c: 0x32304a, m: 0.7, r: 0.4 };
const silver: Surf = { c: 0xc3e6ee, m: 0.76, r: 0.2 };
const wood: Surf = { c: 0x612f23, r: 0.6 };
const gem = (c: number, e = 2): Surf => ({ c, e, r: 0.2, v: 0 });
const pi = Math.PI;
const sides = [-1, 1];

function shaft(y0: number, y1: number, r = 0.04): Kit {
  const k = new Kit();
  k.add(cyl(r, r, y1 - y0), wood, { p: [0, (y1 + y0) / 2, 0] });
  for (const y of [y0, y0 + 0.05, 0.18, y1 - 0.06, y1]) {
    k.add(cyl(r * 1.28, r * 1.28, 0.033), gold, { p: [0, y, 0] });
  }
  return k;
}

function finish(k: Kit, mat: THREE.Material, length: number, muzzle?: THREE.Vector3): WeaponModel {
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(k.build(), mat);
  mesh.castShadow = true;
  root.add(mesh);
  return { root, length, muzzle };
}

function bell(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.25, 1.28, 0.05);
  k.add(lathe([[0, 0.42], [0.18, 0.39], [0.25, 0.28], [0.29, -0.07], [0.39, -0.21], [0.4, -0.26], [0.33, -0.26], [0.22, 0], [0, 0.12]]), iron, { p: [0, 1.09, 0] });
  for (const [y, r] of [[0.84, 0.4], [0.94, 0.34], [1.32, 0.26], [1.47, 0.18]]) {
    k.add(torus(r, 0.028), gold, { p: [0, y, 0], r: [pi / 2, 0, 0] });
  }
  k.add(torus(0.13, 0.038), gold, { p: [0, 1.57, 0] });
  k.add(ell(0.14, 0.16, 0.14), gem(0xff9f37), { p: [0, 0.77, 0] });
  for (let i = 0; i < 10; i++) {
    const a = i * pi / 5;
    k.add(new THREE.OctahedronGeometry(0.075), gem(0xffc258), { p: [0.28 * Math.sin(a), 1.13, 0.28 * Math.cos(a)], s: [0.7, 1.9, 0.7] });
  }
  return finish(k, mat, 1.65);
}

function trident(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.55, 1.23);
  k.add(cone(0.085, 0.29), silver, { p: [0, -0.69, 0], r: [pi, 0, 0] });
  for (const s of sides) {
    k.add(tube([[0, 1.07, 0], [s * 0.28, 1.27, 0], [s * 0.23, 1.66, 0]], 0.07, 0.035), gold);
    k.add(tube([[0, 1.12, 0], [s * 0.21, 1.32, 0], [s * 0.23, 1.66, 0]], 0.025, 0.01), gem(0x33ffee));
    k.add(cone(0.085, 0.35, 4), silver, { p: [0.23 * s, 1.74, 0] });
  }
  k.add(new THREE.OctahedronGeometry(0.12), silver, { p: [0, 1.66, 0], s: [0.9, 3.8, 0.55] });
  k.add(new THREE.OctahedronGeometry(0.094), gem(0x36ffec), { p: [0, 1.54, 0], s: [0.65, 3.3, 0.83] });
  return finish(k, mat, 2.12);
}

function fan(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.14, 0.21);
  const pivot = 0.14;
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.206;
    const length = 1 - 0.009 * i * i;
    const at = (d: number): [number, number, number] => [Math.sin(a) * d, pivot + Math.cos(a) * d, 0];
    k.add(cyl(0.125, 0.024, length, 4), { c: i % 2 ? 0xb61b43 : 0x661532, m: 0.5 }, { p: at(length / 2), r: [0, 0, -a], s: [1, 1, 0.32] });
    k.add(box(0.032, length, 0.068, 0.006), gold, { p: at(length / 2), r: [0, 0, -a] });
    k.add(new THREE.OctahedronGeometry(0.124), gold, { p: at(length), r: [0, 0, -a], s: [1, 1.8, 0.22] });
    k.add(new THREE.OctahedronGeometry(0.08), gem(0xff8932), { p: at(length), r: [0, 0, -a], s: [1, 2.6, 0.54] });
  }
  k.add(ell(0.1, 0.1, 0.08), gem(0xffc040), { p: [0, pivot, 0] });
  return finish(k, mat, 1.34);
}

function claw(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.15, 0.23);
  k.add(box(0.42, 0.2, 0.18, 0.045), iron, { p: [0, 0.24, 0] });
  for (const i of [-1, 0, 1]) {
    const x = i * 0.14;
    k.add(cyl(0.065, 0.07, 0.13, 7), gold, { p: [x, 0.34, 0] });
    k.add(tube([[x, 0.39, 0], [x * 1.25, 0.72, 0], [x * 1.35, i ? 0.88 : 1, 0.2]], 0.06, 0.003, 5), silver);
    k.add(tube([[x, 0.39, -0.05], [x * 1.25, 0.72, -0.02], [x * 1.35, i ? 0.88 : 1, 0.2]], 0.027, 0.003, 5), gem(0xff2746));
  }
  return finish(k, mat, 1);
}

function harp(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.36, 0.19);
  for (const s of sides) {
    k.add(tube([[0, 0.15, 0], [s * 0.32, 0.3, 0], [s * 0.28, 0.82, 0], [s * 0.43, 1, 0]], 0.074, 0.018), gold);
    k.add(tube([[0, 0.3, 0], [s * 0.2, 0.42, 0], [s * 0.26, 0.76, 0]], 0.044, 0.012), iron);
    k.add(new THREE.OctahedronGeometry(0.07), gem(0xa581ff), { p: [s * 0.43, 1, 0], s: [1, 1.9, 1] });
  }
  k.add(box(0.7, 0.05, 0.09), silver, { p: [0, 0.81, 0] });
  for (let i = -3; i <= 3; i++) {
    k.add(cyl(0.008, 0.008, 0.58, 5), gem(i % 2 ? 0x9775ff : 0xffc5ff), { p: [i * 0.064, 0.52, 0] });
  }
  k.add(ell(0.23, 0.13, 0.08), iron, { p: [0, 0.29, 0] });
  k.add(new THREE.OctahedronGeometry(0.08), gem(0xc9a9ff), { p: [0, 0.29, 0], s: [1, 1.7, 1.4] });
  return finish(k, mat, 1.12, new THREE.Vector3(0, 0.6, 0.05));
}

function briar(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.61, 0.66);
  for (let i = 0; i < 6; i++) {
    const a = i * pi / 3;
    const v = (r: number, y: number): [number, number, number] => [r * Math.sin(a), y, r * Math.cos(a)];
    k.add(tube([v(0, 0.28), v(0.12, 0.55), v(0.265, 0.83), v(0.14, 1.18)], 0.034, 0.006), i % 2 ? wood : gold);
    k.add(ell(0.095, 0.24, 0.05, 8, 6), { c: 0x12876b, m: 0.4 }, { p: v(0.18, 0.66), r: [0, a, 0] });
    k.add(new THREE.OctahedronGeometry(0.06), gem(0x5aff85), { p: v(0.27, 0.84), s: [0.6, 1.6, 0.6] });
  }
  k.add(new THREE.IcosahedronGeometry(0.165), gem(0x80ff98), { p: [0, 0.91, 0], s: [1, 1.38, 1] });
  return finish(k, mat, 1.2, new THREE.Vector3(0, 0.91, 0.14));
}

function drill(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.19, 0.2);
  k.add(cyl(0.18, 0.13, 0.5), iron, { p: [0, 0.2, 0], r: [pi / 2, 0, 0] });
  k.add(cone(0.155, 0.74, 8), silver, { p: [0, 0.2, 0.62], r: [pi / 2, 0, 0] });
  for (let i = 0; i < 2; i++) {
    const pts: [number, number, number][] = [];
    for (let j = 0; j <= 24; j++) {
      const t = j / 24, a = (i + t * 5) * pi, r = (1 - t) * 0.153;
      pts.push([r * Math.sin(a), 0.2 + r * Math.cos(a), 0.3 + t * 0.69]);
    }
    k.add(tube(pts, 0.044, 0.009, 6, 36), i ? gem(0xa951ff) : iron);
  }
  for (const z of [-0.22, 0.12, 0.25]) k.add(torus(0.178, 0.025), gold, { p: [0, 0.2, z] });
  for (const s of sides) k.add(box(0.06, 0.07, 0.36), gem(0xbc72ff), { p: [s * 0.16, 0.2, -0.03] });
  return finish(k, mat, 1, new THREE.Vector3(0, 0.2, 0.99));
}

function horn(mat: THREE.Material): WeaponModel {
  const k = shaft(-0.18, 0.15);
  k.add(box(0.15, 0.19, 0.57, 0.04), wood, { p: [0, 0.14, -0.09] });
  k.add(lathe([[0, 0], [0.1, 0], [0.11, 0.35], [0.24, 0.65], [0.19, 0.65], [0.075, 0.38], [0, 0.35]]), iron, { p: [0, 0.19, 0.1], r: [pi / 2, 0, 0] });
  for (const [z, r] of [[0.16, 0.11], [0.45, 0.115], [0.74, 0.24]]) k.add(torus(r, 0.028), gold, { p: [0, 0.19, z] });
  k.add(torus(0.207, 0.017), gem(0xff7733), { p: [0, 0.19, 0.68] });
  for (const s of sides) k.add(ell(0.04, 0.07, 0.07), gold, { p: [s * 0.074, 0.15, 0] });
  return finish(k, mat, 0.8, new THREE.Vector3(0, 0.19, 0.76));
}

export const arsenal: WeaponDef[] = [
  {
    id: 'claws', name: 'Blutkrallen', icon: 'w-claws', cat: 'melee', rarity: 'rare', color: 0xff3754,
    desc: 'Zwei schnelle Klauen. Schlage verwundete Gegner zuerst.',
    special: 'Halten: Kreuzhieb trifft unter halbem Leben dreifach und heilt dich',
    offhand: true, build: claw,
    melee: { style: 'dual', dmg: 17, range: 2.45, arc: 63, dur: 0.2, cd: 0.18, knock: 3, charge: 0.6, heavy: 'maul', heavyMult: 2.1 },
  },
  {
    id: 'horn', name: 'Pulverhorn', icon: 'w-horn', cat: 'ranged', rarity: 'common', color: 0xff9d46,
    desc: 'Sieben glühende Schrotkugeln mit kurzer Reichweite.',
    special: 'Halten: bündelt den Schrotkegel für einen schweren Treffer',
    build: horn,
    ranged: { proj: 'pellet', pose: 'crossbow', dmg: 15, speed: 47, count: 7, spread: 0.16, pierce: 0, charge: 0.75, chargedMult: 1.25, recoil: 0.25 },
  },
  {
    id: 'bell', name: 'Totenglocke', icon: 'w-bell', cat: 'melee', rarity: 'epic', color: 0xffb33e, forged: true,
    desc: 'Schwerer Glockenhammer. Jeder Schlag lässt den Boden beben.',
    special: 'Halten: drei Glockenschläge mit wachsender Reichweite',
    build: bell,
    melee: { style: 'smash', dmg: 47, range: 3.05, arc: 68, dur: 0.48, cd: 0.52, knock: 7, charge: 0.93, heavy: 'chime', heavyMult: 1.1 },
  },
  {
    id: 'trident', name: 'Gezeitenzacke', icon: 'w-trident', cat: 'melee', rarity: 'epic', color: 0x39ffdf, forged: true,
    desc: 'Lange Stiche bremsen die Gegner vor dir.',
    special: 'Halten: die Flut zieht Gegner heran, dann spießt du sie auf',
    build: trident,
    melee: { style: 'thrust', dmg: 33, range: 4.45, arc: 36, dur: 0.3, cd: 0.32, knock: 4, charge: 0.78, heavy: 'tide', heavyMult: 2.65, onHit: { slow: 0.3 } },
  },
  {
    id: 'fan', name: 'Sonnenfächer', icon: 'w-fan', cat: 'melee', rarity: 'epic', color: 0xff713b, forged: true,
    desc: 'Breite Schnitte werfen feindliche Geschosse zurück.',
    special: 'Halten: Flammenfächer schleudert sieben Feuerklingen',
    build: fan,
    melee: { style: 'sweep', dmg: 30, range: 3.05, arc: 108, dur: 0.32, cd: 0.34, knock: 6, charge: 0.85, heavy: 'fan', heavyMult: 1.4 },
  },
  {
    id: 'harp', name: 'Spiegelharfe', icon: 'w-harp', cat: 'ranged', rarity: 'rare', color: 0xbb84ff, forged: true,
    desc: 'Klangpfeile aus drei Richtungen treffen sich im Fadenkreuz.',
    special: 'Voll gespannt: fünf Stimmen im Einklang',
    build: harp,
    ranged: { proj: 'note', pose: 'staff', dmg: 17, speed: 52, count: 3, chargedCount: 5, spread: 0, pierce: 1, charge: 0.85, chargedMult: 1.42 },
  },
  {
    id: 'briar', name: 'Dornenkeim', icon: 'w-briar', cat: 'ranged', rarity: 'rare', color: 0x73ff9a, forged: true,
    desc: 'Beim ersten Aufprall wächst ein giftiges Dornendickicht.',
    special: 'Halten: größere Dornenfelder bremsen und vergiften die Horde',
    build: briar,
    ranged: { proj: 'seed', pose: 'staff', dmg: 35, speed: 32, count: 1, spread: 0.04, pierce: 0, charge: 0.93, chargedMult: 1.55 },
  },
  {
    id: 'drill', name: 'Sternbohrer', icon: 'w-drill', cat: 'ranged', rarity: 'epic', color: 0xb575ff, forged: true,
    desc: 'Dauerfeuer bohrt sich in die Rüstung. Halte auf ein Ziel.',
    special: 'Drei Treffer in zwei Sekunden sprengen den Sternkern',
    build: drill,
    ranged: { proj: 'auger', pose: 'crossbow', dmg: 13, speed: 72, count: 1, spread: 0.035, pierce: 0, charge: 0, rate: 7, chargedMult: 1 },
  },
];
