import type * as THREE from 'three';
import type { Brain } from '../boss/common';
import type { Enemy, EnemyType } from '../enemies';
import type { Game } from '../game';
import { clamp, damp, lerp, TAU } from '../math';
import { Reader, type Writer } from './codec';

/**
 * Gegner bei den Gästen sind Puppen: Der Gastgeber denkt und rechnet, die
 * Gäste zeigen seine Stände weich ineinander geblendet. Eigene Treffer spürt
 * man trotzdem sofort – Zucken, Rückstoß und Taumeln laufen vorab und gehen
 * unmerklich in das über, was der Gastgeber meldet.
 */

const enum F {
  Air = 1,
  Down = 2,
  Stagger = 4,
  Burrowed = 8,
  Dormant = 16,
  Shielded = 32,
  Slow = 64,
  Stun = 128,
  Burn = 256,
  Buff = 512,
  Action = 1024,
  Strike = 2048,
  Poise = 4096,
  Lift = 8192,
  Mem = 16384,
  More = 32768,
}

const enum M {
  Scale = 1,
  Taken = 2,
  Glow = 4,
  Shield = 8,
  Brain = 16,
}

const ACTIONS = ['none', 'windup', 'slam', 'volley', 'special'] as const;

/** Was das Verhalten eines Gegners für sein Aussehen braucht */
const MEMO: Partial<Record<EnemyType, string[]>> = {
  grunt: ['rushing', 'dazed'],
  runner: ['rushing'],
  brute: ['rushing', 'dazed'],
  tick: ['fuse'],
  mimic: ['revealT'],
  sniper: ['phase', 't', 'flashT', 'aim'],
  slime: ['squish'],
  chain: ['leader', 'enraged'],
  worm: ['state', 't'],
  drummer: ['hand', 'hitT', 'count'],
  eye: ['vortexT', 'gulpT'],
  shepherd: ['castT'],
  goblin: ['portal'],
  anker: ['warned'],
  boss: ['swing', 'toll', 'dome'],
};

interface Pose {
  t: number;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  target: number;
  flags: number;
  lift: number;
  action: number;
  actionT: number;
  scale: number;
  taken: number;
  glow: [number, number, number] | null;
  shieldYaw: number;
  shieldDown: boolean;
  fed: number;
  brain: { pose: string; k: number; phase: number } | null;
  memo: unknown[] | null;
}

