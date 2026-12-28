import * as THREE from 'three';
import type { Enemy } from '../enemies';
import type { AICtx, Behaviour, Steer } from '../enemyAI';
import { clamp, damp, TAU } from '../math';
import { bossBehaviour, choose, turnTo, wait, yawTo, type Brain, type Script } from './common';
import * as sfx from './sfx';

/**
 * ORRERON, DER STERNENWÄCHTER
 *
 * Sein Spiel: mitgehen. Lichtstrahlen kreisen um ihn – man läuft in der Lücke
 * mit (nah am Auge ist das leicht, weit draußen muss man springen). Gravitation
 * verlangt den Wechsel zwischen innen und außen. Und wenn er sich abschirmt,
 * müssen erst seine Sternanker fallen.
 */

const COLOR = 0xffc238;
const BLUE = 0x6aa8ff;

// ============================================================ Sternanker
const STILL: Steer = { mx: 0, mz: 0, speed: 0, attack: false, face: 0 };

export const starAnchor: Behaviour = {
  init(e) {
    e.mem.cd = 1.5 + Math.random() * 2;
  },
  think(e, dt, game, c: AICtx) {
    STILL.face = 0;
    const boss = e.mem.boss as Enemy | undefined;
    if (!boss || boss.dead) {
      e.vanish();
      return STILL;
    }
    // er sitzt fest
    e.kb.set(0, 0, 0);
    e.mem.cd -= dt * c.statusSpeed;
    if (e.mem.cd <= 0.6 && !e.mem.warned) {
      e.mem.warned = true;
      game.effects.glint(e.pos.x, e.pos.y + 1.9, e.pos.z, BLUE, 2.4, 0.6);
    }
    if (e.mem.cd <= 0) {
      e.mem.cd = 3.6;
      e.mem.warned = false;
      const origin = new THREE.Vector3(e.pos.x, e.pos.y + 1.6, e.pos.z);
      const dir = new THREE.Vector3(c.px, game.player.pos.y + 1.1, c.pz).sub(origin).normalize();
      game.spawnEnemyProjectile(origin, dir, e.damage, 10.5, BLUE, 0.3);
    }
    // Lichtfaden zum Wächter
    e.mem.link = ((e.mem.link as number) ?? 0) - dt;
    if (e.mem.link <= 0) {
      e.mem.link = 0.09;
      const k = Math.random();
      const x = e.pos.x + (boss.pos.x - e.pos.x) * k;
      const z = e.pos.z + (boss.pos.z - e.pos.z) * k;
      game.effects.glow(x, e.pos.y + 1.9 + (boss.pos.y + 3 - e.pos.y - 1.9) * k, z, COLOR, 0.34, 0.35, 2.4, 0.4);
    }
    return STILL;
  },
  animate(e, dt) {
    const p = e.parts;
    const head = p.head;
    if (head) head.position.y = 1.9 + Math.sin(e.time * 2.4 + e.id) * 0.14;
    if (p.spin) p.spin.rotation.y += dt * 2.6;
    if (p.core) {
      p.core.rotation.y += dt * 1.4;
      (p.core.material as THREE.MeshStandardMaterial).emissiveIntensity = e.mem.warned ? 5 : 2 + Math.sin(e.time * 5) * 0.5;
    }
    return true;
  },
  onDeath(e, game) {
    _v.set(e.pos.x, e.pos.y + 1.9, e.pos.z);
    game.effects.explosion(_v, 3, COLOR, 'light');
    game.audio.shatter();
    e.group.visible = false;
    e.corpseLife = 0.02;
  },
};

