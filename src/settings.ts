import './settings.css';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export type ShakeLevel = 0 | 0.5 | 1;

export interface GameSettings {
  masterVolume: number;
  sfxVolume: number;
  ambienceVolume: number;
  musicVolume: number;
  muted: boolean;
  /** Faktor auf die Grund-Mausempfindlichkeit (1.0 = Standard) */
  sensitivity: number;
  /** Sichtfeld in Grad (Standard 62) */
  fov: number;
  shake: ShakeLevel;
  damageNumbers: boolean;
  quality: QualityLevel;
  /** Auflösung bei Rucklern automatisch senken */
  autoScale: boolean;
  showFps: boolean;
}

export const BASE_SENSITIVITY = 0.0022;
const STORAGE_KEY = 'klingensturm.settings';
const LEGACY_SHAKE_KEY = 'klingensturm.shake';

export const DEFAULT_SETTINGS: Readonly<GameSettings> = {
  masterVolume: 0.85,
  sfxVolume: 1,
  ambienceVolume: 1,
  musicVolume: 0.7,
  muted: false,
  sensitivity: 1,
  fov: 62,
  shake: 1,
  damageNumbers: true,
  quality: 'high',
  autoScale: true,
  showFps: false,
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseShake(v: unknown, fallback: ShakeLevel): ShakeLevel {
  const n = typeof v === 'number' ? v : Number(v);
  if (n === 0 || n === 0.5 || n === 1) return n;
  return fallback;
}

function parseQuality(v: unknown, fallback: QualityLevel): QualityLevel {
  if (v === 'low' || v === 'medium' || v === 'high' || v === 'ultra') return v;
  return fallback;
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

/** Lädt alle Einstellungen unabhängig vom Tutorial-Sandbox-Schalter. */
export function loadSettings(): GameSettings {
  const out: GameSettings = { ...DEFAULT_SETTINGS, quality: isTouchDevice() ? 'medium' : 'high' };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Record<keyof GameSettings, unknown>>;
      if (p && typeof p === 'object') {
        out.masterVolume = clampNum(p.masterVolume, 0, 1, out.masterVolume);
        out.sfxVolume = clampNum(p.sfxVolume, 0, 1, out.sfxVolume);
        out.ambienceVolume = clampNum(p.ambienceVolume, 0, 1, out.ambienceVolume);
        out.musicVolume = clampNum(p.musicVolume, 0, 1, out.musicVolume);
        if (typeof p.muted === 'boolean') out.muted = p.muted;
        out.sensitivity = clampNum(p.sensitivity, 0.4, 2.5, out.sensitivity);
        out.fov = Math.round(clampNum(p.fov, 50, 85, out.fov));
        out.shake = parseShake(p.shake, out.shake);
        if (typeof p.damageNumbers === 'boolean') out.damageNumbers = p.damageNumbers;
        out.quality = parseQuality(p.quality, out.quality);
        if (typeof p.autoScale === 'boolean') out.autoScale = p.autoScale;
        if (typeof p.showFps === 'boolean') out.showFps = p.showFps;
      }
      return out;
    }
    // Einmalige Übernahme der alten Kamerawackeln-Einstellung
    const legacy = window.localStorage.getItem(LEGACY_SHAKE_KEY);
    if (legacy !== null) {
      out.shake = parseShake(legacy, 1);
      saveSettings(out);
      window.localStorage.removeItem(LEGACY_SHAKE_KEY);
    }
  } catch {
    /* gesperrter oder defekter Speicher: Standardwerte */
  }
  return out;
}

/** Speichert immer dauerhaft (Einstellungen sind kein Spielfortschritt). */
export function saveSettings(s: GameSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* gilt dann nur für diese Sitzung */
  }
}

export interface SettingsHooks {
  onChange(s: GameSettings): void;
  onPreviewSfx(): void;
  onPreviewAmbience(): void;
  onPreviewMusic(): void;
  onClick(): void;
  onClose(): void;
}

const QUALITY_INFO: Record<QualityLevel, string> = {
  low: 'Ohne Schatten und Bloom · geringe Auflösung (höchste Bildrate)',
  medium: 'Schatten, Verdeckung, Bloom und echtes Effektlicht',
  high: 'Dazu Lichtstrahlen, Spiegelungen, Kontaktschatten und Tiefenschärfe',
  ultra: 'Alles in feinster Stufe – für starke Grafikkarten',
};

/**
 * Vollwertiger Einstellungs-Bildschirm, erreichbar aus Hauptmenü (Taste O) und
 * Pausenmenü. Bedienbar mit Maus und Tastatur (Tab, Pfeiltasten, Enter, Esc).
 */
