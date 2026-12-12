import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TrackSpline, buildSpatialClusteredInstances } from './trackBuilder.js';
import {
  createEnvironmentUniforms,
  createCoastalTerrainMaterial,
  createDryRoadMaterial,
  createOceanMaterial,
  createSkyDomeMaterial,
  patchAtmosphericHorizon,
  patchFoliageWindAndSSS,
} from '../shaders/environmentShaders.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth 2D value noise for coastal topography
function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z) {
  return (
    noise2(x, z) * 0.52 +
    noise2(x * 2.03 + 11.4, z * 2.03 - 7.1) * 0.28 +
    noise2(x * 4.11 - 3.7, z * 4.11 + 19.2) * 0.14 +
    noise2(x * 8.2, z * 8.2) * 0.06
  );
}

// Amalfi / Italian Coastal Circuit (~2.35 km) — wide sweeping coastal corniche + uphill villa hairpin + olive grove S-bends
const COASTAL_NODES = [
  { x: 0, y: 12.0, z: -160, w: 13.5, bank: 0.0 },       // Harbor Pit Straight Start
  { x: 0, y: 12.0, z: -20, w: 13.5, bank: 0.0 },        // Start/Finish Gantry
  { x: 4, y: 12.6, z: 120, w: 13.0, bank: 0.02 },       // Fast Coastal Approach
  { x: 48, y: 15.8, z: 245, w: 12.5, bank: 0.06 },      // Sweeping Sea-Cliff Right
  { x: 145, y: 20.5, z: 320, w: 12.2, bank: 0.05 },     // Belvedere Cliffside Corniche
  { x: 255, y: 27.0, z: 295, w: 12.2, bank: -0.04 },    // Uphill Villa Terrace Climb
  { x: 325, y: 34.0, z: 205, w: 12.8, bank: -0.06 },    // Belvedere Hairpin Entry
  { x: 290, y: 37.5, z: 105, w: 12.5, bank: -0.05 },    // Belvedere Hairpin Exit
  { x: 200, y: 35.0, z: 75, w: 12.0, bank: 0.04 },      // Umbrella Pine S-Bend 1
  { x: 155, y: 31.5, z: -10, w: 12.0, bank: -0.05 },    // Olive Grove S-Bend 2
  { x: 225, y: 27.5, z: -95, w: 12.0, bank: 0.05 },     // Limestone Ridge Cut
  { x: 265, y: 22.0, z: -205, w: 12.4, bank: 0.06 },    // Fast Downhill Sweeper
  { x: 190, y: 16.5, z: -310, w: 12.5, bank: 0.05 },    // Cove Viaduct Curve
  { x: 80, y: 13.2, z: -325, w: 12.8, bank: 0.03 },     // Harbor Return Bend
  { x: 6, y: 12.0, z: -255, w: 13.2, bank: 0.01 },      // Final Corner onto Pit Straight
];

/**
 * Builds an authentic Italian hillside villa with stepped volumes, pitched terracotta roof,
 * overhanging eaves, timber rafters, recessed window reveals with green/wood shutters, and stone plinth.
 */
