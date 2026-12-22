import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU, clamp, lerp, smoothstep } from './math';
import { fbm, mulberry32 } from './noise';
import { sunDirection, sunTint, windTime } from './render/shared';

/**
 * Pflanzen aus Blattkarten statt Klötzen: Laubwolken, deren Karten sich zur
 * Kamera drehen und mit den Normalen der Krone beleuchtet werden, dazu Tannen
 * aus hängenden Zweigen. Alles läuft über einen Shader und wird instanziert.
 */

// ================================================================ Texturen
type Paint = (ctx: CanvasRenderingContext2D, shade: (v: number) => string) => void;

/**
 * Zwei Bilder (Deckkraft und Helligkeit) zu einer Textur mit eigenen
 * Mip-Stufen: Jede Stufe behält denselben Anteil deckender Pixel, sonst würden
 * die Kronen in der Ferne durchsichtig.
 */
function cardTexture(size: number, paint: Paint): THREE.DataTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const run = (bg: string, shade: (v: number) => string): Uint8ClampedArray => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);
    paint(ctx, shade);
    return ctx.getImageData(0, 0, size, size).data;
  };
  const alpha = run('#000', () => '#fff');
  const tone = run('#9a9a9a', (v) => {
    const c = Math.round(clamp(v, 0, 1) * 255);
    return `rgb(${c},${c},${c})`;
  });
  let data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    // Zeilen umdrehen: v = 0 ist unten
    const s = (size - 1 - Math.floor(i / size)) * size + (i % size);
    data[i * 4] = tone[s * 4];
    data[i * 4 + 1] = tone[s * 4];
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = alpha[s * 4];
  }
  const covered = (d: Uint8Array, k: number): number => {
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] * k > 127) n++;
    return n / (d.length / 4);
  };
  const target = covered(data, 1);
  const mipmaps: { data: Uint8Array; width: number; height: number }[] = [{ data, width: size, height: size }];
  let n = size;
  let raw: Uint8Array = data;
  while (n > 1) {
    const m = n >> 1;
    const next = new Uint8Array(m * m * 4);
    for (let y = 0; y < m; y++) {
      for (let x = 0; x < m; x++) {
        for (let c = 0; c < 4; c++) {
          const at = (ox: number, oy: number) => raw[((y * 2 + oy) * n + x * 2 + ox) * 4 + c];
          next[(y * m + x) * 4 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) >> 2;
        }
      }
    }
    raw = next;
    n = m;
    let lo = 0.5;
    let hi = 6;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (covered(next, mid) < target) lo = mid;
      else hi = mid;
    }
    data = next.slice();
    for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, data[i] * hi);
    mipmaps.push({ data, width: m, height: m });
  }
  const tex = new THREE.DataTexture(mipmaps[0].data, size, size, THREE.RGBAFormat);
  tex.mipmaps = mipmaps as unknown as typeof tex.mipmaps;
  tex.generateMipmaps = false;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function leafShape(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, wide: number, ang: number, fill: string, rib: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(wide, len * 0.22, wide * 0.85, len * 0.66, 0, len);
  ctx.bezierCurveTo(-wide * 0.85, len * 0.66, -wide, len * 0.22, 0, 0);
  ctx.fill();
  ctx.strokeStyle = rib;
  ctx.lineWidth = Math.max(1, wide * 0.12);
  ctx.beginPath();
  ctx.moveTo(0, len * 0.05);
  ctx.lineTo(0, len * 0.86);
  ctx.stroke();
  ctx.restore();
}

const cache = new Map<string, THREE.DataTexture>();
function texture(kind: CardKind): THREE.DataTexture {
  let t = cache.get(kind);
  if (!t) cache.set(kind, (t = TEXTURES[kind]()));
  return t;
}

export type CardKind = 'leaf' | 'fir' | 'flower' | 'spike';

