import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU } from '../math';
import { mulberry32 } from '../noise';
import type { PostFX } from '../postfx';
import { makeFlame } from '../scenery';
import { makeGlowTexture } from '../textures';
import { detailed } from '../world';
import { lightField } from './lightField';
import type { Look } from './look';
import { NOISE } from './shaders';
import { pointHeight } from './shared';

/**
 * Baukasten für die Innenräume des Hauptmenüs (Schmiede, Heldenhalle,
 * Reliktkammer): gemauerte Wände mit echten Fensteröffnungen, durch die Licht
 * fällt, polierte Böden, Säulen, Banner, Kerzen und Bücherregale.
 */

export interface Lamp {
  x: number;
  y: number;
  z: number;
  color: number;
  radius: number;
  power: number;
  flicker: number;
}

let pmrem: THREE.PMREMGenerator | null = null;

export class Room {
  readonly time = { value: 0 };
  /** Schärfepunkt der Kamera (amount 0 = alles scharf) */
  readonly focus = { dist: 9, range: 3, amount: 0 };
  /** wie stark sich der Raum in Metall spiegelt */
  envPower = 1;
  private lamps: Lamp[] = [];
  private ticks: ((t: number, dt: number) => void)[] = [];
  private env: THREE.WebGLRenderTarget | null = null;

  constructor(
    readonly scene: THREE.Scene,
    readonly look: Look,
    private eye = new THREE.Vector3(0, 1, 1),
  ) {}

  /** Kleines Licht, das auch den Dunst mitleuchten lässt. */
  lamp(x: number, y: number, z: number, color: number, radius: number, power: number, flicker = 0): Lamp {
    const l = { x, y, z, color, radius, power, flicker };
    this.lamps.push(l);
    return l;
  }

  tick(fn: (t: number, dt: number) => void): void {
    this.ticks.push(fn);
  }

  update(dt: number): void {
    this.time.value += dt;
    for (const f of this.ticks) f(this.time.value, dt);
  }

  /** Paralleles Licht mit Schatten, das aus Richtung `dir` in den Raum fällt. */
  sun(color: number, power: number, dir: THREE.Vector3, reach = 13): THREE.DirectionalLight {
    const l = new THREE.DirectionalLight(color, power);
    this.look.sunDir.copy(dir).normalize();
    l.target.position.set(0, 1, -1);
    l.position.copy(this.look.sunDir).multiplyScalar(26).add(l.target.position);
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    Object.assign(l.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 2, far: 52 });
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.02;
    this.scene.add(l, l.target);
    return l;
  }

  render(postfx: PostFX, camera: THREE.PerspectiveCamera, dt: number): void {
    if (!this.env) this.capture(postfx.renderer);
    lightField.begin();
    const t = this.time.value;
    for (const l of this.lamps) {
      const f = Math.sin(t * 11 + l.x * 3) * 0.5 + Math.sin(t * 17.3 + l.z * 5) * 0.3 + Math.sin(t * 5.1 + l.x) * 0.2;
      lightField.point(l.x, l.y, l.z, l.color, l.radius, l.power * (1 + f * 0.2 * l.flicker));
    }
    postfx.renderRoom(this.scene, camera, this.look, dt, this.focus);
  }

  /** Raum einmal rundum aufnehmen: Metall und polierter Stein spiegeln ihn dann wider. */
  private capture(renderer: THREE.WebGLRenderer): void {
    pmrem ??= new THREE.PMREMGenerator(renderer);
    this.env = pmrem.fromScene(this.scene, 0.02, 0.2, 60, { size: 128, position: this.eye });
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = this.envPower;
  }
}

// ================================================================ Mauerwerk
/** Öffnung in einer Wand: Rund- oder Spitzbogenfenster oder ein Rundfenster. */
export interface Opening {
  x: number;
  /** Unterkante, beim Rundfenster die Mitte */
  y: number;
  w: number;
  /** gesamte Höhe samt Bogen */
  h: number;
  shape: 'round' | 'pointed' | 'circle';
}

const bowR = (o: Opening): number => (o.shape === 'pointed' ? o.w * 0.92 : o.w / 2);
const bowRise = (o: Opening): number => Math.sqrt(bowR(o) ** 2 - (bowR(o) - o.w / 2) ** 2);

/** halbe Breite der Öffnung auf Höhe y (0 = zu) */
function halfAt(o: Opening, y: number): number {
  if (o.shape === 'circle') {
    const d = (o.w / 2) ** 2 - (y - o.y) ** 2;
    return d > 0 ? Math.sqrt(d) : 0;
  }
  if (y < o.y || y > o.y + o.h) return 0;
  const spring = o.y + o.h - bowRise(o);
  if (y <= spring) return o.w / 2;
  const R = bowR(o);
  return Math.max(0, Math.sqrt(Math.max(0, R * R - (y - spring) ** 2)) - (R - o.w / 2));
}

