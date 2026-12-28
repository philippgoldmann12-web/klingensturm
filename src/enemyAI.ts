import * as THREE from 'three';
import type { Enemy, EnemyType } from './enemies';
import type { Game } from './game';
import { clamp, damp, lerp, TAU } from './math';
import { GelMaterial, WORM_REST } from './enemyModelsNew';

/**
 * Verhalten der neuen Gegner. Jeder hat einen eigenen Kniff, der das Spiel
 * verändert – keine umgefärbten Grunts:
 *
 *  Pulverzecke   – explodiert, die Explosion trifft auch andere Gegner (Kettenreaktion)
 *  Gierschlund   – tarnt sich als Erfahrungskristalle und schnappt zu
 *  Lichtschütze  – Laser zielt, rastet ein, feuert; Säulen blocken
 *  Gallertmutter – teilt sich zweimal beim Tod
 *  Kettenbrüder  – zwei Brüder, eine glühende Kette dazwischen; stirbt einer, rast der andere
 *  Grabwurm      – unterirdisch unverwundbar, bricht unter dir hervor
 *  Kriegstrommler– jeder vierte Schlag peitscht die Horde auf (schneller, gepanzert)
 *  Schlundauge   – zieht dich an und frisst deine Erfahrung (gibt sie beim Tod zurück)
 *  Seelenhirte   – erweckt Gefallene als Wiedergänger
 *  Goldwichtel   – flieht mit einem Schatz und verschwindet nach Sekunden
 */

export interface AICtx {
  px: number;
  pz: number;
  dist: number;
  nx: number;
  nz: number;
  reeling: boolean;
  statusSpeed: number;
  all: Enemy[];
}

/** Bewegungswunsch eines Verhaltens (ersetzt das normale Verfolgen) */
export interface Steer {
  mx: number;
  mz: number;
  speed: number;
  /** normaler Nahkampfangriff erlaubt */
  attack: boolean;
  /** Blickrichtung (sonst zum Spieler) */
  face?: number;
}

export interface Behaviour {
  init?(e: Enemy, scene: THREE.Scene): void;
  /** pro Frame; void = normales Verfolgen + Nahkampf */
  think?(e: Enemy, dt: number, game: Game, c: AICtx): Steer | void;
  /** true = eigene Animation erledigt */
  animate?(e: Enemy, dt: number, dist: number): boolean;
  /** Beiwerk zeichnen (Laser, Kette, Erdhügel …), ohne zu denken – so steht es auch bei Koop-Gästen */
  show?(e: Enemy, dt: number, game: Game): void;
  onDeath?(e: Enemy, game: Game): void;
  /** nach jedem Treffer (Gegner lebt noch) */
  onHit?(e: Enemy, game: Game, dmg: number): void;
  /** aus der Tarnung reißen */
  wake?(e: Enemy, game: Game): void;
  threatens?(e: Enemy, px: number, pz: number): boolean;
}

/** Steckbrief für die Einblendung beim ersten Auftauchen */
export interface EnemyInfo {
  name: string;
  tip: string;
  icon: string;
  color: string;
}

export const ENEMY_INFO: Partial<Record<EnemyType, EnemyInfo>> = {
  tick: { name: 'Pulverzecke', tip: 'Explodiert neben dir – erledige sie mitten in der Horde, dann reißt sie alle mit.', icon: 'e-tick', color: '#ff8a1a' },
  mimic: { name: 'Gierschlund', tip: 'Nicht jeder Kristall ist echt. Er gibt aber einen Haufen Erfahrung.', icon: 'e-mimic', color: '#ffd36e' },
  sniper: { name: 'Lichtschütze', tip: 'Wenn der Laser weiß wird: ausweichen oder hinter eine Säule.', icon: 'e-sniper', color: '#ff3344' },
  slime: { name: 'Gallertmutter', tip: 'Teilt sich zweimal. Flächenschaden ist dein Freund.', icon: 'e-slime', color: '#7dff6a' },
  chain: { name: 'Kettenbrüder', tip: 'Die glühende Kette brennt. Stirbt ein Bruder, rast der andere.', icon: 'e-chain', color: '#ff6a2a' },
  worm: { name: 'Grabwurm', tip: 'Unter der Erde unverwundbar. Achte auf die Erdspur – und weich aus, wenn der Boden bebt.', icon: 'e-worm', color: '#d8a070' },
  drummer: { name: 'Kriegstrommler', tip: 'Jeder vierte Schlag macht die Horde schneller und härter. Bring die Trommel zum Schweigen!', icon: 'e-drummer', color: '#e0582a' },
  eye: { name: 'Schlundauge', tip: 'Zieht dich an und frisst deine Erfahrung. Töte es – dann bekommst du alles zurück, mit Zinsen.', icon: 'e-eye', color: '#b06aff' },
  shepherd: { name: 'Seelenhirte', tip: 'Erweckt Gefallene als Wiedergänger. Er ist zerbrechlich – geh direkt auf ihn los.', icon: 'e-shepherd', color: '#6affd8' },
  goblin: { name: 'Goldwichtel', tip: 'Flieht mit einem Schatz und verschwindet gleich. Jag ihn!', icon: 'e-goblin', color: '#ffd040' },
};

// ----------------------------------------------------------------- Helfer
const S: Steer = { mx: 0, mz: 0, speed: 0, attack: false };
function steer(mx: number, mz: number, speed: number, attack: boolean, face?: number): Steer {
  S.mx = mx;
  S.mz = mz;
  S.speed = speed;
  S.attack = attack;
  S.face = face;
  return S;
}
const STOP = (attack = false, face?: number) => steer(0, 0, 0, attack, face);

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();

/** Abstand halten: zu nah → weg, zu weit → hin, sonst seitlich kreisen */
function kite(e: Enemy, c: AICtx, minD: number, maxD: number, strafe = 0.45): Steer {
  const m = e.mem;
  m.strafeT = (m.strafeT ?? Math.random() * 2) - 1 / 60;
  if (m.strafeT <= 0) {
    m.strafeT = 2 + Math.random() * 2.5;
    m.strafeDir = Math.random() < 0.5 ? -1 : 1;
  }
  const sd = m.strafeDir ?? 1;
  if (c.dist < minD) return steer(-c.nx, -c.nz, e.speed * 0.85, false);
  if (c.dist > maxD) return steer(c.nx, c.nz, e.speed, false);
  return steer(-c.nz * sd, c.nx * sd, e.speed * strafe, false);
}

/** Wie weit reicht eine Sichtlinie, bevor ein Hindernis sie blockt? */
function sightLength(game: Game, ax: number, az: number, dx: number, dz: number, max: number): number {
  const step = 0.45;
  for (let t = 1.2; t < max; t += step) {
    if (!game.world.isFree(ax + dx * t, az + dz * t, 0.05)) return t;
  }
  return max;
}

/** Abstand eines Punktes zur Strecke a→b in der Ebene (und Position entlang 0..1) */
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): [number, number] {
  const vx = bx - ax;
  const vz = bz - az;
  const l2 = vx * vx + vz * vz || 1e-6;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / l2, 0, 1);
  return [Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), t];
}

function additive(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
}

function coreMat(e: Enemy): THREE.MeshStandardMaterial | null {
  return (e.parts.core?.material as THREE.MeshStandardMaterial | undefined) ?? null;
}

function chest(e: Enemy, out: THREE.Vector3, k = 0.55): THREE.Vector3 {
  return out.set(e.pos.x, e.pos.y + e.height * k, e.pos.z);
}

// ========================================================= 1 Pulverzecke
const FUSE = 0.75;
const TICK_R = 3.3;

