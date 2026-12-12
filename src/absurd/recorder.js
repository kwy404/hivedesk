// Records what the person does with the mouse and keyboard while "Watch me" is on, for the workflow learner
// (src/absurd/teach.js). Only while recording, only on this computer, nothing is sent anywhere.
//   Linux (X11): `xinput test-xi2 --root` raw button and key presses (the same stream computer control already
//     reads for Esc), the pointer position from the input backend at each click, key codes to characters with
//     `xmodmap -pke`. Wayland does not let apps see input: there the window says so.
//   Windows: a PowerShell helper polls GetAsyncKeyState and GetCursorPos every 15 ms (DPI aware, so physical
//     pixels) and prints one JSON line per click or key.
//   macOS: a JXA helper polls the mouse buttons and the key states of the system; it needs the same Accessibility
//     permission as computer control. Keys follow the US layout there.
// Every recorder emits { t: 'click', x, y, button, at } and { t: 'key', key, at } where key is one character or a
// name (enter, tab, backspace, escape, up, down, left, right, delete).
import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { hasProgram, isWayland, defaultRun } from '../control/screen.js';

/** `xmodmap -pke` to { keycode: [plain, shifted] }. */
export function parseXmodmap(text) {
  const map = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^keycode\s+(\d+)\s*=\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const syms = m[2].trim().split(/\s+/);
    if (syms[0]) map[m[1]] = [syms[0], syms[1] || syms[0]];
  }
  return map;
}

