import * as THREE from 'three';
import { Cape } from './cape';
import type { Effects } from './effects';
import type { HeroId } from './heroes';
import { clamp, damp, lerp, TAU } from './math';
import { box, cone, cyl, deform, ell, folds, inside, Kit, lathe, limb, makeCharMaterial, rock, sphere, torus, tube, type Surf, type V3 } from './models';
import type { Pose } from './player';

/**
 * 3D-Modelle und Bewegungsstil der neuen Helden.
 *
 * Alle hängen am selben Gelenkgerüst wie der Stahlritter (player.ts), deshalb
 * funktionieren sämtliche Waffen, Kombos, Mutationen und Superattacken ohne
 * Sonderfälle. Jeder bringt eigene Teile, eigenen Stoff, eine eigene Haltung
 * und eigene Nebenanimationen mit.
 */

export interface HeroJoints {
  rig: THREE.Group;
  head: THREE.Group;
  armR: THREE.Group;
  foreR: THREE.Group;
  armL: THREE.Group;
  foreL: THREE.Group;
  legL: THREE.Group;
  shinL: THREE.Group;
  legR: THREE.Group;
  shinR: THREE.Group;
  bowPivot: THREE.Group;
  bowBack: THREE.Group;
}

export interface LookState {
  t: number;
  dt: number;
  /** 0..~1.3 relativ zum eigenen Lauftempo */
  speed: number;
  phase: number;
  showcasing: boolean;
  dashing: boolean;
  /** kein Angriff, kein Zielen, kein Aufladen: die eigene Haltung darf wirken */
  calm: boolean;
  /** Held-Ressource 0..1 (Glut, Schild …) */
  power: number;
  /** Ausnahmezustand: Kernschmelze, im eigenen Sternbild … */
  boost: boolean;
  /** Zähler: Sterne, Sprintladungen */
  charges: number;
  effects: Effects | null;
}

const PI = Math.PI;

/** Jeder Teil hängt in einer eigenen Gruppe am Gelenk, damit man ihn nur ein- und ausblenden muss. */
export abstract class HeroLook {
  readonly capes: Cape[] = [];
  /** Farbe des Randlichts */
  abstract readonly rim: number;
  /** Größe der ganzen Figur */
  readonly scale: number = 1;
  /** Schrittfrequenz (1 = Ritter) */
  readonly cadence: number = 1;
  /** Schulterbreite, Schulterhöhe, Beinabstand */
  readonly shoulder: number = 0.38;
  readonly shoulderY: number = 1.45;
  readonly hip: number = 0.135;
  readonly headY: number = 1.73;
  /** Sichtbare Fußtritte */
  readonly stomps: boolean = false;

  protected parts: THREE.Group[] = [];
  protected glow: THREE.MeshStandardMaterial;
  private own: THREE.Material[] = [];
  /** weich ein- und ausgeblendete eigene Haltung */
  protected calmK = 0;

  constructor(
    protected j: HeroJoints,
    protected body: THREE.MeshStandardMaterial,
    glowRim: number,
  ) {
    this.glow = makeCharMaterial(glowRim, 0.3, THREE.FrontSide, 0.3);
  }

  protected group(parent: THREE.Object3D, p?: V3): THREE.Group {
    const g = new THREE.Group();
    if (p) g.position.set(...p);
    parent.add(g);
    this.parts.push(g);
    return g;
  }

  protected add(parent: THREE.Object3D, kit: Kit, mat: THREE.Material = this.body): THREE.Mesh {
    const m = new THREE.Mesh(kit.build(), mat);
    m.castShadow = true;
    parent.add(m);
    return m;
  }

  protected keep<T extends THREE.Material>(m: T): T {
    this.own.push(m);
    return m;
  }

  /** Gliedmaßen: gleiche Form links und rechts (oder zwei verschiedene) */
  protected limbs(upperR: Kit, upperL: Kit, fore: () => Kit, thigh: () => Kit, shin: () => Kit): void {
    this.add(this.group(this.j.armR), upperR);
    this.add(this.group(this.j.armL), upperL);
    for (const f of [this.j.foreR, this.j.foreL]) this.add(this.group(f), fore());
    for (const l of [this.j.legL, this.j.legR]) this.add(this.group(l), thigh());
    for (const s of [this.j.shinL, this.j.shinR]) this.add(this.group(s), shin());
  }

  setVisible(v: boolean): void {
    for (const p of this.parts) p.visible = v;
    for (const c of this.capes) c.group.visible = v;
  }

  flash(k: number): void {
    this.glow.emissive.setRGB(0.9 * k, 0.1 * k, 0.1 * k);
    for (const c of this.capes) c.flash(k);
  }

  /** Eigene Grundhaltung – vor den Angriffsposen, damit diese daraus starten und dorthin zurückkehren. */
  base(pose: Pose, s: LookState): void {
    this.calmK = damp(this.calmK, s.calm ? 1 : 0, s.calm ? 8 : 30, s.dt);
    if (this.calmK > 0.01) this.stance(pose, s, this.calmK);
  }

  protected abstract stance(pose: Pose, s: LookState, k: number): void;
  /** Beine nach dem normalen Laufzyklus nachformen */
  legs(_s: LookState): void {}
  /** Pose im Hauptmenü und in der Heldenhalle */
  abstract showcase(pose: Pose, s: LookState): void;
  /** Nebenanimationen: Stoff, Leuchten, Schwebeteile */
  abstract update(s: LookState): void;
}

/** Pose sanft in Richtung eines Ziels ziehen */
function toward(pose: Pose, target: Partial<Pose>, k: number): void {
  for (const key of Object.keys(target) as (keyof Pose)[]) pose[key] = lerp(pose[key], target[key]!, k);
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ================================================================ Nachtschleicher
function scarfTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 384;
  return canvasTexture(w, h, (g) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2a1846');
    bg.addColorStop(0.6, '#4a2470');
    bg.addColorStop(1, '#a63a9c');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 2) {
      const s = Math.sin((x / w) * PI * 5);
      g.fillStyle = s > 0 ? `rgba(220,170,255,${s * 0.1})` : `rgba(8,0,20,${-s * 0.22})`;
      g.fillRect(x, 0, 2, h);
    }
    g.fillStyle = 'rgba(255,150,235,0.75)';
    g.fillRect(3, 0, 3, h);
    g.fillRect(w - 6, 0, 3, h);
    // zerfetztes Ende und Löcher
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.moveTo(0, h);
    const teeth = [0, 0.19, 0.3, 0.52, 0.66, 0.84, 1];
    const depth = [70, 12, 96, 26, 74, 8, 54];
    teeth.forEach((x, i) => g.lineTo(x * w, h - depth[i]));
    g.lineTo(w, h);
    g.closePath();
    g.fill();
    for (const [x, y, r] of [
      [18, 262, 5],
      [46, 212, 3],
      [38, 300, 7],
    ]) {
      g.beginPath();
      g.ellipse(x, y, r * 0.6, r * 1.6, 0.3, 0, TAU);
      g.fill();
    }
  });
}

class ShadowLook extends HeroLook {
  readonly rim = 0xc77dff;
  override readonly cadence = 1.12;
  override readonly shoulder = 0.34;
  override readonly shoulderY = 1.43;
  override readonly hip = 0.12;
  override readonly headY = 1.71;

  private flaps: { g: THREE.Group; side: number; front: boolean }[] = [];

