import { sandbox } from './sandbox';
import { getDifficulty } from './difficulty';
import type { Enemy } from './enemies';
import type { Game } from './game';
import type { LandmarkKind } from './landmarks';
import { material, type Cost, type MatId, type Meta } from './meta';
import { relicIcon } from './relicIcons';
import { RELICS, relicById, type RelicId } from './relics';

/**
 * Die Chronik: dauerhafte Erfolge (Taten), Entdeckungen (Relikte & Orte),
 * Statistiken und freischaltbare Belohnungen. Eigener localStorage-Schlüssel.
 */

export type AchChapter = 'kampf' | 'entdeckung' | 'sammlung' | 'legenden';
export type BlessingId = 'wuerfel' | 'jaeger' | 'wegfinder' | 'weitblick';

export interface BlessingDef {
  id: BlessingId;
  name: string;
  icon: string;
  desc: string;
}

export const BLESSINGS: Record<BlessingId, BlessingDef> = {
  wuerfel: { id: 'wuerfel', name: 'Schicksalswürfel', icon: 'chr-reroll', desc: '+1 Neu-Würfeln (Taste R) bei jeder Relikt-Auswahl.' },
  jaeger: { id: 'jaeger', name: 'Schatzjäger', icon: 'chr-sparkle', desc: '+14 % höheres Glück auf seltene & legendäre Relikte.' },
  wegfinder: { id: 'wegfinder', name: 'Wegfinder', icon: 'r-sturmkompass', desc: '+1 zusätzlicher Ort erscheint in jeder Welle auf der Karte.' },
  weitblick: { id: 'weitblick', name: 'Chronik-Weitblick', icon: 'r-leerenkrone', desc: '4 statt 3 Reliktkarten bei jeder Auswahl.' },
};

export interface ChronicleStats {
  kills: number;
  bosses: number;
  runs: number;
  bestWave: number;
  bestCombo: number;
  perfectDodges: number;
  chests: number;
  landmarks: number;
  supers: number;
  relicsCollected: number;
  altars: number;
  obelisks: number;
  curses: number;
  springs: number;
  forges: number;
  noHitWaves: number;
  maxResonance: number;
  maxRelicsInRun: number;
  maxWeaponsInRun: number;
  bestWaveWolfram: number;
  bestWaveAtomic: number;
  lowHpSpring: number;
  stars: number;
  bells: number;
}

export interface ChronicleData {
  v: 1;
  stats: ChronicleStats;
  discovered: Partial<Record<RelicId, number>>;
  visitedLandmarks: Partial<Record<LandmarkKind, number>>;
  unlockedAch: string[];
  claimedAch: string[];
}

export interface AchievementDef {
  id: string;
  chapter: AchChapter;
  name: string;
  desc: string;
  icon: string;
  /** Belohnung: schaltet ein Relikt frei, gewährt einen Segen oder liefert Schmiedematerial */
  rewardRelic?: RelicId;
  rewardBlessing?: BlessingId;
  rewardMats?: Cost;
  progress: (d: ChronicleData) => { cur: number; target: number };
}

export const CHAPTER_LABEL: Record<AchChapter, string> = {
  kampf: 'Feuertaufe',
  entdeckung: 'Entdecker',
  sammlung: 'Sammler',
  legenden: 'Legenden',
};

const discCount = (d: ChronicleData) => Object.keys(d.discovered).length;