function tickBoom(e: Enemy, game: Game, byDeath: boolean): void {
  if (e.mem.boomed) return;
  e.mem.boomed = true;
  const p = _a.copy(e.pos);
  game.effects.explosion(p, TICK_R, 0xff7a1a, 'fire');
  game.effects.decals.add('scorch', p.x, p.z, TICK_R * 1.6, { color: 0x140a04, opacity: 0.7, life: 9 });
  game.audio.explosion(0.95);
  const pd = Math.hypot(game.player.pos.x - p.x, game.player.pos.z - p.z);
  game.shake(clamp(0.7 - pd * 0.03, 0.15, 0.7));
  for (const h of game.heroes) {
    if (Math.hypot(h.pos.x - p.x, h.pos.z - p.z) < TICK_R + 0.3) h.takeDamage(e.damage * (byDeath ? 0.55 : 1), game, e);
  }
  // wer selbst zündet, lässt den Boden brennen
  if (!byDeath) game.bosses.hazards.pool({ x: p.x, z: p.z, r: 2.4, life: 3.5, damage: e.damage * 0.3, color: 0xff7a1a, owner: null });
  // Kettenreaktion: trifft alle anderen Gegner im Umkreis
  const hit: Enemy[] = [];
  for (const o of game.enemies.list) {
    if (o === e || o.gone) continue;
    const d = Math.hypot(o.pos.x - p.x, o.pos.z - p.z);
    if (d < TICK_R + o.radius) hit.push(o);
  }
  for (const o of hit) {
    const d = Math.hypot(o.pos.x - p.x, o.pos.z - p.z) || 0.01;
    const fall = 1 - clamp(d / (TICK_R + o.radius), 0, 1) * 0.45;
    // andere Zecken gehen leicht verzögert hoch – sichtbare Kettenreaktion
    if (o.type === 'tick') {
      o.mem.chainDelay = 0.09 + Math.random() * 0.05;
      continue;
    }
    game.damageEnemy(o, e.damage * 2.6 * fall, false, (o.pos.x - p.x) / d, (o.pos.z - p.z) / d, 14, 'bow', {
      kind: 'blunt',
      color: 0xff8a2a,
      launch: 7,
      heavy: true,
      power: 1,
    });
  }
  if (!e.dead) e.vanish();
  else {
    e.group.visible = false;
    e.corpseLife = 0.02;
  }
}

const tick: Behaviour = {
  think(e, dt, game, c) {
    const m = e.mem;
    if (m.chainDelay !== undefined) {
      m.chainDelay -= dt;
      if (m.chainDelay <= 0) tickBoom(e, game, true);
      return STOP();
    }
    if (m.fuse !== undefined) {
      m.fuse -= dt;
      m.beep = (m.beep ?? 0) - dt;
      const k = 1 - m.fuse / FUSE;
      if (m.beep <= 0) {
        m.beep = lerp(0.17, 0.045, k);
        game.audio.tickBeep(k);
      }
      if (m.fuse <= 0) tickBoom(e, game, false);
      return STOP();
    }
    if (!c.reeling && c.dist < 2.3) {
      m.fuse = FUSE;
      game.effects.telegraph(e.pos, TICK_R, FUSE, 0xff6a1a);
      return STOP();
    }
    // flinkes Zickzack-Krabbeln
    const side = Math.sin(e.time * 6.5 + e.id) * 0.6;
    let mx = c.nx - c.nz * side;
    let mz = c.nz + c.nx * side;
    const l = Math.hypot(mx, mz) || 1;
    mx /= l;
    mz /= l;
    return steer(mx, mz, e.speed, false, Math.atan2(mx, mz));
  },
  animate(e) {
    const p = e.parts;
    const t = e.time;
    const fuse = e.mem.fuse;
    const k = fuse !== undefined ? 1 - fuse / FUSE : 0;
    const gait = Math.sin(t * 26);
    if (p.legL) p.legL.rotation.x = gait * 0.45;
    if (p.legR) p.legR.rotation.x = -gait * 0.45;
    if (p.torso) {
      const sw = 1 + k * 0.35 + (fuse !== undefined ? Math.sin(t * 60) * 0.04 : Math.sin(t * 5) * 0.03);
      p.torso.scale.set(sw, sw, sw);
    }
    p.visual.position.y = fuse !== undefined ? 0 : Math.abs(gait) * 0.04;
    const cm = coreMat(e);
    if (cm) {
      const blink = fuse !== undefined ? (Math.sin(t * lerp(20, 70, k)) > 0 ? 5 + k * 6 : 0.6) : 1.2 + Math.sin(t * 4) * 0.5;
      cm.emissiveIntensity = blink;
    }
    return true;
  },
  onDeath(e, game) {
    tickBoom(e, game, true);
  },
};

// ========================================================= 2 Gierschlund
let decoyGeo: THREE.OctahedronGeometry | null = null;
let decoyMat: THREE.MeshBasicMaterial | null = null;

function wakeMimic(e: Enemy, game: Game): void {
  if (!e.dormant) return;
  e.dormant = false;
  e.mem.revealT = 0.5;
  e.parts.visual.visible = true;
  e.blob.visible = true;
  const decoy = e.mem.decoy as THREE.Group | undefined;
  if (decoy) decoy.visible = false;
  const p = chest(e, _a, 0.5);
  game.effects.burst(p, 0xffd36e, 26, 7, { up: 0.8, life: 0.6, size: 0.16 });
  game.effects.explosion(e.pos, 2.2, 0xffd36e, 'light');
  game.effects.glint(p.x, p.y + 0.4, p.z, 0xffe9a8, 3, 0.3);
  game.audio.mimicReveal();
  game.shake(0.35);
  e.squash = -0.3;
  e.squashV = 4;
  e.attackCdT = 0.35;
  game.introduce('mimic');
}

const mimic: Behaviour = {
  init(e, scene) {
    e.dormant = true;
    e.parts.visual.visible = false;
    e.blob.visible = false;
    if (!decoyGeo || !decoyMat) {
      decoyGeo = new THREE.OctahedronGeometry(0.17, 0);
      decoyMat = additive(0xffd36e);
    }
    const g = new THREE.Group();
    const n = 5;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(decoyGeo, decoyMat);
      m.userData.shared = true;
      const a = (i / n) * TAU + Math.random() * 0.4;
      const r = i === 0 ? 0 : 0.35 + Math.random() * 0.25;
      m.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      m.userData.phase = Math.random() * TAU;
      g.add(m);
    }
    g.position.set(e.pos.x, e.pos.y + 0.75, e.pos.z);
    scene.add(g);
    e.extras.push(g);
    e.mem.decoy = g;
  },
  think(e, dt, game, c) {
    if (e.dormant) {
      mimic.show!(e, dt, game);
      // die Gier verrät ihn: wer zu nah kommt, wird gebissen
      if (c.dist < 3.3) wakeMimic(e, game);
      return STOP();
    }
    if (e.mem.revealT > 0) {
      e.mem.revealT -= dt;
      return STOP();
    }
    // Sprungangriff aus mittlerer Distanz
    e.mem.pounceCd = (e.mem.pounceCd ?? 1) - dt;
    if (e.mem.pounceT > 0) {
      e.mem.pounceT -= dt;
      return steer(e.mem.px, e.mem.pz, e.speed * 2.6, true);
    }
    if (!c.reeling && e.mem.pounceCd <= 0 && c.dist > 3.5 && c.dist < 9) {
      e.mem.pounceCd = 2.6;
      e.mem.pounceT = 0.32;
      e.mem.px = c.nx;
      e.mem.pz = c.nz;
      e.vy = 6;
      e.airborne = true;
      e.airY = 0.02;
      game.audio.enemySwing();
    }
  },
  animate(e, dt, dist) {
    const p = e.parts;
    const t = e.time;
    if (e.dormant) return true;
    e.walkPhase += dt * 14;
    const g = Math.sin(e.walkPhase);
    const moving = dist > e.cfg.attackRange;
    const amp = moving ? 0.55 : 0.15;
    if (p.legL) p.legL.rotation.x = g * amp;
    if (p.legR) p.legR.rotation.x = -g * amp;
    if (p.shinL) p.shinL.rotation.x = -g * amp;
    if (p.shinR) p.shinR.rotation.x = g * amp;
    // Kiefer: weit auf beim Ausholen und beim Enthüllen
    if (p.head) {
      const open = e.mem.revealT > 0 ? 1.1 : e.action === 'windup' ? 1.0 : e.strikeT > 0 ? 0 : 0.28 + Math.sin(t * 9) * 0.08;
      p.head.rotation.x = damp(p.head.rotation.x, -open, 18, dt);
    }
    if (p.tail) {
      p.tail.rotation.y = Math.sin(t * 7) * 0.4;
      p.tail.rotation.x = 0.2 + Math.sin(t * 5) * 0.2;
    }
    p.visual.position.y = moving ? Math.abs(Math.cos(e.walkPhase)) * 0.12 : 0;
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = 1.4 + Math.sin(t * 6) * 0.5;
    return true;
  },
  show(e, dt) {
    const g = e.mem.decoy as THREE.Group;
    g.visible = e.dormant && !e.dead;
    if (!g.visible) return;
    g.position.set(e.pos.x, e.pos.y + 0.75, e.pos.z);
    for (const ch of g.children) {
      const ph = ch.userData.phase as number;
      ch.position.y = Math.sin(e.time * 3 + ph) * 0.14;
      ch.rotation.y += dt * 2.6;
      ch.rotation.x = Math.sin(e.time * 2 + ph) * 0.4;
    }
  },
  wake: wakeMimic,
  onDeath(e, game) {
    const p = chest(e, _a, 0.5);
    game.effects.burst(p, 0xffd36e, 34, 9, { up: 1, life: 0.8, size: 0.18 });
    game.pickups.spawnXpBurst(e.pos, Math.round(e.xpValue * 0.6), 8);
    game.audio.coins();
  },
};

