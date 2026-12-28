import * as THREE from 'three';
import type { Enemy } from './enemies';
import type { Game } from './game';
import type { HeroId } from './heroes';
import { clamp } from './math';
import type { Ribbon } from './vfx/ribbon';
import { runeDisc } from './vfx/magic';

/**
 * Die Mechaniken der neuen Helden: Ressource, R-Fähigkeit, Passiv und Sprint.
 * Der Stahlritter hat keine – für ihn läuft das Spiel unverändert.
 */

export type DamageSource = 'sword' | 'bow' | 'dot' | 'super';

export interface HeroHud {
  /** Balken 0..1 (null = keiner) */
  bar: number | null;
  /** Markierung auf dem Balken: ab hier wirkt etwas */
  mark: number;
  /** Ladungen [voll, gesamt, Ladefortschritt der nächsten] */
  pips: [number, number, number] | null;
  text: string;
  /** R würde jetzt etwas tun */
  ready: boolean;
  /** Ausnahmezustand: pulsieren */
  hot: boolean;
}

export abstract class HeroKit {
  constructor(protected game: Game) {}

  /** Neue Runde oder Rundenende: alles aus der Arena räumen */
  abstract reset(): void;
  abstract update(dt: number): void;
  /** Taste R */
  abstract ability(): void;
  abstract hud(): HeroHud;

  onDash(_perfect: boolean): void {}
  onDashRefund(): void {}
  absorb(dmg: number): number {
    return dmg;
  }
  damageMult(_e: Enemy, _source: DamageSource): number {
    return 1;
  }
  onHit(_e: Enemy, _crit: boolean, _source: DamageSource): void {}
  onKill(_e: Enemy): void {}
  /** Abbild eines Mitspielers: seinen gemeldeten Stand übernehmen */
  mirror(_g: { power: number; boost: boolean; charges: number }): void {}

  protected get p() {
    return this.game.player;
  }

  /** Maß für die Fähigkeiten: wächst mit Waffenschaden und Stufe */
  protected power(): number {
    const s = this.p.stats;
    return ((s.swordDamage + s.bowDamage) / 60) * (1 + 0.06 * (this.p.level - 1));
  }

  protected chest(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.p.pos.x, this.p.pos.y + 1.25, this.p.pos.z);
  }
}

/** Abstand eines Punktes zur Strecke a–b in der Ebene */
function segDist(px: number, pz: number, a: THREE.Vector3, b: THREE.Vector3): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const t = clamp(((px - a.x) * abx + (pz - a.z) * abz) / (abx * abx + abz * abz || 1e-4), 0, 1);
  return Math.hypot(a.x + abx * t - px, a.z + abz * t - pz);
}

// ================================================================ Nachtschleicher
const MARK_MAX = 6;
const MARK_MAX_BOSS = 14;
const MARK_TIME = 7;
const CHARGES = 3;

let markTextures: THREE.CanvasTexture[] | null = null;

function markTexture(n: number): THREE.CanvasTexture {
  markTextures ??= [];
  let tex = markTextures[n];
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  const show = Math.min(n, 6);
  const full = n >= 3;
  for (let i = 0; i < show; i++) {
    const x = 128 + (i - (show - 1) / 2) * 30;
    g.save();
    g.translate(x, 32);
    g.shadowColor = full ? '#ff4fd0' : '#a86bff';
    g.shadowBlur = 12;
    g.fillStyle = full ? '#ffc4f1' : '#d9b8ff';
    g.strokeStyle = '#1a0630';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(0, -20);
    g.quadraticCurveTo(3, -3, 11, 0);
    g.quadraticCurveTo(3, 3, 0, 20);
    g.quadraticCurveTo(-3, 3, -11, 0);
    g.quadraticCurveTo(-3, -3, 0, -20);
    g.stroke();
    g.fill();
    g.restore();
  }
  if (n > 6) {
    g.font = '800 30px Barlow, sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.lineWidth = 6;
    g.strokeStyle = '#1a0630';
    g.strokeText(String(n), 222, 34);
    g.fillStyle = '#fff';
    g.fillText(String(n), 222, 34);
  }
  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  markTextures[n] = tex;
  return tex;
}

function markSprite(): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTexture(1), transparent: true, depthWrite: false, depthTest: false }));
  s.renderOrder = 9;
  s.scale.set(2.1, 0.52, 1);
  return s;
}

interface Mark {
  e: Enemy;
  n: number;
  t: number;
  sprite: THREE.Sprite;
  pop: number;
}

class ShadowKit extends HeroKit {
  private charges = CHARGES;
  private rechargeT = 0;
  private marks = new Map<number, Mark>();
  private free: THREE.Sprite[] = [];
  private cut = new Set<number>();
  private last = new THREE.Vector3();
  private ribbon: Ribbon | null = null;
  private dashing = false;
  private harvest: { m: Mark; t: number }[] = [];
  private harvestHits = 0;
  private t = 0;

  private get cooldown(): number {
    return this.p.stats.dashCooldown * (this.p.has('sprint') ? 0.6 : 1);
  }

  reset(): void {
    for (const m of this.marks.values()) this.release(m.sprite);
    this.marks.clear();
    this.harvest = [];
    this.charges = CHARGES;
    this.rechargeT = 0;
    this.dashing = false;
    this.ribbon?.end();
    this.ribbon = null;
  }

