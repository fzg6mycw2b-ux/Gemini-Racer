/**
 * Procedural Multi-Cylinder Web Audio Engine + Dual-Theme Motorsport Soundtrack Suite.
 * - Distinct harmonic engine voices per cylinder layout (90° TT V6, Flat-6, V10, Supercharged V8, NA V8, Hybrid TT V8)
 * - Turbo spool whistle + blow-off valve flutter, supercharger whine, exhaust overrun pops
 * - Slip-reactive dual-resonator tire screech, 3D kerb rumble, off-road gravel noise, impacts, Doppler AI cars
 * - Dual-Theme Motorsport Soundtrack:
 *     * 'showroom' -> "Riviera Lounge" (96 BPM lush GT-style Rhodes chords, warm bass & brushed groove)
 *     * 'race'     -> "Apex Pulse" (126 BPM driving synthwave motorsport groove with automatic engine ducking)
 * - Bulletproof iOS Safari unlock (AudioContext + silent HTML5 <audio playsinline> WAV unlock on first gesture)
 * - WebKit-safe: smooths continuous engine/SFX parameters in JS directly to AudioParam.value
 */

// 1-sample silent PCM WAV data URI for reliable iOS Safari audio-session activation
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const ENGINE_PROFILES = {
  v6_tt: { mults: [1.5, 3.0, 4.5, 0.75], types: ['sawtooth', 'triangle', 'sawtooth', 'sine'], drive: 2.8, formant: 420, pitchScale: 1.0 },
  flat6: { mults: [1.5, 3.0, 6.0, 2.25], types: ['sawtooth', 'sawtooth', 'triangle', 'sine'], drive: 3.1, formant: 620, pitchScale: 1.06 },
  v10: { mults: [2.5, 5.0, 1.25, 3.75], types: ['sawtooth', 'sawtooth', 'triangle', 'sine'], drive: 3.4, formant: 760, pitchScale: 1.12 },
  v8_sc: { mults: [1.0, 2.0, 0.5, 3.0], types: ['sawtooth', 'square', 'triangle', 'sawtooth'], drive: 3.2, formant: 320, pitchScale: 0.92 },
  v8_na: { mults: [1.0, 2.0, 0.5, 2.5], types: ['sawtooth', 'sawtooth', 'triangle', 'sine'], drive: 2.9, formant: 360, pitchScale: 0.95 },
  v8_tt_hybrid: { mults: [2.0, 4.0, 1.0, 6.0], types: ['sawtooth', 'triangle', 'sawtooth', 'sine'], drive: 3.0, formant: 680, pitchScale: 1.08 },
};

