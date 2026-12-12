import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const OUT_DIR = path.resolve(process.cwd(), 'assets/env/foliage');
const BARK_DIR = path.resolve(process.cwd(), 'assets/env/textures/bark_brown_02');

// Deterministic PRNG for reproducible botanical builds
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

// Render high-resolution botanical sprig alpha atlases via SVG -> Sharp WebP
async function buildLeafAtlas(species) {
  const S = 512;
  const rng = mulberry32(species === 'pine' ? 101 : species === 'cypress' ? 202 : 303);
  const els = [];

  if (species === 'pine') {
    // Radiating woody twigs + dense clusters of slender Mediterranean pine needles
    const twig = (x1, y1, x2, y2, w) =>
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#4a3827" stroke-width="${w}" stroke-linecap="round"/>`;
    els.push(twig(256, 488, 256, 170, 9));
    const branches = [
      [256, 390, 145, 290], [256, 390, 368, 285],
      [256, 305, 118, 200], [256, 305, 395, 195],
      [256, 225, 172, 120], [256, 225, 342, 118],
      [256, 180, 256, 86],
    ];
    for (const [x1, y1, x2, y2] of branches) els.push(twig(x1, y1, x2, y2, 5));

    // Add 340 radiating needle tufts around branch endpoints & nodes
    const hubs = [
      [256, 100, 95], [168, 130, 88], [344, 128, 88],
      [115, 210, 85], [398, 205, 85], [148, 295, 82],
      [365, 290, 82], [256, 225, 92], [256, 315, 80],
    ];
    const greens = ['#233e22', '#2c4c27', '#35592b', '#3f672e', '#4b7335', '#2a4721'];
    for (const [hx, hy, rad] of hubs) {
      for (let i = 0; i < 42; i++) {
        const ang = rng() * Math.PI * 2;
        const len = rad * (0.45 + rng() * 0.6);
        const sx = hx + (rng() - 0.5) * 18;
        const sy = hy + (rng() - 0.5) * 18;
        const ex = sx + Math.cos(ang) * len;
        const ey = sy + Math.sin(ang) * len;
        const mx = (sx + ex) * 0.5 + (rng() - 0.5) * 12;
        const my = (sy + ey) * 0.5 + (rng() - 0.5) * 12;
        const col = greens[Math.floor(rng() * greens.length)];
        const w = (3.0 + rng() * 2.4).toFixed(1);
        els.push(`<path d="M${sx.toFixed(1)},${sy.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`);
      }
    }
  } else if (species === 'cypress') {
    // Ascending feathery scale-foliage cypress sprays (irregular layered plumes)
    els.push(`<line x1="256" y1="490" x2="256" y2="95" stroke="#3c2f22" stroke-width="8" stroke-linecap="round"/>`);
    const greens = ['#1f3820', '#274425', '#2f5029', '#385c2e', '#456a35', '#253f23'];
    for (let i = 0; i < 190; i++) {
      const t = rng();
      const y = 450 - t * 380;
      const spread = Math.sin(t * Math.PI) * 165 + 24;
      const side = (rng() - 0.5) * 2;
      const x = 256 + side * spread * (0.25 + rng() * 0.75);
      const len = 34 + rng() * 44;
      const wid = 10 + rng() * 11;
      const angle = -90 + side * (22 + rng() * 28) + (rng() - 0.5) * 22;
      const col = greens[Math.floor(rng() * greens.length)];
      els.push(
        `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(wid * 0.5).toFixed(1)}" ry="${(len * 0.5).toFixed(1)}" transform="rotate(${angle.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${col}"/>`
      );
    }
    // Fine tip tufts
    for (let i = 0; i < 120; i++) {
      const t = rng();
      const y = 440 - t * 385;
      const spread = Math.sin(t * Math.PI) * 180 + 18;
      const x = 256 + (rng() - 0.5) * 2 * spread;
      const col = greens[Math.floor(rng() * greens.length)];
      els.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(6 + rng() * 10).toFixed(1)}" fill="${col}"/>`);
    }
  } else {
    // Olive: delicate silvery-sage lance-shaped leaves on forked fine branches
    const twigs = [
      [256, 488, 256, 130],
      [256, 390, 135, 255], [256, 390, 380, 260],
      [256, 290, 125, 165], [256, 290, 390, 175],
      [256, 200, 190, 95], [256, 200, 325, 98],
    ];
    for (const [x1, y1, x2, y2] of twigs) {
      els.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#594c3d" stroke-width="5" stroke-linecap="round"/>`);
    }
    const greens = ['#4e6343', '#5c724f', '#6b825d', '#7b916d', '#8da080', '#45593c'];
    for (const [x1, y1, x2, y2] of twigs) {
      const steps = 16;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const bx = x1 + (x2 - x1) * u + (rng() - 0.5) * 24;
        const by = y1 + (y2 - y1) * u + (rng() - 0.5) * 24;
        for (let k = 0; k < 2; k++) {
          const ang = rng() * 360;
          const rx = 7 + rng() * 5;
          const ry = 22 + rng() * 14;
          const col = greens[Math.floor(rng() * greens.length)];
          els.push(
            `<ellipse cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" transform="rotate(${ang.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)})" fill="${col}"/>`
          );
        }
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${els.join('')}</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 86, alphaQuality: 92 }).toBuffer();
}