const TEXTURES: Record<CardKind, () => THREE.DataTexture> = {
  /** Büschel breiter Blätter: außen dunkler, innen hell übereinander */
  leaf: () =>
    cardTexture(256, (ctx, shade) => {
      const rng = mulberry32(12);
      const N = 74;
      for (let i = 0; i < N; i++) {
        const k = i / N;
        const a = i * 2.399963 + rng() * 0.5;
        const r = (1 - k) * 74 + rng() * 12;
        const len = 34 + rng() * 20;
        const v = 0.44 + k * 0.42 + rng() * 0.18;
        leafShape(ctx, 128 + Math.cos(a) * r, 128 + Math.sin(a) * r, len, len * 0.33, a - Math.PI / 2 + (rng() - 0.5) * 1.3, shade(v), shade(v + 0.12));
      }
    }),
  /** Tannenzweig, Ansatz unten: Seitentriebe mit Nadeln */
  fir: () =>
    cardTexture(256, (ctx, shade) => {
      const rng = mulberry32(31);
      ctx.lineCap = 'round';
      const twig = (x0: number, y0: number, x1: number, y1: number, v: number, needle: number) => {
        const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4.6);
        const a = Math.atan2(y1 - y0, x1 - x0);
        for (let i = 0; i <= n; i++) {
          const k = i / n;
          const x = lerp(x0, x1, k);
          const y = lerp(y0, y1, k);
          const l = needle * (1.1 - k * 0.6) * (0.75 + rng() * 0.5);
          for (const s of [-1, 1]) {
            const b = a + s * (0.55 + rng() * 0.35);
            ctx.strokeStyle = shade(v + rng() * 0.24 + k * 0.2);
            ctx.lineWidth = 2.7;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l);
            ctx.stroke();
          }
        }
        ctx.strokeStyle = shade(v * 0.7);
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      };
      // wenige, klar getrennte Seitentriebe, damit der Umriss zackig bleibt
      for (let i = 0; i < 6; i++) {
        const k = i / 6;
        const y = 228 - k * 172;
        const reach = (108 - k * 74) * (i === 0 ? 0.74 : 1);
        for (const s of [-1, 1]) {
          const yy = y - (s > 0 ? 13 : 0);
          twig(128, yy, 128 + s * reach, yy - reach * (0.42 + rng() * 0.16), 0.38 + rng() * 0.14, 15);
          // kleiner Nebentrieb
          if (reach > 60) twig(128 + s * reach * 0.52, yy - reach * 0.24, 128 + s * reach * 0.86, yy - reach * 0.24 - reach * 0.52, 0.42, 11);
        }
      }
      twig(128, 254, 128, 20, 0.5, 15);
    }),
  /** Blüte von oben */
  flower: () =>
    cardTexture(64, (ctx, shade) => {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        ctx.save();
        ctx.translate(32, 32);
        ctx.rotate(a);
        ctx.fillStyle = shade(0.84 + (i % 2) * 0.12);
        ctx.beginPath();
        ctx.ellipse(0, 17, 8.5, 13, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = shade(0.42);
      ctx.beginPath();
      ctx.arc(32, 32, 6.5, 0, TAU);
      ctx.fill();
    }),
  /** Farnwedel / Rispe: schmal, Ansatz unten */
  spike: () =>
    cardTexture(256, (ctx, shade) => {
      const rng = mulberry32(77);
      for (let i = 0; i < 26; i++) {
        const k = i / 26;
        const y = 246 - k * 226;
        const len = 92 * Math.pow(1 - k, 0.75) * (0.7 + 0.3 * Math.min(1, k * 6)) + 6;
        for (const s of [-1, 1]) {
          const v = 0.5 + rng() * 0.24 + k * 0.14;
          leafShape(ctx, 128, y, len, 6.4 + len * 0.045, s * (Math.PI / 2 + 0.42) + Math.PI + (s < 0 ? Math.PI : Math.PI), shade(v), shade(v - 0.14));
        }
      }
      ctx.strokeStyle = shade(0.4);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(128, 255);
      ctx.lineTo(128, 16);
      ctx.stroke();
    }),
};