export const ACHIEVEMENTS: AchievementDef[] = [
  // ---- Kapitel I: Feuertaufe
  {
    id: 'ach-kills50',
    chapter: 'kampf',
    name: 'Erstes Blut',
    desc: 'Besiege 50 Gegner über alle Runden hinweg.',
    icon: 'chr-swords',
    rewardMats: { stahl: 30, glas: 6 },
    progress: (d) => ({ cur: d.stats.kills, target: 50 }),
  },
  {
    id: 'ach-kills300',
    chapter: 'kampf',
    name: 'Hordenbrecher',
    desc: 'Besiege 300 Gegner insgesamt.',
    icon: 'r-sturmkompass',
    rewardRelic: 'sturmkompass',
    progress: (d) => ({ cur: d.stats.kills, target: 300 }),
  },
  {
    id: 'ach-combo60',
    chapter: 'kampf',
    name: 'Klingensturm',
    desc: 'Erreiche eine 60er Trefferkombo in einer Runde.',
    icon: 'r-himmelszepter',
    rewardRelic: 'himmelszepter',
    progress: (d) => ({ cur: d.stats.bestCombo, target: 60 }),
  },
  {
    id: 'ach-dodge5',
    chapter: 'kampf',
    name: 'Todesverächter',
    desc: 'Schaffe 5 perfekte Ausweichmanöver insgesamt.',
    icon: 'r-glueckswuerfel',
    rewardRelic: 'glueckswuerfel',
    progress: (d) => ({ cur: d.stats.perfectDodges, target: 5 }),
  },
  {
    id: 'ach-nohit',
    chapter: 'kampf',
    name: 'Unantastbar',
    desc: 'Überstehe eine komplette Welle (ab Welle 2) ohne Schaden.',
    icon: 'r-kristallspiegel',
    rewardRelic: 'kristallspiegel',
    progress: (d) => ({ cur: d.stats.noHitWaves, target: 1 }),
  },
  {
    id: 'ach-boss1',
    chapter: 'kampf',
    name: 'Bossjäger',
    desc: 'Besiege deinen ersten Boss.',
    icon: 'r-phoenixfeder',
    rewardRelic: 'phoenixfeder',
    progress: (d) => ({ cur: d.stats.bosses, target: 1 }),
  },

  // ---- Kapitel II: Entdecker
  {
    id: 'ach-chests3',
    chapter: 'entdeckung',
    name: 'Schatzsucher',
    desc: 'Öffne 3 uralte Relikttruhen auf der Karte.',
    icon: 'lm-truhe',
    rewardBlessing: 'wuerfel',
    progress: (d) => ({ cur: d.stats.chests, target: 3 }),
  },
  {
    id: 'ach-altar',
    chapter: 'entdeckung',
    name: 'Blutpakt',
    desc: 'Schließe einen Pakt am Altar des Blutes.',
    icon: 'r-herzschlag',
    rewardRelic: 'herzschlag',
    progress: (d) => ({ cur: d.stats.altars, target: 1 }),
  },
  {
    id: 'ach-obelisk',
    chapter: 'entdeckung',
    name: 'Standhaft',
    desc: 'Erobere einen Obelisken der Prüfung.',
    icon: 'r-winterkrone',
    rewardRelic: 'winterkrone',
    progress: (d) => ({ cur: d.stats.obelisks, target: 1 }),
  },
  {
    id: 'ach-fluch',
    chapter: 'entdeckung',
    name: 'Herausforderer',
    desc: 'Bestehe die Prüfung eines Steins der Herausforderung.',
    icon: 'r-blutmondkrone',
    rewardRelic: 'blutmondkrone',
    progress: (d) => ({ cur: d.stats.curses, target: 1 }),
  },
  {
    id: 'ach-lm10',
    chapter: 'entdeckung',
    name: 'Pilger der Dämmerung',
    desc: 'Nutze 10 Orte auf der Karte insgesamt.',
    icon: 'lm-obelisk',
    rewardBlessing: 'wegfinder',
    progress: (d) => ({ cur: d.stats.landmarks, target: 10 }),
  },
  {
    id: 'ach-spring',
    chapter: 'entdeckung',
    name: 'Quellensucher',
    desc: 'Trinke aus einer Quelle der Morgenröte bei unter 50 % Leben.',
    icon: 'lm-quelle',
    rewardMats: { stahl: 45, frost: 12, mond: 8 },
    progress: (d) => ({ cur: d.stats.lowHpSpring, target: 1 }),
  },

  {
    id: 'ach-stern',
    chapter: 'entdeckung',
    name: 'Sternenfänger',
    desc: 'Berge 3 gefallene Sterne, bevor sie verglühen.',
    icon: 'lm-stern',
    rewardMats: { stahl: 80, kern: 1, sturm: 10 },
    progress: (d) => ({ cur: d.stats.stars, target: 3 }),
  },
  {
    id: 'ach-glocke',
    chapter: 'entdeckung',
    name: 'Eidtreu',
    desc: 'Halte den Schwur der Glocke: 25 Sekunden ohne Treffer.',
    icon: 'lm-glocke',
    rewardMats: { stahl: 60, glas: 15, blut: 6 },
    progress: (d) => ({ cur: d.stats.bells, target: 1 }),
  },

  // ---- Kapitel III: Sammler
  {
    id: 'ach-relic1',
    chapter: 'sammlung',
    name: 'Erster Fund',
    desc: 'Sammle dein erstes Relikt in einer Runde.',
    icon: 'chr-relic',
    rewardMats: { stahl: 25, glut: 5 },
    progress: (d) => ({ cur: d.stats.relicsCollected, target: 1 }),
  },
  {
    id: 'ach-res2',
    chapter: 'sammlung',
    name: 'Resonanz',
    desc: 'Erwecke eine 2er-Aspekt-Resonanz in einer Runde.',
    icon: 'r-sonnenkrone',
    rewardRelic: 'sonnenkrone',
    progress: (d) => ({ cur: d.stats.maxResonance >= 2 ? 1 : 0, target: 1 }),
  },
  {
    id: 'ach-res4',
    chapter: 'sammlung',
    name: 'Vollendung',
    desc: 'Erwecke eine mächtige 4er-Aspekt-Resonanz in einer Runde.',
    icon: 'r-leerenkrone',
    rewardRelic: 'leerenkrone',
    progress: (d) => ({ cur: d.stats.maxResonance >= 4 ? 1 : 0, target: 1 }),
  },
  {
    id: 'ach-carry6',
    chapter: 'sammlung',
    name: 'Reliktträger',
    desc: 'Trage 6 verschiedene Relikte gleichzeitig in einer Runde.',
    icon: 'chr-sparkle',
    rewardBlessing: 'jaeger',
    progress: (d) => ({ cur: d.stats.maxRelicsInRun, target: 6 }),
  },
  {
    id: 'ach-disc12',
    chapter: 'sammlung',
    name: 'Archivar',
    desc: 'Entdecke 12 verschiedene Relikte in der Chronik.',
    icon: 'chr-book',
    rewardMats: { stahl: 80, glas: 20, kern: 2 },
    progress: (d) => ({ cur: discCount(d), target: 12 }),
  },
  {
    id: 'ach-disc22',
    chapter: 'sammlung',
    name: 'Hüter der Relikte',
    desc: 'Entdecke 22 verschiedene Relikte in der Chronik.',
    icon: 'chr-laurel',
    rewardBlessing: 'weitblick',
    progress: (d) => ({ cur: discCount(d), target: 22 }),
  },

  // ---- Kapitel IV: Legenden
  {
    id: 'ach-wave5',
    chapter: 'legenden',
    name: 'Welle der Ausdauer',
    desc: 'Erreiche Welle 5 in einer Runde.',
    icon: 'chr-check',
    rewardMats: { stahl: 40, glas: 10, eisen: 6 },
    progress: (d) => ({ cur: d.stats.bestWave, target: 5 }),
  },
  {
    id: 'ach-wave10',
    chapter: 'legenden',
    name: 'Nachtwache',
    desc: 'Erreiche Welle 10 in einer Runde.',
    icon: 'chr-trophy',
    rewardMats: { stahl: 90, glas: 22, kern: 2 },
    progress: (d) => ({ cur: d.stats.bestWave, target: 10 }),
  },
  {
    id: 'ach-wolfram5',
    chapter: 'legenden',
    name: 'Wolfram-Herz',
    desc: 'Erreiche Welle 5 auf Schwierigkeit Wolfram oder höher.',
    icon: 'chr-skull',
    rewardMats: { stahl: 100, glut: 12, sturm: 12, blut: 8 },
    progress: (d) => ({ cur: d.stats.bestWaveWolfram, target: 5 }),
  },
  {
    id: 'ach-atomic3',
    chapter: 'legenden',
    name: 'Atomarer Überlebender',
    desc: 'Erreiche Welle 3 auf Atomic Bomb.',
    icon: 'asp-glut',
    rewardMats: { stahl: 120, glas: 30, kern: 3 },
    progress: (d) => ({ cur: d.stats.bestWaveAtomic, target: 3 }),
  },
  {
    id: 'ach-super5',
    chapter: 'legenden',
    name: 'Götterzorn',
    desc: 'Entfessle 5 Superattacken insgesamt.',
    icon: 'asp-sturm',
    rewardMats: { stahl: 50, sturm: 15, mond: 10 },
    progress: (d) => ({ cur: d.stats.supers, target: 5 }),
  },
  {
    id: 'ach-weapons5',
    chapter: 'legenden',
    name: 'Waffenmeister',
    desc: 'Trage mindestens 5 Waffen gleichzeitig in einer Runde.',
    icon: 'chr-swords',
    rewardMats: { stahl: 60, eisen: 15, mond: 15 },
    progress: (d) => ({ cur: d.stats.maxWeaponsInRun, target: 5 }),
  },
];