function buildItalianVillaBuffers(cx, cy, cz, yaw, scale, rng, buckets) {
  const pushBox = (bucket, sx, sy, sz, lx, ly, lz, rx = 0, ry = 0, rz = 0) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
    const localM = new THREE.Matrix4().compose(new THREE.Vector3(lx, ly, lz), q, new THREE.Vector3(1, 1, 1));
    const worldM = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(scale, scale, scale)
    );
    m.multiplyMatrices(worldM, localM);
    g.applyMatrix4(m);
    buckets[bucket].push(g.index ? g.toNonIndexed() : g);
  };

  // Gabled pitched roof wedge (real hip/gable roof massing with overhanging eaves)
  const pushGableRoof = (w, h, d, lx, ly, lz) => {
    const hw = w * 0.5 + 0.45;
    const hd = d * 0.5 + 0.45;
    // Left & right sloped roof slabs (thick terracotta tiles)
    const slopeLen = Math.hypot(hw, h);
    const slopeAng = Math.atan2(h, hw);
    pushBox('roof', slopeLen, 0.24, d + 0.9, lx - hw * 0.5, ly + h * 0.5, lz, 0, 0, slopeAng);
    pushBox('roof', slopeLen, 0.24, d + 0.9, lx + hw * 0.5, ly + h * 0.5, lz, 0, 0, -slopeAng);
    // Ridge cap beam
    pushBox('roof', 0.32, 0.28, d + 0.95, lx, ly + h + 0.06, lz);
    // Triangular gable end walls (built cleanly as extruded prism)
    const shape = new THREE.Shape();
    shape.moveTo(-w * 0.5, 0);
    shape.lineTo(w * 0.5, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    gableGeo.translate(0, 0, -d * 0.5);
    const localM = new THREE.Matrix4().makeTranslation(lx, ly, lz);
    const worldM = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(scale, scale, scale)
    );
    gableGeo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(worldM, localM));
    buckets[stuccoKey].push(gableGeo.index ? gableGeo.toNonIndexed() : gableGeo);
  };

  const stuccoChoices = ['stuccoCream', 'stuccoOchre', 'stuccoTerracotta'];
  const stuccoKey = stuccoChoices[Math.floor(rng() * stuccoChoices.length)];
  const shutterKey = rng() > 0.35 ? 'shutterGreen' : 'shutterWood';

  const mainW = 7.4 + rng() * 3.0;
  const mainD = 6.2 + rng() * 2.2;
  const floors = rng() > 0.45 ? 3 : 2;
  const mainH = floors * 3.1;

  // Warm terraced limestone foundation plinth anchored cleanly into hillside slope
  pushBox('stone', mainW + 0.45, 4.6, mainD + 0.45, 0, -2.0, 0);
  // Main stucco villa volume
  pushBox(stuccoKey, mainW, mainH, mainD, 0, mainH * 0.5 + 0.3, 0);
  // Cornice trim & balcony terrace ledge
  pushBox('trim', mainW + 0.4, 0.28, mainD + 0.4, 0, mainH + 0.28, 0);
  pushBox('trim', mainW + 0.3, 0.2, mainD + 0.3, 0, 3.3, 0);
  // Pitched terracotta gable roof
  pushGableRoof(mainW, 1.9 + rng() * 0.6, mainD, 0, mainH + 0.3, 0);

  // Secondary stepped side wing or Mediterranean loggia tower for authentic silhouette
  const sideSign = rng() > 0.5 ? 1 : -1;
  const wingW = 4.2 + rng() * 1.4;
  const wingD = mainD * 0.78;
  const wingH = mainH * (rng() > 0.5 ? 0.68 : 1.18);
  const wx = sideSign * (mainW * 0.5 + wingW * 0.38);
  pushBox('stone', wingW + 0.35, 4.6, wingD + 0.35, wx, -2.0, 0.3);
  pushBox(stuccoKey, wingW, wingH, wingD, wx, wingH * 0.5 + 0.3, 0.3);
  pushGableRoof(wingW, 1.35, wingD, wx, wingH + 0.3, 0.3);

  // Recessed shuttered windows across front & back facades
  for (let f = 0; f < floors; f++) {
    const wy = 1.85 + f * 3.05;
    const cols = 3;
    for (let c = 0; c < cols; c++) {
      const fx = ((c / (cols - 1)) - 0.5) * (mainW - 2.2);
      for (const zSide of [-1, 1]) {
        const fz = zSide * (mainD * 0.5 + 0.02);
        // Dark window recess glass
        pushBox('windowDark', 0.95, 1.48, 0.12, fx, wy, fz);
        // Stone sill
        pushBox('trim', 1.24, 0.14, 0.24, fx, wy - 0.78, fz + zSide * 0.06);
        // Left & right open louvered shutters
        pushBox(shutterKey, 0.44, 1.52, 0.08, fx - 0.72, wy, fz + zSide * 0.05);
        pushBox(shutterKey, 0.44, 1.52, 0.08, fx + 0.72, wy, fz + zSide * 0.05);
      }
    }
  }
}

/**
 * Builds the Pit Complex, Mediterranean Grandstands, and Start/Finish Gantry on the Harbor Straight.
 */
