import type { WorldId } from '../worlds/defs';

const minor = [0,2,3,5,7,8,10];
const worlds = {
  zwielicht: { key: 38, scale: minor, bpm: 104, lead: [1,.48,.32,.12,.09], drum: 82 },
  glut: { key: 40, scale: [0,1,3,5,7,8,10], bpm: 122, lead: [.72,.82,.58,.34,.18], drum: 74 },
  frost: { key: 45, scale: [0,2,3,5,7,9,10], bpm: 94, lead: [1,.08,.27,.04,.02,.08], drum: 108 },
  moor: { key: 41, scale: minor, bpm: 88, lead: [.85,.09,.58,.05,.31], drum: 67 },
};

// Diatonische Stufen ab 0. Enge Umkehrungen halten gemeinsame Stimmen liegen.
const chords = [[0,2,4],[1,3,5],[-1,2,4],[0,3,5],[-1,1,4],[0,2,5],[-1,1,3]];
const harmony = [
  [0,5,2,6,0,3,5,4], [2,6,3,0,5,2,6,0], [3,3,0,0,5,6,4,4], [0,0,5,4,0,3,1,4],
];
const form = [0,0,1,2,0,1,1,2,1,0];
// Achtelposition, Stufe, Länge in Achteln. Die Quinte eröffnet den Ruf.
const themes: number[][][][] = [
  [[[0,0,3],[3,4,1],[4,7,4]], [[0,5,5],[6,4,2]], [[0,4,3],[3,2,1],[4,6,3]], [[0,3,6]],
   [[0,0,3],[3,4,1],[4,7,3]], [[0,8,2],[2,7,2],[4,5,4]], [[0,2,6]], [[0,1,5],[6,-1,2]]],
  [[[0,9,5],[6,7,2]], [[0,6,3],[4,8,3]], [[0,7,4],[4,5,3]], [[0,4,6]],
   [[0,5,3],[3,4,1],[4,2,4]], [[0,4,6]], [[0,3,3],[4,1,3]], [[0,0,7]]],
  [[], [[0,5,7]], [[0,4,7]], [], [[0,2,7]], [[0,3,7]], [[0,1,7]], []],
  [[[0,0,2],[3,0,1],[4,4,2],[6,7,2]], [[0,6,2],[2,7,5]], [[0,5,3],[3,2,1],[4,5,3]], [[0,4,6]],
   [[0,7,2],[3,7,1],[4,9,2],[6,7,2]], [[0,8,2],[2,7,2],[4,5,3]], [[0,3,3],[4,1,3]], [[0,-1,4],[4,1,3]]],
];
const bows = [[0,2,1,2,0,1,2,1], [0,1,2,0,2,1,0,2], [2,1,0,1,2,0,1,0]];
export type Scene = 'menu' | 'fight' | 'rest' | 'boss' | 'dead';

export class Music {
  private next = 0;
  private bar = -1;
  private step = 0;
  private fightBar = 0;
  private scene: Scene = 'menu';
  private energy = 0;
  private dim = false;
  private readonly filter: BiquadFilterNode;
  private readonly focus: GainNode;
  private readonly volume: GainNode;
  private readonly waves: PeriodicWave[];
  private readonly sounds: typeof worlds[WorldId];

  constructor(private ctx: BaseAudioContext, out: AudioNode, hall: AudioNode, private noise: AudioBuffer, world: WorldId, level: number) {
    this.sounds = worlds[world];
    const wave = (p: number[]) => ctx.createPeriodicWave(new Float32Array(p.length + 1), new Float32Array([0, ...p]));
    this.waves = [wave([1,.36,.17]), wave([1,.47,.39,.2,.14,.09,.05]), wave([1,.26,.07,.16,.08]), wave(this.sounds.lead)];
    this.filter = ctx.createBiquadFilter();
    this.filter.frequency.value = 3400;
    this.filter.Q.value = -.5;
    this.volume = ctx.createGain();
    this.volume.gain.value = level;
    this.focus = ctx.createGain();
    this.filter.connect(this.focus).connect(this.volume).connect(out);
    const send = ctx.createGain();
    send.gain.value = .36;
    this.volume.connect(send).connect(hall);
  }

  setLevel(level: number) {
    this.volume.gain.setTargetAtTime(level, this.ctx.currentTime, .035);
  }

