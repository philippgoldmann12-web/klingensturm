import * as THREE from 'three';
import { getDifficulty } from './difficulty';
import type { Game } from './game';
import { clamp, damp, easeOutCubic, lerp, TAU } from './math';
import { ATTACKS } from './attacks';
import { BEHAVIOURS, type AICtx, type Behaviour, type Steer } from './enemyAI';
import { createEnemyModel, gibMaterials } from './enemyModels';
import type { CharParts } from './models';
import type { Player } from './player';
import type { BossId } from './boss/common';
import { BOSSES } from './boss/defs';
import type { EliteState } from './boss/elites';
import { bossGibMaterials, createBossModel, type BossModelId } from './boss/models';
import { mirrorImage } from './boss/spiegel';
import { starAnchor } from './boss/sternwart';
import { heightAt, World } from './world';

export type EnemyType =
  | 'grunt'
  | 'runner'
  | 'brute'
  | 'shooter'
  | 'boss'
  // neue Gegner
  | 'tick'
  | 'mimic'
  | 'sniper'
  | 'slime'
  | 'chain'
  | 'worm'
  | 'drummer'
  | 'eye'
  | 'shepherd'
  | 'goblin'
  | 'wraith'
  // Beiwerk der Bosskämpfe
  | 'spiegelbild'
  | 'anker';

export interface SpawnOpts {
  /** Generation beim Teilen (Gallertmutter) */
  gen?: number;
  /** welcher Boss (nur für Typ 'boss') */
  boss?: BossId;
  /** Koop: Nummer beim Gastgeber (Gäste vergeben keine eigenen) */
  id?: number;
}

/** Was ein Held einem Gegner außer Schaden noch antun kann */
export type Status = 'slow' | 'stun' | 'burn' | 'pull' | 'shove' | 'drag' | 'lift' | 'halt';

/**
 * Koop-Weiche für solche Wirkungen: `false` lässt sie verpuffen (Abbilder der
 * Mitspieler), beim Gast geht zugleich eine Meldung an den Gastgeber hinaus.
 */
type StatusGate = (e: Enemy, what: Status, a: number, b: number, c: number) => boolean;
let gate: StatusGate | null = null;
export function setStatusGate(g: StatusGate | null): void {
  gate = g;
}

/** Zusatzinfos zu einem Treffer (Wucht der Reaktion). */
export interface EnemyHit {
  heavy?: boolean;
  /** nach oben schleudern (m/s bei Masse 1) */
  launch?: number;
  crit?: boolean;
}

interface EnemyConfig {
  hp: number;
  speed: number;
  damage: number;
  radius: number;
  xp: number;
  attackRange: number;
  attackCd: number;
  windup: number;
  height: number;
  mass: number;
  color: number;
  /** Farbe der Spritzer und Flecken */
  ichor: number;
}

const CONFIG: Record<EnemyType, EnemyConfig> = {
  grunt: { hp: 46, speed: 3.2, damage: 11, radius: 0.52, xp: 8, attackRange: 1.9, attackCd: 1.35, windup: 0.46, height: 1.85, mass: 1, color: 0x9c6bd6, ichor: 0x46661c },
  runner: { hp: 28, speed: 5.5, damage: 8, radius: 0.44, xp: 7, attackRange: 1.7, attackCd: 1.0, windup: 0.36, height: 1.7, mass: 0.8, color: 0xe0604a, ichor: 0x6e100c },
  brute: { hp: 190, speed: 2.25, damage: 24, radius: 0.95, xp: 24, attackRange: 2.6, attackCd: 1.9, windup: 0.74, height: 2.9, mass: 3, color: 0xc98a4a, ichor: 0x7a3a0c },
  shooter: { hp: 52, speed: 2.9, damage: 12, radius: 0.58, xp: 13, attackRange: 24, attackCd: 2.6, windup: 0.6, height: 2.15, mass: 0.9, color: 0x62d8ff, ichor: 0x1c6a8a },
  boss: { hp: 430, speed: 2.4, damage: 30, radius: 1.7, xp: 240, attackRange: 4.4, attackCd: 2.2, windup: 0.8, height: 5.4, mass: 9, color: 0xff5a3c, ichor: 0x7a1206 },
  tick: { hp: 20, speed: 6.4, damage: 30, radius: 0.48, xp: 6, attackRange: 2.2, attackCd: 99, windup: 0.8, height: 0.95, mass: 0.6, color: 0xff8a1a, ichor: 0x6a3a08 },
  mimic: { hp: 120, speed: 6.6, damage: 22, radius: 0.78, xp: 70, attackRange: 2.1, attackCd: 1.05, windup: 0.3, height: 1.25, mass: 1.6, color: 0xffd36e, ichor: 0x8a6a1a },
  sniper: { hp: 62, speed: 2.7, damage: 34, radius: 0.55, xp: 18, attackRange: 2, attackCd: 1.6, windup: 0.5, height: 2.4, mass: 1, color: 0xff3344, ichor: 0x4a0a12 },
  slime: { hp: 125, speed: 2.5, damage: 14, radius: 1.0, xp: 12, attackRange: 1.9, attackCd: 1.5, windup: 0.5, height: 1.5, mass: 2.2, color: 0x7dff6a, ichor: 0x3a9a2a },
  chain: { hp: 115, speed: 2.9, damage: 15, radius: 0.64, xp: 18, attackRange: 2.1, attackCd: 1.4, windup: 0.5, height: 2.2, mass: 1.7, color: 0xff6a2a, ichor: 0x5a1a0a },
  worm: { hp: 150, speed: 6.6, damage: 28, radius: 0.85, xp: 24, attackRange: 2.4, attackCd: 1.6, windup: 0.55, height: 2.7, mass: 2.6, color: 0xd8a070, ichor: 0x6a3a1a },
  drummer: { hp: 160, speed: 2.3, damage: 13, radius: 0.85, xp: 26, attackRange: 2.3, attackCd: 1.8, windup: 0.6, height: 2.4, mass: 2.8, color: 0xe0582a, ichor: 0x6a1a0a },
  eye: { hp: 135, speed: 2.1, damage: 10, radius: 0.95, xp: 30, attackRange: 2, attackCd: 99, windup: 0.5, height: 3.6, mass: 2, color: 0xb06aff, ichor: 0x3a0a5a },
  shepherd: { hp: 115, speed: 2.5, damage: 10, radius: 0.6, xp: 28, attackRange: 2, attackCd: 99, windup: 0.5, height: 2.8, mass: 1.2, color: 0x6affd8, ichor: 0x0a4a3a },
  goblin: { hp: 170, speed: 5.6, damage: 0, radius: 0.55, xp: 110, attackRange: 0, attackCd: 99, windup: 0.5, height: 1.4, mass: 1, color: 0xffd040, ichor: 0x8a6a1a },
  wraith: { hp: 24, speed: 4.8, damage: 9, radius: 0.48, xp: 2, attackRange: 1.8, attackCd: 1.1, windup: 0.34, height: 1.85, mass: 0.6, color: 0x8affe8, ichor: 0x2a8a7a },
  spiegelbild: { hp: 2, speed: 0, damage: 0, radius: 1.2, xp: 0, attackRange: 0, attackCd: 99, windup: 0.5, height: 4.8, mass: 20, color: 0xd050ff, ichor: 0x4a1a6a },
  anker: { hp: 100, speed: 0, damage: 14, radius: 0.9, xp: 6, attackRange: 0, attackCd: 99, windup: 0.5, height: 2.8, mass: 30, color: 0x6ab8ff, ichor: 0x1a3a6a },
};

