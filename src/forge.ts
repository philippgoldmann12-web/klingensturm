import type { WeaponCat } from './weapons';

/**
 * Mutationen: Sie machen eine Waffe nicht stärker, sondern *anders*. Eingesetzt
 * werden sie in der Schmiede im Hauptmenü, in die Mutationsplätze einer Waffe.
 * Sie gehören zur Waffe – wer wechselt, wechselt auch die Spielweise.
 */
export type ModId =
  | 'wurf'
  | 'orbit'
  | 'echo'
  | 'sprint'
  | 'siegel'
  | 'billard'
  | 'blutmond'
  | 'konter'
  | 'warp'
  | 'rueckruf'
  | 'wache'
  | 'strahl'
  | 'regen'
  | 'harpune'
  | 'loch'
  | 'fessel'
  | 'gigant'
  | 'beben'
  | 'phantom'
  | 'brand'
  | 'mine'
  | 'schild'
  | 'splitter'
  | 'komet';

export interface ModDef {
  id: ModId;
  cat: WeaponCat;
  name: string;
  icon: string;
  color: number;
  /** Ein Satz: wie man ab jetzt spielt */
  pitch: string;
  /** Was genau passiert und wie man es bedient */
  desc: string;
  /** Kurzform für die HUD-Leiste */
  short: string;
}