const KEYSYMS = { space: ' ', Return: 'enter', KP_Enter: 'enter', Tab: 'tab', BackSpace: 'backspace', Escape: 'escape', Delete: 'delete', Up: 'up', Down: 'down', Left: 'left', Right: 'right',
  period: '.', comma: ',', minus: '-', equal: '=', slash: '/', at: '@', underscore: '_', colon: ':', semicolon: ';', apostrophe: "'", quotedbl: '"', exclam: '!', question: '?',
  parenleft: '(', parenright: ')', plus: '+', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', asterisk: '*', bracketleft: '[', bracketright: ']', backslash: '\\', grave: '`', asciitilde: '~', less: '<', greater: '>', bar: '|', braceleft: '{', braceright: '}', asciicircum: '^' };
export function keysymToKey(sym) {
  if (!sym) return null;
  if (sym.length === 1) return sym;
  if (KEYSYMS[sym]) return KEYSYMS[sym];
  if (/^KP_\d$/.test(sym)) return sym.slice(3);
  return null;
}

/** A reader over `xinput test-xi2 --root`: raw button presses and key presses/releases. */
export function xinputParser(on) {
  let buf = '';
  let type = null;
  return (chunk) => {
    buf += String(chunk);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const ev = /^EVENT type \d+ \((Raw\w+)\)/.exec(line);
      if (ev) { type = ev[1]; continue; }
      if (/^EVENT type/.test(line)) { type = null; continue; }
      const d = /^\s+detail:\s*(\d+)/.exec(line);
      if (d && type) { on(type, Number(d[1])); type = null; }
    }
    if (buf.length > 65536) buf = '';
  };
}

const SHIFT_CODES = new Set([50, 62]);

function linuxRecorder(o) {
  const spawn = o.spawn || nodeSpawn;
  const run = o.run || defaultRun;
  const out = new EventEmitter();
  let child = null;
  let keymap = {};
  let shift = false;
  return {
    kind: 'xinput',
    events: out,
    async start() {
      try { keymap = parseXmodmap((await run('xmodmap', ['-pke'])).stdout); } catch { keymap = {}; }
      child = spawn('xinput', ['test-xi2', '--root'], { stdio: ['ignore', 'pipe', 'ignore'] });
      child.on('error', (err) => out.emit('error', err));
      child.stdout.on('data', xinputParser(async (type, detail) => {
        const at = Date.now();
        if (type === 'RawButtonPress' && (detail === 1 || detail === 3)) {
          const p = await o.cursor?.().catch(() => null);
          if (p) out.emit('event', { t: 'click', x: p.x, y: p.y, button: detail === 3 ? 'right' : 'left', at });
        } else if (type === 'RawKeyPress') {
          if (SHIFT_CODES.has(detail)) { shift = true; return; }
          const syms = keymap[String(detail)];
          const key = keysymToKey(syms ? syms[shift ? 1 : 0] : null);
          if (key) out.emit('event', { t: 'key', key, at });
        } else if (type === 'RawKeyRelease' && SHIFT_CODES.has(detail)) shift = false;
      }));
    },
    stop() { try { child?.kill(); } catch { /* gone */ } child = null; }
  };
}

export const WIN_RECORDER = `
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class HdRec {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
}
'@
[void][HdRec]::SetProcessDPIAware()
$codes = @(1,2) + (8,9,13,27,32,37,38,39,40,46) + (48..57) + (65..90) + (96..105) + (186..192) + (219..222)
$down = @{}
foreach ($c in $codes) { $down[$c] = $false }
[Console]::Out.WriteLine('{"t":"ready"}')
while ($true) {
  foreach ($c in $codes) {
    $s = ([HdRec]::GetAsyncKeyState($c) -band 0x8000) -ne 0
    if ($s -and -not $down[$c]) {
      if ($c -le 2) { $p = New-Object HdRec+POINT; [void][HdRec]::GetCursorPos([ref]$p); [Console]::Out.WriteLine('{"t":"click","b":' + $c + ',"x":' + $p.X + ',"y":' + $p.Y + '}') }
      else { $sh = (([HdRec]::GetAsyncKeyState(16) -band 0x8000) -ne 0); [Console]::Out.WriteLine('{"t":"key","vk":' + $c + ',"shift":' + $sh.ToString().ToLower() + '}') }
      [Console]::Out.Flush()
    }
    $down[$c] = $s
  }
  Start-Sleep -Milliseconds 15
}
`;

const VK_NAMES = { 8: 'backspace', 9: 'tab', 13: 'enter', 27: 'escape', 32: ' ', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 46: 'delete' };
const VK_OEM = { 186: [';', ':'], 187: ['=', '+'], 188: [',', '<'], 189: ['-', '_'], 190: ['.', '>'], 191: ['/', '?'], 192: ['`', '~'], 219: ['[', '{'], 220: ['\\', '|'], 221: [']', '}'], 222: ["'", '"'] };
const SHIFT_DIGITS = ')!@#$%^&*(';
/** A Windows virtual key code to a key (US layout for the symbols). */
export function vkToKey(vk, shift) {
  if (VK_NAMES[vk]) return VK_NAMES[vk];
  if (vk >= 65 && vk <= 90) return shift ? String.fromCharCode(vk) : String.fromCharCode(vk + 32);
  if (vk >= 48 && vk <= 57) return shift ? SHIFT_DIGITS[vk - 48] : String(vk - 48);
  if (vk >= 96 && vk <= 105) return String(vk - 96);
  if (VK_OEM[vk]) return VK_OEM[vk][shift ? 1 : 0];
  return null;
}

/** One JSON line of the Windows or macOS helper to a recorder event (null for anything else). */
export function helperLine(line, at = Date.now()) {
  let j;
  try { j = JSON.parse(String(line).trim()); } catch { return null; }
  if (j?.t === 'click' && Number.isFinite(j.x) && Number.isFinite(j.y)) return { t: 'click', x: Math.round(j.x), y: Math.round(j.y), button: j.b === 2 ? 'right' : 'left', at };
  if (j?.t === 'key' && Number.isFinite(j.vk)) { const key = vkToKey(j.vk, !!j.shift); return key ? { t: 'key', key, at } : null; }
  if (j?.t === 'key' && typeof j.key === 'string' && j.key) return { t: 'key', key: j.key, at };
  return null;
}

function lineRecorder(kind, cmd, args, o, map = (e) => e) {
  const spawn = o.spawn || nodeSpawn;
  const out = new EventEmitter();
  let child = null;
  return {
    kind,
    events: out,
    async start() {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      child.on('error', (err) => out.emit('error', err));
      let buf = '';
      child.stdout.on('data', async (d) => {
        buf += String(d);
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          const ev = helperLine(line);
          if (ev) out.emit('event', await map(ev));
        }
      });
    },
    stop() { try { child?.kill(); } catch { /* gone */ } child = null; }
  };
}

