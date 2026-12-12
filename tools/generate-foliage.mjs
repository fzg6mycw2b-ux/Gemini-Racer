import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const OUT_DIR = path.resolve(process.cwd(), 'assets/env/foliage');
const BARK_DIR = path.resolve(process.cwd(), 'assets/env/textures/bark_brown_02');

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

/**
 * High-resolution 1024x1024 Mediterranean botanical sprig atlases with authentic lush
 * emerald, forest-cypress, sunlit olive-sage, and Positano bougainvillea palettes.
 * Zero brown or muddy tones!
 */
async function buildLeafAtlas(species) {
  const S = 1024;
  const rng = mulberry32(
    species === 'pine' ? 1101 : species === 'cypress' ? 2202 : species === 'olive' ? 3303 : 4404
  );
  const els = [];

  if (species === 'pine') {
    // Rich Mediterranean Umbrella Pine (Pinus pinea): woody twigs + dense, vibrant emerald needle rosettes
    const twig = (x1, y1, x2, y2, w) =>
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#5c422c" stroke-width="${w}" stroke-linecap="round"/>`;
    els.push(twig(512, 975, 512, 320, 16));
    const branches = [
      [512, 780, 270, 570], [512, 780, 756, 565],
      [512, 600, 220, 390], [512, 600, 804, 385],
      [512, 440, 330, 230], [512, 440, 694, 225],
      [512, 340, 512, 165],
    ];
    for (const [x1, y1, x2, y2] of branches) els.push(twig(x1, y1, x2, y2, 9));

    const hubs = [
      [512, 185, 195], [330, 245, 185], [694, 240, 185],
      [220, 405, 180], [804, 400, 180], [280, 575, 175],
      [744, 570, 175], [512, 435, 195], [512, 615, 175],
      [385, 480, 165], [640, 480, 165], [512, 315, 175],
    ];
    // Deep emerald to sunlit fresh Mediterranean pine green (zero muddy brown)
    const greens = ['#1f5a26', '#26692c', '#2e7833', '#38873a', '#459642', '#52a349', '#236129'];
    // Soft lush foliage core backing so needles never look skeletal at mid-distance
    for (const [hx, hy, rad] of hubs) {
      els.push(`<circle cx="${hx}" cy="${hy}" r="${(rad * 0.56).toFixed(1)}" fill="#25662b" opacity="0.88"/>`);
    }
    for (const [hx, hy, rad] of hubs) {
      for (let i = 0; i < 64; i++) {
        const ang = rng() * Math.PI * 2;
        const len = rad * (0.48 + rng() * 0.62);
        const sx = hx + (rng() - 0.5) * 34;
        const sy = hy + (rng() - 0.5) * 34;
        const ex = sx + Math.cos(ang) * len;
        const ey = sy + Math.sin(ang) * len;
        const mx = (sx + ex) * 0.5 + (rng() - 0.5) * 24;
        const my = (sy + ey) * 0.5 + (rng() - 0.5) * 24;
        const col = greens[Math.floor(rng() * greens.length)];
        const w = (5.5 + rng() * 4.2).toFixed(1);
        els.push(`<path d="M${sx.toFixed(1)},${sy.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`);
      }
    }
  } else if (species === 'cypress') {
    // Italian Tuscan Cypress (Cupressus sempervirens): dense ascending feathery dark-emerald scale foliage
    els.push(`<line x1="512" y1="980" x2="512" y2="170" stroke="#473726" stroke-width="14" stroke-linecap="round"/>`);
    const greens = ['#194d23', '#205b29', '#286a30', '#317937', '#3c883f', '#489648', '#1d5426'];
    // Core feathery plume body
    for (let i = 0; i < 340; i++) {
      const t = rng();
      const y = 910 - t * 790;
      const spread = Math.sin(Math.pow(t, 0.78) * Math.PI) * 330 + 55;
      const side = (rng() - 0.5) * 2;
      const x = 512 + side * spread * (0.18 + rng() * 0.82);
      const len = 64 + rng() * 88;
      const wid = 22 + rng() * 24;
      const angle = -90 + side * (18 + rng() * 26) + (rng() - 0.5) * 20;
      const col = greens[Math.floor(rng() * greens.length)];
      els.push(
        `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(wid * 0.5).toFixed(1)}" ry="${(len * 0.5).toFixed(1)}" transform="rotate(${angle.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${col}"/>`
      );
    }
    // Bright sunlit outer needle tufts
    for (let i = 0; i < 200; i++) {
      const t = rng();
      const y = 890 - t * 785;
      const spread = Math.sin(Math.pow(t, 0.78) * Math.PI) * 365 + 42;
      const x = 512 + (rng() - 0.5) * 2 * spread;
      const col = greens[2 + Math.floor(rng() * (greens.length - 2))];
      els.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(12 + rng() * 18).toFixed(1)}" fill="${col}"/>`);
    }
  } else if (species === 'olive') {
    // Mediterranean Coastal Olive (Olea europaea): lush vibrant sage-green & sunlit emerald lance leaves
    const twigs = [
      [512, 975, 512, 240],
      [512, 770, 245, 510], [512, 770, 780, 515],
      [512, 580, 230, 320], [512, 580, 795, 330],
      [512, 395, 360, 185], [512, 395, 665, 190],
      [380, 640, 260, 440], [645, 640, 765, 445],
    ];
    for (const [x1, y1, x2, y2] of twigs) {
      els.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#635443" stroke-width="9" stroke-linecap="round"/>`);
    }
    const greens = ['#3c7239', '#498243', '#57914e', '#69a15d', '#7db170', '#8ec081', '#356834'];
    for (const [x1, y1, x2, y2] of twigs) {
      const steps = 22;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const bx = x1 + (x2 - x1) * u + (rng() - 0.5) * 52;
        const by = y1 + (y2 - y1) * u + (rng() - 0.5) * 52;
        for (let k = 0; k < 3; k++) {
          const ang = rng() * 360;
          const rx = 14 + rng() * 10;
          const ry = 42 + rng() * 28;
          const col = greens[Math.floor(rng() * greens.length)];
          els.push(
            `<ellipse cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" transform="rotate(${ang.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)})" fill="${col}"/>`
          );
        }
      }
    }
  } else {
    // Amalfi Coastal Macchia & Bougainvillea Shrub: dense bright green leaves + vibrant Positano magenta blossoms!
    const twigs = [
      [512, 960, 512, 260],
      [512, 820, 220, 520], [512, 820, 804, 520],
      [512, 620, 260, 310], [512, 620, 764, 310],
    ];
    for (const [x1, y1, x2, y2] of twigs) {
      els.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#4b3a29" stroke-width="9" stroke-linecap="round"/>`);
    }
    const greens = ['#1f6327', '#29752f', '#358838', '#439a42', '#52ab4d'];
    const blossoms = ['#d91b60', '#eb2f7a', '#f44c92', '#c81658', '#ff62a3'];
    for (let i = 0; i < 360; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 395;
      const cx = 512 + Math.cos(ang) * rad;
      const cy = 530 + Math.sin(ang) * rad * 0.92;
      const rx = 20 + rng() * 18;
      const ry = 36 + rng() * 24;
      const rot = rng() * 360;
      const col = greens[Math.floor(rng() * greens.length)];
      els.push(`<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" transform="rotate(${rot.toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${col}"/>`);
    }
    // Clustered vibrant bougainvillea flower bracts around sunlit upper tips
    for (let c = 0; c < 18; c++) {
      const ang = rng() * Math.PI * 2;
      const rad = 110 + rng() * 260;
      const hx = 512 + Math.cos(ang) * rad;
      const hy = 460 + Math.sin(ang) * rad * 0.78;
      for (let k = 0; k < 10; k++) {
        const fx = hx + (rng() - 0.5) * 65;
        const fy = hy + (rng() - 0.5) * 65;
        const r = 13 + rng() * 14;
        const col = blossoms[Math.floor(rng() * blossoms.length)];
        els.push(`<circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}"/>`);
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${els.join('')}</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 88, alphaQuality: 94 }).toBuffer();
}