/** Schutzkuppel, solange die Sternanker stehen */
function drawDome(e: Enemy): void {
  let dome = e.mem.domeMesh as THREE.Mesh | undefined;
  if (!e.mem.dome) {
    if (dome) dome.visible = false;
    return;
  }
  if (!dome) {
    dome = e.mem.domeMesh = makeShield(3.4);
    dome.userData.shared = true;
    e.group.parent?.add(dome);
    e.extras.push(dome);
  }
  dome.visible = true;
  dome.position.set(e.pos.x, e.pos.y + 3, e.pos.z);
  const u = (dome.material as THREE.ShaderMaterial).uniforms;
  u.uTime.value = e.time;
  u.uAlpha.value = 0.85 + Math.sin(e.time * 5) * 0.15;
}

function anchors(b: Brain): Enemy[] {
  return (b.e.mem.anchors ??= []) as Enemy[];
}

function dismiss(b: Brain): void {
  for (const a of anchors(b)) if (!a.dead) a.vanish();
  anchors(b).length = 0;
}

// ---------------------------------------------------------------- Schild
let shieldGeo: THREE.SphereGeometry | null = null;

function shieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal;
        vV = -mv.xyz;
        vP = position;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uAlpha;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float lat = abs(fract(vP.y * 2.6 - uTime * 0.6) - 0.5);
        float lon = abs(fract(atan(vP.x, vP.z) * 3.82 + uTime * 0.3) - 0.5);
        float grid = smoothstep(0.42, 0.5, max(lat, lon));
        float a = (pow(clamp(f, 0.0, 1.0), 2.2) * 0.8 + grid * 0.22) * uAlpha;
        gl_FragColor = vec4(vec3(1.0, 0.72, 0.28) * 1.3, a);
      }
    `,
  });
}

export function makeShield(radius: number): THREE.Mesh {
  shieldGeo ??= new THREE.SphereGeometry(1, 40, 28);
  const m = new THREE.Mesh(shieldGeo, shieldMaterial());
  m.scale.setScalar(radius);
  m.renderOrder = 6;
  return m;
}

// ============================================================ Angriffe
/** Lichtrad: kreisende Strahlen */
function* wheel(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const n = b.phase === 1 ? 3 : 4;
  const omega = (b.phase === 1 ? 0.45 : b.phase === 2 ? 0.52 : 0.58) * (Math.random() < 0.5 ? -1 : 1);
  const warm = 1.35;
  const life = 4.5 + b.phase;
  const start = yawTo(e, b.px, b.pz) + Math.PI / n;
  b.pose = 'wheel';
  sfx.starCharge(game.audio);
  for (let i = 0; i < n; i++) {
    hz.beam({
      owner: e,
      color: COLOR,
      damage: e.damage * 0.95,
      center: e.pos,
      angle: start + (i * TAU) / n,
      inner: 1.1,
      length: 30,
      width: 1.15,
      warm,
      life,
      omega,
      reverseAt: b.phase >= 2 ? life * 0.55 : undefined,
      onReverse:
        i === 0
          ? (g) => {
              g.audio.warn();
              g.effects.glint(e.pos.x, e.pos.y + 3.4, e.pos.z, 0xffffff, 6, 0.7);
              g.effects.ring(e.pos, 0xffffff, 1, 8, 0.6, 0.9);
            }
          : undefined,
    });
  }
  yield* wait(b, warm, (k) => (b.k = k));
  sfx.starBeam(game.audio);
  let left = life;
  let drop = 2;
  let hum = 1.6;
  while (left > 0) {
    left -= b.worldDt;
    drop -= b.dt;
    hum -= b.dt;
    if (hum <= 0 && left > 1) {
      hum = 1.6;
      sfx.starBeam(game.audio);
    }
    // in der letzten Phase fallen dabei Sterne
    if (b.phase === 3 && drop <= 0 && left > 1.2) {
      drop = 1.5;
      star(b, game.player.pos.x, game.player.pos.z, 1.2);
    }
    b.k = 1;
    yield;
  }
  yield* rest(b, 1.7);
}

function star(b: Brain, x: number, z: number, delay: number): void {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const y = game.world.heightAt(x, z);
  hz.fall({ owner: e, kind: 'star', x, y: y + 0.5, z, dur: delay, height: 20, spin: 7 });
  hz.circle({
    owner: e,
    x,
    z,
    r: 2.6,
    delay,
    color: COLOR,
    damage: e.damage * 0.85,
    onImpact: (g) => {
      _v.set(x, y, z);
      g.effects.explosion(_v, 2.8, COLOR, 'light');
      sfx.starHit(g.audio);
      g.shake(0.2);
    },
  });
}

/** Sternenfall: eine Kette von Einschlägen, die einem folgt */
function* starfall(b: Brain): Script {
  const { e, game } = b;
  const n = 3 + b.phase * 2;
  b.pose = 'gaze';
  sfx.starCharge(game.audio);
  yield* wait(b, 0.5, (k) => (b.k = k));
  for (let i = 0; i < n; i++) {
    const p = game.player.pos;
    const v = game.player.vel;
    // jeder zweite Stern zielt voraus
    const lead = i % 2 ? 0.6 : 0;
    star(b, p.x + v.x * lead, p.z + v.z * lead, 1.0);
    if (b.phase >= 2 && i % 2 === 0) {
      const a = Math.random() * TAU;
      star(b, p.x + Math.sin(a) * 5, p.z + Math.cos(a) * 5, 1.15);
    }
    yield* wait(b, 0.42, () => turnTo(b, yawTo(e, b.px, b.pz), 2));
  }
  yield* rest(b, 1.8);
}

/** Gravitation: abwechselnd außen und innen */
function* gravity(b: Brain): Script {
  const { e, game } = b;
  const hz = game.bosses.hazards;
  const steps = b.phase === 1 ? 2 : b.phase === 2 ? 3 : 4;
  let outer = Math.random() < 0.5;
  b.pose = 'gravity';
  game.audio.vortex();
  yield* wait(b, 0.3);
  for (let i = 0; i < steps; i++) {
    const delay = i === 0 ? 1.45 : 1.2;
    const o = outer;
    hz.circle({
      owner: e,
      x: e.pos.x,
      z: e.pos.z,
      r: o ? 15 : 6.5,
      inner: o ? 6 : 0,
      delay,
      color: o ? BLUE : COLOR,
      damage: e.damage * 1.15,
      onImpact: (g) => {
        g.effects.ring(e.pos, o ? BLUE : COLOR, o ? 6 : 0.5, o ? 15 : 6.5, 0.4, 1);
        if (!o) g.effects.explosion(e.pos, 5.5, COLOR, 'light');
        else g.audio.thunder();
        sfx.starHit(g.audio);
        g.shake(0.45);
      },
    });
    yield* wait(b, delay + 0.12, (k) => (b.k = k));
    outer = !outer;
  }
  yield* rest(b, 1.8);
}

/** Pause, in der er nachrückt, wenn man weit weg ist */
function* rest(b: Brain, t: number): Script {
  const { e } = b;
  b.pose = 'idle';
  yield* wait(b, t, () => {
    turnTo(b, yawTo(e, b.px, b.pz), 2);
    if (b.dist > 9) {
      b.mx = (b.px - e.pos.x) / b.dist;
      b.mz = (b.pz - e.pos.z) / b.dist;
      b.speed = e.speed;
    }
  });
}

/** Sternanker: erst die Anker zerstören, dann ist das Auge wehrlos */
function* shielded(b: Brain): Script {
  const { e, game } = b;
  const list = anchors(b);
  e.mem.dome = true;
  try {
    const n = b.phase === 2 ? 3 : 4;
    const off = Math.random() * TAU;
    for (let i = 0; i < n; i++) {
      const a = off + (i / n) * TAU;
      const pos = new THREE.Vector3(e.pos.x + Math.sin(a) * 11.5, 0, e.pos.z + Math.cos(a) * 11.5);
      game.world.resolve(pos, 1);
      pos.y = game.world.heightAt(pos.x, pos.z);
      const an = game.spawnEnemyAt('anker', pos, {}, false);
      an.mem.boss = e;
      an.noPush = true;
      // Lebenspunkte im Verhältnis zum Wächter
      an.maxHp = an.hp = Math.max(1, Math.round(e.maxHp * 0.04));
      list.push(an);
      game.effects.beam(pos, COLOR, 0.8, 16, 0.8);
      game.effects.explosion(pos, 2.4, COLOR, 'light');
    }
    _v.set(e.pos.x, e.pos.y + e.height + 0.6, e.pos.z);
    game.ui.spawnDamageText(_v, 'Zerstöre die Sternanker!', 'crit');
    let attack = 3;
    let kind = 0;
    while (list.some((a) => !a.dead)) {
      attack -= b.dt;
      turnTo(b, yawTo(e, b.px, b.pz), 1.5);
      b.pose = 'gaze';
      b.k = 1;
      // solange der Schild steht, hält er nicht still
      if (attack <= 0) {
        attack = 3.4;
        if (kind++ % 2 === 0) {
          star(b, game.player.pos.x, game.player.pos.z, 1.15);
          star(b, game.player.pos.x + game.player.vel.x * 0.7, game.player.pos.z + game.player.vel.z * 0.7, 1.35);
        } else {
          game.bosses.hazards.wave({ owner: e, x: e.pos.x, z: e.pos.z, from: 3.5, to: 30, speed: 9, color: COLOR, damage: e.damage * 0.8 });
          game.audio.thunder();
        }
      }
      yield;
    }
  } finally {
    e.mem.dome = false;
    dismiss(b);
  }
  // Absturz: das Auge liegt offen
  game.screenFlash(0xffe0a0, 0.3);
  game.shake(0.8);
  sfx.crash(game.audio);
  sfx.dizzy(game.audio);
  _v.set(e.pos.x, e.pos.y + e.height, e.pos.z);
  game.ui.spawnDamageText(_v, 'SCHILD GEBROCHEN!', 'crit');
  e.shielded = false;
  e.takenMul = 1.8;
  b.pose = 'fallen';
  try {
    yield* wait(b, 5.5, () => {
      if (Math.random() < b.dt * 14) game.effects.sparks(_v.set(e.pos.x, e.pos.y + 1.5, e.pos.z), (Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2, COLOR, 5, 7, 0.8);
    });
  } finally {
    e.takenMul = 1;
  }
  e.shielded = true;
  b.pose = 'idle';
  yield* wait(b, 0.9, (k) => (b.k = k));
}

const sternwart = bossBehaviour({
  init(b) {
    b.e.hoverY = 0.4;
    b.e.noPush = false;
    b.e.parts.visual.scale.setScalar(0.01);
    b.e.parts.visual.visible = false;
    b.e.blob.visible = false;
    b.e.burrowed = true;
    b.cleanup.push(() => dismiss(b));
  },

  *intro(b) {
    const { e, game } = b;
    b.face = yawTo(e, b.px, b.pz);
    sfx.starCharge(game.audio);
    // Säule aus Sternenlicht
    let fx = 0;
    yield* wait(b, 1.3, (k) => {
      fx -= b.dt;
      if (fx <= 0) {
        fx = 0.2;
        game.effects.beam(e.pos, k > 0.6 ? 0xffffff : COLOR, 0.6 + k * 2.4, 30, 0.45);
        game.effects.ring(e.pos, COLOR, 8 * (1 - k) + 1, 1, 0.4, 0.8);
        game.shake(0.1 + k * 0.2);
      }
    });
    e.burrowed = false;
    e.parts.visual.visible = true;
    e.blob.visible = true;
    game.effects.explosion(e.pos, 6, COLOR, 'light');
    game.audio.thunder();
    game.shake(0.7);
    b.pose = 'birth';
    yield* wait(b, 1.7, (k) => {
      b.k = k;
      e.parts.visual.scale.setScalar(Math.min(1, 1 - Math.pow(1 - Math.min(1, k * 1.8), 3)));
      b.face = yawTo(e, b.px, b.pz);
    });
    e.parts.visual.scale.setScalar(1);
    game.audio.chant();
  },

  *transition(b) {
    const { e, game } = b;
    e.shielded = true;
    e.takenMul = 1;
    game.bosses.hazards.clearOwner(e);
    b.pose = 'gaze';
    game.audio.chant();
    game.effects.ring(e.pos, COLOR, 1, 14, 1, 1);
    game.shake(0.6);
    if (b.phase === 3) e.baseGlow.setRGB(0.12, 0.06, 0);
    yield* wait(b, 0.9, (k) => (b.k = k));
    yield* shielded(b);
    b.last = '';
  },

  *attack(b) {
    const pick = choose(b, [
      ['wheel', 5],
      ['starfall', 3.5],
      ['gravity', b.dist < 16 ? 4 : 1],
    ]);
    if (pick === 'wheel') yield* wheel(b);
    else if (pick === 'starfall') yield* starfall(b);
    else yield* gravity(b);
  },

  animate(b, dt) {
    const { e } = b;
    drawDome(e);
    const v = e.parts.visual;
    const p = e.parts;
    const t = e.time;
    const mem = e.mem;
    const get = (n: string) => (mem[n] ??= v.getObjectByName(n)) as THREE.Object3D;
    const r1 = get('ring1');
    const r2 = get('ring2');
    const r3 = get('ring3');
    const lidU = get('lidU');
    const lidL = get('lidL');
    const iris = get('iris');
    const pose = b.pose;
    const busy = pose === 'wheel' ? 4 : pose === 'gravity' ? 3 : pose === 'fallen' ? 0.15 : pose === 'birth' ? 6 * (1 - b.k) + 1 : 1;
    r1.rotation.z += dt * 0.9 * busy;
    r2.rotation.z -= dt * 0.65 * busy;
    r3.rotation.z += dt * 0.42 * busy;
    r2.rotation.x += dt * 0.1 * busy;
    if (p.spin) p.spin.rotation.y += dt * (pose === 'wheel' ? 1.3 : pose === 'fallen' ? 0.05 : 0.35);
    // Lider: beim Auftritt geschlossen, dann reißt das Auge auf
    let lid = 1.45;
    if (pose === 'birth') lid = b.k < 0.7 ? 0 : 1.6;
    else if (pose === 'fallen') lid = 1.6;
    else if (pose === 'wheel' || pose === 'gravity') lid = 1.15;
    else if (Math.sin(t * 0.73) > 0.985) lid = 0.05;
    lidU.rotation.x = damp(lidU.rotation.x, -lid, 14, dt);
    lidL.rotation.x = damp(lidL.rotation.x, lid, 14, dt);
    // die Iris folgt dem Spieler
    const down = clamp(Math.atan2(2.4, Math.max(2, b.dist)), 0, 0.7);
    if (p.torso) {
      const height = pose === 'fallen' ? 1.35 : 3.0;
      p.torso.position.y = damp(p.torso.position.y, height + Math.sin(t * 1.4) * 0.16, pose === 'fallen' ? 9 : 3, dt);
      p.torso.rotation.z = damp(p.torso.rotation.z, pose === 'fallen' ? 0.35 : 0, 6, dt);
    }
    iris.rotation.x = damp(iris.rotation.x, pose === 'fallen' ? -0.2 : down + Math.sin(t * 2.2) * 0.03, 6, dt);
    iris.rotation.y = Math.sin(t * 1.3) * (pose === 'fallen' ? 0.35 : 0.06);
    const cm = p.core?.material as THREE.MeshStandardMaterial | undefined;
    if (cm) cm.emissiveIntensity = pose === 'fallen' ? 4 + Math.sin(t * 14) * 1.5 : pose === 'idle' ? 1.3 + Math.sin(t * 2) * 0.3 : 2.6 + Math.sin(t * 9) * 0.5;
  },
});

const _v = new THREE.Vector3();

export default sternwart;
