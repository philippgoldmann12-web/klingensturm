import * as THREE from 'three';
import { lightField } from './render/lightField';
import { makeLook, type Look } from './render/look';
import { pointHeight } from './render/shared';
import {
  BLUR_FRAGMENT,
  COMPOSITE_FRAGMENT,
  DOF_FRAGMENT,
  DOWN_FRAGMENT,
  FINAL_FRAGMENT,
  FINAL_WAVES,
  FS_VERTEX,
  LIGHT_FRAGMENT,
  RAYS_FRAGMENT,
  reflectFragment,
  UP_FRAGMENT,
} from './render/shaders';
import { makeTerrainDetail } from './textures';

const WAVES = FINAL_WAVES;
const BLOOM_LEVELS = 6;

/** Was eine Qualitätsstufe rechnet. */
export interface RenderProfile {
  samples: number;
  aoTaps: number;
  contact: boolean;
  volSteps: number;
  haze: boolean;
  ssrSteps: number;
  bloom: boolean;
  rays: boolean;
  dof: boolean;
  sharpen: number;
}

export const RENDER_PROFILES: Record<'low' | 'medium' | 'high' | 'ultra', RenderProfile> = {
  low: { samples: 0, aoTaps: 0, contact: false, volSteps: 0, haze: false, ssrSteps: 0, bloom: false, rays: false, dof: false, sharpen: 0.12 },
  medium: { samples: 4, aoTaps: 7, contact: false, volSteps: 0, haze: true, ssrSteps: 0, bloom: true, rays: true, dof: false, sharpen: 0.1 },
  high: { samples: 4, aoTaps: 10, contact: true, volSteps: 12, haze: true, ssrSteps: 18, bloom: true, rays: true, dof: true, sharpen: 0.09 },
  ultra: { samples: 4, aoTaps: 18, contact: true, volSteps: 24, haze: true, ssrSteps: 34, bloom: true, rays: true, dof: true, sharpen: 0.09 },
};

interface Wave {
  pos: THREE.Vector3;
  t: number;
  dur: number;
  strength: number;
  size: number;
}

type Uniforms = Record<string, THREE.IUniform>;

function pass(fragmentShader: string, uniforms: Uniforms, defines: Record<string, string | number> = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FS_VERTEX,
    fragmentShader,
    uniforms,
    defines,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
}

const val = <T>(value: T): THREE.IUniform<T> => ({ value });

/**
 * Bildkette des Spiels: Szene in HDR mit Tiefe, daraus Verdeckung, kleine
 * Lichter, Dunst und Spiegelungen in halber Auflösung, dann Bloom, Strahlen,
 * Tiefenschärfe und der letzte Schliff (Tonwerte, Farbstimmung, Treffer-Effekte).
 */
export class PostFX {
  /** Lichtstimmung der aktuellen Welt */
  look: Look = makeLook({});
  /** Bodenhöhe, von der aus der Dunst dünner wird */
  ground = 0;
  /** Kinobalken 0..1 */
  bars = 0;

  private profile: RenderProfile = RENDER_PROFILES.high;
  private scale = 1;
  private w = 1;
  private h = 1;