export const MODS: ModDef[] = [
  // ------------------------------------------------------------ Nahkampf
  {
    id: 'wurf',
    cat: 'melee',
    name: 'Wurfklinge',
    icon: 'm-wurf',
    color: 0x6fd8ff,
    pitch: 'Du kämpfst aus der Ferne und fängst deine Waffe.',
    desc: 'LMB schleudert die Waffe zum Fadenkreuz, sie kehrt zurück und trifft auf beiden Wegen. Aufgeladen bleibt sie dort als Säge kreisen.',
    short: 'LMB werfen · halten: Säge',
  },
  {
    id: 'orbit',
    cat: 'melee',
    name: 'Klingentanz',
    icon: 'm-orbit',
    color: 0x9dffb0,
    pitch: 'Keine Hiebe mehr: Dein Körper ist die Waffe.',
    desc: 'Geisterklingen kreisen ständig um dich. LMB halten weitet den Kreis, loslassen schleudert sie weit hinaus.',
    short: 'Kreist von selbst · halten: weiten',
  },
  {
    id: 'echo',
    cat: 'melee',
    name: 'Schattenecho',
    icon: 'm-echo',
    color: 0xb48cff,
    pitch: 'Stell Fallen: Dein Schatten schlägt härter als du.',
    desc: 'Deine Hiebe treffen nur noch schwach. Eine Sekunde später wiederholt ein Schatten sie an derselben Stelle – mit voller Wucht.',
    short: 'Schatten schlägt 1 s später',
  },
  {
    id: 'sprint',
    cat: 'melee',
    name: 'Klingensprint',
    icon: 'm-sprint',
    color: 0xff5f8a,
    pitch: 'Nicht zuschlagen – hindurchschneiden.',
    desc: 'Shift zerschneidet alles auf deinem Weg und lädt fast sofort nach. Ein Kill macht ihn sofort wieder bereit. Normale Hiebe sind schwach.',
    short: 'Shift ist dein Schwert',
  },
  {
    id: 'siegel',
    cat: 'melee',
    name: 'Richtersiegel',
    icon: 'm-siegel',
    color: 0xffc44d,
    pitch: 'Erst zeichnen, dann alle auf einmal richten.',
    desc: 'Schnelle Hiebe tun kaum weh, hinterlassen aber Siegel (bis 5). Dein aufgeladener Angriff sprengt jedes Siegel auf dem Feld.',
    short: 'Klicken: Siegel · halten: richten',
  },
  {
    id: 'billard',
    cat: 'melee',
    name: 'Kanonenschlag',
    icon: 'm-billard',
    color: 0xff8a3a,
    pitch: 'Gegner sind deine Munition.',
    desc: 'Jeder Treffer schießt den Gegner als Kugel davon. Wen er rammt, der fliegt ebenfalls. Ziele auf die Reihen dahinter.',
    short: 'Gegner werden Kanonenkugeln',
  },
  {
    id: 'blutmond',
    cat: 'melee',
    name: 'Blutmond',
    icon: 'm-blutmond',
    color: 0xff3048,
    pitch: 'Jeder Hieb kostet Blut. Nur Töten heilt.',
    desc: 'Jeder Schlag entfesselt eine riesige Sichel, die alles durchschneidet, und kostet 2,5 % Leben. Jeder Sichel-Kill gibt 2 % zurück.',
    short: 'Blutsicheln · kostet Leben',
  },
  {
    id: 'konter',
    cat: 'melee',
    name: 'Konterklinge',
    icon: 'm-konter',
    color: 0xffe9a8,
    pitch: 'Warte. Wer zuerst ausholt, stirbt.',
    desc: 'Triffst du einen Gegner, während er ausholt: sechsfacher Schaden und Betäubung. Sonst sehr schwach. Hiebe schlagen Geschosse zurück.',
    short: 'Kontern · Geschosse parieren',
  },
  {
    id: 'gigant',
    cat: 'melee',
    name: 'Titanenklinge',
    icon: 'm-gigant',
    color: 0xffd86a,
    pitch: 'Langsam, riesig – alles fliegt.',
    desc: 'Deine Waffe wächst auf doppelte Größe: viel weiter, fast doppelter Schaden, enormer Rückstoß – aber deutlich träger. Jeder Treffer muss sitzen.',
    short: 'Riesenwaffe, schwerer Schwung',
  },
  {
    id: 'beben',
    cat: 'melee',
    name: 'Erdspalter',
    icon: 'm-beben',
    color: 0xd8904a,
    pitch: 'Du kämpfst mit dem Boden unter der Horde.',
    desc: 'Jeder Hieb treibt eine Felsspalte geradeaus, die Gegner in die Luft wirft. Aufgeladen: drei Spalten im Fächer. Der Hieb selbst ist schwach.',
    short: 'Hiebe spalten den Boden',
  },
  {
    id: 'phantom',
    cat: 'melee',
    name: 'Phantomheer',
    icon: 'm-phantom',
    color: 0x86b4ff,
    pitch: 'Deine Opfer kämpfen für dich.',
    desc: 'Jeder Kill erweckt einen Geisterkrieger (bis 5, 12 s), der eigenständig jagt. Dein aufgeladener Angriff ruft sofort einen herbei.',
    short: 'Kills erwecken Geister',
  },
  {
    id: 'brand',
    cat: 'melee',
    name: 'Brandspur',
    icon: 'm-brand',
    color: 0xff6a2a,
    pitch: 'Nicht stehen bleiben – zieh Kreise aus Feuer.',
    desc: 'Du hinterlässt beim Laufen brennenden Boden. Dein aufgeladener Angriff lässt die ganze Spur explodieren. Hiebe sind schwach.',
    short: 'Laufen legt Feuer',
  },
  // ------------------------------------------------------------ Fernkampf
  {
    id: 'warp',
    cat: 'ranged',
    name: 'Sprungschuss',
    icon: 'm-warp',
    color: 0x7fe8ff,
    pitch: 'Du bist dort, wo dein Schuss einschlägt.',
    desc: 'Dein Schuss reißt dich zum Einschlag, dort entlädt sich eine Druckwelle. Dauerfeuer: Du springst beim Loslassen.',
    short: 'Schuss teleportiert dich',
  },
  {
    id: 'rueckruf',
    cat: 'ranged',
    name: 'Rückruf',
    icon: 'm-rueckruf',
    color: 0x66ffd0,
    pitch: 'Verteilen, umlaufen, zurückreißen.',
    desc: 'Geschosse bleiben als Splitter liegen. Kurz RMB antippen ruft alle zu dir zurück – durch jeden Gegner dazwischen.',
    short: 'RMB antippen: Splitter zurück',
  },
  {
    id: 'wache',
    cat: 'ranged',
    name: 'Wachposten',
    icon: 'm-wache',
    color: 0xffd27a,
    pitch: 'Du schießt nicht mehr – du baust eine Front.',
    desc: 'Statt zu schießen stellst du deine Waffe am Fadenkreuz auf. Sie feuert selbst. Bis zu drei gleichzeitig.',
    short: 'RMB stellt Geschütze auf',
  },
  {
    id: 'strahl',
    cat: 'ranged',
    name: 'Dauerstrahl',
    icon: 'm-strahl',
    color: 0xfff08a,
    pitch: 'Halten, führen, nicht abreißen lassen.',
    desc: 'RMB halten entfesselt einen Strahl, den du mit der Maus führst. Je länger er trifft, desto verheerender brennt er.',
    short: 'RMB halten: Strahl führen',
  },
  {
    id: 'regen',
    cat: 'ranged',
    name: 'Sternenregen',
    icon: 'm-regen',
    color: 0x8aa8ff,
    pitch: 'Ziel dorthin, wo sie gleich sein werden.',
    desc: 'RMB markiert einen Kreis am Boden. Loslassen lässt kurz darauf einen Geschosshagel vom Himmel fallen – über jede Deckung.',
    short: 'RMB: Hagel auf den Zielkreis',
  },
  {
    id: 'harpune',
    cat: 'ranged',
    name: 'Kettenharpune',
    icon: 'm-harpune',
    color: 0xc8d4e0,
    pitch: 'Komm her! Heranreißen, dann zerlegen.',
    desc: 'Treffer reißen Gegner vor deine Füße, dein nächster Hieb ist kritisch. Große Brocken ziehen stattdessen dich heran.',
    short: 'Treffer reißen heran',
  },
  {
    id: 'loch',
    cat: 'ranged',
    name: 'Singularität',
    icon: 'm-loch',
    color: 0xc060ff,
    pitch: 'Sammle die Horde auf einen Punkt.',
    desc: 'Ein Einschlag öffnet ein schwarzes Loch, das alles ansaugt und dann implodiert. Alle 3 Sekunden.',
    short: 'Einschlag saugt an',
  },
  {
    id: 'fessel',
    cat: 'ranged',
    name: 'Seelenfessel',
    icon: 'm-fessel',
    color: 0xff7ad0,
    pitch: 'Triff einen, verletze alle.',
    desc: 'Getroffene werden aneinander gekettet (bis 10). Jeder Schaden an einem trifft 65 % auf alle anderen – auch dein Schwert.',
    short: 'Schaden springt auf Gefesselte',
  },
  {
    id: 'mine',
    cat: 'ranged',
    name: 'Sprengfallen',
    icon: 'm-mine',
    color: 0xff5a3a,
    pitch: 'Bereite das Schlachtfeld vor.',
    desc: 'Statt zu schießen wirfst du Minen (bis 10), die bei Annäherung explodieren. Kurz RMB antippen zündet alle.',
    short: 'RMB legt Minen · antippen: zünden',
  },
  {
    id: 'schild',
    cat: 'ranged',
    name: 'Sternenschild',
    icon: 'm-schild',
    color: 0x9fdcff,
    pitch: 'Sammle deine Schüsse um dich, dann entfessle sie.',
    desc: 'Geschosse kreisen als Schild um dich und zerfetzen, was zu nah kommt. Kurz RMB antippen feuert alle auf nahe Gegner.',
    short: 'Kreisende Schüsse · antippen: los',
  },
  {
    id: 'splitter',
    cat: 'ranged',
    name: 'Splitterschuss',
    icon: 'm-splitter',
    color: 0xb8ff6a,
    pitch: 'Ein Treffer wird zu fünf.',
    desc: 'Jeder Treffer zerbirst in fünf Splitter, die weitere Gegner treffen. Am besten mitten in dichten Pulks.',
    short: 'Treffer zersplittern',
  },
  {
    id: 'komet',
    cat: 'ranged',
    name: 'Komet',
    icon: 'm-komet',
    color: 0xffb040,
    pitch: 'Ein Schuss. Alles weg.',
    desc: 'Du lädst länger und entlässt einen riesigen Kometen, der langsam durch die Horde pflügt und am Ende gewaltig explodiert.',
    short: 'Halten: riesiger Komet',
  },
];

