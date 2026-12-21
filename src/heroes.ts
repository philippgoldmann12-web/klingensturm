import { sandbox } from './sandbox';
import type { Cost, Meta } from './meta';
import type { PlayerStats } from './player';

/**
 * Die spielbaren Helden: Werte, Texte, Freischaltung und eigener Speicherstand.
 * Modelle: heroLooks.ts · Mechaniken: heroKits.ts · Auswahlfenster: heroScreen.ts
 */

export type HeroId = 'ritter' | 'schatten' | 'koloss' | 'seherin';

export interface HeroProgress {
  bestWave: number;
  totalKills: number;
  bossesKilled: number;
  bestLevel: number;
}

export interface HeroGoal {
  text: string;
  /** Teilziele, von denen EINES reicht: [Beschriftung, erreicht, nötig] */
  parts: (p: HeroProgress) => [string, number, number][];
  /** Alternativ direkt mit Schmiede-Material */
  cost: Cost;
}

export interface HeroDef {
  id: HeroId;
  name: string;
  title: string;
  role: string;
  color: number;
  /** Zweitfarbe für Akzente */
  color2: number;
  desc: string;
  /** In einem Satz: so spielt man ihn */
  playstyle: string;
  /** 1–3 Sterne: wie anspruchsvoll */
  skillLevel: number;
  /** Abweichungen von den Grundwerten des Ritters */
  stats: Partial<PlayerStats>;
  /** Ersetzen Schwert und Bogen, solange keine Schmiedewaffe ausgerüstet ist */
  weapons: { melee: string; ranged: string };
  mechanic: { key: string; name: string; desc: string };
  passive: { name: string; desc: string };
  dash: { name: string; desc: string };
  /** null = von Anfang an da */
  goal: HeroGoal | null;
}

