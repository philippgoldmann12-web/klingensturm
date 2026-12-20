import { ArsenalRanged } from './arsenalRanged';
import * as THREE from 'three';
import type { Enemy } from './enemies';
import type { Game } from './game';
import { modById } from './forge';
import { clamp, lerp, TAU } from './math';
import { makeCharMaterial } from './models';
import type { ShotOpts } from './projectiles';
import { makeGlowTexture } from './textures';
import { lightPillar, runeDisc, spectralMaterial, vortexDisc } from './vfx/magic';
import type { Ribbon, Ribbons } from './vfx/ribbon';
import type { WeaponDef } from './weapons';
import { heightAt } from './world';

/**
 * Laufzeit der Fernkampf-Mutationen: Sprungschuss, Rückruf-Splitter, Wachposten,
 * Dauerstrahl, Sternenregen, Harpunenzug, Singularität und Seelenfessel.
 */

const C = {
  warp: modById('warp').color,
  rueckruf: modById('rueckruf').color,
  wache: modById('wache').color,
  regen: modById('regen').color,
  harpune: modById('harpune').color,
  loch: modById('loch').color,
  fessel: modById('fessel').color,
  mine: modById('mine').color,
  schild: modById('schild').color,
  komet: modById('komet').color,
};

const MAX_MINES = 10;
const MINE_FUSE = 0.45;
const MINE_LIFE = 25;
const MAX_WARDS = 12;

export type ShotHooks = Pick<ShotOpts, 'onStrike' | 'onEnd'>;

interface Shard {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  e: Enemy | null;
  off: THREE.Vector3;
  dmg: number;
  color: number;
  t: number;
  flying: boolean;
  hit: Set<number>;
  trail: Ribbon | null;
}

interface Turret {
  def: WeaponDef;
  group: THREE.Group;
  model: THREE.Group;
  ring: THREE.Mesh;
  pillar: THREE.Mesh;
  crystals: THREE.Group;
  pos: THREE.Vector3;
  t: number;
  cd: number;
}

interface Yank {
  e: Enemy | null;
  from: THREE.Vector3;
  to: THREE.Vector3;
  anchor: THREE.Vector3;
  t: number;
  fx: number;
  rope: Ribbon;
}

interface Hole {
  group: THREE.Group;
  pos: THREE.Vector3;
  t: number;
  dmg: number;
  fx: number;
}

interface Drop {
  t: number;
  pos: THREE.Vector3;
  run: () => void;
}

const MAX_SHARDS = 40;
const MAX_TURRETS = 3;
const TURRET_LIFE = 15;
const MAX_LINKS = 10;
const HOLE_DUR = 1.35;

interface Mine {
  mesh: THREE.Group;
  glow: THREE.Sprite;
  from: THREE.Vector3;
  to: THREE.Vector3;
  pos: THREE.Vector3;
  t: number;
  dmg: number;
  def: WeaponDef;
}

/** Ein Geschoss, das den Schützen umkreist (Sternenschild). */
interface Ward {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  dmg: number;
  color: number;
  charges: number;
  hit: Map<number, number>;
  trail: Ribbon;
}

interface Comet {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  travelled: number;
  dmg: number;
  def: WeaponDef;
  hit: Set<number>;
  trails: Ribbon[];
  t: number;
}

export class ForgeRanged {
  readonly arsenal = new ArsenalRanged();
  private mines: Mine[] = [];
  private wards: Ward[] = [];
  private comets: Comet[] = [];
  private wardAngle = 0;
  private splitBudget = 8;
  private mineGeo = new THREE.IcosahedronGeometry(0.27, 0);
  private mineShell = new THREE.MeshStandardMaterial({ color: 0x241c22, roughness: 0.45, metalness: 0.8, flatShading: true, emissive: 0x3a0c08 });
  private spikeGeo = new THREE.ConeGeometry(0.06, 0.24, 5);
  private shards: Shard[] = [];
  private turrets: Turret[] = [];
  private yanks: Yank[] = [];
  private yankCd = new Map<number, number>();
  private holes: Hole[] = [];
  private drops: Drop[] = [];
  private links = new Map<number, { e: Enemy; t: number }>();
  private echoDmg: { from: number; amount: number }[] = [];
  private holeCd = 0;
  private warpCd = 0;
  private plantCd = 0;
  private clock = 0;
  private glowTex = makeGlowTexture();

  private linkBars: Ribbon[] = [];
  private linkDiscs: THREE.Mesh[] = [];
  private linkFx = 0;

  // Strahl
  /** äußerer Schein, heißer Kern und zwei Wendeln – entstehen beim ersten Schuss */
  private beamBands: Ribbon[] = [];
  private beamMuzzle: THREE.Mesh;
  private beamTip: THREE.Sprite;
  private beamRoot: THREE.Sprite;
  private beamRamp = 0;
  private beamTick = 0;
  private beamOn = false;
  private beamSound = 0;
  private beamHooks = new Map<number, number>();

  // Zielkreis (Sternenregen)
  private marker: THREE.Group;

  private turretModels = new Map<string, THREE.Group>();
  private crystalGeo = new THREE.OctahedronGeometry(0.13);
  private crystalMat = spectralMaterial(C.wache, 0.85, 2);
  private shardMat = spectralMaterial(C.rueckruf, 0.85, 2.2);
  private ribbons!: Ribbons;
  private holeTpl: THREE.Group | null = null;

  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private shardGeo = new THREE.OctahedronGeometry(0.24);

  constructor(private scene: THREE.Scene) {
    this.beamMuzzle = runeDisc(0xffffff, 0.55, 1.2);
    // Kreis steht quer zum Strahl (lokale +Z-Achse)
    this.beamMuzzle.geometry = new THREE.PlaneGeometry(2, 2);
    this.beamMuzzle.visible = false;
    this.beamMuzzle.frustumCulled = false;
    (this.beamMuzzle.material as THREE.MeshBasicMaterial).side = THREE.DoubleSide;
    scene.add(this.beamMuzzle);

    const sprite = () => new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.beamTip = sprite();
    this.beamRoot = sprite();
    for (const o of [this.beamTip, this.beamRoot]) {
      o.visible = false;
      o.frustumCulled = false;
      scene.add(o);
    }

    this.marker = new THREE.Group();
    for (const [size, op] of [[1.06, 0.95], [0.55, 0.6]] as const) {
      const disc = runeDisc(C.regen, op, 1.6);
      disc.scale.setScalar(size);
      disc.renderOrder = 8;
      (disc.material as THREE.MeshBasicMaterial).depthTest = false;
      this.marker.add(disc);
    }
    this.marker.visible = false;
    scene.add(this.marker);
  }

