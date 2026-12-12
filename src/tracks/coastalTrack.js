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

// Amalfi / Italian Coastal Circuit (~2.35 km) — sweeping sunlit coastal corniche, cliffside villa hairpin, lush olive S-bends
const COASTAL_NODES = [
  { x: 0, y: 12.0, z: -160, w: 13.5, bank: 0.0 },
  { x: 0, y: 12.0, z: -20, w: 13.5, bank: 0.0 },
  { x: 4, y: 12.6, z: 120, w: 13.0, bank: 0.02 },
  { x: 48, y: 15.8, z: 245, w: 12.5, bank: 0.06 },
  { x: 145, y: 20.5, z: 320, w: 12.2, bank: 0.05 },
  { x: 255, y: 27.0, z: 295, w: 12.2, bank: -0.04 },
  { x: 325, y: 34.0, z: 205, w: 12.8, bank: -0.06 },
  { x: 290, y: 37.5, z: 105, w: 12.5, bank: -0.05 },
  { x: 200, y: 35.0, z: 75, w: 12.0, bank: 0.04 },
  { x: 155, y: 31.5, z: -10, w: 12.0, bank: -0.05 },
  { x: 225, y: 27.5, z: -95, w: 12.0, bank: 0.05 },
  { x: 265, y: 22.0, z: -205, w: 12.4, bank: 0.06 },
  { x: 190, y: 16.5, z: -310, w: 12.5, bank: 0.05 },
  { x: 80, y: 13.2, z: -325, w: 12.8, bank: 0.03 },
  { x: 6, y: 12.0, z: -255, w: 13.2, bank: 0.01 },
];

/**
 * Helper to extrude a clean continuous 2D cross-section profile smoothly along a spline range.
 * Produces zero stair-stepping and razor-clean beveled edges on W-beam guardrails and stone parapet walls!
 */
function buildSplineExtrusion(spline, side, startIdx, endIdx, profilePts, uvScaleV = 0.25) {
  const n = spline.sampleCount;
  const count = endIdx - startIdx;
  if (count < 1) return null;

  const pLen = profilePts.length;
  // Cumulative perimeter distance along cross-section profile for undistorted real-world masonry UVs
  const pDist = [0];
  for (let p = 1; p < pLen; p++) {
    const dx = profilePts[p][0] - profilePts[p - 1][0];
    const dy = profilePts[p][1] - profilePts[p - 1][1];
    pDist.push(pDist[p - 1] + Math.hypot(dx, dy));
  }
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let step = 0; step <= count; step++) {
    const idx = (startIdx + step) % n;
    const smp = spline.samples[idx];
    const baseLat = side * (smp.halfWidth + 1.52);
    const vCoord = step * uvScaleV;

    for (let p = 0; p < pLen; p++) {
      const lat = baseLat + side * profilePts[p][0];
      const h = profilePts[p][1];
      positions.push(
        smp.pos.x + smp.right.x * lat + smp.up.x * h,
        smp.pos.y + smp.right.y * lat + smp.up.y * h,
        smp.pos.z + smp.right.z * lat + smp.up.z * h
      );
      uvs.push(vCoord, pDist[p] * 0.42);
    }
  }

  for (let step = 0; step < count; step++) {
    for (let p = 0; p < pLen - 1; p++) {
      const a = step * pLen + p;
      const b = a + 1;
      const c = a + pLen;
      const d = c + 1;
      if (side > 0) indices.push(a, b, c, b, d, c);
      else indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an authentic sunlit Positano / Amalfi pastel hillside villa with stepped volumes,
 * pitched terracotta roofs, limestone plinths, wrought-iron balconies, and louvered shutters.
 */
function buildItalianVillaBuffers(cx, cy, cz, yaw, scale, rng, buckets) {
  const worldM = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, cy, cz),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(scale, scale, scale)
  );

  const pushBox = (bucket, sx, sy, sz, lx, ly, lz, rx = 0, ry = 0, rz = 0) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
    const localM = new THREE.Matrix4().compose(new THREE.Vector3(lx, ly, lz), q, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(worldM, localM));
    buckets[bucket].push(g.index ? g.toNonIndexed() : g);
  };

  const stuccoChoices = ['stuccoWhite', 'stuccoCream', 'stuccoOchre', 'stuccoCoral'];
  const stuccoKey = stuccoChoices[Math.floor(rng() * stuccoChoices.length)];
  const shutterKey = rng() > 0.3 ? 'shutterGreen' : 'shutterAzure';

  const pushGableRoof = (w, h, d, lx, ly, lz) => {
    const hw = w * 0.5 + 0.48;
    const slopeLen = Math.hypot(hw, h);
    const slopeAng = Math.atan2(h, hw);
    pushBox('roof', slopeLen, 0.24, d + 0.95, lx - hw * 0.5, ly + h * 0.5, lz, 0, 0, slopeAng);
    pushBox('roof', slopeLen, 0.24, d + 0.95, lx + hw * 0.5, ly + h * 0.5, lz, 0, 0, -slopeAng);
    pushBox('roof', 0.34, 0.28, d + 1.0, lx, ly + h + 0.06, lz);
    const shape = new THREE.Shape();
    shape.moveTo(-w * 0.5, 0);
    shape.lineTo(w * 0.5, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    gableGeo.translate(0, 0, -d * 0.5);
    const localM = new THREE.Matrix4().makeTranslation(lx, ly, lz);
    gableGeo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(worldM, localM));
    buckets[stuccoKey].push(gableGeo.index ? gableGeo.toNonIndexed() : gableGeo);
  };

  const mainW = 7.6 + rng() * 3.2;
  const mainD = 6.2 + rng() * 2.2;
  const floors = rng() > 0.42 ? 3 : 2;
  const mainH = floors * 3.1;

  // Sun-bleached limestone foundation terrace anchored cleanly into hillside
  pushBox('stone', mainW + 0.55, 5.2, mainD + 0.55, 0, -2.3, 0);
  pushBox(stuccoKey, mainW, mainH, mainD, 0, mainH * 0.5 + 0.3, 0);
  // Crisp white stone cornices & projecting Mediterranean balcony slab
  pushBox('trim', mainW + 0.45, 0.28, mainD + 0.45, 0, mainH + 0.28, 0);
  pushBox('trim', mainW + 0.32, 0.22, mainD + 0.32, 0, 3.35, 0);
  pushBox('trim', mainW * 0.46, 0.20, 1.15, 0, 3.38, mainD * 0.5 + 0.55);
  pushBox('iron', mainW * 0.46, 0.85, 0.07, 0, 3.85, mainD * 0.5 + 1.08);
  pushGableRoof(mainW, 1.85 + rng() * 0.6, mainD, 0, mainH + 0.3, 0);

  // Secondary stepped side wing or Positano loggia tower
  const sideSign = rng() > 0.5 ? 1 : -1;
  const wingW = 4.3 + rng() * 1.5;
  const wingD = mainD * 0.8;
  const wingH = mainH * (rng() > 0.5 ? 0.68 : 1.18);
  const wx = sideSign * (mainW * 0.5 + wingW * 0.38);
  pushBox('stone', wingW + 0.4, 5.2, wingD + 0.4, wx, -2.3, 0.3);
  pushBox(stuccoKey, wingW, wingH, wingD, wx, wingH * 0.5 + 0.3, 0.3);
  pushGableRoof(wingW, 1.35, wingD, wx, wingH + 0.3, 0.3);

  // Recessed shuttered windows across front & back facades
  for (let f = 0; f < floors; f++) {
    const wy = 1.85 + f * 3.05;
    const cols = 3;
    for (let c = 0; c < cols; c++) {
      const fx = (c / (cols - 1) - 0.5) * (mainW - 2.2);
      for (const zSide of [-1, 1]) {
        const fz = zSide * (mainD * 0.5 + 0.02);
        pushBox('windowDark', 0.96, 1.5, 0.12, fx, wy, fz);
        pushBox('trim', 1.28, 0.15, 0.26, fx, wy - 0.78, fz + zSide * 0.06);
        pushBox(shutterKey, 0.44, 1.54, 0.08, fx - 0.72, wy, fz + zSide * 0.05);
        pushBox(shutterKey, 0.44, 1.54, 0.08, fx + 0.72, wy, fz + zSide * 0.05);
      }
    }
  }
}

