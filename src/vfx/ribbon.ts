import * as THREE from 'three';

/**
 * Leuchtbänder: kamerazugewandte Streifen durch beliebige Punkte – Schweife
 * fliegender Klingen, Strahlen, Ketten, Schnittspuren. Heller Kern, satter Rand
 * in der Farbe der Sache; vormultipliziert gemischt, damit die Farbe auch auf
 * hellem Grund Farbe bleibt statt zu Weiß zu verbrennen.
 */

export type RibbonStyle = 'trail' | 'beam' | 'chain';

export interface RibbonOpts {
  color: number;
  width: number;
  /** Schweif: wie lange ein Punkt nachleuchtet. Pfad/Komet: Ausblendzeit. */
  life?: number;
  style?: RibbonStyle;
  boost?: number;
  alpha?: number;
  /** 0..1 – wie weiß der Kern glüht */
  hot?: number;
}

const MAX_POINTS = 64;
const MAX_POOL = 110;

const vertex = /* glsl */ `
  attribute vec3 ruv;
  varying vec3 vUv;
  void main() {
    vUv = ruv;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uAlpha;
  uniform float uBoost;
  uniform float uHot;
  uniform float uMode;
  varying vec3 vUv; // x: 0..1 entlang, y: -1..1 quer, z: Meter entlang

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void main() {
    float u = vUv.x;
    float x = abs(vUv.y);
    float d = vUv.z;
    float soft = pow(max(0.0, 1.0 - x), 1.7);
    float core = 1.0 - smoothstep(0.08, 0.42, x);
    float a;
    float hot;
    if (uMode < 0.5) {
      // Schweif: vorne heiß, läuft in farbige Fäden aus
      float fade = pow(max(0.0, 1.0 - u), 1.25);
      float streak = 0.62 + 0.38 * noise(vec2(d * 2.2 - uTime * 6.0, vUv.y * 4.0));
      float dissolve = smoothstep(u * 0.75 - 0.15, u * 0.75 + 0.2, noise(vec2(d * 3.0, vUv.y * 5.0 + uTime)));
      a = (soft * streak + core * 0.75) * fade * mix(1.0, dissolve, smoothstep(0.35, 1.0, u));
      hot = core * fade * fade;
    } else if (uMode < 1.5) {
      // Strahl: fließende Energie mit hartem Kern
      float flow = noise(vec2(d * 1.6 - uTime * 17.0, vUv.y * 2.4)) * 0.7 + noise(vec2(d * 4.5 - uTime * 29.0, vUv.y * 5.0)) * 0.3;
      float ends = smoothstep(0.0, 0.03, u) * (1.0 - smoothstep(0.93, 1.0, u));
      a = (soft * (0.35 + flow * 0.95) + core * 0.85) * ends;
      hot = core * (0.65 + flow * 0.5);
    } else {
      // Kette: Glieder mit wandernden Lichtpunkten
      float link = abs(sin(d * 11.0 - uTime * 5.0));
      float ring = smoothstep(0.16, 0.0, abs(x - (0.18 + link * 0.45)));
      float pulse = pow(0.5 + 0.5 * sin(d * 2.4 - uTime * 14.0), 6.0);
      a = ring * 0.95 + soft * (0.22 + pulse * 0.7) + (1.0 - smoothstep(0.0, 0.14, x)) * 0.5;
      hot = pulse * soft + ring * 0.25;
    }
    a = clamp(a * uAlpha, 0.0, 1.0);
    if (a < 0.004) discard;
    vec3 base = pow(uColor, vec3(1.55));
    vec3 col = mix(base, vec3(1.0), clamp(hot, 0.0, 1.0) * uHot);
    gl_FragColor = vec4(col * uBoost * a, a * 0.6);
  }
`;

type Mode = 'idle' | 'follow' | 'path' | 'comet' | 'live';

export class Ribbon {
  readonly mesh: THREE.Mesh;
  /** 'follow': Punkte altern; 'live': der Besitzer setzt sie jedes Bild */
  mode: Mode = 'idle';
  /** zählt Wiederverwendungen, damit alte Besitzer nichts Fremdes anfassen */
  gen = 0;
  private pts = new Float32Array(MAX_POINTS * 3);
  private age = new Float32Array(MAX_POINTS);
  private n = 0;
  private pos: THREE.BufferAttribute;
  private uv: THREE.BufferAttribute;
  private mat: THREE.ShaderMaterial;
  private width = 0.3;
  private life = 0.25;
  private alpha = 1;
  private style: RibbonStyle = 'trail';
  private t = 0;
  private ended = false;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private dur = 0.3;

