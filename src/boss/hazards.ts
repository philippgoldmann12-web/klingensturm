import * as THREE from 'three';
import type { Enemy } from '../enemies';
import type { Game } from '../game';
import { clamp, TAU } from '../math';
import { GROUND_GLSL, groundUniform } from '../vfx/ground';

/**
 * Gefahrenzonen der Bosse und Elite-Gegner: Kreise, Ringe, Sektoren, Bahnen,
 * Schallwellen mit Lücken, rotierende Strahlen und Brandlachen.
 *
 * Alle sprechen dieselbe Bildsprache: heller Rand = hier wird es gefährlich,
 * die Füllung läuft bis zum Einschlag voll, dann blitzt die Fläche auf.
 * Schaden entsteht genau dort, wo die Fläche gezeichnet ist.
 */

/** halbe Breite des Spielers für alle Treffertests */
const PR = 0.4;

// ---------------------------------------------------------------- Shader
const zoneVertex = /* glsl */ `
uniform float uMode;
uniform float uR0;
uniform float uR1;
uniform float uA0;
uniform float uA1;
uniform float uWidth;
uniform float uLen;
varying vec2 vP;
${GROUND_GLSL}
void main() {
  vec3 p;
  if (uMode < 0.5) {
    float a = mix(uA0, uA1, uv.x);
    float r = mix(uR0, uR1, uv.y);
    p = vec3(sin(a) * r, 0.0, cos(a) * r);
    vP = vec2(r, a);
  } else {
    p = vec3((uv.x - 0.5) * uWidth, 0.0, uv.y * uLen);
    vP = vec2(p.x, p.z);
  }
  vec4 wp = modelMatrix * vec4(p, 1.0);
  wp.y = groundY(wp.xz) + 0.16;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GAP_GLSL = /* glsl */ `