// --- Procedural Multi-Level Branch Tube + Cupped Leaf Card Geometry Builder ---
function createMeshAccumulator() {
  return { pos: [], norm: [], uv: [], col: [], idx: [] };
}

function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vNorm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function addBranchTube(acc, points, radii, radialSegs, rng, gnarl = 0.08) {
  const baseVert = acc.pos.length / 3;
  const ringStride = radialSegs + 1;
  let vCoord = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const r = radii[i];
    if (i > 0) vCoord += Math.hypot(...vSub(p, points[i - 1])) * 0.45;
    const tangent = vNorm(
      i === 0
        ? vSub(points[1], points[0])
        : i === points.length - 1
        ? vSub(points[i], points[i - 1])
        : vSub(points[i + 1], points[i - 1])
    );
    const upRef = Math.abs(tangent[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
    const side = vNorm(vCross(upRef, tangent));
    const binorm = vNorm(vCross(tangent, side));

    for (let j = 0; j <= radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      // Fluted/gnarled bark organic cross section
      const flute = 1.0 + gnarl * Math.sin(ang * 3 + i * 1.1) + (i === 0 ? 0.25 * Math.cos(ang * 4) : 0);
      const nx = side[0] * ca + binorm[0] * sa;
      const ny = side[1] * ca + binorm[1] * sa;
      const nz = side[2] * ca + binorm[2] * sa;
      const rad = r * flute;
      acc.pos.push(p[0] + nx * rad, p[1] + ny * rad, p[2] + nz * rad);
      acc.norm.push(nx, ny, nz);
      acc.uv.push(j / radialSegs, vCoord);
      // Ambient occlusion darker near ground base
      const ao = Math.min(1, 0.55 + p[1] * 0.14);
      acc.col.push(ao, ao, ao, 1.0);
    }
  }

  for (let i = 0; i < points.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = baseVert + i * ringStride + j;
      const b = a + 1;
      const c = a + ringStride;
      const d = c + 1;
      acc.idx.push(a, c, b, b, c, d);
    }
  }
}

// Adds a 2x2 cupped leaf-card spray with smoothed ellipsoidal crown normals & canopy depth AO
function addCuppedLeafCard(acc, center, yaw, pitch, roll, width, height, crownCenter, crownRadius, rng) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  // Basis vectors (Y-X-Z Euler)
  const right = [
    cy * cr + sy * sp * sr,
    cp * sr,
    -sy * cr + cy * sp * sr,
  ];
  const up = [
    -cy * sr + sy * sp * cr,
    cp * cr,
    sy * sr + cy * sp * cr,
  ];
  const fwd = [
    sy * cp,
    -sp,
    cy * cp,
  ];

  const baseVert = acc.pos.length / 3;
  const cup = 0.16 * width;
  const tint = 0.86 + rng() * 0.28;

  // 3x3 curved grid (8 tris per card) so leaf sprays have natural 3D curvature
  for (let iy = 0; iy < 3; iy++) {
    const v = iy / 2;
    const ly = (v - 0.18) * height;
    for (let ix = 0; ix < 3; ix++) {
      const u = ix / 2;
      const lx = (u - 0.5) * width;
      const bend = -cup * (Math.pow((u - 0.5) * 2, 2) * 0.65 + Math.pow((v - 0.5) * 2, 2) * 0.45);
      const px = center[0] + right[0] * lx + up[0] * ly + fwd[0] * bend;
      const py = center[1] + right[1] * lx + up[1] * ly + fwd[1] * bend;
      const pz = center[2] + right[2] * lx + up[2] * ly + fwd[2] * bend;

      // Smoothed crown normal: blends card normal with outward ellipsoidal crown vector
      const dx = px - crownCenter[0];
      const dy = (py - crownCenter[1]) * 1.35;
      const dz = pz - crownCenter[2];
      const outN = vNorm([dx, dy, dz]);
      const smoothN = vNorm([
        fwd[0] * 0.2 + outN[0] * 0.8,
        fwd[1] * 0.2 + outN[1] * 0.8 + 0.18,
        fwd[2] * 0.2 + outN[2] * 0.8,
      ]);

      // Deep canopy AO: inner leaves shaded darker, sunlit outer top tips brighter
      const distNorm = Math.min(1.0, Math.hypot(px - crownCenter[0], py - crownCenter[1], pz - crownCenter[2]) / Math.max(0.5, crownRadius));
      const heightBoost = Math.max(0, Math.min(1, (py - (crownCenter[1] - crownRadius)) / (crownRadius * 2)));
      const ao = (0.48 + 0.42 * distNorm + 0.18 * heightBoost) * tint;

      acc.pos.push(px, py, pz);
      acc.norm.push(smoothN[0], smoothN[1], smoothN[2]);
      acc.uv.push(u, 1.0 - v);
      acc.col.push(Math.min(1.15, ao), Math.min(1.15, ao), Math.min(1.15, ao * 0.96), 1.0);
    }
  }

  for (let iy = 0; iy < 2; iy++) {
    for (let ix = 0; ix < 2; ix++) {
      const a = baseVert + iy * 3 + ix;
      const b = a + 1;
      const c = a + 3;
      const d = c + 1;
      acc.idx.push(a, b, c, b, d, c);
    }
  }
}

