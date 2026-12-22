import * as THREE from 'three';

/**
 * Gemeinsames Aussehen aller Warnflächen (Bosszonen und Gegnerangriffe):
 * scharfe Leuchtlinie am Rand, dahinter ein laufender Strichkranz, innen nur
 * ein Hauch Farbe mit ziehenden Schlieren. Die Fläche füllt sich bis zum
 * Einschlag – man erkennt Gefahr und Zeitpunkt, sieht aber den Boden noch.
 */
export const WARN_GLSL = /* glsl */ `
float wnHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float wnNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wnHash(i), wnHash(i + vec2(1.0, 0.0)), f.x), mix(wnHash(i + vec2(0.0, 1.0)), wnHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// edge = Meter bis zum Rand, k = 0 Mitte .. 1 Rand, along = Meter am Rand entlang
vec4 warnLook(float edge, float k, float along, float prog, float flash, float time, vec2 at, vec3 color) {
  float px = clamp(fwidth(edge), 0.008, 0.12);
  float pulse = 0.8 + 0.2 * sin(time * (9.0 + prog * 20.0));
  float line = 1.0 - smoothstep(0.05, 0.05 + px * 1.6, abs(edge - 0.08));
  float tick = smoothstep(0.28, 0.34, fract(along * 0.62 + time * 0.55)) * (1.0 - smoothstep(0.94, 1.0, fract(along * 0.62 + time * 0.55)));
  float dash = (1.0 - smoothstep(0.022, 0.022 + px * 1.6, abs(edge - 0.34))) * tick;
  float glow = exp(-max(edge, 0.0) * 2.4);
  float wisp = wnNoise(at * 0.9 + vec2(time * 0.22, -time * 0.16)) * 0.6 + wnNoise(at * 2.3 - vec2(time * 0.3, time * 0.12)) * 0.4;
  wisp = smoothstep(0.38, 0.86, wisp);
  float filled = 1.0 - smoothstep(prog - 0.012, prog, k);
  float front = filled * smoothstep(prog - 0.13, prog, k) * step(prog, 0.999);
  float a = line * pulse + dash * 0.45 + glow * 0.2 + 0.03 + filled * (0.07 + wisp * 0.13) + front * front * 0.36;
  // Einschlag: die Fläche leuchtet kurz auf, deckt aber nie alles zu
  a = mix(a, 0.2 + glow * 0.4 + line * 0.4, clamp(flash, 0.0, 1.0));
  a = clamp(a, 0.0, 1.0);
  vec3 col = pow(color, vec3(1.45));
  col = mix(col, vec3(1.0), clamp(flash * 0.22 + line * 0.26 + front * 0.1, 0.0, 0.6));
  float body = clamp(line + dash, 0.0, 1.0);
  return vec4(col * a * mix(1.0, 1.65, body) * (1.0 - clamp(flash, 0.0, 1.0) * 0.4), a * mix(0.5, 0.75, body));
}
`;

/** Figuren setzen eine Marke im Bild … */
export function standsAbove(mat: THREE.Material): void {
  mat.stencilWrite = true;
  mat.stencilRef = 1;
  mat.stencilZPass = THREE.ReplaceStencilOp;
}

/** … und Warnflächen lassen sie frei: Gras bleibt darunter, Figuren stehen darauf. */
export function liesBelow(mat: THREE.Material): void {
  mat.depthTest = false;
  mat.stencilWrite = true;
  mat.stencilRef = 1;
  mat.stencilFunc = THREE.NotEqualStencilFunc;
}