  constructor(j: HeroJoints, body: THREE.MeshStandardMaterial) {
    super(j, body, 0xff6ad5);
    const cloth: Surf = { c: 0x3b2563, r: 0.86, v: 0.14 };
    const clothD: Surf = { c: 0x1d1233, r: 0.92, v: 0.1 };
    const leather: Surf = { c: 0x34293f, r: 0.6, m: 0.15, v: 0.14 };
    const leatherD: Surf = { c: 0x1b1622, r: 0.7, m: 0.1 };
    const silver: Surf = { c: 0xb9c4da, r: 0.2, m: 0.94, v: 0.04 };
    const steelD: Surf = { c: 0x49516a, r: 0.32, m: 0.88, v: 0.05 };
    const voidS: Surf = { c: 0x06040a, r: 0.85, v: 0 };
    const violet: Surf = { c: 0xd27bff, r: 0.25, e: 1.5, v: 0 };
    const eye: Surf = { c: 0xffa6f4, r: 0.2, e: 2.2, v: 0 };
    const skin: Surf = { c: 0x8c6a62, r: 0.7, v: 0.06 };

    // ---- Rumpf: enge Lederweste, gekreuzte Gurte, Schal um den Hals
    const torso = lathe([[0, 0.95], [0.155, 0.95], [0.15, 1.05], [0.175, 1.16], [0.222, 1.3], [0.232, 1.4], [0.198, 1.49], [0.11, 1.555], [0, 1.56]], 22);
    const vest = lathe([[0.19, 1.14], [0.232, 1.24], [0.244, 1.38], [0.212, 1.485]], 22);
    const body_ = new Kit()
      .add(torso, clothD, { s: [1, 1, 0.66] })
      .add(vest, leather, { s: [1, 1, 0.7] })
      .add(box(0.05, 0.5, 0.026, 0.01), leatherD, { p: [0, 1.29, 0.164], r: [0.12, 0, 0.6] })
      .add(box(0.05, 0.5, 0.026, 0.01), leatherD, { p: [0, 1.29, 0.158], r: [0.12, 0, -0.6] })
      .add(box(0.05, 0.5, 0.026, 0.01), leatherD, { p: [0, 1.3, -0.156], r: [-0.12, 0, 0.6] })
      .add(new THREE.OctahedronGeometry(0.038), violet, { p: [0, 1.3, 0.186], s: [0.75, 1.25, 0.4] })
      .add(torus(0.048, 0.01, 6, 4), silver, { p: [0, 1.3, 0.178], s: [0.85, 1.35, 1] })
      // breiter Stoffgürtel mit Taschen und Schnalle
      .add(cyl(0.166, 0.172, 0.11, 22, true), cloth, { p: [0, 1.0, 0], s: [1, 1, 0.74] })
      .add(torus(0.17, 0.014, 5, 24), leatherD, { p: [0, 1.0, 0], r: [PI / 2, 0, 0], s: [1, 0.75, 1] })
      .add(box(0.062, 0.05, 0.03, 0.01), silver, { p: [0, 1.0, 0.132] })
      .addMirrored(() => box(0.06, 0.082, 0.05, 0.014), leather, { p: [0.165, 0.97, 0.05], r: [0, 0.4, -0.08] })
      .add(box(0.11, 0.055, 0.05, 0.016), leather, { p: [-0.07, 0.985, -0.13] })
      // Hüfte unter den Schößen
      .add(ell(0.15, 0.1, 0.11, 16, 10), clothD, { p: [0, 0.9, 0] })
      // Halstuch in dicken Falten
      .add(torus(0.115, 0.05, 8, 22), cloth, { p: [0, 1.555, 0.005], r: [PI / 2 + 0.22, 0, 0], s: [1.08, 1, 1] })
      .add(torus(0.1, 0.042, 8, 22), clothD, { p: [0, 1.6, -0.005], r: [PI / 2 + 0.1, 0, 0] })
      .add(cone(0.075, 0.17, 4), cloth, { p: [0, 1.48, 0.135], r: [PI + 0.3, PI / 4, 0], s: [1.2, 1, 0.45] });
    this.add(this.group(j.rig), body_);

    // ---- Rockschöße: vier Bahnen, die mit den Beinen schwingen
    for (const [side, front] of [
      [1, true],
      [-1, true],
      [1, false],
      [-1, false],
    ] as const) {
      const g = this.group(j.rig, [side * 0.09, 0.98, front ? 0.105 : -0.11]);
      const len = front ? 0.34 : 0.46;
      const shape = deform(box(0.15, len, 0.022, 0.008), (v) => {
        const k = (len / 2 - v.y) / len; // 0 oben, 1 unten
        v.x *= 0.85 + k * 0.35;
        v.x += side * k * 0.035;
        if (k > 0.8) v.y += (v.x * side + 0.07) * 0.7;
      });
      const kit = new Kit()
        .add(shape, front ? leather : cloth, { p: [0, -len / 2, 0] })
        .add(box(0.012, len * 0.92, 0.03, 0.004), violet, { p: [side * 0.077, -len * 0.5, 0], r: [0, 0, side * 0.085] });
      this.add(g, kit);
      this.flaps.push({ g, side, front });
    }

    // ---- Kopf: offene Kapuze mit Zipfel, Halbmaske, Sichelaugen
    const shapeHood = (v: THREE.Vector3) => {
      const back = clamp(-v.z / 0.19, 0, 1);
      const top = clamp((v.y + 0.02) / 0.19, 0, 1);
      v.z -= back * back * top * 0.14;
      v.y += back * back * top * 0.035;
      v.y *= 1.08;
      // Stirnkante zieht sich spitz nach vorn
      const brim = clamp((v.z - 0.05) / 0.13, 0, 1) * clamp((v.y - 0.06) / 0.12, 0, 1);
      v.z += brim * 0.03 * (1 - clamp(Math.abs(v.x) / 0.1, 0, 1));
      v.x *= 0.97;
    };
    const hoodShape = () => deform(new THREE.SphereGeometry(0.19, 30, 20, PI / 2 + 0.82, TAU - 1.64, 0, PI * 0.82), shapeHood);
    // Saum genau entlang der Kapuzenöffnung
    const rimEdge = (side: number) =>
      tube(
        [0.06, 0.2, 0.34, 0.48, 0.62, 0.74, 0.82].map((k): V3 => {
          const theta = PI * k;
          const v = new THREE.Vector3(Math.sin(0.82) * 0.19 * Math.sin(theta) * side, 0.19 * Math.cos(theta), Math.cos(0.82) * 0.19 * Math.sin(theta));
          shapeHood(v);
          return [v.x, v.y, v.z];
        }),
        0.012,
        0.009,
        6,
        20,
      );
    const head = new Kit()
      .add(cyl(0.064, 0.078, 0.14, 12), skin, { p: [0, -0.12, -0.01] })
      .add(ell(0.122, 0.14, 0.132, 18, 14), voidS, { p: [0, 0.025, -0.005] })
      // sichtbarer Nasenrücken im Schatten
      .add(ell(0.075, 0.04, 0.04, 12, 8), skin, { p: [0, 0.052, 0.095] })
      .add(hoodShape(), cloth, { p: [0, 0.048, -0.012] })
      .add(inside(hoodShape()), clothD, { p: [0, 0.048, -0.012], s: 0.955 })
      .add(rimEdge(1), leather, { p: [0, 0.048, -0.012] })
      .add(rimEdge(-1), leather, { p: [0, 0.048, -0.012] })
      // Maske über Mund und Nase
      .add(deform(ell(0.11, 0.082, 0.09, 18, 12), (v) => { if (v.y > 0.02) v.y = 0.02 + (v.y - 0.02) * 0.35; v.z *= 1 + 0.25 * clamp(1 - Math.abs(v.x) / 0.04, 0, 1); }), leatherD, { p: [0, -0.02, 0.06] })
      .add(box(0.012, 0.07, 0.02, 0.005), steelD, { p: [0, -0.04, 0.158], r: [0.25, 0, 0] })
      .addMirrored(() => box(0.05, 0.008, 0.012, 0.003), steelD, { p: [0.048, -0.04, 0.138], r: [0, 0.42, 0.16] })
      .add(box(0.046, 0.015, 0.014, 0.006), eye, { p: [0.043, 0.047, 0.137], r: [0, 0.2, 0.3] })
      .add(box(0.046, 0.015, 0.014, 0.006), eye, { p: [-0.043, 0.047, 0.137], r: [0, -0.2, -0.3] });
    this.add(this.group(j.head), head);

    // ---- Arme: links drei Klingenfedern als Schulterschutz, rechts nur Riemen
    const upperL = new Kit()
      .add(limb(0.056, 0.044, 0.29), clothD)
      .add(ell(0.1, 0.07, 0.11, 16, 10), leather, { p: [-0.012, 0.035, 0] });
    for (let i = 0; i < 3; i++) {
      upperL
        .add(cone(0.055, 0.2 - i * 0.03, 4), steelD, { p: [-0.085 - i * 0.012, 0.09 - i * 0.068, 0], r: [0, 0, 1.25 + i * 0.28], s: [0.4, 1, 1.5] })
        .add(box(0.012, 0.11 - i * 0.016, 0.014, 0.004), violet, { p: [-0.1 - i * 0.012, 0.096 - i * 0.068, 0.04], r: [0, 0, 1.25 + i * 0.28] });
    }
    const upperR = new Kit()
      .add(limb(0.056, 0.044, 0.29), clothD)
      .add(ell(0.078, 0.064, 0.086, 14, 10), leather, { p: [0.005, 0.02, 0] })
      .add(torus(0.064, 0.011, 5, 16), leatherD, { p: [0, -0.08, 0], r: [PI / 2, 0, 0] })
      .add(torus(0.058, 0.009, 5, 16), silver, { p: [0, -0.2, 0], r: [PI / 2, 0, 0] });
    const fore = () =>
      new Kit()
        .add(limb(0.043, 0.035, 0.27), clothD)
        .add(cyl(0.054, 0.04, 0.2, 10), leather, { p: [0, -0.12, 0] })
        .add(box(0.018, 0.19, 0.062, 0.006), steelD, { p: [0, -0.115, -0.048], r: [-0.07, 0, 0] })
        .add(cone(0.018, 0.09, 4), silver, { p: [0, -0.01, -0.062], r: [-0.5, 0, 0] })
        .add(torus(0.049, 0.008, 5, 14), silver, { p: [0, -0.035, 0], r: [PI / 2, 0, 0] })
        .add(torus(0.041, 0.008, 5, 14), violet, { p: [0, -0.205, 0], r: [PI / 2, 0, 0] })
        .add(ell(0.045, 0.056, 0.05), leatherD, { p: [0, -0.285, 0.005] })
        .add(ell(0.02, 0.033, 0.022), leatherD, { p: [0, -0.275, 0.048], r: [0.6, 0, 0] });
    const thigh = () =>
      new Kit()
        .add(limb(0.082, 0.058, 0.42), clothD)
        .add(torus(0.078, 0.012, 5, 16), leather, { p: [0, -0.12, 0], r: [PI / 2, 0, 0] })
        .add(torus(0.07, 0.01, 5, 16), leather, { p: [0, -0.22, 0], r: [PI / 2, 0, 0] })
        .add(box(0.05, 0.11, 0.022, 0.006), leatherD, { p: [0, -0.17, 0.078] });
    const shin = () =>
      new Kit()
        .add(limb(0.056, 0.042, 0.37), clothD)
        .add(cyl(0.062, 0.046, 0.29, 12), leather, { p: [0, -0.22, 0] })
        .add(cone(0.052, 0.13, 4), steelD, { p: [0, 0.015, 0.055], r: [0.25, PI / 4, 0], s: [1, 1, 0.5] })
        .add(torus(0.064, 0.012, 5, 14), leatherD, { p: [0, -0.085, 0], r: [PI / 2, 0, 0] })
        .add(torus(0.054, 0.008, 5, 14), silver, { p: [0, -0.3, 0], r: [PI / 2, 0, 0] })
        .add(box(0.082, 0.07, 0.17, 0.03), leatherD, { p: [0, -0.39, 0.035] })
        .add(cone(0.038, 0.12, 8), leatherD, { p: [0, -0.403, 0.165], r: [PI / 2, 0, 0] })
        .add(box(0.086, 0.022, 0.24, 0.008), voidS, { p: [0, -0.428, 0.05] });
    this.limbs(upperR, upperL, fore, thigh, shin);

    // ---- Zwei zerfetzte Schals, die nachwehen
    for (const [offset, length] of [
      [-0.115, 1.22],
      [0.095, 0.9],
    ]) {
      this.capes.push(new Cape({ length, top: 0.062, flare: 0.035, offset, texture: scarfTexture, inner: 0x9a86b8, rim: 0xc77dff, torn: true }));
    }
  }

