import { arsenalShot } from './arsenalShots';
import * as THREE from 'three';
import type { Enemy } from './enemies';
import type { Player } from './player';
import type { Game } from './game';
import { clamp } from './math';
import { lightField } from './render/lightField';
import type { OnHit, ProjKind } from './weapons';

const Z_AXIS = new THREE.Vector3(0, 0, 1);

export interface ShotOpts {
  kind: ProjKind;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  dmg: number;
  crit: boolean;
  pierce: number;
  /** Zusätzliche Durchschläge, aber nur in einen Gegner direkt dahinter */
  graze?: number;
  knock: number;
  color: number;
  charged: boolean;
  gravity?: number;
  explode?: number;
  bounce?: number;
  homing?: number;
  returns?: boolean;
  onHit?: OnHit;
  life?: number;
  /** Geschoss eines Relikts: löst selbst keine Relikte aus */
  relic?: boolean;
  /** Diese Gegner-IDs werden nicht (nochmal) getroffen */
  skip?: number[];
  /** Mutationen: bei jedem getroffenen Gegner */
  onStrike?: (e: Enemy, pos: THREE.Vector3) => void;
  /** Mutationen: wo das Geschoss liegen bleibt (e = in diesem Gegner) */
  onEnd?: (pos: THREE.Vector3, e: Enemy | null) => void;
}

interface Shot {
  active: boolean;
  kind: ProjKind;
  group: THREE.Group;
  spinner: THREE.Object3D;
  glow: THREE.Sprite;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  speed: number;
  life: number;
  dmg: number;
  crit: boolean;
  pierce: number;
  knock: number;
  gravity: number;
  explode: number;
  bounce: number;
  homing: number;
  returns: boolean;
  returning: boolean;
  onHit?: OnHit;
  charged: boolean;
  relic?: boolean;
  color: number;
  radius: number;
  fxT: number;
  /** Winterauge: Takt der Frostblitze */
  zapT: number;
  hit: Set<number>;
  graze: number;
  onStrike?: ShotOpts['onStrike'];
  onEnd?: ShotOpts['onEnd'];
  /** zuletzt getroffener Gegner */
  last: Enemy | null;
}

/** So weit hinter dem ersten Gegner (plus Körperradius) reicht ein Durchschuss */
const GRAZE_REACH = 1.9;

interface EnemyShot {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  glow: THREE.Sprite;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  dmg: number;
  radius: number;
  color: number;
}

function closestOnSegment(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): { t: number; d2: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz || 0.0001;
  const t = clamp(((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / len2, 0, 1);
  const qx = ax + abx * t - cx;
  const qy = ay + aby * t - cy;
  const qz = az + abz * t - cz;
  return { t, d2: qx * qx + qy * qy + qz * qz };
}

const HIT_RADIUS: Record<ProjKind, number> = {
  arrow: 0.28,
  bolt: 0.3,
  axe: 0.45,
  fireball: 0.45,
  shard: 0.25,
  lance: 0.6,
  javelin: 0.4,
  chakram: 0.55,
  skull: 0.4,
  crystal: 0.22,
  lightning: 0,
  firewave: 1.5,
  cannonball: 0.55,
  orb: 0.75,
  seed: 0.4,
  note: 0.48,
  auger: 0.22,
  pellet: 0.22,
  feather: 0.33,
};

const basic = (c: number, k = 1.6) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });

export class ProjectileManager {
  private shots: Shot[] = [];
  private enemyShots: EnemyShot[] = [];
  private tmpDir = new THREE.Vector3();
  private tmpPoint = new THREE.Vector3();
  private tmpV = new THREE.Vector3();
  private stuckTpl = new Map<ProjKind, THREE.Group>();
  private worldStuck: { obj: THREE.Object3D; life: number }[] = [];

  constructor(
    private scene: THREE.Scene,
    private glowTex: THREE.Texture,
  ) {}

