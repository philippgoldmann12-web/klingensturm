import * as THREE from 'three';
import type { Enemy } from '../enemies';
import type { Game } from '../game';
import { clamp } from '../math';
import { EnemyRef, type Reader, type Writer } from './codec';

/**
 * Schreibt mit, was die Horde auf dem Rechner des Gastgebers an Effekten,
 * Klängen, Beute und Geschossen auslöst, damit es bei allen Mitspielern im
 * selben Moment der Spielzeit noch einmal abläuft.
 *
 * Dafür liegt vor `effects`, `audio`, `ui` und `pickups` je eine dünne Hülle.
 * Nur was hier in der Liste steht, reist über die Leitung – und nur das wird
 * auf der anderen Seite ausgeführt.
 */

const LIST = {
  effects: ['emit', 'burst', 'sparks', 'glint', 'glow', 'embers', 'dust', 'smoke', 'impact', 'ichor', 'soul', 'explosion', 'shards', 'trail', 'ring', 'slash', 'telegraph', 'beam', 'portal', 'flashLight', 'bolt'],
  shapes: ['arc', 'streak', 'shock', 'warn'],
  decals: ['add'],
  debris: ['chunk'],
  ribbons: ['path', 'comet'],
  audio: [
    'tone', 'noise', 'motif', 'swing', 'heavySwing', 'swordHit', 'crit', 'charged', 'bowDraw', 'bowShoot', 'arrowHit', 'enemyDie', 'thud', 'warn', 'explosion', 'frost', 'thunder', 'dash', 'levelUp', 'waveStart',
    'bossSpawn', 'bossSlam', 'enemySwing', 'tickBeep', 'mimicReveal', 'coin', 'coins', 'goblinLaugh', 'laserCharge', 'laserLock', 'laserFire', 'slimeSplit', 'roar', 'chainHit', 'chainSnap', 'rumble', 'erupt', 'drum',
    'vortex', 'chant', 'raise', 'superImpact', 'bladeRelease', 'shatter', 'beamTick', 'voidPulse', 'skyThunder',
  ],
  ui: ['banner', 'announce', 'spawnDamageText'],
  pickups: ['spawnLoot', 'spawnOrb', 'spawnXpBurst'],
  game: ['shake', 'kick', 'punch', 'screenFlash', 'spawnEnemyProjectile'],
} as const;

type Path = keyof typeof LIST;
const PATHS = Object.keys(LIST) as Path[];

/** Kleinkram, der bei Gedränge zuerst entfällt */
const MINOR = new Set(['emit', 'embers', 'dust', 'glow', 'trail', 'smoke', 'chunk', 'sparks']);

export const enum Tape {
  /** nur abspielen (alles, was den eigenen Helden betrifft) */
  Play,
  /** abspielen und mitschreiben */
  Record,
  /** weder noch (Treffer eines Gastes: sein Abbild zeigt sie schon) */
  Mute,
}

