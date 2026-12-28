import './heroes.css';
import type { Enemy } from './enemies';
import type { Game } from './game';
import { heroById, heroLoadout, HeroStore, type HeroDef, type HeroId } from './heroes';
import { cssColor, heroIcon } from './heroIcons';
import { createKit, type DamageSource, type HeroHud, type HeroKit } from './heroKits';
import { BASE_STATS, type PlayerStats } from './player';
import { UPGRADES } from './upgrades';

/**
 * Verbindet den gewählten Helden mit dem Spiel: Aussehen, Grundwerte, Mechanik,
 * Anzeige und Freischalt-Fortschritt. game.ts und player.ts rufen nur die Haken hier auf.
 */
export class HeroSystem {
  readonly store = new HeroStore();
  def: HeroDef = heroById('ritter');
  private kit: HeroKit | null = null;
  private kits = new Map<HeroId, HeroKit | null>();
  private level = 1;
  /** neu freigeschaltete Helden, die noch angekündigt werden müssen */
  private news: HeroDef[] = [];
  private newsT = 0;

  private hud!: HTMLElement;
  private hudBar!: HTMLElement;
  private hudFill!: HTMLElement;
  private hudMark!: HTMLElement;
  private hudPips!: HTMLElement;
  private hudText!: HTMLElement;
  private hudKey!: HTMLElement;
  private drawn = '';
  /** zusätzlicher Steuerungshinweis am Rundenanfang */
  private hint = document.createElement('span');

  constructor(private game: Game) {
    this.buildHud();
    this.store.checkGoals();
    this.apply();
  }

  get id(): HeroId {
    return this.def.id;
  }

  /** Gewählten Helden anziehen (Menü, Rundenstart, Cheat). */
  apply(): void {
    this.kit?.reset();
    this.def = heroById(this.store.selected);
    let kit = this.kits.get(this.id);
    if (kit === undefined) {
      kit = createKit(this.id, this.game);
      this.kits.set(this.id, kit);
    }
    this.kit = kit;
    this.kit?.reset();
    this.game.player.setHero(this.id);

    this.hud.hidden = !this.kit;
    this.hud.style.setProperty('--hc', cssColor(this.def.color));
    this.hud.style.setProperty('--hc2', cssColor(this.def.color2));
    this.hud.dataset.hero = this.id;
    this.hud.querySelector('.hh-icon')!.innerHTML = heroIcon(this.id);
    this.hud.querySelector('.hh-name')!.textContent = this.def.mechanic.name;
    this.hudKey.textContent = this.def.mechanic.key;
    this.drawn = '';
    if (this.kit) {
      this.hint.innerHTML = `<b>${this.def.mechanic.key}</b>${this.def.mechanic.name}`;
      document.querySelector('#hud-hints')?.appendChild(this.hint);
    } else this.hint.remove();
  }

  baseStats(): PlayerStats {
    return { ...BASE_STATS, ...this.def.stats };
  }

  loadout(): { melee: string; ranged: string } {
    return heroLoadout(this.id, this.game.meta);
  }

  /** Neue Runde: Grundwerte des Helden, volles Leben, frische Mechanik. */
  beginRun(): void {
    const p = this.game.player;
    p.stats = this.baseStats();
    p.hp = p.stats.maxHp;
    this.level = p.level;
    this.kit?.reset();
  }

  /** Held mitten in der Runde wechseln (Cheat): Aufwertungen bleiben erhalten. */
  switchTo(id: HeroId): void {
    const before = this.def.weapons;
    this.store.unlock(id, false);
    this.store.select(id);
    this.apply();
    const p = this.game.player;
    const ratio = p.stats.maxHp > 0 ? p.hp / p.stats.maxHp : 1;
    p.stats = this.baseStats();
    for (const [uid, n] of Object.entries(p.upgrades)) {
      const u = UPGRADES.find((x) => x.id === uid);
      for (let i = 0; u && i < n; i++) u.apply(p);
    }
    p.hp = Math.max(1, p.stats.maxHp * ratio);
    p.swapWeapons({ [before.melee]: this.def.weapons.melee, [before.ranged]: this.def.weapons.ranged });
  }

  /** Koop: gleich löst der Held seine Fähigkeit aus */
  onAbility: (() => void) | null = null;

