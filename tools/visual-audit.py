import os
import sys
from playwright.sync_api import sync_playwright

OUT_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/cd08d380-a8ce-44a1-868c-b305559c026d"
URL = "http://127.0.0.1:8080/"

def log(msg):
    print(msg, flush=True)

def wait_for_state(page, expected_state, timeout_ms=90000):
    page.wait_for_function(
        f"() => window.__GEMINI_RACER__ && window.__GEMINI_RACER__.appState === '{expected_state}'",
        timeout=timeout_ms,
    )

def snap(page, filename):
    import time
    t0 = time.time()
    log(f"  -> snap({filename}): rendering frame...")
    info = page.evaluate("""() => {
        const app = window.__GEMINI_RACER__;
        app.auditFreeze = true;
        const r = app.gameRenderer.renderer;
        r.info.reset();
        const tA = performance.now();
        app.renderAuditFrame();
        const tB = performance.now();
        const gl = r.getContext();
        const px = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const tC = performance.now();
        return { calls: r.info.render.calls, tris: r.info.render.triangles, renderMs: Math.round(tB - tA), readMs: Math.round(tC - tB) };
    }""")
    t1 = time.time()
    log(f"  -> rendered {filename}: {info} (wall={t1-t0:.1f}s), taking screenshot...")
    page.wait_for_timeout(80)
    out_path = os.path.join(OUT_DIR, filename)
    page.screenshot(path=out_path, timeout=45000, animations="disabled")
    t2 = time.time()
    log(f"  ✓ Saved {filename} (snap={t2-t1:.1f}s)")

