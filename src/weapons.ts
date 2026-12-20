import * as THREE from 'three';
import { arsenal } from './arsenal';
import { box, cone, cyl, ell, Kit, sphere, torus, tube, type Surf } from './models';

/**
 * Waffenkatalog: 2 Startwaffen, 22 Waffen aus der Runde und 12 Schmiedewaffen.
 * Nahkampfwaffen liegen auf Linksklick, Fernkampfwaffen auf Rechtsklick.
 */

export type WeaponCat = 'melee' | 'ranged';
export type WeaponRarity = 'common' | 'rare' | 'epic';
export type MeleeStyle = 'slash' | 'thrust' | 'smash' | 'sweep' | 'dual';
export type HeavyKind =
  | 'whirl'
  | 'slam'
  | 'lunge'
  | 'reap'
  | 'flurry'
  | 'iai'
  | 'cyclone'
  | 'firewave'
  | 'frostnova'
  | 'storm'
  | 'chainwhirl'
  | 'uppercut'
  | 'rift'
  | 'breath'
  | 'chime'
  | 'tide'
  | 'fan'
  | 'maul';
export type ProjKind = 'arrow' | 'bolt' | 'axe' | 'fireball' | 'shard' | 'lance' | 'javelin' | 'chakram' | 'skull' | 'crystal' | 'lightning' | 'firewave' | 'cannonball' | 'orb'
  | 'seed' | 'feather' | 'pellet' | 'note' | 'auger';
export type RangedPose = 'bow' | 'crossbow' | 'staff' | 'throw';

export interface OnHit {
  /** Brennen: Anteil des Treffers als Schaden pro Sekunde (3 s) */
  burn?: number;
  /** Verlangsamung 0..1 (2 s) */
  slow?: number;
  /** Blitz springt auf so viele weitere Gegner */
  chain?: number;
  /** zusätzlicher Lebensraub */
  lifesteal?: number;
  /** zusätzliche Krit-Chance */
  crit?: number;
}

export interface MeleeSpec {
  style: MeleeStyle;
  dmg: number;
  range: number;
  /** halber Trefferwinkel in Grad */
  arc: number;
  /** Dauer eines Schlags (s) */
  dur: number;
  /** Abklingzeit zwischen Schlägen (s) */
  cd: number;
  knock: number;
  /** Aufladezeit für den Spezialangriff (s) */
  charge: number;
  heavy: HeavyKind;
  heavyMult: number;
  onHit?: OnHit;
}

export interface RangedSpec {
  proj: ProjKind;
  pose: RangedPose;
  dmg: number;
  speed: number;
  count: number;
  spread: number;
  pierce: number;
  gravity?: number;
  explode?: number;
  bounce?: number;
  homing?: number;
  returns?: boolean;
  /** Blitz: Sprünge */
  chain?: number;
  /** Aufladezeit (0 = Dauerfeuer solange gehalten) */
  charge: number;
  /** Schüsse pro Sekunde bei Dauerfeuer */
  rate?: number;
  /** Dauerfeuer dreht beim Halten bis zu dieser Rate hoch */
  spinup?: number;
  /** Rückstoß, der den Schützen nach hinten wirft (0..1) */
  recoil?: number;
  chargedMult: number;
  chargedCount?: number;
  chargedPierce?: number;
  /** voll gespannt: durchschlägt nur, wenn der nächste Gegner direkt dahinter steht */
  chargedGraze?: number;
  chargedExplode?: number;
  chargedBounce?: number;
  chargedChain?: number;
  chargedProj?: ProjKind;
  onHit?: OnHit;
}

export interface WeaponModel {
  root: THREE.Group;
  /** Klingenlänge ab Griff (für die Leuchtspur) */
  length: number;
  /** Abschusspunkt (nur Fernkampf, lokal im Modell) */
  muzzle?: THREE.Vector3;
}

export interface WeaponDef {
  id: string;
  name: string;
  icon: string;
  desc: string;
  special: string;
  cat: WeaponCat;
  rarity: WeaponRarity;
  /** Farbe von Leuchtspur & Effekten */
  color: number;
  melee?: MeleeSpec;
  ranged?: RangedSpec;
  build: (mat: THREE.Material) => WeaponModel;
  /** zweite Waffe in der linken Hand (Zwillingsdolche) */
  offhand?: boolean;
  /** Schmiedewaffe: erst nach dem Bau in der Schmiede verfügbar */
  forged?: boolean;
}

// ---------------------------------------------------------- Oberflächen
const steel: Surf = { c: 0xc2ccd4, r: 0.22, m: 0.92, v: 0.06 };
const steelD: Surf = { c: 0x4a545e, r: 0.32, m: 0.85 };
const gold: Surf = { c: 0xc9a24a, r: 0.28, m: 0.9, v: 0.05 };
const wood: Surf = { c: 0x5a3a22, r: 0.55, v: 0.2 };
const woodD: Surf = { c: 0x2e1e14, r: 0.6 };
const leather: Surf = { c: 0x3a2618, r: 0.7 };
const bone: Surf = { c: 0xd8ccae, r: 0.45 };
const glow = (c: number, e = 2.5): Surf => ({ c, r: 0.3, e, v: 0 });
const PI = Math.PI;

function mk(kit: Kit, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.Mesh(kit.build(), mat);
  m.castShadow = true;
  g.add(m);
  return g;
}

/** Flache Klinge aus einer 2D-Kontur (in der XY-Ebene), leicht angefast. */
function bladeShape(pts: [number, number][], depth = 0.012, bevel = 0.012): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.lineTo(pts[0][0], pts[0][1]);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel * 0.8, bevelSize: bevel, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

function grip(kit: Kit, len: number, y = 0.08, r = 0.03, wrap: Surf = leather): Kit {
  kit.add(cyl(r, r * 1.08, len, 10), wrap, { p: [0, y, 0] });
  for (let i = 0; i < 3; i++) kit.add(torus(r * 1.05, 0.006, 4, 12), steelD, { p: [0, y - len / 2 + (i + 0.5) * (len / 3), 0], r: [PI / 2, 0, 0] });
  return kit;
}

// ------------------------------------------------------------ Modelle
function buildSword(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(bladeShape([[-0.044, 0.22], [-0.04, 1.28], [0, 1.56], [0.04, 1.28], [0.044, 0.22]]), steel)
    .add(box(0.012, 0.9, 0.03, 0.004), steelD, { p: [0, 0.72, 0] })
    .add(tube([[0, 0.2, 0], [0.1, 0.2, 0], [0.19, 0.25, 0]], 0.03, 0.014, 7, 8), gold)
    .add(tube([[0, 0.2, 0], [-0.1, 0.2, 0], [-0.19, 0.25, 0]], 0.03, 0.014, 7, 8), gold)
    .add(box(0.1, 0.05, 0.05, 0.015), steelD, { p: [0, 0.21, 0] })
    .add(sphere(0.045, 12, 10), gold, { p: [0, -0.05, 0] })
    .add(new THREE.OctahedronGeometry(0.03), glow(0x4fd8c8, 2), { p: [0, 0.21, 0.03], s: [1, 1.3, 0.6] });
  grip(k, 0.22);
  return { root: mk(k, mat), length: 1.56 };
}

