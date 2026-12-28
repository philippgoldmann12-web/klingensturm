import * as THREE from 'three';
import './boss.css';
import { getDifficulty } from '../difficulty';
import type { Enemy, EnemyType } from '../enemies';
import type { Game, HitOpts } from '../game';
import { pick, TAU } from '../math';
import { dropYield } from '../meta';
import { disposeBrain, type BossId } from './common';
import { BOSSES } from './defs';
import { AFFIXES, ELITE_TYPES, Elites, warmupElites, type AffixId } from './elites';
import { Hazards } from './hazards';
import { warmupBossModels } from './models';
import { warmupProps } from './props';
import { makeShield } from './sternwart';

/**
 * Regie über Bosse und Elite-Gegner: welche wann kommen, ihr Auftritt, die
 * Phasengrenzen, Beute und alles, was dabei am Boden liegt.
 */

export interface SpawnItem {
  type: EnemyType;
  t: number;
  elite?: AffixId[];
}

interface Tracked {
  e: Enemy;
  id: BossId;
  name: string;
  /** nächste Phasengrenze (Index in def.phases) */
  next: number;
  rage: boolean;
  rageT: number;
  calmT: number;
}

function shuffle<T>(list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export class BossDirector {
  readonly hazards: Hazards;
  readonly elites: Elites;
  private rotation: BossId[];
  private pending: BossId | null = null;
  private live: Tracked[] = [];
  private blockedT = 0;
  private card: HTMLDivElement;
  private cardT = 0;
  private note = '';

  constructor(private game: Game) {
    this.hazards = new Hazards(game.scene);
    this.elites = new Elites(game);
    // zwei leicht zu lesende Kämpfe zuerst, danach der Rest gemischt
    const first = shuffle<BossId>(['grollhorn', 'glockner']);
    this.rotation = [...first, ...shuffle<BossId>(['spiegel', 'sternwart', 'demon'])];
    this.card = document.createElement('div');
    this.card.className = 'bosscard';
    this.card.innerHTML = '<div class="bc-bar top"></div><div class="bc-bar bottom"></div><div class="bc-text"><div class="bc-kicker"></div><div class="bc-name"></div><div class="bc-title"></div><div class="bc-hint"></div></div>';
    document.body.appendChild(this.card);
  }

  /** je ein Exemplar aller neuen Materialien, damit im Kampf nichts ruckelt */
  warmup(): THREE.Object3D {
    const g = new THREE.Group();
    const shield = makeShield(1);
    shield.position.y = -80;
    shield.frustumCulled = false;
    g.add(this.hazards.warmup(), warmupBossModels(), warmupProps(), warmupElites(), shield);
    g.traverse((o) => (o.frustumCulled = false));
    return g;
  }

  /** Alles Laufende abräumen (Kapitelwechsel im Tutorial) */
  reset(): void {
    for (const t of [...this.live]) this.retire(t);
    this.hazards.clear();
    this.elites.clear();
    this.pending = null;
    this.blockedT = 0;
    this.hideCard();
  }

  // ------------------------------------------------------------- Wellenplan
  bossForWave(n: number): BossId {
    return this.rotation[Math.max(0, Math.floor(n / 5) - 1) % this.rotation.length];
  }

  /** Legt den Boss der Welle fest und gibt seinen Namen zurück */
  plan(n: number, note: string): BossId {
    this.note = note;
    this.pending = this.bossForWave(n);
    return this.pending;
  }

  /** Elite-Gegner einplanen; Bosswellen bekommen dafür eine kleinere Horde */
  shapeWave(n: number, queue: SpawnItem[]): SpawnItem[] {
    if (n % 5 === 0) {
      const horde = queue.filter((q) => q.type !== 'boss' && q.type !== 'mimic' && q.type !== 'goblin');
      const keep = shuffle([...horde]).slice(0, Math.round(horde.length * 0.3));
      // die Diener tröpfeln erst nach seinem Auftritt herein
      for (const q of keep) q.t = 6 + q.t * 2.2;
      return [...queue.filter((q) => q.type === 'boss'), ...keep].sort((a, b) => a.t - b.t);
    }
    if (n < 4) return queue;
    const count = Math.min(5, 1 + Math.floor((n - 4) / 3));
    const pool = AFFIXES.filter((a) => a.from <= n).map((a) => a.id);
    const fresh = AFFIXES.filter((a) => a.from === n).map((a) => a.id);
    const free = queue.filter((q, i) => i > queue.length * 0.2 && ELITE_TYPES.includes(q.type));
    shuffle(free);
    for (let i = 0; i < count; i++) {
      // neue Eigenschaften werden in ihrer ersten Welle sicher gezeigt
      const first = fresh[i] ?? pick(pool);
      const ids: AffixId[] = [first];
      const twoChance = n >= 18 ? 0.5 : n >= 12 ? 0.3 : 0;
      if (Math.random() < twoChance) ids.push(pick(pool.filter((a) => a !== first)));
      let item = free.pop();
      if (!item) {
        item = { type: pick(ELITE_TYPES), t: 3 + i * 3 };
        queue.push(item);
      }
      item.elite = ids;
    }
    return queue.sort((a, b) => a.t - b.t);
  }

  // ------------------------------------------------------------------ Auftritt
  spawnBoss(pos: THREE.Vector3, demonName: string, id?: BossId): Enemy {
    const { game } = this;
    const bossId = id ?? this.pending ?? this.bossForWave(game.wave);
    this.pending = null;
    const def = BOSSES[bossId];
    const e = game.enemies.spawn('boss', pos, game.wave, { boss: bossId });
    if (bossId === 'demon') {
      e.maxHp = Math.round(e.maxHp * 2.4);
      e.hp = e.maxHp;
    }
    e.hpFloor = Math.round(e.maxHp * def.phases[0]);
    const name = bossId === 'demon' ? demonName : def.name;
    this.track(e, bossId, name);
    game.coop?.tell('boss', e, bossId, name);
    game.effects.portal(pos, def.stats.color, true);
    game.effects.ring(pos, def.stats.color, 1, 11, 1.1, 0.85, true);
    game.audio.bossSpawn();
    game.shake(0.8);
    return e;
  }

  /** Ab jetzt gehört ihm die Bühne: Lebensleiste und Titelkarte */
  track(e: Enemy, id: BossId, name: string): void {
    this.pending = null;
    const t: Tracked = { e, id, name, next: 0, rage: false, rageT: 3, calmT: 0 };
    this.live.push(t);
    this.show(t);
    this.showCard(name, id);
  }

  /** Lebende Bosse (für später dazukommende Mitspieler) */
  get stage(): readonly { e: Enemy; id: BossId; name: string }[] {
    return this.live;
  }

  /** Was Bosse und Elite-Gegner tun, sehen im Koop alle */
  loud(fn: () => void, at: THREE.Vector3): void {
    const { coop } = this.game;
    if (coop) coop.loud(fn, at);
    else fn();
  }

  private show(t: Tracked): void {
    const { game } = this;
    const def = BOSSES[t.id];
    game.setBoss(t.e, t.name);
    const wrap = document.getElementById('boss-wrap');
    const bar = wrap?.querySelector('.boss-bar');
    if (!wrap || !bar) return;
    wrap.style.setProperty('--boss', def.css);
    wrap.classList.add('tinted');
    for (const m of bar.querySelectorAll('.boss-mark')) m.remove();
    for (const p of def.phases) {
      const mark = document.createElement('i');
      mark.className = 'boss-mark';
      mark.style.left = `${p * 100}%`;
      bar.appendChild(mark);
    }
  }

  private showCard(name: string, id: BossId): void {
    const def = BOSSES[id];
    const [head, ...rest] = name.split(', ');
    const q = (s: string) => this.card.querySelector(s) as HTMLElement;
    q('.bc-kicker').textContent = [`Welle ${this.game.wave}`, this.note].filter(Boolean).join(' · ');
    q('.bc-name').textContent = head;
    q('.bc-title').textContent = rest.join(', ') || def.title;
    q('.bc-hint').textContent = def.hint;
    this.note = '';
    this.card.style.setProperty('--boss', def.css);
    this.card.classList.remove('show');
    void this.card.offsetWidth;
    this.card.classList.add('show');
    window.clearTimeout(this.cardT);
    this.cardT = window.setTimeout(() => this.hideCard(), 3000);
  }

  private hideCard(): void {
    window.clearTimeout(this.cardT);
    this.card.classList.remove('show');
  }

  // ---------------------------------------------------------------------- Takt
  update(dt: number, realDt: number): void {
    const { game } = this;
    this.blockedT -= realDt;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const t = this.live[i];
      if (t.e.dead || !game.enemies.list.includes(t.e)) {
        this.retire(t);
        continue;
      }
      this.clearView(t.e);
      if (game.puppets) continue;
      this.loud(() => {
        this.checkPhase(t);
        if (t.id === 'demon') this.demonRage(t, dt);
      }, t.e.pos);
    }
    this.hazards.update(dt, game);
    this.elites.update(dt);
    const shown = this.live[this.live.length - 1];
    if (shown) document.getElementById('boss-wrap')?.classList.toggle('shielded', shown.e.shielded);
  }

  /** Steckt die Kamera in einem Koloss, wird er kurz ausgeblendet statt das Bild zu füllen */
  private clearView(e: Enemy): void {
    const c = this.game.camera.position;
    const inside = Math.hypot(c.x - e.pos.x, c.z - e.pos.z) < e.radius + 1.7 && c.y > e.pos.y - 1 && c.y < e.pos.y + e.height + 1.5;
    e.parts.visual.visible = !inside;
  }

  private checkPhase(t: Tracked): void {
    const { e } = t;
    const phases = BOSSES[t.id].phases;
    if (t.next >= phases.length || e.hp > e.hpFloor + 0.5) return;
    t.next++;
    e.hpFloor = t.next < phases.length ? Math.round(e.maxHp * phases[t.next]) : 0;
    this.hazards.clearOwner(e);
    e.shielded = true;
    e.mem.phaseUp = true;
    e.mem.phase = t.next + 1;
    this.game.screenFlash(BOSSES[t.id].stats.color, 0.22);
    this.game.shake(0.6);
    this.game.ui.banner(t.next === phases.length ? 'LETZTE PHASE' : `PHASE ${t.next + 1}`, t.name.split(',')[0]);
    if (t.id === 'demon') this.enrage(t);
  }

  /** Der Dämonenfürst gerät ab halbem Leben in Zorn */
  private enrage(t: Tracked): void {
    const { game } = this;
    const { e } = t;
    t.rage = true;
    t.calmT = 1.4;
    e.speed *= 1.3;
    e.baseGlow.setRGB(0.22, 0.04, 0);
    e.action = 'none';
    game.audio.bossSpawn();
    game.effects.explosion(e.pos, 6, 0xff5a3c, 'fire');
    game.effects.ring(e.pos, 0xff7a3c, 1, 12, 0.8, 0.9, true);
  }

  private demonRage(t: Tracked, dt: number): void {
    const { game } = this;
    const { e } = t;
    if (!t.rage) return;
    if (t.calmT > 0) {
      t.calmT -= dt;
      if (t.calmT <= 0) e.shielded = false;
      return;
    }
    if (Math.random() < dt * 14) game.effects.embers(_v.set(e.pos.x, e.pos.y + 2.5, e.pos.z), 0xff6a1a, 2, 1.6, 3);
    t.rageT -= dt;
    const hero = game.coop ? game.coop.anyone : game.player;
    if (t.rageT > 0 || hero.dead) return;
    t.rageT = 5.5;
    // Höllenregen: erst auf dich, dann dorthin, wohin du läufst
    const p = hero.pos;
    const v = hero.vel;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * TAU;
      const x = i === 0 ? p.x : i === 1 ? p.x + v.x * 0.7 : p.x + Math.cos(a) * 6;
      const z = i === 0 ? p.z : i === 1 ? p.z + v.z * 0.7 : p.z + Math.sin(a) * 6;
      const y = game.world.heightAt(x, z);
      const delay = 1.15 + i * 0.25;
      this.hazards.fall({ owner: e, kind: 'boulder', x, y, z, dur: delay, height: 24, scale: 0.8, spin: 5 });
      this.hazards.circle({
        owner: e,
        x,
        z,
        r: 3,
        delay,
        color: 0xff5a1a,
        damage: e.damage,
        onImpact: (g) => {
          g.effects.explosion(_v.set(x, y, z), 3.2, 0xff6a2a, 'fire');
          g.audio.explosion(0.7);
          g.shake(0.25);
        },
      });
    }
  }

  /** aus enemies.ts: der Stampfer ist eingeschlagen */
  demonSlam(e: Enemy): void {
    const t = this.live.find((x) => x.e === e);
    if (!t?.rage) return;
    this.hazards.wave({ x: e.pos.x, z: e.pos.z, color: 0xff6a2a, damage: e.damage * 0.8, owner: e, speed: 10.5, from: 6.8, to: 20 });
  }

  private retire(t: Tracked): void {
    this.hazards.clearOwner(t.e);
    disposeBrain(t.e);
    this.live.splice(this.live.indexOf(t), 1);
    const other = this.live[this.live.length - 1];
    if (other) this.show(other);
    else {
      this.hideCard();
      document.getElementById('boss-wrap')?.classList.remove('shielded');
    }
  }

  // --------------------------------------------------------------------- Kampf
  /** Schaden anpassen; `null`, wenn der Treffer ganz abprallt */
  modifyDamage(e: Enemy, amount: number, dirX: number, dirZ: number, opts: HitOpts, source: string): number | null {
    if (e.shielded) {
      if (source !== 'dot' && this.blockedT <= 0) {
        this.blockedT = 0.28;
        const { game } = this;
        _v.set(e.pos.x - dirX * e.radius, e.pos.y + e.height * 0.5, e.pos.z - dirZ * e.radius);
        game.effects.sparks(_v, -dirX, 0.5, -dirZ, 0xd8e8ff, 10, 9, 0.7);
        game.audio.tickBeep(0.2);
        _v.y = e.pos.y + e.height + 0.3;
        game.ui.spawnDamageText(_v, 'Immun', 'dot');
      }
      return null;
    }
    return this.elites.modifyDamage(e, amount, dirX, dirZ, opts, source);
  }

  /** Spiegelbilder und Sternenanker zählen nicht als Kill und lassen nichts fallen */
  quietKill(e: Enemy): boolean {
    if (e.type === 'spiegelbild') return true;
    if (e.type === 'anker') {
      this.game.pickups.spawnOrb(e.pos, 'heal', 0.1);
      this.game.audio.shatter();
      return true;
    }
    return false;
  }

  onKill(e: Enemy): void {
    const { game } = this;
    this.elites.onKill(e);
    const mult = dropYield(game.wave, getDifficulty().loot);
    if (e.elite) this.elites.dropLoot(e, mult);
    const t = this.live.find((x) => x.e === e);
    if (!t) return;
    for (const [id, amount] of BOSSES[t.id].loot) game.pickups.spawnLoot(e.pos, id, Math.max(1, Math.round(amount * mult)));
    this.retire(t);
  }

  onPlayerHurt(attacker: Enemy | undefined): void {
    if (!attacker) return;
    if (this.game.puppets) this.game.coop!.ask('bled', attacker);
    else this.loud(() => this.elites.onPlayerHurt(attacker), attacker.pos);
  }

  threatens(px: number, pz: number): boolean {
    return this.hazards.threatens(px, pz);
  }

  // ------------------------------------------------------------ Cheat-Konsole
  cheatBoss(id: BossId): void {
    const { game } = this;
    const pos = game.world.findSpawnPoint(game.player.pos.x, game.player.pos.z, 15, 21);
    const demon = pick(['MORVATH, DER ZERFLEISCHER', "THAL'GOR, HERRSCHER DER KLUFT", 'URKHAN, DER KNOCHENTITAN', 'GRUMLOK, DER VERSCHLINGER']);
    this.spawnBoss(pos, demon, id);
  }

  cheatElite(ids: AffixId[], type: EnemyType): void {
    const { game } = this;
    const pos = game.world.findSpawnPoint(game.player.pos.x, game.player.pos.z, 9, 14);
    const e = game.spawnEnemyAt(type, pos, {}, true);
    this.elites.promote(e, ids);
  }
}

const _v = new THREE.Vector3();