/** Gallertmutter: Größe, Leben und XP je Generation */
const SLIME_GEN = [
  { scale: 1, hp: 1, xp: 1 },
  { scale: 0.66, hp: 0.4, xp: 0.5 },
  { scale: 0.44, hp: 0.17, xp: 0.3 },
];

/** platzen, zerfließen oder verwehen – keine Körperteile */
const NO_GIBS = new Set<EnemyType>(['tick', 'slime', 'wraith', 'spiegelbild', 'anker']);

let nextId = 1;

// Weicher Kontaktschatten unter jedem Gegner (geteilt, wird nie entsorgt)
let blobGeo: THREE.PlaneGeometry | null = null;
let blobMat: THREE.MeshBasicMaterial | null = null;
function makeBlobShadow(radius: number): THREE.Mesh {
  if (!blobGeo || !blobMat) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    // dunkler Kern, außen ein dünner roter Saum: Feinde erkennt man am Boden
    g.addColorStop(0, 'rgba(2,3,10,0.72)');
    g.addColorStop(0.46, 'rgba(2,3,10,0.42)');
    g.addColorStop(0.7, 'rgba(90,6,16,0.22)');
    g.addColorStop(0.83, 'rgba(255,72,62,0.5)');
    g.addColorStop(0.9, 'rgba(255,72,62,0)');
    g.addColorStop(1, 'rgba(255,72,62,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    blobGeo = new THREE.PlaneGeometry(1, 1);
    blobGeo.rotateX(-Math.PI / 2);
    blobMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
  }
  const m = new THREE.Mesh(blobGeo, blobMat);
  m.userData.shared = true;
  m.userData.noGhost = true;
  m.scale.setScalar(radius * 3.2);
  m.position.y = 0.07;
  m.renderOrder = 1;
  return m;
}

const _v = new THREE.Vector3();
const _c = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _fwd = new THREE.Vector3(0, 0, 1);

export class Enemy {
  readonly id: number;
  readonly type: EnemyType;
  readonly pos = new THREE.Vector3();
  readonly group = new THREE.Group();
  radius: number;
  height: number;
  mass: number;
  readonly cfg: EnemyConfig;

  maxHp: number;
  hp: number;
  damage: number;
  speed: number;
  xpValue: number;

  dead = false;
  deadT = 0;
  /** wie lange die Leiche noch bleibt */
  corpseLife = 0.5;
  spawnT = 0;
  spawnK = 0;
  flash = 0;
  walkPhase = Math.random() * TAU;
  attackCdT = 0.5 + Math.random() * 0.8;
  action: 'none' | 'windup' | 'slam' | 'volley' | 'special' = 'none';
  actionT = 0;
  strikeT = 0;
  slamCdT = 2;
  volleyCdT = 4;
  summonStage = 0;
  lungeT = 0;
  lungeCdT = 2 + Math.random() * 3;
  groundY = 0;
  kb = new THREE.Vector3();
  parts: CharParts;
  blob: THREE.Mesh;
  mats: THREE.MeshStandardMaterial[] = [];
  ownedMats: THREE.Material[] = [];
  stuck: THREE.Object3D[] = [];
  time = Math.random() * 10;

  // Trefferreaktion
  flinchX = 0;
  flinchZ = 0;
  flinchVX = 0;
  flinchVZ = 0;
  squash = 0;
  squashV = 0;
  shakeT = 0;
  shakeAmp = 0;
  shakeClock = 0;
  staggerT = 0;
  airY = 0;
  vy = 0;
  airborne = false;
  downT = 0;
  corpseV = new THREE.Vector3();
  corpseRoll = 0;
  bossBoomT = 0;

  // Statuseffekte
  slowT = 0;
  slowAmt = 0;
  stunT = 0;
  burnT = 0;
  burnDps = 0;
  burnTick = 0;

  // ---- neue Gegner
  /** Teilungsgeneration (Gallertmutter) */
  gen = 0;
  /** unter der Erde: nicht treffbar, schiebt niemanden */
  burrowed = false;
  /** schlummert getarnt (Gierschlund) */
  dormant = false;
  /** Schwebehöhe über dem Boden */
  hoverY = 0;
  /** Gelände der Welt: Tempo (Wasser, Sturm) und Haftung (Eis: Rückstoß hält länger) */
  terrainSpeed = 1;
  grip = 1;
  /** Kriegstrommel-Rausch: schneller und gepanzert */
  buffT = 0;
  /** Grundleuchten (Geister, Raserei) */
  readonly baseGlow = new THREE.Color(0, 0, 0);
  /** Schadensfaktor für eingehende Treffer (Verhalten kann ihn ändern) */
  takenMul = 1;
  /** Gegenstück (Kettenbrüder) */
  partner: Enemy | null = null;
  /** Zusatzobjekte in der Szene (Laser, Kette, Tarnung …) – werden mit entsorgt */
  readonly extras: THREE.Object3D[] = [];
  // ---- Bosse & Elite
  /** welcher Boss ist es (sonst null) */
  readonly bossId: BossId | null;
  /** Leben fällt nicht darunter, bis die nächste Phase begonnen hat */
  hpFloor = 0;
  /** gerade unverwundbar */
  shielded = false;
  /** weicht dem Spieler nicht aus (Sturmangriff) */
  noPush = false;
  /** Übungsgegner im Tutorial: steht nur da und greift nie an */
  dummy = false;
  /** Haltung beim Sonderangriff: 'light' bricht nur ein schwerer Treffer, 'all' gar keiner */
  poise: 'none' | 'light' | 'all' = 'none';
  elite: EliteState | null = null;
  /** Elite-Wächter, der gerade den Schaden abfängt */
  wardedBy: Enemy | null = null;
  /** freier Speicher für das Verhalten */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  mem: any = {};
  readonly beh: Behaviour | null;

  /** Koop: wessen Feuer hier brennt (−1 = das der Welt) */
  burnBy = 0;
  /** Koop: auf wen er es abgesehen hat, und wann er es sich neu überlegt */
  prey: Player | null = null;
  preyT = 0;

  constructor(scene: THREE.Scene, type: EnemyType, pos: THREE.Vector3, wave: number, opts: SpawnOpts = {}) {
    this.id = opts.id ?? nextId++;
    this.type = type;
    this.bossId = type === 'boss' ? (opts.boss ?? 'demon') : null;
    const variant = this.bossId && this.bossId !== 'demon' ? BOSSES[this.bossId] : null;
    this.cfg = variant ? { ...CONFIG.boss, ...variant.stats } : CONFIG[type];
    this.beh = variant ? variant.behaviour : type === 'spiegelbild' ? mirrorImage : type === 'anker' ? starAnchor : (BEHAVIOURS[type] ?? ATTACKS[type] ?? null);
    this.gen = opts.gen ?? 0;
    // zäher und bissiger: die Horde soll Druck machen
    const hpScale = (1 + (wave - 1) * 0.2 + Math.pow(wave, 1.75) * 0.015) * 2;
    // die ersten Wellen sind zum Reinkommen, ab Welle 4 beißen sie voll zu
    const dmgScale = (1 + (wave - 1) * 0.085) * (1.05 + Math.min(0.2, (wave - 1) * 0.07));
    const spdScale = 1 + Math.min(0.42, wave * 0.017);
    const diff = getDifficulty();
    this.maxHp = Math.round(this.cfg.hp * hpScale * diff.hp);
    this.hp = this.maxHp;
    this.damage = this.cfg.damage * dmgScale * diff.dmg;
    this.speed = this.cfg.speed * spdScale;
    this.radius = this.cfg.radius;
    this.height = this.cfg.height;
    this.mass = this.cfg.mass;
    // etwas mehr Erfahrung, weil jeder Gegner länger steht
    this.xpValue = Math.round(this.cfg.xp * (1 + wave * 0.04) * 1.15);
    if (type === 'slime') {
      const g = SLIME_GEN[Math.min(2, this.gen)];
      this.maxHp = Math.max(1, Math.round(this.maxHp * g.hp));
      this.hp = this.maxHp;
      this.radius *= g.scale;
      this.height *= g.scale;
      this.mass *= g.scale;
      this.xpValue = Math.max(1, Math.round(this.xpValue * g.xp));
      this.speed *= 1 + this.gen * 0.28;
      this.group.scale.setScalar(g.scale);
    }
    this.pos.copy(pos);
    this.groundY = heightAt(pos.x, pos.z);
    this.pos.y = this.groundY;
    this.parts = this.buildMesh(type);
    this.group.position.copy(this.pos);
    this.group.add(this.parts.visual);
    this.blob = makeBlobShadow(this.radius);
    this.group.add(this.blob);
    this.parts.visual.scale.setScalar(0.01);
    scene.add(this.group);
    this.beh?.init?.(this, scene);
  }