function buildDagger(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(bladeShape([[-0.035, 0.12], [-0.03, 0.42], [0.012, 0.6], [0.03, 0.4], [0.034, 0.12]], 0.01, 0.01), steel)
    .add(tube([[-0.11, 0.16, 0], [-0.05, 0.11, 0], [0.05, 0.11, 0], [0.11, 0.16, 0]], 0.016, 0.016, 6, 10), steelD)
    .add(new THREE.OctahedronGeometry(0.022), glow(0xb07aff, 2.2), { p: [0, 0.11, 0.022] })
    .add(sphere(0.03, 10, 8), steelD, { p: [0, -0.06, 0] });
  grip(k, 0.16, 0.03, 0.025);
  return { root: mk(k, mat), length: 0.6 };
}

function buildHammer(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(cyl(0.035, 0.035, 1.35, 10), wood, { p: [0, 0.55, 0] })
    .add(box(0.5, 0.26, 0.26, 0.04), steelD, { p: [0, 1.28, 0] })
    .add(box(0.14, 0.32, 0.32, 0.03), steel, { p: [0.27, 1.28, 0] })
    .add(cone(0.1, 0.32, 4), steel, { p: [-0.38, 1.28, 0], r: [0, 0, PI / 2] })
    .add(torus(0.14, 0.025, 5, 16), gold, { p: [0, 1.28, 0], r: [0, PI / 2, 0], s: [1, 1, 1] })
    .add(cone(0.05, 0.18, 5), steel, { p: [0, 1.5, 0] })
    .add(box(0.02, 0.18, 0.27, 0.005), glow(0xffb24a, 1.6), { p: [0.18, 1.28, 0] })
    .add(sphere(0.05, 10, 8), steelD, { p: [0, -0.15, 0] });
  grip(k, 0.3, 0.02, 0.038);
  return { root: mk(k, mat), length: 1.45 };
}

function buildSpear(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(cyl(0.028, 0.032, 2.3, 10), wood, { p: [0, 0.55, 0] })
    .add(bladeShape([[-0.06, 1.72], [-0.07, 1.86], [0, 2.18], [0.07, 1.86], [0.06, 1.72]], 0.016, 0.014), steel)
    .add(cyl(0.04, 0.03, 0.14, 10), gold, { p: [0, 1.66, 0] })
    .add(cone(0.04, 0.16, 6), steelD, { p: [0, -0.68, 0], r: [PI, 0, 0] });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2;
    k.add(tube([[0, 1.6, 0], [Math.cos(a) * 0.05, 1.52, Math.sin(a) * 0.05], [Math.cos(a) * 0.08, 1.38, Math.sin(a) * 0.08]], 0.012, 0.004, 4, 6), { c: 0xb8303c, r: 0.9 });
  }
  return { root: mk(k, mat), length: 2.18 };
}

function buildScythe(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(tube([[0, -0.45, 0], [0.03, 0.4, 0], [-0.02, 1.1, 0], [0.04, 1.6, 0]], 0.032, 0.028, 8, 16), woodD)
    .add(bladeShape([[0.02, 1.62], [-0.3, 1.66], [-0.62, 1.55], [-0.88, 1.3], [-0.98, 1.05], [-0.72, 1.28], [-0.4, 1.44], [0.02, 1.5]], 0.014, 0.014), steelD)
    .add(tube([[-0.02, 1.5], [-0.4, 1.44], [-0.72, 1.28], [-0.98, 1.05]].map(([x, y]) => [x, y, 0] as [number, number, number]), 0.014, 0.006, 5, 14), glow(0xa070ff, 3))
    .add(sphere(0.05, 10, 8), bone, { p: [0.03, 1.62, 0] })
    .add(new THREE.OctahedronGeometry(0.04), glow(0xa070ff, 2.5), { p: [0.03, 1.62, 0.045] });
  grip(k, 0.26, 0.15, 0.036);
  return { root: mk(k, mat), length: 1.7 };
}

function buildKatana(mat: THREE.Material): WeaponModel {
  const blade: [number, number][] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    blade.push([-0.032 + Math.pow(t, 2) * 0.09, 0.26 + t * 1.12]);
  }
  for (let i = 10; i >= 0; i--) {
    const t = i / 10;
    blade.push([0.018 + Math.pow(t, 2) * 0.09 - (i === 10 ? 0.05 : 0), 0.26 + t * 1.1]);
  }
  const k = new Kit()
    .add(bladeShape(blade, 0.008, 0.008), steel)
    .add(torus(0.06, 0.016, 6, 18), gold, { p: [0, 0.24, 0], r: [PI / 2, 0, 0] })
    .add(cyl(0.036, 0.036, 0.04, 10), steelD, { p: [0, 0.27, 0] });
  grip(k, 0.32, 0.06, 0.027, { c: 0x1a1a2a, r: 0.8 });
  return { root: mk(k, mat), length: 1.36 };
}

function buildBerserkAxe(mat: THREE.Material): WeaponModel {
  const head: [number, number][] = [
    [0.03, 1.02],
    [0.18, 1.06],
    [0.34, 1.22],
    [0.3, 1.0],
    [0.34, 0.78],
    [0.18, 0.92],
    [0.03, 0.96],
  ];
  const k = new Kit()
    .add(cyl(0.034, 0.036, 1.3, 10), wood, { p: [0, 0.45, 0] })
    .add(bladeShape(head, 0.02, 0.014), steel)
    .add(bladeShape(head.map(([x, y]) => [-x, y] as [number, number]), 0.02, 0.014), steel)
    .add(box(0.1, 0.2, 0.08, 0.02), steelD, { p: [0, 0.99, 0] })
    .add(cone(0.035, 0.18, 5), steel, { p: [0, 1.18, 0] })
    .add(tube([[0.33, 1.2, 0], [0.29, 1.0, 0], [0.33, 0.8, 0]], 0.012, 0.012, 5, 10), glow(0xff5a3a, 2))
    .add(tube([[-0.33, 1.2, 0], [-0.29, 1.0, 0], [-0.33, 0.8, 0]], 0.012, 0.012, 5, 10), glow(0xff5a3a, 2));
  grip(k, 0.3, 0.0, 0.04);
  return { root: mk(k, mat), length: 1.25 };
}