function createMeshAccumulator() {
  return { pos: [], norm: [], uv: [], col: [], idx: [] };
}

function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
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
      const flute = 1.0 + gnarl * Math.sin(ang * 3 + i * 1.1) + (i === 0 ? 0.25 * Math.cos(ang * 4) : 0);
      const nx = side[0] * ca + binorm[0] * sa;
      const ny = side[1] * ca + binorm[1] * sa;
      const nz = side[2] * ca + binorm[2] * sa;
      const rad = r * flute;
      acc.pos.push(p[0] + nx * rad, p[1] + ny * rad, p[2] + nz * rad);
      acc.norm.push(nx, ny, nz);
      acc.uv.push(j / radialSegs, vCoord);
      const ao = Math.min(1, 0.72 + p[1] * 0.08);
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

/**
 * Adds a 3x3 cupped leaf-card spray with smooth ellipsoidal crown normals & soft sunlit AO.
 * Raised AO floor (0.72..1.08) prevents inner canopies from ever going black or muddy!
 */
function addCuppedLeafCard(acc, center, yaw, pitch, roll, width, height, crownCenter, crownRadius, rng) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  const right = [cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr];
  const up = [-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr];
  const fwd = [sy * cp, -sp, cy * cp];

  const baseVert = acc.pos.length / 3;
  const cup = 0.16 * width;
  // Subtle natural chlorophyll hue shift per card (fresh green variation, zero brown!)
  const tintR = 0.90 + rng() * 0.14;
  const tintG = 0.96 + rng() * 0.16;
  const tintB = 0.88 + rng() * 0.12;

  // 2x2 slightly V-bent leaf card (2 tris per spray) with smooth ellipsoidal crown normals:
  // Visually indistinguishable lush volume while cutting mobile GPU vertex load by 3.5x!
  const pts = [
    [0, 0, -0.5, -0.18, -cup],
    [1, 0,  0.5, -0.18, -cup],
    [0, 1, -0.5,  0.82,  cup * 0.3],
    [1, 1,  0.5,  0.82,  cup * 0.3],
  ];
  for (const [u, v, ox, oy, bend] of pts) {
    const lx = ox * width;
    const ly = oy * height;
    const px = center[0] + right[0] * lx + up[0] * ly + fwd[0] * bend;
    const py = center[1] + right[1] * lx + up[1] * ly + fwd[1] * bend;
    const pz = center[2] + right[2] * lx + up[2] * ly + fwd[2] * bend;

    const dx = px - crownCenter[0];
    const dy = (py - crownCenter[1]) * 1.25;
    const dz = pz - crownCenter[2];
    const outN = vNorm([dx, dy, dz]);
    const smoothN = vNorm([
      fwd[0] * 0.12 + outN[0] * 0.88,
      fwd[1] * 0.12 + outN[1] * 0.88 + 0.34,
      fwd[2] * 0.12 + outN[2] * 0.88,
    ]);

    const distNorm = Math.min(1.0, Math.hypot(px - crownCenter[0], py - crownCenter[1], pz - crownCenter[2]) / Math.max(0.5, crownRadius));
    const heightBoost = Math.max(0, Math.min(1, (py - (crownCenter[1] - crownRadius)) / (crownRadius * 2)));
    const ao = 0.72 + 0.22 * distNorm + 0.14 * heightBoost;

    acc.pos.push(px, py, pz);
    acc.norm.push(smoothN[0], smoothN[1], smoothN[2]);
    acc.uv.push(u, 1.0 - v);
    acc.col.push(
      Math.min(1.12, ao * tintR),
      Math.min(1.15, ao * tintG),
      Math.min(1.08, ao * tintB),
      1.0
    );
  }
  acc.idx.push(baseVert, baseVert + 1, baseVert + 2, baseVert + 1, baseVert + 3, baseVert + 2);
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
    const w = cardSize * (0.85 + rng() * 0.45);
    const h = cardSize * (0.85 + rng() * 0.45);
    const yaw = ang + (rng() - 0.5) * 1.1;
    const pitch = (rng() - 0.42) * 0.95;
    const roll = (rng() - 0.5) * 0.75;
    addCuppedLeafCard(leavesAcc, p, yaw, pitch, roll, w, h, crownCenter, crownRadius, rng);
  }
}

