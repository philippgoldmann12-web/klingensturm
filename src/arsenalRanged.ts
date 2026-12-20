import * as THREE from 'three';
import type { Game } from './game';
import type { Enemy } from './enemies';
import type { ShotOpts } from './projectiles';
import type { WeaponDef } from './weapons';

interface Thicket {
  center: THREE.Vector3;
  radius: number;
  dmg: number;
  ticks: number;
  next: number;
}

export class ArsenalRanged {
  private fields: Thicket[] = [];
  private marks = new Map<Enemy, { hits: number; left: number }>();

  clear(): void {
    this.fields.length = 0;
    this.marks.clear();
  }

  accent(game: Game, def: WeaponDef, origin: THREE.Vector3, full: boolean): void {
    const id = def.id;
    if (id === 'harp' || id === 'horn' || id === 'drill' || id === 'briar') game.audio.motif(id, +full);
    if (id === 'horn') {
      game.effects.smoke(origin, 6, 0.28);
      game.effects.sparks(origin, game.aimDir.x, game.aimDir.y, game.aimDir.z, def.color, 18, 12, 0.38);
    }
  }

  // Nach dem Zusammenstellen der Salve: Wachposten und Mehrfachschuss behalten ihre eigenen Werte.
  modify(game: Game, def: WeaponDef, aim: THREE.Vector3, index: number, count: number, shot: ShotOpts): ShotOpts {
    const { color, origin, dir, onStrike, onEnd, dmg } = shot;
    if (def.id === 'harp') {
      const side = index - (count - 1) / 2;
      if (side) {
        const at = origin.clone();
        const scale = 1.15 * side / (Math.hypot(dir.x, dir.z) || 1);
        at.x += dir.z * scale;
        at.z -= dir.x * scale;
        at.y += Math.abs(side) * 0.44;
        game.effects.ribbons.path([origin, at], { color, width: 0.09, life: 0.25 });
        game.effects.glint(at.x, at.y, at.z, color, 1.1, 0.18);
        shot.origin = at;
        dir.subVectors(aim, at).normalize();
      }
    } else if (def.id === 'horn') {
      shot.life = 0.28;
      shot.knock = 2;
      shot.dir.y += 0.04 * Math.sin(index * 2.4);
    } else if (def.id === 'drill') {
      shot.knock = 1;
      shot.onStrike = (e, pos) => {
        onStrike?.(e, pos);
        const mark = this.marks.get(e);
        const hits = (mark?.hits ?? 0) + 1;
        if (hits === 3) {
          this.marks.delete(e);
          game.effects.ring(e.pos, 0xffffff, 0.3, 3.1, 0.3);
          game.projectiles.explodeAt(game, pos, 2.65, dmg * 2.4, color, undefined, undefined, 'shock');
          game.audio.motif('fracture');
        } else if (!e.dead) {
          this.marks.set(e, { hits, left: mark?.left ?? 2 });
          game.audio.motif('mark', hits);
        }
      };
    } else if (def.id === 'briar') {
      let rooted = false;
      const root = (at: THREE.Vector3) => {
        if (rooted) return;
        rooted = true;
        const center = at.clone().setY(game.world.heightAt(at.x, at.z) + 0.08);
        const radius = shot.charged ? 4.1 : 2.6;
        if (this.fields.length >= 8) this.fields.shift();
        this.fields.push({ center, radius, dmg: dmg * 0.25, next: 0, ticks: 7 });
        game.effects.decals.add('crack', at.x, at.z, radius * 2, { color, glow: true, boost: 1.9, life: 2.4, grow: true });
        game.effects.ring(center, color, 0.2, radius, 0.5);
        game.audio.motif('root');
      };
      shot.onStrike = (e, pos) => {
        root(pos);
        onStrike?.(e, pos);
      };
      shot.onEnd = (pos, e) => {
        root(pos);
        onEnd?.(pos, e);
      };
    }
    return shot;
  }

  update(dt: number, game: Game): void {
    for (const [e, mark] of this.marks) {
      mark.left -= dt;
      if (mark.left <= 0 || e.gone) {
        this.marks.delete(e);
        continue;
      }
      const a = game.cameraYaw;
      for (let i = 0; i < mark.hits; i++) {
        const d = (i - 0.5) * 0.4;
        game.effects.glint(e.pos.x + Math.cos(a) * d, e.pos.y + e.height + 0.2, e.pos.z - Math.sin(a) * d, 0xce86ff, 0.44, 0.06);
      }
    }
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const field = this.fields[i];
      field.next -= dt;
      if (field.next > 0) continue;
      field.next += 0.35;
      const { center, radius, dmg } = field;
      for (const e of game.enemies.list) {
        if (e.gone || Math.hypot(e.pos.x - center.x, e.pos.z - center.z) > radius + e.radius) continue;
        e.applySlow(0.65, 0.55);
        game.damageEnemy(e, dmg, false, 0, 0, 0, 'dot');
      }
      const color = 0x73ff9a;
      game.effects.embers(center, color, 10, radius, 2.6);
      for (let j = 0; j < 5; j++) {
        const a = j * 1.257 + field.ticks * 0.54;
        const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        const start = center.clone().addScaledVector(d, radius * 0.5);
        const bend = center.clone().addScaledVector(d, radius);
        bend.y += 0.32;
        const tip = center.clone().addScaledVector(d, radius * 0.87);
        tip.y += 1.25;
        game.effects.ribbons.path([start, bend, tip], { color, width: 0.15, life: 0.48 });
      }
      if (--field.ticks === 0) this.fields.splice(i, 1);
    }
  }
}
