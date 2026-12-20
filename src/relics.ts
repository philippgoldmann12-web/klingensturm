import * as THREE from 'three';
import type { Enemy } from './enemies';
import type { Game } from './game';
import { clamp, TAU } from './math';
import { relicIcon } from './relicIcons';
import { runeDisc, vortexDisc } from './vfx/magic';

export type RelicAspect = 'glut' | 'sturm' | 'frost' | 'blut' | 'leere';
export type RelicRarity = 'common' | 'rare' | 'legendary';

export interface AspectDef {
  id: RelicAspect;
  name: string;
  color: number;
  hex: string;
  icon: string;
  t2Name: string;
  t2Desc: string;
  t4Name: string;
  t4Desc: string;
}

export const ASPECTS: Record<RelicAspect, AspectDef> = {
  glut: {
    id: 'glut',
    name: 'Glut',
    color: 0xff7a2a,
    hex: '#ff7a2a',
    icon: 'asp-glut',
    t2Name: 'Brandherd',
    t2Desc: 'Brennende Gegner erleiden +30 % Schaden aus allen Quellen.',
    t4Name: 'Aschesturm',
    t4Desc: 'Brennende Gegner explodieren beim Tod in einer Glutwelle, die Nachbarn entzündet.',
  },
  sturm: {
    id: 'sturm',
    name: 'Sturm',
    color: 0x6fd8ff,
    hex: '#6fd8ff',
    icon: 'asp-sturm',
    t2Name: 'Hochspannung',
    t2Desc: 'Kritische Treffer laden deine Superattacke um +1 zusätzlichen Punkt (0,6 s Abklingzeit).',
    t4Name: 'Gewitterfront',
    t4Desc: 'Alle 3 s schlägt ein Himmelsblitz in den stärksten Gegner in deiner Nähe ein.',
  },
  frost: {
    id: 'frost',
    name: 'Frost',
    color: 0x8ce8ff,
    hex: '#8ce8ff',
    icon: 'asp-frost',
    t2Name: 'Sprödes Eis',
    t2Desc: 'Verlangsamte oder betäubte Gegner erleiden +35 % kritischen Schaden.',
    t4Name: 'Ewiger Winter',
    t4Desc: 'Unterkühlte Gegner zerspringen beim Tod in 4 zielsuchende Eissplitter.',
  },
  blut: {
    id: 'blut',
    name: 'Blut',
    color: 0xe63c58,
    hex: '#e63c58',
    icon: 'asp-blut',
    t2Name: 'Blutpakt',
    t2Desc: 'Überheilung bei vollem Leben gewährt eine Blutaura (+30 % Schaden für 5 s).',
    t4Name: 'Unsterblicher Durst',
    t4Desc: 'Jeder 6. Kill löst eine heilende Blutwelle aus (Schaden rundherum + 8 LP).',
  },
  leere: {
    id: 'leere',
    name: 'Leere',
    color: 0xb774ff,
    hex: '#b774ff',
    icon: 'asp-leere',
    t2Name: 'Riss im Schleier',
    t2Desc: 'Alle Relikt-Abklingzeiten laufen 25 % schneller ab.',
    t4Name: 'Ereignishorizont',
    t4Desc: 'Alle 8 s zieht ein Gravitationspuls Gegner zusammen und macht sie 3 s lang +40 % verwundbar.',
  },
};

export const ASPECT_LIST: AspectDef[] = Object.values(ASPECTS);

export type RelicId =
  | 'glutherz'
  | 'aschenmantel'
  | 'schmiedefunken'
  | 'berserkerzahn'
  | 'phoenixfeder'
  | 'sonnenkrone'
  | 'blitzsporn'
  | 'windtanz'
  | 'donnerring'
  | 'zeitscherbe'
  | 'sturmkompass'
  | 'himmelszepter'
  | 'frostkranz'
  | 'reifaegis'
  | 'gletscherkern'
  | 'kristallspiegel'
  | 'winterkrone'
  | 'rauhreif'
  | 'blutkelch'
  | 'dornenpanzer'
  | 'vampirfang'
  | 'opferdolch'
  | 'herzschlag'
  | 'blutmondkrone'
  | 'seelenmagnet'
  | 'henkerbeil'
  | 'schattenklon'
  | 'glueckswuerfel'
  | 'zwiegesicht'
  | 'leerenkrone';

export interface RelicDef {
  id: RelicId;
  name: string;
  aspect: RelicAspect;
  rarity: RelicRarity;
  icon: string;
  color: number;
  short: string;
  desc: string;
  flavor: string;
  /** ID der Chronik-Tat, die dieses Relikt freischaltet (leer = sofort verfügbar) */
  unlockAch?: string;
}

