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
    uFogDensity: { value: config.fogDensity ?? 0.00105 },
    uFogHeightFalloff: { value: config.fogHeightFalloff ?? 0.016 },
    uWaterLevel: { value: config.waterLevel ?? -8.0 },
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
            float fogAmt = 1.0 - exp(-dist * uFogDensity * (0.48 + 0.52 * heightFactor));
            fogAmt = clamp(fogAmt, 0.0, 0.96);
            float sunScatter = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 7.0);
            vec3 aerialCol = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.55);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, fogAmt);
          }`
        );
    }
  };
  material.customProgramCacheKey = () => `atmo_v2_${material.uuid.slice(0, 8)}`;
  return material;
}

/**
 * Patches foliage canopy material with GPU wind sway (phase-varied per instance) and natural
 * sunlit chlorophyll subsurface translucency (eliminating dark muddy shadows or orange blowouts).
 */
export function patchFoliageWindAndSSS(material, envU, swayAmp = 0.20) {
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
        vLeafHeight = clamp(position.y * 0.11, 0.0, 1.0);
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
          // Natural backlit chlorophyll leaf transmission + soft canopy bounce wrap (zero black blobs or beige blowouts)
          vec3 vDir = normalize(vAtmoWorldPos - cameraPosition);
          float backLit = pow(clamp(dot(vDir, normalize(uSunDir)), 0.0, 1.0), 3.5);
          vec3 chloroTint = mix(vec3(0.45, 0.85, 0.30), vec3(0.75, 0.96, 0.42), backLit);
          vec3 sss = diffuseColor.rgb * chloroTint * (0.14 + 0.36 * backLit) * (0.45 + 0.55 * vLeafHeight);
          gl_FragColor.rgb += sss;
        }
        #include <dithering_fragment>`
      );
  };
  material.customProgramCacheKey = () => `foliage_sss_v2_${swayAmp}`;
  return material;
}

/**
 * Sun-drenched Mediterranean Coastal Terrain Shader:
 * - Vibrant emerald & olive-green coastal meadows/macchia (using real Poly Haven micro-detail relief, ZERO brown dirt!)
 * - Pale sun-kissed Amalfi stratified limestone cliffs (marble_cliff_01 tri-planar mapped so vertical cuts stay crisp)
 * - Golden coastal cove sand & wet surf rock along the Tyrrhenian shoreline
 */
