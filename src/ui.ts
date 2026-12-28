import { icon } from './icons';
import * as THREE from 'three';
import type { Rarity, Upgrade } from './upgrades';
import { romanRank, type SuperDef, type SuperKind } from './supers';
import { weaponById, type WeaponDef } from './weapons';
import { clamp, formatTime } from './math';
import { DIFFICULTIES, getDifficulty, setDifficulty, type Difficulty } from './difficulty';
import { modById, type ForgeState, type ModId } from './forge';
import { material, MATERIALS, type MatId } from './meta';
import './forge.css';
import './relics.css';
import './menu.css';
import './hudfx.css';
import { cardFx, commitCard } from './cardfx';
import { relicIcon } from './relicIcons';
import { heroIcon } from './heroIcons';
import { FIRST_SUPER_LEVEL } from './supers';
import { currentWorld, worldDef } from './worlds/defs';

type DmgKind = 'normal' | 'crit' | 'heal' | 'arrow' | 'player' | 'dot' | 'super' | 'label';

interface DmgText {
  el: HTMLDivElement;
  active: boolean;
  pos: THREE.Vector3;
  life: number;
  maxLife: number;
  vy: number;
  vx: number;
  offsetX: number;
  scale: number;
  /** Auftritt: 0 = normal, sonst Wucht (kritisch/Super) */
  punch: number;
  /** Rest der Wucht-Animation nach Verschmelzen */
  bump: number;
  /** Gegner-Nummer + Art: schnelle Folgetreffer laufen in dieselbe Zahl */
  key: string;
  sum: number;
}

const RARITY_LABEL: Record<Rarity, string> = { common: 'Gewöhnlich', rare: 'Selten', epic: 'Episch' };

/** Zeile unter dem Waffennamen: die Mutationen, sonst die Spezialfähigkeit. */
function abilityText(mods: ModId[], fallback: string): string {
  if (!mods.length) return fallback;
  return mods
    .map(modById)
    .map((m) => `<span style="color:${hex(m.color)}">${icon(m.icon)} ${mods.length > 1 ? m.name : m.short}</span>`)
    .join(' ');
}

export class UI {
  onStart: (() => void) | null = null;
  onResume: (() => void) | null = null;
  onRestart: (() => void) | null = null;
  /** Schmiede im Hauptmenü öffnen */
  onForge: (() => void) | null = null;
  onCoop: (() => void) | null = null;
  /** Chronik im Hauptmenü öffnen */
  onChronicle: (() => void) | null = null;
  onHeroes: (() => void) | null = null;
  onWorlds: (() => void) | null = null;
  onTutorial: (() => void) | null = null;
  onSettings: (() => void) | null = null;
  /** Aus dem Tutorial zurück zur Kapitelwahl */
  onChapters: (() => void) | null = null;
  /** Vom Game-Over direkt in die Schmiede */
  onRestartForge: (() => void) | null = null;
  /** Vom Game-Over direkt eine neue Runde starten */
  onPlayAgain: (() => void) | null = null;
  /** Runde aus der Pause heraus abbrechen */
  onQuit: (() => void) | null = null;
  /** Waffe per Klick/Tipp auf einen Hotbar-Platz ausrüsten */
  onEquipSlot: ((index: number) => void) | null = null;
  showDamageNumbers = true;

  readonly hud: HTMLDivElement;
  private root: HTMLDivElement;

  private hpFill!: HTMLDivElement;
  private hpGhost!: HTMLDivElement;
  private hpBar!: HTMLDivElement;
  private vitals!: HTMLDivElement;
  private levelBadge!: HTMLDivElement;
  private xpBar!: HTMLDivElement;
  private bossGhost!: HTMLDivElement;
  private lastReady = false;
  private lastTier = 0;
  private dmgLane = 0;
  private hpTxt!: HTMLDivElement;
  private xpFill!: HTMLDivElement;
  private levelNum!: HTMLDivElement;
  private waveTxt!: HTMLDivElement;
  private enemyTxt!: HTMLDivElement;
  private timerTxt!: HTMLDivElement;
  private killsTxt!: HTMLDivElement;
  private crosshair!: HTMLDivElement;
  private swordMeter!: HTMLDivElement;
  private bowMeter!: HTMLDivElement;
  private dashKey!: HTMLDivElement;
  private announceEl!: HTMLDivElement;
  private bossWrap!: HTMLDivElement;
  private bossName!: HTMLDivElement;
  private bossFill!: HTMLDivElement;
  private bossHpTxt!: HTMLDivElement;
  private hitflash!: HTMLDivElement;
  private lowhp!: HTMLDivElement;
  private dmgLayer!: HTMLDivElement;

  private startScreen!: HTMLDivElement;
  private pauseScreen!: HTMLDivElement;
  private levelupScreen!: HTMLDivElement;
  private deadScreen!: HTMLDivElement;
  private luLevel!: HTMLSpanElement;
  private luCards!: HTMLDivElement;
  private deadStats!: HTMLDivElement;
  private diffCards!: HTMLDivElement;
  private diffFlavor!: HTMLDivElement;
  private diffFx = 0;
  private introT = 0;
  private introQueue: { name: string; tip: string; icon: string; color: string }[] = [];
  /** Schwierigkeit gewechselt (für Sound) */
  onDifficulty: ((d: Difficulty) => void) | null = null;

  private hotbar!: HTMLDivElement;
  private toast!: HTMLDivElement;
  private toastTimer = 0;
  private lastWeapons = '';
  private abMeleeName!: HTMLDivElement;
  private abMeleeDesc!: HTMLDivElement;
  private abRangedName!: HTMLDivElement;
  private abRangedDesc!: HTMLDivElement;
  private weaponScreen!: HTMLDivElement;
  private superScreen!: HTMLDivElement;
  private superCards!: HTMLDivElement;
  private superSub!: HTMLDivElement;
  private superData: SuperDef[] = [];
  private superHandler: ((d: SuperDef) => void) | null = null;
  private superOrb!: HTMLDivElement;
  private cutin!: HTMLDivElement;
  private slashLayer!: HTMLDivElement;
  private lastSuper = '';
  private cutinTimer = 0;
  private wpSub!: HTMLDivElement;
  private wpCards!: HTMLDivElement;
  private wpReplace!: HTMLDivElement;
  private wpSlots!: HTMLDivElement;
  private wpData: WeaponDef[] = [];
  private wpInv: WeaponDef[] = [];
  private wpChosen: WeaponDef | null = null;
  private wpHandler: ((d: WeaponDef | null, replace: number) => void) | null = null;

  private cards: Upgrade[] = [];
  private pickHandler: ((u: Upgrade) => void) | null = null;

  /** Schutz vor versehentlicher Wahl beim Dauerklicken, siehe guard() */
  private armed = false;
  private downArmed = false;
  private lastPress = 0;
  private guardToken = 0;
  private guardScreen: HTMLElement | null = null;

  private dmgPool: DmgText[] = [];
  private dmgCursor = 0;
  private hitmarkTimer = 0;
  private announceTimer = 0;
  private camVec = new THREE.Vector3();

  private lastHp = -1;
  private lastHpMax = -1;
  private lastXp = -1;
  private lastXpNext = -1;
  private lastLevel = -1;
  private lastWave = -1;
  private lastEnemies = -1;
  private lastTimer = '';
  private lastKills = -1;
  private lastBossFrac = -1;

  private comboEl!: HTMLDivElement;
  private comboNum!: HTMLDivElement;
  private comboRank!: HTMLDivElement;
  private comboBar!: HTMLDivElement;
  private lastCombo = 0;
  private bannerEl!: HTMLDivElement;
  private bannerTimer = 0;
  private fpsEl!: HTMLDivElement;
  private fpsShown = false;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private muteToastEl!: HTMLDivElement;
  private muteToastTimer = 0;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'ui-root';
    document.body.appendChild(this.root);
    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="lowhp"></div>
      <div class="hitflash"></div>
      <div class="dmg-layer"></div>

      <div class="hud">
        <div class="top-center">
          <div class="wave-pill">
            <span class="wave" id="hud-wave">Welle 1</span>
            <span class="sep"></span>
            <span class="stat enemies" title="Gegner übrig">${icon('ui-wave')}<span id="hud-enemies">0</span></span>
            <span class="stat" title="Besiegt">${icon('ui-skull')}<span id="hud-kills">0</span></span>
            <span class="stat" title="Zeit">${icon('ui-time')}<span class="timer" id="hud-timer">0:00</span></span>
            <span class="sep"></span>
            <span class="stat diff" id="hud-diff"></span>
          </div>
          <div class="boss-wrap panel" id="boss-wrap">
            <div class="boss-top"><span class="boss-name" id="boss-name"></span><span class="boss-hp-txt" id="boss-hp-txt"></span></div>
            <div class="boss-bar"><div class="ghost" id="boss-ghost"></div><div class="fill" id="boss-fill"></div></div>
          </div>
        </div>

        <div class="hints" id="hud-hints">
          <span><b>WASD</b>Bewegen</span>
          <span><b>Linksklick</b>Schlagen</span>
          <span><b>Rechtsklick</b>Schießen</span>
          <span><b>Halten</b>Spezialangriff</span>
          <span><b>Shift</b>Ausweichen</span>
        </div>

