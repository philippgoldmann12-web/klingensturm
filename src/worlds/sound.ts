import type { AudioBus, AudioSys } from '../audio';
import type { WorldId } from './defs';

/**
 * Klänge der neuen Welten, alle im Code erzeugt: je ein Teppich aus Dauertönen
 * und zufälligen Einwürfen, dazu die Geräusche der Gefahren.
 */
interface Tone {
  freq: number;
  to?: number;
  dur: number;
  vol: number;
  type?: OscillatorType;
  delay?: number;
  attack?: number;
  send?: number;
}

interface Noise {
  dur: number;
  vol: number;
  freq: number;
  to?: number;
  q?: number;
  type?: BiquadFilterType;
  delay?: number;
  attack?: number;
  send?: number;
}

export class RealmSound {
  private windGain: GainNode | null = null;
  private windBase = 0;
  private wait = [0, 0, 0];
  private last: Record<string, number> = {};

  constructor(
    private audio: AudioSys,
    private world: WorldId,
  ) {
    audio.ambience = (bus) => this.build(bus);
  }

  private bus(): AudioBus | null {
    return this.audio.muted ? null : this.audio.bus();
  }

  private build(bus: AudioBus): void {
    const { ctx } = bus;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(bus.ambience);

    const drone = (freqs: number[], cut: number, vol: number, types: OscillatorType[]) => {
      const g = ctx.createGain();
      g.gain.value = vol;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = cut;
      g.connect(lp).connect(out);
      freqs.forEach((f, i) => {
        const o = ctx.createOscillator();
        o.type = types[i % types.length];
        o.frequency.value = f;
        o.detune.value = (i % 2 ? 6 : -5) + i;
        const og = ctx.createGain();
        og.gain.value = 1 / freqs.length;
        o.connect(og).connect(g);
        o.start();
      });
    };
    /** Dauerrauschen mit langsam atmender Lautstärke */
    const bed = (type: BiquadFilterType, freq: number, q: number, vol: number, rate: number, depth: number, sweep = 0): GainNode => {
      const src = ctx.createBufferSource();
      src.buffer = bus.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = vol;
      src.connect(f).connect(g).connect(out);
      src.start(0, Math.random());
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const lg = ctx.createGain();
      lg.gain.value = vol * depth;
      lfo.connect(lg).connect(g.gain);
      if (sweep) {
        const fg = ctx.createGain();
        fg.gain.value = sweep;
        lfo.connect(fg).connect(f.frequency);
      }
      lfo.start();
      return g;
    };

    if (this.world === 'glut') {
      drone([41.2, 61.7, 82.4], 260, 0.06, ['sawtooth', 'sine', 'sine']);
      bed('lowpass', 130, 0.8, 0.09, 0.11, 0.55);
      this.windGain = bed('bandpass', 700, 0.5, 0.008, 0.05, 0.6, 200);
      this.windBase = 0.008;
    } else if (this.world === 'frost') {
      drone([220, 329.6, 440], 900, 0.009, ['sine']);
      this.windGain = bed('bandpass', 520, 1.4, 0.03, 0.09, 0.7, 260);
      this.windBase = 0.03;
      bed('bandpass', 1900, 9, 0.006, 0.047, 0.9, 500);
    } else {
      drone([65.4, 98, 155.6, 196], 480, 0.03, ['triangle', 'sine', 'sine', 'sine']);
      this.windGain = bed('lowpass', 380, 0.7, 0.012, 0.06, 0.5);
      this.windBase = 0.012;
      bed('bandpass', 5200, 14, 0.0016, 2.3, 1);
    }
  }

