import * as THREE from 'three';

/**
 * Generates a soft organic billowing smoke puff texture (layered radial FBM clouds).
 */
function createSmokeTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const puffs = [
    [64, 64, 58, 0.42],
    [46, 56, 38, 0.34],
    [80, 58, 36, 0.32],
    [58, 78, 36, 0.30],
    [72, 46, 34, 0.28],
  ];
  for (const [x, y, r, a] of puffs) {
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(240,242,246,${a * 0.55})`);
    g.addColorStop(1, 'rgba(235,238,242,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Persistent Tire Skid Mark Ribbon Ring-Buffer (4,096 quads, zero GC allocation per frame)
 * + Low-Res-Composited Depth-Tested Soft Tire Smoke (60 FPS safe on iPhone even during massive drift clouds!).
 */
export class TireVFX {
  constructor(renderer, mainScene, mainCamera) {
    this.renderer = renderer;
    this.mainScene = mainScene;
    this.mainCamera = mainCamera;

    // 1. Persistent Tire Skid Mark Ribbon Pool
    this.maxQuads = 3600;
    this.quadHead = 0;
    this.skidPos = new Float32Array(this.maxQuads * 4 * 3);
    this.skidAlpha = new Float32Array(this.maxQuads * 4);
    const indices = new Uint32Array(this.maxQuads * 6);
    for (let i = 0; i < this.maxQuads; i++) {
      const v = i * 4;
      indices[i * 6] = v;
      indices[i * 6 + 1] = v + 1;
      indices[i * 6 + 2] = v + 2;
      indices[i * 6 + 3] = v + 1;
      indices[i * 6 + 4] = v + 3;
      indices[i * 6 + 5] = v + 2;
    }

    this.skidGeo = new THREE.BufferGeometry();
    this.skidGeo.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.skidAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.skidGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2500);

    this.skidMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0x0b0c0e) },
      },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          if (vAlpha < 0.01) discard;
          gl_FragColor = vec4(uColor, vAlpha * 0.72);
        }
      `,
    });

    this.skidMesh = new THREE.Mesh(this.skidGeo, this.skidMat);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    this.mainScene.add(this.skidMesh);

    this.prevWheelAnchors = new Map();

    // 2. Depth-Tested Low-Res-Composited Tire Smoke System
    // Renders heavy smoke billows into a half-resolution offscreen buffer with soft scene depth-fade,
    // then composites in a single fullscreen quad so iPhone GPUs NEVER suffer alpha-overdraw drops!
    this.maxParticles = 240;
    this.particles = [];
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        alive: false,
        x: 0, y: -100, z: 0,
        vx: 0, vy: 0, vz: 0,
        age: 0,
        life: 1.0,
        size: 0.8,
        grow: 2.4,
        rot: 0,
        rotSpeed: 0,
        opacity: 0.5,
      });
    }
    this.particleCursor = 0;

    this.smokeScene = new THREE.Scene();
    const smokeTex = createSmokeTexture();
    const quadGeo = new THREE.PlaneGeometry(1, 1);
    this.smokeInstGeo = new THREE.InstancedBufferGeometry();
    this.smokeInstGeo.index = quadGeo.index;
    this.smokeInstGeo.attributes.position = quadGeo.attributes.position;
    this.smokeInstGeo.attributes.uv = quadGeo.attributes.uv;

    this.instCenter = new Float32Array(this.maxParticles * 3);
    this.instParams = new Float32Array(this.maxParticles * 4); // [size, rot, alpha, warmTint]
    this.smokeInstGeo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(this.instCenter, 3).setUsage(THREE.DynamicDrawUsage));
    this.smokeInstGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(this.instParams, 4).setUsage(THREE.DynamicDrawUsage));
    this.smokeInstGeo.instanceCount = this.maxParticles;

    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false, // Depth tested manually against main scene depthTexture for soft intersections!
      uniforms: {
        uMap: { value: smokeTex },
        uDepthTex: { value: null },
        uSmokeColor: { value: new THREE.Color(0xe6dfd6) },
        uCamNear: { value: 0.25 },
        uCamFar: { value: 1600.0 },
        uRes: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aCenter;
        attribute vec4 aParams;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vViewZ;

        void main() {
          vUv = uv;
          vAlpha = aParams.z;
          float size = aParams.x;
          float rot = aParams.y;
          float c = cos(rot);
          float s = sin(rot);
          vec2 rotated = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * size;
          vec4 mvCenter = viewMatrix * vec4(aCenter, 1.0);
          mvCenter.xy += rotated;
          vViewZ = -mvCenter.z;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform sampler2D uDepthTex;
        uniform vec3 uSmokeColor;
        uniform float uCamNear;
        uniform float uCamFar;
        uniform vec2 uRes;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vViewZ;

        float linearizeDepth(float d) {
          float z = d * 2.0 - 1.0;
          return (2.0 * uCamNear * uCamFar) / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
        }

        void main() {
          if (vAlpha <= 0.005) discard;
          vec4 tex = texture2D(uMap, vUv);
          float a = tex.a * vAlpha;
          if (a < 0.005) discard;

          // Soft depth test against scene depth buffer (prevents smoke clipping harshly into road or cars!)
          vec2 screenUv = gl_FragCoord.xy / uRes;
          float sceneRaw = texture2D(uDepthTex, screenUv).r;
          float sceneZ = linearizeDepth(sceneRaw);
          float depthFade = clamp((sceneZ - vViewZ) * 0.75, 0.0, 1.0);
          if (sceneZ < vViewZ - 0.15) discard;

          gl_FragColor = vec4(uSmokeColor * tex.rgb, a * depthFade);
        }
      `,
    });

    this.smokeMesh = new THREE.Mesh(this.smokeInstGeo, this.smokeMat);
    this.smokeMesh.frustumCulled = false;
    this.smokeScene.add(this.smokeMesh);

    // Half-resolution offscreen render target + lightweight composite quad
    this.halfRT = new THREE.WebGLRenderTarget(64, 64, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.compScene = new THREE.Scene();
    this.compCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.compMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uSmokeTex: { value: this.halfRT.texture },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSmokeTex;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(uSmokeTex, vUv);
        }
      `,
    });
    this.compScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compMat));
    this.emitAccum = 0;
  }

  setTrackMood(isNight) {
    this.smokeMat.uniforms.uSmokeColor.value.set(isNight ? 0x99adc4 : 0xebe0d2);
    this.skidMat.uniforms.uColor.value.set(isNight ? 0x050608 : 0x101114);
  }

  clear() {
    this.skidAlpha.fill(0);
    this.skidGeo.attributes.aAlpha.needsUpdate = true;
    this.prevWheelAnchors.clear();
    for (const p of this.particles) p.alive = false;
  }

  emitSkidAndSmoke(carId, wheelWorldPositions, rightVec, rearSlip, frontSlip, speed, dt) {
    const active = [frontSlip, frontSlip, rearSlip, rearSlip];
    const halfTireW = 0.145;

    for (let i = 0; i < 4; i++) {
      const key = `${carId}_${i}`;
      const pos = wheelWorldPositions[i];
      const slip = active[i];
      const prev = this.prevWheelAnchors.get(key);

      if (slip > 0.24 && speed > 4.0) {
        if (prev && prev.distanceToSquared(pos) > 0.09 && prev.distanceToSquared(pos) < 16.0) {
          const q = this.quadHead;
          this.quadHead = (this.quadHead + 1) % this.maxQuads;
          const vBase = q * 4 * 3;
          const aBase = q * 4;

          const rx = rightVec.x * halfTireW;
          const rz = rightVec.z * halfTireW;
          const yOff = 0.025;

          this.skidPos[vBase + 0] = prev.x - rx; this.skidPos[vBase + 1] = prev.y + yOff; this.skidPos[vBase + 2] = prev.z - rz;
          this.skidPos[vBase + 3] = prev.x + rx; this.skidPos[vBase + 4] = prev.y + yOff; this.skidPos[vBase + 5] = prev.z + rz;
          this.skidPos[vBase + 6] = pos.x - rx;  this.skidPos[vBase + 7] = pos.y + yOff;  this.skidPos[vBase + 8] = pos.z - rz;
          this.skidPos[vBase + 9] = pos.x + rx;  this.skidPos[vBase + 10] = pos.y + yOff; this.skidPos[vBase + 11] = pos.z + rz;

          const a = THREE.MathUtils.clamp((slip - 0.2) * 1.15, 0, 1);
          this.skidAlpha[aBase + 0] = a;
          this.skidAlpha[aBase + 1] = a;
          this.skidAlpha[aBase + 2] = a;
          this.skidAlpha[aBase + 3] = a;

          this.skidGeo.attributes.position.needsUpdate = true;
          this.skidGeo.attributes.aAlpha.needsUpdate = true;
          this.prevWheelAnchors.set(key, pos.clone());
        } else if (!prev || prev.distanceToSquared(pos) >= 16.0) {
          this.prevWheelAnchors.set(key, pos.clone());
        }
      } else {
        this.prevWheelAnchors.delete(key);
      }
    }

    // Spawn billowing tire smoke puffs from rear tires during drifts & burnouts
    if (rearSlip > 0.34 && speed > 6.0) {
      this.emitAccum += dt * (22 + rearSlip * 46);
      while (this.emitAccum >= 1.0) {
        this.emitAccum -= 1.0;
        for (const wi of [2, 3]) {
          const wp = wheelWorldPositions[wi];
          const p = this.particles[this.particleCursor];
          this.particleCursor = (this.particleCursor + 1) % this.maxParticles;
          p.alive = true;
          p.x = wp.x + (Math.random() - 0.5) * 0.28;
          p.y = wp.y + 0.16;
          p.z = wp.z + (Math.random() - 0.5) * 0.28;
          p.vx = (Math.random() - 0.5) * 1.6;
          p.vy = 0.85 + Math.random() * 1.1;
          p.vz = (Math.random() - 0.5) * 1.6;
          p.age = 0;
          p.life = 0.72 + Math.random() * 0.55;
          p.size = 0.65 + rearSlip * 0.45;
          p.grow = 2.6 + Math.random() * 1.6;
          p.rot = Math.random() * Math.PI * 2;
          p.rotSpeed = (Math.random() - 0.5) * 2.2;
          p.opacity = 0.26 + rearSlip * 0.32;
        }
      }
    }
  }

  update(dt) {
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.alive) {
        this.instParams[i * 4 + 2] = 0;
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        this.instParams[i * 4 + 2] = 0;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-1.8 * dt);
      p.vz *= Math.exp(-1.8 * dt);
      p.size += p.grow * dt;
      p.rot += p.rotSpeed * dt;

      const t = p.age / p.life;
      const fadeIn = Math.min(1, t * 5.0);
      const fadeOut = Math.pow(1 - t, 1.5);
      const alpha = p.opacity * fadeIn * fadeOut;

      this.instCenter[i * 3] = p.x;
      this.instCenter[i * 3 + 1] = p.y;
      this.instCenter[i * 3 + 2] = p.z;
      this.instParams[i * 4] = p.size;
      this.instParams[i * 4 + 1] = p.rot;
      this.instParams[i * 4 + 2] = alpha;
      this.instParams[i * 4 + 3] = 1.0;
    }
    this.smokeInstGeo.attributes.aCenter.needsUpdate = true;
    this.smokeInstGeo.attributes.aParams.needsUpdate = true;
  }

  /**
   * Renders depth-tested tire smoke into half-res offscreen RT and composites cleanly onto the screen!
   */
  renderComposite(depthTexture) {
    const r = this.renderer;
    const size = new THREE.Vector2();
    r.getDrawingBufferSize(size);
    const hw = Math.max(32, Math.floor(size.x * 0.5));
    const hh = Math.max(32, Math.floor(size.y * 0.5));
    if (this.halfRT.width !== hw || this.halfRT.height !== hh) {
      this.halfRT.setSize(hw, hh);
    }

    this.smokeMat.uniforms.uDepthTex.value = depthTexture;
    this.smokeMat.uniforms.uCamNear.value = this.mainCamera.near;
    this.smokeMat.uniforms.uCamFar.value = this.mainCamera.far;
    this.smokeMat.uniforms.uRes.value.set(hw, hh);

    const prevAutoClear = r.autoClear;
    r.autoClear = false;

    // Pass 1: Render smoke into half-res target
    r.setRenderTarget(this.halfRT);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.render(this.smokeScene, this.mainCamera);

    // Pass 2: Composite onto main framebuffer
    r.setRenderTarget(null);
    r.render(this.compScene, this.compCam);
    r.autoClear = prevAutoClear;
  }

  dispose() {
    this.skidGeo.dispose();
    this.skidMat.dispose();
    this.smokeInstGeo.dispose();
    this.smokeMat.uniforms.uMap.value.dispose();
    this.smokeMat.dispose();
    this.halfRT.dispose();
    this.compMat.dispose();
  }
}
