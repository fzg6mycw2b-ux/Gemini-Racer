import * as THREE from 'three';

/**
 * Live 3D Showroom Cinematic Camera Director with seamless Touch-Drag Orbit & Pinch-Zoom handoff.
 * Cycles between 4 automotive showcase shots around the hero car on the live track starting grid,
 * hands off immediately on touch/pointer drag or wheel/pinch zoom, and glides back after idle.
 */
export class ShowroomCamera {
  constructor(camera, domElement) {
    this.camera = camera;
    this.dom = domElement;
    this.enabled = false;

    this.target = new THREE.Vector3();
    this.carForward = new THREE.Vector3(0, 0, 1);
    this.carRight = new THREE.Vector3(1, 0, 0);

    // Spherical orbit coordinates around target (in car-aligned local frame)
    this.azimuth = 0.62;
    this.polar = 1.32;
    this.distance = 5.4;
    this.targetAz = 0.62;
    this.targetPol = 1.32;
    this.targetDist = 5.4;
    this.lookOffset = new THREE.Vector3(0, 0.72, 0.25);

    // Director state
    this.shotIndex = 0;
    this.shotTimer = 0;
    this.shotDuration = 6.5;
    this.manualIdleTimer = 99;
    this.isManual = false;

    // Multi-touch orbit + pinch tracking
    this.activePointers = new Map();
    this.prevPinchDist = 0;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onWheel = this._onWheel.bind(this);

    domElement.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    domElement.addEventListener('wheel', this._onWheel, { passive: true });
  }

  setAnchor(carPos, carYaw) {
    this.target.copy(carPos);
    this.carForward.set(Math.sin(carYaw), 0, Math.cos(carYaw)).normalize();
    this.carRight.set(Math.cos(carYaw), 0, -Math.sin(carYaw)).normalize();
  }

  setEnabled(flag) {
    this.enabled = flag;
    if (flag) {
      this.shotIndex = 0;
      this.shotTimer = 0;
      this.isManual = false;
      this.manualIdleTimer = 99;
    }
  }

  setManualView(az, pol, dist, lookY = 0.75) {
    this.isManual = true;
    this.manualIdleTimer = 0;
    this.azimuth = this.targetAz = az;
    this.polar = this.targetPol = pol;
    this.distance = this.targetDist = dist;
    this.lookOffset.set(0, lookY, 0.15);
    this._applyCamera(1.0);
  }

