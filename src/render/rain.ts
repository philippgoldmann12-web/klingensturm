import * as THREE from 'three';
import type { TerrainField } from '../grass';
import { mulberry32 } from '../noise';

const BOX = 34;
const TOP = 17;
const DROPS = 2600;
const SPLASHES = 420;
const LEAVES = 110;

const FIELD = /* glsl */ `
  uniform sampler2D uField;
  uniform float uFieldSize, uFieldExtent;
  float groundAt(vec2 xz) {
    return texture2D(uField, (xz / uFieldExtent + 0.5) * ((uFieldSize - 1.0) / uFieldSize) + 0.5 / uFieldSize).r;
  }
  float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
`;

function quads(count: number, seed: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const rng = mulberry32(seed);
  const a = new Float32Array(count * 4);
  for (let i = 0; i < a.length; i++) a[i] = rng();
  g.setAttribute('aRnd', new THREE.InstancedBufferAttribute(a, 4));
  g.instanceCount = count;
  return g;
}

/** Regen, Aufschläge am Boden und treibende Blätter rund um die Kamera. */
export class SkyFall {
  private u: Record<string, THREE.IUniform>;
  private drops: THREE.Mesh;
  private splashes: THREE.Mesh;
  private leaves: THREE.Mesh;
  private warm = 4;

