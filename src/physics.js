import * as THREE from 'three';

/**
 * ============================================================================
 *  GEMINI RACER — EXPOSED PHYSICS & DRIFT TUNING CONSTANTS
 *  Adjust these top-level values to tune grip, weight transfer, and touch-arrow
 *  drift feel across all cars.
 * ============================================================================
 */
export const PHYSICS_TUNING = {
  FIXED_HZ: 120,
  GRAVITY: 9.81,

  // Pacejka-lite tire grip & weight transfer
  TIRE_STIFFNESS_B: 9.2,
  TIRE_SHAPE_C: 1.42,
  GLOBAL_GRIP_DRY: 1.24,
  GLOBAL_GRIP_WET: 1.04,            // Wet night tarmac stays responsive with livelier drift initiation
  OFFROAD_GRIP_MULT: 0.64,
  OFFROAD_DRAG_MULT: 2.8,
  LOAD_TRANSFER_LONG: 0.50,
  LOAD_TRANSFER_LAT: 0.56,

  // V2 Progressive Touch-Arrow Steering & Speed-Sensitive Stability
  MAX_STEER_LOW_RAD: 0.44,          // ~25.2 deg at hairpin speeds (< 30 km/h)
  MAX_STEER_HIGH_RAD: 0.062,        // ~3.5 deg at 260 km/h for ultra-planted highway stability
  STEER_SPEED_EXP: 0.56,            // Steep speed curve keeps 120-280 km/h rock-solid
  STEER_TAP_WINDOW_SEC: 0.145,      // Micro-tap precision zone (<145ms) for tiny surgical lane trims
  STEER_TAP_AUTHORITY: 0.18,        // Steering fraction at end of micro-tap window (~12-15% at 100ms)
  STEER_FULL_RAMP_SEC: 0.48,        // Sustained hold time to smoothly build toward 100% cornering lock
  STEER_RETURN_RATE: 12.0,          // Crisp self-centering when thumb lifts
  STEER_DRIFT_RAMP_RATE: 8.0,       // Responsive angle control & S-curve flicks while actively drifting
  GRIP_YAW_DAMPING: 7.4,            // Strong yaw damping eliminates twitchy darting/wobble
  STEER_SENSITIVITY_PRESETS: {
    low: 0.78,
    normal: 1.0,
    sharp: 1.24,
  },

  // Dedicated 5-State Arcade-Sim Drift Machine (Decoupled Heading vs Velocity)
  DRIFT_ENTRY_MIN_SPEED: 13.5,      // m/s (~48 km/h) minimum speed to initiate drift
  DRIFT_EXIT_MIN_SPEED: 8.5,        // m/s (~30 km/h) drops cleanly back to grip below this
  DRIFT_SWEET_ANGLE_RAD: 0.54,      // ~31 deg natural sustained drift slip angle
  DRIFT_DEEP_ANGLE_RAD: 0.76,       // ~43.5 deg deep angle when holding steering arrow into the bend
  DRIFT_HARD_CAP_RAD: 0.86,         // ~49.3 deg asymptotic anti-spin wall (never spins out unfairly!)
  DRIFT_INIT_DURATION: 0.24,        // Smooth handbrake kick-out ramp time (sec)
  DRIFT_ANGLE_SPRING: 7.0,          // Damped spring tracking target slip angle
  DRIFT_ANGLE_DAMPING: 5.1,
  DRIFT_ARC_BASE_YAW: 1.02,         // Base path turn rate while drifting
  DRIFT_ARC_TIGHTEN_GAIN: 0.42,     // Holding inside arrow tightens path radius toward apex
  DRIFT_ARC_WIDEN_GAIN: 0.34,       // Easing arrow widens drift arc smoothly toward outside clipping point
  DRIFT_FLICK_WHIP_GAIN: 1.68,      // Holding opposite arrow mid-drift whips across center into S-curve chain
  DRIFT_MOMENTUM_RETENTION: 0.938,  // Lateral energy preserved so hairpins feel fast & thrilling
  DRIFT_RECOVERY_ALIGN_RATE: 4.8,   // Nose-to-velocity alignment rate on exit
  DRIFT_RECOVERY_THRESHOLD_RAD: 0.20,
  VISUAL_COUNTERSTEER_GAIN: 0.85,   // Front wheels visibly counter-steer into the slide

  // Gearbox & suspension visuals
  SHIFT_DURATION: 0.11,
  PITCH_GAIN: 0.0046,
  ROLL_GAIN: 0.0068,
};

function wrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Normalized piecewise torque curve factor [0.58 .. 1.0] across normalized RPM [0..1].
 */
function engineTorqueFactor(rpmNorm, aspiration) {
  if (aspiration === 'twin_turbo') {
    // Strong mid-range plateau (Giulia QV 2.9TT / GT-R R35 / P1)
    if (rpmNorm < 0.22) return 0.62 + (rpmNorm / 0.22) * 0.28;
    if (rpmNorm < 0.78) return 0.90 + Math.sin(((rpmNorm - 0.22) / 0.56) * Math.PI) * 0.10;
    return 0.96 - ((rpmNorm - 0.78) / 0.22) * 0.14;
  }
  if (aspiration === 'supercharger') {
    // Immediate massive low-end torque (CT5-V Blackwing LT4)
    return 0.82 + Math.sin(rpmNorm * Math.PI * 0.85) * 0.18;
  }
  // Naturally aspirated screamer (911 GT3 RS Flat-6 / Huracan V10 / Mustang Coyote)
  return 0.66 + Math.pow(Math.sin(Math.min(1, rpmNorm) * Math.PI * 0.65), 1.3) * 0.34;
}

