import * as THREE from 'three';
import type { Enemy } from '../enemies';
import { PlayerFooting } from '../footing';
import { ForgeMelee } from '../forgeMelee';
import { ForgeRanged } from '../forgeRanged';
import type { ModId } from '../forge';
import type { Game, HitOpts } from '../game';
import { createKit, type DamageSource, type HeroKit } from '../heroKits';
import type { HeroId } from '../heroes';
import { IDLE_CONTROLS } from '../input';
import { clamp } from '../math';
import { BASE_STATS, Player, type HeroAct, type MimicControls, type PlayerStats } from '../player';
import { ProjectileManager } from '../projectiles';
import { SuperSystem, superById, type SuperKind } from '../supers';
import { makeGlowTexture } from '../textures';
import type { OnHit } from '../weapons';

/**
 * Das Abbild eines Mitspielers: derselbe Held mit denselben Waffen, Mutationen
 * und Fähigkeiten wie an seinem Rechner. Es spielt nach, was er dort getan hat –
 * Schaden, Kamera und Anzeigen gehen ins Leere, denn gerechnet hat er selbst.
 */

/** Stand eines Helden zu einem Zeitpunkt */
export interface HeroPose {
  x: number;
  z: number;
  lift: number;
  cam: number;
  aim: THREE.Vector3;
  /** liegt am Boden */
  down: boolean;
  /** wählt gerade Karten, sammelt oder macht Pause */
  busy: boolean;
  /** 0..1 */
  hp: number;
  charge: number;
  draw: number;
  level: number;
  power: number;
  boost: boolean;
  charges: number;
  /** wie weit ihm schon jemand aufhilft (0..1) */
  help: number;
  /** so schnell bewegt sich die Horde, die es auf ihn abgesehen hat (Abbau, Fällen) */
  pace: number;
}

export interface Gear {
  hero: HeroId;
  inventory: string[];
  melee: number;
  ranged: number;
  mods: [string, ModId[]][];
  stats: PlayerStats;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const nothing = (): void => {};
/** Nimmt jeden Aufruf an und tut nichts */
const mute = (): Any => new Proxy({}, { get: () => nothing });

/**
 * Das Spiel aus der Sicht eines anderen Helden: alles wie im Original, nur was
 * in `over` steht, ist ausgetauscht. Methoden laufen auf dem echten Spiel.
 */
export function facade(game: Game, over: object): Game {
  const v = Object.create(game);
  const proto = Object.getPrototypeOf(game);
  for (const m of Object.getOwnPropertyNames(proto)) {
    if (m === 'constructor' || typeof Object.getOwnPropertyDescriptor(proto, m)!.value !== 'function') continue;
    v[m] = (...a: Any[]) => (game as Any)[m](...a);
  }
  for (const k of Object.keys(over)) Object.defineProperty(v, k, { value: (over as Any)[k], writable: true, configurable: true });
  return v;
}

/** Trefferbilder je Abbild und Bild */
const HITS = 4;

export class Ghost {
  readonly player: Player;
  /** das Spiel, wie es dieses Abbild sieht */
  readonly view: Game;
  /** frisch gestorben oder aufgestanden? */
  private down = false;
  private kit: HeroKit | null = null;
  private kits = new Map<HeroId, HeroKit | null>();
  private hero: HeroId = 'ritter';
  private color = '#ffffff';
  private forgeMelee: ForgeMelee;
  private forgeRanged: ForgeRanged;
  private projectiles: ProjectileManager;
  private supers: SuperSystem | null = null;
  private footing: PlayerFooting;
  private input: MimicControls & { moveX: number; moveY: number };
  private queue: [HeroAct, number, number][] = [];
  private perfect = false;
  private hits = 0;
  private at = new THREE.Vector3(NaN, 0, NaN);
  private speed = new THREE.Vector3();

  constructor(private game: Game) {
    const scene = game.scene;
    this.player = new Player(scene);
    this.footing = new PlayerFooting(scene, '#ffffff');
    this.forgeMelee = new ForgeMelee(scene);
    this.forgeRanged = new ForgeRanged(scene);
    this.projectiles = new ProjectileManager(scene, makeGlowTexture());
    this.input = { ...IDLE_CONTROLS, dash: null } as Ghost['input'];
    const view = facade(game, {
      player: this.player,
      forgeMelee: this.forgeMelee,
      forgeRanged: this.forgeRanged,
      projectiles: this.projectiles,
      input: this.input,
      ui: mute(),
      postfx: mute(),
      pickups: mute(),
      tutorial: null,
      state: 'playing',
      cameraYaw: 0,
      aimDir: new THREE.Vector3(0, 0, -1),
      aimPoint: new THREE.Vector3(),
      relics: { beforePlayerDamage: (d: number) => d, onAttack: nothing, onDash: nothing },
      hero: {
        onDash: (perfect: boolean) => this.kit?.onDash(perfect),
        onDashRefund: () => this.kit?.onDashRefund(),
        onHit: (e: Enemy, crit: boolean, source: DamageSource) => this.kit?.onHit(e, crit, source),
        absorb: (d: number) => d,
        damageMult: () => 1,
      },
      shake: nothing,
      kick: nothing,
      punch: nothing,
      screenFlash: nothing,
      slowMo: nothing,
      healPlayer: nothing,
      onPlayerHurt: nothing,
      onPlayerDeath: nothing,
      onPerfectDodge: nothing,
      checkPerfectDodge: () => this.perfect,
      damageEnemy: (e: Enemy, _n: number, crit: boolean, dx: number, dz: number, _k: number, source: DamageSource, opts?: HitOpts) => this.strike(e, crit, dx, dz, source, opts),
      applyOnHit: (e: Enemy, onHit: OnHit, dmg: number) => Object.getPrototypeOf(game).applyOnHit.call(this.view, e, onHit, dmg),
    });
    // entsteht erst, wenn er wirklich eine Superattacke zündet
    Object.defineProperty(view, 'supers', { get: () => (this.supers ??= new SuperSystem(scene)) });
    this.view = view;
    this.show(false);
  }