  /** nicht treffbar (tot, eingegraben) */
  get gone(): boolean {
    return this.dead || this.burrowed;
  }

  /** Verschwindet ohne Kill (Flucht, Geister lösen sich auf) */
  vanish(): void {
    if (this.dead) return;
    this.dead = true;
    this.deadT = 0;
    this.corpseLife = 0;
    this.group.visible = false;
    for (const x of this.extras) x.visible = false;
  }

  // ------------------------------------------------------------ Modelle
  /** Bosse und ihr Beiwerk bringen eigene Modelle mit */
  private bossModel(): BossModelId | null {
    if (this.type === 'spiegelbild') return 'spiegel';
    if (this.type === 'anker') return 'anker';
    return this.bossId ? BOSSES[this.bossId].model : null;
  }

  private buildMesh(type: EnemyType): CharParts {
    const own = this.bossModel();
    const model = own ? createBossModel(own) : createEnemyModel(type);
    this.mats.push(model.body);
    this.ownedMats.push(model.body, ...model.owned);
    return model.parts;
  }

  /** Holt der Gegner gerade zu einem Schlag aus, der gleich trifft? (perfektes Ausweichen) */
  threatens(px: number, pz: number): boolean {
    if (this.dead) return false;
    if (this.beh?.threatens) return this.beh.threatens(this, px, pz);
    const d = Math.hypot(px - this.pos.x, pz - this.pos.z);
    if (this.action === 'slam') return this.actionT < 0.4 && d < 7.6;
    if (this.action === 'windup' && this.type !== 'shooter') return this.actionT < 0.26 && d < this.cfg.attackRange + 1.6;
    return false;
  }

  // ------------------------------------------------------------- Update
  update(dt: number, player: { pos: THREE.Vector3; radius: number }, game: Game, all: Enemy[], realDt: number): void {
    this.time += dt;
    if (this.shakeT > 0) {
      this.shakeT -= realDt;
      this.shakeClock += realDt;
    }

    if (this.dead) {
      this.updateCorpse(dt, game);
      return;
    }

    this.spawnT += dt;
    this.spawnK = easeOutCubic(clamp(this.spawnT / 0.45, 0, 1));
    if (this.spawnT < 0.5) {
      this.applyHitPose(dt);
      return;
    }

    // Statuseffekte
    if (this.slowT > 0) this.slowT -= dt;
    if (this.stunT > 0) this.stunT -= dt;
    if (this.buffT > 0) this.buffT -= dt;
    if (this.burnT > 0) {
      this.burnT -= dt;
      this.burnTick -= dt;
      if (this.burnTick <= 0) {
        this.burnTick = 0.5;
        game.damageEnemy(this, this.burnDps * 0.5, false, 0, 0, 0, 'dot', { burn: true });
        game.effects.embers(_v.set(this.pos.x, this.pos.y + this.height * 0.45, this.pos.z), 0xff6a1a, 5, this.radius, 2.4);
        if (this.dead) return;
      }
    }
    const statusSpeed = (this.stunT > 0 ? 0 : this.slowT > 0 ? 1 - this.slowAmt : 1) * this.terrainSpeed;
    this.updateTint(realDt);

    this.attackCdT = Math.max(0, this.attackCdT - dt * (this.buffT > 0 ? 1.7 : 1));
    this.slamCdT = Math.max(0, this.slamCdT - dt);
    this.volleyCdT = Math.max(0, this.volleyCdT - dt);
    this.lungeCdT = Math.max(0, this.lungeCdT - dt);
    if (this.lungeT > 0) this.lungeT -= dt;
    if (this.staggerT > 0) this.staggerT -= dt;
    if (this.strikeT > 0) this.strikeT -= dt;
    if (this.downT > 0) this.downT -= dt;
    const reeling = this.staggerT > 0 || this.airborne || this.downT > 0;

    const px = player.pos.x;
    const pz = player.pos.z;
    let dx = px - this.pos.x;
    let dz = pz - this.pos.z;
    let dist = Math.hypot(dx, dz) || 0.0001;
    const nx = dx / dist;
    const nz = dz / dist;

    // Ausrichtung (beim Taumeln bleibt die Blickrichtung stehen)
    if (!reeling) this.group.rotation.y = Math.atan2(nx, nz);

    // Eigenes Verhalten der neuen Gegner
    let steer: Steer | void = undefined;
    if (this.beh?.think && !this.dummy) {
      CTX.px = px;
      CTX.pz = pz;
      CTX.dist = dist;
      CTX.nx = nx;
      CTX.nz = nz;
      CTX.reeling = reeling;
      CTX.statusSpeed = statusSpeed;
      CTX.all = all;
      steer = this.beh.think(this, dt, game, CTX);
      if (this.dead) return;
    }
    const buff = this.buffT > 0 ? 1.45 : 1;

    // Boss-Sonderaktionen
    if (this.type === 'boss' && !this.beh && this.stunT <= 0) {
      this.updateBoss(dt, player, game, dist, nx, nz);
      dx = player.pos.x - this.pos.x;
      dz = player.pos.z - this.pos.z;
      dist = Math.hypot(dx, dz) || 0.0001;
    }

    // Bewegung
    let moveSpeed = this.speed * statusSpeed * buff;
    let wantMove = !steer;
    if (this.dummy) {
      wantMove = false;
    } else if (this.type === 'shooter') {
      if (dist < 10) {
        wantMove = true;
        moveSpeed *= -0.75;
      } else if (dist < 17) {
        wantMove = false;
      }
    } else if (this.type === 'boss') {
      if (this.action !== 'none') wantMove = false;
      else if (dist < 4.2) wantMove = false;
    } else if (this.action !== 'none') {
      wantMove = false;
    } else if (dist < this.cfg.attackRange + 0.2) {
      wantMove = false;
    }

    if (this.type === 'runner' && !this.dummy && !reeling && this.lungeCdT <= 0 && dist > 3 && dist < 9) {
      this.lungeCdT = 3.5 + Math.random() * 2;
      this.lungeT = 0.35;
    }
    if (this.lungeT > 0) moveSpeed *= 2.4;

    if (wantMove && !reeling) {
      this.pos.x += nx * moveSpeed * dt;
      this.pos.z += nz * moveSpeed * dt;
    }
    if (steer) {
      if (!reeling && steer.speed !== 0) {
        this.pos.x += steer.mx * steer.speed * statusSpeed * buff * dt;
        this.pos.z += steer.mz * steer.speed * statusSpeed * buff * dt;
      }
      if (steer.face !== undefined && !reeling) this.group.rotation.y = steer.face;
    }

    // Gegenseitige Abstoßung – weggeschleuderte Gegner reißen andere mit
    const kbSpeed = Math.hypot(this.kb.x, this.kb.z);
    for (const other of all) {
      if (this.burrowed || this.dormant) break;
      if (other === this || other.dead || other.burrowed || other.dormant) continue;
      const ox = this.pos.x - other.pos.x;
      const oz = this.pos.z - other.pos.z;
      const minD = this.radius + other.radius;
      const d2 = ox * ox + oz * oz;
      if (d2 < minD * minD && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = (minD - d) * 0.5;
        const w = other.mass / (other.mass + this.mass);
        this.pos.x += (ox / d) * push * w;
        this.pos.z += (oz / d) * push * w;
        if (kbSpeed > 7 && other.staggerT <= 0 && other.type !== 'boss' && other.poise === 'none') {
          const share = 0.45 * clamp(this.mass / other.mass, 0.2, 1);
          other.kb.x += this.kb.x * share;
          other.kb.z += this.kb.z * share;
          other.staggerT = 0.22;
          other.action = 'none';
          other.reactTo(this.kb.x / kbSpeed, this.kb.z / kbSpeed, 0.6);
          this.kb.x *= 0.82;
          this.kb.z *= 0.82;
        }
      }
    }

    // Spieler nicht überrennen
    const pdx = this.pos.x - player.pos.x;
    const pdz = this.pos.z - player.pos.z;
    const pMin = this.radius + player.radius * 0.8;
    const pd2 = pdx * pdx + pdz * pdz;
    if (pd2 < pMin * pMin && pd2 > 0.0001 && !this.burrowed && !this.dormant && !this.noPush) {
      const pd = Math.sqrt(pd2);
      const push = (pMin - pd) * 0.7;
      this.pos.x += (pdx / pd) * push;
      this.pos.z += (pdz / pd) * push;
    }

    // Rückstoß
    this.pos.x += this.kb.x * dt;
    this.pos.z += this.kb.z * dt;
    const decay = Math.exp(-(this.airborne ? 3 : 9 * this.grip) * dt);
    this.kb.x *= decay;
    this.kb.z *= decay;

    // Terrain & Hindernisse
    game.world.resolve(this.pos, this.radius * 0.72);
    this.groundY = damp(this.groundY, game.world.heightAt(this.pos.x, this.pos.z), 12, dt);
    if (this.airborne) {
      this.vy -= 26 * dt;
      this.airY += this.vy * dt;
      if (this.airY <= 0) this.land(game);
    }
    const hover = this.type === 'shooter' ? 0.35 + Math.sin(this.time * 2.2) * 0.12 : this.hoverY;
    this.pos.y = this.groundY + hover + this.airY;

    // Angriffe
    if (!reeling && !this.dummy && (!steer || steer.attack)) this.updateAttack(dt, player, game, dist);

    this.group.position.copy(this.pos);
    this.blob.position.y = (0.07 - this.airY - hover) / Math.max(0.01, this.group.scale.y);
    const adt = dt * Math.max(0.05, statusSpeed);
    if (!this.beh?.animate?.(this, adt, dist)) this.animateBase(adt, dist);
    this.applyHitPose(dt);
  }