export class VehiclePhysics {
  constructor(spec, meta, { isPlayer = false } = {}) {
    this.spec = spec;
    this.meta = meta;
    this.isPlayer = isPlayer;

    // World pose & render interpolation state
    this.pos = new THREE.Vector3();
    this.prevPos = new THREE.Vector3();
    this.renderPos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.speed = 0; // m/s signed forward-projected speed magnitude

    // Decoupled heading vs velocity direction for arcade-sim drift mastery
    this.heading = 0;       // Nose yaw angle (rad, 0 = +Z, +left)
    this.prevHeading = 0;
    this.renderHeading = 0;
    this.velHeading = 0;    // Velocity vector yaw angle
    this.yawRate = 0;

    // Track spline state
    this.splineIndex = 0;
    this.splineS = 0;
    this.lateral = 0;
    this.surfaceUp = new THREE.Vector3(0, 1, 0);
    this.surfaceNormalQuat = new THREE.Quaternion();
    this.onKerb = false;
    this.offRoad = false;

    // Powertrain
    this.rpm = spec.idleRpm;
    this.gear = 1;          // -1 = R, 1..N = forward gears
    this.shiftTimer = 0;
    this.turboBoost = 0;    // 0..1
    this.bovTrigger = 0;    // 0..1 impulse when lifting throttle off boost
    this.overrunPop = 0;    // 0..1 exhaust crackle trigger
    this.prevThrottle = 0;

    // Controls (smoothed with two-stage progressive S-curve tap ramp)
    this.steerInput = 0;    // +1 left, -1 right
    this.steerHoldTime = 0; // Continuous directional hold time for progressive tap ramp
    this.steerHoldDir = 0;  // +1, -1, or 0
    this.steeringSensitivity = 'normal';
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = 0;
    this.prevHandbrake = 0;

    // 5-State Drift Machine: 'GRIP' | 'INITIATION' | 'DRIFT_HOLD' | 'FLICK_TRANSITION' | 'RECOVERY'
    this.driftState = 'GRIP';
    this.driftDir = 0;          // +1 nose left of velocity (left turn drift), -1 right turn drift
    this.slipAngle = 0;         // rad: wrap(heading - velHeading)
    this.slipVel = 0;           // rad/s
    this.driftTimer = 0;
    this.flickChainCount = 0;
    this.rearSlipIntensity = 0; // 0..1 drives tire smoke, skid marks, and tire screech audio
    this.frontSlipIntensity = 0;

    // Visual chassis & wheel outputs
    this.visualSteerAngle = 0;
    this.wheelSpinF = 0;
    this.wheelSpinR = 0;
    this.pitch = 0;
    this.roll = 0;
    this.heave = 0;
    this.longG = 0;
    this.latG = 0;
    this.impactImpulse = 0;     // Consumed by camera trauma & collision audio
    this.ghostTimer = 0;        // Brief collision immunity after track reset

    // Lap / race tracking
    this.lap = 1;
    this.lapDistance = 0;
    this.totalProgress = 0;
    this.lastS = 0;
    this.finished = false;
    this.finishTime = 0;
  }

  setSteeringSensitivity(preset) {
    if (PHYSICS_TUNING.STEER_SENSITIVITY_PRESETS[preset]) {
      this.steeringSensitivity = preset;
    }
  }

  placeOnTrack(spline, s, lateral = 0) {
    const smp = spline.sampleAtS(s);
    this.pos.copy(smp.pos).addScaledVector(smp.right, lateral);
    this.pos.y = smp.pos.y + lateral * smp.right.y;
    this.prevPos.copy(this.pos);
    this.renderPos.copy(this.pos);

    this.heading = Math.atan2(smp.tangent.x, smp.tangent.z);
    this.prevHeading = this.heading;
    this.renderHeading = this.heading;
    this.velHeading = this.heading;
    this.vel.set(0, 0, 0);
    this.speed = 0;
    this.yawRate = 0;
    this.steerInput = 0;
    this.steerHoldTime = 0;
    this.steerHoldDir = 0;

    this.driftState = 'GRIP';
    this.driftDir = 0;
    this.slipAngle = 0;
    this.slipVel = 0;
    this.driftTimer = 0;
    this.flickChainCount = 0;
    this.rearSlipIntensity = 0;
    this.frontSlipIntensity = 0;
    this.gear = 1;
    this.rpm = this.spec.idleRpm;
    this.shiftTimer = 0;
    this.turboBoost = 0;
    this.pitch = 0;
    this.roll = 0;
    this.heave = 0;

    const c = spline.findClosest(this.pos.x, this.pos.z, -1);
    this.splineIndex = c.index;
    this.splineS = c.s;
    this.lastS = c.s;
    this.lateral = c.lateral;
    this.surfaceUp.copy(c.up);
  }

  resetToTrack(spline) {
    this.placeOnTrack(spline, this.splineS, 0);
    this.ghostTimer = 2.0;
  }

  capturePrevState() {
    this.prevPos.copy(this.pos);
    this.prevHeading = this.heading;
  }

  interpolateRender(alpha) {
    this.renderPos.lerpVectors(this.prevPos, this.pos, alpha);
    const dH = wrapAngle(this.heading - this.prevHeading);
    this.renderHeading = this.prevHeading + dH * alpha;
  }

