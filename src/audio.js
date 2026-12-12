/**
 * Procedural Multi-Cylinder Web Audio Engine Suite.
 * - Distinct harmonic engine voices per cylinder architecture (90° TT V6, Flat-6, V10, Supercharged V8, NA V8, Hybrid TT V8)
 * - Turbo spool whistle + blow-off valve flutter, supercharger whine, exhaust overrun pops
 * - Slip-reactive dual-resonator tire screech, 3D kerb rumble, off-road gravel/grass noise, crash impacts, Doppler AI car
 * - Safari/WebKit-safe: smooths all parameters in JS and writes directly to AudioParam.value (zero stacked automation events!)
 */

const ENGINE_PROFILES = {
  v6_tt: { mults: [1.5, 3.0, 4.5, 0.75], types: ['sawtooth', 'triangle', 'sawtooth', 'sine'], drive: 2.8, formant: 420, pitchScale: 1.0 },
  flat6: { mults: [1.5, 3.0, 6.0, 2.25], types: ['sawtooth', 'sawtooth', 'triangle', 'sine'], drive: 3.1, formant: 620, pitchScale: 1.06 },
  v10: { mults: [2.5, 5.0, 1.25, 3.75], types: ['sawtooth', 'sawtooth', 'triangle', 'sine'], drive: 3.4, formant: 760, pitchScale: 1.12 },
  v8_sc: { mults: [1.0, 2.0, 0.5, 3.0], types: ['sawtooth', 'square', 'triangle', 'sawtooth'], drive: 3.2, formant: 320, pitchScale: 0.92 },
  v8_na: { mults: [1.0, 2.0, 0.5, 2.5], types: ['sawtooth', 'sawtooth', 'triangle', 'sine'], drive: 2.9, formant: 360, pitchScale: 0.95 },
  v8_tt_hybrid: { mults: [2.0, 4.0, 1.0, 6.0], types: ['sawtooth', 'triangle', 'sawtooth', 'sine'], drive: 3.0, formant: 680, pitchScale: 1.08 },
};