  constructor(scene: THREE.Scene, base: THREE.ShaderMaterial) {
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 2 * 3), 3);
    this.uv = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 2 * 3), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.uv.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('ruv', this.uv);
    const idx: number[] = [];
    for (let i = 0; i < MAX_POINTS - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    this.mat = base.clone();
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    this.mesh.userData.noGhost = true;
    scene.add(this.mesh);
  }

  setup(mode: Mode, o: RibbonOpts): this {
    this.gen++;
    this.mode = mode;
    this.n = 0;
    this.t = 0;
    this.ended = false;
    this.style = o.style ?? 'trail';
    this.width = o.width;
    this.life = o.life ?? 0.25;
    this.alpha = o.alpha ?? 1;
    const u = this.mat.uniforms;
    (u.uColor.value as THREE.Color).setHex(o.color);
    u.uBoost.value = o.boost ?? 1.5;
    u.uHot.value = o.hot ?? 0.7;
    u.uAlpha.value = this.alpha;
    u.uMode.value = this.style === 'trail' ? 0 : this.style === 'beam' ? 1 : 2;
    u.uTime.value = Math.random() * 20;
    this.mesh.visible = false;
    return this;
  }

  /** Aussehen laufend ändern (Strahl, der sich aufheizt). */
  look(width: number, boost?: number, alpha?: number, color?: number): void {
    this.width = width;
    const u = this.mat.uniforms;
    if (boost !== undefined) u.uBoost.value = boost;
    if (alpha !== undefined) u.uAlpha.value = this.alpha = alpha;
    if (color !== undefined) (u.uColor.value as THREE.Color).setHex(color);
  }

  /** Neuer Kopfpunkt eines Schweifs. */
  push(x: number, y: number, z: number): void {
    if (this.mode !== 'follow' || this.ended) return;
    const p = this.pts;
    if (this.n > 0) {
      const dx = x - p[0];
      const dy = y - p[1];
      const dz = z - p[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      // Teleport nicht überbrücken
      if (d2 > 36) this.n = 0;
      else if (d2 < 0.0025) return;
    }
    const m = Math.min(this.n, MAX_POINTS - 1);
    p.copyWithin(3, 0, m * 3);
    this.age.copyWithin(1, 0, m);
    p[0] = x;
    p[1] = y;
    p[2] = z;
    this.age[0] = 0;
    this.n = m + 1;
  }

  /** Schweif läuft aus und geht zurück in den Vorrat. */
  end(): void {
    this.ended = true;
  }

  /** 'live': Verlauf direkt setzen. */
  setPoints(count: number, at: (i: number, out: THREE.Vector3) => void, tmp: THREE.Vector3): void {
    this.n = Math.min(MAX_POINTS, count);
    for (let i = 0; i < this.n; i++) {
      at(i, tmp);
      this.pts[i * 3] = tmp.x;
      this.pts[i * 3 + 1] = tmp.y;
      this.pts[i * 3 + 2] = tmp.z;
    }
    this.mesh.visible = this.n > 1;
  }

  hide(): void {
    this.n = 0;
    this.mesh.visible = false;
  }

  release(): void {
    this.mode = 'idle';
    this.hide();
  }

  startPath(points: THREE.Vector3[]): void {
    this.n = Math.min(MAX_POINTS, points.length);
    for (let i = 0; i < this.n; i++) points[i].toArray(this.pts, i * 3);
  }

  startComet(from: THREE.Vector3, to: THREE.Vector3, dur: number): void {
    this.from.copy(from);
    this.to.copy(to);
    this.dur = dur;
  }

  update(dt: number, cam: THREE.Vector3): void {
    if (this.mode === 'idle') return;
    this.mat.uniforms.uTime.value += dt;
    let fade = 1;
    if (this.mode === 'follow' || this.mode === 'comet') {
      for (let i = 0; i < this.n; i++) this.age[i] += dt;
      if (this.mode === 'comet') {
        this.t += dt;
        if (this.t <= this.dur) {
          const k = this.t / this.dur;
          this.mode = 'follow';
          this.push(
            this.from.x + (this.to.x - this.from.x) * k,
            this.from.y + (this.to.y - this.from.y) * k,
            this.from.z + (this.to.z - this.from.z) * k,
          );
          this.mode = 'comet';
        } else this.ended = true;
      }
      while (this.n > 0 && this.age[this.n - 1] > this.life) this.n--;
      if (this.ended && this.n < 2) {
        this.release();
        return;
      }
    } else if (this.mode === 'path') {
      this.t += dt;
      const k = this.t / this.life;
      if (k >= 1) {
        this.release();
        return;
      }
      fade = 1 - k * k;
      this.mat.uniforms.uAlpha.value = this.alpha * fade;
    }
    this.build(cam, fade);
  }

  private build(cam: THREE.Vector3, fade: number): void {
    const n = this.n;
    this.mesh.visible = n > 1;
    if (n < 2) return;
    const p = this.pts;
    const pa = this.pos.array as Float32Array;
    const ua = this.uv.array as Float32Array;
    const trail = this.style === 'trail';
    let total = 0;
    for (let i = 1; i < n; i++) total += Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2], p[i * 3 + 2] - p[i * 3 - 1]);
    total = total || 1;
    let run = 0;
    let sx = 0;
    let sy = 1;
    let sz = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      if (i > 0) run += Math.hypot(p[j] - p[j - 3], p[j + 1] - p[j - 2], p[j + 2] - p[j - 1]);
      const a = Math.max(0, i - 1) * 3;
      const b = Math.min(n - 1, i + 1) * 3;
      const tx = p[b] - p[a];
      const ty = p[b + 1] - p[a + 1];
      const tz = p[b + 2] - p[a + 2];
      const vx = cam.x - p[j];
      const vy = cam.y - p[j + 1];
      const vz = cam.z - p[j + 2];
      let cx = ty * vz - tz * vy;
      let cy = tz * vx - tx * vz;
      let cz = tx * vy - ty * vx;
      const l = Math.hypot(cx, cy, cz);
      if (l > 1e-6) {
        cx /= l;
        cy /= l;
        cz /= l;
        sx = cx;
        sy = cy;
        sz = cz;
      }
      const u = trail && this.mode !== 'path' ? Math.min(1, Math.max(this.age[i] / this.life, 0)) : run / total;
      let w = this.width * 0.5;
      if (trail) w *= 1 - u * 0.85;
      else w *= Math.min(1, 0.25 + Math.min(run, total - run) * 1.6);
      if (this.mode === 'path') w *= 0.4 + fade * 0.6;
      const o = i * 6;
      pa[o] = p[j] + sx * w;
      pa[o + 1] = p[j + 1] + sy * w;
      pa[o + 2] = p[j + 2] + sz * w;
      pa[o + 3] = p[j] - sx * w;
      pa[o + 4] = p[j + 1] - sy * w;
      pa[o + 5] = p[j + 2] - sz * w;
      ua[o] = u;
      ua[o + 1] = 1;
      ua[o + 2] = run;
      ua[o + 3] = u;
      ua[o + 4] = -1;
      ua[o + 5] = run;
    }
    this.pos.needsUpdate = true;
    this.uv.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, (n - 1) * 6);
  }
}

