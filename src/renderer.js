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

// Lightweight FXAA 3.11 edge anti-aliasing + FidelityFX-style Contrast-Adaptive Sharpening (CAS).
// Runs in a single zero-VRAM post-pass so iPhone Safari Metal never needs unstable MSAA+DepthTexture FBOs!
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

    float lumaOf(vec3 rgb) {
      return dot(rgb, vec3(0.299, 0.587, 0.114));
    }

    void main() {
      vec4 center = texture2D(tDiffuse, vUv);
      vec3 c = center.rgb;

      vec3 nw = texture2D(tDiffuse, vUv + vec2(-uTexelSize.x,  uTexelSize.y)).rgb;
      vec3 ne = texture2D(tDiffuse, vUv + vec2( uTexelSize.x,  uTexelSize.y)).rgb;
      vec3 sw = texture2D(tDiffuse, vUv + vec2(-uTexelSize.x, -uTexelSize.y)).rgb;
      vec3 se = texture2D(tDiffuse, vUv + vec2( uTexelSize.x, -uTexelSize.y)).rgb;

      float lM  = lumaOf(c);
      float lNW = lumaOf(nw);
      float lNE = lumaOf(ne);
      float lSW = lumaOf(sw);
      float lSE = lumaOf(se);

      float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
      float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      float lRange = lMax - lMin;

      // Fast FXAA edge smoothing on jagged high-contrast silhouettes (car body, wheel spokes, guardrails)
      if (lRange > max(0.055, lMax * 0.125)) {
        vec2 dir = vec2(
          -((lNW + lNE) - (lSW + lSE)),
           ((lNW + lSW) - (lNE + lSE))
        );
        float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
        float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
        dir = clamp(dir * rcpDirMin, vec2(-5.5), vec2(5.5)) * uTexelSize;

        vec3 rgbA = 0.5 * (
          texture2D(tDiffuse, vUv + dir * (1.0 / 3.0 - 0.5)).rgb +
          texture2D(tDiffuse, vUv + dir * (2.0 / 3.0 - 0.5)).rgb
        );
        vec3 rgbB = rgbA * 0.5 + 0.25 * (
          texture2D(tDiffuse, vUv + dir * -0.5).rgb +
          texture2D(tDiffuse, vUv + dir *  0.5).rgb
        );
        float lB = lumaOf(rgbB);
        c = (lB < lMin || lB > lMax) ? rgbA : rgbB;
      }

      // Contrast-Adaptive Sharpening on interior detail (attenuated on silhouette edges so FXAA stays silky)
      if (uSharpness > 0.001) {
        vec3 mn = min(c, min(min(nw, ne), min(sw, se)));
        vec3 mx = max(c, max(max(nw, ne), max(sw, se)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0001)), 0.0, 1.0));
        vec3 blur = (nw + ne + sw + se) * 0.25;
        float edgeAtten = 1.0 - smoothstep(0.14, 0.34, lRange) * 0.65;
        vec3 sharpened = c + (c - blur) * (amp * uSharpness * 1.95 * edgeAtten);
        c = clamp(sharpened, mn * 0.94, mx * 1.05 + 0.02);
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
    // Note: WebGL2 forbids combining multisampled FBOs (samples > 0) with a DepthTexture on iOS Safari Metal;
    // crisp edge AA is handled by single-pass FXAA + CAS in CrispFinishShader with zero extra framebuffer VRAM!
    if (tier === 'high') {
      return {
        maxDpr: Math.min(nativeDpr, this.isMobile ? 1.85 : 2.0),
        minDpr: Math.min(nativeDpr, this.isMobile ? 1.45 : 1.65),
        shadowSize: this.isMobile ? 1536 : 2048,
        sharpness: 0.25,
        adaptive: false,
      };
    }
    if (tier === 'performance') {
      return {
        maxDpr: Math.min(nativeDpr, this.isMobile ? 1.25 : 1.45),
        minDpr: Math.min(nativeDpr, 1.0),
        shadowSize: 1024,
        sharpness: 0.18,
        adaptive: true,
      };
    }
    // 'auto' — Crisp Retina iPhone 60 FPS sweet spot with low FBO VRAM footprint
    return {
      maxDpr: Math.min(nativeDpr, this.isMobile ? 1.55 : 1.85),
      minDpr: Math.min(nativeDpr, this.isMobile ? 1.2 : 1.3),
      shadowSize: this.isSoftwareGL || this.isMobile ? 1024 : 2048,
      sharpness: 0.23,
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
    const rtW = Math.max(1, Math.floor(w * this.currentDpr));
    const rtH = Math.max(1, Math.floor(h * this.currentDpr));
    const gl = this.renderer.getContext();
    const supportsHalfFloatRT = !!(
      gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    );
    this.renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: supportsHalfFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: 0,
      depthTexture: new THREE.DepthTexture(rtW, rtH, THREE.UnsignedIntType),
    });

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.clampPass = new ShaderPass(RadianceClampShader);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(Math.floor(w * 0.5), Math.floor(h * 0.5)), 0.16, 0.34, 1.38);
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
    this.bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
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
    // Yield one frame so the loading bar paints smoothly before initial shader compile;
    // skip blocking compileAsync on iOS/mobile WebKit where compileAsync can stall for 5-20s or hang!
    await new Promise((r) => requestAnimationFrame(r));
    if (this.isMobile) return;
    if (typeof this.renderer.compileAsync === 'function') {
      try {
        await Promise.race([
          this.renderer.compileAsync(this.scene, this.camera),
          new Promise((r) => setTimeout(r, 1200)),
        ]);
      } catch {
        // Fallback safely to lazy first-frame compilation
      }
    }
  }

  render() {
    this.composer.render();
  }
}
