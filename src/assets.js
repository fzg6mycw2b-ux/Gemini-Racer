import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export class AssetManager {
  constructor(renderer) {
    this.renderer = renderer;
    this.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    // All studio cars, foliage & Poly Haven props use fast Meshopt compression (zero Draco worker boot lag!)
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    this.hdrLoader = new HDRLoader();
    this.texLoader = new THREE.TextureLoader();

    this.glbCache = new Map();
    this.pbrCache = new Map();
    this.envCache = new Map();
    this.carManifest = null;

    this._batchTotal = 0;
    this._batchDone = 0;
    this._onBatchProgress = null;
  }

  beginProgressBatch(expectedCount, callback) {
    this._batchTotal = Math.max(1, expectedCount);
    this._batchDone = 0;
    this._onBatchProgress = callback || null;
  }

  endProgressBatch() {
    this._onBatchProgress = null;
  }

  _tickProgress(label) {
    this._batchDone++;
    if (this._onBatchProgress) {
      this._onBatchProgress(Math.min(1, this._batchDone / this._batchTotal), label);
    }
  }

  async loadCarManifest() {
    if (this.carManifest) return this.carManifest;
    const res = await fetch('./assets/cars/manifest.json');
    if (!res.ok) throw new Error(`Failed to load car manifest: ${res.status}`);
    this.carManifest = await res.json();
    return this.carManifest;
  }

  async loadGLB(url) {
    if (this.glbCache.has(url)) {
      const cached = await this.glbCache.get(url);
      this._tickProgress(url);
      return cached;
    }
    const promise = new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          this._tickProgress(url);
          resolve(gltf);
        },
        undefined,
        (err) => {
          this.glbCache.delete(url);
          reject(new Error(`GLB load failed (${url}): ${err?.message || err}`));
        }
      );
    });
    this.glbCache.set(url, promise);
    return promise;
  }

  loadTexture(url, { srgb = false, repeatX = 1, repeatY = 1, flipY = true } = {}) {
    return new Promise((resolve, reject) => {
      this.texLoader.load(
        url,
        (tex) => {
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(repeatX, repeatY);
          tex.anisotropy = this.maxAnisotropy;
          tex.flipY = flipY;
          tex.needsUpdate = true;
          this._tickProgress(url);
          resolve(tex);
        },
        undefined,
        (err) => reject(new Error(`Texture load failed (${url}): ${err?.message || err}`))
      );
    });
  }

  async loadPbrSet(name, repeatX = 1, repeatY = 1) {
    const key = `${name}:${repeatX}x${repeatY}`;
    if (this.pbrCache.has(key)) {
      this._tickProgress(name);
      return this.pbrCache.get(key);
    }
    const base = `./assets/env/textures/${name}`;
    const [map, normalMap, armMap] = await Promise.all([
      this.loadTexture(`${base}/diff.webp`, { srgb: true, repeatX, repeatY }),
      this.loadTexture(`${base}/nor.webp`, { srgb: false, repeatX, repeatY }),
      this.loadTexture(`${base}/arm.webp`, { srgb: false, repeatX, repeatY }),
    ]);
    const set = { map, normalMap, aoMap: armMap, roughnessMap: armMap, metalnessMap: armMap };
    this.pbrCache.set(key, set);
    return set;
  }

  async loadHdriEnvironment(url) {
    if (this.envCache.has(url)) {
      this._tickProgress(url);
      return this.envCache.get(url);
    }
    const hdrTex = await new Promise((resolve, reject) => {
      this.hdrLoader.load(
        url,
        (tex) => {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          resolve(tex);
        },
        undefined,
        (err) => reject(new Error(`HDR load failed (${url}): ${err?.message || err}`))
      );
    });

    // Clamp extreme HDR pixels on CPU to prevent iOS half-float NaN spikes in PMREM specular lobes
    if (hdrTex.image?.data) {
      const data = hdrTex.image.data;
      for (let i = 0; i < data.length; i++) {
        const v = data[i];
        if (!Number.isFinite(v) || v < 0) data[i] = 0;
        else if (v > 28) data[i] = 28;
      }
      hdrTex.needsUpdate = true;
    }

    const pmremRT = this.pmrem.fromEquirectangular(hdrTex);
    const bundle = { envMap: pmremRT.texture, skyTexture: hdrTex, pmremRT };
    this.envCache.set(url, bundle);
    this._tickProgress(url);
    return bundle;
  }

  disposeTrackCaches() {
    // Release track-specific HDRIs/PMREMs and PBR texture maps cleanly on track swap so iPhone Safari VRAM stays lean
    for (const bundle of this.envCache.values()) {
      bundle.pmremRT?.dispose();
      bundle.skyTexture?.dispose();
    }
    this.envCache.clear();
    for (const set of this.pbrCache.values()) {
      set.map?.dispose();
      set.normalMap?.dispose();
      set.aoMap?.dispose();
    }
    this.pbrCache.clear();
  }

  disposeAll() {
    for (const bundle of this.envCache.values()) {
      bundle.pmremRT.dispose();
      bundle.skyTexture.dispose();
    }
    this.envCache.clear();
    for (const set of this.pbrCache.values()) {
      set.map.dispose();
      set.normalMap.dispose();
      set.aoMap.dispose();
    }
    this.pbrCache.clear();
    this.pmrem.dispose();
  }
}

export function disposeHierarchy(root) {
  if (!root) return;
  const disposedGeos = new Set();
  const disposedMats = new Set();
  root.traverse((obj) => {
    if (obj.geometry && !disposedGeos.has(obj.geometry)) {
      disposedGeos.add(obj.geometry);
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (!mat || disposedMats.has(mat)) continue;
      disposedMats.add(mat);
      if (mat.userData?.ownedTextures) {
        for (const t of mat.userData.ownedTextures) t?.dispose();
      }
      mat.dispose();
    }
  });
}
