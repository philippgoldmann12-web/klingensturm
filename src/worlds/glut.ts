import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import { boulderGeometry } from '../flora';
import { setFog } from '../fog';
import { clamp, smoothstep, TAU } from '../math';
import { fbm, mulberry32 } from '../noise';
import { lightField } from '../render/lightField';
import { makeLook, type Look } from '../render/look';
import { buildRidge } from '../render/ridge';
import { reflective } from '../render/shared';
import { makeFlame } from '../scenery';
import { makeGlowTexture, makeSoftDotTexture, makeTerrainDetail } from '../textures';
import { addWorldDetail, jitterGeometry, PLAY_RADIUS } from '../world';
import {
  arenaFloor,
  buildTerrain,
  instanced,
  Landscape,
  LiquidField,
  liquidGeometry,
  liquidMaterial,
  makeField,
  makeLights,
  makeWorldSky,
  pillarRing,
  scatter,
  Weather,
  type Inst,
  type Spot,
} from './kit';
import { Rules, type Meter, type Realm, type RealmHost, type RealmScene } from './realm';
import type { RealmSound } from './sound';

/** Glutschlund: Basalt, Lavaströme, Glutschlote und ein Vulkan, der nie schläft. */

const SUN = new THREE.Vector3(0.55, 0.42, -0.72).normalize();
const FOG = new THREE.Color(0x3c1a18);
const VOLCANO_A = -0.24;

/** Lavaströme und Lachen – von Hand gesät, damit die Arena-Umgebung immer spielbar bleibt. */
function carveLava(): LiquidField {
  const L = new LiquidField(11, 2.6);
  const rng = mulberry32(911);
  // ein paar Lachen nah am Steinkreis, damit man die Lava sofort kennenlernt
  for (const [a, r, s] of [
    [0.55, 31, 4.2],
    [2.35, 34, 5],
    [3.9, 30, 3.6],
    [5.35, 36, 4.6],
  ]) {
    L.add(Math.cos(a) * r, Math.sin(a) * r, s, Math.cos(a + 0.12) * (r + 3), Math.sin(a + 0.12) * (r + 3));
  }
  // vier lange Ströme mit Furten
  for (let k = 0; k < 4; k++) {
    let a = (k / 4) * TAU + 0.9 + rng() * 0.4;
    let x = Math.cos(a) * (44 + rng() * 10);
    let z = Math.sin(a) * (44 + rng() * 10);
    let dir = a + (k % 2 ? 1.35 : 0.25);
    for (let i = 0; i < 15; i++) {
      dir += (rng() - 0.5) * 0.9;
      const nx = x + Math.cos(dir) * 8;
      const nz = z + Math.sin(dir) * 8;
      const rr = Math.hypot(nx, nz);
      if (rr > PLAY_RADIUS + 6 || rr < 32) {
        dir += Math.PI * 0.6;
        continue;
      }
      // jede fünfte Strecke bleibt offen: dort kann man hinüber
      if (i % 5 !== 3) L.add(x, z, 2 + rng() * 1.5, nx, nz);
      x = nx;
      z = nz;
    }
  }
  for (let i = 0; i < 24; i++) {
    const a = rng() * TAU;
    const r = 46 + rng() * 108;
    L.add(Math.cos(a) * r, Math.sin(a) * r, 2.6 + rng() * 4);
  }
  return L;
}

const LOOK: Look = makeLook({
  sunDir: SUN,
  exposure: 1.02,
  shaft: new THREE.Color(0xff6a30),
  shaftPower: 0.55,
  shaftFall: 0.1,
  rays: new THREE.Color(0xff7a38),
  raysPower: 0.42,
  aoTint: new THREE.Color(0x1c0608),
  bloom: 1.1,
  lift: new THREE.Vector3(0.012, 0, 0.004),
  gain: new THREE.Vector3(1.02, 0.99, 0.97),
});

const LAVA_GLSL = /* glsl */ `
  vec2 p = vW.xz * 0.2;
  vec2 flow = vec2(uTime * 0.045, uTime * 0.03);
  vec2 warp = vec2(wFbm(p * 0.7 + flow), wFbm(p * 0.7 - flow + 5.2)) - 0.5;
  vec2 cell = wCell(p + warp * 1.7 + flow * 0.5);
  float hot = wFbm(p * 0.5 - flow * 1.6);
  float seam = smoothstep(0.2, 0.02, cell.x);
  vec3 crust = mix(vec3(0.03, 0.011, 0.01), vec3(0.11, 0.035, 0.022), wFbm(p * 3.2));
  vec3 molten = mix(vec3(0.75, 0.07, 0.005), vec3(2.0, 0.62, 0.05), smoothstep(0.35, 0.75, hot));
  float open = smoothstep(0.56, 0.74, hot);
  vec3 col = mix(crust, molten, max(seam, open));
  col += vec3(0.35, 0.05, 0.0) * smoothstep(0.55, 0.05, cell.x) * (1.0 - open);
  float shore = smoothstep(-1.2, 0.0, vSdf);
  col = mix(col, vec3(2.1, 0.7, 0.08), shore * shore * (0.65 + 0.35 * sin(uTime * 2.2 + p.x * 4.0 + p.y * 3.0)));
  gl_FragColor = vec4(col, 1.0);
`;

interface Vent {
  x: number;
  z: number;
  y: number;
  /** <0 ruht, sonst Zeit bis zum Ausbruch */
  fuse: number;
  cool: number;
}

export class GlutRealm implements Realm {
  readonly land: Landscape;
  readonly vents: Vent[] = [];
  readonly time = { value: 0 };
  /** 0..1 Ausbruch: Himmel und Vulkan glühen auf */
  readonly surge = { value: 0 };
  ventCores!: THREE.InstancedMesh;
  lavaMat!: THREE.ShaderMaterial;

  constructor() {
    this.land = new Landscape({ seed: 4, amp: 9, fine: 1.7, liquid: carveLava(), depth: 0.3 });
  }

