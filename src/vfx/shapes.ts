import * as THREE from 'three';
import { clamp } from '../math';
import { GROUND_GLSL, groundUniform, surfaceHeight } from './ground';
import { WARN_GLSL } from './warn';

/**
 * Shader-Formen: Schnittbogen (fegt entlang der Schlagrichtung, heiße Kante,
 * zerfasert beim Ausblenden), Stichstrahl, Schockwelle und Warnfläche.
 * Ein Programm, ein Uniform-Satz pro Instanz.
 */
const vertex = /* glsl */ `
uniform float uMode;
uniform float uA0;
uniform float uA1;
uniform float uInner;
uniform float uOuter;
uniform float uLift;
uniform float uHug;
varying vec2 vUv;
varying vec2 vAt;
${GROUND_GLSL}
void main() {
  vUv = uv;
  vec3 p;
  if (uMode < 0.5) {
    float a = mix(uA0, uA1, uv.x);
    float r = mix(uInner, uOuter, uv.y);
    p = vec3(sin(a) * r, sin(uv.x * 3.14159) * uLift * uv.y, cos(a) * r);
  } else if (uMode < 1.5) {
    float taper = sin(clamp(uv.x * 0.86 + 0.14, 0.0, 1.0) * 3.14159);
    p = vec3((uv.y - 0.5) * uA0 * taper, 0.0, mix(uInner, uOuter, uv.x));
  } else {
    float a = mix(uA0, uA1, uv.x);
    float r = mix(uInner, uOuter, uv.y);
    p = vec3(sin(a) * r, 0.0, cos(a) * r);
  }
  vec4 wp = modelMatrix * vec4(p, 1.0);
  // Bodenringe und Warnflächen folgen dem Gelände Punkt für Punkt
  if (uHug > 0.5) wp.y = groundY(wp.xz) + 0.12;
  vAt = wp.xz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragment = /* glsl */ `
