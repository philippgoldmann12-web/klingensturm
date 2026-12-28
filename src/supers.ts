import { Rites, rites } from './rites';
import * as THREE from 'three';
import type { Enemy } from './enemies';
import type { Game } from './game';
import { clamp, easeOutCubic, lerp } from './math';
import { lightField } from './render/lightField';
import { PType } from './vfx/particles';
import { makeGlowTexture } from './textures';

/**
 * Superattacken ("Ultimates").
 *
 * Ab Stufe 7 (danach bei 20, 30, …) wählt man eine aus drei. Aufgeladen wird durch Kills, ausgelöst
 * mit Q. Jede Superattacke ist eine kleine Inszenierung mit Intro (Zeit friert
 * ein, Schriftbanner, Welt verdunkelt sich), Hauptphase und großem Finale.
 * Nimmt man dieselbe Attacke erneut, steigt sie eine Stufe (mehr Schaden,
 * schneller aufgeladen, bis Stufe III).
 */

export type SuperKind = 'meteor' | 'thunder' | 'blades' | 'frost' | 'sunlance' | 'void' | 'herd' | 'kraken' | 'lotus';
export const FIRST_SUPER_LEVEL = 7;

/** Bringt diese Stufe eine Superattacken-Wahl? */
export function isSuperLevel(level: number): boolean {
  return level === FIRST_SUPER_LEVEL || (level >= 20 && level % 10 === 0);
}

export type SuperPoseKind = 'raise' | 'plunge' | 'iai' | 'slash' | 'cast';

export interface SuperDef {
  id: SuperKind;
  name: string;
  title: string;
  icon: string;
  color: number;
  /** Zweitfarbe für Kerne/Akzente */
  color2: number;
  desc: string;
}

export const SUPERS: SuperDef[] = [
  {
    id: 'meteor',
    name: 'Himmelsbrecher',
    title: 'Der Himmel stürzt ein',
    icon: 's-meteor',
    color: 0xff7a2a,
    color2: 0xffd27a,
    desc: 'Ein Meteorhagel prasselt auf die Horde nieder – zum Schluss schlägt ein gewaltiger Himmelskörper ein.',
  },
  {
    id: 'thunder',
    name: 'Zorn des Donnergotts',
    title: 'Der Sturm gehorcht',
    icon: 's-thunder',
    color: 0x7fd0ff,
    color2: 0xe8f8ff,
    desc: 'Du schwebst empor, Dutzende Blitze schlagen in die Gegner ein und lähmen sie. Finale: eine Donnersäule mit gewaltiger Schockwelle.',
  },
  {
    id: 'blades',
    name: 'Tausend Klingen',
    title: 'Die Zeit steht still',
    icon: 's-blades',
    color: 0xb48cff,
    color2: 0xffffff,
    desc: 'Die Zeit gefriert. Du zuckst von Gegner zu Gegner und zeichnest Schnitte in die Luft – dann zerbricht alles auf einmal.',
  },
  {
    id: 'frost',
    name: 'Eiszeit',
    title: 'Alles erstarrt',
    icon: 's-frost',
    color: 0x9ff0ff,
    color2: 0xffffff,
    desc: 'Eine Frostwelle schießt über das Land, friert jeden Gegner in Eiskristallen ein – und lässt sie dann zerspringen.',
  },
  {
    id: 'sunlance',
    name: 'Sonnenlanze',
    title: 'Licht, das alles verbrennt',
    icon: 's-sunlance',
    color: 0xffb84a,
    color2: 0xfff4d0,
    desc: 'Du bündelst Sonnenlicht zu einem riesigen Strahl, den du mit der Maus über das Schlachtfeld ziehst.',
  },
  {
    id: 'void',
    name: 'Leerenstrudel',
    title: 'Die Leere hungert',
    icon: 's-void',
    color: 0xa05cff,
    color2: 0xff7af0,
    desc: 'Ein schwarzes Loch reißt alle Gegner in seinen Schlund, zermalmt sie – und kollabiert in einer violetten Explosion.',
  },
  ...rites,
];

export function superById(id: SuperKind): SuperDef {
  return SUPERS.find((s) => s.id === id)!;
}

/** Drei Karten: die eigene Attacke (als Aufwertung, falls möglich) + zufällige andere. */
export function rollSupers(owned: SuperKind | null, rank: number): SuperDef[] {
  const out: SuperDef[] = [];
  if (owned && rank < 3) out.push(superById(owned));
  const pool = SUPERS.filter((s) => s.id !== owned);
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out.sort(() => Math.random() - 0.5);
}

const RANK_DMG = [1, 1, 1.4, 1.85];
const RANK_KILLS = [26, 26, 22, 18];
const ROMAN = ['', 'I', 'II', 'III'];
export function romanRank(r: number): string {
  return ROMAN[r] ?? String(r);
}

// ------------------------------------------------------------- Shader
const lanceVertex = /* glsl */ `
uniform vec3 uStart;
uniform vec3 uDir;
uniform float uLen;
uniform float uWidth;
varying vec2 vUv;
void main() {
  float along = position.y + 0.5;
  vec3 P = uStart + uDir * uLen * along;
  // Band dreht sich immer zur Kamera – sichtbar auch, wenn man entlang des Strahls blickt
  vec3 toCam = normalize(cameraPosition - P);
  vec3 side = cross(uDir, toCam);
  float sl = length(side);
  side = sl > 0.001 ? side / sl : vec3(1.0, 0.0, 0.0);
  // nah an der Kamera schmal, sonst deckt der Strahl das halbe Bild zu
  float w = uWidth * (0.2 + 0.8 * smoothstep(0.0, 0.28, along)) * (1.0 + along * 0.5);
  vec3 wp = P + side * position.x * w;
  vUv = vec2(position.x, along);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
const lanceFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uTime;
varying vec2 vUv;
void main() {
  float x = abs(vUv.x);
  float along = vUv.y;
  float wobble = 0.08 * sin(along * 60.0 - uTime * 30.0);
  float outer = exp(-pow(x * 2.0, 2.0) * 1.4);
  float core = exp(-pow((x + wobble * 0.3) * 7.0, 2.0));
  float flow = 0.75 + 0.25 * sin(along * 140.0 - uTime * 70.0) * sin(along * 37.0 - uTime * 23.0);
  float ends = smoothstep(0.0, 0.02, along) * (1.0 - smoothstep(0.93, 1.0, along));
  vec3 col = pow(uColor, vec3(1.5)) * outer * flow * 0.95 + vec3(1.0, 0.93, 0.76) * core * 1.45;
  float a = clamp((outer * 0.6 + core) * ends * uAlpha, 0.0, 1.0);
  gl_FragColor = vec4(col * ends * uAlpha, a);
}
`;

// ------------------------------------------------------------ Laufzeit
interface Meteor {
  mesh: THREE.Group;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  big: boolean;
  dmg: number;
  fxT: number;
}

interface Crystal {
  x: number;
  y: number;
  z: number;
  h: number;
  w: number;
  rx: number;
  rz: number;
  ry: number;
  t: number;
  active: boolean;
}

interface SlashLine {
  mesh: THREE.Mesh;
  active: boolean;
  t: number;
  hold: number;
  dur: number;
  width: number;
}