  constructor(scene: THREE.Scene, field: TerrainField) {
    this.u = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uField: { value: field.texture },
      uFieldSize: { value: field.size },
      uFieldExtent: { value: field.extent },
      uRain: { value: 0 },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uLight: { value: new THREE.Color(1, 1, 1) },
    };
    this.drops = this.add(
      scene,
      DROPS,
      11,
      /* glsl */ `
      void main() {
        const float BOX = ${BOX.toFixed(1)};
        const float TOP = ${TOP.toFixed(1)};
        vec3 vel = normalize(vec3(0.16, -1.0, 0.07));
        float fall = uTime * (21.0 + aRnd.w * 7.0) / TOP + aRnd.y;
        float y = (1.0 - fract(fall)) * TOP;
        vec2 rel = mod(aRnd.xz * BOX - uCenter.xz + (TOP - y) * vec2(0.16, 0.07) + h1(floor(fall) + aRnd.x) * 9.0, BOX) - BOX * 0.5;
        vec3 wp = vec3(uCenter.x + rel.x, uCenter.y - 2.5 + y, uCenter.z + rel.y);
        vec3 toCam = cameraPosition - wp;
        float d = length(toCam);
        vec3 side = normalize(cross(vel, toCam));
        // in der Ferne breiter, damit die Fäden nicht flimmern
        wp += side * position.x * max(0.006, d * 0.0009) + vel * position.y * (0.32 + aRnd.w * 0.22);
        vK = vec4(position.xy, step(aRnd.w, uRain) * smoothstep(1.2, 3.5, d) * (1.0 - smoothstep(BOX * 0.36, BOX * 0.5, length(rel))) * 0.34, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
      /* glsl */ `
      void main() {
        float a = vK.z * (1.0 - abs(vK.x)) * smoothstep(-1.0, 0.7, -vK.y);
        gl_FragColor = vec4(uColor * a, a * 0.35);
      }`,
      true,
    );
    this.splashes = this.add(
      scene,
      SPLASHES,
      12,
      /* glsl */ `
      void main() {
        const float BOX = 26.0;
        float life = uTime * (2.2 + aRnd.w) + aRnd.y * 7.0;
        float k = fract(life);
        float n = floor(life);
        vec2 at = vec2(h1(n + aRnd.x * 91.0), h1(n + aRnd.z * 57.0)) * BOX;
        vec2 rel = mod(at - uCenter.xz, BOX) - BOX * 0.5;
        vec2 wxz = uCenter.xz + rel;
        float g = max(groundAt(wxz), length(wxz) < 17.0 ? 0.03 : -99.0);
        float r = 0.03 + k * 0.17;
        vec3 wp = vec3(wxz.x, g + 0.035, wxz.y) + vec3(position.x, 0.0, position.y) * r;
        vK = vec4(position.xy, step(aRnd.w, uRain) * (1.0 - k) * (1.0 - smoothstep(9.0, 13.0, length(rel))) * 0.6, k);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
      /* glsl */ `
      void main() {
        float r = length(vK.xy);
        float ring = smoothstep(0.42, 0.78, r) * (1.0 - smoothstep(0.82, 1.0, r));
        float a = ring * vK.z;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor * a, a * 0.4);
      }`,
      true,
    );
    this.leaves = this.add(
      scene,
      LEAVES,
      13,
      /* glsl */ `
      void main() {
        const float BOX = 44.0;
        const float TOP = 8.5;
        float sp = 0.75 + aRnd.w * 0.6;
        float fall = uTime * 0.085 * sp + aRnd.y;
        float y = (1.0 - fract(fall)) * TOP;
        vec2 drift = vec2(1.5, 0.75) * uTime * sp + vec2(sin(uTime * 1.3 * sp + aRnd.x * 40.0), cos(uTime * 1.1 * sp + aRnd.z * 40.0)) * 0.7;
        vec2 rel = mod(aRnd.xz * BOX + drift - uCenter.xz, BOX) - BOX * 0.5;
        vec2 wxz = uCenter.xz + rel;
        float a = uTime * (1.6 + aRnd.x * 2.4) + aRnd.z * 30.0;
        float b = uTime * (1.1 + aRnd.w * 1.9) + aRnd.x * 30.0;
        vec3 ex = vec3(cos(a), sin(a) * 0.6, sin(a) * 0.8);
        vec3 ey = normalize(cross(ex, vec3(sin(b), cos(b), 0.35)));
        vec3 wp = vec3(wxz.x, groundAt(wxz) + 0.1 + y, wxz.y) + (normalize(ex) * position.x * 0.05 + ey * position.y * 0.085) * (0.75 + aRnd.y * 0.6);
        float d = distance(cameraPosition, wp);
        vec3 nrm = normalize(cross(ex, ey));
        vK = vec4(position.xy, smoothstep(1.5, 3.5, d) * (1.0 - smoothstep(BOX * 0.36, BOX * 0.5, length(rel))) * smoothstep(0.0, 0.5, y) , 0.55 + 0.45 * abs(nrm.y));
        vTint = mix(mix(vec3(0.62, 0.2, 0.05), vec3(0.7, 0.42, 0.06), aRnd.w), vec3(0.28, 0.36, 0.09), step(0.72, aRnd.x));
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
      /* glsl */ `
      void main() {
        // Blattform: spitzes Oval mit Mittelrippe
        float w = 0.92 * (1.0 - vK.y * vK.y) * (0.75 - vK.y * 0.25);
        if (abs(vK.x) > w || vK.z < 0.5) discard;
        float rib = smoothstep(0.0, 0.1, abs(vK.x));
        gl_FragColor = vec4(vTint * uLight * vK.w * (0.72 + rib * 0.28), 1.0);
      }`,
      false,
    );
  }

  private add(scene: THREE.Scene, count: number, seed: number, vs: string, fs: string, blend: boolean): THREE.Mesh {
    const head = /* glsl */ `
      uniform float uTime, uRain;
      uniform vec3 uCenter, uColor, uLight;
      varying vec4 vK;
      varying vec3 vTint;
    `;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: `${head}\nattribute vec4 aRnd;\n${FIELD}\n${vs}`,
      fragmentShader: `${head}\n${fs}`,
      transparent: blend,
      depthWrite: !blend,
      side: THREE.DoubleSide,
      blending: blend ? THREE.CustomBlending : THREE.NormalBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const m = new THREE.Mesh(quads(count, seed), mat);
    m.frustumCulled = false;
    m.renderOrder = blend ? 6 : 1;
    scene.add(m);
    return m;
  }

  update(dt: number, camera: THREE.Vector3, focus: THREE.Vector3, rain: number, color: THREE.Color, light: THREE.Color): void {
    this.u.uTime.value += dt;
    (this.u.uCenter.value as THREE.Vector3).set(camera.x * 0.45 + focus.x * 0.55, focus.y, camera.z * 0.45 + focus.z * 0.55);
    this.u.uRain.value = rain;
    (this.u.uColor.value as THREE.Color).copy(color);
    (this.u.uLight.value as THREE.Color).copy(light);
    // die ersten Bilder zeichnen alles mit, damit der erste Regen nicht ruckelt
    const first = this.warm > 0;
    if (first) this.warm--;
    this.drops.visible = this.splashes.visible = first || rain > 0.01;
    this.leaves.visible = first || rain < 0.9;
  }
}