  protected stance(p: Pose, s: LookState, k: number): void {
    const run = clamp(s.speed * 1.4 - 0.15, 0, 1);
    const sw = Math.sin(s.phase);
    const br = Math.sin(s.t * 2.6);
    // lauernd: tief, Klingen rücklings in den Fäusten
    toward(p, { ax: -0.32 + br * 0.03, az: 0.36, f: -1.05, wx: -PI / 2 + 0.55, lax: -0.32 - br * 0.03, laz: -0.36, lf: -1.05, lwx: -PI / 2 + 0.55, lean: 0.14, hop: -0.07 + br * 0.008 }, k * (1 - run));
    // Sprint: weit vorgebeugt, Arme wie Schwingen nach hinten
    toward(p, { ax: 0.95 + sw * 0.1, ay: 0, az: 0.42, f: -0.25, wx: -PI / 2 + 0.2, lax: 0.95 - sw * 0.1, laz: -0.42, lf: -0.25, lwx: -PI / 2 + 0.2, lean: 0.34, hop: -0.08 }, k * run);
  }

  override legs(s: LookState): void {
    if (s.speed > 0.2 || s.dashing || !s.calm) return;
    const k = this.calmK;
    this.j.legL.rotation.x = lerp(this.j.legL.rotation.x, -0.42, k);
    this.j.legR.rotation.x = lerp(this.j.legR.rotation.x, 0.24, k);
    this.j.shinL.rotation.x = lerp(this.j.shinL.rotation.x, 0.62, k);
    this.j.shinR.rotation.x = lerp(this.j.shinR.rotation.x, 0.4, k);
  }

  showcase(p: Pose, s: LookState): void {
    const br = Math.sin(s.t * 2.4);
    Object.assign(p, { ax: -0.62 + br * 0.03, ay: 0.3, az: 0.34, f: -1.05, wx: PI / 2 + 0.55, wz: 0, lax: 0.25, lay: 0, laz: -0.55 - br * 0.02, lf: -0.65, lwx: -PI / 2 + 0.4, twist: -0.18, lean: 0.1, hop: -0.07 });
    this.j.legL.rotation.x = -0.34;
    this.j.legR.rotation.x = 0.28;
    this.j.shinL.rotation.x = 0.5;
    this.j.shinR.rotation.x = 0.22;
  }

  update(s: LookState): void {
    const run = clamp(s.speed, 0, 1.3);
    for (const f of this.flaps) {
      const leg = (f.side > 0 ? this.j.legR : this.j.legL).rotation.x;
      const air = (s.dashing ? 0.8 : run * 0.35) + Math.sin(s.t * 8 + f.side * 1.7) * 0.07 * run;
      const x = f.front ? Math.min(-0.12, leg * 0.9) - air * 0.25 : Math.max(0.14, leg * 0.9) + air;
      f.g.rotation.x = damp(f.g.rotation.x, x, 18, s.dt);
      f.g.rotation.z = f.side * 0.1;
    }
    // die Male-Farbe pulsiert stärker, je voller die Sprintladungen sind
    this.glow.color.setScalar(0.85 + s.charges * 0.08 + Math.sin(s.t * 5) * 0.08);
  }
}

