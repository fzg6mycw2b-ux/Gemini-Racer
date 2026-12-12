import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Document, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  cloneDocument,
  dedup,
  flatten,
  join,
  meshopt,
  prune,
  quantize,
  reorder,
  simplify,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const OUT_DIR = path.resolve(process.cwd(), 'assets/cars');
const SRC_DIR = path.resolve(process.env.CAR_SRC_DIR || process.cwd());

// Exact real-world dimensions & studio-grade LOD0/LOD1 targets for all 7 uploaded cars
const CAR_SPECS = [
  {
    id: 'giulia_qv',
    src: '2016_alfa_romeo_giulia_quadrifoglio.glb',
    name: 'Alfa Romeo Giulia Quadrifoglio',
    length: 4.639,
    targetLod0Tris: 125000,
    targetLod1Tris: 24000,
    lod0TexSize: 2048,
    lod0TexQuality: 88,
    paintMats: ['QuadrifoglioAlfaRomeo_GiuliaQuadrifoglio_2017Paint_Material1'],
    carbonMats: ['QuadrifoglioAlfaRomeo_GiuliaQuadrifoglio_2017Carbon1_Material1'],
    caliperMats: ['QuadrifoglioAlfaRomeo_GiuliaQuadrifoglio_2017CalliperGloss_Material1'],
    caliperDefaultHex: '#f2b705', // Iconic Giallo Modena yellow brake calipers
    glassMats: ['QuadrifoglioAlfaRomeo_GiuliaQuadrifoglio_2017Window_Material1', 'light_glass'],
    taillightMats: ['red_glass'],
    headlightMats: ['emiss', 'QuadrifoglioAlfaRomeo_GiuliaQuadrifoglio_2017LightA_Material1'],
    wheelMode: 'named_ddiaz',
  },
  {
    id: 'porsche_gt3rs',
    src: '2019_porsche_911_991.2_gt3_rs.glb',
    name: 'Porsche 911 GT3 RS (991.2)',
    length: 4.557,
    targetLod0Tris: 92000,
    targetLod1Tris: 22000,
    lod0TexSize: 1024,
    lod0TexQuality: 86,
    paintMats: ['991_2phong2SG1'],
    carbonMats: ['991_2phong3SG1'],
    caliperMats: ['Caliper_Color'],
    caliperDefaultHex: '#f2b705',
    glassMats: ['991_2phong18SG1', '991_2phong13SG1'],
    taillightMats: ['991_2phong12SG1'],
    headlightMats: ['991_2phong8SG1'],
    wheelMode: 'named_ddiaz',
  },
  {
    id: 'huracan_lp610',
    src: '2015_lamborghini_huracan_lp610-4.glb',
    name: 'Lamborghini Huracán LP610-4',
    length: 4.459,
    targetLod0Tris: 90000,
    targetLod1Tris: 22000,
    lod0TexSize: 1024,
    lod0TexQuality: 86,
    paintMats: ['Lamborghini_HuracanLP6104_2014Paint_Material'],
    carbonMats: ['Lamborghini_HuracanLP6104_2014Coloured_Material'],
    caliperMats: ['Lamborghini_HuracanLP6104_2014_CallipersCalliperGloss_Material'],
    caliperDefaultHex: '#ff6a00',
    glassMats: ['Lamborghini_HuracanLP6104_2014Window_Material', 'Lamborghini_HuracanLP6104_2014WindowInside_Material'],
    taillightMats: ['Lamborghini_HuracanLP6104_2014LightEmissiveA_Material'],
    headlightMats: ['Lamborghini_HuracanLP6104_2014LightA_Material'],
    wheelMode: 'split_by_mat',
    wheelMatPatterns: [/wheel1a/i],
    caliperMatPatterns: [/calliper|caliper/i],
  },
  {
    id: 'ct5v_blackwing',
    src: 'cadillac_ct5-v_blackwing.glb',
    name: 'Cadillac CT5-V Blackwing',
    length: 4.950,
    targetLod0Tris: 95000,
    targetLod1Tris: 26000,
    lod0TexSize: 1024,
    lod0TexQuality: 86,
    paintMats: ['Material_26'],
    carbonMats: ['Material_25'],
    caliperMats: ['Material_2', 'Material_5', 'Material_8', 'Material_11'],
    caliperDefaultHex: '#d42027',
    glassMats: ['Material_15'],
    taillightMats: ['Material_14'],
    headlightMats: ['Material_17'],
    wheelMode: 'blackwing',
  },
  {
    id: 'gtr_r35',
    src: '2017_nissan_gt-r_r35.glb',
    name: 'Nissan GT-R (R35)',
    length: 4.710,
    targetLod0Tris: 92000,
    targetLod1Tris: 22000,
    lod0TexSize: 1024,
    lod0TexQuality: 86,
    paintMats: ['NNissan_GTRTNR0_2017PaintTNR_Material1'],
    carbonMats: ['NNissan_GTRTNR0_2017Carbon1_Material1'],
    caliperMats: ['NNissan_GTRTNR0_2017_CallipersCalliperGloss_Material1'],
    caliperDefaultHex: '#d97706',
    glassMats: ['NNissan_GTRTNR0_2017Window_Material1'],
    taillightMats: ['red_glass'],
    headlightMats: ['NNissan_GTRTNR0_2017LightA_Material1'],
    wheelMode: 'named_ddiaz',
  },
  {
    id: 'mustang_gt',
    src: '2015_ford_mustang_gt_s550.glb',
    name: 'Ford Mustang GT (S550)',
    length: 4.784,
    targetLod0Tris: 88000,
    targetLod1Tris: 22000,
    lod0TexSize: 1024,
    lod0TexQuality: 86,
    paintMats: ['Meshesuntitledlodahoodmmmisc31Mtl', 'Meshesuntitledlodafrontbumpermmmisc31Mtl'],
    carbonMats: [],
    caliperMats: ['Meshesuntitledlodabrakecaliperrearleftmmmisc31Mtl'],
    caliperDefaultHex: '#dc2626',
    glassMats: ['Meshesuntitledlodaglassrearmmwindows31Mtl'],
    taillightMats: ['Meshesuntitledlodataillightlensrightmmwindows11Mtl', 'Meshesuntitledlodabrakesmmlights11Mtl'],
    headlightMats: ['Meshesuntitledlodabodymmlights31Mtl'],
    wheelMode: 'split_by_mat',
    wheelMatPatterns: [/tyre|wheel|rotor/i],
    wheelMinAbsX: 0.56,
    wheelMaxY: 0.72,
    caliperMatPatterns: [],
  },
  {
    id: 'mclaren_p1',
    src: 'mclaren_p1__www.vecarz.com.glb',
    name: 'McLaren P1',
    length: 4.588,
    targetLod0Tris: 95000,
    targetLod1Tris: 22000,
    lod0TexSize: 1024,
    lod0TexQuality: 86,
    paintMats: ['Carpaint'],
    carbonMats: ['Carbon_Mult50', 'INT_carbon'],
    caliperMats: ['Brake_Caliper'],
    caliperDefaultHex: '#f59e0b',
    glassMats: ['Windows', 'Windows_alpha', 'Clear_Glass'],
    taillightMats: ['Taillights'],
    headlightMats: ['Headlights'],
    wheelMode: 'named_vecarz',
  },
];

