import * as THREE from 'three';
import { TAU, clamp, smoothstep } from '../math';
import { fbm, valueNoise } from '../noise';
import { makeTerrainDetail } from '../textures';

export interface RidgeOpts {
  /** Gelände, an das der Fuß der Berge anschließt */
  base(x: number, z: number): number;
  peak: number;
  lift: number;
  /** > 1 = schroffe Spitzen, breite Täler */
  sharp?: number;
  seed: number;
  rock: number;
  lit: number;
  /** Schnee, Moos oder Asche auf flachen Stellen */
  cap: number;
  capFrom: number;
  capTo: number;
  /** Bewuchs am Fuß */
  foot?: number;
  footTo?: number;
}

const R0 = 212;
const R1 = 760;
const RADIAL = 58;
const ANG = 520;

/** Gebirgsring am Horizont: verästelte Grate, Felsschichten, Schnee nur wo er liegen bleibt. */
export function buildRidge(scene: THREE.Object3D, o: RidgeOpts): THREE.Mesh {
  // jede Oktave wächst nur auf den Graten der vorigen – das ergibt Schluchten statt Hügel
  const ridge = (x: number, z: number): number => {
    const wx = x + (fbm(x * 0.006 + 5, z * 0.006, 2, o.seed + 40) - 0.5) * 70;
    const wz = z + (fbm(x * 0.006, z * 0.006 + 9, 2, o.seed + 41) - 0.5) * 70;
    let sum = 0;
    let amp = 0.5;
    let f = 0.0062;
    let weight = 1;
    let norm = 0;
    for (let k = 0; k < 6; k++) {
      let n = 1 - Math.abs(valueNoise(wx * f + 31, wz * f - 17, o.seed + k) * 2 - 1);
      n = n * n * (0.35 + 0.65 * weight);
      weight = clamp(n * 1.7, 0, 1);
      sum += amp * n;
      norm += amp;
      amp *= 0.52;
      f *= 2.13;
    }
    return clamp((sum / norm) * 1.32, 0, 1);
  };
  const verts = new Float32Array((RADIAL + 1) * ANG * 3);
  let p = 0;
  for (let j = 0; j <= RADIAL; j++) {
    const r = R0 + (R1 - R0) * Math.pow(j / RADIAL, 1.5);
    for (let i = 0; i < ANG; i++) {
      const a = ((i + (j % 2) * 0.5) / ANG) * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const env = smoothstep(R0, 292, r) * (1 - smoothstep(520, R1, r) * 0.6);
      const y =
        (r < 300 ? o.base(x, z) * (1 - smoothstep(R0, 290, r)) : 0) + Math.pow(ridge(x, z), o.sharp ?? 1.7) * o.peak * env + env * o.lift - Math.max(0, r - 600) * 0.15;
      verts[p++] = x;
      verts[p++] = y;
      verts[p++] = z;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < RADIAL; j++) {
    const odd = j % 2 === 1;
    for (let i = 0; i < ANG; i++) {
      const n = (i + 1) % ANG;
      const a = j * ANG + i;
      const b = j * ANG + n;
      const c = (j + 1) * ANG + i;
      const d = (j + 1) * ANG + n;
      if (odd) index.push(a, d, b, a, c, d);
      else index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  const col = (hex: number) => ({ value: new THREE.Color(hex) });
  mat.onBeforeCompile = (sh) => {
    const t = makeTerrainDetail();
    Object.assign(sh.uniforms, {
      tRock: { value: t.detail },
      tRockN: { value: t.normal },
      uRock: col(o.rock),
      uLit: col(o.lit),
      uCap: col(o.cap),
      uFoot: col(o.foot ?? o.rock),
      uCapRange: { value: new THREE.Vector3(o.capFrom, o.capTo, o.footTo ?? 0.01) },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW;\nvarying vec3 vRN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRW = position;\nvRN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vRW;
        varying vec3 vRN;
        uniform sampler2D tRock, tRockN;
        uniform vec3 uRock, uLit, uCap, uFoot, uCapRange;
        vec3 rkN;
        vec4 tri(sampler2D t, vec3 w, float s) {
          return texture2D(t, vRW.zy * s) * w.x + texture2D(t, vRW.xz * s) * w.y + texture2D(t, vRW.xy * s) * w.z;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          vec3 n0 = normalize(vRN);
          vec3 w = pow(abs(n0), vec3(4.0));
          w /= dot(w, vec3(1.0));
          vec4 big = tri(tRock, w, 0.0055);
          vec4 mid = tri(tRock, w, 0.021);
          vec2 nx = (texture2D(tRockN, vRW.zy * 0.012).xy + texture2D(tRockN, vRW.zy * 0.037).xy - 1.0);
          vec2 ny = (texture2D(tRockN, vRW.xz * 0.012).xy + texture2D(tRockN, vRW.xz * 0.037).xy - 1.0);
          vec2 nz = (texture2D(tRockN, vRW.xy * 0.012).xy + texture2D(tRockN, vRW.xy * 0.037).xy - 1.0);
          rkN = normalize(n0 + 1.15 * (vec3(0.0, nx.y, nx.x) * w.x + vec3(ny.x, 0.0, ny.y) * w.y + vec3(nz.x, nz.y, 0.0) * w.z));
          // Gesteinsschichten laufen leicht schräg um den Berg
          float strata = texture2D(tRock, vec2((vRW.x + vRW.z) * 0.0016, vRW.y * 0.016 + vRW.x * 0.0012)).r;
          float tone = clamp(0.5 + (big.b - 0.5) * 1.1 + (mid.r - 0.5) * 0.9 + (strata - 0.5) * 1.0, 0.0, 1.4);
          vec3 c = mix(uRock, uLit, tone);
          float low = 1.0 - smoothstep(uCapRange.z * 0.35, uCapRange.z, vRW.y + (big.r - 0.5) * 40.0);
          c = mix(c, uFoot * (0.6 + mid.b * 0.8), low * smoothstep(0.42, 0.7, rkN.y));
          float cap = smoothstep(uCapRange.x, uCapRange.y, vRW.y + (big.b - 0.5) * 70.0) * smoothstep(0.4, 0.62, rkN.y + (mid.g - 0.35) * 0.35);
          c = mix(c, uCap, cap);
          diffuseColor.rgb = c;
        }`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mat3(viewMatrix) * rkN);')
      // Gipfel ragen aus dem Dunst, sonst verschwimmen sie mit dem Himmel
      .replace('#include <fog_fragment>', THREE.ShaderChunk.fog_fragment.replace('clamp( fogFactor, 0.0, 1.0 )', 'clamp( fogFactor, 0.0, 1.0 ) * ( 1.0 - 0.42 * smoothstep( 6.0, 75.0, vRW.y ) )'));
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = false;
  scene.add(mesh);
  return mesh;
}
