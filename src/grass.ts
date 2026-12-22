import * as THREE from 'three';
import { mulberry32 } from './noise';
import { sunDirection, sunTint } from './render/shared';

/** Geländedaten als GPU-Textur: R = Höhe, G = Grasdichte, B = Farbvariation, A = Trockenheit. */
export interface TerrainField {
  texture: THREE.DataTexture;
  size: number; // Texel pro Seite
  extent: number; // Weltbreite in Metern
}

/**
 * Eine Entfernungsstufe: ein gekacheltes Feld um den Spieler. Je weiter weg,
 * desto größer die Kachel und desto breiter und gebündelter die Halme.
 */
interface Ring {
  patch: number;
  count: number; // Büschel
  blades: number; // Halme je Büschel
  spread: number; // Büschelradius in Metern
  segs: number;
  width: number;
  height: number;
  /** Abstand zum Spieler: wächst zwischen [0] und [1] heran, verschwindet zwischen [2] und [3] */
  fade: [number, number, number, number];
  shadows: boolean;
  seed: number;
}

const RINGS: Ring[] = [
  { patch: 58, count: 64000, blades: 1, spread: 0, segs: 4, width: 1, height: 1, fade: [-2, -1, 19, 29], shadows: true, seed: 99173 },
  { patch: 156, count: 22000, blades: 5, spread: 0.8, segs: 2, width: 2.1, height: 1.05, fade: [17, 28, 58, 76], shadows: false, seed: 5521 },
  { patch: 360, count: 26000, blades: 4, spread: 1.7, segs: 2, width: 4.6, height: 1.3, fade: [54, 74, 152, 178], shadows: false, seed: 7741 },
];

function ringGeometry(ring: Ring): THREE.InstancedBufferGeometry {
  const rng = mulberry32(ring.seed);
  const verts: number[] = [];
  const blade: number[] = [];
  const idx: number[] = [];
  for (let b = 0; b < ring.blades; b++) {
    // Lage des Halms im Büschel: x, z, Drehung, Höhe
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * ring.spread;
    const data = [Math.cos(a) * r, Math.sin(a) * r, ring.blades > 1 ? rng() * Math.PI * 2 : 0, ring.blades > 1 ? 0.7 + rng() * 0.5 : 1];
    const base = verts.length / 3;
    for (let i = 0; i < ring.segs; i++) {
      const h = i / ring.segs;
      const w = 0.5 * Math.pow(1 - h, 0.75);
      verts.push(-w, h, 0, w, h, 0);
      blade.push(...data, ...data);
    }
    verts.push(0, 1, 0);
    blade.push(...data);
    for (let i = 0; i < ring.segs - 1; i++) {
      const k = base + i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const last = base + (ring.segs - 1) * 2;
    idx.push(last, last + 1, base + ring.segs * 2);
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(verts.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 4));
  geo.setIndex(idx);

  const off = new Float32Array(ring.count * 4);
  const rnd = new Float32Array(ring.count);
  for (let i = 0; i < ring.count; i++) {
    off[i * 4] = rng() * ring.patch;
    off[i * 4 + 1] = rng() * ring.patch;
    off[i * 4 + 2] = rng() * Math.PI * 2;
    off[i * 4 + 3] = 0.32 + Math.pow(rng(), 1.8) * 0.5;
    rnd[i] = rng();
  }
  geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 1));
  geo.instanceCount = ring.count;
  return geo;
}

/** Eigene Halmfarben (und Höhenfaktor) für andere Welten. */
export interface GrassPalette {
  baseA: number;
  baseB: number;
  tipA: number;
  tipB: number;
  dry: number;
  height?: number;
}

/** Farbe als GLSL-Literal im linearen Arbeitsfarbraum */
function glslColor(hex: number): string {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
}

/**
 * Prozedurales Gras auf der GPU: Halme in Entfernungsstufen, die den Spieler
 * "umwickeln" (toroidales Kacheln), mit Wind, Spieler-Verdrängung und
 * Gegenlicht-Durchscheinen.
 */
export class Grass {
  private shared: {
    uTime: { value: number };
    uCenter: { value: THREE.Vector2 };
    uPlayer: { value: THREE.Vector3 };
    uField: { value: THREE.Texture };
    uFieldSize: { value: number };
    uFieldExtent: { value: number };
  };

