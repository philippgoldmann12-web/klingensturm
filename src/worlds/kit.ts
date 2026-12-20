import * as THREE from 'three';
import { makeArenaTextures } from '../arenaFloor';
import type { TerrainField } from '../grass';
import { clamp, smoothstep, TAU } from '../math';
import { fbm, mulberry32 } from '../noise';
import { ARENA_RADIUS, MAP_RADIUS, PLAY_RADIUS, TERRAIN_SEG, TERRAIN_SIZE } from '../world';

/** Gemeinsamer Baukasten der neuen Welten: Gelände, Flüssigkeiten, Himmel, Wetter. */

/**
 * Zwischenspeicher für Höhen und Uferabstände auf einem 1-m-Raster, erst beim
 * ersten Zugriff gefüllt. Die Funktionen werden hunderte Male pro Bild gefragt.
 */
function cached(fn: (x: number, z: number) => number): (x: number, z: number) => number {
  const half = TERRAIN_SIZE / 2;
  const n = TERRAIN_SIZE + 1;
  const data = new Float32Array(n * n).fill(NaN);
  const at = (i: number, j: number): number => {
    const k = j * n + i;
    let v = data[k];
    if (v !== v) v = data[k] = fn(i - half, j - half);
    return v;
  };
  return (x, z) => {
    const gx = clamp(x + half, 0, n - 1.001);
    const gz = clamp(z + half, 0, n - 1.001);
    const i = gx | 0;
    const j = gz | 0;
    const fx = gx - i;
    const fz = gz - j;
    const a = at(i, j);
    const b = at(i + 1, j);
    const c = at(i, j + 1);
    const d = at(i + 1, j + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
}

// ================================================================ Flüssigkeiten
interface Capsule {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  r: number;
}

const BUCKET = 16;
const REACH = 7;

/**
 * Seen, Tümpel und Ströme als Summe von Kapseln. `sdf` ist der Abstand zum Ufer
 * (negativ = in der Flüssigkeit), mit Rauschen ausgefranst.
 */
export class LiquidField {
  readonly caps: Capsule[] = [];
  private buckets = new Map<number, Capsule[]>();

  constructor(
    private seed: number,
    private wobble = 2.4,
  ) {}

  add(ax: number, az: number, r: number, bx = ax, bz = az): void {
    const c = { ax, az, bx, bz, r };
    this.caps.push(c);
    const x0 = Math.floor((Math.min(ax, bx) - r - REACH) / BUCKET);
    const x1 = Math.floor((Math.max(ax, bx) + r + REACH) / BUCKET);
    const z0 = Math.floor((Math.min(az, bz) - r - REACH) / BUCKET);
    const z1 = Math.floor((Math.max(az, bz) + r + REACH) / BUCKET);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const k = x * 1000 + z;
        let arr = this.buckets.get(k);
        if (!arr) this.buckets.set(k, (arr = []));
        arr.push(c);
      }
    }
  }

  private lookup: ((x: number, z: number) => number) | null = null;

  /** Abstand zum Ufer (zwischengespeichert – erst abfragen, wenn alle Kapseln stehen) */
  sdf(x: number, z: number): number {
    this.lookup ??= cached((px, pz) => this.exact(px, pz));
    return this.lookup(x, z);
  }

  private exact(x: number, z: number): number {
    const arr = this.buckets.get(Math.floor(x / BUCKET) * 1000 + Math.floor(z / BUCKET));
    if (!arr) return 99;
    let d = 99;
    for (const c of arr) {
      const dx = c.bx - c.ax;
      const dz = c.bz - c.az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? clamp(((x - c.ax) * dx + (z - c.az) * dz) / l2, 0, 1) : 0;
      const v = Math.hypot(x - c.ax - dx * t, z - c.az - dz * t) - c.r;
      if (v < d) d = v;
    }
    if (d > 6) return d;
    return d + (fbm(x * 0.16 + this.seed, z * 0.16, 2, this.seed) - 0.5) * this.wobble;
  }
}

// ================================================================ Gelände
export interface LandOpts {
  seed: number;
  /** Höhe der großen Hügel */
  amp: number;
  /** feine Unebenheiten */
  fine: number;
  liquid: LiquidField;
  /** wie tief man unter der Oberfläche steht */
  depth: number;
  /** auf der Oberfläche laufen (Eis) statt darin */
  solid?: boolean;
}