// macOS key codes (US layout) of the keys a workflow types, and the mouse in points (mapped to pixels).
const MAC_KEYS = { 0: 'a', 1: 's', 2: 'd', 3: 'f', 4: 'h', 5: 'g', 6: 'z', 7: 'x', 8: 'c', 9: 'v', 11: 'b', 12: 'q', 13: 'w', 14: 'e', 15: 'r', 16: 'y', 17: 't', 18: '1', 19: '2', 20: '3', 21: '4', 22: '6', 23: '5', 24: '=', 25: '9', 26: '7', 27: '-', 28: '8', 29: '0', 30: ']', 31: 'o', 32: 'u', 33: '[', 34: 'i', 35: 'p', 36: 'enter', 37: 'l', 38: 'j', 39: "'", 40: 'k', 41: ';', 42: '\\', 43: ',', 44: '/', 45: 'n', 46: 'm', 47: '.', 48: 'tab', 49: ' ', 51: 'backspace', 53: 'escape', 123: 'left', 124: 'right', 125: 'down', 126: 'up' };
export const MAC_RECORDER = `ObjC.import('CoreGraphics'); ObjC.import('Foundation'); ObjC.import('AppKit');
var out = $.NSFileHandle.fileHandleWithStandardOutput;
var codes = [${Object.keys(MAC_KEYS).join(',')}], was = {}, mouse = 0;
function say(s) { out.writeData($(s + '\\n').dataUsingEncoding($.NSUTF8StringEncoding)); }
say('{"t":"ready"}');
while (true) {
  var b = $.NSEvent.pressedMouseButtons;
  if (b && !mouse) { var p = $.CGEventGetLocation($.CGEventCreate(null)); say('{"t":"click","b":' + ((b & 2) ? 2 : 1) + ',"x":' + p.x + ',"y":' + p.y + ',"points":true}'); }
  mouse = b;
  var shift = $.CGEventSourceKeyState(1, 56) || $.CGEventSourceKeyState(1, 60);
  for (var i = 0; i < codes.length; i++) {
    var k = $.CGEventSourceKeyState(1, codes[i]);
    if (k && !was[codes[i]]) say('{"t":"key","mac":' + codes[i] + ',"shift":' + (shift ? 'true' : 'false') + '}');
    was[codes[i]] = k;
  }
  delay(0.02);
}`;
export function macKey(code, shift) {
  const k = MAC_KEYS[code];
  if (!k) return null;
  if (shift && k.length === 1 && /[a-z]/.test(k)) return k.toUpperCase();
  if (shift && k.length === 1 && /\d/.test(k)) return SHIFT_DIGITS[Number(k)];
  return k;
}

/** What recording needs here, in plain words, before starting. */
export function recorderSupport({ platform = process.platform, env = process.env, has } = {}) {
  const hasP = has || ((n) => hasProgram(n, env, platform));
  if (platform === 'win32') return { ok: true, kind: 'windows-poll' };
  if (platform === 'darwin') return { ok: true, kind: 'mac-poll', note: 'needs_accessibility' };
  if (platform === 'linux') {
    if (isWayland(env) && !env.DISPLAY) return { ok: false, code: 'wayland', hint: 'Wayland does not let apps see the mouse and keys of other windows. Log in with an X11 session to record.' };
    if (!hasP('xinput')) return { ok: false, code: 'no_xinput', hint: 'To record, install xinput (for example: sudo apt install xinput), then try again.' };
    return { ok: true, kind: 'xinput' };
  }
  return { ok: false, code: 'unsupported', hint: 'Recording is not available on this system.' };
}

/**
 * The recorder for this OS. `cursor` gives the pointer in physical pixels (the computer control input backend's
 * cursor()); `fromPoints` maps macOS points to pixels.
 * @param {{ platform?: string, spawn?: Function, run?: Function, cursor?: () => Promise<{x,y}|null>, fromPoints?: (p) => {x,y} }} [o]
 */
export function createRecorder(o = {}) {
  const platform = o.platform || process.platform;
  if (platform === 'linux') return linuxRecorder(o);
  if (platform === 'win32') return lineRecorder('windows-poll', 'powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_RECORDER], o);
  if (platform === 'darwin') {
    return lineRecorder('mac-poll', 'osascript', ['-l', 'JavaScript', '-e', MAC_RECORDER], {
      ...o,
      spawn: (cmd, args, opts) => {
        // The macOS helper prints mac key codes; map them before the shared line reader sees them.
        const child = (o.spawn || nodeSpawn)(cmd, args, opts);
        const orig = child.stdout;
        const fixed = new EventEmitter();
        let buf = '';
        orig.on('data', (d) => {
          buf += String(d);
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let j = null;
            try { j = JSON.parse(line); } catch { j = null; }
            if (j?.t === 'key' && Number.isFinite(j.mac)) { const key = macKey(j.mac, j.shift); if (key) fixed.emit('data', `${JSON.stringify({ t: 'key', key })}\n`); } else fixed.emit('data', `${line}\n`);
          }
        });
        return Object.assign(child, { stdout: fixed });
      }
    }, (ev) => (ev.t === 'click' && o.fromPoints ? { ...ev, ...o.fromPoints({ x: ev.x, y: ev.y }) } : ev));
  }
  const out = new EventEmitter();
  return { kind: 'none', events: out, async start() { throw Object.assign(new Error('recording is not available on this system'), { code: 'unsupported' }); }, stop() {} };
}