/** Umriss der Öffnung als Punktfolge (für Laibung und Glas) */
function outline(o: Opening, grow = 0): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  if (o.shape === 'circle') {
    for (let i = 0; i <= 48; i++) pts.push(new THREE.Vector2(o.x + Math.cos((i / 48) * TAU) * (o.w / 2 + grow), o.y + Math.sin((i / 48) * TAU) * (o.w / 2 + grow)));
    return pts;
  }
  const R = bowR(o);
  const spring = o.y + o.h - bowRise(o);
  const off = R - o.w / 2;
  const a1 = Math.acos(off / R);
  pts.push(new THREE.Vector2(o.x + o.w / 2 + grow, o.y));
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * a1;
    pts.push(new THREE.Vector2(o.x - off + Math.cos(a) * (R + grow), spring + Math.sin(a) * (R + grow)));
  }
  for (let i = 14; i >= 0; i--) {
    const a = (i / 14) * a1;
    pts.push(new THREE.Vector2(o.x + off - Math.cos(a) * (R + grow), spring + Math.sin(a) * (R + grow)));
  }
  pts.push(new THREE.Vector2(o.x - o.w / 2 - grow, o.y));
  return pts;
}

export interface WallOpts {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z: number;
  /** Steinmaß */
  bw?: number;
  bh?: number;
  depth?: number;
  color: number;
  /** Farbe der Laibungen */
  trim?: number;
  seed?: number;
  openings?: Opening[];
}

let block: THREE.BufferGeometry | null = null;
const blockGeo = (): THREE.BufferGeometry => (block ??= new RoundedBoxGeometry(1, 1, 1, 1, 0.055));

const stoneMats = new Map<string, THREE.MeshStandardMaterial>();
/** Behauener Stein mit Körnung; geteilt je Rauheit. */
export function stone(roughness = 0.88): THREE.MeshStandardMaterial {
  const key = roughness.toFixed(2);
  let m = stoneMats.get(key);
  if (!m) stoneMats.set(key, (m = detailed(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness }), 0.42)));
  return m;
}

