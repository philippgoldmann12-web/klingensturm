import * as THREE from 'three';
import type { Enemy, EnemyHit, EnemyType } from '../enemies';
import type { Game } from '../game';
import { clamp, damp, TAU } from '../math';
import * as sfx from './sfx';

/**
 * Elite-Gegner: normale Gegner mit zusätzlichen Eigenschaften. Man erkennt sie
 * an Größe, Bodenring in der Farbe der Eigenschaft, Namensschild mit
 * Lebensleiste und an einem eigenen Zeichen (Schild, Funkenkugeln …).
 *
 *  Bollwerk      – ein Schild wandert träge mit; von hinten treffen oder
 *                  wuchtig zuschlagen, dann zerspringt er kurz
 *  Glutbringer   – zieht eine Brandspur und explodiert nach dem Tod
 *  Sturmgeladen  – ruft Blitze auf deine Position
 *  Schattenspringer – taucht hinter dir auf und schlägt zu
 *  Wächter       – die Horde um ihn nimmt kaum Schaden; er ist zuerst dran
 *  Blutgier      – heilt sich an dir und an gefallenen Gefährten
 */

export type AffixId = 'bollwerk' | 'glut' | 'sturm' | 'schatten' | 'waechter' | 'blut';

export interface AffixDef {
  id: AffixId;
  name: string;
  color: number;
  css: string;
  icon: string;
  tip: string;
  /** ab dieser Welle */
  from: number;
}

export const AFFIXES: AffixDef[] = [
  { id: 'bollwerk', name: 'Bollwerk', color: 0x8ac8ff, css: '#8ac8ff', icon: 'u-armor', from: 4, tip: 'Sein Schild dreht sich nur träge. Umlaufe ihn – oder zerschmettere den Schild mit einem wuchtigen Angriff.' },
  { id: 'glut', name: 'Glutbringer', color: 0xff6a1a, css: '#ff7a2a', icon: 'm-brand', from: 4, tip: 'Lauf nicht durch seine Spur. Nach dem Tod explodiert er – Abstand!' },
  { id: 'sturm', name: 'Sturmgeladen', color: 0xb98cff, css: '#c49cff', icon: 's-thunder', from: 5, tip: 'Ruft Blitze auf deine Position. Bleib in Bewegung.' },
  { id: 'schatten', name: 'Schattenspringer', color: 0xff4ac0, css: '#ff6ad0', icon: 'm-sprint', from: 7, tip: 'Springt hinter dich. Achte auf den Kreis am Boden.' },
  { id: 'waechter', name: 'Wächter', color: 0x40f0d8, css: '#40f0d8', icon: 'm-wache', from: 8, tip: 'Gegner an seinen Lichtfäden nehmen kaum Schaden. Erledige ihn zuerst.' },
  { id: 'blut', name: 'Blutgier', color: 0xff2a4a, css: '#ff4a62', icon: 'u-lifesteal', from: 6, tip: 'Jeder Treffer und jeder gefallene Gefährte heilt ihn. Lass dich nicht erwischen.' },
];

export function affix(id: AffixId): AffixDef {
  return AFFIXES.find((a) => a.id === id)!;
}

export const ELITE_TYPES: EnemyType[] = ['grunt', 'runner', 'brute', 'shooter'];

const TYPE_NAMES: Partial<Record<EnemyType, string>> = { grunt: 'Ghul', runner: 'Imp', brute: 'Oger', shooter: 'Kultist' };

const ELITE_HP: Partial<Record<EnemyType, number>> = { grunt: 5.5, runner: 6, brute: 3, shooter: 4.5 };

export interface EliteState {
  affixes: AffixId[];
  name: string;
  t: number;
  /** Bollwerk */
  shieldYaw: number;
  shieldDown: number;
  /** Zeitgeber der einzelnen Eigenschaften */
  stormCd: number;
  blinkCd: number;
  blinkT: number;
  blinkTo: THREE.Vector3;
  trailT: number;
  clangT: number;
  lastHp: number;
}

