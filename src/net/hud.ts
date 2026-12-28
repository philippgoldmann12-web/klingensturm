import * as THREE from 'three';
import { heroIcon } from '../heroIcons';
import { createMarker, markers } from '../markers';
import { clamp } from '../math';
import { HELP_RANGE, type Coop, type Mate } from './coop';
import { TEAM_COLORS } from './room';

/**
 * Was man von seinen Mitspielern sieht: Mannschaftsleiste, Namen über den
 * Köpfen, Pfeile zu denen, die gerade außer Sicht sind, und alles rund ums
 * Fallen und Aufhelfen.
 */

/** Namen und Meldungen kommen von anderen Rechnern: nie als HTML einsetzen */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

interface Row {
  row: HTMLElement;
  bar: HTMLElement;
  level: HTMLElement;
  state: HTMLElement;
  net: HTMLElement;
  tag: HTMLElement;
  tagBar: HTMLElement;
  marker: HTMLElement;
  hero: string;
  /** zuletzt gezeigt */
  seen: string;
  down: boolean;
  pulse: number;
}

const _v = new THREE.Vector3();
const TOAST_LIFE = 3600;

export class TeamHud {
  private root: HTMLElement;
  private panel: HTMLElement;
  private tags: HTMLElement;
  private toasts: HTMLElement;
  private down: HTMLElement;
  private downText: HTMLElement;
  private downBar: HTMLElement;
  private help: HTMLElement;
  private helpText: HTMLElement;
  private helpBar: HTMLElement;
  private rows = new Map<number, Row>();
  private fallen = false;
  private undo: (() => void)[] = [];

  constructor(private coop: Coop) {
    const hud = document.querySelector('.hud') as HTMLElement;
    this.root = document.createElement('div');
    this.root.className = 'team';
    this.root.innerHTML = `
      <div class="tm-panel"></div>
      <div class="tm-tags"></div>
      <div class="tm-toasts" role="status"></div>
      <div class="tm-down"><b>Du liegst am Boden</b><span></span><i><u></u></i></div>
      <div class="tm-help"><span></span><i><u></u></i></div>`;
    const $ = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.panel = $('.tm-panel');
    this.tags = $('.tm-tags');
    this.toasts = $('.tm-toasts');
    this.down = $('.tm-down');
    this.downText = $('.tm-down span');
    this.downBar = $('.tm-down u');
    this.help = $('.tm-help');
    this.helpText = $('.tm-help span');
    this.helpBar = $('.tm-help u');
    hud.appendChild(this.root);
    hud.classList.add('shared');

    // ---- Texte, die allein anders lauten
    this.reword('#screen-pause .ornament span', `Die Runde läuft weiter · Raum ${coop.room.code}`);
    this.reword('#btn-quit', coop.isHost ? 'Runde für alle beenden' : 'Raum verlassen');
    this.reword('#screen-dead .dead-title', 'Ihr seid gefallen');
    this.reword('#btn-play-again', 'Zurück zur Gruppe');
    this.reword('#btn-restart', 'Raum verlassen');
  }

  private reword(sel: string, text: string): void {
    const el = document.querySelector(sel);
    if (!el) return;
    const before = el.textContent ?? '';
    el.textContent = text;
    this.undo.push(() => (el.textContent = before));
  }

  /** Die Runde endet, obwohl niemand gefallen ist */
  verdict(title: string, sub: string): void {
    this.reword('#screen-dead .dead-title', title);
    this.reword('#screen-dead .dead-sub', sub);
  }

  /** Die Gruppe gibt es nicht mehr */
  alone(): void {
    this.reword('#btn-play-again', 'Allein weiterspielen');
    this.reword('#btn-restart', 'Zum Hauptmenü');
  }

  dispose(): void {
    for (const id of [...this.rows.keys()]) this.drop(id);
    this.root.parentElement?.classList.remove('shared');
    this.root.remove();
    document.getElementById('dead-team')?.remove();
    for (const f of this.undo.reverse()) f();
  }