/**
 * Builds sleek white Mediterranean yachts & sailboats moored in the turquoise cove below!
 */
function buildHarborYachts(waterY, envU) {
  const hullGeos = [];
  const deckGeos = [];
  const sailGeos = [];
  const spots = [
    [-95, -130, 0.35, 1.2],
    [-138, -45, 0.62, 1.0],
    [-88, 65, -0.25, 1.35],
    [-155, 155, 0.42, 1.15],
    [-112, 235, 0.85, 0.95],
    [-210, 40, 0.12, 1.5],
    [-175, -210, -0.45, 1.1],
    [-68, -285, 0.72, 0.95],
  ];

  for (const [x, z, yaw, sc] of spots) {
    const wm = new THREE.Matrix4().compose(
      new THREE.Vector3(x, waterY + 0.25, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(sc, sc, sc)
    );
    const push = (arr, geo, lx, ly, lz, rx = 0, ry = 0, rz = 0) => {
      const lm = new THREE.Matrix4().compose(
        new THREE.Vector3(lx, ly, lz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(1, 1, 1)
      );
      geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(wm, lm));
      arr.push(geo.index ? geo.toNonIndexed() : geo);
    };
    // Tapered yacht hull + bow cone + superstructure cabin
    push(hullGeos, new THREE.BoxGeometry(3.4, 1.35, 9.2), 0, 0.5, 0);
    push(hullGeos, new THREE.ConeGeometry(1.75, 4.2, 4), 0, 0.55, 6.7, Math.PI / 2, Math.PI / 4, 0);
    push(hullGeos, new THREE.BoxGeometry(2.4, 1.1, 4.4), 0, 1.65, -0.8);
    // Warm teak deck strip
    push(deckGeos, new THREE.BoxGeometry(3.1, 0.14, 8.8), 0, 1.22, 0.1);
    // Tall mast & furled white sail on half the vessels
    if (sc < 1.25) {
      push(sailGeos, new THREE.CylinderGeometry(0.08, 0.12, 11.5, 6), 0, 6.8, 0.4);
      const tri = new THREE.Shape();
      tri.moveTo(0, 0);
      tri.lineTo(0, 9.5);
      tri.lineTo(-4.2, 0.8);
      tri.closePath();
      const sGeo = new THREE.ExtrudeGeometry(tri, { depth: 0.08, bevelEnabled: false });
      sGeo.rotateY(Math.PI / 2);
      push(sailGeos, sGeo, 0, 2.2, 0.2);
    }
  }

  const grp = new THREE.Group();
  const whiteMat = patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xf7f8fa, roughness: 0.22, metalness: 0.08 }), envU);
  const teakMat = patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x9e7144, roughness: 0.72 }), envU);
  const sailMat = patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xfbfaf6, roughness: 0.55, side: THREE.DoubleSide }), envU);

  const hMesh = new THREE.Mesh(mergeGeometries(hullGeos, false), whiteMat);
  hullGeos.forEach((g) => g.dispose());
  grp.add(hMesh);

  const dMesh = new THREE.Mesh(mergeGeometries(deckGeos, false), teakMat);
  deckGeos.forEach((g) => g.dispose());
  grp.add(dMesh);

  if (sailGeos.length) {
    const sMesh = new THREE.Mesh(mergeGeometries(sailGeos, false), sailMat);
    sailGeos.forEach((g) => g.dispose());
    grp.add(sMesh);
  }
  return grp;
}

