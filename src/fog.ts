import * as THREE from 'three';

/**
 * Höhennebel mit Sonnen-Streulicht statt des Standardnebels von three.js:
 * Täler sind dunstiger, der Blick zur Sonne glüht.
 *
 * Die Werte sind schlichte Objekte statt THREE.Vector3 – solche Uniforms teilt
 * three.js beim Anlegen der Materialien, statt sie zu kopieren. So kann sich
 * die Tageszeit ändern, ohne dass ein Material neu übersetzt wird.
 */
const sun = { x: 0, y: 1, z: 0 };
const tint = { x: 1, y: 1, z: 1 };
/** x = Dichte am Boden, y = Abnahme mit der Höhe, z = Stärke des Sonnenscheins */
const shape = { x: 0.016, y: 0.085, z: 0.6 };

THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif
`;

THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorldPos = cameraPosition + transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif
`;

THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform vec3 uFogSun;
  uniform vec3 uFogTint;
  uniform vec3 uFogShape;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;

THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  vec3 fogRay = vFogWorldPos - cameraPosition;
  float fogDist = max( length( fogRay ), 1e-3 );
  vec3 fogDir = fogRay / fogDist;
  #ifdef FOG_EXP2
    // Distanznebel
    float fogD = fogDensity * fogDist;
    // analytischer Höhennebel (dichter in Bodennähe)
    float ry = fogDir.y;
    ry = abs( ry ) < 1e-3 ? ( ry < 0.0 ? -1e-3 : 1e-3 ) : ry;
    float fogH = ( uFogShape.x / uFogShape.y ) * exp( - ( cameraPosition.y + 2.0 ) * uFogShape.y )
               * ( 1.0 - exp( - fogDist * ry * uFogShape.y ) ) / ry;
    float fogFactor = 1.0 - exp( - ( fogD * fogD + max( fogH, 0.0 ) ) );
    float fogGlow = pow( max( dot( fogDir, uFogSun ), 0.0 ), 7.0 );
  #else
    // Menüräume: schlichter Abstandsnebel ohne Sonne
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    float fogGlow = 0.0;
  #endif
  vec3 fogCol = mix( fogColor, uFogTint, fogGlow * uFogShape.z );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, clamp( fogFactor, 0.0, 1.0 ) );
#endif
`;

const extra: Record<string, THREE.IUniform> = { uFogSun: { value: sun }, uFogTint: { value: tint }, uFogShape: { value: shape } };
Object.assign(THREE.UniformsLib.fog, extra);
for (const lib of Object.values(THREE.ShaderLib)) {
  if (lib.uniforms.fogColor) for (const k in extra) lib.uniforms[k] = { value: extra[k].value };
}

/** Sonnenrichtung und Streulichtfarbe des Nebels setzen – jederzeit möglich. */
export function setFog(dir: THREE.Vector3, color: THREE.Color, ground = 0.016, falloff = 0.085, glow = 0.6): void {
  const l = dir.length() || 1;
  sun.x = dir.x / l;
  sun.y = dir.y / l;
  sun.z = dir.z / l;
  tint.x = color.r;
  tint.y = color.g;
  tint.z = color.b;
  shape.x = ground;
  shape.y = falloff;
  shape.z = glow;
}
