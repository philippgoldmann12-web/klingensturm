import * as THREE from 'three';
import { clamp, damp, TAU } from '../math';
import { approach, bossBehaviour, choose, ease, recover, summon, turnTo, wait, yawTo, type Brain, type Script } from './common';
import type { Hazard } from './hazards';
import { falling } from './props';
import * as sfx from './sfx';

/**
 * MORREN, DER TOTENGLÖCKNER
 *
 * Sein Spiel: Takt und Lücken. Jeder Schlag auf die Glocke schickt Schallwellen
 * über das Feld. Die ersten sind geschlossen (durchsprinten), später haben sie
 * Öffnungen, die von Welle zu Welle weiterwandern – man liest sie und geht
 * hindurch, statt zu sprinten.
 */

const COLOR = 0x45e8a0;
const SAFE = 0xdffff0;

/** Sichere Sektoren schon während des Ausholens zeigen */
function previewGaps(b: Brain, gaps: number[], half: number, dur: number): void {
  for (const yaw of gaps) {
    b.game.bosses.hazards.circle({ owner: b.e, x: b.e.pos.x, z: b.e.pos.z, inner: 3, r: 17, yaw, half: half * 0.82, delay: dur, color: SAFE });
  }
}

function ring(b: Brain, gaps: number[], half: number, speed: number): void {
  const { e, game } = b;
  game.bosses.hazards.wave({ owner: e, x: e.pos.x, z: e.pos.z, from: 2.2, to: 34, speed, color: COLOR, damage: e.damage * 0.95, height: 1.7, gaps, gapHalf: half });
  game.effects.ring(e.pos, COLOR, 1, 6, 0.4, 0.8);
}

/** Totengeläut: Glockenschläge im Takt */
function* toll(b: Brain): Script {
  const { e, game } = b;
  const count = b.phase === 1 ? 2 : b.phase === 2 ? 3 : 4;
  const spacing = b.phase === 1 ? 1.75 : b.phase === 2 ? 1.3 : 1.12;
  const speed = b.phase === 3 ? 11.5 : 10.5;
  const gapN = b.phase === 1 ? 0 : 2;
  const half = b.phase === 2 ? 0.46 : 0.4;
  const base = yawTo(e, b.px, b.pz) + (Math.random() < 0.5 ? 0.85 : -0.85);
  const turn = (Math.random() < 0.5 ? -1 : 1) * (b.phase === 2 ? 0.75 : 0.62);
  const gapsAt = (i: number) => Array.from({ length: gapN }, (_, g) => base + turn * i + (g * TAU) / gapN);

  // Ausholen
  const windup = 1.05;
  b.pose = 'raise';
  if (gapN) previewGaps(b, gapsAt(0), half, windup);
  game.effects.glint(e.pos.x, e.pos.y + e.height, e.pos.z, COLOR, 4, 0.7);
  e.mem.toll = true;
  yield* wait(b, windup, (k) => {
    b.k = k;
    turnTo(b, yawTo(e, b.px, b.pz), 2);
  });
  for (let i = 0; i < count; i++) {
    b.pose = 'strike';
    e.mem.swing = 1;
    sfx.bell(game.audio, 1, i % 2 ? 1.12 : 1);
    game.shake(0.45);
    game.effects.onShockwave?.(_v.set(e.pos.x, e.pos.y + 3, e.pos.z), 0.7, 8);
    ring(b, gapsAt(i), half, speed);
    if (i < count - 1) {
      if (gapN) previewGaps(b, gapsAt(i + 1), half, spacing);
      yield* wait(b, spacing * 0.55);
      b.pose = 'raise';
      yield* wait(b, spacing * 0.45, (k) => (b.k = 0.4 + k * 0.6));
    }
  }
  e.mem.toll = false;
  yield* wait(b, 0.45);
  yield* recover(b, b.phase === 3 ? 1.5 : 2.1, 5);
}