// ================================================================ Glutkoloss
/** Zackiger, glühender Riss entlang der Punkte */
function crack(kit: Kit, surf: Surf, pts: V3[], r = 0.01, seed = 0): void {
  const out: V3[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    out.push(a);
    const j = Math.sin((seed + i) * 91.7) * 0.022;
    out.push([(a[0] + b[0]) / 2 + j, (a[1] + b[1]) / 2 - j, (a[2] + b[2]) / 2]);
  }
  out.push(pts[pts.length - 1]);
  for (let i = 0; i < out.length - 1; i++) kit.add(tube([out[i], out[i + 1]], r * (1 - (i / out.length) * 0.6), r * (1 - ((i + 1) / out.length) * 0.6), 5, 1), surf);
}

class ColossusLook extends HeroLook {
  readonly rim = 0xff8a3c;
  override readonly scale = 1.17;
  override readonly cadence = 0.74;
  override readonly shoulder = 0.47;
  override readonly shoulderY = 1.47;
  override readonly hip = 0.165;
  override readonly headY = 1.7;
  override readonly stomps = true;

  private core: THREE.Mesh;
  private stones: THREE.Group;
  private apron: THREE.Group;
  private smokeT = 0;
  private heat = 0;

  constructor(j: HeroJoints, body: THREE.MeshStandardMaterial) {
    super(j, body, 0xffb050);
    const basalt: Surf = { c: 0x4a434a, r: 0.62, m: 0.35, v: 0.28 };
    const basaltD: Surf = { c: 0x2a252b, r: 0.66, m: 0.35, v: 0.2 };
    const iron: Surf = { c: 0x3c3a42, r: 0.4, m: 0.82, v: 0.08 };
    const bronze: Surf = { c: 0xb07a40, r: 0.32, m: 0.9, v: 0.07 };
    const leather: Surf = { c: 0x5a3420, r: 0.75, v: 0.18 };
    const lava: Surf = { c: 0xff5a0a, r: 0.3, e: 1.5, v: 0.18 };
    const hot: Surf = { c: 0xff9a24, r: 0.2, e: 1.35, v: 0.06 };

    // ---- Rumpf: Felsplatten um einen offenen Hochofen
    const trunk = lathe([[0, 0.86], [0.2, 0.88], [0.215, 1.02], [0.29, 1.2], [0.36, 1.4], [0.33, 1.54], [0.22, 1.64], [0, 1.65]], 9);
    const rocks = new Kit()
      .add(trunk, basaltD, { s: [1, 1, 0.74] })
      .addMirrored(() => rock(0.19, 4, 0.2), basalt, { p: [0.155, 1.45, 0.1], r: [0.2, 0.3, -0.35], s: [1.05, 0.72, 0.8] })
      .addMirrored(() => rock(0.13, 9, 0.24), basalt, { p: [0.23, 1.2, 0.07], r: [0, 0.5, 0.2], s: [0.8, 1.05, 0.85] })
      .addMirrored(() => rock(0.17, 2, 0.24), basalt, { p: [0.17, 1.47, -0.14], r: [0.3, 0, 0.4], s: [1, 0.85, 0.85] })
      .add(rock(0.24, 7, 0.22), basalt, { p: [0, 1.4, -0.19], s: [1.15, 0.9, 0.75] })
      // Hüfte und Gürtel
      .add(rock(0.17, 11, 0.14), basaltD, { p: [0, 0.89, 0], s: [1.25, 0.75, 0.95] })
      .add(torus(0.225, 0.048, 6, 22), leather, { p: [0, 0.99, 0], r: [PI / 2, 0, 0], s: [1, 0.8, 1] })
      .add(cyl(0.082, 0.082, 0.05, 8), bronze, { p: [0, 0.99, 0.222], r: [PI / 2, 0, 0] })
      .add(cyl(0.042, 0.042, 0.07, 8), iron, { p: [0, 0.99, 0.226], r: [PI / 2, 0, 0] })
      // Ofentür: Bronzerahmen und Gitter
      .add(torus(0.128, 0.032, 6, 8), bronze, { p: [0, 1.24, 0.228], r: [-0.14, 0, PI / 8] })
      .add(box(0.022, 0.23, 0.028, 0.006), iron, { p: [0, 1.24, 0.268], r: [-0.14, 0, 0] })
      .addMirrored(() => box(0.022, 0.19, 0.028, 0.006), iron, { p: [0.062, 1.24, 0.262], r: [-0.14, 0, 0] })
      .add(torus(0.185, 0.05, 6, 20), iron, { p: [0, 1.6, -0.005], r: [PI / 2 + 0.12, 0, 0], s: [1.05, 0.9, 1] })
      // drei Schlote auf dem Rücken
      .add(cyl(0.065, 0.085, 0.38, 9), iron, { p: [0, 1.66, -0.3], r: [-0.42, 0, 0] })
      .add(torus(0.072, 0.018, 5, 12), bronze, { p: [0, 1.82, -0.373], r: [PI / 2 - 0.42, 0, 0] })
      .addMirrored(() => cyl(0.048, 0.065, 0.3, 9), iron, { p: [0.19, 1.6, -0.25], r: [-0.35, 0, -0.42] })
      .addMirrored(() => torus(0.054, 0.015, 5, 12), bronze, { p: [0.245, 1.72, -0.3], r: [PI / 2 - 0.35, 0.42, 0] });
    this.add(this.group(j.rig), rocks);

    const cracks = new Kit()
      .add(cyl(0.11, 0.11, 0.03, 8), lava, { p: [0, 1.24, 0.212], r: [PI / 2 - 0.14, PI / 8, 0] })
      .add(cyl(0.055, 0.055, 0.02, 10), hot, { p: [0, 1.82, -0.373], r: [-0.42, 0, 0] })
      .addMirrored(() => cyl(0.04, 0.04, 0.02, 10), hot, { p: [0.248, 1.73, -0.303], r: [-0.35, 0, -0.42] });
    for (const s of [1, -1]) {
      crack(cracks, lava, [[s * 0.11, 1.33, 0.245], [s * 0.17, 1.41, 0.255], [s * 0.26, 1.43, 0.215]], 0.013, s);
      crack(cracks, lava, [[s * 0.12, 1.19, 0.235], [s * 0.2, 1.12, 0.21], [s * 0.21, 1.03, 0.16]], 0.011, s * 3);
      crack(cracks, lava, [[s * 0.05, 1.37, 0.25], [s * 0.015, 1.47, 0.245], [s * 0.06, 1.57, 0.2]], 0.01, s * 5);
      crack(cracks, lava, [[s * 0.04, 1.5, -0.37], [s * 0.14, 1.38, -0.36], [s * 0.1, 1.24, -0.31]], 0.014, s * 7);
    }
    this.add(this.group(j.rig), cracks, this.glow);

    // glühendes Herz hinter dem Gitter
    this.core = this.add(this.group(j.rig, [0, 1.24, 0.215]), new Kit().add(new THREE.IcosahedronGeometry(0.072, 1), hot), this.glow);
    this.core.castShadow = false;

    // ---- Schmiedeschürze, schwingt beim Laufen
    this.apron = this.group(j.rig, [0, 0.96, 0.2]);
    const apron = new Kit()
      .add(deform(box(0.24, 0.42, 0.03, 0.012), (v) => { v.x *= 1 + clamp(-v.y / 0.21, 0, 1) * 0.18; }), leather, { p: [0, -0.21, 0] })
      .add(box(0.3, 0.035, 0.044, 0.012), bronze, { p: [0, -0.41, 0] })
      .addMirrored(() => sphere(0.017, 8, 6), bronze, { p: [0.085, -0.04, 0.022] })
      // eingebrannter Amboss
      .add(box(0.12, 0.034, 0.012, 0.004), iron, { p: [0, -0.16, 0.02] })
      .add(box(0.042, 0.055, 0.012, 0.004), iron, { p: [0, -0.2, 0.02] })
      .add(box(0.09, 0.028, 0.012, 0.004), iron, { p: [0, -0.238, 0.02] })
      .add(cone(0.017, 0.055, 4), iron, { p: [-0.082, -0.16, 0.02], r: [0, 0, PI / 2] });
    this.add(this.apron, apron);

    // ---- Kopf: tief sitzender Ofenhelm mit Stierhörnern
    const horn = (s: number) =>
      tube(
        [
          [s * 0.12, 0.08, 0.01],
          [s * 0.245, 0.105, 0.0],
          [s * 0.3, 0.2, 0.05],
          [s * 0.265, 0.3, 0.13],
        ],
        0.05,
        0.006,
        7,
        14,
      );
    const head = new Kit()
      .add(cyl(0.135, 0.168, 0.23, 8), iron, { p: [0, 0.035, 0], r: [0, PI / 8, 0] })
      .add(cyl(0.07, 0.14, 0.09, 8), basalt, { p: [0, 0.19, 0], r: [0, PI / 8, 0] })
      .add(box(0.29, 0.05, 0.075, 0.018), basaltD, { p: [0, 0.102, 0.125], r: [0.3, 0, 0] })
      .add(box(0.21, 0.09, 0.09, 0.024), basalt, { p: [0, -0.055, 0.105] })
      .add(box(0.04, 0.18, 0.05, 0.012), bronze, { p: [0, 0.13, 0.135], r: [-0.3, 0, 0] })
      .add(horn(1), bronze)
      .add(horn(-1), bronze)
      .addMirrored(() => torus(0.047, 0.016, 5, 10), iron, { p: [0.15, 0.087, 0.008], r: [0, PI / 2 - 0.2, 0] });
    for (let i = -2; i <= 2; i++) head.add(box(0.012, 0.055, 0.016, 0.004), bronze, { p: [i * 0.032, -0.06, 0.155] });
    this.add(this.group(j.head), head);
    const face = new Kit()
      .add(box(0.19, 0.04, 0.03, 0.01), hot, { p: [0, 0.048, 0.143] })
      .add(box(0.15, 0.052, 0.02, 0.006), lava, { p: [0, -0.06, 0.143] });
    this.add(this.group(j.head), face, this.glow);

    // ---- Arme: Felsblöcke als Schultern, Schmiedehämmer als Fäuste
    const upper = (s: number) =>
      new Kit()
        .add(limb(0.088, 0.072, 0.31), basaltD)
        .add(rock(0.19, 13 + s, 0.26), basalt, { p: [s * 0.04, 0.055, 0], s: [1.08, 0.86, 1.05] })
        .add(rock(0.085, 17 + s, 0.3), basalt, { p: [s * 0.12, 0.17, -0.02] })
        .add(cone(0.05, 0.17, 5), basaltD, { p: [s * 0.03, 0.22, -0.03], r: [-0.2, 0, -s * 0.2] })
        .add(torus(0.125, 0.022, 5, 18), bronze, { p: [s * 0.01, -0.06, 0], r: [PI / 2, s * 0.2, 0] });
    this.limbs(
      upper(1),
      upper(-1),
      () =>
        new Kit()
          .add(limb(0.072, 0.066, 0.27), basaltD)
          .add(cyl(0.11, 0.082, 0.21, 8), basalt, { p: [0, -0.14, 0] })
          .add(torus(0.108, 0.019, 5, 16), bronze, { p: [0, -0.045, 0], r: [PI / 2, 0, 0] })
          .add(torus(0.088, 0.016, 5, 16), iron, { p: [0, -0.235, 0], r: [PI / 2, 0, 0] })
          .add(rock(0.094, 23, 0.16), iron, { p: [0, -0.305, 0.01], s: [1.05, 0.95, 1.15] }),
      () =>
        new Kit()
          .add(limb(0.11, 0.09, 0.42), basaltD)
          .add(rock(0.1, 29, 0.22), basalt, { p: [0, -0.2, 0.035], s: [1.05, 1.5, 0.95] })
          .add(torus(0.098, 0.018, 5, 16), leather, { p: [0, -0.07, 0], r: [PI / 2, 0, 0] }),
      () =>
        new Kit()
          .add(limb(0.092, 0.08, 0.37), basaltD)
          .add(rock(0.085, 31, 0.2), basalt, { p: [0, 0.015, 0.07] })
          .add(cyl(0.105, 0.12, 0.27, 8), iron, { p: [0, -0.21, 0] })
          .add(torus(0.11, 0.017, 5, 16), bronze, { p: [0, -0.085, 0], r: [PI / 2, 0, 0] })
          .add(box(0.17, 0.1, 0.25, 0.04), basalt, { p: [0, -0.385, 0.055] })
          .add(box(0.18, 0.038, 0.29, 0.014), iron, { p: [0, -0.428, 0.065] }),
    );
    // Risse auch an Armen und Beinen
    for (const [joint, pts, r] of [
      [j.armR, [[0.17, 0.12, 0.13], [0.2, 0.05, 0.19], [0.13, -0.02, 0.17]], 0.012],
      [j.armL, [[-0.17, 0.12, 0.13], [-0.2, 0.05, 0.19], [-0.13, -0.02, 0.17]], 0.012],
      [j.foreR, [[0.02, -0.07, 0.108], [-0.02, -0.14, 0.104], [0.015, -0.21, 0.092]], 0.01],
      [j.foreL, [[-0.02, -0.07, 0.108], [0.02, -0.14, 0.104], [-0.015, -0.21, 0.092]], 0.01],
      [j.shinR, [[0.02, -0.13, 0.113], [-0.02, -0.2, 0.118], [0.01, -0.3, 0.12]], 0.008],
      [j.shinL, [[-0.02, -0.13, 0.113], [0.02, -0.2, 0.118], [-0.01, -0.3, 0.12]], 0.008],
    ] as [THREE.Object3D, V3[], number][]) {
      const k = new Kit();
      crack(k, lava, pts, r, pts[0][0] * 40);
      this.add(this.group(joint), k, this.glow);
    }

    // ---- schwebende Brocken (nur in der Kernschmelze)
    this.stones = this.group(j.rig, [0, 1.15, 0]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const st = new THREE.Group();
      st.position.set(Math.cos(a) * 0.72, (i % 3) * 0.24 - 0.2, Math.sin(a) * 0.72);
      this.add(st, new Kit().add(rock(0.075 + (i % 3) * 0.018, 40 + i, 0.3), basalt));
      const k = new Kit();
      crack(k, hot, [[-0.05, 0.03, 0.07], [0.01, 0, 0.095], [0.05, -0.045, 0.065]], 0.011, i);
      this.add(st, k, this.glow);
      this.stones.add(st);
    }
  }

