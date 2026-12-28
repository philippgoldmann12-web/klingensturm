import * as THREE from 'three';

/**
 * Kleiner Binärcodec für den Koop-Modus. Nachrichten bestehen aus einfachen
 * Werten (Zahlen, Texte, Listen, Objekte, Vektoren und Verweise auf Gegner).
 * Zahlen reisen in der kürzesten Form, Texte innerhalb einer Nachricht nur einmal.
 */

/** Verweis auf einen Gegner (statt des ganzen Objekts) */
export class EnemyRef {
  constructor(readonly id: number) {}
}

const enum T {
  Null,
  True,
  False,
  I8,
  I16,
  I32,
  F32,
  F64,
  Str,
  StrRef,
  Arr,
  Obj,
  Vec,
  Enemy,
  Bytes,
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export class Writer {
  private buf = new Uint8Array(512);
  private view = new DataView(this.buf.buffer);
  at = 0;
  private words = new Map<string, number>();

  reset(): this {
    this.at = 0;
    this.words.clear();
    return this;
  }

  private room(n: number): void {
    if (this.at + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.at + n));
    next.set(this.buf);
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.room(1);
    this.buf[this.at++] = v < 0 ? 0 : v > 255 ? 255 : v;
  }

  u16(v: number): void {
    this.room(2);
    this.view.setUint16(this.at, v < 0 ? 0 : v > 65535 ? 65535 : v);
    this.at += 2;
  }

  i16(v: number): void {
    this.room(2);
    this.view.setInt16(this.at, v < -32768 ? -32768 : v > 32767 ? 32767 : v);
    this.at += 2;
  }

  u32(v: number): void {
    this.room(4);
    this.view.setUint32(this.at, v >>> 0);
    this.at += 4;
  }

  f32(v: number): void {
    this.room(4);
    this.view.setFloat32(this.at, v);
    this.at += 4;
  }

  /** Winkel in einem Byte-Paar (genauer als man sieht) */
  angle(v: number): void {
    const k = v / (Math.PI * 2);
    this.u16(Math.round((k - Math.floor(k)) * 65535));
  }

  value(v: unknown, depth = 0): void {
    if (v === null || v === undefined || depth > 8) return this.u8(T.Null);
    switch (typeof v) {
      case 'boolean':
        return this.u8(v ? T.True : T.False);
      case 'number': {
        if (!Number.isFinite(v)) return this.u8(T.Null);
        if (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647) {
          if (v >= -128 && v < 128) {
            this.u8(T.I8);
            this.u8(v & 255);
          } else if (v >= -32768 && v < 32768) {
            this.u8(T.I16);
            this.i16(v);
          } else {
            this.u8(T.I32);
            this.u32(v);
          }
        } else if (Math.abs(v) < 1e7) {
          this.u8(T.F32);
          this.f32(v);
        } else {
          this.u8(T.F64);
          this.room(8);
          this.view.setFloat64(this.at, v);
          this.at += 8;
        }
        return;
      }
      case 'string': {
        const known = this.words.get(v);
        if (known !== undefined) {
          this.u8(T.StrRef);
          this.u8(known);
          return;
        }
        if (this.words.size < 255) this.words.set(v, this.words.size);
        const b = enc.encode(v);
        this.u8(T.Str);
        this.u16(b.length);
        this.room(b.length);
        this.buf.set(b, this.at);
        this.at += b.length;
        return;
      }
      case 'object':
        break;
      default:
        return this.u8(T.Null);
    }
    if (v instanceof THREE.Vector3) {
      this.u8(T.Vec);
      this.f32(v.x);
      this.f32(v.y);
      this.f32(v.z);
    } else if (v instanceof EnemyRef) {
      this.u8(T.Enemy);
      this.u32(v.id);
    } else if (v instanceof Uint8Array) {
      this.u8(T.Bytes);
      this.u32(v.length);
      this.room(v.length);
      this.buf.set(v, this.at);
      this.at += v.length;
    } else if (Array.isArray(v)) {
      this.u8(T.Arr);
      this.u16(v.length);
      for (const x of v) this.value(x, depth + 1);
    } else {
      const keys = Object.keys(v as object).filter((k) => {
        const x = (v as Record<string, unknown>)[k];
        return x !== undefined && typeof x !== 'function';
      });
      this.u8(T.Obj);
      this.u8(keys.length);
      for (const k of keys.slice(0, 255)) {
        this.value(k, depth + 1);
        this.value((v as Record<string, unknown>)[k], depth + 1);
      }
    }
  }

  /** Eigene Kopie des Geschriebenen */
  done(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.at) as Uint8Array<ArrayBuffer>;
  }
}

export class Reader {
  private view: DataView;
  private words: string[] = [];
  at = 0;

  constructor(private buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  get left(): number {
    return this.buf.length - this.at;
  }

  u8(): number {
    return this.view.getUint8(this.at++);
  }

  u16(): number {
    const v = this.view.getUint16(this.at);
    this.at += 2;
    return v;
  }

  i16(): number {
    const v = this.view.getInt16(this.at);
    this.at += 2;
    return v;
  }

  u32(): number {
    const v = this.view.getUint32(this.at);
    this.at += 4;
    return v;
  }

  f32(): number {
    const v = this.view.getFloat32(this.at);
    this.at += 4;
    return v;
  }

  angle(): number {
    return (this.u16() / 65535) * Math.PI * 2;
  }

  value(depth = 0): unknown {
    if (depth > 10) throw new Error('zu tief');
    switch (this.u8()) {
      case T.Null:
        return undefined;
      case T.True:
        return true;
      case T.False:
        return false;
      case T.I8: {
        const v = this.u8();
        return v > 127 ? v - 256 : v;
      }
      case T.I16:
        return this.i16();
      case T.I32:
        return this.u32() | 0;
      case T.F32: {
        const v = this.f32();
        return Number.isFinite(v) ? v : 0;
      }
      case T.F64: {
        const v = this.view.getFloat64(this.at);
        this.at += 8;
        return Number.isFinite(v) ? v : 0;
      }
      case T.Str: {
        const n = this.u16();
        const s = dec.decode(this.buf.subarray(this.at, this.at + n));
        this.at += n;
        if (this.words.length < 255) this.words.push(s);
        return s;
      }
      case T.StrRef:
        return this.words[this.u8()];
      case T.Vec: {
        const x = this.f32();
        const y = this.f32();
        return new THREE.Vector3(x, y, this.f32());
      }
      case T.Enemy:
        return new EnemyRef(this.u32());
      case T.Bytes: {
        const n = this.u32();
        const b = this.buf.slice(this.at, this.at + n);
        this.at += n;
        return b;
      }
      case T.Arr: {
        const n = this.u16();
        const a: unknown[] = [];
        for (let i = 0; i < n; i++) a.push(this.value(depth + 1));
        return a;
      }
      case T.Obj: {
        const n = this.u8();
        // ohne Prototyp: fremde Schlüssel können nichts überschreiben
        const o: Record<string, unknown> = Object.create(null);
        for (let i = 0; i < n; i++) {
          const k = String(this.value(depth + 1));
          o[k] = this.value(depth + 1);
        }
        return o;
      }
      default:
        throw new Error('unbekannter Wert');
    }
  }
}

const shared = new Writer();

export function pack(v: unknown): Uint8Array<ArrayBuffer> {
  shared.reset().value(v);
  return shared.done();
}

export function unpack(b: Uint8Array): unknown {
  return new Reader(b).value();
}