// ========================================================= 3 Lichtschütze
const SNIPE_AIM = 1.55;
const SNIPE_LOCK = 0.42;

/** Zeichnet den Strahl vom Auge zum Zielpunkt und liefert sein Ende */
function snipeBeam(e: Enemy, game: Game, width: number, color: number, alpha: number): THREE.Vector3 {
  const m = e.mem;
  const beam = m.beam as THREE.Mesh;
  const dot = m.dot as THREE.Mesh;
  const eye = _snipe.set(e.pos.x, e.pos.y + 2.12, e.pos.z);
  const dir = _c.subVectors(m.aim as THREE.Vector3, eye).normalize();
  // Sichtlinie in der Ebene prüfen (Säulen blocken)
  const flat = Math.hypot(dir.x, dir.z) || 1e-4;
  const hx = dir.x / flat;
  const hz = dir.z / flat;
  const reach = sightLength(game, eye.x, eye.z, hx, hz, 46);
  const L = reach / Math.max(0.2, Math.hypot(dir.x, dir.z));
  const end = (m.end as THREE.Vector3).copy(eye).addScaledVector(dir, L);
  const ground = game.world.heightAt(end.x, end.z);
  if (end.y < ground) {
    // trifft den Boden früher
    const k = (eye.y - ground) / Math.max(0.01, eye.y - end.y);
    end.lerpVectors(eye, end, clamp(k, 0, 1));
  }
  beam.position.copy(eye);
  beam.lookAt(end);
  beam.scale.set(width, width, eye.distanceTo(end));
  (beam.material as THREE.MeshBasicMaterial).color.setHex(color);
  (beam.material as THREE.MeshBasicMaterial).opacity = alpha;
  beam.visible = true;
  dot.position.copy(end);
  dot.scale.setScalar(width * 6 + 0.4);
  (dot.material as THREE.MeshBasicMaterial).color.setHex(color);
  dot.visible = true;
  return end;
}
const _snipe = new THREE.Vector3();

const sniper: Behaviour = {
  init(e, scene) {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, 0.5);
    const mat = additive(0xff2a3a, 0.9);
    const beam = new THREE.Mesh(geo, mat);
    beam.visible = false;
    beam.frustumCulled = false;
    beam.renderOrder = 6;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), additive(0xff4a5a, 1));
    dot.visible = false;
    dot.renderOrder = 6;
    scene.add(beam, dot);
    e.extras.push(beam, dot);
    e.mem.beam = beam;
    e.mem.dot = dot;
    e.mem.phase = 'move';
    e.mem.t = 1.5 + Math.random() * 2;
    e.mem.aim = new THREE.Vector3();
    e.mem.end = new THREE.Vector3();
  },
  think(e, dt, game, c) {
    const m = e.mem;
    const beam = m.beam as THREE.Mesh;
    const dot = m.dot as THREE.Mesh;
    const aim = m.aim as THREE.Vector3;
    const eye = _a.set(e.pos.x, e.pos.y + 2.12, e.pos.z);
    const target = _b.set(game.player.pos.x, game.player.pos.y + 1.1, game.player.pos.z);
    m.t -= dt;
    m.flashT = Math.max(0, (m.flashT ?? 0) - dt);

    const drawBeam = (width: number, color: number, alpha: number) => snipeBeam(e, game, width, color, alpha);

    // Schuss ausklingen lassen
    if (m.phase === 'cool' && m.flashT > 0) {
      const k = m.flashT / 0.3;
      drawBeam(0.05 + k * 0.32, 0xffe0e6, k);
    } else if (m.phase === 'cool' || m.phase === 'move') {
      beam.visible = false;
      dot.visible = false;
    }

    // Treffer unterbrechen das Zielen (nicht mehr, wenn er eingerastet ist)
    if (m.phase === 'aim' && e.staggerT > 0) {
      m.phase = 'cool';
      m.t = 1.1;
      beam.visible = false;
      dot.visible = false;
    }

    if (m.phase === 'move' || m.phase === 'cool') {
      if (m.t <= 0) {
        if (m.phase === 'cool') {
          m.phase = 'move';
          m.t = 0.4 + Math.random() * 0.8;
        } else if (c.dist < 36 && !c.reeling) {
          const flat = Math.hypot(target.x - eye.x, target.z - eye.z);
          const clear = sightLength(game, eye.x, eye.z, (target.x - eye.x) / flat, (target.z - eye.z) / flat, flat) >= flat - 0.5;
          if (clear) {
            m.phase = 'aim';
            m.t = SNIPE_AIM;
            aim.copy(target).add(_d.set((Math.random() - 0.5) * 4, 0.5, (Math.random() - 0.5) * 4));
            game.audio.laserCharge();
          } else m.t = 0.35;
        }
      }
      return kite(e, c, 13, 24, 0.4);
    }

    if (m.phase === 'aim') {
      // Zielpunkt folgt dem Spieler mit Verzögerung
      const k = 1 - Math.exp(-3.4 * dt);
      aim.lerp(target, k);
      const pulse = 0.5 + Math.sin(e.time * 30) * 0.15;
      drawBeam(0.022, 0xff2a3a, 0.55 + pulse * 0.3);
      if (m.t <= SNIPE_LOCK) {
        m.phase = 'lock';
        game.audio.laserLock();
        // ab Welle 5 sperren zwei Seitenstrahlen den Ausweg
        if (game.wave >= 5) {
          const yaw = Math.atan2(aim.x - eye.x, aim.z - eye.z);
          for (const side of [-0.24, 0.24]) {
            game.bosses.hazards.line({ owner: e, x: e.pos.x, z: e.pos.z, yaw: yaw + side, length: 30, width: 1, delay: SNIPE_LOCK, color: 0xff3a4a, damage: e.damage * 0.7 });
          }
        }
      }
      return STOP(false, Math.atan2(aim.x - eye.x, aim.z - eye.z));
    }

    if (m.phase === 'lock') {
      const blink = Math.sin(e.time * 70) > 0 ? 1 : 0.55;
      drawBeam(0.05, 0xfff0f4, blink);
      if (m.t <= 0) {
        const end = drawBeam(0.38, 0xffffff, 1);
        // getroffen? (Abstand der Helden zur Strahlstrecke)
        for (const h of game.heroes) {
          const [d, along] = segDist(h.pos.x, h.pos.z, eye.x, eye.z, end.x, end.z);
          const yAt = lerp(eye.y, end.y, along);
          if (d < 0.8 && Math.abs(yAt - (h.pos.y + 1)) < 1.6) h.takeDamage(e.damage, game, e);
        }
        game.effects.sparks(end, -(end.x - eye.x), 0.6, -(end.z - eye.z), 0xff8a9a, 16, 9, 0.9);
        game.effects.explosion(end, 1.1, 0xff4a5a, 'light');
        game.effects.decals.add('scorch', end.x, end.z, 1.4, { color: 0x1a0508, opacity: 0.6, life: 6 });
        game.effects.flashLight(eye, 0xff4a5a, 40, 12, 0.18);
        game.audio.laserFire();
        game.shake(clamp(0.45 - c.dist * 0.012, 0.08, 0.45));
        m.phase = 'cool';
        m.t = 2.4 + Math.random() * 1.2;
        m.flashT = 0.3;
        e.strikeT = 0.24;
      }
      return STOP(false, Math.atan2(aim.x - eye.x, aim.z - eye.z));
    }
  },
  show(e, _dt, game) {
    const m = e.mem;
    if (m.phase === 'aim') snipeBeam(e, game, 0.022, 0xff2a3a, 0.7 + Math.sin(e.time * 30) * 0.05);
    else if (m.phase === 'lock') snipeBeam(e, game, 0.05, 0xfff0f4, Math.sin(e.time * 70) > 0 ? 1 : 0.55);
    else if (m.phase === 'cool' && m.flashT > 0) snipeBeam(e, game, 0.05 + (m.flashT / 0.3) * 0.32, 0xffe0e6, m.flashT / 0.3);
    else (m.beam as THREE.Mesh).visible = (m.dot as THREE.Mesh).visible = false;
  },
  threatens(e, px, pz) {
    const m = e.mem;
    if (m.phase !== 'lock' || m.t > 0.28) return false;
    const end = m.end as THREE.Vector3;
    const [d] = segDist(px, pz, e.pos.x, e.pos.z, end.x, end.z);
    return d < 1.6;
  },
  animate(e, dt) {
    const p = e.parts;
    const t = e.time;
    p.visual.position.y = 0.04 + Math.sin(t * 2) * 0.04;
    const m = e.mem;
    const aiming = m.phase === 'aim' || m.phase === 'lock';
    if (p.armR) p.armR.rotation.x = damp(p.armR.rotation.x, aiming ? -1.45 : -0.4 + Math.sin(t * 1.4) * 0.05, 10, dt);
    if (p.armL) p.armL.rotation.x = damp(p.armL.rotation.x, aiming ? -1.25 : -0.3, 10, dt);
    if (p.spin) p.spin.rotation.z = t * (aiming ? 9 : 1.5);
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = aiming ? (m.phase === 'lock' ? 9 : 3 + (1 - m.t / SNIPE_AIM) * 4) : 1.4;
    return true;
  },
};