const KEY = 'klingensturm.chronik.v1';

function emptyStats(): ChronicleStats {
  return {
    kills: 0,
    bosses: 0,
    runs: 0,
    bestWave: 0,
    bestCombo: 0,
    perfectDodges: 0,
    chests: 0,
    landmarks: 0,
    supers: 0,
    relicsCollected: 0,
    altars: 0,
    obelisks: 0,
    curses: 0,
    springs: 0,
    forges: 0,
    noHitWaves: 0,
    maxResonance: 0,
    maxRelicsInRun: 0,
    maxWeaponsInRun: 2,
    bestWaveWolfram: 0,
    bestWaveAtomic: 0,
    lowHpSpring: 0,
    stars: 0,
    bells: 0,
  };
}

function emptyData(): ChronicleData {
  return { v: 1, stats: emptyStats(), discovered: {}, visitedLandmarks: {}, unlockedAch: [], claimedAch: [] };
}

export function formatReward(a: AchievementDef): string {
  if (a.rewardRelic) return `Relikt: ${relicById(a.rewardRelic).name}`;
  if (a.rewardBlessing) return `Segen: ${BLESSINGS[a.rewardBlessing].name}`;
  if (a.rewardMats) {
    return (Object.entries(a.rewardMats) as [MatId, number][])
      .map(([id, n]) => `+${n} ${material(id).name}`)
      .join(' · ');
  }
  return '';
}