function midiToHz(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function makeDistortionCurve(amount) {
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

// --- Soundtrack Musical Score Data ---
// Showroom ("Riviera Lounge", 96 BPM, 4-bar lush Mediterranean maj9 progression)
const LOUNGE_CHORDS = [
  [53, 57, 60, 64, 67], // Fmaj9
  [52, 55, 59, 62, 67], // Em7(add11)
  [50, 53, 57, 60, 64], // Dm9
  [48, 52, 55, 59, 62], // Cmaj9
];
const LOUNGE_BASS = [41, 40, 38, 36]; // F2, E2, D2, C2

// Race ("Apex Pulse", 126 BPM, driving D-minor motorsport synthwave progression: Dm -> Bb -> F -> C)
const RACE_ROOTS = [38, 34, 41, 36]; // D2, Bb1, F2, C2
const RACE_CHORDS = [
  [62, 65, 69, 72], // Dm7
  [58, 62, 65, 69], // Bbmaj7
  [60, 65, 69, 72], // Fadd9
  [60, 64, 67, 71], // Cmaj7
];
const RACE_LEAD_PATTERN = [
  74, 0, 77, 0, 81, 0, 79, 77, 74, 0, 72, 0, 74, 0, 0, 0,
  70, 0, 74, 0, 77, 0, 76, 74, 72, 0, 74, 0, 77, 0, 0, 0,
  77, 0, 81, 0, 84, 0, 81, 79, 77, 0, 74, 0, 76, 0, 79, 0,
  76, 0, 79, 0, 84, 0, 83, 79, 76, 0, 74, 0, 72, 0, 0, 0,
];

export class RacingAudioEngine {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.htmlAudioUnlocked = false;
    this.musicEnabled = true;
    this.sfxEnabled = true;
    this.muted = false;
    this.activeVoice = 'v6_tt';
    this.musicMode = 'showroom'; // 'showroom' | 'race' | 'paused'
    this.onStateChange = null;

    // Soundtrack lookahead step sequencer state
    this.seqStep = 0;
    this.nextStepTime = 0;
    this.sMusicDuck = 1.0;

    // JS-smoothed SFX/engine parameters (WebKit AudioParam-safe)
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

  isRunning() {
    return !!(this.unlocked && this.ctx && this.ctx.state === 'running');
  }

  _notifyState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        unlocked: this.unlocked,
        running: this.isRunning(),
        muted: this.muted,
        musicEnabled: this.musicEnabled,
        sfxEnabled: this.sfxEnabled,
      });
    }
  }

  /**
   * Bulletproof iOS Safari audio unlock:
   * Invoked on touchstart / touchend / pointerdown / click / keydown.
   * Activates WebKit playback via silent HTML5 <audio playsinline> + Web Audio buffer + ctx.resume().
   */
  unlock() {
    // 1. Silent HTML5 <audio playsinline> unlock for iOS Safari hardware audio session
    if (!this.htmlAudioUnlocked && typeof document !== 'undefined') {
      try {
        const a = document.createElement('audio');
        a.setAttribute('playsinline', '');
        a.setAttribute('webkit-playsinline', '');
        a.src = SILENT_WAV_DATA_URI;
        a.volume = 0.001;
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            this.htmlAudioUnlocked = true;
          }).catch(() => {});
        }
      } catch {
        // Ignore in headless environments
      }
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this._buildGraph();
        this.unlocked = true;
        this.nextStepTime = this.ctx.currentTime + 0.08;
        this.ctx.onstatechange = () => this._notifyState();
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx
        .resume()
        .then(() => {
          this.nextStepTime = Math.max(this.nextStepTime, this.ctx.currentTime + 0.05);
          this._notifyState();
        })
        .catch(() => {});
    }

    // Play a 1-sample silent buffer immediately inside the user gesture to guarantee iOS unlock
    try {
      const b = this.ctx.createBuffer(1, 1, 22050);
      const src = this.ctx.createBufferSource();
      src.buffer = b;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // Ignore
    }

    this._syncBusGains();
    this._notifyState();
  }

  setMuted(m) {
    this.muted = !!m;
    this._syncBusGains();
    this._notifyState();
  }

  setMusicEnabled(flag) {
    this.musicEnabled = !!flag;
    this._syncBusGains();
    this._notifyState();
  }

  setSfxEnabled(flag) {
    this.sfxEnabled = !!flag;
    this._syncBusGains();
    this._notifyState();
  }

  setMusicMode(mode) {
    if (this.musicMode === mode) return;
    this.musicMode = mode;
    this.seqStep = 0;
    if (this.ctx) {
      this.nextStepTime = this.ctx.currentTime + 0.08;
    }
    this._syncBusGains();
  }

  _syncBusGains() {
    if (!this.masterGain) return;
    this.masterGain.gain.value = this.muted ? 0 : 0.48;
    if (this.sfxBus) {
      this.sfxBus.gain.value = this.sfxEnabled ? 1.0 : 0.0;
    }
    if (this.musicBus) {
      const modeMult = this.musicMode === 'paused' ? 0.28 : this.musicMode === 'showroom' ? 0.85 : 0.78;
      this.musicBus.gain.value = this.musicEnabled ? modeMult * this.sMusicDuck : 0.0;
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

    // Master limiter + volume keeps iPhone speakers punchy & distortion-free
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 6;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.14;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.48;
    this.masterGain.connect(this.compressor);
    this.compressor.connect(ctx.destination);

    // Separate SFX & Music buses for independent Pause Menu toggles + dynamic engine ducking
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxEnabled ? 1.0 : 0.0;
    this.sfxBus.connect(this.masterGain);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicEnabled ? 0.85 : 0.0;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 9200;
    this.musicBus.connect(this.musicFilter);
    this.musicFilter.connect(this.masterGain);

    // 1. Shared White Noise Buffer (tire screech, BOV, offroad gravel, wind, percussion, impacts)
    const noiseLen = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const ch = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) ch[i] = Math.random() * 2 - 1;

    // 2. Player Multi-Cylinder Engine Chain
    const prof = ENGINE_PROFILES[this.activeVoice];
    this.engMix = ctx.createGain();
    this.engMix.gain.value = 0.36;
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
    this.engGain.connect(this.sfxBus);

    // 3. Turbocharger Spool / Supercharger Whine Oscillator
    this.inductionOsc = ctx.createOscillator();
    this.inductionOsc.type = 'sine';
    this.inductionOsc.frequency.value = 1800;
    this.inductionGain = ctx.createGain();
    this.inductionGain.gain.value = 0;
    this.inductionOsc.connect(this.inductionGain);
    this.inductionGain.connect(this.sfxBus);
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
    this.bovGain.connect(this.sfxBus);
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
    this.tireGain.connect(this.sfxBus);
    tireSrc.start();

    // 6. Kerb Rumble
    this.kerbOsc = ctx.createOscillator();
    this.kerbOsc.type = 'triangle';
    this.kerbOsc.frequency.value = 44;
    this.kerbGain = ctx.createGain();
    this.kerbGain.gain.value = 0;
    this.kerbOsc.connect(this.kerbGain);
    this.kerbGain.connect(this.sfxBus);
    this.kerbOsc.start();

    // 7. Off-Road Gravel & High-Speed Wind Noise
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
    this.offroadGain.connect(this.sfxBus);
    envSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.sfxBus);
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
      this.aiPanner.connect(this.sfxBus);
    } else {
      this.aiGain.connect(this.sfxBus);
    }
    this.aiOsc.start();
  }

  // =========================================================================
  //  DUAL-THEME PROCEDURAL MOTORSPORT SOUNDTRACK SYNTHESIZER
  // =========================================================================
  _trigNote(time, freq, dur, { type = 'triangle', gain = 0.12, attack = 0.012, cutoff = 2800, detune = 0 } = {}) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (detune) osc.detune.setValueAtTime(detune, time);

    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(cutoff, time);
    flt.frequency.exponentialRampToValueAtTime(Math.max(260, cutoff * 0.32), time + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gain, time + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(flt);
    flt.connect(g);
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  _trigKick(time, punch = 0.34) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(138, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(punch, time);
    g.gain.exponentialRampToValueAtTime(0.0008, time + 0.24);
    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  _trigSnare(time, level = 0.18) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650, time);
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.musicBus);
    src.start(time);
    src.stop(time + 0.15);
  }

  _trigHat(time, open = false, level = 0.065) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(7200, time);
    const dur = open ? 0.14 : 0.045;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, time);
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicBus);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  _scheduleMusicStep(step, time) {
    if (!this.musicEnabled || this.muted) return;

    if (this.musicMode === 'showroom' || this.musicMode === 'paused') {
      // "Riviera Lounge" — 96 BPM (16th note = 0.15625s), Gran Turismo sunlit Mediterranean jazz-lounge feel
      const bar = Math.floor(step / 16) % LOUNGE_CHORDS.length;
      const beatStep = step % 16;
      const chord = LOUNGE_CHORDS[bar];
      const bassMidi = LOUNGE_BASS[bar];

      // Lush Rhodes maj9 chord swell on beat 1 and gentle syncopated stab on beat 3.5
      if (beatStep === 0 || beatStep === 10) {
        const dur = beatStep === 0 ? 1.55 : 0.85;
        const amp = beatStep === 0 ? 0.055 : 0.036;
        for (let i = 0; i < chord.length; i++) {
          this._trigNote(time + i * 0.014, midiToHz(chord[i]), dur, {
            type: 'triangle',
            gain: amp,
            attack: 0.025,
            cutoff: 2100,
            detune: (i - 2) * 3,
          });
        }
      }
      // Warm smooth lounge bassline
      if (beatStep === 0 || beatStep === 6 || beatStep === 10 || beatStep === 14) {
        const note = beatStep === 14 ? bassMidi + 7 : bassMidi;
        this._trigNote(time, midiToHz(note), 0.42, { type: 'sine', gain: 0.17, attack: 0.015, cutoff: 420 });
      }
      // Sparkling arpeggiated Rhodes bell accent
      if (beatStep === 4 || beatStep === 8 || beatStep === 12) {
        const note = chord[(beatStep / 4 + bar) % chord.length] + 12;
        this._trigNote(time, midiToHz(note), 0.38, { type: 'sine', gain: 0.042, attack: 0.008, cutoff: 3400 });
      }
      // Subtle brushed lounge groove
      if (beatStep === 0 || beatStep === 10) this._trigKick(time, 0.15);
      if (beatStep % 2 === 0) this._trigHat(time, beatStep === 14, beatStep % 4 === 2 ? 0.032 : 0.018);
      if (beatStep === 4 || beatStep === 12) this._trigSnare(time, 0.045);
    } else {
      // "Apex Pulse" — 126 BPM (16th note = 0.119s), high-energy modern motorsport synthwave groove!
      const bar = Math.floor(step / 16) % RACE_ROOTS.length;
      const beatStep = step % 16;
      const root = RACE_ROOTS[bar];
      const chord = RACE_CHORDS[bar];

      // Four-on-the-floor punchy kick + driving snare on 2 & 4
      if (beatStep % 4 === 0) this._trigKick(time, 0.28);
      if (beatStep === 4 || beatStep === 12) this._trigSnare(time, 0.14);
      // Crisp driving 16th hi-hats with upbeat open hat
      this._trigHat(time, beatStep % 4 === 2, beatStep % 4 === 2 ? 0.058 : 0.025);

      // Pulsing 16th-note analog motorsport synth bass (octave pump)
      const bassNote = beatStep % 2 === 1 ? root + 12 : root;
      this._trigNote(time, midiToHz(bassNote), 0.11, {
        type: 'sawtooth',
        gain: beatStep % 4 === 0 ? 0.11 : 0.085,
        attack: 0.005,
        cutoff: beatStep % 4 === 2 ? 1250 : 760,
      });

      // Wide atmospheric synth pad chord on downbeat of each bar
      if (beatStep === 0) {
        for (let i = 0; i < chord.length; i++) {
          this._trigNote(time, midiToHz(chord[i]), 1.75, {
            type: 'sawtooth',
            gain: 0.026,
            attack: 0.04,
            cutoff: 1650,
            detune: (i - 1.5) * 7,
          });
        }
      }

      // Soaring melodic synth lead hook
      const leadMidi = RACE_LEAD_PATTERN[step % RACE_LEAD_PATTERN.length];
      if (leadMidi > 0) {
        this._trigNote(time, midiToHz(leadMidi), 0.22, {
          type: 'triangle',
          gain: 0.068,
          attack: 0.008,
          cutoff: 3600,
          detune: 4,
        });
      }
    }
  }

  _updateMusicSequencer(dt, engineLoad, screech) {
    if (!this.unlocked || !this.ctx || this.ctx.state !== 'running') return;

    // Smooth dynamic ducking: keep music full in showroom, gently duck under high-RPM roar during driving
    const targetDuck =
      this.musicMode === 'race'
        ? Math.max(0.58, 1.0 - engineLoad * 0.28 - screech * 0.18)
        : 1.0;
    this.sMusicDuck += (targetDuck - this.sMusicDuck) * Math.min(1, 5 * dt);
    this._syncBusGains();

    if (!this.musicEnabled || this.muted) {
      this.nextStepTime = this.ctx.currentTime + 0.08;
      return;
    }

    const bpm = this.musicMode === 'race' ? 126 : 96;
    const stepDur = 60 / bpm / 4; // 16th-note step duration
    const now = this.ctx.currentTime;

    // Prevent catch-up burst if tab was backgrounded
    if (this.nextStepTime < now - 0.25) {
      this.nextStepTime = now + 0.04;
    }

    const lookahead = 0.14;
    while (this.nextStepTime < now + lookahead) {
      this._scheduleMusicStep(this.seqStep, this.nextStepTime);
      this.seqStep = (this.seqStep + 1) % 64;
      this.nextStepTime += stepDur;
    }
  }

  playImpact(severity) {
    if (!this.unlocked || this.muted || !this.sfxEnabled || severity < 0.1) return;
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
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  playExhaustPop() {
    if (!this.unlocked || this.muted || !this.sfxEnabled) return;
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
    g.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.09);
  }

  playCountdownBeep(isGo) {
    if (!this.unlocked || this.muted || !this.sfxEnabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = isGo ? 880 : 440;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.35 : 0.14));
    osc.connect(g);
    g.connect(this.sfxBus);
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
      this._updateMusicSequencer(dt, 0, 0);
      return;
    }

    const lerp = Math.min(1, 16 * dt);
    const sp = playerVehicle.spec;
    const prof = ENGINE_PROFILES[this.activeVoice] || ENGINE_PROFILES.v6_tt;

    this.sRpm += (playerVehicle.rpm - this.sRpm) * lerp;
    const targetLoad = 0.25 + playerVehicle.throttle * 0.75;
    this.sLoad += (targetLoad - this.sLoad) * lerp;
    this.sTurbo += (playerVehicle.turboBoost - this.sTurbo) * Math.min(1, 10 * dt);

    const baseHz = Math.max(22, (this.sRpm / 60) * 0.55 * prof.pitchScale);
    for (let i = 0; i < 4; i++) {
      this.engOscs[i].frequency.value = baseHz * prof.mults[i];
    }

    const rpmFrac = Math.min(1, (this.sRpm - sp.idleRpm) / (sp.redlineRpm - sp.idleRpm));
    this.engFilter1.frequency.value = 340 + rpmFrac * 2400 + this.sLoad * 1200;
    this.engFormant.frequency.value = prof.formant * (0.75 + rpmFrac * 0.9);
    this.engGain.gain.value = 0.16 + this.sLoad * 0.22 + rpmFrac * 0.10;

    if (sp.aspiration === 'supercharger') {
      this.inductionOsc.frequency.value = 1200 + rpmFrac * 4200;
      this.inductionGain.gain.value = this.sTurbo * 0.085;
    } else if (sp.aspiration === 'twin_turbo') {
      this.inductionOsc.frequency.value = 2100 + this.sTurbo * 3600;
      this.inductionGain.gain.value = this.sTurbo * 0.048;
    } else {
      this.inductionGain.gain.value = 0;
    }

    if (playerVehicle.bovTrigger > 0.4) {
      this.bovEnv = Math.max(this.bovEnv, playerVehicle.bovTrigger);
    }
    this.bovEnv = Math.max(0, this.bovEnv - dt * 3.4);
    const flutter = 0.55 + 0.45 * Math.sin(this.bovEnv * 44);
    this.bovGain.gain.value = this.bovEnv * flutter * 0.14;

    this.popCooldown = Math.max(0, this.popCooldown - dt);
    if (playerVehicle.overrunPop > 0.5 && this.popCooldown <= 0) {
      this.playExhaustPop();
      setTimeout(() => this.playExhaustPop(), 95);
      this.popCooldown = 0.55;
    }

    const slipRaw = Math.max(playerVehicle.rearSlipIntensity, playerVehicle.frontSlipIntensity);
    const targetScreech = playerVehicle.speed > 5 ? Math.max(0, (slipRaw - 0.22) * 1.25) : 0;
    this.sScreech += (targetScreech - this.sScreech) * Math.min(1, 14 * dt);
    this.tireBand1.frequency.value = 980 + this.sScreech * 380 + Math.min(400, playerVehicle.speed * 5);
    this.tireBand2.frequency.value = 2150 + this.sScreech * 550;
    this.tireGain.gain.value = Math.min(0.24, this.sScreech * 0.24);

    const kerbTarget = playerVehicle.onKerb && playerVehicle.speed > 4 ? Math.min(1, playerVehicle.speed / 35) : 0;
    this.sKerb += (kerbTarget - this.sKerb) * Math.min(1, 20 * dt);
    this.kerbOsc.frequency.value = 28 + playerVehicle.speed * 1.1;
    this.kerbGain.gain.value = this.sKerb * 0.16;

    const offTarget = playerVehicle.offRoad && playerVehicle.speed > 3 ? Math.min(1, playerVehicle.speed / 30) : 0;
    this.sOffroad += (offTarget - this.sOffroad) * Math.min(1, 12 * dt);
    this.offroadGain.gain.value = this.sOffroad * 0.18;

    const windTarget = Math.max(0, (playerVehicle.speed - 25) / 65);
    this.sWind += (windTarget - this.sWind) * Math.min(1, 6 * dt);
    this.windFilter.frequency.value = 280 + this.sWind * 1100;
    this.windGain.gain.value = this.sWind * 0.09;

    if (playerVehicle.impactImpulse > 0.14) {
      this.playImpact(playerVehicle.impactImpulse);
    }

    if (aiVehicles && aiVehicles.length && cameraPos) {
      let nearest = null;
      let minD2 = 2500;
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

    this._updateMusicSequencer(dt, this.sLoad * (0.4 + 0.6 * rpmFrac), this.sScreech);
  }
}