// ======================================================== 4 Gallertmutter
const slime: Behaviour = {
  init(e) {
    e.parts.visual.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m instanceof GelMaterial && !e.mats.includes(m)) e.mats.push(m);
    });
  },
  think(e, dt, _game, c) {
    const m = e.mem;
    m.hop = (m.hop ?? Math.random()) + dt / (0.78 - e.gen * 0.12);
    const ph = m.hop % 1;
    // sprungweise: kurzer Satz, dann sammeln
    const jumping = ph < 0.5;
    const k = jumping ? Math.sin((ph / 0.5) * Math.PI) : 0;
    e.hoverY = k * (0.75 - e.gen * 0.15);
    m.squish = jumping ? -k * 0.18 : Math.sin(((ph - 0.5) / 0.5) * Math.PI) * 0.16;
    // jeder dritte Aufprall hinterlässt eine ätzende Lache
    if (e.gen === 0 && m.wasJumping && !jumping) {
      m.lands = (m.lands ?? 0) + 1;
      if (m.lands % 3 === 0) _game.bosses.hazards.pool({ x: e.pos.x, z: e.pos.z, r: 1.9, life: 4, damage: e.damage * 0.6, color: 0x5ae04a, owner: null });
    }
    m.wasJumping = jumping;
    const close = c.dist < e.cfg.attackRange * e.group.scale.x + 0.6;
    if (close) return STOP(true);
    return steer(c.nx, c.nz, jumping ? e.speed * 2.1 : 0, true);
  },
  animate(e) {
    const p = e.parts;
    const q = e.mem.squish ?? 0;
    if (p.torso) p.torso.scale.set(1 + q * 0.7, 1 - q, 1 + q * 0.7);
    if (p.head) p.head.position.y = (p.head.userData.baseY ??= p.head.position.y) * (1 - q * 0.8);
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = 1.6 + Math.sin(e.time * 4) * 0.5;
    return true;
  },
  onDeath(e, game) {
    const p = chest(e, _a, 0.4);
    game.effects.burst(p, 0x7dff6a, 22, 6, { up: 0.6, life: 0.6, size: 0.2 });
    game.effects.decals.add('splat', e.pos.x, e.pos.z, 2.2 * e.group.scale.x + 0.6, { color: 0x3a9a2a, opacity: 0.8, life: 10 });
    game.audio.slimeSplit();
    e.group.visible = false;
    e.corpseLife = 0.02;
    if (e.gen >= 2) return;
    const dx = e.pos.x - game.player.pos.x;
    const dz = e.pos.z - game.player.pos.z;
    const l = Math.hypot(dx, dz) || 1;
    const sx = -dz / l;
    const sz = dx / l;
    for (const side of [-1, 1]) {
      const pos = new THREE.Vector3(e.pos.x + sx * side * e.radius * 0.7, e.pos.y, e.pos.z + sz * side * e.radius * 0.7);
      const child = game.spawnEnemyAt('slime', pos, { gen: e.gen + 1 }, false);
      child.spawnT = 0.32;
      child.kb.set(sx * side * 7 + (dx / l) * 2, 0, sz * side * 7 + (dz / l) * 2);
      child.vy = 7;
      child.airborne = true;
      child.airY = 0.02;
      child.attackCdT = 0.8;
    }
  },
};

// ======================================================== 5 Kettenbrüder
let chainLinkGeo: THREE.TorusGeometry | null = null;
const CHAIN_LINKS = 22;

function chainEnds(e: Enemy, out: THREE.Vector3): THREE.Vector3 {
  return out.set(e.pos.x, e.pos.y + e.height * 0.56, e.pos.z);
}

function enrage(e: Enemy, game: Game): void {
  e.mem.enraged = true;
  e.speed *= 1.75;
  e.damage *= 1.6;
  e.radius *= 1.2;
  e.height *= 1.2;
  e.group.scale.setScalar(1.2);
  e.baseGlow.setRGB(0.32, 0.04, 0);
  e.attackCdT = 0.2;
  const top = _a.set(e.pos.x, e.pos.y + e.height + 0.4, e.pos.z);
  game.ui.spawnDamageText(top, 'RASEREI!', 'crit');
  game.effects.ring(e.pos, 0xff3a1a, 0.5, 5, 0.5, 0.95);
  game.effects.embers(chest(e, _b), 0xff4a1a, 22, 0.8, 4);
  game.audio.roar();
  game.shake(0.3);
}

function chainMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x2a1a14, emissive: 0xff5a1a, emissiveIntensity: 2.4, roughness: 0.5, metalness: 0.6 });
}

/** Glühkette und Gallerte vorab zeichnen – sonst ruckelt ihr erster Auftritt. */
export function warmupKin(): THREE.Object3D {
  const g = new THREE.Group();
  const chainMesh = new THREE.InstancedMesh(new THREE.TorusGeometry(0.11, 0.032, 5, 10), chainMaterial(), 1);
  g.add(chainMesh, new THREE.Mesh(new THREE.OctahedronGeometry(0.1), new GelMaterial()));
  for (const m of g.children) {
    m.position.y = -40;
    m.frustumCulled = false;
  }
  return g;
}

/** Hängt die glühenden Glieder zwischen die beiden Brüder (Enden in _a und _b) */
function drawChain(e: Enemy, p: Enemy): void {
  const links = e.mem.links as THREE.InstancedMesh;
  const a = chainEnds(e, _a);
  const b = chainEnds(p, _b);
  const dummy = (e.mem.dummy ??= new THREE.Object3D()) as THREE.Object3D;
  const len = a.distanceTo(b);
  const sag = Math.min(0.9, len * 0.08);
  for (let i = 0; i < CHAIN_LINKS; i++) {
    const t = (i + 0.5) / CHAIN_LINKS;
    dummy.position.lerpVectors(a, b, t);
    dummy.position.y -= Math.sin(t * Math.PI) * sag;
    _c.lerpVectors(a, b, t + 0.01);
    _c.y -= Math.sin((t + 0.01) * Math.PI) * sag;
    dummy.lookAt(_c);
    dummy.rotateY(Math.PI / 2);
    dummy.rotateX(i % 2 ? Math.PI / 2 : 0);
    dummy.updateMatrix();
    links.setMatrixAt(i, dummy.matrix);
  }
  links.instanceMatrix.needsUpdate = true;
  links.visible = true;
  (links.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.2 + Math.sin(e.time * 11) * 0.6;
}

const chain: Behaviour = {
  init(e, scene) {
    if (!chainLinkGeo) chainLinkGeo = new THREE.TorusGeometry(0.11, 0.032, 5, 10);
    // die Kette gehört dem „älteren" Bruder (wird beim Paaren festgelegt)
    const mesh = new THREE.InstancedMesh(chainLinkGeo, chainMaterial(), CHAIN_LINKS);
    mesh.userData.shared = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    e.extras.push(mesh);
    e.mem.links = mesh;
  },
  think(e, dt, game, c) {
    const p = e.partner;
    const links = e.mem.links as THREE.InstancedMesh;
    if (p && !p.dead) {
      // Mitte des Paares → Spieler: beide laufen an je einer Seite vorbei,
      // die Kette fegt quer durch den Spieler
      const mx = (e.pos.x + p.pos.x) * 0.5;
      const mz = (e.pos.z + p.pos.z) * 0.5;
      let ax = c.px - mx;
      let az = c.pz - mz;
      const al = Math.hypot(ax, az) || 1;
      ax /= al;
      az /= al;
      const side = e.mem.leader ? 1 : -1;
      const spread = 3.1;
      const tx = c.px - az * side * spread + ax * 2.4;
      const tz = c.pz + ax * side * spread + az * 2.4;
      let dx = tx - e.pos.x;
      let dz = tz - e.pos.z;
      // nicht zu weit auseinander
      const sep = Math.hypot(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
      if (sep > 8.5) {
        dx += (p.pos.x - e.pos.x) * 0.8;
        dz += (p.pos.z - e.pos.z) * 0.8;
      }
      const dl = Math.hypot(dx, dz) || 1;
      // Kette zeichnen + Schaden (nur einer rechnet)
      if (e.mem.leader) {
        drawChain(e, p);
        const a = _a;
        const b = _b;
        e.mem.cd = Math.max(0, (e.mem.cd ?? 0) - dt);
        for (const h of e.mem.cd <= 0 ? game.heroes : []) {
          const [d, t] = segDist(h.pos.x, h.pos.z, a.x, a.z, b.x, b.z);
          if (d >= 0.62 || t <= 0.06 || t >= 0.94 || h.dead) continue;
          e.mem.cd = 0.55;
          h.takeDamage(e.damage * 0.9, game, e);
          _d.set(h.pos.x, h.pos.y + 1, h.pos.z);
          game.effects.sparks(_d, 0, 1, 0, 0xff8a3a, 14, 6, 1);
          game.audio.chainHit();
        }
        if (Math.random() < dt * 9) {
          _d.lerpVectors(a, b, Math.random());
          game.effects.embers(_d, 0xff6a1a, 1, 0.1, 1.2);
        }
      }
      const close = c.dist < e.cfg.attackRange + 0.4;
      if (close) return STOP(true);
      return steer(dx / dl, dz / dl, e.speed, true, Math.atan2(dx, dz));
    }
    if (links.visible) links.visible = false;
    if (p && p.dead && !e.mem.enraged) enrage(e, game);
  },
  show(e) {
    const p = e.partner;
    if (p && !p.dead && e.mem.leader) drawChain(e, p);
    else (e.mem.links as THREE.InstancedMesh).visible = false;
  },
  onDeath(e, game) {
    const p = e.partner;
    if (p && !p.dead) {
      const a = chainEnds(e, _a);
      const b = chainEnds(p, _b);
      _c.lerpVectors(a, b, 0.5);
      game.effects.sparks(_c, 0, 1, 0, 0xffa04a, 30, 9, 1);
      game.audio.chainSnap();
      // die Kette wandert zum Überlebenden, damit sie sauber verschwindet
      (e.mem.links as THREE.InstancedMesh).visible = false;
    }
  },
};

// ============================================================ 6 Grabwurm
const worm: Behaviour = {
  init(e, scene) {
    e.burrowed = true;
    e.parts.visual.visible = false;
    e.blob.visible = false;
    const mound = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 12, 6, 0, TAU, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 }),
    );
    mound.scale.set(1, 0.42, 1.3);
    mound.receiveShadow = true;
    scene.add(mound);
    e.extras.push(mound);
    e.mem.mound = mound;
    e.mem.state = 'under';
    e.mem.t = 0;
    e.mem.target = new THREE.Vector3();
    const v = e.parts.visual;
    e.mem.segs = WORM_REST.map((_, i) => v.getObjectByName(i === 0 ? 'torso' : `seg${i}`)!);
    e.mem.jaws = [0, 1, 2, 3].map((j) => {
      const a = Math.PI / 4 + (j * Math.PI) / 2;
      // Drehachse je Kiefer: positiver Winkel = nach außen aufklappen
      return { o: v.getObjectByName(`jaw${j}`)!, axis: new THREE.Vector3(-Math.sin(a), Math.cos(a), 0) };
    });
    e.mem.open = 0.25;
    e.mem.lunge = 0;
  },
  think(e, dt, game, c) {
    const m = e.mem;
    const mound = m.mound as THREE.Mesh;
    m.t += dt;
    mound.position.set(e.pos.x, e.pos.y - 0.05, e.pos.z);
    mound.rotation.y = e.group.rotation.y;
    if (m.state === 'under') {
      mound.visible = true;
      mound.scale.y = 0.38 + Math.sin(e.time * 18) * 0.05;
      m.dustT = (m.dustT ?? 0) - dt;
      if (m.dustT <= 0) {
        m.dustT = 0.07;
        game.effects.dust(e.pos, 2, 0.7, 0x7a6450, 0.9, 0.5);
        if (Math.random() < 0.22) game.effects.decals.add('crack', e.pos.x, e.pos.z, 1.3, { color: 0x1a120a, opacity: 0.55, life: 4, yaw: Math.random() * TAU });
      }
      if (c.dist < 22) game.audio.rumble();
      if ((c.dist < 1.3 || m.t > 6) && m.t > 1.2) {
        m.state = 'warn';
        m.t = 0;
        (m.target as THREE.Vector3).copy(e.pos);
        game.effects.telegraph(e.pos, 2.5, 0.85, 0xff5a2a);
        game.audio.warn();
      }
      return steer(c.nx, c.nz, e.speed, false);
    }
    if (m.state === 'warn') {
      mound.scale.y = 0.42 + Math.sin(e.time * 40) * 0.12;
      if (Math.random() < dt * 30) game.effects.dust(e.pos, 2, 2.2, 0x8a7460, 1.1, 0.5);
      if (m.t >= 0.85) {
        m.state = 'rise';
        m.t = 0;
        e.burrowed = false;
        e.parts.visual.visible = true;
        e.blob.visible = true;
        mound.visible = false;
        game.effects.explosion(e.pos, 2.5, 0xb08a60, 'earth');
        game.audio.erupt();
        game.shake(0.55);
        for (const h of game.heroes) if (Math.hypot(h.pos.x - e.pos.x, h.pos.z - e.pos.z) < 2.6) h.takeDamage(e.damage, game, e);
        // Gegner in der Nähe fliegen mit hoch
        for (const o of game.enemies.list) {
          if (o === e || o.gone || o.type === 'boss') continue;
          const d = Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z);
          if (d < 2.6) {
            o.vy = Math.max(o.vy, 8 / Math.sqrt(o.mass));
            o.airborne = true;
            o.airY = Math.max(o.airY, 0.02);
          }
        }
      }
      return STOP();
    }
    if (m.state === 'rise') {
      if (m.t >= 0.3) {
        m.state = 'up';
        m.t = 0;
        // schleudert beim Auftauchen Gestein in alle Richtungen
        _b.set(e.pos.x, game.player.pos.y + 1.1, e.pos.z);
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU;
          game.spawnEnemyProjectile(_b, _c.set(Math.sin(a), 0, Math.cos(a)), e.damage * 0.55, 10, 0xd8a070, 0.26);
        }
      }
      return STOP();
    }
    if (m.state === 'up') {
      // verwundbar: Bauch glüht, nimmt mehr Schaden
      e.takenMul = 1.5;
      e.baseGlow.setRGB(0.07 + Math.sin(e.time * 8) * 0.045, 0.008, 0.004);
      if (m.t >= 2.8) {
        m.state = 'sink';
        m.t = 0;
        e.takenMul = 1;
        e.baseGlow.setRGB(0, 0, 0);
        game.effects.dust(e.pos, 8, 1.2, 0x7a6450, 1.2, 0.5);
      }
      return STOP(true);
    }
    if (m.state === 'sink') {
      if (m.t >= 0.5) {
        m.state = 'under';
        m.t = 0;
        e.burrowed = true;
        e.parts.visual.visible = false;
        e.blob.visible = false;
        e.action = 'none';
      }
      return STOP();
    }
  },
  show(e) {
    const m = e.mem;
    const mound = m.mound as THREE.Mesh;
    mound.visible = m.state === 'under' || m.state === 'warn';
    if (!mound.visible) return;
    mound.position.set(e.pos.x, e.pos.y - 0.05, e.pos.z);
    mound.rotation.y = e.group.rotation.y;
    mound.scale.y = m.state === 'warn' ? 0.42 + Math.sin(e.time * 40) * 0.12 : 0.38 + Math.sin(e.time * 18) * 0.05;
  },
  threatens(e, px, pz) {
    if (e.mem.state !== 'warn' || e.mem.t < 0.55) return false;
    return Math.hypot(px - e.pos.x, pz - e.pos.z) < 3;
  },
  animate(e, dt) {
    const p = e.parts;
    const m = e.mem;
    const t = e.time;
    let y = 0;
    if (m.state === 'rise') y = -e.height * (1 - clamp(m.t / 0.3, 0, 1)) ** 2;
    else if (m.state === 'sink') y = -e.height * clamp(m.t / 0.5, 0, 1) ** 2;
    else if (m.state === 'under' || m.state === 'warn') y = -e.height;
    p.visual.position.y = y;
    const windup = e.action === 'windup';
    const rising = m.state === 'rise';
    // Kobra-Haltung: ausholen = zurückbäumen, Biss = nach vorn schnellen
    m.lunge = damp(m.lunge, windup ? -1 : e.strikeT > 0 ? 1.5 : 0, e.strikeT > 0 ? 30 : 9, dt);
    const segs = m.segs as THREE.Object3D[];
    for (let i = 0; i < segs.length; i++) {
      const k = i / (segs.length - 1);
      segs[i].rotation.x = WORM_REST[i] + Math.sin(t * 1.9 - i * 0.65) * 0.055 + m.lunge * (0.04 + k * 0.1);
      segs[i].rotation.z = Math.sin(t * 2.4 - i * 0.8) * 0.085;
    }
    m.open = damp(m.open, rising || windup ? 0.85 : e.strikeT > 0 ? -0.12 : 0.22 + Math.sin(t * 5) * 0.09, e.strikeT > 0 ? 35 : 12, dt);
    for (const j of m.jaws as { o: THREE.Object3D; axis: THREE.Vector3 }[]) j.o.quaternion.setFromAxisAngle(j.axis, m.open);
    if (p.head) p.head.rotation.x = damp(p.head.rotation.x, rising ? -0.7 : -0.1 + Math.sin(t * 3) * 0.07, 12, dt);
    if (p.spin) p.spin.rotation.y = t * (rising || windup ? 14 : 3);
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = windup || rising ? 5 : m.state === 'up' ? 2.4 + Math.sin(t * 8) * 1.2 : 2;
    return true;
  },
  onDeath(e, game) {
    (e.mem.mound as THREE.Mesh).visible = false;
    game.effects.dust(e.pos, 10, 1.4, 0x7a6450, 1.3, 0.5);
  },
};