/**
 * Builds the Pit Complex, Mediterranean Grandstands, and Start/Finish Gantry on the Harbor Straight.
 */
function buildCoastalPitAndGantry(spline, textures, envU) {
  const group = new THREE.Group();
  const s0 = spline.sampleAtS(0);
  const basis0 = new THREE.Matrix4().makeBasis(s0.right, s0.up, s0.tangent);

  const gantry = new THREE.Group();
  gantry.position.copy(s0.pos);
  gantry.quaternion.setFromRotationMatrix(basis0);

  const steelMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0x262d38, roughness: 0.36, metalness: 0.78 }),
    envU
  );
  const accentMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0xc41422, roughness: 0.34, metalness: 0.28 }),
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

  const bannerC = document.createElement('canvas');
  bannerC.width = 1024;
  bannerC.height = 192;
  const ctx = bannerC.getContext('2d');
  ctx.fillStyle = '#12161e';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = '#009246';
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillStyle = '#f8f9fa';
  ctx.fillRect(0, 14, 1024, 10);
  ctx.fillStyle = '#ce2b37';
  ctx.fillRect(0, 24, 1024, 14);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 66px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText("COSTIERA D'ORO  •  AMALFI", 512, 118);

  const bannerTex = new THREE.CanvasTexture(bannerC);
  bannerTex.colorSpace = THREE.SRGBColorSpace;
  const bannerMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.45, metalness: 0.1 }),
    envU
  );
  bannerMat.userData.ownedTextures = [bannerTex];
  const signF = new THREE.Mesh(new THREE.PlaneGeometry(halfSpan * 1.85, 1.32), bannerMat);
  signF.position.set(0, 7.6, -0.82);
  signF.rotation.y = Math.PI;
  const signB = new THREE.Mesh(new THREE.PlaneGeometry(halfSpan * 1.85, 1.32), bannerMat);
  signB.position.set(0, 7.6, 0.82);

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

  // Sun-bleached Italian Pit Pavilion along inland side of start straight
  const pitS = spline.sampleAtS(spline.totalLength - 42);
  const pitGroup = new THREE.Group();
  pitGroup.position.copy(pitS.pos).addScaledVector(pitS.right, -(pitS.halfWidth + 9.5));
  pitGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(pitS.right, pitS.up, pitS.tangent));

  const stuccoMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xf4eee3,
      map: textures.plaster.map,
      normalMap: textures.plaster.normalMap,
      roughnessMap: textures.plaster.roughnessMap,
      roughness: 0.84,
    }),
    envU
  );
  const roofMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xc95e3a,
      map: textures.roof.map,
      normalMap: textures.roof.normalMap,
      roughnessMap: textures.roof.roughnessMap,
      roughness: 0.78,
    }),
    envU
  );
  const stoneMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xe2dcd0,
      map: textures.stone.map,
      normalMap: textures.stone.normalMap,
      roughnessMap: textures.stone.roughnessMap,
      roughness: 0.88,
    }),
    envU
  );

  const pitBase = new THREE.Mesh(new THREE.BoxGeometry(10.5, 5.2, 68), stuccoMat);
  pitBase.position.set(-2.5, 2.6, 0);
  pitBase.castShadow = true;
  pitBase.receiveShadow = true;
  pitGroup.add(pitBase);

  const pitRoof = new THREE.Mesh(new THREE.BoxGeometry(13.4, 0.5, 70), roofMat);
  pitRoof.position.set(-1.8, 5.6, 0);
  pitRoof.rotation.z = -0.14;
  pitRoof.castShadow = true;
  pitGroup.add(pitRoof);

  const bayMat = new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.8 });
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
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.05, 68), accentMat);
  rail.position.set(3.5, 5.9, 0);
  pitGroup.add(rail);

  group.add(pitGroup);

  return { group, startLightMats };
}

/**
 * Builds the overhauled V2 Costiera d'Oro — Sun-Drenched Mediterranean Amalfi Coastal Circuit.
 */
