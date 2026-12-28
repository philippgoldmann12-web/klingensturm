import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import { setFog } from '../fog';
import { boulderGeometry, firCrown, firTrunk, foliageMaterial, plantMesh, type Plant } from '../flora';
import { Grass } from '../grass';
import { clamp, damp, smoothstep, TAU } from '../math';
import { fbm, mulberry32 } from '../noise';
import { lightField } from '../render/lightField';
import { makeLook, type Look } from '../render/look';
import { buildRidge } from '../render/ridge';
import { NO_RIM_GLOSS, reflective } from '../render/shared';
import { makeFlame } from '../scenery';
import { makeGlowTexture, makeTerrainDetail } from '../textures';
import { lightPillar } from '../vfx/magic';
import { addWorldDetail, jitterGeometry, PLAY_RADIUS, TERRAIN_SIZE } from '../world';
import {
  arenaFloor,
  buildTerrain,
  instanced,
  Landscape,
  LiquidField,
  liquidGeometry,
  liquidTexture,
  makeField,
  makeLights,
  makeWorldSky,
  pillarRing,
  scatter,
  SHADER_NOISE,
  Weather,
  type Inst,
  type Spot,
} from './kit';
import { Rules, type Meter, type Realm, type RealmHost, type RealmScene } from './realm';
import type { RealmSound } from './sound';

/** Frostweite: gefrorene Seen, Schneestürme und Feuer, an denen man überlebt. */

const SUN = new THREE.Vector3(0.5, 0.46, -0.73).normalize();
const FOG = new THREE.Color(0x4a6a9c);
const STORM_FOG = new THREE.Color(0x9fb4d4);
const LOOK: Look = makeLook({
  sunDir: SUN,
  shaft: new THREE.Color(0x9cc8ff),
  shaftPower: 0.5,
  shaftFall: 0.05,
  rays: new THREE.Color(0xbfdcff),
  raysPower: 0.35,
  aoTint: new THREE.Color(0x0c1c40),
  gain: new THREE.Vector3(0.985, 1, 1.02),
  wetBase: 0.3,
});

/** Eisflächen spiegeln, wo kein Schnee darüberweht (dasselbe Rauschen wie im Eis-Material). */
const ICE_WET = /* glsl */ `
  uniform sampler2D tLiquid;
  ${SHADER_NOISE}
  float wetMask(vec3 p, out vec3 n) {
    float wet = 0.0;
    vec2 g = vec2(wNoise(p.xz * 1.6), wNoise(p.xz * 1.6 + 31.0)) - 0.5;
    n = normalize(vec3(g.x * 0.03, 1.0, g.y * 0.03));
    float r = length(p.xz);
    if (r < 17.4 && abs(p.y - 0.03) < 0.045) {
      float frost = smoothstep(0.5, 0.78, wFbm(p.xz * 0.23 + 2.0) + smoothstep(8.0, 16.0, r) * 0.18);
      wet = 0.5 * (1.0 - frost) * (1.0 - smoothstep(15.0, 17.2, r));
    } else {
      vec2 s = texture(tLiquid, p.xz / ${TERRAIN_SIZE.toFixed(1)} + 0.5).rg;
      if (s.x < 0.0 && abs(p.y - s.y) < 0.09) {
        vec2 iw = vec2(wNoise(p.xz * 0.3), wNoise(p.xz * 0.3 + 8.0)) - 0.5;
        float drift = smoothstep(0.56, 0.74, wFbm(p.xz * 0.09 + iw * 0.5 + 3.0) + smoothstep(-1.4, 0.0, s.x) * 0.3);
        wet = (1.0 - drift) * smoothstep(0.0, -0.5, s.x);
      }
    }
    return wet;
  }`;

/** Reichweite der Wärme */
const WARM = 7.5;

function carveLakes(): LiquidField {
  const L = new LiquidField(23, 3.2);
  const rng = mulberry32(2323);
  // zwei Weiher gleich neben der Arena
  for (const [a, r, s] of [
    [0.95, 36, 9.5],
    [3.7, 39, 10],
  ]) {
    L.add(Math.cos(a) * r, Math.sin(a) * r, s);
    L.add(Math.cos(a) * r + 6, Math.sin(a) * r + 4, s * 0.6);
  }
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU + rng() * 0.5;
    const r = 60 + rng() * 80;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    L.add(x, z, 7 + rng() * 9);
    L.add(x, z, 4 + rng() * 5, x + (rng() - 0.5) * 30, z + (rng() - 0.5) * 30);
  }
  return L;
}

const FIRES: [number, number][] = [
  [0.1, 34],
  [1.75, 37],
  [3.0, 35],
  [4.75, 33],
  [0.8, 68],
  [2.35, 72],
  [3.95, 66],
  [5.55, 70],
  [0.2, 108],
  [1.6, 112],
  [3.1, 104],
  [4.6, 116],
  [5.9, 106],
];

export interface Fire {
  x: number;
  z: number;
  y: number;
  pillar: THREE.Mesh | null;
  glow: THREE.Sprite;
}

