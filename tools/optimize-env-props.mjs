import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

// Target AAA mobile instanced prop triangle budgets (preserves full 1K Poly Haven PBR normal/roughness/diffuse maps!)
const TARGETS = {
  'coastal_cliff_04.glb': 2800,
  'coast_rocks_01.glb': 2200,
  'boulder_01.glb': 1400,
  'namaqualand_boulder_02.glb': 1400,
  'concrete_road_barrier.glb': 650,
  'concrete_road_barrier_02.glb': 650,
  'street_lamp_01.glb': 950,
  'street_lamp_02.glb': 950,
  'exterior_aircon_unit.glb': 550,
  'shrub_sorrel_01.glb': 700,
  'grass_bermuda_01.glb': 450,
};

function countTris(doc) {
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      t += idx ? idx.getCount() / 3 : (p.getAttribute('POSITION')?.getCount() || 0) / 3;
    }
  }
  return Math.round(t);
}

async function main() {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const dir = path.resolve(process.cwd(), 'assets/env/models');
  for (const [file, targetTris] of Object.entries(TARGETS)) {
    const full = path.join(dir, file);
    const doc = await io.read(full);
    const before = countTris(doc);
    if (before <= targetTris * 1.15) {
      console.log(`[SKIP] ${file.padEnd(32)} ${before} tris`);
      continue;
    }
    const ratio = Math.max(0.008, targetTris / before);
    await doc.transform(
      dedup(),
      weld({ tolerance: 0.002 }),
      simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.18 }),
      prune(),
      reorder({ encoder: MeshoptEncoder }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
    await io.write(full, doc);
    const after = countTris(doc);
    const st = await fs.stat(full);
    console.log(`[OPT]  ${file.padEnd(32)} ${before.toLocaleString().padStart(7)} -> ${after.toLocaleString().padStart(5)} tris (${Math.round(st.size / 1024)} KB)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