  private envelope(src: AudioScheduledSourceNode, t: number, len: number, attack: number, level: number, via?: BiquadFilterNode) {
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + attack);
    if (attack > .03 && attack < len * .56) amp.gain.linearRampToValueAtTime(level * .6, t + len * .56);
    amp.gain.exponentialRampToValueAtTime(.00001, t + len);
    amp.gain.linearRampToValueAtTime(0, t + len + .01);
    if (via) src.connect(via).connect(amp);
    else src.connect(amp);
    amp.connect(this.filter);
    src.onended = () => { src.disconnect(); via?.disconnect(); amp.disconnect(); };
    src.start(t);
    src.stop(t + len + .012);
  }

  private note(t: number, degree: number, voice: number, len: number, gain: number, cents = 0) {
    if (gain < .001) return;
    const { key, scale } = this.sounds;
    const midi = key + 12 * Math.floor(degree / 7) + scale[(degree % 7 + 7) % 7];
    const osc = this.ctx.createOscillator();
    osc.setPeriodicWave(this.waves[voice]);
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    osc.detune.value = cents;
    this.envelope(osc, t, len, Math.min(len * .4, [.065,.018,.54,.095][voice]), gain);
  }

  private rush(t: number, len: number, level: number, rise = false) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(rise ? 330 : 2450, t);
    bp.frequency.exponentialRampToValueAtTime(rise ? 2800 : 930, t + len);
    this.envelope(src, t, len, rise ? len * .8 : .006, level, bp);
  }

  private strike(t: number, level: number, high: boolean) {
    const osc = this.ctx.createOscillator();
    const f = this.sounds.drum * (high ? 1.55 : 1);
    osc.frequency.setValueAtTime(f * 2.4, t);
    osc.frequency.exponentialRampToValueAtTime(f, t + .082);
    this.envelope(osc, t, .85, .007, level);
    this.rush(t, .21, level * .42);
  }

  accent(preview = false) {
    const t = this.ctx.currentTime + .015;
    if (!preview) this.rush(t, .82, .12, true);
    for (const [i, d] of [7,11,14].entries()) this.note(t + i * (preview ? .14 : .31), d, 3, 1, .056);
  }

  // Nur die Vorschauzeit hängt vom Bild ab. Die Audiouhr bestimmt alle Einsätze.
  update(scene: Scene, intensity: number, dim: boolean) {
    const now = this.ctx.currentTime;
    if (dim !== this.dim) {
      this.dim = dim;
      this.focus.gain.setTargetAtTime(dim ? .43 : 1, now, .11);
      this.filter.frequency.setTargetAtTime(dim ? 480 : 3400, now, .11);
    }
    if (this.next < now + .005) this.next = now + .025;
    while (this.next < now + .22) {
      if (!this.step) {
        // Nach einer Wellenpause die Partitur fortsetzen, auch bei kurzen Wellen.
        if (scene === 'menu' || scene === 'dead') this.fightBar = 0;
        if (scene === 'fight') this.bar = this.fightBar++;
        else this.bar = this.scene === scene ? this.bar + 1 : 0;
        this.scene = scene;
        const target = scene === 'boss' ? 1 : scene === 'fight' ? intensity : 0;
        this.energy += (target - this.energy) * .68;
      }
      const beat = 30 / this.sounds.bpm * (this.scene === 'menu' || this.scene === 'rest' ? 1.32 : this.scene === 'boss' ? .85 : 1);
      this.play(this.next, beat);
      this.step = (this.step + 1) % 8;
      this.next += beat;
    }
  }

  private play(t: number, u: number) {
    const { step: s, bar, scene, energy: e } = this;
    if (scene === 'dead') {
      if (!bar && !s) for (const d of [0,7,9,11]) this.note(t, d, 2, 6, .05);
      return;
    }
    const boss = scene === 'boss';
    const calm = scene === 'menu' || scene === 'rest';
    const phrase = Math.floor(bar / 8);
    const section = boss ? (phrase % 4 === 3 ? 2 : 3) : form[phrase % form.length];
    const b = bar % 8;
    const root = harmony[section][b];
    const chord = chords[root];
    const power = calm ? .51 : .8 + .35 * e;
    if (!s) {
      this.note(t, root, 0, u * 11, power * .078);
      for (const d of chord) {
        this.note(t, d + 7, 2, u * 13, power * .034, -5);
        this.note(t, d + 7, 2, u * 12, power * .024, 5);
      }
    }
    if (!calm) {
      const pattern = bows[(phrase + Math.floor(bar / 4)) % bows.length];
      const bow = s % 2 ? Math.max(0, e - .25) : .33 + e * .55;
      this.note(t, chord[pattern[s]] + 7, 1, u * 1.9, bow * (s % 3 ? .057 : .085));
      if (!s || (s === 3 && e > .35) || (s === 6 && e > .55) || (boss && s === 5)) {
        this.strike(t, (.041 + .12 * e) * (s ? .72 : 1), s === 3 || s === 5);
      }
      if (s % 2 && e > .42) this.rush(t, .23, .085 * (e - .42));
      if (b === 7 && s === 6 && e > .55) this.rush(t, u * 2, .064, true);
    }
    if (scene === 'rest' || (phrase % 3 === 1 && b < 4 && !boss)) return;
    for (const [at, d, length] of themes[section][b]) {
      if (at !== s) continue;
      this.note(t, d + (phrase % 5 === 2 ? 7 : 14), 3, u * (length + 1.8), .069 * power);
      if (e > .65) this.note(t, chord[1] + 7, 1, u * length, .03 * e);
    }
  }
}
