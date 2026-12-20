import type { Player } from './player';

export type Rarity = 'common' | 'rare' | 'epic';

export interface Upgrade {
  id: string;
  name: string;
  desc: string;
  icon: string;
  rarity: Rarity;
  max: number;
  apply: (p: Player) => void;
}

export const UPGRADES: Upgrade[] = [
  {
    id: 'sword_dmg',
    name: 'Klingenmeister',
    desc: 'Nahkampfschaden aller Waffen +25 %',
    icon: 'u-sword_dmg',
    rarity: 'common',
    max: 6,
    apply: (p) => {
      p.stats.swordDamage *= 1.25;
    },
  },
  {
    id: 'atk_speed',
    name: 'Schnelle Hiebe',
    desc: 'Nahkampftempo +15 % – schnellere Kombos',
    icon: 'u-atk_speed',
    rarity: 'common',
    max: 5,
    apply: (p) => {
      p.stats.attackSpeed *= 1.15;
    },
  },
  {
    id: 'sword_range',
    name: 'Weite Klinge',
    desc: 'Nahkampfreichweite +0,5 m',
    icon: 'u-sword_range',
    rarity: 'common',
    max: 4,
    apply: (p) => {
      p.stats.swordRange += 0.5;
    },
  },
  {
    id: 'crit_chance',
    name: 'Scharfe Schneide',
    desc: 'Kritische Trefferchance +8 %',
    icon: 'u-crit_chance',
    rarity: 'common',
    max: 5,
    apply: (p) => {
      p.stats.critChance += 0.08;
    },
  },
  {
    id: 'crit_dmg',
    name: 'Tödlicher Hieb',
    desc: 'Kritischer Schaden +30 %',
    icon: 'u-crit_dmg',
    rarity: 'rare',
    max: 5,
    apply: (p) => {
      p.stats.critMult += 0.3;
    },
  },
  {
    id: 'move_speed',
    name: 'Federnde Schritte',
    desc: 'Bewegungstempo +8 %',
    icon: 'u-move_speed',
    rarity: 'common',
    max: 5,
    apply: (p) => {
      p.stats.moveSpeed *= 1.08;
    },
  },
  {
    id: 'max_hp',
    name: 'Standhaftigkeit',
    desc: 'Max. Leben +25 und heilt sofort 25 Leben',
    icon: 'u-max_hp',
    rarity: 'common',
    max: 6,
    apply: (p) => {
      p.stats.maxHp += 25;
      p.heal(25);
    },
  },
  {
    id: 'regen',
    name: 'Regeneration',
    desc: 'Regeneration +0,7 Leben pro Sekunde',
    icon: 'u-regen',
    rarity: 'rare',
    max: 4,
    apply: (p) => {
      p.stats.hpRegen += 0.7;
    },
  },
  {
    id: 'lifesteal',
    name: 'Lebensraub',
    desc: '4 % des verursachten Schadens werden zu Leben',
    icon: 'u-lifesteal',
    rarity: 'rare',
    max: 4,
    apply: (p) => {
      p.stats.lifesteal += 0.04;
    },
  },
  {
    id: 'bow_dmg',
    name: 'Meisterschütze',
    desc: 'Fernkampfschaden aller Waffen +28 %',
    icon: 'u-bow_dmg',
    rarity: 'common',
    max: 6,
    apply: (p) => {
      p.stats.bowDamage *= 1.28;
    },
  },
  {
    id: 'bow_charge',
    name: 'Schnelle Hände',
    desc: 'Fernwaffen laden 25 % schneller (Dauerfeuer schneller)',
    icon: 'u-bow_charge',
    rarity: 'common',
    max: 4,
    apply: (p) => {
      p.stats.bowChargeSpeed *= 1.25;
    },
  },
  {
    id: 'multishot',
    name: 'Mehrfachschuss',
    desc: '+1 Geschoss pro Schuss (Blitze: +1 Sprung)',
    icon: 'u-multishot',
    rarity: 'epic',
    max: 4,
    apply: (p) => {
      p.stats.multishot += 1;
    },
  },
  {
    id: 'pierce',
    name: 'Durchschlag',
    desc: 'Geschosse durchschlagen +1 Gegner',
    icon: 'u-pierce',
    rarity: 'rare',
    max: 3,
    apply: (p) => {
      p.stats.pierce += 1;
    },
  },
  {
    id: 'magnet',
    name: 'Magnetismus',
    desc: 'Aufsammel-Radius +60 %',
    icon: 'u-magnet',
    rarity: 'common',
    max: 3,
    apply: (p) => {
      p.stats.magnet *= 1.6;
    },
  },
  {
    id: 'knockback',
    name: 'Wucht',
    desc: 'Rückstoß deiner Treffer +35 %',
    icon: 'u-knockback',
    rarity: 'common',
    max: 3,
    apply: (p) => {
      p.stats.knockback *= 1.35;
    },
  },
  {
    id: 'dash_cd',
    name: 'Schattenschritt',
    desc: 'Sprint-Abklingzeit −25 %',
    icon: 'u-dash_cd',
    rarity: 'common',
    max: 3,
    apply: (p) => {
      p.stats.dashCooldown *= 0.75;
    },
  },
  {
    id: 'xp_gain',
    name: 'Wissbegier',
    desc: 'Erfahrung +25 %',
    icon: 'u-xp_gain',
    rarity: 'common',
    max: 3,
    apply: (p) => {
      p.stats.xpGain *= 1.25;
    },
  },
  {
    id: 'armor',
    name: 'Eisenhaut',
    desc: 'Erlittener Schaden −8 %',
    icon: 'u-armor',
    rarity: 'rare',
    max: 5,
    apply: (p) => {
      p.stats.damageReduction = Math.min(0.6, p.stats.damageReduction + 0.08);
    },
  },
];

const FALLBACK: Upgrade = {
  id: 'heal',
  name: 'Heiltrank',
  desc: 'Stellt 35 % des maximalen Lebens wieder her',
  icon: 'u-heal',
  rarity: 'common',
  max: 9999,
  apply: (p) => {
    p.heal(p.stats.maxHp * 0.35);
  },
};

const RARITY_WEIGHTS: Record<Rarity, number> = { common: 58, rare: 31, epic: 11 };

/** Zieht gewichtet `count` verschiedene Upgrades, die noch nicht ausgeschöpft sind. */
export function rollUpgrades(player: Player, count = 3): Upgrade[] {
  const pool = UPGRADES.filter((u) => (player.upgrades[u.id] ?? 0) < u.max);
  const result: Upgrade[] = [];
  while (result.length < count && pool.length > 0) {
    let total = 0;
    for (const u of pool) total += RARITY_WEIGHTS[u.rarity];
    let r = Math.random() * total;
    let pickIdx = 0;
    for (let i = 0; i < pool.length; i++) {
      r -= RARITY_WEIGHTS[pool[i].rarity];
      if (r <= 0) {
        pickIdx = i;
        break;
      }
    }
    result.push(pool[pickIdx]);
    pool.splice(pickIdx, 1);
  }
  while (result.length < count) result.push(FALLBACK);
  return result;
}