export const RELICS: RelicDef[] = [
  // ---- GLUT (6)
  {
    id: 'glutherz',
    name: 'Glutherz',
    aspect: 'glut',
    rarity: 'common',
    icon: 'r-glutherz',
    color: 0xff6e24,
    short: 'Jeder 5. Treffer explodiert',
    desc: 'Jeder 5. Treffer entzündet ein Explosionssiegel (3,4 m Radius, 125 % Waffenschaden + Brennen).',
    flavor: 'Schlägt im Takt der Esse, selbst unter kaltem Stahl.',
  },
  {
    id: 'aschenmantel',
    name: 'Aschenmantel',
    aspect: 'glut',
    rarity: 'common',
    icon: 'r-aschenmantel',
    color: 0xff8b3a,
    short: 'Sprint legt Glutspur',
    desc: 'Ausweichen hinterlässt 3 brennende Glutflächen (3,5 s), die Gegner versengen und verlangsamen.',
    flavor: 'Wer dich verfolgt, tritt in glühende Kohle.',
  },
  {
    id: 'schmiedefunken',
    name: 'Ambossfunke',
    aspect: 'glut',
    rarity: 'rare',
    icon: 'r-schmiedefunken',
    color: 0xffa640,
    short: 'Spezialangriffe senden Feuerwelle',
    desc: 'Aufgeladene Nahkampf-Spezialangriffe und voll gespannte Schüsse lösen eine 5,5 m-Feuerschockwelle aus.',
    flavor: 'Ein einzelner Hammerschlag, eingefangen in Quarz.',
  },
  {
    id: 'berserkerzahn',
    name: 'Berserkerzahn',
    aspect: 'glut',
    rarity: 'rare',
    icon: 'r-berserkerzahn',
    color: 0xff4e2a,
    short: 'Weniger Leben = mehr Wut',
    desc: 'Pro 10 % fehlendem Leben erhältst du +12 % Schaden und +6 % Angriffstempo.',
    flavor: 'Erst wenn das Blut kocht, zeigt die Klinge ihre wahre Schärfe.',
  },
  {
    id: 'phoenixfeder',
    name: 'Phönixfeder',
    aspect: 'glut',
    rarity: 'legendary',
    icon: 'r-phoenixfeder',
    color: 0xffc44d,
    short: 'Trotzt einmal dem Tod',
    desc: 'Tödlicher Schaden wird vereitelt: Phönixnova (10 m, massiver Schaden + Betäubung), Heilung auf 60 % LP und 2,5 s Schutz. Lädt nach 5 Wellen neu.',
    flavor: 'Aus der letzten Glut erhebt sich ein neuer Morgen.',
    unlockAch: 'ach-boss1',
  },
  {
    id: 'sonnenkrone',
    name: 'Sonnenkrone',
    aspect: 'glut',
    rarity: 'legendary',
    icon: 'r-sonnenkrone',
    color: 0xffdc66,
    short: 'Sonnenstrahl alle 4 s',
    desc: 'Alle 4 s brennt ein sengender Sonnenstrahl auf den stärksten Gegner herab (4 m Flächenbrand + Brennen).',
    flavor: 'Selbst im tiefsten Zwielicht kennt die Sonne ihre Beute.',
    unlockAch: 'ach-res2',
  },

  // ---- STURM (6)
  {
    id: 'blitzsporn',
    name: 'Blitzsporn',
    aspect: 'sturm',
    rarity: 'common',
    icon: 'r-blitzsporn',
    color: 0x6ad6ff,
    short: 'Sprint entfesselt Kettenblitz',
    desc: 'Ausweichen schlägt einen Kettenblitz durch bis zu 4 Gegner in deiner Nähe (95 % Waffenschaden).',
    flavor: 'Die Luft knistert, noch bevor dein Fuß den Boden berührt.',
  },
  {
    id: 'windtanz',
    name: 'Windläufer-Federn',
    aspect: 'sturm',
    rarity: 'common',
    icon: 'r-windtanz',
    color: 0x9cf0ff,
    short: 'Bewegung lädt sicheren Krit',
    desc: 'Laufen lädt Kinetik auf (100 % nach ~15 m): Dein nächster Treffer ist garantiert kritisch (+50 % Schaden) mit Windstoß.',
    flavor: 'Stillstand ist Rost; Bewegung ist Donner.',
  },
  {
    id: 'donnerring',
    name: 'Donnerring',
    aspect: 'sturm',
    rarity: 'rare',
    icon: 'r-donnerring',
    color: 0x5ab8ff,
    short: 'Krits schlagen Blitzbögen',
    desc: 'Kritische Treffer lassen einen Blitzbogen auf 2 nahe Gegner überspringen (55 % des Kritschadens).',
    flavor: 'Ein einzelner Funke genügt, um die ganze Reihe zu fällen.',
  },
  {
    id: 'zeitscherbe',
    name: 'Zeitscherbe',
    aspect: 'sturm',
    rarity: 'rare',
    icon: 'r-zeitscherbe',
    color: 0x8ef5e4,
    short: 'Perfektes Ausweichen heilt & betäubt',
    desc: 'Perfektes Ausweichen heilt 12 LP, setzt deinen Sprint sofort zurück und betäubt nahe Gegner 2,5 s lang.',
    flavor: 'Ein Splitter aus einer Sekunde, die nie vergehen wollte.',
  },
  {
    id: 'sturmkompass',
    name: 'Sturmkompass',
    aspect: 'sturm',
    rarity: 'rare',
    icon: 'r-sturmkompass',
    color: 0x70c8ff,
    short: 'Hohe Kombo = Tempo & Blitze',
    desc: 'Ab 15 Kombo: +28 % Angriffstempo & +18 % Lauftempo. Jeder 10. Kombo-Treffer feuert 3 Sturmbolzen.',
    flavor: 'Die Nadel zeigt nicht nach Norden, sondern ins Auge des Gefechts.',
    unlockAch: 'ach-kills300',
  },
  {
    id: 'himmelszepter',
    name: 'Blitzableiter',
    aspect: 'sturm',
    rarity: 'legendary',
    icon: 'r-himmelszepter',
    color: 0xb8ecff,
    short: 'Jeder 4. Kill ruft Himmelsblitz',
    desc: 'Jeder 4. Kill ruft einen gewaltigen Himmelsblitz auf den nächsten Feind herab (4,5 m Radius, 220 % Schaden + Betäubung).',
    flavor: 'Der Himmel zählt jeden Gefallenen mit.',
    unlockAch: 'ach-combo60',
  },

  // ---- FROST (5)
  {
    id: 'frostkranz',
    name: 'Frostkranz',
    aspect: 'frost',
    rarity: 'common',
    icon: 'r-frostkranz',
    color: 0x7ae2ff,
    short: '2 kreisende Eissplitter',
    desc: 'Zwei Eiskristalle umkreisen dich dauerhaft (2,6 m), schneiden durch Gegner und verlangsamen sie um 45 %.',
    flavor: 'Ein stummer Wächter aus ewigem Reif.',
  },
  {
    id: 'reifaegis',
    name: 'Reif-Ägis',
    aspect: 'frost',
    rarity: 'common',
    icon: 'r-reifaegis',
    color: 0xa0f0ff,
    short: 'Eisschild blockt alle 12 s',
    desc: 'Alle 12 s bildet sich ein Eisschild, der 1 Treffer komplett abfängt und in eine 6 m-Frostnova zerspringt.',
    flavor: 'Zerbricht mit dem Klang klirrender Winterfenster.',
  },
  {
    id: 'gletscherkern',
    name: 'Gletscherkern',
    aspect: 'frost',
    rarity: 'rare',
    icon: 'r-gletscherkern',
    color: 0x52c8ff,
    short: 'Verlangsamte erleiden +30 % & Kälte',
    desc: 'Verlangsamte Gegner nehmen +30 % Schaden und Kälteschaden pro Sekunde; ihr Tod friert Nachbarn 1,2 s ein.',
    flavor: 'Im Inneren des Gletschers schlägt ein kaltes blaues Licht.',
  },
  {
    id: 'kristallspiegel',
    name: 'Kristallspiegel',
    aspect: 'frost',
    rarity: 'rare',
    icon: 'r-kristallspiegel',
    color: 0xb0f4ff,
    short: 'Auto-Eisspeer alle 5 s',
    desc: 'Alle 5 s schießt ein zielsuchender Eisspeer auf den nächsten Gegner (160 % Fernkampfschaden + starker Frost).',
    flavor: 'Spiegelt den Angriff zurück, noch ehe er geführt wird.',
    unlockAch: 'ach-nohit',
  },
  {
    id: 'winterkrone',
    name: 'Krone des Eiskönigs',
    aspect: 'frost',
    rarity: 'legendary',
    icon: 'r-winterkrone',
    color: 0xd0f8ff,
    short: 'Frostfeld bei Stillstand & Welle',
    desc: 'Stehst du 1,2 s still (oder zu Wellenbeginn 6 s lang), breitet sich ein 8 m-Frostfeld aus: Gegner frieren ein, dein Schaden steigt +40 %.',
    flavor: 'Wo der König steht, erstarrt die Welt.',
    unlockAch: 'ach-obelisk',
  },

  {
    id: 'rauhreif',
    name: 'Raureif-Schliff',
    aspect: 'frost',
    rarity: 'common',
    icon: 'r-rauhreif',
    color: 0x9fd8ff,
    short: 'Hiebe verlangsamen & vereisen',
    desc: 'Nahkampftreffer verlangsamen um 35 %. Jeder 6. Nahkampftreffer friert den Gegner 1,2 s lang ein. Der Schlüssel für jeden Frost-Build.',
    flavor: 'Die Schneide atmet Winter.',
  },

  // ---- BLUT (6)
  {
    id: 'blutkelch',
    name: 'Blutkelch',
    aspect: 'blut',
    rarity: 'common',
    icon: 'r-blutkelch',
    color: 0xe63956,
    short: 'Kills heilen & erhöhen Max-LP',
    desc: 'Jeder Kill heilt 1 LP. Alle 12 Kills wächst dein maximales Leben um 4 LP (bis +80 je Stapel).',
    flavor: 'Er füllt sich mit jedem Gefallenen – und verlangt nach mehr.',
  },
  {
    id: 'dornenpanzer',
    name: 'Dornenpanzer',
    aspect: 'blut',
    rarity: 'common',
    icon: 'r-dornenpanzer',
    color: 0xd9534f,
    short: 'Treffer schleudern 6 Dornen',
    desc: 'Wirst du getroffen, schießen 6 Knochendornen rundherum (je 140 % Waffenschaden) und stoßen Feinde weg.',
    flavor: 'Jeder Schlag gegen dich bezahlt seinen Preis in Stahl.',
  },
  {
    id: 'vampirfang',
    name: 'Vampirfang',
    aspect: 'blut',
    rarity: 'rare',
    icon: 'r-vampirfang',
    color: 0xff426a,
    short: 'Krits heilen oder feuern Blutblitz',
    desc: 'Kritische Treffer heilen 4 % Max-LP. Bei vollem Leben wird die Heilung als Blutblitz auf den nächsten Feind geschleudert.',
    flavor: 'Überschüssige Lebenskraft sucht sich ihr eigenes Ziel.',
  },
  {
    id: 'opferdolch',
    name: 'Opferdolch',
    aspect: 'blut',
    rarity: 'rare',
    icon: 'r-opferdolch',
    color: 0xc82442,
    short: '+35 % Schaden, alle 15 s Blutwelle',
    desc: '+35 % Gesamtschaden. Alle 15 s kostet der Dolch 5 % aktuelles Leben (nie tödlich) und sendet eine 6 m-Blutwelle aus.',
    flavor: 'Ein Pakt, der niemals bricht – nur schneidet.',
  },
  {
    id: 'herzschlag',
    name: 'Pulsierendes Herz',
    aspect: 'blut',
    rarity: 'rare',
    icon: 'r-herzschlag',
    color: 0xff5a7a,
    short: 'Alle 6 s Heil- & Druckwelle',
    desc: 'Alle 6 s heilt dich das Herz um 4 LP und trifft alle Gegner in 5 m mit der Hälfte deines Max-Lebens.',
    flavor: 'Je mächtiger dein Körper, desto gewaltiger sein Schlag.',
    unlockAch: 'ach-altar',
  },
  {
    id: 'blutmondkrone',
    name: 'Blutmond-Siegel',
    aspect: 'blut',
    rarity: 'legendary',
    icon: 'r-blutmondkrone',
    color: 0xff2a55,
    short: 'Alle 8 Kills ein Blutmahlstrom',
    desc: 'Alle 8 Kills (oder bei Boss-Treffern) öffnet sich ein 4 m-Blutmahlstrom (3 s), der Gegner ansaugt, verletzt und dich heilt.',
    flavor: 'Unter dem roten Mond fließt alles zurück zur Quelle.',
    unlockAch: 'ach-fluch',
  },

  // ---- LEERE (5)
  {
    id: 'seelenmagnet',
    name: 'Seelenmagnet',
    aspect: 'leere',
    rarity: 'common',
    icon: 'r-seelenmagnet',
    color: 0xa86eff,
    short: '+65 % Magnet & XP-Geschosse',
    desc: '+65 % Sammelradius. Jeder 8. eingesammelte Erfahrungskristall feuert eine zielsuchende Seelenkugel (110 % Schaden).',
    flavor: 'Erfahrung ist mehr als Wissen – sie ist Munition.',
  },
  {
    id: 'henkerbeil',
    name: 'Zeichen des Henkers',
    aspect: 'leere',
    rarity: 'common',
    icon: 'r-henkerbeil',
    color: 0xc87dff,
    short: 'Richtet Schwache unter 22 % LP hin',
    desc: 'Gegner unter 22 % Leben (Bosse unter 10 %) werden sofort hingerichtet und explodieren (3,5 m Flächenschaden).',
    flavor: 'Was wankt, verdient keine zweite Sekunde.',
  },
  {
    id: 'schattenklon',
    name: 'Spiegel der Leere',
    aspect: 'leere',
    rarity: 'rare',
    icon: 'r-schattenklon',
    color: 0x9b5cff,
    short: 'Jeder 4. Schuss / Finisher: Echo',
    desc: 'Jeder 4. Fernkampfschuss und jeder Nahkampf-Spezialangriff schickt ein durchschlagendes Leerenecho (130 % Schaden).',
    flavor: 'Dein Schatten schlägt immer ein zweites Mal.',
  },
  {
    id: 'glueckswuerfel',
    name: 'Gezinkter Würfel',
    aspect: 'leere',
    rarity: 'rare',
    icon: 'r-glueckswuerfel',
    color: 0xe6b8ff,
    short: '+12 % Krit & 18 % Glücksschlag',
    desc: '+12 % Kritchance. Jeder Treffer hat 18 % Chance auf einen Glücksschlag (×2,2 Schaden + Bonus-Erfahrung).',
    flavor: 'Auf fünf Seiten steht der Sieg – die sechste ist vergoldet.',
    unlockAch: 'ach-dodge5',
  },
  {
    id: 'zwiegesicht',
    name: 'Zwiegesicht',
    aspect: 'leere',
    rarity: 'rare',
    icon: 'r-zwiegesicht',
    color: 0x8f7bff,
    short: 'Nah & Fern abwechseln = Macht',
    desc: 'Jeder Wechsel zwischen Nahkampf- und Fernkampftreffern gibt +8 % Schaden (bis 6-mal). Verfällt nach 4 s ohne Wechsel.',
    flavor: 'Eine Seite schlägt, die andere schießt.',
  },
  {
    id: 'leerenkrone',
    name: 'Auge der Leere',
    aspect: 'leere',
    rarity: 'legendary',
    icon: 'r-leerenkrone',
    color: 0xd084ff,
    short: 'Super +35 % & Leerenriss alle 12 s',
    desc: 'Superattacke lädt 35 % schneller. Alle 12 s im Kampf reißt ein Leerenriss auf (7 m Sog + 35 % Verwundbarkeit für 3 s).',
    flavor: 'Blicke in den Abgrund, und er zieht deine Feinde hinein.',
    unlockAch: 'ach-res4',
  },
];

const BY_ID = new Map<RelicId, RelicDef>(RELICS.map((r) => [r.id, r]));

