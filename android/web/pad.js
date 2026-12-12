// The phone as the computer's mouse, keyboard and slide remote: the pure parts, without the page, so they are
// tested on their own (test/android/pad.test.js). The page is padview.js; the events go to the computer as the
// phone session command 'input' (src/phone/input.js normalizeEvents reads them):
//   { k: 'move', dx, dy } { k: 'click', b, n } { k: 'btn', b, down } { k: 'wheel', dx, dy } { k: 'key', combo }
//   { k: 'text', text } { k: 'gesture', g } { k: 'media', m } { k: 'laser', x, y, on }

/**
 * Collects events and sends them about every `every` ms in one batch: moves in a row become one move,
 * wheel steps in a row one wheel step, and a batch never waits for the one before it to be answered
 * longer than needed (one batch in flight at a time; what comes meanwhile goes in the next).
 */
export class Batcher {
  constructor({ send, every = 40, max = 150, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t) }) {
    this.send = send;
    this.every = every;
    this.max = max;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.queue = [];
    this.timer = null;
    this.busy = false;
    this.sent = 0;
    this.lastError = null;
  }

  push(e) {
    const last = this.queue[this.queue.length - 1];
    if (e.k === 'move' && last?.k === 'move') { last.dx += e.dx; last.dy += e.dy; }
    else if (e.k === 'wheel' && last?.k === 'wheel') { last.dx += e.dx; last.dy += e.dy; }
    else if (e.k === 'laser' && last?.k === 'laser' && last.on === e.on) { last.x = e.x; last.y = e.y; }
    else this.queue.push({ ...e });
    if (this.queue.length >= this.max) return this.flush();
    if (!this.timer) this.timer = this.setTimer(() => { this.timer = null; this.flush(); }, this.every);
    return undefined;
  }

  async flush() {
    if (this.timer) { this.clearTimer(this.timer); this.timer = null; }
    if (this.busy || !this.queue.length) return;
    const events = this.queue.splice(0, this.max).map((e) => (e.k === 'move' || e.k === 'wheel' ? { ...e, dx: round(e.dx), dy: round(e.dy) } : e))
      .filter((e) => !((e.k === 'move' || e.k === 'wheel') && !e.dx && !e.dy));
    if (!events.length) return;
    this.busy = true;
    try {
      await this.send(events);
      this.sent += events.length;
      this.lastError = null;
    } catch (err) {
      this.lastError = err;
    } finally {
      this.busy = false;
    }
    if (this.queue.length && !this.timer) this.timer = this.setTimer(() => { this.timer = null; this.flush(); }, this.every);
  }

  close() { if (this.timer) this.clearTimer(this.timer); this.timer = null; this.queue = []; }
}

const round = (v) => Math.round(v * 100) / 100;

/** Pointer acceleration: slow finger moves stay precise, fast ones cross the screen. speed in px per ms. */
export function accel(d, speed, sensitivity = 1) {
  const gain = 1 + Math.min(2.5, Math.max(0, speed - 0.15) * 2.2);
  return d * gain * sensitivity * 1.6;
}

const TAP_MS = 220;
const TAP_SLOP = 10;
const DOUBLE_MS = 300;
const SWIPE_MIN = 60;

/**
 * The touchpad: fingers in, events out (through emit).
 *   one finger moves the pointer; a tap clicks; tap then touch and move drags (left button held)
 *   two fingers scroll; a two finger tap is a right click
 *   three fingers: swipe left or right switches desktop, up shows the open windows, down shows the desktop
 */
export class Touchpad {
  constructor({ emit, sensitivity = 1, scroll = 1, now = () => Date.now() }) {
    this.emit = emit;
    this.sensitivity = sensitivity;
    this.scroll = scroll;
    this.now = now;
    this.pts = new Map(); // id -> { x, y, x0, y0, t0, t }
    this.maxFingers = 0;
    this.moved = false;
    this.lastTap = 0;
    this.dragging = false;
    this.scrollRest = { x: 0, y: 0 };
    this.startedAt = 0;
  }

  down(id, x, y) {
    const t = this.now();
    if (!this.pts.size) {
      this.maxFingers = 0;
      this.moved = false;
      this.startedAt = t;
      this.scrollRest = { x: 0, y: 0 };
      // a touch right after a tap: the drag starts (the button goes down until the finger lifts)
      if (t - this.lastTap < DOUBLE_MS) { this.dragging = true; this.lastTap = 0; this.emit({ k: 'btn', b: 'left', down: true }); }
    }
    this.pts.set(id, { x, y, x0: x, y0: y, t0: t, t });
    this.maxFingers = Math.max(this.maxFingers, this.pts.size);
  }