  step(dt, controls, track) {
    const T = PHYSICS_TUNING;
    const sp = this.spec;
    this.impactImpulse = 0;
    this.bovTrigger = 0;
    this.overrunPop = 0;
    if (this.ghostTimer > 0) this.ghostTimer = Math.max(0, this.ghostTimer - dt);

    // 1. V2 Two-Stage Progressive Non-Linear Touch/Keyboard Steering Ramp
    const rawSteer = THREE.MathUtils.clamp(controls.steer || 0, -1, 1);
    const sensMult = T.STEER_SENSITIVITY_PRESETS[this.steeringSensitivity] ?? 1.0;

    if (!this.isPlayer) {
      // AI uses smooth proportional steering directly
      const aiRate = Math.abs(rawSteer) > 0.05 ? 8.0 : 10.0;
      this.steerInput += (rawSteer - this.steerInput) * Math.min(1, aiRate * dt);
    } else if (this.driftState !== 'GRIP') {
      // Active drift uses fluid responsive angle modulation & instant S-curve flick authority
      const dRate = Math.abs(rawSteer) > 0.05 ? T.STEER_DRIFT_RAMP_RATE * sensMult : T.STEER_RETURN_RATE;
      this.steerInput += (rawSteer - this.steerInput) * Math.min(1, dRate * dt);
      this.steerHoldTime = Math.abs(rawSteer) > 0.05 ? T.STEER_TAP_WINDOW_SEC : 0;
      this.steerHoldDir = Math.abs(rawSteer) > 0.05 ? Math.sign(rawSteer) : 0;
    } else {
      // GRIP mode: Two-stage micro-tap S-curve!
      // Stage 1 (< 145 ms): gentle surgical precision ramp (100 ms tap -> ~13% authority, zero darting!)
      // Stage 2 (145–480 ms): smooth cubic S-curve building weight toward full cornering lock
      const rawMag = Math.abs(rawSteer);
      if (rawMag > 0.05) {
        const dir = Math.sign(rawSteer);
        if (dir !== this.steerHoldDir) {
          this.steerHoldDir = dir;
          this.steerHoldTime = 0;
        }
        this.steerHoldTime += dt * sensMult;

        let curveMag;
        if (this.steerHoldTime <= T.STEER_TAP_WINDOW_SEC) {
          const u = this.steerHoldTime / T.STEER_TAP_WINDOW_SEC;
          curveMag = T.STEER_TAP_AUTHORITY * (u * u * (3 - 2 * u));
        } else {
          const v = THREE.MathUtils.clamp(
            (this.steerHoldTime - T.STEER_TAP_WINDOW_SEC) / Math.max(0.05, T.STEER_FULL_RAMP_SEC - T.STEER_TAP_WINDOW_SEC),
            0,
            1
          );
          curveMag = T.STEER_TAP_AUTHORITY + (1.0 - T.STEER_TAP_AUTHORITY) * (v * v * (3 - 2 * v));
        }

        const targetSteer = dir * Math.min(1.0, curveMag * rawMag * (0.85 + 0.15 * sensMult));
        this.steerInput += (targetSteer - this.steerInput) * Math.min(1, 20.0 * dt);
      } else {
        this.steerHoldTime = 0;
        this.steerHoldDir = 0;
        this.steerInput += (0 - this.steerInput) * Math.min(1, T.STEER_RETURN_RATE * dt);
        if (Math.abs(this.steerInput) < 0.002) this.steerInput = 0;
      }
    }

    this.throttle = THREE.MathUtils.clamp(controls.throttle || 0, 0, 1);
    this.brake = THREE.MathUtils.clamp(controls.brake || 0, 0, 1);
    this.handbrake = controls.handbrake ? 1 : 0;
    const handbrakeEdge = this.handbrake > 0.5 && this.prevHandbrake <= 0.5;
    this.prevHandbrake = this.handbrake;

    // 2. Sample track surface & road geometry
    const spline = track.spline;
    const closest = spline.findClosest(this.pos.x, this.pos.z, this.splineIndex);
    this.splineIndex = closest.index;
    this.splineS = closest.s;
    this.lateral = closest.lateral;
    this.surfaceUp.lerp(closest.up, Math.min(1, 14 * dt)).normalize();
    this.pos.y = closest.surfaceY;

    const absLat = Math.abs(closest.lateral);
    this.onKerb = absLat > closest.halfWidth - 0.35 && absLat < closest.halfWidth + 0.9;
    this.offRoad = absLat > closest.halfWidth + 0.9;

    // Track lap progression across start/finish line
    const dS = this.splineS - this.lastS;
    if (dS < -spline.totalLength * 0.5) {
      this.lap++;
    } else if (dS > spline.totalLength * 0.5 && this.lap > 1) {
      this.lap--;
    }
    this.lastS = this.splineS;
    this.totalProgress = (this.lap - 1) * spline.totalLength + this.splineS;

    // 3. Local speed & forward/lateral velocity decomposition
    const fwdX = Math.sin(this.heading);
    const fwdZ = Math.cos(this.heading);
    const rightX = Math.cos(this.heading);
    const rightZ = -Math.sin(this.heading);

    const speedMag = Math.hypot(this.vel.x, this.vel.z);
    let vForward = this.vel.x * fwdX + this.vel.z * fwdZ;
    let vLateral = this.vel.x * rightX + this.vel.z * rightZ;

    // Reverse engagement when nearly stopped & holding brake (disabled during pre-race countdown)
    if (!controls.noReverse && this.gear !== -1 && vForward < 0.8 && this.brake > 0.35 && this.throttle < 0.1) {
      this.gear = -1;
    } else if (this.gear === -1 && (controls.noReverse || this.throttle > 0.2 || vForward > 0.5)) {
      this.gear = 1;
    }

    // 4. Engine RPM, Turbo Spool / BOV, Automatic Gearbox (suppresses mid-drift upshift jitter!)
    const wheelR = this.meta.wheelRadius || 0.34;
    const gearRatio = this.gear === -1 ? -3.4 : sp.gearRatios[Math.max(0, Math.min(sp.gearRatios.length - 1, this.gear - 1))];
    const wheelRpm = (Math.abs(vForward) / (2 * Math.PI * wheelR)) * 60;
    const drivenRpm = wheelRpm * Math.abs(gearRatio) * sp.finalDrive;

    // Slight wheelspin RPM flare during active drift or hard launch
    const driftFlare = this.driftState !== 'GRIP' ? this.throttle * 1150 : 0;
    const launchFlare = speedMag < 10 ? this.throttle * 1650 : 0;
    const targetRpm = THREE.MathUtils.clamp(
      Math.max(sp.idleRpm + this.throttle * 550, drivenRpm + driftFlare + launchFlare),
      sp.idleRpm,
      sp.redlineRpm
    );
    this.rpm += (targetRpm - this.rpm) * Math.min(1, 14 * dt);

    // Turbo spool & blow-off valve / overrun crackle triggers
    if (sp.aspiration === 'twin_turbo') {
      const targetBoost = this.throttle * THREE.MathUtils.clamp((this.rpm - 2100) / (sp.redlineRpm * 0.55), 0, 1);
      const spoolRate = targetBoost > this.turboBoost ? 3.2 : 6.8;
      if (this.prevThrottle > 0.55 && this.throttle < 0.15 && this.turboBoost > 0.55 && this.rpm > 3800) {
        this.bovTrigger = this.turboBoost;
      }
      this.turboBoost += (targetBoost - this.turboBoost) * Math.min(1, spoolRate * dt);
    } else if (sp.aspiration === 'supercharger') {
      this.turboBoost = THREE.MathUtils.clamp((this.rpm - sp.idleRpm) / (sp.redlineRpm - sp.idleRpm), 0, 1) * (0.35 + 0.65 * this.throttle);
    } else {
      this.turboBoost = 0;
    }

    if (this.prevThrottle > 0.5 && this.throttle < 0.12 && this.rpm > 4100) {
      this.overrunPop = 1.0;
    }
    this.prevThrottle = this.throttle;

    // Automatic transmission shifting with realistic shift pause
    if (this.shiftTimer > 0) {
      this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    } else if (this.gear > 0) {
      const isDrifting = this.driftState === 'DRIFT_HOLD' || this.driftState === 'FLICK_TRANSITION';
      const upshiftThresh = isDrifting ? sp.redlineRpm * 0.99 : sp.shiftRpm;
      if (this.rpm >= upshiftThresh && this.gear < sp.gearRatios.length && this.throttle > 0.3) {
        this.gear++;
        this.shiftTimer = T.SHIFT_DURATION;
      } else if (this.gear > 1 && drivenRpm < sp.redlineRpm * 0.44) {
        this.gear--;
        this.shiftTimer = T.SHIFT_DURATION * 0.65;
      }
    }

    // 5. Longitudinal Drive Force, Braking, Aerodynamic Drag & Downforce
    const rpmNorm = THREE.MathUtils.clamp((this.rpm - sp.idleRpm) / (sp.redlineRpm - sp.idleRpm), 0, 1);
    const torqueCurve = engineTorqueFactor(rpmNorm, sp.aspiration);
    // Boosted wheel torque tuned for exhilarating, realistic 0-100 km/h (3.0–4.3s) and 285–345 km/h Vmax
    const boostMult = sp.aspiration === 'twin_turbo' ? 0.86 + 0.18 * this.turboBoost : 1.0;
    const shiftCut = this.shiftTimer > 0 ? 0.18 : 1.0;
    const engineTorque = sp.peakTorqueNm * torqueCurve * boostMult * shiftCut;
    const driveForce =
      this.gear === -1
        ? -this.brake * sp.peakTorqueNm * 3.8
        : this.throttle * ((engineTorque * Math.abs(gearRatio) * sp.finalDrive * 0.88) / wheelR);

    // Aerodynamic drag & speed-squared downforce
    const aeroDrag = 0.5 * 1.225 * sp.dragCoeff * 2.18 * speedMag * speedMag;
    const downforce = 0.5 * 1.225 * sp.downforceCoeff * 2.18 * speedMag * speedMag;
    const rollingRes = sp.mass * T.GRAVITY * (this.offRoad ? 0.055 * T.OFFROAD_DRAG_MULT : 0.014);

    // Total tire friction budget (Pacejka + track dry/wet + downforce load bonus)
    const trackGrip = (track.isWet ? T.GLOBAL_GRIP_WET : T.GLOBAL_GRIP_DRY) * sp.gripFactor * (this.offRoad ? T.OFFROAD_GRIP_MULT : 1.0);
    const totalNormalLoad = sp.mass * T.GRAVITY + downforce;
    const maxTireForce = totalNormalLoad * trackGrip;

    const brakeForce = this.gear === -1 ? this.throttle * maxTireForce * 0.9 : this.brake * maxTireForce * 1.06;

    // Clamp tractive force to driven-wheel grip (AWD launches harder out of slow corners!)
    const driveGripShare = sp.drivetrain === 'AWD' ? 0.95 : 0.64;
    const clampedDrive = THREE.MathUtils.clamp(driveForce, -maxTireForce * 0.5, maxTireForce * driveGripShare);

    // =========================================================================
    // 6. DEDICATED 5-STATE ARCADE-SIM DRIFT STATE MACHINE (TOUCH-ARROW TUNED)
    // =========================================================================
    const prevVelX = this.vel.x;
    const prevVelZ = this.vel.z;

    if (speedMag > 1.5) {
      this.velHeading = Math.atan2(this.vel.x, this.vel.z);
    } else {
      this.velHeading = this.heading;
    }
    this.slipAngle = wrapAngle(this.heading - this.velHeading);

    // Check drift entry triggers:
    // (A) Holding steering arrow + tapping/holding Handbrake above 52 km/h
    // (B) Aggressive RWD full-steer + full-throttle entry in sharp corner while scrubbing speed
    const wantsHandbrakeDrift =
      (handbrakeEdge || (this.handbrake > 0.5 && this.driftState === 'GRIP')) &&
      speedMag >= T.DRIFT_ENTRY_MIN_SPEED &&
      (Math.abs(this.steerInput) > 0.08 || Math.abs(rawSteer) > 0.25) &&
      this.gear > 0;

    if (this.driftState === 'GRIP') {
      if (wantsHandbrakeDrift) {
        this.driftState = 'INITIATION';
        this.driftDir = Math.sign(Math.abs(rawSteer) > 0.1 ? rawSteer : this.steerInput); // +1 left drift, -1 right drift
        this.driftTimer = 0;
        this.flickChainCount = 0;
      }
    }

    if (this.driftState !== 'GRIP') {
      this.driftTimer += dt;

      // Exit cleanly if speed drops too low or reversing
      if (speedMag < T.DRIFT_EXIT_MIN_SPEED || this.gear === -1) {
        this.driftState = 'GRIP';
        this.driftDir = 0;
        this.slipVel = 0;
      } else {
        const intoTurn = this.steerInput * this.driftDir; // +1 holding into turn, -1 holding opposite arrow!

        if (this.driftState === 'INITIATION') {
          if (this.driftTimer >= T.DRIFT_INIT_DURATION || Math.abs(this.slipAngle) >= T.DRIFT_SWEET_ANGLE_RAD * 0.85) {
            this.driftState = 'DRIFT_HOLD';
            this.neutralSteerTimer = 0;
          }
        } else if (this.driftState === 'DRIFT_HOLD') {
          // Holding OPPOSITE arrow mid-drift -> fluid S-curve FLICK_TRANSITION!
          if (intoTurn < -0.45 && Math.abs(this.slipAngle) > 0.22) {
            this.driftState = 'FLICK_TRANSITION';
            this.driftDir = -this.driftDir;
            this.flickChainCount++;
            this.driftTimer = 0;
            this.neutralSteerTimer = 0;
          } else if (Math.abs(this.steerInput) < 0.12 && this.handbrake < 0.5) {
            // Releasing the steering arrow smoothly initiates recovery even while on throttle!
            this.neutralSteerTimer = (this.neutralSteerTimer || 0) + dt;
            if (this.neutralSteerTimer > 0.18 || Math.abs(this.slipAngle) < 0.28) {
              this.driftState = 'RECOVERY';
            }
          } else {
            this.neutralSteerTimer = 0;
          }
        } else if (this.driftState === 'FLICK_TRANSITION') {
          // Crossed zero smoothly into new drift direction -> lock back into DRIFT_HOLD
          if (Math.sign(this.slipAngle) === this.driftDir && Math.abs(this.slipAngle) > 0.30) {
            this.driftState = 'DRIFT_HOLD';
            this.neutralSteerTimer = 0;
          } else if (this.driftTimer > 0.65 && Math.abs(this.steerInput) < 0.15) {
            this.driftState = 'RECOVERY';
          }
        } else if (this.driftState === 'RECOVERY') {
          // Player can re-catch drift anytime with handbrake or strong steering while still angled
          if (wantsHandbrakeDrift) {
            this.driftState = 'DRIFT_HOLD';
            this.driftDir = Math.sign(this.steerInput);
            this.neutralSteerTimer = 0;
          } else if (Math.abs(this.slipAngle) < T.DRIFT_RECOVERY_THRESHOLD_RAD * 0.45) {
            this.driftState = 'GRIP';
            this.driftDir = 0;
            this.slipAngle = 0;
            this.slipVel = 0;
          }
        }
      }
    }

    // --- Execute Active Dynamics Branch ---
    const speedRatio = THREE.MathUtils.clamp(speedMag / 72, 0, 1);
    const maxSteerAngle = THREE.MathUtils.lerp(
      T.MAX_STEER_LOW_RAD,
      T.MAX_STEER_HIGH_RAD,
      Math.pow(speedRatio, T.STEER_SPEED_EXP)
    );

    if (this.driftState === 'GRIP') {
      // === SIM-CADE 4-WHEEL PACEJKA GRIP MODEL ===
      let longForce = clampedDrive - Math.sign(vForward) * (aeroDrag + rollingRes);
      if (this.gear !== -1 && brakeForce > 0) {
        if (Math.abs(vForward) > 0.35) longForce -= Math.sign(vForward) * brakeForce;
        else vForward = 0;
      }
      if (this.handbrake > 0.5 && speedMag > 0.5) {
        longForce -= Math.sign(vForward) * maxTireForce * 0.52;
      }

      vForward += (longForce / sp.mass) * dt;
      if (this.gear === -1) vForward = Math.max(vForward, -18.0);

      // Ackermann + speed-damped lateral cornering response
      const wheelSteer = this.steerInput * maxSteerAngle;
      const wb = this.meta.wheelbase || 2.72;
      const desiredYawRate = (vForward / wb) * Math.tan(wheelSteer);

      // Friction-circle lateral limit (max lateral accel ~ trackGrip * g * (1 + downforce/weight))
      const maxLatAccel = (totalNormalLoad / sp.mass) * trackGrip * T.GRAVITY;
      const maxYawRate = speedMag > 2.5 ? maxLatAccel / speedMag : 3.6;
      const clampedYawRate = THREE.MathUtils.clamp(desiredYawRate, -maxYawRate, maxYawRate);

      // Weighted yaw damping eliminates nervous darting while keeping neutral straight-line poise
      const yawResp =
        Math.abs(rawSteer) < 0.05
          ? T.GRIP_YAW_DAMPING * 1.45
          : T.GRIP_YAW_DAMPING + (0.5 - sp.frontWeightRatio) * 8.0;
      this.yawRate += (clampedYawRate - this.yawRate) * Math.min(1, yawResp * dt);
      this.heading = wrapAngle(this.heading + this.yawRate * dt);

      // High lateral tire cornering stiffness absorbs residual side-slip cleanly
      const latDamp = Math.exp(-(12.5 * trackGrip) * dt);
      vLateral *= latDamp;

      // Reconstruct world velocity
      const nFwdX = Math.sin(this.heading);
      const nFwdZ = Math.cos(this.heading);
      const nRightX = Math.cos(this.heading);
      const nRightZ = -Math.sin(this.heading);
      this.vel.x = nFwdX * vForward + nRightX * vLateral;
      this.vel.z = nFwdZ * vForward + nRightZ * vLateral;

      // Subtle tire slip feedback when cornering near the friction circle limit
      const latDemand = Math.abs(vForward * this.yawRate) / Math.max(1, maxLatAccel);
      this.rearSlipIntensity = THREE.MathUtils.clamp((latDemand - 0.78) * 2.2, 0, 0.55);
      this.frontSlipIntensity = THREE.MathUtils.clamp((latDemand - 0.84) * 2.0, 0, 0.45);
      this.visualSteerAngle += (wheelSteer - this.visualSteerAngle) * Math.min(1, 14 * dt);
    } else {
      // === DEDICATED ARCADE-SIM DRIFT PHYSICS (DECOUPLED HEADING vs VELOCITY) ===
      const intoTurn = this.steerInput * this.driftDir; // +1 into turn, 0 neutral, -1 opposite

      // 1. Compute target slip angle (smoothly damped & hard-capped so touch arrows NEVER spin out!)
      let targetSlip = 0;
      if (this.driftState === 'INITIATION') {
        targetSlip = this.driftDir * T.DRIFT_SWEET_ANGLE_RAD * 1.05;
      } else if (this.driftState === 'DRIFT_HOLD') {
        const baseTarget = T.DRIFT_SWEET_ANGLE_RAD;
        if (intoTurn > 0.1) {
          // Holding steering arrow into turn deepens dramatic slide angle toward ~45 deg
          targetSlip = this.driftDir * THREE.MathUtils.lerp(baseTarget, T.DRIFT_DEEP_ANGLE_RAD, intoTurn);
        } else if (intoTurn < -0.05) {
          // Gentle feathering opposite arrow trims angle shallow to extend drift line
          targetSlip = this.driftDir * THREE.MathUtils.lerp(baseTarget, 0.28, Math.min(1, -intoTurn * 1.4));
        } else {
          // Neutral thumb holds clean ~28 deg controllable slide while on throttle
          targetSlip = this.driftDir * (this.throttle > 0.3 ? baseTarget * 0.82 : 0.22);
        }
        if (this.handbrake > 0.5) {
          targetSlip = this.driftDir * Math.min(T.DRIFT_HARD_CAP_RAD * 0.96, Math.abs(targetSlip) + 0.16);
        }
      } else if (this.driftState === 'FLICK_TRANSITION') {
        targetSlip = this.driftDir * T.DRIFT_SWEET_ANGLE_RAD * 1.08;
      } else {
        // RECOVERY: smoothly pull nose back onto velocity vector
        targetSlip = 0;
      }

      // Spring-damper slip angle dynamics (flick transitions get extra pendulum whip energy!)
      const springK =
        this.driftState === 'FLICK_TRANSITION'
          ? T.DRIFT_ANGLE_SPRING * T.DRIFT_FLICK_WHIP_GAIN
          : this.driftState === 'RECOVERY'
          ? T.DRIFT_RECOVERY_ALIGN_RATE * 2.2
          : T.DRIFT_ANGLE_SPRING * sp.driftAgility;
      const dampC = this.driftState === 'FLICK_TRANSITION' ? T.DRIFT_ANGLE_DAMPING * 0.85 : T.DRIFT_ANGLE_DAMPING;

      const slipErr = targetSlip - this.slipAngle;
      this.slipVel += (slipErr * springK - this.slipVel * dampC) * dt;
      this.slipAngle += this.slipVel * dt;
      // Asymptotic hard anti-spin wall (50.4 deg max)
      this.slipAngle = THREE.MathUtils.clamp(this.slipAngle, -T.DRIFT_HARD_CAP_RAD, T.DRIFT_HARD_CAP_RAD);

      // 2. Travel path curvature (velocity vector rotation) controlled smoothly by inside/outside arrow!
      const speedCurvScale = THREE.MathUtils.clamp(22 / Math.max(14, speedMag), 0.42, 1.35);
      let pathYawRate = 0;
      if (this.driftState === 'RECOVERY') {
        pathYawRate = this.steerInput * maxSteerAngle * 1.1;
      } else {
        // Natural drift arc in driftDir; holding inside arrow tightens line, easing off widens line!
        const arcControl =
          intoTurn >= 0
            ? 1.0 + intoTurn * T.DRIFT_ARC_TIGHTEN_GAIN
            : Math.max(0.28, 1.0 + intoTurn * T.DRIFT_ARC_WIDEN_GAIN);
        pathYawRate = this.driftDir * T.DRIFT_ARC_BASE_YAW * speedCurvScale * arcControl * sp.driftAgility;
        // Scale down arc smoothly as slip crosses zero during flick transition
        if (this.driftState === 'FLICK_TRANSITION') {
          pathYawRate *= THREE.MathUtils.clamp(Math.abs(this.slipAngle) / 0.32, 0.25, 1.0) * Math.sign(this.slipAngle || this.driftDir);
        }
      }

      this.velHeading = wrapAngle(this.velHeading + pathYawRate * dt);
      this.heading = wrapAngle(this.velHeading + this.slipAngle);
      this.yawRate = pathYawRate + this.slipVel;

      // 3. Momentum Preservation: power drives forward along travel vector with low parasitic scrub
      const driftScrub = (1.0 - T.DRIFT_MOMENTUM_RETENTION) * Math.abs(Math.sin(this.slipAngle)) * (sp.mass * T.GRAVITY * 0.95);
      const hbDrag = this.handbrake > 0.5 ? maxTireForce * 0.28 : 0;
      // Forward thrust stays punchy through slides so players power-slide fast out of hairpins
      const driftThrust = clampedDrive * (0.94 - Math.abs(this.slipAngle) * 0.16);
      const netPathForce = driftThrust - brakeForce * 0.85 - aeroDrag - rollingRes - driftScrub - hbDrag;
      const newSpeed = Math.max(0, speedMag + (netPathForce / sp.mass) * dt);

      this.vel.x = Math.sin(this.velHeading) * newSpeed;
      this.vel.z = Math.cos(this.velHeading) * newSpeed;

      // Dramatic visual front-wheel counter-steering into the slide + intense rear smoke/skids!
      const counterSteer = THREE.MathUtils.clamp(-this.slipAngle * T.VISUAL_COUNTERSTEER_GAIN, -0.58, 0.58);
      this.visualSteerAngle += (counterSteer - this.visualSteerAngle) * Math.min(1, 14 * dt);

      const angleFactor = THREE.MathUtils.clamp((Math.abs(this.slipAngle) - 0.14) / 0.52, 0, 1);
      this.rearSlipIntensity = THREE.MathUtils.clamp(angleFactor * (0.55 + 0.45 * this.throttle + 0.35 * this.handbrake), 0, 1);
      this.frontSlipIntensity = THREE.MathUtils.clamp(angleFactor * 0.32, 0, 0.4);
    }

    // 7. Integrate Position & Resolve Solid Sliding Track Barriers (Never Snagging!)
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    const barrierLimit = closest.halfWidth + 1.08;
    const postLat = (this.pos.x - closest.pos.x) * closest.right.x + (this.pos.z - closest.pos.z) * closest.right.z;
    if (Math.abs(postLat) > barrierLimit) {
      const sign = Math.sign(postLat);
      const pen = Math.abs(postLat) - barrierLimit;
      // Push car cleanly back inside barrier plane
      this.pos.x -= closest.right.x * sign * pen;
      this.pos.z -= closest.right.z * sign * pen;

      // Project out velocity component pushing into wall; preserve smooth tangential slide
      const vn = this.vel.x * closest.right.x * sign + this.vel.z * closest.right.z * sign;
      if (vn > 0) {
        const bounce = 0.24;
        this.vel.x -= closest.right.x * sign * vn * (1 + bounce);
        this.vel.z -= closest.right.z * sign * vn * (1 + bounce);
        // Gentle guardrail friction scrub
        this.vel.x *= 0.94;
        this.vel.z *= 0.94;
        if (vn > 2.2) {
          this.impactImpulse = Math.max(this.impactImpulse, THREE.MathUtils.clamp(vn / 18, 0.15, 1.0));
          // Severe wall slam knocks car cleanly out of drift spin
          if (vn > 6.5) {
            this.driftState = 'RECOVERY';
            this.slipVel *= 0.3;
          }
        }
      }
      // Gently align nose along barrier tangent if scraping hard
      const wallYaw = Math.atan2(closest.tangent.x, closest.tangent.z);
      const yawDiff = wrapAngle(wallYaw - this.heading);
      this.heading = wrapAngle(this.heading + yawDiff * Math.min(1, 3.2 * dt));
    }

    // 8. Compute G-Forces, Suspension Pitch/Roll, Kerb Rumble, and Wheel Spin Angles
    const ax = (this.vel.x - prevVelX) / dt;
    const az = (this.vel.z - prevVelZ) / dt;
    const nFwdX = Math.sin(this.heading);
    const nFwdZ = Math.cos(this.heading);
    const nRightX = Math.cos(this.heading);
    const nRightZ = -Math.sin(this.heading);

    const rawLongG = (ax * nFwdX + az * nFwdZ) / T.GRAVITY;
    const rawLatG = (ax * nRightX + az * nRightZ) / T.GRAVITY;
    this.longG += (THREE.MathUtils.clamp(rawLongG, -2.5, 2.2) - this.longG) * Math.min(1, 10 * dt);
    this.latG += (THREE.MathUtils.clamp(rawLatG, -2.4, 2.4) - this.latG) * Math.min(1, 10 * dt);

    // Responsive chassis pitch (squat under throttle, dive under braking) + body roll into corners & drifts!
    const driftRollBoost = this.driftState !== 'GRIP' ? -Math.sin(this.slipAngle) * 0.042 : 0;
    const targetPitch = -this.longG * T.PITCH_GAIN * 7.2;
    const targetRoll = this.latG * T.ROLL_GAIN * 6.5 + driftRollBoost;
    const kerbBump = this.onKerb && speedMag > 4 ? Math.sin(this.splineS * 5.2) * 0.018 : 0;
    this.pitch += (targetPitch - this.pitch) * Math.min(1, 11 * dt);
    this.roll += (targetRoll - this.roll) * Math.min(1, 10 * dt);
    this.heave += (kerbBump - this.heave) * Math.min(1, 22 * dt);

    // Wheel angular rotation (rear wheels spin faster than road speed during smoky drifts!)
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    const signedRoadSpd = this.vel.x * nFwdX + this.vel.z * nFwdZ;
    this.wheelSpinF += (signedRoadSpd / wheelR) * dt;
    const rearSpinMult = 1.0 + this.rearSlipIntensity * (0.45 + 0.55 * this.throttle);
    this.wheelSpinR += ((signedRoadSpd * rearSpinMult) / wheelR) * dt;
  }