// ================================================================ Geometrie
/** Sammelt Karten und feste Kerne in einer Geometrie. */
export class CardGeo {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];
  /** xy = Ecke in Kamerarichtung, z = Zufall, w = Helligkeit (negativ: fester Kern) */
  private card: number[] = [];

  /** Karte, die immer zur Kamera zeigt */
  sprite(x: number, y: number, z: number, half: number, n: THREE.Vector3, rot: number, rnd: number, light: number): void {
    const c = Math.cos(rot) * half;
    const s = Math.sin(rot) * half;
    const corner = (u: number, v: number) => {
      const a = u * 2 - 1;
      const b = v * 2 - 1;
      this.pos.push(x, y, z);
      this.nrm.push(n.x, n.y, n.z);
      this.uv.push(u, v);
      this.card.push(a * c - b * s, a * s + b * c, rnd, light);
    };
    corner(0, 0);
    corner(1, 0);
    corner(1, 1);
    corner(0, 0);
    corner(1, 1);
    corner(0, 1);
  }

  /** Feste Form im Inneren, damit man nicht durch die Krone sieht */
  core(geo: THREE.BufferGeometry, light: number): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      this.uv.push(0.5, 0.5);
      this.card.push(0, 0, 0.5, -light);
    }
  }

  /** Zweig: entlang `dir` gebogene, in der Mitte geknickte Fläche */
  branch(x: number, y: number, z: number, yaw: number, len: number, width: number, droop: number, curl: number, rnd: number, light: number, up = 0.7): void {
    const cx = Math.cos(yaw);
    const cz = Math.sin(yaw);
    const rows = 3;
    const grid: number[][] = [];
    let px = 0;
    let py = 0;
    let ang = -droop;
    for (let i = 0; i <= rows; i++) {
      const v = i / rows;
      for (const u of [0, 0.5, 1]) {
        const side = (u - 0.5) * width;
        const fold = -Math.abs(u - 0.5) * width * 0.42;
        grid.push([x + cx * px - cz * side, y + py + fold, z + cz * px + cx * side, u, v]);
      }
      px += (Math.cos(ang) * len) / rows;
      py += (Math.sin(ang) * len) / rows;
      ang += curl / rows;
    }
    const n = new THREE.Vector3(cx * 0.62, up, cz * 0.62).normalize();
    const put = (k: number) => {
      const g = grid[k];
      this.pos.push(g[0], g[1], g[2]);
      this.nrm.push(n.x, n.y, n.z);
      this.uv.push(g[3], g[4]);
      this.card.push(0, 0, rnd, light * (0.55 + 0.45 * g[4]));
    };
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < 2; j++) {
        const a = i * 3 + j;
        for (const k of [a, a + 1, a + 4, a, a + 4, a + 3]) put(k);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aCard', new THREE.Float32BufferAttribute(this.card, 4));
    g.computeBoundingSphere();
    return g;
  }
}

interface Blob {
  x: number;
  y: number;
  z: number;
  r: number;
  /** Stauchung */
  sy: number;
}