function buildCoastalPitAndGantry(spline, textures, envU) {
  const group = new THREE.Group();
  const s0 = spline.sampleAtS(0);
  const basis0 = new THREE.Matrix4().makeBasis(s0.right, s0.up, s0.tangent);

  // Overhead Start/Finish Timing Gantry with 5 Race Start Lights
  const gantry = new THREE.Group();
  gantry.position.copy(s0.pos);
  gantry.quaternion.setFromRotationMatrix(basis0);

  const steelMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.42, metalness: 0.75 }),
    envU
  );
  const accentMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0xb0131e, roughness: 0.38, metalness: 0.3 }),
    envU
  );
  const halfSpan = s0.halfWidth + 2.4;

  const pillarGeo = new THREE.BoxGeometry(0.65, 8.2, 0.9);
  const pL = new THREE.Mesh(pillarGeo, steelMat);
  pL.position.set(-halfSpan, 4.1, 0);
  pL.castShadow = true;
  const pR = new THREE.Mesh(pillarGeo, steelMat);
  pR.position.set(halfSpan, 4.1, 0);
  pR.castShadow = true;

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 1.2, 1.5, 1.6), steelMat);
  bridge.position.set(0, 7.6, 0);
  bridge.castShadow = true;

  // Italian Tricolore & Costiera d'Oro banner fascia
  const bannerC = document.createElement('canvas');
  bannerC.width = 1024;
  bannerC.height = 192;
  const ctx = bannerC.getContext('2d');
  ctx.fillStyle = '#15181d';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = '#008c45';
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillStyle = '#f4f5f0';
  ctx.fillRect(0, 14, 1024, 10);
  ctx.fillStyle = '#cd212a';
  ctx.fillRect(0, 24, 1024, 14);
  ctx.fillStyle = '#f5efe6';
  ctx.font = '700 66px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText("COSTIERA D'ORO  •  ITALIA", 512, 118);

  const bannerTex = new THREE.CanvasTexture(bannerC);
  bannerTex.colorSpace = THREE.SRGBColorSpace;
  const bannerMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.5, metalness: 0.1 }),
    envU
  );
  bannerMat.userData.ownedTextures = [bannerTex];
  const signF = new THREE.Mesh(new THREE.PlaneGeometry(halfSpan * 1.85, 1.32), bannerMat);
  signF.position.set(0, 7.6, -0.82);
  signF.rotation.y = Math.PI;
  const signB = new THREE.Mesh(new THREE.PlaneGeometry(halfSpan * 1.85, 1.32), bannerMat);
  signB.position.set(0, 7.6, 0.82);

  // 5 Dynamic Start-Countdown Signal Pods
  const startLightMats = [];
  for (let i = 0; i < 5; i++) {
    const lm = new THREE.MeshStandardMaterial({
      color: 0x220808,
      emissive: 0x000000,
      emissiveIntensity: 3.2,
      roughness: 0.25,
    });
    startLightMats.push(lm);
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 16), lm);
    pod.rotation.x = Math.PI / 2;
    pod.position.set((i - 2) * 1.15, 6.45, -0.84);
    gantry.add(pod);
  }

  gantry.add(pL, pR, bridge, signF, signB);
  group.add(gantry);

  // Arched Italian Pit Pavilion & Tiered Grandstand along left side of straight (s = totalLength - 110 .. 45)
  const pitS = spline.sampleAtS(spline.totalLength - 42);
  const pitGroup = new THREE.Group();
  pitGroup.position.copy(pitS.pos).addScaledVector(pitS.right, -(pitS.halfWidth + 9.5));
  pitGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(pitS.right, pitS.up, pitS.tangent));

  const stuccoMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xe6d4bc,
      map: textures.plaster.map,
      normalMap: textures.plaster.normalMap,
      roughnessMap: textures.plaster.roughnessMap,
      roughness: 0.86,
    }),
    envU
  );
  const roofMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xb55939,
      map: textures.roof.map,
      normalMap: textures.roof.normalMap,
      roughnessMap: textures.roof.roughnessMap,
      roughness: 0.82,
    }),
    envU
  );
  const stoneMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xcbc2b4,
      map: textures.stone.map,
      normalMap: textures.stone.normalMap,
      roughnessMap: textures.stone.roughnessMap,
      roughness: 0.9,
    }),
    envU
  );

  // Pit garage body + overhanging veranda + terracotta pitched canopy + garage bays
  const pitBase = new THREE.Mesh(new THREE.BoxGeometry(10.5, 5.2, 68), stuccoMat);
  pitBase.position.set(-2.5, 2.6, 0);
  pitBase.castShadow = true;
  pitBase.receiveShadow = true;
  pitGroup.add(pitBase);

  const pitRoof = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.5, 70), roofMat);
  pitRoof.position.set(-1.8, 5.6, 0);
  pitRoof.rotation.z = -0.14;
  pitRoof.castShadow = true;
  pitGroup.add(pitRoof);

  // Stone garage pillars & dark recessed bays
  const bayMat = new THREE.MeshStandardMaterial({ color: 0x181a20, roughness: 0.8 });
  for (let b = -3; b <= 3; b++) {
    const z = b * 9.0;
    const bay = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 6.4), bayMat);
    bay.position.set(2.8, 1.8, z);
    pitGroup.add(bay);
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.9, 5.2, 1.1), stoneMat);
    col.position.set(3.4, 2.6, z + 4.5);
    col.castShadow = true;
    pitGroup.add(col);
  }
  // Upper VIP terrace balustrade
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.05, 68), accentMat);
  rail.position.set(3.5, 5.9, 0);
  pitGroup.add(rail);

  group.add(pitGroup);

  return { group, startLightMats };
}

/**
 * Builds the entire Costiera d'Oro Amalfi Golden-Hour Coastal Circuit.
 */