// ===================================================== 7 Kriegstrommler
const BEAT = 0.56;
const DRUM_R = 13;

const drummer: Behaviour = {
  think(e, dt, game, c) {
    const m = e.mem;
    m.beatT = (m.beatT ?? BEAT) - dt;
    if (m.beatT <= 0 && e.stunT <= 0 && !c.reeling) {
      m.beatT += BEAT;
      m.count = (m.count ?? 0) + 1;
      const strong = m.count % 4 === 0;
      m.hand = m.count % 2;
      m.hitT = 0.12;
      const vol = clamp(1.1 - c.dist / 40, 0.15, 1);
      game.audio.drum(strong, vol);
      const top = _a.set(e.pos.x, e.pos.y + 1.3, e.pos.z);
      // jeder achte Schlag ist ein Donnerschlag: die Druckwelle trifft auch dich
      if (m.count % 8 === 0 && c.dist < 20) {
        game.bosses.hazards.wave({ owner: e, x: e.pos.x, z: e.pos.z, from: 1.5, to: 16, speed: 8, color: 0xff7a2a, damage: e.damage * 1.3 });
        game.audio.bossSlam();
      }
      if (strong) {
        game.effects.ring(e.pos, 0xff7a2a, 0.6, DRUM_R, 0.7, 0.85);
        game.effects.glint(top.x, top.y, top.z, 0xffa04a, 3, 0.25);
        game.effects.embers(top, 0xff6a1a, 10, 0.6, 3);
        for (const o of game.enemies.list) {
          if (o.gone || o.type === 'boss') continue;
          if (Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z) < DRUM_R) o.buffT = Math.max(o.buffT, 2.3);
        }
        if (c.dist < DRUM_R) game.shake(0.12);
      } else {
        game.effects.ring(e.pos, 0xffa04a, 0.4, 2.4, 0.3, 0.5);
      }
    }
    m.hitT = Math.max(0, (m.hitT ?? 0) - dt);
    // bleibt hinter der Front und hält Abstand
    if (c.dist < 3.2) return STOP(true);
    return kite(e, c, 9, 15, 0.35);
  },
  animate(e, dt, dist) {
    e.animateBase(dt, dist);
    const p = e.parts;
    const m = e.mem;
    const hit = (m.hitT ?? 0) / 0.12;
    if (e.action === 'none') {
      const up = -1.5;
      const down = -0.75;
      if (p.armL) p.armL.rotation.x = m.hand === 0 ? lerp(up, down, hit) : up + 0.1;
      if (p.armR) p.armR.rotation.x = m.hand === 1 ? lerp(up, down, hit) : up + 0.1;
      if (p.foreL) p.foreL.rotation.x = -0.9;
      if (p.foreR) p.foreR.rotation.x = -0.9;
    }
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = 0.8 + hit * ((m.count ?? 0) % 4 === 0 ? 6 : 2);
    return true;
  },
};

