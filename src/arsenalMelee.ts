import * as THREE from 'three';
import type { Game } from './game';
import type { Attack, Key } from './player';

export function quickAccent(game: Game, a: Attack): void {
  const p = game.player;
  const { id } = p.meleeDef;
  if (id === 'fan') game.projectiles.deflect(game, p.pos, p.meleeReach + 0.9, Math.atan2(a.dashDir.x, a.dashDir.z));
  if (id === 'bell' || id === 'trident' || id === 'fan' || id === 'claws') game.audio.motif(id, a.step);
}

export function arsenalHeavy(game: Game, a: Attack, idx: number): void {
  const p = game.player;
  const fx = game.effects;
  const { color, melee } = p.meleeDef;
  const power = melee!.heavyMult * a.scale;
  const reach = p.meleeReach * a.scale;
  const kb = p.stats.knockback;
  const dir = a.dashDir;
  const yaw = Math.atan2(dir.x, dir.z);
  const chest = p.pos.clone().setY(p.pos.y + 1.1);
  const face = { dirX: dir.x, dirZ: dir.z };
  if (a.kind === 'chime') {
    // Die Wellen bleiben am Einschlag, auch wenn man inzwischen ausweicht.
    if (!idx) {
      a.from.copy(p.pos).addScaledVector(dir, 1.25);
      a.from.y = game.world.heightAt(a.from.x, a.from.z) + 0.1;
      fx.decals.add('rune', a.from.x, a.from.z, reach * 2.8, { color, glow: true, boost: 1.4, life: 1.25, spin: -2 });
    }
    const last = idx === 2;
    const r = reach * (1.3 + 0.65 * idx);
    p.meleeHit(game, r, -2, power * (last ? 1.55 : 0.8), last ? 18 * kb : 2, last,
      { kind: 'blunt', center: a.from, launch: last ? 9 : 0, stun: last ? 1 : 0.36, quiet: true });
    fx.shapes.shock(a.from, 0.1, r, { color, width: 0.34, boost: 1.9, dur: 0.38 });
    fx.ring(a.from, 0xfff5ac, 0.3, r, 0.27);
    fx.sparks(a.from, 0, 1, 0, color, 18, 9, 1.2);
    fx.dust(a.from, 12, r * 0.5);
    if (last) {
      fx.explosion(a.from, 3.8, color, 'earth');
      game.punch(-3);
    }
    game.shake(last ? 0.8 : 0.32);
    game.audio.motif('gong', idx);
  } else if (a.kind === 'tide') {
    if (!idx) {
      const r = reach * 2.25;
      p.meleeHit(game, r, 0.51, power * 0.32, 0, false, { ...face, set: a.hitSet, kind: 'magic', stun: 0.55 });
      const tip = chest.clone().addScaledVector(dir, 2.8);
      for (const e of game.enemies.list) {
        if (e.gone || !a.hitSet.has(e.id)) continue;
        e.pull(tip.x, tip.z, 6 * Math.hypot(e.pos.x - tip.x, e.pos.z - tip.z));
      }
      for (let i = -4; i <= 4; i++) {
        const a = yaw + i * 0.25;
        const at = chest.clone().addScaledVector(new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), r);
        fx.ribbons.path([tip, at], { color, width: 0.18, life: 0.35 });
        fx.sparks(at, -Math.sin(a), 0.1, -Math.cos(a), color, 7, 17, 0.25);
      }
      fx.ring(p.pos, color, r, 1, 0.42, 0.6);
      game.audio.motif('undertow');
    } else {
      p.meleeHit(game, reach * 1.45, 0.58, power, 17 * kb, true, { ...face, kind: 'pierce', launch: 7 });
      for (const i of [-1, 0, 1]) {
        const at = chest.clone().addScaledVector(dir, reach);
        at.x += dir.z * i * 1.4;
        at.z -= dir.x * i * 1.4;
        fx.shapes.streak(chest, yaw + i * 0.3, 0, reach * 1.7, 1, { color, dur: 0.33, boost: 2 });
        fx.beam(at, color, 0.36, 4, 0.4);
        fx.burst(at, color, 12, 7, { up: 1, gravity: 11 });
      }
      game.audio.motif('trident', 3);
    }
  } else if (a.kind === 'fan') {
    p.meleeHit(game, reach, -0.2, power, 10 * kb, true, { ...face, kind: 'slash' });
    game.projectiles.deflect(game, p.pos, reach * 2, yaw);
    fx.shapes.arc(chest, yaw, -1.7, 1.7, 1, reach, { color, dur: 0.34, boost: 1.85 });
    for (let i = -3; i <= 3; i++) {
      const angle = yaw + i * 0.33;
      const d = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
      game.projectiles.spawnShot({
        kind: 'feather', origin: chest.clone().addScaledVector(d, 1.4), dir: d, speed: 26, life: 0.52,
        dmg: p.meleeDamage * power * 0.64, crit: false, pierce: 3, knock: 4, color, charged: false, onHit: { burn: 0.25 },
      });
      fx.sparks(chest, d.x, 0, d.z, color, 6, 14, 0.22);
    }
    game.audio.motif('fan', 4);
  } else if (a.kind === 'maul') {
    p.meleeHit(game, reach * 1.36, 0.12, power, 7 * kb, true, { ...face, kind: 'slash', execute: 3, launch: 5 });
    const target = chest.clone().addScaledVector(dir, 1.9);
    for (const sign of [-1, 1]) {
      for (const offset of [-0.24, 0, 0.24]) {
        const x = target.x + dir.z * offset, z = target.z - dir.x * offset;
        const v = new THREE.Vector3(dir.z * sign * 2.1, 1.5, -dir.x * sign * 2.1);
        const mid = new THREE.Vector3(x, target.y, z);
        fx.ribbons.path([mid.clone().sub(v), mid, mid.clone().add(v)], { color, width: 0.21, life: 0.36 });
      }
    }
    fx.burst(target, color, 25, 9, { up: 0.5, gravity: 12 });
    game.audio.motif('claws', 4);
  }
}