export function createCoastalTerrainMaterial({ grassSet, cliffSet, sandSet }, envU) {
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.48,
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
        vec3 sampleAntiTile(sampler2D tex, vec2 uv) {
          vec3 a = texture2D(tex, uv).rgb;
          vec2 uv2 = mat2(0.80, -0.60, 0.60, 0.80) * (uv * 0.33) + vec2(1.7, 3.1);
          vec3 b = texture2D(tex, uv2).rgb;
          float m = vnoise(uv * 0.14);
          return mix(a, b, smoothstep(0.25, 0.75, m) * 0.56);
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
          float macroVar = vnoise(wp.xz * 0.016);
          float midVar = vnoise(wp.xz * 0.055 + vec2(3.1, 7.4));
          float detailVar = vnoise(wp.xz * 0.18);

          // Sample real Poly Haven leafy_grass micro-detail & normal variation, re-graded cleanly into
          // lush sunlit Mediterranean emerald/olive chlorophyll greens (strictly zero brown dirt!)
          vec3 rawGrassA = sampleAntiTile(uGrassDiff, wp.xz * 0.12);
          vec3 rawGrassB = sampleAntiTile(uGrassDiff, wp.xz * 0.34);
          float grassDetail = clamp(dot(mix(rawGrassA, rawGrassB, 0.45), vec3(0.28, 0.58, 0.14)) * 2.15, 0.48, 1.35);

          vec3 lushEmerald = vec3(0.11, 0.36, 0.085);
          vec3 sunlitMeadow = vec3(0.20, 0.48, 0.12);
          vec3 oliveMaquis = vec3(0.14, 0.31, 0.105);
          vec3 baseGrass = mix(lushEmerald, sunlitMeadow, smoothstep(0.28, 0.76, macroVar));
          baseGrass = mix(baseGrass, oliveMaquis, smoothstep(0.42, 0.84, midVar) * 0.52);
          vec3 grassCol = baseGrass * grassDetail;
          // Sunlit warm micro-blade highlights on sun-facing slopes
          float sunSlope = clamp(dot(wn, normalize(uSunDir)), 0.0, 1.0);
          grassCol *= (0.88 + 0.24 * sunSlope);

          // Sun-kissed pale Italian coastal limestone cliffs (marble_cliff_01 tri-planar projection)
          vec3 cliffMacro = sampleTriplanar(uCliffDiff, wp, wn, 0.048);
          vec3 cliffMicro = sampleTriplanar(uCliffDiff, wp, wn, 0.16);
          vec3 cliffCol = mix(cliffMacro, cliffMicro, 0.45) * vec3(1.06, 1.04, 0.98);
          // Natural horizontal coastal limestone strata bands + subtle green moss in ledges
          float strata = sin(wp.y * 0.62 + macroVar * 5.0) * 0.075;
          cliffCol *= (1.0 + strata);
          float ledgeMoss = smoothstep(0.45, 0.78, wn.y) * smoothstep(0.45, 0.72, detailVar);
          cliffCol = mix(cliffCol, lushEmerald * 1.15, ledgeMoss * 0.42);

          vec3 sandCol = sampleAntiTile(uSandDiff, wp.xz * 0.12) * vec3(1.12, 1.06, 0.95);

          // Blend by slope + altitude + noise (cleanly exposing limestone on steep road cuts & sea cliffs)
          float slope = 1.0 - clamp(wn.y, 0.0, 1.0);
          float cliffMask = smoothstep(0.20, 0.38, slope + (detailVar - 0.5) * 0.07);
          float shoreMask = 1.0 - smoothstep(uWaterLevel + 0.5, uWaterLevel + 5.8, wp.y);
          float wetShore = 1.0 - smoothstep(uWaterLevel - 0.3, uWaterLevel + 2.0, wp.y);

          vec3 col = mix(grassCol, cliffCol, cliffMask);
          col = mix(col, sandCol, shoreMask * (1.0 - cliffMask * 0.55));
          col *= mix(1.0, 0.58, wetShore);

          diffuseColor.rgb *= col;
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Subtle world-space micro-normal relief from grass & limestone cliff maps for crisp raking sunlight
          vec3 wp = vTerrainWorldPos;
          vec3 wn = normalize(vTerrainWorldNorm);
          float slope = 1.0 - clamp(wn.y, 0.0, 1.0);
          float cliffMask = smoothstep(0.20, 0.38, slope);
          vec3 gN = texture2D(uGrassNor, wp.xz * 0.22).rgb * 2.0 - 1.0;
          vec3 cN = sampleTriplanar(uCliffNor, wp, wn, 0.11) * 2.0 - 1.0;
          vec3 microN = mix(gN * 0.32, cN * 0.55, cliffMask);
          normal = normalize(normal + vec3(microN.x, microN.y * 0.35, microN.z) * 0.42);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        {
          float wetShore = 1.0 - smoothstep(uWaterLevel - 0.2, uWaterLevel + 1.8, vTerrainWorldPos.y);
          roughnessFactor = mix(roughnessFactor, 0.24, wetShore);
        }`
      )
      .replace(
        '#include <fog_fragment>',
        `{
          vec3 toFrag = vTerrainWorldPos - cameraPosition;
          float dist = length(toFrag);
          vec3 viewDir = toFrag / max(dist, 0.0001);
          float heightFactor = exp(-max(vTerrainWorldPos.y + 18.0, 0.0) * uFogHeightFalloff);
          float fogAmt = 1.0 - exp(-dist * uFogDensity * (0.48 + 0.52 * heightFactor));
          float sunScatter = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 7.0);
          vec3 aerialCol = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.55);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, clamp(fogAmt, 0.0, 0.96));
        }`
      );
  };
  return mat;
}

/**
 * Refined Dry Coastal Tarmac Shader:
 * - Crisp aggregate normal/roughness variation (controlled 0.74..0.94 so zero blinding specular washout!)
 * - Subtle dark rubbered-in racing grooves + sealed tar seams/cracks + crisp weathered Italian road markings
 */
export function createDryRoadMaterial({ trackSet, detailSet }, envU) {
  const mat = new THREE.MeshStandardMaterial({
    map: trackSet.map,
    normalMap: trackSet.normalMap,
    normalScale: new THREE.Vector2(1.55, 1.55),
    aoMap: trackSet.aoMap,
    roughnessMap: trackSet.roughnessMap,
    roughness: 0.92,
    metalness: 0.01,
    envMapIntensity: 0.24,
  });

  patchAtmosphericHorizon(mat, envU);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uDetailDiff = { value: detailSet.map };
    shader.uniforms.uDetailNor = { value: detailSet.normalMap };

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
        uniform sampler2D uDetailNor;
        varying vec2 vRoadUv;

        float roadHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.12);
          return fract(p.x * p.y);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float u = vRoadUv.x;
          float v = vRoadUv.y;
          vec3 macroAsph = texture2D(uDetailDiff, vec2(u * 2.6, v * 0.28)).rgb;
          vec3 fineGrit = texture2D(uDetailDiff, vec2(u * 11.0, v * 1.4)).rgb;

          // Rich sun-baked dark Mediterranean charcoal tarmac (high contrast against pale limestone & red Giulia!)
          diffuseColor.rgb *= vec3(0.76, 0.77, 0.79);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.68 + macroAsph * 0.62), 0.48);
          diffuseColor.rgb *= (0.90 + fineGrit.r * 0.22);

          // Rubbered-in racing groove along tire tracks
          float grooveL = exp(-pow((u - 0.33) / 0.088, 2.0));
          float grooveR = exp(-pow((u - 0.67) / 0.088, 2.0));
          float groove = clamp(grooveL + grooveR, 0.0, 1.0);
          diffuseColor.rgb *= (1.0 - groove * 0.24);

          // Subtle sealed asphalt tar repair seams (longitudinal center seam + occasional organic crack)
          float centerSeam = smoothstep(0.0045, 0.0012, abs(u - 0.50 + sin(v * 0.7) * 0.004));
          float tarPatch = smoothstep(0.006, 0.0015, abs(fract(v * 0.12) - 0.5 + sin(u * 14.0) * 0.02)) * step(0.62, roadHash(vec2(floor(v * 0.12), 1.0)));
          float tarMask = clamp(centerSeam * 0.55 + tarPatch * 0.72, 0.0, 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.058, 0.064), tarMask);

          // Crisp weathered Italian road markings (white outer edge lines + dashed centerline)
          float wear = clamp(0.72 + fineGrit.r * 0.45, 0.65, 1.0);
          float edgeL = smoothstep(0.013, 0.004, abs(u - 0.050));
          float edgeR = smoothstep(0.013, 0.004, abs(u - 0.950));
          float dash = step(0.48, fract(v * 0.32));
          float centerLine = smoothstep(0.009, 0.003, abs(u - 0.5)) * dash * 0.72;
          float paint = clamp((edgeL + edgeR) * 0.90 + centerLine, 0.0, 1.0) * wear;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.89, 0.85), paint);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float u = vRoadUv.x;
          float v = vRoadUv.y;
          float grooveL = exp(-pow((u - 0.33) / 0.095, 2.0));
          float grooveR = exp(-pow((u - 0.67) / 0.095, 2.0));
          float centerSeam = smoothstep(0.0045, 0.0012, abs(u - 0.50 + sin(v * 0.7) * 0.004));
          // Matte sun-baked asphalt (0.76..0.95) prevents distracting specular glare streaks, shiny tar seams catch subtle glint
          roughnessFactor = clamp(0.86 + (roughnessFactor - 0.5) * 0.24 - (grooveL + grooveR) * 0.07, 0.74, 0.95);
          roughnessFactor = mix(roughnessFactor, 0.32, centerSeam * 0.55);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'dry_coastal_road_v2';
  return mat;
}

/**
 * Wet-tarmac neon night street shader:
 * - Deep obsidian rain-soaked photoscanned asphalt + world-space procedural puddle mask
 * - Near-mirror roughness (0.04) & flattened raindrop-rippled normals inside puddles
 * - High-contrast neon reflection streaks inside puddles from baked top-down lightmap
 */
export function createWetNightRoadMaterial({ trackSet, detailSet }, lightmapTex, lightmapBounds, envU) {
  const mat = new THREE.MeshStandardMaterial({
    map: trackSet.map,
    normalMap: trackSet.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    aoMap: trackSet.aoMap,
    roughnessMap: trackSet.roughnessMap,
    roughness: 0.44,
    metalness: 0.08,
    envMapIntensity: 1.12,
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
          return smoothstep(0.50, 0.60, f);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float u = vRoadUv.x;
          float v = vRoadUv.y;
          float puddle = puddleField(vAtmoWorldPos.xz);
          vec3 macro = texture2D(uDetailDiff, vec2(u * 2.2, v * 0.25)).rgb;

          diffuseColor.rgb *= mix(0.26, 0.12, puddle) * (0.76 + macro.r * 0.44);

          float edgeL = smoothstep(0.013, 0.004, abs(u - 0.052));
          float edgeR = smoothstep(0.013, 0.004, abs(u - 0.948));
          float dblY = smoothstep(0.007, 0.0025, abs(u - 0.487)) + smoothstep(0.007, 0.0025, abs(u - 0.513));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.80, 0.86), clamp(edgeL + edgeR, 0.0, 1.0) * 0.76);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.68, 0.12), clamp(dblY, 0.0, 1.0) * 0.80);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float puddle = puddleField(vAtmoWorldPos.xz);
          roughnessFactor = mix(clamp(roughnessFactor * 0.65, 0.36, 0.56), 0.035, puddle);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float puddle = puddleField(vAtmoWorldPos.xz);
          vec3 flatUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
          float rip = sin(vAtmoWorldPos.x * 16.0 + uTime * 3.8) * cos(vAtmoWorldPos.z * 16.0 - uTime * 3.1) * 0.009;
          normal = normalize(mix(normal, flatUp + vec3(rip, 0.0, -rip), puddle * 0.93));
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float puddle = puddleField(vAtmoWorldPos.xz);
          vec2 lmUv = (vAtmoWorldPos.xz - uLmMin) / uLmSize;
          vec3 toCam = normalize(cameraPosition - vAtmoWorldPos);
          vec2 reflUv = lmUv - toCam.xz * (0.018 + 0.015 * puddle);
          vec3 spill = texture2D(uLightmap, clamp(lmUv, 0.002, 0.998)).rgb;
          vec3 refl = texture2D(uLightmap, clamp(reflUv, 0.002, 0.998)).rgb;
          spill = pow(max(spill, vec3(0.0)), vec3(1.65));
          refl = pow(max(refl, vec3(0.0)), vec3(1.42));
          float fresnel = pow(1.0 - max(dot(vec3(0.0, 1.0, 0.0), toCam), 0.0), 2.6);
          float puddleRefl = mix(0.06, 0.78, puddle) * (0.38 + 0.95 * fresnel);
          totalEmissiveRadiance += spill * 0.14 + refl * puddleRefl;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'wet_neon_night_road_v2';
  return mat;
}

/**
 * Animated Tyrrhenian / Mediterranean Ocean ShaderMaterial:
 * - Deep sapphire-to-turquoise Amalfi coastal water (never muddy beige!)
 * - Crisp azure sky Fresnel reflection, golden sun glitter path, and frothy white shoreline cove foam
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
        float w1 = sin(wp.x * 0.045 + wp.z * 0.032 + t * 1.15) * 0.34;
        float w2 = sin(wp.x * -0.028 + wp.z * 0.068 + t * 1.48) * 0.22;
        float w3 = cos(wp.x * 0.095 - wp.z * 0.082 + t * 2.05) * 0.10;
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
        vec3 hdr = min(texture2D(uSkyMap, uv).rgb, vec3(5.0));
        vec3 azureSky = mix(uHorizonColor, uZenithColor, pow(clamp(d.y, 0.0, 1.0), 0.55));
        return mix(hdr, azureSky, 0.42);
      }

      void main() {
        vec3 toFrag = vWorldPos - cameraPosition;
        float dist = length(toFrag);
        vec3 viewDir = toFrag / max(dist, 0.0001);

        // Dual-scale scrolling Mediterranean sea ripples
        vec2 p1 = vWorldPos.xz * 0.15 + vec2(uTime * 0.40, uTime * 0.24);
        vec2 p2 = vWorldPos.xz * 0.40 + vec2(-uTime * 0.30, uTime * 0.52);
        float eps = 0.20;
        float h0 = vnoise(p1) * 0.62 + vnoise(p2) * 0.38;
        float hx = vnoise(p1 + vec2(eps, 0.0)) * 0.62 + vnoise(p2 + vec2(eps, 0.0)) * 0.38;
        float hz = vnoise(p1 + vec2(0.0, eps)) * 0.62 + vnoise(p2 + vec2(0.0, eps)) * 0.38;
        float detailFade = exp(-dist * 0.0020);
        vec3 N = normalize(vec3((h0 - hx) * 1.25 * detailFade, 1.0, (h0 - hz) * 1.25 * detailFade));

        vec3 V = -viewDir;
        vec3 L = normalize(uSunDir);
        float NoV = max(dot(N, V), 0.0);
        float fresnel = 0.03 + 0.97 * pow(1.0 - NoV, 4.5);

        vec3 R = reflect(viewDir, N);
        R.y = max(R.y, 0.02);
        vec3 skyRefl = sampleSky(R);

        // Vivid Tyrrhenian Sapphire -> Luminous Amalfi Cove Turquoise
        vec3 deepSapphire = vec3(0.014, 0.115, 0.295);
        vec3 coveTurquoise = vec3(0.025, 0.38, 0.44);
        // Coastal shelf near the Amalfi road (-X side around x = -15..-110) glows bright turquoise!
        float coastProx = smoothstep(-280.0, -18.0, vWorldPos.x) * smoothstep(520.0, 90.0, abs(vWorldPos.z));
        vec3 waterCol = mix(deepSapphire, coveTurquoise, clamp(coastProx * 0.78, 0.0, 0.82));
        // Sunlit emerald-turquoise subsurface crest scatter
        waterCol += vec3(0.02, 0.24, 0.24) * max(vWaveH, 0.0) * (0.45 + 0.55 * max(dot(viewDir, L), 0.0));

        // Crisp sparkling sun glitter path across wave facets
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 380.0) * 4.8;
        float specBroad = pow(max(dot(N, H), 0.0), 34.0) * 0.32;
        vec3 sunGlint = uSunColor * (specTight + specBroad);

        // Animated whitecaps + frothy shoreline cove foam near coastal rocks
        float foamNoise = vnoise(vWorldPos.xz * 0.24 + vec2(uTime * 0.22, -uTime * 0.16));
        float crestFoam = smoothstep(0.64, 0.86, foamNoise + vWaveH * 0.35) * 0.28 * detailFade;
        float shoreLineFoam = smoothstep(-70.0, -14.0, vWorldPos.x) * smoothstep(0.42, 0.72, foamNoise) * 0.52 * detailFade;

        // Keep vibrant sapphire/turquoise body color dominant while reflecting sky cleanly at grazing angles
        vec3 col = mix(waterCol, skyRefl, clamp(fresnel * 0.68 + 0.06, 0.0, 0.85)) + sunGlint;
        col = mix(col, vec3(0.92, 0.96, 0.98), clamp(crestFoam + shoreLineFoam, 0.0, 0.75));

        // Seamless Mediterranean coastal horizon mist
        float fogAmt = 1.0 - exp(-dist * uFogDensity * 1.02);
        float horizonDissolve = smoothstep(460.0, 1320.0, dist);
        fogAmt = max(fogAmt, horizonDissolve);
        float sunScatter = pow(max(dot(viewDir, L), 0.0), 7.0);
        vec3 aerialCol = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.55);
        col = mix(col, aerialCol, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(min(col, vec3(8.5)), 1.0);
      }
    `,
    depthWrite: true,
  });
}

