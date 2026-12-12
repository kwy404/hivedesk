// The phone as the computer's mouse, keyboard, air mouse and presentation remote (owner goal "Phone and PC
// control each other", part A). The phone sends small batches of events in its encrypted session (op 'input',
// grant phone.input, src/phone/hub.js); this module turns them into the same input layer computer control uses
// (src/control/input.js createInput: SendInput on Windows, CGEvent on macOS, xdotool or ydotool on Linux), so the
// same blocked keys, the Esc stop and the "controlling" bar apply.
//
// Events (all optional fields bounded and cleaned by normalizeEvents):
//   { k: 'move', dx, dy }                  relative pointer move in screen pixels (touchpad, air mouse)
//   { k: 'abs', x, y, d? }                 absolute point 0..1 on display d (mirror touch, laser)
//   { k: 'click', b: 'left'|'right'|'middle', n: 1|2 }
//   { k: 'btn', b, down }                  button held for a drag
//   { k: 'wheel', dx, dy }                 scroll in lines (two finger scroll, inertia from the phone)
//   { k: 'key', combo }                    "ctrl+c", "alt+tab", "enter", "f5"
//   { k: 'text', text }                    typed or dictated text, straight into the focused field
//   { k: 'gesture', g }                    back, forward, apps, desktop_left, desktop_right, show_desktop, zoom_in, zoom_out,
//                                          slide_next, slide_prev, slide_start, slide_end, slide_black
//   { k: 'media', m }                      volume_up, volume_down, mute, play_pause, next_track, prev_track
//   { k: 'laser', x, y, on }               the presentation laser dot, drawn on the computer's screen
// Every phone that is moving the pointer shows on the computer (live 'phone.input' and the bar); the stop key or a
// hard mouse move by the person at the computer pauses phone input until they resume it there.

import { EventEmitter } from 'node:events';

export const MAX_EVENTS = 200;
export const IDLE_MS = 15_000;
const BUTTONS = ['left', 'right', 'middle'];
export const GESTURES = ['back', 'forward', 'apps', 'desktop_left', 'desktop_right', 'show_desktop', 'zoom_in', 'zoom_out', 'slide_next', 'slide_prev', 'slide_start', 'slide_end', 'slide_black'];
export const MEDIA = ['volume_up', 'volume_down', 'mute', 'play_pause', 'next_track', 'prev_track'];

const err = (code, message) => Object.assign(new Error(message), { code });
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Cleans one batch from the phone: known kinds only, numbers bounded, strings cut. */
export function normalizeEvents(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list.slice(0, MAX_EVENTS) : []) {
    if (!e || typeof e !== 'object') continue;
    switch (e.k) {
      case 'move': if (fin(e.dx) && fin(e.dy)) out.push({ k: 'move', dx: clamp(e.dx, -4000, 4000), dy: clamp(e.dy, -4000, 4000) }); break;
      case 'abs': if (fin(e.x) && fin(e.y)) out.push({ k: 'abs', x: clamp(e.x, 0, 1), y: clamp(e.y, 0, 1), d: Number.isInteger(e.d) && e.d >= 0 && e.d < 16 ? e.d : 0 }); break;
      case 'click': out.push({ k: 'click', b: BUTTONS.includes(e.b) ? e.b : 'left', n: e.n === 2 ? 2 : 1 }); break;
      case 'btn': if (typeof e.down === 'boolean') out.push({ k: 'btn', b: BUTTONS.includes(e.b) ? e.b : 'left', down: e.down }); break;
      case 'wheel': if (fin(e.dx) && fin(e.dy)) out.push({ k: 'wheel', dx: clamp(Math.round(e.dx), -50, 50), dy: clamp(Math.round(e.dy), -50, 50) }); break;
      case 'key': if (typeof e.combo === 'string' && e.combo.length <= 60) out.push({ k: 'key', combo: e.combo }); break;
      case 'text': if (typeof e.text === 'string' && e.text) out.push({ k: 'text', text: e.text.slice(0, 4000) }); break;
      case 'gesture': if (GESTURES.includes(e.g)) out.push({ k: 'gesture', g: e.g }); break;
      case 'media': if (MEDIA.includes(e.m)) out.push({ k: 'media', m: e.m }); break;
      case 'laser': if (fin(e.x) && fin(e.y)) out.push({ k: 'laser', x: clamp(e.x, 0, 1), y: clamp(e.y, 0, 1), on: e.on !== false }); break;
      default:
    }
  }
  return out;
}

