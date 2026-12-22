import * as THREE from 'three';
import { bushGeometry, boulderGeometry, firCrown, firTrunk, flowerGeometry, foliageMaterial, oakCrown, oakTrunk, plantMesh, type Plant } from '../flora';
import { TAU, clamp, lerp, smoothstep } from '../math';
import { fbm, mulberry32, valueNoise } from '../noise';
import { makeLook, type Look } from '../render/look';
import { Room } from '../render/room';
import { makeFlame } from '../scenery';
import { makeSky, type SkyState } from '../sky';
import { makeGlowTexture } from '../textures';
import { detailed, jitterGeometry } from '../world';
import type { WorldId } from './defs';
import { colossusGeometry, iceClusterGeometry } from './frost';
import { glowing, instanced, paint, SHADER_NOISE, type Inst } from './kit';
import { CAP_COLORS, capGeometry, capMaterial, stemGeometry } from './moor';

/** Schwebende Inseln für die Weltenwahl – ein kleines Stück jeder Welt über einem Wolkenmeer. */
export interface Diorama {
  room: Room;
  group: THREE.Group;
}

const RADIUS = 6;
const c = (hex: number, k = 1): THREE.Color => new THREE.Color(hex).multiplyScalar(k);

interface Scenery {
  sunDir: [number, number, number];
  sun: THREE.Color;
  sunPower: number;
  hemi: [number, number, number];
  rim: [number, number];
  sky: SkyState;
  /** Wolkenmeer: Schatten, Licht, Tiefe */
  sea: [THREE.Color, THREE.Color, THREE.Color];
  look: Partial<Look>;
}

const SCENES: Record<WorldId, Scenery> = {
  zwielicht: {
    sunDir: [0.62, 0.3, -0.72],
    sun: c(0xffbe86),
    sunPower: 4.4,
    hemi: [0x9ab4ff, 0x3a2a34, 1],
    rim: [0x6a9cff, 0.9],
    sky: { top: c(0x101c4c), mid: c(0x3c4a94), cool: c(0x5a6aa8), warm: c(0xffa470), band: c(0xff6a3c, 0.7), disc: c(0xffc890), moon: 0, stars: 0.45, aurora: 0.1, cover: 0.42, cloudDark: c(0x343a68), cloudLit: c(0xffa078, 1.15) },
    sea: [c(0x3c3f74), c(0xffb08a, 1.05), c(0x1c2350)],
    look: { shaft: c(0xffa878), shaftPower: 0.5, rays: c(0xffb888), raysPower: 0.8 },
  },
  glut: {
    sunDir: [0.5, 0.34, -0.8],
    sun: c(0xff9a62),
    sunPower: 3.2,
    hemi: [0xffa27c, 0x5a1a10, 1.35],
    rim: [0xff6a34, 2.2],
    sky: { top: c(0x0e0306), mid: c(0x3a0d0a), cool: c(0x4a170e), warm: c(0xff5a20), band: c(0xff3a0c), disc: c(0xff8040), moon: 0, stars: 0.1, aurora: 0, cover: 0.68, cloudDark: c(0x1a0808), cloudLit: c(0xff5a24, 1) },
    sea: [c(0x160707), c(0xf05a28, 0.5), c(0xff3a08, 0.2)],
    look: { shaft: c(0xff6a30), shaftPower: 0.4, rays: c(0xff7038), raysPower: 0.6, bloom: 1.25 },
  },
  frost: {
    sunDir: [-0.5, 0.42, -0.76],
    sun: c(0xc4dcff),
    sunPower: 3.4,
    hemi: [0x8ab4ff, 0x2c3a5e, 1.05],
    rim: [0x5affc8, 0.7],
    sky: { top: c(0x030a24), mid: c(0x10306c), cool: c(0x2c5c94), warm: c(0x7cb4e4), band: c(0x3c78c0, 0.6), disc: c(0xf4f8ff), moon: 1, stars: 1, aurora: 1.1, cover: 0.24, cloudDark: c(0x14264c), cloudLit: c(0x8ab4e8) },
    sea: [c(0x1c3664), c(0xa8c8f4, 0.9), c(0x0c1c40)],
    look: { shaft: c(0x9cc4ff), shaftPower: 0.4, rays: c(0xa8ccff), raysPower: 0.45 },
  },
  moor: {
    sunDir: [-0.55, 0.4, -0.73],
    sun: c(0x8af0cc),
    sunPower: 1.9,
    hemi: [0x5ac8b0, 0x2a1848, 0.8],
    rim: [0xb060ff, 1.3],
    sky: { top: c(0x04040f), mid: c(0x0c2430), cool: c(0x123f44), warm: c(0x2f9a80), band: c(0x1c8a70, 0.5), disc: c(0xc8fff0), moon: 1, stars: 0.8, aurora: 0.6, cover: 0.5, cloudDark: c(0x081a20), cloudLit: c(0x40a890, 0.8) },
    sea: [c(0x0a2228), c(0x3aa890, 0.75), c(0x241048)],
    look: { shaft: c(0x70e8c0), shaftPower: 0.5, rays: c(0x80f0d0), raysPower: 0.4, bloom: 1.25 },
  },
};

// ================================================================ Inselkörper
interface Isle {
  rim(a: number): number;
  height(x: number, z: number): number;
}

function makeIsle(seed: number, bumps: number, carve: (x: number, z: number) => number): Isle {
  const rim = (a: number): number => RADIUS + Math.sin(a * 3 + seed) * 0.38 + Math.sin(a * 5 + seed * 2.3) * 0.26 + (valueNoise(Math.cos(a) * 3 + seed, Math.sin(a) * 3) - 0.5) * 0.7;
  return {
    rim,
    height(x, z) {
      const edge = clamp(1 - Math.hypot(x, z) / rim(Math.atan2(z, x)), 0, 1);
      return (fbm(x * 0.42 + seed, z * 0.42, 3, seed) - 0.42) * bumps * smoothstep(0, 0.35, edge) - (1 - smoothstep(0, 0.07, edge)) * 0.28 - carve(x, z);
    },
  };
}