  protected stance(p: Pose, s: LookState, k: number): void {
    const sw = Math.sin(s.phase);
    const run = clamp(s.speed, 0, 1);
    const br = Math.sin(s.t * 1.6);
    const two = p.lay > 0.4; // zweihändige Waffe: Griffhaltung nicht zerreißen
    toward(p, { lean: 0.1 + run * 0.12, hop: -0.045 + br * 0.012 + Math.abs(Math.cos(s.phase)) * 0.06 * run, twist: sw * 0.16 * run }, k);
    if (two) toward(p, { az: 0.34, laz: -0.3 }, k);
    else toward(p, { ax: -0.18 + sw * 0.34 * run, az: 0.4 + br * 0.015, f: -0.55, lax: -0.18 - sw * 0.34 * run, laz: -0.4 - br * 0.015, lf: -0.55 }, k);
  }

  override legs(s: LookState): void {
    if (s.dashing) return;
    this.j.legL.rotation.z = 0.075;
    this.j.legR.rotation.z = -0.075;
  }

  showcase(p: Pose, s: LookState): void {
    const br = Math.sin(s.t * 1.7);
    // Hammer lässig über der Schulter
    Object.assign(p, { ax: -0.5 + br * 0.02, ay: 0.05, az: 0.42, f: -1.95, wx: 1.5, wz: -0.2, lax: -0.22 - br * 0.02, lay: 0, laz: -0.52, lf: -0.72, twist: 0.04, lean: 0.06, hop: br * 0.012 });
    this.j.legL.rotation.x = -0.1;
    this.j.legR.rotation.x = 0.08;
    this.j.shinL.rotation.x = 0.12;
    this.j.shinR.rotation.x = 0.1;
    this.j.legL.rotation.z = 0.15;
    this.j.legR.rotation.z = -0.15;
  }

