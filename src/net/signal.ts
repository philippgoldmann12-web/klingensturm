import type { DataConnection, Peer as PeerType } from 'peerjs';
import { Link } from './link';

/**
 * Zusammenfinden über den Raumcode. Das Spiel hat keinen eigenen Server: Zwei
 * voneinander unabhängige, öffentliche Vermittler stellen nur den ersten
 * Kontakt her, danach reden die Browser direkt miteinander. Fällt einer aus,
 * springt der andere ein. Nach außen geht nur ein Hash des Codes.
 */

const ICE: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }],
};

/** ohne Verwechsler (0/O, 1/I/L …) */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 5;

export function newCode(): string {
  const r = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
  return [...r].map((v) => LETTERS[v % LETTERS.length]).join('');
}

export function cleanCode(s: string): string {
  return [...s.toUpperCase()].filter((c) => LETTERS.includes(c)).join('').slice(0, CODE_LENGTH);
}

async function hash(code: string): Promise<string> {
  const text = `r1/${code}`;
  // ohne https (Test im eigenen Netz) gibt es kein `crypto.subtle`
  if (!crypto.subtle) {
    return [1, 2, 3, 4]
      .map((seed) => {
        let h = 0x811c9dc5 ^ (seed * 0x9e3779b1);
        for (let i = 0; i < text.length * 8; i++) h = Math.imul(h ^ text.charCodeAt(i % text.length), 0x01000193);
        return ((h ^ (h >>> 15)) >>> 0).toString(16).padStart(8, '0');
      })
      .join('');
  }
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(b)].slice(0, 14).map((x) => x.toString(16).padStart(2, '0')).join('');
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

export interface Host {
  /** Vermittlung beenden; bestehende Verbindungen bleiben */
  close(): void;
}

export type SignalState = 'ok' | 'teilweise' | 'weg';

// ---------------------------------------------------------------- Gastgeber
export async function hostRoom(code: string, onLink: (l: Link) => void, onState: (s: SignalState) => void): Promise<Host> {
  const id = await hash(code);
  let closed = false;
  let first = false;
  let second = false;
  let tries = 0;
  const tell = () => !closed && onState(first && second ? 'ok' : first || second ? 'teilweise' : 'weg');

  let peer: PeerType | null = null;
  const openFirst = async () => {
    try {
      const { Peer } = await import('peerjs');
      if (closed) return;
      const p = new Peer(id, { config: ICE, debug: 0 });
      peer = p;
      p.on('open', () => {
        first = true;
        tries = 0;
        tell();
      });
      p.on('connection', (c: DataConnection) => {
        // erst wenn der eigene Kanal steht, ist die Verbindung wirklich da
        c.on('open', () => onLink(new Link(c.peerConnection, () => c.close(), true)));
      });
      p.on('disconnected', () => {
        first = false;
        tell();
        if (!closed && !p.destroyed) window.setTimeout(() => !closed && !p.destroyed && p.reconnect(), 1500 + tries++ * 1500);
      });
      p.on('error', (e: Error & { type?: string }) => {
        if (closed || e.type === 'peer-unavailable') return;
        first = false;
        tell();
        // nach einem Neuladen gilt die alte Anmeldung noch ein paar Sekunden
        if (e.type === 'unavailable-id' || e.type === 'server-error' || e.type === 'network' || e.type === 'socket-error') {
          p.destroy();
          window.setTimeout(() => !closed && void openFirst(), Math.min(12000, 1500 + tries++ * 1500));
        }
      });
    } catch {
      first = false;
      tell();
    }
  };

  let leave: (() => void) | null = null;
  const used = new Set<RTCPeerConnection>();
  const openSecond = async () => {
    try {
      const { joinRoom } = await import('trystero');
      if (closed) return;
      const room = joinRoom({ appId: 'r1', rtcConfig: ICE }, id);
      room.onPeerJoin(({ peerId }) => {
        const pc = room.getPeers()[peerId]?.connection;
        if (!pc) return;
        const l = new Link(pc, undefined, true);
        used.add(pc);
        onLink(l);
      });
      leave = () => void room.leave();
      second = true;
      tell();
    } catch {
      second = false;
      tell();
    }
  };
  void openFirst();
  void openSecond();
  await sleep(0);

  return {
    close: () => {
      closed = true;
      // Trystero reißt beim Verlassen seine Verbindungen mit – dann lieber offen lassen
      const busy = [...used].some((pc) => pc.connectionState === 'connected');
      if (!busy) leave?.();
      const p = peer;
      if (p && !p.destroyed) {
        // disconnect() meldet nur beim Vermittler ab, die Leitungen bleiben
        if (Object.keys((p as unknown as { connections: object }).connections ?? {}).length) p.disconnect();
        else p.destroy();
      }
    },
  };
}