  private release(s: THREE.Sprite): void {
    s.visible = false;
    this.free.push(s);
  }

  private mark(e: Enemy, n: number): void {
    if (e.gone) return;
    let m = this.marks.get(e.id);
    if (!m) {
      let sprite = this.free.pop();
      if (!sprite) {
        sprite = markSprite();
        this.game.scene.add(sprite);
      }
      sprite.visible = true;
      m = { e, n: 0, t: 0, sprite, pop: 0 };
      this.marks.set(e.id, m);
    }
    const max = e.type === 'boss' ? MARK_MAX_BOSS : MARK_MAX;
    if (m.n < max) m.pop = 1;
    m.n = Math.min(max, m.n + n);
    m.t = MARK_TIME;
    (m.sprite.material as THREE.SpriteMaterial).map = markTexture(m.n);
  }

  override onDash(perfect: boolean): void {
    const p = this.p;
    this.charges = Math.max(0, this.charges - 1);
    if (perfect) this.rechargeT += this.cooldown * 0.65;
    p.dashCdT = this.charges > 0 ? 0.16 : Math.max(0.16, this.cooldown - this.rechargeT);
    this.cut.clear();
    this.last.copy(p.pos);
    this.dashing = true;
    this.ribbon?.end();
    this.ribbon = this.game.effects.ribbons.follow({ color: 0xc77dff, width: 0.55, life: 0.34, boost: 1.9, hot: 0.55 });
    this.ribbon.push(p.pos.x, p.pos.y + 1, p.pos.z);
  }

  override onDashRefund(): void {
    this.charges = Math.min(CHARGES, this.charges + 1);
  }

  override mirror(g: { charges: number }): void {
    this.charges = g.charges;
  }

  override damageMult(e: Enemy): number {
    return (this.marks.get(e.id)?.n ?? 0) >= 3 ? 1.15 : 1;
  }

  override onHit(e: Enemy, crit: boolean, source: DamageSource): void {
    if (crit && source !== 'dot' && source !== 'super') this.mark(e, 1);
  }

  override onKill(e: Enemy): void {
    const m = this.marks.get(e.id);
    if (!m) return;
    this.release(m.sprite);
    this.marks.delete(e.id);
  }

