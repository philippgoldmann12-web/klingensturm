import * as THREE from 'three';
import { DIFFICULTIES, difficultyById, getDifficulty, setDifficulty, type DifficultyId } from '../difficulty';
import type { Game } from '../game';
import { heroIcon } from '../heroIcons';
import { heroById } from '../heroes';
import { icon } from '../icons';
import { damp } from '../math';
import { currentWorld, travelTo, visitWorld, worldDef, WORLDS, type WorldId } from '../worlds/defs';
import './coop.css';
import { Coop } from './coop';
import { Crew } from './ghost';
import { esc } from './hud';
import { cleanName, MAX_PLAYERS, Room, TEAM_COLORS, type Card, type JoinFailure, type Kind, type Member } from './room';
import { cleanCode, CODE_LENGTH } from './signal';

/**
 * Der Treffpunkt vor der gemeinsamen Runde: Raum öffnen oder mit einem Code
 * beitreten, Helden nebeneinander aufstellen, Welt und Schwierigkeit wählen,
 * loslegen – und nach der Runde wieder hierher zurück, ohne neu zu verbinden.
 */

const NAME = 'klingensturm.name';
/** Damit man nach einem Neuladen (Weltwechsel, F5) von selbst wieder dabei ist */
const SESSION = 'klingensturm.room';
const NAMES = ['Aldric', 'Runa', 'Falk', 'Isolde', 'Bran', 'Yrsa', 'Leif', 'Morwen'];

interface Session {
  code: string;
  host: boolean;
}

type Stage = 'home' | 'wait' | 'room';

const FAILED: Record<JoinFailure, string> = {
  none: 'Diesen Raum gibt es nicht. Stimmt der Code, und ist der Raum noch offen?',
  blocked: 'Der Raum ist da, aber eure Netze lassen keine direkte Verbindung zu. Oft hilft es, wenn einer von euch ein anderes Netz nimmt, zum Beispiel den Handy-Hotspot.',
  full: `Der Raum ist voll, es passen höchstens ${MAX_PLAYERS} Spieler hinein.`,
  version: 'Ihr habt verschiedene Versionen des Spiels geladen. Ladet beide die Seite neu und versucht es noch einmal.',
  cancelled: '',
};

/** Plätze neben dem eigenen Helden: seitlich und nach hinten */
const PLACES = [
  [1.25, 0.55],
  [-1.25, 0.55],
  [2.4, 1.05],
];
/** Blickpunkt (nach rechts) und Abstand der Kamera je nach Zahl der Mitspieler */
const FRAMING = [
  [0, 0],
  [0.6, 1.1],
  [0, 1.7],
  [0.58, 2.7],
];

const _v = new THREE.Vector3();

