import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Mobile-safe HDR radiance sanitizer placed before UnrealBloomPass.
// Prevents iPhone Safari Metal half-float (fp16 max 65504) specular Infinity/NaN spikes from turning into black boxes.
const RadianceClampShader = {
  uniforms: {
    tDiffuse: { value: null },
    uMaxRadiance: { value: 9.5 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uMaxRadiance;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 rgb = c.rgb;
      // Guard against NaN / Infinity from sharp clearcoat reflections on fp16 mobile targets
      bvec3 bad = bvec3(isnan(rgb.r) || isinf(rgb.r), isnan(rgb.g) || isinf(rgb.g), isnan(rgb.b) || isinf(rgb.b));
      rgb = mix(rgb, vec3(0.0), vec3(bad));
      rgb = clamp(rgb, vec3(0.0), vec3(uMaxRadiance));
      gl_FragColor = vec4(rgb, clamp(c.a, 0.0, 1.0));
    }
  `,
};

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    this.qualityTier = this.isMobile ? 'mobile' : 'high';
    this.maxDpr = this.isMobile ? Math.min(window.devicePixelRatio || 1, 1.75) : Math.min(window.devicePixelRatio || 1, 2.0);
    this.minDpr = this.isMobile ? 0.9 : 1.0;
    this.currentDpr = this.maxDpr;
    this.adaptiveEnabled = true;
    this.emaFrameMs = 16.6;
    this.slowFrameStreak = 0;
    this.fastFrameStreak = 0;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setPixelRatio(this.currentDpr);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.25, 1600);

    // Primary shadow-casting directional light (reconfigured per track)
    this.sunLight = new THREE.DirectionalLight(0xffe0b2, 2.8);
    this.sunLight.castShadow = true;
    const shadowSize = this.isMobile ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 165;
    const frust = this.isMobile ? 34 : 44;
    this.sunLight.shadow.camera.left = -frust;
    this.sunLight.shadow.camera.right = frust;
    this.sunLight.shadow.camera.top = frust;
    this.sunLight.shadow.camera.bottom = -frust;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xffddb8, 0x3b4856, 0.55);
    this.scene.add(this.hemiLight);

    // Half-float EffectComposer with MSAA + NaN radiance clamp + selective UnrealBloom + ACES Output
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const gl = this.renderer.getContext();
    const glRendererStr = String(gl.getParameter(gl.RENDERER) || '');
    const isSoftwareGL = /SwiftShader|llvmpipe/i.test(glRendererStr);
    const msaaSamples = this.renderer.capabilities.isWebGL2 && !isSoftwareGL ? (this.isMobile ? 2 : 4) : 0;

    this.renderTarget = new THREE.WebGLRenderTarget(w * this.currentDpr, h * this.currentDpr, {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
      depthTexture: new THREE.DepthTexture(w * this.currentDpr, h * this.currentDpr, THREE.UnsignedIntType),
    });

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.clampPass = new ShaderPass(RadianceClampShader);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.32, 0.55, 1.08);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.clampPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);

    this.sunDir = new THREE.Vector3(0.7, 0.35, -0.6).normalize();
    this.resize(w, h);
  }

  configureLighting({
    sunColor,
    sunIntensity,
    sunDirection,
    hemiSky,
    hemiGround,
    hemiIntensity,
    exposure,
    bloomStrength,
    bloomThreshold,
    bloomRadius,
    envIntensity,
  }) {
    this.sunDir.copy(sunDirection).normalize();
    this.sunLight.color.set(sunColor);
    this.sunLight.intensity = sunIntensity;
    this.hemiLight.color.set(hemiSky);
    this.hemiLight.groundColor.set(hemiGround);
    this.hemiLight.intensity = hemiIntensity;
    this.renderer.toneMappingExposure = exposure;
    this.scene.environmentIntensity = envIntensity ?? 1.0;

    this.bloomPass.strength = bloomStrength ?? 0.32;
    this.bloomPass.threshold = bloomThreshold ?? 1.08;
    this.bloomPass.radius = bloomRadius ?? 0.55;
  }

  updateShadowFocus(focusPos, forwardDir) {
    // Center shadow frustum slightly ahead of the player car & snap to shadow texels to eliminate edge crawl
    const lead = 14;
    const tx = focusPos.x + (forwardDir ? forwardDir.x * lead : 0);
    const ty = focusPos.y;
    const tz = focusPos.z + (forwardDir ? forwardDir.z * lead : 0);

    const texelSize = (this.sunLight.shadow.camera.right * 2) / this.sunLight.shadow.mapSize.x;
    const sx = Math.round(tx / texelSize) * texelSize;
    const sy = Math.round(ty / texelSize) * texelSize;
    const sz = Math.round(tz / texelSize) * texelSize;

    this.sunLight.target.position.set(sx, sy, sz);
    this.sunLight.position.set(
      sx + this.sunDir.x * 72,
      sy + Math.max(24, this.sunDir.y * 72),
      sz + this.sunDir.z * 72
    );
    this.sunLight.target.updateMatrixWorld();
  }

  resize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.currentDpr);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
  }

  updateAdaptiveScale(frameMs) {
    if (!this.adaptiveEnabled || frameMs <= 0 || frameMs > 250) return;
    this.emaFrameMs = this.emaFrameMs * 0.92 + frameMs * 0.08;
    if (this.emaFrameMs > 18.8) {
      this.slowFrameStreak++;
      this.fastFrameStreak = 0;
      if (this.slowFrameStreak > 45 && this.currentDpr > this.minDpr + 0.05) {
        this.currentDpr = Math.max(this.minDpr, +(this.currentDpr - 0.15).toFixed(2));
        this.slowFrameStreak = 0;
        this.resize(window.innerWidth, window.innerHeight);
      }
    } else if (this.emaFrameMs < 13.0) {
      this.fastFrameStreak++;
      this.slowFrameStreak = 0;
      if (this.fastFrameStreak > 120 && this.currentDpr < this.maxDpr - 0.05) {
        this.currentDpr = Math.min(this.maxDpr, +(this.currentDpr + 0.1).toFixed(2));
        this.fastFrameStreak = 0;
        this.resize(window.innerWidth, window.innerHeight);
      }
    }
  }

  async warmUpShaders() {
    if (typeof this.renderer.compileAsync === 'function') {
      await this.renderer.compileAsync(this.scene, this.camera);
    } else {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  render() {
    this.composer.render();
  }
}
