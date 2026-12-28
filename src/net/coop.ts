import * as THREE from 'three';
import type { BossId } from '../boss/common';
import { BOSSES } from '../boss/defs';
import { AFFIXES, type AffixId } from '../boss/elites';
import { addPillar, dropPillar } from '../boss/grollhorn';
import type { BeamSpec, CircleSpec, FallSpec, HazardOp, LineSpec, PullSpec, WaveSpec } from '../boss/hazards';
import { overrideDifficulty } from '../difficulty';
import { Enemy, setStatusGate, type EnemyType, type Status } from '../enemies';
import { eyeFeed, eyePull, eyeReturn } from '../enemyAI';
import { OWN_COLOR } from '../footing';
import { MODS, type ModId } from '../forge';
import type { Game, HitOpts, WavePlan } from '../game';
import { HEROES, type HeroId } from '../heroes';
import { clamp, lerp } from '../math';
import { BASE_STATS, Player, type HeroAct, type PlayerStats } from '../player';
import { SUPERS, type SuperKind } from '../supers';
import { WEAPONS } from '../weapons';
import { EnemyRef, Reader, Writer } from './codec';
import { facade, type Crew, type Gear, type Ghost, type HeroPose } from './ghost';
import { TeamHud } from './hud';
import { Puppet, readEnemies, writeEnemy } from './puppet';
import { Recorder, Tape } from './recorder';
import { Kind, TEAM_COLORS, type Member, type Room } from './room';
import { Timeline } from './timeline';

/**
 * Die gemeinsame Runde. Der Gastgeber rechnet die Horde, alle zeigen sie.
 *
 *  - Jeder steuert und rechnet seinen eigenen Helden: Bewegung, Treffer,
 *    Leben, Stufen und Beute laufen ohne Umweg, also ohne spürbare Verzögerung.
 *  - Treffer eines Gastes gehen an den Gastgeber und werden dort verrechnet;
 *    sein eigener Bildschirm zeigt die Wirkung sofort.
 *  - Was die Horde tut, schreibt der Gastgeber mit (`Recorder`) und die Gäste
 *    spielen es zur passenden Zeit nach.
 */

/** Kennzeichen vor jedem Eintrag einer Ereignisnachricht */
const enum Entry {
  Fx = 1,
  Op = 2,
}

const enum Flag {
  Super = 1,
  Down = 2,
  Busy = 4,
  Boost = 8,
  Away = 16,
}

/** Rechnung geht an die Welt: niemandes eigener Treffer */
const WORLD = -1;
/** So nah muss man stehen, um jemandem aufzuhelfen */
export const HELP_RANGE = 2.7;
const HELP_TIME = 2.6;
/** So lange schützt einen die Kartenauswahl */
const CARD_GRACE = 25;
/** So lange wartet die nächste Welle höchstens auf Wählende */
const HOLD_MAX = 18;
const CARDS = new Set<string>(['levelup', 'weaponpick', 'superpick', 'relicpick']);
const SOURCES = ['sword', 'bow', 'dot', 'super'] as const;
const STATUS: Status[] = ['slow', 'stun', 'burn', 'pull', 'shove', 'drag', 'lift', 'halt'];
/** Diese Körper zerfallen beim Sterben spurlos */
const FADING = new Set<EnemyType>(['tick', 'slime', 'wraith', 'spiegelbild', 'anker']);
const TYPES = new Set<string>(['grunt', 'runner', 'brute', 'shooter', 'boss', 'tick', 'mimic', 'sniper', 'slime', 'chain', 'worm', 'drummer', 'eye', 'shepherd', 'goblin', 'wraith', 'spiegelbild', 'anker']);

type Op = [string, ...unknown[]];

interface Timed {
  t: number;
  run: () => void;
}

export interface Mate {
  member: Member;
  ghost: Ghost;
  color: string;
  time: Timeline;
  poses: { t: number; p: HeroPose; kills: number }[];
  events: Timed[];
  /** gerade gezeigter Stand; null = noch nichts von ihm gehört */
  pose: HeroPose | null;
  kills: number;
  /** macht Pause */
  away: boolean;
  /** das Spiel aus der Sicht dessen, der ihn jagt (nur Gastgeber) */
  hunted: Game;
}

/** Was ein Gast wissen muss, um einem Gegner einen Körper zu geben */
interface Spec {
  type: EnemyType;
  x: number;
  z: number;
  wave: number;
  gen: number;
  boss: BossId | undefined;
  maxHp: number;
  radius: number;
  height: number;
  scale: number;
  damage: number;
  partner: number;
  elite: AffixId[];
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: unknown): THREE.Vector3 => (v instanceof THREE.Vector3 && Number.isFinite(v.x + v.y + v.z) ? v : new THREE.Vector3());
const isBoss = (id: string): id is BossId => Object.prototype.hasOwnProperty.call(BOSSES, id);

export class Coop {
  readonly me: number;
  readonly isHost: boolean;
  readonly mates = new Map<number, Mate>();
  readonly rec: Recorder;
  readonly hud: TeamHud;
  /** Wem gehört der Treffer, der gerade verrechnet wird? null = mir selbst */
  credit: number | null = null;
  /** alle, die noch stehen */
  heroes: readonly Player[] = [];
  /** wie weit mir schon jemand aufhilft (0..1) */
  help = 0;

  /** Läuft gerade ein Abbild? Dann wirkt nichts auf die Gegner */
  private ghosting = false;
  private worker: Worker | null = null;
  private ended = false;

  // ---- Gastgeber: Mitschrift
  private out = new Writer();
  private fresh: Enemy[] = [];
  private told = new Set<number>();
  private sentWorld = 0;
  private sentState = 0;
  private wipeT = 0;
  private holdT = 0;

  // ---- Gast: Horde
  private time = new Timeline(50);
  private inbox: Timed[] = [];
  private puppets = new Map<number, Puppet>();
  private specs = new Map<number, Spec>();
  private statuses = new Map<number, Map<Status, [number, number, number]>>();
  private toHost = new Writer();
  private sentHost = 0;

  // ---- eigener Held
  private events: unknown[][] = [];
  private sentHero = 0;
  private gearKey = '';
  private gearT = 0;
  private lastRun: unknown = null;
  private cardT = 0;

  constructor(
    readonly game: Game,
    readonly room: Room,
    private crew: Crew,
  ) {
    this.me = room.me.id;
    this.isHost = room.isHost;
    this.rec = new Recorder(game, Entry.Fx);
    this.hud = new TeamHud(this);
    for (const m of room.members.values()) this.join(m);
    this.install();
  }