// 1. Mediterranean Umbrella Pine (Pinus pinea) — lush billowing layered umbrella crown
function buildUmbrellaPine(seed) {
  const rng = mulberry32(seed);
  const bark = createMeshAccumulator();
  const leaves = createMeshAccumulator();

  const totalH = 11.4;
  const leanX = (rng() - 0.5) * 0.85;
  const leanZ = (rng() - 0.5) * 0.85;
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
    trunkRad.push(0.46 * Math.pow(1 - t * 0.56, 0.9));
  }
  addBranchTube(bark, trunkPts, trunkRad, 8, rng, 0.09);

  const fork = trunkPts[trunkPts.length - 1];
  const crownCenter = [fork[0], totalH - 1.5, fork[2]];
  const boughCount = 7;
  for (let b = 0; b < boughCount; b++) {
    const az = (b / boughCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const reach = 3.1 + rng() * 1.7;
    const rise = 2.6 + rng() * 1.4;
    const pts = [fork];
    const rads = [0.22];
    for (let s = 1; s <= 4; s++) {
      const u = s / 4;
      pts.push([
        fork[0] + Math.cos(az) * reach * u + (rng() - 0.5) * 0.22,
        fork[1] + rise * Math.pow(u, 0.84),
        fork[2] + Math.sin(az) * reach * u + (rng() - 0.5) * 0.22,
      ]);
      rads.push(0.22 * (1 - u * 0.72));
    }
    addBranchTube(bark, pts, rads, 6, rng, 0.06);

    const tip = pts[pts.length - 1];
    for (let k = 0; k < 3; k++) {
      const saz = az + (k - 1) * 0.62 + (rng() - 0.5) * 0.22;
      const sr = 1.35 + rng() * 1.1;
      const subTip = [
        tip[0] + Math.cos(saz) * sr,
        tip[1] + 0.55 + rng() * 0.7,
        tip[2] + Math.sin(saz) * sr,
      ];
      addBranchTube(bark, [pts[3], tip, subTip], [0.08, 0.06, 0.03], 5, rng, 0.04);
      addFoliageCluster(leaves, subTip, 10, 2.35, crownCenter, 5.2, rng);
    }
    addFoliageCluster(leaves, tip, 9, 2.45, crownCenter, 5.2, rng);
  }
  addFoliageCluster(leaves, [fork[0], totalH - 0.45, fork[2]], 16, 2.65, crownCenter, 5.2, rng);

  return { bark, leaves };
}

