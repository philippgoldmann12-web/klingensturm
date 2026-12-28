import * as THREE from 'three';
import type { Run, SuperDef } from './supers';
import type { Game } from './game';
import { clamp, lerp, smoothstep, TAU } from './math';
import { makeCharMaterial } from './models';
import { leg, petal, stag, sucker } from './riteModels';

export const rites: SuperDef[] = [
  {
    id: 'herd', name: 'Wilde Jagd', title: 'Die Wälder erwachen', icon: 's-herd',
    color: 0x37edbd, color2: 0xffedac,
    desc: 'Drei Reihen Geisterhirsche stürmen in deine Blickrichtung. Jede Reihe wirft die Horde weiter vor sich her.',
  },
  {
    id: 'kraken', name: 'Ruf der Tiefe', title: 'Der Abgrund greift nach dir', icon: 's-kraken',
    color: 0xcd52ff, color2: 0xff98cb,
    desc: 'Acht Krakenarme schlagen paarweise zu und ziehen ihre Beute zur Mitte. Dort bricht eine Flutwelle los.',
  },
  {
    id: 'lotus', name: 'Morgenblüte', title: 'Leben aus Licht', icon: 's-lotus',
    color: 0xff5679, color2: 0xffe185,
    desc: 'Eine Lichtblüte öffnet sich in fünf Schüben. Jeder Schub, der Gegner trifft, heilt dich. Dann fliegen die Blätter auseinander.',
  },
];

function batch(scene: THREE.Scene, geo: THREE.BufferGeometry, color: number, max: number): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, makeCharMaterial(color, 0.88), max);
  mesh.frustumCulled = mesh.visible = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  return mesh;
}

const at = (r: Run, t: number) => r.prev < t && r.t >= t;

export class Rites {
  private stags: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private petals: THREE.InstancedMesh;
  private batches: THREE.InstancedMesh[];
  private part = new THREE.Object3D();
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private trampled = [new Set<number>(), new Set<number>(), new Set<number>()];

  constructor(scene: THREE.Scene) {
    this.stags = batch(scene, stag(), 0x4effcb, 27);
    this.legs = batch(scene, leg(), 0x45ffdc, 108);
    this.arms = batch(scene, sucker(), 0xb150ff, 8 * 14);
    this.petals = batch(scene, petal(), 0xffaa4c, 24);
    this.batches = [this.stags, this.legs, this.arms, this.petals];
  }

