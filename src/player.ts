import { arsenalHeavy, arsenalPose, quickAccent } from './arsenalMelee';
import { Cape } from './cape';
import * as THREE from 'three';
import type { Game } from './game';
import { buildHeroLook, KNIGHT_RIM, type HeroLook, type LookState } from './heroLooks';
import type { HeroId } from './heroes';
import type { HitKind } from './effects';
import type { Controls } from './input';
import { angleDelta, clamp, damp, dampAngle, easeOutCubic, lerp } from './math';
import {
  box,
  cone,
  cyl,
  ell,
  folds,
  Kit,
  lathe,
  limb,
  makeCharMaterial,
  Rig,
  sphere,
  torus,
  tube,
  type Surf,
  type V3,
} from './models';
import type { Enemy } from './enemies';
import { ForgeState, modById, type ModId } from './forge';
import { makeGlowTexture } from './textures';
import { lightField } from './render/lightField';
import type { SuperPoseKind } from './supers';
import { WeaponTrail } from './trail';
import { STARTER_WEAPONS, weaponById, type HeavyKind, type MeleeStyle, type ProjKind, type WeaponDef, type WeaponModel } from './weapons';

/** Zweihändig geführte Waffen (linke Hand greift mit). */
const TWO_HANDED = new Set(['hammer', 'scythe', 'spear', 'dragonfang']);

/** Anteil der vollen Spannung, den ein aufgeladener Fernkampfschuss mindestens braucht. */
export const MIN_RANGED_CHARGE = 0.5;

export interface Pose {
  ax: number;
  ay: number;
  az: number;
  f: number;
  wx: number;
  wz: number;
  lax: number;
  lay: number;
  laz: number;
  lf: number;
  lwx: number;
  twist: number;
  lean: number;
  hop: number;
  /** Ausfallstellung der Beine */
  stance: number;
}

export interface Key {
  t: number;
  p: Partial<Pose>;
  /** Ankunft an dieser Pose mit schnellem Ease-out (Schlagmoment) */
  snap?: boolean;
}

export interface Attack {
  heavy: boolean;
  style: MeleeStyle;
  kind: HeavyKind | 'quick';
  t: number;
  dur: number;
  side: number;
  step: number;
  scale: number;
  hits: number[];
  hitIdx: number;
  hitSet: Set<number>;
  tickT: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  dashDir: THREE.Vector3;
  finisher: boolean;
  /** ab diesem Fortschritt darf der nächste Angriff beginnen */
  cancelAt: number;
  /** Strecke des Ausfallschritts zum Ziel */
  lunge: number;
}

function newAttack(heavy: boolean, style: MeleeStyle, kind: HeavyKind | 'quick', dur: number, side: number, step: number, scale: number, hits: number[]): Attack {
  return {
    heavy,
    style,
    kind,
    t: 0,
    dur,
    side,
    step,
    scale,
    hits,
    hitIdx: 0,
    hitSet: new Set<number>(),
    tickT: 0,
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
    dashDir: new THREE.Vector3(),
    finisher: false,
    cancelAt: 1,
    lunge: 0,
  };
}

/** Zeitpunkt (0..1), an dem die Klinge losschnellt. */
function strikeStart(a: Attack): number {
  if (a.finisher) return a.style === 'smash' ? 0.36 : a.style === 'slash' ? 0.27 : a.style === 'thrust' ? 0.26 : a.style === 'sweep' ? 0.12 : 0.22;
  return a.style === 'smash' ? 0.31 : a.style === 'sweep' ? 0.18 : 0.14;
}

function smooth(u: number): number {
  return u * u * (3 - 2 * u);
}

/** Haltungen während einer Superattacke (überblenden die normale Pose). */
function superTarget(kind: SuperPoseKind, phase: number, aimPitch: number, base: Pose): Pose {
  const PI = Math.PI;
  const raise: Partial<Pose> = { ax: -3.05, ay: 0.05, az: 0.15, f: -0.05, wx: PI, wz: 0, lax: -2.55, lay: 0.25, laz: -0.35, lf: -0.4, twist: 0, lean: -0.14, hop: 0, stance: 0.45 };
  switch (kind) {
    case 'raise':
      return { ...base, ...raise };
    case 'plunge': {
      const down: Partial<Pose> = { ax: -0.35, ay: 0, az: 0.05, f: -0.35, wx: PI + 0.12, wz: 0, lax: -0.55, lay: 0.65, laz: -0.1, lf: -0.65, twist: 0, lean: 0.58, hop: -0.26, stance: 1 };
      return mix({ ...base, ...raise }, { ...base, ...down }, smooth(clamp((phase - 0.45) / 0.55, 0, 1)));
    }
    case 'iai':
      return { ...base, ax: 0.4, ay: -0.9, az: 0.1, f: -0.4, wx: PI - 0.2, wz: 0, lax: -0.9, lay: 0.6, lf: -1.2, twist: -0.6, lean: 0.35, hop: -0.22, stance: 1 };
    case 'slash': {
      const sd = phase % 2 ? 1 : -1;
      return { ...base, ax: -1.4, ay: sd * 1.6, az: 0.2, f: -0.05, wx: PI - 0.15, wz: sd * 0.4, twist: sd * 0.6, lean: 0.25, stance: 0.85 };
    }
    default:
      return { ...base, ax: -1.5 - aimPitch, ay: -0.32, az: -0.1, f: -0.1, wx: PI / 2, wz: 0, lax: -1.5 - aimPitch, lay: 0.32, laz: 0.1, lf: -0.1, twist: -0.1, lean: 0.1, stance: 0.7 };
  }
}

function mix(a: Pose, b: Pose, k: number): Pose {
  const o = { ...a };
  for (const key of Object.keys(o) as (keyof Pose)[]) o[key] = a[key] + (b[key] - a[key]) * k;
  return o;
}

function distToSegment2D(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const len2 = abx * abx + abz * abz || 0.0001;
  const t = clamp(((p.x - a.x) * abx + (p.z - a.z) * abz) / len2, 0, 1);
  return Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z);
}


export interface PlayerStats {
  maxHp: number;
  hpRegen: number;
  moveSpeed: number;
  swordDamage: number;
  swordRange: number;
  attackSpeed: number;
  critChance: number;
  critMult: number;
  bowDamage: number;
  bowChargeSpeed: number;
  multishot: number;
  pierce: number;
  lifesteal: number;
  magnet: number;
  knockback: number;
  xpGain: number;
  dashCooldown: number;
  damageReduction: number;
}

export const BASE_STATS: PlayerStats = {
  maxHp: 120,
  hpRegen: 0,
  moveSpeed: 7.4,
  swordDamage: 28,
  swordRange: 2.8,
  attackSpeed: 1,
  critChance: 0.08,
  critMult: 1.8,
  bowDamage: 32,
  bowChargeSpeed: 1,
  multishot: 0,
  pierce: 0,
  lifesteal: 0,
  magnet: 3.4,
  knockback: 1,
  xpGain: 1,
  dashCooldown: 1.5,
  damageReduction: 0,
};


/** Spezialangriffe, die keinen eigenen Schwungbogen zeichnen – nur sie bekommen die Klingenspur */
const BLADE_TRAIL = new Set<HeavyKind | 'quick'>(['chime', 'fan', 'maul', 'tide', 'slam', 'firewave', 'frostnova', 'storm']);

/** Handlungen, die im Koop übertragen werden */
export type HeroAct = 'quick' | 'heavy' | 'draw' | 'loose' | 'lower' | 'dash';

/** Steuerung eines Abbilds: gefüllt aus den Meldungen des Mitspielers */
export interface MimicControls extends Controls {
  left: boolean;
  right: boolean;
  leftPressed: boolean;
  rightPressed: boolean;
  dash: [number, number] | null;
}

export class Player {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly facing = new THREE.Vector3(0, 0, -1);
  yaw = Math.PI;

  stats: PlayerStats = { ...BASE_STATS };
  hp = BASE_STATS.maxHp;
  level = 1;
  xp = 0;
  xpNext = 22;
  pendingLevels = 0;
  upgrades: Record<string, number> = {};
  dead = false;
  /** Haltung während einer Superattacke (null = keine) */
  superPose: { kind: SuperPoseKind; k: number; phase: number; lift: number } | null = null;
  /** Leuchtfarbe der Waffe während der Superattacke */
  superGlow = 0xffffff;
  /** Cheat: kein Schaden */
  god = false;
  /** Gelände der Welt: Tempo (Wasser, Schnee), Haftung (Eis), Höhe über dem Boden (Sprungpilz) */
  terrainSpeed = 1;
  grip = 1;
  lift = 0;

  invuln = 0;
  dashT = 0;
  dashCdT = 0;
  readonly dashDir = new THREE.Vector3();

  // ---- Waffen
  /** Besessene Waffen (Slots 1–0) */
  inventory: string[] = [...STARTER_WEAPONS];
  meleeIdx = 0;
  rangedIdx = 1;
  private modelCache = new Map<string, { model: WeaponModel; mat: THREE.MeshStandardMaterial }>();
  private meleeModel!: WeaponModel;
  private meleeMat!: THREE.MeshStandardMaterial;
  private offModel: WeaponModel | null = null;
  private rangedModel!: WeaponModel;
  private rangedMat!: THREE.MeshStandardMaterial;
  private rangedMuzzle = new THREE.Object3D();
  private meleeTip = new THREE.Object3D();
  private meleeBase = new THREE.Object3D();
  private offTip = new THREE.Object3D();
  private offBase = new THREE.Object3D();
  private offHolder = new THREE.Group();
  private throwHolder = new THREE.Group();
  private trail!: WeaponTrail;
  private trail2!: WeaponTrail;
  private equipPop = 0;
  /** Größe der Nahkampfwaffe (Titanenklinge) */
  private giant = 1;
  /** Anlaufen der Drehlauf-Waffen (0..1) */
  private spin = 0;
  /** Waffenstufen aus der Schmiede: Schadensfaktor je Waffe */
  levelMult: (weaponId: string) => number = () => 1;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();

  // ---- Nahkampf
  private holding = false;
  private holdT = 0;
  private buffer = 0;
  private swordCharging = false;
  /** Ladung des laufenden Sägewurfs */
  private sawCharge = 0;
  swordCharge = 0;
  private swordCd = 0;
  private atk: Attack | null = null;
  private comboStep = 0;
  private comboT = 0;
  private dualSide = 1;
  private spinAngle = 0;
  private attackYaw = 0;
  private riposteT = 0;
  private ghostT = 0;

  // ---- Fernkampf
  bowDrawing = false;
  bowCharge = 0;
  private autoT = 0;
  private throwT = -1;
  private kick = 0;
  /** Vertikaler Zielwinkel (rad), für die Bogen-Pose */
  private aimPitch = 0;

  /** Erst ab der Mindestladung löst Loslassen einen Schuss aus (Dauerfeuer ist immer bereit). */
  get rangedReady(): boolean {
    if (!this.bowDrawing) return false;
    return this.rangedDef.ranged!.charge <= 0 || this.bowCharge >= MIN_RANGED_CHARGE;
  }

  // Effekte
  private walkPhase = 0;
  private time = 0;
  private showcasing = false;
  private chargeFxT = 0;
  private hurtFlash = 0;

  // Mesh-Referenzen
  private rig = new THREE.Group();
  private armR = new THREE.Group();
  private armL = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private cape = new Cape();
  private swordMesh = new THREE.Group();
  private swordGlow!: THREE.Sprite;
  private bowGroup = new THREE.Group();
  private bowPivot = new THREE.Group();
  private bowBack = new THREE.Group();
  private bowArrow!: THREE.Group;
  private bowGlow!: THREE.Sprite;
  private stringTop!: THREE.Mesh;
  private stringBot!: THREE.Mesh;
  private bodyMat!: THREE.MeshStandardMaterial;
  private foreL = new THREE.Group();
  private foreR = new THREE.Group();
  private shinL = new THREE.Group();
  private shinR = new THREE.Group();
  private head!: THREE.Group;
  /** Untergrund unter dem Spieler (für Umhang und Sprung) */
  private groundY = 0;
  private slopeX = 0;
  private slopeZ = 0;

  private tmpMove = new THREE.Vector3();

  // ---- Helden (siehe heroLooks.ts / heroKits.ts)
  /** Aussehen des gewählten Helden; null = Stahlritter */
  look: HeroLook | null = null;
  private looks = new Map<HeroId, HeroLook | null>();
  private knightParts: THREE.Object3D[] = [];
  private scene!: THREE.Scene;
  private lookState: LookState = { t: 0, dt: 0, speed: 0, phase: 0, showcasing: false, dashing: false, calm: true, power: 0, boost: false, charges: 0, effects: null };
  /** Vom Helden gesetzt: Lauftempo, Angriffstempo */
  heroSpeed = 1;
  heroHaste = 1;
  /** Zustand für Nebenanimationen (Glut, Sterne, Ladungen) */
  readonly heroGauge = { power: 0, boost: false, charges: 0 };
  private tmpV = new THREE.Vector3();

