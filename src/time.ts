import { clamp } from './math';

/**
 * Zeitlupe für besondere Momente (perfektes Ausweichen, letzter Gegner einer
 * Welle, Bosstod, Superattacken).
 *
 * Gewöhnliche Treffer bremsen die Zeit bewusst nicht: In großen Horden würden
 * sich die Stopps aneinanderreihen und das Spiel stottern lassen.
 */
export class TimeControl {
  private slowT = 0;
  private slowDur = 0;
  private slowEnemy = 1;
  private slowPlayer = 1;

  /** 0..1 – wie stark gerade Zeitlupe wirkt (für Farbkorrektur & Sound) */
  slowAmount = 0;

  slowMo(dur: number, enemyScale: number, playerScale = enemyScale): void {
    // eine stärkere, noch laufende Zeitlupe nicht abschwächen
    if (this.slowT > 0.1 && this.slowEnemy < enemyScale) return;
    this.slowT = dur;
    this.slowDur = dur;
    this.slowEnemy = enemyScale;
    this.slowPlayer = playerScale;
  }

  reset(): void {
    this.slowT = 0;
    this.slowAmount = 0;
  }

  /**
   * @returns Zeitschritte für Spieler, Welt (Gegner/Geschosse) und Effekte
   */
  step(dt: number): { player: number; world: number; fx: number } {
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
    return { player, world, fx };
  }
}