function buildEmberBlade(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(bladeShape([[-0.06, 0.22], [-0.07, 0.9], [-0.05, 1.3], [0, 1.5], [0.05, 1.3], [0.07, 0.9], [0.06, 0.22]], 0.014, 0.012), { c: 0x2a2224, r: 0.3, m: 0.85 })
    .add(tube([[-0.066, 0.24, 0], [-0.072, 0.9, 0], [-0.05, 1.3, 0], [0, 1.5, 0]], 0.012, 0.008, 5, 14), glow(0xff6a1a, 3))
    .add(tube([[0.066, 0.24, 0], [0.072, 0.9, 0], [0.05, 1.3, 0], [0, 1.5, 0]], 0.012, 0.008, 5, 14), glow(0xff6a1a, 3))
    .add(box(0.36, 0.06, 0.08, 0.02), gold, { p: [0, 0.2, 0] })
    .add(cone(0.04, 0.14, 5), gold, { p: [0.2, 0.22, 0], r: [0, 0, -1.2] })
    .add(cone(0.04, 0.14, 5), gold, { p: [-0.2, 0.22, 0], r: [0, 0, 1.2] })
    .add(new THREE.OctahedronGeometry(0.04), glow(0xff8a2a, 3), { p: [0, 0.2, 0.045] })
    .add(sphere(0.045, 10, 8), gold, { p: [0, -0.06, 0] });
  grip(k, 0.22);
  return { root: mk(k, mat), length: 1.5 };
}

function buildFrostFang(mat: THREE.Material): WeaponModel {
  const ice: Surf = { c: 0xa8e8ff, r: 0.12, m: 0.2, e: 0.55, v: 0.1 };
  const k = new Kit()
    .add(bladeShape([[-0.05, 0.22], [-0.075, 0.6], [-0.04, 0.75], [-0.08, 1.05], [-0.03, 1.2], [0, 1.48], [0.05, 1.15], [0.075, 0.9], [0.04, 0.7], [0.06, 0.22]], 0.02, 0.016), ice)
    .add(new THREE.OctahedronGeometry(0.05), glow(0x8ff2ff, 2.5), { p: [0, 0.22, 0], s: [1.2, 1, 1] })
    .add(cone(0.035, 0.22, 4), ice, { p: [0.16, 0.24, 0], r: [0, 0, -1.0] })
    .add(cone(0.035, 0.22, 4), ice, { p: [-0.16, 0.24, 0], r: [0, 0, 1.0] })
    .add(new THREE.OctahedronGeometry(0.04), ice, { p: [0, -0.08, 0], s: [1, 1.6, 1] });
  grip(k, 0.22, 0.06, 0.03, { c: 0x2a3a5a, r: 0.7 });
  return { root: mk(k, mat), length: 1.48 };
}

function buildStormMace(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(cyl(0.03, 0.034, 0.95, 10), steelD, { p: [0, 0.35, 0] })
    .add(sphere(0.17, 16, 12), steel, { p: [0, 0.92, 0] })
    .add(torus(0.172, 0.02, 5, 24), glow(0x6fc8ff, 3), { p: [0, 0.92, 0], r: [PI / 2, 0, 0] })
    .add(torus(0.172, 0.02, 5, 24), glow(0x6fc8ff, 3), { p: [0, 0.92, 0] });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2;
    const y = i % 2 ? 0.05 : -0.05;
    k.add(cone(0.035, 0.16, 5), steelD, { p: [Math.cos(a) * 0.18, 0.92 + y, Math.sin(a) * 0.18], r: [Math.sin(a) * (PI / 2), 0, -Math.cos(a) * (PI / 2)] });
  }
  k.add(cone(0.04, 0.18, 5), steelD, { p: [0, 1.15, 0] });
  grip(k, 0.26, 0.0, 0.036);
  return { root: mk(k, mat), length: 1.1 };
}

function buildMorningstar(mat: THREE.Material): WeaponModel {
  const chain: [number, number, number][] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    chain.push([Math.sin(t * 9) * 0.03, 0.28 + t * 0.62, Math.cos(t * 9) * 0.03]);
  }
  const k = new Kit()
    .add(cyl(0.035, 0.038, 0.5, 10), wood, { p: [0, 0.05, 0] })
    .add(cyl(0.05, 0.045, 0.08, 10), steelD, { p: [0, 0.29, 0] })
    .add(tube(chain, 0.018, 0.018, 5, 30), steelD)
    .add(sphere(0.19, 14, 12), steelD, { p: [0, 1.05, 0] });
  for (let i = 0; i < 14; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / 14);
    const th = i * 2.4;
    const d = new THREE.Vector3(Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    const e = new THREE.Euler().setFromQuaternion(q);
    k.add(cone(0.04, 0.16, 5), steel, { p: [d.x * 0.2, 1.05 + d.y * 0.2, d.z * 0.2], r: [e.x, e.y, e.z] });
  }
  grip(k, 0.24, -0.06, 0.038);
  return { root: mk(k, mat), length: 1.25 };
}

function buildRapier(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(bladeShape([[-0.016, 0.2], [-0.012, 1.3], [0, 1.45], [0.012, 1.3], [0.016, 0.2]], 0.008, 0.006), steel)
    .add(new THREE.SphereGeometry(0.1, 16, 10, 0, PI * 2, 0, PI / 2), gold, { p: [0, 0.18, 0], r: [PI, 0, 0], s: [1, 0.55, 1] })
    .add(tube([[0.04, 0.2, 0], [0.12, 0.08, 0.02], [0.05, -0.08, 0.02]], 0.01, 0.01, 5, 10), gold)
    .add(tube([[-0.04, 0.2, 0], [-0.13, 0.12, -0.02], [-0.06, -0.06, 0]], 0.01, 0.01, 5, 10), gold)
    .add(sphere(0.035, 10, 8), gold, { p: [0, -0.07, 0] });
  grip(k, 0.18, 0.06, 0.024);
  return { root: mk(k, mat), length: 1.45 };
}

// -------- Fernkampfmodelle (Frame: Griff = Ursprung, +z = vorne, +y = oben)
function buildBow(mat: THREE.Material): WeaponModel {
  const top: [number, number, number][] = [
    [0, 0, 0.11],
    [0, 0.16, 0.1],
    [0, 0.32, 0.04],
    [0, 0.44, -0.06],
    [0, 0.5, -0.127],
    [0, 0.53, -0.1],
  ];
  const bot = top.map(([x, y, z]) => [x, -y, z] as [number, number, number]);
  const k = new Kit()
    .add(tube(top, 0.026, 0.01, 7, 16), wood)
    .add(tube(bot, 0.026, 0.01, 7, 16), wood)
    .add(cyl(0.032, 0.032, 0.17, 10), leather, { p: [0, 0, 0.11] })
    .add(sphere(0.018, 8, 6), gold, { p: [0, 0.5, -0.127] })
    .add(sphere(0.018, 8, 6), gold, { p: [0, -0.5, -0.127] });
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 0, 0.6) };
}

