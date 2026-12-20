import type { AudioSys } from '../audio';

/** Klänge der Bosse und Elite-Gegner, aus denselben Bausteinen wie der Rest. */

/** Glockenschlag: unharmonische Teiltöne, lange Ausklingzeit */
export function bell(a: AudioSys, strength = 1, pitch = 1): void {
  if (!a.gate('bell', 0.12)) return;
  const f = 98 * pitch;
  [
    [0.5, 0.22, 3.2],
    [1, 0.26, 2.6],
    [1.19, 0.14, 2.0],
    [1.56, 0.09, 1.6],
    [2.0, 0.11, 1.4],
    [2.66, 0.05, 0.9],
    [3.01, 0.04, 0.7],
  ].forEach(([m, v, d]) => a.tone({ freq: f * m * 1.002, to: f * m * 0.996, dur: d * (0.5 + strength * 0.5), vol: v * strength, send: 0.8 }));
  a.noise({ dur: 0.09, vol: 0.3 * strength, freq: 3200, to: 900, q: 1.4, type: 'bandpass' });
  a.tone({ freq: 62 * pitch, to: 40, dur: 0.5, vol: 0.3 * strength });
}

/** Scharren und Schnauben vor dem Sturmlauf */
export function snort(a: AudioSys): void {
  if (!a.gate('snort', 0.3)) return;
  a.noise({ dur: 0.45, vol: 0.34, freq: 500, peak: 1500, to: 220, q: 1.6, type: 'bandpass', attack: 0.05, send: 0.3 });
  a.tone({ freq: 96, to: 58, dur: 0.5, vol: 0.2, type: 'sawtooth', attack: 0.05 });
  for (let i = 0; i < 3; i++) a.noise({ dur: 0.08, vol: 0.14, freq: 1400, to: 300, delay: 0.3 + i * 0.22 });
}

export function gallop(a: AudioSys): void {
  if (!a.gate('gallop', 0.11)) return;
  a.tone({ freq: 74, to: 36, dur: 0.16, vol: 0.34 });
  a.noise({ dur: 0.12, vol: 0.18, freq: 700, to: 120 });
}

/** Stein auf Stein */
export function crash(a: AudioSys): void {
  if (!a.gate('crash', 0.2)) return;
  a.noise({ dur: 1.0, vol: 0.6, freq: 2400, to: 70, q: 0.6, send: 0.5 });
  a.tone({ freq: 90, to: 28, dur: 0.8, vol: 0.55 });
  for (let i = 0; i < 9; i++) a.noise({ dur: 0.07, vol: 0.16, freq: 600 + Math.random() * 2200, q: 2.4, type: 'bandpass', delay: 0.08 + i * 0.055 + Math.random() * 0.03 });
}

export function dizzy(a: AudioSys): void {
  if (!a.gate('dizzy', 0.6)) return;
  [880, 988, 830, 932].forEach((f, i) => a.tone({ freq: f, to: f * 0.94, dur: 0.22, vol: 0.05, type: 'triangle', delay: i * 0.13, send: 0.6 }));
}

/** gläsernes Klirren (Spiegelbilder erscheinen) */
export function mirror(a: AudioSys, up = true): void {
  if (!a.gate('mirror', 0.15)) return;
  [1318, 1760, 2349, 2960, 3520].forEach((f, i) => a.tone({ freq: up ? f : f * 1.2, to: up ? f * 1.04 : f * 0.6, dur: 0.6, vol: 0.045, delay: i * 0.045, send: 0.9 }));
  a.noise({ dur: 0.5, vol: 0.1, freq: 5000, peak: 9000, to: 3000, q: 3, type: 'bandpass', send: 0.6 });
}

export function starCharge(a: AudioSys): void {
  if (!a.gate('starcharge', 0.4)) return;
  [220, 330, 440, 660].forEach((f, i) => a.tone({ freq: f, to: f * 1.5, dur: 1.2, vol: 0.05, type: 'triangle', attack: 0.7, delay: i * 0.05, send: 0.8 }));
}

export function starBeam(a: AudioSys): void {
  if (!a.gate('starbeam', 0.4)) return;
  a.tone({ freq: 110, to: 112, dur: 1.8, vol: 0.13, type: 'sawtooth', attack: 0.05, send: 0.4 });
  a.tone({ freq: 1320, to: 1300, dur: 1.4, vol: 0.035, attack: 0.05, send: 0.8 });
  a.noise({ dur: 0.7, vol: 0.2, freq: 2600, to: 900, q: 2, type: 'bandpass', send: 0.5 });
}

export function starHit(a: AudioSys): void {
  if (!a.gate('starhit', 0.07)) return;
  a.tone({ freq: 1760, to: 440, dur: 0.3, vol: 0.07, send: 0.7 });
  a.noise({ dur: 0.4, vol: 0.28, freq: 1800, to: 100, send: 0.4 });
  a.tone({ freq: 70, to: 30, dur: 0.4, vol: 0.3 });
}

export function clang(a: AudioSys): void {
  if (!a.gate('clang', 0.14)) return;
  [740, 1108, 1760].forEach((f) => a.tone({ freq: f, to: f * 0.98, dur: 0.22, vol: 0.07, type: 'triangle', send: 0.4 }));
  a.noise({ dur: 0.07, vol: 0.24, freq: 3500, q: 1.5, type: 'bandpass' });
}

export function blink(a: AudioSys): void {
  if (!a.gate('blink', 0.12)) return;
  a.noise({ dur: 0.35, vol: 0.2, freq: 300, peak: 3600, to: 200, q: 3, type: 'bandpass', send: 0.6 });
  a.tone({ freq: 660, to: 110, dur: 0.3, vol: 0.08, type: 'triangle', send: 0.5 });
}

export function eliteHorn(a: AudioSys): void {
  if (!a.gate('elitehorn', 1.2)) return;
  [147, 220].forEach((f, i) => a.tone({ freq: f, to: f * 0.99, dur: 0.9, vol: 0.09, type: 'sawtooth', attack: 0.12, delay: i * 0.09, send: 0.8 }));
}