/** Gemauerte Wand aus einzelnen Quadern. Öffnungen bleiben wirklich offen. */
export function wall(scene: THREE.Object3D, o: WallOpts): THREE.InstancedMesh {
  const rnd = mulberry32(o.seed ?? 7);
  const bw = o.bw ?? 1.15;
  const bh = o.bh ?? 0.52;
  const depth = o.depth ?? 0.9;
  const list: { x: number; y: number; z: number; sx: number; sy: number; sz: number; r: number; k: number; trim: boolean }[] = [];
  const rows = Math.ceil((o.y1 - o.y0) / bh);
  for (let r = 0; r < rows; r++) {
    const y = o.y0 + (r + 0.5) * bh;
    // freie Abschnitte dieser Reihe
    let free: [number, number][] = [[o.x0, o.x1]];
    for (const h of o.openings ?? []) {
      const half = Math.max(halfAt(h, y - bh * 0.3), halfAt(h, y + bh * 0.3));
      if (!half) continue;
      const a = h.x - half - 0.04;
      const b = h.x + half + 0.04;
      free = free.flatMap(([s, e]) => {
        const out: [number, number][] = [];
        if (a > s) out.push([s, Math.min(e, a)]);
        if (b < e) out.push([Math.max(s, b), e]);
        return out.filter(([p, q]) => q - p > 0.05);
      });
    }
    for (const [s, e] of free) {
      let x = s;
      let first = true;
      while (x < e - 0.02) {
        let len = bw * (0.7 + rnd() * 0.62);
        if (first) len *= r % 2 ? 0.55 : 1;
        first = false;
        if (e - x - len < bw * 0.4) len = e - x;
        list.push({ x: x + len / 2, y, z: o.z + (rnd() - 0.5) * 0.11, sx: len * 0.985, sy: bh * 0.97, sz: depth, r: (rnd() - 0.5) * 0.012, k: 0.7 + rnd() * 0.5, trim: false });
        x += len;
      }
    }
  }
  // Laibungen aus Keilsteinen
  for (const h of o.openings ?? []) {
    const pts = outline(h, 0.13);
    const step = 0.46;
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const seg = a.distanceTo(b);
      while (carry + step * 0.5 <= seg) {
        const t = (carry + step * 0.5) / seg;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        list.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: o.z + 0.1, sx: step * 0.97, sy: 0.34, sz: depth + 0.1, r: ang, k: 0.85 + rnd() * 0.3, trim: true });
        carry += step;
      }
      carry -= seg;
    }
    if (h.shape !== 'circle') list.push({ x: h.x, y: h.y - 0.1, z: o.z + 0.2, sx: h.w + 0.9, sy: 0.26, sz: depth + 0.35, r: 0, k: 1.05, trim: true });
  }
  const mesh = new THREE.InstancedMesh(blockGeo(), stone(), list.length);
  const d = new THREE.Object3D();
  const c = new THREE.Color();
  const base = new THREE.Color(o.color);
  const trim = new THREE.Color(o.trim ?? o.color);
  list.forEach((b, i) => {
    d.position.set(b.x, b.y, b.z);
    d.rotation.set(0, 0, b.r);
    d.scale.set(b.sx, b.sy, b.sz);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
    mesh.setColorAt(i, c.copy(b.trim ? trim : base).multiplyScalar(b.k));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}

// ================================================================ Fensterglas
/** Bleiverglasung: Rautenscheiben, Randstreifen und Medaillons, von hinten durchleuchtet. */
export function stainedGlass(scene: THREE.Object3D, o: Opening, z: number, colors: [number, number, number], power: number, accent?: { value: THREE.Color }): THREE.ShaderMaterial {
  const geo = new THREE.ShapeGeometry(new THREE.Shape(outline(o)), 1);
  const rose = /* glsl */ `
        float r = length(p) / HW;
        float a = atan(p.y, p.x);
        // Rosette: zwölf Blütenblätter um eine Mitte
        float s = a / 6.2831853 * 12.0;
        float f = abs(fract(s) - 0.5) * 2.0;
        float id = floor(s);
        float petal = r - (0.62 + 0.16 * cos((fract(s) - 0.5) * 3.14159));
        col = r < 0.2 ? uC * 1.5 : (petal < 0.0 ? mix(uA, uB, step(0.5, fract(id * 0.5))) : mix(uB, uC, 0.35 + 0.3 * step(0.5, fract(id * 0.5 + 0.5))));
        col *= 0.75 + 0.5 * smoothstep(0.2, 0.7, r);
        if (r > 0.88) col = uC * (0.7 + 0.5 * step(0.5, fract(a / 6.2831853 * 24.0)));
        line = max(line, lead(r - 0.2, 0.014));
        line = max(line, lead(petal, 0.014));
        line = max(line, lead(r - 0.88, 0.014));
        line = max(line, lead(r - 0.45, 0.008) * step(0.2, r));
        line = max(line, step(0.2, r) * step(r, 0.88) * lead((1.0 - f) * r, 0.02));
        cell = pHash(vec2(id, floor(r * 5.0)));`;
  const lancet = /* glsl */ `
        float R = ${bowR(o).toFixed(3)};
        float spring = ${(o.h - bowRise(o)).toFixed(3)};
        float edge = p.y < spring ? min(HW - abs(p.x), p.y) : R - length(vec2(abs(p.x) + R - HW, p.y - spring));
        vec2 g = vec2(p.x + p.y * 0.62, p.x - p.y * 0.62) / 0.42;
        vec2 f = abs(fract(g) - 0.5);
        cell = pHash(floor(g) + 3.0);
        col = mix(uA, cell > 0.93 ? uGold : uB, step(0.72, cell));
        line = max(line, lead(0.5 - max(f.x, f.y), 0.022));
        // Medaillons übereinander
        float my = mod(p.y - 0.95, 1.55) - 0.775;
        float inside = step(0.4, p.y) * step(p.y, spring + 0.5);
        float mr = length(vec2(p.x, my));
        float ma = atan(my, p.x);
        float med = mr - HW * 0.6;
        // spitze Blätter um eine Mitte, dahinter ein Kranz
        float lobe = abs(fract(ma / 6.2831853 * 6.0) - 0.5) * 2.0;
        float leaf = mr - HW * (0.46 - 0.3 * lobe * lobe);
        if (inside > 0.5 && med < 0.0) {
          float ring = step(HW * 0.48, mr);
          cell = pHash(vec2(floor(ma * 1.9), floor(p.y / 1.55)));
          col = leaf < 0.0 ? uC : (ring > 0.5 ? uGold : uB);
          if (mr < HW * 0.13) col = uGold * 1.4;
          line = max(max(lead(leaf, 0.014) * (1.0 - ring), lead(mr - HW * 0.13, 0.014)), lead(mr - HW * 0.48, 0.014));
          line = max(line, ring * lead((abs(fract(ma / 6.2831853 * 12.0) - 0.5) - 0.47) * mr, 0.012));
        }
        line = max(line, lead(med, 0.028) * inside);
        // Randstreifen
        if (edge < 0.13) {
          cell = pHash(vec2(floor(p.y / 0.36), sign(p.x)));
          col = mix(uC, uGold, step(0.5, cell));
          line = step(0.93, fract(p.y / 0.36));
        }
        line = max(line, lead(edge - 0.13, 0.018));
        line = max(line, 1.0 - smoothstep(0.0, 0.03, edge));`;
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uA: { value: new THREE.Color(colors[0]) },
      uB: { value: new THREE.Color(colors[1]) },
      uC: accent ?? { value: new THREE.Color(colors[2]) },
      uPower: { value: power },
    },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      uniform vec3 uA, uB, uC;
      const vec3 uGold = vec3(0.95, 0.52, 0.13);
      uniform float uPower;
      ${NOISE}
      const float HW = ${(o.w / 2).toFixed(3)};
      float lead(float d, float w) { float a = min(fwidth(d), 0.05); return 1.0 - smoothstep(w - a, w + a, abs(d)); }
      void main() {
        vec2 p = vP - vec2(${o.x.toFixed(3)}, ${o.y.toFixed(3)});
        float line = 0.0;
        float cell = 0.5;
        vec3 col;
        ${o.shape === 'circle' ? rose : lancet}
        float glow = 0.6 + fract(cell * 7.7) * 0.62 + (pNoise(vP * 7.0) - 0.5) * 0.35;
        // dahinter steht der Himmel: oben heller
        glow *= 0.5 + 0.9 * smoothstep(0.5, 6.0, p.y);
        // Schlieren und Blasen im Glas
        glow *= 0.8 + 0.4 * pNoise(vP * vec2(23.0, 5.0) + cell * 40.0);
        gl_FragColor = vec4(col * glow * uPower * (1.0 - line * 0.97), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = z;
  scene.add(mesh);
  return mat;
}

// ================================================================ Boden
export interface FloorOpts {
  y: number;
  radius: number;
  color: number;
  color2: number;
  /** Farbe der Einlegearbeit */
  inlay: number;
  /** Radius der Rosette in der Mitte (0 = keine) */
  rosette: number;
  slab: number;
  /** Politur 0..1 */
  gloss: number;
}

const floorGlsl = (o: FloorOpts): string => /* glsl */ `
// x = Fuge, y = Zufall der Platte, z = Einlage
vec3 slabAt(vec2 p) {
  float r = length(p);
  float R0 = ${o.rosette.toFixed(3)};
  float joint = 0.0;
  float id = 0.0;
  float inlay = 0.0;
  if (r < R0) {
    float a = atan(p.y, p.x) / 6.2831853;
    float band = r < R0 * 0.36 ? 0.0 : (r < R0 * 0.7 ? 1.0 : 2.0);
    float n = band < 0.5 ? 8.0 : (band < 1.5 ? 16.0 : 24.0);
    float s = a * n + band * 0.5;
    float side = abs(fract(s) - 0.5);
    float arc = r * 6.2831853 / n;
    joint = 1.0 - smoothstep(0.006, 0.02, (0.5 - side) * arc);
    id = pHash(vec2(mod(floor(s), n), band * 7.0 + 2.0));
    // Sternzacken aus Metall
    float star = R0 * (0.36 + 0.34 * abs(1.0 - 2.0 * fract(a * 8.0)));
    inlay = 1.0 - smoothstep(0.014, 0.03, abs(r - star) * 0.6);
    float rings = min(abs(r - R0 * 0.36), min(abs(r - R0 * 0.7), abs(r - R0 + 0.05)));
    inlay = max(inlay, 1.0 - smoothstep(0.018, 0.034, rings));
    if (r < star) id = id * 0.5 + 0.5;
  } else {
    vec2 q = p / ${o.slab.toFixed(3)};
    float row = floor(q.y);
    q.x += mod(row, 2.0) * 0.5 + pHash(vec2(row, 9.0)) * 0.3;
    vec2 f = abs(fract(q) - 0.5);
    joint = 1.0 - smoothstep(0.006, 0.02, (0.5 - max(f.x, f.y)) * ${o.slab.toFixed(3)});
    id = pHash(floor(q) + 0.5);
    joint = max(joint, 1.0 - smoothstep(0.01, 0.04, r - R0));
  }
  return vec3(joint, id, inlay);
}
`;

/** Polierte Steinplatten mit Metalleinlage. Liefert auch die Spiegelmaske für `Look.wet`. */
export function polishedFloor(scene: THREE.Object3D, o: FloorOpts): { mesh: THREE.Mesh; wet: string; accent: { value: THREE.Color } } {
  const accent = { value: new THREE.Color(o.inlay) };
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
  const glsl = floorGlsl(o);
  mat.customProgramCacheKey = () => `floor-${JSON.stringify(o)}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uStoneA = { value: new THREE.Color(o.color) };
    sh.uniforms.uStoneB = { value: new THREE.Color(o.color2) };
    sh.uniforms.uInlay = accent;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFl;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFl = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFl;\nuniform vec3 uStoneA, uStoneB, uInlay;\n${NOISE}\n${glsl}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec3 sl = slabAt(vFl.xz);
        // Marmoradern, in jeder Platte anders verlaufend
        vec2 mv = vFl.xz * 1.3 + sl.y * 37.0;
        float warp = pNoise(mv * 0.9) * 2.4 + pNoise(mv * 2.3) * 0.9;
        float vein = pow(1.0 - abs(sin(mv.x * 1.1 + mv.y * 0.7 + warp * 2.2)), 7.0);
        float cloud = pNoise(mv * 1.4 + 5.0) * 0.6 + pNoise(mv * 5.0) * 0.4;
        vec3 st = mix(uStoneA, uStoneB, clamp(sl.y * 0.8 + (cloud - 0.5) * 0.6, 0.0, 1.0)) * (0.78 + cloud * 0.44);
        st += (uStoneB * 1.6 + 0.02) * vein * 0.6 * step(0.35, sl.y);
        st *= 1.0 - sl.x * 0.8;
        diffuseColor.rgb = mix(st, uInlay, sl.z);`,
      )
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = mix(${(0.75 - o.gloss * 0.5).toFixed(3)} + sl.x * 0.3 + cloud * 0.12, 0.28, sl.z);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = sl.z * 0.9;');
  };
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(o.radius, 64).rotateX(-Math.PI / 2), mat);
  mesh.position.y = o.y;
  mesh.receiveShadow = true;
  scene.add(mesh);
  const wet = /* glsl */ `
  ${glsl}
  float wetMask(vec3 p, out vec3 n) {
    vec3 s = slabAt(p.xz);
    // jede Platte liegt einen Hauch anders
    vec2 tilt = (vec2(pHash(vec2(s.y, 1.7)), pHash(vec2(s.y, 5.1))) - 0.5) * 0.02;
    vec2 rough = (vec2(pNoise(p.xz * 9.0), pNoise(p.xz * 9.0 + 31.0)) - 0.5) * ${(0.05 * (1.2 - o.gloss)).toFixed(4)};
    n = normalize(vec3(tilt.x + rough.x, 1.0, tilt.y + rough.y));
    float on = 1.0 - smoothstep(0.03, 0.07, abs(p.y - (${o.y.toFixed(3)})));
    return on * (1.0 - s.x * 0.85) * ${o.gloss.toFixed(3)} * (0.72 + 0.45 * pNoise(p.xz * 0.8 + 3.0));
  }`;
  return { mesh, wet, accent };
}

