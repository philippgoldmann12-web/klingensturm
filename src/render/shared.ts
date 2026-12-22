import * as THREE from 'three';

/** Höhe des gerechneten Bildes in Pixeln – Punktwolken rechnen damit ihre Größe aus. */
export const pointHeight = { value: 1080 };

/** Gemeinsame Uhr für Wind in Laub und Gras */
export const windTime = { value: 0 };

/** Richtung zu Sonne oder Mond und Farbe des Gegenlichts in Laub und Gras */
export const sunDirection = { value: new THREE.Vector3(0.55, 0.3, -0.78).normalize() };
export const sunTint = { value: new THREE.Color(1, 1, 1) };
/** Körpermitte des Helden (w = 1: Effekte davor durchscheinend halten) */
export const heroPoint = { value: new THREE.Vector4(0, -999, 0, 0) };
/** Nässe: 0 = trocken, 1 = es schüttet */
export const wetness = { value: 0 };

/** Spiegelwelt für Metall, Eis und Nässe: vom Himmel der aktuellen Welt aufgenommen. */
let envMap: THREE.Texture | null = null;
let envTarget: THREE.WebGLCubeRenderTarget | null = null;
let pmrem: THREE.PMREMGenerator | null = null;
let eye: THREE.CubeCamera | null = null;
const waiting: { mat: THREE.MeshStandardMaterial; k: number }[] = [];

/** Material spiegelt den Himmel. Nur wo es sich lohnt – kostet pro Pixel. */
export function reflective<T extends THREE.MeshStandardMaterial>(mat: T, intensity = 1): T {
  if (envMap) {
    mat.envMap = envMap;
    mat.envMapIntensity = intensity;
  } else waiting.push({ mat, k: intensity });
  return mat;
}

/**
 * Das Gegenlicht (zweites Richtungslicht) formt nur Kanten. Auf blankem Eis gäbe es
 * einen Glanzfleck ohne sichtbare Quelle – hier wird genau dieser Glanz abgezogen.
 */
export const NO_RIM_GLOSS = /* glsl */ `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 1
{
  ReflectedLight rimPart = ReflectedLight(vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));
  IncidentLight rimLight;
  getDirectionalLightInfo(directionalLights[1], rimLight);
  RE_Direct(rimLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, rimPart);
  reflectedLight.directSpecular = max(reflectedLight.directSpecular - rimPart.directSpecular, vec3(0.0));
}
#endif`;

const room = new THREE.Scene();
// Boden als dunkle Schale darunter, sonst spiegelt Metall von unten Himmel
const floor = new THREE.Mesh(new THREE.CircleGeometry(900, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
floor.position.y = -60;
room.add(floor);
let pending = -1;

/** Eine der sechs Seiten des Himmelswürfels zeichnen */
function skyFace(renderer: THREE.WebGLRenderer, sky: THREE.Object3D, face: number): void {
  eye ??= new THREE.CubeCamera(0.1, 2000, new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }));
  if (eye.coordinateSystem !== renderer.coordinateSystem) {
    eye.coordinateSystem = renderer.coordinateSystem;
    eye.updateCoordinateSystem();
  }
  const parent = sky.parent;
  const { x, y, z } = sky.position;
  const target = renderer.getRenderTarget();
  sky.position.set(0, 0, 0);
  room.add(sky);
  renderer.setRenderTarget(eye.renderTarget, face);
  renderer.clear();
  renderer.render(room, eye.children[face] as THREE.PerspectiveCamera);
  renderer.setRenderTarget(target);
  sky.position.set(x, y, z);
  parent?.add(sky);
}

/** Neue Stimmung am Himmel: die Spiegelwelt zieht in den nächsten Bildern nach (`stepSky`), ohne dass eins davon hängt. */
export function recaptureSky(ground: THREE.Color): void {
  floor.material.color.copy(ground);
  if (pending < 0) pending = 0;
}

export function stepSky(renderer: THREE.WebGLRenderer, sky: THREE.Object3D): void {
  if (pending < 0) return;
  if (pending < 6) skyFace(renderer, sky, pending++);
  else {
    blurSky(renderer);
    pending = -1;
  }
}

/** Himmel sofort ganz aufnehmen (Weltaufbau). */
export function captureSky(renderer: THREE.WebGLRenderer, sky: THREE.Object3D, ground: THREE.Color): void {
  floor.material.color.copy(ground);
  for (let i = 0; i < 6; i++) skyFace(renderer, sky, i);
  blurSky(renderer);
}

/** Würfel in Rauheitsstufen weichzeichnen; das erste Mal bekommen ihn alle angemeldeten Materialien, danach ändert sich nur der Inhalt der Textur. */
function blurSky(renderer: THREE.WebGLRenderer): void {
  pmrem ??= new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromCubemap(eye!.renderTarget.texture as THREE.CubeTexture, envTarget);
  if (envTarget) return;
  envTarget = rt;
  envMap = rt.texture;
  for (const w of waiting) {
    w.mat.envMap = envMap;
    w.mat.envMapIntensity = w.k;
    w.mat.needsUpdate = true;
  }
  waiting.length = 0;
}
