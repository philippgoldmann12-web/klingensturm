import * as THREE from 'three';
import type { Game } from './game';
import { icon } from './icons';
import { material } from './meta';
import { backdropTexture, Minigame } from './minigame';
import { TAU, clamp, lerp } from './math';
import { rock } from './models';

/**
 * Das Abbau-Minispiel: Erzbrocken mit der Spitzhacke anschlagen, bis der
 * Kristall frei liegt.
 */

/** Die Horde arbeitet weiter, dafür bringt die Ader doppelt so viel. */
export const ORE_RISK_BONUS = 2;
/** So nah gilt ein Gegner als Bedrohung (m) */
const THREAT_RANGE = 14;

/** Sekunden, bis die Schwachstelle weiterwandert */
const SPOT_TIME = 2.4;
const STRIKE_AT = 0.07;
const SWING_DUR = 0.24;

interface Chunk {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  hp: number;
  max: number;
  base: THREE.Vector3;
  jitter: number;
  alive: boolean;
}

/** Sechseckiger Kristall mit Spitze, Fuß bei y = 0. */
function crystalGeometry(radius: number, height: number): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(
    [new THREE.Vector2(0.001, 0), new THREE.Vector2(radius * 0.75, 0.04), new THREE.Vector2(radius, height * 0.72), new THREE.Vector2(0.001, height)],
    6,
  );
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
}

/** Büschel aus einem großen und mehreren kleinen Kristallen. */
export function crystalCluster(color: number, emissive: number): THREE.Group {
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: emissive, roughness: 0.18, metalness: 0.25, flatShading: true });
  const group = new THREE.Group();
  const parts: [number, number, number, number, number, number][] = [
    // Radius, Höhe, x, z, Neigung x, Neigung z
    [0.4, 2, 0, 0, 0, 0],
    [0.24, 1.2, 0.42, 0.12, 0.12, -0.52],
    [0.22, 1.05, -0.44, 0.08, 0.06, 0.6],
    [0.17, 0.8, 0.12, 0.44, 0.62, -0.1],
    [0.16, 0.72, -0.18, -0.38, -0.55, 0.2],
  ];
  for (const [r, h, x, z, rx, rz] of parts) {
    const m = new THREE.Mesh(crystalGeometry(r, h), mat);
    m.position.set(x, 0, z);
    m.rotation.set(rx, x * 3, rz);
    group.add(m);
  }
  return group;
}

function ringTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(64, 64);
  g.strokeStyle = '#fff';
  g.shadowColor = '#fff';
  g.shadowBlur = 10;
  g.lineWidth = 7;
  g.beginPath();
  g.arc(0, 0, 40, 0, TAU);
  g.stroke();
  g.lineWidth = 6;
  for (let i = 0; i < 4; i++) {
    g.rotate(Math.PI / 2);
    g.beginPath();
    g.moveTo(0, -30);
    g.lineTo(0, -58);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, 9, 0, TAU);
  g.fillStyle = '#fff';
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Positionen der Erzbrocken vor dem Kristall (vorderste zuerst) */
const LAYOUT: [number, number, number][] = [
  [0, 0.12, 1.12],
  [-0.86, 0.42, 0.72],
  [0.86, 0.42, 0.72],
  [-0.8, -0.6, 0.78],
  [0.8, -0.6, 0.78],
  [0, 1.02, 0.72],
  [0, -0.86, 0.95],
  [-1.34, -0.08, 0.1],
  [1.34, -0.08, 0.1],
  [-0.58, 1.34, 0.08],
  [0.58, 1.34, 0.08],
];

export class Mining extends Minigame {
  override readonly risky = true;
  protected override readonly bonus = ORE_RISK_BONUS;
  private danger: HTMLElement;
  private lastHp = 0;
  private ringTex = ringTexture();
  private crystal = new THREE.Group();
  private pick: THREE.Group;
  private spot: THREE.Sprite;
  private chunks: Chunk[] = [];
  private target = new THREE.Vector3(0.4, -0.2, 1.6);
  private swingT = 1;
  private struck = true;
  private cool = 0;
  private spotChunk: Chunk | null = null;
  private spotLocal = new THREE.Vector3();
  private spotT = 0;
  private weakHits = 0;
  private scratched = false;
  private dust = new THREE.MeshStandardMaterial({ color: 0x6a5e6c, roughness: 0.9, flatShading: true });
  /** Splitter leben länger als ihr Brocken – Materialien erst beim Aufräumen freigeben */
  private shardMats: THREE.Material[] = [];
  private bitGeo = new THREE.OctahedronGeometry(0.07);