/**
 * Refined 3D Interior-Mapping Parallax Window Shader for Circuito Notturno skyscrapers & shopfronts.
 * Crisp architectural window bays (2.2m x 2.75m), recessed vertical mullions, curtains, and varied Kelvin interiors.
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
        vec3 V = toFrag / max(dist, 0.0001);

        // Refined human-scale skyscraper curtain-wall window bays (2.2m wide x 2.75m floor height)
        vec2 cellSize = vec2(2.2, 2.75);
        vec2 grid = vUv / cellSize;
        vec2 cellId = floor(grid);
        vec2 cellUv = fract(grid);

        // Crisp anodized aluminum mullions, concrete spandrel band, and fine center transom
        float frameX = step(0.09, cellUv.x) * step(cellUv.x, 0.91);
        float frameY = step(0.18, cellUv.y) * step(cellUv.y, 0.88);
        float midMullion = smoothstep(0.018, 0.026, abs(cellUv.x - 0.5));
        float isGlass = frameX * frameY * midMullion;

        float seed = hash21(cellId + floor(vWorldPos.xz * 0.05));
        float seed2 = hash21(cellId * 1.7 + vec2(9.1, 3.7));
        float litProb = step(0.44, seed); // ~56% realistic night occupancy so contrast stays dramatic

        vec3 rayTS = vec3(dot(V, T), dot(V, B), dot(V, -N));
        rayTS.z = max(rayTS.z, 0.14);

        vec3 pos = vec3(cellUv.x, cellUv.y, 0.0);
        vec3 invRay = 1.0 / (rayTS + vec3(1e-5));
        vec3 tMax = vec3(
          (rayTS.x > 0.0 ? 1.0 - pos.x : -pos.x) * invRay.x,
          (rayTS.y > 0.0 ? 1.0 - pos.y : -pos.y) * invRay.y,
          1.2 * invRay.z
        );
        float tHit = min(min(tMax.x, tMax.y), tMax.z);
        vec3 hit = pos + rayTS * tHit;

        vec3 roomCol = vec3(0.018, 0.024, 0.038);
        if (litProb > 0.5) {
          vec3 warmApt = vec3(1.32, 0.88, 0.46);
          vec3 coolOff = vec3(0.80, 0.98, 1.24);
          vec3 studioCyan = vec3(0.36, 0.96, 1.18);
          vec3 accentWarm = vec3(1.22, 0.58, 0.38);
          vec3 lightTint = seed2 < 0.52 ? warmApt : (seed2 < 0.82 ? coolOff : (seed2 < 0.92 ? studioCyan : accentWarm));
          float intensity = 0.48 + 0.72 * hash21(cellId + vec2(4.1, 8.3));

          float isCeil = step(0.98, hit.y);
          float isFloor = step(hit.y, 0.02);
          float isBack = step(1.18, hit.z);

          float lampPatch = smoothstep(0.38, 0.12, length(hit.xz - vec2(0.5, 0.55)));
          vec3 wallShade = mix(vec3(0.28, 0.28, 0.32), vec3(0.50, 0.48, 0.46), hit.y);
          float furn = step(hit.y, 0.30 + 0.12 * sin(hit.x * 12.0 + seed * 6.0));
          wallShade *= mix(1.0, 0.38, furn * isBack);

          roomCol = wallShade * lightTint * intensity;
          roomCol += isCeil * lightTint * (0.58 + lampPatch * 1.32) * intensity;
          roomCol *= mix(1.0, 0.32, isFloor);
          roomCol *= mix(1.0, 0.52, clamp(hit.z / 1.2, 0.0, 1.0));

          float blindH = 0.54 + 0.34 * fract(seed * 13.7);
          if (cellUv.y > blindH && seed2 < 0.65) {
            float slats = 0.72 + 0.28 * sin(cellUv.y * 95.0);
            roomCol = mix(roomCol * 0.22, lightTint * 0.44 * slats, 0.78);
          }
        }

        float NoV = max(dot(N, -V), 0.0);
        float fresnel = 0.07 + 0.88 * pow(1.0 - NoV, 4.0);
        vec3 R = reflect(V, N);
        float phi = atan(R.z, R.x);
        float theta = acos(clamp(R.y, -1.0, 1.0));
        vec2 skyUv = vec2(phi / 6.2831853 + 0.5, 1.0 - theta / 3.14159265);
        vec3 glassRefl = min(texture2D(uSkyMap, skyUv).rgb, vec3(2.8)) * 0.85 + vec3(0.05, 0.09, 0.16);

        vec3 glassFinal = mix(roomCol, glassRefl, fresnel * 0.65);
        vec3 frameCol = vec3(0.038, 0.045, 0.062) + vec3(0.018, 0.028, 0.046) * fresnel;
        vec3 col = mix(frameCol, glassFinal, isGlass);

        float fogAmt = 1.0 - exp(-dist * uFogDensity);
        col = mix(col, uHorizonColor, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(min(col, vec3(6.0)), 1.0);
      }
    `,
  });
}

/**
 * Seamless HDR sky dome with crisp azure-to-golden coastal atmosphere (or deep midnight skyline)
 * synchronized seamlessly with aerial perspective horizon mist (zero horizon seam).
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

        // Crisp atmospheric gradient blended cleanly with real Poly Haven Pure Sky clouds & sun disc
        float elev = clamp(d.y, 0.0, 1.0);
        vec3 gradSky = mix(uHorizonColor, uZenithColor, pow(elev, 0.52));
        float sunGlow = pow(max(dot(d, normalize(uSunDir)), 0.0), 10.0);
        gradSky += uHorizonSunColor * sunGlow * 0.42;
        vec3 sky = mix(hdr, gradSky, 0.28);

        // Smooth horizon mist band matching terrain & ocean fog exactly (zero hard seam!)
        float horizonBand = exp(-abs(d.y) * 14.0);
        float belowHorizon = smoothstep(0.015, -0.09, d.y);
        float sunScatter = pow(max(dot(d, normalize(uSunDir)), 0.0), 7.0);
        vec3 atmoHorizon = mix(uHorizonColor, uHorizonSunColor, sunScatter * 0.55);
        vec3 col = mix(sky, atmoHorizon, max(horizonBand * 0.55, belowHorizon));

        gl_FragColor = vec4(min(col, vec3(9.0)), 1.0);
      }
    `,
  });
}
