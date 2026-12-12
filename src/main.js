import * as THREE from 'three';
import { GameRenderer } from './renderer.js';
import { AssetManager, disposeHierarchy } from './assets.js';
import { buildCoastalTrack } from './tracks/coastalTrack.js';
import { buildNightTrack } from './tracks/nightTrack.js';
import { getStartingGridSlots } from './tracks/trackBuilder.js';
import { CAR_CATALOG, CarRig } from './cars.js';
import { PHYSICS_TUNING, VehiclePhysics, resolveCarCollisions } from './physics.js';
import { TrackSpeedProfile, AIDriver } from './ai.js';
import { TireVFX } from './vfx.js';
import { RacingAudioEngine } from './audio.js';
import { ShowroomCamera } from './showroom.js';
import { BestLapGhost, SessionMode, formatLapTime } from './modes.js';
import { InputController } from './input.js';

const CAMERA_MODES = ['CHASE', 'FAR', 'HOOD', 'BUMPER'];
const SETTINGS_KEY = 'gemini_racer_settings_v2';

function loadUserSettings() {
  const defaults = {
    steeringSensitivity: 'normal',
    graphicsQuality: 'auto',
    musicEnabled: true,
    sfxEnabled: true,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      steeringSensitivity: ['low', 'normal', 'sharp'].includes(parsed.steeringSensitivity)
        ? parsed.steeringSensitivity
        : 'normal',
      graphicsQuality: ['performance', 'auto', 'high'].includes(parsed.graphicsQuality)
        ? parsed.graphicsQuality
        : 'auto',
      musicEnabled: parsed.musicEnabled !== false,
      sfxEnabled: parsed.sfxEnabled !== false,
    };
  } catch {
    return defaults;
  }
}

function saveUserSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage unavailability
  }
}

