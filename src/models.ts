import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm } from './noise';
import { reflective } from './render/shared';
import { standsAbove } from './vfx/warn';

/**
 * Modell-Baukasten für Figuren.
 *
 * Jede Figur besteht aus wenigen "Knochen"-Gruppen; alle Formen eines Knochens
 * werden zu EINER Geometrie verschmolzen. Farbe, Rauheit, Metall und Leuchten
 * stecken pro Vertex in der Geometrie, sodass eine Figur mit einem einzigen
 * Material auskommt (wenige Draw Calls, auch bei 100 Gegnern).
 */

export type V3 = [number, number, number];
const TAU = Math.PI * 2;

/** Oberfläche: c = Farbe, r = Rauheit, m = Metall, e = Leuchtstärke, v = Farbrauschen */
export interface Surf {
  c: number;
  r?: number;
  m?: number;
  e?: number;
  v?: number;
}

export interface Xf {
  p?: V3;
  r?: V3;
  s?: number | V3;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

function ensureIndexed(g: THREE.BufferGeometry): void {
  if (g.index) return;
  const n = g.attributes.position.count;
  const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
}

export function xfMatrix(xf: Xf, out = _m): THREE.Matrix4 {
  _p.set(...(xf.p ?? [0, 0, 0]));
  _e.set(...(xf.r ?? [0, 0, 0]));
  _q.setFromEuler(_e);
  const s = xf.s ?? 1;
  if (typeof s === 'number') _s.setScalar(s);
  else _s.set(...s);
  return out.compose(_p, _q, _s);
}

export class Kit {
  private list: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, surf: Surf, xf?: Xf): this {
    const g = geo;
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    }
    g.morphAttributes = {};
    g.clearGroups();
    if (!g.attributes.normal) g.computeVertexNormals();
    ensureIndexed(g);
    if (xf) g.applyMatrix4(xfMatrix(xf));

    const pos = g.attributes.position as THREE.BufferAttribute;
    const n = pos.count;
    const col = new Float32Array(n * 3);
    const sf = new Float32Array(n * 3);
    _c.setHex(surf.c);
    const vary = surf.v ?? 0.12;
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const k = vary > 0 ? 1 + (fbm(x * 6.1 + z * 3.3 + 7, y * 6.1 - z * 2.1, 2, 17) - 0.5) * 2 * vary : 1;
      col[i * 3] = _c.r * k;
      col[i * 3 + 1] = _c.g * k;
      col[i * 3 + 2] = _c.b * k;
      sf[i * 3] = surf.r ?? 0.75;
      sf[i * 3 + 1] = surf.m ?? 0;
      sf[i * 3 + 2] = surf.e ?? 0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(sf, 3));
    this.list.push(g);
    return this;
  }

  /** Spiegelt eine Form zusätzlich an der YZ-Ebene (links/rechts). */
  addMirrored(make: () => THREE.BufferGeometry, surf: Surf, xf: Xf): this {
    this.add(make(), surf, xf);
    const g = make();
    ensureIndexed(g);
    g.applyMatrix4(xfMatrix(xf));
    g.scale(-1, 1, 1);
    // Spiegelung dreht den Umlaufsinn -> Dreiecke umdrehen
    const idx = g.index!;
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, b);
    }
    return this.add(g, surf);
  }

  get empty(): boolean {
    return this.list.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.list, false);
    if (!g) throw new Error('Kit.build: mergeGeometries failed');
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ------------------------------------------------------------ Grundformen
export function ell(rx: number, ry: number, rz: number, w = 16, h = 12): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, w, h);
  g.scale(rx, ry, rz);
  return g;
}

export function sphere(r: number, w = 14, h = 10): THREE.BufferGeometry {
  return new THREE.SphereGeometry(r, w, h);
}

export function box(w: number, h: number, d: number, rad = 0.02, seg = 2): THREE.BufferGeometry {
  const r = Math.min(rad, Math.min(w, h, d) * 0.49);
  return new RoundedBoxGeometry(w, h, d, seg, r);
}

export function cyl(rt: number, rb: number, h: number, seg = 12, open = false): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
}

export function cone(r: number, h: number, seg = 8): THREE.BufferGeometry {
  return new THREE.ConeGeometry(r, h, seg);
}

export function torus(R: number, r: number, rs = 6, ts = 20, arc = TAU): THREE.BufferGeometry {
  return new THREE.TorusGeometry(R, r, rs, ts, arc);
}

/** Rotationskörper aus [radius, y]-Punkten (von unten nach oben). */
export function lathe(pts: [number, number][], seg = 18, phiStart = 0, phiLength = TAU): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)),
    seg,
    phiStart,
    phiLength,
  );
}

/** Verjüngte Kapsel: Gelenk bei y=0, reicht bis y=-len. */
export function limb(r0: number, r1: number, len: number, seg = 12): THREE.BufferGeometry {
  const pts: [number, number][] = [];
  const steps = 5;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * (Math.PI / 2);
    pts.push([r1 * Math.cos(a), -len + r1 * Math.sin(a)]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push([r0 * Math.cos(a), r0 * Math.sin(a)]);
  }
  return lathe(pts, seg);
}