function buildCrossbow(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(box(0.08, 0.1, 0.78, 0.02), wood, { p: [0, -0.02, 0.1] })
    .add(box(0.06, 0.16, 0.2, 0.02), woodD, { p: [0, -0.1, -0.22], r: [0.4, 0, 0] })
    .add(tube([[0, 0, 0.42], [0.2, 0, 0.38], [0.38, 0, 0.28], [0.44, 0, 0.2]], 0.03, 0.014, 6, 12), steelD)
    .add(tube([[0, 0, 0.42], [-0.2, 0, 0.38], [-0.38, 0, 0.28], [-0.44, 0, 0.2]], 0.03, 0.014, 6, 12), steelD)
    .add(box(0.5, 0.008, 0.008, 0.002), { c: 0xe8e2d0, r: 0.8 }, { p: [0, 0.02, 0.2] })
    .add(cyl(0.012, 0.012, 0.5, 6), wood, { p: [0, 0.05, 0.25], r: [PI / 2, 0, 0] })
    .add(cone(0.03, 0.08, 5), glow(0xffe2a0, 1.5), { p: [0, 0.05, 0.52], r: [PI / 2, 0, 0] })
    .add(box(0.14, 0.04, 0.1, 0.01), gold, { p: [0, 0.0, 0.42] });
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 0.05, 0.6) };
}

function staffBase(k: Kit, top = 0.9): Kit {
  return k
    .add(tube([[0, -0.95, 0], [0.02, -0.3, 0], [-0.015, 0.3, 0], [0, top, 0]], 0.028, 0.024, 7, 16), woodD)
    .add(torus(0.032, 0.01, 4, 12), gold, { p: [0, 0.0, 0], r: [PI / 2, 0, 0] })
    .add(cone(0.03, 0.12, 6), gold, { p: [0, -1.0, 0], r: [PI, 0, 0] });
}

function buildFireStaff(mat: THREE.Material): WeaponModel {
  const k = staffBase(new Kit())
    .add(sphere(0.1, 14, 10), glow(0xff6a1a, 3.2), { p: [0, 1.06, 0] });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI * 2;
    k.add(tube([[0, 0.9, 0], [Math.cos(a) * 0.12, 1.0, Math.sin(a) * 0.12], [Math.cos(a) * 0.06, 1.2, Math.sin(a) * 0.06]], 0.018, 0.004, 5, 8), gold);
  }
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 1.06, 0) };
}

function buildFrostScepter(mat: THREE.Material): WeaponModel {
  const ice: Surf = { c: 0xa8e8ff, r: 0.12, m: 0.2, e: 1.2, v: 0.1 };
  const k = staffBase(new Kit(), 0.85)
    .add(new THREE.OctahedronGeometry(0.11), ice, { p: [0, 1.05, 0], s: [0.8, 1.8, 0.8] })
    .add(new THREE.OctahedronGeometry(0.06), ice, { p: [0.1, 0.95, 0], r: [0, 0, -0.6], s: [0.7, 1.8, 0.7] })
    .add(new THREE.OctahedronGeometry(0.06), ice, { p: [-0.09, 0.96, 0.03], r: [0, 0, 0.6], s: [0.7, 1.6, 0.7] })
    .add(torus(0.06, 0.015, 5, 14), gold, { p: [0, 0.86, 0], r: [PI / 2, 0, 0] });
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 1.1, 0) };
}

function buildStormScepter(mat: THREE.Material): WeaponModel {
  const k = staffBase(new Kit(), 0.85)
    .add(tube([[0, 0.85, 0], [0.12, 0.98, 0], [0.1, 1.2, 0]], 0.022, 0.006, 5, 10), gold)
    .add(tube([[0, 0.85, 0], [-0.12, 0.98, 0], [-0.1, 1.2, 0]], 0.022, 0.006, 5, 10), gold)
    .add(sphere(0.075, 14, 10), glow(0x7fd0ff, 3.5), { p: [0, 1.04, 0] });
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 1.04, 0) };
}

function buildNecroStaff(mat: THREE.Material): WeaponModel {
  const k = staffBase(new Kit(), 0.82)
    .add(ell(0.1, 0.11, 0.12), bone, { p: [0, 0.98, 0.02] })
    .add(box(0.12, 0.05, 0.1, 0.02), bone, { p: [0, 0.9, 0.05] })
    .add(sphere(0.022, 8, 6), glow(0x7dff9a, 4), { p: [0.04, 1.0, 0.12] })
    .add(sphere(0.022, 8, 6), glow(0x7dff9a, 4), { p: [-0.04, 1.0, 0.12] })
    .add(tube([[0.08, 1.02, 0], [0.18, 1.12, -0.05], [0.16, 1.26, -0.12]], 0.02, 0.003, 5, 8), bone)
    .add(tube([[-0.08, 1.02, 0], [-0.18, 1.12, -0.05], [-0.16, 1.26, -0.12]], 0.02, 0.003, 5, 8), bone);
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 1.0, 0.1) };
}

function buildShardWand(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(cyl(0.022, 0.03, 0.5, 8), { c: 0x3a2050, r: 0.5 }, { p: [0, 0.05, 0] })
    .add(torus(0.03, 0.01, 4, 12), gold, { p: [0, 0.3, 0], r: [PI / 2, 0, 0] })
    .add(new THREE.OctahedronGeometry(0.07), glow(0xff7ae0, 2.5), { p: [0, 0.4, 0], s: [0.8, 1.6, 0.8] })
    .add(new THREE.OctahedronGeometry(0.035), glow(0xff7ae0, 2), { p: [0.05, 0.34, 0], r: [0, 0, -0.5], s: [0.7, 1.5, 0.7] });
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 0.42, 0) };
}

function buildThrowAxe(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(cyl(0.022, 0.026, 0.5, 8), wood, { p: [0, 0.12, 0] })
    .add(bladeShape([[0.02, 0.4], [0.16, 0.46], [0.2, 0.32], [0.14, 0.24], [0.02, 0.3]], 0.014, 0.01), steel)
    .add(box(0.05, 0.12, 0.05, 0.01), steelD, { p: [0, 0.35, 0] });
  return { root: mk(k, mat), length: 0.5, muzzle: new THREE.Vector3(0, 0.3, 0) };
}

function buildJavelin(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(cyl(0.022, 0.022, 1.6, 8), wood, { p: [0, 0.2, 0] })
    .add(bladeShape([[-0.04, 0.98], [0, 1.25], [0.04, 0.98]], 0.012, 0.01), glow(0xffd27a, 1.8))
    .add(torus(0.026, 0.008, 4, 10), gold, { p: [0, 0.95, 0], r: [PI / 2, 0, 0] });
  return { root: mk(k, mat), length: 1.25, muzzle: new THREE.Vector3(0, 0.6, 0) };
}

function buildChakram(mat: THREE.Material): WeaponModel {
  const k = new Kit()
    .add(torus(0.2, 0.02, 6, 32), steel, { p: [0, 0.22, 0], r: [0, PI / 2, 0] })
    .add(torus(0.15, 0.012, 5, 28), glow(0x9fe8ff, 2.2), { p: [0, 0.22, 0], r: [0, PI / 2, 0] });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2;
    k.add(cone(0.035, 0.12, 4), steel, { p: [0, 0.22 + Math.cos(a) * 0.24, Math.sin(a) * 0.24], r: [-a, 0, 0] });
  }
  return { root: mk(k, mat), length: 0.4, muzzle: new THREE.Vector3(0, 0.22, 0) };
}

