// Mouse and keyboard for computer control, with the lightest tool each system offers:
//   Windows: the SendInput helper desktop/helpers/win-input.ps1 (hash pinned in desktop/native.js), which also
//            shows the always on top "controlling" bar with Stop, the kill hotkey Ctrl+Alt+Shift+K and the Esc watch.
//   macOS:   CGEvent through `osascript -l JavaScript` (the ObjC bridge, no compiled binary) and System Events for
//            keys and text. Needs the Accessibility permission, detected before the first step.
//   Linux:   xdotool on X11, ydotool on Wayland, when installed; otherwise a plain error that says what to install.
// Coordinates are physical pixels of the virtual desktop. onStop(fn) fires on Esc, the kill hotkey, the Stop
// button of the Windows bar, or when the person moves the mouse far from where control last put it.
import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { defaultRun, hasProgram, isWayland, listDisplays } from './screen.js';
import { createStopWatch } from './stop.js';
import { toPoints, fromPoints } from './coords.js';
import { parseCombo, blockedCombo, winKey, MAC_CODES, MAC_CHARS, MAC_MODS, xdoCombo, ydoKeys } from './keys.js';

export const MAC_ACCESSIBILITY_HINT = 'macOS needs your permission to move the mouse and type. Open System Settings > Privacy and Security > Accessibility, turn on hivedesk (or the Terminal app you started hivedesk from), then try again.';
export const LINUX_X11_HINT = 'To let hivedesk move the mouse and type, install xdotool (for example: sudo apt install xdotool), then try again.';
export const LINUX_WAYLAND_HINT = 'To let hivedesk move the mouse and type on Wayland, install ydotool and start its service (for example: sudo apt install ydotool, then: sudo systemctl enable --now ydotoold), then try again.';

