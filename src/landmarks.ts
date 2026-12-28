import * as THREE from 'three';
import { getDifficulty } from './difficulty';
import type { Enemy, EnemyType } from './enemies';
import type { Game } from './game';
import { clamp, TAU } from './math';
import { type MatId } from './meta';
import { cardFx, commitCard } from './cardfx';
import { createMarker, markers } from './markers';
import { relicIcon } from './relicIcons';
import { ASPECTS, RARITY_NAME, relicById, rollRelics, type RelicDef, type RelicRarity } from './relics';
import { reflective } from './render/shared';
import { makeGlowTexture } from './textures';
import { lightPillar, runeDisc } from './vfx/magic';
import { detailed, type Collider } from './world';

export type LandmarkKind = 'truhe' | 'blutaltar' | 'obelisk' | 'fluchstein' | 'quelle' | 'schmiedefeuer' | 'glocke' | 'stern';

export interface LandmarkDef {
  id: LandmarkKind;
  name: string;
  verb: string;
  color: number;
  hex: string;
  icon: string;
  summary: string;
  risk: string;
}

export const LANDMARKS: LandmarkDef[] = [
  {
    id: 'truhe',
    name: 'Uralte Relikttruhe',
    verb: 'öffnen',
    color: 0xffcf5a,
    hex: '#ffcf5a',
    icon: 'lm-truhe',
    summary: 'Wähle 1 aus 3 (oder 4) mächtigen Relikten für diese Runde.',
    risk: 'Kein Risiko – aber oft weit draußen im Zwielicht.',
  },
  {
    id: 'blutaltar',
    name: 'Altar des Blutes',
    verb: 'anrufen',
    color: 0xe63956,
    hex: '#e63956',
    icon: 'lm-blutaltar',
    summary: 'Opfere aktuelles Leben für ein seltenes/legendäres Relikt oder reiche Schmiedebeute.',
    risk: 'Kostet 20–30 % aktuelles Leben – mitten in der Welle.',
  },
  {
    id: 'obelisk',
    name: 'Obelisk der Prüfung',
    verb: 'erwecken',
    color: 0x5ad8ff,
    hex: '#5ad8ff',
    icon: 'lm-obelisk',
    summary: 'Halte 12 Sekunden im Runenkreis stand für ein garantiertes Relikt und viel Erfahrung.',
    risk: 'Lockt einen frischen Schwarm Gegner direkt auf deine Stellung.',
  },
  {
    id: 'fluchstein',
    name: 'Stein der Herausforderung',
    verb: 'brechen',
    color: 0xc266ff,
    hex: '#c266ff',
    icon: 'lm-fluchstein',
    summary: 'Erweckt einen verstärkten Elite-Trupp – besiege alle für ein Relikt und doppeltes Material.',
    risk: 'Erzeugt sofort 4 verstärkte Brocken & Spezialisten um dich herum.',
  },
  {
    id: 'quelle',
    name: 'Quelle der Morgenröte',
    verb: 'trinken',
    color: 0x5ef2b8,
    hex: '#5ef2b8',
    icon: 'lm-quelle',
    summary: 'Heilt 60 % Max-Leben, gewährt 15 s Tempo- & Angriffsschub und lädt 35 % deiner Superattacke.',
    risk: 'Einmalig nutzbar – ideal als Rückzugsort bei knappem Leben.',
  },
  {
    id: 'schmiedefeuer',
    name: 'Vergessenes Schmiedefeuer',
    verb: 'entfachen',
    color: 0xff8a30,
    hex: '#ff8a30',
    icon: 'lm-schmiedefeuer',
    summary: 'Wähle sofort: +18 % Waffenschaden, ein Relikt verstärken oder Max-Leben & Schmiede-Material.',
    risk: 'Verlöscht nach der Wahl – entscheide passend zu deinem Build.',
  },
  {
    id: 'glocke',
    name: 'Schwurglocke',
    verb: 'läuten',
    color: 0xffe9a0,
    hex: '#ffe9a0',
    icon: 'lm-glocke',
    summary: 'Schwöre, 25 Sekunden lang keinen Treffer zu nehmen. Hältst du den Schwur, winkt ein Relikt mit hohem Glück und viel Material.',
    risk: 'Die Horde gerät in Raserei. Ein einziger Treffer – und der Schwur ist gebrochen.',
  },
  {
    id: 'stern',
    name: 'Gefallener Stern',
    verb: 'bergen',
    color: 0x8fc4ff,
    hex: '#8fc4ff',
    icon: 'lm-stern',
    summary: 'Manchmal stürzt mitten in der Welle ein Sternensplitter vom Himmel. Erreiche ihn rechtzeitig: seltenes oder legendäres Relikt.',
    risk: 'Er verglüht nach wenigen Sekunden – und liegt selten dort, wo es sicher ist.',
  },
];

const LM_BY_ID = new Map<LandmarkKind, LandmarkDef>(LANDMARKS.map((l) => [l.id, l]));

export function landmarkById(id: LandmarkKind): LandmarkDef {
  return LM_BY_ID.get(id)!;
}

const INTERACT_RANGE = 3.9;
const MAX_LANDMARKS = 8;

interface LandmarkInstance {
  kind: LandmarkKind;
  group: THREE.Group;
  model: THREE.Group;
  lid?: THREE.Object3D;
  orbiter?: THREE.Object3D;
  captureDisc?: THREE.Mesh;
  beacon: THREE.Mesh;
  disc: THREE.Mesh;
  halo: THREE.SpriteMaterial;
  marker: HTMLElement;
  pos: THREE.Vector3;
  obstacle: Collider | null;
  age: number;
  used: boolean;
  dist: number;
}

interface ActiveObelisk {
  lm: LandmarkInstance;
  progress: number; // 0..12
  duration: number;
  spawnT: number;
}

interface ActiveCurse {
  lm: LandmarkInstance;
  enemyIds: Set<number>;
  total: number;
  killed: number;
}

interface PendingChoice {
  delay: number;
  minRarity: RelicRarity;
  title: string;
  sub: string;
  luck: number;
}

interface FallingStar {
  mesh: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
}

const BELL_TIME = 25;
const STAR_TIME = 22;