export function modById(id: ModId): ModDef {
  return MODS.find((m) => m.id === id)!;
}

/** Paare, die sich widersprechen und nicht auf dieselbe Waffe passen. */
const CONFLICTS: [ModId, ModId][] = [
  ['wurf', 'orbit'],
  ['wurf', 'echo'],
  ['wurf', 'blutmond'],
  ['wurf', 'konter'],
  ['orbit', 'echo'],
  ['orbit', 'blutmond'],
  ['orbit', 'konter'],
  ['echo', 'konter'],
  ['echo', 'siegel'],
  ['siegel', 'konter'],
  ['wache', 'warp'],
  ['wache', 'rueckruf'],
  ['wache', 'strahl'],
  ['wache', 'regen'],
  ['strahl', 'warp'],
  ['strahl', 'rueckruf'],
  ['strahl', 'regen'],
  ['regen', 'warp'],
  ['gigant', 'orbit'],
  ['beben', 'wurf'],
  ['beben', 'orbit'],
  ['mine', 'wache'],
  ['mine', 'strahl'],
  ['mine', 'regen'],
  ['mine', 'warp'],
  ['mine', 'rueckruf'],
  ['mine', 'schild'],
  ['mine', 'komet'],
  ['schild', 'wache'],
  ['schild', 'strahl'],
  ['schild', 'regen'],
  ['schild', 'komet'],
  ['schild', 'rueckruf'],
  ['schild', 'warp'],
  ['komet', 'wache'],
  ['komet', 'strahl'],
  ['komet', 'regen'],
  ['komet', 'rueckruf'],
  ['komet', 'warp'],
  ['splitter', 'strahl'],
];

