import * as THREE from 'three';
import { arsenalShot } from './arsenalShots';
import { warmupGroup } from './vfx/magic';
import { makeCharMaterial } from './models';
import { AudioSys } from './audio';
import { BossDirector, type SpawnItem } from './boss/director';
import type { AffixId } from './boss/elites';
import { CameraRig } from './camera';
import { CheatConsole } from './cheats';
import { Discovery } from './discovery';
import { Effects, type HitKind } from './effects';
import { PlayerFooting } from './footing';
import { EnemyManager, NEW_ENEMY_TABLE, pickEnemyType, type Enemy, type EnemyType, type SpawnOpts } from './enemies';
import { ENEMY_INFO, warmupKin } from './enemyAI';
import { IDLE_CONTROLS, Input, type Controls } from './input';
import { type ModDef } from './forge';
import { ForgeMelee } from './forgeMelee';
import { ForgeRanged } from './forgeRanged';
import { ForgeScreen } from './forgeScreen';
import { dropYield, Meta, type MatId } from './meta';
import { kitWarmup } from './heroKits';
import { HeroScreen } from './heroScreen';
import { HeroSystem } from './heroSystem';
import { Harvest } from './harvest';
import { getDifficulty, setDifficulty, type DifficultyId } from './difficulty';
import { clamp, damp, pick } from './math';
import { PickupManager } from './pickups';
import { markers } from './markers';
import type { Coop } from './net/coop';
import { Lobby } from './net/lobby';
import { PostFX, RENDER_PROFILES } from './postfx';
import { lightField } from './render/lightField';
import { AutoScale } from './render/autoScale';
import { captureSky, heroPoint, recaptureSky, stepSky } from './render/shared';
import { Player } from './player';
import { ProjectileManager } from './projectiles';
import { BASE_SENSITIVITY, SettingsScreen, type GameSettings, type QualityLevel } from './settings';
import { FIRST_SUPER_LEVEL, isSuperLevel, rollSupers, SUPERS, SuperSystem, superById, type SuperDef } from './supers';
import { makeGlowTexture } from './textures';
import { TimeControl } from './time';
import { TouchControls } from './touch';
import { UI } from './ui';
import { rollUpgrades, type Upgrade } from './upgrades';
import { rollWeapons, WEAPONS, weaponById, type OnHit, type WeaponDef } from './weapons';
import { setHeightSource, World } from './world';
import { sandbox } from './sandbox';
import { TutorialMenu } from './tutorial/menu';
import { loadTutorial } from './tutorial/progress';
import { Tutorial } from './tutorial/tutorial';
import { createRealm, RealmRuntime } from './worlds/runtime';
import { WorldScreen } from './worlds/screen';

export type GameState = 'menu' | 'playing' | 'paused' | 'levelup' | 'weaponpick' | 'superpick' | 'relicpick' | 'mining' | 'console' | 'dead';
type WaveState = 'idle' | 'intermission' | 'spawning' | 'fighting';
const WAVE_STATES: WaveState[] = ['idle', 'intermission', 'spawning', 'fighting'];

/** Wo in dieser Welle etwas auftaucht: [Art, Stelle, Verzögerung] */
export interface WavePlan {
  nodes: [string, THREE.Vector3, number][];
  places: [string, THREE.Vector3][];
}

/** Wie sich ein Treffer anfühlt und aussieht. */
export interface HitOpts {
  kind?: HitKind;
  color?: number;
  /** ~0.5 (leicht) bis 1.6 (wuchtig) */
  power?: number;
  /** Schwungrichtung bei Hieben: 1 oder -1 */
  swipe?: number;
  /** wirft den Gegner in die Luft */
  launch?: number;
  heavy?: boolean;
  /** Schaden kommt schon von der Seelenfessel – nicht erneut weiterreichen */
  bonded?: boolean;
  /** Schaden eines Relikts: zählt nicht als eigener Treffer und löst keine Relikte aus */
  relic?: boolean;
  /** Schleichschaden (Auren): ohne Wucht und Taumeln */
  soft?: boolean;
  hideNumber?: boolean;
  /** Brandschaden: gehört dem, der das Feuer gelegt hat */
  burn?: boolean;
}

const COMBO_WINDOW = 2.8;

const BOSS_NAMES = [
  'MORVATH, DER ZERFLESCHER',
  "THAL'GOR, HERRSCHER DER KLUFT",
  'DIE KARMESINROTE FÜRSTIN',
  'URKHAN, DER KNOCHENTITAN',
  'VESPER, SCHATTENFÜRST',
  'GRUMLOK, DER VERSCHLINGER',
];