  // ============================================================ Treffer-Haken
  /**
   * Was eine Salve der Waffe `def` beim Treffen und Verschwinden auslöst.
   * `own` = vom Spieler selbst abgefeuert (nicht von einem Wachposten).
   */
  hooks(game: Game, def: WeaponDef, own: boolean, central: boolean, baseDmg: number): ShotHooks {
    const forge = game.player.forge;
    const has = (id: Parameters<typeof forge.has>[1]) => forge.has(def.id, id);
    const warp = own && central && has('warp') && this.warpCd <= 0;
    const recall = own && has('rueckruf');
    const split = has('splitter');
    if (!warp && !recall && !split && !has('harpune') && !has('fessel') && !has('loch')) return {};
    if (warp) this.warpCd = 0.9;
    let warped = false;
    const arrive = (pos: THREE.Vector3) => {
      if (!warp || warped) return;
      warped = true;
      this.warpTo(game, pos, baseDmg, def.color);
    };
    return {
      onStrike: (e, pos) => {
        if (has('harpune')) this.yank(game, e);
        if (has('fessel')) this.link(game, e);
        if (has('loch')) this.singularity(game, pos, baseDmg);
        if (split) this.split(game, e, pos, baseDmg, def.color);
        arrive(pos);
      },
      onEnd: (pos, e) => {
        if (has('loch')) this.singularity(game, pos, baseDmg);
        if (recall) this.dropShard(game, pos, e, baseDmg, def.color);
        arrive(pos);
      },
    };
  }