/** Laubkrone aus mehreren Ballen; `size` = halbe Kartenbreite. */
export function crownGeometry(blobs: Blob[], cards: number, size: number, seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const g = new CardGeo();
  let y0 = Infinity;
  let y1 = -Infinity;
  const mid = new THREE.Vector3();
  let vol = 0;
  for (const b of blobs) {
    y0 = Math.min(y0, b.y - b.r * b.sy);
    y1 = Math.max(y1, b.y + b.r * b.sy);
    mid.add(new THREE.Vector3(b.x, b.y, b.z).multiplyScalar(b.r * b.r));
    vol += b.r * b.r;
    const core = new THREE.IcosahedronGeometry(b.r * 0.74, 1);
    core.scale(1, b.sy, 1).translate(b.x, b.y, b.z);
    g.core(core, 0.42);
  }
  mid.divideScalar(vol);
  const n = new THREE.Vector3();
  for (const b of blobs) {
    const count = Math.round((cards * b.r * b.r) / vol);
    for (let i = 0; i < count; i++) {
      // gleichmäßig über die Kugel
      const h = 1 - (2 * (i + 0.5)) / count;
      const a = i * 2.399963 + rng() * 0.6;
      const s = Math.sqrt(Math.max(0, 1 - h * h));
      const k = b.r * (0.84 + rng() * 0.2);
      const x = b.x + Math.cos(a) * s * k;
      const y = b.y + h * k * b.sy;
      const z = b.z + Math.sin(a) * s * k;
      // tief in einem anderen Ballen: dort sieht man die Karte ohnehin nicht
      if (blobs.some((o) => o !== b && (o.x - x) ** 2 + ((o.y - y) / o.sy) ** 2 + (o.z - z) ** 2 < (o.r * 0.72) ** 2)) continue;
      n.set(x - mid.x, (y - mid.y) * 1.1, z - mid.z).normalize();
      n.x = n.x * 0.55 + Math.cos(a) * s * 0.45;
      n.y = n.y * 0.55 + h * 0.45;
      n.z = n.z * 0.55 + Math.sin(a) * s * 0.45;
      n.normalize();
      const light = lerp(0.5, 1.12, smoothstep(y0, y1, y)) * (0.9 + rng() * 0.2);
      g.sprite(x, y, z, size * (0.8 + rng() * 0.45), n, rng() * TAU, rng(), light);
    }
  }
  return g.build();
}

/** Laubbaum-Krone, passend zu `oakTrunk` (Fuß im Ursprung). */
export function oakCrown(variant: number): THREE.BufferGeometry {
  const rng = mulberry32(400 + variant * 13);
  const blobs: Blob[] = [{ x: 0, y: 4.55, z: 0, r: 1.65, sy: 0.88 }];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + variant + rng() * 0.5;
    const d = 1.25 + rng() * 0.5;
    blobs.push({ x: Math.cos(a) * d, y: 3.55 + rng() * 1.35, z: Math.sin(a) * d, r: 1.02 + rng() * 0.45, sy: 0.82 });
  }
  return crownGeometry(blobs, 150, 0.66, 90 + variant);
}

/** Stamm mit Wurzelanlauf und Ästen bis in die Krone. */
export function oakTrunk(variant: number): THREE.BufferGeometry {
  const rng = mulberry32(700 + variant * 7);
  const parts: THREE.BufferGeometry[] = [];
  const lean = (rng() - 0.5) * 0.5;
  parts.push(limb([[0, -0.3, 0], [lean * 0.25, 1.1, 0.08], [-lean * 0.2, 2.4, -0.06], [lean * 0.2, 4.2, 0]], 0.44, 0.16, 9, 10, 0.42));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + variant + rng() * 0.6;
    const y = 1.9 + rng() * 0.9;
    const c = Math.cos(a);
    const s = Math.sin(a);
    parts.push(limb([[0, y, 0], [c * 0.55, y + 0.6, s * 0.55], [c * 1.15, y + 1.3, s * 1.15], [c * 1.45, y + 1.9, s * 1.45]], 0.17, 0.05, 6, 6, 0));
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + rng() * 0.7;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r = 0.85 + rng() * 0.35;
    parts.push(limb([[c * 0.2, 0.55, s * 0.2], [c * 0.5, 0.18, s * 0.5], [c * r, -0.2, s * r]], 0.17, 0.05, 5, 4, 0));
  }
  return mergeGeometries(parts)!;
}

