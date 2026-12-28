import { clamp } from '../math';

/**
 * Zeit eines Mitspielers. Seine Nachrichten tragen seine eigene Uhr; hier wird
 * daraus eine ruhig laufende Abspielzeit, die ein kleines Stück in der
 * Vergangenheit liegt – gerade so viel, dass auch verspätete Pakete noch
 * rechtzeitig da sind.
 */
export class Timeline {
  /** kleinster beobachteter Versatz (Ankunft − Absendezeit) je Halbsekunde */
  private buckets: number[] = [];
  private bucketAt = 0;
  private jitter = 0;
  /** Ankunft minus Absendezeit auf dem schnellsten Weg (ms, mit Uhrenversatz) */
  offset = Infinity;
  private at = NaN;
  /** Abstand zur frühesten möglichen Zeit in ms */
  delay = 90;

  constructor(
    /** Abstand der Stände in ms */
    private interval: number,
  ) {}

  get started(): boolean {
    return this.offset !== Infinity;
  }

  /** Eine Nachricht mit Absendezeit `sent` ist jetzt angekommen */
  heard(sent: number, now = performance.now()): void {
    const off = now - sent;
    if (now - this.bucketAt > 500 || !this.buckets.length) {
      this.bucketAt = now;
      this.buckets.push(off);
      if (this.buckets.length > 10) this.buckets.shift();
    } else this.buckets[this.buckets.length - 1] = Math.min(this.buckets[this.buckets.length - 1], off);
    this.offset = Math.min(...this.buckets);
    // wie weit streut die Ankunft?
    const late = off - this.offset;
    this.jitter = late > this.jitter ? late * 0.5 + this.jitter * 0.5 : this.jitter * 0.985 + late * 0.015;
    const want = clamp(this.interval * 1.15 + this.jitter + 12, 45, 320);
    this.delay += (want - this.delay) * (want > this.delay ? 0.2 : 0.01);
  }

  /** Einmal je Bild: rückt die Abspielzeit weiter */
  step(now = performance.now(), dtMs = 16): number {
    if (!this.started) return NaN;
    const want = now - this.offset - this.delay;
    if (!Number.isFinite(this.at) || Math.abs(want - this.at) > 450) this.at = want;
    else {
      this.at += dtMs;
      const gap = want - this.at;
      // höchstens zehn Prozent schneller oder langsamer, das sieht niemand
      this.at += clamp(gap * 0.08, -dtMs * 0.1, dtMs * 0.1);
    }
    return this.at;
  }

  get time(): number {
    return this.at;
  }

  /** so alt ist das Gezeigte beim Absender (ohne Laufzeit) */
  get lag(): number {
    return this.delay;
  }
}