  // ============================================================ Splitterschuss
  /** Jeder Treffer zerspringt in fünf Splitter, die selbst nicht weiter zerspringen. */
  private split(game: Game, e: Enemy, pos: THREE.Vector3, baseDmg: number, color: number): void {
    if (this.splitBudget < 1) return;
    this.splitBudget -= 1;
    const at = pos.clone();
    at.y = Math.max(at.y, heightAt(at.x, at.z) + 0.8);
    const start = Math.random() * TAU;
    for (let i = 0; i < 5; i++) {
      const a = start + (i / 5) * TAU;
      game.projectiles.spawnShot({ kind: 'crystal', origin: at, dir: new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), speed: 26, dmg: baseDmg * 0.35, crit: false, pierce: 1, knock: 2, color, charged: false, life: 0.36, skip: [e.id] });
    }
    game.effects.glint(at.x, at.y, at.z, C.schild, 1.1, 0.1);
  }

  // ============================================================ Sprengfallen
  throwMines(game: Game, def: WeaponDef, charge: number, base: number): void {
    const p = game.player;
    const at = this.groundAim(game, 22);
    const count = 1 + Math.floor(charge * 2) + (def.ranged!.count > 1 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      while (this.mines.length >= MAX_MINES) this.explodeMine(game, 0);
      const to = at.clone();
      if (count > 1) {
        const a = (i / count) * TAU + Math.random() * 0.5;
        to.x += Math.sin(a) * 1.9;
        to.z += Math.cos(a) * 1.9;
      }
      to.y = heightAt(to.x, to.z) + 0.26;
      const mesh = new THREE.Group();
      const shell = new THREE.Mesh(this.mineGeo, this.mineShell);
      mesh.add(shell);
      for (const dir of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]] as const) {
        const spike = new THREE.Mesh(this.spikeGeo, this.mineShell);
        const v = new THREE.Vector3(...dir);
        spike.position.copy(v).multiplyScalar(0.32);
        spike.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, v);
        mesh.add(spike);
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C.mine, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      glow.position.y = 0.25;
      mesh.add(glow);
      const from = new THREE.Vector3(p.pos.x, p.pos.y + 1.4, p.pos.z);
      mesh.position.copy(from);
      this.scene.add(mesh);
      this.mines.push({ mesh, glow, from, to, pos: from.clone(), t: 0, dmg: base * 2.2, def });
    }
    game.audio.swing(0, false, 'slash');
  }

  detonateMines(game: Game): void {
    let n = 0;
    for (const m of this.mines) {
      if (m.t < 0.32) continue;
      // der Reihe nach, als Kettenzündung
      m.t = Math.max(m.t, MINE_LIFE - 0.02 - n * 0.07);
      n++;
    }
    if (n) game.audio.bladeRelease();
  }

  private explodeMine(game: Game, i: number): void {
    const m = this.mines[i];
    this.mines.splice(i, 1);
    this.scene.remove(m.mesh);
    m.glow.material.dispose();
    const at = m.pos.clone().setY(m.pos.y + 0.3);
    game.projectiles.explodeAt(game, at, 4, m.dmg, C.mine, m.def.ranged!.onHit, undefined, 'fire');
  }

  private updateMines(dt: number, game: Game): void {
    for (let i = this.mines.length - 1; i >= 0; i--) {
      if (i >= this.mines.length) continue;
      const m = this.mines[i];
      m.t += dt;
      if (m.t < 0.32) {
        const k = m.t / 0.32;
        m.pos.lerpVectors(m.from, m.to, k);
        m.pos.y += Math.sin(k * Math.PI) * 2.4;
        m.mesh.position.copy(m.pos);
        m.mesh.rotation.x += dt * 14;
        m.glow.scale.setScalar(0.7);
        continue;
      }
      m.pos.copy(m.to);
      m.mesh.position.copy(m.to);
      m.mesh.rotation.set(0, m.mesh.rotation.y + dt * 0.8, 0);
      const armed = m.t > MINE_FUSE + 0.32;
      const blink = armed ? 0.55 + 0.45 * Math.sin(this.clock * 9 + i) : 0.2;
      m.glow.scale.setScalar(0.5 + blink * 0.9);
      m.glow.material.opacity = 0.35 + blink * 0.55;
      let trigger = m.t >= MINE_LIFE;
      if (!trigger && armed) {
        for (const e of game.enemies.list) {
          if (e.gone || e.burrowed || e.dormant) continue;
          if (Math.hypot(e.pos.x - m.pos.x, e.pos.z - m.pos.z) - e.radius < 2) {
            trigger = true;
            break;
          }
        }
      }
      if (trigger) this.explodeMine(game, i);
    }
  }

  // ============================================================ Sternenschild
  addShield(game: Game, def: WeaponDef, charge: number, base: number): void {
    const p = game.player;
    const r = def.ranged!;
    const count = 1 + (charge > 0.45 ? 1 : 0) + (charge >= 1 ? 1 : 0) + Math.min(2, r.count - 1);
    for (let i = 0; i < count; i++) {
      if (this.wards.length >= MAX_WARDS) this.launchWard(game, 0, new Set());
      const mesh = new THREE.Group();
      const core = new THREE.Mesh(this.shardGeo, spectralMaterial(def.color, 0.9, 2.4));
      core.scale.set(0.75, 0.75, 2.6);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C.schild, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }));
      halo.scale.setScalar(1.1);
      mesh.add(core, halo);
      const pos = new THREE.Vector3(p.pos.x, p.pos.y + 1.3, p.pos.z);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      const trail = game.effects.ribbons.follow({ color: def.color, width: 0.34, life: 0.26, boost: 1.8 });
      this.wards.push({ mesh, pos, dmg: base * 1.15, color: def.color, charges: 3, hit: new Map(), trail });
    }
    game.effects.ring(p.pos, C.schild, 0.6, 2.8, 0.3, 0.8, true);
    game.audio.raise();
  }

  private removeWard(i: number): void {
    const w = this.wards[i];
    this.scene.remove(w.mesh);
    ((w.mesh.children[0] as THREE.Mesh).material as THREE.Material).dispose();
    ((w.mesh.children[1] as THREE.Sprite).material as THREE.Material).dispose();
    w.trail.end();
    this.wards.splice(i, 1);
  }

  private launchWard(game: Game, i: number, taken: Set<number>): void {
    const w = this.wards[i];
    const p = game.player.pos;
    let best: Enemy | null = null;
    let bd = 30 * 30;
    for (const e of game.enemies.list) {
      if (e.gone || e.dormant) continue;
      let d2 = (e.pos.x - w.pos.x) ** 2 + (e.pos.z - w.pos.z) ** 2;
      if (taken.has(e.id)) d2 += 200;
      if (d2 < bd) {
        bd = d2;
        best = e;
      }
    }
    const dir = best
      ? new THREE.Vector3(best.pos.x - w.pos.x, best.pos.y + best.height * 0.55 - w.pos.y, best.pos.z - w.pos.z)
      : new THREE.Vector3(w.pos.x - p.x, 0, w.pos.z - p.z);
    if (best) taken.add(best.id);
    game.projectiles.spawnShot({ kind: 'lance', origin: w.pos.clone(), dir, speed: 42, dmg: w.dmg * 1.35, crit: false, pierce: 1, knock: 7, color: w.color, charged: true, homing: 7 });
    this.removeWard(i);
  }

  /** Kurzes Antippen: alle Sterne stürzen sich auf die Gegner. */
  releaseShield(game: Game): void {
    if (!this.wards.length) return;
    const taken = new Set<number>();
    while (this.wards.length) this.launchWard(game, 0, taken);
    game.effects.ring(game.player.pos, C.schild, 3, 0.4, 0.3, 0.9, true);
    game.audio.bladeRelease();
    game.shake(0.25);
    game.punch(-2);
  }

  private updateWards(dt: number, game: Game): void {
    if (!this.wards.length) return;
    const p = game.player;
    if (p.dead || !p.has('schild')) {
      while (this.wards.length) this.removeWard(0);
      return;
    }
    this.wardAngle = (this.wardAngle + dt * 3) % TAU;
    const n = this.wards.length;
    for (let i = n - 1; i >= 0; i--) {
      const w = this.wards[i];
      const a = this.wardAngle + (i / n) * TAU;
      const R = 2.5 + (i % 2) * 0.5;
      const k = 1 - Math.exp(-14 * dt);
      w.pos.x = lerp(w.pos.x, p.pos.x + Math.sin(a) * R, k);
      w.pos.z = lerp(w.pos.z, p.pos.z + Math.cos(a) * R, k);
      w.pos.y = lerp(w.pos.y, p.pos.y + 1.15 + Math.sin(this.clock * 5 + i) * 0.18, k);
      w.mesh.position.copy(w.pos);
      w.mesh.rotation.y = a + Math.PI / 2;
      w.trail.push(w.pos.x, w.pos.y, w.pos.z);
      for (const e of game.enemies.list) {
        if (e.gone || (w.hit.get(e.id) ?? 0) > this.clock) continue;
        const dx = e.pos.x - w.pos.x;
        const dz = e.pos.z - w.pos.z;
        if (Math.hypot(dx, dz) > e.radius + 0.5 || w.pos.y > e.pos.y + e.height + 0.6) continue;
        w.hit.set(e.id, this.clock + 0.55);
        const ox = e.pos.x - p.pos.x;
        const oz = e.pos.z - p.pos.z;
        const l = Math.hypot(ox, oz) || 1;
        game.damageEnemy(e, w.dmg, false, ox / l, oz / l, 6, 'bow', { kind: 'pierce', color: w.color, power: 0.8 });
        game.audio.arrowHit();
        w.charges--;
        if (w.charges <= 0) {
          game.effects.burst(w.pos, w.color, 10, 6, { up: 0.6, life: 0.35, size: 0.12, gravity: 8 });
          this.removeWard(i);
          break;
        }
      }
    }
  }

  // ============================================================ Komet
  comet(game: Game, def: WeaponDef, origin: THREE.Vector3, base: number): void {
    const dir = new THREE.Vector3().copy(game.aimPoint).sub(origin);
    if (dir.lengthSq() < 4) dir.copy(game.aimDir);
    dir.y *= 0.35;
    dir.normalize();
    const mesh = new THREE.Group();
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0cc).multiplyScalar(2.4) }));
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 2), spectralMaterial(C.komet, 0.65, 2.4));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C.komet, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 }));
    halo.scale.setScalar(5);
    mesh.add(core, shell, halo);
    const pos = origin.clone().addScaledVector(dir, 1.4);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    const trail = (color: number, width: number, life: number) => game.effects.ribbons.follow({ color, width, life, boost: 1.7, hot: 0.4 });
    this.comets.push({ mesh, pos, vel: dir.multiplyScalar(15), travelled: 0, dmg: base, def, hit: new Set(), trails: [trail(C.komet, 2.4, 0.5), trail(def.color, 1, 0.8)], t: 0 });
    game.effects.shapes.shock(this.tmp.set(origin.x, heightAt(origin.x, origin.z) + 0.15, origin.z), 0.3, 4, { color: C.komet, dur: 0.4, boost: 1.5 });
    game.audio.heavySwing();
    game.audio.explosion(0.6);
    game.shake(0.45);
    game.punch(3);
  }

  private removeComet(i: number): void {
    const c = this.comets[i];
    this.scene.remove(c.mesh);
    for (const child of c.mesh.children) {
      const m = child as THREE.Mesh;
      (m.material as THREE.Material).dispose();
      if (m.isMesh) m.geometry.dispose();
    }
    for (const t of c.trails) t.end();
    this.comets.splice(i, 1);
  }

  private updateComets(dt: number, game: Game): void {
    for (let i = this.comets.length - 1; i >= 0; i--) {
      const c = this.comets[i];
      c.t += dt;
      c.pos.addScaledVector(c.vel, dt);
      c.travelled += c.vel.length() * dt;
      const ground = heightAt(c.pos.x, c.pos.z);
      c.pos.y = Math.max(c.pos.y, ground + 1.1);
      c.mesh.position.copy(c.pos);
      c.mesh.children[0].rotation.set(c.t * 4, c.t * 6, 0);
      c.mesh.children[1].rotation.set(-c.t * 3, c.t * 2, 0);
      c.mesh.scale.setScalar(Math.min(1, 0.4 + c.t * 3) * (1 + Math.sin(c.t * 30) * 0.05));
      for (const t of c.trails) t.push(c.pos.x, c.pos.y, c.pos.z);
      if (Math.random() < 0.8) game.effects.embers(this.tmp.set(c.pos.x, c.pos.y - 0.5, c.pos.z), C.komet, 2, 1, 1.5);
      if (Math.floor(c.travelled / 2.5) !== Math.floor((c.travelled - c.vel.length() * dt) / 2.5)) {
        game.effects.decals.add('scorch', c.pos.x, c.pos.z, 2.4, { color: 0x140804, opacity: 0.55, life: 5 });
      }
      for (const e of game.enemies.list) {
        if (e.gone || c.hit.has(e.id)) continue;
        const dx = e.pos.x - c.pos.x;
        const dz = e.pos.z - c.pos.z;
        if (Math.hypot(dx, dz) > e.radius + 1.5) continue;
        c.hit.add(e.id);
        const l = Math.hypot(c.vel.x, c.vel.z) || 1;
        game.damageEnemy(e, c.dmg * 1.6, false, c.vel.x / l, c.vel.z / l, 14, 'bow', { kind: 'blunt', color: C.komet, heavy: true, launch: 6, power: 1.3 });
        game.shake(0.14);
      }
      const blocked = game.world.blockShot(c.pos.x - c.vel.x * dt, c.pos.y, c.pos.z - c.vel.z * dt, c.pos.x, c.pos.y, c.pos.z, 0.4);
      if (c.travelled > 27 || blocked) {
        const at = c.pos.clone();
        this.removeComet(i);
        game.projectiles.explodeAt(game, at, 6.2, c.dmg * 3, C.komet, c.def.ranged!.onHit, undefined, 'fire');
        game.effects.beam(at, C.komet, 2.4, 14, 0.5);
        game.effects.ring(at, 0xfff0cc, 0.6, 9, 0.5, 1, true);
        game.screenFlash(C.komet, 0.2);
        game.shake(0.9);
        game.punch(-4);
      }
    }
  }

  // ============================================================ Sprungschuss
  warpTo(game: Game, at: THREE.Vector3, baseDmg: number, color: number): void {
    const p = game.player;
    if (p.dead) return;
    const from = p.pos.clone();
    const dx = at.x - from.x;
    const dz = at.z - from.z;
    let d = Math.hypot(dx, dz);
    if (d < 0.5) return;
    const nx = dx / d;
    const nz = dz / d;
    d = Math.min(30, d);
    const to = new THREE.Vector3(from.x + nx * (d - 0.6), 0, from.z + nz * (d - 0.6));
    game.world.resolve(to, 0.5);
    to.y = heightAt(to.x, to.z);
    game.effects.afterimage(p.group, C.warp, 0.45);
    game.effects.ring(from, C.warp, 2.2, 0.2, 0.3, 0.9, true);
    p.teleport(to, Math.atan2(nx, nz));
    p.invuln = Math.max(p.invuln, 0.6);
    game.projectiles.explodeAt(game, this.tmp.set(to.x, to.y + 0.6, to.z), 4.2, baseDmg * 2.3, C.warp, undefined, undefined, 'shock');
    game.effects.ribbons.path([new THREE.Vector3(from.x, from.y + 1.1, from.z), new THREE.Vector3(to.x, to.y + 1.1, to.z)], { color: C.warp, width: 1.2, style: 'beam', life: 0.45, boost: 1.5 });
    game.effects.ring(to, C.warp, 0.4, 5, 0.45, 1, true);
    game.audio.dash();
    game.punch(3.5);
  }

  // ============================================================ Rückruf
  private dropShard(game: Game, pos: THREE.Vector3, e: Enemy | null, baseDmg: number, color: number): void {
    if (this.shards.length >= MAX_SHARDS) this.removeShard(0);
    const mesh = new THREE.Group();
    const core = new THREE.Mesh(this.shardGeo, this.shardMat);
    core.scale.set(0.8, 2.3, 0.8);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C.rueckruf, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
    glow.scale.setScalar(1.5);
    // Lichtfaden nach oben: zeigt, wo die Splitter liegen
    const beacon = lightPillar(C.rueckruf, 0.75);
    beacon.scale.set(0.09, 2.4, 0.09);
    mesh.add(core, glow, beacon);
    this.scene.add(mesh);
    const p = pos.clone();
    const s: Shard = { mesh, pos: p, e: e && !e.dead ? e : null, off: new THREE.Vector3(), dmg: baseDmg * 1.5, color, t: 0, flying: false, hit: new Set(), trail: null };
    if (s.e) s.off.set(p.x - s.e.pos.x, clamp(p.y - s.e.pos.y, 0.3, s.e.height), p.z - s.e.pos.z);
    else p.y = Math.max(heightAt(p.x, p.z) + 0.35, Math.min(p.y, heightAt(p.x, p.z) + 2.2));
    mesh.position.copy(p);
    this.shards.push(s);
    game.effects.glint(p.x, p.y, p.z, C.rueckruf, 0.8, 0.12);
  }

  recall(game: Game): void {
    const waiting = this.shards.filter((s) => !s.flying);
    if (!waiting.length) return;
    for (const s of waiting) {
      s.flying = true;
      s.e = null;
      s.t = 0;
      s.trail = game.effects.ribbons.follow({ color: C.rueckruf, width: 0.42, life: 0.2, boost: 2 });
      s.trail.push(s.pos.x, s.pos.y, s.pos.z);
      (s.mesh.children[2] as THREE.Mesh).visible = false;
    }
    const p = game.player.pos;
    game.effects.ring(p, C.rueckruf, 7, 0.6, 0.4, 0.8, true);
    game.audio.bladeRelease();
    game.punch(-1.5);
  }

  private removeShard(i: number): void {
    const s = this.shards[i];
    this.scene.remove(s.mesh);
    ((s.mesh.children[1] as THREE.Sprite).material as THREE.Material).dispose();
    ((s.mesh.children[2] as THREE.Mesh).material as THREE.Material).dispose();
    s.trail?.end();
    this.shards.splice(i, 1);
  }

  private updateShards(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.t += dt;
      if (!s.flying) {
        if (s.e) {
          if (s.e.dead) {
            s.e = null;
            s.pos.y = heightAt(s.pos.x, s.pos.z) + 0.35;
          } else s.pos.copy(s.e.pos).add(s.off);
        }
        s.mesh.position.copy(s.pos);
        s.mesh.position.y += Math.sin(this.clock * 4 + i) * 0.08;
        s.mesh.children[0].rotation.y += dt * 3;
        const beacon = (s.mesh.children[2] as THREE.Mesh).material as THREE.ShaderMaterial;
        beacon.uniforms.uTime.value = this.clock + i;
        if (s.t > 16) this.removeShard(i);
        continue;
      }
      // Rückflug: kurz ansaugen, dann mit Wucht
      const speed = Math.min(55, 10 + s.t * 190);
      this.tmp2.copy(s.pos);
      this.tmp.set(p.pos.x, p.pos.y + 1.15, p.pos.z).sub(s.pos);
      const d = this.tmp.length();
      if (d < speed * dt + 0.5 || s.t > 3) {
        game.effects.glint(p.pos.x, p.pos.y + 1.2, p.pos.z, C.rueckruf, 0.9, 0.08);
        this.removeShard(i);
        continue;
      }
      s.pos.addScaledVector(this.tmp, (speed * dt) / d);
      s.mesh.position.copy(s.pos);
      this.dir.copy(this.tmp).normalize();
      s.mesh.children[0].quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.dir);
      s.trail?.push(s.pos.x, s.pos.y, s.pos.z);
      const sx = s.pos.x - this.tmp2.x;
      const sz = s.pos.z - this.tmp2.z;
      const len2 = sx * sx + sz * sz || 0.0001;
      for (const e of game.enemies.list) {
        if (e.gone || s.hit.has(e.id)) continue;
        const t = clamp(((e.pos.x - this.tmp2.x) * sx + (e.pos.z - this.tmp2.z) * sz) / len2, 0, 1);
        const dx = e.pos.x - (this.tmp2.x + sx * t);
        const dz = e.pos.z - (this.tmp2.z + sz * t);
        if (Math.hypot(dx, dz) > e.radius + 0.55) continue;
        s.hit.add(e.id);
        const l = Math.sqrt(len2);
        game.damageEnemy(e, s.dmg, false, sx / l, sz / l, 7, 'bow', { kind: 'pierce', color: C.rueckruf, power: 1 });
        if (game.player.forge.has(game.player.rangedDef.id, 'fessel')) this.link(game, e);
        game.audio.arrowHit();
        game.shake(0.1);
      }
    }
  }

  // ============================================================ Wachposten
  plant(game: Game, def: WeaponDef): void {
    if (this.plantCd > 0) return;
    this.plantCd = 0.45;
    const at = this.groundAim(game, 15);
    while (this.turrets.length >= MAX_TURRETS) this.removeTurret(0);
    const model = this.turretModel(def);
    const group = new THREE.Group();
    const ring = runeDisc(C.wache, 0.95, 1.6);
    ring.position.y = 0.12;
    const pillar = lightPillar(C.wache, 0.26);
    pillar.scale.set(0.42, 2.6, 0.42);
    const crystals = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(this.crystalGeo, this.crystalMat);
      const a = (i / 3) * TAU;
      c.position.set(Math.cos(a) * 0.85, 0, Math.sin(a) * 0.85);
      c.scale.set(1, 1.8, 1);
      crystals.add(c);
    }
    group.add(model, ring, pillar, crystals);
    group.position.copy(at);
    this.scene.add(group);
    this.turrets.push({ def, group, model, ring, pillar, crystals, pos: at, t: 0, cd: 0.35 });
    game.effects.ribbons.comet(new THREE.Vector3(at.x, at.y + 12, at.z), at.clone(), 0.14, { color: C.wache, width: 0.9, life: 0.35, boost: 2 });
    game.effects.bolt(new THREE.Vector3(at.x, at.y + 9, at.z), new THREE.Vector3(at.x, at.y, at.z), C.wache, 0.07, 0.25);
    game.effects.ring(at, C.wache, 0.3, 2.6, 0.45, 1, true);
    game.effects.dust(at, 8, 0.8);
    game.audio.thud(0.7);
  }

  /** Schwebende Kopie der Waffe samt Lichtschein. */
  private turretModel(def: WeaponDef): THREE.Group {
    let tpl = this.turretModels.get(def.id);
    if (!tpl) {
      const mat = makeCharMaterial(def.color, 0.9, THREE.DoubleSide, 0.45);
      mat.emissive.setHex(def.color).multiplyScalar(0.25);
      tpl = new THREE.Group();
      tpl.add(def.build(mat).root);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C.wache, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.45 }));
      halo.scale.setScalar(1.2);
      tpl.add(halo);
      tpl.scale.setScalar(1.9);
      this.turretModels.set(def.id, tpl);
    }
    return tpl.clone();
  }

  private removeTurret(i: number): void {
    const t = this.turrets[i];
    this.scene.remove(t.group);
    (t.ring.material as THREE.Material).dispose();
    (t.pillar.material as THREE.Material).dispose();
    this.turrets.splice(i, 1);
  }

  private updateTurrets(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.turrets.length - 1; i >= 0; i--) {
      const t = this.turrets[i];
      t.t += dt;
      t.cd -= dt;
      const def = t.def;
      const r = def.ranged!;
      const rise = Math.min(1, t.t / 0.25);
      const y = 0.3 + rise * 1.55 + Math.sin(this.clock * 3 + i * 2) * 0.1;
      t.model.position.y = y;
      // Restlaufzeit als schrumpfender Ring
      const left = 1 - t.t / TURRET_LIFE;
      t.ring.scale.setScalar(0.55 + left * 0.75);
      t.ring.rotation.y += dt * 1.4;
      t.crystals.position.y = y;
      t.crystals.rotation.y -= dt * 2.6;
      (t.pillar.material as THREE.ShaderMaterial).uniforms.uTime.value = this.clock + i;

      let best: Enemy | null = null;
      let bd = 22 * 22;
      for (const e of game.enemies.list) {
        if (e.gone || e.dormant) continue;
        const d2 = (e.pos.x - t.pos.x) ** 2 + (e.pos.z - t.pos.z) ** 2;
        if (d2 < bd) {
          bd = d2;
          best = e;
        }
      }
      if (best) {
        const origin = new THREE.Vector3(t.pos.x, t.pos.y + y, t.pos.z);
        const aim = new THREE.Vector3(best.pos.x, best.pos.y + best.height * 0.52, best.pos.z);
        t.model.lookAt(aim);
        if (t.cd <= 0) {
          t.cd = r.charge > 0 ? r.charge * 1.05 : 1 / ((r.rate ?? 6) * 0.55);
          p.volley(game, def, 0.75, origin, aim, 0.85, false);
          game.effects.glint(origin.x, origin.y, origin.z, def.color, 0.8, 0.1);
          if (i === 0) game.audio.bowShoot(false);
        }
      } else t.model.rotation.y += dt * 1.5;
      if (t.t >= TURRET_LIFE) {
        game.effects.burst(new THREE.Vector3(t.pos.x, t.pos.y + 1.6, t.pos.z), C.wache, 18, 5, { up: 0.8, life: 0.6, size: 0.14 });
        this.removeTurret(i);
      }
    }
  }

  // ============================================================ Dauerstrahl
  get beamCharge(): number {
    return this.beamRamp;
  }

  /** Ein Bild Strahlfeuer. Liefert die Länge bis zum Ende (für Effekte). */
  fireBeam(dt: number, game: Game, def: WeaponDef, origin: THREE.Vector3): void {
    const p = game.player;
    const r = def.ranged!;
    const stats = p.stats;
    this.dir.copy(game.aimPoint).sub(origin);
    const aimDist = this.dir.length();
    if (aimDist < 1) this.dir.copy(game.aimDir);
    this.dir.normalize();
    let len = clamp(aimDist + 8, 6, 26);

    // wer steht im Strahl? sortiert nach Entfernung
    const width = 0.25 + this.beamRamp * 0.45;
    const inLine: { e: Enemy; t: number }[] = [];
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      const ex = e.pos.x - origin.x;
      const ey = e.pos.y + e.height * 0.5 - origin.y;
      const ez = e.pos.z - origin.z;
      const t = ex * this.dir.x + ey * this.dir.y + ez * this.dir.z;
      if (t < 0 || t > len) continue;
      const qx = ex - this.dir.x * t;
      const qz = ez - this.dir.z * t;
      const qy = ey - this.dir.y * t;
      if (Math.hypot(qx, qz) > e.radius + width || Math.abs(qy) > e.height * 0.62 + width) continue;
      inLine.push({ e, t });
    }
    inLine.sort((a, b) => a.t - b.t);
    const maxHits = 2 + r.pierce + stats.pierce;
    const hits = inLine.slice(0, Math.min(maxHits, inLine.length));
    if (inLine.length > hits.length) len = hits[hits.length - 1].t + 0.3;

    this.beamRamp = clamp(this.beamRamp + (hits.length ? dt / 2.4 : -dt * 0.9), 0, 1);
    this.beamTick -= dt;
    if (this.beamTick <= 0) {
      this.beamTick = 0.1;
      const mult = stats.bowDamage / 32;
      const base =
        r.charge > 0 ? (r.dmg * 1.5 * stats.bowChargeSpeed) / r.charge : r.dmg * (r.rate ?? 6) * Math.sqrt(stats.bowChargeSpeed);
      const dps = base * mult * Math.sqrt(r.count + stats.multishot) * (r.explode || r.chain ? 1.3 : 1);
      const ramp = 0.55 + this.beamRamp * 2.1;
      for (const h of hits) {
        const crit = Math.random() < stats.critChance + (r.onHit?.crit ?? 0);
        const dmg = dps * 0.1 * ramp * (crit ? stats.critMult : 1);
        game.damageEnemy(h.e, dmg, crit, this.dir.x, this.dir.z, 1.1, 'bow', { kind: 'magic', color: def.color, power: 0.45 });
        if (r.onHit) game.applyOnHit(h.e, { ...r.onHit, chain: 0 }, dmg * 2);
        // Haken (Harpune, Fessel, Loch) nicht in jedem Tick
        if ((this.beamHooks.get(h.e.id) ?? 0) <= this.clock) {
          this.beamHooks.set(h.e.id, this.clock + 0.6);
          if (p.forge.has(def.id, 'harpune')) this.yank(game, h.e);
          if (p.forge.has(def.id, 'fessel')) this.link(game, h.e);
          if (this.beamRamp > 0.6 && p.forge.has(def.id, 'loch')) this.singularity(game, this.tmp2.copy(h.e.pos).setY(h.e.pos.y + 1), r.dmg * mult);
        }
      }
      if (hits.length) game.shake(0.04 + this.beamRamp * 0.09);
    }

    // Darstellung
    const k = this.beamRamp;
    const flicker = 1 + Math.sin(this.clock * 60) * 0.12;
    this.tmp.copy(origin).addScaledVector(this.dir, len);
    this.drawBeam(origin, len, def.color, k, flicker);
    for (const [s, at, size] of [
      [this.beamTip, this.tmp, 0.6 + k * 0.7],
      [this.beamRoot, origin, 0.16 + k * 0.14],
    ] as const) {
      s.visible = true;
      s.position.copy(at);
      s.scale.setScalar(size * flicker);
      s.material.color.setHex(def.color);
      s.material.opacity = 0.7;
    }
    this.beamMuzzle.visible = true;
    this.beamMuzzle.position.copy(origin).addScaledVector(this.dir, 0.35);
    this.beamMuzzle.lookAt(this.tmp);
    this.beamMuzzle.rotateZ(this.clock * (4 + k * 8));
    this.beamMuzzle.scale.setScalar((0.2 + k * 0.18) * flicker);
    (this.beamMuzzle.material as THREE.MeshBasicMaterial).color.setHex(def.color).multiplyScalar(1.2);
    game.effects.sparks(this.tmp, -this.dir.x, 0.6, -this.dir.z, def.color, 1 + Math.round(k * 2), 6 + k * 6, 1);
    if (Math.random() < 0.25 + k * 0.5) {
      this.tmp2.copy(origin).addScaledVector(this.dir, Math.random() * len);
      game.effects.glow(this.tmp2.x, this.tmp2.y, this.tmp2.z, def.color, 0.3 + k * 0.4, 0.18, 1.8, 0.2, 0.8);
    }
    this.beamSound -= dt;
    if (this.beamSound <= 0) {
      this.beamSound = 0.13 - k * 0.05;
      game.audio.beamTick();
    }
    this.beamOn = true;
  }

  /** Strahl als Bänder: weiter Schein, heißer Kern, zwei umlaufende Wendeln. */
  private drawBeam(origin: THREE.Vector3, len: number, color: number, k: number, flicker: number): void {
    if (!this.beamBands.length) {
      this.beamBands = [
        this.ribbons.own({ color, width: 1, style: 'beam', boost: 1.1, hot: 0.25, alpha: 0.75 }),
        this.ribbons.own({ color, width: 0.3, style: 'beam', boost: 2.1, hot: 0.95 }),
        this.ribbons.own({ color, width: 0.12, style: 'beam', boost: 2, hot: 0.5 }),
        this.ribbons.own({ color, width: 0.12, style: 'beam', boost: 2, hot: 0.5 }),
      ];
    }
    const [halo, core, helixA, helixB] = this.beamBands;
    halo.look((0.34 + k * 0.55) * flicker, 0.8 + k * 0.3, 0.35 + k * 0.2, color);
    core.look((0.09 + k * 0.14) * flicker, 1.4 + k * 0.4, 0.95, color);
    const d = this.dir;
    const line = (i: number, out: THREE.Vector3) => out.copy(origin).addScaledVector(d, (len * i) / 23);
    halo.setPoints(24, line, this.tmp2);
    core.setPoints(24, line, this.tmp2);
    // Basis quer zum Strahl
    const side = new THREE.Vector3(-d.z, 0, d.x).normalize();
    const up = new THREE.Vector3().crossVectors(side, d).normalize();
    const radius = 0.14 + k * 0.26;
    [helixA, helixB].forEach((band, n) => {
      band.look(0.06 + k * 0.05, 1.7, Math.min(1, 0.45 + k * 1.2), color);
      band.setPoints(
        48,
        (i, out) => {
          const s = (len * i) / 47;
          const a = s * 2.3 - this.clock * 16 + n * Math.PI;
          const r = radius * Math.min(1, s * 0.8);
          out.copy(origin).addScaledVector(d, s).addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
        },
        this.tmp2,
      );
    });
    this.tmp.copy(origin).addScaledVector(d, len);
  }

  private hideBeam(): void {
    for (const b of this.beamBands) b.hide();
    this.beamTip.visible = this.beamRoot.visible = this.beamMuzzle.visible = false;
  }

  // ============================================================ Sternenregen
  private groundAim(game: Game, maxDist: number): THREE.Vector3 {
    const p = game.player.pos;
    const dx = game.aimPoint.x - p.x;
    const dz = game.aimPoint.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const k = Math.min(1, maxDist / d);
    const out = new THREE.Vector3(p.x + dx * k, 0, p.z + dz * k);
    out.y = heightAt(out.x, out.z);
    return out;
  }

  private barrageRadius(charge: number): number {
    return 2.6 + charge * 2.2;
  }

  barrage(game: Game, def: WeaponDef, charge: number): void {
    const at = this.groundAim(game, 32);
    const R = this.barrageRadius(charge);
    const count = 6 + Math.round(charge * 7) + game.player.stats.multishot * 2 + (def.ranged!.count - 1) * 2;
    game.effects.shapes.warn(at, R, { color: C.regen, dur: 0.55, boost: 1.6 });
    for (let i = 0; i < count; i++) this.rainDrop(game, def, charge, at, R, 0.5 + (i / count) * 0.6, i === 0);
    game.audio.raise();
    game.effects.glint(game.player.pos.x, game.player.pos.y + 2.2, game.player.pos.z, C.regen, 1.6, 0.2);
  }

  /** Dauerfeuer-Waffen: stetiger Nieselregen auf den Zielpunkt. */
  drizzle(game: Game, def: WeaponDef): void {
    const at = this.groundAim(game, 32);
    this.rainDrop(game, def, 0.3, at, 3, 0.35, false);
  }

  private rainDrop(game: Game, def: WeaponDef, charge: number, center: THREE.Vector3, R: number, delay: number, first: boolean): void {
    const a = Math.random() * TAU;
    // erster Tropfen genau in die Mitte, der Rest gleichmäßig über die Fläche
    const q = first ? 0 : Math.sqrt(Math.random()) * R * 0.92;
    const at = new THREE.Vector3(center.x + Math.sin(a) * q, 0, center.z + Math.cos(a) * q);
    at.y = heightAt(at.x, at.z);
    this.drops.push({
      t: delay,
      pos: at,
      run: () => {
        // fallender Stern mit Schweif
        const top = new THREE.Vector3(at.x + (Math.random() - 0.5) * 2, at.y + 15, at.z + (Math.random() - 0.5) * 2);
        game.effects.ribbons.comet(top, at, 0.2, { color: C.regen, width: 0.45, life: 0.24, boost: 2 });
        game.player.rainShot(game, def, charge, at);
      },
    });
  }

  private updateMarker(game: Game): void {
    const p = game.player;
    const show = !p.dead && p.bowDrawing && p.has('regen') && p.rangedDef.ranged!.charge > 0;
    this.marker.visible = show;
    if (!show) return;
    const at = this.groundAim(game, 32);
    this.marker.position.set(at.x, at.y + 0.25, at.z);
    const R = this.barrageRadius(p.bowCharge);
    this.marker.scale.set(R, 1, R);
    const ready = p.bowReady;
    this.marker.children[1].rotation.y = -this.clock * 2;
    this.marker.children[0].rotation.y = this.clock * 0.7;
    for (const ch of this.marker.children) ((ch as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(ready ? C.regen : 0x555a66).multiplyScalar(1.6);
  }

  // ============================================================ Harpune
  private yank(game: Game, e: Enemy): void {
    if (e.dead || e.burrowed || (this.yankCd.get(e.id) ?? 0) > this.clock) return;
    this.yankCd.set(e.id, this.clock + 1.6);
    const p = game.player;
    const big = e.type === 'boss' || e.mass >= 3;
    const dx = e.pos.x - p.pos.x;
    const dz = e.pos.z - p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d < e.radius + 2.6) return;
    const rope = () => game.effects.ribbons.own({ color: C.harpune, width: 0.5, style: 'chain', boost: 2, hot: 0.6 });
    if (big) {
      const to = new THREE.Vector3(e.pos.x - (dx / d) * (e.radius + 1.6), 0, e.pos.z - (dz / d) * (e.radius + 1.6));
      this.yanks.push({ e: null, from: p.pos.clone(), to, anchor: e.pos, t: 0, fx: 0, rope: this.takeRope(rope) });
      p.invuln = Math.max(p.invuln, 0.55);
    } else {
      const fx = Math.sin(p.group.rotation.y);
      const fz = Math.cos(p.group.rotation.y);
      const jitter = (Math.random() - 0.5) * 1.6;
      const to = new THREE.Vector3(p.pos.x + fx * (e.radius + 1.35) + fz * jitter, 0, p.pos.z + fz * (e.radius + 1.35) - fx * jitter);
      this.yanks.push({ e, from: e.pos.clone(), to, anchor: e.pos, t: 0, fx: 0, rope: this.takeRope(rope) });
      e.applyStun(1);
      // nicht zuschlagen, sobald er angekommen ist
      e.attackCdT = Math.max(e.attackCdT, 1.3);
    }
    game.audio.chainHit();
  }

  private ropes: Ribbon[] = [];

  /** Seile werden wiederverwendet. */
  private takeRope(make: () => Ribbon): Ribbon {
    return this.ropes.pop() ?? make();
  }

  private dropRope(r: Ribbon): void {
    r.hide();
    this.ropes.push(r);
  }

  private updateYanks(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.yanks.length - 1; i >= 0; i--) {
      const y = this.yanks[i];
      y.t += dt;
      const k = clamp((y.t - 0.07) / 0.2, 0, 1);
      const ease = k * k * (3 - 2 * k);
      const body = y.e ? y.e.pos : p.pos;
      if (y.e?.dead) {
        this.dropRope(y.rope);
        this.yanks.splice(i, 1);
        continue;
      }
      if (k > 0) {
        body.x = lerp(y.from.x, y.to.x, ease);
        body.z = lerp(y.from.z, y.to.z, ease);
        body.y = heightAt(body.x, body.z);
        y.e?.kb.set(0, 0, 0);
      }
      // Seil: schießt hinaus und spannt sich, leicht schlackernd
      const reach = Math.min(1, y.t / 0.07);
      const anchor = y.e ? y.e.pos : y.anchor;
      const slack = (1 - k) * 0.35;
      y.rope.setPoints(
        20,
        (j, out) => {
          const s = (j / 19) * reach;
          out.set(lerp(p.pos.x, anchor.x, s), lerp(p.pos.y + 1.15, anchor.y + 1.1, s), lerp(p.pos.z, anchor.z, s));
          out.y += Math.sin(s * 14 - y.t * 40) * slack * Math.sin(s * Math.PI);
        },
        this.tmp,
      );
      if (k >= 1) {
        this.dropRope(y.rope);
        // die Kette glimmt noch kurz nach
        game.effects.ribbons.path(
          [new THREE.Vector3(p.pos.x, p.pos.y + 1.15, p.pos.z), new THREE.Vector3(anchor.x, anchor.y + 1.1, anchor.z)],
          { color: C.harpune, width: 0.6, style: 'chain', life: 0.35, boost: 2 },
        );
        game.world.resolve(body, 0.45);
        game.effects.glint(body.x, body.y + 1.2, body.z, 0xffffff, 1.4, 0.14);
        game.effects.dust(body, 5, 0.6);
        game.audio.thud(0.6);
        game.shake(0.18);
        p.grantRiposte();
        this.yanks.splice(i, 1);
      }
    }
  }

  // ============================================================ Singularität
  private singularity(game: Game, pos: THREE.Vector3, baseDmg: number): void {
    if (this.holeCd > 0) return;
    this.holeCd = 3;
    if (!this.holeTpl) {
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.8, 28, 20), new THREE.MeshBasicMaterial({ color: 0x030106 }));
      const rim = new THREE.Mesh(new THREE.SphereGeometry(0.86, 28, 20), spectralMaterial(C.loch, 0, 2.6));
      // Einfallscheibe zur Kamera, zweite liegt schräg im Raum
      const face = vortexDisc(C.loch);
      face.scale.setScalar(2.7);
      const tilt = vortexDisc(C.loch);
      tilt.scale.setScalar(3.9);
      this.holeTpl = new THREE.Group();
      this.holeTpl.add(core, rim, face, tilt);
    }
    const group = this.holeTpl.clone();
    const at = pos.clone();
    at.y = heightAt(at.x, at.z) + 1.7;
    group.position.copy(at);
    this.scene.add(group);
    this.holes.push({ group, pos: at, t: 0, dmg: baseDmg * 3.2, fx: 0 });
    game.effects.shapes.shock(this.tmp.set(at.x, at.y - 1.55, at.z), 6.5, 0.4, { color: C.loch, dur: 0.5, boost: 1.8 });
    game.audio.vortex();
  }

  private updateHoles(dt: number, game: Game): void {
    for (let i = this.holes.length - 1; i >= 0; i--) {
      const h = this.holes[i];
      h.t += dt;
      const k = h.t / HOLE_DUR;
      const s = Math.min(1, h.t * 6) * (k > 0.85 ? Math.max(0.15, 1 - (k - 0.85) * 5.5) : 1 + k * 0.35);
      h.group.scale.setScalar(s);
      const face = h.group.children[2] as THREE.Mesh;
      const flat = h.group.children[3] as THREE.Mesh;
      face.quaternion.copy(game.camera.quaternion);
      flat.rotation.set(-1.25 + Math.sin(h.t * 3) * 0.12, 0.2, h.t * 2);
      (face.material as THREE.ShaderMaterial).uniforms.uTime.value = this.clock;
      for (const e of game.enemies.list) {
        if (e.gone) continue;
        const dx = h.pos.x - e.pos.x;
        const dz = h.pos.z - e.pos.z;
        const d = Math.hypot(dx, dz) || 0.001;
        if (d > 7) continue;
        const pull = (13 / Math.sqrt(e.mass)) * (e.type === 'boss' ? 0.2 : 1) * (0.5 + k);
        const move = Math.min(Math.max(0, d - 0.35), pull * dt);
        e.pos.x += (dx / d) * move;
        e.pos.z += (dz / d) * move;
        if (e.type !== 'boss') e.applyStun(0.12);
      }
      h.fx -= dt;
      if (h.fx <= 0) {
        h.fx = 0.05;
        const a = Math.random() * TAU;
        const r = 3 + Math.random() * 3;
        this.tmp.set(h.pos.x + Math.cos(a) * r, h.pos.y + (Math.random() - 0.4) * 2.5, h.pos.z + Math.sin(a) * r);
        game.effects.ribbons.comet(this.tmp, h.pos, 0.22, { color: C.loch, width: 0.22, life: 0.16, boost: 2 });
      }
      if (h.t >= HOLE_DUR) {
        this.scene.remove(h.group);
        this.holes.splice(i, 1);
        game.projectiles.explodeAt(game, h.pos, 4.4, h.dmg, C.loch, undefined, undefined, 'shock');
        game.effects.ring(this.tmp.set(h.pos.x, h.pos.y - 1.6, h.pos.z), C.loch, 0.4, 7, 0.5, 1, true);
        game.screenFlash(C.loch, 0.18);
        game.shake(0.5);
      }
    }
  }

  // ============================================================ Seelenfessel
  private link(game: Game, e: Enemy): void {
    if (e.dead) return;
    const known = this.links.get(e.id);
    if (known) {
      known.t = 8;
      return;
    }
    if (this.links.size >= MAX_LINKS) this.links.delete(this.links.keys().next().value!);
    this.links.set(e.id, { e, t: 8 });
    game.effects.glint(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z, C.fessel, 1.2, 0.2);
    game.effects.ring(e.pos, C.fessel, e.radius * 2.2, e.radius * 0.6, 0.35, 0.9, true);
  }

  /** Vom Spiel nach jedem Treffer: Schaden an Gefesselten wandert weiter. */
  damaged(e: Enemy, amount: number): void {
    if (this.links.size > 1 && this.links.has(e.id) && this.echoDmg.length < 60) this.echoDmg.push({ from: e.id, amount });
  }

  private updateLinks(dt: number, game: Game): void {
    // erst weiterreichen, dann aufräumen: auch der Todesstoß springt über
    if (this.echoDmg.length) {
      const queue = this.echoDmg;
      this.echoDmg = [];
      const sum = new Map<number, number>();
      for (const q of queue) {
        for (const [id] of this.links) if (id !== q.from) sum.set(id, (sum.get(id) ?? 0) + q.amount * 0.65);
      }
      for (const [id, amount] of sum) {
        const l = this.links.get(id);
        if (!l || l.e.gone) continue;
        game.damageEnemy(l.e, amount, false, 0, 0, 0, 'super', { kind: 'magic', color: C.fessel, power: 0.5, bonded: true });
      }
    }
    for (const [id, l] of this.links) {
      l.t -= dt;
      if (l.t <= 0 || l.e.dead) this.links.delete(id);
    }
    const list = [...this.links.values()].filter((l) => !l.e.burrowed);
    // Ketten zwischen den Gefesselten, mit leichtem Durchhang
    for (let j = 0; j < Math.max(this.linkBars.length, list.length - 1); j++) {
      if (j >= list.length - 1) {
        this.linkBars[j]?.hide();
        continue;
      }
      const chain = (this.linkBars[j] ??= game.effects.ribbons.own({ color: C.fessel, width: 0.75, style: 'chain', boost: 2, hot: 0.55 }));
      const a = list[j].e;
      const b = list[j + 1].e;
      chain.setPoints(
        18,
        (i, out) => {
          const s = i / 17;
          out.set(lerp(a.pos.x, b.pos.x, s), lerp(a.pos.y + a.height * 0.55, b.pos.y + b.height * 0.55, s), lerp(a.pos.z, b.pos.z, s));
          out.y -= Math.sin(s * Math.PI) * 0.3 - Math.sin(s * 9 + this.clock * 7 + j) * 0.04;
        },
        this.tmp,
      );
    }
    // Seelenzeichen unter jedem Gefesselten
    for (let j = 0; j < Math.max(this.linkDiscs.length, list.length); j++) {
      let disc = this.linkDiscs[j];
      if (j >= list.length) {
        if (disc) disc.visible = false;
        continue;
      }
      if (!disc) {
        disc = this.linkDiscs[j] = runeDisc(C.fessel, 0.85, 1.6);
        this.scene.add(disc);
      }
      const e = list[j].e;
      disc.visible = true;
      disc.position.set(e.pos.x, heightAt(e.pos.x, e.pos.z) + 0.12, e.pos.z);
      disc.scale.setScalar(e.radius * 1.9);
      disc.rotation.y = this.clock * 1.6 + j;
    }
    if (list.length < 2) return;
    // wandernde Lichtperlen auf der Kette
    this.linkFx -= dt;
    if (this.linkFx <= 0) {
      this.linkFx = 0.03;
      const i = 1 + Math.floor(Math.random() * (list.length - 1));
      const a = list[i - 1].e;
      const b = list[i].e;
      this.tmp.set(a.pos.x, a.pos.y + a.height * 0.55, a.pos.z);
      this.tmp2.set(b.pos.x, b.pos.y + b.height * 0.55, b.pos.z);
      this.tmp.lerp(this.tmp2, Math.random());
      game.effects.glow(this.tmp.x, this.tmp.y, this.tmp.z, C.fessel, 0.45, 0.22, 2, 0.3, 0.9);
    }
  }

  // ============================================================
  update(dt: number, game: Game): void {
    this.ribbons = game.effects.ribbons;
    this.clock += dt;
    this.holeCd -= dt;
    this.warpCd -= dt;
    this.plantCd -= dt;
    this.splitBudget = Math.min(8, this.splitBudget + dt * 16);
    this.arsenal.update(dt, game);
    this.updateMines(dt, game);
    this.updateWards(dt, game);
    this.updateComets(dt, game);
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.t -= dt;
      if (d.t <= 0) {
        this.drops.splice(i, 1);
        d.run();
      }
    }
    if (!this.beamOn) {
      this.hideBeam();
      this.beamRamp = Math.max(0, this.beamRamp - dt * 1.4);
    }
    this.beamOn = false;
    this.updateShards(dt, game);
    this.updateTurrets(dt, game);
    this.updateYanks(dt, game);
    this.updateHoles(dt, game);
    this.updateLinks(dt, game);
    this.updateMarker(game);
  }

  clear(): void {
    this.arsenal.clear();
    for (const m of this.mines) {
      this.scene.remove(m.mesh);
      m.glow.material.dispose();
    }
    this.mines.length = 0;
    while (this.wards.length) this.removeWard(0);
    while (this.comets.length) this.removeComet(0);
    while (this.shards.length) this.removeShard(0);
    while (this.turrets.length) this.removeTurret(0);
    for (const h of this.holes) this.scene.remove(h.group);
    this.holes.length = 0;
    for (const y of this.yanks) this.dropRope(y.rope);
    this.yanks.length = 0;
    this.drops.length = 0;
    this.links.clear();
    this.echoDmg.length = 0;
    for (const bar of this.linkBars) bar?.hide();
    for (const disc of this.linkDiscs) disc.visible = false;
    this.marker.visible = false;
    this.hideBeam();
  }
}