function makeDistortionCurve(amount) {
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

export class RacingAudioEngine {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.muted = false;
    this.activeVoice = 'v6_tt';

    // JS-smoothed parameters (WebKit AudioParam-safe)
    this.sRpm = 900;
    this.sLoad = 0.1;
    this.sTurbo = 0;
    this.sScreech = 0;
    this.sKerb = 0;
    this.sOffroad = 0;
    this.sWind = 0;
    this.sAiGain = 0;
    this.sAiFreq = 120;
    this.sAiPan = 0;
    this.bovEnv = 0;
    this.popCooldown = 0;
  }

  unlock() {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      this._buildGraph();
      this.unlocked = true;
    } catch {
      // Headless or blocked audio context
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.masterGain) {
      this.masterGain.gain.value = m ? 0 : 0.42;
    }
  }

  setEngineVoice(voiceKey) {
    this.activeVoice = ENGINE_PROFILES[voiceKey] ? voiceKey : 'v6_tt';
    if (!this.unlocked) return;
    const prof = ENGINE_PROFILES[this.activeVoice];
    for (let i = 0; i < this.engOscs.length; i++) {
      this.engOscs[i].type = prof.types[i];
    }
    this.engShaper.curve = makeDistortionCurve(prof.drive);
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.42;
    this.masterGain.connect(ctx.destination);

    // 1. Shared White Noise Buffer (tire screech, BOV, offroad gravel, wind, impacts)
    const noiseLen = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const ch = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) ch[i] = Math.random() * 2 - 1;

    // 2. Player Multi-Cylinder Engine Chain
    const prof = ENGINE_PROFILES[this.activeVoice];
    this.engMix = ctx.createGain();
    this.engMix.gain.value = 0.35;
    this.engShaper = ctx.createWaveShaper();
    this.engShaper.curve = makeDistortionCurve(prof.drive);

    this.engFilter1 = ctx.createBiquadFilter();
    this.engFilter1.type = 'lowpass';
    this.engFilter1.frequency.value = 600;
    this.engFilter1.Q.value = 2.4;

    this.engFormant = ctx.createBiquadFilter();
    this.engFormant.type = 'peaking';
    this.engFormant.frequency.value = prof.formant;
    this.engFormant.Q.value = 2.2;
    this.engFormant.gain.value = 6.5;

    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0.0;

    this.engOscs = [];
    this.engOscGains = [];
    const baseWeights = [0.46, 0.28, 0.18, 0.22];
    for (let i = 0; i < 4; i++) {
      const osc = ctx.createOscillator();
      osc.type = prof.types[i];
      osc.frequency.value = 60;
      const g = ctx.createGain();
      g.gain.value = baseWeights[i];
      osc.connect(g);
      g.connect(this.engMix);
      osc.start();
      this.engOscs.push(osc);
      this.engOscGains.push(g);
    }

    this.engMix.connect(this.engShaper);
    this.engShaper.connect(this.engFilter1);
    this.engFilter1.connect(this.engFormant);
    this.engFormant.connect(this.engGain);
    this.engGain.connect(this.masterGain);

    // 3. Turbocharger Spool / Supercharger Whine Oscillator
    this.inductionOsc = ctx.createOscillator();
    this.inductionOsc.type = 'sine';
    this.inductionOsc.frequency.value = 1800;
    this.inductionGain = ctx.createGain();
    this.inductionGain.gain.value = 0;
    this.inductionOsc.connect(this.inductionGain);
    this.inductionGain.connect(this.masterGain);
    this.inductionOsc.start();

    // 4. Blow-Off Valve Flutter Noise
    const bovSrc = ctx.createBufferSource();
    bovSrc.buffer = this.noiseBuf;
    bovSrc.loop = true;
    this.bovFilter = ctx.createBiquadFilter();
    this.bovFilter.type = 'bandpass';
    this.bovFilter.frequency.value = 2600;
    this.bovFilter.Q.value = 4.5;
    this.bovGain = ctx.createGain();
    this.bovGain.gain.value = 0;
    bovSrc.connect(this.bovFilter);
    this.bovFilter.connect(this.bovGain);
    this.bovGain.connect(this.masterGain);
    bovSrc.start();

    // 5. Slip-Reactive Dual-Resonator Tire Screech
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = this.noiseBuf;
    tireSrc.loop = true;
    this.tireBand1 = ctx.createBiquadFilter();
    this.tireBand1.type = 'bandpass';
    this.tireBand1.frequency.value = 1150;
    this.tireBand1.Q.value = 9.0;
    this.tireBand2 = ctx.createBiquadFilter();
    this.tireBand2.type = 'bandpass';
    this.tireBand2.frequency.value = 2350;
    this.tireBand2.Q.value = 7.0;
    this.tireGain = ctx.createGain();
    this.tireGain.gain.value = 0;
    tireSrc.connect(this.tireBand1);
    tireSrc.connect(this.tireBand2);
    this.tireBand1.connect(this.tireGain);
    this.tireBand2.connect(this.tireGain);
    this.tireGain.connect(this.masterGain);
    tireSrc.start();

    // 6. Kerb Rumble (low square-pulse oscillator)
    this.kerbOsc = ctx.createOscillator();
    this.kerbOsc.type = 'triangle';
    this.kerbOsc.frequency.value = 44;
    this.kerbGain = ctx.createGain();
    this.kerbGain.gain.value = 0;
    this.kerbOsc.connect(this.kerbGain);
    this.kerbGain.connect(this.masterGain);
    this.kerbOsc.start();

    // 7. Off-Road Gravel / Grass + High-Speed Wind Noise
    const envSrc = ctx.createBufferSource();
    envSrc.buffer = this.noiseBuf;
    envSrc.loop = true;
    this.offroadFilter = ctx.createBiquadFilter();
    this.offroadFilter.type = 'bandpass';
    this.offroadFilter.frequency.value = 540;
    this.offroadFilter.Q.value = 1.4;
    this.offroadGain = ctx.createGain();
    this.offroadGain.gain.value = 0;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 420;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;

    envSrc.connect(this.offroadFilter);
    this.offroadFilter.connect(this.offroadGain);
    this.offroadGain.connect(this.masterGain);
    envSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    envSrc.start();

    // 8. Nearest AI Rival Doppler-Shifted Stereo Voice
    this.aiOsc = ctx.createOscillator();
    this.aiOsc.type = 'sawtooth';
    this.aiOsc.frequency.value = 120;
    this.aiFilter = ctx.createBiquadFilter();
    this.aiFilter.type = 'lowpass';
    this.aiFilter.frequency.value = 480;
    this.aiGain = ctx.createGain();
    this.aiGain.gain.value = 0;
    this.aiPanner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    this.aiOsc.connect(this.aiFilter);
    this.aiFilter.connect(this.aiGain);
    if (this.aiPanner) {
      this.aiGain.connect(this.aiPanner);
      this.aiPanner.connect(this.masterGain);
    } else {
      this.aiGain.connect(this.masterGain);
    }
    this.aiOsc.start();
  }

  playImpact(severity) {
    if (!this.unlocked || this.muted || severity < 0.1) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.7, severity * 0.65), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  playExhaustPop() {
    if (!this.unlocked || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 260 + Math.random() * 240;
    bp.Q.value = 2.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.09);
  }

  playCountdownBeep(isGo) {
    if (!this.unlocked || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = isGo ? 880 : 440;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.35 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.36 : 0.15));
  }

  update(dt, playerVehicle, aiVehicles, cameraPos, cameraRight, active) {
    if (!this.unlocked || !this.ctx) return;

    if (!active || !playerVehicle) {
      this.engGain.gain.value *= Math.exp(-8 * dt);
      this.tireGain.gain.value = 0;
      this.inductionGain.gain.value = 0;
      this.kerbGain.gain.value = 0;
      this.offroadGain.gain.value = 0;
      this.windGain.gain.value = 0;
      this.aiGain.gain.value = 0;
      return;
    }

    const lerp = Math.min(1, 16 * dt);
    const sp = playerVehicle.spec;
    const prof = ENGINE_PROFILES[this.activeVoice] || ENGINE_PROFILES.v6_tt;

    this.sRpm += (playerVehicle.rpm - this.sRpm) * lerp;
    const targetLoad = 0.25 + playerVehicle.throttle * 0.75;
    this.sLoad += (targetLoad - this.sLoad) * lerp;
    this.sTurbo += (playerVehicle.turboBoost - this.sTurbo) * Math.min(1, 10 * dt);

    // Base engine fundamental frequency (RPM / 60 * 0.5 four-stroke cycle)
    const baseHz = Math.max(22, (this.sRpm / 60) * 0.55 * prof.pitchScale);
    for (let i = 0; i < 4; i++) {
      this.engOscs[i].frequency.value = baseHz * prof.mults[i];
    }

    const rpmFrac = Math.min(1, (this.sRpm - sp.idleRpm) / (sp.redlineRpm - sp.idleRpm));
    this.engFilter1.frequency.value = 340 + rpmFrac * 2400 + this.sLoad * 1200;
    this.engFormant.frequency.value = prof.formant * (0.75 + rpmFrac * 0.9);
    this.engGain.gain.value = 0.16 + this.sLoad * 0.22 + rpmFrac * 0.10;

    // Turbo whistle / Supercharger whine
    if (sp.aspiration === 'supercharger') {
      this.inductionOsc.frequency.value = 1200 + rpmFrac * 4200;
      this.inductionGain.gain.value = this.sTurbo * 0.085;
    } else if (sp.aspiration === 'twin_turbo') {
      this.inductionOsc.frequency.value = 2100 + this.sTurbo * 3600;
      this.inductionGain.gain.value = this.sTurbo * 0.048;
    } else {
      this.inductionGain.gain.value = 0;
    }

    // Blow-Off Valve flutter impulse on throttle lift
    if (playerVehicle.bovTrigger > 0.4) {
      this.bovEnv = Math.max(this.bovEnv, playerVehicle.bovTrigger);
    }
    this.bovEnv = Math.max(0, this.bovEnv - dt * 3.4);
    const flutter = 0.55 + 0.45 * Math.sin(this.bovEnv * 44);
    this.bovGain.gain.value = this.bovEnv * flutter * 0.14;

    // Exhaust overrun crackles on deceleration
    this.popCooldown = Math.max(0, this.popCooldown - dt);
    if (playerVehicle.overrunPop > 0.5 && this.popCooldown <= 0) {
      this.playExhaustPop();
      setTimeout(() => this.playExhaustPop(), 95);
      this.popCooldown = 0.55;
    }

    // Tire screech modulated by rear & front slip + drift angle
    const slipRaw = Math.max(playerVehicle.rearSlipIntensity, playerVehicle.frontSlipIntensity);
    const targetScreech = playerVehicle.speed > 5 ? Math.max(0, (slipRaw - 0.22) * 1.25) : 0;
    this.sScreech += (targetScreech - this.sScreech) * Math.min(1, 14 * dt);
    this.tireBand1.frequency.value = 980 + this.sScreech * 380 + Math.min(400, playerVehicle.speed * 5);
    this.tireBand2.frequency.value = 2150 + this.sScreech * 550;
    this.tireGain.gain.value = Math.min(0.24, this.sScreech * 0.24);

    // Kerb rumble & offroad gravel
    const kerbTarget = playerVehicle.onKerb && playerVehicle.speed > 4 ? Math.min(1, playerVehicle.speed / 35) : 0;
    this.sKerb += (kerbTarget - this.sKerb) * Math.min(1, 20 * dt);
    this.kerbOsc.frequency.value = 28 + playerVehicle.speed * 1.1;
    this.kerbGain.gain.value = this.sKerb * 0.16;

    const offTarget = playerVehicle.offRoad && playerVehicle.speed > 3 ? Math.min(1, playerVehicle.speed / 30) : 0;
    this.sOffroad += (offTarget - this.sOffroad) * Math.min(1, 12 * dt);
    this.offroadGain.gain.value = this.sOffroad * 0.18;

    // Aerodynamic wind rush above 100 km/h
    const windTarget = Math.max(0, (playerVehicle.speed - 25) / 65);
    this.sWind += (windTarget - this.sWind) * Math.min(1, 6 * dt);
    this.windFilter.frequency.value = 280 + this.sWind * 1100;
    this.windGain.gain.value = this.sWind * 0.09;

    // Impact audio
    if (playerVehicle.impactImpulse > 0.14) {
      this.playImpact(playerVehicle.impactImpulse);
    }

    // Nearest AI car Doppler pitch & stereo panning
    if (aiVehicles && aiVehicles.length && cameraPos) {
      let nearest = null;
      let minD2 = 2500; // 50m audible radius
      for (const ai of aiVehicles) {
        const dx = ai.pos.x - cameraPos.x;
        const dz = ai.pos.z - cameraPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD2) {
          minD2 = d2;
          nearest = ai;
        }
      }
      if (nearest) {
        const dist = Math.sqrt(minD2);
        const dx = nearest.pos.x - cameraPos.x;
        const dz = nearest.pos.z - cameraPos.z;
        const nx = dx / Math.max(0.1, dist);
        const nz = dz / Math.max(0.1, dist);
        const relV = (nearest.vel.x - playerVehicle.vel.x) * nx + (nearest.vel.z - playerVehicle.vel.z) * nz;
        const doppler = Math.max(0.75, Math.min(1.35, 343 / Math.max(200, 343 + relV)));
        const aiFreq = (nearest.rpm / 60) * 1.45 * doppler;
        const aiVol = Math.pow(1 - dist / 50, 2) * 0.14;
        const pan = cameraRight ? Math.max(-1, Math.min(1, nx * cameraRight.x + nz * cameraRight.z)) : 0;

        this.sAiFreq += (aiFreq - this.sAiFreq) * lerp;
        this.sAiGain += (aiVol - this.sAiGain) * lerp;
        this.sAiPan += (pan - this.sAiPan) * lerp;
      } else {
        this.sAiGain *= Math.exp(-8 * dt);
      }
      this.aiOsc.frequency.value = Math.max(40, this.sAiFreq);
      this.aiGain.gain.value = this.sAiGain;
      if (this.aiPanner) this.aiPanner.pan.value = this.sAiPan;
    }
  }
}