/** Ast als verjüngte Röhre mit runden Normalen. */
export function limb(points: [number, number, number][], r0: number, r1: number, radial: number, segs: number, flare: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const ring = Math.floor(i / (radial + 1));
    const k = ring / segs;
    curve.getPointAt(k, c);
    v.fromBufferAttribute(pos, i).sub(c);
    const a = ((i % (radial + 1)) / radial) * TAU;
    let r = lerp(r0, r1, Math.pow(k, 0.8));
    r *= 1 + Math.sin(a * 3 + k * 5) * 0.07;
    r += flare * Math.pow(Math.max(0, 1 - k * 4.2), 2) * (0.65 + 0.35 * Math.sin(a * 4 + 1));
    v.multiplyScalar(r).add(c);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  g.deleteAttribute('uv');
  const out = g.toNonIndexed();
  return out;
}

/** Tanne: Quirle hängender Zweige um einen dunklen Kern. */
export function firCrown(variant: number, full = 1): THREE.BufferGeometry {
  const rng = mulberry32(900 + variant * 31);
  const g = new CardGeo();
  const top = 7.15;
  const bottom = 1.35;
  const cone = new THREE.ConeGeometry(0.62, top - bottom - 0.9, 8, 4);
  cone.translate(0, (top + bottom) / 2 - 0.25, 0);
  g.core(cone, 0.26);
  const reachAt = (k: number) => lerp(1.95, 0.3, Math.pow(k, 0.82));
  // hängende Nadelbüschel füllen die Lücken zwischen den Quirlen
  const n = new THREE.Vector3();
  const FILL = Math.round(84 * full);
  for (let i = 0; i < FILL; i++) {
    const k = Math.pow((i + 0.5) / FILL, 1.25);
    const a = i * 2.399963 + rng() * 0.5;
    const r = reachAt(k) * (0.5 + rng() * 0.16);
    const y = lerp(bottom + 0.2, top - 0.5, k);
    n.set(Math.cos(a) * 0.85, 0.5, Math.sin(a) * 0.85).normalize();
    g.sprite(Math.cos(a) * r, y, Math.sin(a) * r, lerp(0.6, 0.26, k), n, Math.PI + (rng() - 0.5) * 1.3, rng(), lerp(0.42, 0.92, k) * (0.85 + rng() * 0.2));
  }
  const layers = 12;
  for (let l = 0; l < layers; l++) {
    const k = l / (layers - 1);
    const y = lerp(bottom + 0.45, top - 0.5, k);
    const reach = reachAt(k) * (0.9 + rng() * 0.2);
    const count = Math.round(lerp(9, 5, k) * full);
    const off = l * 1.9 + rng();
    for (let i = 0; i < count; i++) {
      const a = off + (i / count) * TAU + (rng() - 0.5) * 0.35;
      const len = reach * (0.86 + rng() * 0.3);
      g.branch(Math.cos(a) * 0.06, y + (rng() - 0.5) * 0.3, Math.sin(a) * 0.06, a, len, len * 0.86 + 0.2, 0.5 + (1 - k) * 0.24 + rng() * 0.2, 0.55, rng(), lerp(0.66, 1.18, k) * (0.9 + rng() * 0.2));
    }
  }
  // Spitze
  for (let i = 0; i < 4; i++) g.branch(0, top - 0.8, 0, (i / 4) * TAU, 0.95, 0.4, -1.32, 0.05, rng(), 1.2);
  return g.build();
}

export function firTrunk(): THREE.BufferGeometry {
  const parts = [limb([[0, -0.3, 0], [0.04, 1.6, 0.03], [-0.03, 3.4, 0], [0, 6.2, 0]], 0.3, 0.05, 8, 7, 0.3)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    parts.push(limb([[c * 0.12, 0.42, s * 0.12], [c * 0.36, 0.12, s * 0.36], [c * 0.72, -0.2, s * 0.72]], 0.12, 0.04, 5, 4, 0));
  }
  return mergeGeometries(parts)!;
}