  // ------------------------------------------------------------ Auftritt
  show(on: boolean): void {
    this.player.show(on);
    if (!on) this.footing.update(0, 0, 0, 0, false);
  }

  /** Als wer er erscheint */
  dress(hero: HeroId, color: string): void {
    this.color = color;
    this.footing.tint(color);
    this.kit?.reset();
    this.hero = hero;
    let kit = this.kits.get(hero);
    if (kit === undefined) {
      kit = createKit(hero, this.view);
      this.kits.set(hero, kit);
    }
    this.kit = kit;
    this.kit?.reset();
    this.player.setHero(hero);
  }

  /** Vor jeder Runde und beim Abschied: nichts von ihm bleibt liegen */
  clear(): void {
    this.queue = [];
    this.input.right = this.input.rightPressed = false;
    this.input.dash = null;
    this.down = false;
    this.at.set(NaN, 0, NaN);
    this.speed.set(0, 0, 0);
    this.kit?.reset();
    this.forgeMelee.clear();
    this.forgeRanged.clear();
    this.projectiles.clear();
    if (this.supers) this.supers.run = null;
    this.supers?.reset();
    this.player.resetForMenu(0);
    this.player.stats = { ...BASE_STATS };
  }

  /** Im Menü neben dem eigenen Helden stehen */
  pose(dt: number, x: number, z: number, yaw: number): void {
    this.player.pos.set(x, this.game.world.heightAt(x, z), z);
    this.player.showcase(dt, yaw, this.view);
  }

  arm(g: Gear): void {
    const p = this.player;
    if (g.hero !== this.hero) this.dress(g.hero, this.color);
    p.stats = g.stats;
    p.forge.load(g.mods);
    p.arm(g.inventory, g.melee, g.ranged);
  }

  // ------------------------------------------------------------ Nachspielen
  act(act: HeroAct, a: number, b: number): void {
    // nach einem Hänger nicht alles einzeln aufholen
    while (this.queue.length > 5) {
      const i = this.queue.findIndex((q) => q[0] === 'quick' || q[0] === 'heavy');
      this.queue.splice(Math.max(0, i), 1);
    }
    this.queue.push([act, a, b]);
  }

  cast(kind: SuperKind, rank: number, aim: THREE.Vector3): void {
    const s = this.view.supers;
    s.run = null;
    s.owned = kind;
    s.rank = rank;
    s.charge = s.needed;
    this.player.superGlow = superById(kind).color;
    this.view.aimDir.copy(aim);
    s.activate(this.view);
  }

  ability(power: number, boost: boolean, charges: number): void {
    if (!this.kit) return;
    this.kit.mirror({ power, boost, charges });
    if (this.kit.hud().ready) this.kit.ability();
    else this.game.effects.ring(this.player.pos, 0xffffff, 0.5, 6, 0.4, 0.7, true);
  }

  /** Er hat diesen Gegner erlegt */
  slew(e: Enemy): void {
    this.kit?.onKill(e);
    this.forgeMelee.onKill(this.view, e);
  }

