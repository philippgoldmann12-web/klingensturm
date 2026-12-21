import type { Game } from './game';
import { heroIcon } from './heroIcons';
import { icon } from './icons';
import { isTouchDevice } from './settings';
import { superById } from './supers';
import { weaponById } from './weapons';
import './touch.css';

/**
 * Multi-Touch-Steuerung für Smartphones & Tablets:
 * - Links: virtueller Analog-Stick (gleitet zum ersten Daumendruck)
 * - Freie Fläche + Ziehen auf Bogen/Schwert: Kamera drehen & beim Spannen zielen
 * - Rechts: Nahkampf (Tippen/Halten), Fernkampf (Halten & Zielen), Ausweichen,
 *   Heldenfähigkeit, Superattacke sowie ein Kontext-Knopf zum Sammeln/Öffnen
 * - Oben links: Pause-Knopf
 */

const STICK_RADIUS = 52;
const STICK_DEADZONE = 6;
const LOOK_SCALE_X = 1.45;
const LOOK_SCALE_Y = 1.3;
const AIM_DRAG_SCALE_X = 1.25;
const AIM_DRAG_SCALE_Y = 1.15;

export class TouchControls {
  private root: HTMLDivElement;
  private lookEl: HTMLDivElement;
  private stickZone: HTMLDivElement;
  private stickBase: HTMLDivElement;
  private stickKnob: HTMLDivElement;

  private btnPause: HTMLButtonElement;
  private btnMelee: HTMLButtonElement;
  private btnRanged: HTMLButtonElement;
  private btnDash: HTMLButtonElement;
  private btnHero: HTMLButtonElement;
  private btnSuper: HTMLButtonElement;
  private btnInteract: HTMLButtonElement;

  private active = false;
  private visible = false;

  private stickId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;

  private lookId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  private meleeId: number | null = null;
  private meleeLastX = 0;
  private meleeLastY = 0;

  private rangedId: number | null = null;
  private rangedLastX = 0;
  private rangedLastY = 0;

  private lastMeleeId = '';
  private lastRangedId = '';
  private lastHeroId = '';
  private lastSuperId = '';