  private updateAttack(dt: number, player: { pos: THREE.Vector3; radius: number }, game: Game, dist: number): void {
    if (this.type === 'shooter') {
      if (this.action === 'none' && this.stunT <= 0 && dist < this.cfg.attackRange && this.attackCdT <= 0) {
        this.action = 'windup';
        this.actionT = this.cfg.windup;
        this.attackCdT = this.cfg.attackCd;
      }
      if (this.action === 'windup') {
        this.actionT -= dt;
        if (this.actionT <= 0) {
          this.action = 'none';
          this.fireOrb(game, player);
        }
      }
      return;
    }
    if (this.type === 'boss') return;
    if (this.action === 'none' && this.stunT <= 0 && dist < this.cfg.attackRange + player.radius && this.attackCdT <= 0) {
      this.action = 'windup';
      this.actionT = this.cfg.windup;
      this.attackCdT = this.cfg.attackCd;
      this.telegraphStrike(game, player);
    }
    if (this.action === 'windup') {
      this.actionT -= dt;
      if (this.actionT <= 0) {
        this.action = 'none';
        this.strikeT = 0.24;
        game.onEnemyStrike(this);
        if (dist < this.cfg.attackRange + player.radius + 0.9) game.player.takeDamage(this.damage, game, this);
      }
    }
  }

  /** Warnung vor einem Nahkampfschlag: Augenblitz, bei großen Gegnern eine Bodenfläche. */
  private telegraphStrike(game: Game, player: { radius: number }): void {
    const yaw = this.group.rotation.y;
    game.effects.glint(
      this.pos.x + Math.sin(yaw) * this.radius * 0.7,
      this.pos.y + this.height * 0.82,
      this.pos.z + Math.cos(yaw) * this.radius * 0.7,
      0xff4a2a,
      this.type === 'brute' || this.type === 'boss' ? 2.6 : 1.15,
      Math.min(0.4, this.cfg.windup),
    );
    if (this.type === 'brute' || this.type === 'boss') {
      game.effects.shapes.warn(this.pos, this.cfg.attackRange + player.radius + 0.5, { color: 0xff4a2a, dur: this.cfg.windup, boost: 1.5, halfAngle: 1.05, yaw, follow: this.pos });
    }
  }

  updateTint(dt: number): void {
    if (this.flash > 0) {
      this.flash -= dt;
      // erst grellweiß, dann rot ausklingend
      if (this.flash > 0.11) {
        for (const mat of this.mats) mat.emissive.setRGB(0.4, 0.33, 0.24);
      } else {
        const f = Math.max(0, this.flash / 0.11);
        for (const mat of this.mats) mat.emissive.setRGB(f * 0.6, f * 0.1, f * 0.05);
      }
      return;
    }
    // Statusfärbung: Brennen orange flackernd, Frost/Lähmung bläulich
    let r = this.baseGlow.r;
    let g = this.baseGlow.g;
    let b = this.baseGlow.b;
    if (this.buffT > 0) {
      const f = 0.22 + Math.sin(this.time * 14) * 0.08;
      r += f;
      g += f * 0.42;
    }
    if (this.burnT > 0) {
      const f = 0.13 + Math.sin(this.time * 18) * 0.05;
      r += f;
      g += f * 0.35;
    }
    if (this.slowT > 0 || this.stunT > 0) {
      const f = this.stunT > 0 ? 0.25 : this.slowAmt * 0.3;
      r += f * 0.25;
      g += f * 0.6;
      b += f;
    }
    // wer gerade zu einem Sonderangriff ausholt, glimmt rot
    if (this.poise !== 'none') {
      const f = 0.2 + Math.sin(this.time * 20) * 0.1;
      r += f;
      g += f * 0.12;
    }
    for (const mat of this.mats) mat.emissive.setRGB(r, g, b);
  }

  /** Körper reagiert auf einen Treffer aus Richtung (dx, dz). */
  reactTo(dx: number, dz: number, power: number): void {
    const y = this.group.rotation.y;
    const lx = dx * Math.cos(y) - dz * Math.sin(y);
    const lz = dx * Math.sin(y) + dz * Math.cos(y);
    const k = power * (this.type === 'boss' ? 0.14 : this.type === 'brute' ? 0.45 : 1);
    // Schadenspose sofort zeigen, dann federt sie aus
    this.flinchX = clamp(lz * 0.5 * k, -0.65, 0.65);
    this.flinchZ = clamp(-lx * 0.5 * k, -0.65, 0.65);
    this.flinchVX = lz * 4 * k;
    this.flinchVZ = -lx * 4 * k;
    this.squash = 0.16 * Math.min(1.4, k);
    this.squashV = 1.6 * k;
    this.shakeT = 0.13 + 0.09 * power;
    this.shakeAmp = (0.08 + 0.09 * power) * (this.type === 'boss' ? 0.6 : 1);
  }

