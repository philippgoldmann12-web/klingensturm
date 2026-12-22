import { MAX_FIELD_LIGHTS } from './lightField';

/** GLSL der Bildkette. Alles läuft als bildschirmfüllendes Dreieck (GLSL ES 3.0). */

export const FS_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Lage im Raum aus der Bildtiefe zurückrechnen */
const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec4 uTan; // halbe Bildweite (Tangens), Versatz der Bildmitte
uniform vec2 uNF;
float linZ(float d) { return (uNF.x * uNF.y) / (uNF.y - d * (uNF.y - uNF.x)); }
float rawDepth(vec2 uv) { return textureLod(tDepth, uv, 0.0).r; }
vec3 atUv(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0 + uTan.zw) * uTan.xy * z, -z); }
vec3 viewPos(vec2 uv) { return atUv(uv, linZ(rawDepth(uv))); }
vec2 toUv(vec3 v) { return (v.xy / (-v.z * uTan.xy) - uTan.zw) * 0.5 + 0.5; }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

export const NOISE = /* glsl */ `
float pHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(pHash(i), pHash(i + vec2(1.0, 0.0)), u.x), mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

/**
 * Halbe Auflösung, zwei Ziele: (Licht kleiner Quellen, Umgebungsverdeckung) und
 * (Streulicht im Dunst, Tiefe fürs kantentreue Hochrechnen).
 */
export const LIGHT_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oLight;
layout(location = 1) out vec4 oFog;
in vec2 vUv;
${DEPTH}
uniform vec2 uTexel;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uAspect;
uniform float uGround;
uniform vec3 uSunDir;
uniform vec3 uShaft;
uniform float uShaftFall;
uniform float uHaze;
uniform float uOutside; // Licht außerhalb der Schattenkarte
uniform mat4 uShadowMat;
uniform highp sampler2DShadow tShadow;
uniform sampler2D tNoise;
uniform float uHasShadow;
uniform int uLights;
uniform vec4 uLightPos[${MAX_FIELD_LIGHTS}];
uniform vec3 uLightCol[${MAX_FIELD_LIGHTS}];

void main() {
  float raw = rawDepth(vUv);
  float z = linZ(raw);
  vec3 P = atUv(vUv, z);
  bool sky = raw > 0.99999;
  float ao = 1.0;
  vec3 light = vec3(0.0);
  float noise = ign(gl_FragCoord.xy);
  vec3 N = vec3(0.0, 0.0, 1.0);

  if (!sky && z < 120.0) {
    // Normale aus der Tiefe: je Achse die flachere Seite, damit Kanten sauber bleiben
    vec3 r = viewPos(vUv + vec2(uTexel.x, 0.0)) - P;
    vec3 l = P - viewPos(vUv - vec2(uTexel.x, 0.0));
    vec3 u = viewPos(vUv + vec2(0.0, uTexel.y)) - P;
    vec3 d = P - viewPos(vUv - vec2(0.0, uTexel.y));
    vec3 dx = abs(r.z) < abs(l.z) ? r : l;
    vec3 dy = abs(u.z) < abs(d.z) ? u : d;
    N = normalize(cross(dx, dy));

    #if AO_TAPS > 0
    {
      const float R = 1.25;
      float rad = min(R / (z * 2.0 * uTan.y), 0.16);
      float sum = 0.0;
      float phi = noise * 6.2831853;
      for (int i = 0; i < AO_TAPS; i++) {
        float a = (float(i) + 0.5) / float(AO_TAPS);
        float ang = float(i) * 2.399963 + phi;
        vec2 o = vec2(cos(ang), sin(ang)) * rad * (a * a * 0.85 + 0.06) * vec2(1.0 / uAspect, 1.0);
        vec3 v = viewPos(vUv + o) - P;
        float vv = dot(v, v);
        float f = max(1.0 - vv / (R * R), 0.0);
        sum += f * f * max((dot(v, N) - 0.012 - z * 0.0009) / (sqrt(vv) + 0.02), 0.0);
      }
      ao = clamp(1.0 - sum * 3.1 / float(AO_TAPS), 0.0, 1.0);
      ao = mix(ao, 1.0, smoothstep(70.0, 118.0, z));
    }
    #endif

    #ifdef CONTACT
    {
      // kurzer Marsch zur Sonne: Füße, Grashalme und Steine sitzen satt auf dem Boden
      vec3 sv = normalize((transpose(mat3(uCamWorld)) * uSunDir));
      float len = min(0.55, z * 0.05);
      float hit = 0.0;
      if (dot(sv, N) > 0.0 && z < 45.0) {
        for (int i = 0; i < 8; i++) {
          float t = (float(i) + 0.25 + noise * 0.75) / 8.0;
          vec3 q = P + N * 0.02 + sv * len * t;
          vec2 quv = toUv(q);
          float dz = -q.z - linZ(rawDepth(quv));
          if (dz > 0.015 + z * 0.0015 && dz < 0.4) { hit = 1.0 - t * 0.6; break; }
        }
      }
      ao *= 1.0 - hit * 0.38 * (1.0 - smoothstep(25.0, 45.0, z));
    }
    #endif
  }

  vec3 rdv = normalize(P);
  vec3 rd = mat3(uCamWorld) * rdv;
  float dist = sky ? 300.0 : length(P);
  vec3 Pw = uCamPos + rd * dist;
  vec3 Nw = mat3(uCamWorld) * N;
  vec3 fog = vec3(0.0);

  // ---- kleine Lichter: Fläche beleuchten und Dunst zum Glühen bringen
  for (int i = 0; i < uLights; i++) {
    vec3 L = uLightPos[i].xyz;
    float rad = uLightPos[i].w;
    vec3 col = uLightCol[i];
    if (!sky) {
      vec3 v = L - Pw;
      float d2 = dot(v, v);
      if (d2 < rad * rad) {
        float w = d2 / (rad * rad);
        w = 1.0 - w * w;
        float wrap = max((dot(Nw, v) / sqrt(d2 + 0.0001) + 0.35) / 1.35, 0.0);
        light += col * (w * w * wrap / (d2 * 0.22 + 1.0));
      }
    }
    #ifdef HAZE
    // Streuung entlang des Sehstrahls, geschlossen gelöst
    vec3 q = uCamPos - L;
    float b = dot(rd, q);
    float c2 = max(dot(q, q) - b * b, 0.0);
    if (c2 < rad * rad) {
      float s = 1.0 / sqrt(c2 + 0.12);
      float seg = atan((dist + b) * s) - atan(b * s);
      float w = 1.0 - c2 / (rad * rad);
      fog += col * (max(seg, 0.0) * s * w * w * uHaze);
    }
    #endif
  }

  // ---- Sonnenstrahlen: durch die Schattenkarte marschieren
  #if VOL_STEPS > 0
  if (uHasShadow > 0.5) {
    float end = min(dist, 62.0);
    float st = end / float(VOL_STEPS);
    float t = st * noise;
    float sum = 0.0;
    for (int i = 0; i < VOL_STEPS; i++) {
      vec3 p = uCamPos + rd * t;
      vec4 sc = uShadowMat * vec4(p, 1.0);
      vec3 s = sc.xyz / sc.w;
      vec2 e = abs(s.xy - 0.5);
      float inside = 1.0 - smoothstep(0.42, 0.5, max(e.x, e.y));
      float lit = inside > 0.0 ? mix(uOutside, texture(tShadow, vec3(s.xy, s.z - 0.0012)), inside) : uOutside;
      float dens = exp(-max(p.y - uGround, 0.0) * uShaftFall);
      dens *= 0.55 + 0.9 * textureLod(tNoise, p.xz * 0.012 + vec2(uTime * 0.006, p.y * 0.02 - uTime * 0.004), 2.0).b;
      sum += lit * dens;
      t += st;
    }
    float mu = max(dot(rd, uSunDir), 0.0);
    // vorwärts gerichtete Streuung plus schwacher Grundanteil
    float phase = 0.045 + 0.15 * pow(mu, 3.0) + 0.6 * pow(mu, 14.0);
    fog += uShaft * (sum * st * phase * 0.02);
  }
  #endif

  oLight = vec4(light, ao);
  oFog = vec4(fog, min(z, 6.0e4));
}
`;