function load(store: Storage, key: string): string {
  try {
    return store.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function save(store: Storage, key: string, v: string): void {
  try {
    if (v) store.setItem(key, v);
    else store.removeItem(key);
  } catch {
    /* ohne Speicher eben nur für jetzt */
  }
}

export class Lobby {
  isOpen = false;
  room: Room | null = null;
  /** Die Kamera rückt für Gruppen etwas zurück */
  zoom = 0;
  /** so weit rückt der Blick nach rechts, damit die ganze Gruppe ins Bild passt */
  shift = 0;

  private root: HTMLDivElement;
  private body: HTMLElement;
  private tags: HTMLElement;
  private mouse: HTMLElement;
  private stage: Stage = 'home';
  private crew: Crew;
  private dressed = new Map<number, string>();
  private labels = new Map<number, HTMLElement>();
  private name = '';
  private lastCode = '';
  /** laufender Versuch; ein neuer macht den alten ungültig */
  private attempt = 0;
  private early: [Kind, number, Uint8Array][] = [];
  private askMouse: (() => void) | null = null;
  private drawn = '';
  private away = false;

  constructor(private game: Game) {
    this.crew = new Crew(game);
    this.name = cleanName(load(window.localStorage, NAME) || NAMES[Math.floor(Math.random() * NAMES.length)]);
    this.root = document.createElement('div');
    this.root.className = 'screen coop-screen hidden';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Gemeinsam spielen');
    this.root.innerHTML = `<div class="co-tags"></div><div class="co-col"><div class="co-kicker">Koop · 2 bis ${MAX_PLAYERS} Spieler</div><h2 class="co-title">Gemeinsam kämpfen</h2><div class="co-body"></div></div>`;
    this.body = this.root.querySelector('.co-body') as HTMLElement;
    this.tags = this.root.querySelector('.co-tags') as HTMLElement;
    document.body.appendChild(this.root);
    this.mouse = document.createElement('button');
    this.mouse.className = 'co-mouse hidden';
    this.mouse.innerHTML = '<b>Klicke, um loszulegen</b><span>Die Runde läuft schon</span>';
    document.body.appendChild(this.mouse);
    this.mouse.addEventListener('click', () => {
      const go = this.askMouse;
      this.askForMouse(null);
      go?.();
    });

    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('input', (e) => this.onInput(e.target as HTMLInputElement));
    this.root.addEventListener('keydown', (e) => {
      // Tippen im Namensfeld soll keine Menütasten auslösen
      e.stopPropagation();
      if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
      if (e.target.id === 'co-code') void this.join(e.target.value);
      else e.target.blur();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || !this.isOpen || e.repeat) return;
      if (this.stage !== 'room') this.back();
    });
    window.addEventListener('pagehide', () => {
      // Gäste merken so sofort, dass jemand fehlt, statt auf Funkstille zu warten
      if (this.room && !this.away) this.room.vanish();
    });
  }

  // ------------------------------------------------------------ Öffnen und Schließen
  /** Aus dem Hauptmenü */
  open(code = ''): void {
    if (code) void this.join(code);
    else if (this.room) this.show();
    else this.enter('home');
  }

  /** Nach dem Laden der Seite: Einladung im Link oder ein Raum, in dem man eben noch war */
  resume(): boolean {
    const url = new URL(window.location.href);
    const invited = cleanCode(url.searchParams.get('room') ?? '');
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      window.history.replaceState(null, '', url);
    }
    let s: Session | null = null;
    try {
      s = JSON.parse(load(window.sessionStorage, SESSION) || 'null') as Session | null;
    } catch {
      /* unlesbar: dann eben nicht */
    }
    const code = invited.length === CODE_LENGTH ? invited : cleanCode(s?.code ?? '');
    if (code.length !== CODE_LENGTH) {
      visitWorld(null);
      return false;
    }
    this.game.ui.hideStart();
    if (s?.host && s.code === code) void this.create(code);
    else void this.join(code, s?.code === code);
    return true;
  }

  /** Zurück zur Gruppe: aus Schmiede, Heldenhalle oder nach der Runde */
  show(): void {
    if (!this.room) {
      if (this.lastCode) void this.join(this.lastCode, true);
      else this.enter('home');
      return;
    }
    if (this.room.isHost && this.room.info.state !== 'open') this.room.setInfo({ state: 'open' });
    const card = this.card();
    const me = this.room.me;
    if (me.hero !== card.hero || String(me.arms) !== String(card.arms)) this.room.setMe(card);
    this.enter('room');
  }

  private enter(stage: Stage, text = ''): void {
    this.stage = stage;
    this.isOpen = true;
    this.game.ui.hideStart();
    this.root.classList.remove('hidden');
    this.root.dataset.stage = stage;
    this.drawn = '';
    if (stage === 'home') this.drawHome(text);
    else if (stage === 'wait') this.drawWait(text);
    else this.drawRoom();
  }

  private hide(): void {
    this.isOpen = false;
    this.root.classList.add('hidden');
    (document.activeElement as HTMLElement | null)?.blur();
  }

  /** Zurück ins Hauptmenü */
  private back(): void {
    this.attempt++;
    this.lastCode = '';
    save(window.sessionStorage, SESSION, '');
    visitWorld(null);
    this.hide();
    this.game.audio.uiClick();
    this.game.ui.showStart();
  }

  /** Raum verlassen. Eine laufende Runde muss vorher beendet sein. */
  private leave(): void {
    this.room?.leave(this.room.isHost ? 'Der Gastgeber hat den Raum geschlossen' : '');
    this.drop();
    this.back();
  }

  private drop(): void {
    this.room = null;
    this.early = [];
    for (const id of this.crew.ids) this.undress(id);
    save(window.sessionStorage, SESSION, '');
  }

  private undress(id: number): void {
    this.dressed.delete(id);
    this.labels.get(id)?.remove();
    this.labels.delete(id);
    // im Kampf gehört das Abbild der Runde
    if (!this.game.coop) this.crew.free(id);
  }

  /** So tritt man an */
  private card(): Card {
    const w = this.game.hero.loadout();
    return { name: this.name, hero: this.game.hero.id, arms: [w.melee, w.ranged] };
  }

  // ------------------------------------------------------------ Raum öffnen und finden
  private async create(code?: string): Promise<void> {
    const mine = ++this.attempt;
    this.enter('wait', 'Raum wird geöffnet …');
    const room = await Room.create(this.card(), { world: currentWorld(), difficulty: getDifficulty().id, state: 'open' }, code);
    if (mine !== this.attempt) {
      room.leave();
      return;
    }
    this.take(room);
  }

  /** `again` = war eben noch darin */
  private async join(raw: string, again = false): Promise<void> {
    const code = cleanCode(raw);
    if (code.length !== CODE_LENGTH) {
      this.enter('home', `Ein Raumcode hat ${CODE_LENGTH} Buchstaben.`);
      return;
    }
    const mine = ++this.attempt;
    this.lastCode = code;
    this.enter('wait', again ? `Zurück in Raum ${code} …` : `Suche Raum ${code} …`);
    const got = await Room.join(code, this.card(), again, () => mine !== this.attempt);
    if (mine !== this.attempt) {
      if (got instanceof Room) got.leave();
      return;
    }
    if (!(got instanceof Room)) {
      save(window.sessionStorage, SESSION, '');
      visitWorld(null);
      this.enter('home', FAILED[got.failed]);
      return;
    }
    this.take(got);
  }

  private take(room: Room): void {
    this.room = room;
    this.lastCode = room.code;
    save(window.sessionStorage, SESSION, JSON.stringify({ code: room.code, host: room.isHost } satisfies Session));
    room.onChange = () => this.stage === 'room' && this.isOpen && this.drawRoom();
    room.onInfo = () => this.follow();
    room.onJoined = (m) => {
      this.game.coop?.join(m);
      this.say(`${m.name} ist dabei`, m);
      if (this.isOpen) this.game.audio.charged();
    };
    room.onLeft = (m) => {
      this.game.coop?.leave(m.id);
      this.undress(m.id);
      this.say(`${m.name} ist gegangen`, m);
    };
    room.onStart = () => this.begin(false);
    room.onGame = (kind, from, body) => {
      const { coop } = this.game;
      if (coop) coop.receive(kind, from, body);
      else if (room.info.state === 'run' && this.early.length < 400) this.early.push([kind, from, body.slice()]);
    };
    room.onEnd = (why, lost) => this.ended(why, lost);
    if (this.follow()) return;
    this.enter('room');
  }

  private say(text: string, m: Member): void {
    this.game.coop?.hud.toast(text, TEAM_COLORS[m.id]);
  }

  /** Der Gastgeber spielt in einer anderen Welt: dorthin umziehen */
  private follow(): boolean {
    const { room } = this;
    if (!room || room.isHost || room.info.world === currentWorld() || this.away) return false;
    // Ohne Sitzungsspeicher fände man nach dem Neuladen nicht zurück
    if (!visitWorld(room.info.world)) {
      room.leave();
      this.drop();
      this.enter('home', 'Dein Browser erlaubt keinen Speicher, deshalb klappt der Wechsel in die Welt des Gastgebers nicht.');
      return true;
    }
    this.travel(room.info.world, () => window.location.reload());
    return true;
  }

  private travel(world: WorldId, go: () => void): void {
    this.away = true;
    this.attempt++;
    this.enter('wait', `Auf in die Welt „${worldDef(world).name}“ …`);
    window.setTimeout(go, 350);
  }

  private ended(why: string, lost: boolean): void {
    const { game } = this;
    if (this.away) return;
    const code = this.lastCode;
    this.drop();
    if (game.coop) {
      // Mitten im Kampf: Abrechnung zeigen, von dort geht es zurück zur Gruppe
      if (!lost) {
        this.lastCode = '';
        game.coop.hud.alone();
      }
      if (game.state === 'dead') {
        game.coop.hud.toast(why, '#ff8a7a');
        return;
      }
      game.coop.hud.verdict(lost ? 'Verbindung verloren' : 'Runde beendet', lost ? 'Der Gastgeber antwortet nicht mehr' : why);
      game.onPlayerDeath(true);
      return;
    }
    if (lost && code) void this.join(code, true);
    else if (this.isOpen) this.enter('home', why);
  }

  // ------------------------------------------------------------ Die Runde
  private begin(late: boolean): void {
    const { game, room } = this;
    if (!room) return;
    if (game.state !== 'menu') game.returnToMenu();
    game.leaveRooms();
    this.hide();
    if (!room.isHost) room.setMe({ ready: false });
    this.dressed.clear();
    for (const l of this.labels.values()) l.remove();
    this.labels.clear();
    const coop = new Coop(game, room, this.crew);
    coop.begin(late);
    for (const [k, from, b] of this.early) coop.receive(k, from, b);
    this.early = [];
    // Wer gerade woanders hinschaut, steigt mit der Pause ein
    if (document.hidden) game.pauseFromUi();
  }

  /** „Runde beenden“ in der Pause: Der Gastgeber beendet sie für alle, ein Gast geht. */
  quitRun(): void {
    const { coop } = this.game;
    if (!coop) return;
    if (coop.isHost) {
      coop.tell('over', 1);
      coop.flush(true);
      this.game.returnToMenu();
      return;
    }
    this.leaveRun();
  }

  /** Aus Kampf oder Abrechnung ganz hinaus */
  leaveRun(): void {
    this.room?.leave(this.room.isHost ? 'Der Gastgeber hat den Raum geschlossen' : '');
    this.game.coop?.end();
    this.drop();
    this.lastCode = '';
    visitWorld(null);
    this.game.returnToMenu();
  }

  /** Nach einer Runde: Gibt es eine Gruppe, zu der es zurückgeht? */
  get waiting(): boolean {
    return this.room !== null || this.lastCode !== '';
  }

  /** Die Maus lässt sich nur nach einem eigenen Klick fangen */
  askForMouse(go: (() => void) | null): void {
    if (go && navigator.userActivation?.isActive) {
      go();
      return;
    }
    this.askMouse = go;
    this.mouse.classList.toggle('hidden', !go);
  }

  // ------------------------------------------------------------ Ein Bild
  frame(dt: number): void {
    const { game, room } = this;
    if (this.askMouse && (game.state !== 'playing' || game.input.locked || game.input.allowUnlocked)) this.askForMouse(null);
    if (room?.isHost && room.info.state === 'run' && game.state === 'dead') room.setInfo({ state: 'over' });
    const crowd = this.isOpen && this.stage === 'room' ? room!.members.size - 1 : 0;
    const [shift, zoom] = FRAMING[Math.min(crowd, FRAMING.length - 1)];
    this.shift = damp(this.shift, shift, 4, dt);
    this.zoom = damp(this.zoom, zoom, 4, dt);
  }

  /** Die Gruppe steht im Menü nebeneinander */
  showcase(dt: number, yaw: number): void {
    const { game, room } = this;
    if (!room || game.coop) return;
    const cam = game.camera;
    cam.getWorldDirection(_v);
    const l = Math.hypot(_v.x, _v.z) || 1;
    const fx = _v.x / l;
    const fz = _v.z / l;
    const at = game.player.pos;
    let i = 0;
    for (const m of room.members.values()) {
      if (m.id === room.me.id) {
        this.label(m, at);
        continue;
      }
      const g = this.crew.get(m.id);
      const look = `${m.hero}|${m.arms}`;
      if (this.dressed.get(m.id) !== look) {
        this.dressed.set(m.id, look);
        g.clear();
        g.dress(m.hero, TEAM_COLORS[m.id]);
        g.player.arm([...m.arms], 0, 1);
        g.show(true);
      }
      const [side, back] = PLACES[i++ % PLACES.length];
      // rechts = Blickrichtung um 90° gedreht
      g.pose(dt, at.x - fz * side + fx * back, at.z + fx * side + fz * back, yaw - side * 0.1);
      this.label(m, g.player.pos);
    }
  }

  private label(m: Member, p: THREE.Vector3): void {
    let el = this.labels.get(m.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'co-tag';
      el.style.setProperty('--c', TEAM_COLORS[m.id]);
      this.tags.appendChild(el);
      this.labels.set(m.id, el);
    }
    const text = m.name + (m.ready ? ' ✓' : '');
    if (el.textContent !== text) el.textContent = text;
    _v.set(p.x, p.y + 2.45, p.z).project(this.game.camera);
    el.style.transform = `translate(-50%, -100%) translate(${((_v.x * 0.5 + 0.5) * window.innerWidth).toFixed(1)}px, ${((-_v.y * 0.5 + 0.5) * window.innerHeight).toFixed(1)}px)`;
  }

  // ------------------------------------------------------------ Bedienung
  private onInput(el: HTMLInputElement): void {
    if (el.id === 'co-name') {
      this.name = cleanName(el.value);
      save(window.localStorage, NAME, this.name);
    } else if (el.id === 'co-code') {
      const v = cleanCode(el.value);
      if (v !== el.value) el.value = v;
      (this.body.querySelector('[data-do="join"]') as HTMLButtonElement).disabled = v.length !== CODE_LENGTH;
    }
  }

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-do]');
    if (!el || (el as HTMLButtonElement).disabled) return;
    const { game, room } = this;
    game.audio.start();
    game.audio.uiClick();
    switch (el.dataset.do) {
      case 'create':
        void this.create();
        break;
      case 'join':
        void this.join((this.body.querySelector('#co-code') as HTMLInputElement).value);
        break;
      case 'cancel':
        this.attempt++;
        this.lastCode = '';
        save(window.sessionStorage, SESSION, '');
        this.enter('home');
        break;
      case 'back':
        this.back();
        break;
      case 'leave':
        this.leave();
        break;
      case 'link':
        void this.invite(el);
        break;
      case 'code':
        void this.copy(room!.code, el, 'Kopiert');
        break;
      case 'ready':
        room!.setMe({ ready: !room!.me.ready });
        break;
      case 'go':
        if (room!.isHost) room!.start();
        else this.begin(true);
        break;
      case 'hero':
      case 'forge':
        this.hide();
        if (room!.me.ready && !room!.isHost) room!.setMe({ ready: false });
        game.visitFromLobby(el.dataset.do);
        break;
      case 'diff':
        setDifficulty(el.dataset.id as DifficultyId);
        game.ui.syncDifficulty();
        room!.setInfo({ difficulty: el.dataset.id as DifficultyId });
        break;
      case 'world': {
        const id = el.dataset.id as WorldId;
        if (id === currentWorld()) break;
        room!.setInfo({ world: id });
        this.travel(id, () => {
          if (!travelTo(id)) window.location.reload();
        });
        break;
      }
    }
  }

  private async invite(el: HTMLElement): Promise<void> {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', this.room!.code);
    // am Handy geht es direkt in den Messenger
    if (this.game.touch.enabled && navigator.share) {
      try {
        await navigator.share({ title: 'Klingensturm', text: 'Komm in meine Runde!', url: url.href });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    await this.copy(url.href, el, 'Link kopiert');
  }

  private async copy(text: string, el: HTMLElement, done: string): Promise<void> {
    let ok = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement('textarea');
      t.value = text;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      ok = document.execCommand('copy');
      t.remove();
    }
    const label = el.querySelector('span') ?? el;
    const before = el.dataset.label ?? label.textContent ?? '';
    el.dataset.label = before;
    label.textContent = ok ? done : text;
    window.setTimeout(() => (label.textContent = before), ok ? 1500 : 8000);
  }

  // ------------------------------------------------------------ Seiten
  private drawHome(note: string): void {
    const touch = this.game.touch.enabled;
    this.body.innerHTML = `
      ${note ? `<p class="co-note warn">${esc(note)}</p>` : ''}
      <label class="co-field"><span>Dein Name</span><input id="co-name" maxlength="16" autocomplete="off" spellcheck="false" enterkeyhint="done"></label>
      <div class="co-ways">
        <section>
          <h3>Raum öffnen</h3>
          <p>Du bist Gastgeber und bekommst einen Code, den du deinen Freunden schickst.</p>
          <button class="btn" data-do="create">Raum öffnen</button>
        </section>
        <section>
          <h3>Beitreten</h3>
          <p>Du hast einen Code bekommen? Hier eingeben, dann stehst du gleich daneben.</p>
          <div class="co-join">
            <input id="co-code" maxlength="${CODE_LENGTH + 2}" placeholder="CODE" aria-label="Raumcode" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go">
            <button class="btn" data-do="join" disabled>Beitreten</button>
          </div>
        </section>
      </div>
      <p class="co-note">Ihr kämpft gemeinsam gegen dieselbe Horde. Jeder behält seinen Helden, seine Waffen und seine Beute. Eure Geräte sind dabei direkt miteinander verbunden.</p>
      <div class="co-foot"><button class="btn ghost" data-do="back">Zurück${touch ? '' : ' · Esc'}</button></div>`;
    const name = this.body.querySelector('#co-name') as HTMLInputElement;
    name.value = this.name;
    if (this.lastCode) {
      const code = this.body.querySelector('#co-code') as HTMLInputElement;
      code.value = this.lastCode;
      this.onInput(code);
    }
  }

  private drawWait(text: string): void {
    this.body.innerHTML = `<div class="co-wait"><i></i><b>${esc(text)}</b>${this.away ? '' : '<button class="btn ghost" data-do="cancel">Abbrechen</button>'}</div>`;
  }

  private drawRoom(): void {
    const room = this.room!;
    const { info, me } = room;
    const host = room.isHost;
    const all = [...room.members.values()].sort((a, b) => a.id - b.id);
    const waiting = all.filter((m) => !m.ready).length;
    const seats = all
      .map((m) => {
        const ping = m.id === 0 ? 0 : m.id === me.id ? room.rttTo(0) : m.ping;
        const net = ping < 90 ? 'good' : ping < 190 ? 'ok' : 'bad';
        return `<li style="--c:${TEAM_COLORS[m.id]}" class="${m.ready ? 'ready' : ''}"><b class="tm-ico">${heroIcon(m.hero)}</b><div><strong>${esc(m.name)}${m.id === me.id ? ' <em>du</em>' : ''}</strong><small>${heroById(m.hero).name}</small></div>${ping ? `<i class="tm-net ${net}" title="Verbindung: ${Math.round(ping)} ms"></i>` : ''}<span>${m.id === 0 ? 'Gastgeber' : m.ready ? 'Bereit' : 'Noch nicht bereit'}</span></li>`;
      })
      .concat(Array.from({ length: MAX_PLAYERS - all.length }, () => '<li class="free"><b class="tm-ico">+</b><div><strong>Freier Platz</strong></div></li>'))
      .join('');
    const world = worldDef(info.world);
    const diff = difficultyById(info.difficulty) ?? DIFFICULTIES[2];
    const pick = host
      ? `<div class="co-pick"><h3>Welt</h3><div>${WORLDS.map((w) => `<button data-do="world" data-id="${w.id}" style="--c:${w.color}" class="${w.id === info.world ? 'on' : ''}">${w.name}</button>`).join('')}</div></div>
         <div class="co-pick"><h3>Schwierigkeit</h3><div>${DIFFICULTIES.map((d) => `<button data-do="diff" data-id="${d.id}" style="--c:${d.color}" class="${d.id === info.difficulty ? 'on' : ''}">${icon(d.icon)}${d.name}</button>`).join('')}</div></div>`
      : `<div class="co-pick view"><h3>Der Gastgeber hat gewählt</h3><div><span style="--c:${world.color}">${world.name}</span><span style="--c:${diff.color}">${icon(diff.icon)}${diff.name}</span></div></div>`;
    let main: string;
    if (host) {
      const alone = all.length < 2;
      main = `<button class="btn" data-do="go" ${alone ? 'disabled' : ''}><span>Runde starten</span><small>${alone ? 'Warte auf Mitspieler' : waiting ? (waiting === 1 ? 'Einer ist noch nicht bereit' : `${waiting} sind noch nicht bereit`) : 'Alle sind bereit'}</small></button>`;
    } else if (info.state === 'run') main = '<button class="btn" data-do="go"><span>Jetzt dazustoßen</span><small>Die Runde läuft schon</small></button>';
    else if (info.state === 'over') main = '<button class="btn" disabled><span>Gleich geht es weiter</span><small>Der Gastgeber sieht sich noch das Ergebnis an</small></button>';
    else main = `<button class="btn ${me.ready ? 'on' : ''}" data-do="ready"><span>${me.ready ? 'Bereit ✓' : 'Ich bin bereit'}</span><small>${me.ready ? 'Der Gastgeber startet die Runde' : 'Dann kann der Gastgeber starten'}</small></button>`;
    const signal = !host || room.signal !== 'weg' ? '' : '<p class="co-note warn">Der Raum ist noch nicht erreichbar. Bist du online?</p>';
    const html = `
      <div class="co-code"><div aria-label="Raumcode ${room.code}">${[...room.code].map((c) => `<b>${c}</b>`).join('')}</div><button class="btn" data-do="link"><span>${this.game.touch.enabled ? 'Einladen' : 'Link kopieren'}</span></button><button class="btn ghost" data-do="code"><span>Nur den Code</span></button></div>
      ${signal}
      <ul class="co-seats">${seats}</ul>
      ${pick}
      <div class="co-main">${main}</div>
      <div class="co-foot"><button class="btn ghost" data-do="hero">Held wechseln</button><button class="btn ghost" data-do="forge">Schmiede</button><button class="btn ghost" data-do="leave">Verlassen</button></div>`;
    if (html === this.drawn) return;
    this.drawn = html;
    this.body.innerHTML = html;
  }
}
