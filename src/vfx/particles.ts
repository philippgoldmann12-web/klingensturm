import * as THREE from 'three';

/**
 * Instanzierte Billboard-Partikel. Die Form wird im Shader erzeugt (weiches
 * Leuchten, langgezogene Funken, Rauch, Blitzstern, Ring, Splitter) – keine
 * Texturen, ein Draw Call pro Ebene.
 */
export const PType = { glow: 0, spark: 1, smoke: 2, star: 3, ring: 4, shard: 5 } as const;

export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size: number;
  /** Größenfaktor am Lebensende */
  grow?: number;
  color: number;
  /** HDR-Verstärkung (>1 leuchtet im Bloom) */
  boost?: number;
  alpha?: number;
  gravity?: number;
  drag?: number;
  type?: number;
  /** > 0: entlang der Flugrichtung ziehen (Funken) */
  stretch?: number;
  rot?: number;
  spin?: number;
  /** Bodenhöhe zum Abprallen */
  floor?: number;
}

const STRIDE = 22;

const vertex = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aVel;
attribute vec4 aColor;
attribute vec4 aData; // Größe, Drehung, Typ, Streckung
varying vec2 vUv;
varying vec4 vColor;
varying float vType;
varying float vSeed;
void main() {
  vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
  vec2 corner = position.xy;
  float size = aData.x;
  // Rauch/Staub ein Stück zur Kamera ziehen (gleiche Bildschirmgröße), damit er nicht hart im Boden abschneidet
  if (aData.z > 1.5 && aData.z < 2.5) {
    float k = 1.0 - min(size * 0.6 / max(0.001, -mv.z), 0.5);
    mv.xyz *= k;
    size *= k;
  }
  if (aData.w > 0.0) {
    vec3 vv = (modelViewMatrix * vec4(aVel, 0.0)).xyz;
    float sp = length(vv.xy);
    vec2 ax = sp > 0.001 ? vv.xy / sp : vec2(1.0, 0.0);
    vec2 ay = vec2(-ax.y, ax.x);
    float len = size + sp * aData.w;
    mv.xy += ax * (corner.x * len - (len - size) * 0.5) + ay * corner.y * size * 0.42;
  } else {
    float c = cos(aData.y);
    float s = sin(aData.y);
    mv.xy += mat2(c, s, -s, c) * corner * size;
  }
  vUv = corner * 2.0;
  vColor = aColor;
  vType = aData.z;
  vSeed = fract(aData.x * 91.7 + aPos.x * 0.013) * 17.0;
  gl_Position = projectionMatrix * mv;
}
`;

const fragment = /* glsl */ `
varying vec2 vUv;
varying vec4 vColor;
varying float vType;
varying float vSeed;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  float d = length(vUv);
  float a = 0.0;
  vec3 col = vColor.rgb;
  if (vType < 0.5) {
    a = exp(-d * d * 4.5) - 0.012;
  } else if (vType < 1.5) {
    vec2 p = vec2(max(abs(vUv.x) - 0.45, 0.0) * 1.8, vUv.y);
    a = smoothstep(1.0, 0.1, length(p));
    float core = smoothstep(0.6, 0.0, abs(vUv.y)) * smoothstep(-0.6, 0.9, vUv.x);
    col = mix(col * 0.8, col + vec3(dot(col, vec3(0.35))), core);
  } else if (vType < 2.5) {
    float n = noise(vUv * 2.1 + vSeed) * 0.62 + noise(vUv * 4.7 - vSeed) * 0.38;
    a = smoothstep(1.0, 0.2, d + (n - 0.5) * 0.95) * smoothstep(1.0, 0.68, d);
    col *= 0.75 + n * 0.5;
  } else if (vType < 3.5) {
    float cx = max(0.0, 1.0 - abs(vUv.x) * 11.0) * max(0.0, 1.0 - abs(vUv.y));
    float cy = max(0.0, 1.0 - abs(vUv.y) * 11.0) * max(0.0, 1.0 - abs(vUv.x));
    a = cx + cy + exp(-d * d * 16.0) * 1.3;
  } else if (vType < 4.5) {
    a = smoothstep(0.13, 0.0, abs(d - 0.84));
  } else {
    a = smoothstep(1.0, 0.65, abs(vUv.x) * 1.9 + abs(vUv.y));
  }
  a = clamp(a, 0.0, 1.0) * vColor.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
}
`;

export class ParticleLayer {
  private data: Float32Array;
  private count = 0;
  private geo: THREE.InstancedBufferGeometry;
  private aPos: THREE.InstancedBufferAttribute;
  private aVel: THREE.InstancedBufferAttribute;
  private aColor: THREE.InstancedBufferAttribute;
  private aData: THREE.InstancedBufferAttribute;
  private tmp = new THREE.Color();
  private cursor = 0;

  constructor(
    scene: THREE.Scene,
    private capacity: number,
    blending: THREE.Blending,
    renderOrder: number,
  ) {
    this.data = new Float32Array(capacity * STRIDE);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (size: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = attr(3);
    this.aVel = attr(3);
    this.aColor = attr(4);
    this.aData = attr(4);
    this.geo.setAttribute('aPos', this.aPos);
    this.geo.setAttribute('aVel', this.aVel);
    this.geo.setAttribute('aColor', this.aColor);
    this.geo.setAttribute('aData', this.aData);
    this.geo.instanceCount = 0;
    const mesh = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthWrite: false,
        blending,
      }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    scene.add(mesh);
  }

  get alive(): number {
    return this.count;
  }

  emit(s: ParticleSpec): void {
    let i: number;
    if (this.count < this.capacity) i = this.count++;
    else {
      // voll: reihum alte überschreiben
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
    }
    const d = this.data;
    const o = i * STRIDE;
    const c = this.tmp.setHex(s.color).multiplyScalar(s.boost ?? 1);
    d[o] = s.x;
    d[o + 1] = s.y;
    d[o + 2] = s.z;
    d[o + 3] = s.vx ?? 0;
    d[o + 4] = s.vy ?? 0;
    d[o + 5] = s.vz ?? 0;
    d[o + 6] = s.life;
    d[o + 7] = s.life;
    d[o + 8] = s.size;
    d[o + 9] = s.grow ?? 0.3;
    d[o + 10] = c.r;
    d[o + 11] = c.g;
    d[o + 12] = c.b;
    d[o + 13] = s.alpha ?? 1;
    d[o + 14] = s.gravity ?? 0;
    d[o + 15] = s.drag ?? 0;
    d[o + 16] = s.type ?? PType.glow;
    d[o + 17] = s.stretch ?? 0;
    d[o + 18] = s.rot ?? 0;
    d[o + 19] = s.spin ?? 0;
    d[o + 20] = s.floor ?? -1e9;
    d[o + 21] = 0;
  }

  update(dt: number): void {
    const d = this.data;
    const pos = this.aPos.array as Float32Array;
    const vel = this.aVel.array as Float32Array;
    const col = this.aColor.array as Float32Array;
    const dat = this.aData.array as Float32Array;
    let i = 0;
    while (i < this.count) {
      const o = i * STRIDE;
      d[o + 6] -= dt;
      if (d[o + 6] <= 0) {
        // mit letztem tauschen
        this.count--;
        if (i < this.count) d.copyWithin(o, this.count * STRIDE, this.count * STRIDE + STRIDE);
        continue;
      }
      const drag = d[o + 15];
      if (drag > 0) {
        const f = Math.exp(-drag * dt);
        d[o + 3] *= f;
        d[o + 4] *= f;
        d[o + 5] *= f;
      }
      d[o + 4] -= d[o + 14] * dt;
      d[o] += d[o + 3] * dt;
      d[o + 1] += d[o + 4] * dt;
      d[o + 2] += d[o + 5] * dt;
      if (d[o + 1] < d[o + 20]) {
        d[o + 1] = d[o + 20];
        d[o + 4] = Math.abs(d[o + 4]) * 0.4;
        d[o + 3] *= 0.65;
        d[o + 5] *= 0.65;
      }
      d[o + 18] += d[o + 19] * dt;

      const k = d[o + 6] / d[o + 7]; // 1 -> 0
      const age = 1 - k;
      const type = d[o + 16];
      const size = d[o + 8] * (1 + (d[o + 9] - 1) * (type === PType.smoke || type === PType.ring ? 1 - k * k : age));
      const fade = type === PType.smoke ? Math.min(1, age * 7) * k : Math.min(1, k * 2.2);
      pos[i * 3] = d[o];
      pos[i * 3 + 1] = d[o + 1];
      pos[i * 3 + 2] = d[o + 2];
      vel[i * 3] = d[o + 3];
      vel[i * 3 + 1] = d[o + 4];
      vel[i * 3 + 2] = d[o + 5];
      col[i * 4] = d[o + 10];
      col[i * 4 + 1] = d[o + 11];
      col[i * 4 + 2] = d[o + 12];
      col[i * 4 + 3] = d[o + 13] * fade;
      dat[i * 4] = size;
      dat[i * 4 + 1] = d[o + 18];
      dat[i * 4 + 2] = type;
      dat[i * 4 + 3] = d[o + 17];
      i++;
    }
    this.geo.instanceCount = this.count;
    for (const a of [this.aPos, this.aVel, this.aColor, this.aData]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