interface PactOption {
  title: string;
  tag: string;
  desc: string;
  color: string;
  icon: string;
  disabled?: boolean;
  apply: () => void;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export class LandmarkManager {
  readonly items: LandmarkInstance[] = [];
  private near: LandmarkInstance | null = null;
  private clock = 0;
  private glowTex = makeGlowTexture();

  private activeObelisk: ActiveObelisk | null = null;
  private activeCurse: ActiveCurse | null = null;
  /** Schwurglocke: Restzeit ohne Treffer (0 = kein Schwur) */
  private bellT = 0;
  private bellSpawnT = 0;
  /** so lange rast die Horde (läuft weiter, auch wenn der eigene Schwur bricht) */
  private rageT = 0;
  /** gerade spielt sich nur nach, was ein Mitspieler ausgelöst hat */
  private echo = false;
  /** Sekunden bis zum nächsten Sternensturz dieser Welle (0 = keiner) */
  private starIn = 0;
  private falling: FallingStar | null = null;
  private pending: PendingChoice[] = [];
  private eventSig = '';
  private relicLuck = 0;
  /** mousedown erst nach dem Scharfstellen zählt – Dauerklicken im Kampf wählt nichts */
  private pressArmed = false;

  // DOM-Ebenen
  private layer: HTMLDivElement;
  private prompt: HTMLDivElement;
  private eventHud: HTMLDivElement;
  private modal: HTMLDivElement;

  // Modal-Zustand
  private modalOpen = false;
  private modalArmed = false;
  private modalArmTimer = 0;
  private modalMode: 'relic' | 'pact' | null = null;
  private relicChoices: RelicDef[] = [];
  private relicMinRarity: RelicRarity = 'common';
  private rerollsLeft = 0;
  private pactOptions: PactOption[] = [];
  private modalDone: ((viaEscape: boolean) => void) | null = null;

  // Geteilte Materialien für 3D-Modelle
  private matStone = detailed(new THREE.MeshStandardMaterial({ color: 0x585062, roughness: 0.92, flatShading: true }));
  private matObsidian = reflective(new THREE.MeshStandardMaterial({ color: 0x1b1622, roughness: 0.32, metalness: 0.55, flatShading: true }), 1.2);
  private matWood = detailed(new THREE.MeshStandardMaterial({ color: 0x7a4c2c, roughness: 0.85, flatShading: true }), 0.9, 0.3);
  private matGold = new THREE.MeshStandardMaterial({ color: 0xe6b84c, roughness: 0.28, metalness: 0.88 });
  private matIron = new THREE.MeshStandardMaterial({ color: 0x4b5362, roughness: 0.42, metalness: 0.82 });

  constructor(private game: Game) {
    this.layer = document.createElement('div');
    this.layer.className = 'lm-layer hidden';
    this.prompt = document.createElement('div');
    this.prompt.className = 'lm-prompt hidden';
    this.eventHud = document.createElement('div');
    this.eventHud.className = 'lm-event hidden';
    this.layer.append(this.prompt, this.eventHud);
    document.body.appendChild(this.layer);

    this.modal = document.createElement('div');
    this.modal.className = 'screen lm-modal hidden';
    document.body.appendChild(this.modal);

    window.addEventListener('pointerdown', () => (this.pressArmed = this.modalArmed), true);
    window.addEventListener('keydown', (e) => {
      // die Cheat-Konsole kann darüber liegen
      if (!this.modalOpen || !this.modalArmed || e.repeat || this.game.state !== 'relicpick') return;
      if (this.modalMode === 'relic') {
        const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
        if (m) {
          const idx = Number(m[1]) - 1;
          if (this.relicChoices[idx]) this.pickRelic(this.relicChoices[idx]);
        } else if (e.code === 'KeyR' && this.rerollsLeft > 0) {
          this.doReroll();
        }
      } else if (this.modalMode === 'pact') {
        const m = /^(?:Digit|Numpad)([1-3])$/.exec(e.code);
        if (m) {
          const opt = this.pactOptions[Number(m[1]) - 1];
          if (opt && !opt.disabled) this.pickPact(opt);
        } else if (e.code === 'Escape') {
          this.closeModal(false, true);
        }
      }
    });
  }

  warmup(): THREE.Object3D {
    const g = new THREE.Group();
    for (const def of LANDMARKS) g.add(this.buildModel(def.id).model);
    g.add(this.buildStar(), lightPillar(0xffffff, 0.1), runeDisc(0xffffff, 0.1, 1));
    g.add(new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
    g.traverse((o) => (o.frustumCulled = false));
    return g;
  }

  get reachable(): boolean {
    return !!this.near;
  }

  get nearDist(): number {
    return this.near ? this.near.dist : Infinity;
  }

  // ============================================================ Spawning
  spawnWave(wave: number, given?: [string, THREE.Vector3][]): [string, THREE.Vector3][] {
    // Benutzte Orte aufräumen; ungenutzte ältere ebenfalls ablösen, aktive Prüfungen behalten!
    for (let i = this.items.length - 1; i >= 0; i--) {
      const lm = this.items[i];
      if (this.activeObelisk?.lm === lm || this.activeCurse?.lm === lm || lm.kind === 'stern') continue;
      if (lm.used || (lm.age > 35 && lm.dist > 20)) this.remove(lm);
    }

    if (given) {
      this.starIn = 0;
      for (const [kind, pos] of given) if (LM_BY_ID.has(kind as LandmarkKind) && this.items.length < MAX_LANDMARKS + 2) this.add(kind as LandmarkKind, pos);
      return given;
    }

    // Sternensturz: ab Welle 2 in gut jeder zweiten Welle, irgendwann mittendrin
    this.starIn = wave >= 2 && Math.random() < 0.55 ? 7 + Math.random() * 12 : 0;

    const extra = this.game.chronicle.hasBlessing('wegfinder') ? 1 : 0;
    const desired = Math.min(4, (wave === 1 ? 2 : 2 + (wave % 2)) + extra);
    const toSpawn: LandmarkKind[] = [];

    // Welle 1 und jede ungerade Welle garantiert eine Relikttruhe!
    if (wave === 1 || wave % 2 === 1) {
      if (!this.items.some((i) => !i.used && i.kind === 'truhe')) toSpawn.push('truhe');
    }

    const pool: LandmarkKind[] = ['blutaltar', 'obelisk', 'fluchstein', 'quelle', 'schmiedefeuer', 'glocke', 'truhe'];
    while (toSpawn.length < desired && this.items.length + toSpawn.length < MAX_LANDMARKS) {
      const cand = pool[Math.floor(Math.random() * pool.length)];
      if (toSpawn.includes(cand)) continue;
      if (wave === 1 && (cand === 'fluchstein' || cand === 'glocke')) continue; // Welle 1 sanft starten
      toSpawn.push(cand);
    }

    const baseAng = Math.random() * TAU;
    return toSpawn.map((kind, idx): [string, THREE.Vector3] => {
      // Welle-1-Truhe nicht zu weit weg, damit man sie sofort sieht
      const minR = wave === 1 && kind === 'truhe' ? 16 : 24;
      const spread = wave === 1 && kind === 'truhe' ? 10 : 38;
      const pos = this.findSpot(baseAng + (idx / Math.max(1, toSpawn.length)) * TAU, minR, spread);
      this.add(kind, pos);
      return [kind, pos];
    });
  }

  /** Unbenutzte Orte (für später dazukommende Mitspieler) */
  get open(): [string, THREE.Vector3][] {
    return this.items.filter((l) => !l.used && l.kind !== 'stern').map((l) => [l.kind, l.pos]);
  }

  /** Einzelnen Ort direkt in Spielernähe platzieren (Cheat-Konsole / Tests). */
  spawnOne(kind?: LandmarkKind): LandmarkKind | null {
    if (this.items.length >= MAX_LANDMARKS + 4) return null;
    const k = kind ?? LANDMARKS[Math.floor(Math.random() * LANDMARKS.length)].id;
    // der Spieler blickt entlang (sin yaw, cos yaw)
    const ang = Math.PI / 2 - this.game.player.yaw + (Math.random() - 0.5) * 0.6;
    if (k === 'stern') {
      if (this.falling || this.items.some((i) => i.kind === 'stern')) return null;
      this.dropStar(this.findSpot(ang, 12, 6));
      return k;
    }
    const pos = this.findSpot(ang, 7, 5);
    this.add(k, pos);
    return k;
  }

  /** Ein besiegter Boss hinterlässt eine Truhe, wo er fiel. */
  onBossKilled(pos: THREE.Vector3): void {
    const y = this.game.world.heightAt(pos.x, pos.z);
    const free = this.game.world.isFree(pos.x, pos.z, 1.4);
    const at = free ? new THREE.Vector3(pos.x, y, pos.z) : this.findSpot(Math.random() * TAU, 6, 6);
    this.add('truhe', at);
  }

  // ============================================================ Sternensturz
  private buildStar(): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xcfe6ff, emissive: 0x5aa0ff, emissiveIntensity: 2.6, roughness: 0.2, metalness: 0.4, flatShading: true });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), mat);
    core.scale.set(1, 1.5, 1);
    g.add(core);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), mat);
      shard.position.set(Math.cos(a) * 0.9, -0.2 + i * 0.2, Math.sin(a) * 0.9);
      g.add(shard);
    }
    return g;
  }

  dropStar(to: THREE.Vector3): void {
    if (this.falling) return;
    const game = this.game;
    game.coop?.tell('star', to);
    const mesh = this.buildStar();
    const from = new THREE.Vector3(to.x + 26, to.y + 48, to.z - 18);
    mesh.position.copy(from);
    game.scene.add(mesh);
    this.falling = { mesh, from, to: to.clone(), t: 0 };
    game.audio.superReady();
    game.ui.banner('EIN STERN STÜRZT', 'Berge ihn, bevor er verglüht');
  }

  private updateStar(dt: number): void {
    const f = this.falling;
    if (!f) return;
    const game = this.game;
    f.t += dt;
    const k = clamp(f.t / 1.7, 0, 1);
    const prev = f.mesh.position.clone();
    f.mesh.position.lerpVectors(f.from, f.to, k * k);
    f.mesh.position.y += 1.1 * k;
    f.mesh.rotation.y += dt * 9;
    f.mesh.scale.setScalar(1.4);
    game.effects.ribbons.path([prev, f.mesh.position.clone()], { color: 0x8fc4ff, width: 0.7, life: 0.55 });
    game.effects.embers(f.mesh.position, 0xbfe0ff, 3, 0.6, 1);
    if (k < 1) return;

    game.scene.remove(f.mesh);
    f.mesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.falling = null;
    game.effects.explosion(f.to, 7, 0x8fc4ff, 'shock');
    game.effects.beam(f.to, 0x8fc4ff, 1.4, 20, 1);
    game.audio.explosion(1.1);
    game.shake(0.45);
    // der Einschlag wirft die Gegner ringsum um
    for (const e of game.enemies.list) {
      if (e.gone || game.puppets) continue;
      const dx = e.pos.x - f.to.x;
      const dz = e.pos.z - f.to.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d > 7) continue;
      e.applyStun(1.2);
      e.shove((dx / d) * 12, (dz / d) * 12);
    }
    this.add('stern', f.to);
  }

  private collectStar(lm: LandmarkInstance): void {
    const game = this.game;
    game.effects.explosion(lm.pos, 6, 0xbfe0ff, 'light');
    game.effects.beam(game.player.pos, 0x8fc4ff, 1, 14, 1);
    game.audio.levelUp();
    const mult = getDifficulty().loot;
    game.collectMaterial('glas', Math.round(4 * mult));
    game.chronicle.onLandmarkUsed('stern', game);
    this.remove(lm);
    this.queueChoice(0.55, 'rare', 'Sternensplitter geborgen', 'Ein seltenes oder legendäres Relikt', 0.1);
  }

  // ============================================================ Wartende Auswahl
  queueChoice(delay: number, minRarity: RelicRarity, title: string, sub: string, luck = 0): void {
    this.pending.push({ delay, minRarity, title, sub, luck });
  }

  get hasPending(): boolean {
    return this.pending.length > 0 && this.pending[0].delay <= 0;
  }

  openPending(): void {
    const next = this.pending.shift();
    if (next) this.openRelicChoice(next.minRarity, next.title, next.sub, next.luck);
  }

  /** Cheat-Konsole: Auswahl beim nächsten Weiterspielen öffnen. */
  cheatChoice(): void {
    this.queueChoice(0, 'common', 'Reliktauswahl', 'Wähle ein Relikt');
  }

  /** Ein Treffer bricht den Schwur der Glocke. */
  onPlayerHurt(): void {
    if (this.bellT <= 0) return;
    this.bellT = 0;
    if (!this.game.coop) this.rageT = 0;
    this.game.ui.banner('SCHWUR GEBROCHEN', 'Die Glocke verstummt');
    this.game.audio.chainSnap();
  }

  private findSpot(angle: number, minR: number, spread: number): THREE.Vector3 {
    const { world } = this.game;
    const p = this.game.coop ? this.game.coop.centre : this.game.player.pos;
    const harvestNodes = this.game.harvestNodes;
    for (let i = 0; i < 24; i++) {
      const tight = i < 10;
      const a = angle + (Math.random() - 0.5) * (tight ? 0.65 : TAU);
      const r = minR + Math.random() * (tight ? spread : spread + 16);
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (!world.isFree(x, z, 2.4)) continue;
      if (this.items.some((l) => (l.pos.x - x) ** 2 + (l.pos.z - z) ** 2 < 169)) continue;
      if (harvestNodes.some((n) => (n.pos.x - x) ** 2 + (n.pos.z - z) ** 2 < 81)) continue;
      return new THREE.Vector3(x, world.heightAt(x, z), z);
    }
    return world.findSpawnPoint(p.x, p.z, minR, minR + spread);
  }

  private add(kind: LandmarkKind, pos: THREE.Vector3): LandmarkInstance {
    const def = landmarkById(kind);
    const group = new THREE.Group();
    const { model, lid, orbiter, captureDisc } = this.buildModel(kind);
    const beacon = lightPillar(def.color, 0.52);
    beacon.scale.set(0.42, 16, 0.42);
    const disc = runeDisc(def.color, 0.72, 1.5);
    disc.position.y = 0.14;
    disc.scale.setScalar(2.4);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: def.color,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.4,
      }),
    );
    halo.position.y = 1.6;
    halo.scale.setScalar(4.2);

    group.add(model, beacon, disc, halo);
    if (captureDisc) group.add(captureDisc);
    group.position.copy(pos);
    this.game.scene.add(group);

    const obstacle = this.game.world.addObstacle(pos.x, pos.z, 1.05, pos.y - 1, pos.y + 4);
    const marker = createMarker(def.hex, relicIcon(def.icon));

    this.game.effects.ring(pos, def.color, 0.5, 4.5, 0.6, 0.9, true);
    const inst: LandmarkInstance = {
      kind,
      group,
      model,
      lid,
      orbiter,
      captureDisc,
      beacon,
      disc,
      halo: halo.material,
      marker,
      pos: pos.clone(),
      obstacle,
      age: 0,
      used: false,
      dist: 999,
    };
    this.items.push(inst);
    return inst;
  }

  private buildModel(kind: LandmarkKind): { model: THREE.Group; lid?: THREE.Object3D; orbiter?: THREE.Object3D; captureDisc?: THREE.Mesh } {
    const g = new THREE.Group();
    const glowMat = (c: number, i = 1.4) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.25, metalness: 0.3 });

    switch (kind) {
      case 'truhe': {
        const dais = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.38, 0.32, 8), this.matStone);
        dais.position.y = 0.16;
        dais.castShadow = true;
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.62, 0.88), this.matWood);
        base.position.y = 0.62;
        base.castShadow = true;
        const trim1 = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.12, 0.94), this.matGold);
        trim1.position.y = 0.38;
        const lock = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.14), glowMat(0xffcf5a, 1.6));
        lock.position.set(0, 0.82, 0.45);
        const lid = new THREE.Group();
        lid.position.set(0, 0.92, -0.44);
        const lidBox = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 1.34, 8, 1, false, 0, Math.PI), this.matWood);
        lidBox.rotation.z = Math.PI / 2;
        lidBox.position.set(0, 0, 0.44);
        const lidBand = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.14, 0.94), this.matGold);
        lidBand.position.set(0, 0.04, 0.44);
        lid.add(lidBox, lidBand);
        g.add(dais, base, trim1, lock, lid);
        return { model: g, lid };
      }
      case 'blutaltar': {
        const step = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.5, 0.34, 6), this.matObsidian);
        step.position.y = 0.17;
        const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.78, 1.25, 6), this.matObsidian);
        ped.position.y = 0.95;
        ped.castShadow = true;
        const slab = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.72, 0.22, 6), this.matStone);
        slab.position.y = 1.62;
        const orbiter = new THREE.Group();
        orbiter.position.y = 2.3;
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.14, 0.42, 8), this.matGold);
        const blood = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), glowMat(0xff2a55, 2.2));
        blood.position.y = 0.36;
        orbiter.add(cup, blood);
        g.add(step, ped, slab, orbiter);
        return { model: g, orbiter };
      }
      case 'obelisk': {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.35, 0.45, 6), this.matStone);
        base.position.y = 0.22;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.56, 3.1, 4), this.matObsidian);
        shaft.position.y = 2.15;
        shaft.castShadow = true;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.65, 4), glowMat(0x5ad8ff, 2));
        tip.position.y = 4.02;
        const orbiter = new THREE.Group();
        orbiter.position.y = 2.5;
        const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.055, 6, 20), glowMat(0x5ad8ff, 1.8));
        ring1.rotation.x = Math.PI / 3;
        const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.04, 6, 20), glowMat(0x9cf0ff, 1.4));
        ring2.rotation.y = Math.PI / 4;
        orbiter.add(ring1, ring2);
        const captureDisc = runeDisc(0x5ad8ff, 0.65, 1.6);
        captureDisc.position.y = 0.16;
        captureDisc.scale.setScalar(7.5);
        captureDisc.visible = false;
        g.add(base, shaft, tip, orbiter);
        return { model: g, orbiter, captureDisc };
      }
      case 'glocke': {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.55, 0.34, 8), this.matStone);
        base.position.y = 0.17;
        for (const x of [-0.95, 0.95]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.8, 0.24), this.matWood);
          post.position.set(x, 1.6, 0);
          post.castShadow = true;
          g.add(post);
        }
        const beam = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.26, 0.32), this.matWood);
        beam.position.y = 3.05;
        const orbiter = new THREE.Group();
        orbiter.position.y = 2.9;
        const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.68, 1.0, 12, 1, true), this.matGold);
        bell.position.y = -0.62;
        bell.castShadow = true;
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8, 0, TAU, 0, Math.PI / 2), this.matGold);
        cap.position.y = -0.12;
        const lip = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.07, 6, 20), this.matGold);
        lip.rotation.x = Math.PI / 2;
        lip.position.y = -1.12;
        const clapper = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), glowMat(0xffe9a0, 2));
        clapper.position.y = -1.12;
        orbiter.add(bell, cap, lip, clapper);
        g.add(base, beam, orbiter);
        return { model: g, orbiter };
      }
      case 'stern': {
        const orbiter = this.buildStar();
        orbiter.position.y = 1.5;
        g.add(orbiter);
        return { model: g, orbiter };
      }
      case 'fluchstein': {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.4, 0.4, 7), this.matObsidian);
        base.position.y = 0.2;
        const monolith = new THREE.Mesh(new THREE.DodecahedronGeometry(0.92, 0), this.matObsidian);
        monolith.scale.set(0.85, 2.3, 0.85);
        monolith.position.y = 1.8;
        monolith.rotation.z = 0.12;
        monolith.castShadow = true;
        const orbiter = new THREE.Group();
        orbiter.position.y = 2.2;
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * TAU;
          const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), glowMat(0xc266ff, 2.1));
          shard.position.set(Math.cos(a) * 1.15, (i - 1) * 0.35, Math.sin(a) * 1.15);
          orbiter.add(shard);
        }
        g.add(base, monolith, orbiter);
        return { model: g, orbiter };
      }
      case 'quelle': {
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.58, 0.56, 8), this.matStone);
        rim.position.y = 0.28;
        rim.castShadow = true;
        const water = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.18, 0.12, 16), glowMat(0x5ef2b8, 1.6));
        water.position.y = 0.55;
        const orbiter = new THREE.Group();
        orbiter.position.y = 1.5;
        const wisp = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 1), glowMat(0xa0ffdc, 2.2));
        orbiter.add(wisp);
        g.add(rim, water, orbiter);
        return { model: g, orbiter };
      }
      case 'schmiedefeuer': {
        const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.95, 0.95, 6), this.matIron);
        stand.position.y = 0.48;
        stand.castShadow = true;
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.62, 0.48, 8), this.matIron);
        bowl.position.y = 1.1;
        const embers = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.8, 0.16, 8), glowMat(0xff6a1a, 2.2));
        embers.position.y = 1.32;
        const orbiter = new THREE.Group();
        orbiter.position.y = 1.85;
        const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 6), glowMat(0xffae3a, 2.4));
        orbiter.add(flame);
        g.add(stand, bowl, embers, orbiter);
        return { model: g, orbiter };
      }
    }
  }

  private remove(lm: LandmarkInstance): void {
    const i = this.items.indexOf(lm);
    if (i < 0) return;
    this.items.splice(i, 1);
    lm.marker.remove();
    if (lm.obstacle) this.game.world.removeObstacle(lm.obstacle);
    if (this.near === lm) this.near = null;
    this.game.scene.remove(lm.group);
    // Eigenes freigeben: Säule, Kreise, Schein und Modellteile (Stein, Holz usw. sind geteilt)
    const shared = new Set<THREE.Material>([this.matStone, this.matObsidian, this.matWood, this.matGold, this.matIron]);
    lm.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o as THREE.Sprite).isSprite) return;
      if (m.material && !shared.has(m.material as THREE.Material)) (m.material as THREE.Material).dispose();
      if (m.isMesh && lm.model.getObjectById(m.id)) m.geometry.dispose();
    });
  }

  clear(): void {
    while (this.items.length) this.remove(this.items[0]);
    this.activeObelisk = null;
    this.activeCurse = null;
    this.bellT = 0;
    this.rageT = 0;
    this.starIn = 0;
    this.pending.length = 0;
    if (this.falling) {
      this.game.scene.remove(this.falling.mesh);
      this.falling = null;
    }
    this.closeModal(true);
    this.layer.classList.add('hidden');
    this.prompt.classList.add('hidden');
    this.eventHud.classList.add('hidden');
  }

  // ============================================================ Interaktion
  interact(): boolean {
    const lm = this.near;
    if (!lm || lm.used) return false;
    const game = this.game;
    const def = landmarkById(lm.kind);

    switch (lm.kind) {
      case 'truhe': {
        lm.used = true;
        this.markUsedVisual(lm);
        if (lm.lid) lm.lid.rotation.x = -1.35;
        game.effects.explosion(lm.pos, 4, def.color, 'light');
        game.audio.levelUp();
        game.chronicle.onLandmarkUsed('truhe', game);
        // erst den Deckel aufgehen lassen
        this.queueChoice(0.6, 'common', 'Uralte Relikttruhe', 'Wähle ein Relikt für deinen Build');
        return true;
      }
      case 'blutaltar': {
        game.audio.uiClick();
        const hpCost30 = Math.max(1, Math.round(game.player.hp * 0.3));
        const hpCost20 = Math.max(1, Math.round(game.player.hp * 0.2));
        const canPay30 = game.player.hp > hpCost30 + 5;
        const canPay20 = game.player.hp > hpCost20 + 5;
        this.openPactModal('Altar des Blutes', 'Ein dunkler Pakt verlangt seinen Preis', def.hex, [
          {
            title: 'Blutopfer für Macht',
            tag: `-${hpCost30} LP`,
            desc: 'Opfere 30 % deines aktuellen Lebens für ein garantiertes Seltenes oder Legendäres Relikt.',
            color: '#ff426a',
            icon: 'r-blutkelch',
            disabled: !canPay30,
            apply: () => {
              lm.used = true;
              this.markUsedVisual(lm);
              game.player.hp = Math.max(1, game.player.hp - hpCost30);
              game.effects.ring(game.player.pos, 0xe63956, 0.4, 5, 0.5, 0.9, true);
              game.chronicle.onLandmarkUsed('blutaltar', game);
              this.closeModal();
              this.queueChoice(0.15, 'rare', 'Blutpakt besiegelt', 'Wähle ein seltenes oder legendäres Relikt');
            },
          },
          {
            title: 'Blut für die Schmiede',
            tag: `-${hpCost20} LP`,
            desc: 'Opfere 20 % Leben für +22 Schattenstahl, +6 Seelenglas und +4 Kristalle.',
            color: '#ff9a40',
            icon: 'r-schmiedefunken',
            disabled: !canPay20,
            apply: () => {
              lm.used = true;
              this.markUsedVisual(lm);
              game.player.hp = Math.max(1, game.player.hp - hpCost20);
              const mult = getDifficulty().loot;
              game.collectMaterial('stahl', Math.round(22 * mult));
              game.collectMaterial('glas', Math.round(6 * mult));
              const crys: MatId[] = ['glut', 'frost', 'sturm'];
              game.collectMaterial(crys[Math.floor(Math.random() * 3)], Math.round(4 * mult));
              game.effects.explosion(lm.pos, 3.8, 0xff8a30, 'fire');
              game.ui.banner('BLUTSEGEN', 'Schmiedebeute erhalten');
              game.chronicle.onLandmarkUsed('blutaltar', game);
              this.closeModal();
            },
          },
          {
            title: 'Abwenden',
            tag: 'Kein Opfer',
            desc: 'Verlasse den Altar unversehrt. Er bleibt für dich bestehen.',
            color: '#9aa4b8',
            icon: 'chr-scroll',
            apply: () => this.closeModal(),
          },
        ]);
        return true;
      }
      case 'glocke': {
        if (this.bellT > 0) return false;
        this.share(lm);
        lm.used = true;
        this.markUsedVisual(lm);
        this.bellT = this.rageT = BELL_TIME;
        this.bellSpawnT = 1.5;
        game.audio.bossSpawn();
        for (let i = 0; i < 3; i++) game.effects.ring(lm.pos, def.color, 0.5, 9 + i * 5, 0.7 + i * 0.25, 0.9, true);
        game.shake(0.5);
        game.ui.banner('DER SCHWUR GILT', `${BELL_TIME} s ohne Treffer – die Horde rast`);
        return true;
      }
      case 'stern':
        return false;
      case 'obelisk': {
        if (this.activeObelisk) return false;
        this.share(lm);
        lm.used = true;
        if (lm.captureDisc) lm.captureDisc.visible = true;
        this.activeObelisk = { lm, progress: 0, duration: 12, spawnT: 0.4 };
        game.audio.waveStart();
        game.effects.ring(lm.pos, def.color, 0.5, 7.8, 0.65, 1, true);
        game.ui.banner('OBELISK ERWACHT', 'Halte 12 s im Runenkreis stand!');
        return true;
      }
      case 'fluchstein': {
        if (this.activeCurse) return false;
        if (game.puppets) {
          // die Gezeichneten ruft der Gastgeber, für alle zugleich
          game.coop!.ask('curse', lm.pos);
          return true;
        }
        lm.used = true;
        this.markUsedVisual(lm);
        const ids = new Set<number>();
        const count = 4;
        const pool: EnemyType[] = ['brute', 'runner', 'shooter', 'runner'];
        for (let i = 0; i < count; i++) {
          const a = (i / count) * TAU + Math.random() * 0.4;
          const r = 6 + Math.random() * 3;
          const pos = new THREE.Vector3(lm.pos.x + Math.cos(a) * r, 0, lm.pos.z + Math.sin(a) * r);
          pos.y = game.world.heightAt(pos.x, pos.z);
          const type = i === 0 ? 'brute' : pool[i % pool.length];
          const e = game.spawnEnemyAt(type, pos, {}, true);
          e.maxHp = Math.round(e.maxHp * 1.8);
          e.hp = e.maxHp;
          e.baseGlow.setHex(0x8830d8);
          // gezeichnet: sichtbar größer als der Rest der Horde
          e.group.scale.multiplyScalar(1.28);
          e.radius *= 1.2;
          e.height *= 1.25;
          ids.add(e.id);
        }
        this.beginCurse(lm, ids);
        game.coop?.tell('curse', lm.pos, [...ids]);
        return true;
      }
      case 'quelle': {
        lm.used = true;
        this.markUsedVisual(lm);
        const lowBefore = game.player.hp / game.player.stats.maxHp < 0.5;
        game.healPlayer(game.player.stats.maxHp * 0.6);
        game.relics.grantSpringBuff(15);
        if (game.supers.owned && !game.supers.active) {
          game.supers.charge = Math.min(game.supers.needed, game.supers.charge + Math.ceil(game.supers.needed * 0.35));
        }
        game.effects.explosion(lm.pos, 6, def.color, 'frost');
        game.effects.beam(game.player.pos, def.color, 0.8, 10, 0.9);
        game.audio.heal();
        game.audio.charged();
        // Gegner sanft wegstoßen
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          const dx = e.pos.x - lm.pos.x;
          const dz = e.pos.z - lm.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          if (d < 7) {
            e.shove((dx / d) * 14, (dz / d) * 14);
          }
        }
        game.ui.banner('QUELLE DER MORGENRÖTE', '+60 % Leben · 15 s Tempo & Angriff');
        game.chronicle.onLandmarkUsed('quelle', game, lowBefore);
        return true;
      }
      case 'schmiedefeuer': {
        game.audio.uiClick();
        const ownedList = game.relics.order;
        const dupTarget = ownedList.length ? ownedList[Math.floor(Math.random() * ownedList.length)] : null;
        this.openPactModal('Vergessenes Schmiedefeuer', 'Wähle deinen Segen aus der alten Glut', def.hex, [
          {
            title: 'Klingen härten',
            tag: '+18 % Schaden',
            desc: 'Erhöht deinen Nahkampf- und Fernkampfschaden für diese Runde um 18 %.',
            color: '#ff9a38',
            icon: 'chr-swords',
            apply: () => {
              lm.used = true;
              this.markUsedVisual(lm);
              game.player.stats.swordDamage *= 1.18;
              game.player.stats.bowDamage *= 1.18;
              game.effects.explosion(lm.pos, 4, 0xff8a30, 'fire');
              game.audio.charged();
              game.ui.banner('KLINGEN GEHÄRTET', '+18 % Nah- & Fernkampfschaden');
              game.chronicle.onLandmarkUsed('schmiedefeuer', game);
              this.closeModal();
            },
          },
          {
            title: dupTarget ? `${relicById(dupTarget).name} schmieden` : 'Funken-Relikt schmieden',
            tag: dupTarget ? 'Stapel +1' : 'Zufälliges Relikt',
            desc: dupTarget
              ? `Verstärkt dein Relikt „${relicById(dupTarget).name}“ um einen weiteren Stapel.`
              : 'Erschafft sofort ein zufälliges Relikt aus der Glut.',
            color: '#ffd25a',
            icon: dupTarget ? relicById(dupTarget).icon : 'chr-relic',
            apply: () => {
              lm.used = true;
              this.markUsedVisual(lm);
              const pickId = dupTarget ?? rollRelics(game.relics.stacks, game.chronicle.unlockedRelics(), 1)[0]?.id;
              if (pickId) game.relics.add(pickId, game);
              game.chronicle.onLandmarkUsed('schmiedefeuer', game);
              this.closeModal();
            },
          },
          {
            title: 'Glutsegen & Erz',
            tag: '+25 Max-LP & Material',
            desc: '+25 maximales Leben, volle Heilung sowie Schattenstahl und Kristalle für die Schmiede.',
            color: '#6fe7c8',
            icon: 'lm-schmiedefeuer',
            apply: () => {
              lm.used = true;
              this.markUsedVisual(lm);
              game.player.stats.maxHp += 25;
              game.healPlayer(game.player.stats.maxHp);
              const mult = getDifficulty().loot;
              game.collectMaterial('stahl', Math.round(16 * mult));
              game.collectMaterial('glut', Math.round(3 * mult));
              game.effects.ring(game.player.pos, 0x6fe7c8, 0.5, 5, 0.5, 0.9, true);
              game.ui.banner('GLUTSEGEN', '+25 Max-LP · Voll geheilt · Material');
              game.chronicle.onLandmarkUsed('schmiedefeuer', game);
              this.closeModal();
            },
          },
        ]);
        return true;
      }
    }
  }

  private beginCurse(lm: LandmarkInstance, ids: Set<number>): void {
    const game = this.game;
    this.activeCurse = { lm, enemyIds: ids, total: ids.size, killed: 0 };
    game.audio.bossSpawn();
    game.effects.explosion(lm.pos, 5.5, landmarkById('fluchstein').color, 'shock');
    game.shake(0.6);
    game.ui.banner('FLUCH GEBROCHEN', `Besiege ${ids.size} gezeichnete Feinde für Relikt & Beute!`);
  }

  // ------------------------------------------------------------ Koop
  /** Prüfungen gelten allen: Was einer weckt, erwacht bei jedem. */
  private share(lm: LandmarkInstance): void {
    if (!this.echo) this.game.coop?.share(lm.kind, lm.pos);
  }

  /** Den Ort an dieser Stelle finden; hat man ihn selbst nicht mehr, entsteht er neu */
  private at(kind: LandmarkKind, pos: THREE.Vector3): LandmarkInstance {
    const near = this.items.find((l) => l.kind === kind && Math.hypot(l.pos.x - pos.x, l.pos.z - pos.z) < 3);
    return near ?? this.add(kind, pos);
  }

  /** Ein Mitspieler hat eine Prüfung begonnen */
  joinTrial(kind: LandmarkKind, pos: THREE.Vector3): void {
    if (kind !== 'obelisk' && kind !== 'glocke') return;
    const lm = this.at(kind, pos);
    if (lm.used) return;
    const before = this.near;
    this.near = lm;
    this.echo = true;
    this.interact();
    this.echo = false;
    this.near = before;
  }

  /** Gastgeber: ein Mitspieler bricht diesen Fluchstein; Gast: der Gastgeber hat es getan */
  joinCurse(pos: THREE.Vector3, ids: number[] | null): void {
    if (this.activeCurse) return;
    const lm = this.at('fluchstein', pos);
    if (ids) {
      lm.used = true;
      this.markUsedVisual(lm);
      this.beginCurse(lm, new Set(ids));
      return;
    }
    if (lm.used) return;
    const before = this.near;
    this.near = lm;
    this.interact();
    this.near = before;
  }

  private markUsedVisual(lm: LandmarkInstance): void {
    lm.beacon.visible = false;
    lm.disc.visible = false;
    lm.halo.opacity = 0.05;
  }

  onEnemyKilled(e: Enemy): void {
    if (!this.activeCurse || !this.activeCurse.enemyIds.has(e.id)) return;
    this.activeCurse.enemyIds.delete(e.id);
    this.activeCurse.killed++;
    // doppelte Schmiedebeute pro gezeichnetem Gegner
    this.game.pickups.spawnLoot(e.pos, 'stahl', 4);
    this.game.pickups.spawnLoot(e.pos, 'glas', 2);
    if (this.activeCurse.enemyIds.size === 0) this.finishCurse();
  }

  private finishCurse(): void {
    this.activeCurse = null;
    this.game.audio.levelUp();
    this.game.effects.explosion(this.game.player.pos, 6, 0xc266ff, 'light');
    this.game.ui.banner('HERAUSFORDERUNG BESTANDEN', 'Reliktbelohnung errungen!');
    this.game.chronicle.onLandmarkUsed('fluchstein', this.game);
    this.queueChoice(1, 'common', 'Fluchstein bezwungen', 'Wähle deine Reliktbelohnung');
  }

  // ============================================================ Frame-Update
  update(dt: number, suppressPrompt = false): void {
    const game = this.game;
    const p = game.player.pos;
    const playing = game.state === 'playing' && !game.player.dead;
    this.layer.classList.toggle('hidden', !playing);
    this.near = null;
    let best = INTERACT_RANGE;
    if (!playing) dt = 0;
    this.clock += dt;

    if (playing) {
      for (const c of this.pending) c.delay -= dt;
      if (this.starIn > 0) {
        this.starIn -= dt;
        if (this.starIn <= 0 && !this.falling && !this.items.some((i) => i.kind === 'stern')) {
          this.dropStar(this.findSpot(Math.random() * TAU, 30, 14));
        }
      }
      this.updateStar(dt);
      this.updateBell(dt);
    }

    for (let i = this.items.length - 1; i >= 0; i--) {
      const lm = this.items[i];
      lm.age += dt;
      lm.dist = Math.hypot(lm.pos.x - p.x, lm.pos.z - p.z);
      lm.disc.rotation.y += dt * 0.6;
      if (lm.kind === 'stern' && playing) {
        if (lm.dist < 2.6) {
          this.collectStar(lm);
          continue;
        }
        if (lm.age > STAR_TIME) {
          game.effects.burst(lm.pos, 0x8fc4ff, 24, 6, { up: 1.2, life: 0.8, size: 0.16 });
          game.ui.banner('DER STERN IST VERGLÜHT', 'Vielleicht beim nächsten Mal');
          this.remove(lm);
          continue;
        }
        if (Math.random() < dt * 10) game.effects.embers(lm.pos, 0xbfe0ff, 1, 1.2, 3);
      }
      // Deckel schwingt auf
      if (lm.lid && lm.used && lm.lid.rotation.x > -1.9) lm.lid.rotation.x = Math.max(-1.9, lm.lid.rotation.x - dt * 5);
      if (lm.orbiter) {
        if (lm.kind === 'glocke') {
          // die Glocke pendelt statt zu kreisen – während des Schwurs heftig
          lm.orbiter.rotation.z = Math.sin(this.clock * 3.2) * (lm.used && this.bellT > 0 ? 0.55 : 0.08);
        } else {
          lm.orbiter.rotation.y += dt * 1.4;
          lm.orbiter.position.y += Math.sin(this.clock * 2.6 + lm.pos.x) * 0.0025 * (dt > 0 ? 1 : 0);
        }
      }
      if (lm.beacon.visible) {
        const u = (lm.beacon.material as THREE.ShaderMaterial).uniforms;
        u.uTime.value = this.clock;
        u.uStrength.value = 0.52 * clamp((lm.dist - 3.5) / 10, 0.14, 1);
      }
      if (!lm.used && lm.kind !== 'stern' && lm.dist < best) {
        best = lm.dist;
        this.near = lm;
      }
      // der Weg zurück zum laufenden Obelisken bleibt ausgeschildert
      if (playing && (!lm.used || this.activeObelisk?.lm === lm)) this.placeMarker(lm);
    }

    // Aktiver Obelisk-Fortschritt
    if (playing && this.activeObelisk) {
      const ob = this.activeObelisk;
      const d = Math.hypot(ob.lm.pos.x - p.x, ob.lm.pos.z - p.z);
      // im Koop genügt es, wenn einer von allen im Kreis steht
      const inside = d <= 7.8 || (game.shared && game.heroes.some((h) => Math.hypot(ob.lm.pos.x - h.pos.x, ob.lm.pos.z - h.pos.z) <= 7.8));
      if (ob.lm.captureDisc) ob.lm.captureDisc.rotation.y += dt * (inside ? 1.8 : 0.4);
      if (inside) {
        ob.progress = Math.min(ob.duration, ob.progress + dt);
        ob.spawnT -= dt;
        if (ob.spawnT <= 0 && !game.puppets) {
          ob.spawnT = 3.2;
          // 2 schnelle Verfolger herbeirufen
          for (let i = 0; i < 2; i++) {
            const a = Math.random() * TAU;
            const sp = new THREE.Vector3(ob.lm.pos.x + Math.cos(a) * 14, 0, ob.lm.pos.z + Math.sin(a) * 14);
            sp.y = game.world.heightAt(sp.x, sp.z);
            this.call(i, sp);
          }
        }
      } else {
        ob.progress = Math.max(0, ob.progress - dt * 0.35);
      }
      if (ob.progress >= ob.duration) {
        if (ob.lm.captureDisc) ob.lm.captureDisc.visible = false;
        this.markUsedVisual(ob.lm);
        this.activeObelisk = null;
        game.effects.explosion(ob.lm.pos, 9, 0x5ad8ff, 'frost');
        game.pickups.spawnXpBurst(ob.lm.pos, 90 + game.wave * 15, 8);
        game.audio.levelUp();
        for (const e of game.enemies.list) {
          if (e.gone || game.puppets) continue;
          const dx = e.pos.x - ob.lm.pos.x;
          const dz = e.pos.z - ob.lm.pos.z;
          const dist = Math.hypot(dx, dz) || 1;
          if (dist < 10) {
            e.shove((dx / dist) * 18, (dz / dist) * 18);
            e.applyStun(1.5);
          }
        }
        game.ui.banner('OBELISK EROBERT', 'Reliktbelohnung freigeschaltet!');
        game.chronicle.onLandmarkUsed('obelisk', game);
        this.queueChoice(0.9, 'common', 'Obelisk erobert', 'Wähle dein Belohnungs-Relikt');
      }
    }

    // Prüfen, ob Fluchstein-Gegner anderweitig verschwunden sind
    if (playing && this.activeCurse) {
      for (const id of [...this.activeCurse.enemyIds]) {
        const alive = game.enemies.list.find((e) => e.id === id && !e.dead);
        if (!alive) this.activeCurse.enemyIds.delete(id);
        else if (Math.random() < dt * 8) game.effects.embers(alive.pos, 0xc266ff, 1, 0.8, 2);
      }
      if (this.activeCurse.enemyIds.size === 0) this.finishCurse();
    }

    this.updateEventHud(playing);

    // Interaktionshinweis
    const showPrompt = !!this.near && playing && !game.supers.active && !suppressPrompt;
    this.prompt.classList.toggle('hidden', !showPrompt);
    if (showPrompt && this.near) {
      const def = landmarkById(this.near.kind);
      const html = `<span class="lmp-head"><kbd>E</kbd> ${relicIcon(def.icon)} ${def.name} ${def.verb}</span><small>${def.risk}</small>`;
      this.prompt.style.setProperty('--c', def.hex);
      if (this.prompt.innerHTML !== html) this.prompt.innerHTML = html;
      if (Math.random() < dt * 12) game.effects.embers(this.near.pos, def.color, 1, 1.4, 2.2);
    }
  }

  /** Schwurglocke: Raserei, Nachschub, Zeit herunterzählen. */
  private updateBell(dt: number): void {
    const game = this.game;
    if (this.rageT > 0 && !game.puppets) {
      this.rageT -= dt;
      for (const e of game.enemies.list) if (!e.dead && e.type !== 'boss') e.buffT = Math.max(e.buffT, 0.4);
      this.bellSpawnT -= dt;
      if (this.bellSpawnT <= 0 && this.rageT > 3) {
        this.bellSpawnT = 4.5;
        const p = game.coop ? game.coop.anyone.pos : game.player.pos;
        for (let i = 0; i < 3; i++) this.call(i, game.world.findSpawnPoint(p.x, p.z, 16, 24));
      }
    }
    if (this.bellT <= 0) return;
    this.bellT -= dt;
    if (this.bellT > 0) return;
    this.bellT = 0;
    const mult = getDifficulty().loot;
    game.collectMaterial('stahl', Math.round(24 * mult));
    game.collectMaterial('glas', Math.round(7 * mult));
    game.effects.explosion(game.player.pos, 7, 0xffe9a0, 'light');
    game.audio.levelUp();
    game.ui.banner('SCHWUR GEHALTEN', 'Die Glocke belohnt dich');
    game.chronicle.onLandmarkUsed('glocke', game);
    this.queueChoice(0.9, 'common', 'Schwur gehalten', 'Das Glück ist auf deiner Seite', 0.55);
  }

  /** Verfolger herbeirufen */
  private call(i: number, at: THREE.Vector3): void {
    const { game } = this;
    const type = i === 0 ? 'runner' : 'grunt';
    if (game.coop) game.coop.loud(() => game.spawnEnemyAt(type, at, {}, true));
    else game.spawnEnemyAt(type, at, {}, true);
  }

  private updateEventHud(playing: boolean): void {
    const p = this.game.player.pos;
    const rows: string[] = [];
    const row = (color: string, icon: string, name: string, value: string, pct: number, sub: string) =>
      rows.push(
        `<div class="lme-card" style="--ec:${color}"><div class="lme-top">${relicIcon(icon)}<b>${name}</b><span>${value}</span></div><div class="lme-bar"><i style="width:${pct}%"></i></div><div class="lme-sub">${sub}</div></div>`,
      );
    if (playing) {
      const ob = this.activeObelisk;
      if (ob) {
        const pct = Math.round((ob.progress / ob.duration) * 100);
        const inside = Math.hypot(ob.lm.pos.x - p.x, ob.lm.pos.z - p.z) <= 7.8;
        row('#5ad8ff', 'lm-obelisk', 'Obelisk der Prüfung', `${pct} %`, pct, inside ? 'Halte die Stellung!' : 'Zurück in den blauen Kreis!');
      }
      const c = this.activeCurse;
      if (c) row('#c266ff', 'lm-fluchstein', 'Fluchstein-Prüfung', `${c.killed} / ${c.total}`, Math.round((c.killed / c.total) * 100), 'Besiege die violetten Herausforderer');
      if (this.bellT > 0) row('#ffe9a0', 'lm-glocke', 'Schwurglocke', `${Math.ceil(this.bellT)} s`, Math.round((this.bellT / BELL_TIME) * 100), 'Kein Treffer!');
      const star = this.items.find((i) => i.kind === 'stern');
      if (star) row('#8fc4ff', 'lm-stern', 'Gefallener Stern', `${Math.round(star.dist)} m`, Math.round((1 - star.age / STAR_TIME) * 100), `Verglüht in ${Math.max(0, Math.ceil(STAR_TIME - star.age))} s`);
    }
    const html = rows.join('');
    if (html === this.eventSig) return;
    this.eventSig = html;
    this.eventHud.innerHTML = html;
    this.eventHud.classList.toggle('hidden', !html);
  }

  private placeMarker(lm: LandmarkInstance): void {
    // der laufende Obelisk ist das Wichtigste, danach die übrigen Orte
    markers.submit(lm.marker, lm.pos.x, lm.pos.y + 3.8, lm.pos.z, lm.dist, this.activeObelisk?.lm === lm ? 4 : 2, 8);
  }

  // ============================================================ Relikt- & Pakt-Auswahl
  private openRelicChoice(minRarity: RelicRarity, title: string, sub: string, luck: number): void {
    const game = this.game;
    this.relicMinRarity = minRarity;
    this.relicLuck = luck;
    this.rerollsLeft = game.chronicle.hasBlessing('wuerfel') ? 1 : 0;
    this.relicChoices = this.roll();
    if (!this.relicChoices.length) return;

    this.modalMode = 'relic';
    this.renderRelicModal(title, sub);
    this.showModal();
  }

  private renderRelicModal(title: string, sub: string): void {
    const game = this.game;
    const cardsHtml = this.relicChoices
      .map((r, i) => {
        const a = ASPECTS[r.aspect];
        const stacks = game.relics.count(r.id);
        const aspNow = game.relics.aspectCount(r.aspect);
        const aspNext = stacks > 0 ? aspNow : aspNow + 1;
        const willTrigger = stacks === 0 && (aspNext === 2 || aspNext === 4);
        const synLine = willTrigger
          ? `<div class="rc-syn hot">✦ Erweckt ${a.name} ${aspNext}: <b>${aspNext === 4 ? a.t4Name : a.t2Name}</b></div>`
          : `<div class="rc-syn">${relicIcon(a.icon)} Aspekt ${a.name} (${aspNext}/4)</div>`;
        return `
          <div class="card relic-card r-${r.rarity}" data-idx="${i}" style="--rc:${hex(r.color)};--ac:${a.hex}">
            <div class="num">${i + 1}</div>
            <div class="rc-asp" style="color:${a.hex}">${relicIcon(a.icon)} ${a.name}</div>
            <div class="icon">${relicIcon(r.icon)}</div>
            <div class="name">${r.name}</div>
            <div class="desc">${r.desc}</div>
            ${synLine}
            <span class="tag">${RARITY_NAME[r.rarity]}${stacks > 0 ? ` · Stapel ${stacks + 1}` : ''}</span>
          </div>`;
      })
      .join('');

    this.modal.innerHTML = `
      <h1 class="levelup-title relic-title">${title}</h1>
      <div class="levelup-sub">${sub}</div>
      <div class="cards relic-cards">${cardsHtml}</div>
      <div class="lm-modal-actions">
        ${this.rerollsLeft > 0 ? `<button class="btn ghost lm-reroll" id="lm-reroll">${relicIcon('chr-reroll')} Neu würfeln (${this.rerollsLeft}) · <kbd>R</kbd></button>` : ''}
      </div>
    `;
    cardFx(this.modal.querySelector('.cards') as HTMLElement);
    this.modal.dataset.title = title;
    this.modal.dataset.sub = sub;
    this.modal.querySelectorAll<HTMLElement>('.relic-card').forEach((el) => {
      el.addEventListener('click', () => {
        if (!this.modalArmed || !this.pressArmed) return;
        const r = this.relicChoices[Number(el.dataset.idx)];
        if (r) this.pickRelic(r);
      });
    });
    this.modal.querySelector('#lm-reroll')?.addEventListener('click', () => {
      if (this.modalArmed && this.rerollsLeft > 0) this.doReroll();
    });
  }

  private roll(): RelicDef[] {
    const game = this.game;
    const cards = game.chronicle.hasBlessing('weitblick') ? 4 : 3;
    const luck = this.relicLuck + (game.chronicle.hasBlessing('jaeger') ? 0.14 : 0);
    return rollRelics(game.relics.stacks, game.chronicle.unlockedRelics(), cards, luck, this.relicMinRarity);
  }

  private doReroll(): void {
    const game = this.game;
    this.rerollsLeft--;
    this.relicChoices = this.roll();
    game.audio.uiClick();
    this.renderRelicModal(this.modal.dataset.title ?? 'Relikt gefunden', this.modal.dataset.sub ?? '');
  }

  private pickRelic(r: RelicDef): void {
    if (!this.modalArmed) return;
    this.modalArmed = false;
    this.game.audio.uiClick();
    const card = this.modal.querySelector<HTMLElement>(`.relic-card[data-idx="${this.relicChoices.indexOf(r)}"]`);
    commitCard(card ?? undefined, this.modal, () => {
      this.game.relics.add(r.id, this.game);
      this.closeModal();
    });
  }

  private openPactModal(title: string, sub: string, accent: string, options: PactOption[]): void {
    this.modalMode = 'pact';
    this.pactOptions = options;
    const cardsHtml = options
      .map(
        (o, i) => `
      <div class="card pact-card${o.disabled ? ' disabled' : ''}" data-idx="${i}" style="--rc:${o.color}">
        <div class="num">${i + 1}</div>
        <div class="icon">${relicIcon(o.icon)}</div>
        <div class="name">${o.title}</div>
        <div class="desc">${o.desc}</div>
        <span class="tag">${o.tag}</span>
      </div>`,
      )
      .join('');
    this.modal.innerHTML = `
      <h1 class="levelup-title" style="color:${accent}">${title}</h1>
      <div class="levelup-sub">${sub}</div>
      <div class="cards">${cardsHtml}</div>
    `;
    cardFx(this.modal.querySelector('.cards') as HTMLElement);
    this.modal.querySelectorAll<HTMLElement>('.pact-card:not(.disabled)').forEach((el) => {
      el.addEventListener('click', () => {
        if (!this.modalArmed || !this.pressArmed) return;
        const opt = this.pactOptions[Number(el.dataset.idx)];
        if (opt) this.pickPact(opt);
      });
    });
    this.showModal();
  }

  private pickPact(opt: PactOption): void {
    this.game.audio.uiClick();
    const card = this.modal.querySelector<HTMLElement>(`.pact-card[data-idx="${this.pactOptions.indexOf(opt)}"]`);
    this.modalArmed = false;
    commitCard(card ?? undefined, this.modal, () => opt.apply());
  }

  private showModal(): void {
    const wasOpen = this.modalOpen;
    this.modalOpen = true;
    this.modalArmed = false;
    this.pressArmed = false;
    this.modal.classList.remove('hidden');
    window.clearTimeout(this.modalArmTimer);
    this.modalArmTimer = window.setTimeout(() => (this.modalArmed = true), 450);
    if (!wasOpen) this.modalDone = this.game.enterRelicModal();
  }

  closeModal(silent = false, viaEscape = false): void {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.modalArmed = false;
    this.modalMode = null;
    window.clearTimeout(this.modalArmTimer);
    this.modal.classList.add('hidden');
    const done = this.modalDone;
    this.modalDone = null;
    if (!silent) done?.(viaEscape);
  }
}