// ------------------------------------------------------------ Schreiben
/** Hängt den Stand eines Gegners an. `target` = auf welchen Helden er es abgesehen hat. */
export function writeEnemy(w: Writer, e: Enemy, target: number): void {
  const m = e.mem;
  const lift = e.airY + e.hoverY;
  const keys = MEMO[e.type];
  const memo = !!keys && keys.some((k) => m[k] !== undefined && m[k] !== false && m[k] !== 0 && m[k] !== null);
  const scale = e.group.scale.x;
  const glow = !e.elite && e.type !== 'wraith' && e.baseGlow.r + e.baseGlow.g + e.baseGlow.b > 0.004;
  const brain = m.brain as Brain | undefined;
  const shield = e.elite && (e.elite.affixes.includes('bollwerk') || m.fed);
  const more = (Math.abs(scale - 1) > 0.004 ? M.Scale : 0) | (e.takenMul !== 1 ? M.Taken : 0) | (glow ? M.Glow : 0) | (shield ? M.Shield : 0) | (brain ? M.Brain : 0);
  const flags =
    (e.airborne ? F.Air : 0) |
    (e.downT > 0 ? F.Down : 0) |
    (e.staggerT > 0 ? F.Stagger : 0) |
    (e.burrowed ? F.Burrowed : 0) |
    (e.dormant ? F.Dormant : 0) |
    (e.shielded ? F.Shielded : 0) |
    (e.slowT > 0 ? F.Slow : 0) |
    (e.stunT > 0 ? F.Stun : 0) |
    (e.burnT > 0 ? F.Burn : 0) |
    (e.buffT > 0 ? F.Buff : 0) |
    (e.action !== 'none' ? F.Action : 0) |
    (e.strikeT > 0 ? F.Strike : 0) |
    (e.poise !== 'none' ? F.Poise : 0) |
    (Math.abs(lift) > 0.02 ? F.Lift : 0) |
    (memo ? F.Mem : 0) |
    (more ? F.More : 0);
  w.u32(e.id);
  w.i16(e.pos.x * 100);
  w.i16(e.pos.z * 100);
  w.u8(Math.round((((e.group.rotation.y / TAU) % 1) + 1) * 256) & 255);
  // Leben in 14 Bit, dazu der Angegriffene
  w.u16((Math.ceil(clamp(e.hp / e.maxHp, 0, 1) * 16383) << 2) | (target & 3));
  w.u16(flags);
  if (flags & F.Action) {
    w.u8(ACTIONS.indexOf(e.action));
    w.u8(e.actionT * 100);
  }
  if (flags & F.Lift) w.i16(lift * 100);
  if (flags & F.More) {
    w.u8(more);
    if (more & M.Scale) w.u16(scale * 1000);
    if (more & M.Taken) w.u8(e.takenMul * 50);
    if (more & M.Glow) {
      w.u8(e.baseGlow.r * 500);
      w.u8(e.baseGlow.g * 500);
      w.u8(e.baseGlow.b * 500);
    }
    if (more & M.Shield) {
      w.angle(e.elite!.shieldYaw);
      w.u8((e.elite!.shieldDown > 0 ? 128 : 0) | Math.min(100, (m.fed as number) ?? 0));
    }
    if (more & M.Brain) {
      w.value(brain!.pose);
      w.u8(clamp(brain!.k, 0, 1) * 255);
      w.u8(brain!.phase);
    }
  }
  if (flags & F.Mem) for (const k of keys!) w.value(m[k]);
}

function readPose(r: Reader, t: number, typeOf: (id: number) => EnemyType | undefined): { id: number; pose: Pose } | null {
  const id = r.u32();
  const x = r.i16() / 100;
  const z = r.i16() / 100;
  const yaw = (r.u8() / 256) * TAU;
  const h = r.u16();
  const flags = r.u16();
  const p: Pose = { t, x, z, yaw, hp: (h >> 2) / 16383, target: h & 3, flags, lift: 0, action: 0, actionT: 0, scale: 1, taken: 1, glow: null, shieldYaw: 0, shieldDown: false, fed: 0, brain: null, memo: null };
  if (flags & F.Action) {
    p.action = r.u8();
    p.actionT = r.u8() / 100;
  }
  if (flags & F.Lift) p.lift = r.i16() / 100;
  if (flags & F.More) {
    const more = r.u8();
    if (more & M.Scale) p.scale = r.u16() / 1000;
    if (more & M.Taken) p.taken = r.u8() / 50;
    if (more & M.Glow) p.glow = [r.u8() / 500, r.u8() / 500, r.u8() / 500];
    if (more & M.Shield) {
      p.shieldYaw = r.angle();
      const b = r.u8();
      p.shieldDown = b > 127;
      p.fed = b & 127;
    }
    if (more & M.Brain) p.brain = { pose: String(r.value()), k: r.u8() / 255, phase: r.u8() };
  }
  if (flags & F.Mem) {
    // ohne Art keine Länge: den Rest dieses Pakets verwerfen
    const keys = MEMO[typeOf(id) ?? 'wraith'];
    if (!keys) return null;
    p.memo = keys.map(() => r.value());
  }
  return { id, pose: p };
}

// ------------------------------------------------------------ Lesen und Zeigen
/** Was dem Gast ein Treffer sofort an Bewegung einbringt */
interface Push {
  vx: number;
  vz: number;
  at: number;
}

const GRAVITY = 26;