export interface Run {
  def: SuperDef;
  t: number;
  prev: number;
  dur: number;
  dmg: number;
  center: THREE.Vector3;
  start: THREE.Vector3;
  next: number;
  step: number;
  targets: Enemy[];
  marked: Set<Enemy>;
  frozen: Set<Enemy>;
  beamDir: THREE.Vector3;
  lift: number;
}

const MAX_CRYSTALS = 260;

export class SuperSystem {
  owned: SuperKind | null = null;
  rank = 0;
  /** gesammelte Kill-Punkte */
  charge = 0;
  run: Run | null = null;
  /** Kamera-Zoom (Meter) während der Attacke */
  zoom = 0;
  private announced = false;
  private tint = 0;
  private tintColor = 0xffffff;

  readonly rites: Rites;
  // Visuals
  private meteors: Meteor[] = [];
  private crystals: Crystal[] = [];
  private crystalMesh: THREE.InstancedMesh;
  private lines: SlashLine[] = [];
  private lanceOuter: THREE.Mesh;
  private lanceInner: THREE.Mesh;
  private voidGroup: THREE.Group;
  private voidCore: THREE.Mesh;
  private voidDisk: THREE.Mesh;
  private voidGlow: THREE.Sprite;
  private voidRim!: THREE.Mesh;
  private glowTex = makeGlowTexture();
  private dummy = new THREE.Object3D();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(private scene: THREE.Scene) {
    this.rites = new Rites(scene);
    // Eiskristalle
    const cg = new THREE.ConeGeometry(0.32, 1, 5, 1);
    cg.translate(0, 0.5, 0);
    const cm = new THREE.MeshStandardMaterial({
      color: 0xcff6ff,
      emissive: 0x3aa8ff,
      emissiveIntensity: 0.55,
      roughness: 0.08,
      metalness: 0.15,
      transparent: true,
      opacity: 0.86,
      flatShading: true,
    });
    this.crystalMesh = new THREE.InstancedMesh(cg, cm, MAX_CRYSTALS);
    this.crystalMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.crystalMesh.frustumCulled = false;
    this.crystalMesh.castShadow = true;
    this.crystalMesh.count = 0;
    scene.add(this.crystalMesh);
    for (let i = 0; i < MAX_CRYSTALS; i++) this.crystals.push({ x: 0, y: 0, z: 0, h: 1, w: 1, rx: 0, rz: 0, ry: 0, t: 0, active: false });

    // Sonnenlanze: zwei kamerazugewandte Lichtbänder (breiter Schein + gleißender Kern)
    const lg = new THREE.PlaneGeometry(2, 1, 1, 48);
    const lanceMat = () =>
      new THREE.ShaderMaterial({
        vertexShader: lanceVertex,
        fragmentShader: lanceFragment,
        uniforms: {
          uColor: { value: new THREE.Color(0xffb84a) },
          uAlpha: { value: 0 },
          uTime: { value: 0 },
          uStart: { value: new THREE.Vector3() },
          uDir: { value: new THREE.Vector3(0, 0, 1) },
          uLen: { value: 1 },
          uWidth: { value: 1 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
    this.lanceOuter = new THREE.Mesh(lg, lanceMat());
    this.lanceInner = new THREE.Mesh(lg, lanceMat());
    for (const m of [this.lanceOuter, this.lanceInner]) {
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 9;
      scene.add(m);
    }

    // Schwarzes Loch: tiefschwarzer Kern, glühende Akkretionsscheibe, Halo
    this.voidGroup = new THREE.Group();
    this.voidCore = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 1 }));
    this.voidCore.renderOrder = 12;
    const diskGeo = new THREE.RingGeometry(1.15, 2.6, 64, 1);
    const diskMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 1 } },
      vertexShader: /* glsl */ `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vP; uniform float uTime; uniform float uAlpha;
        void main(){
          float r = length(vP);
          float a = atan(vP.y, vP.x);
          float swirl = 0.55 + 0.45 * sin(a * 5.0 - r * 6.0 + uTime * 9.0);
          float band = smoothstep(1.15, 1.35, r) * (1.0 - smoothstep(1.7, 2.6, r));
          vec3 hot = mix(vec3(1.0, 0.55, 1.0), vec3(0.55, 0.25, 1.0), smoothstep(1.2, 2.4, r));
          float k = band * swirl * uAlpha;
          gl_FragColor = vec4(hot * k * 3.0, k);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.voidDisk = new THREE.Mesh(diskGeo, diskMat);
    this.voidDisk.renderOrder = 11;
    this.voidDisk.rotation.x = -Math.PI / 2 + 0.35;
    this.voidGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glowTex, color: 0xa05cff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8 }),
    );
    this.voidGlow.renderOrder = 10;
    // Rand des Ereignishorizonts: dünner, greller Ring
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(1.0, 1.12, 64),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb0ff).multiplyScalar(3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    rim.renderOrder = 13;
    rim.userData.billboard = true;
    this.voidRim = rim;
    this.voidGroup.add(this.voidGlow, this.voidDisk, this.voidCore, rim);
    this.voidGroup.visible = false;
    scene.add(this.voidGroup);

    // Meteore
    for (let i = 0; i < 40; i++) {
      const g = new THREE.Group();
      const rock = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshStandardMaterial({ color: 0x3a2218, emissive: 0xff5a1a, emissiveIntensity: 1.6, roughness: 0.8, flatShading: true }),
      );
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, color: 0xff8a3a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }),
      );
      halo.scale.setScalar(3.4);
      g.add(rock, halo);
      g.visible = false;
      scene.add(g);
      this.meteors.push({ mesh: g, active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), big: false, dmg: 0, fxT: 0 });
    }

    // Schnittlinien (Tausend Klingen)
    const lineGeo = new THREE.BoxGeometry(1, 1, 1);
    lineGeo.translate(0, 0, 0.5);
    for (let i = 0; i < 48; i++) {
      const mesh = new THREE.Mesh(
        lineGeo,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 9;
      scene.add(mesh);
      this.lines.push({ mesh, active: false, t: 0, hold: 0, dur: 0.3, width: 0.05 });
    }
  }

  // --------------------------------------------------------- Zustand
  get needed(): number {
    return RANK_KILLS[this.rank] ?? 18;
  }

  get ratio(): number {
    return clamp(this.charge / this.needed, 0, 1);
  }

  get ready(): boolean {
    return !!this.owned && !this.run && this.charge >= this.needed;
  }

  get active(): boolean {
    return !!this.run;
  }

  /** Schulterkamera (Strahl läuft sonst genau hinter dem eigenen Körper) */
  get shoulder(): boolean {
    return this.run?.def.id === 'sunlance' && this.run.t > 0.25 && this.run.t < this.run.dur - 0.2;
  }

  /** Ohne Superattacke von vorn; eine laufende bricht spurlos ab. */
  reset(): void {
    this.run = null;
    this.tint = this.zoom = 0;
    this.lanceOuter.visible = this.lanceInner.visible = this.voidGroup.visible = false;
    for (const m of this.meteors) m.active = m.mesh.visible = false;
    for (const c of this.crystals) c.active = false;
    this.crystalMesh.count = 0;
    for (const l of this.lines) l.active = l.mesh.visible = false;
    this.rites.clear();
    this.owned = null;
    this.rank = 0;
    this.charge = 0;
    this.announced = false;
  }

  /** Wahl bzw. Aufwertung einer Superattacke. */
  choose(id: SuperKind): void {
    if (this.owned === id) this.rank = Math.min(3, this.rank + 1);
    else {
      this.owned = id;
      this.rank = 1;
    }
    this.announced = false;
  }

  /** `share` < 1: ein Mitspieler hat ihn erlegt */
  onKill(game: Game, e: Enemy, share = 1): void {
    if (this.run) return;
    const pts = (e.type === 'boss' ? 10 : e.type === 'brute' ? 2 : 1) * share;
    // Laden geht auch schon vor der ersten Wahl – dann ist sie sofort einsatzbereit
    this.charge = Math.min(this.needed, this.charge + pts);
    if (this.ready && !this.announced) {
      this.announced = true;
      const def = superById(this.owned!);
      game.audio.superReady();
      game.ui.banner('SUPERATTACKE BEREIT', `[Q]  ${def.name}`);
      const p = game.player.pos;
      game.effects.ring(p, def.color, 0.4, 3.2, 0.5, 0.9, true);
      game.effects.embers(p, def.color, 18, 0.9, 3);
    }
  }

  // ------------------------------------------------------- Auslösen
  activate(game: Game): boolean {
    if (!this.ready || game.player.dead) return false;
    const def = superById(this.owned!);
    const p = game.player;
    const s = p.stats;
    const mult = (s.swordDamage / 28 + s.bowDamage / 32) * 0.5;
    const dmg = 62 * (1 + p.level * 0.1) * mult * RANK_DMG[this.rank];
    const dur = { meteor: 4.7, thunder: 4.3, blades: 3.6, frost: 4.1, sunlance: 4.0, void: 4.3, herd: 4.3, kraken: 4.6, lotus: 4.25 }[def.id];
    this.charge = 0;
    this.announced = false;
    this.run = {
      def,
      t: 0,
      prev: -1,
      dur,
      dmg,
      center: new THREE.Vector3(),
      start: p.pos.clone(),
      next: 0,
      step: 0,
      targets: [],
      marked: new Set(),
      frozen: new Set(),
      beamDir: game.aimDir.clone(),
      lift: 0,
    };
    p.cancelActions();
    p.invuln = Math.max(p.invuln, dur + 0.8);

    // ---- Gemeinsames Intro: Zeit hält an, Banner, Licht
    game.slowMo(def.id === 'blades' ? dur - 0.9 : 0.62, def.id === 'blades' ? 0.015 : 0.04, 1);
    game.ui.superCutin(def, this.rank);
    game.audio.superActivate(def.id);
    game.screenFlash(def.color2, 0.45);
    game.punch(-6);
    game.shake(0.35);
    this.tintColor = def.color;
    const P = p.pos;
    game.effects.beam(P, def.color, 1.1, 16, 0.9);
    game.effects.ring(P, def.color2, 0.3, 7, 0.6, 1, true);
    game.effects.decals.add('rune', P.x, P.z, 7.5, { color: def.color, glow: true, boost: 3, opacity: 1, life: dur, spin: 1.4, fadeIn: 0.25, grow: true });
    game.effects.embers(P, def.color, 50, 2.2, 5);
    game.effects.flashLight(P, def.color, 80, 20, 0.8);
    this.zoom = { meteor: 7, thunder: 5, blades: 2.5, frost: 6, sunlance: 0, void: 4, herd: 6, kraken: 8, lotus: 7 }[def.id];
    return true;
  }

  // ------------------------------------------------------- Update
  /** @param dt echte Zeit (läuft auch weiter, wenn die Welt eingefroren ist) */
  update(dt: number, game: Game): void {
    this.updateVisuals(dt, game);
    const r = this.run;
    game.postfx.superTint(this.tintColor, this.tint);
    if (!r) {
      this.tint = Math.max(0, this.tint - dt * 2.2);
      this.zoom = lerp(this.zoom, 0, 1 - Math.exp(-3 * dt));
      return;
    }
    r.prev = r.t;
    r.t += dt;
    const p = game.player;
    p.invuln = Math.max(p.invuln, 0.4);
    // Welt verdunkeln: schnell rein, zum Finale wieder auf
    const tintTarget = r.def.id === 'blades' ? 0.9 : 0.62;
    this.tint = r.t < r.dur - 0.6 ? Math.min(tintTarget, this.tint + dt * 3.5) : Math.max(0, this.tint - dt * 1.8);

    switch (r.def.id) {
      case 'meteor':
        this.runMeteor(r, dt, game);
        break;
      case 'thunder':
        this.runThunder(r, dt, game);
        break;
      case 'blades':
        this.runBlades(r, dt, game);
        break;
      case 'frost':
        this.runFrost(r, dt, game);
        break;
      case 'sunlance':
        this.runLance(r, dt, game);
        break;
      case 'void':
        this.runVoid(r, dt, game);
        break;
      case 'herd':
      case 'kraken':
      case 'lotus':
        this.rites.update(r, game);
        break;
    }

    if (r.t >= r.dur) {
      this.run = null;
      p.superPose = null;
      this.lanceOuter.visible = this.lanceInner.visible = false;
      this.voidGroup.visible = false;
      game.postfx.setVortex(null, 0, 0);
    }
  }

  /** true genau in dem Frame, in dem die Laufzeit `time` überschreitet. */
  private at(r: Run, time: number): boolean {
    return r.prev < time && r.t >= time;
  }

  private pose(game: Game, kind: SuperPoseKind, k: number, phase = 0, lift = 0): void {
    game.player.superPose = { kind, k: clamp(k, 0, 1), phase, lift };
  }

  // ------------------------------------------------------ Schaden
  hit(game: Game, e: Enemy, dmg: number, fromX: number, fromZ: number, opts: { launch?: number; knock?: number; color?: number; kind?: 'magic' | 'blunt' | 'slash' } = {}): void {
    if (e.gone) return;
    const dx = e.pos.x - fromX;
    const dz = e.pos.z - fromZ;
    const l = Math.hypot(dx, dz) || 1;
    const crit = Math.random() < game.player.stats.critChance;
    game.damageEnemy(e, dmg * (crit ? game.player.stats.critMult : 1) * (0.9 + Math.random() * 0.2), crit, dx / l, dz / l, opts.knock ?? 10, 'super', {
      kind: opts.kind ?? 'magic',
      color: opts.color ?? this.run?.def.color,
      power: 1.4,
      heavy: true,
      launch: opts.launch,
    });
  }

  blast(game: Game, p: THREE.Vector3, radius: number, dmg: number, opts: { launch?: number; stun?: number; slow?: number; burn?: number; color?: number } = {}): number {
    let n = 0;
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z);
      if (d - e.radius > radius) continue;
      const fall = 1 - clamp(d / (radius + e.radius), 0, 1) * 0.35;
      this.hit(game, e, dmg * fall, p.x, p.z, { launch: opts.launch, knock: 14, color: opts.color });
      if (opts.stun) e.applyStun(opts.stun);
      if (opts.slow) e.applySlow(opts.slow, 3);
      if (opts.burn) e.applyBurn(dmg * opts.burn, 3);
      n++;
    }
    return n;
  }

  private enemiesNear(game: Game, p: THREE.Vector3, range: number): Enemy[] {
    return game.enemies.list.filter((e) => !e.gone && Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < range);
  }

  /** gewaltiger Einschlag mit allem, was das Effektsystem hergibt */
  cataclysm(game: Game, p: THREE.Vector3, radius: number, color: number, color2: number, kind: 'fire' | 'frost' | 'shock' | 'light' | 'earth'): void {
    const fx = game.effects;
    const gy = game.world.heightAt(p.x, p.z);
    const g = this.tmp.set(p.x, gy + 0.15, p.z);
    fx.explosion(g, radius, color, kind);
    fx.shapes.shock(g, 0.5, radius * 1.9, { color: color2, dur: 0.7, boost: 2.4, width: 0.18 });
    fx.shapes.shock(g, 0.3, radius * 1.35, { color, dur: 0.95, boost: 2, width: 0.35 });
    fx.beam(g, color2, radius * 0.25, 30, 0.7);
    fx.beam(g, color, radius * 0.45, 22, 1.0);
    fx.decals.add('crack', p.x, p.z, radius * 2.4, { color: 0x080604, opacity: 0.9, life: 16 });
    fx.decals.add('crack', p.x, p.z, radius * 1.9, { color, glow: true, boost: 3, opacity: 1, life: 2.6 });
    fx.decals.add('scorch', p.x, p.z, radius * 2.6, { color: 0x060404, opacity: 0.7, life: 16 });
    fx.shards(g, 0x5a4a3a, 40, radius * 0.8);
    fx.embers(g, color, 70, radius * 0.8, 6);
    fx.dust(g, 26, radius * 0.9, 0x6a5a50, 2.2, 0.55);
    fx.sparks(this.tmp2.set(p.x, gy + 1, p.z), 0, 1, 0, color2, 60, 20, 1.2);
    fx.flashLight(g, color, 160, radius * 4, 0.9);
    game.postfx.shockwave(this.tmp2.set(p.x, gy + 1, p.z), 1.3, radius * 2);
    game.screenFlash(color2, 0.32);
    game.shake(1.2);
    game.punch(-7);
    game.slowMo(0.9, 0.22, 0.5);
    game.audio.superImpact(radius);
  }

  // ======================================================= Himmelsbrecher
  private runMeteor(r: Run, dt: number, game: Game): void {
    const p = game.player;
    const t = r.t;
    this.pose(game, 'raise', t < 3.2 ? Math.min(1, t / 0.35) : 1 - (t - 3.2) / 0.6);
    // Klinge zum Himmel: Lichtsäule auf dem Spieler
    if (this.at(r, 0.35)) {
      game.effects.beam(p.pos, r.def.color, 0.6, 60, 2.8);
      game.effects.beam(p.pos, r.def.color2, 0.25, 60, 2.8);
    }
    // Meteorhagel
    if (t > 0.6 && t < 3.0) {
      r.next -= dt;
      while (r.next <= 0) {
        r.next += 0.075;
        const near = this.enemiesNear(game, p.pos, 26);
        const target = new THREE.Vector3();
        if (near.length && Math.random() < 0.8) {
          const e = near[Math.floor(Math.random() * near.length)];
          target.set(e.pos.x + (Math.random() - 0.5) * 2, 0, e.pos.z + (Math.random() - 0.5) * 2);
        } else {
          const a = Math.random() * Math.PI * 2;
          const d = 4 + Math.random() * 16;
          target.set(p.pos.x + Math.cos(a) * d, 0, p.pos.z + Math.sin(a) * d);
        }
        target.y = game.world.heightAt(target.x, target.z);
        this.spawnMeteor(target, false, r.dmg * 0.62, game);
      }
    }
    // Der Große
    if (this.at(r, 3.0)) {
      const near = this.enemiesNear(game, p.pos, 24);
      const c = new THREE.Vector3();
      if (near.length) {
        for (const e of near) c.add(e.pos);
        c.multiplyScalar(1 / near.length);
      } else c.copy(game.aimPoint);
      // nicht direkt auf den Spieler, aber auch nicht zu weit weg
      const dx = c.x - p.pos.x;
      const dz = c.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 6) c.set(p.pos.x + (dx / (d || 1)) * 6, 0, p.pos.z + (dz / (d || 1)) * 6);
      if (d > 18) c.set(p.pos.x + (dx / d) * 18, 0, p.pos.z + (dz / d) * 18);
      c.y = game.world.heightAt(c.x, c.z);
      r.center.copy(c);
      game.effects.shapes.warn(this.tmp.set(c.x, c.y + 0.12, c.z), 10, { color: 0xff4a2a, dur: 0.75, boost: 2 });
      game.audio.warn();
      this.spawnMeteor(c, true, r.dmg * 3.2, game);
    }
  }

  private spawnMeteor(target: THREE.Vector3, big: boolean, dmg: number, game: Game): void {
    const m = this.meteors.find((x) => !x.active);
    if (!m) return;
    const fall = big ? 0.75 : 0.42 + Math.random() * 0.22;
    const from = this.tmp.set(target.x - 7 - Math.random() * 6, target.y + (big ? 55 : 30), target.z - 4 + Math.random() * 8);
    m.active = true;
    m.big = big;
    m.dmg = dmg;
    m.pos.copy(from);
    m.vel.copy(target).sub(from).multiplyScalar(1 / fall);
    m.fxT = 0;
    m.mesh.visible = true;
    m.mesh.position.copy(from);
    m.mesh.children[0].scale.setScalar(big ? 3.2 : 0.55 + Math.random() * 0.35);
    (m.mesh.children[1] as THREE.Sprite).scale.setScalar(big ? 16 : 3.4);
    void game;
  }

  private updateMeteors(dt: number, game: Game): void {
    const fx = game.effects;
    for (const m of this.meteors) {
      if (!m.active) continue;
      m.pos.addScaledVector(m.vel, dt);
      m.mesh.position.copy(m.pos);
      lightField.point(m.pos.x, m.pos.y, m.pos.z, 0xff7a2a, m.big ? 26 : 9, m.big ? 9 : 2.6);
      m.mesh.children[0].rotation.x += dt * 4;
      m.mesh.children[0].rotation.y += dt * 3;
      m.fxT -= dt;
      if (m.fxT <= 0) {
        m.fxT = m.big ? 0.008 : 0.02;
        const s = m.big ? 3 : 0.7;
        fx.glow(m.pos.x, m.pos.y, m.pos.z, 0xff7a2a, s * 1.8, m.big ? 0.5 : 0.28, 2.2, 0.4);
        fx.glow(m.pos.x, m.pos.y, m.pos.z, 0xffe0a0, s * 0.7, 0.12, 3, 0.3);
        if (m.big || Math.random() < 0.5) fx.smoke(m.pos, 1, s * 0.6, 0x2a1a14, 0.5);
      }
      const ground = game.world.heightAt(m.pos.x, m.pos.z);
      if (m.pos.y <= ground + (m.big ? 1.5 : 0.3)) {
        m.active = false;
        m.mesh.visible = false;
        const at = new THREE.Vector3(m.pos.x, ground, m.pos.z);
        if (m.big) {
          this.blast(game, at, 11, m.dmg, { launch: 13, burn: 0.15, color: 0xff7a2a });
          this.cataclysm(game, at, 9, 0xff7a2a, 0xffe0a0, 'fire');
        } else {
          this.blast(game, at, 3.4, m.dmg, { launch: 6, burn: 0.12, color: 0xff7a2a });
          fx.explosion(at, 3, 0xff7a2a, 'fire');
          game.shake(0.25);
          game.audio.explosion(0.8);
        }
      }
    }
  }

  // ================================================== Zorn des Donnergotts
  private runThunder(r: Run, dt: number, game: Game): void {
    const p = game.player;
    const t = r.t;
    const fx = game.effects;
    // emporschweben, zum Finale herabstoßen
    r.lift = t < 3.25 ? Math.min(1.7, r.lift + dt * 4) : Math.max(0, r.lift - dt * 14);
    this.pose(game, 'raise', t < 3.3 ? Math.min(1, t / 0.3) : 1 - (t - 3.3) / 0.5, 0, r.lift);
    const chest = this.tmp2.set(p.pos.x, p.pos.y + 1.4 + r.lift, p.pos.z);
    // knisternde Aura
    if (t < 3.3 && Math.random() < dt * 22) {
      const a = Math.random() * Math.PI * 2;
      fx.bolt(chest, this.tmp.set(chest.x + Math.cos(a) * 2.6, chest.y + (Math.random() - 0.5) * 2.5, chest.z + Math.sin(a) * 2.6), 0x9fe0ff, 0.035, 0.1);
    }
    // Blitz aus der Klinge in den Himmel
    if (t > 0.3 && t < 3.3 && Math.random() < dt * 9) {
      fx.bolt(this.tmp.set(chest.x, chest.y + 1.6, chest.z), this.tmp2.set(chest.x + (Math.random() - 0.5) * 6, chest.y + 26, chest.z + (Math.random() - 0.5) * 6), 0xbfeaff, 0.08, 0.16);
    }
    // Blitzgewitter
    if (t > 0.6 && t < 3.25) {
      r.next -= dt;
      while (r.next <= 0) {
        r.next += 0.055;
        const near = this.enemiesNear(game, p.pos, 22);
        r.step++;
        let at: THREE.Vector3;
        let e: Enemy | null = null;
        if (near.length) {
          e = near[Math.floor(Math.random() * near.length)];
          at = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z);
        } else {
          const a = Math.random() * Math.PI * 2;
          const d = 3 + Math.random() * 14;
          at = new THREE.Vector3(p.pos.x + Math.cos(a) * d, 0, p.pos.z + Math.sin(a) * d);
          at.y = game.world.heightAt(at.x, at.z);
        }
        const top = new THREE.Vector3(at.x + (Math.random() - 0.5) * 4, at.y + 28, at.z + (Math.random() - 0.5) * 4);
        fx.bolt(top, at, 0x8fd8ff, 0.13, 0.22);
        if (e) {
          this.hit(game, e, r.dmg * 0.34, p.pos.x, p.pos.z, { knock: 3, color: 0x8fd8ff });
          e.applyStun(1.1);
        }
        if (r.step % 4 === 0) {
          const g = new THREE.Vector3(at.x, game.world.heightAt(at.x, at.z), at.z);
          this.blast(game, g, 2.4, r.dmg * 0.3, { stun: 0.8, color: 0x8fd8ff });
          fx.explosion(g, 2, 0x8fd8ff, 'shock');
        }
        if (r.step % 3 === 0) game.audio.thunder();
        game.shake(0.12);
      }
    }
    // Finale: Donnersäule
    if (this.at(r, 3.45)) {
      const g = new THREE.Vector3(p.pos.x, game.world.heightAt(p.pos.x, p.pos.z), p.pos.z);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        fx.bolt(this.tmp.set(g.x + Math.cos(a) * 3, g.y + 34, g.z + Math.sin(a) * 3), this.tmp2.set(g.x + Math.cos(a) * 0.6, g.y + 0.4, g.z + Math.sin(a) * 0.6), 0xdff4ff, 0.32, 0.45);
      }
      this.blast(game, g, 18, r.dmg * 1.7, { launch: 9, stun: 2.6, color: 0x8fd8ff });
      this.cataclysm(game, g, 8, 0x7fd0ff, 0xffffff, 'shock');
      fx.shapes.shock(this.tmp.set(g.x, g.y + 0.15, g.z), 1, 20, { color: 0xbfeaff, dur: 0.8, boost: 2.6, width: 0.12 });
      game.audio.thunder();
    }
  }

  // ======================================================= Tausend Klingen
  private runBlades(r: Run, dt: number, game: Game): void {
    const p = game.player;
    const t = r.t;
    const fx = game.effects;
    if (this.at(r, 0.05)) {
      // Ziele: Gegner der Reihe nach, immer zum nächsten springend
      const left = this.enemiesNear(game, p.pos, 24);
      const order: Enemy[] = [];
      const cur = p.pos.clone();
      while (left.length && order.length < 28) {
        let bi = 0;
        let bd = Infinity;
        left.forEach((e, i) => {
          const d = (e.pos.x - cur.x) ** 2 + (e.pos.z - cur.z) ** 2;
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        const e = left.splice(bi, 1)[0];
        order.push(e);
        cur.copy(e.pos);
      }
      r.targets = order;
      r.next = 0.42;
    }
    const jumps = r.targets.length;
    const span = 1.7;
    const gap = jumps ? Math.min(0.13, span / jumps) : 0.13;
    if (t < 0.42) this.pose(game, 'iai', t / 0.3);
    // Sprünge von Gegner zu Gegner
    if (t >= 0.42 && r.step < jumps && t >= r.next) {
      r.next += gap;
      const e = r.targets[r.step++];
      const from = p.pos.clone();
      const dx = e.pos.x - from.x;
      const dz = e.pos.z - from.z;
      const l = Math.hypot(dx, dz) || 1;
      const to = new THREE.Vector3(e.pos.x + (dx / l) * (e.radius + 1.1), 0, e.pos.z + (dz / l) * (e.radius + 1.1));
      game.world.resolve(to, 0.45);
      to.y = game.world.heightAt(to.x, to.z);
      fx.afterimage(p.group, r.def.color, 0.9);
      p.teleport(to, Math.atan2(dx, dz));
      this.slashLine(new THREE.Vector3(from.x, from.y + 1.15, from.z), new THREE.Vector3(to.x, to.y + 1.15, to.z), 0.07, 3.2 - t, 0.35, r.def.color);
      // diagonaler Schnitt durch den Gegner
      const c = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z);
      const a = Math.random() * Math.PI;
      const len = 1.6 + e.height * 0.6;
      this.slashLine(
        new THREE.Vector3(c.x - Math.cos(a) * len * (-dz / l), c.y - Math.sin(a) * len, c.z - Math.cos(a) * len * (dx / l)),
        new THREE.Vector3(c.x + Math.cos(a) * len * (-dz / l), c.y + Math.sin(a) * len, c.z + Math.cos(a) * len * (dx / l)),
        0.05,
        3.2 - t,
        0.4,
        0xffffff,
      );
      fx.glint(c.x, c.y, c.z, r.def.color, 2.2, 0.25);
      r.marked.add(e);
      game.audio.swing(r.step, false, 'slash');
      game.shake(0.08);
    }
    if (r.step < jumps && t >= 0.42) this.pose(game, 'slash', 1, r.step);
    // zurück an den Ausgangspunkt, Klinge langsam in die Scheide
    if (this.at(r, 0.42 + jumps * gap + 0.08)) {
      fx.afterimage(p.group, r.def.color, 0.8);
      this.slashLine(new THREE.Vector3(p.pos.x, p.pos.y + 1.15, p.pos.z), new THREE.Vector3(r.start.x, r.start.y + 1.15, r.start.z), 0.06, 3.2 - t, 0.3, r.def.color);
      p.teleport(r.start, p.yaw);
    }
    if (t > 0.42 + jumps * gap + 0.08 && t < 2.6) this.pose(game, 'iai', 1);
    // Entladung
    if (this.at(r, 2.6)) {
      game.ui.superSlashes(r.def.color);
      for (const e of r.marked) {
        const c = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z);
        this.hit(game, e, r.dmg * 2.7, p.pos.x, p.pos.z, { launch: 7, knock: 6, kind: 'slash', color: r.def.color });
        fx.glow(c.x, c.y, c.z, 0xffffff, 3.2, 0.25, 3, 1.6);
        for (let k = 0; k < 2; k++) {
          fx.shapes.arc(c, Math.random() * Math.PI * 2, 1.2, -1.2, 0.2, 1.8 + e.height * 0.3, { color: k ? 0xffffff : r.def.color, dur: 0.38, boost: 3, roll: (Math.random() - 0.5) * 2.6, tilt: (Math.random() - 0.5) * 1.2 });
        }
      }
      // ein Gewitter aus Schnitten in der Luft
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = Math.random() * 14;
        const c = this.tmp.set(p.pos.x + Math.cos(a) * d, p.pos.y + 0.8 + Math.random() * 3.5, p.pos.z + Math.sin(a) * d);
        fx.shapes.arc(c, Math.random() * Math.PI * 2, 1.4, -1.4, 1.5, 4 + Math.random() * 4, { color: i % 3 ? r.def.color : 0xffffff, dur: 0.45, boost: 2.6, roll: (Math.random() - 0.5) * 3, tilt: (Math.random() - 0.5) * 1.4 });
      }
      // stehende Schnittlinien glühen jetzt auf und verlöschen
      for (const l of this.lines) {
        if (!l.active) continue;
        l.hold = 0.0001;
        l.dur = 0.45;
        l.width *= 2.2;
      }
      game.screenFlash(0xffffff, 0.7);
      game.postfx.shockwave(this.tmp.set(p.pos.x, p.pos.y + 1, p.pos.z), 1.2, 20);
      game.shake(1.1);
      game.punch(-7);
      game.slowMo(0.7, 0.3, 0.6);
      game.audio.superImpact(9);
      game.audio.bladeRelease();
    }
    if (t > 2.6) this.pose(game, 'iai', 1 - (t - 2.6) / 0.6);
  }

  private slashLine(a: THREE.Vector3, b: THREE.Vector3, width: number, hold: number, dur: number, color: number): void {
    const l = this.lines.find((x) => !x.active) ?? this.lines[0];
    l.active = true;
    l.t = 0;
    l.hold = Math.max(0, hold);
    l.dur = dur;
    l.width = width;
    const len = a.distanceTo(b);
    l.mesh.position.copy(a);
    l.mesh.quaternion.setFromUnitVectors(this.zAxis, this.tmp.copy(b).sub(a).normalize());
    l.mesh.scale.set(width, width, len);
    (l.mesh.material as THREE.MeshBasicMaterial).color.setHex(color).multiplyScalar(3);
    l.mesh.visible = true;
  }

  // ============================================================== Eiszeit
  private runFrost(r: Run, dt: number, game: Game): void {
    const p = game.player;
    const t = r.t;
    const fx = game.effects;
    this.pose(game, 'plunge', t < 0.5 ? t / 0.5 : t < 3.4 ? 1 : 1 - (t - 3.4) / 0.6, t < 0.5 ? t / 0.5 : 1);
    if (this.at(r, 0.5)) {
      const g = this.tmp.set(p.pos.x, p.pos.y + 0.15, p.pos.z);
      r.center.copy(p.pos);
      fx.shapes.shock(g, 1, 24, { color: 0xbff6ff, dur: 1.15, boost: 2.4, width: 0.2 });
      fx.shapes.shock(g, 0.5, 18, { color: 0xffffff, dur: 0.8, boost: 1.6, width: 0.1 });
      fx.decals.add('frost', p.pos.x, p.pos.z, 46, { color: 0xbfefff, opacity: 0.85, life: 9, fadeIn: 1.1, grow: true });
      fx.explosion(g, 3.5, 0x9ff0ff, 'frost');
      game.postfx.shockwave(this.tmp2.set(p.pos.x, p.pos.y + 1, p.pos.z), 1, 24);
      game.audio.frost();
      game.shake(0.7);
    }
    if (t > 0.5 && t < 1.7) {
      const radius = 1 + ((t - 0.5) / 1.15) * 23;
      // Eis wächst an der Wellenfront
      r.next -= dt;
      while (r.next <= 0) {
        r.next += 0.012;
        const a = Math.random() * Math.PI * 2;
        const d = radius * (0.85 + Math.random() * 0.15);
        this.spawnCrystal(game, r.center.x + Math.cos(a) * d, r.center.z + Math.sin(a) * d, 0.8 + Math.random() * 2.4, a);
      }
      for (const e of game.enemies.list) {
        if (e.gone || r.frozen.has(e)) continue;
        if (Math.hypot(e.pos.x - r.center.x, e.pos.z - r.center.z) > radius) continue;
        r.frozen.add(e);
        e.applyStun(4.2);
        e.applySlow(0.9, 5);
        this.hit(game, e, r.dmg * 0.55, r.center.x, r.center.z, { knock: 2, color: 0x9ff0ff });
        // in Kristalle eingeschlossen
        const n = 3 + Math.round(e.radius * 3);
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + Math.random();
          this.spawnCrystal(game, e.pos.x + Math.cos(a) * e.radius * 0.7, e.pos.z + Math.sin(a) * e.radius * 0.7, e.height * (0.6 + Math.random() * 0.5), a, 0.35);
        }
        fx.glint(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z, 0xdff8ff, 1.6, 0.2);
      }
    }
    // Zerspringen
    if (this.at(r, 3.35)) {
      for (const e of r.frozen) {
        if (e.gone) continue;
        this.hit(game, e, r.dmg * 2.3, r.center.x, r.center.z, { launch: 6, knock: 10, kind: 'blunt', color: 0xbff6ff });
        fx.shards(this.tmp.set(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z), 0xcff6ff, 10, 2);
      }
      for (const c of this.crystals) {
        if (!c.active) continue;
        c.active = false;
        if (Math.random() < 0.45) {
          fx.shards(this.tmp.set(c.x, c.y + c.h * 0.5, c.z), 0xbff0ff, 3, 1.5);
          fx.glow(c.x, c.y + c.h * 0.5, c.z, 0xbff6ff, 1.2, 0.3, 2, 1.5, 0.6);
        }
      }
      this.cataclysm(game, this.tmp2.set(r.center.x, r.center.y, r.center.z), 6, 0x9ff0ff, 0xffffff, 'frost');
      game.audio.shatter();
    }
  }

  private spawnCrystal(game: Game, x: number, z: number, h: number, outward: number, tiltMax = 0.55): void {
    const c = this.crystals.find((k) => !k.active);
    if (!c) return;
    c.active = true;
    c.x = x;
    c.z = z;
    c.y = game.world.heightAt(x, z) - 0.15;
    c.h = h;
    c.w = 0.6 + Math.random() * 0.9;
    // nach außen gekippt, wie aus dem Boden geschossen
    const tilt = Math.random() * tiltMax;
    c.rx = Math.sin(outward) * tilt;
    c.rz = -Math.cos(outward) * tilt;
    c.ry = Math.random() * Math.PI;
    c.t = 0;
    if (Math.random() < 0.25) game.effects.dust(this.tmp.set(x, c.y + 0.2, z), 1, 0.4, 0xd8f4ff, 0.8, 0.35);
  }

  // =========================================================== Sonnenlanze
  private runLance(r: Run, dt: number, game: Game): void {
    const p = game.player;
    const t = r.t;
    const fx = game.effects;
    this.pose(game, 'cast', t < 0.3 ? t / 0.3 : t < 3.6 ? 1 : 1 - (t - 3.6) / 0.4);
    const origin = this.tmp2.set(p.pos.x, p.pos.y + 1.35, p.pos.z).addScaledVector(p.facing, 0.9);
    // Aufladen: Licht strömt zusammen
    if (t < 0.72) {
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2;
        const b = (Math.random() - 0.3) * 1.6;
        const d = 3 + Math.random() * 3;
        const sx = Math.cos(a) * Math.cos(b) * d;
        const sy = Math.sin(b) * d;
        const sz = Math.sin(a) * Math.cos(b) * d;
        fx.emit({ x: origin.x + sx, y: origin.y + sy, z: origin.z + sz, vx: -sx * 2.4, vy: -sy * 2.4, vz: -sz * 2.4, life: 0.4, size: 0.18, color: i % 2 ? r.def.color : 0xffffff, boost: 3, type: PType.spark, stretch: 0.06, drag: 0.5 });
      }
      fx.glow(origin.x, origin.y, origin.z, r.def.color2, 0.5 + t * 2.4, 0.06, 3, 1, 0.9);
    }
    if (this.at(r, 0.72)) {
      game.audio.superImpact(5);
      game.screenFlash(r.def.color2, 0.5);
      game.punch(4);
      r.beamDir.copy(game.aimDir);
    }
    const firing = t >= 0.72 && t < 3.65;
    this.lanceOuter.visible = this.lanceInner.visible = t >= 0.72;
    if (t >= 0.72) {
      // Strahl folgt dem Fadenkreuz, aber träge (fühlt sich schwer an)
      const k = 1 - Math.exp(-2.6 * dt);
      r.beamDir.lerp(game.aimDir, k).normalize();
      // flach über das Schlachtfeld: Höhe fast nicht verstellbar, Richtung frei
      r.beamDir.y = clamp(r.beamDir.y, -0.05, 0.12);
      r.beamDir.normalize();
      // Länge: bis zum Boden oder 55 m
      let len = 55;
      for (let d = 1; d < 55; d += 0.8) {
        const x = origin.x + r.beamDir.x * d;
        const y = origin.y + r.beamDir.y * d;
        const z = origin.z + r.beamDir.z * d;
        if (y < game.world.heightAt(x, z)) {
          len = d;
          break;
        }
      }
      const fade = t < 3.65 ? Math.min(1, (t - 0.72) / 0.12) : Math.max(0, 1 - (t - 3.65) / 0.3);
      const pulse = 1 + Math.sin(t * 40) * 0.08;
      for (const [m, rad, col] of [
        [this.lanceOuter, 1.7, r.def.color],
        [this.lanceInner, 0.6, r.def.color2],
      ] as const) {
        const u = (m.material as THREE.ShaderMaterial).uniforms;
        (u.uStart.value as THREE.Vector3).copy(origin);
        (u.uDir.value as THREE.Vector3).copy(r.beamDir);
        u.uLen.value = len;
        u.uWidth.value = rad * pulse * (0.35 + fade * 0.65);
        u.uAlpha.value = fade;
        u.uTime.value = t;
        (u.uColor.value as THREE.Color).setHex(col);
      }
      const end = new THREE.Vector3().copy(origin).addScaledVector(r.beamDir, len);
      if (firing) {
        game.shake(0.12);
        p.invuln = Math.max(p.invuln, 0.5);
        // Funken & Glut entlang des Strahls
        for (let i = 0; i < 4; i++) {
          const d = Math.random() * len;
          fx.emit({ x: origin.x + r.beamDir.x * d, y: origin.y + r.beamDir.y * d, z: origin.z + r.beamDir.z * d, vx: (Math.random() - 0.5) * 6, vy: Math.random() * 4, vz: (Math.random() - 0.5) * 6, life: 0.35, size: 0.12, color: r.def.color, boost: 3, type: PType.spark, stretch: 0.05, gravity: 4 });
        }
        fx.glow(end.x, end.y, end.z, r.def.color2, 1.6, 0.08, 1.8, 1.2, 0.55);
        fx.glow(origin.x, origin.y, origin.z, r.def.color2, 0.45, 0.06, 1.6, 1, 0.55);
        r.next -= dt;
        if (r.next <= 0) {
          r.next = 0.1;
          r.step++;
          // Schaden entlang der Linie
          for (const e of game.enemies.list) {
            if (e.gone) continue;
            const ex = e.pos.x - origin.x;
            const ez = e.pos.z - origin.z;
            const ey = e.pos.y + e.height * 0.5 - origin.y;
            const along = ex * r.beamDir.x + ey * r.beamDir.y + ez * r.beamDir.z;
            if (along < 0 || along > len + 1.5) continue;
            const qx = ex - r.beamDir.x * along;
            const qy = ey - r.beamDir.y * along;
            const qz = ez - r.beamDir.z * along;
            if (Math.hypot(qx, qy, qz) > 3.1 + e.radius) continue;
            this.hit(game, e, r.dmg * 0.3, origin.x, origin.z, { knock: 3, color: r.def.color });
            e.applyBurn(r.dmg * 0.04, 2);
          }
          if (r.step % 2 === 0) {
            const gy = game.world.heightAt(end.x, end.z);
            if (end.y - gy < 1.5) {
              fx.explosion(this.tmp.set(end.x, gy, end.z), 2.4, r.def.color, 'fire');
              this.blast(game, this.tmp.set(end.x, gy, end.z), 3, r.dmg * 0.35, { launch: 5 });
              fx.decals.add('scorch', end.x, end.z, 3.4, { color: 0x080402, opacity: 0.8, life: 14 });
              fx.decals.add('crack', end.x, end.z, 2.8, { color: r.def.color, glow: true, boost: 2.4, opacity: 0.9, life: 1.6 });
            }
          }
          game.audio.beamTick();
        }
      }
      if (this.at(r, 3.65)) {
        const gy = game.world.heightAt(end.x, end.z);
        const at = new THREE.Vector3(end.x, Math.max(gy, end.y - 1), end.z);
        this.blast(game, at, 6, r.dmg * 1.4, { launch: 9, burn: 0.1 });
        this.cataclysm(game, at, 5, r.def.color, r.def.color2, 'fire');
      }
    }
  }

  // ======================================================== Leerenstrudel
  private runVoid(r: Run, dt: number, game: Game): void {
    const p = game.player;
    const t = r.t;
    const fx = game.effects;
    this.pose(game, 'cast', t < 0.3 ? t / 0.3 : t < 3.3 ? 1 : 1 - (t - 3.3) / 0.5);
    if (this.at(r, 0.05)) {
      // Zentrum: Fadenkreuz, aber in sinnvoller Entfernung
      const c = game.aimPoint.clone();
      const dx = c.x - p.pos.x;
      const dz = c.z - p.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const want = clamp(d, 7, 15);
      c.set(p.pos.x + (dx / d) * want, 0, p.pos.z + (dz / d) * want);
      c.y = game.world.heightAt(c.x, c.z) + 4.2;
      r.center.copy(c);
      this.voidGroup.position.copy(c);
      this.voidGroup.visible = true;
      fx.decals.add('rune', c.x, c.z, 9, { color: r.def.color, glow: true, boost: 3, opacity: 1, life: 3.6, spin: -3, fadeIn: 0.3, grow: true });
      fx.decals.add('scorch', c.x, c.z, 12, { color: 0x05020a, opacity: 0.8, life: 14, fadeIn: 1 });
    }
    const c = r.center;
    // Größe: wachsen, pulsieren, zum Schluss kollabieren
    const grow = t < 0.5 ? easeOutCubic(t / 0.5) : t < 3.2 ? 1 + Math.sin(t * 9) * 0.04 + (t - 0.5) * 0.12 : Math.max(0.01, 1.3 * (1 - (t - 3.2) / 0.22));
    const size = 2.1 * grow;
    this.voidCore.scale.setScalar(size);
    this.voidDisk.scale.setScalar(size);
    this.voidDisk.rotation.z += dt * 2.5;
    (this.voidDisk.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    this.voidGlow.scale.setScalar(size * 7);
    this.voidRim.scale.setScalar(size);
    this.voidRim.quaternion.copy(game.camera.quaternion);
    (this.voidGlow.material as THREE.SpriteMaterial).opacity = 0.55 + Math.sin(t * 14) * 0.15;
    game.postfx.setVortex(c, 10 * grow, t < 3.2 ? Math.min(0.78, t / 0.6) : 0);
    if (t > 0.3 && t < 3.2) {
      // Spiralpartikel, die in den Schlund gezogen werden
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = 4 + Math.random() * 10;
        const x = c.x + Math.cos(a) * d;
        const z = c.z + Math.sin(a) * d;
        const y = c.y + (Math.random() - 0.5) * 3;
        const tx = -Math.sin(a);
        const tz = Math.cos(a);
        fx.emit({ x, y, z, vx: (c.x - x) * 1.6 + tx * 9, vy: (c.y - y) * 1.6, vz: (c.z - z) * 1.6 + tz * 9, life: 0.55, size: 0.14, color: i % 3 ? r.def.color : r.def.color2, boost: 3, type: PType.spark, stretch: 0.07, drag: 0.4 });
      }
      if (Math.random() < dt * 30) {
        const a = Math.random() * Math.PI * 2;
        const d = 6 + Math.random() * 8;
        const x = c.x + Math.cos(a) * d;
        const z = c.z + Math.sin(a) * d;
        const gy = game.world.heightAt(x, z);
        fx.debris.chunk(x, gy + 0.2, z, (c.x - x) * 1.2, 6 + Math.random() * 4, (c.z - z) * 1.2, 0.12 + Math.random() * 0.2, 0x3a3046, 1.2);
      }
      // Sog
      for (const e of game.enemies.list) {
        if (e.gone) continue;
        const dx = c.x - e.pos.x;
        const dz = c.z - e.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 24) continue;
        const strength = (e.type === 'boss' ? 4 : 38) * (1 - d / 28) * dt * 2.2;
        e.pull(c.x, c.z, strength);
        if (d < 4) e.applyStun(0.3);
      }
      r.next -= dt;
      if (r.next <= 0) {
        r.next = 0.25;
        for (const e of game.enemies.list) {
          if (e.gone || Math.hypot(e.pos.x - c.x, e.pos.z - c.z) > 6.5) continue;
          this.hit(game, e, r.dmg * 0.16, c.x, c.z, { knock: 0, color: r.def.color });
        }
        game.audio.voidPulse();
      }
      game.shake(0.08);
    }
    if (this.at(r, 3.42)) {
      this.voidGroup.visible = false;
      const g = new THREE.Vector3(c.x, game.world.heightAt(c.x, c.z), c.z);
      this.blast(game, g, 11, r.dmg * 3, { launch: 15, color: r.def.color });
      this.cataclysm(game, this.tmp2.set(c.x, c.y, c.z), 7, r.def.color, r.def.color2, 'shock');
      fx.shapes.shock(this.tmp.set(g.x, g.y + 0.15, g.z), 0.5, 22, { color: r.def.color2, dur: 0.9, boost: 2.6, width: 0.12 });
      game.postfx.setVortex(null, 0, 0);
    }
  }

  // ------------------------------------------------- Visuals pflegen
  private updateVisuals(dt: number, game: Game): void {
    this.updateMeteors(dt, game);

    // Eiskristalle: schießen mit Überschwingen aus dem Boden
    let n = 0;
    for (const c of this.crystals) {
      if (!c.active) continue;
      c.t += dt;
      const u = Math.min(1, c.t / 0.16);
      const grow = 1 + 2.4 * Math.pow(u - 1, 3) + 1.4 * Math.pow(u - 1, 2);
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(c.rx, c.ry, c.rz);
      this.dummy.scale.set(c.w, c.h * Math.max(0.01, grow), c.w);
      this.dummy.updateMatrix();
      this.crystalMesh.setMatrixAt(n++, this.dummy.matrix);
      if (c.t > 6) c.active = false;
    }
    this.crystalMesh.count = n;
    this.crystalMesh.instanceMatrix.needsUpdate = true;

    // Schnittlinien: aufblitzen, stehen bleiben, beim Entladen verglühen
    for (const l of this.lines) {
      if (!l.active) continue;
      l.t += dt;
      if (l.hold > 0) {
        l.hold -= dt;
        const k = Math.min(1, l.t / 0.06);
        const w = l.width * (k < 1 ? 3 - 2 * k : 1);
        l.mesh.scale.x = l.mesh.scale.y = w;
        (l.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 + Math.sin(l.t * 30) * 0.1;
        if (l.hold <= 0) l.t = 0;
        continue;
      }
      const p = l.t / l.dur;
      if (p >= 1) {
        l.active = false;
        l.mesh.visible = false;
        continue;
      }
      l.mesh.scale.x = l.mesh.scale.y = l.width * (1 + p * 3);
      (l.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - p;
    }
    void game;
  }
}
