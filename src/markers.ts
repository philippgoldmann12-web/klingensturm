import * as THREE from 'three';
import type { Game } from './game';
import './markers.css';

/**
 * Gemeinsame Verwaltung aller Wegmarker (Erze, Bäume, Orte).
 * Die Systeme melden pro Bild nur Weltposition, Entfernung und Gewicht; hier wird entschieden,
 * wer wie sichtbar ist: die wichtigsten deutlich mit Meterzahl, ferne klein und blass ohne Zahl,
 * der Rest gar nicht. Randmarker laufen entlang eines Rahmens, weichen dem HUD aus und stapeln
 * sich mit Abstand statt zu überlappen. Im Kampf ist weniger zu sehen, in der Wellenpause alles.
 */

/** Randabstand des Rahmens, auf dem die Pfeilmarker laufen */
const EDGE_X = 40;
const EDGE_TOP = 62;
const EDGE_BOTTOM = 40;
/** Rasterbreite der Sperrmaske entlang des Rahmens (px) */
const STEP = 4;
/** So viele Marker zeigt der Kampf / die Ruhe höchstens (davon voll beschriftet) */
const COMBAT = { total: 6, full: 3 };
const CALM = { total: 10, full: 7 };
/** Ruhe beginnt erst nach so vielen Sekunden ohne Gegner */
const CALM_DELAY = 0.5;
/** Bereiche, denen Marker ausweichen (Statuszeile, Dock, Karten, Touch-Tasten …) */
const AVOID = [
  '.hud .top-center',
  '.hud .dock',
  '.hud .enemy-intro.show',
  '.hud .combo.show',
  '.hud .loot-hud',
  '.tm-panel',
  '.tm-down.show',
  '.tm-help.show',
  '.relic-hud',
  '.realm-intro.show',
  '.realm-meter.show',
  '.lm-event',
  '.lm-prompt',
  '.ore-prompt',
  '.tc-stick-base',
  '.tc-actions',
  '.tc-super',
  '.tc-pause',
  '.tc-interact',
].join(',');

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

interface Mark {
  el: HTMLElement;
  arrow: HTMLElement;
  label: HTMLElement;
  // gemeldet
  wx: number;
  wy: number;
  wz: number;
  dist: number;
  weight: number;
  hideNear: number;
  // berechnet
  stamp: number;
  score: number;
  tier: 0 | 1 | 2;
  edge: boolean;
  tx: number;
  ty: number;
  dx: number;
  dy: number;
  s: number;
  // dargestellt
  px: number;
  py: number;
  on: boolean;
  cls: string;
  meters: number;
  opacity: number;
  angle: number;
}

/** Baut das Marker-Element; Farbe als CSS-Wert, Symbol als fertiges SVG. */
export function createMarker(color: string, iconHtml: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'wm';
  el.style.setProperty('--c', color);
  el.innerHTML = `<i class="wm-arrow"></i><b class="wm-chip">${iconHtml}</b><span class="wm-d"></span>`;
  hub().layer.appendChild(el);
  return el;
}

class MarkerHub {
  readonly layer: HTMLDivElement;
  private marks = new Map<HTMLElement, Mark>();
  private frame = 0;
  private subs: Mark[] = [];
  private v = new THREE.Vector3();
  private rects: Rect[] = [];
  private blocked = new Uint8Array(0);
  private W = 0;
  private H = 0;
  private calmT = 0;
  private last = performance.now();
  private touch = false;

  constructor() {
    this.layer = document.createElement('div');
    this.layer.className = 'wm-layer hidden';
    document.body.appendChild(this.layer);
  }

