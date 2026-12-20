import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import { installAtmosphericFog } from '../fog';
import { Grass } from '../grass';
import { clamp, smoothstep, TAU } from '../math';
import { fbm, mulberry32 } from '../noise';
import { makeGlowTexture, makeSoftDotTexture, makeTerrainDetail } from '../textures';
import { addWorldDetail, jitterGeometry, PLAY_RADIUS } from '../world';
import {
  arenaFloor,
  buildTerrain,
  glowing,
  instanced,
  Landscape,
  LiquidField,
  liquidGeometry,
  liquidMaterial,
  makeField,
  makeLights,
  makeRidge,
  makeWorldSky,
  paint,
  pillarRing,
  scatter,
  Weather,
  type Inst,
  type Spot,
} from './kit';
import { Rules, type Meter, type Realm, type RealmHost, type RealmScene } from './realm';
import type { RealmSound } from './sound';

/** Leuchtsumpf: Riesenpilze, schwarzes Wasser, Sprungpilze und Giftsporen. */

const SUN = new THREE.Vector3(0.62, 0.44, -0.65).normalize();
const FOG = new THREE.Color(0x12343e);
export const CAP_COLORS = [0x22c8a4, 0x7a4cf0, 0xe04a9a, 0x2c86e8, 0x18b0c8];
const MOTHER_A = 0.17;
const MOTHER_R = 62;

function carvePools(): LiquidField {
  const L = new LiquidField(37, 3.4);
  const rng = mulberry32(3737);
  for (const [a, r, s] of [
    [0.3, 30, 4.5],
    [1.9, 33, 6],
    [3.4, 29, 4],
    [5.0, 34, 5.5],
  ]) {
    L.add(Math.cos(a) * r, Math.sin(a) * r, s, Math.cos(a + 0.2) * (r + 2), Math.sin(a + 0.2) * (r + 2));
  }
  for (let i = 0; i < 44; i++) {
    const a = rng() * TAU;
    const r = 40 + rng() * 115;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    L.add(x, z, 3 + rng() * 4.5, x + (rng() - 0.5) * 14, z + (rng() - 0.5) * 14);
  }
  return L;
}

const WATER_GLSL = /* glsl */ `
  vec2 p = vW.xz;
  float t = uTime;
  float e = 0.12;
  #define WAVE(q) (wNoise((q) * 0.9 + vec2(t * 0.25, t * 0.17)) * 0.6 + wNoise((q) * 2.1 - vec2(t * 0.3, t * 0.11)) * 0.3)
  float h0 = WAVE(p);
  vec3 n = normalize(vec3((h0 - WAVE(p + vec2(e, 0.0))) * 1.3, 1.0, (h0 - WAVE(p + vec2(0.0, e))) * 1.3));
  vec3 v = normalize(cameraPosition - vW);
  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
  vec3 r = reflect(-v, n);
  vec3 refl = mix(vec3(0.02, 0.09, 0.1), vec3(0.03, 0.035, 0.12), clamp(r.y * 1.6, 0.0, 1.0));
  float moon = pow(max(dot(r, normalize(vec3(${SUN.x.toFixed(4)}, ${SUN.y.toFixed(4)}, ${SUN.z.toFixed(4)}))), 0.0), 90.0);
  vec3 col = mix(vec3(0.004, 0.022, 0.024), refl, 0.25 + fres * 0.75) + vec3(0.45, 1.0, 0.8) * moon * 1.3;
  // Leuchtalgen am Ufer und treibende Funken
  float shore = smoothstep(-1.4, -0.05, vSdf);
  float algae = smoothstep(0.55, 0.8, wNoise(p * 1.7 + vec2(t * 0.08, -t * 0.05)));
  col += vec3(0.02, 0.5, 0.36) * shore * (0.25 + algae) * (0.8 + 0.2 * sin(t * 1.3 + p.x));
  vec2 gp = p * 1.9 + vec2(sin(t * 0.2), t * 0.06);
  float spark = step(0.93, wHash(floor(gp))) * smoothstep(0.16, 0.0, length(fract(gp) - 0.5));
  col += vec3(0.2, 0.9, 0.75) * spark * (0.5 + 0.5 * sin(t * 2.0 + wHash(floor(gp)) * 40.0));
  gl_FragColor = vec4(col, 0.84 + fres * 0.14 - (1.0 - shore) * 0.02);
`;