  _onPointerDown(e) {
    if (!this.enabled) return;
    // Ignore drags starting on UI controls
    if (e.target !== this.dom) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.isManual = true;
    this.manualIdleTimer = 0;
    if (this.activePointers.size === 2) {
      const pts = [...this.activePointers.values()];
      this.prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  }

  _onPointerMove(e) {
    if (!this.enabled || !this.activePointers.has(e.pointerId)) return;
    const prev = this.activePointers.get(e.pointerId);
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.manualIdleTimer = 0;

    if (this.activePointers.size === 1) {
      this.targetAz -= dx * 0.0068;
      this.targetPol = THREE.MathUtils.clamp(this.targetPol - dy * 0.0052, 0.42, 1.48);
    } else if (this.activePointers.size === 2) {
      const pts = [...this.activePointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (this.prevPinchDist > 0) {
        const delta = (this.prevPinchDist - d) * 0.014;
        this.targetDist = THREE.MathUtils.clamp(this.targetDist + delta, 2.9, 10.5);
      }
      this.prevPinchDist = d;
    }
  }

  _onPointerUp(e) {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) this.prevPinchDist = 0;
  }

  _onWheel(e) {
    if (!this.enabled || e.target !== this.dom) return;
    this.isManual = true;
    this.manualIdleTimer = 0;
    this.targetDist = THREE.MathUtils.clamp(this.targetDist + e.deltaY * 0.004, 2.9, 10.5);
  }

  update(dt) {
    if (!this.enabled) return;

    if (this.isManual) {
      if (this.activePointers.size === 0) {
        this.manualIdleTimer += dt;
        if (this.manualIdleTimer > 6.5) {
          this.isManual = false;
          this.shotTimer = 0;
        }
      }
      this.lookOffset.lerp(new THREE.Vector3(0, 0.78, 0.15), Math.min(1, 5 * dt));
      this._applyCamera(Math.min(1, 9 * dt));
      return;
    }

    // Autonomous 4-shot cinematic director
    this.shotTimer += dt;
    if (this.shotTimer >= this.shotDuration) {
      this.shotTimer = 0;
      this.shotIndex = (this.shotIndex + 1) % 4;
    }
    const t = this.shotTimer / this.shotDuration;
    const ease = t * t * (3 - 2 * t);

    let desiredAz, desiredPol, desiredDist, desiredLook;
    const isWide = this.camera.aspect > 1.75;
    const wideDistBoost = isWide ? 0.65 : 0.0;
    if (this.shotIndex === 0) {
      // Shot 1: Hero 3/4 front low nose & grille reflection sweep (centered cleanly above bottom rail!)
      desiredAz = THREE.MathUtils.lerp(0.46, 0.90, ease);
      desiredPol = THREE.MathUtils.lerp(1.36, 1.26, ease);
      desiredDist = THREE.MathUtils.lerp(5.55, 5.15, ease) + wideDistBoost;
      desiredLook = new THREE.Vector3(0.0, 0.56, 0.32);
    } else if (this.shotIndex === 1) {
      // Shot 2: Front wheel & Giallo Modena yellow brake caliper macro dolly
      desiredAz = THREE.MathUtils.lerp(1.22, 1.56, ease);
      desiredPol = 1.42;
      desiredDist = THREE.MathUtils.lerp(3.25, 3.55, ease) + wideDistBoost * 0.4;
      desiredLook = new THREE.Vector3(0.42, 0.46, 1.15);
    } else if (this.shotIndex === 2) {
      // Shot 3: Rear-quarter sculpted flank & dual-exhaust reflection orbit
      desiredAz = THREE.MathUtils.lerp(2.25, 2.85, ease);
      desiredPol = THREE.MathUtils.lerp(1.24, 1.34, ease);
      desiredDist = THREE.MathUtils.lerp(5.5, 5.15, ease) + wideDistBoost;
      desiredLook = new THREE.Vector3(0, 0.58, -0.25);
    } else {
      // Shot 4: Dramatic coastal / skyline crane pull-back over the live grid
      desiredAz = THREE.MathUtils.lerp(-0.55, 0.35, ease);
      desiredPol = THREE.MathUtils.lerp(0.92, 1.18, ease);
      desiredDist = THREE.MathUtils.lerp(7.9, 5.9, ease) + wideDistBoost;
      desiredLook = new THREE.Vector3(0, 0.72, 0.1);
    }

    const blend = this.shotTimer < 0.12 ? 0.15 : Math.min(1, 3.2 * dt);
    this.targetAz = desiredAz;
    this.targetPol = desiredPol;
    this.targetDist = desiredDist;
    this.lookOffset.lerp(desiredLook, blend);
    this._applyCamera(blend);
  }

  _applyCamera(alpha) {
    this.azimuth += (this.targetAz - this.azimuth) * alpha;
    this.polar += (this.targetPol - this.polar) * alpha;
    this.distance += (this.targetDist - this.distance) * alpha;

    const sinP = Math.sin(this.polar);
    const lx = Math.sin(this.azimuth) * sinP * this.distance;
    const ly = Math.cos(this.polar) * this.distance;
    const lz = Math.cos(this.azimuth) * sinP * this.distance;

    const lookWorld = this.target
      .clone()
      .addScaledVector(this.carRight, this.lookOffset.x)
      .addScaledVector(new THREE.Vector3(0, 1, 0), this.lookOffset.y)
      .addScaledVector(this.carForward, this.lookOffset.z);

    const camWorld = lookWorld
      .clone()
      .addScaledVector(this.carRight, lx)
      .addScaledVector(new THREE.Vector3(0, 1, 0), Math.max(0.36 - this.lookOffset.y, ly))
      .addScaledVector(this.carForward, lz);

    this.camera.position.copy(camWorld);
    this.camera.fov = this.camera.aspect > 1.85 ? 40 : 42;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(lookWorld);
  }
}