/** Oberseite als Gitter aus Ringen; `shade` malt die Flächen. */
function topGeometry(isle: Isle, shade: (col: THREE.Color, x: number, z: number, h: number, slope: number) => void): THREE.BufferGeometry {
  const rings = 56;
  const segs = 128;
  const pos: number[] = [0, isle.height(0, 0), 0];
  const idx: number[] = [];
  for (let r = 1; r <= rings; r++)
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * TAU;
      const d = (r / rings) * isle.rim(a);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      pos.push(x, isle.height(x, z), z);
      const n = (s + 1) % segs;
      const o = 1 + (r - 1) * segs;
      if (r === 1) idx.push(0, 1 + n, 1 + s);
      else idx.push(o + s, o - segs + s, o - segs + n, o + s, o - segs + n, o + n);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const p = g.attributes.position;
  const nrm = g.attributes.normal;
  const col = new Float32Array(p.count * 3);
  const k = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    shade(k, p.getX(i), p.getZ(i), p.getY(i), 1 - nrm.getY(i));
    k.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Unterseite: zerklüfteter Fels, der in Zapfen ausläuft. */
function underGeometry(isle: Isle, seed: number, rock: THREE.Color, glow?: THREE.Color): THREE.BufferGeometry {
  const rows = 44;
  const segs = 128;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const k = new THREE.Color();
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * TAU;
      const nx = Math.cos(a) * 2.4;
      const nz = Math.sin(a) * 2.4;
      const ridge = 1 - Math.abs(fbm(nx * 1.5 + seed, nz * 1.5 + t * 2.4, 4, seed) - 0.5) * 2;
      const spur = fbm(nx * 1.1 + 9, nz * 1.1 + seed, 3, seed + 5);
      const body = Math.pow(Math.max(0, 1 - Math.pow(t, 0.8 + spur * 1.5)), 0.72);
      const r = isle.rim(a) * lerp(1, body * (0.74 + ridge * 0.4), smoothstep(0, 0.1, t));
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y0 = isle.height(Math.cos(a) * isle.rim(a), Math.sin(a) * isle.rim(a));
      const y = j === 0 ? y0 : y0 - t * (5.2 + spur * 5) - (valueNoise(nx * 6, nz * 6 + t * 9) - 0.5) * 0.4;
      pos.push(x, y, z);
      // Gesteinsschichten, unten dunkler
      const layer = 0.78 + 0.34 * Math.sin(y * 5.5 + spur * 9);
      k.copy(rock).multiplyScalar(layer * (0.62 + ridge * 0.6) * (1 - t * 0.45));
      if (glow && ridge > 0.93) k.lerp(glow, (ridge - 0.93) * 9);
      col.push(k.r, k.g, k.b);
      if (j) {
        const n = (s + 1) % segs;
        const o = j * segs;
        idx.push(o - segs + s, o - segs + n, o + s, o - segs + n, o + n, o + s);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ================================================================ Wolkenmeer und Wasserfälle
function cloudSea(scene: THREE.Scene, room: Room, s: Scenery): void {
  const mat = new THREE.ShaderMaterial({
    fog: false,
    uniforms: { uTime: room.time, uDark: { value: s.sea[0] }, uLit: { value: s.sea[1] }, uDeep: { value: s.sea[2] }, uFar: { value: s.sky.cool }, uFarSun: { value: s.sky.warm }, uSun: { value: new THREE.Vector3(...s.sunDir).normalize() } },
    vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */ `
      varying vec3 vW;
      uniform float uTime;
      uniform vec3 uDark, uLit, uDeep, uFar, uFarSun, uSun;
      ${SHADER_NOISE}
      float puff(vec2 p) {
        vec2 q = p * 0.055 + vec2(uTime * 0.006, uTime * 0.0035);
        q += (vec2(wNoise(q * 1.7 + 3.0), wNoise(q * 1.7 + 19.0)) - 0.5) * 0.4;
        // Quellwolken: runde Buckel statt Schlieren
        float big = wFbm(q * 0.8);
        float puffs = 1.0 - abs(wNoise(q * 3.1 + 5.0) * 2.0 - 1.0);
        float fine = 1.0 - abs(wNoise(q * 7.3 + 11.0) * 2.0 - 1.0);
        float n = big * 0.68 + puffs * 0.22 + fine * 0.1;
        return smoothstep(0.26, 0.82, n);
      }
      void main() {
        vec2 p = vW.xz;
        float d = length(p);
        float h = puff(p);
        vec2 toSun = normalize(uSun.xz);
        // dem Licht zugewandte Flanken hell, abgewandte dunkel
        float slope = h - puff(p + toSun * 2.6);
        float lit = clamp(0.42 + slope * 2.1, 0.0, 1.0) * smoothstep(0.1, 0.7, h);
        vec3 col = mix(uDeep, uDark, smoothstep(0.05, 0.5, h));
        col = mix(col, uLit, lit * 0.85);
        vec3 v = normalize(vW - cameraPosition);
        float glow = pow(max(dot(normalize(vec3(v.x, 0.0, v.z)), vec3(toSun.x, 0.0, toSun.y)), 0.0), 5.0);
        col += uLit * glow * h * 0.22;
        col = mix(col, mix(uFar, uFarSun, glow * 0.8), smoothstep(60.0, 420.0, d));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.CircleGeometry(900, 64).rotateX(-Math.PI / 2), mat);
  m.position.y = -13;
  m.frustumCulled = false;
  scene.add(m);
}

/** Wolkenfetzen, die unter der Insel vorbeiziehen */
function drifting(scene: THREE.Scene, room: Room, s: Scenery, seed: number): void {
  const n = 16;
  const rng = mulberry32(seed);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = new THREE.PlaneGeometry(1, 1).index;
  geo.setAttribute('position', new THREE.PlaneGeometry(1, 1).attributes.position);
  const at = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) at.set([rng() * TAU, 7.5 + rng() * 6, -8.5 + rng() * 4, 3.5 + rng() * 4.5], i * 4);
  geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: { uTime: room.time, uDark: { value: s.sea[0] }, uLit: { value: s.sea[1] }, uSun: { value: new THREE.Vector3(...s.sunDir).normalize() } },
    vertexShader: /* glsl */ `
      attribute vec4 aAt;
      uniform float uTime;
      uniform vec3 uSun;
      varying vec2 vQ;
      varying float vR;
      varying vec2 vL;
      void main() {
        float a = aAt.x + uTime * 0.012;
        vec4 mv = viewMatrix * vec4(cos(a) * aAt.y, aAt.z, sin(a) * aAt.y, 1.0);
        mv.xy += position.xy * vec2(aAt.w * 1.7, aAt.w * 0.72);
        vQ = position.xy * 2.0;
        vR = aAt.x * 7.0;
        vL = (viewMatrix * vec4(uSun, 0.0)).xy;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vQ;
      varying float vR;
      varying vec2 vL;
      uniform float uTime;
      uniform vec3 uDark, uLit;
      ${SHADER_NOISE}
      float dens(vec2 q) { return wFbm(q * vec2(1.7, 1.1) + vR + uTime * 0.02) + (1.0 - dot(q, q)) * 0.75 - 0.92; }
      void main() {
        float d = dens(vQ);
        float a = smoothstep(0.0, 0.42, d) * (1.0 - smoothstep(0.55, 1.0, length(vQ)));
        if (a < 0.01) discard;
        float lit = clamp(0.45 + (d - dens(vQ + vL * 0.35)) * 1.9, 0.0, 1.0);
        gl_FragColor = vec4(mix(uDark, uLit, lit), a * 0.75);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  geo.instanceCount = n;
  m.frustumCulled = false;
  m.renderOrder = 6;
  scene.add(m);
}

interface FallOpts {
  /** Winkel am Inselrand */
  a: number;
  width: number;
  color: THREE.Color;
  foam: THREE.Color;
  speed: number;
  /** glüht (Lava) oder scheint durch (Wasser) */
  solid: boolean;
}

/** Wasser oder Lava stürzt über den Rand und zerstäubt in der Tiefe. */
function fall(group: THREE.Group, room: Room, isle: Isle, o: FallOpts): void {
  const R = isle.rim(o.a);
  const dir = new THREE.Vector3(Math.cos(o.a), 0, Math.sin(o.a));
  const y0 = isle.height(dir.x * R * 0.97, dir.z * R * 0.97) + 0.05;
  const curve = new THREE.CatmullRomCurve3([
    dir.clone().multiplyScalar(R * 0.86).setY(isle.height(dir.x * R * 0.86, dir.z * R * 0.86) + 0.05),
    dir.clone().multiplyScalar(R * 0.97).setY(y0),
    dir.clone().multiplyScalar(R + 0.35).setY(y0 - 0.45),
    dir.clone().multiplyScalar(R + 0.62).setY(y0 - 2.2),
    dir.clone().multiplyScalar(R + 0.75).setY(y0 - 5),
    dir.clone().multiplyScalar(R + 0.8).setY(y0 - 8.5),
  ]);
  const side = new THREE.Vector3(-dir.z, 0, dir.x);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const N = 60;
  const M = 10;
  const p = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    curve.getPointAt(i / N, p);
    for (let j = 0; j <= M; j++) {
      const u = j / M - 0.5;
      const w = o.width * (1 + (i / N) * 0.35);
      const bulge = Math.cos(u * Math.PI) * 0.12;
      pos.push(p.x + side.x * u * w + dir.x * bulge, p.y + Math.cos(u * Math.PI) * 0.03, p.z + side.z * u * w + dir.z * bulge);
      uv.push(u + 0.5, i / N);
      if (i && j) {
        const q = i * (M + 1) + j;
        idx.push(q, q - 1, q - M - 1, q - 1, q - M - 2, q - M - 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: room.time, uCol: { value: o.color }, uFoam: { value: o.foam } },
    vertexShader: 'varying vec2 vU; void main() { vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vU;
      uniform float uTime;
      uniform vec3 uCol, uFoam;
      ${SHADER_NOISE}
      void main() {
        float t = uTime * ${o.speed.toFixed(2)};
        float n = wNoise(vec2(vU.x * 9.0, vU.y * 7.0 - t)) * 0.6 + wNoise(vec2(vU.x * 23.0, vU.y * 15.0 - t * 1.8)) * 0.4;
        float edge = smoothstep(0.0, 0.22, vU.x + (n - 0.5) * 0.25) * smoothstep(0.0, 0.22, 1.0 - vU.x + (n - 0.5) * 0.25);
        float tail = 1.0 - smoothstep(0.42, 1.0, vU.y + (n - 0.5) * 0.4);
        float streak = smoothstep(${o.solid ? '0.35, 0.8' : '0.42, 0.75'}, n);
        vec3 col = mix(uCol, uFoam, streak);
        float a = edge * tail * ${o.solid ? '1.0' : '(0.45 + streak * 0.5)'};
        gl_FragColor = vec4(col, a);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 3;
  m.frustumCulled = false;
  group.add(m);
}

// ================================================================ Grasbüschel
function tufts(group: THREE.Group, isle: Isle, rng: () => number, count: number, colors: number[], size: number, ok: (x: number, z: number, r: number) => boolean): void {
  const pos: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4;
    const lean = 0.12 + (i % 3) * 0.1;
    const h = 0.32 + (i % 4) * 0.07;
    const w = 0.028;
    const x = Math.cos(a) * 0.05;
    const z = Math.sin(a) * 0.05;
    const sx = Math.cos(a + 1.57) * w;
    const sz = Math.sin(a + 1.57) * w;
    pos.push(x - sx, 0, z - sz, x + sx, 0, z + sz, x + Math.cos(a) * lean, h, z + Math.sin(a) * lean);
    col.push(0.34, 0.34, 0.34, 0.34, 0.34, 0.34, 1.35, 1.35, 1.35);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // Halme wie der Boden beleuchten
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), count);
  const d = new THREE.Object3D();
  const k = new THREE.Color();
  let n = 0;
  for (let i = 0; i < count * 3 && n < count; i++) {
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * isle.rim(a) * 0.985;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (!ok(x, z, r)) continue;
    d.position.set(x, isle.height(x, z) - 0.02, z);
    d.rotation.set(0, rng() * TAU, 0);
    d.scale.setScalar(size * (0.65 + rng() * 0.7));
    d.updateMatrix();
    m.setMatrixAt(n, d.matrix);
    m.setColorAt(n, k.setHex(colors[Math.floor(rng() * colors.length)]).multiplyScalar(0.7 + rng() * 0.6));
    n++;
  }
  m.count = n;
  m.receiveShadow = true;
  group.add(m);
}

// ================================================================ Zusammenbau
export function buildDiorama(id: WorldId): Diorama {
  const s = SCENES[id];
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  scene.add(group);
  const rng = mulberry32(id.length * 977 + 5);
  const glowTex = makeGlowTexture();
  const look = makeLook({ aoTint: new THREE.Color(0x0a0c1c), aoPower: 1, bloom: 1.05, haze: 0.03, shaftFall: 0.05, saturation: 1.14, contrast: 1.06, ...s.look });
  const room = new Room(scene, look, new THREE.Vector3(0, 3, 0));
  room.envPower = 0.55;
  room.focus.range = 9;
  room.focus.amount = 0.7;

  // ---- Himmel und Licht
  const sky = makeSky();
  const sunDir = new THREE.Vector3(...s.sunDir).normalize();
  sky.set(s.sky, sunDir);
  scene.add(sky.mesh);
  room.tick((t) => (sky.uniforms.uTime.value = t));
  const sun = room.sun(s.sun.getHex(), s.sunPower, sunDir, 9);
  sun.target.position.set(0, 0, 0);
  sun.position.copy(sunDir).multiplyScalar(26);
  scene.add(new THREE.HemisphereLight(...s.hemi));
  const rimLight = new THREE.DirectionalLight(...s.rim);
  rimLight.position.set(-sunDir.x * 6, 2.5, -sunDir.z * 6);
  scene.add(rimLight);
  cloudSea(scene, room, s);
  drifting(scene, room, s, id.length * 31);

  const std = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, k = 1, ry = 0): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.setScalar(k);
    m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const halo = (color: number, x: number, y: number, z: number, size: number, opacity = 0.5) => {
    const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity }));
    h.position.set(x, y, z);
    h.scale.setScalar(size);
    group.add(h);
    return h;
  };
  const near = (x: number, z: number, px: number, pz: number, r: number): number => 1 - smoothstep(r * 0.55, r, Math.hypot(x - px, z - pz));
  const spread = (count: number, r0: number, r1: number, fn: (x: number, z: number, i: number) => void) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + rng() * 0.5;
      const r = r0 + rng() * (r1 - r0);
      fn(Math.cos(a) * r, Math.sin(a) * r, i);
    }
  };
  const island = (isle: Isle, rock: number, shade: Parameters<typeof topGeometry>[1], glow?: THREE.Color) => {
    const mat = detailed(std(0xffffff, { vertexColors: true, roughness: 0.92 }), 0.5, 1, 0.8);
    add(topGeometry(isle, shade), mat);
    add(underGeometry(isle, id.length * 3, new THREE.Color(rock), glow), detailed(std(0xffffff, { vertexColors: true, roughness: 0.95 }), 0.34, 1, 1.1));
    // Brocken im Umkreis
    const geo = boulderGeometry(id.length);
    const stoneMat = detailed(std(rock, { roughness: 0.95 }), 0.5);
    for (let i = 0; i < 11; i++) {
      const a = rng() * TAU;
      const r = 6.6 + rng() * 2.6;
      const y0 = -1.2 - rng() * 4.6;
      const m = add(geo, stoneMat, Math.cos(a) * r, y0, Math.sin(a) * r, 0.16 + rng() * 0.42, rng() * TAU);
      room.tick((t) => {
        m.position.y = y0 + Math.sin(t * 0.6 + i * 1.7) * 0.22;
        m.rotation.y = t * 0.12 * (i % 2 ? 1 : -1) + i;
      });
    }
  };
  const campfire = (x: number, y: number, z: number, k: number) => {
    const f = makeFlame(0.75 * k, 1.15 * k, x * 3, room.time);
    f.position.set(x, y, z);
    group.add(f);
    const log = std(0x3a2a20, { roughness: 1 });
    for (let i = 0; i < 4; i++) add(new THREE.CylinderGeometry(0.04, 0.05, 0.55, 7).rotateZ(1.25), log, x, y + 0.06, z, k, i * 0.8);
    room.lamp(x, y + 0.5, z, 0xff8a3c, 3.4 * k, 1.8, 1);
  };

  if (id === 'zwielicht') {
    const isle = makeIsle(2, 1.5, (x, z) => near(x, z, 0, 0, 3.6) * 0.18 + near(x, z, 3.1, 2.6, 1.7) * 0.34);
    const pond = near;
    island(isle, 0x5a5468, (k, x, z, h, slope) => {
      const n = fbm(x * 1.1, z * 1.1, 3, 9);
      k.setHex(0x3c5a34).lerp(c(0x6a7a3c), n).lerp(c(0x8a7a50), clamp(near(x, z, 0, 0, 3.3) * 0.7 + slope * 2, 0, 1));
      if (pond(x, z, 3.1, 2.6, 1.7) > 0.4) k.setHex(0x4a4436);
      k.multiplyScalar(0.85 + h * 0.2);
    });
    // Steinkreis mit dem Schwert
    const stoneMat = detailed(std(0x9a94a8), 0.6);
    const flat = add(new THREE.CylinderGeometry(2.05, 2.2, 0.24, 48), detailed(std(0x6e697c, { roughness: 0.7 }), 0.7), 0, isle.height(0, 0) + 0.02, 0);
    flat.castShadow = false;
    const y0 = isle.height(0, 0);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU;
      const h = i % 4 === 1 ? 0.9 : 2;
      const m = add(jitterGeometry(new THREE.BoxGeometry(0.5, h, 0.4, 3, 8, 3), 0.12, i, 2.2), stoneMat, Math.cos(a) * 2.5, y0 + h / 2 - 0.05, Math.sin(a) * 2.5, 1, -a + Math.PI / 2);
      m.rotation.z = (rng() - 0.5) * 0.14;
      if (i === 5 || i === 6) add(jitterGeometry(new THREE.BoxGeometry(0.5, 0.36, 2.05, 3, 3, 8), 0.1, 20 + i, 2), stoneMat, Math.cos(a + 0.35) * 2.4, y0 + 2.08, Math.sin(a + 0.35) * 2.4, 1, -a - 0.35).visible = i === 5;
    }
    const blade = add(new THREE.ConeGeometry(0.1, 1.9, 4).rotateX(Math.PI).scale(1, 1, 0.45), std(0xe4ecff, { metalness: 0.95, roughness: 0.18, emissive: 0x3c58a0, emissiveIntensity: 0.8 }), 0, y0 + 0.98, 0);
    blade.rotation.y = 0.5;
    const gold = std(0xe8b85c, { metalness: 0.95, roughness: 0.25 });
    add(new THREE.BoxGeometry(0.72, 0.09, 0.12), gold, 0, y0 + 1.94, 0, 1, 0.5);
    add(new THREE.CylinderGeometry(0.045, 0.045, 0.42, 10), std(0x5a2a24), 0, y0 + 2.16, 0);
    add(new THREE.SphereGeometry(0.085, 16, 12), gold, 0, y0 + 2.42, 0);
    halo(0x9ab8ff, 0, y0 + 1.2, 0, 2.6, 0.22);
    room.lamp(0, y0 + 1, 0, 0x8ab0ff, 3, 0.8);
    // Teich, der über den Rand fällt
    const water = std(0x1c3a5c, { roughness: 0.04, metalness: 0.5 });
    add(new THREE.CircleGeometry(1.45, 40).rotateX(-Math.PI / 2), water, 3.1, isle.height(3.1, 2.6) + 0.22, 2.6).castShadow = false;
    fall(group, room, isle, { a: Math.atan2(2.6, 3.1), width: 0.85, color: c(0x5a86b8, 0.8), foam: c(0xe8f0ff, 1.1), speed: 1.5, solid: false });
    // Bäume, Büsche, Blumen, Gras
    const firs: Plant[] = [];
    const oaks: Plant[] = [];
    const firT: Plant[] = [];
    const oakT: Plant[] = [];
    spread(17, 3.7, 5.2, (x, z, i) => {
      if (Math.hypot(x - 3.1, z - 2.6) < 1.9) return;
      const y = isle.height(x, z) - 0.03;
      const ry = rng() * TAU;
      if (i % 3 === 1) {
        const p = { x, y, z, s: 0.26 + rng() * 0.08, ry };
        oaks.push({ ...p, color: [0xc46a28, 0xa8842c, 0x5a7a34][i % 3], k: 0.9 + rng() * 0.3 });
        oakT.push({ ...p, color: 0x5a4636 });
      } else {
        const p = { x, y, z, s: 0.24 + rng() * 0.14, ry };
        firs.push({ ...p, color: rng() < 0.5 ? 0x2c6248 : 0x3a7450, k: 0.9 + rng() * 0.4 });
        firT.push({ ...p, color: 0x4a3830 });
      }
    });
    const bark = detailed(std(0xffffff, { roughness: 1 }), 1.2, 0.4);
    plantMesh(group, firCrown(0), foliageMaterial({ kind: 'fir', glow: 0.6, flutter: 0.02 }), firs);
    plantMesh(group, firTrunk(), { mat: bark }, firT);
    plantMesh(group, oakCrown(1), foliageMaterial({ kind: 'leaf', glow: 0.8, flutter: 0.045 }), oaks);
    plantMesh(group, oakTrunk(1), { mat: bark }, oakT);
    const bushes: Plant[] = [];
    const flowers: Plant[] = [];
    spread(12, 3, 5.4, (x, z) => bushes.push({ x, y: isle.height(x, z) - 0.05, z, s: 0.3 + rng() * 0.2, ry: rng() * TAU, color: 0x4a6a38 }));
    spread(46, 2.8, 5.6, (x, z, i) => flowers.push({ x, y: isle.height(x, z), z, s: 0.55 + rng() * 0.3, ry: rng() * TAU, color: [0xe88ab8, 0xf0d070, 0x9a8af0][i % 3] }));
    plantMesh(group, bushGeometry(0), foliageMaterial({ kind: 'leaf', flutter: 0.05 }), bushes);
    plantMesh(group, flowerGeometry(), foliageMaterial({ kind: 'flower', flutter: 0.02, emissive: 0.2 }), flowers, false);
    tufts(group, isle, rng, 3400, [0x4a7038, 0x6a7c38, 0x8a8440, 0x3c6440], 0.62, (x, z, r) => r > 2.35 && Math.hypot(x - 3.1, z - 2.6) > 1.45);
    campfire(-1.7, isle.height(-1.7, 3.6), 3.6, 0.7);
  } else if (id === 'glut') {
    const cone = { x: -1.2, z: -1.4 };
    const river = [
      [-0.5, -0.4],
      [0.5, 0.7],
      [1.1, 1.8],
      [2.3, 2.9],
      [3.3, 4.3],
      [4.2, 5.6],
    ];
    const toRiver = (x: number, z: number): number => {
      let best = 99;
      for (let i = 1; i < river.length; i++) {
        const [ax, az] = river[i - 1];
        const [bx, bz] = river[i];
        const t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
        best = Math.min(best, Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t));
      }
      return best + (valueNoise(x * 2.3, z * 2.3) - 0.5) * 0.25;
    };
    const base = makeIsle(5, 1.3, () => 0);
    const isle: Isle = {
      rim: base.rim,
      height(x, z) {
        const d = Math.hypot(x - cone.x, z - cone.z);
        const rough = 1 + (fbm(x * 1.6, z * 1.6, 3, 4) - 0.5) * 0.7;
        const mountain = Math.max(0, 3.7 * Math.exp(-d * 0.72) * rough - Math.max(0, 0.8 - d) * 2.2);
        const chan = 1 - smoothstep(0.2, 0.62, toRiver(x, z));
        return base.height(x, z) + mountain * (1 - chan * 0.12) - chan * 0.24;
      },
    };
    island(
      isle,
      0x3a2c2c,
      (k, x, z, _h, slope) => {
        const n = fbm(x * 1.4, z * 1.4, 3, 2);
        k.setHex(0x2a2224).lerp(c(0x5a4642), n * 0.8).lerp(c(0x181214), clamp(slope * 1.6, 0, 0.8));
        const hot = 1 - smoothstep(0.3, 0.8, toRiver(x, z));
        k.lerp(c(0x5a1c0c), hot * 0.7);
      },
      c(0xff4a10, 1.2),
    );
    const lavaMat = new THREE.ShaderMaterial({
      uniforms: { uTime: room.time },
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec3 vP;
        uniform float uTime;
        ${SHADER_NOISE}
        void main() {
          vec2 p = vP.xz * 1.5 - vec2(0.35, 0.55) * uTime * 0.28;
          p += (vec2(wNoise(p * 1.3), wNoise(p * 1.3 + 9.0)) - 0.5) * 0.8;
          float n = wFbm(p * 1.6);
          float crust = smoothstep(0.5, 0.68, n);
          vec3 hot = mix(vec3(1.0, 0.2, 0.02), vec3(1.0, 0.68, 0.2), smoothstep(0.52, 0.24, n));
          gl_FragColor = vec4(mix(hot * 2.3, vec3(0.16, 0.03, 0.01), crust), 1.0);
        }`,
    });
    // Lavastrom: Band entlang des Betts
    const curve = new THREE.CatmullRomCurve3([[-0.95, -1.05], ...river].map(([x, z]) => new THREE.Vector3(x, isle.height(x, z) + 0.12, z)));
    const flow = new THREE.TubeGeometry(curve, 80, 0.42, 10);
    const fp = flow.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i);
      const z = fp.getZ(i);
      fp.setY(i, isle.height(x, z) + 0.13 - Math.max(0, toRiver(x, z) - 0.2) * 0.35);
    }
    add(flow, lavaMat).castShadow = false;
    add(new THREE.CircleGeometry(0.62, 28).rotateX(-Math.PI / 2), lavaMat, cone.x, isle.height(cone.x, cone.z) + 0.55, cone.z).castShadow = false;
    add(new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2), lavaMat, -3.6, isle.height(-3.6, 2.4) + 0.06, 2.4).castShadow = false;
    const mouth = halo(0xff5a10, cone.x, isle.height(cone.x, cone.z) + 1.2, cone.z, 3.4, 0.55);
    room.tick((t) => mouth.scale.setScalar(3.4 + Math.sin(t * 3) * 0.3));
    fall(group, room, isle, { a: Math.atan2(5.6, 4.2), width: 0.95, color: c(0xff3208, 1.5), foam: c(0xffb040, 2.6), speed: 0.7, solid: true });
    room.lamp(cone.x, isle.height(cone.x, cone.z) + 1.4, cone.z, 0xff6a20, 5, 3, 0.4);
    for (const i of [1, 3, 5]) room.lamp(river[i][0], isle.height(river[i][0], river[i][1]) + 0.5, river[i][1], 0xff5a18, 3.2, 1.7, 0.3);
    room.lamp(-3.6, 0.6, 2.4, 0xff5a18, 3, 1.6, 0.3);
    for (const [a, y] of [
      [0.93, -2.5],
      [0.93, -5],
    ])
      room.lamp(Math.cos(a) * 7, y, Math.sin(a) * 7, 0xff4a10, 4, 2, 0.3);
    // Basaltsäulen, Knochen, kahle Bäume
    const column = new THREE.CylinderGeometry(0.3, 0.32, 1, 6).translate(0, 0.5, 0);
    const basalt = detailed(std(0x4a3c3c, { flatShading: true }), 0.8);
    const cols: Inst[] = [];
    for (const [cx, cz] of [
      [3.6, -2.2],
      [-4.4, -0.4],
      [1.1, -4.4],
    ])
      for (let i = 0; i < 9; i++) {
        const a = i * 1.05;
        const r = i === 0 ? 0 : i < 7 ? 0.56 : 1.05;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        cols.push({ x, y: isle.height(x, z) - 0.2, z, sx: 0.95, sy: 0.7 + rng() * 2, sz: 0.95, ry: 0.5 });
      }
    instanced(group, column, basalt, cols);
    const bone = detailed(std(0xd8c4a0, { roughness: 0.7 }), 1.2, 1, 0.3);
    for (let i = 0; i < 6; i++) {
      const rib = add(new THREE.TorusGeometry(1.05 - Math.abs(i - 2) * 0.12, 0.075, 8, 32, Math.PI * 0.94), bone, -2.7 + i * 0.52, isle.height(-2.7 + i * 0.52, 4) - 0.1, 4.05 - i * 0.12, 1, Math.PI / 2 - 0.15);
      rib.rotation.z = 0.08;
    }
  } else if (id === 'frost') {
    const lake = { x: 1.7, z: 1.9 };
    const isle = makeIsle(9, 1.4, (x, z) => near(x, z, lake.x, lake.z, 2.9) * 0.3);
    island(isle, 0x5a6c94, (k, x, z, _h, slope) => {
      const n = fbm(x * 0.9, z * 0.9, 3, 6);
      k.setHex(0xb8ccf0).lerp(c(0xe8f2ff), n).lerp(c(0x5a6a8c), clamp(slope * 2.4 - 0.1, 0, 0.85));
    });
    const iceMat = std(0x2a6ca8, { roughness: 0.05, metalness: 0.35 });
    iceMat.customProgramCacheKey = () => 'dioramaice';
    iceMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vIc;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvIc = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vIc;\n${SHADER_NOISE}`).replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          vec2 p = vIc.xz * 1.7 + vec2(wNoise(vIc.xz * 2.0), wNoise(vIc.xz * 2.0 + 9.0)) * 0.9;
          float cr = min(abs(wNoise(p) - 0.5), abs(wNoise(p * 1.9 + 7.0) - 0.5) * 1.6);
          float line = 1.0 - smoothstep(0.0, 0.03, cr);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.92, 1.0), line * 0.7);
          totalEmissiveRadiance += vec3(0.25, 0.6, 0.9) * line * 0.35 + vec3(0.0, 0.05, 0.1);
        }`,
      );
    };
    add(new THREE.CircleGeometry(2.45, 56).rotateX(-Math.PI / 2), iceMat, lake.x, isle.height(lake.x, lake.z) + 0.2, lake.z).castShadow = false;
    add(colossusGeometry(), detailed(std(0x8ea4d0, { roughness: 0.7 }), 0.7), -1.5, isle.height(-1.5, -1.8) - 0.2, -1.8, 0.27, 0.5);
    const firs: Plant[] = [];
    const trunks: Plant[] = [];
    spread(20, 3.7, 5.4, (x, z) => {
      if (Math.hypot(x - lake.x, z - lake.z) < 2.8) return;
      const p = { x, y: isle.height(x, z) - 0.03, z, s: 0.22 + rng() * 0.17, ry: rng() * TAU };
      firs.push({ ...p, color: rng() < 0.5 ? 0x1e5a64 : 0x2a6a66 });
      trunks.push({ ...p, color: 0x3a3240 });
    });
    plantMesh(group, firCrown(1), foliageMaterial({ kind: 'fir', sunColor: 0x9cc4ff, glow: 0.35, flutter: 0.015, snow: 1 }), firs);
    plantMesh(group, firTrunk(), { mat: std(0xffffff, { roughness: 1 }) }, trunks);
    const ice = std(0x9cdcff, { roughness: 0.06, metalness: 0.25, emissive: 0x1c70b0, emissiveIntensity: 0.6, flatShading: true });
    const cluster = iceClusterGeometry(3);
    for (const [x, z, k] of [
      [4.3, -0.6, 0.85],
      [-3.8, 2.3, 0.7],
      [2.3, -3.8, 1.15],
      [-0.6, 4.7, 0.5],
      [-4.6, -1.6, 0.6],
    ]) {
      add(cluster, ice, x, isle.height(x, z) - 0.05, z, k, rng() * TAU);
      room.lamp(x, isle.height(x, z) + 0.8 * k, z, 0x4ac8ff, 2.6 * k + 0.6, 1.1);
    }
    // Eiszapfen am Rand
    const drips: Inst[] = [];
    for (let i = 0; i < 90; i++) {
      const a = rng() * TAU;
      const r = isle.rim(a) - 0.12;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const w = 0.05 + rng() * 0.08;
      drips.push({ x, y: isle.height(x, z) - 0.05, z, sx: w, sy: 0.4 + rng() * 1.5, sz: w });
    }
    instanced(group, new THREE.ConeGeometry(1, 1, 7).rotateX(Math.PI).translate(0, -0.5, 0), ice, drips);
    campfire(-1.9, isle.height(-1.9, 2.9), 2.9, 0.85);
    fall(group, room, isle, { a: Math.atan2(lake.z, lake.x), width: 0.9, color: c(0x5aa8e0, 0.8), foam: c(0xe8f8ff, 1.2), speed: 1.3, solid: false });
  } else {
    const pool = { x: 2, z: 2.3 };
    const isle = makeIsle(13, 1.4, (x, z) => near(x, z, pool.x, pool.z, 2.6) * 0.34);
    island(
      isle,
      0x34405a,
      (k, x, z, _h, slope) => {
        const n = fbm(x * 1.2, z * 1.2, 3, 3);
        k.setHex(0x1c4034).lerp(c(0x2c5c40), n).lerp(c(0x2a2838), clamp(slope * 2.2, 0, 0.85));
      },
      c(0x20c8a0, 0.7),
    );
    const water = new THREE.ShaderMaterial({
      uniforms: { uTime: room.time },
      vertexShader: 'varying vec3 vP; varying vec3 vV; void main() { vP = position; vec4 w = modelMatrix * vec4(position, 1.0); vV = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        varying vec3 vP;
        varying vec3 vV;
        uniform float uTime;
        ${SHADER_NOISE}
        void main() {
          vec2 p = vP.xz * 2.4;
          p += (vec2(wNoise(p + uTime * 0.2), wNoise(p + 7.0 - uTime * 0.17)) - 0.5) * 1.2;
          float veil = pow(1.0 - abs(wNoise(p * 1.1) - 0.5) * 2.0, 7.0);
          float fres = pow(1.0 - abs(normalize(vV).y), 3.0);
          vec3 col = vec3(0.01, 0.07, 0.08) + vec3(0.1, 0.95, 0.7) * veil * 0.55 + vec3(0.12, 0.42, 0.4) * fres;
          col += vec3(0.6, 1.0, 0.9) * step(0.985, wNoise(floor(vP.xz * 14.0) + floor(uTime * 1.5))) * 0.8;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    add(new THREE.CircleGeometry(2.2, 48).rotateX(-Math.PI / 2), water, pool.x, isle.height(pool.x, pool.z) + 0.24, pool.z).castShadow = false;
    room.lamp(pool.x, 0.4, pool.z, 0x30ffc0, 3.6, 1);
    fall(group, room, isle, { a: Math.atan2(pool.z, pool.x), width: 0.95, color: c(0x18a890, 0.9), foam: c(0xa0ffe0, 1.5), speed: 1.2, solid: false });
    const stem = stemGeometry();
    const cap = capGeometry();
    const stemMat = detailed(std(0xb8d4cc, { emissive: 0x0c241e }), 1, 0.5, 0.4);
    const pulse = { value: 1 };
    room.tick((t) => (pulse.value = 0.95 + Math.sin(t * 1.4) * 0.18));
    const caps = CAP_COLORS.map((color) => capMaterial({ color, roughness: 0.45, side: THREE.DoubleSide }, 0.6, pulse));
    const shroom = (x: number, z: number, h: number, r: number, k: number) => {
      const y = isle.height(x, z) - 0.06;
      const m = add(stem, stemMat, x, y, z);
      m.scale.set(0.5 + h * 0.22, h, 0.5 + h * 0.22);
      const top = add(cap, caps[k], x, y + h - 0.06, z, 1, rng() * TAU);
      top.scale.set(r, r * 0.95, r);
      room.lamp(x, y + h - 0.35, z, CAP_COLORS[k], r * 2.2 + 0.8, 1.3);
    };
    shroom(-1.5, -1.7, 4.4, 2.6, 0);
    shroom(2.7, -2.4, 2.7, 1.45, 1);
    shroom(-3.9, 1, 2.1, 1.15, 2);
    shroom(-2.2, 3.3, 1.1, 0.8, 1);
    shroom(4.5, -0.1, 1.4, 0.72, 3);
    shroom(0.3, -4.5, 1.7, 0.9, 4);
    shroom(-0.4, 4.7, 0.8, 0.5, 2);
    spread(44, 2.4, 5.6, (x, z, i) => {
      if (Math.hypot(x - pool.x, z - pool.z) < 2) return;
      const k = 0.1 + rng() * 0.17;
      const y = isle.height(x, z) - 0.02;
      const m = add(stem, stemMat, x, y, z);
      m.scale.set(k * 0.9, k * 2.2, k * 0.9);
      add(cap, caps[i % 5], x, y + k * 2.1, z, k * 1.2);
    });
    tufts(group, isle, rng, 2600, [0x1f5a44, 0x2a6a4c, 0x1a4a4a, 0x3a5a6a], 0.6, (x, z) => Math.hypot(x - pool.x, z - pool.z) > 2);
    // Ranken hängen vom Rand
    const vines: Inst[] = [];
    for (let i = 0; i < 70; i++) {
      const a = rng() * TAU;
      const r = isle.rim(a) + 0.02;
      vines.push({ x: Math.cos(a) * r, y: isle.height(Math.cos(a) * r, Math.sin(a) * r), z: Math.sin(a) * r, sx: 0.018 + rng() * 0.02, sy: 0.8 + rng() * 2.8, sz: 0.02 });
    }
    instanced(group, paint(new THREE.CylinderGeometry(1, 0.3, 1, 5, 6).translate(0, -0.5, 0), (k, _x, y) => k.setHex(0x1c4a38).lerp(c(0x40ffc0, 1.4), Math.pow(-y, 6))), glowing({ vertexColors: true, roughness: 0.9 }, 0.35), vines);
  }

  // ---------------- Schwebeteilchen
  const M = { zwielicht: [0xffe2a0, 0x9ad0ff, 0.25, 0.2, 90], glut: [0xff8a20, 0xffd060, 0.9, 0.17, 190], frost: [0xffffff, 0xbcd8ff, -0.6, 0.15, 260], moor: [0x40ffc0, 0xc070ff, 0.3, 0.2, 160] }[id];
  const n = M[4];
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const seed: number[][] = [];
  const a = c(M[0], 1.6);
  const b = c(M[1], 1.6);
  const mixed = new THREE.Color();
  for (let i = 0; i < n; i++) {
    seed.push([rng() * TAU, Math.sqrt(rng()) * RADIUS * 1.15, rng() * 9, 0.5 + rng()]);
    mixed.copy(a).lerp(b, rng()).toArray(col, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  geo.setAttribute('position', attr);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({ map: glowTex, size: M[3], vertexColors: true, transparent: true, depthWrite: false, blending: id === 'frost' ? THREE.NormalBlending : THREE.AdditiveBlending }));
  points.frustumCulled = false;
  group.add(points);
  room.tick((t) => {
    for (let i = 0; i < n; i++) {
      const [ang, r, h, v] = seed[i];
      const y = (((h + t * M[2] * v) % 9) + 9) % 9;
      pos[i * 3] = Math.cos(ang + t * 0.08 * v) * r + Math.sin(t * v + h) * 0.25;
      pos[i * 3 + 1] = y - 0.4;
      pos[i * 3 + 2] = Math.sin(ang + t * 0.08 * v) * r;
    }
    attr.needsUpdate = true;
  });

  return { room, group };
}