export const HEROES: HeroDef[] = [
  {
    id: 'ritter',
    name: 'Stahlritter',
    title: 'Der Standhafte',
    role: 'Allrounder',
    color: 0x8fd8ff,
    color2: 0xe8c37a,
    desc: 'Geschmiedet für endlose Belagerungen. Keine Kniffe, keine Schwächen – nur Stahl, Timing und eine Klinge, die weiß, was sie tut.',
    playstyle: 'Kombos halten, Spezialangriffe setzen, im letzten Moment ausweichen. Die reine Waffenkunst.',
    skillLevel: 1,
    stats: {},
    weapons: { melee: 'sword', ranged: 'bow' },
    mechanic: { key: 'LMB / RMB', name: 'Waffenmeister', desc: 'Volle Wirkung aller Waffen, Kombos und Mutationen – ohne Bedingungen.' },
    passive: { name: 'Ausgewogen', desc: 'Solide Werte in Nah- und Fernkampf.' },
    dash: { name: 'Sprint', desc: 'Kurzer Ausweichschritt mit Unverwundbarkeit.' },
    goal: null,
  },
  {
    id: 'schatten',
    name: 'Nachtschleicher',
    title: 'Klinge der Dämmerung',
    role: 'Assassine',
    color: 0xc77dff,
    color2: 0xff6ad5,
    desc: 'Aufgewachsen in den Gassen unter der Stadt, wo Stehenbleiben den Tod bedeutet. Schneidet im Vorbeigleiten und holt sich die Ernte erst danach.',
    playstyle: 'Sprinte DURCH die Horde, um Gegner zu zeichnen – dann entfessle mit R alle Male auf einmal.',
    skillLevel: 3,
    stats: { maxHp: 85, moveSpeed: 8.6, swordDamage: 23, bowDamage: 27, attackSpeed: 1.15, critChance: 0.18, critMult: 2.05, dashCooldown: 1.7 },
    weapons: { melee: 'daggers', ranged: 'throwaxe' },
    mechanic: {
      key: 'R',
      name: 'Ernte',
      desc: 'Alle gezeichneten Gegner werden gleichzeitig zerschnitten: Jedes Mal verstärkt den Schnitt. Jeder Tod dabei lädt eine Sprintladung nach.',
    },
    passive: { name: 'Male der Nacht', desc: 'Sprintschnitte setzen 2 Male, kritische Treffer 1 (höchstens 6, Bosse 14). Ab 3 Malen erleidet ein Ziel +15 % Schaden.' },
    dash: { name: 'Schattenschnitt', desc: '3 Ladungen. Schneidet alles, was du durchquerst, und zeichnet es.' },
    goal: {
      text: 'Erreiche Welle 5 oder besiege insgesamt 200 Gegner',
      parts: (p) => [
        ['Welle', p.bestWave, 5],
        ['Kills', p.totalKills, 200],
      ],
      cost: { stahl: 60, glas: 8, sturm: 3 },
    },
  },
  {
    id: 'koloss',
    name: 'Glutkoloss',
    title: 'Herz der Esse',
    role: 'Berserker-Panzer',
    color: 0xff7a22,
    color2: 0xffd25a,
    desc: 'Ein Schmied, der zu lange in die Esse sah und nie wieder herauskam. Sein Panzer ist Basalt, sein Herz ein Hochofen, der nach Schlägen hungert.',
    playstyle: 'Heize dich im Getümmel auf – und entscheide, wann du den Druck ablässt, bevor der Kern durchgeht.',
    skillLevel: 2,
    stats: { maxHp: 190, moveSpeed: 6.5, swordDamage: 31, swordRange: 3.05, attackSpeed: 0.92, bowDamage: 30, knockback: 1.45, damageReduction: 0.1, dashCooldown: 2.3, hpRegen: 0.4 },
    weapons: { melee: 'hammer', ranged: 'firestaff' },
    mechanic: {
      key: 'R',
      name: 'Ablassen',
      desc: 'Entlädt die Hitze als Magma-Explosion: Je heißer, desto größer, härter und heilsamer. Während der Kernschmelze wird daraus eine Supernova.',
    },
    passive: {
      name: 'Hochofen',
      desc: 'Treffer und Schmerz erzeugen Hitze: bis +60 % Schaden, ab 50 eine Brandaura. Bei 100 beginnt die Kernschmelze: doppelter Schaden, aber dein Leben verbrennt.',
    },
    dash: { name: 'Rammstoß', desc: 'Statt auszuweichen rammst du durch die Horde und schleuderst alles beiseite.' },
    goal: {
      text: 'Besiege insgesamt 2 Bosse oder erreiche Welle 11',
      parts: (p) => [
        ['Bosse', p.bossesKilled, 2],
        ['Welle', p.bestWave, 11],
      ],
      cost: { stahl: 90, kern: 1, eisen: 10, glut: 6 },
    },
  },
  {
    id: 'seherin',
    name: 'Sternenseherin',
    title: 'Weberin der Bahnen',
    role: 'Zonen-Magierin',
    color: 0x6ee8ff,
    color2: 0xf4d88a,
    desc: 'Sie liest die Zukunft nicht aus den Sternen – sie hängt sie selbst auf. Wer zwischen ihre Lichter tritt, steht in einem Sternbild, das ihn nicht mehr gehen lässt.',
    playstyle: 'Spanne mit R Sterne über das Schlachtfeld und locke die Horde ins Dreieck. Außerhalb bist du verwundbar.',
    skillLevel: 3,
    stats: { maxHp: 92, moveSpeed: 7.6, swordDamage: 23, bowDamage: 34, bowChargeSpeed: 1.2, magnet: 5.0, xpGain: 1.1 },
    weapons: { melee: 'frost', ranged: 'frostscepter' },
    mechanic: {
      key: 'R',
      name: 'Sternbild',
      desc: 'Setzt einen Stern ans Fadenkreuz. Zwischen Sternen brennen Lichtfäden; der dritte entzündet das Dreieck zu einer Nova und hält ein Feld, in dem Gegner +50 % Schaden erleiden.',
    },
    passive: { name: 'Sternenmantel', desc: 'Ein Schild (30 % Leben) lädt sich nach 4 s ohne Schaden. Im eigenen Sternbild: schneller zaubern und der Schild füllt sich mit jedem Treffer.' },
    dash: { name: 'Sternenschritt', desc: 'Du zerfällst zu Licht und erscheinst einige Schritte weiter.' },
    goal: {
      text: 'Erreiche Stufe 12 in einer Runde oder Welle 9',
      parts: (p) => [
        ['Stufe', p.bestLevel, 12],
        ['Welle', p.bestWave, 9],
      ],
      cost: { stahl: 90, glas: 18, mond: 12, frost: 7 },
    },
  },
];

export function heroById(id: HeroId): HeroDef {
  return HEROES.find((h) => h.id === id) ?? HEROES[0];
}

export function goalMet(h: HeroDef, p: HeroProgress): boolean {
  return !h.goal || h.goal.parts(p).some(([, have, need]) => have >= need);
}

/** Startwaffen der Runde: die Heldenwaffen ersetzen nur das Standardschwert und den Standardbogen. */
export function heroLoadout(id: HeroId, meta: Meta): { melee: string; ranged: string } {
  const w = heroById(id).weapons;
  return { melee: meta.melee === 'sword' ? w.melee : meta.melee, ranged: meta.ranged === 'bow' ? w.ranged : meta.ranged };
}