/** Busch: flache Laubwolke am Boden, Radius etwa 1. */
export function bushGeometry(variant: number): THREE.BufferGeometry {
  const rng = mulberry32(50 + variant);
  const blobs: Blob[] = [{ x: 0, y: 0.34, z: 0, r: 0.72, sy: 0.85 }];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + rng();
    blobs.push({ x: Math.cos(a) * 0.55, y: 0.18 + rng() * 0.15, z: Math.sin(a) * 0.55, r: 0.48 + rng() * 0.12, sy: 0.85 });
  }
  return crownGeometry(blobs, 40, 0.42, 60 + variant);
}

/** Farnrosette, Höhe etwa 0,7. */
export function fernGeometry(): THREE.BufferGeometry {
  const rng = mulberry32(3);
  const g = new CardGeo();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + rng() * 0.4;
    g.branch(0, 0.02, 0, a, 0.95 + rng() * 0.35, 0.42, -1.05 - rng() * 0.25, -1.75, rng(), 0.85 + rng() * 0.3, 1);
  }
  return g.build();
}

/** Ein paar Blüten auf unterschiedlicher Höhe */
export function flowerGeometry(): THREE.BufferGeometry {
  const rng = mulberry32(8);
  const g = new CardGeo();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4;
    const r = i ? 0.12 + rng() * 0.3 : 0;
    g.sprite(Math.cos(a) * r, 0.3 + rng() * 0.26, Math.sin(a) * r, 0.06 + rng() * 0.05, up, rng() * TAU, rng(), 1);
  }
  return g.build();
}

/** Felsbrocken mit weichen Normalen und Bruchkanten. */
export function boulderGeometry(seed: number, detail = 3): THREE.BufferGeometry {
  const src = new THREE.IcosahedronGeometry(1, detail);
  src.deleteAttribute('uv');
  src.deleteAttribute('normal');
  const g = mergeVertices(src, 1e-4);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const rng = mulberry32(seed);
  // Schnittebenen: flache Bruchflächen statt einer Kartoffel
  const planes = Array.from({ length: 15 }, (_, i) => {
    const n = new THREE.Vector3(rng() * 2 - 1, rng() * 1.7 - 0.6, rng() * 2 - 1).normalize();
    return { n, d: 0.58 + (i / 15) * 0.3 + rng() * 0.06 };
  });
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const big = fbm(v.x * 1.1 + seed, v.z * 1.1 + v.y * 0.8, 2, seed);
    v.multiplyScalar(0.86 + big * 0.42);
    for (const p of planes) {
      const over = v.dot(p.n) - p.d;
      if (over > 0) v.addScaledVector(p.n, -over * 0.96);
    }
    v.multiplyScalar(1 + (fbm(v.x * 4.2 + 9, v.z * 4.2 + v.y * 3.1, 2, seed + 4) - 0.5) * 0.05);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // Kanten zwischen den Bruchflächen bleiben scharf
  return toCreasedNormals(g, 0.5);
}

// ================================================================ Material
export interface FoliageOpts {
  kind: CardKind;
  /** Farbe des durchscheinenden Lichts (Richtung kommt von der Tageszeit) */
  sunColor?: number;
  /** Stärke des Durchscheinens */
  glow?: number;
  /** Winddrift der Krone (wächst mit der Höhe im Quadrat) */
  sway?: number;
  /** Flattern der einzelnen Karten */
  flutter?: number;
  /** Kronenmitte und Radius: steckt die Kamera darin, löst sich der Baum auf */
  fade?: { y: number; r: number };
  /** Karten direkt vor der Kamera auflösen (Meter) */
  near?: number;
  /** Schnee auf der Oberseite (0..1) */
  snow?: number;
  /** eigenes Leuchten (Blüten) */
  emissive?: number;
}

const vec = (c: THREE.Vector3 | THREE.Color): string => {
  const [x, y, z] = c instanceof THREE.Color ? [c.r, c.g, c.b] : [c.x, c.y, c.z];
  return `vec3(${x.toFixed(4)}, ${y.toFixed(4)}, ${z.toFixed(4)})`;
};

