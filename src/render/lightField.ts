import * as THREE from 'three';

/** So viele Lichter rechnet der Beleuchtungsdurchgang höchstens je Bild. */
export const MAX_FIELD_LIGHTS = 24;

interface Flash {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  radius: number;
  power: number;
  t: number;
  dur: number;
}

/** Dauerhaftes Licht (Feuerschale, Kristall). `power` darf jederzeit geändert werden. */
export interface FieldLight {
  x: number;
  y: number;
  z: number;
  color: THREE.Color;
  radius: number;
  power: number;
  /** 0 = ruhig, 1 = flackert wie Feuer */
  flicker: number;
  seed: number;
}

/**
 * Alle kleinen Lichter der Welt an einer Stelle. Sie werden nicht pro Material
 * gerechnet, sondern in einem eigenen Durchgang aus der Bildtiefe – deshalb
 * dürfen Geschosse, Explosionen, Feuer und Kristalle alle echtes Licht werfen.
 */
export class LightField {
  readonly pos = Array.from({ length: MAX_FIELD_LIGHTS }, () => new THREE.Vector4());
  readonly col = Array.from({ length: MAX_FIELD_LIGHTS }, () => new THREE.Vector3());
  count = 0;

  private flashes: Flash[] = [];
  private fixed: FieldLight[] = [];
  /** in diesem Bild gemeldete Lichter: x y z radius r g b, flach abgelegt */
  private live = new Float32Array(64 * 7);
  private liveCount = 0;
  private time = 0;
  private c = new THREE.Color();
  private rank: { k: number; x: number; y: number; z: number; radius: number; r: number; g: number; b: number }[] = [];

  constructor() {
    for (let i = 0; i < 160; i++) this.rank.push({ k: 0, x: 0, y: 0, z: 0, radius: 1, r: 0, g: 0, b: 0 });
  }

  /** Neues Bild: alles, was sich pro Bild meldet, neu einsammeln. */
  begin(): void {
    this.liveCount = 0;
  }

  /** Licht nur für dieses Bild (Geschosse, Klingen, laufende Zauber). */
  point(x: number, y: number, z: number, color: number, radius: number, power: number): void {
    if (this.liveCount >= 64 || power <= 0.001) return;
    this.c.setHex(color);
    this.live.set([x, y, z, radius, this.c.r * power, this.c.g * power, this.c.b * power], this.liveCount * 7);
    this.liveCount++;
  }

  /** Aufblitzen, das von selbst verlischt. */
  flash(x: number, y: number, z: number, color: number, radius: number, power: number, dur: number): void {
    if (this.flashes.length > 40) this.flashes.shift();
    this.c.setHex(color);
    this.flashes.push({ x, y, z, r: this.c.r, g: this.c.g, b: this.c.b, radius, power, t: 0, dur: Math.max(0.05, dur) });
  }

  add(x: number, y: number, z: number, color: number, radius: number, power: number, flicker = 0): FieldLight {
    const l: FieldLight = { x, y, z, color: new THREE.Color(color), radius, power, flicker, seed: (x * 1.7 + z * 2.3) % 17 };
    this.fixed.push(l);
    return l;
  }

  remove(l: FieldLight): void {
    const i = this.fixed.indexOf(l);
    if (i >= 0) this.fixed.splice(i, 1);
  }

  clearFlashes(): void {
    this.flashes.length = 0;
    this.liveCount = 0;
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      if (f.t >= f.dur) this.flashes.splice(i, 1);
    }
  }

  /** Die wichtigsten Lichter für diese Kamera auswählen (`liveOnly`: Menüräume ohne die Lichter der Welt). */
  collect(camera: THREE.PerspectiveCamera, liveOnly = false): void {
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const e = camera.matrixWorld.elements;
    let n = 0;
    const put = (x: number, y: number, z: number, radius: number, r: number, g: number, b: number): void => {
      if (n >= this.rank.length) return;
      const dx = x - cx;
      const dy = y - cy;
      const dz = z - cz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // hinter der Kamera und außer Reichweite: beleuchtet nichts Sichtbares
      const ahead = -(dx * e[8] + dy * e[9] + dz * e[10]);
      if (ahead < -radius || d > 130) return;
      const s = this.rank[n++];
      s.k = ((r + g + b) * radius * radius) / (d * d + 30);
      s.x = x;
      s.y = y;
      s.z = z;
      s.radius = radius;
      s.r = r;
      s.g = g;
      s.b = b;
    };
    for (let i = 0; i < this.liveCount; i++) {
      const o = i * 7;
      const l = this.live;
      put(l[o], l[o + 1], l[o + 2], l[o + 3], l[o + 4], l[o + 5], l[o + 6]);
    }
    for (const f of liveOnly ? [] : this.flashes) {
      const k = 1 - f.t / f.dur;
      const p = f.power * k * k;
      put(f.x, f.y, f.z, f.radius, f.r * p, f.g * p, f.b * p);
    }
    const t = this.time;
    for (const l of liveOnly ? [] : this.fixed) {
      const n1 = Math.sin(t * 11 + l.seed) * 0.5 + Math.sin(t * 17.3 + l.seed * 2.1) * 0.3 + Math.sin(t * 5.1 + l.seed) * 0.2;
      const p = l.power * (1 + n1 * 0.22 * l.flicker);
      put(l.x + n1 * 0.06 * l.flicker, l.y, l.z, l.radius, l.color.r * p, l.color.g * p, l.color.b * p);
    }
    const used = Math.min(n, MAX_FIELD_LIGHTS);
    // Teilauswahl: die stärksten nach vorn (n ist klein)
    for (let i = 0; i < used; i++) {
      let best = i;
      for (let j = i + 1; j < n; j++) if (this.rank[j].k > this.rank[best].k) best = j;
      if (best !== i) {
        const h = this.rank[i];
        this.rank[i] = this.rank[best];
        this.rank[best] = h;
      }
      const s = this.rank[i];
      this.pos[i].set(s.x, s.y, s.z, s.radius);
      this.col[i].set(s.r, s.g, s.b);
    }
    this.count = used;
  }
}

export const lightField = new LightField();
