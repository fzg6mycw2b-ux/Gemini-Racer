import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, reorder, quantize, simplify, weld, meshopt, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const UA = 'GeminiRacerAssetPipeline/1.0 (https://github.com/fzg6mycw2b-ux/Gemini-Racer)';
const OUT_ROOT = path.resolve(process.cwd(), 'assets/env');

const HDRIS = [
  { id: 'venice_sunset', out: 'hdri/venice_sunset_2k.hdr', res: '2k' },
  { id: 'shanghai_bund', out: 'hdri/shanghai_bund_2k.hdr', res: '2k' },
];

const TEXTURES = [
  { id: 'asphalt_track', size: 1024 },
  { id: 'asphalt_02', size: 1024 },
  { id: 'concrete_layers_02', size: 1024 },
  { id: 'cracked_concrete_wall', size: 1024 },
  { id: 'rock_face_03', size: 1024 },
  { id: 'marble_cliff_01', size: 1024 },
  { id: 'aerial_grass_rock', size: 1024 },
  { id: 'coast_sand_rocks_02', size: 1024 },
  { id: 'bark_brown_02', size: 1024 },
  { id: 'clay_roof_tiles', size: 1024 },
  { id: 'painted_plaster_wall', size: 1024 },
  { id: 'rustic_stone_wall_02', size: 1024 },
  { id: 'concrete_pavement_02', size: 1024 },
  { id: 'cobblestone_floor_08', size: 1024 },
];

const MODELS = [
  { id: 'coastal_cliff_04', simplifyRatio: 0.12, error: 0.015, texSize: 1024 },
  { id: 'coast_rocks_01', simplifyRatio: 0.18, error: 0.012, texSize: 1024 },
  { id: 'boulder_01', simplifyRatio: 0.22, error: 0.01, texSize: 1024 },
  { id: 'namaqualand_boulder_02', simplifyRatio: 0.25, error: 0.01, texSize: 1024 },
  { id: 'concrete_road_barrier', simplifyRatio: 0.5, error: 0.006, texSize: 1024 },
  { id: 'concrete_road_barrier_02', simplifyRatio: 0.5, error: 0.006, texSize: 1024 },
  { id: 'street_lamp_01', simplifyRatio: 0.55, error: 0.006, texSize: 512 },
  { id: 'street_lamp_02', simplifyRatio: 0.55, error: 0.006, texSize: 512 },
  { id: 'exterior_aircon_unit', simplifyRatio: 0.45, error: 0.008, texSize: 512 },
  { id: 'shrub_sorrel_01', simplifyRatio: 0.55, error: 0.008, texSize: 512 },
  { id: 'grass_bermuda_01', simplifyRatio: 0.6, error: 0.008, texSize: 512 },
  { id: 'tree_small_02', simplifyRatio: 0.12, error: 0.025, texSize: 512 },
  { id: 'jacaranda_tree', simplifyRatio: 0.12, error: 0.025, texSize: 512 },
];