  // ------------------------------------------------------------ Aufbau und Abbau
  private install(): void {
    const { game } = this;
    overrideDifficulty(this.room.info.difficulty);
    game.pickups.fetch = true;
    game.footing.tint(TEAM_COLORS[this.me]);
    setStatusGate((e, what, a, b, c) => this.gate(e, what, a, b, c));

    const own = game.player;
    own.onAct = (act, a, b) => this.say('act', act, a, b);
    game.hero.onAbility = () => this.say('ability', own.heroGauge.power, own.heroGauge.boost, own.heroGauge.charges);
    // Was mich trifft, trifft mich – egal, aus wessen Sicht die Horde gerade denkt
    own.takeDamage = (amount, _g, attacker, push) => {
      let hit = false;
      this.credited(null, () => this.rec.during(Tape.Play, () => (hit = Player.prototype.takeDamage.call(own, amount, game, attacker, push)), null));
      return hit;
    };

    if (this.isHost) {
      this.rec.out = this.out;
      game.enemies.onSpawn = (e) => this.born(e);
      const { hazards } = game.bosses;
      hazards.tap = (op, spec) => this.tell('haz', op, this.plain(spec));
      hazards.tapClear = (e) => this.tell('clear', e);
    }
    this.refresh();

    // Verdeckte Fenster bekommen keine Bilder mehr – die anderen sollen davon nichts merken
    try {
      const src = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' }));
      this.worker = new Worker(src);
      URL.revokeObjectURL(src);
      this.worker.onmessage = () => {
        if (document.hidden && !this.ended) game.hiddenTick();
      };
    } catch {
      /* dann steht der eigene Held im Hintergrund still */
    }
  }