/** je Elite erzeugte Objekte */
interface Visuals {
  ring: THREE.Mesh;
  plate: THREE.Sprite;
  bar: THREE.Sprite;
  barBg: THREE.Sprite;
  shield: THREE.Group | null;
  orbs: THREE.Sprite[];
  tethers: THREE.Mesh[];
}

// ------------------------------------------------------------ geteilte Mittel
let ringGeo: THREE.PlaneGeometry | null = null;
const ringMats = new Map<number, THREE.MeshBasicMaterial>();
let barTex: THREE.CanvasTexture | null = null;
let orbTex: THREE.CanvasTexture | null = null;
let shieldGeo: THREE.BufferGeometry | null = null;
let shieldEdgeGeo: THREE.BufferGeometry | null = null;
let shieldMat: THREE.MeshBasicMaterial | null = null;
let shieldEdgeMat: THREE.MeshBasicMaterial | null = null;
let tetherGeo: THREE.BufferGeometry | null = null;
let tetherMat: THREE.MeshBasicMaterial | null = null;
const plates = new Map<string, { mat: THREE.SpriteMaterial; aspect: number }>();
const spriteMats = new Map<string, THREE.SpriteMaterial>();

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Bodenring mit Runen in der Farbe der Eigenschaft */
function ringMaterial(color: number): THREE.MeshBasicMaterial {
  let m = ringMats.get(color);
  if (m) return m;
  const [c, g] = canvas(256, 256);
  g.translate(128, 128);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  const soft = g.createRadialGradient(0, 0, 40, 0, 0, 124);
  soft.addColorStop(0, 'rgba(255,255,255,0)');
  soft.addColorStop(0.8, 'rgba(255,255,255,0.22)');
  soft.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = soft;
  g.beginPath();
  g.arc(0, 0, 124, 0, TAU);
  g.fill();
  g.fillStyle = '#fff';
  g.lineWidth = 7;
  g.beginPath();
  g.arc(0, 0, 108, 0, TAU);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, 88, 0, TAU);
  g.stroke();
  for (let i = 0; i < 4; i++) {
    g.save();
    g.rotate((i / 4) * TAU);
    g.beginPath();
    g.moveTo(0, -126);
    g.lineTo(13, -106);
    g.lineTo(0, -92);
    g.lineTo(-13, -106);
    g.closePath();
    g.fill();
    g.fillRect(-2, -86, 4, 14);
    g.restore();
  }
  m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  ringMats.set(color, m);
  return m;
}

function plate(name: string, css: string): { mat: THREE.SpriteMaterial; aspect: number } {
  const key = name + css;
  let p = plates.get(key);
  if (p) return p;
  const [c, g] = canvas(512, 72);
  const font = '800 46px Barlow, Segoe UI, sans-serif';
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 11;
  g.strokeStyle = 'rgba(6,4,12,0.9)';
  const size = g.measureText(name).width;
  const squeeze = Math.min(1, 470 / size);
  g.save();
  g.translate(256, 36);
  g.scale(squeeze, 1);
  g.strokeText(name, 0, 0);
  g.fillStyle = css;
  g.fillText(name, 0, 0);
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  p = { mat: new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }), aspect: 512 / 72 };
  plates.set(key, p);
  return p;
}

function barMaterial(color: string): THREE.SpriteMaterial {
  let m = spriteMats.get(color);
  if (m) return m;
  if (!barTex) {
    const [c, g] = canvas(8, 8);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 8, 8);
    barTex = new THREE.CanvasTexture(c);
  }
  m = new THREE.SpriteMaterial({ map: barTex, color: new THREE.Color(color), transparent: true, depthTest: false, depthWrite: false });
  spriteMats.set(color, m);
  return m;
}