const fail = (code, message, hint) => Object.assign(new Error(message), { code, ...(hint ? { hint } : {}) });
const BUTTONS = { left: 0, middle: 1, right: 2 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Checks an open() target: a web address, a file path or an app name, on one line. */
export function checkTarget(target) {
  const t = String(target ?? '').trim();
  if (!t || t.length > 2000 || /[\r\n\0]/.test(t)) throw fail('bad_target', 'nothing to open');
  return t;
}

const isUrl = (t) => /^(https?|mailto|ftp):/i.test(t);
const isPath = (t) => /^([a-z]:[\\/]|[\\/]|~[\\/]|\.{1,2}[\\/])/i.test(t) || /[\\/]/.test(t);

// ---------- Windows ----------

export function windowsBackend(o) {
  const run = o.run || defaultRun;
  let helper = o.helper || null;
  const events = new EventEmitter();
  const get = async () => {
    if (helper) return helper;
    const { WinHelper } = await import('../remote/helper.js');
    helper = new WinHelper();
    helper.on('exit', () => events.emit('gone'));
    return helper;
  };
  const wire = (h) => {
    if (h._hdWired) return h;
    h._hdWired = true;
    h.on?.('esc', () => events.emit('stop', 'esc'));
    h.on?.('hotkey', () => events.emit('stop', 'hotkey'));
    h.on?.('stop', () => events.emit('stop', 'indicator'));
    return h;
  };
  const w = async () => wire(await get());
  const write = (h, line) => (typeof h._w === 'function' ? h._w(line) : false);
  const press = (h, entry, down) => h.key(entry, down);
  return {
    kind: 'win-input',
    events,
    async move(x, y) { (await w()).move(x, y); },
    async click(x, y, button, double) {
      const h = await w();
      h.move(x, y);
      const b = BUTTONS[button] ?? 0;
      for (let i = 0; i < (double ? 2 : 1); i++) { h.button(b, true); h.button(b, false); }
    },
    async button(x, y, button, down) { const h = await w(); h.move(x, y); h.button(BUTTONS[button] ?? 0, !!down); },
    async type(text) {
      const h = await w();
      // One line of the helper carries up to 64 KB: send long text in pieces.
      const s = String(text);
      for (let i = 0; i < s.length; i += 4000) write(h, `U ${Buffer.from(s.slice(i, i + 4000), 'utf8').toString('base64')}`);
    },
    async key(k) {
      const h = await w();
      const mods = k.mods.map(winKey);
      const main = winKey(k.key);
      if (!main || mods.some((m) => !m)) throw fail('bad_key', `unknown key "${k.key}"`);
      for (const m of mods) press(h, m, true);
      press(h, main, true);
      press(h, main, false);
      for (const m of mods.slice().reverse()) press(h, m, false);
    },
    async scroll(dx, dy) { (await w()).wheel(Math.round(-dx * 120), Math.round(-dy * 120)); },
    async open(target) {
      // The target goes through an environment variable, never through the command text.
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:HD_TARGET'], { env: { HD_TARGET: target } });
    },
    async cursor() {
      const h = await w();
      return new Promise((resolve) => {
        const t = setTimeout(() => { h.off?.('cursor', on); resolve(null); }, 1000);
        const on = (m) => { clearTimeout(t); resolve({ x: m.x, y: m.y }); };
        h.once('cursor', on);
        h.cursor();
      });
    },
    async watch(on) { write(await w(), `E ${on ? 1 : 0}`); },
    async indicator(on, text) { (await w()).indicator(on ? 'control' : 'off', text || ''); },
    release() { helper?.release(); },
    close() { if (helper) { write(helper, 'E 0'); helper.indicator?.('off', ''); if (!o.helper) helper.close(); } }
  };
}

// ---------- macOS ----------

const JXA_MOUSE = `function run(argv) {
  ObjC.import('CoreGraphics');
  var kind = argv[0], x = Number(argv[1]), y = Number(argv[2]), b = Number(argv[3]), n = Number(argv[4]);
  var p = $.CGPointMake(x, y);
  var types = [[1, 2], [25, 26], [3, 4]], cg = [0, 2, 1][b];
  if (kind === 'move') { $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, p, 0)); return 'ok'; }
  $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, p, 0));
  for (var i = 1; i <= n; i++) {
    var d = $.CGEventCreateMouseEvent(null, types[b][0], p, cg);
    $.CGEventSetIntegerValueField(d, 1, i);
    $.CGEventPost(0, d);
    var u = $.CGEventCreateMouseEvent(null, types[b][1], p, cg);
    $.CGEventSetIntegerValueField(u, 1, i);
    $.CGEventPost(0, u);
  }
  return 'ok';
}`;

// One mouse button down or up at a point (drag from the phone touchpad).
const JXA_BUTTON = `function run(argv) {
  ObjC.import('CoreGraphics');
  var p = $.CGPointMake(Number(argv[0]), Number(argv[1])), b = Number(argv[2]), down = argv[3] === '1';
  var types = [[1, 2], [25, 26], [3, 4]], cg = [0, 2, 1][b];
  $.CGEventPost(0, $.CGEventCreateMouseEvent(null, types[b][down ? 0 : 1], p, cg));
  return 'ok';
}`;

const JXA_SCROLL = `function run(argv) {
  ObjC.import('CoreGraphics');
  var dy = Number(argv[0]), dx = Number(argv[1]);
  if (typeof $.CGEventCreateScrollWheelEvent2 === 'function') {
    $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 2, -dy, -dx, 0));
    return 'ok';
  }
  var se = Application('System Events');
  for (var i = 0; i < Math.abs(dy); i++) se.keyCode(dy > 0 ? 125 : 126);
  return 'keys';
}`;

const JXA_CURSOR = `ObjC.import('CoreGraphics'); var p = $.CGEventGetLocation($.CGEventCreate(null)); p.x + ',' + p.y;`;
const JXA_TRUSTED = `ObjC.import('ApplicationServices'); $.AXIsProcessTrusted() ? 'yes' : 'no';`;
const JXA_TYPE = `function run(argv) { Application('System Events').keystroke(argv[0]); return 'ok'; }`;
const JXA_KEY = `function run(argv) {
  var se = Application('System Events');
  var using = argv[2] ? argv[2].split(',') : [];
  if (argv[0] === 'code') se.keyCode(Number(argv[1]), { using: using });
  else se.keystroke(argv[1], { using: using });
  return 'ok';
}`;
// Polls the Esc key (key code 53) of the whole system every 50 ms and prints "esc" when it goes down.
export const JXA_ESC_WATCH = `ObjC.import('CoreGraphics'); ObjC.import('Foundation');
var out = $.NSFileHandle.fileHandleWithStandardOutput, was = false;
while (true) {
  var k = $.CGEventSourceKeyState(1, 53);
  if (k && !was) out.writeData($('esc\\n').dataUsingEncoding($.NSUTF8StringEncoding));
  was = !!k;
  delay(0.05);
}`;

export function macBackend(o) {
  const run = o.run || defaultRun;
  const spawn = o.spawn || nodeSpawn;
  const events = new EventEmitter();
  let displays = null;
  let checked = false;
  let watcher = null;
  let ownEscAt = 0;
  const jxa = (script, args = []) => run('osascript', ['-l', 'JavaScript', '-e', script, ...args.map(String)]);
  const ready = async () => {
    if (!checked) {
      let trusted = 'yes';
      try { trusted = String((await jxa(JXA_TRUSTED)).stdout).trim(); } catch { trusted = 'no'; }
      if (trusted !== 'yes') throw fail('needs_permission', 'macOS has not allowed hivedesk to control the mouse and keyboard', MAC_ACCESSIBILITY_HINT);
      checked = true;
    }
    if (!displays) displays = await listDisplays({ platform: 'darwin', run }).catch(() => []);
  };
  const pt = (x, y) => toPoints({ x, y }, displays);
  return {
    kind: 'mac-cgevent',
    events,
    async move(x, y) { await ready(); const p = pt(x, y); await jxa(JXA_MOUSE, ['move', p.x, p.y, 0, 0]); },
    async click(x, y, button, double) { await ready(); const p = pt(x, y); await jxa(JXA_MOUSE, ['click', p.x, p.y, BUTTONS[button] ?? 0, double ? 2 : 1]); },
    async button(x, y, button, down) { await ready(); const p = pt(x, y); await jxa(JXA_BUTTON, [p.x, p.y, BUTTONS[button] ?? 0, down ? 1 : 0]); },
    async type(text) { await ready(); await jxa(JXA_TYPE, [String(text)]); },
    async key(k) {
      await ready();
      const using = k.mods.map((m) => MAC_MODS[m]).join(',');
      if (k.key === 'escape') ownEscAt = Date.now();
      if (MAC_CODES[k.key] != null) await jxa(JXA_KEY, ['code', MAC_CODES[k.key], using]);
      else if (MAC_MODS[k.key]) throw fail('bad_key', 'a modifier alone cannot be pressed on macOS');
      else await jxa(JXA_KEY, ['char', MAC_CHARS[k.key] || k.key, using]);
    },
    async scroll(dx, dy) { await ready(); await jxa(JXA_SCROLL, [Math.round(dy), Math.round(dx)]); },
    async open(target) { await run('open', isUrl(target) || isPath(target) ? [target] : ['-a', target]); },
    async cursor() {
      try {
        if (!displays) displays = await listDisplays({ platform: 'darwin', run }).catch(() => []);
        const [x, y] = String((await jxa(JXA_CURSOR)).stdout).trim().split(',').map(Number);
        return Number.isFinite(x) && Number.isFinite(y) ? fromPoints({ x, y }, displays) : null;
      } catch { return null; }
    },
    async watch(on) {
      if (on && !watcher) {
        try {
          watcher = spawn('osascript', ['-l', 'JavaScript', '-e', JXA_ESC_WATCH], { stdio: ['ignore', 'pipe', 'ignore'] });
          watcher.on('error', () => { watcher = null; });
          watcher.stdout?.on('data', (d) => { if (String(d).includes('esc') && Date.now() - ownEscAt > 500) events.emit('stop', 'esc'); });
        } catch { watcher = null; }
      } else if (!on && watcher) { try { watcher.kill(); } catch { /* gone */ } watcher = null; }
    },
    async indicator() { /* the app shows the bar on macOS */ },
    release() {},
    close() { if (watcher) { try { watcher.kill(); } catch { /* gone */ } watcher = null; } }
  };
}

// ---------- Linux ----------

/** Parses `xdotool getmouselocation --shell`. */
export function parseMouseLocation(text) {
  const x = /X=(-?\d+)/.exec(String(text || ''));
  const y = /Y=(-?\d+)/.exec(String(text || ''));
  return x && y ? { x: Number(x[1]), y: Number(y[1]) } : null;
}

/** A line reader over `xinput test-xi2 --root`: calls onEsc when a raw key press with keycode 9 (Esc) arrives. */
export function xinputEscParser(onEsc) {
  let buf = '';
  let inPress = false;
  return (chunk) => {
    buf += String(chunk);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (/^EVENT type/.test(line)) inPress = /\(RawKeyPress\)/.test(line);
      else if (inPress) {
        const m = /^\s+detail:\s*(\d+)/.exec(line);
        if (m) { if (m[1] === '9') onEsc(); inPress = false; }
      }
    }
    if (buf.length > 65536) buf = '';
  };
}