// ======================================================== 8 Schlundauge
/** Der Sog des Schlundauges am eigenen Helden (im Koop bei jedem Mitspieler selbst) */
export function eyePull(e: Enemy, dt: number, game: Game): void {
  const pl = game.player;
  const m = e.mem;
  if (pl.dead || game.supers.active) return;
  const eyeP = _eye.set(e.pos.x, e.pos.y + 2.4, e.pos.z);
  let dx = eyeP.x - pl.pos.x;
  let dz = eyeP.z - pl.pos.z;
  const d = Math.hypot(dx, dz) || 1;
  if (game.coop && d > 24) return;
  dx /= d;
  dz /= d;
  if (d > 1.6) {
    const pull = 3.8 * clamp(1.25 - d / 24, 0.35, 1) * (pl.dashT > 0 ? 0.25 : 1);
    pl.pos.x += dx * pull * dt;
    pl.pos.z += dz * pull * dt;
    game.world.resolve(pl.pos, 0.45);
  }
  m.fxT = (m.fxT ?? 0) - dt;
  if (m.fxT <= 0) {
    m.fxT = 0.05;
    const a = Math.random() * TAU;
    const r = 2 + Math.random() * 3;
    _c.set(pl.pos.x + Math.cos(a) * r, pl.pos.y + 0.4 + Math.random() * 1.6, pl.pos.z + Math.sin(a) * r);
    _d.subVectors(eyeP, _c).normalize();
    game.effects.sparks(_c, _d.x, _d.y, _d.z, 0xc08aff, 2, 14, 0.15);
    if (Math.random() < 0.3) game.effects.ring(eyeP, 0x9a5aff, 4.5, 0.4, 0.35, 0.6);
  }
}

/** Das Schlundauge frisst Erfahrung, die am Boden liegt */
export function eyeFeed(e: Enemy, dt: number, game: Game): void {
  const m = e.mem;
  const got = game.pickups.drain(_eye.set(e.pos.x, e.pos.y + 2.4, e.pos.z), 11, dt);
  if (got <= 0) return;
  m.stolen = (m.stolen ?? 0) + got;
  m.gulpT = 0.2;
  e.group.scale.setScalar(1 + Math.min(0.45, m.stolen / 260));
  if (!m.toldSteal && m.stolen > 4) {
    m.toldSteal = true;
    game.ui.spawnDamageText(_b.set(e.pos.x, e.pos.y + e.height + 0.5, e.pos.z), 'FRISST XP!', 'label');
  }
}

/** …und gibt sie mit Zinsen zurück */
export function eyeReturn(e: Enemy, game: Game): void {
  const stolen = (e.mem.stolen as number) ?? 0;
  if (stolen <= 0) return;
  const back = Math.round(stolen * 1.5);
  game.pickups.spawnXpBurst(_a.set(e.pos.x, e.pos.y + 2, e.pos.z), back, 10);
  game.ui.spawnDamageText(_b.set(e.pos.x, e.pos.y + 3.4, e.pos.z), `+${back} XP`, 'heal');
  game.effects.burst(_a, 0xffd36e, 24, 7, { up: 0.5, life: 0.7, size: 0.16 });
}
const _eye = new THREE.Vector3();

const eye: Behaviour = {
  init(e) {
    e.mem.vortexCd = 3 + Math.random() * 2;
    e.mem.stolen = 0;
  },
  think(e, dt, game, c) {
    const m = e.mem;
    e.hoverY = 1.9 + Math.sin(e.time * 1.6) * 0.25;
    const eyeP = _a.set(e.pos.x, e.pos.y + 2.4, e.pos.z);
    // frisst freie Erfahrungskristalle (im Koop hat jeder seine eigenen)
    if (!game.coop) eyeFeed(e, dt, game);
    m.gulpT = Math.max(0, (m.gulpT ?? 0) - dt);
    m.vortexCd -= dt;
    if (m.vortexT > 0) {
      m.vortexT -= dt;
      if (!game.coop) eyePull(e, dt, game);
      // nach dem Sog spuckt es alles wieder aus
      if (m.vortexT <= 0) {
        const n = game.wave >= 10 ? 18 : 12;
        const off = Math.random() * TAU;
        _b.set(e.pos.x, game.player.pos.y + 1.1, e.pos.z);
        for (let i = 0; i < n; i++) {
          const a = off + (i / n) * TAU;
          game.spawnEnemyProjectile(_b, _c.set(Math.sin(a), 0, Math.cos(a)), e.damage * 1.3, 9, 0xc08aff, 0.24);
        }
        game.audio.shatter();
      }
      return STOP();
    }
    if (m.vortexCd <= 0 && c.dist < 22 && !c.reeling) {
      m.vortexCd = 6.5 + Math.random() * 2;
      m.vortexT = 2.3;
      game.audio.vortex();
      game.effects.glint(eyeP.x, eyeP.y, eyeP.z, 0xc08aff, 4, 0.4);
    }
    return kite(e, c, 7, 13, 0.35);
  },
  animate(e, dt) {
    const p = e.parts;
    const t = e.time;
    const m = e.mem;
    const vortex = m.vortexT > 0;
    p.visual.position.y = 0;
    if (p.tail) {
      p.tail.rotation.y = t * (vortex ? 5 : 0.8);
      p.tail.rotation.x = Math.sin(t * 2.2) * 0.12;
    }
    if (p.head) {
      // Lid blinzelt, beim Sog weit offen
      const blink = !vortex && Math.sin(t * 0.7 + e.id) > 0.985 ? 0.15 : 1;
      p.head.scale.y = damp(p.head.scale.y, blink, 30, dt);
    }
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = vortex ? 7 + Math.sin(t * 25) * 2 : 1.8 + (m.gulpT ?? 0) * 18;
    if (p.core) p.core.scale.setScalar(vortex ? 1.35 + Math.sin(t * 20) * 0.08 : 1);
    return true;
  },
  onDeath(e, game) {
    e.hoverY = 0;
    if (!game.coop) eyeReturn(e, game);
    game.effects.explosion(_a.set(e.pos.x, e.pos.y + 2, e.pos.z), 2.4, 0xb06aff, 'shock');
  },
};

