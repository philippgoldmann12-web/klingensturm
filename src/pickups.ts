import * as THREE from 'three';
import type { Game } from './game';
import { TAU, clamp } from './math';
import { material, type MatId } from './meta';
import { makeGlowTexture } from './textures';
import { lightPillar } from './vfx/magic';

/** Material, das ein Gegner fallen gelassen hat. */
interface Loot {
  group: THREE.Group;
  body: THREE.Mesh;
  glow: THREE.Sprite;
  beam: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mat: MatId;
  n: number;
  age: number;
  attract: boolean;
}

const MAX_LOOT = 90;
/** Ab hier gilt etwas als fern (nur Koop) */
const FAR = 15;

interface Orb {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  value: number;
  kind: 'xp' | 'heal';
  age: number;
  attract: boolean;
  phase: number;
  collectT: number;
  /** wird gerade von einem Schlundauge angesaugt */
  held: boolean;
}

export class PickupManager {
  private orbs: Orb[] = [];
  private geo = new THREE.OctahedronGeometry(0.17, 0);
  private tmpTarget = new THREE.Vector3();
  private pickupSoundCd = 0;
  private loot: Loot[] = [];
  private lootPool: Loot[] = [];
  private glowTex = makeGlowTexture();
  private lootStyle = new Map<MatId, { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; glow: THREE.SpriteMaterial; beam: THREE.Mesh }>();
  private clock = 0;

  constructor(private scene: THREE.Scene) {}

