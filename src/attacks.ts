import * as THREE from 'three';
import type { AICtx, Behaviour, Steer } from './enemyAI';
import type { Enemy, EnemyType } from './enemies';
import type { Game } from './game';
import { clamp } from './math';
import type { Player } from './player';

/**
 * Sonderangriffe der vier Grundgegner. Jeder Angriff ist ein kleines Drehbuch
 * (Generator): Warnfläche, Ausführung, Verschnaufpause. Damit es lesbar bleibt,
 * greifen nie zu viele gleichzeitig so an (siehe `castCap`).
 *
 *  Ghul    – Sprung: setzt dorthin, wo du hinläufst
 *  Imp     – Doppelstich: rast durch dich hindurch und wieder zurück
 *  Oger    – Beben mit Druckwelle, Felswurf oder Ansturm
 *  Kultist – Runenregen, und wer zu nah kommt, dem blinzelt er davon
 */

interface Cast {
  e: Enemy;
  game: Game;
  dt: number;
  c: AICtx;
  /** Blickrichtung, die das Drehbuch festhält (sonst zum Spieler) */
  face: number | undefined;
}

type Script = Generator<void, void, void>;

interface Move {
  /** Sekunden zwischen zwei Sonderangriffen */
  cd: number;
  /** passender Angriff für die Lage, sonst null */
  pick(k: Cast): Script | null;
  /** Unterbrechen schwere Treffer den Angriff? */
  poise: 'light' | 'all';
}

const STEER: Steer = { mx: 0, mz: 0, speed: 0, attack: false };

/** So viele Sonderangriffe dürfen gleichzeitig laufen */
export function castCap(wave: number): number {
  return Math.min(6, 1 + Math.floor(wave / 2));
}

function casting(game: Game): number {
  let n = 0;
  for (const e of game.enemies.list) if (!e.dead && e.mem.script) n++;
  return n;
}

function* wait(k: Cast, seconds: number): Script {
  for (let t = 0; t < seconds; t += k.dt) yield;
}

/** Wohin der Spieler läuft, `ahead` Sekunden voraus */
function lead(game: Game, ahead: number): { x: number; z: number } {
  const { pos, vel } = game.player;
  return { x: pos.x + vel.x * ahead, z: pos.z + vel.z * ahead };
}

function glint(k: Cast, color: number, size = 2): void {
  const { e, game } = k;
  game.effects.glint(e.pos.x, e.pos.y + e.height * 0.85, e.pos.z, color, size, 0.35);
}

/** Geradeaus stürmen; `hit` wird einmal ausgelöst, wenn er den Spieler streift */
function* rush(k: Cast, dirX: number, dirZ: number, length: number, seconds: number, damage: number): Generator<void, boolean, void> {
  const { e, game } = k;
  const speed = length / seconds;
  const struck = new Set<Player>();
  let ghost = 0;
  e.mem.rushing = true;
  e.noPush = true;
  k.face = Math.atan2(dirX, dirZ);
  for (let t = 0; t < seconds; t += k.dt) {
    const wantX = e.pos.x + dirX * speed * k.dt;
    const wantZ = e.pos.z + dirZ * speed * k.dt;
    e.pos.x = wantX;
    e.pos.z = wantZ;
    game.world.resolve(e.pos, e.radius * 0.72);
    ghost -= k.dt;
    if (ghost <= 0) {
      ghost = 0.05;
      game.effects.trail(_a.set(e.pos.x, e.pos.y + e.height * 0.45, e.pos.z), e.cfg.color);
      game.effects.dust(e.pos, 2, e.radius);
    }
    for (const h of game.heroes) {
      if (struck.has(h) || Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z) >= e.radius + 0.8) continue;
      struck.add(h);
      h.takeDamage(damage, game, e);
    }
    // gegen ein Hindernis gelaufen
    if (Math.hypot(e.pos.x - wantX, e.pos.z - wantZ) > speed * k.dt * 0.6) {
      e.mem.rushing = false;
      e.noPush = false;
      return true;
    }
    yield;
  }
  e.mem.rushing = false;
  e.noPush = false;
  return false;
}

const _a = new THREE.Vector3();

// ================================================================ Ghul
function* leap(k: Cast): Script {
  const { e, game } = k;
  const aim = lead(game, 0.45);
  const WIND = 0.5;
  const AIR = 0.45;
  game.bosses.hazards.circle({ owner: e, x: aim.x, z: aim.z, r: 2.3, delay: WIND + AIR, color: 0xff4a2a, damage: e.damage * 1.35 });
  glint(k, 0xff4a2a);
  k.face = Math.atan2(aim.x - e.pos.x, aim.z - e.pos.z);
  e.action = 'slam';
  yield* wait(k, WIND);
  const sx = e.pos.x;
  const sz = e.pos.z;
  game.audio.enemySwing();
  game.effects.dust(e.pos, 6, e.radius);
  for (let t = 0; t < AIR; t += k.dt) {
    const q = clamp((t + k.dt) / AIR, 0, 1);
    e.pos.x = sx + (aim.x - sx) * q;
    e.pos.z = sz + (aim.z - sz) * q;
    e.hoverY = Math.sin(q * Math.PI) * 2.8;
    yield;
  }
  e.hoverY = 0;
  e.action = 'none';
  e.strikeT = 0.24;
  game.effects.dust(e.pos, 10, 1.6);
  game.effects.ring(e.pos, 0xff6a3a, 0.4, 2.6, 0.3, 0.7);
  // Landepause: hier ist er leichte Beute
  yield* wait(k, 0.5);
}

