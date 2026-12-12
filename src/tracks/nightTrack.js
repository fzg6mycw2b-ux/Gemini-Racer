import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TrackSpline, buildSpatialClusteredInstances } from './trackBuilder.js';
import {
  createEnvironmentUniforms,
  createWetNightRoadMaterial,
  createInteriorMappingWindowMaterial,
  createSkyDomeMaterial,
  patchAtmosphericHorizon,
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

// Circuito Notturno (~2.15 km) — wide neon boulevard, 90° Piazza turn, commercial canyon S-chicanes, waterfront viaduct, tight hairpin
const NIGHT_NODES = [
  { x: 0, y: 0.0, z: -155, w: 14.0, bank: 0.0 },
  { x: 0, y: 0.0, z: 0, w: 14.0, bank: 0.0 },
  { x: 0, y: 0.4, z: 165, w: 13.6, bank: 0.0 },        // Illuminated Grand Boulevard
  { x: 18, y: 1.0, z: 255, w: 13.4, bank: 0.02 },      // 90° Piazza Braking Zone
  { x: 105, y: 2.2, z: 275, w: 12.8, bank: 0.03 },     // Piazza Neon Exit
  { x: 225, y: 4.5, z: 250, w: 12.6, bank: 0.04 },     // Waterfront Elevated Sweeper
  { x: 285, y: 4.8, z: 155, w: 12.6, bank: 0.04 },     // Viaduct Apex
  { x: 265, y: 2.8, z: 45, w: 12.5, bank: -0.02 },     // Commercial Canyon Entry
  { x: 185, y: 1.4, z: 0, w: 12.2, bank: 0.03 },       // Neon Chicane Left
  { x: 165, y: 0.8, z: -85, w: 12.2, bank: -0.03 },    // Neon Chicane Right
  { x: 245, y: 0.4, z: -155, w: 12.6, bank: 0.02 },    // District Hairpin Entry
  { x: 230, y: 0.2, z: -245, w: 12.8, bank: 0.04 },    // Technical Hairpin
  { x: 115, y: 0.0, z: -265, w: 13.2, bank: 0.02 },    // Fast Tunnel/Underpass Kink
  { x: 14, y: 0.0, z: -230, w: 13.8, bank: 0.01 },     // Final Corner onto Start Straight
];

const NEON_PALETTE = [
  '#00e5ff', // Electric Cyan
  '#ff2a85', // Magenta Rose
  '#ff6b2b', // Warm Tokyo Amber
  '#38bdf8', // Ice Azure
  '#facc15', // Sodium Gold
  '#ff1e42', // Crimson Racing Red
];

/**
 * Generates an offscreen 1024x1024 baked top-down lightmap + soft neon reflection map
 * covering the entire street circuit so 100+ streetlamps & neon storefronts reflect in wet puddles at 60 FPS!
 */
function buildBakedNightLightmap(lightSources, bounds) {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#020308';
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'screen';

  for (const ls of lightSources) {
    const u = (ls.x - bounds.minX) / bounds.sizeX;
    const v = (ls.z - bounds.minZ) / bounds.sizeZ;
    const px = u * S;
    const py = v * S;
    const pr = ((ls.radius * 0.56) / bounds.sizeX) * S;
    const g = ctx.createRadialGradient(px, py, 0, px, py, Math.max(4, pr));
    const r = (ls.rgbHex >> 16) & 255;
    const gr = (ls.rgbHex >> 8) & 255;
    const b = ls.rgbHex & 255;
    g.addColorStop(0.0, `rgba(${r},${gr},${b},0.68)`);
    g.addColorStop(0.35, `rgba(${r},${gr},${b},0.22)`);
    g.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(4, pr), 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // World XZ maps directly to top-down canvas UV
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a multi-layered urban skyscraper / mid-rise block with:
 * - Ground-floor recessed shopfront arcade + awning + glowing fascia
 * - Mid-rise façade with 3D interior-mapped parallax windows + projecting structural pilasters & cornice ledges
 * - Stepped upper setback tower + parapet walls + rooftop mechanical penthouse + red aviation beacon
 * ZERO flat textured boxes!
 */
function addLayeredUrbanBuilding(cx, cy, cz, yaw, w, d, h, rng, buckets, hvacMatrices, lightSources, beaconPositions) {
  const worldM = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, cy, cz),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(1, 1, 1)
  );
  const pushGeo = (key, geo, lx, ly, lz, ry = 0) => {
    const localM = new THREE.Matrix4().compose(
      new THREE.Vector3(lx, ly, lz),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry),
      new THREE.Vector3(1, 1, 1)
    );
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(worldM, localM));
    buckets[key].push(geo.index ? geo.toNonIndexed() : geo);
  };

  // Helper to create world-meter UV plane for the 3D interior-mapping window shader
  const pushWindowWall = (pw, ph, lx, ly, lz, ry) => {
    const g = new THREE.PlaneGeometry(pw, ph);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * pw, uv.getY(i) * ph);
    }
    pushGeo('windows', g, lx, ly, lz, ry);
  };

  const baseH = 5.2;
  const podiumH = Math.min(h * 0.62, Math.max(12, h - 10));
  const upperH = h - podiumH;

  // 1. Ground-floor stone/concrete arcade piers + recessed storefront glass + projecting canopy awning
  pushGeo('concreteDark', new THREE.BoxGeometry(w, baseH, d), 0, baseH * 0.5, 0);
  // Projecting shopfront canopy awning facing the street (+Z local)
  pushGeo('metalTrim', new THREE.BoxGeometry(w + 0.6, 0.32, 2.2), 0, baseH - 0.4, d * 0.5 + 0.9);
  // Glowing shopfront window band underneath awning
  pushWindowWall(w - 1.4, 3.6, 0, 2.2, d * 0.5 + 0.08, 0);

  // Corner & intermediate structural stone pilasters (give real relief depth!)
  const pilasterCount = Math.max(3, Math.round(w / 5.5));
  for (let i = 0; i <= pilasterCount; i++) {
    const px = ((i / pilasterCount) - 0.5) * (w - 0.6);
    pushGeo('concreteMid', new THREE.BoxGeometry(0.68, podiumH, 0.72), px, podiumH * 0.5, d * 0.5 + 0.22);
    pushGeo('concreteMid', new THREE.BoxGeometry(0.68, podiumH, 0.72), px, podiumH * 0.5, -(d * 0.5 + 0.22));
  }

  // 2. Main podium core + recessed 3D interior-mapping glazed facades on all 4 sides
  pushGeo('concreteDark', new THREE.BoxGeometry(w - 0.4, podiumH - baseH, d - 0.4), 0, baseH + (podiumH - baseH) * 0.5, 0);
  const winH = Math.max(4, podiumH - baseH - 1.2);
  const winY = baseH + winH * 0.5 + 0.4;
  pushWindowWall(w - 1.2, winH, 0, winY, d * 0.5 - 0.08, 0);
  pushWindowWall(w - 1.2, winH, 0, winY, -(d * 0.5 - 0.08), Math.PI);
  pushWindowWall(d - 1.2, winH, w * 0.5 - 0.08, winY, 0, Math.PI / 2);
  pushWindowWall(d - 1.2, winH, -(w * 0.5 - 0.08), winY, 0, -Math.PI / 2);

  // Horizontal cornice slab + projecting balcony slabs every 2 stories
  pushGeo('concreteMid', new THREE.BoxGeometry(w + 0.85, 0.55, d + 0.85), 0, podiumH, 0);
  for (let by = baseH + 6.6; by < podiumH - 2.0; by += 6.6) {
    pushGeo('metalTrim', new THREE.BoxGeometry(w * 0.62, 0.22, 1.15), 0, by, d * 0.5 + 0.48);
    pushGeo('metalTrim', new THREE.BoxGeometry(w * 0.62, 0.82, 0.08), 0, by + 0.45, d * 0.5 + 1.02);
  }

  // 3. Stepped Upper Tower Setback + Rooftop Parapets + Mechanical Penthouse + Poly Haven HVAC units
  let topY = podiumH;
  if (upperH > 5.5) {
    const uw = w * (0.64 + rng() * 0.16);
    const ud = d * (0.64 + rng() * 0.16);
    const ux = (rng() - 0.5) * (w - uw) * 0.4;
    const uz = (rng() - 0.5) * (d - ud) * 0.4;
    pushGeo('concreteDark', new THREE.BoxGeometry(uw, upperH, ud), ux, podiumH + upperH * 0.5, uz);
    pushWindowWall(uw - 0.9, upperH - 1.4, ux, podiumH + upperH * 0.5, uz + ud * 0.5 + 0.06, 0);
    pushWindowWall(uw - 0.9, upperH - 1.4, ux, podiumH + upperH * 0.5, uz - ud * 0.5 - 0.06, Math.PI);
    pushWindowWall(ud - 0.9, upperH - 1.4, ux + uw * 0.5 + 0.06, podiumH + upperH * 0.5, uz, Math.PI / 2);
    pushWindowWall(ud - 0.9, upperH - 1.4, ux - uw * 0.5 - 0.06, podiumH + upperH * 0.5, uz, -Math.PI / 2);
    // Crown parapet ring
    pushGeo('concreteMid', new THREE.BoxGeometry(uw + 0.6, 0.9, ud + 0.6), ux, podiumH + upperH + 0.35, uz);
    topY = podiumH + upperH + 0.7;

    // Rooftop mechanical penthouse + antenna spire
    const phW = uw * 0.42, phD = ud * 0.42, phH = 3.2;
    pushGeo('metalTrim', new THREE.BoxGeometry(phW, phH, phD), ux, topY + phH * 0.5, uz);
    if (h > 34) {
      pushGeo('metalTrim', new THREE.CylinderGeometry(0.08, 0.22, 9.0, 6), ux, topY + phH + 4.5, uz);
      const bp = new THREE.Vector3(ux, topY + phH + 9.1, uz).applyMatrix4(worldM);
      beaconPositions.push(bp);
    }
  } else {
    // Mid-rise parapet wall
    pushGeo('concreteMid', new THREE.BoxGeometry(w + 0.4, 0.85, d + 0.4), 0, podiumH + 0.4, 0);
    topY = podiumH + 0.8;
  }

  // Place real photoscanned Poly Haven exterior_aircon_unit on setback terrace!
  if (hvacMatrices.length < 180) {
    const hvacM = new THREE.Matrix4().compose(
      new THREE.Vector3((rng() - 0.5) * w * 0.4, podiumH + 0.35, d * 0.36),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI * 2),
      new THREE.Vector3(1.5, 1.5, 1.5)
    );
    hvacMatrices.push(new THREE.Matrix4().multiplyMatrices(worldM, hvacM));
  }

  // 4. Vertical Neon Blade Sign & Storefront Fascia Strip (adds vibrant wet-road color reflections!)
  const neonIdx = Math.floor(rng() * NEON_PALETTE.length);
  const neonKey = `neon_${neonIdx}`;
  // Horizontal storefront fascia strip
  pushGeo(neonKey, new THREE.BoxGeometry(w * 0.76, 0.48, 0.22), 0, baseH + 0.15, d * 0.5 + 1.05);
  // Projecting vertical neon blade sign on street corner
  if (rng() < 0.72) {
    const bladeSide = rng() > 0.5 ? 1 : -1;
    const bladeH = Math.min(12, podiumH - 6.5);
    if (bladeH > 3.5) {
      pushGeo('metalTrim', new THREE.BoxGeometry(0.22, bladeH + 0.4, 1.55), bladeSide * (w * 0.5 - 0.3), baseH + 1.5 + bladeH * 0.5, d * 0.5 + 1.15);
      pushGeo(neonKey, new THREE.BoxGeometry(0.32, bladeH, 1.25), bladeSide * (w * 0.5 - 0.3), baseH + 1.5 + bladeH * 0.5, d * 0.5 + 1.22);
    }
  }

  // Register street-side neon spill in baked top-down road lightmap
  const spillPos = new THREE.Vector3(0, 0, d * 0.5 + 4.5).applyMatrix4(worldM);
  const hex = NEON_PALETTE[neonIdx];
  lightSources.push({
    x: spillPos.x,
    z: spillPos.z,
    radius: 26,
    color: hex,
    colorMid: hex + '66',
    rgbHex: parseInt(hex.slice(1), 16),
    y: cy + 7.0,
  });
}