function orbMaterial(color: number): THREE.SpriteMaterial {
  const key = `orb${color}`;
  let m = spriteMats.get(key);
  if (m) return m;
  if (!orbTex) {
    const [c, g] = canvas(64, 64);
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    orbTex = new THREE.CanvasTexture(c);
  }
  m = new THREE.SpriteMaterial({ map: orbTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  spriteMats.set(key, m);
  return m;
}

/** Sechseckschild mit hellem Rahmen */
function makeShield(): THREE.Group {
  if (!shieldGeo) {
    const hex = new THREE.Shape();
    const rim = new THREE.Shape();
    const pts: [number, number][] = [
      [0, 1],
      [0.82, 0.55],
      [0.7, -0.35],
      [0, -1],
      [-0.7, -0.35],
      [-0.82, 0.55],
    ];
    pts.forEach(([x, y], i) => (i ? hex.lineTo(x, y) : hex.moveTo(x, y)));
    pts.forEach(([x, y], i) => (i ? rim.lineTo(x * 1.08, y * 1.08) : rim.moveTo(x * 1.08, y * 1.08)));
    const hole = new THREE.Path();
    pts.forEach(([x, y], i) => (i ? hole.lineTo(x * 0.88, y * 0.88) : hole.moveTo(x * 0.88, y * 0.88)));
    rim.holes.push(hole);
    shieldGeo = new THREE.ShapeGeometry(hex);
    shieldEdgeGeo = new THREE.ShapeGeometry(rim);
    shieldMat = new THREE.MeshBasicMaterial({ color: 0x3a80d0, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    shieldEdgeMat = new THREE.MeshBasicMaterial({ color: 0xc8e8ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  }
  const g = new THREE.Group();
  for (const [geo, mat] of [
    [shieldGeo, shieldMat!],
    [shieldEdgeGeo!, shieldEdgeMat!],
  ] as const) {
    const m = new THREE.Mesh(geo, mat);
    m.userData.shared = true;
    m.userData.noGhost = true;
    m.renderOrder = 5;
    g.add(m);
  }
  return g;
}

function makeTether(): THREE.Mesh {
  if (!tetherGeo || !tetherMat) {
    tetherGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    tetherGeo.rotateX(Math.PI / 2);
    tetherGeo.translate(0, 0, 0.5);
    tetherMat = new THREE.MeshBasicMaterial({ color: 0x40f0d8, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  }
  const m = new THREE.Mesh(tetherGeo, tetherMat);
  m.userData.shared = true;
  m.frustumCulled = false;
  m.visible = false;
  return m;
}

/** alle Materialien einmal zeichnen, damit beim ersten Elite nichts ruckelt */
export function warmupElites(): THREE.Object3D {
  const g = new THREE.Group();
  const add = (o: THREE.Object3D) => {
    o.position.y = -80;
    o.traverse((c) => (c.frustumCulled = false));
    g.add(o);
  };
  ringGeo ??= new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  add(new THREE.Mesh(ringGeo, ringMaterial(0xffffff)));
  add(new THREE.Sprite(plate('x', '#ffffff').mat));
  add(new THREE.Sprite(barMaterial('#ffffff')));
  add(new THREE.Sprite(orbMaterial(0xffffff)));
  add(makeShield());
  const t = makeTether();
  t.visible = true;
  add(t);
  return g;
}

export class Elites {
  private live = new Map<Enemy, Visuals>();
  private wardT = 0;
  /** schon vorgestellte Eigenschaften */
  private seen = new Set<AffixId>();

  constructor(private game: Game) {}

  /** Macht aus einem frisch erschienenen Gegner einen Elite (`echo` = beim Koop-Gast, Auftritt kommt schon vom Gastgeber) */
  promote(e: Enemy, ids: AffixId[], echo = false): void {
    const { game } = this;
    const defs = ids.map(affix);
    const main = defs[0];
    const hpMul = (ELITE_HP[e.type] ?? 4) * (1 + (ids.length - 1) * 0.35);
    e.maxHp = Math.round(e.maxHp * hpMul);
    e.hp = e.maxHp;
    e.damage *= 1.3;
    e.xpValue = Math.round(e.xpValue * 4);
    const scale = e.type === 'brute' ? 1.18 : 1.34;
    e.group.scale.setScalar(scale);
    e.radius *= scale;
    e.height *= scale;
    e.mass *= 1.9;
    if (ids.includes('schatten')) e.speed *= 1.1;
    const name = `${defs.map((d) => d.name).join(' · ')}-${TYPE_NAMES[e.type] ?? 'Elite'}`;
    const state: EliteState = {
      affixes: ids,
      name,
      t: 0,
      shieldYaw: e.group.rotation.y,
      shieldDown: 0,
      stormCd: 2.5 + Math.random() * 2,
      blinkCd: 3 + Math.random() * 2,
      blinkT: 0,
      blinkTo: new THREE.Vector3(),
      trailT: 0.6,
      clangT: 0,
      lastHp: e.hp,
    };
    e.elite = state;

    ringGeo ??= new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, ringMaterial(main.color));
    ring.userData.shared = true;
    ring.renderOrder = 2;
    game.scene.add(ring);

    const pl = plate(name, main.css);
    const label = new THREE.Sprite(pl.mat);
    const barBg = new THREE.Sprite(barMaterial('#14101c'));
    const bar = new THREE.Sprite(barMaterial(main.css));
    label.renderOrder = 8;
    barBg.renderOrder = 8;
    bar.renderOrder = 9;
    const h = 0.52;
    label.scale.set(h * pl.aspect, h, 1);
    for (const s of [label, barBg, bar]) {
      s.userData.shared = true;
      game.scene.add(s);
    }

    let shield: THREE.Group | null = null;
    if (ids.includes('bollwerk')) {
      shield = makeShield();
      game.scene.add(shield);
    }
    const orbs: THREE.Sprite[] = [];
    if (ids.includes('sturm')) {
      for (let i = 0; i < 3; i++) {
        const s = new THREE.Sprite(orbMaterial(main.id === 'sturm' ? main.color : 0xb98cff));
        s.userData.shared = true;
        s.scale.setScalar(0.55);
        game.scene.add(s);
        orbs.push(s);
      }
    }
    const tethers: THREE.Mesh[] = [];
    if (ids.includes('waechter')) {
      for (let i = 0; i < 8; i++) {
        const t = makeTether();
        game.scene.add(t);
        tethers.push(t);
      }
    }
    const vis: Visuals = { ring, plate: label, bar, barBg, shield, orbs, tethers };
    // werden beim Entsorgen des Gegners mit entfernt und beim Tod ausgeblendet
    e.extras.push(ring, label, barBg, bar, ...orbs, ...tethers);
    if (shield) e.extras.push(shield);
    this.live.set(e, vis);

    if (!echo) {
      sfx.eliteHorn(game.audio);
      game.effects.beam(e.pos, main.color, 0.8, 9, 0.9);
      game.effects.ring(e.pos, main.color, 0.4, 4, 0.7, 1);
    }
    for (const d of defs) {
      if (this.seen.has(d.id)) continue;
      this.seen.add(d.id);
      game.ui.enemyIntro(`Elite: ${d.name}`, d.tip, d.icon, d.css);
    }
  }

  has(e: Enemy, id: AffixId): boolean {
    return !!e.elite?.affixes.includes(id);
  }

  update(dt: number): void {
    const { game } = this;
    this.wardT -= dt;
    const rescan = this.wardT <= 0;
    if (rescan) {
      this.wardT = 0.15;
      for (const o of game.enemies.list) o.wardedBy = null;
    }
    for (const [e, vis] of this.live) {
      if (e.dead || !game.enemies.list.includes(e)) {
        this.live.delete(e);
        for (const t of vis.tethers) t.visible = false;
        continue;
      }
      this.updateElite(e, e.elite!, vis, dt, rescan);
    }
  }

  private updateElite(e: Enemy, s: EliteState, vis: Visuals, dt: number, rescan: boolean): void {
    const { game } = this;
    const hz = game.bosses.hazards;
    const hero = game.coop ? game.coop.targetOf(e) : game.player;
    const p = hero.pos;
    const dist = Math.hypot(p.x - e.pos.x, p.z - e.pos.z);
    const active = e.spawnT > 0.5 && e.stunT <= 0 && !hero.dead && !game.puppets;
    s.t += dt;
    const visible = e.spawnT > 0.25;
    const main = affix(s.affixes[0]);

    // Ring am Boden, Schild über dem Kopf
    const ground = game.world.heightAt(e.pos.x, e.pos.z);
    vis.ring.position.set(e.pos.x, ground + 0.12, e.pos.z);
    vis.ring.rotation.y = s.t * 1.1;
    vis.ring.scale.setScalar(e.radius * 3.6 * (1 + Math.sin(s.t * 4) * 0.04));
    const top = e.pos.y + e.height + 0.42;
    vis.plate.position.set(e.pos.x, top + 0.36, e.pos.z);
    vis.barBg.position.set(e.pos.x, top, e.pos.z);
    vis.bar.position.set(e.pos.x, top, e.pos.z);
    const frac = clamp(e.hp / e.maxHp, 0, 1);
    vis.barBg.scale.set(2.0, 0.17, 1);
    vis.bar.scale.set(Math.max(0.001, 1.92 * frac), 0.11, 1);
    // links bündig schrumpfen (Sprites drehen sich zur Kamera)
    vis.bar.center.set(frac > 0.001 ? 0.5 / frac : 0.5, 0.5);
    const near = visible && (dist < 34 || Math.hypot(game.player.pos.x - e.pos.x, game.player.pos.z - e.pos.z) < 34);
    vis.plate.visible = vis.barBg.visible = vis.bar.visible = near;
    vis.ring.visible = visible;

    // Funken in Eigenfarbe, damit sie auch in der Horde auffallen
    if (visible && Math.random() < dt * 9) game.effects.embers(_v.set(e.pos.x, e.pos.y + e.height * 0.35, e.pos.z), affix(s.affixes[Math.floor(Math.random() * s.affixes.length)]).color, 1, e.radius, 1.8);
    e.baseGlow.setHex(main.color).multiplyScalar(0.07 + Math.sin(s.t * 5) * 0.025);

    for (const id of s.affixes) {
      switch (id) {
        case 'bollwerk': {
          s.clangT -= dt;
          s.shieldDown = Math.max(0, s.shieldDown - dt);
          const want = Math.atan2(p.x - e.pos.x, p.z - e.pos.z);
          const diff = Math.atan2(Math.sin(want - s.shieldYaw), Math.cos(want - s.shieldYaw));
          if (active) s.shieldYaw += clamp(diff, -1.35 * dt, 1.35 * dt);
          const sh = vis.shield!;
          const r = e.radius + 0.55;
          sh.position.set(e.pos.x + Math.sin(s.shieldYaw) * r, e.pos.y + e.height * 0.5, e.pos.z + Math.cos(s.shieldYaw) * r);
          sh.rotation.y = s.shieldYaw;
          const size = e.radius * 1.35 * (s.clangT > 0 ? 1.12 : 1);
          sh.scale.set(size, size * 1.15, 1);
          sh.visible = visible && s.shieldDown <= 0;
          break;
        }
        case 'glut': {
          s.trailT -= dt;
          if (active && s.trailT <= 0) {
            s.trailT = 0.55;
            const last = e.mem.lastPool as THREE.Vector3 | undefined;
            if (!last || last.distanceTo(e.pos) > 1.1) {
              (e.mem.lastPool ??= new THREE.Vector3()).copy(e.pos);
              hz.pool({ owner: null, x: e.pos.x, z: e.pos.z, r: 1.15, life: 3.6, damage: e.damage * 0.45, color: 0xff6a1a });
            }
          }
          break;
        }
        case 'sturm': {
          for (let i = 0; i < vis.orbs.length; i++) {
            const a = s.t * 2.6 + (i / vis.orbs.length) * TAU;
            vis.orbs[i].position.set(e.pos.x + Math.cos(a) * (e.radius + 0.5), e.pos.y + e.height * 0.6 + Math.sin(a * 2) * 0.25, e.pos.z + Math.sin(a) * (e.radius + 0.5));
            vis.orbs[i].scale.setScalar(0.45 + Math.random() * 0.2);
            vis.orbs[i].visible = visible;
          }
          if (!active || dist > 28) break;
          s.stormCd -= dt;
          if (s.stormCd <= 0) {
            s.stormCd = 4.2 + Math.random() * 1.5;
            const x = p.x + hero.vel.x * 0.25;
            const z = p.z + hero.vel.z * 0.25;
            const y = game.world.heightAt(x, z);
            game.bosses.loud(() => game.effects.glint(e.pos.x, e.pos.y + e.height, e.pos.z, 0xd0a0ff, 3, 0.5), e.pos);
            hz.circle({
              owner: null,
              x,
              z,
              r: 2.5,
              delay: 1.0,
              color: 0x9a6aff,
              damage: e.damage * 1.1,
              onImpact: (g) => {
                g.effects.bolt(_v.set(x, y + 18, z), _w.set(x, y + 0.2, z), 0xc49cff, 0.22, 0.28);
                g.effects.decals.add('scorch', x, z, 3.2, { color: 0x0a0414, opacity: 0.7, life: 6 });
                g.audio.thunder();
                g.shake(0.2);
              },
            });
          }
          break;
        }
        case 'schatten': {
          if (!active) break;
          if (s.blinkT > 0) {
            s.blinkT -= dt;
            if (s.blinkT <= 0) game.bosses.loud(() => this.arrive(e, s, p), s.blinkTo);
            break;
          }
          s.blinkCd -= dt;
          if (s.blinkCd <= 0 && dist > 3 && dist < 26 && e.action === 'none') {
            s.blinkCd = 5 + Math.random() * 1.5;
            s.blinkT = 0.75;
            // hinter den Spieler (aus Sicht seiner Blickrichtung)
            const yaw = hero.yaw + Math.PI + (Math.random() - 0.5) * 0.8;
            const back = e.type === 'shooter' ? 9 : 1.7;
            s.blinkTo.set(p.x + Math.sin(yaw) * back, 0, p.z + Math.cos(yaw) * back);
            game.world.resolve(s.blinkTo, e.radius);
            s.blinkTo.y = game.world.heightAt(s.blinkTo.x, s.blinkTo.z);
            const to = s.blinkTo;
            hz.circle({ owner: e, x: to.x, z: to.z, r: 2.3, delay: 0.75, color: 0xff4ac0, damage: e.type === 'shooter' ? 0 : e.damage });
            game.bosses.loud(() => {
              sfx.blink(game.audio);
              game.effects.burst(_v.set(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z), 0xff6ad0, 18, 5, { up: 0.6, life: 0.45, size: 0.16 });
            }, e.pos);
          }
          break;
        }
        case 'waechter': {
          if (rescan) {
            let n = 0;
            for (const o of game.enemies.list) {
              if (n >= vis.tethers.length) break;
              if (o === e || o.gone || o.elite || o.type === 'boss' || o.dormant) continue;
              if (Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z) > 9) continue;
              o.wardedBy = e;
              vis.tethers[n].userData.to = o;
              n++;
            }
            for (let i = n; i < vis.tethers.length; i++) vis.tethers[i].userData.to = null;
          }
          for (const t of vis.tethers) {
            const o = t.userData.to as Enemy | null;
            t.visible = !!o && !o.dead && visible;
            if (!t.visible) continue;
            _v.set(e.pos.x, e.pos.y + e.height * 0.75, e.pos.z);
            _w.set(o!.pos.x, o!.pos.y + o!.height * 0.55, o!.pos.z);
            t.position.copy(_v);
            t.lookAt(_w);
            const w = 0.028 + Math.sin(s.t * 9 + t.id) * 0.009;
            t.scale.set(w, w, _v.distanceTo(_w));
          }
          break;
        }
        case 'blut': {
          const size = (e.type === 'brute' ? 1.18 : 1.34) * (1 + Math.min(0.22, (e.mem.fed ?? 0) * 0.04));
          e.group.scale.setScalar(damp(e.group.scale.x, size, 4, dt));
          break;
        }
      }
    }
  }

  /** Schattenspringer taucht auf und holt sofort aus */
  private arrive(e: Enemy, s: EliteState, p: THREE.Vector3): void {
    const { game } = this;
    game.effects.burst(_v.set(s.blinkTo.x, s.blinkTo.y + e.height * 0.5, s.blinkTo.z), 0xff6ad0, 22, 6, { up: 0.8, life: 0.5, size: 0.16 });
    e.pos.x = s.blinkTo.x;
    e.pos.z = s.blinkTo.z;
    e.groundY = s.blinkTo.y;
    e.group.position.copy(s.blinkTo);
    e.strikeT = 0.24;
    e.attackCdT = 0.55;
    e.action = 'none';
    game.effects.slash(e.pos, Math.atan2(p.x - e.pos.x, p.z - e.pos.z), 2.8, 0xff4ac0, 0, 0.3, 0.9);
    sfx.blink(game.audio);
  }

  /** Schadensänderung durch Eigenschaften */
  modifyDamage(e: Enemy, amount: number, dirX: number, dirZ: number, hit: EnemyHit, source: string): number {
    const { game } = this;
    const warden = e.wardedBy;
    if (warden && !warden.dead) {
      if (source !== 'dot' && Math.random() < 0.3) game.effects.glint(e.pos.x, e.pos.y + e.height * 0.7, e.pos.z, 0x40f0d8, 1.3, 0.15);
      amount *= 0.3;
    }
    const s = e.elite;
    if (s && s.affixes.includes('bollwerk') && s.shieldDown <= 0 && source !== 'dot' && source !== 'super') {
      // der Schlag läuft dem Schild entgegen
      const facing = dirX * Math.sin(s.shieldYaw) + dirZ * Math.cos(s.shieldYaw);
      if (facing < -0.35) {
        if (hit.heavy) {
          s.shieldDown = 5;
          sfx.crash(game.audio);
          _v.set(e.pos.x + Math.sin(s.shieldYaw) * (e.radius + 0.5), e.pos.y + e.height * 0.55, e.pos.z + Math.cos(s.shieldYaw) * (e.radius + 0.5));
          game.effects.burst(_v, 0xc8e8ff, 30, 9, { up: 0.6, life: 0.6, size: 0.18 });
          _w.set(e.pos.x, e.pos.y + e.height + 0.4, e.pos.z);
          game.ui.spawnDamageText(_w, 'Schild zerbrochen!', 'crit');
          return amount;
        }
        if (s.clangT <= 0) {
          s.clangT = 0.16;
          sfx.clang(game.audio);
          _v.set(e.pos.x - dirX * (e.radius + 0.55), e.pos.y + e.height * 0.55, e.pos.z - dirZ * (e.radius + 0.55));
          game.effects.sparks(_v, -dirX, 0.5, -dirZ, 0xc8e8ff, 12, 9, 0.7);
          game.effects.glint(_v.x, _v.y, _v.z, 0xc8e8ff, 1.8, 0.14);
        }
        amount *= 0.12;
      }
    }
    return amount;
  }

  /** Ein Gegner fällt: Blutgierige fressen, Glutbringer zünden */
  onKill(e: Enemy): void {
    const { game } = this;
    // das macht der Gastgeber für alle
    if (game.puppets) return;
    game.bosses.loud(() => this.lastBreath(e), e.pos);
  }

  private lastBreath(e: Enemy): void {
    const { game } = this;
    for (const o of this.live.keys()) {
      if (o === e || o.dead || !this.has(o, 'blut')) continue;
      if (Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z) > 11) continue;
      this.feed(o, 0.06, e);
    }
    if (this.has(e, 'glut')) {
      const x = e.pos.x;
      const z = e.pos.z;
      const y = game.world.heightAt(x, z);
      const dmg = e.damage * 1.4;
      const splash = e.maxHp * 0.4;
      game.audio.tickBeep(0.5);
      game.bosses.hazards.circle({
        owner: null,
        x,
        z,
        r: 4,
        delay: 1.1,
        color: 0xff6a1a,
        damage: dmg,
        onImpact: (g) => {
          _v.set(x, y, z);
          g.effects.explosion(_v, 4, 0xff6a1a, 'fire');
          g.audio.explosion(1.1);
          g.shake(0.45);
          for (const o of [...g.enemies.list]) {
            if (o.gone || o.type === 'boss') continue;
            const d = Math.hypot(o.pos.x - x, o.pos.z - z);
            if (d > 4 + o.radius) continue;
            g.damageEnemy(o, splash, false, (o.pos.x - x) / (d || 1), (o.pos.z - z) / (d || 1), 12, 'bow', { kind: 'blunt', color: 0xff8a2a, launch: 6, heavy: true });
          }
        },
      });
    }
  }

  private feed(e: Enemy, part: number, from: Enemy | null): void {
    const { game } = this;
    const gain = e.maxHp * part;
    e.mem.fed = ((e.mem.fed as number) ?? 0) + 1;
    if (from) {
      for (let i = 0; i < 7; i++) {
        const k = i / 7;
        game.effects.glow(from.pos.x + (e.pos.x - from.pos.x) * k, from.pos.y + 1 + Math.sin(k * Math.PI), from.pos.z + (e.pos.z - from.pos.z) * k, 0xff2a4a, 0.3, 0.25 + k * 0.25, 2.4, 0.4);
      }
    }
    if (e.hp >= e.maxHp) return;
    const before = e.hp;
    e.hp = Math.min(e.maxHp, e.hp + gain);
    _v.set(e.pos.x, e.pos.y + e.height + 0.3, e.pos.z);
    game.ui.spawnDamageText(_v, `+${Math.round(e.hp - before)}`, 'heal');
  }

  onPlayerHurt(attacker: Enemy | undefined): void {
    if (!attacker || attacker.dead || !this.has(attacker, 'blut')) return;
    this.feed(attacker, 0.18, null);
    this.game.effects.burst(_v.set(attacker.pos.x, attacker.pos.y + attacker.height * 0.6, attacker.pos.z), 0xff2a4a, 20, 5, { up: 1, life: 0.6, size: 0.15 });
  }

  /** Extrabeute zusätzlich zum normalen Gegner-Loot */
  dropLoot(e: Enemy, mult: number): void {
    const { game } = this;
    const drop = (id: Parameters<typeof game.pickups.spawnLoot>[1], amount: number) => {
      const n = amount * mult;
      const whole = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
      if (whole > 0) game.pickups.spawnLoot(e.pos, id, whole);
    };
    const extra = e.elite!.affixes.length;
    drop('stahl', 4 * extra);
    drop('glas', 1.5 * extra);
    const crystals = ['glut', 'frost', 'sturm'] as const;
    const woods = ['eisen', 'mond', 'blut'] as const;
    if (Math.random() < 0.45 * extra) drop(crystals[Math.floor(Math.random() * 3)], 2);
    if (Math.random() < 0.25 * extra) drop(woods[Math.floor(Math.random() * 3)], 2);
    if (Math.random() < 0.4) game.pickups.spawnOrb(e.pos, 'heal', 0.15);
  }

  clear(): void {
    this.live.clear();
  }

  get count(): number {
    return this.live.size;
  }
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