function addFoliageCluster(leavesAcc, pos, count, cardSize, crownCenter, crownRadius, rng) {
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + rng() * 0.7;
    const r = cardSize * (0.12 + rng() * 0.42);
    const p = [
      pos[0] + Math.cos(ang) * r,
      pos[1] + (rng() - 0.35) * cardSize * 0.35,
      pos[2] + Math.sin(ang) * r,
    ];
    const w = cardSize * (0.78 + rng() * 0.48);
    const h = cardSize * (0.78 + rng() * 0.48);
    const yaw = ang + (rng() - 0.5) * 1.1;
    const pitch = (rng() - 0.45) * 1.05;
    const roll = (rng() - 0.5) * 0.8;
    addCuppedLeafCard(leavesAcc, p, yaw, pitch, roll, w, h, crownCenter, crownRadius, rng);
  }
}

// --- 1. Mediterranean Umbrella Pine (Pinus pinea) ---
function buildUmbrellaPine(seed) {
  const rng = mulberry32(seed);
  const bark = createMeshAccumulator();
  const leaves = createMeshAccumulator();

  const totalH = 11.2;
  const leanX = (rng() - 0.5) * 0.9;
  const leanZ = (rng() - 0.5) * 0.9;
  const trunkPts = [];
  const trunkRad = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const y = t * 6.8;
    const bend = Math.sin(t * Math.PI * 0.85);
    trunkPts.push([
      leanX * t + Math.sin(t * 2.5) * 0.22 * bend,
      y,
      leanZ * t + Math.cos(t * 2.1) * 0.18 * bend,
    ]);
    trunkRad.push(0.46 * Math.pow(1 - t * 0.58, 0.9));
  }
  addBranchTube(bark, trunkPts, trunkRad, 8, rng, 0.09);

  const fork = trunkPts[trunkPts.length - 1];
  const crownCenter = [fork[0], totalH - 1.6, fork[2]];
  const boughCount = 6;
  for (let b = 0; b < boughCount; b++) {
    const az = (b / boughCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const reach = 2.9 + rng() * 1.7;
    const rise = 2.6 + rng() * 1.5;
    const pts = [fork];
    const rads = [0.22];
    for (let s = 1; s <= 4; s++) {
      const u = s / 4;
      pts.push([
        fork[0] + Math.cos(az) * reach * u + (rng() - 0.5) * 0.25,
        fork[1] + rise * Math.pow(u, 0.85),
        fork[2] + Math.sin(az) * reach * u + (rng() - 0.5) * 0.25,
      ]);
      rads.push(0.22 * (1 - u * 0.72));
    }
    addBranchTube(bark, pts, rads, 6, rng, 0.06);

    const tip = pts[pts.length - 1];
    // Secondary forks radiating into the flat-domed Mediterranean umbrella canopy
    for (let k = 0; k < 3; k++) {
      const saz = az + (k - 1) * 0.65 + (rng() - 0.5) * 0.25;
      const sr = 1.3 + rng() * 1.1;
      const subTip = [
        tip[0] + Math.cos(saz) * sr,
        tip[1] + 0.55 + rng() * 0.75,
        tip[2] + Math.sin(saz) * sr,
      ];
      addBranchTube(bark, [pts[3], tip, subTip], [0.08, 0.06, 0.03], 5, rng, 0.04);
      addFoliageCluster(leaves, subTip, 8, 2.15, crownCenter, 4.8, rng);
    }
    addFoliageCluster(leaves, tip, 7, 2.25, crownCenter, 4.8, rng);
  }
  // Central upper crown billows
  addFoliageCluster(leaves, [fork[0], totalH - 0.5, fork[2]], 12, 2.4, crownCenter, 4.8, rng);

  return { bark, leaves };
}