const VERT_PARS = /* glsl */ `
attribute vec4 aCard;
uniform float uWind;
varying vec2 vCUv;
varying vec4 vCard; // Zufall, Licht, Kern, Auflösen
varying vec3 vCW;
`;

function vertexCore(o: FoliageOpts): string {
  const f = o.fade;
  return /* glsl */ `
  vec4 mvPosition = vec4(transformed, 1.0);
  float cScale = 1.0;
  vec3 cFoot = vec3(0.0);
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
    cScale = length(instanceMatrix[0].xyz);
    cFoot = instanceMatrix[3].xyz;
  #endif
  vCUv = uv;
  float cRnd = fract(aCard.z + dot(cFoot.xz, vec2(0.137, 0.271)));
  vCard = vec4(cRnd, abs(aCard.w), aCard.w < 0.0 ? 1.0 : 0.0, 1.0);
  ${
    f
      ? `#ifdef USE_INSTANCING
    vec3 cMid = (modelMatrix * (instanceMatrix * vec4(0.0, ${f.y.toFixed(3)}, 0.0, 1.0))).xyz;
    vCard.w = smoothstep(1.0, 1.25, distance(cameraPosition, cMid) / max(cScale * ${f.r.toFixed(3)}, 0.001));
  #endif`
      : ''
  }
  {
    float h = max(mvPosition.y - cFoot.y, 0.0);
    float gust = sin(uWind * 1.1 + cFoot.x * 0.07 + cFoot.z * 0.05) * 0.6 + sin(uWind * 2.3 + cFoot.x * 0.21) * 0.25;
    mvPosition.xz += vec2(0.8, 0.5) * gust * ${(o.sway ?? 0).toFixed(4)} * h * h;
    float fl = ${(o.flutter ?? 0.03).toFixed(4)} * (1.0 - vCard.z);
    mvPosition.y += sin(uWind * 3.1 + aCard.z * 40.0 + cFoot.x) * fl * cScale * (0.4 + uv.y);
    mvPosition.x += sin(uWind * 2.3 + aCard.z * 70.0 + cFoot.z) * fl * cScale * (0.4 + uv.y);
  }
  vec4 cWorld = modelMatrix * mvPosition;
  mvPosition = viewMatrix * cWorld;
  // Karte in der Bildebene aufspannen
  mvPosition.xy += aCard.xy * cScale;
  vCW = cWorld.xyz;
  gl_Position = projectionMatrix * mvPosition;
`;
}

const FADE_FRAG = (near: number) => /* glsl */ `
  float keep = vCard.w;
  ${near > 0 ? `keep *= smoothstep(${(near * 0.42).toFixed(2)}, ${near.toFixed(2)}, distance(vCW, cameraPosition));` : ''}
  if (keep < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > keep) discard;
