import * as THREE from 'three';
import type { Enemy, EnemyType } from '../enemies';
import type { AICtx, Behaviour, Steer } from '../enemyAI';
import type { Game } from '../game';
import { TAU } from '../math';
import type { MatId } from '../meta';
import type { BossModelId } from './models';

/**
 * Gemeinsames Gerüst der Bosskämpfe: Jeder Angriff ist ein kleines Drehbuch
 * (Generator) – ansagen, ausführen, erholen. Phasenwechsel brechen das laufende
 * Drehbuch ab, machen den Boss kurz unverwundbar und starten eine eigene Szene.
 */

export type BossId = 'demon' | 'grollhorn' | 'glockner' | 'spiegel' | 'sternwart';

export interface BossStats {
  hp: number;
  speed: number;
  damage: number;
  radius: number;
  height: number;
  mass: number;
  color: number;
  ichor: number;
}

export interface BossDef {
  id: BossId;
  /** Name auf der Lebensleiste */
  name: string;
  title: string;
  /** ein Satz, der den Kniff verrät */
  hint: string;
  /** CSS-Farbe für Titelkarte und Leiste */
  css: string;
  stats: BossStats;
  /** Lebensanteile, bei denen die nächste Phase beginnt (absteigend) */
  phases: number[];
  model: BossModelId | null;
  behaviour: Behaviour | null;
  /** Zusatzbeute neben Stahl, Glas und Dämonenkernen */
  loot: [MatId, number][];
}

export type Script = Generator<void, void, void>;

/** Zustand eines laufenden Kampfes, liegt in `enemy.mem.brain` */
export interface Brain {
  e: Enemy;
  game: Game;
  /** Zeitschritt des Bosses (0 während einer Lähmung) */
  dt: number;
  /** echter Weltschritt */
  worldDt: number;
  px: number;
  pz: number;
  dist: number;
  /** Phase ab 1 */
  phase: number;
  /** Bewegungswunsch dieses Frames */
  mx: number;
  mz: number;
  speed: number;
  face: number;
  run: Script | null;
  introDone: boolean;
  transitioning: boolean;
  /** Pose für die Animation: was tut er gerade, und wie weit (0..1) */
  pose: string;
  k: number;
  /** Sekunden seit dem letzten Angriff jeder Art (Abwechslung) */
  last: string;
  /** Aufräumen, wenn der Boss fällt oder verschwindet */
  cleanup: (() => void)[];
}

export interface BossScript {
  init?(b: Brain, scene: THREE.Scene): void;
  intro(b: Brain): Script;
  /** Szene beim Wechsel in Phase `b.phase` */
  transition(b: Brain): Script;
  /** nächster Angriff samt Erholung */
  attack(b: Brain): Script;
  animate(b: Brain, dt: number): void;
  /** Angriff mit dem Körper, der gleich trifft (für das perfekte Ausweichen) */
  threatens?(b: Brain, px: number, pz: number): boolean;
}

const STEER: Steer = { mx: 0, mz: 0, speed: 0, attack: false, face: 0 };

export function bossBehaviour(script: BossScript): Behaviour {
  return {
    init(e, scene) {
      const b: Brain = {
        e,
        game: null as unknown as Game,
        dt: 0,
        worldDt: 0,
        px: 0,
        pz: 0,
        dist: 10,
        phase: 1,
        mx: 0,
        mz: 0,
        speed: 0,
        face: 0,
        run: null,
        introDone: false,
        transitioning: false,
        pose: 'idle',
        k: 0,
        last: '',
        cleanup: [],
      };
      e.mem.brain = b;
      e.shielded = true;
      script.init?.(b, scene);
    },
    think(e, dt, game, c: AICtx) {
      const b = e.mem.brain as Brain;
      b.game = game;
      b.worldDt = dt;
      b.dt = dt * c.statusSpeed;
      b.px = c.px;
      b.pz = c.pz;
      b.dist = c.dist;
      b.speed = 0;
      b.face = e.group.rotation.y;

      // Phasengrenze erreicht: laufenden Angriff abbrechen
      if (b.introDone && !b.transitioning && e.mem.phaseUp) {
        e.mem.phaseUp = false;
        b.run?.return(undefined);
        b.run = null;
        b.phase = (e.mem.phase as number) ?? b.phase + 1;
        b.transitioning = true;
      }
      if (!b.run) b.run = !b.introDone ? script.intro(b) : b.transitioning ? script.transition(b) : script.attack(b);
      if (b.run.next().done) {
        b.run = null;
        if (!b.introDone) {
          b.introDone = true;
          e.shielded = false;
        } else if (b.transitioning) {
          b.transitioning = false;
          e.shielded = false;
        }
        b.pose = 'idle';
      }
      STEER.mx = b.mx;
      STEER.mz = b.mz;
      STEER.speed = b.speed;
      STEER.face = b.face;
      return STEER;
    },
    threatens(e, px, pz) {
      const b = e.mem.brain as Brain | undefined;
      return !!b && !!script.threatens?.(b, px, pz);
    },
    animate(e, dt) {
      script.animate(e.mem.brain as Brain, dt);
      return true;
    },
  };
}