  private rtScene!: THREE.WebGLRenderTarget;
  private rtLight!: THREE.WebGLRenderTarget;
  private rtLightB!: THREE.WebGLRenderTarget;
  private rtReflect!: THREE.WebGLRenderTarget;
  private rtComp!: THREE.WebGLRenderTarget;
  private rtRays!: THREE.WebGLRenderTarget;
  private rtRaysB!: THREE.WebGLRenderTarget;
  private rtDof!: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];

  private tri: THREE.Mesh;
  private triScene = new THREE.Scene();
  private triCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private mLight!: THREE.ShaderMaterial;
  private mBlur: THREE.ShaderMaterial;
  private mReflect: THREE.ShaderMaterial | null = null;
  private reflectKey = '';
  private mComp: THREE.ShaderMaterial;
  private mDown: THREE.ShaderMaterial;
  private mUp: THREE.ShaderMaterial;
  private mRays: THREE.ShaderMaterial;
  private mDof: THREE.ShaderMaterial;
  private mFinal: THREE.ShaderMaterial;

  /** gemeinsam genutzte Kamerawerte */
  private uDepth = val<THREE.Texture | null>(null);
  private uTan = val(new THREE.Vector4());
  private uNF = val(new THREE.Vector2());
  private uCamWorld = val(new THREE.Matrix4());
  private uViewMat = val(new THREE.Matrix4());
  private uCamPos = val(new THREE.Vector3());
  private uAspect = val(1);
  private uTime = val(0);
  private uSunUv = val(new THREE.Vector2());

  private hurt = 0;
  private blurAmt = 0;
  private flashAmt = 0;
  private flashColor = new THREE.Color(1, 1, 1);
  private waves: Wave[] = [];
  private tmp = new THREE.Vector3();
  private superAmt = 0;
  private superColor = new THREE.Color();
  private vortexPos: THREE.Vector3 | null = null;
  private vortexSize = 0;
  private vortexStrength = 0;
  private focusDist = 10;
  private focusRange = 3;
  private focusAmt = 0;
  private suns = new WeakMap<THREE.Scene, THREE.DirectionalLight | null>();
  private black: THREE.DataTexture;

  constructor(
    readonly renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.tri = new THREE.Mesh(geo);
    this.tri.frustumCulled = false;
    this.triScene.add(this.tri);
    this.triScene.matrixWorldAutoUpdate = false;
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;

    const cam = { tDepth: this.uDepth, uTan: this.uTan, uNF: this.uNF };
    this.mBlur = pass(BLUR_FRAGMENT, { tLight: val(null), tFog: val(null), uStep: val(new THREE.Vector2()) });
    this.mComp = pass(COMPOSITE_FRAGMENT, {
      ...cam,
      tScene: val(null),
      tLight: val(null),
      tFog: val(null),
      tReflect: val(null),
      uHalf: val(new THREE.Vector2()),
      uAoTint: val(new THREE.Color()),
      uAoPower: val(1),
      uUseReflect: val(0),
    }, { LIGHTING: 1 });
    this.mDown = pass(DOWN_FRAGMENT, { tSrc: val(null), uTexel: val(new THREE.Vector2()), uFirst: val(0) });
    this.mUp = pass(UP_FRAGMENT, { tSrc: val(null), tBase: val(null), uTexel: val(new THREE.Vector2()), uMix: val(1) });
    this.mRays = pass(RAYS_FRAGMENT, { ...cam, tSrc: val(null), uSunUv: this.uSunUv, uAspect: this.uAspect, uPassNo: val(0) });
    this.mDof = pass(DOF_FRAGMENT, { ...cam, tSrc: val(null), uFocus: val(10), uRange: val(3), uAspect: this.uAspect, uMaxR: val(0.016) });
    this.mFinal = pass(FINAL_FRAGMENT, {
      tSrc: val(null),
      tBloom: val(null),
      tRays: val(null),
      tDof: val(null),
      uTexel: val(new THREE.Vector2()),
      uBloom: val(1),
      uRays: val(new THREE.Vector3()),
      uSunUv: this.uSunUv,
      uFlare: val(0),
      uDof: val(0),
      uSharp: val(0),
      uExposure: val(1),
      uLift: val(new THREE.Vector3()),
      uGain: val(new THREE.Vector3(1, 1, 1)),
      uSat: val(1.12),
      uContrast: val(1.05),
      uTime: this.uTime,
      uHurt: val(0),
      uAim: val(0),
      uRes: val(new THREE.Vector2(1, 1)),
      uWaves: val(Array.from({ length: WAVES }, () => new THREE.Vector4())),
      uBlur: val(0),
      uFlash: val(new THREE.Vector4(1, 1, 1, 0)),
      uSlow: val(0),
      uLow: val(0),
      uSuper: val(new THREE.Vector4(1, 1, 1, 0)),
      uVortex: val(new THREE.Vector4(0.5, 0.5, 0, 0)),
      uBars: val(0),
    });
    this.buildLightPass();
    this.allocate();
  }

  // ------------------------------------------------------------ Aufbau
  private buildLightPass(): void {
    this.mLight?.dispose();
    const p = this.profile;
    const defines: Record<string, string | number> = { AO_TAPS: p.aoTaps, VOL_STEPS: p.volSteps };
    if (p.contact) defines.CONTACT = 1;
    if (p.haze) defines.HAZE = 1;
    this.mLight = pass(
      LIGHT_FRAGMENT,
      {
        tDepth: this.uDepth,
        uTan: this.uTan,
        uNF: this.uNF,
        uTexel: val(new THREE.Vector2()),
        uCamWorld: this.uCamWorld,
        uCamPos: this.uCamPos,
        uTime: this.uTime,
        uAspect: this.uAspect,
        uGround: val(0),
        uSunDir: val(new THREE.Vector3(0, 1, 0)),
        uShaft: val(new THREE.Vector3()),
        uShaftFall: val(0.09),
        uHaze: val(0.05),
        uOutside: val(0.75),
        uShadowMat: val(new THREE.Matrix4()),
        tShadow: val(null),
        tNoise: val(makeTerrainDetail().detail),
        uHasShadow: val(0),
        uLights: val(0),
        uLightPos: val(lightField.pos),
        uLightCol: val(lightField.col),
      },
      defines,
    );
  }

  setProfile(p: RenderProfile): void {
    if (p === this.profile) return;
    this.profile = p;
    this.buildLightPass();
    this.reflectKey = '';
    this.allocate();
  }

  /** Bruchteil der Bildschirmauflösung, in dem die Szene gerechnet wird. */
  setScale(s: number): void {
    if (Math.abs(s - this.scale) < 0.001) return;
    this.scale = s;
    this.allocate();
  }

  get renderScale(): number {
    return this.scale;
  }

  private free(): void {
    for (const t of [this.rtScene, this.rtLight, this.rtLightB, this.rtReflect, this.rtComp, this.rtRays, this.rtRaysB, this.rtDof, ...this.down, ...this.up]) {
      if (!t) continue;
      t.depthTexture?.dispose();
      t.dispose();
    }
    this.down = [];
    this.up = [];
  }

  private allocate(): void {
    this.free();
    const pr = this.renderer.getPixelRatio() * this.scale;
    const w = (this.w = Math.max(2, Math.round(window.innerWidth * pr)));
    const h = (this.h = Math.max(2, Math.round(window.innerHeight * pr)));
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    const base = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
    // mit Schablone: Figuren stehen auf den Warnflächen statt darunter
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedInt248Type);
    depth.format = THREE.DepthStencilFormat;
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { ...base, depthBuffer: true, stencilBuffer: true, resolveStencilBuffer: false, depthTexture: depth, samples: this.profile.samples });
    this.rtComp = new THREE.WebGLRenderTarget(w, h, base);
    this.rtLight = new THREE.WebGLRenderTarget(hw, hh, { ...base, count: 2 });
    this.rtLightB = new THREE.WebGLRenderTarget(hw, hh, { ...base, count: 2 });
    this.rtReflect = new THREE.WebGLRenderTarget(this.profile.ssrSteps ? hw : 1, this.profile.ssrSteps ? hh : 1, base);
    this.rtRays = new THREE.WebGLRenderTarget(Math.max(1, w >> 2), Math.max(1, h >> 2), base);
    this.rtRaysB = new THREE.WebGLRenderTarget(Math.max(1, w >> 2), Math.max(1, h >> 2), base);
    this.rtDof = new THREE.WebGLRenderTarget(this.profile.dof ? hw : 1, this.profile.dof ? hh : 1, base);
    if (this.profile.bloom) {
      let bw = w;
      let bh = h;
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        bw = Math.max(1, bw >> 1);
        bh = Math.max(1, bh >> 1);
        this.down.push(new THREE.WebGLRenderTarget(bw, bh, base));
        if (i < BLOOM_LEVELS - 1) this.up.push(new THREE.WebGLRenderTarget(bw, bh, base));
      }
    }
    pointHeight.value = h;
    this.uDepth.value = depth;
    this.uAspect.value = w / h;
    (this.mFinal.uniforms.uRes.value as THREE.Vector2).set(window.innerWidth, window.innerHeight);
    (this.mFinal.uniforms.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
  }

  onResize(): void {
    this.allocate();
  }

  // ------------------------------------------------------------ Effekte
  pulseHurt(amount = 1): void {
    this.hurt = Math.min(1, this.hurt + amount);
  }

  /** Kurzer Bildschirmblitz in Effektfarbe. */
  flash(color: number, strength: number): void {
    if (strength < this.flashAmt) return;
    this.flashColor.setHex(color).lerp(new THREE.Color(1, 1, 1), 0.35);
    this.flashAmt = Math.min(0.7, strength);
  }

  /** Radialunschärfe-Stoß (0..1). */
  blur(amount: number): void {
    this.blurAmt = Math.min(1, Math.max(this.blurAmt, amount));
  }

  /** Druckwelle, die von einem Punkt in der Welt über das Bild läuft. */
  shockwave(pos: THREE.Vector3, strength: number, size: number): void {
    if (this.waves.length >= WAVES) this.waves.shift();
    this.waves.push({ pos: pos.clone(), t: 0, dur: 0.42 + size * 0.02, strength: Math.min(1.2, strength), size });
  }

  /** Welt abdunkeln und einfärben (0..1), z. B. während einer Superattacke. */
  superTint(color: number, amount: number): void {
    this.superColor.setHex(color);
    this.superAmt = amount;
  }

  /** Bildschirm-Strudel um einen Weltpunkt (null = aus). */
  setVortex(pos: THREE.Vector3 | null, size: number, strength: number): void {
    this.vortexPos = pos ? (this.vortexPos ?? new THREE.Vector3()).copy(pos) : null;
    this.vortexSize = size;
    this.vortexStrength = strength;
  }

  /** Tiefenschärfe: scharf bei `dist` ± `range` Metern (amount 0 = aus). */
  setFocus(dist: number, range: number, amount: number): void {
    this.focusDist = dist;
    this.focusRange = range;
    this.focusAmt = amount;
  }

  clearEffects(): void {
    this.waves.length = 0;
    this.blurAmt = this.flashAmt = this.hurt = 0;
    this.focusAmt = 0;
    this.bars = 0;
    lightField.clearFlashes();
  }

  // ------------------------------------------------------------ Bild
  private draw(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.tri.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.triScene, this.triCam);
  }

  private sunOf(scene: THREE.Scene): THREE.DirectionalLight | null {
    let s = this.suns.get(scene);
    if (s === undefined) {
      s = null;
      scene.traverse((o) => {
        if (!s && o instanceof THREE.DirectionalLight && (o.castShadow || o.userData.origShadow)) s = o;
      });
      this.suns.set(scene, s);
    }
    return s;
  }

  render(dt: number, aim: number, slow = 0, hpFrac = 1): void {
    this.hurt = Math.max(0, this.hurt - dt * 2.4);
    this.blurAmt = Math.max(0, this.blurAmt - dt * (1.2 + this.blurAmt * 4));
    this.flashAmt = Math.max(0, this.flashAmt - dt * (0.6 + this.flashAmt * 6));
    this.uTime.value += dt;
    const u = this.mFinal.uniforms;
    u.uHurt.value = this.hurt;
    u.uAim.value = aim;
    u.uBlur.value = this.blurAmt;
    u.uSlow.value = slow;
    u.uLow.value = hpFrac > 0 && hpFrac < 0.35 ? (0.35 - hpFrac) / 0.35 : 0;
    u.uBars.value = this.bars;
    (u.uSuper.value as THREE.Vector4).set(this.superColor.r, this.superColor.g, this.superColor.b, this.superAmt);
    (u.uFlash.value as THREE.Vector4).set(this.flashColor.r, this.flashColor.g, this.flashColor.b, this.flashAmt);
    this.camera.updateMatrixWorld();
    this.updateScreenEffects(dt);
    lightField.collect(this.camera);
    this.renderView(this.scene, this.camera, this.look, lightField.count);
  }

  /** Menüraum zeichnen: gleiche Bildkette, aber ohne Treffer-, Zoom- und Druckwelleneffekte des Kampfes. */
  renderRoom(scene: THREE.Scene, camera: THREE.PerspectiveCamera, look: Look, dt: number, focus: { dist: number; range: number; amount: number }): void {
    this.uTime.value += dt;
    const u = this.mFinal.uniforms;
    for (const k of ['uHurt', 'uAim', 'uBlur', 'uSlow', 'uLow', 'uBars']) u[k].value = 0;
    (u.uSuper.value as THREE.Vector4).w = 0;
    (u.uFlash.value as THREE.Vector4).w = 0;
    (u.uVortex.value as THREE.Vector4).w = 0;
    for (const w of u.uWaves.value as THREE.Vector4[]) w.w = 0;
    const keep = [this.focusDist, this.focusRange, this.focusAmt] as const;
    const ground = this.ground;
    this.setFocus(focus.dist, focus.range, focus.amount);
    this.ground = 0;
    this.mLight.uniforms.uOutside.value = 0;
    camera.updateMatrixWorld();
    lightField.collect(camera, true);
    this.renderView(scene, camera, look, lightField.count);
    this.mLight.uniforms.uOutside.value = 0.75;
    this.ground = ground;
    this.setFocus(...keep);
  }

  /** Shader eines Menüraums vorab übersetzen – so, wie sie in der Bildkette gebraucht werden. */
  compileRoom(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.setRenderTarget(this.rtScene);
    void this.renderer.compileAsync(scene, camera);
    this.renderer.setRenderTarget(null);
  }

  /** Vollständige Bildkette für eine beliebige Szene (auch Menüräume). */
  renderView(scene: THREE.Scene, camera: THREE.PerspectiveCamera, look: Look, lights = 0): void {
    const r = this.renderer;
    const p = this.profile;
    const { w, h } = this;
    camera.updateMatrixWorld();
    r.setRenderTarget(this.rtScene);
    r.render(scene, camera);

    const autoClear = r.autoClear;
    r.autoClear = false;
    const pm = camera.projectionMatrix.elements;
    this.uTan.value.set(1 / pm[0], 1 / pm[5], pm[8], pm[9]);
    this.uNF.value.set(camera.near, camera.far);
    this.uCamWorld.value.copy(camera.matrixWorld);
    this.uViewMat.value.copy(camera.matrixWorldInverse);
    this.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);

    // ---- Verdeckung, kleine Lichter, Dunst
    const l = this.mLight.uniforms;
    const sun = this.sunOf(scene);
    const shadow = sun?.castShadow && r.shadowMap.enabled ? sun.shadow : null;
    const depthMap = shadow?.map?.depthTexture ?? null;
    l.uHasShadow.value = depthMap ? 1 : 0;
    l.tShadow.value = depthMap;
    if (shadow) (l.uShadowMat.value as THREE.Matrix4).copy(shadow.matrix);
    (l.uSunDir.value as THREE.Vector3).copy(look.sunDir);
    (l.uShaft.value as THREE.Vector3).set(look.shaft.r, look.shaft.g, look.shaft.b).multiplyScalar(look.shaftPower);
    l.uShaftFall.value = look.shaftFall;
    l.uHaze.value = look.haze;
    l.uGround.value = this.ground;
    l.uLights.value = lights;
    (l.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
    this.draw(this.mLight, this.rtLight);
    const b = this.mBlur.uniforms;
    b.tLight.value = this.rtLight.textures[0];
    b.tFog.value = this.rtLight.textures[1];
    (b.uStep.value as THREE.Vector2).set(1.35 / this.rtLight.width, 0);
    this.draw(this.mBlur, this.rtLightB);
    b.tLight.value = this.rtLightB.textures[0];
    b.tFog.value = this.rtLightB.textures[1];
    (b.uStep.value as THREE.Vector2).set(0, 1.35 / this.rtLight.height);
    this.draw(this.mBlur, this.rtLight);

    // ---- Spiegelungen
    const wet = p.ssrSteps > 0 ? look.wet : undefined;
    if (wet) {
      if (this.reflectKey !== wet) {
        this.reflectKey = wet;
        this.mReflect?.dispose();
        this.mReflect = pass(
          reflectFragment(wet),
          {
            tDepth: this.uDepth,
            uTan: this.uTan,
            uNF: this.uNF,
            tScene: val(null),
            uCamWorld: this.uCamWorld,
            uViewMat: this.uViewMat,
            uCamPos: this.uCamPos,
            uTime: this.uTime,
            uWetBase: val(0.1),
            ...look.wetUniforms,
          },
          { SSR_STEPS: p.ssrSteps },
        );
      }
      const m = this.mReflect!.uniforms;
      m.tScene.value = this.rtScene.texture;
      m.uWetBase.value = look.wetBase ?? 0.1;
      this.draw(this.mReflect!, this.rtReflect);
    }

    // ---- Zusammensetzen
    const c = this.mComp.uniforms;
    c.tScene.value = this.rtScene.texture;
    c.tLight.value = this.rtLight.textures[0];
    c.tFog.value = this.rtLight.textures[1];
    c.tReflect.value = this.rtReflect.texture;
    c.uUseReflect.value = wet ? 1 : 0;
    (c.uHalf.value as THREE.Vector2).set(this.rtLight.width, this.rtLight.height);
    (c.uAoTint.value as THREE.Color).copy(look.aoTint);
    c.uAoPower.value = p.aoTaps ? look.aoPower : 0;
    this.draw(this.mComp, this.rtComp);

    // ---- Bloom
    const f = this.mFinal.uniforms;
    if (p.bloom) {
      let src: THREE.Texture = this.rtComp.texture;
      let sw = w;
      let sh = h;
      const d = this.mDown.uniforms;
      for (let i = 0; i < this.down.length; i++) {
        d.tSrc.value = src;
        d.uFirst.value = i === 0 ? 1 : 0;
        (d.uTexel.value as THREE.Vector2).set(1 / sw, 1 / sh);
        this.draw(this.mDown, this.down[i]);
        src = this.down[i].texture;
        sw = this.down[i].width;
        sh = this.down[i].height;
      }
      const q = this.mUp.uniforms;
      for (let i = this.up.length - 1; i >= 0; i--) {
        const from = i === this.up.length - 1 ? this.down[i + 1] : this.up[i + 1];
        q.tSrc.value = from.texture;
        q.tBase.value = this.down[i].texture;
        q.uMix.value = 0.78;
        (q.uTexel.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
        this.draw(this.mUp, this.up[i]);
      }
    }
    f.tBloom.value = p.bloom ? this.up[0].texture : this.black;
    f.uBloom.value = p.bloom ? 0.3 * look.bloom : 0;

    // ---- Strahlenkranz
    let rays = 0;
    if (p.rays && look.raysPower > 0) {
      const v = this.tmp.copy(look.sunDir).multiplyScalar(1000).add(this.uCamPos.value).applyMatrix4(camera.matrixWorldInverse);
      if (v.z < -1) {
        const sx = v.x / (-v.z * this.uTan.value.x) - pm[8];
        const sy = v.y / (-v.z * this.uTan.value.y) - pm[9];
        const off = Math.max(Math.abs(sx), Math.abs(sy));
        rays = 1 - THREE.MathUtils.smoothstep(off, 1.05, 1.7);
        this.uSunUv.value.set(sx * 0.5 + 0.5, sy * 0.5 + 0.5);
      }
    }
    if (rays > 0.01) {
      const m = this.mRays.uniforms;
      m.uPassNo.value = 0;
      m.tSrc.value = this.black;
      this.draw(this.mRays, this.rtRays);
      m.uPassNo.value = 1;
      m.tSrc.value = this.rtRays.texture;
      this.draw(this.mRays, this.rtRaysB);
      m.tSrc.value = this.rtRaysB.texture;
      this.draw(this.mRays, this.rtRays);
    }
    f.tRays.value = rays > 0.01 ? this.rtRays.texture : this.black;
    (f.uRays.value as THREE.Vector3).set(look.rays.r, look.rays.g, look.rays.b).multiplyScalar(rays * look.raysPower * 0.42);
    f.uFlare.value = rays > 0.9 ? look.raysPower : 0;

    // ---- Tiefenschärfe
    const dof = p.dof && this.focusAmt > 0.01;
    if (dof) {
      const m = this.mDof.uniforms;
      m.tSrc.value = this.rtComp.texture;
      m.uFocus.value = this.focusDist;
      m.uRange.value = this.focusRange;
      this.draw(this.mDof, this.rtDof);
    }
    f.tDof.value = dof ? this.rtDof.texture : this.black;
    f.uDof.value = dof ? this.focusAmt : 0;

    f.tSrc.value = this.rtComp.texture;
    // je gröber gerechnet wird, desto mehr schärfen
    f.uSharp.value = p.sharpen + (1 - this.scale) * 0.35;
    f.uExposure.value = look.exposure;
    f.uLift.value = look.lift;
    f.uGain.value = look.gain;
    f.uSat.value = look.saturation;
    f.uContrast.value = look.contrast;
    this.draw(this.mFinal, null);
    r.autoClear = autoClear;
  }

  /** Strudel und Druckwellen in Bildschirmkoordinaten umrechnen */
  private updateScreenEffects(dt: number): void {
    const u = this.mFinal.uniforms;
    const vx = u.uVortex.value as THREE.Vector4;
    vx.w = 0;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    if (this.vortexPos && this.vortexStrength > 0.001) {
      this.tmp.copy(this.vortexPos).project(this.camera);
      if (this.tmp.z < 1) {
        const dist = Math.max(2, this.camera.position.distanceTo(this.vortexPos));
        vx.set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5, Math.min(0.9, (this.vortexSize * 1.2) / (2 * dist * tanHalf)), this.vortexStrength);
      }
    }
    const uw = u.uWaves.value as THREE.Vector4[];
    for (let i = this.waves.length - 1; i >= 0; i--) {
      this.waves[i].t += dt;
      if (this.waves[i].t >= this.waves[i].dur) this.waves.splice(i, 1);
    }
    for (let i = 0; i < WAVES; i++) {
      const w = this.waves[i];
      if (!w) {
        uw[i].w = 0;
        continue;
      }
      const dist = this.camera.position.distanceTo(w.pos);
      this.tmp.copy(w.pos).project(this.camera);
      if (this.tmp.z > 1) {
        uw[i].w = 0;
        continue;
      }
      const k = w.t / w.dur;
      const radius = (w.size * 1.6) / (2 * Math.max(2, dist) * tanHalf);
      uw[i].set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5, radius * (1 - Math.pow(1 - k, 2.4)), w.strength * (1 - k));
    }
  }
}