export function linuxBackend(o) {
  const env = o.env || process.env;
  const run = o.run || defaultRun;
  const spawn = o.spawn || nodeSpawn;
  const has = o.has || ((n) => hasProgram(n, env, 'linux'));
  const events = new EventEmitter();
  const wayland = isWayland(env);
  const tool = wayland ? (has('ydotool') ? 'ydotool' : null) : (has('xdotool') ? 'xdotool' : null);
  if (!tool) throw fail('no_input', wayland ? 'ydotool is not installed' : 'xdotool is not installed', wayland ? LINUX_WAYLAND_HINT : LINUX_X11_HINT);
  let watcher = null;
  let ownEscAt = 0;
  const detached = (cmd, args) => {
    const c = spawn(cmd, args, { detached: true, stdio: 'ignore', env });
    c.on?.('error', () => {});
    c.unref?.();
  };
  const x = (args) => run('xdotool', args, { env });
  const y = (args) => run('ydotool', args, { env });
  const YBTN = { left: '0xC0', right: '0xC1', middle: '0xC2' };
  return {
    kind: tool === 'xdotool' ? 'x11-xdotool' : 'wayland-ydotool',
    events,
    async move(px, py) {
      if (tool === 'xdotool') await x(['mousemove', String(px | 0), String(py | 0)]);
      else await y(['mousemove', '--absolute', '-x', String(px | 0), '-y', String(py | 0)]);
    },
    async click(px, py, button, double) {
      if (tool === 'xdotool') {
        const b = String((BUTTONS[button] ?? 0) + 1);
        await x(['mousemove', String(px | 0), String(py | 0), 'click', ...(double ? ['--repeat', '2'] : []), b]);
      } else {
        await y(['mousemove', '--absolute', '-x', String(px | 0), '-y', String(py | 0)]);
        await y(['click', ...(double ? ['--repeat', '2'] : []), YBTN[button] || YBTN.left]);
      }
    },
    async button(px, py, button, down) {
      if (tool === 'xdotool') await x(['mousemove', String(px | 0), String(py | 0), down ? 'mousedown' : 'mouseup', String((BUTTONS[button] ?? 0) + 1)]);
      else {
        await y(['mousemove', '--absolute', '-x', String(px | 0), '-y', String(py | 0)]);
        // ydotool: 0x40 press, 0x80 release, low bits the button
        await y(['click', `0x${((down ? 0x40 : 0x80) | (BUTTONS[button] ?? 0)).toString(16)}`]);
      }
    },
    async type(text) {
      if (tool === 'xdotool') await x(['type', '--delay', '12', '--', String(text)]);
      else await y(['type', '--', String(text)]);
    },
    async key(k) {
      if (k.key === 'escape') ownEscAt = Date.now();
      if (tool === 'xdotool') await x(['key', '--clearmodifiers', xdoCombo(k)]);
      else await y(['key', ...ydoKeys(k)]);
    },
    async scroll(dx, dy) {
      if (tool === 'xdotool') {
        // X11 buttons: 4 up, 5 down, 6 left, 7 right.
        if (dy) await x(['click', '--repeat', String(Math.min(20, Math.abs(dy))), dy > 0 ? '5' : '4']);
        if (dx) await x(['click', '--repeat', String(Math.min(20, Math.abs(dx))), dx > 0 ? '7' : '6']);
      } else {
        await y(['mousemove', '--wheel', '-x', String(Math.round(dx)), '-y', String(Math.round(-dy))]);
      }
    },
    async open(target) {
      if (isUrl(target) || isPath(target)) { detached('xdg-open', [target]); return; }
      if (!/^[\w.+-]+$/.test(target)) throw fail('bad_target', 'that is not an app name');
      if (has(target)) detached(target, []);
      else if (has('gtk-launch')) detached('gtk-launch', [target]);
      else throw fail('not_found', `no app called "${target}" was found`);
    },
    async cursor() {
      if (tool !== 'xdotool') return null; // Wayland does not tell other programs where the pointer is.
      try { return parseMouseLocation(String((await x(['getmouselocation', '--shell'])).stdout)); } catch { return null; }
    },
    async watch(on) {
      if (on && !watcher && !wayland && has('xinput')) {
        try {
          watcher = spawn('xinput', ['test-xi2', '--root'], { stdio: ['ignore', 'pipe', 'ignore'], env });
          watcher.on('error', () => { watcher = null; });
          watcher.stdout?.on('data', xinputEscParser(() => { if (Date.now() - ownEscAt > 500) events.emit('stop', 'esc'); }));
        } catch { watcher = null; }
      } else if (!on && watcher) { try { watcher.kill(); } catch { /* gone */ } watcher = null; }
    },
    async indicator() { /* the app shows the bar on Linux */ },
    release() {
      if (tool === 'xdotool') run('xdotool', ['keyup', 'ctrl', 'shift', 'alt', 'super'], { env }).catch(() => {});
    },
    close() { if (watcher) { try { watcher.kill(); } catch { /* gone */ } watcher = null; } }
  };
}

