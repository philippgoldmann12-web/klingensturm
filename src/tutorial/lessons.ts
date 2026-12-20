import type { BossId } from '../boss/common';
import { BOSSES } from '../boss/defs';
import { DIFFICULTIES } from '../difficulty';
import { ENEMY_INFO } from '../enemyAI';
import type { Enemy } from '../enemies';
import { modById, MODS } from '../forge';
import type { Game } from '../game';
import { icon } from '../icons';
import { LANDMARKS } from '../landmarks';
import { MATERIALS } from '../meta';
import { relicIcon } from '../relicIcons';
import { FIRST_SUPER_LEVEL } from '../supers';
import { WEAPONS } from '../weapons';
import type { Hit, Tutorial } from './tutorial';

/**
 * Der Lehrplan: jedes Kapitel ist eine Reihe kleiner Übungen. Gelesen wird wenig,
 * gemacht wird viel – jede Aufgabe ist erst geschafft, wenn man es getan hat.
 */

export interface Step {
  title: string;
  text: string;
  /** nur lesen: weiter mit Enter */
  info?: boolean;
  /** große Karte in der Bildmitte (Übersichten) */
  wide?: boolean;
  extra?: string;
  /** Zielzahl der Übung; ohne Angabe genügt einmal */
  goal?: number;
  unit?: string;
  /** Tasten, die beim Drücken aufleuchten */
  keys?: string[];
  /** Element der Anzeige, das hervorgehoben wird */
  spot?: string;
  /** erscheint, wenn man eine Weile hängt */
  tip?: string;
  /** Erfahrung zählt in dieser Übung */
  xp?: boolean;
  enter?(t: Tutorial): void;
  update?(t: Tutorial, dt: number): void;
  hit?(t: Tutorial, h: Hit): void;
  perfect?(t: Tutorial): void;
  upgrade?(t: Tutorial): void;
  harvest?(t: Tutorial, wood: boolean, finished: boolean): void;
  superPick?(t: Tutorial): void;
}

export interface Chapter {
  id: string;
  name: string;
  icon: string;
  blurb: string;
  steps: Step[];
}

const k = (...keys: string[]) => keys.map((x) => `<kbd>${x}</kbd>`).join(' ');
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Übersicht aus Symbol, Name und einem Satz */
const grid = (rows: { icon: string; name: string; text: string; color: string }[], cls = '') =>
  `<div class="tp-grid ${cls}">${rows.map((r) => `<div style="--c:${r.color}"><i>${r.icon}</i><p><b>${r.name}</b>${r.text}</p></div>`).join('')}</div>`;

/** zählt jeden Spezialangriff einmal, sobald er etwas trifft */
function special(t: Tutorial, h: Hit): void {
  if (h.source !== 'sword' || !h.heavy || !t.mem.armed) return;
  t.mem.armed = false;
  t.add();
}

function armSpecial(t: Tutorial): void {
  const on = t.game.player.heavyActive;
  if (on && !t.mem.was) t.mem.armed = true;
  t.mem.was = on;
}

/** Boss mit wenig Leben, damit die Übung nicht ewig dauert */
function spawnBoss(game: Game, id: BossId, hp: number): Enemy | undefined {
  game.bosses.cheatBoss(id);
  const boss = game.enemies.list.find((e) => e.type === 'boss' && !e.dead);
  if (!boss) return;
  boss.maxHp = boss.hp = hp;
  boss.hpFloor = Math.round(hp * BOSSES[id].phases[0]);
  boss.damage *= 0.5;
  return boss;
}

