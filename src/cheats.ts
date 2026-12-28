import { icon } from './icons';
import type { BossId } from './boss/common';
import { AFFIXES, ELITE_TYPES, type AffixId } from './boss/elites';
import * as THREE from 'three';
import type { EnemyType } from './enemies';
import type { Game } from './game';
import { SUPERS, superById, type SuperKind } from './supers';
import { DIFFICULTIES, difficultyById, getDifficulty, setDifficulty } from './difficulty';
import { UPGRADES } from './upgrades';
import { WEAPONS, weaponById } from './weapons';
import { MODS } from './forge';
import { LANDMARKS, type LandmarkKind } from './landmarks';
import { RELICS, relicById, type RelicId } from './relics';
import { HEROES } from './heroes';
import { isWorldId, travelTo, worldDef, WORLDS } from './worlds/defs';

/**
 * Cheat-Konsole. Öffnen: Minus, Plus, I, G und P gleichzeitig gedrückt halten.
 * Befehle tippen (Tab ergänzt, ↑/↓ blättert durch den Verlauf) oder die
 * Schnellknöpfe benutzen. Esc schließt.
 */

export interface CheatHooks {
  /** Spiel anhalten, weil die Konsole aufgeht. false = gerade nicht möglich */
  open(): boolean;
  close(): void;
  startWave(n: number): void;
  spawn(type: EnemyType, count: number): void;
  boss(id: BossId): void;
  elite(affixes: AffixId[], type: EnemyType): void;
  killAll(): number;
  grantLevels(n: number): void;
}

type Line = { text: string; kind: 'in' | 'ok' | 'err' | 'info' };

const TOKENS = ['minus', 'plus', 'i', 'g', 'p'] as const;
type Token = (typeof TOKENS)[number];

