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
export function makeTerrainDetail(): { detail: THREE.DataTexture; normal: THREE.DataTexture } {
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

/** Pflastersteine (Voronoi) für den Arena-Boden: Farbe + Normal-Map, kachelbar. */
export function makeStoneTextures(): { map: THREE.DataTexture; normal: THREE.DataTexture; rough: THREE.DataTexture } {
  const size = 512;
  const cells = 11;
  const pts: { x: number; y: number; shade: number; tint: number }[] = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      pts.push({
        x: (i + 0.15 + phash(i, j, 3) * 0.7) / cells,
        y: (j + 0.15 + phash(i, j, 5) * 0.7) / cells,
        shade: 0.72 + phash(i, j, 7) * 0.4,
        tint: phash(i, j, 9),
      });
    }
  }
  const col = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const hgt = new Float32Array(size * size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const v = py / size;
      const ci = Math.floor(u * cells);
      const cj = Math.floor(v * cells);
      let d1 = 9;
      let d2 = 9;
      let best = 0;
      for (let oj = -1; oj <= 1; oj++) {
        for (let oi = -1; oi <= 1; oi++) {
          const ii = (ci + oi + cells) % cells;
          const jj = (cj + oj + cells) % cells;
          const p = pts[jj * cells + ii];
          // Nachbarzellen über den Rand hinaus verschieben (Kachelbarkeit)
          const dx = p.x + Math.floor((ci + oi) / cells) - u;
          const dy = p.y + Math.floor((cj + oj) / cells) - v;
          const d = Math.hypot(dx, dy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
            best = jj * cells + ii;
          } else if (d < d2) d2 = d;
        }
      }
      const edge = (d2 - d1) * cells; // 0 an der Fuge
      const stone = Math.min(1, Math.max(0, (edge - 0.035) / 0.2));
      const bevel = stone * stone * (3 - 2 * stone);
      const fine = tileFbm(u * 32, v * 32, 32, 4, 91);
      const p = pts[best];
      const h = bevel * (0.85 + fine * 0.3) + (1 - bevel) * fine * 0.15;
      const idx = py * size + px;
      hgt[idx] = h;
      const shade = (0.72 + 0.28 * bevel) * (0.3 + p.shade * 0.7) * (0.88 + fine * 0.24);
      const moss = bevel < 0.5 ? (1 - bevel * 2) * tileFbm(u * 8, v * 8, 8, 3, 13) : 0;
      let r = 150 * shade + p.tint * 14;
      let g = 142 * shade + p.tint * 8;
      let b = 128 * shade;
      r = r * (1 - moss * 0.6) + 62 * moss * 0.6;
      g = g * (1 - moss * 0.6) + 78 * moss * 0.6;
      b = b * (1 - moss * 0.6) + 44 * moss * 0.6;
      col[idx * 4] = Math.min(255, r);
      col[idx * 4 + 1] = Math.min(255, g);
      col[idx * 4 + 2] = Math.min(255, b);
      col[idx * 4 + 3] = 255;
      const rv = Math.round((0.95 - bevel * 0.28 - fine * 0.1) * 255);
      rough[idx * 4] = rv;
      rough[idx * 4 + 1] = rv;
      rough[idx * 4 + 2] = rv;
      rough[idx * 4 + 3] = 255;
    }
  }
  const nrm = new Uint8Array(size * size * 4);
  const strength = 4.2;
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
  const mk = (arr: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(arr, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 4);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: mk(col, true), normal: mk(nrm, false), rough: mk(rough, false) };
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