// ------------------------------------------------------------ Schmiedewaffen
function buildFist(mat: THREE.Material): WeaponModel {
  const bronze: Surf = { c: 0x8a5a34, r: 0.3, m: 0.9, v: 0.08 };
  const k = new Kit()
    // Stulpe, Handrücken, vier Knöchel
    .add(cyl(0.11, 0.085, 0.24, 10), bronze, { p: [0, -0.04, 0] })
    .add(torus(0.108, 0.022, 6, 18), gold, { p: [0, -0.13, 0], r: [PI / 2, 0, 0] })
    .add(box(0.25, 0.2, 0.21, 0.06), steelD, { p: [0, 0.15, 0] })
    .add(box(0.21, 0.07, 0.23, 0.02), bronze, { p: [0, 0.14, 0] })
    .add(new THREE.OctahedronGeometry(0.05), glow(0xffa02a, 3.2), { p: [0, 0.13, 0.125], s: [1, 1.3, 0.6] });
  for (let i = 0; i < 4; i++) {
    k.add(sphere(0.042, 8, 6), steel, { p: [-0.087 + i * 0.058, 0.27, 0] });
    k.add(cone(0.026, 0.09, 5), steel, { p: [-0.087 + i * 0.058, 0.33, 0] });
  }
  return { root: mk(k, mat), length: 0.42 };
}

function buildVoidblade(mat: THREE.Material): WeaponModel {
  const dark: Surf = { c: 0x1c1230, r: 0.24, m: 0.85, v: 0.1 };
  const k = new Kit()
    .add(bladeShape([[-0.05, 0.22], [-0.11, 0.5], [-0.045, 0.62], [-0.075, 1.0], [-0.02, 1.62], [0.035, 1.18], [0.11, 1.02], [0.04, 0.9], [0.075, 0.45], [0.045, 0.22]], 0.014, 0.012), dark)
    .add(tube([[-0.01, 0.3, 0], [0.012, 0.7, 0], [-0.02, 1.05, 0], [-0.018, 1.5, 0]], 0.016, 0.006, 5, 18), glow(0xc86aff, 3.4))
    .add(new THREE.OctahedronGeometry(0.075), glow(0x9a3aff, 3), { p: [0, 0.2, 0], s: [1, 1.2, 0.7] })
    .add(torus(0.11, 0.014, 6, 22), dark, { p: [0, 0.2, 0] })
    .add(cone(0.03, 0.24, 4), dark, { p: [0.17, 0.27, 0], r: [0, 0, -1.1] })
    .add(cone(0.03, 0.24, 4), dark, { p: [-0.17, 0.27, 0], r: [0, 0, 1.1] })
    .add(new THREE.OctahedronGeometry(0.04), glow(0xc86aff, 2.4), { p: [0, -0.08, 0] });
  grip(k, 0.24, 0.05, 0.028, { c: 0x241636, r: 0.7 });
  return { root: mk(k, mat), length: 1.62 };
}

function buildDragonfang(mat: THREE.Material): WeaponModel {
  const fang: Surf = { c: 0xe8dcc0, r: 0.36, m: 0.1, v: 0.12 };
  const red: Surf = { c: 0x6a1a14, r: 0.3, m: 0.7 };
  const k = new Kit()
    .add(bladeShape([[-0.1, 0.34], [-0.13, 0.95], [-0.08, 1.45], [0.04, 1.8], [0.24, 2.06], [0.2, 1.66], [0.17, 1.2], [0.13, 0.34]], 0.05, 0.03), fang)
    .add(tube([[-0.02, 0.4, 0.045], [-0.02, 1.0, 0.045], [0.04, 1.5, 0.045], [0.17, 1.88, 0.045]], 0.024, 0.008, 5, 18), glow(0xff4a12, 3))
    .add(tube([[-0.02, 0.4, -0.045], [-0.02, 1.0, -0.045], [0.04, 1.5, -0.045], [0.17, 1.88, -0.045]], 0.024, 0.008, 5, 18), glow(0xff4a12, 3))
    .add(box(0.46, 0.11, 0.14, 0.04), red, { p: [0, 0.3, 0] })
    .add(cone(0.05, 0.26, 5), fang, { p: [0.28, 0.36, 0], r: [0, 0, -0.9] })
    .add(cone(0.05, 0.26, 5), fang, { p: [-0.28, 0.36, 0], r: [0, 0, 0.9] })
    .add(new THREE.OctahedronGeometry(0.07), glow(0xff7a1a, 3.4), { p: [0, 0.3, 0.09] })
    .add(new THREE.OctahedronGeometry(0.07), red, { p: [0, -0.16, 0], s: [1, 1.5, 1] });
  grip(k, 0.42, 0.04, 0.042, { c: 0x2a100c, r: 0.75 });
  return { root: mk(k, mat), length: 2.06 };
}

function buildRepeater(mat: THREE.Material): WeaponModel {
  const brass: Surf = { c: 0xb8893a, r: 0.3, m: 0.9, v: 0.06 };
  const k = new Kit()
    .add(box(0.14, 0.13, 0.52, 0.03), woodD, { p: [0, -0.04, -0.02] })
    .add(box(0.06, 0.17, 0.11, 0.02), leather, { p: [0, -0.15, -0.14], r: [0.35, 0, 0] })
    .add(cyl(0.12, 0.12, 0.09, 12), brass, { p: [0, 0.02, 0.16], r: [PI / 2, 0, 0] })
    .add(cyl(0.11, 0.11, 0.07, 12), steelD, { p: [0, 0.02, 0.56], r: [PI / 2, 0, 0] })
    .add(cyl(0.028, 0.028, 0.6, 8), steelD, { p: [0, 0.02, 0.36], r: [PI / 2, 0, 0] })
    .add(torus(0.09, 0.012, 5, 18), glow(0xb07aff, 3), { p: [0, 0.02, 0.22] })
    .add(box(0.08, 0.1, 0.16, 0.02), brass, { p: [0, 0.12, -0.03] })
    .add(new THREE.OctahedronGeometry(0.035), glow(0xb07aff, 3), { p: [0, 0.19, -0.03] });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2;
    k.add(cyl(0.022, 0.022, 0.5, 6), steel, { p: [Math.cos(a) * 0.07, 0.02 + Math.sin(a) * 0.07, 0.44], r: [PI / 2, 0, 0] });
  }
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 0.02, 0.74) };
}

function buildCannon(mat: THREE.Material): WeaponModel {
  const bronze: Surf = { c: 0x7a4e2a, r: 0.34, m: 0.9, v: 0.1 };
  const k = new Kit()
    .add(cyl(0.15, 0.12, 0.68, 14), bronze, { p: [0, 0.03, 0.2], r: [PI / 2, 0, 0] })
    .add(torus(0.17, 0.032, 8, 20), gold, { p: [0, 0.03, 0.54] })
    .add(torus(0.14, 0.022, 6, 20), steelD, { p: [0, 0.03, 0.24] })
    .add(torus(0.133, 0.022, 6, 20), steelD, { p: [0, 0.03, -0.02] })
    .add(sphere(0.13, 12, 10), bronze, { p: [0, 0.03, -0.14] })
    .add(cyl(0.11, 0.11, 0.02, 14), glow(0xff8a2a, 2.6), { p: [0, 0.03, 0.555], r: [PI / 2, 0, 0] })
    .add(box(0.1, 0.14, 0.34, 0.03), wood, { p: [0, -0.14, -0.02] })
    .add(box(0.07, 0.18, 0.1, 0.02), leather, { p: [0, -0.26, -0.12], r: [0.35, 0, 0] })
    .add(torus(0.152, 0.01, 4, 24), glow(0xffa04a, 2.4), { p: [0, 0.03, 0.4] });
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 0.03, 0.66) };
}

