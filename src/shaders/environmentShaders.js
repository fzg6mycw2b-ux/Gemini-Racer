import * as THREE from 'three';

/**
 * Shared atmospheric & time uniform factory per track.
 */
export function createEnvironmentUniforms(config) {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(...config.sunDir).normalize() },
    uSunColor: { value: new THREE.Color(config.sunColor) },
    uHorizonColor: { value: new THREE.Color(config.horizonColor) },
    uHorizonSunColor: { value: new THREE.Color(config.horizonSunColor) },
    uZenithColor: { value: new THREE.Color(config.zenithColor) },
    uFogDensity: { value: config.fogDensity ?? 0.00145 },
    uFogHeightFalloff: { value: config.fogHeightFalloff ?? 0.018 },
    uWaterLevel: { value: config.waterLevel ?? -16.0 },
  };
}

/**
 * Patches any Standard/Physical material with seamless directional atmospheric aerial perspective
 * so distant cliffs, ocean, and buildings dissolve smoothly into the sky with zero horizon seam.
 */
export function patchAtmosphericHorizon(material, envU) {
  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uSunDir = envU.uSunDir;
    shader.uniforms.uHorizonColor = envU.uHorizonColor;
    shader.uniforms.uHorizonSunColor = envU.uHorizonSunColor;
    shader.uniforms.uFogDensity = envU.uFogDensity;
    shader.uniforms.uFogHeightFalloff = envU.uFogHeightFalloff;

    if (!shader.vertexShader.includes('vAtmoWorldPos')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vAtmoWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 atmoWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            atmoWp = instanceMatrix * atmoWp;
          #endif
          atmoWp = modelMatrix * atmoWp;
          vAtmoWorldPos = atmoWp.xyz;`
        );
    }

    if (!shader.fragmentShader.includes('vAtmoWorldPos')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vAtmoWorldPos;
          uniform vec3 uSunDir;
          uniform vec3 uHorizonColor;
          uniform vec3 uHorizonSunColor;
          uniform float uFogDensity;
          uniform float uFogHeightFalloff;`
        )
        .replace(
          '#include <fog_fragment>',
          `{
            vec3 toFrag = vAtmoWorldPos - cameraPosition;
            float dist = length(toFrag);
            vec3 viewDir = toFrag / max(dist, 0.0001);
            float heightFactor = exp(-max(vAtmoWorldPos.y + 18.0, 0.0) * uFogHeightFalloff);
            float fogAmt = 1.0 - exp(-dist * uFogDensity * (0.52 + 0.48 * heightFactor));
            fogAmt = clamp(fogAmt, 0.0, 1.0);
            float sunScatter = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 6.0);
            vec3 aerialCol = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.72);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, fogAmt);
          }`
        );
    }
  };
  material.customProgramCacheKey = () => `atmo_${material.uuid.slice(0, 8)}`;
  return material;
}

/**
 * Patches foliage canopy material with GPU wind sway (phase-varied per instance) and backlit subsurface translucency.
 */
export function patchFoliageWindAndSSS(material, envU, swayAmp = 0.24) {
  patchAtmosphericHorizon(material, envU);
  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uTime = envU.uTime;
    shader.uniforms.uSunColor = envU.uSunColor;
    shader.uniforms.uSwayAmp = { value: swayAmp };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSwayAmp;
        varying float vLeafHeight;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLeafHeight = clamp(position.y * 0.12, 0.0, 1.0);
        float instSeed = 0.0;
        #ifdef USE_INSTANCING
          instSeed = instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.23;
        #endif
        float windPhase = uTime * 1.45 + instSeed + position.x * 0.4 + position.z * 0.35;
        float sway = (sin(windPhase) * 0.65 + sin(windPhase * 2.1 + 1.3) * 0.35) * uSwayAmp * vLeafHeight * vLeafHeight;
        transformed.x += sway;
        transformed.z += sway * 0.65;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunColor;
        varying float vLeafHeight;`
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          // Subtle golden-hour backlit subsurface scattering through foliage canopies
          vec3 vDir = normalize(vAtmoWorldPos - cameraPosition);
          float backLit = pow(clamp(dot(vDir, normalize(uSunDir)), 0.0, 1.0), 3.0);
          vec3 sss = diffuseColor.rgb * uSunColor * (0.28 + 0.55 * backLit) * (0.35 + 0.65 * vLeafHeight);
          gl_FragColor.rgb += sss * 0.32;
        }
        #include <dithering_fragment>`
      );
  };
  material.customProgramCacheKey = () => `foliage_sss_${swayAmp}`;
  return material;
}

