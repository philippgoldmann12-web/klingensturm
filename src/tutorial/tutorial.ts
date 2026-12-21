import * as THREE from 'three';
import type { Enemy, EnemyType } from '../enemies';
import type { Game } from '../game';
import { lightPillar, runeDisc } from '../vfx/magic';
import { CHAPTERS, type Step } from './lessons';
import { updateTutorial } from './progress';
import './tutorial.css';

/**
 * Führt durch die Übungen: Anzeige links, Aufgaben in der Arena. Es gibt keine
 * Wellen, niemand stirbt, und nichts wird gespeichert.
 */

export interface Hit {
  enemy: Enemy;
  source: 'sword' | 'bow' | 'dot' | 'super';
  heavy: boolean;
}

interface Dummies {
  n: number;
  dist: number;
  hp: number;
  list: Enemy[];
  wait: number;
}

/** Tastenkappe → Tastencodes, bei denen sie leuchtet */
const KEYS: Record<string, string[]> = {
  W: ['KeyW', 'ArrowUp'],
  A: ['KeyA', 'ArrowLeft'],
  S: ['KeyS', 'ArrowDown'],
  D: ['KeyD', 'ArrowRight'],
  Shift: ['ShiftLeft', 'ShiftRight'],
  Leertaste: ['Space'],
  Q: ['KeyQ'],
  E: ['KeyE'],
  R: ['KeyR'],
  '1': ['Digit1', 'Numpad1'],
  '2': ['Digit2', 'Numpad2'],
  '3': ['Digit3', 'Numpad3'],
  Linksklick: ['Mouse0'],
  Rechtsklick: ['Mouse2'],
  Mausrad: ['Wheel'],
  Maus: ['Move'],
};

/** Pause zwischen „geschafft“ und der nächsten Übung */
const DONE_TIME = 1.3;
/** nach so vielen Sekunden erscheint der Tipp */
const TIP_AFTER = 14;

export class Tutorial {
  chapter = 0;
  private index = 0;
  count = 0;
  /** Gedächtnis der laufenden Übung */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  mem: Record<string, any> = {};
  /** Wellenzahl, nach der sich die Gegner richten */
  set wave(n: number) {
    this.game.wave = n;
  }
  /** läuft nach einem voll gespannten Schuss kurz herunter */
  fullShot = 0;
  /** abgegebene Schüsse */
  shots = 0;

  private stepT = 0;
  private doneT = -1;
  private pool: Dummies | null = null;
  private beacon: { group: THREE.Group; pillar: THREE.Mesh; disc: THREE.Mesh } | null = null;
  private arrow: HTMLElement;
  private panel: HTMLElement;
  private spotted: Element | null = null;
  private held = new Set<string>();
  private flashed = new Map<string, number>();
  private drawing = false;
  private charge = 0;
  private closed = false;
  private tmp = new THREE.Vector3();
  private off: (() => void)[] = [];

