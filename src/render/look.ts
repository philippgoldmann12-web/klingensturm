import * as THREE from 'three';

/** Lichtstimmung einer Welt für die Bildkette (src/postfx.ts). */
export interface Look {
  exposure: number;
  /** Richtung zur Lichtquelle, aus der Strahlen fallen */
  sunDir: THREE.Vector3;
  /** Farbe der Lichtstrahlen im Dunst; Länge = Stärke */
  shaft: THREE.Color;
  shaftPower: number;
  /** wie schnell der Dunst nach oben dünner wird (1/m) */
  shaftFall: number;
  /** Strahlenkranz um die Sonne/den Mond auf dem Bildschirm */
  rays: THREE.Color;
  raysPower: number;
  /** Farbe, in die Ecken und Ritzen abdunkeln */
  aoTint: THREE.Color;
  aoPower: number;
  bloom: number;
  /** wie stark kleine Lichter den Dunst zum Glühen bringen */
  haze: number;
  /** Farbkorrektur: Schatten anheben, Lichter einfärben */
  lift: THREE.Vector3;
  gain: THREE.Vector3;
  saturation: number;
  contrast: number;
  /** GLSL: `float wetMask(vec3 p, out vec3 n)` – wo sich die Welt spiegelt */
  wet?: string;
  wetUniforms?: Record<string, THREE.IUniform>;
  /** Stärke der Spiegelung senkrecht von oben */
  wetBase?: number;
}

/** Pfützen in der Arena: von Boden und Spiegelung gleich gerechnet (braucht pNoise). */
export const PUDDLE_GLSL = /* glsl */ `
uniform float uWet;
float puddleAt(vec2 p) {
  float n = pNoise(p * 0.21 + 3.7) * 0.6 + pNoise(p * 0.55 + 11.0) * 0.28 + pNoise(p * 1.7 + 5.0) * 0.12;
  // bei Regen laufen sie voll
  return smoothstep(0.5, 0.6, n + smoothstep(9.0, 16.0, length(p)) * 0.05 + uWet * 0.11);
}
// Ringe fallender Tropfen als Neigung der Oberfläche
vec2 dropRings(vec2 p, float time) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    vec2 q = p * (i == 0 ? 1.7 : 2.6) + float(i) * 17.3;
    vec2 cell = floor(q);
    float rnd = pHash(cell + 0.5);
    float t = time * (0.9 + rnd * 0.7) + rnd * 9.0;
    float k = fract(t);
    vec2 o = (vec2(pHash(cell + floor(t)), pHash(cell + floor(t) + 31.0)) - 0.5) * 0.5;
    vec2 f = fract(q) - 0.5 - o;
    float r = length(f);
    float ring = sin((r - k * 0.42) * 46.0) * smoothstep(0.09, 0.0, abs(r - k * 0.42)) * (1.0 - k) * step(rnd, uWet * 1.1);
    sum += f / max(r, 0.01) * ring;
  }
  return sum;
}
`;

export function makeLook(o: Partial<Look>): Look {
  return {
    exposure: 1,
    sunDir: new THREE.Vector3(0.55, 0.3, -0.78).normalize(),
    shaft: new THREE.Color(0xffb27a),
    shaftPower: 1,
    shaftFall: 0.09,
    rays: new THREE.Color(0xffc890),
    raysPower: 1,
    aoTint: new THREE.Color(0x0a0e22),
    aoPower: 1,
    bloom: 1,
    haze: 0.05,
    lift: new THREE.Vector3(0, 0, 0),
    gain: new THREE.Vector3(1, 1, 1),
    saturation: 1.12,
    contrast: 1.05,
    ...o,
  };
}