/**
 * Multi-scale anti-tiled Mediterranean coastal terrain blending scrub/meadow, steep limestone cliffs, and coastal sand.
 */
export function createCoastalTerrainMaterial({ grassSet, cliffSet, sandSet }, envU) {
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.55,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassDiff = { value: grassSet.map };
    shader.uniforms.uGrassNor = { value: grassSet.normalMap };
    shader.uniforms.uCliffDiff = { value: cliffSet.map };
    shader.uniforms.uCliffNor = { value: cliffSet.normalMap };
    shader.uniforms.uSandDiff = { value: sandSet.map };
    shader.uniforms.uSunDir = envU.uSunDir;
    shader.uniforms.uHorizonColor = envU.uHorizonColor;
    shader.uniforms.uHorizonSunColor = envU.uHorizonSunColor;
    shader.uniforms.uFogDensity = envU.uFogDensity;
    shader.uniforms.uFogHeightFalloff = envU.uFogHeightFalloff;
    shader.uniforms.uWaterLevel = envU.uWaterLevel;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNorm;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNorm;
        uniform sampler2D uGrassDiff;
        uniform sampler2D uGrassNor;
        uniform sampler2D uCliffDiff;
        uniform sampler2D uCliffNor;
        uniform sampler2D uSandDiff;
        uniform vec3 uSunDir;
        uniform vec3 uHorizonColor;
        uniform vec3 uHorizonSunColor;
        uniform float uFogDensity;
        uniform float uFogHeightFalloff;
        uniform float uWaterLevel;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        // Dual-scale rotated lookup eliminates visible repetition across wide hillsides
        vec3 sampleAntiTile(sampler2D tex, vec2 uv) {
          vec3 a = texture2D(tex, uv).rgb;
          vec2 uv2 = mat2(0.80, -0.60, 0.60, 0.80) * (uv * 0.31) + vec2(1.7, 3.1);
          vec3 b = texture2D(tex, uv2).rgb;
          float m = vnoise(uv * 0.14);
          return mix(a, b, smoothstep(0.25, 0.75, m) * 0.58);
        }
        vec3 sampleTriplanar(sampler2D tex, vec3 wp, vec3 wn, float scale) {
          vec3 blend = pow(abs(wn), vec3(4.0));
          blend /= max(blend.x + blend.y + blend.z, 0.0001);
          vec3 cx = texture2D(tex, wp.zy * scale).rgb;
          vec3 cy = texture2D(tex, wp.xz * scale).rgb;
          vec3 cz = texture2D(tex, wp.xy * scale).rgb;
          return cx * blend.x + cy * blend.y + cz * blend.z;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `{
          vec3 wp = vTerrainWorldPos;
          vec3 wn = normalize(vTerrainWorldNorm);
          float macroVar = vnoise(wp.xz * 0.018);
          float detailVar = vnoise(wp.xz * 0.085);

          vec3 grassCol = sampleAntiTile(uGrassDiff, wp.xz * 0.09);
          // Warm Mediterranean maquis / sun-kissed olive scrub variation
          vec3 warmScrub = grassCol * vec3(1.08, 0.96, 0.78);
          vec3 deepMeadow = grassCol * vec3(0.76, 0.90, 0.72);
          grassCol = mix(deepMeadow, warmScrub, smoothstep(0.3, 0.75, macroVar));

          // Tri-planar limestone cliff projection so vertical cliffs NEVER stretch
          vec3 cliffMacro = sampleTriplanar(uCliffDiff, wp, wn, 0.055);
          vec3 cliffMicro = sampleTriplanar(uCliffDiff, wp, wn, 0.19);
          vec3 cliffCol = mix(cliffMacro, cliffMicro, 0.42) * vec3(1.08, 1.02, 0.93);
          // Subtle warm coastal limestone strata bands
          float strata = sin(wp.y * 0.55 + macroVar * 4.5) * 0.08;
          cliffCol *= (1.0 + strata);

          vec3 sandCol = sampleAntiTile(uSandDiff, wp.xz * 0.11) * vec3(1.04, 0.99, 0.91);

          // Blend by slope + altitude + noise
          float slope = 1.0 - clamp(wn.y, 0.0, 1.0);
          float cliffMask = smoothstep(0.16, 0.34, slope + (detailVar - 0.5) * 0.08);
          float shoreMask = 1.0 - smoothstep(uWaterLevel + 0.5, uWaterLevel + 6.5, wp.y);
          float wetShore = 1.0 - smoothstep(uWaterLevel - 0.3, uWaterLevel + 2.2, wp.y);

          vec3 col = mix(grassCol, cliffCol, cliffMask);
          col = mix(col, sandCol, shoreMask * (1.0 - cliffMask * 0.55));
          // Darken wet surf zone right above water line
          col *= mix(1.0, 0.55, wetShore);

          diffuseColor.rgb *= col;
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        {
          float wetShore = 1.0 - smoothstep(uWaterLevel - 0.2, uWaterLevel + 1.8, vTerrainWorldPos.y);
          roughnessFactor = mix(roughnessFactor, 0.22, wetShore);
        }`
      )
      .replace(
        '#include <fog_fragment>',
        `{
          vec3 toFrag = vTerrainWorldPos - cameraPosition;
          float dist = length(toFrag);
          vec3 viewDir = toFrag / max(dist, 0.0001);
          float heightFactor = exp(-max(vTerrainWorldPos.y + 18.0, 0.0) * uFogHeightFalloff);
          float fogAmt = 1.0 - exp(-dist * uFogDensity * (0.52 + 0.48 * heightFactor));
          float sunScatter = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 6.0);
          vec3 aerialCol = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.72);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, clamp(fogAmt, 0.0, 1.0));
        }`
      );
  };
  return mat;
}