/** Spieltempo im Kampf (Bewegung, Angriffe, Abklingzeiten) */
const GAME_TEMPO = 1.12;
/** Blickrichtung der Menükamera (vom Ritter aus gesehen). */
const MENU_AZIMUTH = -1.38;
/** Neigung: positiv = nach unten schauen, negativ = nach oben. */
const PITCH_MIN = -0.62;
const PITCH_MAX = 1.05;
const AIM_RANGE = 170;
/** Von hier aus nach dem Neuladen direkt in die Schmiede */
const FORGE_FLAG = 'klingensturm.openForge';
/** …oder in die Kapitelwahl bzw. den Menü-Rundgang des Tutorials */
const TUTORIAL_FLAG = 'klingensturm.openTutorial';

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly audio = new AudioSys();
  readonly input: Input;
  readonly effects: Effects;
  readonly world: World;
  readonly player: Player;
  private readonly alone: readonly Player[];
  /** gemeinsame Runde übers Netz; null = allein unterwegs */
  coop: Coop | null = null;
  /** Räume gründen, beitreten und warten */
  readonly lobby: Lobby;
  readonly enemies: EnemyManager;
  readonly projectiles: ProjectileManager;
  readonly pickups: PickupManager;
  readonly ui: UI;
  readonly postfx: PostFX;
  readonly supers: SuperSystem;
  readonly forgeMelee: ForgeMelee;
  readonly forgeRanged: ForgeRanged;
  readonly cheats: CheatConsole;
  /** Regie über Bosse, Elite-Gegner und ihre Bodenangriffe */
  readonly bosses: BossDirector;
  /** Dauerhafter Fortschritt: Materialien, Waffen, Stufen */
  readonly meta = new Meta();
  private readonly harvest: Harvest;
  private readonly smithy: ForgeScreen;
  /** Relikte, Orte auf der Karte und Chronik */
  readonly discovery: Discovery;
  /** Multi-Touch-Steuerung für Smartphone & Tablet */
  readonly touch: TouchControls;
  /** Gewählter Held samt Mechanik, und seine Auswahlhalle */
  readonly hero: HeroSystem;
  private readonly hall: HeroScreen;
  /** Regeln und Anzeigen der gewählten Welt */
  readonly realm: RealmRuntime;
  private readonly worldScreen: WorldScreen;
  /** In dieser Runde gesammelt */
  private runLoot: Partial<Record<MatId, number>> = {};
  readonly footing: PlayerFooting;
  private consolePrev: GameState | null = null;
  /** läuft gerade das Tutorial? Dann gibt es keine Wellen, und nichts wird gespeichert */
  tutorial: Tutorial | null = null;
  private tutorialStart: number | null = null;
  private savedDiffBeforeTutorial: DifficultyId | null = null;
  private readonly tutorialMenu: TutorialMenu;
  readonly settings: SettingsScreen;
  private settingsReturn: 'menu' | 'paused' | null = null;
  private qualityApplied: QualityLevel | null = null;
  private bootDone = false;

  state: GameState = 'menu';
  cameraYaw = 0;
  cameraPitch = 0.3;
  cameraDist = 8.6;
  /** 0 = normale Kamera, 1 = Schulterblick beim Bogenspannen */
  aimBlend = 0;
  private focusAmt = 1;
  private autoScale = new AutoScale((s) => this.postfx.setScale(s));
  readonly aimDir = new THREE.Vector3(0, 0, -1);
  readonly aimPoint = new THREE.Vector3();
  private lookDir = new THREE.Vector3(0, 0, -1);
  private tmpOrbit = new THREE.Vector3();

  private camTarget = new THREE.Vector3(0, 2, 0);
  readonly camRig = new CameraRig();
  private readonly timeCtl = new TimeControl();
  private tmpHit = new THREE.Vector3();
  /** Treffer im laufenden Frame (begrenzt Effekte bei Massentreffern) */
  private frameHits = 0;
  private combo = 0;
  private comboT = 0;

  wave = 0;
  kills = 0;
  runTime = 0;
  private waveState: WaveState = 'idle';
  private intermissionT = 0;
  private spawnQueue: SpawnItem[] = [];
  private waveClock = 0;
  /** Koop-Gast: so viele Gegner meldet der Gastgeber */
  private remaining = 0;
  private boss: Enemy | null = null;
  /** schon vorgestellte neue Gegner */
  private seenTypes = new Set<EnemyType>();
  /** frische Gräber für den Seelenhirten */
  private soulSites: { x: number; z: number; t: number }[] = [];
  private bossName = '';
  private pendingWeaponPick = false;
  private pendingSuperPick = false;
  private superDeniedT = 0;
  /** Restzeit des Zeitlupen-Moments vor einem Auswahlfenster */
  private modalT = 0;

  private menuTime = 0;
  private warmup: THREE.Group | null = null;
  private warmupFrames = 0;
  private prime: HTMLElement | null = null;
  private deadT = 0;
  private deathShown = false;
  private lastDieSound = 0;

  // Pointer-Lock-Handshake (Start / Fortsetzen / nach Level-Up)
  private lockPurpose: 'start' | 'resume' | 'continue' | null = null;
  private lockFails = 0;
  private lockWatchdog = 0;
  private lockRetry = 0;

  private tmpFwd = new THREE.Vector3();
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;

  constructor(container: HTMLElement) {
    // ---- Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    // Fehlerprotokolle der Shader auslesen hält das Bild an – nur beim Entwickeln
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 2200);
    this.camera.position.set(0, 8, 22);

    this.input = new Input(this.renderer.domElement);
    this.ui = new UI();
    // das Gelände der Welt muss feststehen, bevor Effekte die Bodenhöhen merken
    const realm = createRealm();
    if (realm) setHeightSource(realm.land.walk, realm.land.drawn);
    this.effects = new Effects(this.scene);
    this.effects.ribbons.camera = this.camera;
    this.warmup = warmupGroup();
    this.scene.add(this.warmup);
    // Waffenkopien (Wachposten) nutzen die beidseitige Figurenvariante
    const twoSided = new THREE.Mesh(new THREE.OctahedronGeometry(1), makeCharMaterial(0xffffff, 0.9, THREE.DoubleSide, 0.45));
    twoSided.frustumCulled = false;
    this.warmup.add(twoSided);
    this.effects.onShockwave = (p, strength, size) => this.postfx.shockwave(p, strength, size);
    this.world = new World(this.scene, realm);
    const ground = () => new THREE.Color((this.scene.fog as THREE.FogExp2).color).multiplyScalar(0.18);
    captureSky(this.renderer, this.world.skyMesh, ground());
    const day = this.world.day;
    if (day) {
      day.onSky = () => recaptureSky(ground());
      day.onThunder = (delay, strength) => this.audio.skyThunder(delay, strength);
      day.startMenu();
    }
    this.footing = new PlayerFooting(this.scene);
    this.player = new Player(this.scene);
    this.alone = [this.player];
    this.enemies = new EnemyManager(this.scene, this.world);
    this.projectiles = new ProjectileManager(this.scene, makeGlowTexture());
    this.pickups = new PickupManager(this.scene);
    this.postfx = new PostFX(this.renderer, this.scene, this.camera);
    this.postfx.look = this.world.look;
    this.supers = new SuperSystem(this.scene);
    const pellet = arsenalShot('pellet');
    pellet.frustumCulled = false;
    this.warmup.add(this.supers.rites.warmup(), pellet);
    this.effects.afterimage(pellet, 0x000000, 0.3); // Schattenecho
    this.forgeMelee = new ForgeMelee(this.scene);
    // Felszacken des Erdspalters ebenfalls vorab übersetzen
    this.warmup.add(this.forgeMelee.warmupMesh());
    this.forgeRanged = new ForgeRanged(this.scene);
    this.bosses = new BossDirector(this);
    this.warmup.add(this.bosses.warmup(), warmupKin());
    this.cheats = new CheatConsole(this, {
      open: () => this.openConsole(),
      close: () => this.closeConsole(),
      startWave: (n) => {
        this.spawnQueue = [];
        this.startWave(n);
      },
      spawn: (type, count) => {
        if (type === 'boss' && !this.bossName) this.bossName = pick(BOSS_NAMES);
        // ohne Wellen-Obergrenze: die Konsole darf alles
        for (let i = 0; i < count; i++) this.doSpawn(type, false);
      },
      killAll: () => {
        let n = 0;
        for (const e of this.enemies.list) {
          if (e.dead) continue;
          // die Konsole bricht auch Phasengrenzen und Schilde
          e.hpFloor = 0;
          e.shielded = false;
          e.wardedBy = null;
          this.damageEnemy(e, e.hp + 1e7, false, 0, 0, 0, 'super', { kind: 'magic', color: 0xffd27a, power: 0.6 });
          n++;
        }
        return n;
      },
      boss: (id) => this.bosses.cheatBoss(id),
      elite: (ids, type) => this.bosses.cheatElite(ids, type),
      grantLevels: (n) => {
        const p = this.player;
        for (let i = 0; i < n; i++) {
          p.level++;
          p.xpNext = Math.round(18 + p.level * 14 + Math.pow(p.level, 1.55) * 2.5);
          this.levelReward(p.level);
        }
        p.xp = 0;
        this.levelBurst();
      },
    });

    this.harvest = new Harvest(this);
    this.warmup.add(this.harvest.warmup());
    this.player.levelMult = (id) => this.meta.damageMult(id);
    this.smithy = new ForgeScreen(this.meta, this.audio, () => this.closeSmithy());
    this.discovery = new Discovery(this);
    this.warmup.add(this.discovery.warmup());
    this.hero = new HeroSystem(this);
    this.warmup.add(kitWarmup());
    this.hall = new HeroScreen(this, this.hero, () => this.closeHall());
    this.hall.prewarm(this.postfx);

    this.realm = new RealmRuntime(this, realm);
    this.warmup.add(this.realm.warmup());

    this.worldScreen = new WorldScreen(this.audio, () => this.ui.showStart());
    this.touch = new TouchControls(this);
    this.settings = new SettingsScreen({
      onChange: (s) => this.applySettings(s),
      onPreviewSfx: () => this.audio.previewSfx(),
      onPreviewMusic: () => { this.audio.start(); this.audio.music?.accent(true); },
      onPreviewAmbience: () => this.audio.previewAmbience(),
      onClick: () => {
        this.audio.start();
        this.audio.uiClick();
      },
      onClose: () => this.closeSettings(),
    });
    this.applySettings(this.settings.data);

    // ---- UI-Callbacks
    this.tutorialMenu = new TutorialMenu({
      start: (chapter) => this.startTutorial(chapter),
      hideStart: () => this.ui.hideStart(),
      showStart: () => this.ui.showStart(),
      click: () => {
        this.audio.start();
        this.audio.uiClick();
      },
    });
    this.ui.onTutorial = () => {
      if (!this.menuFree) return;
      this.audio.start();
      this.audio.uiClick();
      this.tutorialMenu.open();
    };
    this.lobby = new Lobby(this);
    this.ui.onCoop = () => {
      if (this.menuFree) this.openLobby();
    };
    this.ui.onSettings = () => this.openSettings();
    this.ui.onChapters = () => this.leaveTutorial('chapters');
    this.ui.onForge = () => this.openSmithy();
    this.ui.onHeroes = () => this.openHall();
    this.ui.onChronicle = () => {
      if (this.menuFree) this.discovery.openChronicle();
    };
    this.ui.onWorlds = () => this.openWorlds();
    this.ui.onRestartForge = () => this.returnToMenu('forge');
    this.ui.onPlayAgain = () => this.returnToMenu(this.lobby.waiting ? undefined : 'play');
    this.ui.onQuit = () => (this.coop ? this.lobby.quitRun() : this.returnToMenu());
    this.ui.onStart = () => this.startGame();
    this.ui.onDifficulty = (d) => {
      this.audio.start();
      this.audio.difficulty(d.id);
    };
    this.ui.onResume = () => this.resume();
    this.ui.onRestart = () => (this.coop ? this.lobby.leaveRun() : this.returnToMenu());
    this.ui.onEquipSlot = (i) => {
      if (this.state === 'playing') this.player.equip(i, this);
    };

    this.input.captureKeys = () => this.state === 'playing';
    this.input.onLockChange = (locked) => {
      if (locked) {
        if (this.lockPurpose) this.onLockAcquired();
      } else if (this.state === 'playing') {
        this.pause();
      }
    };
    this.input.onLockError = () => this.handleLockError();

    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      this.audio.setTabHidden(document.hidden);
      if (document.hidden) {
        if (this.state === 'playing') this.pause();
      } else {
        this.lastTime = performance.now();
      }
    });
    window.addEventListener('blur', () => {
      if (this.state === 'playing' && !this.input.locked) this.pause();
    });
    window.addEventListener('pointerdown', () => this.audio.start(), { once: true });
    window.addEventListener('keydown', () => this.audio.start(), { once: true });
    window.addEventListener('keydown', (e) => {
      // Cheat-Kombination wird gerade gegriffen oder Modifier gedrückt: nichts umschalten
      if (this.cheats.comboHeld() || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
      if (e.code === 'KeyM' && !typing && !e.repeat) {
        const muted = this.audio.toggleMute();
        this.settings.setMuted(muted);
        this.ui.showMuteToast(muted);
      }
      if ((e.code === 'Escape' || e.code === 'KeyP') && !typing && !e.repeat && this.state === 'playing' && !this.lockPurpose) {
        this.pause();
      }
    });

    this.applyLoadout();
    this.ui.setForgeHint(this.meta.hasAction());
    this.updateHeroHint();
    try {
      if (window.sessionStorage.getItem(FORGE_FLAG)) {
        window.sessionStorage.removeItem(FORGE_FLAG);
        this.openSmithy();
      }
      const tutorial = window.sessionStorage.getItem(TUTORIAL_FLAG);
      window.sessionStorage.removeItem(TUTORIAL_FLAG);
      // eine Einladung zum Koop geht vor
      const invited = this.lobby.resume();
      if (invited) window.sessionStorage.removeItem(FORGE_FLAG);
      else if (tutorial === 'chapters') this.tutorialMenu.open();
      else if (tutorial === 'tour') this.tutorialMenu.tour();
      else if (!loadTutorial().seen && this.state === 'menu' && !this.smithy.isOpen) this.tutorialMenu.welcome();
    } catch {
      /* ohne Sitzungsspeicher bleibt das Hauptmenü */
    }

    this.lastTime = performance.now();
    requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------ Schmiede & Beute
  /** Startwaffen und ihre Mutationen aus der Schmiede übernehmen. */
  private applyLoadout(): void {
    this.player.forge.load(WEAPONS.filter((w) => this.meta.isUnlocked(w.id)).map((w) => [w.id, this.meta.mods(w.id)]));
    const w = this.hero.loadout();
    this.player.resetLoadout(w.melee, w.ranged);
  }

  private openHall(): void {
    if (!this.menuFree) return;
    this.dismissBoot();
    this.audio.start();
    this.audio.uiClick();
    this.ui.hideStart();
    this.hall.open();
  }

  private closeHall(): void {
    this.hero.apply();
    this.applyLoadout();
    this.updateHeroHint();
    this.ui.setForgeHint(this.meta.hasAction());
    this.homecoming();
  }

  /** Aus einem Nebenraum zurück: zur Gruppe, wenn man in einer ist, sonst ins Hauptmenü */
  private homecoming(): void {
    if (this.lobby.room) this.lobby.show();
    else this.ui.showStart();
  }

  /** Koop: vom Treffpunkt kurz in Heldenhalle oder Schmiede */
  visitFromLobby(where: 'hero' | 'forge'): void {
    if (where === 'hero') this.openHall();
    else this.openSmithy();
  }

  /** Koop: Die Runde beginnt, egal wo man gerade steckt */
  leaveRooms(): void {
    if (this.smithy.isOpen) this.smithy.close();
    if (this.hall.isOpen) this.hall.close();
    if (this.settings.isOpen) this.settings.close();
  }

  private updateHeroHint(): void {
    this.ui.setHeroHint(this.hero.store.hasNews(this.meta), this.hero.def.name);
  }

  /** Wer gerade kämpft: im Koop alle, die noch stehen */
  get heroes(): readonly Player[] {
    return this.coop ? this.coop.heroes : this.alone;
  }

  /** Sind Mitspieler dabei? Dann hält nichts die Zeit an. */
  get shared(): boolean {
    return this.coop !== null && this.coop.mates.size > 0;
  }

  /** Die Gegner hier sind nur Abbilder, gerechnet wird beim Gastgeber */
  get puppets(): boolean {
    return this.coop !== null && !this.coop.isHost;
  }

  /** So schnell läuft die Horde, die es auf diesen Spieler abgesehen hat (Abbau, Fällen) */
  get huntPace(): number {
    return this.state === 'mining' && this.harvest.worldRuns ? this.harvest.worldSpeed : 1;
  }

  /** Was in dieser Welle noch unberührt ist (für später dazukommende Mitspieler) */
  get standing(): WavePlan {
    return { nodes: this.harvest.standing, places: this.landmarks.open };
  }

  get relics() {
    return this.discovery.relics;
  }

  get chronicle() {
    return this.discovery.chronicle;
  }

  get landmarks() {
    return this.discovery.landmarks;
  }

  get currentCombo(): number {
    return this.combo;
  }

  /** Vorkommen auf der Karte (damit Orte Abstand halten) */
  get harvestNodes() {
    return this.harvest.nodes;
  }

  /** Steht gerade ein Ort oder ein Rohstoff-Vorkommen in Reichweite (für Touch-Kontextknopf)? */
  get interactKind(): 'landmark' | 'harvest' | null {
    if (this.supers.active) return null;
    if (this.landmarks.reachable && (!this.harvest.reachable || this.landmarks.nearDist <= this.harvest.nearDist)) return 'landmark';
    if (this.harvest.reachable) return 'harvest';
    return null;
  }

  /** Reliktfenster: Das Spiel hält an. Liefert die Rückkehr ins Spiel. */
  enterRelicModal(): (viaEscape: boolean) => void {
    this.state = 'relicpick';
    this.player.cancelActions();
    this.ui.setCharge('none', 0);
    this.input.unlock();
    return (viaEscape) => {
      if (this.state !== 'relicpick') return;
      // die Wahl-Taste darf nicht ins Spiel durchschlagen
      this.input.endFrame();
      this.player.invuln = Math.max(this.player.invuln, 1);
      this.updateHud();
      if (viaEscape && !this.input.allowUnlocked) {
        // Esc zählt nicht als Nutzeraktion – über das Pausenmenü zurück
        this.state = 'paused';
        this.ui.showPause(true);
      } else {
        this.requestLock('continue');
      }
    };
  }

  /** Hauptmenü ohne offenen Unterbildschirm – nur dann darf sich ein neuer öffnen. */
  private get menuFree(): boolean {
    return (
      this.state === 'menu' &&
      !this.lockPurpose &&
      !this.smithy.isOpen &&
      !this.discovery.isOpen &&
      !this.hall.isOpen &&
      !this.worldScreen.isOpen &&
      !this.tutorialMenu.isOpen &&
      !this.lobby.isOpen &&
      !this.settings.isOpen
    );
  }

  private openSettings(): void {
    if (this.settings.isOpen) return;
    if (this.menuFree) {
      this.dismissBoot();
      this.audio.start();
      this.audio.uiClick();
      this.settingsReturn = 'menu';
      this.ui.hideStart();
      this.settings.open();
    } else if (this.state === 'paused' && !this.lockPurpose) {
      this.audio.start();
      this.audio.uiClick();
      this.settingsReturn = 'paused';
      this.ui.showPause(false);
      this.settings.open();
    }
  }

  private closeSettings(): void {
    const ret = this.settingsReturn;
    this.settingsReturn = null;
    if (ret === 'menu' && this.state === 'menu') this.ui.showStart();
    else if (ret === 'paused' && this.state === 'paused') this.ui.showPause(true);
  }

  private applySettings(s: GameSettings): void {
    this.audio.setVolumes(s.masterVolume, s.sfxVolume, s.ambienceVolume, s.musicVolume, s.muted);
    this.camRig.strength = s.shake;
    this.ui.showDamageNumbers = s.damageNumbers;
    this.ui.setShowFps(s.showFps);
    this.applyQuality(s.quality);
    if (this.autoScale.enabled !== s.autoScale) {
      this.autoScale.enabled = s.autoScale;
      this.autoScale.reset();
    }
  }

  private applyQuality(q: QualityLevel): void {
    if (q === this.qualityApplied) return;
    this.qualityApplied = q;
    const maxPr = { ultra: 2, high: 1.5, medium: 1.15, low: 0.85 }[q];
    const shadows = q !== 'low';
    const shadowSize = { ultra: 4096, high: 2048, medium: 1024, low: 512 }[q];

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPr));
    this.postfx.setProfile(RENDER_PROFILES[q]);
    this.autoScale.reset();

    const shadowChanged = this.renderer.shadowMap.enabled !== shadows;
    this.renderer.shadowMap.enabled = shadows;
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.DirectionalLight) {
        if (obj.userData.origShadow === undefined) obj.userData.origShadow = obj.castShadow;
        if (obj.userData.origShadow) {
          obj.castShadow = shadows;
          if (shadows && (obj.shadow.mapSize.x !== shadowSize || obj.shadow.mapSize.y !== shadowSize)) {
            obj.shadow.mapSize.set(shadowSize, shadowSize);
            obj.shadow.map?.dispose();
            obj.shadow.map = null;
          }
        }
      } else if (shadowChanged && obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) if (m) m.needsUpdate = true;
      }
    });
    if (shadowChanged) this.renderer.shadowMap.needsUpdate = true;
    this.onResize();
  }

  private dismissBoot(): void {
    if (this.bootDone) return;
    this.bootDone = true;
    const el = document.getElementById('boot');
    if (!el) return;
    el.classList.add('done');
    window.setTimeout(() => el.remove(), 650);
  }

  private openWorlds(): void {
    if (!this.menuFree) return;
    this.dismissBoot();
    this.audio.start();
    this.audio.uiClick();
    this.ui.hideStart();
    this.worldScreen.open();
  }

  private openLobby(code = ''): void {
    this.dismissBoot();
    this.audio.start();
    this.audio.uiClick();
    this.ui.hideStart();
    this.lobby.open(code);
  }

  private openSmithy(): void {
    if (!this.menuFree) return;
    this.dismissBoot();
    this.audio.start();
    this.audio.uiClick();
    this.ui.hideStart();
    this.smithy.open();
  }

  private closeSmithy(): void {
    this.applyLoadout();
    this.ui.setForgeHint(this.meta.hasAction());
    this.updateHeroHint();
    this.homecoming();
  }

  /** Für die Cheat-Konsole */
  spawnNode(wood: boolean, angle?: number): boolean {
    return this.harvest.spawnOne(wood, angle);
  }

  /** Material gutschreiben – sofort dauerhaft, auch wenn man danach fällt. */
  collectMaterial(id: MatId, n: number): void {
    this.meta.gain(id, n);
    this.runLoot[id] = (this.runLoot[id] ?? 0) + n;
    this.ui.setLoot(this.runLoot, id);
    this.audio.material(id !== 'stahl');
  }

  private dropLoot(e: Enemy): void {
    const diff = getDifficulty();
    const mult = dropYield(this.wave, diff.loot);
    // Nachkommastellen werden zur Chance auf ein Stück mehr
    const drop = (id: MatId, amount: number, chance = 1) => {
      if (Math.random() >= chance) return;
      const n = amount * mult;
      const whole = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
      if (whole > 0) this.pickups.spawnLoot(e.pos, id, whole);
    };
    switch (e.type) {
      case 'boss':
        drop('stahl', 12);
        drop('glas', 4);
        // spätere Bosse und harte Stufen tragen mehr Kerne
        this.pickups.spawnLoot(e.pos, 'kern', Math.max(1, Math.floor(this.wave / 5)) + (diff.threat >= 4 ? 1 : 0));
        break;
      case 'goblin':
        drop('stahl', 8);
        drop('glas', 4);
        break;
      case 'brute':
        drop('stahl', 2);
        drop('glas', 1, 0.35);
        break;
      case 'grunt':
      case 'runner':
        drop('stahl', 1, 0.28);
        break;
      case 'tick':
      case 'wraith':
        drop('stahl', 1, 0.08);
        break;
      default:
        drop('stahl', 1, 0.7);
        drop('glas', 1, 0.25);
        break;
    }
  }

  private startMining(): void {
    // eine laufende Superattacke erst zu Ende spielen
    if (this.state !== 'playing' || this.lockPurpose || this.supers.active) return;
    if (!this.harvest.open((aborted, finished, wood) => this.endMining(aborted, finished, wood))) return;
    this.state = 'mining';
    this.player.cancelActions();
    this.ui.setCharge('none', 0);
    this.ui.showHud(false);
    this.input.unlock();
    this.audio.uiClick();
  }

  private endMining(viaEscape: boolean, finished: boolean, wood: boolean): void {
    if (this.state !== 'mining') return;
    this.tutorial?.onHarvest(wood, finished);
    this.ui.showHud(true);
    // die Taste, die das Minispiel geschlossen hat, darf nicht ins Spiel durchschlagen
    this.input.endFrame();
    // kurz unverwundbar, damit der Wiedereinstieg fair ist
    this.player.invuln = Math.max(this.player.invuln, 1);
    if (viaEscape && !this.input.allowUnlocked) {
      // Esc zählt nicht als Nutzeraktion – über das Pausenmenü zurück
      this.state = 'paused';
      this.ui.showPause(true);
    } else {
      this.requestLock('continue');
    }
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.postfx.onResize();
  }

  // ------------------------------------------------------------ Ablauf
  /**
   * Fordert den Pointer Lock an. Klappt das nicht (z. B. Sandbox-Iframe oder
   * Sperre direkt nach Esc), wird nach zwei Fehlversuchen auf freien Mausmodus
   * umgeschaltet, damit das Spiel nie ohne Steuerung weiterläuft.
   */
  private requestLock(purpose: 'start' | 'resume' | 'continue'): void {
    if (this.lockPurpose) return;
    this.lockPurpose = purpose;
    this.lockFails = 0;
    if (this.input.locked || this.input.allowUnlocked || this.touch.enabled) {
      if (this.touch.enabled) this.input.allowUnlocked = true;
      this.onLockAcquired();
      return;
    }
    this.input.lock();
    window.clearTimeout(this.lockWatchdog);
    this.lockWatchdog = window.setTimeout(() => {
      if (this.lockPurpose) {
        this.input.allowUnlocked = true;
        this.onLockAcquired();
      }
    }, 1100);
  }

  private handleLockError(): void {
    if (!this.lockPurpose) return;
    this.lockFails++;
    if (this.lockFails >= 2) {
      this.input.allowUnlocked = true;
      this.onLockAcquired();
      return;
    }
    window.clearTimeout(this.lockRetry);
    this.lockRetry = window.setTimeout(() => {
      if (this.lockPurpose && !this.input.locked) this.input.lock();
    }, 220);
  }

  private onLockAcquired(): void {
    const purpose = this.lockPurpose;
    this.lockPurpose = null;
    window.clearTimeout(this.lockWatchdog);
    window.clearTimeout(this.lockRetry);
    if (purpose === 'start') {
      this.beginPlay();
    } else if (purpose === 'resume') {
      this.finishResume();
    } else if (purpose === 'continue' && (this.state === 'levelup' || this.state === 'weaponpick' || this.state === 'superpick' || this.state === 'relicpick' || this.state === 'mining' || this.state === 'console')) {
      this.ui.hideLevelUp();
      this.ui.hideWeaponPick();
      this.ui.hideSuperPick();
      this.state = 'playing';
    }
  }

  // ------------------------------------------------------------ Tutorial
  private startTutorial(chapter: number): void {
    if (!this.menuFree) return;
    this.audio.start();
    this.tutorialStart = chapter;
    this.requestLock('start');
  }

  /** Übungsrunde: Stahlritter mit Schwert und Bogen, Stufe Normal, ohne Spuren im Spielstand. */
  private beginTutorial(chapter: number): void {
    // Ausstehendes erst sichern, danach wird nichts mehr geschrieben
    this.meta.flush();
    this.chronicle.flush();
    this.hero.store.flush();
    this.savedDiffBeforeTutorial = getDifficulty().id;
    sandbox.on = true;
    setDifficulty('normal');
    this.ui.hideStart();
    this.ui.setDifficultyHud();
    this.ui.setTutorialPause();
    this.ui.showHud(true);
    this.state = 'playing';
    this.tutorial = new Tutorial(this, (to) => this.leaveTutorial(to));
    this.tutorial.start(chapter);
  }

  /** Zurück ins Hauptmenü ohne Seiten-Neuladen: Sandbox wird sauber verworfen. */
  private leaveTutorial(to: 'chapters' | 'tour'): void {
    this.returnToMenu(to);
  }

  /**
   * Kehrt ohne Neuladen der Seite sauber ins Hauptmenü zurück (oder direkt in
   * Schmiede, Tutorial-Kapitelwahl, Rundgang oder eine neue Runde). So fallen
   * die mehreren Sekunden Shader-Kompilierung nach jeder Runde komplett weg.
   */
  returnToMenu(next?: 'forge' | 'chapters' | 'tour' | 'play'): void {
    this.coop?.end();
    if (this.settings.isOpen) {
      this.settingsReturn = null;
      this.settings.close();
    }
    this.lockPurpose = null;
    window.clearTimeout(this.lockWatchdog);
    window.clearTimeout(this.lockRetry);
    this.input.unlock();

    if (this.tutorial) {
      this.tutorial.dispose();
      this.tutorial = null;
      sandbox.on = false;
      this.meta.reload();
      this.chronicle.reload();
      this.hero.store.reload();
      if (this.savedDiffBeforeTutorial) {
        setDifficulty(this.savedDiffBeforeTutorial);
        this.savedDiffBeforeTutorial = null;
      }
      this.ui.syncDifficulty();
    } else {
      this.meta.flush();
      this.chronicle.flush();
      this.hero.store.flush();
    }

    this.enemies.clear();
    this.projectiles.clear();
    this.pickups.clear();
    this.forgeMelee.clear();
    this.forgeRanged.clear();
    this.bosses.reset();
    this.supers.reset();
    this.harvest.clear();
    this.landmarks.clear();
    this.relics.clear(this);
    this.effects.clear();
    this.postfx.clearEffects();
    this.postfx.superTint(0, 0);
    this.postfx.setVortex(null, 0, 0);
    this.timeCtl.reset();
    this.camRig.reset();
    this.realm.reset();
    this.hero.end();
    this.hero.apply();

    this.wave = 0;
    this.kills = 0;
    this.runTime = 0;
    this.waveState = 'idle';
    this.intermissionT = 0;
    this.spawnQueue = [];
    this.waveClock = 0;
    this.boss = null;
    this.bossName = '';
    this.seenTypes.clear();
    this.soulSites = [];
    this.pendingWeaponPick = false;
    this.pendingSuperPick = false;
    this.superDeniedT = 0;
    this.modalT = 0;
    this.combo = 0;
    this.comboT = 0;
    this.deadT = 0;
    this.deathShown = false;
    this.runLoot = {};
    this.aimBlend = 0;
    this.consolePrev = null;

    this.world.day?.startMenu();
    this.player.resetForMenu(this.world.heightAt(0, 0));
    this.applyLoadout();
    this.cameraYaw = 0;
    this.cameraPitch = 0.3;
    this.cameraDist = 8.6;
    this.camTarget.set(0, this.player.pos.y + 2, 0);

    this.ui.resetForMenu();
    this.ui.setForgeHint(this.meta.hasAction());
    this.updateHeroHint();
    this.discovery.refreshHint();
    this.state = 'menu';
    this.input.endFrame();

    if (next === 'forge') {
      this.openSmithy();
    } else if (next === 'chapters') {
      this.tutorialMenu.open();
    } else if (next === 'tour') {
      this.ui.showStart();
      this.tutorialMenu.tour();
    } else if (next === 'play') {
      this.ui.showStart();
      this.startGame();
    } else if (this.lobby.waiting) {
      this.lobby.show();
    } else {
      this.ui.showStart();
    }
  }

  /** Arena und Ritter auf Anfang (vor jedem Kapitel). */
  resetArena(): void {
    this.enemies.clear();
    this.projectiles.clear();
    this.pickups.clear();
    this.forgeMelee.clear();
    this.forgeRanged.clear();
    this.bosses.reset();
    this.supers.reset();
    this.harvest.clear();
    this.landmarks.clear();
    this.relics.clear(this);
    this.effects.clear();
    this.timeCtl.reset();
    this.ui.hideBoss();
    this.ui.hideLevelUp();
    this.ui.hideWeaponPick();
    this.ui.hideSuperPick();
    this.boss = null;
    this.spawnQueue = [];
    this.waveState = 'idle';
    this.wave = 1;
    this.world.day?.setWave(1, 3);
    this.kills = 0;
    this.combo = 0;
    this.comboT = 0;
    this.modalT = 0;
    this.pendingWeaponPick = false;
    this.pendingSuperPick = false;
    this.soulSites = [];
    this.seenTypes.clear();
    this.runLoot = {};
    this.ui.setLoot(this.runLoot);
    this.ui.setCombo(0, 0);

    const p = this.player;
    p.cancelActions();
    this.hero.switchTo('ritter');
    this.hero.beginRun();
    p.forge.load([]);
    p.resetLoadout('sword', 'bow');
    p.upgrades = {};
    p.level = 1;
    p.xp = 0;
    p.xpNext = 22;
    p.pendingLevels = 0;
    p.invuln = 1;
    p.dashCdT = 0;
    p.teleport(new THREE.Vector3(0, this.world.heightAt(0, 0), 0), Math.PI);
    this.cameraYaw = 0;
    this.cameraPitch = 0.3;
    this.cameraDist = 8.6;
    this.camTarget.set(0, p.pos.y + 2, 0);
  }

  offerWeapons(): void {
    if (this.state === 'playing') this.pendingWeaponPick = true;
  }

  offerSuper(): void {
    if (this.state !== 'playing' || this.supers.active) return;
    this.player.cancelActions();
    this.ui.setCharge('none', 0);
    this.input.unlock();
    this.openSuperPick();
  }

  private startGame(): void {
    if (!this.menuFree) return;
    this.dismissBoot();
    this.audio.start();
    this.audio.uiClick();
    this.requestLock('start');
  }

  private beginPlay(): void {
    const chapter = this.tutorialStart;
    if (chapter !== null) {
      this.tutorialStart = null;
      this.beginTutorial(chapter);
      return;
    }
    this.applyLoadout();
    this.hero.beginRun();
    this.runLoot = {};
    this.ui.setLoot(this.runLoot);
    this.ui.hideStart();
    this.ui.setDifficultyHud();
    this.ui.showHud(true);
    this.state = 'playing';
    this.player.teleport(this.player.pos, Math.PI);
    this.cameraYaw = 0;
    this.cameraPitch = 0.3;
    this.camTarget.set(this.player.pos.x, this.player.pos.y + 2, this.player.pos.z);
    this.discovery.onRunStart();
    this.startWave(1);
  }

  /** Gemeinsame Runde: alle beginnen gleichzeitig, die Wellen schickt der Gastgeber. */
  beginShared(coop: Coop, at: THREE.Vector3, yaw: number): void {
    this.dismissBoot();
    this.audio.start();
    this.coop = coop;
    this.applyLoadout();
    this.hero.beginRun();
    this.runLoot = {};
    this.ui.setLoot(this.runLoot);
    this.ui.hideStart();
    this.ui.setDifficultyHud();
    this.ui.showHud(true);
    this.state = 'playing';
    this.player.teleport(at, yaw);
    this.cameraYaw = yaw + Math.PI;
    this.cameraPitch = 0.3;
    this.camTarget.set(at.x, at.y + 2, at.z);
    this.discovery.onRunStart();
    if (coop.isHost) this.startWave(1);
    // die Maus lässt sich nur nach einem eigenen Klick fangen
    if (this.touch.enabled) this.input.allowUnlocked = true;
    else if (!this.input.locked && !this.input.allowUnlocked) this.lobby.askForMouse(() => this.requestLock('resume'));
  }

  pauseFromUi(): void {
    this.pause();
  }

  private pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.player.cancelActions();
    this.ui.setCharge('none', 0);
    this.ui.showPause(true);
    this.input.unlock();
  }

  private resume(): void {
    if (this.state !== 'paused' || this.lockPurpose) return;
    this.audio.start();
    this.audio.uiClick();
    this.requestLock('resume');
  }

  private finishResume(): void {
    if (this.state !== 'paused') return;
    this.ui.showPause(false);
    this.state = 'playing';
  }

  /**
   * Kurzer Zeitlupen-Moment, bevor ein Auswahlfenster aufgeht: Man bekommt den
   * Aufstieg mit und klickt nicht mitten im Kampf in eine Karte hinein.
   */
  private beginModalMoment(): void {
    const p = this.player.pos;
    if (this.player.pendingLevels > 0) {
      this.modalT = 0.85;
      this.slowMo(1.4, 0.12);
      this.audio.levelUp();
      this.ui.banner(`STUFE ${this.player.level}`, 'Aufgestiegen');
      this.effects.beam(p, 0xffc860, 0.8, 6.5, 0.9);
      this.effects.ring(p, 0xffe2a0, 0.4, 5.5, 0.7, 0.95, true);
      this.effects.embers(p, 0xffd880, 36, 1.3, 4);
      this.screenFlash(0xffe2a0, 0.16);
      this.punch(-2.5);
    } else {
      this.modalT = 0.85;
      this.slowMo(1.3, 0.22);
    }
    // Spielzeit läuft stark verlangsamt, diese Spanne deckt den ganzen Moment ab
    this.player.invuln = Math.max(this.player.invuln, this.shared ? 1.1 : 0.6);
  }

  private openLevelUp(): void {
    this.state = 'levelup';
    this.player.cancelActions();
    this.ui.setCharge('none', 0);
    this.input.unlock();
    this.showNextLevelUp();
  }

  private showNextLevelUp(): void {
    const cards = rollUpgrades(this.player, 3);
    const shownLevel = this.player.level - this.player.pendingLevels + 1;
    this.ui.showLevelUp(shownLevel, cards, this.player.upgrades, (u) => this.pickUpgrade(u));
  }

  private pickUpgrade(u: Upgrade): void {
    if (this.state !== 'levelup' || this.lockPurpose) return;
    this.player.upgrades[u.id] = (this.player.upgrades[u.id] ?? 0) + 1;
    u.apply(this.player);
    this.tutorial?.onUpgrade();
    this.audio.uiClick();
    this.effects.ring(this.player.pos, 0xffe2a0, 0.5, 4.5, 0.6, 0.85, true);
    this.effects.burst(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 1.2, this.player.pos.z), 0xffe2a0, 26, 7, {
      up: 1.1,
      life: 0.8,
      size: 0.15,
      gravity: -2,
    });
    const reached = this.player.level - this.player.pendingLevels + 1;
    if (isSuperLevel(reached)) this.pendingSuperPick = true;
    this.player.pendingLevels = Math.max(0, this.player.pendingLevels - 1);
    this.ui.hideLevelUp();
    this.updateHud();
    this.ui.setHp(this.player.hp, this.player.stats.maxHp);
    this.ui.setXp(this.player.xp, this.player.xpNext, this.player.level);
    if (this.player.pendingLevels > 0) {
      this.showNextLevelUp();
    } else if (this.pendingSuperPick) {
      this.openSuperPick();
    } else {
      this.requestLock('continue');
    }
  }

  // --------------------------------------------------- Superattacken
  private openSuperPick(): void {
    this.pendingSuperPick = false;
    const cards = rollSupers(this.supers.owned, this.supers.rank);
    if (cards.length === 0) {
      this.requestLock('continue');
      return;
    }
    this.state = 'superpick';
    this.audio.superReady();
    this.ui.showSuperPick(this.player.level, cards, this.supers.owned, this.supers.rank, (d) => this.pickSuper(d));
  }

  private pickSuper(def: SuperDef): void {
    if (this.state !== 'superpick' || this.lockPurpose) return;
    this.supers.choose(def.id);
    this.tutorial?.onSuperPick();
    this.audio.uiClick();
    const p = this.player.pos;
    this.effects.beam(p, def.color, 1, 12, 1.1);
    this.effects.ring(p, def.color, 0.5, 6, 0.8, 1, true);
    this.effects.embers(p, def.color, 40, 1.4, 4.5);
    this.ui.hideSuperPick();
    this.requestLock('continue');
  }

  private trySuper(): void {
    if (this.supers.active || this.player.dead) return;
    if (!this.supers.owned) {
      if (this.superDeniedT <= 0) this.ui.banner('KEINE SUPERATTACKE', `Ab Stufe ${FIRST_SUPER_LEVEL} wählbar`);
      this.superDeniedT = 2;
      return;
    }
    if (!this.supers.ready) {
      this.ui.superDenied();
      return;
    }
    this.player.superGlow = superById(this.supers.owned).color;
    if (this.supers.activate(this)) this.discovery.onSuperCast();
  }

  // --------------------------------------------------- Cheat-Konsole
  private openConsole(): boolean {
    // gemeinsame Runden bleiben ehrlich
    if (this.coop || this.lobby.isOpen) return false;
    if (this.state === 'playing') {
      this.consolePrev = 'playing';
      this.state = 'console';
      this.player.cancelActions();
      this.ui.setCharge('none', 0);
      this.input.unlock();
      return true;
    }
    if (this.state === 'paused') {
      this.consolePrev = 'paused';
      this.ui.showPause(false);
      this.state = 'console';
      return true;
    }
    // Kartenauswahl offen: Karten bleiben sichtbar, sind aber gesperrt, bis die Konsole zu ist
    if (this.state === 'levelup' || this.state === 'weaponpick' || this.state === 'superpick' || this.state === 'relicpick') {
      this.consolePrev = this.state;
      this.state = 'console';
      return true;
    }
    // Startmenü: Spiel direkt beginnen und Konsole darüber öffnen
    if (this.menuFree) {
      this.audio.start();
      this.beginPlay();
      this.consolePrev = 'playing';
      this.state = 'console';
      return true;
    }
    return false;
  }

  private closeConsole(): void {
    if (this.state !== 'console') return;
    this.updateHud();
    if (this.consolePrev === 'paused') {
      this.state = 'paused';
      this.ui.showPause(true);
    } else if (this.consolePrev === 'levelup' || this.consolePrev === 'weaponpick' || this.consolePrev === 'superpick' || this.consolePrev === 'relicpick') {
      this.state = this.consolePrev;
    } else if (this.input.allowUnlocked) {
      this.audio.start();
      this.requestLock('continue');
    } else {
      // Esc zählt im Browser nicht als Nutzeraktion – Pointer Lock ginge hier schief.
      // Also über das Pausenmenü: ein Klick auf „Weiter“ fängt die Maus sauber wieder ein.
      this.state = 'paused';
      this.ui.showPause(true);
    }
    this.consolePrev = null;
  }

  /** Belohnung einer Stufe ohne Kartenauswahl (Cheats): zufällige Verbesserung, dazu ggf. eine Superattacke. */
  levelReward(level: number): void {
    const u = rollUpgrades(this.player, 1)[0];
    if (u) {
      this.player.upgrades[u.id] = (this.player.upgrades[u.id] ?? 0) + 1;
      u.apply(this.player);
    }
    if (isSuperLevel(level)) {
      const s = this.supers;
      if (s.owned && s.rank < 3) s.choose(s.owned);
      else if (!s.owned) s.choose(pick(SUPERS).id);
    }
  }

  private levelBurst(): void {
    const p = this.player.pos;
    this.effects.beam(p, 0xffc860, 0.8, 6.5, 0.9);
    this.effects.ring(p, 0xffe2a0, 0.4, 5.5, 0.7, 0.95, true);
    this.ui.banner(`STUFE ${this.player.level}`, 'Aufgestiegen');
  }

  /** Zeitlupe von außen (Superattacken). */
  slowMo(dur: number, enemyScale: number, playerScale = enemyScale): void {
    if (this.shared) return;
    this.timeCtl.slowMo(dur, enemyScale, playerScale);
  }

  // ------------------------------------------------------ Waffenauswahl
  private openWeaponPick(): void {
    this.pendingWeaponPick = false;
    const cards = rollWeapons(this.player.inventory, 3, this.meta.lockedIds());
    if (cards.length === 0) return;
    this.state = 'weaponpick';
    this.player.cancelActions();
    this.ui.setCharge('none', 0);
    this.input.unlock();
    this.audio.levelUp();
    this.ui.showWeaponPick(
      this.wave,
      cards,
      this.player.inventory.map(weaponById),
      this.player.meleeIdx,
      this.player.rangedIdx,
      (def, replace) => this.pickWeapon(def, replace),
    );
  }

  private pickWeapon(def: WeaponDef | null, replace: number): void {
    if (this.state !== 'weaponpick' || this.lockPurpose) return;
    this.audio.uiClick();
    if (def) {
      this.player.addWeapon(def.id, this, replace);
      this.chronicle.onWeaponCount(this.player.inventory.length, this);
      this.effects.ring(this.player.pos, def.color, 0.5, 5, 0.7, 0.9, true);
      this.effects.burst(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 1.2, this.player.pos.z), def.color, 30, 7, {
        up: 1.1,
        life: 0.9,
        size: 0.15,
        gravity: -2,
      });
    }
    this.ui.hideWeaponPick();
    this.requestLock('continue');
  }

  /** Legt eine Mutation auf eine Waffe und feiert das kurz. */
  grantMod(weapon: WeaponDef, mod: ModDef): void {
    const p = this.player;
    p.cancelActions();
    p.forge.add(weapon.id, mod.id);
    const at = p.pos;
    this.effects.beam(at, mod.color, 0.9, 10, 1);
    this.effects.ring(at, mod.color, 0.5, 6, 0.8, 1, true);
    this.effects.embers(at, mod.color, 36, 1.3, 4.5);
    this.audio.charged();
    this.ui.banner(mod.name.toUpperCase(), `${weapon.name} · ${mod.short}`);
    this.updateHud();
  }

  /** `final` = im Koop liegen alle am Boden, die Runde ist vorbei */
  onPlayerDeath(final = false): void {
    if (this.state === 'dead') return;
    if (this.shared && !final) {
      this.fallDown();
      return;
    }
    this.player.dead = true;
    // beim Sammeln gefallen: die HUD war ausgeblendet
    if (this.state === 'mining') this.ui.showHud(true);
    this.state = 'dead';
    this.hero.end();
    this.deadT = 0;
    this.modalT = 0;
    this.deathShown = false;
    this.player.cancelActions();
    this.forgeRanged.clear();
    this.forgeMelee.clear();
    this.realm.stop();
    this.ui.hideLevelUp();
    this.harvest.clear();
    this.discovery.onDeath();
    this.meta.flush();
    this.ui.showPause(false);
    this.ui.setCharge('none', 0);
    this.ui.flashHit();
    this.shake(0.8);
    this.timeCtl.reset();
    this.slowMo(1.6, 0.25);
    this.combo = 0;
    this.ui.setCombo(0, 0);
    this.input.unlock();
  }

  /** Koop: Man liegt am Boden, bis ein Mitspieler hilft oder die Welle geschafft ist. */
  private fallDown(): void {
    if (this.state === 'mining') {
      this.harvest.abort();
      this.ui.showHud(true);
      this.state = 'playing';
    }
    this.modalT = 0;
    this.combo = 0;
    this.ui.setCombo(0, 0);
    this.ui.setCharge('none', 0);
    this.ui.flashHit();
    this.shake(0.8);
    this.coop!.onDown();
  }

  /** Koop: wieder auf die Beine, mit diesem Anteil des Lebens. */
  standUp(ratio: number): void {
    const p = this.player;
    p.revive(ratio);
    this.effects.beam(p.pos, 0x8dffa0, 0.9, 8, 0.9);
    this.effects.ring(p.pos, 0x8dffa0, 0.5, 6, 0.7, 1, true);
    this.audio.heal();
    this.audio.charged();
    this.ui.setHp(p.hp, p.stats.maxHp);
  }

  // ------------------------------------------------------------- Wellen
  private startWave(n: number): void {
    const bossWave = n % 5 === 0;
    const count = Math.min(this.shared ? 112 : 95, Math.round((6 + n * 2.4 + Math.pow(n, 1.35) * 0.55) * (this.coop?.crowd ?? 1)));
    const queue: { type: EnemyType; t: number }[] = [];
    const interval = clamp(0.5 - n * 0.018, 0.15, 0.5);
    let t = 0.5;

    if (bossWave) {
      this.bossName = pick(BOSS_NAMES);
      queue.push({ type: 'boss', t: 0.4 });
      const adds = 4 + Math.floor(n / 5) * 2;
      for (let i = 0; i < adds; i++) {
        t += interval * 1.5;
        queue.push({ type: pickEnemyType(n), t });
      }
      t += 0.4;
    }
    for (let i = 0; i < count; i++) {
      t += interval * (0.65 + Math.random() * 0.7);
      queue.push({ type: pickEnemyType(n), t });
    }
    // Neue Gegner werden in ihrer ersten Welle gleich früh vorgestellt
    for (const row of NEW_ENEMY_TABLE) {
      if (row.from !== n) continue;
      const k = row.type === 'chain' ? 1 : 2;
      for (let i = 0; i < k; i++) queue.push({ type: row.type, t: 2.2 + i * 1.4 + Math.random() });
    }
    // Gierschlund liegt getarnt herum
    if (n >= 3) {
      const mimics = Math.min(3, 1 + Math.floor((n - 3) / 4));
      for (let i = 0; i < mimics; i++) queue.push({ type: 'mimic', t: 1 + Math.random() * Math.max(2, t * 0.7) });
    }
    // Goldwichtel: in Welle 4 sicher, danach ab und zu
    if ((n === 4 || (n > 4 && !bossWave && Math.random() < 0.3)) && !bossWave) {
      queue.push({ type: 'goblin', t: t * (0.25 + Math.random() * 0.4) + 2 });
    }
    queue.sort((a, b) => a.t - b.t);

    this.spawnQueue = this.bosses.shapeWave(n, queue);
    const plan = this.openWave(n, null);
    this.coop?.tell('wave', n, plan);
  }

  /**
   * Alles, was eine neue Welle für den einzelnen Spieler bedeutet. Im Koop
   * bekommen Gäste vom Gastgeber gesagt, wo Vorkommen und Orte auftauchen.
   */
  openWave(n: number, given: WavePlan | null): WavePlan {
    const bossWave = n % 5 === 0;
    this.wave = n;
    this.hero.onWave(n);
    this.waveClock = 0;
    this.waveState = 'spawning';
    this.boss = null;
    this.ui.hideBoss();
    const nodes = this.harvest.spawnWave(n, given?.nodes);
    const found = this.harvest.summary;
    const places = this.discovery.onWaveStart(n, given?.places);
    const day = this.world.day;
    day?.setWave(n, n === 1 ? 3 : 14);

    if (bossWave) {
      // Name und Auftritt übernimmt die Titelkarte beim Erscheinen
      this.bosses.plan(n, found);
    } else {
      this.audio.waveStart();
      this.ui.announce(`Welle ${n}`, `${n === 1 ? 'Die Horde erwacht' : n % 5 === 4 ? 'Ein Boss naht …' : (day?.name ?? 'Sie kommen!')} · ${found}`);
    }
    return { nodes, places };
  }

  /** Was der Gastgeber über den Stand der Welle meldet */
  syncWave(state: number, remaining: number, pause: number): void {
    this.waveState = WAVE_STATES[state] ?? 'fighting';
    this.remaining = remaining;
    this.intermissionT = pause;
  }

  /** …und was er davon wissen muss */
  get waveInfo(): { state: number; remaining: number; pause: number } {
    return { state: WAVE_STATES.indexOf(this.waveState), remaining: this.enemies.aliveCount + this.spawnQueue.length, pause: Math.max(0, this.intermissionT) };
  }

  private doSpawn(type: EnemyType, capped = true, elite?: AffixId[]): void {
    const around = this.coop ? this.coop.anyone.pos : this.player.pos;
    // Obergrenzen für die gemeinen Spezialisten
    const row = capped ? NEW_ENEMY_TABLE.find((r) => r.type === type) : undefined;
    if (row) {
      let alive = 0;
      for (const e of this.enemies.list) if (!e.dead && e.type === type) alive++;
      if (alive >= row.cap) type = 'grunt';
    }
    if (type === 'mimic') {
      // ohne Portal, als Kristallhaufen in Spielernähe
      const pos = this.world.findSpawnPoint(around.x, around.z, 9, 22);
      this.enemies.spawn('mimic', pos, this.wave);
      return;
    }
    if (type === 'chain') {
      const pos = this.world.findSpawnPoint(around.x, around.z, 23, 34);
      const a = Math.random() * Math.PI * 2;
      const p2 = pos.clone().add(new THREE.Vector3(Math.cos(a) * 3.2, 0, Math.sin(a) * 3.2));
      p2.y = this.world.heightAt(p2.x, p2.z);
      const e1 = this.spawnEnemyAt('chain', pos, {}, true);
      const e2 = this.spawnEnemyAt('chain', p2, {}, true);
      e1.partner = e2;
      e2.partner = e1;
      e1.mem.leader = true;
      return;
    }
    if (type === 'goblin') {
      const pos = this.world.findSpawnPoint(around.x, around.z, 13, 19);
      this.enemies.spawn('goblin', pos, this.wave);
      this.effects.portal(pos, 0xffd040, false);
      this.audio.coins();
      this.introduce('goblin');
      return;
    }
    if (type === 'worm') {
      // taucht nicht auf – gräbt sich gleich heran
      const pos = this.world.findSpawnPoint(around.x, around.z, 20, 30);
      this.enemies.spawn('worm', pos, this.wave);
      this.effects.dust(pos, 10, 1.4, 0x7a6450, 1.4, 0.5);
      this.introduce('worm');
      return;
    }
    const isBoss = type === 'boss';
    const minR = isBoss ? 15 : 23;
    const maxR = isBoss ? 21 : 38;
    const pos = this.world.findSpawnPoint(around.x, around.z, minR, maxR);
    if (isBoss) {
      this.bosses.spawnBoss(pos, this.bossName || pick(BOSS_NAMES));
    } else {
      const e = this.enemies.spawn(type, pos, this.wave);
      this.effects.portal(pos, 0xa855f7, false);
      this.introduce(type);
      if (elite) this.bosses.elites.promote(e, elite);
    }
  }

  /** Lebensleiste gehört jetzt diesem Boss */
  setBoss(e: Enemy, name: string): void {
    this.boss = e;
    this.ui.showBoss(name);
    this.ui.setBossHp(e.hp / e.maxHp, e.hp, e.maxHp);
  }

  /** Gegner an genau dieser Stelle erzeugen (Teilung, Wiedergänger, Paare) */
  spawnEnemyAt(type: EnemyType, pos: THREE.Vector3, opts: SpawnOpts = {}, portal = false): Enemy {
    const e = this.enemies.spawn(type, pos, this.wave, opts);
    if (portal) this.effects.portal(pos, 0xa855f7, false);
    this.introduce(type);
    return e;
  }

  /** Steckbrief beim ersten Auftauchen eines neuen Gegners */
  introduce(type: EnemyType): void {
    // der Gierschlund verrät sich erst beim Zuschnappen
    if (type === 'mimic' && this.enemies.list.some((e) => e.type === 'mimic' && e.dormant)) {
      if (!this.enemies.list.some((e) => e.type === 'mimic' && !e.dormant && !e.dead)) return;
    }
    const info = ENEMY_INFO[type];
    if (!info || this.seenTypes.has(type)) return;
    this.seenTypes.add(type);
    this.ui.enemyIntro(info.name, info.tip, info.icon, info.color);
  }

  /** Seelenhirte nimmt frische Gräber in seiner Nähe */
  takeSoulSites(x: number, z: number, radius: number, max: number): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    const now = this.elapsed;
    this.soulSites = this.soulSites.filter((s) => now - s.t < 14);
    for (let i = this.soulSites.length - 1; i >= 0 && out.length < max; i--) {
      const s = this.soulSites[i];
      if (Math.hypot(s.x - x, s.z - z) > radius) continue;
      out.push(s);
      this.soulSites.splice(i, 1);
    }
    return out;
  }

  spawnEnemy(type: EnemyType, pos: THREE.Vector3): void {
    this.enemies.spawn(type, pos, this.wave);
    this.effects.portal(pos, 0xa855f7, false);
  }

  private updateWaves(dt: number): void {
    const coop = this.coop;
    if (coop && !coop.isHost) {
      this.intermissionT = Math.max(0, this.intermissionT - dt);
      return;
    }
    if (this.waveState === 'intermission') {
      // wer noch eine Waffe wählt, soll den Anfang nicht verpassen
      if (coop?.hold(dt)) this.intermissionT = Math.max(this.intermissionT, 1.5);
      this.intermissionT -= dt;
      if (this.intermissionT <= 0) this.startWave(this.wave + 1);
      return;
    }
    if (this.waveState === 'spawning') {
      this.waveClock += dt;
      while (this.spawnQueue.length > 0 && this.spawnQueue[0].t <= this.waveClock) {
        if (this.enemies.aliveCount >= 115) break;
        const item = this.spawnQueue.shift()!;
        if (coop) coop.loud(() => this.doSpawn(item.type, true, item.elite));
        else this.doSpawn(item.type, true, item.elite);
      }
      if (this.spawnQueue.length === 0) this.waveState = 'fighting';
      return;
    }
    if (this.waveState === 'fighting') {
      // nur noch getarnte Gierschlünde übrig? Dann kommen sie selbst
      let alive = 0;
      let dormant = 0;
      for (const e of this.enemies.list) {
        if (e.dead) continue;
        alive++;
        if (e.dormant) dormant++;
      }
      if (alive > 0 && alive === dormant) {
        for (const e of this.enemies.list) {
          if (!e.dormant) continue;
          if (coop) coop.loud(() => e.beh?.wake?.(e, this), e.pos);
          else e.beh?.wake?.(e, this);
        }
      }
      if (this.enemies.aliveCount === 0) {
        this.waveCleared();
        coop?.tell('cleared');
      }
    }
  }

  /** Welle geschafft: Beute, Prämie, Atempause */
  waveCleared(): void {
    this.waveState = 'intermission';
    this.intermissionT = this.shared ? 4 : 3;
    if (this.player.dead) this.coop?.rise(0.5);
    this.discovery.onWaveClear(this.wave);
    this.audio.waveStart();
    // alles Liegengebliebene einsammeln, dazu eine Prämie
    this.pickups.collectAllLoot();
    const bonus = Math.max(1, Math.round((1 + Math.floor(this.wave / 2)) * getDifficulty().loot));
    this.collectMaterial('stahl', bonus);
    if (this.wave % 3 === 0) {
      this.pendingWeaponPick = true;
      this.ui.announce('Welle geschafft', 'Eine neue Waffe wartet auf dich');
    } else {
      this.ui.announce('Welle geschafft', `+${bonus} Schattenstahl für die Schmiede`);
    }
    this.healPlayer(this.player.stats.maxHp * 0.07);
  }

  // --------------------------------------------------------- Kampf-Logik
  /** Trefferwirkungen von Waffen (Brennen, Frost, Kettenblitz, Lebensraub). */
  applyOnHit(e: Enemy, onHit: OnHit, dmg: number): void {
    if (e.shielded) return;
    if (onHit.burn) e.applyBurn(dmg * onHit.burn, 3);
    if (onHit.slow) e.applySlow(onHit.slow, 2);
    if (onHit.lifesteal) this.player.heal(dmg * onHit.lifesteal);
    if (onHit.chain && onHit.chain > 0) {
      let best: Enemy | null = null;
      let bd = 8 * 8;
      for (const o of this.enemies.list) {
        if (o === e || o.gone) continue;
        const d2 = (o.pos.x - e.pos.x) ** 2 + (o.pos.z - e.pos.z) ** 2;
        if (d2 < bd) {
          bd = d2;
          best = o;
        }
      }
      if (best) {
        const from = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z);
        this.projectiles.chainLightning(this, from, best, from, dmg * 0.55, onHit.chain - 1, false, 0x7fd0ff, undefined, e.id);
      }
    }
  }

  applySlow(e: Enemy, amount: number, dur: number): void {
    e.applySlow(amount, dur);
  }

  spawnEnemyProjectile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    dmg: number,
    speed: number,
    color: number,
    radius: number,
  ): void {
    this.projectiles.spawnEnemyShot(origin, dir, dmg, speed, color, radius);
  }

  damageEnemy(
    e: Enemy,
    amount: number,
    crit: boolean,
    dirX: number,
    dirZ: number,
    knockback: number,
    source: 'sword' | 'bow' | 'dot' | 'super',
    opts: HitOpts = {},
  ): void {
    if (e.gone) return;
    const coop = this.coop;
    const guest = this.puppets;
    if (coop && opts.burn) {
      const deal = { ...opts, burn: false };
      coop.burn(e, amount, () => this.damageEnemy(e, amount, crit, dirX, dirZ, knockback, source, deal));
      return;
    }
    // Treffer eines Mitspielers (oder der Welt), den der Gastgeber nur verrechnet
    const foreign = coop !== null && coop.credit !== null;
    if (e.dormant && !guest) {
      if (coop) coop.loud(() => e.beh?.wake?.(e, this), e.pos);
      else e.beh?.wake?.(e, this);
    }
    const soak = e.takenMul * (e.buffT > 0 ? 0.6 : 1);
    amount *= soak * (foreign ? 1 : this.hero.damageMult(e, source));
    const before = amount;
    const dealt = this.bosses.modifyDamage(e, amount, dirX, dirZ, opts, source);
    if (dealt === null) return;
    amount = dealt;
    const dot = source === 'dot';
    const relic = !!opts.relic;
    const boost = foreign ? null : this.relics.modifyDamage(this, e, amount, crit, source, relic);
    if (boost) {
      amount = boost.amount;
      crit = boost.crit;
    }
    const quiet = dot || !!opts.soft;
    // ohne das, was der Gastgeber ohnehin selbst abzieht
    if (guest) coop!.hit(e, before > 0 ? amount / (soak * (dealt / before)) : 0, crit, dirX, dirZ, knockback, source, opts);
    // Kontaktpunkt: auf der Seite, von der der Schlag kommt
    const point = this.tmpHit.set(e.pos.x - dirX * e.radius * 0.55, e.pos.y + e.height * 0.55, e.pos.z - dirZ * e.radius * 0.55);
    if (!quiet) {
      this.frameHits++;
      const kind = opts.kind ?? (source === 'bow' ? 'pierce' : 'slash');
      const power = (opts.power ?? 0.9) * (crit ? 1.25 : 1);
      const color = opts.color ?? (source === 'bow' ? this.player.rangedDef.color : this.player.meleeDef.color);
      if (this.frameHits <= 6) {
        const lead = this.frameHits === 1;
        this.effects.impact(point, dirX, dirZ, color, lead ? power : power * 0.85, kind, opts.swipe ?? 1, lead);
        const spray = kind === 'stick' ? -0.6 : 1;
        this.effects.ichor(point, dirX * spray, dirZ * spray, e.cfg.ichor, crit || opts.heavy ? 9 : 5);
      } else if (this.frameHits <= 18) {
        this.effects.sparks(point, dirX, 0.4, dirZ, color, 4, 9, 0.5);
      }
    }
    const blow = { heavy: opts.heavy, launch: opts.launch, crit };
    if (guest) coop!.strike(e, amount, dirX, dirZ, knockback, !quiet, blow);
    else e.takeDamage(amount, dirX, dirZ, knockback, this, !quiet, blow);
    if (!foreign) {
      if (!quiet && !relic) this.tutorial?.onHit({ enemy: e, source, heavy: source === 'sword' && this.player.heavyActive });
      if (!relic) this.hero.onHit(e, crit, source);
      if (!quiet && !opts.bonded) this.forgeRanged.damaged(e, amount);
    }
    if (!guest) {
      if (!quiet && !opts.bonded) {
        if (coop) coop.loud(() => this.realm.struck(e), e.pos);
        else this.realm.struck(e);
      }
      if (!e.dead && e.beh?.onHit) {
        if (coop) coop.loud(() => e.beh!.onHit!(e, this, amount), e.pos);
        else e.beh.onHit(e, this, amount);
      }
    }
    if (!opts.hideNumber) {
      const top = new THREE.Vector3(e.pos.x, e.pos.y + e.height + 0.25, e.pos.z);
      this.ui.spawnDamageText(top, String(Math.max(1, Math.round(amount))), source === 'super' ? 'super' : crit ? 'crit' : quiet ? 'dot' : source === 'bow' ? 'arrow' : 'normal', e.id);
    }
    if (quiet || relic || !boost) return;
    this.combo++;
    this.comboT = COMBO_WINDOW;
    this.chronicle.onCombo(this.combo, this);
    if (crit && this.frameHits <= 4) {
      this.audio.crit();
      this.effects.glint(point.x, point.y + 0.2, point.z, 0xffd36e, 2.4, 0.16);
    }
    this.relics.onHit(this, e, amount, crit, source, boost.lucky, boost.windCrit);
  }

  /** `mine` = selbst erlegt; Beute und Erfahrung bekommen im Koop alle */
  onEnemyKilled(e: Enemy, mine = true): void {
    if (this.bosses.quietKill(e)) return;
    if (mine) {
      this.kills++;
      this.hero.onKill(e);
    }
    if (e.type !== 'wraith' && e.type !== 'goblin' && e.type !== 'tick') {
      this.soulSites.push({ x: e.pos.x, z: e.pos.z, t: this.elapsed });
      if (this.soulSites.length > 40) this.soulSites.shift();
    }
    this.supers.onKill(this, e, mine ? 1 : 0.35);
    if (mine) this.forgeMelee.onKill(this, e);
    this.bosses.onKill(e);
    this.dropLoot(e);
    this.discovery.onKill(e, mine);
    const isBoss = e.type === 'boss';
    if (isBoss) {
      // ein zweiter Boss (Konsole) behält die Leiste
      if (this.boss === e) {
        this.boss = null;
        this.ui.hideBoss();
      }
      this.shake(1.0);
      this.audio.levelUp();
      this.ui.announce('BOSS BESIEGT', 'Die Horde gerät ins Wanken');
      this.pickups.spawnXpBurst(e.pos, e.xpValue, 12);
      for (let i = 0; i < 4; i++) this.pickups.spawnOrb(e.pos, 'heal', 0.14);
      this.slowMo(2.2, 0.18);
      this.screenFlash(0xffc8a0, 0.5);
      this.punch(-5);
      return;
    }
    this.pickups.spawnXpBurst(e.pos, e.xpValue, clamp(Math.round(e.xpValue / 6), 1, 6));
    const now = this.elapsed;
    if (now - this.lastDieSound > 0.045) {
      this.lastDieSound = now;
      this.audio.enemyDie(e.type === 'brute');
    }
    if (e.type === 'brute') {
      this.shake(0.4);
    }
    // letzter Gegner der Welle: kurzer Moment zum Genießen
    if (this.state === 'playing' && this.waveState === 'fighting' && this.enemies.aliveCount === 0 && !this.player.dead) {
      this.slowMo(1.1, 0.22);
      this.punch(-3.5);
    }
    // Gelegentlich Heilung fallen lassen
    const healChance = e.type === 'brute' ? 0.3 : e.type === 'shooter' ? 0.12 : 0.055;
    const lowHpBonus = this.player.hp / this.player.stats.maxHp < 0.35 ? 1.8 : 1;
    if (Math.random() < healChance * lowHpBonus) {
      this.pickups.spawnOrb(e.pos, 'heal', 0.13);
    }
  }

  /** Gegner schlägt zu: sichtbarer Prankenhieb. */
  onEnemyStrike(e: Enemy): void {
    this.effects.slash(e.pos, e.group.rotation.y, e.cfg.attackRange + 0.5, e.cfg.color, 1, 0.24, 0.8, 0);
    this.audio.enemySwing();
  }

  onPlayerHurt(dmg: number, attacker?: Enemy): void {
    this.bosses.onPlayerHurt(attacker);
    this.audio.hurt();
    this.ui.flashHit();
    this.postfx.pulseHurt(0.85);
    this.ui.spawnDamageText(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 2.25, this.player.pos.z), `-${Math.max(1, Math.round(dmg))}`, 'player');
    this.shake(0.55);
    let side = Math.random() < 0.5 ? -1 : 1;
    if (attacker) {
      const dx = this.player.pos.x - attacker.pos.x;
      const dz = this.player.pos.z - attacker.pos.z;
      const l = Math.hypot(dx, dz) || 1;
      this.kick(dx / l, 0, dz / l, 3);
      side = dx * Math.cos(this.cameraYaw) - dz * Math.sin(this.cameraYaw) > 0 ? -1 : 1;
    }
    this.camRig.rollKick(side * 0.35);
    this.combo = 0;
    this.ui.setCombo(0, 0);
    this.discovery.onHurt();
  }

  /** Würde in diesem Moment gleich etwas den Spieler treffen? */
  checkPerfectDodge(): boolean {
    const p = this.player.pos;
    for (const e of this.enemies.list) if (e.threatens(p.x, p.z)) return true;
    if (this.bosses.threatens(p.x, p.z)) return true;
    return this.projectiles.threatens(this.player);
  }

  onPerfectDodge(): void {
    this.tutorial?.onPerfectDodge();
    this.slowMo(1.1, 0.28, 0.85);
    this.audio.perfectDodge();
    this.ui.banner('PERFEKT AUSGEWICHEN', 'Nächster Schlag ist kritisch');
    this.player.grantRiposte();
    this.discovery.onPerfectDodge();
    const at = new THREE.Vector3(this.player.pos.x, this.player.pos.y + 1.1, this.player.pos.z);
    this.effects.glint(at.x, at.y, at.z, 0x9fe8ff, 4.5, 0.3);
    this.effects.ring(this.player.pos, 0xbff4ff, 0.5, 6, 0.55, 0.8, true);
    this.effects.onShockwave?.(at, 0.55, 5);
  }

  // ------------------------------------------------------------ Wucht
  shake(amount: number): void {
    this.camRig.addTrauma(Math.min(1, amount * 0.85 + 0.08));
  }

  /** Kamerastoß in Weltrichtung. */
  kick(dx: number, dy: number, dz: number, power: number): void {
    this.camRig.kick(dx, dy, dz, power);
  }

  /** Kurzer Zoom-Stoß (Grad): negativ = heran. */
  punch(deg: number): void {
    this.camRig.punch(deg);
    if (Math.abs(deg) >= 2) this.postfx.blur(Math.min(1, Math.abs(deg) / 5) * this.camRig.strength);
  }

  screenFlash(color: number, strength: number): void {
    this.postfx.flash(color, strength);
  }

  healPlayer(amount: number): void {
    if (this.player.dead || amount <= 0) return;
    const before = this.player.hp;
    this.player.heal(amount);
    const gained = this.player.hp - before;
    this.relics.onHeal(this, gained, amount);
    if (gained > 0.5) {
      this.audio.heal();
      this.ui.spawnDamageText(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 2.1, this.player.pos.z), `+${Math.round(gained)}`, 'heal');
      this.effects.burst(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 1.2, this.player.pos.z), 0x7dffb0, 10, 3.5, {
        up: 1.1,
        life: 0.6,
        size: 0.12,
        gravity: -2,
      });
    }
  }

  // ------------------------------------------------------------- Kamera
  private updateCamera(dt: number, menu: boolean): void {
    const cam3 = this.camera;
    if (menu) {
      // Heldenaufnahme: nah am Ritter, langsam schwenkend; auf breiten
      // Bildschirmen steht er rechts neben dem Menü
      const a = MENU_AZIMUTH + Math.sin(this.menuTime * 0.13) * 0.13;
      const wide = cam3.aspect > 1.3;
      const r = (wide ? 5.9 : 9.5) + this.lobby.zoom;
      const q = this.player.pos;
      const qx = q.x + Math.cos(a) * this.lobby.shift;
      const qz = q.z - Math.sin(a) * this.lobby.shift;
      cam3.position.set(qx + Math.sin(a) * r, q.y + 1.5 + Math.sin(this.menuTime * 0.21) * 0.07, qz + Math.cos(a) * r);
      cam3.lookAt(qx, q.y + (wide ? 1.32 : 1.9), qz);
      cam3.fov = 40;
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (wide) cam3.setViewOffset(w, h, -w * 0.245, 0, w, h);
      else {
        cam3.clearViewOffset();
        cam3.updateProjectionMatrix();
      }
      return;
    }
    if (cam3.view?.enabled) cam3.clearViewOffset();

    const p = this.player.pos;
    const aiming = (this.player.bowDrawing && !this.player.dead) || this.supers.shoulder;
    this.aimBlend = damp(this.aimBlend, aiming ? 1 : 0, aiming ? 9 : 6, dt);
    const ab = this.aimBlend;

    this.camTarget.x = damp(this.camTarget.x, p.x, 16, dt);
    // etwas über dem Kopf, damit Gegner vor dem Spieler sichtbar bleiben
    this.camTarget.y = damp(this.camTarget.y, p.y + 2.05 - ab * 0.25, 10, dt);
    this.camTarget.z = damp(this.camTarget.z, p.z, 16, dt);

    // Blickrichtung aus Yaw/Pitch (Kamera schaut entlang lookDir)
    const yaw = this.cameraYaw;
    const pitch = this.cameraPitch;
    const cp = Math.cos(pitch);
    const L = this.lookDir.set(-Math.sin(yaw) * cp, -Math.sin(pitch), -Math.cos(yaw) * cp);
    // Kreisbahn der Kamera: beim Hochschauen nur begrenzt absenken, der Blick
    // selbst darf weiter nach oben gehen (sonst klebt die Kamera am Boden)
    const orbitPitch = Math.max(pitch, -0.3);
    const ocp = Math.cos(orbitPitch);
    const O = this.tmpOrbit.set(-Math.sin(yaw) * ocp, -Math.sin(orbitPitch), -Math.cos(yaw) * ocp);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    // Schulterversatz nach rechts + näher heran beim Zielen
    const shoulder = ab * 0.95;
    const pivotX = this.camTarget.x + rightX * shoulder;
    const pivotZ = this.camTarget.z + rightZ * shoulder;
    const pivotY = this.camTarget.y;
    let dist = THREE.MathUtils.lerp(this.cameraDist + this.supers.zoom, 3.4, ab);

    // Kamera rückt an den Spieler heran, statt in den Boden zu tauchen
    for (let i = 0; i < 3; i++) {
      const cx = pivotX - O.x * dist;
      const cz = pivotZ - O.z * dist;
      const minY = this.world.heightAt(cx, cz) + 0.45;
      const cy = pivotY - O.y * dist;
      if (cy >= minY || O.y <= 0) break;
      dist = Math.max(2.4, (pivotY - minY) / O.y);
    }
    const camX = pivotX - O.x * dist;
    const camZ = pivotZ - O.z * dist;
    let camY = pivotY - O.y * dist;
    camY = Math.max(camY, this.world.heightAt(camX, camZ) + 0.45);

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(camX + L.x * 10, camY + L.y * 10, camZ + L.z * 10);
  }

  /** Wackeln, Stöße und FOV erst nach dem Zielen auf die Kamera legen. */
  private applyCameraFx(dt: number): void {
    this.camRig.update(dt);
    // beim Rennen in den Gegner weitet sich das Bild leicht
    const dashing = this.player.dashT > 0 ? 3 : 0;
    const baseFov = this.settings.data.fov;
    const aimFov = Math.max(36, baseFov * (50 / 62));
    this.camRig.apply(this.camera, THREE.MathUtils.lerp(baseFov + dashing, aimFov, this.aimBlend));
    this.camera.updateMatrixWorld();
  }

  /**
   * Zielpunkt = was unter dem Fadenkreuz liegt (Gegner oder Gelände), per
   * Strahl aus der Kamera. Pfeile fliegen von der Spielerbrust genau dorthin –
   * auch nach oben in den Himmel.
   */
  private updateAimDir(): void {
    const cam = this.camera.position;
    const L = this.lookDir;
    const chest = this.tmpFwd.set(this.player.pos.x, this.player.pos.y + 1.4, this.player.pos.z);
    // Treffer erst ab der Tiefe des Spielers entlang des Strahls zählen
    const tMin = Math.max(0.5, (chest.x - cam.x) * L.x + (chest.y - cam.y) * L.y + (chest.z - cam.z) * L.z + 0.6);
    let tHit = AIM_RANGE;

    // Gegner (Kugel um die Körpermitte)
    for (const e of this.enemies.list) {
      if (e.gone || e.dormant) continue;
      const r = Math.max(e.radius, e.height * 0.42);
      const ox = e.pos.x - cam.x;
      const oy = e.pos.y + e.height * 0.55 - cam.y;
      const oz = e.pos.z - cam.z;
      const tc = ox * L.x + oy * L.y + oz * L.z;
      if (tc < tMin || tc - r > tHit) continue;
      const d2 = ox * ox + oy * oy + oz * oz - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t >= tMin && t < tHit) tHit = t;
    }

    // Gelände (Ray-Marching + Bisektion)
    const step = 0.9;
    let prevT = tMin;
    for (let t = tMin; t < tHit; t += step) {
      const x = cam.x + L.x * t;
      const y = cam.y + L.y * t;
      const z = cam.z + L.z * t;
      if (y < this.world.heightAt(x, z)) {
        let lo = prevT;
        let hi = t;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) * 0.5;
          const my = cam.y + L.y * mid;
          if (my < this.world.heightAt(cam.x + L.x * mid, cam.z + L.z * mid)) hi = mid;
          else lo = mid;
        }
        tHit = hi;
        break;
      }
      prevT = t;
    }

    this.aimPoint.set(cam.x + L.x * tHit, cam.y + L.y * tHit, cam.z + L.z * tHit);
    this.aimDir.copy(this.aimPoint).sub(chest);
    if (Math.hypot(this.aimDir.x, this.aimDir.z) < 1.2) {
      // Ziel direkt am Spieler -> einfach Blickrichtung nehmen
      this.aimDir.copy(L);
    }
    this.aimDir.normalize();
  }

  // ---------------------------------------------------------------- HUD
  private updateHud(): void {
    const p = this.player;
    this.ui.setHp(p.hp, p.stats.maxHp);
    this.ui.setXp(p.xp, p.xpNext, p.level);
    this.hero.updateHud();
    this.ui.setKills(this.kills);
    const remaining = this.puppets ? this.remaining : this.enemies.aliveCount + this.spawnQueue.length;
    this.ui.setWave(this.wave, remaining, this.waveState === 'intermission' ? this.intermissionT : null, this.runTime);
    const chargingSword = p.swordCharge > 0.002;
    const kind = chargingSword ? 'sword' : p.bowDrawing ? 'bow' : 'none';
    const ratio = chargingSword ? p.swordCharge : p.bowDrawing ? p.bowCharge : 0;
    this.ui.setCharge(kind, ratio, kind === 'bow' && p.rangedReady);
    this.ui.setDashReady(p.dashCdT <= 0);
    this.ui.setWeapons(p.inventory, p.meleeIdx, p.rangedIdx, p.forge);
    this.ui.setSuper(this.supers.owned ? superById(this.supers.owned) : null, this.supers.rank, this.supers.ratio, this.supers.ready, this.supers.active, this.supers.charge, this.supers.needed);
    if (this.boss && !this.boss.dead) {
      this.ui.setBossHp(this.boss.hp / this.boss.maxHp, this.boss.hp, this.boss.maxHp);
    }
  }

  // --------------------------------------------------------------- Loop
  private frame = (now: number): void => {
    if (this.disposed) return;
    requestAnimationFrame(this.frame);
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(dt) || dt <= 0) dt = 0.016;
    this.autoScale.frame(dt * 1000, this.live && document.visibilityState === 'visible');
    dt = Math.min(dt, 0.05);
    this.tick(dt);
  };

  /** Koop: Im verdeckten Fenster zeichnet der Browser nicht mehr, die Runde läuft trotzdem weiter. */
  hiddenTick(): void {
    const now = performance.now();
    const dt = clamp((now - this.lastTime) / 1000, 0.001, 0.1);
    this.lastTime = now;
    this.tick(dt, false);
  }

  /** Tiefenschärfe: im Menü und hinter Auswahlkarten verschwimmt die Welt hinter dem Helden. */
  private updateFocus(dt: number): void {
    const menu = this.state === 'menu';
    const cards = this.state === 'levelup' || this.state === 'weaponpick' || this.state === 'superpick' || this.state === 'relicpick';
    const want = menu ? 1 : cards ? 0.9 : this.state === 'dead' ? Math.min(0.8, this.deadT * 0.5) : 0;
    this.focusAmt = damp(this.focusAmt, want, menu ? 20 : 7, dt);
    const p = this.player.pos;
    const d = this.camera.position.distanceTo(this.tmpFwd.set(p.x, p.y + 1.1, p.z));
    this.postfx.setFocus(d, menu ? 1.5 : 1.2, this.focusAmt < 0.02 ? 0 : this.focusAmt);
  }

  /** Kampf läuft – auch während man nebenbei Erz schlägt oder einen Baum fällt */
  get live(): boolean {
    return this.state === 'playing' || (this.state === 'mining' && this.harvest.worldRuns);
  }

  /** Ein Schritt Kampfgeschehen. `real` = Zeit ohne Zeitlupe. */
  private simulate(real: number, t: { player: number; world: number; fx: number }, controls: Controls, ability: boolean): void {
    this.player.update(t.player, controls, this);
    this.hero.update(t.player, ability);
    this.forgeMelee.update(t.player, this);
    this.supers.update(real, this);
    this.coop?.updateMates(t.player, real);
    this.enemies.update(t.world, this, real);
    this.bosses.update(t.world, real);
    if (!this.tutorial) this.realm.update(t.world);
    this.projectiles.update(t.world, this);
    this.forgeRanged.update(t.world, this);
    this.pickups.update(t.world, this);
    this.effects.update(t.fx);
    this.applyCameraFx(real);
    if (!this.tutorial) this.updateWaves(t.world);

    if (this.comboT > 0) {
      this.comboT -= t.world;
      if (this.comboT <= 0) this.combo = 0;
    }
    this.ui.setCombo(this.combo, this.comboT / COMBO_WINDOW);
  }

  /** Koop: Die anderen kämpfen weiter, während man wählt, sammelt oder pausiert. */
  private away(dt: number, pace: number, t: { player: number; world: number; fx: number }): void {
    this.runTime += dt;
    this.updateCamera(dt, false);
    this.simulate(pace, t, IDLE_CONTROLS, false);
    this.updateHud();
    this.world.update(t.world, this.player.pos, this.camera.position);
    this.ui.updateDamage(dt, this.camera);
  }

  private tick(dt: number, draw = true): void {
    this.elapsed += dt;
    this.frameHits = 0;
    this.lobby.frame(dt);
    this.coop?.frame(dt);
    const shared = this.shared;
    if (this.audio.music) {
      let near = 0;
      for (const e of this.enemies.list) {
        if (!e.dead && !e.dormant && e.pos.distanceToSquared(this.player.pos) < 144 && ++near === 10) break;
      }
      const pressure = Math.min(.3, this.wave * .025) + near * .04 + Math.min(.2, this.combo * .012)
        + Math.max(0, .45 - this.player.hp / this.player.stats.maxHp) * .55;
      const scene = this.state === 'menu' || this.state === 'dead' ? this.state
        : this.boss && !this.boss.dead ? 'boss' : this.waveState === 'intermission' ? 'rest' : 'fight';
      this.audio.music.update(scene, Math.min(1, pressure), this.state !== 'playing' && this.state !== 'menu' && this.state !== 'dead');
    }
    const running = this.state === 'playing' || this.state === 'dead' || (shared && this.state !== 'menu');
    // Sammeln: die Horde schläft nicht, läuft aber langsamer (Erz halbes, Holz Viertel-Tempo)
    const digging = !shared && this.state === 'mining' && this.harvest.worldRuns;
    const pace = dt * GAME_TEMPO;
    const slow = digging ? pace * this.harvest.worldSpeed : dt;
    const t = running ? this.timeCtl.step(pace) : { player: slow, world: slow, fx: slow };

    // die Weltenwahl zeigt ihre eigene Szene
    if (this.worldScreen.isOpen) {
      this.realm.frame(dt);
      this.worldScreen.update(dt);
      this.worldScreen.render(this.postfx);
      this.input.endFrame();
      return;
    }

    // Die Schmiede hat ihre eigene Werkstatt – die Arena ruht so lange
    if (this.smithy.isOpen) {
      this.smithy.update(dt);
      this.smithy.render(this.postfx);
      this.input.endFrame();
      return;
    }
    // ebenso die Reliktkammer der Chronik
    if (this.discovery.isOpen) {
      this.discovery.screen.update(dt);
      this.discovery.screen.render(this.postfx);
      this.input.endFrame();
      return;
    }
    if (this.hall.isOpen) {
      this.hall.update(dt);
      this.hall.render(this.postfx);
      this.input.endFrame();
      return;
    }

    stepSky(this.renderer, this.world.skyMesh);
    const hero = this.player.pos;
    heroPoint.value.set(hero.x, hero.y + 1, hero.z, this.state === 'menu' || this.state === 'dead' ? 0 : 1);
    lightField.begin();
    switch (this.state) {
      case 'menu': {
        this.menuTime += dt;
        if (this.warmup) {
          const under = (y: number) => new THREE.Vector3(0, y, 0);
          if (this.warmupFrames === 0) {
            this.effects.beam(under(0), 0x000000, 0.001, 0.001, 0.3);
            this.effects.ring(under(-40), 0x000000, 0.001, 0.002, 0.3, 0);
            this.effects.ribbons.path([under(-40), under(-39.9)], { color: 0xffffff, width: 0.01, life: 0.3 });
            // Boden-Spuren haben einen eigenen Shader, der sonst erst beim ersten Treffer übersetzt wird
            this.effects.decals.add('scorch', 0, 0, 0.001, { color: 0x000000, life: 0.2 });
            // Lichtsäule (Portale, Welteffekte) ebenfalls vorab übersetzen
            this.effects.beam(under(0.5), 0x000000, 0.001, 0.01, 0.2);
            this.prime = this.ui.prime();
          }
          this.warmupFrames++;
          // erst mitten in der Bewegung, dann im Endzustand malen lassen
          if (this.warmupFrames === 12) this.prime?.classList.add('still');
          if (this.warmupFrames > 22) {
            this.scene.remove(this.warmup);
            this.warmup = null;
            this.prime?.remove();
            this.prime = null;
            this.dismissBoot();
          }
        }
        this.updateCamera(dt, true);
        this.player.showcase(dt, MENU_AZIMUTH - 0.42, this);
        this.lobby.showcase(dt, MENU_AZIMUTH - 0.42);
        this.world.update(dt, this.player.pos, this.camera.position);
        this.effects.update(dt);
        this.camera.updateMatrixWorld();
        break;
      }
      case 'playing': {
        // Mausblick (beim Zielen etwas feiner)
        const sens = BASE_SENSITIVITY * this.settings.data.sensitivity * (1 - this.aimBlend * 0.35);
        this.cameraYaw -= this.input.mouseDX * sens;
        this.cameraPitch = clamp(this.cameraPitch + this.input.mouseDY * sens, PITCH_MIN, PITCH_MAX);
        if (this.input.wheel !== 0) this.cameraDist = clamp(this.cameraDist + this.input.wheel * 0.8, 4.5, 13);
        this.runTime += dt;

        this.updateCamera(dt, false);
        this.updateAimDir();

        this.superDeniedT -= dt;
        this.cheats.update(dt);
        // Cheat "Auto-Aufstieg": Stufen ohne Kartenfenster einlösen
        if (this.cheats.autoLevel && this.player.pendingLevels > 0) {
          const top = this.player.level;
          for (let l = top - this.player.pendingLevels + 1; l <= top; l++) this.levelReward(l);
          this.player.pendingLevels = 0;
          this.levelBurst();
        }
        if (this.input.pressed('KeyQ')) this.trySuper();
        if (this.input.pressed('KeyE')) {
          // Ort oder Vorkommen: was näher ist, gewinnt
          if (this.landmarks.reachable && (!this.harvest.reachable || this.landmarks.nearDist <= this.harvest.nearDist)) {
            if (this.landmarks.interact() && (this.state as GameState) !== 'playing') {
              this.input.endFrame();
              break;
            }
          } else if (this.harvest.reachable) {
            this.startMining();
            this.input.endFrame();
            break;
          }
        }
        this.simulate(pace, t, this.input, this.input.pressed('KeyR'));

        // Tod durch Gegner?
        if (this.player.dead && !shared) {
          this.input.endFrame();
          break;
        }

        this.updateHud();
        this.world.update(t.world, this.player.pos, this.camera.position);
        this.ui.updateDamage(dt, this.camera);

        if (this.supers.active || this.player.dead) {
          // Auswahlfenster warten, bis die Superattacke vorbei ist
        } else if (this.modalT > 0) {
          this.modalT -= dt;
          if (this.modalT <= 0) {
            if (this.player.pendingLevels > 0) this.openLevelUp();
            else if (this.pendingWeaponPick) this.openWeaponPick();
          }
        } else if (this.player.pendingLevels > 0 || this.pendingWeaponPick) {
          this.beginModalMoment();
        } else if (this.landmarks.hasPending && !this.supers.active) {
          this.landmarks.openPending();
        }
        break;
      }
      case 'levelup':
      case 'weaponpick':
      case 'superpick':
      case 'relicpick':
      case 'console':
      case 'paused': {
        if (shared) {
          this.away(dt, pace, t);
          break;
        }
        // eingefroren – nur Kamera/Himmel aktuell halten
        this.updateCamera(0, false);
        this.applyCameraFx(0);
        this.world.update(0, this.player.pos, this.camera.position);
        this.ui.updateDamage(0, this.camera);
        break;
      }
      case 'mining': {
        if (shared) {
          this.away(dt, pace, t);
          break;
        }
        this.updateCamera(digging ? slow : 0, false);
        if (digging) {
          this.runTime += dt;
          this.simulate(slow, t, IDLE_CONTROLS, false);
          if (!this.player.dead) this.updateHud();
          this.world.update(slow, this.player.pos, this.camera.position);
          this.ui.updateDamage(dt, this.camera);
        } else {
          this.applyCameraFx(0);
          this.world.update(0, this.player.pos, this.camera.position);
          this.ui.updateDamage(0, this.camera);
        }
        break;
      }
      case 'dead': {
        this.deadT += dt;
        this.player.update(t.player, this.input, this);
        this.enemies.update(t.world, this, dt);
        this.bosses.update(t.world, dt);
        this.projectiles.update(t.world, this);
        this.effects.update(t.fx);
        this.updateCamera(dt, false);
        this.applyCameraFx(dt);
        this.world.update(dt, this.player.pos, this.camera.position);
        this.ui.updateDamage(dt, this.camera);
        this.ui.setCharge('none', 0);
        if (this.deadT > 0.9 && !this.deathShown) {
          this.deathShown = true;
          this.ui.showGameOver(this.player.level, this.wave, this.kills, this.runTime, this.runLoot);
          this.coop?.hud.results();
        }
        break;
      }
    }

    this.tutorial?.update(dt);
    this.realm.frame(dt);
    const pp = this.player.pos;
    this.footing.update(pp.x, this.world.heightAt(pp.x, pp.z), pp.z, this.cameraYaw, this.state !== 'menu' && !this.player.dead);
    this.input.endFrame();
    const orbs = this.landmarks.reachable && this.harvest.reachable;
    this.harvest.updateWorld(running || digging ? t.world : 0, orbs && this.landmarks.nearDist <= this.harvest.nearDist);
    this.discovery.update(this.state === 'playing' || digging || shared ? t.world : 0, orbs && this.harvest.nearDist < this.landmarks.nearDist);
    if (this.state === 'mining') this.harvest.update(dt);
    this.ui.updateFps(dt);
    this.touch.update();
    this.coop?.flush();
    if (!draw) return;
    this.coop?.hud.place();
    markers.flush(this);
    this.postfx.ground = this.player.pos.y;
    this.updateFocus(dt);
    this.audio.setRain(this.world.day?.rain ?? 0);
    this.postfx.render(dt, this.aimBlend, this.timeCtl.slowAmount, this.state === 'dead' ? 0 : this.player.hp / this.player.stats.maxHp);
    if (this.state === 'mining') this.harvest.render(this.renderer);
  }
}