  applyHitPose(dt: number): void {
    const h = Math.min(dt, 1 / 40);
    this.flinchVX += (-240 * this.flinchX - 15 * this.flinchVX) * h;
    this.flinchX += this.flinchVX * h;
    this.flinchVZ += (-240 * this.flinchZ - 15 * this.flinchVZ) * h;
    this.flinchZ += this.flinchVZ * h;
    this.squashV += (-330 * this.squash - 17 * this.squashV) * h;
    this.squash += this.squashV * h;

    const v = this.parts.visual;
    const sway = this.type === 'brute' || this.type === 'boss' ? Math.sin(this.walkPhase) * 0.03 : 0;
    let tumble = 0;
    if (this.airborne) tumble = -clamp(this.airY * 0.7 + 0.25, 0, 1.2);
    else if (this.downT > 0) tumble = -1.35 * clamp(this.downT / 0.28, 0, 1);
    v.rotation.x = this.flinchX + tumble;
    v.rotation.z = sway + this.flinchZ;
    const s = 0.05 + this.spawnK * 0.95;
    const q = clamp(this.squash, -0.3, 0.3);
    v.scale.set(s * (1 + q * 0.55), s * (1 - q), s * (1 + q * 0.55));
    const shake = this.shakeT > 0 ? Math.sin(this.shakeClock * 95) * this.shakeAmp * Math.min(1, this.shakeT / 0.08) : 0;
    v.position.x = shake;
    v.position.z = this.strikeT > 0 ? Math.sin((1 - this.strikeT / 0.24) * Math.PI) * this.radius * 0.8 : 0;
  }

  private land(game: Game): void {
    const speed = -this.vy;
    this.airY = 0;
    this.vy = 0;
    this.airborne = false;
    if (speed > 4) {
      game.effects.dust(this.pos, 4 + Math.round(this.mass * 2), this.radius, 0x9a8670, 0.9 + this.radius * 0.3);
      this.squash = 0.22;
      this.downT = speed > 7 ? 0.55 : 0.28;
      this.staggerT = Math.max(this.staggerT, this.downT);
      game.audio.thud(clamp(speed / 12, 0.3, 1));
    }
  }

  private updateBoss(
    dt: number,
    player: { pos: THREE.Vector3; radius: number },
    game: Game,
    dist: number,
    nx: number,
    nz: number,
  ): void {
    if (this.action === 'slam') {
      this.actionT -= dt;
      if (this.actionT <= 0) {
        this.action = 'none';
        this.strikeT = 0.24;
        const d = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
        game.effects.explosion(this.pos, 7.2, 0xff5a3c, 'earth');
        game.shake(0.9);
        game.audio.bossSlam();
        for (const h of game.heroes) {
          const hd = h === game.player ? d : Math.hypot(h.pos.x - this.pos.x, h.pos.z - this.pos.z);
          if (hd < 7.2) h.takeDamage(this.damage * 1.5, game, this);
        }
        game.bosses.demonSlam(this);
      }
      return;
    }
    if (this.action === 'volley') {
      this.actionT -= dt;
      if (this.actionT <= 0) {
        this.action = 'none';
        this.volley(game, player);
        this.mem.second = 0.45;
      }
      return;
    }
    // zweite, versetzte Salve: wer in eine Lücke ausgewichen ist, muss noch einmal
    if (this.mem.second > 0) {
      this.mem.second -= dt;
      if (this.mem.second <= 0) this.volley(game, player, 0.06);
    }
    if (this.action === 'windup') {
      this.actionT -= dt;
      if (this.actionT <= 0) {
        this.action = 'none';
        this.strikeT = 0.24;
        game.onEnemyStrike(this);
        if (dist < this.cfg.attackRange + 1.2) game.player.takeDamage(this.damage, game, this);
      }
      return;
    }

    // Aktionen wählen
    if (dist < 8 && this.slamCdT <= 0) {
      this.action = 'slam';
      this.actionT = 1.0;
      this.slamCdT = 4.2;
      game.effects.telegraph(this.pos, 7.2, 1.0, 0xff4a3a);
      game.effects.glint(this.pos.x + nx, this.pos.y + 4.4, this.pos.z + nz, 0xff6a2a, 4, 0.6);
      game.audio.warn();
      return;
    }
    if (dist < 32 && this.volleyCdT <= 0) {
      this.action = 'volley';
      this.actionT = 0.65;
      this.volleyCdT = 4.5;
      game.effects.glint(this.pos.x, this.pos.y + 3.6, this.pos.z, 0xff9a4a, 3.4, 0.6);
      return;
    }
    if (dist < this.cfg.attackRange + player.radius && this.attackCdT <= 0) {
      this.action = 'windup';
      this.actionT = this.cfg.windup;
      this.attackCdT = this.cfg.attackCd;
      this.telegraphStrike(game, player);
      return;
    }

    // Adds beschwören
    const frac = this.hp / this.maxHp;
    if ((this.summonStage === 0 && frac < 0.66) || (this.summonStage === 1 && frac < 0.33)) {
      this.summonStage++;
      const types: EnemyType[] = ['runner', 'grunt', 'runner', 'grunt'];
      for (let i = 0; i < types.length; i++) {
        const a = (i / types.length) * TAU + Math.random();
        const rr = 3.5 + Math.random() * 2.5;
        const pos = new THREE.Vector3(this.pos.x + Math.cos(a) * rr, 0, this.pos.z + Math.sin(a) * rr);
        pos.y = game.world.heightAt(pos.x, pos.z);
        game.spawnEnemy(types[i], pos);
      }
      game.effects.ring(this.pos, 0xa855f7, 1, 6, 0.6, 0.9, true);
      game.shake(0.5);
    }
  }

  private volley(game: Game, player: { pos: THREE.Vector3 }, twist = 0): void {
    const origin = new THREE.Vector3(this.pos.x, this.pos.y + 3.6, this.pos.z);
    const target = new THREE.Vector3(player.pos.x, player.pos.y + 1.2, player.pos.z);
    const base = target.sub(origin).normalize();
    const count = 9;
    for (let i = 0; i < count; i++) {
      const a = (i / (count - 1) - 0.5) * 0.95 + twist;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const dir = new THREE.Vector3(base.x * c + base.z * s, base.y + 0.08, -base.x * s + base.z * c).normalize();
      game.spawnEnemyProjectile(origin, dir, this.damage * 0.8, 16, 0xff7a3c, 0.26);
    }
    game.audio.bossSlam();
    game.effects.burst(origin, 0xff7a3c, 16, 5, { up: 0.6, life: 0.5, size: 0.16 });
  }

