/**
 * Unified iPhone Touch, Desktop Keyboard, and Gamepad Input Controller.
 * Features a dedicated left-thumb slide-crossover steering arrow pad so flick-chaining
 * from Left to Right mid-drift requires ZERO thumb lift!
 */
export class InputController {
  constructor() {
    this.keys = new Set();
    this.touchSteer = 0;      // +1 left, -1 right
    this.touchThrottle = 0;
    this.touchBrake = 0;
    this.touchHandbrake = 0;

    this.steerPointerId = null;
    this.pedalPointers = new Map(); // pointerId -> 'gas' | 'brake' | 'drift'
    this.overrideControls = null;   // Optional automated testing hook

    this.callbacks = {
      onCamera: null,
      onReset: null,
      onPause: null,
      onFirstGesture: null,
    };

    this._bindKeyboard();
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (this.callbacks.onFirstGesture) this.callbacks.onFirstGesture();
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (!e.repeat) {
        if (e.code === 'KeyC' && this.callbacks.onCamera) this.callbacks.onCamera();
        if (e.code === 'KeyR' && this.callbacks.onReset) this.callbacks.onReset();
        if (e.code === 'Escape' && this.callbacks.onPause) this.callbacks.onPause();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.resetTouch();
    });
  }

  bindTouchDOM({ steerPad, btnLeft, btnRight, btnGas, btnBrake, btnDrift }) {
    const notifyGesture = () => {
      if (this.callbacks.onFirstGesture) this.callbacks.onFirstGesture();
    };

    // Left-thumb slide-crossover steering pad: sliding across center switches Left <-> Right cleanly
    const updateSteerFromX = (clientX) => {
      const rect = steerPad.getBoundingClientRect();
      const rel = (clientX - rect.left) / Math.max(1, rect.width);
      // Clean 8% center deadband prevents accidental opposite-direction jitter while keeping S-curve flicks effortless
      if (rel < 0.46) {
        this.touchSteer = 1;
        btnLeft.classList.add('active');
        btnRight.classList.remove('active');
      } else if (rel > 0.54) {
        this.touchSteer = -1;
        btnRight.classList.add('active');
        btnLeft.classList.remove('active');
      }
    };

    steerPad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      notifyGesture();
      steerPad.setPointerCapture(e.pointerId);
      this.steerPointerId = e.pointerId;
      updateSteerFromX(e.clientX);
    });

    steerPad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.steerPointerId) return;
      e.preventDefault();
      updateSteerFromX(e.clientX);
    });

    const releaseSteer = (e) => {
      if (e.pointerId !== this.steerPointerId) return;
      this.steerPointerId = null;
      this.touchSteer = 0;
      btnLeft.classList.remove('active');
      btnRight.classList.remove('active');
    };
    steerPad.addEventListener('pointerup', releaseSteer);
    steerPad.addEventListener('pointercancel', releaseSteer);

    // Multi-touch pedal bindings (Gas, Brake/Rev, Handbrake/Drift)
    const bindPedal = (el, role) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        notifyGesture();
        el.setPointerCapture(e.pointerId);
        this.pedalPointers.set(e.pointerId, { role, el });
        el.classList.add('active');
        this._syncPedals();
      });
      const release = (e) => {
        if (!this.pedalPointers.has(e.pointerId)) return;
        this.pedalPointers.delete(e.pointerId);
        el.classList.remove('active');
        this._syncPedals();
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    };

    bindPedal(btnGas, 'gas');
    bindPedal(btnBrake, 'brake');
    bindPedal(btnDrift, 'drift');

    // Block iOS Safari context menus and double-tap zoom across touch controls
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  _syncPedals() {
    let g = 0, b = 0, d = 0;
    for (const p of this.pedalPointers.values()) {
      if (p.role === 'gas') g = 1;
      if (p.role === 'brake') b = 1;
      if (p.role === 'drift') d = 1;
    }
    this.touchThrottle = g;
    this.touchBrake = b;
    this.touchHandbrake = d;
  }

  resetTouch() {
    this.steerPointerId = null;
    this.touchSteer = 0;
    this.touchThrottle = 0;
    this.touchBrake = 0;
    this.touchHandbrake = 0;
    for (const p of this.pedalPointers.values()) p.el?.classList.remove('active');
    this.pedalPointers.clear();
  }

  read() {
    if (this.overrideControls) return this.overrideControls;

    let steer = this.touchSteer;
    let throttle = this.touchThrottle;
    let brake = this.touchBrake;
    let handbrake = this.touchHandbrake;

    // Keyboard inputs
    const kL = this.keys.has('ArrowLeft') || this.keys.has('KeyA');
    const kR = this.keys.has('ArrowRight') || this.keys.has('KeyD');
    if (kL && !kR) steer = 1;
    else if (kR && !kL) steer = -1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) throttle = 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) brake = 1;
    if (this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) handbrake = 1;

    // Optional Gamepad support
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads && pads[0];
    if (gp) {
      const ax = gp.axes[0] || 0;
      if (Math.abs(ax) > 0.12) steer = -ax;
      if (gp.buttons[7]?.value > 0.05) throttle = Math.max(throttle, gp.buttons[7].value);
      if (gp.buttons[6]?.value > 0.05) brake = Math.max(brake, gp.buttons[6].value);
      if (gp.buttons[0]?.pressed || gp.buttons[1]?.pressed) handbrake = 1;
    }

    return { steer, throttle, brake, handbrake };
  }
}