  /** Ließe sich die Fähigkeit gerade auslösen? */
  get abilityReady(): boolean {
    return !!this.kit?.hud().ready;
  }

  // ------------------------------------------------------------ Haken
  onDash(perfect: boolean): void {
    this.kit?.onDash(perfect);
  }

  onDashRefund(): void {
    this.kit?.onDashRefund();
  }

  absorb(dmg: number): number {
    return this.kit ? this.kit.absorb(dmg) : dmg;
  }

  damageMult(e: Enemy, source: DamageSource): number {
    return this.kit ? this.kit.damageMult(e, source) : 1;
  }

  onHit(e: Enemy, crit: boolean, source: DamageSource): void {
    this.kit?.onHit(e, crit, source);
  }

  onKill(e: Enemy): void {
    this.kit?.onKill(e);
    this.announce(this.store.record({ kill: true, boss: e.type === 'boss' }));
  }

  onWave(n: number): void {
    this.announce(this.store.record({ wave: n }));
  }

  /** Rundenende: nichts von der Mechanik bleibt in der Arena liegen. */
  end(): void {
    this.kit?.reset();
    this.store.flush();
  }

  private announce(list: HeroDef[]): void {
    if (!list.length) return;
    if (!this.news.length) this.newsT = 3;
    this.news.push(...list);
  }

  /** Läuft nur, während gespielt wird. */
  update(dt: number, abilityPressed: boolean): void {
    const p = this.game.player;
    if (p.level > this.level) {
      this.level = p.level;
      this.announce(this.store.record({ level: p.level }));
    }
    if (this.kit && !p.dead) {
      if (abilityPressed && !p.superPose) {
        if (this.abilityReady) this.onAbility?.();
        this.kit.ability();
      }
      this.kit.update(dt);
    }
    if (this.news.length && (this.newsT -= dt) <= 0) {
      const h = this.news.shift()!;
      this.newsT = 3;
      this.game.ui.banner('NEUER HELD', `${h.name} wartet in der Heldenhalle`);
      this.game.audio.levelUp();
    }
  }

  // ------------------------------------------------------------ Anzeige
  private buildHud(): void {
    const el = document.createElement('div');
    el.className = 'hero-hud';
    el.hidden = true;
    el.innerHTML = `
      <div class="hh-icon"></div>
      <div class="hh-body">
        <div class="hh-top"><b class="hh-name"></b><span class="hh-text"></span></div>
        <div class="hh-meter"><div class="hh-bar"><i class="hh-fill"></i><i class="hh-mark"></i></div><div class="hh-pips"></div></div>
      </div>
      <div class="hh-key">R</div>`;
    document.querySelector('.hud .dock')?.prepend(el);
    this.hud = el;
    const $ = (s: string) => el.querySelector(s) as HTMLElement;
    this.hudBar = $('.hh-bar');
    this.hudFill = $('.hh-fill');
    this.hudMark = $('.hh-mark');
    this.hudPips = $('.hh-pips');
    this.hudText = $('.hh-text');
    this.hudKey = $('.hh-key');
  }

  updateHud(): void {
    if (!this.kit) return;
    const h: HeroHud = this.kit.hud();
    const round = (v: number) => Math.round(v * 100);
    const key = `${h.bar === null ? '-' : round(h.bar)}|${h.pips ? `${h.pips[0]}/${h.pips[1]}/${round(h.pips[2])}` : ''}|${h.text}|${h.ready}|${h.hot}|${h.mark}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.hud.classList.toggle('ready', h.ready);
    this.hud.classList.toggle('hot', h.hot);
    this.hudText.textContent = h.text;
    this.hudBar.hidden = h.bar === null;
    if (h.bar !== null) this.hudFill.style.width = `${round(h.bar)}%`;
    this.hudMark.hidden = !h.mark;
    this.hudMark.style.left = `${h.mark * 100}%`;
    this.hudPips.hidden = !h.pips;
    if (h.pips) {
      const [full, total, next] = h.pips;
      while (this.hudPips.children.length < total) this.hudPips.appendChild(document.createElement('i'));
      while (this.hudPips.children.length > total) this.hudPips.lastElementChild!.remove();
      [...this.hudPips.children].forEach((c, i) => {
        c.classList.toggle('full', i < full);
        (c as HTMLElement).style.setProperty('--k', `${i < full ? 100 : i === full ? round(next) : 0}%`);
      });
    }
  }
}