  private fireOrb(game: Game, player: { pos: THREE.Vector3 }): void {
    const origin = new THREE.Vector3(this.pos.x, this.pos.y + 1.45, this.pos.z);
    const target = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
    const dir = target.sub(origin).normalize();
    const n = game.wave >= 10 ? 5 : game.wave >= 3 ? 3 : 1;
    for (let i = 0; i < n; i++) {
      const a = (i - (n - 1) / 2) * 0.2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      _v.set(dir.x * c + dir.z * s, dir.y, -dir.x * s + dir.z * c);
      game.spawnEnemyProjectile(origin, _v, this.damage * (n > 1 ? 0.85 : 1), 15, 0x7fe8ff, 0.2);
    }
    game.effects.glint(origin.x, origin.y, origin.z, 0x7fe8ff, 1.6, 0.2);
    game.effects.burst(origin, 0x7fe8ff, 8, 3, { up: 0.4, life: 0.35, size: 0.1 });
    if (this.parts.orb) {
      (this.parts.orb.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.5;
    }
  }

  animateBase(dt: number, dist: number): void {
    const p = this.parts;
    const t = this.time;
    const speed = this.type === 'shooter' ? 0 : this.speed;
    this.walkPhase += dt * (3 + speed * 1.2);
    const sw = Math.sin(this.walkPhase);
    const moving = dist > this.cfg.attackRange;
    const windup = this.action === 'windup' || this.action === 'slam';
    const hurt = this.staggerT > 0 || this.airborne || this.downT > 0;
    const strike = this.strikeT > 0 ? this.strikeT / 0.24 : 0;

    if (this.type === 'shooter') {
      if (p.orb) {
        const mat = p.orb.material as THREE.MeshStandardMaterial;
        const charge = this.action === 'windup' ? 1 - this.actionT / this.cfg.windup : 0;
        mat.emissiveIntensity = damp(mat.emissiveIntensity, 0.9 + Math.sin(t * 5) * 0.3 + charge * 3, 8, dt);
        p.orb.position.y = 1.45 + Math.sin(t * 3.2) * 0.06;
        p.orb.scale.setScalar(1 + charge * 0.7);
      }
      p.visual.position.y = 0.06 + Math.sin(t * 2.2) * 0.05;
      if (p.spin) {
        p.spin.rotation.y = t * (this.action === 'windup' ? 6 : 1.6);
        p.spin.position.y = 1.45 + Math.sin(t * 1.3) * 0.08;
      }
      if (p.armL) p.armL.rotation.x = hurt ? -1.6 : Math.sin(t * 2) * 0.12 - 0.25;
      if (p.armR) p.armR.rotation.x = hurt ? -1.9 : -Math.sin(t * 2) * 0.12 - (this.attackCdT > this.cfg.attackCd - 0.4 ? 1.2 : 0.25);
      if (p.head) p.head.rotation.x = hurt ? -0.45 : Math.sin(t * 1.1) * 0.06;
      return;
    }

    const amp = this.action === 'windup' ? 0.2 : hurt ? 0.1 : moving ? 0.7 : 0.25;
    const lift = moving ? 1 : 0.4;
    if (p.legL) p.legL.rotation.x = this.airborne ? -0.9 : sw * amp * 0.8;
    if (p.legR) p.legR.rotation.x = this.airborne ? 0.35 : -sw * amp * 0.8;
    // Knie beugen sich in der Schwungphase
    if (p.shinL) p.shinL.rotation.x = this.airborne ? 1.2 : 0.08 + Math.max(0, sw) * amp * 1.2 * lift;
    if (p.shinR) p.shinR.rotation.x = this.airborne ? 0.7 : 0.08 + Math.max(0, -sw) * amp * 1.2 * lift;

    const k = Math.min(1, dt * 18);
    if (p.armL) {
      if (hurt) {
        p.armL.rotation.x = lerp(p.armL.rotation.x, -2.3, k);
        p.armL.rotation.z = -0.7;
      } else if (this.action === 'windup') {
        p.armL.rotation.x = lerp(p.armL.rotation.x, -1.9, k);
        p.armL.rotation.z = 0.25;
      } else {
        p.armL.rotation.x = -sw * amp * 0.7 - strike * 0.6;
        p.armL.rotation.z = 0;
      }
    }
    if (p.foreL) p.foreL.rotation.x = this.action === 'windup' ? -0.9 : -0.25 - Math.max(0, sw) * 0.45 * amp;
    if (p.armR) {
      if (hurt) {
        p.armR.rotation.x = lerp(p.armR.rotation.x, -1.9, k);
        p.armR.rotation.z = 0.8;
      } else if (windup) {
        p.armR.rotation.x = lerp(p.armR.rotation.x, -2.55, k);
        p.armR.rotation.z = -0.2;
      } else if (this.strikeT > 0) {
        p.armR.rotation.x = lerp(p.armR.rotation.x, -0.25, Math.min(1, dt * 30));
      } else if (this.action === 'volley') {
        p.armR.rotation.x = -1.2;
      } else {
        p.armR.rotation.x = sw * amp * 0.7;
        p.armR.rotation.z = 0;
      }
    }
    if (p.foreR) p.foreR.rotation.x = windup ? -1.0 : -0.25 - Math.max(0, -sw) * 0.45 * amp;

    // Rumpf: Atmen, Zurücklehnen beim Ausholen, Vorschnellen beim Schlag
    if (p.torso) {
      const base = p.torso.userData.baseX ?? (p.torso.userData.baseX = p.torso.rotation.x);
      p.torso.rotation.x = base + (windup ? -0.34 : 0) + strike * 0.45 - (hurt ? 0.4 : 0) + Math.sin(t * 2.1) * 0.025 + (moving ? 0.05 : 0);
      p.torso.rotation.y = Math.sin(this.walkPhase) * 0.08 * amp;
    }
    if (p.head) {
      p.head.rotation.y = Math.sin(t * 0.9 + this.id) * 0.18;
      const hb = p.head.userData.baseX ?? (p.head.userData.baseX = p.head.rotation.x);
      p.head.rotation.x = hb - (hurt ? 0.55 : 0);
    }
    if (p.tail) {
      p.tail.rotation.y = Math.sin(t * 3.1 + this.id) * 0.35;
      p.tail.rotation.x = Math.sin(t * 2.3) * 0.1;
    }
    if (p.cape) p.cape.rotation.x = 0.12 + (moving ? 0.18 : 0.04) + Math.sin(t * 2.4) * 0.05;

    // leichte Auf-/Abbewegung
    p.visual.position.y = Math.abs(Math.cos(this.walkPhase)) * 0.05 * (moving ? 1 : 0.4);

    // Boss-Kern pulsieren
    if (this.type === 'boss' && p.core) {
      const mat = p.core.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 1.1 + Math.sin(t * 4) * 0.45;
    }
  }

  applySlow(amount: number, dur: number): void {
    if (gate && !gate(this, 'slow', amount, dur, 0)) return;
    const a = this.type === 'boss' ? amount * 0.5 : amount;
    this.slowAmt = this.slowT > 0 ? Math.max(this.slowAmt, a) : a;
    this.slowT = Math.max(this.slowT, dur);
  }

  applyStun(dur: number): void {
    if (gate && !gate(this, 'stun', dur, 0, 0)) return;
    this.stunT = Math.max(this.stunT, this.type === 'boss' ? dur * 0.3 : dur);
    if (this.type !== 'boss') {
      this.action = 'none';
      this.actionT = 0;
    }
  }

  applyBurn(dps: number, dur: number): void {
    if (gate && !gate(this, 'burn', dps, dur, 0)) return;
    this.burnDps = Math.max(this.burnT > 0 ? this.burnDps : 0, dps);
    this.burnT = Math.max(this.burnT, dur);
    if (this.burnTick <= 0) this.burnTick = 0.5;
  }

  /** Zieht den Gegner in Richtung (x, z) (Sense). */
  pull(x: number, z: number, strength: number): void {
    if (gate && !gate(this, 'pull', x, z, strength)) return;
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const k = (strength * 1.3) / this.mass;
    this.kb.x += (dx / d) * k;
    this.kb.z += (dz / d) * k;
  }

  /** Stößt ihn mit dieser Geschwindigkeit fort */
  shove(vx: number, vz: number): void {
    if (gate && !gate(this, 'shove', vx, vz, 0)) return;
    this.kb.x += vx;
    this.kb.z += vz;
  }

  /** Rückt ihn sofort ein Stück (Strudel und Sog, Bild für Bild) */
  drag(dx: number, dz: number): void {
    if (gate && !gate(this, 'drag', dx, dz, 0)) return;
    this.pos.x += dx;
    this.pos.z += dz;
  }

  /** Nimmt ihm allen Schwung */
  halt(): void {
    if (gate && !gate(this, 'halt', 0, 0, 0)) return;
    this.kb.set(0, 0, 0);
  }

  /** Hebt ihn vom Boden (m/s) */
  lift(v: number): void {
    if (gate && !gate(this, 'lift', v, 0, 0)) return;
    this.vy = Math.max(this.vy, v);
    this.airborne = true;
    this.airY = Math.max(this.airY, 0.02);
  }

  takeDamage(dmg: number, dirX: number, dirZ: number, knockback: number, game: Game, flash = true, hit: EnemyHit = {}): void {
    if (this.dead) return;
    this.hp -= dmg;
    if (this.hpFloor > 0 && this.hp < this.hpFloor) this.hp = this.hpFloor;
    const isBoss = this.type === 'boss';
    const heavy = !!hit.heavy;
    if (flash) {
      this.flash = 0.16;
      this.reactTo(dirX, dirZ, heavy ? 1.3 : hit.crit ? 1 : 0.7);
      // Brutes halten beim Ausholen leichte Treffer aus
      const armored =
        isBoss || this.poise === 'all' || (this.poise === 'light' && !heavy) || (this.type === 'brute' && this.action === 'windup' && !heavy);
      if (!armored) {
        this.action = 'none';
        this.actionT = 0;
        this.strikeT = 0;
        const stagger = (heavy ? 0.5 : 0.24) * (this.mass >= 3 ? 0.55 : 1);
        this.staggerT = Math.max(this.staggerT, stagger);
        this.attackCdT = Math.max(this.attackCdT, stagger + 0.25);
      }
    }
    const kbScale = (1.3 / this.mass) * (isBoss ? 0.25 : 1);
    this.kb.x += dirX * knockback * kbScale;
    this.kb.z += dirZ * knockback * kbScale;
    if (hit.launch && !isBoss) {
      this.vy = Math.max(this.vy, hit.launch / Math.sqrt(this.mass));
      this.airborne = true;
      this.airY = Math.max(this.airY, 0.02);
    }
    if (this.hp <= 0) {
      const overkill = -this.hp > this.maxHp * 0.3 || dmg >= this.maxHp * 0.9;
      this.hp = 0;
      this.die(game, dirX, dirZ, heavy, overkill);
    }
  }

  die(game: Game, dirX: number, dirZ: number, heavy: boolean, overkill: boolean): void {
    this.dead = true;
    this.deadT = 0;
    // Koop: jeder zeigt den Fall selbst, nur das Verhalten danach kommt vom Gastgeber
    const coop = game.coop;
    if (coop) {
      coop.fall(this, dirX, dirZ, heavy, overkill, () => this.collapse(game, dirX, dirZ, heavy, overkill));
      return;
    }
    this.collapse(game, dirX, dirZ, heavy, overkill);
    this.beh?.onDeath?.(this, game);
    game.onEnemyKilled(this);
    for (const x of this.extras) x.visible = false;
  }

  /** Der sichtbare Teil des Sterbens */
  private collapse(game: Game, dirX: number, dirZ: number, heavy: boolean, overkill: boolean): void {
    let dx = dirX;
    let dz = dirZ;
    if (dx * dx + dz * dz < 0.01) {
      dx = this.pos.x - game.player.pos.x;
      dz = this.pos.z - game.player.pos.z;
    }
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;

    const chest = _v.set(this.pos.x, this.pos.y + this.height * 0.55, this.pos.z);
    game.effects.ichor(chest, dx, dz, this.cfg.ichor, this.type === 'brute' ? 18 : 10);
    game.effects.soul(chest, this.cfg.color);
    this.flash = 0;
    this.blob.visible = false;

    if (this.type === 'boss') {
      this.corpseLife = 1.5;
      this.bossBoomT = 0;
      for (const mat of this.mats) mat.emissive.setRGB(0.6, 0.18, 0.05);
    } else if ((heavy || overkill) && !NO_GIBS.has(this.type) && game.effects.debris.gibRoom >= 8) {
      this.corpseLife = 0.02;
      this.spawnGibs(game, dx, dz, heavy ? 1.25 : 1);
      this.group.visible = false;
    } else {
      // Körper wird weggeschleudert und bleibt kurz liegen
      this.corpseLife = 1.5;
      const power = (heavy ? 11 : 6.5) / Math.sqrt(this.mass);
      this.corpseV.set(dx * power + this.kb.x * 0.3, (heavy ? 7.5 : 4.8) / Math.sqrt(this.mass), dz * power + this.kb.z * 0.3);
      this.group.rotation.y = Math.atan2(-dx, -dz) + (Math.random() - 0.5) * 0.5;
      this.corpseRoll = (Math.random() - 0.5) * 0.9;
      this.parts.visual.scale.setScalar(1);
      for (const mat of this.mats) mat.emissive.setRGB(0.4, 0.33, 0.24);
      this.flash = 0.09;
      const p = this.parts;
      if (p.armL) p.armL.rotation.set(-2.4, 0, -0.8);
      if (p.armR) p.armR.rotation.set(-2.1, 0, 0.9);
      if (p.head) p.head.rotation.x = -0.6;
      if (p.legL) p.legL.rotation.x = -0.8;
      if (p.shinL) p.shinL.rotation.x = 1.1;
      if (p.legR) p.legR.rotation.x = 0.3;
    }
    // angekündigte Angriffe sterben mit ihm
    if (this.type !== 'boss') game.bosses.hazards.clearOwner(this);
    this.poise = 'none';
  }

  updateCorpse(dt: number, game: Game): void {
    this.deadT += dt;
    if (!this.group.visible) return;

    if (this.type === 'boss') {
      // Boss bäumt sich auf, zerbirst in mehreren Explosionen
      this.bossBoomT -= dt;
      if (this.bossBoomT <= 0 && this.deadT < 1.25) {
        this.bossBoomT = 0.17;
        const p = _c.set(this.pos.x + (Math.random() - 0.5) * 3, this.pos.y + 1 + Math.random() * 3.5, this.pos.z + (Math.random() - 0.5) * 3);
        game.effects.explosion(p, 1.6 + Math.random(), 0xff6a2a, 'light');
        game.shake(0.35);
        game.audio.explosion(0.5);
      }
      const v = this.parts.visual;
      v.position.x = Math.sin(this.deadT * 70) * 0.12;
      v.rotation.x = -0.35 * Math.min(1, this.deadT);
      v.position.y = -this.deadT * 0.5;
      if (this.deadT >= 1.3) {
        game.effects.explosion(this.pos, 9, 0xff6a2a, 'fire');
        game.audio.explosion(1.4);
        game.shake(1.2);
        this.spawnGibs(game, 0, 0, 1.8);
        this.group.visible = false;
      }
      return;
    }

    if (this.flash > 0) {
      this.flash -= dt;
      if (this.flash <= 0) for (const mat of this.mats) mat.emissive.setRGB(0, 0, 0);
    }
    const sink = Math.max(0, this.deadT - (this.corpseLife - 0.5)) * this.height * 0.75;
    this.corpseV.y -= 24 * dt;
    this.pos.x += this.corpseV.x * dt;
    this.pos.y += this.corpseV.y * dt;
    this.pos.z += this.corpseV.z * dt;
    game.world.resolve(this.pos, this.radius * 0.5);
    const ground = game.world.heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= ground) {
      this.pos.y = ground;
      if (this.corpseV.y < -4) game.effects.dust(this.pos, 4, this.radius, 0x9a8670, 0.8 + this.radius * 0.3);
      this.corpseV.y = this.corpseV.y < -5 ? -this.corpseV.y * 0.22 : 0;
      this.corpseV.x *= Math.exp(-7 * dt);
      this.corpseV.z *= Math.exp(-7 * dt);
    }
    const v = this.parts.visual;
    v.rotation.x = damp(v.rotation.x, -1.55, 8, dt);
    v.rotation.z = damp(v.rotation.z, this.corpseRoll, 5, dt);
    v.position.set(0, damp(v.position.y, this.radius * 0.4, 8, dt), 0);
    this.group.position.set(this.pos.x, this.pos.y - sink, this.pos.z);
    if (this.deadT > this.corpseLife) this.group.visible = false;
  }

