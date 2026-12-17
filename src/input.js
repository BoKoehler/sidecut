// Keyboard input. Uses physical key positions (KeyboardEvent.code), so WASD
// sits in the same place on AZERTY and other layouts.
export const BINDINGS = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  fwd: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  rollL: ['KeyQ'],
  rollR: ['KeyE'],
  jump: ['Space'],
  tuck: ['ShiftLeft', 'ShiftRight'],
  indy: ['KeyJ'],
  tail: ['KeyK'],
  melon: ['KeyL'],
  nose: ['KeyI'],
  reset: ['KeyR'],
};

export class Keyboard {
  constructor(target = window) {
    this.down = new Set();
    this.pressed = new Set();   // went down since last consume
    this.enabled = true;
    this.grabOrder = [];        // most recent grab key wins
    target.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
      const g = this.grabFor(e.code);
      if (g) { this.grabOrder = this.grabOrder.filter((x) => x !== g); this.grabOrder.push(g); }
    });
    target.addEventListener('keyup', (e) => {
      this.down.delete(e.code);
      const g = this.grabFor(e.code);
      if (g) this.grabOrder = this.grabOrder.filter((x) => x !== g);
    });
    window.addEventListener('blur', () => { this.down.clear(); this.grabOrder = []; });
  }

  grabFor(code) {
    if (BINDINGS.indy.includes(code)) return 1;
    if (BINDINGS.melon.includes(code)) return 2;
    if (BINDINGS.nose.includes(code)) return 3;
    if (BINDINGS.tail.includes(code)) return 4;
    return 0;
  }

  any(name) { return BINDINGS[name].some((c) => this.down.has(c)); }
  hit(name) {
    const h = BINDINGS[name].some((c) => this.pressed.has(c));
    return h;
  }
  consume() { this.pressed.clear(); }

  // The engine's input frame.
  read(out = {}) {
    const on = this.enabled;
    out.x = on ? (this.any('right') ? 1 : 0) - (this.any('left') ? 1 : 0) : 0;
    out.y = on ? (this.any('fwd') ? 1 : 0) - (this.any('back') ? 1 : 0) : 0;
    out.q = on ? (this.any('rollR') ? 1 : 0) - (this.any('rollL') ? 1 : 0) : 0;
    out.jump = on && this.any('jump');
    out.tuck = on && this.any('tuck');
    out.grab = on && this.grabOrder.length ? this.grabOrder[this.grabOrder.length - 1] : 0;
    out.respawn = false;
    return out;
  }
}