  update(s: LookState): void {
    this.heat = damp(this.heat, s.boost ? 1.25 : s.power, 6, s.dt);
    const h = this.heat;
    const beat = Math.sin(s.t * (3 + h * 9));
    this.glow.color.setScalar(0.42 + h * 0.85 + beat * (0.06 + h * 0.12));
    this.core.scale.setScalar(1 + h * 0.35 + beat * 0.08);
    this.core.rotation.y += s.dt * (0.8 + h * 6);
    this.apron.rotation.x = damp(this.apron.rotation.x, -0.1 - clamp(s.speed, 0, 1) * 0.3 - Math.abs(Math.sin(s.phase)) * 0.25 * Math.min(1, s.speed) - (s.dashing ? 0.5 : 0), 14, s.dt);
    this.stones.visible = s.boost;
    if (s.boost) {
      this.stones.rotation.y += s.dt * 2.4;
      this.stones.children.forEach((st, i) => {
        st.position.y = (i % 3) * 0.24 - 0.2 + Math.sin(s.t * 4 + i * 1.9) * 0.09;
        st.rotation.set(s.t * (1 + i * 0.2), s.t * 1.3, 0);
      });
    }
    // die Schlote qualmen, je heißer desto mehr
    const fx = s.effects;
    if (!fx) return;
    this.smokeT -= s.dt;
    if (this.smokeT <= 0 && h > 0.12) {
      this.smokeT = 0.34 - Math.min(1, h) * 0.26;
      const p = new THREE.Vector3(0, 1.86, -0.4).applyMatrix4(this.j.rig.matrixWorld);
      fx.smoke(p, 1, 0.06, h > 0.7 ? 0x4a2a1c : 0x2a2422, 0.3);
      if (h > 0.45) fx.embers(p, h > 0.9 ? 0xffd060 : 0xff7a22, 1 + Math.round(h * 2), 0.09, 1.6 + h);
    }
  }
}

// ================================================================ Sternenseherin
function starCloakTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 384;
  return canvasTexture(w, h, (g) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1b2a5c');
    bg.addColorStop(0.55, '#2c2474');
    bg.addColorStop(1, '#141a40');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 2) {
      const s = Math.sin((x / w) * PI * 6);
      g.fillStyle = s > 0 ? `rgba(150,200,255,${s * 0.07})` : `rgba(4,0,24,${-s * 0.18})`;
      g.fillRect(x, 0, 2, h);
    }
    // Sternenstaub
    for (let i = 0; i < 180; i++) {
      const x = (i * 97.13) % w;
      const y = (i * 57.77 + (i % 7) * 31) % h;
      g.fillStyle = `rgba(200,240,255,${0.25 + ((i * 13) % 10) / 16})`;
      g.fillRect(x, y, i % 11 === 0 ? 2.5 : 1.3, i % 11 === 0 ? 2.5 : 1.3);
    }
    // ein großes Sternbild
    const pts: [number, number][] = [
      [62, 108],
      [128, 66],
      [190, 120],
      [156, 196],
      [82, 188],
      [128, 130],
    ];
    g.strokeStyle = 'rgba(244,216,138,0.85)';
    g.lineWidth = 2.5;
    g.beginPath();
    for (const i of [0, 1, 2, 3, 4, 0, 5, 2]) g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
    g.fillStyle = '#eafcff';
    g.shadowColor = '#6ee8ff';
    g.shadowBlur = 14;
    for (const [x, y] of pts) {
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const r = i % 2 ? 3 : 11;
        g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
    }
    g.shadowBlur = 0;
    // goldener Saum mit Mondsicheln
    g.strokeStyle = '#d9b45c';
    g.lineWidth = 14;
    g.strokeRect(0, -20, w, h + 20);
    g.lineWidth = 3;
    g.strokeRect(16, -20, w - 32, h + 4);
    g.fillStyle = '#e9c873';
    for (let x = 34; x < w - 20; x += 47) {
      g.save();
      g.translate(x, h - 34);
      g.beginPath();
      g.arc(0, 0, 10, 0.3, PI * 2 - 0.9);
      g.arc(4, -3, 8, PI * 2 - 1.1, 0.5, true);
      g.fill();
      g.restore();
    }
  });
}