  /** Zerlegt die Figur in ihre Einzelteile. */
  private spawnGibs(game: Game, dx: number, dz: number, power: number): void {
    const own = this.bossModel();
    const tpl = own ? bossGibMaterials(own) : gibMaterials(this.type);
    this.group.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    this.parts.visual.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !m.userData.stuck) meshes.push(m);
    });
    const cy = this.pos.y + this.height * 0.45;
    for (const src of meshes) {
      const geo = src.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      bb.getCenter(_c);
      bb.getSize(_s);
      const holder = new THREE.Group();
      holder.position.copy(_c).applyMatrix4(src.matrixWorld);
      const mesh = new THREE.Mesh(geo, src.name === 'orb' || src.name === 'core' ? tpl.glow : tpl.body);
      mesh.position.copy(_c).negate();
      holder.add(mesh);
      src.matrixWorld.decompose(_v, _q, _v);
      holder.quaternion.copy(_q);
      const sorted = [_s.x, _s.y, _s.z].sort((a, b) => a - b);
      const radius = sorted[1] * 0.5 + 0.03;
      const ox = holder.position.x - this.pos.x;
      const oz = holder.position.z - this.pos.z;
      const oy = holder.position.y - cy;
      const push = (3.5 + Math.random() * 5.5) * power;
      game.effects.debris.gib(
        holder,
        dx * push + ox * 5 + (Math.random() - 0.5) * 4 * power,
        (3 + Math.random() * 5 + oy * 2) * Math.min(1.3, power),
        dz * push + oz * 5 + (Math.random() - 0.5) * 4 * power,
        radius,
        1.9 + Math.random() * 0.8,
      );
    }
    for (let i = 0; i < 10; i++) {
      game.effects.debris.chunk(
        this.pos.x,
        cy,
        this.pos.z,
        dx * 5 + (Math.random() - 0.5) * 9,
        2 + Math.random() * 7,
        dz * 5 + (Math.random() - 0.5) * 9,
        0.06 + Math.random() * 0.11 * (this.type === 'boss' ? 3 : 1),
        this.cfg.ichor,
        1.6,
      );
    }
  }

  /** Lässt ein Geschoss im Körper stecken (bewegt sich mit allen Reaktionen und der Leiche mit). */
  stick(arrow: THREE.Object3D, point: THREE.Vector3, dir: THREE.Vector3): void {
    const v = this.parts.visual;
    v.updateWorldMatrix(true, false);
    v.getWorldScale(_s);
    // Spitze sitzt im Körper, die Befiederung ragt zum Schützen hin heraus
    const across = Math.hypot(point.x - this.pos.x, point.z - this.pos.z);
    const depth = Math.max(0, Math.sqrt(Math.max(0, (this.radius * 0.8) ** 2 - across ** 2)));
    _c.copy(point).addScaledVector(dir, -depth - 0.28);
    _c.y = clamp(_c.y, this.pos.y + this.height * 0.25, this.pos.y + this.height * 0.8);
    arrow.position.copy(v.worldToLocal(_c));
    v.getWorldQuaternion(_q).invert();
    arrow.quaternion.setFromUnitVectors(_fwd, dir).premultiply(_q);
    arrow.scale.setScalar(1 / Math.max(0.01, _s.x));
    v.add(arrow);
    this.stuck.push(arrow);
    if (this.stuck.length > 4) v.remove(this.stuck.shift()!);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    for (const x of this.extras) {
      scene.remove(x);
      x.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData.shared) return;
        mesh.geometry.dispose();
        const m = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else m.dispose();
      });
    }
    this.extras.length = 0;
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.shared) mesh.geometry.dispose();
    });
    for (const mat of this.ownedMats) mat.dispose();
  }
}