  constructor(game: Game) {
    super(game, { cls: 'mine-ore', kicker: 'Kristallader', hint: 'Erz anklicken, bis der Kristall frei liegt · <b>Ring treffen</b> = Volltreffer · Den Kristall selbst nicht treffen<br><b>Die Horde läuft mit halbem Tempo weiter</b> – Esc bricht ab' });
    this.danger = document.createElement('div');
    this.danger.className = 'mine-danger';
    this.danger.innerHTML = `<div class="md-hurt"></div><div class="md-panel"><div class="md-hp"><i></i><b></b></div><div class="md-threat"></div></div>`;
    this.overlay.prepend(this.danger);
    // in der Mitte dunkel, am Rand durchsichtig: man sieht die Horde kommen
    // (sichtbar ist von der Fläche nur etwa das innere Drittel)
    this.backdrop.material.map?.dispose();
    this.backdrop.material.map = backdropTexture([
      [0, 'rgba(22,16,30,0.9)'],
      [0.13, 'rgba(14,11,20,0.8)'],
      [0.32, 'rgba(6,6,12,0.3)'],
      [1, 'rgba(3,3,7,0.3)'],
    ]);
    this.light.position.set(0, 0.2, 0.3);
    this.camera.position.set(0, 0.3, 10.2);
    this.camera.lookAt(0, 0.34, 0);
    this.camera.updateMatrixWorld();

    const pedestal = new THREE.Mesh(rock(1.7, 7, 0.2), new THREE.MeshStandardMaterial({ color: 0x2e2a34, roughness: 0.95, flatShading: true }));
    pedestal.scale.set(1.3, 0.5, 0.9);
    pedestal.position.set(0, -1.85, -0.2);
    this.stage.add(pedestal);
    this.stage.add(this.crystal);

    this.spot = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.ringTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true }));
    this.spot.renderOrder = 10;
    this.stage.add(this.spot);

    this.pick = this.buildPick();
    this.scene.add(this.pick);
  }

  /** Spitzhacke: Ursprung am Griffende, Kopf oben. */
  private buildPick(): THREE.Group {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 0.8 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc4cede, roughness: 0.28, metalness: 0.9, emissive: 0x161b24 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xe8c37a, roughness: 0.3, metalness: 0.9, emissive: 0x2a1c05 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.076, 1.5, 9), wood);
    handle.position.y = 0.72;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.34, 9), new THREE.MeshStandardMaterial({ color: 0x2e1d14, roughness: 0.9 }));
    grip.position.y = 0.16;
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.2), gold);
    collar.position.y = 1.42;
    g.add(handle, grip, collar);
    // gebogener Kopf: zwei sich verjüngende Spitzen
    for (const side of [-1, 1]) {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 1.46, 0), new THREE.Vector3(side * 0.36, 1.56, 0), new THREE.Vector3(side * 0.68, 1.26, 0));
      const tube = new THREE.TubeGeometry(curve, 12, 0.085, 8, false);
      const pos = tube.attributes.position as THREE.BufferAttribute;
      const center = new THREE.Vector3();
      const v = new THREE.Vector3();
      for (let i = 0; i <= 12; i++) {
        curve.getPointAt(i / 12, center);
        for (let j = 0; j <= 8; j++) {
          const k = i * 9 + j;
          v.fromBufferAttribute(pos, k).sub(center).multiplyScalar(1 - (i / 12) * 0.92).add(center);
          pos.setXYZ(k, v.x, v.y, v.z);
        }
      }
      tube.computeVertexNormals();
      g.add(new THREE.Mesh(tube, steel));
    }
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.renderOrder = 8;
    });
    g.scale.setScalar(0.92);
    return g;
  }

  /** Lebensbalken, Warnung und Treffer-Blitz: draußen wird weitergekämpft. */
  private watch(): void {
    const { player, enemies } = this.game;
    this.danger.classList.toggle('hidden', this.revealT >= 0);
    const max = player.stats.maxHp;
    (this.danger.querySelector('.md-hp i') as HTMLElement).style.transform = `scaleX(${clamp(player.hp / max, 0, 1).toFixed(3)})`;
    this.danger.querySelector('.md-hp b')!.textContent = `${Math.ceil(player.hp)} / ${Math.round(max)}`;
    if (player.hp < this.lastHp - 0.5) {
      const hurt = this.danger.querySelector('.md-hurt') as HTMLElement;
      hurt.classList.remove('go');
      void hurt.offsetWidth;
      hurt.classList.add('go');
      this.shake = Math.max(this.shake, 0.3);
    }
    this.lastHp = player.hp;

    let count = 0;
    let nearest = Infinity;
    for (const e of enemies.list) {
      if (e.gone || e.dormant) continue;
      const d = Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.radius;
      if (d > THREAT_RANGE) continue;
      count++;
      if (d < nearest) nearest = d;
    }
    const el = this.danger.querySelector('.md-threat') as HTMLElement;
    const text = count ? `${count} Gegner nah · nächster ${Math.max(0, Math.round(nearest))} m` : 'Noch ist die Luft rein';
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('near', count > 0);
    this.danger.classList.toggle('close', nearest < 4);
  }

  protected start(color: number): void {
    this.lastHp = this.game.player.hp;
    this.weakHits = 0;
    this.scratched = false;
    this.cool = 0.25;
    this.swingT = 1;
    this.struck = true;
    this.clearStage();
    this.stage.updateMatrixWorld(true);
    this.q('.mine-bonus').innerHTML = `
      <span class="mb-pure">${icon('mat-frost')} Reinheit <b>+1</b></span>
      <span class="mb-master">${icon('ui-pick')} Meisterschlag <em>0/4</em> <b>+1</b></span>
      ${this.yieldChip()}`;

    this.crystal.add(crystalCluster(color, 0.22));
    this.crystal.position.set(0, -1.05, -0.1);
    this.crystal.rotation.set(0, 0, 0);
    this.crystal.scale.setScalar(1);

    // zwei mürbe Brocken, ein paar harte, der Rest normal
    const hp: number[] = LAYOUT.map((_, i) => (i === 0 ? 3 : 2));
    for (let n = 0; n < 3; n++) hp[1 + Math.floor(Math.random() * (LAYOUT.length - 1))] = n === 2 ? 3 : 1;
    const speck = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55, roughness: 0.2, metalness: 0.3, flatShading: true });
    this.shardMats.push(speck);
    LAYOUT.forEach(([x, y, z], i) => {
      const hard = hp[i] === 3;
      const mat = new THREE.MeshStandardMaterial({ color: hard ? 0x4a4250 : hp[i] === 1 ? 0x8a766a : 0x665a62, roughness: 0.82, metalness: 0.15, flatShading: true });
      const mesh = new THREE.Mesh(rock(0.6 + Math.random() * 0.06, Math.floor(Math.random() * 90), 0.2), mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(Math.random() * TAU, Math.random() * TAU, Math.random() * TAU);
      this.stage.add(mesh);
      mesh.updateMatrixWorld(true);
      const chunk: Chunk = { mesh, hp: hp[i], max: hp[i], base: mesh.position.clone(), jitter: 0, alive: true };
      this.chunks.push(chunk);
      // Erz-Einschlüsse auf der sichtbaren Seite
      for (let s = 0; s < 3; s++) {
        const at = this.surfacePoint(chunk, 0.4);
        if (!at) continue;
        const bit = new THREE.Mesh(this.bitGeo, speck);
        const big = 0.6 + Math.random() * 0.8;
        bit.scale.set(big * 0.7, big * 1.8, big * 0.7);
        bit.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        bit.position.copy(mesh.worldToLocal(at));
        bit.userData.deco = true;
        mesh.add(bit);
      }
    });
    this.moveSpot();
    this.updateHud();
  }

  protected clearStage(): void {
    for (const c of this.chunks) this.dropChunk(c);
    this.chunks.length = 0;
    for (const m of this.shardMats) m.dispose();
    this.shardMats.length = 0;
    this.crystal.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    this.crystal.clear();
  }

  private dropChunk(c: Chunk): void {
    this.stage.remove(c.mesh);
    // Risse haben eigene Geometrien, die Erz-Einschlüsse teilen sich eine
    for (const o of c.mesh.children) {
      const g = (o as THREE.Mesh).geometry;
      if (g && g !== this.bitGeo) g.dispose();
    }
    c.mesh.geometry.dispose();
    c.mesh.material.dispose();
  }

  /** Zufälliger Punkt auf der zur Kamera gewandten Oberfläche eines Brockens. */
  private surfacePoint(c: Chunk, spread: number): THREE.Vector3 | null {
    const to = c.mesh.position.clone();
    to.x += (Math.random() - 0.5) * spread * 1.6;
    to.y += (Math.random() - 0.5) * spread * 1.6;
    const dir = to.sub(this.camera.position).normalize();
    this.ray.set(this.camera.position, dir);
    const hit = this.ray.intersectObject(c.mesh, false)[0];
    return hit ? hit.point.clone().addScaledVector(dir, -0.012) : null;
  }

  private moveSpot(): void {
    const alive = this.chunks.filter((c) => c.alive);
    this.spotT = SPOT_TIME;
    this.spotChunk = null;
    if (!alive.length) return;
    // nur Stellen, die man wirklich sieht: was der Blickstrahl zuerst trifft
    for (let i = 0; i < 24; i++) {
      const c = alive[Math.floor(Math.random() * alive.length)];
      const at = this.surfacePoint(c, 0.42);
      if (!at) continue;
      this.ray.set(this.camera.position, at.clone().sub(this.camera.position).normalize());
      const first = this.ray.intersectObjects(alive.map((a) => a.mesh), false)[0];
      if (first?.object !== c.mesh) continue;
      this.spotChunk = c;
      this.spotLocal.copy(at);
      return;
    }
  }

  protected press(): void {
    if (this.cool > 0) return;
    this.cool = 0.19;
    this.swingT = 0;
    this.struck = false;
  }

  /** Der Schlag sitzt: was liegt unter der Spitze? */
  private strike(): void {
    const audio = this.game.audio;
    this.ray.setFromCamera(this.mouse, this.camera);
    const targets: THREE.Object3D[] = this.chunks.filter((c) => c.alive).map((c) => c.mesh);
    targets.push(this.crystal);
    const hit = this.ray.intersectObjects(targets, true)[0];

    // Schwachstelle: am Bildschirm gemessen
    let weak = false;
    if (this.spotChunk) {
      const s = this.spot.position.clone().project(this.camera);
      const px = ((s.x - this.mouse.x) * window.innerWidth) / 2;
      const py = ((s.y - this.mouse.y) * window.innerHeight) / 2;
      weak = Math.hypot(px, py) < Math.max(34, window.innerHeight * 0.042);
    }
    let chunk = hit ? this.chunks.find((c) => c.mesh === hit.object || c.mesh === hit.object.parent) : undefined;
    if (weak) chunk = this.spotChunk!;

    if (chunk?.alive) {
      const at = weak ? this.spot.position.clone() : hit!.point.clone();
      const dmg = weak ? 3 : 1;
      chunk.hp -= dmg;
      chunk.jitter = 1;
      chunk.mesh.material.emissive.setHex(0xffffff);
      chunk.mesh.material.emissiveIntensity = weak ? 0.75 : 0.35;
      this.shake = Math.max(this.shake, weak ? 0.16 : 0.07);
      audio.mineHit(clamp(1 - chunk.hp / chunk.max, 0, 1), weak);
      this.sparks(at, weak ? 16 : 7, weak ? 0xffe9a8 : 0xc8b8a8);
      if (weak) {
        this.weakHits++;
        this.float(at, 'VOLLTREFFER!', 'gold');
      }
      if (chunk.hp <= 0) this.breakChunk(chunk);
      else this.crack(chunk, at);
      if (weak || chunk === this.spotChunk) this.moveSpot();
      this.updateHud();
      return;
    }
    if (hit) {
      // Kristall erwischt
      this.scratched = true;
      this.shake = Math.max(this.shake, 0.1);
      audio.crystalScratch();
      this.sparks(hit.point, 12, material(this.kind).color);
      this.float(hit.point, 'Kratzer!', 'bad');
      this.updateHud();
      return;
    }
    audio.swing(0, false, 'dual');
  }

  /** Leuchtende Risse ab dem Einschlag. */
  private crack(c: Chunk, from: THREE.Vector3): void {
    const color = material(this.kind).color;
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.5) });
    this.shardMats.push(mat);
    const toCam = this.camera.position.clone().sub(from).normalize();
    for (let branch = 0; branch < 2; branch++) {
      let a = Math.random() * TAU;
      let prev = from.clone().addScaledVector(toCam, 0.015);
      for (let i = 0; i < 4; i++) {
        a += (Math.random() - 0.5) * 1.5;
        const guess = prev.clone();
        guess.x += Math.cos(a) * 0.15;
        guess.y += Math.sin(a) * 0.15;
        this.ray.set(this.camera.position, guess.sub(this.camera.position).normalize());
        const hit = this.ray.intersectObject(c.mesh, false)[0];
        if (!hit) break;
        const next = hit.point.clone().addScaledVector(toCam, 0.015);
        const len = prev.distanceTo(next);
        if (len > 0.42) break;
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.026 - i * 0.004, 0.026 - i * 0.004, len), mat);
        this.scene.add(seg);
        seg.position.copy(prev).lerp(next, 0.5);
        seg.lookAt(next);
        c.mesh.attach(seg);
        seg.userData.deco = true;
        prev = next;
      }
    }
  }

  private breakChunk(c: Chunk): void {
    c.alive = false;
    this.game.audio.mineBreak();
    this.shake = Math.max(this.shake, 0.2);
    const at = c.mesh.position;
    const stone = c.mesh.material.clone();
    stone.emissiveIntensity = 0;
    this.shardMats.push(stone);
    for (let i = 0; i < 16; i++) {
      const from = new THREE.Vector3(at.x + (Math.random() - 0.5) * 0.7, at.y + (Math.random() - 0.5) * 0.7, at.z + Math.random() * 0.4);
      const vel = new THREE.Vector3((from.x - at.x) * 6 + (Math.random() - 0.5) * 2, (from.y - at.y) * 4 + Math.random() * 3, 1 + Math.random() * 3);
      this.chip(from, vel, i % 4 === 0 ? this.dust : stone, 0.6 + Math.random() * 1.5, 0.7 + Math.random() * 0.4);
    }
    for (let i = 0; i < 6; i++) this.puff(at, 0x8a7c78, 0.7 + Math.random() * 0.6);
    this.dropChunk(c);
    if (this.chunks.every((x) => !x.alive)) this.reveal();
  }

  private updateHud(): void {
    const broken = this.chunks.filter((c) => !c.alive).length;
    const left = this.chunks.reduce((a, c) => a + Math.max(0, c.hp), 0);
    const total = this.chunks.reduce((a, c) => a + c.max, 0);
    this.progress(1 - left / total, `${broken} / ${this.chunks.length} Brocken`);
    this.q('.mb-pure').classList.toggle('lost', this.scratched);
    this.q('.mb-master').classList.toggle('won', this.weakHits >= 4);
    this.q('.mb-master em').textContent = `${Math.min(4, this.weakHits)}/4`;
  }

  private reveal(): void {
    this.spotChunk = null;
    this.game.audio.crystalGet();
    this.finish([
      { label: 'Geborgen', n: 1, won: true },
      { label: 'Reinheit', n: 1, won: !this.scratched },
      { label: 'Meisterschlag', n: 1, won: this.weakHits >= 4 },
    ]);
  }

  protected frame(dt: number): void {
    this.watch();
    this.cool -= dt;

    // Spitzhacke folgt der Maus
    this.ray.setFromCamera(this.mouse, this.camera);
    const t = (1.5 - this.ray.ray.origin.z) / this.ray.ray.direction.z;
    this.ray.ray.at(t, this.target);
    if (this.swingT < 1) {
      this.swingT = Math.min(1, this.swingT + dt / SWING_DUR);
      const s = this.swingT * SWING_DUR;
      if (!this.struck && s >= STRIKE_AT) {
        this.struck = true;
        this.strike();
      }
    }
    const s = this.swingT * SWING_DUR;
    const HIT = 0.52;
    const rz =
      this.swingT >= 1 ? -0.18 + Math.sin(this.time * 3) * 0.03 : s < STRIKE_AT ? lerp(-0.75, HIT, (s / STRIKE_AT) ** 2) : s < 0.12 ? HIT : lerp(HIT, -0.18, (s - 0.12) / (SWING_DUR - 0.12));
    // die linke Spitze soll beim Einschlag genau auf dem Zeiger landen
    const tx = -0.68 * 0.92;
    const ty = 1.26 * 0.92;
    const gx = this.target.x - (tx * Math.cos(HIT) - ty * Math.sin(HIT));
    const gy = this.target.y - (tx * Math.sin(HIT) + ty * Math.cos(HIT));
    this.pick.position.set(gx, gy, this.target.z + 0.25);
    this.pick.rotation.set(0, -0.12, rz);
    this.pick.visible = this.revealT < 0;

    // Brocken: Wackeln und Aufblitzen
    for (const c of this.chunks) {
      if (!c.alive) continue;
      c.jitter = Math.max(0, c.jitter - dt * 6);
      c.mesh.position.copy(c.base);
      c.mesh.position.x += Math.sin(this.time * 70) * 0.05 * c.jitter;
      c.mesh.position.y += Math.cos(this.time * 61) * 0.04 * c.jitter;
      c.mesh.material.emissiveIntensity = Math.max(0, c.mesh.material.emissiveIntensity - dt * 5);
    }

    // Schwachstelle
    this.spotT -= dt;
    if (this.spotT <= 0 && this.revealT < 0) this.moveSpot();
    this.spot.visible = !!this.spotChunk && this.revealT < 0;
    if (this.spot.visible) {
      this.spot.position.copy(this.spotLocal);
      const fresh = SPOT_TIME - this.spotT;
      const pulse = 1 + Math.sin(this.time * 9) * 0.1 + Math.max(0, 0.18 - fresh) * 5;
      this.spot.scale.setScalar(0.46 * pulse);
      (this.spot.material as THREE.SpriteMaterial).color.setHex(0xffe08a);
      (this.spot.material as THREE.SpriteMaterial).opacity = Math.min(1, this.spotT * 2.5);
      (this.spot.material as THREE.SpriteMaterial).rotation += dt * 1.4;
    }

    // Kristall: liegt ruhig – oder steigt befreit auf
    const open = this.chunks.filter((c) => !c.alive).length / this.chunks.length;
    this.glow.scale.setScalar(2.4 + open * 2.4 + Math.sin(this.time * 3) * 0.15);
    (this.glow.material as THREE.SpriteMaterial).opacity = 0.16 + open * 0.2;
    this.light.intensity = 6 + open * 7;
    if (this.revealT >= 0) {
      const k = 1 - Math.pow(1 - clamp(this.revealT / 0.8, 0, 1), 3);
      this.crystal.position.y = lerp(-1.05, -0.62, k) + Math.sin(this.time * 2.2) * 0.04;
      this.crystal.position.z = lerp(-0.1, 0.5, k);
      this.crystal.rotation.y += dt * lerp(5, 0.8, k);
      this.crystal.scale.setScalar(1 + k * 0.22);
      if (Math.random() < dt * 26) this.sparks(new THREE.Vector3((Math.random() - 0.5) * 2.2, Math.random() * 2 - 0.6, 0.9), 1, material(this.kind).color);
    }
  }
}