/** Kantentreue Unschärfe über beide halb aufgelösten Ziele */
export const BLUR_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oLight;
layout(location = 1) out vec4 oFog;
in vec2 vUv;
uniform sampler2D tLight;
uniform sampler2D tFog;
uniform vec2 uStep;
void main() {
  vec4 l0 = texture(tLight, vUv);
  vec4 f0 = texture(tFog, vUv);
  float z = f0.a;
  float k = 1.0 / (z * 0.03 + 0.04);
  vec4 ls = l0;
  vec3 fs = f0.rgb;
  float lw = 1.0;
  float fw = 1.0;
  for (int i = 1; i <= 3; i++) {
    float g = i == 1 ? 0.86 : (i == 2 ? 0.55 : 0.28);
    for (int s = -1; s <= 1; s += 2) {
      vec2 uv = vUv + uStep * float(i * s);
      vec4 l = texture(tLight, uv);
      vec4 f = texture(tFog, uv);
      float w = g * exp(-abs(f.a - z) * k);
      ls += l * w;
      lw += w;
      // Dunst darf etwas weicher über Kanten laufen
      float w2 = g * max(w / g, 0.12);
      fs += f.rgb * w2;
      fw += w2;
    }
  }
  oLight = ls / lw;
  oFog = vec4(fs / fw, z);
}
`;

/** Spiegelungen auf nassen Flächen, Eis und Wasser */
export const reflectFragment = (wet: string): string => /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
${DEPTH}
${NOISE}
uniform sampler2D tScene;
uniform mat4 uCamWorld;
uniform mat4 uViewMat;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uWetBase;
${wet}
void main() {
  oCol = vec4(0.0);
  float raw = rawDepth(vUv);
  if (raw > 0.99999) return;
  float z = linZ(raw);
  if (z > 110.0) return;
  vec3 P = atUv(vUv, z);
  vec3 Pw = uCamPos + mat3(uCamWorld) * P;
  vec3 n = vec3(0.0, 1.0, 0.0);
  float mask = wetMask(Pw, n);
  if (mask < 0.01) return;
  vec3 rdw = normalize(Pw - uCamPos);
  float fres = uWetBase + (1.0 - uWetBase) * pow(1.0 - clamp(dot(-rdw, vec3(0.0, 1.0, 0.0)), 0.0, 1.0), 4.0);
  vec3 rw = reflect(rdw, n);
  rw.y = max(rw.y, 0.02);
  vec3 rv = normalize(mat3(uViewMat) * rw);

  // im Raum marschieren, Schrittweite wächst mit der Entfernung
  float t = 0.12 + z * 0.012;
  float step0 = 0.16 + z * 0.018;
  t += step0 * ign(gl_FragCoord.xy);
  vec3 q = P;
  bool hit = false;
  vec2 uv = vUv;
  for (int i = 0; i < SSR_STEPS; i++) {
    q = P + rv * t;
    if (q.z > -0.15) break;
    uv = toUv(q);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sz = linZ(rawDepth(uv));
    float dz = -q.z - sz;
    if (dz > 0.0 && dz < step0 * 1.8 + 0.25) {
      // Treffer verfeinern
      float a = t - step0;
      float b = t;
      for (int k = 0; k < 5; k++) {
        float m = (a + b) * 0.5;
        vec3 qm = P + rv * m;
        vec2 um = toUv(qm);
        if (-qm.z - linZ(rawDepth(um)) > 0.0) { b = m; uv = um; } else a = m;
      }
      hit = true;
      break;
    }
    step0 *= 1.13;
    t += step0;
  }
  if (!hit) {
    // Himmel: Punkt in Blickrichtung der Spiegelung
    if (rv.z > -0.02) return;
    uv = toUv(rv * 800.0);
    if (rawDepth(uv) < 0.9999 && uv.y > 0.0 && uv.y < 1.0) {
      // da steht etwas davor: eine Reihe höher suchen
      uv.y = min(uv.y + 0.08, 0.98);
    }
  }
  vec2 e = smoothstep(vec2(0.0), vec2(0.09, 0.07), uv) * (1.0 - smoothstep(vec2(0.91, 0.9), vec2(1.0), uv));
  float w = e.x * e.y * mask * fres * (1.0 - smoothstep(70.0, 110.0, z));
  vec3 c = textureLod(tScene, clamp(uv, 0.001, 0.999), 0.0).rgb;
  c = min(c, vec3(6.0));
  if (!(dot(c, vec3(1.0)) < 1.0e4)) c = vec3(0.0);
  oCol = vec4(c * w, w);
}
`;