// ================================================================= Imp
function* stabs(k: Cast): Script {
  const { e, game } = k;
  const times = game.wave >= 4 ? 2 : 1;
  for (let i = 0; i < times; i++) {
    const p = game.player.pos;
    const dx = p.x - e.pos.x;
    const dz = p.z - e.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(dx, dz);
    const length = clamp(d + 4.5, 6, 15);
    const warn = i === 0 ? 0.55 : 0.36;
    game.bosses.hazards.line({ owner: e, x: e.pos.x, z: e.pos.z, yaw, length, width: 1.3, delay: warn, color: 0xff7a3a, damage: 0 });
    glint(k, 0xff8a4a, 1.6);
    k.face = yaw;
    yield* wait(k, warn);
    game.audio.dash();
    e.strikeT = 0.24;
    yield* rush(k, dx / d, dz / d, length, 0.27, e.damage * 1.25);
    yield* wait(k, 0.12);
  }
  yield* wait(k, 0.35);
}

// ================================================================= Oger
function* quake(k: Cast): Script {
  const { e, game } = k;
  const hz = game.bosses.hazards;
  const x = e.pos.x;
  const z = e.pos.z;
  const ring = (delay: number) =>
    hz.circle({
      owner: e,
      x,
      z,
      r: 3.6,
      delay,
      color: 0xff6a2a,
      damage: e.damage * 1.35,
      onImpact: (g) => {
        g.effects.explosion(_a.set(x, g.world.heightAt(x, z), z), 3.8, 0xff6a2a, 'earth');
        g.audio.bossSlam();
        g.shake(0.4);
        hz.wave({ owner: null, x, z, from: 3.4, to: 14, speed: 9, color: 0xff8a3a, damage: e.damage * 0.9 });
      },
    });
  ring(0.9);
  e.action = 'slam';
  k.face = e.group.rotation.y;
  glint(k, 0xff6a2a, 3);
  yield* wait(k, 0.92);
  e.action = 'none';
  e.strikeT = 0.24;
  // ab Welle 8 ein zweites Beben hinterher
  if (game.wave >= 8) {
    e.action = 'slam';
    ring(0.6);
    yield* wait(k, 0.62);
    e.action = 'none';
    e.strikeT = 0.24;
  }
  yield* wait(k, 0.8);
}

function* boulders(k: Cast): Script {
  const { e, game } = k;
  const n = game.wave >= 6 ? 3 : game.wave >= 3 ? 2 : 1;
  e.action = 'slam';
  glint(k, 0xd8a070, 2.6);
  for (let i = 0; i < n; i++) {
    const at = lead(game, i * 0.55);
    const y = game.world.heightAt(at.x, at.z);
    const delay = 1.05;
    game.bosses.hazards.fall({ owner: e, kind: 'boulder', x: at.x, y, z: at.z, dur: delay, height: 18, scale: 0.75, spin: 5 });
    game.bosses.hazards.circle({
      owner: e,
      x: at.x,
      z: at.z,
      r: 2.5,
      delay,
      color: 0xd87a3a,
      damage: e.damage * 1.15,
      onImpact: (g) => {
        g.effects.explosion(_a.set(at.x, y, at.z), 2.6, 0xb08a60, 'earth');
        g.audio.explosion(0.6);
        g.shake(0.2);
      },
    });
    yield* wait(k, 0.34);
  }
  e.action = 'none';
  e.strikeT = 0.24;
  yield* wait(k, 0.9);
}

function* charge(k: Cast): Script {
  const { e, game } = k;
  const p = game.player.pos;
  const dx = p.x - e.pos.x;
  const dz = p.z - e.pos.z;
  const d = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(dx, dz);
  game.bosses.hazards.line({ owner: e, x: e.pos.x, z: e.pos.z, yaw, length: 18, width: 2.6, delay: 0.85, color: 0xff3a2a, damage: 0 });
  k.face = yaw;
  e.action = 'slam';
  glint(k, 0xff3a2a, 3);
  game.audio.warn();
  yield* wait(k, 0.85);
  e.action = 'none';
  const crashed = yield* rush(k, dx / d, dz / d, 18, 0.85, e.damage * 1.6);
  if (crashed) {
    // Kopf voran in den Fels: betäubt
    game.effects.explosion(e.pos, 2.4, 0xb08a60, 'earth');
    game.audio.bossSlam();
    game.shake(0.45);
    e.mem.dazed = true;
    e.takenMul = 1.5;
    yield* wait(k, 1.6);
    e.takenMul = 1;
    e.mem.dazed = false;
  } else yield* wait(k, 0.7);
}