  /** Zufällige Einwürfe; `storm` (0..1) dreht den Wind auf. */
  tick(dt: number, storm = 0): void {
    const bus = this.bus();
    if (!bus) return;
    if (this.windGain) this.windGain.gain.setTargetAtTime(this.windBase * (1 + storm * 4.5), bus.ctx.currentTime, 0.6);
    for (let i = 0; i < 3; i++) this.wait[i] -= dt;
    const r = Math.random;
    if (this.world === 'glut') {
      if (this.wait[0] <= 0) {
        this.wait[0] = 0.04 + r() * 0.35;
        this.noise({ dur: 0.012 + r() * 0.03, vol: 0.02 + r() * 0.05, freq: 2200 + r() * 3000, type: 'highpass' }, true);
      }
      if (this.wait[1] <= 0) {
        this.wait[1] = 0.5 + r() * 2;
        const f = 70 + r() * 90;
        this.tone({ freq: f, to: f * 2.6, dur: 0.14, vol: 0.05, attack: 0.05, send: 0.4 }, true);
      }
    } else if (this.world === 'frost') {
      if (this.wait[0] <= 0) {
        this.wait[0] = 4 + r() * 8;
        const f = 900 + r() * 700;
        this.tone({ freq: f, to: f * 0.35, dur: 0.5, vol: 0.012, type: 'triangle', send: 1.2 }, true);
        this.noise({ dur: 0.2, vol: 0.025, freq: 3200, to: 900, q: 6, type: 'bandpass', send: 0.8 }, true);
      }
      if (this.wait[1] <= 0) {
        this.wait[1] = 6 + r() * 10;
        const notes = [1318.5, 1568, 1975.5, 2349];
        for (let i = 0; i < 3; i++) this.tone({ freq: notes[Math.floor(r() * 4)], dur: 1.1, vol: 0.006, delay: i * 0.22, send: 1.5 }, true);
      }
    } else if (this.world === 'moor') {
      // Frosch: kurze, gerollte Silben
      if (this.wait[0] <= 0) {
        this.wait[0] = 1.2 + r() * 3.5;
        const f = r() < 0.5 ? 150 + r() * 40 : 320 + r() * 90;
        const n = 2 + Math.floor(r() * 4);
        for (let i = 0; i < n; i++) this.tone({ freq: f, to: f * 1.35, dur: 0.07, vol: 0.016, type: 'square', delay: i * 0.095, send: 0.5 }, true);
      }
      // Tropfen
      if (this.wait[1] <= 0) {
        this.wait[1] = 0.6 + r() * 2.4;
        const f = 500 + r() * 900;
        this.tone({ freq: f, to: f * 1.9, dur: 0.09, vol: 0.022, send: 1.3 }, true);
      }
      // ferne Eule
      if (this.wait[2] <= 0) {
        this.wait[2] = 14 + r() * 18;
        this.tone({ freq: 392, to: 370, dur: 0.45, vol: 0.02, attack: 0.1, send: 1.5 }, true);
        this.tone({ freq: 330, to: 300, dur: 0.7, vol: 0.02, delay: 0.6, attack: 0.15, send: 1.5 }, true);
      }
    }
  }

  private out(bus: AudioBus, g: GainNode, send: number, ambient = false): void {
    g.connect(ambient ? bus.ambience : bus.out);
    if (send > 0 && !ambient) {
      const s = bus.ctx.createGain();
      s.gain.value = send;
      g.connect(s).connect(bus.reverb);
    }
  }

