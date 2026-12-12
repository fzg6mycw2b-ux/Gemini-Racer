import * as THREE from 'three';

/**
 * Curvature-limited speed-profiled AI driver controller.
 * Precomputes optimal cornering & backward-integrated braking zones around the TrackSpline,
 * steers smoothly with dynamic lookahead, and shifts lateral lanes to overtake cleanly without ramming.
 */
export class TrackSpeedProfile {
  constructor(spline, isWet = false) {
    this.spline = spline;
    const n = spline.sampleCount;
    this.maxSpeeds = new Float32Array(n);
    const segLen = spline.totalLength / n;
    const latAccelMax = isWet ? 10.8 : 13.4;
    const brakeDecel = isWet ? 13.5 : 17.5;

    for (let i = 0; i < n; i++) {
      const k = Math.max(0.0005, Math.abs(spline.samples[i].kappa));
      this.maxSpeeds[i] = Math.min(82, Math.sqrt(latAccelMax / k));
    }

    // Backward braking propagation (2 full passes around closed circuit)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const nextV = this.maxSpeeds[(i + 1) % n];
        const allowed = Math.sqrt(nextV * nextV + 2 * brakeDecel * segLen);
        if (this.maxSpeeds[i] > allowed) this.maxSpeeds[i] = allowed;
      }
    }
  }

  getTargetSpeed(s) {
    const f = (((s % this.spline.totalLength) + this.spline.totalLength) % this.spline.totalLength) / this.spline.totalLength;
    const idx = Math.floor(f * this.spline.sampleCount) % this.spline.sampleCount;
    return this.maxSpeeds[idx];
  }
}

export class AIDriver {
  constructor(vehicle, profile, { pace = 0.94, laneBias = 0, aggression = 0.5 } = {}) {
    this.vehicle = vehicle;
    this.profile = profile;
    this.pace = pace;
    this.laneBias = laneBias;
    this.aggression = aggression;
    this.dynamicOffset = laneBias;
    this.stuckTimer = 0;
  }

  computeControls(dt, allVehicles, track, raceStarted) {
    if (!raceStarted) {
      return { steer: 0, throttle: 0.25, brake: 1, handbrake: 0 };
    }

    const v = this.vehicle;
    const spline = track.spline;

    // Detect cars directly ahead within 24m and shift lateral lane smoothly to pass cleanly
    let avoidOffset = 0;
    let blockingSlowdown = 1.0;
    for (const other of allVehicles) {
      if (other === v) continue;
      let ds = other.splineS - v.splineS;
      if (ds < -spline.totalLength * 0.5) ds += spline.totalLength;
      if (ds > spline.totalLength * 0.5) ds -= spline.totalLength;
      if (ds > 2.5 && ds < 22.0) {
        const dLat = other.lateral - v.lateral;
        if (Math.abs(dLat) < 3.4) {
          // Pick open side with more room from track edge
          const passDir = other.lateral > 0 ? -1 : 1;
          avoidOffset = passDir * 3.1;
          if (ds < 8.5 && Math.abs(dLat) < 2.2) {
            blockingSlowdown = Math.min(blockingSlowdown, 0.78);
          }
        }
      }
    }

    const curSmp = spline.sampleAtS(v.splineS);
    const targetOffset = THREE.MathUtils.clamp(
      curSmp.racingOffset + this.laneBias + avoidOffset,
      -(curSmp.halfWidth - 1.85),
      curSmp.halfWidth - 1.85
    );
    this.dynamicOffset += (targetOffset - this.dynamicOffset) * Math.min(1, 2.8 * dt);

    // Speed-scaled lookahead target on spline
    const lookahead = THREE.MathUtils.clamp(10.0 + v.speed * 0.42, 10.0, 34.0);
    const aimSmp = spline.sampleAtS(v.splineS + lookahead);
    const aimX = aimSmp.pos.x + aimSmp.right.x * this.dynamicOffset;
    const aimZ = aimSmp.pos.z + aimSmp.right.z * this.dynamicOffset;

    const toTargetYaw = Math.atan2(aimX - v.pos.x, aimZ - v.pos.z);
    let err = toTargetYaw - v.heading;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;

    const steer = THREE.MathUtils.clamp(err * 2.15, -1, 1);

    // Curvature-limited target speed with gentle rubber-banding off-screen for exciting door-to-door racing
    const baseTarget = Math.min(
      this.profile.getTargetSpeed(v.splineS + 8),
      this.profile.getTargetSpeed(v.splineS + 24)
    );
    const targetSpeed = baseTarget * this.pace * blockingSlowdown;

    let throttle = 0;
    let brake = 0;
    const speedErr = targetSpeed - v.speed;
    if (speedErr > 0.8) {
      throttle = THREE.MathUtils.clamp(speedErr * 0.25 + 0.45, 0.35, 1.0);
    } else if (speedErr < -1.8) {
      brake = THREE.MathUtils.clamp((-speedErr) * 0.14, 0.15, 1.0);
    } else {
      throttle = 0.38;
    }

    // Recovery if somehow pinned against a barrier
    if (v.speed < 2.0) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.8) {
        v.resetToTrack(spline);
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }

    return { steer, throttle, brake, handbrake: 0 };
  }
}