export function conflicts(a: ModId, b: ModId): boolean {
  return CONFLICTS.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** Welche Waffe welche Mutationen trägt. */
export class ForgeState {
  private map = new Map<string, ModId[]>();
  /** ändert sich bei jeder Mutation (für die HUD-Signatur) */
  version = 0;

  has(weaponId: string, id: ModId): boolean {
    return this.map.get(weaponId)?.includes(id) ?? false;
  }

  list(weaponId: string): ModId[] {
    return this.map.get(weaponId) ?? [];
  }

  /** Stand zu Rundenbeginn (aus der Schmiede). */
  load(entries: [string, ModId[]][]): void {
    this.map = new Map(entries.filter(([, list]) => list.length).map(([id, list]) => [id, [...list]]));
    this.version++;
  }

  add(weaponId: string, id: ModId): void {
    if (this.has(weaponId, id)) return;
    // widersprechende Mutationen werden überschrieben (nur über die Konsole möglich)
    const next = this.list(weaponId).filter((m) => !conflicts(m, id));
    next.push(id);
    this.map.set(weaponId, next);
    this.version++;
  }

  reset(weaponId: string): void {
    if (this.map.delete(weaponId)) this.version++;
  }

}

// ------------------------------------------------------------ Skizzen
// Kleine Draufsicht je Mutation: weiß = du, rot = Gegner, farbig = was passiert.
const you = (x: number, y: number, extra = '') => `<circle cx="${x}" cy="${y}" r="7" fill="#eef4fa">${extra}</circle>`;
const foe = (x: number, y: number, extra = '') => `<circle cx="${x}" cy="${y}" r="6" fill="#d9475c">${extra}</circle>`;
const an = (attr: string, values: string, keyTimes: string, dur = 2.4) =>
  `<animate attributeName="${attr}" values="${values}" keyTimes="${keyTimes}" dur="${dur}s" repeatCount="indefinite"/>`;
const blade = (extra: string) => `<path d="M-11 0 L0 -3.5 L11 0 L0 3.5 Z" fill="currentColor">${extra}</path>`;
const spin = (dur: number) => `<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="${dur}s" repeatCount="indefinite" additive="sum"/>`;
const stroke = (d: string, extra: string, w = 2.5) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round">${extra}</path>`;

const DIAGRAMS: Record<ModId, string> = {
  wurf:
    you(34, 48) +
    foe(100, 36) +
    foe(132, 62) +
    stroke('M40 46 Q115 4 180 40 Q115 92 40 52', '', 1) +
    `<g>${blade(spin(0.35))}<animateMotion path="M40 46 Q115 4 180 40 Q115 92 40 52" dur="2.4s" repeatCount="indefinite"/></g>`,
  orbit:
    foe(168, 30, an('cx', '190;132;190', '0;0.5;1')) +
    foe(46, 68, an('cx', '26;84;26', '0;0.5;1')) +
    you(110, 48) +
    `<g transform="translate(110 48)"><g>${spin(1.4)}<g transform="translate(28 0) rotate(90)">${blade('')}</g><g transform="rotate(120) translate(28 0) rotate(90)">${blade('')}</g><g transform="rotate(240) translate(28 0) rotate(90)">${blade('')}</g></g></g>`,
  echo:
    you(70, 48, an('cx', '70;70;168;168', '0;0.25;0.6;1')) +
    stroke('M80 26 Q112 48 80 70', an('opacity', '0;1;0.2;0.2;1;0;0', '0;0.08;0.18;0.55;0.62;0.8;1'), 3) +
    `<circle cx="70" cy="48" r="7" fill="currentColor">${an('opacity', '0;0;0.7;0.7;0', '0;0.2;0.3;0.7;0.82')}</circle>` +
    foe(176, 48, an('cx', '176;176;100;100;128', '0;0.2;0.6;0.66;0.85')),
  sprint:
    foe(80, 48, an('opacity', '1;1;0.15;0.15;1', '0;0.3;0.34;0.85;1')) +
    foe(116, 48, an('opacity', '1;1;0.15;0.15;1', '0;0.38;0.42;0.85;1')) +
    foe(152, 48, an('opacity', '1;1;0.15;0.15;1', '0;0.46;0.5;0.85;1')) +
    stroke('M32 48 L190 48', `${an('stroke-dashoffset', '160;160;0;0;160', '0;0.22;0.55;0.8;1')}`, 4).replace('fill="none"', 'fill="none" stroke-dasharray="160"') +
    you(32, 48, an('cx', '32;32;190;190;32', '0;0.22;0.55;0.92;1')),
  siegel:
    you(34, 48) +
    [
      [110, 24],
      [150, 52],
      [104, 70],
    ]
      .map(
        ([x, y], i) =>
          foe(x, y) +
          `<path d="M${x} ${y - 17} l5 5 l-5 5 l-5 -5 Z" fill="currentColor">${an('opacity', '0;0;1;1;0;0', `0;${0.12 + i * 0.14};${0.14 + i * 0.14};0.66;0.68;1`)}</path>` +
          `<circle cx="${x}" cy="${y}" r="4" fill="none" stroke="currentColor" stroke-width="3">${an('r', '4;4;22', '0;0.66;1')}${an('opacity', '0;0;1;0', '0;0.65;0.68;1')}</circle>`,
      )
      .join(''),
  billard:
    you(30, 48) +
    foe(76, 48, an('cx', '76;76;128;132;76', '0;0.2;0.42;0.85;1')) +
    foe(136, 48, `${an('cx', '136;136;178;182;136', '0;0.42;0.65;0.85;1')}${an('cy', '48;48;24;22;48', '0;0.42;0.65;0.85;1')}`) +
    foe(150, 66, `${an('cx', '150;150;192;192;150', '0;0.45;0.68;0.85;1')}${an('cy', '66;66;80;80;66', '0;0.45;0.68;0.85;1')}`) +
    stroke('M40 30 Q66 48 40 66', an('opacity', '0;0;1;0;0', '0;0.14;0.2;0.32;1'), 3),
  blutmond:
    you(30, 48) +
    foe(96, 36, an('opacity', '1;1;0.1;0.1;1', '0;0.34;0.4;0.85;1')) +
    foe(132, 62, an('opacity', '1;1;0.1;0.1;1', '0;0.48;0.54;0.85;1')) +
    `<g>${an('opacity', '0;1;1;0', '0;0.1;0.75;0.85')}<animateTransform attributeName="transform" type="translate" values="0 0;150 0;150 0" keyTimes="0;0.8;1" dur="2.4s" repeatCount="indefinite"/>${stroke('M42 16 Q76 48 42 80', '', 6)}</g>`,
  konter:
    you(70, 48) +
    foe(108, 48, an('r', '6;6;9;9;6;6', '0;0.2;0.45;0.55;0.6;1')) +
    `<text x="108" y="28" text-anchor="middle" font-size="18" font-weight="900" fill="currentColor">!${an('opacity', '0;0;1;1;0;0', '0;0.22;0.26;0.54;0.56;1')}</text>` +
    stroke('M82 24 Q122 48 82 72', an('opacity', '0;0;1;0;0', '0;0.48;0.55;0.75;1'), 5) +
    `<circle cx="108" cy="48" r="6" fill="none" stroke="currentColor" stroke-width="3">${an('r', '6;6;34', '0;0.55;0.85')}${an('opacity', '0;0;1;0;0', '0;0.54;0.58;0.85;1')}</circle>`,
  warp:
    foe(150, 30) +
    foe(174, 58) +
    foe(146, 68) +
    `<circle r="3.5" fill="currentColor">${an('cx', '40;156;156', '0;0.35;1')}${an('cy', '48;50;50', '0;0.35;1')}${an('opacity', '1;1;0;0', '0;0.34;0.36;1')}</circle>` +
    you(34, 48, `${an('cx', '34;34;156;156', '0;0.36;0.37;1')}`) +
    `<circle cx="156" cy="50" r="6" fill="none" stroke="currentColor" stroke-width="3">${an('r', '6;6;36;36', '0;0.36;0.6;1')}${an('opacity', '0;1;0;0', '0;0.37;0.62;1')}</circle>`,
  rueckruf:
    you(36, 48, an('cy', '48;48;78;78;48', '0;0.3;0.5;0.85;1')) +
    foe(110, 58) +
    foe(100, 40) +
    [
      [176, 18],
      [188, 44],
      [170, 70],
    ]
      .map(
        ([x, y]) =>
          `<path d="M-6 0 L0 -3 L6 0 L0 3 Z" fill="currentColor"><animateMotion path="M36 48 L${x} ${y} L${x} ${y} L36 78" keyPoints="0;0.5;0.5;1;1" keyTimes="0;0.25;0.6;0.8;1" calcMode="linear" dur="2.4s" repeatCount="indefinite"/></path>`,
      )
      .join(''),
  wache:
    you(30, 62) +
    foe(186, 22) +
    foe(190, 72) +
    [
      [84, 26],
      [104, 70],
    ]
      .map(
        ([x, y], i) =>
          `<rect x="${x - 6}" y="${y - 6}" width="12" height="12" rx="2" fill="currentColor"/>` +
          `<circle r="3" fill="currentColor">${an('cx', `${x};${i ? 190 : 186}`, '0;1', 0.8)}${an('cy', `${y};${i ? 72 : 22}`, '0;1', 0.8)}</circle>`,
      )
      .join(''),
  strahl:
    you(32, 48) +
    foe(150, 24) +
    foe(164, 50) +
    foe(150, 74) +
    `<line x1="40" y1="48" x2="180" y2="20" stroke="currentColor" stroke-linecap="round">${an('y2', '14;82;14', '0;0.5;1')}${an('stroke-width', '2;8;2', '0;0.5;1')}</line>`,
  regen:
    you(30, 48) +
    foe(140, 42) +
    foe(160, 56) +
    foe(136, 62) +
    `<circle cx="148" cy="52" r="30" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-dasharray="4 4">${an('opacity', '0;1;1;0', '0;0.15;0.75;0.9')}</circle>` +
    [126, 142, 158, 170, 150]
      .map(
        (x, i) =>
          `<line x1="${x}" x2="${x - 5}" stroke="currentColor" stroke-width="3" stroke-linecap="round">${an('y1', `-20;-20;${36 + i * 8};${36 + i * 8}`, `0;${0.34 + i * 0.05};${0.48 + i * 0.05};1`)}${an('y2', `-6;-6;${50 + i * 8};${50 + i * 8}`, `0;${0.34 + i * 0.05};${0.48 + i * 0.05};1`)}${an('opacity', '0;0;1;0;0', `0;${0.34 + i * 0.05};${0.46 + i * 0.05};${0.6 + i * 0.05};1`)}</line>`,
      )
      .join(''),
  harpune:
    you(36, 48) +
    `<line x1="44" y1="48" y2="48" stroke="currentColor" stroke-width="2.5" stroke-dasharray="6 3">${an('x2', '44;170;60;60;44', '0;0.3;0.55;0.8;1')}</line>` +
    foe(170, 48, an('cx', '170;170;60;60;170', '0;0.3;0.55;0.9;1')) +
    stroke('M50 28 Q76 48 50 68', an('opacity', '0;0;1;0;0', '0;0.58;0.66;0.8;1'), 4),
  loch:
    you(28, 48) +
    foe(108, 16, `${an('cx', '108;146;146;108', '0;0.65;0.9;1')}${an('cy', '16;48;48;16', '0;0.65;0.9;1')}`) +
    foe(194, 30, `${an('cx', '194;152;152;194', '0;0.65;0.9;1')}${an('cy', '30;48;48;30', '0;0.65;0.9;1')}`) +
    foe(130, 84, `${an('cx', '130;148;148;130', '0;0.65;0.9;1')}${an('cy', '84;52;52;84', '0;0.65;0.9;1')}`) +
    `<circle cx="148" cy="48" r="10" fill="#050208" stroke="currentColor" stroke-width="3">${an('r', '3;13;13;34;3', '0;0.2;0.66;0.76;1')}</circle>` +
    `<circle cx="148" cy="48" r="22" fill="none" stroke="currentColor" stroke-dasharray="10 8">${spin(2).replace('rotate" from="0" to="360"', 'rotate" from="0 148 48" to="-360 148 48"')}</circle>`,
  fessel:
    you(28, 48) +
    `<path d="M108 24 L164 40 L126 72 Z" fill="none" stroke="currentColor" stroke-width="2.5">${an('opacity', '0.45;0.45;1;0.45', '0;0.4;0.46;0.8')}</path>` +
    foe(108, 24, an('r', '6;6;10;6', '0;0.4;0.46;0.7')) +
    foe(164, 40, an('r', '6;6;10;6', '0;0.44;0.5;0.74')) +
    foe(126, 72, an('r', '6;6;10;6', '0;0.44;0.5;0.74')) +
    `<circle r="4" fill="currentColor">${an('cx', '36;108;108', '0;0.4;1')}${an('cy', '48;24;24', '0;0.4;1')}${an('opacity', '1;1;0;0', '0;0.39;0.41;1')}</circle>`,
  gigant:
    you(52, 48) +
    foe(118, 26, an('cx', '118;118;196;196;118', '0;0.45;0.62;0.9;1')) +
    foe(126, 68, an('cx', '126;126;204;204;126', '0;0.48;0.65;0.9;1')) +
    `<g transform="translate(52 48)"><g><animateTransform attributeName="transform" type="rotate" values="-95;-125;100;100;-95" keyTimes="0;0.35;0.55;0.85;1" dur="2.4s" repeatCount="indefinite"/><path d="M8 -9 L86 -5 L102 0 L86 5 L8 9 Z" fill="currentColor"/></g></g>`,
  beben:
    you(28, 48) +
    [0, 1, 2, 3, 4]
      .map((i) => `<path d="M${62 + i * 28} 62 l9 -26 l9 26 Z" fill="currentColor">${an('opacity', '0;0;1;0;0', `0;${0.18 + i * 0.07};${0.22 + i * 0.07};${0.5 + i * 0.07};1`)}</path>`)
      .join('') +
    foe(110, 30, an('cy', '48;48;16;48;48', '0;0.3;0.45;0.62;1')) +
    foe(168, 30, an('cy', '48;48;16;48;48', '0;0.45;0.6;0.77;1')),
  phantom:
    you(32, 48) +
    foe(112, 40, an('opacity', '1;1;0.1;0.1;1', '0;0.22;0.28;0.9;1')) +
    foe(178, 56, an('opacity', '1;1;0.1;0.1;1', '0;0.72;0.78;0.9;1')) +
    `<g>${an('opacity', '0;0;0.95;0.95;0', '0;0.28;0.38;0.86;1')}<circle r="7" fill="currentColor">${an('cx', '112;112;164;164', '0;0.4;0.68;1')}${an('cy', '40;40;56;56', '0;0.4;0.68;1')}</circle></g>`,
  brand:
    stroke('M40 48 C40 8 180 8 180 48 C180 88 40 88 40 48', `${an('stroke-dashoffset', '420;0;0', '0;0.8;1')}`, 7).replace('fill="none"', 'fill="none" stroke-dasharray="420" opacity="0.75"') +
    foe(98, 40) +
    foe(122, 56) +
    `<circle r="7" fill="#eef4fa"><animateMotion path="M40 48 C40 8 180 8 180 48 C180 88 40 88 40 48" keyPoints="0;1;1" keyTimes="0;0.8;1" calcMode="linear" dur="2.4s" repeatCount="indefinite"/></circle>`,
  mine:
    you(30, 48) +
    [
      [96, 30],
      [116, 66],
      [142, 40],
    ]
      .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="4" fill="currentColor">${an('r', `0;0;4;4;22;0`, `0;${0.08 + i * 0.1};${0.12 + i * 0.1};0.66;0.76;1`)}${an('opacity', '1;1;1;1;0.3;0', '0;0.3;0.5;0.66;0.76;1')}</circle>`)
      .join('') +
    foe(194, 46, an('cx', '196;196;120;120;196', '0;0.3;0.68;0.9;1')),
  schild:
    foe(172, 26) +
    foe(182, 70) +
    you(70, 48) +
    `<g transform="translate(70 48)"><g>${spin(1.6)}<g>${an('opacity', '1;1;0;0;1', '0;0.6;0.64;0.95;1')}<circle cx="26" r="3.5" fill="currentColor"/><circle cx="-26" r="3.5" fill="currentColor"/><circle cy="26" r="3.5" fill="currentColor"/><circle cy="-26" r="3.5" fill="currentColor"/></g></g></g>` +
    `<circle r="4" fill="currentColor">${an('cx', '70;70;172;172', '0;0.62;0.82;1')}${an('cy', '48;48;26;26', '0;0.62;0.82;1')}${an('opacity', '0;0;1;0;0', '0;0.61;0.64;0.84;1')}</circle>` +
    `<circle r="4" fill="currentColor">${an('cx', '70;70;182;182', '0;0.62;0.82;1')}${an('cy', '48;48;70;70', '0;0.62;0.82;1')}${an('opacity', '0;0;1;0;0', '0;0.61;0.64;0.84;1')}</circle>`,
  splitter:
    you(28, 48) +
    `<circle r="4" fill="currentColor">${an('cx', '36;108;108', '0;0.35;1')}${an('cy', '48;48;48', '0;0.35;1')}${an('opacity', '1;1;0;0', '0;0.34;0.36;1')}</circle>` +
    foe(112, 48) +
    [
      [176, 14],
      [190, 46],
      [168, 82],
      [118, 8],
      [128, 88],
    ]
      .map(([x, y]) => `<circle r="3" fill="currentColor">${an('cx', `112;112;${x};${x}`, '0;0.36;0.62;1')}${an('cy', `48;48;${y};${y}`, '0;0.36;0.62;1')}${an('opacity', '0;0;1;0;0', '0;0.36;0.4;0.7;1')}</circle>`)
      .join('') +
    foe(176, 14) +
    foe(190, 46) +
    foe(168, 82),
  komet:
    you(26, 48) +
    foe(90, 40, an('opacity', '1;1;0.1;0.1;1', '0;0.36;0.42;0.95;1')) +
    foe(118, 58, an('opacity', '1;1;0.1;0.1;1', '0;0.48;0.54;0.95;1')) +
    foe(148, 44, an('opacity', '1;1;0.1;0.1;1', '0;0.6;0.66;0.95;1')) +
    `<circle fill="currentColor">${an('r', '3;13;13;34;0', '0;0.2;0.76;0.86;1')}${an('cx', '36;36;176;176;176', '0;0.2;0.76;0.86;1')}<set attributeName="cy" to="48"/>${an('opacity', '1;1;1;0.3;0', '0;0.2;0.76;0.86;1')}</circle>`,
};

export function modDiagram(id: ModId): string {
  return `<svg class="mod-diagram" viewBox="0 0 220 96" aria-hidden="true">${DIAGRAMS[id]}</svg>`;
}