  // ------------------------------------------------------- Visuals
  private buildVisual(kind: ProjKind): { group: THREE.Group; spinner: THREE.Object3D; glow: THREE.Sprite } {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    group.add(spinner);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, z = 0, rx = Math.PI / 2) => {
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = rx;
      m.position.z = z;
      spinner.add(m);
      return m;
    };
    switch (kind) {
      case 'seed':
      case 'note':
      case 'pellet':
      case 'auger':
      case 'feather':
        spinner.add(arsenalShot(kind));
        break;
      case 'arrow': {
        add(new THREE.CylinderGeometry(0.024, 0.024, 1.15, 5), basic(0xd8e6ea, 1));
        add(new THREE.ConeGeometry(0.06, 0.22, 5), basic(0xf4fbff, 1.2), 0.68);
        for (let i = 0; i < 3; i++) {
          const f = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.012, 0.26), basic(0x6fe7c8, 1.2));
          f.position.z = -0.45;
          f.rotation.z = (i / 3) * Math.PI;
          spinner.add(f);
        }
        break;
      }
      case 'bolt': {
        add(new THREE.CylinderGeometry(0.035, 0.035, 0.75, 6), basic(0x6a4a30, 1));
        add(new THREE.ConeGeometry(0.075, 0.2, 4), basic(0xdfe8ee, 1.3), 0.45);
        for (let i = 0; i < 2; i++) {
          const f = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.16), basic(0xffe2a0, 1));
          f.position.z = -0.3;
          f.rotation.z = (i / 2) * Math.PI;
          spinner.add(f);
        }
        break;
      }
      case 'axe': {
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.5, 6), basic(0x5a3a22, 1));
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.22), basic(0xd8e0e8, 1.4));
        head.position.set(0, 0.2, 0.09);
        spinner.add(handle, head);
        break;
      }
      case 'javelin': {
        add(new THREE.CylinderGeometry(0.025, 0.025, 1.7, 6), basic(0x8a6a40, 1));
        add(new THREE.ConeGeometry(0.07, 0.32, 4), basic(0xffd27a, 3), 0.95);
        break;
      }
      case 'fireball': {
        spinner.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), basic(0xff8a2a, 3)));
        spinner.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 1), basic(0xffe0a0, 4)));
        break;
      }
      case 'shard':
      case 'lance': {
        const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), basic(0xa8f0ff, 2.4));
        m.scale.set(kind === 'lance' ? 2 : 0.8, kind === 'lance' ? 2 : 0.8, kind === 'lance' ? 9 : 3.2);
        spinner.add(m);
        break;
      }
      case 'crystal': {
        const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), basic(0xff7ae0, 3));
        m.scale.set(0.8, 0.8, 2.6);
        spinner.add(m);
        break;
      }
      case 'chakram': {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 6, 28), basic(0xd8e8f0, 1.5));
        ring.rotation.x = Math.PI / 2;
        const inner = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.02, 5, 24), basic(0x9fe8ff, 3));
        inner.rotation.x = Math.PI / 2;
        spinner.add(ring, inner);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const sp = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 4), basic(0xd8e8f0, 1.5));
          sp.position.set(Math.cos(a) * 0.33, 0, Math.sin(a) * 0.33);
          sp.rotation.set(0, -a, -Math.PI / 2);
          spinner.add(sp);
        }
        break;
      }
      case 'skull': {
        const sk = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), basic(0xd8d0b8, 1.1));
        sk.scale.set(1, 1, 1.15);
        spinner.add(sk);
        for (const x of [-0.06, 0.06]) {
          const e = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), basic(0x7dff9a, 5));
          e.position.set(x, 0.03, 0.16);
          spinner.add(e);
        }
        break;
      }
      case 'cannonball': {
        spinner.add(new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 10), new THREE.MeshStandardMaterial({ color: 0x2a262c, roughness: 0.4, metalness: 0.9, emissive: 0x2a0e02 })));
        for (const rx of [0, Math.PI / 2]) {
          const band = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.028, 6, 26), basic(0xff8a2a, 3));
          band.rotation.x = rx;
          spinner.add(band);
        }
        break;
      }
      case 'orb': {
        spinner.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 1), basic(0xe8fbff, 2.6)));
        const cage = new THREE.Mesh(new THREE.IcosahedronGeometry(0.52, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x8fe6ff).multiplyScalar(1.6), wireframe: true, transparent: true, opacity: 0.55 }));
        spinner.add(cage);
        for (const tilt of [0.5, -0.8]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.018, 5, 40), basic(0x9fe8ff, 2.4));
          ring.rotation.set(Math.PI / 2 + tilt, tilt, 0);
          spinner.add(ring);
        }
        break;
      }
      default:
        break;
    }
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xffffff,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.5,
      }),
    );
    group.add(glow);
    group.visible = false;
    this.scene.add(group);
    return { group, spinner, glow };
  }

  // ------------------------------------------------------- Spieler-Schüsse
  spawnShot(o: ShotOpts): void {
    let s = this.shots.find((x) => !x.active && x.kind === o.kind);
    if (!s) {
      const v = this.buildVisual(o.kind);
      s = {
        active: false,
        kind: o.kind,
        ...v,
        pos: new THREE.Vector3(),
        prev: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        speed: 0,
        life: 0,
        dmg: 0,
        crit: false,
        pierce: 0,
        knock: 0,
        gravity: 0,
        explode: 0,
        bounce: 0,
        homing: 0,
        returns: false,
        returning: false,
        charged: false,
        color: 0xffffff,
        radius: 0.3,
        fxT: 0,
        zapT: 0,
        hit: new Set<number>(),
        graze: 0,
        last: null,
      };
      this.shots.push(s);
    }
    s.active = true;
    s.pos.copy(o.origin);
    s.prev.copy(o.origin);
    s.vel.copy(o.dir).normalize().multiplyScalar(o.speed);
    s.speed = o.speed;
    s.life = o.life ?? (o.kind === 'firewave' ? 0.9 : o.kind === 'skull' ? 4 : 2.6);
    s.dmg = o.dmg;
    s.crit = o.crit;
    s.pierce = o.pierce;
    s.knock = o.knock;
    s.gravity = o.gravity ?? 0;
    s.explode = o.explode ?? 0;
    s.bounce = o.bounce ?? 0;
    s.homing = o.homing ?? 0;
    s.returns = o.returns ?? false;
    s.returning = false;
    s.onHit = o.onHit;
    s.relic = o.relic;
    s.charged = o.charged;
    s.color = o.color;
    s.radius = HIT_RADIUS[o.kind] * (o.charged && o.kind !== 'lance' ? 1.25 : 1);
    s.fxT = 0;
    s.zapT = 0.15;
    s.hit.clear();
    if (o.skip) for (const id of o.skip) s.hit.add(id);
    s.graze = o.graze ?? 0;
    s.onStrike = o.onStrike;
    s.onEnd = o.onEnd;
    s.last = null;
    const gm = s.glow.material as THREE.SpriteMaterial;
    gm.color.setHex(o.color);
    const big = o.kind === 'fireball' || o.kind === 'firewave' ? 2.4 : o.kind === 'orb' ? 3 : o.kind === 'cannonball' ? 2 : o.kind === 'lance' || o.kind === 'javelin' ? 1.6 : 0.9;
    s.glow.scale.setScalar(big * (o.charged ? 1.5 : 1));
    gm.opacity = o.charged ? 0.85 : 0.5;
    s.spinner.scale.setScalar(o.charged && o.kind !== 'lance' ? 1.35 : 1);
    s.spinner.rotation.set(0, 0, 0);
    s.group.visible = true;
    s.group.position.copy(o.origin);
    this.tmpDir.copy(o.dir).normalize();
    s.group.quaternion.setFromUnitVectors(Z_AXIS, this.tmpDir);
  }

  /** Steht in Flugrichtung direkt hinter `first` noch jemand? */
  private enemyBehind(game: Game, first: Enemy, nx: number, nz: number, skip: Set<number>): boolean {
    for (const o of game.enemies.list) {
      if (o.gone || o === first || skip.has(o.id)) continue;
      const dx = o.pos.x - first.pos.x;
      const dz = o.pos.z - first.pos.z;
      const ahead = dx * nx + dz * nz;
      if (ahead > 0 && ahead <= GRAZE_REACH + o.radius && Math.abs(dx * nz - dz * nx) <= o.radius + 0.3) return true;
    }
    return false;
  }

  /** Flächenschaden (Explosionen, Bodenwellen). */
  explodeAt(
    game: Game,
    p: THREE.Vector3,
    radius: number,
    dmg: number,
    color: number,
    onHit?: OnHit,
    skip?: Set<number>,
    kind: 'fire' | 'light' | 'frost' | 'shock' | 'earth' = onHit?.burn ? 'fire' : onHit?.slow ? 'frost' : 'light',
    onStrike?: ShotOpts['onStrike'],
  ): void {
    let n = 0;
    for (const e of game.enemies.list) {
      if (e.gone || (skip && skip.has(e.id))) continue;
      const dx = e.pos.x - p.x;
      const dz = e.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d - e.radius > radius) continue;
      const fall = 1 - clamp(d / (radius + e.radius), 0, 1) * 0.45;
      const nx = dx / (d || 1);
      const nz = dz / (d || 1);
      game.damageEnemy(e, dmg * fall, false, nx, nz, 11, 'bow', { kind: 'blunt', color, launch: radius > 2.4 ? 7 : 4.5, heavy: radius > 2.4, power: 0.9 });
      if (onHit) game.applyOnHit(e, onHit, dmg * fall);
      onStrike?.(e, p);
      n++;
    }
    game.effects.explosion(p, radius, color, kind);
    game.shake(0.2 + radius * 0.09);
    game.audio.explosion(clamp(radius / 3.5, 0.45, 1.2));
    if (n > 0) {
      game.ui.hitmark();
    }
  }

  /** Kettenblitz: trifft `first` (oder den Punkt) und springt dann weiter. */
  chainLightning(
    game: Game,
    from: THREE.Vector3,
    first: Enemy | null,
    to: THREE.Vector3,
    dmg: number,
    chains: number,
    crit: boolean,
    color = 0x7fd0ff,
    onHit?: OnHit,
    exclude?: number,
    onStrike?: ShotOpts['onStrike'],
  ): void {
    const hit = new Set<number>();
    if (exclude !== undefined) hit.add(exclude);
    let cur = first;
    let src = from.clone();
    if (!cur) {
      game.effects.bolt(src, to, color, 0.07);
      game.effects.burst(to, color, 6, 3, { up: 0.6, life: 0.3, size: 0.1 });
      return;
    }
    let jumps = chains;
    let d = dmg;
    while (cur) {
      const target = new THREE.Vector3(cur.pos.x, cur.pos.y + cur.height * 0.55, cur.pos.z);
      game.effects.bolt(src, target, color, 0.07);
      hit.add(cur.id);
      const dx = cur.pos.x - src.x;
      const dz = cur.pos.z - src.z;
      const l = Math.hypot(dx, dz) || 1;
      game.damageEnemy(cur, d, crit, dx / l, dz / l, 3, 'bow', { kind: 'magic', color, power: 0.8 });
      if (onHit) game.applyOnHit(cur, { ...onHit, chain: 0 }, d);
      game.applySlow(cur, 0.3, 0.5);
      onStrike?.(cur, target);
      game.effects.burst(target, color, 6, 3, { up: 0.5, life: 0.3, size: 0.1 });
      if (jumps-- <= 0) break;
      src = target;
      d *= 0.85;
      let best: Enemy | null = null;
      let bd = 8 * 8;
      for (const e of game.enemies.list) {
        if (e.gone || hit.has(e.id)) continue;
        const ex = e.pos.x - cur.pos.x;
        const ez = e.pos.z - cur.pos.z;
        const dd = ex * ex + ez * ez;
        if (dd < bd) {
          bd = dd;
          best = e;
        }
      }
      cur = best;
    }
    game.audio.arrowHit();
  }

  private nearestEnemy(game: Game, p: THREE.Vector3, maxD: number, skip?: Set<number>, ahead?: THREE.Vector3): Enemy | null {
    let best: Enemy | null = null;
    let bd = maxD * maxD;
    for (const e of game.enemies.list) {
      if (e.gone || (skip && skip.has(e.id))) continue;
      const dx = e.pos.x - p.x;
      const dz = e.pos.z - p.z;
      if (ahead && dx * ahead.x + dz * ahead.z < 0) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) {
        bd = d2;
        best = e;
      }
    }
    return best;
  }

  private deactivate(s: Shot, at: THREE.Vector3 | null = null): void {
    s.active = false;
    s.group.visible = false;
    const end = s.onEnd;
    s.onEnd = undefined;
    if (at) end?.(at, s.last);
  }

  private impact(game: Game, s: Shot, p: THREE.Vector3): void {
    if (s.explode > 0) {
      this.explodeAt(game, p, s.explode, s.dmg * 0.8, s.color, s.onHit, s.hit, undefined, s.onStrike);
    } else {
      game.effects.sparks(p, 0, 0.8, 0, s.color, 5, 5, 0.9);
      game.effects.dust(p, 2, 0.25, 0x9a8670, 0.6);
    }
  }

  private updateShots(dt: number, game: Game): void {
    const player = game.player;
    for (const s of this.shots) {
      if (!s.active) continue;
      s.prev.copy(s.pos);

      // Steuerung: Rückkehr, Zielsuche
      if (s.returning) {
        this.tmpV.set(player.pos.x - s.pos.x, player.pos.y + 1.3 - s.pos.y, player.pos.z - s.pos.z);
        const d = this.tmpV.length();
        if (d < 1.1) {
          this.deactivate(s);
          continue;
        }
        s.vel.lerp(this.tmpV.multiplyScalar((s.speed * 1.3) / d), Math.min(1, dt * 8));
      } else if (s.homing > 0) {
        this.tmpDir.copy(s.vel).normalize();
        const t = this.nearestEnemy(game, s.pos, 26, s.hit, this.tmpDir);
        if (t) {
          this.tmpV.set(t.pos.x - s.pos.x, t.pos.y + t.height * 0.55 - s.pos.y, t.pos.z - s.pos.z).normalize().multiplyScalar(s.speed);
          s.vel.lerp(this.tmpV, Math.min(1, dt * s.homing));
          s.vel.setLength(s.speed);
        }
      }
      s.vel.y -= s.gravity * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.life -= dt;
      if (s.life <= 0) {
        if (s.returns && !s.returning) {
          s.returning = true;
          s.life = 3;
        } else {
          if (s.explode > 0) this.impact(game, s, s.pos);
          this.deactivate(s, s.pos);
          continue;
        }
      }

      // Boden
      const ground = game.world.heightAt(s.pos.x, s.pos.z);
      if (s.kind === 'firewave') {
        s.pos.y = ground + 0.35;
      } else if (s.kind === 'orb' && s.pos.y < ground + 1.1) {
        // die Frostkugel schwebt über das Gelände
        s.pos.y = ground + 1.1;
        s.vel.y = Math.max(0, s.vel.y);
      } else if (s.kind === 'chakram' && s.pos.y < ground + 0.6) {
        s.pos.y = ground + 0.6;
        s.vel.y = Math.abs(s.vel.y) * 0.3;
      } else if (s.pos.y < ground + 0.05) {
        this.impact(game, s, s.pos);
        this.deactivate(s, s.pos);
        continue;
      }

      // Hindernisse: Baeume, Felsen, Saeulen, Feuerschalen fangen Geschosse ab
      const blockR = s.kind === 'arrow' || s.kind === 'bolt' ? 0.05 : Math.min(0.22, s.radius * 0.4);
      const block = game.world.blockShot(s.prev.x, s.prev.y, s.prev.z, s.pos.x, s.pos.y, s.pos.z, blockR);
      if (block) {
        this.tmpPoint.set(block.x, block.y, block.z);
        const sticks = (s.kind === 'arrow' || s.kind === 'bolt') && s.explode <= 0;
        if (s.explode > 0 && (s.pierce <= 0 || s.kind === 'orb')) {
          this.impact(game, s, this.tmpPoint);
        } else {
          game.effects.sparks(this.tmpPoint, block.nx, 0.8, block.nz, s.color, 4, 5, 0.9);
          game.effects.dust(this.tmpPoint, 2, 0.2, 0x9a8670, 0.55);
          if (sticks) {
            this.tmpDir.copy(s.vel).normalize();
            const obj = this.buildStuck(s.kind);
            obj.position.copy(this.tmpPoint).addScaledVector(this.tmpDir, -0.06);
            obj.quaternion.setFromUnitVectors(Z_AXIS, this.tmpDir);
            this.scene.add(obj);
            this.worldStuck.push({ obj, life: 16 });
            if (this.worldStuck.length > 48) this.scene.remove(this.worldStuck.shift()!.obj);
          }
          game.audio.thud(0.45);
        }
        this.deactivate(s, this.tmpPoint);
        continue;
      }

      // Treffer
      let guard = 0;
      while (s.active && guard++ < 10) {
        let best: { e: Enemy; t: number } | null = null;
        for (const e of game.enemies.list) {
          if (e.gone || s.hit.has(e.id)) continue;
          const cy = e.pos.y + e.height * 0.52;
          const rr = Math.max(e.radius * 0.9, 0.55) + s.radius;
          const c = closestOnSegment(s.prev.x, s.prev.y, s.prev.z, s.pos.x, s.pos.y, s.pos.z, e.pos.x, cy, e.pos.z);
          if (c.d2 <= rr * rr && (!best || c.t < best.t)) best = { e, t: c.t };
        }
        if (!best) break;
        const e = best.e;
        s.hit.add(e.id);
        const len = Math.hypot(s.vel.x, s.vel.z) || 1;
        const nx = s.vel.x / len;
        const nz = s.vel.z / len;
        this.tmpPoint.lerpVectors(s.prev, s.pos, best.t);
        const big = s.charged || s.kind === 'javelin' || s.kind === 'lance' || s.kind === 'axe';
        const magic = s.kind === 'seed' || s.kind === 'note' || s.kind === 'feather' || s.kind === 'orb' || s.kind === 'fireball' || s.kind === 'skull' || s.kind === 'crystal' || s.kind === 'shard' || s.kind === 'firewave';
        // Pfeile und Bolzen, die hier enden, bleiben sichtbar stecken – sonst wirkt es, als flögen sie durch
        const behind = s.graze > 0 && s.pierce <= 0 && this.enemyBehind(game, e, nx, nz, s.hit);
        const stops = (s.kind === 'arrow' || s.kind === 'bolt') && s.pierce <= 0 && !behind && s.bounce <= 0 && !s.returns;
        if (stops) {
          this.tmpDir.copy(s.vel).normalize();
          e.stick(this.buildStuck(s.kind), this.tmpPoint, this.tmpDir);
        }
        game.damageEnemy(e, s.dmg, s.crit, nx, nz, s.knock * (big ? 1.4 : 1), 'bow', {
          kind: magic ? 'magic' : s.kind === 'axe' || s.kind === 'chakram' ? 'slash' : stops ? 'stick' : 'pierce',
          color: s.color,
          power: big ? 1.3 : s.kind === 'crystal' ? 0.55 : 0.85,
          heavy: s.charged,
          launch: s.charged ? 4 : 0,
          relic: s.relic,
        });
        if (s.onHit) game.applyOnHit(e, s.onHit, s.dmg);
        s.last = e;
        s.onStrike?.(e, this.tmpPoint);
        game.audio.arrowHit(big);
        game.ui.hitmark();
        if (big && !s.relic) {
          game.shake(s.charged ? 0.3 : 0.14);
          game.kick(nx, 0, nz, s.charged ? 1.8 : 0.8);
        }
        if (s.explode > 0 && s.pierce <= 0 && s.bounce <= 0) {
          this.impact(game, s, this.tmpPoint);
          this.deactivate(s, this.tmpPoint);
          break;
        }
        if (s.bounce > 0) {
          s.bounce--;
          const next = this.nearestEnemy(game, e.pos, 12, s.hit);
          if (next) {
            this.tmpV.set(next.pos.x - s.pos.x, next.pos.y + next.height * 0.5 - s.pos.y, next.pos.z - s.pos.z).normalize();
            s.vel.copy(this.tmpV).multiplyScalar(s.speed);
            s.life = Math.max(s.life, 1.2);
            break;
          }
          s.bounce = 0;
        }
        if (s.pierce > 0) {
          s.pierce--;
          continue;
        }
        if (behind) {
          // noch kurz weiterfliegen, gerade weit genug für den Gegner dahinter
          s.graze--;
          s.life = Math.min(s.life, (GRAZE_REACH + 1.5) / Math.max(1, s.speed));
          continue;
        }
        if (s.returns) {
          s.returning = true;
          s.life = 3;
          s.onEnd?.(this.tmpPoint, e);
          s.onEnd = undefined;
          break;
        }
        this.deactivate(s, this.tmpPoint);
        break;
      }
      if (!s.active) continue;

      // Darstellung
      s.group.position.copy(s.pos);
      if (s.kind !== 'chakram') {
        this.tmpDir.copy(s.vel).normalize();
        s.group.quaternion.setFromUnitVectors(Z_AXIS, this.tmpDir);
      }
      if (s.kind === 'axe') s.spinner.rotation.x += dt * 20;
      else if (s.kind === 'chakram') s.spinner.rotation.y += dt * 24;
      else if (s.kind === 'fireball') s.spinner.rotation.set(s.life * 9, s.life * 7, 0);
      else if (s.kind === 'shard' || s.kind === 'crystal' || s.kind === 'lance') s.spinner.rotation.z += dt * 10;
      else if (s.kind === 'auger' || s.kind === 'seed' || s.kind === 'note') s.spinner.rotation.z += dt * 18;
      else if (s.kind === 'cannonball') s.spinner.rotation.x += dt * 9;
      else if (s.kind === 'orb') {
        s.spinner.rotation.y += dt * 3.2;
        s.spinner.rotation.x += dt * 1.7;
        this.zap(dt, game, s);
      }

      this.emitTrail(dt, game, s);
    }
  }

  /** Winterauge: Frostblitze auf alles in der Nähe der Kugel. */
  private zap(dt: number, game: Game, s: Shot): void {
    s.zapT -= dt;
    if (s.zapT > 0) return;
    s.zapT = 0.34;
    const range = s.charged ? 6.8 : 5;
    const near = game.enemies.list
      .filter((e) => !e.gone)
      .map((e) => ({ e, d: Math.hypot(e.pos.x - s.pos.x, e.pos.z - s.pos.z) - e.radius }))
      .filter((x) => x.d < range)
      .sort((a, b) => a.d - b.d)
      .slice(0, s.charged ? 6 : 3);
    for (const { e } of near) {
      const at = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z);
      game.effects.bolt(s.pos, at, s.color, 0.04, 0.16);
      game.effects.glint(at.x, at.y, at.z, 0xe8fbff, 0.9, 0.1);
      game.damageEnemy(e, s.dmg * 0.45, false, 0, 0, 0, 'bow', { kind: 'magic', color: s.color, power: 0.35 });
      if (s.onHit) game.applyOnHit(e, s.onHit, s.dmg * 0.45);
    }
    if (near.length) game.audio.beamTick();
  }

  /** Steckender Pfeil: Schaft, Federn – geteilte Geometrie für alle. */
  private buildStuck(kind: ProjKind): THREE.Object3D {
    let tpl = this.stuckTpl.get(kind);
    if (!tpl) {
      tpl = new THREE.Group();
      const v = this.buildVisual(kind);
      // Schaft, Spitze und Federn – ohne Leuchtsprite
      for (const part of [...v.spinner.children]) {
        const m = part as THREE.Mesh;
        m.castShadow = false;
        m.userData.shared = true;
        m.userData.stuck = true;
        tpl.add(m);
      }
      this.stuckTpl.set(kind, tpl);
    }
    return tpl.clone();
  }

  /** Leuchtschweif: lückenlos entlang der zurückgelegten Strecke. */
  private emitTrail(dt: number, game: Game, s: Shot): void {
    const fx = game.effects;
    const len = s.prev.distanceTo(s.pos);
    lightField.point(s.pos.x, s.pos.y, s.pos.z, s.color, s.charged ? 8 : 5, s.charged ? 2.4 : 1.1);
    if (len > 0.001) {
      const thin = s.kind === 'pellet' || s.kind === 'auger' || s.kind === 'arrow' || s.kind === 'bolt' || s.kind === 'crystal' || s.kind === 'axe' || s.kind === 'chakram';
      const size = (thin ? 0.17 : 0.34) * (s.charged ? 1.8 : 1) * (s.kind === 'crystal' ? 0.7 : 1);
      const life = s.charged || !thin ? 0.2 : 0.11;
      const steps = Math.min(8, Math.ceil(len / (size * 1.4)));
      for (let i = 0; i < steps; i++) {
        const k = i / steps;
        this.tmpV.lerpVectors(s.prev, s.pos, k);
        fx.glow(this.tmpV.x, this.tmpV.y, this.tmpV.z, s.color, size, life * (0.7 + k * 0.3), s.charged ? 2.6 : 1.7, 0.25, thin && !s.charged ? 0.55 : 0.85);
      }
    }
    s.fxT -= dt;
    if (s.fxT > 0) return;
    if (s.kind === 'cannonball') {
      s.fxT = 0.03;
      fx.smoke(s.pos, 1, 0.2, 0x241a16, 0.45);
      fx.burst(s.pos, 0xff8a2a, 3, 1.8, { up: 0.4, life: 0.3, size: 0.13, gravity: 2, drag: 2 });
    } else if (s.kind === 'orb') {
      s.fxT = 0.05;
      fx.burst(s.pos, 0xbff0ff, 2, 1.6, { up: 0.2, life: 0.55, size: 0.09, gravity: 3, drag: 2 });
    } else if (s.kind === 'fireball') {
      s.fxT = 0.02;
      fx.burst(s.pos, s.charged ? 0xffb04a : 0xff6a1a, 2, 1.2, { up: 0.6, life: 0.35, size: s.charged ? 0.22 : 0.15, gravity: -2, drag: 2 });
      if (s.charged) fx.smoke(s.pos, 1, 0.3, 0x2a1c14, 0.35);
    } else if (s.kind === 'firewave') {
      s.fxT = 0.016;
      fx.burst(s.pos, Math.random() < 0.5 ? 0xff5a1a : 0xffb04a, 5, 2.2, { up: 1.6, life: 0.45, size: 0.22, gravity: -4, drag: 2 });
      fx.decals.add('scorch', s.pos.x, s.pos.z, 1.5, { color: 0x0a0604, opacity: 0.4, life: 4 });
      s.fxT = 0.06;
    } else if (s.kind === 'skull') {
      s.fxT = 0.04;
      fx.burst(s.pos, 0x7dff9a, 1, 0.6, { up: 0.3, life: 0.4, size: 0.1, gravity: -1, drag: 2 });
    } else if (s.kind === 'javelin' || s.kind === 'lance' || s.charged) {
      s.fxT = 0.03;
      fx.burst(s.pos, s.color, 2, 1.6, { up: 0.2, life: 0.3, size: 0.09, gravity: 0, drag: 3 });
    } else {
      s.fxT = 1;
    }
  }

  /** Konterklinge: gegnerische Geschosse vor dem Spieler zurückschlagen. */
  deflect(game: Game, p: THREE.Vector3, radius: number, yaw: number): void {
    for (const s of this.enemyShots) {
      if (!s.active) continue;
      const dx = s.pos.x - p.x;
      const dz = s.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > radius || (d > 2 && (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d < -0.2)) continue;
      s.active = false;
      s.mesh.visible = false;
      const t = this.nearestEnemy(game, s.pos, 45);
      const dir = t ? new THREE.Vector3(t.pos.x - s.pos.x, t.pos.y + t.height * 0.55 - s.pos.y, t.pos.z - s.pos.z) : new THREE.Vector3(dx, 0, dz);
      dir.normalize();
      this.spawnShot({ kind: 'lance', origin: s.pos.clone(), dir, speed: 55, dmg: Math.max(90, game.player.meleeDamage * 4), crit: true, pierce: 2, knock: 9, color: 0xffe9a8, charged: true });
      game.effects.glint(s.pos.x, s.pos.y, s.pos.z, 0xffe9a8, 3, 0.18);
      game.effects.sparks(s.pos, dir.x, 0.3, dir.z, 0xffe9a8, 14, 12, 0.6);
      game.audio.crit();
      game.shake(0.3);
    }
  }

  /** Fliegt gleich ein gegnerisches Geschoss in den Spieler? (perfektes Ausweichen) */
  threatens(player: Player): boolean {
    const p = player.pos;
    for (const s of this.enemyShots) {
      if (!s.active) continue;
      const dx = p.x - s.pos.x;
      const dy = p.y + 1.05 - s.pos.y;
      const dz = p.z - s.pos.z;
      if (Math.abs(dy) > 1.6 || dx * dx + dz * dz > 7) continue;
      if (dx * s.vel.x + dz * s.vel.z > 0) return true;
    }
    return false;
  }

  // ------------------------------------------------- Gegner-Projektile
  spawnEnemyShot(origin: THREE.Vector3, dir: THREE.Vector3, dmg: number, speed: number, color: number, radius: number): void {
    let s = this.enemyShots.find((x) => !x.active);
    if (!s) {
      if (this.enemyShots.length >= 80) s = this.enemyShots[0];
      else {
        s = this.createEnemyShot();
        this.enemyShots.push(s);
      }
    }
    s.active = true;
    s.pos.copy(origin);
    s.vel.copy(dir).multiplyScalar(speed);
    s.life = 5;
    s.dmg = dmg;
    s.radius = radius;
    s.color = color;
    s.mat.color.setHex(color);
    (s.glow.material as THREE.SpriteMaterial).color.setHex(color);
    s.mesh.scale.setScalar(radius * 1.15);
    s.glow.scale.setScalar(radius * 4.2);
    s.mesh.position.copy(origin);
    s.mesh.visible = true;
  }

  private createEnemyShot(): EnemyShot {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff7a3c,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mat);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xff7a3c,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.8,
      }),
    );
    mesh.add(glow);
    mesh.visible = false;
    this.scene.add(mesh);
    return { active: false, mesh, mat, glow, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, dmg: 0, radius: 0.2, color: 0xff7a3c };
  }

  private updateEnemyShots(dt: number, game: Game): void {
    const player = game.player;
    for (const s of this.enemyShots) {
      if (!s.active) continue;
      this.tmpV.copy(s.pos);
      s.pos.addScaledVector(s.vel, dt);
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const ground = game.world.heightAt(s.pos.x, s.pos.z);
      if (s.pos.y < ground + 0.15) {
        game.effects.burst(s.pos, s.color, 8, 4, { up: 1, life: 0.3, size: 0.12 });
        game.effects.decals.add('scorch', s.pos.x, s.pos.z, 1.1, { color: 0x080406, opacity: 0.55, life: 4 });
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const block = game.world.blockShot(this.tmpV.x, this.tmpV.y, this.tmpV.z, s.pos.x, s.pos.y, s.pos.z, s.radius * 0.5);
      if (block) {
        this.tmpPoint.set(block.x, block.y, block.z);
        game.effects.sparks(this.tmpPoint, block.nx, 0.6, block.nz, s.color, 6, 4, 0.9);
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const dx = s.pos.x - player.pos.x;
      const dy = s.pos.y - (player.pos.y + 1.05);
      const dz = s.pos.z - player.pos.z;
      const rr = s.radius + 0.55;
      if (dx * dx + dy * dy + dz * dz < rr * rr && player.invuln <= 0 && player.dashT <= 0) {
        player.takeDamage(s.dmg, game);
        game.effects.explosion(s.pos, 0.9, s.color, 'light');
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      if (game.shared && this.absorbed(s, rr, game)) continue;
      s.mesh.position.copy(s.pos);
      s.glow.scale.setScalar(s.radius * 4.2 * (1 + Math.sin(s.life * 22) * 0.12));
      lightField.point(s.pos.x, s.pos.y, s.pos.z, s.color, 5, 1.3);
      // Schweif, damit man die Flugbahn lesen kann
      game.effects.glow(s.pos.x, s.pos.y, s.pos.z, s.color, s.radius * 2.2, 0.16, 1.6, 0.3, 0.7);
    }
  }

  /** Koop: trifft es einen Mitspieler, ist es auch hier weg (den Schaden rechnet er selbst) */
  private absorbed(s: EnemyShot, rr: number, game: Game): boolean {
    for (const h of game.heroes) {
      if (h === game.player || h.dashT > 0) continue;
      if ((s.pos.x - h.pos.x) ** 2 + (s.pos.y - h.pos.y - 1.05) ** 2 + (s.pos.z - h.pos.z) ** 2 >= rr * rr) continue;
      game.effects.explosion(s.pos, 0.9, s.color, 'light');
      s.active = false;
      s.mesh.visible = false;
      return true;
    }
    return false;
  }

  update(dt: number, game: Game): void {
    for (let i = this.worldStuck.length - 1; i >= 0; i--) {
      const w = this.worldStuck[i];
      w.life -= dt;
      if (w.life <= 0) {
        this.scene.remove(w.obj);
        this.worldStuck.splice(i, 1);
      }
    }
    this.updateShots(dt, game);
    this.updateEnemyShots(dt, game);
  }

  clear(): void {
    for (const w of this.worldStuck) this.scene.remove(w.obj);
    this.worldStuck.length = 0;
    for (const s of this.shots) this.deactivate(s);
    for (const s of this.enemyShots) {
      s.active = false;
      s.mesh.visible = false;
    }
  }
}
