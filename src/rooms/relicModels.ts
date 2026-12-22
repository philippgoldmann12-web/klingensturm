import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TAU } from '../math';
import type { RelicDef, RelicId } from '../relics';

/** Für jedes Relikt der Chronik eine eigene kleine Skulptur (rund 2 m groß, Mitte im Ursprung). */

type V = [number, number, number];

/** Geschliffener Stein: Facetten, in denen beim Drehen Lichtreflexe wandern. */
function gemMaterial(color: number, glow: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.08, metalness: 0.15, flatShading: true });
  m.customProgramCacheKey = () => 'relicgem';
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
      {
        // gebrochener Blick ins Innere: gedachte Rückseiten blitzen auf
        vec3 gv = normalize(vViewPosition);
        vec3 gr = refract(-gv, normal, 0.62);
        float g1 = pow(abs(sin(dot(gr, vec3(7.1, 3.3, 5.7)) * 2.3)), 9.0);
        float g2 = pow(abs(sin(dot(gr, vec3(-4.7, 8.9, 2.1)) * 1.9 + 1.0)), 14.0);
        float rim = pow(1.0 - max(dot(gv, normal), 0.0), 2.5);
        totalEmissiveRadiance *= 0.35 + g1 * 1.5 + rim * 1.6;
        totalEmissiveRadiance += (emissive * 0.5 + 0.5) * g2 * 0.9 * length(emissive);
      }`,
    );
  };
  return m;
}

function heartShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, -0.78);
  s.bezierCurveTo(-0.18, -0.52, -0.84, -0.18, -0.84, 0.3);
  s.bezierCurveTo(-0.84, 0.72, -0.26, 0.86, 0, 0.42);
  s.bezierCurveTo(0.26, 0.86, 0.84, 0.72, 0.84, 0.3);
  s.bezierCurveTo(0.84, -0.18, 0.18, -0.52, 0, -0.78);
  return s;
}

const poly = (...p: number[]): THREE.Shape => {
  const v: THREE.Vector2[] = [];
  for (let i = 0; i < p.length; i += 2) v.push(new THREE.Vector2(p[i], p[i + 1]));
  return new THREE.Shape(v);
};

const plate = (s: THREE.Shape, depth: number, bevel: number, seg = 3): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: seg, curveSegments: 18 }).translate(0, 0, -depth / 2);

const lathe = (...p: number[]): THREE.BufferGeometry => {
  const v: THREE.Vector2[] = [];
  for (let i = 0; i < p.length; i += 2) v.push(new THREE.Vector2(p[i], p[i + 1]));
  return new THREE.LatheGeometry(v, 56);
};

/** Kristallspitze: sechskantiges Prisma mit Spitze, Fuß bei y = 0 */
const shard = (r: number, h: number): THREE.BufferGeometry => lathe6(r * 0.72, 0, r, h * 0.35, r * 0.82, h * 0.72, 0.001, h);
const lathe6 = (...p: number[]): THREE.BufferGeometry => {
  const v: THREE.Vector2[] = [];
  for (let i = 0; i < p.length; i += 2) v.push(new THREE.Vector2(p[i], p[i + 1]));
  return new THREE.LatheGeometry(v, 6);
};

/** Verjüngter Schlauch entlang einer Kurve (Zähne, Hörner) */
function horn(pts: V[], r0: number, r1: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  const segs = 26;
  const radial = 18;
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const p = g.attributes.position as THREE.BufferAttribute;
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    curve.getPointAt(i / segs, c);
    const k = i / segs;
    const r = r0 + (r1 - r0) * Math.pow(k, 1.5);
    for (let j = 0; j <= radial; j++) {
      const n = i * (radial + 1) + j;
      v.fromBufferAttribute(p, n).sub(c).multiplyScalar(r).add(c);
      p.setXYZ(n, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

/** Feder: schmale, leicht gewölbte Fahne mit Kiel */
function feather(len: number, w: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(-w, len * 0.2, -w * 1.1, len * 0.7, -w * 0.1, len);
  s.bezierCurveTo(w * 0.8, len * 0.85, w * 0.9, len * 0.3, 0, 0);
  const g = plate(s, 0.012, 0.016, 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + Math.pow(p.getY(i) / len, 2) * len * 0.16 - Math.abs(p.getX(i)) * 0.35);
  g.computeVertexNormals();
  return g;
}

export function buildRelicModel(def: RelicDef, discovered: boolean): THREE.Group {
  const g = new THREE.Group();
  const c = discovered ? def.color : 0x2a2736;
  const std = (color: number, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color: discovered ? color : 0x262430, roughness: discovered ? roughness : 0.7, metalness, ...extra });
  // helle Farben glühen schwächer, sonst werden sie weiß
  const tone = new THREE.Color(c);
  const lum = tone.r * 0.3 + tone.g * 0.59 + tone.b * 0.11;
  const deep = tone.clone().offsetHSL(0, 0.12, -lum * 0.16).getHex();
  const gem = gemMaterial(discovered ? deep : c, discovered ? 0.62 - lum * 0.42 : 0.12);
  const gold = std(0xe0b050, 0.24, 0.95);
  const steel = std(0xb8c4d8, 0.22, 0.95);
  const dark = std(0x1c1a24, 0.42, 0.55);
  const bone = std(0xe8dcc0, 0.45, 0);
  const wood = std(0x5a3a24, 0.7, 0);
  const hot = new THREE.MeshBasicMaterial({ color: new THREE.Color(discovered ? c : 0x3a3750).lerp(new THREE.Color(1, 1, 1), discovered ? 0.15 : 0).multiplyScalar(discovered ? 2.1 - lum * 0.8 : 0.6) });

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, p: V = [0, 0, 0], r: V = [0, 0, 0], s: number | V = 1): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...p);
    m.rotation.set(...r);
    if (typeof s === 'number') m.scale.setScalar(s);
    else m.scale.set(...s);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  const around = (n: number, fn: (a: number, i: number) => void): void => {
    for (let i = 0; i < n; i++) fn((i / n) * TAU, i);
  };
  const ring = (R: number, r: number, mat: THREE.Material, p: V = [0, 0, 0], rot: V = [0, 0, 0]) => add(new THREE.TorusGeometry(R, r, 14, 80), mat, p, rot);
  const brilliant = (r: number): THREE.BufferGeometry => {
    const v = [0.001, -r * 1.05, r * 0.55, -r * 0.4, r, 0, r * 0.82, r * 0.28, r * 0.5, r * 0.42, 0.001, r * 0.42];
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < v.length; i += 2) pts.push(new THREE.Vector2(v[i], v[i + 1]));
    return new THREE.LatheGeometry(pts, 8);
  };
  const crown = (mat: THREE.Material, spike: (a: number, i: number) => void, n: number): void => {
    add(lathe(0.74, -0.42, 0.8, -0.44, 0.83, -0.36, 0.8, -0.3, 0.84, 0.02, 0.88, 0.06, 0.86, 0.12, 0.78, 0.12, 0.74, 0.02, 0.74, -0.42), mat);
    around(n, spike);
  };
  const dagger = (blade: THREE.Material, curve: number): void => {
    const s = new THREE.Shape();
    s.moveTo(-0.15, -0.1);
    s.quadraticCurveTo(-0.2 - curve, 0.6, 0.02 + curve, 1.25);
    s.quadraticCurveTo(0.24 - curve * 0.6, 0.6, 0.15, -0.1);
    add(plate(s, 0.02, 0.05, 1), blade, [0, 0, 0]);
    add(horn([[-0.5, -0.02, 0], [-0.25, -0.14, 0], [0, -0.16, 0], [0.25, -0.14, 0], [0.5, -0.02, 0]], 0.07, 0.07), gold);
    add(new THREE.CylinderGeometry(0.075, 0.09, 0.56, 16), wood, [0, -0.46, 0]);
    for (let i = 0; i < 5; i++) ring(0.088, 0.014, gold, [0, -0.28 - i * 0.09, 0], [Math.PI / 2, 0, 0]);
    add(brilliant(0.13), gem, [0, -0.84, 0]);
    add(brilliant(0.11), gem, [0, -0.13, 0.08], [Math.PI / 2, 0, 0]);
  };

  const make: Record<RelicId, () => void> = {
    // ---- Glut
    glutherz: () => {
      add(plate(heartShape(), 0.2, 0.2, 4), gem);
      ring(0.98, 0.035, gold, [0, 0, 0], [0.4, 0.9, 0]);
      ring(0.98, 0.035, gold, [0, 0, 0], [0.4, -0.7, 0]);
      add(new THREE.OctahedronGeometry(0.16), hot, [0, 0.05, 0.36]);
      around(7, (a, i) => add(new THREE.OctahedronGeometry(0.05 + (i % 3) * 0.02), hot, [Math.cos(a) * 1.05, Math.sin(a * 2) * 0.35, Math.sin(a) * 1.05], [a, a, 0]));
    },
    aschenmantel: () => {
      const cloak = new THREE.CylinderGeometry(0.28, 0.92, 1.6, 72, 24, true, 0.5, TAU - 1);
      const p = cloak.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getX(i), p.getZ(i));
        const k = 0.5 - p.getY(i) / 1.6;
        const f = 1 + Math.sin(a * 11) * 0.1 * k + Math.sin(a * 5 + 1) * 0.07 * k;
        p.setXYZ(i, p.getX(i) * f, p.getY(i), p.getZ(i) * f);
      }
      cloak.computeVertexNormals();
      add(cloak, std(0x3a2420, 0.85, 0.05, { side: THREE.DoubleSide, emissive: discovered ? 0x501404 : 0, emissiveIntensity: 0.6 }), [0, -0.12, 0]);
      add(horn([[-0.32, 0.72, 0.1], [-0.36, 0.62, -0.2], [0, 0.72, -0.38], [0.36, 0.62, -0.2], [0.32, 0.72, 0.1]], 0.12, 0.12), dark);
      add(new THREE.SphereGeometry(0.3, 28, 18), dark, [0, 0.76, -0.04]);
      add(new THREE.SphereGeometry(0.045, 10, 8), hot, [-0.1, 0.78, 0.25]);
      add(new THREE.SphereGeometry(0.045, 10, 8), hot, [0.1, 0.78, 0.25]);
      add(brilliant(0.13), gem, [0, 0.48, 0.32], [Math.PI / 2, 0, 0]);
      ring(0.15, 0.03, gold, [0, 0.48, 0.32]);
      around(16, (a, i) => add(new THREE.OctahedronGeometry(0.035 + (i % 3) * 0.015), hot, [Math.cos(a) * 0.98, -0.95 + (i % 4) * 0.12, Math.sin(a) * 0.98]));
    },
    schmiedefunken: () => {
      const s = poly(-0.75, 0.3, 0.8, 0.3, 0.8, 0.16, 0.5, 0.04, 0.3, -0.12, 0.32, -0.26, 0.58, -0.38, 0.58, -0.52, -0.58, -0.52, -0.58, -0.38, -0.32, -0.26, -0.3, -0.12, -0.55, 0.06, -0.75, 0.12);
      add(plate(s, 0.42, 0.05), dark);
      add(new THREE.ConeGeometry(0.2, 0.7, 28).rotateZ(Math.PI / 2), dark, [-1.08, 0.2, 0]);
      add(new RoundedBoxGeometry(0.9, 0.12, 0.2, 3, 0.03), hot, [0, 0.42, 0]);
      around(12, (a, i) => add(new THREE.OctahedronGeometry(0.05 + (i % 3) * 0.025), i % 2 ? gem : hot, [Math.cos(a) * (0.3 + (i % 4) * 0.2), 0.7 + ((i * 7) % 5) * 0.13, Math.sin(a) * (0.3 + (i % 3) * 0.2)], [a, a * 2, 0]));
    },
    berserkerzahn: () => {
      add(horn([[0.1, 0.62, 0], [0.28, 0.2, 0], [0.18, -0.36, 0], [-0.32, -0.92, 0]], 0.34, 0.01), bone);
      add(lathe(0, 0.3, 0.3, 0.3, 0.38, 0.12, 0.4, -0.08, 0.36, -0.12, 0, -0.12), gold, [0.1, 0.66, 0], [0, 0, -0.2]);
      ring(0.17, 0.04, gold, [0.16, 1.08, 0]);
      around(6, (a) => add(brilliant(0.08), gem, [0.12 + Math.cos(a) * 0.38, 0.68, Math.sin(a) * 0.38], [0, -a, -Math.PI / 2]));
      add(horn([[0.4, 0.1, 0.24], [0.4, -0.2, 0.22], [0.2, -0.5, 0.15]], 0.02, 0.01), hot);
    },
    phoenixfeder: () => {
      add(feather(1.9, 0.34), gem, [0, -0.95, 0], [0, 0, 0]);
      add(feather(1.45, 0.24), hot, [0, -0.85, 0.06], [0, 0, 0]);
      for (const s of [-1, 1]) for (let i = 0; i < 4; i++) add(feather(0.95 - i * 0.12, 0.17), i % 2 ? gold : gem, [s * 0.05, -0.75 + i * 0.22, 0], [0.1, 0, -s * (0.75 - i * 0.12)]);
      add(new THREE.CylinderGeometry(0.03, 0.045, 0.6, 12), gold, [0, -1.05, 0]);
      add(brilliant(0.13), gem, [0, -0.78, 0.12], [Math.PI / 2, 0, 0]);
    },
    sonnenkrone: () => {
      crown(gold, (a, i) => {
        add(new THREE.ConeGeometry(i % 2 ? 0.09 : 0.13, i % 2 ? 0.5 : 0.85, 4), gold, [Math.sin(a) * 0.82, i % 2 ? 0.32 : 0.5, Math.cos(a) * 0.82], [0, a, 0]);
        if (!(i % 2)) add(brilliant(0.11), gem, [Math.sin(a) * 0.86, -0.14, Math.cos(a) * 0.86], [Math.PI / 2, 0, -a]);
      }, 12);
      add(new THREE.SphereGeometry(0.26, 32, 20), hot, [0, 0.38, 0]);
      around(12, (a) => add(new THREE.ConeGeometry(0.05, 0.3, 4), hot, [Math.cos(a) * 0.42, 0.38 + Math.sin(a) * 0.42, 0], [0, 0, a - Math.PI / 2]));
    },
    // ---- Sturm
    blitzsporn: () => {
      add(plate(poly(0.2, 1.05, -0.42, 0.02, -0.06, 0.02, -0.3, -1.05, 0.48, 0.22, 0.08, 0.22, 0.46, 1.05), 0.1, 0.06, 1), gem);
      ring(0.8, 0.05, gold, [0, 0, 0], [1.25, 0, 0]);
      around(10, (a) => add(new THREE.ConeGeometry(0.06, 0.24, 4), gold, [Math.cos(a) * 0.95, Math.sin(a) * 0.3, Math.sin(a) * 0.9], [Math.PI / 2 - 0.3, 0, -a - Math.PI / 2 + Math.PI]));
      around(3, (a) => add(new THREE.OctahedronGeometry(0.08), hot, [Math.cos(a + 1) * 0.62, 0.5 - a * 0.2, Math.sin(a + 1) * 0.62]));
    },
    windtanz: () => {
      for (const s of [-1, 1]) for (let i = 0; i < 6; i++) add(feather(1.25 - i * 0.13, 0.17), i % 2 ? steel : gem, [s * 0.14, -0.35 + i * 0.03, -i * 0.03], [0.15, s * 0.25, -s * (0.35 + i * 0.3)]);
      add(brilliant(0.24), gem, [0, -0.32, 0.05], [Math.PI / 2, 0, 0]);
      ring(0.27, 0.045, gold, [0, -0.32, 0.05]);
      add(horn([[0, -0.6, 0], [0.1, -0.85, 0.02], [0, -1.1, 0]], 0.05, 0.01), gold);
    },
    donnerring: () => {
      ring(0.72, 0.13, gold, [0, -0.18, 0]);
      ring(0.72, 0.045, dark, [0, -0.18, 0.12]);
      add(lathe(0.2, 0, 0.36, 0.08, 0.42, 0.22, 0.36, 0.26, 0.2, 0.1), gold, [0, 0.55, 0]);
      add(brilliant(0.38), gem, [0, 0.92, 0]);
      around(4, (a) => add(horn([[Math.cos(a) * 0.38, 0.6, Math.sin(a) * 0.38], [Math.cos(a) * 0.44, 0.85, Math.sin(a) * 0.44], [Math.cos(a) * 0.3, 1.06, Math.sin(a) * 0.3]], 0.04, 0.025), gold));
      for (const s of [-1, 1]) add(plate(poly(0.04, 0.3, -0.12, 0, 0, 0, -0.06, -0.3, 0.14, 0.05, 0.02, 0.05, 0.12, 0.3), 0.03, 0.015, 1), hot, [s * 0.98, 0.1, 0], [0, 0, s * -0.3]);
    },
    zeitscherbe: () => {
      const glass = new THREE.MeshStandardMaterial({ color: 0xd8f4ff, transparent: true, opacity: 0.24, roughness: 0.03, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false });
      add(lathe(0.5, 0.82, 0.56, 0.6, 0.46, 0.3, 0.2, 0.1, 0.07, 0, 0.2, -0.1, 0.46, -0.3, 0.56, -0.6, 0.5, -0.82), glass);
      add(lathe(0, -0.8, 0.48, -0.8, 0.53, -0.6, 0.3, -0.42, 0.001, -0.24), gem);
      add(lathe(0.001, 0.02, 0.18, 0.12, 0.38, 0.28, 0.4, 0.34, 0.001, 0.3), gem);
      add(new THREE.CylinderGeometry(0.018, 0.018, 0.5, 8), hot, [0, -0.15, 0]);
      for (const s of [-1, 1]) add(lathe(0, 0, 0.7, 0, 0.74, 0.05, 0.7, 0.12, 0.6, 0.16, 0, 0.16), gold, [0, s > 0 ? 0.82 : -0.98, 0]);
      around(4, (a) => {
        add(new THREE.CylinderGeometry(0.035, 0.035, 1.66, 12), gold, [Math.cos(a) * 0.63, 0, Math.sin(a) * 0.63]);
        add(new THREE.SphereGeometry(0.07, 16, 12), gold, [Math.cos(a) * 0.63, 0, Math.sin(a) * 0.63]);
      });
    },
    sturmkompass: () => {
      const tilt: V = [0.95, 0, 0];
      add(lathe(0, -0.1, 0.85, -0.1, 0.95, -0.02, 0.95, 0.12, 0.88, 0.17, 0.82, 0.12, 0.82, 0.04, 0, 0.04), gold, [0, 0, 0], tilt);
      const face = new THREE.Group();
      face.rotation.set(...tilt);
      g.add(face);
      const put = (geo: THREE.BufferGeometry, mat: THREE.Material, p: V, r: V = [0, 0, 0]) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(...p);
        m.rotation.set(...r);
        face.add(m);
      };
      put(new THREE.CylinderGeometry(0.8, 0.8, 0.03, 56), dark, [0, 0.05, 0]);
      around(8, (a, i) => put(plate(poly(0, i % 2 ? 0.42 : 0.68, 0.07, 0.12, 0, 0, -0.07, 0.12), 0.015, 0.012, 1), i % 2 ? gold : steel, [0, 0.085, 0], [-Math.PI / 2, 0, a]));
      put(plate(poly(0, 0.62, 0.09, 0, 0, -0.62, -0.09, 0), 0.03, 0.025, 1), gem, [0, 0.17, 0], [-Math.PI / 2, 0, 0.5]);
      put(new THREE.SphereGeometry(0.08, 20, 14), gold, [0, 0.2, 0]);
      ring(1.12, 0.03, steel, [0, 0, 0], [0.2, 0.6, 0]);
    },
    himmelszepter: () => {
      add(new THREE.CylinderGeometry(0.055, 0.075, 1.6, 20), steel, [0, -0.42, 0]);
      for (const y of [-1.15, -0.7, 0.1, 0.3]) ring(0.085, 0.03, gold, [0, y, 0], [Math.PI / 2, 0, 0]);
      add(brilliant(0.13), gem, [0, -1.28, 0], [Math.PI, 0, 0]);
      add(new THREE.IcosahedronGeometry(0.3, 1), gem, [0, 0.78, 0]);
      add(new THREE.SphereGeometry(0.15, 20, 14), hot, [0, 0.78, 0]);
      around(4, (a) => add(horn([[Math.cos(a) * 0.06, 0.3, Math.sin(a) * 0.06], [Math.cos(a) * 0.42, 0.55, Math.sin(a) * 0.42], [Math.cos(a) * 0.4, 0.95, Math.sin(a) * 0.4], [Math.cos(a) * 0.12, 1.2, Math.sin(a) * 0.12]], 0.05, 0.015), gold));
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++) add(feather(0.55 - i * 0.1, 0.1), steel, [s * 0.08, 0.25, 0], [0, 0, -s * (0.9 + i * 0.35)]);
    },
    // ---- Frost
    frostkranz: () => {
      ring(0.74, 0.055, steel);
      around(22, (a, i) => {
        const big = i % 3 === 0;
        add(shard(big ? 0.1 : 0.065, big ? 0.62 : 0.4), gem, [Math.cos(a) * 0.74, Math.sin(a) * 0.74, (i % 2 ? 1 : -1) * 0.05], [(i % 2 ? 1 : -1) * 0.35, 0, a - Math.PI / 2 + (i % 2 ? 0.45 : -0.3)]);
      });
      around(6, (a) => add(new THREE.OctahedronGeometry(0.07), hot, [Math.cos(a + 0.5) * 0.42, Math.sin(a + 0.5) * 0.42, 0]));
    },
    reifaegis: () => {
      const s = new THREE.Shape();
      s.moveTo(0, 0.92);
      s.quadraticCurveTo(0.4, 0.8, 0.8, 0.82);
      s.quadraticCurveTo(0.84, -0.4, 0, -1.05);
      s.quadraticCurveTo(-0.84, -0.4, -0.8, 0.82);
      s.quadraticCurveTo(-0.4, 0.8, 0, 0.92);
      add(plate(s, 0.05, 0.08, 4), steel, [0, 0, -0.06], [0, 0, 0], 1.04);
      add(plate(s, 0.05, 0.07, 1), gem, [0, 0, 0.05], [0, 0, 0], 0.86);
      around(6, (a) => {
        add(shard(0.06, 0.5), hot, [0, -0.02, 0.2], [0, 0, a]);
        for (const k of [-1, 1]) add(shard(0.035, 0.18), hot, [Math.sin(-a) * 0.3, -0.02 + Math.cos(a) * 0.3, 0.2], [0, 0, a + k * 0.9]);
      });
      add(brilliant(0.13), gem, [0, -0.02, 0.24], [Math.PI / 2, 0, 0]);
    },
    gletscherkern: () => {
      add(new THREE.IcosahedronGeometry(0.34, 1), hot);
      const n = 26;
      for (let i = 0; i < n; i++) {
        const y = 1 - ((i + 0.5) / n) * 2;
        const q = Math.sqrt(1 - y * y);
        const a = i * 2.39996;
        const dir = new THREE.Vector3(Math.cos(a) * q, y, Math.sin(a) * q);
        const m = add(shard(0.13 + (i % 3) * 0.04, 0.6 + ((i * 5) % 7) * 0.09), gem, [dir.x * 0.22, dir.y * 0.22, dir.z * 0.22]);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      }
    },
    kristallspiegel: () => {
      const mirror = std(0xf4faff, 0.02, 1);
      add(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 64).rotateX(Math.PI / 2), mirror, [0, 0.32, 0], [0, 0, 0], [0.86, 1.1, 1]);
      add(new THREE.TorusGeometry(0.64, 0.075, 14, 80), gold, [0, 0.32, 0], [0, 0, 0], [0.86, 1.1, 1]);
      around(10, (a, i) => add(i % 2 ? brilliant(0.08) : shard(0.07, 0.34), gem, [Math.cos(a) * 0.62, 0.32 + Math.sin(a) * 0.78, 0], i % 2 ? [Math.PI / 2, 0, 0] : [0, 0, a - Math.PI / 2]));
      add(lathe(0.05, -1.15, 0.1, -1.08, 0.05, -0.98, 0.06, -0.7, 0.09, -0.52, 0.06, -0.44), gold);
      add(brilliant(0.1), gem, [0, -1.18, 0], [Math.PI, 0, 0]);
    },
    winterkrone: () => {
      crown(steel, (a, i) => {
        const h = i % 2 ? 0.55 : 0.95;
        add(shard(i % 2 ? 0.1 : 0.14, h), gem, [Math.sin(a) * 0.8, 0.06, Math.cos(a) * 0.8], [Math.cos(a) * 0.16, 0, -Math.sin(a) * 0.16]);
        if (!(i % 2)) add(brilliant(0.09), gem, [Math.sin(a) * 0.86, -0.14, Math.cos(a) * 0.86], [Math.PI / 2, 0, -a]);
      }, 12);
      around(6, (a) => add(shard(0.04, 0.3), hot, [0, 0.45, 0], [0, 0, a]));
    },
    rauhreif: () => {
      dagger(gem, 0.02);
      for (let i = 0; i < 9; i++) add(shard(0.05, 0.24 + (i % 3) * 0.08), gem, [(i % 2 ? 1 : -1) * 0.12, 0.1 + i * 0.1, 0], [i % 3 ? 0.5 : -0.5, 0, (i % 2 ? -1 : 1) * 1.1]);
    },
    // ---- Blut
    blutkelch: () => {
      add(lathe(0, -0.95, 0.5, -0.95, 0.54, -0.88, 0.4, -0.8, 0.14, -0.7, 0.08, -0.55, 0.16, -0.42, 0.08, -0.3, 0.1, -0.16, 0.34, -0.04, 0.56, 0.2, 0.64, 0.52, 0.66, 0.78, 0.62, 0.8, 0.58, 0.54, 0.5, 0.26, 0.001, 0.02), gold);
      add(new THREE.CylinderGeometry(0.6, 0.58, 0.04, 56), gem, [0, 0.64, 0]);
      add(new THREE.CylinderGeometry(0.3, 0.3, 0.02, 40), hot, [0, 0.67, 0]);
      around(8, (a) => add(brilliant(0.085), gem, [Math.cos(a) * 0.62, 0.42, Math.sin(a) * 0.62], [0, -a, -Math.PI / 2]));
      add(horn([[0.62, 0.7, 0], [0.7, 0.55, 0], [0.7, 0.3, 0], [0.69, 0.2, 0]], 0.05, 0.02), gem);
      add(new THREE.SphereGeometry(0.06, 16, 12), gem, [0.69, 0.02, 0]);
    },
    dornenpanzer: () => {
      const chest = new THREE.SphereGeometry(0.8, 48, 32, 0, TAU, 0.42, 1.75);
      const p = chest.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i);
        const waist = 1 - Math.max(0, -y - 0.1) * 0.35;
        p.setXYZ(i, p.getX(i) * waist, y * 1.15, p.getZ(i) * 0.68 * waist + (p.getZ(i) > 0 ? Math.abs(Math.sin(p.getX(i) * 3.4)) * 0.07 : 0));
      }
      chest.computeVertexNormals();
      add(chest, std(0x5a6070, 0.3, 0.9, { side: THREE.DoubleSide }), [0, -0.1, 0]);
      ring(0.42, 0.055, gold, [0, 0.72, 0], [Math.PI / 2, 0, 0]).scale.set(0.95, 0.72, 1);
      ring(0.66, 0.05, gold, [0, -0.62, 0], [Math.PI / 2, 0, 0]).scale.set(1, 0.68, 1);
      const n = 22;
      for (let i = 0; i < n; i++) {
        const y = 0.62 - ((i + 0.5) / n) * 1.1;
        const q = Math.sqrt(Math.max(0, 1 - y * y));
        const a = i * 2.39996;
        const dir = new THREE.Vector3(Math.cos(a) * q, y, Math.sin(a) * q);
        const m = add(new THREE.ConeGeometry(0.065, 0.34, 10).translate(0, 0.14, 0), i % 3 ? steel : gem, [dir.x * 0.76, dir.y * 0.9 - 0.1, dir.z * 0.53]);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.setZ(dir.z * 1.4).normalize());
      }
      add(brilliant(0.17), gem, [0, 0.18, 0.62], [Math.PI / 2, 0, 0]);
    },
    vampirfang: () => {
      for (const s of [-1, 1]) add(horn([[s * 0.42, 0.45, 0], [s * 0.46, 0.05, 0.12], [s * 0.38, -0.45, 0.1], [s * 0.24, -0.9, -0.08]], 0.2, 0.008), bone);
      for (const s of [-1, 1]) add(lathe(0, 0.2, 0.2, 0.18, 0.25, 0, 0.24, -0.1, 0, -0.1), gold, [s * 0.42, 0.5, 0]);
      add(horn([[-0.42, 0.62, 0], [-0.3, 0.92, 0], [0, 1.02, 0], [0.3, 0.92, 0], [0.42, 0.62, 0]], 0.06, 0.06), gold);
      add(brilliant(0.22), gem, [0, 0.72, 0]);
      for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.055, 16, 12), gem, [s * 0.24, -1.04, -0.08], [0, 0, 0], [1, 1.5, 1]);
    },
    opferdolch: () => {
      g.rotation.z = -0.3;
      dagger(steel, 0.14);
      add(horn([[0.02, 0, 0.07], [-0.02, 0.45, 0.07], [0.1, 0.95, 0.05]], 0.03, 0.008), gem);
    },
    herzschlag: () => {
      add(plate(heartShape(), 0.24, 0.18, 6), gem, [0, 0, 0], [0, 0, 0], 0.72);
      around(6, (a) => add(horn([[0, -1.02, 0], [Math.cos(a) * 0.72, -0.5, Math.sin(a) * 0.72], [Math.cos(a) * 0.86, 0.15, Math.sin(a) * 0.86], [Math.cos(a) * 0.5, 0.75, Math.sin(a) * 0.5], [0, 0.98, 0]], 0.035, 0.035), gold));
      ring(0.86, 0.035, gold, [0, 0.1, 0], [Math.PI / 2, 0, 0]);
      ring(0.12, 0.03, gold, [0, 1.1, 0]);
      add(new THREE.SphereGeometry(0.07, 18, 12), gold, [0, -1.06, 0]);
    },
    blutmondkrone: () => {
      crown(dark, (a, i) => {
        add(horn([[Math.sin(a) * 0.8, 0.05, Math.cos(a) * 0.8], [Math.sin(a) * 0.95, 0.35, Math.cos(a) * 0.95], [Math.sin(a) * 0.78, 0.72 + (i % 2) * 0.2, Math.cos(a) * 0.78]], 0.09, 0.008), dark);
        add(brilliant(0.085), gem, [Math.sin(a) * 0.86, -0.14, Math.cos(a) * 0.86], [Math.PI / 2, 0, -a]);
      }, 9);
      ring(0.83, 0.03, gold, [0, -0.4, 0], [Math.PI / 2, 0, 0]);
      const s = new THREE.Shape();
      s.absarc(0, 0, 0.42, 0.6, TAU - 0.6, false);
      s.absarc(0.24, 0, 0.32, TAU - 0.95, 0.95, true);
      add(plate(s, 0.06, 0.04, 2), hot, [0, 0.62, 0], [0, 0, 0.5]);
    },
    // ---- Leere
    seelenmagnet: () => {
      const s = new THREE.Shape();
      s.moveTo(-0.72, 0.6);
      s.lineTo(-0.72, -0.1);
      s.absarc(0, -0.1, 0.72, Math.PI, TAU, false);
      s.lineTo(0.72, 0.6);
      s.lineTo(0.34, 0.6);
      s.lineTo(0.34, -0.1);
      s.absarc(0, -0.1, 0.34, 0, Math.PI, true);
      s.lineTo(-0.34, 0.6);
      add(plate(s, 0.26, 0.06, 4), gem);
      for (const k of [-1, 1]) add(new RoundedBoxGeometry(0.52, 0.34, 0.42, 3, 0.05), steel, [k * 0.53, 0.72, 0]);
      for (let i = 0; i < 3; i++) add(new THREE.TorusGeometry(0.4 + i * 0.16, 0.018, 8, 48, Math.PI), hot, [0, 0.98 + i * 0.03, 0]);
      add(new THREE.OctahedronGeometry(0.17), hot, [0, 0.62, 0]);
    },
    henkerbeil: () => {
      add(new THREE.CylinderGeometry(0.06, 0.07, 2.1, 16), wood, [0.1, -0.05, 0]);
      const s = new THREE.Shape();
      s.moveTo(0.1, 0.85);
      s.quadraticCurveTo(-0.35, 0.78, -0.78, 1.0);
      s.quadraticCurveTo(-1.08, 0.45, -0.82, -0.12);
      s.quadraticCurveTo(-0.4, 0.12, 0.1, 0.28);
      add(plate(s, 0.05, 0.05, 1), steel);
      add(plate(poly(0.1, 0.8, 0.52, 0.56, 0.1, 0.34), 0.05, 0.04, 1), steel);
      for (const y of [0.9, 0.22, -0.7, -1.05]) ring(0.09, 0.035, gold, [0.1, y, 0], [Math.PI / 2, 0, 0]);
      add(brilliant(0.15), gem, [-0.25, 0.56, 0.1], [Math.PI / 2, 0, 0]);
      add(horn([[-0.8, 0.95, 0.03], [-0.98, 0.45, 0.03], [-0.82, -0.05, 0.03]], 0.028, 0.028), hot);
    },
    schattenklon: () => {
      const robe = lathe(0.001, 0.98, 0.17, 0.92, 0.26, 0.74, 0.24, 0.56, 0.3, 0.42, 0.34, 0.1, 0.42, -0.5, 0.56, -0.98, 0, -0.98);
      add(robe, dark, [-0.32, 0, 0.14]);
      add(new THREE.SphereGeometry(0.035, 10, 8), hot, [-0.4, 0.74, 0.38]);
      add(new THREE.SphereGeometry(0.035, 10, 8), hot, [-0.24, 0.74, 0.38]);
      const ghost = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: discovered ? 0.7 : 0.1, transparent: true, opacity: 0.42, roughness: 0.3, depthWrite: false });
      add(robe.clone(), ghost, [0.4, 0.06, -0.16]);
      add(new THREE.SphereGeometry(0.035, 10, 8), hot, [0.32, 0.8, 0.08]);
      add(new THREE.SphereGeometry(0.035, 10, 8), hot, [0.48, 0.8, 0.08]);
      ring(0.92, 0.03, gold, [0, -0.98, 0], [Math.PI / 2, 0, 0]);
      ring(1.02, 0.02, gold, [0, 0, 0], [0.2, 0.5, 0]);
    },
    glueckswuerfel: () => {
      const die = new THREE.Group();
      die.rotation.set(0.6, 0.65, 0.2);
      g.add(die);
      const put = (geo: THREE.BufferGeometry, mat: THREE.Material, p: V) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(...p);
        m.castShadow = true;
        die.add(m);
      };
      put(new RoundedBoxGeometry(1.15, 1.15, 1.15, 5, 0.17), std(c, 0.18, 0.3, { emissive: c, emissiveIntensity: discovered ? 0.18 : 0 }), [0, 0, 0]);
      const pip = new THREE.SphereGeometry(0.095, 20, 14);
      const o = 0.3;
      const faces: [number, number][][] = [[[0, 0]], [[-o, -o], [o, o]], [[-o, -o], [0, 0], [o, o]], [[-o, -o], [o, o], [-o, o], [o, -o]], [[-o, -o], [o, o], [-o, o], [o, -o], [0, 0]], [[-o, -o], [o, o], [-o, o], [o, -o], [-o, 0], [o, 0]]];
      const e = 0.56;
      const at: ((u: number, v: number) => V)[] = [(u, v) => [u, v, e], (u, v) => [e, u, v], (u, v) => [u, e, v], (u, v) => [u, -e, v], (u, v) => [-e, u, v], (u, v) => [u, v, -e]];
      faces.forEach((f, i) => f.forEach(([u, v]) => put(pip, hot, at[i](u, v))));
      ring(1.1, 0.03, gold, [0, 0, 0], [1.2, 0.3, 0]);
      add(new THREE.OctahedronGeometry(0.09), hot, [1.05, 0.3, 0.25]);
      add(new THREE.OctahedronGeometry(0.07), hot, [-1.05, -0.3, -0.25]);
    },
    zwiegesicht: () => {
      const face = (mat: THREE.Material, front: number, smile: number): void => {
        const mask = new THREE.SphereGeometry(0.8, 48, 32, 0, Math.PI);
        const p = mask.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i);
          const y = p.getY(i);
          const nose = Math.exp(-(x * x) / 0.012) * Math.exp(-((y + 0.05) ** 2) / 0.05) * 0.2;
          const brow = Math.exp(-((Math.abs(x) - 0.28) ** 2) / 0.03) * Math.exp(-((y - 0.32) ** 2) / 0.008) * 0.08;
          p.setXYZ(i, x * (0.9 - Math.max(0, -y) * 0.28), y * 1.15, p.getZ(i) * 0.62 + nose + brow);
        }
        mask.computeVertexNormals();
        const half = new THREE.Group();
        half.rotation.y = front > 0 ? 0 : Math.PI;
        g.add(half);
        const put = (geo: THREE.BufferGeometry, m: THREE.Material, pos: V, rot: V = [0, 0, 0], sc: V = [1, 1, 1]) => {
          const o = new THREE.Mesh(geo, m);
          o.position.set(...pos);
          o.rotation.set(...rot);
          o.scale.set(...sc);
          o.castShadow = true;
          half.add(o);
        };
        put(mask, mat, [0, 0, 0.02]);
        for (const s of [-1, 1]) put(new THREE.SphereGeometry(0.13, 20, 12), hot, [s * 0.27, 0.18, 0.42], [0, 0, s * smile * 0.35], [1, 0.42, 0.45]);
        put(new THREE.TorusGeometry(0.24, 0.035, 10, 32, Math.PI), hot, [0, smile > 0 ? -0.32 : -0.56, 0.43], [0, 0, smile > 0 ? Math.PI : 0], [1, 0.75, 1]);
      };
      face(gold, 1, 1);
      face(dark, -1, -1);
      add(new THREE.TorusGeometry(0.8, 0.05, 12, 72), gem, [0, 0, 0], [0, 0, 0], [0.93, 1.16, 1]);
    },
    leerenkrone: () => {
      crown(dark, (a, i) => {
        add(shard(i % 2 ? 0.07 : 0.11, i % 2 ? 0.45 : 0.8), dark, [Math.sin(a) * 0.82, 0.08, Math.cos(a) * 0.82], [Math.cos(a) * -0.18, 0, Math.sin(a) * 0.18]);
        if (!(i % 2)) add(brilliant(0.1), gem, [Math.sin(a) * 0.86, -0.14, Math.cos(a) * 0.86], [Math.PI / 2, 0, -a]);
      }, 10);
      add(new THREE.SphereGeometry(0.27, 36, 24), new THREE.MeshBasicMaterial({ color: 0x020104 }), [0, 0.5, 0]);
      ring(0.4, 0.035, hot, [0, 0.5, 0], [1.35, 0.2, 0]);
      ring(0.52, 0.018, gem, [0, 0.5, 0], [1.35, 0.2, 0]);
      around(6, (a, i) => add(new THREE.OctahedronGeometry(0.06), gem, [Math.cos(a) * 1.08, 0.25 + (i % 3) * 0.2, Math.sin(a) * 1.08], [a, a, 0]));
    },
  };
  make[def.id]();
  return g;
}
