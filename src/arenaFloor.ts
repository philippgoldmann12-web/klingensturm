import * as THREE from 'three';
import { TAU } from './math';
import { mulberry32 } from './noise';

/**
 * Der Arenaboden als ein einziges gestaltetes Bild: konzentrische Steinplatten,
 * ein Wappen in der Mitte und ein eingelassener Runenkranz. Bewusst ruhig und
 * kühl gehalten – Figuren und Effekte sollen darauf die Stars sein.
 */

const SIZE = 2048;
const NORMAL_SIZE = 1024;

interface Band {
  r0: number;
  r1: number;
  n: number;
  /** Versatz der Fugen in Plattenbreiten */
  off: number;
}

const BANDS: Band[] = [
  { r0: 2.7, r1: 5.2, n: 10, off: 0 },
  { r0: 5.75, r1: 8.7, n: 18, off: 0.5 },
  { r0: 8.7, r1: 11.9, n: 24, off: 0 },
  { r0: 13.5, r1: 15.9, n: 34, off: 0.5 },
  { r0: 15.9, r1: 18.4, n: 40, off: 0 },
];

/** Schmuckringe aus Bronze */
const TRIMS: [number, number, number][] = [
  [5.2, 5.75, 40],
  [11.9, 12.25, 64],
  [13.15, 13.5, 64],
];

const RUNE_R0 = 12.25;
const RUNE_R1 = 13.15;

