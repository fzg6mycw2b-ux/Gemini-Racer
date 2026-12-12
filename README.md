# Gemini Racer

A flagship, mobile-first 3D WebGL2 racing showcase engineered for **iPhone Safari** and direct **GitHub Pages** deployment—featuring the **Alfa Romeo Giulia Quadrifoglio** alongside 6 rival supercars and sports saloons across two photorealistic circuits.

## Core Pillars

### 1. Photorealistic Environments (Zero Blocky Scenery)
- **Costiera d'Oro (Amalfi Golden-Hour Coastal Circuit):** Unclipped Poly Haven CC0 sunset HDRI (`venice_sunset_2k.hdr`), seamless atmospheric aerial-perspective horizon haze, tri-planar anti-tiled Mediterranean limestone cliffs, animated Gerstner ocean with Fresnel sky reflections & solar glitter path, terraced Italian hillside villas with pitched terracotta roofs & shuttered windows, photoscanned limestone boulders & coastal sea stacks, and true multi-level branching **umbrella pines, Italian cypresses, and coastal olive trees** with smoothed ellipsoidal crown normals, backlit subsurface translucency, and GPU wind sway.
- **Circuito Notturno (Wet-Tarmac Neon Night Street Circuit):** Unclipped night urban HDRI (`shanghai_bund_2k.hdr`), stepped multi-tier skyscrapers with rooftop parapets/HVACs/beacons, **3D tangent-space raycasted interior-mapping parallax windows**, deep obsidian rain-soaked asphalt with procedural mirror puddles, a baked top-down neon/streetlamp reflection lightmap paired with a rolling 5-`PointLight` dynamic pool + player `SpotLight` headlights, and photoscanned concrete Jersey barriers with glowing LED strips.

### 2. Studio-Grade 7-Car Roster (Lazy-Loaded Meshopt LOD0/LOD1)
Led by the **Alfa Romeo Giulia Quadrifoglio** (2.9L Twin-Turbo V6, 510 hp, RWD, 8-speed ZF, carbon trim, Giallo Modena yellow brake calipers, 5 authentic Alfa factory paints: *Rosso Competizione*, *Montecarlo Blue*, *Verde Montreal*, *Trofeo White*, *Vulcano Black*), plus:
- **Porsche 911 GT3 RS (991.2)** — 4.0L NA Flat-6 (9,000 RPM), 520 hp, RR
- **Lamborghini Huracán LP610-4** — 5.2L NA V10, 610 hp, Mid-Engine AWD
- **Cadillac CT5-V Blackwing** — 6.2L Supercharged V8, 668 hp, RWD
- **Nissan GT-R (R35)** — 3.8L Twin-Turbo V6, 565 hp, ATTESA AWD
- **Ford Mustang GT (S550)** — 5.0L NA Coyote V8, 460 hp, RWD
- **McLaren P1** — 3.8L Twin-Turbo V8 Hybrid, 903 hp, Mid-Engine RWD

Every vehicle features `MeshPhysicalMaterial` clearcoat paintwork, millimeter-accurate normalized dimensions, independent 4-wheel spin + front steering pivots with stationary steering-knuckle brake calipers, working emissive lighting, and grounded contact shadows.

### 3. 120 Hz Sim-Cade + Dedicated Touch-Arrow Drift Physics & Procedural Web Audio
- **Two Focused Modes:** **Race** (5-car staggered grid start vs. 4 smart racing-line AI rivals) and **Free Run / Time Trial** (`localStorage` Best-Lap Fresnel Hologram Ghost + live drift scoring & flick-chain multipliers).
- **Decoupled Arcade-Sim Drift State Machine** (`src/physics.js` with exposed `PHYSICS_TUNING` constants): Hold a steering arrow and tap **DRIFT (Handbrake)** to enter a controlled, smoky 25°–45° slide with asymptotic anti-spin protection, momentum preservation, visual front-wheel counter-steering, persistent skid ribbons, and depth-tested half-resolution tire smoke. Slide your left thumb directly across the steering pad to **flick-chain** S-curves seamlessly!
- **Procedural Web Audio:** Distinct synthesized cylinder voices (90° TT V6, Flat-6, V10, Supercharged V8, NA V8, Hybrid TT V8), turbo spool/BOV flutter, supercharger whine, exhaust overrun pops, tire screech, kerb rumble, off-road gravel, impacts, and Doppler-shifted AI engines.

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
