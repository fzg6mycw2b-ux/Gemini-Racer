import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

// Target AAA mobile instanced prop triangle budgets (clean silhouettes, zero jagged decimation spikes)
const TARGETS = {
  'coastal_cliff_04.glb': 4200,
  'coast_rocks_01.glb': 3200,
  'boulder_01.glb': 2400,
  'namaqualand_boulder_02.glb': 2400,
  'concrete_road_barrier.glb': 1100,
  'concrete_road_barrier_02.glb': 1100,
  'street_lamp_01.glb': 1200,
  'street_lamp_02.glb': 1200,
  'exterior_aircon_unit.glb': 750,
  'shrub_sorrel_01.glb': 900,
  'grass_bermuda_01.glb': 650,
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
    const ratio = Math.max(0.02, targetTris / before);
    const weldTol = file === 'boulder_01.glb' ? 0.008 : 0.0008;
    const errLim = file === 'boulder_01.glb' ? 0.06 : 0.025;
    await doc.transform(
      dedup(),
      weld({ tolerance: weldTol }),
      simplify({ simplifier: MeshoptSimplifier, ratio, error: errLim }),
      prune(),
      reorder({ encoder: MeshoptEncoder }),
      quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }),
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
