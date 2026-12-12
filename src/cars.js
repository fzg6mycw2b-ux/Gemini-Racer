import * as THREE from 'three';

/**
 * Curated 7-car studio roster led by the Alfa Romeo Giulia Quadrifoglio.
 * Every vehicle has authentic mass, weight balance, drivetrain, torque curve, gear ratios, aero, and audio architecture.
 */
export const CAR_CATALOG = [
  {
    id: 'giulia_qv',
    brand: 'Alfa Romeo',
    name: 'Giulia Quadrifoglio',
    shortName: 'GIULIA QV',
    tagline: '2.9L Twin-Turbo V6 • 510 HP • RWD',
    hero: true,
    drivetrain: 'RWD',
    frontDriveBias: 0.0,
    mass: 1620,
    frontWeightRatio: 0.50,
    peakPowerHp: 510,
    peakTorqueNm: 600,
    redlineRpm: 7200,
    idleRpm: 850,
    shiftRpm: 6850,
    gearRatios: [4.71, 3.14, 2.11, 1.67, 1.28, 1.00, 0.84, 0.67],
    finalDrive: 3.09,
    dragCoeff: 0.32,
    downforceCoeff: 0.42,
    gripFactor: 1.03,
    driftAgility: 1.08,
    engineVoice: 'v6_tt',
    aspiration: 'twin_turbo',
    caliperColor: '#f2b705', // Iconic Giallo Modena yellow brake calipers
    paints: [
      { name: 'Rosso Competizione', hex: '#d11524', metalness: 0.54, roughness: 0.11, clearcoat: 1.0 },
      { name: 'Montecarlo Blue', hex: '#144ec2', metalness: 0.58, roughness: 0.11, clearcoat: 1.0 },
      { name: 'Verde Montreal', hex: '#008c54', metalness: 0.58, roughness: 0.11, clearcoat: 1.0 },
      { name: 'Trofeo White', hex: '#f4f2ec', metalness: 0.22, roughness: 0.12, clearcoat: 1.0 },
      { name: 'Vulcano Black', hex: '#232833', metalness: 0.56, roughness: 0.13, clearcoat: 1.0 },
    ],
    defaultPaintIndex: 0,
  },
  {
    id: 'porsche_gt3rs',
    brand: 'Porsche',
    name: '911 GT3 RS (991.2)',
    shortName: '911 GT3 RS',
    tagline: '4.0L NA Flat-6 • 520 HP • RR',
    drivetrain: 'RWD',
    frontDriveBias: 0.0,
    mass: 1430,
    frontWeightRatio: 0.40,
    peakPowerHp: 520,
    peakTorqueNm: 470,
    redlineRpm: 9000,
    idleRpm: 950,
    shiftRpm: 8750,
    gearRatios: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84],
    finalDrive: 3.97,
    dragCoeff: 0.36,
    downforceCoeff: 0.82,
    gripFactor: 1.10,
    driftAgility: 1.02,
    engineVoice: 'flat6',
    aspiration: 'na',
    caliperColor: '#f2b705',
    paints: [
      { name: 'Lizard Green', hex: '#43b02a', metalness: 0.28, roughness: 0.16, clearcoat: 1.0 },
      { name: 'GT Silver', hex: '#9ea5ae', metalness: 0.82, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Miami Blue', hex: '#0093b2', metalness: 0.30, roughness: 0.15, clearcoat: 1.0 },
      { name: 'Guards Red', hex: '#c8102e', metalness: 0.25, roughness: 0.15, clearcoat: 1.0 },
    ],
    defaultPaintIndex: 0,
  },
  {
    id: 'huracan_lp610',
    brand: 'Lamborghini',
    name: 'Huracán LP610-4',
    shortName: 'HURACÁN V10',
    tagline: '5.2L NA V10 • 610 HP • AWD',
    drivetrain: 'AWD',
    frontDriveBias: 0.30,
    mass: 1553,
    frontWeightRatio: 0.42,
    peakPowerHp: 610,
    peakTorqueNm: 560,
    redlineRpm: 8500,
    idleRpm: 900,
    shiftRpm: 8250,
    gearRatios: [3.13, 2.08, 1.53, 1.19, 0.95, 0.78, 0.65],
    finalDrive: 4.46,
    dragCoeff: 0.35,
    downforceCoeff: 0.64,
    gripFactor: 1.08,
    driftAgility: 1.00,
    engineVoice: 'v10',
    aspiration: 'na',
    caliperColor: '#ff6600',
    paints: [
      { name: 'Giallo Inti', hex: '#e8b308', metalness: 0.62, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Arancio Borealis', hex: '#eb5206', metalness: 0.65, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Bianco Monocerus', hex: '#ecece8', metalness: 0.22, roughness: 0.15, clearcoat: 1.0 },
      { name: 'Grigio Titans', hex: '#464a52', metalness: 0.55, roughness: 0.34, clearcoat: 0.3 },
    ],
    defaultPaintIndex: 0,
  },
  {
    id: 'ct5v_blackwing',
    brand: 'Cadillac',
    name: 'CT5-V Blackwing',
    shortName: 'CT5-V BW',
    tagline: '6.2L Supercharged V8 • 668 HP • RWD',
    drivetrain: 'RWD',
    frontDriveBias: 0.0,
    mass: 1870,
    frontWeightRatio: 0.53,
    peakPowerHp: 668,
    peakTorqueNm: 893,
    redlineRpm: 6600,
    idleRpm: 720,
    shiftRpm: 6350,
    gearRatios: [2.66, 1.78, 1.30, 1.00, 0.80, 0.63],
    finalDrive: 3.73,
    dragCoeff: 0.34,
    downforceCoeff: 0.48,
    gripFactor: 1.01,
    driftAgility: 1.10,
    engineVoice: 'v8_sc',
    aspiration: 'supercharger',
    caliperColor: '#c81e2b',
    paints: [
      { name: 'Radiant Red', hex: '#8f0e1c', metalness: 0.72, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Electric Blue', hex: '#1458b8', metalness: 0.74, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Raven Black', hex: '#121318', metalness: 0.62, roughness: 0.15, clearcoat: 1.0 },
      { name: 'Summit White', hex: '#e9eae8', metalness: 0.20, roughness: 0.15, clearcoat: 1.0 },
    ],
    defaultPaintIndex: 0,
  },
  {
    id: 'gtr_r35',
    brand: 'Nissan',
    name: 'GT-R (R35)',
    shortName: 'GT-R R35',
    tagline: '3.8L Twin-Turbo V6 • 565 HP • ATTESA AWD',
    drivetrain: 'AWD',
    frontDriveBias: 0.38,
    mass: 1752,
    frontWeightRatio: 0.54,
    peakPowerHp: 565,
    peakTorqueNm: 633,
    redlineRpm: 7100,
    idleRpm: 800,
    shiftRpm: 6850,
    gearRatios: [4.06, 2.30, 1.59, 1.25, 1.00, 0.80],
    finalDrive: 3.70,
    dragCoeff: 0.29,
    downforceCoeff: 0.54,
    gripFactor: 1.09,
    driftAgility: 0.98,
    engineVoice: 'v6_tt',
    aspiration: 'twin_turbo',
    caliperColor: '#d97706',
    paints: [
      { name: 'Blaze Metallic', hex: '#c83a0b', metalness: 0.72, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Bayside Blue', hex: '#0d47a1', metalness: 0.75, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Pearl White', hex: '#ecece8', metalness: 0.28, roughness: 0.15, clearcoat: 1.0 },
      { name: 'Gun Metallic', hex: '#383d46', metalness: 0.78, roughness: 0.16, clearcoat: 1.0 },
    ],
    defaultPaintIndex: 1,
  },
  {
    id: 'mustang_gt',
    brand: 'Ford',
    name: 'Mustang GT (S550)',
    shortName: 'MUSTANG GT',
    tagline: '5.0L Coyote V8 • 460 HP • RWD',
    drivetrain: 'RWD',
    frontDriveBias: 0.0,
    mass: 1680,
    frontWeightRatio: 0.53,
    peakPowerHp: 460,
    peakTorqueNm: 570,
    redlineRpm: 7400,
    idleRpm: 720,
    shiftRpm: 7100,
    gearRatios: [3.66, 2.43, 1.69, 1.32, 1.00, 0.65],
    finalDrive: 3.73,
    dragCoeff: 0.34,
    downforceCoeff: 0.36,
    gripFactor: 0.99,
    driftAgility: 1.12,
    engineVoice: 'v8_na',
    aspiration: 'na',
    caliperColor: '#dc2626',
    paints: [
      { name: 'Race Red', hex: '#c9121e', metalness: 0.40, roughness: 0.15, clearcoat: 1.0 },
      { name: 'Kona Blue', hex: '#12296b', metalness: 0.72, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Magnetic Grey', hex: '#444850', metalness: 0.76, roughness: 0.16, clearcoat: 1.0 },
      { name: 'Oxford White', hex: '#ecebe6', metalness: 0.18, roughness: 0.16, clearcoat: 1.0 },
    ],
    defaultPaintIndex: 1,
  },
  {
    id: 'mclaren_p1',
    brand: 'McLaren',
    name: 'P1',
    shortName: 'MCLAREN P1',
    tagline: '3.8L TT V8 Hybrid • 903 HP • RWD',
    drivetrain: 'RWD',
    frontDriveBias: 0.0,
    mass: 1490,
    frontWeightRatio: 0.42,
    peakPowerHp: 903,
    peakTorqueNm: 900,
    redlineRpm: 8500,
    idleRpm: 950,
    shiftRpm: 8250,
    gearRatios: [3.40, 2.38, 1.77, 1.37, 1.09, 0.88, 0.72],
    finalDrive: 3.42,
    dragCoeff: 0.34,
    downforceCoeff: 1.05,
    gripFactor: 1.14,
    driftAgility: 1.04,
    engineVoice: 'v8_tt_hybrid',
    aspiration: 'twin_turbo',
    caliperColor: '#f59e0b',
    paints: [
      { name: 'Volcano Yellow', hex: '#e89b08', metalness: 0.68, roughness: 0.13, clearcoat: 1.0 },
      { name: 'Papaya Spark', hex: '#eb5e0b', metalness: 0.70, roughness: 0.13, clearcoat: 1.0 },
      { name: 'Onyx Black', hex: '#14161b', metalness: 0.65, roughness: 0.14, clearcoat: 1.0 },
      { name: 'Cerulean Blue', hex: '#0b6fb8', metalness: 0.70, roughness: 0.14, clearcoat: 1.0 },
    ],
    defaultPaintIndex: 0,
  },
];

export function getCarSpec(id) {
  return CAR_CATALOG.find((c) => c.id === id) || CAR_CATALOG[0];
}

// Shared procedural soft elliptical ambient-occlusion contact shadow texture
let cachedShadowTex = null;
function getContactShadowTexture() {
  if (cachedShadowTex) return cachedShadowTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 512);
  const g = ctx.createRadialGradient(128, 256, 26, 128, 256, 124);
  g.addColorStop(0.0, 'rgba(0,0,0,0.88)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.84, 'rgba(0,0,0,0.20)');
  g.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.save();
  ctx.scale(1.0, 2.0);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  ctx.restore();
  cachedShadowTex = new THREE.CanvasTexture(c);
  return cachedShadowTex;
}

// Procedural 2x2 twill carbon-fiber weave texture for Giulia QV hood/splitter/diffuser
let cachedCarbonTex = null;
function getCarbonWeaveTexture() {
  if (cachedCarbonTex) return cachedCarbonTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const diag = ((x + y) / 8) % 2 === 0;
      ctx.fillStyle = diag ? '#2a2d34' : '#1b1d22';
      ctx.fillRect(x, y, 7, 3);
      ctx.fillStyle = diag ? '#1a1c21' : '#262930';
      ctx.fillRect(x, y + 4, 7, 3);
    }
  }
  cachedCarbonTex = new THREE.CanvasTexture(c);
  cachedCarbonTex.wrapS = THREE.RepeatWrapping;
  cachedCarbonTex.wrapT = THREE.RepeatWrapping;
  cachedCarbonTex.repeat.set(14, 14);
  cachedCarbonTex.colorSpace = THREE.SRGBColorSpace;
  return cachedCarbonTex;
}

/**
 * Clones a loaded car GLB, upgrades body paint to MeshPhysicalMaterial clearcoat (preserving artist AO/normal maps),
 * configures working emissive headlights/taillights/brake lights, extracts wheel steer/spin/caliper pivots,
 * and adds a grounded contact shadow plane.
 */
export class CarRig {
  constructor(spec, manifestEntry, gltfLod0, gltfLod1, { isPlayer = false, paintIndex } = {}) {
    this.spec = spec;
    this.meta = manifestEntry;
    this.isPlayer = isPlayer;
    this.paintIndex = paintIndex ?? spec.defaultPaintIndex;

    this.root = new THREE.Group();
    this.root.name = `Car_${spec.id}`;

    // Grounded elliptical AO contact shadow directly beneath wheels
    const shW = manifestEntry.width * 1.18;
    const shL = manifestEntry.length * 1.12;
    const shGeo = new THREE.PlaneGeometry(shW, shL);
    shGeo.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.contactShadow = new THREE.Mesh(shGeo, shMat);
    this.contactShadow.position.y = 0.015;
    this.root.add(this.contactShadow);

    // LOD container: LOD0 always active for player; AI cars swap smoothly to LOD1 beyond 26m
    this.lod0Group = this._buildVisualClone(gltfLod0.scene, true);
    this.lod1Group = gltfLod1 ? this._buildVisualClone(gltfLod1.scene, false) : null;

    this.root.add(this.lod0Group.container);
    if (this.lod1Group) {
      this.lod1Group.container.visible = false;
      this.root.add(this.lod1Group.container);
    }

    // Player night-track real SpotLight headlights + glowing rear brake-light glow meshes
    this.headlightSpots = [];
    if (isPlayer) {
      const hw = manifestEntry.width * 0.34;
      const fz = manifestEntry.length * 0.45;
      for (const side of [-1, 1]) {
        const spot = new THREE.SpotLight(0xfff4e0, 0, 75, Math.PI * 0.24, 0.62, 1.4);
        spot.position.set(side * hw, 0.68, fz);
        const tgt = new THREE.Object3D();
        tgt.position.set(side * hw * 0.8, 0.05, fz + 26);
        this.lod0Group.bodyPivot.add(spot);
        this.lod0Group.bodyPivot.add(tgt);
        spot.target = tgt;
        this.headlightSpots.push(spot);
      }
    }

    this.applyPaint(this.paintIndex);
    this.setHeadlights(false);
  }

  _buildVisualClone(srcScene, isHigh) {
    const clone = srcScene.clone(true);
    const container = new THREE.Group();
    const bodyPivot = new THREE.Group();
    container.add(bodyPivot);

    const paintMaterials = [];
    const brakeMaterials = [];
    const headlightMaterials = [];
    const caliperMaterials = [];

    const wheels = {
      steerFL: null,
      steerFR: null,
      hubRL: null,
      hubRR: null,
      spinFL: null,
      spinFR: null,
      spinRL: null,
      spinRR: null,
    };

    // Upgrade materials cleanly per semantic role tagged in tools/process-cars.mjs
    const matUpgradeCache = new Map();
    clone.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = isHigh;
      obj.receiveShadow = true;

      const origMats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = origMats.map((m) => {
        if (!m) return m;
        if (matUpgradeCache.has(m)) return matUpgradeCache.get(m);

        const role = m.userData?.role || 'other';
        let outMat;

        if (role === 'paint') {
          // Studio-grade clearcoated metallic automotive paint preserving artist AO & normal maps
          outMat = new THREE.MeshPhysicalMaterial({
            color: m.color ? m.color.clone() : new THREE.Color(0xd11524),
            map: m.map || null,
            normalMap: m.normalMap || null,
            aoMap: m.aoMap || null,
            aoMapIntensity: 0.80,
            metalness: 0.50,
            roughness: 0.13,
            clearcoat: 1.0,
            clearcoatRoughness: 0.028,
            reflectivity: 1.0,
            envMapIntensity: 2.05,
          });
          paintMaterials.push(outMat);
        } else if (role === 'carbon') {
          outMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(0x2c313b),
            map: m.map || getCarbonWeaveTexture(),
            normalMap: m.normalMap || null,
            roughness: 0.20,
            metalness: 0.28,
            clearcoat: 0.95,
            clearcoatRoughness: 0.055,
            envMapIntensity: 1.55,
          });
        } else if (role === 'caliper') {
          const calCol = new THREE.Color(this.spec.caliperColor || '#f2b705');
          outMat = new THREE.MeshPhysicalMaterial({
            color: calCol,
            emissive: calCol,
            emissiveIntensity: 0.14,
            roughness: 0.20,
            metalness: 0.32,
            clearcoat: 0.92,
            clearcoatRoughness: 0.06,
            envMapIntensity: 1.5,
          });
          caliperMaterials.push(outMat);
        } else if (role === 'glass') {
          const isHeadlightLens = /light_glass|clear_glass|outerclear/i.test(m.name || '');
          outMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(isHeadlightLens ? 0xf0f6ff : 0x0d131d),
            roughness: 0.03,
            metalness: 0.10,
            clearcoat: 1.0,
            clearcoatRoughness: 0.025,
            transparent: true,
            opacity: isHeadlightLens ? 0.14 : 0.62,
            depthWrite: !isHeadlightLens,
            envMapIntensity: 1.95,
          });
        } else if (role === 'taillight') {
          outMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(0xb80b18),
            map: m.map || null,
            emissive: new THREE.Color(0xff1422),
            emissiveIntensity: 0.72,
            roughness: 0.08,
            metalness: 0.1,
            clearcoat: 1.0,
            transparent: m.transparent,
            opacity: m.transparent ? Math.max(0.78, m.opacity) : 1.0,
          });
          brakeMaterials.push(outMat);
        } else if (role === 'headlight') {
          outMat = new THREE.MeshStandardMaterial({
            color: m.color ? m.color.clone() : new THREE.Color(0xeef6ff),
            map: m.map || null,
            emissive: new THREE.Color(0xfff6e8),
            emissiveIntensity: 0.5,
            roughness: 0.14,
            metalness: 0.5,
          });
          headlightMaterials.push(outMat);
        } else if (role === 'wheel') {
          outMat = m.clone();
          if (outMat.transmission) outMat.transmission = 0;
          if (outMat.envMapIntensity !== undefined) outMat.envMapIntensity = 1.55;
        } else {
          outMat = m.clone();
          if (outMat.transmission) {
            outMat.transmission = 0;
            outMat.transparent = true;
            outMat.opacity = Math.min(outMat.opacity ?? 0.65, 0.65);
          }
          if (outMat.envMapIntensity !== undefined) outMat.envMapIntensity = 1.45;
        }
        matUpgradeCache.set(m, outMat);
        return outMat;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });

    // Reparent CarBody into spring-damped bodyPivot while wheels remain directly on container (at road ground level!)
    const carRoot = clone.getObjectByName('CarRoot') || clone;
    const children = [...carRoot.children];
    for (const ch of children) {
      if (ch.name === 'CarBody') {
        bodyPivot.add(ch);
      } else {
        container.add(ch);
        if (ch.name === 'WheelSteer_FL') {
          wheels.steerFL = ch;
          wheels.spinFL = ch.getObjectByName('WheelSpin_FL');
        } else if (ch.name === 'WheelSteer_FR') {
          wheels.steerFR = ch;
          wheels.spinFR = ch.getObjectByName('WheelSpin_FR');
        } else if (ch.name === 'WheelHub_RL') {
          wheels.hubRL = ch;
          wheels.spinRL = ch.getObjectByName('WheelSpin_RL');
        } else if (ch.name === 'WheelHub_RR') {
          wheels.hubRR = ch;
          wheels.spinRR = ch.getObjectByName('WheelSpin_RR');
        }
      }
    }

    return {
      container,
      bodyPivot,
      wheels,
      paintMaterials,
      brakeMaterials,
      brakeGlowMat: null,
      headlightMaterials,
      caliperMaterials,
    };
  }

  applyPaint(index) {
    const paints = this.spec.paints;
    this.paintIndex = ((index % paints.length) + paints.length) % paints.length;
    const p = paints[this.paintIndex];
    for (const grp of [this.lod0Group, this.lod1Group]) {
      if (!grp) continue;
      for (const m of grp.paintMaterials) {
        // Only overwrite color cleanly; if a model has a white/AO texture map, tinting via .color preserves AO shading!
        m.color.set(p.hex);
        m.metalness = p.metalness;
        m.roughness = p.roughness;
        m.clearcoat = p.clearcoat;
        m.needsUpdate = true;
      }
    }
  }

  setHeadlights(onNight) {
    for (const spot of this.headlightSpots) {
      spot.intensity = onNight ? 85 : 0;
    }
    for (const grp of [this.lod0Group, this.lod1Group]) {
      if (!grp) continue;
      for (const m of grp.headlightMaterials) {
        m.emissiveIntensity = onNight ? 1.35 : 0.04;
      }
    }
  }

  updateVisuals(state, cameraPos, isNight) {
    // Distance LOD switch for AI cars (always LOD0 for player car)
    if (!this.isPlayer && this.lod1Group && cameraPos) {
      const distSq = this.root.position.distanceToSquared(cameraPos);
      const useLod1 = distSq > 900; // 30 meters
      this.lod0Group.container.visible = !useLod1;
      this.lod1Group.container.visible = useLod1;
    }

    const activeGrp = !this.isPlayer && this.lod1Group && this.lod1Group.container.visible
      ? this.lod1Group
      : this.lod0Group;

    // Suspension pitch, roll, and slight heave on chassis body (wheels stay planted on road!)
    activeGrp.bodyPivot.rotation.x = state.pitch;
    activeGrp.bodyPivot.rotation.z = state.roll;
    activeGrp.bodyPivot.position.y = state.heave;

    // Independent 4-wheel spin + front wheel steering (with automatic visual counter-steer during drifts!)
    const w = activeGrp.wheels;
    const steer = state.visualSteerAngle;
    if (w.steerFL) w.steerFL.rotation.y = steer;
    if (w.steerFR) w.steerFR.rotation.y = steer;
    if (w.spinFL) w.spinFL.rotation.x = state.wheelSpinF;
    if (w.spinFR) w.spinFR.rotation.x = state.wheelSpinF;
    if (w.spinRL) w.spinRL.rotation.x = state.wheelSpinR;
    if (w.spinRR) w.spinRR.rotation.x = state.wheelSpinR;

    // Brake light & reverse light emissives
    const braking = state.brake > 0.08 || state.handbrake > 0.5;
    const reversing = state.gear === -1;
    const tailEm = braking ? 3.8 : isNight ? 1.45 : 0.65;
    for (const m of activeGrp.brakeMaterials) {
      m.emissive.setHex(reversing ? 0xffffff : 0xff1122);
      m.emissiveIntensity = tailEm;
    }
    if (activeGrp.brakeGlowMat) {
      activeGrp.brakeGlowMat.opacity = braking ? 0.52 : isNight ? 0.14 : 0.0;
    }
  }

  getWheelWorldPositions() {
    const out = [];
    const w = this.meta.wheels;
    for (const key of ['FL', 'FR', 'RL', 'RR']) {
      const c = w[key].center;
      const v = new THREE.Vector3(c[0], 0.02, c[2]).applyMatrix4(this.root.matrixWorld);
      out.push(v);
    }
    return out;
  }
}