        <div class="weapon-toast" id="weapon-toast"></div>
        <div class="loot-hud" id="loot-hud"></div>
        <div class="enemy-intro" id="enemy-intro"></div>

        <div class="dock">
          <div class="hotbar few" id="hotbar"></div>
          <div class="dock-row">
            <div class="ability">
              <div class="aicon" id="ab-melee-icon"></div>
              <div class="info"><div class="name" id="ab-melee-name">Klinge</div><div class="desc" id="ab-melee-desc">Klick / Halten · Wirbel</div></div>
              <div class="key" id="key-sword">LMB</div>
              <div class="meter" id="meter-sword"></div>
            </div>
            <div class="ability dash" title="Ausweichen – unverwundbar">
              <div class="aicon">${icon('ui-dash')}</div>
              <div class="key" id="key-dash">Shift</div>
            </div>
            <div class="ability bow">
              <div class="aicon" id="ab-ranged-icon"></div>
              <div class="info"><div class="name" id="ab-ranged-name">Bogen</div><div class="desc" id="ab-ranged-desc">Klick / Halten · Aufladen</div></div>
              <div class="key">RMB</div>
              <div class="meter" id="meter-bow"></div>
            </div>
            <div class="super-orb locked" id="super-orb">
              <div class="sorb"><div class="liquid"><i class="wave w1"></i><i class="wave w2"></i></div></div>
              <svg viewBox="0 0 100 100" class="sring"><circle class="track" cx="50" cy="50" r="44"/><circle class="fill" cx="50" cy="50" r="44"/></svg>
              <div class="sico">${icon('ui-super')}</div>
              <div class="skey">Q</div>
              <div class="slbl"><b>Superattacke</b><span>ab Stufe ${FIRST_SUPER_LEVEL}</span></div>
            </div>
          </div>
          <div class="vitals">
            <div class="level-badge" id="hud-level" title="Stufe">1</div>
            <div class="bars">
              <div class="bar hp"><div class="ghost" id="hud-hp-ghost"></div><div class="fill" id="hud-hp"></div><span class="txt" id="hud-hp-txt">120 / 120</span></div>
              <div class="bar xp"><div class="fill" id="hud-xp"></div></div>
            </div>
            <span class="xp-txt" id="hud-xp-txt">0 / 22</span>
          </div>
        </div>

        <div class="crosshair" id="crosshair">
          <div class="ring"></div>
          <div class="tick t"></div><div class="tick b"></div><div class="tick l"></div><div class="tick r"></div>
          <div class="dot"></div>
          <div class="hitmark"></div>
        </div>

        <div class="announce" id="announce"><div class="big"></div><div class="small"></div></div>
        <div class="combo" id="combo">
          <div class="combo-glow"></div>
          <div class="combo-num" id="combo-num">0</div>
          <div class="combo-lbl">TREFFER</div>
          <div class="combo-rank" id="combo-rank"></div>
          <div class="combo-time"><div id="combo-bar"></div></div>
        </div>
        <div class="banner" id="banner"><div class="big"></div><div class="small"></div></div>
        <div class="fps-pill hidden" id="fps-pill">-- FPS</div>

      </div>

      <div class="super-cutin" id="super-cutin"></div>
      <div class="super-slashes" id="super-slashes"></div>
      <div class="mute-toast" id="mute-toast"></div>

      <div class="screen" id="screen-start">
        <h1 class="title">Klingensturm</h1>
        <p class="subtitle">Horden des Zwielichts</p>
        <div class="ornament"><span>3D Horden-Survivor</span></div>
        <div class="diff-pick" id="diff-pick">
          <div class="diff-head"><span>Schwierigkeit</span><em><kbd>←</kbd><kbd>→</kbd> oder <kbd>1</kbd>–<kbd>5</kbd> · <kbd>Enter</kbd> startet</em></div>
          <div class="diff-cards" id="diff-cards"></div>
          <div class="diff-flavor" id="diff-flavor"></div>
        </div>
        <div class="menu-actions">
          <div class="menu-start">
            <button class="btn" id="btn-play"><span>Spiel starten</span><small id="play-diff"></small></button>
            <button class="btn" id="btn-coop"><span>Mit Freunden</span><small>Koop online · K</small></button>
          </div>
          <div class="menu-tiles">
            <button class="btn hero-btn" id="btn-heroes"><span class="row">${heroIcon('ritter')}Helden</span><small id="hero-sub">Taste H</small></button>
            <button class="btn smith worlds-btn" id="btn-worlds" style="--w:${worldDef(currentWorld()).color}"><span class="row"><svg class="gi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="3.8" ry="8.5"/><path d="M4 9.5h16M4 14.5h16"/></svg>Welten</span><small>${worldDef(currentWorld()).name} · R</small></button>
            <button class="btn smith" id="btn-forge"><span class="row">${icon('ui-anvil')}Schmiede</span><small id="forge-sub">Taste F</small></button>
            <button class="btn chronicle-btn" id="btn-chronicle"><span class="row">${relicIcon('chr-book')}Chronik</span><small id="chronicle-sub">Taste C</small></button>
            <button class="btn smith tut-btn" id="btn-tutorial"><span class="row">${icon('ui-super')}Tutorial</span><small>Taste T</small></button>
            <button class="btn smith settings-btn" id="btn-settings"><span class="row"><svg class="gi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>Einstellungen</span><small>Taste O</small></button>
          </div>
        </div>
        <div class="controls">
          <div class="ctrl"><span class="keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span><span class="what">Bewegen</span></div>
          <div class="ctrl"><span class="keys"><kbd>Maus</kbd></span><span class="what">Umsehen &amp; Zielen</span></div>
          <div class="ctrl"><span class="keys"><kbd>Linksklick</kbd></span><span class="what">Nahkampfwaffe<i class="br"></i>Halten: Spezialangriff</span></div>
          <div class="ctrl"><span class="keys"><kbd>Rechtsklick</kbd></span><span class="what">Fernkampfwaffe<i class="br"></i>Halten: aufladen</span></div>
          <div class="ctrl"><span class="keys"><kbd>Shift</kbd><kbd>Leertaste</kbd></span><span class="what">Ausweichen<i class="br"></i>im letzten Moment: Zeitlupe</span></div>
          <div class="ctrl"><span class="keys"><kbd>1</kbd><kbd>…</kbd><kbd>0</kbd></span><span class="what">Waffe wechseln</span></div>
          <div class="ctrl"><span class="keys"><kbd>Q</kbd></span><span class="what">Superattacke<i class="br"></i>ab Stufe ${FIRST_SUPER_LEVEL}, lädt durch Kills</span></div>
          <div class="ctrl"><span class="keys"><kbd>E</kbd></span><span class="what">Sammeln &amp; Orte nutzen</span></div>
          <div class="ctrl"><span class="keys"><kbd>R</kbd></span><span class="what">Fähigkeit deines Helden</span></div>
          <div class="ctrl"><span class="keys"><kbd>Esc</kbd></span><span class="what">Pause</span></div>
        </div>
        <div class="footnote">Überlebe endlose Wellen · Sammle Erfahrung · Wähle Upgrades<br>Sammle Materialien · Baue Kristalle ab · Schmiede im Hauptmenü neue Waffen<br>Alle 3 Wellen eine neue Waffe · Alle 5 Wellen ein Boss</div>
      </div>

      <div class="screen hidden" id="screen-pause">
        <div class="subtitle">Pausiert</div>
        <h1 class="title" style="font-size: clamp(38px, 5vw, 64px); margin-top: 14px">Klingensturm</h1>
        <div class="ornament"><span>Die Horde wartet</span></div>
        <div class="diff-badge" id="pause-diff"></div>
        <button class="btn" id="btn-resume">Weiterspielen</button>
        <div class="pause-actions">
          <button class="btn ghost opt" id="btn-pause-settings">Einstellungen · O</button>
          <button class="btn ghost opt hidden" id="btn-chapters">Kapitel wählen</button>
          <button class="btn ghost opt" id="btn-quit">Runde beenden</button>
        </div>
        <div class="pause-note">Klicke, um die Maus wieder zu sperren</div>
      </div>

      <div class="screen hidden" id="screen-levelup">
        <h1 class="levelup-title">Stufe <span id="lu-level">2</span></h1>
        <div class="levelup-sub">Wähle deine Verbesserung</div>
        <div class="cards" id="lu-cards"></div>
      </div>

      <div class="screen hidden" id="screen-weapon">
        <h1 class="levelup-title weapon-title">Neue Waffe</h1>
        <div class="levelup-sub" id="wp-sub">Wähle eine Waffe</div>
        <div class="cards weapon-cards" id="wp-cards"></div>
        <div class="wp-replace hidden" id="wp-replace">
          <div class="wp-replace-title">Inventar voll – welche Waffe soll ersetzt werden?</div>
          <div class="wp-slots" id="wp-slots"></div>
          <button class="btn ghost" id="wp-back">Zurück</button>
        </div>
        <button class="btn ghost wp-skip" id="wp-skip">Überspringen</button>
      </div>

      <div class="screen hidden super-screen" id="screen-super">
        <h1 class="levelup-title super-title">Superattacke</h1>
        <div class="levelup-sub" id="su-sub">Wähle deine ultimative Kraft</div>
        <div class="cards" id="su-cards"></div>
        <div class="su-hint">Lädt sich durch Kills auf · auslösen mit <kbd>Q</kbd></div>
      </div>