  /** Zurück auf Einzelspieler; der Raum bleibt bestehen */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    const { game } = this;
    this.rec.dispose();
    setStatusGate(null);
    overrideDifficulty(null);
    game.pickups.fetch = false;
    game.footing.tint(OWN_COLOR);
    game.player.onAct = null;
    game.hero.onAbility = null;
    delete (game.player as Partial<Player>).takeDamage;
    game.enemies.onSpawn = null;
    game.bosses.hazards.tap = null;
    game.bosses.hazards.tapClear = null;
    this.worker?.terminate();
    for (const id of [...this.mates.keys()]) this.leave(id);
    game.coop = null;
    this.hud.dispose();
  }

  /** Start: nebeneinander aufstellen und los. `late` = die Runde läuft schon */
  begin(late: boolean): void {
    const ids = [...this.room.members.keys()].sort((a, b) => a - b);
    const x = (ids.indexOf(this.me) - (ids.length - 1) / 2) * 2.4;
    const { game } = this;
    game.beginShared(this, new THREE.Vector3(x, game.world.heightAt(x, 0), 0), Math.PI);
    if (late) this.ask('enter');
  }

  join(m: Member): void {
    if (this.mates.has(m.id) || m.id === this.me) return;
    const ghost = this.crew.get(m.id);
    const color = TEAM_COLORS[m.id] ?? '#ffffff';
    ghost.clear();
    ghost.dress(m.hero, color);
    ghost.show(false);
    const mate: Mate = {
      member: m,
      ghost,
      color,
      // beim Gast laufen Held und Horde des Gastgebers nach derselben Uhr
      time: !this.isHost && m.id === 0 ? this.time : new Timeline(33),
      poses: [],
      events: [],
      pose: null,
      kills: 0,
      away: false,
      hunted: facade(this.game, { player: ghost.player }),
    };
    ghost.player.takeDamage = (amount, _g, attacker, push) => this.wound(mate, amount, attacker, push);
    this.mates.set(m.id, mate);
    // der Neue kennt meine Waffen noch nicht
    this.gearKey = '';
    this.gearT = 0;
  }

  leave(id: number): void {
    const mate = this.mates.get(id);
    if (!mate) return;
    this.mates.delete(id);
    delete (mate.ghost.player as Partial<Player>).takeDamage;
    mate.ghost.clear();
    this.crew.free(id);
    this.hud.drop(id);
    for (const e of this.game.enemies.list) if (e.prey === mate.ghost.player) e.prey = null;
    this.refresh();
  }

  // ------------------------------------------------------------ Wer kämpft?
  private refresh(): void {
    const list: Player[] = [];
    if (!this.game.player.dead) list.push(this.game.player);
    for (const m of this.mates.values()) if (m.pose && !m.pose.down) list.push(m.ghost.player);
    this.heroes = list;
  }

  private get size(): number {
    return this.mates.size + 1;
  }

  /** So viel größer wird die Horde */
  get crowd(): number {
    return 1 + 0.35 * (this.size - 1);
  }

  /** Irgendein stehender Held */
  get anyone(): Player {
    return this.heroes[Math.floor(Math.random() * this.heroes.length)] ?? this.game.player;
  }

  /** Mitte der Gruppe */
  get centre(): THREE.Vector3 {
    const list = this.heroes.length ? this.heroes : [this.game.player];
    const c = new THREE.Vector3();
    for (const h of list) c.add(h.pos);
    return c.divideScalar(list.length);
  }

  private mateOf(p: Player | null): Mate | null {
    for (const m of this.mates.values()) if (m.ghost.player === p) return m;
    return null;
  }

  /** Auf wen hat er es abgesehen? */
  targetOf(e: Enemy): Player {
    if (this.isHost) return e.prey ?? this.nearest(e) ?? this.game.player;
    const id = this.puppets.get(e.id)?.target ?? this.me;
    return this.mates.get(id)?.ghost.player ?? this.game.player;
  }

  private nearest(e: Enemy): Player | null {
    let best: Player | null = null;
    let bd = Infinity;
    for (const h of this.heroes) {
      let d = Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z);
      // wer gerade Karten wählt, steht schutzlos herum – andere zuerst
      if (this.choosing(h)) d += 40;
      // nicht ständig zwischen zwei Helden schwanken
      if (h === e.prey) d *= 0.72;
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  private choosing(h: Player): boolean {
    return h === this.game.player ? CARDS.has(this.game.state) : !!this.mateOf(h)?.pose?.busy;
  }

  // ------------------------------------------------------------ Rechnung und Mitschrift
  private credited(id: number | null, fn: () => void): void {
    const before = this.credit;
    this.credit = id;
    try {
      fn();
    } finally {
      this.credit = before;
    }
  }

  /** Etwas, das die Horde oder die Welt tut: Alle sollen es sehen und hören */
  loud(fn: () => void, at: THREE.Vector3 | null = null): void {
    if (this.isHost) this.credited(WORLD, () => this.rec.during(Tape.Record, fn, at));
    else this.rec.during(Tape.Play, fn, at);
  }

  /** Etwas, das jeder für sich selbst zeigt */
  quiet(fn: () => void, at: THREE.Vector3 | null = null): void {
    this.rec.during(Tape.Play, fn, at);
  }

  private pack(args: unknown[]): unknown[] {
    return args.map((a) => (a instanceof Enemy ? new EnemyRef(a.id) : a));
  }

  /** Gastgeber: Meldung an alle Gäste */
  tell(...op: Op): void {
    if (!this.isHost || !this.mates.size) return;
    this.out.u8(Entry.Op);
    this.out.value(this.pack(op));
  }

  /** Gast: Bitte an den Gastgeber */
  ask(...op: Op): void {
    if (this.isHost) return;
    this.toHost.u8(Entry.Op);
    this.toHost.value(this.pack(op));
  }

  /** Meldung über den eigenen Helden an alle */
  private say(name: string, ...args: unknown[]): void {
    if (this.mates.size) this.events.push([Math.floor(performance.now()), name, ...args]);
  }

  /** Hier beginnt eine Prüfung, die allen gilt */
  share(kind: string, pos: THREE.Vector3): void {
    this.say('trial', kind, pos);
  }

  /** Verweise statt Objekten: Besitzer und mitlaufende Mittelpunkte */
  private plain(spec: object): Record<string, unknown> {
    const o: Record<string, unknown> = { ...spec };
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v instanceof Enemy) o[k] = new EnemyRef(v.id);
      else if (v instanceof THREE.Vector3) {
        const e = this.game.enemies.list.find((x) => x.pos === v);
        if (e) o[k] = new EnemyRef(e.id);
      }
    }
    return o;
  }

  // ------------------------------------------------------------ Treffer
  /** Gast: eigener Treffer – `amount` ohne das, was der Gastgeber selbst abzieht */
  hit(e: Enemy, amount: number, crit: boolean, dx: number, dz: number, knock: number, source: (typeof SOURCES)[number], o: HitOpts): void {
    const w = this.toHost;
    w.u8(Entry.Fx);
    w.u32(e.id);
    w.f32(amount);
    w.i16(dx * 10000);
    w.i16(dz * 10000);
    w.i16(knock * 100);
    w.u8(SOURCES.indexOf(source) | (crit ? 4 : 0) | (o.heavy ? 8 : 0) | (o.soft ? 16 : 0) | (o.bonded ? 32 : 0));
    w.u8((o.launch ?? 0) * 10);
  }

  /** Gast: die Wirkung schon einmal zeigen */
  strike(e: Enemy, amount: number, dx: number, dz: number, knock: number, flash: boolean, hit: { heavy?: boolean; crit?: boolean; launch?: number }): void {
    const p = this.puppets.get(e.id);
    if (!p || p.e !== e || e.dead) return;
    const now = performance.now();
    const before = e.hp;
    p.flinch(amount, dx, dz, knock, flash, hit, now);
    if (e.type === 'boss' || e.hp > 0.5) return;
    p.fallenAt = now;
    e.die(this.game, dx, dz, !!hit.heavy, amount > before + e.maxHp * 0.6);
  }

  /** Jeder zeigt den Fall selbst; was danach geschieht, bestimmt der Gastgeber */
  fall(e: Enemy, dx: number, dz: number, heavy: boolean, overkill: boolean, collapse: () => void): void {
    const { game } = this;
    this.rec.during(Tape.Play, collapse, e.pos);
    if (this.isHost) {
      const by = this.credit ?? this.me;
      this.told.delete(e.id);
      this.tell('kill', e, by, dx, dz, heavy, overkill);
      this.loud(() => e.beh?.onDeath?.(e, game), e.pos);
      this.reward(e, by, this.credit === null);
    }
    for (const x of e.extras) x.visible = false;
  }

  /** Beute und Erfahrung bekommen alle, gezählt wird nur für den Schützen */
  private reward(e: Enemy, by: number, mine: boolean): void {
    this.rec.during(
      Tape.Play,
      () => {
        if (e.type === 'eye') eyeReturn(e, this.game);
        this.game.onEnemyKilled(e, mine);
      },
      null,
    );
    this.mates.get(by)?.ghost.slew(e);
  }

  /** Gastgeber: Brandschaden gehört dem, der das Feuer gelegt hat */
  burn(e: Enemy, amount: number, deal: () => void): void {
    const by = e.burnBy;
    if (by === this.me) this.credited(null, () => this.rec.during(Tape.Play, deal, e.pos));
    else if (this.mates.has(by)) {
      this.tell('tick', by, e, amount);
      this.credited(by, () => this.rec.during(Tape.Mute, deal));
    } else this.credited(WORLD, deal);
  }

  /** Weiche für alles, was ein Gegner außer Schaden abbekommt */
  private gate(e: Enemy, what: Status, a: number, b: number, c: number): boolean {
    if (this.ghosting) return false;
    if (this.isHost) {
      if (what === 'burn') e.burnBy = this.credit ?? this.me;
      return true;
    }
    if (what === 'halt') return false;
    let set = this.statuses.get(e.id);
    if (!set) this.statuses.set(e.id, (set = new Map()));
    const old = set.get(what);
    // Stöße summieren sich, sonst zählt der stärkere
    if (!old || what === 'pull') set.set(what, [a, b, c]);
    else if (what === 'shove' || what === 'drag') set.set(what, [old[0] + a, old[1] + b, 0]);
    else set.set(what, [Math.max(old[0], a), Math.max(old[1], b), 0]);

    const p = this.puppets.get(e.id);
    if (!p || e.dead) return false;
    const now = performance.now();
    const boss = e.type === 'boss';
    if (what === 'stun') p.hold('stun', a * 1000 * (boss ? 0.3 : 1), now);
    else if (what === 'slow') {
      e.slowAmt = Math.max(e.slowT > 0 ? e.slowAmt : 0, boss ? a * 0.5 : a);
      p.hold('slow', b * 1000, now);
    } else if (what === 'burn') p.hold('burn', b * 1000, now);
    else if (what === 'shove') p.shove(a, b, now);
    else if (what === 'drag') p.shove(a * 9, b * 9, now);
    else if (what === 'lift') p.launch(a, now);
    else if (what === 'pull' && !boss) {
      const dx = a - e.pos.x;
      const dz = b - e.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const k = Math.min(c, d * 3) / Math.sqrt(e.mass);
      p.shove((dx / d) * k, (dz / d) * k, now);
    }
    return false;
  }

  /** Gastgeber: Die Horde trifft einen Mitspieler – den Schaden rechnet er selbst */
  private wound(m: Mate, amount: number, attacker?: Enemy, push?: [number, number]): boolean {
    const p = m.ghost.player;
    if (!m.pose || m.pose.down || m.pose.busy || p.dashT > 0 || m.ghost.busyCasting) return false;
    const a = attacker?.pos ?? p.pos;
    this.tell('hurt', m.member.id, amount, attacker ?? null, push ?? null, a.x, a.z, p.pos.x, p.pos.z);
    return true;
  }

  private hurt(o: unknown[]): void {
    const { game } = this;
    if (o[1] !== this.me || game.player.dead) return;
    const p = game.player.pos;
    const [ax, az, hx, hz] = [num(o[5]), num(o[6]), num(o[7]), num(o[8])];
    const reach = Math.hypot(ax - hx, az - hz);
    // wer inzwischen weg ist, wurde nicht getroffen
    if (reach > 7 ? Math.hypot(p.x - hx, p.z - hz) > 1.6 : Math.hypot(p.x - ax, p.z - az) > reach + 1.1) return;
    const e = o[3] instanceof EnemyRef ? (this.puppets.get(o[3].id)?.e ?? undefined) : undefined;
    const push = Array.isArray(o[4]) ? ([num(o[4][0]), num(o[4][1])] as [number, number]) : undefined;
    game.player.takeDamage(clamp(num(o[2]), 0, 1e5), game, e, push);
  }

  // ------------------------------------------------------------ Gegner
  /** Gastgeber: frisch erschienen – zäher bei mehr Helden, und die Gäste sollen es wissen */
  private born(e: Enemy): void {
    const k = 1 + (e.type === 'boss' ? 0.75 : 0.5) * (this.size - 1);
    e.maxHp = Math.round(e.maxHp * k);
    e.hp = e.maxHp;
    this.fresh.push(e);
  }

  private spec(e: Enemy): Op {
    return [
      'spawn',
      e,
      e.type,
      e.pos.x,
      e.pos.z,
      this.game.wave,
      e.gen,
      e.bossId ?? null,
      e.maxHp,
      e.radius,
      e.height,
      e.group.scale.x,
      e.damage,
      e.partner?.id ?? 0,
      e.elite?.affixes ?? null,
    ];
  }

  private readSpec(o: unknown[]): Spec | null {
    const type = String(o[2]);
    if (!TYPES.has(type)) return null;
    const boss = String(o[7]);
    return {
      type: type as EnemyType,
      x: clamp(num(o[3]), -400, 400),
      z: clamp(num(o[4]), -400, 400),
      wave: num(o[5], 1),
      gen: num(o[6]),
      boss: isBoss(boss) ? boss : undefined,
      maxHp: Math.max(1, num(o[8], 1)),
      radius: clamp(num(o[9], 0.5), 0.1, 8),
      height: clamp(num(o[10], 1.5), 0.2, 14),
      scale: clamp(num(o[11], 1), 0.1, 6),
      damage: num(o[12]),
      partner: num(o[13]),
      elite: Array.isArray(o[14]) ? (o[14].filter((a) => AFFIXES.some((x) => x.id === a)) as AffixId[]) : [],
    };
  }

  /** Gast: Die Puppe bekommt ihren Körper */
  private embody(p: Puppet, s: Spec): Enemy {
    const { game } = this;
    const pos = new THREE.Vector3(s.x, game.world.heightAt(s.x, s.z), s.z);
    const e = game.enemies.spawn(s.type, pos, s.wave, { id: p.id, gen: s.gen, boss: s.boss });
    if (s.elite.length) game.bosses.elites.promote(e, s.elite, true);
    e.maxHp = e.hp = s.maxHp;
    e.radius = s.radius;
    e.height = s.height;
    e.damage = s.damage;
    e.group.scale.setScalar(s.scale);
    p.e = e;
    const other = s.partner ? this.puppets.get(s.partner)?.e : null;
    if (other) {
      e.partner = other;
      other.partner = e;
    }
    // ein getarnter Gierschlund verrät sich nicht
    if (s.type !== 'mimic') game.introduce(s.type);
    return e;
  }

  /** Statt `Enemy.update` für jeden: Der Gastgeber denkt, die Gäste zeigen */
  moveEnemies(dt: number, realDt: number): void {
    const { game, rec } = this;
    const list = game.enemies.list;
    if (this.isHost) {
      const info = { pos: game.player.pos, radius: 0.5 };
      const { mode, source } = rec;
      const { credit } = this;
      try {
        for (const e of list) {
          // Leichen fallen bei jedem für sich
          rec.mode = e.dead ? Tape.Play : Tape.Record;
          rec.source = e.pos;
          this.credit = WORLD;
          if (!e.dead) this.stalk(e, realDt);
          const mate = e.prey === game.player ? null : this.mateOf(e.prey);
          info.pos = e.prey?.pos ?? game.player.pos;
          const pace = mate ? (mate.pose?.pace ?? 1) : game.huntPace;
          e.update(dt * pace, info, mate ? mate.hunted : game, list, realDt);
        }
      } finally {
        rec.mode = mode;
        rec.source = source;
        this.credit = credit;
      }
    } else this.movePuppets(dt, realDt);

    // Das Schlundauge zerrt an jedem und frisst jedem die eigene Erfahrung weg
    for (const e of list) {
      if (e.type !== 'eye' || e.dead || e.spawnT < 0.5) continue;
      eyeFeed(e, dt, game);
      if (num(e.mem.vortexT) > 0) eyePull(e, dt, game);
    }
  }

  /** Wen jagt er? Mitten im Angriff überlegt er es sich nicht anders */
  private stalk(e: Enemy, dt: number): void {
    const lost = !e.prey || !this.heroes.includes(e.prey);
    if ((e.preyT -= dt) > 0 && !lost) return;
    e.preyT = 0.3 + Math.random() * 0.2;
    if (lost || e.action === 'none') e.prey = this.nearest(e);
  }

  private movePuppets(dt: number, realDt: number): void {
    const { game } = this;
    const now = performance.now();
    const rtt = this.room.rttTo(0);
    const lag = rtt + this.time.lag + 25;
    const known = this.time.offset - rtt - 40;
    for (const p of this.puppets.values()) {
      if (!p.e) continue;
      p.update(dt, realDt, game, this.time.time, now, lag, known, this.heroAt);
      const e = p.e;
      if (e.type === 'mimic' && !e.dormant) game.introduce('mimic');
      if (!e.dead) {
        // lange nichts mehr von ihm gehört: Den gibt es beim Gastgeber nicht mehr
        if (this.time.time - p.newest > 5000 && p.newest > 0) {
          p.over = true;
          e.vanish();
        }
        continue;
      }
      if (p.over) {
        if (e.deadT > e.corpseLife || !e.group.parent) this.forget(p.id);
      } else if (p.fallenAt && p.newest + known > p.fallenAt + 350) {
        // doch nicht gefallen: Der Gastgeber führt ihn weiter
        const s = this.specs.get(p.id);
        e.group.visible = false;
        e.corpseLife = 0;
        p.fallenAt = 0;
        if (s) this.embody(p, s).spawnT = 1;
      }
    }
  }

  private heroAt = (id: number): THREE.Vector3 | null => (id === this.me ? this.game.player.pos : (this.mates.get(id)?.ghost.player.pos ?? null));

  private forget(id: number): void {
    this.puppets.delete(id);
    this.specs.delete(id);
  }

  // ------------------------------------------------------------ Bilder der Mitspieler
  updateMates(dt: number, real: number): void {
    this.rec.gain = 0.62;
    try {
      for (const m of this.mates.values()) if (m.pose) this.mirror(m, () => m.ghost.update(dt, real, m.pose!));
    } finally {
      this.rec.gain = 1;
    }
  }

  /** Was ein Abbild tut, ist nur Schau */
  private mirror(m: Mate, fn: () => void): void {
    this.ghosting = true;
    try {
      this.rec.during(Tape.Play, fn, m.ghost.player.pos);
    } finally {
      this.ghosting = false;
    }
  }

  /** Stand zwischen den beiden Meldungen um die Abspielzeit */
  private interpolate(m: Mate, at: number): void {
    const list = m.poses;
    while (list.length > 2 && list[1].t <= at) list.shift();
    const a = list[0];
    // vorher war er noch nicht da
    if (!a || (!m.pose && at < a.t)) return;
    const b = list[1] ?? a;
    const span = b.t - a.t;
    const k = span > 0 ? clamp((at - a.t) / span, 0, 1.9) : 0;
    const k1 = Math.min(1, k);
    const p = a.p;
    const q = b.p;
    const cur = k1 >= 1 ? q : p;
    const jump = Math.hypot(q.x - p.x, q.z - p.z) > 4;
    if (!m.pose) {
      m.pose = { ...cur, aim: cur.aim.clone() };
      m.ghost.show(true);
    }
    const s = m.pose;
    s.x = jump ? cur.x : lerp(p.x, q.x, k);
    s.z = jump ? cur.z : lerp(p.z, q.z, k);
    s.lift = lerp(p.lift, q.lift, k1);
    s.cam = p.cam + Math.atan2(Math.sin(q.cam - p.cam), Math.cos(q.cam - p.cam)) * k1;
    s.aim.lerpVectors(p.aim, q.aim, k1);
    s.down = cur.down;
    s.busy = cur.busy;
    s.hp = cur.hp;
    s.charge = cur.charge > 0 ? lerp(p.charge, Math.max(p.charge, q.charge), k1) : 0;
    s.draw = cur.draw > 0 ? lerp(p.draw, Math.max(p.draw, q.draw), k1) : 0;
    s.level = cur.level;
    s.power = cur.power;
    s.boost = cur.boost;
    s.charges = cur.charges;
    s.help = cur.help;
    s.pace = cur.pace;
    m.kills = (k1 >= 1 ? b : a).kills;
  }

  // ------------------------------------------------------------ Ein Bild
  /** Am Anfang jedes Bildes: nachspielen, was die anderen inzwischen getan haben */
  frame(dt: number): void {
    const { game } = this;
    const now = performance.now();
    const at = this.time.step(now, dt * 1000);
    for (const m of this.mates.values()) {
      const t = m.time === this.time ? at : m.time.step(now, dt * 1000);
      if (Number.isFinite(t)) this.interpolate(m, t);
      while (m.events.length && m.events[0].t <= t) this.guard(m.events.shift()!.run);
    }
    this.refresh();
    while (this.inbox.length && this.inbox[0].t <= at) {
      this.guard(this.inbox.shift()!.run);
      if (this.ended) return;
    }

    // ---- die Kartenauswahl schützt, aber nicht für immer
    if (CARDS.has(game.state)) {
      this.cardT += dt;
      if (this.cardT < CARD_GRACE) game.player.invuln = Math.max(game.player.invuln, 0.35);
    } else this.cardT = 0;

    // ---- am Boden: Hilft jemand?
    if (game.player.dead && game.state !== 'dead') {
      const p = game.player.pos;
      let near = 0;
      for (const h of this.heroes) if (Math.hypot(h.pos.x - p.x, h.pos.z - p.z) < HELP_RANGE) near++;
      this.help = clamp(this.help + (near ? (dt / HELP_TIME) * (1 + (near - 1) * 0.6) : -dt / 5), 0, 1);
      if (this.help >= 1) this.rise(0.45);
    } else this.help = 0;

    if (this.isHost && game.state !== 'dead') {
      // steht niemand mehr, ist die Runde vorbei
      this.wipeT = this.heroes.length ? 0 : this.wipeT + dt;
      if (this.wipeT > 1.1) {
        this.tell('over');
        this.flush(true);
        game.onPlayerDeath(true);
      }
    }
    this.hud.update(dt);
  }

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      // eine kaputte Meldung darf die Runde nicht anhalten
      console.warn('Koop-Meldung übersprungen', err);
    }
  }

  onDown(): void {
    this.help = 0;
    this.refresh();
  }

  rise(ratio: number): void {
    if (!this.game.player.dead || this.game.state === 'dead') return;
    this.help = 0;
    this.game.standUp(ratio);
    this.refresh();
  }

  /** Gastgeber: Wählt noch jemand? Dann wartet die nächste Welle, aber nicht ewig. */
  hold(dt: number): boolean {
    const waiting = CARDS.has(this.game.state) || [...this.mates.values()].some((m) => m.pose?.busy && !m.pose.down);
    if (!waiting) this.holdT = 0;
    if (!waiting || this.holdT > HOLD_MAX) return false;
    this.holdT += dt;
    return true;
  }

  // ------------------------------------------------------------ Senden
  /** Am Ende jedes Bildes: hinaus damit */
  flush(now = false): void {
    if (this.ended) return;
    const t = performance.now();
    if (!this.mates.size) {
      // allein im Raum: nichts ansammeln
      this.out.reset();
      this.rec.count = 0;
      this.events.length = 0;
      for (const e of this.fresh) if (!e.dead) this.told.add(e.id);
      this.fresh.length = 0;
      return;
    }
    this.sendHero(t);
    if (this.isHost) this.sendWorld(t, now);
    else if (now || t - this.sentHost > 28) this.sendToHost(t);
  }

  private sendHero(t: number): void {
    const { game, room } = this;
    const p = game.player;
    const { run } = game.supers;
    if (run !== this.lastRun) {
      this.lastRun = run;
      if (run) this.say('super', run.def.id, game.supers.rank, game.aimDir);
    }
    if (--this.gearT <= 0) {
      this.gearT = 12;
      const key = `${game.hero.id}|${p.inventory}|${p.meleeIdx}|${p.rangedIdx}|${p.forge.version}|${Object.values(p.stats)}`;
      if (key !== this.gearKey) {
        this.gearKey = key;
        this.say('gear', game.hero.id, p.inventory, p.meleeIdx, p.rangedIdx, p.inventory.map((id) => [id, p.forge.list(id)]), p.stats);
      }
    }
    if (this.events.length) {
      const w = scratch.reset();
      w.value(this.events);
      room.send(Kind.HeroEvents, w.done());
      this.events = [];
    }
    if (t - this.sentHero < 31) return;
    this.sentHero = t;
    const g = p.heroGauge;
    const w = scratch.reset();
    w.u32(t);
    w.i16(p.pos.x * 100);
    w.i16(p.pos.z * 100);
    w.i16(p.lift * 100);
    w.angle(game.cameraYaw);
    w.i16(game.aimPoint.x * 50);
    w.i16(game.aimPoint.y * 50);
    w.i16(game.aimPoint.z * 50);
    w.u8((run ? Flag.Super : 0) | (p.dead ? Flag.Down : 0) | (CARDS.has(game.state) ? Flag.Busy : 0) | (g.boost ? Flag.Boost : 0) | (game.state === 'paused' || document.hidden ? Flag.Away : 0));
    w.u8(Math.ceil(clamp(p.hp / p.stats.maxHp, 0, 1) * 255));
    w.u8(p.swordCharge * 255);
    w.u8(p.bowDrawing ? Math.max(1, p.bowCharge * 255) : 0);
    w.u8(Math.min(255, p.level));
    w.u8(clamp(g.power, 0, 1) * 255);
    w.u8(g.charges);
    w.u8(this.help * 255);
    w.u8(game.huntPace * 100);
    w.u16(game.kills);
    room.send(Kind.HeroState, w.done(), true);
  }

  private sendWorld(t: number, now: boolean): void {
    const { game, room } = this;
    if (now || t - this.sentWorld >= 32) {
      this.sentWorld = t;
      if (this.fresh.length) {
        const w = scratch.reset();
        w.u32(t);
        for (const e of this.fresh) {
          if (!e.dead) this.told.add(e.id);
          w.u8(Entry.Op);
          w.value(this.pack(this.spec(e)));
        }
        this.fresh.length = 0;
        room.send(Kind.WorldEvents, w.done());
      }
      this.missing();
      if (this.out.at > 0) {
        const body = this.out.done();
        const b = new Uint8Array(body.length + 4);
        new DataView(b.buffer).setUint32(0, t >>> 0);
        b.set(body, 4);
        room.send(Kind.WorldEvents, b);
        this.out.reset();
        this.rec.count = 0;
      }
    }
    if (t - this.sentState < 48) return;
    this.sentState = t;
    const w = scratch;
    const info = game.waveInfo;
    const head = (): void => {
      w.reset().u32(t);
      w.u8(info.state);
      w.u16(info.remaining);
      w.u16(info.pause * 100);
    };
    head();
    for (const e of game.enemies.list) {
      if (e.dead || !this.told.has(e.id)) continue;
      const target = e.prey === game.player ? this.me : (this.mateOf(e.prey)?.member.id ?? this.me);
      writeEnemy(w, e, target);
      if (w.at < 1040) continue;
      room.send(Kind.WorldState, w.done(), true);
      head();
    }
    room.send(Kind.WorldState, w.done(), true);
  }

  /** Manche verschwinden, ohne zu fallen (Zecken platzen, der Wichtel flieht) – auch das sollen die Gäste wissen */
  private missing(): void {
    if (!this.told.size) return;
    const alive = new Set<number>();
    for (const e of this.game.enemies.list) if (!e.dead) alive.add(e.id);
    for (const id of this.told) {
      if (alive.has(id)) continue;
      this.told.delete(id);
      this.tell('gone', new EnemyRef(id));
    }
  }

  private sendToHost(t: number): void {
    this.sentHost = t;
    const w = this.toHost;
    for (const [id, set] of this.statuses) {
      for (const [what, [a, b, c]] of set) {
        w.u8(Entry.Op);
        w.value(['status', new EnemyRef(id), STATUS.indexOf(what), a, b, c]);
      }
    }
    this.statuses.clear();
    if (!w.at) return;
    this.room.send(Kind.ToHost, w.done());
    w.reset();
  }

  // ------------------------------------------------------------ Empfangen
  receive(kind: Kind, from: number, body: Uint8Array): void {
    if (this.ended) return;
    this.guard(() => {
      const r = new Reader(body);
      if (kind === Kind.HeroState) this.readHero(from, r);
      else if (kind === Kind.HeroEvents) this.readEvents(from, r);
      else if (this.isHost) {
        if (kind === Kind.ToHost) this.readGuest(from, r);
      } else if (kind === Kind.WorldState) this.readWorld(r);
      else if (kind === Kind.WorldEvents) this.readOps(r);
    });
  }

  private readHero(from: number, r: Reader): void {
    const m = this.mates.get(from);
    if (!m) return;
    const t = r.u32();
    m.time.heard(t);
    const last = m.poses[m.poses.length - 1];
    if (last && t <= last.t) return;
    const x = r.i16() / 100;
    const z = r.i16() / 100;
    const lift = r.i16() / 100;
    const cam = r.angle();
    const aim = new THREE.Vector3(r.i16() / 50, r.i16() / 50, r.i16() / 50);
    const f = r.u8();
    const p: HeroPose = {
      x,
      z,
      lift,
      cam,
      aim,
      down: !!(f & Flag.Down),
      busy: !!(f & Flag.Busy),
      boost: !!(f & Flag.Boost),
      hp: r.u8() / 255,
      charge: r.u8() / 255,
      draw: r.u8() / 255,
      level: r.u8(),
      power: r.u8() / 255,
      charges: r.u8(),
      help: r.u8() / 255,
      pace: clamp(r.u8() / 100, 0.1, 1),
    };
    m.away = !!(f & Flag.Away);
    m.poses.push({ t, p, kills: r.u16() });
    if (m.poses.length > 30) m.poses.shift();
  }

  private readEvents(from: number, r: Reader): void {
    const m = this.mates.get(from);
    const list = r.value();
    if (!m || !Array.isArray(list)) return;
    for (const ev of list) {
      if (!Array.isArray(ev)) continue;
      const t = num(ev[0]);
      m.time.heard(t);
      m.events.push({ t, run: () => this.playHero(m, ev) });
    }
    if (m.events.length > 200) m.events.splice(0, m.events.length - 200);
  }

  private playHero(m: Mate, ev: unknown[]): void {
    const { ghost } = m;
    switch (ev[1]) {
      case 'act':
        ghost.act(String(ev[2]) as HeroAct, num(ev[3]), num(ev[4]));
        break;
      case 'gear': {
        const g = readGear(ev);
        if (g) ghost.arm(g);
        break;
      }
      case 'super': {
        const def = SUPERS.find((s) => s.id === ev[2]);
        if (!def || !m.pose) break;
        this.mirror(m, () => ghost.cast(def.id as SuperKind, clamp(Math.round(num(ev[3], 1)), 1, 3), vec(ev[4])));
        this.hud.toast(`${m.member.name} entfesselt ${def.name}`, m.color);
        break;
      }
      case 'ability':
        this.mirror(m, () => ghost.ability(num(ev[2]), !!ev[3], num(ev[4])));
        break;
      case 'trial': {
        const kind = String(ev[2]);
        if (kind === 'obelisk' || kind === 'glocke') this.game.landmarks.joinTrial(kind, vec(ev[3]));
        break;
      }
    }
  }

  // ---- Gastgeber liest Gast
  private readGuest(from: number, r: Reader): void {
    const { game } = this;
    const find = (id: number): Enemy | null => {
      const e = game.enemies.list.find((x) => x.id === id);
      return e && !e.dead ? e : null;
    };
    while (r.left > 0) {
      if (r.u8() === Entry.Fx) {
        const e = find(r.u32());
        const amount = clamp(num(r.f32()), 0, 1e6);
        const dx = r.i16() / 10000;
        const dz = r.i16() / 10000;
        const knock = r.i16() / 100;
        const f = r.u8();
        const launch = r.u8() / 10;
        if (!e) continue;
        const opts: HitOpts = { heavy: !!(f & 8), soft: !!(f & 16), bonded: !!(f & 32), launch: launch || undefined, hideNumber: true };
        this.credited(from, () => this.rec.during(Tape.Mute, () => game.damageEnemy(e, amount, !!(f & 4), dx, dz, knock, SOURCES[f & 3], opts), e.pos));
        continue;
      }
      const o = r.value();
      if (!Array.isArray(o)) return;
      const e = o[1] instanceof EnemyRef ? find(o[1].id) : null;
      switch (o[0]) {
        case 'status':
          if (e) this.credited(from, () => this.afflict(e, STATUS[num(o[2])], num(o[3]), num(o[4]), num(o[5])));
          break;
        case 'bled':
          if (e) this.loud(() => game.bosses.elites.onPlayerHurt(e), e.pos);
          break;
        case 'realm':
          game.realm.remote(String(o[1]), num(o[2]), num(o[3]));
          break;
        case 'curse':
          game.landmarks.joinCurse(vec(o[1]), null);
          break;
        case 'enter':
          this.welcome(from);
          break;
      }
    }
  }

  private afflict(e: Enemy, what: Status, a: number, b: number, c: number): void {
    if (e.shielded && what !== 'burn') return;
    if (what === 'slow') e.applySlow(clamp(a, 0, 0.95), clamp(b, 0, 12));
    else if (what === 'stun') e.applyStun(clamp(a, 0, 6));
    else if (what === 'burn') e.applyBurn(clamp(a, 0, 1e5), clamp(b, 0, 15));
    else if (what === 'pull') e.pull(a, b, clamp(c, 0, 80));
    else if (what === 'shove') e.shove(clamp(a, -60, 60), clamp(b, -60, 60));
    else if (what === 'drag') e.drag(clamp(a, -4, 4), clamp(b, -4, 4));
    else if (what === 'lift') e.lift(clamp(a, 0, 16));
  }

  /** Gastgeber: einen Nachzügler auf den Stand der Dinge bringen */
  private welcome(id: number): void {
    const { game } = this;
    const w = new Writer();
    w.u32(performance.now());
    const op = (...o: Op): void => {
      w.u8(Entry.Op);
      w.value(this.pack(o));
    };
    let level = game.player.level;
    let n = 1;
    for (const m of this.mates.values()) {
      if (m.member.id === id || !m.pose) continue;
      level += m.pose.level;
      n++;
    }
    op('enter', Math.round(level / n), this.centre);
    if (game.wave > 0) op('wave', game.wave, game.standing);
    for (const e of game.enemies.list) if (!e.dead && this.told.has(e.id)) op(...this.spec(e));
    for (const b of game.bosses.stage) op('boss', b.e, b.id, b.name);
    this.room.send(Kind.WorldEvents, w.done(), false, id);
  }

  // ---- Gast liest Gastgeber
  /** Nach Spielzeit einsortieren; schnelle Pakete dürfen sichere überholen */
  private later(t: number, run: () => void): void {
    let i = this.inbox.length;
    while (i > 0 && this.inbox[i - 1].t > t) i--;
    this.inbox.splice(i, 0, { t, run });
  }

  private readWorld(r: Reader): void {
    const t = r.u32();
    this.time.heard(t);
    const state = r.u8();
    const remaining = r.u16();
    const pause = r.u16() / 100;
    this.later(t, () => this.game.syncWave(state, remaining, pause));
    readEnemies(r, t, this.puppets);
  }

  private readOps(r: Reader): void {
    const t = r.u32();
    this.time.heard(t);
    while (r.left > 0) {
      if (r.u8() === Entry.Fx) {
        const fx = Recorder.read(r);
        this.later(t, () => this.rec.play(fx, (id) => this.puppets.get(id)?.e ?? undefined));
        continue;
      }
      const o = r.value();
      if (!Array.isArray(o)) return;
      this.arrive(t, o);
    }
  }

  /** Eine Meldung ist da; das meiste geschieht zur Abspielzeit, manches sofort */
  private arrive(t: number, o: unknown[]): void {
    const id = o[1] instanceof EnemyRef ? o[1].id : 0;
    if (o[0] === 'spawn') {
      const s = this.readSpec(o);
      if (!s || this.puppets.has(id)) return;
      const p = new Puppet(id, s.type);
      this.puppets.set(id, p);
      this.specs.set(id, s);
      this.later(t, () => {
        if (!p.over && !p.e) this.embody(p, s);
      });
      return;
    }
    if (o[0] === 'kill') {
      const p = this.puppets.get(id);
      // schon im Voraus gefallen: Jetzt ist es amtlich, also gleich die Beute
      if (p?.fallenAt && p.e?.dead && !p.over) {
        this.confirm(p, num(o[2]));
        return;
      }
    }
    this.later(t, () => this.play(o, id));
  }

  /** Der Gastgeber bestätigt den Fall */
  private confirm(p: Puppet, by: number): void {
    const e = p.e!;
    p.over = true;
    // Körper, die im Tod vergehen, bleiben nicht liegen
    if (FADING.has(e.type)) {
      e.group.visible = false;
      e.corpseLife = 0.02;
    }
    this.reward(e, by, by === this.me);
  }

  private play(o: unknown[], id: number): void {
    const { game } = this;
    const puppet = this.puppets.get(id);
    const e = puppet?.e ?? null;
    switch (o[0]) {
      case 'kill':
        if (!puppet || !e || puppet.over) return;
        if (!e.dead) e.die(game, num(o[3]), num(o[4]), !!o[5], !!o[6]);
        this.confirm(puppet, num(o[2]));
        break;
      case 'gone':
        if (!puppet) return;
        puppet.over = true;
        if (!e) this.forget(id);
        else if (!e.dead) {
          game.bosses.hazards.clearOwner(e);
          e.vanish();
        }
        break;
      case 'boss':
        if (e && isBoss(String(o[2]))) game.bosses.track(e, String(o[2]) as BossId, String(o[3]).slice(0, 60));
        break;
      case 'haz':
        this.hazard(String(o[1]) as HazardOp, o[2] as Record<string, unknown>);
        break;
      case 'clear':
        if (e) game.bosses.hazards.clearOwner(e);
        break;
      case 'hurt':
        this.hurt(o);
        break;
      case 'tick':
        this.tick(o);
        break;
      case 'wave':
        if (o[2] && typeof o[2] === 'object') game.openWave(num(o[1], 1), readPlan(o[2]));
        break;
      case 'cleared':
        game.waveCleared();
        break;
      case 'star':
        game.landmarks.dropStar(vec(o[1]));
        break;
      case 'curse':
        game.landmarks.joinCurse(vec(o[1]), Array.isArray(o[2]) ? o[2].map((x) => num(x)) : []);
        break;
      case 'realm':
        game.realm.remote(String(o[1]), num(o[2]), num(o[3]));
        break;
      case 'event':
        game.realm.startEvent(num(o[1]));
        break;
      case 'pillar':
        if (e?.mem.arena) this.rec.during(Tape.Mute, () => addPillar(game, e, num(o[2]), num(o[3]), num(o[4]), num(o[5]), num(o[6])));
        break;
      case 'crumble':
        if (e?.mem.arena) this.rec.during(Tape.Mute, () => dropPillar(game, e, num(o[2]), num(o[3]), num(o[4])));
        break;
      case 'enter':
        this.enter(num(o[1], 1), vec(o[2]));
        break;
      case 'over':
        if (o[1]) this.hud.verdict('Runde beendet', 'Der Gastgeber hat Schluss gemacht');
        game.onPlayerDeath(true);
        break;
    }
  }

  /** Nachzügler: zu den anderen, auf ihre Stufe */
  private enter(level: number, at: THREE.Vector3): void {
    const { game } = this;
    const to = game.world.findSpawnPoint(at.x, at.z, 2, 4);
    game.player.teleport(to, Math.PI);
    game.player.catchUp(clamp(Math.round(level), 1, 200), (l) => game.levelReward(l));
    game.player.hp = game.player.stats.maxHp;
    game.player.invuln = 3;
    this.quiet(() => {
      const color = new THREE.Color(TEAM_COLORS[this.me]).getHex();
      game.effects.beam(to, color, 0.9, 9, 0.9);
      game.effects.ring(to, color, 0.5, 6, 0.7, 1, true);
    });
  }

  /** Brandschaden meines Feuers beim Gastgeber */
  private tick(o: unknown[]): void {
    if (o[1] !== this.me || !(o[2] instanceof EnemyRef)) return;
    const e = this.puppets.get(o[2].id)?.e;
    if (!e || e.dead) return;
    this.game.ui.spawnDamageText(new THREE.Vector3(e.pos.x, e.pos.y + e.height + 0.25, e.pos.z), String(Math.max(1, Math.round(num(o[3])))), 'dot', e.id);
  }

  /** Angriffsfläche des Gastgebers hier noch einmal anlegen – sie trifft nur den eigenen Helden */
  private hazard(op: HazardOp, s: Record<string, unknown>): void {
    if (!s || typeof s !== 'object') return;
    const spec: Record<string, unknown> = {};
    for (const k of Object.keys(s)) {
      const v = s[k];
      if (v === undefined) continue;
      if (!(v instanceof EnemyRef)) {
        spec[k] = v;
        continue;
      }
      const e = this.puppets.get(v.id)?.e;
      // der Besitzer ist hier schon fort: Dann kommt auch der Angriff nicht mehr
      if (!e) return;
      // hing es an einem Gegner, dann auch hier an seinem Abbild
      spec[k] = k === 'owner' ? e : e.pos;
    }
    spec.owner ??= null;
    const owner = spec.owner as Enemy | null;
    const hz = this.game.bosses.hazards;
    if (op === 'circle') hz.circle(spec as unknown as CircleSpec);
    else if (op === 'wave') hz.wave(spec as unknown as WaveSpec);
    else if (op === 'beam') hz.beam(spec as unknown as BeamSpec);
    else if (op === 'pool') hz.pool(spec as unknown as Parameters<typeof hz.pool>[0]);
    else if (op === 'fall') hz.fall(spec as unknown as FallSpec);
    else if (op === 'pull') {
      if (owner) hz.pull(spec as unknown as PullSpec);
    } else if (op === 'line') {
      const till = performance.now() + num(spec.aimFor) * 1000;
      const aim = owner && spec.aimFor ? () => (performance.now() < till && !owner.dead ? { x: owner.pos.x, z: owner.pos.z, yaw: owner.group.rotation.y } : null) : undefined;
      hz.line({ ...(spec as unknown as LineSpec), aim });
    }
  }
}

