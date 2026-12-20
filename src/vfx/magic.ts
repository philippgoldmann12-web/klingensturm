import * as THREE from 'three';

/**
 * Bausteine für die Schmiede-Effekte: Geisterklingen-Material, Runenkreis,
 * Lichtsäule, Strudelscheibe und Sichel.
 */

const premultiplied = {
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

/** Durchscheinend, an den Kanten gleißend – für Geisterwaffen und Kristalle. */
export function spectralMaterial(color: number, body = 0.62, glow = 1.7): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uBody: { value: body }, uGlow: { value: glow } },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vP;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        vP = position;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uBody;
      uniform float uGlow;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vP;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
        vec3 base = pow(uColor, vec3(1.5));
        float facet = 0.82 + 0.18 * sin(vP.y * 9.0 + vP.x * 13.0);
        vec3 col = base * (0.55 * facet + f * uGlow) + vec3(1.0) * pow(f, 3.0) * 0.8;
        float a = clamp(uBody + f * 0.6, 0.0, 1.0);
        gl_FragColor = vec4(col * a, a * 0.82);
      }
    `,
    ...premultiplied,
    depthWrite: true,
  });
}

/** Magischer Kreis (weiß auf schwarz), wird in der Farbe der Sache eingefärbt. */
export function runeTexture(): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineCap = 'round';
  g.shadowColor = '#fff';
  g.shadowBlur = 10;
  const circle = (r: number, w: number, alpha = 1) => {
    g.globalAlpha = alpha;
    g.lineWidth = w;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.stroke();
  };
  circle(240, 9);
  circle(222, 2.5, 0.7);
  circle(176, 4, 0.85);
  circle(92, 3, 0.6);
  // Runen zwischen den Ringen
  g.globalAlpha = 0.9;
  g.lineWidth = 4;
  for (let i = 0; i < 24; i++) {
    g.save();
    g.rotate((i / 24) * Math.PI * 2);
    g.translate(0, -199);
    const k = (i * 7) % 5;
    g.beginPath();
    g.moveTo(0, -13);
    g.lineTo(0, 13);
    if (k === 0) {
      g.moveTo(0, -13);
      g.lineTo(9, -3);
      g.lineTo(0, 4);
    } else if (k === 1) {
      g.moveTo(-9, -5);
      g.lineTo(9, 6);
    } else if (k === 2) {
      g.moveTo(-8, -10);
      g.lineTo(0, -2);
      g.lineTo(8, -10);
    } else if (k === 3) {
      g.moveTo(0, 0);
      g.lineTo(9, 11);
    } else {
      g.moveTo(-8, 8);
      g.lineTo(8, -8);
    }
    g.stroke();
    g.restore();
  }
  // Stern aus zwei Dreiecken
  g.globalAlpha = 0.55;
  g.lineWidth = 3.5;
  for (let t = 0; t < 2; t++) {
    g.beginPath();
    for (let i = 0; i <= 3; i++) {
      const a = (i / 3) * Math.PI * 2 + t * (Math.PI / 3) - Math.PI / 2;
      const x = Math.cos(a) * 172;
      const y = Math.sin(a) * 172;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 0.8;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.beginPath();
    g.arc(Math.cos(a) * 92, Math.sin(a) * 92, 9, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

let runeTex: THREE.CanvasTexture | null = null;
const runePlane = new THREE.PlaneGeometry(2, 2);
runePlane.rotateX(-Math.PI / 2);

/** Flacher Runenkreis mit Radius 1 (über `scale` vergrößern, über `rotation.y` drehen). */
export function runeDisc(color: number, opacity = 0.9, boost = 1.5): THREE.Mesh {
  runeTex ??= runeTexture();
  const m = new THREE.Mesh(
    runePlane,
    new THREE.MeshBasicMaterial({
      map: runeTex,
      color: new THREE.Color(color).multiplyScalar(boost),
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  m.renderOrder = 4;
  m.userData.noGhost = true;
  return m;
}

const pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true);
pillarGeo.translate(0, 0.5, 0);

/** Aufsteigende Lichtsäule (Radius 1, Höhe 1). */
export function lightPillar(color: number, strength = 0.8): THREE.Mesh {
  const m = new THREE.Mesh(
    pillarGeo,
    new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uStrength: { value: strength } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          float rise = pow(1.0 - vUv.y, 2.2);
          float rays = 0.55 + 0.45 * sin(vUv.x * 75.4 + sin(vUv.x * 31.4 + uTime) * 2.0) * sin(vUv.y * 7.0 - uTime * 5.0);
          float a = clamp(rise * rays * uStrength, 0.0, 1.0);
          gl_FragColor = vec4(pow(uColor, vec3(1.5)) * 1.5 * a, a * 0.25);
        }
      `,
      ...premultiplied,
    }),
  );
  m.renderOrder = 5;
  m.userData.noGhost = true;
  return m;
}

