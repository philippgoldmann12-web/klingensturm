import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, damp, TAU } from '../math';
import type { Player } from '../player';
import type { Collider } from '../world';
import { bossBehaviour, choose, ease, recover, turnTo, wait, yawTo, approach, type Brain, type Script } from './common';
import { makeProp } from './props';
import type { Enemy } from '../enemies';
import { EnemyRef } from '../net/codec';
import * as sfx from './sfx';

/**
 * GROLLHORN, DER MAUERBRECHER
 *
 * Sein Spiel: ködern. Bei seinem Auftritt brechen Monolithen aus dem Boden.
 * Der Sturmlauf ist kaum zu überstehen, wenn man nur wegläuft – lockt man ihn
 * aber in einen Stein, zerbirst der, und Grollhorn liegt benommen da: das
 * große Schadensfenster.
 */

const COLOR = 0xff6a1a;
const PILLAR_R = 1.05;
const CHARGE_SPEED = 26;
const CHARGE_WIDTH = 4.4;

interface Pillar {
  x: number;
  z: number;
  mesh: THREE.Mesh;
  collider: Collider | null;
  /** 0 = im Boden, 1 = steht */
  grow: number;
  delay: number;
  slot: number;
}

interface Arena {
  x: number;
  z: number;
  radius: number;
  pillars: Pillar[];
}

function arena(b: Brain): Arena {
  return b.e.mem.arena as Arena;
}

export function addPillar(game: Game, e: Enemy, x: number, z: number, yaw: number, slot: number, delay: number): void {
  const y = game.world.heightAt(x, z);
  const mesh = makeProp('monolith');
  mesh.position.set(x, y - 5.2, z);
  mesh.rotation.y = yaw;
  game.scene.add(mesh);
  const p: Pillar = { x, z, mesh, collider: null, grow: 0, delay, slot };
  p.collider = game.world.addObstacle(x, z, PILLAR_R, y - 1, y + 4.6);
  (e.mem.arena as Arena).pillars.push(p);
  game.coop?.tell('pillar', new EnemyRef(e.id), x, z, yaw, slot, delay);
}

/** Koop-Gast: der Gastgeber meldet einen zerborstenen Stein */
export function dropPillar(game: Game, e: Enemy, slot: number, dirX: number, dirZ: number): void {
  const a = e.mem.arena as Arena;
  const p = a.pillars.find((q) => q.slot === slot);
  if (p) breakPillar(game, e, p, dirX, dirZ);
}

/** Monolithen im Kreis wachsen lassen; zerstörte Plätze werden neu besetzt */
function raisePillars(b: Brain): void {
  const a = arena(b);
  const { game } = b;
  let delay = 0;
  for (let i = 0; i < 6; i++) {
    if (a.pillars.some((p) => p.collider && p.slot === i)) continue;
    const ang = (i / 6) * TAU + 0.4;
    for (const r of [a.radius, a.radius - 1.8, a.radius + 2]) {
      const x = a.x + Math.sin(ang) * r;
      const z = a.z + Math.cos(ang) * r;
      if (!game.world.isFree(x, z, PILLAR_R + 0.5)) continue;
      // nicht unter dem Spieler oder dem Boss herauswachsen
      if (Math.hypot(x - game.player.pos.x, z - game.player.pos.z) < PILLAR_R + 1.2) continue;
      if (Math.hypot(x - b.e.pos.x, z - b.e.pos.z) < PILLAR_R + b.e.radius + 0.4) continue;
      addPillar(game, b.e, x, z, ang, i, delay);
      delay += 0.16;
      break;
    }
  }
}

function growPillars(b: Brain): void {
  const { game } = b;
  for (const p of arena(b).pillars) {
    if (p.grow >= 1) continue;
    if (p.delay > 0) {
      p.delay -= b.worldDt;
      continue;
    }
    if (p.grow === 0) {
      _v.set(p.x, game.world.heightAt(p.x, p.z), p.z);
      const pop = () => {
        game.effects.explosion(_v, 1.8, COLOR, 'earth');
        game.audio.thud(0.9);
        game.shake(0.25);
      };
      // im Koop wachsen sie bei jedem selbst
      if (game.coop) game.coop.quiet(pop, _v);
      else pop();
    }
    p.grow = Math.min(1, p.grow + b.worldDt * 2.6);
    const y = game.world.heightAt(p.x, p.z);
    const k = 1 - Math.pow(1 - p.grow, 3);
    p.mesh.position.y = y - 5.2 + 5.2 * k;
  }
}

