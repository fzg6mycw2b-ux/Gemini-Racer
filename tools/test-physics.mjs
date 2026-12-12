import fs from 'node:fs';
import { TrackSpline } from '../src/tracks/trackBuilder.js';
import { CAR_CATALOG } from '../src/cars.js';
import { PHYSICS_TUNING, VehiclePhysics } from '../src/physics.js';

const manifest = JSON.parse(fs.readFileSync('./assets/cars/manifest.json', 'utf8'));

// Wide proving-ground oval/skidpad for deterministic 120 Hz physics & drift verification
const testNodes = [
  { x: 0, y: 0, z: -800, w: 400, bank: 0 },
  { x: 0, y: 0, z: 0, w: 400, bank: 0 },
  { x: 0, y: 0, z: 900, w: 400, bank: 0 },
  { x: 500, y: 0, z: 1200, w: 400, bank: 0 },
  { x: 1000, y: 0, z: 400, w: 400, bank: 0 },
  { x: 1000, y: 0, z: -600, w: 400, bank: 0 },
  { x: 500, y: 0, z: -1100, w: 400, bank: 0 },
];
const spline = new TrackSpline(testNodes, 720);
const track = { spline, isWet: false };
const dt = 1 / PHYSICS_TUNING.FIXED_HZ;

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

// 1. Test Giulia QV 0-100 km/h & Top Speed
const giuliaSpec = CAR_CATALOG[0];
const giuliaMeta = manifest.find((m) => m.id === 'giulia_qv');
const car = new VehiclePhysics(giuliaSpec, giuliaMeta, { isPlayer: true });
car.placeOnTrack(spline, 10, 0);

let t100 = null;
for (let i = 0; i < 120 * 10; i++) {
  car.step(dt, { steer: 0, throttle: 1, brake: 0, handbrake: 0 }, track);
  if (t100 === null && car.getSpeedKmh() >= 100) {
    t100 = i * dt;
  }
}
console.log(`[TEST 1] Giulia QV 0-100 km/h: ${t100?.toFixed(2)}s | Speed @ 10s: ${car.getSpeedKmh().toFixed(1)} km/h | Gear ${car.gear}`);
assert(t100 !== null && t100 > 2.4 && t100 < 5.5, `Unexpected Giulia 0-100 time: ${t100}`);

// 2. Test Dedicated Touch-Arrow Drift Initiation, Sustained Hold & Anti-Spin Cap
car.placeOnTrack(spline, 60, 0);
car.vel.set(0, 0, 32); // 115 km/h entry speed
car.speed = 32;

// Tap handbrake + hold Left arrow for 0.25s, then sustain Left arrow + throttle for 3.0s
let maxSlipDeg = 0;
let enteredHold = false;
for (let i = 0; i < 120 * 3.0; i++) {
  const hb = i < 24 ? 1 : 0;
  car.step(dt, { steer: 1, throttle: 1, brake: 0, handbrake: hb }, track);
  const absSlip = Math.abs(car.getSlipAngleDeg());
  if (absSlip > maxSlipDeg) maxSlipDeg = absSlip;
  if (car.driftState === 'DRIFT_HOLD') enteredHold = true;
}
const holdSlip = car.getSlipAngleDeg();
const holdSpeedKmh = car.getSpeedKmh();
console.log(`[TEST 2] Drift Hold -> state=${car.driftState} slip=${holdSlip.toFixed(1)}° (max=${maxSlipDeg.toFixed(1)}°) speed=${holdSpeedKmh.toFixed(1)} km/h counterSteer=${(car.visualSteerAngle * 57.3).toFixed(1)}°`);
assert(enteredHold, 'Never entered DRIFT_HOLD');
assert(maxSlipDeg <= 51.0, `Exceeded anti-spin cap: ${maxSlipDeg}`);
assert(Math.abs(holdSlip) >= 24 && Math.abs(holdSlip) <= 49, `Sustained drift slip outside sweet spot: ${holdSlip}`);
assert(holdSpeedKmh >= 75, `Drift stalled out momentum too much: ${holdSpeedKmh} km/h`);
assert(car.visualSteerAngle < -0.2, `Visual front-wheel counter-steering did not engage: ${car.visualSteerAngle}`);

// 3. Test Opposite-Arrow Mid-Drift Flick-Chaining (Left drift -> Right drift!)
let flicked = false;
for (let i = 0; i < 120 * 1.4; i++) {
  car.step(dt, { steer: -1, throttle: 1, brake: 0, handbrake: 0 }, track);
  if (car.driftState === 'FLICK_TRANSITION') flicked = true;
}
console.log(`[TEST 3] Flick-Chain -> flicked=${flicked} chainCount=${car.flickChainCount} newSlip=${car.getSlipAngleDeg().toFixed(1)}° state=${car.driftState}`);
assert(flicked && car.flickChainCount >= 1, 'Opposite-arrow flick transition did not trigger');
assert(car.getSlipAngleDeg() < -20, `Car did not smoothly whip into opposite-direction drift: ${car.getSlipAngleDeg()}`);

// 4. Test Clean Release Recovery back to GRIP
for (let i = 0; i < 120 * 2.2; i++) {
  car.step(dt, { steer: 0, throttle: 0.4, brake: 0, handbrake: 0 }, track);
}
console.log(`[TEST 4] Release Recovery -> state=${car.driftState} slip=${car.getSlipAngleDeg().toFixed(2)}°`);
assert(car.driftState === 'GRIP', `Failed to recover cleanly to GRIP (state=${car.driftState})`);

// 5. Test V2 Micro-Tap Surgical Stability: 100 ms Left tap at 120 km/h (33.33 m/s)
car.placeOnTrack(spline, 100, 0);
car.setSteeringSensitivity('normal');
car.vel.set(0, 0, 33.33);
car.speed = 33.33;
const startLat = car.lateral;
let peakYawRate = 0;

// Hold Left arrow for exactly 100 ms (12 steps at 120 Hz), then release for 350 ms (42 steps)
for (let i = 0; i < 54; i++) {
  const steer = i < 12 ? 1 : 0;
  car.step(dt, { steer, throttle: 0.4, brake: 0, handbrake: 0 }, track);
  peakYawRate = Math.max(peakYawRate, Math.abs(car.yawRate));
}
const deltaLat = Math.abs(car.lateral - startLat);
console.log(`[TEST 5] 100ms Tap @ 120 km/h -> Δlat=${deltaLat.toFixed(3)}m | peakYaw=${peakYawRate.toFixed(3)} rad/s | finalSteer=${car.steerInput.toFixed(3)}`);
assert(deltaLat > 0.04 && deltaLat < 0.55, `100ms micro-tap lateral shift out of surgical range (expected 0.04..0.55m, got ${deltaLat.toFixed(3)}m)`);
assert(peakYawRate < 0.35, `100ms micro-tap caused wild yaw spike (${peakYawRate.toFixed(3)} rad/s)`);

console.log('\n✓ All 5 120 Hz sim-cade, micro-tap steering & decoupled touch-drift physics checks PASSED!');