/** What input can do here, without starting anything. */
export function inputSupport({ platform = process.platform, env = process.env, has } = {}) {
  const h = has || ((n) => hasProgram(n, env, platform));
  if (platform === 'win32') return { ok: true, kind: 'win-input', indicator: true, esc: true, hardMove: true };
  if (platform === 'darwin') return { ok: true, kind: 'mac-cgevent', indicator: false, esc: true, hardMove: true, permission: 'accessibility', hint: MAC_ACCESSIBILITY_HINT };
  if (platform === 'linux') {
    if (isWayland(env)) return h('ydotool') ? { ok: true, kind: 'wayland-ydotool', indicator: false, esc: false, hardMove: false } : { ok: false, code: 'no_input', hint: LINUX_WAYLAND_HINT };
    return h('xdotool') ? { ok: true, kind: 'x11-xdotool', indicator: false, esc: h('xinput'), hardMove: true } : { ok: false, code: 'no_input', hint: LINUX_X11_HINT };
  }
  return { ok: false, code: 'unsupported', hint: 'Computer control works on Windows, macOS and Linux.' };
}

/**
 * The input object of contracts.md.
 * @param {{ platform?: string, runner?: Function, run?: Function, spawn?: Function, env?: object, has?: Function, helper?: object,
 *           backend?: object, thresholdPx?: number, watchMs?: number, indicatorText?: string }} [opts]
 */