  tone(o: Tone, ambient = false): void {
    const bus = this.bus();
    if (!bus) return;
    const { ctx } = bus;
    const t = ctx.currentTime + (o.delay ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + o.dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol, t + (o.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g);
    this.out(bus, g, o.send ?? 0, ambient);
    osc.start(t);
    osc.stop(t + o.dur + 0.02);
  }

  noise(o: Noise, ambient = false): void {
    const bus = this.bus();
    if (!bus) return;
    const { ctx } = bus;
    const t = ctx.currentTime + (o.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = bus.noise;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'lowpass';
    f.frequency.setValueAtTime(o.freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(50, o.to ?? o.freq * 0.5), t + o.dur);
    f.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol, t + (o.attack ?? 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f).connect(g);
    this.out(bus, g, o.send ?? 0, ambient);
    src.start(t, Math.random() * 0.5);
    src.stop(t + o.dur + 0.02);
  }

  private gate(key: string, gap: number): boolean {
    const bus = this.bus();
    if (!bus) return false;
    const t = bus.ctx.currentTime;
    if (t - (this.last[key] ?? -1) < gap) return false;
    this.last[key] = t;
    return true;
  }

  // ------------------------------------------------------- Gefahren
  geyser(vol = 1): void {
    if (!this.gate('geyser', 0.12)) return;
    this.noise({ dur: 0.9, vol: 0.34 * vol, freq: 300, to: 2400, q: 0.8, type: 'bandpass', attack: 0.05, send: 0.3 });
    this.tone({ freq: 90, to: 40, dur: 0.6, vol: 0.3 * vol, type: 'sawtooth' });
  }

  sizzle(): void {
    if (!this.gate('sizzle', 0.3)) return;
    this.noise({ dur: 0.35, vol: 0.14, freq: 6000, to: 2500, type: 'highpass' });
  }

  rumble(dur = 2.5): void {
    this.noise({ dur, vol: 0.55, freq: 180, to: 60, attack: 0.4, send: 0.3 });
    this.tone({ freq: 52, to: 30, dur, vol: 0.4, type: 'sawtooth', attack: 0.3 });
  }

  whistle(): void {
    if (!this.gate('whistle', 0.18)) return;
    this.tone({ freq: 1500, to: 380, dur: 1, vol: 0.028, attack: 0.3, send: 0.5 });
  }

  shatter(): void {
    if (!this.gate('shatter', 0.08)) return;
    for (let i = 0; i < 5; i++) {
      const f = 1800 + Math.random() * 2600;
      this.tone({ freq: f, to: f * 0.7, dur: 0.25 + Math.random() * 0.3, vol: 0.05, type: 'triangle', delay: i * 0.025, send: 0.9 });
    }
    this.noise({ dur: 0.3, vol: 0.36, freq: 4200, to: 1400, type: 'highpass', send: 0.4 });
    this.tone({ freq: 160, to: 50, dur: 0.3, vol: 0.3 });
  }

  crackle(): void {
    if (!this.gate('crackle', 0.5)) return;
    this.noise({ dur: 0.12, vol: 0.12, freq: 3400, to: 1200, q: 4, type: 'bandpass' });
  }

  howl(): void {
    this.noise({ dur: 4, vol: 0.2, freq: 280, to: 1100, q: 5, type: 'bandpass', attack: 1.8, send: 0.6 });
    this.tone({ freq: 310, to: 520, dur: 3.2, vol: 0.03, attack: 1.4, send: 1 });
  }

  boing(): void {
    this.tone({ freq: 120, to: 620, dur: 0.28, vol: 0.28, type: 'triangle' });
    this.tone({ freq: 240, to: 1240, dur: 0.34, vol: 0.08, delay: 0.03, send: 0.6 });
    this.noise({ dur: 0.5, vol: 0.16, freq: 500, to: 3200, q: 1, type: 'bandpass', attack: 0.15 });
  }

  puff(): void {
    if (!this.gate('puff', 0.1)) return;
    this.noise({ dur: 0.45, vol: 0.3, freq: 1400, to: 200, attack: 0.01, send: 0.4 });
    this.tone({ freq: 340, to: 90, dur: 0.22, vol: 0.14 });
  }

  splash(): void {
    if (!this.gate('splash', 0.3)) return;
    this.noise({ dur: 0.16, vol: 0.12, freq: 900 + Math.random() * 700, to: 300, q: 1.6, type: 'bandpass', attack: 0.02 });
  }

  mote(step: number): void {
    const scale = [523.25, 587.33, 698.46, 783.99, 880, 1046.5, 1174.66, 1396.9];
    this.tone({ freq: scale[step % scale.length], dur: 0.5, vol: 0.07, send: 1 });
    this.tone({ freq: scale[step % scale.length] * 2, dur: 0.35, vol: 0.02, delay: 0.02, send: 1 });
  }

  bloom(): void {
    [261.6, 392, 523.25, 784].forEach((f, i) => this.tone({ freq: f, dur: 2.6, vol: 0.05, delay: i * 0.16, attack: 0.3, send: 1.4 }));
  }
}