  private styleOf(id: MatId) {
    let s = this.lootStyle.get(id);
    if (!s) {
      const color = material(id).color;
      let geo: THREE.BufferGeometry;
      if (id === 'stahl') {
        // Barren: oben schmaler als unten
        geo = new THREE.CylinderGeometry(0.17, 0.25, 0.17, 4, 1);
        geo.rotateY(Math.PI / 4);
        geo.scale(1.5, 1, 0.85);
      } else if (id === 'glas') geo = new THREE.OctahedronGeometry(0.2, 1);
      else geo = new THREE.IcosahedronGeometry(0.25, 0);
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: id === 'stahl' ? 0.35 : 0.9, roughness: 0.3, metalness: id === 'stahl' ? 0.9 : 0.2, flatShading: true });
      const glow = new THREE.SpriteMaterial({ map: this.glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: id === 'stahl' ? 0.3 : 0.55 });
      this.lootStyle.set(id, (s = { geo, mat, glow, beam: lightPillar(color, id === 'kern' ? 0.8 : 0.34) }));
    }
    return s;
  }

  /** Lässt `n` Einheiten eines Materials fallen. */
  spawnLoot(pos: THREE.Vector3, mat: MatId, n: number): void {
    if (n <= 0) return;
    // zu viel am Boden: auf einen liegenden Haufen derselben Sorte draufpacken
    if (this.loot.length >= MAX_LOOT) {
      const same = this.loot.find((l) => l.mat === mat);
      if (same) {
        same.n += n;
        return;
      }
    }
    const style = this.styleOf(mat);
    let l = this.lootPool.pop();
    if (!l) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(style.geo, style.mat);
      const glow = new THREE.Sprite(style.glow);
      const beam = style.beam.clone();
      group.add(body, glow, beam);
      l = { group, body, glow, beam, pos: new THREE.Vector3(), vel: new THREE.Vector3(), mat, n, age: 0, attract: false };
    }
    l.body.geometry = style.geo;
    l.body.material = style.mat;
    l.glow.material = style.glow;
    l.beam.material = style.beam.material;
    l.mat = mat;
    l.n = n;
    l.age = 0;
    l.attract = false;
    l.pos.set(pos.x, pos.y + 1, pos.z);
    const a = Math.random() * TAU;
    l.vel.set(Math.cos(a) * (1 + Math.random() * 2.5), 4 + Math.random() * 3, Math.sin(a) * (1 + Math.random() * 2.5));
    const big = 1 + Math.min(0.8, Math.log2(n) * 0.16);
    l.body.scale.setScalar(big);
    l.glow.scale.setScalar(1 + big * 0.3);
    l.beam.scale.set(0.08, mat === 'kern' ? 4.5 : mat === 'stahl' ? 1.3 : 2.4, 0.08);
    l.group.position.copy(l.pos);
    this.scene.add(l.group);
    this.loot.push(l);
  }

  /** Nach einer Welle fliegt alles, was noch liegt, zum Spieler. */
  collectAllLoot(): void {
    for (const l of this.loot) l.attract = true;
  }

  private updateLoot(dt: number, game: Game): void {
    this.clock += dt;
    for (const s of this.lootStyle.values()) (s.beam.material as THREE.ShaderMaterial).uniforms.uTime.value = this.clock;
    const player = game.player;
    const magnet = player.stats.magnet * 1.4;
    for (let i = this.loot.length - 1; i >= 0; i--) {
      const l = this.loot[i];
      l.age += dt;
      const dx = player.pos.x - l.pos.x;
      const dy = player.pos.y + 1 - l.pos.y;
      const dz = player.pos.z - l.pos.z;
      const dist = Math.hypot(dx, dy, dz) || 0.0001;
      const ground = game.world.heightAt(l.pos.x, l.pos.z) + 0.34;
      if (l.attract && l.age > 0.45) {
        const step = (6 + (l.age - 0.45) * 34) * dt;
        if (step >= dist - 0.8) {
          game.collectMaterial(l.mat, l.n);
          game.effects.burst(l.pos, material(l.mat).color, 6, 3, { up: 0.8, life: 0.35, size: 0.1, gravity: 0 });
          this.scene.remove(l.group);
          this.lootPool.push(l);
          this.loot.splice(i, 1);
          continue;
        }
        l.pos.x += (dx / dist) * step;
        l.pos.y += (dy / dist) * step;
        l.pos.z += (dz / dist) * step;
      } else {
        if (l.age < 0.9 && !l.attract) {
          l.vel.y -= 18 * dt;
          l.pos.addScaledVector(l.vel, dt);
          if (l.pos.y < ground) {
            l.pos.y = ground;
            l.vel.y = Math.abs(l.vel.y) * 0.35;
            l.vel.x *= 0.55;
            l.vel.z *= 0.55;
          }
        }
        if (l.age > 0.35 && !player.dead && dist < magnet) l.attract = true;
        else if (this.fetch && l.age > 1 && dist > FAR) l.attract = true;
      }
      l.group.position.copy(l.pos);
      l.body.rotation.y += dt * 2.2;
      l.beam.visible = !l.attract && l.age > 0.6;
    }
  }

  spawnOrb(pos: THREE.Vector3, kind: 'xp' | 'heal', value: number): void {
    let o = this.orbs.find((x) => !x.active);
    if (!o) {
      if (this.orbs.length >= 280) o = this.orbs[0];
      else {
        const mat = new THREE.MeshBasicMaterial({
          color: 0xffd36e,
          transparent: true,
          opacity: 1,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });
        const mesh = new THREE.Mesh(this.geo, mat);
        mesh.visible = false;
        mesh.frustumCulled = false;
        this.scene.add(mesh);
        o = {
          active: false,
          mesh,
          mat,
          pos: new THREE.Vector3(),
          vel: new THREE.Vector3(),
          value: 0,
          kind: 'xp',
          age: 0,
          attract: false,
          phase: 0,
          collectT: 0,
          held: false,
        };
        this.orbs.push(o);
      }
    }
    const a = Math.random() * TAU;
    const rr = Math.random() * 0.6;
    o.active = true;
    o.kind = kind;
    o.value = value;
    o.pos.set(pos.x + Math.cos(a) * rr, pos.y + 0.9 + Math.random() * 0.5, pos.z + Math.sin(a) * rr);
    o.vel.set((Math.random() - 0.5) * 4.5, 3.5 + Math.random() * 3.5, (Math.random() - 0.5) * 4.5);
    o.age = 0;
    o.attract = false;
    o.phase = Math.random() * TAU;
    o.collectT = 0;
    o.held = false;
    o.mat.color.setHex(kind === 'xp' ? 0xffd36e : 0x7dffb0);
    o.mat.opacity = 1;
    o.mesh.scale.setScalar(kind === 'xp' ? 1 : 1.35);
    o.mesh.position.copy(o.pos);
    o.mesh.visible = true;
  }

  /** Zerstäubt einen XP-Wert in mehrere Orbs. */
  spawnXpBurst(pos: THREE.Vector3, total: number, count: number): void {
    const n = Math.max(1, Math.min(count, 10));
    const each = Math.max(1, Math.round(total / n));
    for (let i = 0; i < n; i++) this.spawnOrb(pos, 'xp', each);
  }

  /** Koop: was fern vom eigenen Helden fällt, kommt von selbst (dort kämpft ein Mitspieler) */
  fetch = false;

  update(dt: number, game: Game): void {
    this.updateLoot(dt, game);
    const player = game.player;
    this.pickupSoundCd = Math.max(0, this.pickupSoundCd - dt);
    const tx = player.pos.x;
    const ty = player.pos.y + 1.0;
    const tz = player.pos.z;
    const magnet = player.stats.magnet;

    for (const o of this.orbs) {
      if (!o.active) continue;
      o.age += dt;

      if (o.collectT > 0) {
        o.collectT -= dt;
        const k = clamp(o.collectT / 0.15, 0, 1);
        o.mesh.scale.setScalar(k * 0.8);
        o.mat.opacity = k;
        if (o.collectT <= 0) {
          o.active = false;
          o.mesh.visible = false;
        }
        continue;
      }

      const dx = tx - o.pos.x;
      const dy = ty - o.pos.y;
      const dz = tz - o.pos.z;
      const dist = Math.hypot(dx, dy, dz) || 0.0001;

      if (o.held) {
        o.held = false;
      } else if (!o.attract) {
        // kurzer Aufprall-Physikflug
        if (o.age < 0.4) {
          o.vel.y -= 18 * dt;
          o.pos.addScaledVector(o.vel, dt);
          const ground = game.world.heightAt(o.pos.x, o.pos.z) + 0.5;
          if (o.pos.y < ground) {
            o.pos.y = ground;
            o.vel.y = Math.abs(o.vel.y) * 0.35;
            o.vel.x *= 0.6;
            o.vel.z *= 0.6;
          }
        } else {
          const ground = game.world.heightAt(o.pos.x, o.pos.z) + 0.75;
          o.pos.y += (ground + Math.sin(o.age * 3 + o.phase) * 0.14 - o.pos.y) * Math.min(1, dt * 8);
        }
        if (o.age > 0.25 && dist < magnet * (o.kind === 'heal' ? 0.55 : 1)) {
          o.attract = true;
        } else if (this.fetch && o.age > 0.9 && dist > FAR) {
          // kommt aus der Ferne, aber nicht schneller als aus der Nähe
          o.attract = true;
        }
      } else {
        const speed = 7 + (o.age - 0.25) * 26;
        const step = speed * dt;
        if (step >= dist - 0.9) {
          // einsammeln
          if (o.kind === 'xp') {
            player.gainXp(o.value);
            if (this.pickupSoundCd <= 0) {
              game.audio.pickup();
              this.pickupSoundCd = 0.045;
            }
          } else {
            game.healPlayer(player.stats.maxHp * o.value);
          }
          game.relics.onPickup(game, o.kind);
          o.collectT = 0.15;
          o.mesh.visible = true;
          o.mesh.position.copy(o.pos);
          game.effects.burst(o.pos, o.kind === 'xp' ? 0xffd36e : 0x7dffb0, 3, 2.5, {
            up: 0.8,
            life: 0.3,
            size: 0.09,
            gravity: 0,
          });
          continue;
        }
        const inv = 1 / dist;
        o.pos.x += dx * inv * step;
        o.pos.y += dy * inv * step;
        o.pos.z += dz * inv * step;
      }

      o.mesh.position.copy(o.pos);
      o.mesh.rotation.y += dt * 2.6;
      o.mesh.rotation.x = Math.sin(o.age * 2 + o.phase) * 0.4;
      const pulse = 1 + Math.sin(o.age * 5 + o.phase) * 0.12;
      o.mesh.scale.setScalar((o.kind === 'xp' ? 1 : 1.35) * pulse);
    }
  }

  /**
   * Saugt freie Erfahrungs-Orbs im Umkreis zu einem Punkt (Schlundauge).
   * Gibt zurück, wie viel Erfahrung dabei geschluckt wurde.
   */
  drain(at: THREE.Vector3, radius: number, dt: number): number {
    let got = 0;
    for (const o of this.orbs) {
      if (!o.active || o.attract || o.collectT > 0 || o.kind !== 'xp' || o.age < 0.4) continue;
      const dx = at.x - o.pos.x;
      const dy = at.y - o.pos.y;
      const dz = at.z - o.pos.z;
      const d = Math.hypot(dx, dy, dz) || 0.0001;
      if (d > radius) continue;
      if (d < 0.7) {
        got += o.value;
        o.collectT = 0.15;
        continue;
      }
      const step = Math.min(d, (3 + (radius - d) * 1.4) * dt);
      o.pos.x += (dx / d) * step;
      o.pos.y += (dy / d) * step;
      o.pos.z += (dz / d) * step;
      o.held = true;
    }
    return got;
  }

  clear(): void {
    for (const l of this.loot) {
      this.scene.remove(l.group);
      this.lootPool.push(l);
    }
    this.loot.length = 0;
    for (const o of this.orbs) {
      o.active = false;
      o.mesh.visible = false;
    }
  }
}