// Schlüsselposen in der lokalen Armatur, synchron zu den Trefferzeitpunkten.
export function arsenalPose(kind: 'chime' | 'maul' | 'fan' | 'tide'): Key[] {
  const pi = Math.PI;
  if (kind === 'maul') return [
    { t: 0.26, p: { ax: -2.6, ay: 1, f: -0.5, wx: pi, lax: -2.6, lay: -1, lf: -0.5, lwx: pi, lean: -0.24, hop: 0.6 } },
    { t: 0.46, snap: true, p: { ax: -1, ay: -0.8, f: -0.1, wx: pi, lax: -1, lay: 0.8, lf: -0.2, lwx: pi, lean: 0.52, hop: -0.18, stance: 1.2 } },
  ];
  if (kind === 'fan') return [
    { t: 0.25, p: { ax: -1.5, ay: -1, f: -0.4, wx: pi, twist: -0.95, hop: -0.12 } },
    { t: 0.5, snap: true, p: { ax: -1.48, ay: 1.35, f: -0.1, wx: pi, twist: 1.15, lean: 0.25, stance: 1.4 } },
  ];
  if (kind === 'tide') return [
    { t: 0.22, p: { ax: -1.5, f: -0.05, wx: pi, lean: 0.24 } },
    { t: 0.54, p: { ax: 0.22, f: -1.6, wx: pi, twist: 0.52, hop: -0.2, stance: 1 } },
    { t: 0.65, snap: true, p: { ax: -1.58, f: -0.05, wx: pi, lean: 0.48, twist: -0.42, stance: 1.32 } },
  ];
  const down = { ax: -0.6, f: 0, wx: pi - 0.6, lean: 0.54, hop: -0.21, stance: 1.4 };
  return [
    { t: 0.17, p: { ax: -3.1, f: -0.45, wx: pi, lean: -0.36, hop: 1.3 } },
    { t: 0.28, snap: true, p: down },
    { t: 0.53, p: { ...down, lean: 0.32 } },
    { t: 0.78, snap: true, p: down },
  ];
}