// --- 4x4 matrix math helpers (column-major glTF convention) ---
function mulMat4(a, b) {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function transformNormal(m, x, y, z) {
  // Using upper 3x3 (valid when uniform scale or orthogonal + uniform norm scale)
  const nx = m[0] * x + m[4] * y + m[8] * z;
  const ny = m[1] * x + m[5] * y + m[9] * z;
  const nz = m[2] * x + m[6] * y + m[10] * z;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function matDet3(m) {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5])
  );
}

async function readSafeGlb(io, fn) {
  let buf = await fs.readFile(fn);
  const jsonLen = buf.readUInt32LE(12);
  const binOff = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binOff);
  const actualBin = buf.length - (binOff + 8);
  if (actualBin < binLen) {
    buf = Buffer.concat([buf, Buffer.alloc(binLen - actualBin)]);
    buf.writeUInt32LE(buf.length, 8);
  }
  return io.readBinary(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
}

function getAncestryNames(node) {
  const names = [];
  let cur = node;
  while (cur && typeof cur.getName === 'function') {
    names.push(cur.getName() || '');
    cur = cur.getParentNode ? cur.getParentNode() : null;
  }
  return names.join(' / ');
}

function classifyNamedNode(spec, node, prim) {
  const pathStr = getAncestryNames(node);
  const matName = prim.getMaterial()?.getName() || '';

  if (spec.wheelMode === 'named_ddiaz') {
    if (/3DWheel Front L/i.test(pathStr)) return 'wheel_FL';
    if (/3DWheel Front R/i.test(pathStr)) return 'wheel_FR';
    if (/3DWheel Rear L/i.test(pathStr)) return 'wheel_RL';
    if (/3DWheel Rear R/i.test(pathStr)) return 'wheel_RR';
    if (/Calliper.*Front L/i.test(pathStr)) return 'caliper_FL';
    if (/Calliper.*Front R/i.test(pathStr)) return 'caliper_FR';
    if (/Calliper.*Rear L/i.test(pathStr)) return 'caliper_RL';
    if (/Calliper.*Rear R/i.test(pathStr)) return 'caliper_RR';
    return 'body';
  }

  if (spec.wheelMode === 'named_vecarz') {
    if (/WHEEL_LF|DISC_LF/i.test(pathStr)) return 'wheel_FL';
    if (/WHEEL_RF|DISC_RF/i.test(pathStr)) return 'wheel_FR';
    if (/WHEEL_LR|DISC_LR/i.test(pathStr)) return 'wheel_RL';
    if (/WHEEL_RR|DISC_RR/i.test(pathStr)) return 'wheel_RR';
    if (/Susp_Hub_LF/i.test(pathStr)) return 'caliper_FL';
    if (/Susp_Hub_RF/i.test(pathStr)) return 'caliper_FR';
    if (/Susp_Hub_LR/i.test(pathStr)) return 'caliper_RL';
    if (/Susp_Hub_RR/i.test(pathStr)) return 'caliper_RR';
    return 'body';
  }

  if (spec.wheelMode === 'blackwing') {
    if (matName === 'Material_1' || matName === 'Material_3') return 'wheel_FL';
    if (matName === 'Material_10' || matName === 'Material_12') return 'wheel_FR';
    if (matName === 'Material_4' || matName === 'Material_6') return 'wheel_RL';
    if (matName === 'Material_7' || matName === 'Material_9') return 'wheel_RR';
    if (matName === 'Material_2') return 'caliper_FL';
    if (matName === 'Material_11') return 'caliper_FR';
    if (matName === 'Material_5') return 'caliper_RL';
    if (matName === 'Material_8') return 'caliper_RR';
    return 'body';
  }

  if (spec.wheelMode === 'split_by_mat') {
    if (spec.wheelMatPatterns?.some((re) => re.test(matName))) return 'split_wheel';
    if (spec.caliperMatPatterns?.some((re) => re.test(matName))) return 'split_caliper';
    return 'body';
  }

  return 'body';
}