  update(dt: number, real: number, s: HeroPose): void {
    const p = this.player;
    const v = this.view;
    const { input } = this;
    this.hits = 0;

    // ---- wohin er sich bewegt
    const known = Number.isFinite(this.at.x);
    const dx = known ? s.x - this.at.x : 0;
    const dz = known ? s.z - this.at.z : 0;
    const jump = !known || Math.hypot(dx, dz) > 5;
    this.at.set(s.x, 0, s.z);
    if (jump) this.speed.set(0, 0, 0);
    else if (dt > 0) {
      const k = 1 - Math.exp(-24 * dt);
      this.speed.x += (dx / dt - this.speed.x) * k;
      this.speed.z += (dz / dt - this.speed.z) * k;
    }
    const top = Math.max(1, p.stats.moveSpeed);
    const cos = Math.cos(s.cam);
    const sin = Math.sin(s.cam);
    const still = Math.hypot(this.speed.x, this.speed.z) < 0.35;
    input.moveX = still ? 0 : clamp((this.speed.x * cos - this.speed.z * sin) / top, -1, 1);
    input.moveY = still ? 0 : clamp((-this.speed.x * sin - this.speed.z * cos) / top, -1, 1);

    // ---- wohin er zielt
    v.cameraYaw = s.cam;
    v.aimPoint.copy(s.aim);
    if (!this.supers?.active) {
      v.aimDir.set(s.aim.x - s.x, s.aim.y - p.pos.y - 1.4, s.aim.z - s.z);
      if (Math.hypot(v.aimDir.x, v.aimDir.z) < 1.2) v.aimDir.set(-sin, 0, -cos);
      v.aimDir.normalize();
    } else v.aimDir.lerp(_v.set(s.aim.x - s.x, s.aim.y - p.pos.y - 1.4, s.aim.z - s.z).normalize(), 1 - Math.exp(-12 * dt)).normalize();

    // ---- fallen und aufstehen
    if (s.down !== this.down) {
      this.down = s.down;
      this.queue = [];
      input.right = false;
      if (s.down) {
        p.cancelActions();
        p.dead = true;
      } else p.revive(1);
    }
    p.level = s.level;
    p.lift = s.lift;
    p.vel.x = jump ? 0 : this.speed.x;
    p.vel.z = jump ? 0 : this.speed.z;
    // der eigene Schritt in `update` soll genau am gemeldeten Ort enden
    const rush = p.dashT > 0;
    p.pos.x = s.x - (rush ? p.dashDir.x * 27 : p.vel.x) * dt;
    p.pos.z = s.z - (rush ? p.dashDir.z * 27 : p.vel.z) * dt;

    if (!s.down) {
      // je Bild eine Handlung: Spannen und Loslassen brauchen beide ihren Moment
      const next = this.queue.shift();
      if (next) {
        this.perfect = next[0] === 'dash' && next[1] === 1;
        p.replay(next[0], next[1], next[2], input, v);
      }
      p.mimic(s.charge, s.draw);
      p.hp = Math.max(1, s.hp * p.stats.maxHp);
    }
    p.update(dt, input, v);
    input.rightPressed = false;
    input.dash = null;
    p.pos.x = s.x;
    p.pos.z = s.z;
    p.pos.y = this.game.world.heightAt(s.x, s.z) + s.lift;

    if (this.kit) {
      this.kit.mirror(s);
      this.kit.update(dt);
    }
    this.forgeMelee.update(dt, v);
    this.supers?.update(real, v);
    this.forgeRanged.update(dt, v);
    this.projectiles.update(dt, v);
    this.footing.update(s.x, this.game.world.heightAt(s.x, s.z), s.z, s.cam, !s.down);
  }

  /** Ein Schlag des Abbilds: nur zu sehen, die Wirkung meldet der Gastgeber */
  private strike(e: Enemy, crit: boolean, dx: number, dz: number, source: DamageSource, opts: HitOpts = {}): void {
    if (e.gone) return;
    if (source !== 'dot' && !opts.soft && !e.shielded) {
      const { effects } = this.game;
      if (this.hits++ < HITS) {
        const def = source === 'bow' ? this.player.rangedDef : this.player.meleeDef;
        const kind = opts.kind ?? (source === 'bow' ? 'pierce' : 'slash');
        _v.set(e.pos.x - dx * e.radius * 0.55, e.pos.y + e.height * 0.55, e.pos.z - dz * e.radius * 0.55);
        effects.impact(_v, dx, dz, opts.color ?? def.color, (opts.power ?? 0.9) * 0.75, kind, opts.swipe ?? 1, false);
        effects.ichor(_v, dx, dz, e.cfg.ichor, 4);
      }
      // beim Gastgeber zuckt er durch den echten Treffer
      if (this.game.puppets) {
        e.flash = 0.13;
        e.reactTo(dx, dz, opts.heavy ? 1.1 : 0.6);
      }
    }
    this.kit?.onHit(e, crit, source);
  }

  get busyCasting(): boolean {
    return !!this.supers?.run;
  }
}

/** Abbilder werden wiederverwendet: Eine Figur zu bauen dauert, das soll nicht jede Runde neu geschehen. */
export class Crew {
  private idle: Ghost[] = [];
  private used = new Map<number, Ghost>();

  constructor(private game: Game) {}

  get(id: number): Ghost {
    let g = this.used.get(id);
    if (!g) {
      g = this.idle.pop() ?? new Ghost(this.game);
      this.used.set(id, g);
    }
    return g;
  }

  free(id: number): void {
    const g = this.used.get(id);
    if (!g) return;
    this.used.delete(id);
    g.show(false);
    this.idle.push(g);
  }

  get ids(): number[] {
    return [...this.used.keys()];
  }
}

const _v = new THREE.Vector3();
