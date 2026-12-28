import * as THREE from 'three';
import { getDifficulty } from '../difficulty';
import type { Enemy } from '../enemies';
import type { Game } from '../game';
import type { TerrainField } from '../grass';
import { clamp } from '../math';
import type { Look } from '../render/look';
import type { Landscape } from './kit';
import type { RealmSound } from './sound';

/** Was eine neue Welt liefern muss – Kulisse und Spielregeln. */
export interface RealmHost {
  scene: THREE.Scene;
  addCollider(x: number, z: number, r: number, y0: number, y1: number, air?: boolean): void;
}

export interface RealmScene {
  field: TerrainField;
  /** Lichtstimmung für die Bildkette */
  look: Look;
  /** Himmel, der sich in Metall und Eis spiegelt */
  sky: THREE.Mesh;
  update(dt: number, focus: THREE.Vector3, camera: THREE.Vector3): void;
  /** Stellen, an denen nichts entstehen darf (Lava, Kristalle …) */
  blocked(x: number, z: number, r: number): boolean;
}

export interface Realm {
  readonly land: Landscape;
  build(host: RealmHost): RealmScene;
  rules(game: Game, sound: RealmSound): Rules;
}

export interface Meter {
  label: string;
  /** 0..1 */
  value: number;
  color: string;
  hint?: string;
}

/**
 * Spielregeln einer Welt. Liefert die gemeinsamen Handgriffe: Flächenschaden an
 * Gegnern, Umgebungsschaden am Spieler, Ausweichen der Horde um Gefahren.
 */
export abstract class Rules {
  /** Sekunden bis zum ersten und zwischen den Ereignissen, Dauer */
  abstract readonly first: number;
  abstract readonly every: number;
  abstract readonly duration: number;
  abstract readonly eventName: string;
  abstract readonly eventTip: string;
  /** Restzeit des laufenden Ereignisses */
  eventLeft = 0;

  private tmp = new THREE.Vector3();

  constructor(
    protected game: Game,
    protected sound: RealmSound,
  ) {}

  /** Pro Bild im laufenden Spiel. `dt` ist die (ggf. verlangsamte) Weltzeit. */
  abstract update(dt: number): void;
  /** `seed` (0..1) ist im Koop bei allen gleich */
  abstract startEvent(seed: number): void;
  /** Runde vorbei: alles Flüchtige wegräumen */
  abstract stop(): void;
  /** Objekte, deren Shader vorab übersetzt werden sollen */
  abstract warmup(): THREE.Object3D[];

  /** Ein Gegner wurde getroffen (nicht durch Dauerschaden) */
  struck(_e: Enemy): void {}

  /** Koop: Was der Gastgeber meldet – oder worum ihn ein Gast bittet */
  remote(_what: string, _a: number, _b: number): void {}

  /** Gastgeber: an alle. Gast: Bitte an den Gastgeber */
  protected signal(what: string, a: number, b = 0): void {
    const { coop } = this.game;
    if (!coop) return;
    if (coop.isHost) coop.tell('realm', what, a, b);
    else coop.ask('realm', what, a, b);
  }

  /** Was die Welt den Gegnern antut, rechnet im Koop nur der Gastgeber – sichtbar für alle */
  protected onHorde(fn: () => void, at?: THREE.Vector3): void {
    const { coop } = this.game;
    if (!coop) fn();
    else if (coop.isHost) coop.loud(fn, at);
  }

  /** Nur das eigene Bild: jeder Mitspieler zeigt es selbst */
  protected scenery(fn: () => void, at?: THREE.Vector3): void {
    const { coop } = this.game;
    if (coop) coop.quiet(fn, at);
    else fn();
  }

  /** Um wen sich das Geschehen gerade dreht */
  protected get focus() {
    return this.game.coop ? this.game.coop.anyone : this.game.player;
  }

  meter(): Meter | null {
    return null;
  }

  /** 0..1: wie sehr gerade ein Sturm tobt (Klang) */
  storm(): number {
    return 0;
  }

  // ------------------------------------------------------- Handgriffe
  protected near(x: number, z: number, radius: number): Enemy[] {
    return this.game.enemies.list.filter((e) => !e.gone && !e.dormant && (e.pos.x - x) ** 2 + (e.pos.z - z) ** 2 < (radius + e.radius) ** 2);
  }

  /** Schaden an einem Gegner als Anteil seines Lebens (Bosse viel weniger). */
  protected hit(e: Enemy, frac: number, dirX: number, dirZ: number, knock: number, color: number, launch = 0): void {
    const dmg = e.maxHp * (e.type === 'boss' ? frac * 0.1 : frac);
    this.game.damageEnemy(e, dmg, false, dirX, dirZ, knock, 'super', { bonded: true, kind: 'magic', color, launch, heavy: true, power: 0.8 });
  }

  /** Flächenschaden um einen Punkt; liefert die Zahl der Getroffenen. */
  protected blast(x: number, z: number, radius: number, frac: number, color: number, knock = 8, launch = 0): number {
    const list = this.near(x, z, radius);
    for (const e of list) {
      const dx = e.pos.x - x;
      const dz = e.pos.z - z;
      const l = Math.hypot(dx, dz) || 1;
      this.hit(e, frac, dx / l, dz / l, knock, color, launch);
    }
    return list.length;
  }

  protected playerIn(x: number, z: number, radius: number): boolean {
    const p = this.game.player.pos;
    return (p.x - x) ** 2 + (p.z - z) ** 2 < radius * radius;
  }

  /** Schlag der Umgebung gegen den Spieler (mit kurzer Schonfrist). */
  protected strikePlayer(frac: number): void {
    const p = this.game.player;
    p.takeDamage(p.stats.maxHp * frac * this.threat(), this.game);
  }

  protected threat(): number {
    return clamp(getDifficulty().dmg, 0.4, 1.8);
  }

  /** Dauerschaden der Umgebung: keine Schonfrist, der Sprint trägt aber hindurch. */
  protected erode(frac: number): void {
    const p = this.game.player;
    p.erode(p.stats.maxHp * frac * this.threat(), this.game);
  }

  /**
   * Die Horde läuft lieber um eine Gefahr herum. Weggeschleuderte und taumelnde
   * Gegner fliegen aber hinein – dafür ist sie da.
   * `depth` > 0 bedeutet: so weit steckt der Gegner drin.
   */
  protected steerAround(e: Enemy, cx: number, cz: number, depth: number, dt: number): void {
    if (e.airborne || e.staggerT > 0 || e.stunT > 0 || e.type === 'boss' || e.kb.x * e.kb.x + e.kb.z * e.kb.z > 6) return;
    const dx = e.pos.x - cx;
    const dz = e.pos.z - cz;
    const l = Math.hypot(dx, dz) || 1;
    const nx = dx / l;
    const nz = dz / l;
    const push = Math.min(depth, e.speed * 1.4 * dt);
    const p = this.game.player.pos;
    // am Rand entlang in die Richtung, die näher zum Spieler führt
    const side = -nz * (p.x - e.pos.x) + nx * (p.z - e.pos.z) >= 0 ? 1 : -1;
    e.pos.x += nx * push - nz * side * e.speed * 0.8 * dt;
    e.pos.z += nz * push + nx * side * e.speed * 0.8 * dt;
  }

  protected ground(x: number, z: number): THREE.Vector3 {
    return this.tmp.set(x, this.game.world.heightAt(x, z), z);
  }
}