function getTriangleCount(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      tris += idx ? idx.getCount() / 3 : (p.getAttribute('POSITION')?.getCount() || 0) / 3;
    }
  }
  return Math.round(tris);
}

// Rebuilds the scene with baked world transforms, normalized to exact real-world length (yMin=0, centered X/Z, +Z forward),
// and separated into CarBody + 4 WheelSteer/WheelHub -> WheelSpin + Caliper nodes!
function normalizeAndRigDocument(doc, spec) {
  const root = doc.getRoot();
  const oldScene = root.listScenes()[0];
  const bounds = getBounds(oldScene);
  const rawW = bounds.max[0] - bounds.min[0];
  const rawH = bounds.max[1] - bounds.min[1];
  const rawL = bounds.max[2] - bounds.min[2];

  const scale = spec.length / rawL;
  const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
  const minY = bounds.min[1];
  const cz = (bounds.min[2] + bounds.max[2]) * 0.5;

  // Normalization matrix: translate(-cx, -minY, -cz) then uniform scale
  const normMat = new Float64Array([
    scale, 0, 0, 0,
    0, scale, 0, 0,
    0, 0, scale, 0,
    -cx * scale, -minY * scale, -cz * scale, 1,
  ]);

  // Buckets: bucketName -> Map(material -> Array<{ pos, norm, uv, idx }>)
  const buckets = new Map();
  const addTriBatch = (bucketKey, mat, positions, normals, uvs, indices) => {
    if (indices.length === 0) return;
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, new Map());
    const matMap = buckets.get(bucketKey);
    if (!matMap.has(mat)) matMap.set(mat, { pos: [], norm: [], uv: [], idx: [] });
    const acc = matMap.get(mat);
    const base = acc.pos.length / 3;
    for (let i = 0; i < positions.length; i++) acc.pos.push(positions[i]);
    for (let i = 0; i < normals.length; i++) acc.norm.push(normals[i]);
    if (uvs) {
      for (let i = 0; i < uvs.length; i++) acc.uv.push(uvs[i]);
    } else {
      for (let i = 0; i < (positions.length / 3) * 2; i++) acc.uv.push(0);
    }
    for (let i = 0; i < indices.length; i++) acc.idx.push(base + indices[i]);
  };

  // Traverse all mesh-bearing nodes in oldScene
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const worldMat = mulMat4(normMat, node.getWorldMatrix());
    const flipWinding = matDet3(worldMat) < 0;

    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue; // Triangles only
      const posAcc = prim.getAttribute('POSITION');
      if (!posAcc) continue;
      const normAcc = prim.getAttribute('NORMAL');
      const uvAcc = prim.getAttribute('TEXCOORD_0');
      const idxAcc = prim.getIndices();
      const mat = prim.getMaterial();
      const cls = classifyNamedNode(spec, node, prim);

      const vCount = posAcc.getCount();
      const bakedPos = new Float32Array(vCount * 3);
      const bakedNorm = new Float32Array(vCount * 3);
      const bakedUv = uvAcc ? new Float32Array(vCount * 2) : null;
      const tmp = [0, 0, 0];

      for (let i = 0; i < vCount; i++) {
        posAcc.getElement(i, tmp);
        const p = transformPoint(worldMat, tmp[0], tmp[1], tmp[2]);
        bakedPos[i * 3] = p[0];
        bakedPos[i * 3 + 1] = p[1];
        bakedPos[i * 3 + 2] = p[2];

        if (normAcc) {
          normAcc.getElement(i, tmp);
          const n = transformNormal(worldMat, tmp[0], tmp[1], tmp[2]);
          bakedNorm[i * 3] = n[0];
          bakedNorm[i * 3 + 1] = n[1];
          bakedNorm[i * 3 + 2] = n[2];
        } else {
          bakedNorm[i * 3 + 1] = 1;
        }
        if (uvAcc) {
          uvAcc.getElement(i, tmp);
          bakedUv[i * 2] = tmp[0];
          bakedUv[i * 2 + 1] = tmp[1];
        }
      }

      const rawIndices = idxAcc
        ? idxAcc.getArray()
        : Uint32Array.from({ length: vCount }, (_, i) => i);

      if (cls === 'split_wheel' || cls === 'split_caliper') {
        const prefix = cls === 'split_wheel' ? 'wheel_' : 'caliper_';
        // Split triangles into FL/FR/RL/RR quadrants by centroid (also reject high-Y stray chassis triangles > 0.85m!)
        const quads = { FL: [], FR: [], RL: [], RR: [], body: [] };
        for (let t = 0; t + 2 < rawIndices.length; t += 3) {
          let i0 = rawIndices[t], i1 = rawIndices[t + 1], i2 = rawIndices[t + 2];
          if (flipWinding) { const sw = i1; i1 = i2; i2 = sw; }
          const mx = (bakedPos[i0 * 3] + bakedPos[i1 * 3] + bakedPos[i2 * 3]) / 3;
          const my = (bakedPos[i0 * 3 + 1] + bakedPos[i1 * 3 + 1] + bakedPos[i2 * 3 + 1]) / 3;
          const mz = (bakedPos[i0 * 3 + 2] + bakedPos[i1 * 3 + 2] + bakedPos[i2 * 3 + 2]) / 3;
          // Wheels always sit near outer X, low Y, and near axles
          const minAbsX = spec.wheelMinAbsX ?? 0.32;
          const maxY = spec.wheelMaxY ?? 0.82;
          if (my < maxY && Math.abs(mx) > minAbsX && Math.abs(mz) > 0.55) {
            const q = (mz >= 0 ? 'F' : 'R') + (mx >= 0 ? 'L' : 'R');
            quads[q].push(i0, i1, i2);
          } else {
            quads.body.push(i0, i1, i2);
          }
        }
        for (const [q, qIdx] of Object.entries(quads)) {
          if (qIdx.length === 0) continue;
          // Compact vertices used by this quadrant
          const remap = new Map();
          const cPos = [], cNorm = [], cUv = bakedUv ? [] : null, cIdx = [];
          for (let k = 0; k < qIdx.length; k++) {
            const orig = qIdx[k];
            let ni = remap.get(orig);
            if (ni === undefined) {
              ni = cPos.length / 3;
              remap.set(orig, ni);
              cPos.push(bakedPos[orig * 3], bakedPos[orig * 3 + 1], bakedPos[orig * 3 + 2]);
              cNorm.push(bakedNorm[orig * 3], bakedNorm[orig * 3 + 1], bakedNorm[orig * 3 + 2]);
              if (cUv) cUv.push(bakedUv[orig * 2], bakedUv[orig * 2 + 1]);
            }
            cIdx.push(ni);
          }
          addTriBatch(q === 'body' ? 'body' : prefix + q, mat, cPos, cNorm, cUv, cIdx);
        }
      } else {
        const finalIdx = new Uint32Array(rawIndices.length);
        for (let t = 0; t + 2 < rawIndices.length; t += 3) {
          finalIdx[t] = rawIndices[t];
          finalIdx[t + 1] = flipWinding ? rawIndices[t + 2] : rawIndices[t + 1];
          finalIdx[t + 2] = flipWinding ? rawIndices[t + 1] : rawIndices[t + 2];
        }
        addTriBatch(cls, mat, bakedPos, bakedNorm, bakedUv, finalIdx);
      }
    }
  }

  // Compute exact wheel centers & radii from the 4 wheel buckets
  const wheelMeta = {};
  const corners = ['FL', 'FR', 'RL', 'RR'];
  for (const c of corners) {
    const matMap = buckets.get('wheel_' + c);
    let minX = 1e9, maxX = -1e9, minY2 = 1e9, maxY2 = -1e9, minZ = 1e9, maxZ = -1e9;
    if (matMap) {
      for (const acc of matMap.values()) {
        for (let i = 0; i < acc.pos.length; i += 3) {
          const x = acc.pos[i], y = acc.pos[i + 1], z = acc.pos[i + 2];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY2) minY2 = y; if (y > maxY2) maxY2 = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        }
      }
    }
    const center = isFinite(minX)
      ? [(minX + maxX) * 0.5, (minY2 + maxY2) * 0.5, (minZ + maxZ) * 0.5]
      : [c[1] === 'L' ? 0.78 : -0.78, 0.34, c[0] === 'F' ? 1.38 : -1.35];
    const radius = isFinite(minY2) ? (maxY2 - minY2) * 0.5 : 0.34;
    wheelMeta[c] = { center, radius };
  }

  // Symmetrize left/right wheel Y and Z slightly for clean axle alignment if delta < 2cm
  for (const axle of [['FL', 'FR'], ['RL', 'RR']]) {
    const [a, b] = axle;
    const avgY = (wheelMeta[a].center[1] + wheelMeta[b].center[1]) * 0.5;
    const avgZ = (wheelMeta[a].center[2] + wheelMeta[b].center[2]) * 0.5;
    if (Math.abs(wheelMeta[a].center[1] - wheelMeta[b].center[1]) < 0.03) {
      wheelMeta[a].center[1] = avgY;
      wheelMeta[b].center[1] = avgY;
    }
    if (Math.abs(wheelMeta[a].center[2] - wheelMeta[b].center[2]) < 0.03) {
      wheelMeta[a].center[2] = avgZ;
      wheelMeta[b].center[2] = avgZ;
    }
  }

  // Clear old nodes & meshes (materials & textures stay in doc!)
  for (const n of root.listNodes()) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  for (const s of root.listScenes()) s.dispose();

  const buffer = root.listBuffers()[0] || doc.createBuffer();
  const newScene = doc.createScene(spec.id);
  root.setDefaultScene(newScene);

  const carRoot = doc.createNode('CarRoot');
  newScene.addChild(carRoot);

  const buildMeshFromBucket = (bucketKey, name, offset = [0, 0, 0]) => {
    const matMap = buckets.get(bucketKey);
    if (!matMap || matMap.size === 0) return null;
    const mesh = doc.createMesh(name);
    for (const [mat, acc] of matMap.entries()) {
      const posArr = new Float32Array(acc.pos.length);
      for (let i = 0; i < acc.pos.length; i += 3) {
        posArr[i] = acc.pos[i] - offset[0];
        posArr[i + 1] = acc.pos[i + 1] - offset[1];
        posArr[i + 2] = acc.pos[i + 2] - offset[2];
      }
      const normArr = new Float32Array(acc.norm);
      const uvArr = new Float32Array(acc.uv);
      const maxIdx = posArr.length / 3 - 1;
      const idxArr = maxIdx > 65535 ? new Uint32Array(acc.idx) : new Uint16Array(acc.idx);

      const prim = doc.createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(posArr).setBuffer(buffer))
        .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normArr).setBuffer(buffer))
        .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvArr).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(buffer));
      if (mat) prim.setMaterial(mat);
      mesh.addPrimitive(prim);
    }
    return mesh;
  };

  // Chassis body node (moves with spring-damped pitch/roll suspension)
  const bodyNode = doc.createNode('CarBody');
  const bodyMesh = buildMeshFromBucket('body', 'CarBodyMesh', [0, 0, 0]);
  if (bodyMesh) bodyNode.setMesh(bodyMesh);
  carRoot.addChild(bodyNode);

  // 4 Corner Wheel + Stationary Caliper Hierarchy
  for (const c of corners) {
    const isFront = c.startsWith('F');
    const pivotName = isFront ? `WheelSteer_${c}` : `WheelHub_${c}`;
    const pivot = doc.createNode(pivotName).setTranslation(wheelMeta[c].center);
    carRoot.addChild(pivot);

    const spinNode = doc.createNode(`WheelSpin_${c}`);
    const wMesh = buildMeshFromBucket(`wheel_${c}`, `WheelSpinMesh_${c}`, wheelMeta[c].center);
    if (wMesh) spinNode.setMesh(wMesh);
    pivot.addChild(spinNode);

    const calMesh = buildMeshFromBucket(`caliper_${c}`, `CaliperMesh_${c}`, wheelMeta[c].center);
    if (calMesh) {
      const calNode = doc.createNode(`Caliper_${c}`).setMesh(calMesh);
      pivot.addChild(calNode);
    }
  }

  // Tag semantic material roles via extras for runtime clearcoat/paint/emissive lighting
  for (const mat of root.listMaterials()) {
    const mn = mat.getName();
    let role = 'other';
    if (spec.paintMats.includes(mn)) role = 'paint';
    else if (spec.carbonMats.includes(mn)) role = 'carbon';
    else if (spec.caliperMats.includes(mn)) role = 'caliper';
    else if (spec.glassMats.includes(mn)) role = 'glass';
    else if (spec.taillightMats.includes(mn)) role = 'taillight';
    else if (spec.headlightMats.includes(mn)) role = 'headlight';
    else if (/tyre|tire|wheel/i.test(mn)) role = 'wheel';
    mat.setExtras({ ...(mat.getExtras() || {}), role });
  }

  const wheelbase = Math.abs(wheelMeta.FL.center[2] - wheelMeta.RL.center[2]);
  const trackFront = Math.abs(wheelMeta.FL.center[0] - wheelMeta.FR.center[0]);
  const avgRadius = (wheelMeta.FL.radius + wheelMeta.FR.radius + wheelMeta.RL.radius + wheelMeta.RR.radius) / 4;

  return {
    id: spec.id,
    name: spec.name,
    width: +(rawW * scale).toFixed(3),
    height: +(rawH * scale).toFixed(3),
    length: +(rawL * scale).toFixed(3),
    wheelbase: +wheelbase.toFixed(3),
    trackWidth: +trackFront.toFixed(3),
    wheelRadius: +avgRadius.toFixed(3),
    wheels: wheelMeta,
    caliperDefaultHex: spec.caliperDefaultHex,
    credits: root.getAsset().extras || null,
  };
}

