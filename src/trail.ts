import * as THREE from 'three';

const MAX = 72;
const MAX_AGE = 0.2;

/**
 * Leuchtende Schwungspur einer Waffe: ein Band zwischen Griffnähe und
 * Klingenspitze, das über die letzten Frames aufgezeichnet wird und
 * schnell ausblendet. Große Sprünge zwischen zwei Frames werden mit
 * Zwischenpunkten (Kreisbogen um den Griff) aufgefüllt, damit die Spur
 * auch bei sehr schnellen Hieben rund aussieht.
 *
 * Gezeichnet mit eigenem Shader: heiße Schneide an der Spitze, Zugstreifen
 * im Körper. Vormultipliziertes Alpha, damit die Spur auch auf hellem
 * Pflaster lesbar bleibt.
 */
export class WeaponTrail {
  readonly mesh: THREE.Mesh;
  private base = new Float32Array(MAX * 3);
  private tip = new Float32Array(MAX * 3);
  private age = new Float32Array(MAX);
  private count = 0;
  private pos: THREE.BufferAttribute;
  private uv: THREE.BufferAttribute;
  private mat: THREE.ShaderMaterial;
  private lastBase = new THREE.Vector3();
  private lastTip = new THREE.Vector3();
  private hasLast = false;
  private tA = new THREE.Vector3();
  private tB = new THREE.Vector3();
  private dA = new THREE.Vector3();
  private dB = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(MAX * 2 * 3), 3);
    this.uv = new THREE.BufferAttribute(new Float32Array(MAX * 2 * 2), 2);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.uv.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('uv', this.uv);
    const idx: number[] = [];
    for (let i = 0; i < MAX - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x9fe8ff) },
        uPower: { value: 1 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uPower;
        uniform float uTime;
        varying vec2 vUv;

        float hash(float n) { return fract(sin(n) * 43758.5453); }
        float noise(float x) {
          float i = floor(x);
          float f = fract(x);
          return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f));
        }

        void main() {
          float age = clamp(vUv.x, 0.0, 1.0);
          float v = clamp(vUv.y, 0.0, 1.0);
          float fade = pow(1.0 - age, 1.5);
          // nach hinten läuft das Band zur Spitze hin zusammen
          float inner = smoothstep(age * 0.85, age * 0.85 + 0.3, v);
          float edge = smoothstep(0.72, 0.93, v) * (1.0 - smoothstep(0.975, 1.0, v));
          float streak = noise(v * 17.0 + uTime * 1.5) * 0.65 + noise(v * 43.0 - uTime * 3.0) * 0.35;
          float body = pow(v, 1.8) * inner * (0.35 + streak);
          float a = clamp((body * 0.85 + edge) * fade * uPower, 0.0, 1.0);
          vec3 col = mix(pow(uColor, vec3(1.7)) * 1.2, vec3(1.7), edge * fade * fade);
          gl_FragColor = vec4(col * a, a * 0.65);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.userData.noGhost = true;
    scene.add(this.mesh);
  }

  set visible(on: boolean) {
    this.mesh.visible = on;
    if (!on) this.count = 0;
  }

  setColor(hex: number, intensity = 1): void {
    (this.mat.uniforms.uColor.value as THREE.Color).setHex(hex);
    this.mat.uniforms.uPower.value = intensity;
  }

  private push(b: THREE.Vector3, t: THREE.Vector3, age: number): void {
    // älteste Einträge nach hinten schieben
    const n = Math.min(this.count, MAX - 1);
    this.base.copyWithin(3, 0, n * 3);
    this.tip.copyWithin(3, 0, n * 3);
    this.age.copyWithin(1, 0, n);
    this.base[0] = b.x;
    this.base[1] = b.y;
    this.base[2] = b.z;
    this.tip[0] = t.x;
    this.tip[1] = t.y;
    this.tip[2] = t.z;
    this.age[0] = age;
    this.count = n + 1;
  }

  /**
   * @param active ob gerade geschwungen wird (neue Punkte aufzeichnen)
   */
  update(dt: number, active: boolean, base: THREE.Vector3, tip: THREE.Vector3): void {
    this.mat.uniforms.uTime.value += dt;
    for (let i = 0; i < this.count; i++) this.age[i] += dt;
    while (this.count > 0 && this.age[this.count - 1] > MAX_AGE) this.count--;

    if (active) {
      // Teleport (Iai-Schnitt, Neustart) nicht überbrücken
      if (this.hasLast && this.lastBase.distanceToSquared(base) > 4) {
        this.hasLast = false;
        this.count = 0;
      }
      if (this.hasLast) {
        // Zwischenpunkte entlang eines Bogens um den Griff
        const gap = this.lastTip.distanceTo(tip);
        const steps = Math.min(12, Math.floor(gap / 0.11));
        for (let s = 1; s <= steps; s++) {
          const k = s / (steps + 1);
          this.tA.lerpVectors(this.lastBase, base, k);
          this.dA.subVectors(this.lastTip, this.lastBase);
          this.dB.subVectors(tip, base);
          const len = this.dA.length() * (1 - k) + this.dB.length() * k;
          this.dA.normalize().lerp(this.dB.normalize(), k).normalize().multiplyScalar(len);
          this.tB.copy(this.tA).add(this.dA);
          this.push(this.tA, this.tB, dt * (1 - k));
        }
      }
      // ruht die Klinge, keine Punkte stapeln
      if (!this.hasLast || this.lastTip.distanceToSquared(tip) > 0.0004) {
        this.push(base, tip, 0);
        this.lastBase.copy(base);
        this.lastTip.copy(tip);
      }
      this.hasLast = true;
    } else {
      this.hasLast = false;
    }

    const pa = this.pos.array as Float32Array;
    const ua = this.uv.array as Float32Array;
    for (let i = 0; i < this.count; i++) {
      const age = Math.min(1, this.age[i] / MAX_AGE);
      const j = i * 3;
      pa[i * 6] = this.base[j];
      pa[i * 6 + 1] = this.base[j + 1];
      pa[i * 6 + 2] = this.base[j + 2];
      pa[i * 6 + 3] = this.tip[j];
      pa[i * 6 + 4] = this.tip[j + 1];
      pa[i * 6 + 5] = this.tip[j + 2];
      ua[i * 4] = age;
      ua[i * 4 + 1] = 0;
      ua[i * 4 + 2] = age;
      ua[i * 4 + 3] = 1;
    }
    this.pos.needsUpdate = true;
    this.uv.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, Math.max(0, this.count - 1) * 6);
  }
}