  private dashCuts(): void {
    const p = this.p;
    const game = this.game;
    this.ribbon?.push(p.pos.x, p.pos.y + 1, p.pos.z);
    const dmg = 17 * this.power();
    for (const e of game.enemies.list) {
      if (e.gone || this.cut.has(e.id)) continue;
      if (segDist(e.pos.x, e.pos.z, this.last, p.pos) - e.radius > 1.35) continue;
      this.cut.add(e.id);
      const side = (e.pos.x - p.pos.x) * p.dashDir.z - (e.pos.z - p.pos.z) * p.dashDir.x > 0 ? 1 : -1;
      this.mark(e, 2);
      game.effects.shapes.streak(new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z), Math.atan2(p.dashDir.x, p.dashDir.z) + 1.25 * side, -1.5, 1.5, 0.34, { color: 0xe4a8ff, dur: 0.22, boost: 2.2 });
      game.damageEnemy(e, dmg, false, p.dashDir.z * side, -p.dashDir.x * side, 2.5, 'sword', { kind: 'slash', color: 0xc77dff, swipe: side, power: 0.9 });
      game.audio.swordHit(false, 'slash');
    }
    this.last.copy(p.pos);
  }

  ability(): void {
    const p = this.p;
    if (this.harvest.length) return;
    const list = [...this.marks.values()].filter((m) => !m.e.gone && m.e.pos.distanceTo(p.pos) < 34);
    if (!list.length) {
      this.game.audio.uiClick();
      this.game.ui.banner('KEINE MALE', 'Sprinte durch Gegner, um sie zu zeichnen');
      return;
    }
    list.sort((a, b) => a.e.pos.distanceToSquared(p.pos) - b.e.pos.distanceToSquared(p.pos));
    this.harvest = list.map((m, i) => ({ m, t: 0.14 + Math.min(0.5, i * 0.028) }));
    this.harvestHits = list.length;
    this.game.slowMo(0.85, 0.3);
    p.invuln = Math.max(p.invuln, 0.7);
    this.game.audio.perfectDodge();
    this.game.effects.ring(p.pos, 0xff6ad5, 6, 0.4, 0.3, 0.9, true);
    this.game.effects.ring(p.pos, 0xc77dff, 0.5, 9, 0.6, 0.8, true);
    this.game.screenFlash(0x8a3cff, 0.18);
    this.game.punch(-3);
  }

  private reap(dt: number): void {
    const game = this.game;
    const p = this.p;
    const chest = this.chest();
    let fired = 0;
    for (const h of this.harvest) {
      h.t -= dt;
      if (h.t > 0) continue;
      const { m } = h;
      const e = m.e;
      if (e.gone) continue;
      const at = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z);
      const dx = at.x - p.pos.x;
      const dz = at.z - p.pos.z;
      const l = Math.hypot(dx, dz) || 1;
      const yaw = Math.atan2(dx, dz);
      const n = m.n;
      // gekreuzter Schnitt und ein Faden zurück zur Klinge
      game.effects.shapes.streak(at, yaw + 1.2, -1.9 - n * 0.08, 1.9 + n * 0.08, 0.24 + n * 0.035, { color: 0xffc4f1, dur: 0.28, boost: 2.6, roll: 0.7 });
      game.effects.shapes.streak(at, yaw - 1.2, -1.6 - n * 0.08, 1.6 + n * 0.08, 0.2 + n * 0.03, { color: 0xc77dff, dur: 0.24, boost: 2.4, roll: -0.7 });
      if (fired < 14) game.effects.bolt(chest, at, 0xc77dff, 0.028, 0.2);
      this.onKill(e);
      game.damageEnemy(e, n * 17 * this.power(), n >= 6, dx / l, dz / l, 3 + n * 0.8, 'super', { kind: 'slash', color: 0xff6ad5, power: Math.min(1.5, 0.8 + n * 0.1), heavy: n >= 3 });
      if (e.dead) this.charges = Math.min(CHARGES, this.charges + 1);
      fired++;
    }
    if (fired) {
      game.audio.swordHit(true, 'slash');
      game.shake(0.2 + fired * 0.04);
    }
    this.harvest = this.harvest.filter((h) => h.t > 0);
    if (!this.harvest.length && this.harvestHits >= 8) game.ui.banner('REICHE ERNTE', `${this.harvestHits} Ziele auf einen Schlag`);
  }

  update(dt: number): void {
    const p = this.p;
    this.t += dt;
    if (this.charges < CHARGES) {
      this.rechargeT += dt;
      while (this.rechargeT >= this.cooldown && this.charges < CHARGES) {
        this.rechargeT -= this.cooldown;
        this.charges++;
        if (p.dashCdT > 0.16) p.dashCdT = 0;
      }
    }
    if (this.charges >= CHARGES) this.rechargeT = 0;
    if (this.charges === 0) p.dashCdT = Math.max(p.dashCdT, this.cooldown - this.rechargeT);
    else if (p.dashCdT > 0.16) p.dashCdT = 0;

    if (this.dashing) {
      this.dashCuts();
      if (p.dashT <= 0) {
        this.dashing = false;
        this.ribbon?.end();
        this.ribbon = null;
      }
    }
    if (this.harvest.length) this.reap(dt);

    for (const [id, m] of this.marks) {
      m.t -= dt;
      if (m.t <= 0 || m.e.gone) {
        this.release(m.sprite);
        this.marks.delete(id);
        continue;
      }
      m.pop = Math.max(0, m.pop - dt * 5);
      const k = 1 + m.pop * 0.45;
      m.sprite.position.set(m.e.pos.x, m.e.pos.y + m.e.height + 0.62 + Math.sin(this.t * 4 + id) * 0.05, m.e.pos.z);
      m.sprite.scale.set(2.1 * k, 0.52 * k, 1);
      (m.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, m.t / 1.5);
    }
    p.heroGauge.charges = this.charges;
    p.heroGauge.power = this.charges / CHARGES;
  }

  hud(): HeroHud {
    let targets = 0;
    let total = 0;
    for (const m of this.marks.values()) {
      targets++;
      total += m.n;
    }
    return {
      bar: null,
      mark: 0,
      pips: [this.charges, CHARGES, this.charges < CHARGES ? this.rechargeT / this.cooldown : 0],
      text: targets ? `${total} Male auf ${targets} ${targets === 1 ? 'Ziel' : 'Zielen'}` : 'Sprinte durch Gegner',
      ready: targets > 0,
      hot: total >= 12,
    };
  }
}

// ================================================================ Glutkoloss
const VENT_MIN = 25;
const MELTDOWN = 6;

class ColossusKit extends HeroKit {
  private heat = 0;
  private idle = 0;
  private melt = 0;
  private burnout = 0;
  private frameGain = 0;
  private auraT = 0;
  private rammed = new Set<number>();
  private ramming = false;
  private walked = 0;
  private aura: THREE.Mesh | null = null;
  private t = 0;

  reset(): void {
    this.heat = this.idle = this.melt = this.burnout = this.walked = 0;
    this.ramming = false;
    if (this.aura) this.aura.visible = false;
  }

  private gain(x: number, capped = true): void {
    if (this.melt > 0 || this.burnout > 0 || this.p.dead) return;
    const add = capped ? Math.min(x, Math.max(0, 8 - this.frameGain)) : x;
    if (capped) this.frameGain += add;
    this.heat = Math.min(100, this.heat + add);
    this.idle = 0;
    if (this.heat >= 100) this.meltdown();
  }

  private meltdown(): void {
    const game = this.game;
    const p = this.p;
    this.melt = MELTDOWN;
    game.ui.banner('KERNSCHMELZE', 'Doppelter Schaden – R für die Supernova');
    game.audio.roar();
    game.audio.explosion(0.8);
    game.effects.explosion(p.pos, 4.5, 0xff6a14, 'fire');
    this.blast(4.5, p.meleeDamage * 0.8, 8, 0.6);
    game.shake(0.8);
    game.screenFlash(0xff7a22, 0.3);
    game.punch(-3);
  }