function breakPillar(game: Game, e: Enemy, p: Pillar, dirX: number, dirZ: number): void {
  const a = e.mem.arena as Arena;
  game.coop?.tell('crumble', new EnemyRef(e.id), p.slot, dirX, dirZ);
  const y = game.world.heightAt(p.x, p.z);
  if (p.collider) game.world.removeObstacle(p.collider);
  p.collider = null;
  game.scene.remove(p.mesh);
  a.pillars.splice(a.pillars.indexOf(p), 1);
  _v.set(p.x, y + 1.6, p.z);
  game.effects.explosion(_v, 3.4, COLOR, 'earth');
  for (let i = 0; i < 26; i++) {
    game.effects.debris.chunk(p.x + (Math.random() - 0.5) * 1.4, y + Math.random() * 4, p.z + (Math.random() - 0.5) * 1.4, dirX * 6 + (Math.random() - 0.5) * 8, 2 + Math.random() * 7, dirZ * 6 + (Math.random() - 0.5) * 8, 0.16 + Math.random() * 0.3, i % 3 ? 0x7c7268 : 0x4a423c, 2.4);
  }
}

function removeArena(b: Brain): void {
  const a = b.e.mem.arena as Arena | undefined;
  if (!a) return;
  for (const p of [...a.pillars]) {
    if (p.collider) b.game.world.removeObstacle(p.collider);
    b.game.scene.remove(p.mesh);
    b.game.effects.dust(p.mesh.position.set(p.x, b.game.world.heightAt(p.x, p.z), p.z), 10, 1.2, 0x8a7a68, 1.5, 0.55);
  }
  a.pillars.length = 0;
}

function trample(b: Brain, dirX: number, dirZ: number): void {
  const { game, e } = b;
  for (const o of game.enemies.list) {
    if (o === e || o.gone || o.type === 'boss') continue;
    const d = Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z);
    if (d > e.radius + o.radius + 0.2) continue;
    // Überrannte fliegen zur Seite
    const side = (o.pos.x - e.pos.x) * dirZ - (o.pos.z - e.pos.z) * dirX > 0 ? 1 : -1;
    o.kb.x += dirZ * side * 13 + dirX * 4;
    o.kb.z += -dirX * side * 13 + dirZ * 4;
    o.vy = Math.max(o.vy, 7 / Math.sqrt(o.mass));
    o.airborne = true;
    o.airY = Math.max(o.airY, 0.02);
    o.staggerT = Math.max(o.staggerT, 0.3);
  }
}

// ---------------------------------------------------------------- Angriffe
/** 'pillar' | 'wall' | 'none' */
function* dash(b: Brain, yaw: number): Generator<void, string, void> {
  const { e, game } = b;
  const dirX = Math.sin(yaw);
  const dirZ = Math.cos(yaw);
  let travelled = 0;
  const hit = new Set<Player>();
  let fxT = 0;
  let result = 'none';
  e.noPush = true;
  b.pose = 'charge';
  try {
    while (travelled < 36) {
      const step = CHARGE_SPEED * b.dt;
      // in kleinen Schritten, damit er keinen Stein überspringt
      const n = Math.max(1, Math.ceil(step / 0.6));
      for (let i = 0; i < n; i++) {
        e.pos.x += (dirX * step) / n;
        e.pos.z += (dirZ * step) / n;
        const a = arena(b);
        // nur Steine vor ihm, so breit wie die angesagte Bahn
        const pillar = a.pillars.find((p) => p.grow > 0.5 && (p.x - e.pos.x) * dirX + (p.z - e.pos.z) * dirZ > 0 && Math.hypot(p.x - e.pos.x, p.z - e.pos.z) < PILLAR_R + e.radius * 0.8 + 0.5);
        if (pillar) {
          breakPillar(game, e, pillar, dirX, dirZ);
          result = 'pillar';
          return result;
        }
        for (const h of game.heroes) {
          if (hit.has(h) || Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z) >= e.radius * 0.85 + 0.45) continue;
          if (h.takeDamage(e.damage * 1.4, game, e, [dirX * 30, dirZ * 30])) hit.add(h);
        }
        // Felsen, Bäume, Ruinen und der Kartenrand halten ihn auch auf
        if (travelled > 3 && !game.world.isFree(e.pos.x + dirX * e.radius * 0.8, e.pos.z + dirZ * e.radius * 0.8, 0.25)) {
          result = 'wall';
          return result;
        }
      }
      travelled += step;
      trample(b, dirX, dirZ);
      fxT -= b.dt;
      if (fxT <= 0) {
        fxT = 0.05;
        game.effects.dust(e.pos, 4, 1.4, 0x8a7460, 1.6, 0.5);
        game.effects.decals.add('crack', e.pos.x, e.pos.z, 2.6, { color: 0x140c08, opacity: 0.6, life: 4, yaw });
        game.effects.embers(e.pos, COLOR, 4, 1.6, 2.5);
        sfx.gallop(game.audio);
      }
      b.face = yaw;
      yield;
    }
    return result;
  } finally {
    e.noPush = false;
  }
}