/** The key combination of a gesture on each system, or null when the system has none. */
export function gestureKeys(g, platform = process.platform) {
  const mac = platform === 'darwin';
  const win = platform === 'win32';
  switch (g) {
    case 'back': return mac ? 'meta+bracketleft' : 'alt+left';
    case 'forward': return mac ? 'meta+bracketright' : 'alt+right';
    case 'apps': return mac ? 'ctrl+up' : win ? 'meta+tab' : 'meta';
    case 'desktop_left': return mac ? 'ctrl+left' : win ? 'ctrl+meta+left' : 'ctrl+alt+left';
    case 'desktop_right': return mac ? 'ctrl+right' : win ? 'ctrl+meta+right' : 'ctrl+alt+right';
    case 'show_desktop': return mac ? 'f11' : 'meta+d';
    case 'zoom_in': return mac ? 'meta+equal' : 'ctrl+equal';
    case 'zoom_out': return mac ? 'meta+minus' : 'ctrl+minus';
    // Presentations: PowerPoint, Impress, Keynote and slides in a browser all take these.
    case 'slide_next': return 'pagedown';
    case 'slide_prev': return 'pageup';
    case 'slide_start': return mac ? 'meta+alt+p' : 'f5';
    case 'slide_end': return 'escape';
    case 'slide_black': return 'b';
    default: return null;
  }
}

// macOS media keys: a system defined event (NX_KEYTYPE_*) down and up through the Cocoa bridge.
const MAC_MEDIA = { volume_up: 0, volume_down: 1, mute: 7, play_pause: 16, next_track: 17, prev_track: 18 };
export const JXA_MEDIA = `function run(argv) {
  ObjC.import('Cocoa');
  var code = Number(argv[0]);
  [true, false].forEach(function (down) {
    var e = $.NSEvent.otherEventWithTypeLocationModifierFlagsTimestampWindowNumberContextSubtypeData1Data2(14, $.NSMakePoint(0, 0), down ? 0xa00 : 0xb00, 0, 0, 0, 8, (code << 16) | ((down ? 0xa : 0xb) << 8), -1);
    $.CGEventPost(0, e.CGEvent);
  });
  return 'ok';
}`;
// Windows: the virtual key of each media key, sent as a character code through WScript.Shell.
const WIN_MEDIA = { volume_up: 175, volume_down: 174, mute: 173, play_pause: 179, next_track: 176, prev_track: 177 };
const XF86 = { volume_up: 'XF86AudioRaiseVolume', volume_down: 'XF86AudioLowerVolume', mute: 'XF86AudioMute', play_pause: 'XF86AudioPlay', next_track: 'XF86AudioNext', prev_track: 'XF86AudioPrev' };