  /** Druckwelle um den Koloss */
  private blast(radius: number, dmg: number, knock: number, stun: number): number {
    const game = this.game;
    const p = this.p;
    let n = 0;
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      const dx = e.pos.x - p.pos.x;
      const dz = e.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d - e.radius > radius) continue;
      const l = d || 1;
      e.applyStun(stun);
      e.applyBurn(dmg * 0.08, 3);
      game.damageEnemy(e, dmg, false, dx / l, dz / l, knock, 'super', { kind: 'blunt', color: 0xff8a2a, power: 1.3, heavy: true, launch: 5 });
      n++;
    }
    return n;
  }

  ability(): void {
    const game = this.game;
    const p = this.p;
    const nova = this.melt > 0;
    if (!nova && this.heat < VENT_MIN) {
      game.audio.uiClick();
      game.ui.banner('ZU KALT', `Ablassen braucht mindestens ${VENT_MIN} Hitze`);
      return;
    }
    const h = nova ? 1 : this.heat / 100;
    const radius = nova ? 10.5 : 4 + 4.5 * h;
    const dmg = p.meleeDamage * (nova ? 9 : 1.6 + 4.4 * h * h);
    this.heat = 0;
    this.melt = 0;
    this.idle = 3;
    p.invuln = Math.max(p.invuln, 0.8);
    this.blast(radius, dmg, 8 + 12 * h, 0.4 + h);
    p.heal(p.stats.maxHp * (nova ? 0.35 : 0.22 * h));
    game.effects.explosion(p.pos, radius, 0xff6a14, 'fire');
    game.effects.ring(p.pos, 0xffd25a, 0.6, radius * 1.15, 0.45, 1, true);
    game.effects.embers(p.pos, 0xffb040, Math.round(20 + h * 50), radius * 0.6, 4);
    game.effects.decals.add('crack', p.pos.x, p.pos.z, radius * 1.8, { color: 0xff6a1a, glow: true, boost: 2.2, opacity: 0.9, life: 2.6 });
    if (nova) {
      game.effects.beam(p.pos, 0xff8a2a, 2.2, 16, 1);
      game.effects.ring(p.pos, 0xffffff, 1, radius * 1.3, 0.7, 0.9, true);
      game.ui.banner('SUPERNOVA');
      game.slowMo(1.2, 0.25);
    }
    game.audio.explosion(0.9 + h * 0.6);
    game.shake(0.6 + h * 0.5);
    game.screenFlash(0xffa040, 0.15 + h * 0.3);
    game.punch(-2 - h * 4);
  }

  override mirror(g: { power: number; boost: boolean }): void {
    if (g.boost && this.melt <= 0) this.meltdown();
    else if (!g.boost) this.melt = 0;
    this.heat = g.power * 100;
    this.idle = 0;
  }

  override onDash(_perfect: boolean): void {
    const game = this.game;
    this.p.dashT = 0.32;
    this.p.invuln = Math.max(this.p.invuln, 0.45);
    this.rammed.clear();
    this.ramming = true;
    game.shake(0.3);
    game.audio.thud(0.9);
    game.effects.dust(this.p.pos, 12, 1.2, 0x8a6a50, 1.3, 0.5);
  }

  override absorb(dmg: number): number {
    this.gain(dmg * 0.8, false);
    return dmg;
  }

  override damageMult(): number {
    return this.melt > 0 ? 2 : 1 + 0.6 * (this.heat / 100);
  }

  override onHit(_e: Enemy, _crit: boolean, source: DamageSource): void {
    if (source === 'sword') this.gain(2.4);
    else if (source === 'bow') this.gain(1.4);
  }

  private ramHits(): void {
    const game = this.game;
    const p = this.p;
    for (const e of game.enemies.list) {
      if (e.gone || this.rammed.has(e.id)) continue;
      const dx = e.pos.x - p.pos.x;
      const dz = e.pos.z - p.pos.z;
      if (Math.hypot(dx, dz) - e.radius > 1.7) continue;
      this.rammed.add(e.id);
      const side = dx * p.dashDir.z - dz * p.dashDir.x > 0 ? 1 : -1;
      const nx = p.dashDir.x * 0.6 + p.dashDir.z * side * 0.8;
      const nz = p.dashDir.z * 0.6 - p.dashDir.x * side * 0.8;
      e.applyStun(0.5);
      game.damageEnemy(e, p.meleeDamage * 1.2, false, nx, nz, 13 * p.stats.knockback, 'sword', { kind: 'blunt', color: 0xff8a2a, power: 1.4, heavy: true, launch: 7 });
      this.gain(3);
      game.audio.swordHit(true, 'blunt');
      game.shake(0.25);
    }
    game.effects.embers(p.pos, 0xff7a22, 2, 0.8, 1.6);
  }

  update(dt: number): void {
    const p = this.p;
    const game = this.game;
    this.t += dt;
    this.idle += dt;
    if (this.melt > 0) {
      this.melt -= dt;
      this.heat = 100;
      p.hp = Math.max(1, p.hp - p.stats.maxHp * 0.03 * dt);
      if (Math.random() < dt * 22) game.effects.embers(p.pos, 0xffb040, 2, 1.1, 3.4);
      if (this.melt <= 0) {
        // nicht abgelassen: der Ofen ist ausgebrannt
        this.heat = 20;
        this.burnout = 2.5;
        game.ui.banner('AUSGEGLÜHT', 'Lass den Druck rechtzeitig ab');
        game.effects.smoke(this.chest(), 14, 1.2, 0x201a18, 0.6);
        game.audio.thud(0.6);
      }
    } else if (this.idle > 3) {
      this.heat = Math.max(0, this.heat - 9 * dt);
    }
    this.burnout = Math.max(0, this.burnout - dt);
    p.heroSpeed = this.burnout > 0 ? 0.65 : this.melt > 0 ? 1.15 : 1;
    p.heroHaste = this.burnout > 0 ? 0.8 : this.melt > 0 ? 1.25 : 1;

    if (this.ramming) {
      this.ramHits();
      if (p.dashT <= 0) this.ramming = false;
    }

    // Brandaura
    const hot = this.heat >= 50 && !p.dead;
    const radius = this.melt > 0 ? 5 : 3.6;
    if (!this.aura && hot) {
      this.aura = runeDisc(0xff6a14, 0.3, 1.4);
      game.scene.add(this.aura);
    }
    if (this.aura) {
      this.aura.visible = hot;
      if (hot) {
        this.aura.position.set(p.pos.x, p.pos.y + 0.1, p.pos.z);
        this.aura.rotation.y += dt * (this.melt > 0 ? 2.2 : 0.7);
        this.aura.scale.setScalar(radius * (1 + Math.sin(this.t * 7) * 0.025));
        (this.aura.material as THREE.MeshBasicMaterial).opacity = this.melt > 0 ? 0.55 : 0.2 + (this.heat - 50) / 200;
      }
    }
    if (hot) {
      this.auraT -= dt;
      if (this.auraT <= 0) {
        this.auraT = 0.5;
        const dmg = p.meleeDamage * (this.melt > 0 ? 0.3 : 0.16);
        for (const e of game.enemies.list) {
          if (e.gone || Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) - e.radius > radius) continue;
          e.applyBurn(dmg * 0.6, 1.5);
          game.damageEnemy(e, dmg, false, 0, 0, 0, 'dot');
        }
      }
    }

    // schwere Schritte
    const speed = Math.hypot(p.vel.x, p.vel.z);
    if (speed > 2 && p.dashT <= 0) {
      this.walked += speed * dt;
      if (this.walked > 1.55) {
        this.walked = 0;
        game.effects.dust(p.pos, 3, 0.45, 0x8a7460, 0.8, 0.35);
      }
    }
    this.frameGain = 0;
    p.heroGauge.power = this.heat / 100;
    p.heroGauge.boost = this.melt > 0;
  }

  hud(): HeroHud {
    const melt = this.melt > 0;
    return {
      bar: melt ? this.melt / MELTDOWN : this.heat / 100,
      mark: melt ? 0 : 0.5,
      pips: null,
      text: melt ? 'KERNSCHMELZE – R: Supernova' : this.burnout > 0 ? 'Ausgeglüht' : `Hitze ${Math.round(this.heat)} · +${Math.round(this.heat * 0.6)} % Schaden`,
      ready: melt || this.heat >= VENT_MIN,
      hot: melt || this.heat >= 80,
    };
  }
}