/** Höhenfunktionen einer Welt. Die Arena in der Mitte bleibt immer flach. */
export class Landscape {
  readonly liquid: LiquidField;

  constructor(private o: LandOpts) {
    this.liquid = o.liquid;
  }

  private arena(r: number): number {
    return smoothstep(20, 46, r);
  }

  /** Spiegelhöhe der Flüssigkeit */
  surface(x: number, z: number): number {
    const r = Math.hypot(x, z);
    const s = this.o.seed;
    return (fbm(x * 0.012 + 40 + s, z * 0.012 + 12, 2, 9) - 0.5) * this.o.amp * this.arena(r) - 0.2;
  }

  /** Höhe des festen Bodens (Gelände-Mesh) */
  bed(x: number, z: number): number {
    const r = Math.hypot(x, z);
    const s = this.o.seed;
    const base = (fbm(x * 0.012 + 40 + s, z * 0.012 + 12, 4, 9) - 0.5) * this.o.amp + (fbm(x * 0.035 - 8, z * 0.035 + 5 + s, 3, 23) - 0.5) * this.o.fine;
    const rimT = smoothstep(0.7, 1.0, r / MAP_RADIUS);
    const rim = rimT * rimT * (16 + fbm(x * 0.02 + 3, z * 0.02 - 7, 3, 55 + s) * 26);
    let h = base * this.arena(r) + rim;
    const d = this.liquid.sdf(x, z);
    if (d < 4) {
      const lv = this.surface(x, z);
      h = d >= 0 ? lv + (h - lv) * smoothstep(0, 4, d) : lv - this.o.depth * smoothstep(0, -1.6, d);
    }
    return h;
  }

  private walkAt = cached((x, z) => {
    const h = this.bed(x, z);
    if (this.o.solid && this.liquid.sdf(x, z) < 0.3) return Math.max(h, this.surface(x, z));
    return h;
  });

  private drawnAt = cached((x, z) => {
    const h = this.bed(x, z);
    return this.liquid.sdf(x, z) < 0.6 ? Math.max(h, this.surface(x, z) + 0.01) : h;
  });

  /** Hier stehen Füße */
  walk = (x: number, z: number): number => this.walkAt(x, z);

  /** Sichtbare Oberfläche (Bodenspuren, Warnkreise) */
  drawn = (x: number, z: number): number => this.drawnAt(x, z);
}

