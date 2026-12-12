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
    uMaxRadiance: { value: 9.0 },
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
      bvec3 bad = bvec3(isnan(rgb.r) || isinf(rgb.r), isnan(rgb.g) || isinf(rgb.g), isnan(rgb.b) || isinf(rgb.b));
      rgb = mix(rgb, vec3(0.0), vec3(bad));
      rgb = clamp(rgb, vec3(0.0), vec3(uMaxRadiance));
      gl_FragColor = vec4(rgb, clamp(c.a, 0.0, 1.0));
    }
  `,
};

// Lightweight FidelityFX-style Contrast-Adaptive Sharpening (CAS) + subtle crisp color polish.
// Eliminates post-process softness on iPhone Retina displays without introducing harsh edge ringing.
const CrispFinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uSharpness: { value: 0.24 },
    uVibrance: { value: 0.06 },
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
    uniform vec2 uTexelSize;
    uniform float uSharpness;
    uniform float uVibrance;
    varying vec2 vUv;

    void main() {
      vec4 center = texture2D(tDiffuse, vUv);
      vec3 c = center.rgb;
      if (uSharpness > 0.001) {
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, uTexelSize.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, uTexelSize.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(uTexelSize.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(uTexelSize.x, 0.0)).rgb;

        vec3 mn = min(c, min(min(n, s), min(e, w)));
        vec3 mx = max(c, max(max(n, s), max(e, w)));

        // Contrast-adaptive weight attenuates sharpening on already high-contrast edges (no halos!)
        vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0001)), 0.0, 1.0);
        amp = sqrt(amp);
        vec3 blur = (n + s + e + w) * 0.25;
        vec3 sharpened = c + (c - blur) * (amp * uSharpness * 2.1);
        c = clamp(sharpened, mn * 0.92, mx * 1.06 + 0.02);
      }

      // Subtle natural vibrance boost (lifts muted greens/blues without clipping saturated reds)
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      float maxC = max(c.r, max(c.g, c.b));
      float minC = min(c.r, min(c.g, c.b));
      float sat = maxC - minC;
      c = mix(vec3(luma), c, 1.0 + uVibrance * (1.0 - sat));

      gl_FragColor = vec4(clamp(c, 0.0, 1.0), center.a);
    }
  `,
};

export class GameRenderer {
  constructor(canvas, initialQuality = 'auto') {
    this.canvas = canvas;
    this.isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    this.qualityTier = initialQuality || 'auto';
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
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const gl = this.renderer.getContext();
    const glRendererStr = String(gl.getParameter(gl.RENDERER) || '');
    this.isSoftwareGL = /SwiftShader|llvmpipe/i.test(glRendererStr);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.25, 1650);