// ================================================================ Säulen und Bögen
const plain = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const out = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(out.attributes)) if (!['position', 'normal', 'uv'].includes(k)) out.deleteAttribute(k);
  return out;
};

/** Bündelpfeiler mit Sockel und Kapitell. Höhe h, Fuß bei y = 0. */
export function pierGeometry(h: number, r: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, y: number, x = 0, z = 0) => parts.push(plain(g).translate(x, y, z));
  add(new RoundedBoxGeometry(r * 3.7, 0.34, r * 3.7, 2, 0.04), 0.17);
  add(new THREE.CylinderGeometry(r * 1.55, r * 1.75, 0.3, 24), 0.48);
  add(new THREE.TorusGeometry(r * 1.45, r * 0.2, 8, 32).rotateX(Math.PI / 2), 0.66);
  add(new THREE.CylinderGeometry(r * 0.86, r * 0.86, h - 1.3, 20, 1), h / 2);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + TAU / 16;
    add(new THREE.CylinderGeometry(r * 0.3, r * 0.3, h - 1.4, 10, 1), h / 2, Math.cos(a) * r * 0.98, Math.sin(a) * r * 0.98);
  }
  add(new THREE.TorusGeometry(r * 1.25, r * 0.16, 8, 32).rotateX(Math.PI / 2), h * 0.52);
  add(new THREE.TorusGeometry(r * 1.3, r * 0.18, 8, 32).rotateX(Math.PI / 2), h - 0.72);
  add(new THREE.CylinderGeometry(r * 1.95, r * 1.2, 0.5, 24), h - 0.42);
  add(new RoundedBoxGeometry(r * 4.1, 0.22, r * 4.1, 2, 0.04), h - 0.1);
  return mergeGeometries(parts)!;
}