/** Geländedaten für Gras, Schwebeteilchen und Wetter. */
export function makeField(land: Landscape, density: (x: number, z: number, h: number, slope: number, sdf: number) => number): TerrainField {
  const N = 288;
  const data = new Uint16Array(N * N * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = -TERRAIN_SIZE / 2 + (i / (N - 1)) * TERRAIN_SIZE;
      const z = -TERRAIN_SIZE / 2 + (j / (N - 1)) * TERRAIN_SIZE;
      const h = land.walk(x, z);
      const r = Math.hypot(x, z);
      const slope = Math.hypot(land.walk(x + 1, z) - h, land.walk(x, z + 1) - h);
      let d = density(x, z, h, slope, land.liquid.sdf(x, z));
      d *= smoothstep(18.8, 23.5, r) * (1 - smoothstep(PLAY_RADIUS + 4, PLAY_RADIUS + 16, r));
      const k = (j * N + i) * 4;
      data[k] = toHalf(h);
      data[k + 1] = toHalf(clamp(d, 0, 1));
      data[k + 2] = toHalf(fbm(x * 0.045 + 9, z * 0.045 + 2, 2, 301));
      data[k + 3] = toHalf(fbm(x * 0.15, z * 0.15, 2, 401));
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { texture: tex, size: N, extent: TERRAIN_SIZE };
}

export const SHADER_NOISE = /* glsl */ `
  float wHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float wNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float wFbm(vec2 p) {
    float s = wNoise(p) * 0.5 + wNoise(p * 2.03 + 7.1) * 0.25 + wNoise(p * 4.1 + 3.3) * 0.125;
    return s / 0.875;
  }
  // Zellrauschen: x = Abstand zur Kante, y = Zufallswert der Zelle
  vec2 wCell(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float d1 = 8.0;
    float d2 = 8.0;
    float id = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = vec2(wHash(i + g), wHash(i + g + 19.7));
        float d = length(g + o - f);
        if (d < d1) { d2 = d1; d1 = d; id = wHash(i + g + 3.1); }
        else if (d < d2) d2 = d;
      }
    }
    return vec2(d2 - d1, id);
  }
`;

export interface TerrainOpts {
  land: Landscape;
  detail: { detail: THREE.DataTexture; normal: THREE.DataTexture };
  color: (c: THREE.Color, x: number, z: number, y: number, ny: number, sdf: number) => void;
  /** 0..1, landet als `vHeat` im Shader */
  heat?: (x: number, z: number, sdf: number) => number;
  /** GLSL nach der Grundfarbe (diffuseColor, vTW, vTN, vHeat, dA, dB, uTime) */
  surface: string;
  /** GLSL für totalEmissiveRadiance */
  emissive?: string;
  roughness?: number;
  time: { value: number };
}

export function buildTerrain(scene: THREE.Scene, o: TerrainOpts): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEG, TERRAIN_SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  for (let i = 0; i < count; i++) pos.setY(i, o.land.bed(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(count * 3);
  const heat = new Float32Array(count);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const sdf = o.land.liquid.sdf(x, z);
    o.color(c, x, z, pos.getY(i), nrm.getY(i), sdf);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    heat[i] = o.heat ? o.heat(x, z, sdf) : 0;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aHeat', new THREE.BufferAttribute(heat, 1));

  const normalMap = o.detail.normal.clone();
  normalMap.repeat.set(TERRAIN_SIZE / 3.2, TERRAIN_SIZE / 3.2);
  normalMap.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: o.roughness ?? 0.95, normalMap, normalScale: new THREE.Vector2(0.8, 0.8) });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tTDetail = { value: o.detail.detail };
    sh.uniforms.uTime = o.time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHeat;\nvarying vec3 vTW;\nvarying vec3 vTN;\nvarying float vHeat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTW = (modelMatrix * vec4(position, 1.0)).xyz;\nvTN = normal;\nvHeat = aHeat;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTW;\nvarying vec3 vTN;\nvarying float vHeat;\nuniform sampler2D tTDetail;\nuniform float uTime;\n${SHADER_NOISE}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec4 dA = texture2D(tTDetail, vTW.xz * 0.24);
        vec4 dB = texture2D(tTDetail, vTW.xz * 0.041 + 0.37);
        {
          vec4 dC = texture2D(tTDetail, vTW.xz * 0.0085 + 0.11);
          float det = (dA.r - 0.5) * 0.3 + (dB.r - 0.5) * 0.38 + (dC.b - 0.5) * 0.5;
          diffuseColor.rgb *= max(0.2, 1.0 + det);
        }
        ${o.surface}`,
      )
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive ?? ''}`);
  };
  mat.customProgramCacheKey = () => `wterrain-${o.surface.length}-${(o.emissive ?? '').length}`;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

/** Netz über allen Flüssigkeiten (Zellen von `cell` Metern), mit Uferabstand je Ecke. */
export function liquidGeometry(land: Landscape, cell = 1): THREE.BufferGeometry {
  const half = PLAY_RADIUS + 20;
  const n = Math.ceil((half * 2) / cell);
  const sdf = new Float32Array((n + 1) * (n + 1));
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) sdf[j * (n + 1) + i] = land.liquid.sdf(-half + i * cell, -half + j * cell);
  }
  const index = new Int32Array((n + 1) * (n + 1)).fill(-1);
  const verts: number[] = [];
  const dist: number[] = [];
  const tris: number[] = [];
  const vert = (i: number, j: number): number => {
    const k = j * (n + 1) + i;
    if (index[k] < 0) {
      const x = -half + i * cell;
      const z = -half + j * cell;
      index[k] = verts.length / 3;
      verts.push(x, land.surface(x, z), z);
      dist.push(Math.min(sdf[k], 3));
    }
    return index[k];
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * (n + 1) + i;
      if (Math.min(sdf[k], sdf[k + 1], sdf[k + n + 1], sdf[k + n + 2]) > 0.4) continue;
      const a = vert(i, j);
      const b = vert(i + 1, j);
      const c = vert(i, j + 1);
      const d = vert(i + 1, j + 1);
      tris.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('aSdf', new THREE.Float32BufferAttribute(dist, 1));
  geo.setIndex(tris);
  geo.computeVertexNormals();
  return geo;
}