function* crashStun(b: Brain, kind: string): Script {
  const { e, game } = b;
  const big = kind === 'pillar';
  sfx.crash(game.audio);
  sfx.dizzy(game.audio);
  game.shake(big ? 1 : 0.6);
  game.screenFlash(0xffc890, big ? 0.22 : 0.1);
  e.takenMul = big ? 1.75 : 1.35;
  e.action = 'none';
  b.pose = 'stunned';
  _v.set(e.pos.x, e.pos.y + e.height + 0.8, e.pos.z);
  game.ui.spawnDamageText(_v, big ? 'BENOMMEN!' : 'Getaumelt', 'crit');
  let star = 0;
  try {
    yield* wait(b, big ? 4.6 : 2.1, () => {
      star -= b.dt;
      if (star <= 0) {
        star = 0.09;
        const a = e.time * 5;
        const hx = e.pos.x + Math.sin(e.group.rotation.y) * 2.6 + Math.cos(a) * 1.3;
        const hz = e.pos.z + Math.cos(e.group.rotation.y) * 2.6 + Math.sin(a) * 1.3;
        game.effects.glint(hx, e.pos.y + 3.5, hz, 0xffe27a, big ? 1.4 : 0.9, 0.25);
      }
    });
  } finally {
    e.takenMul = 1;
  }
  b.pose = 'idle';
  yield* wait(b, 0.5);
}

function* charge(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const count = b.phase;
  for (let i = 0; i < count; i++) {
    const aim = i === 0 ? (b.phase === 3 ? 0.95 : 1.2) : 0.8;
    const lock = 0.38;
    let yaw = yawTo(e, b.px, b.pz);
    let t = 0;
    let locked = false;
    sfx.snort(game.audio);
    hz.line({
      owner: e,
      x: e.pos.x,
      z: e.pos.z,
      yaw,
      length: 34,
      width: CHARGE_WIDTH,
      delay: aim,
      color: COLOR,
      aim: () => (locked ? null : { x: e.pos.x, z: e.pos.z, yaw }),
      aimFor: aim - lock,
    });
    b.pose = 'paw';
    let dust = 0;
    while (t < aim) {
      t += b.dt;
      if (t < aim - lock) {
        turnTo(b, yawTo(e, b.px, b.pz), 3.4);
        yaw = b.face;
      } else {
        if (!locked) {
          locked = true;
          game.audio.laserLock();
          game.effects.glint(e.pos.x + Math.sin(yaw) * 2.6, e.pos.y + 2.4, e.pos.z + Math.cos(yaw) * 2.6, 0xffd060, 3.4, 0.35);
        }
        b.face = yaw;
      }
      b.k = clamp(t / aim, 0, 1);
      dust -= b.dt;
      if (dust <= 0) {
        dust = 0.12;
        game.effects.dust(e.pos, 3, 1.8, 0x8a7460, 1.2, 0.45);
      }
      yield;
    }
    game.audio.roar();
    const result = yield* dash(b, yaw);
    if (result !== 'none') {
      yield* crashStun(b, result);
      return;
    }
    // ausrutschen
    b.pose = 'skid';
    game.effects.dust(e.pos, 12, 2, 0x8a7460, 1.8, 0.55);
    yield* wait(b, i < count - 1 ? 0.35 : 0.3);
  }
  yield* recover(b, b.phase === 3 ? 0.7 : 1.15, 7);
}

