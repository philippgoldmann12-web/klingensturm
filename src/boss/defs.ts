import type { BossDef, BossId } from './common';
import glockner from './glockner';
import grollhorn from './grollhorn';
import spiegel from './spiegel';
import sternwart from './sternwart';

/**
 * Alle Bosse auf einen Blick. Leben und Schaden sind Grundwerte der ersten
 * Welle – Wellenzahl und Schwierigkeitsstufe wirken wie bei jedem Gegner.
 */
export const BOSSES: Record<BossId, BossDef> = {
  grollhorn: {
    id: 'grollhorn',
    name: 'GROLLHORN, DER MAUERBRECHER',
    title: 'Der Mauerbrecher',
    hint: 'Lock seinen Sturmangriff gegen einen Felsen.',
    css: '#ff8a3a',
    stats: { hp: 1600, speed: 3.0, damage: 30, radius: 2.1, height: 3.4, mass: 30, color: 0xff6a1a, ichor: 0x7a2a06 },
    phases: [0.66, 0.33],
    model: 'grollhorn',
    behaviour: grollhorn,
    loot: [
      ['eisen', 3],
      ['blut', 2],
    ],
  },
  glockner: {
    id: 'glockner',
    name: 'MORREN, DER TOTENGLÖCKNER',
    title: 'Der Totenglöckner',
    hint: 'Spring durch die Klangwellen – oder finde die Lücke.',
    css: '#5cf0ac',
    stats: { hp: 1500, speed: 2.6, damage: 28, radius: 1.8, height: 6.2, mass: 30, color: 0x45e8a0, ichor: 0x1a5a40 },
    phases: [0.66, 0.33],
    model: 'glockner',
    behaviour: glockner,
    loot: [
      ['mond', 3],
      ['glas', 4],
    ],
  },
  spiegel: {
    id: 'spiegel',
    name: 'VESPERIA, DIE SPIEGELFÜRSTIN',
    title: 'Die Spiegelfürstin',
    hint: 'Nur die Wahre trägt eine goldene Krone und wirft einen Schatten.',
    css: '#dc7aff',
    stats: { hp: 1400, speed: 3.2, damage: 26, radius: 1.3, height: 4.8, mass: 20, color: 0xd050ff, ichor: 0x4a1a6a },
    phases: [0.66, 0.33],
    model: 'spiegel',
    behaviour: spiegel,
    loot: [
      ['frost', 3],
      ['glas', 4],
    ],
  },
  sternwart: {
    id: 'sternwart',
    name: 'ORRERON, DER STERNENWÄCHTER',
    title: 'Der Sternenwächter',
    hint: 'Lauf mit den Strahlen. Zerstöre die Anker, um seinen Schild zu brechen.',
    css: '#ffd05a',
    stats: { hp: 1550, speed: 2.4, damage: 28, radius: 2.2, height: 5.0, mass: 40, color: 0xffc238, ichor: 0x8a6a1a },
    phases: [0.66, 0.33],
    model: 'sternwart',
    behaviour: sternwart,
    loot: [
      ['sturm', 3],
      ['kern', 1],
    ],
  },
  demon: {
    id: 'demon',
    name: 'DER DÄMONENFÜRST',
    title: 'Herrscher der Kluft',
    hint: 'Weich seinem Stampfer aus – im Zorn folgt ihm eine Feuerwelle.',
    css: '#ff6a52',
    // Werte stehen in enemies.ts (CONFIG.boss)
    stats: { hp: 430, speed: 2.4, damage: 30, radius: 1.7, height: 5.4, mass: 9, color: 0xff5a3c, ichor: 0x7a1206 },
    phases: [0.5],
    model: null,
    behaviour: null,
    loot: [['glut', 3]],
  },
};