export function relicById(id: RelicId): RelicDef {
  return BY_ID.get(id)!;
}

export const RARITY_NAME: Record<RelicRarity, string> = {
  common: 'Gewöhnlich',
  rare: 'Selten',
  legendary: 'Legendär',
};

/**
 * Zieht `count` unterschiedliche Relikte für eine Auswahl.
 * Bereits getragene können erneut auftauchen (stapelbar), neue werden aber bevorzugt.
 */
export function rollRelics(
  owned: Map<RelicId, number>,
  unlocked: Set<RelicId>,
  count: number,
  luckBonus = 0,
  minRarity: RelicRarity = 'common',
): RelicDef[] {
  const rank = (r: RelicRarity) => (r === 'legendary' ? 2 : r === 'rare' ? 1 : 0);
  const minR = rank(minRarity);
  const pool = RELICS.filter((r) => unlocked.has(r.id) && rank(r.rarity) >= minR);
  const src = pool.length >= count ? pool : RELICS.filter((r) => unlocked.has(r.id));
  const picked: RelicDef[] = [];
  const used = new Set<RelicId>();
  const weights = (r: RelicDef): number => {
    let w = r.rarity === 'legendary' ? 0.24 + luckBonus : r.rarity === 'rare' ? 0.65 + luckBonus * 0.6 : 1.1;
    // Neue Relikte bevorzugen, damit Builds vielfältig werden
    if (owned.has(r.id)) w *= 0.35;
    // Sanfter Synergie-Schub, wenn man schon 1 oder 3 desselben Aspekts trägt
    let aspCount = 0;
    for (const id of owned.keys()) if (relicById(id).aspect === r.aspect) aspCount++;
    if (aspCount === 1 || aspCount === 3) w *= 1.55;
    else if (aspCount === 2) w *= 1.2;
    return w;
  };
  for (let k = 0; k < count && used.size < src.length; k++) {
    const avail = src.filter((r) => !used.has(r.id));
    const sum = avail.reduce((s, r) => s + weights(r), 0);
    let roll = Math.random() * sum;
    let choice = avail[avail.length - 1];
    for (const r of avail) {
      roll -= weights(r);
      if (roll <= 0) {
        choice = r;
        break;
      }
    }
    used.add(choice.id);
    picked.push(choice);
  }
  return picked;
}

// ============================================================ Laufzeit-Objekte
interface EmberPool {
  pos: THREE.Vector3;
  mesh: THREE.Mesh;
  life: number;
  tickT: number;
  dmg: number;
}

interface BloodVortex {
  pos: THREE.Vector3;
  mesh: THREE.Mesh;
  life: number;
  tickT: number;
  dmg: number;
  heal: boolean;
  voidPull: boolean;
  vulnMult: number;
}

interface RelicHit {
  /** Schleichschaden (Auren, Glut): kein Taumeln, keine Trefferwucht */
  soft?: boolean;
  /** ohne Schadenszahl (Hinrichtung) */
  hideNumber?: boolean;
}

interface OrbitShard {
  mesh: THREE.Mesh;
  angle: number;
  hitCd: Map<number, number>;
}

/**
 * Verwaltet alle aktiven Relikte, Aspekt-Resonanzen, 3D-Effekte und die
 * kompakte Relikt-Leiste im HUD während einer Runde.
 */
export class RelicSystem {
  readonly stacks = new Map<RelicId, number>();
  readonly order: RelicId[] = [];
  /** Gegner-ID → Restzeit erhöhter Verwundbarkeit (Leere / Ereignishorizont) */
  private vuln = new Map<number, { t: number; mult: number }>();

  // Zähler & Timer
  private hitCounter = 0;
  private killCounter = 0;
  private xpOrbCounter = 0;
  private rangedShotCounter = 0;
  private comboBoltMilestone = 0;
  private kinetic = 0; // windtanz 0..1
  private lastPos = new THREE.Vector3();
  private hasLastPos = false;
  private stillT = 0;

  private aegisCd = 0;
  private aegisReady = false;
  private phoenixUsedWave = -99;
  private sunT = 4;
  private mirrorT = 5;
  private daggerT = 15;
  private heartT = 6;
  private voidRiftT = 12;
  private stormResT = 3;
  private horizonResT = 8;
  private frostDotT = 0;
  private superProcCd = 0;
  private bloodPactT = 0;
  private winterWaveT = 0;
  private springBuffT = 0;
  private killDepth = 0;
  private clock = 0;
  /** interne Abklingzeiten der Auslöser, damit Flächentreffer nicht alles auf einmal zünden */
  private gates = new Map<string, number>();
  private meleeHits = 0;
  private lastStyle: 'melee' | 'ranged' | null = null;
  private twinStacks = 0;
  private twinT = 0;
  private chaliceBonus = 0;
  private chargeCarry = 0;
  /** Wie oft welches Relikt gezündet hat (für Tests) */
  readonly procs: Record<string, number> = {};

  // Dynamisch angewandte Stat-Multiplikatoren (sauber zurückgerechnet)
  private appliedMove = 1;
  private appliedAtk = 1;
  private appliedBow = 1;

  // 3D-Visuals
  private orbitGroup = new THREE.Group();
  private orbitShards: OrbitShard[] = [];
  private aegisMesh: THREE.Mesh;
  private frostDomainMesh: THREE.Mesh;
  private emberPools: EmberPool[] = [];
  private vortices: BloodVortex[] = [];
  private shardGeo = new THREE.OctahedronGeometry(0.32, 0);
  private shardMat = new THREE.MeshBasicMaterial({ color: 0x9ef0ff, transparent: true, opacity: 0.92, toneMapped: false });

  // HUD
  private hudEl: HTMLDivElement;
  private hudSig = '';

  constructor(private scene: THREE.Scene) {
    this.scene.add(this.orbitGroup);

    const aegisGeo = new THREE.IcosahedronGeometry(1.32, 1);
    const aegisMat = new THREE.MeshBasicMaterial({
      color: 0x8ef2ff,
      wireframe: true,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.aegisMesh = new THREE.Mesh(aegisGeo, aegisMat);
    this.aegisMesh.visible = false;
    this.scene.add(this.aegisMesh);

    this.frostDomainMesh = runeDisc(0x8ce8ff, 0.55, 1.5);
    this.frostDomainMesh.scale.setScalar(8);
    this.frostDomainMesh.visible = false;
    this.scene.add(this.frostDomainMesh);

    this.hudEl = document.createElement('div');
    this.hudEl.className = 'relic-hud hidden';
    document.body.appendChild(this.hudEl);
  }

  /** Vorwärm-Gruppe für Shader (wird im Menü 3 Frames mitgerendert). */
  warmup(): THREE.Object3D {
    const g = new THREE.Group();
    const s = new THREE.Mesh(this.shardGeo, this.shardMat);
    const v = vortexDisc(0xff2a55);
    const d = runeDisc(0xff6e24, 0.5, 1.4);
    g.add(s, v, d);
    g.traverse((o) => (o.frustumCulled = false));
    return g;
  }

  // ============================================================ Abfragen
  count(id: RelicId): number {
    return this.stacks.get(id) ?? 0;
  }

  has(id: RelicId): boolean {
    return this.count(id) > 0;
  }

  get uniqueCount(): number {
    return this.stacks.size;
  }

  /** Anzahl unterschiedlicher Relikte eines Aspekts. */
  aspectCount(a: RelicAspect): number {
    let n = 0;
    for (const id of this.stacks.keys()) if (relicById(id).aspect === a) n++;
    return n;
  }

  /** Aktive Resonanzstufe (0, 2 oder 4). */
  resonance(a: RelicAspect): 0 | 2 | 4 {
    const n = this.aspectCount(a);
    return n >= 4 ? 4 : n >= 2 ? 2 : 0;
  }

  /** Faktor für Relikt-Abklingzeiten (Leere-2 verkürzt um 25 %). */
  private get cdRate(): number {
    return this.resonance('leere') >= 2 ? 1.33 : 1;
  }

  /** Basis-Waffenschaden für Relikt-Skalierung (Mittel aus Nah- & Fernkampf, wächst mit der Stufe). */
  private basePower(game: Game): number {
    return Math.max(24, (game.player.meleeDamage + game.player.stats.bowDamage) * 0.5) * (1 + (game.player.level - 1) * 0.05);
  }

  /** true, wenn der Auslöser `key` wieder frei ist – und sperrt ihn dann für `secs`. */
  private gate(key: string, secs: number): boolean {
    if ((this.gates.get(key) ?? 0) > 0) return false;
    this.gates.set(key, secs);
    return true;
  }

  private note(id: RelicId): void {
    this.procs[id] = (this.procs[id] ?? 0) + 1;
  }

  // ============================================================ Erwerb & Reset
  add(id: RelicId, game: Game): void {
    const def = relicById(id);
    const prevRes = this.resonance(def.aspect);
    const cur = this.count(id);
    this.stacks.set(id, cur + 1);
    if (cur === 0) this.order.push(id);

    // Einmalige Grundwerte beim Einsammeln
    if (id === 'seelenmagnet') game.player.stats.magnet *= cur === 0 ? 1.65 : 1.25;
    if (id === 'glueckswuerfel') game.player.stats.critChance += cur === 0 ? 0.12 : 0.06;
    if (id === 'reifaegis' && cur === 0) {
      this.aegisReady = true;
      this.aegisCd = 0;
    }
    if (id === 'frostkranz') this.rebuildOrbitShards();

    const p = game.player.pos;
    game.effects.beam(p, def.color, 0.7, 9, 0.85);
    game.effects.ring(p, def.color, 0.4, 5.2, 0.65, 0.95, true);
    game.effects.embers(p, def.color, 26, 1.4, 4);
    game.audio.charged();

    // Resonanz neu erwacht?
    const newRes = this.resonance(def.aspect);
    if (newRes > prevRes) {
      const a = ASPECTS[def.aspect];
      game.screenFlash(a.color, 0.22);
      game.chronicle.onResonance(newRes as 2 | 4, game);
    }

    game.chronicle.onRelicFound(id, this.uniqueCount, game);
    game.ui.banner(def.name.toUpperCase(), def.short);
    if (newRes > prevRes) {
      const a = ASPECTS[def.aspect];
      game.ui.banner(`RESONANZ: ${(newRes === 4 ? a.t4Name : a.t2Name).toUpperCase()}`, newRes === 4 ? a.t4Desc : a.t2Desc);
    }
    this.hudSig = '';
    this.renderHud(game);
  }

  /** Zeitlich begrenzter Segen (z. B. Heilquelle). */
  grantSpringBuff(dur = 15): void {
    this.springBuffT = Math.max(this.springBuffT, dur);
  }

  clear(game?: Game): void {
    if (game) {
      this.resetDynamicStats(game);
      // beim Einsammeln gesetzte Grundwerte wieder abziehen
      const mag = this.count('seelenmagnet');
      if (mag > 0) game.player.stats.magnet /= 1.65 * 1.25 ** (mag - 1);
      const dice = this.count('glueckswuerfel');
      if (dice > 0) game.player.stats.critChance -= 0.12 + 0.06 * (dice - 1);
    }
    this.stacks.clear();
    this.order.length = 0;
    this.vuln.clear();
    this.hitCounter = 0;
    this.killCounter = 0;
    this.xpOrbCounter = 0;
    this.rangedShotCounter = 0;
    this.comboBoltMilestone = 0;
    this.kinetic = 0;
    this.hasLastPos = false;
    this.stillT = 0;
    this.aegisCd = 0;
    this.aegisReady = false;
    this.phoenixUsedWave = -99;
    this.sunT = 4;
    this.mirrorT = 5;
    this.daggerT = 15;
    this.heartT = 6;
    this.voidRiftT = 12;
    this.stormResT = 3;
    this.horizonResT = 8;
    this.frostDotT = 0;
    this.superProcCd = 0;
    this.bloodPactT = 0;
    this.winterWaveT = 0;
    this.springBuffT = 0;
    this.killDepth = 0;
    this.gates.clear();
    this.meleeHits = 0;
    this.lastStyle = null;
    this.twinStacks = 0;
    this.twinT = 0;
    this.chaliceBonus = 0;
    this.chargeCarry = 0;

    for (const s of this.orbitShards) this.orbitGroup.remove(s.mesh);
    this.orbitShards.length = 0;
    this.aegisMesh.visible = false;
    this.frostDomainMesh.visible = false;
    for (const p of this.emberPools) this.dropMesh(p.mesh);
    this.emberPools.length = 0;
    for (const v of this.vortices) this.dropMesh(v.mesh);
    this.vortices.length = 0;

    this.hudEl.innerHTML = '';
    this.hudEl.classList.add('hidden');
    this.hudSig = '';
  }

  private resetDynamicStats(game: Game): void {
    const st = game.player.stats;
    st.moveSpeed /= this.appliedMove;
    st.attackSpeed /= this.appliedAtk;
    st.bowChargeSpeed /= this.appliedBow;
    this.appliedMove = 1;
    this.appliedAtk = 1;
    this.appliedBow = 1;
  }

  private rebuildOrbitShards(): void {
    for (const s of this.orbitShards) this.orbitGroup.remove(s.mesh);
    this.orbitShards.length = 0;
    const count = 1 + this.count('frostkranz'); // 1. Stapel = 2 Splitter, jeder weitere +1
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.shardGeo, this.shardMat);
      m.scale.set(0.65, 1.5, 0.65);
      this.orbitGroup.add(m);
      this.orbitShards.push({ mesh: m, angle: (i / count) * TAU, hitCd: new Map() });
    }
  }

