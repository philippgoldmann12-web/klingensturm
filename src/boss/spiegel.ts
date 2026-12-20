import * as THREE from 'three';
import type { Enemy } from '../enemies';
import type { AICtx, Behaviour, Steer } from '../enemyAI';
import type { Game } from '../game';
import { clamp, damp, TAU } from '../math';
import { bossBehaviour, choose, ease, summon, turnTo, wait, yawTo, type Brain, type Script } from './common';
import { falling } from './props';
import * as sfx from './sfx';

/**
 * VESPERIA, DIE SPIEGELFÜRSTIN
 *
 * Ihr Spiel: hinsehen. Sie zerfällt in mehrere Gestalten. Nur die echte trägt
 * eine goldene Krone und wirft einen Schatten. Trifft man sie, zerbricht der
 * Zauber und sie stürzt. Wer danebenschlägt, bekommt die Scherben ab – und wer
 * zu lange zögert, den Strahl aller Spiegel zugleich.
 */

const COLOR = 0xd050ff;

/** Gestalt schwebt, Schwingen atmen – für sie und ihre Spiegelbilder gleich */
function pose(e: Enemy, dt: number, mode: string, k: number): void {
  const p = e.parts;
  const t = e.time;
  const v = p.visual;
  const mem = e.mem;
  const wings = (mem.wings ??= [v.getObjectByName('wingL'), v.getObjectByName('wingR')]) as THREE.Object3D[];
  const crown = (mem.crown ??= v.getObjectByName('crown')) as THREE.Object3D;
  let armL = -0.25 + Math.sin(t * 1.6) * 0.08;
  let armR = -0.25 - Math.sin(t * 1.6) * 0.08;
  let armZ = 0.45;
  let fore = -0.5;
  let fold = 0.12 + Math.sin(t * 1.5) * 0.09;
  let lean = 0.06;
  if (mode === 'cast') {
    armL = armR = -1.5 - k * 0.3;
    armZ = 0.75;
    fold = -0.12;
    lean = -0.08;
  } else if (mode === 'throw') {
    armL = armR = -1.25;
    armZ = 0.15;
    fold = 0.55;
    lean = 0.2;
  } else if (mode === 'sky') {
    armL = armR = -2.8;
    armZ = 0.5;
    fore = -0.15;
    fold = -0.2;
    lean = -0.18;
  } else if (mode === 'stunned') {
    armL = armR = 0.25;
    armZ = 0.15;
    fore = -0.1;
    fold = 0.95;
    lean = 0.55;
  }
  const s = 1 - Math.exp(-10 * dt);
  if (p.torso) {
    p.torso.rotation.x += (lean - p.torso.rotation.x) * s;
    p.torso.rotation.z = Math.sin(t * 1.1) * 0.05;
  }
  for (const [arm, f, rx, side] of [
    [p.armL, p.foreL, armL, -1],
    [p.armR, p.foreR, armR, 1],
  ] as const) {
    if (arm) {
      arm.rotation.x += (rx - arm.rotation.x) * s;
      arm.rotation.z += (side * armZ - arm.rotation.z) * s;
    }
    ease(f, 'x', fore, 10, dt);
  }
  wings.forEach((w, i) => {
    const side = i ? 1 : -1;
    w.rotation.y += (side * -fold - w.rotation.y) * s;
    w.rotation.z = side * Math.sin(t * 2.1) * 0.05 - (mode === 'stunned' ? side * 0.5 : 0);
  });
  if (p.head) p.head.rotation.x = damp(p.head.rotation.x, mode === 'stunned' ? 0.5 : 0, 8, dt);
  crown.rotation.z = Math.sin(t * 0.9) * 0.08;
  v.position.y = Math.sin(t * 2) * 0.14;
}

// ============================================================ Spiegelbilder
const STILL: Steer = { mx: 0, mz: 0, speed: 0, attack: false, face: 0 };