// ================================================================ Sternenseherin
const STARS = 3;
const STAR_REGEN = 4;
const STAR_LIFE = 12;
const FIELD_TIME = 6.5;
const STAR_RANGE = 20;
const SEG = 10;

const starGeo = new THREE.OctahedronGeometry(1);
const threadGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2);

function additive(color: number, opacity: number, boost = 1.6): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(boost),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

interface Star {
  pos: THREE.Vector3;
  life: number;
  age: number;
  group: THREE.Group;
}

function makeStar(): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Group();
  core.name = 'core';
  core.position.y = 1.5;
  const white = additive(0xdffcff, 0.95, 1.8);
  for (const s of [
    [0.09, 0.55, 0.09],
    [0.55, 0.09, 0.09],
    [0.09, 0.09, 0.55],
    [0.17, 0.17, 0.17],
  ] as const) {
    const m = new THREE.Mesh(starGeo, white);
    m.scale.set(s[0], s[1], s[2]);
    core.add(m);
  }
  const halo = new THREE.Mesh(starGeo, additive(0x6ee8ff, 0.28, 1.4));
  halo.scale.setScalar(0.36);
  core.add(halo);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.06, 1.5, 6, 1, true), additive(0x6ee8ff, 0.45, 1.3));
  stem.position.y = 0.75;
  const disc = runeDisc(0x6ee8ff, 0.7, 1.5);
  disc.name = 'disc';
  disc.position.y = 0.08;
  disc.scale.setScalar(1.15);
  g.add(core, stem, disc);
  return g;
}

/** Lichtfaden: heller Kern plus weicher Mantel */
function makeThread(): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Mesh(threadGeo, additive(0xe6fdff, 0.9, 1.6));
  core.scale.set(0.035, 0.035, 1);
  const soft = new THREE.Mesh(threadGeo, additive(0x4fc8ff, 0.25, 1.4));
  soft.scale.set(0.16, 0.16, 1);
  g.add(core, soft);
  return g;
}

