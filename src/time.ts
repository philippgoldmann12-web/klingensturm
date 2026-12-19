import { clamp } from './math';

/**
 * Zeitsteuerung fürs Kampfgefühl: Hitstop (kurzes Einfrieren beim Treffer) und
 * Zeitlupe (perfektes Ausweichen, letzter Gegner einer Welle).
 *
 * Hitstop hat ein "Budget": bei sehr vielen Treffern hintereinander werden die
 * Stopps kürzer, damit schnelle Waffen und große Horden nie ruckeln.
 */
export class TimeControl {
  private stopT = 0;
  private budget = 0;
  private slowT = 0;
  private slowDur = 0;
  private slowEnemy = 1;
  private slowPlayer = 1;

  /** 0..1 – wie stark gerade Zeitlupe wirkt (für Farbkorrektur & Sound) */
  slowAmount = 0;
  /** true, solange ein Treffer "steht" */
  frozen = false;

  hitStop(sec: number): void {
    const allowed = sec * clamp(1 - this.budget / 0.8, 0.3, 1);
    if (allowed > this.stopT) {
      this.budget += allowed - this.stopT;
      this.stopT = allowed;
    }
  }

  slowMo(dur: number, enemyScale: number, playerScale = enemyScale): void {
    // eine stärkere, noch laufende Zeitlupe nicht abschwächen
    if (this.slowT > 0.1 && this.slowEnemy < enemyScale) return;
    this.slowT = dur;
    this.slowDur = dur;
    this.slowEnemy = enemyScale;
    this.slowPlayer = playerScale;
  }

  reset(): void {
    this.stopT = 0;
    this.slowT = 0;
    this.slowAmount = 0;
    this.frozen = false;
  }

  /**
   * @returns Zeitschritte für Spieler, Welt (Gegner/Geschosse) und Effekte
   */
  step(dt: number): { player: number; world: number; fx: number } {
    this.budget = Math.max(0, this.budget - dt * 0.6);
    let player = dt;
    let world = dt;
    let fx = dt;

    if (this.slowT > 0) {
      this.slowT -= dt;
      // weich zurück auf Normaltempo
      const k = clamp(this.slowT / Math.min(0.35, this.slowDur), 0, 1);
      world = dt * (1 + (this.slowEnemy - 1) * k);
      player = dt * (1 + (this.slowPlayer - 1) * k);
      fx = (world + player) * 0.5;
      this.slowAmount = k * (1 - this.slowEnemy);
    } else {
      this.slowAmount = 0;
    }

    this.frozen = this.stopT > 0;
    if (this.frozen) {
      this.stopT -= dt;
      player = dt * 0.02;
      world = dt * 0.02;
      fx *= 0.42;
    }
    return { player, world, fx };
  }
}
