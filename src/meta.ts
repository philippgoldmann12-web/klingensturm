import { sandbox } from './sandbox';
import { conflicts, MODS, type ModId } from './forge';
import { STARTER_WEAPONS, WEAPONS, weaponById, type WeaponDef } from './weapons';

/**
 * Dauerhafter Fortschritt (überlebt Runden und Neuladen): Materialien,
 * geschmiedete Waffen, Waffenstufen, eingesetzte Mutationen und die Startwaffen.
 */

export type MatId = 'stahl' | 'glas' | 'kern' | 'glut' | 'frost' | 'sturm' | 'eisen' | 'mond' | 'blut';
export type CrystalId = 'glut' | 'frost' | 'sturm';
export type WoodId = 'eisen' | 'mond' | 'blut';
/** Was auf der Karte abgebaut werden kann */
export type NodeId = CrystalId | WoodId;
export type Cost = Partial<Record<MatId, number>>;

export interface MaterialDef {
  id: MatId;
  name: string;
  color: number;
  icon: string;
  source: string;
}

export const MATERIALS: MaterialDef[] = [
  { id: 'stahl', name: 'Schattenstahl', color: 0xb9c7d8, icon: 'mat-stahl', source: 'Fällt von fast jedem Gegner' },
  { id: 'glas', name: 'Seelenglas', color: 0x6fe7c8, icon: 'mat-glas', source: 'Brocken und Spezialisten' },
  { id: 'kern', name: 'Dämonenkern', color: 0xff5a6e, icon: 'mat-kern', source: 'Nur von Bossen' },
  { id: 'glut', name: 'Glutkristall', color: 0xff8a2a, icon: 'mat-glut', source: 'Aus Kristalladern abbauen' },
  { id: 'frost', name: 'Frostkristall', color: 0x6fd2ff, icon: 'mat-frost', source: 'Aus Kristalladern abbauen' },
  { id: 'sturm', name: 'Sturmkristall', color: 0xc48cff, icon: 'mat-sturm', source: 'Aus Kristalladern abbauen' },
  { id: 'eisen', name: 'Eisenholz', color: 0xd9a35c, icon: 'mat-eisen', source: 'Eisenholzbäume fällen' },
  { id: 'mond', name: 'Mondholz', color: 0xd3d9ff, icon: 'mat-mond', source: 'Mondweiden fällen' },
  { id: 'blut', name: 'Blutholz', color: 0xff6a4d, icon: 'mat-blut', source: 'Blutbäume fällen' },
];

export const CRYSTALS: CrystalId[] = ['glut', 'frost', 'sturm'];
export const WOODS: WoodId[] = ['eisen', 'mond', 'blut'];

export function isWood(id: NodeId): id is WoodId {
  return (WOODS as string[]).includes(id);
}

// ------------------------------------------------------------ Ertrag
// `loot` ist der Faktor der Schwierigkeit. Je weiter man kommt, desto mehr gibt es.

/** Faktor auf alles, was man aus Adern und Bäumen holt */
export function nodeYield(wave: number, loot: number): number {
  return loot * (1 + 0.1 * Math.max(0, wave - 1));
}

/** Faktor auf Gegnerbeute (wächst langsamer, weil auch die Horde wächst) */
export function dropYield(wave: number, loot: number): number {
  return loot * (1 + 0.05 * Math.max(0, wave - 1));
}

/** Vorkommen pro Welle: Adern und Bäume zusammen */
export function nodeCount(wave: number, extra: number): number {
  return Math.min(12, 4 + Math.floor(Math.max(0, wave - 1) / 2) + extra);
}

export function material(id: MatId): MaterialDef {
  return MATERIALS.find((m) => m.id === id)!;
}

// ------------------------------------------------------------ Stufen & Preise
export const MAX_LEVEL = 5;
/** Schadensfaktor je Waffenstufe 1–5 */
export const LEVEL_DAMAGE = [1, 1.15, 1.3, 1.5, 1.75];
/** Mutationsplätze je Waffenstufe 1–5 */
export const LEVEL_SLOTS = [1, 2, 2, 3, 3];