  move(id, x, y) {
    const p = this.pts.get(id);
    if (!p) return;
    const t = this.now();
    const dx = x - p.x;
    const dy = y - p.y;
    const dt = Math.max(1, t - p.t);
    p.x = x; p.y = y; p.t = t;
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > TAP_SLOP) this.moved = true;
    if (this.pts.size === 1 && this.maxFingers === 1) {
      const speed = Math.hypot(dx, dy) / dt;
      this.emit({ k: 'move', dx: accel(dx, speed, this.sensitivity), dy: accel(dy, speed, this.sensitivity) });
    } else if (this.pts.size === 2 && this.maxFingers === 2) {
      // the two fingers' average, in wheel steps (about 24 px of finger per step); natural direction like a phone
      this.scrollRest.x += -dx / 2 / 24 * this.scroll;
      this.scrollRest.y += -dy / 2 / 24 * this.scroll;
      const sx = Math.trunc(this.scrollRest.x);
      const sy = Math.trunc(this.scrollRest.y);
      if (sx || sy) { this.scrollRest.x -= sx; this.scrollRest.y -= sy; this.emit({ k: 'wheel', dx: sx, dy: sy }); }
    }
  }

  up(id) {
    const p = this.pts.get(id);
    if (!p) return;
    this.pts.delete(id);
    if (this.pts.size) {
      // three fingers: decided when the first one lifts
      if (this.maxFingers === 3 && !this._swiped) {
        const dx = p.x - p.x0;
        const dy = p.y - p.y0;
        if (Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_MIN) {
          this._swiped = true;
          const g = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'desktop_right' : 'desktop_left') : (dy < 0 ? 'apps' : 'show_desktop');
          this.emit({ k: 'gesture', g });
        }
      }
      return;
    }
    const t = this.now();
    const short = t - this.startedAt < TAP_MS;
    if (this.dragging) { this.dragging = false; this.emit({ k: 'btn', b: 'left', down: false }); }
    else if (!this.moved && short && this.maxFingers === 1) { this.lastTap = t; this.emit({ k: 'click', b: 'left', n: 1 }); }
    else if (!this.moved && short && this.maxFingers === 2) this.emit({ k: 'click', b: 'right', n: 1 });
    this._swiped = false;
  }

  cancel() {
    if (this.dragging) this.emit({ k: 'btn', b: 'left', down: false });
    this.dragging = false;
    this.pts.clear();
  }
}

/**
 * Air mouse: the phone's turn rates (gyroscope, degrees per second, from DeviceMotionEvent.rotationRate) move
 * the pointer like a laser pointer would. Holding the phone flat in front of you: turning left and right (alpha
 * around the vertical axis) moves sideways, tilting up and down (beta) moves up and down. A dead zone keeps a
 * resting hand from drifting the pointer.
 */
export class AirMouse {
  constructor({ emit, sensitivity = 1, dead = 2.5 }) {
    this.emit = emit;
    this.sensitivity = sensitivity;
    this.dead = dead;
    this.rest = { x: 0, y: 0 };
  }

  /** rate: { alpha, beta, gamma } in deg/s; dtMs: time since the last reading. */
  rate(rate, dtMs) {
    if (!rate || !(dtMs > 0) || dtMs > 250) return;
    const turn = (v) => (Math.abs(v) < this.dead ? 0 : v - Math.sign(v) * this.dead);
    const k = 14 * this.sensitivity * (dtMs / 1000);
    this.rest.x += -turn(Number(rate.alpha) || 0) * k;
    this.rest.y += -turn(Number(rate.beta) || 0) * k;
    const dx = Math.trunc(this.rest.x);
    const dy = Math.trunc(this.rest.y);
    if (dx || dy) { this.rest.x -= dx; this.rest.y -= dy; this.emit({ k: 'move', dx, dy }); }
  }
}

/**
 * The laser pointer of the slide remote: a dot on the computer screen that follows the phone's aim.
 * orientation: { alpha, beta } in degrees (DeviceOrientationEvent); the first reading is the screen center.
 */
export class Laser {
  constructor({ emit, spanX = 40, spanY = 25 }) {
    this.emit = emit;
    this.spanX = spanX;
    this.spanY = spanY;
    this.zero = null;
  }

  aim(o) {
    if (!o || typeof o.alpha !== 'number' || typeof o.beta !== 'number') return;
    if (!this.zero) this.zero = { alpha: o.alpha, beta: o.beta };
    let da = o.alpha - this.zero.alpha;
    if (da > 180) da -= 360;
    if (da < -180) da += 360;
    const db = o.beta - this.zero.beta;
    const x = Math.min(1, Math.max(0, 0.5 - da / (2 * this.spanX)));
    const y = Math.min(1, Math.max(0, 0.5 - db / (2 * this.spanY)));
    this.emit({ k: 'laser', x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, on: true });
  }

  recenter() { this.zero = null; }
  off() { this.zero = null; this.emit({ k: 'laser', x: 0.5, y: 0.5, on: false }); }
}

const KEYS = { Enter: 'enter', Backspace: 'backspace', Delete: 'delete', Tab: 'tab', Escape: 'escape', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown' };

/**
 * One key of the phone keyboard as an event: special keys (and any key with Ctrl, Alt or the system key
 * held on the phone's shortcut row) become a combo, the rest is typed text.
 * mods: { ctrl, alt, meta, shift }
 */
export function keyEvent(key, mods = {}) {
  if (typeof key !== 'string' || !key) return null;
  const held = ['ctrl', 'alt', 'meta', 'shift'].filter((m) => mods[m]);
  const named = KEYS[key] || (/^F([1-9]|1[0-2])$/.test(key) ? key.toLowerCase() : null);
  if (named) return { k: 'key', combo: [...held, named].join('+') };
  if (key.length !== 1) return null;
  if (held.some((m) => m !== 'shift')) {
    const k = key === ' ' ? 'space' : key.toLowerCase();
    return /^[a-z0-9]$/.test(k) || k === 'space' ? { k: 'key', combo: [...held, k].join('+') } : null;
  }
  return { k: 'text', text: key };
}

/** What the text box gained since last time: the inserted text and how many characters were erased. */
export function textDiff(before, after) {
  let i = 0;
  while (i < before.length && i < after.length && before[i] === after[i]) i++;
  return { erase: before.length - i, insert: after.slice(i) };
}

/** The slide remote's buttons. */
export const SLIDES = [
  { id: 'prev', g: 'slide_prev' }, { id: 'next', g: 'slide_next' },
  { id: 'start', g: 'slide_start' }, { id: 'end', g: 'slide_end' }, { id: 'black', g: 'slide_black' }
];

/** The media row. */
export const MEDIA = ['prev_track', 'play_pause', 'next_track', 'volume_down', 'mute', 'volume_up'];