/** Kniender Krieger im Eis, mit dem Schwert vor sich im Boden. */
export function colossusGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
    g.rotateX(rx);
    g.rotateZ(rz);
    g.rotateY(ry);
    g.translate(x, y, z);
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d, 2, 3, 2);
  const cyl = (a: number, b: number, h: number) => new THREE.CylinderGeometry(a, b, h, 8, 2);
  // Sockel
  add(cyl(6.2, 7, 1.4), 0, 0.7, 0);
  // rechtes Bein: Knie am Boden
  add(cyl(1.15, 0.9, 4.2), 2, 2.2, -0.6, 1.25);
  add(box(1.9, 1, 3), 2, 1.7, -3.2);
  add(cyl(1.5, 1.2, 3.6), 1.8, 3.2, 0.9, 0.35);
  // linkes Bein: aufgestellt
  add(cyl(1.3, 1.1, 4), -2, 5, 1.7, 1.35);
  add(cyl(1.05, 0.9, 4.4), -2.1, 3.4, 3.4, 0.12);
  add(box(1.9, 1.1, 3), -2.1, 1.9, 4);
  // Becken, Rumpf, Schultern
  add(box(5, 2.2, 3), 0, 5.2, -0.2);
  add(cyl(3.1, 2.3, 5), 0, 8.4, 0.3, 0.22);
  add(box(5.4, 1.2, 3.2), 0, 10.6, 0.8, 0.22);
  for (const s of [-1, 1]) {
    add(new THREE.IcosahedronGeometry(2.05, 1), s * 3.7, 10.6, 0.9);
    add(new THREE.ConeGeometry(0.6, 2.4, 6), s * 4.6, 12.3, 0.9, 0, 0, -s * 0.55);
    // Arme zum Schwertgriff
    add(cyl(0.95, 0.8, 4), s * 3.3, 8.8, 2.1, -0.7, 0, s * 0.12);
    add(cyl(0.8, 0.7, 3.8), s * 1.9, 7.9, 4.2, -1.35, -s * 0.55);
    add(new THREE.IcosahedronGeometry(0.95, 0), s * 0.55, 8.1, 5.4);
  }
  // Kopf und Helm, geneigt
  add(new THREE.IcosahedronGeometry(1.65, 1), 0, 12.4, 1.9);
  add(new THREE.CylinderGeometry(1.2, 1.9, 1.9, 8), 0, 13.1, 1.8, 0.3);
  add(box(0.3, 1.7, 2.6), 0, 14.3, 1.5, 0.3);
  for (const s of [-1, 1]) add(new THREE.ConeGeometry(0.42, 2.8, 5), s * 1.75, 14.1, 1.7, 0, 0, -s * 0.8);
  // Schwert
  add(cyl(0.32, 0.32, 2.4), 0, 8.4, 5.6);
  add(new THREE.IcosahedronGeometry(0.62, 0), 0, 9.9, 5.6);
  add(box(4.6, 0.55, 0.8), 0, 7, 5.6);
  add(box(1.35, 6.8, 0.36), 0, 3.4, 5.6);
  // Umhang
  add(box(5.6, 9.5, 0.5), 0, 5.6, -2.2, 0.24);
  for (const g of parts) g.deleteAttribute('uv');
  const geo = mergeGeometries(parts)!;
  return jitterGeometry(geo, 0.22, 15, 0.9);
}

export function iceClusterGeometry(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const h = i === 0 ? 2.3 : 0.7 + rng() * 1.3;
    const r = i === 0 ? 0.42 : 0.16 + rng() * 0.2;
    const g = new THREE.CylinderGeometry(0, r, h * 0.3, 6);
    g.translate(0, h * 0.85, 0);
    const base = new THREE.CylinderGeometry(r, r * 0.75, h * 0.7, 6);
    base.translate(0, h * 0.35, 0);
    const spike = mergeGeometries([base, g])!;
    spike.rotateZ((rng() - 0.5) * (i ? 1.1 : 0.15));
    spike.rotateY(rng() * TAU);
    const a = i * 2.4;
    const d = i ? 0.3 + rng() * 0.45 : 0;
    spike.translate(Math.cos(a) * d, -0.1, Math.sin(a) * d);
    parts.push(spike.toNonIndexed());
  }
  const geo = mergeGeometries(parts)!;
  geo.computeVertexNormals();
  return geo;
}

export class FrostRealm implements Realm {
  readonly land: Landscape;
  readonly time = { value: 0 };
  readonly fires: Fire[] = [];
  /** 0..1 Schneesturm */
  readonly storm = { value: 0 };
  readonly windDir = new THREE.Vector2(1, 0);
  readonly crystals: Spot[] = [];
  /** Sturmschwaden (erst im Sturm sichtbar, Shader vorab übersetzen) */
  gusts!: THREE.Points;

  constructor() {
    this.land = new Landscape({ seed: 8, amp: 8, fine: 1.4, liquid: carveLakes(), depth: 0.14, solid: true });
  }