export const CHAPTERS: Chapter[] = [
  // ------------------------------------------------------------------ 1
  {
    id: 'grundlagen',
    name: 'Erste Schritte',
    icon: icon('ui-dash'),
    blurb: 'Umsehen, laufen, ausweichen',
    steps: [
      {
        title: 'Willkommen bei Klingensturm',
        text: 'Du kämpfst allein gegen endlose Wellen: überleben, sammeln, stärker werden.<br>Hier probierst du <b>alles selbst aus</b>. Sterben kannst du im Tutorial nicht, und nichts davon verändert deinen Spielstand.',
        info: true,
      },
      {
        title: 'Umsehen',
        text: 'Bewege die <b>Maus</b>. Wohin du schaust, dahin schlägst und schießt du.',
        goal: 100,
        unit: '%',
        keys: ['Maus'],
        update(t) {
          t.mem.moved = (t.mem.moved ?? 0) + Math.abs(t.game.input.mouseDX) + Math.abs(t.game.input.mouseDY);
          t.set(Math.floor(t.mem.moved / 25));
        },
      },
      {
        title: 'Abstand zur Kamera',
        text: 'Mit dem <b>Mausrad</b> holst du die Kamera näher heran oder weiter weg.',
        goal: 3,
        keys: ['Mausrad'],
        update(t) {
          if (t.game.input.wheel !== 0) t.add();
        },
      },
      {
        title: 'Laufen',
        text: `Lauf mit ${k('W', 'A', 'S', 'D')} zu den leuchtenden Säulen. Die Richtung folgt der Kamera.`,
        goal: 3,
        unit: 'Säulen',
        keys: ['W', 'A', 'S', 'D'],
        enter(t) {
          t.marker(10, -30);
        },
        update(t) {
          if (!t.markerReached(2)) return;
          t.add();
          if (!t.done) t.marker(11, t.count === 1 ? 70 : -80);
        },
      },
      {
        title: 'Ausweichen',
        text: `${k('Shift')} oder ${k('Leertaste')} ist ein Sprint in deine Laufrichtung. Währenddessen bist du <b>unverwundbar</b>, danach braucht er kurz.`,
        goal: 3,
        keys: ['Shift', 'Leertaste'],
        spot: '.ability.dash',
        update(t) {
          const on = t.game.player.dashT > 0;
          if (on && !t.mem.was) t.add();
          t.mem.was = on;
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 2
  {
    id: 'klinge',
    name: 'Die Klinge',
    icon: icon('w-sword'),
    blurb: 'Kombo, Trefferserie, Spezialangriff',
    steps: [
      {
        title: 'Zuschlagen',
        text: '<b>Linksklick</b> schlägt. Klickst du weiter, entsteht eine Kombo, und der letzte Hieb ist der stärkste. Du musst nicht genau zielen: Schläge richten sich auf den nächsten Gegner vor dir.',
        goal: 8,
        unit: 'Treffer',
        keys: ['Linksklick'],
        enter(t) {
          t.dummies(3, 4.5, 260);
        },
        hit(t, h) {
          if (h.source === 'sword') t.add();
        },
      },
      {
        title: 'Trefferserie',
        text: 'Treffer in schneller Folge zählen rechts hoch: <b>Stark</b> (15), <b>Wütend</b> (35), <b>Klingensturm</b> (60), <b>Entfesselt</b> (100). Wirst du getroffen, ist die Serie weg.',
        goal: 15,
        unit: 'in Folge',
        keys: ['Linksklick'],
        spot: '#combo',
        tip: 'Nicht aufhören zu klicken – nach knapp 3 Sekunden ohne Treffer verfällt die Serie.',
        enter(t) {
          t.dummies(5, 3.6, 2000);
        },
        update(t) {
          t.set(Math.max(t.count, t.game.currentCombo));
        },
      },
      {
        title: 'Spezialangriff',
        text: '<b>Linke Maustaste gedrückt halten</b>, kurz warten, loslassen. Jede Waffe hat ihren eigenen Spezialangriff, das Schwert einen Wirbel.',
        goal: 2,
        unit: 'mal getroffen',
        keys: ['Linksklick'],
        tip: 'Halte die Taste, bis die Anzeige unten an der Waffe voll ist.',
        enter(t) {
          t.dummies(5, 3.4, 900);
        },
        update: armSpecial,
        hit: special,
      },
    ],
  },
  // ------------------------------------------------------------------ 3
  {
    id: 'bogen',
    name: 'Der Bogen',
    icon: icon('w-bow'),
    blurb: 'Spannen, zielen, voller Schuss',
    steps: [
      {
        title: 'Schießen',
        text: '<b>Rechte Maustaste halten</b> spannt den Bogen, Loslassen schießt – erst ab <b>halber Spannung</b>. Beim Zielen rückt die Kamera über deine Schulter.',
        goal: 4,
        unit: 'Treffer',
        keys: ['Rechtsklick'],
        enter(t) {
          t.dummies(3, 13, 400);
        },
        hit(t, h) {
          if (h.source === 'bow') t.add();
        },
      },
      {
        title: 'Voll gespannt',
        text: 'Halte, bis der Bogen <b>ganz gespannt</b> ist: Der volle Schuss trifft deutlich härter. Du kannst auch steil nach oben und unten zielen.',
        goal: 3,
        unit: 'volle Treffer',
        keys: ['Rechtsklick'],
        tip: 'Warte, bis die Anzeige an deiner Fernkampfwaffe unten voll ist.',
        enter(t) {
          t.dummies(3, 14, 900);
        },
        hit(t, h) {
          if (h.source !== 'bow' || t.fullShot <= 0) return;
          t.fullShot = 0;
          t.add();
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 4
  {
    id: 'ueberleben',
    name: 'Überleben',
    icon: icon('d-normal'),
    blurb: 'Warnflächen, perfektes Ausweichen',
    steps: [
      {
        title: 'Warnflächen',
        text: `Gefährliche Angriffe kündigen sich an. Füllt sich eine Fläche, raus da, bevor sie voll ist – zu Fuß oder mit ${k('Shift')}.`,
        goal: 3,
        unit: 'entkommen',
        keys: ['W', 'A', 'S', 'D', 'Shift'],
        enter(t) {
          t.mem.next = 1;
        },
        update(t, dt) {
          t.mem.next -= dt;
          if (t.mem.next > 0) return;
          t.mem.next = 2.4;
          const here = t.mem;
          t.zone(3.4, 1.4, () => t.mem === here && t.add());
        },
      },
      {
        title: 'Perfektes Ausweichen',
        text: `Drück ${k('Shift')} erst im <b>letzten Moment</b>, kurz bevor die Fläche voll ist. Dann verlangsamt sich die Zeit, der Sprint ist schneller wieder da und dein nächster Schlag ist <b>sicher kritisch</b>.`,
        goal: 2,
        unit: 'perfekt',
        keys: ['Shift', 'Leertaste'],
        tip: 'Bleib stehen, schau auf die Füllung und drück erst, wenn sie den Rand fast erreicht.',
        enter(t) {
          t.mem.next = 1;
        },
        update(t, dt) {
          t.mem.next -= dt;
          if (t.mem.next > 0) return;
          t.mem.next = 3;
          t.zone(3, 1.9);
        },
        perfect(t) {
          t.add();
        },
      },
      {
        title: 'Gegner haben Tricks',
        text: 'Ghule springen dorthin, wo du hinläufst. Imps stechen durch dich hindurch und zurück. Oger und Kultisten haben noch mehr auf Lager. Achte auf die Warnungen und besiege alle.',
        goal: 5,
        unit: 'besiegt',
        enter(t) {
          t.wave = 5;
          t.mem.pack = [t.spawn('grunt', 9, -30, { hp: 160 }), t.spawn('grunt', 9, 20, { hp: 160 }), t.spawn('grunt', 11, 0, { hp: 160 }), t.spawn('runner', 10, -60, { hp: 90 }), t.spawn('runner', 10, 55, { hp: 90 })];
        },
        update(t) {
          t.set((t.mem.pack as Enemy[]).filter((e) => e.dead).length);
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 5
  {
    id: 'aufstieg',
    name: 'Stärker werden',
    icon: icon('ui-up'),
    blurb: 'Erfahrung, Verbesserungen, Heilung',
    steps: [
      {
        title: 'Erfahrung sammeln',
        text: `Besiegte Gegner lassen Kristalle fallen. Lauf hin, dann fliegen sie dir zu. Ist der Balken voll, steigst du auf und wählst eine von drei Verbesserungen (${k('1', '2', '3')} oder Klick).`,
        spot: '.vitals',
        xp: true,
        keys: ['1', '2', '3'],
        enter(t) {
          const p = t.game.player;
          p.xp = 0;
          p.xpNext = 30;
          t.mem.pack = [];
        },
        update(t) {
          const pack = t.mem.pack as Enemy[];
          if (pack.some((e) => !e.dead) || (t.mem.wait = (t.mem.wait ?? 0) - 1) > 0 || t.game.player.pendingLevels > 0) return;
          // genug Nachschub, bis der Aufstieg geschafft ist
          t.mem.pack = [-35, 0, 35].map((a) => t.spawn('grunt', 6, a, { hp: 40, dmg: 0.2 }));
          t.mem.wait = 260;
        },
        upgrade(t) {
          t.complete();
        },
      },
      {
        title: 'Heilen',
        text: 'Grüne Kugeln heilen dich. Außerdem heilst du nach jeder geschafften Welle ein Stück. Sammle die Kugeln ein.',
        goal: 3,
        unit: 'Kugeln',
        spot: '.vitals',
        enter(t) {
          const p = t.game.player;
          p.hp = Math.round(p.stats.maxHp * 0.35);
          for (const a of [-45, 0, 45]) t.orb(7, a);
          t.mem.hp = p.hp;
        },
        update(t) {
          const hp = t.game.player.hp;
          if (hp > t.mem.hp + 5) t.add();
          t.mem.hp = hp;
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 6
  {
    id: 'waffen',
    name: 'Waffen',
    icon: icon('w-hammer'),
    blurb: 'Neue Waffen wählen und wechseln',
    steps: [
      {
        title: 'Neue Waffe',
        text: 'Nach jeder <b>dritten Welle</b> wählst du eine von drei neuen Waffen. Nimm dir eine!',
        enter(t) {
          t.mem.had = t.game.player.inventory.length;
          t.mem.wait = 0.8;
        },
        update(t, dt) {
          if (t.game.player.inventory.length > t.mem.had) return t.complete();
          // übersprungen? Dann gleich noch einmal
          t.mem.wait -= dt;
          if (t.mem.wait <= 0) {
            t.mem.wait = 1.5;
            t.game.offerWeapons();
          }
        },
      },
      {
        title: 'Waffen wechseln',
        text: `Mit ${k('1')} bis ${k('0')} holst du Waffen hervor. Nahkampfwaffen liegen auf der linken, Fernkampfwaffen auf der rechten Maustaste. Wechsle dreimal und probier sie an den Puppen aus.`,
        goal: 3,
        unit: 'Wechsel',
        keys: ['1', '2', '3'],
        spot: '#hotbar',
        enter(t) {
          t.dummies(4, 5, 500);
          t.mem.idx = `${t.game.player.meleeIdx}:${t.game.player.rangedIdx}`;
        },
        update(t) {
          const idx = `${t.game.player.meleeIdx}:${t.game.player.rangedIdx}`;
          if (idx !== t.mem.idx) t.add();
          t.mem.idx = idx;
        },
      },
      {
        title: `${WEAPONS.length} Waffen warten`,
        text: 'Hämmer betäuben, Stäbe lassen Feuer explodieren, Zepter frieren ein, der Morgenstern zieht Ketten. Jede hat eigene Schläge und einen eigenen Spezialangriff. Einige baust du erst in der Schmiede.',
        info: true,
        enter(t) {
          t.dummies(4, 5, 500);
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 7
  {
    id: 'mutationen',
    name: 'Mutationen',
    icon: icon('ui-anvil'),
    blurb: 'Waffen, die anders funktionieren',
    steps: [
      {
        title: 'Wurfklinge',
        text: 'Mutationen machen eine Waffe nicht nur stärker, sie <b>ändern, wie du spielst</b>. Dein Schwert ist jetzt eine Wurfklinge: Linksklick wirft es zum Fadenkreuz und zurück. Triff die fernen Puppen.',
        goal: 5,
        unit: 'Treffer',
        keys: ['Linksklick'],
        enter(t) {
          const p = t.game.player;
          t.game.grantMod(p.meleeDef, modById('wurf'));
          t.dummies(4, 10, 700);
        },
        hit(t, h) {
          if (h.source === 'sword') t.add();
        },
      },
      {
        title: 'Sprungschuss',
        text: 'Jetzt der Bogen: Mit dem Sprungschuss <b>teleportierst du dich zum Einschlag</b>. Spann ihn und schieß in verschiedene Richtungen.',
        goal: 3,
        unit: 'Sprünge',
        keys: ['Rechtsklick'],
        enter(t) {
          const p = t.game.player;
          t.game.grantMod(p.rangedDef, modById('warp'));
          t.dummies(3, 13, 700);
          t.mem.shots = t.shots;
        },
        update(t) {
          t.set(t.shots - t.mem.shots);
        },
      },
      {
        title: `${MODS.length} Mutationen`,
        text: 'Du findest sie in der <b>Schmiede</b> im Hauptmenü. Dort setzt du sie auf deine Waffen – je höher die Waffenstufe, desto mehr gleichzeitig, bis zu drei.',
        info: true,
      },
    ],
  },
  // ------------------------------------------------------------------ 8
  {
    id: 'super',
    name: 'Superattacke',
    icon: icon('ui-super'),
    blurb: 'Wählen, aufladen, entfesseln',
    steps: [
      {
        title: 'Wähle deine Superattacke',
        text: `Ab <b>Stufe ${FIRST_SUPER_LEVEL}</b> bekommst du eine von drei Superattacken. Bei Stufe 20, 30, 40 … darfst du neu wählen; dieselbe noch einmal macht sie stärker.`,
        keys: ['1', '2', '3'],
        enter(t) {
          t.game.player.level = FIRST_SUPER_LEVEL;
          t.mem.wait = 0.9;
        },
        update(t, dt) {
          if (t.game.supers.owned) return t.complete();
          t.mem.wait -= dt;
          if (t.mem.wait <= 0) {
            t.mem.wait = 1.5;
            t.game.offerSuper();
          }
        },
        superPick(t) {
          t.complete();
        },
      },
      {
        title: 'Aufladen',
        text: 'Superattacken laden sich durch <b>Kills</b>. Der Ring unten neben den Waffen zeigt, wie voll sie ist. Erledige die Gegner.',
        spot: '#super-orb',
        goal: 100,
        unit: '%',
        enter(t) {
          const s = t.game.supers;
          if (!s.owned) s.choose('meteor');
          s.charge = s.needed - 8;
          t.mem.from = s.charge;
          for (let i = 0; i < 9; i++) t.spawn('grunt', 5 + (i % 3) * 2, -60 + i * 15, { hp: 30, dmg: 0.15 });
        },
        update(t) {
          const s = t.game.supers;
          t.set(Math.floor(((s.charge - t.mem.from) / (s.needed - t.mem.from)) * 100));
          if (!s.ready && t.game.enemies.aliveCount === 0) for (const a of [-20, 20]) t.spawn('grunt', 6, a, { hp: 30, dmg: 0.15 });
        },
      },
      {
        title: 'Entfessle sie!',
        text: `Drück ${k('Q')}. Währenddessen bist du unverwundbar.`,
        keys: ['Q'],
        spot: '#super-orb',
        enter(t) {
          const s = t.game.supers;
          if (!s.owned) s.choose('meteor');
          s.charge = s.needed;
          for (let i = 0; i < 14; i++) t.spawn('grunt', 8 + (i % 4) * 2, -90 + i * 13, { hp: 160, dmg: 0.15 });
        },
        update(t) {
          if (t.game.supers.active) t.mem.cast = true;
          else if (t.mem.cast) t.complete();
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 9
  {
    id: 'helden',
    name: 'Helden',
    icon: icon('d-wolfram'),
    blurb: 'Jeder kämpft anders',
    steps: [
      {
        title: 'Der Glutkoloss',
        text: `Du spielst kurz als Glutkoloss. Treffer machen ihn <b>heiß</b> und stärker. Schlag zu, bis die Anzeige unten leuchtet, dann lass die Hitze mit ${k('R')} als Magma-Explosion ab.`,
        keys: ['Linksklick', 'R'],
        spot: '.hero-hud',
        tip: 'Weiter zuschlagen, bis die Anzeige leuchtet – dann R.',
        enter(t) {
          t.game.hero.switchTo('koloss');
          t.dummies(4, 4, 1500);
        },
        update(t) {
          if (t.game.input.pressed('KeyR') && t.mem.ready) t.complete();
          t.mem.ready = t.game.hero.abilityReady;
        },
      },
      {
        title: 'Vier Helden',
        text: `${k('R')} ist immer die Fähigkeit deines Helden. Neue Helden schaltest du in der <b>Heldenhalle</b> durch Ziele oder Material frei.`,
        info: true,
        extra: grid([
          { icon: icon('w-sword'), name: 'Stahlritter', text: 'Volle Wirkung aller Waffen und Mutationen', color: '#e8c37a' },
          { icon: icon('w-daggers'), name: 'Nachtschleicher', text: 'Drei Sprints, die Gegner zeichnen; R erntet sie', color: '#b98cff' },
          { icon: icon('w-ember'), name: 'Glutkoloss', text: 'Sammelt Hitze, Ausweichen ist ein Rammstoß', color: '#ff8a3a' },
          { icon: icon('w-stormscepter'), name: 'Sternenseherin', text: 'Schild und Sternbild, Ausweichen ist ein Teleport', color: '#8fc4ff' },
        ]),
      },
    ],
  },
  // ------------------------------------------------------------------ 10
  {
    id: 'sammeln',
    name: 'Sammeln',
    icon: icon('ui-pick'),
    blurb: 'Erz abbauen, Bäume fällen, Material',
    steps: [
      {
        title: 'Material für die Schmiede',
        text: 'Auf der Karte stehen <b>Kristalladern</b> und <b>Sonderbäume</b>. Lichtsäulen und Pfeile am Rand zeigen den Weg. Mit jeder Welle erscheinen neue.',
        info: true,
      },
      {
        title: 'Erz abbauen',
        text: `Lauf zur Ader und drück ${k('E')}. Schlag die Brocken mit Klicks ab – der leuchtende Ring zählt dreifach, den Kristall selbst nicht treffen.<br>Die Horde läuft dabei mit <b>halbem Tempo</b> weiter (${k('Esc')} bricht ab), dafür gibt es <b>doppelt so viel</b>.`,
        keys: ['E', 'Linksklick'],
        enter(t) {
          t.game.spawnNode(false, t.viewAngle());
          for (const a of [150, 210]) t.spawn('grunt', 26, a, { hp: 120, dmg: 0.25 });
        },
        update(t) {
          if (t.game.state === 'playing' && !t.game.harvestNodes.length) t.game.spawnNode(false, t.viewAngle());
        },
        harvest(t, wood, finished) {
          if (!wood && finished) t.complete();
        },
      },
      {
        title: 'Baum fällen',
        text: `Jetzt ein Sonderbaum: ${k('E')}, dann klick (oder ${k('Leertaste')}), wenn der schrumpfende Ring den Zielring trifft. Erst die eine Seite, dann die andere.<br>Die Horde läuft dabei nur mit <b>Vierteltempo</b> weiter.`,
        keys: ['E', 'Linksklick', 'Leertaste'],
        enter(t) {
          t.clearEnemies();
          t.game.spawnNode(true, t.viewAngle());
          for (const a of [150, 210]) t.spawn('grunt', 24, a, { hp: 120, dmg: 0.25 });
        },
        update(t) {
          if (t.game.state === 'playing' && !t.game.harvestNodes.length) t.game.spawnNode(true, t.viewAngle());
        },
        harvest(t, wood, finished) {
          if (wood && finished) t.complete();
        },
      },
      {
        title: 'Deine Beute',
        text: 'Was du findest, steht kurz rechts am Rand, und oben links zählt die Runde mit. <b>Gesammeltes Material behältst du, auch wenn du fällst.</b> Je höher Welle und Schwierigkeit, desto mehr gibt es.',
        info: true,
        wide: true,
        spot: '.loot-hud',
        extra: grid(
          MATERIALS.map((m) => ({ icon: icon(m.icon), name: m.name, text: m.source, color: hex(m.color) })),
          'three',
        ),
        enter(t) {
          t.clearEnemies();
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 11
  {
    id: 'orte',
    name: 'Orte & Relikte',
    icon: relicIcon('lm-truhe'),
    blurb: 'Besondere Plätze, mächtige Funde',
    steps: [
      {
        title: 'Die Relikttruhe',
        text: `Auf der Karte tauchen besondere Orte auf. Lauf zur Truhe, öffne sie mit ${k('E')} und wähle ein Relikt.`,
        keys: ['E', '1', '2', '3'],
        enter(t) {
          t.game.landmarks.spawnOne('truhe');
        },
        update(t) {
          if (t.game.state !== 'playing') return;
          if (t.game.relics.uniqueCount > 0) return t.complete();
          // Truhe ohne Relikt verbraucht? Dann kommt eine neue.
          if (!t.game.landmarks.items.some((l) => l.kind === 'truhe' && !l.used)) t.game.landmarks.spawnOne('truhe');
        },
      },
      {
        title: 'Relikte und Resonanz',
        text: 'Relikte gelten für die laufende Runde und verändern, wie du kämpfst. Sie gehören zu fünf Aspekten: <b>Glut, Sturm, Frost, Blut, Leere</b>. Hast du 2 oder 4 eines Aspekts, erwacht eine <b>Resonanz</b>.',
        info: true,
      },
      {
        title: 'Alle Orte',
        text: `Jeder wird mit ${k('E')} benutzt. Manche verlangen etwas von dir.`,
        info: true,
        wide: true,
        extra: grid(
          LANDMARKS.map((l) => ({ icon: relicIcon(l.icon), name: l.name, text: l.summary, color: l.hex })),
          'two',
        ),
      },
    ],
  },
  // ------------------------------------------------------------------ 12
  {
    id: 'gefahren',
    name: 'Die Gefahren',
    icon: icon('ui-skull'),
    blurb: 'Spezialisten, Elite, Boss',
    steps: [
      {
        title: 'Pulverzecke',
        text: 'Sie rennt auf dich zu und explodiert – und ihre Explosion trifft auch andere Gegner. Lass sie mitten in der Horde hochgehen oder weich rechtzeitig aus.',
        enter(t) {
          t.wave = 5;
          for (let i = 0; i < 5; i++) t.spawn('grunt', 9, -20 + i * 10, { hp: 70, dummy: true });
          t.mem.tick = t.spawn('tick', 16, 0, { hp: 60, dmg: 0.4 });
        },
        update(t) {
          if ((t.mem.tick as Enemy).dead) t.complete();
        },
      },
      {
        title: 'Lichtschütze',
        text: `Er zielt mit einem Laser. Wird der Strahl <b>weiß</b>, weich aus (${k('Shift')}) oder stell dich hinter eine Säule. Erledige ihn.`,
        keys: ['Shift', 'Rechtsklick'],
        enter(t) {
          t.clearEnemies();
          t.mem.foe = t.spawn('sniper', 17, 0, { hp: 140, dmg: 0.4 });
        },
        update(t) {
          if ((t.mem.foe as Enemy).dead) t.complete();
        },
      },
      {
        title: 'Elite-Gegner',
        text: 'Ab Welle 4 haben manche Gegner besondere Kräfte. Dieser trägt ein <b>Bollwerk</b>: Umlaufe seinen Schild oder zerschmettere ihn mit einem Spezialangriff.',
        keys: ['Linksklick'],
        enter(t) {
          const e = t.spawn('brute', 10, 0, { dmg: 0.4 });
          t.game.bosses.elites.promote(e, ['bollwerk']);
          e.maxHp = e.hp = 600;
          t.mem.foe = e;
        },
        update(t) {
          if ((t.mem.foe as Enemy).dead) t.complete();
        },
      },
      {
        title: 'Die Spezialisten',
        text: 'Jeder hat seinen Kniff. Tauchen sie zum ersten Mal auf, erscheint oben rechts ein Steckbrief.',
        info: true,
        wide: true,
        extra: grid(
          Object.values(ENEMY_INFO).map((e) => ({ icon: icon(e.icon), name: e.name, text: e.tip, color: e.color })),
          'two',
        ),
        enter(t) {
          t.clearEnemies();
        },
      },
      {
        title: 'Der Boss',
        text: 'Alle <b>5 Wellen</b> kommt ein Boss mit drei Phasen. Grollhorn stürmt auf dich zu – lock ihn gegen einen Findling, dann ist er wehrlos. Besiege ihn!',
        spot: '#boss-wrap',
        enter(t) {
          t.mem.foe = spawnBoss(t.game, 'grollhorn', 1100);
        },
        update(t) {
          const boss = t.mem.foe as Enemy | undefined;
          if (!boss || boss.dead) t.complete();
        },
      },
    ],
  },
  // ------------------------------------------------------------------ 13
  {
    id: 'ablauf',
    name: 'So läuft eine Runde',
    icon: icon('ui-wave'),
    blurb: 'Wellen, Stufen, Welten, Tasten',
    steps: [
      {
        title: 'Welle für Welle',
        text: 'Gegner kommen durch Portale. Ist die Welle leer, gibt es eine kurze Pause, etwas Heilung und Schattenstahl.',
        info: true,
        wide: true,
        spot: '.wave-pill',
        extra: grid(
          [
            { icon: icon('ui-wave'), name: 'Jede Welle', text: 'Mehr und zähere Gegner, neue Adern und Bäume', color: '#6fe7c8' },
            { icon: icon('w-hammer'), name: 'Jede 3. Welle', text: 'Eine neue Waffe zur Wahl', color: '#e8c37a' },
            { icon: icon('ui-skull'), name: 'Jede 5. Welle', text: 'Ein Boss, der eine Truhe hinterlässt', color: '#ff5a6e' },
            { icon: icon('ui-super'), name: `Ab Stufe ${FIRST_SUPER_LEVEL}`, text: 'Deine Superattacke', color: '#c48cff' },
          ],
          'two',
        ),
      },
      {
        title: 'Schwierigkeit und Welten',
        text: 'Vor jeder Runde wählst du, wie hart es wird – härter heißt auch <b>mehr Material</b>. Unter <b>Welten</b> wechselst du den Schauplatz: Lava im Glutschlund, Glatteis in der Frostweite, Sporen im Leuchtsumpf.',
        info: true,
        wide: true,
        extra: grid(
          DIFFICULTIES.map((d) => ({ icon: icon(d.icon), name: d.name, text: d.flavor, color: d.color })),
          'two',
        ),
      },
      {
        title: 'Gut zu wissen',
        text: `${k('Esc')} oder ${k('P')} pausiert (dort stellst du auch das Kamerawackeln ein), ${k('M')} schaltet den Ton stumm. Wenn du fällst, bleibt dein Material erhalten.<br><br>Zum Schluss zeige ich dir das <b>Hauptmenü</b> mit Schmiede, Helden, Welten und Chronik.`,
        info: true,
      },
    ],
  },
];
