import * as THREE from 'three';
import { getDifficulty } from './difficulty';
import type { Game } from './game';
import { icon } from './icons';
import { createMarker, markers } from './markers';
import { CRYSTALS, isWood, material, nodeCount, nodeYield, WOODS, type NodeId } from './meta';
import type { Minigame } from './minigame';
import { TAU, clamp } from './math';
import { crystalCluster, Mining } from './mining';
import { rock } from './models';
import { lightField } from './render/lightField';
import { makeGlowTexture } from './textures';
import { buildWorldTree } from './treeModels';
import { lightPillar, runeDisc } from './vfx/magic';
import { Woodcutting } from './woodcutting';
import { detailed, type Collider } from './world';

/**
 * Vorkommen auf der Karte: Kristalladern und Sonderbäume. Mit jeder Welle
 * verschwindet, was noch steht, und neue tauchen rund um den Spieler auf.
 */

/** So nah muss man stehen */
const RANGE = 3.6;
/** Obergrenze, auch für die Cheat-Konsole */
const MAX_NODES = 18;
/** Helligkeit der Lichtsäule aus der Ferne */
const BEAM = 0.42;
/** Nur die nächsten Vorkommen bekommen einen Wegweiser */
const MARKERS = 5;

interface MapNode {
  kind: NodeId;
  group: THREE.Group;
  /** Kristallbüschel oder Baum – das, was beim Auftauchen wächst */
  model: THREE.Object3D;
  beacon: THREE.Mesh;
  disc: THREE.Mesh;
  halo: THREE.SpriteMaterial;
  marker: HTMLElement;
  pos: THREE.Vector3;
  /** Sekunden seit dem Auftauchen; negativ = kommt gleich */
  t: number;
  /** nur bei Bäumen: Materialien zum Durchsichtigmachen */
  tree: { canopy: THREE.MeshStandardMaterial; trunk: THREE.MeshStandardMaterial } | null;
  obstacle: Collider | null;
  dist: number;
}

/** Zieht reihum aus einem gemischten Beutel, damit jede Sorte vorkommt. */
function bag<T>(items: T[]): () => T {
  let rest: T[] = [];
  return () => {
    if (!rest.length) rest = [...items].sort(() => Math.random() - 0.5);
    return rest.pop()!;
  };
}

export class Harvest {
  readonly nodes: MapNode[] = [];
  readonly mining: Mining;
  readonly woodcutting: Woodcutting;
  private active: Minigame | null = null;
  private working: MapNode | null = null;
  private leaving: { group: THREE.Group; t: number }[] = [];
  private near: MapNode | null = null;
  private clock = 0;
  private glowTex = makeGlowTexture();
  private stone = detailed(new THREE.MeshStandardMaterial({ color: 0x5a525e, roughness: 0.95, flatShading: true }));
  private nextOre = bag(CRYSTALS);
  private nextWood = bag(WOODS);

  private layer: HTMLElement;
  private prompt: HTMLElement;

  constructor(private game: Game) {
    this.layer = document.createElement('div');
    this.layer.className = 'ore-layer';
    this.prompt = document.createElement('div');
    this.prompt.className = 'ore-prompt hidden';
    this.layer.appendChild(this.prompt);
    document.body.appendChild(this.layer);
    this.mining = new Mining(game);
    this.woodcutting = new Woodcutting(game);
  }

  // ============================================================ Auftauchen
  /** Text zu den Vorkommen dieser Welle */
  summary = '';

  /** Neue Welle: alles Alte weg, frische Vorkommen her (`given` = Vorgabe des Koop-Gastgebers). */
  spawnWave(wave: number, given?: [string, THREE.Vector3, number][]): [string, THREE.Vector3, number][] {
    // das gerade bearbeitete Vorkommen bleibt stehen (beim Erzabbau läuft die Welt weiter)
    for (const n of [...this.nodes]) if (n !== this.working) this.retire(n);
    const list = given ?? this.plan(wave);
    let ores = 0;
    for (const [kind, pos, delay] of list) {
      if (![...CRYSTALS, ...WOODS].includes(kind as NodeId) || this.nodes.length >= MAX_NODES) continue;
      if (!isWood(kind as NodeId)) ores++;
      this.add(kind as NodeId, pos, delay);
    }
    this.summary = `${ores} Erzadern · ${list.length - ores} Sonderbäume`;
    return list;
  }