/** Eigener Shader für eine Flüssigkeit, mit Nebel. */
export function liquidMaterial(time: { value: number }, fragment: string, opts: { transparent?: boolean } = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    fog: true,
    transparent: !!opts.transparent,
    depthWrite: !opts.transparent,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: time },
    vertexShader: /* glsl */ `
      attribute float aSdf;
      varying float vSdf;
      varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vSdf = aSdf;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying float vSdf;
      varying vec3 vW;
      #include <fog_pars_fragment>
      ${SHADER_NOISE}
      void main() {
        if (vSdf > 0.06) discard;
        ${fragment}
        #include <fog_fragment>
      }
    `,
  });
}

// ================================================================ Himmel
export interface SkyOpts {
  top: number;
  mid: number;
  horizon: number;
  warm: number;
  sun: number;
  sunDir: THREE.Vector3;
  /** Sonnenscheibe (0 = keine) */
  disc: number;
  moonDir: THREE.Vector3;
  moon: number;
  /** Winkelradius der Mondscheibe in Bogenmaß */
  moonSize: number;
  stars: number;
  aurora: number;
  auroraA: number;
  auroraB: number;
  clouds: number;
  cloudBody: number;
  cloudLit: number;
}

export function makeWorldSky(scene: THREE.Scene, o: SkyOpts, time: { value: number }): THREE.Mesh {
  const col = (h: number) => ({ value: new THREE.Color(h) });
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: time,
      top: col(o.top),
      mid: col(o.mid),
      horizon: col(o.horizon),
      warm: col(o.warm),
      sun: col(o.sun),
      sunDir: { value: o.sunDir.clone().normalize() },
      disc: { value: o.disc },
      moonDir: { value: o.moonDir.clone().normalize() },
      moon: col(o.moon),
      moonSize: { value: o.moonSize },
      stars: { value: o.stars },
      aurora: { value: o.aurora },
      auroraA: col(o.auroraA),
      auroraB: col(o.auroraB),
      clouds: { value: o.clouds },
      cloudBody: col(o.cloudBody),
      cloudLit: col(o.cloudLit),
      /** Aufleuchten bei Ereignissen */
      pulse: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime, disc, moonSize, stars, aurora, clouds, pulse;
      uniform vec3 top, mid, horizon, warm, sun, sunDir, moonDir, moon, auroraA, auroraB, cloudBody, cloudLit;
      ${SHADER_NOISE}
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float sd = max(dot(d, sunDir), 0.0);
        vec2 flatD = d.xz / max(length(d.xz), 0.001);
        float toSun = max(dot(flatD, normalize(sunDir.xz)), 0.0);
        vec3 hz = mix(horizon, warm, pow(sd, 6.0) * 0.75);
        vec3 col = mix(hz, mid, smoothstep(0.0, 0.28, h));
        col = mix(col, top, smoothstep(0.2, 0.8, h));
        col = mix(col, warm, exp(-abs(h - 0.09) * 12.0) * pow(toSun, 2.0) * 0.7);
        col += warm * pulse * exp(-max(h, 0.0) * 5.0) * 0.8;

        if (stars > 0.0 && h > 0.1) {
          vec2 sp = d.xz / (h + 0.25) * 190.0;
          vec2 cell = floor(sp);
          float star = wHash(cell);
          float tw = 0.65 + 0.35 * sin(uTime * (1.0 + star * 3.0) + star * 40.0);
          col += vec3(0.8, 0.9, 1.0) * step(0.972, star) * smoothstep(0.22, 0.0, length(fract(sp) - 0.5)) * smoothstep(0.1, 0.45, h) * tw * stars;
        }

        if (aurora > 0.0 && h > 0.02) {
          for (int k = 0; k < 2; k++) {
            float fk = float(k);
            float n = wFbm(flatD * (2.3 + fk) + vec2(uTime * (0.014 + fk * 0.008), fk * 5.0));
            float y0 = 0.07 + fk * 0.13 + n * 0.32;
            float dy = h - y0;
            float curtain = smoothstep(-0.03, 0.0, dy) * exp(-max(dy, 0.0) * 7.0);
            float rays = 0.25 + 0.75 * wFbm(flatD * 24.0 + vec2(uTime * 0.11, h * 1.5));
            col += mix(auroraA, auroraB, smoothstep(0.0, 0.17, dy)) * curtain * rays * aurora * smoothstep(0.02, 0.09, h);
          }
        }

        if (clouds > 0.0 && h > 0.0) {
          vec2 cuv = d.xz / (h + 0.11) * vec2(1.1, 1.5) + vec2(uTime * 0.012, uTime * 0.005);
          float n = wFbm(cuv) * 0.75 + wFbm(cuv * 2.7 - uTime * 0.01) * 0.25;
          float cover = smoothstep(0.62 - clouds * 0.16, 0.74, n);
          float under = smoothstep(0.62 - clouds * 0.16, 0.74, wFbm(cuv * 1.05 + vec2(0.0, 0.07)) * 0.75 + wFbm(cuv * 2.85 - uTime * 0.01) * 0.25);
          float edge = clamp(cover - under * 0.85, 0.0, 1.0);
          float fade = smoothstep(0.012, 0.1, h) * (1.0 - smoothstep(0.45, 0.85, h));
          col = mix(col, cloudBody, cover * fade * 0.9);
          col += cloudLit * edge * fade * (0.45 + pow(toSun, 2.0) * 0.8 + pulse);
        }

        col += sun * disc * (smoothstep(0.99905, 0.99945, sd) * 2.4 + pow(sd, 380.0) * 0.8);
        col += sun * pow(sd, 24.0) * 0.14;

        float md = acos(clamp(dot(d, moonDir), -1.0, 1.0));
        if (md < moonSize * 4.0) {
          float body = smoothstep(moonSize, moonSize * 0.96, md);
          vec3 mp = (d - moonDir) / moonSize;
          float crater = wFbm(mp.xy * 3.1 + mp.z * 2.0) * 0.45 + wFbm(mp.yz * 7.0) * 0.2;
          col = mix(col, moon * (1.25 - crater), body);
          col += moon * pow(max(1.0 - md / (moonSize * 4.0), 0.0), 3.0) * 0.35;
        }

        col = mix(hz, col, smoothstep(-0.04, 0.02, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  scene.add(mesh);
  return mesh;
}

// ================================================================ Horizont
export interface RidgeOpts {
  peak: number;
  lift: number;
  rock: number;
  lit: number;
  cap: number;
  capFrom: number;
  capTo: number;
  seed: number;
  /** Exponent: höher = spitzere Gipfel */
  sharp?: number;
}

export function makeRidge(scene: THREE.Scene, land: Landscape, o: RidgeOpts): void {
  const R0 = 212;
  const R1 = 720;
  const radial = 26;
  const ang = 260;
  const verts: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const rock = new THREE.Color(o.rock);
  const lit = new THREE.Color(o.lit);
  const cap = new THREE.Color(o.cap);
  const c = new THREE.Color();
  const ridge = (x: number, z: number) => {
    let s = 0;
    let amp = 0.5;
    let f = 0.0065;
    let norm = 0;
    for (let k = 0; k < 5; k++) {
      const n = 1 - Math.abs(fbm(x * f + 31, z * f - 17, 1, o.seed + k) * 2 - 1);
      s += amp * n * n;
      norm += amp;
      amp *= 0.5;
      f *= 2.1;
    }
    return s / norm;
  };
  for (let j = 0; j <= radial; j++) {
    const r = R0 + (R1 - R0) * Math.pow(j / radial, 1.6);
    for (let i = 0; i < ang; i++) {
      const a = (i / ang) * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const env = smoothstep(R0, 290, r) * (1 - smoothstep(520, R1, r) * 0.6);
      const rn = ridge(x, z);
      const base = r < 300 ? land.bed(x, z) * (1 - smoothstep(R0, 290, r)) : 0;
      const y = base + Math.pow(rn, o.sharp ?? 1.7) * o.peak * env + env * o.lift - (r > 600 ? (r - 600) * 0.15 : 0);
      verts.push(x, y, z);
      c.copy(rock).lerp(lit, clamp(rn * 1.2 - 0.2, 0, 1)).lerp(cap, smoothstep(o.capFrom, o.capTo, y + rn * 12));
      colors.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j < radial; j++) {
    for (let i = 0; i < ang; i++) {
      const a = j * ang + i;
      const b = j * ang + ((i + 1) % ang);
      const d = (j + 1) * ang + i;
      const e = (j + 1) * ang + ((i + 1) % ang);
      index.push(a, d, b, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true })));
}

// ================================================================ Licht
export interface LightOpts {
  sky: number;
  ground: number;
  hemi: number;
  sun: number;
  sunPower: number;
  rim: number;
  rimPower: number;
}

export interface SunRig {
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  follow(focus: THREE.Vector3): void;
}

export function makeLights(scene: THREE.Scene, sunDir: THREE.Vector3, o: LightOpts): SunRig {
  const hemi = new THREE.HemisphereLight(o.sky, o.ground, o.hemi);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(o.sun, o.sunPower);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = sun.shadow.camera;
  s.left = s.bottom = -46;
  s.right = s.top = 46;
  s.near = 1;
  s.far = 240;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const rim = new THREE.DirectionalLight(o.rim, o.rimPower);
  rim.position.set(-sunDir.x, 0.5, -sunDir.z);
  scene.add(rim);
  return {
    hemi,
    sun,
    follow(focus) {
      const texel = 92 / 2048;
      const fx = Math.round(focus.x / texel) * texel;
      const fz = Math.round(focus.z / texel) * texel;
      sun.target.position.set(fx, focus.y, fz);
      sun.position.set(fx + sunDir.x * 120, focus.y + sunDir.y * 120, fz + sunDir.z * 120);
      sun.target.updateMatrixWorld();
    },
  };
}

// ================================================================ Wetter
export interface WeatherOpts {
  count: number;
  /** Kantenlänge der Wolke um die Kamera */
  box: number;
  height: number;
  /** Meter pro Sekunde (negativ = fallend) */
  rise: number;
  windX: number;
  windZ: number;
  /** Größe in Metern */
  size: [number, number];
  colorA: number;
  colorB: number;
  /** Helligkeit > 1 glüht im Bloom */
  boost?: number;
  alpha: number;
  additive?: boolean;
  /** seitliches Taumeln in Metern */
  swirl: number;
  twinkle?: number;
}

/** Teilchen rund um die Kamera: Asche, Glut, Schnee, Sporen. */
export class Weather {
  readonly points: THREE.Points;
  rise: number;
  readonly wind = new THREE.Vector2();
  alpha: number;
  /** 0 = runde Flocken, 1 = vom Wind verzogene Streifen */
  streak = 0;
  private u: Record<string, { value: unknown }>;
  private off = new THREE.Vector3();
  private time = 0;

  constructor(scene: THREE.Scene, field: TerrainField, o: WeatherOpts) {
    this.rise = o.rise;
    this.wind.set(o.windX, o.windZ);
    this.alpha = o.alpha;
    const rng = mulberry32(o.count + o.colorA);
    const pos = new Float32Array(o.count * 3);
    const data = new Float32Array(o.count * 4);
    for (let i = 0; i < o.count; i++) {
      pos.set([rng() * o.box, rng() * o.height, rng() * o.box], i * 3);
      data.set([rng(), o.size[0] + rng() * rng() * (o.size[1] - o.size[0]), rng(), 0.7 + rng() * 0.6], i * 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aData', new THREE.BufferAttribute(data, 4));
    const boost = o.boost ?? 1;
    this.u = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uOff: { value: this.off },
      uField: { value: field.texture },
      uFieldSize: { value: field.size },
      uFieldExtent: { value: field.extent },
      uPixel: { value: Math.min(window.devicePixelRatio, 1.5) * window.innerHeight * 0.75 },
      uAlpha: { value: o.alpha },
      uColA: { value: new THREE.Color(o.colorA).multiplyScalar(boost) },
      uColB: { value: new THREE.Color(o.colorB).multiplyScalar(boost) },
      uStreak: { value: 0 },
      uAngle: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u as Record<string, THREE.IUniform>,
      transparent: true,
      depthWrite: false,
      blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        uniform float uTime, uPixel, uAlpha, uFieldSize, uFieldExtent;
        uniform vec3 uCenter, uOff, uColA, uColB;
        uniform sampler2D uField;
        varying vec4 vCol;
        void main() {
          float box = ${o.box.toFixed(1)};
          float H = ${o.height.toFixed(1)};
          float ph = aData.x * 6.2831;
          vec2 sw = vec2(sin(uTime * 0.9 * aData.w + ph), cos(uTime * 0.7 * aData.w + ph * 1.7)) * ${o.swirl.toFixed(2)};
          vec2 rel = mod(position.xz + uOff.xz * (0.75 + aData.z * 0.5) + sw - uCenter.xz + 0.5 * box, box) - 0.5 * box;
          vec2 wxz = uCenter.xz + rel;
          vec2 uv = (wxz / uFieldExtent + 0.5) * ((uFieldSize - 1.0) / uFieldSize) + 0.5 / uFieldSize;
          float y = mod(position.y + uOff.y * aData.w, H);
          vec3 wp = vec3(wxz.x, texture2D(uField, uv).r + y, wxz.y);
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mv;
          float edge = 1.0 - smoothstep(box * 0.34, box * 0.5, length(rel));
          float ends = smoothstep(0.0, 0.6, y) * (1.0 - smoothstep(H * 0.75, H, y));
          float tw = 1.0 - ${(o.twinkle ?? 0).toFixed(2)} * (0.5 + 0.5 * sin(uTime * (2.0 + aData.w * 3.0) + ph * 3.0));
          vCol = vec4(mix(uColA, uColB, aData.z), edge * ends * tw * uAlpha * smoothstep(1.2, 5.0, -mv.z));
          gl_PointSize = min(64.0, aData.y * uPixel / max(-mv.z, 0.5));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uStreak, uAngle;
        varying vec4 vCol;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float c = cos(uAngle), s = sin(uAngle);
          p = mat2(c, -s, s, c) * p;
          p.y *= 1.0 + uStreak * 4.0;
          float a = smoothstep(0.5, 0.12, length(p)) * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
        }
      `,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
  }

  update(dt: number, camera: THREE.Vector3, focus: THREE.Vector3): void {
    this.time += dt;
    this.off.x += this.wind.x * dt;
    this.off.z += this.wind.y * dt;
    this.off.y += this.rise * dt;
    this.u.uTime.value = this.time;
    // die Wolke liegt vor der Kamera, nicht zur Hälfte hinter ihr
    (this.u.uCenter.value as THREE.Vector3).set(camera.x * 0.35 + focus.x * 0.65, 0, camera.z * 0.35 + focus.z * 0.65);
    this.u.uAlpha.value = this.alpha;
    this.u.uStreak.value = this.streak;
    // Windrichtung auf dem Bildschirm (grob) für die Streifen
    const vx = focus.x - camera.x;
    const vz = focus.z - camera.z;
    const l = Math.hypot(vx, vz) || 1;
    const side = (this.wind.y * vx - this.wind.x * vz) / l;
    this.u.uAngle.value = Math.atan2(side, -this.rise);
  }
}

// ================================================================ Streuen & Instanzen
export interface Spot {
  x: number;
  z: number;
  r: number;
}

/** Zufällige freie Plätze im Ring zwischen rMin und rMax. */
export function scatter(rng: () => number, count: number, rMin: number, rMax: number, placed: Spot[], radius: number, ok: (x: number, z: number) => boolean = () => true): Spot[] {
  const out: Spot[] = [];
  for (let tries = 0; out.length < count && tries < count * 30; tries++) {
    const a = rng() * TAU;
    const rr = Math.sqrt(rMin * rMin + rng() * (rMax * rMax - rMin * rMin));
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    if (!ok(x, z)) continue;
    if (placed.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.r + radius) ** 2)) continue;
    const s = { x, z, r: radius };
    out.push(s);
    placed.push(s);
  }
  return out;
}

export interface Inst {
  x: number;
  y: number;
  z: number;
  sx?: number;
  sy?: number;
  sz?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  color?: number;
  /** Helligkeitsfaktor der Farbe */
  k?: number;
}

export function instanced(scene: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, list: Inst[], shadows = true): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const d = new THREE.Object3D();
  d.rotation.order = 'YXZ';
  const c = new THREE.Color();
  list.forEach((it, i) => {
    d.position.set(it.x, it.y, it.z);
    d.rotation.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0);
    d.scale.set(it.sx ?? 1, it.sy ?? it.sx ?? 1, it.sz ?? it.sx ?? 1);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    if (it.color !== undefined) mesh.setColorAt(i, c.setHex(it.color).multiplyScalar(it.k ?? 1));
  });
  mesh.count = list.length;
  mesh.castShadow = shadows;
  mesh.receiveShadow = shadows;
  scene.add(mesh);
  return mesh;
}

/** Standard-Material, dessen eigene Farbe zusätzlich leuchtet (auch je Instanz). */
export function glowing(params: THREE.MeshStandardMaterialParameters, glow: number, pulse?: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial(params);
  const strength = { value: glow };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = strength;
    sh.uniforms.uPulse = pulse ?? { value: 0 };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;\nuniform float uPulse;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uGlow * (1.0 + uPulse);');
  };
  mat.customProgramCacheKey = () => 'wglow';
  return mat;
}

/** Vertexfarben nach einer Funktion setzen (für zusammengefügte Modelle). */
export function paint(geo: THREE.BufferGeometry, fn: (c: THREE.Color, x: number, y: number, z: number, ny: number) => void): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(c, pos.getX(i), pos.getY(i), pos.getZ(i), nrm.getY(i));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

// ================================================================ Arenaboden
export interface ArenaOpts {
  tint: number;
  glow: number;
  glowPower: number;
  roughness: number;
  /** Farbe, die vom Rand her überwächst */
  edge: number;
  /** zusätzliches GLSL nach der Grundfarbe (vFW = Weltposition xz, diffuseColor) */
  surface?: string;
  emissive?: string;
  time: { value: number };
}

export function arenaFloor(scene: THREE.Scene, detail: THREE.Texture, o: ArenaOpts): THREE.MeshStandardMaterial {
  const floorR = ARENA_RADIUS + 2.6;
  const tex = makeArenaTextures(floorR);
  const geo = new THREE.CircleGeometry(floorR, 96);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: tex.normal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    emissiveMap: tex.glow,
    emissive: new THREE.Color(o.glow),
    emissiveIntensity: o.glowPower,
    color: o.tint,
    roughness: o.roughness,
    metalness: 0.04,
  });
  const e = new THREE.Color(o.edge);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tFDetail = { value: detail };
    sh.uniforms.uTime = o.time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFW = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vFW;\nuniform sampler2D tFDetail;\nuniform float uTime;\n${SHADER_NOISE}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        {
          float n = texture2D(tFDetail, vec2(atan(vFW.y, vFW.x) * 0.6, 0.3)).b * 2.4 + texture2D(tFDetail, vFW * 0.08).r * 1.2;
          if (length(vFW) > ${(ARENA_RADIUS + 0.2).toFixed(2)} + n) discard;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float rr = length(vFW);
          float fine = texture2D(tFDetail, vFW * 0.31).r - 0.5;
          diffuseColor.rgb *= 1.0 + fine * 0.22;
          float wear = smoothstep(${(ARENA_RADIUS - 2.5).toFixed(1)}, ${(ARENA_RADIUS + 2.5).toFixed(1)}, rr);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${e.r.toFixed(3)}, ${e.g.toFixed(3)}, ${e.b.toFixed(3)}), clamp(wear * (0.35 + texture2D(tFDetail, vFW * 0.15).g * 1.1), 0.0, 1.0));
        }
        ${o.surface ?? ''}`,
      )
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive ?? ''}`);
  };
  mat.customProgramCacheKey = () => 'warena';
  const floor = new THREE.Mesh(geo, mat);
  floor.position.y = 0.03;
  floor.receiveShadow = true;
  scene.add(floor);
  return mat;
}

/** Plätze der zehn Säulen rund um die Arena (wie in der Heide). */
export function pillarRing(): { x: number; z: number; a: number; h: number }[] {
  const heights = [4.6, 2.1, 4.1, 1.3, 3.6, 4.8, 0.9, 3.1, 4.3, 1.8];
  return heights.map((h, i) => {
    const a = (i / 10) * TAU + 0.32;
    return { x: Math.cos(a) * 18.6, z: Math.sin(a) * 18.6, a, h };
  });
}