export class Ribbons {
  /** Kamera, der sich die Bänder zuwenden */
  camera: THREE.Camera | null = null;
  private pool: Ribbon[] = [];
  private owned: Ribbon[] = [];
  private cursor = 0;
  private base: THREE.ShaderMaterial;
  private camPos = new THREE.Vector3();

  constructor(private scene: THREE.Scene) {
    this.base = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        uColor: { value: new THREE.Color() },
        uTime: { value: 0 },
        uAlpha: { value: 1 },
        uBoost: { value: 1.5 },
        uHot: { value: 0.7 },
        uMode: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  }

  private take(): Ribbon {
    let r = this.pool.find((x) => x.mode === 'idle');
    if (r) return r;
    if (this.pool.length < MAX_POOL) {
      r = new Ribbon(this.scene, this.base);
      this.pool.push(r);
      return r;
    }
    r = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_POOL;
    return r;
  }

  /** Schweif zum Nachziehen; mit `end()` wieder abgeben. */
  follow(o: RibbonOpts): Ribbon {
    return this.take().setup('follow', o);
  }

  /** Stehende Spur, die ausblendet (Schnittweg, Sprunglinie). */
  path(points: THREE.Vector3[], o: RibbonOpts): void {
    const r = this.take().setup('path', o);
    r.startPath(points);
  }

  /** Lichtstreif von a nach b (fallender Stern, Einschlag von oben). */
  comet(from: THREE.Vector3, to: THREE.Vector3, dur: number, o: RibbonOpts): void {
    this.take().setup('comet', o).startComet(from, to, dur);
  }

  /** Dauerhaft eigenes Band (Strahl, Kette) – gehört dem Aufrufer. */
  own(o: RibbonOpts): Ribbon {
    const r = new Ribbon(this.scene, this.base).setup('live', o);
    this.owned.push(r);
    return r;
  }

  clear(): void {
    for (const r of this.pool) r.release();
    for (const r of this.owned) r.hide();
  }

  update(dt: number): void {
    if (!this.camera) return;
    this.camera.getWorldPosition(this.camPos);
    for (const r of this.pool) r.update(dt, this.camPos);
    for (const r of this.owned) r.update(dt, this.camPos);
  }
}