/**
 * Builds Circuito Notturno (Wet-Tarmac Neon Night Street Circuit).
 */
export async function buildNightTrack(assetManager, renderer) {
  const trackRoot = new THREE.Group();
  trackRoot.name = 'NightTrackRoot';

  const spline = new TrackSpline(NIGHT_NODES, 920);
  const envU = createEnvironmentUniforms({
    sunDir: [0.3, 0.5, -0.8],
    sunColor: 0x7cb8ff,
    horizonColor: 0x0d1528,
    horizonSunColor: 0x1e2b4d,
    zenithColor: 0x050814,
    fogDensity: 0.0024,
    fogHeightFalloff: 0.024,
    waterLevel: -12,
  });

  const [
    hdriBundle,
    trackSet,
    detailSet,
    concreteSet,
    crackedSet,
    pavementSet,
    barrierGlb,
    barrier2Glb,
    lamp1Glb,
    lamp2Glb,
    hvacGlb,
  ] = await Promise.all([
    assetManager.loadHdriEnvironment('./assets/env/hdri/shanghai_bund_1k.hdr'),
    assetManager.loadPbrSet('asphalt_track', 2, 1),
    assetManager.loadPbrSet('asphalt_02', 1, 1),
    assetManager.loadPbrSet('concrete_layers_02', 1, 1),
    assetManager.loadPbrSet('cracked_concrete_wall', 2, 2),
    assetManager.loadPbrSet('concrete_pavement_02', 16, 16),
    assetManager.loadGLB('./assets/env/models/concrete_road_barrier.glb'),
    assetManager.loadGLB('./assets/env/models/concrete_road_barrier_02.glb'),
    assetManager.loadGLB('./assets/env/models/street_lamp_01.glb'),
    assetManager.loadGLB('./assets/env/models/street_lamp_02.glb'),
    assetManager.loadGLB('./assets/env/models/exterior_aircon_unit.glb'),
  ]);

  renderer.scene.environment = hdriBundle.envMap;
  renderer.scene.background = null;
  renderer.configureLighting({
    sunColor: 0x99c4ff,
    sunIntensity: 0.95,
    sunDirection: envU.uSunDir.value,
    hemiSky: 0x2c4478,
    hemiGround: 0x121624,
    hemiIntensity: 0.62,
    fillColor: 0x6ba6ff,
    fillIntensity: 0.42,
    exposure: 1.06,
    bloomStrength: 0.26,
    bloomThreshold: 1.24,
    bloomRadius: 0.38,
    envIntensity: 1.48,
    vibrance: 0.05,
  });

  // 1. Night Urban Sky Dome
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(1300, 36, 20),
    createSkyDomeMaterial(hdriBundle.skyTexture, envU, 1.15)
  );
  skyDome.frustumCulled = false;
  trackRoot.add(skyDome);

  // 2. Dark Wet Urban City Base Ground / Sidewalks
  const groundMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0x222630,
      map: pavementSet.map,
      normalMap: pavementSet.normalMap,
      roughnessMap: pavementSet.roughnessMap,
      roughness: 0.42,
      metalness: 0.15,
    }),
    envU
  );
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(140, -0.32, 10);
  groundMesh.receiveShadow = true;
  trackRoot.add(groundMesh);

  // Compute circuit world bounds for top-down baked lightmap
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of spline.samples) {
    if (s.pos.x < minX) minX = s.pos.x;
    if (s.pos.x > maxX) maxX = s.pos.x;
    if (s.pos.z < minZ) minZ = s.pos.z;
    if (s.pos.z > maxZ) maxZ = s.pos.z;
  }
  const pad = 70;
  const lmBounds = {
    minX: minX - pad,
    minZ: minZ - pad,
    sizeX: maxX - minX + pad * 2,
    sizeZ: maxZ - minZ + pad * 2,
  };

  const rng = mulberry32(9001);
  const lightSources = []; // Used for both baked road lightmap + dynamic rolling PointLight pool!

  // 3. Collect Urban Architecture, Trackside Jersey Barriers, Streetlamps, Volumetric Cones & Corner Chevrons
  const bldgBuckets = {
    concreteDark: [],
    concreteMid: [],
    metalTrim: [],
    windows: [],
    neon_0: [], neon_1: [], neon_2: [], neon_3: [], neon_4: [], neon_5: [],
  };
  const hvacMatrices = [];
  const beaconPositions = [];
  const placedBuildings = [];

  const nSmp = spline.sampleCount;
  // Dense layered buildings lining both sides of the street circuit + secondary skyline backdrop ring
  for (let i = 0; i < nSmp; i += 9) {
    const smp = spline.samples[i];
    for (const side of [-1, 1]) {
      const w = 13 + rng() * 11;
      const d = 12 + rng() * 10;
      const h = 18 + rng() * 38;
      const offset = smp.halfWidth + 5.8 + d * 0.5 + rng() * 2.5;
      const bx = smp.pos.x + smp.right.x * side * offset;
      const bz = smp.pos.z + smp.right.z * side * offset;

      // Keep clear of all road segments & avoid overlapping existing buildings
      const chk = spline.findClosest(bx, bz, i);
      if (Math.abs(chk.lateral) < chk.halfWidth + d * 0.5 + 3.8) continue;
      if (placedBuildings.some((pb) => Math.hypot(bx - pb.x, bz - pb.z) < (pb.r + Math.max(w, d) * 0.52))) continue;

      // Face building front (+Z) cleanly toward the street centerline
      const yaw = Math.atan2(smp.pos.x - bx, smp.pos.z - bz);
      addLayeredUrbanBuilding(bx, -0.3, bz, yaw, w, d, h, rng, bldgBuckets, hvacMatrices, lightSources, beaconPositions);
      placedBuildings.push({ x: bx, z: bz, r: Math.max(w, d) * 0.52 });
    }
  }

  // Secondary dramatic high-rise skyline ring behind street canyon for deep metropolitan depth
  for (let i = 0; i < 42; i++) {
    const ang = (i / 42) * Math.PI * 2 + (rng() - 0.5) * 0.1;
    const rad = 250 + rng() * 145;
    const bx = 130 + Math.cos(ang) * rad;
    const bz = 10 + Math.sin(ang) * rad;
    const chk = spline.findClosest(bx, bz, -1);
    if (Math.abs(chk.lateral) < chk.halfWidth + 28) continue;
    const w = 22 + rng() * 18;
    const d = 20 + rng() * 16;
    const h = 54 + rng() * 78;
    const yaw = Math.atan2(130 - bx, 10 - bz);
    addLayeredUrbanBuilding(bx, -0.3, bz, yaw, w, d, h, rng, bldgBuckets, hvacMatrices, lightSources, beaconPositions);
  }

  // Streetlamps (instanced Poly Haven street_lamp_01/02) + volumetric light cones + baked light pools
  const lamp1Mats = [];
  const lamp2Mats = [];
  const coneGeos = [];
  const bulbGeos = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < nSmp; i += 14) {
    const smp = spline.samples[i];
    const side = (i / 14) % 2 === 0 ? 1 : -1;
    const dist = smp.halfWidth + 2.35;
    const lx = smp.pos.x + smp.right.x * side * dist;
    const lz = smp.pos.z + smp.right.z * side * dist;
    const ly = smp.pos.y;
    const yaw = Math.atan2(-smp.right.x * side, -smp.right.z * side);

    dummy.position.set(lx, ly - 0.05, lz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1.85, 1.85, 1.85);
    dummy.updateMatrix();
    lamp1Mats.push(dummy.matrix.clone());

    // Headlight fixture position overhanging road slightly
    const headX = lx - smp.right.x * side * 1.4;
    const headZ = lz - smp.right.z * side * 1.4;
    const headY = ly + 7.2;

    const bGeo = new THREE.SphereGeometry(0.28, 8, 6);
    bGeo.translate(headX, headY, headZ);
    bulbGeos.push(bGeo);

    const cGeo = new THREE.ConeGeometry(3.8, 7.1, 14, 1, true);
    cGeo.translate(headX, headY - 3.55, headZ);
    coneGeos.push(cGeo);

    const warmLamp = i % 28 === 0;
    lightSources.push({
      x: headX,
      z: headZ,
      y: headY - 0.6,
      radius: 21,
      color: warmLamp ? '#ffd599' : '#b7e2ff',
      colorMid: warmLamp ? '#ffaa4466' : '#4fb8ff66',
      rgbHex: warmLamp ? 0xffc67a : 0x8ad2ff,
    });
  }

  // Photoscanned Concrete Jersey Barriers + LED Trackside Strips + Catch Fencing
  const barrier1Mats = [];
  const barrier2Mats = [];
  const ledStripGeos = [];
  const fencePostGeos = [];
  const chevronGeos = [];

  for (let i = 0; i < nSmp; i += 2) {
    const smp = spline.samples[i];
    const yaw = Math.atan2(smp.tangent.x, smp.tangent.z);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);

    for (const side of [-1, 1]) {
      const lat = side * (smp.halfWidth + 1.55);
      const bx = smp.pos.x + smp.right.x * lat;
      const bz = smp.pos.z + smp.right.z * lat;
      const by = smp.pos.y;

      dummy.position.set(bx, by, bz);
      dummy.rotation.set(0, yaw + Math.PI / 2, 0);
      dummy.scale.set(1.22, 1.08, 1.05);
      dummy.updateMatrix();
      ((i + (side > 0 ? 1 : 0)) % 4 === 0 ? barrier2Mats : barrier1Mats).push(dummy.matrix.clone());

      // Sleek cyan LED accent ribbon seated flush along each street-circuit concrete barrier crown
      if (i % 4 === 0) {
        const lg = new THREE.BoxGeometry(0.045, 0.04, 2.55);
        lg.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(bx - smp.right.x * side * 0.10, by + 0.83, bz - smp.right.z * side * 0.10),
            q,
            new THREE.Vector3(1, 1, 1)
          )
        );
        ledStripGeos.push(lg);
      }

      // Catch-fence vertical stanchions every 10m
      if (i % 8 === 0) {
        const fg = new THREE.BoxGeometry(0.1, 2.8, 0.1);
        fg.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(bx, by + 2.2, bz), q, new THREE.Vector3(1, 1, 1)));
        fencePostGeos.push(fg);
      }

      // Illuminated corner chevron boards on outside of sharp turns
      if (i % 5 === 0 && ((smp.kappa > 0.011 && side === -1) || (smp.kappa < -0.011 && side === 1))) {
        const cg = new THREE.BoxGeometry(0.15, 1.15, 1.9);
        cg.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(bx, by + 1.65, bz),
            q,
            new THREE.Vector3(1, 1, 1)
          )
        );
        chevronGeos.push(cg);
      }
    }
  }

  // 4. Bake Top-Down Night Lightmap & Build Wet Puddle Road + 3D Kerbs + Start Grid
  const bakedLightmap = buildBakedNightLightmap(lightSources, lmBounds);
  const wetRoadMat = createWetNightRoadMaterial({ trackSet, detailSet }, bakedLightmap, lmBounds, envU);
  wetRoadMat.userData.ownedTextures = [bakedLightmap];
  trackRoot.add(spline.buildRoadMesh(wetRoadMat));
  trackRoot.add(spline.buildProfiledKerbs(0x00c8e8, 0xe8edf5, concreteSet, envU, patchAtmosphericHorizon));
  trackRoot.add(spline.buildStartGridMarkings());

  // 5. Commit Merged Layered Buildings & 3D Interior-Mapping Windows
  const darkConcMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0x242a36,
      map: crackedSet.map,
      normalMap: crackedSet.normalMap,
      roughnessMap: crackedSet.roughnessMap,
      roughness: 0.78,
      metalness: 0.14,
    }),
    envU
  );
  const midConcMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({
      color: 0x3b4456,
      map: concreteSet.map,
      normalMap: concreteSet.normalMap,
      roughnessMap: concreteSet.roughnessMap,
      roughness: 0.68,
      metalness: 0.18,
    }),
    envU
  );
  const metalTrimMat = patchAtmosphericHorizon(
    new THREE.MeshStandardMaterial({ color: 0x1d2330, roughness: 0.36, metalness: 0.78 }),
    envU
  );
  const windowMat = createInteriorMappingWindowMaterial(envU, hdriBundle.skyTexture);

  const commitBucket = (key, mat, cast = false) => {
    const arr = bldgBuckets[key];
    if (!arr.length) return;
    const merged = mergeGeometries(arr, false);
    arr.forEach((g) => g.dispose());
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    trackRoot.add(m);
  };

  commitBucket('concreteDark', darkConcMat, false);
  commitBucket('concreteMid', midConcMat, false);
  commitBucket('metalTrim', metalTrimMat, false);
  commitBucket('windows', windowMat, false);

  for (let i = 0; i < NEON_PALETTE.length; i++) {
    const col = new THREE.Color(NEON_PALETTE[i]);
    const nMat = new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 2.6,
      roughness: 0.25,
    });
    commitBucket(`neon_${i}`, nMat, false);
  }

  // Rooftop red aircraft warning beacons
  if (beaconPositions.length) {
    const beaconGeo = new THREE.SphereGeometry(0.45, 6, 6);
    const beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.18, 0.18) });
    const inst = new THREE.InstancedMesh(beaconGeo, beaconMat, beaconPositions.length);
    beaconPositions.forEach((p, idx) => {
      dummy.position.copy(p);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    trackRoot.add(inst);
  }

  // 6. Commit Spatial-Clustered Poly Haven Barriers, Lamps, HVACs, Volumetric Cones & Chevrons
  const patchNightProp = (mat) => {
    const c = mat.clone();
    patchAtmosphericHorizon(c, envU);
    return c;
  };
  trackRoot.add(buildSpatialClusteredInstances(barrierGlb.scene, barrier1Mats, { sectorSize: 80, castShadow: false, receiveShadow: true, patchMat: patchNightProp }));
  trackRoot.add(buildSpatialClusteredInstances(barrier2Glb.scene, barrier2Mats, { sectorSize: 80, castShadow: false, receiveShadow: true, patchMat: patchNightProp }));
  trackRoot.add(buildSpatialClusteredInstances(lamp1Glb.scene, lamp1Mats, { sectorSize: 85, castShadow: false, receiveShadow: false, patchMat: patchNightProp }));
  trackRoot.add(buildSpatialClusteredInstances(lamp2Glb.scene, lamp2Mats, { sectorSize: 85, castShadow: false, receiveShadow: false, patchMat: patchNightProp }));
  trackRoot.add(buildSpatialClusteredInstances(hvacGlb.scene, hvacMatrices, { sectorSize: 100, castShadow: false, receiveShadow: false, patchMat: patchNightProp }));

  if (bulbGeos.length) {
    const bm = new THREE.Mesh(
      mergeGeometries(bulbGeos, false),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.3, 1.9) })
    );
    bulbGeos.forEach((g) => g.dispose());
    trackRoot.add(bm);
  }
  if (coneGeos.length) {
    const cm = new THREE.Mesh(
      mergeGeometries(coneGeos, false),
      new THREE.MeshBasicMaterial({
        color: 0x99ccff,
        transparent: true,
        opacity: 0.022,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    coneGeos.forEach((g) => g.dispose());
    trackRoot.add(cm);
  }
  if (ledStripGeos.length) {
    const lm = new THREE.Mesh(
      mergeGeometries(ledStripGeos, false),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.18, 1.35, 1.72) })
    );
    ledStripGeos.forEach((g) => g.dispose());
    trackRoot.add(lm);
  }
  if (fencePostGeos.length) {
    const fm = new THREE.Mesh(mergeGeometries(fencePostGeos, false), metalTrimMat);
    fencePostGeos.forEach((g) => g.dispose());
    trackRoot.add(fm);
  }
  if (chevronGeos.length) {
    const chC = document.createElement('canvas');
    chC.width = 256;
    chC.height = 128;
    const ctx = chC.getContext('2d');
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#ffdf2b';
    ctx.lineWidth = 22;
    for (let x = 42; x < 230; x += 68) {
      ctx.beginPath();
      ctx.moveTo(x - 24, 22);
      ctx.lineTo(x + 18, 64);
      ctx.lineTo(x - 24, 106);
      ctx.stroke();
    }
    const chTex = new THREE.CanvasTexture(chC);
    chTex.colorSpace = THREE.SRGBColorSpace;
    const chMat = new THREE.MeshStandardMaterial({
      map: chTex,
      emissiveMap: chTex,
      emissive: new THREE.Color(0xffcc33),
      emissiveIntensity: 1.9,
      roughness: 0.4,
    });
    chMat.userData.ownedTextures = [chTex];
    const chm = new THREE.Mesh(mergeGeometries(chevronGeos, false), chMat);
    chevronGeos.forEach((g) => g.dispose());
    trackRoot.add(chm);
  }

  // 7. Illuminated Neon Start/Finish Overhead Truss Gantry
  const s0 = spline.sampleAtS(0);
  const gantry = new THREE.Group();
  gantry.position.copy(s0.pos);
  gantry.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(s0.right, s0.up, s0.tangent));
  const halfSpan = s0.halfWidth + 2.5;
  const gPillar = new THREE.BoxGeometry(0.75, 8.6, 1.0);
  const gL = new THREE.Mesh(gPillar, metalTrimMat);
  gL.position.set(-halfSpan, 4.3, 0);
  const gR = new THREE.Mesh(gPillar, metalTrimMat);
  gR.position.set(halfSpan, 4.3, 0);
  const gTop = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 1.5, 1.65, 1.7), metalTrimMat);
  gTop.position.set(0, 7.8, 0);
  gantry.add(gL, gR, gTop);

  const neonBarMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 2.1, 2.6) });
  const neonBar = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2, 0.16, 1.85), neonBarMat);
  neonBar.position.set(0, 6.95, 0);
  gantry.add(neonBar);

  const bCanvas = document.createElement('canvas');
  bCanvas.width = 1024;
  bCanvas.height = 192;
  const bCtx = bCanvas.getContext('2d');
  bCtx.fillStyle = '#070b14';
  bCtx.fillRect(0, 0, 1024, 192);
  bCtx.fillStyle = '#00e5ff';
  bCtx.fillRect(0, 0, 1024, 10);
  bCtx.fillStyle = '#ff2a85';
  bCtx.fillRect(0, 182, 1024, 10);
  bCtx.fillStyle = '#eef8ff';
  bCtx.font = '700 66px system-ui, -apple-system, sans-serif';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillText('CIRCUITO NOTTURNO  //  GP', 512, 98);
  const bTex = new THREE.CanvasTexture(bCanvas);
  bTex.colorSpace = THREE.SRGBColorSpace;
  const bMat = new THREE.MeshStandardMaterial({
    map: bTex,
    emissiveMap: bTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.5,
    roughness: 0.3,
  });
  bMat.userData.ownedTextures = [bTex];
  const sF = new THREE.Mesh(new THREE.PlaneGeometry(halfSpan * 1.85, 1.38), bMat);
  sF.position.set(0, 7.8, -0.88);
  sF.rotation.y = Math.PI;
  const sB = new THREE.Mesh(new THREE.PlaneGeometry(halfSpan * 1.85, 1.38), bMat);
  sB.position.set(0, 7.8, 0.88);
  gantry.add(sF, sB);

  const startLightMats = [];
  for (let i = 0; i < 5; i++) {
    const lm = new THREE.MeshStandardMaterial({
      color: 0x220808,
      emissive: 0x000000,
      emissiveIntensity: 3.6,
      roughness: 0.2,
    });
    startLightMats.push(lm);
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 16), lm);
    pod.rotation.x = Math.PI / 2;
    pod.position.set((i - 2) * 1.15, 6.55, -0.88);
    gantry.add(pod);
  }
  trackRoot.add(gantry);

  // 8. Rolling Pool of 5 Dynamic PointLights reassigned each frame to the closest fixtures near the player!
  const dynamicLights = [];
  for (let i = 0; i < 5; i++) {
    const pl = new THREE.PointLight(0x88ccff, 38, 34, 1.65);
    pl.castShadow = false;
    trackRoot.add(pl);
    dynamicLights.push(pl);
  }

  return {
    id: 'night',
    name: 'Circuito Notturno',
    subtitle: 'Wet-Tarmac Neon Night Street Circuit',
    isWet: true,
    gripMultiplier: 0.88,
    root: trackRoot,
    spline,
    startLightMats,
    update(dt, elapsed, focusPos) {
      envU.uTime.value = elapsed;
      if (!focusPos) return;
      // Assign the 5 real PointLights to the 5 nearest streetlamps/neon sources around the active car
      const ranked = [];
      for (let i = 0; i < lightSources.length; i++) {
        const ls = lightSources[i];
        const dx = ls.x - focusPos.x;
        const dz = ls.z - focusPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 3600) ranked.push({ ls, d2 });
      }
      ranked.sort((a, b) => a.d2 - b.d2);
      for (let i = 0; i < dynamicLights.length; i++) {
        const pl = dynamicLights[i];
        if (i < ranked.length) {
          const { ls } = ranked[i];
          pl.position.set(ls.x, ls.y, ls.z);
          pl.color.setHex(ls.rgbHex);
          pl.intensity = 42;
        } else {
          pl.intensity = 0;
        }
      }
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