  /** Meldet einen Marker für dieses Bild. */
  submit(el: HTMLElement, wx: number, wy: number, wz: number, dist: number, weight: number, hideNear: number): void {
    let m = this.marks.get(el);
    if (!m) {
      m = {
        el,
        arrow: el.querySelector('.wm-arrow') as HTMLElement,
        label: el.querySelector('.wm-d') as HTMLElement,
        wx: 0,
        wy: 0,
        wz: 0,
        dist: 0,
        weight: 1,
        hideNear: 7,
        stamp: -1,
        score: 0,
        tier: 0,
        edge: false,
        tx: 0,
        ty: 0,
        dx: 0,
        dy: 0,
        s: 0,
        px: 0,
        py: 0,
        on: false,
        cls: '',
        meters: -1,
        opacity: -1,
        angle: 999,
      };
      this.marks.set(el, m);
    }
    m.wx = wx;
    m.wy = wy;
    m.wz = wz;
    m.dist = dist;
    m.weight = weight;
    m.hideNear = hideNear;
    m.stamp = this.frame;
    this.subs.push(m);
  }

  /** Einmal pro Bild nach allen `submit`-Aufrufen. */
  flush(game: Game): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const playing = game.state === 'playing' && !game.player.dead;
    this.layer.classList.toggle('hidden', !playing);
    // Elemente, die ihr System entfernt hat, aus der Verwaltung nehmen
    if (this.frame % 120 === 0) for (const [el] of this.marks) if (!el.isConnected) this.marks.delete(el);
    const subs = this.subs;
    if (!playing) {
      subs.length = 0;
      this.frame++;
      return;
    }

    const W = window.innerWidth;
    const H = window.innerHeight;
    if (W !== this.W || H !== this.H || this.frame % 20 === 0) this.refresh(W, H);

    // Ruhe: erst nach kurzer Zeit ohne Gegner, Kampf schaltet sofort zurück
    if (game.enemies.aliveCount === 0) this.calmT += dt;
    else this.calmT = 0;
    const calm = this.calmT > CALM_DELAY;
    const cap = calm ? CALM : COMBAT;

    const cam = game.camera;
    const pp = game.player.pos;
    const pv = this.v.set(pp.x, pp.y + 1.2, pp.z).applyMatrix4(cam.matrixWorldInverse);
    pv.applyMatrix4(cam.projectionMatrix);
    const pcx = ((pv.x + 1) / 2) * W;
    const pcy = ((1 - pv.y) / 2) * H;
    const keep = Math.max(90, H * 0.15);

    const L = EDGE_X;
    const R = W - EDGE_X;
    const T = this.touch ? EDGE_TOP + 8 : EDGE_TOP;
    const B = H - EDGE_BOTTOM;
    const cx = W / 2;
    const cy = H / 2;

    for (const m of subs) {
      m.score = m.weight / (m.dist + 12);
    }
    subs.sort((a, b) => b.score - a.score);

    // 1. Lage bestimmen
    const edges: Mark[] = [];
    for (let i = 0; i < subs.length; i++) {
      const m = subs[i];
      m.tier = 0;
      if (i >= cap.total) continue;
      const tier = i < cap.full ? 2 : 1;
      this.v.set(m.wx, m.wy, m.wz).applyMatrix4(cam.matrixWorldInverse);
      const behind = this.v.z > -0.1;
      this.v.applyMatrix4(cam.projectionMatrix);
      const nx = this.v.x;
      const ny = this.v.y;
      const px = ((nx + 1) / 2) * W;
      const py = ((1 - ny) / 2) * H;
      let inView = !behind && px >= L && px <= R && py >= T && py <= B;
      if (inView && m.dist < m.hideNear) continue;
      if (inView) {
        // nicht über Spielfigur oder HUD
        if (Math.hypot(px - pcx, py - pcy) < keep) inView = false;
        else if (this.inRect(px, py, 26)) inView = false;
      }
      if (inView) {
        // kleine Marker nur am Rand; mitten im Bild nur die wichtigen
        if (tier === 1 && !calm) continue;
        m.tier = tier;
        m.edge = false;
        m.tx = px;
        m.ty = py;
        continue;
      }
      // Rand: Richtung vom Bildmittelpunkt; Verdecktes zeigt nach unten (hinter dich)
      let dx = px - cx;
      let dy = py - cy;
      if (behind) {
        dx = -nx * (W / 2);
        dy = H * 0.5;
      }
      if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
      const tx = dx > 0 ? (R - cx) / dx : dx < 0 ? (L - cx) / dx : Infinity;
      const ty = dy > 0 ? (B - cy) / dy : dy < 0 ? (T - cy) / dy : Infinity;
      const t = Math.min(tx, ty);
      const ex = cx + dx * t;
      const ey = cy + dy * t;
      m.tier = tier;
      m.edge = true;
      m.dx = dx;
      m.dy = dy;
      m.s = this.toS(ex, ey, L, T, R, B);
      edges.push(m);
    }