  constructor(
    scene: THREE.Scene,
    field: TerrainField,
    private palette?: GrassPalette,
  ) {
    this.shared = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector2() },
      uPlayer: { value: new THREE.Vector3() },
      uField: { value: field.texture },
      uFieldSize: { value: field.size },
      uFieldExtent: { value: field.extent },
    };
    for (const ring of RINGS) scene.add(this.buildRing(ring));
  }

  private buildRing(ring: Ring): THREE.Mesh {
    const own = {
      uPatch: { value: ring.patch },
      uFade: { value: new THREE.Vector4(...ring.fade) },
      uShape: { value: new THREE.Vector2(ring.width, ring.height * (this.palette?.height ?? 1)) },
      uSunDir: sunDirection,
      uSunTint: sunTint,
    };
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.shared, own);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          attribute vec4 aOff;
          attribute vec4 aBlade;
          attribute float aRnd;
          uniform float uTime;
          uniform vec2 uCenter;
          uniform vec3 uPlayer;
          uniform sampler2D uField;
          uniform float uFieldSize;
          uniform float uFieldExtent;
          uniform float uPatch;
          uniform vec4 uFade;
          uniform vec2 uShape;
          uniform vec3 uSunDir;
          varying vec3 vGrassCol;
          varying float vGrassTrans;
          vec4 sampleField(vec2 xz) {
            vec2 uv = (xz / uFieldExtent + 0.5) * ((uFieldSize - 1.0) / uFieldSize) + 0.5 / uFieldSize;
            return texture2D(uField, uv);
          }`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          /* glsl */ `vec3 objectNormal = normalize(vec3(sin(aOff.z + aBlade.z) * 0.35, 1.0, cos(aOff.z + aBlade.z) * 0.35));
          #ifdef USE_TANGENT
            vec3 objectTangent = vec3(1.0, 0.0, 0.0);
          #endif`,
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          vec2 rel = mod(aOff.xy - uCenter + 0.5 * uPatch, uPatch) - 0.5 * uPatch;
          float cr = cos(aOff.z);
          float sr = sin(aOff.z);
          vec2 wxz = uCenter + rel + vec2(cr * aBlade.x - sr * aBlade.y, sr * aBlade.x + cr * aBlade.y);
          vec4 fld = sampleField(wxz);
          float dist = length(rel);
          // Stufen lösen sich über die Halmhöhe ab, jeder Halm an einer etwas anderen Stelle
          float jd = dist + (aRnd - 0.5) * 7.0;
          float fade = smoothstep(uFade.x, uFade.y, jd) * (1.0 - smoothstep(uFade.z, uFade.w, jd));
          // direkt vor der Kamera ausblenden (sonst riesige Halme im Bild)
          float camD = length(wxz - cameraPosition.xz);
          fade *= smoothstep(0.6, 2.2, camD);
          float s = aOff.w * aBlade.w * uShape.y * fld.g * fade;
          float h01 = position.y;

          vec3 transformed = vec3(position.x * (0.055 + 0.04 * aRnd) * (0.6 + 0.6 * s) * uShape.x * step(0.02, s), position.y * s, 0.0);
          float yaw = aOff.z + aBlade.z;
          float ca = cos(yaw);
          float sa = sin(yaw);
          transformed.xz = vec2(ca * transformed.x - sa * transformed.z, sa * transformed.x + ca * transformed.z);

          // Wind: großräumige Böen + schnelles Flattern
          float gust = sin(uTime * 0.9 + wxz.x * 0.045 + wxz.y * 0.03) * 0.5 + 0.5;
          float wave = sin(uTime * 2.2 + wxz.x * 0.22 + wxz.y * 0.17 + aRnd * 2.0);
          float flutter = sin(uTime * 7.0 + aRnd * 30.0) * 0.08;
          vec2 bend = vec2(0.85, 0.5) * (0.12 + gust * 0.32 + wave * 0.12 + flutter);
          // vom Spieler wegdrücken
          vec2 away = wxz - uPlayer.xz;
          float pd = length(away);
          float push = 1.0 - smoothstep(0.35, 1.7, pd);
          bend += (away / max(pd, 0.001)) * push * 1.1;
          // natürliche Grundneigung je Halm
          bend += vec2(sa, ca) * 0.15 * (aRnd - 0.3);

          float k = h01 * h01;
          float bl = length(bend);
          transformed.xz += bend * k * s;
          transformed.y -= bl * bl * k * s * 0.28;

          transformed.xz += wxz;
          transformed.y += fld.r - 0.05;

          // Farbe: dunkler Ansatz, helle, warme Spitzen; folgt der Geländefarbe
          vec3 baseA = ${this.palette ? glslColor(this.palette.baseA) : 'vec3(0.018, 0.075, 0.075)'};
          vec3 baseB = ${this.palette ? glslColor(this.palette.baseB) : 'vec3(0.045, 0.15, 0.11)'};
          vec3 tipA = ${this.palette ? glslColor(this.palette.tipA) : 'vec3(0.075, 0.29, 0.24)'};
          vec3 tipB = ${this.palette ? glslColor(this.palette.tipB) : 'vec3(0.23, 0.45, 0.22)'};
          vec3 dryTip = ${this.palette ? glslColor(this.palette.dry) : 'vec3(0.5, 0.48, 0.26)'};
          float v = clamp(fld.b * 1.25 - 0.1 + (aRnd - 0.5) * 0.35, 0.0, 1.0);
          vec3 tip = mix(tipA, tipB, v);
          tip = mix(tip, dryTip, clamp((fld.a - 0.55) * 2.2, 0.0, 1.0) * 0.8);
          vec3 base = mix(baseA, baseB, v);
          // in der Ferne näher an die Bodenfarbe, sonst flimmert es hell
          float far = smoothstep(25.0, 120.0, dist);
          tip = mix(tip, base, far * 0.45);
          vGrassCol = mix(base, tip, smoothstep(0.0, 1.0, h01)) * (0.85 + aRnd * 0.3);
          vec3 viewDirW = normalize(transformed - cameraPosition);
          vGrassTrans = pow(max(dot(viewDirW, uSunDir), 0.0), 3.0) * h01 * 0.9 * (1.0 - far * 0.7);
          `,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          varying vec3 vGrassCol;
          varying float vGrassTrans;
          uniform vec3 uSunTint;`,
        )
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vGrassCol, opacity );')
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          normal = normalize( vNormal );`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
          totalEmissiveRadiance += vGrassCol * vec3(1.0, 0.85, 0.55) * uSunTint * vGrassTrans;`,
        );
    };

    const mesh = new THREE.Mesh(ringGeometry(ring), mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = ring.shadows;
    mesh.castShadow = false;
    return mesh;
  }

  update(dt: number, center: THREE.Vector3, player: THREE.Vector3): void {
    this.shared.uTime.value += dt;
    this.shared.uCenter.value.set(center.x, center.z);
    this.shared.uPlayer.value.copy(player);
  }
}