class GeminiRacerApp {
  constructor() {
    this.settings = loadUserSettings();
    this.canvas = document.getElementById('game-canvas');
    this.gameRenderer = new GameRenderer(this.canvas, this.settings.graphicsQuality);
    this.assets = new AssetManager(this.gameRenderer.renderer);
    this.audio = new RacingAudioEngine();
    this.audio.setMusicEnabled(this.settings.musicEnabled);
    this.audio.setSfxEnabled(this.settings.sfxEnabled);
    this.audio.onStateChange = () => this._refreshAudioStatusUI();

    this.input = new InputController();
    this.showroomCam = new ShowroomCamera(this.gameRenderer.camera, this.canvas);
    this.vfx = new TireVFX(this.gameRenderer.renderer, this.gameRenderer.scene, this.gameRenderer.camera);

    // State
    this.appState = 'loading'; // 'loading' | 'showroom' | 'playing' | 'paused'
    this.activeTrackId = 'coastal';
    this.activeTrack = null;
    this.selectedCarIndex = 0; // Alfa Romeo Giulia Quadrifoglio hero default
    this.paintIndices = CAR_CATALOG.map((c) => c.defaultPaintIndex);
    this.cameraModeIndex = 0;

    // Live entities
    this.carEntitiesGroup = new THREE.Group();
    this.gameRenderer.scene.add(this.carEntitiesGroup);
    this.playerVehicle = null;
    this.playerRig = null;
    this.aiVehicles = [];
    this.aiRigs = [];
    this.aiDrivers = [];
    this.allVehicles = [];
    this.session = null;
    this.ghost = null;

    // Pre-allocated scratch math objects (zero per-frame GC pressure on iPhone Safari!)
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camTrauma = 0;
    this._tmpFwd = new THREE.Vector3();
    this._tmpNoseFwd = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpDesiredPos = new THREE.Vector3();
    this._tmpDesiredLook = new THREE.Vector3();
    this._tmpBasis = new THREE.Matrix4();
    this._tmpShadowFwd = new THREE.Vector3(0, 0, 1);
    this._tmpCamRight = new THREE.Vector3();

    // Fixed-timestep 120 Hz accumulator
    this.fixedDt = 1 / PHYSICS_TUNING.FIXED_HZ;
    this.accumulator = 0;
    this.elapsed = 0;
    this.lastFrameTime = performance.now();

    // Minimap geometry cache
    this.minimapBounds = null;

    this._bindUI();
    this._bindInputCallbacks();
    this._syncSettingsUI();
    this._refreshAudioStatusUI();

    const handleResize = () => {
      const w = window.visualViewport ? window.visualViewport.width : window.innerWidth;
      const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      this.gameRenderer.resize(w, h);
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', () => setTimeout(handleResize, 120));

    // Deterministic audit/debug interface
    this.auditFreeze = !!window.__AUDIT_FREEZE__;
    window.__GEMINI_RACER__ = this;
  }

  _el(id) {
    return document.getElementById(id);
  }

  _setLoading(pct, msg) {
    this._el('loading-bar-fill').style.width = `${Math.min(100, pct)}%`;
    this._el('loading-status').textContent = msg;
  }

  _showLoading(visible) {
    const el = this._el('loading-overlay');
    if (visible) {
      el.classList.remove('hidden', 'fade-out');
    } else {
      el.classList.add('fade-out');
      setTimeout(() => el.classList.add('hidden'), 440);
    }
  }

  _refreshAudioStatusUI() {
    const btn = this._el('btn-audio-status');
    const icon = this._el('audio-pill-icon');
    const txt = this._el('audio-pill-text');
    if (!btn || !icon || !txt) return;

    const mutedAll = this.audio.muted || (!this.audio.musicEnabled && !this.audio.sfxEnabled);
    if (mutedAll) {
      btn.classList.remove('audio-live');
      btn.classList.add('audio-muted');
      icon.textContent = '🔇';
      txt.textContent = 'MUTED';
    } else if (this.audio.isRunning()) {
      btn.classList.add('audio-live');
      btn.classList.remove('audio-muted');
      icon.textContent = '♪';
      txt.textContent = this.audio.musicEnabled ? 'SOUND ON' : 'SFX ON';
    } else {
      btn.classList.remove('audio-live', 'audio-muted');
      icon.textContent = '♪';
      txt.textContent = 'TAP AUDIO';
    }
  }

  _syncSettingsUI() {
    document.querySelectorAll('#setting-steer-group .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.steer === this.settings.steeringSensitivity);
    });
    document.querySelectorAll('#setting-quality-group .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.quality === this.settings.graphicsQuality);
    });
    const mBtn = this._el('btn-toggle-music');
    const sBtn = this._el('btn-toggle-sfx');
    if (mBtn) {
      mBtn.classList.toggle('active', this.settings.musicEnabled);
      mBtn.textContent = `MUSIC: ${this.settings.musicEnabled ? 'ON' : 'OFF'}`;
    }
    if (sBtn) {
      sBtn.classList.toggle('active', this.settings.sfxEnabled);
      sBtn.textContent = `ENGINE/SFX: ${this.settings.sfxEnabled ? 'ON' : 'OFF'}`;
    }
  }

  _bindUI() {
    this._el('btn-track-coastal').addEventListener('click', () => {
      this.audio.unlock();
      this.switchTrack('coastal');
    });
    this._el('btn-track-night').addEventListener('click', () => {
      this.audio.unlock();
      this.switchTrack('night');
    });

    this._el('btn-car-prev').addEventListener('click', () => {
      this.audio.unlock();
      this.selectCar(this.selectedCarIndex - 1);
    });
    this._el('btn-car-next').addEventListener('click', () => {
      this.audio.unlock();
      this.selectCar(this.selectedCarIndex + 1);
    });

    this._el('btn-start-race').addEventListener('click', () => {
      this.audio.unlock();
      this.startSession('race');
    });
    this._el('btn-start-freerun').addEventListener('click', () => {
      this.audio.unlock();
      this.startSession('freerun');
    });

    this._el('btn-audio-status').addEventListener('click', () => {
      if (!this.audio.isRunning()) {
        this.audio.setMuted(false);
        this.audio.unlock();
      } else {
        this.audio.setMuted(!this.audio.muted);
      }
      this._refreshAudioStatusUI();
    });

    this._el('btn-dismiss-portrait')?.addEventListener('click', () => {
      this.audio.unlock();
      this._el('portrait-overlay')?.classList.add('dismissed');
    });

    this._el('btn-cam').addEventListener('click', () => this.cycleCamera());
    this._el('btn-reset').addEventListener('click', () => this.resetPlayer());
    this._el('btn-pause').addEventListener('click', () => this.togglePause());

    this._el('btn-modal-resume').addEventListener('click', () => this.togglePause(false));
    this._el('btn-modal-restart').addEventListener('click', () => {
      this._el('modal-overlay').classList.add('hidden');
      this.startSession(this.session?.mode || 'race');
    });
    this._el('btn-modal-showroom').addEventListener('click', () => this.returnToShowroom());

    // Pause Menu Settings: Steering Sensitivity, Graphics Quality, Music & SFX Toggles
    document.querySelectorAll('#setting-steer-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.steer;
        this.settings.steeringSensitivity = val;
        if (this.playerVehicle) this.playerVehicle.setSteeringSensitivity(val);
        saveUserSettings(this.settings);
        this._syncSettingsUI();
      });
    });

    document.querySelectorAll('#setting-quality-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.quality;
        this.settings.graphicsQuality = val;
        this.gameRenderer.setQualityTier(val);
        saveUserSettings(this.settings);
        this._syncSettingsUI();
      });
    });

    this._el('btn-toggle-music')?.addEventListener('click', () => {
      this.audio.unlock();
      this.settings.musicEnabled = !this.settings.musicEnabled;
      this.audio.setMusicEnabled(this.settings.musicEnabled);
      saveUserSettings(this.settings);
      this._syncSettingsUI();
      this._refreshAudioStatusUI();
    });

    this._el('btn-toggle-sfx')?.addEventListener('click', () => {
      this.audio.unlock();
      this.settings.sfxEnabled = !this.settings.sfxEnabled;
      this.audio.setSfxEnabled(this.settings.sfxEnabled);
      saveUserSettings(this.settings);
      this._syncSettingsUI();
      this._refreshAudioStatusUI();
    });

    this.input.bindTouchDOM({
      steerPad: this._el('steer-pad'),
      btnLeft: this._el('btn-steer-left'),
      btnRight: this._el('btn-steer-right'),
      btnGas: this._el('btn-gas'),
      btnBrake: this._el('btn-brake'),
      btnDrift: this._el('btn-drift'),
    });

    // Bulletproof iOS Safari audio unlock on the earliest valid user gesture (touchstart/touchend/pointerdown/click)
    const unlockGesture = () => {
      this.audio.unlock();
      if (this.audio.isRunning()) {
        window.removeEventListener('touchstart', unlockGesture);
        window.removeEventListener('touchend', unlockGesture);
        window.removeEventListener('pointerdown', unlockGesture);
        window.removeEventListener('click', unlockGesture);
      }
    };
    window.addEventListener('touchstart', unlockGesture, { passive: true });
    window.addEventListener('touchend', unlockGesture, { passive: true });
    window.addEventListener('pointerdown', unlockGesture, { passive: true });
    window.addEventListener('click', unlockGesture, { passive: true });
  }

  _bindInputCallbacks() {
    this.input.callbacks.onFirstGesture = () => this.audio.unlock();
    this.input.callbacks.onCamera = () => {
      if (this.appState === 'playing') this.cycleCamera();
    };
    this.input.callbacks.onReset = () => {
      if (this.appState === 'playing') this.resetPlayer();
    };
    this.input.callbacks.onPause = () => {
      if (this.appState === 'playing' || this.appState === 'paused') this.togglePause();
    };
  }

  async init() {
    this._setLoading(12, 'Loading Studio Vehicle Manifest…');
    await this.assets.loadCarManifest();

    await this.loadTrackAndShowroom('coastal');

    this.lastFrameTime = performance.now();
    requestAnimationFrame((t) => this._loop(t));
  }

  async loadTrackAndShowroom(trackId) {
    const tStart = performance.now();
    this.appState = 'loading';
    this._showLoading(true);
    this._el('showroom-ui').classList.add('hidden');
    this._el('hud-ui').classList.add('hidden');
    this._el('modal-overlay').classList.add('hidden');

    try {
      // Cleanly dispose previous track geometry, textures & HDRI VRAM so iPhone Safari stays rock-solid!
      this._clearCars();
      this.vfx.clear();
      if (this.activeTrack) {
        this.gameRenderer.scene.remove(this.activeTrack.root);
        disposeHierarchy(this.activeTrack.root);
        this.assets.disposeTrackCaches();
        this.activeTrack = null;
      }

      this.activeTrackId = trackId;
      this._el('btn-track-coastal').classList.toggle('active', trackId === 'coastal');
      this._el('btn-track-night').classList.toggle('active', trackId === 'night');

      const heroSpec = CAR_CATALOG[this.selectedCarIndex];
      const heroEntry = this.assets.carManifest.find((m) => m.id === heroSpec.id);
      const expectedFiles = trackId === 'coastal' ? 39 : 22;
      const trackLabel =
        trackId === 'coastal'
          ? 'Streaming Sunlit Amalfi Coast & Giulia QV…'
          : 'Streaming Circuito Notturno & Giulia QV…';
      this._setLoading(14, trackLabel);
      this.assets.beginProgressBatch(expectedFiles, (frac) => {
        this._setLoading(14 + Math.round(frac * 72), trackLabel);
      });

      // Stream track assets AND selected hero car GLB in parallel (eliminates sequential wait!)
      const [track] = await Promise.all([
        trackId === 'coastal'
          ? buildCoastalTrack(this.assets, this.gameRenderer)
          : buildNightTrack(this.assets, this.gameRenderer),
        this.assets.loadGLB(`./${heroEntry.lod0.file}`),
      ]);
      this.assets.endProgressBatch();
      this.activeTrack = track;

      this.gameRenderer.scene.add(this.activeTrack.root);
      this.vfx.setTrackMood(trackId === 'night');
      this._computeMinimapBounds();

      this._setLoading(89, `Preparing ${heroSpec.name}…`);
      await this._spawnShowroomHeroCar();

      this._setLoading(95, 'Preparing Renderer…');
      this.showroomCam.setEnabled(true);
      this.showroomCam.update(0.016);
      this.gameRenderer.updateShadowFocus(this.playerVehicle.pos, this._tmpShadowFwd.set(0, 0, 1));
      await this.gameRenderer.warmUpShaders();

      this._setLoading(100, 'Ready');
      this.appState = 'showroom';
      this.audio.setMusicMode('showroom');
      this._refreshShowroomUI();
      this._el('showroom-ui').classList.remove('hidden');
      this._showLoading(false);
      console.info(`[Gemini Racer] Loaded ${trackId} showroom in ${Math.round(performance.now() - tStart)} ms`);
    } catch (err) {
      this.assets.endProgressBatch();
      console.error('Track load error:', err);
      this._setLoading(100, `Load error: ${err?.message || err}`);
    }
  }

  async switchTrack(trackId) {
    if (this.activeTrackId === trackId && this.appState === 'showroom') return;
    await this.loadTrackAndShowroom(trackId);
  }

  async selectCar(newIdx) {
    this.selectedCarIndex = ((newIdx % CAR_CATALOG.length) + CAR_CATALOG.length) % CAR_CATALOG.length;
    this._refreshShowroomUI();
    await this._spawnShowroomHeroCar();
  }

  _refreshShowroomUI() {
    const spec = CAR_CATALOG[this.selectedCarIndex];
    const pIdx = this.paintIndices[this.selectedCarIndex];
    this._el('showroom-car-brand').textContent = spec.brand.toUpperCase();
    this._el('showroom-car-name').textContent = spec.name;
    this._el('showroom-car-tagline').textContent = spec.tagline;
    this._el('showroom-car-index').textContent = `${this.selectedCarIndex + 1} / ${CAR_CATALOG.length}`;

    const swatchBox = this._el('paint-swatches');
    swatchBox.innerHTML = '';
    spec.paints.forEach((p, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `paint-swatch${idx === pIdx ? ' active' : ''}`;
      btn.style.background = p.hex;
      btn.title = p.name;
      btn.setAttribute('aria-label', p.name);
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.paintIndices[this.selectedCarIndex] = idx;
        if (this.playerRig) this.playerRig.applyPaint(idx);
        this._refreshShowroomUI();
      });
      swatchBox.appendChild(btn);
    });
    this._el('paint-name').textContent = spec.paints[pIdx].name;
  }

  _clearCars() {
    if (this.ghost) {
      this.ghost.dispose(this.gameRenderer.scene);
      this.ghost = null;
    }
    while (this.carEntitiesGroup.children.length > 0) {
      const ch = this.carEntitiesGroup.children[0];
      this.carEntitiesGroup.remove(ch);
      disposeHierarchy(ch);
    }
    this.playerVehicle = null;
    this.playerRig = null;
    this.aiVehicles = [];
    this.aiRigs = [];
    this.aiDrivers = [];
    this.allVehicles = [];
  }

  async _createCarEntity(spec, { isPlayer = false, paintIndex, loadLod1 = false, lod1Only = false } = {}) {
    const manifestEntry = this.assets.carManifest.find((m) => m.id === spec.id);
    let gltf0;
    let gltf1 = null;
    if (lod1Only) {
      // Lean high-speed rival mesh (~26K tris, ~700KB): cuts Race download & iPhone VRAM by 4x!
      gltf0 = await this.assets.loadGLB(`./${manifestEntry.lod1.file}`);
    } else if (loadLod1) {
      [gltf0, gltf1] = await Promise.all([
        this.assets.loadGLB(`./${manifestEntry.lod0.file}`),
        this.assets.loadGLB(`./${manifestEntry.lod1.file}`),
      ]);
    } else {
      gltf0 = await this.assets.loadGLB(`./${manifestEntry.lod0.file}`);
    }
    const rig = new CarRig(spec, manifestEntry, gltf0, gltf1, { isPlayer, paintIndex });
    const phys = new VehiclePhysics(spec, manifestEntry, { isPlayer });
    if (isPlayer) phys.setSteeringSensitivity(this.settings.steeringSensitivity);
    rig.setHeadlights(this.activeTrackId === 'night');
    this.carEntitiesGroup.add(rig.root);
    return { rig, phys, gltf0 };
  }

  async _spawnShowroomHeroCar() {
    this._clearCars();
    const spec = CAR_CATALOG[this.selectedCarIndex];
    const paintIdx = this.paintIndices[this.selectedCarIndex];
    const { rig, phys } = await this._createCarEntity(spec, { isPlayer: true, paintIndex: paintIdx, loadLod1: false });
    this.playerRig = rig;
    this.playerVehicle = phys;
    this.allVehicles = [phys];

    phys.placeOnTrack(this.activeTrack.spline, 26, 0);
    phys.visualSteerAngle = 0.24;
    this._syncRigPose(phys, rig, 1.0);
    this.showroomCam.setAnchor(phys.pos, phys.heading);
    this.audio.setEngineVoice(spec.engineVoice);
  }

  async startSession(mode) {
    const tStart = performance.now();
    this.appState = 'loading';
    this._showLoading(true);
    this._el('showroom-ui').classList.add('hidden');
    this._el('modal-overlay').classList.add('hidden');
    this.showroomCam.setEnabled(false);

    try {
      this._clearCars();
      this.vfx.clear();

      const playerSpec = CAR_CATALOG[this.selectedCarIndex];
      const playerPaint = this.paintIndices[this.selectedCarIndex];

      this._setLoading(28, mode === 'race' ? 'Streaming 5-Car Starting Grid…' : 'Preparing Time Trial & Best-Lap Ghost…');
      const slots = getStartingGridSlots(this.activeTrack.spline, 5);

      const playerEnt = await this._createCarEntity(playerSpec, {
        isPlayer: true,
        paintIndex: playerPaint,
        loadLod1: false,
      });
      this.playerRig = playerEnt.rig;
      this.playerVehicle = playerEnt.phys;
      this.allVehicles = [this.playerVehicle];

      if (mode === 'race') {
        const rivals = CAR_CATALOG.filter((c) => c.id !== playerSpec.id).slice(0, 4);
        const profile = new TrackSpeedProfile(this.activeTrack.spline, this.activeTrack.isWet);
        const paceTiers = [0.96, 0.93, 0.90, 0.87];
        const useLeanAi = this.gameRenderer.isMobile;

        this.playerVehicle.placeOnTrack(this.activeTrack.spline, slots[4].s, slots[4].lateral);
        this.assets.beginProgressBatch(useLeanAi ? rivals.length : rivals.length * 2, (frac) => {
          this._setLoading(36 + Math.round(frac * 54), 'Streaming Rival Grid…');
        });

        // Load all 4 AI rivals in parallel (5x faster than serial loading!)
        const aiEntities = await Promise.all(
          rivals.map((rival) =>
            this._createCarEntity(rival, {
              isPlayer: false,
              paintIndex: rival.defaultPaintIndex,
              loadLod1: !useLeanAi,
              lod1Only: useLeanAi,
            })
          )
        );
        this.assets.endProgressBatch();

        for (let i = 0; i < aiEntities.length; i++) {
          const aiEnt = aiEntities[i];
          aiEnt.phys.placeOnTrack(this.activeTrack.spline, slots[i].s, slots[i].lateral);
          const drv = new AIDriver(aiEnt.phys, profile, {
            pace: paceTiers[i],
            laneBias: (i % 2 === 0 ? -1 : 1) * 0.7,
          });
          this.aiRigs.push(aiEnt.rig);
          this.aiVehicles.push(aiEnt.phys);
          this.aiDrivers.push(drv);
          this.allVehicles.push(aiEnt.phys);
        }
      } else {
        this.playerVehicle.placeOnTrack(this.activeTrack.spline, slots[0].s, 0);
        this.ghost = new BestLapGhost(this.activeTrackId, playerSpec.id);
        this.ghost.attachGhostMesh(this.gameRenderer.scene, playerEnt.gltf0.scene);
      }

      this.session = new SessionMode(mode, 3);
      if (this.ghost && isFinite(this.ghost.bestLapSec)) {
        this.session.bestLapTime = this.ghost.bestLapSec;
      }

      this._syncRigPose(this.playerVehicle, this.playerRig, 1.0);
      for (let i = 0; i < this.aiVehicles.length; i++) {
        this._syncRigPose(this.aiVehicles[i], this.aiRigs[i], 1.0);
      }
      this._snapDrivingCamera();
      this.audio.setEngineVoice(playerSpec.engineVoice);
      this.audio.setMusicMode('race');

      this._setLoading(95, 'Starting Engine…');
      await this.gameRenderer.warmUpShaders();

      this.accumulator = 0;
      this.appState = 'playing';
      this._el('hud-ui').classList.remove('hidden');
      this._el('hud-drift-total').classList.toggle('hidden', mode !== 'freerun');
      this._showLoading(false);
      console.info(`[Gemini Racer] Started ${mode} in ${Math.round(performance.now() - tStart)} ms`);
    } catch (err) {
      this.assets.endProgressBatch();
      console.error('Session start error:', err);
      this._setLoading(100, `Session error: ${err?.message || err}`);
    }
  }

  async returnToShowroom() {
    this._el('modal-overlay').classList.add('hidden');
    this._el('hud-ui').classList.add('hidden');
    this.vfx.clear();
    await this._spawnShowroomHeroCar();
    this.showroomCam.setEnabled(true);
    this.appState = 'showroom';
    this.audio.setMusicMode('showroom');
    this._refreshShowroomUI();
    this._el('showroom-ui').classList.remove('hidden');
  }

  cycleCamera() {
    this.cameraModeIndex = (this.cameraModeIndex + 1) % CAMERA_MODES.length;
    this._el('hud-cam-label').textContent = CAMERA_MODES[this.cameraModeIndex];
  }

  resetPlayer() {
    if (!this.playerVehicle || !this.activeTrack) return;
    this.playerVehicle.resetToTrack(this.activeTrack.spline);
    this.session?.drift.reset();
    this._snapDrivingCamera();
  }

  togglePause(forceState) {
    if (this.session?.finished) return;
    const pauseNow = forceState !== undefined ? forceState : this.appState === 'playing';
    if (pauseNow) {
      this.appState = 'paused';
      this.input.resetTouch();
      this.audio.setMusicMode('paused');
      this._syncSettingsUI();
      this._el('modal-kicker').textContent = 'SESSION PAUSED';
      this._el('modal-title').textContent = this.activeTrack.name.toUpperCase();
      this._el('modal-results').classList.add('hidden');
      this._el('modal-settings').classList.remove('hidden');
      this._el('btn-modal-resume').classList.remove('hidden');
      this._el('modal-overlay').classList.remove('hidden');
    } else {
      this.appState = 'playing';
      this.audio.setMusicMode('race');
      this._el('modal-overlay').classList.add('hidden');
      this.lastFrameTime = performance.now();
    }
  }

  _showFinishModal() {
    this.input.resetTouch();
    this.audio.setMusicMode('showroom');
    const resBox = this._el('modal-results');
    resBox.innerHTML = '';
    this.session.standings.forEach((v, idx) => {
      const row = document.createElement('div');
      row.className = `result-row${v.isPlayer ? ' player' : ''}`;
      const label = v.isPlayer ? `P${idx + 1}  ${v.spec.name} (YOU)` : `P${idx + 1}  ${v.spec.name}`;
      const timeStr = v.finished
        ? formatLapTime(v.finishTime)
        : `+${Math.max(0.2, (this.playerVehicle.totalProgress - v.totalProgress) / 48).toFixed(2)}s`;
      row.innerHTML = `<span>${label}</span><span>${timeStr}</span>`;
      resBox.appendChild(row);
    });
    this._el('modal-kicker').textContent = `FINISHED P${this.session.position} OF ${this.session.totalCars}`;
    this._el('modal-title').textContent = this.session.position === 1 ? 'VICTORY' : 'RACE COMPLETE';
    this._el('btn-modal-resume').classList.add('hidden');
    this._el('modal-settings').classList.add('hidden');
    resBox.classList.remove('hidden');
    this._el('modal-overlay').classList.remove('hidden');
  }

  _syncRigPose(vehicle, rig, alpha) {
    vehicle.interpolateRender(alpha);
    rig.root.position.copy(vehicle.renderPos);

    // Zero-allocation orientation alignment to track camber/slope
    const up = vehicle.surfaceUp;
    this._tmpNoseFwd.set(Math.sin(vehicle.renderHeading), 0, Math.cos(vehicle.renderHeading));
    this._tmpRight.crossVectors(up, this._tmpNoseFwd).normalize();
    this._tmpFwd.crossVectors(this._tmpRight, up).normalize();
    this._tmpBasis.makeBasis(this._tmpRight, up, this._tmpFwd);
    rig.root.quaternion.setFromRotationMatrix(this._tmpBasis);

    rig.updateVisuals(vehicle, this.gameRenderer.camera.position, this.activeTrackId === 'night');
  }

  _snapDrivingCamera() {
    const v = this.playerVehicle;
    this._tmpFwd.set(Math.sin(v.heading), 0, Math.cos(v.heading));
    this.camPos.copy(v.pos).addScaledVector(this._tmpFwd, -6.35);
    this.camPos.y += 2.42;
    this.camLook.copy(v.pos).addScaledVector(this._tmpFwd, 9.2);
    this.camLook.y += 0.38;
  }

  _updateDrivingCamera(dt) {
    const v = this.playerVehicle;
    const mode = CAMERA_MODES[this.cameraModeIndex];
    const cam = this.gameRenderer.camera;

    const followYaw =
      v.driftState !== 'GRIP' && v.speed > 10
        ? v.velHeading + Math.sin(v.slipAngle) * 0.24
        : v.renderHeading;
    this._tmpFwd.set(Math.sin(followYaw), 0, Math.cos(followYaw));
    this._tmpNoseFwd.set(Math.sin(v.renderHeading), 0, Math.cos(v.renderHeading));
    const speedRatio = THREE.MathUtils.clamp(v.speed / 76, 0, 1);

    let targetFov;
    if (mode === 'CHASE') {
      // Balanced AAA chase framing: lifts rear diffuser & tires cleanly above bottom iPhone telemetry pill
      this._tmpDesiredPos.copy(v.renderPos).addScaledVector(this._tmpFwd, -(6.35 + speedRatio * 0.80));
      this._tmpDesiredPos.y += 2.42 - speedRatio * 0.10;
      this._tmpDesiredLook.copy(v.renderPos).addScaledVector(this._tmpFwd, 9.2);
      this._tmpDesiredLook.y += 0.38;
      targetFov = 54 + speedRatio * 14;
    } else if (mode === 'FAR') {
      this._tmpDesiredPos.copy(v.renderPos).addScaledVector(this._tmpFwd, -(7.7 + speedRatio * 0.95));
      this._tmpDesiredPos.y += 3.05;
      this._tmpDesiredLook.copy(v.renderPos).addScaledVector(this._tmpFwd, 9.2);
      this._tmpDesiredLook.y += 1.25;
      targetFov = 56 + speedRatio * 13;
    } else if (mode === 'HOOD') {
      this._tmpDesiredPos.copy(v.renderPos).addScaledVector(this._tmpNoseFwd, 0.65);
      this._tmpDesiredPos.y += v.meta.height * 0.86;
      this._tmpDesiredLook.copy(this._tmpDesiredPos).addScaledVector(this._tmpNoseFwd, 24);
      this._tmpDesiredLook.y -= 0.3;
      targetFov = 64 + speedRatio * 12;
    } else {
      this._tmpDesiredPos.copy(v.renderPos).addScaledVector(this._tmpNoseFwd, v.meta.length * 0.46);
      this._tmpDesiredPos.y += 0.62;
      this._tmpDesiredLook.copy(this._tmpDesiredPos).addScaledVector(this._tmpNoseFwd, 28);
      this._tmpDesiredLook.y -= 0.1;
      targetFov = 68 + speedRatio * 12;
    }

    if (mode === 'HOOD' || mode === 'BUMPER') {
      this.camPos.copy(this._tmpDesiredPos);
      this.camLook.copy(this._tmpDesiredLook);
    } else {
      const posSmooth = 1 - Math.exp(-10.5 * dt);
      const lookSmooth = 1 - Math.exp(-13.5 * dt);
      this.camPos.lerp(this._tmpDesiredPos, posSmooth);
      this.camLook.lerp(this._tmpDesiredLook, lookSmooth);
    }

    if (v.impactImpulse > 0.1) this.camTrauma = Math.min(1.0, this.camTrauma + v.impactImpulse * 0.85);
    if (v.onKerb && v.speed > 10) this.camTrauma = Math.max(this.camTrauma, 0.16);
    this.camTrauma = Math.max(0, this.camTrauma - dt * 2.4);
    const shake = this.camTrauma * this.camTrauma * 0.22;

    cam.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake,
      this.camPos.y + (Math.random() - 0.5) * shake * 0.8,
      this.camPos.z + (Math.random() - 0.5) * shake
    );
    cam.fov += (targetFov - cam.fov) * Math.min(1, 7.5 * dt);
    cam.updateProjectionMatrix();
    cam.lookAt(this.camLook);
  }

  _computeMinimapBounds() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of this.activeTrack.spline.samples) {
      if (s.pos.x < minX) minX = s.pos.x;
      if (s.pos.x > maxX) maxX = s.pos.x;
      if (s.pos.z < minZ) minZ = s.pos.z;
      if (s.pos.z > maxZ) maxZ = s.pos.z;
    }
    this.minimapBounds = { minX, maxX, minZ, maxZ };
  }

  _drawMinimap() {
    const c = this._el('minimap-canvas');
    if (!c || !this.minimapBounds || c.offsetParent === null) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height, pad = 14;
    ctx.clearRect(0, 0, W, H);

    const b = this.minimapBounds;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const scale = (W - pad * 2) / Math.max(1, span);
    const offX = (W - (b.maxX - b.minX) * scale) * 0.5;
    const offY = (H - (b.maxZ - b.minZ) * scale) * 0.5;
    const toMap = (x, z) => [offX + (x - b.minX) * scale, offY + (z - b.minZ) * scale];

    ctx.beginPath();
    const smps = this.activeTrack.spline.samples;
    for (let i = 0; i < smps.length; i += 6) {
      const [mx, my] = toMap(smps[i].pos.x, smps[i].pos.z);
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.48)';
    ctx.lineWidth = 4;
    ctx.stroke();

    for (const ai of this.aiVehicles) {
      const [mx, my] = toMap(ai.pos.x, ai.pos.z);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(mx, my, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.playerVehicle) {
      const [px, py] = toMap(this.playerVehicle.pos.x, this.playerVehicle.pos.z);
      ctx.fillStyle = '#ff2436';
      ctx.beginPath();
      ctx.arc(px, py, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  _updateHUD(countdownText) {
    const v = this.playerVehicle;
    const s = this.session;
    if (!v || !s) return;

    this._el('hud-speed').textContent = Math.round(v.getSpeedKmh());
    this._el('hud-gear').textContent = v.gear === -1 ? 'R' : String(v.gear);
    const rpmNorm = THREE.MathUtils.clamp((v.rpm - v.spec.idleRpm) / (v.spec.redlineRpm - v.spec.idleRpm), 0, 1);
    const fill = this._el('tach-fill');
    if (fill) {
      fill.style.width = `${Math.max(4, rpmNorm * 100).toFixed(1)}%`;
    }

    if (s.mode === 'race') {
      this._el('hud-stat-label').textContent = 'POSITION';
      this._el('hud-stat-value').innerHTML = `${s.position}<span class="hud-slash">/${s.totalCars}</span>`;
      this._el('hud-lap').textContent = `${Math.min(v.lap, s.totalLaps)} / ${s.totalLaps}`;
    } else {
      this._el('hud-stat-label').textContent = 'DRIFT SCORE';
      this._el('hud-stat-value').textContent = s.drift.totalScore.toLocaleString();
      this._el('hud-lap').textContent = `LAP ${v.lap}`;
      this._el('hud-drift-total').textContent = `DRIFT ${s.drift.totalScore.toLocaleString()}`;
    }

    this._el('hud-time').textContent = formatLapTime(s.currentLapTime);
    this._el('hud-best').textContent = formatLapTime(s.bestLapTime);

    const driftEl = this._el('drift-banner');
    if (s.drift.isDrifting && s.drift.activePoints > 15) {
      driftEl.classList.remove('hidden');
      this._el('drift-state-label').textContent = v.driftState === 'FLICK_TRANSITION' ? 'FLICK CHAIN' : 'DRIFT';
      this._el('drift-angle-val').textContent = `${Math.round(Math.abs(v.getSlipAngleDeg()))}°`;
      this._el('drift-mult-val').textContent = `${s.drift.multiplier.toFixed(1)}×`;
      this._el('drift-pts-val').textContent = Math.round(s.drift.activePoints).toLocaleString();
    } else {
      driftEl.classList.add('hidden');
    }

    const flashEl = this._el('drift-flash');
    if (s.drift.statusFlashTimer > 0 && s.drift.statusFlash) {
      flashEl.classList.remove('hidden');
      flashEl.textContent = s.drift.statusFlash;
    } else {
      flashEl.classList.add('hidden');
    }

    const cdEl = this._el('countdown-banner');
    if (countdownText) {
      cdEl.classList.remove('hidden');
      cdEl.textContent = countdownText;
    } else {
      cdEl.classList.add('hidden');
    }

    this._drawMinimap();
  }

  renderAuditFrame() {
    this.gameRenderer.render();
    if (this.appState === 'playing') {
      this.vfx.renderComposite(this.gameRenderer.renderTarget.depthTexture);
    }
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    if (this.auditFreeze) return;
    const frameMs = now - this.lastFrameTime;
    this.lastFrameTime = now;
    const dt = Math.min(0.05, Math.max(0.001, frameMs / 1000));
    this.elapsed += dt;

    if (this.appState === 'showroom' && this.activeTrack && this.playerVehicle) {
      this.activeTrack.update(dt, this.elapsed, this.playerVehicle.pos);
      this.showroomCam.update(dt);
      this.gameRenderer.updateShadowFocus(this.playerVehicle.pos, this._tmpShadowFwd.set(0, 0, 1));
      this.audio.update(dt, this.playerVehicle, null, this.gameRenderer.camera.position, null, false);
      this.gameRenderer.render();
      return;
    }

    if (this.appState === 'playing' && this.activeTrack && this.playerVehicle) {
      this.gameRenderer.updateAdaptiveScale(frameMs);

      const playerControls = this.session.started
        ? this.input.read()
        : { steer: 0, throttle: this.input.read().throttle * 0.45, brake: 1, handbrake: 0, noReverse: true };

      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= this.fixedDt && steps < 6) {
        for (const v of this.allVehicles) v.capturePrevState();

        this.playerVehicle.step(this.fixedDt, playerControls, this.activeTrack);
        for (let i = 0; i < this.aiVehicles.length; i++) {
          const aiCtrl = this.aiDrivers[i].computeControls(this.fixedDt, this.allVehicles, this.activeTrack, this.session.started);
          this.aiVehicles[i].step(this.fixedDt, aiCtrl, this.activeTrack);
        }

        if (this.allVehicles.length > 1) {
          resolveCarCollisions(this.allVehicles);
        }

        this.accumulator -= this.fixedDt;
        steps++;
      }

      const alpha = THREE.MathUtils.clamp(this.accumulator / this.fixedDt, 0, 1);

      this._syncRigPose(this.playerVehicle, this.playerRig, alpha);
      this.playerRig.root.updateMatrixWorld(true);
      this._tmpRight.set(Math.cos(this.playerVehicle.renderHeading), 0, -Math.sin(this.playerVehicle.renderHeading));
      this.vfx.emitSkidAndSmoke(
        'player',
        this.playerRig.getWheelWorldPositions(),
        this._tmpRight,
        this.playerVehicle.rearSlipIntensity,
        this.playerVehicle.frontSlipIntensity,
        this.playerVehicle.speed,
        dt
      );

      for (let i = 0; i < this.aiVehicles.length; i++) {
        this._syncRigPose(this.aiVehicles[i], this.aiRigs[i], alpha);
        if (this.aiVehicles[i].rearSlipIntensity > 0.3) {
          this.aiRigs[i].root.updateMatrixWorld(true);
          this._tmpRight.set(Math.cos(this.aiVehicles[i].renderHeading), 0, -Math.sin(this.aiVehicles[i].renderHeading));
          this.vfx.emitSkidAndSmoke(
            `ai_${i}`,
            this.aiRigs[i].getWheelWorldPositions(),
            this._tmpRight,
            this.aiVehicles[i].rearSlipIntensity,
            this.aiVehicles[i].frontSlipIntensity,
            this.aiVehicles[i].speed,
            dt
          );
        }
      }

      this.vfx.update(dt);
      const wasFinished = this.session.finished;
      const { countdownText } = this.session.update(
        dt,
        this.playerVehicle,
        this.allVehicles,
        this.activeTrack,
        this.audio,
        this.ghost
      );
      if (!wasFinished && this.session.finished) {
        this._showFinishModal();
      }

      this.activeTrack.update(dt, this.elapsed, this.playerVehicle.renderPos);
      this._updateDrivingCamera(dt);

      this._tmpShadowFwd.set(Math.sin(this.playerVehicle.renderHeading), 0, Math.cos(this.playerVehicle.renderHeading));
      this.gameRenderer.updateShadowFocus(this.playerVehicle.renderPos, this._tmpShadowFwd);

      this._tmpCamRight.set(1, 0, 0).applyQuaternion(this.gameRenderer.camera.quaternion);
      this.audio.update(dt, this.playerVehicle, this.aiVehicles, this.gameRenderer.camera.position, this._tmpCamRight, true);

      this._updateHUD(countdownText);

      this.gameRenderer.render();
      this.vfx.renderComposite(this.gameRenderer.renderTarget.depthTexture);
      return;
    }

    if (this.appState === 'paused') {
      this.audio.update(dt, this.playerVehicle, null, this.gameRenderer.camera.position, null, false);
      this.gameRenderer.render();
    }
  }
}

const app = new GeminiRacerApp();
app.init().catch((err) => {
  console.error('Gemini Racer boot error:', err);
  const st = document.getElementById('loading-status');
  if (st) st.textContent = `Initialization error: ${err.message}`;
});
