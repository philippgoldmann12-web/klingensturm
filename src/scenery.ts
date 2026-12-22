import * as THREE from 'three';

/** Feuer und Banner – die Kulisse der Arena. */

/** Züngelnde Flamme als Fläche, die sich immer zur Kamera dreht. */
export function makeFlame(width: number, height: number, seed: number, time: { value: number }, power = 1): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height);
  geo.translate(0, height * 0.42, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uSeed: { value: seed }, uPower: { value: power * 1.9 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 center = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 toCam = cameraPosition - center;
        vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x));
        vec3 wp = center + right * position.x + vec3(0.0, position.y, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uSeed, uPower;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        float y = vUv.y;
        float n = noise(vec2(vUv.x * 4.0 + uSeed, y * 3.0 - uTime * 3.6)) * 0.65
                + noise(vec2(vUv.x * 9.0 - uSeed, y * 7.0 - uTime * 6.5)) * 0.35;
        float x = (vUv.x - 0.5) * 2.0 + (n - 0.5) * 0.9 * y;
        float body = 1.0 - abs(x) / max(0.04, 0.72 * (1.0 - y * y) * smoothstep(0.0, 0.2, y + 0.04));
        float a = smoothstep(0.0, 0.45, body + (n - 0.55) * 1.3 * y) * smoothstep(0.0, 0.08, y);
        vec3 col = mix(vec3(1.0, 0.24, 0.03), vec3(1.0, 0.62, 0.14), smoothstep(0.1, 0.6, body - y * 0.4));
        col = mix(col, vec3(1.0, 0.94, 0.7), smoothstep(0.55, 0.95, body - y * 0.9));
        gl_FragColor = vec4(col * a * uPower, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

function bannerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 320;
  const g = c.getContext('2d')!;
  // Tuch mit gezacktem Saum
  g.beginPath();
  g.moveTo(6, 0);
  g.lineTo(122, 0);
  g.lineTo(122, 312);
  g.lineTo(64, 270);
  g.lineTo(6, 312);
  g.closePath();
  const grad = g.createLinearGradient(0, 0, 0, 320);
  grad.addColorStop(0, '#2c4aa0');
  grad.addColorStop(1, '#162352');
  g.fillStyle = grad;
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = '#d0a34e';
  g.stroke();
  // Falten
  for (const [x, a] of [
    [34, 0.22],
    [70, 0.12],
    [100, 0.25],
  ]) {
    g.fillStyle = `rgba(0,0,0,${a})`;
    g.fillRect(x, 4, 9, 280);
  }
  // Wappen: Schwert im Ring
  g.translate(64, 122);
  g.strokeStyle = g.fillStyle = '#eec268';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(0, 0, 34, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(0, -56);
  g.lineTo(7, -44);
  g.lineTo(5, 20);
  g.lineTo(-5, 20);
  g.lineTo(-7, -44);
  g.closePath();
  g.fill();
  g.fillRect(-22, 18, 44, 8);
  g.fillRect(-4, 24, 8, 26);
  g.beginPath();
  g.arc(0, 54, 7, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Wehende Wappenbanner. Ein Material für alle – die Phase kommt aus der Weltposition. */
export function makeBannerFactory(time: { value: number }): (width: number, height: number) => THREE.Mesh {
  const tex = bannerTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    side: THREE.DoubleSide,
    alphaTest: 0.5,
    roughness: 0.8,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: 0.16,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          float hang = 1.0 - uv.y;
          vec3 base = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float ph = base.x * 0.7 + base.z * 0.4;
          transformed.z += sin(uTime * 2.1 - hang * 4.0 + ph) * 0.16 * hang
                         + sin(uTime * 3.7 + uv.x * 5.0 + ph) * 0.04 * hang;
          transformed.x += sin(uTime * 1.3 + ph) * 0.07 * hang * hang;
        }`,
      );
  };
  return (width, height) => {
    const geo = new THREE.PlaneGeometry(width, height, 6, 14);
    geo.translate(0, -height / 2, 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    return mesh;
  };
}