function buildFrostOrb(mat: THREE.Material): WeaponModel {
  const ice: Surf = { c: 0xbff0ff, r: 0.08, m: 0.15, e: 1.5, v: 0.08 };
  const k = staffBase(new Kit(), 0.8)
    .add(sphere(0.12, 18, 14), ice, { p: [0, 1.1, 0] })
    .add(torus(0.19, 0.014, 6, 30), gold, { p: [0, 1.1, 0], r: [PI / 2.4, 0.4, 0] })
    .add(torus(0.23, 0.01, 6, 34), glow(0x8fe6ff, 3), { p: [0, 1.1, 0], r: [PI / 1.7, -0.5, 0] });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * PI * 2;
    k.add(tube([[0, 0.8, 0], [Math.cos(a) * 0.14, 0.94, Math.sin(a) * 0.14], [Math.cos(a) * 0.16, 1.1, Math.sin(a) * 0.16]], 0.018, 0.004, 5, 8), gold);
  }
  return { root: mk(k, mat), length: 1, muzzle: new THREE.Vector3(0, 1.1, 0) };
}

// --------------------------------------------------------------- Katalog
export const WEAPONS: WeaponDef[] = [
  // ---------------- Startwaffen
  {
    id: 'sword',
    name: 'Klinge der Dämmerung',
    icon: 'w-sword',
    desc: 'Ausgewogenes Langschwert mit Dreierkombo.',
    special: 'Halten: Klingenwirbel (360°)',
    cat: 'melee',
    rarity: 'common',
    color: 0x9fe8ff,
    melee: { style: 'slash', dmg: 28, range: 3.05, arc: 68, dur: 0.34, cd: 0.38, knock: 5.5, charge: 0.8, heavy: 'whirl', heavyMult: 2.35 },
    build: buildSword,
  },
  {
    id: 'bow',
    name: 'Jägerbogen',
    icon: 'w-bow',
    desc: 'Präziser Bogen – voll gespannt durchschlägt er dicht stehende Gegner.',
    special: 'Halten: stärkerer Pfeil, trifft auch den direkt dahinter',
    cat: 'ranged',
    rarity: 'common',
    color: 0x8ff2e0,
    ranged: { proj: 'arrow', pose: 'bow', dmg: 32, speed: 62, count: 1, spread: 0.05, pierce: 0, charge: 0.82, chargedMult: 1.8, chargedGraze: 1 },
    build: buildBow,
  },

  // ---------------- Nahkampf
  {
    id: 'daggers',
    name: 'Schattenzwillinge',
    icon: 'w-daggers',
    desc: 'Zwei Dolche für blitzschnelle Stichfolgen. Erhöhte Krit-Chance.',
    special: 'Halten: Schattenwirbel – 6 rasende Stiche',
    cat: 'melee',
    rarity: 'rare',
    color: 0xb07aff,
    offhand: true,
    melee: { style: 'dual', dmg: 13, range: 2.35, arc: 55, dur: 0.17, cd: 0.16, knock: 2.5, charge: 0.6, heavy: 'flurry', heavyMult: 0.95, onHit: { crit: 0.12 } },
    build: buildDagger,
  },
  {
    id: 'hammer',
    name: 'Bergbrecher',
    icon: 'w-hammer',
    desc: 'Gewaltiger Kriegshammer: langsam, aber jeder Schlag erschüttert den Boden.',
    special: 'Halten: Sprung & Erdbeben (betäubt)',
    cat: 'melee',
    rarity: 'rare',
    color: 0xffb24a,
    melee: { style: 'smash', dmg: 60, range: 3.0, arc: 55, dur: 0.6, cd: 0.8, knock: 14, charge: 1.0, heavy: 'slam', heavyMult: 2.4 },
    build: buildHammer,
  },
  {
    id: 'spear',
    name: 'Sturmspeer',
    icon: 'w-spear',
    desc: 'Enorme Reichweite mit schnellen, geraden Stößen.',
    special: 'Halten: Durchbohrender Sturmangriff',
    cat: 'melee',
    rarity: 'common',
    color: 0xffd27a,
    melee: { style: 'thrust', dmg: 30, range: 4.7, arc: 20, dur: 0.32, cd: 0.42, knock: 7, charge: 0.8, heavy: 'lunge', heavyMult: 2.1 },
    build: buildSpear,
  },
  {
    id: 'scythe',
    name: 'Seelenernter',
    icon: 'w-scythe',
    desc: 'Riesige Sense mit weitem Schwung. Raubt Leben.',
    special: 'Halten: Todeskreis – zieht Gegner heran',
    cat: 'melee',
    rarity: 'epic',
    color: 0xa070ff,
    melee: { style: 'sweep', dmg: 34, range: 3.7, arc: 115, dur: 0.52, cd: 0.62, knock: 3.5, charge: 0.9, heavy: 'reap', heavyMult: 2.2, onHit: { lifesteal: 0.06 } },
    build: buildScythe,
  },
  {
    id: 'katana',
    name: 'Mondklinge',
    icon: 'w-katana',
    desc: 'Rasiermesserscharfes Katana mit fließenden Schnitten.',
    special: 'Halten: Iai – Blitzschnitt durch alle Gegner',
    cat: 'melee',
    rarity: 'epic',
    color: 0xc8d8ff,
    melee: { style: 'slash', dmg: 26, range: 3.15, arc: 62, dur: 0.24, cd: 0.26, knock: 4, charge: 0.7, heavy: 'iai', heavyMult: 3.0, onHit: { crit: 0.06 } },
    build: buildKatana,
  },
  {
    id: 'berserk',
    name: 'Berserkeraxt',
    icon: 'w-berserk',
    desc: 'Doppelaxt für brutale Hiebe.',
    special: 'Halten: Wirbelsturm – du drehst dich durch die Horde',
    cat: 'melee',
    rarity: 'rare',
    color: 0xff5a3a,
    melee: { style: 'sweep', dmg: 44, range: 3.1, arc: 80, dur: 0.46, cd: 0.55, knock: 9, charge: 0.9, heavy: 'cyclone', heavyMult: 0.8 },
    build: buildBerserkAxe,
  },
  {
    id: 'ember',
    name: 'Glutklinge',
    icon: 'w-ember',
    desc: 'Glühendes Schwert – Treffer setzen Gegner in Brand.',
    special: 'Halten: Feuerwelle über den Boden',
    cat: 'melee',
    rarity: 'rare',
    color: 0xff7a2a,
    melee: { style: 'slash', dmg: 26, range: 3.0, arc: 68, dur: 0.32, cd: 0.4, knock: 5, charge: 0.85, heavy: 'firewave', heavyMult: 2.2, onHit: { burn: 0.4 } },
    build: buildEmberBlade,
  },
  {
    id: 'frost',
    name: 'Eisfang',
    icon: 'w-frost',
    desc: 'Kristallklinge – Treffer verlangsamen Gegner stark.',
    special: 'Halten: Frostnova (friert ein)',
    cat: 'melee',
    rarity: 'rare',
    color: 0x8ff2ff,
    melee: { style: 'slash', dmg: 24, range: 3.0, arc: 68, dur: 0.32, cd: 0.4, knock: 4, charge: 0.85, heavy: 'frostnova', heavyMult: 1.8, onHit: { slow: 0.45 } },
    build: buildFrostFang,
  },
  {
    id: 'stormmace',
    name: 'Sturmbringer',
    icon: 'w-stormmace',
    desc: 'Donnerstreitkolben – Blitze springen auf nahe Gegner über.',
    special: 'Halten: Gewitter – Blitze schlagen rundum ein',
    cat: 'melee',
    rarity: 'epic',
    color: 0x7fd0ff,
    melee: { style: 'smash', dmg: 36, range: 2.9, arc: 60, dur: 0.42, cd: 0.55, knock: 9, charge: 0.9, heavy: 'storm', heavyMult: 2.0, onHit: { chain: 2 } },
    build: buildStormMace,
  },
  {
    id: 'morningstar',
    name: 'Kettenmorgenstern',
    icon: 'w-morningstar',
    desc: 'Stachelkugel an der Kette – riesiger Radius und Rückstoß.',
    special: 'Halten: Kettenwirbel mit großer Reichweite',
    cat: 'melee',
    rarity: 'common',
    color: 0xd0c0a0,
    melee: { style: 'sweep', dmg: 40, range: 3.7, arc: 140, dur: 0.56, cd: 0.72, knock: 16, charge: 0.9, heavy: 'chainwhirl', heavyMult: 2.0 },
    build: buildMorningstar,
  },
  {
    id: 'rapier',
    name: 'Duellantenrapier',
    icon: 'w-rapier',
    desc: 'Elegante Stichwaffe – rasend schnell und sehr präzise.',
    special: 'Halten: Riposte – Stichhagel',
    cat: 'melee',
    rarity: 'common',
    color: 0xffe2a0,
    melee: { style: 'thrust', dmg: 20, range: 3.7, arc: 26, dur: 0.17, cd: 0.19, knock: 3, charge: 0.6, heavy: 'flurry', heavyMult: 1.0, onHit: { crit: 0.25 } },
    build: buildRapier,
  },

  // ---------------- Fernkampf
  {
    id: 'crossbow',
    name: 'Belagerungsarmbrust',
    icon: 'w-crossbow',
    desc: 'Schwere Bolzen durchschlagen mehrere Gegner.',
    special: 'Halten: Explosivbolzen',
    cat: 'ranged',
    rarity: 'rare',
    color: 0xffe2a0,
    ranged: { proj: 'bolt', pose: 'crossbow', dmg: 55, speed: 95, count: 1, spread: 0.04, pierce: 2, charge: 1.1, chargedMult: 1.6, chargedExplode: 3.6 },
    build: buildCrossbow,
  },
  {
    id: 'throwaxe',
    name: 'Wurfbeile',
    icon: 'w-throwaxe',
    desc: 'Rotierende Wurfbeile in hohem Bogen.',
    special: 'Halten: drei Beile auf einmal',
    cat: 'ranged',
    rarity: 'common',
    color: 0xd8e0e8,
    ranged: { proj: 'axe', pose: 'throw', dmg: 36, speed: 32, count: 1, spread: 0.14, pierce: 1, gravity: 9, charge: 0.6, chargedMult: 1.3, chargedCount: 3 },
    build: buildThrowAxe,
  },
  {
    id: 'firestaff',
    name: 'Glutstab',
    icon: 'w-firestaff',
    desc: 'Schleudert explodierende Feuerbälle, die Gegner verbrennen.',
    special: 'Halten: Meteor mit riesiger Explosion',
    cat: 'ranged',
    rarity: 'epic',
    color: 0xff6a1a,
    ranged: { proj: 'fireball', pose: 'staff', dmg: 30, speed: 30, count: 1, spread: 0.08, pierce: 0, explode: 2.8, charge: 1.0, chargedMult: 2.2, chargedExplode: 5.5, onHit: { burn: 0.3 } },
    build: buildFireStaff,
  },
  {
    id: 'frostscepter',
    name: 'Frostzepter',
    icon: 'w-frostscepter',
    desc: 'Feuert einen Fächer aus Eissplittern, die verlangsamen.',
    special: 'Halten: Eislanze durchbohrt alles',
    cat: 'ranged',
    rarity: 'rare',
    color: 0x8ff2ff,
    ranged: { proj: 'shard', pose: 'staff', dmg: 16, speed: 55, count: 3, spread: 0.16, pierce: 0, charge: 0.8, chargedMult: 3.2, chargedCount: 1, chargedPierce: 99, chargedProj: 'lance', onHit: { slow: 0.4 } },
    build: buildFrostScepter,
  },
  {
    id: 'stormscepter',
    name: 'Sturmzepter',
    icon: 'w-stormscepter',
    desc: 'Ruft Kettenblitze, die von Gegner zu Gegner springen.',
    special: 'Halten: Blitzsturm mit vielen Sprüngen',
    cat: 'ranged',
    rarity: 'epic',
    color: 0x7fd0ff,
    ranged: { proj: 'lightning', pose: 'staff', dmg: 24, speed: 0, count: 1, spread: 0, pierce: 0, chain: 3, charge: 0.9, chargedMult: 1.6, chargedChain: 7 },
    build: buildStormScepter,
  },
  {
    id: 'javelin',
    name: 'Sonnenspeer',
    icon: 'w-javelin',
    desc: 'Wurfspeer aus Licht – durchschlägt jeden Gegner in seiner Bahn.',
    special: 'Halten: Speer explodiert in Licht',
    cat: 'ranged',
    rarity: 'rare',
    color: 0xffd27a,
    ranged: { proj: 'javelin', pose: 'throw', dmg: 58, speed: 58, count: 1, spread: 0.04, pierce: 99, gravity: 4, charge: 1.0, chargedMult: 1.8, chargedExplode: 4 },
    build: buildJavelin,
  },
  {
    id: 'chakram',
    name: 'Mondsichel-Chakram',
    icon: 'w-chakram',
    desc: 'Springt zwischen Gegnern hin und her und kehrt zurück.',
    special: 'Halten: doppelt so viele Sprünge',
    cat: 'ranged',
    rarity: 'epic',
    color: 0x9fe8ff,
    ranged: { proj: 'chakram', pose: 'throw', dmg: 26, speed: 30, count: 1, spread: 0, pierce: 0, bounce: 4, returns: true, charge: 0.7, chargedMult: 1.4, chargedBounce: 8 },
    build: buildChakram,
  },
  {
    id: 'necrostaff',
    name: 'Totenkopfstab',
    icon: 'w-necrostaff',
    desc: 'Entsendet zielsuchende Seelenschädel.',
    special: 'Halten: Schwarm aus 6 Schädeln',
    cat: 'ranged',
    rarity: 'rare',
    color: 0x7dff9a,
    ranged: { proj: 'skull', pose: 'staff', dmg: 15, speed: 17, count: 2, spread: 0.35, pierce: 0, homing: 4.5, charge: 0.9, chargedMult: 1.2, chargedCount: 6 },
    build: buildNecroStaff,
  },
  {
    id: 'shardwand',
    name: 'Splitterstab',
    icon: 'w-shardwand',
    desc: 'Dauerfeuer aus Kristallsplittern, solange du die Taste hältst.',
    special: 'Dauerfeuer (kein Aufladen)',
    cat: 'ranged',
    rarity: 'common',
    color: 0xff7ae0,
    ranged: { proj: 'crystal', pose: 'staff', dmg: 9, speed: 70, count: 1, spread: 0.05, pierce: 0, charge: 0, rate: 9, chargedMult: 1 },
    build: buildShardWand,
  },

  // ---------------- Schmiedewaffen (nur in der Schmiede freischaltbar)
  {
    id: 'fists',
    name: 'Titanenfäuste',
    icon: 'w-fists',
    desc: 'Runenhandschuhe: rasende Hiebfolgen mit gewaltigem Rückstoß.',
    special: 'Halten: Aufwärtshaken schleudert alles hoch, dann Bodenschlag',
    cat: 'melee',
    rarity: 'epic',
    forged: true,
    color: 0xffa02a,
    offhand: true,
    melee: { style: 'dual', dmg: 21, range: 2.55, arc: 66, dur: 0.19, cd: 0.17, knock: 7.5, charge: 0.65, heavy: 'uppercut', heavyMult: 2.1 },
    build: buildFist,
  },
  {
    id: 'voidblade',
    name: 'Leerenklinge',
    icon: 'w-voidblade',
    desc: 'Eine Klinge aus Nichts. Treffer lähmen die Schritte der Horde.',
    special: 'Halten: Leerenriss – saugt eine Schneise zusammen und zerreißt sie',
    cat: 'melee',
    rarity: 'epic',
    forged: true,
    color: 0xc86aff,
    melee: { style: 'slash', dmg: 33, range: 3.3, arc: 72, dur: 0.3, cd: 0.34, knock: 4, charge: 0.85, heavy: 'rift', heavyMult: 2.6, onHit: { slow: 0.25 } },
    build: buildVoidblade,
  },
  {
    id: 'dragonfang',
    name: 'Drachenzahn',
    icon: 'w-dragonfang',
    desc: 'Zweihandklinge aus einem Drachenkiefer. Jeder Hieb räumt auf.',
    special: 'Halten: Drachenodem – du fegst mit Feueratem über das Feld',
    cat: 'melee',
    rarity: 'epic',
    forged: true,
    color: 0xff5a1a,
    melee: { style: 'sweep', dmg: 58, range: 3.9, arc: 105, dur: 0.56, cd: 0.68, knock: 12, charge: 1.0, heavy: 'breath', heavyMult: 0.55, onHit: { burn: 0.25 } },
    build: buildDragonfang,
  },
  {
    id: 'repeater',
    name: 'Funkenrepetierer',
    icon: 'w-repeater',
    desc: 'Drehlauf-Armbrust: läuft an und wird immer schneller.',
    special: 'Halten: Dauerfeuer, das auf das Dreifache hochdreht',
    cat: 'ranged',
    rarity: 'epic',
    forged: true,
    color: 0xb07aff,
    ranged: { proj: 'bolt', pose: 'crossbow', dmg: 13, speed: 82, count: 1, spread: 0.11, pierce: 0, charge: 0, rate: 5, spinup: 15, chargedMult: 1 },
    build: buildRepeater,
  },
  {
    id: 'cannon',
    name: 'Runenkanone',
    icon: 'w-cannon',
    desc: 'Schwere Kugeln, gewaltige Explosionen – der Rückstoß wirft dich nach hinten.',
    special: 'Halten: Belagerungsschuss mit riesigem Sprengradius',
    cat: 'ranged',
    rarity: 'epic',
    forged: true,
    color: 0xff8a2a,
    ranged: { proj: 'cannonball', pose: 'crossbow', dmg: 72, speed: 40, count: 1, spread: 0.03, pierce: 0, gravity: 7, explode: 3.6, charge: 1.15, chargedMult: 1.9, chargedExplode: 5.8, recoil: 1 },
    build: buildCannon,
  },
  {
    id: 'frostorb',
    name: 'Winterauge',
    icon: 'w-frostorb',
    desc: 'Schickt schwebende Frostkugeln los, die alles in ihrer Nähe mit Eisblitzen schocken.',
    special: 'Halten: große Kugel, die am Ende zerbirst',
    cat: 'ranged',
    rarity: 'epic',
    forged: true,
    color: 0x8fe6ff,
    ranged: { proj: 'orb', pose: 'staff', dmg: 17, speed: 9, count: 1, spread: 0.05, pierce: 999, charge: 0.9, chargedMult: 1.7, chargedExplode: 4.5, onHit: { slow: 0.35 } },
    build: buildFrostOrb,
  },
  ...arsenal,
];

