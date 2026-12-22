/** Unter dieser Bildzeit (ms) gilt das Spiel als flüssig, darüber wird gröber gerechnet. */
const SLOW = 19.6;
const FINE = 17.4;
const MIN = 0.6;

/**
 * Hält das Spiel flüssig: Bricht die Bildrate dauerhaft ein, sinkt die innere
 * Auflösung in kleinen Schritten und kehrt zurück, sobald wieder Luft ist.
 * Bringt ein Schritt nichts (dann bremst der Prozessor), wird er rückgängig
 * gemacht und eine Weile nicht wiederholt.
 */
export class AutoScale {
  enabled = true;
  private scale = 1;
  private sum = 0;
  private n = 0;
  private slowRuns = 0;
  private fineTime = 0;
  private raiseAfter = 7;
  private sinceRaise = 99;
  /** Messung vor dem letzten Absenken: hat es geholfen? */
  private trial: { ms: number; from: number } | null = null;
  private hold = 0;
  private skip = 0;

  constructor(private apply: (scale: number) => void) {}

  /** Qualitätsstufe gewechselt oder abgeschaltet: von vorn */
  reset(): void {
    this.sum = this.n = this.slowRuns = this.fineTime = 0;
    this.trial = null;
    this.hold = 0;
    this.raiseAfter = 7;
    this.skip = 20;
    this.set(1);
  }

  private set(s: number): void {
    const v = Math.round(Math.max(MIN, Math.min(1, s)) * 50) / 50;
    if (v === this.scale) return;
    this.scale = v;
    this.skip = 8;
    this.apply(v);
  }

  /** Einmal pro Bild mit der echten Bildzeit; `active` nur im laufenden Kampf. */
  frame(ms: number, active: boolean): void {
    if (!this.enabled || !active) {
      this.sum = this.n = 0;
      return;
    }
    // Umschalten und einzelne Hänger (Tabwechsel, neues Material) zählen nicht
    if (this.skip > 0 || ms > 120) {
      if (this.skip > 0) this.skip--;
      return;
    }
    this.sum += ms;
    this.n++;
    if (this.sum < 900) return;
    const avg = this.sum / this.n;
    const secs = this.sum / 1000;
    this.sum = this.n = 0;
    this.hold -= secs;
    this.sinceRaise += secs;

    if (this.trial) {
      const { ms: before, from } = this.trial;
      this.trial = null;
      if (avg > before * 0.95) {
        this.hold = 40;
        this.slowRuns = 0;
        this.set(from);
        return;
      }
    }
    if (avg > SLOW) {
      this.fineTime = 0;
      if (this.sinceRaise < 4) {
        // das Anheben war zu viel
        this.raiseAfter = Math.min(120, this.raiseAfter * 2.2);
        this.sinceRaise = 99;
        this.set(this.scale * 0.92);
        return;
      }
      if (++this.slowRuns >= 2 && this.hold <= 0 && this.scale > MIN) {
        this.slowRuns = 0;
        this.trial = { ms: avg, from: this.scale };
        this.set(this.scale * Math.max(0.78, Math.min(0.92, Math.sqrt(16 / avg))));
      }
      return;
    }
    this.slowRuns = 0;
    if (avg < FINE && this.scale < 1) {
      this.fineTime += secs;
      if (this.fineTime >= this.raiseAfter) {
        this.fineTime = 0;
        this.sinceRaise = 0;
        this.set(this.scale * 1.09);
      }
    } else this.fineTime = 0;
  }
}