export const mirrorImage: Behaviour = {
  think(e, _dt, game, c: AICtx) {
    STILL.face = Math.atan2(c.px - e.pos.x, c.pz - e.pos.z);
    const boss = e.mem.boss as Enemy | undefined;
    // ohne ihre Herrin verblassen sie
    if (!boss || boss.dead) shatter(e, game);
    return STILL;
  },
  animate(e, dt) {
    pose(e, dt, 'idle', 0);
    const cm = e.parts.core?.material as THREE.MeshStandardMaterial | undefined;
    if (cm) {
      // die Verräterin: matte, violette, flackernde Krone
      cm.color.setHex(0x2a1040);
      cm.emissive.setHex(0x8030c0);
      cm.emissiveIntensity = Math.sin(e.time * 23 + e.id) > 0.82 ? 0.1 : 0.55;
    }
    return true;
  },
  onDeath(e, game) {
    const p = e.pos.clone();
    burstShards(game, p);
    e.group.visible = false;
    e.corpseLife = 0.02;
    const boss = e.mem.boss as Enemy | undefined;
    if (e.mem.quiet || !boss || boss.dead) return;
    // Falsch getroffen: die Scherben fliegen zurück
    game.bosses.hazards.circle({ owner: boss, x: p.x, z: p.z, r: 3.6, delay: 0.75, color: COLOR, damage: boss.damage * 0.9, onImpact: (g) => g.effects.explosion(p, 3.4, COLOR, 'light') });
    _v.set(p.x, p.y + e.height + 0.3, p.z);
    game.ui.spawnDamageText(_v, 'Trugbild!', 'dot');
  },
};