/** Spitzbogen zwischen zwei Pfeilern (Mitte bei x = 0, Kämpfer bei y = 0). */
export function archGeometry(span: number, thick: number, depth: number): THREE.BufferGeometry {
  const R = span * 0.78;
  const off = R - span / 2;
  const run = (r: number): THREE.Vector2[] => {
    const a1 = Math.acos(off / r);
    const l: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) l.push(new THREE.Vector2(-off + Math.cos((i / 16) * a1) * r, Math.sin((i / 16) * a1) * r));
    for (let i = 15; i >= 0; i--) l.push(new THREE.Vector2(off - Math.cos((i / 16) * a1) * r, Math.sin((i / 16) * a1) * r));
    return l;
  };
  const s = new THREE.Shape([...run(R + thick), ...run(R).reverse()]);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 1 }).translate(0, 0, -depth / 2);
}

// ================================================================ Banner
let bannerTex: THREE.CanvasTexture | null = null;
/** Rot = Goldfaden, Grün = Stofftiefe */
function bannerTexture(): THREE.CanvasTexture {
  if (bannerTex) return bannerTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 768;
  const g = c.getContext('2d')!;
  g.fillStyle = '#009000';
  g.fillRect(0, 0, 256, 768);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(0,${i % 2 ? 190 : 90},0,0.16)`;
    g.fillRect(0, i * 9, 256, 4);
  }
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = '#f00';
  g.fillStyle = '#f00';
  g.lineWidth = 7;
  g.strokeRect(16, 14, 224, 740);
  g.lineWidth = 2.5;
  g.strokeRect(28, 26, 200, 716);
  g.translate(128, 330);
  // Schwert im Strahlenkranz
  for (let i = 0; i < 24; i++) {
    g.save();
    g.rotate((i / 24) * TAU);
    g.beginPath();
    g.moveTo(-3, -74);
    g.lineTo(0, i % 2 ? -96 : -112);
    g.lineTo(3, -74);
    g.fill();
    g.restore();
  }
  g.lineWidth = 5;
  g.beginPath();
  g.arc(0, 0, 66, 0, TAU);
  g.stroke();
  const sword = [-9, -112, 0, -150, 9, -112, 9, 78, 38, 78, 38, 92, 8, 92, 8, 128, -8, 128, -8, 92, -38, 92, -38, 78, -9, 78];
  g.beginPath();
  for (let i = 0; i < sword.length; i += 2) g.lineTo(sword[i], sword[i + 1]);
  g.fill();
  for (const y of [-250, 230]) {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const r = i % 2 ? 12 : 30;
      g.lineTo(Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.fill();
  }
  bannerTex = new THREE.CanvasTexture(c);
  bannerTex.anisotropy = 8;
  return bannerTex;
}

const gilt = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: 0xd8a84a, roughness: 0.3, metalness: 0.9 });

/** Wehendes Banner mit Goldstickerei; `cloth` darf jederzeit umgefärbt werden. */
export function banner(room: Room, x: number, y: number, z: number, w: number, h: number, cloth: { value: THREE.Color }): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, h, 14, 40).translate(0, -h / 2, 0);
  // unten spitz zulaufend
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const k = Math.max(0, -p.getY(i) / h - 0.86) / 0.14;
    p.setY(i, p.getY(i) + Math.abs(p.getX(i) / (w / 2)) * k * h * 0.12);
  }
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.85, map: bannerTexture() });
  mat.customProgramCacheKey = () => `banner${h.toFixed(2)}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCloth = cloth;
    sh.uniforms.uTime = room.time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `float bp = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).x * 1.7;
        float hang = clamp(-position.y / ${h.toFixed(2)}, 0.0, 1.0);
        float ph = position.x * 5.0 + position.y * 1.6 + uTime * 1.3 + bp;
        float amp = 0.035 + hang * 0.085;
        vec3 objectNormal = normalize(vec3(-cos(ph) * 5.0 * amp, -cos(ph) * 1.6 * amp, 1.0));`,
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += sin(ph) * amp + sin(uTime * 0.7 + bp + position.y) * 0.06 * hang;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uCloth;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `vec4 bt = texture2D(map, vMapUv);
        diffuseColor.rgb = mix(uCloth * (0.45 + bt.g * 1.1), vec3(0.86, 0.62, 0.24), bt.r);
        float thread = bt.r;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.9, 0.34, thread);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = thread * 0.85;');
  };
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  room.scene.add(m);
  // Stange mit Knäufen
  const gold = gilt();
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, w + 0.3, 10).rotateZ(Math.PI / 2), gold);
  rod.position.set(x, y + 0.01, z);
  room.scene.add(rod);
  for (const s of [-1, 1]) {
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), gold);
    knob.position.set(x + s * (w / 2 + 0.17), y + 0.01, z);
    room.scene.add(knob);
  }
  return m;
}

// ================================================================ Kerzen und Feuer
export interface Candle {
  x: number;
  y: number;
  z: number;
  h: number;
  /** freischwebend: leicht auf und ab */
  float?: number;
}

/** Kerzen mit flackernder Flamme. Licht fürs Umfeld kommt über `Room.lamp`. */
export function candles(room: Room, list: Candle[]): void {
  const n = list.length;
  const wax = new THREE.MeshStandardMaterial({ color: 0xf2dfb8, roughness: 0.6 });
  wax.customProgramCacheKey = () => 'wax';
  wax.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWax;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWax = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWax;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.42, 0.1) * pow(clamp(vWax, 0.0, 1.0), 5.0) * 1.3;');
  };
  const body = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.052, 1, 10).translate(0, 0.5, 0), wax, n);
  body.frustumCulled = false;
  const pos = new Float32Array(n * 3);
  const d = new THREE.Object3D();
  const place = (t: number): void => {
    list.forEach((c, i) => {
      const y = c.y + (c.float ? Math.sin(t * 0.7 + c.x * 2.1 + c.z) * c.float : 0);
      d.position.set(c.x, y, c.z);
      d.scale.set(1, c.h, 1);
      d.updateMatrix();
      body.setMatrixAt(i, d.matrix);
      pos[i * 3] = c.x;
      pos[i * 3 + 1] = y + c.h + 0.075;
      pos[i * 3 + 2] = c.z;
    });
    body.instanceMatrix.needsUpdate = true;
  };
  place(0);
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  geo.setAttribute('position', attr);
  const flame = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: room.time, uH: pointHeight },
      vertexShader: /* glsl */ `
        uniform float uTime, uH;
        varying float vS;
        void main() {
          vS = position.x * 7.3 + position.z * 3.1;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = 0.34 * uH * projectionMatrix[1][1] * 0.5 / -mv.z * (1.0 + 0.06 * sin(uTime * 13.0 + vS));
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying float vS;
        void main() {
          vec2 p = (gl_PointCoord - 0.5) * vec2(2.0, -2.0);
          float sway = sin(uTime * 5.0 + vS) * 0.05 + sin(uTime * 11.0 + vS * 2.0) * 0.03;
          p.x += sway * smoothstep(-0.3, 0.7, p.y);
          float w = 0.17 * smoothstep(-0.46, -0.1, p.y) * (1.0 - smoothstep(-0.15, 0.62, p.y));
          float core = (1.0 - smoothstep(w * 0.35, w + 0.03, abs(p.x))) * step(-0.46, p.y);
          float halo = pow(max(1.0 - length(p), 0.0), 3.0);
          vec3 c = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.86, 0.5), core) * (core * 5.0 + halo * 0.4);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  flame.frustumCulled = false;
  room.scene.add(body, flame);
  if (list.some((c) => c.float))
    room.tick((t) => {
      place(t);
      attr.needsUpdate = true;
    });
}