export async function buildCoastalTrack(assetManager, renderer) {
  const trackRoot = new THREE.Group();
  trackRoot.name = 'CoastalTrackRoot';

  const spline = new TrackSpline(COASTAL_NODES, 960);

  const envU = createEnvironmentUniforms({
    sunDir: [0.62, 0.36, 0.69],
    sunColor: 0xffcc88,
    horizonColor: 0xdfb292,
    horizonSunColor: 0xffc07a,
    zenithColor: 0x356499,
    fogDensity: 0.00115,
    fogHeightFalloff: 0.015,
    waterLevel: -8.0,
  });

  // Load real Poly Haven CC0 HDRI, PBR texture sets, 3D cliff/boulder/shrub scans, and organic Mediterranean trees in parallel
  const [
    hdriBundle,
    trackSet,
    detailSet,
    concreteSet,
    grassSet,
    cliffSet,
    sandSet,
    plasterSet,
    roofSet,
    stoneSet,
    pineGlb,
    cypressGlb,
    oliveGlb,
    cliffScanGlb,
    coastRocksGlb,
    boulderGlb,
    namaBoulderGlb,
    shrubGlb,
    grassTuftGlb,
  ] = await Promise.all([
    assetManager.loadHdriEnvironment('./assets/env/hdri/venice_sunset_2k.hdr'),
    assetManager.loadPbrSet('asphalt_track', 2, 1),
    assetManager.loadPbrSet('asphalt_02', 1, 1),
    assetManager.loadPbrSet('concrete_layers_02', 1, 1),
    assetManager.loadPbrSet('aerial_grass_rock', 1, 1),
    assetManager.loadPbrSet('rock_face_03', 1, 1),
    assetManager.loadPbrSet('coast_sand_rocks_02', 1, 1),
    assetManager.loadPbrSet('painted_plaster_wall', 2, 2),
    assetManager.loadPbrSet('clay_roof_tiles', 3, 3),
    assetManager.loadPbrSet('rustic_stone_wall_02', 2, 2),
    assetManager.loadGLB('./assets/env/foliage/umbrella_pine.glb'),
    assetManager.loadGLB('./assets/env/foliage/italian_cypress.glb'),
    assetManager.loadGLB('./assets/env/foliage/coastal_olive.glb'),
    assetManager.loadGLB('./assets/env/models/coastal_cliff_04.glb'),
    assetManager.loadGLB('./assets/env/models/coast_rocks_01.glb'),
    assetManager.loadGLB('./assets/env/models/boulder_01.glb'),
    assetManager.loadGLB('./assets/env/models/namaqualand_boulder_02.glb'),
    assetManager.loadGLB('./assets/env/models/shrub_sorrel_01.glb'),
    assetManager.loadGLB('./assets/env/models/grass_bermuda_01.glb'),
  ]);

  // Configure scene HDRI IBL + golden-hour sunlight illuminating car flanks & coastal cliffs
  renderer.scene.environment = hdriBundle.envMap;
  renderer.scene.background = null; // Seamless custom sky dome matches atmospheric horizon haze
  renderer.configureLighting({
    sunColor: 0xffd096,
    sunIntensity: 3.45,
    sunDirection: envU.uSunDir.value,
    hemiSky: 0xffe0bc,
    hemiGround: 0x45584a,
    hemiIntensity: 0.92,
    exposure: 1.08,
    bloomStrength: 0.26,
    bloomThreshold: 1.18,
    bloomRadius: 0.52,
    envIntensity: 1.52,
  });

  // 1. Seamless Atmospheric Sky Dome
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(1350, 40, 24),
    createSkyDomeMaterial(hdriBundle.skyTexture, envU, 1.08)
  );
  skyDome.frustumCulled = false;
  trackRoot.add(skyDome);

  // 2. Sculpted Mediterranean Coastal Terrain Heightfield (cleanly recessed beneath roadbed!)
  const terrainSize = 1500;
  const terrainSegs = 200;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs);
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position;

  const sampleCoastalTerrainHeight = (wx, wz, forProp = false) => {
    const c = spline.findClosest(wx, wz, -1);
    const distFromCenter = Math.hypot(wx - c.pos.x, wz - c.pos.z);

    // Coastal macro gradient: East (+X) rises into Amalfi limestone ridges; West (-X) plunges into the Tyrrhenian Sea!
    const inlandSlope = THREE.MathUtils.clamp((wx + 32) / 250, -1.2, 2.3);
    const ridgeNoise = fbm(wx * 0.0055, wz * 0.0055);
    const cragNoise = fbm(wx * 0.017 + 7.3, wz * 0.017 - 4.1);
    let natY = -10.5 + inlandSlope * 52.0 + ridgeNoise * 44.0 + (cragNoise - 0.5) * 12.0;
    if (wx < -20) {
      const seaPull = THREE.MathUtils.smoothstep(-wx, 20, 145);
      natY = THREE.MathUtils.lerp(natY, -16.0 - ridgeNoise * 5.0, seaPull);
    }
    // Scenic distant Amalfi headland across the bay
    const headlandDist = Math.hypot(wx + 520, wz - 380);
    if (headlandDist < 340) {
      const hl = Math.pow(1 - headlandDist / 340, 1.8) * (72 + ridgeNoise * 42);
      natY = Math.max(natY, -12 + hl);
    }

    // Strict depressed roadbed trench (guarantees coarse terrain quads NEVER poke through the asphalt road!)
    const trenchOuter = c.halfWidth + 10.5;
    if (distFromCenter < trenchOuter + 28) {
      const trenchY = c.surfaceY - (forProp ? 0.35 : 1.55);
      if (distFromCenter <= trenchOuter) {
        return trenchY;
      }
      const t = THREE.MathUtils.smoothstep(distFromCenter, trenchOuter, trenchOuter + 28);
      return THREE.MathUtils.lerp(trenchY, natY, t);
    }
    return natY;
  };

  for (let i = 0; i < tPos.count; i++) {
    const vx = tPos.getX(i) + 120;
    const vz = tPos.getZ(i) + 10;
    tPos.setX(i, vx);
    tPos.setZ(i, vz);
    tPos.setY(i, sampleCoastalTerrainHeight(vx, vz, false));
  }
  terrainGeo.computeVertexNormals();
  const terrainMat = createCoastalTerrainMaterial({ grassSet, cliffSet, sandSet }, envU);
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  trackRoot.add(terrainMesh);

  // Seamless curved roadside verge embankment skirt bridging road edge cleanly down into terrain trench
  {
    const n = spline.sampleCount;
    const vergeGeos = [];
    const skirtProfile = [
      [0.0, -0.05],
      [2.1, -0.08],
      [5.5, -0.55],
      [11.5, -1.75],
    ];
    for (const side of [-1, 1]) {
      const pos = [], uvs = [], idx = [];
      for (let i = 0; i <= n; i++) {
        const smp = spline.samples[i % n];
        for (let p = 0; p < skirtProfile.length; p++) {
          const lat = side * (smp.halfWidth + skirtProfile[p][0]);
          const h = skirtProfile[p][1];
          pos.push(
            smp.pos.x + smp.right.x * lat + smp.up.x * h,
            smp.pos.y + smp.right.y * lat + smp.up.y * h,
            smp.pos.z + smp.right.z * lat + smp.up.z * h
          );
          uvs.push(p / (skirtProfile.length - 1), i * 0.25);
        }
      }
      for (let i = 0; i < n; i++) {
        for (let p = 0; p < skirtProfile.length - 1; p++) {
          const a = i * skirtProfile.length + p;
          const b = a + 1;
          const c = a + skirtProfile.length;
          const d = c + 1;
          if (side > 0) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
      const vg = new THREE.BufferGeometry();
      vg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      vg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      vg.setIndex(idx);
      vg.computeVertexNormals();
      vergeGeos.push(vg);
    }
    const vergeMesh = new THREE.Mesh(mergeGeometries(vergeGeos, false), terrainMat);
    vergeGeos.forEach((g) => g.dispose());
    vergeMesh.receiveShadow = true;
    trackRoot.add(vergeMesh);
  }

  // 3. Animated Mediterranean Ocean Plane
  const oceanGeo = new THREE.PlaneGeometry(2500, 2500, 110, 110);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMesh = new THREE.Mesh(oceanGeo, createOceanMaterial(envU, hdriBundle.skyTexture));
  oceanMesh.position.set(-140, envU.uWaterLevel.value, 20);
  trackRoot.add(oceanMesh);

  // 4. Photoscanned Dry Asphalt Road + 3D Profiled Red/White Kerbs + Grid Markings
  const roadMat = createDryRoadMaterial({ trackSet, detailSet }, envU);
  trackRoot.add(spline.buildRoadMesh(roadMat));
  trackRoot.add(spline.buildProfiledKerbs(0xc4202b, 0xedeae2, concreteSet, envU, patchAtmosphericHorizon));
  trackRoot.add(spline.buildStartGridMarkings());

  // 5. Coastal Stone Retaining Sea-Walls & Steel Guardrails along cliff drop-offs
  const wallGeos = [];
  const railGeos = [];
  const postGeos = [];
  const nSmp = spline.sampleCount;
  for (let i = 0; i < nSmp; i += 2) {
    const a = spline.samples[i];
    const b = spline.samples[(i + 2) % nSmp];
    for (const side of [-1, 1]) {
      const lat = side * (a.halfWidth + 1.55);
      const midX = (a.pos.x + b.pos.x) * 0.5 + a.right.x * lat;
      const midZ = (a.pos.z + b.pos.z) * 0.5 + a.right.z * lat;
      const outX = midX + a.right.x * side * 6.0;
      const outZ = midZ + a.right.z * side * 6.0;
      const groundOut = sampleCoastalTerrainHeight(outX, outZ);
      const segLen = a.pos.distanceTo(b.pos) + 0.12;
      const yaw = Math.atan2(a.tangent.x, a.tangent.z);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);

      if (groundOut < a.pos.y - 1.6) {
        // Seaward drop-off -> authentic Amalfi rustic stone parapet sea-wall!
        const g = new THREE.BoxGeometry(0.65, 2.9, segLen);
        g.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(midX, a.pos.y - 0.55, midZ),
            q,
            new THREE.Vector3(1, 1, 1)
          )
        );
        wallGeos.push(g);
      } else {
        // Inland cliff/shoulder -> clean galvanized W-beam motorsport guardrail
        const g = new THREE.BoxGeometry(0.16, 0.34, segLen);
        g.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(midX, a.pos.y + 0.62, midZ),
            q,
            new THREE.Vector3(1, 1, 1)
          )
        );
        railGeos.push(g);
        if (i % 6 === 0) {
          const pg = new THREE.BoxGeometry(0.14, 0.95, 0.14);
          pg.applyMatrix4(
            new THREE.Matrix4().compose(
              new THREE.Vector3(midX + a.right.x * side * 0.14, a.pos.y + 0.36, midZ + a.right.z * side * 0.14),
              q,
              new THREE.Vector3(1, 1, 1)
            )
          );
          postGeos.push(pg);
        }
      }
    }
  }
  const stoneWallMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xd0c6b5,
      map: stoneSet.map,
      normalMap: stoneSet.normalMap,
      roughnessMap: stoneSet.roughnessMap,
      roughness: 0.9,
    }),
    envU
  );
  const railMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0xb6bdc4, roughness: 0.44, metalness: 0.72 }),
    envU
  );
  if (wallGeos.length) {
    const m = new THREE.Mesh(mergeGeometries(wallGeos, false), stoneWallMat);
    wallGeos.forEach((g) => g.dispose());
    m.castShadow = true;
    m.receiveShadow = true;
    trackRoot.add(m);
  }
  if (railGeos.length) {
    const m = new THREE.Mesh(mergeGeometries([...railGeos, ...postGeos], false), railMat);
    railGeos.forEach((g) => g.dispose());
    postGeos.forEach((g) => g.dispose());
    m.castShadow = true;
    m.receiveShadow = true;
    trackRoot.add(m);
  }

  // 6. Pit Pavilion & Start/Finish Timing Gantry
  const { group: pitGroup, startLightMats } = buildCoastalPitAndGantry(
    spline,
    { plaster: plasterSet, roof: roofSet, stone: stoneSet },
    envU
  );
  trackRoot.add(pitGroup);

  // 7. Authentic Italian Hillside Villas (terraced overlooking Belvedere hairpin & harbor cliffs)
  const rng = mulberry32(42069);
  const villaBuckets = {
    stuccoCream: [],
    stuccoOchre: [],
    stuccoTerracotta: [],
    roof: [],
    stone: [],
    trim: [],
    shutterGreen: [],
    shutterWood: [],
    windowDark: [],
  };

  const villaSpots = [];
  for (let i = 0; i < nSmp; i += 28) {
    const smp = spline.samples[i];
    // Skip pit straight where pit complex sits
    if (i < 42 || i > nSmp - 55) continue;
    const side = smp.pos.x > 160 ? (rng() > 0.45 ? 1 : -1) : 1; // Favor inland hillside terraces
    const dist = smp.halfWidth + 16 + rng() * 24;
    const vx = smp.pos.x + smp.right.x * side * dist;
    const vz = smp.pos.z + smp.right.z * side * dist;
    const vy = sampleCoastalTerrainHeight(vx, vz);
    if (vy < 2.0) continue; // Keep villas above shoreline cliffs
    // Ensure clear of road everywhere
    const chk = spline.findClosest(vx, vz, i);
    if (Math.abs(chk.lateral) < chk.halfWidth + 12) continue;
    const yaw = Math.atan2(smp.pos.x - vx, smp.pos.z - vz) + (rng() - 0.5) * 0.4;
    const sc = 0.85 + rng() * 0.38;
    buildItalianVillaBuffers(vx, vy, vz, yaw, sc, rng, villaBuckets);
    villaSpots.push({ x: vx, z: vz, r: 12 * sc });
  }

  const villaMats = {
    stuccoCream: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xf0e4cf, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.86 }), envU),
    stuccoOchre: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xe2b778, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.86 }), envU),
    stuccoTerracotta: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xd68866, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.86 }), envU),
    roof: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xb25132, map: roofSet.map, normalMap: roofSet.normalMap, roughness: 0.82 }), envU),
    stone: stoneWallMat,
    trim: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xddd4c5, roughness: 0.8 }), envU),
    shutterGreen: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x2d4f38, roughness: 0.72 }), envU),
    shutterWood: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.78 }), envU),
    windowDark: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x161d26, roughness: 0.14, metalness: 0.35 }), envU),
  };
  for (const [k, geos] of Object.entries(villaBuckets)) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, villaMats[k]);
    mesh.castShadow = k !== 'windowDark';
    mesh.receiveShadow = true;
    trackRoot.add(mesh);
  }

  // 8. Spatial-Clustered Instanced Organic Mediterranean Groves & Photoscanned Cliff Boulders
  const pineMats = [];
  const cypressMats = [];
  const oliveMats = [];
  const cliffMats = [];
  const rockMats = [];
  const boulderMats = [];
  const namaBoulderMats = [];
  const shrubMats = [];
  const grassMats = [];

  const isClearOfVillas = (x, z, pad = 9) => !villaSpots.some((v) => Math.hypot(x - v.x, z - v.z) < v.r + pad);
  const dummy = new THREE.Object3D();

  // Place roadside + hillside Mediterranean trees at true botanical scale:
  // umbrella_pine (14.2m native -> 0.65..0.95x), italian_cypress (11.8m -> 0.75..1.08x), coastal_olive (6.8m -> 0.58..0.86x)
  for (let i = 0; i < nSmp; i += 4) {
    const smp = spline.samples[i];
    for (const side of [-1, 1]) {
      const count = 2;
      for (let k = 0; k < count; k++) {
        const dist = smp.halfWidth + 7.5 + (k === 0 ? rng() * 14.0 : 20.0 + rng() * 48.0);
        const tx = smp.pos.x + smp.right.x * side * dist + (rng() - 0.5) * 6;
        const tz = smp.pos.z + smp.right.z * side * dist + (rng() - 0.5) * 6;
        const ty = sampleCoastalTerrainHeight(tx, tz, true);
        if (ty < 1.2) continue;
        // Skip pit building footprint & immediate seaward horizon view beside showroom hero spot
        if (tx > 6 && tx < 30 && tz < 5 && tz > -95) continue;
        if (tx < -4 && tz > -20 && tz < 70) continue;
        const chk = spline.findClosest(tx, tz, i);
        if (Math.abs(chk.lateral) < chk.halfWidth + 6.5) continue;
        if (!isClearOfVillas(tx, tz, 5.0)) continue;

        const pick = rng();
        const baseScale = pick < 0.42 ? 0.65 + rng() * 0.30 : pick < 0.74 ? 0.72 + rng() * 0.34 : 0.56 + rng() * 0.28;
        dummy.position.set(tx, ty - 0.35, tz);
        dummy.rotation.set((rng() - 0.5) * 0.05, rng() * Math.PI * 2, (rng() - 0.5) * 0.05);
        dummy.scale.set(baseScale, baseScale * (0.94 + rng() * 0.16), baseScale);
        dummy.updateMatrix();

        if (pick < 0.42) pineMats.push(dummy.matrix.clone());
        else if (pick < 0.74) cypressMats.push(dummy.matrix.clone());
        else oliveMats.push(dummy.matrix.clone());
      }
    }
  }

  // Frame every Italian hillside villa with authentic Tuscan/Amalfi cypresses & olive trees
  for (const v of villaSpots) {
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2 + rng() * 0.6;
      const rx = v.x + Math.cos(ang) * (v.r * 0.85 + 2.5);
      const rz = v.z + Math.sin(ang) * (v.r * 0.85 + 2.5);
      const ry = sampleCoastalTerrainHeight(rx, rz, true);
      const chk = spline.findClosest(rx, rz, -1);
      if (ry < 1.2 || Math.abs(chk.lateral) < chk.halfWidth + 6.0) continue;
      const sc = k < 2 ? 0.78 + rng() * 0.28 : 0.62 + rng() * 0.22;
      dummy.position.set(rx, ry - 0.35, rz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * 1.08, sc);
      dummy.updateMatrix();
      (k < 2 ? cypressMats : oliveMats).push(dummy.matrix.clone());
    }
  }

  // Place photoscanned roadside limestone boulders (boulder_01 1.5m & namaqualand_boulder_02 2.5m native) + shrubs/grass
  for (let i = 0; i < nSmp; i += 6) {
    const smp = spline.samples[i];
    for (const side of [-1, 1]) {
      const dist = smp.halfWidth + 4.8 + rng() * 18.0;
      const rx = smp.pos.x + smp.right.x * side * dist;
      const rz = smp.pos.z + smp.right.z * side * dist;
      const ry = sampleCoastalTerrainHeight(rx, rz, true);
      const chk = spline.findClosest(rx, rz, i);
      if (Math.abs(chk.lateral) < chk.halfWidth + 4.2) continue;
      if (rx > 6 && rx < 30 && rz < 5 && rz > -95) continue;

      if (ry > smp.pos.y + 0.6 && rng() < 0.52) {
        // Real 2-4m limestone boulders along inland road cuts
        const sc = 1.2 + rng() * 1.6;
        dummy.position.set(rx, ry - 0.45, rz);
        dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
        dummy.scale.set(sc, sc * (0.85 + rng() * 0.4), sc);
        dummy.updateMatrix();
        (rng() < 0.5 ? boulderMats : namaBoulderMats).push(dummy.matrix.clone());
      } else if (ry > 1.0 && rng() < 0.6) {
        // Real photoscanned coastal shrubs & grass tufts along road edges
        const isShrub = rng() < 0.5;
        const sc = isShrub ? 2.4 + rng() * 1.4 : 1.1 + rng() * 0.7;
        dummy.position.set(rx, ry - 0.04, rz);
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        (isShrub ? shrubMats : grassMats).push(dummy.matrix.clone());
      }
    }
  }

  // Place dramatic large coastal sea-cliff formations strictly along the shoreline below & offshore (native 60–86m wide!)
  const shorelineFormations = [
    [-82, -8.5, -180, 0.45, 0.55],
    [-95, -8.8, 120, 0.8, 0.48],
    [-65, -8.5, 290, 1.4, 0.52],
    [130, -8.5, -395, 2.2, 0.58],
    [-165, -8.5, 25, 0.2, 0.75],
  ];
  for (const [cx, cy, cz, yaw, sc] of shorelineFormations) {
    dummy.position.set(cx, cy, cz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(sc, sc * 1.15, sc);
    dummy.updateMatrix();
    (sc > 0.55 ? cliffMats : rockMats).push(dummy.matrix.clone());
  }

  const patchTreeMat = (mat) => {
    const cloned = mat.clone();
    if (cloned.alphaMap || cloned.alphaTest > 0 || cloned.name === 'LeafCanopyMaterial') {
      cloned.alphaTest = 0.42;
      cloned.side = THREE.DoubleSide;
      cloned.vertexColors = true;
      patchFoliageWindAndSSS(cloned, envU, 0.24);
    } else {
      patchAtmosphericHorizon(cloned, envU);
    }
    return cloned;
  };
  const patchRockMat = (mat) => {
    const cloned = mat.clone();
    patchAtmosphericHorizon(cloned, envU);
    return cloned;
  };

  trackRoot.add(buildSpatialClusteredInstances(pineGlb.scene, pineMats, { sectorSize: 95, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(cypressGlb.scene, cypressMats, { sectorSize: 95, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(oliveGlb.scene, oliveMats, { sectorSize: 95, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(cliffScanGlb.scene, cliffMats, { sectorSize: 180, castShadow: false, receiveShadow: true, patchMat: patchRockMat }));
  trackRoot.add(buildSpatialClusteredInstances(coastRocksGlb.scene, rockMats, { sectorSize: 180, castShadow: false, receiveShadow: true, patchMat: patchRockMat }));
  trackRoot.add(buildSpatialClusteredInstances(boulderGlb.scene, boulderMats, { sectorSize: 95, castShadow: false, receiveShadow: true, patchMat: patchRockMat }));
  trackRoot.add(buildSpatialClusteredInstances(namaBoulderGlb.scene, namaBoulderMats, { sectorSize: 95, castShadow: false, receiveShadow: true, patchMat: patchRockMat }));
  trackRoot.add(buildSpatialClusteredInstances(shrubGlb.scene, shrubMats, { sectorSize: 85, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(grassTuftGlb.scene, grassMats, { sectorSize: 85, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));

  return {
    id: 'coastal',
    name: "Costiera d'Oro",
    subtitle: 'Amalfi Golden-Hour Coastal Circuit',
    isWet: false,
    gripMultiplier: 1.0,
    root: trackRoot,
    spline,
    startLightMats,
    update(dt, elapsed) {
      envU.uTime.value = elapsed;
    },
    setStartLights(redCount, greenOn) {
      for (let i = 0; i < startLightMats.length; i++) {
        if (greenOn) startLightMats[i].emissive.setHex(0x18ff55);
        else if (i < redCount) startLightMats[i].emissive.setHex(0xff1e1e);
        else startLightMats[i].emissive.setHex(0x000000);
      }
    },
  };
}