function burstShards(game: Game, p: THREE.Vector3): void {
  _v.set(p.x, p.y + 2.6, p.z);
  game.effects.burst(_v, 0xe0b0ff, 26, 9, { up: 0.6, life: 0.7, size: 0.2 });
  for (let i = 0; i < 16; i++) {
    game.effects.debris.chunk(p.x + (Math.random() - 0.5) * 1.6, p.y + 1 + Math.random() * 3.5, p.z + (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 9, 2 + Math.random() * 5, (Math.random() - 0.5) * 9, 0.1 + Math.random() * 0.18, i % 2 ? 0xc0d4ff : 0xd890ff, 1.6);
  }
  game.audio.shatter();
}

function shatter(e: Enemy, game: Game): void {
  if (e.dead) return;
  burstShards(game, e.pos);
  e.vanish();
}

function images(b: Brain): Enemy[] {
  return (b.e.mem.images ??= []) as Enemy[];
}

function dismiss(b: Brain): void {
  for (const img of images(b)) if (!img.dead) shatter(img, b.game);
  images(b).length = 0;
}

// ============================================================ Angriffe
/** Splitterfächer: Geschosse in breitem Bogen, dazwischen ist Platz */
function* fan(b: Brain): Script {
  const { e, game } = b;
  const volleys = b.phase;
  const n = 7;
  const spread = 1.15;
  for (let v = 0; v < volleys; v++) {
    let yaw = yawTo(e, b.px, b.pz);
    const windup = v === 0 ? 0.75 : 0.5;
    b.pose = 'cast';
    game.effects.glint(e.pos.x, e.pos.y + e.height + 0.4, e.pos.z, 0xff80f0, 3.4, windup);
    // jede zweite Salve füllt die Lücken der ersten
    const shift = v % 2 ? spread / (n - 1) : 0;
    for (let i = 0; i < n - (v % 2); i++) {
      const a = yaw - spread + shift + (i * 2 * spread) / (n - 1);
      game.bosses.hazards.line({ owner: e, x: e.pos.x, z: e.pos.z, yaw: a, length: 13, width: 0.5, delay: windup, color: COLOR });
    }
    yield* wait(b, windup, (k) => {
      b.k = k;
      b.face = yaw;
    });
    b.pose = 'throw';
    yaw = b.face;
    for (let i = 0; i < n - (v % 2); i++) {
      const a = yaw - spread + shift + (i * 2 * spread) / (n - 1);
      const origin = new THREE.Vector3(e.pos.x + Math.sin(a) * 1.4, game.world.heightAt(e.pos.x, e.pos.z) + 1.35, e.pos.z + Math.cos(a) * 1.4);
      // leicht dem Gelände zum Spieler folgen
      const dy = (game.player.pos.y + 1.1 - origin.y) / Math.max(6, b.dist);
      const dir = new THREE.Vector3(Math.sin(a), dy, Math.cos(a)).normalize();
      game.spawnEnemyProjectile(origin, dir, e.damage * 0.8, 15, 0xe070ff, 0.34);
    }
    sfx.mirror(game.audio, false);
    yield* wait(b, 0.4);
  }
  yield* drift(b, 1.5);
}

/** Scherbenregen */
function* rain(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const n = 7 + b.phase * 3;
  b.pose = 'sky';
  sfx.mirror(game.audio);
  yield* wait(b, 0.45, (k) => (b.k = k));
  for (let i = 0; i < n; i++) {
    const p = game.player.pos;
    const a = Math.random() * TAU;
    const r = i % 4 === 0 ? 0 : 2 + Math.random() * 6.5;
    const x = p.x + Math.sin(a) * r;
    const z = p.z + Math.cos(a) * r;
    const y = game.world.heightAt(x, z);
    hz.add(falling(game.scene, e, 'crystal', x, y + 0.9, z, 1.0, { height: 15, stay: 0.3 }));
    hz.circle({
      owner: e,
      x,
      z,
      r: 2,
      delay: 1.0,
      color: COLOR,
      damage: e.damage * 0.8,
      onImpact: (g) => {
        _v.set(x, y + 0.3, z);
        g.effects.burst(_v, 0xe0a0ff, 12, 6, { up: 0.9, life: 0.4, size: 0.14 });
        g.audio.frost();
      },
    });
    yield* wait(b, 0.17, () => turnTo(b, yawTo(e, b.px, b.pz), 2));
  }
  yield* drift(b, 1.6);
}

/** Spiegelgitter: parallele Schnitte, erst längs, dann quer */
function* lattice(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const sets = b.phase === 3 ? 4 : 2;
  const rot = Math.random() * Math.PI;
  const spacing = 5.4;
  b.pose = 'sky';
  sfx.mirror(game.audio);
  yield* wait(b, 0.35);
  for (let s = 0; s < sets; s++) {
    const yaw = rot + (s % 2) * (Math.PI / 2);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const p = game.player.pos;
    // eine Bahn liegt auf dem Spieler, er muss also in eine Gasse
    const off = (s % 3) * 0.6 - 0.6;
    for (let i = -3; i <= 3; i++) {
      const o = i * spacing + off;
      hz.line({
        owner: e,
        x: p.x + fz * o - fx * 20,
        z: p.z - fx * o - fz * 20,
        yaw,
        length: 40,
        width: 2.5,
        delay: 1.15,
        color: COLOR,
        damage: e.damage,
        onImpact:
          i === 0
            ? (g) => {
                g.audio.shatter();
                g.shake(0.3);
              }
            : undefined,
      });
    }
    yield* wait(b, b.phase === 3 ? 1.05 : 1.2, (k) => (b.k = k));
    b.pose = s % 2 ? 'sky' : 'throw';
  }
  yield* drift(b, 1.8);
}

/** Spiegelspiel: finde die echte */
function* mirrorGame(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const count = b.phase === 1 ? 4 : b.phase === 2 ? 5 : 6;
  dismiss(b);
  b.pose = 'cast';
  e.shielded = true;
  sfx.mirror(game.audio);
  yield* wait(b, 0.55, (k) => {
    b.k = k;
    e.parts.visual.scale.setScalar(1 - k * 0.9);
  });
  burstShards(game, e.pos);
  e.burrowed = true;
  e.parts.visual.visible = false;
  e.blob.visible = false;
  e.burnT = 0;
  const center = new THREE.Vector3(game.player.pos.x, 0, game.player.pos.z);
  const realSlot = Math.floor(Math.random() * count);
  const base = Math.random() * TAU;
  const radius = 9;
  const spot = (i: number, spin: number) => {
    const a = base + spin + (i / count) * TAU;
    _spot.set(center.x + Math.sin(a) * radius, 0, center.z + Math.cos(a) * radius);
    game.world.resolve(_spot, e.radius);
    _spot.y = game.world.heightAt(_spot.x, _spot.z);
    return _spot;
  };
  const list = images(b);
  let real = false;
  try {
    yield* wait(b, 0.5);
    for (let i = 0; i < count; i++) {
      const p = spot(i, 0);
      if (i === realSlot) {
        e.pos.copy(p);
        continue;
      }
      const img = game.spawnEnemyAt('spiegelbild', p.clone(), {}, false);
      img.mem.boss = e;
      img.mem.slot = i;
      img.spawnT = 0.5;
      img.blob.visible = false;
      img.noPush = true;
      list.push(img);
    }
    e.burrowed = false;
    e.parts.visual.visible = true;
    e.parts.visual.scale.setScalar(1);
    e.blob.visible = true;
    e.noPush = true;
    real = true;
    for (let i = 0; i < count; i++) game.effects.beam(spot(i, 0), COLOR, 0.9, 7, 0.5);
    sfx.mirror(game.audio);
    e.shielded = false;
    _v.set(game.player.pos.x, game.player.pos.y + 3, game.player.pos.z);
    game.ui.spawnDamageText(_v, 'Welche ist echt?', 'crit');

    const hp = e.hp;
    const limit = 8;
    let t = 0;
    let spin = 0;
    let found = false;
    while (t < limit) {
      t += b.dt;
      spin += b.dt * (b.phase === 3 ? 0.34 : 0.22);
      if (e.hp < hp) {
        found = true;
        break;
      }
      e.pos.copy(spot(realSlot, spin));
      for (const img of list) if (!img.dead) img.pos.copy(spot(img.mem.slot as number, spin));
      b.face = yawTo(e, b.px, b.pz);
      b.pose = 'idle';
      yield;
    }

    if (found) {
      for (const img of list) if (!img.dead) {
        img.mem.quiet = true;
        shatter(img, game);
      }
      list.length = 0;
      sfx.crash(game.audio);
      sfx.dizzy(game.audio);
      game.screenFlash(0xe0b0ff, 0.2);
      game.shake(0.6);
      _v.set(e.pos.x, e.pos.y + e.height + 0.6, e.pos.z);
      game.ui.spawnDamageText(_v, 'ENTLARVT!', 'crit');
      e.takenMul = 1.7;
      e.noPush = false;
      b.pose = 'stunned';
      let star = 0;
      yield* wait(b, 4.4, () => {
        star -= b.dt;
        if (star <= 0) {
          star = 0.1;
          const a = e.time * 5;
          game.effects.glint(e.pos.x + Math.cos(a) * 1.2, e.pos.y + e.height * 0.9, e.pos.z + Math.sin(a) * 1.2, 0xffe27a, 1.1, 0.25);
        }
      });
      e.takenMul = 1;
      b.pose = 'idle';
      return;
    }

    // Zu lange gezögert: alle Spiegel richten ihren Strahl auf dich
    b.pose = 'cast';
    const sources = [e, ...list.filter((i) => !i.dead)];
    const tx = game.player.pos.x;
    const tz = game.player.pos.z;
    game.audio.laserCharge();
    for (const s of sources) {
      const yaw = Math.atan2(tx - s.pos.x, tz - s.pos.z);
      hz.line({
        owner: e,
        x: s.pos.x,
        z: s.pos.z,
        yaw,
        length: radius * 2 + 3,
        width: 1.7,
        delay: 1.25,
        color: COLOR,
        damage: e.damage * 1.2,
        onImpact:
          s === e
            ? (g) => {
                g.audio.laserFire();
                g.shake(0.5);
                for (const src of sources) {
                  _v.set(src.pos.x, src.pos.y + 2.4, src.pos.z);
                  _w.set(tx, game.world.heightAt(tx, tz) + 0.8, tz);
                  g.effects.bolt(_v, _w, COLOR, 0.14, 0.3);
                }
              }
            : undefined,
      });
    }
    yield* wait(b, 1.5, (k) => (b.k = k));
  } finally {
    dismiss(b);
    e.takenMul = 1;
    e.noPush = false;
    if (!real && !e.dead) {
      e.burrowed = false;
      e.parts.visual.visible = true;
      e.parts.visual.scale.setScalar(1);
      e.blob.visible = true;
    }
  }
  yield* drift(b, 0.8);
}

/** Zwischen den Angriffen: Abstand halten und seitlich gleiten */
function* drift(b: Brain, t: number): Script {
  const { e } = b;
  const side = Math.random() < 0.5 ? -1 : 1;
  b.pose = 'idle';
  yield* wait(b, t, () => {
    turnTo(b, yawTo(e, b.px, b.pz), 3);
    const d = Math.max(0.1, b.dist);
    const nx = (b.px - e.pos.x) / d;
    const nz = (b.pz - e.pos.z) / d;
    let mx = -nz * side;
    let mz = nx * side;
    if (b.dist > 13) {
      mx += nx;
      mz += nz;
    } else if (b.dist < 5) {
      mx -= nx * 0.8;
      mz -= nz * 0.8;
    }
    const l = Math.hypot(mx, mz) || 1;
    b.mx = mx / l;
    b.mz = mz / l;
    b.speed = e.speed;
  });
}

const spiegel = bossBehaviour({
  init(b) {
    b.e.hoverY = 0.55;
    b.e.parts.visual.scale.setScalar(0.01);
    b.e.parts.visual.visible = false;
    b.e.burrowed = true;
    b.e.blob.visible = false;
    b.cleanup.push(() => {
      // Spiegelbilder ohne Scherbenregen auflösen
      for (const img of images(b)) if (!img.dead) shatter(img, b.game);
      images(b).length = 0;
    });
  },

  *intro(b) {
    const { e, game } = b;
    b.face = yawTo(e, b.px, b.pz);
    let fx = 0;
    sfx.mirror(game.audio);
    // Scherben wirbeln zusammen
    yield* wait(b, 1.8, (k) => {
      fx -= b.dt;
      if (fx <= 0) {
        fx = 0.035;
        const a = k * 22 + Math.random() * 0.6;
        const r = 5.5 * (1 - k) + 0.6;
        const x = e.pos.x + Math.cos(a) * r;
        const z = e.pos.z + Math.sin(a) * r;
        const y = e.pos.y + 0.4 + Math.random() * 4;
        game.effects.emit({ x, y, z, vx: -Math.cos(a) * r, vz: -Math.sin(a) * r, vy: 1.2, life: 0.5, size: 0.34, color: k % 0.3 < 0.15 ? 0xc0d4ff : COLOR, boost: 3, gravity: 0, drag: 1 });
        game.effects.glint(x, y, z, 0xe0c0ff, 0.9, 0.18);
      }
    });
    e.burrowed = false;
    e.parts.visual.visible = true;
    e.blob.visible = true;
    sfx.mirror(game.audio, false);
    game.audio.shatter();
    game.effects.beam(e.pos, COLOR, 2.2, 18, 0.9);
    game.effects.explosion(e.pos, 4, COLOR, 'light');
    game.shake(0.6);
    yield* wait(b, 1.4, (k) => {
      b.pose = 'sky';
      b.k = k;
      e.parts.visual.scale.setScalar(Math.min(1, k * 2.4));
      b.face = yawTo(e, b.px, b.pz);
    });
    e.parts.visual.scale.setScalar(1);
    b.last = 'lattice';
  },

  *transition(b) {
    const { e, game } = b;
    e.shielded = true;
    e.takenMul = 1;
    e.noPush = false;
    game.bosses.hazards.clearOwner(e);
    dismiss(b);
    e.burrowed = false;
    e.parts.visual.visible = true;
    e.parts.visual.scale.setScalar(1);
    e.blob.visible = true;
    b.pose = 'sky';
    sfx.mirror(game.audio);
    game.audio.chant();
    game.effects.ring(e.pos, COLOR, 1, 14, 1, 0.95);
    game.shake(0.6);
    yield* wait(b, 1.5, (k) => {
      b.k = k;
      if (Math.random() < b.dt * 40) game.effects.embers(e.pos, COLOR, 4, 3, 5);
    });
    if (b.phase === 3) {
      e.baseGlow.setRGB(0.1, 0.01, 0.12);
      summon(b, 'shooter', 2, 7);
    }
    // danach gleich wieder das Spiegelspiel
    e.mem.sinceMirror = 9;
  },

  *attack(b) {
    const { e } = b;
    e.mem.sinceMirror = ((e.mem.sinceMirror as number) ?? 1) + 1;
    const due = e.mem.sinceMirror >= 3;
    const pick = due
      ? 'mirror'
      : choose(b, [
          ['fan', 5],
          ['rain', 4],
          ['lattice', b.phase >= 2 ? 4 : 0],
        ]);
    if (pick === 'mirror') {
      e.mem.sinceMirror = 0;
      yield* mirrorGame(b);
    } else if (pick === 'rain') yield* rain(b);
    else if (pick === 'lattice') yield* lattice(b);
    else yield* fan(b);
  },

  animate(b, dt) {
    const { e } = b;
    pose(e, dt, b.pose, clamp(b.k, 0, 1));
    const cm = e.parts.core?.material as THREE.MeshStandardMaterial | undefined;
    if (cm) cm.emissiveIntensity = 2.8 + Math.sin(e.time * 4) * 0.7;
  },
});

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _spot = new THREE.Vector3();

export default spiegel;
