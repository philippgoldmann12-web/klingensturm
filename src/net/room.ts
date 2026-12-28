import type { DifficultyId } from '../difficulty';
import { difficultyById, DIFFICULTIES } from '../difficulty';
import { HEROES, type HeroId } from '../heroes';
import { WEAPONS } from '../weapons';
import { isWorldId, type WorldId } from '../worlds/defs';
import { pack, unpack } from './codec';
import type { Link } from './link';
import { hostRoom, joinRoom, newCode, type Host, type SignalState } from './signal';

/**
 * Der Raum: wer mitspielt, welche Welt und Stufe gilt, und der Verteiler für
 * alle Nachrichten. Alle Gäste hängen am Gastgeber; er reicht weiter, was die
 * Gäste einander zu sagen haben.
 */

export const MAX_PLAYERS = 4;
/** Farben der Mitspieler, in Beitrittsreihenfolge */
export const TEAM_COLORS = ['#ffcf6b', '#6fd3ff', '#8dffa0', '#ff8fd0'];
/** Beide Seiten müssen dasselbe Spiel geladen haben */
export const BUILD = `3:${import.meta.env.DEV ? 'dev' : (import.meta.url.split('/').pop() ?? '')}`;

/** Nachrichtenarten (erstes Byte); das zweite Byte nennt den Absender */
export const enum Kind {
  /** Raumverwaltung */
  Lobby = 1,
  /** Heldenereignisse, sicher, geht an alle anderen */
  HeroEvents = 2,
  /** Heldenstand, schnell, geht an alle anderen */
  HeroState = 3,
  /** Weltereignisse vom Gastgeber */
  WorldEvents = 4,
  /** Gegnerstand vom Gastgeber */
  WorldState = 5,
  /** Treffer und Wünsche an den Gastgeber */
  ToHost = 6,
}

export interface Member {
  id: number;
  name: string;
  hero: HeroId;
  /** Nah- und Fernwaffe, mit denen er antritt */
  arms: string[];
  ready: boolean;
  /** Umlaufzeit zum Gastgeber (ms) */
  ping: number;
}

export type RoomState = 'open' | 'run' | 'over';

export interface RoomInfo {
  world: WorldId;
  difficulty: DifficultyId;
  state: RoomState;
}

export type JoinFailure = 'none' | 'blocked' | 'full' | 'version' | 'cancelled';

interface Seat {
  member: Member;
  link: Link;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : '');

export function cleanName(v: unknown): string {
  return str(v, 16) || 'Recke';
}

/** Nur ein Paar, das dieses Spiel auch kennt */
function armsOf(v: unknown): string[] {
  const pair = Array.isArray(v) ? v : [];
  return (['melee', 'ranged'] as const).map((cat, i) => WEAPONS.find((w) => w.id === pair[i] && w.cat === cat)?.id ?? (i ? 'bow' : 'sword'));
}

/** Wie man sich im Raum vorstellt */
export interface Card {
  name: string;
  hero: HeroId;
  arms: string[];
}

const heroOf = (v: unknown): HeroId => (HEROES.some((h) => h.id === v) ? (v as HeroId) : 'ritter');

export class Room {
  readonly members = new Map<number, Member>();
  info: RoomInfo;
  me: Member;
  /** Vermittlung (nur Gastgeber) */
  signal: SignalState = 'weg';

  onChange: () => void = () => {};
  onInfo: (before: RoomInfo) => void = () => {};
  onLeft: (m: Member) => void = () => {};
  onJoined: (m: Member) => void = () => {};
  onStart: () => void = () => {};
  /** Spielnachricht; `from` ist die Nummer des Mitspielers */
  onGame: (kind: Kind, from: number, body: Uint8Array) => void = () => {};
  /** `lost` = Verbindung abgerissen, vielleicht klappt es noch einmal */
  onEnd: (reason: string, lost: boolean) => void = () => {};

  private seats = new Map<number, Seat>();
  private hostLink: Link | null = null;
  private host: Host | null = null;
  private ended = false;
  private pingT = 0;

  private constructor(
    readonly isHost: boolean,
    readonly code: string,
    me: Member,
    info: RoomInfo,
  ) {
    this.me = me;
    this.info = info;
    this.members.set(me.id, me);
  }

  // ------------------------------------------------------------ Gründen und Beitreten
  static async create(card: Card, info: RoomInfo, code = newCode()): Promise<Room> {
    const r = new Room(true, code, { ...card, id: 0, name: cleanName(card.name), ready: true, ping: 0 }, info);
    r.host = await hostRoom(code, (l) => r.welcome(l), (s) => {
      r.signal = s;
      r.onChange();
    });
    r.pingT = window.setInterval(() => r.sharePings(), 2000);
    return r;
  }