  build(host: RealmHost): RealmScene {
    const { scene } = host;
    const land = this.land;
    const time = this.time;
    const rng = mulberry32(8080);
    const detail = makeTerrainDetail();

    setFog(SUN, new THREE.Color(0x9fc8ee), 0.012, 0.1, 0.45);
    const fog = new THREE.FogExp2(FOG.getHex(), 0.0026);
    scene.fog = fog;
    scene.background = FOG.clone();

    const sky = makeWorldSky(
      scene,
      {
        top: 0x020818,
        mid: 0x0a2452,
        horizon: 0x3c72a8,
        warm: 0x6aa8d8,
        sun: 0xcfe8ff,
        sunDir: SUN,
        disc: 0,
        moonDir: new THREE.Vector3(0.8, 0.34, -0.5),
        moon: 0xdcecff,
        moonSize: 0.062,
        stars: 1.3,
        aurora: 1.35,
        auroraA: 0x1ee89a,
        auroraB: 0x9a50ff,
        clouds: 0.2,
        cloudBody: 0x122a50,
        cloudLit: 0x6a9ad0,
      },
      time,
    );
    const lights = makeLights(scene, SUN, { sky: 0x86b4ff, ground: 0x34405e, hemi: 1.05, sun: 0xcfe0ff, sunPower: 1.9, rim: 0x3affc8, rimPower: 0.7 });

    // ---------------- Boden
    const snowA = new THREE.Color(0x8ea4cc);
    const snowB = new THREE.Color(0xc2d2ee);
    const shade = new THREE.Color(0x5874a6);
    const rock = new THREE.Color(0x343c56);
    const rim = new THREE.Color(0x6c90bc);
    buildTerrain(scene, {
      land,
      detail,
      time,
      roughness: 0.82,
      color: (c, x, z, y, ny, sdf) => {
        const n1 = fbm(x * 0.04 + 3, z * 0.04 + 8, 3, 301);
        const n3 = fbm(x * 0.1, z * 0.1, 2, 517);
        c.copy(snowA).lerp(snowB, clamp(n1 * 1.8 - 0.4, 0, 1));
        c.lerp(shade, clamp((0.45 - n3) * 1.6, 0, 0.7));
        c.lerp(rock, clamp(Math.max(smoothstep(0.82, 0.6, ny), smoothstep(14, 30, y) * (0.3 + n3)), 0, 1));
        c.lerp(rim, 1 - smoothstep(0, 2.4, sdf));
      },
      surface: /* glsl */ `
        // Windrippen im Schnee
        float rip = sin(dot(vTW.xz, vec2(0.62, 0.78)) * 2.4 + wNoise(vTW.xz * 0.22) * 9.0);
        diffuseColor.rgb *= 1.0 + rip * 0.045 * smoothstep(0.3, 0.7, wNoise(vTW.xz * 0.07));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33))) * vec3(0.96, 1.02, 1.14), 0.18);
      `,
      emissive: /* glsl */ `
        vec2 sc = vTW.xz * 14.0;
        float sp = wHash(floor(sc));
        float view = dot(normalize(cameraPosition - vTW), vec3(sin(sp * 40.0), 1.4, cos(sp * 57.0)));
        float twink = step(0.985, sp) * smoothstep(0.3, 0.0, length(fract(sc) - 0.5)) * pow(0.5 + 0.5 * sin(view * 9.0 + uTime * 0.7), 6.0);
        totalEmissiveRadiance += vec3(0.8, 0.9, 1.0) * twink * 1.8 * (1.0 - smoothstep(14.0, 40.0, length(cameraPosition - vTW)));
      `,
    });

    this.buildIce(scene);
    this.buildArena(host, detail.detail);
    const braziers = this.buildBraziers(host);
    const placed: Spot[] = [];
    this.buildFires(host, rng, placed);
    this.buildColossus(host, placed);
    for (const s of scatter(rng, 34, 24, 128, placed, 2.2, (x, z) => land.liquid.sdf(x, z) > -1 || rng() < 0.3)) this.crystals.push(s);
    this.buildProps(host, rng, detail.detail, placed);
    buildRidge(scene, { base: (x, z) => land.bed(x, z), peak: 150, lift: 12, rock: 0x141c3a, lit: 0x4a608c, cap: 0xd4e0fa, capFrom: 12, capTo: 46, seed: 2100, sharp: 1.8, foot: 0x9cb0d4, footTo: 50 });

    const field = makeField(land, (x, z, h, slope, sdf) => {
      const patch = smoothstep(0.55, 0.72, fbm(x * 0.05 + 7, z * 0.05 - 3, 3, 909));
      return patch * smoothstep(0.5, 2.5, sdf) * (1 - smoothstep(0.35, 0.7, slope)) * (1 - smoothstep(9, 13, h));
    });
    const grass = new Grass(scene, field, { baseA: 0x1c2a44, baseB: 0x344662, tipA: 0x8298b8, tipB: 0xb0c0d8, dry: 0x9a8c70, height: 0.75 });
    const snow = new Weather(scene, field, { count: 2600, box: 46, height: 15, rise: -1.3, windX: 1.2, windZ: 0.5, size: [0.03, 0.1], colorA: 0xc8dcff, colorB: 0xffffff, alpha: 0.8, swirl: 0.75 });
    const gusts = new Weather(scene, field, { count: 2400, box: 34, height: 6, rise: -0.9, windX: 15, windZ: 5, size: [0.06, 0.17], colorA: 0xbcd0f0, colorB: 0xffffff, alpha: 0, swirl: 0.3 });
    gusts.streak = 1;
    gusts.points.visible = false;
    this.gusts = gusts.points;

    let t = 0;
    const liquid = land.liquid;
    const skyU = (sky.material as THREE.ShaderMaterial).uniforms;
    LOOK.wet = ICE_WET;
    LOOK.wetUniforms = { tLiquid: { value: liquidTexture(land) } };
    return {
      field,
      look: LOOK,
      sky,
      blocked: (x, z, r) =>
        this.crystals.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < (r + 0.8) ** 2) ||
        this.fires.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < (r + 1.6) ** 2) ||
        (r > 1.5 && liquid.sdf(x, z) < 0),
      update: (dt, focus, camera) => {
        t += dt;
        time.value = t;
        lights.follow(focus);
        sky.position.copy(camera);
        grass.update(dt, focus, focus);
        const s = this.storm.value;
        // Sturm: Sicht zu, Himmel stumpf, Wind quer durchs Bild
        fog.density = 0.0026 + s * 0.0133;
        fog.color.copy(FOG).lerp(STORM_FOG, s * 0.5);
        (scene.background as THREE.Color).copy(fog.color);
        skyU.aurora.value = 1.35 * (1 - s);
        skyU.clouds.value = 0.2 + s * 0.8;
        skyU.stars.value = 1.3 * (1 - s);
        lights.sun.intensity = 1.9 - s * 0.9;
        snow.wind.set(1.2 + this.windDir.x * s * 7, 0.5 + this.windDir.y * s * 7);
        snow.rise = -1.3 - s * 1.5;
        snow.update(dt, camera, focus);
        gusts.points.visible = s > 0.02;
        gusts.alpha = s * 0.8;
        gusts.wind.set(this.windDir.x * 17, this.windDir.y * 17);
        gusts.update(dt, camera, focus);
        const all = braziers.concat(this.fires.map((f) => ({ glow: f.glow, seed: f.x })));
        for (const f of all) {
          const n = Math.sin(t * 11 + f.seed) * 0.5 + Math.sin(t * 17.3 + f.seed * 2.1) * 0.3;
          f.glow.scale.setScalar(4.6 + n * 0.5 + s * 3);
          (f.glow.material as THREE.SpriteMaterial).opacity = 0.34 + n * 0.08 + s * 0.3;
        }
        for (const f of this.fires) {
          if (!f.pillar) continue;
          const u = (f.pillar.material as THREE.ShaderMaterial).uniforms;
          u.uTime.value = t;
          u.uStrength.value = 0.1 + s * 0.75;
        }
      },
    };
  }

  private buildIce(scene: THREE.Scene): void {
    const geo = liquidGeometry(this.land, 1);
    const mat = reflective(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.16, metalness: 0.12 }), 0.5);
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aSdf;\nvarying float vSdf;\nvarying vec3 vIW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSdf = aSdf;\nvIW = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vSdf;\nvarying vec3 vIW;\n${SHADER_NOISE}`)
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          if (vSdf > 0.06) discard;
          vec2 iw = vec2(wNoise(vIW.xz * 0.3), wNoise(vIW.xz * 0.3 + 8.0)) - 0.5;
          vec2 big = wCell(vIW.xz * 0.19 + iw * 1.1);
          vec2 fine = wCell(vIW.xz * 0.75 + iw * 2.0);
          float crack = max(smoothstep(0.035, 0.0, big.x), smoothstep(0.03, 0.0, fine.x) * step(0.6, big.y) * 0.6);
          float depth = smoothstep(0.0, -5.0, vSdf);
          vec3 ice = mix(vec3(0.17, 0.4, 0.55), vec3(0.01, 0.06, 0.15), depth);
          ice *= 0.82 + wFbm(vIW.xz * 0.11) * 0.4;
          float drift = smoothstep(0.56, 0.74, wFbm(vIW.xz * 0.09 + iw * 0.5 + 3.0) + smoothstep(-1.4, 0.0, vSdf) * 0.3);
          ice = mix(ice, vec3(0.45, 0.66, 0.8), crack * 0.65);
          diffuseColor.rgb = mix(ice, vec3(0.34, 0.44, 0.62), drift);`,
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, drift);')
        .replace('#include <lights_fragment_begin>', NO_RIM_GLOSS)
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
          {
            vec3 toEye = normalize(cameraPosition - vIW);
            float fres = pow(1.0 - clamp(toEye.y, 0.0, 1.0), 4.0);
            vec3 refl = mix(vec3(0.12, 0.3, 0.52), vec3(0.08, 0.6, 0.4), smoothstep(0.35, 0.75, wFbm(vIW.xz * 0.035 - toEye.xz * 2.0)));
            totalEmissiveRadiance += refl * fres * (1.0 - drift) * 0.55 + vec3(0.02, 0.09, 0.13) * crack * (1.0 - drift);
          }`,
        );
    };
    mat.customProgramCacheKey = () => 'wice';
    const ice = new THREE.Mesh(geo, mat);
    ice.receiveShadow = true;
    scene.add(ice);
  }

  private buildArena(host: RealmHost, detail: THREE.Texture): void {
    const { scene } = host;
    arenaFloor(scene, detail, {
      tint: 0xa8c4ee,
      glow: 0x58d0ff,
      glowPower: 0.95,
      roughness: 0.5,
      edge: 0x7890b8,
      time: this.time,
      surface: /* glsl */ `
        float frostN = smoothstep(0.5, 0.78, wFbm(vFW * 0.23 + 2.0) + smoothstep(8.0, 16.0, length(vFW)) * 0.18);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.4, 0.58), frostN * 0.8);
      `,
    });
    const ice = reflective(new THREE.MeshStandardMaterial({ color: 0x9cc4ec, roughness: 0.14, metalness: 0.2, emissive: 0x0a2440, flatShading: true }), 1.3);
    addWorldDetail(ice, detail, { scale: 0.3, strength: 0.3, camFade: 2.6 });
    const geo = mergeGeometries([new THREE.CylinderGeometry(0.34, 0.66, 0.82, 6).translate(0, 0.41, 0), new THREE.CylinderGeometry(0, 0.34, 0.18, 6).translate(0, 0.91, 0)])!.toNonIndexed();
    geo.computeVertexNormals();
    const shafts: Inst[] = [];
    for (const p of pillarRing()) {
      const y = this.land.walk(p.x, p.z) - 0.1;
      shafts.push({ x: p.x, y, z: p.z, sx: 1.1, sy: p.h + 0.8, sz: 1.1, ry: p.a, rz: p.h < 2.2 ? 0.1 : 0 });
      shafts.push({ x: p.x + 0.6, y, z: p.z - 0.3, sx: 0.55, sy: p.h * 0.5 + 0.4, sz: 0.55, ry: p.a * 3, rz: 0.24 });
      host.addCollider(p.x, p.z, 0.85, y - 0.5, y + p.h + 0.8);
    }
    instanced(scene, geo, ice, shafts);
  }

  private fire(scene: THREE.Scene, tex: THREE.Texture, x: number, y: number, z: number, size: number): THREE.Sprite {
    const flame = makeFlame(1.25 * size, 2 * size, x * 1.7 + z, this.time);
    flame.position.set(x, y, z);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xff8a3a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 }));
    glow.position.set(x, y + 0.7, z);
    glow.scale.setScalar(4.6);
    scene.add(flame, glow);
    lightField.add(x, y + 0.9, z, 0xff8a40, 10 + size * 2, 2.6 * size, 1);
    return glow;
  }

  private buildBraziers(host: RealmHost): { glow: THREE.Sprite; seed: number }[] {
    const { scene } = host;
    const out: { glow: THREE.Sprite; seed: number }[] = [];
    const iron = new THREE.MeshStandardMaterial({ color: 0x3a4460, roughness: 0.45, metalness: 0.75, side: THREE.DoubleSide });
    const hot = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff6a20).multiplyScalar(1.6) });
    const tex = makeGlowTexture();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 15;
      const z = Math.sin(a) * 15;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.36, 0.9, 8), iron);
      stem.position.set(x, 0.45, z);
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.3, 0.38, 10, 1, true), iron);
      dish.position.set(x, 1, z);
      const coals = new THREE.Mesh(new THREE.CircleGeometry(0.6, 10).rotateX(-Math.PI / 2), hot);
      coals.position.set(x, 1.1, z);
      stem.castShadow = dish.castShadow = true;
      scene.add(stem, dish, coals);
      out.push({ glow: this.fire(scene, tex, x, 1.1, z, 0.92), seed: i * 1.9 });
      host.addCollider(x, z, 0.55, -0.4, 1.45);
    }
    return out;
  }

  private buildFires(host: RealmHost, rng: () => number, placed: Spot[]): void {
    const { scene } = host;
    const stone = new THREE.MeshStandardMaterial({ color: 0x343a4e, roughness: 0.95, flatShading: true });
    const wood = new THREE.MeshStandardMaterial({ color: 0x3a2418, roughness: 1, emissive: 0x2a0c02 });
    const tex = makeGlowTexture();
    const stones: Inst[] = [];
    const logs: Inst[] = [];
    for (const [a, r] of FIRES) {
      // auf festem Grund, notfalls ein Stück weiter
      let rr = r;
      while (this.land.liquid.sdf(Math.cos(a) * rr, Math.sin(a) * rr) < 2.5 && rr < r + 30) rr += 4;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const y = this.land.walk(x, z);
      for (let i = 0; i < 9; i++) {
        const b = (i / 9) * TAU;
        stones.push({ x: x + Math.cos(b) * 1.05, y: y + 0.12, z: z + Math.sin(b) * 1.05, sx: 0.28 + rng() * 0.14, ry: rng() * TAU, rx: rng() });
      }
      for (let i = 0; i < 5; i++) {
        const b = (i / 5) * TAU;
        logs.push({ x: x + Math.cos(b) * 0.3, y: y + 0.38, z: z + Math.sin(b) * 0.3, ry: -b, rz: 0.95 });
      }
      const glow = this.fire(scene, tex, x, y + 0.25, z, 1.2);
      const pillar = lightPillar(0xff9a40, 0.1);
      pillar.position.set(x, y, z);
      pillar.scale.set(0.55, 26, 0.55);
      scene.add(pillar);
      this.fires.push({ x, z, y, pillar, glow });
      placed.push({ x, z, r: 4 });
      host.addCollider(x, z, 0.75, y - 0.5, y + 1);
    }
    instanced(scene, new THREE.DodecahedronGeometry(1), stone, stones);
    instanced(scene, new THREE.CylinderGeometry(0.1, 0.13, 1.1, 6), wood, logs);
  }

  private buildColossus(host: RealmHost, placed: Spot[]): void {
    const { scene } = host;
    const at = 0.16;
    const x = Math.cos(at) * 60;
    const z = Math.sin(at) * 60;
    const y = this.land.walk(x, z);
    const stone = new THREE.MeshStandardMaterial({ color: 0x7a94c4, roughness: 0.32, metalness: 0.25, emissive: 0x0a1c3a, flatShading: true });
    const body = new THREE.Mesh(colossusGeometry(), stone);
    body.castShadow = body.receiveShadow = true;
    const giant = new THREE.Group();
    giant.add(body);
    const eye = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x58e8ff).multiplyScalar(2.6) });
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.2), eye);
      e.position.set(s * 0.6, 12.6, 3.5);
      giant.add(e);
    }
    giant.position.set(x, y - 0.6, z);
    giant.rotation.y = Math.atan2(-x, -z);
    scene.add(giant);
    host.addCollider(x, z, 6.4, y - 1, y + 12);
    placed.push({ x, z, r: 9 });
    // Eiszacken, die ihn halten
    const rng = mulberry32(61);
    const ice = reflective(new THREE.MeshStandardMaterial({ color: 0x8cc0ec, roughness: 0.1, metalness: 0.25, emissive: 0x0e3050, flatShading: true }), 1.3);
    const spikes: Inst[] = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      const r = 6.5 + rng() * 1.6;
      const sx = x + Math.cos(a) * r;
      const sz = z + Math.sin(a) * r;
      spikes.push({ x: sx, y: this.land.walk(sx, sz) - 0.3, z: sz, sx: 1.2 + rng(), sy: 1 + rng() * 2.6, sz: 1.2 + rng(), ry: rng() * TAU, rz: (rng() - 0.5) * 0.4 });
    }
    instanced(scene, iceClusterGeometry(5), ice, spikes);
  }

  private buildProps(host: RealmHost, rng: () => number, detail: THREE.Texture, placed: Spot[]): void {
    const { scene } = host;
    const land = this.land;
    const dry = (m: number) => (x: number, z: number) => land.liquid.sdf(x, z) > m && Math.hypot(x, z) < PLAY_RADIUS + 12;
    const forest = (x: number, z: number) => smoothstep(0.42, 0.62, fbm(x * 0.02 + 5, z * 0.02 - 9, 3, 1234));

    // ---- Tannen
    const pines: Plant[][] = [[], [], []];
    const trunks: Plant[] = [];
    for (const s of scatter(rng, 340, 27, PLAY_RADIUS + 16, placed, 1.7, (x, z) => dry(2)(x, z) && rng() < 0.1 + forest(x, z) * 0.9)) {
      const k = 0.75 + rng() * 0.85;
      const y = land.walk(s.x, s.z) - 0.15;
      const base = { x: s.x, y, z: s.z, s: k, sy: 0.92 + rng() * 0.2, ry: rng() * TAU, rx: (rng() - 0.5) * 0.08, rz: (rng() - 0.5) * 0.08 };
      pines[Math.floor(rng() * 3)].push({ ...base, color: rng() < 0.5 ? 0x1e5a64 : 0x2a6a66, k: 0.8 + rng() * 0.4 });
      trunks.push({ ...base, color: 0x3a3240 });
      host.addCollider(s.x, s.z, 0.5 * k + 0.15, y - 1, y + 2.4 * k);
      host.addCollider(s.x, s.z, 1.3 * k, y + 1.2 * k, y + 6.6 * k, true);
    }
    const fir = foliageMaterial({ kind: 'fir', sunColor: 0x9cc4ff, glow: 0.35, sway: 0.0035, flutter: 0.018, fade: { y: 3.9, r: 3 }, near: 5, snow: 1 });
    pines.forEach((list, v) => plantMesh(scene, firCrown(v), fir, list));
    const bark = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
    addWorldDetail(bark, detail, { scale: 0.7, strength: 0.9, moss: 0.7, mossColor: 0x8ea4cc, camFade: 2.4, stretch: 0.3, bump: 1, trunkFade: { y: 3.9, r: 3 } });
    plantMesh(scene, firTrunk(), { mat: bark }, trunks);

    // ---- Eisdorne
    const ice = reflective(new THREE.MeshStandardMaterial({ color: 0x8ec8f4, roughness: 0.08, metalness: 0.3, emissive: 0x0c3458, flatShading: true }), 1.4);
    addWorldDetail(ice, detail, { scale: 0.4, strength: 0.25, camFade: 2 });
    const spikes: Inst[] = [];
    for (const s of scatter(rng, 70, 24, PLAY_RADIUS + 6, placed, 1.8, dry(-2))) {
      const k = 0.7 + rng() * 1.1;
      const y = land.walk(s.x, s.z) - 0.15;
      spikes.push({ x: s.x, y, z: s.z, sx: k, ry: rng() * TAU });
      host.addCollider(s.x, s.z, 0.6 * k, y - 0.5, y + 2 * k);
    }
    instanced(scene, iceClusterGeometry(9), ice, spikes);

    // ---- Felsen mit Schneedecke
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    addWorldDetail(rockMat, detail, { scale: 0.4, strength: 0.65, moss: 1, mossColor: 0x9fb4da, camFade: 2.2, bump: 0.95 });
    const rocks: Inst[] = [];
    for (const s of scatter(rng, 100, 21, PLAY_RADIUS + 4, placed, 1.8, dry(1.5))) {
      const k = rng() < 0.14 ? 2.1 : 1;
      const sx = (0.6 + rng() * 1.3) * k;
      const sy = (0.5 + rng() * 0.9) * k;
      const sz = (0.6 + rng() * 1.3) * k;
      const y = land.walk(s.x, s.z) + sy * 0.12;
      rocks.push({ x: s.x, y, z: s.z, sx, sy, sz, ry: rng() * TAU, rx: rng() * 0.3, color: 0x46506e, k: 0.8 + rng() * 0.4 });
      host.addCollider(s.x, s.z, Math.max(sx, sz) * 0.76, y - sy * 1.4, y + sy * 1.2);
    }
    for (let v = 0; v < 3; v++) instanced(scene, boulderGeometry(47 + v * 5), rockMat, rocks.filter((_, i) => i % 3 === v));

    // ---- Schneewehen (ohne Kollision)
    const drift = new THREE.MeshStandardMaterial({ color: 0x9fb4da, roughness: 0.85 });
    addWorldDetail(drift, detail, { scale: 0.5, strength: 0.25, camFade: 1.2 });
    const heaps: Inst[] = [];
    for (const s of scatter(rng, 190, 20, PLAY_RADIUS + 8, placed, 0.6, dry(1))) {
      const k = 0.7 + rng() * 1.6;
      heaps.push({ x: s.x, y: land.walk(s.x, s.z) - 0.12, z: s.z, sx: k * (1 + rng()), sy: k * 0.28, sz: k, ry: rng() * TAU });
    }
    instanced(scene, jitterGeometry(new THREE.IcosahedronGeometry(1, 2), 0.28, 53, 1.3), drift, heaps);
  }

  rules(game: Game, sound: RealmSound): Rules {
    return new FrostRules(game, sound, this);
  }
}

interface Crystal {
  mesh: THREE.Group;
  x: number;
  z: number;
  y: number;
  /** >0: zersplittert, wächst nach */
  cool: number;
}

class FrostRules extends Rules {
  readonly first = 34;
  readonly every = 66;
  readonly duration = 18;
  readonly eventName = 'SCHNEESTURM';
  readonly eventTip = 'Die Kälte beißt – such ein Feuer';
  private cold = 0;
  private warm = true;
  private coldT = 0;
  private slideT = 0;
  private crystals: Crystal[] = [];
  private time = 0;

  constructor(
    game: Game,
    sound: RealmSound,
    private realm: FrostRealm,
  ) {
    super(game, sound);
    const geo = iceClusterGeometry(31);
    const mat = reflective(new THREE.MeshStandardMaterial({ color: 0x8ae8ff, roughness: 0.08, metalness: 0.3, emissive: 0x18b8e8, emissiveIntensity: 0.85, flatShading: true }), 1.2);
    const tex = makeGlowTexture();
    const halo = new THREE.SpriteMaterial({ map: tex, color: 0x40d8ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.32 });
    for (const c of realm.crystals) {
      const mesh = new THREE.Group();
      const m = new THREE.Mesh(geo, mat);
      m.scale.setScalar(0.82);
      m.castShadow = true;
      const s = new THREE.Sprite(halo);
      s.position.y = 1;
      s.scale.setScalar(3.6);
      mesh.add(m, s);
      lightField.add(c.x, game.world.heightAt(c.x, c.z) + 1.2, c.z, 0x38c8ff, 6.5, 1.1, 0);
      const y = game.world.heightAt(c.x, c.z);
      mesh.position.set(c.x, y, c.z);
      mesh.rotation.y = c.x * 3.1;
      game.scene.add(mesh);
      this.crystals.push({ mesh, x: c.x, z: c.z, y, cool: 0 });
    }
  }

  warmup(): THREE.Object3D[] {
    return [new THREE.Points(this.realm.gusts.geometry, this.realm.gusts.material)];
  }

  storm(): number {
    return this.realm.storm.value;
  }

  meter(): Meter | null {
    if (this.cold < 0.02 && this.eventLeft <= 0) return null;
    return {
      label: this.warm ? 'Am Feuer' : this.cold >= 1 ? 'Du erfrierst!' : 'Kälte',
      value: this.cold,
      color: this.warm ? '#ffb45a' : this.cold > 0.45 ? '#bfe8ff' : '#7fd8ff',
      hint: this.warm ? undefined : 'Die orangen Lichtsäulen wärmen',
    };
  }

  startEvent(seed: number): void {
    this.eventLeft = this.duration;
    const a = seed * TAU;
    this.realm.windDir.set(Math.cos(a), Math.sin(a));
    this.sound.howl();
    this.game.screenFlash(0xcfe4ff, 0.14);
  }

  stop(): void {
    this.eventLeft = 0;
    this.cold = 0;
    this.realm.storm.value = 0;
    const p = this.game.player;
    p.grip = 1;
    p.terrainSpeed = 1;
    for (const c of this.crystals) {
      c.cool = 0;
      c.mesh.scale.setScalar(1);
      c.mesh.visible = true;
    }
  }

  struck(e: import('../enemies').Enemy): void {
    for (const c of this.crystals) {
      if (c.cool <= 0 && (e.pos.x - c.x) ** 2 + (e.pos.z - c.z) ** 2 < (1.4 + e.radius) ** 2) this.shatter(c);
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const game = this.game;
    const player = game.player;
    const liquid = this.realm.land.liquid;

    // ---- Sturm
    if (this.eventLeft > 0) this.eventLeft -= dt;
    const want = this.eventLeft > 0 ? 1 : 0;
    this.realm.storm.value = damp(this.realm.storm.value, want, want ? 0.9 : 0.7, dt);
    const storm = this.realm.storm.value;
    const wind = this.realm.windDir;

    // ---- Kälte
    const pp = player.pos;
    this.warm = this.realm.fires.some((f) => this.playerIn(f.x, f.z, WARM)) || Math.abs(Math.hypot(pp.x, pp.z) - 15) < 5.5;
    if (this.warm) this.cold = Math.max(0, this.cold - dt / 2.5);
    else if (this.eventLeft > 0) this.cold = Math.min(1, this.cold + dt / 10);
    else this.cold = Math.max(0, this.cold - dt / 6);
    if (this.cold >= 1) {
      this.coldT -= dt;
      if (this.coldT <= 0) {
        this.coldT = 0.8;
        this.erode(0.045);
        game.effects.burst(this.ground(pp.x, pp.z).setY(pp.y + 1.2), 0xbfe8ff, 10, 3, { up: 0.6, life: 0.6, size: 0.1 });
      }
    }

    // ---- Glatteis
    const onIce = liquid.sdf(pp.x, pp.z) < -0.1 && player.lift <= 0;
    player.grip = onIce ? 0.16 : 1;
    player.terrainSpeed = (onIce ? 1.08 : 1) * (1 - clamp(this.cold - 0.45, 0, 1) * 0.65);
    if (onIce && Math.hypot(player.vel.x, player.vel.z) > 4) {
      this.slideT -= dt;
      if (this.slideT <= 0) {
        this.slideT = 0.09;
        game.effects.dust(pp, 2, 0.35, 0xdff0ff, 0.8, 0.4);
      }
    }
    if (storm > 0.05 && !player.dead) {
      const push = storm * (onIce ? 2.6 : 1.5) * dt;
      pp.x += wind.x * push;
      pp.z += wind.y * push;
      game.world.resolve(pp, 0.45);
    }

    for (const e of game.puppets ? [] : game.enemies.list) {
      if (e.gone || e.dormant) continue;
      const ice = liquid.sdf(e.pos.x, e.pos.z) < -0.1;
      // auf Eis bremst nichts: Treffer schleudern fast viermal so weit
      e.grip = ice ? 0.27 : 1;
      e.terrainSpeed = 1 - storm * 0.28;
      const kb2 = e.kb.x * e.kb.x + e.kb.z * e.kb.z;
      if (storm > 0.05 && e.type !== 'boss') {
        e.pos.x += wind.x * storm * 0.9 * dt;
        e.pos.z += wind.y * storm * 0.9 * dt;
      }
      if (kb2 > 9) {
        for (const c of this.crystals) if (c.cool <= 0 && (e.pos.x - c.x) ** 2 + (e.pos.z - c.z) ** 2 < (1.2 + e.radius) ** 2) this.shatter(c);
      }
    }

    // ---- Frostkristalle
    for (const c of this.crystals) {
      if (c.cool > 0) {
        c.cool -= dt;
        const k = clamp(1 - c.cool / 4, 0.001, 1);
        c.mesh.visible = c.cool < 4;
        c.mesh.scale.setScalar(k);
        continue;
      }
      if (this.playerIn(c.x, c.z, 1.45) && player.lift < 1) this.shatter(c);
    }
  }

  override remote(what: string, i: number): void {
    const c = this.crystals[i];
    if (what === 'shatter' && c && c.cool <= 0) this.shatter(c, this.game.puppets);
  }

  /** `echo` = der Gastgeber hat es gemeldet */
  private shatter(c: Crystal, echo = false): void {
    const game = this.game;
    c.cool = 20;
    c.mesh.visible = false;
    if (!echo) this.signal('shatter', this.crystals.indexOf(c));
    const at = new THREE.Vector3(c.x, c.y + 0.8, c.z);
    this.scenery(() => {
      game.effects.explosion(at, 5.5, 0x8ae8ff, 'frost');
      game.effects.shards(at, 0xc8f4ff, 34, 3);
      game.effects.beam(at, 0x6ad8ff, 1.2, 9, 0.6);
      this.sound.shatter();
      game.shake(0.45);
    }, at);
    this.onHorde(() => {
      for (const e of this.near(c.x, c.z, 6.5)) {
        const dx = e.pos.x - c.x;
        const dz = e.pos.z - c.z;
        const l = Math.hypot(dx, dz) || 1;
        this.hit(e, 0.3, dx / l, dz / l, 4, 0x8ae8ff);
        if (e.dead) continue;
        e.applyStun(2.4);
        e.applySlow(0.5, 4.5);
      }
    }, at);
  }
}