`;

/** Laubmaterial samt passender Schattenvariante. */
export function foliageMaterial(o: FoliageOpts): { mat: THREE.MeshLambertMaterial; depth: THREE.MeshDepthMaterial } {
  const tex = { value: texture(o.kind) };
  const snow = o.snow ?? 0;
  const sunCol = new THREE.Color(o.sunColor ?? 0xffb070);
  const key = `foliage-${JSON.stringify(o)}`;
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, alphaTest: 0.5 });
  mat.alphaToCoverage = true;
  mat.shadowSide = THREE.DoubleSide;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windTime;
    sh.uniforms.tCard = tex;
    sh.uniforms.uSunDir = sunDirection;
    sh.uniforms.uSunTint = sunTint;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}\nvarying float vUpN;`)
      .replace('#include <project_vertex>', `${vertexCore(o)}\nvUpN = normalize(mat3(modelMatrix) * objectNormal).y;`)
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        // Schatten an der gedrehten Karte abfragen, ein Stück nach außen gerückt
        vec4 worldPosition = vec4(cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz, 1.0);
        worldPosition.xyz += normalize(transpose(mat3(viewMatrix)) * transformedNormal) * 0.4 * cScale;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tCard;\nuniform vec3 uSunDir, uSunTint;\nvarying vec2 vCUv;\nvarying vec4 vCard;\nvarying vec3 vCW;\nvarying float vUpN;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${FADE_FRAG(o.near ?? 0)}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec4 tx = texture2D(tCard, vCUv);
        float cSolid = vCard.z;
        diffuseColor.a = max(tx.a, cSolid);
        float tone = mix(tx.r * 1.5, 0.75, cSolid) * vCard.y;
        // Schatten kühler, Spitzen wärmer; jede Karte etwas anders
        diffuseColor.rgb *= tone * (0.86 + vCard.x * 0.28);
        diffuseColor.rgb *= mix(vec3(0.72, 0.86, 1.22), vec3(1.16, 1.06, 0.82), smoothstep(0.35, 1.25, tone));
        ${
          snow > 0
            ? `{
          float top = gl_FrontFacing ? 1.0 : 0.0;
          float pile = smoothstep(0.42, 0.72, vUpN * 0.62 + (tx.r - 0.5) * 0.9 + vCard.x * 0.22 + (0.5 - abs(vCUv.x - 0.5)) * 0.25) * mix(0.25, 1.0, top) * (1.0 - cSolid);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.66, 0.86) * (0.75 + tx.r * 0.45), pile * ${snow.toFixed(3)});
        }`
            : ''
        }`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `float faceDirection = 1.0;
        vec3 normal = normalize(vNormal);
        vec3 nonPerturbedNormal = normal;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 vd = normalize(vCW - cameraPosition);
          float back = max(dot(vd, uSunDir), 0.0);
          float thin = smoothstep(0.3, 1.1, vCard.y) * (1.0 - cSolid);
          totalEmissiveRadiance += diffuseColor.rgb * uSunTint * ${vec(sunCol)} * (0.12 + pow(back, 3.0) * 1.9) * thin * ${(o.glow ?? 1).toFixed(3)};
          totalEmissiveRadiance += diffuseColor.rgb * ${(o.emissive ?? 0).toFixed(3)};
        }`,
      );
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.customProgramCacheKey = () => `${key}-depth`;
  depth.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windTime;
    sh.uniforms.tCard = tex;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`).replace('#include <project_vertex>', vertexCore({ ...o, fade: undefined }));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tCard;\nvarying vec2 vCUv;\nvarying vec4 vCard;')
      .replace('#include <alphatest_fragment>', 'if (max(texture2D(tCard, vCUv).a, vCard.z) < 0.5) discard;');
  };
  return { mat, depth };
}

/** Eine Pflanze einer Sorte: Platz, Größe, Farbe. */
export interface Plant {
  x: number;
  y: number;
  z: number;
  s: number;
  sy?: number;
  ry: number;
  rx?: number;
  rz?: number;
  color: number;
  k?: number;
}

export function plantMesh(scene: THREE.Object3D, geo: THREE.BufferGeometry, m: { mat: THREE.Material; depth?: THREE.Material }, list: Plant[], cast = true, receive = true): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, m.mat, Math.max(1, list.length));
  const d = new THREE.Object3D();
  d.rotation.order = 'YXZ';
  const c = new THREE.Color();
  list.forEach((p, i) => {
    d.position.set(p.x, p.y, p.z);
    d.rotation.set(p.rx ?? 0, p.ry, p.rz ?? 0);
    d.scale.set(p.s, p.s * (p.sy ?? 1), p.s);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    mesh.setColorAt(i, c.setHex(p.color).multiplyScalar(p.k ?? 1));
  });
  mesh.count = list.length;
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  if (m.depth) mesh.customDepthMaterial = m.depth;
  scene.add(mesh);
  return mesh;
}
