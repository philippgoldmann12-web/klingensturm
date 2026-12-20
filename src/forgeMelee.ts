import * as THREE from 'three';
import type { Enemy } from './enemies';
import type { Game } from './game';
import { modById } from './forge';
import { angleDelta, clamp, easeOutCubic, lerp, TAU } from './math';
import { cone, deform, lathe, makeCharMaterial, sphere } from './models';
import type { WeaponDef } from './weapons';
import { crescentGeometry, crescentMaterial, runeDisc, spectralMaterial, vortexDisc } from './vfx/magic';
import type { Ribbon, Ribbons } from './vfx/ribbon';
import { heightAt } from './world';

/**
 * Laufzeit der Nahkampf-Mutationen: alles, was nach dem Klick in der Welt weiterlebt –
 * fliegende Klingen, Klingenkreis, Schattenechos, Siegel, Kanonenkugeln, Blutsicheln.
 */

const C = {
  wurf: modById('wurf').color,
  orbit: modById('orbit').color,
  echo: modById('echo').color,
  siegel: modById('siegel').color,
  billard: modById('billard').color,
  blut: modById('blutmond').color,
  konter: modById('konter').color,
  sprint: modById('sprint').color,
  beben: modById('beben').color,
  phantom: modById('phantom').color,
  brand: modById('brand').color,
};

const RIFT_COLOR = 0xc86aff;
const MAX_PHANTOMS = 5;
const PHANTOM_LIFE = 12;
const MAX_PATCHES = 36;
const PATCH_LIFE = 3.4;

interface Flyer {
  obj: THREE.Group;
  spinner: THREE.Object3D;
  pos: THREE.Vector3;
  from: THREE.Vector3;
  target: THREE.Vector3;
  phase: 'out' | 'saw' | 'back';
  t: number;
  dur: number;
  /** Bogen der Flugbahn: seitliche Auslenkung */
  curve: number;
  saw: boolean;
  sawDur: number;
  tick: number;
  hit: Set<number>;
  speed: number;
  /** Lichtschweife der beiden Klingenenden */
  trails: [Ribbon, Ribbon];
  spin: number;
  /** Runenkreis unter der Säge */
  disc: THREE.Mesh | null;
}

interface Ball {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  owner: Enemy | null;
  radius: number;
  t: number;
  gen: number;
  hit: Set<number>;
  trail: Ribbon;
}

interface Seal {
  e: Enemy;
  n: number;
  sprite: THREE.Sprite;
  disc: THREE.Mesh;
  pop: number;
}

interface Crescent {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  t: number;
  width: number;
  mult: number;
  hit: Set<number>;
  mat: THREE.ShaderMaterial;
  trails: [Ribbon, Ribbon];
}

interface Fissure {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  travelled: number;
  next: number;
  scale: number;
  hit: Set<number>;
}

interface Spike {
  mesh: THREE.Mesh;
  t: number;
  h: number;
}

interface Phantom {
  group: THREE.Group;
  body: THREE.Group;
  arm: THREE.Group;
  pos: THREE.Vector3;
  disc: THREE.Mesh;
  t: number;
  cd: number;
  swing: number;
  slot: number;
}

interface Patch {
  x: number;
  z: number;
  y: number;
  t: number;
  fx: number;
}

interface Rift {
  from: THREE.Vector3;
  dir: THREE.Vector3;
  len: number;
  mult: number;
  t: number;
  fx: number;
  lines: Ribbon[];
  discs: THREE.Mesh[];
}

interface Timed {
  t: number;
  run: () => void;
}

