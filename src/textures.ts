import * as THREE from 'three';

/** Weicher radialer Glow (weiß → transparent). */
export function makeGlowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function phash(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Kachelbares (periodisches) Value-Noise-fbm im Bereich ~0..1. */
function tileFbm(x: number, y: number, period: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = period;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    const xi = Math.floor(fx);
    const yi = Math.floor(fy);
    const xf = fx - xi;
    const yf = fy - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const m = (a: number) => ((a % p) + p) % p;
    const a = phash(m(xi), m(yi), seed + o);
    const b = phash(m(xi + 1), m(yi), seed + o);
    const c = phash(m(xi), m(yi + 1), seed + o);
    const d = phash(m(xi + 1), m(yi + 1), seed + o);
    sum += amp * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
    p *= 2;
  }
  return sum / norm;
}

/**
 * Detailtexturen für das Gelände (kachelbar):
 * R = feines Rauschen, G = Flecken/Steinchen, B = grobe Variation.
 * Dazu eine passende Normal-Map aus R+G.
 */
let terrainDetail: { detail: THREE.DataTexture; normal: THREE.DataTexture } | null = null;

/** Feinstruktur für Boden, Stein und Dunst (einmal berechnet, von allen geteilt). */
export function makeTerrainDetail(): { detail: THREE.DataTexture; normal: THREE.DataTexture } {
  return (terrainDetail ??= buildTerrainDetail());
}

function buildTerrainDetail(): { detail: THREE.DataTexture; normal: THREE.DataTexture } {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 16;
      const v = (y / size) * 16;
      const fine = tileFbm(u, v, 16, 5, 11);
      const blot = tileFbm(u * 0.5 + 3.1, v * 0.5 + 7.7, 8, 3, 29);
      const pebble = Math.pow(Math.max(0, tileFbm(u * 2, v * 2, 32, 2, 47) - 0.55) * 2.6, 1.6);
      const coarse = tileFbm(u * 0.25, v * 0.25, 4, 3, 71);
      const i = y * size + x;
      data[i * 4] = Math.round(Math.min(1, fine) * 255);
      data[i * 4 + 1] = Math.round(Math.min(1, blot * 0.75 + pebble * 0.5) * 255);
      data[i * 4 + 2] = Math.round(coarse * 255);
      data[i * 4 + 3] = 255;
      hgt[i] = fine * 0.7 + pebble * 0.6 + blot * 0.25;
    }
  }
  const nrm = new Uint8Array(size * size * 4);
  const strength = 2.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = hgt[y * size + ((x - 1 + size) % size)];
      const r = hgt[y * size + ((x + 1) % size)];
      const d = hgt[((y - 1 + size) % size) * size + x];
      const u = hgt[((y + 1) % size) * size + x];
      let nx = (l - r) * strength;
      let ny = (d - u) * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * size + x) * 4;
      nrm[i] = Math.round((nx * 0.5 + 0.5) * 255);
      nrm[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nrm[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nrm[i + 3] = 255;
    }
  }
  const mk = (arr: Uint8Array) => {
    const t = new THREE.DataTexture(arr, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { detail: mk(data), normal: mk(nrm) };
}

/** Weicher runder Punkt für Partikel (Points). */
export function makeSoftDotTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