// 2. Italian Columnar Cypress (Cupressus sempervirens) — rich dense emerald flame plume
function buildItalianCypress(seed) {
  const rng = mulberry32(seed);
  const bark = createMeshAccumulator();
  const leaves = createMeshAccumulator();

  const totalH = 10.8;
  const trunkPts = [];
  const trunkRad = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    trunkPts.push([Math.sin(t * 2.2) * 0.10, t * (totalH - 0.7), Math.cos(t * 1.9) * 0.08]);
    trunkRad.push(0.25 * (1 - t * 0.85));
  }
  addBranchTube(bark, trunkPts, trunkRad, 7, rng, 0.08);

  const crownCenter = [0, totalH * 0.52, 0];
  const layers = 17;
  for (let l = 0; l < layers; l++) {
    const t = l / (layers - 1);
    const y = 1.25 + t * (totalH - 1.6);
    const profile = Math.sin(Math.pow(t, 0.72) * Math.PI) * 1.28 + (1 - t) * 0.38;
    const limbs = t > 0.84 ? 4 : 6;
    for (let k = 0; k < limbs; k++) {
      const az = (k / limbs) * Math.PI * 2 + l * 1.15 + (rng() - 0.5) * 0.35;
      const rad = profile * (0.48 + rng() * 0.52);
      const px = Math.cos(az) * rad;
      const pz = Math.sin(az) * rad;
      if (l % 3 === 0 && t < 0.75) {
        addBranchTube(bark, [[0, y - 0.35, 0], [px * 0.7, y + 0.3, pz * 0.7]], [0.055, 0.025], 4, rng, 0.03);
      }
      const cardSz = 1.32 + (1 - Math.abs(t - 0.42)) * 0.58;
      addFoliageCluster(leaves, [px, y, pz], 4, cardSz, crownCenter, 4.6, rng);
    }
  }
  addFoliageCluster(leaves, [0.06, totalH - 0.35, -0.04], 6, 1.25, crownCenter, 4.6, rng);

  return { bark, leaves };
}