/** Geisterglocken stürzen auf den Spieler */
function* bellDrop(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const count = b.phase === 1 ? 2 : b.phase === 2 ? 4 : 5;
  b.pose = 'point';
  sfx.bell(game.audio, 0.5, 1.6);
  yield* wait(b, 0.35, (k) => (b.k = k));
  for (let i = 0; i < count; i++) {
    // die zweite zielt dorthin, wohin man läuft
    const lead = i % 2 ? 0.55 : 0;
    const p = game.player.pos;
    const x = p.x + game.player.vel.x * lead;
    const z = p.z + game.player.vel.z * lead;
    const y = game.world.heightAt(x, z);
    const delay = 1.05;
    hz.add(falling(game.scene, e, 'bell', x, y, z, delay, { height: 14, scale: 1.6, stay: 0.35 }));
    hz.circle({
      owner: e,
      x,
      z,
      r: 3.5,
      delay,
      color: COLOR,
      damage: e.damage * 1.05,
      onImpact: (g) => {
        _v.set(x, y, z);
        g.effects.explosion(_v, 3.6, COLOR, 'shock');
        sfx.bell(g.audio, 0.7, 1.35);
        g.shake(0.35);
      },
    });
    yield* wait(b, b.phase === 3 ? 0.52 : 0.66, () => turnTo(b, yawTo(e, b.px, b.pz), 2.5));
  }
  yield* recover(b, 1.5, 5);
}

/** Klöppelhieb: breiter Halbkreis vor ihm */
function* swing(b: Brain): Script {
  const { e, game } = b;
  const yaw = yawTo(e, b.px, b.pz);
  const dur = 0.9;
  game.bosses.hazards.circle({ owner: e, x: e.pos.x, z: e.pos.z, r: 7.4, yaw, half: 1.75, delay: dur, color: COLOR, damage: e.damage * 1.2 });
  game.audio.warn();
  b.pose = 'windup';
  yield* wait(b, dur, (k) => {
    b.k = k;
    b.face = yaw;
  });
  b.pose = 'sweep';
  game.effects.slash(e.pos, yaw, 7, COLOR, -1, 0.4, 1);
  game.audio.heavySwing();
  game.shake(0.45);
  yield* wait(b, 0.4, (k) => (b.k = k));
  yield* recover(b, 1.0, 5);
}

/** Sog: er zieht alles zur Glocke und lässt sie dann bersten */
function* requiem(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const dur = 2.4;
  b.pose = 'raise';
  e.mem.toll = true;
  game.audio.vortex();
  hz.circle({
    owner: e,
    x: e.pos.x,
    z: e.pos.z,
    r: 9.5,
    delay: dur,
    color: COLOR,
    damage: e.damage * 1.5,
    onImpact: (g) => {
      sfx.bell(g.audio, 1.2, 0.75);
      g.effects.explosion(e.pos, 9, COLOR, 'shock');
      g.shake(1);
      g.screenFlash(0xc8ffe0, 0.2);
    },
  });
  let t = 0;
  let fx = 0;
  const pull: Hazard = {
    owner: e,
    update: (dt, g) => {
      t += dt;
      const p = g.player;
      const dx = e.pos.x - p.pos.x;
      const dz = e.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.6 && d < 30 && !p.dead) {
        const s = 3.6 * clamp(t / 0.5, 0, 1) * dt;
        p.pos.x += (dx / d) * s;
        p.pos.z += (dz / d) * s;
      }
      fx -= dt;
      if (fx <= 0) {
        fx = 0.06;
        const a = Math.random() * TAU;
        const r = 7 + Math.random() * 7;
        const x = e.pos.x + Math.sin(a) * r;
        const z = e.pos.z + Math.cos(a) * r;
        g.effects.emit({ x, y: g.world.heightAt(x, z) + 0.4 + Math.random() * 1.4, z, vx: -Math.sin(a) * r * 1.5, vz: -Math.cos(a) * r * 1.5, vy: 0.4, life: 0.55, size: 0.16, color: COLOR, boost: 2.4 });
      }
      return t < dur;
    },
    threatens: () => false,
    free: () => {},
  };
  hz.add(pull);
  yield* wait(b, dur, (k) => (b.k = k));
  e.mem.toll = false;
  e.mem.swing = 1.6;
  b.pose = 'strike';
  yield* wait(b, 0.5);
  // nach dem Geläut ist er erschöpft
  b.pose = 'kneel';
  e.takenMul = 1.4;
  try {
    yield* wait(b, 2.4);
  } finally {
    e.takenMul = 1;
  }
}