uniform float uMode;
uniform float uProg;
uniform float uAlpha;
uniform float uBoost;
uniform float uSeed;
uniform vec3 uColor;
uniform float uA0;
uniform float uA1;
uniform float uOuter;
uniform float uTime;
varying vec2 vUv;
varying vec2 vAt;
${WARN_GLSL}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  // geklemmt: an Kanten laufen die UVs leicht aus [0,1], pow() mit negativer Basis wäre NaN
  float u = clamp(vUv.x, 0.0, 1.0);
  float v = clamp(vUv.y, 0.0, 1.0);
  float a = 0.0;
  float hot = 0.0;
  if (uMode < 0.5) {
    // Genau eine saubere Sichel: Kopf schnellt durch, Schweif zieht nach, beide Enden spitz
    float head = min(1.0, uProg / 0.34);
    head = 1.0 - pow(1.0 - head, 3.0);
    float tail = smoothstep(0.16, 1.0, uProg);
    float k = clamp((u - tail) / max(head - tail, 0.001), 0.0, 1.0);
    float thick = pow(max(0.0, sin(pow(k, 0.8) * 3.14159)), 0.7) * step(tail, u) * step(u, head);
    float body = smoothstep(0.97 - thick * 0.9, 0.97, v);
    body = body * body * body * (1.0 - smoothstep(0.965, 0.995, v));
    float inner = 0.965 - thick * 0.085;
    float edge = smoothstep(inner - 0.035, inner, v) * (1.0 - smoothstep(0.975, 0.997, v));
    float streak = 0.82 + 0.18 * noise(vec2(v * 7.0 + uSeed, u * 1.5));
    a = (body * 0.5 * streak + edge) * smoothstep(0.0, 0.18, thick) * (1.0 - smoothstep(0.62, 1.0, uProg));
    hot = edge * (1.0 - smoothstep(0.35, 0.8, uProg));
  } else if (uMode < 1.5) {
    // Stichstrahl: heller Kern, weiche Flanken
    float head = min(1.0, uProg / 0.34);
    head = 1.0 - pow(1.0 - head, 3.0);
    float tail = smoothstep(0.12, 1.0, uProg) * 1.15 - 0.32;
    float along = (1.0 - smoothstep(head - 0.015, head + 0.015, u)) * smoothstep(tail, tail + 0.5, u);
    float lead = smoothstep(head - 0.55, head, u);
    float c = 1.0 - abs(v - 0.5) * 2.0;
    float core = smoothstep(0.62, 0.95, c);
    a = along * (c * c * (0.35 + 0.35 * lead) + core * (0.55 + 0.45 * lead));
    a *= smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.65, 1.0, uProg));
    hot = core * (0.35 + 0.65 * lead) * (1.0 - smoothstep(0.35, 0.8, uProg));
  } else if (uMode < 2.5) {
    // Schockwelle: scharfe Außenkante, weicher Schleier nach innen
    float n = noise(vec2(u * 46.0 + uSeed, v * 3.0 - uProg * 4.0));
    float edge = smoothstep(0.82, 0.95, v) * (1.0 - smoothstep(0.96, 1.0, v));
    float veil = pow(v, 3.0) * (1.0 - smoothstep(0.93, 1.0, v)) * (0.25 + 0.75 * n);
    a = (edge + veil * 0.24) * pow(max(0.0, 1.0 - uProg), 1.4);
    hot = edge * (1.0 - uProg);
  } else {
    // Warnfläche: füllt sich von innen, Rand pulsiert
    float span = uA1 - uA0;
    float r = v * uOuter;
    float edge = uOuter - r;
    if (span < 6.2) edge = min(edge, min(u, 1.0 - u) * span * r);
    vec4 c = warnLook(edge, v, u * span * uOuter, uProg, smoothstep(0.9, 1.0, uProg) * 0.6, uTime, vAt, uColor);
    c *= uAlpha * smoothstep(0.0, 0.1, uProg);
    if (c.a < 0.003) discard;
    gl_FragColor = c;
    return;
  }
  a = clamp(a * uAlpha, 0.0, 1.0);
  if (a < 0.004) discard;
  // Farbe sättigen, damit blasse Waffenfarben nicht zu Weiß verbrennen
  vec3 base = pow(uColor, vec3(1.6));
  vec3 col = mix(base, vec3(1.0), clamp(hot, 0.0, 1.0) * 0.38);
  // vormultipliziert: leuchtet additiv und deckt ab – Farbe bleibt Farbe statt zu Weiß zu summieren
  gl_FragColor = vec4(col * uBoost * 0.66 * a, a * 0.62);
}
`;

export interface ShapeOpts {
  color: number;
  dur: number;
  alpha?: number;
  boost?: number;
}

interface Shape {
  mesh: THREE.Mesh;
  u: Record<string, THREE.IUniform>;
  active: boolean;
  t: number;
  dur: number;
  kind: number;
  /** Schockwelle: Radiusverlauf */
  r0: number;
  r1: number;
  width: number;
  follow: THREE.Vector3 | null;
  offsetY: number;
  spin: number;
}

const MAX_SHAPES = 56;

export class Shapes {
  private list: Shape[] = [];
  private geo: THREE.BufferGeometry;
  /** feiner unterteilt, damit sich Bodenformen auch über Kanten legen */
  private groundGeo: THREE.BufferGeometry;
  private ground = groundUniform();
  private base: THREE.ShaderMaterial;
  private color = new THREE.Color();
  private cursor = 0;
  private time = { value: 0 };

  constructor(private scene: THREE.Scene) {
    this.geo = new THREE.PlaneGeometry(1, 1, 72, 3);
    // fein genug, dass auch scharfe Geländekanten die Ringe nicht durchstoßen
    this.groundGeo = new THREE.PlaneGeometry(1, 1, 160, 48);
    this.base = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        uMode: { value: 0 },
        uA0: { value: 0 },
        uA1: { value: 1 },
        uInner: { value: 0 },
        uOuter: { value: 1 },
        uLift: { value: 0 },
        uProg: { value: 0 },
        uAlpha: { value: 1 },
        uBoost: { value: 1 },
        uSeed: { value: 0 },
        uTime: { value: 0 },
        uColor: { value: new THREE.Color() },
        uHug: { value: 0 },
        uGround: { value: null },
      },
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  }

  private take(mode: number, o: ShapeOpts): Shape {
    let s = this.list.find((x) => !x.active);
    if (!s) {
      if (this.list.length < MAX_SHAPES) {
        const mat = this.base.clone();
        mat.uniforms.uGround = this.ground;
        mat.uniforms.uTime = this.time;
        // Schablone wird je nach Form an- und abgeschaltet (siehe unten)
        mat.stencilRef = 1;
        mat.stencilFunc = THREE.NotEqualStencilFunc;
        const mesh = new THREE.Mesh(this.geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 5;
        this.scene.add(mesh);
        s = { mesh, u: mat.uniforms, active: false, t: 0, dur: 1, kind: 0, r0: 0, r1: 1, width: 1, follow: null, offsetY: 0, spin: 0 };
        this.list.push(s);
      } else {
        s = this.list[this.cursor];
        this.cursor = (this.cursor + 1) % MAX_SHAPES;
      }
    }
    s.active = true;
    s.t = 0;
    s.dur = o.dur;
    s.kind = mode;
    s.follow = null;
    s.spin = 0;
    s.mesh.visible = true;
    s.mesh.rotation.set(0, 0, 0);
    s.u.uMode.value = mode;
    s.u.uProg.value = 0;
    s.u.uAlpha.value = o.alpha ?? 1;
    s.u.uBoost.value = o.boost ?? 2;
    s.u.uSeed.value = Math.random() * 40;
    s.u.uLift.value = 0;
    s.u.uHug.value = 0;
    s.mesh.geometry = mode >= 2 ? this.groundGeo : this.geo;
    // Warnflächen müssen lesbar bleiben: Gras und Bodenwellen dürfen sie nicht verdecken
    const warn = mode === 3;
    const mat = s.mesh.material as THREE.ShaderMaterial;
    mat.depthTest = !warn;
    mat.stencilWrite = warn;
    s.mesh.renderOrder = warn ? 7 : 5;
    (s.u.uColor.value as THREE.Color).copy(this.color.setHex(o.color));
    return s;
  }

  /**
   * Schnittbogen um `pos`. from/to = Winkel relativ zur Blickrichtung `yaw`
   * (positiv = links), fegt von from nach to. tilt neigt um die Seitenachse,
   * roll um die Blickachse (diagonale und senkrechte Hiebe).
   */
  arc(
    pos: THREE.Vector3,
    yaw: number,
    from: number,
    to: number,
    inner: number,
    outer: number,
    o: ShapeOpts & { tilt?: number; roll?: number; lift?: number; follow?: THREE.Vector3; offsetY?: number; vertical?: boolean },
  ): void {
    const s = this.take(0, o);
    s.u.uA0.value = from;
    s.u.uA1.value = to;
    s.u.uInner.value = inner;
    s.u.uOuter.value = outer;
    s.u.uLift.value = o.lift ?? 0;
    s.mesh.position.copy(pos);
    s.mesh.rotation.order = 'YXZ';
    if (o.vertical) {
      // Überkopfhieb: fast senkrecht, leicht gekippt, sonst sieht man ihn von hinten nur als Strich
      s.mesh.rotation.set(0, yaw, Math.PI / 2 - (o.roll ?? 0.5));
    } else {
      s.mesh.rotation.set(o.tilt ?? 0, yaw, o.roll ?? 0);
    }
    s.follow = o.follow ?? null;
    s.offsetY = o.offsetY ?? 0;
  }

  /** Gerader Stichstrahl nach vorn. */
  streak(pos: THREE.Vector3, yaw: number, from: number, to: number, width: number, o: ShapeOpts & { roll?: number; pitch?: number }): void {
    const s = this.take(1, o);
    s.u.uA0.value = width;
    s.u.uInner.value = from;
    s.u.uOuter.value = to;
    s.mesh.position.copy(pos);
    s.mesh.rotation.order = 'YXZ';
    s.mesh.rotation.set(o.pitch ?? 0, yaw, o.roll ?? 0);
  }

  /** Bodenring, der sich von r0 nach r1 ausbreitet (auch zusammenziehend). */
  shock(pos: THREE.Vector3, r0: number, r1: number, o: ShapeOpts & { width?: number }): void {
    const s = this.take(2, o);
    s.r0 = r0;
    s.r1 = r1;
    s.width = o.width ?? 0.45;
    s.u.uA0.value = 0;
    s.u.uA1.value = Math.PI * 2;
    s.u.uInner.value = r0 * 0.6;
    s.u.uOuter.value = r0;
    s.mesh.position.copy(pos);
    this.hug(s, pos);
  }

  /** Warnfläche (voller Kreis oder Sektor nach vorn), füllt sich über `dur`. */
  warn(pos: THREE.Vector3, radius: number, o: ShapeOpts & { halfAngle?: number; yaw?: number; follow?: THREE.Vector3 }): void {
    const s = this.take(3, o);
    const h = o.halfAngle ?? Math.PI;
    s.u.uA0.value = -h;
    s.u.uA1.value = h;
    s.u.uInner.value = 0;
    s.u.uOuter.value = radius;
    s.mesh.position.copy(pos);
    s.mesh.rotation.y = o.yaw ?? 0;
    s.follow = o.follow ?? null;
    s.offsetY = 0.12;
    this.hug(s, o.follow ?? pos);
  }

  /** Nur was am Boden beginnt, schmiegt sich an – Ringe in der Luft bleiben flach. */
  private hug(s: Shape, pos: THREE.Vector3): void {
    s.u.uHug.value = Math.abs(pos.y - surfaceHeight(pos.x, pos.z)) < 0.9 ? 1 : 0;
  }

  clear(): void {
    for (const s of this.list) {
      s.active = false;
      s.mesh.visible = false;
    }
  }

  update(dt: number): void {
    this.time.value += dt;
    for (const s of this.list) {
      if (!s.active) continue;
      s.t += dt;
      const p = s.t / s.dur;
      if (p >= 1) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.u.uProg.value = p;
      if (s.kind === 2) {
        const e = 1 - Math.pow(1 - p, 3);
        const r = s.r0 + (s.r1 - s.r0) * e;
        s.u.uOuter.value = r;
        s.u.uInner.value = Math.max(0, r - Math.max(0.35, r * s.width) * (1 - p * 0.5));
      } else if (s.kind === 3) {
        s.u.uProg.value = clamp(p * 1.03, 0, 1);
      }
      if (s.follow) {
        s.mesh.position.set(s.follow.x, s.follow.y + s.offsetY, s.follow.z);
      }
    }
  }
}