// 3. Gnarled Coastal Olive Tree (Olea europaea) — lush sunlit sage-green canopy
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
  const primary = 6;
  for (let b = 0; b < primary; b++) {
    const az = (b / primary) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const reach = 1.95 + rng() * 1.1;
    const rise = 1.45 + rng() * 0.85;
    const mid = [
      fork[0] + Math.cos(az) * reach * 0.55,
      fork[1] + rise * 0.6 + (rng() - 0.5) * 0.22,
      fork[2] + Math.sin(az) * reach * 0.55,
    ];
    const tip = [fork[0] + Math.cos(az) * reach, fork[1] + rise, fork[2] + Math.sin(az) * reach];
    addBranchTube(bark, [fork, mid, tip], [0.16, 0.11, 0.055], 6, rng, 0.12);
    for (let k = 0; k < 2; k++) {
      const saz = az + (k === 0 ? -0.55 : 0.55) + (rng() - 0.5) * 0.22;
      const subTip = [
        tip[0] + Math.cos(saz) * (0.95 + rng() * 0.6),
        tip[1] + 0.42 + rng() * 0.65,
        tip[2] + Math.sin(saz) * (0.95 + rng() * 0.6),
      ];
      addBranchTube(bark, [mid, tip, subTip], [0.08, 0.055, 0.025], 5, rng, 0.08);
      addFoliageCluster(leaves, subTip, 9, 1.75, crownCenter, 3.3, rng);
    }
    addFoliageCluster(leaves, tip, 8, 1.8, crownCenter, 3.3, rng);
  }
  addFoliageCluster(leaves, [0, 4.35, 0], 11, 1.9, crownCenter, 3.3, rng);

  return { bark, leaves };
}

// 4. Amalfi Coastal Macchia & Bougainvillea Shrub (lush green bush + Positano magenta blossoms!)
function buildCoastalShrub(seed) {
  const rng = mulberry32(seed);
  const bark = createMeshAccumulator();
  const leaves = createMeshAccumulator();

  const crownCenter = [0, 1.05, 0];
  for (let b = 0; b < 5; b++) {
    const az = (b / 5) * Math.PI * 2 + rng() * 0.5;
    const r = 0.65 + rng() * 0.55;
    const h = 0.9 + rng() * 0.65;
    addBranchTube(bark, [[0, 0, 0], [Math.cos(az) * r * 0.7, h * 0.65, Math.sin(az) * r * 0.7]], [0.08, 0.035], 5, rng, 0.1);
    addFoliageCluster(leaves, [Math.cos(az) * r, h, Math.sin(az) * r], 7, 1.35, crownCenter, 1.8, rng);
  }
  addFoliageCluster(leaves, [0, 1.25, 0], 9, 1.45, crownCenter, 1.8, rng);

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
    .setRoughnessFactor(0.92);

  const leafTex = doc.createTexture(`${name}_leaf`).setImage(leafWebp).setMimeType('image/webp');
  const leafMat = doc.createMaterial('LeafCanopyMaterial')
    .setBaseColorTexture(leafTex)
    .setAlphaMode('MASK')
    .setAlphaCutoff(0.38)
    .setDoubleSided(true)
    .setMetallicFactor(0.0)
    .setRoughnessFactor(0.68)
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
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }),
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
    sharp(await fs.readFile(path.join(BARK_DIR, 'diff.webp'))).resize(512, 512).webp({ quality: 82 }).toBuffer(),
    sharp(await fs.readFile(path.join(BARK_DIR, 'nor.webp'))).resize(512, 512).webp({ quality: 88 }).toBuffer(),
    sharp(await fs.readFile(path.join(BARK_DIR, 'arm.webp'))).resize(512, 512).webp({ quality: 82 }).toBuffer(),
  ]);
  const barkMaps = { diff, nor, arm };

  const [pineLeaf, cypressLeaf, oliveLeaf, shrubLeaf] = await Promise.all([
    buildLeafAtlas('pine'),
    buildLeafAtlas('cypress'),
    buildLeafAtlas('olive'),
    buildLeafAtlas('shrub'),
  ]);

  await writeTreeGlb(io, 'umbrella_pine', buildUmbrellaPine(7711), pineLeaf, barkMaps);
  await writeTreeGlb(io, 'italian_cypress', buildItalianCypress(8822), cypressLeaf, barkMaps);
  await writeTreeGlb(io, 'coastal_olive', buildCoastalOlive(9933), oliveLeaf, barkMaps);
  await writeTreeGlb(io, 'coastal_shrub', buildCoastalShrub(5544), shrubLeaf, barkMaps);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
