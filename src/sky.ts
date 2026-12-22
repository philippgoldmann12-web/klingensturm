import * as THREE from 'three';

/** Alles, was sich am Himmel mit der Tageszeit ändert. */
export interface SkyState {
  top: THREE.Color;
  mid: THREE.Color;
  /** Horizont abgewandt / zur Sonne hin */
  cool: THREE.Color;
  warm: THREE.Color;
  /** glühendes Band über den Bergen (Länge = Stärke) */
  band: THREE.Color;
  /** Sonnen- oder Mondscheibe */
  disc: THREE.Color;
  /** 0 = Sonne, 1 = Mond */
  moon: number;
  stars: number;
  aurora: number;
  /** Bewölkung 0..1 */
  cover: number;
  cloudDark: THREE.Color;
  cloudLit: THREE.Color;
}

export interface Sky {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  set(s: SkyState, sun: THREE.Vector3): void;
}

/**
 * Wandelbarer Himmel der Heide: Verlauf, Sterne, Milchstraße, Polarlicht,
 * beleuchtete Wolken, Sonne oder Mond und Blitze hinter den Bergen.
 */
export function makeSky(): Sky {
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    topColor: { value: new THREE.Color() },
    midColor: { value: new THREE.Color() },
    horizonCool: { value: new THREE.Color() },
    horizonWarm: { value: new THREE.Color() },
    bandColor: { value: new THREE.Color() },
    discColor: { value: new THREE.Color() },
    cloudDark: { value: new THREE.Color() },
    cloudLit: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoon: { value: 0 },
    uStars: { value: 1 },
    uAurora: { value: 0 },
    uCover: { value: 0.4 },
    /** Blitz: Richtung (Winkel), Helligkeit, Form, Einschlag sichtbar */
    uBolt: { value: new THREE.Vector4() },
    uBow: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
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
      uniform float uTime, uMoon, uStars, uAurora, uCover, uBow;
      uniform vec4 uBolt;
      uniform vec3 topColor, midColor, horizonCool, horizonWarm, bandColor, discColor, sunDir, cloudDark, cloudLit;

      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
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
          p = mat2(1.62, 1.22, -1.22, 1.62) * p + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return s;
      }
      float fbm3(vec2 p) {
        float s = 0.0;
        float a = 0.55;
        for (int i = 0; i < 3; i++) {
          s += a * noise(p);
          p = mat2(1.62, 1.22, -1.22, 1.62) * p + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return s;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float sd = max(dot(d, sunDir), 0.0);
        vec2 flatD = d.xz / max(length(d.xz), 0.001);
        vec2 sunFlat = normalize(sunDir.xz + 1.0e-4);
        float toSun = max(dot(flatD, sunFlat), 0.0);

        // Grundverlauf
        vec3 horizon = mix(horizonCool, horizonWarm, pow(sd, 7.0) * 0.72);
        vec3 col = mix(horizon, midColor, smoothstep(0.0, 0.26, h));
        col = mix(col, topColor, smoothstep(0.2, 0.8, h));
        float bandK = exp(-abs(h - 0.1) * 12.0) * pow(toSun, 2.0);
        col = mix(col, bandColor, bandK * 0.78);
        col += horizonWarm * pow(sd, 5.0) * 0.36 * (1.0 - smoothstep(0.0, 0.55, h));

        float cirrus = 0.0;
        float cover = 0.0;
        float litK = 0.0;
        float fade = smoothstep(0.012, 0.1, h) * mix(1.0 - smoothstep(0.36, 0.8, h), 1.0, smoothstep(0.6, 0.95, uCover));
        if (h > 0.0) {
          vec2 cuv = d.xz / (h + 0.13) * vec2(1.05, 1.35) + vec2(uTime * 0.006, uTime * 0.0025);
          vec2 warp = vec2(noise(cuv * 1.3 + 4.0), noise(cuv * 1.3 + 9.0)) - 0.5;
          float n = fbm(cuv + warp * 0.55);
          float lo = mix(0.66, 0.2, uCover);
          cover = smoothstep(lo, lo + 0.2, n);
          // Licht von der Seite der Sonne: dort dünner = angestrahlt
          float n2 = fbm3(cuv + warp * 0.55 + sunFlat * 0.16);
          litK = clamp((n - n2) * 3.4 + 0.42, 0.0, 1.0);
          litK = mix(litK, 1.0 - cover * 0.6, 0.35);
          vec2 ciuv = d.xz / (h + 0.3) * vec2(0.8, 3.6) + vec2(uTime * 0.003, 0.0);
          cirrus = smoothstep(0.5, 0.85, fbm3(ciuv + warp * 0.8)) * smoothstep(0.05, 0.3, h) * (1.0 - uCover);
        }
        float open = 1.0 - cover * fade;

        // Sterne und Milchstraße
        if (uStars > 0.01 && h > 0.05) {
          vec2 sp = d.xz / (h + 0.32) * 170.0;
          vec2 cell = floor(sp);
          float star = hash(cell);
          vec2 at = fract(sp) - 0.5 + (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.6;
          float tw = 0.6 + 0.4 * sin(uTime * (1.0 + star * 3.0) + star * 40.0);
          float big = step(0.993, star);
          float s = step(0.965, star) * smoothstep(0.17 + big * 0.12, 0.0, length(at)) * tw * (1.0 + big * 2.2);
          vec3 hue = mix(vec3(1.0, 0.84, 0.7), vec3(0.72, 0.84, 1.0), fract(star * 91.0));
          vec3 axis = normalize(vec3(0.42, 0.55, 0.72));
          float way = exp(-pow(dot(d, axis) * 3.4, 2.0));
          float dust = fbm(d.xz / (h + 0.6) * 5.0 + 3.0);
          vec3 milk = mix(vec3(0.16, 0.2, 0.42), vec3(0.5, 0.36, 0.5), smoothstep(0.4, 0.7, dust)) * way * smoothstep(0.28, 0.72, dust) * 0.55;
          col += (hue * s * (1.0 + way * 0.8) * 1.6 + milk) * uStars * smoothstep(0.06, 0.32, h) * (1.0 - sd * sd) * open;
        }

        // Polarlicht gegenüber der Sonne
        if (uAurora > 0.01 && h > 0.02) {
          float away = 1.0 - smoothstep(0.0, 0.8, toSun);
          float n = fbm3(flatD * 2.3 + vec2(uTime * 0.012, 0.0));
          float dy = h - (0.1 + n * 0.3);
          float curtain = smoothstep(-0.035, 0.0, dy) * exp(-max(dy, 0.0) * 7.0);
          float rays = 0.35 + 0.65 * fbm3(flatD * 26.0 + vec2(uTime * 0.09, h * 1.5));
          vec3 aur = mix(vec3(0.16, 0.95, 0.68), vec3(0.52, 0.34, 1.0), smoothstep(0.0, 0.17, dy));
          col += aur * curtain * rays * away * smoothstep(0.02, 0.1, h) * uAurora * open;
        }

        // Scheibe
        float R = mix(0.0274, 0.052, uMoon);
        vec3 rx = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
        vec3 ry = cross(sunDir, rx);
        vec2 q = vec2(dot(d, rx), dot(d, ry)) / R;
        float ql = length(q);
        if (dot(d, sunDir) > 0.0) {
          float disc = 1.0 - smoothstep(0.96, 1.0, ql);
          float maria = 1.0;
          if (uMoon > 0.5 && ql < 1.0) {
            float m = fbm(q * 1.7 + 12.0);
            float cr = noise(q * 7.0 + 3.0);
            maria = mix(0.5, 1.12, smoothstep(0.32, 0.62, m)) * (0.86 + cr * 0.24) * sqrt(max(1.0 - ql * ql * 0.75, 0.0));
          }
          col = mix(col, discColor * mix(3.0, 1.35 * maria, uMoon), disc);
          col += discColor * (pow(sd, 420.0) * mix(0.9, 0.12, uMoon) + pow(sd, mix(30.0, 70.0, uMoon)) * mix(0.16, 0.2, uMoon)) * (1.0 - disc * uMoon);
        }

        // Schleierwolken, dann Haufenwolken davor
        vec3 lit = mix(cloudDark, cloudLit, mix(0.35, 1.0, pow(toSun, 1.5)));
        col = mix(col, lit * 1.05 + col * 0.25, cirrus * 0.42);
        vec3 cloud = mix(cloudDark, lit, litK);
        // Silberrand rund um Sonne und Mond
        cloud += discColor * pow(sd, 26.0) * (1.0 - cover * 0.75) * 0.9;
        // Blitz leuchtet die Wolken von innen aus
        if (uBolt.y > 0.004) {
          vec2 bd = vec2(sin(uBolt.x), cos(uBolt.x));
          float near = max(dot(flatD, bd), 0.0);
          cloud += vec3(0.62, 0.7, 1.0) * uBolt.y * (0.12 + pow(near, 6.0) * 1.6) * (0.4 + litK);
          if (uBolt.w > 0.5 && h > 0.0 && h < 0.42) {
            float x = asin(clamp(bd.x * flatD.y - bd.y * flatD.x, -1.0, 1.0));
            float path = (noise(vec2(h * 26.0, uBolt.z)) - 0.5) * 0.1 + (noise(vec2(h * 90.0, uBolt.z + 7.0)) - 0.5) * 0.03;
            float side = path + (0.3 - h) * 0.22 * step(h, 0.3) + (noise(vec2(h * 60.0, uBolt.z + 20.0)) - 0.5) * 0.05;
            float glowB = 0.0011 / (abs(x - path) + 0.0006) + 0.0004 / (abs(x - side) + 0.0006) * smoothstep(0.1, 0.3, h);
            col += vec3(0.75, 0.82, 1.0) * min(glowB, 3.2) * uBolt.y * step(0.0, near) * (1.0 - smoothstep(0.3, 0.42, h)) * smoothstep(0.2, 0.9, near);
          }
        }
        col = mix(col, cloud, cover * fade * mix(0.86, 0.97, uCover));

        // Regenbogen gegenüber der Sonne, innen heller als außen
        if (uBow > 0.01) {
          float a = acos(clamp(dot(d, -sunDir), -1.0, 1.0));
          float b1 = (a - 0.705) / 0.045;
          if (b1 > 0.0 && b1 < 1.0) {
            vec3 spec = clamp(vec3(1.6 - abs(b1 - 0.92) * 4.2, 1.35 - abs(b1 - 0.52) * 4.0, 1.5 - abs(b1 - 0.14) * 4.4), 0.0, 1.0);
            col += spec * sin(b1 * 3.1416) * 0.34 * uBow * smoothstep(-0.02, 0.08, h);
          }
          col *= 1.0 + 0.12 * uBow * (1.0 - smoothstep(0.55, 0.72, a)) ;
        }

        col = mix(horizon, col, smoothstep(-0.04, 0.02, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  const u = uniforms;
  return {
    mesh,
    uniforms,
    set(s, sun) {
      (u.topColor.value as THREE.Color).copy(s.top);
      (u.midColor.value as THREE.Color).copy(s.mid);
      (u.horizonCool.value as THREE.Color).copy(s.cool);
      (u.horizonWarm.value as THREE.Color).copy(s.warm);
      (u.bandColor.value as THREE.Color).copy(s.band);
      (u.discColor.value as THREE.Color).copy(s.disc);
      (u.cloudDark.value as THREE.Color).copy(s.cloudDark);
      (u.cloudLit.value as THREE.Color).copy(s.cloudLit);
      (u.sunDir.value as THREE.Vector3).copy(sun);
      u.uMoon.value = s.moon;
      u.uStars.value = s.stars;
      u.uAurora.value = s.aurora;
      u.uCover.value = s.cover;
    },
  };
}