function tokenFor(e: KeyboardEvent): Token | null {
  const k = e.key;
  if (k === '-' || k === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus') return 'minus';
  if (k === '+' || k === '*' || k === '=' || e.code === 'NumpadAdd' || e.code === 'Equal' || e.code === 'BracketRight') return 'plus';
  if (e.code === 'KeyI') return 'i';
  if (e.code === 'KeyG') return 'g';
  if (e.code === 'KeyP') return 'p';
  return null;
}

const ENEMY_TYPES: EnemyType[] = ['grunt', 'runner', 'brute', 'shooter', 'boss', 'tick', 'mimic', 'sniper', 'slime', 'chain', 'worm', 'drummer', 'eye', 'shepherd', 'goblin', 'wraith'];

/** deutsche Namen für `spawn` */
const ENEMY_ALIAS: Record<string, EnemyType> = {
  zecke: 'tick',
  gierschlund: 'mimic',
  schütze: 'sniper',
  schleim: 'slime',
  kette: 'chain',
  wurm: 'worm',
  trommler: 'drummer',
  auge: 'eye',
  hirte: 'shepherd',
  wichtel: 'goblin',
  geist: 'wraith',
};
/** die zehn neuen Gegner für `spawn alle` */
const NEW_TEN: EnemyType[] = ['tick', 'mimic', 'sniper', 'slime', 'chain', 'worm', 'drummer', 'eye', 'shepherd', 'goblin'];

const BOSS_ALIAS: Record<string, BossId> = {
  grollhorn: 'grollhorn',
  glöckner: 'glockner',
  glockner: 'glockner',
  spiegel: 'spiegel',
  sternwächter: 'sternwart',
  sternwart: 'sternwart',
  dämon: 'demon',
  demon: 'demon',
};
const AFFIX_ALIAS: Record<string, AffixId> = {
  bollwerk: 'bollwerk',
  glut: 'glut',
  sturm: 'sturm',
  schatten: 'schatten',
  wächter: 'waechter',
  waechter: 'waechter',
  blut: 'blut',
};
const ELITE_ALIAS: Record<string, EnemyType> = { ghul: 'grunt', imp: 'runner', oger: 'brute', kultist: 'shooter' };

/** Was die Horde angeht, rechnet im Koop der Gastgeber */
const HOST_ONLY = new Set(['ereignis', 'welle', 'spawn', 'boss', 'elite']);
/** … und das hier legt er vor der Runde im Raum fest */
const ROOM_ONLY = new Set(['welt', 'schwierigkeit']);

interface Cmd {
  names: string[];
  usage: string;
  help: string;
  run: (args: string[]) => string | void;
}

export class CheatConsole {
  /** Schaden wird ignoriert */
  god = false;
  /** Stufenaufstiege ohne Kartenauswahl (zufällige Verbesserungen) */
  autoLevel = false;
  /** Erfahrung strömt unendlich */
  xpInf = false;
  /** Superattacke ist immer geladen */
  superInf = false;

  private held = new Map<string, Token>();
  /** Zeitpunkt des letzten Drückens je Taste – viele Tastaturen melden 5 gleichzeitige Tasten nicht
   *  (Ghosting), daher zählt eine Taste auch, wenn sie in den letzten Sekunden gedrückt wurde. */
  private pressedAt = new Map<Token, number>();
  private root: HTMLDivElement;
  private log: HTMLDivElement;
  private input: HTMLInputElement;
  private armory: HTMLDivElement;
  private toggles: HTMLDivElement;
  private history: string[] = [];
  private histIdx = -1;
  private cmds: Cmd[] = [];
  private xpT = 0;
  isOpen = false;

  constructor(
    private game: Game,
    private hooks: CheatHooks,
  ) {
    this.buildCommands();
    this.root = document.createElement('div');
    this.root.className = 'cheat-console';
    this.root.innerHTML = `
      <div class="cc-head">
        <span class="cc-title">⚙ CHEAT-KONSOLE</span>
        <span class="cc-hint"><kbd>Tab</kbd> ergänzen · <kbd>↑</kbd><kbd>↓</kbd> Verlauf · <kbd>Esc</kbd> schließen · <b>hilfe</b> zeigt alle Befehle</span>
      </div>
      <div class="cc-body">
        <div class="cc-left">
          <div class="cc-log"></div>
          <div class="cc-line"><span>&gt;</span><input type="text" spellcheck="false" autocomplete="off" placeholder="Befehl eingeben, z. B.  stufe 10   ·   waffen   ·   super meteor 3" /></div>
        </div>
        <div class="cc-right">
          <div class="cc-toggles"></div>
          <div class="cc-group"><div class="cc-gt">Spieler</div><div class="cc-btns" data-g="player"></div></div>
          <div class="cc-group"><div class="cc-gt">Superattacken</div><div class="cc-btns" data-g="super"></div></div>
          <div class="cc-group"><div class="cc-gt">Welt & Gegner</div><div class="cc-btns" data-g="world"></div></div>
          <div class="cc-group"><div class="cc-gt">Schmiede – Mutation auf die geführte Waffe</div><div class="cc-btns" data-g="forge"></div></div>
          <div class="cc-group"><div class="cc-gt">Waffenkammer – klicken zum Ausrüsten</div><div class="cc-armory"></div></div>
        </div>
      </div>`;
    document.body.appendChild(this.root);
    this.log = this.root.querySelector('.cc-log') as HTMLDivElement;
    this.input = this.root.querySelector('input') as HTMLInputElement;
    this.armory = this.root.querySelector('.cc-armory') as HTMLDivElement;
    this.toggles = this.root.querySelector('.cc-toggles') as HTMLDivElement;
    this.buildButtons();

    // Tastenkombination – in der Capture-Phase, damit nichts anderes dazwischenfunkt
    window.addEventListener(
      'keydown',
      (e) => {
        const t = tokenFor(e);
        if (t) {
          this.held.set(e.code, t);
          this.pressedAt.set(t, performance.now());
        }
        if (!this.isOpen && this.comboComplete()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.show();
        }
      },
      true,
    );
    window.addEventListener('keyup', (e) => this.held.delete(e.code), true);
    window.addEventListener('blur', () => this.held.clear());
    // Sicherheitsnetz für Mac/Windows-Eigenheiten: Tastenauf-Events können verloren gehen
    window.addEventListener('pointerdown', () => this.held.clear());

    this.input.addEventListener('keydown', (e) => {
      // nichts davon soll das Spiel erreichen (M = Ton, Ziffern = Waffen …)
      e.stopPropagation();
      if (e.key === 'Enter') {
        const v = this.input.value.trim();
        this.input.value = '';
        if (v) this.exec(v);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.hide();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.history.length) {
          this.histIdx = Math.max(0, (this.histIdx < 0 ? this.history.length : this.histIdx) - 1);
          this.input.value = this.history[this.histIdx];
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.histIdx >= 0) {
          this.histIdx++;
          this.input.value = this.histIdx < this.history.length ? this.history[this.histIdx] : '';
          if (this.histIdx >= this.history.length) this.histIdx = -1;
        }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        this.complete();
      }
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.root.addEventListener('mousedown', (e) => e.stopPropagation());

    this.print('Willkommen, Schummler. Tippe hilfe für alle Befehle.', 'info');
  }

  /** Hält gerade jemand Teile der Kombination? (P soll dann nicht pausieren) */
  comboHeld(): boolean {
    let n = 0;
    for (const t of TOKENS) if (this.active(t, 900)) n++;
    return n >= 2;
  }

  /** gehalten oder vor kurzem gedrückt */
  private active(t: Token, windowMs: number): boolean {
    for (const v of this.held.values()) if (v === t) return true;
    const at = this.pressedAt.get(t);
    return at !== undefined && performance.now() - at < windowMs;
  }

  private comboComplete(): boolean {
    return TOKENS.every((t) => this.active(t, 1500));
  }

  // ------------------------------------------------------------ Öffnen
  show(): void {
    if (this.isOpen) return;
    if (!this.hooks.open()) return;
    this.isOpen = true;
    this.held.clear();
    this.pressedAt.clear();
    this.root.classList.add('open');
    this.refresh();
    // gerade gedrückte Tasten nicht ins Eingabefeld schreiben
    window.setTimeout(() => {
      this.input.value = '';
      this.input.focus();
    }, 60);
    this.game.audio.uiClick();
  }

  hide(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.remove('open');
    this.input.blur();
    this.hooks.close();
  }

  /** pro Frame aus dem Spiel */
  update(dt: number): void {
    const g = this.game;
    if (this.superInf && g.supers.owned && !g.supers.active) g.supers.charge = g.supers.needed;
    if (this.xpInf && !g.player.dead) {
      this.xpT -= dt;
      if (this.xpT <= 0) {
        this.xpT = 0.35;
        g.player.gainXp(g.player.xpNext / Math.max(0.01, g.player.stats.xpGain));
      }
    }
  }

  // ---------------------------------------------------------- Ausgabe
  private print(text: string, kind: Line['kind'] = 'ok'): void {
    const el = document.createElement('div');
    el.className = `cc-l ${kind}`;
    el.textContent = text;
    this.log.appendChild(el);
    while (this.log.children.length > 140) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }

  private exec(line: string): void {
    this.history.push(line);
    if (this.history.length > 60) this.history.shift();
    this.histIdx = -1;
    this.print(`> ${line}`, 'in');
    const [name, ...args] = line.split(/\s+/);
    const cmd = this.cmds.find((c) => c.names.includes(name.toLowerCase()));
    if (!cmd) {
      this.print(`Unbekannter Befehl „${name}“. Tippe hilfe.`, 'err');
      return;
    }
    const { coop } = this.game;
    if (coop && (ROOM_ONLY.has(cmd.names[0]) || (!coop.isHost && HOST_ONLY.has(cmd.names[0])))) {
      this.print(ROOM_ONLY.has(cmd.names[0]) ? 'Im Koop wählt das der Gastgeber vor der Runde.' : 'Im Koop kann das nur der Gastgeber.', 'err');
      return;
    }
    try {
      const out = cmd.run(args.map((a) => a.toLowerCase()));
      if (out) this.print(out, 'ok');
    } catch (err) {
      this.print(`Fehler: ${(err as Error).message}`, 'err');
    }
    this.refresh();
  }

  private complete(): void {
    const v = this.input.value;
    const parts = v.split(/\s+/);
    if (parts.length === 1) {
      const all = this.cmds.flatMap((c) => c.names).filter((n) => n.startsWith(parts[0].toLowerCase()));
      if (all.length === 1) this.input.value = `${all[0]} `;
      else if (all.length > 1) this.print(all.join('   '), 'info');
      return;
    }
    // zweites Wort: Waffen, Superattacken, Gegner, Upgrades
    const head = parts[0].toLowerCase();
    const pool =
      head === 'waffe' || head === 'give'
        ? WEAPONS.map((w) => w.id)
        : head === 'super'
          ? [...SUPERS.map((s) => s.id), 'voll', 'unendlich', 'liste']
          : head === 'spawn'
            ? [...ENEMY_TYPES, ...Object.keys(ENEMY_ALIAS), 'alle']
            : head === 'boss'
              ? Object.keys(BOSS_ALIAS)
              : head === 'elite'
                ? [...Object.keys(AFFIX_ALIAS), ...Object.keys(ELITE_ALIAS), 'alle']
            : head === 'held' || head === 'hero'
              ? HEROES.map((h) => h.id)
              : head === 'upgrade'
              ? UPGRADES.map((u) => u.id)
              : head === 'xp'
                ? ['unendlich']
                : head === 'schwierigkeit' || head === 'diff' || head === 'modus'
                  ? DIFFICULTIES.map((d) => d.id)
                  : head === 'relikt' || head === 'relic'
                    ? [...RELICS.map((r) => r.id), 'wahl', 'alle', 'chronik', 'liste', 'weg']
                    : head === 'ort' || head === 'poi'
                      ? [...LANDMARKS.map((l) => l.id), 'alle']
                      : [];
    const last = parts[parts.length - 1].toLowerCase();
    const hits = pool.filter((p) => p.startsWith(last));
    if (hits.length === 1) {
      parts[parts.length - 1] = hits[0];
      this.input.value = `${parts.join(' ')} `;
    } else if (hits.length > 1) this.print(hits.join('   '), 'info');
  }

  // -------------------------------------------------------- Befehle
  private buildCommands(): void {
    const g = this.game;
    const p = () => g.player;
    const num = (s: string | undefined, def: number) => {
      if (s === undefined) return def;
      const v = Number(s.replace(',', '.'));
      if (!Number.isFinite(v)) throw new Error(`„${s}“ ist keine Zahl`);
      return v;
    };
    const onOff = (arg: string | undefined, cur: boolean) => (arg === 'an' || arg === 'on' ? true : arg === 'aus' || arg === 'off' ? false : !cur);

    this.cmds = [
      {
        names: ['welt', 'world'],
        usage: 'welt <zwielicht|glut|frost|moor>',
        help: 'in eine andere Welt reisen (lädt die Seite neu)',
        run: (a) => {
          const id = a[0] ?? '';
          if (!isWorldId(id)) return `Welten: ${WORLDS.map((w) => `${w.id} (${w.name})`).join(', ')}`;
          g.meta.flush();
          return travelTo(id) ? `Reise nach ${worldDef(id).name} …` : 'Speichern nicht möglich';
        },
      },
      {
        names: ['ereignis', 'event'],
        usage: 'ereignis',
        help: 'löst das Ereignis der Welt sofort aus',
        run: () => g.realm.triggerEvent(),
      },
      {
        names: ['hilfe', 'help', '?'],
        usage: 'hilfe',
        help: 'zeigt alle Befehle',
        run: () => {
          for (const c of this.cmds) this.print(`${c.usage.padEnd(30)} ${c.help}`, 'info');
        },
      },
      {
        names: ['xp'],
        usage: 'xp <menge> | xp unendlich',
        help: 'Erfahrung geben – „unendlich“ lässt sie ohne Ende strömen',
        run: (a) => {
          if (a[0] === 'unendlich' || a[0] === 'inf' || a[0] === 'infinite') {
            this.xpInf = !this.xpInf;
            this.autoLevel = this.xpInf || this.autoLevel;
            return `Unendliche Erfahrung: ${this.xpInf ? 'AN (Aufstiege laufen automatisch)' : 'AUS'}`;
          }
          const n = num(a[0], 1000);
          p().gainXp(n / Math.max(0.01, p().stats.xpGain));
          return `+${n} Erfahrung`;
        },
      },
      {
        names: ['stufe', 'level', 'lvl'],
        usage: 'stufe <anzahl>',
        help: 'sofort Stufen aufsteigen (zufällige Verbesserungen)',
        run: (a) => {
          const n = Math.max(1, Math.min(200, Math.round(num(a[0], 10))));
          this.hooks.grantLevels(n);
          return `+${n} Stufen → Stufe ${p().level}`;
        },
      },
      {
        names: ['autolevel', 'auto'],
        usage: 'autolevel [an|aus]',
        help: 'Stufenaufstiege ohne Kartenauswahl',
        run: (a) => {
          this.autoLevel = onOff(a[0], this.autoLevel);
          return `Automatische Aufstiege: ${this.autoLevel ? 'AN' : 'AUS'}`;
        },
      },
      {
        names: ['gott', 'god', 'unsterblich'],
        usage: 'gott [an|aus]',
        help: 'unverwundbar',
        run: (a) => {
          this.god = onOff(a[0], this.god);
          p().god = this.god;
          return `Gottmodus: ${this.god ? 'AN' : 'AUS'}`;
        },
      },
      {
        names: ['heilen', 'heal'],
        usage: 'heilen',
        help: 'volles Leben',
        run: () => {
          p().hp = p().stats.maxHp;
          return 'Vollständig geheilt';
        },
      },
      {
        names: ['leben', 'hp', 'maxhp'],
        usage: 'leben <max>',
        help: 'maximales Leben setzen (und auffüllen)',
        run: (a) => {
          const n = Math.max(1, num(a[0], 1000));
          p().stats.maxHp = n;
          p().hp = n;
          return `Max. Leben = ${n}`;
        },
      },
      {
        names: ['schaden', 'damage', 'dmg'],
        usage: 'schaden <faktor>',
        help: 'gesamten Waffenschaden multiplizieren',
        run: (a) => {
          const f = num(a[0], 2);
          p().stats.swordDamage *= f;
          p().stats.bowDamage *= f;
          return `Schaden ×${f}`;
        },
      },
      {
        names: ['tempo', 'speed'],
        usage: 'tempo <faktor>',
        help: 'Laufgeschwindigkeit multiplizieren',
        run: (a) => {
          const f = num(a[0], 1.5);
          p().stats.moveSpeed *= f;
          return `Tempo ×${f} (jetzt ${p().stats.moveSpeed.toFixed(1)})`;
        },
      },
      {
        names: ['angriffstempo', 'atkspeed', 'as'],
        usage: 'angriffstempo <faktor>',
        help: 'Nahkampftempo und Fernkampf-Aufladung beschleunigen',
        run: (a) => {
          const f = num(a[0], 1.5);
          p().stats.attackSpeed *= f;
          p().stats.bowChargeSpeed *= f;
          return `Angriffstempo ×${f}`;
        },
      },
      {
        names: ['waffen', 'weapons', 'alle'],
        usage: 'waffen',
        help: `alle ${WEAPONS.length} Waffen ins Inventar legen (nur diese Runde)`,
        run: () => {
          const pl = p();
          const melee = pl.inventory[pl.meleeIdx];
          const ranged = pl.inventory[pl.rangedIdx];
          pl.inventory = WEAPONS.map((w) => w.id);
          pl.meleeIdx = pl.inventory.indexOf(melee);
          pl.rangedIdx = pl.inventory.indexOf(ranged);
          return `Alle ${WEAPONS.length} Waffen freigeschaltet – Slots 1–0 per Taste, der Rest über die Waffenkammer rechts`;
        },
      },
      {
        names: ['waffe', 'give'],
        usage: 'waffe <id>',
        help: 'eine Waffe geben und ausrüsten (Tab ergänzt die ID)',
        run: (a) => {
          const id = a[0];
          if (!id || !WEAPONS.some((w) => w.id === id)) throw new Error(`Waffen: ${WEAPONS.map((w) => w.id).join(', ')}`);
          this.equipWeapon(id);
          return `${weaponById(id).name} ausgerüstet`;
        },
      },
      {
        names: ['material', 'mats'],
        usage: 'material [anzahl]',
        help: 'jedes Schmiede-Material gutschreiben (dauerhaft)',
        run: (a) => {
          const n = Math.max(1, Math.min(9999, Math.floor(Number(a[0] ?? 100)) || 100));
          g.meta.cheatMaterials(n);
          return `+${n} von jedem Material in der Schmiede`;
        },
      },
      {
        names: ['freischalten', 'unlock'],
        usage: 'freischalten',
        help: 'alle Schmiedewaffen bauen und alles auf Stufe 5 (dauerhaft)',
        run: () => {
          g.meta.cheatUnlockAll();
          return 'Schmiede komplett: alle Waffen gebaut und auf Stufe 5';
        },
      },
      {
        names: ['held', 'hero'],
        usage: 'held <name>',
        help: `Helden wechseln: ${HEROES.map((h) => h.id).join(', ')}`,
        run: (a) => {
          const want = (a[0] ?? '').toLowerCase();
          const hero = want ? HEROES.find((h) => h.id.startsWith(want) || h.name.toLowerCase().startsWith(want)) : undefined;
          if (!hero) return `Held: ${HEROES.map((h) => h.id).join(', ')}`;
          g.hero.switchTo(hero.id);
          return `Du bist jetzt: ${hero.name}`;
        },
      },
      {
        names: ['helden', 'heroes'],
        usage: 'helden [sperren]',
        help: 'alle Helden freischalten – „sperren“ setzt den Fortschritt zurück (dauerhaft)',
        run: (a) => {
          if (a[0] === 'sperren' || a[0] === 'reset') {
            g.hero.store.wipe();
            g.hero.switchTo('ritter');
            return 'Helden-Fortschritt gelöscht';
          }
          g.hero.store.cheatUnlockAll();
          return 'Alle Helden freigeschaltet';
        },
      },
      {
        names: ['ader', 'kristall'],
        usage: 'ader',
        help: 'eine Kristallader in der Nähe erscheinen lassen',
        run: () => (g.spawnNode(false) ? 'Kristallader aufgetaucht' : 'Es stehen schon genug Vorkommen auf der Karte'),
      },
      {
        names: ['baum', 'holz'],
        usage: 'baum',
        help: 'einen Sonderbaum in der Nähe wachsen lassen',
        run: () => (g.spawnNode(true) ? 'Sonderbaum gewachsen' : 'Es stehen schon genug Vorkommen auf der Karte'),
      },
      {
        names: ['relikt', 'relic'],
        usage: 'relikt <id|wahl|alle|chronik|weg>',
        help: 'Relikt geben, Auswahl öffnen, alle Relikte/Chronik freischalten oder entfernen',
        run: (a) => {
          const w = a[0];
          if (!w || w === 'liste') return RELICS.map((r) => `${r.id} (${r.name})`).join(', ');
          if (w === 'weg') {
            g.relics.clear(g);
            return 'Alle Relikte dieser Runde entfernt';
          }
          if (w === 'chronik') {
            g.chronicle.cheatUnlockAll();
            return 'Chronik komplett: alle Taten & Relikte freigeschaltet';
          }
          if (w === 'alle') {
            for (const r of RELICS) g.relics.add(r.id, g);
            return `Alle ${RELICS.length} Relikte erhalten`;
          }
          if (w === 'wahl') {
            g.landmarks.cheatChoice();
            window.setTimeout(() => this.hide(), 0);
            return 'Öffne Reliktauswahl …';
          }
          const found = RELICS.find((r) => r.id === (w as RelicId));
          if (!found) throw new Error(`Relikte: ${RELICS.map((r) => r.id).join(', ')}`);
          g.relics.add(found.id, g);
          return `Relikt erhalten: ${relicById(found.id).name} (×${g.relics.count(found.id)})`;
        },
      },
      {
        names: ['ort', 'poi'],
        usage: 'ort [truhe|blutaltar|obelisk|fluchstein|quelle|schmiedefeuer|glocke|stern|alle]',
        help: 'einen Ort auf der Karte in deiner Nähe erscheinen lassen',
        run: (a) => {
          const w = a[0];
          if (w === 'alle') {
            for (const l of LANDMARKS) g.landmarks.spawnOne(l.id);
            return `Alle ${LANDMARKS.length} Orte in deiner Nähe erschienen`;
          }
          if (w && !LANDMARKS.some((l) => l.id === w)) {
            throw new Error(`Orte: ${LANDMARKS.map((l) => l.id).join(', ')}, alle`);
          }
          const made = g.landmarks.spawnOne(w as LandmarkKind | undefined);
          return made ? `Ort erschienen: ${LANDMARKS.find((l) => l.id === made)!.name}` : 'Es stehen schon genug Orte auf der Karte';
        },
      },
      {
        names: ['rune', 'mutation'],
        usage: 'rune <id> | weg',
        help: `Mutation auf die geführte Waffe legen: ${MODS.map((m) => m.id).join(', ')}`,
        run: (a) => {
          const pl = p();
          if (a[0] === 'weg') {
            pl.forge.reset(pl.meleeDef.id);
            pl.forge.reset(pl.rangedDef.id);
            return 'Beide geführten Waffen sind wieder wie neu';
          }
          const mod = MODS.find((m) => m.id === a[0]);
          if (!mod) throw new Error(`Mutationen: ${MODS.map((m) => `${m.id} (${m.name})`).join(', ')}`);
          const weapon = mod.cat === 'melee' ? pl.meleeDef : pl.rangedDef;
          g.grantMod(weapon, mod);
          return `${mod.name} auf ${weapon.name}`;
        },
      },
      {
        names: ['super'],
        usage: 'super <id> [stufe] | voll | unendlich | liste',
        help: 'Superattacke wählen / laden',
        run: (a) => {
          const s = g.supers;
          if (!a[0] || a[0] === 'liste') return SUPERS.map((d) => `${d.id} (${d.name})`).join(', ');
          if (a[0] === 'voll' || a[0] === 'laden') {
            if (!s.owned) throw new Error('Noch keine Superattacke – erst super <id>');
            s.charge = s.needed;
            return 'Superattacke geladen – drücke Q';
          }
          if (a[0] === 'unendlich' || a[0] === 'inf') {
            this.superInf = !this.superInf;
            return `Unendliche Superattacke: ${this.superInf ? 'AN' : 'AUS'}`;
          }
          const id = a[0] as SuperKind;
          if (!SUPERS.some((d) => d.id === id)) throw new Error(`Superattacken: ${SUPERS.map((d) => d.id).join(', ')}`);
          const rank = Math.max(1, Math.min(3, Math.round(num(a[1], 1))));
          s.owned = id;
          s.rank = rank;
          s.charge = s.needed;
          return `${superById(id).name} Stufe ${rank} – geladen, drücke Q`;
        },
      },
      {
        names: ['welle', 'wave'],
        usage: 'welle <n>',
        help: 'sofort zu Welle n springen',
        run: (a) => {
          const n = Math.max(1, Math.round(num(a[0], g.wave + 1)));
          this.hooks.startWave(n);
          return `Welle ${n} beginnt`;
        },
      },
      {
        names: ['spawn'],
        usage: 'spawn <typ|alle> [anzahl]',
        help: 'Gegner erschaffen: grunt, runner, brute, shooter, boss, zecke, gierschlund, schütze, schleim, kette, wurm, trommler, auge, hirte, wichtel, geist – oder „alle" für je einen der zehn neuen',
        run: (a) => {
          const word = (a[0] ?? 'grunt').toLowerCase();
          if (word === 'alle') {
            for (const type of NEW_TEN) this.hooks.spawn(type, 1);
            return 'Je einer der zehn neuen Gegner';
          }
          const t = ENEMY_ALIAS[word] ?? (word as EnemyType);
          if (!ENEMY_TYPES.includes(t)) throw new Error(`Typen: ${[...ENEMY_TYPES, ...Object.keys(ENEMY_ALIAS), 'alle'].join(', ')}`);
          const n = Math.max(1, Math.min(150, Math.round(num(a[1], t === 'boss' ? 1 : 10))));
          this.hooks.spawn(t, n);
          return `${n}× ${t}`;
        },
      },
      {
        names: ['boss'],
        usage: 'boss [name]',
        help: 'einen Boss rufen: grollhorn, glöckner, spiegel, sternwächter, dämon (ohne Name: der nächste der Reihe)',
        run: (a) => {
          if (!a[0]) {
            this.hooks.spawn('boss', 1);
            return 'Ein Boss erscheint …';
          }
          const id = BOSS_ALIAS[a[0]];
          if (!id) throw new Error('Bosse: grollhorn, glöckner, spiegel, sternwächter, dämon');
          this.hooks.boss(id);
          return `Boss: ${a[0]}`;
        },
      },
      {
        names: ['elite'],
        usage: 'elite [art|alle] [typ]',
        help: 'Elite-Gegner rufen: bollwerk, glut, sturm, schatten, wächter, blut (mit + kombinieren); Typ: ghul, imp, oger, kultist',
        run: (a) => {
          const typeWord = a[1] ?? 'ghul';
          const type = ELITE_ALIAS[typeWord] ?? (typeWord as EnemyType);
          if (!ELITE_TYPES.includes(type)) throw new Error('Typen: ghul, imp, oger, kultist');
          const word = a[0] ?? AFFIXES[Math.floor(Math.random() * AFFIXES.length)].id;
          if (word === 'alle') {
            for (const x of AFFIXES) this.hooks.elite([x.id], type);
            return 'Je ein Elite jeder Art';
          }
          const ids = word.split('+').map((w) => AFFIX_ALIAS[w]);
          if (ids.some((x) => !x)) throw new Error('Arten: bollwerk, glut, sturm, schatten, wächter, blut, alle');
          this.hooks.elite(ids, type);
          return `Elite: ${word} (${typeWord})`;
        },
      },
      {
        names: ['schwierigkeit', 'diff', 'modus'],
        usage: 'schwierigkeit <baby|breadstick|normal|wolfram|atomic>',
        help: 'Schwierigkeit sofort wechseln (lebende Gegner werden mit angepasst)',
        run: (a) => {
          if (!a[0]) return DIFFICULTIES.map((d) => `${d.id} (${d.name})`).join(', ') + ` – aktuell: ${getDifficulty().name}`;
          const d = difficultyById(a.join(''));
          if (!d) throw new Error('Unbekannt – baby, breadstick, normal, wolfram oder atomic');
          const old = getDifficulty();
          setDifficulty(d.id);
          for (const e of this.game.enemies.list) {
            if (e.dead) continue;
            const f = d.hp / old.hp;
            e.maxHp = Math.max(1, Math.round(e.maxHp * f));
            e.hp = Math.max(1, e.hp * f);
            e.damage *= d.dmg / old.dmg;
          }
          this.game.ui.setDifficultyHud(d);
          return `${d.name} – Gegnerleben ×${d.hp}, Gegnerschaden ×${d.dmg}`;
        },
      },
      {
        names: ['töten', 'toeten', 'killall', 'kill'],
        usage: 'töten',
        help: 'alle Gegner sofort besiegen',
        run: () => `${this.hooks.killAll()} Gegner besiegt`,
      },
      {
        names: ['upgrade'],
        usage: 'upgrade <id> [anzahl]',
        help: 'Verbesserung anwenden (ohne id: Liste)',
        run: (a) => {
          if (!a[0]) return UPGRADES.map((u) => `${u.id} (${u.name})`).join(', ');
          const u = UPGRADES.find((x) => x.id === a[0]);
          if (!u) throw new Error('Unbekannt – upgrade ohne id zeigt alle');
          const n = Math.max(1, Math.min(50, Math.round(num(a[1], 1))));
          for (let i = 0; i < n; i++) {
            p().upgrades[u.id] = (p().upgrades[u.id] ?? 0) + 1;
            u.apply(p());
          }
          return `${u.name} ×${n}`;
        },
      },
      {
        names: ['tp', 'teleport'],
        usage: 'tp <x> <z>',
        help: 'an eine Stelle teleportieren (Arena-Mitte: tp 0 0)',
        run: (a) => {
          const x = num(a[0], 0);
          const z = num(a[1], 0);
          const pos = new THREE.Vector3(x, 0, z);
          g.world.resolve(pos, 0.45);
          pos.y = g.world.heightAt(pos.x, pos.z);
          p().teleport(pos, p().yaw);
          return `Teleportiert nach ${pos.x.toFixed(0)}, ${pos.z.toFixed(0)}`;
        },
      },
      {
        names: ['leeren', 'clear', 'cls'],
        usage: 'leeren',
        help: 'Konsole leeren',
        run: () => {
          this.log.innerHTML = '';
        },
      },
      {
        names: ['schließen', 'schliessen', 'exit', 'close', 'zu'],
        usage: 'schließen',
        help: 'Konsole schließen (oder Esc)',
        run: () => {
          window.setTimeout(() => this.hide(), 0);
        },
      },
    ];
  }

  private equipWeapon(id: string): void {
    const pl = this.game.player;
    let idx = pl.inventory.indexOf(id);
    if (idx < 0) {
      pl.inventory.push(id);
      idx = pl.inventory.length - 1;
    }
    // equip() ignoriert die bereits aktive Waffe derselben Kategorie
    const def = weaponById(id);
    if (def.cat === 'melee' && pl.meleeIdx === idx) return;
    if (def.cat === 'ranged' && pl.rangedIdx === idx) return;
    pl.equip(idx, this.game);
  }

  // ------------------------------------------------------- Schnellknöpfe
  private buildButtons(): void {
    const add = (group: string, label: string, cmd: string, title = cmd) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', () => this.exec(cmd));
      this.root.querySelector(`[data-g="${group}"]`)!.appendChild(b);
    };
    add('player', '+1 Stufe', 'stufe 1');
    add('player', '+10 Stufen', 'stufe 10');
    add('player', 'Heilen', 'heilen');
    add('player', 'Leben 1000', 'leben 1000');
    add('player', 'Schaden ×2', 'schaden 2');
    add('player', 'Tempo ×1.5', 'tempo 1.5');
    add('player', 'Angriffstempo ×1.5', 'angriffstempo 1.5');
    add('player', 'Alle Waffen', 'waffen');
    for (const s of SUPERS) add('super', s.name, `super ${s.id} 3`);
    add('super', '⚡ Laden', 'super voll');
    add('world', 'Welle +1', `welle`);
    add('world', 'Welle 10', 'welle 10');
    add('world', 'Welle 25', 'welle 25');
    add('world', '20 Grunts', 'spawn grunt 20');
    add('world', '5 Brutes', 'spawn brute 5');
    add('world', 'Boss', 'boss');
    add('world', 'Grollhorn', 'boss grollhorn');
    add('world', 'Glöckner', 'boss glöckner');
    add('world', 'Spiegelfürstin', 'boss spiegel');
    add('world', 'Sternenwächter', 'boss sternwächter');
    add('world', 'Dämonenfürst', 'boss dämon');
    for (const x of AFFIXES) add('world', `Elite ${x.name}`, `elite ${x.id}`, x.tip);
    add('world', '10 neue Gegner', 'spawn alle');
    add('world', 'Alle töten', 'töten');
    add('world', 'Weltereignis', 'ereignis');
    for (const d of DIFFICULTIES) add('world', d.name, `schwierigkeit ${d.id}`);
    add('world', 'Zur Arena', 'tp 0 0');
    add('world', '✦ Reliktwahl', 'relikt wahl');
    add('world', '✦ Relikttruhe', 'ort truhe');
    add('world', '✦ Alle Orte', 'ort alle');
    add('world', '✦ Chronik voll', 'relikt chronik');
    add('forge', '⚒ +100 Material', 'material 100');
    add('forge', '⚒ Alles geschmiedet', 'freischalten');
    add('forge', '◆ Kristallader', 'ader');
    add('forge', '♣ Sonderbaum', 'baum');
    for (const m of MODS) add('forge', m.name, `rune ${m.id}`, `${m.cat === 'melee' ? 'Nahkampf' : 'Fernkampf'}: ${m.pitch}`);
    add('forge', '✖ Zurücksetzen', 'rune weg');
  }

  /** Schalter und Waffenkammer neu zeichnen */
  private refresh(): void {
    const tg = (label: string, on: boolean, cmd: string) => `<button class="tg${on ? ' on' : ''}" data-cmd="${cmd}">${label}<i>${on ? 'AN' : 'AUS'}</i></button>`;
    this.toggles.innerHTML =
      tg('🛡 Gottmodus', this.god, 'gott') + tg('✨ XP unendlich', this.xpInf, 'xp unendlich') + tg('⚡ Super unendlich', this.superInf, 'super unendlich') + tg('⏩ Auto-Aufstieg', this.autoLevel, 'autolevel');
    this.toggles.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => this.exec(b.dataset.cmd!)));

    const pl = this.game.player;
    const melee = pl.inventory[pl.meleeIdx];
    const ranged = pl.inventory[pl.rangedIdx];
    this.armory.innerHTML = WEAPONS.map((w) => {
      const owned = pl.inventory.includes(w.id);
      const active = w.id === melee || w.id === ranged;
      return `<button class="aw ${w.cat}${owned ? ' owned' : ''}${active ? ' active' : ''}" data-id="${w.id}" title="${w.name} – ${w.special}"><span>${icon(w.icon)}</span><em>${w.name}</em></button>`;
    }).join('');
    this.armory.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
      b.addEventListener('click', () => {
        this.equipWeapon(b.dataset.id!);
        this.print(`${weaponById(b.dataset.id!).name} ausgerüstet`, 'ok');
        this.refresh();
      }),
    );
  }
}
