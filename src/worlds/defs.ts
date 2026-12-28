/**
 * Die Welten: Namen, Steckbriefe und die gespeicherte Wahl. Gewechselt wird
 * durch Neuladen der Seite – so entsteht jede Welt frisch und nichts von der
 * alten bleibt im Grafikspeicher zurück.
 */
export type WorldId = 'zwielicht' | 'glut' | 'frost' | 'moor';

export interface WorldTrait {
  icon: string;
  name: string;
  text: string;
}

export interface WorldDef {
  id: WorldId;
  name: string;
  tagline: string;
  desc: string;
  /** Leitfarbe in Menü und Anzeigen */
  color: string;
  color2: string;
  traits: WorldTrait[];
  /** Name des wiederkehrenden Ereignisses */
  event: string;
}

export const WORLDS: WorldDef[] = [
  {
    id: 'zwielicht',
    name: 'Zwielichtheide',
    tagline: 'Wo alles begann',
    desc: 'Wälder, Ruinen und der alte Steinkreis unter dem Polarlicht. Keine Tücken – nur du, deine Klinge und die Horde.',
    color: '#e8c37a',
    color2: '#6ea2ff',
    event: '',
    traits: [
      { icon: '🌲', name: 'Deckung', text: 'Bäume, Felsen und Säulen fangen Geschosse ab.' },
      { icon: '⚔️', name: 'Reiner Kampf', text: 'Keine Gefahren im Boden. Gut zum Lernen.' },
    ],
  },
  {
    id: 'glut',
    name: 'Glutschlund',
    tagline: 'Die Esse unter dem Berg',
    desc: 'Schwarzer Basalt, Lavaströme und die Rippen eines toten Titanen. Der Vulkan am Horizont schläft nie lange.',
    color: '#ff7a2a',
    color2: '#ffd36a',
    event: 'Vulkanausbruch',
    traits: [
      { icon: '🌋', name: 'Lava', text: 'Verbrennt dich und erst recht die Horde. Schleudere sie hinein! Dein Sprint trägt dich hinüber.' },
      { icon: '🔥', name: 'Glutschlote', text: 'Glühen kurz und speien dann Feuer – wirft alles in die Luft, auch Gegner.' },
      { icon: '☄️', name: 'Vulkanausbruch', text: 'Lavabomben regnen herab. Die Kreise zeigen, wo sie einschlagen.' },
    ],
  },
  {
    id: 'frost',
    name: 'Frostweite',
    tagline: 'Wo der Winter nie endet',
    desc: 'Gefrorene Seen, verschneite Tannen und ein kniender Koloss im ewigen Eis. Wenn der Sturm kommt, zählt jedes Feuer.',
    color: '#7fd8ff',
    color2: '#b9fff0',
    event: 'Schneesturm',
    traits: [
      { icon: '🧊', name: 'Glatteis', text: 'Du rutschst – und Gegner fliegen nach jedem Treffer viel weiter.' },
      { icon: '💎', name: 'Frostkristalle', text: 'Hindurchsprinten oder Gegner hineinschlagen: Sie platzen und frieren alles ringsum ein.' },
      { icon: '🌨️', name: 'Schneesturm', text: 'Wind, weiße Sicht und beißende Kälte. Wärme dich an den Lagerfeuern.' },
    ],
  },
  {
    id: 'moor',
    name: 'Leuchtsumpf',
    tagline: 'Unter dem Mutterpilz',
    desc: 'Riesenpilze, schwarzes Wasser und Sporen im grünen Mondlicht. Hier atmet der Boden – und manchmal wirft er dich hoch.',
    color: '#66ffc8',
    color2: '#d58bff',
    event: 'Nachtblüte',
    traits: [
      { icon: '🍄', name: 'Sprungpilze', text: 'Lauf drauf, flieg hoch, steuere in der Luft und zerschmettere beim Landen die Horde.' },
      { icon: '🟣', name: 'Sporenblasen', text: 'Platzen bei Berührung zu Giftwolken, die vor allem Gegner zersetzen.' },
      { icon: '💧', name: 'Moorwasser', text: 'Bremst dich und deine Verfolger. Nur Schwebende gleiten drüber.' },
      { icon: '✨', name: 'Nachtblüte', text: 'Lichter steigen auf. Sammle sie für Leben und Erfahrung.' },
    ],
  },
];

const KEY = 'klingensturm.world';
const ARRIVE = 'klingensturm.arrived';
/** zu Gast in der Welt eines Mitspielers – gilt nur für diese Sitzung */
const VISIT = 'klingensturm.visit';

export function worldDef(id: WorldId): WorldDef {
  return WORLDS.find((w) => w.id === id) ?? WORLDS[0];
}

export function isWorldId(s: string): s is WorldId {
  return WORLDS.some((w) => w.id === s);
}

let current: WorldId | null = null;

/** Die Welt dieser Seite – steht nach dem ersten Lesen fest. */
export function currentWorld(): WorldId {
  if (current) return current;
  let id = '';
  try {
    id = window.sessionStorage.getItem(VISIT) ?? window.localStorage.getItem(KEY) ?? '';
  } catch {
    /* ohne Speicher bleibt es bei der Heide */
  }
  current = isWorldId(id) ? id : 'zwielicht';
  return current;
}

/**
 * Beim nächsten Laden in dieser Welt erscheinen, ohne die eigene Wahl zu
 * ändern (Koop). `null` = Besuch beendet. Liefert, ob das Merken klappt.
 */
export function visitWorld(id: WorldId | null): boolean {
  try {
    if (id) window.sessionStorage.setItem(VISIT, id);
    else window.sessionStorage.removeItem(VISIT);
    return true;
  } catch {
    return false;
  }
}

/** Wahl speichern und in die neue Welt neu laden. */
export function travelTo(id: WorldId): boolean {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    return false;
  }
  visitWorld(null);
  try {
    window.sessionStorage.setItem(ARRIVE, '1');
  } catch {
    /* dann eben ohne Ankunftsblende */
  }
  window.location.reload();
  return true;
}

/** Wurde diese Seite gerade durch eine Reise geladen? (nur einmal wahr) */
export function consumeArrival(): boolean {
  try {
    if (!window.sessionStorage.getItem(ARRIVE)) return false;
    window.sessionStorage.removeItem(ARRIVE);
    return true;
  } catch {
    return false;
  }
}