export class EnemyManager {
  readonly list: Enemy[] = [];
  /** Koop: jeder frisch Erschienene geht hier durch (mehr Leben, Meldung an die Gäste) */
  onSpawn: ((e: Enemy) => void) | null = null;

  constructor(
    private scene: THREE.Scene,
    private world: World,
  ) {}

  get aliveCount(): number {
    let n = 0;
    for (const e of this.list) if (!e.dead) n++;
    return n;
  }

  spawn(type: EnemyType, pos: THREE.Vector3, wave: number, opts: SpawnOpts = {}): Enemy {
    const enemy = new Enemy(this.scene, type, pos, wave, opts);
    this.list.push(enemy);
    this.onSpawn?.(enemy);
    return enemy;
  }

  update(dt: number, game: Game, realDt: number): void {
    if (game.coop) game.coop.moveEnemies(dt, realDt);
    else {
      const info = { pos: game.player.pos, radius: 0.5 };
      for (const e of this.list) e.update(dt, info, game, this.list, realDt);
    }
    this.sweep();
  }

  /** Gefallene nach einer Weile wegräumen */
  private sweep(): void {
    let corpses = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      if (!e.dead) continue;
      corpses++;
      // nicht unbegrenzt viele Leichen
      if (e.deadT > e.corpseLife || (corpses > 24 && e.type !== 'boss' && e.deadT > 0.05)) {
        e.dispose(this.scene);
        this.list.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const e of this.list) e.dispose(this.scene);
    this.list.length = 0;
  }
}

/** Ab welcher Welle ein neuer Gegner in den normalen Mix kommt und wie oft. */
export const NEW_ENEMY_TABLE: { type: EnemyType; from: number; weight: number; cap: number }[] = [
  { type: 'tick', from: 2, weight: 0.11, cap: 8 },
  { type: 'slime', from: 3, weight: 0.07, cap: 4 },
  { type: 'sniper', from: 4, weight: 0.05, cap: 3 },
  { type: 'chain', from: 6, weight: 0.035, cap: 4 },
  { type: 'worm', from: 6, weight: 0.04, cap: 3 },
  { type: 'drummer', from: 7, weight: 0.03, cap: 2 },
  { type: 'eye', from: 8, weight: 0.03, cap: 2 },
  { type: 'shepherd', from: 9, weight: 0.03, cap: 2 },
];

/** Gewichtete Gegnerwahl je Welle. */
export function pickEnemyType(wave: number): EnemyType {
  let roll = Math.random();
  for (const n of NEW_ENEMY_TABLE) {
    if (wave < n.from) continue;
    // neue Gegner werden mit der Zeit etwas häufiger
    const w = n.weight * Math.min(1.6, 1 + (wave - n.from) * 0.05);
    if (roll < w) return n.type;
    roll -= w;
  }
  roll = Math.random();
  if (wave >= 4 && roll < 0.16) return 'brute';
  if (wave >= 3 && roll < 0.38) return 'shooter';
  if (wave >= 2 && roll < 0.62) return 'runner';
  return 'grunt';
}

/** Gemeinsamer Kontext für die Verhaltensmodule (kein Müll pro Frame) */
const CTX: AICtx = { px: 0, pz: 0, dist: 0, nx: 0, nz: 0, reeling: false, statusSpeed: 1, all: [] };