  // ============================================================ Kampf-Hooks
  /** Berechnet Schadensmultiplikatoren und garantiert ggf. einen Krit (Windtanz / Würfel). */
  modifyDamage(
    game: Game,
    e: Enemy,
    amount: number,
    crit: boolean,
    source: 'sword' | 'bow' | 'dot' | 'super',
    isRelicProc: boolean,
  ): { amount: number; crit: boolean; lucky: boolean; windCrit: boolean } {
    let mul = 1;
    let lucky = false;
    let windCrit = false;

    // Opferdolch: +35 % pro Stapel (+20 % weitere)
    const dolch = this.count('opferdolch');
    if (dolch > 0) mul *= 1 + 0.35 + (dolch - 1) * 0.2;

    // Berserkerzahn: +12 % pro 10 % fehlendem Leben
    const zahn = this.count('berserkerzahn');
    if (zahn > 0) {
      const miss = clamp(1 - game.player.hp / Math.max(1, game.player.stats.maxHp), 0, 1);
      mul *= 1 + Math.floor(miss * 10) * 0.12 * (1 + (zahn - 1) * 0.5);
    }

    // Windläufer-Federn: volle Kinetik → garantierter Krit + 50 % Bonus
    if (!isRelicProc && source !== 'dot' && this.has('windtanz') && this.kinetic >= 0.999) {
      this.kinetic = 0;
      this.note('windtanz');
      windCrit = true;
      if (!crit) {
        crit = true;
        mul *= game.player.stats.critMult;
      }
      mul *= 1.5 + (this.count('windtanz') - 1) * 0.35;
    }

    // Gletscherkern: +30 % gegen verlangsamte oder betäubte Gegner
    const gletscher = this.count('gletscherkern');
    if (gletscher > 0 && (e.slowT > 0 || e.stunT > 0)) {
      mul *= 1 + 0.3 + (gletscher - 1) * 0.18;
    }

    // Winterkrone: +40 % im aktiven Frostfeld
    if (this.has('winterkrone') && this.frostDomainMesh.visible) {
      mul *= 1 + 0.4 + (this.count('winterkrone') - 1) * 0.2;
    }

    // Resonanz Glut 2: Brandherd (+30 % gegen brennende Gegner)
    if (this.resonance('glut') >= 2 && e.burnT > 0) mul *= 1.3;

    // Resonanz Frost 2: Sprödes Eis (+35 % Kritschaden gegen verlangsamte/betäubte Gegner)
    if (crit && this.resonance('frost') >= 2 && (e.slowT > 0 || e.stunT > 0)) mul *= 1.35;

    // Resonanz Blut 2: Blutpakt (+30 % Schaden während Blutaura)
    if (this.bloodPactT > 0) mul *= 1.3;

    // Leeren-Verwundbarkeit (Auge der Leere / Ereignishorizont)
    const v = this.vuln.get(e.id);
    if (v && v.t > 0) mul *= v.mult;

    // Gezinkter Würfel: 18 % Chance auf Glücksschlag (×2,2 Schaden)
    const wuerfel = this.count('glueckswuerfel');
    if (!isRelicProc && source !== 'dot' && wuerfel > 0 && Math.random() < Math.min(0.45, 0.18 * wuerfel)) {
      lucky = true;
      mul *= 2.2;
      this.note('glueckswuerfel');
    }

    // Zwiegesicht: Stapel aus dem Wechsel zwischen Nah und Fern
    const zwie = this.count('zwiegesicht');
    if (zwie > 0 && this.twinStacks > 0) mul *= 1 + this.twinStacks * 0.08 * (1 + (zwie - 1) * 0.5);

    return { amount: amount * mul, crit, lucky, windCrit };
  }

  /** Nach einem direkten Treffer am Gegner. */
  onHit(
    game: Game,
    e: Enemy,
    dealt: number,
    crit: boolean,
    source: 'sword' | 'bow' | 'dot' | 'super',
    lucky: boolean,
    windCrit: boolean,
  ): void {
    if (source === 'dot') return;
    this.hitCounter++;

    // Raureif-Schliff: Hiebe verlangsamen, jeder 6. friert ein
    const reif = this.count('rauhreif');
    if (reif > 0 && source === 'sword') {
      this.meleeHits++;
      e.applySlow(0.35, 1.8 + (reif - 1) * 0.8);
      if (this.meleeHits % Math.max(3, 7 - reif) === 0) {
        this.note('rauhreif');
        e.applyStun(1.2 + (reif - 1) * 0.3);
        game.effects.glint(e.pos.x, e.pos.y + e.height * 0.7, e.pos.z, 0xbfeaff, 2.6, 0.25);
        game.effects.ring(e.pos, 0x9fd8ff, 0.3, 2.2, 0.35, 0.9, true);
        game.audio.frost();
      }
    }

    // Zwiegesicht: jeder Stilwechsel stapelt
    if (this.has('zwiegesicht') && (source === 'sword' || source === 'bow')) {
      const style = source === 'sword' ? 'melee' : 'ranged';
      if (this.lastStyle && this.lastStyle !== style) {
        this.twinStacks = Math.min(6, this.twinStacks + 1);
        this.twinT = 4;
        this.note('zwiegesicht');
      }
      this.lastStyle = style;
    }

    // Windläufer-Böe bei ausgelöstem Kinetik-Krit
    if (windCrit) {
      game.effects.ring(e.pos, 0x9cf0ff, 0.4, 4.4, 0.38, 0.9, true);
      game.audio.dash();
      this.aoeDamage(game, e.pos, 3.8, dealt * 0.35, 0x9cf0ff, { knock: 9, skipId: e.id });
    }

    // Gezinkter Würfel: Bonus-XP & Funken bei Glücksschlag
    if (lucky && this.gate('lucky', 0.5)) {
      game.effects.glint(e.pos.x, e.pos.y + e.height * 0.7, e.pos.z, 0xffe070, 2.8, 0.25);
      game.pickups.spawnOrb(e.pos, 'xp', clamp(Math.round(e.xpValue * 0.3), 2, 8));
      if (Math.random() < 0.05) game.pickups.spawnLoot(e.pos, 'stahl', 1);
      game.audio.coin();
    }

    // Glutherz: jeder 5. Treffer explodiert
    const glut = this.count('glutherz');
    if (glut > 0 && this.hitCounter % 5 === 0 && this.gate('glutherz', 0.35)) {
      this.note('glutherz');
      const dmg = this.basePower(game) * (1.25 + (glut - 1) * 0.55);
      const r = 3.4 + (glut - 1) * 0.4;
      game.effects.explosion(e.pos, r, 0xff6e24, 'fire');
      game.audio.explosion(0.65);
      this.aoeDamage(game, e.pos, r, dmg, 0xff6e24, { burn: 0.45, knock: 5 });
    }

    // Donnerring: Krit schlägt Blitzbogen auf 2 Nachbarn
    const donner = this.count('donnerring');
    if (crit && donner > 0 && this.gate('donnerring', 0.2)) {
      this.note('donnerring');
      const targets = this.nearestEnemies(game, e.pos, 8.5, 2 + (donner - 1), e.id);
      const arcDmg = dealt * (0.55 + (donner - 1) * 0.2);
      const from = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.55, e.pos.z);
      for (const t of targets) {
        const to = new THREE.Vector3(t.pos.x, t.pos.y + t.height * 0.55, t.pos.z);
        game.effects.bolt(from, to, 0x6ad6ff, 0.08, 0.22);
        this.relicDamage(game, t, arcDmg, 0x6ad6ff);
      }
      if (targets.length) game.audio.thunder();
    }