async function fetchWithRetry(url, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchJson(url) {
  const res = await fetchWithRetry(url);
  return res.json();
}

async function fetchBuffer(url) {
  const res = await fetchWithRetry(url);
  return Buffer.from(await res.arrayBuffer());
}

async function fileExists(p) {
  try {
    const st = await fs.stat(p);
    return st.size > 0;
  } catch {
    return false;
  }
}

async function fetchHdri(spec, credits) {
  const dst = path.join(OUT_ROOT, spec.out);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  if (!(await fileExists(dst))) {
    const files = await fetchJson(`https://api.polyhaven.com/files/${spec.id}`);
    const url = files.hdri?.[spec.res]?.hdr?.url || files.hdri?.['1k']?.hdr?.url;
    if (!url) throw new Error(`No HDR URL for ${spec.id}`);
    const buf = await fetchBuffer(url);
    await fs.writeFile(dst, buf);
    console.log(`[HDRI] ${spec.id} -> ${(buf.length / 1048576).toFixed(2)} MB`);
  } else {
    console.log(`[HDRI] ${spec.id} cached`);
  }
  credits.push({ id: spec.id, type: 'hdri', license: 'CC0 1.0', source: `https://polyhaven.com/a/${spec.id}` });
}

async function fetchTextureSet(spec, credits) {
  const dir = path.join(OUT_ROOT, 'textures', spec.id);
  await fs.mkdir(dir, { recursive: true });
  const diffOut = path.join(dir, 'diff.webp');
  const norOut = path.join(dir, 'nor.webp');
  const armOut = path.join(dir, 'arm.webp');

  if ((await fileExists(diffOut)) && (await fileExists(norOut)) && (await fileExists(armOut))) {
    console.log(`[TEX]  ${spec.id} cached`);
  } else {
    const files = await fetchJson(`https://api.polyhaven.com/files/${spec.id}`);
    const resKey = spec.size >= 2048 ? '2k' : '1k';
    const pickUrl = (mapObj) => {
      const tier = mapObj?.[resKey] || mapObj?.['1k'] || mapObj?.['2k'];
      return tier?.jpg?.url || tier?.png?.url;
    };

    const diffUrl = pickUrl(files.Diffuse || files.col_1 || files.col);
    const norUrl = pickUrl(files.nor_gl);
    const armUrl = pickUrl(files.arm);

    if (!diffUrl || !norUrl || !armUrl) {
      throw new Error(`Missing map URLs for ${spec.id}: diff=${!!diffUrl} nor=${!!norUrl} arm=${!!armUrl}`);
    }

    const [diffBuf, norBuf, armBuf] = await Promise.all([
      fetchBuffer(diffUrl),
      fetchBuffer(norUrl),
      fetchBuffer(armUrl),
    ]);

    const [dOut, nOut, aOut] = await Promise.all([
      sharp(diffBuf).resize(spec.size, spec.size, { fit: 'fill' }).webp({ quality: 82 }).toBuffer(),
      sharp(norBuf).resize(spec.size, spec.size, { fit: 'fill' }).webp({ quality: 90 }).toBuffer(),
      sharp(armBuf).resize(spec.size, spec.size, { fit: 'fill' }).webp({ quality: 82 }).toBuffer(),
    ]);

    await Promise.all([
      fs.writeFile(diffOut, dOut),
      fs.writeFile(norOut, nOut),
      fs.writeFile(armOut, aOut),
    ]);

    const kb = ((dOut.length + nOut.length + aOut.length) / 1024).toFixed(0);
    console.log(`[TEX]  ${spec.id} (${spec.size}px) -> ${kb} KB total (diff/nor/arm)`);
  }
  credits.push({ id: spec.id, type: 'texture', license: 'CC0 1.0', source: `https://polyhaven.com/a/${spec.id}` });
}

async function fetchModel(spec, io, credits) {
  const outGlb = path.join(OUT_ROOT, 'models', `${spec.id}.glb`);
  await fs.mkdir(path.dirname(outGlb), { recursive: true });
  if (await fileExists(outGlb)) {
    console.log(`[MDL]  ${spec.id} cached`);
    credits.push({ id: spec.id, type: 'model', license: 'CC0 1.0', source: `https://polyhaven.com/a/${spec.id}` });
    return;
  }

  const files = await fetchJson(`https://api.polyhaven.com/files/${spec.id}`);
  const gltfInfo = files.gltf?.['1k']?.gltf || files.gltf?.['2k']?.gltf;
  if (!gltfInfo?.url) throw new Error(`No glTF found for ${spec.id}`);

  const tmpDir = path.join('/tmp/ph_models', spec.id);
  await fs.rm(tmpDir, { recursive: true, force: true });
  await fs.mkdir(tmpDir, { recursive: true });

  const gltfPath = path.join(tmpDir, path.basename(gltfInfo.url));
  await fs.writeFile(gltfPath, await fetchBuffer(gltfInfo.url));

  const includes = gltfInfo.include || {};
  await Promise.all(
    Object.entries(includes).map(async ([rel, info]) => {
      const target = path.join(tmpDir, rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, await fetchBuffer(info.url));
    })
  );

  const doc = await io.read(gltfPath);
  const transforms = [
    dedup(),
    weld({ tolerance: 0.0005 }),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [spec.texSize, spec.texSize],
      quality: 80,
    }),
  ];

  if (spec.simplifyRatio < 0.99) {
    transforms.push(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: spec.simplifyRatio,
        error: spec.error ?? 0.008,
      })
    );
  }

  transforms.push(
    prune(),
    reorder({ encoder: MeshoptEncoder }),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' })
  );

  await doc.transform(...transforms);
  await io.write(outGlb, doc);
  const st = await fs.stat(outGlb);
  console.log(`[MDL]  ${spec.id} -> ${(st.size / 1024).toFixed(0)} KB (Meshopt + WebP)`);

  await fs.rm(tmpDir, { recursive: true, force: true });
  credits.push({ id: spec.id, type: 'model', license: 'CC0 1.0', source: `https://polyhaven.com/a/${spec.id}` });
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const credits = [];

  for (const h of HDRIS) {
    await fetchHdri(h, credits);
  }

  // Fetch textures in batches of 4
  for (let i = 0; i < TEXTURES.length; i += 4) {
    await Promise.all(TEXTURES.slice(i, i + 4).map((t) => fetchTextureSet(t, credits)));
  }

  // Fetch and optimize 3D scans in batches of 2
  for (let i = 0; i < MODELS.length; i += 2) {
    await Promise.all(MODELS.slice(i, i + 2).map((m) => fetchModel(m, io, credits)));
  }

  await fs.mkdir(path.resolve(process.cwd(), 'assets'), { recursive: true });
  await fs.writeFile(
    path.resolve(process.cwd(), 'assets/polyhaven-credits.json'),
    JSON.stringify(credits, null, 2)
  );
  console.log(`Fetched and optimized ${credits.length} Poly Haven CC0 assets.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