def main():
    console_errors = []
    console_warns = []
    page_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path="/usr/bin/google-chrome",
            args=[
                "--enable-webgl",
                "--ignore-gpu-blocklist",
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--no-sandbox",
                "--disable-dev-shm-usage",
            ],
        )

        context = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        context.add_init_script("window.__AUDIT_FREEZE__ = true;")
        page = context.new_page()

        def on_console(msg):
            if msg.type == "error":
                console_errors.append(msg.text)
                log(f"  [CONSOLE ERR] {msg.text}")
            elif msg.type == "warning" and "webgl" in msg.text.lower():
                console_warns.append(msg.text)
                log(f"  [WEBGL WARN] {msg.text}")

        page.on("console", on_console)
        page.on("pageerror", lambda err: (page_errors.append(str(err)), log(f"  [PAGE ERR] {err}")))

        log("1. Loading V2 Gemini Racer showroom (Sunlit Amalfi Costiera d'Oro + Giulia QV)...")
        page.goto(URL, wait_until="domcontentloaded")
        wait_for_state(page, "showroom", timeout_ms=90000)
        page.add_style_tag(content="* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }")

        # Verify audio unlock & state transitions on click
        page.evaluate("() => document.getElementById('btn-audio-status').click()")
        page.wait_for_timeout(120)
        audio_info = page.evaluate("""() => {
            const a = window.__GEMINI_RACER__.audio;
            return { unlocked: a.unlocked, mode: a.musicMode, musicEnabled: a.musicEnabled, sfxEnabled: a.sfxEnabled };
        }""")
        log(f"  Audio state after tap: {audio_info}")

        # Shot 1: Hero 3/4 Front Showroom shot of Giulia QV (Rosso Competizione, sunlit Amalfi azure sky & turquoise sea)
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.showroomCam.setManualView(0.56, 1.32, 5.45, 0.56);
            app.activeTrack.update(0.016, 1.0, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, { x: 0, y: 0, z: 1 });
        }""")
        snap(page, "v2_audit_01_showroom_giulia.png")

        # Shot 2: Close-up Montecarlo Blue fender clearcoat, alloy wheel spokes & Giallo Modena yellow caliper
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.paintIndices[0] = 1;
            app.playerRig.applyPaint(1);
            app._refreshShowroomUI();
            app.showroomCam.setManualView(1.18, 1.35, 3.45, 0.54);
        }""")
        snap(page, "v2_audit_02_giulia_wheel_caliper.png")

        # Shot 3: iPhone 16 Pro Max Landscape (932x430) Showroom Framing Check
        log("2. Capturing iPhone 16 Pro Max Landscape (932x430) Showroom...")
        page.set_viewport_size({"width": 932, "height": 430})
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.paintIndices[0] = 0;
            app.playerRig.applyPaint(0);
            app._refreshShowroomUI();
            app.gameRenderer.resize(932, 430);
            app.showroomCam.setManualView(0.62, 1.32, 5.85, 0.54);
        }""")
        snap(page, "v2_audit_03_iphone16pm_showroom.png")

        # Restore 1280x720 for crisp desktop/wide Amalfi driving audit
        page.set_viewport_size({"width": 1280, "height": 720})
        page.evaluate("() => window.__GEMINI_RACER__.gameRenderer.resize(1280, 720)")

        # Shot 4: Free Run on Costiera d'Oro overlooking lush green hillsides, limestone cliffs, villas, continuous guardrails & sea
        log("3. Starting Free Run on Costiera d'Oro...")
        page.evaluate("() => window.__GEMINI_RACER__.startSession('freerun')")
        wait_for_state(page, "playing", timeout_ms=90000)

        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            const sp = app.activeTrack.spline;
            app.playerVehicle.placeOnTrack(sp, 390, 0.3);
            const smp = sp.sampleAtS(390);
            app.playerVehicle.vel.set(smp.tangent.x * 36, 0, smp.tangent.z * 36);
            app.playerVehicle.speed = 36;
            app.playerVehicle.gear = 3;
            app.playerVehicle.rpm = 5600;
            app._syncRigPose(app.playerVehicle, app.playerRig, 1.0);
            app._snapDrivingCamera();
            app._updateDrivingCamera(0.016);
            app.activeTrack.update(0.016, 2.5, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, smp.tangent);
            app._updateHUD('');
        }""")
        snap(page, "v2_audit_04_coastal_driving.png")

        # Shot 5: iPhone 15 Pro Landscape (852x393) — Amalfi Coastal Driving (HUD, thumb-arc controls & unobstructed Giulia)
        log("4. Capturing iPhone 15 Pro Landscape (852x393) Amalfi Driving & Pause Settings...")
        page.set_viewport_size({"width": 852, "height": 393})
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.gameRenderer.resize(852, 393);
            app._updateHUD('');
        }""")
        snap(page, "v2_audit_05_iphone15pro_coastal.png")

        # Shot 6: iPhone 15 Pro Landscape (852x393) — Pause / Settings Drawer (Steering Sensitivity, Quality, Music/SFX)
        page.evaluate("() => window.__GEMINI_RACER__.togglePause(true)")
        page.wait_for_timeout(120)
        snap(page, "v2_audit_06_iphone15pro_settings.png")
        page.evaluate("() => window.__GEMINI_RACER__.togglePause(false)")

        # Shot 7: Amalfi Mid-Drift (1280x720) — counter-steer, skid marks, smoke & lush green hillside
        page.set_viewport_size({"width": 1280, "height": 720})
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.gameRenderer.resize(1280, 720);
            const sp = app.activeTrack.spline;
            app.playerVehicle.placeOnTrack(sp, 275, -1.8);
            const smp = sp.sampleAtS(275);
            app.playerVehicle.vel.set(smp.tangent.x * 32, 0, smp.tangent.z * 32);
            app.playerVehicle.speed = 32;
            app.session.drift.reset();
            for (let i = 0; i < 110; i++) {
                app.playerVehicle.capturePrevState();
                app.playerVehicle.step(1/120, { steer: -1, throttle: 1, brake: 0, handbrake: i < 18 ? 1 : 0 }, app.activeTrack);
                app.session.drift.update(1/120, app.playerVehicle);
                if (i % 2 === 0) {
                    app._syncRigPose(app.playerVehicle, app.playerRig, 1.0);
                    app.playerRig.root.updateMatrixWorld(true);
                    const pr = { x: Math.cos(app.playerVehicle.heading), z: -Math.sin(app.playerVehicle.heading) };
                    app.vfx.emitSkidAndSmoke('player', app.playerRig.getWheelWorldPositions(), pr, app.playerVehicle.rearSlipIntensity, app.playerVehicle.frontSlipIntensity, app.playerVehicle.speed, 2/120);
                    app.vfx.update(2/120);
                }
            }
            app._syncRigPose(app.playerVehicle, app.playerRig, 1.0);
            app._snapDrivingCamera();
            app._updateDrivingCamera(0.016);
            app.activeTrack.update(0.016, 4.0, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, { x: Math.sin(app.playerVehicle.heading), y: 0, z: Math.cos(app.playerVehicle.heading) });
            app._updateHUD('');
        }""")
        snap(page, "v2_audit_07_coastal_drift.png")

        # Shot 8: Circuito Notturno Race (1280x720) — 5-car grid, refined windows, sleek LED strips, wet puddles
        log("5. Switching to Circuito Notturno & starting 5-car Race...")
        page.evaluate("() => window.__GEMINI_RACER__.switchTrack('night')")
        wait_for_state(page, "showroom", timeout_ms=90000)
        page.evaluate("() => window.__GEMINI_RACER__.startSession('race')")
        wait_for_state(page, "playing", timeout_ms=90000)
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.activeTrack.setStartLights(5, false);
            app._snapDrivingCamera();
            app._updateDrivingCamera(0.016);
            app.activeTrack.update(0.016, 3.0, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, { x: 0, y: 0, z: 1 });
            app._updateHUD('3');
        }""")
        snap(page, "v2_audit_08_night_race.png")

        # Shot 9: iPhone 15 Pro Landscape (852x393) — Night Race HUD & safe-area controls
        log("6. Capturing iPhone 15 Pro Landscape (852x393) Night Race...")
        page.set_viewport_size({"width": 852, "height": 393})
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.gameRenderer.resize(852, 393);
            app._updateHUD('');
        }""")
        snap(page, "v2_audit_09_iphone15pro_night.png")

        browser.close()

    log("\n--- V2 AUDIT LOG SUMMARY ---")
    log(f"Console errors: {len(console_errors)}")
    for e in console_errors:
        log(f"  CONSOLE ERR: {e}")
    log(f"WebGL warnings: {len(console_warns)}")
    for w in console_warns:
        log(f"  WEBGL WARN: {w}")
    log(f"Page errors: {len(page_errors)}")
    for e in page_errors:
        log(f"  PAGE ERR: {e}")

    if console_errors or page_errors:
        sys.exit(1)

if __name__ == "__main__":
    main()
