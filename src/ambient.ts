import * as THREE from 'three';
import type { TerrainField } from './grass';
import { mulberry32 } from './noise';
import { pointHeight } from './render/shared';
import { makeSoftDotTexture } from './textures';

const BOX = 56;
const COUNT = 320;

/** Schwebende Staubkörner, Pollen und Glühwürmchen rund um die Kamera. */
export class AmbientParticles {
  private uniforms: {
    uTime: { value: number };
    uCenter: { value: THREE.Vector3 };
    uField: { value: THREE.Texture };
    uFieldSize: { value: number };
    uFieldExtent: { value: number };
    uMap: { value: THREE.Texture };
    uPixel: { value: number };
    uFlies: { value: number };
  };

  constructor(scene: THREE.Scene, field: TerrainField) {
    const rng = mulberry32(5150);
    const pos = new Float32Array(COUNT * 3);
    const data = new Float32Array(COUNT * 4);
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = rng() * BOX;
      pos[i * 3 + 1] = rng();
      pos[i * 3 + 2] = rng() * BOX;
      const firefly = rng() < 0.14 ? 1 : 0;
      data[i * 4] = rng(); // Phase
      data[i * 4 + 1] = firefly;
      data[i * 4 + 2] = 0.5 + rng(); // Größe
      data[i * 4 + 3] = rng(); // Farbe
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aData', new THREE.BufferAttribute(data, 4));

    this.uniforms = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uField: { value: field.texture },
      uFieldSize: { value: field.size },
      uFieldExtent: { value: field.extent },
      uMap: { value: makeSoftDotTexture() },
      uPixel: pointHeight,
      uFlies: { value: 1 },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        uniform float uTime;
        uniform vec3 uCenter;
        uniform sampler2D uField;
        uniform float uFieldSize;
        uniform float uFieldExtent;
        uniform float uPixel;
        uniform float uFlies;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          float box = ${BOX.toFixed(1)};
          float ph = aData.x * 6.2831;
          float firefly = aData.y;
          vec2 drift = vec2(sin(uTime * 0.21 + ph) * 2.0 + uTime * 0.35, cos(uTime * 0.17 + ph * 1.3) * 2.0 + uTime * 0.12);
          vec2 rel = mod(position.xz + drift - uCenter.xz + 0.5 * box, box) - 0.5 * box;
          vec2 wxz = uCenter.xz + rel;
          vec2 uv = (wxz / uFieldExtent + 0.5) * ((uFieldSize - 1.0) / uFieldSize) + 0.5 / uFieldSize;
          float ground = texture2D(uField, uv).r;
          float h = mix(0.4 + position.y * 5.5, 0.3 + position.y * 2.4, firefly);
          h += sin(uTime * (0.6 + aData.w) + ph) * (0.25 + firefly * 0.35);
          vec3 wp = vec3(wxz.x, ground + h, wxz.y);
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mv;

          float edge = 1.0 - smoothstep(box * 0.32, box * 0.5, length(rel));
          float twinkle = firefly > 0.5
            ? smoothstep(0.2, 1.0, sin(uTime * (1.3 + aData.w * 1.5) + ph * 3.0) * 0.5 + 0.5)
            : 0.55 + 0.45 * sin(uTime * 2.0 + ph);
          vAlpha = edge * twinkle * (firefly > 0.5 ? min(uFlies, 1.4) * 0.8 : 0.3);
          // direkt an der Kamera nicht zu Kugeln aufblasen
          vAlpha *= smoothstep(3.0, 9.0, -mv.z);
          vCol = firefly > 0.5
            ? mix(vec3(0.45, 1.0, 0.8), vec3(0.75, 1.0, 0.5), aData.w) * 1.5
            : mix(vec3(0.75, 0.84, 1.0), vec3(1.0, 0.9, 0.78), aData.w) * 0.8;
          float size = aData.z * (firefly > 0.5 ? 0.09 : 0.045);
          gl_PointSize = size * uPixel * (0.85 / max(-mv.z, 0.5));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a;
          gl_FragColor = vec4(vCol * a * vAlpha, 1.0);
        }
      `,
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    scene.add(pts);
  }

  /** `flies` – wie viele Glühwürmchen unterwegs sind (0 = keine) */
  update(dt: number, center: THREE.Vector3, flies: number): void {
    this.uniforms.uFlies.value = flies;
    this.uniforms.uTime.value += dt;
    this.uniforms.uCenter.value.copy(center);
  }
}