/** Siegel-Zeichen: Raute mit 1–5 Punkten. */
function sealTexture(n: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  g.rotate(Math.PI / 4);
  g.fillStyle = n >= 5 ? '#ff5a3c' : 'rgba(30,18,6,0.85)';
  g.strokeStyle = n >= 5 ? '#fff0c0' : '#ffc44d';
  g.lineWidth = 9;
  g.fillRect(-36, -36, 72, 72);
  g.strokeRect(-36, -36, 72, 72);
  g.rotate(-Math.PI / 4);
  g.fillStyle = n >= 5 ? '#fff6d8' : '#ffd36e';
  g.font = '900 56px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 0, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class ForgeMelee {
  private flyers: Flyer[] = [];
  private balls: Ball[] = [];
  private seals = new Map<number, Seal>();
  private crescents: Crescent[] = [];
  private timers: Timed[] = [];
  private models = new Map<string, THREE.Group>();
  private sealTex: THREE.Texture[] = [];
  private ghostMats = new Map<number, THREE.ShaderMaterial>();

  // Klingentanz
  private orbitals: THREE.Group[] = [];
  private orbitKey = '';
  private orbitAngle = 0;
  private orbitHits = new Map<number, number>();
  private slingT = 0;
  private slingPower = 0;
  private pulseT = 0;
  private orbitR = 2.4;
  private orbitTrails: Ribbon[] = [];
  private orbitDisc: THREE.Mesh | null = null;
  private sprintTrails: Ribbon[] = [];
  private konterDiscs: THREE.Mesh[] = [];
  private echoDiscs = new Set<THREE.Mesh>();
  private clock = 0;

  // Klingensprint
  private sprintHits = new Set<number>();
  private konterFx = 0;

  // Erdspalter, Phantomheer, Brandspur, Leerenriss
  private fissures: Fissure[] = [];
  private spikes: Spike[] = [];
  private spikePool: THREE.Mesh[] = [];
  private spikeGeo = deform(cone(0.42, 1.7, 5), (v) => {
    v.y += 0.85;
    v.x += Math.sin(v.y * 5) * 0.06;
    v.z += Math.cos(v.y * 4) * 0.06;
  });
  private spikeMat = new THREE.MeshStandardMaterial({ color: 0x5a4432, roughness: 0.95, flatShading: true, emissive: 0x2a1204 });
  private phantoms: Phantom[] = [];
  private phantomTpl = new Map<string, THREE.Group>();
  private patches: Patch[] = [];
  private lastPatch = new THREE.Vector3(1e9, 0, 0);
  private burnT = 0;
  private rifts: Rift[] = [];

  private tmp = new THREE.Vector3();
  private ribbons: Ribbons | null = null;
  private tmp2 = new THREE.Vector3();
  private crescentGeo = crescentGeometry(2.7, 1.7, 1.2);

  constructor(private scene: THREE.Scene) {
    for (let i = 1; i <= 5; i++) this.sealTex[i] = sealTexture(i);
  }

  /** Waffe gerade unterwegs? (Hand bleibt dann leer) */
  get bladeAway(): boolean {
    return this.flyers.length > 0;
  }

  /** Eigene Kopie des Waffenmodells, frei in der Szene verwendbar. */
  private weaponCopy(def: WeaponDef, scale: number, color: number): THREE.Group {
    const key = `${def.id}:${color}`;
    let tpl = this.models.get(key);
    if (!tpl) {
      const mat = makeCharMaterial(def.color, 0.9, THREE.DoubleSide, 0.45);
      const model = def.build(mat);
      // Geisterklinge in der Farbe der Mutation
      let ghost = this.ghostMats.get(color);
      if (!ghost) this.ghostMats.set(color, (ghost = spectralMaterial(color, 0.7, 2.1)));
      model.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = ghost;
      });
      // Mitte der Waffe in den Ursprung, Spitze nach +Z, flach liegend
      model.root.position.set(0, 0, -model.length * 0.45);
      model.root.rotation.x = Math.PI / 2;
      tpl = new THREE.Group();
      tpl.add(model.root);
      tpl.userData.length = model.length;
      this.models.set(key, tpl);
    }
    const c = tpl.clone();
    c.userData.length = tpl.userData.length;
    c.scale.setScalar(scale);
    return c;
  }

  // ============================================================ Wurfklinge
  throwBlade(game: Game, saw: boolean, charge: number): void {
    if (this.flyers.length) return;
    const p = game.player;
    const def = p.meleeDef;
    const m = def.melee!;
    const reach = p.meleeReach;
    const dx = game.aimPoint.x - p.pos.x;
    const dz = game.aimPoint.z - p.pos.z;
    const l = Math.hypot(dx, dz) || 1;
    const dist = clamp(l, 4, reach * 3.4 + (saw ? 2 : 0));
    const count = m.style === 'dual' ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const spread = count === 2 ? (i === 0 ? -0.22 : 0.22) : 0;
      const yaw = Math.atan2(dx, dz) + spread;
      const holder = new THREE.Group();
      const spinner = this.weaponCopy(def, 2.1, C.wurf);
      holder.add(spinner);
      const trail = () => game.effects.ribbons.follow({ color: C.wurf, width: 0.55, life: 0.24, boost: 1.8 });
      // vordere Kante angehoben, damit man von hinten die Fläche sieht statt der Kante
      holder.rotation.order = 'YXZ';
      holder.rotation.set(-0.5, yaw, 0);
      this.scene.add(holder);
      const from = new THREE.Vector3(p.pos.x, p.pos.y + 1.15, p.pos.z);
      const target = new THREE.Vector3(p.pos.x + Math.sin(yaw) * dist, 0, p.pos.z + Math.cos(yaw) * dist);
      target.y = heightAt(target.x, target.z) + 1.1;
      holder.position.copy(from);
      this.flyers.push({
        obj: holder,
        spinner,
        pos: from.clone(),
        from,
        target,
        phase: 'out',
        t: 0,
        dur: (0.2 + dist / 34) / Math.sqrt(p.stats.attackSpeed),
        curve: saw ? 0 : (count === 2 ? (i === 0 ? -1.6 : 1.6) : 2.1),
        saw,
        sawDur: 1.4 + 2 * charge,
        tick: 0,
        hit: new Set(),
        speed: 8,
        trails: [trail(), trail()],
        spin: 0,
        disc: null,
      });
    }
    game.audio.swing(2, true, 'sweep');
  }

  private updateFlyers(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const f = this.flyers[i];
      const def = p.meleeDef;
      const len = (f.spinner.userData.length as number) * 2.1;
      const radius = clamp(len * 0.5, 0.9, 1.7);
      this.tmp2.copy(f.pos);
      if (f.phase === 'out') {
        f.t += dt;
        const k = Math.min(1, f.t / f.dur);
        const e = easeOutCubic(k);
        f.pos.lerpVectors(f.from, f.target, e);
        const dx = f.target.x - f.from.x;
        const dz = f.target.z - f.from.z;
        const l = Math.hypot(dx, dz) || 1;
        const side = Math.sin(e * Math.PI) * f.curve;
        f.pos.x += (-dz / l) * side;
        f.pos.z += (dx / l) * side;
        if (k >= 1) {
          f.hit.clear();
          f.phase = f.saw ? 'saw' : 'back';
          f.t = 0;
          if (f.saw) {
            f.disc = runeDisc(C.wurf, 0.85, 1.6);
            f.disc.position.set(f.pos.x, heightAt(f.pos.x, f.pos.z) + 0.14, f.pos.z);
            this.scene.add(f.disc);
            game.effects.ring(f.pos, C.wurf, 0.4, p.meleeReach, 0.4, 0.9, true);
            game.audio.heavySwing();
          }
        }
      } else if (f.phase === 'saw') {
        f.t += dt;
        f.tick -= dt;
        const R = p.meleeReach * 0.95;
        if (f.tick <= 0) {
          f.tick = 0.17 / Math.sqrt(p.stats.attackSpeed);
          let n = 0;
          for (const e of game.enemies.list) {
            if (e.gone) continue;
            const dx = e.pos.x - f.pos.x;
            const dz = e.pos.z - f.pos.z;
            const d = Math.hypot(dx, dz) || 0.001;
            if (d - e.radius > R) continue;
            p.strike(game, e, def.melee!.heavyMult * 0.24, -dz / d, dx / d, 0.6, { kind: 'slash', heavy: true, power: 0.6 });
            if (!e.dead && e.type !== 'boss') e.pull(f.pos.x, f.pos.z, 2.2);
            n++;
          }
          const ground = this.tmp.set(f.pos.x, f.pos.y, f.pos.z);
          const a = f.t * 17;
          game.effects.shapes.arc(ground, a, 2.6, -0.4, R * 0.35, R, { color: C.wurf, dur: 0.22, boost: 2, alpha: 0.9 });
          if (n > 0) {
            game.audio.swordHit(false, 'slash');
            game.shake(0.12);
          }
        }
        if (f.t >= f.sawDur) {
          f.phase = 'back';
          f.hit.clear();
          f.t = 0;
        }
      } else {
        f.speed = Math.min(42, f.speed + dt * 70);
        this.tmp.set(p.pos.x, p.pos.y + 1.15, p.pos.z).sub(f.pos);
        const d = this.tmp.length();
        if (d <= f.speed * dt + 0.7) {
          this.removeFlyer(f);
          this.flyers.splice(i, 1);
          game.effects.glint(p.pos.x, p.pos.y + 1.3, p.pos.z, def.color, 1.4, 0.14);
          game.audio.uiClick();
          game.punch(0.6);
          continue;
        }
        this.tmp.multiplyScalar((f.speed * dt) / d);
        // gespiegelter Bogen auf dem Rückweg
        const side = f.curve * clamp(d / 10, 0, 1) * dt * 2.4;
        const l = Math.hypot(this.tmp.x, this.tmp.z) || 1;
        f.pos.add(this.tmp);
        f.pos.x += (this.tmp.z / l) * side;
        f.pos.z += (-this.tmp.x / l) * side;
      }

      f.obj.position.copy(f.pos);
      f.spinner.rotation.y += dt * (f.phase === 'saw' ? 34 : 24);
      // Schweife der Klingenenden, in Zwischenschritten, damit die Kreise rund bleiben
      const spin0 = f.spin;
      f.spin += dt * (f.phase === 'saw' ? 34 : 24);
      for (let s = 1; s <= 4; s++) {
        this.tmp.lerpVectors(this.tmp2, f.pos, s / 4);
        const a = f.obj.rotation.y + lerp(spin0, f.spin, s / 4);
        const rx = Math.sin(a) * len * 0.45;
        const rz = Math.cos(a) * len * 0.45;
        f.trails[0].push(this.tmp.x + rx, this.tmp.y, this.tmp.z + rz);
        f.trails[1].push(this.tmp.x - rx, this.tmp.y, this.tmp.z - rz);
      }
      if (f.disc) {
        if (f.phase === 'saw') {
          f.disc.rotation.y += dt * 4;
          f.disc.scale.setScalar(p.meleeReach * 0.95 * Math.min(1, f.t * 6));
        } else {
          this.dropDisc(f.disc);
          f.disc = null;
        }
      }
      if (Math.random() < 0.6) game.effects.glint(f.pos.x, f.pos.y, f.pos.z, C.wurf, 0.7, 0.08);

      if (f.phase === 'saw') continue;
      for (const e of game.enemies.list) {
        if (e.gone || f.hit.has(e.id)) continue;
        const dx = e.pos.x - f.pos.x;
        const dz = e.pos.z - f.pos.z;
        const d = Math.hypot(dx, dz) || 0.001;
        if (d - e.radius > radius || Math.abs(e.pos.y + e.height * 0.5 - f.pos.y) > e.height * 0.5 + 1.6) continue;
        f.hit.add(e.id);
        const mx = f.pos.x - this.tmp2.x;
        const mz = f.pos.z - this.tmp2.z;
        const ml = Math.hypot(mx, mz) || 1;
        p.strike(game, e, 1.35, mx / ml, mz / ml, def.melee!.knock * p.stats.knockback, { kind: 'slash', power: 1.1 });
        game.audio.swordHit(false, 'slash');
        game.shake(0.16);
      }
    }
  }

  // ============================================================ Klingentanz
  orbitPulse(game: Game): void {
    this.pulseT = 0.35;
    game.audio.swing(0, false, 'dual');
  }

  orbitSling(game: Game, charge: number): void {
    this.slingT = 0.75;
    this.slingPower = charge;
    this.orbitHits.clear();
    game.audio.heavySwing();
    game.effects.ring(game.player.pos, game.player.meleeDef.color, 0.5, 4 + charge * 6, 0.45, 0.9, true);
    game.punch(-2);
  }

  private updateOrbit(dt: number, game: Game): void {
    const p = game.player;
    const def = p.meleeDef;
    const active = p.has('orbit') && !p.dead && !p.superPose;
    const count = active ? (def.melee!.style === 'dual' ? 4 : 3) : 0;
    const key = active ? `${def.id}:${count}` : '';
    if (key !== this.orbitKey) {
      this.orbitKey = key;
      this.dropOrbit();
      for (let i = 0; i < count; i++) {
        const holder = new THREE.Group();
        holder.add(this.weaponCopy(def, 1.6, C.orbit));
        this.scene.add(holder);
        this.orbitals.push(holder);
        this.orbitTrails.push(game.effects.ribbons.follow({ color: C.orbit, width: 0.6, life: 0.28, boost: 1.6 }));
      }
      if (active) {
        this.orbitDisc = runeDisc(C.orbit, 0.24, 1.2);
        this.scene.add(this.orbitDisc);
        game.effects.ring(p.pos, C.orbit, 0.3, 3, 0.4, 0.8, true);
      }
    }
    if (!active) return;
    const m = def.melee!;
    const len = (this.orbitals[0].children[0].userData.length as number) * 1.6;
    this.pulseT = Math.max(0, this.pulseT - dt);
    this.slingT = Math.max(0, this.slingT - dt);
    const charge = p.charging ? p.chargeLevel : 0;
    const base = p.meleeReach * 0.68 + 0.25;
    let target = base * (1 + charge * 0.9);
    if (this.slingT > 0) target = base + Math.sin((1 - this.slingT / 0.75) * Math.PI) * (3 + this.slingPower * 6.5);
    this.orbitR = this.slingT > 0 ? target : lerp(this.orbitR, target, 1 - Math.exp(-10 * dt));
    const spd = 3.3 * Math.sqrt(p.stats.attackSpeed) * (1 + charge * 0.8 + (this.pulseT > 0 ? 1.1 : 0) + (this.slingT > 0 ? 1.4 : 0));
    const step = spd * dt;
    this.orbitAngle = (this.orbitAngle + step) % TAU;
    const R = this.orbitR;
    const inner = Math.max(0.4, R - len * 0.75);
    const outer = R + len * 0.5;
    for (let i = 0; i < this.orbitals.length; i++) {
      const a = this.orbitAngle + (i / this.orbitals.length) * TAU;
      const o = this.orbitals[i];
      const y = p.pos.y + 1.05 + Math.sin(this.clock * 5 + i * 2) * 0.12;
      o.position.set(p.pos.x + Math.sin(a) * R, y, p.pos.z + Math.cos(a) * R);
      o.rotation.order = 'YXZ';
      o.rotation.set(0, a + 0.75, 0.95);
      const tip = R + len * 0.3;
      for (let s = 3; s >= 0; s--) {
        const b = a - (step * s) / 4;
        this.orbitTrails[i].push(p.pos.x + Math.sin(b) * tip, y, p.pos.z + Math.cos(b) * tip);
      }
    }
    if (this.orbitDisc) {
      this.orbitDisc.position.set(p.pos.x, heightAt(p.pos.x, p.pos.z) + 0.1, p.pos.z);
      this.orbitDisc.scale.setScalar(R + len * 0.45);
      this.orbitDisc.rotation.y -= dt * 0.8;
      (this.orbitDisc.material as THREE.MeshBasicMaterial).opacity = this.slingT > 0 ? 0.11 : 0.2 + charge * 0.2;
    }
    // Treffer: wen eine der Klingen in diesem Bild überstrichen hat
    let hits = 0;
    const cd = this.slingT > 0 ? 0.3 : 0.4 / Math.sqrt(p.stats.attackSpeed);
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      if ((this.orbitHits.get(e.id) ?? 0) > this.clock) continue;
      const dx = e.pos.x - p.pos.x;
      const dz = e.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz) || 0.001;
      if (d + e.radius < inner || d - e.radius > outer) continue;
      const angle = Math.atan2(dx, dz);
      const width = (e.radius + 0.35) / Math.max(1, d);
      let touched = false;
      for (let i = 0; i < this.orbitals.length && !touched; i++) {
        const a = this.orbitAngle + (i / this.orbitals.length) * TAU;
        const behind = angleDelta(angle, a);
        if (behind > -width && behind < step + width) touched = true;
      }
      if (!touched) continue;
      this.orbitHits.set(e.id, this.clock + cd);
      const nx = dx / d;
      const nz = dz / d;
      p.strike(game, e, this.slingT > 0 ? 1.7 : 0.95, nx, nz, m.knock * p.stats.knockback * (this.slingT > 0 ? 1.6 : 0.55), {
        kind: m.style === 'thrust' ? 'pierce' : m.style === 'smash' ? 'blunt' : 'slash',
        power: 0.75,
        launch: this.slingT > 0 ? 5 : 0,
      });
      hits++;
    }
    if (hits > 0) {
      game.audio.swordHit(this.slingT > 0, 'slash');
      game.shake(this.slingT > 0 ? 0.3 : 0.08);
    }
  }

  // ============================================================ Schattenecho
  /** Merkt einen Hieb vor und wiederholt ihn kurz darauf als Schatten. */
  echo(game: Game, center: THREE.Vector3, yaw: number, radius: number, arcCos: number, run: () => void): void {
    const delay = 1;
    const half = arcCos <= -1 ? Math.PI : Math.acos(clamp(arcCos, -1, 1));
    const c = center.clone();
    c.y = heightAt(c.x, c.z);
    game.effects.shapes.warn(c, radius, { color: C.echo, dur: delay, boost: 1.1, halfAngle: half, yaw, alpha: 0.6 });
    game.effects.afterimage(game.player.group, C.echo, delay + 0.25);
    const disc = runeDisc(C.echo, 0.45, 1.6);
    disc.position.set(c.x, c.y + 0.12, c.z);
    disc.scale.setScalar(radius * 0.8);
    this.scene.add(disc);
    this.echoDiscs.add(disc);
    this.after(delay * 0.5, () => (disc.rotation.y += 0.5));
    this.after(delay + 0.22, () => {
      this.echoDiscs.delete(disc);
      this.dropDisc(disc);
    });
    this.after(delay, () => {
      disc.scale.setScalar(radius * 1.05);
      const at = this.tmp.set(c.x, c.y + 1.1, c.z);
      const sweep = Math.min(Math.PI, half + 0.3);
      game.effects.shapes.arc(at, yaw, sweep, -sweep, radius * 0.25, radius * 1.1, { color: C.echo, dur: 0.36, boost: 2.6 });
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 20; i++) {
        const a = yaw + sweep - (i / 20) * sweep * 2;
        pts.push(new THREE.Vector3(at.x + Math.sin(a) * radius, at.y + Math.sin((i / 20) * Math.PI) * 0.5, at.z + Math.cos(a) * radius));
      }
      game.effects.ribbons.path(pts, { color: C.echo, width: 0.7, life: 0.42, boost: 2.1 });
      game.effects.burst(at, C.echo, 14, 5, { up: 0.6, life: 0.5, size: 0.14, gravity: -1 });
      game.audio.swing(1, true, 'slash');
      run();
    });
  }

  after(t: number, run: () => void): void {
    this.timers.push({ t, run });
  }

  /** Unsichtbar mitgerendert, damit der erste Erdspalter nicht ruckelt. */
  warmupMesh(): THREE.Mesh {
    const m = new THREE.Mesh(this.spikeGeo, this.spikeMat);
    m.frustumCulled = false;
    return m;
  }

  // ============================================================ Richtersiegel
  addSeal(e: Enemy): void {
    let s = this.seals.get(e.id);
    if (!s) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.sealTex[1], depthTest: false, transparent: true }));
      sprite.renderOrder = 20;
      this.scene.add(sprite);
      const disc = runeDisc(C.siegel, 0.7, 1.5);
      this.scene.add(disc);
      s = { e, n: 0, sprite, disc, pop: 0 };
      this.seals.set(e.id, s);
    }
    if (s.n < 5) {
      s.n++;
      s.sprite.material.map = this.sealTex[s.n];
      s.pop = 1;
    }
  }

  private dropSeal(id: number): void {
    const s = this.seals.get(id);
    if (!s) return;
    this.scene.remove(s.sprite);
    s.sprite.material.dispose();
    this.dropDisc(s.disc);
    this.seals.delete(id);
  }

  /** Der aufgeladene Angriff richtet alle Gezeichneten – nacheinander, von nah nach fern. */
  detonate(game: Game): void {
    if (!this.seals.size) return;
    const p = game.player;
    const list = [...this.seals.values()]
      .map((s) => ({ e: s.e, n: s.n, d: Math.hypot(s.e.pos.x - p.pos.x, s.e.pos.z - p.pos.z) }))
      .sort((a, b) => a.d - b.d);
    for (const id of [...this.seals.keys()]) this.dropSeal(id);
    const total = list.reduce((a, b) => a + b.n, 0);
    game.ui.banner('RICHTSPRUCH', `${total} Siegel gesprengt`);
    list.forEach((t, i) => {
      this.after(0.16 + Math.min(0.5, i * 0.035), () => {
        const e = t.e;
        if (e.gone) return;
        const top = new THREE.Vector3(e.pos.x, e.pos.y + e.height + 7, e.pos.z);
        const mid = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z);
        game.effects.bolt(top, mid, C.siegel, 0.05 + t.n * 0.015, 0.22);
        game.effects.ribbons.comet(top, mid, 0.09, { color: C.siegel, width: 0.35 + t.n * 0.14, life: 0.3, boost: 2.1 });
        game.effects.shapes.streak(mid, p.group.rotation.y + Math.PI / 2, -1 - t.n * 0.25, 1 + t.n * 0.25, 0.8, { color: C.siegel, dur: 0.22, boost: 2.2, roll: 0.8 });
        const mult = 1.45 * t.n;
        p.strike(game, e, mult, 0, 0, 0, { kind: 'magic', heavy: true, power: 1.2, launch: 2 + t.n, raw: true });
        if (t.n >= 5) {
          game.projectiles.explodeAt(game, mid, 3.2, p.meleeDamage * 2.5, C.siegel, undefined, new Set([e.id]), 'light');
        } else {
          game.effects.burst(mid, C.siegel, 6 + t.n * 3, 6, { up: 0.8, life: 0.4, size: 0.13 });
        }
        game.audio.thud(0.5 + t.n * 0.1);
        game.shake(0.1 + t.n * 0.04);
      });
    });
  }

  private updateSeals(dt: number): void {
    for (const [id, s] of this.seals) {
      if (s.e.dead) {
        this.dropSeal(id);
        continue;
      }
      s.pop = Math.max(0, s.pop - dt * 6);
      s.sprite.visible = !s.e.burrowed;
      s.sprite.position.set(s.e.pos.x, s.e.pos.y + s.e.height + 0.75, s.e.pos.z);
      s.sprite.scale.setScalar((0.55 + s.n * 0.08) * (1 + s.pop * 0.5));
      s.disc.visible = s.sprite.visible;
      s.disc.position.set(s.e.pos.x, heightAt(s.e.pos.x, s.e.pos.z) + 0.11, s.e.pos.z);
      s.disc.scale.setScalar(s.e.radius * (1.5 + s.n * 0.16) * (1 + s.pop * 0.25));
      s.disc.rotation.y += dt * (0.8 + s.n * 0.7);
    }
  }

  // ============================================================ Kanonenschlag
  /** Schießt einen Gegner (oder dessen Reste) als Kugel davon. */
  launch(e: Enemy, dirX: number, dirZ: number, gen = 0, hit?: Set<number>): void {
    if (e.type === 'boss' || e.burrowed) return;
    const l = Math.hypot(dirX, dirZ);
    if (l < 0.01) return;
    const speed = (27 / Math.pow(e.mass, 0.35)) * (1 - gen * 0.12);
    let ball = this.balls.find((b) => b.owner === e);
    if (!ball) {
      if (this.balls.length >= 40) return;
      const trail = this.ribbons!.follow({ color: C.billard, width: 0.8 + e.radius * 1.6, life: 0.34, boost: 2.1, hot: 0.4 });
      ball = { pos: e.pos.clone(), vel: new THREE.Vector3(), owner: e, radius: e.radius, t: 0, gen, hit: new Set(hit), trail };
      ball.hit.add(e.id);
      this.balls.push(ball);
    }
    ball.vel.set((dirX / l) * speed, 0, (dirZ / l) * speed);
    ball.t = 0;
    if (e.dead) e.corpseV.set(ball.vel.x * 0.55, 6, ball.vel.z * 0.55);
    else {
      e.applyStun(0.7);
      e.vy = Math.max(e.vy, 3.4);
      e.airborne = true;
      e.airY = Math.max(e.airY, 0.02);
    }
  }

  private updateBalls(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.t += dt;
      const owner = b.owner && !b.owner.dead ? b.owner : null;
      b.pos.x += b.vel.x * dt;
      b.pos.z += b.vel.z * dt;
      b.vel.multiplyScalar(Math.exp(-2.4 * dt));
      // Bandenstoß an Bäumen, Felsen und Säulen
      this.tmp.copy(b.pos);
      game.world.resolve(b.pos, b.radius);
      this.tmp.subVectors(b.pos, this.tmp).setY(0);
      if (this.tmp.lengthSq() > 1e-5) {
        this.tmp.normalize();
        const dot = b.vel.x * this.tmp.x + b.vel.z * this.tmp.z;
        if (dot < 0) {
          b.vel.x -= 2 * dot * this.tmp.x;
          b.vel.z -= 2 * dot * this.tmp.z;
          game.effects.sparks(this.tmp2.set(b.pos.x, b.pos.y + 1, b.pos.z), this.tmp.x, 0.5, this.tmp.z, C.billard, 8, 9, 0.8);
          game.audio.thud(0.6);
        }
      }
      b.pos.y = heightAt(b.pos.x, b.pos.z);
      if (owner) {
        owner.pos.x = b.pos.x;
        owner.pos.z = b.pos.z;
        owner.kb.set(0, 0, 0);
      }
      const speed = Math.hypot(b.vel.x, b.vel.z);
      if (speed > 6) {
        b.trail.push(b.pos.x, b.pos.y + 0.9, b.pos.z);
        if (Math.random() < 0.5) game.effects.dust(b.pos, 1, 0.3);
      }
      if (speed > 6) {
        for (const e of game.enemies.list) {
          if (e.gone || b.hit.has(e.id)) continue;
          const dx = e.pos.x - b.pos.x;
          const dz = e.pos.z - b.pos.z;
          const d = Math.hypot(dx, dz) || 0.001;
          if (d > b.radius + e.radius + 0.25) continue;
          b.hit.add(e.id);
          const nx = dx / d;
          const nz = dz / d;
          const mid = this.tmp2.set(b.pos.x + nx * b.radius, b.pos.y + 1, b.pos.z + nz * b.radius);
          game.effects.glint(mid.x, mid.y, mid.z, 0xffe0b0, 1.8, 0.14);
          game.effects.shapes.shock(this.tmp.set(b.pos.x, b.pos.y + 0.12, b.pos.z), 0.2, 2, { color: C.billard, dur: 0.3, boost: 1.4 });
          // Stoßrichtung: Mischung aus Flugbahn und Kontaktwinkel, wie beim Billard
          const vx = nx * 0.7 + (b.vel.x / speed) * 0.5;
          const vz = nz * 0.7 + (b.vel.z / speed) * 0.5;
          p.strike(game, e, e.type === 'boss' ? 2.6 : 1.5, vx, vz, 0, { kind: 'blunt', heavy: true, power: 1.1, raw: true });
          if (b.gen < 3) this.launch(e, vx, vz, b.gen + 1, b.hit);
          if (owner && !owner.dead) p.strike(game, owner, 0.5, -nx, -nz, 0, { kind: 'blunt', raw: true });
          b.vel.multiplyScalar(e.type === 'boss' || e.mass >= 3 ? -0.35 : 0.72);
          game.audio.thud(0.85);
          game.shake(0.22);
          break;
        }
      }
      if (b.t > 0.75 || speed < 4) {
        b.trail.end();
        this.balls.splice(i, 1);
      }
    }
  }

  // ============================================================ Blutmond
  crescent(game: Game, yaw: number, heavy: boolean): void {
    const p = game.player;
    const cost = p.stats.maxHp * (heavy ? 0.065 : 0.025);
    if (!p.god) {
      if (p.hp - cost < 1) {
        game.ui.banner('ZU WENIG BLUT', 'Keine Sichel – töte oder heile dich');
        return;
      }
      p.hp -= cost;
    }
    const angles = heavy ? [-0.34, 0, 0.34] : [0];
    for (const off of angles) {
      const a = yaw + off;
      const mesh = new THREE.Group();
      const mat = crescentMaterial(C.blut);
      const blade = new THREE.Mesh(this.crescentGeo, mat);
      // vordere Kante angehoben: von hinten sieht man die ganze Fläche
      blade.rotation.x = -0.55;
      blade.renderOrder = 6;
      blade.userData.noGhost = true;
      mesh.add(blade);
      const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
      const pos = new THREE.Vector3(p.pos.x, p.pos.y + 1, p.pos.z).addScaledVector(dir, 1.2);
      mesh.position.copy(pos);
      mesh.rotation.y = a;
      this.scene.add(mesh);
      const trail = () => game.effects.ribbons.follow({ color: C.blut, width: 0.42, life: 0.2, boost: 1.6, hot: 0.35 });
      this.crescents.push({ mesh, pos, dir, t: 0, width: 2.45 * (heavy ? 1.15 : 1), mult: heavy ? 1.7 : 1.15, hit: new Set(), mat, trails: [trail(), trail()] });
    }
    game.effects.burst(this.tmp.set(p.pos.x, p.pos.y + 1.2, p.pos.z), C.blut, 12, 4, { up: 0.6, life: 0.5, size: 0.12, gravity: 9 });
  }

  private updateCrescents(dt: number, game: Game): void {
    const p = game.player;
    const LIFE = 0.75;
    for (let i = this.crescents.length - 1; i >= 0; i--) {
      const c = this.crescents[i];
      c.t += dt;
      const speed = 25 * (1 - (c.t / LIFE) * 0.35);
      c.pos.addScaledVector(c.dir, speed * dt);
      c.pos.y = lerp(c.pos.y, heightAt(c.pos.x, c.pos.z) + 1, 1 - Math.exp(-10 * dt));
      c.mesh.position.copy(c.pos);
      const k = c.t / LIFE;
      const s = 0.55 + Math.min(1, k * 4) * 0.45;
      c.mesh.scale.set(s * (c.width / 2.45), 1, s);
      c.mat.uniforms.uAlpha.value = 1 - k * k * k;
      c.mat.uniforms.uTime.value += dt;
      for (let side = 0; side < 2; side++) {
        const w = (side === 0 ? 1 : -1) * c.width * s;
        c.trails[side].push(c.pos.x - c.dir.z * w - c.dir.x * 1.2 * s, c.pos.y + 0.1, c.pos.z + c.dir.x * w - c.dir.z * 1.2 * s);
      }
      if (Math.random() < 0.7) {
        const off = (Math.random() - 0.5) * c.width * 1.6;
        game.effects.glow(c.pos.x - c.dir.z * off, c.pos.y, c.pos.z + c.dir.x * off, C.blut, 0.45, 0.3, 1.7, 0.2, 0.7);
      }
      for (const e of game.enemies.list) {
        if (e.gone || c.hit.has(e.id)) continue;
        const dx = e.pos.x - c.pos.x;
        const dz = e.pos.z - c.pos.z;
        const along = dx * c.dir.x + dz * c.dir.z;
        const side = Math.abs(dx * c.dir.z - dz * c.dir.x);
        if (along < -1.3 - e.radius || along > 0.5 + e.radius || side > c.width * s + e.radius) continue;
        c.hit.add(e.id);
        p.strike(game, e, c.mult, c.dir.x, c.dir.z, 6 * p.stats.knockback, { kind: 'slash', power: 0.9, raw: true });
        game.audio.swordHit(false, 'slash');
        if (e.dead) {
          p.heal(p.stats.maxHp * 0.02);
          game.effects.soul(this.tmp.set(e.pos.x, e.pos.y + 1, e.pos.z), C.blut);
        }
      }
      if (c.t >= LIFE) this.removeCrescent(i);
    }
  }

  private removeCrescent(i: number): void {
    const c = this.crescents[i];
    this.scene.remove(c.mesh);
    c.mat.dispose();
    for (const t of c.trails) t.end();
    this.crescents.splice(i, 1);
  }

  // ============================================================ Klingensprint
  sprintStart(game: Game): void {
    this.sprintHits.clear();
    const p = game.player;
    this.tmp.set(p.pos.x, p.pos.y + 1, p.pos.z);
    const yaw = Math.atan2(p.dashDir.x, p.dashDir.z);
    game.effects.shapes.streak(this.tmp, yaw, 0, 7, 1.3, { color: C.sprint, dur: 0.35, boost: 2.1 });
    for (const t of this.sprintTrails) t.end();
    this.sprintTrails = [
      game.effects.ribbons.follow({ color: C.sprint, width: 2.2, life: 0.5, boost: 1.5 }),
      game.effects.ribbons.follow({ color: 0xffc0d8, width: 0.4, life: 0.36, boost: 2.2 }),
    ];
    for (const t of this.sprintTrails) t.push(p.pos.x, p.pos.y + 1, p.pos.z);
    game.audio.swing(2, true, 'thrust');
  }

  private updateSprint(game: Game): void {
    const p = game.player;
    if (!p.has('sprint') || p.dashT <= 0 || p.dead) {
      if (this.sprintTrails.length) {
        for (const t of this.sprintTrails) {
          t.push(p.pos.x, p.pos.y + 1, p.pos.z);
          t.end();
        }
        this.sprintTrails = [];
      }
      return;
    }
    for (const t of this.sprintTrails) t.push(p.pos.x, p.pos.y + 1, p.pos.z);
    let hits = 0;
    for (const e of game.enemies.list) {
      if (e.gone || this.sprintHits.has(e.id)) continue;
      const dx = e.pos.x - p.pos.x;
      const dz = e.pos.z - p.pos.z;
      if (Math.hypot(dx, dz) - e.radius > 1.7) continue;
      this.sprintHits.add(e.id);
      const side = dx * p.dashDir.z - dz * p.dashDir.x > 0 ? 1 : -1;
      p.strike(game, e, 2.8, p.dashDir.z * side, -p.dashDir.x * side, 7 * p.stats.knockback, { kind: 'slash', swipe: side, heavy: true, power: 1.2, launch: 4, raw: true });
      game.effects.shapes.streak(this.tmp.set(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z), Math.atan2(p.dashDir.x, p.dashDir.z) + 1.3 * side, -1.6, 1.6, 0.5, { color: 0xffffff, dur: 0.2, boost: 2 });
      if (e.dead) p.refundDash(game);
      hits++;
    }
    if (hits) {
      game.audio.swordHit(true, 'slash');
      game.shake(0.3);
    }
  }

  // ============================================================ Konterklinge
  /** Wer gerade ausholt, wird markiert – das ist das Fenster. */
  private updateKonterMarks(dt: number, game: Game): void {
    const p = game.player;
    let used = 0;
    if (p.has('konter') && !p.dead) {
      for (const e of game.enemies.list) {
        if (used >= 10) break;
        if (e.gone || e.action === 'none' || Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) > 16) continue;
        let disc = this.konterDiscs[used];
        if (!disc) {
          disc = this.konterDiscs[used] = runeDisc(C.konter, 0.95, 1.9);
          this.scene.add(disc);
        }
        disc.visible = true;
        disc.position.set(e.pos.x, heightAt(e.pos.x, e.pos.z) + 0.13, e.pos.z);
        disc.scale.setScalar(e.radius * 2.1 * (1 + Math.sin(this.clock * 14) * 0.08));
        disc.rotation.y = this.clock * 3;
        used++;
      }
    }
    for (let i = used; i < this.konterDiscs.length; i++) this.konterDiscs[i].visible = false;
    if (!p.has('konter') || p.dead) return;
    this.konterFx -= dt;
    if (this.konterFx > 0) return;
    this.konterFx = 0.1;
    for (const e of game.enemies.list) {
      if (e.gone || e.action === 'none') continue;
      if (Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) > 16) continue;
      game.effects.glint(e.pos.x, e.pos.y + e.height + 0.45, e.pos.z, C.konter, e.type === 'boss' ? 2.6 : 1.25, 0.13);
    }
  }

  // ============================================================ Erdspalter
  /** Schickt eine Felsspalte nach vorn, die alles in die Luft wirft. */
  fissure(game: Game, yaw: number, scale: number): void {
    if (this.fissures.length >= 12) return;
    const p = game.player;
    const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const pos = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z).addScaledVector(dir, 1.1);
    this.fissures.push({ pos, dir, travelled: 0, next: 0, scale, hit: new Set() });
    game.audio.thud(0.9);
    game.shake(0.16);
  }

  private spike(x: number, z: number, h: number): void {
    const mesh = this.spikePool.pop() ?? new THREE.Mesh(this.spikeGeo, this.spikeMat);
    mesh.userData.noGhost = true;
    mesh.position.set(x, heightAt(x, z) - 0.1, z);
    mesh.rotation.set((Math.random() - 0.5) * 0.7, Math.random() * TAU, (Math.random() - 0.5) * 0.7);
    mesh.scale.set(h, 0.01, h);
    this.scene.add(mesh);
    this.spikes.push({ mesh, t: 0, h });
  }

  private updateFissures(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.fissures.length - 1; i >= 0; i--) {
      const f = this.fissures[i];
      const step = 27 * dt;
      f.travelled += step;
      f.pos.addScaledVector(f.dir, step);
      f.pos.y = heightAt(f.pos.x, f.pos.z);
      f.next -= step;
      if (f.next <= 0) {
        f.next = 0.75;
        const grow = 0.6 + Math.min(1, f.travelled / 10) * 0.6;
        for (const side of [-0.45, 0.45]) {
          const jitter = side + (Math.random() - 0.5) * 0.5;
          this.spike(f.pos.x - f.dir.z * jitter, f.pos.z + f.dir.x * jitter, grow * f.scale * (0.6 + Math.random() * 0.5));
        }
        game.effects.dust(f.pos, 3, 0.8, 0x8a6c4c, 1.1);
        game.effects.embers(f.pos, C.beben, 3, 0.6, 3);
        game.effects.decals.add('crack', f.pos.x, f.pos.z, 1.7 * f.scale, { color: 0x100a06, opacity: 0.75, life: 5 });
        if (Math.random() < 0.5) game.effects.shards(f.pos, 0x6a5240, 2, 1);
      }
      for (const e of game.enemies.list) {
        if (e.gone || f.hit.has(e.id)) continue;
        const dx = e.pos.x - f.pos.x;
        const dz = e.pos.z - f.pos.z;
        if (Math.hypot(dx, dz) - e.radius > 1.25 * f.scale) continue;
        f.hit.add(e.id);
        p.strike(game, e, 0.95 * f.scale, f.dir.x, f.dir.z, 3 * p.stats.knockback, { kind: 'blunt', launch: 9, power: 0.9, raw: true });
        if (e.type !== 'boss') e.applyStun(0.6);
        game.audio.thud(0.5);
      }
      if (f.travelled >= 14 * Math.min(1.35, f.scale)) this.fissures.splice(i, 1);
    }
    for (let i = this.spikes.length - 1; i >= 0; i--) {
      const s = this.spikes[i];
      s.t += dt;
      // schnell heraus, kurz stehen, wieder versinken
      const up = Math.min(1, s.t / 0.09);
      const down = clamp((s.t - 0.55) / 0.35, 0, 1);
      s.mesh.scale.y = Math.max(0.01, s.h * (up + Math.sin(up * Math.PI) * 0.3) * (1 - down * down));
      if (s.t >= 0.9) {
        this.scene.remove(s.mesh);
        this.spikePool.push(s.mesh);
        this.spikes.splice(i, 1);
      }
    }
  }

  // ============================================================ Phantomheer
  onKill(game: Game, e: Enemy): void {
    if (game.player.has('phantom') && !game.player.dead) this.summonPhantom(game, e.pos);
  }

  private phantomModel(def: WeaponDef): THREE.Group {
    let tpl = this.phantomTpl.get(def.id);
    if (tpl) return tpl;
    let ghost = this.ghostMats.get(-C.phantom - 1);
    if (!ghost) this.ghostMats.set(-C.phantom - 1, (ghost = spectralMaterial(C.phantom, 0.42, 1.4)));
    let soft = this.ghostMats.get(-C.phantom);
    if (!soft) this.ghostMats.set(-C.phantom, (soft = spectralMaterial(C.phantom, 0.16, 1.2)));
    const eyes = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdff2ff).multiplyScalar(3) });
    const body = new THREE.Group();
    body.name = 'body';
    const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number, mat: THREE.Material = soft!, parent: THREE.Object3D = body) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.userData.noGhost = true;
      parent.add(m);
      return m;
    };
    // zerfetzter Umhang statt Beinen
    const cloak = deform(lathe([[0.46, 0.12], [0.3, 0.55], [0.19, 1.02], [0.24, 1.2]], 14), (v) => {
      if (v.y < 0.2) v.y += Math.sin(Math.atan2(v.z, v.x) * 7) * 0.14;
    });
    add(cloak, 0, 0, 0);
    // Brustpanzer: breite Schultern, schmale Hüfte
    add(lathe([[0.17, 1.02], [0.24, 1.3], [0.36, 1.56], [0.3, 1.66], [0.08, 1.7]], 10), 0, 0, 0, ghost);
    for (const x of [-0.38, 0.38]) {
      const pad = add(cone(0.19, 0.36, 5), x, 1.6, 0, ghost);
      pad.rotation.z = x < 0 ? 1 : -1;
    }
    // Spitzkapuze mit zwei glühenden Augen
    add(lathe([[0.15, 1.68], [0.21, 1.86], [0.16, 2.04], [0.01, 2.3]], 8), 0, 0, -0.02, ghost);
    for (const x of [-0.065, 0.065]) add(sphere(0.032, 6, 5), x, 1.9, 0.19, eyes);
    const arm = new THREE.Group();
    arm.name = 'arm';
    arm.position.set(0.4, 1.5, 0);
    body.add(arm);
    add(lathe([[0.05, -0.62], [0.09, -0.3], [0.07, 0]], 8), 0, 0, 0, soft, arm);
    const blade = def.build(makeCharMaterial(def.color, 0.9, THREE.DoubleSide, 0.45));
    blade.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).material = ghost!;
        o.userData.noGhost = true;
      }
    });
    blade.root.position.set(0, -0.62, 0.05);
    blade.root.rotation.x = Math.PI / 2.4;
    arm.add(blade.root);
    tpl = new THREE.Group();
    tpl.add(body);
    this.phantomTpl.set(def.id, tpl);
    return tpl;
  }

  summonPhantom(game: Game, at: THREE.Vector3): void {
    if (this.phantoms.length >= MAX_PHANTOMS) {
      // Heer voll: der Älteste bekommt neue Kraft
      let old = this.phantoms[0];
      for (const ph of this.phantoms) if (ph.t > old.t) old = ph;
      old.t = 0;
      return;
    }
    const group = this.phantomModel(game.player.meleeDef).clone();
    const body = group.getObjectByName('body') as THREE.Group;
    const arm = group.getObjectByName('arm') as THREE.Group;
    const pos = new THREE.Vector3(at.x, heightAt(at.x, at.z), at.z);
    group.position.copy(pos);
    group.scale.setScalar(0.01);
    const disc = runeDisc(C.phantom, 0.28, 1.2);
    this.scene.add(group, disc);
    const used = new Set(this.phantoms.map((ph) => ph.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    this.phantoms.push({ group, body, arm, pos, disc, t: 0, cd: 0.35, swing: 1, slot });
    game.effects.soul(this.tmp.set(pos.x, pos.y + 1, pos.z), C.phantom);
    game.effects.ring(pos, C.phantom, 1.6, 0.3, 0.35, 0.9, true);
  }

  private removePhantom(i: number, game: Game | null): void {
    const ph = this.phantoms[i];
    if (game) game.effects.burst(this.tmp.set(ph.pos.x, ph.pos.y + 1.2, ph.pos.z), C.phantom, 14, 4, { up: 0.9, life: 0.55, size: 0.13, gravity: -2 });
    this.scene.remove(ph.group);
    this.dropDisc(ph.disc);
    this.phantoms.splice(i, 1);
  }

  private updatePhantoms(dt: number, game: Game): void {
    const p = game.player;
    for (let i = this.phantoms.length - 1; i >= 0; i--) {
      const ph = this.phantoms[i];
      ph.t += dt;
      ph.cd -= dt;
      if (ph.t > PHANTOM_LIFE || !p.has('phantom') || p.dead) {
        this.removePhantom(i, game);
        continue;
      }
      let best: Enemy | null = null;
      let bd = 18 * 18;
      for (const e of game.enemies.list) {
        if (e.gone || e.dormant || e.burrowed) continue;
        const d2 = (e.pos.x - ph.pos.x) ** 2 + (e.pos.z - ph.pos.z) ** 2;
        const home = (e.pos.x - p.pos.x) ** 2 + (e.pos.z - p.pos.z) ** 2;
        // Gegner nahe beim Spieler zuerst, sonst der nächste
        const score = d2 + home * 0.35;
        if (score < bd) {
          bd = score;
          best = e;
        }
      }
      let tx: number;
      let tz: number;
      let reach = 0.4;
      if (best) {
        tx = best.pos.x;
        tz = best.pos.z;
        reach = best.radius + 1.25;
      } else {
        const a = (ph.slot / MAX_PHANTOMS) * TAU + this.clock * 0.6;
        tx = p.pos.x + Math.sin(a) * 2.6;
        tz = p.pos.z + Math.cos(a) * 2.6;
      }
      const dx = tx - ph.pos.x;
      const dz = tz - ph.pos.z;
      const d = Math.hypot(dx, dz) || 0.001;
      if (d > reach) {
        const move = Math.min(d - reach, 10.5 * dt);
        ph.pos.x += (dx / d) * move;
        ph.pos.z += (dz / d) * move;
      }
      // Krieger stehen nicht ineinander
      for (const o of this.phantoms) {
        if (o === ph) continue;
        const ox = ph.pos.x - o.pos.x;
        const oz = ph.pos.z - o.pos.z;
        const od = Math.hypot(ox, oz);
        if (od > 0.001 && od < 1) {
          ph.pos.x += (ox / od) * (1 - od) * dt * 5;
          ph.pos.z += (oz / od) * (1 - od) * dt * 5;
        }
      }
      ph.pos.y = heightAt(ph.pos.x, ph.pos.z);
      ph.group.position.set(ph.pos.x, ph.pos.y + 0.15 + Math.sin(this.clock * 4 + ph.slot) * 0.09, ph.pos.z);
      ph.group.rotation.y = Math.atan2(dx, dz);
      const fade = Math.min(1, ph.t * 4, (PHANTOM_LIFE - ph.t) * 2);
      ph.group.scale.setScalar(Math.max(0.01, fade));
      ph.disc.position.set(ph.pos.x, ph.pos.y + 0.1, ph.pos.z);
      ph.disc.scale.setScalar(0.62 * fade);
      ph.disc.rotation.y += dt * 2;

      // Hieb
      ph.swing = Math.min(1, ph.swing + dt / 0.3);
      const k = ph.swing;
      ph.arm.rotation.x = k >= 1 ? -0.3 : k < 0.3 ? lerp(-0.3, -2.8, k / 0.3) : lerp(-2.8, 0.35, Math.min(1, (k - 0.3) / 0.3));
      ph.body.rotation.x = k >= 1 ? 0.08 : Math.sin(k * Math.PI) * 0.35;
      if (best && d <= reach + 0.4 && ph.cd <= 0) {
        ph.cd = 0.75 / Math.sqrt(p.stats.attackSpeed);
        ph.swing = 0;
        const yaw = Math.atan2(dx, dz);
        this.after(0.1, () => {
          if (!best || best.gone) return;
          const at = this.tmp.set(ph.pos.x, ph.pos.y + 1.1, ph.pos.z);
          game.effects.shapes.arc(at, yaw, 1.3, -1.3, 0.8, 2.5, { color: C.phantom, dur: 0.2, boost: 2 });
          const fx = Math.sin(yaw);
          const fz = Math.cos(yaw);
          let n = 0;
          for (const e of game.enemies.list) {
            if (e.gone) continue;
            const ex = e.pos.x - ph.pos.x;
            const ez = e.pos.z - ph.pos.z;
            const ed = Math.hypot(ex, ez) || 0.001;
            if (ed - e.radius > 2.3 || (ed > 1 && (ex * fx + ez * fz) / ed < 0.2)) continue;
            p.strike(game, e, 0.55, fx, fz, 2.5, { kind: 'slash', power: 0.55, raw: true });
            n++;
          }
          if (n) game.audio.swordHit(false, 'slash');
        });
      }
    }
  }

  // ============================================================ Brandspur
  private dropPatch(game: Game, x: number, z: number): void {
    if (this.patches.length >= MAX_PATCHES) this.patches.shift();
    const y = heightAt(x, z);
    this.patches.push({ x, z, y, t: 0, fx: Math.random() * 0.1 });
    game.effects.decals.add('scorch', x, z, 2.2, { color: 0x180804, opacity: 0.7, life: PATCH_LIFE + 1.5 });
  }

  private updatePatches(dt: number, game: Game): void {
    const p = game.player;
    if (p.has('brand') && !p.dead && Math.hypot(p.pos.x - this.lastPatch.x, p.pos.z - this.lastPatch.z) > 1.05) {
      if (this.lastPatch.x < 1e8) this.dropPatch(game, p.pos.x, p.pos.z);
      this.lastPatch.copy(p.pos);
    }
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const f = this.patches[i];
      f.t += dt;
      f.fx -= dt;
      const left = 1 - f.t / PATCH_LIFE;
      if (left <= 0) {
        this.patches.splice(i, 1);
        continue;
      }
      if (f.fx <= 0) {
        f.fx = 0.09 + Math.random() * 0.05;
        const ox = (Math.random() - 0.5) * 1.1;
        const oz = (Math.random() - 0.5) * 1.1;
        game.effects.glow(f.x + ox, f.y + 0.3 + Math.random() * 0.4, f.z + oz, Math.random() < 0.4 ? 0xffc050 : C.brand, 0.35 + Math.random() * 0.5 * left, 0.28, 2, 0.5, 0.85 * Math.min(1, left * 2.5));
        if (Math.random() < 0.3) game.effects.embers(this.tmp.set(f.x, f.y, f.z), C.brand, 1, 0.8, 2.5);
      }
    }
    this.burnT -= dt;
    if (this.burnT > 0 || !this.patches.length) return;
    this.burnT = 0.25;
    const dps = p.meleeDamage * 1.1;
    for (const e of game.enemies.list) {
      if (e.gone || e.airborne) continue;
      for (const f of this.patches) {
        const dx = e.pos.x - f.x;
        const dz = e.pos.z - f.z;
        if (dx * dx + dz * dz > (e.radius + 1) ** 2) continue;
        e.applyBurn(dps, 1.6);
        break;
      }
    }
  }

  /** Aufgeladener Angriff: die ganze Spur geht gleichzeitig hoch. */
  ignite(game: Game): void {
    if (!this.patches.length) return;
    const p = game.player;
    this.patches.forEach((f, i) => {
      const at = new THREE.Vector3(f.x, f.y + 0.3, f.z);
      game.effects.glow(f.x, f.y + 0.8, f.z, 0xffb040, 2.6, 0.3, 2.2, 1.6, 0.8);
      game.effects.embers(at, C.brand, 7, 1.2, 8);
      if (i % 3 === 0) {
        game.effects.beam(at, C.brand, 0.9, 5, 0.4);
        game.effects.shapes.shock(this.tmp.set(f.x, f.y + 0.14, f.z), 0.3, 2.8, { color: 0xffb040, dur: 0.35, boost: 1.4 });
      }
    });
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      for (const f of this.patches) {
        const dx = e.pos.x - f.x;
        const dz = e.pos.z - f.z;
        const d = Math.hypot(dx, dz) || 0.001;
        if (d - e.radius > 2.4) continue;
        p.strike(game, e, 2.4, dx / d, dz / d, 7 * p.stats.knockback, { kind: 'magic', heavy: true, launch: 6, power: 1.1, raw: true });
        if (!e.dead) e.applyBurn(p.meleeDamage * 1.1, 2.5);
        break;
      }
    }
    this.patches.length = 0;
    game.audio.explosion(1);
    game.shake(0.55);
    game.screenFlash(C.brand, 0.14);
  }

  // ============================================================ Leerenriss
  rift(game: Game, yaw: number, len: number, mult: number): void {
    const p = game.player;
    const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const from = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z).addScaledVector(dir, 1.2);
    const lines = [
      game.effects.ribbons.own({ color: RIFT_COLOR, width: 1.4, style: 'beam', boost: 1.3, hot: 0.2, alpha: 0.8 }),
      game.effects.ribbons.own({ color: RIFT_COLOR, width: 0.28, style: 'beam', boost: 2.4, hot: 0.95 }),
    ];
    const discs: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const disc = vortexDisc(RIFT_COLOR);
      disc.userData.at = 0.22 + i * 0.36;
      this.scene.add(disc);
      discs.push(disc);
    }
    this.rifts.push({ from, dir, len, mult, t: 0, fx: 0, lines, discs });
    game.audio.vortex();
  }

  private updateRifts(dt: number, game: Game): void {
    const p = game.player;
    const HOLD = 0.6;
    for (let i = this.rifts.length - 1; i >= 0; i--) {
      const r = this.rifts[i];
      r.t += dt;
      const reach = r.len * Math.min(1, r.t / 0.14);
      const collapsing = r.t >= HOLD;
      const fade = collapsing ? Math.max(0, 1 - (r.t - HOLD) / 0.25) : 1;
      r.lines.forEach((line, n) => {
        line.look((n === 0 ? 1.5 : 0.3) * fade * (1 + Math.sin(r.t * 50 + n) * 0.15), n === 0 ? 1.3 : 2.4, n === 0 ? 0.25 : 0.95, RIFT_COLOR);
        line.setPoints(
          24,
          (j, out) => {
            const s = (j / 23) * reach;
            const jag = (j % 2 ? 1 : -1) * 0.22 * (n === 0 ? 0.6 : 1) * Math.sin((j / 23) * Math.PI);
            out.copy(r.from).addScaledVector(r.dir, s);
            out.x -= r.dir.z * jag;
            out.z += r.dir.x * jag;
            out.y = heightAt(out.x, out.z) + 1;
          },
          this.tmp2,
        );
      });
      for (const disc of r.discs) {
        const s = (disc.userData.at as number) * r.len;
        disc.position.copy(r.from).addScaledVector(r.dir, s);
        disc.position.y = heightAt(disc.position.x, disc.position.z) + 1.1;
        disc.quaternion.copy(game.camera.quaternion);
        disc.scale.setScalar(Math.max(0.01, (collapsing ? 1.9 * fade : Math.min(1, r.t * 5) * 1.25)));
        (disc.material as THREE.ShaderMaterial).uniforms.uTime.value = this.clock + s;
      }
      if (!collapsing) {
        // alles zur Linie ziehen
        for (const e of game.enemies.list) {
          if (e.gone || e.type === 'boss') continue;
          const along = clamp((e.pos.x - r.from.x) * r.dir.x + (e.pos.z - r.from.z) * r.dir.z, 0, r.len);
          const qx = r.from.x + r.dir.x * along;
          const qz = r.from.z + r.dir.z * along;
          const dx = qx - e.pos.x;
          const dz = qz - e.pos.z;
          const d = Math.hypot(dx, dz);
          if (d > 4.6 || d < 0.3) continue;
          const move = Math.min(d - 0.3, (13 / Math.sqrt(e.mass)) * dt);
          e.pos.x += (dx / d) * move;
          e.pos.z += (dz / d) * move;
          e.applyStun(0.12);
        }
        r.fx -= dt;
        if (r.fx <= 0) {
          r.fx = 0.04;
          const s = Math.random() * reach;
          const side = (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random() * 2);
          const at = this.tmp.copy(r.from).addScaledVector(r.dir, s);
          at.y = heightAt(at.x, at.z) + 1;
          const out = new THREE.Vector3(at.x - r.dir.z * side, at.y + Math.random(), at.z + r.dir.x * side);
          game.effects.ribbons.comet(out, at.clone(), 0.18, { color: RIFT_COLOR, width: 0.2, life: 0.14, boost: 2 });
        }
      }
      // Kollaps
      if (collapsing && r.t - dt < HOLD) {
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          const along = clamp((e.pos.x - r.from.x) * r.dir.x + (e.pos.z - r.from.z) * r.dir.z, 0, r.len);
          const dx = e.pos.x - (r.from.x + r.dir.x * along);
          const dz = e.pos.z - (r.from.z + r.dir.z * along);
          if (Math.hypot(dx, dz) - e.radius > 2.4) continue;
          p.strike(game, e, r.mult, r.dir.x, r.dir.z, 5, { kind: 'magic', heavy: true, launch: 8, power: 1.4, raw: true });
        }
        for (let s = 1.5; s < r.len; s += 2.6) {
          const at = new THREE.Vector3().copy(r.from).addScaledVector(r.dir, s);
          at.y = heightAt(at.x, at.z) + 0.4;
          game.effects.burst(at, RIFT_COLOR, 18, 9, { up: 0.9, life: 0.5, size: 0.16, gravity: 6 });
          game.effects.beam(at, RIFT_COLOR, 0.7, 6, 0.35);
          game.effects.decals.add('crack', at.x, at.z, 2.6, { color: 0x140820, opacity: 0.85, life: 6 });
        }
        game.audio.explosion(0.9);
        game.shake(0.6);
        game.screenFlash(RIFT_COLOR, 0.12);
      }
      if (r.t >= HOLD + 0.25) this.removeRift(i);
    }
  }

  private removeRift(i: number): void {
    const r = this.rifts[i];
    for (const line of r.lines) line.end();
    for (const disc of r.discs) {
      this.scene.remove(disc);
      (disc.material as THREE.Material).dispose();
    }
    this.rifts.splice(i, 1);
  }

  // ============================================================
  update(dt: number, game: Game): void {
    this.ribbons = game.effects.ribbons;
    this.clock += dt;
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const t = this.timers[i];
      t.t -= dt;
      if (t.t <= 0) {
        this.timers.splice(i, 1);
        t.run();
      }
    }
    // Waffe gewechselt oder Mutation weg: Klinge ist sofort wieder da
    if (this.flyers.length && !game.player.has('wurf')) this.recallBlades();
    this.updateFlyers(dt, game);
    this.updateOrbit(dt, game);
    this.updateSprint(game);
    this.updateBalls(dt, game);
    this.updateCrescents(dt, game);
    this.updateSeals(dt);
    this.updateKonterMarks(dt, game);
    this.updateFissures(dt, game);
    this.updatePhantoms(dt, game);
    this.updatePatches(dt, game);
    this.updateRifts(dt, game);
  }

  /** Waffenkopien teilen sich Geometrie und Material – nur der Wischkreis ist eigen. */
  private removeFlyer(f: Flyer): void {
    this.scene.remove(f.obj);
    for (const t of f.trails) t.end();
    if (f.disc) this.dropDisc(f.disc);
  }

  private dropDisc(disc: THREE.Mesh): void {
    this.scene.remove(disc);
    (disc.material as THREE.Material).dispose();
  }

  private dropOrbit(): void {
    for (const o of this.orbitals) this.scene.remove(o);
    this.orbitals = [];
    for (const t of this.orbitTrails) t.end();
    this.orbitTrails = [];
    if (this.orbitDisc) this.dropDisc(this.orbitDisc);
    this.orbitDisc = null;
  }

  private recallBlades(): void {
    for (const f of this.flyers) this.removeFlyer(f);
    this.flyers.length = 0;
  }

  clear(): void {
    this.recallBlades();
    for (const id of [...this.seals.keys()]) this.dropSeal(id);
    while (this.crescents.length) this.removeCrescent(0);
    this.dropOrbit();
    this.orbitKey = '';
    for (const b of this.balls) b.trail.end();
    this.balls.length = 0;
    for (const t of this.sprintTrails) t.end();
    this.sprintTrails = [];
    for (const d of this.konterDiscs) d.visible = false;
    // die Aufräum-Timer sind mit gelöscht: Kreise der Echos hier wegnehmen
    for (const d of this.echoDiscs) this.dropDisc(d);
    this.echoDiscs.clear();
    this.timers.length = 0;
    this.fissures.length = 0;
    for (const s of this.spikes) this.scene.remove(s.mesh);
    this.spikes.length = 0;
    while (this.phantoms.length) this.removePhantom(0, null);
    this.patches.length = 0;
    this.lastPatch.set(1e9, 0, 0);
    while (this.rifts.length) this.removeRift(0);
  }
}