const scratch = new Writer();

function readPlan(v: object): WavePlan {
  const o = v as Record<string, unknown>;
  const rows = (x: unknown): unknown[][] => (Array.isArray(x) ? x.filter(Array.isArray).slice(0, 40) : []);
  return {
    nodes: rows(o.nodes).map((r) => [String(r[0]), vec(r[1]), num(r[2])]),
    places: rows(o.places).map((r) => [String(r[0]), vec(r[1])]),
  };
}

/** Ausrüstung eines Mitspielers – nur was dieses Spiel auch kennt */
function readGear(ev: unknown[]): Gear | null {
  const hero = HEROES.find((h) => h.id === ev[2])?.id as HeroId | undefined;
  const inventory = Array.isArray(ev[3]) ? ev[3].filter((id) => WEAPONS.some((w) => w.id === id)).map(String) : [];
  const melee = num(ev[4]);
  const ranged = num(ev[5]);
  const cat = (i: number) => WEAPONS.find((w) => w.id === inventory[i])?.cat;
  if (!hero || cat(melee) !== 'melee' || cat(ranged) !== 'ranged') return null;
  const mods: [string, ModId[]][] = [];
  for (const row of Array.isArray(ev[6]) ? ev[6] : []) {
    if (Array.isArray(row) && Array.isArray(row[1])) mods.push([String(row[0]), row[1].filter((m) => MODS.some((x) => x.id === m)) as ModId[]]);
  }
  const stats = { ...BASE_STATS } as unknown as Record<string, number>;
  const given = (ev[7] ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(BASE_STATS)) stats[k] = clamp(num(given[k], stats[k]), -1000, 1e5);
  return { hero, inventory, melee, ranged, mods, stats: stats as unknown as PlayerStats };
}