  build(host: RealmHost): RealmScene {
    const { scene } = host;
    const land = this.land;
    const time = this.time;
    const rng = mulberry32(5150);
    const detail = makeTerrainDetail();

    setFog(SUN, new THREE.Color(0xe0582a), 0.012, 0.11, 0.38);
    scene.fog = new THREE.FogExp2(FOG.getHex(), 0.0027);
    scene.background = FOG.clone();

    const sky = makeWorldSky(
      scene,
      {
        top: 0x0b0407,
        mid: 0x260b10,
        horizon: 0x6a2414,
        warm: 0xff6420,
        sun: 0xff9a50,
        sunDir: SUN,
        disc: 0.3,
        moonDir: new THREE.Vector3(-0.6, 0.4, 0.7),
        moon: 0x9a3020,
        moonSize: 0.022,
        stars: 0.2,
        aurora: 0,
        auroraA: 0,
        auroraB: 0,
        clouds: 1,
        cloudBody: 0x140809,
        cloudLit: 0xb04018,
      },
      time,
    );
    const lights = makeLights(scene, SUN, { sky: 0xffa078, ground: 0x2c161c, hemi: 1.25, sun: 0xff9a60, sunPower: 2.5, rim: 0x7a6cff, rimPower: 1.05 });

    // ---------------- Boden
    const basaltA = new THREE.Color(0x221d22);
    const basaltB = new THREE.Color(0x3a2e30);
    const ash = new THREE.Color(0x4c4446);
    const scorch = new THREE.Color(0x140c0c);
    const rock = new THREE.Color(0x4a3438);
    buildTerrain(scene, {
      land,
      detail,
      time,
      roughness: 0.88,
      color: (c, x, z, y, ny, sdf) => {
        const n1 = fbm(x * 0.045 + 9, z * 0.045 + 2, 2, 301);
        const n2 = fbm(x * 0.15, z * 0.15, 2, 401);
        const n3 = fbm(x * 0.03 - 4, z * 0.03 + 8, 3, 517);
        c.copy(basaltA).lerp(basaltB, clamp(n1 * 1.6 - 0.3, 0, 1));
        if (n3 > 0.55) c.lerp(ash, clamp((n3 - 0.55) * 4, 0, 0.8));
        c.lerp(rock, clamp(Math.max(smoothstep(0.86, 0.66, ny), smoothstep(8, 22, y)), 0, 1));
        c.lerp(scorch, 1 - smoothstep(0.2, 3.2, sdf));
        c.multiplyScalar(0.82 + n2 * 0.34);
      },
      heat: (_x, _z, sdf) => 1 - smoothstep(0, 5.5, sdf),
      surface: /* glsl */ `
        vec2 gw = vec2(wNoise(vTW.xz * 0.4), wNoise(vTW.xz * 0.4 + 7.3)) - 0.5;
        vec2 gc = wCell(vTW.xz * 0.42 + gw * 0.9);
        float gCrack = smoothstep(0.075, 0.0, gc.x) * (1.0 - smoothstep(0.1, 0.3, 1.0 - vTN.y));
        float gMask = smoothstep(0.52, 0.74, wFbm(vTW.xz * 0.045 + 3.0));
        diffuseColor.rgb *= 0.86 + gc.y * 0.3;
        diffuseColor.rgb *= 1.0 - gCrack * 0.65;
      `,
      emissive: /* glsl */ `
        float gPulse = 0.72 + 0.28 * sin(uTime * 1.4 - length(vTW.xz) * 0.12 + gc.y * 6.0);
        float gGlow = gCrack * clamp(gMask + vHeat * 1.2, 0.0, 1.0);
        totalEmissiveRadiance += vec3(1.5, 0.3, 0.02) * gGlow * gPulse;
        totalEmissiveRadiance += vec3(0.5, 0.09, 0.0) * vHeat * vHeat * 0.55 * gPulse;
      `,
    });

    this.lavaMat = liquidMaterial(time, LAVA_GLSL);
    const lava = new THREE.Mesh(liquidGeometry(land, 1), this.lavaMat);
    lava.renderOrder = -1;
    scene.add(lava);

    this.buildArena(host, detail.detail);
    const flames = this.buildBraziers(host);
    const placed: Spot[] = [];
    // Schlote zuerst, damit nichts auf ihnen wächst
    this.buildVents(scene, rng, placed);
    this.buildProps(host, rng, detail.detail, placed);
    this.buildTitan(host, placed);
    const volcano = this.buildVolcano(scene);
    buildRidge(scene, { base: (x, z) => land.bed(x, z), peak: 105, lift: 8, rock: 0x120a0d, lit: 0x54302c, cap: 0x3a2c30, capFrom: 40, capTo: 85, seed: 1400, sharp: 1.6 });

    const field = makeField(land, () => 0);
    const ashFall = new Weather(scene, field, { count: 1300, box: 54, height: 18, rise: -0.7, windX: 1.1, windZ: 0.5, size: [0.035, 0.1], colorA: 0x6a5c5c, colorB: 0x2a2224, alpha: 0.75, swirl: 0.9 });
    const embers = new Weather(scene, field, { count: 620, box: 50, height: 11, rise: 1.15, windX: 0.8, windZ: 0.2, size: [0.03, 0.09], colorA: 0xff5a14, colorB: 0xffb040, boost: 2.4, alpha: 0.95, additive: true, swirl: 1.1, twinkle: 0.7 });

    let t = 0;
    const liquid = land.liquid;
    return {
      field,
      look: LOOK,
      sky,
      blocked: (x, z, r) => liquid.sdf(x, z) < r + 0.3 || this.vents.some((v) => (v.x - x) ** 2 + (v.z - z) ** 2 < (r + 1.4) ** 2),
      update: (dt, focus, camera) => {
        t += dt;
        time.value = t;
        lights.follow(focus);
        sky.position.copy(camera);
        const surge = this.surge.value;
        (sky.material as THREE.ShaderMaterial).uniforms.pulse.value = surge * (0.55 + Math.sin(t * 9) * 0.12);
        volcano(dt, t, surge);
        ashFall.alpha = 0.75 + surge * 0.25;
        ashFall.update(dt, camera, focus);
        embers.rise = 1.15 + surge * 1.6;
        embers.update(dt, camera, focus);
        for (const f of flames) {
          const n = Math.sin(t * 11 + f.seed) * 0.5 + Math.sin(t * 17.3 + f.seed * 2.1) * 0.3;
          f.glow.scale.setScalar(4.4 + n * 0.5);
          (f.glow.material as THREE.SpriteMaterial).opacity = 0.34 + n * 0.09;
        }
      },
    };
  }