/** The program and arguments that press one media key on this system, or null. */
export function mediaCommand(m, { platform = process.platform, wayland = false } = {}) {
  if (!MEDIA.includes(m)) return null;
  if (platform === 'win32') return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys([char]${WIN_MEDIA[m]})`] };
  if (platform === 'darwin') return { cmd: 'osascript', args: ['-l', 'JavaScript', '-e', JXA_MEDIA, String(MAC_MEDIA[m])] };
  if (platform === 'linux') return wayland ? null : { cmd: 'xdotool', args: ['key', XF86[m]] };
  return null;
}

/**
 * A backend for createInput() that records every call instead of (or as well as) moving the real mouse. The engine
 * uses it when HIVEDESK_INPUT_RECORD is set (the smoke test checks what reached the input layer); 'tee' passes
 * each call on to the real backend too.
 */
export function recordingBackend({ real = null, only = null, keep = 500, width = 1920, height = 1080 } = {}) {
  const events = new EventEmitter();
  const log = [];
  let pos = { x: Math.round(width / 2), y: Math.round(height / 2) };
  const note = (e) => { log.push({ ...e, at: Date.now() }); if (log.length > keep) log.shift(); };
  // only: the calls passed on to the real backend ('tee-move' passes pointer moves only, so a test never clicks or types for real)
  const pass = async (name, ...args) => { if (real && typeof real[name] === 'function' && (!only || only.includes(name))) await real[name](...args); };
  real?.events?.on?.('stop', (r) => events.emit('stop', r));
  return {
    kind: real ? `recorded+${real.kind}` : 'recorded',
    events,
    log,
    async move(x, y) { pos = { x, y }; note({ k: 'move', x, y }); await pass('move', x, y); },
    async click(x, y, button, double) { pos = { x, y }; note({ k: 'click', x, y, button, double: !!double }); await pass('click', x, y, button, double); },
    async button(x, y, button, down) { pos = { x, y }; note({ k: 'button', x, y, button, down: !!down }); await pass('button', x, y, button, down); },
    async type(text) { note({ k: 'type', text }); await pass('type', text); },
    async key(k) { note({ k: 'key', mods: k.mods.slice(), key: k.key }); await pass('key', k); },
    async scroll(dx, dy) { note({ k: 'scroll', dx, dy }); await pass('scroll', dx, dy); },
    async open(target) { note({ k: 'open', target }); },
    async cursor() { if (real?.cursor) { const c = await real.cursor().catch(() => null); if (c) return c; } return { ...pos }; },
    async watch(on) { await pass('watch', on); },
    async indicator(on, text) { note({ k: 'indicator', on: !!on, text: on ? text : '' }); await pass('indicator', on, text); },
    release() { try { real?.release?.(); } catch { /* best effort */ } },
    close() { try { real?.close?.(); } catch { /* best effort */ } }
  };
}

/**
 * The phone input service of the engine.
 * @param {{ makeInput: () => object, displays?: () => Promise<Array<{ x, y, width, height, primary? }>>,
 *   media?: (m: string) => Promise<void>, laser?: (p: { x, y, on, deviceId }) => void,
 *   live?: (type: string, data: object) => void, onPaused?: (deviceId: string, reason: string) => void,
 *   now?: () => number, idleMs?: number, recorded?: () => Array<object> | null }} o
 */
export function createPhoneInput(o) {
  const now = o.now || (() => Date.now());
  const idleMs = o.idleMs ?? IDLE_MS;
  const devices = new Map(); // deviceId -> { name, last, paused, reason, drag }
  let input = null;
  let pos = null;
  let bounds = null;
  let idleTimer = null;
  let stopOff = null;

  const activeList = () => [...devices.entries()].filter(([, d]) => now() - d.last < idleMs || d.paused).map(([deviceId, d]) => ({ deviceId, name: d.name, paused: !!d.paused, reason: d.reason || null, since: d.since }));
  const announce = () => { try { o.live?.('phone.input', { active: activeList() }); } catch { /* a window must not break input */ } };

  async function screen() {
    if (bounds) return bounds;
    let list = [];
    try { list = (await o.displays?.()) || []; } catch { list = []; }
    list = list.filter((d) => fin(d.width) && fin(d.height) && d.width > 0 && d.height > 0);
    if (!list.length) list = [{ x: 0, y: 0, width: 1920, height: 1080, primary: true }];
    const minX = Math.min(...list.map((d) => d.x || 0));
    const minY = Math.min(...list.map((d) => d.y || 0));
    const maxX = Math.max(...list.map((d) => (d.x || 0) + d.width));
    const maxY = Math.max(...list.map((d) => (d.y || 0) + d.height));
    bounds = { list, minX, minY, maxX: maxX - 1, maxY: maxY - 1, primary: list.find((d) => d.primary) || list[0] };
    return bounds;
  }

  function getInput() {
    if (input) return input;
    input = o.makeInput();
    stopOff = input.onStop?.((reason) => pauseAll(reason || 'stop'));
    return input;
  }

  function pauseAll(reason) {
    for (const [deviceId, d] of devices) {
      if (d.paused) continue;
      d.paused = true;
      d.reason = reason;
      try { o.onPaused?.(deviceId, reason); } catch { /* the phone may be gone */ }
    }
    try { input?.release?.(); } catch { /* best effort */ }
    announce();
  }

  function scheduleIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!activeList().some((d) => !d.paused)) { try { input?.disarm?.(); } catch { /* best effort */ } }
      announce();
      if (activeList().length) scheduleIdle();
    }, idleMs + 50);
    idleTimer.unref?.();
  }

  async function start() {
    const b = await screen();
    if (pos) return pos;
    const c = await getInput().cursor?.().catch(() => null);
    pos = c && fin(c.x) && fin(c.y) ? { x: c.x, y: c.y } : { x: Math.round(b.primary.x + b.primary.width / 2), y: Math.round(b.primary.y + b.primary.height / 2) };
    return pos;
  }

  const absPoint = (b, e) => {
    const d = b.list[e.d] || b.primary;
    return { x: Math.round((d.x || 0) + e.x * (d.width - 1)), y: Math.round((d.y || 0) + e.y * (d.height - 1)) };
  };

  /**
   * Applies one batch from a phone. Resolves { applied, refused?, pos }.
   */
  async function apply(deviceId, name, list) {
    const evs = normalizeEvents(list);
    let d = devices.get(deviceId);
    const fresh = !d || now() - d.last >= idleMs;
    if (!d) { d = { name: String(name || 'phone').slice(0, 40), last: 0, paused: false, since: now() }; devices.set(deviceId, d); }
    if (d.paused) return { applied: 0, paused: true, reason: d.reason };
    d.name = String(name || d.name).slice(0, 40);
    d.last = now();
    if (fresh) { d.since = now(); announce(); }
    scheduleIdle();
    if (!evs.length) return { applied: 0 };
    const inp = getInput();
    const b = await screen();
    let p = await start();
    let applied = 0;
    for (const e of evs) {
      if (d.paused) break;
      try {
        switch (e.k) {
          case 'move':
            p = { x: clamp(Math.round(p.x + e.dx), b.minX, b.maxX), y: clamp(Math.round(p.y + e.dy), b.minY, b.maxY) };
            await inp.move(p.x, p.y);
            break;
          case 'abs':
            p = absPoint(b, e);
            await inp.move(p.x, p.y);
            break;
          case 'click':
            await inp.click(p.x, p.y, { button: e.b, double: e.n === 2 });
            break;
          case 'btn':
            await inp.button(p.x, p.y, { button: e.b, down: e.down });
            d.drag = e.down ? e.b : null;
            break;
          case 'wheel':
            await inp.scroll(e.dx, e.dy);
            break;
          case 'key':
            await inp.key(e.combo);
            break;
          case 'text':
            await inp.type(e.text);
            break;
          case 'gesture': {
            const combo = gestureKeys(e.g, o.platform);
            if (combo) await inp.key(combo);
            break;
          }
          case 'media':
            if (o.media) await o.media(e.m);
            break;
          case 'laser': {
            const at = absPoint(b, { ...e, d: b.list.indexOf(b.primary) });
            o.laser?.({ ...at, on: e.on, deviceId });
            break;
          }
          default:
        }
        applied++;
      } catch (ex) {
        if (ex?.code === 'blocked_key' || ex?.code === 'bad_key' || ex?.code === 'bad_button') continue;
        pos = p;
        throw ex;
      }
    }
    pos = p;
    return { applied, pos: { ...p } };
  }

  return {
    apply,
    /** The person at the computer resumes a paused phone (after Esc or a hard mouse move). */
    resume(deviceId) {
      const d = devices.get(deviceId);
      if (!d) return { resumed: false };
      d.paused = false;
      d.reason = null;
      d.last = now();
      announce();
      return { resumed: true };
    },
    /** One phone stops (disconnect, grant turned off, session closed); a held button is let go. */
    stop(deviceId) {
      const d = devices.get(deviceId);
      if (!d) return { stopped: false };
      devices.delete(deviceId);
      if (d.drag && input) input.button?.(pos?.x || 0, pos?.y || 0, { button: d.drag, down: false }).catch?.(() => {});
      if (!devices.size) { try { input?.disarm?.(); } catch { /* best effort */ } }
      announce();
      return { stopped: true };
    },
    status() { return { active: activeList(), recorded: !!o.recorded }; },
    recent(n = 100) { const log = o.recorded?.() || null; return log ? log.slice(-Math.max(1, Math.min(500, n))) : null; },
    close() {
      clearTimeout(idleTimer);
      stopOff?.();
      try { input?.release?.(); input?.close?.(); } catch { /* closing */ }
      input = null;
      devices.clear();
    }
  };
}