    // 2. Randmarker entzerren: Abstand halten, gesperrte Stellen (HUD) meiden
    if (edges.length) this.spread(edges, L, T, R, B);

    // 3. Darstellung
    for (const m of subs) {
      if (m.tier === 0) continue;
      if (m.edge) {
        const p = this.fromS(m.s, L, T, R, B);
        m.tx = p.x;
        m.ty = p.y;
      }
    }
    const seen = this.frame;
    const k = 1 - Math.exp(-dt * 16);
    // gemeldete mit Rang zeigen, alles andere weg
    for (const m of this.marks.values()) this.paint(m, m.stamp === seen && m.tier > 0, k, calm);
    subs.length = 0;
    this.frame++;
  }

  private paint(m: Mark, visible: boolean, k: number, calm: boolean): void {
    const el = m.el;
    if (!visible) {
      if (m.on) {
        m.on = false;
        el.classList.remove('on');
      }
      return;
    }
    // erstes Auftauchen oder großer Sprung: nicht quer über den Bildschirm gleiten
    if (!m.on || Math.hypot(m.tx - m.px, m.ty - m.py) > this.W * 0.35) {
      m.px = m.tx;
      m.py = m.ty;
    } else {
      m.px += (m.tx - m.px) * k;
      m.py += (m.ty - m.py) * k;
    }
    el.style.transform = `translate3d(${m.px.toFixed(1)}px,${m.py.toFixed(1)}px,0)`;
    const cls = `wm ${m.tier === 2 ? 'full' : 'mini'}${m.edge ? ' edge' : ''}${calm ? ' calm' : ''} on`;
    if (cls !== m.cls) {
      m.cls = cls;
      el.className = cls;
    }
    m.on = true;
    if (m.tier === 2) {
      const meters = Math.round(m.dist);
      if (meters !== m.meters) {
        m.meters = meters;
        m.label.textContent = `${meters} m`;
      }
    }
    // Ferne wird blasser (in 0,05er-Stufen, damit der Stil selten wechselt)
    const o = Math.round((1 - Math.min(0.5, Math.max(0, (m.dist - 25) / 120))) * 20) / 20;
    if (o !== m.opacity) {
      m.opacity = o;
      el.style.setProperty('--o', String(o));
    }
    if (m.edge) {
      const a = Math.atan2(m.dx, -m.dy);
      if (Math.abs(a - m.angle) > 0.01) {
        m.angle = a;
        m.arrow.style.transform = `rotate(${a.toFixed(3)}rad) translateY(${m.tier === 2 ? -27 : -19}px)`;
      }
    }
  }

  // ----------------------------------------------------------- Geometrie
  private inRect(x: number, y: number, pad: number): boolean {
    for (const r of this.rects) if (x > r.l - pad && x < r.r + pad && y > r.t - pad && y < r.b + pad) return true;
    return false;
  }

  /** Rahmen im Uhrzeigersinn ab links oben */
  private toS(x: number, y: number, L: number, T: number, R: number, B: number): number {
    const w = R - L;
    const h = B - T;
    const dl = Math.abs(x - L);
    const dr = Math.abs(x - R);
    const dt = Math.abs(y - T);
    const db = Math.abs(y - B);
    const mn = Math.min(dl, dr, dt, db);
    if (mn === dt) return Math.min(w, Math.max(0, x - L));
    if (mn === dr) return w + Math.min(h, Math.max(0, y - T));
    if (mn === db) return w + h + Math.min(w, Math.max(0, R - x));
    return 2 * w + h + Math.min(h, Math.max(0, B - y));
  }

  private fromS(s: number, L: number, T: number, R: number, B: number): { x: number; y: number } {
    const w = R - L;
    const h = B - T;
    const P = 2 * (w + h);
    s = ((s % P) + P) % P;
    if (s < w) return { x: L + s, y: T };
    s -= w;
    if (s < h) return { x: R, y: T + s };
    s -= h;
    if (s < w) return { x: R - s, y: B };
    s -= w;
    return { x: L, y: B - s };
  }

  private spread(list: Mark[], L: number, T: number, R: number, B: number): void {
    const w = R - L;
    const h = B - T;
    const P = 2 * (w + h);
    const n = list.length;
    const blocked = this.blocked;
    const N = blocked.length;
    const snap = (s: number): number => {
      if (!N) return s;
      s = ((s % P) + P) % P;
      const b0 = Math.floor(s / STEP) % N;
      if (!blocked[b0]) return s;
      for (let d = 1; d < N / 2; d++) {
        if (!blocked[(b0 + d) % N]) return (b0 + d) * STEP;
        if (!blocked[(b0 - d + N) % N]) return ((b0 - d + N) % N) * STEP;
      }
      return s;
    };
    for (const m of list) m.s = snap(m.s);
    if (n < 2) return;
    for (let it = 0; it < 10; it++) {
      list.sort((a, b) => a.s - b.s);
      let moved = false;
      for (let i = 0; i < n; i++) {
        const a = list[i];
        const c = list[(i + 1) % n];
        const gap = (a.tier === 2 ? 52 : 34) / 2 + (c.tier === 2 ? 52 : 34) / 2 - 4;
        let d = c.s - a.s;
        if (i === n - 1) d += P;
        if (d < gap) {
          const push = (gap - d) / 2 + 0.5;
          a.s -= push;
          c.s += push;
          moved = true;
        }
      }
      for (const m of list) m.s = snap(m.s);
      if (!moved) break;
    }
  }

  /** Sperrmaske und HUD-Rechtecke neu einlesen (nicht jedes Bild) */
  private refresh(W: number, H: number): void {
    this.W = W;
    this.H = H;
    this.touch = document.body.classList.contains('touch-ui');
    const rects: Rect[] = [];
    document.querySelectorAll<HTMLElement>(AVOID).forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      if (getComputedStyle(el).display === 'none') return;
      rects.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    });
    this.rects = rects;
    const L = EDGE_X;
    const R = W - EDGE_X;
    const T = this.touch ? EDGE_TOP + 8 : EDGE_TOP;
    const B = H - EDGE_BOTTOM;
    const P = 2 * (R - L + (B - T));
    const N = Math.ceil(P / STEP);
    if (this.blocked.length !== N) this.blocked = new Uint8Array(N);
    const pad = 40;
    for (let i = 0; i < N; i++) {
      const p = this.fromS(i * STEP, L, T, R, B);
      this.blocked[i] = this.inRect(p.x, p.y, pad) ? 1 : 0;
    }
  }
}

let instance: MarkerHub | null = null;
function hub(): MarkerHub {
  return (instance ??= new MarkerHub());
}

export const markers = {
  submit: (el: HTMLElement, wx: number, wy: number, wz: number, dist: number, weight: number, hideNear = 7): void =>
    hub().submit(el, wx, wy, wz, dist, weight, hideNear),
  flush: (game: Game): void => hub().flush(game),
};
