import * as THREE from 'three';
import { Ribbons } from './vfx/ribbon';
import { TAU, clamp, easeOutCubic } from './math';
import { Debris } from './vfx/debris';
import { Decals } from './vfx/decals';
import { ParticleLayer, PType, type ParticleSpec } from './vfx/particles';
import { Shapes } from './vfx/shapes';
import { lightField } from './render/lightField';
import { heightAt } from './world';

export interface BurstOptions {
  up?: number;
  life?: number;
  size?: number;
  gravity?: number;
  dir?: THREE.Vector3;
  spread?: number;
  drag?: number;
}

/** `stick` = Geschoss bleibt stecken (spritzt zum Schützen zurück), `pierce` = geht durch */
export type HitKind = 'slash' | 'blunt' | 'pierce' | 'stick' | 'magic';

interface BeamFx {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  t: number;
  dur: number;
  radius: number;
  height: number;
}

interface GhostSlot {
  meshes: THREE.Mesh[];
  mat: THREE.MeshBasicMaterial;
  t: number;
  dur: number;
  used: number;
}

interface BoltSeg {
  alive: boolean;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  life: number;
  maxLife: number;
  thick: number;
}

const MAX_BOLT_SEGS = 420;
const rnd = (a: number) => (Math.random() - 0.5) * a;

const beamVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const beamFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uTime;
varying vec2 vUv;
void main() {
  // geklemmt: an Kanten läuft vUv leicht über 1, pow() mit negativer Basis wäre NaN
  float fade = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 2.2);
  float streak = 0.55 + 0.45 * sin(vUv.x * 62.83 + sin(vUv.x * 25.13) * 2.0 + uTime * 9.0) * sin(vUv.y * 9.0 - uTime * 14.0);
  float a = fade * streak * uAlpha;
  gl_FragColor = vec4(uColor * (1.6 + fade), a);
}
`;

/** Sämtliche Kampf- und Umgebungseffekte. */
export class Effects {
  private add: ParticleLayer;
  private haze: ParticleLayer;
  readonly shapes: Shapes;
  readonly decals: Decals;
  readonly debris: Debris;

  private beams: BeamFx[] = [];
  private ghosts: GhostSlot[] = [];
  private boltMesh: THREE.InstancedMesh;
  private boltSegs: BoltSeg[] = [];
  private boltCursor = 0;
  private time = 0;

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private tmpQ = new THREE.Quaternion();
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private yAxis = new THREE.Vector3(0, 1, 0);

  /** Bildschirm-Verzerrung (Druckwelle) – vom Spiel verdrahtet. */
  onShockwave: ((pos: THREE.Vector3, strength: number, size: number) => void) | null = null;

  /** Leuchtbänder (Schweife, Strahlen, Ketten) */
  readonly ribbons: Ribbons;

  constructor(private scene: THREE.Scene) {
    this.ribbons = new Ribbons(scene);
    this.haze = new ParticleLayer(scene, 900, THREE.NormalBlending, 3);
    this.add = new ParticleLayer(scene, 4200, THREE.AdditiveBlending, 7);
    this.shapes = new Shapes(scene);
    this.decals = new Decals(scene);
    this.debris = new Debris(scene);
    this.debris.onGibLand = (p, speed) => {
      if (speed > 6) this.dust(p, 2, 0.3, 0x8a7862, 0.7);
    };

    // Lichtsäulen
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
    beamGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: beamVertex,
        fragmentShader: beamFragment,
        uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0 }, uTime: { value: 0 } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(beamGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      scene.add(mesh);
      this.beams.push({ mesh, mat, active: false, t: 0, dur: 0.6, radius: 0.8, height: 5 });
    }

    // Nachbilder (Ausweichen)
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x6fd8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending });
      this.ghosts.push({ meshes: [], mat, t: 1, dur: 1, used: 0 });
    }

    // Blitzsegmente
    const segGeo = new THREE.BoxGeometry(1, 1, 1);
    segGeo.translate(0, 0.5, 0);
    this.boltMesh = new THREE.InstancedMesh(
      segGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      MAX_BOLT_SEGS,
    );
    this.boltMesh.frustumCulled = false;
    this.boltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAX_BOLT_SEGS; i++) {
      this.boltSegs.push({ alive: false, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, life: 0, maxLife: 1, thick: 0.05 });
      this.boltMesh.setMatrixAt(i, this.dummy.matrix);
      this.boltMesh.setColorAt(i, this.tmpColor.setHex(0xffffff));
    }
    scene.add(this.boltMesh);
  }

  // ------------------------------------------------------- Partikel
  /** Freies, leuchtendes Partikel (additiv). */
  emit(spec: ParticleSpec): void {
    this.add.emit(spec);
  }

  burst(pos: THREE.Vector3, color: number, count: number, speed: number, opts: BurstOptions = {}): void {
    const up = opts.up ?? 0.7;
    const life = opts.life ?? 0.55;
    const size = opts.size ?? 0.13;
    const gravity = opts.gravity ?? 14;
    const drag = opts.drag ?? 1.5;
    const dir = opts.dir;
    const spread = opts.spread ?? 1;
    const sparky = gravity >= 4;
    for (let n = 0; n < count; n++) {
      const a = Math.random() * TAU;
      const sp = speed * (0.35 + Math.random() * 0.85);
      let vx = Math.cos(a) * sp * spread;
      let vz = Math.sin(a) * sp * spread;
      let vy = sp * up * (0.4 + Math.random() * 0.9);
      if (dir) {
        vx += dir.x * sp * 0.8 + rnd(sp * spread);
        vy += dir.y * sp * 0.8 + rnd(sp * spread);
        vz += dir.z * sp * 0.8 + rnd(sp * spread);
      }
      this.add.emit({
        x: pos.x + rnd(0.25),
        y: pos.y + rnd(0.25),
        z: pos.z + rnd(0.25),
        vx: vx * (sparky ? 1.25 : 1),
        vy: vy * (sparky ? 1.25 : 1),
        vz: vz * (sparky ? 1.25 : 1),
        life: life * (0.6 + Math.random() * 0.7),
        size: size * (0.6 + Math.random() * 0.8) * (sparky ? 1.1 : 2.3),
        color,
        boost: 2.4,
        gravity,
        drag,
        type: sparky ? PType.spark : PType.glow,
        stretch: sparky ? 0.055 : 0,
        floor: heightAt(pos.x, pos.z) + 0.04,
      });
    }
  }

  /** Funkenkegel in Richtung `dir`. */
  sparks(pos: THREE.Vector3, dx: number, dy: number, dz: number, color: number, count: number, speed: number, spread = 0.6): void {
    const floor = heightAt(pos.x, pos.z) + 0.04;
    for (let i = 0; i < count; i++) {
      const sp = speed * (0.4 + Math.random() * 0.9);
      this.add.emit({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: (dx + rnd(spread * 2)) * sp,
        vy: (dy + rnd(spread * 2)) * sp,
        vz: (dz + rnd(spread * 2)) * sp,
        life: 0.16 + Math.random() * 0.3,
        size: 0.09 + Math.random() * 0.09,
        color,
        boost: 2.4,
        gravity: 11,
        drag: 3.5,
        type: PType.spark,
        stretch: 0.075,
        floor,
      });
    }
  }

  /** Kurzer Sternenblitz (Warnung vor Angriffen, Mündungsblitz). */
  glint(x: number, y: number, z: number, color: number, size: number, life: number): void {
    this.add.emit({ x, y, z, life, size, grow: 0.25, color, boost: 4, type: PType.star, spin: 6 });
    this.add.emit({ x, y, z, life: life * 0.8, size: size * 0.8, grow: 0.4, color, boost: 1.6, alpha: 0.7 });
  }

  /** Einzelnes weiches Leuchten. */
  glow(x: number, y: number, z: number, color: number, size: number, life: number, boost = 2, grow = 1.5, alpha = 1): void {
    this.add.emit({ x, y, z, life, size, grow, color, boost, alpha });
  }

  /** Aufsteigende Funken/Glut. */
  embers(pos: THREE.Vector3, color: number, count: number, radius: number, rise = 2): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const r = Math.sqrt(Math.random()) * radius;
      this.add.emit({
        x: pos.x + Math.cos(a) * r,
        y: pos.y + Math.random() * 0.4,
        z: pos.z + Math.sin(a) * r,
        vx: rnd(1.4),
        vy: rise * (0.4 + Math.random()),
        vz: rnd(1.4),
        life: 0.6 + Math.random() * 0.9,
        size: 0.07 + Math.random() * 0.1,
        color,
        boost: 3,
        gravity: -0.6,
        drag: 0.8,
      });
    }
  }

  /** Staub/Rauch, der seitlich auseinandertreibt. */
  dust(pos: THREE.Vector3, count: number, radius: number, color = 0x9a8670, size = 1, alpha = 0.42): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const sp = (0.8 + Math.random() * 2.2) * (0.4 + radius);
      this.haze.emit({
        x: pos.x + Math.cos(a) * radius * 0.4,
        y: pos.y + 0.15 + Math.random() * 0.25,
        z: pos.z + Math.sin(a) * radius * 0.4,
        vx: Math.cos(a) * sp,
        vy: 0.3 + Math.random() * 0.9,
        vz: Math.sin(a) * sp,
        life: 0.55 + Math.random() * 0.6,
        size: (0.45 + Math.random() * 0.5) * size,
        grow: 2.6,
        color,
        alpha,
        drag: 3.6,
        type: PType.smoke,
        rot: Math.random() * TAU,
        spin: rnd(1.6),
      });
    }
  }

  /** Dunkle Qualmwolke (Explosionen, Feuer). */
  smoke(pos: THREE.Vector3, count: number, radius: number, color = 0x2a2422, alpha = 0.55): void {
    for (let i = 0; i < count; i++) {
      this.haze.emit({
        x: pos.x + rnd(radius),
        y: pos.y + Math.random() * radius * 0.5,
        z: pos.z + rnd(radius),
        vx: rnd(2),
        vy: 0.8 + Math.random() * 1.8,
        vz: rnd(2),
        life: 0.8 + Math.random() * 0.9,
        size: radius * (0.5 + Math.random() * 0.4),
        grow: 2.1,
        color,
        alpha,
        drag: 1.6,
        type: PType.smoke,
        rot: Math.random() * TAU,
        spin: rnd(1.2),
      });
    }
  }

  // ------------------------------------------------------- Treffer
  /**
   * Treffer-Blitz am Kontaktpunkt. `dir` = Richtung, in die der Gegner fliegt,
   * `power` ~0.5 (leicht) bis 1.6 (wuchtig).
   */
  impact(p: THREE.Vector3, dx: number, dz: number, color: number, power: number, kind: HitKind, swipe = 1, lead = true): void {
    const { x, y, z } = p;
    // Bei Flächentreffern bekommt nur der erste Gegner den vollen Blitz – sonst addiert sich alles zu Weiß
    const flash = lead ? 1 : 0.22;
    const many = lead ? 0.8 : 0.3; // Funkenmenge
    this.glow(x, y, z, 0xffffff, 0.22 * power * flash, 0.05, 1.2, 1.2);
    this.glow(x, y, z, color, 0.7 * power * flash, 0.1, 0.8, 1.3, 0.3);
    this.add.emit({ x, y, z, life: 0.08, size: 0.85 * power * flash, grow: 1.3, color, boost: 1.5, type: PType.star, rot: Math.random() * TAU });
    if (kind === 'slash' && swipe !== 0) {
      // Schnittlinie quer durch den Gegner
      const tx = -dz * swipe;
      const tz = dx * swipe;
      const tilt = rnd(0.7);
      for (let i = 0; i < (lead ? 2 : 1); i++) {
        this.add.emit({
          x,
          y,
          z,
          vx: tx * 22,
          vy: tilt * 22,
          vz: tz * 22,
          drag: 26,
          life: 0.11 + i * 0.05,
          size: 0.3 - i * 0.16,
          color: i ? 0xffffff : color,
          boost: i ? 2.2 : 1.7,
          type: PType.spark,
          stretch: 0.14,
        });
      }
      this.sparks(p, dx * 0.5 + tx * 0.8, 0.35, dz * 0.5 + tz * 0.8, color, Math.round((5 + 6 * power) * many), 8 + 4 * power, 0.35);
      this.sparks(p, dx, 0.3, dz, 0xfff0d0, Math.round((3 + 4 * power) * many), 9 + 6 * power, 0.45);
    } else if (kind === 'blunt') {
      if (lead) this.add.emit({ x, y, z, life: 0.16, size: 0.4 * power, grow: 4, color: 0xffd9a0, boost: 1.1, alpha: 0.8, type: PType.ring });
      this.sparks(p, dx * 0.8, 0.4, dz * 0.8, 0xffd9a0, Math.round((8 + 8 * power) * many), 10 + 5 * power, 0.8);
    } else if (kind === 'pierce') {
      for (let i = 0; i < 2; i++) {
        this.add.emit({ x, y, z, vx: dx * 26, vz: dz * 26, drag: 18, life: 0.13, size: 0.24, color: i ? 0xffffff : color, boost: 3, type: PType.spark, stretch: 0.12 });
      }
      this.sparks(p, dx, 0.2, dz, color, Math.round((6 + 6 * power) * many), 11 + 5 * power, 0.3);
    } else if (kind === 'stick') {
      if (lead) this.add.emit({ x, y, z, life: 0.14, size: 0.3 * power, grow: 3.5, color: 0xffffff, boost: 1.3, alpha: 0.85, type: PType.ring });
      this.sparks(p, -dx, 0.5, -dz, color, Math.round((5 + 5 * power) * many), 7 + 3 * power, 0.75);
    } else {
      if (lead) this.add.emit({ x, y, z, life: 0.18, size: 0.3, grow: 4, color, boost: 1.3, alpha: 0.85, type: PType.ring });
      this.sparks(p, dx * 0.5, 0.5, dz * 0.5, color, Math.round((7 + 6 * power) * many), 8 + 3 * power, 0.9);
    }
    if (lead && power > 0.9) this.flashLight(p, color, 9 * power, 7, 0.12);
  }

  /** "Blut" der Kreaturen: dunkle Tropfen, die wegspritzen und Flecken lassen. */
  ichor(p: THREE.Vector3, dx: number, dz: number, color: number, amount: number): void {
    const floor = heightAt(p.x, p.z) + 0.05;
    for (let i = 0; i < amount; i++) {
      const sp = 2 + Math.random() * 6;
      this.haze.emit({
        x: p.x,
        y: p.y,
        z: p.z,
        vx: (dx + rnd(1.1)) * sp,
        vy: 1 + Math.random() * 4.5,
        vz: (dz + rnd(1.1)) * sp,
        life: 0.35 + Math.random() * 0.4,
        size: 0.09 + Math.random() * 0.13,
        grow: 0.7,
        color,
        alpha: 0.95,
        gravity: 19,
        drag: 0.8,
        type: PType.spark,
        stretch: 0.035,
        floor,
      });
    }
    if (amount >= 6 && Math.random() < 0.7) {
      const d = 0.5 + Math.random() * 1.1;
      this.decals.add('splat', p.x + dx * d + rnd(0.5), p.z + dz * d + rnd(0.5), 0.6 + amount * 0.055, { color, opacity: 0.62, life: 9, yaw: Math.atan2(dx, dz) });
    }
  }

  /** Seele des besiegten Gegners steigt auf. */
  soul(p: THREE.Vector3, color: number): void {
    for (let i = 0; i < 3; i++) {
      this.add.emit({ x: p.x + rnd(0.5), y: p.y + 0.3, z: p.z + rnd(0.5), vx: rnd(0.8), vy: 1.6 + Math.random() * 1.6, vz: rnd(0.8), life: 0.55 + Math.random() * 0.45, size: 0.3, grow: 0.15, color, boost: 1.7, alpha: 0.8, drag: 0.6 });
    }
  }

  private booms = Array.from({ length: 10 }, () => ({ x: 0, z: 0, t: -9 }));
  private boomAt = 0;

  /** 1 = freier Fleck, kleiner = hier hat es gerade schon gekracht */
  private crowd(x: number, z: number, radius: number): number {
    let n = 0;
    for (const b of this.booms) {
      const near = 1 - Math.hypot(b.x - x, b.z - z) / (radius * 1.6);
      const fresh = 1 - (this.time - b.t) / 0.7;
      if (near > 0 && fresh > 0) n += Math.min(1, near * 1.6) * fresh;
    }
    const b = this.booms[this.boomAt];
    this.boomAt = (this.boomAt + 1) % this.booms.length;
    b.x = x;
    b.z = z;
    b.t = this.time;
    return 1 / (1 + n * 0.9);
  }

  /** Explosion / Druckwelle mit allem Drum und Dran. */
  explosion(p: THREE.Vector3, radius: number, color: number, kind: 'fire' | 'light' | 'frost' | 'shock' | 'earth'): void {
    const gy = heightAt(p.x, p.z);
    const ground = this.tmpA.set(p.x, gy + 0.12, p.z).clone();
    const mid = new THREE.Vector3(p.x, Math.max(p.y, gy + 0.6), p.z);
    const core = kind === 'fire' ? 0xffc070 : 0xffffff;
    // mehrere Einschläge auf demselben Fleck: die Blitze dürfen sich nicht zu Weiß addieren
    const k = this.crowd(p.x, p.z, radius);
    this.glow(mid.x, mid.y, mid.z, core, Math.min(radius * 0.4, 1.5), 0.08, 1.35 * k, 1.3);
    this.glow(mid.x, mid.y, mid.z, color, Math.min(radius * 0.85, 3.4), 0.2, 0.9 * k, 1.4, 0.34);
    this.add.emit({ x: mid.x, y: mid.y, z: mid.z, life: 0.11, size: Math.min(radius, 3.4), grow: 1.2, color: 0xfff0d8, boost: 1.05 * k, type: PType.star, rot: Math.random() });
    this.shapes.shock(ground, 0.3, radius * 1.15, { color, dur: 0.45, boost: 1.6 * k, width: 0.5 });
    if (k > 0.6) this.shapes.shock(ground, 0.2, radius * 0.75, { color: 0xffffff, dur: 0.26, boost: 0.9, alpha: 0.7, width: 0.2 });
    this.sparks(mid, 0, 0.5, 0, color, Math.round(14 + radius * 5), 7 + radius * 2.4, 1.1);
    this.flashLight(mid, color, (8 + radius * 3.2) * k, 5 + radius * 2, 0.3);
    this.onShockwave?.(mid, clamp(radius / 5, 0.25, 1.3), radius);
    if (kind === 'fire') {
      this.fireball(mid, radius, undefined, 0.45 + k * 0.55);
      this.embers(ground, color, Math.round(radius * 7), radius * 0.7, 3.2);
      this.smoke(ground, Math.round(4 + radius), radius * 0.6);
      this.decals.add('scorch', p.x, p.z, radius * 1.9, { color: 0x0a0604, opacity: 0.75, life: 11 });
      this.decals.add('crack', p.x, p.z, radius * 0.9, { color: 0xff6a1a, glow: true, boost: 1.4, opacity: 0.45, life: 1.1 });
    } else if (kind === 'frost') {
      this.decals.add('frost', p.x, p.z, radius * 2.1, { color: 0xbfefff, opacity: 0.7, life: 8, fadeIn: 0.18, grow: true });
      this.shards(ground, 0xc8f4ff, Math.round(radius * 5), radius);
      this.dust(ground, Math.round(radius * 4), radius * 0.6, 0xbfe8ff, 1.5, 0.42);
    } else if (kind === 'earth') {
      this.decals.add('crack', p.x, p.z, radius * 1.7, { color: 0x0c0806, opacity: 0.9, life: 12 });
      this.decals.add('crack', p.x, p.z, radius * 1.25, { color, glow: true, boost: 2.4, opacity: 0.9, life: 1.4 });
      this.shards(ground, 0x6a5a4a, Math.round(radius * 6), radius);
      this.dust(ground, Math.round(radius * 6), radius * 0.8, 0xa08a70, 1.5, 0.55);
    } else if (kind === 'shock') {
      this.decals.add('scorch', p.x, p.z, radius * 1.3, { color: 0x05060c, opacity: 0.65, life: 6 });
      this.fireball(mid, radius * 0.62, color, 0.6);
      this.dust(ground, 5, radius * 0.5, 0x8090a8);
    } else {
      this.fireball(mid, radius * 0.7, color, 0.7 * k);
      this.embers(ground, color, Math.round(radius * 4), radius * 0.8, 2.4);
      this.decals.add('scorch', p.x, p.z, radius * 1.4, { color: 0x120c04, opacity: 0.55, life: 7 });
    }
  }

  /**
   * Feuerball aus quellenden Ballen: glüht weiß auf, brennt in der Farbe aus
   * und reißt zu Ruß auf. `power` steuert Menge und Dauer.
   */
  private fireball(p: THREE.Vector3, radius: number, color = 0xff7a1c, power = 1): void {
    const n = Math.round(9 * power);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + Math.random();
      const out = i < 3 ? 0.12 : 0.55;
      this.haze.emit({
        x: p.x + Math.cos(a) * radius * out * 0.6,
        y: p.y + rnd(radius * 0.25),
        z: p.z + Math.sin(a) * radius * out * 0.6,
        vx: Math.cos(a) * radius * out * 2.6,
        vy: 1 + Math.random() * 2.4 + (i < 3 ? 1.2 : 0),
        vz: Math.sin(a) * radius * out * 2.6,
        life: (0.42 + Math.random() * 0.3) * (0.7 + power * 0.3),
        size: radius * (i < 3 ? 0.85 : 0.5 + Math.random() * 0.3),
        grow: 1.65,
        color,
        alpha: 0.95,
        drag: 4.5,
        type: PType.fire,
        rot: Math.random() * TAU,
        spin: rnd(1.6),
      });
    }
    // Feuerzungen, die aus dem Ball schießen
    for (let i = 0; i < Math.round(5 * power); i++) {
      const a = Math.random() * TAU;
      const sp = radius * (2.4 + Math.random() * 2);
      this.haze.emit({ x: p.x, y: p.y, z: p.z, vx: Math.cos(a) * sp, vy: 2 + Math.random() * 4, vz: Math.sin(a) * sp, gravity: 7, drag: 1.6, life: 0.3 + Math.random() * 0.25, size: radius * 0.24, grow: 1.8, color, type: PType.fire, rot: Math.random() * TAU });
    }
  }

  /** Fliegende Splitter/Brocken. */
  shards(p: THREE.Vector3, color: number, count: number, radius: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const sp = 2 + Math.random() * radius * 1.8;
      this.debris.chunk(
        p.x + Math.cos(a) * radius * 0.25 * Math.random(),
        p.y + 0.2,
        p.z + Math.sin(a) * radius * 0.25 * Math.random(),
        Math.cos(a) * sp,
        3 + Math.random() * 6,
        Math.sin(a) * sp,
        0.07 + Math.random() * 0.14,
        color,
        1.8,
      );
    }
  }

  /** Kurzer Schweif hinter dem Spieler (Dash). */
  trail(pos: THREE.Vector3, color: number): void {
    this.burst(pos, color, 3, 2.5, { up: 0.3, life: 0.4, size: 0.14, gravity: -1, drag: 2.5 });
  }

  // ------------------------------------------------------- Formen
  ring(pos: THREE.Vector3, color: number, fromR: number, toR: number, dur: number, opacity = 0.9, _ease = true): void {
    this.tmpB.set(pos.x, pos.y + 0.12, pos.z);
    this.shapes.shock(this.tmpB, fromR, toR, { color, dur: dur * 1.05, alpha: opacity, boost: 1.9, width: 0.3 });
  }

  /** Schnittbogen auf Brusthöhe; sweep = Richtung (1, -1) oder 0 (symmetrisch). */
  slash(pos: THREE.Vector3, yaw: number, range: number, color: number, sweep = 1, dur = 0.22, opacity = 0.95, tilt = 0): void {
    const dir = sweep === 0 ? 1 : Math.sign(sweep);
    this.tmpB.set(pos.x, pos.y + 1.15, pos.z);
    this.shapes.arc(this.tmpB, yaw, 1.35 * dir, -1.35 * dir, range * 0.42, range * 1.05, {
      color,
      dur: dur * 1.45,
      alpha: opacity,
      boost: 2.5,
      roll: tilt,
    });
  }

  telegraph(pos: THREE.Vector3, radius: number, dur: number, color = 0xff3b3b): void {
    this.tmpB.set(pos.x, pos.y + 0.12, pos.z);
    this.shapes.warn(this.tmpB, radius, { color, dur, boost: 1.7 });
  }

  beam(pos: THREE.Vector3, color: number, radius: number, height: number, dur = 0.6): void {
    let fx = this.beams.find((b) => !b.active);
    if (!fx) fx = this.beams[0];
    fx.active = true;
    fx.t = 0;
    fx.dur = dur;
    fx.radius = radius;
    fx.height = height;
    (fx.mat.uniforms.uColor.value as THREE.Color).setHex(color);
    fx.mesh.position.copy(pos);
    fx.mesh.visible = true;
  }

  /** Portal-Effekt beim Gegner-Spawn. */
  portal(pos: THREE.Vector3, color = 0xa855f7, big = false): void {
    const s = big ? 2.4 : 1;
    this.decals.add('rune', pos.x, pos.z, 2.6 * s, { color, glow: true, boost: 2.6, opacity: 1, life: big ? 2.4 : 1.1, spin: 2.5, fadeIn: 0.15, grow: true });
    this.decals.add('scorch', pos.x, pos.z, 2.2 * s, { color: 0x0c0614, opacity: 0.6, life: big ? 8 : 3 });
    this.ring(pos, color, 0.3 * s, 2.2 * s, 0.55, 0.9);
    this.beam(pos, color, 0.55 * s, 5.5 * s, big ? 1.1 : 0.55);
    this.embers(pos, color, big ? 30 : 9, 0.9 * s, 3.5);
    this.dust(pos, big ? 12 : 3, 0.6 * s, 0x2e2038, big ? 1.8 : 1, 0.5);
    this.glow(pos.x, pos.y + 1, pos.z, color, 2.6 * s, 0.35, 1.5, 1.4, 0.6);
    if (big) this.flashLight(pos, color, 70, 18, 0.7);
  }

  // ------------------------------------------------------- Licht
  flashLight(pos: THREE.Vector3, color: number, intensity: number, distance: number, dur: number): void {
    lightField.flash(pos.x, pos.y + 0.6, pos.z, color, distance, intensity * 0.12, dur);
  }

  // ------------------------------------------------------- Nachbilder
  afterimage(root: THREE.Object3D, color: number, dur = 0.28): void {
    let slot = this.ghosts[0];
    for (const g of this.ghosts) if (g.t / g.dur > slot.t / slot.dur) slot = g;
    let n = 0;
    root.updateMatrixWorld(true);
    root.traverseVisible((o) => {
      const src = o as THREE.Mesh;
      if (!src.isMesh || src.userData.noGhost) return;
      let m = slot.meshes[n];
      if (!m) {
        m = new THREE.Mesh(src.geometry, slot.mat);
        m.matrixAutoUpdate = false;
        m.frustumCulled = false;
        m.renderOrder = 4;
        this.scene.add(m);
        slot.meshes.push(m);
      }
      m.geometry = src.geometry;
      m.matrix.copy(src.matrixWorld);
      m.matrixWorld.copy(src.matrixWorld);
      m.matrixWorldNeedsUpdate = true;
      m.visible = true;
      n++;
    });
    for (let i = n; i < slot.meshes.length; i++) slot.meshes[i].visible = false;
    slot.used = n;
    // tiefer im Farbton, damit es wie ein Schemen wirkt und nicht wie eine zweite Figur
    slot.mat.color.setHex(color).multiply(slot.mat.color);
    slot.t = 0;
    slot.dur = dur;
  }

  // ------------------------------------------------------- Blitze
  /** Gezackter Blitz von a nach b (mit kleiner Verästelung). */
  bolt(a: THREE.Vector3, b: THREE.Vector3, color: number, thick = 0.06, life = 0.22): void {
    const len = a.distanceTo(b);
    const n = Math.max(5, Math.min(18, Math.round(len / 0.6)));
    const jag = Math.min(1.1, len * 0.09 + 0.18);
    let px = a.x;
    let py = a.y;
    let pz = a.z;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const edge = i === n ? 0 : 1;
      const nx = a.x + (b.x - a.x) * t + rnd(jag) * edge;
      const ny = a.y + (b.y - a.y) * t + rnd(jag) * edge;
      const nz = a.z + (b.z - a.z) * t + rnd(jag) * edge;
      this.boltSeg(px, py, pz, nx, ny, nz, color, thick * 1.35, life);
      this.boltSeg(px, py, pz, nx, ny, nz, 0xffffff, thick * 0.55, life * 0.8);
      this.glow((px + nx) / 2, (py + ny) / 2, (pz + nz) / 2, color, 0.9, life * 0.7, 1, 1, 0.3);
      if (i > 1 && i < n - 1 && Math.random() < 0.3) {
        const bx = nx + rnd(jag * 2.8);
        const by = ny + rnd(jag * 2.8);
        const bz = nz + rnd(jag * 2.8);
        this.boltSeg(nx, ny, nz, bx, by, bz, color, thick * 0.55, life * 0.7);
      }
      px = nx;
      py = ny;
      pz = nz;
    }
    this.glow(b.x, b.y, b.z, color, 2, life, 2.2, 1.3);
    this.sparks(b, 0, 0.6, 0, color, 5, 7, 1.1);
    this.flashLight(b, color, 34, 11, life);
  }

  private boltSeg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, color: number, thick: number, life: number): void {
    const i = this.boltCursor;
    this.boltCursor = (this.boltCursor + 1) % MAX_BOLT_SEGS;
    const s = this.boltSegs[i];
    s.alive = true;
    s.ax = ax;
    s.ay = ay;
    s.az = az;
    s.bx = bx;
    s.by = by;
    s.bz = bz;
    s.life = life;
    s.maxLife = life;
    s.thick = thick;
    this.boltMesh.setColorAt(i, this.tmpColor.setHex(color).multiplyScalar(3.5));
    this.boltMesh.instanceColor!.needsUpdate = true;
  }

  clear(): void {
    this.shapes.clear();
    this.decals.clear();
    this.debris.clear();
    this.ribbons.clear();
  }

  // ----------------------------------------------------------- Update
  update(dt: number): void {
    this.time += dt;
    this.add.update(dt);
    this.haze.update(dt);
    this.shapes.update(dt);
    this.ribbons.update(dt);
    this.decals.update(dt);
    this.debris.update(dt);

    // Blitze
    let boltsDirty = false;
    for (let i = 0; i < MAX_BOLT_SEGS; i++) {
      const s = this.boltSegs[i];
      if (!s.alive) continue;
      boltsDirty = true;
      s.life -= dt;
      if (s.life <= 0) {
        s.alive = false;
        this.dummy.position.set(0, -999, 0);
        this.dummy.scale.setScalar(0);
        this.dummy.quaternion.identity();
        this.dummy.updateMatrix();
        this.boltMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const k = s.life / s.maxLife;
      this.tmpA.set(s.ax, s.ay, s.az);
      this.tmpB.set(s.bx - s.ax, s.by - s.ay, s.bz - s.az);
      const len = this.tmpB.length() || 0.001;
      this.tmpQ.setFromUnitVectors(this.yAxis, this.tmpB.multiplyScalar(1 / len));
      this.dummy.position.copy(this.tmpA);
      this.dummy.quaternion.copy(this.tmpQ);
      const th = s.thick * (0.35 + 0.65 * k) * (0.75 + Math.random() * 0.5);
      this.dummy.scale.set(th, len, th);
      this.dummy.updateMatrix();
      this.boltMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (boltsDirty) this.boltMesh.instanceMatrix.needsUpdate = true;
    this.dummy.quaternion.identity();

    // Lichtsäulen
    for (const fx of this.beams) {
      if (!fx.active) continue;
      fx.t += dt;
      const p = fx.t / fx.dur;
      if (p >= 1) {
        fx.active = false;
        fx.mesh.visible = false;
        continue;
      }
      const grow = easeOutCubic(Math.min(1, p * 3));
      const rx = fx.radius * (0.4 + 0.6 * grow) * (1 - p * p * 0.6);
      fx.mesh.scale.set(rx, fx.height * (0.55 + 0.45 * grow), rx);
      fx.mat.uniforms.uAlpha.value = (1 - p) * 0.72;
      fx.mat.uniforms.uTime.value = this.time;
    }

    lightField.update(dt);

    for (const g of this.ghosts) {
      if (g.used === 0) continue;
      g.t += dt;
      const k = 1 - g.t / g.dur;
      if (k <= 0) {
        for (const m of g.meshes) m.visible = false;
        g.used = 0;
        continue;
      }
      g.mat.opacity = 0.2 * k * k;
    }
  }
}