// ---------------------------------------------------------------------- Gast
export class JoinError extends Error {
  constructor(readonly kind: 'none' | 'blocked') {
    super(kind);
  }
}

/**
 * Sucht den Raum über beide Vermittler; der erste Treffer gewinnt. `patient`:
 * Den Raum gab es eben noch, der Gastgeber lädt vielleicht nur gerade neu.
 */
export async function joinRoom(code: string, patient: boolean, cancelled: () => boolean): Promise<Link> {
  const id = await hash(code);
  const links: Link[] = [];
  let missing = false;
  let misses = 0;
  let met = false;
  let won: Link | null = null;
  const stops: (() => void)[] = [];

  const offer = (l: Link, done: (l: Link) => void) => {
    links.push(l);
    met = true;
    const go = () => {
      if (won) return;
      won = l;
      done(l);
    };
    l.onHost = go;
  };

  const found = new Promise<Link>((resolve) => {
    void (async () => {
      try {
        const { Peer } = await import('peerjs');
        for (let n = 0; n < 6 && !won && !cancelled(); n++) {
          missing = false;
          const p = new Peer({ config: ICE, debug: 0 });
          let gone = false;
          p.on('open', () => {
            const c = p.connect(id, { reliable: true });
            c.on('open', () => offer(new Link(c.peerConnection, () => p.destroy()), resolve));
          });
          p.on('error', (e: Error & { type?: string }) => {
            if (e.type === 'peer-unavailable') {
              missing = true;
              misses++;
            }
            gone = true;
          });
          stops.push(() => !won && p.destroy());
          for (let t = 0; t < 70 && !gone && !won && !cancelled(); t++) await sleep(100);
          if (won || cancelled()) return;
          p.destroy();
          await sleep(900);
        }
      } catch {
        /* dann eben der zweite Weg */
      }
    })();
    void (async () => {
      // der zweite Weg darf etwas später losgehen
      await sleep(1800);
      if (won || cancelled()) return;
      try {
        const { joinRoom: join } = await import('trystero');
        const room = join({ appId: 'r1', rtcConfig: ICE }, id);
        room.onPeerJoin(({ peerId }) => {
          const pc = room.getPeers()[peerId]?.connection;
          if (pc && !won) offer(new Link(pc, () => void room.leave()), resolve);
        });
        stops.push(() => {
          const mine = won && Object.values(room.getPeers()).some((p) => p.connection === won!.pc);
          if (!mine) void room.leave();
        });
      } catch {
        /* nur der erste Weg */
      }
    })();
  });

  const limit = 24000;
  const started = performance.now();
  const timeout = (async () => {
    while (!won && !cancelled() && performance.now() - started < limit) {
      // Beide Wege hatten ihre Chance, und der erste kennt den Raum sicher nicht
      if (!patient && !met && misses > 2 && performance.now() - started > 8500) break;
      await sleep(200);
    }
    return null;
  })();
  const l = await Promise.race([found, timeout]);
  for (const s of stops) s();
  for (const x of links) if (x !== won) x.close();
  if (cancelled()) {
    l?.close();
    throw new JoinError('none');
  }
  if (l) return l;
  throw new JoinError(met || !missing ? 'blocked' : 'none');
}