  private buildArena(host: RealmHost, detail: THREE.Texture): void {
    const { scene } = host;
    arenaFloor(scene, detail, {
      tint: 0x96726a,
      glow: 0xff5a14,
      glowPower: 1.5,
      roughness: 0.72,
      edge: 0x100808,
      time: this.time,
      surface: /* glsl */ `
        vec2 aw = vec2(wNoise(vFW * 0.5), wNoise(vFW * 0.5 + 9.1)) - 0.5;
        float aCrack = smoothstep(0.055, 0.0, wCell(vFW * 0.36 + aw).x) * smoothstep(0.42, 0.7, wFbm(vFW * 0.11 + 4.0)) * smoothstep(4.0, 9.0, length(vFW));
        diffuseColor.rgb *= 1.0 - aCrack * 0.7;
      `,
      emissive: 'totalEmissiveRadiance += vec3(1.4, 0.28, 0.02) * aCrack * (0.6 + 0.4 * sin(uTime * 1.6 - length(vFW) * 0.7));',
    });

    // Basaltsäulen mit glühenden Ringen
    const stone = new THREE.MeshStandardMaterial({ color: 0x3a3036, roughness: 0.82, flatShading: true });
    addWorldDetail(stone, detail, { scale: 0.35, strength: 0.6, camFade: 2.6 });
    const glow = new THREE.MeshStandardMaterial({ color: 0x2a0c04, emissive: 0xff5a10, emissiveIntensity: 2.2 });
    const geo = new THREE.CylinderGeometry(0.56, 0.66, 1, 6, 1);
    geo.translate(0, 0.5, 0);
    const shafts: Inst[] = [];
    const rings: Inst[] = [];
    for (const p of pillarRing()) {
      const y = this.land.walk(p.x, p.z) - 0.05;
      shafts.push({ x: p.x, y, z: p.z, sx: 1.05, sy: p.h, sz: 1.05, ry: p.a });
      shafts.push({ x: p.x + 0.55, y, z: p.z + 0.35, sx: 0.6, sy: p.h * 0.55, sz: 0.6, ry: p.a * 2 });
      rings.push({ x: p.x, y: y + p.h * 0.7, z: p.z, ry: p.a });
      host.addCollider(p.x, p.z, 0.85, y - 0.5, y + p.h + 0.8);
    }
    instanced(scene, geo, stone, shafts);
    instanced(scene, new THREE.CylinderGeometry(0.66, 0.66, 0.07, 6, 1, true), glow, rings, false);
  }