/** Hornschwung nach vorn: hinter ihn laufen */
function* sweep(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const yaw = yawTo(e, b.px, b.pz);
  const dur = 0.82;
  hz.circle({
    owner: e,
    x: e.pos.x,
    z: e.pos.z,
    r: 7.4,
    yaw,
    half: 1.3,
    delay: dur,
    color: COLOR,
    damage: e.damage * 1.1,
    push: [Math.sin(yaw) * 21, Math.cos(yaw) * 21],
  });
  game.audio.warn();
  b.pose = 'gore';
  yield* wait(b, dur, (k) => {
    b.k = k;
    b.face = yaw;
  });
  b.pose = 'swing';
  game.effects.slash(e.pos, yaw, 6.8, COLOR, 1, 0.35, 1);
  game.audio.heavySwing();
  game.shake(0.3);
  yield* wait(b, 0.3, (k) => (b.k = k));
  yield* recover(b, 0.9, 6);
}

/** Aufstampfen rundum; ab Phase 2 mit Druckwelle */
function* stomp(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const dur = 0.95;
  hz.circle({ owner: e, x: e.pos.x, z: e.pos.z, r: 7, delay: dur, color: COLOR, damage: e.damage * 1.15 });
  game.audio.warn();
  b.pose = 'rear';
  yield* wait(b, dur, (k) => (b.k = k));
  b.pose = 'slam';
  game.effects.explosion(e.pos, 6, COLOR, 'earth');
  game.audio.bossSlam();
  game.shake(0.8);
  if (b.phase >= 2) hz.wave({ owner: e, x: e.pos.x, z: e.pos.z, from: 6, to: 26, speed: 10, color: COLOR, damage: e.damage * 0.8 });
  yield* wait(b, 0.35, (k) => (b.k = k));
  yield* recover(b, 1.1, 6);
}

/** Beben: Felsbrocken regnen auf und um den Spieler */
function* rocks(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  b.pose = 'rear';
  game.audio.rumble();
  game.audio.roar();
  yield* wait(b, 0.45, (k) => (b.k = k));
  b.pose = 'slam';
  game.shake(0.7);
  const n = b.phase === 3 ? 11 : 7;
  for (let i = 0; i < n; i++) {
    const p = game.player.pos;
    const a = Math.random() * TAU;
    const r = i === 0 || i === 4 ? 0 : 2.5 + Math.random() * 6;
    const x = p.x + Math.sin(a) * r;
    const z = p.z + Math.cos(a) * r;
    const delay = 1.15;
    const y = game.world.heightAt(x, z);
    hz.fall({ owner: e, kind: 'boulder', x, y: y + 0.6, z, dur: delay, height: 18, spin: 4, scale: 1.25 });
    hz.circle({
      owner: e,
      x,
      z,
      r: 2.3,
      delay,
      color: COLOR,
      damage: e.damage * 0.85,
      onImpact: (g) => {
        _v.set(x, y, z);
        g.effects.explosion(_v, 2.2, COLOR, 'earth');
        g.audio.thud(0.8);
        g.shake(0.18);
      },
    });
    yield* wait(b, 0.2);
  }
  yield* recover(b, 1.3, 7);
}