      <div class="screen hidden" id="screen-dead">
        <h1 class="dead-title">Du bist gefallen</h1>
        <div class="dead-sub">Die Horde hat gesiegt – noch</div>
        <div class="diff-badge" id="dead-diff"></div>
        <div class="result-grid" id="dead-stats"></div>
        <div class="dead-loot" id="dead-loot"></div>
        <div class="dead-actions">
          <button class="btn" id="btn-play-again">Nochmal spielen</button>
          <button class="btn smith" id="btn-dead-forge"><span class="row">${icon('ui-anvil')}In die Schmiede</span></button>
          <button class="btn ghost" id="btn-restart">Zum Hauptmenü</button>
        </div>
      </div>
    `;

    const $ = <T extends HTMLElement>(id: string): T => this.root.querySelector(`#${id}`) as T;

    this.hud = this.root.querySelector('.hud') as HTMLDivElement;
    this.hpFill = $('hud-hp');
    this.hpGhost = $('hud-hp-ghost');
    this.hpBar = this.root.querySelector('.bar.hp') as HTMLDivElement;
    this.vitals = this.root.querySelector('.vitals') as HTMLDivElement;
    this.levelBadge = $('hud-level');
    this.xpBar = this.root.querySelector('.bar.xp') as HTMLDivElement;
    this.bossGhost = $('boss-ghost');
    this.hpTxt = $('hud-hp-txt');
    this.xpFill = $('hud-xp');
    this.levelNum = $('hud-level');
    this.waveTxt = $('hud-wave');
    this.enemyTxt = $('hud-enemies');
    this.timerTxt = $('hud-timer');
    this.killsTxt = $('hud-kills');
    this.crosshair = $('crosshair');
    this.swordMeter = $('meter-sword');
    this.bowMeter = $('meter-bow');
    this.dashKey = $('key-dash');
    this.announceEl = $('announce');
    this.bossWrap = $('boss-wrap');
    this.bossName = $('boss-name');
    this.bossFill = $('boss-fill');
    this.bossHpTxt = $('boss-hp-txt');
    this.hitflash = this.root.querySelector('.hitflash') as HTMLDivElement;
    this.lowhp = this.root.querySelector('.lowhp') as HTMLDivElement;
    this.dmgLayer = this.root.querySelector('.dmg-layer') as HTMLDivElement;
    this.comboEl = $('combo');
    this.comboNum = $('combo-num');
    this.comboRank = $('combo-rank');
    this.comboBar = $('combo-bar');
    this.bannerEl = $('banner');
    this.fpsEl = $('fps-pill');
    this.muteToastEl = $('mute-toast');

    this.startScreen = $('screen-start');
    this.pauseScreen = $('screen-pause');
    this.levelupScreen = $('screen-levelup');
    this.deadScreen = $('screen-dead');
    this.luLevel = $('lu-level');
    this.luCards = $('lu-cards');
    this.deadStats = $('dead-stats');
    this.hotbar = $('hotbar');
    this.toast = $('weapon-toast');
    this.abMeleeName = $('ab-melee-name');
    this.abMeleeDesc = $('ab-melee-desc');
    this.abRangedName = $('ab-ranged-name');
    this.abRangedDesc = $('ab-ranged-desc');
    this.weaponScreen = $('screen-weapon');
    this.superScreen = $('screen-super');
    this.superCards = $('su-cards');
    this.superSub = $('su-sub');
    this.superOrb = $('super-orb');
    this.cutin = $('super-cutin');
    this.slashLayer = $('super-slashes');
    this.wpSub = $('wp-sub');
    this.wpCards = $('wp-cards');
    this.wpReplace = $('wp-replace');
    this.wpSlots = $('wp-slots');
    window.addEventListener(
      'pointerdown',
      () => {
        this.notePress();
        this.downArmed = this.armed;
      },
      true,
    );
    this.hotbar.addEventListener('pointerdown', (e) => {
      const slot = (e.target as HTMLElement).closest<HTMLElement>('.slot[data-slot]');
      if (!slot) return;
      e.preventDefault();
      e.stopPropagation();
      this.onEquipSlot?.(Number(slot.dataset.slot));
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (/^(Digit\d|Numpad\d|Space|Enter)$/.test(e.code)) this.notePress();
      },
      true,
    );
    $('wp-back').addEventListener('click', () => {
      if (this.canClick()) this.showWpCards();
    });
    $('wp-skip').addEventListener('click', () => {
      if (this.canClick()) this.finishWp(null, -1);
    });