export class Puppet {
  e: Enemy | null = null;
  readonly type: EnemyType;
  private poses: Pose[] = [];
  private pushes: Push[] = [];
  private pending: { at: number; dmg: number }[] = [];
  private airV = 0;
  private airAt = -1e9;
  private staggerTill = 0;
  private stunTill = 0;
  private slowTill = 0;
  private burnTill = 0;
  private struck = false;
  /** im Voraus gefallen (ms), wartet auf die Bestätigung */
  fallenAt = 0;
  /** beim Gastgeber gefallen oder verschwunden */
  over = false;
  target = 0;

  constructor(
    readonly id: number,
    type: EnemyType,
  ) {
    this.type = type;
  }

  add(p: Pose): void {
    const last = this.poses[this.poses.length - 1];
    // Pakete dürfen sich überholen
    if (last && p.t <= last.t) return;
    this.poses.push(p);
    if (this.poses.length > 30) this.poses.shift();
  }

  get newest(): number {
    return this.poses[this.poses.length - 1]?.t ?? -Infinity;
  }

  // ------------------------------------------------------------ eigene Treffer
  /** Spürbare Reaktion auf einen Treffer dieses Gastes, bevor der Gastgeber sie meldet */
  flinch(dmg: number, dirX: number, dirZ: number, knockback: number, flash: boolean, hit: { heavy?: boolean; crit?: boolean; launch?: number }, now: number): void {
    const e = this.e!;
    const boss = e.type === 'boss';
    this.pending.push({ at: now, dmg });
    e.hp = Math.max(0, e.hp - dmg);
    if (flash) {
      e.flash = 0.16;
      e.reactTo(dirX, dirZ, hit.heavy ? 1.3 : hit.crit ? 1 : 0.7);
      const armored = boss || e.poise === 'all' || (e.poise === 'light' && !hit.heavy) || (e.type === 'brute' && e.action === 'windup' && !hit.heavy);
      if (!armored) this.staggerTill = now + (hit.heavy ? 500 : 240) * (e.mass >= 3 ? 0.55 : 1);
    }
    const k = (1.3 / e.mass) * (boss ? 0.25 : 1) * knockback;
    if (k) this.shove(dirX * k, dirZ * k, now);
    if (hit.launch && !boss) this.launch(hit.launch / Math.sqrt(e.mass), now);
  }

  shove(vx: number, vz: number, now: number): void {
    const last = this.pushes[this.pushes.length - 1];
    // Sog wirkt Bild für Bild: dicht Aufeinanderfolgendes zählt als ein Stoß
    if (last && now - last.at < 45) {
      last.vx += vx;
      last.vz += vz;
      return;
    }
    if (this.pushes.length > 24) this.pushes.shift();
    this.pushes.push({ vx, vz, at: now });
  }

  launch(v: number, now: number): void {
    if (this.airHeight(now) > 0.05 && v < this.airV) return;
    this.airV = v;
    this.airAt = now;
  }

  hold(what: 'stun' | 'slow' | 'burn', ms: number, now: number): void {
    if (what === 'stun') this.stunTill = Math.max(this.stunTill, now + ms);
    else if (what === 'slow') this.slowTill = Math.max(this.slowTill, now + ms);
    else this.burnTill = Math.max(this.burnTill, now + ms);
  }

  private airHeight(now: number): number {
    const t = (now - this.airAt) / 1000;
    return t < 0 || t > 3 ? 0 : Math.max(0, this.airV * t - 0.5 * GRAVITY * t * t);
  }

