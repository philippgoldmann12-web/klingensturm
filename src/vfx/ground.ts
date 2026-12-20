import * as THREE from 'three';
import { drawnHeightAt, TERRAIN_SEG, TERRAIN_SIZE } from '../world';

/**
 * Exakt die sichtbare Geländeoberfläche (dieselben Stützpunkte und Dreiecke wie
 * das Terrain-Mesh), damit Ringe und Bodenspuren sich anschmiegen statt in
 * Hügel einzutauchen.
 */
const N = TERRAIN_SEG + 1;
const CELL = TERRAIN_SIZE / TERRAIN_SEG;

let heights: Float32Array | null = null;
let texture: THREE.DataTexture | null = null;

function data(): Float32Array {
  if (heights) return heights;
  heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) heights[j * N + i] = drawnHeightAt(-TERRAIN_SIZE / 2 + i * CELL, -TERRAIN_SIZE / 2 + j * CELL);
  }
  return heights;
}

/** Höhe der gezeichneten Oberfläche an (x, z). */
export function surfaceHeight(x: number, z: number): number {
  const h = data();
  const gx = Math.min(TERRAIN_SEG - 1e-3, Math.max(0, (x + TERRAIN_SIZE / 2) / CELL));
  const gz = Math.min(TERRAIN_SEG - 1e-3, Math.max(0, (z + TERRAIN_SIZE / 2) / CELL));
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const k = j * N + i;
  const a = h[k];
  const b = h[k + N];
  const c = h[k + N + 1];
  const d = h[k + 1];
  return fx + fz <= 1 ? a + (d - a) * fx + (b - a) * fz : c + (b - c) * (1 - fx) + (d - c) * (1 - fz);
}

/** Gemeinsames Uniform für alle Shader, die sich an den Boden legen. */
export function groundUniform(): { value: THREE.DataTexture } {
  if (!texture) {
    texture = new THREE.DataTexture(data(), N, N, THREE.RedFormat, THREE.FloatType);
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
  }
  return { value: texture };
}

/** `groundY(worldXZ)` im Vertex-Shader, gleiche Dreiecksaufteilung wie surfaceHeight(). */
export const GROUND_GLSL = /* glsl */ `
uniform highp sampler2D uGround;
float groundY(vec2 p) {
  vec2 g = clamp((p + ${(TERRAIN_SIZE / 2).toFixed(1)}) / ${CELL.toFixed(7)}, 0.0, ${(TERRAIN_SEG - 0.001).toFixed(3)});
  ivec2 i = ivec2(g);
  vec2 f = fract(g);
  float a = texelFetch(uGround, i, 0).r;
  float b = texelFetch(uGround, i + ivec2(0, 1), 0).r;
  float c = texelFetch(uGround, i + ivec2(1, 1), 0).r;
  float d = texelFetch(uGround, i + ivec2(1, 0), 0).r;
  return f.x + f.y <= 1.0 ? a + (d - a) * f.x + (b - a) * f.y : c + (b - c) * (1.0 - f.x) + (d - c) * (1.0 - f.y);
}
`;