/**
 * Dry golden-hour coastal tarmac shader: photoscanned asphalt_track + macro asphalt_02 +
 * rubbered-in racing groove + weathered painted edge & centerline markings.
 */
export function createDryRoadMaterial({ trackSet, detailSet }, envU) {
  const mat = new THREE.MeshStandardMaterial({
    map: trackSet.map,
    normalMap: trackSet.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    aoMap: trackSet.aoMap,
    roughnessMap: trackSet.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.36,
  });

  patchAtmosphericHorizon(mat, envU);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uDetailDiff = { value: detailSet.map };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vRoadUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vRoadUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uDetailDiff;
        varying vec2 vRoadUv;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float u = vRoadUv.x;
          float v = vRoadUv.y;
          vec3 macroAsph = texture2D(uDetailDiff, vec2(u * 2.2, v * 0.24)).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.72 + macroAsph * 0.56), 0.45);

          // Rubbered-in racing groove along tire tracks
          float grooveL = exp(-pow((u - 0.34) / 0.095, 2.0));
          float grooveR = exp(-pow((u - 0.66) / 0.095, 2.0));
          float groove = clamp(grooveL + grooveR, 0.0, 1.0);
          diffuseColor.rgb *= (1.0 - groove * 0.22);

          // Weathered white outer edge lines & subtle dashed centerline
          float wear = clamp(0.65 + macroAsph.r * 0.6, 0.55, 1.0);
          float edgeL = smoothstep(0.014, 0.005, abs(u - 0.052));
          float edgeR = smoothstep(0.014, 0.005, abs(u - 0.948));
          float dash = step(0.45, fract(v * 0.085));
          float centerLine = smoothstep(0.010, 0.004, abs(u - 0.5)) * dash * 0.42;
          float paint = clamp((edgeL + edgeR) * 0.85 + centerLine, 0.0, 1.0) * wear;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.82, 0.77), paint);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float u = vRoadUv.x;
          float grooveL = exp(-pow((u - 0.34) / 0.1, 2.0));
          float grooveR = exp(-pow((u - 0.66) / 0.1, 2.0));
          roughnessFactor = clamp(roughnessFactor - (grooveL + grooveR) * 0.10, 0.62, 0.96);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'dry_coastal_road';
  return mat;
}