  private buildBraziers(host: RealmHost): { glow: THREE.Sprite; seed: number }[] {
    const { scene } = host;
    const out: { glow: THREE.Sprite; seed: number }[] = [];
    const iron = new THREE.MeshStandardMaterial({ color: 0x2a2228, roughness: 0.5, metalness: 0.7, side: THREE.DoubleSide });
    const hot = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a1a).multiplyScalar(1.6) });
    const tex = makeGlowTexture();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 15;
      const z = Math.sin(a) * 15;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.55, 1, 6), iron);
      stem.position.set(x, 0.5, z);
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.3, 0.45, 6, 1, true), iron);
      dish.position.set(x, 1.1, z);
      const coals = new THREE.Mesh(new THREE.CircleGeometry(0.66, 6).rotateX(-Math.PI / 2), hot);
      coals.position.set(x, 1.22, z);
      stem.castShadow = dish.castShadow = true;
      const flame = makeFlame(1.2, 1.9, i * 2.7 + 1, this.time);
      flame.position.set(x, 1.2, z);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xff7a2a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 }));
      glow.position.set(x, 1.9, z);
      glow.scale.setScalar(4.4);
      scene.add(stem, dish, coals, flame, glow);
      host.addCollider(x, z, 0.55, -0.4, 1.5);
      out.push({ glow, seed: i * 1.9 });
      lightField.add(x, 2.1, z, 0xff6a24, 11, 2.6, 1);
    }
    return out;
  }

  private buildVents(scene: THREE.Scene, rng: () => number, placed: Spot[]): void {
    // drei nah an der Arena, der Rest im Land
    const near: Spot[] = [1.3, 3.2, 4.65].map((a) => ({ x: Math.cos(a) * 26, z: Math.sin(a) * 26, r: 3 }));
    placed.push(...near);
    const far = scatter(rng, 30, 30, 130, placed, 3, (x, z) => this.land.liquid.sdf(x, z) > 4);
    for (const s of [...near, ...far]) this.vents.push({ x: s.x, z: s.z, y: this.land.walk(s.x, s.z), fuse: -1, cool: 0 });

    const rockGeo = jitterGeometry(new THREE.IcosahedronGeometry(0.5, 1), 0.25, 61, 2);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x2a1c1c, roughness: 0.9, flatShading: true });
    const rim: Inst[] = [];
    for (const v of this.vents) {
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * TAU + rng() * 0.3;
        const x = v.x + Math.cos(a) * (1.25 + rng() * 0.25);
        const z = v.z + Math.sin(a) * (1.25 + rng() * 0.25);
        rim.push({ x, y: this.land.walk(x, z), z, sx: 0.6 + rng() * 0.6, sy: 0.4 + rng() * 0.5, sz: 0.6 + rng() * 0.6, ry: rng() * TAU });
      }
    }
    instanced(scene, rockGeo, rockMat, rim);
    const core = new THREE.CircleGeometry(1.15, 14).rotateX(-Math.PI / 2);
    this.ventCores = instanced(
      scene,
      core,
      new THREE.MeshBasicMaterial(),
      this.vents.map((v) => ({ x: v.x, y: v.y + 0.09, z: v.z, color: 0x7a1e06 })),
      false,
    );
    this.ventCores.frustumCulled = false;
  }

  private buildProps(host: RealmHost, rng: () => number, detail: THREE.Texture, placed: Spot[]): void {
    const { scene } = host;
    const land = this.land;
    const dry = (m: number) => (x: number, z: number) => land.liquid.sdf(x, z) > m && Math.hypot(x, z) < PLAY_RADIUS + 10;

    // ---- Basaltsäulen-Gruppen
    const colMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, flatShading: true });
    addWorldDetail(colMat, detail, { scale: 0.4, strength: 0.6, camFade: 2.4 });
    const hex = new THREE.CylinderGeometry(0.62, 0.66, 1, 6);
    hex.translate(0, 0.5, 0);
    const columns: Inst[] = [];
    for (const s of scatter(rng, 62, 27, PLAY_RADIUS + 8, placed, 3.2, dry(2.5))) {
      const n = 4 + Math.floor(rng() * 6);
      const tall = 1.4 + rng() * rng() * 6;
      for (let i = 0; i < n; i++) {
        const a = i * 2.4;
        const d = i === 0 ? 0 : 0.75 + Math.sqrt(i) * 0.42;
        const x = s.x + Math.cos(a) * d;
        const z = s.z + Math.sin(a) * d;
        const h = tall * (1 - d * 0.24) * (0.55 + rng() * 0.6);
        columns.push({ x, y: land.walk(x, z) - 0.3, z, sx: 0.9 + rng() * 0.2, sy: Math.max(0.6, h), sz: 0.9 + rng() * 0.2, ry: rng() * 0.3, color: rng() < 0.5 ? 0x3c3038 : 0x4a3a3c, k: 0.8 + rng() * 0.3 });
      }
      host.addCollider(s.x, s.z, 1.7, land.walk(s.x, s.z) - 1, land.walk(s.x, s.z) + tall);
    }
    instanced(scene, hex, colMat, columns);

    // ---- verkohlte Bäume
    const limb = (len: number, r0: number, r1: number, x: number, y: number, z: number, rz: number, ry: number) => {
      const g = new THREE.CylinderGeometry(r1, r0, len, 5);
      g.translate(0, len / 2, 0);
      g.rotateZ(rz);
      g.rotateY(ry);
      g.translate(x, y, z);
      return g;
    };
    const tree = mergeGeometries([
      limb(3.2, 0.34, 0.2, 0, 0, 0, 0.04, 0),
      limb(2, 0.2, 0.05, 0, 3.1, 0, 0.22, 0.6),
      limb(1.8, 0.14, 0.02, 0, 2.2, 0, 1.05, 0),
      limb(1.5, 0.12, 0.02, 0, 2.7, 0, 0.9, 2.4),
      limb(1.2, 0.1, 0.02, 0, 1.6, 0, 1.25, 4.1),
      limb(1.0, 0.07, 0.01, -0.75, 3.0, 0.1, 0.35, 0.2),
    ])!;
    const bark = new THREE.MeshStandardMaterial({ color: 0x1c1214, roughness: 1 });
    addWorldDetail(bark, detail, { scale: 0.9, strength: 0.9, camFade: 2.4 });
    const trees: Inst[] = [];
    for (const s of scatter(rng, 120, 26, PLAY_RADIUS + 12, placed, 1.6, dry(1.5))) {
      const k = 0.8 + rng() * 0.7;
      const y = land.walk(s.x, s.z) - 0.1;
      trees.push({ x: s.x, y, z: s.z, sx: k, ry: rng() * TAU, rx: (rng() - 0.5) * 0.16, rz: (rng() - 0.5) * 0.16 });
      host.addCollider(s.x, s.z, 0.4 * k, y - 0.5, y + 4.2 * k);
    }
    instanced(scene, tree, bark, trees);

    // ---- Felsen
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    addWorldDetail(rockMat, detail, { scale: 0.4, strength: 0.75, camFade: 2.2, bump: 1 });
    const rocks: Inst[] = [];
    for (const s of scatter(rng, 110, 22, PLAY_RADIUS + 4, placed, 1.8, dry(2))) {
      const k = rng() < 0.14 ? 2.1 : 1;
      const sx = (0.6 + rng() * 1.2) * k;
      const sy = (0.5 + rng()) * k;
      const sz = (0.6 + rng() * 1.2) * k;
      const y = land.walk(s.x, s.z) + sy * 0.12;
      rocks.push({ x: s.x, y, z: s.z, sx, sy, sz, ry: rng() * TAU, rx: rng() * 0.4, color: 0x44343a, k: 0.75 + rng() * 0.4 });
      host.addCollider(s.x, s.z, Math.max(sx, sz) * 0.76, y - sy * 1.4, y + sy * 1.2);
    }
    for (let v = 0; v < 3; v++) instanced(scene, boulderGeometry(43 + v * 7), rockMat, rocks.filter((_, i) => i % 3 === v));

    // ---- Obsidiansplitter (ohne Kollision)
    const obsidian = reflective(new THREE.MeshStandardMaterial({ color: 0x1a0e22, roughness: 0.12, metalness: 0.65, flatShading: true, emissive: 0x2a0806 }), 2.2);
    const shard = new THREE.ConeGeometry(0.22, 1.3, 4);
    shard.translate(0, 0.55, 0);
    const shards: Inst[] = [];
    for (const s of scatter(rng, 90, 20, PLAY_RADIUS, placed, 1, dry(0.8))) {
      for (let i = 0; i < 3; i++) {
        const x = s.x + (rng() - 0.5) * 1.3;
        const z = s.z + (rng() - 0.5) * 1.3;
        shards.push({ x, y: land.walk(x, z) - 0.15, z, sx: 0.6 + rng() * 0.9, sy: 0.5 + rng() * 1.1, sz: 0.6 + rng() * 0.9, ry: rng() * TAU, rx: (rng() - 0.5) * 0.8, rz: (rng() - 0.5) * 0.8 });
      }
    }
    instanced(scene, shard, obsidian, shards);
  }

  /** Die Rippen und der Schädel eines gefallenen Titanen. */
  private buildTitan(host: RealmHost, placed: Spot[]): void {
    const { scene } = host;
    const bone = new THREE.MeshStandardMaterial({ color: 0x9a8474, roughness: 0.75, flatShading: true, emissive: 0x1a0a06 });
    const at = 0.2;
    const cx = Math.cos(at) * 56;
    const cz = Math.sin(at) * 56;
    const along = new THREE.Vector2(Math.cos(at + 1.9), Math.sin(at + 1.9));
    const side = new THREE.Vector2(-along.y, along.x);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const s = (i - 2.5) * 3.4;
      const size = 1 - Math.abs(i - 2) * 0.11;
      for (const dir of [1, -1]) {
        const base = new THREE.Vector3(cx + along.x * s, 0, cz + along.y * s);
        const foot = new THREE.Vector3(base.x + side.x * 6.5 * size * dir, 0, base.z + side.y * 6.5 * size * dir);
        const gy = this.land.walk(foot.x, foot.z);
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(foot.x, gy - 1, foot.z),
          new THREE.Vector3(base.x + side.x * 7.6 * size * dir, gy + 4 * size, base.z + side.y * 7.6 * size * dir),
          new THREE.Vector3(base.x + side.x * 4.6 * size * dir, gy + 8.2 * size, base.z + side.y * 4.6 * size * dir),
          new THREE.Vector3(base.x + side.x * 1.1 * dir, gy + 9 * size, base.z + side.y * 1.1 * dir),
        ]);
        const rib = new THREE.TubeGeometry(curve, 18, 0.52 * size, 6, false);
        // zur Spitze hin verjüngen
        const pos = rib.attributes.position as THREE.BufferAttribute;
        const p = new THREE.Vector3();
        const c = new THREE.Vector3();
        for (let v = 0; v < pos.count; v++) {
          const u = Math.floor(v / 7) / 18;
          curve.getPointAt(Math.min(1, u), c);
          p.fromBufferAttribute(pos, v).sub(c).multiplyScalar(1 - u * 0.78).add(c);
          pos.setXYZ(v, p.x, p.y, p.z);
        }
        parts.push(rib);
        host.addCollider(foot.x, foot.z, 0.8, gy - 1, gy + 4);
        placed.push({ x: foot.x, z: foot.z, r: 2 });
      }
      const v = new THREE.DodecahedronGeometry(1.05 * size);
      v.translate(cx + along.x * s, this.land.walk(cx + along.x * s, cz + along.y * s) + 0.4, cz + along.y * s);
      parts.push(v);
    }
    // Schädel
    const hx = cx - along.x * 14.5;
    const hz = cz - along.y * 14.5;
    const gy = this.land.walk(hx, hz);
    const skull = new THREE.Group();
    const head = new THREE.Mesh(jitterGeometry(new THREE.IcosahedronGeometry(3.2, 2), 0.5, 71, 0.6), bone);
    head.scale.set(1, 0.85, 1.15);
    head.position.y = 2.2;
    const jaw = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 1.4, 1.5, 7), bone);
    jaw.position.set(0, 0.5, 1.7);
    const eye = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4a10).multiplyScalar(2.4) });
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), eye);
      e.position.set(s * 1.25, 2.55, 3.05);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.75, 5.5, 6), bone);
      horn.position.set(s * 2.9, 4.6, -0.6);
      horn.rotation.z = -s * 0.75;
      horn.rotation.x = -0.35;
      horn.castShadow = true;
      skull.add(e, horn);
    }
    head.castShadow = jaw.castShadow = true;
    skull.add(head, jaw);
    skull.position.set(hx, gy - 0.4, hz);
    // blickt zur Arena
    skull.rotation.y = Math.atan2(-hx, -hz);
    scene.add(skull);
    host.addCollider(hx, hz, 3.3, gy - 1, gy + 5);
    placed.push({ x: hx, z: hz, r: 5 });
    const ribs = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!, bone);
    ribs.castShadow = ribs.receiveShadow = true;
    scene.add(ribs);
  }

  private buildVolcano(scene: THREE.Scene): (dt: number, t: number, surge: number) => void {
    const dist = 520;
    const x = Math.cos(VOLCANO_A) * dist;
    const z = Math.sin(VOLCANO_A) * dist;
    const H = 215;
    const profile = [
      [330, -10],
      [235, 30],
      [160, 78],
      [105, 130],
      [66, 178],
      [46, H],
      [34, H - 14],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const geo = new THREE.LatheGeometry(profile, 72);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const k = 1 + (fbm(Math.atan2(pz, px) * 7 + 3, py * 0.035, 3, 77) - 0.5) * 0.5;
      pos.setXYZ(i, px * k, py + (fbm(px * 0.06, pz * 0.06, 2, 78) - 0.5) * 14, pz * k);
    }
    const flat = geo.toNonIndexed();
    flat.computeVertexNormals();
    const u = { uTime: { value: 0 }, uSurge: { value: 0 }, uHaze: { value: new THREE.Color(0x46180f) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: u,
      fog: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vP;
        varying vec3 vN;
        void main() {
          vP = position;
          vN = normal;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uSurge;
        uniform vec3 uHaze;
        varying vec3 vP;
        varying vec3 vN;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p) {
          vec2 i = floor(p), f = fract(p), k = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), k.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), k.x), k.y);
        }
        void main() {
          vec3 nn = normalize(vN);
          float lit = max(dot(nn, normalize(vec3(-0.6, 0.5, 0.4))), 0.0);
          vec3 col = vec3(0.018, 0.008, 0.01) + vec3(0.07, 0.02, 0.016) * lit;
          float a = atan(vP.z, vP.x);
          float y = vP.y / ${H.toFixed(1)};
          float wig = n(vec2(a * 9.0, y * 6.0)) * 0.5 + n(vec2(a * 23.0, y * 15.0)) * 0.2;
          float river = 1.0 - smoothstep(0.0, 0.055, abs(fract((a + wig * 0.55) * 1.75) - 0.5));
          float flow = 0.6 + 0.4 * sin(y * 46.0 + uTime * 2.2 + n(vec2(a * 14.0, 0.0)) * 9.0);
          float reach = smoothstep(0.28 - uSurge * 0.2, 0.95, y + n(vec2(a * 3.0, 2.0)) * 0.3);
          col += vec3(2.2, 0.45, 0.02) * river * flow * reach * (0.85 + uSurge * 0.8);
          col += vec3(2.6, 0.7, 0.05) * smoothstep(0.93, 1.02, y) * (0.8 + uSurge);
          col = mix(col, uHaze, clamp(0.62 - y * 0.55, 0.0, 0.75) * (1.0 - clamp(river * reach, 0.0, 1.0) * 0.5));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const mountain = new THREE.Mesh(flat, mat);
    mountain.position.set(x, 0, z);
    scene.add(mountain);

    const tex = makeGlowTexture();
    const crater = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xff6a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    crater.position.set(x, H + 8, z);
    scene.add(crater);

    const soft = makeSoftDotTexture();
    const puffs: { s: THREE.Sprite; p: number; off: number }[] = [];
    for (let i = 0; i < 34; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color: 0x1a0c0c, transparent: true, depthWrite: false, fog: false, opacity: 0 }));
      s.renderOrder = -2;
      scene.add(s);
      puffs.push({ s, p: i / 34, off: (i * 2.399) % TAU });
    }
    // Glutbrocken, die aus dem Krater geschleudert werden
    const bits: { s: THREE.Sprite; v: THREE.Vector3; t: number }[] = [];
    const bitMat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(0xff8a30).multiplyScalar(2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    for (let i = 0; i < 26; i++) {
      const s = new THREE.Sprite(bitMat);
      s.visible = false;
      scene.add(s);
      bits.push({ s, v: new THREE.Vector3(), t: 0 });
    }
    const hot = new THREE.Color(0x7a2a10);
    const dark = new THREE.Color(0x140a0c);

    return (dt, t, surge) => {
      u.uTime.value = t;
      u.uSurge.value = surge;
      crater.scale.setScalar(130 + Math.sin(t * 2.3) * 10 + surge * 110);
      (crater.material as THREE.SpriteMaterial).opacity = 0.55 + surge * 0.4;
      for (const f of puffs) {
        f.p = (f.p + dt * (0.022 + surge * 0.05)) % 1;
        const p = f.p;
        f.s.position.set(x + Math.sin(f.off + t * 0.11) * p * 55 - p * p * 140, H + 4 + p * 260, z + Math.cos(f.off * 1.7) * p * 45 + p * p * 60);
        f.s.scale.setScalar(55 + p * 190);
        const m = f.s.material as THREE.SpriteMaterial;
        m.opacity = smoothstep(0, 0.06, p) * (1 - smoothstep(0.6, 1, p)) * 0.82;
        m.color.copy(hot).lerp(dark, smoothstep(0, 0.28 + surge * 0.2, p));
      }
      for (const b of bits) {
        if (b.t <= 0) {
          if (Math.random() < dt * (0.08 + surge * 3)) {
            b.t = 4;
            b.s.visible = true;
            b.s.position.set(x, H, z);
            b.v.set((Math.random() - 0.5) * 70, 50 + Math.random() * 70, (Math.random() - 0.5) * 70);
          }
          continue;
        }
        b.t -= dt;
        b.v.y -= 30 * dt;
        b.s.position.addScaledVector(b.v, dt);
        b.s.scale.setScalar(5 + b.t * 3);
        if (b.t <= 0) b.s.visible = false;
      }
    };
  }

  rules(game: Game, sound: RealmSound): Rules {
    return new GlutRules(game, sound, this);
  }
}

