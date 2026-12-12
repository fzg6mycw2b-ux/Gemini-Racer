import * as THREE from 'three';

export function formatLapTime(sec) {
  if (!isFinite(sec) || sec <= 0) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/**
 * Best-Lap Ghost Car Recorder & Fresnel Hologram Replayer (stored per track+car in localStorage).
 */
export class BestLapGhost {
  constructor(trackId, carId) {
    this.storageKey = `gemini_racer_ghost_v1_${trackId}_${carId}`;
    this.bestLapSec = Infinity;
    this.bestFrames = null;
    this.recording = [];
    this.recordTimer = 0;
    this.mesh = null;
    this.hologramMat = null;
    this._load();
  }

  _load() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.lapTime > 15 && Array.isArray(parsed.frames) && parsed.frames.length > 20) {
        this.bestLapSec = parsed.lapTime;
        this.bestFrames = parsed.frames;
      }
    } catch {
      // Ignore unavailable storage
    }
  }

  _save() {
    if (!this.bestFrames) return;
    try {
      // Keep storage compact (~30-50 KB per best lap at 15 Hz)
      localStorage.setItem(
        this.storageKey,
        JSON.stringify({ lapTime: +this.bestLapSec.toFixed(3), frames: this.bestFrames })
      );
    } catch {
      // Ignore quota exceeded
    }
  }

  attachGhostMesh(scene, sourceCarScene) {
    if (this.mesh) scene.remove(this.mesh);
    this.hologramMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0x00e5ff) },
        uOpacity: { value: 0.42 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec3 V = normalize(cameraPosition - vWorldPos);
          float rim = pow(1.0 - abs(dot(normalize(vNormalW), V)), 2.2);
          float alpha = (0.14 + rim * 0.86) * uOpacity;
          gl_FragColor = vec4(uColor * (0.7 + rim * 0.9), alpha);
        }
      `,
    });

    const ghost = sourceCarScene.clone(true);
    ghost.traverse((o) => {
      if (o.isMesh) {
        o.material = this.hologramMat;
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    ghost.visible = false;
    this.mesh = ghost;
    scene.add(ghost);
  }

  resetRecording() {
    this.recording = [];
    this.recordTimer = 0;
  }

  recordFrame(dt, lapTime, vehicle) {
    this.recordTimer += dt;
    if (this.recordTimer < 1 / 15) return; // 15 Hz quantized frames
    this.recordTimer = 0;
    this.recording.push([
      +lapTime.toFixed(2),
      +vehicle.pos.x.toFixed(2),
      +vehicle.pos.y.toFixed(2),
      +vehicle.pos.z.toFixed(2),
      +vehicle.heading.toFixed(3),
    ]);
  }

  commitLap(lapTime) {
    if (lapTime > 18 && lapTime < this.bestLapSec && this.recording.length > 20) {
      this.bestLapSec = lapTime;
      this.bestFrames = this.recording;
      this._save();
      this.recording = [];
      return true;
    }
    this.recording = [];
    return false;
  }

  updateReplay(lapTime, playerPos) {
    if (!this.mesh || !this.bestFrames || this.bestFrames.length < 2) {
      if (this.mesh) this.mesh.visible = false;
      return;
    }
    const frames = this.bestFrames;
    const maxT = frames[frames.length - 1][0];
    if (lapTime > maxT) {
      this.mesh.visible = false;
      return;
    }
    // Binary search active interval
    let lo = 0, hi = frames.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (frames[mid][0] <= lapTime) lo = mid;
      else hi = mid;
    }
    const a = frames[lo];
    const b = frames[hi];
    const span = Math.max(0.001, b[0] - a[0]);
    const t = THREE.MathUtils.clamp((lapTime - a[0]) / span, 0, 1);

    const gx = THREE.MathUtils.lerp(a[1], b[1], t);
    const gy = THREE.MathUtils.lerp(a[2], b[2], t);
    const gz = THREE.MathUtils.lerp(a[3], b[3], t);
    let dh = b[4] - a[4];
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const gh = a[4] + dh * t;

    this.mesh.position.set(gx, gy, gz);
    this.mesh.rotation.set(0, gh, 0);
    this.mesh.visible = true;

    // Auto-fade hologram when player is within 4.5m so it never blocks apex visibility!
    const dist = this.mesh.position.distanceTo(playerPos);
    const fade = THREE.MathUtils.smoothstep(dist, 2.0, 6.0);
    this.hologramMat.uniforms.uOpacity.value = 0.45 * fade;
  }

  dispose(scene) {
    if (this.mesh) {
      scene.remove(this.mesh);
      this.mesh = null;
    }
    if (this.hologramMat) {
      this.hologramMat.dispose();
      this.hologramMat = null;
    }
  }
}

/**
 * Live Drift Scoring System for Free Run / Time Trial (and stylish feedback during slides).
 */
export class DriftScoreTracker {
  constructor() {
    this.totalScore = 0;
    this.activePoints = 0;
    this.multiplier = 1.0;
    this.isDrifting = false;
    this.bankGraceTimer = 0;
    this.lastChainCount = 0;
    this.statusFlash = '';
    this.statusFlashTimer = 0;
  }

  reset() {
    this.totalScore = 0;
    this.activePoints = 0;
    this.multiplier = 1.0;
    this.isDrifting = false;
    this.bankGraceTimer = 0;
    this.lastChainCount = 0;
    this.statusFlash = '';
    this.statusFlashTimer = 0;
  }

  update(dt, vehicle) {
    if (this.statusFlashTimer > 0) this.statusFlashTimer = Math.max(0, this.statusFlashTimer - dt);

    const slipDeg = Math.abs(vehicle.getSlipAngleDeg());
    const kmh = vehicle.getSpeedKmh();
    const scoringNow = vehicle.driftState !== 'GRIP' && slipDeg > 13.5 && kmh > 44;

    // Hard wall crash cancels unbanked drift combo
    if (vehicle.impactImpulse > 0.42 && this.activePoints > 50) {
      this.activePoints = 0;
      this.multiplier = 1.0;
      this.isDrifting = false;
      this.statusFlash = 'DRIFT LOST';
      this.statusFlashTimer = 1.3;
      return;
    }

    if (scoringNow) {
      this.isDrifting = true;
      this.bankGraceTimer = 0.75;

      // Detect flick-chain S-curve transition -> boost combo multiplier!
      if (vehicle.flickChainCount > this.lastChainCount) {
        this.lastChainCount = vehicle.flickChainCount;
        this.multiplier = Math.min(5.0, +(this.multiplier + 0.5).toFixed(1));
        this.statusFlash = `FLICK CHAIN ${this.multiplier.toFixed(1)}×`;
        this.statusFlashTimer = 1.1;
      }

      const angleFactor = THREE.MathUtils.clamp((slipDeg - 10) / 28, 0.35, 1.85);
      const speedFactor = THREE.MathUtils.clamp(kmh / 95, 0.5, 2.2);
      this.activePoints += 190 * angleFactor * speedFactor * dt;
      this.multiplier = Math.min(5.0, this.multiplier + dt * 0.08);
    } else if (this.isDrifting) {
      this.bankGraceTimer -= dt;
      if (this.bankGraceTimer <= 0) {
        const banked = Math.round(this.activePoints * this.multiplier);
        if (banked > 60) {
          this.totalScore += banked;
          this.statusFlash = `+${banked.toLocaleString()} PTS`;
          this.statusFlashTimer = 1.4;
        }
        this.activePoints = 0;
        this.multiplier = 1.0;
        this.isDrifting = false;
        this.lastChainCount = 0;
      }
    }
  }
}

/**
 * Race & Free Run / Time Trial Session Manager.
 */
export class SessionMode {
  constructor(mode, totalLaps = 3) {
    this.mode = mode; // 'race' | 'freerun'
    this.totalLaps = totalLaps;
    this.countdown = mode === 'race' ? 3.6 : 0;
    this.started = mode === 'freerun';
    this.finished = false;
    this.raceElapsed = 0;
    this.currentLapTime = 0;
    this.bestLapTime = Infinity;
    this.lastLapTime = 0;
    this.prevPlayerLap = 1;
    this.lastBeepStep = 4;
    this.position = 1;
    this.totalCars = mode === 'race' ? 5 : 1;
    this.standings = [];
    this.drift = new DriftScoreTracker();
  }

  update(dt, playerVehicle, allVehicles, track, audio, ghost) {
    if (!this.started) {
      this.countdown -= dt;
      const step = Math.ceil(this.countdown);
      if (step < this.lastBeepStep && step >= 1 && step <= 3) {
        this.lastBeepStep = step;
        track.setStartLights(4 - step + 2, false); // Light up 3 -> 4 -> 5 red lights
        audio?.playCountdownBeep(false);
      }
      if (this.countdown <= 0) {
        this.started = true;
        track.setStartLights(0, true);
        audio?.playCountdownBeep(true);
        setTimeout(() => track.setStartLights(0, false), 1400);
      }
      return { countdownText: step > 0 ? String(Math.min(3, step)) : 'GO!' };
    }

    if (!this.finished) {
      this.raceElapsed += dt;
      this.currentLapTime += dt;
    }

    // Check lap completion
    if (playerVehicle.lap > this.prevPlayerLap) {
      this.prevPlayerLap = playerVehicle.lap;
      if (this.currentLapTime > 12) {
        this.lastLapTime = this.currentLapTime;
        if (this.currentLapTime < this.bestLapTime) {
          this.bestLapTime = this.currentLapTime;
        }
        if (ghost && this.mode === 'freerun') {
          ghost.commitLap(this.currentLapTime);
        }
      }
      this.currentLapTime = 0;

      if (this.mode === 'race' && playerVehicle.lap > this.totalLaps && !this.finished) {
        this.finished = true;
        playerVehicle.finished = true;
        playerVehicle.finishTime = this.raceElapsed;
      }
    }

    // Update ghost recording & replay in Free Run mode
    if (this.mode === 'freerun' && ghost) {
      ghost.recordFrame(dt, this.currentLapTime, playerVehicle);
      ghost.updateReplay(this.currentLapTime, playerVehicle.pos);
    }

    // Update live drift scoring
    this.drift.update(dt, playerVehicle);

    // Compute live race standings
    if (this.mode === 'race') {
      const sorted = [...allVehicles].sort((a, b) => {
        if (a.finished && b.finished) return a.finishTime - b.finishTime;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return b.totalProgress - a.totalProgress;
      });
      this.standings = sorted;
      this.position = sorted.indexOf(playerVehicle) + 1;
      for (const v of allVehicles) {
        if (!v.isPlayer && !v.finished && v.lap > this.totalLaps) {
          v.finished = true;
          v.finishTime = this.raceElapsed;
        }
      }
    }

    return { countdownText: this.raceElapsed < 0.85 && this.mode === 'race' ? 'GO!' : '' };
  }
}