/** Nur ein Schimmer am Rand, damit die Figur darunter sichtbar bleibt. */
function shieldMaterial(color: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uGlow: { value: 0.3 } },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal;
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uGlow;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
        gl_FragColor = vec4(uColor * f * uGlow, 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

/** vierstrahliger Stern aus zwei gestreckten Oktaedern */
function starShape(kit: Kit, surf: Surf, r: number, p: V3 = [0, 0, 0], depth = 0.32): Kit {
  kit.add(new THREE.OctahedronGeometry(r), surf, { p, s: [0.26, 1, depth] });
  kit.add(new THREE.OctahedronGeometry(r * 0.72), surf, { p, s: [1, 0.26, depth] });
  return kit;
}

class SeerLook extends HeroLook {
  readonly rim = 0x8ff0ff;
  override readonly cadence = 0.9;
  override readonly shoulder = 0.33;
  override readonly shoulderY = 1.43;
  override readonly hip = 0.105;
  override readonly headY = 1.72;

  private halo: THREE.Group;
  private haloInner: THREE.Group;
  private orbits: THREE.Group;
  private shield: THREE.Mesh;
  private robe: THREE.Group;

  constructor(j: HeroJoints, body: THREE.MeshStandardMaterial) {
    super(j, body, 0x6ee8ff);
    const navy: Surf = { c: 0x26366e, r: 0.74, m: 0.08, v: 0.12 };
    const navyD: Surf = { c: 0x141c3e, r: 0.85, v: 0.1 };
    const violet: Surf = { c: 0x473288, r: 0.78, v: 0.14 };
    const ivory: Surf = { c: 0xe4ddef, r: 0.52, m: 0.14, v: 0.06 };
    const gold: Surf = { c: 0xe6bd62, r: 0.24, m: 0.93, v: 0.04 };
    const skin: Surf = { c: 0xb98d78, r: 0.62, v: 0.04 };
    const hair: Surf = { c: 0xcfd8ff, r: 0.4, m: 0.3, v: 0.12 };
    const star: Surf = { c: 0x7ff2ff, r: 0.2, e: 1.6, v: 0 };
    const starW: Surf = { c: 0xe6fdff, r: 0.12, e: 2.1, v: 0 };
    const lip: Surf = { c: 0x8a4a5a, r: 0.5, v: 0 };

    // ---- Rumpf
    const bodice = lathe([[0, 0.95], [0.138, 0.95], [0.128, 1.08], [0.15, 1.18], [0.198, 1.31], [0.208, 1.39], [0.175, 1.48], [0.09, 1.55], [0, 1.56]], 22);
    const collar = () =>
      deform(lathe([[0.115, 1.5], [0.165, 1.57], [0.235, 1.69], [0.25, 1.77]], 22, PI * 0.56, PI * 0.88), (v) => {
        v.y += Math.pow(Math.abs(v.x) / 0.25, 2) * 0.05;
        v.z -= 0.025;
      });
    const top = new Kit()
      .add(bodice, navy, { s: [1, 1, 0.68] })
      // Elfenbein-Brustteil als spitzes V
      .add(deform(lathe([[0.132, 1.02], [0.156, 1.18], [0.206, 1.33], [0.205, 1.42], [0.17, 1.48]], 14, -0.72, 1.44), (v) => { v.y += Math.abs(v.x) * 0.35 * clamp((1.2 - v.y) / 0.2, 0, 1); }), ivory, { s: [1.02, 1, 0.73] })
      .add(torus(0.105, 0.012, 5, 26, PI), gold, { p: [0, 1.53, 0.04], r: [1.95, 0, PI] })
      .add(torus(0.048, 0.012, 6, 18), gold, { p: [0, 1.37, 0.162] })
      .add(torus(0.146, 0.022, 6, 24), gold, { p: [0, 0.99, 0], r: [PI / 2, 0, 0], s: [1, 0.76, 1] })
      .add(box(0.05, 0.13, 0.024, 0.01), navyD, { p: [0.09, 0.93, 0.11], r: [-0.1, 0.5, 0] })
      .add(cyl(0.024, 0.024, 0.19, 8), ivory, { p: [-0.17, 0.93, 0.03], r: [0.3, 0, -0.2] })
      .add(torus(0.026, 0.007, 4, 10), gold, { p: [-0.152, 1.02, 0.06], r: [PI / 2 + 0.3, 0.2, 0] })
      .add(collar(), violet)
      .add(inside(collar()), navyD, { s: [0.985, 1, 0.985] })
      .add(tube([[-0.245, 1.81, -0.075], [-0.14, 1.77, -0.21], [0, 1.76, -0.255], [0.14, 1.77, -0.21], [0.245, 1.81, -0.075]], 0.011, 0.011, 6, 20), gold);
    starShape(top, starW, 0.055, [0, 1.37, 0.18]);
    this.add(this.group(j.rig), top);

    // ---- Robe: vorne offen, knöchellang, schwingt in sich
    this.robe = this.group(j.rig, [0, 0.99, 0]);
    const skirt = () =>
      folds(lathe([[0.42, -0.72], [0.355, -0.58], [0.265, -0.36], [0.19, -0.16], [0.142, 0.01]], 34, 0.5, TAU - 1.0), 11, 0.06, -0.72, -0.05);
    const robe = new Kit()
      .add(skirt(), navy, { s: [1, 1, 0.84] })
      .add(inside(skirt()), violet, { s: [0.975, 1, 0.82] })
      .add(folds(lathe([[0.43, -0.735], [0.423, -0.7]], 34, 0.5, TAU - 1.0), 11, 0.06, -0.74, -0.05), gold, { s: [1.004, 1, 0.845] })
      // goldene Kanten der Öffnung
      .addMirrored(() => tube([[0.07, 0, 0.102], [0.093, -0.16, 0.14], [0.128, -0.36, 0.193], [0.172, -0.58, 0.262], [0.203, -0.72, 0.31]], 0.012, 0.014, 5, 16), gold, {});
    this.add(this.robe, robe);
    // Stola vorn
    const stole = new Kit()
      .add(deform(box(0.1, 0.56, 0.02, 0.008), (v) => { v.x *= 1 + clamp(-v.y / 0.28, 0, 1) * 0.35; }), ivory, { p: [0, -0.28, 0.155], r: [-0.17, 0, 0] })
      .add(cone(0.075, 0.11, 4), gold, { p: [0, -0.6, 0.208], r: [PI - 0.17, PI / 4, 0], s: [1.2, 1, 0.2] })
      .add(box(0.012, 0.5, 0.008, 0.003), gold, { p: [0, -0.27, 0.17], r: [-0.17, 0, 0] });
    starShape(stole, star, 0.044, [0, -0.18, 0.166]);
    starShape(stole, star, 0.03, [0, -0.4, 0.205]);
    this.add(this.robe, stole);

    // ---- Kopf: Silberhaar, goldene Halbmaske, leuchtende Augen, Schleierkappe
    const cap = () =>
      deform(new THREE.SphereGeometry(0.152, 26, 18, PI / 2 + 0.95, TAU - 1.9, 0, PI * 0.72), (v) => {
        const back = clamp(-v.z / 0.15, 0, 1);
        v.y *= 1.06;
        if (v.y < 0) v.z -= back * 0.03 * (-v.y / 0.13);
      });
    const lock = (s: number) =>
      tube(
        [
          [s * 0.098, 0.09, 0.07],
          [s * 0.13, -0.02, 0.078],
          [s * 0.125, -0.15, 0.09],
          [s * 0.155, -0.28, 0.1],
          [s * 0.14, -0.37, 0.115],
        ],
        0.028,
        0.004,
        7,
        16,
      );
    const head = new Kit()
      .add(cyl(0.05, 0.062, 0.14, 12), skin, { p: [0, -0.12, -0.005] })
      .add(deform(ell(0.108, 0.135, 0.118, 22, 18), (v) => { if (v.y < -0.02) v.x *= 1 - clamp((-v.y - 0.02) / 0.115, 0, 1) * 0.42; }), skin, { p: [0, 0.028, 0.012] })
      .add(cap(), violet, { p: [0, 0.05, -0.008] })
      .add(inside(cap()), navyD, { p: [0, 0.05, -0.008], s: 0.95 })
      .add(ell(0.11, 0.06, 0.09, 18, 10), hair, { p: [0, 0.14, 0.02] })
      .add(lock(1), hair)
      .add(lock(-1), hair)
      .add(ell(0.11, 0.2, 0.07, 16, 12), hair, { p: [0, -0.1, -0.09], r: [0.22, 0, 0] })
      // Maske: Augenband mit Stirnspitze
      .add(deform(new THREE.SphereGeometry(0.128, 26, 6, PI / 2 - 0.85, 1.7, PI * 0.36, PI * 0.16), (v) => { v.y *= 1.1; v.y += Math.pow(Math.abs(v.x) / 0.1, 2) * 0.022; }), gold, { p: [0, 0.036, 0.004] })
      .add(cone(0.024, 0.1, 4), gold, { p: [0, 0.11, 0.122], r: [-0.3, PI / 4, 0], s: [1, 1, 0.3] })
      .add(box(0.038, 0.014, 0.012, 0.006), starW, { p: [0.043, 0.047, 0.133], r: [0, 0.32, 0.14] })
      .add(box(0.038, 0.014, 0.012, 0.006), starW, { p: [-0.043, 0.047, 0.133], r: [0, -0.32, -0.14] })
      .add(box(0.03, 0.008, 0.01, 0.003), lip, { p: [0, -0.052, 0.116] });
    starShape(head, starW, 0.028, [0, 0.166, 0.132]);
    this.add(this.group(j.head), head);

    // ---- schwebender Strahlenkranz hinter dem Kopf
    this.halo = this.group(j.head, [0, 0.085, -0.19]);
    const ring = new Kit().add(torus(0.3, 0.01, 6, 48), gold);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const long = i % 3 === 0;
      ring.add(cone(0.016, long ? 0.13 : 0.06, 4), long ? starW : gold, { p: [Math.cos(a) * (long ? 0.37 : 0.335), Math.sin(a) * (long ? 0.37 : 0.335), 0], r: [0, 0, a - PI / 2] });
    }
    this.add(this.halo, ring);
    this.haloInner = new THREE.Group();
    const inner = new Kit().add(torus(0.215, 0.007, 5, 36, PI * 1.45), gold);
    for (const a of [0, PI * 1.45, PI * 0.72]) inner.add(new THREE.OctahedronGeometry(0.022), star, { p: [Math.cos(a) * 0.215, Math.sin(a) * 0.215, 0] });
    this.add(this.haloInner, inner);
    this.halo.add(this.haloInner);

    // ---- Arme: Sichel-Schulterstücke und weite Ärmel
    const upper = (s: number) => {
      const k = new Kit()
        .add(limb(0.05, 0.043, 0.29), navy)
        .add(ell(0.082, 0.058, 0.088, 16, 10), ivory, { p: [s * 0.012, 0.028, 0] })
        .add(torus(0.108, 0.017, 6, 22, PI * 1.05), gold, { p: [s * 0.045, 0.045, 0], r: [0, PI / 2, -0.08] });
      starShape(k, star, 0.036, [s * 0.098, 0.048, 0.0]);
      return k;
    };
    const sleeve = () => lathe([[0.115, -0.235], [0.082, -0.15], [0.058, -0.06], [0.047, 0.02]], 18);
    this.limbs(
      upper(1),
      upper(-1),
      () =>
        new Kit()
          .add(limb(0.04, 0.032, 0.27), skin)
          .add(sleeve(), navy)
          .add(inside(sleeve()), violet, { s: [0.96, 1, 0.96] })
          .add(torus(0.115, 0.011, 5, 22), gold, { p: [0, -0.235, 0], r: [PI / 2, 0, 0] })
          .add(torus(0.037, 0.009, 5, 14), gold, { p: [0, -0.245, 0], r: [PI / 2, 0, 0] })
          .add(ell(0.035, 0.052, 0.04), skin, { p: [0, -0.292, 0.005] })
          .add(ell(0.015, 0.03, 0.018), skin, { p: [0, -0.28, 0.04], r: [0.6, 0, 0] }),
      () => new Kit().add(limb(0.064, 0.048, 0.42), navyD),
      () =>
        new Kit()
          .add(limb(0.047, 0.035, 0.38), navyD)
          .add(cyl(0.05, 0.04, 0.22, 12), ivory, { p: [0, -0.27, 0] })
          .add(torus(0.05, 0.009, 5, 14), gold, { p: [0, -0.165, 0], r: [PI / 2, 0, 0] })
          .add(box(0.068, 0.055, 0.14, 0.024), ivory, { p: [0, -0.395, 0.03] })
          .add(cone(0.03, 0.1, 8), gold, { p: [0, -0.405, 0.14], r: [PI / 2 + 0.25, 0, 0] }),
    );

    // ---- Sterne, die um die Hüfte kreisen (= gesetzte Sterne übrig)
    this.orbits = this.group(j.rig, [0, 1.18, 0]);
    for (let i = 0; i < 3; i++) {
      const st = new THREE.Group();
      const k = new Kit();
      starShape(k, starW, 0.11, [0, 0, 0], 0.3);
      k.add(new THREE.OctahedronGeometry(0.036), star);
      this.add(st, k, this.glow).castShadow = false;
      this.orbits.add(st);
    }

    // ---- Schild: eine hauchdünne Hülle
    const shieldMat = this.keep(shieldMaterial(0x6ee8ff));
    this.shield = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), shieldMat);
    this.shield.scale.set(0.66, 1.02, 0.66);
    this.shield.userData.noGhost = true;
    this.shield.renderOrder = 6;
    this.group(j.rig, [0, 0.98, 0]).add(this.shield);

    this.capes.push(new Cape({ length: 1.24, top: 0.235, flare: 0.3, texture: starCloakTexture, inner: 0x2a1f58, rim: 0x8ff0ff }));
  }

  protected stance(p: Pose, s: LookState, k: number): void {
    const run = clamp(s.speed, 0, 1);
    const br = Math.sin(s.t * 2.1);
    toward(p, { hop: 0.17 + br * 0.045, lean: run * 0.17, twist: 0 }, k);
    toward(p, { ax: -0.3 + run * 0.45 + br * 0.03, az: 0.38, f: -0.65, lax: -0.78 + run * 0.95 - br * 0.05, lay: 0, laz: -0.56, lf: -0.95 + run * 0.4 }, k);
  }

  override legs(s: LookState): void {
    if (s.dashing) return;
    // schwebt: die Beine hängen locker nach
    const run = clamp(s.speed, 0, 1.2);
    const sway = Math.sin(s.t * 2.1) * 0.05;
    this.j.legL.rotation.x = 0.04 + run * 0.34 + sway;
    this.j.legR.rotation.x = -0.14 + run * 0.3 - sway;
    this.j.shinL.rotation.x = 0.2 + run * 0.3;
    this.j.shinR.rotation.x = 0.5 + run * 0.12;
  }

  showcase(p: Pose, s: LookState): void {
    const br = Math.sin(s.t * 2.1);
    Object.assign(p, { ax: -0.34 + br * 0.02, ay: 0, az: 0.62, f: -0.55, wx: PI - 0.12, wz: -0.28, lax: -1.05 - br * 0.05, lay: -0.25, laz: -0.5, lf: -0.85, twist: 0.08, lean: -0.03, hop: 0.15 + br * 0.04 });
    this.legs(s);
  }

  update(s: LookState): void {
    this.halo.rotation.z += s.dt * (0.22 + (s.boost ? 1.2 : 0));
    this.haloInner.rotation.z -= s.dt * (0.9 + (s.boost ? 2 : 0));
    this.halo.position.y = 0.085 + Math.sin(s.t * 1.8) * 0.012;
    this.robe.rotation.x = damp(this.robe.rotation.x, clamp(s.speed, 0, 1.2) * 0.2 + (s.dashing ? 0.35 : 0), 7, s.dt);
    this.robe.rotation.z = Math.sin(s.t * 1.3) * 0.025;
    this.robe.scale.y = 1 + Math.sin(s.t * 2.1 + 1) * 0.015;
    this.orbits.rotation.y += s.dt * (s.boost ? 2.8 : 1.1);
    this.orbits.children.forEach((st, i) => {
      const a = (i / 3) * TAU;
      const lit = i < s.charges;
      st.position.set(Math.cos(a) * 0.62, Math.sin(s.t * 2 + i * 2.1) * 0.09, Math.sin(a) * 0.62);
      st.rotation.y = -this.orbits.rotation.y + s.t * 1.5 + i;
      st.scale.setScalar(damp(st.scale.x, lit ? 1 : 0.32, 10, s.dt));
    });
    this.glow.color.setScalar(0.95 + Math.sin(s.t * 3.4) * 0.12 + (s.boost ? 0.5 : 0));
    this.shield.visible = !s.showcasing && s.power > 0.03;
    this.shield.rotation.y += s.dt * 0.7;
    (this.shield.material as THREE.ShaderMaterial).uniforms.uGlow.value = 0.06 + s.power * 0.17;
  }
}

export function buildHeroLook(id: HeroId, j: HeroJoints, body: THREE.MeshStandardMaterial): HeroLook | null {
  if (id === 'schatten') return new ShadowLook(j, body);
  if (id === 'koloss') return new ColossusLook(j, body);
  if (id === 'seherin') return new SeerLook(j, body);
  return null;
}

/** nur damit die Figurenfarbe nicht verloren geht, wenn zurück auf den Ritter gewechselt wird */
export const KNIGHT_RIM = 0x8fd8ff;
