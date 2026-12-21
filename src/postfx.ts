import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const WAVES = 4;

/**
 * Finaler Look: Vignette, Farbkorrektur, Filmkorn und die Bild-Effekte fürs
 * Kampfgefühl – Druckwellen-Verzerrung, Radialunschärfe, Lichtblitz,
 * Zeitlupen-Tönung und Treffer-Aberration.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uHurt: { value: 0 },
    uAim: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uWaves: { value: Array.from({ length: WAVES }, () => new THREE.Vector4()) },
    uBlur: { value: 0 },
    uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
    uSlow: { value: 0 },
    uLow: { value: 0 },
    uSuper: { value: new THREE.Vector4(1, 1, 1, 0) },
    uVortex: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uHurt;
    uniform float uAim;
    uniform vec2 uRes;
    uniform vec4 uWaves[${WAVES}];
    uniform float uBlur;
    uniform vec4 uFlash;
    uniform float uSlow;
    uniform float uLow;
    uniform vec4 uSuper;
    uniform vec4 uVortex;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      float aspect = uRes.x / uRes.y;
      vec2 uv = vUv;

      // Strudel (Superattacke "Leerenstrudel"): Bild wird verdreht und nach innen gesogen
      if (uVortex.w > 0.001) {
        vec2 vd = (uv - uVortex.xy) * vec2(aspect, 1.0);
        float vr = length(vd);
        if (vr < uVortex.z) {
          float vk = 1.0 - vr / uVortex.z;
          float ang = uVortex.w * vk * vk * 3.4;
          float sn = sin(ang);
          float cs = cos(ang);
          vd = vec2(vd.x * cs - vd.y * sn, vd.x * sn + vd.y * cs);
          vd *= 1.0 - uVortex.w * vk * vk * 0.38;
          uv = uVortex.xy + vd / vec2(aspect, 1.0);
        }
      }
      float ringLight = 0.0;

      // Druckwellen: Ring verschiebt das Bild nach außen
      for (int i = 0; i < ${WAVES}; i++) {
        vec4 w = uWaves[i];
        if (w.w <= 0.001) continue;
        vec2 d = (vUv - w.xy) * vec2(aspect, 1.0);
        float dist = length(d);
        float width = 0.028 + w.z * 0.16;
        float x = (dist - w.z) / width;
        if (abs(x) < 1.0) {
          float k = cos(x * 1.5708);
          uv -= (d / max(dist, 0.001)) * k * k * w.w * 0.035 / vec2(aspect, 1.0);
          ringLight += k * k * w.w * 0.07;
        }
      }

      vec2 c = uv - 0.5;
      float r2 = dot(c, c);

      // chromatische Aberration zum Rand hin (stärker bei Treffern und Wucht)
      float ca = (0.0018 + uHurt * 0.012 + uBlur * 0.006) * r2 * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;

      // Radialunschärfe bei Zoom-Stößen (Mitte bleibt scharf)
      if (uBlur > 0.01) {
        float amt = uBlur * 0.07 * smoothstep(0.04, 0.3, r2);
        vec3 sum = col;
        for (int i = 1; i <= 6; i++) {
          sum += texture2D(tDiffuse, uv - c * amt * (float(i) / 6.0)).rgb;
        }
        col = sum / 7.0;
      }
      col += ringLight;

      // sanfte Farbkorrektur: etwas mehr Sättigung, kühle Schatten, warme Lichter
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 1.12);
      col += vec3(-0.008, 0.002, 0.014) * (1.0 - smoothstep(0.0, 0.45, l));
      col += vec3(0.022, 0.008, -0.014) * smoothstep(0.5, 1.0, l);
      col = (col - 0.5) * 1.05 + 0.505;

      // Zeitlupe: Welt kühlt ab, grelle Effekte behalten ihre Farbe
      if (uSlow > 0.001) {
        float keep = smoothstep(0.55, 0.95, max(col.r, max(col.g, col.b)));
        vec3 cold = vec3(l) * vec3(0.78, 0.94, 1.18);
        col = mix(col, cold, uSlow * 0.62 * (1.0 - keep));
      }
      // wenig Leben: Farben verblassen
      col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), uLow * 0.4);

      // Superattacke: Welt sinkt ins Dunkel ihrer Farbe, grelle Effekte bleiben stehen
      if (uSuper.w > 0.001) {
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float keep = smoothstep(0.5, 0.92, max(col.r, max(col.g, col.b)));
        vec3 dark = mix(vec3(lum) * 0.42, uSuper.rgb * lum * 0.95, 0.5);
        col = mix(col, dark, uSuper.w * (1.0 - keep));
      }

      // Vignette (beim Zielen und in Zeitlupe etwas stärker)
      float vig = smoothstep(0.85, 0.18 - uAim * 0.05 - uSlow * 0.08, length(c * vec2(1.0, 0.85)));
      col *= mix(0.74 - uAim * 0.1 - uSlow * 0.16, 1.0, vig);

      // roter Rand bei Treffern
      col = mix(col, vec3(0.55, 0.02, 0.02), uHurt * smoothstep(0.12, 0.6, r2 * 2.2) * 0.55);

      // Lichtblitz
      col = 1.0 - (1.0 - clamp(col, 0.0, 1.0)) * (1.0 - uFlash.rgb * uFlash.a);

      // Filmkorn
      float g = hash(vUv * uRes + fract(uTime * 7.13) * 100.0) - 0.5;
      col += g * 0.018;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

interface Wave {
  pos: THREE.Vector3;
  t: number;
  dur: number;
  strength: number;
  size: number;
}

export class PostFX {
  readonly composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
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

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = renderer.getPixelRatio();
    const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));

    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.36, 0.34, 1.05);
    this.guardBloom();
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.onResize();
  }

  /**
   * Sicherheitsnetz: Ein einziges ungültiges Pixel (NaN/Inf) im HDR-Bild wird von
   * den Unschärfestufen des Blooms zu einem großen schwarzen Rechteck aufgeblasen.
   */
  private guardBloom(): void {
    const m = this.bloom.materialHighPassFilter;
    const read = 'vec4 texel = texture2D( tDiffuse, vUv );';
    if (!m.fragmentShader.includes(read)) throw new Error('Bloom-Shader hat sich geändert: NaN-Schutz greift nicht');
    // NaN < x ist immer falsch, deshalb in dieser Richtung prüfen
    m.fragmentShader = m.fragmentShader.replace(
      read,
      `${read}
			texel.rgb = dot( texel.rgb, vec3( 1.0 ) ) < 1.0e5 ? max( texel.rgb, vec3( 0.0 ) ) : vec3( 0.0 );
\t\t\t// gestapelte Effekte nicht zu weißen Flächen aufblühen lassen
\t\t\ttexel.rgb *= min( 1.0, 2.2 / max( 1.0e-4, max( texel.r, max( texel.g, texel.b ) ) ) );`,
    );
    m.needsUpdate = true;
  }

  onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    (this.grade.uniforms.uRes.value as THREE.Vector2).set(w, h);
  }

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

  setBloom(enabled: boolean): void {
    this.bloom.enabled = enabled;
  }

  get bloomEnabled(): boolean {
    return this.bloom.enabled;
  }

  clearEffects(): void {
    this.waves.length = 0;
    this.blurAmt = this.flashAmt = this.hurt = 0;
  }

  render(dt: number, aim: number, slow = 0, hpFrac = 1): void {
    this.hurt = Math.max(0, this.hurt - dt * 2.4);
    this.blurAmt = Math.max(0, this.blurAmt - dt * (1.2 + this.blurAmt * 4));
    this.flashAmt = Math.max(0, this.flashAmt - dt * (0.6 + this.flashAmt * 6));
    const u = this.grade.uniforms;
    u.uTime.value += dt;
    u.uHurt.value = this.hurt;
    u.uAim.value = aim;
    u.uBlur.value = this.blurAmt;
    u.uSlow.value = slow;
    u.uLow.value = hpFrac > 0 && hpFrac < 0.35 ? (0.35 - hpFrac) / 0.35 : 0;
    (u.uSuper.value as THREE.Vector4).set(this.superColor.r, this.superColor.g, this.superColor.b, this.superAmt);
    const vx = u.uVortex.value as THREE.Vector4;
    vx.w = 0;
    if (this.vortexPos && this.vortexStrength > 0.001) {
      this.tmp.copy(this.vortexPos).project(this.camera);
      if (this.tmp.z < 1) {
        const dist = Math.max(2, this.camera.position.distanceTo(this.vortexPos));
        const tanH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
        vx.set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5, Math.min(0.9, (this.vortexSize * 1.2) / (2 * dist * tanH)), this.vortexStrength);
      }
    }
    const f = u.uFlash.value as THREE.Vector4;
    f.set(this.flashColor.r, this.flashColor.g, this.flashColor.b, this.flashAmt);

    // Druckwellen in Bildschirmkoordinaten umrechnen
    const uw = u.uWaves.value as THREE.Vector4[];
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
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

    this.composer.render(dt);
  }
}