export interface ArenaTextures {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  glow: THREE.CanvasTexture;
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

function sector(ctx: CanvasRenderingContext2D, c: number, r0: number, r1: number, a0: number, a1: number, gap: number): void {
  const o0 = a0 + gap / r1;
  const o1 = a1 - gap / r1;
  const i0 = a0 + gap / Math.max(r0, 1);
  const i1 = a1 - gap / Math.max(r0, 1);
  ctx.beginPath();
  ctx.arc(c, c, r1 - gap, o0, o1);
  ctx.arc(c, c, r0 + gap, i1, i0, true);
  ctx.closePath();
}

/** Schwert im Ring – dasselbe Zeichen wie auf dem Umhang des Ritters. */
function emblem(ctx: CanvasRenderingContext2D, c: number, px: number): void {
  const s = px * 1.0;
  ctx.save();
  ctx.translate(c, c);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = s * 0.12;
  ctx.beginPath();
  ctx.arc(0, 0, s * 1.55, 0, TAU);
  ctx.stroke();
  // Klinge
  ctx.beginPath();
  ctx.moveTo(0, -s * 2.05);
  ctx.lineTo(s * 0.22, -s * 1.6);
  ctx.lineTo(s * 0.17, s * 0.7);
  ctx.lineTo(-s * 0.17, s * 0.7);
  ctx.lineTo(-s * 0.22, -s * 1.6);
  ctx.closePath();
  ctx.fill();
  // Parierstange, Griff, Knauf
  ctx.lineWidth = s * 0.2;
  ctx.beginPath();
  ctx.moveTo(-s * 0.85, s * 0.6);
  ctx.quadraticCurveTo(0, s * 0.95, s * 0.85, s * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, s * 0.85);
  ctx.lineTo(0, s * 1.65);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, s * 1.9, s * 0.2, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/** Eine zufällige, aber gut lesbare Rune in einem Feld der Höhe h. */
function rune(ctx: CanvasRenderingContext2D, rng: () => number, h: number): void {
  const w = h * 0.34;
  ctx.beginPath();
  ctx.moveTo(0, -h / 2);
  ctx.lineTo(0, h / 2);
  const strokes = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < strokes; i++) {
    const y = -h / 2 + rng() * h * 0.6;
    const side = rng() < 0.5 ? -1 : 1;
    ctx.moveTo(0, y);
    ctx.lineTo(side * w, y + h * (0.12 + rng() * 0.22));
    if (rng() < 0.45) ctx.lineTo(0, y + h * 0.42);
  }
  ctx.stroke();
}

export function makeArenaTextures(radius: number): ArenaTextures {
  const rng = mulberry32(4711);
  const px = SIZE / (radius * 2);
  const c = SIZE / 2;

  const [colorC, col] = canvas(SIZE);
  const [heightC, hgt] = canvas(SIZE);
  const [glowC, glow] = canvas(SIZE / 2);

  col.fillStyle = '#262a38';
  col.fillRect(0, 0, SIZE, SIZE);
  hgt.fillStyle = '#000';
  hgt.fillRect(0, 0, SIZE, SIZE);

  const slab = (path: () => void, light: number, warm: number): void => {
    const r = Math.round(light + 2 + warm * 10);
    const g = Math.round(light + 2 + warm * 4);
    const b = Math.round(light + 11 - warm * 6);
    path();
    col.fillStyle = `rgb(${r},${g},${b})`;
    col.fill();
    // weiche Fase: helle Kante innen
    col.save();
    col.clip();
    path();
    col.lineWidth = px * 0.16;
    col.strokeStyle = 'rgba(190,205,240,0.11)';
    col.stroke();
    col.restore();
  };

  // Platten
  const gap = 0.045 * px;
  for (const band of BANDS) {
    const step = TAU / band.n;
    for (let i = 0; i < band.n; i++) {
      const a0 = (i + band.off) * step;
      const light = 88 + rng() * 20 - (band.r0 > 13 ? 7 : 0);
      const warm = rng() < 0.16 ? 0.6 + rng() * 0.6 : rng() * 0.2;
      const path = () => sector(col, c, band.r0 * px, band.r1 * px, a0, a0 + step, gap);
      slab(path, light, warm);
      sector(hgt, c, band.r0 * px, band.r1 * px, a0, a0 + step, gap);
      const v = Math.round(178 + rng() * 40);
      hgt.fillStyle = `rgb(${v},${v},${v})`;
      hgt.fill();
    }
  }

  // Bronzeringe
  for (const [r0, r1, n] of TRIMS) {
    const step = TAU / n;
    for (let i = 0; i < n; i++) {
      sector(col, c, r0 * px, r1 * px, i * step, (i + 1) * step, gap * 0.6);
      const l = rng() * 14;
      col.fillStyle = `rgb(${Math.round(128 + l)},${Math.round(108 + l)},${Math.round(76 + l * 0.6)})`;
      col.fill();
      sector(hgt, c, r0 * px, r1 * px, i * step, (i + 1) * step, gap * 0.6);
      hgt.fillStyle = '#e6e6e6';
      hgt.fill();
    }
  }

  // Runenkranz: dunkler Grund mit eingeschnittenen Zeichen
  col.beginPath();
  col.arc(c, c, RUNE_R1 * px - gap, 0, TAU);
  col.arc(c, c, RUNE_R0 * px + gap, TAU, 0, true);
  col.fillStyle = '#343a4e';
  col.fill();
  hgt.beginPath();
  hgt.arc(c, c, RUNE_R1 * px - gap, 0, TAU);
  hgt.arc(c, c, RUNE_R0 * px + gap, TAU, 0, true);
  hgt.fillStyle = '#9a9a9a';
  hgt.fill();

  const RUNES = 72;
  const mid = ((RUNE_R0 + RUNE_R1) / 2) * px;
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, SIZE / 2, SIZE / 2);
  for (let i = 0; i < RUNES; i++) {
    const a = (i / RUNES) * TAU;
    const seed = Math.floor(rng() * 1e9);
    const big = i % 9 === 0;
    for (const [ctx, k, style, width] of [
      [col, 1, '#1a1f30', 0.11],
      [hgt, 1, '#303030', 0.11],
      [glow, 0.5, big ? '#ffffff' : '#9a9a9a', 0.075],
    ] as const) {
      ctx.save();
      ctx.scale(k, k);
      ctx.translate(c + Math.cos(a) * mid, c + Math.sin(a) * mid);
      ctx.rotate(a + Math.PI / 2);
      ctx.strokeStyle = style;
      ctx.lineWidth = width * px;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      rune(ctx, mulberry32(seed), px * (big ? 0.68 : 0.5));
      ctx.restore();
    }
  }

  // Mittelstein mit Wappen
  col.beginPath();
  col.arc(c, c, 2.7 * px - gap, 0, TAU);
  col.fillStyle = '#565d72';
  col.fill();
  hgt.beginPath();
  hgt.arc(c, c, 2.7 * px - gap, 0, TAU);
  hgt.fillStyle = '#b4b4b4';
  hgt.fill();
  col.fillStyle = col.strokeStyle = '#9c8250';
  emblem(col, c, px);
  hgt.fillStyle = hgt.strokeStyle = '#f0f0f0';
  emblem(hgt, c, px);
  glow.save();
  glow.scale(0.5, 0.5);
  glow.fillStyle = glow.strokeStyle = '#3a3a3a';
  emblem(glow, c, px);
  glow.restore();