const grollhorn = bossBehaviour({
  init(b) {
    b.e.mem.arena = { x: 0, z: 0, radius: 12, pillars: [] } satisfies Arena;
    b.e.burrowed = true;
    b.e.parts.visual.visible = false;
    b.e.blob.visible = false;
    b.cleanup.push(() => removeArena(b));
  },

  *intro(b) {
    const { e, game } = b;
    const a = arena(b);
    const p = game.player.pos;
    a.x = p.x;
    a.z = p.z;
    // Er bricht am Rand des Steinkreises hervor, dort wo sein Portal wäre
    let dx = e.pos.x - p.x;
    let dz = e.pos.z - p.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    for (const r of [8.5, 7, 10, 14]) {
      if (!game.world.isFree(a.x + dx * r, a.z + dz * r, e.radius)) continue;
      e.pos.set(a.x + dx * r, 0, a.z + dz * r);
      break;
    }
    b.face = Math.atan2(-dx, -dz);
    raisePillars(b);
    game.audio.rumble();
    let fx = 0;
    yield* wait(b, 1.7, (k) => {
      b.face = yawTo(e, p.x, p.z);
      fx -= b.dt;
      if (fx <= 0) {
        fx = 0.09;
        game.audio.rumble();
        game.effects.dust(e.pos, 4, 2.4, 0x7a6450, 1.4, 0.55);
        game.effects.decals.add('crack', e.pos.x, e.pos.z, 2 + k * 4, { color: COLOR, glow: true, boost: 1.6, opacity: 0.6, life: 0.6 });
        game.shake(0.1 + k * 0.2);
      }
    });
    e.burrowed = false;
    e.parts.visual.visible = true;
    e.blob.visible = true;
    game.effects.explosion(e.pos, 6, 0xb08a60, 'earth');
    game.audio.erupt();
    game.shake(1);
    b.pose = 'rear';
    b.face = yawTo(e, p.x, p.z);
    yield* wait(b, 0.5, (k) => (b.k = k));
    game.audio.roar();
    sfx.snort(game.audio);
    game.effects.onShockwave?.(_v.set(e.pos.x, e.pos.y + 3, e.pos.z), 1.1, 9);
    yield* wait(b, 0.9, () => {
      b.k = 1;
      b.face = yawTo(e, p.x, p.z);
    });
  },

  threatens(b, px, pz) {
    if (b.pose !== 'charge') return false;
    const { e } = b;
    const yaw = e.group.rotation.y;
    const dx = px - e.pos.x;
    const dz = pz - e.pos.z;
    const along = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    const side = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw));
    return along > 0 && along < CHARGE_SPEED * 0.3 + e.radius && side < e.radius * 0.85 + 0.75;
  },

  *transition(b) {
    const { e, game } = b;
    e.shielded = true;
    e.takenMul = 1;
    e.noPush = false;
    game.bosses.hazards.clearOwner(e);
    b.pose = 'rear';
    game.audio.roar();
    game.shake(0.8);
    game.effects.ring(e.pos, COLOR, 1, 9, 0.8, 0.95);
    if (b.phase === 3) e.baseGlow.setRGB(0.2, 0.025, 0);
    // neue Monolithen mitten im Kampf
    const a = arena(b);
    a.x = (e.pos.x + game.player.pos.x) / 2;
    a.z = (e.pos.z + game.player.pos.z) / 2;
    // alte Steine weit weg räumen, damit der Kreis mitwandert
    for (const p of [...a.pillars]) if (Math.hypot(p.x - a.x, p.z - a.z) > a.radius + 3) breakPillar(game, e, p, 0, 0);
    raisePillars(b);
    yield* wait(b, 1.6, (k) => {
      b.k = k;
      if (Math.random() < b.dt * 30) game.effects.embers(e.pos, COLOR, 4, 3, 5);
    });
    b.last = 'rocks';
  },

  *attack(b) {
    const { e } = b;
    const diff = Math.abs(Math.atan2(Math.sin(yawTo(e, b.px, b.pz) - e.group.rotation.y), Math.cos(yawTo(e, b.px, b.pz) - e.group.rotation.y)));
    const close = b.dist < 7;
    const pick = choose(b, [
      ['charge', close ? 2 : 6],
      ['sweep', close && diff < 1.3 ? 5 : 0],
      ['stomp', close ? (diff >= 1.3 ? 6 : 2.5) : 0],
      ['rocks', b.phase >= 2 ? (close ? 1 : 2.5) : 0],
    ]);
    // Steine nachwachsen lassen, wenn er fast alle zerlegt hat
    if (arena(b).pillars.length <= 1) {
      const a = arena(b);
      a.x = (e.pos.x + b.px) / 2;
      a.z = (e.pos.z + b.pz) / 2;
      for (const p of [...a.pillars]) breakPillar(b.game, e, p, 0, 0);
      raisePillars(b);
    }
    if (pick === 'sweep') yield* sweep(b);
    else if (pick === 'stomp') yield* stomp(b);
    else if (pick === 'rocks') yield* rocks(b);
    else {
      // erst Abstand prüfen, dann anlaufen
      let t = 0;
      while (b.dist > 24 && t < 2.5) {
        t += b.dt;
        approach(b, 20, 2.2);
        yield;
      }
      yield* charge(b);
    }
  },

  animate(b, dt) {
    const { e } = b;
    growPillars(b);
    const v = e.parts.visual;
    const p = e.parts;
    const t = e.time;
    const mem = e.mem;
    const hind = (mem.hind ??= ['hindL', 'hindR', 'hshinL', 'hshinR'].map((n) => v.getObjectByName(n))) as (THREE.Object3D | undefined)[];
    const pose = b.pose;
    const moving = pose === 'walk' || pose === 'charge';
    e.walkPhase += dt * (pose === 'charge' ? 17 : pose === 'walk' ? 6 : 0);
    const sw = Math.sin(e.walkPhase);
    const amp = pose === 'charge' ? 0.85 : pose === 'walk' ? 0.45 : 0;
    const gallop = pose === 'charge';
    // Diagonalgang im Trab, Sprünge im Galopp
    const fl = sw * amp;
    const fr = (gallop ? Math.sin(e.walkPhase - 0.5) : -sw) * amp;
    const bl = (gallop ? Math.sin(e.walkPhase + Math.PI - 0.4) : -sw) * amp;
    const br = (gallop ? Math.sin(e.walkPhase + Math.PI) : sw) * amp;

    let bodyX = 0;
    let bodyY = 2.0;
    let headX = Math.sin(t * 1.6) * 0.05;
    let frontL = fl;
    let frontR = fr;
    let rearL = bl;
    let rearR = br;
    if (pose === 'paw') {
      headX = 0.45;
      bodyX = 0.14;
      frontR = -0.5 + Math.sin(t * 13) * 0.55;
    } else if (pose === 'rear') {
      const k = Math.min(1, b.k * 1.6);
      bodyX = -0.55 * k;
      bodyY = 2.0 + 0.75 * k;
      headX = -0.25;
      frontL = -1.3 * k + Math.sin(t * 15) * 0.2;
      frontR = -1.3 * k - Math.sin(t * 15) * 0.2;
    } else if (pose === 'slam') {
      bodyX = 0.18;
      bodyY = 1.7;
      headX = 0.3;
    } else if (pose === 'gore') {
      headX = 0.55;
      bodyX = 0.08;
    } else if (pose === 'swing') {
      headX = -0.55;
      bodyX = -0.12;
    } else if (pose === 'charge') {
      headX = 0.38;
      bodyX = 0.06 + Math.sin(e.walkPhase) * 0.08;
      bodyY = 2.0 + Math.abs(Math.cos(e.walkPhase)) * 0.25;
    } else if (pose === 'skid') {
      bodyX = -0.16;
      frontL = frontR = -0.55;
    } else if (pose === 'stunned') {
      bodyY = 1.3;
      bodyX = 0.12;
      headX = 0.55 + Math.sin(t * 3) * 0.12;
      frontL = -0.9;
      frontR = 0.7;
      rearL = 0.7;
      rearR = -0.6;
    }
    const k = 1 - Math.exp(-14 * dt);
    if (p.torso) {
      p.torso.rotation.x += (bodyX - p.torso.rotation.x) * k;
      p.torso.position.y += (bodyY + Math.sin(t * 2.2) * 0.04 - p.torso.position.y) * k;
      p.torso.rotation.z = damp(p.torso.rotation.z, pose === 'stunned' ? Math.sin(t * 2.4) * 0.1 : 0, 8, dt);
    }
    if (p.head) {
      ease(p.head, 'x', headX, 12, dt);
      ease(p.head, 'y', pose === 'stunned' ? Math.sin(t * 2.1) * 0.35 : 0, 8, dt);
    }
    const legs: [THREE.Object3D | undefined, THREE.Object3D | undefined, number][] = [
      [p.legL, p.shinL, frontL],
      [p.legR, p.shinR, frontR],
      [hind[0], hind[2], rearL],
      [hind[1], hind[3], rearR],
    ];
    for (const [leg, shin, a] of legs) {
      if (!leg || !shin) continue;
      leg.rotation.x += (a - leg.rotation.x) * k;
      shin.rotation.x += (Math.max(0, moving ? -a * 0.9 + 0.2 : Math.abs(a) * 0.6) - shin.rotation.x) * k;
    }
    if (p.tail) p.tail.rotation.y = Math.sin(t * (pose === 'paw' ? 9 : 2.4)) * 0.35;
    const cm = (p.core?.material as THREE.MeshStandardMaterial | undefined) ?? null;
    if (cm) cm.emissiveIntensity = pose === 'stunned' ? 4.5 + Math.sin(t * 12) * 1.5 : b.phase === 3 ? 2.8 + Math.sin(t * 8) : 1.5 + Math.sin(t * 3) * 0.4;
    v.position.y = 0;
  },
});

const _v = new THREE.Vector3();

export default grollhorn;