// ============================================================== Kultist
function* runeRain(k: Cast): Script {
  const { e, game } = k;
  const n = game.wave >= 7 ? 5 : 3;
  e.action = 'slam';
  glint(k, 0x7fe8ff, 2.4);
  game.audio.chant();
  for (let i = 0; i < n; i++) {
    const at = lead(game, i % 2 ? 0.7 : 0.1);
    game.bosses.hazards.circle({
      owner: e,
      x: at.x,
      z: at.z,
      r: 2.1,
      delay: 0.95,
      color: 0x6ac8ff,
      damage: e.damage * 1.2,
      onImpact: (g) => {
        g.effects.explosion(_a.set(at.x, g.world.heightAt(at.x, at.z), at.z), 2.2, 0x7fe8ff, 'light');
        g.audio.shatter();
      },
    });
    yield* wait(k, 0.38);
  }
  e.action = 'none';
  yield* wait(k, 0.5);
}

function* blink(k: Cast): Script {
  const { e, game } = k;
  e.action = 'slam';
  glint(k, 0xc08aff, 2.6);
  yield* wait(k, 0.3);
  const x = e.pos.x;
  const z = e.pos.z;
  // zurück bleibt eine brennende Lache
  game.bosses.hazards.pool({ x, z, r: 2.4, life: 4.5, damage: e.damage * 0.7, color: 0xa855f7, owner: null });
  game.effects.portal(e.pos, 0xc08aff, true);
  const to = game.world.findSpawnPoint(game.player.pos.x, game.player.pos.z, 11, 16);
  e.pos.x = to.x;
  e.pos.z = to.z;
  e.groundY = game.world.heightAt(to.x, to.z);
  game.effects.portal(to, 0xc08aff, false);
  e.action = 'none';
  yield* wait(k, 0.35);
}

// ============================================================ Auswahl
const MOVES: Partial<Record<EnemyType, Move>> = {
  grunt: {
    cd: 7,
    poise: 'light',
    pick: (k) => (k.c.dist > 2.8 && k.c.dist < 12 ? leap(k) : null),
  },
  runner: {
    cd: 5.5,
    poise: 'light',
    pick: (k) => (k.c.dist > 2.5 && k.c.dist < 11 ? stabs(k) : null),
  },
  brute: {
    cd: 4.5,
    poise: 'all',
    pick: (k) => {
      const d = k.c.dist;
      if (d < 7) return quake(k);
      if (d > 24) return null;
      return d < 16 && Math.random() < 0.55 ? charge(k) : boulders(k);
    },
  },
  shooter: {
    cd: 6,
    poise: 'light',
    pick: (k) => {
      if (k.c.dist < 7) return blink(k);
      return k.c.dist < 24 ? runeRain(k) : null;
    },
  },
};

function end(e: Enemy, game: Game, move: Move, interrupted: boolean): void {
  if (interrupted) game.bosses.hazards.clearOwner(e);
  if (e.mem.dazed) e.takenMul = 1;
  e.mem.script = null;
  e.mem.cast = null;
  e.mem.rushing = false;
  e.mem.dazed = false;
  e.poise = 'none';
  e.noPush = false;
  e.hoverY = 0;
  e.action = 'none';
  // später im Spiel kommen die Angriffe dichter
  e.mem.cd = move.cd * clamp(1 - game.wave * 0.025, 0.6, 1) * (0.75 + Math.random() * 0.5);
}

function behaviour(move: Move): Behaviour {
  return {
    think(e, dt, game, c) {
      const m = e.mem;
      if (!m.script) {
        // der erste kommt früh: sonst sind die Schnellen längst im Nahkampf
        m.cd = (m.cd ?? 0.2 + Math.random() * 1.6) - dt;
        if (m.cd > 0 || c.reeling || e.stunT > 0 || e.action !== 'none' || game.player.dead) return;
        if (casting(game) >= castCap(game.wave)) {
          m.cd = 0.5;
          return;
        }
        const cast: Cast = { e, game, dt, c, face: undefined };
        const script = move.pick(cast);
        if (!script) {
          m.cd = 0.4;
          return;
        }
        m.cast = cast;
        m.script = script;
        e.poise = move.poise;
      }
      // Lähmung bricht immer ab, Taumeln nur, wenn der Treffer die Haltung bricht
      if (e.stunT > 0 || c.reeling) {
        end(e, game, move, true);
        return;
      }
      const cast = m.cast as Cast;
      cast.dt = dt;
      cast.c = c;
      if ((m.script as Script).next().done) {
        end(e, game, move, false);
        return;
      }
      STEER.mx = STEER.mz = STEER.speed = 0;
      STEER.attack = false;
      STEER.face = cast.face;
      return STEER;
    },
    threatens(e, px, pz) {
      const d = Math.hypot(px - e.pos.x, pz - e.pos.z);
      if (e.mem.rushing) return d < e.radius + 3.5;
      // der gewöhnliche Schlag
      return e.type !== 'shooter' && e.action === 'windup' && e.actionT < 0.26 && d < e.cfg.attackRange + 1.6;
    },
  };
}

export const ATTACKS: Partial<Record<EnemyType, Behaviour>> = Object.fromEntries(
  Object.entries(MOVES).map(([type, move]) => [type, behaviour(move)]),
);