interface Bomb {
  mesh: THREE.Mesh;
  t: number;
  dur: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

interface Patch {
  mesh: THREE.Mesh;
  life: number;
  x: number;
  z: number;
}

const PATCH_R = 2.3;
const BOMB_FLIGHT = 1.35;

class GlutRules extends Rules {
  readonly first = 40;
  readonly every = 70;
  readonly duration = 11;
  readonly eventName = 'VULKANAUSBRUCH';
  readonly eventTip = 'Lavabomben! Raus aus den Kreisen';
  private ventT = 3;
  private bombT = 0;
  private lavaT = 0;
  private enemyT = 0;
  private inLava = false;
  private bombs: Bomb[] = [];
  private patches: Patch[] = [];
  private color = new THREE.Color();

  constructor(
    game: Game,
    sound: RealmSound,
    private realm: GlutRealm,
  ) {
    super(game, sound);
    const rock = new THREE.MeshStandardMaterial({ color: 0x2a0e08, emissive: 0xff5a10, emissiveIntensity: 2.4, flatShading: true });
    const rockGeo = jitterGeometry(new THREE.IcosahedronGeometry(0.75, 1), 0.3, 91, 1.6);
    for (let i = 0; i < 16; i++) {
      const mesh = new THREE.Mesh(rockGeo, rock);
      mesh.visible = false;
      game.scene.add(mesh);
      this.bombs.push({ mesh, t: -1, dur: 1, from: new THREE.Vector3(), to: new THREE.Vector3() });
    }
    // Brandpfützen: dieselbe Lava wie im Gelände
    const disc = new THREE.CircleGeometry(PATCH_R, 22).rotateX(-Math.PI / 2);
    const p = disc.attributes.position as THREE.BufferAttribute;
    const sdf = new Float32Array(p.count);
    for (let i = 1; i < p.count; i++) {
      const k = 0.9 + Math.sin(i * 2.7) * 0.07 + Math.sin(i * 1.1) * 0.06;
      p.setXYZ(i, p.getX(i) * k, 0, p.getZ(i) * k);
      sdf[i] = -0.55;
    }
    sdf[0] = -1.6;
    disc.setAttribute('aSdf', new THREE.BufferAttribute(sdf, 1));
    for (let i = 0; i < 16; i++) {
      const mesh = new THREE.Mesh(disc, realm.lavaMat);
      mesh.visible = false;
      game.scene.add(mesh);
      this.patches.push({ mesh, life: 0, x: 0, z: 0 });
    }
  }

