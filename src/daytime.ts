import * as THREE from 'three';
import { setFog } from './fog';
import { smoothstep } from './math';
import type { Look } from './render/look';
import { sunDirection, sunTint } from './render/shared';
import type { Sky, SkyState } from './sky';

/** Eine Tageszeit samt Wetter: alles, was Himmel, Licht, Dunst und Farbstimmung ausmacht. */
interface Mood extends SkyState {
  name: string;
  dir: THREE.Vector3;
  light: THREE.Color;
  power: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemi: number;
  rim: THREE.Color;
  rimPower: number;
  fog: THREE.Color;
  fogSun: THREE.Color;
  density: number;
  /** Bodennebel: Dichte und Abnahme mit der Höhe */
  mist: number;
  mistFall: number;
  shaft: THREE.Color;
  shaftPower: number;
  shaftFall: number;
  rays: THREE.Color;
  raysPower: number;
  exposure: number;
  saturation: number;
  contrast: number;
  ao: THREE.Color;
  /** Gegenlicht in Laub und Gras */
  trans: THREE.Color;
  /** Glühwürmchen */
  flies: number;
  rain: number;
  storm: number;
  rainbow: number;
}

const c = (hex: number, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();

/** Goldener Abend – Ausgangspunkt, die übrigen Stimmungen weichen davon ab. */
const GOLD: Mood = {
  name: 'Goldener Abend',
  dir: v(0.55, 0.3, -0.78),
  top: c(0x071034),
  mid: c(0x244a8c),
  cool: c(0x4a6ca4),
  warm: c(0xffa878),
  band: c(0xff7648),
  disc: c(0xffdcae),
  moon: 0,
  stars: 0.5,
  aurora: 0.5,
  cover: 0.4,
  cloudDark: c(0x2c3560),
  cloudLit: c(0xffa070, 1.15),
  light: c(0xffcfa0),
  power: 2.9,
  hemiSky: c(0x9cbcff),
  hemiGround: c(0x4a3a36),
  hemi: 1.2,
  rim: c(0x5f9cff),
  rimPower: 0.95,
  fog: c(0x46689c),
  fogSun: c(0xffa878),
  density: 0.0023,
  mist: 0.013,
  mistFall: 0.085,
  shaft: c(0xffa066),
  shaftPower: 1.1,
  shaftFall: 0.075,
  rays: c(0xffb27c),
  raysPower: 0.9,
  exposure: 1,
  saturation: 1.12,
  contrast: 1.06,
  ao: c(0x0b1130),
  trans: c(0xffffff),
  flies: 0.7,
  rain: 0,
  storm: 0,
  rainbow: 0,
};

const mood = (name: string, o: Partial<Mood>): Mood => ({ ...GOLD, ...o, name });

const SUNSET = mood('Abendrot', {
  dir: v(0.62, 0.13, -0.77),
  top: c(0x140b34),
  mid: c(0x4c2e78),
  cool: c(0x5e4e8c),
  warm: c(0xff7c4c),
  band: c(0xff3c2c),
  disc: c(0xff9a5a),
  stars: 0.4,
  aurora: 0,
  cover: 0.52,
  cloudDark: c(0x35204e),
  cloudLit: c(0xff6e50, 1.35),
  light: c(0xff8e5c),
  power: 2.7,
  hemiSky: c(0xa492ff),
  hemiGround: c(0x4c2c36),
  hemi: 1.15,
  rim: c(0x7a7cff),
  fog: c(0x584a80),
  fogSun: c(0xe85c44),
  shaft: c(0xff6c48),
  shaftPower: 1,
  rays: c(0xff8a58),
  raysPower: 0.85,
  trans: c(0xff9070, 1.1),
  flies: 1,
});

const BLUE_HOUR = mood('Blaue Stunde', {
  dir: v(-0.36, 0.26, -0.9),
  top: c(0x04092a),
  mid: c(0x17367c),
  cool: c(0x2f5894),
  warm: c(0x7aa4dc),
  band: c(0x4676c4),
  disc: c(0xfff0d4),
  moon: 1,
  stars: 1,
  aurora: 0.9,
  cover: 0.34,
  cloudDark: c(0x101d44),
  cloudLit: c(0x6a90d4),
  light: c(0x9cc0ff),
  power: 2.2,
  hemiSky: c(0x6c9cff),
  hemiGround: c(0x222a48),
  hemi: 1.2,
  rim: c(0xff9a6a),
  rimPower: 0.6,
  fog: c(0x26487e),
  fogSun: c(0x4a74b4),
  shaft: c(0x88b4ff),
  shaftPower: 0.75,
  rays: c(0x9cc4ff),
  raysPower: 0.32,
  exposure: 1.1,
  trans: c(0x5c88ff, 0.7),
  flies: 1.5,
});

const FULL_MOON = mood('Vollmondnacht', {
  dir: v(0.24, 0.4, -0.88),
  top: c(0x02040f),
  mid: c(0x0d2150),
  cool: c(0x1e3e70),
  warm: c(0x88aae0),
  band: c(0x2c4c8c),
  disc: c(0xf4f8ff, 1.15),
  moon: 1,
  stars: 1.6,
  aurora: 0.35,
  cover: 0.3,
  cloudDark: c(0x0a1430),
  cloudLit: c(0x7c9cd8),
  light: c(0xb4ccff),
  power: 2.6,
  hemiSky: c(0x5c88ea),
  hemiGround: c(0x181e38),
  hemi: 1.0,
  rim: c(0x7fd8ff),
  rimPower: 0.7,
  fog: c(0x18325e),
  fogSun: c(0x4c6ca4),
  density: 0.0021,
  shaft: c(0x9cbcff),
  shaftPower: 0.7,
  rays: c(0xb4ccff),
  raysPower: 0.4,
  exposure: 1.14,
  trans: c(0x7ca4ff, 0.7),
  flies: 2,
});

const STORM = mood('Gewitter', {
  dir: v(0.3, 0.5, -0.8),
  top: c(0x080d1a),
  mid: c(0x172238),
  cool: c(0x2c3c58),
  warm: c(0x40547c),
  band: c(0x34466a),
  disc: c(0x90a8d0, 0.2),
  moon: 1,
  stars: 0,
  aurora: 0,
  cover: 1,
  cloudDark: c(0x0c1322),
  cloudLit: c(0x46587c),
  light: c(0x9cb8e4),
  power: 1.5,
  hemiSky: c(0x84a0d0),
  hemiGround: c(0x262c3a),
  hemi: 1.32,
  rim: c(0x5fa8ff),
  rimPower: 1.2,
  fog: c(0x2a3a56),
  fogSun: c(0x3c4e72),
  density: 0.0044,
  mist: 0.02,
  shaft: c(0x88a4d8),
  shaftPower: 0.25,
  raysPower: 0,
  exposure: 1.12,
  saturation: 1.06,
  contrast: 1.09,
  trans: c(0x7ca4ff, 0.15),
  flies: 0,
  rain: 1,
  storm: 1,
});

const MIST = mood('Nebelmorgen', {
  dir: v(-0.7, 0.17, -0.69),
  top: c(0x2c4a90),
  mid: c(0x8088c4),
  cool: c(0x9c9cc4),
  warm: c(0xffc8a0),
  band: c(0xff9c84),
  disc: c(0xfff0d8),
  stars: 0,
  aurora: 0,
  cover: 0.42,
  cloudDark: c(0x6a6a9c),
  cloudLit: c(0xffc4a8, 1.1),
  light: c(0xffd0a8),
  power: 2.5,
  hemiSky: c(0xbcc8f0),
  hemiGround: c(0x5a4a52),
  hemi: 1.15,
  rim: c(0x8cacff),
  rimPower: 0.7,
  fog: c(0x7c84ac),
  fogSun: c(0xffc09a),
  density: 0.0028,
  mist: 0.05,
  mistFall: 0.21,
  shaft: c(0xffc49a),
  shaftPower: 1.2,
  shaftFall: 0.13,
  rays: c(0xffc8a0),
  raysPower: 0.7,
  exposure: 0.95,
  ao: c(0x1c1c3c),
  trans: c(0xffd8b0),
  flies: 0.1,
});

const MORNING = mood('Klarer Morgen', {
  dir: v(-0.5, 0.52, -0.69),
  top: c(0x1444a0),
  mid: c(0x3f80d8),
  cool: c(0x86b2e0),
  warm: c(0xe8e0d0),
  band: c(0xc8d8ec),
  disc: c(0xfffaf0),
  stars: 0,
  aurora: 0,
  cover: 0.46,
  cloudDark: c(0x6c88b8),
  cloudLit: c(0xffffff, 1.05),
  light: c(0xfff0d8),
  power: 3.3,
  hemiSky: c(0xacd0ff),
  hemiGround: c(0x5a5c48),
  hemi: 1.3,
  rim: c(0xa8ccff),
  rimPower: 0.5,
  fog: c(0x6c9cd0),
  fogSun: c(0xa4c4e0),
  density: 0.0017,
  mist: 0.007,
  shaft: c(0xffecc8),
  shaftPower: 0.3,
  rays: c(0xffecc8),
  raysPower: 0.5,
  exposure: 0.97,
  saturation: 1.2,
  ao: c(0x10203c),
  trans: c(0xfff4d0),
  flies: 0,
});

const SUN_SHOWER = mood('Sonnenregen', {
  dir: v(0.5, 0.4, -0.77),
  top: c(0x1c3c7c),
  mid: c(0x587cb8),
  cool: c(0x809cc4),
  warm: c(0xffdca4),
  band: c(0xffc890),
  disc: c(0xfff0d0),
  stars: 0,
  aurora: 0,
  cover: 0.62,
  cloudDark: c(0x44567c),
  cloudLit: c(0xffdcb0, 1.1),
  light: c(0xffdcac),
  power: 3,
  hemiSky: c(0xa4c0f0),
  hemiGround: c(0x50483c),
  hemi: 1.15,
  fog: c(0x6c88b0),
  fogSun: c(0xe8c090),
  density: 0.0027,
  shaft: c(0xffd8a0),
  shaftPower: 0.85,
  rays: c(0xffdcac),
  raysPower: 0.8,
  exposure: 0.98,
  flies: 0,
  rain: 0.4,
  rainbow: 1,
});

const VIOLET = mood('Violette Dämmerung', {
  dir: v(0.72, 0.17, -0.67),
  top: c(0x10082c),
  mid: c(0x4c2c78),
  cool: c(0x684a98),
  warm: c(0xff90b8),
  band: c(0xff5c94),
  disc: c(0xffb4c4),
  stars: 0.9,
  aurora: 0.7,
  cover: 0.4,
  cloudDark: c(0x2c1c50),
  cloudLit: c(0xff84b4, 1.1),
  light: c(0xffa4c4),
  power: 2.5,
  hemiSky: c(0xa08cff),
  hemiGround: c(0x3c2444),
  hemi: 1.18,
  rim: c(0x5fd8ff),
  rimPower: 0.95,
  fog: c(0x583c84),
  fogSun: c(0xe0749c),
  shaft: c(0xff88a8),
  shaftPower: 0.95,
  rays: c(0xff9cb8),
  raysPower: 0.7,
  exposure: 1.05,
  trans: c(0xffa0c0),
  flies: 1.5,
});

const BLOOD_MOON = mood('Blutmond', {
  dir: v(0.08, 0.38, -0.92),
  top: c(0x0c0206),
  mid: c(0x260a18),
  cool: c(0x3c1424),
  warm: c(0xd84830),
  band: c(0x7c1020),
  disc: c(0xff6844, 1.2),
  moon: 1,
  stars: 0.9,
  aurora: 0,
  cover: 0.45,
  cloudDark: c(0x1c070e),
  cloudLit: c(0xd84838),
  light: c(0xff9478),
  power: 2.4,
  hemiSky: c(0xb07c98),
  hemiGround: c(0x2c141c),
  hemi: 1.12,
  rim: c(0x6c80ff),
  rimPower: 1.1,
  fog: c(0x40182a),
  fogSun: c(0xa83022),
  density: 0.0026,
  shaft: c(0xff4c34),
  shaftPower: 0.75,
  rays: c(0xff6444),
  raysPower: 0.5,
  exposure: 1.12,
  ao: c(0x12040c),
  trans: c(0xff6c50, 0.8),
  flies: 0.6,
});

/** Zehn Wellen, zwei Bosse: Gewitter in Welle 5, Blutmond in Welle 10. */
const CYCLE = [GOLD, SUNSET, BLUE_HOUR, FULL_MOON, STORM, MIST, MORNING, SUN_SHOWER, VIOLET, BLOOD_MOON];
/** Im Menü zieht der Tag gemächlich vorbei. */
const MENU = [GOLD, SUNSET, BLUE_HOUR, FULL_MOON, MIST, MORNING, VIOLET];

const NUMBERS = Object.keys(GOLD).filter((k) => typeof GOLD[k as keyof Mood] === 'number') as (keyof Mood)[];
const COLORS = Object.keys(GOLD).filter((k) => GOLD[k as keyof Mood] instanceof THREE.Color) as (keyof Mood)[];

function clone(m: Mood): Mood {
  const o = { ...m, dir: m.dir.clone() } as unknown as Record<string, unknown>;
  for (const k of COLORS) o[k] = (m[k] as THREE.Color).clone();
  return o as unknown as Mood;
}

export interface DayRig {
  sky: Sky;
  look: Look;
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  rim: THREE.DirectionalLight;
}

/**
 * Tageszeit und Wetter. Zu jeder Welle zieht die nächste Stimmung auf; geht
 * dabei die Sonne unter, sinkt erst ihr Licht auf null, dann steigt der Mond.
 */
export class DayCycle {
  /** Richtung, aus der das Licht fällt (nie flacher, als Schatten vertragen) */
  readonly lightDir = new THREE.Vector3();
  /** Donner: Verzögerung in Sekunden, Stärke 0..1 */
  onThunder: ((delay: number, strength: number) => void) | null = null;
  /** Himmel hat sich spürbar verändert (Spiegelungen neu aufnehmen) */
  onSky: (() => void) | null = null;

  private now = clone(GOLD);
  private from = clone(GOLD);
  private to = GOLD;
  private k = 1;
  private dur = 1;
  private captured = 1;
  private dir = new THREE.Vector3();
  private time = 0;
  private menu = -1;
  private menuT = 0;
  private boltT = 3;
  private bolt = 9;
  private boltPower = 0;
  private flashColor = new THREE.Color(0xc4d4ff);

  constructor(private rig: DayRig) {
    this.apply(1);
  }

  get rain(): number {
    return this.now.rain;
  }

  get flies(): number {
    return this.now.flies;
  }

  get fog(): THREE.Color {
    return this.now.fog;
  }

  /** Umgebungslicht für unbeleuchtete Kleinteile (Blätter, Tropfen) */
  readonly ambient = new THREE.Color();

  get name(): string {
    return this.to.name;
  }

  /** Name der Stimmung, die zu einer Welle gehört. */
  static nameOf(wave: number): string {
    return CYCLE[(Math.max(1, wave) - 1) % CYCLE.length].name;
  }

  setWave(wave: number, seconds = 14): void {
    this.menu = -1;
    this.go(CYCLE[(Math.max(1, wave) - 1) % CYCLE.length], seconds);
  }

  /** Zeitraffer hinter dem Hauptmenü */
  startMenu(): void {
    if (this.menu >= 0) return;
    this.menu = 0;
    this.menuT = 26;
    this.go(MENU[0], 2.5);
  }

  /** Für Tests und die Konsole */
  jump(i: number): void {
    this.menu = -1;
    this.go(CYCLE[((i % CYCLE.length) + CYCLE.length) % CYCLE.length], 0);
  }

  private go(m: Mood, seconds: number): void {
    if (m === this.to && this.k >= 1) return;
    this.from = clone(this.now);
    this.from.dir.copy(this.dir);
    this.to = m;
    this.k = 0;
    this.captured = 0;
    this.dur = Math.max(0.001, seconds);
    if (seconds <= 0) {
      this.k = 1;
      this.apply(1);
      this.onSky?.();
    }
  }

  update(dt: number): void {
    this.time += dt;
    if (this.menu >= 0) {
      this.menuT -= dt;
      if (this.menuT <= 0) {
        this.menuT = 34;
        this.menu = (this.menu + 1) % MENU.length;
        this.go(MENU[this.menu], 16);
      }
    }
    if (this.k < 1 && dt > 0) {
      this.k = Math.min(1, this.k + dt / this.dur);
      this.apply(this.k);
      if (this.k - this.captured > 0.24 || this.k === 1) {
        this.captured = this.k;
        this.onSky?.();
      }
    }
    this.lightning(dt);
    this.rig.sky.uniforms.uTime.value = this.time;
  }

  private apply(k: number): void {
    const { from, to, now } = this;
    const e = k * k * (3 - 2 * k);
    for (const n of NUMBERS) (now as unknown as Record<string, number>)[n] = (from[n] as number) + ((to[n] as number) - (from[n] as number)) * e;
    for (const n of COLORS) (now[n] as THREE.Color).lerpColors(from[n] as THREE.Color, to[n] as THREE.Color, e);

    // Wechselt die Lichtquelle, geht die alte unter und die neue auf
    const swap = k < 1 && (Math.abs(from.moon - to.moon) > 0.5 || from.dir.angleTo(to.dir) > 0.75);
    let shine = 1;
    if (swap) {
      const first = k < 0.5;
      this.dir.copy(first ? from.dir : to.dir);
      const sink = first ? smoothstep(0.05, 0.5, k) : 1 - smoothstep(0.5, 0.95, k);
      this.dir.y -= sink * (this.dir.y + 0.12);
      shine = first ? 1 - smoothstep(0.12, 0.46, k) : smoothstep(0.54, 0.9, k);
      now.moon = first ? Math.round(from.moon) : to.moon;
      now.disc.copy(first ? from.disc : to.disc);
      now.light.copy(first ? from.light : to.light);
    } else {
      this.dir.lerpVectors(from.dir, to.dir, e);
      now.moon = Math.round(to.moon);
    }
    this.dir.normalize();
    this.lightDir.copy(this.dir);
    this.lightDir.y = Math.max(this.lightDir.y, 0.27);
    this.lightDir.normalize();

    const { rig } = this;
    rig.sky.set(now, this.dir);
    rig.sky.uniforms.uBow.value = now.rainbow;
    rig.sun.color.copy(now.light);
    rig.sun.intensity = now.power * shine;
    rig.hemi.color.copy(now.hemiSky);
    rig.hemi.groundColor.copy(now.hemiGround);
    rig.hemi.intensity = now.hemi * (1 + (1 - shine) * 0.25);
    rig.rim.color.copy(now.rim);
    rig.rim.intensity = now.rimPower;
    rig.rim.position.set(-this.dir.x, 0.5, -this.dir.z);
    const fog = rig.scene.fog as THREE.FogExp2;
    fog.color.copy(now.fog);
    fog.density = now.density;
    (rig.scene.background as THREE.Color).copy(now.fog);
    setFog(this.dir, now.fogSun, now.mist, now.mistFall, 0.6 * shine);
    const l = rig.look;
    l.sunDir.copy(this.dir);
    l.shaft.copy(now.shaft);
    l.shaftPower = now.shaftPower * shine;
    l.shaftFall = now.shaftFall;
    l.rays.copy(now.rays);
    l.raysPower = now.raysPower * shine;
    l.exposure = now.exposure;
    l.saturation = now.saturation;
    l.contrast = now.contrast;
    l.aoTint.copy(now.ao);
    sunDirection.value.copy(this.dir);
    sunTint.value.copy(now.trans).multiplyScalar(shine);
    this.ambient.copy(now.hemiSky).multiplyScalar(now.hemi * 0.42).lerp(now.light, 0.35).multiplyScalar(1.1);
  }

  /** Blitze: kurzes Flackern hinter den Bergen, das die ganze Heide erhellt. */
  private lightning(dt: number): void {
    const u = this.rig.sky.uniforms.uBolt.value as THREE.Vector4;
    const storm = this.now.storm;
    if (storm > 0.35 && dt > 0) {
      this.boltT -= dt;
      if (this.boltT <= 0) {
        this.boltT = 3.5 + Math.random() * 7;
        this.bolt = 0;
        this.boltPower = 0.55 + Math.random() * 0.45;
        const near = Math.random() < 0.6;
        // Richtung meist in Blickrichtung der Arena, damit man sie sieht
        u.set(Math.random() * Math.PI * 2, 0, Math.random() * 40, near ? 1 : 0);
        this.onThunder?.(near ? 0.35 + Math.random() * 0.5 : 1.4 + Math.random() * 1.6, near ? this.boltPower : this.boltPower * 0.5);
      }
    }
    this.bolt += dt;
    const t = this.bolt;
    const f = t > 0.75 ? 0 : (Math.exp(-t * 16) + 0.75 * Math.exp(-Math.max(0, t - 0.13) * 13) * (t > 0.13 ? 1 : 0) + 0.45 * Math.exp(-Math.max(0, t - 0.3) * 9) * (t > 0.3 ? 1 : 0)) * this.boltPower;
    u.y = f;
    if (f > 0.002 || this.lit) {
      const { sun, hemi } = this.rig;
      sun.color.copy(this.now.light).lerp(this.flashColor, Math.min(1, f));
      sun.intensity = this.now.power + f * 3.2;
      hemi.intensity = this.now.hemi + f * 0.9;
      this.lit = f > 0.002;
    }
  }

  private lit = false;
}