// ------------------------------------------------------------ Speicherstand
const KEY = 'klingensturm.helden.v1';

interface HeroSave {
  v: 1;
  selected: HeroId;
  unlocked: HeroId[];
  /** freigeschaltet, aber in der Halle noch nicht angesehen */
  fresh: HeroId[];
  progress: HeroProgress;
}

function empty(): HeroSave {
  return { v: 1, selected: 'ritter', unlocked: [], fresh: [], progress: { bestWave: 0, totalKills: 0, bossesKilled: 0, bestLevel: 1 } };
}

export class HeroStore {
  private data = empty();
  private saveT = 0;

  constructor() {
    this.load();
    window.addEventListener('pagehide', () => this.flush());
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as Partial<HeroSave>;
      const d = empty();
      const known = new Set<string>(HEROES.map((h) => h.id));
      d.unlocked = (p.unlocked ?? []).filter((id) => known.has(id));
      d.fresh = (p.fresh ?? []).filter((id) => known.has(id));
      if (p.selected && known.has(p.selected) && d.unlocked.includes(p.selected)) d.selected = p.selected;
      for (const k of Object.keys(d.progress) as (keyof HeroProgress)[]) d.progress[k] = Math.max(d.progress[k], Math.floor(Number(p.progress?.[k]) || 0));
      this.data = d;
    } catch {
      /* gesperrter oder kaputter Speicher: frisch beginnen */
    }
  }

  /** Verwirft ungespeicherte Sandbox-Änderungen (Tutorial) und lädt sauber neu. */
  reload(): void {
    window.clearTimeout(this.saveT);
    this.saveT = 0;
    this.data = empty();
    this.load();
  }

  flush(): void {
    window.clearTimeout(this.saveT);
    this.saveT = 0;
    if (sandbox.on) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* dann gilt die Wahl nur für diese Sitzung */
    }
  }

  private save(): void {
    if (!this.saveT) this.saveT = window.setTimeout(() => this.flush(), 600);
  }

  get selected(): HeroId {
    return this.data.selected;
  }

  get progress(): HeroProgress {
    return this.data.progress;
  }

  isUnlocked(id: HeroId): boolean {
    return id === 'ritter' || this.data.unlocked.includes(id);
  }

  isFresh(id: HeroId): boolean {
    return this.data.fresh.includes(id);
  }

  seen(id: HeroId): void {
    if (!this.isFresh(id)) return;
    this.data.fresh = this.data.fresh.filter((x) => x !== id);
    this.save();
  }

  select(id: HeroId): boolean {
    if (!this.isUnlocked(id)) return false;
    this.data.selected = id;
    this.flush();
    return true;
  }

  unlock(id: HeroId, fresh = true): boolean {
    if (this.isUnlocked(id)) return false;
    this.data.unlocked.push(id);
    if (fresh) this.data.fresh.push(id);
    this.flush();
    return true;
  }

  buy(id: HeroId, meta: Meta): boolean {
    const g = heroById(id).goal;
    if (!g || this.isUnlocked(id) || !meta.spend(g.cost)) return false;
    return this.unlock(id, false);
  }

  /** Gibt es etwas Neues oder etwas Bezahlbares? */
  hasNews(meta: Meta): boolean {
    return this.data.fresh.length > 0 || HEROES.some((h) => !this.isUnlocked(h.id) && !!h.goal && meta.affords(h.goal.cost));
  }

  /** Fortschritt melden; liefert die dadurch neu freigeschalteten Helden. */
  record(patch: { wave?: number; level?: number; kill?: boolean; boss?: boolean }): HeroDef[] {
    if (sandbox.on) return [];
    const p = this.data.progress;
    if (patch.wave) p.bestWave = Math.max(p.bestWave, patch.wave);
    if (patch.level) p.bestLevel = Math.max(p.bestLevel, patch.level);
    if (patch.kill) p.totalKills++;
    if (patch.boss) p.bossesKilled++;
    this.save();
    return this.checkGoals();
  }

  checkGoals(): HeroDef[] {
    const out: HeroDef[] = [];
    for (const h of HEROES) if (!this.isUnlocked(h.id) && goalMet(h, this.data.progress) && this.unlock(h.id)) out.push(h);
    return out;
  }

  cheatUnlockAll(): void {
    for (const h of HEROES) this.unlock(h.id, false);
  }

  /** Alles wieder sperren (Cheat) */
  wipe(): void {
    this.data = empty();
    this.flush();
  }
}