  warmup(): THREE.Object3D[] {
    return [new THREE.Mesh(this.bombs[0].mesh.geometry, this.bombs[0].mesh.material)];
  }

  startEvent(): void {
    this.eventLeft = this.duration;
    this.bombT = 0.6;
    this.sound.rumble(3.5);
    this.game.shake(0.7);
    this.game.screenFlash(0xff6a20, 0.22);
  }

  stop(): void {
    this.eventLeft = 0;
    this.realm.surge.value = 0;
    for (const b of this.bombs) {
      b.t = -1;
      b.mesh.visible = false;
    }
    for (const p of this.patches) {
      p.life = 0;
      p.mesh.visible = false;
    }
    for (const v of this.realm.vents) v.fuse = -1;
  }

  meter(): Meter | null {
    return this.inLava ? { label: 'Lava!', value: 1, color: '#ff6a20', hint: 'Raus hier – oder lock die Horde hinein' } : null;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const game = this.game;
    const player = game.player;
    const sdf = this.realm.land.liquid;
    // wo mehrere Helden verstreut kämpfen, brodelt es öfter
    const crowd = game.coop ? 1 + (game.heroes.length - 1) * 0.6 : 1;

    // ---- Ausbruch
    const want = this.eventLeft > 0 ? 1 : 0;
    this.realm.surge.value += (want - this.realm.surge.value) * Math.min(1, dt * 1.2);
    if (this.eventLeft > 0) {
      this.eventLeft -= dt;
      this.bombT -= dt;
      if (this.bombT <= 0 && this.eventLeft > 1.2 && !game.puppets) {
        this.bombT = 0.34 / crowd;
        this.dropBomb();
        if (Math.random() < 0.2) game.shake(0.18);
      }
    }
    this.updateBombs(dt);

    // ---- Schlote
    this.ventT -= dt;
    if (this.ventT <= 0 && !game.puppets) {
      this.ventT = (1 / crowd) * (this.eventLeft > 0 ? 0.55 : 1.5) * (0.6 + Math.random() * 0.8);
      this.lightVent();
    }
    this.updateVents(dt);

    // ---- Lava unter den Füßen
    const pp = player.pos;
    let burning = sdf.sdf(pp.x, pp.z) < -0.25;
    for (const p of this.patches) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const k = clamp(Math.min(p.life / 1.2, 1), 0, 1);
      p.mesh.scale.set(k, 1, k);
      if (p.life <= 0) p.mesh.visible = false;
      else if (!burning && this.playerIn(p.x, p.z, PATCH_R * k * 0.8)) burning = true;
    }
    this.inLava = burning && !player.dead;
    if (burning && player.dashT <= 0) {
      this.lavaT -= dt;
      if (this.lavaT <= 0) {
        this.lavaT = 0.4;
        this.erode(0.048);
        this.sound.sizzle();
        game.effects.embers(pp, 0xff7a20, 10, 0.6, 3);
      }
    } else this.lavaT = Math.min(this.lavaT, 0.12);

