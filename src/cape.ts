import * as THREE from 'three';
import { makeCharMaterial } from './models';

/**
 * Umhang als Verlet-Stoff im Weltraum. Die oberste Reihe hängt an den Schultern,
 * alles darunter fällt, schwingt nach und flattert. Die Kollision ist einseitig
 * ("immer hinter dem Rücken"), deshalb kann nichts durchrutschen.
 */

const COLS = 11;
const ROWS = 15;
const COUNT = COLS * ROWS;
const LENGTH = 1.12;
const GRAVITY = -13;
const DRAG = 2.3; // Luftwiderstand: lässt den Stoff beim Laufen nach hinten wehen
const STEP = 1 / 120;

export interface CapeState {
  /** Untergrund als Ebene durch den Spieler: Höhe und Steigung */
  ground: number;
  slopeX: number;
  slopeZ: number;
  originX: number;
  originZ: number;
  speed: number;
  /** Blickrichtung: nur Bewegung nach vorn lässt den Stoff nachwehen */
  faceX: number;
  faceZ: number;
  /** wie weit die Beine gerade nach hinten ausschwingen (0..1) */
  legBack: number;
  /** im Liegen (Tod) gibt es keine Körperkollision */
  collide: boolean;
}

/** Abweichender Schnitt und Stoff (Umhänge und Schals der Helden). Ohne Angabe: der Ritterumhang. */
export interface CapeStyle {
  length: number;
  /** halbe Breite oben / Zuwachs bis zum Saum */
  top: number;
  flare: number;
  /** seitlicher Versatz der Aufhängung */
  offset?: number;
  texture: () => THREE.Texture;
  /** Farbe der Innenseite */
  inner: number;
  rim: number;
  /** durchlöcherter, zerfetzter Stoff (Alpha der Textur) */
  torn?: boolean;
}

interface Link {
  a: number;
  b: number;
  len: number;
  k: number;
}

function capeTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 384;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#96263a');
  bg.addColorStop(1, '#661827');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // weiche Falten
  for (let x = 0; x < w; x += 2) {
    const s = Math.sin((x / w) * Math.PI * 7);
    g.fillStyle = s > 0 ? `rgba(255,190,170,${s * 0.055})` : `rgba(10,0,8,${-s * 0.14})`;
    g.fillRect(x, 0, 2, h);
  }
  // goldener Saum: breiter Rand und feine Innenlinie
  g.strokeStyle = '#c59a48';
  g.lineWidth = 16;
  g.strokeRect(0, -20, w, h + 20);
  g.lineWidth = 3;
  g.strokeRect(17, -20, w - 34, h + 3);
  // Wappen: Klinge im Ring
  g.translate(w / 2, h * 0.4);
  g.strokeStyle = g.fillStyle = '#d6ae5c';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(0, 0, 50, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(0, 74);
  g.lineTo(-10, 46);
  g.lineTo(-8, -22);
  g.lineTo(8, -22);
  g.lineTo(10, 46);
  g.closePath();
  g.fill();
  g.fillRect(-28, -32, 56, 10);
  g.fillRect(-5, -60, 10, 30);
  g.beginPath();
  g.arc(0, -66, 9, 0, Math.PI * 2);
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class Cape {
  readonly group = new THREE.Group();
  /** Tiefe hinter dem Rücken; wächst mit der dort getragenen Waffe */
  backDepth = 0.31;

  private mats: THREE.MeshStandardMaterial[];
  private rest = new Float32Array(COUNT * 3);
  private cur: Float32Array;
  private prev = new Float32Array(COUNT * 3);
  private pinFrom = new Float32Array(COLS * 3);
  private pinTo = new Float32Array(COLS * 3);
  private links: Link[] = [];
  private tether = new Float32Array(COUNT);
  private geos: THREE.BufferGeometry[];
  private posAttr: THREE.BufferAttribute;
  private inv = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private lastH = STEP;
  private origin = new THREE.Vector2();
  private yaw = 0;
  private time = 0;
  private started = false;

  constructor(style?: CapeStyle) {
    this.cur = new Float32Array(COUNT * 3);
    const length = style?.length ?? LENGTH;
    const top0 = style?.top ?? 0.29;
    const flare = style?.flare ?? 0.18;
    const offset = style?.offset ?? 0;
    const uv = new Float32Array(COUNT * 2);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        const u = (c / (COLS - 1)) * 2 - 1;
        const v = r / (ROWS - 1);
        const top = r === 0;
        this.rest[i * 3] = offset + u * (top0 + flare * v);
        this.rest[i * 3 + 1] = 1.555 - v * length - (top ? u * u * 0.045 : 0);
        // oben um die Schultern gelegt, darunter glatt hinter dem Rücken
        this.rest[i * 3 + 2] = top ? -0.21 + u * u * 0.09 : -0.31 - 0.03 * v + u * u * 0.04;
        uv[i * 2] = c / (COLS - 1);
        uv[i * 2 + 1] = 1 - v;
      }
    }

    const link = (a: number, b: number, k: number) => {
      const len = Math.hypot(
        this.rest[a * 3] - this.rest[b * 3],
        this.rest[a * 3 + 1] - this.rest[b * 3 + 1],
        this.rest[a * 3 + 2] - this.rest[b * 3 + 2],
      );
      this.links.push({ a, b, len, k });
    };
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        if (c + 1 < COLS) link(i, i + 1, 0.9);
        if (r + 1 < ROWS) link(i, i + COLS, 1);
        if (c + 1 < COLS && r + 1 < ROWS) {
          link(i, i + COLS + 1, 0.45);
          link(i + 1, i + COLS, 0.45);
        }
        // Biegesteifigkeit, damit der Stoff nicht zerknittert
        if (c + 2 < COLS) link(i, i + 2, 0.3);
        if (r + 2 < ROWS) link(i, i + COLS * 2, 0.18);
      }
    }
    for (let c = 0; c < COLS; c++) {
      let sum = 0;
      for (let r = 1; r < ROWS; r++) {
        const i = r * COLS + c;
        const j = i - COLS;
        sum += Math.hypot(this.rest[i * 3] - this.rest[j * 3], this.rest[i * 3 + 1] - this.rest[j * 3 + 1], this.rest[i * 3 + 2] - this.rest[j * 3 + 2]);
        this.tether[i] = sum * 1.03;
      }
    }

    const index: number[] = [];
    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS - 1; c++) {
        const i = r * COLS + c;
        index.push(i, i + 1, i + COLS, i + 1, i + COLS + 1, i + COLS);
      }
    }

    this.posAttr = new THREE.BufferAttribute(this.cur, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    const normal = new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3);
    normal.setUsage(THREE.DynamicDrawUsage);
    const surf = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) surf[i * 3] = 0.82; // rau, nicht metallisch
    const uvAttr = new THREE.BufferAttribute(uv, 2);

    const make = (color: THREE.Color, side: THREE.Side, map: THREE.Texture | null) => {
      const geo = new THREE.BufferGeometry();
      geo.setIndex(index);
      geo.setAttribute('position', this.posAttr);
      geo.setAttribute('normal', normal);
      geo.setAttribute('uv', uvAttr);
      geo.setAttribute('aSurf', new THREE.BufferAttribute(surf, 3));
      const colors = new Float32Array(COUNT * 3);
      for (let i = 0; i < COUNT; i++) color.toArray(colors, i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = makeCharMaterial(0xff8a7a, 0.22, side, 0.34);
      mat.map = map;
      mat.shadowSide = THREE.DoubleSide;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.castShadow = side === THREE.FrontSide;
      this.group.add(mesh);
      return { geo, mat };
    };
    const map = style ? style.texture() : capeTexture();
    const outer = make(new THREE.Color(1, 1, 1), THREE.FrontSide, map);
    const inner = make(new THREE.Color(style?.inner ?? 0x3c0e1a), THREE.BackSide, style?.torn ? map : null);
    this.geos = [outer.geo, inner.geo];
    this.mats = [outer.mat, inner.mat];
    if (style) {
      for (const m of this.mats) {
        (m.userData.rim as { value: THREE.Color }).value.setHex(style.rim).multiplyScalar(0.3);
        if (style.torn) m.alphaTest = 0.5;
      }
    }
  }

  /** Rotes Aufleuchten bei Treffern */
  flash(k: number): void {
    for (const m of this.mats) m.emissive.setRGB(0.9 * k, 0.1 * k, 0.1 * k);
  }

  private pinTargets(anchor: THREE.Matrix4, out: Float32Array): void {
    for (let c = 0; c < COLS; c++) {
      this.v.fromArray(this.rest, c * 3).applyMatrix4(anchor).toArray(out, c * 3);
    }
  }

  /** Legt den Umhang ruhig hängend an (Start, Teleport). */
  reset(anchor: THREE.Matrix4): void {
    for (let i = 0; i < COUNT; i++) this.v.fromArray(this.rest, i * 3).applyMatrix4(anchor).toArray(this.cur, i * 3);
    this.prev.set(this.cur);
    this.pinTargets(anchor, this.pinTo);
    this.origin.set(anchor.elements[12], anchor.elements[14]);
    this.yaw = Math.atan2(anchor.elements[8], anchor.elements[10]);
    this.started = true;
    this.upload();
  }

  update(dt: number, anchor: THREE.Matrix4, s: CapeState): void {
    this.pinTargets(anchor, this.pinFrom);
    const jumped = Math.hypot(this.pinFrom[0] - this.pinTo[0], this.pinFrom[1] - this.pinTo[1], this.pinFrom[2] - this.pinTo[2]) > 2.5;
    if (!this.started || jumped) {
      this.reset(anchor);
      return;
    }
    if (dt <= 1e-5) return;
    // pinFrom = letztes Bild, pinTo = neues Ziel
    this.pinFrom.set(this.pinTo);
    this.pinTargets(anchor, this.pinTo);
    this.inv.copy(anchor).invert();

    const n = Math.min(6, Math.max(1, Math.ceil(dt / STEP)));
    const h = dt / n;
    const e = anchor.elements;
    // Richtung "nach hinten" in der Welt, für das Flattern
    const bx = -e[8];
    const bz = -e[10];
    const gust = Math.min(1.4, s.speed / 7);
    const cur = this.cur;
    const prev = this.prev;
    this.follow(anchor, s);

    for (let step = 1; step <= n; step++) {
      this.time += h;
      const corr = (h / this.lastH) * Math.max(0, 1 - DRAG * h);
      this.lastH = h;
      for (let i = COLS; i < COUNT; i++) {
        const k = i * 3;
        const row = (i / COLS) | 0;
        const col = i % COLS;
        const flutter = Math.sin(this.time * 15 - row * 0.75 + col * 0.5) * 6 * gust + Math.sin(this.time * 1.9 + col * 0.4) * 0.5;
        const weight = row / ROWS;
        const x = cur[k];
        const y = cur[k + 1];
        const z = cur[k + 2];
        cur[k] = x + (x - prev[k]) * corr + bx * flutter * weight * h * h;
        cur[k + 1] = y + (y - prev[k + 1]) * corr + GRAVITY * h * h;
        cur[k + 2] = z + (z - prev[k + 2]) * corr + bz * flutter * weight * h * h;
        prev[k] = x;
        prev[k + 1] = y;
        prev[k + 2] = z;
      }
      const t = step / n;
      for (let c = 0; c < COLS * 3; c++) cur[c] = prev[c] = this.pinFrom[c] + (this.pinTo[c] - this.pinFrom[c]) * t;

      for (let it = 0; it < 3; it++) this.solve();
      this.leash();
      this.collide(anchor, s);
      this.hangBelow();
    }
    this.upload();
  }

  /**
   * Nimmt den Stoff mit der Figur mit: Drehungen fast ganz (sonst schleudert er beim
   * Zielen und Werfen hoch), Vorwärtsbewegung gar nicht (er weht nach), rückwärts und
   * seitwärts mit (sonst läuft die Figur in ihren eigenen Umhang).
   */
  private follow(anchor: THREE.Matrix4, s: CapeState): void {
    const e = anchor.elements;
    const yaw = Math.atan2(e[8], e[10]);
    let turn = yaw - this.yaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.9;
    const ox = this.origin.x;
    const oz = this.origin.y;
    const mx = e[12] - ox;
    const mz = e[14] - oz;
    this.yaw = yaw;
    this.origin.set(e[12], e[14]);

    const forward = Math.max(0, mx * s.faceX + mz * s.faceZ);
    const side = mx * s.faceZ - mz * s.faceX;
    const carryX = mx - s.faceX * forward - s.faceZ * side * 0.3;
    const carryZ = mz - s.faceZ * forward + s.faceX * side * 0.3;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    for (const p of [this.cur, this.prev]) {
      for (let i = COLS; i < COUNT; i++) {
        const k = i * 3;
        const x = p[k] - ox;
        const z = p[k + 2] - oz;
        p[k] = ox + x * cos + z * sin + carryX;
        p[k + 2] = oz - x * sin + z * cos + carryZ;
      }
    }
  }

  /** Ein Umhang hängt: nichts steigt über die eigene Schulter. */
  private hangBelow(): void {
    const p = this.cur;
    for (let i = COLS; i < COUNT; i++) {
      const k = i * 3 + 1;
      const top = p[(i % COLS) * 3 + 1] + 0.03;
      if (p[k] > top) p[k] = this.prev[k] = top;
    }
  }

  private solve(): void {
    const p = this.cur;
    for (const l of this.links) {
      const a = l.a * 3;
      const b = l.b * 3;
      const dx = p[b] - p[a];
      const dy = p[b + 1] - p[a + 1];
      const dz = p[b + 2] - p[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-6) continue;
      const wa = l.a < COLS ? 0 : 1;
      const wb = l.b < COLS ? 0 : 1;
      if (wa + wb === 0) continue;
      const f = (((d - l.len) / d) * l.k) / (wa + wb);
      p[a] += dx * f * wa;
      p[a + 1] += dy * f * wa;
      p[a + 2] += dz * f * wa;
      p[b] -= dx * f * wb;
      p[b + 1] -= dy * f * wb;
      p[b + 2] -= dz * f * wb;
    }
  }

  /** Kein Punkt darf sich weiter von seiner Schulter entfernen als der Stoff lang ist. */
  private leash(): void {
    const p = this.cur;
    for (let i = COLS; i < COUNT; i++) {
      const k = i * 3;
      const a = (i % COLS) * 3;
      const dx = p[k] - p[a];
      const dy = p[k + 1] - p[a + 1];
      const dz = p[k + 2] - p[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const max = this.tether[i];
      if (d <= max) continue;
      const f = max / d;
      p[k] = p[a] + dx * f;
      p[k + 1] = p[a + 1] + dy * f;
      p[k + 2] = p[a + 2] + dz * f;
    }
  }

  private collide(anchor: THREE.Matrix4, s: CapeState): void {
    const p = this.cur;
    const prev = this.prev;
    const v = this.v;
    for (let i = COLS; i < COUNT; i++) {
      const k = i * 3;
      if (s.collide) {
        v.fromArray(p, k).applyMatrix4(this.inv);
        const depth = this.depthAt(v.x, v.y, s.legBack);
        if (v.z > -depth) {
          // weich herausschieben, damit schwingende Beine den Stoff nicht wegkicken
          v.z = v.y < 0.86 ? Math.max(-depth, v.z - 0.012) : -depth;
          const ox = p[k];
          const oy = p[k + 1];
          const oz = p[k + 2];
          v.applyMatrix4(anchor).toArray(p, k);
          // die Korrektur selbst gibt kaum Schwung mit
          prev[k] += (p[k] - ox) * 0.9;
          prev[k + 1] += (p[k + 1] - oy) * 0.9;
          prev[k + 2] += (p[k + 2] - oz) * 0.9;
          // Reibung am Körper
          prev[k] += (p[k] - prev[k]) * 0.2;
          prev[k + 2] += (p[k + 2] - prev[k + 2]) * 0.2;
        }
      }
      const floor = s.ground + s.slopeX * (p[k] - s.originX) + s.slopeZ * (p[k + 2] - s.originZ) + 0.04;
      if (p[k + 1] < floor) {
        p[k + 1] = floor;
        prev[k] += (p[k] - prev[k]) * 0.5;
        prev[k + 2] += (p[k + 2] - prev[k + 2]) * 0.5;
      }
    }
  }

  /** Wie weit hinter der Körpermitte der Stoff an dieser Stelle mindestens liegen muss. */
  private depthAt(x: number, y: number, legBack: number): number {
    let d: number;
    if (y > 1.62) d = 0.18;
    else if (y > 1.45) d = this.backDepth - (y - 1.45) * 0.75;
    else if (y > 0.95) d = this.backDepth;
    else if (y > 0.55) d = 0.34;
    else d = 0.16;
    if (y < 0.86) d = Math.max(d, 0.14 + legBack * 0.75 * (0.86 - y));
    const side = Math.min(1, Math.max(0, (Math.abs(x) - 0.34) / 0.22));
    return d * (1 - side * 0.45);
  }

  private upload(): void {
    this.posAttr.needsUpdate = true;
    this.geos[0].computeVertexNormals();
    this.geos[1].attributes.normal.needsUpdate = true;
  }
}