// --- 2. Italian Columnar Cypress (Cupressus sempervirens) ---
function buildItalianCypress(seed) {
  const rng = mulberry32(seed);
  const bark = createMeshAccumulator();
  const leaves = createMeshAccumulator();

  const totalH = 10.6;
  const trunkPts = [];
  const trunkRad = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    trunkPts.push([Math.sin(t * 2.2) * 0.12, t * (totalH - 0.8), Math.cos(t * 1.9) * 0.1]);
    trunkRad.push(0.26 * (1 - t * 0.85));
  }
  addBranchTube(bark, trunkPts, trunkRad, 7, rng, 0.08);

  const crownCenter = [0, totalH * 0.54, 0];
  // Ascending organic limbs + irregular dense vertical plumes (strictly NOT a cone!)
  const layers = 15;
  for (let l = 0; l < layers; l++) {
    const t = l / (layers - 1);
    const y = 1.45 + t * (totalH - 1.85);
    // Natural flame-shaped cypress profile with organic wobble
    const profile = Math.sin(Math.pow(t, 0.72) * Math.PI) * 1.18 + (1 - t) * 0.35;
    const limbs = t > 0.82 ? 3 : 5;
    for (let k = 0; k < limbs; k++) {
      const az = (k / limbs) * Math.PI * 2 + l * 1.15 + (rng() - 0.5) * 0.4;
      const rad = profile * (0.55 + rng() * 0.55);
      const px = Math.cos(az) * rad;
      const pz = Math.sin(az) * rad;
      if (l % 2 === 0 && t < 0.8) {
        addBranchTube(
          bark,
          [[0, y - 0.4, 0], [px * 0.75, y + 0.35, pz * 0.75]],
          [0.06, 0.025],
          4,
          rng,
          0.03
        );
      }
      const cardSz = 1.15 + (1 - Math.abs(t - 0.42)) * 0.55;
      addFoliageCluster(leaves, [px, y, pz], 3, cardSz, crownCenter, 4.5, rng);
    }
  }
  // Irregular wind-sculpted leader tips
  addFoliageCluster(leaves, [0.08, totalH - 0.4, -0.05], 5, 1.15, crownCenter, 4.5, rng);

  return { bark, leaves };
}

// --- 3. Gnarled Coastal Olive Tree (Olea europaea) ---
function buildCoastalOlive(seed) {
  const rng = mulberry32(seed);
  const bark = createMeshAccumulator();
  const leaves = createMeshAccumulator();

  const trunkPts = [
    [0, 0, 0],
    [0.14, 0.65, -0.08],
    [-0.08, 1.35, 0.12],
    [0.05, 1.95, 0.04],
  ];
  addBranchTube(bark, trunkPts, [0.42, 0.34, 0.3, 0.25], 8, rng, 0.18);

  const fork = trunkPts[trunkPts.length - 1];
  const crownCenter = [0, 3.6, 0];
  const primary = 5;
  for (let b = 0; b < primary; b++) {
    const az = (b / primary) * Math.PI * 2 + (rng() - 0.5) * 0.5;
    const reach = 1.85 + rng() * 1.1;
    const rise = 1.4 + rng() * 0.9;
    const mid = [
      fork[0] + Math.cos(az) * reach * 0.55,
      fork[1] + rise * 0.6 + (rng() - 0.5) * 0.25,
      fork[2] + Math.sin(az) * reach * 0.55,
    ];
    const tip = [
      fork[0] + Math.cos(az) * reach,
      fork[1] + rise,
      fork[2] + Math.sin(az) * reach,
    ];
    addBranchTube(bark, [fork, mid, tip], [0.16, 0.11, 0.055], 6, rng, 0.12);
    for (let k = 0; k < 2; k++) {
      const saz = az + (k === 0 ? -0.55 : 0.55) + (rng() - 0.5) * 0.25;
      const subTip = [
        tip[0] + Math.cos(saz) * (0.9 + rng() * 0.6),
        tip[1] + 0.4 + rng() * 0.65,
        tip[2] + Math.sin(saz) * (0.9 + rng() * 0.6),
      ];
      addBranchTube(bark, [mid, tip, subTip], [0.08, 0.055, 0.025], 5, rng, 0.08);
      addFoliageCluster(leaves, subTip, 7, 1.55, crownCenter, 3.0, rng);
    }
    addFoliageCluster(leaves, tip, 6, 1.6, crownCenter, 3.0, rng);
  }
  addFoliageCluster(leaves, [0, 4.4, 0], 8, 1.65, crownCenter, 3.0, rng);

  return { bark, leaves };
}