  constructor(
    readonly game: Game,
    private leave: (to: 'chapters' | 'tour') => void,
  ) {
    this.panel = document.createElement('div');
    this.panel.className = 'tut-panel';
    this.panel.innerHTML = `
      <div class="tp-head"><i class="tp-ico"></i><span class="tp-chap"></span><span class="tp-dots"></span></div>
      <h3 class="tp-title"></h3>
      <div class="tp-text"></div>
      <div class="tp-extra"></div>
      <div class="tp-keys"></div>
      <div class="tp-goal"><div class="tp-bar"><i></i></div><b></b></div>
      <div class="tp-tip"></div>
      <div class="tp-foot"><button type="button" class="tp-next"><kbd>Enter</kbd> Weiter</button><button type="button" class="tp-skip"><kbd>N</kbd> Überspringen</button><span class="tp-esc"><kbd>Esc</kbd> Kapitel &amp; Beenden</span></div>
      <div class="tp-check">✓</div>`;
    this.arrow = document.createElement('div');
    this.arrow.className = 'tut-arrow hidden';
    this.arrow.innerHTML = '<i></i><span></span>';
    document.body.append(this.panel, this.arrow);
    document.body.classList.add('in-tutorial');

    const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(type, fn);
      this.off.push(() => window.removeEventListener(type, fn));
    };
    this.panel.querySelector('.tp-next')!.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.game.state !== 'playing' || this.doneT >= 0 || !this.step.info) return;
      this.game.audio.uiClick();
      this.next();
    });
    this.panel.querySelector('.tp-skip')!.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.game.state !== 'playing' || this.doneT >= 0 || this.game.supers.active) return;
      this.game.audio.uiClick();
      this.next();
    });
    listen('keydown', (e) => {
      this.held.add(e.code);
      if (e.repeat || this.game.state !== 'playing' || this.doneT >= 0) return;
      // kurze Sperre, damit ein Doppeldruck nichts überspringt
      if (this.stepT < 0.4) return;
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && this.step.info) {
        this.game.audio.uiClick();
        this.next();
      } else if (e.code === 'KeyN' && !this.game.supers.active) {
        this.game.audio.uiClick();
        this.next();
      }
    });
    listen('keyup', (e) => this.held.delete(e.code));
    listen('mousedown', (e) => this.held.add(`Mouse${e.button}`));
    listen('mouseup', (e) => this.held.delete(`Mouse${e.button}`));
    listen('wheel', () => this.flashed.set('Wheel', 0.25));
    listen('mousemove', (e) => {
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) this.flashed.set('Move', 0.15);
    });
    listen('blur', () => this.held.clear());
  }

  private get step(): Step {
    return CHAPTERS[this.chapter].steps[this.index];
  }

  get done(): boolean {
    return this.doneT >= 0;
  }

  // ============================================================ Ablauf
  start(chapter: number): void {
    this.chapter = Math.max(0, Math.min(CHAPTERS.length - 1, chapter));
    this.index = 0;
    this.closed = false;
    this.clearStep();
    this.game.resetArena();
    const c = CHAPTERS[this.chapter];
    this.game.ui.announce(`Kapitel ${this.chapter + 1} von ${CHAPTERS.length}`, c.name);
    this.enter();
  }

  private enter(): void {
    const s = this.step;
    const c = CHAPTERS[this.chapter];
    this.mem = {};
    this.count = 0;
    this.stepT = 0;
    this.doneT = -1;
    this.pool = null;
    this.removeMarker();

    const q = (sel: string) => this.panel.querySelector(sel) as HTMLElement;
    q('.tp-ico').innerHTML = c.icon;
    q('.tp-chap').textContent = `${this.chapter + 1}/${CHAPTERS.length} · ${c.name}`;
    q('.tp-dots').innerHTML = c.steps.map((_, i) => `<i class="${i < this.index ? 'past' : i === this.index ? 'now' : ''}"></i>`).join('');
    q('.tp-title').textContent = s.title;
    q('.tp-text').innerHTML = s.text;
    q('.tp-extra').innerHTML = s.extra ?? '';
    q('.tp-keys').innerHTML = (s.keys ?? []).map((key) => `<kbd data-key="${key}">${key}</kbd>`).join('');
    q('.tp-tip').textContent = '';
    q('.tp-next').classList.toggle('hidden', !s.info);
    q('.tp-skip').classList.toggle('hidden', !!s.info);
    this.panel.classList.toggle('wide', !!s.wide);
    this.panel.classList.remove('done', 'in');
    void this.panel.offsetWidth;
    this.panel.classList.add('in');
    this.spot(s.spot);
    s.enter?.(this);
    this.drawGoal();
  }

  private next(): void {
    const c = CHAPTERS[this.chapter];
    if (this.index < c.steps.length - 1) {
      this.index++;
      this.enter();
      return;
    }
    updateTutorial((s) => {
      if (!s.done.includes(c.id)) s.done.push(c.id);
    });
    if (this.chapter < CHAPTERS.length - 1) {
      this.start(this.chapter + 1);
      return;
    }
    this.closed = true;
    this.leave('tour');
  }

  /** Die Übung ist geschafft: kurz feiern, dann weiter. */
  complete(): void {
    if (this.doneT >= 0) return;
    this.doneT = 0;
    this.panel.classList.add('done');
    this.spot(undefined);
    this.removeMarker();
    this.game.audio.levelUp();
    const c = CHAPTERS[this.chapter];
    if (this.index === c.steps.length - 1) this.game.ui.banner('KAPITEL GESCHAFFT', c.name);
  }

  set(n: number): void {
    if (this.doneT >= 0) return;
    const goal = this.step.goal ?? 1;
    const v = Math.max(0, Math.min(goal, n));
    if (v === this.count) return;
    this.count = v;
    this.drawGoal();
    if (v >= goal) this.complete();
  }

  add(n = 1): void {
    this.set(this.count + n);
  }

  private drawGoal(): void {
    const s = this.step;
    const el = this.panel.querySelector('.tp-goal') as HTMLElement;
    el.classList.toggle('hidden', !s.goal);
    if (!s.goal) return;
    (el.querySelector('i') as HTMLElement).style.width = `${(this.count / s.goal) * 100}%`;
    el.querySelector('b')!.textContent = s.unit === '%' ? `${this.count} %` : `${this.count} / ${s.goal}${s.unit ? ` ${s.unit}` : ''}`;
  }

  private spot(selector: string | undefined): void {
    this.spotted?.classList.remove('tut-spot');
    this.spotted = selector ? document.querySelector(selector) : null;
    this.spotted?.classList.add('tut-spot');
  }

  private clearStep(): void {
    this.pool = null;
    this.mem = {};
    this.doneT = -1;
    this.spot(undefined);
    this.removeMarker();
  }

  // ============================================================ Jedes Bild
  update(dt: number): void {
    if (this.closed) return;
    const game = this.game;
    const state = game.state;
    // beim Pausieren macht die Anzeige Platz, bei Auswahlfenstern rückt sie nach oben
    this.panel.classList.toggle('away', state === 'paused' || state === 'console' || state === 'dead');
    this.panel.classList.toggle('modal', state === 'levelup' || state === 'weaponpick' || state === 'superpick' || state === 'relicpick');
    this.panel.classList.toggle('working', state === 'mining');
    this.glowKeys(dt);
    this.placeArrow();
    if (state !== 'playing' && state !== 'mining') return;

    const wave = document.getElementById('hud-wave');
    if (wave && wave.textContent !== 'Tutorial') wave.textContent = 'Tutorial';

    this.stepT += dt;
    this.fullShot -= dt;
    const p = game.player;
    if (this.drawing && !p.bowDrawing) {
      if (this.charge >= 0.5) this.shots++;
      if (this.charge >= 0.98) this.fullShot = 2.5;
    }
    this.drawing = p.bowDrawing;
    this.charge = p.bowCharge;

    if (this.doneT >= 0) {
      this.doneT += dt;
      // erst wenn kein Fenster und keine Superattacke mehr dazwischen ist
      if (this.doneT >= DONE_TIME && state === 'playing' && !game.supers.active) this.next();
      return;
    }
    const s = this.step;
    if (!s.xp) {
      p.xp = 0;
      p.pendingLevels = 0;
      p.xpNext = 22;
    }
    if (p.hp < p.stats.maxHp * 0.25) {
      p.heal(p.stats.maxHp);
      game.ui.banner('KEINE SORGE', 'Im Tutorial heilst du dich von selbst');
    }
    this.refill(dt);
    s.update?.(this, dt);
    if (this.stepT > TIP_AFTER && s.tip && this.doneT < 0) {
      const tip = this.panel.querySelector('.tp-tip') as HTMLElement;
      if (!tip.textContent) tip.textContent = `Tipp: ${s.tip}`;
    }
  }

  private glowKeys(dt: number): void {
    for (const [code, t] of this.flashed) {
      if (t - dt <= 0) this.flashed.delete(code);
      else this.flashed.set(code, t - dt);
    }
    for (const el of this.panel.querySelectorAll<HTMLElement>('.tp-keys kbd')) {
      const on = (KEYS[el.dataset.key!] ?? []).some((c) => this.held.has(c) || this.flashed.has(c));
      el.classList.toggle('on', on);
    }
  }

  // ============================================================ Meldungen aus dem Spiel
  onHit(h: Hit): void {
    if (this.doneT < 0) this.step.hit?.(this, h);
  }

  onPerfectDodge(): void {
    if (this.doneT < 0) this.step.perfect?.(this);
  }

  onUpgrade(): void {
    if (this.doneT < 0) this.step.upgrade?.(this);
  }

  onSuperPick(): void {
    if (this.doneT < 0) this.step.superPick?.(this);
  }

  onHarvest(wood: boolean, finished: boolean): void {
    if (this.doneT < 0) this.step.harvest?.(this, wood, finished);
  }

  // ============================================================ Werkzeuge der Übungen
  /** Punkt in `dist` Metern, `deg` Grad neben der Blickrichtung */
  private ahead(dist: number, deg: number): THREE.Vector3 {
    const { world, player, cameraYaw } = this.game;
    const p = player.pos;
    let x = p.x;
    let z = p.z;
    for (let i = 0; i < 12; i++) {
      const a = cameraYaw - (deg * Math.PI) / 180 + (i ? (Math.random() - 0.5) * i * 0.3 : 0);
      const d = dist + (i ? (Math.random() - 0.5) * 3 : 0);
      x = p.x - Math.sin(a) * d;
      z = p.z - Math.cos(a) * d;
      if (world.isFree(x, z, 1.1)) break;
    }
    return new THREE.Vector3(x, world.heightAt(x, z), z);
  }

  /** Weltwinkel leicht rechts der Blickrichtung – dort verdeckt die Tafel nichts */
  viewAngle(): number {
    return -Math.PI / 2 - this.game.cameraYaw + 0.3;
  }

  spawn(type: EnemyType, dist: number, deg: number, opts: { hp?: number; dmg?: number; dummy?: boolean } = {}): Enemy {
    const e = this.game.spawnEnemyAt(type, this.ahead(dist, deg), {}, true);
    if (opts.hp) e.maxHp = e.hp = opts.hp;
    e.damage *= opts.dmg ?? 0.5;
    e.dummy = !!opts.dummy;
    return e;
  }

  /** Übungspuppen, die nachwachsen */
  dummies(n: number, dist: number, hp: number): void {
    this.clearEnemies();
    this.pool = { n, dist, hp, list: [], wait: 0 };
    for (let i = 0; i < n; i++) this.addDummy(i);
  }

  private addDummy(i: number): void {
    const pool = this.pool!;
    const deg = (i - (pool.n - 1) / 2) * (pool.dist > 8 ? 16 : 34);
    pool.list[i] = this.spawn('grunt', pool.dist, deg, { hp: pool.hp, dummy: true });
  }

  private refill(dt: number): void {
    const pool = this.pool;
    if (!pool) return;
    const gone = pool.list.findIndex((e) => e.dead || Math.hypot(e.pos.x - this.game.player.pos.x, e.pos.z - this.game.player.pos.z) > pool.dist + 16);
    if (gone < 0) {
      pool.wait = 1;
      return;
    }
    pool.wait -= dt;
    if (pool.wait > 0) return;
    pool.wait = 0.4;
    if (!pool.list[gone].dead) pool.list[gone].vanish();
    this.addDummy(gone);
  }

  clearEnemies(): void {
    this.pool = null;
    for (const e of this.game.enemies.list) if (!e.dead) e.vanish();
    this.game.bosses.hazards.clear();
    this.game.projectiles.clear();
  }

  orb(dist: number, deg: number): void {
    this.game.pickups.spawnOrb(this.ahead(dist, deg), 'heal', 0.2);
  }

  /** Warnfläche unter dem Spieler; wer draußen ist, wenn sie zuschlägt, ist entkommen. */
  zone(r: number, delay: number, escaped?: () => void): void {
    const p = this.game.player.pos;
    let hit = false;
    this.game.bosses.hazards.circle({
      x: p.x,
      z: p.z,
      r,
      delay,
      color: 0xff3b4e,
      damage: 8,
      owner: null,
      onHit: () => (hit = true),
      onImpact: () => {
        this.game.effects.ring(p, 0xff3b4e, 0.3, r, 0.4, 0.8, true);
        // erst nach dem Trefferversuch auswerten
        queueMicrotask(() => {
          if (hit) this.game.ui.banner('GETROFFEN', 'Noch einmal – raus aus der Fläche');
          else if (!this.closed) escaped?.();
        });
      },
    });
  }

  // ---- Wegpunkt
  marker(dist: number, deg: number): void {
    this.removeMarker();
    const pos = this.ahead(dist, deg);
    const group = new THREE.Group();
    const pillar = lightPillar(0x6fe7c8, 0.9);
    pillar.scale.set(0.7, 9, 0.7);
    const disc = runeDisc(0x6fe7c8, 0.9, 1.6);
    disc.position.y = 0.15;
    disc.scale.setScalar(2.2);
    group.add(pillar, disc);
    group.position.copy(pos);
    this.game.scene.add(group);
    this.beacon = { group, pillar, disc };
  }

  markerReached(radius: number): boolean {
    const b = this.beacon;
    if (!b) return false;
    const p = this.game.player.pos;
    if (Math.hypot(b.group.position.x - p.x, b.group.position.z - p.z) > radius) return false;
    this.game.effects.ring(b.group.position, 0x6fe7c8, 0.5, 5, 0.6, 0.9, true);
    this.removeMarker();
    return true;
  }

  private removeMarker(): void {
    const b = this.beacon;
    this.arrow.classList.add('hidden');
    if (!b) return;
    this.game.scene.remove(b.group);
    (b.pillar.material as THREE.Material).dispose();
    (b.disc.material as THREE.Material).dispose();
    this.beacon = null;
  }

  /** Pfeil zum Wegpunkt, auch wenn er hinter einem liegt */
  private placeArrow(): void {
    const b = this.beacon;
    const show = !!b && this.game.state === 'playing';
    this.arrow.classList.toggle('hidden', !show);
    if (!b || !show) return;
    (b.pillar.material as THREE.ShaderMaterial).uniforms.uTime.value += 0.016;
    b.disc.rotation.y += 0.012;
    const cam = this.game.camera;
    this.tmp.copy(b.group.position).setY(b.group.position.y + 3).applyMatrix4(cam.matrixWorldInverse);
    const behind = this.tmp.z > -0.1;
    this.tmp.applyMatrix4(cam.projectionMatrix);
    let { x, y } = this.tmp;
    if (behind) {
      x = -x || 1;
      y = -1;
    }
    const off = behind || Math.abs(x) > 0.85 || Math.abs(y) > 0.7;
    if (off) {
      const k = Math.max(Math.abs(x) / 0.85, Math.abs(y) / 0.55, 1);
      x /= k;
      y /= k;
    }
    this.arrow.classList.toggle('edge', off);
    this.arrow.style.left = `${((x + 1) / 2) * 100}%`;
    this.arrow.style.top = `${((1 - y) / 2) * 100}%`;
    this.arrow.style.setProperty('--a', `${Math.atan2(x * window.innerWidth, y * window.innerHeight)}rad`);
    const p = this.game.player.pos;
    this.arrow.querySelector('span')!.textContent = `${Math.round(Math.hypot(b.group.position.x - p.x, b.group.position.z - p.z))} m`;
  }

  dispose(): void {
    this.clearStep();
    for (const f of this.off) f();
    this.panel.remove();
    this.arrow.remove();
    document.body.classList.remove('in-tutorial');
  }
}