  private plan(wave: number): [string, THREE.Vector3, number][] {
    const total = nodeCount(wave, getDifficulty().extraNodes);
    const list: [string, THREE.Vector3, number][] = [];
    // Adern und Bäume abwechselnd rundherum verteilt
    const turn = Math.random() * TAU;
    for (let i = 0; i < total; i++) {
      const wood = i % 2 === 1;
      const pos = this.findSpot(turn + (i / total) * TAU, 11, 20, list.map((x) => x[1]));
      list.push([wood ? this.nextWood() : this.nextOre(), pos, 0.25 + i * 0.11]);
    }
    return list;
  }

  /** Was noch steht (für später dazukommende Mitspieler) */
  get standing(): [string, THREE.Vector3, number][] {
    return this.nodes.map((n) => [n.kind, n.pos, 0]);
  }

  /** Minispiel abbrechen, das Vorkommen bleibt stehen */
  abort(): void {
    this.active?.abort();
    this.active = null;
    this.working = null;
  }

  /** Einzelnes Vorkommen (Cheat-Konsole). */
  spawnOne(wood: boolean, angle = Math.random() * TAU): boolean {
    if (this.nodes.length >= MAX_NODES) return false;
    this.add(wood ? this.nextWood() : this.nextOre(), this.findSpot(angle, 9, 8), 0);
    return true;
  }

  private findSpot(angle: number, minR = 11, spread = 20, planned: THREE.Vector3[] = []): THREE.Vector3 {
    const { world } = this.game;
    const p = this.game.coop ? this.game.coop.centre : this.game.player.pos;
    for (let i = 0; i < 16; i++) {
      const tight = i < 8;
      const a = angle + (Math.random() - 0.5) * (tight ? 0.6 : TAU);
      const r = minR + Math.random() * (tight ? spread : spread + 10);
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (!world.isFree(x, z, 1.8)) continue;
      if (this.nodes.some((n) => (n.pos.x - x) ** 2 + (n.pos.z - z) ** 2 < 49)) continue;
      if (planned.some((q) => (q.x - x) ** 2 + (q.z - z) ** 2 < 49)) continue;
      // Abstand zu den Orten der Karte
      if (this.game.landmarks.items.some((l) => (l.pos.x - x) ** 2 + (l.pos.z - z) ** 2 < 81)) continue;
      return new THREE.Vector3(x, world.heightAt(x, z), z);
    }
    return world.findSpawnPoint(p.x, p.z, minR, minR + spread);
  }