  constructor(private game: Game) {
    this.root = document.createElement('div');
    this.root.className = 'touch-hud hidden';
    this.root.innerHTML = `
      <div class="tc-look" aria-hidden="true"></div>

      <button type="button" class="tc-pause" aria-label="Pause" title="Pause">
        <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.5"/><rect x="14" y="5" width="4" height="14" rx="1.5"/></svg>
      </button>

      <div class="tc-stick-zone" aria-hidden="true">
        <div class="tc-stick-base">
          <div class="tc-stick-knob"></div>
        </div>
      </div>

      <button type="button" class="tc-interact hidden" aria-label="Interagieren">
        <span class="tci-icon">${icon('ui-anvil')}</span>
        <span class="tci-label">Sammeln</span>
      </button>

      <div class="tc-actions">
        <button type="button" class="tc-btn tc-super hidden" aria-label="Superattacke">
          <span class="tc-ring"></span>
          <span class="tc-ico">${icon('ui-super')}</span>
          <span class="tc-tag">Super</span>
        </button>

        <button type="button" class="tc-btn tc-hero hidden" aria-label="Heldenfähigkeit">
          <span class="tc-ico"></span>
          <span class="tc-tag">Kraft</span>
        </button>

        <button type="button" class="tc-btn tc-ranged" aria-label="Fernkampf">
          <span class="tc-ring"></span>
          <span class="tc-ico"></span>
          <span class="tc-tag">Fern</span>
        </button>

        <button type="button" class="tc-btn tc-dash" aria-label="Ausweichen">
          <span class="tc-ico">${icon('ui-dash')}</span>
          <span class="tc-tag">Sprint</span>
        </button>

        <button type="button" class="tc-btn tc-melee" aria-label="Nahkampf">
          <span class="tc-ring"></span>
          <span class="tc-ico"></span>
          <span class="tc-tag">Angriff</span>
        </button>
      </div>
    `;
    document.body.appendChild(this.root);

    const q = <T extends HTMLElement>(s: string) => this.root.querySelector(s) as T;
    this.lookEl = q('.tc-look');
    this.stickZone = q('.tc-stick-zone');
    this.stickBase = q('.tc-stick-base');
    this.stickKnob = q('.tc-stick-knob');
    this.btnPause = q('.tc-pause');
    this.btnMelee = q('.tc-melee');
    this.btnRanged = q('.tc-ranged');
    this.btnDash = q('.tc-dash');
    this.btnHero = q('.tc-hero');
    this.btnSuper = q('.tc-super');
    this.btnInteract = q('.tc-interact');

    this.bindStick();
    this.bindLook();
    this.bindButtons();

    if (isTouchDevice()) this.enable();
    // Auch auf Hybrid-Geräten (Tablet mit Tastatur) beim ersten Touch einschalten
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch' && !this.active) this.enable();
      },
      { passive: true, capture: true },
    );
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
  }

  get enabled(): boolean {
    return this.active;
  }

  enable(): void {
    if (this.active) return;
    this.active = true;
    document.body.classList.add('touch-ui');
    this.game.input.touchMode = true;
    this.game.input.allowUnlocked = true;
  }

  private bindStick(): void {
    const zone = this.stickZone;
    zone.addEventListener('pointerdown', (e) => {
      if (this.stickId !== null) return;
      e.preventDefault();
      this.stickId = e.pointerId;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        /* synthetische oder bereits beendete Pointer */
      }
      const rect = zone.getBoundingClientRect();
      const pad = STICK_RADIUS + 14;
      const lx = Math.max(pad, Math.min(rect.width - pad, e.clientX - rect.left));
      const ly = Math.max(pad, Math.min(rect.height - pad, e.clientY - rect.top));
      this.stickOriginX = rect.left + lx;
      this.stickOriginY = rect.top + ly;
      this.stickBase.classList.add('active');
      this.stickBase.style.left = `${lx}px`;
      this.stickBase.style.top = `${ly}px`;
      this.stickBase.style.bottom = 'auto';
      this.updateStick(e.clientX, e.clientY);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickId) return;
      e.preventDefault();
      this.updateStick(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.resetStick();
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  private updateStick(cx: number, cy: number): void {
    const dx = cx - this.stickOriginX;
    const dy = cy - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, STICK_RADIUS);
    const nx = dist > 0.001 ? dx / dist : 0;
    const ny = dist > 0.001 ? dy / dist : 0;
    this.stickKnob.style.transform = `translate(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px)`;
    if (dist < STICK_DEADZONE) {
      this.game.input.setMove(0, 0);
      return;
    }
    const mag = Math.min(1, (dist - STICK_DEADZONE) / (STICK_RADIUS - STICK_DEADZONE));
    this.game.input.setMove(nx * mag, -ny * mag);
  }

  private resetStick(): void {
    this.stickId = null;
    this.stickBase.classList.remove('active');
    this.stickBase.style.left = '';
    this.stickBase.style.top = '';
    this.stickBase.style.bottom = '';
    this.stickKnob.style.transform = '';
    this.game.input.setMove(0, 0);
  }

  private bindLook(): void {
    const el = this.lookEl;
    el.addEventListener('pointerdown', (e) => {
      if (this.lookId !== null) return;
      e.preventDefault();
      this.lookId = e.pointerId;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* synthetische oder bereits beendete Pointer */
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLastX;
      const dy = e.clientY - this.lookLastY;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.game.input.addLook(dx * LOOK_SCALE_X, dy * LOOK_SCALE_Y);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId === this.lookId) this.lookId = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private bindButtons(): void {
    // Pause
    this.btnPause.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.releaseAll();
      this.game.pauseFromUi();
    });

    // Nahkampf (Tippen = Kombo, Halten = Spezialangriff, Ziehen = Kamera mitdrehen)
    this.btnMelee.addEventListener('pointerdown', (e) => {
      if (this.meleeId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.meleeId = e.pointerId;
      this.meleeLastX = e.clientX;
      this.meleeLastY = e.clientY;
      try {
        this.btnMelee.setPointerCapture(e.pointerId);
      } catch {
        /* synthetische oder bereits beendete Pointer */
      }
      this.btnMelee.classList.add('pressed');
      this.game.input.setLeft(true);
    });
    this.btnMelee.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.meleeId) return;
      e.preventDefault();
      const dx = e.clientX - this.meleeLastX;
      const dy = e.clientY - this.meleeLastY;
      this.meleeLastX = e.clientX;
      this.meleeLastY = e.clientY;
      this.game.input.addLook(dx * AIM_DRAG_SCALE_X, dy * AIM_DRAG_SCALE_Y);
    });
    const endMelee = (e: PointerEvent) => {
      if (e.pointerId !== this.meleeId) return;
      this.meleeId = null;
      this.btnMelee.classList.remove('pressed');
      this.game.input.setLeft(false);
    };
    this.btnMelee.addEventListener('pointerup', endMelee);
    this.btnMelee.addEventListener('pointercancel', endMelee);

    // Fernkampf (Halten = Zielen + Spannen, Ziehen = Fadenkreuz steuern, Loslassen = Schuss)
    this.btnRanged.addEventListener('pointerdown', (e) => {
      if (this.rangedId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.rangedId = e.pointerId;
      this.rangedLastX = e.clientX;
      this.rangedLastY = e.clientY;
      try {
        this.btnRanged.setPointerCapture(e.pointerId);
      } catch {
        /* synthetische oder bereits beendete Pointer */
      }
      this.btnRanged.classList.add('pressed');
      this.game.input.setRight(true);
    });
    this.btnRanged.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.rangedId) return;
      e.preventDefault();
      const dx = e.clientX - this.rangedLastX;
      const dy = e.clientY - this.rangedLastY;
      this.rangedLastX = e.clientX;
      this.rangedLastY = e.clientY;
      this.game.input.addLook(dx * AIM_DRAG_SCALE_X, dy * AIM_DRAG_SCALE_Y);
    });
    const endRanged = (e: PointerEvent) => {
      if (e.pointerId !== this.rangedId) return;
      this.rangedId = null;
      this.btnRanged.classList.remove('pressed');
      this.game.input.setRight(false);
    };
    this.btnRanged.addEventListener('pointerup', endRanged);
    this.btnRanged.addEventListener('pointercancel', endRanged);

    // Ausweichen
    const tap = (btn: HTMLButtonElement, code: string) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('pressed');
        this.game.input.tapKey(code);
      });
      const up = () => btn.classList.remove('pressed');
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
    };
    tap(this.btnDash, 'Space');
    tap(this.btnHero, 'KeyR');
    tap(this.btnSuper, 'KeyQ');
    tap(this.btnInteract, 'KeyE');
  }

  releaseAll(): void {
    this.resetStick();
    this.lookId = null;
    if (this.meleeId !== null) {
      this.meleeId = null;
      this.btnMelee.classList.remove('pressed');
    }
    if (this.rangedId !== null) {
      this.rangedId = null;
      this.btnRanged.classList.remove('pressed');
    }
    this.game.input.clearVirtual();
  }

  /** Synchronisiert Sichtbarkeit, Icons, Ladebalken und Kontext-Knöpfe pro Frame. */
  update(): void {
    if (!this.active) return;
    const show = this.game.state === 'playing' && !this.game.player.dead;
    if (show !== this.visible) {
      this.visible = show;
      this.root.classList.toggle('hidden', !show);
      if (!show) this.releaseAll();
    }
    if (!show) return;

    const p = this.game.player;

    // Waffen-Icons auf Nahkampf- und Fernkampf-Taste
    const mDef = weaponById(p.inventory[p.meleeIdx] ?? 'sword');
    if (mDef.id !== this.lastMeleeId) {
      this.lastMeleeId = mDef.id;
      this.btnMelee.style.setProperty('--bc', `#${mDef.color.toString(16).padStart(6, '0')}`);
      this.btnMelee.querySelector('.tc-ico')!.innerHTML = icon(mDef.icon);
    }
    const rDef = weaponById(p.inventory[p.rangedIdx] ?? 'bow');
    if (rDef.id !== this.lastRangedId) {
      this.lastRangedId = rDef.id;
      this.btnRanged.style.setProperty('--bc', `#${rDef.color.toString(16).padStart(6, '0')}`);
      this.btnRanged.querySelector('.tc-ico')!.innerHTML = icon(rDef.icon);
    }

    // Laderinge für Schwert & Bogen
    this.btnMelee.style.setProperty('--p', Math.max(0, Math.min(1, p.swordCharge)).toFixed(3));
    this.btnMelee.classList.toggle('charging', p.swordCharge > 0.01);
    this.btnRanged.style.setProperty('--p', Math.max(0, Math.min(1, p.bowCharge)).toFixed(3));
    this.btnRanged.classList.toggle('charging', p.bowDrawing);
    this.btnRanged.classList.toggle('ready', p.bowDrawing && p.rangedReady);

    // Sprint bereit?
    this.btnDash.classList.toggle('ready', p.dashCdT <= 0);

    // Heldenfähigkeit (nur wenn der Held eine R-Fähigkeit hat)
    const hDef = this.game.hero.def;
    const hasHeroSkill = hDef.id !== 'ritter';
    this.btnHero.classList.toggle('hidden', !hasHeroSkill);
    if (hasHeroSkill) {
      if (hDef.id !== this.lastHeroId) {
        this.lastHeroId = hDef.id;
        this.btnHero.style.setProperty('--bc', `#${hDef.color.toString(16).padStart(6, '0')}`);
        this.btnHero.querySelector('.tc-ico')!.innerHTML = heroIcon(hDef.id);
        this.btnHero.querySelector('.tc-tag')!.textContent = hDef.mechanic.name.split(' ')[0];
      }
      this.btnHero.classList.toggle('ready', this.game.hero.abilityReady);
    }

    // Superattacke
    const sup = this.game.supers;
    this.btnSuper.classList.toggle('hidden', !sup.owned);
    if (sup.owned) {
      if (sup.owned !== this.lastSuperId) {
        this.lastSuperId = sup.owned;
        const sDef = superById(sup.owned);
        this.btnSuper.style.setProperty('--bc', `#${sDef.color.toString(16).padStart(6, '0')}`);
        this.btnSuper.querySelector('.tc-ico')!.innerHTML = icon(sDef.icon);
      }
      this.btnSuper.style.setProperty('--p', Math.max(0, Math.min(1, sup.ratio)).toFixed(3));
      this.btnSuper.classList.toggle('ready', sup.ready);
      this.btnSuper.classList.toggle('charging', sup.ratio > 0 && !sup.ready);
    }

    // Kontext-Knopf (Sammeln / Ort nutzen)
    const kind = this.game.interactKind;
    this.btnInteract.classList.toggle('hidden', !kind);
    if (kind) {
      const lbl = this.btnInteract.querySelector('.tci-label')!;
      lbl.textContent = kind === 'landmark' ? 'Öffnen' : 'Sammeln';
    }
  }
}