    // ---- Horde in der Lava
    this.onHorde(() => this.scorch(dt));
  }

  /** Gegner in der Lava verbrennen, die übrigen gehen ihr aus dem Weg */
  private scorch(dt: number): void {
    const game = this.game;
    const sdf = this.realm.land.liquid;
    this.enemyT -= dt;
    const check = this.enemyT <= 0;
    if (check) this.enemyT = 0.25;
    for (const e of game.enemies.list) {
      if (e.gone || e.dormant) continue;
      const d = sdf.sdf(e.pos.x, e.pos.z);
      let hot = d < -0.2 && e.airY < 0.4;
      if (check && !hot) hot = this.patches.some((p) => p.life > 0 && (e.pos.x - p.x) ** 2 + (e.pos.z - p.z) ** 2 < PATCH_R * PATCH_R);
      if (check && hot) {
        e.applyBurn(e.maxHp * (e.type === 'boss' ? 0.018 : 0.22), 1.3);
        if (Math.random() < 0.5) game.effects.embers(this.ground(e.pos.x, e.pos.z), 0xff7a20, 5, e.radius, 3);
      }
      if (d < 0.8) {
        // Richtung aus der Lava heraus
        const gx = sdf.sdf(e.pos.x + 0.7, e.pos.z) - sdf.sdf(e.pos.x - 0.7, e.pos.z);
        const gz = sdf.sdf(e.pos.x, e.pos.z + 0.7) - sdf.sdf(e.pos.x, e.pos.z - 0.7);
        const l = Math.hypot(gx, gz) || 1;
        this.steerAround(e, e.pos.x - gx / l, e.pos.z - gz / l, 0.8 - d, dt);
      }
    }
  }

  override remote(what: string, a: number, b: number): void {
    if (!this.game.puppets) return;
    if (what === 'vent' && this.realm.vents[a]) this.ignite(this.realm.vents[a]);
    else if (what === 'bomb') this.launch(a, b);
  }