    $('btn-play').addEventListener('click', () => this.onStart?.());
    $('btn-coop').addEventListener('click', () => this.onCoop?.());
    $('btn-forge').addEventListener('click', () => this.onForge?.());
    $('btn-chronicle').addEventListener('click', () => this.onChronicle?.());
    $('btn-heroes').addEventListener('click', () => this.onHeroes?.());
    $('btn-worlds').addEventListener('click', () => this.onWorlds?.());
    $('btn-tutorial').addEventListener('click', () => this.onTutorial?.());
    $('btn-settings').addEventListener('click', () => this.onSettings?.());
    $('btn-pause-settings').addEventListener('click', (e) => {
      // nicht als "Weiterspielen" werten
      e.stopPropagation();
      this.onSettings?.();
    });
    $('btn-chapters').addEventListener('click', (e) => {
      // nicht als "Weiterspielen" werten
      e.stopPropagation();
      this.onChapters?.();
    });
    $('btn-play-again').addEventListener('click', () => {
      if (this.canClick()) this.onPlayAgain?.();
    });
    $('btn-dead-forge').addEventListener('click', () => {
      if (this.canClick()) this.onRestartForge?.();
    });
    $('btn-quit').addEventListener('click', (e) => {
      // nicht als "Weiterspielen" werten
      e.stopPropagation();
      this.onQuit?.();
    });
    this.diffCards = $('diff-cards');
    this.diffFlavor = $('diff-flavor');
    this.buildDifficulty();
    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!this.pauseScreen.classList.contains('hidden')) {
        if (e.code === 'KeyO') this.onSettings?.();
        return;
      }
      if (this.startScreen.classList.contains('hidden')) return;
      const idx = DIFFICULTIES.indexOf(getDifficulty());
      const m = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
      if (m) this.pickDifficulty(DIFFICULTIES[Number(m[1]) - 1]);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.pickDifficulty(DIFFICULTIES[Math.max(0, idx - 1)]);
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.pickDifficulty(DIFFICULTIES[Math.min(DIFFICULTIES.length - 1, idx + 1)]);
      else if (e.code === 'Enter' || e.code === 'NumpadEnter') this.onStart?.();
      else if (e.code === 'KeyK') this.onCoop?.();
      else if (e.code === 'KeyF') this.onForge?.();
      else if (e.code === 'KeyC') this.onChronicle?.();
      else if (e.code === 'KeyH') this.onHeroes?.();
      else if (e.code === 'KeyR') this.onWorlds?.();
      else if (e.code === 'KeyT') this.onTutorial?.();
      else if (e.code === 'KeyO') this.onSettings?.();
    });
    // Klick irgendwo auf den Pause-Bildschirm setzt das Spiel fort
    this.pauseScreen.addEventListener('click', () => this.onResume?.());
    $('btn-restart').addEventListener('click', () => {
      if (this.canClick()) this.onRestart?.();
    });

    // Damage-Text-Pool
    for (let i = 0; i < 56; i++) {
      const el = document.createElement('div');
      el.className = 'dmg';
      el.style.display = 'none';
      this.dmgLayer.appendChild(el);
      this.dmgPool.push({
        el,
        active: false,
        pos: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        vy: 1.6,
        vx: 0,
        offsetX: 0,
        scale: 1,
        punch: 0,
        bump: 0,
        key: '',
        sum: 0,
      });
    }

    window.addEventListener('keydown', (e) => {
      // gehaltene Tasten und Eingaben während der Sperre wählen nichts aus
      if (e.repeat || !this.armed) return;
      if (!this.superScreen.classList.contains('hidden')) {
        const m = /^(?:Digit|Numpad)([1-3])$/.exec(e.code);
        if (m && this.superData[Number(m[1]) - 1]) this.finishSuper(this.superData[Number(m[1]) - 1]);
        return;
      }
      if (!this.weaponScreen.classList.contains('hidden')) {
        const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
        const replacing = !this.wpReplace.classList.contains('hidden');
        if (replacing && (e.code === 'Escape' || e.code === 'Backspace')) this.showWpCards();
        if (!m) return;
        const n = m[1] === '0' ? 9 : Number(m[1]) - 1;
        if (replacing) this.pickReplace(n);
        else if (n < this.wpData.length) this.chooseWeapon(this.wpData[n]);
        return;
      }
      if (this.levelupScreen.classList.contains('hidden')) return;
      let idx = -1;
      if (e.code === 'Digit1' || e.code === 'Numpad1') idx = 0;
      else if (e.code === 'Digit2' || e.code === 'Numpad2') idx = 1;
      else if (e.code === 'Digit3' || e.code === 'Numpad3') idx = 2;
      if (idx >= 0 && this.cards[idx]) this.commitLevelUp(this.luCards.children[idx] as HTMLElement, this.cards[idx]);
    });
  }

  private notePress(): void {
    this.lastPress = performance.now();
    // Erst wer während der Sperre wirklich klickt, bekommt den Hinweis zu lesen
    if (!this.armed) this.guardScreen?.classList.add('pressed');
  }

  /** Zählt ein Klick? Nur wenn er nach dem Entsperren begonnen hat. */
  private canClick(): boolean {
    return this.armed && this.downArmed;
  }

  /**
   * Sperrt ein Auswahlfenster für `minMs` und so lange, wie noch gehämmert wird:
   * Erst nach einer kurzen Klickpause lässt sich etwas anwählen.
   */
  private guard(screen: HTMLElement, minMs: number): void {
    const QUIET = 350;
    const token = ++this.guardToken;
    const opened = performance.now();
    this.armed = false;
    this.downArmed = false;
    screen.classList.remove('ready', 'pressed');
    screen.classList.add('guarded');
    this.guardScreen = screen;
    let bar = screen.querySelector<HTMLDivElement>('.arm');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'arm';
      bar.innerHTML = '<span>Kurz nicht klicken …</span><i></i>';
      screen.appendChild(bar);
    }
    const tick = () => {
      if (token !== this.guardToken) return;
      const now = performance.now();
      const until = Math.max(opened + minMs, this.lastPress + QUIET);
      if (now >= until) {
        this.armed = true;
        screen.classList.remove('guarded', 'pressed');
        screen.classList.add('ready');
        return;
      }
      bar.style.setProperty('--arm', clamp(1 - (until - now) / Math.max(minMs, QUIET), 0, 1).toFixed(3));
      requestAnimationFrame(tick);
    };
    tick();
  }

  setShowFps(show: boolean): void {
    this.fpsShown = show;
    this.fpsEl.classList.toggle('hidden', !show);
    if (!show) {
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }
  }

  updateFps(dt: number): void {
    if (!this.fpsShown) return;
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc < 0.25) return;
    const fps = Math.round(this.fpsFrames / this.fpsAcc);
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    this.fpsEl.textContent = `${fps} FPS`;
    this.fpsEl.classList.toggle('warn', fps < 45 && fps >= 25);
    this.fpsEl.classList.toggle('low', fps < 25);
  }

  showMuteToast(muted: boolean): void {
    this.muteToastEl.textContent = muted ? 'Ton stumm (M)' : 'Ton aktiv (M)';
    this.muteToastEl.classList.add('show');
    window.clearTimeout(this.muteToastTimer);
    this.muteToastTimer = window.setTimeout(() => this.muteToastEl.classList.remove('show'), 1300);
  }

  /** Synchronisiert die Schwierigkeitsanzeige (z. B. nach Verlassen des Tutorials). */
  syncDifficulty(): void {
    this.pickDifficulty(getDifficulty(), false);
  }

  /** Räumt alle Kampf- und Modal-Anzeigen sauber auf (Rückkehr ins Hauptmenü ohne Neuladen). */
  resetForMenu(): void {
    this.showHud(false);
    this.showPause(false);
    this.deadScreen.classList.add('hidden');
    this.hideLevelUp();
    this.hideWeaponPick();
    this.hideSuperPick();
    this.hideBoss();
    this.setCharge('none', 0);
    this.setCombo(0, 0);
    this.setLoot({});
    this.announceEl.classList.remove('show');
    this.bannerEl.classList.remove('show');
    this.toast.classList.remove('show');
    this.cutin.classList.remove('show');
    this.slashLayer.classList.remove('show');
    this.root.querySelector('#enemy-intro')?.classList.remove('show');
    this.introQueue = [];
    window.clearTimeout(this.introT);
    window.clearTimeout(this.bannerTimer);
    window.clearTimeout(this.announceTimer);
    window.clearTimeout(this.toastTimer);
    window.clearTimeout(this.cutinTimer);
    this.root.querySelector('#btn-chapters')?.classList.add('hidden');
    const quit = this.root.querySelector('#btn-quit');
    if (quit) quit.textContent = 'Runde beenden';
    this.lowhp.style.opacity = '0';
    this.hitflash.style.opacity = '0';
    for (const d of this.dmgPool) {
      d.active = false;
      d.el.style.display = 'none';
    }
    this.lastHp = -1;
    this.lastHpMax = -1;
    this.lastXp = -1;
    this.lastXpNext = -1;
    this.lastLevel = -1;
    this.lastWave = -1;
    this.lastEnemies = -1;
    this.lastTimer = '';
    this.lastKills = -1;
    this.lastBossFrac = -1;
    this.lastCombo = 0;
    this.lastWeapons = '';
    this.lastSuper = '';
    document.getElementById('loot-toasts')?.replaceChildren();
  }

  // ------------------------------------------------------- Combo & Banner
  setCombo(count: number, timeFrac: number): void {
    const visible = count >= 3;
    if (count !== this.lastCombo) {
      const rose = count > this.lastCombo;
      this.lastCombo = count;
      this.comboEl.classList.toggle('show', visible);
      if (visible) {
        this.comboNum.textContent = String(count);
        const rank = count >= 100 ? 'ENTFESSELT' : count >= 60 ? 'KLINGENSTURM' : count >= 35 ? 'WÜTEND' : count >= 15 ? 'STARK' : '';
        this.comboRank.textContent = rank;
        const tier = count >= 60 ? 3 : count >= 35 ? 2 : count >= 15 ? 1 : 0;
        this.comboEl.dataset.tier = String(tier);
        this.comboEl.style.setProperty('--k', Math.min(1, count / 90).toFixed(2));
        if (tier > this.lastTier && rose) this.retrigger(this.comboEl, 'tierup');
        this.lastTier = tier;
        if (rose) {
          this.comboNum.classList.remove('bump');
          void this.comboNum.offsetWidth;
          this.comboNum.classList.add('bump');
        }
      }
    }
    if (visible) this.comboBar.style.transform = `scaleX(${Math.max(0, Math.min(1, timeFrac)).toFixed(3)})`;
  }

  /** CSS-Animation per Klasse neu starten */
  private retrigger(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  banner(big: string, small = ''): void {
    this.bannerEl.querySelector('.big')!.textContent = big;
    this.bannerEl.querySelector('.small')!.textContent = small;
    this.bannerEl.classList.remove('show');
    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add('show');
    if (this.bannerTimer) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove('show'), 1200);
  }

  // ------------------------------------------------------------- Screens
  showHud(visible: boolean): void {
    this.hud.classList.toggle('visible', visible);
  }

  // ------------------------------------------------------- Schwierigkeit
  private buildDifficulty(): void {
    const maxHp = Math.max(...DIFFICULTIES.map((d) => d.hp));
    const maxDmg = Math.max(...DIFFICULTIES.map((d) => d.dmg));
    const maxLoot = Math.max(...DIFFICULTIES.map((d) => d.loot));
    this.diffCards.innerHTML = '';
    DIFFICULTIES.forEach((d, i) => {
      const el = document.createElement('div');
      el.className = `diff-card d-${d.id}`;
      el.dataset.id = d.id;
      el.style.setProperty('--c', d.color);
      el.style.setProperty('--c2', d.color2);
      const pips = Array.from({ length: 5 }, (_, k) => `<i class="${k < d.threat ? 'on' : ''}"></i>`).join('');
      el.innerHTML = `
        <div class="dc-num">${i + 1}</div>
        <div class="dc-emblem">${difficultyEmblem(d)}</div>
        <div class="dc-name">${d.name}</div>
        <div class="dc-threat">${pips}</div>
        <div class="dc-stats">
          <div class="dc-stat"><span>Leben</span><div class="dc-bar"><i style="width:${(d.hp / maxHp) * 100}%"></i></div><b>${mult(d.hp)}</b></div>
          <div class="dc-stat"><span>Schaden</span><div class="dc-bar"><i style="width:${(d.dmg / maxDmg) * 100}%"></i></div><b>${mult(d.dmg)}</b></div>
          <div class="dc-stat dc-loot" title="Schmiede-Material"><span>Beute</span><div class="dc-bar"><i style="width:${(d.loot / maxLoot) * 100}%"></i></div><b>${mult(d.loot)}</b></div>
        </div>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.pickDifficulty(d);
      });
      el.addEventListener('dblclick', () => this.onStart?.());
      this.diffCards.appendChild(el);
    });
    this.pickDifficulty(getDifficulty(), false);
  }

  private pickDifficulty(d: Difficulty, fx = true): void {
    const changed = d !== getDifficulty();
    setDifficulty(d.id);
    for (const el of this.diffCards.children) (el as HTMLElement).classList.toggle('sel', (el as HTMLElement).dataset.id === d.id);
    const scr = this.startScreen;
    scr.dataset.diff = d.id;
    scr.style.setProperty('--dc', d.color);
    scr.style.setProperty('--dc2', d.color2);
    this.diffFlavor.innerHTML = `<b>${d.name}</b> — ${d.flavor}`;
    this.diffFlavor.classList.remove('in');
    void this.diffFlavor.offsetWidth;
    this.diffFlavor.classList.add('in');
    const play = this.root.querySelector('#play-diff') as HTMLElement;
    play.innerHTML = `${icon(d.icon)} ${d.name}`;
    this.setDifficultyHud(d);
    if (!fx || !changed) return;
    // Auswahl-Effekt (Atomic Bomb lässt alles beben, Wolfram schlägt schwer auf …)
    const card = this.diffCards.querySelector(`[data-id="${d.id}"]`) as HTMLElement;
    card.classList.remove('pop');
    scr.classList.remove('fx-baby', 'fx-breadstick', 'fx-normal', 'fx-wolfram', 'fx-atomic');
    void card.offsetWidth;
    card.classList.add('pop');
    scr.classList.add(`fx-${d.id}`);
    window.clearTimeout(this.diffFx);
    this.diffFx = window.setTimeout(() => {
      card.classList.remove('pop');
      scr.classList.remove(`fx-${d.id}`);
    }, 1100);
    this.onDifficulty?.(d);
  }

  /** Anzeige der Schwierigkeit in HUD, Pause und Game Over */
  setDifficultyHud(d: Difficulty = getDifficulty()): void {
    const style = `--c:${d.color};--c2:${d.color2}`;
    const hud = this.root.querySelector('#hud-diff') as HTMLElement;
    hud.setAttribute('style', style);
    hud.dataset.diff = d.id;
    hud.innerHTML = `${icon(d.icon)}<b>${d.name}</b>`;
    for (const id of ['pause-diff', 'dead-diff']) {
      const el = this.root.querySelector(`#${id}`) as HTMLElement;
      el.setAttribute('style', style);
      el.dataset.diff = d.id;
      el.innerHTML = `<span class="bi">${icon(d.icon)}</span><span class="bn">${d.name}</span><em>Leben ${mult(d.hp)} · Schaden ${mult(d.dmg)} · Beute ${mult(d.loot)}</em>`;
    }
  }

  /** Steckbrief, wenn ein neuer Gegner zum ersten Mal auftaucht */
  enemyIntro(name: string, tip: string, icon: string, color: string): void {
    this.introQueue.push({ name, tip, icon, color });
    if (this.introQueue.length === 1) this.showNextIntro();
  }

  private showNextIntro(): void {
    const it = this.introQueue[0];
    if (!it) return;
    const el = this.root.querySelector('#enemy-intro') as HTMLElement;
    el.style.setProperty('--c', it.color);
    el.innerHTML = `<div class="ei-icon">${icon(it.icon)}</div><div class="ei-txt"><div class="ei-new">Neuer Gegner</div><div class="ei-name">${it.name}</div><div class="ei-tip">${it.tip}</div></div><i class="ei-time"></i>`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    window.clearTimeout(this.introT);
    this.introT = window.setTimeout(() => {
      el.classList.remove('show');
      this.introT = window.setTimeout(() => {
        this.introQueue.shift();
        this.showNextIntro();
      }, 450);
    }, 5200);
  }

  /** Pausenmenü im Tutorial: zur Kapitelwahl oder ganz raus */
  setTutorialPause(): void {
    this.root.querySelector('#btn-chapters')!.classList.remove('hidden');
    this.root.querySelector('#btn-quit')!.textContent = 'Tutorial beenden';
  }

  /**
   * Der Browser übersetzt Verläufe, Masken und Unschärfen erst, wenn er sie zum
   * ersten Mal malt – beim Bossauftritt standen dafür zwei Bilder still. Darum
   * liegen Kopien der großen Einblendungen kurz unsichtbar über dem Ladebild.
   */
  prime(): HTMLElement {
    const box = document.createElement('div');
    box.className = 'prime';
    const hud = document.createElement('div');
    hud.className = 'hud visible';
    const copy = (el: Element | null, cls: string, into: HTMLElement = hud): HTMLElement | null => {
      if (!el) return null;
      const c = el.cloneNode(true) as HTMLElement;
      c.classList.remove('hidden');
      c.classList.add(...cls.split(' '));
      for (const t of c.querySelectorAll('.big, .small, .bc-kicker, .bc-name, .bc-title, .bc-hint')) t.textContent = 'Welle 5';
      into.appendChild(c);
      return c;
    };
    for (const kind of ['wave', 'boss', 'win']) {
      const c = copy(this.announceEl, 'show');
      if (c) c.dataset.kind = kind;
    }
    copy(this.bannerEl, 'show');
    copy(this.bossWrap, 'active enter tinted hurt');
    const combo = copy(this.comboEl, 'show tierup');
    if (combo) combo.dataset.tier = '3';
    const intro = copy(this.root.querySelector('#enemy-intro'), 'show');
    if (intro) intro.innerHTML = `<div class="ei-icon">${icon('ui-super')}</div><div class="ei-txt"><div class="ei-new">Neu</div><div class="ei-name">Neu</div></div><i class="ei-time"></i>`;
    copy(document.querySelector('.bosscard'), 'show', box);
    copy(this.cutin, 'show', box);
    const level = copy(this.levelupScreen, 'primed', box);
    const cards = level?.querySelector('.cards, #lu-cards');
    if (cards) cards.innerHTML = ['common', 'rare', 'epic', 'legendary'].map((r) => `<div class="card ${r}"><div class="num">1</div><div class="icon">${icon('ui-super')}</div><div class="name">Neu</div><span class="tag">Neu</span></div>`).join('');
    // als Letztes: hinter einem offenen Fenster blendet sich das HUD aus
    box.appendChild(hud);
    box.style.setProperty('--boss', '#ff8844');
    document.body.appendChild(box);
    return box;
  }

  hideStart(): void {
    this.startScreen.classList.add('hidden');
    // ein gedrückter Knopf soll nicht per Leertaste/Enter erneut auslösen
    (document.activeElement as HTMLElement | null)?.blur();
  }

  showStart(): void {
    this.startScreen.classList.remove('hidden');
  }

  /** Leuchtpunkt am Schmiede-Knopf, wenn sich etwas bauen oder aufwerten lässt. */
  setForgeHint(ready: boolean): void {
    const btn = this.root.querySelector('#btn-forge') as HTMLElement;
    btn.classList.toggle('ready', ready);
    (this.root.querySelector('#forge-sub') as HTMLElement).textContent = ready ? 'Du kannst schmieden!' : 'Taste F';
  }

  /** Hinweis am Chronik-Knopf, wenn Belohnungen bereitstehen. */
  setChronicleHint(unclaimed: number, discovered: number, total: number): void {
    const btn = this.root.querySelector('#btn-chronicle') as HTMLElement;
    btn.classList.toggle('ready', unclaimed > 0);
    (this.root.querySelector('#chronicle-sub') as HTMLElement).textContent =
      unclaimed > 0 ? `${unclaimed} Belohnung${unclaimed > 1 ? 'en' : ''}!` : `${discovered}/${total} · Taste C`;
  }

  /** Heldenknopf: gewählter Held und Leuchtpunkt, wenn es Neues gibt. */
  setHeroHint(ready: boolean, name: string): void {
    const btn = this.root.querySelector('#btn-heroes') as HTMLElement;
    btn.classList.toggle('ready', ready);
    (this.root.querySelector('#hero-sub') as HTMLElement).textContent = `${name} · Taste H`;
  }

  /** Kleine Meldung am Rand: was die Ader oder der Baum gebracht hat. */
  lootToast(id: MatId, n: number): void {
    let stack = document.getElementById('loot-toasts');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'loot-toasts';
      document.body.appendChild(stack);
    }
    const def = material(id);
    const el = document.createElement('div');
    el.className = 'loot-toast';
    el.style.setProperty('--mc', hex(def.color));
    el.innerHTML = `${icon(def.icon)}<b>+${n}</b><span>${def.name}</span>`;
    stack.appendChild(el);
    window.setTimeout(() => el.remove(), 3200);
  }

  /** In dieser Runde gesammelte Materialien. `bump` = gerade dazugekommen. */
  setLoot(loot: Partial<Record<MatId, number>>, bump?: MatId): void {
    const box = this.root.querySelector('#loot-hud') as HTMLElement;
    for (const m of MATERIALS) {
      const n = loot[m.id] ?? 0;
      let el = box.querySelector<HTMLElement>(`[data-mat="${m.id}"]`);
      if (!n) {
        el?.remove();
        continue;
      }
      if (!el) {
        el = document.createElement('span');
        el.dataset.mat = m.id;
        el.style.setProperty('--mc', hex(m.color));
        el.title = m.name;
        el.innerHTML = `${icon(m.icon)}<b></b>`;
        box.appendChild(el);
      }
      el.querySelector('b')!.textContent = String(n);
      if (m.id === bump) {
        el.classList.remove('bump');
        void el.offsetWidth;
        el.classList.add('bump');
      }
    }
  }

  showPause(visible: boolean): void {
    this.pauseScreen.classList.toggle('hidden', !visible);
  }

  showGameOver(level: number, wave: number, kills: number, time: number, loot: Partial<Record<MatId, number>>): void {
    const got = MATERIALS.filter((m) => loot[m.id]);
    (this.root.querySelector('#dead-loot') as HTMLElement).innerHTML = got.length
      ? `<h3>Beute für die Schmiede</h3>${got.map((m) => `<span style="--mc:${hex(material(m.id).color)}">${icon(m.icon)}<b>${loot[m.id]}</b> ${m.name}</span>`).join('')}`
      : '';
    this.deadStats.innerHTML = `
      <div class="result"><div class="v">${wave}</div><div class="k">Welle</div></div>
      <div class="result"><div class="v">${kills}</div><div class="k">Kills</div></div>
      <div class="result"><div class="v">${level}</div><div class="k">Stufe</div></div>
      <div class="result"><div class="v">${formatTime(time)}</div><div class="k">Zeit</div></div>
    `;
    this.deadScreen.classList.remove('hidden');
    this.guard(this.deadScreen, 800);
  }

  showLevelUp(level: number, cards: Upgrade[], currentStacks: Record<string, number>, onPick: (u: Upgrade) => void): void {
    this.cards = cards;
    this.pickHandler = onPick;
    this.luLevel.textContent = String(level);
    this.luCards.innerHTML = '';
    cards.forEach((u, i) => {
      const stacks = currentStacks[u.id] ?? 0;
      const el = document.createElement('div');
      el.className = `card ${u.rarity}`;
      el.innerHTML = `
        <div class="num">${i + 1}</div>
        <div class="icon">${icon(u.icon)}</div>
        <div class="name">${u.name}</div>
        <div class="desc">${u.desc}</div>
        <span class="tag">${RARITY_LABEL[u.rarity]} · ${stacks + 1} / ${u.max > 100 ? '∞' : u.max}</span>
      `;
      el.addEventListener('click', () => {
        if (!this.canClick()) return;
        this.commitLevelUp(el, u);
      });
      this.luCards.appendChild(el);
    });
    cardFx(this.luCards);
    // die "STUFE n"-Einblendung darf nicht hinter den Karten weiterlaufen
    this.bannerEl.classList.remove('show');
    this.levelupScreen.classList.remove('hidden');
    this.guard(this.levelupScreen, 650);
  }

  /** Wahl eines Aufstiegs: kurzer Auswahl-Moment, dann geht es weiter wie bisher. */
  private commitLevelUp(card: HTMLElement | undefined, u: Upgrade): void {
    const handler = this.pickHandler;
    if (!handler) return;
    this.pickHandler = null;
    this.armed = false;
    commitCard(card, this.levelupScreen, () => handler(u));
  }

  // ------------------------------------------------------- Waffenauswahl
  showWeaponPick(
    wave: number,
    cards: WeaponDef[],
    inventory: WeaponDef[],
    meleeIdx: number,
    rangedIdx: number,
    onPick: (d: WeaponDef | null, replace: number) => void,
  ): void {
    this.wpData = cards;
    this.wpInv = inventory;
    this.wpHandler = onPick;
    this.wpChosen = null;
    this.wpSub.textContent = `Welle ${wave} überstanden – wähle eine neue Waffe`;
    this.wpCards.innerHTML = '';
    cards.forEach((w, i) => {
      const el = document.createElement('div');
      el.className = `card weapon-card ${w.rarity}`;
      el.style.setProperty('--ic', hex(w.color));
      el.innerHTML = `
        <div class="num">${i + 1}</div>
        <div class="icon">${icon(w.icon)}</div>
        <div class="name">${w.name}</div>
        <div class="wcat ${w.cat}">${w.cat === 'melee' ? 'Nahkampf · Linksklick' : 'Fernkampf · Rechtsklick'}</div>
        <div class="desc">${w.desc}</div>
        <div class="special">${w.special}</div>
        <div class="wstats">${weaponStats(w)}</div>
        <span class="tag">${RARITY_LABEL[w.rarity]}</span>
      `;
      el.addEventListener('click', () => {
        if (this.canClick()) this.chooseWeapon(w);
      });
      this.wpCards.appendChild(el);
    });
    cardFx(this.wpCards);
    void meleeIdx;
    void rangedIdx;
    this.showWpCards();
    this.weaponScreen.classList.remove('hidden');
    this.guard(this.weaponScreen, 650);
  }

  private showWpCards(): void {
    this.wpChosen = null;
    this.wpCards.classList.remove('hidden');
    this.wpReplace.classList.add('hidden');
  }

  private chooseWeapon(w: WeaponDef): void {
    if (this.wpInv.length < 10) {
      const idx = this.wpData.indexOf(w);
      this.armed = false;
      commitCard(this.wpCards.children[idx] as HTMLElement | undefined, this.weaponScreen, () => this.finishWp(w, -1));
      return;
    }
    this.wpChosen = w;
    this.wpSlots.innerHTML = '';
    this.wpInv.forEach((old, i) => {
      const sameCat = this.wpInv.filter((x) => x.cat === old.cat).length;
      const allowed = old.cat === w.cat || sameCat > 1;
      const el = document.createElement('div');
      el.className = `wp-slot ${old.cat}${allowed ? '' : ' locked'}`;
      el.innerHTML = `<span class="k">${i === 9 ? 0 : i + 1}</span><span class="i">${icon(old.icon)}</span><span class="n">${old.name}</span>`;
      if (allowed) {
        el.addEventListener('click', () => {
          if (this.canClick()) this.pickReplace(i);
        });
      }
      else el.title = 'Letzte Waffe dieser Art – kann nicht ersetzt werden';
      this.wpSlots.appendChild(el);
    });
    this.wpCards.classList.add('hidden');
    this.wpReplace.classList.remove('hidden');
    // Doppelklick auf die Karte darf nicht gleich einen Platz ersetzen
    this.guard(this.weaponScreen, 300);
  }

  private pickReplace(i: number): void {
    const w = this.wpChosen;
    if (!w || i >= this.wpInv.length) return;
    const old = this.wpInv[i];
    const sameCat = this.wpInv.filter((x) => x.cat === old.cat).length;
    if (old.cat !== w.cat && sameCat <= 1) return;
    this.finishWp(w, i);
  }

  private finishWp(w: WeaponDef | null, replace: number): void {
    const h = this.wpHandler;
    this.wpHandler = null;
    h?.(w, replace);
  }

  // ------------------------------------------------------- Superattacken
  showSuperPick(level: number, cards: SuperDef[], owned: SuperKind | null, rank: number, onPick: (d: SuperDef) => void): void {
    this.superData = cards;
    this.superHandler = onPick;
    this.superSub.textContent = `Stufe ${level} erreicht – wähle deine ultimative Kraft`;
    this.superCards.innerHTML = '';
    cards.forEach((d, i) => {
      const upgrade = d.id === owned;
      const el = document.createElement('div');
      el.className = `card super-card${upgrade ? ' upgrade' : ''}`;
      el.style.setProperty('--ic', hex(d.color));
      el.style.setProperty('--sc', hex(d.color));
      el.style.setProperty('--sc2', hex(d.color2));
      el.innerHTML = `
        <div class="num">${i + 1}</div>
        <div class="icon">${icon(d.icon)}</div>
        <div class="name">${d.name}</div>
        <div class="sutitle">„${d.title}“</div>
        <div class="desc">${d.desc}</div>
        <span class="tag">${upgrade ? `Aufwertung auf Stufe ${romanRank(rank + 1)}` : owned ? 'Ersetzt deine Superattacke' : 'Neu'}</span>
      `;
      el.addEventListener('click', () => {
        if (this.canClick()) this.finishSuper(d);
      });
      this.superCards.appendChild(el);
    });
    cardFx(this.superCards);
    this.superScreen.classList.remove('hidden');
    this.guard(this.superScreen, 750);
  }

  private finishSuper(d: SuperDef): void {
    const h = this.superHandler;
    if (!h) return;
    this.superHandler = null;
    this.armed = false;
    const idx = this.superData.indexOf(d);
    commitCard(this.superCards.children[idx] as HTMLElement | undefined, this.superScreen, () => h(d));
  }

  hideSuperPick(): void {
    this.superScreen.classList.add('hidden');
    this.superHandler = null;
  }

  /** Q-Kugel: Ladestand, Bereitschaft, laufende Attacke. */
  setSuper(def: SuperDef | null, rank: number, ratio: number, ready: boolean, active: boolean, charge: number, needed: number): void {
    const sig = `${def?.id}|${rank}|${ratio.toFixed(3)}|${ready}|${active}`;
    if (sig === this.lastSuper) return;
    this.lastSuper = sig;
    const o = this.superOrb;
    o.classList.toggle('locked', !def);
    o.classList.toggle('ready', ready);
    if (ready && !this.lastReady) this.retrigger(o, 'pop');
    this.lastReady = ready;
    o.classList.toggle('active', active);
    o.style.setProperty('--p', ratio.toFixed(3));
    if (def) {
      o.style.setProperty('--sc', hex(def.color));
      o.style.setProperty('--sc2', hex(def.color2));
      o.querySelector('.sico')!.innerHTML = icon(def.icon);
      o.querySelector('.slbl')!.innerHTML = `<b>${def.name} ${romanRank(rank)}</b><span>${active ? 'entfesselt!' : ready ? 'BEREIT – drücke Q' : `${Math.floor(charge)} / ${needed} Kills`}</span>`;
    } else {
      o.style.removeProperty('--sc');
      o.style.removeProperty('--sc2');
      o.querySelector('.sico')!.innerHTML = icon('ui-super');
      o.querySelector('.slbl')!.innerHTML = `<b>Superattacke</b><span>ab Stufe ${FIRST_SUPER_LEVEL}</span>`;
    }
  }

  superDenied(): void {
    this.superOrb.classList.remove('deny');
    void this.superOrb.offsetWidth;
    this.superOrb.classList.add('deny');
  }

  /** Großes Schriftband quer über den Bildschirm. */
  superCutin(def: SuperDef, rank: number): void {
    const c = this.cutin;
    c.style.setProperty('--sc', hex(def.color));
    c.style.setProperty('--sc2', hex(def.color2));
    c.innerHTML = `
      <div class="band b1"></div><div class="band b2"></div>
      <div class="speed">${'<i></i>'.repeat(14)}</div>
      <div class="txt">
        <div class="ico">${icon(def.icon)}</div>
        <div class="col"><div class="nm">${def.name}${rank > 1 ? ` <em>${romanRank(rank)}</em>` : ''}</div><div class="tt">${def.title}</div></div>
      </div>`;
    c.querySelectorAll<HTMLElement>('.speed i').forEach((el) => {
      el.style.top = `${10 + Math.random() * 80}%`;
      el.style.animationDelay = `${(Math.random() * 0.25).toFixed(2)}s`;
      el.style.width = `${20 + Math.random() * 40}%`;
    });
    c.classList.remove('show');
    void c.offsetWidth;
    c.classList.add('show');
    window.clearTimeout(this.cutinTimer);
    this.cutinTimer = window.setTimeout(() => c.classList.remove('show'), 1700);
  }

  /** Bildschirm wird von Schnitten durchzogen (Tausend Klingen). */
  superSlashes(color: number): void {
    const l = this.slashLayer;
    l.style.setProperty('--sc', hex(color));
    let html = '';
    for (let i = 0; i < 16; i++) {
      const top = 5 + Math.random() * 90;
      const rot = (Math.random() - 0.5) * 140;
      const delay = (Math.random() * 0.12).toFixed(3);
      html += `<i style="top:${top}%;transform:translate(-50%,-50%) rotate(${rot}deg);animation-delay:${delay}s"></i>`;
    }
    l.innerHTML = html;
    l.classList.remove('show');
    void l.offsetWidth;
    l.classList.add('show');
  }

  hideWeaponPick(): void {
    this.weaponScreen.classList.add('hidden');
    this.wpHandler = null;
  }

  // ---------------------------------------------------------- Waffenleiste
  setWeapons(inv: string[], meleeIdx: number, rangedIdx: number, forge: ForgeState): void {
    const sig = `${inv.join(',')}|${meleeIdx}|${rangedIdx}|${forge.version}`;
    if (sig === this.lastWeapons) return;
    this.lastWeapons = sig;
    let html = '';
    const slots = inv.length;
    for (let i = 0; i < slots; i++) {
      const key = i < 10 ? (i === 9 ? 0 : i + 1) : '';
      if (i < inv.length) {
        const w = weaponById(inv[i]);
        const active = i === meleeIdx || i === rangedIdx;
        const mods = forge.list(w.id).map(modById);
        const pips = mods.map((m) => `<b style="--mc:${hex(m.color)}"></b>`).join('');
        const title = mods.length ? `${w.name} · ${mods.map((m) => m.name).join(', ')}` : w.name;
        html += `<div class="slot ${w.cat}${active ? ' active' : ''}" data-slot="${i}" title="${title}"><span class="k">${key}</span><span class="i">${icon(w.icon)}</span><span class="pips">${pips}</span></div>`;
      } else {
        html += `<div class="slot empty"><span class="k">${key}</span></div>`;
      }
    }
    this.hotbar.innerHTML = html;
    this.hotbar.classList.toggle('few', inv.length <= 2);
    if (meleeIdx >= 0 && meleeIdx < inv.length) {
      const m = weaponById(inv[meleeIdx]);
      this.abMeleeName.textContent = m.name;
      this.abIcon('ab-melee-icon', m);
      this.abMeleeDesc.innerHTML = abilityText(forge.list(m.id), m.special);
    }
    if (rangedIdx >= 0 && rangedIdx < inv.length) {
      const r = weaponById(inv[rangedIdx]);
      this.abRangedName.textContent = r.name;
      this.abIcon('ab-ranged-icon', r);
      this.abRangedDesc.innerHTML = abilityText(forge.list(r.id), r.special);
    }
  }

  private abIcon(id: string, w: WeaponDef): void {
    const el = this.root.querySelector(`#${id}`) as HTMLElement;
    el.style.setProperty('--wc', hex(w.color));
    el.innerHTML = icon(w.icon);
  }

  weaponToast(w: WeaponDef, idx: number): void {
    this.toast.innerHTML = `<span class="i">${icon(w.icon)}</span><span class="n">${w.name}</span><span class="c ${w.cat}">${idx === 9 ? 0 : idx + 1} · ${w.cat === 'melee' ? 'Nahkampf' : 'Fernkampf'}</span>`;
    this.toast.classList.remove('show');
    void this.toast.offsetWidth;
    this.toast.classList.add('show');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), 1400);
  }

  hideLevelUp(): void {
    this.levelupScreen.classList.add('hidden');
    this.pickHandler = null;
  }

  // ----------------------------------------------------------------- HUD
  setHp(hp: number, max: number): void {
    const h = Math.max(0, Math.ceil(hp));
    const m = Math.round(max);
    if (h === this.lastHp && m === this.lastHpMax) return;
    const before = this.lastHp;
    const pct = `${Math.max(0, Math.min(100, (hp / max) * 100))}%`;
    this.lastHp = h;
    this.lastHpMax = m;
    this.hpFill.style.width = pct;
    this.hpGhost.style.width = pct;
    this.hpTxt.textContent = `${h} / ${m}`;
    const ratio = hp / max;
    this.lowhp.style.opacity = String(ratio < 0.35 && hp > 0 ? (0.35 - ratio) / 0.35 : 0);
    // Herzschlag bei wenig Leben, Treffer und Heilung bekommen eine eigene Reaktion
    const low = ratio < 0.3 && hp > 0;
    this.vitals.classList.toggle('low', low);
    this.lowhp.classList.toggle('beat', low);
    this.vitals.style.setProperty('--beat', `${(0.55 + Math.max(0, ratio) * 2.2).toFixed(2)}s`);
    if (before >= 0 && m === this.lastHpMax) {
      if (before - h >= Math.max(2, m * 0.02)) this.retrigger(this.vitals, 'hurt');
      else if (h - before >= Math.max(4, m * 0.04) && before > 0) this.retrigger(this.hpBar, 'heal');
    }
  }

  setXp(xp: number, xpNext: number, level: number): void {
    const x = Math.floor(xp);
    const n = Math.round(xpNext);
    if (x === this.lastXp && n === this.lastXpNext && level === this.lastLevel) return;
    if (this.lastLevel >= 0 && level > this.lastLevel) {
      this.retrigger(this.levelBadge, 'up');
      this.retrigger(this.xpBar, 'glint');
    } else if (this.lastXp >= 0 && x > this.lastXp) this.retrigger(this.xpBar, 'glint');
    this.lastXp = x;
    this.lastXpNext = n;
    this.lastLevel = level;
    this.xpFill.style.width = `${Math.max(0, Math.min(100, (xp / xpNext) * 100))}%`;
    const xpEl = this.root.querySelector('#hud-xp-txt') as HTMLElement;
    xpEl.textContent = `${x} / ${n}`;
    this.levelNum.textContent = String(level);
  }

  setWave(wave: number, enemies: number, intermission: number | null, time: number): void {
    if (wave !== this.lastWave) {
      this.lastWave = wave;
      this.waveTxt.innerHTML = wave > 0 ? `Welle <b>${wave}</b>` : 'Bereit';
      this.retrigger(this.waveTxt, 'bump');
    }
    if (enemies !== this.lastEnemies) {
      this.lastEnemies = enemies;
      this.enemyTxt.textContent = String(enemies);
      this.root.querySelector('#hud-hints')!.classList.toggle('show', wave === 1);
    }
    const t = intermission !== null && intermission > 0 ? `Nächste in ${Math.ceil(intermission)}` : formatTime(time);
    if (t !== this.lastTimer) {
      this.lastTimer = t;
      this.timerTxt.textContent = t;
    }
  }

  setKills(kills: number): void {
    if (kills !== this.lastKills) {
      this.lastKills = kills;
      this.killsTxt.textContent = String(kills);
    }
  }

  setDashReady(ready: boolean): void {
    this.dashKey.classList.toggle('ready', ready);
  }

  setCharge(kind: 'none' | 'sword' | 'bow', ratio: number, ready = true): void {
    const p = Math.max(0, Math.min(1, ratio));
    this.crosshair.classList.toggle('charging', kind !== 'none' && p > 0.01);
    this.crosshair.classList.toggle('bow', kind === 'bow');
    this.crosshair.classList.toggle('ready', kind === 'bow' && ready);
    if (kind !== 'none') this.crosshair.style.setProperty('--p', p.toFixed(3));
    this.swordMeter.style.width = kind === 'sword' ? `${p * 100}%` : '0%';
    this.bowMeter.style.width = kind === 'bow' ? `${p * 100}%` : '0%';
  }

  announce(big: string, small = '', boss = false): void {
    this.announceEl.querySelector('.big')!.textContent = big;
    this.announceEl.querySelector('.small')!.textContent = small;
    this.announceEl.classList.toggle('boss', boss);
    this.announceEl.dataset.kind = boss ? 'boss' : /geschafft|besiegt/i.test(big) ? 'win' : /^welle/i.test(big) ? 'wave' : 'info';
    this.announceEl.classList.remove('show');
    void this.announceEl.offsetWidth;
    this.announceEl.classList.add('show');
    if (this.announceTimer) window.clearTimeout(this.announceTimer);
    this.announceTimer = window.setTimeout(() => this.announceEl.classList.remove('show'), 2700);
  }

  showBoss(name: string): void {
    this.bossName.textContent = name;
    this.bossGhost.style.transition = 'none';
    this.bossGhost.style.width = '100%';
    void this.bossGhost.offsetWidth;
    this.bossGhost.style.transition = '';
    this.bossWrap.classList.add('active');
    this.retrigger(this.bossWrap, 'enter');
    this.lastBossFrac = -1;
  }

  setBossHp(frac: number, hp: number, max: number): void {
    const f = Math.max(0, Math.min(1, frac));
    if (Math.abs(f - this.lastBossFrac) > 0.001) {
      if (this.lastBossFrac >= 0 && f < this.lastBossFrac) this.retrigger(this.bossWrap, 'hurt');
      this.lastBossFrac = f;
      this.bossFill.style.width = `${f * 100}%`;
      this.bossGhost.style.width = `${f * 100}%`;
      this.bossWrap.classList.toggle('low', f < 0.25);
    }
    this.bossHpTxt.textContent = `${Math.ceil(hp)} / ${Math.ceil(max)}`;
  }

  hideBoss(): void {
    this.bossWrap.classList.remove('active');
  }

  flashHit(): void {
    this.hitflash.style.transition = 'none';
    this.hitflash.style.opacity = '1';
    void this.hitflash.offsetWidth;
    this.hitflash.style.transition = 'opacity 0.45s ease';
    this.hitflash.style.opacity = '0';
  }

  hitmark(): void {
    this.crosshair.classList.remove('hit');
    void this.crosshair.offsetWidth;
    this.crosshair.classList.add('hit');
    if (this.hitmarkTimer) window.clearTimeout(this.hitmarkTimer);
    this.hitmarkTimer = window.setTimeout(() => this.crosshair.classList.remove('hit'), 240);
  }

  // ---------------------------------------------------------- Damage-Text
  spawnDamageText(pos: THREE.Vector3, text: string, kind: DmgKind = 'normal', enemy = 0): void {
    if (!this.showDamageNumbers && kind !== 'label') return;
    const value = Number(text);
    const key = enemy && Number.isFinite(value) ? `${enemy}:${kind}` : '';
    const heavy = kind === 'crit' || kind === 'super';
    if (key) {
      const old = this.dmgPool.find((d) => d.active && d.key === key && d.maxLife - d.life < 0.5);
      if (old) {
        old.sum += value;
        old.el.textContent = String(old.sum) + (kind === 'crit' ? '!' : '');
        old.pos.x = pos.x;
        old.pos.z = pos.z;
        old.life = old.maxLife;
        old.scale = (kind === 'crit' ? 1.2 : 1) * (1 + Math.min(0.32, old.sum / 1600));
        // jeder weitere Treffer stößt die Zahl kurz an
        old.bump = 0.12;
        return;
      }
    }
    let slot: DmgText | null = null;
    for (let i = 0; i < this.dmgPool.length; i++) {
      const idx = (this.dmgCursor + i) % this.dmgPool.length;
      if (!this.dmgPool[idx].active) {
        slot = this.dmgPool[idx];
        this.dmgCursor = (idx + 1) % this.dmgPool.length;
        break;
      }
    }
    if (!slot) {
      slot = this.dmgPool[this.dmgCursor];
      this.dmgCursor = (this.dmgCursor + 1) % this.dmgPool.length;
    }
    // Bei vielen Treffern auf feste Bahnen verteilen, damit Zahlen nicht aufeinander liegen
    let busy = 0;
    for (const d of this.dmgPool) if (d.active) busy++;
    this.dmgLane = (this.dmgLane + 1) % 5;
    const lane = (this.dmgLane - 2) * 22 + (Math.random() - 0.5) * 10;
    slot.active = true;
    slot.key = key;
    slot.sum = key ? value : 0;
    slot.pos.copy(pos);
    slot.maxLife = kind === 'crit' ? 1.05 : kind === 'player' ? 0.9 : busy > 22 ? 0.58 : 0.72;
    slot.life = slot.maxLife;
    slot.vy = kind === 'crit' ? 4.2 : 2.6;
    slot.vx = lane * 1.6;
    slot.offsetX = lane * 0.4;
    // Gedränge: kleine Treffer werden dezenter, Wuchtiges bleibt groß
    const crowd = heavy ? 1 : busy > 34 ? 0.78 : busy > 20 ? 0.9 : 1;
    slot.scale = (kind === 'crit' ? 1.2 : kind === 'player' ? 1.15 : 1) * crowd;
    slot.punch = kind === 'crit' ? 1 : kind === 'super' ? 0.7 : 0;
    slot.bump = 0;
    slot.el.textContent = kind === 'crit' ? `${text}!` : text;
    slot.el.className = `dmg${kind === 'normal' ? '' : ' ' + kind}${busy > 20 && !heavy ? ' crowd' : ''}`;
    slot.el.style.zIndex = heavy ? '3' : kind === 'dot' || kind === 'arrow' ? '0' : '1';
    slot.el.style.display = 'block';
    slot.el.style.opacity = '1';
  }

  updateDamage(dt: number, camera: THREE.Camera): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const d of this.dmgPool) {
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        d.el.style.display = 'none';
        continue;
      }
      d.pos.y += d.vy * dt;
      d.vy *= Math.exp(-4.5 * dt);
      d.offsetX += d.vx * dt;
      d.vx *= Math.exp(-4 * dt);
      if (d.bump > 0) d.bump = Math.max(0, d.bump - dt);
      const k = d.life / d.maxLife;
      this.camVec.copy(d.pos).project(camera);
      if (this.camVec.z > 1 || this.camVec.z < -1) {
        d.el.style.opacity = '0';
        continue;
      }
      const sx = (this.camVec.x * 0.5 + 0.5) * w + d.offsetX;
      const sy = (-this.camVec.y * 0.5 + 0.5) * h;
      // aufploppen: kurz übergroß, dann einrasten; Kritische schlagen härter ein und wackeln aus
      const age = d.maxLife - d.life;
      const popT = d.punch ? 0.2 : 0.14;
      const popAmp = d.punch ? 1.5 * d.punch + 0.4 : 0.9;
      let pop = age < popT ? 1 + popAmp * Math.pow(1 - age / popT, 2) : 1;
      if (d.bump > 0) pop *= 1 + d.bump * 1.6;
      const rot = d.punch && age < 0.32 ? Math.sin(age * 46) * (1 - age / 0.32) * 7 * d.punch : 0;
      const scale = d.scale * pop * (k < 0.35 ? 0.82 + k * 0.51 : 1);
      const opacity = k < 0.35 ? k / 0.35 : 1;
      d.el.style.left = `${sx.toFixed(1)}px`;
      d.el.style.top = `${sy.toFixed(1)}px`;
      d.el.style.opacity = opacity.toFixed(2);
      d.el.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(2)})${rot ? ` rotate(${rot.toFixed(1)}deg)` : ''}`;
    }
  }
}

function weaponStats(w: WeaponDef): string {
  if (w.melee) {
    const m = w.melee;
    return `Schaden <b>${m.dmg}</b> · Tempo <b>${(1 / Math.max(m.cd, m.dur * 0.9)).toFixed(1)}/s</b> · Reichweite <b>${m.range.toFixed(1)} m</b>`;
  }
  const r = w.ranged!;
  const count = r.count > 1 ? ` ×${r.count}` : '';
  const speed = r.charge > 0 ? `Aufladen <b>${r.charge.toFixed(1)} s</b>` : `Feuerrate <b>${r.rate ?? 6}/s</b>`;
  return `Schaden <b>${r.dmg}${count}</b> · ${speed}`;
}

function hex(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}

function mult(v: number): string {
  return `×${v.toFixed(2).replace(/\.?0+$/, '').replace('.', ',')}`;
}

/** Animiertes Emblem je Schwierigkeit (reines HTML/CSS) */
function difficultyEmblem(d: Difficulty): string {
  switch (d.id) {
    case 'baby':
      return `<div class="em em-baby"><span class="face">${icon('d-baby')}</span><i class="tear l"></i><i class="tear r"></i><i class="tear l t2"></i><i class="tear r t2"></i></div>`;
    case 'breadstick':
      return `<div class="em em-bread"><span class="loaf">${icon('d-breadstick')}</span>${Array.from({ length: 6 }, (_, i) => `<i class="crumb" style="--i:${i}"></i>`).join('')}</div>`;
    case 'normal':
      return `<div class="em em-normal"><span class="swords">${icon('d-normal')}</span><i class="gleam"></i></div>`;
    case 'wolfram':
      return `<div class="em em-wolfram"><div class="tile"><small>74</small><b>W</b><em>183,84</em></div></div>`;
    case 'atomic':
      return `<div class="em em-atomic"><i class="wave"></i><i class="wave w2"></i><div class="core"><span class="tre">\u2622\uFE0E</span></div></div>`;
  }
}