export async function buildCoastalTrack(assetManager, renderer) {
  const trackRoot = new THREE.Group();
  trackRoot.name = 'CoastalTrackRoot';

  const spline = new TrackSpline(COASTAL_NODES, 960);

  // Sun-drenched late-afternoon Mediterranean sun shining from the open Tyrrhenian Sea (-X)
  // directly across the Giulia QV, emerald hills, pale limestone cliffs, and Positano villas!
  const envU = createEnvironmentUniforms({
    sunDir: [-0.56, 0.56, 0.61],
    sunColor: 0xfff4de,
    horizonColor: 0x9ecae8,
    horizonSunColor: 0xffe4b2,
    zenithColor: 0x1659b8,
    fogDensity: 0.00086,
    fogHeightFalloff: 0.014,
    waterLevel: -8.0,
  });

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
    bougShrubGlb,
    cliffScanGlb,
    coastRocksGlb,
    boulderGlb,
    namaBoulderGlb,
    shrubGlb,
    grassTuftGlb,
  ] = await Promise.all([
    assetManager.loadHdriEnvironment('./assets/env/hdri/amalfi_sunlit_puresky_1k.hdr'),
    assetManager.loadPbrSet('asphalt_track', 2, 1),
    assetManager.loadPbrSet('asphalt_02', 1, 1),
    assetManager.loadPbrSet('concrete_layers_02', 1, 1),
    assetManager.loadPbrSet('leafy_grass', 1, 1),
    assetManager.loadPbrSet('marble_cliff_01', 1, 1),
    assetManager.loadPbrSet('coast_sand_rocks_02', 1, 1),
    assetManager.loadPbrSet('painted_plaster_wall', 2, 2),
    assetManager.loadPbrSet('clay_roof_tiles', 3, 3),
    assetManager.loadPbrSet('rustic_stone_wall_02', 2, 2),
    assetManager.loadGLB('./assets/env/foliage/umbrella_pine.glb'),
    assetManager.loadGLB('./assets/env/foliage/italian_cypress.glb'),
    assetManager.loadGLB('./assets/env/foliage/coastal_olive.glb'),
    assetManager.loadGLB('./assets/env/foliage/coastal_shrub.glb'),
    assetManager.loadGLB('./assets/env/models/coastal_cliff_04.glb'),
    assetManager.loadGLB('./assets/env/models/coast_rocks_01.glb'),
    assetManager.loadGLB('./assets/env/models/boulder_01.glb'),
    assetManager.loadGLB('./assets/env/models/namaqualand_boulder_02.glb'),
    assetManager.loadGLB('./assets/env/models/shrub_sorrel_01.glb'),
    assetManager.loadGLB('./assets/env/models/grass_bermuda_01.glb'),
  ]);

  renderer.scene.environment = hdriBundle.envMap;
  renderer.scene.background = null;
  renderer.configureLighting({
    sunColor: 0xfff3db,
    sunIntensity: 3.55,
    sunDirection: envU.uSunDir.value,
    hemiSky: 0x8ccaff,
    hemiGround: 0x427846,
    hemiIntensity: 1.38,
    fillColor: 0xd0e8ff,
    fillIntensity: 0.82,
    exposure: 1.07,
    bloomStrength: 0.16,
    bloomThreshold: 1.38,
    bloomRadius: 0.32,
    envIntensity: 1.42,
    vibrance: 0.08,
  });

  // 1. Crisp Sunlit Mediterranean Sky Dome
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(1400, 36, 20),
    createSkyDomeMaterial(hdriBundle.skyTexture, envU, 1.02)
  );
  skyDome.frustumCulled = false;
  trackRoot.add(skyDome);

  // 2. Dual-Zone Sculpted Coastal Terrain:
  //    (A) Fast outer macro heightfield (1520m x 1520m, 140x140) +
  //    (B) High-resolution near-track corridor ribbon (~1.8m spacing) eliminating roadside low-poly facets!
  const sampleNaturalCoastalHeight = (wx, wz) => {
    const inlandSlope = THREE.MathUtils.clamp((wx + 34) / 235, -1.2, 2.4);
    const ridgeNoise = fbm(wx * 0.0055, wz * 0.0055);
    const cragNoise = fbm(wx * 0.018 + 7.3, wz * 0.018 - 4.1);
    let natY = -10.5 + inlandSlope * 54.0 + ridgeNoise * 46.0 + (cragNoise - 0.5) * 14.0;
    if (wx < -18) {
      const seaPull = THREE.MathUtils.smoothstep(-wx, 18, 135);
      natY = THREE.MathUtils.lerp(natY, -16.5 - ridgeNoise * 5.0, seaPull);
    }
    // Scenic Amalfi coastal headland across the turquoise bay
    const headlandDist = Math.hypot(wx + 510, wz - 360);
    if (headlandDist < 350) {
      const hl = Math.pow(1 - headlandDist / 350, 1.75) * (78 + ridgeNoise * 44);
      natY = Math.max(natY, -12 + hl);
    }
    return natY;
  };

  const sampleCoastalTerrainHeight = (wx, wz, forProp = false) => {
    const natY = sampleNaturalCoastalHeight(wx, wz);
    const c = spline.findClosestFast(wx, wz, forProp ? 38 : 54);
    if (!c) return natY;

    // For outer macro terrain: recess smoothly beneath road & near-corridor ribbon so high-res ribbon owns the foreground
    const trenchOuter = c.halfWidth + (forProp ? 2.2 : 16.5);
    const blendSpan = forProp ? 22.0 : 28.0;
    if (c.dist < trenchOuter + blendSpan) {
      const roadEdgeY = c.surfaceY - (forProp ? 0.16 : 2.1);
      if (c.dist <= trenchOuter) return roadEdgeY;
      const t = THREE.MathUtils.smoothstep(c.dist, trenchOuter, trenchOuter + blendSpan);
      return THREE.MathUtils.lerp(roadEdgeY, natY, t);
    }
    return natY;
  };

  const terrainSize = 1520;
  const terrainSegs = 140;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs);
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position;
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

  // (B) High-Density Near-Road Terrain Corridor Ribbon (~1.8m resolution) seamlessly stitching road edges to lush hillsides!
  {
    const n = spline.sampleCount;
    const corridorGeos = [];
    // Lateral distances from road edge (meters): dense near curb & cut, wider as it merges into macro terrain
    const latOffsets = [0.0, 1.4, 3.0, 5.2, 8.0, 11.5, 16.0, 22.0, 30.0];
    for (const side of [-1, 1]) {
      const pos = [];
      const uvs = [];
      const idx = [];
      for (let i = 0; i <= n; i++) {
        const smp = spline.samples[i % n];
        for (let p = 0; p < latOffsets.length; p++) {
          const dOut = latOffsets[p];
          const lat = side * (smp.halfWidth + dOut);
          const wx = smp.pos.x + smp.right.x * lat;
          const wz = smp.pos.z + smp.right.z * lat;

          let wy;
          if (p === 0) {
            wy = smp.pos.y + smp.right.y * lat - 0.05;
          } else if (p === 1) {
            wy = smp.pos.y + smp.right.y * lat - 0.07;
          } else {
            const natY = sampleNaturalCoastalHeight(wx, wz);
            // Smoothly rise into limestone/grassy cliff cuts on inland side or slope down cleanly on seaward side
            const blend = THREE.MathUtils.smoothstep(dOut, 2.2, 24.0);
            const shoulderY = smp.pos.y + smp.right.y * lat - 0.14;
            wy = THREE.MathUtils.lerp(shoulderY, natY, blend);
            // Prevent corridor mesh from ever poking above a neighboring road segment on tight hairpins
            const nearRoad = spline.findClosestFast(wx, wz, 14);
            if (nearRoad && Math.abs(nearRoad.lateral) < nearRoad.halfWidth + 1.8) {
              wy = Math.min(wy, nearRoad.surfaceY - 0.25);
            }
          }
          pos.push(wx, wy, wz);
          uvs.push(p / (latOffsets.length - 1), i * 0.25);
        }
      }
      for (let i = 0; i < n; i++) {
        for (let p = 0; p < latOffsets.length - 1; p++) {
          const a = i * latOffsets.length + p;
          const b = a + 1;
          const c = a + latOffsets.length;
          const d = c + 1;
          if (side > 0) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
      const cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      cg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      cg.setIndex(idx);
      cg.computeVertexNormals();
      corridorGeos.push(cg);
    }
    const corridorMesh = new THREE.Mesh(mergeGeometries(corridorGeos, false), terrainMat);
    corridorGeos.forEach((g) => g.dispose());
    corridorMesh.receiveShadow = true;
    trackRoot.add(corridorMesh);
  }

  // 3. Sparkling Tyrrhenian Sapphire-to-Turquoise Ocean + Moored Mediterranean Yachts
  const oceanGeo = new THREE.PlaneGeometry(2600, 2600, 120, 120);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMesh = new THREE.Mesh(oceanGeo, createOceanMaterial(envU, hdriBundle.skyTexture));
  oceanMesh.position.set(-140, envU.uWaterLevel.value, 20);
  trackRoot.add(oceanMesh);
  trackRoot.add(buildHarborYachts(envU.uWaterLevel.value, envU));

  // 4. Photoscanned Sun-Baked Asphalt Road + 3D Profiled Red/White Kerbs + Grid Markings
  const roadMat = createDryRoadMaterial({ trackSet, detailSet }, envU);
  trackRoot.add(spline.buildRoadMesh(roadMat));
  trackRoot.add(spline.buildProfiledKerbs(0xc81e2b, 0xf2f0ea, concreteSet, envU, patchAtmosphericHorizon));
  trackRoot.add(spline.buildStartGridMarkings());

  // 5. Continuous Spline-Extruded Beveled W-Beam Steel Guardrails & Capped Amalfi Stone Parapet Sea-Walls!
  //    (Zero jagged stair-stepped boxes!)
  const stoneWallGeos = [];
  const copingGeos = [];
  const wBeamGeos = [];
  const postGeos = [];
  const nSmp = spline.sampleCount;

  // Classify each sample & side cleanly (seaward drop-off => Amalfi stone parapet; inland => beveled W-beam steel guardrail)
  const wBeamProfile = [
    [-0.08, 0.42],
    [0.02, 0.46],
    [-0.04, 0.56],
    [0.02, 0.66],
    [-0.08, 0.72],
    [-0.14, 0.68],
    [-0.14, 0.44],
  ];
  const stoneParapetProfile = [
    [-0.26, -1.8],
    [-0.26, 0.88],
    [0.34, 0.88],
    [0.38, -1.8],
  ];
  const stoneCopingProfile = [
    [-0.31, 0.86],
    [-0.27, 0.99],
    [0.35, 0.99],
    [0.39, 0.86],
  ];

  for (const side of [-1, 1]) {
    const isWall = new Uint8Array(nSmp);
    for (let i = 0; i < nSmp; i++) {
      const a = spline.samples[i];
      const lat = side * (a.halfWidth + 7.5);
      const outX = a.pos.x + a.right.x * lat;
      const outZ = a.pos.z + a.right.z * lat;
      const groundOut = sampleNaturalCoastalHeight(outX, outZ);
      isWall[i] = groundOut < a.pos.y - 1.5 ? 1 : 0;
    }
    // Smooth isolated 1-2 sample flips so barrier runs stay sleek & continuous
    const smoothed = new Uint8Array(isWall);
    for (let i = 0; i < nSmp; i++) {
      let sum = 0;
      for (let k = -4; k <= 4; k++) sum += isWall[(i + k + nSmp) % nSmp];
      smoothed[i] = sum >= 5 ? 1 : 0;
    }

    let runStart = 0;
    let curType = smoothed[0];
    const emitRun = (sIdx, eIdx, type) => {
      if (eIdx - sIdx < 2) return;
      if (type === 1) {
        const wg = buildSplineExtrusion(spline, side, sIdx, eIdx, stoneParapetProfile, 0.22);
        const cg = buildSplineExtrusion(spline, side, sIdx, eIdx, stoneCopingProfile, 0.22);
        if (wg) stoneWallGeos.push(wg);
        if (cg) copingGeos.push(cg);
      } else {
        const rg = buildSplineExtrusion(spline, side, sIdx, eIdx, wBeamProfile, 0.35);
        if (rg) wBeamGeos.push(rg);
        // Clean galvanized steel I-beam support posts every 4 samples (~9.5m)
        for (let i = sIdx; i < eIdx; i += 4) {
          const smp = spline.samples[i % nSmp];
          const yaw = Math.atan2(smp.tangent.x, smp.tangent.z);
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
          const lat = side * (smp.halfWidth + 1.66);
          const pg = new THREE.BoxGeometry(0.11, 0.92, 0.11);
          pg.applyMatrix4(
            new THREE.Matrix4().compose(
              new THREE.Vector3(
                smp.pos.x + smp.right.x * lat,
                smp.pos.y + smp.right.y * lat + 0.34,
                smp.pos.z + smp.right.z * lat
              ),
              q,
              new THREE.Vector3(1, 1, 1)
            )
          );
          postGeos.push(pg);
        }
      }
    };

    for (let i = 1; i <= nSmp; i++) {
      const t = i < nSmp ? smoothed[i] : -1;
      if (t !== curType) {
        emitRun(runStart, i, curType);
        runStart = i;
        curType = t;
      }
    }
  }

  const stoneWallMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xe6dfd2,
      map: stoneSet.map,
      normalMap: stoneSet.normalMap,
      roughnessMap: stoneSet.roughnessMap,
      roughness: 0.88,
    }),
    envU
  );
  const copingMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0xf0ebe1,
      map: concreteSet.map,
      normalMap: concreteSet.normalMap,
      roughness: 0.78,
    }),
    envU
  );
  const railMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0xcbd2da, roughness: 0.34, metalness: 0.78 }),
    envU
  );

  if (stoneWallGeos.length) {
    const m = new THREE.Mesh(mergeGeometries(stoneWallGeos, false), stoneWallMat);
    stoneWallGeos.forEach((g) => g.dispose());
    m.castShadow = true;
    m.receiveShadow = true;
    trackRoot.add(m);
  }
  if (copingGeos.length) {
    const m = new THREE.Mesh(mergeGeometries(copingGeos, false), copingMat);
    copingGeos.forEach((g) => g.dispose());
    m.castShadow = true;
    m.receiveShadow = true;
    trackRoot.add(m);
  }
  if (wBeamGeos.length) {
    const nonIdxRails = wBeamGeos.map((g) => (g.index ? g.toNonIndexed() : g));
    const nonIdxPosts = postGeos.map((g) => (g.index ? g.toNonIndexed() : g));
    const m = new THREE.Mesh(mergeGeometries([...nonIdxRails, ...nonIdxPosts], false), railMat);
    wBeamGeos.forEach((g) => g.dispose());
    postGeos.forEach((g) => g.dispose());
    nonIdxRails.forEach((g) => g.dispose());
    nonIdxPosts.forEach((g) => g.dispose());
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

  // 7. Sun-Drenched Positano Pastel Hillside Villas
  const rng = mulberry32(42069);
  const villaBuckets = {
    stuccoWhite: [],
    stuccoCream: [],
    stuccoOchre: [],
    stuccoCoral: [],
    roof: [],
    stone: [],
    trim: [],
    iron: [],
    shutterGreen: [],
    shutterAzure: [],
    windowDark: [],
  };

  const villaSpots = [];
  for (let i = 0; i < nSmp; i += 24) {
    const smp = spline.samples[i];
    if (i < 42 || i > nSmp - 55) continue;
    const side = smp.pos.x > 160 ? (rng() > 0.45 ? 1 : -1) : 1;
    const dist = smp.halfWidth + 15 + rng() * 24;
    const vx = smp.pos.x + smp.right.x * side * dist;
    const vz = smp.pos.z + smp.right.z * side * dist;
    const vy = sampleCoastalTerrainHeight(vx, vz, true);
    if (vy < 2.0) continue;
    const chk = spline.findClosestFast(vx, vz, 22);
    if (chk && Math.abs(chk.lateral) < chk.halfWidth + 11.5) continue;
    const yaw = Math.atan2(smp.pos.x - vx, smp.pos.z - vz) + (rng() - 0.5) * 0.4;
    const sc = 0.88 + rng() * 0.36;
    buildItalianVillaBuffers(vx, vy, vz, yaw, sc, rng, villaBuckets);
    villaSpots.push({ x: vx, z: vz, r: 11.5 * sc });
  }

  const villaMats = {
    stuccoWhite: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xf7f3eb, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.84 }), envU),
    stuccoCream: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xf5e2ac, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.84 }), envU),
    stuccoOchre: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xecb978, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.84 }), envU),
    stuccoCoral: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xe28766, map: plasterSet.map, normalMap: plasterSet.normalMap, roughness: 0.84 }), envU),
    roof: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xc95a34, map: roofSet.map, normalMap: roofSet.normalMap, roughness: 0.78 }), envU),
    stone: stoneWallMat,
    trim: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0xf3eee6, roughness: 0.76 }), envU),
    iron: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.45, metalness: 0.72 }), envU),
    shutterGreen: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x1f6338, roughness: 0.68 }), envU),
    shutterAzure: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x266c8c, roughness: 0.68 }), envU),
    windowDark: patchAtmosphericHorizon(new THREE.MeshStandardMaterial({ color: 0x152538, roughness: 0.12, metalness: 0.45 }), envU),
  };
  for (const [k, geos] of Object.entries(villaBuckets)) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, villaMats[k]);
    mesh.castShadow = k !== 'windowDark' && k !== 'iron';
    mesh.receiveShadow = true;
    trackRoot.add(mesh);
  }

  // 8. Spatial-Clustered Lush Emerald Mediterranean Groves, Bougainvillea Shrubs & Photoscanned Limestone Boulders
  const pineMats = [];
  const cypressMats = [];
  const oliveMats = [];
  const bougShrubMats = [];
  const cliffMats = [];
  const rockMats = [];
  const boulderMats = [];
  const namaBoulderMats = [];
  const shrubMats = [];
  const grassMats = [];

  const isClearOfVillas = (x, z, pad = 8.5) => !villaSpots.some((v) => Math.hypot(x - v.x, z - v.z) < v.r + pad);
  const dummy = new THREE.Object3D();

  // Dense lush Mediterranean umbrella pines, cypresses, olives & flowering coastal shrubs along corridor & hills
  for (let i = 0; i < nSmp; i += 4) {
    const smp = spline.samples[i];
    for (const side of [-1, 1]) {
      const count = 2;
      for (let k = 0; k < count; k++) {
        const dist = smp.halfWidth + 7.2 + (k === 0 ? rng() * 14.0 : 18.0 + rng() * 46.0);
        const tx = smp.pos.x + smp.right.x * side * dist + (rng() - 0.5) * 6;
        const tz = smp.pos.z + smp.right.z * side * dist + (rng() - 0.5) * 6;
        const ty = sampleCoastalTerrainHeight(tx, tz, true);
        if (ty < 1.2) continue;
        // Preserve clean pit lane & uninterrupted turquoise sea view beside showroom hero car
        if (tx > 6 && tx < 30 && tz < 5 && tz > -95) continue;
        if (tx < -4 && tz > -28 && tz < 85) continue;
        const chk = spline.findClosestFast(tx, tz, 16);
        if (chk && Math.abs(chk.lateral) < chk.halfWidth + 6.2) continue;
        if (!isClearOfVillas(tx, tz, 4.5)) continue;

        const pick = rng();
        if (pick < 0.36) {
          const sc = 0.68 + rng() * 0.32;
          dummy.position.set(tx, ty - 0.35, tz);
          dummy.rotation.set((rng() - 0.5) * 0.04, rng() * Math.PI * 2, (rng() - 0.5) * 0.04);
          dummy.scale.set(sc, sc * (0.94 + rng() * 0.14), sc);
          dummy.updateMatrix();
          pineMats.push(dummy.matrix.clone());
        } else if (pick < 0.64) {
          const sc = 0.74 + rng() * 0.34;
          dummy.position.set(tx, ty - 0.35, tz);
          dummy.rotation.set((rng() - 0.5) * 0.04, rng() * Math.PI * 2, (rng() - 0.5) * 0.04);
          dummy.scale.set(sc, sc * (0.96 + rng() * 0.16), sc);
          dummy.updateMatrix();
          cypressMats.push(dummy.matrix.clone());
        } else if (pick < 0.86) {
          const sc = 0.60 + rng() * 0.30;
          dummy.position.set(tx, ty - 0.32, tz);
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.set(sc, sc * (0.95 + rng() * 0.14), sc);
          dummy.updateMatrix();
          oliveMats.push(dummy.matrix.clone());
        } else {
          const sc = 0.85 + rng() * 0.55;
          dummy.position.set(tx, ty - 0.12, tz);
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.set(sc, sc * (0.85 + rng() * 0.25), sc);
          dummy.updateMatrix();
          bougShrubMats.push(dummy.matrix.clone());
        }
      }
    }
  }

  // Frame every Positano hillside villa with cypresses, olives & vibrant bougainvillea shrubs
  for (const v of villaSpots) {
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + rng() * 0.55;
      const rx = v.x + Math.cos(ang) * (v.r * 0.82 + 2.2);
      const rz = v.z + Math.sin(ang) * (v.r * 0.82 + 2.2);
      const ry = sampleCoastalTerrainHeight(rx, rz, true);
      const chk = spline.findClosestFast(rx, rz, 16);
      if (ry < 1.2 || (chk && Math.abs(chk.lateral) < chk.halfWidth + 5.6)) continue;
      const sc = k < 2 ? 0.80 + rng() * 0.28 : k === 2 ? 0.66 + rng() * 0.22 : 0.95 + rng() * 0.45;
      dummy.position.set(rx, ry - 0.25, rz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (k < 2 ? 1.08 : 0.95), sc);
      dummy.updateMatrix();
      if (k < 2) cypressMats.push(dummy.matrix.clone());
      else if (k === 2) oliveMats.push(dummy.matrix.clone());
      else bougShrubMats.push(dummy.matrix.clone());
    }
  }

  // Roadside limestone boulders, lush green macchia bushes & grass tufts hugging cliff cuts
  for (let i = 0; i < nSmp; i += 5) {
    const smp = spline.samples[i];
    for (const side of [-1, 1]) {
      const dist = smp.halfWidth + 4.4 + rng() * 14.0;
      const rx = smp.pos.x + smp.right.x * side * dist;
      const rz = smp.pos.z + smp.right.z * side * dist;
      const ry = sampleCoastalTerrainHeight(rx, rz, true);
      const chk = spline.findClosestFast(rx, rz, 14);
      if (chk && Math.abs(chk.lateral) < chk.halfWidth + 3.8) continue;
      if (rx > 6 && rx < 30 && rz < 5 && rz > -95) continue;

      if (ry > smp.pos.y + 0.5 && rng() < 0.45) {
        const sc = 1.15 + rng() * 1.45;
        dummy.position.set(rx, ry - 0.42, rz);
        dummy.rotation.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2, (rng() - 0.5) * 0.22);
        dummy.scale.set(sc, sc * (0.85 + rng() * 0.35), sc);
        dummy.updateMatrix();
        (rng() < 0.22 ? boulderMats : namaBoulderMats).push(dummy.matrix.clone());
      } else if (ry > 1.0 && rng() < 0.65) {
        const rPick = rng();
        if (rPick < 0.35) {
          const sc = 0.72 + rng() * 0.52;
          dummy.position.set(rx, ry - 0.08, rz);
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.set(sc, sc * 0.88, sc);
          dummy.updateMatrix();
          bougShrubMats.push(dummy.matrix.clone());
        } else {
          const isShrub = rPick < 0.68;
          const sc = isShrub ? 2.4 + rng() * 1.3 : 1.15 + rng() * 0.75;
          dummy.position.set(rx, ry - 0.04, rz);
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          (isShrub ? shrubMats : grassMats).push(dummy.matrix.clone());
        }
      }
    }
  }

  // Dramatic pale coastal sea-cliff formations below & offshore in the turquoise bay
  const shorelineFormations = [
    [-86, -8.5, -180, 0.45, 0.55],
    [-98, -8.8, 120, 0.8, 0.48],
    [-68, -8.5, 290, 1.4, 0.52],
    [130, -8.5, -395, 2.2, 0.58],
    [-168, -8.5, 25, 0.2, 0.75],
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
      cloned.alphaTest = 0.36;
      cloned.side = THREE.DoubleSide;
      cloned.vertexColors = true;
      cloned.roughness = 0.66;
      patchFoliageWindAndSSS(cloned, envU, 0.20);
    } else {
      patchAtmosphericHorizon(cloned, envU);
    }
    return cloned;
  };

  const patchLimestoneProp = (mat) => {
    const cloned = mat.clone();
    // Brighten scanned rocks gently into sun-kissed pale Italian coastal limestone
    if (cloned.color) cloned.color.multiply(new THREE.Color(1.22, 1.20, 1.12));
    patchAtmosphericHorizon(cloned, envU);
    return cloned;
  };

  const patchGreenShrubProp = (mat) => {
    const cloned = mat.clone();
    if (cloned.color) cloned.color.multiply(new THREE.Color(0.88, 1.24, 0.84));
    patchAtmosphericHorizon(cloned, envU);
    return cloned;
  };

  trackRoot.add(buildSpatialClusteredInstances(pineGlb.scene, pineMats, { sectorSize: 185, castShadow: true, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(cypressGlb.scene, cypressMats, { sectorSize: 185, castShadow: true, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(oliveGlb.scene, oliveMats, { sectorSize: 185, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(bougShrubGlb.scene, bougShrubMats, { sectorSize: 185, castShadow: false, receiveShadow: true, patchMat: patchTreeMat }));
  trackRoot.add(buildSpatialClusteredInstances(cliffScanGlb.scene, cliffMats, { sectorSize: 260, castShadow: false, receiveShadow: true, patchMat: patchLimestoneProp }));
  trackRoot.add(buildSpatialClusteredInstances(coastRocksGlb.scene, rockMats, { sectorSize: 260, castShadow: false, receiveShadow: true, patchMat: patchLimestoneProp }));
  trackRoot.add(buildSpatialClusteredInstances(boulderGlb.scene, boulderMats, { sectorSize: 200, castShadow: false, receiveShadow: true, patchMat: patchLimestoneProp }));
  trackRoot.add(buildSpatialClusteredInstances(namaBoulderGlb.scene, namaBoulderMats, { sectorSize: 200, castShadow: false, receiveShadow: true, patchMat: patchLimestoneProp }));
  trackRoot.add(buildSpatialClusteredInstances(shrubGlb.scene, shrubMats, { sectorSize: 190, castShadow: false, receiveShadow: true, patchMat: patchGreenShrubProp }));
  trackRoot.add(buildSpatialClusteredInstances(grassTuftGlb.scene, grassMats, { sectorSize: 190, castShadow: false, receiveShadow: true, patchMat: patchGreenShrubProp }));

  return {
    id: 'coastal',
    name: "Costiera d'Oro",
    subtitle: 'Sunlit Amalfi Coastal Circuit',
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
        if (greenOn) {
          startLightMats[i].emissive.setHex(0x18ff55);
        } else if (i < redCount) {
          startLightMats[i].emissive.setHex(0xff1e1e);
        } else {
          startLightMats[i].emissive.setHex(0x000000);
        }
      }
    },
  };
}