export function createInput(opts = {}) {
  const platform = opts.platform || process.platform;
  const o = { ...opts, run: opts.run || opts.runner };
  const backend = opts.backend || (platform === 'win32' ? windowsBackend(o) : platform === 'darwin' ? macBackend(o) : platform === 'linux' ? linuxBackend(o) : null);
  if (!backend) throw fail('unsupported', 'computer control is not supported on this system', 'Computer control works on Windows, macOS and Linux.');
  const listeners = new Set();
  let armed = false;
  let closed = false;
  const fire = (reason) => {
    if (!armed) return;
    for (const fn of [...listeners]) { try { fn(reason); } catch { /* next */ } }
  };
  backend.events?.on('stop', (reason) => fire(reason));
  const watch = createStopWatch({ readCursor: () => backend.cursor(), onStop: fire, thresholdPx: opts.thresholdPx });

  async function arm() {
    if (armed || closed) return;
    armed = true;
    try { await backend.watch?.(true); } catch { /* best effort */ }
    try { await backend.indicator?.(true, opts.indicatorText || 'hivedesk is controlling this computer. Esc or Ctrl+Alt+Shift+K stops it.'); } catch { /* best effort */ }
    watch.start(opts.watchMs);
  }
  async function disarm() {
    if (!armed) return;
    armed = false;
    watch.stop();
    try { await backend.watch?.(false); } catch { /* best effort */ }
    try { await backend.indicator?.(false, ''); } catch { /* best effort */ }
  }
  const guard = () => { if (closed) throw fail('closed', 'input is closed'); };

  return {
    kind: backend.kind,
    async move(x, y) { guard(); await arm(); watch.noteMove(x, y); await backend.move(Math.round(x), Math.round(y)); },
    async click(x, y, { button = 'left', double = false } = {}) {
      guard(); await arm();
      if (!['left', 'right', 'middle'].includes(button)) throw fail('bad_button', 'unknown mouse button');
      watch.noteMove(x, y);
      await backend.click(Math.round(x), Math.round(y), button, !!double);
    },
    /** One button down or up at a point (a drag: down, moves, up). */
    async button(x, y, { button = 'left', down = true } = {}) {
      guard(); await arm();
      if (!['left', 'right', 'middle'].includes(button)) throw fail('bad_button', 'unknown mouse button');
      if (typeof backend.button !== 'function') throw fail('unsupported', 'this system cannot hold a mouse button down');
      watch.noteMove(x, y);
      await backend.button(Math.round(x), Math.round(y), button, !!down);
    },
    async type(text) { guard(); await arm(); const s = String(text ?? ''); if (s) await backend.type(s.slice(0, 20000)); },
    async key(combo) {
      guard(); await arm();
      const k = parseCombo(combo);
      if (blockedCombo(k)) throw fail('blocked_key', `the combination "${combo}" is not pressed by computer control`);
      await backend.key(k);
    },
    async scroll(dx, dy) { guard(); await arm(); await backend.scroll(Number(dx) || 0, Number(dy) || 0); },
    async open(target) { guard(); await arm(); await backend.open(checkTarget(target)); await sleep(0); },
    async cursor() { return backend.cursor(); },
    /** Checks the hard mouse move rule now (the loop also polls it). */
    checkMoved() { return watch.check(); },
    async indicator(text) { opts.indicatorText = text; if (armed) { try { await backend.indicator?.(true, text); } catch { /* best effort */ } } },
    arm,
    disarm,
    release() { try { backend.release(); } catch { /* best effort */ } disarm(); },
    close() { if (closed) return; disarm(); closed = true; try { backend.close(); } catch { /* best effort */ } listeners.clear(); },
    onStop(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
}