/**
 * Wet-tarmac neon night street shader:
 * - Deep obsidian rain-soaked photoscanned asphalt + world-space procedural puddle mask
 * - Near-mirror roughness (0.04) & flattened raindrop-rippled normals inside puddles
 * - Dark gritty damp tarmac outside puddles
 * - High-contrast neon reflection streaks inside puddles from baked top-down lightmap!
 */
export function createWetNightRoadMaterial({ trackSet, detailSet }, lightmapTex, lightmapBounds, envU) {
  const mat = new THREE.MeshStandardMaterial({
    map: trackSet.map,
    normalMap: trackSet.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    aoMap: trackSet.aoMap,
    roughnessMap: trackSet.roughnessMap,
    roughness: 0.44,
    metalness: 0.08,
    envMapIntensity: 1.15,
  });

  patchAtmosphericHorizon(mat, envU);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uDetailDiff = { value: detailSet.map };
    shader.uniforms.uTime = envU.uTime;
    shader.uniforms.uLightmap = { value: lightmapTex };
    shader.uniforms.uLmMin = { value: new THREE.Vector2(lightmapBounds.minX, lightmapBounds.minZ) };
    shader.uniforms.uLmSize = { value: new THREE.Vector2(lightmapBounds.sizeX, lightmapBounds.sizeZ) };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vRoadUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vRoadUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uDetailDiff;
        uniform sampler2D uLightmap;
        uniform vec2 uLmMin;
        uniform vec2 uLmSize;
        uniform float uTime;
        varying vec2 vRoadUv;

        float wHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.12);
          return fract(p.x * p.y);
        }
        float wNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
            mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float puddleField(vec2 xz) {
          float n1 = wNoise(xz * 0.065);
          float n2 = wNoise(xz * 0.17 + vec2(4.2, 1.9));
          float f = n1 * 0.62 + n2 * 0.38;
          return smoothstep(0.51, 0.61, f);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float u = vRoadUv.x;
          float v = vRoadUv.y;
          float puddle = puddleField(vAtmoWorldPos.xz);
          vec3 macro = texture2D(uDetailDiff, vec2(u * 2.0, v * 0.25)).rgb;

          // Rich dark obsidian wet asphalt; puddles even darker & mirror-like!
          diffuseColor.rgb *= mix(0.28, 0.14, puddle) * (0.78 + macro.r * 0.42);

          // Crisp urban road markings (double amber center + white edge lines)
          float edgeL = smoothstep(0.014, 0.005, abs(u - 0.055));
          float edgeR = smoothstep(0.014, 0.005, abs(u - 0.945));
          float dblY = smoothstep(0.008, 0.003, abs(u - 0.486)) + smoothstep(0.008, 0.003, abs(u - 0.514));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.76, 0.82), clamp(edgeL + edgeR, 0.0, 1.0) * 0.72);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.66, 0.12), clamp(dblY, 0.0, 1.0) * 0.75);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float puddle = puddleField(vAtmoWorldPos.xz);
          // Razor-sharp contrast: near-mirror standing puddles (0.04) vs damp textured tarmac (0.46)
          roughnessFactor = mix(clamp(roughnessFactor * 0.65, 0.36, 0.56), 0.04, puddle);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float puddle = puddleField(vAtmoWorldPos.xz);
          vec3 flatUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
          float rip = sin(vAtmoWorldPos.x * 16.0 + uTime * 3.8) * cos(vAtmoWorldPos.z * 16.0 - uTime * 3.1) * 0.010;
          normal = normalize(mix(normal, flatUp + vec3(rip, 0.0, -rip), puddle * 0.92));
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // High-contrast wet asphalt neon reflections: dark outside puddles, vivid shimmering mirror streaks inside puddles!
          float puddle = puddleField(vAtmoWorldPos.xz);
          vec2 lmUv = (vAtmoWorldPos.xz - uLmMin) / uLmSize;
          vec3 toCam = normalize(cameraPosition - vAtmoWorldPos);
          vec2 reflUv = lmUv - toCam.xz * (0.018 + 0.014 * puddle);
          vec3 spill = texture2D(uLightmap, clamp(lmUv, 0.002, 0.998)).rgb;
          vec3 refl = texture2D(uLightmap, clamp(reflUv, 0.002, 0.998)).rgb;
          // Apply power curve so only concentrated lamp/neon cores reflect vividly without washing out dark tarmac!
          spill = pow(max(spill, vec3(0.0)), vec3(1.65));
          refl = pow(max(refl, vec3(0.0)), vec3(1.45));
          float fresnel = pow(1.0 - max(dot(vec3(0.0, 1.0, 0.0), toCam), 0.0), 2.8);
          float puddleRefl = mix(0.06, 0.72, puddle) * (0.35 + 0.95 * fresnel);
          totalEmissiveRadiance += spill * 0.14 + refl * puddleRefl;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'wet_neon_night_road';
  return mat;
}

