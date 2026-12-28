import * as THREE from 'three';
import { Chronicle } from './chronicle';
import { ChronicleScreen } from './chronicleScreen';
import type { Enemy } from './enemies';
import type { Game } from './game';
import { LandmarkManager } from './landmarks';
import { RelicSystem, RELICS } from './relics';

/**
 * Entdecken und Sammeln: Relikte, Orte auf der Karte und die Chronik.
 * Das Spiel meldet hier nur, was passiert – verteilt wird an dieser Stelle.
 */
export class Discovery {
  readonly relics: RelicSystem;
  readonly chronicle = new Chronicle();
  readonly landmarks: LandmarkManager;
  readonly screen: ChronicleScreen;
  private pausePanel: HTMLDivElement | null = null;
  private wasPaused = false;

  constructor(private game: Game) {
    this.relics = new RelicSystem(game.scene);
    this.landmarks = new LandmarkManager(game);
    this.screen = new ChronicleScreen(this.chronicle, game.meta, game.audio, () => this.closeChronicle());
    this.screen.warmup(game.postfx);
    this.menuHint();
  }

  warmup(): THREE.Object3D {
    const g = new THREE.Group();
    g.add(this.relics.warmup(), this.landmarks.warmup());
    return g;
  }

  // ------------------------------------------------------------ Chronik im Hauptmenü
  get isOpen(): boolean {
    return this.screen.isOpen;
  }

  openChronicle(): void {
    this.game.audio.start();
    this.game.audio.uiClick();
    this.game.ui.hideStart();
    this.screen.open();
  }

  private closeChronicle(): void {
    this.menuHint();
    // eingeforderte Beute kann neue Werke in der Schmiede möglich machen
    this.game.ui.setForgeHint(this.game.meta.hasAction());
    this.game.ui.showStart();
  }

  refreshHint(): void {
    this.menuHint();
  }

  private menuHint(): void {
    this.game.ui.setChronicleHint(this.chronicle.unclaimedCount, this.chronicle.discoveredCount, RELICS.length);
  }

  // ------------------------------------------------------------ Meldungen aus dem Spiel
  onRunStart(): void {
    this.chronicle.onRunStart();
  }

  onWaveStart(wave: number, given?: [string, THREE.Vector3][]): [string, THREE.Vector3][] {
    this.relics.onWaveStart(this.game, wave);
    const places = this.landmarks.spawnWave(wave, given);
    this.chronicle.onWave(wave, this.game);
    return places;
  }

  onWaveClear(wave: number): void {
    this.chronicle.onWaveClear(wave, this.game);
  }

  onKill(e: Enemy, mine = true): void {
    if (mine) this.relics.onKill(this.game, e);
    this.landmarks.onEnemyKilled(e);
    if (mine) this.chronicle.onKill(e, this.game);
    if (e.type === 'boss') this.landmarks.onBossKilled(e.pos);
  }

  onHurt(): void {
    this.landmarks.onPlayerHurt();
    this.chronicle.onHurt();
    this.relics.onHurt(this.game);
  }

  onPerfectDodge(): void {
    this.relics.onPerfectDodge(this.game);
    this.chronicle.onPerfectDodge(this.game);
  }

  onSuperCast(): void {
    this.relics.onSuperCast(this.game);
    this.chronicle.onSuperCast(this.game);
  }

  onDeath(): void {
    this.landmarks.clear();
    this.chronicle.onRunEnd();
  }

  // ------------------------------------------------------------ Jedes Bild
  /** `dt` ist die Weltzeit; 0 = eingefroren (Menü, Pause, Auswahlfenster). */
  update(dt: number, suppressPrompt: boolean): void {
    this.landmarks.update(dt, suppressPrompt);
    this.relics.update(dt, this.game);
    const paused = this.game.state === 'paused';
    if (paused !== this.wasPaused) {
      this.wasPaused = paused;
      if (paused) this.showPausePanel();
    }
  }

  /** Im Pausenmenü steht nachlesbar, was die getragenen Relikte tun. */
  private showPausePanel(): void {
    if (!this.pausePanel) {
      const anchor = document.getElementById('btn-resume');
      if (!anchor) return;
      this.pausePanel = document.createElement('div');
      this.pausePanel.className = 'relic-pause';
      // Lesen und Scrollen darf das Spiel nicht fortsetzen
      this.pausePanel.addEventListener('click', (e) => e.stopPropagation());
      anchor.parentElement!.appendChild(this.pausePanel);
    }
    const has = this.relics.order.length > 0;
    this.pausePanel.style.display = has ? '' : 'none';
    this.pausePanel.innerHTML = has ? this.relics.describeHtml() : '';
  }
}
