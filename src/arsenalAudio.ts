import type { ToneOpts, NoiseOpts } from './audio';

export type Motif = 'claws' | 'fan' | 'trident' | 'undertow' | 'bell' | 'gong' | 'drill' | 'mark' | 'fracture'
  | 'briar' | 'root' | 'horn' | 'harp' | 'herd' | 'hoof' | 'kraken' | 'lash' | 'lotus' | 'petal';

export function playMotif(id: Motif, step: number, tone: (o: ToneOpts) => void, noise: (o: NoiseOpts) => void): void {
  const chime = (freq: number, vol: number, dur: number, delay = 0) => {
    tone({ freq, dur, vol, delay, send: 0.6 });
    tone({ freq: freq * 2.007, dur: dur * 0.62, vol: vol * 0.38, delay, send: 0.5 });
  };
  switch (id) {
    case 'bell':
    case 'gong': {
      const big = id === 'gong';
      const f = big ? [220, 165, 110][step] : 440 * (1 + step * 0.25);
      chime(f, big ? 0.25 : 0.07, big ? 1.85 : 0.52);
      chime(f * 2.71, 0.052, big ? 1.1 : 0.36);
      if (big) tone({ freq: 145, to: 38, dur: 0.45, vol: 0.41 });
      break;
    }
    case 'claws':
      for (let i = 0; i < 3; i++) noise({ freq: 5300, to: 850, dur: 0.11, vol: 0.09, q: 4, type: 'bandpass', delay: 0.024 * i });
      if (step === 4) tone({ freq: 215, to: 43, dur: 0.32, vol: 0.35, type: 'triangle' });
      break;
    case 'fan':
      noise({ freq: 500, peak: 7000, to: 220, dur: step === 4 ? 0.64 : 0.23, vol: 0.16, attack: 0.06, send: 0.36 });
      for (let i = 0; i < 4; i++) tone({ freq: 740 + 310 * i, to: 480, dur: 0.06, vol: 0.048, delay: i * 0.021 });
      break;
    case 'undertow':
    case 'kraken':
      noise({ freq: 90, peak: 1800, to: 180, q: 2, dur: 0.8, attack: 0.27, vol: 0.23, send: 0.6 });
      tone({ freq: 70, to: 320, dur: 0.46, vol: 0.16, attack: 0.24, type: 'triangle' });
      if (id === 'kraken') for (const freq of [87, 90, 130]) tone({ freq, to: 29, dur: 2.4, vol: 0.115, type: 'sawtooth', attack: 0.44, send: 0.74 });
      break;
    case 'trident':
    case 'briar':
    case 'root':
      for (let i = 0; i < 4; i++) {
        const freq = (id === 'trident' ? 510 : id === 'root' ? 90 : 230) + 50 * i;
        tone({ freq, to: freq * 2, dur: 0.14, delay: i * 0.036, vol: 0.065, send: 0.44 });
      }
      if (id === 'root') noise({ freq: 3600, to: 210, dur: 0.32, vol: 0.24, q: 1.6 });
      break;
    case 'horn':
    case 'lash':
      tone({ freq: 168, to: 28, dur: 0.4, vol: 0.44 });
      noise({ freq: 5200, to: 70, dur: 0.53, vol: 0.38, q: 0.4, send: 0.54 });
      if (id === 'lash') noise({ freq: 440, peak: 4200, dur: 0.58, attack: 0.16, vol: 0.23, send: 0.72 });
      break;
    case 'drill':
      tone({ freq: 630, to: 80, type: 'sawtooth', dur: 0.1, vol: 0.057 });
      noise({ freq: 2900, to: 420, dur: 0.13, vol: 0.1, q: 4, type: 'bandpass' });
      break;
    case 'mark':
      chime(step === 1 ? 660 : 880, 0.075, 0.19);
      break;
    case 'fracture':
      chime(1320, 0.1, 0.55);
      tone({ freq: 620, to: 41, vol: 0.21, type: 'triangle', dur: 0.38 });
      break;
    case 'harp':
    case 'lotus':
    case 'petal': {
      const notes = [440, 554.37, 659.25, 880, 1108.73];
      if (id === 'petal') chime(notes[step % 5], 0.18, 1.1);
      else notes.slice(0, id === 'lotus' || step ? 5 : 3).forEach((f, i) => chime(f, 0.113, id === 'lotus' ? 2.8 : 0.85, i * (id === 'lotus' ? 0.12 : 0.034)));
      break;
    }
    case 'herd':
      for (const freq of [110, 165, 220]) tone({ freq: freq * 0.91, to: freq, dur: 2.1, attack: 0.29, type: 'sawtooth', vol: 0.09, send: 0.65 });
      break;
    case 'hoof':
      for (const delay of [0, 0.083]) {
        tone({ freq: 141, to: 40, vol: 0.23, dur: 0.19, delay });
        noise({ freq: 860, to: 180, vol: 0.19, dur: 0.13, delay });
      }
  }
}