  private lightVent(): void {
    const p = this.focus.pos;
    const free = this.realm.vents.filter((v) => v.fuse < 0 && v.cool <= 0 && (v.x - p.x) ** 2 + (v.z - p.z) ** 2 < 30 * 30);
    if (!free.length) return;
    // am liebsten dort, wo sich Gegner drängen
    let best = free[Math.floor(Math.random() * free.length)];
    if (Math.random() < 0.55) {
      let score = 0;
      for (const v of free) {
        const n = this.near(v.x, v.z, 4.5).length + Math.random();
        if (n > score) {
          score = n;
          best = v;
        }
      }
    }
    this.signal('vent', this.realm.vents.indexOf(best));
    this.ignite(best);
  }

  private ignite(v: Vent): void {
    v.fuse = 1.35;
    v.cool = 0;
    const at = this.ground(v.x, v.z);
    this.scenery(() => {
      this.game.effects.telegraph(at, 3.5, 1.35, 0xff6a14);
      this.sound.sizzle();
    }, at.clone());
  }

  private updateVents(dt: number): void {
    const vents = this.realm.vents;
    let dirty = false;
    for (let i = 0; i < vents.length; i++) {
      const v = vents[i];
      v.cool = Math.max(0, v.cool - dt);
      if (v.fuse < 0 && v.cool <= 0) continue;
      let glow = 1;
      if (v.fuse >= 0) {
        v.fuse -= dt;
        glow = 1 + (1.35 - v.fuse) * 4;
        if (v.fuse <= 0) {
          v.fuse = -1;
          v.cool = 4;
          this.erupt(v);
        }
      } else glow = 1 + v.cool * 0.3;
      this.ventCores.setColorAt(i, this.color.setHex(0x7a1e06).multiplyScalar(glow));
      dirty = true;
    }
    if (dirty && this.ventCores.instanceColor) this.ventCores.instanceColor.needsUpdate = true;
  }

  private get ventCores(): THREE.InstancedMesh {
    return this.realm.ventCores;
  }

  private erupt(v: Vent): void {
    const game = this.game;
    const at = this.ground(v.x, v.z).clone();
    game.effects.explosion(at, 3.4, 0xff6a14, 'fire');
    game.effects.beam(at, 0xff7a20, 1.5, 11, 0.8);
    game.effects.embers(at, 0xffa040, 34, 1.4, 9);
    this.onHorde(() => this.blast(v.x, v.z, 3.6, 0.42, 0xff7a20, 5, 12), at);
    const p = game.player.pos;
    const d = Math.hypot(p.x - v.x, p.z - v.z);
    this.sound.geyser(clamp(1.2 - d / 30, 0.15, 1));
    if (d < 3.2 && game.player.lift < 1) this.strikePlayer(0.14);
    if (d < 14) game.shake(0.28);
  }

  private dropBomb(): void {
    const p = this.focus;
    let x: number;
    let z: number;
    const enemies = this.game.enemies.list;
    const target = Math.random() < 0.4 && enemies.length ? enemies[Math.floor(Math.random() * enemies.length)] : null;
    if (target && !target.gone && (target.pos.x - p.pos.x) ** 2 + (target.pos.z - p.pos.z) ** 2 < 500) {
      x = target.pos.x;
      z = target.pos.z;
    } else if (Math.random() < 0.18) {
      // eine gezielt vor die Füße
      x = p.pos.x + p.vel.x * 0.8 + (Math.random() - 0.5) * 2;
      z = p.pos.z + p.vel.z * 0.8 + (Math.random() - 0.5) * 2;
    } else {
      const a = Math.random() * TAU;
      const r = 3 + Math.sqrt(Math.random()) * 17;
      x = p.pos.x + Math.cos(a) * r;
      z = p.pos.z + Math.sin(a) * r;
    }
    this.signal('bomb', x, z);
    this.launch(x, z);
  }

  private launch(x: number, z: number): void {
    const b = this.bombs.find((q) => q.t < 0);
    if (!b) return;
    b.to.set(x, this.game.world.heightAt(x, z), z);
    b.from.set(x + Math.cos(VOLCANO_A) * 16, b.to.y + 30, z + Math.sin(VOLCANO_A) * 16);
    b.t = 0;
    b.dur = BOMB_FLIGHT;
    b.mesh.visible = true;
    b.mesh.position.copy(b.from);
    this.scenery(() => {
      this.game.effects.telegraph(b.to, 3, BOMB_FLIGHT, 0xff3a10);
      this.sound.whistle();
    }, b.to);
  }

  private updateBombs(dt: number): void {
    const game = this.game;
    for (const b of this.bombs) {
      if (b.t < 0) continue;
      b.t += dt;
      const k = Math.min(1, b.t / b.dur);
      b.mesh.position.lerpVectors(b.from, b.to, k * k);
      b.mesh.rotation.x += dt * 6;
      b.mesh.rotation.z += dt * 4;
      const m = b.mesh.position;
      game.effects.glow(m.x, m.y, m.z, 0xff6a14, 2.2, 0.16, 1.6, 1.3, 0.7);
      if (k < 1) continue;
      b.t = -1;
      b.mesh.visible = false;
      game.effects.explosion(b.to, 3, 0xff6a14, 'fire');
      this.onHorde(() => this.blast(b.to.x, b.to.z, 3.4, 0.5, 0xff7a20, 9, 8), b.to);
      if (this.playerIn(b.to.x, b.to.z, 2.9) && game.player.lift < 1) this.strikePlayer(0.15);
      this.scenery(() => game.audio.explosion(0.6), b.to);
      const p = this.patches.find((q) => q.life <= 0);
      // nur auf trockenem Boden bleibt eine Pfütze
      if (p && this.realm.land.liquid.sdf(b.to.x, b.to.z) > 0.5) {
        p.life = 6;
        p.x = b.to.x;
        p.z = b.to.z;
        p.mesh.position.set(b.to.x, b.to.y + 0.07, b.to.z);
        p.mesh.rotation.y = Math.random() * TAU;
        p.mesh.scale.set(1, 1, 1);
        p.mesh.visible = true;
      }
    }
  }
}