function wraiths(b: Brain): number {
  let n = 0;
  for (const o of b.game.enemies.list) if (!o.dead && o.type === 'wraith') n++;
  return n;
}

const glockner = bossBehaviour({
  init(b) {
    b.e.burrowed = true;
    b.e.parts.visual.visible = false;
    b.e.blob.visible = false;
  },

  *intro(b) {
    const { e, game } = b;
    const p = game.player.pos;
    b.face = yawTo(e, p.x, p.z);
    // drei Schläge, dann steigt er aus dem Boden
    for (let i = 0; i < 3; i++) {
      sfx.bell(game.audio, 0.7 + i * 0.25, 0.8);
      game.effects.ring(e.pos, COLOR, 1, 9 + i * 4, 0.9, 0.9);
      game.effects.beam(e.pos, COLOR, 1.2 + i * 0.5, 14, 0.8);
      game.shake(0.2 + i * 0.12);
      yield* wait(b, 0.62);
    }
    e.burrowed = false;
    e.parts.visual.visible = true;
    e.blob.visible = true;
    game.audio.erupt();
    let fx = 0;
    yield* wait(b, 1.5, (k) => {
      b.pose = 'rise';
      b.k = k;
      b.face = yawTo(e, p.x, p.z);
      fx -= b.dt;
      if (fx <= 0) {
        fx = 0.08;
        game.effects.dust(e.pos, 4, 2.4, 0x2a3a34, 1.8, 0.6);
        game.effects.embers(e.pos, COLOR, 4, 2.4, 3);
        game.shake(0.18);
      }
    });
    b.pose = 'raise';
    yield* wait(b, 0.45, (k) => (b.k = k));
    e.mem.swing = 1.4;
    b.pose = 'strike';
    sfx.bell(game.audio, 1.3, 1);
    game.effects.ring(e.pos, SAFE, 1, 20, 0.9, 0.9);
    game.shake(0.8);
    yield* wait(b, 0.6);
  },

  *transition(b) {
    const { e, game } = b;
    e.shielded = true;
    e.takenMul = 1;
    e.mem.toll = false;
    game.bosses.hazards.clearOwner(e);
    b.pose = 'raise';
    game.audio.chant();
    game.effects.ring(e.pos, COLOR, 1, 12, 1.1, 0.95);
    yield* wait(b, 0.9, (k) => {
      b.k = k;
      if (Math.random() < b.dt * 30) game.effects.embers(e.pos, COLOR, 4, 3.5, 4.5);
    });
    e.mem.swing = 1.6;
    b.pose = 'strike';
    sfx.bell(game.audio, 1.3, b.phase === 3 ? 0.8 : 0.9);
    game.shake(0.8);
    game.effects.explosion(e.pos, 6, COLOR, 'shock');
    if (wraiths(b) < 3) summon(b, 'wraith', b.phase + 1, 6);
    game.audio.raise();
    if (b.phase === 3) e.baseGlow.setRGB(0.02, 0.1, 0.06);
    yield* wait(b, 0.9);
    b.last = '';
  },

  *attack(b) {
    const close = b.dist < 7;
    const pick = choose(b, [
      ['toll', 5],
      ['drop', close ? 1.5 : 4],
      ['swing', close ? 6 : 0],
      ['requiem', b.phase >= 3 ? 3.5 : 0],
    ]);
    if (pick === 'swing') yield* swing(b);
    else if (pick === 'drop') yield* bellDrop(b);
    else if (pick === 'requiem') yield* requiem(b);
    else {
      let t = 0;
      while (b.dist > 14 && t < 2.2) {
        t += b.dt;
        approach(b, 12, 2);
        yield;
      }
      yield* toll(b);
    }
  },

  animate(b, dt) {
    const { e } = b;
    const p = e.parts;
    const t = e.time;
    const v = p.visual;
    const mem = e.mem;
    const pose = b.pose;
    const bell = (mem.bell ??= v.getObjectByName('bell')) as THREE.Object3D;
    const skirt = (mem.skirt ??= v.getObjectByName('skirt')) as THREE.Object3D;
    // die Glocke pendelt nach jedem Schlag aus
    mem.swing = Math.max(0, (mem.swing ?? 0) - dt * 0.55);
    const sway = pose === 'walk' ? Math.sin(t * 3.4) * 0.14 : Math.sin(t * 1.3) * 0.05;
    bell.rotation.x = Math.sin(t * 8.5) * mem.swing * 0.34 + sway * 0.6;
    bell.rotation.z = Math.sin(t * 6.1) * mem.swing * 0.12 + (mem.toll ? Math.sin(t * 19) * 0.04 : sway * 0.4);

    let lean = 0.22 + Math.sin(t * 1.7) * 0.02;
    let armR = -0.25 + Math.sin(t * 1.4) * 0.05;
    let armL = -0.15 - Math.sin(t * 1.4) * 0.05;
    let foreR = -0.45;
    let foreL = -0.35;
    let headX = -0.15;
    let y = Math.sin(t * 2.2) * 0.06;
    let spread = 0;
    if (pose === 'walk') {
      y = Math.abs(Math.sin(t * 3.4)) * 0.16;
      armL = Math.sin(t * 3.4) * 0.35 - 0.2;
    } else if (pose === 'raise') {
      lean = 0.02;
      armR = -2.6 - b.k * 0.35;
      foreR = -0.6;
      armL = -1.5 - b.k * 0.5;
      foreL = -0.5;
      spread = 0.5;
      headX = -0.4;
    } else if (pose === 'strike') {
      lean = 0.5;
      armR = -0.6;
      foreR = -0.2;
      armL = -0.5;
      headX = 0.15;
    } else if (pose === 'windup') {
      lean = 0.15;
      armR = -1.5;
      foreR = -0.4;
      spread = 1.25 * b.k;
    } else if (pose === 'sweep') {
      lean = 0.42;
      armR = -1.4;
      spread = -0.7;
    } else if (pose === 'point') {
      armL = -2.4 * b.k;
      foreL = -0.1;
      headX = -0.35;
    } else if (pose === 'kneel') {
      lean = 0.72;
      y = -0.75;
      armR = -0.3;
      armL = -0.1;
      headX = 0.45;
    }
    const k = 1 - Math.exp(-(pose === 'strike' || pose === 'sweep' ? 22 : 9) * dt);
    if (p.torso) p.torso.rotation.x += (lean - p.torso.rotation.x) * k;
    if (p.armR) {
      p.armR.rotation.x += (armR - p.armR.rotation.x) * k;
      p.armR.rotation.z += ((pose === 'sweep' || pose === 'windup' ? spread : 0.12 + spread * 0.5) - p.armR.rotation.z) * k;
    }
    if (p.armL) {
      p.armL.rotation.x += (armL - p.armL.rotation.x) * k;
      p.armL.rotation.z += (-(0.12 + (pose === 'raise' ? spread : 0)) - p.armL.rotation.z) * k;
    }
    ease(p.foreR, 'x', foreR, 12, dt);
    ease(p.foreL, 'x', foreL, 12, dt);
    if (p.head) {
      ease(p.head, 'x', headX, 8, dt);
      p.head.rotation.y = Math.sin(t * 0.8) * 0.2;
    }
    skirt.rotation.z = Math.sin(t * 1.9) * 0.025;
    skirt.scale.y = damp(skirt.scale.y, pose === 'kneel' ? 0.75 : 1, 8, dt);
    const rise = pose === 'rise' ? Math.pow(1 - b.k, 2) * -7.5 : 0;
    v.position.y = y + rise;
    const cm = (p.core?.material as THREE.MeshStandardMaterial | undefined) ?? null;
    if (cm) cm.emissiveIntensity = mem.toll ? 4 + Math.sin(t * 16) : 1.8 + Math.sin(t * 2.6) * 0.5;
  },
});

const _v = new THREE.Vector3();

export default glockner;