  // ------------------------------------------------------------ Mannschaft
  private add(m: Mate): Row {
    const row = document.createElement('div');
    row.className = 'tm-row';
    row.style.setProperty('--c', m.color);
    row.innerHTML = `<b class="tm-ico"></b><div class="tm-mid"><div class="tm-name"><span></span><em></em></div><div class="tm-hp"><u></u></div></div><small class="tm-state"></small><i class="tm-net"></i>`;
    (row.querySelector('.tm-name span') as HTMLElement).textContent = m.member.name;
    this.panel.appendChild(row);
    const tag = document.createElement('div');
    tag.className = 'tm-tag';
    tag.style.setProperty('--c', m.color);
    tag.innerHTML = '<b></b><i><u></u></i>';
    (tag.querySelector('b') as HTMLElement).textContent = m.member.name;
    this.tags.appendChild(tag);
    const $ = (p: HTMLElement, s: string) => p.querySelector(s) as HTMLElement;
    const r: Row = {
      row,
      bar: $(row, '.tm-hp u'),
      level: $(row, '.tm-name em'),
      state: $(row, '.tm-state'),
      net: $(row, '.tm-net'),
      tag,
      tagBar: $(tag, 'u'),
      marker: createMarker(m.color, heroIcon(m.member.hero)),
      hero: '',
      seen: '',
      down: false,
      pulse: 0,
    };
    r.marker.classList.add('wm-mate');
    this.rows.set(m.member.id, r);
    return r;
  }

  drop(id: number): void {
    const r = this.rows.get(id);
    if (!r) return;
    this.rows.delete(id);
    r.row.remove();
    r.tag.remove();
    r.marker.remove();
  }

  /** Kurze Zeile am Rand */
  toast(text: string, color: string): void {
    const el = document.createElement('div');
    el.className = 'tm-toast';
    el.style.setProperty('--c', color);
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild!.remove();
    window.setTimeout(() => el.classList.add('out'), TOAST_LIFE);
    window.setTimeout(() => el.remove(), TOAST_LIFE + 400);
  }

  // ------------------------------------------------------------ Bild für Bild
  update(dt: number): void {
    const { coop } = this;
    const { game } = coop;
    for (const m of coop.mates.values()) this.show(m, this.rows.get(m.member.id) ?? this.add(m), dt);

    // ---- selbst am Boden
    const fallen = game.player.dead && game.state !== 'dead';
    if (fallen !== this.fallen) {
      this.fallen = fallen;
      this.down.classList.toggle('show', fallen);
      this.root.classList.toggle('fallen', fallen);
    }
    if (fallen) {
      let helper = '';
      for (const m of coop.mates.values()) {
        if (m.pose && !m.pose.down && Math.hypot(m.pose.x - game.player.pos.x, m.pose.z - game.player.pos.z) < HELP_RANGE) helper = m.member.name;
      }
      set(this.downText, helper ? `${helper} hilft dir auf` : 'Halte durch: Ein Mitspieler kann dir aufhelfen, oder ihr schafft die Welle');
      this.down.classList.toggle('busy', !!helper);
      this.downBar.style.transform = `scaleX(${coop.help.toFixed(3)})`;
    }

    // ---- jemandem aufhelfen
    let near: Mate | null = null;
    if (!game.player.dead) {
      for (const m of coop.mates.values()) {
        if (m.pose?.down && Math.hypot(m.pose.x - game.player.pos.x, m.pose.z - game.player.pos.z) < HELP_RANGE) near = m;
      }
    }
    this.help.classList.toggle('show', !!near);
    if (near) {
      this.help.style.setProperty('--c', near.color);
      set(this.helpText, `Du hilfst ${near.member.name} auf – bleib stehen`);
      this.helpBar.style.transform = `scaleX(${near.pose!.help.toFixed(3)})`;
    }
  }

