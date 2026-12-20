import * as THREE from 'three';
import { AmbientParticles } from './ambient';
import { makeArenaTextures } from './arenaFloor';
import { installAtmosphericFog } from './fog';
import { Grass, type TerrainField } from './grass';
import { fbm, mulberry32 } from './noise';
import { TAU, clamp, smoothstep } from './math';
import { makeBannerFactory, makeFlame, makeSky } from './scenery';
import { makeGlowTexture, makeTerrainDetail } from './textures';
import type { Realm, RealmScene } from './worlds/realm';

export const MAP_RADIUS = 190;
export const PLAY_RADIUS = 168;
export const ARENA_RADIUS = 15.5;

export const TERRAIN_SIZE = 460;
/** Unterteilungen des Gelände-Meshes je Seite */
export const TERRAIN_SEG = 256;

// Farbstimmung (Abenddämmerung)
const SUN_DIR = new THREE.Vector3(0.55, 0.3, -0.78).normalize();
const FOG_COLOR = new THREE.Color(0x46689c);
const FOG_SUN_COLOR = new THREE.Color(0xffa878);

type HeightFn = (x: number, z: number) => number;
let heightSource: HeightFn | null = null;
let drawnSource: HeightFn | null = null;

/** Andere Welten bringen ihr eigenes Gelände mit – vor allem anderen setzen. */
export function setHeightSource(walk: HeightFn, drawn: HeightFn): void {
  heightSource = walk;
  drawnSource = drawn;
}

/** Sichtbare Oberfläche (auch Lava, Eis, Wasser) für Bodenmarkierungen. */
export function drawnHeightAt(x: number, z: number): number {
  return drawnSource ? drawnSource(x, z) : heightAt(x, z);
}

/** Geländehöhe an Weltposition (x, z). Im Zentrum exakt 0 (Steinarena). */
export function heightAt(x: number, z: number): number {
  if (heightSource) return heightSource(x, z);
  const r = Math.hypot(x, z);
  const arena = smoothstep(20, 46, r);
  const base =
    (fbm(x * 0.012 + 40, z * 0.012 + 12, 4, 9) - 0.5) * 10 +
    (fbm(x * 0.035 - 8, z * 0.035 + 5, 3, 23) - 0.5) * 1.8;
  const rimT = smoothstep(0.7, 1.0, r / MAP_RADIUS);
  const rim = rimT * rimT * (16 + fbm(x * 0.02 + 3, z * 0.02 - 7, 3, 55) * 26);
  return base * arena + rim;
}

export interface Collider {
  x: number;
  z: number;
  r: number;
  /** Senkrechte Ausdehnung, in der das Hindernis Geschosse abfaengt. */
  y0: number;
  y1: number;
  /** Nur Luftraum (Baumkrone): blockt Geschosse, aber nicht die Bewegung am Boden. */
  air?: boolean;
}