/** Bauplan der Schmiedewaffen */
const CRAFT: Record<string, Cost> = {
  bell: { stahl: 55, eisen: 12, glut: 5 },
  trident: { stahl: 80, glas: 12, eisen: 14, frost: 8 },
  fan: { stahl: 105, kern: 1, blut: 14, glut: 10 },
  harp: { stahl: 60, mond: 10, sturm: 6 },
  briar: { stahl: 75, glas: 15, mond: 12, frost: 6 },
  drill: { stahl: 120, kern: 2, mond: 18, sturm: 12 },
  fists: { stahl: 45, eisen: 10, glut: 4 },
  repeater: { stahl: 50, mond: 10, sturm: 4 },
  frostorb: { stahl: 65, glas: 14, mond: 14, frost: 7 },
  voidblade: { stahl: 90, glas: 25, blut: 12, sturm: 9 },
  cannon: { stahl: 110, kern: 2, eisen: 24, glut: 9 },
  dragonfang: { stahl: 140, kern: 3, blut: 20, glut: 14 },
};

export function craftCost(id: string): Cost {
  return CRAFT[id] ?? {};
}

/** Welcher Kristall eine Waffe veredelt – nach ihrer Leuchtfarbe. */
export function weaponElement(def: WeaponDef): CrystalId {
  if (def.id.startsWith('storm')) return 'sturm';
  const r = (def.color >> 16) & 255;
  const g = (def.color >> 8) & 255;
  const b = def.color & 255;
  if (r >= b && r >= g * 0.95) return 'glut';
  if (g >= r && b >= r && g > 180) return 'frost';
  return 'sturm';
}

/** Preis für die Stufe `level` → `level + 1` */
export function upgradeCost(def: WeaponDef, level: number): Cost {
  const e = weaponElement(def);
  // Griffe und Schäfte: Nahkampf aus Eisenholz, Fernkampf aus Mondholz
  const wood: WoodId = def.cat === 'melee' ? 'eisen' : 'mond';
  switch (level) {
    case 1:
      return { stahl: 28, glas: 5, [wood]: 5 };
    case 2:
      return { stahl: 50, glas: 14, [wood]: 9, [e]: 3 };
    case 3:
      return { stahl: 80, glas: 25, [wood]: 14, blut: 4, [e]: 6 };
    case 4:
      return { stahl: 120, glas: 40, kern: 3, [wood]: 18, blut: 8, [e]: 9 };
    default:
      return {};
  }
}

// ------------------------------------------------------------ Spielstand
interface SaveData {
  v: 1;
  mats: Record<MatId, number>;
  unlocked: string[];
  levels: Record<string, number>;
  mods: Record<string, ModId[]>;
  melee: string;
  ranged: string;
}

const KEY = 'klingensturm.schmiede.v1';

function empty(): SaveData {
  return { v: 1, mats: { stahl: 0, glas: 0, kern: 0, glut: 0, frost: 0, sturm: 0, eisen: 0, mond: 0, blut: 0 }, unlocked: [], levels: {}, mods: {}, melee: 'sword', ranged: 'bow' };
}

export class Meta {
  private data: SaveData = empty();
  private saveT = 0;