  private show(m: Mate, r: Row, dt: number): void {
    const { coop } = this;
    const { game } = coop;
    const p = m.pose;
    if (r.hero !== m.member.hero) {
      r.hero = m.member.hero;
      (r.row.querySelector('.tm-ico') as HTMLElement).innerHTML = heroIcon(m.member.hero);
    }
    const down = !!p?.down;
    if (down !== r.down) {
      r.down = down;
      r.pulse = 0;
      this.toast(down ? `${m.member.name} ist gefallen` : `${m.member.name} steht wieder`, down ? '#ff6a6a' : m.color);
    }
    const ping = coop.isHost ? coop.room.rttTo(m.member.id) : m.member.id === 0 ? coop.room.rttTo(0) : m.member.ping;
    const net = ping < 90 ? 'good' : ping < 190 ? 'ok' : 'bad';
    const state = !p ? 'kommt dazu' : down ? 'am Boden' : p.busy ? 'wählt' : m.away ? 'Pause' : p.pace < 1 ? 'sammelt' : '';
    const hp = p && !down ? Math.round(p.hp * 100) : 0;
    const key = `${state}|${net}|${hp}|${p?.level}`;
    if (key !== r.seen) {
      r.seen = key;
      r.row.classList.toggle('down', down);
      r.row.classList.toggle('low', hp > 0 && hp < 30);
      r.level.textContent = p ? `Stufe ${p.level}` : '';
      r.state.textContent = state;
      r.net.className = `tm-net ${net}`;
      r.net.title = `${Math.round(ping)} ms`;
      r.bar.style.transform = r.tagBar.style.transform = `scaleX(${hp / 100})`;
      r.tag.classList.toggle('down', down);
    }
    if (down) {
      r.tagBar.style.transform = `scaleX(${p!.help.toFixed(3)})`;
      // ein Puls am Boden zeigt, wie nah man heran muss
      r.pulse -= dt;
      if (r.pulse <= 0 && game.state !== 'dead') {
        r.pulse = 1.1;
        const c = new THREE.Color(m.color).getHex();
        const at = m.ghost.player.pos;
        coop.quiet(() => {
          game.effects.ring(at, c, 0.6, HELP_RANGE, 1.05, 0.75, true);
          game.effects.beam(at, c, 0.22, 7, 1.1);
        });
      }
    }
  }

  /** Nach der Kamera: Namen und Pfeile an ihren Platz */
  place(): void {
    const { coop } = this;
    const { game } = coop;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const me = game.player.pos;
    for (const m of coop.mates.values()) {
      const r = this.rows.get(m.member.id);
      if (!r) continue;
      if (!m.pose) {
        r.tag.style.display = 'none';
        continue;
      }
      const at = m.ghost.player.pos;
      const d = Math.hypot(at.x - me.x, at.z - me.z);
      _v.set(at.x, at.y + (m.pose.down ? 1.3 : 2.55), at.z).project(game.camera);
      const x = (_v.x * 0.5 + 0.5) * w;
      const y = (-_v.y * 0.5 + 0.5) * h;
      const seen = _v.z < 1 && x > 30 && x < w - 30 && y > 40 && y < h - 60;
      r.tag.style.display = seen ? '' : 'none';
      if (seen) {
        r.tag.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${clamp(1.12 - d / 90, 0.72, 1).toFixed(3)})`;
        r.tag.style.opacity = d > 60 ? '0.65' : '1';
      } else markers.submit(r.marker, at.x, at.y + 1.4, at.z, d, m.pose.down ? 200 : 60, 0);
    }
  }

  /** Mannschaft in der Abrechnung */
  results(): void {
    const { coop } = this;
    const { game } = coop;
    document.getElementById('dead-team')?.remove();
    const all = [
      { name: `${coop.room.me.name} (du)`, hero: game.hero.id, kills: game.kills, level: game.player.level, color: TEAM_COLORS[coop.me] },
      ...[...coop.mates.values()].map((m) => ({ name: m.member.name, hero: m.member.hero, kills: m.kills, level: m.pose?.level ?? 1, color: m.color })),
    ].sort((a, b) => b.kills - a.kills);
    if (all.length < 2) return;
    const box = document.createElement('div');
    box.id = 'dead-team';
    box.className = 'dead-team';
    box.innerHTML = all.map((p) => `<div style="--c:${p.color}">${heroIcon(p.hero)}<b>${esc(p.name)}</b><span>Stufe ${p.level}</span><em>${p.kills} Kills</em></div>`).join('');
    document.getElementById('dead-stats')?.after(box);
  }
}

function set(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