  static async join(code: string, card: Card, patient: boolean, cancelled: () => boolean): Promise<Room | { failed: JoinFailure }> {
    let link: Link;
    try {
      link = await joinRoom(code, patient, cancelled);
    } catch (e) {
      return { failed: cancelled() ? 'cancelled' : ((e as { kind?: JoinFailure }).kind ?? 'blocked') };
    }
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        link.close();
        resolve({ failed: 'blocked' });
      }, 9000);
      link.onClose = () => {
        window.clearTimeout(timer);
        resolve({ failed: 'blocked' });
      };
      link.onData = (b, fast) => {
        if (fast || b[0] !== Kind.Lobby) return;
        const m = Room.read(b.subarray(2));
        if (!m) return;
        if (m.k === 'no') {
          window.clearTimeout(timer);
          link.onClose = null;
          link.close();
          resolve({ failed: m.why === 'full' || m.why === 'version' ? m.why : 'blocked' });
          return;
        }
        if (m.k !== 'hi') return;
        window.clearTimeout(timer);
        const id = Number(m.you) | 0;
        const r = new Room(false, code, { ...card, id, name: cleanName(card.name), ready: false, ping: link.rtt }, Room.readInfo(m.info));
        r.hostLink = link;
        r.takeRoster(m.all);
        link.onData = (d) => r.fromHost(d);
        link.onClose = (why) => r.end(why || 'Der Gastgeber ist weg', true);
        resolve(r);
      };
      link.send(Room.lobby(0, { k: 'hello', build: BUILD, ...card }));
    });
  }

  // ------------------------------------------------------------ Nachrichten bauen und lesen
  private static lobby(from: number, m: Record<string, unknown>): Uint8Array {
    const p = pack(m);
    const b = new Uint8Array(p.length + 2);
    b[0] = Kind.Lobby;
    b[1] = from;
    b.set(p, 2);
    return b;
  }

  private static read(b: Uint8Array): Record<string, unknown> | null {
    try {
      const v = unpack(b);
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  private static readInfo(v: unknown): RoomInfo {
    const o = (v ?? {}) as Record<string, unknown>;
    const world = String(o.world);
    return {
      world: isWorldId(world) ? world : 'zwielicht',
      difficulty: difficultyById(String(o.difficulty))?.id ?? DIFFICULTIES[2].id,
      state: o.state === 'run' || o.state === 'over' ? o.state : 'open',
    };
  }

  private roster(): unknown[] {
    return [...this.members.values()].map((m) => [m.id, m.name, m.hero, m.ready, Math.round(m.ping), m.arms]);
  }

  private takeRoster(v: unknown): void {
    if (!Array.isArray(v)) return;
    const seen = new Set<number>();
    for (const row of v.slice(0, MAX_PLAYERS)) {
      if (!Array.isArray(row)) continue;
      const id = Number(row[0]) | 0;
      seen.add(id);
      const m = { id, name: cleanName(row[1]), hero: heroOf(row[2]), ready: !!row[3], ping: Number(row[4]) || 0, arms: armsOf(row[5]) };
      const old = this.members.get(id);
      if (id === this.me.id) {
        this.me.ping = m.ping;
        this.members.set(id, this.me);
      } else if (old) Object.assign(old, m);
      else {
        this.members.set(id, m);
        this.onJoined(m);
      }
    }
    for (const [id, m] of this.members) {
      if (seen.has(id) || id === this.me.id) continue;
      this.members.delete(id);
      this.onLeft(m);
    }
    this.onChange();
  }

  // ------------------------------------------------------------ Gastgeber
  private welcome(link: Link): void {
    let seat: Seat | null = null;
    link.onClose = () => {
      if (!seat || this.ended) return;
      this.seats.delete(seat.member.id);
      this.members.delete(seat.member.id);
      this.onLeft(seat.member);
      this.shareRoster();
    };
    link.onData = (b, fast) => {
      if (this.ended || b.length < 2) return;
      if (seat) {
        this.fromGuest(seat, b, fast);
        return;
      }
      if (b[0] !== Kind.Lobby) return;
      const m = Room.read(b.subarray(2));
      if (!m || m.k !== 'hello') return;
      const refuse = (why: string) => {
        link.send(Room.lobby(0, { k: 'no', why }));
        window.setTimeout(() => link.close(), 1500);
      };
      if (m.build !== BUILD) return refuse('version');
      if (this.members.size >= MAX_PLAYERS) return refuse('full');
      let id = 1;
      while (this.members.has(id)) id++;
      const member: Member = { id, name: this.freeName(cleanName(m.name)), hero: heroOf(m.hero), arms: armsOf(m.arms), ready: false, ping: link.rtt };
      seat = { member, link };
      this.seats.set(id, seat);
      this.members.set(id, member);
      link.send(Room.lobby(0, { k: 'hi', you: id, info: this.info, all: this.roster() }));
      this.onJoined(member);
      this.shareRoster();
    };
  }

  private freeName(name: string): string {
    const taken = new Set([...this.members.values()].map((m) => m.name));
    if (!taken.has(name)) return name;
    for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`;
  }

  private fromGuest(seat: Seat, b: Uint8Array, fast: boolean): void {
    // der Absender steht fest, egal was in der Nachricht steht
    b[1] = seat.member.id;
    if (b[0] === Kind.Lobby) {
      const m = Room.read(b.subarray(2));
      if (m?.k === 'me') {
        seat.member.name = cleanName(m.name) === seat.member.name ? seat.member.name : this.freeName(cleanName(m.name));
        seat.member.hero = heroOf(m.hero);
        seat.member.arms = armsOf(m.arms);
        seat.member.ready = !!m.ready;
        this.shareRoster();
      } else if (m?.k === 'bye') seat.link.close();
      return;
    }
    if (b[0] === Kind.HeroEvents || b[0] === Kind.HeroState) {
      for (const o of this.seats.values()) {
        if (o === seat) continue;
        if (fast) o.link.fast(b);
        else o.link.send(b);
      }
      this.onGame(b[0], seat.member.id, b.subarray(2));
    } else if (b[0] === Kind.ToHost) this.onGame(b[0], seat.member.id, b.subarray(2));
  }

  private tell(m: Record<string, unknown>): void {
    const b = Room.lobby(0, m);
    for (const s of this.seats.values()) s.link.send(b);
  }

  private shareRoster(): void {
    this.tell({ k: 'all', all: this.roster() });
    this.onChange();
  }

  private sharePings(): void {
    if (!this.seats.size) return;
    for (const s of this.seats.values()) s.member.ping = s.link.rtt;
    this.shareRoster();
  }

  setInfo(patch: Partial<RoomInfo>): void {
    if (!this.isHost) return;
    const before = this.info;
    this.info = { ...before, ...patch };
    this.tell({ k: 'info', info: this.info });
    this.onInfo(before);
    this.onChange();
  }

  start(): void {
    if (!this.isHost) return;
    this.info = { ...this.info, state: 'run' };
    this.tell({ k: 'go', info: this.info });
    this.onStart();
  }

  get everyoneReady(): boolean {
    for (const m of this.members.values()) if (!m.ready) return false;
    return true;
  }

  // ------------------------------------------------------------ Gast
  private fromHost(b: Uint8Array): void {
    if (this.ended || b.length < 2) return;
    if (b[0] !== Kind.Lobby) {
      this.onGame(b[0], b[1], b.subarray(2));
      return;
    }
    const m = Room.read(b.subarray(2));
    if (!m) return;
    if (m.k === 'all') this.takeRoster(m.all);
    else if (m.k === 'info' || m.k === 'go') {
      const before = this.info;
      this.info = Room.readInfo(m.info);
      if (m.k === 'info') this.onInfo(before);
      else this.onStart();
      this.onChange();
    } else if (m.k === 'bye') this.end(str(m.why, 80) || 'Der Gastgeber hat den Raum geschlossen', false);
  }

  /** Eigene Angaben ändern (Name, Held, bereit). */
  setMe(patch: Partial<Card & { ready: boolean }>): void {
    Object.assign(this.me, patch);
    this.me.name = cleanName(this.me.name);
    if (this.isHost) this.shareRoster();
    else this.hostLink?.send(Room.lobby(this.me.id, { k: 'me', name: this.me.name, hero: this.me.hero, arms: this.me.arms, ready: this.me.ready }));
    this.onChange();
  }

  // ------------------------------------------------------------ Spielnachrichten
  /** An alle (Gastgeber) bzw. an den Gastgeber (Gast), der Heldennachrichten weiterreicht. */
  send(kind: Kind, body: Uint8Array, fast = false, only?: number): void {
    const b = new Uint8Array(body.length + 2);
    b[0] = kind;
    b[1] = this.me.id;
    b.set(body, 2);
    if (this.isHost) {
      for (const [id, s] of this.seats) {
        if (only !== undefined && id !== only) continue;
        if (fast) s.link.fast(b);
        else s.link.send(b);
      }
    } else if (fast) this.hostLink?.fast(b);
    else this.hostLink?.send(b);
  }

  /** Umlaufzeit zu dem Ende, mit dem man selbst verbunden ist */
  rttTo(id: number): number {
    if (this.isHost) return this.seats.get(id)?.link.rtt ?? 60;
    return this.hostLink?.rtt ?? 60;
  }

  // ------------------------------------------------------------ Ende
  private end(why: string, lost: boolean): void {
    if (this.ended) return;
    this.ended = true;
    window.clearInterval(this.pingT);
    this.host?.close();
    this.onEnd(why, lost);
  }

  /** Die Seite geht zu: alle Leitungen sofort kappen, damit die anderen es gleich merken */
  vanish(): void {
    if (this.ended) return;
    this.ended = true;
    window.clearInterval(this.pingT);
    for (const s of this.seats.values()) s.link.close();
    this.hostLink?.close();
    this.host?.close();
  }

  leave(why = ''): void {
    if (this.ended) return;
    this.ended = true;
    window.clearInterval(this.pingT);
    if (this.isHost) this.tell({ k: 'bye', why });
    else this.hostLink?.send(Room.lobby(this.me.id, { k: 'bye' }));
    const links = [...this.seats.values()].map((s) => s.link);
    if (this.hostLink) links.push(this.hostLink);
    // die letzte Nachricht soll noch hinausgehen
    window.setTimeout(() => {
      for (const l of links) l.close();
      this.host?.close();
    }, 250);
  }
}
