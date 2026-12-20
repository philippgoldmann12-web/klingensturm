import * as THREE from 'three';
import type { Game } from './game';
import { material, type NodeId } from './meta';
import { TAU, clamp } from './math';
import { makeGlowTexture } from './textures';
import './forge.css';

/**
 * Gemeinsames Gerüst der Sammel-Minispiele (Erz abbauen, Bäume fällen): eigene
 * 3D-Bühne über dem eingefrorenen Spielbild, Kopfzeile, Splitter und Funken,
 * Beutekarte und Schließen.
 */

export interface RewardLine {
  label: string;
  n: number;
  won: boolean;
}

interface Debris {
  obj: THREE.Object3D;
  mat: THREE.Material | null;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  t: number;
  life: number;
  gravity: number;
  size: number;
  kind: 'spark' | 'puff' | 'chip';
  floor: number;
}

/** Sekunden zwischen Fund und Rückkehr ins Spiel */
const CLOSE_AFTER = 0.55;
/** so weit entfernte Gegner werden gemeldet */
const THREAT_RANGE = 14;

export const factor = (n: number) => `×${n.toFixed(1).replace('.', ',')}`;

export abstract class Minigame {
  protected scene = new THREE.Scene();
  protected camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 80);
  protected stage = new THREE.Group();
  protected rays = new THREE.Group();
  protected glow: THREE.Sprite;
  protected backdrop: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  protected glowTex = makeGlowTexture();
  protected light = new THREE.PointLight(0xffffff, 12, 10, 1.6);
  protected ray = new THREE.Raycaster();
  protected mouse = new THREE.Vector2(0.1, -0.1);
  protected overlay: HTMLElement;
  protected time = 0;
  protected shake = 0;
  /** Sekunden seit der Beute; < 0 = noch am Arbeiten */
  protected revealT = -1;
  protected kind: NodeId = 'glut';
  private scale = 1;
  /** Die Arbeit ist entschieden – Abbrechen geht nicht mehr */
  private committed = false;
  /** Fenster ohne Fokus: das Minispiel wartet */
  private away = false;
  /** Läuft draußen die Welt weiter, während man arbeitet? */
  readonly risky: boolean = false;
  /** Tempo der Welt, solange gearbeitet wird (nur bei riskanter Arbeit) */
  readonly worldSpeed: number = 0;
  private danger: HTMLElement | null = null;
  private lastHp = 0;
  /** Zulage auf den Ertrag für riskante Arbeit */
  protected readonly bonus: number = 1;
  private debris: Debris[] = [];
  private done: ((finished: boolean, aborted: boolean) => void) | null = null;
  private chipGeo = new THREE.TetrahedronGeometry(0.085);

  constructor(
    protected game: Game,
    opts: { cls: string; kicker: string; hint: string },
  ) {
    this.overlay = document.createElement('div');
    this.overlay.className = `mine ${opts.cls} hidden`;
    this.overlay.innerHTML = `
      <div class="mine-head">
        <div class="mine-kicker">${opts.kicker}</div>
        <h2 class="mine-title"></h2>
        <div class="mine-bar"><i></i></div>
        <div class="mine-bonus"></div>
      </div>
      <div class="mine-hint">${opts.hint}</div>
      <div class="mine-floats"></div>
      <div class="mine-flash"></div>
      <button class="mine-abort" type="button">Abbrechen <kbd>Esc</kbd></button>
    `;
    document.body.appendChild(this.overlay);

    this.overlay.addEventListener('pointermove', (e) => this.setMouse(e));
    this.overlay.addEventListener('pointerdown', (e) => {
      this.away = false;
      if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      this.setMouse(e);
      if (this.isOpen && this.revealT < 0) this.press();
    });
    this.overlay.addEventListener('contextmenu', (e) => e.preventDefault());
    this.q('.mine-abort').addEventListener('click', () => this.close(false));
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || game.state !== 'mining' || e.repeat) return;
      this.away = false;
      if (e.code === 'Escape') {
        // das Spiel darf dasselbe Esc nicht noch als „Pause“ verstehen
        e.stopImmediatePropagation();
        if (!this.committed) this.close(true);
      } else if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyE') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (this.revealT < 0 && e.code === 'Space') this.press();
      }
    });

    window.addEventListener('blur', () => (this.away = true));
    window.addEventListener('focus', () => (this.away = false));

    this.backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 34),
      new THREE.MeshBasicMaterial({
        map: backdropTexture([
          [0, 'rgba(30,22,40,0.82)'],
          [0.45, 'rgba(12,10,18,0.9)'],
          [1, 'rgba(3,3,7,0.95)'],
        ]),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.backdrop.position.z = -7;
    this.backdrop.renderOrder = -10;
    this.scene.add(this.backdrop);
    this.scene.add(new THREE.HemisphereLight(0xc8d0ff, 0x2a1c20, 1.3));
    const sun = new THREE.DirectionalLight(0xffe6c4, 2.6);
    sun.position.set(-3, 4, 6);
    this.scene.add(sun);
    this.scene.add(this.light);

    for (let i = 0; i < 9; i++) {
      const r = new THREE.Mesh(
        new THREE.PlaneGeometry(0.34, 6),
        new THREE.MeshBasicMaterial({ map: this.glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      r.rotation.z = (i / 9) * Math.PI;
      this.rays.add(r);
    }
    this.rays.position.z = -0.8;
    this.stage.add(this.rays);
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.2 }));
    this.glow.position.set(0, 0.1, -0.9);
    this.stage.add(this.glow);
    this.scene.add(this.stage);
  }

  get isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  protected q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.overlay.querySelector(sel) as T;
  }

  /** `scale` = Ertragsfaktor aus Welle und Schwierigkeit. */
  open(kind: NodeId, scale: number, done: (finished: boolean, aborted: boolean) => void): void {
    const def = material(kind);
    this.kind = kind;
    this.scale = scale;
    this.done = done;
    this.revealT = -1;
    this.committed = false;
    this.away = false;
    this.shake = 0;
    this.time = 0;
    this.overlay.style.setProperty('--c', `#${def.color.toString(16).padStart(6, '0')}`);
    this.overlay.classList.remove('hidden');
    this.overlay.classList.toggle('risky', this.risky);
    this.q('.mine-title').textContent = def.name;
    this.q('.mine-abort').classList.remove('hidden');
    this.q('.mine-hint').classList.remove('hidden');
    this.q('.mine-floats').innerHTML = '';
    this.light.color.setHex(def.color);
    (this.glow.material as THREE.SpriteMaterial).color.setHex(def.color);
    for (const r of this.rays.children) {
      const m = (r as THREE.Mesh).material as THREE.MeshBasicMaterial;
      m.color.setHex(def.color);
      m.opacity = 0;
    }
    this.stage.position.set(0, 0, 0);
    this.clearDebris();
    this.resize();
    this.lastHp = this.game.player.hp;
    this.danger?.classList.remove('hidden', 'close');
    this.start(def.color);
  }

  /**
   * Draußen wird weitergekämpft: Lebensbalken, Warnung und Treffer-Blitz, und
   * die Bühne wird am Rand durchsichtig, damit man die Horde kommen sieht.
   */
  protected addDanger(): void {
    this.danger = document.createElement('div');
    this.danger.className = 'mine-danger';
    this.danger.innerHTML = `<div class="md-hurt"></div><div class="md-panel"><div class="md-hp"><i></i><b></b></div><div class="md-threat"></div></div>`;
    this.overlay.prepend(this.danger);
    // in der Mitte dunkel, am Rand durchsichtig
    // (sichtbar ist von der Fläche nur etwa das innere Drittel)
    this.backdrop.material.map?.dispose();
    this.backdrop.material.map = backdropTexture([
      [0, 'rgba(22,16,30,0.9)'],
      [0.13, 'rgba(14,11,20,0.8)'],
      [0.32, 'rgba(6,6,12,0.3)'],
      [1, 'rgba(3,3,7,0.3)'],
    ]);
  }

  private watch(): void {
    const danger = this.danger;
    if (!danger) return;
    const { player, enemies } = this.game;
    danger.classList.toggle('hidden', this.revealT >= 0);
    const max = player.stats.maxHp;
    (danger.querySelector('.md-hp i') as HTMLElement).style.transform = `scaleX(${clamp(player.hp / max, 0, 1).toFixed(3)})`;
    danger.querySelector('.md-hp b')!.textContent = `${Math.ceil(player.hp)} / ${Math.round(max)}`;
    if (player.hp < this.lastHp - 0.5) {
      const hurt = danger.querySelector('.md-hurt') as HTMLElement;
      hurt.classList.remove('go');
      void hurt.offsetWidth;
      hurt.classList.add('go');
      this.shake = Math.max(this.shake, 0.3);
    }
    this.lastHp = player.hp;

    let count = 0;
    let nearest = Infinity;
    for (const e of enemies.list) {
      if (e.gone || e.dormant) continue;
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
      if (d > THREAT_RANGE) continue;
      count++;
      if (d < nearest) nearest = d;
    }
    const el = danger.querySelector('.md-threat') as HTMLElement;
    const text = count ? `${count} Gegner nah · nächster ${Math.max(0, Math.round(nearest))} m` : 'Noch ist die Luft rein';
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('near', count > 0);
    danger.classList.toggle('close', nearest < 4);
  }

  /** Solange gearbeitet wird, läuft draußen die Welt (nur bei riskanter Arbeit) */
  get worldRuns(): boolean {
    return this.risky && this.isOpen && !this.away && this.revealT < 0;
  }

  /** Bühne für einen neuen Durchgang aufbauen */
  protected abstract start(color: number): void;
  /** Ein Bild weiter */
  protected abstract frame(dt: number): void;
  /** Linksklick oder Leertaste während der Arbeit */
  protected abstract press(): void;
  /** Alles wegräumen, was `start` angelegt hat */
  protected abstract clearStage(): void;

  /** Ab hier zählt die Arbeit: der Rest ist nur noch Schauspiel. */
  protected commit(): void {
    this.committed = true;
    this.q('.mine-abort').classList.add('hidden');
  }

  /** Die Arbeit ist getan: Beute gutschreiben, kurz zeigen und zurück in den Kampf. */
  protected finish(lines: RewardLine[]): void {
    if (this.revealT >= 0) return;
    this.revealT = 0;
    const flash = this.q('.mine-flash');
    flash.classList.remove('go');
    void flash.offsetWidth;
    flash.classList.add('go');
    this.q('.mine-hint').classList.add('hidden');
    this.q('.mine-abort').classList.add('hidden');

    // sofort gutschreiben – auch wenn man gleich wegklickt
    const base = lines.reduce((a, l) => a + (l.won ? l.n : 0), 0);
    // auch auf leichten Stufen muss ein gewonnener Bonus mindestens ein Stück bringen
    const sure = lines[0]?.won ? lines[0].n : 0;
    const scale = this.scale * this.bonus;
    const n = Math.max(1, Math.round(base * scale), Math.round(sure * scale) + (base > sure ? 1 : 0));
    this.game.collectMaterial(this.kind, n);
    this.game.ui.lootToast(this.kind, n);
  }

  protected yieldChip(): string {
    return (
      `<span class="mb-yield" title="Wächst mit Welle und Schwierigkeit">Ertrag <b>${factor(this.scale)}</b></span>` +
      (this.bonus > 1 ? `<span class="mb-danger" title="Die Horde läuft beim Abbauen weiter">Gefahrenzulage <b>${factor(this.bonus)}</b></span>` : '')
    );
  }

  protected progress(k: number, label: string): void {
    this.q('.mine-bar i').style.width = `${clamp(k, 0, 1) * 100}%`;
    this.q('.mine-bar').setAttribute('data-label', label);
  }

  close(viaEscape: boolean): void {
    if (!this.isOpen) return;
    const finished = this.revealT >= 0;
    this.overlay.classList.add('hidden');
    this.clearStage();
    this.clearDebris();
    const done = this.done;
    this.done = null;
    done?.(finished, viaEscape);
  }

  /** Ohne Rückmeldung zumachen (Runde vorbei) */
  abort(): void {
    this.done = null;
    if (this.isOpen) this.close(false);
  }

  private resize(): void {
    const aspect = window.innerWidth / window.innerHeight;
    if (Math.abs(aspect - this.camera.aspect) > 0.001) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  update(dt: number): void {
    if (!this.isOpen || this.away) return;
    this.time += dt;
    this.resize();
    this.watch();
    this.frame(dt);

    if (this.revealT >= 0) {
      this.revealT += dt;
      const k = clamp(this.revealT / 0.8, 0, 1);
      this.rays.rotation.z += dt * 0.35;
      this.rays.children.forEach((r, i) => {
        ((r as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = k * (0.24 + Math.sin(this.time * 4 + i * 1.7) * 0.12);
      });
    }

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.t += dt;
      d.vel.y -= d.gravity * dt;
      d.obj.position.addScaledVector(d.vel, dt);
      const left = 1 - d.t / d.life;
      if (d.kind === 'spark') d.obj.scale.setScalar(d.size * Math.max(0, left));
      else if (d.kind === 'puff') {
        (d.mat as THREE.SpriteMaterial).opacity = 0.4 * Math.max(0, left);
        d.obj.scale.setScalar(d.size * (1 + d.t * 2.5));
      } else {
        if (d.obj.position.y < d.floor && d.vel.y < 0) {
          d.obj.position.y = d.floor;
          d.vel.y *= -0.35;
          d.vel.x *= 0.6;
          d.vel.z *= 0.6;
          d.spin.multiplyScalar(0.5);
        }
        d.obj.rotation.x += d.spin.x * dt;
        d.obj.rotation.y += d.spin.y * dt;
        d.obj.scale.setScalar(d.size * clamp(left * 2.5, 0, 1));
      }
      if (d.t >= d.life) {
        this.dropDebris(d);
        this.debris.splice(i, 1);
      }
    }

    this.shake = Math.max(0, this.shake - dt * 1.1);
    this.stage.position.set((Math.random() - 0.5) * this.shake * 0.5, (Math.random() - 0.5) * this.shake * 0.5, 0);
    this.stage.updateMatrixWorld(true);

    // der Fund blitzt kurz auf, dann geht es von selbst weiter
    if (this.revealT >= CLOSE_AFTER) this.close(false);
  }

  /** Über dem eingefrorenen Spielbild zeichnen. */
  render(renderer: THREE.WebGLRenderer): void {
    if (!this.isOpen) return;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = auto;
  }

  // ============================================================ Kleinkram
  private setMouse(e: PointerEvent): void {
    this.mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  }

  /** Bildschirmpunkt (px) eines Punkts auf der Bühne */
  protected screenOf(at: THREE.Vector3): { x: number; y: number } {
    const s = at.clone().project(this.camera);
    return { x: ((s.x + 1) / 2) * window.innerWidth, y: ((1 - s.y) / 2) * window.innerHeight };
  }

  protected float(at: THREE.Vector3, text: string, cls: string): void {
    const s = this.screenOf(at);
    const el = document.createElement('div');
    el.className = `mine-float ${cls}`;
    el.textContent = text;
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    this.q('.mine-floats').appendChild(el);
    window.setTimeout(() => el.remove(), 900);
  }

  private addDebris(d: Debris): void {
    this.scene.add(d.obj);
    this.debris.push(d);
  }

  protected sparks(at: THREE.Vector3, n: number, color: number): void {
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.glowTex, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false });
      const obj = new THREE.Sprite(mat);
      obj.position.copy(at);
      const size = 0.1 + Math.random() * 0.14;
      obj.scale.setScalar(size);
      const a = Math.random() * TAU;
      const sp = 2 + Math.random() * 4.5;
      this.addDebris({ obj, mat, vel: new THREE.Vector3(Math.cos(a) * sp, Math.sin(a) * sp + 1.5, Math.random() * 2), spin: new THREE.Vector3(), t: 0, life: 0.25 + Math.random() * 0.3, gravity: 11, size, kind: 'spark', floor: -99 });
    }
  }

  protected puff(at: THREE.Vector3, color: number, size: number): void {
    const mat = new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, depthWrite: false, opacity: 0.4 });
    const obj = new THREE.Sprite(mat);
    obj.position.set(at.x + (Math.random() - 0.5) * 0.6, at.y + (Math.random() - 0.5) * 0.6, at.z + 0.4);
    obj.scale.setScalar(size);
    this.addDebris({ obj, mat, vel: new THREE.Vector3((Math.random() - 0.5) * 2, Math.random(), Math.random()), spin: new THREE.Vector3(), t: 0, life: 0.55, gravity: 0, size, kind: 'puff', floor: -99 });
  }

  /** Fliegender Span oder Splitter. Das Material gehört dem Aufrufer. */
  protected chip(at: THREE.Vector3, vel: THREE.Vector3, mat: THREE.Material, size: number, life: number, floor = -99): void {
    const obj = new THREE.Mesh(this.chipGeo, mat);
    obj.position.copy(at);
    obj.scale.setScalar(size);
    this.addDebris({ obj, mat: null, vel, spin: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12), t: 0, life, gravity: 13, size, kind: 'chip', floor });
  }

  private dropDebris(d: Debris): void {
    this.scene.remove(d.obj);
    d.mat?.dispose();
  }

  private clearDebris(): void {
    for (const d of this.debris) this.dropDebris(d);
    this.debris.length = 0;
  }
}

export function backdropTexture(stops: [number, string][]): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(128, 128, 6, 128, 128, 128);
  for (const [at, color] of stops) r.addColorStop(at, color);
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
