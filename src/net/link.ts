/**
 * Eine Leitung zu einem Mitspieler: zwei Datenkanäle auf derselben
 * WebRTC-Verbindung. `send` kommt sicher und in Reihenfolge an, `fast` ist für
 * Stände, bei denen nur der neueste zählt. Wer die Verbindung vermittelt hat,
 * ist hier egal – beide Kanäle werden fest verabredet (gleiche Nummern).
 */

const SAFE_ID = 60;
const FAST_ID = 61;
/** Erste Byte jeder Nachricht auf dem sicheren Kanal */
const PING = 1;
const PONG = 2;
const DATA = 3;
/** „Hier spricht der Gastgeber“ – so verwechselt niemand einen anderen Gast mit ihm */
const HOST = 4;
/** so lange darf Funkstille herrschen */
const SILENCE = 9000;

export class Link {
  readonly safe: RTCDataChannel;
  readonly fastChannel: RTCDataChannel;
  /** Umlaufzeit in ms, geglättet */
  rtt = 60;
  onOpen: (() => void) | null = null;
  /** am anderen Ende sitzt der Gastgeber */
  onHost: (() => void) | null = null;
  onData: ((b: Uint8Array, fast: boolean) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  closed = false;
  opened = false;
  private heard = performance.now();
  private timer = 0;
  /** nur zum Testen: künstliche Verzögerung in ms (einfache Strecke) und Verlust (0..1) */
  static lag = 0;
  static jitter = 0;
  static loss = 0;

  constructor(
    readonly pc: RTCPeerConnection,
    private release: () => void = () => {},
    private host = false,
  ) {
    this.safe = pc.createDataChannel('s', { negotiated: true, id: SAFE_ID, ordered: true });
    this.fastChannel = pc.createDataChannel('f', { negotiated: true, id: FAST_ID, ordered: false, maxRetransmits: 0 });
    for (const c of [this.safe, this.fastChannel]) {
      c.binaryType = 'arraybuffer';
      c.onopen = () => this.ready();
      c.onclose = () => this.close('Verbindung getrennt');
      c.onerror = () => {};
    }
    this.safe.onmessage = (e) => this.receive(new Uint8Array(e.data as ArrayBuffer), false);
    this.fastChannel.onmessage = (e) => this.receive(new Uint8Array(e.data as ArrayBuffer), true);
    pc.addEventListener('connectionstatechange', this.watch);
    this.timer = window.setInterval(() => this.beat(), 1000);
    this.ready();
  }

  private watch = (): void => {
    if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') this.close('Verbindung verloren');
  };

  private ready(): void {
    if (this.opened || this.closed || this.safe.readyState !== 'open' || this.fastChannel.readyState !== 'open') return;
    this.opened = true;
    this.heard = performance.now();
    this.beat();
    this.onOpen?.();
  }

  private beat(): void {
    if (this.closed) return;
    if (performance.now() - this.heard > SILENCE + (this.opened ? 0 : 16000)) {
      this.close('Keine Antwort mehr');
      return;
    }
    if (!this.opened) return;
    const b = new Uint8Array(9);
    b[0] = PING;
    new DataView(b.buffer).setFloat64(1, performance.now());
    this.out(this.safe, b);
  }

  private receive(b: Uint8Array, fast: boolean): void {
    this.heard = performance.now();
    if (fast) {
      this.onData?.(b, true);
      return;
    }
    if (b[0] === PING) {
      const p = b.slice();
      p[0] = PONG;
      this.out(this.safe, p);
      if (this.host) this.out(this.safe, new Uint8Array([HOST]));
    } else if (b[0] === HOST) {
      this.onHost?.();
      this.onHost = null;
    } else if (b[0] === PONG) {
      const took = performance.now() - new DataView(b.buffer, b.byteOffset).getFloat64(1);
      if (took >= 0 && took < 10000) this.rtt += (took - this.rtt) * (took < this.rtt ? 0.5 : 0.2);
    } else if (b[0] === DATA) this.onData?.(b.subarray(1), false);
  }

  private out(c: RTCDataChannel, b: Uint8Array): void {
    if (c.readyState !== 'open') return;
    const go = () => {
      try {
        if (c.readyState === 'open') c.send(b as Uint8Array<ArrayBuffer>);
      } catch {
        /* Puffer voll oder gerade geschlossen: der Herzschlag räumt auf */
      }
    };
    if (Link.lag > 0) {
      if (c === this.fastChannel) {
        if (Math.random() >= Link.loss) window.setTimeout(go, Link.lag + Math.random() * Link.jitter);
      } else this.queue(go);
    } else go();
  }

  // Testverzögerung, die die Reihenfolge hält
  private last = 0;
  private queue(go: () => void): void {
    const at = Math.max(this.last, performance.now() + Link.lag + Math.random() * Link.jitter);
    this.last = at;
    window.setTimeout(go, at - performance.now());
  }

  send(b: Uint8Array): void {
    const m = new Uint8Array(b.length + 1);
    m[0] = DATA;
    m.set(b, 1);
    this.out(this.safe, m);
  }

  fast(b: Uint8Array): void {
    // staut sich schon etwas, ist der Stand veraltet, bevor er ankommt
    if (this.fastChannel.bufferedAmount > 48000) return;
    this.out(this.fastChannel, b);
  }

  close(reason = ''): void {
    if (this.closed) return;
    this.closed = true;
    window.clearInterval(this.timer);
    this.pc.removeEventListener('connectionstatechange', this.watch);
    try {
      this.safe.close();
      this.fastChannel.close();
    } catch {
      /* schon zu */
    }
    this.release();
    this.onClose?.(reason);
  }
}