export interface ShotBlock {
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

const CELL = 8;

/** Gemeinsame Uniforms für Wind-Animationen. */
const windUniforms = { uWindTime: { value: 0 } };

/** Rauschkachel für weiches Ausblenden (Dither) direkt vor der Kamera. */
let ditherTex: THREE.DataTexture | null = null;
function ditherTexture(): THREE.DataTexture {
  if (!ditherTex) {
    const size = 64;
    const data = new Uint8Array(size * size);
    let s = 7331;
    for (let i = 0; i < data.length; i++) {
      s = (s * 16807) % 2147483647;
      data[i] = Math.floor((s / 2147483647) * 256);
    }
    ditherTex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
    ditherTex.wrapS = ditherTex.wrapT = THREE.RepeatWrapping;
    ditherTex.magFilter = ditherTex.minFilter = THREE.NearestFilter;
    ditherTex.needsUpdate = true;
  }
  return ditherTex;
}

/**
 * Fügt einem Standard-Material weltbasierte Detailtextur (triplanar) und
 * optional Moos auf nach oben zeigenden Flächen hinzu.
 */
export function addWorldDetail(
  mat: THREE.MeshStandardMaterial,
  detail: THREE.Texture,
  opts: {
    scale: number;
    strength: number;
    moss?: number;
    mossColor?: number;
    sway?: number;
    /** direkt vor der Kamera auflösen (Radius in m) */
    camFade?: number;
    /** ganze Instanz auflösen, sobald die Kamera in ihrer Hülle steckt (Faktor auf die Instanzgröße) */
    instFade?: number;
    /** Stamm: ganze Instanz auflösen, sobald die Kamera in der Krone steckt (Höhe über dem Fuß, Radiusfaktor) */
    trunkFade?: { y: number; r: number };
    /** Laub: unten dunkel, oben hell, Sonnensaum im Gegenlicht (halbe Höhe der Form) */
    foliage?: number;
  },
): void {
  const moss = new THREE.Color(opts.mossColor ?? 0x3d5a22);
  const fading = !!(opts.camFade || opts.instFade || opts.trunkFade);
  const instFade = !!(opts.instFade || opts.trunkFade);
  // Shader-Cache sonst über den (identischen) Funktionstext geteilt -> Optionen in den Key
  const key = `wdetail-${JSON.stringify(opts)}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tWDetail = { value: detail };
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    if (fading) shader.uniforms.tDither = { value: ditherTexture() };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vDW;
        varying vec3 vDN;
        ${instFade ? 'varying float vIFade;' : ''}
        ${opts.foliage ? 'varying float vFol;' : ''}
        uniform float uWindTime;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          ${opts.foliage ? `vFol = position.y / ${opts.foliage.toFixed(2)};` : ''}
          vec4 dwp = vec4(transformed, 1.0);
          vec3 dn = objectNormal;
          #ifdef USE_INSTANCING
            dwp = instanceMatrix * dwp;
            dn = mat3(instanceMatrix) * dn;
            ${
              opts.instFade
                ? `// Hülle dieser Instanz: steckt die Kamera drin, löst sich die ganze Krone auf
            float instR = length(instanceMatrix[0].xyz) * ${opts.instFade.toFixed(3)};
            vec3 instC = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
            vIFade = smoothstep(1.0, 1.22, distance(cameraPosition, instC) / max(instR, 0.001));`
                : opts.trunkFade
                  ? `// Stamm: Kugel um die Krone – steckt die Kamera darin, löst sich der ganze Stamm auf
            float instR = length(instanceMatrix[0].xyz) * ${opts.trunkFade.r.toFixed(3)};
            vec3 instC = (modelMatrix * (instanceMatrix * vec4(0.0, ${opts.trunkFade.y.toFixed(3)}, 0.0, 1.0))).xyz;
            vIFade = smoothstep(1.0, 1.25, distance(cameraPosition, instC) / max(instR, 0.001));`
                  : ''
            }
          #else
            ${instFade ? 'vIFade = 1.0;' : ''}
          #endif
          dwp = modelMatrix * dwp;
          vDW = dwp.xyz;
          vDN = normalize(mat3(modelMatrix) * dn);
        }`,
      );
    if (opts.sway) {
      // Wind: obere Teile schwanken, Basis bleibt stehen
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        /* glsl */ `
        vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
          float swayH = max(mvPosition.y - instanceMatrix[3].y, 0.0);
          vec2 swayP = instanceMatrix[3].xz;
        #else
          float swayH = max(mvPosition.y, 0.0);
          vec2 swayP = vec2(0.0);
        #endif
        float swayA = sin(uWindTime * 1.1 + swayP.x * 0.07 + swayP.y * 0.05) * 0.6
                    + sin(uWindTime * 2.3 + swayP.x * 0.21) * 0.25;
        mvPosition.xz += vec2(0.8, 0.5) * swayA * ${opts.sway.toFixed(4)} * swayH * swayH;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;
        `,
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vDW;
        varying vec3 vDN;
        ${instFade ? 'varying float vIFade;' : ''}
        ${opts.foliage ? 'varying float vFol;' : ''}
        uniform sampler2D tWDetail;
        ${fading ? 'uniform sampler2D tDither;' : ''}`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
        ${
          fading
            ? `{
          // Bäume und Büsche weich auflösen, sobald die Kamera in ihnen steckt
          float keep = 1.0;
          ${instFade ? 'keep *= vIFade;' : ''}
          ${
            opts.camFade
              ? `{
            float camD = distance(vDW, cameraPosition);
            keep *= smoothstep(${(opts.camFade * 0.42).toFixed(3)}, ${opts.camFade.toFixed(3)}, camD);
          }`
              : ''
          }
          if (keep < 0.999) {
            float dith = texture2D(tDither, gl_FragCoord.xy / 64.0).r;
            if (dith > keep) discard;
          }
        }`
            : ''
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          vec3 bw = pow(abs(vDN), vec3(4.0));
          bw /= max(dot(bw, vec3(1.0)), 1e-4);
          float S = ${opts.scale.toFixed(4)};
          vec4 tx = texture2D(tWDetail, vDW.yz * S);
          vec4 ty = texture2D(tWDetail, vDW.xz * S);
          vec4 tz = texture2D(tWDetail, vDW.xy * S);
          vec4 t = tx * bw.x + ty * bw.y + tz * bw.z;
          float d = (t.r - 0.5) + (t.g - 0.35) * 0.6 + (t.b - 0.5) * 0.5;
          diffuseColor.rgb *= max(0.0, 1.0 + d * ${opts.strength.toFixed(4)});
          ${opts.foliage ? `diffuseColor.rgb *= mix(vec3(0.42, 0.5, 0.82), vec3(1.5, 1.42, 1.02), smoothstep(-0.9, 1.0, vFol));` : ''}
          ${
            opts.moss
              ? `float mossT = smoothstep(0.45, 0.8, vDN.y + (t.b - 0.5) * 0.6);
                 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${moss.r.toFixed(3)}, ${moss.g.toFixed(3)}, ${moss.b.toFixed(3)}) * (0.8 + t.r * 0.4), mossT * ${opts.moss.toFixed(3)});`
              : ''
          }
        }`,
      );
    if (opts.foliage) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          float folRim = 1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
          float back = max(dot(normalize(vDW - cameraPosition), vec3(${SUN_DIR.x.toFixed(4)}, ${SUN_DIR.y.toFixed(4)}, ${SUN_DIR.z.toFixed(4)})), 0.0);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(2.2, 1.25, 0.7) * pow(folRim, 2.0) * (0.14 + back * back * 1.3) * smoothstep(-0.6, 0.9, vFol);
        }`,
      );
    }
  };
}

/** Verformt eine Geometrie mit Rauschen entlang der Vertex-Position (für organische Formen). */
export function jitterGeometry(geo: THREE.BufferGeometry, amount: number, seed: number, freq = 1.3): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position as THREE.BufferAttribute;
  // gleiche Positionen gleich verschieben, damit keine Risse entstehen
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = fbm(x * freq + 11.3 + seed, z * freq - 3.1 + y * 0.7, 2, seed) - 0.5;
    const n2 = fbm(y * freq + 7.7 + seed, x * freq + z * 0.5, 2, seed + 5) - 0.5;
    const n3 = fbm(z * freq - 5.2 + seed, y * freq + x * 0.3, 2, seed + 9) - 0.5;
    pos.setXYZ(i, x + n1 * amount, y + n2 * amount, z + n3 * amount);
  }
  g.computeVertexNormals();
  return g;
}

export class World {
  readonly colliders: Collider[] = [];
  private grid = new Map<number, Collider[]>();

  readonly field: TerrainField;
  private realmScene: RealmScene | null = null;
  private grass!: Grass;
  private ambient!: AmbientParticles;
  private detail = makeTerrainDetail();

  private floorMat!: THREE.MeshStandardMaterial;
  private flames: { glow: THREE.Sprite; seed: number }[] = [];
  private flameTime = { value: 0 };
  private bannerTime = { value: 0 };
  private sunLight!: THREE.DirectionalLight;
  private sky!: THREE.Mesh;
  private skyTime!: { value: number };
  private sunDir = SUN_DIR.clone();
  private time = 0;

  constructor(
    private scene: THREE.Scene,
    realm: Realm | null = null,
  ) {
    if (realm) {
      this.realmScene = realm.build({ scene, addCollider: (x, z, r, y0, y1, air) => this.addCollider(x, z, r, y0, y1, air) });
      this.field = this.realmScene.field;
      this.buildGrid();
      return;
    }
    installAtmosphericFog(this.sunDir, FOG_SUN_COLOR);
    scene.fog = new THREE.FogExp2(FOG_COLOR.getHex(), 0.0031);
    scene.background = FOG_COLOR.clone();

    this.field = this.buildField();
    this.buildSky();
    this.buildLights();
    this.buildTerrain();
    this.buildArena();
    this.buildProps();
    this.buildFlowers();
    this.buildMountains();
    this.buildGrid();
    this.grass = new Grass(scene, this.field, this.sunDir);
    this.ambient = new AmbientParticles(scene, this.field);
  }

  // ------------------------------------------------------- Gelände-Daten
  private buildField(): TerrainField {
    const N = 288;
    const data = new Uint16Array(N * N * 4);
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = -TERRAIN_SIZE / 2 + (i / (N - 1)) * TERRAIN_SIZE;
        const z = -TERRAIN_SIZE / 2 + (j / (N - 1)) * TERRAIN_SIZE;
        const h = heightAt(x, z);
        const r = Math.hypot(x, z);
        const hx = heightAt(x + 1, z) - h;
        const hz = heightAt(x, z + 1) - h;
        const slope = Math.hypot(hx, hz);
        const patches = fbm(x * 0.028 + 70, z * 0.028 - 30, 3, 808);
        let density = 0.3 + 0.7 * smoothstep(0.28, 0.58, patches);
        density *= smoothstep(18.8, 23.5, r); // keine Halme in der Steinarena
        density *= 1 - smoothstep(PLAY_RADIUS + 4, PLAY_RADIUS + 16, r);
        density *= 1 - smoothstep(9, 14, h);
        density *= 1 - smoothstep(0.4, 0.75, slope);
        const n1 = fbm(x * 0.045 + 9, z * 0.045 + 2, 2, 301);
        const n2 = fbm(x * 0.15, z * 0.15, 2, 401);
        const k = (j * N + i) * 4;
        data[k] = toHalf(h);
        data[k + 1] = toHalf(clamp(density, 0, 1));
        data[k + 2] = toHalf(n1);
        data[k + 3] = toHalf(n2);
      }
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return { texture: tex, size: N, extent: TERRAIN_SIZE };
  }

  // ------------------------------------------------------------- Himmel
  private buildSky(): void {
    const sky = makeSky(this.sunDir, FOG_COLOR, FOG_SUN_COLOR);
    this.sky = sky.mesh;
    this.skyTime = sky.time;
    this.scene.add(this.sky);
  }

    private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0x9cbcff, 0x4a3a36, 1.2);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffcfa0, 2.9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -46;
    sun.shadow.camera.right = 46;
    sun.shadow.camera.top = 46;
    sun.shadow.camera.bottom = -46;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 240;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    // kühles Gegenlicht für Konturen
    const rim = new THREE.DirectionalLight(0x5f9cff, 0.95);
    rim.position.set(-this.sunDir.x, 0.5, -this.sunDir.z);
    this.scene.add(rim);
  }

  // ------------------------------------------------------------ Terrain
  private buildTerrain(): void {
    const size = TERRAIN_SIZE;
    const seg = TERRAIN_SEG;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
    }
    geo.computeVertexNormals();

    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(count * 3);
    const c = new THREE.Color();
    const grassA = new THREE.Color(0x133a36);
    const grassB = new THREE.Color(0x2c664a);
    const dry = new THREE.Color(0x6c7444);
    const dirt = new THREE.Color(0x3a3440);
    const rock = new THREE.Color(0x545a74);
    const stone = new THREE.Color(0x34384a);
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = pos.getY(i);
      const ny = nrm.getY(i);
      const r = Math.hypot(x, z);

      const n1 = fbm(x * 0.045 + 9, z * 0.045 + 2, 2, 301);
      const n2 = fbm(x * 0.15, z * 0.15, 2, 401);
      const n3 = fbm(x * 0.06 - 40, z * 0.06 + 13, 3, 517);
      c.copy(grassA).lerp(grassB, clamp(n1 * 1.25 - 0.1, 0, 1));
      if (n2 > 0.6) c.lerp(dry, (n2 - 0.6) * 1.6);
      // Erdflecken / Trampelpfade
      if (n3 > 0.62) c.lerp(dirt, clamp((n3 - 0.62) * 4, 0, 0.75));

      const rockMix = Math.max(smoothstep(0.86, 0.66, ny), smoothstep(9, 20, y));
      c.lerp(rock, clamp(rockMix, 0, 1));

      // Arena-Umgebung: Erde, dann Stein
      c.lerp(dirt, 1 - smoothstep(19, 25, r));
      c.lerp(stone, 1 - smoothstep(15.5, 18.5, r));

      const shade = 0.82 + n2 * 0.32;
      tmp.copy(c).multiplyScalar(shade);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const normalMap = this.detail.normal.clone();
    normalMap.repeat.set(size / 3.2, size / 3.2);
    normalMap.needsUpdate = true;
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0,
      normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
    });
    const detail = this.detail.detail;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.tTDetail = { value: detail };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTW;\nvarying vec3 vTN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTW = (modelMatrix * vec4(position, 1.0)).xyz;\nvTN = normal;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTW;\nvarying vec3 vTN;\nuniform sampler2D tTDetail;')
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          {
            vec4 dA = texture2D(tTDetail, vTW.xz * 0.24);
            vec4 dB = texture2D(tTDetail, vTW.xz * 0.041 + 0.37);
            vec4 dC = texture2D(tTDetail, vTW.xz * 0.0085 + 0.11);
            float slope = 1.0 - clamp(vTN.y, 0.0, 1.0);
            float rockish = smoothstep(0.1, 0.28, slope);
            float det = (dA.r - 0.5) * 0.32 + (dB.r - 0.5) * 0.4 + (dC.b - 0.5) * 0.55;
            diffuseColor.rgb *= max(0.2, 1.0 + det);
            // Erdflecken und Steinchen
            float spots = smoothstep(0.52, 0.8, dB.g) * (1.0 - rockish);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.11, 0.14), spots * 0.3);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.33, 0.45), smoothstep(0.62, 0.86, dA.g) * 0.22);
            // Felsschichten an Hängen
            vec4 dR = texture2D(tTDetail, vec2(vTW.x + vTW.z, vTW.y * 3.0) * 0.09);
            diffuseColor.rgb *= mix(1.0, 0.65 + dR.r * 0.7, rockish);
          }`,
        );
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  // ------------------------------------------------------------ Arena
  private buildArena(): void {
    const floorR = ARENA_RADIUS + 2.6;
    const tex = makeArenaTextures(floorR);
    const floorGeo = new THREE.CircleGeometry(floorR, 96);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      normalMap: tex.normal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      emissiveMap: tex.glow,
      emissive: new THREE.Color(0x4fe0d0),
      emissiveIntensity: 0.7,
      color: 0xe6e2e8,
      roughness: 0.8,
      metalness: 0.04,
    });
    // ausgefranster, zerbrochener Rand
    const detail = this.detail.detail;
    floorMat.onBeforeCompile = (shader) => {
      shader.uniforms.tFDetail = { value: detail };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFW = (modelMatrix * vec4(position, 1.0)).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFW;\nuniform sampler2D tFDetail;')
        .replace(
          '#include <clipping_planes_fragment>',
          /* glsl */ `#include <clipping_planes_fragment>
          {
            float rr = length(vFW);
            float ang = atan(vFW.y, vFW.x);
            float n = texture2D(tFDetail, vec2(ang * 0.6, 0.3)).b * 2.4 + texture2D(tFDetail, vFW * 0.08).r * 1.2;
            if (rr > ${(ARENA_RADIUS + 0.2).toFixed(2)} + n) discard;
          }`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          {
            float rr = length(vFW);
            float fine = texture2D(tFDetail, vFW * 0.31).r - 0.5;
            diffuseColor.rgb *= 1.0 + fine * 0.22;
            // zum Rand hin wächst alles zu
            float wear = smoothstep(${(ARENA_RADIUS - 1.5).toFixed(1)}, ${(ARENA_RADIUS + 2.5).toFixed(1)}, rr);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.13, 0.1), wear * (0.35 + texture2D(tFDetail, vFW * 0.15).g * 0.9));
          }`,
        );
    };
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = 0.03;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.floorMat = floorMat;
    const dummy = new THREE.Object3D();

    // Kaputte Säulen (mit Kanneluren-Look durch 10-eckige Zylinder)
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x9a96a8, roughness: 0.85, metalness: 0.03 });
    addWorldDetail(pillarMat, detail, { scale: 0.35, strength: 0.55, moss: 0.6, mossColor: 0x2c6a4a, camFade: 2.6 });
    const pillarGeo = new THREE.CylinderGeometry(0.55, 0.62, 1, 10, 4);
    pillarGeo.translate(0, 0.5, 0);
    const pillarGeoJ = jitterGeometry(pillarGeo, 0.06, 3, 2.5);
    const pillars = new THREE.InstancedMesh(pillarGeoJ, pillarMat, 10);
    pillars.castShadow = true;
    pillars.receiveShadow = true;
    const baseGeo = new THREE.BoxGeometry(1.5, 0.35, 1.5);
    baseGeo.translate(0, 0.175, 0);
    const bases = new THREE.InstancedMesh(baseGeo, pillarMat, 10);
    bases.castShadow = true;
    bases.receiveShadow = true;
    const capGeo = jitterGeometry(new THREE.BoxGeometry(1.55, 0.32, 1.55, 2, 1, 2), 0.05, 8, 2);
    const caps: THREE.Matrix4[] = [];
    const heights = [4.6, 2.1, 4.1, 1.3, 3.6, 4.8, 0.9, 3.1, 4.3, 1.8];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + 0.32;
      const rr = 18.6;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const h = heights[i];
      const gy = heightAt(x, z) - 0.05;
      dummy.position.set(x, gy, z);
      dummy.rotation.set(0, a, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bases.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, gy + 0.3, z);
      dummy.rotation.set(h < 2.2 ? (i % 2 === 0 ? 0.12 : -0.09) : 0, a, h < 2.2 ? 0.06 : 0);
      dummy.scale.set(1 + (i % 3) * 0.06, h, 1 + (i % 2) * 0.06);
      dummy.updateMatrix();
      pillars.setMatrixAt(i, dummy.matrix);
      this.addCollider(x, z, 0.85, gy - 0.5, gy + 0.3 + h + 0.5);
      if (h > 2.5) {
        dummy.position.set(x, gy + 0.3 + h + 0.12, z);
        dummy.rotation.set(0, a, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        caps.push(dummy.matrix.clone());
      }
    }
    const capMesh = new THREE.InstancedMesh(capGeo, pillarMat, caps.length);
    caps.forEach((m, i) => capMesh.setMatrixAt(i, m));
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    this.scene.add(pillars, bases, capMesh);

    // Bronzeringe an den Säulen und Wappenbanner an den hohen
    const bronze = new THREE.MeshStandardMaterial({ color: 0xc49a56, roughness: 0.4, metalness: 0.75, emissive: 0x2a1c08 });
    const banner = makeBannerFactory(this.bannerTime);
    const bandGeo = new THREE.CylinderGeometry(0.66, 0.66, 0.14, 12);
    const rodGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.35, 6).rotateZ(Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const h = heights[i];
      if (h < 2.5) continue;
      const a = (i / 10) * TAU + 0.32;
      const x = Math.cos(a) * 18.6;
      const z = Math.sin(a) * 18.6;
      const gy = heightAt(x, z);
      for (const y of [0.62, h - 0.1]) {
        const band = new THREE.Mesh(bandGeo, bronze);
        band.position.set(x, gy + y, z);
        this.scene.add(band);
      }
      if (h < 3.5) continue;
      const holder = new THREE.Group();
      holder.position.set(Math.cos(a) * 17.75, gy + h - 0.15, Math.sin(a) * 17.75);
      holder.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
      holder.add(new THREE.Mesh(rodGeo, bronze), banner(1.1, Math.min(2.7, h - 1.3)));
      this.scene.add(holder);
    }

    // Feuerschalen
    const bowlMat = new THREE.MeshStandardMaterial({ color: 0x3f4258, roughness: 0.45, metalness: 0.7 });
    addWorldDetail(bowlMat, detail, { scale: 0.45, strength: 0.45, camFade: 1.6 });
    const glowTex = makeGlowTexture();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 15;
      const z = Math.sin(a) * 15;
      const bowl = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.36, 0.9, 10), bowlMat);
      stem.position.y = 0.45;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.55, 0.14, 10), bowlMat);
      foot.position.y = 0.07;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.3, 0.38, 12, 1, true), bowlMat);
      dish.position.y = 1.0;
      (dish.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      const coals = new THREE.Mesh(
        new THREE.CircleGeometry(0.6, 12).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a1a).multiplyScalar(1.6) }),
      );
      coals.position.y = 1.1;
      for (const m of [stem, foot, dish]) m.castShadow = true;
      const rimRing = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.055, 8, 24).rotateX(Math.PI / 2), bronze);
      rimRing.position.y = 1.19;
      bowl.add(stem, foot, dish, coals, rimRing);
      bowl.position.set(x, 0, z);
      this.scene.add(bowl);
      this.addCollider(x, z, 0.55, heightAt(x, z) - 0.4, heightAt(x, z) + 1.45);

      const flame = makeFlame(1.15, 1.75, i * 3.1 + 1, this.flameTime);
      flame.position.set(x, 1.1, z);
      this.scene.add(flame);

      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff8a3a,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.4,
        }),
      );
      glow.position.set(x, 1.8, z);
      glow.scale.setScalar(4.6);
      this.scene.add(glow);
      this.flames.push({ glow, seed: i * 1.7 + 0.4 });
    }
  }

  // -------------------------------------------------------------- Props
  private buildProps(): void {
    const rng = mulberry32(20261218);
    const placed: { x: number; z: number; r: number }[] = [];
    const detail = this.detail.detail;

    const farEnough = (x: number, z: number, minDist: number): boolean => {
      for (const p of placed) {
        const dx = p.x - x;
        const dz = p.z - z;
        const d = minDist + p.r;
        if (dx * dx + dz * dz < d * d) return false;
      }
      return true;
    };
    const slopeOk = (x: number, z: number, maxDiff: number): boolean => {
      const h = heightAt(x, z);
      return (
        Math.abs(heightAt(x + 2, z) - h) < maxDiff &&
        Math.abs(heightAt(x - 2, z) - h) < maxDiff &&
        Math.abs(heightAt(x, z + 2) - h) < maxDiff &&
        Math.abs(heightAt(x, z - 2) - h) < maxDiff
      );
    };
    // Waldgebiete: Bäume bevorzugt in Clustern
    const forest = (x: number, z: number) => smoothstep(0.42, 0.62, fbm(x * 0.018 + 5, z * 0.018 - 9, 3, 1234));

    // ---- Bäume
    interface Tree {
      x: number;
      z: number;
      y: number;
      s: number;
      rot: number;
      leanX: number;
      leanZ: number;
      kind: 'pine' | 'oak';
    }
    const trees: Tree[] = [];
    let attempts = 0;
    while (trees.length < 360 && attempts < 9000) {
      attempts++;
      const a = rng() * TAU;
      const rr = 26 + Math.sqrt(rng()) * 150;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      if (Math.hypot(x, z) > PLAY_RADIUS + 14) continue;
      if (rng() > 0.12 + forest(x, z) * 0.88) continue;
      if (!slopeOk(x, z, 2.4)) continue;
      if (!farEnough(x, z, 2.6)) continue;
      const y = heightAt(x, z);
      const kind: Tree['kind'] = rng() < 0.4 + smoothstep(4, 10, y) * 0.5 ? 'pine' : 'oak';
      const s = kind === 'pine' ? 0.8 + rng() * 0.75 : 0.85 + rng() * 0.55;
      trees.push({ x, z, y, s, rot: rng() * TAU, leanX: (rng() - 0.5) * 0.1, leanZ: (rng() - 0.5) * 0.1, kind });
      placed.push({ x, z, r: 1.5 });
      this.addCollider(x, z, 0.5 * s + 0.15, y - 1, y + 2.4 * s);
      // Krone blockt Geschosse, ohne die Bewegung am Boden zu behindern
      if (kind === 'pine') this.addCollider(x, z, 1.35 * s, y + 1.2 * s, y + 6.6 * s, true);
      else this.addCollider(x, z, 2.0 * s, y + 2.2 * s, y + 6.3 * s, true);
    }

    const dummy = new THREE.Object3D();
    const barkOpts = { scale: 0.9, strength: 0.9, moss: 0.35, mossColor: 0x1f5040, camFade: 2.4 };
    const pineBarkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
    addWorldDetail(pineBarkMat, detail, { ...barkOpts, trunkFade: { y: 3.9, r: 3.0 } });
    const oakBarkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
    addWorldDetail(oakBarkMat, detail, { ...barkOpts, trunkFade: { y: 4.1, r: 3.4 } });

    const pines = trees.filter((t) => t.kind === 'pine');
    const oaks = trees.filter((t) => t.kind === 'oak');

    // Kiefern
    const pineTrunkGeo = new THREE.CylinderGeometry(0.18, 0.42, 5.2, 7, 3);
    pineTrunkGeo.translate(0, 2.6, 0);
    const pineTrunks = new THREE.InstancedMesh(jitterGeometry(pineTrunkGeo, 0.06, 4, 3), pineBarkMat, pines.length);
    const pineLayers = [
      { y: 2.2, r: 1.75, h: 1.0 },
      { y: 3.35, r: 1.45, h: 0.95 },
      { y: 4.4, r: 1.12, h: 0.88 },
      { y: 5.35, r: 0.78, h: 0.8 },
      { y: 6.15, r: 0.45, h: 0.7 },
    ];
    const needleGeo = jitterGeometry(new THREE.ConeGeometry(1, 2.4, 10, 3), 0.18, 17, 1.6);
    const needleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
    addWorldDetail(needleMat, detail, { scale: 0.6, strength: 0.45, sway: 0.0045, instFade: 1.7, camFade: 5, foliage: 1.2 });
    const needles = new THREE.InstancedMesh(needleGeo, needleMat, pines.length * pineLayers.length);
    const pinePalette = [0x124a48, 0x165650, 0x1d6256, 0x143f52, 0x23705a];

    const col = new THREE.Color();
    let ni = 0;
    pines.forEach((t, i) => {
      dummy.position.set(t.x, t.y - 0.1, t.z);
      dummy.rotation.set(t.leanX, t.rot, t.leanZ);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      pineTrunks.setMatrixAt(i, dummy.matrix);
      pineTrunks.setColorAt(i, col.setHex(0x3e3038).multiplyScalar(0.8 + rng() * 0.4));
      const base = pinePalette[Math.floor(rng() * pinePalette.length)];
      pineLayers.forEach((l, li) => {
        dummy.position.set(t.x + t.leanX * l.y * t.s, t.y + l.y * t.s, t.z + t.leanZ * l.y * t.s);
        dummy.rotation.set((rng() - 0.5) * 0.08, t.rot + li * 1.3, (rng() - 0.5) * 0.08);
        dummy.scale.set(l.r * t.s * (0.9 + rng() * 0.2), l.h * t.s, l.r * t.s * (0.9 + rng() * 0.2));
        dummy.updateMatrix();
        needles.setMatrixAt(ni, dummy.matrix);
        // obere Lagen etwas heller (mehr Licht)
        needles.setColorAt(ni, col.setHex(base).multiplyScalar(0.85 + li * 0.07 + rng() * 0.15));
        ni++;
      });
    });

    // Laubbäume
    const oakTrunkGeo = new THREE.CylinderGeometry(0.26, 0.5, 3.4, 8, 3);
    oakTrunkGeo.translate(0, 1.7, 0);
    const oakTrunks = new THREE.InstancedMesh(jitterGeometry(oakTrunkGeo, 0.1, 9, 2.2), oakBarkMat, oaks.length);
    const blobGeo = jitterGeometry(new THREE.IcosahedronGeometry(1, 2), 0.32, 23, 1.4);
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
    addWorldDetail(leafMat, detail, { scale: 0.7, strength: 0.45, sway: 0.006, instFade: 1.45, camFade: 5, foliage: 1.1 });
    const blobsPer = 5;
    const leaves = new THREE.InstancedMesh(blobGeo, leafMat, oaks.length * blobsPer);
    const oakPalette = [0x1c6650, 0x277a52, 0x368a52, 0x4a8a44, 0x1f7468, 0xd8982e, 0xc65430, 0xd8749c];
    let bi = 0;
    oaks.forEach((t, i) => {
      dummy.position.set(t.x, t.y - 0.1, t.z);
      dummy.rotation.set(t.leanX, t.rot, t.leanZ);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      oakTrunks.setMatrixAt(i, dummy.matrix);
      oakTrunks.setColorAt(i, col.setHex(0x3a2c34).multiplyScalar(0.8 + rng() * 0.4));
      // überwiegend grün, ab und zu herbstlich
      const autumn = rng() < 0.28;
      const base = autumn ? oakPalette[5 + Math.floor(rng() * 3)] : oakPalette[Math.floor(rng() * 5)];
      for (let b = 0; b < blobsPer; b++) {
        const ang = t.rot + (b / blobsPer) * TAU + rng() * 0.5;
        const spread = b === 0 ? 0 : 1.05 + rng() * 0.45;
        const yy = b === 0 ? 4.4 : 3.5 + rng() * 1.3;
        const rad = b === 0 ? 1.75 : 1.15 + rng() * 0.45;
        dummy.position.set(
          t.x + (Math.cos(ang) * spread + t.leanX * yy) * t.s,
          t.y + yy * t.s,
          t.z + (Math.sin(ang) * spread + t.leanZ * yy) * t.s,
        );
        dummy.rotation.set(rng() * TAU, rng() * TAU, rng() * TAU);
        dummy.scale.set(rad * t.s, rad * t.s * (0.78 + rng() * 0.2), rad * t.s);
        dummy.updateMatrix();
        leaves.setMatrixAt(bi, dummy.matrix);
        leaves.setColorAt(bi, col.setHex(base).multiplyScalar(0.8 + (yy - 3.5) * 0.12 + rng() * 0.2));
        bi++;
      }
    });

    for (const m of [pineTrunks, needles, oakTrunks, leaves]) {
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
    }

    // ---- Büsche (ohne Kollision)
    const bushGeo = jitterGeometry(new THREE.IcosahedronGeometry(1, 1), 0.25, 31, 1.7);
    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
    addWorldDetail(bushMat, detail, { scale: 0.8, strength: 0.45, sway: 0.05, instFade: 1.35, camFade: 1.2, foliage: 1.1 });
    const BUSHES = 420;
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, BUSHES);
    let bn = 0;
    attempts = 0;
    while (bn < BUSHES && attempts < 6000) {
      attempts++;
      const a = rng() * TAU;
      const rr = 22 + Math.sqrt(rng()) * 150;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      if (Math.hypot(x, z) > PLAY_RADIUS + 10) continue;
      if (rng() > 0.25 + forest(x, z) * 0.75) continue;
      if (!farEnough(x, z, 0.6)) continue;
      const s = 0.45 + rng() * 0.75;
      dummy.position.set(x, heightAt(x, z) + s * 0.25, z);
      dummy.rotation.set(0, rng() * TAU, 0);
      dummy.scale.set(s * (1 + rng() * 0.6), s * (0.65 + rng() * 0.3), s * (1 + rng() * 0.6));
      dummy.updateMatrix();
      bushes.setMatrixAt(bn, dummy.matrix);
      bushes.setColorAt(bn, col.setHex(rng() < 0.12 ? 0x8a6c30 : rng() < 0.5 ? 0x1a5546 : 0x2c6e48).multiplyScalar(0.8 + rng() * 0.35));
      bn++;
    }
    bushes.count = bn;
    bushes.castShadow = true;
    bushes.receiveShadow = true;
    this.scene.add(bushes);

    // ---- Felsen
    interface Rock {
      x: number;
      z: number;
      y: number;
      sx: number;
      sy: number;
      sz: number;
      rx: number;
      ry: number;
      rz: number;
    }
    const rocks: Rock[] = [];
    attempts = 0;
    while (rocks.length < 120 && attempts < 3000) {
      attempts++;
      const a = rng() * TAU;
      const rr = 21 + Math.sqrt(rng()) * 146;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      if (Math.hypot(x, z) > PLAY_RADIUS + 4) continue;
      const big = rng() < 0.15;
      const k = big ? 2.2 : 1;
      const sx = (0.6 + rng() * 1.4) * k;
      const sy = (0.5 + rng() * 1.0) * k;
      const sz = (0.6 + rng() * 1.4) * k;
      if (!farEnough(x, z, 1.8)) continue;
      if (!slopeOk(x, z, 3.2)) continue;
      const ry = heightAt(x, z) + sy * 0.15;
      rocks.push({ x, z, y: ry, sx, sy, sz, rx: rng() * 0.4, ry: rng() * TAU, rz: rng() * 0.4 });
      placed.push({ x, z, r: Math.max(sx, sz) * 0.9 });
      this.addCollider(x, z, Math.max(sx, sz) * 0.78, ry - sy * 1.4, ry + sy * 1.2);
    }
    const rockGeo = jitterGeometry(new THREE.IcosahedronGeometry(1, 2), 0.38, 41, 1.1);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
    addWorldDetail(rockMat, detail, { scale: 0.45, strength: 0.7, moss: 0.85, mossColor: 0x2c6a4a, camFade: 2.2 });
    const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
    rockMesh.castShadow = true;
    rockMesh.receiveShadow = true;
    rocks.forEach((r, i) => {
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(r.rx, r.ry, r.rz);
      dummy.scale.set(r.sx, r.sy, r.sz);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
      rockMesh.setColorAt(i, col.setHex(rng() < 0.5 ? 0x5c6282 : 0x6a6a86).multiplyScalar(0.75 + rng() * 0.4));
    });
    this.scene.add(rockMesh);

    // ---- Verstreute Trümmer rund um die Arena
    const rubbleGeo = jitterGeometry(new THREE.BoxGeometry(1, 1, 1, 2, 2, 2), 0.08, 51, 2);
    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    addWorldDetail(rubbleMat, detail, { scale: 0.5, strength: 0.7, moss: 0.6, camFade: 1.8 });
    const RUBBLE = 44;
    const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, RUBBLE);
    rubble.castShadow = true;
    rubble.receiveShadow = true;
    for (let i = 0; i < RUBBLE; i++) {
      const a = (i / RUBBLE) * TAU + rng() * 0.4;
      const rr = 16.5 + rng() * 9;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const s = 0.3 + rng() * 0.7;
      dummy.position.set(x, heightAt(x, z) + s * 0.2, z);
      dummy.rotation.set(rng() * 0.6, rng() * TAU, rng() * 0.6);
      dummy.scale.set(s * (0.6 + rng() * 1.2), s * 0.7, s * (0.6 + rng() * 1.1));
      dummy.updateMatrix();
      rubble.setMatrixAt(i, dummy.matrix);
      rubble.setColorAt(i, col.setHex(0x727896).multiplyScalar(0.75 + rng() * 0.35));
    }
    this.scene.add(rubble);
  }

  // ------------------------------------------------------------ Blumen
  private buildFlowers(): void {
    const rng = mulberry32(777);
    const FLOWERS = 900;
    const fGeo = new THREE.IcosahedronGeometry(0.07, 0);
    const fMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, emissive: 0x141a2c });
    const flowers = new THREE.InstancedMesh(fGeo, fMat, FLOWERS);
    const fPal = [0xf5e6a4, 0x9ab8ff, 0xa8e8ff, 0xfff6e8, 0xc9a0ff, 0x8ff0d8];
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let n = 0;
    let guard = 0;
    while (n < FLOWERS && guard < FLOWERS * 4) {
      guard++;
      // Blumen in kleinen Grüppchen
      const a = rng() * TAU;
      const rr = 24 + Math.sqrt(rng()) * 145;
      const cx = Math.cos(a) * rr;
      const cz = Math.sin(a) * rr;
      if (heightAt(cx, cz) > 9) continue;
      const c = fPal[Math.floor(rng() * fPal.length)];
      const k = 3 + Math.floor(rng() * 6);
      for (let j = 0; j < k && n < FLOWERS; j++) {
        const x = cx + (rng() - 0.5) * 2.6;
        const z = cz + (rng() - 0.5) * 2.6;
        dummy.position.set(x, heightAt(x, z) + 0.3 + rng() * 0.3, z);
        dummy.rotation.set(rng(), rng(), rng());
        dummy.scale.setScalar(0.7 + rng() * 0.9);
        dummy.updateMatrix();
        flowers.setMatrixAt(n, dummy.matrix);
        flowers.setColorAt(n, col.setHex(c));
        n++;
      }
    }
    flowers.count = n;
    this.scene.add(flowers);
  }

  /** Geschlossener Gebirgsring am Horizont (ridged noise, facettiert). */
  private buildMountains(): void {
    const R0 = 212;
    const R1 = 720;
    const radial = 30;
    const ang = 320;
    const verts: number[] = [];
    const colors: number[] = [];
    const index: number[] = [];
    const rock = new THREE.Color(0x172348);
    const rockLit = new THREE.Color(0x465086);
    const snow = new THREE.Color(0xdfe6ff);
    const c = new THREE.Color();
    const ridge = (x: number, z: number) => {
      let s = 0;
      let amp = 0.5;
      let f = 0.0065;
      let norm = 0;
      for (let o = 0; o < 5; o++) {
        const n = 1 - Math.abs(fbm(x * f + 31, z * f - 17, 1, 900 + o) * 2 - 1);
        s += amp * n * n;
        norm += amp;
        amp *= 0.5;
        f *= 2.1;
      }
      return s / norm;
    };
    for (let j = 0; j <= radial; j++) {
      const t = j / radial;
      const r = R0 + (R1 - R0) * Math.pow(t, 1.6);
      for (let i = 0; i < ang; i++) {
        const a = (i / ang) * TAU;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const env = smoothstep(R0, 290, r) * (1 - smoothstep(520, R1, r) * 0.6);
        const rn = ridge(x, z);
        const peak = Math.pow(rn, 1.7) * 175 * env;
        const base = r < 300 ? heightAt(x, z) * (1 - smoothstep(R0, 290, r)) : 0;
        const y = base + peak + env * 18 - (r > 600 ? (r - 600) * 0.15 : 0);
        verts.push(x, y, z);
        const snowT = smoothstep(105, 150, y + rn * 12);
        c.copy(rock).lerp(rockLit, clamp(rn * 1.2 - 0.2, 0, 1)).lerp(snow, snowT);
        colors.push(c.r, c.g, c.b);
      }
    }
    for (let j = 0; j < radial; j++) {
      for (let i = 0; i < ang; i++) {
        const a = j * ang + i;
        const b = j * ang + ((i + 1) % ang);
        const d = (j + 1) * ang + i;
        const e = (j + 1) * ang + ((i + 1) % ang);
        index.push(a, d, b, b, d, e);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    this.scene.add(mesh);
  }

  // --------------------------------------------------------- Kollisionen
  heightAt(x: number, z: number): number {
    return heightAt(x, z);
  }

  private addCollider(x: number, z: number, r: number, y0 = -Infinity, y1 = Infinity, air = false): void {
    this.colliders.push({ x, z, r, y0, y1, air });
  }

  /** Hindernis, das erst während der Runde entsteht (Sonderbäume). */
  addObstacle(x: number, z: number, r: number, y0: number, y1: number): Collider {
    const c: Collider = { x, z, r, y0, y1, air: false };
    this.colliders.push(c);
    const key = this.cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
    const arr = this.grid.get(key);
    if (arr) arr.push(c);
    else this.grid.set(key, [c]);
    return c;
  }

  removeObstacle(c: Collider): void {
    const drop = (arr?: Collider[]) => {
      const i = arr?.indexOf(c) ?? -1;
      if (i >= 0) arr!.splice(i, 1);
    };
    drop(this.colliders);
    drop(this.grid.get(this.cellKey(Math.floor(c.x / CELL), Math.floor(c.z / CELL))));
  }

  private buildGrid(): void {
    for (const c of this.colliders) {
      const key = this.cellKey(Math.floor(c.x / CELL), Math.floor(c.z / CELL));
      let arr = this.grid.get(key);
      if (!arr) {
        arr = [];
        this.grid.set(key, arr);
      }
      arr.push(c);
    }
  }

  private cellKey(cx: number, cz: number): number {
    return cx * 100003 + cz;
  }

  /** Schiebt eine Kreisposition aus allen Hindernissen heraus (in-place). */
  resolve(pos: THREE.Vector3, radius: number): void {
    const cx = Math.floor(pos.x / CELL);
    const cz = Math.floor(pos.z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = this.grid.get(this.cellKey(cx + dx, cz + dz));
        if (!arr) continue;
        for (const c of arr) {
          if (c.air) continue;
          const ox = pos.x - c.x;
          const oz = pos.z - c.z;
          const minD = c.r + radius;
          const d2 = ox * ox + oz * oz;
          if (d2 < minD * minD) {
            const d = Math.sqrt(d2) || 0.0001;
            const push = minD - d;
            pos.x += (ox / d) * push;
            pos.z += (oz / d) * push;
          }
        }
      }
    }
    const rr = Math.hypot(pos.x, pos.z);
    if (rr > PLAY_RADIUS) {
      pos.x *= PLAY_RADIUS / rr;
      pos.z *= PLAY_RADIUS / rr;
    }
  }

  /** Prüft, ob eine Position frei ist (ohne den Spieler zu verschieben). */
  isFree(x: number, z: number, radius: number): boolean {
    if (Math.hypot(x, z) > PLAY_RADIUS - radius) return false;
    if (this.realmScene?.blocked(x, z, radius)) return false;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = this.grid.get(this.cellKey(cx + dx, cz + dz));
        if (!arr) continue;
        for (const c of arr) {
          if (c.air) continue;
          const ox = x - c.x;
          const oz = z - c.z;
          const minD = c.r + radius;
          if (ox * ox + oz * oz < minD * minD) return false;
        }
      }
    }
    return true;
  }

  /** Erstes Hindernis (Stamm, Krone, Fels, Saeule, Feuerschale) auf der Strecke a→b. */
  blockShot(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radius: number,
  ): ShotBlock | null {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const cx0 = Math.floor(Math.min(ax, bx) / CELL) - 1;
    const cx1 = Math.floor(Math.max(ax, bx) / CELL) + 1;
    const cz0 = Math.floor(Math.min(az, bz) / CELL) - 1;
    const cz1 = Math.floor(Math.max(az, bz) / CELL) + 1;
    let bestT = 2;
    let hit: ShotBlock | null = null;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const arr = this.grid.get(this.cellKey(cx, cz));
        if (!arr) continue;
        for (const c of arr) {
          const R = c.r + radius;
          const fx = ax - c.x;
          const fz = az - c.z;
          let tA: number;
          let tB: number;
          if (len2 < 1e-9) {
            if (fx * fx + fz * fz > R * R) continue;
            tA = 0;
            tB = 1;
          } else {
            const B = 2 * (fx * dx + fz * dz);
            const C = fx * fx + fz * fz - R * R;
            const disc = B * B - 4 * len2 * C;
            if (disc < 0) continue;
            const sq = Math.sqrt(disc);
            tA = (-B - sq) / (2 * len2);
            tB = (-B + sq) / (2 * len2);
            if (tB < 0 || tA > 1) continue;
          }
          let ty0 = -Infinity;
          let ty1 = Infinity;
          if (Math.abs(dy) < 1e-9) {
            if (ay < c.y0 || ay > c.y1) continue;
          } else {
            const u0 = (c.y0 - ay) / dy;
            const u1 = (c.y1 - ay) / dy;
            ty0 = Math.min(u0, u1);
            ty1 = Math.max(u0, u1);
          }
          // Startet das Geschoss bereits im Hindernis (z. B. Gegner unter einer Krone), zaehlt es nicht
          if (tA <= 0 && ty0 <= 0) continue;
          const lo = Math.max(0, tA, ty0);
          const hi = Math.min(1, tB, ty1);
          if (lo > hi || lo >= bestT) continue;
          bestT = lo;
          const px = ax + dx * lo;
          const py = ay + dy * lo;
          const pz = az + dz * lo;
          if (tA >= ty0) {
            const l = Math.hypot(px - c.x, pz - c.z) || 1;
            hit = { t: lo, x: px, y: py, z: pz, nx: (px - c.x) / l, ny: 0, nz: (pz - c.z) / l };
          } else {
            hit = { t: lo, x: px, y: py, z: pz, nx: 0, ny: dy > 0 ? -1 : 1, nz: 0 };
          }
        }
      }
    }
    return hit;
  }

  /** Sucht einen freien Spawn-Punkt um (cx, cz) im Radiusbereich. */
  findSpawnPoint(cx: number, cz: number, minR: number, maxR: number): THREE.Vector3 {
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * TAU;
      const rr = minR + Math.random() * (maxR - minR);
      const x = cx + Math.cos(a) * rr;
      const z = cz + Math.sin(a) * rr;
      if (this.isFree(x, z, 0.9)) return new THREE.Vector3(x, heightAt(x, z), z);
    }
    // Fallback: Richtung Kartenmitte
    const len = Math.hypot(cx, cz) || 1;
    const x = cx - (cx / len) * minR;
    const z = cz - (cz / len) * minR;
    const rr = Math.hypot(x, z);
    const k = rr > PLAY_RADIUS - 4 ? (PLAY_RADIUS - 4) / rr : 1;
    return new THREE.Vector3(x * k, heightAt(x * k, z * k), z * k);
  }

  // ---------------------------------------------------------------- Update
  update(dt: number, focus: THREE.Vector3, cameraPos: THREE.Vector3): void {
    this.time += dt;
    if (this.realmScene) {
      this.realmScene.update(dt, focus, cameraPos);
      return;
    }
    const t = this.time;
    windUniforms.uWindTime.value = t;
    this.skyTime.value = t;
    this.flameTime.value = t;
    this.bannerTime.value = t;

    // Sonne & Schatten folgen dem Fokus; auf Texel einrasten gegen Flimmern
    const sun = this.sunLight;
    const texel = (46 * 2) / 2048;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    sun.target.position.set(fx, focus.y, fz);
    sun.position.set(fx + this.sunDir.x * 120, focus.y + this.sunDir.y * 120, fz + this.sunDir.z * 120);
    sun.target.updateMatrixWorld();

    this.sky.position.copy(cameraPos);
    this.grass.update(dt, focus, focus);
    this.ambient.update(dt, cameraPos);

    // Runen atmen
    this.floorMat.emissiveIntensity = 0.62 + Math.sin(t * 1.3) * 0.18;

    // Feuerschein flackert
    for (const f of this.flames) {
      const n = Math.sin(t * 11 + f.seed) * 0.5 + Math.sin(t * 17.3 + f.seed * 2.1) * 0.3 + Math.sin(t * 5.1 + f.seed) * 0.2;
      f.glow.scale.setScalar(4.4 + n * 0.5);
      (f.glow.material as THREE.SpriteMaterial).opacity = 0.36 + n * 0.09;
    }
  }
}