uniform vec3 uGapC;
uniform float uGapW;
uniform float uGaps;
float gapDist(float a) {
  float d = 10.0;
  if (uGaps > 0.5) d = min(d, abs(mod(a - uGapC.x + 3.14159265, 6.2831853) - 3.14159265) - uGapW);
  if (uGaps > 1.5) d = min(d, abs(mod(a - uGapC.y + 3.14159265, 6.2831853) - 3.14159265) - uGapW);
  if (uGaps > 2.5) d = min(d, abs(mod(a - uGapC.z + 3.14159265, 6.2831853) - 3.14159265) - uGapW);
  return d;
}
`;

const zoneFragment = /* glsl */ `
uniform float uMode;
uniform float uR0;
uniform float uR1;
uniform float uA0;
uniform float uA1;
uniform float uWidth;
uniform float uLen;
uniform float uProg;
uniform float uFlash;
uniform float uAlpha;
uniform float uTime;
uniform vec3 uColor;
varying vec2 vP;
${GAP_GLSL}
void main() {
  float edge;
  float k;
  if (uMode < 0.5) {
    float r = vP.x;
    edge = uR1 - r;
    if (uR0 > 0.01) edge = min(edge, r - uR0);
    if (uA1 - uA0 < 6.2) edge = min(edge, min(vP.y - uA0, uA1 - vP.y) * r);
    if (uGaps > 0.5) {
      float g = gapDist(vP.y);
      if (g < 0.0) discard;
      edge = min(edge, g * r);
    }
    k = clamp((r - uR0) / max(uR1 - uR0, 0.001), 0.0, 1.0);
  } else {
    edge = min(uWidth * 0.5 - abs(vP.x), min(vP.y, uLen - vP.y));
    k = clamp(vP.y / uLen, 0.0, 1.0);
  }
  float rim = 1.0 - smoothstep(0.07, 0.2, edge);
  float glow = exp(-max(edge, 0.0) * 1.6);
  float filled = 1.0 - step(uProg, k);
  float front = filled * smoothstep(uProg - 0.1, uProg, k) * step(uProg, 0.999);
  // Schraffur läuft zum Einschlag hin schneller
  float coord = uMode < 0.5 ? vP.x : vP.y;
  float stripes = step(0.55, fract(coord * 0.9 - uTime * (1.2 + uProg * 3.0)));
  float a = rim * (0.75 + 0.25 * sin(uTime * (10.0 + uProg * 22.0))) + glow * 0.22 + 0.07 + filled * (0.16 + stripes * 0.09) + front * 0.4;
  a = mix(a, 0.85 + rim * 0.15, uFlash);
  a = clamp(a * uAlpha, 0.0, 1.0);
  if (a < 0.004) discard;
  vec3 col = pow(uColor, vec3(1.5));
  col = mix(col, vec3(1.0), clamp(uFlash * 0.45 + rim * 0.12, 0.0, 0.7));
  gl_FragColor = vec4(col * 1.35 * a, a * 0.66);
}
`;

/** Senkrechter Lichtvorhang: Schallwellen (Zylinder) und Strahlen (Fläche) */
const wallVertex = /* glsl */ `
uniform float uMode;
uniform float uR;
uniform float uLen;
uniform float uHeight;
varying vec2 vP;
varying float vH;
${GROUND_GLSL}
void main() {
  vec3 p;
  float h;
  if (uMode < 0.5) {
    float a = atan(position.x, position.z);
    p = vec3(position.x * uR, 0.0, position.z * uR);
    h = position.y;
    vP = vec2(uR, a);
  } else {
    p = vec3(0.0, 0.0, uv.x * uLen);
    h = uv.y;
    vP = vec2(uv.x * uLen, 0.0);
  }
  vH = h;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  wp.y = groundY(wp.xz) + h * uHeight;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const wallFragment = /* glsl */ `
uniform float uMode;
uniform float uAlpha;
uniform float uTime;
uniform vec3 uColor;
varying vec2 vP;
varying float vH;
${GAP_GLSL}
void main() {
  float g = 10.0;
  if (uMode < 0.5 && uGaps > 0.5) {
    g = gapDist(vP.y);
    if (g < 0.0) discard;
  }
  float h = clamp(vH, 0.0, 1.0);
  float fade = pow(1.0 - h, 1.7);
  float along = uMode < 0.5 ? vP.y * 26.0 : vP.x * 2.6;
  float streak = 0.72 + 0.28 * sin(along + sin(h * 7.0 - uTime * 11.0) * 1.6 - uTime * 6.0);
  float base = 1.0 - smoothstep(0.02, 0.12, h);
  // Lückenränder leuchten, damit man die Öffnung sofort sieht
  float lip = uMode < 0.5 && uGaps > 0.5 ? 1.0 - smoothstep(0.0, 0.5, g * vP.x) : 0.0;
  float a = clamp((fade * streak * 0.62 + base * 0.6 + lip * (1.0 - h)) * uAlpha, 0.0, 1.0);
  if (a < 0.004) discard;
  vec3 col = mix(pow(uColor, vec3(1.4)), vec3(1.0), base * 0.45 + lip * 0.6);
  gl_FragColor = vec4(col * 1.5 * a, a * 0.45);
}
`;

function premultiplied(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    // die Shader heben selbst jeden Punkt aufs Gelände
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

interface Zone {
  mesh: THREE.Mesh;
  u: Record<string, THREE.IUniform>;
  busy: boolean;
}

interface Wall {
  mesh: THREE.Mesh;
  u: Record<string, THREE.IUniform>;
  busy: boolean;
}

/** Laufende Gefahr. `update` liefert false, wenn sie vorbei ist. */
export interface Hazard {
  owner: Enemy | null;
  update(dt: number, game: Game): boolean;
  /** trifft gleich (für das perfekte Ausweichen) */
  threatens(px: number, pz: number): boolean;
  free(): void;
}

export interface ZoneSpec {
  x: number;
  z: number;
  /** Sekunden bis zum Einschlag */
  delay: number;
  color: number;
  damage?: number;
  owner?: Enemy | null;
  onHit?: (game: Game) => void;
  onImpact?: (game: Game) => void;
}

export interface CircleSpec extends ZoneSpec {
  r: number;
  /** Innenradius: Donut */
  inner?: number;
  /** Sektor: Blickrichtung und halber Öffnungswinkel */
  yaw?: number;
  half?: number;
  /** wandert bis kurz vor dem Einschlag mit diesem Punkt mit */
  follow?: THREE.Vector3;
}

export interface LineSpec extends ZoneSpec {
  yaw: number;
  length: number;
  width: number;
}

export interface WaveSpec {
  x: number;
  z: number;
  color: number;
  damage: number;
  owner?: Enemy | null;
  /** Meter pro Sekunde */
  speed: number;
  from?: number;
  to: number;
  height?: number;
  /** Öffnungen (Winkel wie yaw) und ihre halbe Breite */
  gaps?: number[];
  gapHalf?: number;
  onHit?: (game: Game) => void;
}

export interface BeamSpec {
  owner: Enemy | null;
  color: number;
  damage: number;
  /** Mittelpunkt wird jede Phase neu gelesen */
  center: THREE.Vector3;
  angle: number;
  inner: number;
  length: number;
  width: number;
  /** Vorwarnung, dann aktiv */
  warm: number;
  life: number;
  /** Drehgeschwindigkeit (rad/s), beim Aktivwerden sanft anlaufend */
  omega: number;
  /** nach so vielen aktiven Sekunden kurz anhalten und die Richtung wechseln */
  reverseAt?: number;
  onReverse?: (game: Game) => void;
}

const FADE = 0.28;

export class Hazards {
  private list: Hazard[] = [];
  private zones: Zone[] = [];
  private walls: Wall[] = [];
  private ground = groundUniform();
  private zoneGeo = new THREE.PlaneGeometry(1, 1, 96, 32);
  private cylGeo: THREE.CylinderGeometry;
  private planeGeo = new THREE.PlaneGeometry(1, 1, 96, 4);
  private time = 0;

  constructor(private scene: THREE.Scene) {
    this.cylGeo = new THREE.CylinderGeometry(1, 1, 1, 128, 4, true);
    this.cylGeo.translate(0, 0.5, 0);
  }

  /** Je ein Exemplar beider Programme zum Vorab-Übersetzen */
  warmup(): THREE.Object3D {
    const g = new THREE.Group();
    const z = this.takeZone(0xffffff);
    const w = this.takeWall(0xffffff, 0);
    // Eigene Netze mit denselben Materialien: die Hilfsgruppe wird wieder
    // weggeworfen, die Netze aus dem Vorrat müssen in der Szene bleiben.
    g.add(new THREE.Mesh(z.mesh.geometry, z.mesh.material), new THREE.Mesh(w.mesh.geometry, w.mesh.material));
    this.release(z);
    this.release(w);
    return g;
  }

  private takeZone(color: number): Zone {
    let z = this.zones.find((x) => !x.busy);
    if (!z) {
      const u: Record<string, THREE.IUniform> = {
        uMode: { value: 0 },
        uR0: { value: 0 },
        uR1: { value: 1 },
        uA0: { value: -Math.PI },
        uA1: { value: Math.PI },
        uWidth: { value: 1 },
        uLen: { value: 1 },
        uProg: { value: 0 },
        uFlash: { value: 0 },
        uAlpha: { value: 1 },
        uTime: { value: 0 },
        uColor: { value: new THREE.Color() },
        uGapC: { value: new THREE.Vector3() },
        uGapW: { value: 0 },
        uGaps: { value: 0 },
        uGround: { value: null },
      };
      const mat = premultiplied(zoneVertex, zoneFragment, u);
      mat.uniforms.uGround = this.ground;
      // Warnflächen müssen lesbar bleiben: Gras darf sie nicht verdecken
      mat.depthTest = false;
      const mesh = new THREE.Mesh(this.zoneGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 7;
      this.scene.add(mesh);
      z = { mesh, u: mat.uniforms, busy: false };
      this.zones.push(z);
    }
    z.busy = true;
    z.mesh.visible = true;
    z.mesh.rotation.set(0, 0, 0);
    z.u.uProg.value = 0;
    z.u.uFlash.value = 0;
    z.u.uAlpha.value = 0;
    z.u.uGaps.value = 0;
    z.u.uR0.value = 0;
    z.u.uA0.value = -Math.PI;
    z.u.uA1.value = Math.PI;
    (z.u.uColor.value as THREE.Color).setHex(color);
    return z;
  }

  private takeWall(color: number, mode: number): Wall {
    let w = this.walls.find((x) => !x.busy);
    if (!w) {
      const u: Record<string, THREE.IUniform> = {
        uMode: { value: 0 },
        uR: { value: 1 },
        uLen: { value: 1 },
        uHeight: { value: 1.6 },
        uAlpha: { value: 1 },
        uTime: { value: 0 },
        uColor: { value: new THREE.Color() },
        uGapC: { value: new THREE.Vector3() },
        uGapW: { value: 0 },
        uGaps: { value: 0 },
        uGround: { value: null },
      };
      const mat = premultiplied(wallVertex, wallFragment, u);
      mat.uniforms.uGround = this.ground;
      const mesh = new THREE.Mesh(this.cylGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      this.scene.add(mesh);
      w = { mesh, u: mat.uniforms, busy: false };
      this.walls.push(w);
    }
    w.busy = true;
    w.mesh.visible = true;
    w.mesh.rotation.set(0, 0, 0);
    w.mesh.geometry = mode === 0 ? this.cylGeo : this.planeGeo;
    w.u.uMode.value = mode;
    w.u.uAlpha.value = 0;
    w.u.uGaps.value = 0;
    (w.u.uColor.value as THREE.Color).setHex(color);
    return w;
  }

  private release(v: Zone | Wall): void {
    v.busy = false;
    v.mesh.visible = false;
  }

  private hurt(game: Game, damage: number, owner: Enemy | null | undefined): boolean {
    const p = game.player;
    if (p.dead) return false;
    const before = p.hp;
    p.takeDamage(damage, game, owner ?? undefined);
    return p.hp < before;
  }

  // ------------------------------------------------------------ Flächen
  /** Kreis, Donut oder Sektor, der nach `delay` einschlägt */
  circle(s: CircleSpec): Hazard {
    const zone = this.takeZone(s.color);
    const inner = s.inner ?? 0;
    const half = s.half ?? Math.PI;
    const yaw = s.yaw ?? 0;
    zone.u.uMode.value = 0;
    zone.u.uR0.value = inner;
    zone.u.uR1.value = s.r;
    zone.u.uA0.value = -half;
    zone.u.uA1.value = half;
    zone.mesh.rotation.y = yaw;
    let x = s.x;
    let z = s.z;
    zone.mesh.position.set(x, 0, z);
    let t = 0;
    let done = false;
    const inside = (px: number, pz: number) => {
      const dx = px - x;
      const dz = pz - z;
      const d = Math.hypot(dx, dz);
      if (d > s.r + PR * 0.5 || d < inner - PR * 0.5) return false;
      if (half >= Math.PI - 0.01) return true;
      const a = Math.atan2(dx, dz) - yaw;
      const diff = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      return diff <= half + PR / Math.max(0.5, d);
    };
    const hz: Hazard = {
      owner: s.owner ?? null,
      update: (dt, game) => {
        t += dt;
        if (!done) {
          if (s.follow && t < s.delay * 0.65) {
            x = s.follow.x;
            z = s.follow.z;
            zone.mesh.position.set(x, 0, z);
          }
          zone.u.uAlpha.value = clamp(t / 0.12, 0, 1);
          zone.u.uProg.value = clamp(t / s.delay, 0, 1);
          if (t >= s.delay) {
            done = true;
            t = 0;
            zone.u.uFlash.value = 1;
            s.onImpact?.(game);
            if (s.damage && inside(game.player.pos.x, game.player.pos.z) && this.hurt(game, s.damage, s.owner)) s.onHit?.(game);
          }
          return true;
        }
        const k = 1 - t / FADE;
        zone.u.uFlash.value = Math.max(0, k);
        zone.u.uAlpha.value = Math.max(0, k);
        return k > 0;
      },
      threatens: (px, pz) => !done && !!s.damage && s.delay - t < 0.32 && inside(px, pz),
      free: () => this.release(zone),
    };
    this.list.push(hz);
    return hz;
  }

  /** Gerade Bahn ab (x, z) in Richtung yaw. `aim` darf sie bis zum Einrasten nachführen. */
  line(s: LineSpec & { aim?: () => { x: number; z: number; yaw: number } | null }): Hazard {
    const zone = this.takeZone(s.color);
    zone.u.uMode.value = 1;
    zone.u.uWidth.value = s.width;
    zone.u.uLen.value = s.length;
    let x = s.x;
    let z = s.z;
    let yaw = s.yaw;
    zone.mesh.position.set(x, 0, z);
    zone.mesh.rotation.y = yaw;
    let t = 0;
    let done = false;
    const inside = (px: number, pz: number) => {
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const dx = px - x;
      const dz = pz - z;
      const along = dx * fx + dz * fz;
      const side = Math.abs(dx * fz - dz * fx);
      return along > -PR && along < s.length + PR && side < s.width * 0.5 + PR * 0.5;
    };
    const hz: Hazard = {
      owner: s.owner ?? null,
      update: (dt, game) => {
        t += dt;
        if (!done) {
          const a = s.aim?.();
          if (a) {
            x = a.x;
            z = a.z;
            yaw = a.yaw;
            zone.mesh.position.set(x, 0, z);
            zone.mesh.rotation.y = yaw;
          }
          zone.u.uAlpha.value = clamp(t / 0.12, 0, 1);
          zone.u.uProg.value = clamp(t / s.delay, 0, 1);
          if (t >= s.delay) {
            done = true;
            t = 0;
            zone.u.uFlash.value = 1;
            s.onImpact?.(game);
            if (s.damage && inside(game.player.pos.x, game.player.pos.z) && this.hurt(game, s.damage, s.owner)) s.onHit?.(game);
          }
          return true;
        }
        const k = 1 - t / FADE;
        zone.u.uFlash.value = Math.max(0, k);
        zone.u.uAlpha.value = Math.max(0, k);
        return k > 0;
      },
      threatens: (px, pz) => !done && !!s.damage && s.delay - t < 0.32 && inside(px, pz),
      free: () => this.release(zone),
    };
    this.list.push(hz);
    return hz;
  }

  // ------------------------------------------------------------ Wellen
  /** Ring, der sich ausbreitet. Hindurchsprinten oder durch eine Lücke gehen. */
  wave(s: WaveSpec): Hazard {
    const zone = this.takeZone(s.color);
    const wall = this.takeWall(s.color, 0);
    const gaps = s.gaps ?? [];
    const gapHalf = s.gapHalf ?? 0.5;
    for (const u of [zone.u, wall.u]) {
      u.uGaps.value = gaps.length;
      u.uGapW.value = gapHalf;
      (u.uGapC.value as THREE.Vector3).set(gaps[0] ?? 0, gaps[1] ?? 0, gaps[2] ?? 0);
    }
    zone.u.uMode.value = 0;
    zone.u.uProg.value = 0;
    zone.mesh.position.set(s.x, 0, s.z);
    wall.mesh.position.set(s.x, 0, s.z);
    wall.u.uHeight.value = s.height ?? 1.5;
    let r = s.from ?? 1;
    let hit = false;
    let t = 0;
    const open = (a: number) => gaps.some((g) => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) < gapHalf);
    const hz: Hazard = {
      owner: s.owner ?? null,
      update: (dt, game) => {
        t += dt;
        r += s.speed * dt;
        const p = game.player.pos;
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        const alpha = clamp(t / 0.1, 0, 1) * clamp((s.to - r) / 3, 0, 1);
        zone.u.uR0.value = Math.max(0, r - 0.55);
        zone.u.uR1.value = r + 0.25;
        zone.u.uAlpha.value = alpha;
        zone.u.uProg.value = 1;
        wall.u.uR.value = r;
        wall.u.uAlpha.value = alpha;
        // nur die Wellenfront trifft – wer sie mit einem Sprint durchbricht, ist durch
        if (!hit && d < r + PR * 0.6 && d > r - 0.6 && !open(Math.atan2(p.x - s.x, p.z - s.z))) {
          if (this.hurt(game, s.damage, s.owner)) {
            hit = true;
            s.onHit?.(game);
          }
        }
        return r < s.to;
      },
      threatens: (px, pz) => {
        const d = Math.hypot(px - s.x, pz - s.z);
        return d - r > -0.3 && d - r < s.speed * 0.22 + 0.4 && !open(Math.atan2(px - s.x, pz - s.z));
      },
      free: () => {
        this.release(zone);
        this.release(wall);
      },
    };
    this.list.push(hz);
    return hz;
  }

  // ------------------------------------------------------------ Strahlen
  /** Lichtbahn, die um einen Mittelpunkt kreist */
  beam(s: BeamSpec): Hazard {
    const zone = this.takeZone(s.color);
    const wall = this.takeWall(s.color, 1);
    const len = s.length - s.inner;
    zone.u.uMode.value = 1;
    zone.u.uLen.value = len;
    wall.u.uLen.value = len;
    wall.u.uHeight.value = 2.2;
    let angle = s.angle;
    let t = 0;
    let off = 0;
    let dir = 1;
    let pause = 0;
    let reversed = false;
    const inside = (px: number, pz: number, ang: number) => {
      const fx = Math.sin(ang);
      const fz = Math.cos(ang);
      const dx = px - s.center.x;
      const dz = pz - s.center.z;
      const along = dx * fx + dz * fz;
      return along > s.inner - PR && along < s.length && Math.abs(dx * fz - dz * fx) < s.width * 0.5 + PR * 0.4;
    };
    const hz: Hazard = {
      owner: s.owner,
      update: (dt, game) => {
        t += dt;
        const live = t - s.warm;
        const ending = live > s.life;
        if (live > 0 && !ending) {
          if (s.reverseAt !== undefined && !reversed && live > s.reverseAt) {
            reversed = true;
            pause = 0.85;
            dir = -1;
            s.onReverse?.(game);
          }
          if (pause > 0) pause -= dt;
          else angle += s.omega * dir * clamp(live / 0.7, 0.15, 1) * dt;
        }
        if (ending) off += dt;
        const active = live > 0 && !ending;
        const fade = ending ? Math.max(0, 1 - off / FADE) : 1;
        const sx = s.center.x + Math.sin(angle) * s.inner;
        const sz = s.center.z + Math.cos(angle) * s.inner;
        zone.mesh.position.set(sx, 0, sz);
        zone.mesh.rotation.y = angle;
        wall.mesh.position.set(sx, 0, sz);
        wall.mesh.rotation.y = angle;
        zone.u.uWidth.value = active ? s.width : s.width * (0.3 + 0.5 * clamp(t / s.warm, 0, 1));
        zone.u.uProg.value = active ? 1 : clamp(t / s.warm, 0, 1);
        zone.u.uFlash.value = active ? 0.45 : 0;
        zone.u.uAlpha.value = clamp(t / 0.15, 0, 1) * fade;
        wall.u.uAlpha.value = (active ? 1 : ending ? 0.6 : 0.16) * fade;
        if (active && inside(game.player.pos.x, game.player.pos.z, angle)) this.hurt(game, s.damage, s.owner);
        return off < FADE;
      },
      threatens: (px, pz) => {
        const live = t - s.warm;
        if (live < -0.25 || live > s.life) return false;
        return inside(px, pz, angle) || inside(px, pz, angle + s.omega * dir * 0.28);
      },
      free: () => {
        this.release(zone);
        this.release(wall);
      },
    };
    this.list.push(hz);
    return hz;
  }

  // ------------------------------------------------------------ Brandlachen
  /** Liegt eine Weile und schadet, wer darin steht (kurze Vorwarnung) */
  pool(s: { x: number; z: number; r: number; life: number; damage: number; color: number; owner: Enemy | null }): Hazard {
    const zone = this.takeZone(s.color);
    zone.u.uMode.value = 0;
    zone.u.uR1.value = s.r;
    zone.mesh.position.set(s.x, 0, s.z);
    let t = 0;
    let fx = Math.random() * 0.2;
    const ARM = 0.45;
    const hz: Hazard = {
      owner: s.owner,
      update: (dt, game) => {
        t += dt;
        zone.u.uProg.value = clamp(t / ARM, 0, 1);
        zone.u.uAlpha.value = 0.6 * clamp(t / 0.1, 0, 1) * clamp((s.life - t) / 0.5, 0, 1);
        if (t > ARM && t < s.life - 0.3) {
          fx -= dt;
          if (fx <= 0) {
            fx = 0.22;
            game.effects.embers(_v.set(s.x, game.world.heightAt(s.x, s.z), s.z), s.color, 2, s.r * 0.8, 2);
          }
          if (Math.hypot(game.player.pos.x - s.x, game.player.pos.z - s.z) < s.r) this.hurt(game, s.damage, null);
        }
        return t < s.life;
      },
      threatens: () => false,
      free: () => this.release(zone),
    };
    this.list.push(hz);
    return hz;
  }

  // ------------------------------------------------------------ Verwaltung
  /** Eigene Gefahr oder Requisite mitlaufen lassen */
  add(h: Hazard): Hazard {
    this.list.push(h);
    return h;
  }

  update(dt: number, game: Game): void {
    this.time = (this.time + dt) % (TAU * 100);
    for (const z of this.zones) z.u.uTime.value = this.time;
    for (const w of this.walls) w.u.uTime.value = this.time;
    for (let i = 0; i < this.list.length; i++) {
      const h = this.list[i];
      if (!h.update(dt, game)) {
        const at = this.list.indexOf(h);
        if (at >= 0) {
          h.free();
          this.list.splice(at, 1);
          i--;
        }
      }
    }
  }

  threatens(px: number, pz: number): boolean {
    return this.list.some((h) => h.threatens(px, pz));
  }

  /** Alles von diesem Gegner abbrechen (er ist gefallen oder wechselt die Phase) */
  clearOwner(e: Enemy): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      if (this.list[i].owner !== e) continue;
      this.list[i].free();
      this.list.splice(i, 1);
    }
  }

  clear(): void {
    for (const h of this.list) h.free();
    this.list.length = 0;
  }

  get count(): number {
    return this.list.length;
  }
}

const _v = new THREE.Vector3();