/** Alles zusammensetzen, volle Auflösung, noch HDR */
export const COMPOSITE_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
${DEPTH}
uniform sampler2D tScene;
uniform sampler2D tLight;
uniform sampler2D tFog;
uniform sampler2D tReflect;
uniform vec2 uHalf;
uniform vec3 uAoTint;
uniform float uAoPower;
uniform float uUseReflect;
void main() {
  vec3 c = texture(tScene, vUv).rgb;
  // ein einziges ungültiges Pixel würde vom Bloom zu einem schwarzen Rechteck aufgeblasen
  c = dot(c, vec3(1.0)) < 1.0e5 ? max(c, vec3(0.0)) : vec3(0.0);
  #ifdef LIGHTING
  float raw = rawDepth(vUv);
  float z = linZ(raw);
  // vier halb aufgelöste Nachbarn, gewichtet nach Tiefe: keine Säume an Kanten
  vec2 hp = vUv * uHalf - 0.5;
  vec2 base = floor(hp);
  vec2 f = hp - base;
  vec4 light = vec4(0.0);
  vec3 fog = vec3(0.0);
  vec4 refl = vec4(0.0);
  float ws = 0.0;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 uv = (base + o + 0.5) / uHalf;
      vec4 fg = textureLod(tFog, uv, 0.0);
      float bl = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y);
      float w = (bl + 0.02) / (abs(fg.a - z) / (z * 0.04 + 0.05) + 0.06);
      light += textureLod(tLight, uv, 0.0) * w;
      fog += fg.rgb * w;
      ws += w;
    }
  }
  light /= ws;
  fog /= ws;
  if (raw < 0.99999) {
    float peak = max(c.r, max(c.g, c.b));
    float ao = mix(1.0, light.a, uAoPower * (1.0 - smoothstep(0.7, 1.8, peak)));
    c *= mix(uAoTint, vec3(1.0), ao);
    if (uUseReflect > 0.5) {
      // ein halb aufgelöster Pixel Unschärfe: glättet die Trefferkanten
      vec2 q = 0.9 / uHalf;
      vec4 r = texture(tReflect, vUv) * 0.32
        + (texture(tReflect, vUv + vec2(q.x, q.y * 0.4)) + texture(tReflect, vUv - vec2(q.x, q.y * 0.4))
        + texture(tReflect, vUv + vec2(-q.x * 0.4, q.y)) + texture(tReflect, vUv - vec2(-q.x * 0.4, q.y))) * 0.17;
      // leuchtende Runen und Effekte auf dem Boden bleiben sichtbar
      float keep = smoothstep(0.55, 1.4, peak);
      c = c * (1.0 - r.a * (1.0 - keep)) + r.rgb;
    }
    // Eigenfarbe grob aus dem Bild geschätzt; viele Lichter auf einmal sättigen weich
    float lm = max(light.r, max(light.g, light.b));
    // viele Lichter auf einem Fleck sättigen, statt den Boden weiß zu brennen
    c += light.rgb / max(lm, 1e-4) * 1.6 * (1.0 - exp(-lm * 0.62)) * (c / (c + 0.4) + 0.012);
  }
  c += fog;
  #endif
  oCol = vec4(c, 1.0);
}
`;

/** Bloom: 13 Proben abwärts */
export const DOWN_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uFirst;
vec3 s(vec2 o) {
  vec3 c = textureLod(tSrc, vUv + o * uTexel, 0.0).rgb;
  if (uFirst > 0.5) {
    c = min(c, vec3(24.0));
    float m = max(c.r, max(c.g, c.b));
    // weiche Schwelle, gestapelte Effekte blühen nicht zu weißen Flächen auf
    float soft = clamp(m - 0.72, 0.0, 0.7);
    float k = max(m - 1.02, soft * soft * 0.55) / max(m, 1.0e-4);
    c *= k;
    c *= min(1.0, 2.6 / max(max(c.r, max(c.g, c.b)), 1.0e-4));
  }
  return c;
}
float kw(vec3 c) { return 1.0 / (1.0 + max(c.r, max(c.g, c.b))); }
void main() {
  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));
  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0)), f = s(vec2(2.0, 0.0));
  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));
  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));
  vec3 g0 = (j + k + l + m) * 0.25;
  vec3 g1 = (a + b + d + e) * 0.25;
  vec3 g2 = (b + c + e + f) * 0.25;
  vec3 g3 = (d + e + g + h) * 0.25;
  vec3 g4 = (e + f + h + i) * 0.25;
  if (uFirst > 0.5) {
    // einzelne grelle Pixel dämpfen, sonst flimmert es
    float w0 = kw(g0) * 0.5, w1 = kw(g1) * 0.125, w2 = kw(g2) * 0.125, w3 = kw(g3) * 0.125, w4 = kw(g4) * 0.125;
    oCol = vec4((g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
  } else {
    oCol = vec4(g0 * 0.5 + (g1 + g2 + g3 + g4) * 0.125, 1.0);
  }
}
`;