/** Kappe eines Riesenpilzes: gewölbt oben, leuchtende Lamellen unten, helle Tupfen. */
export function capGeometry(): THREE.BufferGeometry {
  const profile = [
    [0, -0.02],
    [0.35, 0.02],
    [0.8, -0.04],
    [1.0, 0.04],
    [0.97, 0.16],
    [0.8, 0.36],
    [0.52, 0.52],
    [0.25, 0.6],
    [0.001, 0.62],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(profile, 40).toNonIndexed();
  geo.computeVertexNormals();
  return paint(geo, (c, x, y, z) => {
    const r = Math.hypot(x, z);
    if (y < 0.05 && r < 0.99) {
      // Lamellen
      const stripe = Math.sin(Math.atan2(z, x) * 40) > 0.2 ? 1.5 : 0.5;
      c.setScalar(stripe);
      return;
    }
    const spot = fbm(x * 5.5 + 11, z * 5.5 - 4, 2, 44);
    c.setScalar(spot > 0.62 ? 2.3 : 0.34 + y * 0.35 + (r > 0.9 ? 0.55 : 0));
  });
}

export function stemGeometry(): THREE.BufferGeometry {
  const profile = [
    [0.42, 0],
    [0.25, 0.14],
    [0.17, 0.4],
    [0.14, 0.7],
    [0.17, 0.92],
    [0.26, 1.02],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return jitterGeometry(new THREE.LatheGeometry(profile, 12), 0.035, 3, 6);
}

interface Pad {
  x: number;
  z: number;
  y: number;
}

export class MoorRealm implements Realm {
  readonly land: Landscape;
  readonly time = { value: 0 };
  /** Puls des Mutterpilzes: Myzel, Kappen und Lamellen leuchten auf */
  readonly pulse = { value: 0 };
  readonly jumps: Pad[] = [];
  readonly puffs: Pad[] = [];

  constructor() {
    this.land = new Landscape({ seed: 17, amp: 6, fine: 1.8, liquid: carvePools(), depth: 0.42 });
  }

  build(host: RealmHost): RealmScene {
    const { scene } = host;
    const land = this.land;
    const time = this.time;
    const rng = mulberry32(1717);
    const detail = makeTerrainDetail();

    installAtmosphericFog(SUN, new THREE.Color(0x4ac8a0));
    const fog = new THREE.FogExp2(FOG.getHex(), 0.006);
    scene.fog = fog;
    scene.background = FOG.clone();

    const sky = makeWorldSky(
      scene,
      {
        top: 0x04040f,
        mid: 0x101a3a,
        horizon: 0x174a52,
        warm: 0x3ab890,
        sun: 0xb8ffd8,
        sunDir: SUN,
        disc: 0,
        moonDir: new THREE.Vector3(0.86, 0.33, -0.36),
        moon: 0xb4ffd6,
        moonSize: 0.105,
        stars: 0.9,
        aurora: 0.35,
        auroraA: 0x7a3cff,
        auroraB: 0xe04aa0,
        clouds: 0.3,
        cloudBody: 0x081620,
        cloudLit: 0x1e6a62,
      },
      time,
    );
    const lights = makeLights(scene, SUN, { sky: 0x70d8c0, ground: 0x2c1c46, hemi: 1.3, sun: 0xb0f0d8, sunPower: 1.75, rim: 0xc070ff, rimPower: 1.15 });

    // ---------------- Boden
    const soil = new THREE.Color(0x101a1c);
    const moss = new THREE.Color(0x1f4a38);
    const bright = new THREE.Color(0x2e6a44);
    const mud = new THREE.Color(0x191612);
    const rock = new THREE.Color(0x35405a);
    buildTerrain(scene, {
      land,
      detail,
      time,
      color: (c, x, z, y, ny, sdf) => {
        const n1 = fbm(x * 0.05 + 2, z * 0.05 + 6, 3, 301);
        const n2 = fbm(x * 0.16, z * 0.16, 2, 401);
        c.copy(soil).lerp(moss, smoothstep(0.38, 0.62, n1));
        if (n2 > 0.56) c.lerp(bright, (n2 - 0.56) * 2.6);
        c.lerp(rock, clamp(Math.max(smoothstep(0.86, 0.66, ny), smoothstep(8, 20, y)), 0, 1));
        c.lerp(mud, 1 - smoothstep(0.2, 2.6, sdf));
      },
      heat: (_x, _z, sdf) => 1 - smoothstep(0.2, 4, sdf),
      surface: /* glsl */ `
        vec2 mw = vec2(wNoise(vTW.xz * 0.21), wNoise(vTW.xz * 0.21 + 5.0)) - 0.5;
        float m1 = 1.0 - smoothstep(0.0, 0.022, abs(wFbm(vTW.xz * 0.085 + mw * 1.4) - 0.5));
        float m2 = 1.0 - smoothstep(0.0, 0.015, abs(wFbm(vTW.xz * 0.24 - mw * 2.0 + 9.0) - 0.52));
        float vein = max(m1, m2 * 0.55) * smoothstep(0.3, 0.62, wFbm(vTW.xz * 0.03 + 2.0));
      `,
      emissive: /* glsl */ `
        float md = length(vTW.xz - vec2(${(Math.cos(MOTHER_A) * MOTHER_R).toFixed(2)}, ${(Math.sin(MOTHER_A) * MOTHER_R).toFixed(2)}));
        float wave = pow(0.5 + 0.5 * sin(md * 0.16 - uTime * 2.1), 8.0);
        vec3 vcol = mix(vec3(0.03, 0.9, 0.62), vec3(0.55, 0.18, 1.0), smoothstep(0.4, 0.66, wNoise(vTW.xz * 0.045)));
        totalEmissiveRadiance += vcol * vein * (0.14 + wave * 0.85);
        totalEmissiveRadiance += vec3(0.0, 0.12, 0.08) * vHeat * vHeat * (0.5 + 0.5 * sin(uTime * 0.9 + vTW.x * 0.3));
      `,
    });

    const water = new THREE.Mesh(liquidGeometry(land, 1), liquidMaterial(time, WATER_GLSL, { transparent: true }));
    water.renderOrder = 1;
    scene.add(water);

    this.buildArena(host, detail.detail);
    const placed: Spot[] = [];
    this.buildMother(host, placed);
    const dry = (m: number) => (x: number, z: number) => land.liquid.sdf(x, z) > m && Math.hypot(x, z) < PLAY_RADIUS + 10;
    for (const [a, r] of [
      [0.85, 27],
      [2.7, 28],
      [4.35, 26],
    ]) {
      const s = { x: Math.cos(a) * r, z: Math.sin(a) * r, r: 2.5 };
      placed.push(s);
      this.jumps.push({ x: s.x, z: s.z, y: land.walk(s.x, s.z) });
    }
    for (const s of scatter(rng, 27, 32, 125, placed, 2.6, dry(2))) this.jumps.push({ x: s.x, z: s.z, y: land.walk(s.x, s.z) });
    for (const s of scatter(rng, 36, 23, 120, placed, 1.8, dry(1))) this.puffs.push({ x: s.x, z: s.z, y: land.walk(s.x, s.z) });
    this.buildProps(host, rng, detail.detail, placed);
    makeRidge(scene, land, { peak: 90, lift: 16, rock: 0x08121e, lit: 0x123238, cap: 0x1e5a50, capFrom: 60, capTo: 110, seed: 3300, sharp: 1.3 });

    const field = makeField(land, (x, z, _h, slope, sdf) => {
      const patch = smoothstep(0.34, 0.6, fbm(x * 0.04 + 1, z * 0.04 + 2, 3, 606));
      return patch * smoothstep(-0.4, 0.8, sdf) * (1 - smoothstep(0.4, 0.75, slope));
    });
    const grass = new Grass(scene, field, SUN, { baseA: 0x041412, baseB: 0x0c2a24, tipA: 0x1a7a64, tipB: 0x3ab080, dry: 0x8a5ad0, height: 0.95 });
    const spores = new Weather(scene, field, { count: 700, box: 48, height: 9, rise: 0.32, windX: 0.35, windZ: 0.15, size: [0.035, 0.11], colorA: 0x40ffc0, colorB: 0xc070ff, boost: 1.5, alpha: 0.75, additive: true, swirl: 1.6, twinkle: 0.5 });
    const flies = new Weather(scene, field, { count: 150, box: 44, height: 3, rise: 0.12, windX: 0, windZ: 0, size: [0.07, 0.13], colorA: 0xd8ff60, colorB: 0x80ffb0, boost: 2.2, alpha: 0.95, additive: true, swirl: 2.4, twinkle: 1 });

    let t = 0;
    const liquid = land.liquid;
    return {
      field,
      blocked: (x, z, r) =>
        (r > 1.5 && liquid.sdf(x, z) < 0.3) || this.jumps.some((j) => (j.x - x) ** 2 + (j.z - z) ** 2 < (r + 1.4) ** 2) || this.puffs.some((j) => (j.x - x) ** 2 + (j.z - z) ** 2 < (r + 0.6) ** 2),
      update: (dt, focus, camera) => {
        t += dt;
        time.value = t;
        lights.follow(focus);
        sky.position.copy(camera);
        const p = this.pulse.value;
        (sky.material as THREE.ShaderMaterial).uniforms.pulse.value = p * 0.35;
        fog.density = 0.006 - p * 0.0012;
        grass.update(dt, focus, focus);
        spores.rise = 0.32 + p * 0.9;
        spores.alpha = 0.75 + p * 0.25;
        spores.update(dt, camera, focus);
        flies.update(dt, camera, focus);
      },
    };
  }

  private buildArena(host: RealmHost, detail: THREE.Texture): void {
    const { scene } = host;
    arenaFloor(scene, detail, {
      tint: 0x86a89c,
      glow: 0x30ffb8,
      glowPower: 1.1,
      roughness: 0.68,
      edge: 0x0a2418,
      time: this.time,
      surface: /* glsl */ `
        float mossA = smoothstep(0.52, 0.76, wFbm(vFW * 0.27 + 8.0) + smoothstep(7.0, 16.0, length(vFW)) * 0.16);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.075, 0.045), mossA * 0.85);
        float av = (1.0 - smoothstep(0.0, 0.018, abs(wFbm(vFW * 0.2 + 3.0) - 0.5))) * mossA;
      `,
      emissive: 'totalEmissiveRadiance += vec3(0.04, 0.75, 0.55) * av * (0.3 + 0.7 * pow(0.5 + 0.5 * sin(length(vFW) * 0.55 - uTime * 2.0), 4.0));',
    });

    // Wurzelstümpfe mit Leuchtpilzen als Säulen
    const wood = new THREE.MeshStandardMaterial({ color: 0x33282e, roughness: 0.92, flatShading: true });
    addWorldDetail(wood, detail, { scale: 0.45, strength: 0.7, moss: 0.8, mossColor: 0x1c6a4a, camFade: 2.6 });
    const stump = jitterGeometry(new THREE.CylinderGeometry(0.42, 0.78, 1, 9, 6).translate(0, 0.5, 0), 0.22, 12, 2.2);
    const shafts: Inst[] = [];
    const caps: Inst[] = [];
    pillarRing().forEach((p, i) => {
      const y = this.land.walk(p.x, p.z) - 0.1;
      const h = Math.max(0.9, p.h * 0.8);
      shafts.push({ x: p.x, y, z: p.z, sx: 1, sy: h, sz: 1, ry: p.a });
      caps.push({ x: p.x, y: y + h - 0.05, z: p.z, sx: 0.85, sy: 0.85, ry: p.a, color: CAP_COLORS[i % 5] });
      caps.push({ x: p.x + 0.55, y: y + h * 0.42, z: p.z + 0.2, sx: 0.38, sy: 0.38, rz: -0.25, color: CAP_COLORS[(i + 2) % 5] });
      host.addCollider(p.x, p.z, 0.85, y - 0.5, y + h + 0.8);
    });
    instanced(scene, stump, wood, shafts);
    instanced(scene, capGeometry(), glowing({ vertexColors: true, roughness: 0.6 }, 0.75, this.pulse), caps);

    // vier Pilzlaternen statt Feuerschalen
    const tex = makeGlowTexture();
    const stems: Inst[] = [];
    const lamps: Inst[] = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 15;
      const z = Math.sin(a) * 15;
      stems.push({ x, y: 0, z, sx: 0.85, sy: 1.6, sz: 0.85 });
      lamps.push({ x, y: 1.55, z, sx: 0.9, color: i % 2 ? 0x7a4cf0 : 0x22c8a4 });
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: i % 2 ? 0x9a60ff : 0x30ffc0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.22 }));
      halo.position.set(x, 1.7, z);
      halo.scale.setScalar(4.2);
      scene.add(halo);
      host.addCollider(x, z, 0.45, -0.4, 2);
    }
    instanced(scene, stemGeometry(), new THREE.MeshStandardMaterial({ color: 0x9ab8b0, roughness: 0.7, emissive: 0x0c241e }), stems);
    instanced(scene, capGeometry(), glowing({ vertexColors: true, roughness: 0.55 }, 1, this.pulse), lamps);
  }

  private buildMother(host: RealmHost, placed: Spot[]): void {
    const { scene } = host;
    const x = Math.cos(MOTHER_A) * MOTHER_R;
    const z = Math.sin(MOTHER_A) * MOTHER_R;
    const y = this.land.walk(x, z) - 0.4;
    const stem = new THREE.Mesh(stemGeometry(), new THREE.MeshStandardMaterial({ color: 0x8fb4ac, roughness: 0.75, emissive: 0x0c2a26, side: THREE.DoubleSide }));
    stem.scale.set(9, 24, 9);
    stem.position.set(x, y, z);
    const cap = new THREE.Mesh(capGeometry(), glowing({ vertexColors: true, roughness: 0.55, color: 0x2ab8a8, side: THREE.DoubleSide }, 0.62, this.pulse));
    cap.scale.set(19, 15, 19);
    cap.position.set(x, y + 23.5, z);
    cap.rotation.z = 0.06;
    stem.castShadow = cap.castShadow = true;
    scene.add(stem, cap);
    // hängende Leuchtfäden
    const rng = mulberry32(99);
    const strand = new THREE.CylinderGeometry(0.035, 0.015, 1, 4).translate(0, -0.5, 0);
    const bead = new THREE.IcosahedronGeometry(0.22, 0);
    const threads: Inst[] = [];
    const beads: Inst[] = [];
    for (let i = 0; i < 90; i++) {
      const a = rng() * TAU;
      const r = 5 + Math.sqrt(rng()) * 13;
      const len = 3 + rng() * 9;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      threads.push({ x: px, y: y + 23.6, z: pz, sx: 1, sy: len, sz: 1, color: 0x2a9a80 });
      beads.push({ x: px, y: y + 23.6 - len, z: pz, sx: 0.6 + rng(), color: rng() < 0.6 ? 0x60ffd0 : 0xd080ff });
    }
    instanced(scene, strand, glowing({ roughness: 0.8 }, 0.5, this.pulse), threads, false);
    instanced(scene, bead, glowing({ roughness: 0.4 }, 2.2, this.pulse), beads, false);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(), color: 0x30d0a8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.2 }));
    halo.position.set(x, y + 22, z);
    halo.scale.setScalar(62);
    scene.add(halo);
    host.addCollider(x, z, 3.6, y - 1, y + 20);
    placed.push({ x, z, r: 14 });
  }

  private buildProps(host: RealmHost, rng: () => number, detail: THREE.Texture, placed: Spot[]): void {
    const { scene } = host;
    const land = this.land;
    const dry = (m: number) => (x: number, z: number) => land.liquid.sdf(x, z) > m && Math.hypot(x, z) < PLAY_RADIUS + 12;
    const forest = (x: number, z: number) => smoothstep(0.42, 0.62, fbm(x * 0.022 + 5, z * 0.022 - 9, 3, 1234));

    // ---- Riesenpilze
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x8aa8a4, roughness: 0.8, emissive: 0x0a201c });
    addWorldDetail(stemMat, detail, { scale: 0.6, strength: 0.5, camFade: 2.4 });
    const stems: Inst[] = [];
    const caps: Inst[] = [];
    for (const s of scatter(rng, 165, 27, PLAY_RADIUS + 14, placed, 2.3, (x, z) => dry(0.8)(x, z) && rng() < 0.18 + forest(x, z) * 0.82)) {
      const h = 2.6 + rng() * rng() * 9;
      const r = 1 + h * 0.3 * (0.7 + rng() * 0.6);
      const y = land.walk(s.x, s.z) - 0.2;
      const rx = (rng() - 0.5) * 0.16;
      const rz = (rng() - 0.5) * 0.16;
      const color = CAP_COLORS[Math.floor(rng() * CAP_COLORS.length)];
      stems.push({ x: s.x, y, z: s.z, sx: 0.8 + h * 0.14, sy: h, sz: 0.8 + h * 0.14, rx, rz, ry: rng() * TAU });
      // Kappe sitzt auf der (geneigten) Stielspitze
      caps.push({ x: s.x - Math.sin(rz) * h, y: y + Math.cos(rx) * Math.cos(rz) * h - 0.1, z: s.z + Math.sin(rx) * h, sx: r, sy: r * (0.7 + rng() * 0.6), sz: r, rx: rx * 1.6, rz: rz * 1.6, ry: rng() * TAU, color, k: 0.75 + rng() * 0.35 });
      host.addCollider(s.x, s.z, 0.25 * (0.8 + h * 0.14) + 0.2, y - 1, y + h);
      host.addCollider(s.x, s.z, r * 0.8, y + h - 0.2, y + h + r * 0.6, true);
    }
    instanced(scene, stemGeometry(), stemMat, stems);
    const capMat = glowing({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }, 0.45, this.pulse);
    addFade(capMat, detail);
    instanced(scene, capGeometry(), capMat, caps);

    // ---- kleine Pilzgruppen
    const tiny = mergeGeometries(
      [
        [0, 0, 1],
        [0.28, 0.12, 0.65],
        [-0.2, 0.24, 0.5],
        [0.05, -0.3, 0.42],
      ].flatMap(([x, z, k]) => [
        new THREE.CylinderGeometry(0.025 * k, 0.04 * k, 0.34 * k, 5).translate(x, 0.17 * k, z).toNonIndexed(),
        new THREE.SphereGeometry(0.14 * k, 8, 5, 0, TAU, 0, Math.PI / 2).translate(x, 0.32 * k, z).toNonIndexed(),
      ]),
    )!;
    const clumps: Inst[] = [];
    for (const s of scatter(rng, 520, 19, PLAY_RADIUS + 6, placed.slice(), 0.5, dry(0.1))) {
      clumps.push({ x: s.x, y: land.walk(s.x, s.z) - 0.02, z: s.z, sx: 0.7 + rng() * 1.3, ry: rng() * TAU, color: CAP_COLORS[Math.floor(rng() * 5)] });
    }
    instanced(scene, tiny, glowing({ roughness: 0.55 }, 1.2, this.pulse), clumps, false);

    // ---- tote Weiden mit hängenden Ranken
    const limb = (pts: [number, number, number][], r0: number) => {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
      const g = new THREE.TubeGeometry(curve, 10, r0, 5, false);
      const pos = g.attributes.position as THREE.BufferAttribute;
      const c = new THREE.Vector3();
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        const u = Math.floor(i / 6) / 10;
        curve.getPointAt(Math.min(1, u), c);
        v.fromBufferAttribute(pos, i).sub(c).multiplyScalar(1 - u * 0.8).add(c);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      return g;
    };
    const tips: [number, number, number][] = [
      [2.2, 3.9, 0.3],
      [-1.9, 4.3, -0.7],
      [0.4, 4.9, 1.7],
      [-0.6, 3.5, -1.9],
    ];
    const willow = mergeGeometries([
      limb([[0, 0, 0], [0.3, 1.4, 0.1], [-0.15, 2.8, -0.1], [0.1, 4.2, 0]], 0.42),
      limb([[0.2, 2.2, 0], [1.3, 3.8, 0.2], tips[0]], 0.17),
      limb([[-0.1, 2.7, 0], [-1.1, 4.3, -0.4], tips[1]], 0.16),
      limb([[0, 3.3, 0], [0.2, 4.9, 0.8], tips[2]], 0.13),
      limb([[0, 1.9, 0], [-0.4, 3.2, -1], tips[3]], 0.13),
    ])!;
    const vines: THREE.BufferGeometry[] = [];
    const vr = mulberry32(7);
    for (const [tx, ty, tz] of tips) {
      for (let i = 0; i < 5; i++) {
        const u = 0.55 + vr() * 0.45;
        vines.push(new THREE.CylinderGeometry(0.012, 0.012, 0.7 + vr() * 1.5, 3).translate(0, -0.6, 0).translate(tx * u + (vr() - 0.5) * 0.4, ty * (0.75 + u * 0.25), tz * u + (vr() - 0.5) * 0.4));
      }
    }
    const bark = new THREE.MeshStandardMaterial({ color: 0x2c2630, roughness: 1 });
    addWorldDetail(bark, detail, { scale: 0.9, strength: 0.9, moss: 0.6, mossColor: 0x1c5a44, camFade: 2.4 });
    const willows: Inst[] = [];
    for (const s of scatter(rng, 80, 26, PLAY_RADIUS + 12, placed, 1.8, dry(-0.5))) {
      const k = 0.85 + rng() * 0.7;
      const y = land.walk(s.x, s.z) - 0.15;
      willows.push({ x: s.x, y, z: s.z, sx: k, ry: rng() * TAU });
      host.addCollider(s.x, s.z, 0.42 * k, y - 0.5, y + 4.5 * k);
    }
    instanced(scene, willow, bark, willows);
    instanced(scene, mergeGeometries(vines)!, new THREE.MeshStandardMaterial({ color: 0x2a8a68, emissive: 0x0e5040, roughness: 0.8 }), willows, false);

    // ---- Seerosen
    const pad = new THREE.CircleGeometry(0.5, 14, 0.35, TAU - 0.7).rotateX(-Math.PI / 2);
    const pads: Inst[] = [];
    const blooms: Inst[] = [];
    for (let tries = 0; pads.length < 240 && tries < 12000; tries++) {
      const a = rng() * TAU;
      const r = 24 + Math.sqrt(rng()) * 135;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const d = land.liquid.sdf(x, z);
      if (d > -0.8) continue;
      const y = land.surface(x, z) + 0.035;
      const k = 0.5 + rng() * 0.9;
      pads.push({ x, y, z, sx: k, sy: 1, sz: k, ry: rng() * TAU, color: rng() < 0.5 ? 0x1c5a44 : 0x2a6a3a });
      if (rng() < 0.12) blooms.push({ x, y: y + 0.08, z, sx: 0.5 + rng() * 0.5, color: rng() < 0.5 ? 0xff70c0 : 0xb0f0ff });
    }
    instanced(scene, pad, glowing({ roughness: 0.7 }, 0.12), pads, false);
    instanced(scene, new THREE.ConeGeometry(0.22, 0.22, 7, 1, true).rotateX(Math.PI), glowing({ roughness: 0.5, side: THREE.DoubleSide }, 1.6, this.pulse), blooms, false);

    // ---- Moosfelsen
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
    addWorldDetail(rockMat, detail, { scale: 0.45, strength: 0.7, moss: 1, mossColor: 0x1d6a48, camFade: 2.2 });
    const rocks: Inst[] = [];
    for (const s of scatter(rng, 90, 21, PLAY_RADIUS + 4, placed, 1.8, dry(0.5))) {
      const k = rng() < 0.12 ? 2.1 : 1;
      const sx = (0.6 + rng() * 1.2) * k;
      const sy = (0.45 + rng() * 0.9) * k;
      const sz = (0.6 + rng() * 1.2) * k;
      const y = land.walk(s.x, s.z) + sy * 0.12;
      rocks.push({ x: s.x, y, z: s.z, sx, sy, sz, ry: rng() * TAU, rx: rng() * 0.3, color: 0x39445c, k: 0.8 + rng() * 0.4 });
      host.addCollider(s.x, s.z, Math.max(sx, sz) * 0.76, y - sy * 1.4, y + sy * 1.2);
    }
    instanced(scene, jitterGeometry(new THREE.IcosahedronGeometry(1, 2), 0.36, 49, 1.1), rockMat, rocks);
  }

  rules(game: Game, sound: RealmSound): Rules {
    return new MoorRules(game, sound, this);
  }
}

