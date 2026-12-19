interface ToneOpts {
  freq: number;
  to?: number;
  dur: number;
  vol: number;
  type?: OscillatorType;
  delay?: number;
  attack?: number;
  /** Anteil, der in den Hall geht */
  send?: number;
}

interface NoiseOpts {
  dur: number;
  vol: number;
  freq: number;
  /** Zielfrequenz des Filters */
  to?: number;
  /** Zwischenfrequenz (für "Wusch": hoch und wieder runter) */
  peak?: number;
  q?: number;
  type?: BiquadFilterType;
  delay?: number;
  attack?: number;
  send?: number;
}

export type SwingStyle = 'slash' | 'thrust' | 'smash' | 'sweep' | 'dual';

/**
 * Prozedurale Sound-Engine (WebAudio), keine Assets nötig. Treffer bestehen aus
 * mehreren Schichten (Anschlag, Körper, Schnitt), leicht zufällig gestimmt,
 * damit sich nichts abnutzt.
 */
export class AudioSys {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private reverb: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private last: Record<string, number> = {};
  private pickupStep = 0;
  private pickupAt = 0;
  muted = false;

  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 14;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.16;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(comp);

    // Rausch-Buffer
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // Hall: selbst erzeugte Impulsantwort (abklingendes Rauschen)
    const irLen = Math.floor(ctx.sampleRate * 1.5);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.2);
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    this.reverb = ctx.createGain();
    this.reverb.connect(conv).connect(wet).connect(this.master);

    this.buildAmbience();
  }

  private buildAmbience(): void {
    const ctx = this.ctx!;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(this.master!);

    // dunkler Pad
    const pad = ctx.createGain();
    pad.gain.value = 0.028;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    lp.Q.value = 0.7;
    pad.connect(lp).connect(out);
    [55, 82.5, 110].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'triangle' : 'sine';
      o.frequency.value = f;
      o.detune.value = i === 0 ? -6 : i === 1 ? 5 : -3;
      const g = ctx.createGain();
      g.gain.value = i === 2 ? 0.18 : 0.5;
      o.connect(g).connect(pad);
      o.start();
    });

    // Wind
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 420;
      bp.Q.value = 0.6;
      const g = ctx.createGain();
      g.gain.value = 0.012;
      src.connect(bp).connect(g).connect(out);
      src.start();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.008;
      lfo.connect(lfoGain).connect(g.gain);
      lfo.start();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.55, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  // ------------------------------------------------------- Bausteine
  /** Verhindert, dass sich dasselbe Geräusch bei Massentreffern stapelt. */
  private gate(key: string, gap: number): boolean {
    const ctx = this.ctx;
    if (!ctx || this.muted) return false;
    const t = ctx.currentTime;
    if (t - (this.last[key] ?? -1) < gap) return false;
    this.last[key] = t;
    return true;
  }

  private out(g: GainNode, send: number): void {
    g.connect(this.master!);
    if (send > 0 && this.reverb) {
      const s = this.ctx!.createGain();
      s.gain.value = send;
      g.connect(s).connect(this.reverb);
    }
  }

  private tone(o: ToneOpts): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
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
    this.out(g, o.send ?? 0);
    osc.start(t);
    osc.stop(t + o.dur + 0.02);
  }

  private noise(o: NoiseOpts): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t = ctx.currentTime + (o.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'lowpass';
    f.frequency.setValueAtTime(o.freq, t);
    if (o.peak !== undefined) f.frequency.exponentialRampToValueAtTime(o.peak, t + o.dur * 0.42);
    f.frequency.exponentialRampToValueAtTime(Math.max(60, o.to ?? o.freq * 0.35), t + o.dur);
    f.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    const attack = o.attack ?? 0.002;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f).connect(g);
    this.out(g, o.send ?? 0);
    src.start(t, Math.random() * 0.6);
    src.stop(t + o.dur + 0.02);
  }

  private vary(spread = 0.08): number {
    return 1 + (Math.random() - 0.5) * 2 * spread;
  }

  // ------------------------------------------------------- Waffen
  swing(step = 0, finisher = false, style: SwingStyle = 'slash'): void {
    if (!this.gate('swing', 0.045)) return;
    const k = this.vary() * (1 + (step % 3) * 0.11);
    if (style === 'dual') {
      this.noise({ dur: 0.11, vol: 0.2, freq: 1600 * k, peak: 5200 * k, to: 2000, q: 2.2, type: 'bandpass', attack: 0.03 });
      return;
    }
    const low = style === 'smash' ? 0.55 : style === 'sweep' ? 0.75 : style === 'thrust' ? 1.25 : 1;
    const dur = finisher ? 0.34 : style === 'smash' ? 0.3 : 0.2;
    this.noise({ dur, vol: finisher ? 0.42 : 0.27, freq: 500 * low * k, peak: 3300 * low * k, to: 700 * low, q: 1.6, type: 'bandpass', attack: dur * 0.3 });
    this.tone({ freq: 270 * low * k, to: 130 * low, dur: dur * 0.8, vol: 0.05, type: 'triangle', attack: dur * 0.25 });
    if (finisher) this.tone({ freq: 130 * k, to: 62, dur: 0.3, vol: 0.14, type: 'sawtooth', send: 0.25 });
  }

  heavySwing(): void {
    this.noise({ dur: 0.45, vol: 0.34, freq: 320, peak: 2600, to: 500, q: 1.2, type: 'bandpass', attack: 0.14, send: 0.2 });
    this.tone({ freq: 90, to: 180, dur: 0.25, vol: 0.12, type: 'sawtooth', attack: 0.12 });
  }

  swordHit(heavy = false, kind: 'slash' | 'blunt' | 'pierce' = 'slash'): void {
    if (!this.gate(heavy ? 'hitH' : 'hit', 0.04)) return;
    const k = this.vary(0.1);
    // Anschlag
    this.noise({ dur: 0.03, vol: 0.42, freq: 5200 * k, to: 3000, type: 'highpass' });
    // Körper (der Wumms)
    this.tone({ freq: (heavy ? 130 : 185) * k, to: heavy ? 30 : 48, dur: heavy ? 0.3 : 0.14, vol: heavy ? 0.6 : 0.42, send: heavy ? 0.2 : 0 });
    this.noise({ dur: heavy ? 0.2 : 0.1, vol: heavy ? 0.42 : 0.28, freq: 1300 * k, to: 180, q: 0.8 });
    if (kind === 'slash') {
      this.noise({ dur: 0.12, vol: 0.2, freq: 6500 * k, to: 2200, q: 3, type: 'bandpass', send: 0.15 });
    } else if (kind === 'blunt') {
      this.tone({ freq: 96 * k, to: 40, dur: 0.16, vol: 0.16, type: 'square' });
      this.noise({ dur: 0.09, vol: 0.22, freq: 2400, to: 500, q: 1.5, type: 'bandpass', delay: 0.012 });
    } else {
      this.tone({ freq: 1200 * k, to: 280, dur: 0.07, vol: 0.14, type: 'triangle' });
    }
  }

  crit(): void {
    if (!this.gate('crit', 0.09)) return;
    const k = this.vary(0.03);
    this.tone({ freq: 1760 * k, to: 1720, dur: 0.22, vol: 0.09, type: 'triangle', send: 0.6 });
    this.tone({ freq: 2637 * k, to: 2600, dur: 0.16, vol: 0.05, send: 0.6 });
  }

  charged(): void {
    this.tone({ freq: 620, to: 1240, dur: 0.16, vol: 0.09, type: 'triangle', send: 0.4 });
    this.tone({ freq: 1860, dur: 0.34, vol: 0.06, delay: 0.1, send: 0.7 });
  }

  bowDraw(): void {
    this.tone({ freq: 190, to: 330, dur: 0.34, vol: 0.035, type: 'triangle', attack: 0.1 });
    this.noise({ dur: 0.3, vol: 0.03, freq: 900, to: 1800, q: 5, type: 'bandpass', attack: 0.12 });
  }

  bowShoot(charged = false): void {
    if (!this.gate('shoot', 0.05)) return;
    const k = this.vary();
    this.noise({ dur: 0.05, vol: 0.2, freq: 4200, to: 1800, type: 'highpass' });
    this.tone({ freq: (charged ? 320 : 400) * k, to: charged ? 80 : 190, dur: charged ? 0.24 : 0.13, vol: charged ? 0.2 : 0.11, type: 'triangle' });
    this.noise({ dur: charged ? 0.34 : 0.16, vol: charged ? 0.24 : 0.11, freq: 3600 * k, to: 700, q: 1.8, type: 'bandpass', send: charged ? 0.3 : 0 });
  }

  arrowHit(big = false): void {
    if (!this.gate('arrow', 0.045)) return;
    const k = this.vary(0.12);
    this.noise({ dur: 0.04, vol: 0.28, freq: 3800, type: 'highpass' });
    this.tone({ freq: 230 * k, to: 60, dur: big ? 0.2 : 0.09, vol: big ? 0.4 : 0.24 });
    this.noise({ dur: big ? 0.16 : 0.08, vol: 0.17, freq: 1900 * k, to: 400, q: 1.4, type: 'bandpass' });
  }

  // ------------------------------------------------------- Gegner & Spieler
  hurt(): void {
    this.tone({ freq: 190, to: 62, dur: 0.3, vol: 0.2, type: 'sawtooth' });
    this.tone({ freq: 90, to: 32, dur: 0.28, vol: 0.4 });
    this.noise({ dur: 0.22, vol: 0.28, freq: 900, to: 150, q: 0.7 });
  }

  enemyDie(big = false): void {
    if (!this.gate('die', 0.055)) return;
    const k = this.vary(0.16);
    this.noise({ dur: big ? 0.36 : 0.2, vol: big ? 0.34 : 0.2, freq: 1500 * k, to: 110, q: 4, send: 0.25 });
    this.tone({ freq: (big ? 150 : 270) * k, to: big ? 36 : 70, dur: big ? 0.45 : 0.24, vol: 0.09, type: 'sawtooth', send: 0.3 });
  }

  thud(strength: number): void {
    if (!this.gate('thud', 0.06)) return;
    const s = Math.max(0.2, Math.min(1.2, strength));
    this.tone({ freq: 108 * this.vary(), to: 34, dur: 0.2, vol: 0.34 * s });
    this.noise({ dur: 0.16, vol: 0.2 * s, freq: 520, to: 90 });
  }

  warn(): void {
    if (!this.gate('warn', 0.25)) return;
    this.tone({ freq: 233, to: 220, dur: 0.16, vol: 0.09, type: 'square', send: 0.3 });
    this.tone({ freq: 311, to: 294, dur: 0.24, vol: 0.09, type: 'square', delay: 0.13, send: 0.4 });
  }

  explosion(size: number): void {
    if (!this.gate('boom', 0.07)) return;
    const s = Math.max(0.3, Math.min(1.5, size));
    this.noise({ dur: 0.05, vol: 0.34 * s, freq: 3200, type: 'highpass' });
    this.noise({ dur: 0.35 + s * 0.45, vol: 0.45 * s, freq: 1700, to: 70, q: 0.6, send: 0.45 });
    this.tone({ freq: 105, to: 26, dur: 0.3 + s * 0.4, vol: 0.5 * s });
  }

  frost(): void {
    this.noise({ dur: 0.55, vol: 0.2, freq: 7000, to: 2400, q: 1.2, type: 'highpass', send: 0.6 });
    [2093, 2637, 3136].forEach((f, i) => this.tone({ freq: f * this.vary(0.02), dur: 0.5, vol: 0.045, delay: i * 0.035, send: 0.8 }));
  }

  thunder(): void {
    this.noise({ dur: 0.09, vol: 0.5, freq: 5000, to: 2500, type: 'highpass' });
    this.noise({ dur: 0.9, vol: 0.46, freq: 2600, to: 90, q: 0.5, send: 0.6, delay: 0.02 });
    this.tone({ freq: 70, to: 30, dur: 0.6, vol: 0.34 });
  }

  perfectDodge(): void {
    this.noise({ dur: 0.5, vol: 0.2, freq: 600, to: 7000, q: 2.5, type: 'bandpass', attack: 0.3, send: 0.6 });
    this.tone({ freq: 880, to: 1760, dur: 0.3, vol: 0.09, type: 'triangle', send: 0.7 });
    this.tone({ freq: 1318, dur: 0.55, vol: 0.07, delay: 0.1, send: 0.8 });
    this.tone({ freq: 66, to: 40, dur: 0.7, vol: 0.22, attack: 0.08 });
  }

  dash(): void {
    this.noise({ dur: 0.24, vol: 0.24, freq: 500, peak: 2600, to: 400, q: 0.9, type: 'bandpass', attack: 0.05 });
    this.tone({ freq: 300, to: 120, dur: 0.18, vol: 0.05 });
  }

  pickup(): void {
    const ctx = this.ctx;
    if (!ctx || !this.gate('pickup', 0.035)) return;
    // Tonleiter: schnelles Einsammeln klettert hörbar nach oben
    this.pickupStep = ctx.currentTime - this.pickupAt < 0.6 ? Math.min(14, this.pickupStep + 1) : 0;
    this.pickupAt = ctx.currentTime;
    const f = 760 * Math.pow(2, this.pickupStep / 12);
    this.tone({ freq: f, to: f * 1.5, dur: 0.1, vol: 0.055 });
  }

  heal(): void {
    this.tone({ freq: 440, to: 660, dur: 0.18, vol: 0.07, send: 0.4 });
    this.tone({ freq: 660, to: 990, dur: 0.22, vol: 0.05, delay: 0.06, send: 0.4 });
  }

  levelUp(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => this.tone({ freq: f, to: f * 1.01, dur: 0.5, vol: 0.09, type: 'triangle', delay: i * 0.09, send: 0.5 }));
    this.tone({ freq: 130.8, to: 261.6, dur: 0.9, vol: 0.06 });
  }

  waveStart(): void {
    this.tone({ freq: 98, to: 82, dur: 0.8, vol: 0.11, type: 'sawtooth', attack: 0.05, send: 0.6 });
    this.tone({ freq: 196, dur: 0.6, vol: 0.06, type: 'triangle', send: 0.6 });
    this.noise({ dur: 0.6, vol: 0.12, freq: 400, q: 0.6 });
  }

  bossSpawn(): void {
    if (!this.gate('boss', 0.5)) return;
    this.tone({ freq: 55, to: 41, dur: 1.8, vol: 0.2, type: 'sawtooth', attack: 0.08, send: 0.7 });
    this.tone({ freq: 82, to: 55, dur: 1.5, vol: 0.08, type: 'square', attack: 0.1, send: 0.5 });
    this.noise({ dur: 1.5, vol: 0.2, freq: 320, to: 70, q: 0.5, attack: 0.2, send: 0.5 });
  }

  bossSlam(): void {
    if (!this.gate('slam', 0.09)) return;
    this.tone({ freq: 82, to: 28, dur: 0.6, vol: 0.55, send: 0.2 });
    this.tone({ freq: 70, to: 35, dur: 0.4, vol: 0.14, type: 'sawtooth' });
    this.noise({ dur: 0.45, vol: 0.34, freq: 520, to: 70, q: 0.7, send: 0.3 });
  }

  enemySwing(): void {
    if (!this.gate('eswing', 0.07)) return;
    this.noise({ dur: 0.18, vol: 0.13, freq: 500, peak: 1600, to: 400, q: 1.4, type: 'bandpass', attack: 0.04 });
    this.tone({ freq: 160, to: 70, dur: 0.16, vol: 0.06, type: 'sawtooth' });
  }

  /** Auswahl der Schwierigkeit – jede Stufe klingt anders */
  difficulty(id: string): void {
    if (id === 'baby') {
      // Babygeschrei "wääh" + Rassel
      this.tone({ freq: 560, to: 880, dur: 0.22, vol: 0.07, type: 'triangle', attack: 0.03 });
      this.tone({ freq: 880, to: 470, dur: 0.5, vol: 0.07, type: 'triangle', delay: 0.2, attack: 0.02, send: 0.3 });
      this.tone({ freq: 1120, to: 940, dur: 0.45, vol: 0.025, type: 'sine', delay: 0.2, send: 0.3 });
      for (let i = 0; i < 4; i++) this.noise({ dur: 0.04, vol: 0.09, freq: 5200, q: 3, type: 'bandpass', delay: 0.75 + i * 0.07 });
    } else if (id === 'breadstick') {
      // Knuspern
      for (let i = 0; i < 6; i++) {
        this.noise({ dur: 0.035 + Math.random() * 0.03, vol: 0.2, freq: 1800 + Math.random() * 2200, q: 1.4, type: 'bandpass', delay: i * 0.045 + Math.random() * 0.02 });
      }
      this.tone({ freq: 180, to: 90, dur: 0.12, vol: 0.12, type: 'triangle' });
    } else if (id === 'normal') {
      // Klinge wird gezogen
      this.noise({ dur: 0.32, vol: 0.14, freq: 2500, peak: 7000, to: 4000, q: 2, type: 'bandpass', attack: 0.12 });
      [1318.5, 1975.5].forEach((f, i) => this.tone({ freq: f, to: f * 0.995, dur: 0.9, vol: 0.05, delay: 0.26 + i * 0.01, send: 0.7 }));
    } else if (id === 'wolfram') {
      // schweres Metall schlägt auf: unharmonische Teiltöne + Wumms
      this.tone({ freq: 70, to: 34, dur: 0.5, vol: 0.45, delay: 0.24 });
      this.noise({ dur: 0.3, vol: 0.3, freq: 1800, to: 200, q: 0.7, delay: 0.24 });
      [196, 517, 1043, 1688, 2493].forEach((f, i) =>
        this.tone({ freq: f, to: f * 0.992, dur: 1.6 - i * 0.2, vol: 0.07 - i * 0.008, type: i === 0 ? 'triangle' : 'sine', delay: 0.24, send: 0.8 }),
      );
    } else if (id === 'atomic') {
      // Sirene, Stille, Kernschmelze
      this.tone({ freq: 420, to: 980, dur: 0.24, vol: 0.06, type: 'sawtooth', attack: 0.05 });
      this.noise({ dur: 0.06, vol: 0.55, freq: 6000, type: 'highpass', delay: 0.05 });
      this.noise({ dur: 2.2, vol: 0.7, freq: 2600, to: 40, q: 0.4, delay: 0.05, send: 0.9 });
      this.tone({ freq: 95, to: 18, dur: 2, vol: 0.85, delay: 0.05 });
      this.tone({ freq: 48, to: 20, dur: 2.4, vol: 0.55, type: 'triangle', delay: 0.05 });
      this.tone({ freq: 160, to: 40, dur: 0.9, vol: 0.2, type: 'sawtooth', delay: 0.05, send: 0.6 });
    }
  }

  uiClick(): void {
    this.tone({ freq: 520, to: 700, dur: 0.06, vol: 0.05 });
  }

  // ------------------------------------------------- Superattacken
  /** Aufgeladen: helles, aufsteigendes Signal */
  superReady(): void {
    [659.25, 830.6, 987.8, 1318.5].forEach((f, i) => this.tone({ freq: f, dur: 0.6, vol: 0.075, type: 'triangle', delay: i * 0.07, send: 0.7 }));
    this.tone({ freq: 164.8, to: 329.6, dur: 0.9, vol: 0.08, type: 'sawtooth', attack: 0.2, send: 0.5 });
    this.noise({ dur: 0.7, vol: 0.12, freq: 1200, peak: 7000, to: 3000, q: 2, type: 'bandpass', attack: 0.4, send: 0.6 });
  }

  /** Auslösen: Sog nach oben, Machtakkord, Tiefbass-Einschlag + Farbe der Attacke */
  superActivate(kind: string): void {
    this.noise({ dur: 0.62, vol: 0.32, freq: 250, peak: 6500, to: 5000, q: 1.4, type: 'bandpass', attack: 0.5, send: 0.4 });
    this.tone({ freq: 40, to: 160, dur: 0.6, vol: 0.18, type: 'sawtooth', attack: 0.45 });
    // Machtakkord (Quinte + Oktave, leicht verstimmt)
    [110, 164.8, 220, 329.6].forEach((f, i) => {
      this.tone({ freq: f * 0.995, dur: 1.6, vol: 0.06, type: 'sawtooth', delay: 0.55, attack: 0.02, send: 0.8 });
      this.tone({ freq: f * 1.006, dur: 1.4, vol: 0.05, type: i % 2 ? 'square' : 'sawtooth', delay: 0.56, attack: 0.02, send: 0.8 });
    });
    this.tone({ freq: 62, to: 24, dur: 1.2, vol: 0.6, delay: 0.55 });
    this.noise({ dur: 1.1, vol: 0.42, freq: 2200, to: 60, q: 0.5, delay: 0.55, send: 0.6 });
    if (kind === 'thunder') this.thunder();
    else if (kind === 'frost') this.frost();
    else if (kind === 'blades') {
      [2637, 3520, 4186].forEach((f, i) => this.tone({ freq: f, to: f * 0.98, dur: 1.2, vol: 0.05, delay: 0.05 + i * 0.02, send: 0.9 }));
    } else if (kind === 'void') {
      this.tone({ freq: 220, to: 30, dur: 1.4, vol: 0.16, type: 'sine', delay: 0.4, send: 0.7 });
    } else if (kind === 'sunlance') {
      this.tone({ freq: 220, to: 1760, dur: 0.7, vol: 0.07, type: 'triangle', attack: 0.5, send: 0.6 });
    } else {
      this.noise({ dur: 1.4, vol: 0.18, freq: 300, to: 80, q: 0.4, attack: 0.3, send: 0.5 });
    }
  }

  /** Gewaltiger Einschlag */
  superImpact(size: number): void {
    const s = Math.max(0.6, Math.min(1.6, size / 7));
    this.noise({ dur: 0.08, vol: 0.5 * s, freq: 4500, type: 'highpass' });
    this.noise({ dur: 1.6 * s, vol: 0.62 * s, freq: 2400, to: 40, q: 0.4, send: 0.8 });
    this.tone({ freq: 90, to: 20, dur: 1.4 * s, vol: 0.75 * s });
    this.tone({ freq: 45, to: 22, dur: 1.8 * s, vol: 0.5 * s, type: 'triangle' });
    this.tone({ freq: 130, to: 40, dur: 0.6, vol: 0.18, type: 'sawtooth', send: 0.5 });
  }

  /** Tausend Klingen: das helle "Schling" beim Entladen */
  bladeRelease(): void {
    for (let i = 0; i < 6; i++) {
      this.noise({ dur: 0.18, vol: 0.22, freq: 3000, peak: 9000, to: 4000, q: 3, type: 'bandpass', delay: i * 0.03, attack: 0.02 });
    }
    [1760, 2349, 3136].forEach((f, i) => this.tone({ freq: f, to: f * 0.97, dur: 1.1, vol: 0.06, delay: i * 0.04, send: 0.9 }));
  }

  shatter(): void {
    for (let i = 0; i < 8; i++) {
      this.tone({ freq: 2200 + Math.random() * 3200, to: 1500, dur: 0.25 + Math.random() * 0.3, vol: 0.05, delay: i * 0.025, send: 0.7 });
    }
    this.noise({ dur: 0.7, vol: 0.32, freq: 8000, to: 1600, q: 0.8, type: 'highpass', send: 0.6 });
  }

  beamTick(): void {
    if (!this.gate('beam', 0.09)) return;
    this.noise({ dur: 0.16, vol: 0.16, freq: 700, peak: 1400, to: 500, q: 1.2, type: 'bandpass' });
    this.tone({ freq: 110 * this.vary(0.03), dur: 0.15, vol: 0.12, type: 'sawtooth' });
  }

  voidPulse(): void {
    if (!this.gate('void', 0.2)) return;
    this.tone({ freq: 55, to: 38, dur: 0.3, vol: 0.28 });
    this.noise({ dur: 0.3, vol: 0.12, freq: 300, to: 90, q: 2, type: 'bandpass', send: 0.5 });
  }
}