  /**
   * Einmal je Bild. `at` ist die Abspielzeit des Gastgebers, `lag` die Zeit in
   * ms, bis ein eigener Treffer in dem auftaucht, was gerade gezeigt wird.
   * Ein Stand mit Zeit t kennt eigene Treffer bis `t + known` (eigene Uhr).
   */
  update(dt: number, realDt: number, game: Game, at: number, now: number, lag: number, known: number, heroAt: (id: number) => THREE.Vector3 | null): void {
    const e = this.e;
    if (!e) return;
    e.time += dt;
    if (e.shakeT > 0) {
      e.shakeT -= realDt;
      e.shakeClock += realDt;
    }
    if (e.dead) {
      e.updateCorpse(dt, game);
      return;
    }
    e.spawnT += dt;
    const sk = clamp(e.spawnT / 0.45, 0, 1);
    e.spawnK = 1 - Math.pow(1 - sk, 3);

    // ---- die beiden Stände um die Abspielzeit
    const list = this.poses;
    while (list.length > 2 && list[1].t <= at) list.shift();
    const a = list[0];
    if (!a) {
      e.applyHitPose(dt);
      return;
    }
    const b = list[1] ?? a;
    const span = b.t - a.t;
    const k = span > 0 ? clamp((at - a.t) / span, 0, 1.6) : 0;
    const k1 = Math.min(1, k);
    const jump = Math.hypot(b.x - a.x, b.z - a.z) > 5;
    const near = k1 < 0.5 ? a : b;
    let x = jump ? near.x : lerp(a.x, b.x, k);
    let z = jump ? near.z : lerp(a.z, b.z, k);
    const flags = k1 >= 1 ? b.flags : a.flags;
    const cur = k1 >= 1 ? b : a;
    this.target = cur.target;

    // ---- eigener Rückstoß, solange der Gastgeber ihn noch nicht zeigt
    for (let i = this.pushes.length - 1; i >= 0; i--) {
      const p = this.pushes[i];
      const t = (now - p.at) / 1000;
      const l = lag / 1000;
      if (t > l + 1) {
        this.pushes.splice(i, 1);
        continue;
      }
      const s = (1 - Math.exp(-9 * t) - (t > l ? 1 - Math.exp(-9 * (t - l)) : 0)) / 9;
      x += p.vx * s;
      z += p.vz * s;
    }
    e.pos.x = x;
    e.pos.z = z;
    if (this.pushes.length) game.world.resolve(e.pos, e.radius * 0.72);

    // ---- Zustand
    e.burrowed = !!(flags & F.Burrowed);
    e.dormant = !!(flags & F.Dormant);
    e.shielded = !!(flags & F.Shielded);
    e.slowT = flags & F.Slow || now < this.slowTill ? 0.2 : 0;
    if (e.slowT > 0 && e.slowAmt <= 0) e.slowAmt = 0.45;
    e.stunT = flags & F.Stun || now < this.stunTill ? 0.2 : 0;
    e.burnT = flags & F.Burn || now < this.burnTill ? 0.2 : 0;
    e.buffT = flags & F.Buff ? 0.2 : 0;
    e.staggerT = flags & F.Stagger || now < this.staggerTill ? 0.1 : 0;
    e.downT = flags & F.Down ? Math.max(e.downT, 0.28) : Math.max(0, e.downT - dt);
    e.poise = flags & F.Poise ? 'light' : 'none';
    e.takenMul = cur.taken;
    e.action = now < this.staggerTill && !(flags & F.Poise) ? 'none' : ACTIONS[cur.action] ?? 'none';
    e.actionT = a.action === b.action && k1 < 1 ? lerp(a.actionT, b.actionT, k1) : cur.actionT;
    const strike = !!(flags & F.Strike);
    if (strike && !this.struck) e.strikeT = 0.24;
    else if (e.strikeT > 0) e.strikeT -= dt;
    this.struck = strike;
    if (e.flash <= 0 || e.type === 'boss') {
      if (cur.glow) e.baseGlow.setRGB(...cur.glow);
      else if (!e.elite && e.type !== 'wraith') e.baseGlow.setRGB(0, 0, 0);
    }
    if (cur.scale !== 1 && !(e.elite && e.mem.fed)) e.group.scale.setScalar(cur.scale);

    // Leben: neuester Stand abzüglich eigener Treffer, die er noch nicht kennt
    const newest = list[list.length - 1];
    while (this.pending.length && this.pending[0].at < newest.t + known) this.pending.shift();
    let hp = newest.hp * e.maxHp;
    for (const p of this.pending) hp -= p.dmg;
    e.hp = Math.max(e.type === 'boss' ? 1 : 0.01, hp);

    // ---- Höhe
    const shown = jump ? near.lift : lerp(a.lift, b.lift, k1);
    const pred = this.airHeight(now);
    const lift = Math.max(shown, pred);
    e.airborne = !!(flags & F.Air) || pred > 0.02;
    e.airY = e.airborne ? lift : 0;
    e.hoverY = e.airborne ? 0 : lift;
    e.groundY = damp(e.groundY, game.world.heightAt(e.pos.x, e.pos.z), jump ? 200 : 14, dt);
    const hover = (e.type === 'shooter' ? 0.35 + Math.sin(e.time * 2.2) * 0.12 : 0) + e.hoverY;
    e.pos.y = e.groundY + hover + e.airY;

    // ---- Blick und Gedächtnis
    let dy = b.yaw - a.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    e.group.rotation.y = a.yaw + dy * k1;
    this.remember(e, a, b, k1);
    const hidden = e.burrowed || e.dormant;
    e.parts.visual.visible = !hidden;
    e.blob.visible = !hidden && e.type !== 'spiegelbild';

    e.updateTint(realDt);
    e.group.position.copy(e.pos);
    e.blob.position.y = (0.07 - e.airY - hover) / Math.max(0.01, e.group.scale.y);
    const hero = heroAt(this.target);
    const dist = hero ? Math.hypot(hero.x - e.pos.x, hero.z - e.pos.z) : 8;
    const pace = e.stunT > 0 ? 0.05 : e.slowT > 0 ? 0.6 : 1;
    const brain = e.mem.brain as Brain | undefined;
    if (brain) {
      brain.game = game;
      brain.dt = brain.worldDt = dt;
      brain.dist = dist;
    }
    if (!e.beh?.animate?.(e, dt * pace, dist)) e.animateBase(dt * pace, dist);
    e.beh?.show?.(e, dt, game);
    e.applyHitPose(dt);
  }