  constructor() {
    this.load();
    // ein geschlossener Tab darf die letzten Funde nicht verschlucken
    window.addEventListener('pagehide', () => this.flush());
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as Partial<SaveData>;
      const d = empty();
      for (const m of MATERIALS) d.mats[m.id] = Math.max(0, Math.floor(Number(p.mats?.[m.id]) || 0));
      const known = new Set(WEAPONS.map((w) => w.id));
      d.unlocked = (p.unlocked ?? []).filter((id) => known.has(id));
      for (const [id, l] of Object.entries(p.levels ?? {})) if (known.has(id)) d.levels[id] = Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(l) || 1)));
      const mods = new Set(MODS.map((m) => m.id));
      for (const [id, list] of Object.entries(p.mods ?? {})) if (known.has(id) && Array.isArray(list)) d.mods[id] = list.filter((m) => mods.has(m));
      if (p.melee && known.has(p.melee) && weaponById(p.melee).cat === 'melee') d.melee = p.melee;
      if (p.ranged && known.has(p.ranged) && weaponById(p.ranged).cat === 'ranged') d.ranged = p.ranged;
      this.data = d;
    } catch {
      /* gesperrter oder kaputter Speicher: frisch beginnen */
    }
  }

  /** Verwirft ungespeicherte Sandbox-Änderungen (z. B. nach Tutorial) und lädt neu. */
  reload(): void {
    window.clearTimeout(this.saveT);
    this.saveT = 0;
    this.data = empty();
    this.load();
  }

  /** Sofort schreiben */
  flush(): void {
    window.clearTimeout(this.saveT);
    this.saveT = 0;
    if (sandbox.on) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* dann gilt der Fortschritt nur für diese Sitzung */
    }
  }

  /** Gesammelt schreiben – beim Einsammeln prasselt es. */
  private save(): void {
    if (!this.saveT) this.saveT = window.setTimeout(() => this.flush(), 600);
  }

  // ---- Materialien
  count(id: MatId): number {
    return this.data.mats[id];
  }

  gain(id: MatId, n: number): void {
    this.data.mats[id] += n;
    this.save();
  }

  affords(cost: Cost): boolean {
    return (Object.entries(cost) as [MatId, number][]).every(([id, n]) => this.data.mats[id] >= n);
  }

  /** Material ausgeben, z. B. um einen Helden freizukaufen. */
  spend(cost: Cost): boolean {
    if (!this.pay(cost)) return false;
    this.flush();
    return true;
  }

  private pay(cost: Cost): boolean {
    if (!this.affords(cost)) return false;
    for (const [id, n] of Object.entries(cost) as [MatId, number][]) this.data.mats[id] -= n;
    return true;
  }

  // ---- Waffen
  /** Besitzt man die Waffe dauerhaft? (Schmiedewaffen erst nach dem Bau) */
  isUnlocked(id: string): boolean {
    return !weaponById(id).forged || this.data.unlocked.includes(id);
  }

  /** Schmiedewaffen, die noch gebaut werden müssen – sie tauchen in der Runde nicht auf. */
  lockedIds(): string[] {
    return WEAPONS.filter((w) => !this.isUnlocked(w.id)).map((w) => w.id);
  }

  /** Darf man eine Runde mit dieser Waffe beginnen? */
  canStartWith(id: string): boolean {
    return STARTER_WEAPONS.includes(id) || (!!weaponById(id).forged && this.isUnlocked(id));
  }

  craft(id: string): boolean {
    if (this.isUnlocked(id) || !this.pay(craftCost(id))) return false;
    this.data.unlocked.push(id);
    this.equip(id);
    this.flush();
    return true;
  }

  level(id: string): number {
    return this.data.levels[id] ?? 1;
  }

  damageMult(id: string): number {
    return LEVEL_DAMAGE[this.level(id) - 1];
  }

  slots(id: string): number {
    return LEVEL_SLOTS[this.level(id) - 1];
  }

  upgrade(id: string): boolean {
    const l = this.level(id);
    if (l >= MAX_LEVEL || !this.isUnlocked(id) || !this.pay(upgradeCost(weaponById(id), l))) return false;
    this.data.levels[id] = l + 1;
    this.flush();
    return true;
  }

  // ---- Mutationen
  mods(id: string): ModId[] {
    return (this.data.mods[id] ?? []).slice(0, this.slots(id));
  }

  /** Setzt Platz `slot` (null = leeren). Widersprüchliche Paare sind nicht erlaubt. */
  setMod(id: string, slot: number, mod: ModId | null): boolean {
    if (slot < 0 || slot >= this.slots(id)) return false;
    const list = this.mods(id);
    if (mod) {
      if (list.some((m, i) => i !== slot && (m === mod || conflicts(m, mod)))) return false;
      list[Math.min(slot, list.length)] = mod;
    } else list.splice(slot, 1);
    this.data.mods[id] = list;
    this.flush();
    return true;
  }

  // ---- Startwaffen
  get melee(): string {
    return this.canStartWith(this.data.melee) ? this.data.melee : 'sword';
  }

  get ranged(): string {
    return this.canStartWith(this.data.ranged) ? this.data.ranged : 'bow';
  }

  equip(id: string): void {
    if (!this.canStartWith(id)) return;
    if (weaponById(id).cat === 'melee') this.data.melee = id;
    else this.data.ranged = id;
    this.flush();
  }

  /** Lässt sich gerade etwas bauen oder an einer eigenen Waffe aufwerten? */
  hasAction(): boolean {
    return WEAPONS.some((w) => {
      if (!this.isUnlocked(w.id)) return this.affords(craftCost(w.id));
      const l = this.level(w.id);
      return this.canStartWith(w.id) && l < MAX_LEVEL && this.affords(upgradeCost(w, l));
    });
  }

  // ---- Cheats
  cheatMaterials(n: number): void {
    for (const m of MATERIALS) this.data.mats[m.id] += n;
    this.flush();
  }

  cheatUnlockAll(): void {
    for (const w of WEAPONS) {
      if (w.forged && !this.data.unlocked.includes(w.id)) this.data.unlocked.push(w.id);
      this.data.levels[w.id] = MAX_LEVEL;
    }
    this.flush();
  }

  wipe(): void {
    this.data = empty();
    this.flush();
  }
}