/**
 * Animated Mediterranean Ocean ShaderMaterial:
 * 4-wave Gerstner vertex swell, dual scrolling analytic wave normals, Schlick Fresnel sky reflections,
 * golden-hour solar glitter path, shallow turquoise absorption, and animated coastal shoreline foam.
 */
export function createOceanMaterial(envU, skyTexture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: envU.uTime,
      uSunDir: envU.uSunDir,
      uSunColor: envU.uSunColor,
      uHorizonColor: envU.uHorizonColor,
      uHorizonSunColor: envU.uHorizonSunColor,
      uZenithColor: envU.uZenithColor,
      uFogDensity: envU.uFogDensity,
      uSkyMap: { value: skyTexture },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWaveH;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float t = uTime;
        float w1 = sin(wp.x * 0.045 + wp.z * 0.032 + t * 1.15) * 0.38;
        float w2 = sin(wp.x * -0.028 + wp.z * 0.068 + t * 1.48) * 0.24;
        float w3 = cos(wp.x * 0.095 - wp.z * 0.082 + t * 2.05) * 0.12;
        wp.y += w1 + w2 + w3;
        vWaveH = w1 + w2 + w3;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uHorizonSunColor;
      uniform vec3 uZenithColor;
      uniform float uFogDensity;
      uniform sampler2D uSkyMap;
      varying vec3 vWorldPos;
      varying float vWaveH;

      float hash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
          mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      vec3 sampleSky(vec3 dir) {
        vec3 d = normalize(dir);
        float phi = atan(d.z, d.x);
        float theta = acos(clamp(d.y, -1.0, 1.0));
        vec2 uv = vec2(phi / 6.2831853 + 0.5, 1.0 - theta / 3.14159265);
        return min(texture2D(uSkyMap, uv).rgb, vec3(6.0));
      }

      void main() {
        vec3 toFrag = vWorldPos - cameraPosition;
        float dist = length(toFrag);
        vec3 viewDir = toFrag / max(dist, 0.0001);

        // Dual-scale scrolling wave normals
        vec2 p1 = vWorldPos.xz * 0.14 + vec2(uTime * 0.42, uTime * 0.25);
        vec2 p2 = vWorldPos.xz * 0.36 + vec2(-uTime * 0.31, uTime * 0.54);
        float eps = 0.22;
        float h0 = vnoise(p1) * 0.65 + vnoise(p2) * 0.35;
        float hx = vnoise(p1 + vec2(eps, 0.0)) * 0.65 + vnoise(p2 + vec2(eps, 0.0)) * 0.35;
        float hz = vnoise(p1 + vec2(0.0, eps)) * 0.65 + vnoise(p2 + vec2(0.0, eps)) * 0.35;
        // Attenuate high-frequency ripple over distance to eliminate specular aliasing
        float detailFade = exp(-dist * 0.0022);
        vec3 N = normalize(vec3((h0 - hx) * 1.15 * detailFade, 1.0, (h0 - hz) * 1.15 * detailFade));

        vec3 V = -viewDir;
        vec3 L = normalize(uSunDir);
        float NoV = max(dot(N, V), 0.0);
        float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

        vec3 R = reflect(viewDir, N);
        R.y = max(R.y, 0.015);
        vec3 skyRefl = sampleSky(R);
        // Tint with warm golden-hour reflection lift
        skyRefl = mix(skyRefl, uHorizonSunColor * 1.1, 0.18);

        // Deep Mediterranean Tyrrhenian sapphire -> turquoise coastal absorption
        vec3 deepWater = vec3(0.018, 0.085, 0.145);
        vec3 shallowWater = vec3(0.04, 0.25, 0.29);
        float coastProx = smoothstep(520.0, 120.0, length(vWorldPos.xz));
        vec3 waterCol = mix(deepWater, shallowWater, coastProx * 0.62);
        // Subsurface wave crest emerald scatter
        waterCol += vec3(0.03, 0.14, 0.12) * max(vWaveH, 0.0) * max(dot(viewDir, L), 0.0);

        // Crisp sun glitter path across wave facets
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 320.0) * 4.2;
        float specBroad = pow(max(dot(N, H), 0.0), 28.0) * 0.35;
        vec3 sunGlint = uSunColor * (specTight + specBroad);

        // Animated whitecap & coastal foam patches
        float foamNoise = vnoise(vWorldPos.xz * 0.22 + vec2(uTime * 0.2, -uTime * 0.15));
        float crestFoam = smoothstep(0.62, 0.85, foamNoise + vWaveH * 0.35) * 0.25 * detailFade;

        vec3 col = mix(waterCol, skyRefl, clamp(fresnel * 0.92 + 0.08, 0.0, 1.0)) + sunGlint;
        col = mix(col, vec3(0.88, 0.90, 0.92), crestFoam);

        // Seamless horizon haze matching terrain & sky dome exactly (zero hard horizon seam!)
        float fogAmt = 1.0 - exp(-dist * uFogDensity * 1.05);
        float horizonDissolve = smoothstep(420.0, 1250.0, dist);
        fogAmt = max(fogAmt, horizonDissolve);
        float sunScatter = pow(max(dot(viewDir, L), 0.0), 6.0);
        vec3 aerialCol = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.72);
        col = mix(col, aerialCol, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(min(col, vec3(8.5)), 1.0);
      }
    `,
    depthWrite: true,
  });
}

/**
 * 3D Interior-Mapping Parallax Window Shader for Circuito Notturno skyscrapers & shopfronts.
 * Raycasts each window pane into a virtual 3D room box with lit ceilings, walls, blinds, and varied Kelvin temperatures.
 */
export function createInteriorMappingWindowMaterial(envU, skyTexture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: envU.uTime,
      uHorizonColor: envU.uHorizonColor,
      uHorizonSunColor: envU.uHorizonSunColor,
      uSunDir: envU.uSunDir,
      uFogDensity: envU.uFogDensity,
      uSkyMap: { value: skyTexture },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      varying vec2 vUv;
      varying vec3 vTangent;
      varying vec3 vBitangent;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 wn = normalize(mat3(modelMatrix) * normal);
        vWorldNorm = wn;
        vec3 upRef = abs(wn.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vTangent = normalize(cross(upRef, wn));
        vBitangent = normalize(cross(wn, vTangent));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uHorizonColor;
      uniform vec3 uHorizonSunColor;
      uniform vec3 uSunDir;
      uniform float uFogDensity;
      uniform sampler2D uSkyMap;

      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      varying vec2 vUv;
      varying vec3 vTangent;
      varying vec3 vBitangent;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 N = normalize(vWorldNorm);
        vec3 T = normalize(vTangent);
        vec3 B = normalize(vBitangent);
        vec3 toFrag = vWorldPos - cameraPosition;
        float dist = length(toFrag);
        vec3 V = toFrag / max(dist, 0.0001); // ray from camera into building

        // Window grid in meters (UV is already in world meters on facades)
        vec2 cellSize = vec2(3.4, 3.3);
        vec2 grid = vUv / cellSize;
        vec2 cellId = floor(grid);
        vec2 cellUv = fract(grid);

        // Architectural mullions & concrete spandrel frame
        float frameX = step(0.08, cellUv.x) * step(cellUv.x, 0.92);
        float frameY = step(0.14, cellUv.y) * step(cellUv.y, 0.88);
        float mullionMid = 1.0 - step(0.025, abs(cellUv.x - 0.5)) * 0.0;
        float isGlass = frameX * frameY;

        float seed = hash21(cellId + floor(vWorldPos.xz * 0.04));
        float seed2 = hash21(cellId * 1.7 + vec2(9.1, 3.7));
        float litProb = step(0.36, seed); // ~64% of rooms softly lit at night

        // Tangent-space view ray for 3D interior room ray-box intersection
        vec3 rayTS = vec3(dot(V, T), dot(V, B), dot(V, -N));
        rayTS.z = max(rayTS.z, 0.12);

        // Room coordinates in [0, 1]^3 with depth = 1.15
        vec3 pos = vec3(cellUv.x, cellUv.y, 0.0);
        vec3 invRay = 1.0 / (rayTS + vec3(1e-5));
        vec3 tMax = vec3(
          (rayTS.x > 0.0 ? 1.0 - pos.x : -pos.x) * invRay.x,
          (rayTS.y > 0.0 ? 1.0 - pos.y : -pos.y) * invRay.y,
          1.15 * invRay.z
        );
        float tHit = min(min(tMax.x, tMax.y), tMax.z);
        vec3 hit = pos + rayTS * tHit;

        // Determine hit surface: ceiling, floor, back wall, or side wall
        vec3 roomCol = vec3(0.02, 0.025, 0.04);
        if (litProb > 0.5) {
          // Varied color temperatures: warm apartment amber, neutral office, subtle cyan/rose studio
          vec3 warmApt = vec3(1.45, 0.96, 0.52);
          vec3 coolOff = vec3(0.86, 1.04, 1.32);
          vec3 studioCyan = vec3(0.42, 1.05, 1.25);
          vec3 accentWarm = vec3(1.35, 0.62, 0.42);
          vec3 lightTint = seed2 < 0.50 ? warmApt : (seed2 < 0.80 ? coolOff : (seed2 < 0.92 ? studioCyan : accentWarm));
          float intensity = 0.55 + 0.85 * hash21(cellId + vec2(4.1, 8.3));

          float isCeil = step(0.98, hit.y);
          float isFloor = step(hit.y, 0.02);
          float isBack = step(1.13, hit.z);

          // Ceiling fixture glow vs painted walls vs dark floor furniture silhouette
          float lampPatch = smoothstep(0.38, 0.12, length(hit.xz - vec2(0.5, 0.55)));
          vec3 wallShade = mix(vec3(0.32, 0.31, 0.34), vec3(0.55, 0.52, 0.48), hit.y);
          // Subtle shelving / desk silhouette on back wall
          float furn = step(hit.y, 0.32 + 0.12 * sin(hit.x * 12.0 + seed * 6.0));
          wallShade *= mix(1.0, 0.42, furn * isBack);

          roomCol = wallShade * lightTint * intensity;
          roomCol += isCeil * lightTint * (0.65 + lampPatch * 1.45) * intensity;
          roomCol *= mix(1.0, 0.35, isFloor);

          // Depth occlusion inside room
          roomCol *= mix(1.0, 0.55, clamp(hit.z / 1.15, 0.0, 1.0));

          // Venetian blinds / curtains partially drawn on upper pane
          float blindH = 0.52 + 0.36 * fract(seed * 13.7);
          if (cellUv.y > blindH && seed2 < 0.65) {
            float slats = 0.72 + 0.28 * sin(cellUv.y * 95.0);
            roomCol = mix(roomCol * 0.25, lightTint * 0.48 * slats, 0.78);
          }
        }

        // Exterior night glass Fresnel reflection of city sky + neon bounce
        float NoV = max(dot(N, -V), 0.0);
        float fresnel = 0.06 + 0.86 * pow(1.0 - NoV, 4.0);
        vec3 R = reflect(V, N);
        float phi = atan(R.z, R.x);
        float theta = acos(clamp(R.y, -1.0, 1.0));
        vec2 skyUv = vec2(phi / 6.2831853 + 0.5, 1.0 - theta / 3.14159265);
        vec3 glassRefl = min(texture2D(uSkyMap, skyUv).rgb, vec3(3.0)) * 0.85 + vec3(0.06, 0.11, 0.18);

        vec3 glassFinal = mix(roomCol, glassRefl, fresnel * 0.62);
        // Dark anodized architectural mullion frame
        vec3 frameCol = vec3(0.045, 0.052, 0.068) + vec3(0.02, 0.03, 0.05) * fresnel;
        vec3 col = mix(frameCol, glassFinal, isGlass);

        // Distance aerial night haze
        float fogAmt = 1.0 - exp(-dist * uFogDensity);
        col = mix(col, uHorizonColor, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(min(col, vec3(7.0)), 1.0);
      }
    `,
  });
}