/** Kappen direkt vor der Kamera weich auflösen (der Glüh-Shader bleibt erhalten). */
function addFade(mat: THREE.MeshStandardMaterial, _detail: THREE.Texture): void {
  const base = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, renderer) => {
    base(sh, renderer);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vNear;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #ifdef USE_INSTANCING
          vec3 nc = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
          vNear = smoothstep(1.0, 1.35, distance(cameraPosition, nc) / max(length(instanceMatrix[0].xyz), 0.001));
        #else
          vNear = 1.0;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vNear;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (vNear < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > vNear) discard;`,
      );
  };
  mat.customProgramCacheKey = () => 'wcapfade';
}

interface Jump extends Pad {
  group: THREE.Group;
  squash: number;
  /** erst wieder scharf, wenn man heruntergegangen ist */
  armed: boolean;
}

interface Puff extends Pad {
  group: THREE.Group;
  cool: number;
}

interface Cloud {
  group: THREE.Group;
  mat: THREE.SpriteMaterial;
  x: number;
  z: number;
  life: number;
  tick: number;
}

interface Mote {
  sprite: THREE.Sprite;
  pos: THREE.Vector3;
  life: number;
  phase: number;
}

const CLOUD_R = 4.6;
const LEAP_TIME = 1.15;
const LEAP_HEIGHT = 7.5;

class MoorRules extends Rules {
  readonly first = 32;
  readonly every = 58;
  readonly duration = 16;
  readonly eventName = 'NACHTBLÜTE';
  readonly eventTip = 'Sammle die Lichter – Leben und Erfahrung';
  private jumps: Jump[] = [];
  private puffs: Puff[] = [];
  private clouds: Cloud[] = [];
  private motes: Mote[] = [];
  private leapT = -1;
  private stepT = 0;
  private wadeHit = 0;
  private combo = 0;
  private time = 0;

  constructor(
    game: Game,
    sound: RealmSound,
    private realm: MoorRealm,
  ) {
    super(game, sound);
    const tex = makeGlowTexture();
    // Sprungpilze
    const stemMat = new THREE.MeshStandardMaterial({ color: 0xd8c0d0, roughness: 0.6, emissive: 0x2a1020 });
    const capMat = glowing({ vertexColors: true, roughness: 0.45, color: 0xff48a8 }, 1.15);
    const haloMat = new THREE.SpriteMaterial({ map: tex, color: 0xff50b0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 });
    const stemGeo = stemGeometry();
    const capGeo = capGeometry();
    for (const p of realm.jumps) {
      const group = new THREE.Group();
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.scale.set(2, 0.75, 2);
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.scale.set(1.55, 1.05, 1.55);
      cap.position.y = 0.68;
      cap.castShadow = true;
      const halo = new THREE.Sprite(haloMat);
      halo.position.y = 1.2;
      halo.scale.setScalar(4.6);
      group.add(stem, cap, halo);
      group.position.set(p.x, p.y - 0.05, p.z);
      game.scene.add(group);
      this.jumps.push({ ...p, group, squash: 0, armed: true });
    }
    // Sporenblasen
    const sac = glowing({ color: 0x9a40e0, roughness: 0.3 }, 1.3);
    const sacGeo = jitterGeometry(new THREE.IcosahedronGeometry(0.42, 2), 0.14, 8, 3);
    const sacHalo = new THREE.SpriteMaterial({ map: tex, color: 0xb050ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.28 });
    for (const p of realm.puffs) {
      const group = new THREE.Group();
      for (const [x, y, z, k] of [
        [0, 0.5, 0, 1.25],
        [0.55, 0.3, 0.15, 0.75],
        [-0.4, 0.28, 0.4, 0.66],
        [-0.15, 0.25, -0.5, 0.6],
      ]) {
        const m = new THREE.Mesh(sacGeo, sac);
        m.position.set(x, y, z);
        m.scale.setScalar(k);
        group.add(m);
      }
      const halo = new THREE.Sprite(sacHalo);
      halo.position.y = 0.6;
      halo.scale.setScalar(2.8);
      group.add(halo);
      group.position.set(p.x, p.y, p.z);
      game.scene.add(group);
      this.puffs.push({ ...p, group, cool: 0 });
    }
    // Giftwolken
    const soft = makeSoftDotTexture();
    for (let i = 0; i < 8; i++) {
      const group = new THREE.Group();
      const mat = new THREE.SpriteMaterial({ map: soft, color: 0x8a3ad0, transparent: true, depthWrite: false, opacity: 0 });
      for (let k = 0; k < 16; k++) {
        const s = new THREE.Sprite(mat);
        const a = k * 2.4;
        const r = Math.sqrt(k / 16) * CLOUD_R * 0.85;
        s.position.set(Math.cos(a) * r, 0.5 + ((k * 7) % 5) * 0.34, Math.sin(a) * r);
        s.scale.setScalar(2.6 + ((k * 3) % 4) * 0.5);
        group.add(s);
      }
      group.visible = false;
      game.scene.add(group);
      this.clouds.push({ group, mat, x: 0, z: 0, life: 0, tick: 0 });
    }
    // Lichter der Nachtblüte
    const moteMats = [0x80ffd0, 0xffe080, 0xd090ff].map((c) => new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(c).multiplyScalar(2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    for (let i = 0; i < 40; i++) {
      const sprite = new THREE.Sprite(moteMats[i % 3]);
      sprite.visible = false;
      game.scene.add(sprite);
      this.motes.push({ sprite, pos: new THREE.Vector3(), life: 0, phase: i * 1.7 });
    }
  }

  warmup(): THREE.Object3D[] {
    const cloud = new THREE.Sprite(this.clouds[0].mat);
    const mote = new THREE.Sprite(this.motes[0].sprite.material);
    return [cloud, mote];
  }

  startEvent(): void {
    this.eventLeft = this.duration;
    this.sound.bloom();
    this.game.screenFlash(0x80ffd0, 0.16);
    for (const p of this.puffs) p.cool = Math.min(p.cool, 0.6);
    const player = this.game.player.pos;
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const a = Math.random() * TAU;
      const r = 3.5 + Math.sqrt(Math.random()) * 20;
      m.pos.set(player.x + Math.cos(a) * r, 0, player.z + Math.sin(a) * r);
      this.game.world.resolve(m.pos, 0.3);
      m.life = this.duration * (0.7 + Math.random() * 0.3);
      m.sprite.visible = true;
    }
  }

  stop(): void {
    this.eventLeft = 0;
    this.leapT = -1;
    this.realm.pulse.value = 0;
    const p = this.game.player;
    p.lift = 0;
    p.terrainSpeed = 1;
    for (const c of this.clouds) {
      c.life = 0;
      c.group.visible = false;
    }
    for (const m of this.motes) {
      m.life = 0;
      m.sprite.visible = false;
    }
    for (const q of this.puffs) {
      q.cool = 0;
      q.group.scale.setScalar(1);
    }
  }

  meter(): Meter | null {
    if (this.eventLeft <= 0) return null;
    return { label: 'Nachtblüte', value: this.eventLeft / this.duration, color: '#80ffd0', hint: 'Sammle die Lichter' };
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const game = this.game;
    const player = game.player;
    const water = this.realm.land.liquid;
    const t = this.time;

    if (this.eventLeft > 0) this.eventLeft -= dt;
    const target = this.eventLeft > 0 ? 0.75 + Math.sin(t * 3.2) * 0.3 : 0;
    this.realm.pulse.value += (target - this.realm.pulse.value) * Math.min(1, dt * 3);

    const pp = player.pos;
    // ---- Sprung
    if (this.leapT >= 0) {
      this.leapT += dt;
      const k = this.leapT / LEAP_TIME;
      if (k >= 1) this.land();
      else {
        player.lift = 4 * k * (1 - k) * LEAP_HEIGHT;
        if (Math.random() < 0.6) game.effects.trail(this.ground(pp.x, pp.z).setY(pp.y + 0.8), 0xff70c0);
      }
    }
    for (const j of this.jumps) {
      j.squash = Math.max(0, j.squash - dt * 1.6);
      const w = Math.sin(j.squash * 22) * j.squash;
      j.group.scale.set(1 + w * 0.5, 1 - w * 0.7 + Math.sin(t * 2 + j.x) * 0.03, 1 + w * 0.5);
      if (!this.playerIn(j.x, j.z, 2.1)) j.armed = true;
      else if (j.armed && this.leapT < 0 && !player.dead && this.playerIn(j.x, j.z, 1.5)) this.leap(j);
    }

    // ---- Moorwasser
    const wading = player.lift <= 0 && water.sdf(pp.x, pp.z) < -0.25;
    player.terrainSpeed = this.leapT >= 0 ? 1.7 : wading ? 0.66 : 1;
    if (wading) {
      this.stepT -= dt;
      if (this.stepT <= 0 && (Math.hypot(player.vel.x, player.vel.z) > 1.5 || player.dashT > 0)) {
        this.stepT = 0.34;
        const at = this.ground(pp.x, pp.z).setY(this.realm.land.surface(pp.x, pp.z));
        game.effects.ring(at, 0x60d8c0, 0.3, 1.8, 0.7, 0.45);
        game.effects.burst(at, 0x80e8d8, 4, 2.4, { up: 1.2, life: 0.4, size: 0.08 });
        this.sound.splash();
      }
    }

    for (const e of game.enemies.list) {
      if (e.gone || e.dormant) continue;
      const floats = e.hoverY > 0.2 || e.type === 'shooter';
      const wet = !floats && e.airY <= 0 && water.sdf(e.pos.x, e.pos.z) < -0.25;
      e.terrainSpeed = wet ? (e.type === 'boss' ? 0.85 : 0.6) : 1;
      if (wet) {
        this.wadeHit -= dt;
        if (this.wadeHit <= 0) {
          this.wadeHit = 0.12;
          game.effects.ring(this.ground(e.pos.x, e.pos.z).setY(this.realm.land.surface(e.pos.x, e.pos.z)), 0x60d8c0, 0.2, e.radius * 2.6, 0.6, 0.3);
        }
      }
    }

    // ---- Sporenblasen
    for (const p of this.puffs) {
      if (p.cool > 0) {
        p.cool -= dt;
        const k = clamp(1 - p.cool / 2.5, 0.001, 1);
        p.group.visible = p.cool < 2.5;
        p.group.scale.setScalar(k);
        continue;
      }
      const big = 1 + this.realm.pulse.value * 0.35;
      p.group.scale.setScalar(big * (1 + Math.sin(t * 2.6 + p.x) * 0.05));
      if (this.playerIn(p.x, p.z, 1.3) && player.lift < 1) this.burst(p);
      else if (game.enemies.list.some((e) => !e.gone && !e.dormant && (e.pos.x - p.x) ** 2 + (e.pos.z - p.z) ** 2 < (0.9 + e.radius) ** 2)) this.burst(p);
    }

    // ---- Giftwolken
    for (const c of this.clouds) {
      if (c.life <= 0) continue;
      c.life -= dt;
      const age = 5.5 - c.life;
      c.group.rotation.y += dt * 0.5;
      c.group.scale.setScalar(0.35 + Math.min(1, age * 2.2) * 0.65 + age * 0.03);
      c.mat.opacity = 0.34 * clamp(Math.min(age * 4, c.life / 1.4), 0, 1);
      if (c.life <= 0) {
        c.group.visible = false;
        continue;
      }
      c.tick -= dt;
      if (c.tick > 0) continue;
      c.tick = 0.5;
      for (const e of this.near(c.x, c.z, CLOUD_R)) {
        const dmg = e.maxHp * (e.type === 'boss' ? 0.008 : 0.075);
        game.damageEnemy(e, dmg, false, 0, 0, 0, 'dot');
        if (!e.dead) e.applySlow(0.4, 0.8);
      }
      if (this.playerIn(c.x, c.z, CLOUD_R * 0.7) && player.lift < 1) this.erode(0.012);
      game.effects.embers(this.ground(c.x, c.z), 0xc070ff, 8, CLOUD_R * 0.7, 1.4);
    }

    // ---- Lichter
    for (const m of this.motes) {
      if (m.life <= 0) continue;
      m.life -= dt;
      const dx = pp.x - m.pos.x;
      const dz = pp.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 4.5 && d > 0.01) {
        const pull = (1 - d / 4.5) * 16 * dt;
        m.pos.x += (dx / d) * pull;
        m.pos.z += (dz / d) * pull;
      }
      const y = game.world.heightAt(m.pos.x, m.pos.z) + 1 + Math.sin(t * 1.8 + m.phase) * 0.35;
      m.sprite.position.set(m.pos.x + Math.sin(t * 0.9 + m.phase) * 0.3, y, m.pos.z + Math.cos(t * 0.7 + m.phase) * 0.3);
      m.sprite.scale.setScalar((0.75 + Math.sin(t * 5 + m.phase) * 0.18) * clamp(m.life / 1.5, 0, 1));
      if (d < 1.2 && player.lift < 2 && !player.dead) {
        m.life = 0;
        game.healPlayer(player.stats.maxHp * 0.012);
        player.gainXp(player.xpNext * 0.02);
        this.sound.mote(this.combo++);
        game.effects.burst(m.sprite.position, 0x80ffd0, 8, 4, { up: 0.6, life: 0.5, size: 0.1 });
      }
      if (m.life <= 0) m.sprite.visible = false;
    }
  }

  private leap(j: Jump): void {
    const game = this.game;
    const player = game.player;
    this.leapT = 0;
    j.squash = 0.55;
    j.armed = false;
    player.invuln = Math.max(player.invuln, LEAP_TIME + 0.3);
    this.sound.boing();
    game.effects.ring(this.ground(j.x, j.z), 0xff70c0, 0.6, 4, 0.5, 0.9);
    game.effects.burst(this.ground(j.x, j.z).setY(j.y + 1), 0xff90d0, 30, 7, { up: 1.4, life: 0.7, size: 0.13 });
    game.punch(3);
  }

  private land(): void {
    const game = this.game;
    const player = game.player;
    this.leapT = -1;
    player.lift = 0;
    const p = this.ground(player.pos.x, player.pos.z).clone();
    game.effects.explosion(p, 5.5, 0xff70c0, 'light');
    game.effects.dust(p, 18, 2.4, 0x6a8a80, 1.6, 0.5);
    this.blast(p.x, p.z, 6.5, 0.4, 0xff90d0, 12, 8);
    game.audio.thud(1);
    game.shake(0.65);
    game.punch(-4);
  }

  private burst(p: Puff): void {
    p.cool = 16;
    p.group.visible = false;
    const c = this.clouds.reduce((a, b) => (b.life < a.life ? b : a));
    c.life = 5.5;
    c.tick = 0.05;
    c.x = p.x;
    c.z = p.z;
    c.group.position.set(p.x, p.y, p.z);
    c.group.visible = true;
    this.sound.puff();
    const at = this.ground(p.x, p.z).clone().setY(p.y + 0.6);
    this.game.effects.burst(at, 0xc070ff, 40, 8, { up: 0.8, life: 0.8, size: 0.15 });
    this.game.effects.ring(this.ground(p.x, p.z), 0xb050ff, 0.5, CLOUD_R, 0.45, 0.8);
  }
}