async function sanitizeAndCompressTextures(doc, texSize, quality) {
  for (const tex of doc.getRoot().listTextures()) {
    const img = tex.getImage();
    if (!img || img.byteLength === 0) continue;
    try {
      const out = await sharp(Buffer.from(img), { failOn: 'none' })
        .resize({ width: texSize, height: texSize, fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
      tex.setImage(new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
      tex.setMimeType('image/webp');
    } catch (err) {
      console.warn(`    [WARN] Damaged embedded texture "${tex.getName() || 'unnamed'}" (${err.message}); replacing with clean 64x64 WebP`);
      const fallback = await sharp({
        create: { width: 64, height: 64, channels: 4, background: { r: 24, g: 24, b: 28, alpha: 1 } },
      }).webp({ quality: 80 }).toBuffer();
      tex.setImage(new Uint8Array(fallback.buffer, fallback.byteOffset, fallback.byteLength));
      tex.setMimeType('image/webp');
    }
  }
}

async function exportOptimized(io, doc, outPath, targetTris, texSize, quality, isHeroLod0 = false) {
  const curTris = getTriangleCount(doc);
  const ratio = Math.min(1, targetTris / Math.max(1, curTris));

  await sanitizeAndCompressTextures(doc, texSize, quality);

  const isLod1 = targetTris < 30000;
  const transforms = [
    dedup(),
    weld({ tolerance: isLod1 ? 0.0018 : 0.00025 }),
  ];

  if (ratio < 0.98) {
    transforms.push(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: isLod1 ? 0.022 : isHeroLod0 ? 0.0012 : 0.0018,
      })
    );
  }

  transforms.push(
    prune(),
    reorder({ encoder: MeshoptEncoder }),
    quantize({
      quantizePosition: isLod1 ? 14 : isHeroLod0 ? 16 : 15,
      quantizeNormal: isLod1 ? 10 : 12,
      quantizeTexcoord: isLod1 ? 12 : 14,
    }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' })
  );

  await doc.transform(...transforms);
  await io.write(outPath, doc);
  const st = await fs.stat(outPath);
  return { tris: getTriangleCount(doc), kb: Math.round(st.size / 1024) };
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  await fs.mkdir(OUT_DIR, { recursive: true });

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const manifest = [];

  for (const spec of CAR_SPECS) {
    const srcPath = path.join(SRC_DIR, spec.src);
    console.log(`\n[CAR] Processing ${spec.name} (${srcPath})...`);
    const doc0 = await readSafeGlb(io, srcPath);
    const rawTris = getTriangleCount(doc0);
    const meta = normalizeAndRigDocument(doc0, spec);

    // Clone for LOD1 before simplifying LOD0
    const doc1 = cloneDocument(doc0);

    const lod0Path = path.join(OUT_DIR, `${spec.id}.glb`);
    const lod1Path = path.join(OUT_DIR, `${spec.id}_lod1.glb`);

    const [r0, r1] = await Promise.all([
      exportOptimized(
        io,
        doc0,
        lod0Path,
        spec.targetLod0Tris,
        spec.lod0TexSize ?? 1024,
        spec.lod0TexQuality ?? 86,
        spec.id === 'giulia_qv'
      ),
      exportOptimized(io, doc1, lod1Path, spec.targetLod1Tris, 512, 76, false),
    ]);

    meta.lod0 = { file: `assets/cars/${spec.id}.glb`, tris: r0.tris, kb: r0.kb };
    meta.lod1 = { file: `assets/cars/${spec.id}_lod1.glb`, tris: r1.tris, kb: r1.kb };
    manifest.push(meta);

    console.log(
      `  ✓ ${spec.id}: ${rawTris.toLocaleString()} -> LOD0 ${r0.tris.toLocaleString()} tris (${r0.kb} KB) | LOD1 ${r1.tris.toLocaleString()} tris (${r1.kb} KB) | L=${meta.length}m WB=${meta.wheelbase}m TW=${meta.trackWidth}m R=${meta.wheelRadius}m`
    );
  }

  await fs.writeFile(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`\nAll ${manifest.length} studio car GLBs rigged & optimized successfully.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