export const STARTER_WEAPONS = ['sword', 'bow'];

export function weaponById(id: string): WeaponDef {
  const w = WEAPONS.find((x) => x.id === id);
  if (!w) throw new Error(`Unbekannte Waffe ${id}`);
  return w;
}

const W_RARITY: Record<WeaponRarity, number> = { common: 50, rare: 34, epic: 16 };

/** Zieht bis zu `count` Waffen, die der Spieler noch nicht besitzt. `locked`: noch nicht geschmiedet. */
export function rollWeapons(owned: string[], count = 3, locked: string[] = []): WeaponDef[] {
  const free = (w: WeaponDef) => !owned.includes(w.id) && !STARTER_WEAPONS.includes(w.id) && !locked.includes(w.id);
  const pool = WEAPONS.filter(free);
  const out: WeaponDef[] = [];
  // möglichst mindestens eine Nah- und eine Fernkampfwaffe anbieten
  while (out.length < count && pool.length > 0) {
    let total = 0;
    for (const w of pool) total += W_RARITY[w.rarity];
    let r = Math.random() * total;
    let idx = 0;
    for (let i = 0; i < pool.length; i++) {
      r -= W_RARITY[pool[i].rarity];
      if (r <= 0) {
        idx = i;
        break;
      }
    }
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }
  if (out.length === 3 && out.every((w) => w.cat === out[0].cat)) {
    const other = WEAPONS.filter((w) => w.cat !== out[0].cat && free(w));
    if (other.length) out[2] = other[Math.floor(Math.random() * other.length)];
  }
  return out;
}