  warmup(): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.legs.geometry, this.legs.material, 1);
    mesh.frustumCulled = false;
    return mesh;
  }

  clear(): void {
    for (const mesh of this.batches) {
      mesh.count = 0;
      mesh.visible = false;
    }
  }

  private place(mesh: THREE.InstancedMesh, x: number, y: number, z: number, yaw: number, pitch: number, size: number, length = size): void {
    this.part.position.set(x, y, z);
    this.part.rotation.set(pitch, yaw, 0, 'YXZ');
    this.part.scale.set(size, size, length);
    this.part.updateMatrix();
    mesh.setMatrixAt(mesh.count++, this.part.matrix);
  }

  update(r: Run, game: Game): void {
    const id = r.def.id;
    for (const mesh of this.batches) mesh.count = 0;
    if (r.t < r.dur) {
      if (id === 'herd') this.herd(r, game);
      if (id === 'kraken') this.kraken(r, game);
      if (id === 'lotus') this.lotus(r, game);
    }
    for (const mesh of this.batches) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private herd(r: Run, game: Game): void {
    const { t, start, def } = r;
    const fx = game.effects;
    if (r.prev === 0) {
      for (const row of this.trampled) row.clear();
      r.beamDir.set(-Math.sin(game.cameraYaw), 0, -Math.cos(game.cameraYaw));
      game.audio.motif('herd');
    }
    const { x: dx, z: dz } = r.beamDir;
    const yaw = Math.atan2(dx, dz);
    game.player.superPose = { kind: 'cast', k: smoothstep(0, 0.5, t) * (1 - smoothstep(3.2, 4, t)), phase: 0, lift: 0 };
    const hoof = t > 0.57 && t < 3.5 && t >= r.next;
    if (hoof) {
      r.next = t + 0.23;
      game.audio.motif('hoof');
      game.shake(0.13);
    }
    for (let row = 0; row < 3; row++) {
      const elapsed = t - 0.43 - row * 0.86;
      if (elapsed < 0 || elapsed > 1.88) continue;
      const front = elapsed * 22 - 7;
      const fade = smoothstep(0, 0.22, elapsed) * (1 - smoothstep(1.48, 1.88, elapsed));
      const size = fade * (row === 2 ? 1.48 : 1.16);
      if (size < 0.01) continue;
      for (let i = -4; i <= 4; i++) {
        const d = front - Math.abs(i) * 0.86;
        const x = start.x + d * dx + 3.3 * i * dz;
        const z = start.z + d * dz - 3.3 * i * dx;
        const y = game.world.heightAt(x, z);
        const phase = elapsed * 17 + 1.8 * i;
        const h = y + size * (1.34 + 0.32 * Math.max(0, Math.sin(phase)));
        this.place(this.stags, x, h, z, yaw, 0.15 * Math.cos(phase), size);
        for (const side of [-1, 1]) {
          for (const end of [-1, 1]) {
            const a = 0.7 * end * size, b = 0.21 * side * size;
            this.place(this.legs, x + a * dx + b * dz, h, z + a * dz - b * dx, yaw, end * Math.sin(phase + side * 0.43) * 0.85, size);
          }
        }
        if (hoof) {
          this.v.set(x, y + 0.12, z);
          fx.dust(this.v, 2, 0.64);
          fx.sparks(this.v, -dx, 0.24, -dz, def.color, 5, 9);
        }
      }
      // Pro Reihe genau ein Treffer, auch an den überlappenden Rändern der Laufbahnen.
      for (const e of game.enemies.list) {
        if (e.gone || this.trampled[row].has(e.id)) continue;
        const x = e.pos.x - start.x, z = e.pos.z - start.z;
        const side = Math.abs(x * dz - z * dx);
        const lane = Math.min(4, Math.round(side / 3.3));
        if (side > 15 + e.radius || Math.abs(x * dx + z * dz - front + 0.86 * lane) > 1.7 + e.radius) continue;
        this.trampled[row].add(e.id);
        game.supers.hit(game, e, r.dmg * (row === 2 ? 1.65 : 0.98), e.pos.x - dx, e.pos.z - dz, { knock: 14, launch: 5, kind: 'blunt' });
      }
    }
    if (at(r, 3.35)) {
      r.center.copy(start).addScaledVector(r.beamDir, 17);
      game.supers.blast(game, r.center, 13, r.dmg * 1.7, { launch: 12 });
      game.supers.cataclysm(game, r.center, 8, def.color, def.color2, 'earth');
    }
  }

  private kraken(r: Run, game: Game): void {
    const { t, start, def } = r;
    const fx = game.effects;
    const lift = smoothstep(0.4, 1.2, t) * (1 - smoothstep(3.28, 3.61, t));
    game.player.superPose = { kind: t < 3.3 ? 'raise' : 'plunge', k: clamp(Math.min(3 * t, (4.4 - t) * 2), 0, 1), phase: 0, lift: 2 * lift };
    if (r.prev === 0) {
      game.audio.motif('kraken');
      r.beamDir.set(-Math.sin(game.cameraYaw), 0, -Math.cos(game.cameraYaw));
    }
    for (let i = 0; i < 8; i++) {
      const angle = Math.atan2(r.beamDir.x, r.beamDir.z) + i * TAU / 8;
      const dx = Math.sin(angle), dz = Math.cos(angle);
      const time = 1.38 + (i % 4) * 0.47;
      const grow = smoothstep(0.32, 1.23, t) * (1 - smoothstep(time + 0.19, time + 0.77, t));
      if (grow < 0.01) continue;
      const slam = smoothstep(time - 0.32, time, t);
      const curl = 1 - slam;
      for (let j = 0; j < 14; j++) {
        const u = j / 13;
        const d = 2.4 + grow * u * lerp(6.6, 14.5, slam);
        const bend = curl * 2 * u * Math.sin(4 * t + u * 5 + i);
        const x = start.x + dx * d + dz * bend;
        const z = start.z + dz * d - dx * bend;
        const y = game.world.heightAt(x, z) + grow * (0.25 + curl * (7.2 * u + 2.1 * Math.sin(4.1 * u)));
        const pitch = -Math.atan2(curl * (7.2 + 8.61 * Math.cos(4.1 * u)), lerp(6.6, 14.5, slam));
        this.place(this.arms, x, y, z, angle, pitch, grow * (1.12 - 0.87 * u), grow * (1.17 - 0.34 * u));
      }
      if (!at(r, time)) continue;
      for (const e of game.enemies.list) {
        if (e.gone) continue;
        const x = e.pos.x - start.x, z = e.pos.z - start.z;
        const dist = Math.hypot(x, z);
        if (dist > 18 + e.radius || r.marked.has(e) || x * dx + z * dz < dist * Math.cos(TAU / 16)) continue;
        r.marked.add(e);
        game.supers.hit(game, e, r.dmg * 1.65, start.x, start.z, { knock: 0, kind: 'blunt' });
        e.applyStun(2.4);
        e.pull(start.x, start.z, dist * 5.3);
      }
      for (let n = 3; n < 18; n += 3) {
        this.v.set(start.x + dx * n, 0, start.z + dz * n);
        this.v.y = game.world.heightAt(this.v.x, this.v.z) + 0.16;
        if (n === 6 || n === 15) fx.ring(this.v, def.color, 0.2, n * 0.25 + 1.5, 0.42);
        fx.sparks(this.v, -dx, 0.65, -dz, def.color2, 12, 12);
      }
      game.audio.motif('lash');
      game.shake(0.45);
    }
    if (at(r, 3.6)) {
      game.supers.blast(game, start, 13, r.dmg * 2.55, { launch: 13, slow: 0.7 });
      game.supers.cataclysm(game, start, 9, def.color, def.color2, 'shock');
    }
  }

  private lotus(r: Run, game: Game): void {
    const { t, def, start } = r;
    const fx = game.effects;
    const opening = smoothstep(0.32, 2.55, t);
    const fire = smoothstep(2.96, 3.78, t);
    const grow = smoothstep(0.28, 0.84, t) * (1 - smoothstep(3.54, 3.84, t));
    game.player.superPose = { kind: 'raise', k: grow, phase: 0, lift: grow * 2.75 };
    if (r.prev === 0) game.audio.motif('lotus');
    if (grow < 0.01) return;
    for (let i = 0; i < 24; i++) {
      const inner = i >= 12;
      const a = i * TAU / 12 + (inner ? -1 : 1) * (t * 0.65 + opening * 0.87);
      const d = 0.38 + fire * (inner ? 16 : 21);
      const x = start.x + Math.sin(a) * d, z = start.z + Math.cos(a) * d;
      const y = start.y + 0.15 + (inner ? 0.36 : 0) + fire;
      const pitch = lerp(inner ? -0.91 : -0.61, inner ? -0.15 : 0.24, opening) + 0.085 * Math.sin(8 * t);
      this.place(this.petals, x, y, z, a, pitch, grow * (inner ? 0.93 : 1.52));
      if (fire > 0 && fire < 1) fx.trail(this.v.set(x, y, z), def.color2);
    }
    if (r.step < 5 && at(r, 0.72 + r.step * 0.47)) {
      const radius = 5 + r.step * 2.5;
      const n = game.supers.blast(game, start, radius, r.dmg * 0.51, { slow: 0.6, color: def.color2 });
      if (n > 0) game.healPlayer(game.player.stats.maxHp * 0.045);
      fx.shapes.shock(start, 0.5, radius, { color: def.color2, dur: 0.53, width: 0.23, boost: 1.82 });
      fx.embers(start, def.color, 25, radius * 0.5, 5);
      game.audio.motif('petal', r.step++);
    }
    if (at(r, 3)) {
      this.w.copy(start);
      this.w.y += 3;
      fx.glint(this.w.x, this.w.y, this.w.z, def.color2, 12, 0.42);
      game.supers.cataclysm(game, start, 6, def.color, def.color2, 'light');
    }
    if (fire > 0) {
      for (const e of game.enemies.list) {
        if (e.gone || r.marked.has(e) || Math.hypot(e.pos.x - start.x, e.pos.z - start.z) > 4 + fire * 18 + e.radius) continue;
        r.marked.add(e);
        game.supers.hit(game, e, r.dmg * 1.92, start.x, start.z, { launch: 6, knock: 21, kind: 'slash' });
      }
    }
  }
}