/** Bodenfläche des Dreiecks, dem Gelände angeschmiegt */
function makeFieldMesh(): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  const verts = ((SEG + 1) * (SEG + 2)) / 2;
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  const index: number[] = [];
  const at = (i: number, j: number) => (i * (2 * SEG + 3 - i)) / 2 + j;
  for (let i = 0; i < SEG; i++) {
    for (let j = 0; j < SEG - i; j++) {
      index.push(at(i, j), at(i + 1, j), at(i, j + 1));
      if (j < SEG - i - 1) index.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  geo.setIndex(index);
  const mat = additive(0x3a7cff, 0.2, 1.2);
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -4;
  mat.polygonOffsetUnits = -4;
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** Schwebende Stern-Teile vorab übersetzen */
function seerWarmup(): THREE.Object3D[] {
  return [makeStar(), makeThread(), makeFieldMesh()];
}

class SeerKit extends HeroKit {
  private charges = STARS;
  private rechargeT = 0;
  private stars: Star[] = [];
  private threads: THREE.Group[] = [];
  private pool: THREE.Group[] = [];
  private fieldMesh: THREE.Mesh | null = null;
  /** > 0: Sternbild brennt */
  private field = 0;
  private igniteT = 0;
  private threadT = 0;
  private fieldTick = 0;
  private shield = -1;
  private sinceHurt = 99;
  private refill = 0;
  private t = 0;

  private get shieldMax(): number {
    return this.p.stats.maxHp * 0.3;
  }

  reset(): void {
    this.clearStars();
    this.charges = STARS;
    this.rechargeT = 0;
    this.shield = -1;
    this.sinceHurt = 99;
  }

  override mirror(g: { power: number; charges: number }): void {
    this.charges = Math.max(1, g.charges);
    this.shield = g.power * this.shieldMax;
  }

  private clearStars(): void {
    for (const s of this.stars) {
      s.group.visible = false;
      this.pool.push(s.group);
    }
    this.stars = [];
    for (const th of this.threads) th.visible = false;
    if (this.fieldMesh) this.fieldMesh.visible = false;
    this.field = this.igniteT = 0;
  }

  ability(): void {
    const game = this.game;
    const p = this.p;
    if (this.field > 0 || this.igniteT > 0 || this.charges < 1 || this.stars.length >= 3) {
      game.audio.uiClick();
      return;
    }
    const pos = game.aimPoint.clone();
    const dx = pos.x - p.pos.x;
    const dz = pos.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > STAR_RANGE) {
      pos.x = p.pos.x + (dx / d) * STAR_RANGE;
      pos.z = p.pos.z + (dz / d) * STAR_RANGE;
    }
    game.world.resolve(pos, 0.5);
    pos.y = game.world.heightAt(pos.x, pos.z);

    let group = this.pool.pop();
    if (!group) {
      group = makeStar();
      game.scene.add(group);
    }
    group.visible = true;
    group.position.copy(pos);
    this.charges--;
    this.stars.push({ pos, life: STAR_LIFE, age: 0, group });
    for (const s of this.stars) s.life = STAR_LIFE;

    game.effects.bolt(this.chest(), new THREE.Vector3(pos.x, pos.y + 1.5, pos.z), 0x6ee8ff, 0.035, 0.22);
    game.effects.ring(pos, 0x6ee8ff, 0.3, 2.4, 0.4, 0.9, true);
    game.effects.glint(pos.x, pos.y + 1.5, pos.z, 0xbff8ff, 3, 0.28);
    game.audio.crystalGet();
    this.sting(pos, 2.6, 34 * this.power());
    if (this.stars.length === 3) this.igniteT = 0.45;
  }

  /** Ein fallender Stern trifft alles im kleinen Umkreis */
  private sting(at: THREE.Vector3, radius: number, dmg: number): void {
    const game = this.game;
    for (const e of game.enemies.list) {
      if (e.gone) continue;
      const dx = e.pos.x - at.x;
      const dz = e.pos.z - at.z;
      const l = Math.hypot(dx, dz);
      if (l - e.radius > radius) continue;
      game.damageEnemy(e, dmg, false, dx / (l || 1), dz / (l || 1), 4, 'super', { kind: 'magic', color: 0x6ee8ff, power: 0.9 });
    }
  }

  /** Liegt der Punkt im Sternbild (Dreieck samt schmalem Rand)? */
  private contains(x: number, z: number, margin: number): boolean {
    if (this.stars.length < 3) return false;
    const [a, b, c] = this.stars.map((s) => s.pos);
    const side = (p: THREE.Vector3, q: THREE.Vector3) => (q.x - p.x) * (z - p.z) - (q.z - p.z) * (x - p.x);
    const d1 = side(a, b);
    const d2 = side(b, c);
    const d3 = side(c, a);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
    return Math.min(segDist(x, z, a, b), segDist(x, z, b, c), segDist(x, z, c, a)) <= margin;
  }

  private ignite(): void {
    const game = this.game;
    this.field = FIELD_TIME;
    const center = new THREE.Vector3();
    for (const s of this.stars) center.addScaledVector(s.pos, 1 / 3);
    center.y = game.world.heightAt(center.x, center.z);
    const dmg = 95 * this.power();
    let n = 0;
    for (const e of game.enemies.list) {
      if (e.gone || !this.contains(e.pos.x, e.pos.z, e.radius + 1.3)) continue;
      const dx = e.pos.x - center.x;
      const dz = e.pos.z - center.z;
      const l = Math.hypot(dx, dz) || 1;
      e.applyStun(0.8);
      game.damageEnemy(e, dmg, false, dx / l, dz / l, 3, 'super', { kind: 'magic', color: 0x9ff4ff, power: 1.4, heavy: true, launch: 6 });
      n++;
    }
    for (const s of this.stars) {
      game.effects.beam(s.pos, 0x6ee8ff, 0.7, 11, 0.8);
      game.effects.explosion(s.pos, 2.6, 0x6ee8ff, 'light');
    }
    game.effects.explosion(center, 4.5, 0x8fd8ff, 'frost');
    game.effects.beam(center, 0xf4d88a, 1.3, 9, 0.7);
    game.audio.thunder();
    game.audio.frost();
    game.shake(0.7);
    game.screenFlash(0x8fe8ff, 0.3);
    game.punch(-3);
    if (n >= 8) game.ui.banner('STERNBILD', `${n} Gegner gefangen`);

    if (!this.fieldMesh) {
      this.fieldMesh = makeFieldMesh();
      game.scene.add(this.fieldMesh);
    }
    const [a, b, c] = this.stars.map((s) => s.pos);
    const pos = this.fieldMesh.geometry.attributes.position as THREE.BufferAttribute;
    let k = 0;
    for (let i = 0; i <= SEG; i++) {
      for (let j = 0; j <= SEG - i; j++) {
        const u = i / SEG;
        const v = j / SEG;
        const x = a.x + (b.x - a.x) * u + (c.x - a.x) * v;
        const z = a.z + (b.z - a.z) * u + (c.z - a.z) * v;
        pos.setXYZ(k++, x, game.world.heightAt(x, z) + 0.09, z);
      }
    }
    pos.needsUpdate = true;
    this.fieldMesh.visible = true;
  }

  override damageMult(e: Enemy): number {
    return this.field > 0 && this.contains(e.pos.x, e.pos.z, e.radius + 0.6) ? 1.5 : 1;
  }

  private get inside(): boolean {
    return this.field > 0 && this.contains(this.p.pos.x, this.p.pos.z, 1.2);
  }

  override onHit(_e: Enemy, _crit: boolean, source: DamageSource): void {
    if (source === 'dot' || !this.inside) return;
    const add = Math.min(2.2, this.refill);
    this.refill -= add;
    this.shield = Math.min(this.shieldMax, this.shield + add);
  }

  override absorb(dmg: number): number {
    this.sinceHurt = 0;
    if (this.shield <= 0) return dmg;
    const game = this.game;
    const used = Math.min(this.shield, dmg);
    this.shield -= used;
    const c = this.chest();
    game.effects.glint(c.x, c.y, c.z, 0xbff8ff, 3.2, 0.2);
    game.effects.ring(this.p.pos, 0x6ee8ff, 0.4, this.shield <= 0 ? 4.5 : 2, 0.35, 0.8, true);
    game.ui.spawnDamageText(new THREE.Vector3(c.x, c.y + 1, c.z), `Schild −${Math.max(1, Math.round(used))}`, 'dot');
    game.shake(0.2);
    if (this.shield <= 0) {
      game.audio.mineBreak();
      game.effects.shards(c, 0x9ff4ff, 14, 1.2);
    } else game.audio.arrowHit(false);
    return dmg - used;
  }

  override onDash(_perfect: boolean): void {
    const p = this.p;
    const game = this.game;
    // Die Sprintklinge braucht den echten Lauf – dann bleibt es beim Sprint
    if (p.has('sprint')) return;
    const from = p.pos.clone();
    game.effects.afterimage(p.group, 0x6ee8ff, 0.45);
    for (let i = 0; i < 14; i++) {
      p.pos.x += p.dashDir.x * 0.5;
      p.pos.z += p.dashDir.z * 0.5;
      game.world.resolve(p.pos, 0.45);
    }
    p.pos.y = game.world.heightAt(p.pos.x, p.pos.z);
    p.dashT = 0;
    p.vel.multiplyScalar(0.3);
    p.invuln = Math.max(p.invuln, 0.4);
    const a = from.clone().setY(from.y + 1.1);
    const b = this.chest();
    game.effects.bolt(a, b, 0x9ff4ff, 0.06, 0.24);
    game.effects.burst(a, 0x6ee8ff, 18, 4, { up: 0.6, life: 0.5, size: 0.14, gravity: -1.5 });
    game.effects.burst(b, 0xf4d88a, 14, 3.5, { up: 0.4, life: 0.45, size: 0.12, gravity: -1 });
    game.effects.ring(p.pos, 0x6ee8ff, 2.2, 0.3, 0.3, 0.8, true);
  }

  update(dt: number): void {
    const game = this.game;
    const p = this.p;
    this.t += dt;
    if (this.charges < STARS && this.field <= 0) {
      this.rechargeT += dt * (this.inside ? 1.5 : 1);
      if (this.rechargeT >= STAR_REGEN) {
        this.rechargeT = 0;
        this.charges++;
      }
    }
    if (this.charges >= STARS) this.rechargeT = 0;

    if (this.igniteT > 0 && (this.igniteT -= dt) <= 0) this.ignite();

    // Schild
    const max = this.shieldMax;
    if (this.shield < 0) this.shield = max;
    this.sinceHurt += dt;
    if (this.sinceHurt > 4) this.shield = Math.min(max, this.shield + max * 0.45 * dt);
    this.shield = Math.min(this.shield, max);
    this.refill = Math.min(6, this.refill + dt * 14);

    // Sterne leben, drehen sich und spannen Fäden
    if (this.field > 0) {
      this.field -= dt;
      if (this.field <= 0) this.clearStars();
    } else if (this.stars.length && this.igniteT <= 0) {
      for (const s of this.stars) s.life -= dt;
      if (this.stars[0].life <= 0) this.clearStars();
    }
    for (const s of this.stars) {
      s.age += dt;
      const core = s.group.getObjectByName('core')!;
      // neu gesetzte Sterne fallen vom Himmel
      const fall = Math.max(0, 1 - s.age / 0.22);
      core.position.y = 1.5 + fall * fall * 7 + Math.sin(this.t * 3 + s.pos.x) * 0.08;
      core.rotation.y += dt * (this.field > 0 ? 5 : 1.8);
      const blink = this.field <= 0 && s.life < 2.5 ? 0.75 + Math.sin(this.t * 18) * 0.25 : 1;
      core.scale.setScalar(Math.min(1, s.age * 5) * blink * (this.field > 0 ? 1.35 : 1));
      s.group.getObjectByName('disc')!.rotation.y += dt * 1.4;
    }

    const n = this.stars.length;
    const links = n === 3 && this.field > 0 ? 3 : Math.max(0, n - 1);
    for (let i = 0; i < Math.max(links, this.threads.length); i++) {
      if (!this.threads[i]) {
        this.threads[i] = makeThread();
        game.scene.add(this.threads[i]);
      }
      const th = this.threads[i];
      th.visible = i < links;
      if (!th.visible) continue;
      const a = this.stars[i].pos;
      const b = this.stars[(i + 1) % n].pos;
      th.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 1.35, (a.z + b.z) / 2);
      th.lookAt(b.x, b.y + 1.35, b.z);
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const pulse = 1 + Math.sin(this.t * 11 + i * 2) * 0.25 + (this.field > 0 ? 0.5 : 0);
      th.scale.set(pulse, pulse, len);
    }

    this.threadT -= dt;
    if (links && this.threadT <= 0) {
      this.threadT = 0.35;
      const dmg = 8 * this.power();
      for (const e of game.enemies.list) {
        if (e.gone) continue;
        for (let i = 0; i < links; i++) {
          if (segDist(e.pos.x, e.pos.z, this.stars[i].pos, this.stars[(i + 1) % n].pos) - e.radius > 0.7) continue;
          e.applySlow(0.4, 0.7);
          const at = new THREE.Vector3(e.pos.x, e.pos.y + 1.2, e.pos.z);
          game.effects.glint(at.x, at.y, at.z, 0x9ff4ff, 1.2, 0.14);
          game.damageEnemy(e, dmg, false, 0, 0, 0, 'dot');
          break;
        }
      }
    }

    if (this.field > 0 && this.fieldMesh) {
      (this.fieldMesh.material as THREE.MeshBasicMaterial).opacity = (0.3 + Math.sin(this.t * 5) * 0.07) * Math.min(1, this.field);
      this.fieldTick -= dt;
      if (this.fieldTick <= 0) {
        this.fieldTick = 0.5;
        for (const e of game.enemies.list) {
          if (e.gone || !this.contains(e.pos.x, e.pos.z, e.radius)) continue;
          e.applySlow(0.35, 0.7);
          game.damageEnemy(e, 7 * this.power(), false, 0, 0, 0, 'dot');
        }
      }
      // Sternenstaub steigt aus der Fläche
      if (Math.random() < dt * 30) {
        const [a, b, c] = this.stars.map((s) => s.pos);
        let u = Math.random();
        let v = Math.random();
        if (u + v > 1) {
          u = 1 - u;
          v = 1 - v;
        }
        const at = new THREE.Vector3(a.x + (b.x - a.x) * u + (c.x - a.x) * v, 0, a.z + (b.z - a.z) * u + (c.z - a.z) * v);
        at.y = game.world.heightAt(at.x, at.z) + 0.1;
        game.effects.embers(at, Math.random() < 0.3 ? 0xf4d88a : 0x9ff4ff, 1, 0.3, 2.4);
      }
    }

    p.heroHaste = this.inside ? 1.25 : 1;
    p.heroGauge.boost = this.inside;
    p.heroGauge.charges = this.charges;
    p.heroGauge.power = max > 0 ? clamp(this.shield / max, 0, 1) : 0;
  }

  hud(): HeroHud {
    const placed = this.stars.length;
    return {
      bar: this.shieldMax > 0 ? clamp(this.shield / this.shieldMax, 0, 1) : 0,
      mark: 0,
      pips: [this.charges, STARS, this.charges < STARS && this.field <= 0 ? this.rechargeT / STAR_REGEN : 0],
      text:
        this.field > 0
          ? this.inside
            ? 'Im Sternbild – schneller und geschützt'
            : 'Sternbild brennt'
          : placed
            ? `${placed}/3 Sterne gesetzt`
            : `Schild ${Math.max(0, Math.round(this.shield))}`,
      ready: this.charges > 0 && this.field <= 0,
      hot: this.field > 0,
    };
  }
}

export function createKit(id: HeroId, game: Game): HeroKit | null {
  if (id === 'schatten') return new ShadowKit(game);
  if (id === 'koloss') return new ColossusKit(game);
  if (id === 'seherin') return new SeerKit(game);
  return null;
}

/** Alle eigenen Materialien einmal unter der Erde zeigen, damit im Kampf nichts ruckelt. */
export function kitWarmup(): THREE.Group {
  const g = new THREE.Group();
  g.add(markSprite(), runeDisc(0xff6a14), ...seerWarmup());
  g.traverse((o) => (o.frustumCulled = false));
  g.position.set(0, -40, 0);
  g.scale.setScalar(0.01);
  return g;
}