  private add(kind: NodeId, pos: THREE.Vector3, delay: number): void {
    const def = material(kind);
    const group = new THREE.Group();
    let model: THREE.Object3D;
    let parts: MapNode['tree'] = null;
    let obstacle: Collider | null = null;
    if (isWood(kind)) {
      const tree = buildWorldTree(kind);
      model = tree.group;
      model.rotation.y = Math.random() * TAU;
      parts = { canopy: tree.canopy, trunk: tree.trunk };
      obstacle = this.game.world.addObstacle(pos.x, pos.z, 0.55, pos.y - 1, pos.y + 5);
    } else {
      model = crystalCluster(def.color, 0.75);
      model.scale.setScalar(1.5);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.6;
        const r = new THREE.Mesh(rock(0.45 + (i % 2) * 0.2, i * 3 + 1), this.stone);
        r.position.set(Math.cos(a) * 0.95, 0.15, Math.sin(a) * 0.95);
        r.castShadow = true;
        group.add(r);
      }
      for (const o of [model, ...group.children]) o.traverse((m) => (m.userData.own = !!(m as THREE.Mesh).isMesh));
    }
    const beacon = lightPillar(def.color, BEAM);
    beacon.scale.set(0.34, 13, 0.34);
    const disc = runeDisc(def.color, 0.7, 1.4);
    disc.position.y = 0.14;
    disc.scale.setScalar(2.1);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: def.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.32 }));
    halo.position.y = isWood(kind) ? 2.4 : 1;
    halo.scale.setScalar(isWood(kind) ? 4.6 : 3.4);
    group.add(model, beacon, disc, halo);
    group.position.copy(pos);
    group.visible = false;
    group.userData.mats = parts ? [parts.canopy, parts.trunk] : [];
    this.game.scene.add(group);

    const marker = createMarker(`#${def.color.toString(16).padStart(6, '0')}`, icon(def.icon));

    this.nodes.push({ kind, group, model, beacon, disc, marker, halo: halo.material, pos, t: -delay, tree: parts, obstacle, dist: 0 });
  }

  /** Sofort aus dem Spiel nehmen; das Modell versinkt noch kurz. */
  private retire(n: MapNode): void {
    const i = this.nodes.indexOf(n);
    if (i < 0) return;
    this.nodes.splice(i, 1);
    n.marker.remove();
    if (n.obstacle) this.game.world.removeObstacle(n.obstacle);
    if (this.near === n) this.near = null;
    // Licht sofort aus, nur Fels und Gewächs sinken
    n.group.remove(n.beacon, n.disc);
    if (n.group.visible) this.leaving.push({ group: n.group, t: 0 });
    else this.drop(n.group);
  }

  /**
   * Nur Eigenes freigeben: Geometrien von Kristallen und Felsen und die
   * Materialien eines Baums. Geteiltes bleibt liegen. Die Aufwärm-Objekte
   * halten die Shader am Leben, es wird also nichts neu übersetzt.
   */
  private drop(group: THREE.Group): void {
    this.game.scene.remove(group);
    group.traverse((o) => {
      if (o.userData.own) (o as THREE.Mesh).geometry.dispose();
    });
    for (const m of group.userData.mats as THREE.Material[]) m.dispose();
  }

  clear(): void {
    this.active?.abort();
    this.active = null;
    this.working = null;
    while (this.nodes.length) this.retire(this.nodes[0]);
    for (const l of this.leaving) this.drop(l.group);
    this.leaving.length = 0;
    this.prompt.classList.add('hidden');
  }

  /** Unsichtbar mitgerendert, damit das erste Vorkommen nicht ruckelt. */
  warmup(): THREE.Object3D {
    const g = new THREE.Group();
    for (const w of WOODS) g.add(buildWorldTree(w).group);
    g.add(crystalCluster(0xffffff, 0.5));
    g.traverse((o) => (o.frustumCulled = false));
    return g;
  }

  // ============================================================ Karte
  get reachable(): boolean {
    return !!this.near;
  }

  /** Abstand zum Vorkommen in Reichweite (für den Vorrang vor Orten) */
  get nearDist(): number {
    return this.near ? this.near.dist : Infinity;
  }

  updateWorld(dt: number, suppressPrompt = false): void {
    this.clock += dt;
    const game = this.game;
    const p = game.player.pos;
    const cam = game.camera.position;
    const playing = game.state === 'playing' && !game.player.dead;
    this.layer.classList.toggle('hidden', !playing);
    this.near = null;
    let best = RANGE;

    for (const n of this.nodes) {
      const waiting = n.t < 0;
      n.t += dt;
      if (n.t < 0) continue;
      const def = material(n.kind);
      if (waiting || !n.group.visible) {
        n.group.visible = true;
        game.effects.ring(n.pos, def.color, 0.4, 3.8, 0.6, 1, true);
        game.effects.burst(n.pos, def.color, 14, 5, { up: 1.4, life: 0.6, size: 0.14, gravity: 5 });
      }
      n.dist = Math.hypot(n.pos.x - p.x, n.pos.z - p.z);
      // Steht es zwischen Kamera und Spieler? Dann darf es nichts verdecken.
      const sx = p.x - cam.x;
      const sz = p.z - cam.z;
      const u = clamp(((n.pos.x - cam.x) * sx + (n.pos.z - cam.z) * sz) / (sx * sx + sz * sz || 1), 0, 1.1);
      const off = Math.hypot(cam.x + sx * u - n.pos.x, cam.z + sz * u - n.pos.z);
      const hide = u > 0.05 && u < 0.97 && off < (n.tree ? 2.3 : 1.4);
      const fade = Math.min(1, dt * 9);
      // wächst mit leichtem Überschwingen aus dem Boden
      const k = clamp(n.t / 0.6, 0, 1);
      const pop = 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2;
      if (n.tree) {
        n.model.scale.setScalar(Math.max(0.01, pop));
        const { canopy, trunk } = n.tree;
        canopy.opacity += ((hide ? 0.16 : 1) - canopy.opacity) * fade;
        trunk.opacity += ((hide ? 0.3 : 1) - trunk.opacity) * fade;
        canopy.depthWrite = canopy.opacity > 0.6;
        trunk.depthWrite = trunk.opacity > 0.6;
      } else {
        n.model.position.y = Math.min(0, -2.4 + pop * 2.4) + Math.sin(this.clock * 2 + n.pos.x) * 0.03;
      }
      const beam = (n.beacon.material as THREE.ShaderMaterial).uniforms;
      beam.uTime.value = this.clock;
      // Die Lichtsäule hilft beim Finden – aus der Nähe verschwindet sie fast
      const want = BEAM * (hide ? 0.08 : clamp((n.dist - 3) / 8, 0.12, 1));
      beam.uStrength.value += (want - beam.uStrength.value) * fade;
      n.disc.rotation.y += dt * 0.7;
      lightField.point(n.pos.x, n.pos.y + (n.tree ? 2.6 : 1.3), n.pos.z, def.color, n.tree ? 8 : 6.5, (n.tree ? 1.1 : 1.6) * (0.85 + Math.sin(this.clock * 2.1 + n.pos.x) * 0.15));
      n.halo.opacity += ((hide ? 0.05 : 0.32) - n.halo.opacity) * fade;
      if (n.dist < best) {
        best = n.dist;
        this.near = n;
      }
    }

    if (playing) {
      const byDist = this.nodes.filter((n) => n.t >= 0).sort((a, b) => a.dist - b.dist);
      byDist.forEach((n, i) => i < MARKERS && this.placeMarker(n));
    }

    for (let i = this.leaving.length - 1; i >= 0; i--) {
      const l = this.leaving[i];
      l.t += dt;
      l.group.position.y -= dt * 5;
      l.group.scale.setScalar(Math.max(0.01, 1 - l.t * 1.6));
      if (l.t > 0.6) {
        this.drop(l.group);
        this.leaving.splice(i, 1);
      }
    }

    this.prompt.classList.toggle('hidden', !this.near || !playing || game.supers.active || suppressPrompt);
    if (this.near) {
      const def = material(this.near.kind);
      const html = `<kbd>E</kbd> ${def.name} ${isWood(this.near.kind) ? 'fällen' : 'abbauen'}`;
      if (this.prompt.innerHTML !== html) this.prompt.innerHTML = html;
      if (Math.random() < dt * 14) game.effects.embers(this.near.pos, def.color, 1, 1.4, 2);
    }
  }

  /** Meldet den Wegweiser; Auswahl, Rand und Stapeln übernimmt src/markers.ts. */
  private placeMarker(n: MapNode): void {
    markers.submit(n.marker, n.pos.x, n.pos.y + (n.tree ? 5.4 : 3.2), n.pos.z, n.dist, n.tree ? 1 : 1.25, 7);
  }

  // ============================================================ Minispiele
  /** Öffnet das passende Spiel für das Vorkommen in Reichweite. `done(true)` = per Esc abgebrochen. */
  open(done: (aborted: boolean, finished: boolean, wood: boolean) => void): boolean {
    const node = this.near;
    if (!node) return false;
    const game = this.game;
    const play: Minigame = isWood(node.kind) ? this.woodcutting : this.mining;
    this.active = play;
    this.working = node;
    this.layer.classList.add('hidden');
    play.open(node.kind, nodeYield(game.wave, getDifficulty().loot), (finished, aborted) => {
      this.active = null;
      this.working = null;
      if (finished) {
        game.effects.burst(new THREE.Vector3(node.pos.x, node.pos.y + 1.4, node.pos.z), material(node.kind).color, 40, 9, { up: 1, life: 0.8, size: 0.18, gravity: 6 });
        this.retire(node);
      }
      done(aborted, finished, isWood(node.kind));
    });
    return true;
  }

  /** Läuft die Welt trotz offenem Minispiel weiter? */
  get worldRuns(): boolean {
    return !!this.active?.worldRuns;
  }

  /** …und mit welchem Tempo */
  get worldSpeed(): number {
    return this.active?.worldSpeed ?? 0;
  }

  update(dt: number): void {
    this.active?.update(dt);
  }

  render(renderer: THREE.WebGLRenderer): void {
    this.active?.render(renderer);
  }
}