  /** Koop: meldet Handlungen, damit die Mitspieler sie nachspielen (siehe `replay`) */
  onAct: ((act: HeroAct, a: number, b: number) => void) | null = null;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.buildMesh();
    this.initWeapons(scene);
    scene.add(this.group);
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    scene.add(this.cape.group);
    this.group.updateMatrixWorld(true);
    this.cape.reset(this.rig.matrixWorld);
  }

  // ------------------------------------------------------------ Modell
  private buildMesh(): void {
    const g = this.rig;
    this.group.add(g);

    const PI = Math.PI;
    const steel: Surf = { c: 0x8f9da8, r: 0.25, m: 0.92, v: 0.05 };
    const steelD: Surf = { c: 0x3a4550, r: 0.34, m: 0.86, v: 0.06 };
    const polish: Surf = { c: 0xc6d1da, r: 0.17, m: 0.95, v: 0.04 };
    const mail: Surf = { c: 0x464d56, r: 0.6, m: 0.55, v: 0.14 };
    const gold: Surf = { c: 0xc59a3e, r: 0.25, m: 0.92, v: 0.04 };
    const tunic: Surf = { c: 0x1a3c50, r: 0.86, v: 0.12 };
    const leather: Surf = { c: 0x5c3b23, r: 0.65, v: 0.15 };
    const leatherD: Surf = { c: 0x32231a, r: 0.72 };
    const crimson: Surf = { c: 0x8a1f30, r: 0.85, v: 0.15 };
    const crimsonD: Surf = { c: 0x501422, r: 0.9 };
    const enamel: Surf = { c: 0x4fd8c8, r: 0.3, m: 0.4, e: 0.75, v: 0 };
    const voidS: Surf = { c: 0x0b1016, r: 0.45, m: 0.25, v: 0 };
    const eye: Surf = { c: 0x9ffbea, r: 0.25, e: 1.35, v: 0 };

    this.bodyMat = makeCharMaterial(0x8fd8ff, 0.55, THREE.FrontSide, 0.55);
    const R = new Rig(this.bodyMat, true);

    // ---- Schlanke Rüstung: Waffenrock, Küras, Hüftgürtel, Wappenrock
    const skirt = folds(
      lathe([[0, 0.63], [0.247, 0.63], [0.236, 0.71], [0.204, 0.82], [0.181, 0.92], [0.17, 0.99], [0, 0.995]], 26),
      9,
      0.045,
      0.63,
      0.95,
    );
    const gambeson = lathe([[0, 0.97], [0.176, 0.97], [0.188, 1.05], [0.2, 1.12], [0.207, 1.17], [0, 1.18]], 24);
    const cuirass = lathe(
      [[0, 1.15], [0.202, 1.15], [0.225, 1.19], [0.25, 1.26], [0.266, 1.35], [0.262, 1.42], [0.226, 1.485], [0.152, 1.535], [0.11, 1.56], [0, 1.565]],
      26,
    );
    const body = new Kit()
      .add(skirt, tunic, { s: [1, 1, 0.82] })
      .add(gambeson, tunic, { s: [1, 1, 0.68] })
      .add(cuirass, steel, { s: [1, 1, 0.68] })
      .add(torus(0.207, 0.011, 6, 24), gold, { p: [0, 1.168, 0], r: [PI / 2, 0, 0], s: [1, 0.68, 1] })
      .add(box(0.145, 0.31, 0.028, 0.012), crimson, { p: [0, 0.782, 0.176], r: [-0.16, 0, 0] })
      .add(box(0.15, 0.026, 0.03, 0.012), gold, { p: [0, 0.642, 0.199], r: [-0.16, 0, 0] })
      .add(box(0.02, 0.24, 0.018, 0.008), gold, { p: [0, 0.79, 0.194], r: [-0.16, 0, 0] })
      .add(torus(0.182, 0.033, 7, 24), leather, { p: [0, 0.995, 0], r: [PI / 2, 0, 0], s: [1, 0.79, 1] })
      .add(box(0.078, 0.068, 0.032, 0.014), gold, { p: [0, 0.995, 0.165] })
      .add(new THREE.OctahedronGeometry(0.024), enamel, { p: [0, 0.995, 0.185], s: [1, 1.2, 0.4] })
      .add(box(0.028, 0.2, 0.032, 0.012), polish, { p: [0, 1.275, 0.169], r: [0.154, 0, 0] })
      .add(torus(0.044, 0.011, 6, 20), gold, { p: [0, 1.435, 0.181] })
      .add(new THREE.OctahedronGeometry(0.03), enamel, { p: [0, 1.435, 0.193], s: [1, 1.15, 0.5] })
      .add(torus(0.125, 0.032, 7, 24), steelD, { p: [0, 1.532, 0], r: [PI / 2, 0, 0], s: [1, 0.84, 1] })
      .add(torus(0.132, 0.009, 5, 24), gold, { p: [0, 1.512, 0], r: [PI / 2, 0, 0], s: [1, 0.84, 1] });
    R.mesh(g, body);

    // ---- Köcher an der Hüfte
    const quiver = R.joint(g, 'quiver', [0.225, 0.95, -0.12], [0.35, 0, -0.25]);
    const qk = new Kit()
      .add(cyl(0.065, 0.055, 0.48, 12), leather)
      .add(torus(0.066, 0.012, 5, 14), gold, { p: [0, 0.22, 0], r: [PI / 2, 0, 0] })
      .add(torus(0.06, 0.012, 5, 14), gold, { p: [0, -0.2, 0], r: [PI / 2, 0, 0] });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const x = Math.cos(a) * 0.03;
      const z = Math.sin(a) * 0.03;
      qk.add(cyl(0.007, 0.007, 0.2, 5), leatherD, { p: [x, 0.3, z] });
      qk.add(box(0.045, 0.09, 0.004, 0.001), { c: i % 2 ? 0xe8e2d0 : 0x4fd8c8, r: 0.8 }, { p: [x, 0.36, z], r: [0, a, 0] });
    }
    R.mesh(quiver, qk);

    // ---- Kopf mit Ritterhelm, Visier und Federbusch
    const head = R.joint(g, 'head', [0, 1.73, 0.01]);
    this.head = head;
    const plume = (x: number, drop: number) =>
      tube(
        [
          [x * 0.55, 0.218 - drop, 0.035],
          [x, 0.28 - drop, -0.03],
          [x, 0.29 - drop, -0.125],
          [x * 0.7, 0.238 - drop, -0.22],
          [x * 0.4, 0.13 - drop, -0.295],
        ],
        0.05 - drop * 0.6,
        0.012,
        8,
        14,
      );
    R.mesh(
      head,
      new Kit()
        .add(cyl(0.082, 0.098, 0.14, 14), mail, { p: [0, -0.12, -0.01] })
        .add(ell(0.158, 0.166, 0.178, 22, 16), steel, { p: [0, 0.058, -0.018] })
        .add(ell(0.138, 0.105, 0.152, 20, 12), steelD, { p: [0, -0.022, 0.028] })
        .add(ell(0.112, 0.023, 0.034), voidS, { p: [0, 0.046, 0.14] })
        .add(box(0.032, 0.009, 0.012, 0.004), eye, { p: [0.048, 0.046, 0.171], r: [0, 0, 0.28] })
        .add(box(0.032, 0.009, 0.012, 0.004), eye, { p: [-0.048, 0.046, 0.171], r: [0, 0, -0.28] })
        .add(box(0.024, 0.145, 0.034, 0.01), polish, { p: [0, 0.015, 0.163], r: [0.05, 0, 0] })
        .add(box(0.244, 0.04, 0.064, 0.018), steel, { p: [0, 0.088, 0.126], r: [0.26, 0, 0] })
        .add(torus(0.162, 0.0115, 6, 26), gold, { p: [0, 0.078, -0.016], r: [PI / 2, 0, 0], s: [1, 1.07, 1] })
        .addMirrored(() => sphere(0.018, 8, 6), gold, { p: [0.142, 0.022, 0.045] })
        .addMirrored(() => ell(0.011, 0.011, 0.008, 8, 6), voidS, { p: [0.028, -0.058, 0.164] })
        .addMirrored(() => ell(0.011, 0.011, 0.008, 8, 6), voidS, { p: [0.047, -0.04, 0.164] })
        .add(plume(0, 0), crimson, { s: [0.8, 1, 1] })
        .add(plume(0.036, 0.01), crimsonD)
        .add(plume(-0.036, 0.01), crimson)
        .add(torus(0.044, 0.011, 6, 16), gold, { p: [0, 0.216, 0.012], r: [PI / 2, 0, 0], s: [1, 1.25, 1] }),
    );

    // ---- Arme: schlanke Ärmel, geteilte Schulterplatten, Vambraces
    const upper = new Kit()
      .add(ell(0.118, 0.096, 0.125, 18, 12), steel, { p: [0, 0.035, 0] })
      .add(ell(0.1, 0.066, 0.108, 16, 10), steelD, { p: [0, -0.05, 0] })
      .add(torus(0.106, 0.01, 5, 20), gold, { p: [0, -0.018, 0], r: [PI / 2, 0, 0], s: [1, 1.07, 1] })
      .add(limb(0.058, 0.05, 0.29), tunic)
      .build();
    const fore = new Kit()
      .add(limb(0.05, 0.042, 0.27), leatherD)
      .add(ell(0.058, 0.055, 0.058), steelD, { p: [0, -0.012, 0] })
      .add(cyl(0.06, 0.048, 0.19, 14), steel, { p: [0, -0.11, 0] })
      .add(torus(0.051, 0.009, 5, 16), gold, { p: [0, -0.205, 0], r: [PI / 2, 0, 0] })
      .add(ell(0.052, 0.064, 0.056), leatherD, { p: [0, -0.292, 0.005] })
      .add(ell(0.022, 0.036, 0.024), leatherD, { p: [0, -0.278, 0.055], r: [0.6, 0, 0] })
      .build();
    this.armR.position.set(0.38, 1.45, 0);
    this.armL.position.set(-0.38, 1.45, 0);
    g.add(this.armR, this.armL);
    for (const [arm, foreJ] of [
      [this.armR, this.foreR],
      [this.armL, this.foreL],
    ] as const) {
      const m = new THREE.Mesh(upper, this.bodyMat);
      m.castShadow = true;
      arm.add(m);
      foreJ.position.set(0, -0.3, 0);
      arm.add(foreJ);
      const f = new THREE.Mesh(fore, this.bodyMat);
      f.castShadow = true;
      foreJ.add(f);
    }

    // ---- Beine: Beinplatten, spitze Knie, schlanke Schienen, Sabatons
    const thigh = new Kit()
      .add(limb(0.08, 0.068, 0.41), mail)
      .add(
        lathe([[0.069, -0.39], [0.072, -0.35], [0.075, -0.28], [0.08, -0.17], [0.086, -0.09], [0.083, -0.05]], 10, -1.75, 3.5),
        steel,
      )
      .add(torus(0.086, 0.012, 5, 18), leather, { p: [0, -0.075, 0], r: [PI / 2, 0, 0] })
      .add(box(0.02, 0.25, 0.026, 0.01), polish, { p: [0, -0.2, 0.068], r: [-0.02, 0, 0] })
      .build();
    const shin = new Kit()
      .add(limb(0.064, 0.054, 0.36), mail)
      .add(lathe([[0, -0.35], [0.058, -0.335], [0.07, -0.26], [0.064, -0.18], [0.07, -0.09], [0.073, -0.025], [0, 0.005]], 16), steel)
      .add(ell(0.068, 0.08, 0.072, 14, 10), steel, { p: [0, 0, 0.048] })
      .add(sphere(0.018, 8, 6), gold, { p: [0, 0, 0.114] })
      .add(box(0.096, 0.08, 0.19, 0.03), steel, { p: [0, -0.39, 0.055] })
      .add(ell(0.054, 0.05, 0.08), steel, { p: [0, -0.39, 0.145] })
      .add(box(0.104, 0.03, 0.28, 0.012), leatherD, { p: [0, -0.43, 0.07] })
      .build();
    this.legL.position.set(-0.135, 0.86, 0);
    this.legR.position.set(0.135, 0.86, 0);
    g.add(this.legL, this.legR);
    for (const [leg, shinJ] of [
      [this.legL, this.shinL],
      [this.legR, this.shinR],
    ] as const) {
      const m = new THREE.Mesh(thigh, this.bodyMat);
      m.castShadow = true;
      leg.add(m);
      shinJ.position.set(0, -0.42, 0);
      leg.add(shinJ);
      const s = new THREE.Mesh(shin, this.bodyMat);
      s.castShadow = true;
      shinJ.add(s);
    }

    // ---- Spangen, an denen der Umhang hängt (der Stoff selbst: cape.ts)
    R.mesh(
      g,
      new Kit()
        .add(box(0.36, 0.055, 0.045, 0.02), steelD, { p: [0, 1.535, -0.175] })
        .add(box(0.11, 0.04, 0.035, 0.015), crimson, { p: [0, 1.535, -0.2] })
        .addMirrored(() => sphere(0.032, 10, 8), gold, { p: [0.175, 1.535, -0.19] }),
    );

    // alles bisher Gebaute gehört zum Ritter und wird für andere Helden ausgeblendet
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) this.knightParts.push(o);
    });

    // ---- Waffenhalter (Arme drehen in der Reihenfolge Gieren → Heben → Abspreizen)
    this.armR.rotation.order = 'YXZ';
    this.armL.rotation.order = 'YXZ';
    this.foreR.add(this.swordMesh);
    this.swordMesh.position.set(0, -0.31, 0.02);
    this.swordMesh.rotation.x = Math.PI / 2;
    this.foreL.add(this.offHolder);
    this.offHolder.position.set(0, -0.31, 0.02);
    this.offHolder.rotation.x = Math.PI / 2;
    this.foreR.add(this.throwHolder);
    this.throwHolder.position.set(0, -0.31, 0.02);
    this.throwHolder.rotation.x = Math.PI / 2;

    const glowTex = makeGlowTexture();
    this.swordGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: 0xffd27a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }),
    );
    this.swordGlow.scale.setScalar(1.6);

    // ---- Fernkampfhand (dreht mit dem Zielwinkel um die linke Schulter)
    this.bowPivot.position.set(-0.36, 1.42, 0);
    g.add(this.bowPivot);
    this.bowGroup.position.set(0, -0.12, 0.44);
    this.bowGroup.visible = false;
    this.bowPivot.add(this.bowGroup);
    const stringMat = new THREE.MeshBasicMaterial({ color: 0xe8e2d0 });
    const strGeo = new THREE.CylinderGeometry(0.005, 0.005, 1, 4);
    this.stringTop = new THREE.Mesh(strGeo, stringMat);
    this.stringBot = new THREE.Mesh(strGeo, stringMat);
    this.bowGroup.add(this.stringTop, this.stringBot);

    // Pfeil (Gruppe: Schaft, Spitze, Federn); Nocke bei z = -0.45
    this.bowArrow = new THREE.Group();
    const ak = new Kit()
      .add(cyl(0.011, 0.011, 0.9, 6), { c: 0x8a6a44, r: 0.7 }, { r: [PI / 2, 0, 0] })
      .add(cone(0.032, 0.12, 6), { ...steel, e: 0.6, c: 0xdff8ff }, { p: [0, 0, 0.5], r: [PI / 2, 0, 0] });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      ak.add(box(0.004, 0.035, 0.12, 0.001), { c: 0x4fd8c8, r: 0.8, e: 0.4 }, { p: [Math.cos(a) * 0.02, Math.sin(a) * 0.02, -0.36], r: [0, 0, a] });
    }
    this.bowArrow.add(new THREE.Mesh(ak.build(), this.bodyMat));
    this.bowArrow.position.set(0, 0, 0.24);
    this.bowGroup.add(this.bowArrow);
    this.bowGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: 0x8ff2e0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }),
    );
    this.bowGlow.position.set(0, 0, 0.6);
    this.bowGlow.scale.setScalar(1.2);
    this.bowGroup.add(this.bowGlow);
    this.updateBowString(-0.21);

    // Halter auf dem Rücken
    this.bowBack.position.set(0.03, 1.21, -0.205);
    this.bowBack.rotation.set(0.12, 0, 0.55);
    g.add(this.bowBack);

    // Ruhepose
    this.armR.rotation.set(-0.15, 0, 0.1);
    this.armL.rotation.set(0, 0, -0.1);
  }

  /** Sehne als zwei Segmente von den Bogenspitzen zur Pfeilnocke. */
  private updateBowString(nockZ: number): void {
    const nz = Math.min(-0.127, nockZ);
    for (const [m, ty] of [
      [this.stringTop, 0.5],
      [this.stringBot, -0.5],
    ] as const) {
      const dy = ty;
      const dz = -0.127 - nz;
      const len = Math.hypot(dy, dz);
      m.position.set(0, dy / 2, nz + dz / 2);
      m.scale.set(1, len, 1);
      m.rotation.set(Math.atan2(dz, dy), 0, 0);
    }
  }

  /** Richtet die Pfeilachse vom Bogen aus auf den Zielpunkt unter dem Fadenkreuz. */
  private aimBowAt(game: Game): void {
    const pivot = this.bowPivot.position;
    const gy = this.bowGroup.position.y;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const wx = game.aimPoint.x - this.pos.x;
    const wy = game.aimPoint.y - this.pos.y - pivot.y;
    const wz = game.aimPoint.z - this.pos.z;
    const tx = cy * wx - sy * wz - pivot.x;
    const ty = wy;
    const tz = sy * wx + cy * wz - pivot.z;
    let pitch = -this.aimPitch;
    let yaw = 0;
    for (let i = 0; i < 3; i++) {
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const vx = tx;
      const vy = ty - gy * cp;
      const vz = tz - gy * sp;
      const inv = 1 / (Math.hypot(vx, vy, vz) || 1);
      yaw = Math.asin(clamp(vx * inv, -1, 1));
      pitch = Math.atan2(-vy, vz);
    }
    this.bowPivot.rotation.set(pitch, yaw, 0);
  }

  /** Weltposition des gezeichneten Pfeils; der Schuss startet dort, wo der Pfeil sichtbar liegt. */
  private bowArrowOrigin(out: THREE.Vector3): THREE.Vector3 {
    const g = this.bowGroup;
    out.set(0, g.position.y, g.position.z + g.scale.z * this.bowArrow.position.z);
    out.applyEuler(this.bowPivot.rotation);
    out.x += this.bowPivot.position.x;
    out.y += this.bowPivot.position.y;
    out.z += this.bowPivot.position.z;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const lx = out.x;
    const lz = out.z;
    out.x = this.pos.x + cy * lx + sy * lz;
    out.y += this.pos.y;
    out.z = this.pos.z - sy * lx + cy * lz;
    return out;
  }

  // -------------------------------------------------------------- Helden
  /** Wechselt Figur, Stoff und Haltung. Waffen, Animationen und Angriffe bleiben dieselben. */
  setHero(id: HeroId): void {
    let look = this.looks.get(id);
    if (look === undefined) {
      look = buildHeroLook(id, this.joints, this.bodyMat);
      if (look) for (const c of look.capes) this.scene.add(c.group);
      this.looks.set(id, look);
    }
    for (const other of this.looks.values()) other?.setVisible(other === look);
    for (const part of this.knightParts) part.visible = !look;
    this.cape.group.visible = !look;
    this.look = look;
    this.heroSpeed = this.heroHaste = 1;
    this.heroGauge.power = this.heroGauge.charges = 0;
    this.heroGauge.boost = false;

    const sx = look?.shoulder ?? 0.38;
    const sy = look?.shoulderY ?? 1.45;
    const hip = look?.hip ?? 0.135;
    this.armR.position.set(sx, sy, 0);
    this.armL.position.set(-sx, sy, 0);
    this.legL.position.x = -hip;
    this.legR.position.x = hip;
    this.head.position.y = look?.headY ?? 1.73;
    this.legL.rotation.z = this.legR.rotation.z = 0;
    this.bowPivot.position.x = -(sx - 0.02);
    this.group.scale.setScalar(look?.scale ?? 1);
    (this.bodyMat.userData.rim as { value: THREE.Color }).value.setHex(look?.rim ?? KNIGHT_RIM).multiplyScalar(0.55);

    this.group.updateMatrixWorld(true);
    for (const c of this.capes) c.reset(this.rig.matrixWorld);
    this.fitCape();
  }

  /** Der Stoff, den die aktuelle Figur trägt */
  private get capes(): readonly Cape[] {
    return this.look ? this.look.capes : [this.cape];
  }

  /** Gelenke, an denen die Heldenmodelle hängen */
  get joints() {
    const { rig, head, armR, foreR, armL, foreL, legL, shinL, legR, shinR, bowPivot, bowBack } = this;
    return { rig, head, armR, foreR, armL, foreL, legL, shinL, legR, shinR, bowPivot, bowBack };
  }

  /** Ein Schlag der ausgerüsteten Waffe nur zum Ansehen (Heldenhalle) */
  previewSwing(): void {
    if (this.atk) return;
    const style = this.meleeDef.melee!.style;
    this.comboStep = (this.comboStep + 1) % 3;
    const dur = (style === 'smash' ? 0.95 : style === 'sweep' ? 0.8 : 0.6) / Math.sqrt(this.stats.attackSpeed);
    this.atk = newAttack(false, style, 'quick', dur, this.comboStep % 2 ? -1 : 1, this.comboStep, 1, []);
    this.atk.finisher = this.comboStep === 2;
  }

  // -------------------------------------------------------------- Logik
  update(dt: number, input: Controls, game: Game): void {
    this.time += dt;
    if (this.hurtFlash > 0) {
      this.hurtFlash -= dt;
      const k = Math.max(0, this.hurtFlash / 0.18) * 0.55;
      this.bodyMat.emissive.setRGB(0.9 * k, 0.1 * k, 0.1 * k);
      this.bodyMat.emissiveIntensity = 1;
      this.cape.flash(k);
      this.look?.flash(k);
    }

    if (this.dead) {
      this.rig.rotation.x = damp(this.rig.rotation.x, -1.35, 6, dt);
      this.rig.position.y = damp(this.rig.position.y, 0.25, 5, dt);
      this.group.position.copy(this.pos);
      this.updateCape(dt, false);
      return;
    }

    const stats = this.stats;
    this.invuln = Math.max(0, this.invuln - dt);
    this.dashCdT = Math.max(0, this.dashCdT - dt);
    if (stats.hpRegen > 0 && this.hp < stats.maxHp) {
      this.hp = Math.min(stats.maxHp, this.hp + stats.hpRegen * dt);
    }

    // ---- Bewegung relativ zur Kamera
    const cy = game.cameraYaw;
    const fwdX = -Math.sin(cy);
    const fwdZ = -Math.cos(cy);
    const rightX = Math.cos(cy);
    const rightZ = -Math.sin(cy);
    let ix = input.moveX;
    let iz = input.moveY;
    if (input.down('KeyW') || input.down('ArrowUp')) iz += 1;
    if (input.down('KeyS') || input.down('ArrowDown')) iz -= 1;
    if (input.down('KeyD') || input.down('ArrowRight')) ix += 1;
    if (input.down('KeyA') || input.down('ArrowLeft')) ix -= 1;
    const move = this.tmpMove.set(fwdX * iz + rightX * ix, 0, fwdZ * iz + rightZ * ix);
    const mag = move.length();
    if (mag > 1) move.divideScalar(mag);
    const superLock = !!this.superPose;
    if (superLock) move.set(0, 0, 0);

    // ---- Sprint / Ausweichrolle
    const mimicDash = (input as Partial<MimicControls>).dash;
    if (mimicDash) move.set(mimicDash[0], 0, mimicDash[1]);
    const dashPressed = !!mimicDash || input.pressed('Space') || input.pressed('ShiftLeft') || input.pressed('ShiftRight');
    if (dashPressed && this.dashCdT <= 0 && !superLock) {
      if (move.lengthSq() > 0) this.dashDir.copy(move);
      else this.dashDir.copy(this.facing);
      // im letzten Moment ausgewichen?
      const perfect = game.checkPerfectDodge();
      const blade = this.has('sprint');
      this.dashT = blade ? 0.24 : 0.2;
      this.dashCdT = (blade ? 0.55 : stats.dashCooldown) * (perfect ? 0.35 : 1);
      this.invuln = Math.max(this.invuln, perfect ? 0.6 : blade ? 0.24 : 0.36);
      if (blade) game.forgeMelee.sprintStart(game);
      this.ghostT = 0;
      game.audio.dash();
      game.effects.ring(this.pos, this.look?.rim ?? 0x9fe8ff, 0.4, 2.3, 0.35, 0.55, true);
      game.effects.dust(this.pos, 7, 0.6);
      game.punch(2.2);
      this.onAct?.('dash', perfect ? 1 : 0, Math.atan2(this.dashDir.x, this.dashDir.z));
      if (perfect) game.onPerfectDodge();
      game.relics.onDash(game);
      // laufende Aufladung / Angriff abbrechen (außer Spezialangriffen)
      if (!(this.atk && this.atk.heavy)) this.cancelMelee();
      game.hero.onDash(perfect);
    }

    if (this.dashT > 0) {
      this.dashT -= dt;
      this.vel.set(this.dashDir.x * 27, 0, this.dashDir.z * 27);
      game.effects.trail(this.tmpB.set(this.pos.x, this.pos.y + 0.9, this.pos.z), this.look?.rim ?? 0x7fdcff);
      this.ghostT -= dt;
      if (this.ghostT <= 0) {
        this.ghostT = 0.045;
        game.effects.afterimage(this.rig, this.look?.rim ?? 0x4fc8ff, 0.3);
      }
    } else {
      const slow = this.bowDrawing ? 0.55 : this.attackMoveFactor();
      const maxSpeed = stats.moveSpeed * slow * this.heroSpeed * this.terrainSpeed;
      const lambda = 14 * this.grip;
      this.vel.x = damp(this.vel.x, move.x * maxSpeed, lambda, dt);
      this.vel.z = damp(this.vel.z, move.z * maxSpeed, lambda, dt);
    }

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.riposteT = Math.max(0, this.riposteT - dt);
    game.world.resolve(this.pos, 0.45);
    this.pos.y = game.world.heightAt(this.pos.x, this.pos.z) + this.lift;

    // ---- Blickrichtung folgt der Kamera, beim Angriff dem Ziel
    const aim = game.aimDir;
    this.aimPitch = damp(this.aimPitch, Math.asin(clamp(aim.y, -1, 1)), 20, dt);
    const atk = this.atk;
    const locked = !!atk && !this.bowDrawing && atk.t < atk.dur * Math.min(0.8, atk.cancelAt);
    const castFree = this.superPose?.kind === 'cast';
    const yawTarget = superLock && !castFree ? this.yaw : locked ? this.attackYaw : Math.atan2(aim.x, aim.z);
    this.yaw += angleDelta(this.yaw, yawTarget) * (1 - Math.exp(-(locked ? 34 : 18) * dt));
    this.group.rotation.y = this.yaw;
    this.facing.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));

    // ---- Waffenwechsel (1–9, 0)
    for (let i = 0; i < 10 && !superLock; i++) {
      const key = i === 9 ? '0' : String(i + 1);
      if (input.pressed(`Digit${key}`) || input.pressed(`Numpad${key}`)) this.equip(i, game);
    }
    // ---- Nahkampf & Fernkampf
    if (!superLock) {
      this.updateMelee(dt, input, game);
      this.updateRanged(dt, input, game);
    }
    game.world.resolve(this.pos, 0.45);
    this.pos.y = game.world.heightAt(this.pos.x, this.pos.z) + this.lift;

    const w = game.world;
    this.groundY = w.heightAt(this.pos.x, this.pos.z);
    this.slopeX = (w.heightAt(this.pos.x + 0.6, this.pos.z) - this.groundY) / 0.6;
    this.slopeZ = (w.heightAt(this.pos.x, this.pos.z + 0.6) - this.groundY) / 0.6;

    this.group.position.copy(this.pos);
    this.animate(dt, game);
  }

  // ================================================================ Waffen
  get meleeDef(): WeaponDef {
    return weaponById(this.inventory[this.meleeIdx]);
  }

  get rangedDef(): WeaponDef {
    return weaponById(this.inventory[this.rangedIdx]);
  }

  private get meleeMult(): number {
    return (this.stats.swordDamage / BASE_STATS.swordDamage) * this.levelMult(this.meleeDef.id) * (this.has('gigant') ? 1.9 : 1);
  }

  /** Nahkampftempo inklusive Mutationen */
  private get swingSpeed(): number {
    return this.stats.attackSpeed * (this.has('gigant') ? 0.6 : 1) * this.heroHaste;
  }

  /** Mutationen aller Waffen (Die Schmiede) */
  readonly forge = new ForgeState();

  /** Trägt die gerade geführte Waffe der passenden Art diese Mutation? */
  has(id: ModId): boolean {
    return this.forge.has(modById(id).cat === 'melee' ? this.inventory[this.meleeIdx] : this.inventory[this.rangedIdx], id);
  }

  /** Grundschaden eines normalen Hiebs */
  get meleeDamage(): number {
    return this.meleeDef.melee!.dmg * this.meleeMult;
  }

  get meleeReach(): number {
    return this.meleeDef.melee!.range + this.rangeBonus;
  }

  get chargeLevel(): number {
    return this.swordCharge;
  }

  get bowReady(): boolean {
    return this.bowCharge >= MIN_RANGED_CHARGE;
  }

  /** Sprint sofort wieder bereit (Helden mit Ladungen erhalten eine zurück) */
  refundDash(game?: Game): void {
    this.dashCdT = 0;
    game?.hero.onDashRefund();
  }

  private get rangeBonus(): number {
    return this.stats.swordRange - BASE_STATS.swordRange + (this.has('gigant') ? this.meleeDef.melee!.range * 0.7 : 0);
  }

  private get rangedMult(): number {
    return this.stats.bowDamage / BASE_STATS.bowDamage;
  }

  private getModel(def: WeaponDef): { model: WeaponModel; mat: THREE.MeshStandardMaterial } {
    let c = this.modelCache.get(def.id);
    if (!c) {
      const mat = makeCharMaterial(def.color, 0.3, THREE.FrontSide, 0.3);
      c = { model: def.build(mat), mat };
      this.modelCache.set(def.id, c);
    }
    return c;
  }

  /** Erstellt die Trails (benötigt die Szene). */
  initWeapons(scene: THREE.Scene): void {
    this.trail = new WeaponTrail(scene);
    this.trail2 = new WeaponTrail(scene);
    this.equipMeleeModel();
    this.equipRangedModel();
  }

  private equipMeleeModel(): void {
    const def = this.meleeDef;
    for (const ch of [...this.swordMesh.children]) this.swordMesh.remove(ch);
    for (const ch of [...this.offHolder.children]) this.offHolder.remove(ch);
    const { model, mat } = this.getModel(def);
    this.meleeModel = model;
    this.meleeMat = mat;
    this.swordMesh.add(model.root);
    model.root.add(this.meleeBase, this.meleeTip, this.swordGlow);
    this.meleeBase.position.set(0, model.length * 0.34, 0);
    this.meleeTip.position.set(0, model.length, 0);
    this.swordGlow.position.set(0, model.length * 0.78, 0);
    (this.swordGlow.material as THREE.SpriteMaterial).color.setHex(def.color);
    this.trail.setColor(def.color, 1);
    this.offModel = null;
    if (def.offhand) {
      const key = `${def.id}#off`;
      let off = this.modelCache.get(key);
      if (!off) {
        off = { model: def.build(mat), mat };
        this.modelCache.set(key, off);
      }
      this.offModel = off.model;
      this.offHolder.add(off.model.root);
      off.model.root.add(this.offBase, this.offTip);
      this.offBase.position.set(0, off.model.length * 0.45, 0);
      this.offTip.position.set(0, off.model.length, 0);
      this.trail2.setColor(def.color, 1);
    }
  }

  private equipRangedModel(): void {
    const def = this.rangedDef;
    const { model, mat } = this.getModel(def);
    this.rangedModel?.root.removeFromParent();
    this.rangedModel = model;
    this.rangedMat = mat;
    model.root.add(this.rangedMuzzle);
    this.rangedMuzzle.position.copy(model.muzzle ?? new THREE.Vector3(0, 0, 0.6));
    (this.bowGlow.material as THREE.SpriteMaterial).color.setHex(def.color);
    this.placeRanged(false);
  }

  /** Hängt die Fernkampfwaffe in die Hand (beim Zielen) oder auf den Rücken. */
  private placeRanged(inHand: boolean): void {
    const r = this.rangedDef.ranged!;
    const root = this.rangedModel.root;
    root.removeFromParent();
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    root.scale.setScalar(1);
    const isBow = r.pose === 'bow';
    this.stringTop.visible = isBow;
    this.stringBot.visible = isBow;
    this.bowArrow.visible = isBow;
    if (inHand) {
      if (r.pose === 'throw') {
        this.throwHolder.add(root);
      } else {
        this.bowGroup.add(root);
        if (r.pose === 'crossbow') root.position.set(0.16, 0.02, -0.05);
        else if (r.pose === 'staff') {
          root.position.set(0, 0.08, -0.1);
          root.rotation.x = 0.18;
        }
      }
    } else {
      this.bowBack.add(root);
      if (isBow) root.rotation.y = Math.PI / 2;
      else if (r.pose === 'crossbow') root.rotation.set(Math.PI / 2, 0, 0);
      else if (r.pose === 'throw') root.position.set(0, -0.1, 0);
      if (r.pose === 'staff') root.scale.setScalar(0.85);
    }
    this.fitCape();
  }

  /** Misst, wie weit die Rückenwaffe absteht, damit der Umhang darüber fällt. */
  private fitCape(): void {
    this.rig.updateWorldMatrix(true, true);
    const toRig = this.rig.matrixWorld.clone().invert();
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let depth = 0.31;
    this.bowBack.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      m.multiplyMatrices(toRig, mesh.matrixWorld);
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        if (v.y > 0.6 && v.y < 1.5 && Math.abs(v.x) < 0.42) depth = Math.max(depth, -v.z + 0.035);
      }
    });
    for (const c of this.capes) c.backDepth = Math.min(0.42, depth);
  }

  /** Wechselt auf den Inventarplatz `i` (Zahlentasten). */
  equip(i: number, game: Game): void {
    if (i < 0 || i >= this.inventory.length) return;
    const def = weaponById(this.inventory[i]);
    if (def.cat === 'melee') {
      if (i === this.meleeIdx) return;
      this.meleeIdx = i;
      this.cancelMelee();
      this.equipMeleeModel();
    } else {
      if (i === this.rangedIdx) return;
      this.rangedIdx = i;
      this.bowDrawing = false;
      this.bowCharge = 0;
      this.equipRangedModel();
    }
    this.equipPop = 1;
    game.audio.uiClick();
    game.effects.burst(new THREE.Vector3(this.pos.x, this.pos.y + 1.2, this.pos.z), def.color, 12, 3, { up: 0.8, life: 0.45, size: 0.1, gravity: -2 });
    game.ui.weaponToast(def, i);
  }

  /** Startwaffen der Runde (aus der Schmiede). */
  resetLoadout(melee: string, ranged: string): void {
    this.cancelActions();
    this.inventory = [melee, ranged];
    this.meleeIdx = 0;
    this.rangedIdx = 1;
    this.equipMeleeModel();
    this.equipRangedModel();
  }

  /** Heldenwechsel mitten in der Runde: dessen Startwaffen gegen die neuen tauschen. */
  swapWeapons(map: Record<string, string>): void {
    this.cancelActions();
    this.inventory = this.inventory.map((id) => map[id] ?? id);
    this.equipMeleeModel();
    this.equipRangedModel();
  }

  /** Nimmt eine neue Waffe auf (optional anstelle von Platz `replace`) und rüstet sie aus. */
  addWeapon(id: string, game: Game, replace = -1): void {
    let idx: number;
    if (replace >= 0 && replace < this.inventory.length) {
      this.inventory[replace] = id;
      idx = replace;
      // falls eine aktive Waffe ersetzt wurde: Index der anderen Kategorie gültig halten
      const cat = weaponById(id).cat;
      if (replace === this.meleeIdx && cat !== 'melee') this.meleeIdx = this.inventory.findIndex((w) => weaponById(w).cat === 'melee');
      if (replace === this.rangedIdx && cat !== 'ranged') this.rangedIdx = this.inventory.findIndex((w) => weaponById(w).cat === 'ranged');
    } else {
      this.inventory.push(id);
      idx = this.inventory.length - 1;
    }
    const def = weaponById(id);
    if (def.cat === 'melee') this.meleeIdx = -1;
    else this.rangedIdx = -1;
    this.equip(idx, game);
    // nach Ersatz sicherstellen, dass die Modelle stimmen
    this.equipMeleeModel();
    this.equipRangedModel();
  }

  private cancelMelee(): void {
    this.holding = false;
    this.holdT = 0;
    this.swordCharging = false;
    this.swordCharge = 0;
    this.atk = null;
    this.buffer = 0;
  }

  private roll(base: number, critBonus = 0): { dmg: number; crit: boolean } {
    const crit = Math.random() < this.stats.critChance + critBonus;
    return { dmg: base * (crit ? this.stats.critMult : 1), crit };
  }

  // ============================================================ Nahkampf
  /**
   * Klick = sofortiger Schlag (mit Eingabepuffer). Halten lädt nach dem Schlag
   * den Spezialangriff auf.
   */
  private updateMelee(dt: number, input: Controls, game: Game): void {
    const m = this.meleeDef.melee!;
    this.comboT -= dt;
    this.swordCd = Math.max(0, this.swordCd - dt);
    this.buffer = Math.max(0, this.buffer - dt);

    if (input.leftPressed && !this.bowDrawing) {
      this.buffer = 0.4;
      this.holding = true;
      this.holdT = 0;
    }

    if (this.holding) {
      if (!input.left) {
        const wasCharging = this.swordCharging;
        const charge = this.swordCharge;
        this.holding = false;
        this.swordCharging = false;
        this.swordCharge = 0;
        if (wasCharging && charge >= 0.25) this.startHeavy(game, charge);
      } else {
        this.holdT += dt;
        if (!this.swordCharging && this.holdT >= 0.24 && this.canCancel()) {
          this.swordCharging = true;
          this.swordCharge = 0;
          this.atk = null;
          this.buffer = 0;
          game.audio.bowDraw();
        }
        if (this.swordCharging) this.updateCharge(dt, m.charge, game);
      }
    }

    const bladeOut = this.has('wurf') && game.forgeMelee.bladeAway;
    if (this.buffer > 0 && !this.swordCharging && !this.bowDrawing && this.swordCd <= 0 && this.canCancel() && !bladeOut) {
      this.buffer = 0;
      this.startQuick(input, game);
    }

    if (this.atk) this.stepAttack(dt, game);
  }

  /** Darf jetzt ein neuer Angriff den laufenden ablösen? */
  private canCancel(): boolean {
    const a = this.atk;
    return !a || a.t >= a.dur * a.cancelAt;
  }

  private updateCharge(dt: number, baseCharge: number, game: Game): void {
    const before = this.swordCharge;
    const chargeTime = (baseCharge * (this.has('siegel') ? 0.65 : 1)) / Math.sqrt(this.stats.attackSpeed);
    this.swordCharge = Math.min(1, this.swordCharge + dt / chargeTime);
    const col = this.meleeDef.color;
    this.chargeFxT -= dt;
    if (this.chargeFxT <= 0) {
      this.chargeFxT = 0.045;
      // Energie strömt zur Waffe
      this.meleeTip.getWorldPosition(this.tmpV);
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * 1.2 - 0.2;
      const r = 1.1 + Math.random() * 0.7;
      const ox = Math.cos(a) * r;
      const oy = b * r;
      const oz = Math.sin(a) * r;
      game.effects.sparks(this.tmpB.set(this.tmpV.x + ox, this.tmpV.y + oy, this.tmpV.z + oz), -ox, -oy, -oz, col, 1, 4.5, 0.05);
    }
    if (before < 1 && this.swordCharge >= 1) {
      this.meleeTip.getWorldPosition(this.tmpV);
      game.effects.glint(this.tmpV.x, this.tmpV.y, this.tmpV.z, this.meleeDef.color, 1.3, 0.22);
      game.effects.ring(this.pos, col, 2.6, 0.6, 0.3, 0.9, true);
      game.audio.charged();
      game.punch(-1.2);
    }
  }

  /**
   * Zielhilfe: wählt den Gegner, den man offensichtlich meint, und legt
   * Schlagrichtung und Ausfallschritt fest.
   */
  private aimAttack(a: Attack, input: Controls, game: Game, range: number, maxLunge: number): void {
    const cy = game.cameraYaw;
    let dirX = -Math.sin(cy);
    let dirZ = -Math.cos(cy);
    let best: Enemy | null = null;
    let bestScore = Infinity;
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      const dx = e.pos.x - this.pos.x;
      const dz = e.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz) || 0.0001;
      const gap = d - e.radius;
      if (gap > range + maxLunge) continue;
      const dot = (dx * dirX + dz * dirZ) / d;
      if (dot < (gap < range * 0.75 ? 0.1 : 0.5)) continue;
      const score = gap - dot * 3.5;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    let lunge = 0.35;
    if (best) {
      const dx = best.pos.x - this.pos.x;
      const dz = best.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz) || 0.0001;
      dirX = dx / d;
      dirZ = dz / d;
      lunge = clamp(d - best.radius - Math.min(range * 0.55, 1.7), 0, maxLunge);
    }
    // wer zurückweicht, wird nicht in den Gegner gezogen
    const mv = this.tmpMove;
    if (mv.x * dirX + mv.z * dirZ < -0.35 && input) lunge = 0;
    a.dashDir.set(dirX, 0, dirZ);
    a.lunge = lunge;
    this.attackYaw = Math.atan2(dirX, dirZ);
  }

  private startQuick(input: Controls, game: Game): void {
    this.onAct?.('quick', this.comboT > 0 ? this.comboStep + 1 : 0, -this.dualSide);
    // Klingentanz: nichts zu schwingen, die Klingen drehen nur kurz auf
    if (this.has('orbit')) {
      this.swordCd = 0.4;
      game.forgeMelee.orbitPulse(game);
      return;
    }
    const thrown = this.has('wurf');
    const def = this.meleeDef;
    const m = def.melee!;
    const spd = this.has('gigant') ? this.swingSpeed : Math.sqrt(this.swingSpeed);
    const steps = m.style === 'dual' ? 4 : 3;
    this.comboStep = this.comboT > 0 ? (this.comboStep + 1) % steps : 0;
    const step = this.comboStep;
    let side = step % 2 === 0 ? 1 : -1;
    if (m.style === 'dual') {
      this.dualSide = -this.dualSide;
      side = this.dualSide;
    }
    const finisher = step === steps - 1;
    const dur = (m.dur / spd) * (finisher ? (m.style === 'dual' ? 1.8 : 1.4) : 1);
    const hitAt = {
      slash: finisher ? 0.42 : 0.28,
      thrust: finisher ? 0.4 : 0.3,
      smash: finisher ? 0.5 : 0.45,
      sweep: finisher ? 0.4 : 0.32,
      dual: finisher ? 0.36 : 0.28,
    }[m.style];
    const a = newAttack(false, m.style, 'quick', dur, side, step, 1, [hitAt]);
    a.finisher = finisher;
    a.cancelAt = finisher ? 0.72 : Math.min(0.9, hitAt + 0.22);
    const range = m.range + this.rangeBonus;
    const maxLunge = { slash: 3.2, thrust: 3, smash: 2.6, sweep: 2.4, dual: 3.4 }[m.style] + (finisher ? 0.8 : 0);
    this.aimAttack(a, input, game, range, maxLunge);
    // wer wirft, springt nicht an den Gegner heran
    if (thrown) a.lunge = 0;
    if (this.has('konter')) game.projectiles.deflect(game, this.pos, range + 1.2, this.attackYaw);
    if (a.lunge > 1.3) {
      game.effects.afterimage(this.rig, def.color, 0.22);
      game.effects.dust(this.pos, 3, 0.4, 0x9a8670, 0.8);
    }
    this.atk = a;
    this.swordCd = (m.cd / this.swingSpeed) * (finisher ? 1.35 : 1);
    this.comboT = Math.max(dur, this.swordCd) + 0.5;
    game.audio.swing(step, finisher, m.style);
  }

  private startHeavy(game: Game, charge: number): void {
    this.onAct?.('heavy', charge, 0);
    game.relics.onAttack(game, 'melee', true);
    const def = this.meleeDef;
    const m = def.melee!;
    if (this.has('siegel')) game.forgeMelee.detonate(game);
    if (this.has('brand')) game.forgeMelee.ignite(game);
    if (this.has('phantom')) game.forgeMelee.summonPhantom(game, this.pos);
    if (this.has('orbit')) {
      this.swordCd = 0.5;
      game.forgeMelee.orbitSling(game, charge);
      return;
    }
    if (this.has('wurf')) {
      if (game.forgeMelee.bladeAway) return;
      // Wurfbewegung, die Waffe fliegt im Moment des Durchschwungs
      const toss = newAttack(false, m.style, 'quick', 0.34, 1, 0, 1, [0.3]);
      const yaw = game.cameraYaw;
      toss.dashDir.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      toss.cancelAt = 0.6;
      this.attackYaw = Math.atan2(toss.dashDir.x, toss.dashDir.z);
      this.atk = toss;
      this.swordCd = 0.4;
      this.sawCharge = charge;
      return;
    }
    const scale = 0.85 + 0.35 * charge;
    const spec: Record<HeavyKind, [number, number[]]> = {
      whirl: [0.62, [0.26]],
      chainwhirl: [0.8, [0.26, 0.58]],
      reap: [0.72, [0.34]],
      slam: [0.85, [0.56]],
      lunge: [0.55, [0.5]],
      flurry: [0.72, [0.12, 0.22, 0.32, 0.42, 0.52, 0.64]],
      iai: [0.7, [0.48]],
      cyclone: [1.7, []],
      firewave: [0.62, [0.4]],
      frostnova: [0.62, [0.4]],
      storm: [0.78, [0.42]],
      uppercut: [0.9, [0.3, 0.58]],
      rift: [0.7, [0.42]],
      breath: [1.4, []],
      chime: [1.25, [0.28, 0.53, 0.78]],
      tide: [0.89, [0.22, 0.65]],
      fan: [0.7, [0.42]],
      maul: [0.58, [0.44]],
    };
    const [dur, hits] = spec[m.heavy];
    const a = newAttack(true, m.style, m.heavy, this.has('gigant') ? dur * 1.3 : dur, 1, 0, scale, hits);
    a.cancelAt = 1;
    const range = m.range + this.rangeBonus;
    const cy = game.cameraYaw;
    a.dashDir.set(-Math.sin(cy), 0, -Math.cos(cy));
    this.attackYaw = Math.atan2(a.dashDir.x, a.dashDir.z);
    if (m.heavy === 'firewave' || m.heavy === 'lunge' || m.heavy === 'flurry') {
      this.aimAttack(a, game.input, game, range, 4);
    }
    this.atk = a;
    this.swordCd = 0.4 / this.swingSpeed;
    this.buffer = 0;
    this.spinAngle = 0;
    if (this.has('konter')) game.projectiles.deflect(game, this.pos, range + 2.5, this.attackYaw);
    game.audio.heavySwing();
    game.effects.glint(this.pos.x, this.pos.y + 1.5, this.pos.z, def.color, 1.5, 0.18);
    game.punch(-2);
    game.shake(0.25);
  }

  /** Schwungform im Moment, in dem die Klinge losschnellt. */
  private swingFx(game: Game, a: Attack): void {
    const def = this.meleeDef;
    const m = def.melee!;
    const range = m.range + this.rangeBonus;
    const P = this.pos;
    const chest = this.tmpB.set(P.x, P.y + 1.15, P.z);
    const s = a.side;
    const yaw = this.attackYaw;
    const shapes = game.effects.shapes;
    const col = def.color;
    const follow = P;
    const arc = (from: number, to: number, inner: number, outer: number, roll: number, color: number, dur: number, boost: number, alpha = 1) =>
      shapes.arc(chest, yaw, from, to, inner, outer, { color, dur, boost, alpha, roll, follow, offsetY: 1.15 });
    // Pro Hieb genau eine Form – die Klingenspur bleibt dabei aus, sonst wirkt alles doppelt
    switch (a.style) {
      case 'slash':
        if (a.finisher) {
          shapes.arc(chest, yaw, 2.2, -0.35, range * 0.3, range * 0.95, { color: col, dur: 0.3, boost: 1.8, vertical: true, follow, offsetY: 1.1 });
        } else {
          arc(1.55 * s, -1.55 * s, range * 0.34, range * 1.1, s * 0.22, col, 0.25, 1.8);
        }
        break;
      case 'thrust': {
        const len = range * (a.finisher ? 1.45 : 1.1);
        shapes.streak(chest, yaw, 0.5, len, a.finisher ? 1.5 : 0.75, { color: col, dur: a.finisher ? 0.3 : 0.2, boost: 2.0 });
        break;
      }
      case 'sweep':
        if (a.finisher) arc(Math.PI * s, -Math.PI * s, range * 0.36, range * 1.22, 0, col, 0.38, 1.9);
        else arc(2.2 * s, -2.2 * s, range * 0.36, range * 1.11, s * 0.16, col, 0.3, 1.8);
        break;
      case 'smash':
        shapes.arc(chest, yaw, 2.5, -0.5, range * 0.3, range * (a.finisher ? 1.2 : 1), { color: col, dur: 0.28, boost: 1.90, vertical: true, follow, offsetY: 1.25 });
        break;
      case 'dual':
        if (a.finisher) {
          // zwei Klingen, zwei Bögen als Kreuz
          for (const r of [0.75, -0.75]) arc(1.6 * Math.sign(r), -1.6 * Math.sign(r), range * 0.34, range * 1.25, r, col, 0.3, 1.9);
        } else {
          arc(1.3 * s, -0.8 * s, range * 0.42, range * 1.08, s * 0.6, col, 0.18, 1.8);
        }
        break;
    }
  }

  /** Fortschritt eines laufenden Angriffs: Treffer, Ausfallschritte, Dauerschaden. */
  private stepAttack(dt: number, game: Game): void {
    const a = this.atk!;
    const prevP = a.t / a.dur;
    a.t += dt;
    const p = Math.min(1, a.t / a.dur);
    const m = this.meleeDef.melee!;

    if (!a.heavy) {
      // Ausfallschritt: schnell zum Ziel, rechtzeitig zum Treffer angekommen
      const end = a.hits[0];
      const ease = (q: number) => 1 - Math.pow(1 - clamp(q / end, 0, 1), 2.4);
      const d = (ease(p) - ease(prevP)) * a.lunge;
      if (d > 0) {
        this.pos.x += a.dashDir.x * d;
        this.pos.z += a.dashDir.z * d;
      }
      const start = strikeStart(a);
      if (prevP < start && p >= start && !this.has('wurf')) this.swingFx(game, a);
    }

    // Dauer-Effekte der Spezialangriffe
    if (a.kind === 'lunge' && p > 0.12 && p < 0.46) {
      this.invuln = Math.max(this.invuln, 0.1);
      this.pos.addScaledVector(a.dashDir, (8 / (0.34 * a.dur)) * dt);
      this.hitAlong(game, 1.6, m.heavyMult * a.scale * 0.7, a);
      this.ghostT -= dt;
      if (this.ghostT <= 0) {
        this.ghostT = 0.035;
        game.effects.afterimage(this.rig, this.meleeDef.color, 0.25);
        game.effects.dust(this.pos, 2, 0.4);
      }
      game.effects.trail(this.tmpB.set(this.pos.x, this.pos.y + 1, this.pos.z), this.meleeDef.color);
    }
    if (a.kind === 'cyclone') {
      a.tickT -= dt;
      if (a.tickT <= 0) {
        a.tickT = 0.19;
        const r = m.range + this.rangeBonus + 0.3;
        this.meleeHit(game, r, -2, m.heavyMult * a.scale, 7 * this.stats.knockback, false, { kind: 'slash', swipe: 1, power: 0.7 });
        const yaw = this.yaw + this.spinAngle;
        this.tmpB.set(this.pos.x, this.pos.y + 1.1, this.pos.z);
        game.effects.shapes.arc(this.tmpB, yaw, Math.PI, -Math.PI, r * 0.4, r * 1.08, { color: this.meleeDef.color, dur: 0.19, boost: 1.8, alpha: 0.85, follow: this.pos, offsetY: 1.1 });
        game.effects.dust(this.pos, 3, 1.1);
        game.audio.swing(0, false, 'sweep');
      }
    }
    if (a.kind === 'breath' && p > 0.12 && p < 0.9) this.breathe(dt, game, a, (p - 0.12) / 0.78);
    if (a.kind === 'iai' && prevP < 0.28 && p >= 0.28) {
      a.from.copy(this.pos);
      const dist = 7;
      game.effects.afterimage(this.rig, this.meleeDef.color, 0.5);
      this.tmpV.copy(this.pos).addScaledVector(a.dashDir, dist);
      game.world.resolve(this.tmpV, 0.45);
      this.pos.copy(this.tmpV);
      a.to.copy(this.pos);
      this.invuln = Math.max(this.invuln, 0.5);
      for (let i = 0; i <= 8; i++) {
        this.tmpV.lerpVectors(a.from, a.to, i / 8);
        game.effects.dust(this.tmpV, 1, 0.3);
        this.tmpV.y += 1.1;
        game.effects.burst(this.tmpV, this.meleeDef.color, 2, 1.5, { up: 0.3, life: 0.45, size: 0.12, gravity: 0, drag: 2 });
      }
      game.audio.dash();
      game.punch(4);
    }

    // Trefferzeitpunkte
    while (a.hitIdx < a.hits.length && p >= a.hits[a.hitIdx]) {
      const idx = a.hitIdx++;
      if (a.heavy) this.heavyHit(game, a, idx);
      else this.quickHit(game, a);
    }
    if (a.t >= a.dur && this.atk === a) this.atk = null;
  }

  private quickHit(game: Game, a: Attack): void {
    if (this.has('wurf')) {
      game.forgeMelee.throwBlade(game, this.sawCharge > 0, this.sawCharge);
      this.sawCharge = 0;
      return;
    }
    if (this.has('blutmond')) game.forgeMelee.crescent(game, this.attackYaw, false);
    if (this.has('beben')) game.forgeMelee.fissure(game, this.attackYaw, a.finisher ? 1.5 : 1);
    if (this.has('konter')) game.projectiles.deflect(game, this.pos, this.meleeReach + 1.4, this.attackYaw);
    const def = this.meleeDef;
    // Titanenklinge: jeder Hieb lässt den Boden beben
    if (this.has('gigant')) {
      const at = new THREE.Vector3(this.pos.x + a.dashDir.x * 2.6, this.pos.y + 0.15, this.pos.z + a.dashDir.z * 2.6);
      game.effects.shapes.shock(at, 0.4, this.meleeReach, { color: 0xffe2a0, dur: 0.38, boost: 1.3, alpha: 0.6, width: 0.22 });
      game.effects.dust(at, 10, 1.6);
      game.effects.shards(at, 0x6a5a4a, 6, 1.6);
      game.audio.thud(1);
    }
    const m = def.melee!;
    quickAccent(game, a);
    const fin = a.finisher;
    let range = m.range + this.rangeBonus + 0.15;
    let arcCos = Math.cos((m.arc * Math.PI) / 180);
    const knock = m.knock * this.stats.knockback * (fin ? 2 : 1);
    let mult = fin ? 1.5 : 1;
    const kind: HitKind = a.style === 'thrust' ? 'pierce' : a.style === 'smash' ? 'blunt' : 'slash';
    let launch = fin ? 7 : 0;
    const P = this.pos;
    const fx = a.dashDir.x;
    const fz = a.dashDir.z;

    if (fin && a.style === 'thrust') {
      range *= 1.4;
      arcCos = Math.cos(0.42);
      mult = 1.6;
      launch = 4.5;
    } else if (fin && a.style === 'sweep') {
      arcCos = -2;
      range *= 1.15;
      launch = 5;
    } else if (fin && a.style === 'slash') {
      range += 0.5;
      arcCos = Math.min(arcCos, 0.45);
    }

    a.hitSet.clear();
    const opts = { kind, swipe: a.side, launch, power: fin ? 1.35 : a.style === 'dual' ? 0.65 : 0.95, set: a.hitSet, dirX: fx, dirZ: fz };
    let n = this.meleeHit(game, range, arcCos, mult, knock, fin, opts);

    // Bodenaufschlag vor dem Spieler
    if (a.style === 'smash' || (fin && a.style === 'slash')) {
      const big = a.style === 'smash';
      const r = fin ? (big ? 3.4 : 2.4) : 1.9;
      const c = new THREE.Vector3(P.x + fx * range * 0.7, 0, P.z + fz * range * 0.7);
      c.y = game.world.heightAt(c.x, c.z);
      n += this.meleeHit(game, r, -2, fin ? 0.75 : 0.5, knock * 0.8, fin, { ...opts, kind: 'blunt', center: c, quiet: true });
      if (fin) {
        game.effects.explosion(c, r, def.color, 'earth');
        game.audio.bossSlam();
        game.shake(big ? 0.8 : 0.55);
        game.kick(0, -1, 0, big ? 5 : 3.5);
      } else {
        game.effects.ring(c, def.color, 0.3, r * 1.2, 0.4, 0.85, true);
        game.effects.decals.add('crack', c.x, c.z, 2.6, { color: 0x0c0806, opacity: 0.8, life: 8 });
        game.effects.shards(c, 0x6a5a4a, 7, 1.4);
        game.effects.dust(c, 6, 0.8);
        game.effects.sparks(this.tmpB.set(c.x, c.y + 0.2, c.z), 0, 0.8, 0, def.color, 8, 8, 1);
        game.audio.thud(0.9);
        game.shake(0.4);
        game.kick(0, -1, 0, 2.5);
      }
    } else if (fin && a.style === 'thrust') {
      this.tmpB.set(P.x + fx * range * 0.75, P.y + 0.1, P.z + fz * range * 0.75);
      game.effects.ring(this.tmpB, def.color, 0.2, 2.6, 0.35, 0.9, true);
      game.effects.dust(this.tmpB, 6, 0.7);
    } else if (fin) {
      game.effects.ring(P, def.color, 0.5, range * 1.15, 0.4, 0.75, true);
      game.effects.dust(P, 8, 1.4);
    }

    if (n === 0 && fin) game.audio.thud(0.35);
  }

  private heavyHit(game: Game, a: Attack, idx: number): void {
    if (idx === 0 && this.has('blutmond')) game.forgeMelee.crescent(game, this.attackYaw, true);
    if (idx === 0 && this.has('beben')) for (const off of [-0.45, 0, 0.45]) game.forgeMelee.fissure(game, this.attackYaw + off, 1.6 * a.scale);
    if (this.has('konter')) game.projectiles.deflect(game, this.pos, this.meleeReach + 2.5, this.attackYaw);
    const def = this.meleeDef;
    const m = def.melee!;
    const range = m.range + this.rangeBonus;
    const s = a.scale;
    const kb = this.stats.knockback;
    const P = this.pos;
    const ground = new THREE.Vector3(P.x, P.y + 0.1, P.z);
    const chest = new THREE.Vector3(P.x, P.y + 1.1, P.z);
    const shapes = game.effects.shapes;
    const fx = a.dashDir.x;
    const fz = a.dashDir.z;
    switch (a.kind) {
      case 'chime':
      case 'maul':
      case 'tide':
      case 'fan':
        arsenalHeavy(game, a, idx);
        break;
      case 'whirl':
      case 'chainwhirl': {
        const r = range * (a.kind === 'whirl' ? 1.65 : 2.1) * s;
        a.hitSet.clear();
        this.meleeHit(game, r, -2, (m.heavyMult * s) / (a.kind === 'chainwhirl' ? 1.6 : 1), (a.kind === 'whirl' ? 13 : 22) * kb, true, { kind: 'slash', swipe: 1, launch: 6, power: 1.3, set: a.hitSet });
        const dir = idx % 2 === 0 ? 1 : -1;
        shapes.arc(chest, this.attackYaw, -Math.PI * dir, Math.PI * dir, r * 0.58, r * 1.05, { color: def.color, dur: 0.36, boost: 1.25, alpha: 0.7, follow: P, offsetY: 1.1 });
        game.effects.ring(ground, def.color, 0.6, r * 1.15, 0.5, 0.8, true);
        game.effects.dust(P, 16, r * 0.45, 0x9a8670, 1.4);
        game.effects.sparks(chest, 0, 0.2, 0, def.color, 30, 12, 1);
        game.effects.shards(ground, 0x6a5a4a, 10, 2);
        game.effects.onShockwave?.(chest, 0.6, r);
        game.shake(0.6);
        game.punch(3);
        break;
      }
      case 'reap': {
        const r = range * 1.8 * s;
        this.meleeHit(game, r, -2, m.heavyMult * s, 4, true, { kind: 'slash', swipe: -1, pull: 13, power: 1.3 });
        shapes.arc(chest, this.attackYaw, Math.PI, -Math.PI, r * 0.45, r * 1.05, { color: def.color, dur: 0.45, boost: 1.35, alpha: 0.85, follow: P, offsetY: 1 });
        game.effects.ring(ground, def.color, r * 1.25, 0.4, 0.6, 1, true);
        game.effects.embers(ground, def.color, 34, r * 0.8, 3);
        game.effects.decals.add('rune', P.x, P.z, r * 1.6, { color: def.color, glow: true, boost: 1.60, opacity: 0.8, life: 1.2, spin: -4 });
        game.effects.flashLight(chest, def.color, 60, 12, 0.4);
        game.shake(0.55);
        break;
      }
      case 'slam': {
        const c = new THREE.Vector3(P.x + this.facing.x * 1.2, 0, P.z + this.facing.z * 1.2);
        c.y = game.world.heightAt(c.x, c.z);
        const r = 5.2 * s;
        this.meleeHit(game, r, -2, m.heavyMult * s, 18 * kb, true, { kind: 'blunt', center: c, stun: 1.3, launch: 10, power: 1.6 });
        game.effects.explosion(c, r, def.color, 'earth');
        game.effects.shapes.shock(this.tmpB.set(c.x, c.y + 0.15, c.z), 1, r * 1.5, { color: 0xffe2b0, dur: 0.55, boost: 0.95, alpha: 0.45, width: 0.2 });
        game.audio.explosion(1.1);
        game.audio.bossSlam();
        game.shake(1.1);
        game.kick(0, -1, 0, 8);
        game.punch(-4);
        break;
      }
      case 'lunge': {
        this.meleeHit(game, range, Math.cos(0.6), m.heavyMult * s, 12 * kb, true, { kind: 'pierce', launch: 6, power: 1.3 });
        shapes.streak(chest, this.attackYaw, -5.5, range * 1.2, 1.6, { color: def.color, dur: 0.34, boost: 2.10 });
        this.tmpB.set(P.x + fx * range, P.y + 0.15, P.z + fz * range);
        game.effects.ring(this.tmpB, def.color, 0.3, 3.2, 0.4, 0.9, true);
        game.shake(0.45);
        game.punch(3);
        break;
      }
      case 'flurry': {
        const side = idx % 2 === 0 ? 1 : -1;
        const last = idx === a.hits.length - 1;
        this.meleeHit(game, range * 1.1, Math.cos(((m.arc + 15) * Math.PI) / 180), m.heavyMult * s, (last ? 12 : 1.5) * kb, last, { kind: 'pierce', swipe: side, launch: last ? 6 : 0, power: last ? 1.3 : 0.6 });
        const yaw = this.attackYaw + (Math.random() - 0.5) * 0.5;
        this.tmpB.set(chest.x, chest.y + (Math.random() - 0.5) * 0.7, chest.z);
        shapes.streak(this.tmpB, yaw, 0.4, range * (last ? 1.5 : 1.2), last ? 1.2 : 0.45, { color: last ? 0xffffff : def.color, dur: 0.18, boost: 2.10, roll: side * (0.3 + Math.random() * 0.9) });
        game.audio.swing(idx, last, 'dual');
        break;
      }
      case 'iai': {
        const from = a.from.clone();
        const to = a.to.clone();
        const cut = (ghost: boolean): number => {
          let hit = 0;
          for (const e of game.enemies.list) {
            if (e.gone) continue;
            const d = distToSegment2D(e.pos, from, to);
            if (d - e.radius > 1.8) continue;
            this.strike(game, e, m.heavyMult * s, fx, fz, 8 * kb, { kind: 'slash', swipe: hit % 2 ? 1 : -1, heavy: true, launch: 5, power: 1.3, bonusCrit: 0.25, ghost });
            hit++;
          }
          return hit;
        };
        const n = cut(false);
        if (this.has('echo')) {
          const mid = from.clone().lerp(to, 0.5);
          game.forgeMelee.echo(game, mid, Math.atan2(fx, fz), from.distanceTo(to) / 2 + 1.5, -2, () => cut(true));
        }
        // der Schnitt blitzt erst nach dem Durchlauf auf
        const len = Math.hypot(a.to.x - a.from.x, a.to.z - a.from.z);
        const yaw = Math.atan2(fx, fz);
        this.tmpB.set(a.from.x, a.from.y + 1.1, a.from.z);
        shapes.streak(this.tmpB, yaw, 0, len + 1.5, 1.5, { color: def.color, dur: 0.42, boost: 2.10 });
        this.tmpA.set(a.to.x, a.to.y + 1.1, a.to.z);
        game.effects.bolt(this.tmpB, this.tmpA, def.color, 0.05, 0.3);
        if (n > 0) {
          game.audio.swordHit(true, 'slash');
          game.screenFlash(def.color, 0.22);
        }
        game.shake(0.65);
        break;
      }
      case 'firewave': {
        const base = m.dmg * this.meleeMult * m.heavyMult * s * 0.7;
        const angles = s > 1.1 ? [-0.32, 0, 0.32] : [0];
        for (const ang of angles) {
          const c = Math.cos(ang);
          const sn = Math.sin(ang);
          const dir = new THREE.Vector3(fx * c + fz * sn, 0, -fx * sn + fz * c);
          const origin = new THREE.Vector3(P.x, P.y + 0.3, P.z).addScaledVector(dir, 0.8);
          game.projectiles.spawnShot({ kind: 'firewave', origin, dir, speed: 15, dmg: base, crit: false, pierce: 999, knock: 6, color: def.color, charged: true, onHit: { burn: 0.5 }, life: 0.85 });
        }
        this.tmpV.set(P.x + fx, P.y, P.z + fz);
        game.effects.explosion(this.tmpV, 2.6, def.color, 'fire');
        game.shake(0.5);
        game.audio.explosion(0.9);
        break;
      }
      case 'frostnova': {
        const r = 6.5 * s;
        this.meleeHit(game, r, -2, m.heavyMult * s * 0.6, 6 * kb, true, { kind: 'magic', slow: [0.8, 3.2], power: 1.1 });
        game.effects.explosion(ground, r, def.color, 'frost');
        game.effects.shapes.shock(ground, 0.3, r * 1.1, { color: 0xffffff, dur: 0.4, boost: 1.68, width: 0.35 });
        game.audio.frost();
        game.screenFlash(def.color, 0.2);
        game.shake(0.6);
        break;
      }
      case 'storm': {
        const targets = game.enemies.list
          .filter((e) => !e.gone && Math.hypot(e.pos.x - P.x, e.pos.z - P.z) < 13)
          .sort((x, y) => Math.hypot(x.pos.x - P.x, x.pos.z - P.z) - Math.hypot(y.pos.x - P.x, y.pos.z - P.z))
          .slice(0, 6 + Math.round(s * 2));
        const dmg = m.dmg * this.meleeMult * m.heavyMult * s;
        for (const e of targets) {
          const top = new THREE.Vector3(e.pos.x + (Math.random() - 0.5) * 2, e.pos.y + 14, e.pos.z + (Math.random() - 0.5) * 2);
          const hit = new THREE.Vector3(e.pos.x, e.pos.y + 0.2, e.pos.z);
          game.effects.bolt(top, hit, def.color, 0.14, 0.32);
          game.effects.decals.add('scorch', hit.x, hit.z, 2.4, { color: 0x06080f, opacity: 0.7, life: 7 });
          game.projectiles.explodeAt(game, hit, 1.8, dmg, def.color, undefined, undefined, 'shock');
          e.applyStun(0.6);
        }
        this.meleeTip.getWorldPosition(this.tmpV);
        game.effects.bolt(new THREE.Vector3(this.tmpV.x, this.tmpV.y + 12, this.tmpV.z), this.tmpV, def.color, 0.1, 0.3);
        game.audio.thunder();
        game.screenFlash(def.color, 0.28);
        game.shake(0.85);
        break;
      }
      case 'uppercut': {
        if (idx === 0) {
          // Aufwärtshaken: alles fliegt hoch
          const r = range * 1.7 * s;
          this.meleeHit(game, r, -2, m.heavyMult * s * 0.55, 1.5 * kb, true, { kind: 'blunt', launch: 15, power: 1.3, stun: 0.8 });
          game.effects.beam(P, def.color, r * 0.3, 7, 0.45);
          game.effects.ring(ground, def.color, 0.4, r * 1.2, 0.35, 1, true);
          game.effects.embers(ground, def.color, 26, r * 0.7, 9);
          game.audio.heavySwing();
          game.shake(0.45);
          game.punch(2.5);
        } else {
          const r = 6 * s;
          this.meleeHit(game, r, -2, m.heavyMult * s, 16 * kb, true, { kind: 'blunt', stun: 1.1, launch: 7, power: 1.6 });
          game.effects.explosion(ground, r, def.color, 'earth');
          game.effects.shapes.shock(ground, 0.5, r * 1.35, { color: 0xffd9a0, dur: 0.5, boost: 1.3, alpha: 0.6, width: 0.25 });
          game.effects.decals.add('crack', P.x, P.z, r * 1.5, { color: 0x0c0806, opacity: 0.85, life: 9 });
          game.audio.explosion(1);
          game.audio.bossSlam();
          game.shake(1);
          game.kick(0, -1, 0, 7);
          game.punch(-4);
        }
        break;
      }
      case 'rift': {
        game.forgeMelee.rift(game, this.attackYaw, 12 * s, m.heavyMult * s);
        game.shake(0.45);
        game.punch(-2);
        break;
      }
      default:
        break;
    }
  }

  /** Drachenodem: ein Feuerkegel, der über das Feld fegt (`k` = 0..1 des Schwenks). */
  private breathe(dt: number, game: Game, a: Attack, k: number): void {
    const def = this.meleeDef;
    const m = def.melee!;
    const reach = (8 + this.rangeBonus) * a.scale;
    const yaw = this.attackYaw + lerp(-1.15, 1.15, smooth(k));
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const mouth = this.tmpA.set(this.pos.x + fx * 1.2, this.pos.y + 1.15, this.pos.z + fz * 1.2);
    // Flammenzungen schießen aus der Klinge, wachsen und verglühen am Ende des Kegels
    const n = Math.min(14, Math.ceil(dt * 620));
    for (let i = 0; i < n; i++) {
      const spread = (Math.random() - 0.5) * 0.62;
      const a = yaw + spread;
      const sp = reach * (2.6 + Math.random() * 1.1);
      const hot = Math.random();
      game.effects.emit({
        x: mouth.x + fx * Math.random() * 0.6,
        y: mouth.y + (Math.random() - 0.5) * 0.25,
        z: mouth.z + fz * Math.random() * 0.6,
        vx: Math.sin(a) * sp,
        vy: (Math.random() - 0.55) * 1.6,
        vz: Math.cos(a) * sp,
        life: 0.22 + Math.random() * 0.2,
        size: hot < 0.3 ? 0.22 : 0.34,
        grow: 3.6,
        color: hot < 0.3 ? 0xffe09a : hot < 0.75 ? 0xff8a20 : def.color,
        boost: hot < 0.3 ? 3 : 2,
        alpha: 0.75,
        drag: 1.6,
      });
    }
    game.effects.sparks(mouth, fx, 0.08, fz, 0xffb050, 3, 18, 0.45);
    a.tickT -= dt;
    if (a.tickT > 0) return;
    a.tickT = 0.13;
    this.meleeHit(game, reach, Math.cos(0.36), m.heavyMult * a.scale, 2.5 * this.stats.knockback, false, { kind: 'magic', dirX: fx, dirZ: fz, quiet: true, power: 0.55 });
    this.tmpB.set(this.pos.x + fx * reach * 0.65, 0, this.pos.z + fz * reach * 0.65);
    this.tmpB.y = game.world.heightAt(this.tmpB.x, this.tmpB.z);
    game.effects.decals.add('scorch', this.tmpB.x, this.tmpB.z, 2.6, { color: 0x140804, opacity: 0.6, life: 5 });
    game.effects.embers(this.tmpB, def.color, 6, 1.4, 3);
    game.audio.swing(0, false, 'sweep');
    game.shake(0.12);
  }

  /** Lunge: alles in der Nähe des Spielers während des Sturmangriffs trifft einmal. */
  private hitAlong(game: Game, radius: number, mult: number, a: Attack): void {
    let any = false;
    for (const e of game.enemies.list) {
      if (e.gone || a.hitSet.has(e.id)) continue;
      const dx = e.pos.x - this.pos.x;
      const dz = e.pos.z - this.pos.z;
      if (Math.hypot(dx, dz) - e.radius > radius) continue;
      a.hitSet.add(e.id);
      // seitlich wegschleudern
      const side = dx * a.dashDir.z - dz * a.dashDir.x > 0 ? 1 : -1;
      this.strike(game, e, mult, a.dashDir.z * side, -a.dashDir.x * side, 10 * this.stats.knockback, { kind: 'pierce', heavy: true, launch: 5 });
      any = true;
    }
    if (any) {
      game.audio.swordHit(false, 'pierce');
      game.shake(0.25);
    }
  }

  meleeHit(
    game: Game,
    radius: number,
    arcCos: number,
    mult: number,
    knockback: number,
    heavy: boolean,
    opts: {
      center?: THREE.Vector3;
      pull?: number;
      stun?: number;
      slow?: [number, number];
      quiet?: boolean;
      kind?: HitKind;
      swipe?: number;
      launch?: number;
      power?: number;
      /** bereits getroffene Gegner (werden übersprungen) */
      set?: Set<number>;
      dirX?: number;
      dirZ?: number;
      /** Multiplikator für verwundete Gegner (Blutkrallen). */
      execute?: number;
      /** Wiederholung durch das Schattenecho */
      ghost?: boolean;
    } = {},
  ): number {
    const m = this.meleeDef.melee!;
    if (!opts.ghost && this.has('echo')) {
      const center = opts.center ? opts.center.clone() : this.pos.clone();
      const dirX = opts.dirX ?? this.facing.x;
      const dirZ = opts.dirZ ?? this.facing.z;
      const replay = { ...opts, center, dirX, dirZ, set: undefined, ghost: true };
      game.forgeMelee.echo(game, center, Math.atan2(dirX, dirZ), radius, arcCos, () => this.meleeHit(game, radius, arcCos, mult, knockback, heavy, replay));
    }
    const cx = opts.center ? opts.center.x : this.pos.x;
    const cz = opts.center ? opts.center.z : this.pos.z;
    const faceX = opts.dirX ?? this.facing.x;
    const faceZ = opts.dirZ ?? this.facing.z;
    const kind = opts.kind ?? 'slash';
    const swipe = opts.swipe ?? 1;
    let hits = 0;
    let anyCrit = false;
    let executed = false;
    for (const e of game.enemies.list) {
      if (e.gone || opts.set?.has(e.id)) continue;
      const dx = e.pos.x - cx;
      const dz = e.pos.z - cz;
      const dist = Math.hypot(dx, dz) || 0.0001;
      if (dist - e.radius > radius) continue;
      let nx = dx / dist;
      let nz = dz / dist;
      // ganz nah dran trifft immer
      if (arcCos > -1 && dist - e.radius > 0.6 && nx * faceX + nz * faceZ < arcCos) continue;
      opts.set?.add(e.id);
      // Gegner fliegen in Schwungrichtung mit
      if (kind === 'slash' && !opts.center) {
        nx += -faceZ * swipe * 0.55;
        nz += faceX * swipe * 0.55;
        const l = Math.hypot(nx, nz) || 1;
        nx /= l;
        nz /= l;
      }
      const bonus = opts.execute && e.hp < e.maxHp / 2 ? opts.execute : 1;
      if (bonus > 1 && !opts.ghost && !executed) {
        game.healPlayer(4);
        executed = true;
      }
      const { crit } = this.strike(game, e, mult * bonus, nx, nz, opts.pull ? 0 : knockback, {
        kind,
        swipe,
        heavy,
        launch: opts.launch,
        power: opts.power,
        ghost: opts.ghost,
      });
      if (opts.pull) e.pull(cx, cz, opts.pull);
      if (opts.stun) e.applyStun(opts.stun);
      if (opts.slow) e.applySlow(opts.slow[0], opts.slow[1]);
      hits++;
      if (crit) anyCrit = true;
      if (hits >= 45) break;
    }
    if (hits > 0) {
      if (!opts.quiet) {
        game.audio.swordHit(heavy, kind === 'magic' ? 'slash' : kind === 'stick' ? 'pierce' : kind);
        game.shake(heavy ? 0.55 : m.style === 'dual' ? 0.14 : 0.24);
        // Kamerastoß in Schlagrichtung
        if (kind === 'slash') game.kick(-faceZ * swipe, -0.12, faceX * swipe, heavy ? 3.6 : 1.7);
        else game.kick(faceX, -0.1, faceZ, heavy ? 3.8 : 2);
        if (heavy) game.punch(-2.4);
        else if (anyCrit) game.punch(-1);
      }
    }
    return hits;
  }

  /**
   * Ein einzelner Nahkampftreffer – der gemeinsame Weg für Hiebe, fliegende
   * Klingen und alles andere, damit jede Mutation überall gleich wirkt.
   */
  strike(
    game: Game,
    e: Enemy,
    mult: number,
    nx: number,
    nz: number,
    knockback: number,
    o: {
      kind?: HitKind;
      swipe?: number;
      heavy?: boolean;
      launch?: number;
      power?: number;
      bonusCrit?: number;
      /** Schattenecho */
      ghost?: boolean;
      /** Folgeschaden einer Mutation: keine Abschwächung, keine neuen Effekte */
      raw?: boolean;
    } = {},
  ): { dmg: number; crit: boolean } {
    const def = this.meleeDef;
    const m = def.melee!;
    const charged = !!this.atk?.heavy;
    const countering = this.has('konter') && (e.action !== 'none' || e.threatens(this.pos.x, this.pos.z));
    // Mutationen, die direkte Treffer schwächen, stapeln sich nicht
    let factor = 1;
    if (o.ghost) factor = 1.8;
    else if (!o.raw) {
      if (this.has('echo')) factor = Math.min(factor, 0.35);
      if (this.has('siegel') && !charged) factor = Math.min(factor, 0.35);
      if (this.has('billard')) factor = Math.min(factor, 0.65);
      if (this.has('beben')) factor = Math.min(factor, 0.45);
      if (this.has('brand') && !charged) factor = Math.min(factor, 0.55);
      if (this.has('sprint') && !charged) factor = Math.min(factor, 0.45);
      if (this.has('konter')) factor = countering ? 6 : Math.min(factor, 0.25);
    }
    let { dmg, crit } = this.roll(m.dmg * this.meleeMult * mult * factor, (m.onHit?.crit ?? 0) + (o.bonusCrit ?? 0));
    if (this.riposteT > 0 && !o.ghost && !o.raw) {
      dmg *= crit ? 1.35 : this.stats.critMult * 1.2;
      crit = true;
      this.riposteT = 0;
    }
    const billard = this.has('billard') && !o.raw;
    game.damageEnemy(e, dmg, crit, nx, nz, billard ? 0 : knockback, 'sword', {
      kind: o.kind ?? 'slash',
      swipe: o.swipe,
      heavy: o.heavy,
      launch: o.launch,
      power: o.power,
      color: def.color,
    });
    if (m.onHit) game.applyOnHit(e, m.onHit, dmg);
    if (this.stats.lifesteal > 0 && !e.shielded) this.heal(dmg * this.stats.lifesteal);
    if (countering && !o.raw && !o.ghost) {
      e.applyStun(1.4);
      // goldenes Kreuz: die Parade sitzt
      const at = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z);
      for (const roll of [0.75, -0.75]) game.effects.shapes.streak(at, this.attackYaw + Math.PI / 2, -2.3, 2.3, 0.6, { color: 0xffc83a, dur: 0.32, boost: 2.3, roll });
      game.effects.burst(at, 0xffd35a, 22, 8, { up: 0.5, life: 0.45, size: 0.13, gravity: 6 });
      game.effects.glint(e.pos.x, e.pos.y + e.height * 0.7, e.pos.z, 0xffe9a8, 3, 0.2);
      game.effects.ring(e.pos, 0xffe9a8, 0.3, 3.2, 0.35, 1, true);
      game.audio.crit();
      game.punch(-2);
    }
    if (this.has('siegel') && !charged && !o.raw && !o.ghost && !e.dead) game.forgeMelee.addSeal(e);
    if (billard) game.forgeMelee.launch(e, nx, nz);
    return { dmg, crit };
  }

  /** Nach perfektem Ausweichen: der nächste Schlag sitzt. */
  grantRiposte(): void {
    this.riposteT = 3;
  }

  get charging(): boolean {
    return this.swordCharging;
  }

  /** Bewegungsfaktor während Angriffen. */
  private attackMoveFactor(): number {
    const a = this.atk;
    if (!a) return this.swordCharging ? 0.7 : 1;
    if (!a.heavy) {
      if (a.t >= a.dur * a.cancelAt) return 0.9;
      return a.style === 'smash' ? 0.2 : 0.4;
    }
    switch (a.kind) {
      case 'cyclone':
        return 0.85;
      case 'breath':
        return 0.45;
      case 'whirl':
      case 'reap':
      case 'chainwhirl':
        return 0.5;
      case 'lunge':
      case 'iai':
        return 0;
      default:
        return 0.15;
    }
  }

  // ============================================================ Fernkampf
  private updateRanged(dt: number, input: Controls, game: Game): void {
    const def = this.rangedDef;
    const r = def.ranged!;
    if (this.throwT >= 0) {
      this.throwT += dt;
      if (this.throwT > 0.32) this.throwT = -1;
    }
    this.kick = Math.max(0, this.kick - dt * 6);

    if (input.rightPressed && !this.dead && !(this.atk && this.atk.heavy)) {
      this.cancelMelee();
      this.bowDrawing = true;
      this.bowCharge = 0;
      this.autoT = 0;
      this.spin = 0;
      this.placeRanged(true);
      this.onAct?.('draw', 0, 0);
      game.audio.bowDraw();
      // Dauerfeuer-Waffen stellen ihren Wachposten sofort auf
      if (r.charge <= 0 && this.has('wache')) game.forgeRanged.plant(game, def);
    }
    if (!this.bowDrawing) return;
    if (!input.right) this.onAct?.('loose', this.bowCharge, 0);

    if (this.has('strahl')) {
      if (input.right) {
        game.forgeRanged.fireBeam(dt, game, def, this.muzzlePos(r.pose));
        this.bowCharge = game.forgeRanged.beamCharge;
        this.kick = Math.max(this.kick, 0.25);
      } else {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this.placeRanged(false);
      }
      return;
    }

    if (r.charge > 0) {
      if (input.right) {
        this.bowCharge = Math.min(1, this.bowCharge + (dt * this.stats.bowChargeSpeed * this.heroHaste) / (r.charge * (this.has('komet') ? 1.5 : 1)));
      } else {
        const canShoot = this.bowCharge >= MIN_RANGED_CHARGE;
        if (canShoot) this.fireRanged(game, this.bowCharge);
        // kurzes Antippen: Splitter zurückrufen, Minen zünden, Sterne entfesseln
        else this.tapRanged(game);
        this.bowDrawing = false;
        this.bowCharge = 0;
        if (r.pose !== 'throw' || !canShoot) this.placeRanged(false);
      }
    } else {
      // Dauerfeuer
      this.autoT -= dt;
      if (this.autoT <= 0) {
        const rate = r.spinup ? lerp(r.rate ?? 6, r.spinup, this.spin) : (r.rate ?? 6);
        const slow = this.has('komet') ? 8 : this.has('mine') ? 3.5 : this.has('schild') ? 1.6 : 1;
        this.autoT += slow / (rate * Math.sqrt(this.stats.bowChargeSpeed * this.heroHaste));
        if (this.autoT < 0) this.autoT = 0;
        if (this.has('regen')) game.forgeRanged.drizzle(game, def);
        else if (!this.has('wache')) this.fireRanged(game, 0.5);
      }
      if (r.spinup) {
        this.spin = Math.min(1, this.spin + dt / 2.2);
        this.bowCharge = this.spin;
      }
      if (!input.right) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this.placeRanged(false);
        this.tapRanged(game);
        if (this.has('warp')) game.forgeRanged.warpTo(game, game.aimPoint, this.rangedBase(def, 0.5) * 3, def.color);
      }
    }
  }

  private tapRanged(game: Game): void {
    if (this.has('rueckruf')) game.forgeRanged.recall(game);
    if (this.has('mine')) game.forgeRanged.detonateMines(game);
    if (this.has('schild') && this.rangedDef.ranged!.charge > 0) game.forgeRanged.releaseShield(game);
  }

  /** Abschusspunkt der Fernkampfwaffe in der Welt. */
  private muzzlePos(pose: string): THREE.Vector3 {
    const origin = new THREE.Vector3();
    if (pose === 'bow') this.bowArrowOrigin(origin);
    else if (pose === 'throw') this.throwHolder.getWorldPosition(origin);
    else this.rangedMuzzle.getWorldPosition(origin);
    return origin;
  }

  /** Schaden eines Geschosses von `def` bei Spannung `c`. */
  private rangedBase(def: WeaponDef, c: number): number {
    const r = def.ranged!;
    const k =
      r.charge > 0
        ? 0.45 + (r.chargedMult - 0.45) * clamp((c - MIN_RANGED_CHARGE) / (1 - MIN_RANGED_CHARGE), 0, 1)
        : 1;
    return r.dmg * this.rangedMult * this.levelMult(def.id) * k;
  }

  private fireRanged(game: Game, c: number): void {
    const def = this.rangedDef;
    const r = def.ranged!;
    const full = r.charge > 0 && c >= 0.98;
    game.relics.onAttack(game, 'ranged', full);

    if (this.has('wache')) {
      game.forgeRanged.plant(game, def);
      this.kick = 1;
      return;
    }
    if (this.has('regen')) {
      game.forgeRanged.barrage(game, def, c);
      this.kick = 1;
      return;
    }
    if (this.has('mine') || this.has('schild') || this.has('komet')) {
      const base = this.rangedBase(def, c);
      if (this.has('mine')) game.forgeRanged.throwMines(game, def, c, base);
      else if (this.has('schild')) game.forgeRanged.addShield(game, def, c, base);
      else game.forgeRanged.comet(game, def, this.muzzlePos(r.pose), base);
      this.kick = 1;
      if (r.pose === 'throw') {
        this.throwT = 0;
        this.placeRanged(false);
      }
      return;
    }

    const origin = this.muzzlePos(r.pose);
    this.volley(game, def, c, origin, game.aimPoint, 1, true);
    game.forgeRanged.arsenal.accent(game, def, origin, full);

    game.audio.bowShoot(full);
    game.shake(r.charge > 0 ? 0.1 + c * 0.24 : 0.04);
    game.kick(-game.aimDir.x, 0, -game.aimDir.z, r.charge > 0 ? 0.6 + c * 2 : 0.35);
    if (r.charge > 0) game.punch(full ? 2.4 : 0.8);
    game.effects.glint(origin.x, origin.y, origin.z, def.color, full ? 1.2 : 0.6, 0.1);
    game.effects.burst(origin, def.color, r.charge > 0 ? 4 + Math.round(c * 6) : 2, 4, { up: 0.3, life: 0.3, size: 0.1, gravity: 0, dir: game.aimDir });
    if (full) game.effects.ring(this.pos, def.color, 0.4, 1.8, 0.3, 0.4, true);
    this.kick = 1;
    if (r.recoil) {
      // Rückstoß wirft den Schützen nach hinten
      const push = (14 + c * 16) * r.recoil;
      this.vel.x -= game.aimDir.x * push;
      this.vel.z -= game.aimDir.z * push;
      game.effects.dust(this.pos, 9, 0.9);
      game.effects.smoke(origin, 6, 0.4);
      game.audio.explosion(0.7);
    }
    if (r.pose === 'throw') {
      this.throwT = 0;
      this.placeRanged(false);
    }
  }

  /** Ein Geschoss des Sternenregens, senkrecht auf `at`. */
  rainShot(game: Game, def: WeaponDef, c: number, at: THREE.Vector3): void {
    const r = def.ranged!;
    const stats = this.stats;
    const dmg = this.rangedBase(def, Math.max(c, MIN_RANGED_CHARGE)) * 0.8;
    const hooks = game.forgeRanged.hooks(game, def, true, false, dmg);
    const top = new THREE.Vector3(at.x + (Math.random() - 0.5) * 3, at.y + 17, at.z + (Math.random() - 0.5) * 3);
    if (r.proj === 'lightning') {
      game.effects.bolt(top, at, def.color, 0.12, 0.28);
      game.projectiles.explodeAt(game, at, 2.1, dmg * 1.3, def.color, r.onHit, undefined, 'shock', hooks.onStrike);
      hooks.onEnd?.(at, null);
      return;
    }
    const dir = at.clone().sub(top).normalize();
    const crit = Math.random() < stats.critChance + (r.onHit?.crit ?? 0);
    game.projectiles.spawnShot({
      kind: r.proj,
      origin: top,
      dir,
      speed: 44,
      dmg: dmg * (crit ? stats.critMult : 1),
      crit,
      pierce: 0,
      knock: 6,
      color: def.color,
      charged: true,
      explode: Math.max(1.7, (r.explode ?? 0) * 0.8),
      onHit: r.onHit,
      ...hooks,
    });
  }

  /** Eine Salve der Waffe `def` von `origin` auf `aim` – für den Spieler und seine Wachposten. */
  volley(game: Game, def: WeaponDef, c: number, origin: THREE.Vector3, aim: THREE.Vector3, mult: number, own: boolean): void {
    const r = def.ranged!;
    const stats = this.stats;
    const full = r.charge > 0 && c >= 0.98;
    const base = this.rangedBase(def, c) * mult;
    // Rückruf: der Schaden steckt im Rückweg
    const dmgBase = own && this.forge.has(def.id, 'rueckruf') ? base * 0.65 : base;
    const kind: ProjKind = full && r.chargedProj ? r.chargedProj : r.proj;
    const count = (full && r.chargedCount ? r.chargedCount : r.count) + (kind === 'lightning' ? 0 : stats.multishot);
    const pierce = r.pierce + stats.pierce + (full ? (r.chargedPierce ?? 0) : 0);
    const explode = full ? (r.chargedExplode ?? r.explode ?? 0) : (r.explode ?? 0);
    const bounce = full ? (r.chargedBounce ?? r.bounce ?? 0) : (r.bounce ?? 0);
    const speed = r.speed * (r.pose === 'bow' ? 1 + 0.7 * c : 1 + 0.2 * c);

    // Ziel = Punkt unter dem Fadenkreuz (bei Wurfwaffen mit Fallausgleich)
    const target = aim.clone();
    if (r.gravity) {
      const d = Math.hypot(target.x - origin.x, target.z - origin.z);
      const tf = d / Math.max(1, speed);
      target.y += 0.5 * r.gravity * tf * tf;
    }
    const dir = target.sub(origin).normalize();
    if (dir.lengthSq() < 0.5) dir.copy(game.aimDir);

    if (kind === 'lightning') {
      const chains = (full ? (r.chargedChain ?? r.chain ?? 3) : (r.chain ?? 3)) + stats.multishot;
      const first = this.findAimedEnemy(game, origin, aim);
      const crit = Math.random() < stats.critChance + (r.onHit?.crit ?? 0);
      const hooks = game.forgeRanged.hooks(game, def, own, true, base);
      const end = first ? first.pos.clone().setY(first.pos.y + 1) : aim.clone();
      game.projectiles.chainLightning(game, origin, first, aim, dmgBase * (crit ? stats.critMult : 1), chains, crit, def.color, r.onHit, undefined, hooks.onStrike);
      hooks.onEnd?.(end, first && !first.dead ? first : null);
    } else {
      const spread = r.spread * (count > 1 ? 1 : 0) * (def.id === 'horn' ? 1.8 - 1.6 * c : 1);
      for (let i = 0; i < count; i++) {
        const ang = count > 1 ? lerp(-spread * (count - 1) * 0.5, spread * (count - 1) * 0.5, i / (count - 1)) : (Math.random() - 0.5) * r.spread * 0.3;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        const d = new THREE.Vector3(dir.x * cs + dir.z * sn, dir.y, -dir.x * sn + dir.z * cs).normalize();
        const crit = Math.random() < stats.critChance + (r.onHit?.crit ?? 0);
        game.projectiles.spawnShot(game.forgeRanged.arsenal.modify(game, def, aim, i, count, {
          kind,
          origin,
          dir: d,
          speed,
          dmg: dmgBase * (crit ? stats.critMult : 1),
          crit,
          pierce,
          graze: full ? (r.chargedGraze ?? 0) : 0,
          knock: 5 * (full ? 1.5 : 1),
          color: def.color,
          charged: full,
          gravity: r.gravity,
          explode,
          bounce,
          homing: r.homing,
          returns: r.returns,
          onHit: r.onHit,
          ...game.forgeRanged.hooks(game, def, own, i === Math.floor(count / 2), base),
        }));
      }
    }
  }

  /** Gegner, der dem Zielstrahl am nächsten liegt (für Blitze). */
  private findAimedEnemy(game: Game, from: THREE.Vector3, to: THREE.Vector3): Enemy | null {
    let best: Enemy | null = null;
    let bestT = Infinity;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      const ex = e.pos.x - from.x;
      const ey = e.pos.y + e.height * 0.5 - from.y;
      const ez = e.pos.z - from.z;
      const t = clamp((ex * dx + ey * dy + ez * dz) / len2, 0, 1.15);
      const qx = from.x + dx * t - e.pos.x;
      const qy = from.y + dy * t - (e.pos.y + e.height * 0.5);
      const qz = from.z + dz * t - e.pos.z;
      const d = Math.sqrt(qx * qx + qy * qy + qz * qz);
      if (d < e.radius + 1.4 && t < bestT) {
        bestT = t;
        best = e;
      }
    }
    return best;
  }

  /** Versetzt den Spieler sofort (Superattacke "Tausend Klingen"). */
  teleport(p: THREE.Vector3, yaw: number): void {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.facing.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.group.position.copy(p);
    this.group.rotation.y = yaw;
  }

  /** Koop: Abbild ein- oder ausblenden */
  show(on: boolean): void {
    this.group.visible = on;
    for (const c of this.capes) c.group.visible = on;
    this.trail.visible = this.trail2.visible = on;
  }

  /** Setzt den Spieler sauber für das Hauptmenü bzw. eine neue Runde zurück. */
  resetForMenu(groundY: number): void {
    this.dead = false;
    this.superPose = null;
    this.cancelActions();
    this.riposteT = 0;
    this.hurtFlash = 0;
    this.dashT = 0;
    this.dashCdT = 0;
    this.invuln = 0;
    this.terrainSpeed = 1;
    this.grip = 1;
    this.lift = 0;
    this.spinAngle = 0;
    this.upgrades = {};
    this.level = 1;
    this.xp = 0;
    this.xpNext = 22;
    this.pendingLevels = 0;
    this.rig.rotation.set(0, 0, 0);
    this.rig.position.set(0, 0, 0);
    this.teleport(new THREE.Vector3(0, groundY, 0), Math.PI);
  }

  /** Bricht laufende Aufladungen ab (z. B. bei Pause oder Level-Up). */
  cancelActions(): void {
    this.cancelMelee();
    if (this.bowDrawing) {
      this.onAct?.('lower', 0, 0);
      this.bowDrawing = false;
      this.placeRanged(false);
    }
    this.bowCharge = 0;
  }

  // ------------------------------------------------------------ Abbild eines Mitspielers
  /**
   * Spielt eine Handlung nach, die ein Mitspieler an seinem Rechner getan hat.
   * Abklingzeiten und Aufladung hat er dort schon erfüllt, hier zählt nur das Bild.
   */
  replay(act: HeroAct, a: number, b: number, input: MimicControls, game: Game): void {
    switch (act) {
      case 'quick':
        this.atk = null;
        this.swordCharging = false;
        this.swordCharge = 0;
        this.comboStep = a - 1;
        this.comboT = 1;
        this.dualSide = -b;
        this.startQuick(input, game);
        break;
      case 'heavy':
        this.atk = null;
        this.swordCharging = false;
        this.swordCharge = 0;
        this.startHeavy(game, a);
        break;
      case 'draw':
        this.atk = null;
        input.rightPressed = input.right = true;
        break;
      case 'loose':
        this.bowCharge = a;
        input.right = false;
        break;
      case 'lower':
        input.right = false;
        this.cancelActions();
        break;
      case 'dash':
        this.dashCdT = 0;
        input.dash = [Math.sin(b), Math.cos(b)];
        break;
    }
  }

  /** Aufladung und Bogenspannung des Mitspielers übernehmen */
  mimic(charge: number, draw: number): void {
    if (charge > 0 && !this.swordCharging) {
      this.swordCharging = true;
      this.atk = null;
    }
    if (this.swordCharging) this.swordCharge = charge;
    if (charge <= 0) this.swordCharging = false;
    if (this.bowDrawing && this.rangedDef.ranged!.charge > 0) this.bowCharge = Math.max(this.bowCharge, draw);
  }

  /** Waffen des Mitspielers samt gewähltem Paar */
  arm(inventory: string[], melee: number, ranged: number): void {
    const before = `${this.inventory[this.meleeIdx]}|${this.inventory[this.rangedIdx]}`;
    this.inventory = inventory;
    this.meleeIdx = melee;
    this.rangedIdx = ranged;
    if (before === `${inventory[melee]}|${inventory[ranged]}`) return;
    this.cancelActions();
    this.equipMeleeModel();
    this.equipRangedModel();
    this.equipPop = 1;
  }

  /** Läuft gerade ein Spezialangriff der Nahkampfwaffe? */
  get heavyActive(): boolean {
    return !!this.atk?.heavy;
  }

  // ---- Schaden / Heilung / XP
  /** Liefert, ob der Treffer saß. `push` schleudert dabei fort. */
  takeDamage(amount: number, game: Game, attacker?: Enemy, push?: [number, number]): boolean {
    if (this.dead || this.invuln > 0 || this.dashT > 0 || this.god) return false;
    let dmg = Math.max(1, amount * (1 - this.stats.damageReduction));
    dmg = game.hero.absorb(dmg);
    if (dmg <= 0) {
      this.invuln = 0.45;
      return false;
    }
    // Relikte dürfen abfangen (Eisschild, Phönix): 0 = Treffer verpufft
    dmg = game.relics.beforePlayerDamage(dmg, game);
    if (dmg <= 0) return false;
    this.hp -= dmg;
    this.invuln = 0.7;
    this.hurtFlash = 0.18;
    game.onPlayerHurt(dmg, attacker);
    if (push) {
      this.vel.x += push[0];
      this.vel.z += push[1];
    }
    // im Tutorial stirbt niemand
    if (game.tutorial) this.hp = Math.max(1, this.hp);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.cancelActions();
      game.onPlayerDeath();
    }
    return true;
  }

  /** Dauerschaden der Umgebung (Lava, Gift, Frost): keine Schonfrist, der Sprint trägt hindurch. */
  erode(amount: number, game: Game): void {
    if (this.dead || this.dashT > 0 || this.god) return;
    const dmg = amount * (1 - this.stats.damageReduction);
    this.hp -= dmg;
    if (game.tutorial) this.hp = Math.max(1, this.hp);
    this.hurtFlash = 0.18;
    game.ui.flashHit();
    game.postfx.pulseHurt(0.35);
    game.ui.spawnDamageText(this.tmpB.set(this.pos.x, this.pos.y + 2.25, this.pos.z), `-${Math.max(1, Math.round(dmg))}`, 'player');
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.cancelActions();
      game.onPlayerDeath();
    }
  }

  /** Um eine Stufe steigen */
  private rise(): void {
    this.level++;
    this.xpNext = Math.round(18 + this.level * 14 + Math.pow(this.level, 1.55) * 2.5);
  }

  /** Koop: später dazugekommen und gleich auf der Stufe der anderen; die letzten Karten wählt man selbst */
  catchUp(level: number, reward: (level: number) => void): void {
    while (this.level < level) {
      this.rise();
      if (this.level <= level - 3) reward(this.level);
      else this.pendingLevels++;
    }
  }

  /** Wieder aufstehen (Koop) */
  revive(ratio: number): void {
    this.dead = false;
    this.hp = Math.max(1, this.stats.maxHp * ratio);
    this.invuln = 2.5;
    this.dashCdT = 0;
    this.vel.set(0, 0, 0);
    this.rig.rotation.x = 0;
    this.rig.position.y = 0;
    this.hurtFlash = 0;
    this.bodyMat.emissive.setRGB(0, 0, 0);
    this.cape.flash(0);
    this.look?.flash(0);
  }

  heal(amount: number): void {
    if (this.dead || amount <= 0) return;
    this.hp = Math.min(this.stats.maxHp, this.hp + amount);
  }

  gainXp(raw: number): void {
    this.xp += raw * this.stats.xpGain;
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.rise();
      this.pendingLevels++;
    }
  }

  // ---- Animation
  private animate(dt: number, game: Game): void {
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const speedFactor = clamp(speed / Math.max(1, this.stats.moveSpeed), 0, 1.35);
    const dashing = this.dashT > 0;
    this.walkPhase += dt * (5 + speed * 1.15) * (dashing ? 0.3 : 1) * (this.look?.cadence ?? 1);
    const sw = Math.sin(this.walkPhase);
    const t = this.time;

    // Beine
    const legAmp = dashing ? 0.9 : 0.72 * Math.min(1, speedFactor);
    this.legL.rotation.x = dashing ? -0.7 : sw * legAmp;
    this.legR.rotation.x = dashing ? 0.9 : -sw * legAmp;
    // Knie: beugen in der Schwungphase, leicht gebeugt im Stand
    const kneeAmp = Math.min(1, speedFactor) * 1.15;
    this.shinL.rotation.x = dashing ? 1.1 : 0.06 + Math.max(0, sw) * kneeAmp;
    this.shinR.rotation.x = dashing ? 0.3 : 0.06 + Math.max(0, -sw) * kneeAmp;

    // Körper
    const bob = dashing ? -0.15 : Math.abs(Math.cos(this.walkPhase)) * 0.07 * Math.min(1, speedFactor);
    this.rig.position.y = bob + Math.sin(t * 2.4) * 0.012;
    this.rig.rotation.x = dashing ? 0.35 : 0.07 * speedFactor;
    this.rig.rotation.z = Math.sin(this.walkPhase) * 0.025 * speedFactor;

    // Kopf: leichtes Mitschwingen, beim Zielen in Zielrichtung neigen
    this.head.rotation.x = this.bowDrawing ? -this.aimPitch * 0.6 : Math.sin(t * 1.7) * 0.03;
    this.head.rotation.y = Math.sin(this.walkPhase) * 0.05 * speedFactor;

    // ---- Arme, Waffen, Körperdrehung
    const pose = this.basePose(t, sw, speedFactor);
    const look = this.look;
    const ls = this.lookState;
    if (look) {
      ls.t = t;
      ls.dt = dt;
      ls.speed = speedFactor;
      ls.phase = this.walkPhase;
      ls.showcasing = this.showcasing;
      ls.dashing = dashing;
      ls.calm = !this.atk && !this.superPose && !this.bowDrawing && !this.swordCharging && this.throwT < 0;
      ls.power = this.heroGauge.power;
      ls.boost = this.heroGauge.boost;
      ls.charges = this.heroGauge.charges;
      ls.effects = this.showcasing ? null : game.effects;
      look.base(pose, ls);
      look.legs(ls);
    }
    let trailOn = false;
    if (this.atk) {
      const res = this.attackPose(this.atk, pose);
      Object.assign(pose, res.pose);
      trailOn = res.trail && this.atk.heavy && BLADE_TRAIL.has(this.atk.kind!);
    }
    if (this.superPose) {
      const sp = this.superPose;
      Object.assign(pose, mix(pose, superTarget(sp.kind, sp.phase, this.aimPitch, pose), smooth(clamp(sp.k, 0, 1))));
    }
    // Spin-Angriffe drehen den ganzen Körper
    const a = this.atk;
    if (a && !a.heavy && a.finisher && a.style === 'sweep') {
      const u = clamp((a.t / a.dur - 0.1) / 0.45, 0, 1);
      this.spinAngle = -a.side * Math.PI * 2 * smooth(u);
    } else if (a && a.heavy && (a.kind === 'whirl' || a.kind === 'reap' || a.kind === 'chainwhirl')) {
      const turns = a.kind === 'chainwhirl' ? 2 : 1;
      const u = clamp((a.t / a.dur - 0.14) / 0.64, 0, 1);
      this.spinAngle = turns * Math.PI * 2 * smooth(u) * (a.kind === 'reap' ? -1 : 1);
    } else if (a && a.heavy && a.kind === 'cyclone') {
      this.spinAngle += dt * 15;
    } else {
      const target = Math.round(this.spinAngle / (Math.PI * 2)) * Math.PI * 2;
      this.spinAngle = damp(this.spinAngle, target, 14, dt);
    }

    if (this.showcasing && look) {
      if (!this.atk) look.showcase(pose, ls);
    } else if (this.showcasing && !this.atk) {
      // Heldenpose: Klinge locker seitlich aufgestellt, Stand leicht geöffnet
      const br = Math.sin(t * 2.4);
      Object.assign(pose, { ax: -0.25 + br * 0.015, ay: 0, az: -0.44, f: -0.25, wx: 2.98, wz: -0.12, lax: -0.08, laz: 0.22, lf: -0.35, twist: 0.06 });
      this.legL.rotation.x = -0.06;
      this.legR.rotation.x = 0.1;
    }
    if (!look) {
      this.legL.rotation.z = this.showcasing ? 0.09 : 0;
      this.legR.rotation.z = this.showcasing ? -0.09 : 0;
    } else if (!this.showcasing) {
      // Stomper spreizen die Beine selbst (look.legs), alle anderen stehen gerade
      this.legL.rotation.z = look.stomps && !dashing ? 0.075 : 0;
      this.legR.rotation.z = look.stomps && !dashing ? -0.075 : 0;
    }

    this.armR.rotation.set(pose.ax, pose.ay, pose.az);
    this.foreR.rotation.x = pose.f;
    this.swordMesh.rotation.set(pose.wx, 0, pose.wz);
    this.armL.rotation.set(pose.lax, pose.lay, pose.laz);
    this.foreL.rotation.x = pose.lf;
    this.offHolder.rotation.set(pose.lwx, 0, 0);
    this.throwHolder.rotation.set(Math.PI / 2 + 0.4, 0, 0);
    this.rig.rotation.y = pose.twist + this.spinAngle;
    this.rig.rotation.x += pose.lean;
    this.rig.position.y += pose.hop + (this.superPose?.lift ?? 0);
    if (pose.stance > 0.01) {
      // breiter Ausfallschritt, Knie gebeugt
      const k = Math.min(1, pose.stance);
      const deep = pose.stance;
      this.legL.rotation.x = lerp(this.legL.rotation.x, -0.72 * deep - pose.lean * 0.6, k);
      this.legR.rotation.x = lerp(this.legR.rotation.x, 0.52 * deep - pose.lean * 0.6, k);
      this.shinL.rotation.x = lerp(this.shinL.rotation.x, 0.75 * deep, k);
      this.shinR.rotation.x = lerp(this.shinR.rotation.x, 0.42 * deep, k);
    }

    // ---- Waffen sichtbar / Ausrüst-Effekt
    const hideMelee = this.bowDrawing || this.throwT >= 0 || game.forgeMelee.bladeAway || (this.has('orbit') && !this.showcasing);
    this.swordMesh.visible = !hideMelee;
    this.offHolder.visible = !hideMelee;
    this.equipPop = Math.max(0, this.equipPop - dt * 3.2);
    const pop = 1 + Math.sin(this.equipPop * Math.PI) * 0.35;
    this.giant = damp(this.giant, this.has('gigant') && !this.showcasing ? (this.offModel || this.meleeDef.melee!.style === 'thrust' ? 1.65 : 2.1) : 1, 7, dt);
    this.meleeModel.root.scale.setScalar(pop * this.giant);
    if (this.offModel) this.offModel.root.scale.setScalar(pop * this.giant);

    // ---- Aufladeleuchten der Nahkampfwaffe
    const def = this.meleeDef;
    const charging = this.swordCharging;
    const heavyActive = !!(this.atk && this.atk.heavy);
    this.swordGlow.visible = charging || heavyActive;
    if (charging || heavyActive) lightField.point(this.pos.x, this.pos.y + 1.4, this.pos.z, def.color, 6 + this.swordCharge * 3, heavyActive ? 2.6 : this.swordCharge * 2.2);
    if (charging) {
      const pulse = 0.85 + Math.sin(t * 20) * 0.1;
      this.swordGlow.scale.setScalar((0.8 + this.swordCharge * 2.0) * pulse);
      (this.swordGlow.material as THREE.SpriteMaterial).opacity = 0.35 + this.swordCharge * 0.45;
      this.meleeMat.emissive.setHex(def.color).multiplyScalar(0.15 + this.swordCharge * 0.6 + Math.sin(t * 22) * 0.08 * this.swordCharge);
    } else if (heavyActive) {
      this.swordGlow.scale.setScalar(2.4);
      (this.swordGlow.material as THREE.SpriteMaterial).opacity = 0.6;
      this.meleeMat.emissive.setHex(def.color).multiplyScalar(0.7);
    } else {
      (this.swordGlow.material as THREE.SpriteMaterial).opacity = 0;
      this.meleeMat.emissive.setRGB(0, 0, 0);
    }
    (this.swordGlow.material as THREE.SpriteMaterial).color.setHex(this.superPose ? this.superGlow : def.color);
    if (this.superPose) {
      this.swordGlow.visible = true;
      this.swordGlow.scale.setScalar(2.6 + Math.sin(t * 18) * 0.4);
      (this.swordGlow.material as THREE.SpriteMaterial).opacity = 0.75 * this.superPose.k;
      this.meleeMat.emissive.setHex(this.superGlow).multiplyScalar(1.4 * this.superPose.k);
    }

    // ---- Fernkampfwaffe
    const r = this.rangedDef.ranged!;
    this.bowGroup.visible = this.bowDrawing && r.pose !== 'throw';
    this.bowBack.visible = !this.bowDrawing || r.pose === 'throw';
    if (this.bowDrawing) {
      const c = this.bowCharge;
      this.bowPivot.rotation.set(-this.aimPitch, 0, 0);
      if (r.pose === 'bow') {
        this.bowGroup.scale.setScalar(1 + c * 0.05);
        this.bowArrow.position.z = 0.24 - c * 0.18;
        this.bowArrow.visible = c >= MIN_RANGED_CHARGE;
        this.updateBowString(this.bowArrow.position.z - 0.45);
        this.bowGroup.position.set(0, -0.12 + Math.sin(t * 3) * 0.01, 0.44 - c * 0.08);
        this.aimBowAt(game);
      } else {
        this.bowGroup.scale.setScalar(1);
        this.bowGroup.position.set(0, -0.12 - this.kick * 0.04, 0.44 - this.kick * 0.08);
      }
      const glowC = r.charge > 0 ? c : 0.35 + this.kick * 0.5;
      this.bowGlow.scale.setScalar(0.4 + glowC * 1.1);
      (this.bowGlow.material as THREE.SpriteMaterial).opacity = r.charge > 0 && c >= 0.98 ? 0.55 : glowC * 0.3;
      this.rangedMat.emissive.setHex(this.rangedDef.color).multiplyScalar(glowC * 0.4);
    } else {
      this.rangedMat.emissive.setRGB(0, 0, 0);
    }
    if (this.bowGlow.parent !== (r.pose === 'bow' ? this.bowGroup : this.rangedMuzzle)) {
      (r.pose === 'bow' ? this.bowGroup : this.rangedMuzzle).add(this.bowGlow);
      this.bowGlow.position.set(0, 0, r.pose === 'bow' ? 0.6 : 0);
    }

    look?.update(ls);

    // ---- Leuchtspur
    this.group.updateMatrixWorld(true);
    this.meleeBase.getWorldPosition(this.tmpA);
    this.meleeTip.getWorldPosition(this.tmpB);
    this.trail.update(dt, trailOn && !hideMelee, this.tmpA, this.tmpB);
    if (this.offModel) {
      this.offBase.getWorldPosition(this.tmpA);
      this.offTip.getWorldPosition(this.tmpB);
      this.trail2.update(dt, trailOn && !hideMelee, this.tmpA, this.tmpB);
    } else {
      this.trail2.update(dt, false, this.tmpA, this.tmpB);
    }
    this.updateCape(dt, true);
  }

  /** Hauptmenü: in Pose vor der Kamera – atmet, der Umhang weht. */
  showcase(dt: number, yaw: number, game: Game): void {
    this.time += dt;
    this.yaw = yaw;
    this.facing.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.groundY = game.world.heightAt(this.pos.x, this.pos.z);
    this.group.position.copy(this.pos);
    this.group.rotation.y = yaw;
    this.showcasing = true;
    // Probeschlag der Heldenhalle (im Kampf schaltet updateMelee die Zeit weiter)
    if (this.atk && (this.atk.t += dt) >= this.atk.dur) this.atk = null;
    this.animate(dt, game);
    this.showcasing = false;
  }

  private updateCape(dt: number, collide: boolean): void {
    this.group.updateMatrixWorld(true);
    for (const cape of this.capes) cape.update(dt, this.rig.matrixWorld, {
      ground: this.groundY,
      slopeX: this.slopeX,
      slopeZ: this.slopeZ,
      originX: this.pos.x,
      originZ: this.pos.z,
      speed: this.showcasing ? 2.6 : Math.hypot(this.vel.x, this.vel.z),
      faceX: this.facing.x,
      faceZ: this.facing.z,
      legBack: Math.max(0, Math.sin(this.legL.rotation.x), Math.sin(this.legR.rotation.x)),
      collide,
    });
  }

  /** Grundhaltung der Arme ohne laufenden Angriff (Laufen, Aufladen, Zielen). */
  private basePose(t: number, sw: number, speedFactor: number): Pose {
    const sf = Math.min(1, speedFactor);
    const PI = Math.PI;
    const p: Pose = {
      ax: -0.15 + sw * 0.42 * sf,
      ay: 0,
      az: 0.1,
      f: -0.3 - Math.max(0, sw) * 0.5 * sf,
      wx: PI / 2,
      wz: 0,
      lax: -sw * 0.5 * sf,
      lay: 0,
      laz: -0.1,
      lf: -0.25 - Math.max(0, -sw) * 0.5 * sf,
      lwx: PI / 2,
      twist: 0,
      lean: 0,
      hop: 0,
      stance: 0,
    };
    const m = this.meleeDef.melee!;
    const twoHanded = TWO_HANDED.has(this.meleeDef.id);
    if (twoHanded) {
      // Waffe schräg vor dem Körper getragen
      p.ax = -0.55 + sw * 0.12 * sf;
      p.f = -1.0;
      p.wx = PI / 2 + 0.5;
      p.lax = -0.6;
      p.lay = 0.65;
      p.lf = -1.1;
    } else if (this.offModel) {
      p.lf = -0.9;
      p.f = -0.8;
    }

    if (this.swordCharging) {
      const c = this.swordCharge;
      const j = Math.sin(t * 28) * 0.03 * c;
      if (m.heavy === 'whirl' || m.heavy === 'reap' || m.heavy === 'chainwhirl' || m.heavy === 'cyclone' || m.heavy === 'breath') {
        Object.assign(p, { ax: -1.2 + j, ay: 1.3, az: 0.3, f: -0.3, wx: PI - 0.2, twist: 0.6 * c, lean: 0.1, hop: -0.06 * c });
      } else if (m.heavy === 'lunge' || m.heavy === 'flurry' || m.heavy === 'iai' || m.heavy === 'uppercut') {
        Object.assign(p, { ax: 0.3 + j, ay: -0.2, az: 0.15, f: -1.5, wx: PI, twist: -0.35 * c, lean: 0.2 * c, hop: -0.1 * c });
      } else {
        Object.assign(p, { ax: -2.7 - 0.3 * c + j, ay: 0.1, az: 0.15, f: -0.5, wx: PI - 0.2, lean: -0.15 * c });
      }
      if (twoHanded) Object.assign(p, { lax: p.ax, lay: p.ay + 0.4, laz: -0.1, lf: p.f - 0.35 });
    }

    const r = this.rangedDef.ranged!;
    const pitch = this.aimPitch;
    if (this.bowDrawing) {
      const c = this.bowCharge;
      if (r.pose === 'bow') {
        Object.assign(p, { lax: -1.42 - pitch, lay: 0, laz: 0.3, lf: -0.1, ax: -1.3 - pitch * 0.9 + c * 0.3, ay: 0, az: -0.55 - c * 0.1, f: -1.1 - c * 0.5 });
      } else if (r.pose === 'crossbow') {
        Object.assign(p, { lax: -1.45 - pitch, lay: 0, laz: 0.25, lf: -0.25, ax: -1.35 - pitch + this.kick * 0.2, ay: -0.2, az: -0.45, f: -0.45 });
      } else if (r.pose === 'staff') {
        Object.assign(p, { lax: -1.05 - pitch * 0.8, lay: 0, laz: 0.15, lf: -0.45, ax: -1.45 - pitch + this.kick * 0.35, ay: -0.25, az: -0.1, f: -0.15 - this.kick * 0.4, twist: -0.12 });
      } else {
        Object.assign(p, { ax: -2.7 - c * 0.3, ay: 0.25, az: 0.35, f: -1.1, lax: -1.35 - pitch, lay: 0, laz: 0.2, lf: -0.1, twist: 0.35 + 0.15 * c });
      }
    }
    if (this.throwT >= 0) {
      const u = easeOutCubic(Math.min(1, this.throwT / 0.2));
      Object.assign(p, { ax: lerp(-2.9, -0.5, u), ay: lerp(0.25, -0.3, u), az: 0.2, f: lerp(-1.1, 0, u), twist: lerp(0.45, -0.35, u), lean: 0.15 * u });
    }
    return p;
  }

  /** Pose eines laufenden Angriffs über Schlüsselposen (Ausholen → Schlag → Nachschwung). */
  private attackPose(a: Attack, base: Pose): { pose: Pose; trail: boolean } {
    const PI = Math.PI;
    const p = Math.min(1, a.t / a.dur);
    const s = a.side;
    const twoHanded = TWO_HANDED.has(this.meleeDef.id);
    let keys: Key[];
    let trail: [number, number] = [0, 1];

    if (!a.heavy) {
      if (a.style === 'slash' && a.finisher) {
        // Sprunghieb
        const up: Partial<Pose> = { ax: -3.05, ay: 0.35, az: 0.35, f: -1.1, wx: PI - 0.2, twist: 0.45, lean: -0.35, hop: 0.75, stance: 0.4 };
        const down: Partial<Pose> = { ax: -0.45, ay: -0.3, az: 0, f: 0, wx: PI - 0.5, twist: -0.25, lean: 0.55, hop: -0.24, stance: 1.2 };
        keys = [
          { t: 0.24, p: up },
          { t: 0.44, snap: true, p: down },
          { t: 0.74, p: down },
        ];
        trail = [0.2, 0.55];
      } else if (a.style === 'slash') {
        const done: Partial<Pose> = { ax: -1.4, ay: -s * 1.6, az: 0.1, f: -0.05, wx: PI - 0.1, twist: -s * 0.75, lean: 0.2, hop: -0.12, stance: 1 };
        keys = [
          { t: 0.13, p: { ax: -1.25, ay: s * 1.8, az: 0.25, f: -0.85, wx: PI - 0.4, twist: s * 0.8, lean: -0.08, hop: -0.05, stance: 0.5 } },
          { t: 0.36, snap: true, p: done },
          { t: 0.62, p: { ...done, ay: -s * 1.75, twist: -s * 0.8 } },
        ];
        trail = [0.11, 0.48];
      } else if (a.style === 'thrust') {
        const done: Partial<Pose> = { ax: -1.55, ay: -0.1, az: 0.05, f: -0.02, wx: PI, twist: -0.4, lean: a.finisher ? 0.48 : 0.3, hop: -0.14, stance: 1.2 };
        keys = [
          { t: a.finisher ? 0.24 : 0.17, p: { ax: 0.45, ay: 0.2, az: 0.15, f: -1.9, wx: PI, twist: 0.6, lean: -0.12, hop: 0.02, stance: 0.4 } },
          { t: a.finisher ? 0.42 : 0.34, snap: true, p: done },
          { t: 0.68, p: done },
        ];
        trail = [0.15, 0.55];
      } else if (a.style === 'smash') {
        const down: Partial<Pose> = { ax: -0.65, ay: -0.05, az: 0, f: 0, wx: PI - 0.65, lean: 0.5, hop: -0.2, stance: 1.2 };
        keys = [
          { t: a.finisher ? 0.34 : 0.3, p: { ax: -3.1, ay: 0.1, az: 0.1, f: -0.6, wx: PI - 0.2, twist: 0.2, lean: -0.35, hop: a.finisher ? 1.0 : 0.14, stance: 0.4 } },
          { t: a.finisher ? 0.52 : 0.47, snap: true, p: down },
          { t: 0.78, p: down },
        ];
        trail = [0.28, 0.62];
      } else if (a.style === 'sweep') {
        const done: Partial<Pose> = { ax: -1.1, ay: -s * 2.2, az: 0.1, f: -0.1, wx: PI - 0.3, twist: -s * 0.85, lean: 0.2, hop: -0.14, stance: 1 };
        keys = a.finisher
          ? [
              { t: 0.16, p: { ax: -1.3, ay: s * 1.4, az: 0.35, f: -0.2, wx: PI - 0.2, twist: s * 0.5, hop: -0.14 } },
              { t: 0.62, p: { ax: -1.4, ay: s * 1.1, az: 0.35, f: -0.1, wx: PI - 0.2, lean: 0.08, hop: 0.12, stance: 0.5 } },
            ]
          : [
              { t: 0.17, p: { ax: -1.0, ay: s * 2.2, az: 0.3, f: -0.45, wx: PI - 0.25, twist: s * 0.95, lean: -0.08, stance: 0.5 } },
              { t: 0.42, snap: true, p: done },
              { t: 0.66, p: done },
            ];
        trail = a.finisher ? [0.1, 0.7] : [0.15, 0.55];
      } else if (a.finisher) {
        // Zwillingsdolche: gekreuzter Doppelschnitt
        const down: Partial<Pose> = { ax: -0.85, ay: -0.85, f: -0.1, wx: PI, lax: -0.85, lay: 0.85, lf: -0.1, lwx: PI, lean: 0.4, hop: -0.2, stance: 1.2 };
        keys = [
          { t: 0.2, p: { ax: -2.5, ay: 1.0, f: -0.7, wx: PI - 0.2, lax: -2.5, lay: -1.0, lf: -0.7, lwx: PI - 0.2, lean: -0.2, hop: 0.45, stance: 0.4 } },
          { t: 0.4, snap: true, p: down },
          { t: 0.7, p: down },
        ];
        trail = [0.18, 0.55];
      } else {
        // abwechselnd rechts / links zustechen
        const guardR: Partial<Pose> = { ax: -0.9, ay: -0.2, f: -1.3, wx: PI / 2 + 0.4 };
        const guardL: Partial<Pose> = { lax: -0.9, lay: 0.2, lf: -1.3, lwx: PI / 2 + 0.4 };
        const hit: Partial<Pose> =
          s > 0
            ? { ...guardL, ax: -1.55, ay: -0.25, f: -0.02, wx: PI, twist: -0.45, lean: 0.22, hop: -0.1, stance: 0.8 }
            : { ...guardR, lax: -1.55, lay: 0.25, lf: -0.02, lwx: PI, twist: 0.45, lean: 0.22, hop: -0.1, stance: 0.8 };
        keys = [
          { t: 0.13, p: s > 0 ? { ...guardL, ax: 0.3, ay: 0.15, f: -1.7, wx: PI, twist: 0.45 } : { ...guardR, lax: 0.3, lay: -0.15, lf: -1.7, lwx: PI, twist: -0.45 } },
          { t: 0.32, snap: true, p: hit },
          { t: 0.6, p: hit },
        ];
        trail = [0.1, 0.45];
      }
    } else {
      switch (a.kind) {
        case 'chime':
        case 'tide':
        case 'fan':
        case 'maul':
          keys = arsenalPose(a.kind);
          trail = [0.25, 0.72];
          break;
        case 'whirl':
        case 'reap':
        case 'chainwhirl':
        case 'cyclone': {
          const out: Partial<Pose> = { ax: -1.45, ay: 1.1, az: 0.35, f: -0.1, wx: PI - 0.2, lean: 0.08, hop: -0.1, stance: 0.6 };
          keys = [
            { t: 0.12, p: out },
            { t: a.kind === 'cyclone' ? 0.92 : 0.82, p: out },
          ];
          trail = [0.1, a.kind === 'cyclone' ? 0.95 : 0.88];
          break;
        }
        case 'slam': {
          const up: Partial<Pose> = { ax: -3.05, ay: 0.1, az: 0.15, f: -0.4, wx: PI - 0.15, lean: -0.35 };
          keys = [
            { t: 0.28, p: { ...up, hop: 1.9, stance: 0.3 } },
            { t: 0.45, p: { ...up, hop: 1.75, stance: 0.3 } },
            { t: 0.56, snap: true, p: { ax: -0.6, ay: 0, az: 0, f: 0, wx: PI - 0.7, lean: 0.6, hop: -0.3, stance: 1.4 } },
            { t: 0.8, p: { ax: -0.65, ay: 0, az: 0, f: -0.05, wx: PI - 0.7, lean: 0.45, hop: -0.22, stance: 1.3 } },
          ];
          trail = [0.42, 0.68];
          break;
        }
        case 'lunge': {
          const strike: Partial<Pose> = { ax: -1.55, ay: -0.1, az: 0.05, f: -0.02, wx: PI, twist: -0.35, lean: 0.45, stance: 1.3 };
          keys = [
            { t: 0.1, p: { ax: 0.35, ay: 0.15, az: 0.15, f: -1.75, wx: PI, twist: 0.45, lean: 0.1, hop: -0.14, stance: 0.8 } },
            { t: 0.2, snap: true, p: strike },
            { t: 0.75, p: strike },
          ];
          trail = [0.12, 0.8];
          break;
        }
        case 'flurry': {
          // sechs schnelle Einzelstöße
          const n = a.hits.length;
          const i = clamp(Math.floor((p - 0.05) / (0.65 / n)), 0, n - 1);
          const u = clamp(((p - 0.05) % (0.65 / n)) / (0.65 / n), 0, 1);
          const right = this.offModel ? i % 2 === 0 : true;
          const k = u < 0.4 ? smooth(u / 0.4) : 1 - smooth((u - 0.4) / 0.6) * 0.6;
          const pull = { ax: 0.2, f: -1.6 };
          const hit = { ax: -1.5 + (i % 3) * 0.15, f: -0.05 };
          const out: Partial<Pose> = right
            ? { ax: lerp(pull.ax, hit.ax, k), ay: (i % 2 ? 0.25 : -0.25) * k, f: lerp(pull.f, hit.f, k), wx: PI, twist: lerp(0.3, -0.4, k), lean: 0.22, stance: 1 }
            : { lax: lerp(pull.ax, hit.ax, k), lay: 0.2 * k, lf: lerp(pull.f, hit.f, k), lwx: PI, twist: lerp(-0.3, 0.4, k), lean: 0.22, stance: 1 };
          if (p < 0.05 || p > 0.75) {
            const w = p < 0.05 ? p / 0.05 : 1 - (p - 0.75) / 0.25;
            return { pose: mix(base, { ...base, ...out }, smooth(clamp(w, 0, 1))), trail: true };
          }
          return { pose: { ...base, ...out }, trail: true };
        }
        case 'iai': {
          const done: Partial<Pose> = { ax: -1.4, ay: 1.7, az: 0.3, f: -0.05, wx: PI - 0.2, twist: 0.7, lean: 0.15, hop: -0.1, stance: 1.2 };
          keys = [
            { t: 0.25, p: { ax: 0.4, ay: -0.9, az: 0.1, f: -0.4, wx: PI - 0.2, twist: -0.7, lean: 0.45, hop: -0.3, stance: 1.3 } },
            { t: 0.34, snap: true, p: done },
            { t: 0.72, p: done },
          ];
          trail = [0.25, 0.6];
          break;
        }
        case 'uppercut': {
          const low: Partial<Pose> = { ax: 0.35, ay: 0.1, az: 0.1, f: -1.5, wx: PI, lax: 0.35, lay: -0.1, lf: -1.5, lwx: PI, lean: 0.4, hop: -0.3, stance: 1.2 };
          const up: Partial<Pose> = { ax: -3.0, ay: 0.1, f: -0.15, wx: PI, lax: -2.9, lay: -0.1, lf: -0.2, lwx: PI, lean: -0.3, hop: 1.7, stance: 0.3 };
          const down: Partial<Pose> = { ax: -0.5, ay: -0.2, f: -0.1, wx: PI - 0.4, lax: -0.5, lay: 0.2, lf: -0.1, lwx: PI - 0.4, lean: 0.62, hop: -0.3, stance: 1.4 };
          keys = [
            { t: 0.18, p: low },
            { t: 0.3, snap: true, p: up },
            { t: 0.45, p: up },
            { t: 0.58, snap: true, p: down },
            { t: 0.82, p: down },
          ];
          trail = [0.18, 0.7];
          break;
        }
        case 'breath': {
          const hold = (tw: number): Partial<Pose> => ({ ax: -1.5, ay: -tw * 0.7, az: 0.15, f: -0.1, wx: PI / 2, twist: tw, lean: 0.14, hop: -0.12, stance: 1 });
          keys = [
            { t: 0.12, p: hold(-0.85) },
            { t: 0.9, p: hold(0.85) },
          ];
          trail = [0, 0];
          break;
        }
        case 'storm': {
          const up: Partial<Pose> = { ax: -3.05, ay: 0.05, az: 0.15, f: -0.05, wx: PI, lean: -0.2, hop: 0.12, stance: 0.5 };
          keys = [
            { t: 0.35, p: up },
            { t: 0.8, p: up },
          ];
          trail = [0.15, 0.45];
          break;
        }
        default: {
          // firewave / frostnova: hochreißen und in den Boden rammen
          const down: Partial<Pose> = { ax: -0.35, ay: 0, az: 0.05, f: -0.35, wx: PI + 0.1, lean: 0.6, hop: -0.28, stance: 1.3 };
          keys = [
            { t: 0.28, p: { ax: -3.0, ay: 0, az: 0.1, f: -0.2, wx: PI, lean: -0.3, hop: 0.45 } },
            { t: 0.4, snap: true, p: down },
            { t: 0.72, p: down },
          ];
          trail = [0.26, 0.48];
        }
      }
    }

    // Schlüsselposen auswerten
    const all: Key[] = [{ t: 0, p: {} }, ...keys, { t: 1, p: {} }];
    let i = 0;
    while (i < all.length - 2 && p > all[i + 1].t) i++;
    const k0 = all[i];
    const k1 = all[i + 1];
    const u = clamp((p - k0.t) / Math.max(0.0001, k1.t - k0.t), 0, 1);
    const e = k1.snap ? 1 - Math.pow(1 - u, 4) : smooth(u);
    const p0 = { ...base, ...k0.p };
    const p1 = { ...base, ...k1.p };
    const out = mix(p0, p1, e);
    if (twoHanded && a.style !== 'dual') {
      out.lax = out.ax * 0.95;
      out.lay = out.ay + 0.35;
      out.laz = -0.1;
      out.lf = out.f - 0.3;
    }
    return { pose: out, trail: p >= trail[0] && p <= trail[1] };
  }
}