  // Körnung
  for (let i = 0; i < 26000; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * radius * px;
    const x = c + Math.cos(a) * r;
    const y = c + Math.sin(a) * r;
    const d = 1 + rng() * 3.5;
    const light = rng() < 0.45;
    col.fillStyle = light ? `rgba(210,220,255,${0.03 + rng() * 0.06})` : `rgba(8,10,20,${0.05 + rng() * 0.12})`;
    col.fillRect(x, y, d, d);
  }

  // große Flecken: Abnutzung innen, Moos zum Rand hin
  const blot = (x: number, y: number, r: number, color: string): void => {
    const g = col.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
    col.fillStyle = g;
    col.fillRect(x - r, y - r, r * 2, r * 2);
  };
  for (let i = 0; i < 150; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * radius * px;
    blot(c + Math.cos(a) * r, c + Math.sin(a) * r, (0.6 + rng() * 2) * px, rng() < 0.5 ? 'rgba(20,24,44,0.16)' : 'rgba(150,160,200,0.07)');
  }
  for (let i = 0; i < 220; i++) {
    const a = rng() * TAU;
    const r = (12.8 + Math.pow(rng(), 0.6) * (radius - 12.8)) * px;
    blot(c + Math.cos(a) * r, c + Math.sin(a) * r, (0.25 + rng() * 0.9) * px, `rgba(46,104,76,${(0.18 + rng() * 0.3).toFixed(2)})`);
  }

  // feine Risse
  col.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    const a = rng() * TAU;
    const r = (3.2 + Math.sqrt(rng()) * (radius - 4)) * px;
    let x = c + Math.cos(a) * r;
    let y = c + Math.sin(a) * r;
    let dir = rng() * TAU;
    col.strokeStyle = 'rgba(14,17,30,0.42)';
    hgt.strokeStyle = 'rgba(30,30,30,0.7)';
    col.lineWidth = hgt.lineWidth = 2 + rng() * 2;
    col.beginPath();
    hgt.beginPath();
    col.moveTo(x, y);
    hgt.moveTo(x, y);
    const steps = 3 + Math.floor(rng() * 5);
    for (let s = 0; s < steps; s++) {
      dir += (rng() - 0.5) * 1.3;
      x += Math.cos(dir) * px * (0.2 + rng() * 0.3);
      y += Math.sin(dir) * px * (0.2 + rng() * 0.3);
      col.lineTo(x, y);
      hgt.lineTo(x, y);
    }
    col.stroke();
    hgt.stroke();
  }

  // Normal-Map aus dem weichgezeichneten Höhenbild
  const [smoothC, smooth] = canvas(NORMAL_SIZE);
  smooth.filter = 'blur(2.5px)';
  smooth.drawImage(heightC, 0, 0, NORMAL_SIZE, NORMAL_SIZE);
  const src = smooth.getImageData(0, 0, NORMAL_SIZE, NORMAL_SIZE).data;
  const out = smooth.createImageData(NORMAL_SIZE, NORMAL_SIZE);
  const at = (x: number, y: number) => src[((y + NORMAL_SIZE) % NORMAL_SIZE) * NORMAL_SIZE * 4 + ((x + NORMAL_SIZE) % NORMAL_SIZE) * 4];
  for (let y = 0; y < NORMAL_SIZE; y++) {
    for (let x = 0; x < NORMAL_SIZE; x++) {
      const nx = ((at(x - 1, y) - at(x + 1, y)) / 255) * 2.2;
      const ny = ((at(x, y + 1) - at(x, y - 1)) / 255) * 2.2;
      const len = Math.hypot(nx, ny, 1);
      const i = (y * NORMAL_SIZE + x) * 4;
      out.data[i] = Math.round((nx / len) * 127.5 + 127.5);
      out.data[i + 1] = Math.round((ny / len) * 127.5 + 127.5);
      out.data[i + 2] = Math.round((1 / len) * 127.5 + 127.5);
      out.data[i + 3] = 255;
    }
  }
  smooth.filter = 'none';
  smooth.putImageData(out, 0, 0);

  const tex = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { map: tex(colorC, true), normal: tex(smoothC, false), glow: tex(glowC, true) };
}