/** Aufräumen (Säulen, Spiegelbilder …) – genau einmal */
export function disposeBrain(e: Enemy): void {
  const b = e.mem.brain as Brain | undefined;
  if (!b) return;
  b.run?.return(undefined);
  b.run = null;
  for (const fn of b.cleanup.splice(0)) fn();
}

// ------------------------------------------------------------ Drehbuch-Bausteine
/** Wartet `t` Sekunden; `each` bekommt den Fortschritt 0..1 */
export function* wait(b: Brain, t: number, each?: (k: number) => void): Script {
  let left = t;
  while (left > 0) {
    left -= b.dt;
    each?.(1 - Math.max(0, left) / t);
    yield;
  }
}

export function yawTo(e: Enemy, x: number, z: number): number {
  return Math.atan2(x - e.pos.x, z - e.pos.z);
}

/** Blickrichtung mit begrenzter Drehgeschwindigkeit nachführen */
export function turnTo(b: Brain, yaw: number, rate: number): number {
  const cur = b.e.group.rotation.y;
  const diff = Math.atan2(Math.sin(yaw - cur), Math.cos(yaw - cur));
  b.face = cur + Math.max(-rate * b.dt, Math.min(rate * b.dt, diff));
  return diff;
}

/** Auf den Spieler zugehen, bis `near` erreicht ist */
export function approach(b: Brain, near: number, speedMul = 1, turn = 3.2): void {
  turnTo(b, yawTo(b.e, b.px, b.pz), turn);
  if (b.dist > near && b.dt > 0) {
    const d = Math.hypot(b.px - b.e.pos.x, b.pz - b.e.pos.z) || 1;
    b.mx = (b.px - b.e.pos.x) / d;
    b.mz = (b.pz - b.e.pos.z) / d;
    b.speed = b.e.speed * speedMul;
    b.pose = 'walk';
  } else b.pose = 'idle';
}

/** Kurze Atempause, in der er langsam nachsetzt – das Fenster für Treffer */
export function* recover(b: Brain, t: number, near = 6, speedMul = 0.8): Script {
  let left = t;
  while (left > 0) {
    left -= b.dt;
    approach(b, near, speedMul, 2.2);
    yield;
  }
}

/** Gewichtete Wahl, ohne denselben Angriff zweimal hintereinander */
export function choose(b: Brain, options: [string, number][]): string {
  const list = options.filter(([id, w]) => w > 0 && (id !== b.last || options.length === 1));
  const total = list.reduce((s, [, w]) => s + w, 0);
  let roll = Math.random() * total;
  for (const [id, w] of list) {
    roll -= w;
    if (roll <= 0) {
      b.last = id;
      return id;
    }
  }
  b.last = list[0]?.[0] ?? options[0][0];
  return b.last;
}

/** Diener rufen, mit Portalen im Kreis */
export function summon(b: Brain, type: EnemyType, count: number, radius: number): Enemy[] {
  const out: Enemy[] = [];
  const off = Math.random() * TAU;
  for (let i = 0; i < count; i++) {
    const a = off + (i / count) * TAU;
    const pos = new THREE.Vector3(b.e.pos.x + Math.sin(a) * radius, 0, b.e.pos.z + Math.cos(a) * radius);
    b.game.world.resolve(pos, 0.6);
    pos.y = b.game.world.heightAt(pos.x, pos.z);
    out.push(b.game.spawnEnemyAt(type, pos, {}, true));
  }
  return out;
}

/** Ruhiger Punkt für die Animation: Winkel weich nachführen */
export function ease(o: THREE.Object3D | undefined, axis: 'x' | 'y' | 'z', target: number, rate: number, dt: number): void {
  if (!o) return;
  o.rotation[axis] += (target - o.rotation[axis]) * (1 - Math.exp(-rate * dt));
}
