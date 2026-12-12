import os
import sys
from playwright.sync_api import sync_playwright

OUT_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/cd08d380-a8ce-44a1-868c-b305559c026d"
URL = "http://127.0.0.1:8080/"

def wait_for_state(page, expected_state, timeout_ms=60000):
    page.wait_for_function(
        f"() => window.__GEMINI_RACER__ && window.__GEMINI_RACER__.appState === '{expected_state}'",
        timeout=timeout_ms,
    )

def snap(page, filename):
    # Render one clean frame, synchronize WebGL & compositor swap cleanly, then screenshot
    page.evaluate("""() => {
        const app = window.__GEMINI_RACER__;
        app.auditFreeze = true;
        app.renderAuditFrame();
        const gl = app.gameRenderer.renderer.getContext();
        const px = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }""")
    page.wait_for_timeout(120)
    out_path = os.path.join(OUT_DIR, filename)
    page.screenshot(path=out_path, timeout=45000, animations="disabled")
    print(f"  ✓ Saved {filename}")
    page.evaluate("() => { window.__GEMINI_RACER__.auditFreeze = false; }")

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
        page = context.new_page()

        def on_console(msg):
            if msg.type == "error":
                console_errors.append(msg.text)
            elif msg.type == "warning" and "webgl" in msg.text.lower():
                console_warns.append(msg.text)

        page.on("console", on_console)
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        print("1. Loading Gemini Racer showroom (Costiera d'Oro + Giulia QV)...")
        page.goto(URL, wait_until="domcontentloaded")
        wait_for_state(page, "showroom", timeout_ms=60000)
        page.add_style_tag(content="* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }")

        # Shot 1: Hero 3/4 Front Showroom shot of Alfa Romeo Giulia Quadrifoglio (Rosso Competizione)
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.showroomCam.setManualView(0.58, 1.32, 4.95, 0.72);
            app.activeTrack.update(0.016, 1.0, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, { x: 0, y: 0, z: 1 });
        }""")
        snap(page, "audit_01_showroom_giulia.png")

        # Shot 2: Close-up front wheel, Giallo Modena yellow caliper, Montecarlo Blue paint & HDRI reflections
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.paintIndices[0] = 1;
            app.playerRig.applyPaint(1);
            app._refreshShowroomUI();
            app.showroomCam.setManualView(1.18, 1.36, 3.35, 0.56);
        }""")
        snap(page, "audit_02_giulia_wheel_caliper.png")

        # Shot 3: Free Run on Costiera d'Oro overlooking ocean, limestone cliffs, Italian villas & multi-level branching trees
        print("2. Starting Free Run on Costiera d'Oro...")
        page.evaluate("() => { const app = window.__GEMINI_RACER__; app.paintIndices[0] = 0; app.startSession('freerun'); }")
        wait_for_state(page, "playing", timeout_ms=60000)

        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            const sp = app.activeTrack.spline;
            app.playerVehicle.placeOnTrack(sp, 390, 0.4);
            const smp = sp.sampleAtS(390);
            app.playerVehicle.vel.set(smp.tangent.x * 34, 0, smp.tangent.z * 34);
            app.playerVehicle.speed = 34;
            app.playerVehicle.gear = 3;
            app.playerVehicle.rpm = 5600;
            app._syncRigPose(app.playerVehicle, app.playerRig, 1.0);
            app._snapDrivingCamera();
            app._updateDrivingCamera(0.016);
            app.activeTrack.update(0.016, 2.5, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, smp.tangent);
            app._updateHUD('');
        }""")
        snap(page, "audit_03_coastal_scenery.png")

        # Shot 4: Active smoky mid-drift slide through the sweeping coastal curve with counter-steer, skid ribbons, smoke & live drift HUD
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            const sp = app.activeTrack.spline;
            app.playerVehicle.placeOnTrack(sp, 275, -2.0);
            const smp = sp.sampleAtS(275);
            app.playerVehicle.vel.set(smp.tangent.x * 31, 0, smp.tangent.z * 31);
            app.playerVehicle.speed = 31;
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
        snap(page, "audit_04_coastal_mid_drift.png")

        # Shot 5: Switch to Circuito Notturno (Wet-Tarmac Neon Night Street Circuit) showroom
        print("3. Switching to Circuito Notturno (Wet Neon Night)...")
        page.evaluate("() => window.__GEMINI_RACER__.switchTrack('night')")
        wait_for_state(page, "showroom", timeout_ms=60000)
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.showroomCam.setManualView(0.55, 1.32, 4.9, 0.72);
            app.activeTrack.update(0.016, 2.0, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, { x: 0, y: 0, z: 1 });
        }""")
        snap(page, "audit_05_night_showroom.png")

        # Shot 6: Start Race on Circuito Notturno (5-car grid, wet puddles, 3D interior-mapping skyscrapers!)
        print("4. Starting Race on Circuito Notturno (5-car grid)...")
        page.evaluate("() => window.__GEMINI_RACER__.startSession('race')")
        wait_for_state(page, "playing", timeout_ms=60000)
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.activeTrack.setStartLights(5, false);
            app._snapDrivingCamera();
            app._updateDrivingCamera(0.016);
            app.activeTrack.update(0.016, 3.0, app.playerVehicle.pos);
            app.gameRenderer.updateShadowFocus(app.playerVehicle.pos, { x: 0, y: 0, z: 1 });
            app._updateHUD('3');
        }""")
        snap(page, "audit_06_night_race_puddles.png")

        # Shot 7: iPhone 15 Pro Landscape viewport (852x393) verifying safe-area touch controls + Race HUD
        print("5. Capturing iPhone 15 Pro Landscape viewport (852x393)...")
        page.set_viewport_size({"width": 852, "height": 393})
        page.evaluate("""() => {
            const app = window.__GEMINI_RACER__;
            app.gameRenderer.resize(852, 393);
            app._updateHUD('');
        }""")
        snap(page, "audit_07_iphone_landscape.png")

        browser.close()

    print("\n--- AUDIT LOG SUMMARY ---")
    print(f"Console errors: {len(console_errors)}")
    for e in console_errors:
        print("  CONSOLE ERR:", e)
    print(f"WebGL warnings: {len(console_warns)}")
    for w in console_warns:
        print("  WEBGL WARN:", w)
    print(f"Page errors: {len(page_errors)}")
    for e in page_errors:
        print("  PAGE ERR:", e)

    if console_errors or page_errors:
        sys.exit(1)

if __name__ == "__main__":
    main()