async function writeTreeGlb(io, name, { bark, leaves }, leafWebp, barkMaps) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(name);
  doc.getRoot().setDefaultScene(scene);

  const barkDiffTex = doc.createTexture('bark_diff').setImage(barkMaps.diff).setMimeType('image/webp');
  const barkNorTex = doc.createTexture('bark_nor').setImage(barkMaps.nor).setMimeType('image/webp');
  const barkArmTex = doc.createTexture('bark_arm').setImage(barkMaps.arm).setMimeType('image/webp');

  const barkMat = doc.createMaterial('BarkMaterial')
    .setBaseColorTexture(barkDiffTex)
    .setNormalTexture(barkNorTex)
    .setOcclusionTexture(barkArmTex)
    .setMetallicRoughnessTexture(barkArmTex)
    .setMetallicFactor(0.0)
    .setRoughnessFactor(0.95);

  const leafTex = doc.createTexture(`${name}_leaf`).setImage(leafWebp).setMimeType('image/webp');
  const leafMat = doc.createMaterial('LeafCanopyMaterial')
    .setBaseColorTexture(leafTex)
    .setAlphaMode('MASK')
    .setAlphaCutoff(0.42)
    .setDoubleSided(true)
    .setMetallicFactor(0.0)
    .setRoughnessFactor(0.72)
    .setExtras({ foliageCanopy: true });

  const toPrim = (acc, mat) => {
    const maxI = acc.pos.length / 3 - 1;
    const idxArr = maxI > 65535 ? new Uint32Array(acc.idx) : new Uint16Array(acc.idx);
    return doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.pos)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.norm)).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(acc.uv)).setBuffer(buffer))
      .setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(acc.col)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(buffer))
      .setMaterial(mat);
  };

  const trunkMesh = doc.createMesh(`${name}_Trunk`).addPrimitive(toPrim(bark, barkMat));
  const canopyMesh = doc.createMesh(`${name}_Canopy`).addPrimitive(toPrim(leaves, leafMat));

  const rootNode = doc.createNode(name);
  rootNode.addChild(doc.createNode('Trunk').setMesh(trunkMesh));
  rootNode.addChild(doc.createNode('Canopy').setMesh(canopyMesh));
  scene.addChild(rootNode);

  await doc.transform(
    dedup(),
    prune(),
    reorder({ encoder: MeshoptEncoder }),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' })
  );

  const outPath = path.join(OUT_DIR, `${name}.glb`);
  await io.write(outPath, doc);
  const st = await fs.stat(outPath);
  const tris = Math.round((bark.idx.length + leaves.idx.length) / 3);
  console.log(`[TREE] ${name}.glb -> ${tris.toLocaleString()} tris (${(st.size / 1024).toFixed(0)} KB)`);
}

async function main() {
  await MeshoptEncoder.ready;
  await fs.mkdir(OUT_DIR, { recursive: true });

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const [diff, nor, arm] = await Promise.all([
    sharp(await fs.readFile(path.join(BARK_DIR, 'diff.webp'))).resize(512, 512).webp({ quality: 80 }).toBuffer(),
    sharp(await fs.readFile(path.join(BARK_DIR, 'nor.webp'))).resize(512, 512).webp({ quality: 88 }).toBuffer(),
    sharp(await fs.readFile(path.join(BARK_DIR, 'arm.webp'))).resize(512, 512).webp({ quality: 80 }).toBuffer(),
  ]);
  const barkMaps = { diff, nor, arm };

  const [pineLeaf, cypressLeaf, oliveLeaf] = await Promise.all([
    buildLeafAtlas('pine'),
    buildLeafAtlas('cypress'),
    buildLeafAtlas('olive'),
  ]);

  await writeTreeGlb(io, 'umbrella_pine', buildUmbrellaPine(7711), pineLeaf, barkMaps);
  await writeTreeGlb(io, 'italian_cypress', buildItalianCypress(8822), cypressLeaf, barkMaps);
  await writeTreeGlb(io, 'coastal_olive', buildCoastalOlive(9933), oliveLeaf, barkMaps);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
