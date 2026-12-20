import * as THREE from 'three';

/** Himmel, Feuer und Banner – die Kulisse der Arena. */

export interface Sky {
  mesh: THREE.Mesh;
  time: { value: number };
}

/** Blaue Stunde: tiefer Zenit, warmes Band zur Sonne, Polarlicht und Mondsichel gegenüber. */
export function makeSky(sunDir: THREE.Vector3, horizonCool: THREE.Color, horizonWarm: THREE.Color): Sky {
  const time = { value: 0 };
  const c = (hex: number) => new THREE.Color(hex);
  const moonDir = new THREE.Vector3(-0.62, 0.3, 0.72).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: time,
      topColor: { value: c(0x050b24) },
      midColor: { value: c(0x1d3a74) },
      horizonCool: { value: horizonCool.clone() },
      horizonWarm: { value: horizonWarm.clone() },
      sunColor: { value: c(0xffdcae) },
      sunDir: { value: sunDir.clone() },
      moonDir: { value: moonDir },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime;
      uniform vec3 topColor, midColor, horizonCool, horizonWarm, sunColor, sunDir, moonDir;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float s = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          s += a * noise(p);
          p = p * 2.07 + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return s;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float sd = max(dot(d, sunDir), 0.0);
        vec2 flatD = d.xz / max(length(d.xz), 0.001);
        float toSun = max(dot(flatD, normalize(sunDir.xz)), 0.0);

        // Grundverlauf
        vec3 horizon = mix(horizonCool, horizonWarm, pow(sd, 7.0) * 0.72);
        vec3 col = mix(horizon, midColor, smoothstep(0.0, 0.26, h));
        col = mix(col, topColor, smoothstep(0.2, 0.8, h));
        // warmes Band über den Bergen, zur Sonne hin
        float band = exp(-abs(h - 0.11) * 13.0) * pow(toSun, 2.0);
        col = mix(col, vec3(1.0, 0.46, 0.3), band * 0.75);
        col += horizonWarm * pow(sd, 5.0) * 0.4 * (1.0 - smoothstep(0.0, 0.55, h));

        // Sterne
        if (h > 0.12) {
          vec2 sp = d.xz / (h + 0.25) * 190.0;
          vec2 cell = floor(sp);
          float star = hash(cell);
          float tw = 0.65 + 0.35 * sin(uTime * (1.0 + star * 3.0) + star * 40.0);
          float dd = length(fract(sp) - 0.5);
          col += vec3(0.8, 0.88, 1.0) * step(0.975, star) * smoothstep(0.2, 0.0, dd) * smoothstep(0.12, 0.45, h) * tw * (1.0 - sd) * 1.3;
        }

        // Polarlicht gegenüber der Sonne
        if (h > 0.02) {
          float away = 1.0 - smoothstep(0.0, 0.75, toSun);
          float n = fbm(flatD * 2.3 + vec2(uTime * 0.012, 0.0));
          float y0 = 0.1 + n * 0.3;
          float dy = h - y0;
          float curtain = smoothstep(-0.035, 0.0, dy) * exp(-max(dy, 0.0) * 8.0);
          float rays = 0.35 + 0.65 * fbm(flatD * 26.0 + vec2(uTime * 0.09, h * 1.5));
          vec3 aur = mix(vec3(0.16, 0.95, 0.68), vec3(0.52, 0.34, 1.0), smoothstep(0.0, 0.17, dy));
          col += aur * curtain * rays * away * smoothstep(0.02, 0.1, h) * 0.75;
        }

        // Schichtwolken mit angestrahlter Unterkante
        if (h > 0.0) {
          vec2 cuv = d.xz / (h + 0.11) * vec2(1.1, 1.5) + vec2(uTime * 0.005, uTime * 0.002);
          float n = fbm(cuv);
          float cover = smoothstep(0.5, 0.72, n);
          float under = smoothstep(0.5, 0.72, fbm(cuv * 1.04 + vec2(0.0, 0.05)));
          float edge = clamp(cover - under * 0.85, 0.0, 1.0);
          float fade = smoothstep(0.015, 0.11, h) * (1.0 - smoothstep(0.34, 0.7, h));
          vec3 body = mix(vec3(0.07, 0.1, 0.24), vec3(0.36, 0.2, 0.34), pow(toSun, 3.0));
          vec3 lit = mix(vec3(0.3, 0.42, 0.72), vec3(1.25, 0.6, 0.36), pow(toSun, 2.0));
          col = mix(col, body, cover * fade * 0.85);
          col += lit * edge * fade * 0.65;
        }

        // Sonne
        col += sunColor * smoothstep(0.99925, 0.99955, sd) * 2.4;
        col += sunColor * pow(sd, 420.0) * 0.9;
        col += sunColor * pow(sd, 30.0) * 0.16;

        // Mondsichel mit Hof
        float md = dot(d, moonDir);
        if (md > 0.9) {
          float disc = smoothstep(0.99935, 0.99945, md);
          vec3 off = normalize(moonDir + vec3(0.019, 0.012, 0.0));
          float shade = smoothstep(0.99935, 0.99948, dot(d, off));
          col += vec3(0.82, 0.9, 1.0) * disc * (1.0 - shade * 0.93) * 2.2;
          col += vec3(0.35, 0.5, 0.95) * pow(max(md, 0.0), 500.0) * 0.45;
        }

        col = mix(horizon, col, smoothstep(-0.04, 0.02, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, time };
}

/** Züngelnde Flamme als Fläche, die sich immer zur Kamera dreht. */
export function makeFlame(width: number, height: number, seed: number, time: { value: number }): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height);
  geo.translate(0, height * 0.42, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uSeed: { value: seed } },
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
      uniform float uSeed;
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
        gl_FragColor = vec4(col * a * 1.9, 1.0);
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