/** Feuerschale auf Dreibein */
export function brazier(room: Room, x: number, y: number, z: number, size: number, iron: THREE.Material, power = 1.4): void {
  const g = new THREE.Group();
  const profile = [[0.02, 0], [0.3, 0.04], [0.48, 0.18], [0.55, 0.36], [0.6, 0.37], [0.52, 0.16], [0.3, -0.02], [0.02, -0.05]].map(([a, b]) => new THREE.Vector2(a, b));
  const bowl = new THREE.Mesh(new THREE.LatheGeometry(profile, 28), iron);
  bowl.position.y = 1.05;
  g.add(bowl);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 1.5, 8), iron);
    leg.position.set(Math.cos(a) * 0.38, 0.66, Math.sin(a) * 0.38);
    leg.rotation.set(Math.sin(a) * -0.3, 0, Math.cos(a) * 0.3);
    g.add(leg);
  }
  const coal = new THREE.Mesh(new THREE.SphereGeometry(0.44, 18, 8, 0, TAU, 0, Math.PI / 2).scale(1, 0.3, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a14).multiplyScalar(2.2) }));
  coal.position.y = 1.26;
  g.add(coal);
  g.traverse((o) => (o.castShadow = true));
  g.position.set(x, y, z);
  g.scale.setScalar(size);
  room.scene.add(g);
  for (let i = 0; i < 2; i++) {
    const f = makeFlame(0.95 * size, 1.5 * size, x * 3 + i * 7, room.time);
    f.position.set(x + (i - 0.5) * 0.14, y + 1.2 * size, z + (i - 0.5) * 0.1);
    room.scene.add(f);
  }
  room.lamp(x, y + 1.9 * size, z, 0xff8a3a, 7 * size + 1, power, 1);
}