/** Bloom: aufwärts mit Zeltfilter */
export const UP_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform vec2 uTexel;
uniform float uMix;
void main() {
  vec3 c = texture(tSrc, vUv).rgb * 4.0;
  c += (texture(tSrc, vUv + vec2(uTexel.x, 0.0)).rgb + texture(tSrc, vUv - vec2(uTexel.x, 0.0)).rgb
      + texture(tSrc, vUv + vec2(0.0, uTexel.y)).rgb + texture(tSrc, vUv - vec2(0.0, uTexel.y)).rgb) * 2.0;
  c += texture(tSrc, vUv + uTexel).rgb + texture(tSrc, vUv - uTexel).rgb
     + texture(tSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture(tSrc, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
  oCol = vec4(texture(tBase, vUv).rgb + c / 16.0 * uMix, 1.0);
}
`;

/** Strahlenkranz: Himmel ausschneiden und zur Sonne hin verwischen */
export const RAYS_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
${DEPTH}
uniform sampler2D tSrc;
uniform vec2 uSunUv;
uniform float uAspect;
uniform float uPassNo;
void main() {
  vec2 dir = uSunUv - vUv;
  float sum = 0.0;
  float ws = 0.0;
  float j = ign(gl_FragCoord.xy);
  for (int i = 0; i < 10; i++) {
    float t = (float(i) + j) / 10.0;
    float w = 1.0 - t * 0.75;
    vec2 uv = vUv + dir * t * (uPassNo < 0.5 ? 0.86 : 0.2);
    float v;
    if (uPassNo < 0.5) {
      vec2 d = (uv - uSunUv) * vec2(uAspect, 1.0);
      float halo = exp(-dot(d, d) * 9.0) + 0.35 * exp(-dot(d, d) * 2.0);
      bool inside = uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0;
      v = (inside && rawDepth(uv) < 0.99999) ? 0.0 : halo;
    } else {
      v = texture(tSrc, uv).r;
    }
    sum += v * w;
    ws += w;
  }
  oCol = vec4(sum / ws);
}
`;

/** Tiefenschärfe: Scheibenfilter in halber Auflösung */
export const DOF_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
${DEPTH}
uniform sampler2D tSrc;
uniform float uFocus;
uniform float uRange;
uniform float uAspect;
uniform float uMaxR;
float coc(vec2 uv) {
  float z = linZ(rawDepth(uv));
  return clamp((abs(z - uFocus) - uRange) / (uRange * 1.6 + z * 0.35), 0.0, 1.0);
}
void main() {
  float c0 = coc(vUv);
  vec3 sum = texture(tSrc, vUv).rgb;
  float ws = 1.0;
  float phi = ign(gl_FragCoord.xy) * 6.2831853;
  for (int i = 0; i < 28; i++) {
    float r = sqrt((float(i) + 0.5) / 28.0);
    float a = float(i) * 2.399963 + phi * 0.18;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uMaxR * vec2(1.0 / uAspect, 1.0) * max(c0, 0.2);
    float cs = coc(uv);
    vec3 c = min(texture(tSrc, uv).rgb, vec3(8.0));
    // scharfe Dinge im Vordergrund nicht in den Hintergrund schmieren; helle Punkte werden zu Scheiben
    float w = smoothstep(r * c0 - 0.25, r * c0 + 0.05, cs + 0.02) * (1.0 + max(c.r, max(c.g, c.b)) * 0.55);
    sum += c * w;
    ws += w;
  }
  oCol = vec4(sum / ws, c0);
}
`;

export const FINAL_WAVES = 4;

/** Letzter Durchgang: Verzerrungen, Tonwertkurve, Farbstimmung, Korn */
export const FINAL_FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 oCol;
in vec2 vUv;
uniform sampler2D tSrc;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform sampler2D tDof;
uniform vec2 uTexel;
uniform float uBloom;
uniform vec3 uRays;
uniform vec2 uSunUv;
uniform float uFlare;
uniform float uDof;
uniform float uSharp;
uniform float uExposure;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uSat;
uniform float uContrast;
uniform float uTime;
uniform float uHurt;
uniform float uAim;
uniform vec2 uRes;
uniform vec4 uWaves[${FINAL_WAVES}];
uniform float uBlur;
uniform vec4 uFlash;
uniform float uSlow;
uniform float uLow;
uniform vec4 uSuper;
uniform vec4 uVortex;
uniform float uBars;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec3 src(vec2 uv) { return textureLod(tSrc, uv, 0.0).rgb; }
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color) {
  const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  return clamp(O * RRTAndODTFit(I * (color * uExposure / 0.6)), 0.0, 1.0);
}
vec3 srgb(vec3 c) { return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }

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
  for (int i = 0; i < ${FINAL_WAVES}; i++) {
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
  float ca = (0.0012 + uHurt * 0.012 + uBlur * 0.006) * r2 * 4.0;
  vec3 col = src(uv);
  if (ca > 0.0006) {
    col.r = src(uv + c * ca).r;
    col.b = src(uv - c * ca).b;
  }

  // Nachschärfen, begrenzt auf die Spanne der Nachbarn (keine Halos)
  if (uSharp > 0.0) {
    vec3 n = src(uv + vec2(0.0, uTexel.y)), s = src(uv - vec2(0.0, uTexel.y));
    vec3 e = src(uv + vec2(uTexel.x, 0.0)), w = src(uv - vec2(uTexel.x, 0.0));
    vec3 lo = min(min(n, s), min(e, w));
    vec3 hi = max(max(n, s), max(e, w));
    vec3 sh = col + (col * 4.0 - n - s - e - w) * uSharp;
    col = clamp(sh, min(lo, col), max(hi, col));
  }

  // Radialunschärfe bei Zoom-Stößen (Mitte bleibt scharf)
  if (uBlur > 0.01) {
    float amt = uBlur * 0.07 * smoothstep(0.04, 0.3, r2);
    vec3 sum = col;
    for (int i = 1; i <= 6; i++) sum += src(uv - c * amt * (float(i) / 6.0));
    col = sum / 7.0;
  }

  if (uDof > 0.001) {
    vec4 d = texture(tDof, uv);
    col = mix(col, d.rgb, smoothstep(0.02, 0.35, d.a) * uDof);
  }

  col += texture(tBloom, uv).rgb * uBloom;
  col += uRays * texture(tRays, uv).r;

  // Linsenreflexe der Sonne: ein paar blasse Kreise gegenüber der Lichtquelle
  if (uFlare > 0.001) {
    vec2 axis = 0.5 - uSunUv;
    vec3 fl = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      vec2 g = uSunUv + axis * (0.62 + fi * 0.46);
      float rr = length((vUv - g) * vec2(aspect, 1.0));
      float size = 0.028 + fract(fi * 0.618) * 0.075;
      float disc = smoothstep(size, size * 0.82, rr) * (0.35 + 0.65 * smoothstep(size * 0.4, size, rr));
      fl += disc * mix(vec3(1.0, 0.55, 0.3), vec3(0.35, 0.75, 1.0), fract(fi * 0.37));
    }
    col += fl * uFlare * uRays * 0.05;
  }
  col += ringLight;

  col = srgb(aces(max(col, vec3(0.0))));

  // Farbkorrektur: etwas mehr Sättigung, kühle Schatten, warme Lichter
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col += (vec3(-0.008, 0.002, 0.014) + uLift) * (1.0 - smoothstep(0.0, 0.45, l));
  col += vec3(0.022, 0.008, -0.014) * smoothstep(0.5, 1.0, l);
  col *= uGain;
  col = (col - 0.5) * uContrast + 0.505;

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
  col *= mix(0.72 - uAim * 0.1 - uSlow * 0.16, 1.0, vig);

  // roter Rand bei Treffern
  col = mix(col, vec3(0.55, 0.02, 0.02), uHurt * smoothstep(0.12, 0.6, r2 * 2.2) * 0.55);

  // Lichtblitz
  col = 1.0 - (1.0 - clamp(col, 0.0, 1.0)) * (1.0 - uFlash.rgb * uFlash.a);

  // Filmkorn, zugleich gegen Farbstufen im Himmel
  float g = hash(vUv * uRes + fract(uTime * 7.13) * 100.0) - 0.5;
  col += g * 0.016;

  // Kinobalken
  float bar = uBars * 0.115;
  col *= step(bar, vUv.y) * step(vUv.y, 1.0 - bar);

  oCol = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
