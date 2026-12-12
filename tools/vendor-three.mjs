import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const nmThree = path.join(root, 'node_modules/three');
const outBase = path.join(root, 'vendor/three');

async function copyFile(src, dst) {
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.copyFile(src, dst);
}

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) await copyDir(s, d);
    else await copyFile(s, d);
  }
}

async function main() {
  await fs.rm(outBase, { recursive: true, force: true });
  // Core Three.js module (r187)
  await copyFile(path.join(nmThree, 'build/three.module.js'), path.join(outBase, 'build/three.module.js'));
  await copyFile(path.join(nmThree, 'build/three.core.js'), path.join(outBase, 'build/three.core.js'));

  // Essential addons
  const files = [
    'examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/loaders/DRACOLoader.js',
    'examples/jsm/loaders/RGBELoader.js',
    'examples/jsm/loaders/HDRLoader.js',
    'examples/jsm/libs/meshopt_decoder.module.js',
    'examples/jsm/postprocessing/EffectComposer.js',
    'examples/jsm/postprocessing/Pass.js',
    'examples/jsm/postprocessing/RenderPass.js',
    'examples/jsm/postprocessing/ShaderPass.js',
    'examples/jsm/postprocessing/UnrealBloomPass.js',
    'examples/jsm/postprocessing/OutputPass.js',
    'examples/jsm/postprocessing/MaskPass.js',
    'examples/jsm/shaders/CopyShader.js',
    'examples/jsm/shaders/LuminosityHighPassShader.js',
    'examples/jsm/shaders/OutputShader.js',
    'examples/jsm/utils/BufferGeometryUtils.js',
    'examples/jsm/utils/SkeletonUtils.js',
    'examples/jsm/environments/RoomEnvironment.js',
  ];

  for (const rel of files) {
    const src = path.join(nmThree, rel);
    try {
      await fs.access(src);
      await copyFile(src, path.join(outBase, rel));
    } catch {
      console.warn(`Optional file not found (skipped): ${rel}`);
    }
  }

  // Draco decoder WASM
  await copyDir(
    path.join(nmThree, 'examples/jsm/libs/draco/gltf'),
    path.join(outBase, 'examples/jsm/libs/draco/gltf')
  );

  console.log('Vendored Three.js r187 into vendor/three/ successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