/** Verjüngte Röhre entlang einer Kurve (Hörner, Klauen, Schwänze, Stacheln). */
export function tube(pts: V3[], r0: number, r1: number, radial = 8, segs = 14): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, P);
    const r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * TAU;
      N.copy(frames.normals[i]).multiplyScalar(Math.cos(v)).addScaledVector(frames.binormals[i], Math.sin(v)).normalize();
      pos.push(P.x + N.x * r, P.y + N.y * r, P.z + N.z * r);
      nrm.push(N.x, N.y, N.z);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = (i + 1) * (radial + 1) + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** Facettierter Brocken (Steine, Krusten). */
export function rock(r: number, seed: number, amount = 0.28): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = fbm(x / r * 1.3 + seed, y / r * 1.3 + z / r * 0.7, 2, seed) - 0.5;
    const k = 1 + n * amount * 2;
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Verformt jede Vertexposition mit einer Funktion. */
export function deform(g: THREE.BufferGeometry, fn: (v: THREE.Vector3) => void): THREE.BufferGeometry {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    fn(v);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Dreht Umlaufsinn und Normalen um (Innenseiten, z. B. Kapuzenfutter). */
export function inside(g: THREE.BufferGeometry): THREE.BufferGeometry {
  ensureIndexed(g);
  const idx = g.index!;
  for (let i = 0; i < idx.count; i += 3) {
    const b = idx.getX(i + 1);
    idx.setX(i + 1, idx.getX(i + 2));
    idx.setX(i + 2, b);
  }
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}

/** Stofffalten für Rotationskörper (Roben, Röcke). */
export function folds(g: THREE.BufferGeometry, count: number, amp: number, y0: number, y1: number): THREE.BufferGeometry {
  return deform(g, (v) => {
    const a = Math.atan2(v.x, v.z);
    const t = Math.min(1, Math.max(0, (y1 - v.y) / (y1 - y0)));
    const k = 1 + Math.sin(a * count) * amp * t;
    v.x *= k;
    v.z *= k;
  });
}

// ---------------------------------------------------------------- Material
/**
 * Figuren-Material: liest Rauheit/Metall/Leuchten aus dem Vertex-Attribut
 * `aSurf` und fügt ein farbiges Randlicht (Fresnel) hinzu, damit sich Figuren
 * vom dunklen Hintergrund abheben.
 */
export function makeCharMaterial(rim: number, rimStrength = 0.55, side: THREE.Side = THREE.FrontSide, fill = 0.3): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, side });
  const rimU = { value: new THREE.Color(rim).multiplyScalar(rimStrength) };
  mat.userData.rim = rimU;
  // Aufhelllicht von der Kameraseite: die Sonne steht vor der Kamera, ohne
  // das wären Figuren nur dunkle Silhouetten
  const fillU = { value: fill };
  standsAbove(mat);
  reflective(mat, 0.6);
  mat.customProgramCacheKey = () => 'charmat-v3';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = rimU;
    sh.uniforms.uFill = fillU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSurf;\nvarying vec3 vSurf;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf;\nvRest = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vSurf;
varying vec3 vRest;
uniform vec3 uRim;
uniform float uFill;
float cHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float cNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cHash(i), cHash(i + vec3(1, 0, 0)), f.x), mix(cHash(i + vec3(0, 1, 0)), cHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(cHash(i + vec3(0, 0, 1)), cHash(i + vec3(1, 0, 1)), f.x), mix(cHash(i + vec3(0, 1, 1)), cHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        // Gebrauchsspuren: Metall mit matten Schlieren, Stoff und Haut leicht fleckig
        float cGrain = cNoise(vRest * 21.0) * 0.6 + cNoise(vRest * 57.0) * 0.4;
        float cWear = cNoise(vRest * vec3(9.0, 4.0, 9.0) + 7.0);
        roughnessFactor = clamp(vSurf.x + (cGrain - 0.5) * 0.22 + (cWear - 0.5) * 0.24 * vSurf.y, 0.08, 1.0);
        diffuseColor.rgb *= 1.0 + (cGrain - 0.5) * mix(0.26, 0.12, vSurf.y) * (1.0 - min(vSurf.z, 1.0));`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vSurf.y;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vSurf.z;
        {
          float rimF = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
          totalEmissiveRadiance += uRim * pow(rimF, 3.0);
          float key = max(0.0, dot(normal, normalize(vec3(-0.45, 0.7, 0.55))));
          totalEmissiveRadiance += diffuseColor.rgb * uFill * (0.25 + key);
        }`,
      );
  };
  return mat;
}

// ------------------------------------------------------------- Rig-Helfer
export interface CharParts {
  visual: THREE.Group;
  torso?: THREE.Group;
  head?: THREE.Group;
  armL?: THREE.Group;
  armR?: THREE.Group;
  foreL?: THREE.Group;
  foreR?: THREE.Group;
  legL?: THREE.Group;
  legR?: THREE.Group;
  shinL?: THREE.Group;
  shinR?: THREE.Group;
  tail?: THREE.Group;
  cape?: THREE.Group;
  spin?: THREE.Group;
  orb?: THREE.Mesh;
  core?: THREE.Mesh;
}

export class Rig {
  constructor(
    readonly mat: THREE.Material,
    readonly shadow: boolean,
  ) {}

  joint(parent: THREE.Object3D, name: string, p: V3, r: V3 = [0, 0, 0]): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(...p);
    g.rotation.set(...r);
    parent.add(g);
    return g;
  }

  mesh(parent: THREE.Object3D, kit: Kit, mat: THREE.Material = this.mat): THREE.Mesh {
    const m = new THREE.Mesh(kit.build(), mat);
    m.castShadow = this.shadow;
    m.receiveShadow = false;
    parent.add(m);
    return m;
  }
}
