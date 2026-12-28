/**
 * Schwierigkeitsstufen. Gegner bekommen mehr Leben und mehr Schaden (Nahkampf,
 * Projektile, Boss-Angriffe – alles läuft über Enemy.damage), dafür gibt es
 * mehr Material für die Schmiede. Die Wahl wird gespeichert.
 */
import { sandbox } from './sandbox';

export type DifficultyId = 'baby' | 'breadstick' | 'normal' | 'wolfram' | 'atomic';

export interface Difficulty {
  id: DifficultyId;
  name: string;
  /** Kurzer Spruch auf der Karte */
  flavor: string;
  /** Multiplikator auf Gegnerleben */
  hp: number;
  /** Multiplikator auf Gegnerschaden */
  dmg: number;
  /** Multiplikator auf Schmiede-Material */
  loot: number;
  /** Zusätzliche Adern und Bäume pro Welle */
  extraNodes: number;
  /** Bedrohungsstufe 1–5 (für die Anzeige) */
  threat: number;
  color: string;
  color2: string;
  /** Symbol für HUD & Konsole */
  icon: string;
}

export const DIFFICULTIES: Difficulty[] = [
  {
    id: 'baby',
    name: 'Crying Baby',
    flavor: 'Die Horde kitzelt nur. Taschentücher liegen bereit.',
    hp: 0.45,
    dmg: 0.35,
    loot: 0.7,
    extraNodes: 0,
    threat: 1,
    color: '#ffb3d1',
    color2: '#9fd8ff',
    icon: 'd-baby',
  },
  {
    id: 'breadstick',
    name: 'Breadstick',
    flavor: 'Knusprig, aber zerbrechlich. Wie du.',
    hp: 0.72,
    dmg: 0.65,
    loot: 0.85,
    extraNodes: 0,
    threat: 2,
    color: '#f2b766',
    color2: '#b8742e',
    icon: 'd-breadstick',
  },
  {
    id: 'normal',
    name: 'Normal',
    flavor: 'Die Horde, wie sie gedacht war.',
    hp: 1,
    dmg: 1,
    loot: 1,
    extraNodes: 1,
    threat: 3,
    color: '#e8c37a',
    color2: '#a3a9b8',
    icon: 'd-normal',
  },
  {
    id: 'wolfram',
    name: 'Wolfram',
    flavor: 'Schmilzt erst bei 3422 °C. Die Gegner auch.',
    hp: 1.75,
    dmg: 1.6,
    loot: 1.35,
    extraNodes: 2,
    threat: 4,
    color: '#9fb4d6',
    color2: '#4d5a70',
    icon: 'd-wolfram',
  },
  {
    id: 'atomic',
    name: 'Atomic Bomb',
    flavor: 'Jeder Treffer eine Kernschmelze. Viel Glück.',
    hp: 2.8,
    dmg: 2.6,
    loot: 1.75,
    extraNodes: 3,
    threat: 5,
    color: '#ffdd33',
    color2: '#ff3b1f',
    icon: 'd-atomic',
  },
];

const KEY = 'klingensturm.difficulty';

function load(): Difficulty {
  try {
    const id = window.localStorage.getItem(KEY);
    const d = DIFFICULTIES.find((x) => x.id === id);
    if (d) return d;
  } catch {
    /* gesperrter Speicher: Standard */
  }
  return DIFFICULTIES[2];
}

let current: Difficulty = load();

/** Stufe des Koop-Gastgebers, solange die gemeinsame Runde läuft */
let forced: Difficulty | null = null;

export function getDifficulty(): Difficulty {
  return forced ?? current;
}

/** Vorübergehend eine andere Stufe spielen, ohne die eigene Wahl anzutasten */
export function overrideDifficulty(id: DifficultyId | null): void {
  forced = id ? (DIFFICULTIES.find((d) => d.id === id) ?? null) : null;
}

export function difficultyById(id: string): Difficulty | undefined {
  const q = id.toLowerCase().replace(/[\s_-]/g, '');
  return DIFFICULTIES.find((d) => d.id === q || d.name.toLowerCase().replace(/\s/g, '') === q);
}

export function setDifficulty(id: DifficultyId): Difficulty {
  current = DIFFICULTIES.find((d) => d.id === id) ?? current;
  if (sandbox.on) return current;
  try {
    window.localStorage.setItem(KEY, current.id);
  } catch {
    /* gilt dann nur für diese Sitzung */
  }
  return current;
}