/** Wie laut und heftig etwas aus dieser Entfernung noch ankommt */
export function falloff(d: number): number {
  return clamp(1 - (d - 16) / 34, 0, 1);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export class Recorder {
  mode: Tape = Tape.Play;
  /** wo das Mitgeschriebene gerade passiert (Klang und Wackeln werden mit der Entfernung schwächer) */
  source: THREE.Vector3 | null = null;
  /** Lautstärke fremder Helden: der eigene soll herausstechen */
  gain = 1;
  /** Ablage der laufenden Mitschrift, null = niemand hört zu */
  out: Writer | null = null;
  count = 0;
  private real: Record<Path, Any>;
  private gates = new Map<string, number>();

  constructor(
    private game: Game,
    /** Kennzeichen eines Fx-Eintrags */
    private code: number,
  ) {
    const g = game as Any;
    this.real = { effects: g.effects, shapes: g.effects.shapes, decals: g.effects.decals, debris: g.effects.debris, ribbons: g.effects.ribbons, audio: g.audio, ui: g.ui, pickups: g.pickups, game: g };
    g.effects = this.shell('effects', { shapes: this.shell('shapes'), decals: this.shell('decals'), debris: this.shell('debris'), ribbons: this.shell('ribbons') });
    g.audio = this.shell('audio', {
      // die Sperre gegen Lärm hängt am Ton des Gastgebers – beim Mitschreiben zählt nur die Zeit
      gate: (key: string, gap: number): boolean => {
        if (this.mode !== Tape.Record) return this.real.audio.gate(key, gap);
        const now = performance.now();
        if (now - (this.gates.get(key) ?? -1e9) < gap * 1000) return false;
        this.gates.set(key, now);
        return true;
      },
    });
    g.ui = this.shell('ui');
    g.pickups = this.shell('pickups');
    for (const m of LIST.game) g[m] = this.wrap('game', m, Object.getPrototypeOf(g)[m].bind(g));
  }

  /** Alles zurück auf Einzelspieler */
  dispose(): void {
    const g = this.game as Any;
    for (const k of ['effects', 'audio', 'ui', 'pickups'] as const) g[k] = this.real[k];
    for (const m of LIST.game) delete g[m];
    this.real.audio.near = 1;
  }

  private shell(path: Path, extra: Record<string, unknown> = {}): Any {
    const real = this.real[path];
    const s = Object.create(real);
    // auch die übrigen Methoden arbeiten auf dem Original
    for (const m of Object.getOwnPropertyNames(Object.getPrototypeOf(real))) {
      const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(real), m)!;
      if (m !== 'constructor' && typeof d.value === 'function') s[m] = d.value.bind(real);
    }
    for (const m of LIST[path]) s[m] = this.wrap(path, m, s[m]);
    for (const k in extra) Object.defineProperty(s, k, { value: extra[k] });
    // Felder landen beim Original, nicht in der Hülle
    return new Proxy(s, {
      set: (_, k, v) => {
        real[k] = v;
        return true;
      },
    });
  }

  private wrap(path: Path, m: string, call: (...a: Any[]) => Any): (...a: Any[]) => Any {
    const p = PATHS.indexOf(path);
    const i = (LIST[path] as readonly string[]).indexOf(m);
    const minor = MINOR.has(m);
    const felt = path === 'audio' || m === 'shake' || m === 'kick' || m === 'punch' || m === 'screenFlash';
    const real = path === 'audio' ? this.real.audio : null;
    return (...a: Any[]) => {
      if (this.mode === Tape.Mute) return;
      if (this.mode === Tape.Record && this.out && !(minor && this.count > 46) && this.count < 220) this.write(this.out, p, i, a, felt);
      if (!felt || !this.source) return call(...a);
      const near = falloff(this.distance(this.source)) * this.gain;
      if (near < 0.04) return;
      if (real) {
        real.near = near;
        call(...a);
        real.near = 1;
      } else call(...scaled(m, a, near));
    };
  }

  private distance(p: THREE.Vector3): number {
    const h = this.game.player.pos;
    return Math.hypot(p.x - h.x, p.z - h.z);
  }

  // ------------------------------------------------------------ Mitschreiben
  private write(w: Writer, path: number, method: number, args: Any[], felt: boolean): void {
    this.count++;
    w.u8(this.code);
    w.u8(path);
    w.u8(method);
    w.u8((felt && this.source ? 128 : 0) | args.length);
    if (felt && this.source) {
      w.i16(this.source.x * 100);
      w.i16(this.source.z * 100);
    }
    for (const a of args) w.value(a && typeof a === 'object' && a.follow ? { ...a, follow: this.anchor(a.follow) } : a);
  }

  private anchor(p: THREE.Vector3): unknown {
    for (const e of this.game.enemies.list) if (e.pos === p) return new EnemyRef(e.id);
    return p;
  }

  // ------------------------------------------------------------ Abspielen
  /** Liest einen Fx-Eintrag (nach dem Kennzeichen); der Rückgabewert spielt ihn ab. */
  static read(r: Reader): { path: number; method: number; at: THREE.Vector3 | null; args: unknown[] } {
    const path = r.u8();
    const method = r.u8();
    const n = r.u8();
    const at = n & 128 ? new THREE.Vector3(r.i16() / 100, 0, r.i16() / 100) : null;
    const args: unknown[] = [];
    for (let i = 0; i < (n & 127); i++) args.push(r.value());
    return { path, method, at, args };
  }

  play(ev: { path: number; method: number; at: THREE.Vector3 | null; args: unknown[] }, enemy: (id: number) => Enemy | undefined): void {
    const path = PATHS[ev.path];
    const m = path && (LIST[path] as readonly string[])[ev.method];
    if (!m) return;
    const args = ev.args;
    // fern vom Geschehen: nicht sichtbar, also gar nicht erst anfangen
    if (path === 'effects' || path === 'shapes' || path === 'ribbons') {
      const p = args[0];
      if (p instanceof THREE.Vector3 && this.distance(p) > 85) return;
    }
    for (const a of args) {
      if (!a || typeof a !== 'object') continue;
      const o = a as Any;
      if (o.follow instanceof EnemyRef) o.follow = enemy(o.follow.id)?.pos;
    }
    const shell = path === 'game' ? (this.game as Any) : path === 'effects' || path === 'audio' || path === 'ui' || path === 'pickups' ? (this.game as Any)[path] : (this.game.effects as Any)[path];
    this.source = ev.at;
    try {
      shell[m](...args);
    } finally {
      this.source = null;
    }
  }

  /** Führt `fn` in einer anderen Betriebsart aus */
  during<T>(mode: Tape, fn: () => T, source: THREE.Vector3 | null = this.source): T {
    const before = this.mode;
    const at = this.source;
    this.mode = mode;
    this.source = source;
    try {
      return fn();
    } finally {
      this.mode = before;
      this.source = at;
    }
  }
}

function scaled(m: string, a: Any[], k: number): Any[] {
  if (k >= 1) return a;
  const out = [...a];
  const i = m === 'kick' ? 3 : m === 'screenFlash' ? 1 : 0;
  if (typeof out[i] === 'number') out[i] *= k;
  return out;
}