// ================================================================ Bücher
export interface Shelf {
  x: number;
  y: number;
  z: number;
  /** Drehung; bei 0 zeigen die Buchrücken nach +z */
  ry: number;
  w: number;
  rows: number;
}

const LEATHER = [0x5a1f1a, 0x7a3b1c, 0x24324e, 0x1f4636, 0x4a2a4e, 0x6a5a34, 0x2c2a2e, 0x83502a];

/** Bücherregale: Rahmen aus dunklem Holz, jedes Buch ein eigener Rücken mit Goldprägung. */
export function bookshelves(scene: THREE.Object3D, list: Shelf[], woodColor: number, seed = 5): void {
  const rnd = mulberry32(seed);
  const ROW = 0.62;
  const books: { m: THREE.Matrix4; c: number; k: number }[] = [];
  const planks: THREE.Matrix4[] = [];
  const base = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const local = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rz = 0): THREE.Matrix4 =>
    new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(0, 0, rz)), new THREE.Vector3(sx, sy, sz)));
  for (const s of list) {
    base.compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, s.ry, 0)), new THREE.Vector3(1, 1, 1));
    const h = s.rows * ROW + 0.25;
    for (const k of [-1, 1]) planks.push(local((k * s.w) / 2, h / 2, 0, 0.12, h, 0.5));
    planks.push(local(0, h + 0.06, 0.03, s.w + 0.3, 0.14, 0.62), local(0, 0.06, 0.03, s.w + 0.2, 0.18, 0.6), local(0, h / 2, -0.24, s.w, h, 0.05));
    for (let r = 0; r < s.rows; r++) {
      const y = 0.15 + r * ROW;
      if (r) planks.push(local(0, y - 0.03, 0, s.w, 0.05, 0.46));
      let x = -s.w / 2 + 0.09;
      const end = s.w / 2 - 0.09;
      while (x < end - 0.05) {
        // hier und da eine Lücke
        if (rnd() < 0.045) {
          x += 0.12 + rnd() * 0.22;
          continue;
        }
        const w = 0.045 + rnd() * 0.075;
        const bh = 0.33 + rnd() * 0.19;
        const lean = rnd() < 0.06 ? 0.16 : 0;
        if (x + w > end) break;
        books.push({ m: local(x + w / 2 + lean * 0.2, y + bh / 2, 0.02 + rnd() * 0.05, w * 0.94, bh, 0.3, -lean), c: LEATHER[Math.floor(rnd() * LEATHER.length)], k: 0.6 + rnd() * 0.8 });
        x += w + lean * 0.4;
      }
    }
  }
  const wood = detailed(new THREE.MeshStandardMaterial({ color: woodColor, roughness: 0.6 }), 0.9, 0.3);
  const frame = new THREE.InstancedMesh(blockGeo(), wood, planks.length);
  planks.forEach((m, i) => frame.setMatrixAt(i, m));
  const leather = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 });
  leather.customProgramCacheKey = () => 'books';
  leather.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBook;\nvarying float vBookR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBook = position;\nvBookR = fract(instanceMatrix[3].x * 7.13 + instanceMatrix[3].y * 3.7 + instanceMatrix[3].z * 5.1);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBook;\nvarying float vBookR;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float by = abs(vBook.y);
        float gild = step(0.36, by) * step(by, 0.385) + step(0.42, by) * step(by, 0.435);
        gild += step(0.55, vBookR) * step(abs(vBook.y - 0.16), 0.07) * step(abs(vBook.x), 0.32);
        gild = clamp(gild, 0.0, 1.0) * step(0.3, vBook.z);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.56, 0.2), gild);`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.32, gild);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gild * 0.85;');
  };
  const mesh = new THREE.InstancedMesh(blockGeo(), leather, books.length);
  const c = new THREE.Color();
  books.forEach((b, i) => {
    mesh.setMatrixAt(i, b.m);
    mesh.setColorAt(i, c.setHex(b.c).multiplyScalar(b.k));
  });
  for (const m of [frame, mesh]) {
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    scene.add(m);
  }
}

// ================================================================ Kleinkram
/** Kette aus einzelnen Gliedern, hängt von 0 nach unten. */
export function chainGeometry(links: number, size = 0.085): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < links; i++) {
    const g = new THREE.TorusGeometry(size, size * 0.24, 6, 14).scale(0.72, 1.25, 1);
    if (i % 2) g.rotateY(Math.PI / 2);
    parts.push(g.translate(0, -i * size * 2.02, 0));
  }
  return mergeGeometries(parts)!;
}

/** Schwebender Staub, der im Licht glimmt. */
export function motes(room: Room, count: number, box: [number, number, number], center: [number, number, number], color: number, rise = 0.12, size = 0.05): THREE.PointsMaterial {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seed = Array.from({ length: count }, () => [Math.random() - 0.5, Math.random(), Math.random() - 0.5, 0.4 + Math.random()]);
  const attr = new THREE.BufferAttribute(pos, 3);
  geo.setAttribute('position', attr);
  const mat = new THREE.PointsMaterial({ map: makeGlowTexture(), color, size, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const p = new THREE.Points(geo, mat);
  p.frustumCulled = false;
  room.scene.add(p);
  room.tick((t) => {
    for (let i = 0; i < count; i++) {
      const s = seed[i];
      const y = (((s[1] + (t * rise * s[3]) / box[1]) % 1) + 1) % 1;
      pos[i * 3] = center[0] + s[0] * box[0] + Math.sin(t * 0.4 * s[3] + i) * 0.35;
      pos[i * 3 + 1] = center[1] + (y - 0.5) * box[1];
      pos[i * 3 + 2] = center[2] + s[2] * box[2] + Math.cos(t * 0.33 * s[3] + i * 1.7) * 0.35;
    }
    attr.needsUpdate = true;
  });
  return mat;
}
