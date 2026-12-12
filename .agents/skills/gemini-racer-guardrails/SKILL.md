---
name: gemini-racer-guardrails
description: Project-specific architectural guardrails, iPhone Safari Landscape invariants, headless Blender bpy rules, and skill-routing guide for Gemini Racer. Always load alongside any graphics, Blender, physics, or audio skill when upgrading this repository.
---

# Gemini Racer — Project Guardrails & V3 Skill Router

This repository (`fzg6mycw2b-ux/Gemini-Racer`) is a **zero-bundler, vanilla ES-module Three.js WebGL2** mobile-first 3D racing showcase deployed directly on **GitHub Pages (`main` branch `/`)** and played primarily on **iPhone Safari in Landscape (`852×393` & `932×430`)**.

Whenever any imported skill suggests patterns that conflict with the invariants below, **these project guardrails win**.

---

## 1. Non-Negotiable Architecture Invariants

1. **Zero-Bundler Vanilla ES Modules (GitHub Pages Root):**
   - Never migrate to React, React Three Fiber (`@react-three/fiber`), Next.js, or a Vite/Webpack build step unless explicitly requested by the user.
   - All browser runtime imports must resolve cleanly via `index.html`'s `<script type="importmap">` (`three`, `three/addons/`, and any vendored ES module libraries under `vendor/`).
   - Keep strictly **two modes**: **Race** (5-car grid vs. AI) and **Free Run / Time Trial** (best-lap ghost + drift scoring). Do not add career bloat or gimmick modes.

2. **iPhone Safari WebGL2 & VRAM Safety:**
   - **NEVER combine `samples > 0` (MSAA) with a `DepthTexture`** on a `WebGLRenderTarget` — iOS Safari Metal rejects or stalls multisampled FBOs with depth textures. Keep `samples: 0` on FBOs and use single-pass post anti-aliasing (FXAA / SMAA via `pmndrs/postprocessing` or `CrispFinishShader`).
   - **Always guard `HalfFloatType` FBOs** with `EXT_color_buffer_float || EXT_color_buffer_half_float` and clamp HDR radiance before bloom to prevent fp16 `Infinity`/NaN black-box artifacts on glossy car paint.
   - **Never block mobile boot on `renderer.compileAsync()`** (can stall 5–20s or hang on iOS WebKit).
   - **Never leave `KHR_materials_transmission > 0`** on non-glass car sub-materials (triggers a hidden second full-scene render pass every frame).
   - **VRAM & Draw-Call Budget:** Keep active scene draw calls `< 120`, active GPU texture VRAM well under `150 MB` on mobile (hero `diff`/`nor` at `1024px`, `arm` & secondary maps at `512px`, 1K HDRIs for PMREM), and explicitly dispose previous track textures/geometries/PMREMs on track switch (`disposeTrackCaches()`).

3. **iPhone 19.5:9 Landscape Ergonomics:**
   - Use `100dvh`, `viewport-fit=cover`, and `env(safe-area-inset-*)` on all edges so no button, steering pad, pedal, or telemetry pill ever overlaps the Dynamic Island or Home Indicator.
   - Keep `> 75%` of the widescreen road and the Giulia QV's rear diffuser/license plate unobstructed above bottom telemetry.
   - Maintain progressive micro-tap steering (`100 ms` tap @ `120 km/h` shifts lateral position `< 0.6 m`) and keep all key tuning constants exposed in `PHYSICS_TUNING` (`src/physics.js`).
   - Run `node tools/test-physics.mjs` after every handling/physics change.

4. **Headless Blender (`bpy`) Rules (Zero MCP):**
   - Run Blender strictly headless (`blender --background --python tools/<script>.py`) inside this Linux VM; **never emit Blender-MCP tool calls**.
   - **Never hand-code complex organic hero landmarks** (churches, villas, trees, statues) from scratch via raw `bpy` vertex coordinates — source real CC0/CC-BY models (Poly Haven / Sketchfab) or AI-generated `.glb`s (Tripo3D) first, then use headless Blender for **Cycles lightmap/AO baking, UV unwrapping, decimation, LOD generation, and glTF 2.0 export**.
   - Always render quick preview PNGs out of Blender and visually inspect them before exporting into `assets/`.

5. **Repo Hygiene & Mandatory Visual Self-Audit:**
   - Never commit raw uncompressed car `.glb` files (>20 MB) or heavy upstream demo assets into `main`; optimize everything with `gltf-transform` (Meshopt + WebP) first.
   - Before every push to `main`, run the headless Playwright visual audit (`tools/visual-audit.py`) across desktop `1280×720` and iPhone Landscape (`852×393` / `932×430`), verify **0 console errors & 0 page errors**, and visually inspect every refreshed screenshot.

---

## 2. Installed Skill Router (Zero Overlap)

| Task | Load This Skill | Notes |
| :--- | :--- | :--- |
| Overall AAA visual polish & scorecard audits | `threejs-aaa-graphics-builder` | Use alongside `gemini-racer-guardrails` |
| Tire smoke, exhaust pops, rain spray, sparks | `threejs-aaa-vfx-builder` | Keep depth-tested mobile overdraw budgets |
| Sun/sky/Cycles lightmap GI & reflections | `threejs-lighting-and-gi` | Unify sun dir across sky, shadow, and lightmaps |
| Amalfi sky dome & coastal aerial perspective | `threejs-atmosphere-aerial-perspective` | Adapt to lightweight GLSL (no giant LUT binaries) |
| Amalfi limestone cliffs & hillside terrain | `threejs-terrain-and-landscapes` | Pair with our O(1) `findClosestFast` corridor |
| Tyrrhenian Sea water optics & shoreline foam | `threejs-water-optics` | Keep fragment samples lean for iPhone 60 FPS |
| Night wet-tarmac puddles & reflections | `threejs-precipitation-surfaces` | Pair with baked night streetlamp lightmap |
| Headless Blender `bpy` baking, LODs & glTF | `blender-web-pipeline` | Always run via `blender --background --python` |
| AI 3D hero landmark generation (Tripo3D) | `threejs-3d-generator` | Always pass output through Meshopt + WebP |
| AI audio / music generation (ElevenLabs) | `threejs-audio-generator` | Trim seamless loops; ensure iOS gesture unlock |
| \$0 layered SFX synthesis + CC0 field recordings | `sound-effects` | Python/NumPy + FFmpeg + audition page |
| Fixed-timestep, CCD, solver & Jolt WASM tuning | `physics-tuning` | Preserve decoupled touch-drift layer on top |
| WebGL2 profiling, FBO/bloom/memory debugging | `threejs-debug-profiler` | Use whenever FPS drops or visual glitches appear |