    // Vampirfang: Krit heilt 4 % Max-LP oder feuert Blutblitz bei vollem Leben
    const vampir = this.count('vampirfang');
    if (crit && vampir > 0 && this.gate('vampirfang', 0.8)) {
      this.note('vampirfang');
      const pl = game.player;
      const healAmt = pl.stats.maxHp * 0.04 * vampir;
      if (pl.hp >= pl.stats.maxHp - 0.5) {
        this.triggerBloodPact(game);
        const target = this.nearestEnemies(game, pl.pos, 16, 1)[0];
        if (target) {
          const from = new THREE.Vector3(pl.pos.x, pl.pos.y + 1.2, pl.pos.z);
          const to = new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.55, target.pos.z);
          game.effects.bolt(from, to, 0xff3060, 0.1, 0.24);
          this.relicDamage(game, target, this.basePower(game) * (1.35 + (vampir - 1) * 0.6), 0xff3060);
        }
      } else {
        game.healPlayer(healAmt);
      }
    }

    // Resonanz Sturm 2: Hochspannung (Krits laden Super +1)
    if (crit && this.resonance('sturm') >= 2 && this.superProcCd <= 0 && game.supers.owned && !game.supers.active) {
      this.superProcCd = 0.6;
      game.supers.charge = Math.min(game.supers.needed, game.supers.charge + 1);
    }

    // Sturmkompass: jeder 10. Kombo-Treffer feuert 3 Sturmbolzen
    const kompass = this.count('sturmkompass');
    if (kompass > 0) {
      const c = game.currentCombo;
      const milestone = Math.floor(c / 10);
      if (milestone > this.comboBoltMilestone && c >= 10) {
        this.comboBoltMilestone = milestone;
        this.note('sturmkompass');
        const targets = this.nearestEnemies(game, game.player.pos, 16, 3 + (kompass - 1));
        const from = new THREE.Vector3(game.player.pos.x, game.player.pos.y + 1.3, game.player.pos.z);
        for (const t of targets) {
          const to = new THREE.Vector3(t.pos.x, t.pos.y + t.height * 0.55, t.pos.z);
          game.effects.bolt(from, to, 0x70c8ff, 0.08, 0.24);
          this.relicDamage(game, t, this.basePower(game) * 1.1, 0x70c8ff);
        }
        if (targets.length) game.audio.thunder();
      } else if (c < 10) {
        this.comboBoltMilestone = 0;
      }
    }

    // Blutmond-Siegel: auch bei Boss-Treffern (alle 8 Treffer)
    if (this.has('blutmondkrone') && e.type === 'boss' && this.hitCounter % 8 === 0 && this.gate('mondboss', 2.5)) {
      this.spawnVortex(e.pos, this.basePower(game) * 0.65 * this.count('blutmondkrone'), true, false);
    }

    // Zeichen des Henkers: sofortige Hinrichtung unter 22 % LP (Bosse 10 %)
    const henker = this.count('henkerbeil');
    if (henker > 0 && !e.dead && !e.gone) {
      const thresh = e.type === 'boss' ? Math.min(0.18, 0.1 + (henker - 1) * 0.03) : Math.min(0.38, 0.22 + (henker - 1) * 0.06);
      if (e.hp / e.maxHp <= thresh) {
        const execPos = e.pos.clone();
        const blast = this.basePower(game) * (1.2 + (henker - 1) * 0.5);
        game.effects.glint(execPos.x, execPos.y + e.height * 0.7, execPos.z, 0xffe280, 3.4, 0.28);
        game.effects.ring(execPos, 0xc87dff, 0.4, 4.2, 0.4, 0.95, true);
        game.ui.spawnDamageText(new THREE.Vector3(execPos.x, execPos.y + e.height + 0.5, execPos.z), 'HINGERICHTET', 'label');
        game.audio.crit();
        this.note('henkerbeil');
        this.relicDamage(game, e, (e.hp + 9999) * 4, 0xc87dff, { hideNumber: true });
        this.aoeDamage(game, execPos, 3.5, blast, 0xc87dff, { knock: 6, skipId: e.id });
      }
    }
  }

  /** Bei Angriffen (Spezialangriff / geladener Schuss / Echo-Salve). */
  onAttack(game: Game, cat: 'melee' | 'ranged', heavyOrFull: boolean): void {
    const p = game.player.pos;
    // Ambossfunke: 360°-Feuerschockwelle bei Spezialangriff oder voll geladenem Schuss
    const funke = this.count('schmiedefunken');
    if (funke > 0 && heavyOrFull && this.gate('funke', 0.8)) {
      this.note('schmiedefunken');
      const r = 5.5 + (funke - 1) * 0.7;
      const dmg = this.basePower(game) * (1.35 + (funke - 1) * 0.6);
      game.effects.ring(p, 0xff9a38, 0.5, r, 0.45, 0.95, true);
      game.effects.embers(p, 0xff9a38, 22, r * 0.6, 3);
      game.audio.explosion(0.6);
      this.aoeDamage(game, p, r, dmg, 0xff9a38, { burn: 0.5, knock: 10 });
    }

    // Spiegel der Leere: jeder 4. Fernkampfschuss oder Nahkampf-Spezialangriff schickt ein Echo
    const klon = this.count('schattenklon');
    if (klon > 0) {
      let fire = false;
      if (cat === 'melee' && heavyOrFull) fire = true;
      if (cat === 'ranged') {
        this.rangedShotCounter++;
        if (this.rangedShotCounter % 4 === 0) fire = true;
      }
      if (fire && this.gate('echo', 0.3)) {
        this.note('schattenklon');
        const origin = new THREE.Vector3(p.x, p.y + 1.3, p.z);
        // flach halten: bei gesenkter Kamera bohrte sich das Echo sonst sofort in den Boden
        const dir = game.aimDir.clone();
        dir.y = clamp(dir.y, -0.03, 0.35);
        dir.normalize();
        const dmg = this.basePower(game) * (1.3 + (klon - 1) * 0.55);
        game.projectiles.spawnShot({
          kind: 'lance',
          origin,
          dir,
          speed: 38,
          dmg,
          crit: false,
          pierce: 6,
          knock: 6,
          color: 0xb774ff,
          charged: true,
          relic: true,
        });
        game.effects.glint(origin.x, origin.y, origin.z, 0xb774ff, 1.5, 0.2);
      }
    }
  }

  /** Beim Start eines Ausweichsprints. */
  onDash(game: Game): void {
    const p = game.player.pos;
    // Aschenmantel: 3 brennende Glutflächen entlang des Sprints
    const asche = this.count('aschenmantel');
    if (asche > 0) {
      this.note('aschenmantel');
      const dir = game.player.dashDir;
      const dmg = this.basePower(game) * (0.55 + (asche - 1) * 0.3);
      for (let i = 0; i < 3; i++) {
        const pos = new THREE.Vector3(p.x + dir.x * i * 1.9, 0, p.z + dir.z * i * 1.9);
        pos.y = game.world.heightAt(pos.x, pos.z);
        this.spawnEmberPool(pos, dmg);
      }
    }

    // Blitzsporn: Kettenblitz durch bis zu 4 Gegner vom Startpunkt
    const sporn = this.count('blitzsporn');
    if (sporn > 0) {
      const targets = this.nearestEnemies(game, p, 11, 4 + (sporn - 1));
      if (targets.length) {
        this.note('blitzsporn');
        const dmg = this.basePower(game) * (0.95 + (sporn - 1) * 0.45);
        let prev = new THREE.Vector3(p.x, p.y + 1.1, p.z);
        for (const t of targets) {
          const next = new THREE.Vector3(t.pos.x, t.pos.y + t.height * 0.55, t.pos.z);
          game.effects.bolt(prev, next, 0x6ad6ff, 0.09, 0.25);
          this.relicDamage(game, t, dmg, 0x6ad6ff);
          prev = next;
        }
        game.audio.thunder();
      }
    }
  }

  /** Bei perfektem Ausweichen. */
  onPerfectDodge(game: Game): void {
    const zeit = this.count('zeitscherbe');
    if (zeit > 0) {
      this.note('zeitscherbe');
      const p = game.player.pos;
      game.healPlayer(12 * zeit);
      game.player.refundDash();
      const r = 7.5 + (zeit - 1) * 1.5;
      game.effects.ring(p, 0x8ef5e4, 0.5, r, 0.55, 1, true);
      for (const e of game.enemies.list) {
        if (e.gone) continue;
        if (Math.hypot(e.pos.x - p.x, e.pos.z - p.z) <= r) {
          e.applyStun(2.5 + (zeit - 1) * 0.6);
          e.applySlow(0.5, 4);
        }
      }
    }
  }

  /** Bevor Spielerschaden angewendet wird. Gibt Restschaden zurück (0 = geblockt). */
  beforePlayerDamage(amount: number, game: Game): number {
    const pl = game.player;
    // Reif-Ägis: fängt 1 Treffer komplett ab + Frostnova
    if (this.has('reifaegis') && this.aegisReady) {
      this.note('reifaegis');
      this.aegisReady = false;
      this.aegisCd = 12;
      this.aegisMesh.visible = false;
      const r = 6 + (this.count('reifaegis') - 1) * 1;
      const dmg = this.basePower(game) * (1.2 + (this.count('reifaegis') - 1) * 0.5);
      game.effects.explosion(pl.pos, r, 0x9ef0ff, 'frost');
      game.audio.frost();
      game.ui.spawnDamageText(new THREE.Vector3(pl.pos.x, pl.pos.y + 2.3, pl.pos.z), 'GEBLOCKT', 'label');
      this.aoeDamage(game, pl.pos, r, dmg, 0x9ef0ff, { slow: [0.6, 3], knock: 10 });
      pl.invuln = Math.max(pl.invuln, 0.65);
      return 0;
    }

    // Phönixfeder: tödlichen Schaden abwenden!
    if (this.has('phoenixfeder') && pl.hp - amount <= 0 && game.wave - this.phoenixUsedWave >= 5) {
      this.note('phoenixfeder');
      this.phoenixUsedWave = game.wave;
      pl.hp = Math.max(1, pl.stats.maxHp * 0.6);
      pl.invuln = Math.max(pl.invuln, 2.5);
      const r = 10;
      const dmg = this.basePower(game) * (3.5 + (this.count('phoenixfeder') - 1) * 1.5);
      game.effects.explosion(pl.pos, r, 0xffc44d, 'fire');
      game.effects.beam(pl.pos, 0xffdc70, 1.4, 14, 1.1);
      game.screenFlash(0xffd060, 0.45);
      game.audio.levelUp();
      game.audio.explosion(1.2);
      game.ui.banner('PHÖNIXFEDER', 'Aus der Asche erhoben!');
      this.aoeDamage(game, pl.pos, r, dmg, 0xffc44d, { burn: 0.8, stun: 2, knock: 14 });
      this.hudSig = '';
      return 0;
    }

    return amount;
  }

  /** Wenn der Spieler tatsächlich getroffen wurde. */
  onHurt(game: Game): void {
    const dorn = this.count('dornenpanzer');
    if (dorn > 0) {
      this.note('dornenpanzer');
      const p = game.player.pos;
      const count = 6 + (dorn - 1) * 2;
      const dmg = this.basePower(game) * (1.4 + (dorn - 1) * 0.55);
      const origin = new THREE.Vector3(p.x, p.y + 1.1, p.z);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * TAU;
        game.projectiles.spawnShot({
          kind: 'bolt',
          origin,
          dir: new THREE.Vector3(Math.cos(a), 0, Math.sin(a)),
          speed: 26,
          dmg,
          crit: false,
          pierce: 2,
          knock: 10,
          color: 0xe6455c,
          charged: true,
          relic: true,
        });
      }
      game.effects.ring(p, 0xe6455c, 0.5, 4.5, 0.35, 0.9, true);
      this.aoeDamage(game, p, 4.2, dmg * 0.5, 0xe6455c, { knock: 11 });
    }
  }

  /** Wenn ein Gegner stirbt. */
  onKill(game: Game, e: Enemy): void {
    this.killCounter++;
    const p = e.pos;

    // Auge der Leere: Superattacke lädt 35 % schneller
    const auge = this.count('leerenkrone');
    if (auge > 0 && !game.supers.active) {
      this.chargeCarry += (e.type === 'boss' ? 10 : e.type === 'brute' ? 2 : 1) * 0.35 * auge;
      const whole = Math.floor(this.chargeCarry);
      if (whole > 0) {
        this.chargeCarry -= whole;
        game.supers.charge = Math.min(game.supers.needed, game.supers.charge + whole);
      }
    }

    // Blutkelch: 1 LP je Kill, +4 Max-LP alle 12 Kills
    const kelch = this.count('blutkelch');
    if (kelch > 0) {
      const before = game.player.hp;
      game.player.heal(kelch);
      this.note('blutkelch');
      if (before >= game.player.stats.maxHp - 0.5) this.triggerBloodPact(game);
      if (this.killCounter % 12 === 0 && this.chaliceBonus < 80 * kelch) {
        const bonus = 4 * kelch;
        this.chaliceBonus += bonus;
        game.player.stats.maxHp += bonus;
        game.player.heal(bonus);
        game.effects.ring(game.player.pos, 0xe63956, 0.3, 3, 0.45, 0.85, true);
        game.ui.spawnDamageText(new THREE.Vector3(game.player.pos.x, game.player.pos.y + 2.3, game.player.pos.z), `+${bonus} MAX LP`, 'heal');
      }
    }

    if (this.killDepth >= 2) return;
    this.killDepth++;
    try {
      // Gletscherkern: Tod unter Frost friert Nachbarn ein
      if (this.has('gletscherkern') && e.slowT > 0) {
        this.note('gletscherkern');
        game.effects.ring(p, 0x62d8ff, 0.3, 4.2, 0.4, 0.85, true);
        for (const o of game.enemies.list) {
          if (o === e || o.gone) continue;
          if (Math.hypot(o.pos.x - p.x, o.pos.z - p.z) <= 4.2) {
            o.applyStun(1.2);
            o.applySlow(0.55, 3);
          }
        }
      }

      // Resonanz Frost 4: Ewiger Winter → 4 Eissplitter beim Tod unterkühlter Gegner
      if (this.resonance('frost') >= 4 && (e.slowT > 0 || e.stunT > 0)) {
        const origin = new THREE.Vector3(p.x, p.y + 0.9, p.z);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU + Math.random() * 0.4;
          game.projectiles.spawnShot({
            kind: 'shard',
            origin,
            dir: new THREE.Vector3(Math.cos(a), 0, Math.sin(a)),
            speed: 24,
            dmg: this.basePower(game) * 0.85,
            crit: false,
            pierce: 1,
            knock: 3,
            color: 0x8ce8ff,
            charged: false,
            homing: 3,
            onHit: { slow: 0.45 },
            relic: true,
          });
        }
      }

      // Resonanz Glut 4: Aschesturm → brennende Gegner explodieren
      if (this.resonance('glut') >= 4 && e.burnT > 0) {
        game.effects.explosion(p, 4.2, 0xff6e24, 'fire');
        this.aoeDamage(game, p, 4.2, this.basePower(game) * 1.15, 0xff6e24, { burn: 0.5, knock: 8, skipId: e.id });
      }

      // Blitzableiter: jeder 4. Kill ruft Himmelsblitz herab
      const zepter = this.count('himmelszepter');
      if (zepter > 0 && this.killCounter % 4 === 0) {
        this.note('himmelszepter');
        const target = this.nearestEnemies(game, p, 16, 1, e.id)[0];
        const hitPos = target ? target.pos.clone() : p.clone();
        const top = new THREE.Vector3(hitPos.x, hitPos.y + 15, hitPos.z);
        game.effects.bolt(top, hitPos, 0xb8ecff, 0.16, 0.32);
        game.effects.explosion(hitPos, 4.5, 0x8ce8ff, 'shock');
        game.audio.thunder();
        this.aoeDamage(game, hitPos, 4.5, this.basePower(game) * (2.2 + (zepter - 1) * 0.9), 0xb8ecff, { stun: 0.8, knock: 6 });
      }

      // Blutmond-Siegel: alle 8 Kills ein Blutmahlstrom
      const mond = this.count('blutmondkrone');
      if (mond > 0 && this.killCounter % 8 === 0) {
        this.note('blutmondkrone');
        this.spawnVortex(p, this.basePower(game) * (0.7 + (mond - 1) * 0.35), true, false);
      }

      // Resonanz Blut 4: Unsterblicher Durst (jeder 6. Kill heilende Blutwelle)
      if (this.resonance('blut') >= 4 && this.killCounter % 6 === 0) {
        const pl = game.player.pos;
        game.effects.ring(pl, 0xe63c58, 0.5, 5.5, 0.45, 0.9, true);
        game.healPlayer(8);
        this.aoeDamage(game, pl, 5.5, this.basePower(game) * 1.0, 0xe63c58, { knock: 7 });
      }
    } finally {
      this.killDepth--;
    }
  }

  /** Bei Einsammeln von XP-/Heil-Orbs. */
  onPickup(game: Game, kind: 'xp' | 'heal'): void {
    if (kind !== 'xp') return;
    const mag = this.count('seelenmagnet');
    if (mag <= 0) return;
    this.xpOrbCounter++;
    const step = Math.max(4, 8 - (mag - 1) * 2);
    if (this.xpOrbCounter % step !== 0) return;
    const p = game.player.pos;
    const target = this.nearestEnemies(game, p, 22, 1)[0];
    if (!target) return;
    const origin = new THREE.Vector3(p.x, p.y + 1.3, p.z);
    const dir = new THREE.Vector3(target.pos.x - p.x, target.pos.y + target.height * 0.5 - origin.y, target.pos.z - p.z).normalize();
    game.projectiles.spawnShot({
      kind: 'skull',
      origin,
      dir,
      speed: 24,
      dmg: this.basePower(game) * (1.1 + (mag - 1) * 0.45),
      crit: false,
      pierce: 0,
      knock: 4,
      color: 0xa86eff,
      charged: false,
      homing: 5.5,
    });
  }

  /** Bei Heilung des Spielers (Blutpakt bei Überheilung). */
  onHeal(game: Game, gained: number, rawAmount: number): void {
    if (rawAmount > gained + 0.5 && game.player.hp >= game.player.stats.maxHp - 0.5) {
      this.triggerBloodPact(game);
    }
  }

  private triggerBloodPact(game: Game): void {
    if (this.resonance('blut') < 2) return;
    const fresh = this.bloodPactT <= 0;
    this.bloodPactT = 5;
    if (fresh) {
      game.effects.ring(game.player.pos, 0xe63c58, 0.3, 3.2, 0.4, 0.85, true);
    }
  }

  /** Beim Auslösen einer Superattacke. */
  onSuperCast(game: Game): void {
    if (this.has('leerenkrone')) {
      this.spawnVortex(game.player.pos, this.basePower(game) * 0.9 * this.count('leerenkrone'), false, true);
    }
  }

  /** Beim Start einer Welle. */
  onWaveStart(game: Game, _wave: number): void {
    if (this.has('winterkrone')) {
      this.winterWaveT = 6;
      game.effects.ring(game.player.pos, 0x8ce8ff, 0.6, 8, 0.65, 0.9, true);
    }
  }

  // ============================================================ Frame-Update
  update(dt: number, game: Game): void {
    const pl = game.player;
    const p = pl.pos;
    const playing = game.live && !pl.dead;
    this.hudEl.classList.toggle('hidden', game.state !== 'playing' || pl.dead || this.order.length === 0);
    if (!playing) return;
    this.clock += dt;

    for (const [key, t] of this.gates) if (t > 0) this.gates.set(key, t - dt);
    if (this.twinT > 0) {
      this.twinT -= dt;
      if (this.twinT <= 0) {
        this.twinStacks = 0;
        this.lastStyle = null;
      }
    }

    const rate = this.cdRate;
    if (this.superProcCd > 0) this.superProcCd -= dt;
    if (this.bloodPactT > 0) this.bloodPactT -= dt;
    if (this.winterWaveT > 0) this.winterWaveT -= dt;
    if (this.springBuffT > 0) this.springBuffT -= dt;

    // Verwundbarkeits-Timer herunterzählen
    for (const [id, v] of this.vuln) {
      v.t -= dt;
      if (v.t <= 0) this.vuln.delete(id);
    }

    // ---- Bewegung & Stillstand messen (Windläufer / Winterkrone)
    if (!this.hasLastPos) {
      this.lastPos.copy(p);
      this.hasLastPos = true;
    }
    const moved = Math.hypot(p.x - this.lastPos.x, p.z - this.lastPos.z);
    this.lastPos.copy(p);
    if (this.has('windtanz') && moved > 0.001) {
      const before = this.kinetic;
      this.kinetic = Math.min(1, this.kinetic + (moved / 14) * (1 + (this.count('windtanz') - 1) * 0.35));
      if (before < 1 && this.kinetic >= 1) {
        game.effects.ring(p, 0x9cf0ff, 0.3, 2.6, 0.35, 0.9, true);
        game.audio.charged();
      }
    }
    if (moved < 0.8 * dt) this.stillT += dt;
    else this.stillT = 0;

    // ---- Dynamische Stat-Buffs (Berserkerzahn / Sturmkompass / Heilquelle)
    let wantMove = 1;
    let wantAtk = 1;
    let wantBow = 1;
    const zahn = this.count('berserkerzahn');
    if (zahn > 0) {
      const miss = clamp(1 - pl.hp / Math.max(1, pl.stats.maxHp), 0, 1);
      const bonus = Math.floor(miss * 10) * 0.06 * (1 + (zahn - 1) * 0.5);
      wantAtk *= 1 + bonus;
      wantBow *= 1 + bonus;
    }
    const kompass = this.count('sturmkompass');
    if (kompass > 0 && game.currentCombo >= 15) {
      wantMove *= 1 + 0.18 + (kompass - 1) * 0.08;
      wantAtk *= 1 + 0.28 + (kompass - 1) * 0.14;
      wantBow *= 1 + 0.28 + (kompass - 1) * 0.14;
    }
    if (this.springBuffT > 0) {
      wantMove *= 1.25;
      wantAtk *= 1.2;
      wantBow *= 1.2;
    }
    if (Math.abs(wantMove - this.appliedMove) > 0.001) {
      pl.stats.moveSpeed = (pl.stats.moveSpeed / this.appliedMove) * wantMove;
      this.appliedMove = wantMove;
    }
    if (Math.abs(wantAtk - this.appliedAtk) > 0.001) {
      pl.stats.attackSpeed = (pl.stats.attackSpeed / this.appliedAtk) * wantAtk;
      this.appliedAtk = wantAtk;
    }
    if (Math.abs(wantBow - this.appliedBow) > 0.001) {
      pl.stats.bowChargeSpeed = (pl.stats.bowChargeSpeed / this.appliedBow) * wantBow;
      this.appliedBow = wantBow;
    }

    // ---- Frostkranz: kreisende Eissplitter
    if (this.orbitShards.length > 0) {
      this.orbitGroup.position.set(p.x, p.y + 1.15, p.z);
      const orbDmg = this.basePower(game) * 0.72;
      for (const s of this.orbitShards) {
        s.angle += dt * 3.1;
        const ox = Math.cos(s.angle) * 2.6;
        const oz = Math.sin(s.angle) * 2.6;
        s.mesh.position.set(ox, Math.sin(this.clock * 4 + s.angle) * 0.15, oz);
        s.mesh.rotation.y = -s.angle;
        s.mesh.rotation.x += dt * 3;
        const wx = p.x + ox;
        const wz = p.z + oz;
        for (const [eid, cd] of s.hitCd) {
          if (cd - dt <= 0) s.hitCd.delete(eid);
          else s.hitCd.set(eid, cd - dt);
        }
        for (const e of game.enemies.list) {
          if (e.gone || s.hitCd.has(e.id)) continue;
          if (Math.hypot(e.pos.x - wx, e.pos.z - wz) <= e.radius + 0.65) {
            s.hitCd.set(e.id, 0.45);
            e.applySlow(0.45, 2.2);
            this.note('frostkranz');
            game.effects.sparks(e.pos, 0, 1, 0, 0x8ce8ff, 4, 6, 0.6);
            this.relicDamage(game, e, orbDmg, 0x8ce8ff, { soft: true });
          }
        }
      }
    }

    // ---- Reif-Ägis: Eisschild aufladen & anzeigen
    if (this.has('reifaegis')) {
      if (!this.aegisReady) {
        this.aegisCd -= dt * rate;
        if (this.aegisCd <= 0) {
          this.aegisReady = true;
          game.effects.ring(p, 0x9ef0ff, 2.4, 0.6, 0.35, 0.85, true);
        }
      }
      this.aegisMesh.visible = this.aegisReady;
      if (this.aegisReady) {
        this.aegisMesh.position.set(p.x, p.y + 1.15, p.z);
        this.aegisMesh.rotation.y += dt * 0.8;
        this.aegisMesh.rotation.x = Math.sin(this.clock * 1.5) * 0.25;
      }
    }

    // ---- Winterkrone: 8 m Frostfeld
    if (this.has('winterkrone')) {
      const active = this.stillT >= 1.2 || this.winterWaveT > 0;
      if (active && !this.frostDomainMesh.visible) {
        this.note('winterkrone');
        game.effects.ring(p, 0x8ce8ff, 0.6, 8, 0.5, 0.85, true);
        game.audio.frost();
      }
      this.frostDomainMesh.visible = active;
      if (active) {
        this.frostDomainMesh.position.set(p.x, p.y + 0.14, p.z);
        this.frostDomainMesh.rotation.y += dt * 0.4;
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          if (Math.hypot(e.pos.x - p.x, e.pos.z - p.z) <= 8) {
            e.applySlow(0.65, 1.2);
          }
        }
      }
    }

    // ---- Gletscherkern: Kälteschaden pro Sekunde auf verlangsamten Gegnern
    const gletscher = this.count('gletscherkern');
    if (gletscher > 0) {
      this.frostDotT -= dt;
      if (this.frostDotT <= 0) {
        this.frostDotT = 0.75;
        const dmg = this.basePower(game) * 0.32 * gletscher;
        for (const e of game.enemies.list) {
          if (!e.gone && e.slowT > 0) {
            this.note('gletscherkern');
            game.damageEnemy(e, dmg, false, 0, 0, 0, 'dot', { color: 0x62d8ff, relic: true });
          }
        }
      }
    }

    // ---- Sonnenkrone: Sonnenstrahl alle 4 s auf den stärksten Gegner
    const sonne = this.count('sonnenkrone');
    if (sonne > 0) {
      this.sunT -= dt * rate;
      if (this.sunT <= 0) {
        this.sunT = 4;
        let best: Enemy | null = null;
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          if (Math.hypot(e.pos.x - p.x, e.pos.z - p.z) > 26) continue;
          if (!best || e.hp > best.hp) best = e;
        }
        if (best) {
          this.note('sonnenkrone');
          const hit = best.pos.clone();
          game.effects.beam(hit, 0xffdc66, 1.25, 16, 0.75);
          game.effects.explosion(hit, 4, 0xffb840, 'light');
          game.audio.explosion(0.7);
          const dmg = this.basePower(game) * (2.6 + (sonne - 1) * 1.1);
          this.aoeDamage(game, hit, 4, dmg, 0xffdc66, { burn: 0.7, knock: 5 });
        }
      }
    }

    // ---- Kristallspiegel: Auto-Eisspeer alle 5 s
    const spiegel = this.count('kristallspiegel');
    if (spiegel > 0) {
      this.mirrorT -= dt * rate;
      if (this.mirrorT <= 0) {
        this.mirrorT = 5;
        const target = this.nearestEnemies(game, p, 24, 1)[0];
        if (target) {
          this.note('kristallspiegel');
          const origin = new THREE.Vector3(p.x, p.y + 1.5, p.z);
          const dir = new THREE.Vector3(target.pos.x - p.x, target.pos.y + target.height * 0.5 - origin.y, target.pos.z - p.z).normalize();
          game.projectiles.spawnShot({
            kind: 'lance',
            origin,
            dir,
            speed: 32,
            dmg: game.player.stats.bowDamage * (1.6 + (spiegel - 1) * 0.7),
            crit: false,
            pierce: 2,
            knock: 5,
            color: 0xb0f4ff,
            charged: true,
            homing: 6,
            onHit: { slow: 0.65 },
            relic: true,
          });
          game.audio.frost();
        }
      }
    }

    // ---- Opferdolch: alle 15 s 5 % aktuelles Leben opfern → Blutwelle
    const dolch = this.count('opferdolch');
    if (dolch > 0) {
      this.daggerT -= dt * rate;
      if (this.daggerT <= 0) {
        this.daggerT = 15;
        this.note('opferdolch');
        const cost = Math.max(1, pl.hp * 0.05);
        if (pl.hp > cost + 1) pl.hp -= cost;
        game.effects.ring(p, 0xc82442, 0.5, 6.2, 0.45, 0.95, true);
        this.aoeDamage(game, p, 6.2, this.basePower(game) * (1.8 + (dolch - 1) * 0.8), 0xc82442, { burn: 0.4, knock: 8 });
      }
    }

    // ---- Pulsierendes Herz: alle 6 s Heil- & Max-LP-Druckwelle
    const herz = this.count('herzschlag');
    if (herz > 0) {
      this.heartT -= dt * rate;
      if (this.heartT <= 0) {
        this.heartT = 6;
        this.note('herzschlag');
        game.healPlayer(4 * herz);
        const dmg = pl.stats.maxHp * (0.5 + (herz - 1) * 0.25) * (1 + (pl.level - 1) * 0.03);
        game.effects.ring(p, 0xff5a7a, 0.5, 5.2, 0.48, 0.95, true);
        this.aoeDamage(game, p, 5.2, dmg, 0xff5a7a, { knock: 7 });
      }
    }

    // ---- Auge der Leere: alle 12 s Leerenriss im Kampf
    const auge = this.count('leerenkrone');
    if (auge > 0) {
      this.voidRiftT -= dt * rate;
      if (this.voidRiftT <= 0) {
        const target = this.nearestEnemies(game, p, 22, 1)[0];
        if (target) {
          this.voidRiftT = 12;
          this.note('leerenkrone');
          this.spawnVortex(target.pos, this.basePower(game) * (0.75 + (auge - 1) * 0.35), false, true);
          game.audio.vortex();
        }
      }
    }

    // ---- Resonanz Sturm 4: Gewitterfront alle 3 s
    if (this.resonance('sturm') >= 4) {
      this.stormResT -= dt * rate;
      if (this.stormResT <= 0) {
        this.stormResT = 3;
        let best: Enemy | null = null;
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          if (Math.hypot(e.pos.x - p.x, e.pos.z - p.z) > 20) continue;
          if (!best || e.hp > best.hp) best = e;
        }
        if (best) {
          const top = new THREE.Vector3(best.pos.x, best.pos.y + 15, best.pos.z);
          game.effects.bolt(top, best.pos, 0x8ce8ff, 0.14, 0.28);
          game.effects.explosion(best.pos, 3, 0x6fd8ff, 'shock');
          game.audio.thunder();
          this.aoeDamage(game, best.pos, 3, this.basePower(game) * 1.9, 0x6fd8ff, { stun: 0.6 });
        }
      }
    }

    // ---- Resonanz Leere 4: Ereignishorizont alle 8 s
    if (this.resonance('leere') >= 4) {
      this.horizonResT -= dt * rate;
      if (this.horizonResT <= 0) {
        const target = this.nearestEnemies(game, p, 20, 1)[0];
        if (target) {
          this.horizonResT = 8;
          this.spawnVortex(target.pos, this.basePower(game) * 0.65, false, true, 1.4);
          game.audio.vortex();
        }
      }
    }

    // ---- Aschenmantel-Glutflächen
    for (let i = this.emberPools.length - 1; i >= 0; i--) {
      const ep = this.emberPools[i];
      ep.life -= dt;
      ep.mesh.rotation.y += dt * 1.6;
      ep.tickT -= dt;
      if (ep.tickT <= 0) {
        ep.tickT = 0.45;
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          if (Math.hypot(e.pos.x - ep.pos.x, e.pos.z - ep.pos.z) <= 2.3 + e.radius) {
            e.applyBurn(ep.dmg * 0.5, 2.5);
            e.applySlow(0.35, 1.2);
            this.relicDamage(game, e, ep.dmg, 0xff7a2a, { soft: true });
          }
        }
      }
      if (ep.life <= 0) {
        this.dropMesh(ep.mesh);
        this.emberPools.splice(i, 1);
      }
    }

    // ---- Blut- & Leeren-Mahlströme
    for (let i = this.vortices.length - 1; i >= 0; i--) {
      const v = this.vortices[i];
      v.life -= dt;
      const mat = v.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uTime.value = this.clock;
      mat.uniforms.uAlpha.value = clamp(Math.min(v.life / 0.5, (3 - v.life) / 0.3), 0, 1);
      const rad = v.voidPull ? 7 : 4.2;
      for (const e of game.enemies.list) {
        if (e.gone) continue;
        if (Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z) <= rad) {
          e.pull(v.pos.x, v.pos.z, v.voidPull ? 10 : 7);
          if (v.voidPull) this.vuln.set(e.id, { t: 3, mult: v.vulnMult });
        }
      }
      v.tickT -= dt;
      if (v.tickT <= 0) {
        v.tickT = 0.5;
        let hit = 0;
        for (const e of game.enemies.list) {
          if (e.gone) continue;
          if (Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z) <= rad) {
            this.relicDamage(game, e, v.dmg, v.voidPull ? 0xb774ff : 0xff2a55, { soft: true });
            hit++;
          }
        }
        if (v.heal && hit > 0) game.healPlayer(Math.min(8, hit * 2));
      }
      if (v.life <= 0) {
        this.dropMesh(v.mesh);
        this.vortices.splice(i, 1);
      }
    }

    this.renderHud(game);
  }

  /** Eigenes Material freigeben (Geometrie und Texturen sind geteilt; die Vorwärm-Objekte halten die Shader). */
  private dropMesh(m: THREE.Mesh): void {
    this.scene.remove(m);
    (m.material as THREE.Material).dispose();
  }

  private spawnEmberPool(pos: THREE.Vector3, dmg: number): void {
    const mesh = runeDisc(0xff6e24, 0.72, 1.8);
    mesh.position.set(pos.x, pos.y + 0.14, pos.z);
    mesh.scale.setScalar(2.1);
    this.scene.add(mesh);
    this.emberPools.push({ pos: pos.clone(), mesh, life: 3.5, tickT: 0.1, dmg });
  }

  private spawnVortex(pos: THREE.Vector3, dmg: number, heal: boolean, voidPull: boolean, vulnMult = 1.35): void {
    const mesh = vortexDisc(voidPull ? 0xa855f7 : 0xe62048);
    mesh.position.set(pos.x, pos.y + 0.22, pos.z);
    // die Scheibe liegt in XY – flach auf den Boden kippen
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.setScalar(voidPull ? 6.5 : 4);
    this.scene.add(mesh);
    this.vortices.push({ pos: pos.clone(), mesh, life: 3, tickT: 0.15, dmg, heal, voidPull, vulnMult });
  }

  // ============================================================ Helfer
  private nearestEnemies(game: Game, from: THREE.Vector3, maxDist: number, count: number, skipId = -1): Enemy[] {
    const r2 = maxDist * maxDist;
    return game.enemies.list
      .filter((e) => !e.gone && e.id !== skipId && (e.pos.x - from.x) ** 2 + (e.pos.z - from.z) ** 2 <= r2)
      .sort((a, b) => (a.pos.x - from.x) ** 2 + (a.pos.z - from.z) ** 2 - ((b.pos.x - from.x) ** 2 + (b.pos.z - from.z) ** 2))
      .slice(0, count);
  }

  private relicDamage(game: Game, e: Enemy, dmg: number, color: number, opts: RelicHit = {}, knock = 0, from?: THREE.Vector3): void {
    let dx = 0;
    let dz = 0;
    if (from && knock > 0) {
      const rx = e.pos.x - from.x;
      const rz = e.pos.z - from.z;
      const l = Math.hypot(rx, rz) || 1;
      dx = rx / l;
      dz = rz / l;
    }
    game.damageEnemy(e, dmg, false, dx, dz, knock, 'sword', { kind: 'magic', color, power: 0.75, relic: true, ...opts });
  }

  private aoeDamage(
    game: Game,
    center: THREE.Vector3,
    radius: number,
    dmg: number,
    color: number,
    opts: { burn?: number; slow?: [number, number]; stun?: number; knock?: number; skipId?: number } = {},
  ): void {
    for (const e of game.enemies.list) {
      if (e.gone || e.id === opts.skipId) continue;
      if (Math.hypot(e.pos.x - center.x, e.pos.z - center.z) - e.radius > radius) continue;
      this.relicDamage(game, e, dmg, color, {}, opts.knock ?? 0, center);
      if (!e.dead) {
        if (opts.burn) e.applyBurn(dmg * opts.burn, 3);
        if (opts.slow) e.applySlow(opts.slow[0], opts.slow[1]);
        if (opts.stun) e.applyStun(opts.stun);
      }
    }
  }

  // ============================================================ HUD-Leiste
  private renderHud(game: Game): void {
    if (this.order.length === 0) return;
    const resStr = ASPECT_LIST.map((a) => `${a.id}:${this.aspectCount(a.id)}`).join(',');
    const dyn = `${this.twinStacks}|${this.aegisReady ? 1 : 0}|${this.kinetic >= 0.99 ? 1 : 0}|${this.bloodPactT > 0 ? 1 : 0}|${this.springBuffT > 0 ? 1 : 0}|${game.wave - this.phoenixUsedWave >= 5 ? 1 : 0}`;
    const sig = `${this.order.map((id) => `${id}${this.count(id)}`).join(',')}|${resStr}|${dyn}`;
    if (sig === this.hudSig) return;
    this.hudSig = sig;
    this.hudEl.classList.toggle('compact', this.order.length > 14);

    const resBadges = ASPECT_LIST.filter((a) => this.aspectCount(a.id) >= 2)
      .map((a) => {
        const tier = this.resonance(a.id);
        const lit = a.id === 'blut' && this.bloodPactT > 0 ? ' lit' : '';
        return `<div class="rh-res t${tier}${lit}" style="--ac:${a.hex}" title="${a.name} ${tier}: ${tier === 4 ? a.t4Desc : a.t2Desc}">${relicIcon(a.icon)}<span>${a.name} ${tier === 4 ? 'IV' : 'II'}</span></div>`;
      })
      .join('');

    const items = this.order
      .map((id) => {
        const r = relicById(id);
        const n = this.count(id);
        const ready =
          (id === 'reifaegis' && this.aegisReady) ||
          (id === 'windtanz' && this.kinetic >= 0.99) ||
          (id === 'phoenixfeder' && game.wave - this.phoenixUsedWave >= 5);
        return `<div class="rh-item ${r.rarity}${ready ? ' ready' : ''}" style="--rc:#${r.color.toString(16).padStart(6, '0')}" title="${r.name} – ${r.desc}">${relicIcon(r.icon)}${n > 1 ? `<b>×${n}</b>` : ''}</div>`;
      })
      .join('');

    const springBadge = this.springBuffT > 0 ? `<div class="rh-res t2 lit" style="--ac:#5ef2b8">${relicIcon('lm-quelle')}<span>Morgenröte</span></div>` : '';

    const twinBadge = this.twinStacks > 0 ? `<div class="rh-res t2 lit" style="--ac:#8f7bff">${relicIcon('r-zwiegesicht')}<span>Zwie ×${this.twinStacks}</span></div>` : '';

    const badges = resBadges + springBadge + twinBadge;
    this.hudEl.innerHTML = `${badges ? `<div class="rh-syns">${badges}</div>` : ''}<div class="rh-row">${items}</div>`;
  }

  /** Lesbare Übersicht der getragenen Relikte (für das Pausenmenü). */
  describeHtml(): string {
    const items = this.order
      .map((id) => {
        const r = relicById(id);
        const n = this.count(id);
        return `<div class="rp-item ${r.rarity}" style="--rc:#${r.color.toString(16).padStart(6, '0')}"><span class="rp-ico">${relicIcon(r.icon)}</span><div><b>${r.name}${n > 1 ? ` ×${n}` : ''}</b><p>${r.desc}</p></div></div>`;
      })
      .join('');
    const res = ASPECT_LIST.filter((a) => this.aspectCount(a.id) > 0)
      .map((a) => {
        const n = this.aspectCount(a.id);
        const tier = this.resonance(a.id);
        const text = tier === 4 ? `${a.t2Name} + ${a.t4Name}: ${a.t4Desc}` : tier === 2 ? `${a.t2Name}: ${a.t2Desc}` : `noch 1 bis ${a.t2Name}`;
        return `<div class="rp-asp${tier ? ' on' : ''}" style="--ac:${a.hex}">${relicIcon(a.icon)}<b>${a.name} ${n}</b><span>${text}</span></div>`;
      })
      .join('');
    return `<div class="rp-res">${res}</div><div class="rp-list">${items}</div>`;
  }
}
