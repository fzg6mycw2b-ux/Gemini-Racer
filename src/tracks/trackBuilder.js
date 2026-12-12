import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Closed 3D racing circuit spline with elevation, road width, camber banking,
 * racing-line lateral offset, fast closest-point projection, and 3D road/kerb builders.
 */
export class TrackSpline {
  constructor(controlNodes, sampleCount = 960) {
    this.controlNodes = controlNodes;
    this.sampleCount = sampleCount;

    const pts = controlNodes.map((n) => new THREE.Vector3(n.x, n.y, n.z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
    this.totalLength = this.curve.getLength();

    // Arc-length parameterized samples for O(1) distance queries and uniform road quads
    this.samples = [];
    const nCtrl = controlNodes.length;
    const rawPts = this.curve.getSpacedPoints(sampleCount);

    for (let i = 0; i < sampleCount; i++) {
      const u = i / sampleCount;
      const p = rawPts[i];
      const pNext = rawPts[(i + 1) % sampleCount];
      const pPrev = rawPts[(i - 1 + sampleCount) % sampleCount];

      const tangent = new THREE.Vector3().subVectors(pNext, pPrev).normalize();
      // Right vector (on track plane, XZ right of tangent: tangent x up)
      const flatRight = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();

      // Interpolate width & banking from control nodes smoothly
      const fIdx = u * nCtrl;
      const i0 = Math.floor(fIdx) % nCtrl;
      const i1 = (i0 + 1) % nCtrl;
      const frac = fIdx - Math.floor(fIdx);
      const sm = frac * frac * (3 - 2 * frac);
      const width = THREE.MathUtils.lerp(controlNodes[i0].w ?? 12.0, controlNodes[i1].w ?? 12.0, sm);
      const bank = THREE.MathUtils.lerp(controlNodes[i0].bank ?? 0.0, controlNodes[i1].bank ?? 0.0, sm);

      // Apply road camber banking rotation around tangent
      const bankQuat = new THREE.Quaternion().setFromAxisAngle(tangent, bank);
      const right = flatRight.clone().applyQuaternion(bankQuat).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

      // Signed horizontal curvature kappa (+ left, - right)
      const tPrev = new THREE.Vector3().subVectors(p, pPrev).setY(0).normalize();
      const tNext = new THREE.Vector3().subVectors(pNext, p).setY(0).normalize();
      const crossY = tPrev.x * tNext.z - tPrev.z * tNext.x;
      const segLen = Math.max(0.01, p.distanceTo(pPrev));
      const kappa = crossY / segLen;

      this.samples.push({
        s: u * this.totalLength,
        u,
        pos: p.clone(),
        tangent,
        right,
        up,
        width,
        halfWidth: width * 0.5,
        bank,
        kappa,
        racingOffset: 0,
        aiSpeed: 60,
      });
    }

    // Smooth curvature & derive optimal apex-clipping racing line + AI speed profile
    const smoothK = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      let sum = 0;
      for (let k = -6; k <= 6; k++) {
        sum += this.samples[(i + k + sampleCount) % sampleCount].kappa;
      }
      smoothK[i] = sum / 13;
    }
    for (let i = 0; i < sampleCount; i++) {
      this.samples[i].kappa = smoothK[i];
      // Apex-clipping lateral offset (inside of corner)
      const desired = THREE.MathUtils.clamp(smoothK[i] * 78, -0.58, 0.58) * (this.samples[i].halfWidth - 1.7);
      this.samples[i].racingOffset = desired;
    }

    // Spatial hash grid + AABB bounds for instant O(1) closest-point & terrain height lookups
    this.cellSize = 24;
    this.grid = new Map();
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < sampleCount; i++) {
      const p = this.samples[i].pos;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      const gx = Math.floor(p.x / this.cellSize);
      const gz = Math.floor(p.z / this.cellSize);
      const key = `${gx},${gz}`;
      if (!this.grid.has(key)) this.grid.set(key, []);
      this.grid.get(key).push(i);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
    this._fastRes = { dist: 0, surfaceY: 0, halfWidth: 0, lateral: 0 };
  }

  /**
   * Zero-allocation fast road proximity query for terrain & prop generation.
   * Returns null immediately if farther than maxDist from the track!
   */
  findClosestFast(x, z, maxDist = 60) {
    const b = this.bounds;
    if (x < b.minX - maxDist || x > b.maxX + maxDist || z < b.minZ - maxDist || z > b.maxZ + maxDist) {
      return null;
    }
    const maxD2 = maxDist * maxDist;
    const radiusCells = Math.ceil(maxDist / this.cellSize);
    const gx = Math.floor(x / this.cellSize);
    const gz = Math.floor(z / this.cellSize);
    let bestIdx = -1;
    let bestD2 = maxD2;
    for (let ox = -radiusCells; ox <= radiusCells; ox++) {
      for (let oz = -radiusCells; oz <= radiusCells; oz++) {
        const bucket = this.grid.get(`${gx + ox},${gz + oz}`);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const idx = bucket[k];
          const p = this.samples[idx].pos;
          const dx = x - p.x;
          const dz = z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = idx;
          }
        }
      }
    }
    if (bestIdx < 0) return null;
    const smp = this.samples[bestIdx];
    const lateral = (x - smp.pos.x) * smp.right.x + (z - smp.pos.z) * smp.right.z;
    const out = this._fastRes;
    out.dist = Math.sqrt(bestD2);
    out.halfWidth = smp.halfWidth;
    out.lateral = lateral;
    out.surfaceY = smp.pos.y + lateral * smp.right.y;
    return out;
  }

  sampleAtS(s) {
    const wrapped = ((s % this.totalLength) + this.totalLength) % this.totalLength;
    const f = (wrapped / this.totalLength) * this.sampleCount;
    const i0 = Math.floor(f) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const t = f - Math.floor(f);
    const a = this.samples[i0];
    const b = this.samples[i1];

    return {
      s: wrapped,
      pos: a.pos.clone().lerp(b.pos, t),
      tangent: a.tangent.clone().lerp(b.tangent, t).normalize(),
      right: a.right.clone().lerp(b.right, t).normalize(),
      up: a.up.clone().lerp(b.up, t).normalize(),
      halfWidth: THREE.MathUtils.lerp(a.halfWidth, b.halfWidth, t),
      kappa: THREE.MathUtils.lerp(a.kappa, b.kappa, t),
      racingOffset: THREE.MathUtils.lerp(a.racingOffset, b.racingOffset, t),
    };
  }

  /**
   * Fast closest spline projection around optional hint index.
   * Returns { s, index, pos, tangent, right, up, lateral, surfaceY, halfWidth, distSq }.
   */
  findClosest(x, z, hintIndex = -1) {
    let bestIdx = 0;
    let bestD2 = Infinity;

    if (hintIndex >= 0) {
      const n = this.sampleCount;
      for (let d = -26; d <= 26; d++) {
        const idx = (hintIndex + d + n) % n;
        const p = this.samples[idx].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = idx;
        }
      }
    }

    if (bestD2 > 900) {
      // Fallback to spatial grid + full scan if far from hint
      const gx = Math.floor(x / this.cellSize);
      const gz = Math.floor(z / this.cellSize);
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const bucket = this.grid.get(`${gx + ox},${gz + oz}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const idx = bucket[k];
            const p = this.samples[idx].pos;
            const dx = x - p.x;
            const dz = z - p.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestIdx = idx;
            }
          }
        }
      }
      if (!isFinite(bestD2)) {
        for (let idx = 0; idx < this.sampleCount; idx++) {
          const p = this.samples[idx].pos;
          const dx = x - p.x;
          const dz = z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = idx;
          }
        }
      }
    }

    // Sub-segment linear projection for silky-smooth elevation & lateral offset
    const n = this.sampleCount;
    const prev = this.samples[(bestIdx - 1 + n) % n];
    const curr = this.samples[bestIdx];
    const next = this.samples[(bestIdx + 1) % n];

    const dxC = x - curr.pos.x;
    const dzC = z - curr.pos.z;
    const along = dxC * curr.tangent.x + dzC * curr.tangent.z;
    const segLen = this.totalLength / n;
    const frac = THREE.MathUtils.clamp(along / segLen, -0.5, 0.5);

    const refA = frac >= 0 ? curr : prev;
    const refB = frac >= 0 ? next : curr;
    const t = frac >= 0 ? frac : 1 + frac;

    const pos = refA.pos.clone().lerp(refB.pos, t);
    const tangent = refA.tangent.clone().lerp(refB.tangent, t).normalize();
    const right = refA.right.clone().lerp(refB.right, t).normalize();
    const up = refA.up.clone().lerp(refB.up, t).normalize();
    const halfWidth = THREE.MathUtils.lerp(refA.halfWidth, refB.halfWidth, t);

    const lateral = (x - pos.x) * right.x + (z - pos.z) * right.z;
    const surfaceY = pos.y + lateral * right.y;
    const s = ((curr.s + frac * segLen) % this.totalLength + this.totalLength) % this.totalLength;

    return {
      s,
      index: bestIdx,
      pos,
      tangent,
      right,
      up,
      lateral,
      surfaceY,
      halfWidth,
      distSq: bestD2,
    };
  }

  /**
   * Builds the crowned asphalt road ribbon mesh with UV.x in [0..1] across road and UV.y in meters.
   */
  buildRoadMesh(material) {
    const n = this.sampleCount;
    const crossSegs = 6;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i <= n; i++) {
      const smp = this.samples[i % n];
      const vCoord = (i / n) * (this.totalLength / 6.5);
      for (let j = 0; j <= crossSegs; j++) {
        const u = j / crossSegs;
        const lat = (u - 0.5) * smp.width;
        // Subtle 5cm realistic road crown in center for water runoff
        const crown = (1.0 - Math.pow((u - 0.5) * 2, 2)) * 0.05;
        const px = smp.pos.x + smp.right.x * lat + smp.up.x * crown;
        const py = smp.pos.y + smp.right.y * lat + smp.up.y * crown;
        const pz = smp.pos.z + smp.right.z * lat + smp.up.z * crown;

        positions.push(px, py, pz);
        normals.push(smp.up.x, smp.up.y, smp.up.z);
        uvs.push(u, vCoord);
      }
    }

    const stride = crossSegs + 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < crossSegs; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('uv2', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.name = 'TrackRoadSurface';
    return mesh;
  }

  /**
   * Builds continuous 3D bevel-profiled apex & exit kerbs with alternating painted blocks.
   */
  buildProfiledKerbs(colorA, colorB, concreteSet, envU, patchFn) {
    const n = this.sampleCount;
    const geosA = [];
    const geosB = [];
    const kerbW = 0.85;
    const kerbH = 0.075;

    // Cross-section profile points (offset from road edge, height)
    const prof = [
      [0.0, -0.02],
      [0.18, kerbH],
      [kerbW - 0.14, kerbH],
      [kerbW, -0.06],
    ];

    const buildRun = (sideSign, iStart, iEnd) => {
      let toggle = false;
      for (let i = iStart; i < iEnd; i += 2) {
        const iNext = Math.min(i + 2, iEnd);
        const pos = [];
        const uvs = [];
        const idx = [];
        const steps = iNext - i;
        for (let k = 0; k <= steps; k++) {
          const smp = this.samples[(i + k) % n];
          const edgeLat = sideSign * smp.halfWidth;
          for (let p = 0; p < prof.length; p++) {
            const lat = edgeLat + sideSign * prof[p][0];
            const h = prof[p][1];
            pos.push(
              smp.pos.x + smp.right.x * lat + smp.up.x * h,
              smp.pos.y + smp.right.y * lat + smp.up.y * h,
              smp.pos.z + smp.right.z * lat + smp.up.z * h
            );
            uvs.push(p / (prof.length - 1), k * 0.5);
          }
        }
        for (let k = 0; k < steps; k++) {
          for (let p = 0; p < prof.length - 1; p++) {
            const a = k * prof.length + p;
            const b = a + 1;
            const c = a + prof.length;
            const d = c + 1;
            if (sideSign > 0) idx.push(a, b, c, b, d, c);
            else idx.push(a, c, b, b, c, d);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        g.setIndex(idx);
        g.computeVertexNormals();
        (toggle ? geosB : geosA).push(g);
        toggle = !toggle;
      }
    };

    // Place 3D kerbs wherever curvature exceeds threshold on inside & exit outside, plus start/finish chicane
    for (const side of [-1, 1]) {
      let runStart = -1;
      for (let i = 0; i < n; i++) {
        const k = this.samples[i].kappa;
        const active = Math.abs(k) > 0.0055 || i < 45 || i > n - 30;
        if (active && runStart < 0) runStart = i;
        else if (!active && runStart >= 0) {
          if (i - runStart >= 4) buildRun(side, runStart, i);
          runStart = -1;
        }
      }
      if (runStart >= 0) buildRun(side, runStart, n - 1);
    }

    const group = new THREE.Group();
    const makeMat = (hex) => {
      const m = new THREE.MeshStandardMaterial({
        color: hex,
        map: concreteSet.map,
        normalMap: concreteSet.normalMap,
        roughnessMap: concreteSet.roughnessMap,
        roughness: 0.78,
        metalness: 0.05,
      });
      if (patchFn && envU) patchFn(m, envU);
      return m;
    };

    if (geosA.length) {
      const mergedA = mergeGeometries(geosA, false);
      geosA.forEach((g) => g.dispose());
      const mA = new THREE.Mesh(mergedA, makeMat(colorA));
      mA.receiveShadow = true;
      mA.castShadow = true;
      group.add(mA);
    }
    if (geosB.length) {
      const mergedB = mergeGeometries(geosB, false);
      geosB.forEach((g) => g.dispose());
      const mB = new THREE.Mesh(mergedB, makeMat(colorB));
      mB.receiveShadow = true;
      mB.castShadow = true;
      group.add(mB);
    }
    return group;
  }

  /**
   * Builds painted start/finish checkered strip + staggered 5-car grid boxes.
   */
  buildStartGridMarkings() {
    const group = new THREE.Group();
    const s0 = this.sampleAtS(0);

    // Checkered start/finish line canvas texture
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d');
    const cols = 16, rows = 4;
    const cw = c.width / cols, ch = c.height / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        ctx.fillStyle = (r + col) % 2 === 0 ? '#ebeae4' : '#18191d';
        ctx.fillRect(col * cw, r * ch, cw, ch);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sfMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.72,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    sfMat.userData.ownedTextures = [tex];

    const sfGeo = new THREE.PlaneGeometry(s0.halfWidth * 1.88, 2.2);
    sfGeo.rotateX(-Math.PI / 2);
    const sfMesh = new THREE.Mesh(sfGeo, sfMat);
    const basis = new THREE.Matrix4().makeBasis(s0.right, s0.up, s0.tangent);
    sfMesh.quaternion.setFromRotationMatrix(basis);
    sfMesh.position.copy(s0.pos).addScaledVector(s0.up, 0.065);
    sfMesh.receiveShadow = true;
    group.add(sfMesh);

    // 5 Staggered starting grid boxes behind start line
    const boxMat = new THREE.MeshBasicMaterial({
      color: 0xe6e4dd,
      transparent: true,
      opacity: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const gridSlots = getStartingGridSlots(this, 5);
    for (const slot of gridSlots) {
      const box = new THREE.Group();
      const frontBar = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.22), boxMat);
      frontBar.rotation.x = -Math.PI / 2;
      frontBar.position.set(0, 0, 2.55);
      const sideL = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 1.5), boxMat);
      sideL.rotation.x = -Math.PI / 2;
      sideL.position.set(-1.11, 0, 1.9);
      const sideR = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 1.5), boxMat);
      sideR.rotation.x = -Math.PI / 2;
      sideR.position.set(1.11, 0, 1.9);
      box.add(frontBar, sideL, sideR);

      const m = new THREE.Matrix4().makeBasis(slot.right, slot.up, slot.tangent);
      box.quaternion.setFromRotationMatrix(m);
      box.position.copy(slot.pos).addScaledVector(slot.up, 0.068);
      group.add(box);
    }

    return group;
  }
}

export function getStartingGridSlots(spline, count = 5) {
  const slots = [];
  for (let i = 0; i < count; i++) {
    const s = spline.totalLength - (8 + i * 8.5);
    const smp = spline.sampleAtS(s);
    const lateral = i % 2 === 0 ? -2.45 : 2.45;
    const pos = smp.pos.clone().addScaledVector(smp.right, lateral);
    slots.push({
      gridPos: i + 1,
      s,
      lateral,
      pos,
      tangent: smp.tangent,
      right: smp.right,
      up: smp.up,
      yaw: Math.atan2(smp.tangent.x, smp.tangent.z),
    });
  }
  return slots;
}

function toFloat32Attribute(attr) {
  const count = attr.count;
  const itemSize = attr.itemSize;
  const arr = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    arr[i * itemSize] = attr.getX(i);
    if (itemSize >= 2) arr[i * itemSize + 1] = attr.getY(i);
    if (itemSize >= 3) arr[i * itemSize + 2] = attr.getZ(i);
    if (itemSize >= 4) arr[i * itemSize + 3] = attr.getW(i);
  }
  return new THREE.BufferAttribute(arr, itemSize);
}

/**
 * Spatial-clustered InstancedMesh builder.
 * De-quantizes KHR_mesh_quantization attributes before baking node transforms (preventing Int16 overflow!),
 * merges sub-meshes sharing the same material to minimize draw calls, and partitions into spatial sectors
 * so Three.js frustum culling skips off-screen foliage/props cleanly at 60 FPS!
 */
export function buildSpatialClusteredInstances(sourceGroup, matrices, { sectorSize = 95, castShadow = true, receiveShadow = true, patchMat } = {}) {
  const result = new THREE.Group();
  if (!matrices.length) return result;

  // Partition matrices into spatial buckets by world XZ
  const buckets = new Map();
  const tmpPos = new THREE.Vector3();
  for (const mat4 of matrices) {
    tmpPos.setFromMatrixPosition(mat4);
    const bx = Math.floor(tmpPos.x / sectorSize);
    const bz = Math.floor(tmpPos.z / sectorSize);
    const key = `${bx},${bz}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(mat4);
  }

  // Extract sub-meshes with de-quantized Float32 attributes & baked world transforms, grouped by material
  sourceGroup.updateMatrixWorld(true);
  const byMat = new Map();
  sourceGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      const src = obj.geometry;
      const geo = new THREE.BufferGeometry();
      if (src.attributes.position) geo.setAttribute('position', toFloat32Attribute(src.attributes.position));
      if (src.attributes.normal) geo.setAttribute('normal', toFloat32Attribute(src.attributes.normal));
      if (src.attributes.uv) geo.setAttribute('uv', toFloat32Attribute(src.attributes.uv));
      if (src.attributes.color) geo.setAttribute('color', toFloat32Attribute(src.attributes.color));
      if (src.index) geo.setIndex(src.index.clone());
      geo.applyMatrix4(obj.matrixWorld);
      const nonIdx = geo.index ? geo.toNonIndexed() : geo;
      if (nonIdx !== geo) geo.dispose();

      const srcMat = obj.material;
      if (!byMat.has(srcMat)) {
        const finalMat = patchMat ? patchMat(srcMat, obj) : srcMat;
        byMat.set(srcMat, { mat: finalMat, geos: [] });
      }
      byMat.get(srcMat).geos.push(nonIdx);
    }
  });

  // Merge geometries per material so multi-part Poly Haven scans (e.g. shrubs/grass) become 1 draw call per sector!
  const parts = [];
  for (const entry of byMat.values()) {
    if (!entry.geos.length) continue;
    const merged = entry.geos.length === 1 ? entry.geos[0] : mergeGeometries(entry.geos, false);
    if (entry.geos.length > 1) entry.geos.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingSphere();
      parts.push({ geo: merged, mat: entry.mat });
    }
  }

  for (const [, bucketMats] of buckets.entries()) {
    for (const part of parts) {
      const inst = new THREE.InstancedMesh(part.geo, part.mat, bucketMats.length);
      for (let i = 0; i < bucketMats.length; i++) {
        inst.setMatrixAt(i, bucketMats[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = true;
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      result.add(inst);
    }
  }

  return result;
}