export class SettingsScreen {
  readonly data: GameSettings;
  private root: HTMLDivElement;
  private _open = false;
  private qualityHint!: HTMLDivElement;

  private slMaster!: HTMLInputElement;
  private slSfx!: HTMLInputElement;
  private slAmb!: HTMLInputElement;
  private slMusic!: HTMLInputElement;
  private slSens!: HTMLInputElement;
  private slFov!: HTMLInputElement;

  private valMaster!: HTMLSpanElement;
  private valSfx!: HTMLSpanElement;
  private valAmb!: HTMLSpanElement;
  private valMusic!: HTMLSpanElement;
  private valSens!: HTMLSpanElement;
  private valFov!: HTMLSpanElement;

  private btnMute!: HTMLButtonElement;
  private btnDmg!: HTMLButtonElement;
  private btnFps!: HTMLButtonElement;
  private btnAuto!: HTMLButtonElement;

  constructor(private hooks: SettingsHooks) {
    this.data = loadSettings();
    this.root = document.createElement('div');
    this.root.className = 'screen set-screen hidden';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-labelledby', 'set-title');
    this.root.innerHTML = `
      <div class="set-box">
        <div class="set-head">
          <div>
            <div class="set-kicker">Klingensturm</div>
            <h2 id="set-title">Einstellungen</h2>
          </div>
          <button type="button" class="set-x" id="set-close-x" title="Schließen (Esc)" aria-label="Schließen">✕</button>
        </div>

        <div class="set-grid">
          <section class="set-sec">
            <h3>Klang</h3>

            <div class="set-row">
              <div class="set-lbl"><b>Tonausgabe</b><small>Schnell umschalten mit <kbd>M</kbd></small></div>
              <button type="button" class="set-toggle" id="set-mute"></button>
            </div>

            <label class="set-slider-row">
              <div class="set-top"><span>Gesamtlautstärke</span><span class="set-val" id="val-master"></span></div>
              <input type="range" id="sl-master" min="0" max="100" step="5" />
            </label>

            <label class="set-slider-row">
              <div class="set-top"><span>Effekte</span><span class="set-val" id="val-sfx"></span></div>
              <input type="range" id="sl-sfx" min="0" max="100" step="5" />
            </label>

            <label class="set-slider-row">
              <div class="set-top"><span>Ambiente &amp; Welt</span><span class="set-val" id="val-amb"></span></div>
              <input type="range" id="sl-amb" min="0" max="100" step="5" />
            </label>
            <label class="set-slider-row">
              <div class="set-top"><span>Musik</span><span class="set-val" id="val-music"></span></div>
              <input type="range" id="sl-music" min="0" max="100" step="5" />
            </label>
          </section>

          <section class="set-sec">
            <h3>Steuerung &amp; Kamera</h3>

            <label class="set-slider-row">
              <div class="set-top"><span>Mausempfindlichkeit</span><span class="set-val" id="val-sens"></span></div>
              <input type="range" id="sl-sens" min="0.4" max="2.5" step="0.05" />
            </label>

            <label class="set-slider-row">
              <div class="set-top"><span>Sichtfeld (FOV)</span><span class="set-val" id="val-fov"></span></div>
              <input type="range" id="sl-fov" min="50" max="85" step="1" />
            </label>

            <div class="set-row stack">
              <div class="set-lbl"><b>Kamerawackeln</b><small>Trefferwucht und Erdstöße</small></div>
              <div class="set-seg" role="group" aria-label="Kamerawackeln" data-seg="shake">
                <button type="button" data-val="0">Aus</button>
                <button type="button" data-val="0.5">Halb</button>
                <button type="button" data-val="1">Voll</button>
              </div>
            </div>
          </section>

          <section class="set-sec set-wide">
            <h3>Grafik &amp; Anzeige</h3>

            <div class="set-row stack">
              <div class="set-lbl"><b>Grafikqualität</b><small id="set-qual-hint"></small></div>
              <div class="set-seg" role="group" aria-label="Grafikqualität" data-seg="quality">
                <button type="button" data-val="low">Niedrig</button>
                <button type="button" data-val="medium">Mittel</button>
                <button type="button" data-val="high">Hoch</button>
                <button type="button" data-val="ultra">Ultra</button>
              </div>
            </div>

            <div class="set-toggles-pair">
              <div class="set-row">
                <div class="set-lbl"><b>Schadenszahlen</b><small>Trefferwerte im Kampf anzeigen</small></div>
                <button type="button" class="set-toggle" id="set-dmg"></button>
              </div>

              <div class="set-row">
                <div class="set-lbl"><b>FPS-Anzeige</b><small>Bildrate klein oben rechts</small></div>
                <button type="button" class="set-toggle" id="set-fps"></button>
              </div>

              <div class="set-row">
                <div class="set-lbl"><b>Flüssig halten</b><small>Senkt bei Rucklern kurz die Auflösung</small></div>
                <button type="button" class="set-toggle" id="set-auto"></button>
              </div>
            </div>
          </section>
        </div>

        <div class="set-foot">
          <button type="button" class="btn ghost" id="set-reset">Standardwerte</button>
          <span class="set-key-hint"><kbd>Tab</kbd> navigieren · <kbd>←</kbd><kbd>→</kbd> regeln · <kbd>Esc</kbd> schließen</span>
          <button type="button" class="btn" id="set-back">Zurück</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.root);

    const $ = <T extends HTMLElement>(id: string) => this.root.querySelector(`#${id}`) as T;
    this.slMaster = $('sl-master');
    this.slSfx = $('sl-sfx');
    this.slAmb = $('sl-amb');
    this.slMusic = $('sl-music');
    this.slSens = $('sl-sens');
    this.slFov = $('sl-fov');
    this.valMaster = $('val-master');
    this.valSfx = $('val-sfx');
    this.valAmb = $('val-amb');
    this.valMusic = $('val-music');
    this.valSens = $('val-sens');
    this.valFov = $('val-fov');
    this.btnMute = $('set-mute');
    this.btnDmg = $('set-dmg');
    this.btnFps = $('set-fps');
    this.btnAuto = $('set-auto');
    this.qualityHint = $('set-qual-hint');

    // Klicks im Dialog dürfen nie das Pausenmenü darunter fortsetzen
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.close();
    });

    const bindSlider = (el: HTMLInputElement, apply: (v: number) => void, preview?: () => void) => {
      el.addEventListener('input', () => {
        apply(Number(el.value));
        this.commit();
      });
      if (preview) {
        el.addEventListener('change', () => preview());
      }
    };

    bindSlider(this.slMaster, (v) => {
      this.data.masterVolume = v / 100;
      if (v > 0 && this.data.muted) this.data.muted = false;
    }, () => this.hooks.onPreviewSfx());

    bindSlider(this.slSfx, (v) => {
      this.data.sfxVolume = v / 100;
      if (v > 0 && this.data.muted) this.data.muted = false;
    }, () => this.hooks.onPreviewSfx());

    bindSlider(this.slAmb, (v) => {
      this.data.ambienceVolume = v / 100;
      if (v > 0 && this.data.muted) this.data.muted = false;
    }, () => this.hooks.onPreviewAmbience());
    bindSlider(this.slMusic, (v) => {
      this.data.musicVolume = v / 100;
      if (v > 0 && this.data.muted) this.data.muted = false;
    }, () => this.hooks.onPreviewMusic());

    bindSlider(this.slSens, (v) => {
      this.data.sensitivity = clampNum(v, 0.4, 2.5, 1);
    });

    bindSlider(this.slFov, (v) => {
      this.data.fov = Math.round(clampNum(v, 50, 85, 62));
    });

    this.btnMute.addEventListener('click', () => {
      this.data.muted = !this.data.muted;
      this.commit();
      if (!this.data.muted) this.hooks.onPreviewSfx();
    });

    this.btnDmg.addEventListener('click', () => {
      this.hooks.onClick();
      this.data.damageNumbers = !this.data.damageNumbers;
      this.commit();
    });

    this.btnAuto.addEventListener('click', () => {
      this.hooks.onClick();
      this.data.autoScale = !this.data.autoScale;
      this.commit();
    });

    this.btnFps.addEventListener('click', () => {
      this.hooks.onClick();
      this.data.showFps = !this.data.showFps;
      this.commit();
    });

    this.root.querySelectorAll<HTMLElement>('.set-seg').forEach((seg) => {
      seg.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-val]');
        if (!btn) return;
        this.hooks.onClick();
        if (seg.dataset.seg === 'shake') {
          this.data.shake = parseShake(btn.dataset.val, 1);
        } else if (seg.dataset.seg === 'quality') {
          this.data.quality = parseQuality(btn.dataset.val, 'high');
        }
        this.commit();
      });
    });

    $('set-reset').addEventListener('click', () => {
      this.hooks.onClick();
      Object.assign(this.data, DEFAULT_SETTINGS);
      this.commit();
      this.hooks.onPreviewSfx();
    });

    $('set-back').addEventListener('click', () => {
      this.hooks.onClick();
      this.close();
    });
    $('set-close-x').addEventListener('click', () => {
      this.hooks.onClick();
      this.close();
    });

    window.addEventListener(
      'keydown',
      (e) => {
        if (!this._open) return;
        if (e.code === 'Escape') {
          e.stopImmediatePropagation();
          e.preventDefault();
          if (!e.repeat) {
            this.hooks.onClick();
            this.close();
          }
          return;
        }
        if (e.code === 'KeyO' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.stopImmediatePropagation();
          e.preventDefault();
          if (!e.repeat) {
            this.hooks.onClick();
            this.close();
          }
          return;
        }
        // Tastatur im Einstellungsmenü behalten, außer M (Stummschalten)
        if (e.code !== 'KeyM' && e.code !== 'Tab') {
          e.stopPropagation();
        }
      },
      true,
    );

    this.render();
  }

  get isOpen(): boolean {
    return this._open;
  }

  open(): void {
    if (this._open) return;
    this._open = true;
    this.render();
    this.root.classList.remove('hidden');
    if (!document.body.classList.contains('touch-ui')) {
      window.setTimeout(() => {
        if (this._open) this.slMaster.focus();
      }, 0);
    }
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.root.classList.add('hidden');
    this.hooks.onClose();
  }

  /** Stummschaltung über Taste M mit den Einstellungen synchron halten. */
  setMuted(muted: boolean): void {
    if (this.data.muted === muted) return;
    this.data.muted = muted;
    this.commit();
  }

  private commit(): void {
    saveSettings(this.data);
    this.render();
    this.hooks.onChange(this.data);
  }

  private render(): void {
    const s = this.data;
    this.slMaster.value = String(Math.round(s.masterVolume * 100));
    this.slSfx.value = String(Math.round(s.sfxVolume * 100));
    this.slAmb.value = String(Math.round(s.ambienceVolume * 100));
    this.slMusic.value = String(Math.round(s.musicVolume * 100));
    this.slSens.value = s.sensitivity.toFixed(2);
    this.slFov.value = String(s.fov);

    this.valMaster.textContent = s.muted ? 'Stumm' : `${Math.round(s.masterVolume * 100)} %`;
    this.valSfx.textContent = `${Math.round(s.sfxVolume * 100)} %`;
    this.valAmb.textContent = `${Math.round(s.ambienceVolume * 100)} %`;
    this.valMusic.textContent = `${Math.round(s.musicVolume * 100)} %`;
    this.valSens.textContent = `${s.sensitivity.toFixed(2).replace('.', ',')}×`;
    this.valFov.textContent = `${s.fov}°`;

    this.setSliderFill(this.slMaster, s.muted ? 0 : s.masterVolume);
    this.setSliderFill(this.slSfx, s.sfxVolume);
    this.setSliderFill(this.slAmb, s.ambienceVolume);
    this.setSliderFill(this.slMusic, s.musicVolume);
    this.setSliderFill(this.slSens, (s.sensitivity - 0.4) / (2.5 - 0.4));
    this.setSliderFill(this.slFov, (s.fov - 50) / (85 - 50));

    this.btnMute.textContent = s.muted ? 'Stumm' : 'Aktiv';
    this.btnMute.classList.toggle('on', !s.muted);
    this.btnMute.setAttribute('aria-pressed', String(!s.muted));

    this.btnDmg.textContent = s.damageNumbers ? 'An' : 'Aus';
    this.btnDmg.classList.toggle('on', s.damageNumbers);
    this.btnDmg.setAttribute('aria-pressed', String(s.damageNumbers));

    this.btnAuto.textContent = s.autoScale ? 'An' : 'Aus';
    this.btnAuto.classList.toggle('on', s.autoScale);
    this.btnAuto.setAttribute('aria-pressed', String(s.autoScale));

    this.btnFps.textContent = s.showFps ? 'An' : 'Aus';
    this.btnFps.classList.toggle('on', s.showFps);
    this.btnFps.setAttribute('aria-pressed', String(s.showFps));

    this.root.querySelectorAll<HTMLButtonElement>('[data-seg="shake"] button').forEach((b) => {
      const active = Number(b.dataset.val) === s.shake;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-seg="quality"] button').forEach((b) => {
      const active = b.dataset.val === s.quality;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    this.qualityHint.textContent = QUALITY_INFO[s.quality];
  }

  private setSliderFill(el: HTMLInputElement, frac: number): void {
    el.style.setProperty('--fill', `${Math.max(0, Math.min(100, frac * 100)).toFixed(1)}%`);
  }
}
