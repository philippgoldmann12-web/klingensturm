import * as THREE from 'three';

/**
 * Ersetzt three.js' Standard-Nebel global durch einen Höhennebel mit
 * Sonnen-Streulicht: Täler sind dunstiger, Blick Richtung Sonne glüht warm.
 * Muss aufgerufen werden, bevor irgendein Material kompiliert wird.
 */
export function installAtmosphericFog(sunDir: THREE.Vector3, sunFogColor: THREE.Color): void {
  const v3 = (v: { x: number; y: number; z: number }) => `vec3(${v.x.toFixed(4)}, ${v.y.toFixed(4)}, ${v.z.toFixed(4)})`;
  const sun = v3(sunDir.clone().normalize());
  const sunCol = v3({ x: sunFogColor.r, y: sunFogColor.g, z: sunFogColor.b });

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
    const float fogFalloff = 0.085;
    const float fogGround = 0.016;
    float ry = fogDir.y;
    ry = abs( ry ) < 1e-3 ? ( ry < 0.0 ? -1e-3 : 1e-3 ) : ry;
    float fogH = ( fogGround / fogFalloff ) * exp( - ( cameraPosition.y + 2.0 ) * fogFalloff )
               * ( 1.0 - exp( - fogDist * ry * fogFalloff ) ) / ry;
    float fogFactor = 1.0 - exp( - ( fogD * fogD + max( fogH, 0.0 ) ) );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float fogSun = pow( max( dot( fogDir, ${sun} ), 0.0 ), 7.0 );
  vec3 fogCol = mix( fogColor, ${sunCol}, fogSun * 0.6 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, clamp( fogFactor, 0.0, 1.0 ) );
#endif
`;
}