    // Primary shadow-casting directional light (reconfigured per track)
    this.sunLight = new THREE.DirectionalLight(0xfff2d6, 3.4);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 175;
    const frust = this.isMobile ? 36 : 46;
    this.sunLight.shadow.camera.left = -frust;
    this.sunLight.shadow.camera.right = frust;
    this.sunLight.shadow.camera.top = frust;
    this.sunLight.shadow.camera.bottom = -frust;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.022;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x8ecaff, 0x3b6e3f, 0.95);
    this.scene.add(this.hemiLight);

    // Subtle cool-sky studio fill light that tracks camera azimuth so shaded car flanks stay luminous
    this.fillLight = new THREE.DirectionalLight(0xd4e8ff, 0.52);
    this.fillLight.castShadow = false;
    this.scene.add(this.fillLight);

    this.sunDir = new THREE.Vector3(0.65, 0.48, 0.58).normalize();
    this._shadowForward = new THREE.Vector3();

    // Configure quality tier, DPR, MSAA, shadow map, and composer passes
    this.renderTarget = null;
    this.composer = null;
    this.renderPass = null;
    this.clampPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.crispPass = null;

    this._lastLightingConfig = null;
    this.setQualityTier(this.qualityTier);
  }

  _getTierConfig(tier) {
    const nativeDpr = window.devicePixelRatio || 1;
    if (tier === 'high') {
      return {
        maxDpr: Math.min(nativeDpr, 2.25),
        minDpr: Math.min(nativeDpr, 1.75),
        shadowSize: 2048,
        msaa: this.renderer.capabilities.isWebGL2 && !this.isSoftwareGL ? 4 : 0,
        sharpness: 0.26,
        adaptive: false,
      };
    }
    if (tier === 'performance') {
      return {
        maxDpr: Math.min(nativeDpr, 1.55),
        minDpr: Math.min(nativeDpr, 1.2),
        shadowSize: 1024,
        msaa: this.renderer.capabilities.isWebGL2 && !this.isSoftwareGL ? 2 : 0,
        sharpness: 0.18,
        adaptive: true,
      };
    }
    // 'auto' — Retina-crisp iPhone 60 FPS sweet spot (never blurs down to 0.9!)
    return {
      maxDpr: Math.min(nativeDpr, this.isMobile ? 2.0 : 2.0),
      minDpr: Math.min(nativeDpr, this.isMobile ? 1.45 : 1.35),
      shadowSize: this.isSoftwareGL ? 1024 : this.isMobile ? 1536 : 2048,
      msaa: this.renderer.capabilities.isWebGL2 && !this.isSoftwareGL ? 4 : 0,
      sharpness: 0.24,
      adaptive: true,
    };
  }

  setQualityTier(tier) {
    const normalized = ['auto', 'high', 'performance'].includes(tier) ? tier : 'auto';
    this.qualityTier = normalized;
    const cfg = this._getTierConfig(normalized);

    this.maxDpr = cfg.maxDpr;
    this.minDpr = cfg.minDpr;
    this.currentDpr = cfg.maxDpr;
    this.adaptiveEnabled = cfg.adaptive;
    this.emaFrameMs = 16.6;
    this.slowFrameStreak = 0;
    this.fastFrameStreak = 0;

    // Update shadow map cleanly
    if (this.sunLight.shadow.mapSize.x !== cfg.shadowSize) {
      this.sunLight.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }

    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);

    // Cleanly dispose previous composer / RT if rebuilding
    if (this.renderTarget) {
      this.renderTarget.depthTexture?.dispose();
      this.renderTarget.dispose();
    }
    if (this.composer) {
      this.composer.dispose();
    }

    this.renderer.setPixelRatio(this.currentDpr);
    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * this.currentDpr)),
      Math.max(1, Math.floor(h * this.currentDpr)),
      {
        type: THREE.HalfFloatType,
        samples: cfg.msaa,
        depthTexture: new THREE.DepthTexture(
          Math.max(1, Math.floor(w * this.currentDpr)),
          Math.max(1, Math.floor(h * this.currentDpr)),
          THREE.UnsignedIntType
        ),
      }
    );

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.clampPass = new ShaderPass(RadianceClampShader);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.16, 0.34, 1.38);
    this.outputPass = new OutputPass();
    this.crispPass = new ShaderPass(CrispFinishShader);
    this.crispPass.uniforms.uSharpness.value = cfg.sharpness;

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.clampPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.crispPass);

    if (this._lastLightingConfig) {
      this.configureLighting(this._lastLightingConfig);
    }
    this.resize(w, h);
  }

  configureLighting(cfg) {
    this._lastLightingConfig = cfg;
    const {
      sunColor,
      sunIntensity,
      sunDirection,
      hemiSky,
      hemiGround,
      hemiIntensity,
      fillColor,
      fillIntensity,
      exposure,
      bloomStrength,
      bloomThreshold,
      bloomRadius,
      envIntensity,
      vibrance,
    } = cfg;

    this.sunDir.copy(sunDirection).normalize();
    this.sunLight.color.set(sunColor);
    this.sunLight.intensity = sunIntensity;
    this.hemiLight.color.set(hemiSky);
    this.hemiLight.groundColor.set(hemiGround);
    this.hemiLight.intensity = hemiIntensity;

    this.fillLight.color.set(fillColor ?? 0xd4e8ff);
    this.fillLight.intensity = fillIntensity ?? 0.52;
    this.fillLight.position.set(-this.sunDir.x * 40, 26, -this.sunDir.z * 40);

    this.renderer.toneMappingExposure = exposure;
    this.scene.environmentIntensity = envIntensity ?? 1.25;

    this.bloomPass.strength = bloomStrength ?? 0.16;
    this.bloomPass.threshold = bloomThreshold ?? 1.38;
    this.bloomPass.radius = bloomRadius ?? 0.34;
    if (this.crispPass) {
      this.crispPass.uniforms.uVibrance.value = vibrance ?? 0.06;
    }
  }

  updateShadowFocus(focusPos, forwardDir) {
    const lead = 15;
    const tx = focusPos.x + (forwardDir ? forwardDir.x * lead : 0);
    const ty = focusPos.y;
    const tz = focusPos.z + (forwardDir ? forwardDir.z * lead : 0);

    const texelSize = (this.sunLight.shadow.camera.right * 2) / this.sunLight.shadow.mapSize.x;
    const sx = Math.round(tx / texelSize) * texelSize;
    const sy = Math.round(ty / texelSize) * texelSize;
    const sz = Math.round(tz / texelSize) * texelSize;

    this.sunLight.target.position.set(sx, sy, sz);
    this.sunLight.position.set(
      sx + this.sunDir.x * 76,
      sy + Math.max(28, this.sunDir.y * 76),
      sz + this.sunDir.z * 76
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
    if (this.crispPass) {
      this.crispPass.uniforms.uTexelSize.value.set(
        1 / Math.max(1, w * this.currentDpr),
        1 / Math.max(1, h * this.currentDpr)
      );
    }
  }

  updateAdaptiveScale(frameMs) {
    if (!this.adaptiveEnabled || frameMs <= 0 || frameMs > 250) return;
    this.emaFrameMs = this.emaFrameMs * 0.92 + frameMs * 0.08;
    if (this.emaFrameMs > 19.2) {
      this.slowFrameStreak++;
      this.fastFrameStreak = 0;
      if (this.slowFrameStreak > 50 && this.currentDpr > this.minDpr + 0.04) {
        this.currentDpr = Math.max(this.minDpr, +(this.currentDpr - 0.12).toFixed(2));
        this.slowFrameStreak = 0;
        this.resize(window.innerWidth, window.innerHeight);
      }
    } else if (this.emaFrameMs < 13.5) {
      this.fastFrameStreak++;
      this.slowFrameStreak = 0;
      if (this.fastFrameStreak > 110 && this.currentDpr < this.maxDpr - 0.04) {
        this.currentDpr = Math.min(this.maxDpr, +(this.currentDpr + 0.08).toFixed(2));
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
