import * as THREE from 'three';
import { GameRenderer } from './renderer.js';
import { AssetManager, disposeHierarchy } from './assets.js';
import { buildCoastalTrack } from './tracks/coastalTrack.js';
import { buildNightTrack } from './tracks/nightTrack.js';
import { getStartingGridSlots } from './tracks/trackBuilder.js';
import { CAR_CATALOG, CarRig, getCarSpec } from './cars.js';
import { PHYSICS_TUNING, VehiclePhysics, resolveCarCollisions } from './physics.js';
import { TrackSpeedProfile, AIDriver } from './ai.js';
import { TireVFX } from './vfx.js';
import { RacingAudioEngine } from './audio.js';
import { ShowroomCamera } from './showroom.js';
import { BestLapGhost, SessionMode, formatLapTime } from './modes.js';
import { InputController } from './input.js';

const CAMERA_MODES = ['CHASE', 'FAR', 'HOOD', 'BUMPER'];

class GeminiRacerApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.gameRenderer = new GameRenderer(this.canvas);
    this.assets = new AssetManager(this.gameRenderer.renderer);
    this.audio = new RacingAudioEngine();
    this.input = new InputController();
    this.showroomCam = new ShowroomCamera(this.gameRenderer.camera, this.canvas);
    this.vfx = new TireVFX(this.gameRenderer.renderer, this.gameRenderer.scene, this.gameRenderer.camera);

    // State
    this.appState = 'loading'; // 'loading' | 'showroom' | 'playing' | 'paused'
    this.activeTrackId = 'coastal';
    this.activeTrack = null;
    this.selectedCarIndex = 0; // Alfa Romeo Giulia Quadrifoglio default hero!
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

    // Camera dynamics
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camTrauma = 0;

    // Fixed-timestep 120 Hz accumulator
    this.fixedDt = 1 / PHYSICS_TUNING.FIXED_HZ;
    this.accumulator = 0;
    this.elapsed = 0;
    this.lastFrameTime = performance.now();

    // Minimap geometry cache
    this.minimapBounds = null;

    this._bindUI();
    this._bindInputCallbacks();
    window.addEventListener('resize', () => this.gameRenderer.resize(window.innerWidth, window.innerHeight));

    // Expose clean deterministic audit/debug interface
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
      setTimeout(() => el.classList.add('hidden'), 460);
    }
  }

  _bindUI() {
    this._el('btn-track-coastal').addEventListener('click', () => this.switchTrack('coastal'));
    this._el('btn-track-night').addEventListener('click', () => this.switchTrack('night'));

    this._el('btn-car-prev').addEventListener('click', () => this.selectCar(this.selectedCarIndex - 1));
    this._el('btn-car-next').addEventListener('click', () => this.selectCar(this.selectedCarIndex + 1));

    this._el('btn-start-race').addEventListener('click', () => {
      this.audio.unlock();
      this.startSession('race');
    });
    this._el('btn-start-freerun').addEventListener('click', () => {
      this.audio.unlock();
      this.startSession('freerun');
    });

    this._el('btn-mute-showroom').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.setMuted(!this.audio.muted);
      this._el('btn-mute-showroom').textContent = this.audio.muted ? '🔇' : '🔊';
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

    this.input.bindTouchDOM({
      steerPad: this._el('steer-pad'),
      btnLeft: this._el('btn-steer-left'),
      btnRight: this._el('btn-steer-right'),
      btnGas: this._el('btn-gas'),
      btnBrake: this._el('btn-brake'),
      btnDrift: this._el('btn-drift'),
    });

    // Unlock audio cleanly on any first touch anywhere
    const unlockOnce = () => {
      this.audio.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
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
    this.appState = 'loading';
    this._showLoading(true);
    this._el('showroom-ui').classList.add('hidden');
    this._el('hud-ui').classList.add('hidden');
    this._el('modal-overlay').classList.add('hidden');

    // Cleanly dispose previous track & vehicles
    this._clearCars();
    this.vfx.clear();
    if (this.activeTrack) {
      this.gameRenderer.scene.remove(this.activeTrack.root);
      disposeHierarchy(this.activeTrack.root);
      this.activeTrack = null;
    }

    this.activeTrackId = trackId;
    this._el('btn-track-coastal').classList.toggle('active', trackId === 'coastal');
    this._el('btn-track-night').classList.toggle('active', trackId === 'night');

    this._setLoading(36, trackId === 'coastal' ? "Streaming Amalfi Coast HDRI & Foliage…" : 'Streaming Night Street HDRI & Wet Puddles…');
    this.activeTrack =
      trackId === 'coastal'
        ? await buildCoastalTrack(this.assets, this.gameRenderer)
        : await buildNightTrack(this.assets, this.gameRenderer);

    this.gameRenderer.scene.add(this.activeTrack.root);
    this.vfx.setTrackMood(trackId === 'night');
    this._computeMinimapBounds();

    this._setLoading(72, 'Loading Alfa Romeo Giulia Quadrifoglio…');
    await this._spawnShowroomHeroCar();

    this._setLoading(90, 'Warming Up WebGL2 Shaders…');
    this.showroomCam.setEnabled(true);
    this.showroomCam.update(0.016);
    this.gameRenderer.updateShadowFocus(this.playerVehicle.pos, new THREE.Vector3(0, 0, 1));
    await this.gameRenderer.warmUpShaders();

    this._setLoading(100, 'Ready');
    this.appState = 'showroom';
    this._refreshShowroomUI();
    this._el('showroom-ui').classList.remove('hidden');
    this._showLoading(false);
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
      btn.className = `paint-swatch${idx === pIdx ? ' active' : ''}`;
      btn.style.background = p.hex;
      btn.title = p.name;
      btn.setAttribute('aria-label', p.name);
      btn.addEventListener('click', () => {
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

  async _createCarEntity(spec, { isPlayer = false, paintIndex, loadLod1 = false } = {}) {
    const manifestEntry = this.assets.carManifest.find((m) => m.id === spec.id);
    const gltf0 = await this.assets.loadGLB(`./${manifestEntry.lod0.file}`);
    const gltf1 = loadLod1 ? await this.assets.loadGLB(`./${manifestEntry.lod1.file}`) : null;
    const rig = new CarRig(spec, manifestEntry, gltf0, gltf1, { isPlayer, paintIndex });
    const phys = new VehiclePhysics(spec, manifestEntry, { isPlayer });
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

    // Place hero car proudly in uninterrupted golden/neon light cleanly ahead of the start/finish gantry
    phys.placeOnTrack(this.activeTrack.spline, 26, 0);
    // Subtle showroom steering angle showing off front wheels & yellow brake calipers
    phys.visualSteerAngle = 0.24;
    this._syncRigPose(phys, rig, 1.0);
    this.showroomCam.setAnchor(phys.pos, phys.heading);
    this.audio.setEngineVoice(spec.engineVoice);
  }

  async startSession(mode) {
    this.appState = 'loading';
    this._showLoading(true);
    this._el('showroom-ui').classList.add('hidden');
    this._el('modal-overlay').classList.add('hidden');
    this.showroomCam.setEnabled(false);

    this._clearCars();
    this.vfx.clear();

    const playerSpec = CAR_CATALOG[this.selectedCarIndex];
    const playerPaint = this.paintIndices[this.selectedCarIndex];

    this._setLoading(40, mode === 'race' ? 'Preparing 5-Car Starting Grid…' : 'Preparing Time Trial & Best-Lap Ghost…');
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
      // Pick 4 distinct studio rival cars from the roster (prioritizing GT3 RS, Huracan, CT5-V BW, GT-R R35)
      const rivals = CAR_CATALOG.filter((c) => c.id !== playerSpec.id).slice(0, 4);
      const profile = new TrackSpeedProfile(this.activeTrack.spline, this.activeTrack.isWet);
      const paceTiers = [0.96, 0.93, 0.90, 0.87];

      // Place player P5 on staggered grid for thrilling overtakes; AI rivals P1..P4 ahead
      this.playerVehicle.placeOnTrack(this.activeTrack.spline, slots[4].s, slots[4].lateral);
      for (let i = 0; i < rivals.length; i++) {
        this._setLoading(50 + i * 10, `Loading Rival: ${rivals[i].name}…`);
        const aiEnt = await this._createCarEntity(rivals[i], {
          isPlayer: false,
          paintIndex: rivals[i].defaultPaintIndex,
          loadLod1: true,
        });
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
      // Free Run / Time Trial: rolling pole launch + Best-Lap Ghost Car!
      this.playerVehicle.placeOnTrack(this.activeTrack.spline, slots[0].s, 0);
      this.ghost = new BestLapGhost(this.activeTrackId, playerSpec.id);
      this.ghost.attachGhostMesh(this.gameRenderer.scene, playerEnt.gltf0.scene);
    }

    this.session = new SessionMode(mode, 3);
    if (this.ghost && isFinite(this.ghost.bestLapSec)) {
      this.session.bestLapTime = this.ghost.bestLapSec;
    }

    // Sync initial poses & snap driving camera behind player car
    this._syncRigPose(this.playerVehicle, this.playerRig, 1.0);
    for (let i = 0; i < this.aiVehicles.length; i++) {
      this._syncRigPose(this.aiVehicles[i], this.aiRigs[i], 1.0);
    }
    this._snapDrivingCamera();
    this.audio.setEngineVoice(playerSpec.engineVoice);

    this._setLoading(94, 'Compiling Shaders…');
    await this.gameRenderer.warmUpShaders();

    this.accumulator = 0;
    this.appState = 'playing';
    this._el('hud-ui').classList.remove('hidden');
    this._el('hud-drift-total').classList.toggle('hidden', mode !== 'freerun');
    this._showLoading(false);
  }

  async returnToShowroom() {
    this._el('modal-overlay').classList.add('hidden');
    this._el('hud-ui').classList.add('hidden');
    this.vfx.clear();
    await this._spawnShowroomHeroCar();
    this.showroomCam.setEnabled(true);
    this.appState = 'showroom';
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
      this._el('modal-kicker').textContent = 'SESSION PAUSED';
      this._el('modal-title').textContent = this.activeTrack.name.toUpperCase();
      this._el('modal-results').classList.add('hidden');
      this._el('btn-modal-resume').classList.remove('hidden');
      this._el('modal-overlay').classList.remove('hidden');
    } else {
      this.appState = 'playing';
      this._el('modal-overlay').classList.add('hidden');
      this.lastFrameTime = performance.now();
    }
  }

  _showFinishModal() {
    this.input.resetTouch();
    const resBox = this._el('modal-results');
    resBox.innerHTML = '';
    this.session.standings.forEach((v, idx) => {
      const row = document.createElement('div');
      row.className = `result-row${v.isPlayer ? ' player' : ''}`;
      const label = v.isPlayer ? `P${idx + 1}  ${v.spec.name} (YOU)` : `P${idx + 1}  ${v.spec.name}`;
      const timeStr = v.finished ? formatLapTime(v.finishTime) : `+${Math.max(0.2, ((this.playerVehicle.totalProgress - v.totalProgress) / 48)).toFixed(2)}s`;
      row.innerHTML = `<span>${label}</span><span>${timeStr}</span>`;
      resBox.appendChild(row);
    });
    this._el('modal-kicker').textContent = `FINISHED P${this.session.position} OF ${this.session.totalCars}`;
    this._el('modal-title').textContent = this.session.position === 1 ? 'VICTORY' : 'RACE COMPLETE';
    this._el('btn-modal-resume').classList.add('hidden');
    resBox.classList.remove('hidden');
    this._el('modal-overlay').classList.remove('hidden');
  }

  _syncRigPose(vehicle, rig, alpha) {
    vehicle.interpolateRender(alpha);
    rig.root.position.copy(vehicle.renderPos);

    // Align chassis cleanly to track camber/slope normal while applying heading yaw
    const up = vehicle.surfaceUp;
    const fwdFlat = new THREE.Vector3(Math.sin(vehicle.renderHeading), 0, Math.cos(vehicle.renderHeading));
    const right = new THREE.Vector3().crossVectors(up, fwdFlat).normalize();
    const fwd = new THREE.Vector3().crossVectors(right, up).normalize();
    const basis = new THREE.Matrix4().makeBasis(right, up, fwd);
    rig.root.quaternion.setFromRotationMatrix(basis);

    rig.updateVisuals(vehicle, this.gameRenderer.camera.position, this.activeTrackId === 'night');
  }

  _snapDrivingCamera() {
    const v = this.playerVehicle;
    const fwd = new THREE.Vector3(Math.sin(v.heading), 0, Math.cos(v.heading));
    this.camPos.copy(v.pos).addScaledVector(fwd, -6.2).add(new THREE.Vector3(0, 2.35, 0));
    this.camLook.copy(v.pos).addScaledVector(fwd, 7.0).add(new THREE.Vector3(0, 1.0, 0));
  }

  _updateDrivingCamera(dt) {
    const v = this.playerVehicle;
    const mode = CAMERA_MODES[this.cameraModeIndex];
    const cam = this.gameRenderer.camera;

    // Follow blended travel/heading direction during drifts so you see the car's dramatic sideways angle!
    const followYaw =
      v.driftState !== 'GRIP' && v.speed > 10
        ? v.velHeading + Math.sin(v.slipAngle) * 0.24
        : v.renderHeading;
    const fwd = new THREE.Vector3(Math.sin(followYaw), 0, Math.cos(followYaw));
    const noseFwd = new THREE.Vector3(Math.sin(v.renderHeading), 0, Math.cos(v.renderHeading));
    const speedRatio = THREE.MathUtils.clamp(v.speed / 78, 0, 1);

    let desiredPos, desiredLook, targetFov;
    if (mode === 'CHASE') {
      desiredPos = v.renderPos.clone().addScaledVector(fwd, -(5.55 + speedRatio * 0.75)).add(new THREE.Vector3(0, 2.05, 0));
      desiredLook = v.renderPos.clone().addScaledVector(fwd, 7.5).add(new THREE.Vector3(0, 1.08, 0));
      targetFov = 56 + speedRatio * 13;
    } else if (mode === 'FAR') {
      desiredPos = v.renderPos.clone().addScaledVector(fwd, -(7.6 + speedRatio * 0.9)).add(new THREE.Vector3(0, 2.95, 0));
      desiredLook = v.renderPos.clone().addScaledVector(fwd, 9.0).add(new THREE.Vector3(0, 1.15, 0));
      targetFov = 58 + speedRatio * 12;
    } else if (mode === 'HOOD') {
      desiredPos = v.renderPos.clone().addScaledVector(noseFwd, 0.65).add(new THREE.Vector3(0, v.meta.height * 0.86, 0));
      desiredLook = desiredPos.clone().addScaledVector(noseFwd, 24).add(new THREE.Vector3(0, -0.3, 0));
      targetFov = 64 + speedRatio * 11;
    } else {
      // BUMPER
      desiredPos = v.renderPos.clone().addScaledVector(noseFwd, v.meta.length * 0.46).add(new THREE.Vector3(0, 0.62, 0));
      desiredLook = desiredPos.clone().addScaledVector(noseFwd, 28).add(new THREE.Vector3(0, -0.1, 0));
      targetFov = 68 + speedRatio * 12;
    }

    if (mode === 'HOOD' || mode === 'BUMPER') {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
    } else {
      const posSmooth = 1 - Math.exp(-10.5 * dt);
      const lookSmooth = 1 - Math.exp(-13.5 * dt);
      this.camPos.lerp(desiredPos, posSmooth);
      this.camLook.lerp(desiredLook, lookSmooth);
    }

    // Trauma-based camera shake on impacts & 3D kerbs
    if (v.impactImpulse > 0.1) this.camTrauma = Math.min(1.0, this.camTrauma + v.impactImpulse * 0.85);
    if (v.onKerb && v.speed > 10) this.camTrauma = Math.max(this.camTrauma, 0.18);
    this.camTrauma = Math.max(0, this.camTrauma - dt * 2.4);
    const shake = this.camTrauma * this.camTrauma * 0.24;

    cam.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake,
      this.camPos.y + (Math.random() - 0.5) * shake * 0.8,
      this.camPos.z + (Math.random() - 0.5) * shake
    );
    cam.fov += (targetFov - cam.fov) * Math.min(1, 7 * dt);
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

    // Circuit loop line
    ctx.beginPath();
    const smps = this.activeTrack.spline.samples;
    for (let i = 0; i < smps.length; i += 6) {
      const [mx, my] = toMap(smps[i].pos.x, smps[i].pos.z);
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // AI car dots
    for (const ai of this.aiVehicles) {
      const [mx, my] = toMap(ai.pos.x, ai.pos.z);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(mx, my, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player crimson arrow/dot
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

    // Speed, Gear, Tachometer Arc
    this._el('hud-speed').textContent = Math.round(v.getSpeedKmh());
    this._el('hud-gear').textContent = v.gear === -1 ? 'R' : String(v.gear);
    const rpmNorm = THREE.MathUtils.clamp((v.rpm - v.spec.idleRpm) / (v.spec.redlineRpm - v.spec.idleRpm), 0, 1);
    const arc = this._el('tach-arc');
    arc.style.strokeDashoffset = (289 * (1 - rpmNorm)).toFixed(1);
    arc.style.stroke = rpmNorm > 0.88 ? '#ef4444' : rpmNorm > 0.72 ? '#f59e0b' : '#f5f5f4';

    // Top-left stat (Position in Race, Drift Score in Free Run)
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

    // Live Drift Scoring Banner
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

    // Countdown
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
      this.gameRenderer.updateShadowFocus(this.playerVehicle.pos, new THREE.Vector3(0, 0, 1));
      this.audio.update(dt, this.playerVehicle, null, this.gameRenderer.camera.position, null, false);
      this.gameRenderer.render();
      return;
    }

    if (this.appState === 'playing' && this.activeTrack && this.playerVehicle) {
      this.gameRenderer.updateAdaptiveScale(frameMs);

      const playerControls = this.session.started
        ? this.input.read()
        : { steer: 0, throttle: this.input.read().throttle * 0.45, brake: 1, handbrake: 0, noReverse: true };

      // 120 Hz fixed-timestep simulation loop with render interpolation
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

      // Sync visual car rigs, wheel steer/spin, brake lights, and emit skid marks + smoke!
      this._syncRigPose(this.playerVehicle, this.playerRig, alpha);
      this.playerRig.root.updateMatrixWorld(true);
      const pRight = new THREE.Vector3(Math.cos(this.playerVehicle.renderHeading), 0, -Math.sin(this.playerVehicle.renderHeading));
      this.vfx.emitSkidAndSmoke(
        'player',
        this.playerRig.getWheelWorldPositions(),
        pRight,
        this.playerVehicle.rearSlipIntensity,
        this.playerVehicle.frontSlipIntensity,
        this.playerVehicle.speed,
        dt
      );

      for (let i = 0; i < this.aiVehicles.length; i++) {
        this._syncRigPose(this.aiVehicles[i], this.aiRigs[i], alpha);
        if (this.aiVehicles[i].rearSlipIntensity > 0.3) {
          this.aiRigs[i].root.updateMatrixWorld(true);
          const ar = new THREE.Vector3(Math.cos(this.aiVehicles[i].renderHeading), 0, -Math.sin(this.aiVehicles[i].renderHeading));
          this.vfx.emitSkidAndSmoke(
            `ai_${i}`,
            this.aiRigs[i].getWheelWorldPositions(),
            ar,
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

      const camFwd = new THREE.Vector3(Math.sin(this.playerVehicle.renderHeading), 0, Math.cos(this.playerVehicle.renderHeading));
      this.gameRenderer.updateShadowFocus(this.playerVehicle.renderPos, camFwd);

      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.gameRenderer.camera.quaternion);
      this.audio.update(dt, this.playerVehicle, this.aiVehicles, this.gameRenderer.camera.position, camRight, true);

      this._updateHUD(countdownText);

      // Render main ACES + NaN-safe Bloom composer, then composite half-res depth-tested tire smoke!
      this.gameRenderer.render();
      this.vfx.renderComposite(this.gameRenderer.renderTarget.depthTexture);
      return;
    }

    if (this.appState === 'paused') {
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