  /** Verhaltens-Gedächtnis übernehmen; Zeiten laufen zwischen den Ständen weiter */
  private remember(e: Enemy, a: Pose, b: Pose, k: number): void {
    const m = e.mem;
    const cur = k >= 1 ? b : a;
    const keys = MEMO[e.type];
    if (keys) {
      for (let i = 0; i < keys.length; i++) {
        const u = a.memo?.[i];
        const v = b.memo?.[i];
        const key = keys[i];
        if (typeof u === 'number' && typeof v === 'number' && Math.abs(u - v) < 0.4) m[key] = lerp(u, v, k);
        else if (key === 'aim') {
          const p = (k < 0.5 ? u : v) as THREE.Vector3 | undefined;
          if (p && typeof p === 'object' && 'isVector3' in p) (m.aim as THREE.Vector3).copy(p);
        } else m[key] = cur.memo?.[i];
      }
      if (e.type === 'chain' && m.enraged && !m.grown) {
        m.grown = true;
        e.radius *= 1.2;
        e.height *= 1.2;
      }
    }
    if (e.elite) {
      let d = b.shieldYaw - a.shieldYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      e.elite.shieldYaw = a.shieldYaw + d * k;
      // eben selbst zerschlagen: der Gastgeber weiß es gleich auch
      if (e.elite.shieldDown < 4.4) e.elite.shieldDown = cur.shieldDown ? 0.3 : 0;
      if (cur.fed) m.fed = cur.fed;
    }
    const brain = m.brain as Brain | undefined;
    if (brain && cur.brain) {
      brain.pose = cur.brain.pose;
      brain.phase = cur.brain.phase;
      brain.k = a.brain && b.brain && a.brain.pose === b.brain.pose && b.brain.k >= a.brain.k ? lerp(a.brain.k, b.brain.k, k) : cur.brain.k;
    }
  }
}

/** Verteilt ein Standpaket auf die Puppen */
export function readEnemies(r: Reader, t: number, puppets: Map<number, Puppet>): void {
  const typeOf = (id: number) => puppets.get(id)?.type;
  while (r.left > 0) {
    const got = readPose(r, t, typeOf);
    if (!got) return;
    puppets.get(got.id)?.add(got.pose);
  }
}