  getSpeedKmh() {
    return this.speed * 3.6;
  }

  getSlipAngleDeg() {
    return THREE.MathUtils.radToDeg(this.slipAngle);
  }
}

/**
 * Solid car-to-car oriented bounding circle/capsule collision resolution with mass-weighted impulse.
 */
export function resolveCarCollisions(vehicles) {
  const n = vehicles.length;
  for (let i = 0; i < n; i++) {
    const a = vehicles[i];
    if (a.ghostTimer > 0) continue;
    for (let j = i + 1; j < n; j++) {
      const b = vehicles[j];
      if (b.ghostTimer > 0) continue;

      // Represent each car as dual front/rear spheres along heading for crisp bumper & side-door contact
      const aFwdX = Math.sin(a.heading), aFwdZ = Math.cos(a.heading);
      const bFwdX = Math.sin(b.heading), bFwdZ = Math.cos(b.heading);
      const rA = (a.meta.width || 1.95) * 0.48;
      const rB = (b.meta.width || 1.95) * 0.48;
      const minDist = rA + rB;
      const offA = (a.meta.length || 4.6) * 0.26;
      const offB = (b.meta.length || 4.6) * 0.26;

      let deepest = 0;
      let hitNx = 0, hitNz = 0;

      for (const sa of [-1, 1]) {
        const ax = a.pos.x + aFwdX * offA * sa;
        const az = a.pos.z + aFwdZ * offA * sa;
        for (const sb of [-1, 1]) {
          const bx = b.pos.x + bFwdX * offB * sb;
          const bz = b.pos.z + bFwdZ * offB * sb;
          const dx = bx - ax;
          const dz = bz - az;
          const d2 = dx * dx + dz * dz;
          if (d2 < minDist * minDist && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            const pen = minDist - d;
            if (pen > deepest) {
              deepest = pen;
              hitNx = dx / d;
              hitNz = dz / d;
            }
          }
        }
      }

      if (deepest > 0) {
        const invA = 1 / a.spec.mass;
        const invB = 1 / b.spec.mass;
        const invSum = invA + invB;

        // Positional separation
        a.pos.x -= hitNx * deepest * (invA / invSum);
        a.pos.z -= hitNz * deepest * (invA / invSum);
        b.pos.x += hitNx * deepest * (invB / invSum);
        b.pos.z += hitNz * deepest * (invB / invSum);

        // Velocity impulse
        const rvx = b.vel.x - a.vel.x;
        const rvz = b.vel.z - a.vel.z;
        const vn = rvx * hitNx + rvz * hitNz;
        if (vn < 0) {
          const restitution = 0.28;
          const jImp = (-(1 + restitution) * vn) / invSum;
          a.vel.x -= hitNx * jImp * invA;
          a.vel.z -= hitNz * jImp * invA;
          b.vel.x += hitNx * jImp * invB;
          b.vel.z += hitNz * jImp * invB;

          const severity = THREE.MathUtils.clamp(-vn / 14, 0.12, 1.0);
          a.impactImpulse = Math.max(a.impactImpulse, severity);
          b.impactImpulse = Math.max(b.impactImpulse, severity);
        }
      }
    }
  }
}
