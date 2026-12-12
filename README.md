# Gemini Racer

A flagship, mobile-first 3D WebGL2 racing showcase engineered for **iPhone Safari** and direct **GitHub Pages** deployment—featuring the **Alfa Romeo Giulia Quadrifoglio** alongside 6 rival supercars and sports saloons across two photorealistic circuits.

## Core Pillars

### 1. Photorealistic Environments (Zero Blocky Scenery)
- **Costiera d'Oro (Sunlit Amalfi Coastal Circuit):** Unclipped Poly Haven CC0 sunlit sky HDRI (`kloofendal_48d_partly_cloudy_puresky`), vivid azure-to-gold aerial-perspective horizon mist, dual-zone high-density coastal terrain blending lush emerald/olive Mediterranean hills with pale tri-planar `marble_cliff_01` limestone cliffs, continuous spline-extruded beveled W-beam guardrails and capped limestone sea-walls, sparkling sapphire-to-turquoise Tyrrhenian ocean with moored white yachts, pastel Positano hillside villas, and dense multi-level branching **umbrella pines, Italian cypresses, coastal olive trees, and Positano bougainvillea shrubs** with smoothed ellipsoidal crown normals, chlorophyll subsurface translucency, and GPU wind sway.
- **Circuito Notturno (Wet-Tarmac Neon Night Street Circuit):** Unclipped night urban HDRI (`shanghai_bund_2k.hdr`), stepped multi-tier skyscrapers with rooftop parapets/HVACs/beacons, refined **3D tangent-space raycasted interior-mapping parallax windows**, deep obsidian rain-soaked asphalt with procedural mirror puddles, a baked top-down neon/streetlamp reflection lightmap paired with a rolling 5-`PointLight` dynamic pool + player `SpotLight` headlights, and photoscanned concrete Jersey barriers with sleek cyan LED accent strips.

### 2. Studio-Grade 7-Car Roster & Retina-Sharp Rendering
Led by the **Alfa Romeo Giulia Quadrifoglio** (129K-tri studio LOD0 with 2K textures, 2.9L Twin-Turbo V6, 510 hp, RWD, 8-speed ZF, carbon trim, Giallo Modena yellow brake calipers, 5 authentic Alfa factory paints), plus **Porsche 911 GT3 RS (991.2)**, **Lamborghini Huracán LP610-4**, **Cadillac CT5-V Blackwing**, **Nissan GT-R (R35)**, **Ford Mustang GT (S550)**, and **McLaren P1**—rendered through a half-float 4× MSAA pipeline with NaN-safe selective bloom, ACES Filmic tone mapping, and Contrast-Adaptive Sharpening (`Auto` / `High` / `Performance` quality selector).

### 3. Progressive iPhone Touch Steering, Drift Physics & Motorsport Soundtrack
- **Two Focused Modes:** **Race** (5-car staggered grid start vs. 4 racing-line AI rivals) and **Free Run / Time Trial** (`localStorage` Best-Lap Fresnel Hologram Ghost + live drift scoring & flick-chain multipliers).
- **V2 Progressive Micro-Tap Touch Steering & Dedicated Drift FSM** (`src/physics.js`): Two-stage non-linear S-curve tap ramp keeps `<145 ms` micro-taps surgical (`~0.25 m` lane trim at 120 km/h with zero darting), paired with a steep speed-sensitive steering envelope, strong yaw damping, persisted `Low / Normal / Sharp` sensitivity setting, and fluid 5-state decoupled drift + S-curve flick-chaining.
- **Dual-Theme Motorsport Soundtrack & Web Audio Engine Suite:** *Riviera Lounge* (96 BPM showroom theme) crossfading into *Apex Pulse* (126 BPM driving synthwave groove with dynamic engine ducking), bulletproof iOS Safari audio unlock, independent Music & Engine/SFX toggles, plus 6 distinct synthesized cylinder voices, turbo/BOV/supercharger, overrun pops, tire screech, and Doppler AI cars.

## Running Locally & Deploying to GitHub Pages

No runtime bundler is required—all Three.js r187 modules and decoders are vendored in `vendor/`, and all assets are pre-compressed in `assets/`:

```bash
python3 -m http.server 8080 --bind 127.0.0.1
# Open http://127.0.0.1:8080/
```

To deploy on **GitHub Pages**, enable Pages from the `main` branch (`/ (root)`).

## Controls
- **iPhone / Touch:** Slide-crossover `[ ◀ | ▶ ]` steering pad (left thumb), **GAS**, **BRAKE/REV**, and **DRIFT (E-Brake)** (right thumb); top strip for **CAM**, **RESET**, and **PAUSE**; drag/pinch in the showroom to orbit and zoom.
- **Desktop Keyboard:** `W`/`A`/`S`/`D` or Arrow keys, `Space`/`Shift` for Handbrake Drift, `C` Camera, `R` Reset to Track, `Esc` Pause.

See [CREDITS.md](./CREDITS.md) for full CC0 / CC-BY asset attributions.