const vortexPlane = new THREE.PlaneGeometry(2, 2);

/** Spiralförmige Einfallscheibe eines Schwarzen Lochs (Radius 1, liegt in XY). */
export function vortexDisc(color: number): THREE.Mesh {
  const m = new THREE.Mesh(
    vortexPlane,
    new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uAlpha: { value: 1 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uAlpha;
        varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float ang = atan(vUv.y, vUv.x);
          float swirl = ang * 3.0 + log(r + 0.04) * 9.0 + uTime * 7.0;
          float arms = pow(0.5 + 0.5 * sin(swirl), 2.0);
          float grain = noise(vec2(ang * 7.0 + log(r + 0.04) * 14.0 + uTime * 6.0, r * 16.0 - uTime * 9.0));
          float disc = smoothstep(1.0, 0.45, r) * smoothstep(0.24, 0.4, r);
          float rim = smoothstep(0.09, 0.0, abs(r - 0.33));
          float a = clamp((disc * (arms * 0.85 + grain * 0.5) + rim * 1.2) * uAlpha, 0.0, 1.0);
          vec3 base = pow(uColor, vec3(1.5));
          vec3 col = mix(base * 1.5, vec3(1.0, 0.86, 1.0) * 2.0, clamp(rim + pow(arms, 3.0) * (1.0 - r) * 0.8, 0.0, 1.0));
          gl_FragColor = vec4(col * a, a * 0.75);
        }
      `,
      ...premultiplied,
    }),
  );
  m.renderOrder = 6;
  m.userData.noGhost = true;
  return m;
}

/**
 * Liegende Sichel, Öffnung nach hinten, Flugrichtung +Z.
 * uv.x = entlang des Bogens, uv.y = 0 innen … 1 Schneide.
 */
export function crescentGeometry(outer: number, thick: number, half: number): THREE.BufferGeometry {
  const N = 40;
  const verts: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= N; i++) {
    const a = THREE.MathUtils.lerp(-half, half, i / N);
    const k = Math.cos((a / half) * (Math.PI / 2));
    const r0 = outer - thick * k;
    // die Enden ziehen sich nach hinten aus
    const back = Math.pow(Math.abs(a / half), 3) * 0.45;
    verts.push(Math.sin(a) * outer, 0, Math.cos(a) * outer - outer - back, Math.sin(a) * r0, 0, Math.cos(a) * r0 - outer - back);
    uvs.push(i / N, 1, i / N, 0);
  }
  for (let i = 0; i < N; i++) {
    const a = i * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(index);
  return geo;
}

/** Blutsichel: dunkles Karmin, gleißende Schneide, zerfaserter Nachzug. */
export function crescentMaterial(color: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: Math.random() * 10 }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uAlpha;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        float ends = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float n = noise(vec2(vUv.x * 14.0 + uTime * 2.0, vUv.y * 5.0 + uTime * 8.0));
        float body = smoothstep(0.0, 0.85, vUv.y + (n - 0.5) * 0.7);
        float edge = smoothstep(0.78, 0.9, vUv.y) * (1.0 - smoothstep(0.97, 1.0, vUv.y));
        float fine = smoothstep(0.05, 0.0, abs(vUv.y - 0.62 - n * 0.12)) * 0.6;
        float a = clamp((body * (0.45 + n * 0.55) + edge + fine) * ends * uAlpha, 0.0, 1.0);
        vec3 deep = pow(uColor, vec3(2.2)) * 0.55;
        vec3 mid = pow(uColor, vec3(1.4)) * 1.5;
        vec3 col = mix(deep, mid, smoothstep(0.3, 0.8, vUv.y));
        col = mix(col, vec3(1.9, 1.25, 1.15), edge * 0.85);
        gl_FragColor = vec4(col * a, a * 0.9);
      }
    `,
    ...premultiplied,
  });
}

/**
 * Einmal je Shader ein winziges Objekt unter dem Boden: So werden die Programme
 * schon im Menü übersetzt und nicht erst beim ersten Zauber (sonst ruckelt es).
 */
export function warmupGroup(): THREE.Group {
  const g = new THREE.Group();
  const geo = crescentGeometry(1, 0.5, 1);
  const parts: THREE.Object3D[] = [
    new THREE.Mesh(new THREE.OctahedronGeometry(1), spectralMaterial(0xffffff)),
    new THREE.Mesh(geo, crescentMaterial(0xff0000)),
    runeDisc(0xffffff),
    lightPillar(0xffffff),
    vortexDisc(0xffffff),
  ];
  for (const m of parts) {
    m.frustumCulled = false;
    g.add(m);
  }
  g.position.set(0, -40, 0);
  g.scale.setScalar(0.01);
  return g;
}