/**
 * Seamless HDR sky dome with synchronized horizon glow so distant landscape merges invisibly.
 */
export function createSkyDomeMaterial(hdrTex, envU, exposureMult = 1.0) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSkyMap: { value: hdrTex },
      uSunDir: envU.uSunDir,
      uHorizonColor: envU.uHorizonColor,
      uHorizonSunColor: envU.uHorizonSunColor,
      uZenithColor: envU.uZenithColor,
      uExposure: { value: exposureMult },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSkyMap;
      uniform vec3 uSunDir;
      uniform vec3 uHorizonColor;
      uniform vec3 uHorizonSunColor;
      uniform vec3 uZenithColor;
      uniform float uExposure;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float phi = atan(d.z, d.x);
        float theta = acos(clamp(d.y, -1.0, 1.0));
        vec2 uv = vec2(phi / 6.2831853 + 0.5, 1.0 - theta / 3.14159265);
        vec3 hdr = min(texture2D(uSkyMap, uv).rgb, vec3(9.0)) * uExposure;

        // Atmospheric twilight gradient blended gently with real HDRI clouds & sun disc
        float elev = clamp(d.y, 0.0, 1.0);
        vec3 gradSky = mix(uHorizonColor, uZenithColor, pow(elev, 0.55));
        float sunGlow = pow(max(dot(d, normalize(uSunDir)), 0.0), 8.0);
        gradSky += uHorizonSunColor * sunGlow * 0.55;
        vec3 sky = mix(hdr, max(hdr, gradSky), 0.58);

        // Smooth horizon band matching aerial perspective haze exactly (zero seam!)
        float horizonBand = exp(-abs(d.y) * 11.0);
        float belowHorizon = smoothstep(0.02, -0.10, d.y);
        float sunScatter = pow(max(dot(d, normalize(uSunDir)), 0.0), 6.0);
        vec3 atmoHorizon = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.72);
        vec3 col = mix(sky, atmoHorizon, max(horizonBand * 0.65, belowHorizon));

        gl_FragColor = vec4(min(col, vec3(9.0)), 1.0);
      }
    `,
  });
}