// ====================================================== 9 Seelenhirte
const shepherd: Behaviour = {
  init(e) {
    e.mem.castCd = 2.5 + Math.random() * 1.5;
    e.mem.sites = [];
  },
  think(e, dt, game, c) {
    const m = e.mem;
    m.castCd -= dt;
    const staff = _a.set(e.pos.x + Math.sin(e.group.rotation.y + 0.6) * 0.5, e.pos.y + 3.0, e.pos.z + Math.cos(e.group.rotation.y + 0.6) * 0.5);
    if (m.castT > 0) {
      m.castT -= dt;
      m.fxT = (m.fxT ?? 0) - dt;
      if (m.fxT <= 0) {
        m.fxT = 0.12;
        for (const s of m.sites as THREE.Vector3[]) {
          _b.set(s.x, s.y + 0.3, s.z);
          game.effects.bolt(staff, _b, 0x6affd8, 0.04, 0.14);
          game.effects.embers(_b, 0x6affd8, 3, 0.5, 2.5);
        }
      }
      if (m.castT <= 0) {
        for (const s of m.sites as THREE.Vector3[]) {
          const w = game.spawnEnemyAt('wraith', s, {}, false);
          w.spawnT = 0.15;
          game.effects.beam(s, 0x6affd8, 0.5, 4, 0.5);
          game.effects.soul(_b.set(s.x, s.y + 1, s.z), 0x6affd8);
        }
        game.audio.raise();
        m.castCd = 6 + Math.random() * 2;
      }
      return STOP();
    }
    if (m.castCd <= 0 && !c.reeling) {
      // Gräber in der Nähe suchen, sonst aus dem Boden neben sich
      const sites: THREE.Vector3[] = [];
      let wraiths = 0;
      for (const o of game.enemies.list) if (!o.dead && o.type === 'wraith') wraiths++;
      const room = Math.max(0, 12 - wraiths);
      const graves = game.takeSoulSites(e.pos.x, e.pos.z, 20, Math.min(3, room));
      for (const g of graves) sites.push(new THREE.Vector3(g.x, game.world.heightAt(g.x, g.z), g.z));
      if (sites.length === 0 && room > 0) {
        for (const side of [-1, 1]) {
          const a = e.group.rotation.y + side * 1.2;
          const x = e.pos.x + Math.sin(a) * 2;
          const z = e.pos.z + Math.cos(a) * 2;
          sites.push(new THREE.Vector3(x, game.world.heightAt(x, z), z));
        }
      }
      if (sites.length === 0) {
        m.castCd = 2;
      } else {
        m.sites = sites;
        m.castT = 1.3;
        game.audio.chant();
        // Gräberkreis: drinnen oder ganz draußen ist man sicher
        if (c.dist < 26) {
          const p = game.player.pos;
          game.bosses.hazards.circle({ owner: e, x: p.x, z: p.z, r: 7, inner: 3, delay: 1.5, color: 0x3affc0, damage: e.damage * 2 });
        }
        for (const s of sites) game.effects.decals.add('rune', s.x, s.z, 2, { color: 0x6affd8, glow: true, boost: 2.2, life: 1.6, spin: 2, fadeIn: 0.2, grow: true });
      }
    }
    return kite(e, c, 13, 20, 0.4);
  },
  animate(e, dt) {
    const p = e.parts;
    const t = e.time;
    const casting = e.mem.castT > 0;
    p.visual.position.y = 0.05 + Math.sin(t * 1.8) * 0.06;
    if (p.armR) p.armR.rotation.x = damp(p.armR.rotation.x, casting ? -2.4 : -0.5 + Math.sin(t * 1.3) * 0.06, 8, dt);
    if (p.armL) p.armL.rotation.x = damp(p.armL.rotation.x, casting ? -1.6 : -0.2, 8, dt);
    if (p.head) p.head.rotation.x = casting ? -0.35 : Math.sin(t * 0.9) * 0.08;
    if (p.cape) p.cape.rotation.x = 0.1 + Math.sin(t * 2) * 0.05;
    const cm = coreMat(e);
    if (cm) cm.emissiveIntensity = casting ? 6 + Math.sin(t * 30) * 2 : 2 + Math.sin(t * 2.5) * 0.6;
    return true;
  },
};

// ====================================================== Wiedergänger
const wraith: Behaviour = {
  init(e) {
    for (const m of e.mats) {
      m.transparent = true;
      m.opacity = 0.58;
    }
    e.baseGlow.setRGB(0.05, 0.42, 0.36);
    e.mem.life = 16;
    e.hoverY = 0.18;
  },
  think(e, dt, game) {
    e.mem.life -= dt;
    if (e.mem.life <= 0) {
      game.effects.soul(chest(e, _a), 0x6affd8);
      e.vanish();
      return STOP();
    }
  },
  onDeath(e, game) {
    game.effects.soul(chest(e, _a), 0x6affd8);
    game.effects.burst(_a, 0x8affe8, 12, 4, { up: 0.6, life: 0.5, size: 0.14, gravity: -2 });
    e.group.visible = false;
    e.corpseLife = 0.02;
  },
};

// ====================================================== 10 Goldwichtel
const GOBLIN_LIFE = 14;

const goblin: Behaviour = {
  init(e) {
    e.mem.life = GOBLIN_LIFE;
    e.mem.laughT = 0.4;
    e.mem.wander = Math.random() * TAU;
  },
  think(e, dt, game, c) {
    const m = e.mem;
    m.life -= dt;
    m.laughT -= dt;
    m.dropCd = Math.max(0, (m.dropCd ?? 0) - dt);
    if (m.laughT <= 0) {
      m.laughT = 2.6 + Math.random() * 1.5;
      if (c.dist < 30) game.audio.goblinLaugh();
    }
    // Münzen glitzern
    if (Math.random() < dt * 10) game.effects.glint(e.pos.x + (Math.random() - 0.5) * 0.6, e.pos.y + 1 + Math.random() * 0.6, e.pos.z - 0.3, 0xffd040, 0.8, 0.2);
    if (m.life < 3 && !m.portal) {
      m.portal = true;
      game.effects.portal(e.pos, 0xffd040, false);
      game.effects.telegraph(e.pos, 1.6, 3, 0xffd040);
    }
    if (m.life <= 0) {
      game.effects.portal(e.pos, 0xffd040, true);
      game.audio.coins();
      game.ui.banner('ENTKOMMEN', 'Der Goldwichtel ist mit seinem Schatz verschwunden');
      e.vanish();
      return STOP();
    }
    // flieht, schlägt Haken, lässt sich aber einholen
    m.wander += (Math.random() - 0.5) * dt * 6;
    let mx = -c.nx + Math.cos(m.wander) * 0.6;
    let mz = -c.nz + Math.sin(m.wander) * 0.6;
    const l = Math.hypot(mx, mz) || 1;
    mx /= l;
    mz /= l;
    const speed = m.portal ? e.speed * 0.45 : c.dist > 26 ? e.speed * 0.55 : e.speed;
    return steer(mx, mz, speed, false, Math.atan2(mx, mz));
  },
  onHit(e, game) {
    if (e.mem.dropCd > 0) return;
    e.mem.dropCd = 0.18;
    game.pickups.spawnOrb(e.pos, 'xp', Math.max(1, Math.round(e.xpValue * 0.04)));
    game.audio.coin();
  },
  animate(e, dt, dist) {
    e.walkPhase += dt * 6;
    e.animateBase(dt * 1.6, dist + 10);
    const p = e.parts;
    if (p.cape) p.cape.rotation.x = 0.3 + Math.sin(e.walkPhase * 2) * 0.18;
    return true;
  },
  onDeath(e, game) {
    const p = chest(e, _a, 0.6);
    game.pickups.spawnXpBurst(e.pos, e.xpValue * 2, 10);
    for (let i = 0; i < 3; i++) game.pickups.spawnOrb(e.pos, 'heal', 0.08);
    game.effects.burst(p, 0xffd040, 60, 11, { up: 1.2, life: 1, size: 0.14 });
    game.effects.explosion(e.pos, 2.4, 0xffd040, 'light');
    game.effects.flashLight(p, 0xffd040, 60, 16, 0.5);
    game.audio.coins();
    game.ui.banner('SCHATZ!', 'Goldwichtel erlegt – Erfahrung regnet');
  },
};

export const BEHAVIOURS: Partial<Record<EnemyType, Behaviour>> = {
  tick,
  mimic,
  sniper,
  slime,
  chain,
  worm,
  drummer,
  eye,
  shepherd,
  wraith,
  goblin,
};