export class Chronicle {
  private data: ChronicleData = emptyData();
  private saveT = 0;
  private waveHurt = false;
  private toastEl: HTMLDivElement;
  private toastQueue: AchievementDef[] = [];
  private toastTimer = 0;

  constructor() {
    this.load();
    window.addEventListener('pagehide', () => this.flush());
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'chr-toast';
    document.body.appendChild(this.toastEl);
  }

  get snapshot(): ChronicleData {
    return this.data;
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as Partial<ChronicleData>;
      const d = emptyData();
      if (p.stats) {
        for (const k of Object.keys(d.stats) as (keyof ChronicleStats)[]) {
          d.stats[k] = Math.max(0, Math.floor(Number(p.stats[k]) || 0));
        }
      }
      const validRelics = new Set(RELICS.map((r) => r.id));
      for (const [id, n] of Object.entries(p.discovered ?? {})) {
        if (validRelics.has(id as RelicId)) d.discovered[id as RelicId] = Math.max(1, Math.floor(Number(n) || 1));
      }
      for (const [id, n] of Object.entries(p.visitedLandmarks ?? {})) {
        d.visitedLandmarks[id as LandmarkKind] = Math.max(1, Math.floor(Number(n) || 1));
      }
      const validAch = new Set(ACHIEVEMENTS.map((a) => a.id));
      d.unlockedAch = (p.unlockedAch ?? []).filter((id) => validAch.has(id));
      d.claimedAch = (p.claimedAch ?? []).filter((id) => validAch.has(id));
      this.data = d;
    } catch {
      /* gesperrter Speicher: frisch beginnen */
    }
  }

  /** Verwirft ungespeicherte Sandbox-Änderungen (Tutorial) und lädt sauber neu. */
  reload(): void {
    window.clearTimeout(this.saveT);
    this.saveT = 0;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = 0;
    this.toastQueue = [];
    this.toastEl.classList.remove('show');
    this.waveHurt = false;
    this.data = emptyData();
    this.load();
  }

  flush(): void {
    window.clearTimeout(this.saveT);
    this.saveT = 0;
    if (sandbox.on) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* nur Sitzung */
    }
  }

  private save(): void {
    if (!this.saveT) this.saveT = window.setTimeout(() => this.flush(), 700);
  }

  // ============================================================ Freischaltungen
  isUnlocked(achId: string): boolean {
    return this.data.unlockedAch.includes(achId);
  }

  isClaimed(achId: string): boolean {
    return this.data.claimedAch.includes(achId);
  }

  isRelicUnlocked(id: RelicId): boolean {
    const def = relicById(id);
    return !def.unlockAch || this.isUnlocked(def.unlockAch);
  }

  unlockedRelics(): Set<RelicId> {
    const set = new Set<RelicId>();
    for (const r of RELICS) if (this.isRelicUnlocked(r.id)) set.add(r.id);
    return set;
  }

  hasBlessing(id: BlessingId): boolean {
    return ACHIEVEMENTS.some((a) => a.rewardBlessing === id && this.isUnlocked(a.id));
  }

  get discoveredCount(): number {
    return Object.keys(this.data.discovered).length;
  }

  /** Anzahl abgeschlossener Material-Taten, deren Beute noch abgeholt werden kann. */
  get unclaimedCount(): number {
    return ACHIEVEMENTS.filter((a) => a.rewardMats && this.isUnlocked(a.id) && !this.isClaimed(a.id)).length;
  }

  claim(achId: string, meta: Meta): boolean {
    const a = ACHIEVEMENTS.find((x) => x.id === achId);
    if (!a || !a.rewardMats || !this.isUnlocked(achId) || this.isClaimed(achId)) return false;
    for (const [id, n] of Object.entries(a.rewardMats) as [MatId, number][]) meta.gain(id, n);
    meta.flush();
    this.data.claimedAch.push(achId);
    this.flush();
    return true;
  }

  claimAll(meta: Meta): number {
    let n = 0;
    for (const a of ACHIEVEMENTS) if (this.claim(a.id, meta)) n++;
    return n;
  }

  // ============================================================ Ereignis-Hooks
  onRunStart(): void {
    this.data.stats.runs++;
    this.waveHurt = false;
    this.save();
  }

  onWave(wave: number, game: Game): void {
    this.waveHurt = false;
    const s = this.data.stats;
    if (wave > s.bestWave) s.bestWave = wave;
    const diff = getDifficulty();
    if (diff.threat >= 4 && wave > s.bestWaveWolfram) s.bestWaveWolfram = wave;
    if (diff.threat >= 5 && wave > s.bestWaveAtomic) s.bestWaveAtomic = wave;
    if (game.player.inventory.length > s.maxWeaponsInRun) s.maxWeaponsInRun = game.player.inventory.length;
    this.checkAll(game);
  }

  onWaveClear(wave: number, game: Game): void {
    if (wave >= 2 && !this.waveHurt) {
      this.data.stats.noHitWaves++;
      this.checkAll(game);
    }
  }

  onHurt(): void {
    this.waveHurt = true;
  }

  onKill(e: Enemy, game: Game): void {
    const s = this.data.stats;
    s.kills++;
    if (e.type === 'boss') s.bosses++;
    if (game.currentCombo > s.bestCombo) s.bestCombo = game.currentCombo;
    this.checkAll(game);
  }

  onCombo(combo: number, game: Game): void {
    if (combo > this.data.stats.bestCombo) {
      this.data.stats.bestCombo = combo;
      if (combo >= 60) this.checkAll(game);
    }
  }

  onPerfectDodge(game: Game): void {
    this.data.stats.perfectDodges++;
    this.checkAll(game);
  }

  onSuperCast(game: Game): void {
    this.data.stats.supers++;
    this.checkAll(game);
  }

  onWeaponCount(count: number, game: Game): void {
    if (count > this.data.stats.maxWeaponsInRun) {
      this.data.stats.maxWeaponsInRun = count;
      this.checkAll(game);
    }
  }

  onRelicFound(id: RelicId, uniqueInRun: number, game: Game): void {
    const d = this.data;
    d.discovered[id] = (d.discovered[id] ?? 0) + 1;
    d.stats.relicsCollected++;
    if (uniqueInRun > d.stats.maxRelicsInRun) d.stats.maxRelicsInRun = uniqueInRun;
    this.checkAll(game);
  }

  onResonance(tier: 2 | 4, game: Game): void {
    if (tier > this.data.stats.maxResonance) {
      this.data.stats.maxResonance = tier;
      this.checkAll(game);
    }
  }

  onLandmarkUsed(kind: LandmarkKind, game: Game, lowHp = false): void {
    const d = this.data;
    d.stats.landmarks++;
    d.visitedLandmarks[kind] = (d.visitedLandmarks[kind] ?? 0) + 1;
    if (kind === 'truhe') d.stats.chests++;
    else if (kind === 'blutaltar') d.stats.altars++;
    else if (kind === 'obelisk') d.stats.obelisks++;
    else if (kind === 'fluchstein') d.stats.curses++;
    else if (kind === 'quelle') {
      d.stats.springs++;
      if (lowHp) d.stats.lowHpSpring++;
    } else if (kind === 'schmiedefeuer') d.stats.forges++;
    else if (kind === 'stern') d.stats.stars++;
    else if (kind === 'glocke') d.stats.bells++;
    this.checkAll(game);
  }

  onRunEnd(): void {
    this.flush();
  }

  private checkAll(game: Game): void {
    if (sandbox.on) return;
    let changed = false;
    for (const a of ACHIEVEMENTS) {
      if (this.isUnlocked(a.id)) continue;
      const p = a.progress(this.data);
      if (p.cur >= p.target) {
        this.data.unlockedAch.push(a.id);
        changed = true;
        this.queueToast(a, game);
      }
    }
    if (changed) this.flush();
    else this.save();
  }

  private queueToast(a: AchievementDef, game: Game): void {
    this.toastQueue.push(a);
    game.audio.charged();
    if (this.toastQueue.length === 1) this.showNextToast();
  }

  private showNextToast(): void {
    const a = this.toastQueue[0];
    if (!a) return;
    this.toastEl.innerHTML = `
      <div class="ct-ico">${relicIcon(a.icon)}</div>
      <div class="ct-body">
        <div class="ct-k">Chronik-Tat vollbracht</div>
        <div class="ct-n">${a.name}</div>
        <div class="ct-r">${formatReward(a)}</div>
      </div>`;
    this.toastEl.classList.remove('show');
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
      this.toastTimer = window.setTimeout(() => {
        this.toastQueue.shift();
        this.showNextToast();
      }, 400);
    }, 4400);
  }

  /** Alle Relikte & Taten für Tests/Cheats freischalten. */
  cheatUnlockAll(): void {
    for (const a of ACHIEVEMENTS) {
      if (!this.data.unlockedAch.includes(a.id)) this.data.unlockedAch.push(a.id);
    }
    for (const r of RELICS) {
      this.data.discovered[r.id] = Math.max(1, this.data.discovered[r.id] ?? 0);
    }
    this.flush();
  }
}
