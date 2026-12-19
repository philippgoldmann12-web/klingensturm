import * as THREE from 'three';
import { AudioSys } from './audio';
import { CameraRig } from './camera';
import { CheatConsole } from './cheats';
import { Effects, type HitKind } from './effects';
import { EnemyManager, pickEnemyType, type Enemy, type EnemyType } from './enemies';
import { Input } from './input';
import { clamp, damp, pick } from './math';
import { PickupManager } from './pickups';
import { PostFX } from './postfx';
import { Player } from './player';
import { ProjectileManager } from './projectiles';
import { rollSupers, SUPERS, SuperSystem, superById, type SuperDef } from './supers';
import { makeGlowTexture } from './textures';
import { TimeControl } from './time';
import { UI } from './ui';
import { rollUpgrades, type Upgrade } from './upgrades';
import { rollWeapons, weaponById, type OnHit, type WeaponDef } from './weapons';
import { World } from './world';

export type GameState = 'menu' | 'playing' | 'paused' | 'levelup' | 'weaponpick' | 'superpick' | 'console' | 'dead';
type WaveState = 'idle' | 'intermission' | 'spawning' | 'fighting';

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

const SENSITIVITY = 0.0022;
/** Neigung: positiv = nach unten schauen, negativ = nach oben. */
const PITCH_MIN = -0.62;
const PITCH_MAX = 1.05;
const AIM_RANGE = 170;

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly audio = new AudioSys();
  readonly input: Input;
  readonly effects: Effects;
  readonly world: World;
  readonly player: Player;
  readonly enemies: EnemyManager;
  readonly projectiles: ProjectileManager;
  readonly pickups: PickupManager;
  readonly ui: UI;
  readonly postfx: PostFX;
  readonly supers: SuperSystem;
  readonly cheats: CheatConsole;
  private consolePrev: GameState | null = null;

  state: GameState = 'menu';
  cameraYaw = 0;
  cameraPitch = 0.3;
  cameraDist = 8.6;
  /** 0 = normale Kamera, 1 = Schulterblick beim Bogenspannen */
  aimBlend = 0;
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
  private spawnQueue: { type: EnemyType; t: number }[] = [];
  private waveClock = 0;
  private boss: Enemy | null = null;
  private bossName = '';
  private pendingWeaponPick = false;
  private pendingSuperPick = false;
  private superDeniedT = 0;
  /** Restzeit des Zeitlupen-Moments vor einem Auswahlfenster */
  private modalT = 0;

  private menuTime = 0;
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
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 2200);
    this.camera.position.set(0, 8, 22);

    this.input = new Input(this.renderer.domElement);
    this.ui = new UI();
    this.effects = new Effects(this.scene);
    this.effects.onShockwave = (p, strength, size) => this.postfx.shockwave(p, strength, size);
    this.world = new World(this.scene);
    this.player = new Player(this.scene);
    this.enemies = new EnemyManager(this.scene, this.world);
    this.projectiles = new ProjectileManager(this.scene, makeGlowTexture());
    this.pickups = new PickupManager(this.scene);
    this.postfx = new PostFX(this.renderer, this.scene, this.camera);
    this.supers = new SuperSystem(this.scene);
    this.cheats = new CheatConsole(this, {
      open: () => this.openConsole(),
      close: () => this.closeConsole(),
      startWave: (n) => {
        this.spawnQueue = [];
        this.startWave(n);
      },
      spawn: (type, count) => {
        if (type === 'boss' && !this.bossName) this.bossName = pick(BOSS_NAMES);
        for (let i = 0; i < count; i++) this.doSpawn(type);
      },
      killAll: () => {
        let n = 0;
        for (const e of this.enemies.list) {
          if (e.dead) continue;
          this.damageEnemy(e, e.hp + 1e7, false, 0, 0, 0, 'super', { kind: 'magic', color: 0xffd27a, power: 0.6 });
          n++;
        }
        return n;
      },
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

    // ---- UI-Callbacks
    this.ui.onStart = () => this.startGame();
    this.ui.onDifficulty = (d) => {
      this.audio.start();
      this.audio.difficulty(d.id);
    };
    this.ui.onResume = () => this.resume();
    this.ui.onRestart = () => window.location.reload();
    this.ui.onShakeChange = (v) => (this.camRig.strength = v);
    this.camRig.strength = this.ui.shakeStrength;

    this.input.onLockChange = (locked) => {
      if (locked) {
        if (this.lockPurpose) this.onLockAcquired();
      } else if (this.state === 'playing') {
        this.pause();
      }
    };
    this.input.onLockError = () => this.handleLockError();

    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('keydown', (e) => {
      // Cheat-Kombination wird gerade gegriffen: weder Ton noch Pause umschalten
      if (this.cheats.comboHeld()) return;
      if (e.code === 'KeyM') this.audio.toggleMute();
      if ((e.code === 'Escape' || e.code === 'KeyP') && this.state === 'playing' && !this.lockPurpose) {
        this.pause();
      }
    });

    this.lastTime = performance.now();
    requestAnimationFrame(this.frame);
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
    if (this.input.locked || this.input.allowUnlocked) {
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
    } else if (purpose === 'continue' && (this.state === 'levelup' || this.state === 'weaponpick' || this.state === 'superpick' || this.state === 'console')) {
      this.ui.hideLevelUp();
      this.ui.hideWeaponPick();
      this.ui.hideSuperPick();
      this.state = 'playing';
    }
  }

  private startGame(): void {
    if (this.state !== 'menu' || this.lockPurpose) return;
    this.audio.start();
    this.audio.uiClick();
    this.requestLock('start');
  }

  private beginPlay(): void {
    this.ui.hideStart();
    this.ui.setDifficultyHud();
    this.ui.showHud(true);
    this.state = 'playing';
    this.cameraYaw = 0;
    this.cameraPitch = 0.3;
    this.camTarget.set(this.player.pos.x, this.player.pos.y + 2, this.player.pos.z);
    this.startWave(1);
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
      this.timeCtl.slowMo(1.4, 0.12);
      this.audio.levelUp();
      this.ui.banner(`STUFE ${this.player.level}`, 'Aufgestiegen');
      this.effects.beam(p, 0xffc860, 0.8, 6.5, 0.9);
      this.effects.ring(p, 0xffe2a0, 0.4, 5.5, 0.7, 0.95, true);
      this.effects.embers(p, 0xffd880, 36, 1.3, 4);
      this.screenFlash(0xffe2a0, 0.16);
      this.punch(-2.5);
    } else {
      this.modalT = 0.85;
      this.timeCtl.slowMo(1.3, 0.22);
    }
    // Spielzeit läuft stark verlangsamt, diese Spanne deckt den ganzen Moment ab
    this.player.invuln = Math.max(this.player.invuln, 0.6);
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
    this.audio.uiClick();
    this.effects.ring(this.player.pos, 0xffe2a0, 0.5, 4.5, 0.6, 0.85, true);
    this.effects.burst(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 1.2, this.player.pos.z), 0xffe2a0, 26, 7, {
      up: 1.1,
      life: 0.8,
      size: 0.15,
      gravity: -2,
    });
    const reached = this.player.level - this.player.pendingLevels + 1;
    if (reached % 10 === 0) this.pendingSuperPick = true;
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
    this.audio.uiClick();
    const p = this.player.pos;
    this.effects.beam(p, def.color, 1, 12, 1.1);
    this.effects.ring(p, def.color, 0.5, 6, 0.8, 1, true);
    this.effects.embers(p, def.color, 40, 1.4, 4.5);
    this.ui.hideSuperPick();
    this.requestLock('continue');
  }

  private trySuper(): void {
    if (this.supers.active) return;
    if (!this.supers.owned) {
      if (this.superDeniedT <= 0) this.ui.banner('KEINE SUPERATTACKE', 'Ab Stufe 10 wählbar');
      this.superDeniedT = 2;
      return;
    }
    if (!this.supers.ready) {
      this.ui.superDenied();
      return;
    }
    this.player.superGlow = superById(this.supers.owned).color;
    this.supers.activate(this);
  }

  // --------------------------------------------------- Cheat-Konsole
  private openConsole(): boolean {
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
    if (this.state === 'levelup' || this.state === 'weaponpick' || this.state === 'superpick') {
      this.consolePrev = this.state;
      this.state = 'console';
      return true;
    }
    // Startmenü: Spiel direkt beginnen und Konsole darüber öffnen
    if (this.state === 'menu' && !this.lockPurpose) {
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
    } else if (this.consolePrev === 'levelup' || this.consolePrev === 'weaponpick' || this.consolePrev === 'superpick') {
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

  /** Belohnung einer Stufe ohne Kartenauswahl (Cheats): zufällige Verbesserung, alle 10 eine Superattacke. */
  private levelReward(level: number): void {
    const u = rollUpgrades(this.player, 1)[0];
    if (u) {
      this.player.upgrades[u.id] = (this.player.upgrades[u.id] ?? 0) + 1;
      u.apply(this.player);
    }
    if (level % 10 === 0) {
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
    this.timeCtl.slowMo(dur, enemyScale, playerScale);
  }

  // ------------------------------------------------------ Waffenauswahl
  private openWeaponPick(): void {
    this.pendingWeaponPick = false;
    const cards = rollWeapons(this.player.inventory, 3);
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

  onPlayerDeath(): void {
    if (this.state === 'dead') return;
    this.state = 'dead';
    this.deadT = 0;
    this.modalT = 0;
    this.deathShown = false;
    this.player.cancelActions();
    this.ui.hideLevelUp();
    this.ui.showPause(false);
    this.ui.setCharge('none', 0);
    this.ui.flashHit();
    this.shake(0.8);
    this.timeCtl.reset();
    this.timeCtl.slowMo(1.6, 0.25);
    this.combo = 0;
    this.ui.setCombo(0, 0);
    this.input.unlock();
  }

  // ------------------------------------------------------------- Wellen
  private startWave(n: number): void {
    this.wave = n;
    const bossWave = n % 5 === 0;
    const count = Math.min(95, Math.round(6 + n * 2.4 + Math.pow(n, 1.35) * 0.55));
    const queue: { type: EnemyType; t: number }[] = [];
    const interval = clamp(0.62 - n * 0.02, 0.2, 0.62);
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

    this.spawnQueue = queue;
    this.waveClock = 0;
    this.waveState = 'spawning';
    this.boss = null;
    this.ui.hideBoss();

    if (bossWave) {
      this.audio.bossSpawn();
      this.ui.announce(this.bossName, `Welle ${n} · Boss`, true);
    } else {
      this.audio.waveStart();
      this.ui.announce(
        `Welle ${n}`,
        n === 1 ? 'Die Horde erwacht' : n % 5 === 4 ? 'Ein Boss naht …' : 'Sie kommen!',
      );
    }
  }

  private doSpawn(type: EnemyType): void {
    const isBoss = type === 'boss';
    const minR = isBoss ? 15 : 23;
    const maxR = isBoss ? 21 : 38;
    const pos = this.world.findSpawnPoint(this.player.pos.x, this.player.pos.z, minR, maxR);
    if (isBoss) {
      const e = this.enemies.spawn('boss', pos, this.wave);
      this.boss = e;
      this.ui.showBoss(this.bossName);
      this.ui.setBossHp(1, e.hp, e.maxHp);
      this.effects.portal(pos, 0xff4a2a, true);
      this.effects.ring(pos, 0xff5a3c, 1, 9, 0.9, 0.85, true);
      this.audio.bossSpawn();
      this.shake(0.8);
    } else {
      this.enemies.spawn(type, pos, this.wave);
      this.effects.portal(pos, 0xa855f7, false);
    }
  }

  spawnEnemy(type: EnemyType, pos: THREE.Vector3): void {
    this.enemies.spawn(type, pos, this.wave);
    this.effects.portal(pos, 0xa855f7, false);
  }

  private updateWaves(dt: number): void {
    if (this.waveState === 'intermission') {
      this.intermissionT -= dt;
      if (this.intermissionT <= 0) this.startWave(this.wave + 1);
      return;
    }
    if (this.waveState === 'spawning') {
      this.waveClock += dt;
      while (this.spawnQueue.length > 0 && this.spawnQueue[0].t <= this.waveClock) {
        if (this.enemies.aliveCount >= 115) break;
        const item = this.spawnQueue.shift()!;
        this.doSpawn(item.type);
      }
      if (this.spawnQueue.length === 0) this.waveState = 'fighting';
      return;
    }
    if (this.waveState === 'fighting') {
      if (this.enemies.aliveCount === 0) {
        this.waveState = 'intermission';
        this.intermissionT = 5;
        this.audio.waveStart();
        if (this.wave % 3 === 0) {
          this.pendingWeaponPick = true;
          this.ui.announce('Welle geschafft', 'Eine neue Waffe wartet auf dich');
        } else {
          this.ui.announce('Welle geschafft', 'Kurze Verschnaufpause');
        }
        this.healPlayer(this.player.stats.maxHp * 0.07);
      }
    }
  }

  // --------------------------------------------------------- Kampf-Logik
  /** Trefferwirkungen von Waffen (Brennen, Frost, Kettenblitz, Lebensraub). */
  applyOnHit(e: Enemy, onHit: OnHit, dmg: number): void {
    if (onHit.burn) e.applyBurn(dmg * onHit.burn, 3);
    if (onHit.slow) e.applySlow(onHit.slow, 2);
    if (onHit.lifesteal) this.player.heal(dmg * onHit.lifesteal);
    if (onHit.chain && onHit.chain > 0) {
      let best: Enemy | null = null;
      let bd = 8 * 8;
      for (const o of this.enemies.list) {
        if (o === e || o.dead) continue;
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
    if (e.dead) return;
    const dot = source === 'dot';
    // Kontaktpunkt: auf der Seite, von der der Schlag kommt
    const point = this.tmpHit.set(e.pos.x - dirX * e.radius * 0.55, e.pos.y + e.height * 0.55, e.pos.z - dirZ * e.radius * 0.55);
    if (!dot) {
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
    e.takeDamage(amount, dirX, dirZ, knockback, this, !dot, { heavy: opts.heavy, launch: opts.launch, crit });
    const top = new THREE.Vector3(e.pos.x, e.pos.y + e.height + 0.25, e.pos.z);
    this.ui.spawnDamageText(top, String(Math.max(1, Math.round(amount))), source === 'super' ? 'super' : crit ? 'crit' : dot ? 'dot' : source === 'bow' ? 'arrow' : 'normal');
    if (dot) return;
    this.combo++;
    this.comboT = COMBO_WINDOW;
    if (crit && this.frameHits <= 4) {
      this.audio.crit();
      this.effects.glint(point.x, point.y + 0.2, point.z, 0xffd36e, 2.4, 0.16);
    }
  }

  onEnemyKilled(e: Enemy): void {
    this.kills++;
    this.supers.onKill(this, e);
    const isBoss = e.type === 'boss';
    if (isBoss) {
      this.boss = null;
      this.ui.hideBoss();
      this.shake(1.0);
      this.audio.levelUp();
      this.ui.announce('BOSS BESIEGT', 'Die Horde gerät ins Wanken');
      this.pickups.spawnXpBurst(e.pos, e.xpValue, 12);
      for (let i = 0; i < 4; i++) this.pickups.spawnOrb(e.pos, 'heal', 0.14);
      this.hitStop(0.28);
      this.timeCtl.slowMo(2.2, 0.18);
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
      this.hitStop(0.12);
    }
    // letzter Gegner der Welle: kurzer Moment zum Genießen
    if (this.state === 'playing' && this.waveState === 'fighting' && this.enemies.aliveCount === 0 && !this.player.dead) {
      this.timeCtl.slowMo(1.1, 0.22);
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
    this.audio.hurt();
    this.ui.flashHit();
    this.postfx.pulseHurt(0.85);
    this.ui.spawnDamageText(new THREE.Vector3(this.player.pos.x, this.player.pos.y + 2.25, this.player.pos.z), `-${Math.max(1, Math.round(dmg))}`, 'player');
    this.shake(0.55);
    this.hitStop(0.09);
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
  }

  /** Würde in diesem Moment gleich etwas den Spieler treffen? */
  checkPerfectDodge(): boolean {
    const p = this.player.pos;
    for (const e of this.enemies.list) if (e.threatens(p.x, p.z)) return true;
    return this.projectiles.threatens(this.player);
  }

  onPerfectDodge(): void {
    this.timeCtl.slowMo(1.1, 0.28, 0.85);
    this.audio.perfectDodge();
    this.ui.banner('PERFEKT AUSGEWICHEN', 'Nächster Schlag ist kritisch');
    this.player.grantRiposte();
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

  hitStop(sec: number): void {
    this.timeCtl.hitStop(sec);
  }

  screenFlash(color: number, strength: number): void {
    this.postfx.flash(color, strength);
  }

  healPlayer(amount: number): void {
    if (this.player.dead || amount <= 0) return;
    const before = this.player.hp;
    this.player.heal(amount);
    const gained = this.player.hp - before;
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
    if (menu) {
      const a = this.menuTime * 0.085 + 0.7;
      const r = 21;
      this.camera.position.set(Math.cos(a) * r, 7.6 + Math.sin(this.menuTime * 0.23) * 1.2, Math.sin(a) * r);
      this.camera.lookAt(0, 2.9, 0);
      return;
    }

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
    this.camRig.apply(this.camera, THREE.MathUtils.lerp(62 + dashing, 50, this.aimBlend));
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
      if (e.dead) continue;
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
    this.ui.setKills(this.kills, this.runTime);
    const remaining = this.enemies.aliveCount + this.spawnQueue.length;
    this.ui.setWave(this.wave, remaining, this.waveState === 'intermission' ? this.intermissionT : null, this.runTime);
    const chargingSword = p.swordCharge > 0.002;
    const kind = chargingSword ? 'sword' : p.bowDrawing ? 'bow' : 'none';
    const ratio = chargingSword ? p.swordCharge : p.bowDrawing ? p.bowCharge : 0;
    this.ui.setCharge(kind, ratio, kind === 'bow' && p.rangedReady);
    this.ui.setDashReady(p.dashCdT <= 0);
    this.ui.setWeapons(p.inventory, p.meleeIdx, p.rangedIdx);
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
    dt = Math.min(dt, 0.05);
    this.tick(dt);
  };

  private tick(dt: number): void {
    this.elapsed += dt;
    this.frameHits = 0;
    const running = this.state === 'playing' || this.state === 'dead';
    const t = running ? this.timeCtl.step(dt) : { player: dt, world: dt, fx: dt };

    switch (this.state) {
      case 'menu': {
        this.menuTime += dt;
        this.updateCamera(dt, true);
        this.world.update(dt, this.player.pos, this.camera.position);
        this.effects.update(dt);
        this.camera.updateMatrixWorld();
        break;
      }
      case 'playing': {
        // Mausblick (beim Zielen etwas feiner)
        const sens = SENSITIVITY * (1 - this.aimBlend * 0.35);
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
        this.player.update(t.player, this.input, this);
        this.supers.update(dt, this);
        this.enemies.update(t.world, this, dt);
        this.projectiles.update(t.world, this);
        this.pickups.update(t.world, this);
        this.effects.update(t.fx);
        this.applyCameraFx(dt);
        this.updateWaves(t.world);

        if (this.comboT > 0) {
          this.comboT -= t.world;
          if (this.comboT <= 0) this.combo = 0;
        }
        this.ui.setCombo(this.combo, this.comboT / COMBO_WINDOW);

        // Tod durch Gegner?
        if (this.player.dead) {
          this.input.endFrame();
          break;
        }

        this.updateHud();
        this.world.update(t.world, this.player.pos, this.camera.position);
        this.ui.updateDamage(dt, this.camera);

        if (this.supers.active) {
          // Auswahlfenster warten, bis die Superattacke vorbei ist
        } else if (this.modalT > 0) {
          this.modalT -= dt;
          if (this.modalT <= 0) {
            if (this.player.pendingLevels > 0) this.openLevelUp();
            else if (this.pendingWeaponPick) this.openWeaponPick();
          }
        } else if (this.player.pendingLevels > 0 || this.pendingWeaponPick) {
          this.beginModalMoment();
        }
        break;
      }
      case 'levelup':
      case 'weaponpick':
      case 'superpick':
      case 'console':
      case 'paused': {
        // eingefroren – nur Kamera/Himmel aktuell halten
        this.updateCamera(0, false);
        this.applyCameraFx(0);
        this.world.update(0, this.player.pos, this.camera.position);
        this.ui.updateDamage(0, this.camera);
        break;
      }
      case 'dead': {
        this.deadT += dt;
        this.player.update(t.player, this.input, this);
        this.enemies.update(t.world, this, dt);
        this.projectiles.update(t.world, this);
        this.effects.update(t.fx);
        this.updateCamera(dt, false);
        this.applyCameraFx(dt);
        this.world.update(dt, this.player.pos, this.camera.position);
        this.ui.updateDamage(dt, this.camera);
        this.ui.setCharge('none', 0);
        if (this.deadT > 0.9 && !this.deathShown) {
          this.deathShown = true;
          this.ui.showGameOver(this.player.level, this.wave, this.kills, this.runTime);
        }
        break;
      }
    }

    this.input.endFrame();
    this.postfx.render(dt, this.aimBlend, this.timeCtl.slowAmount, this.state === 'dead' ? 0 : this.player.hp / this.player.stats.maxHp);
  }
}
