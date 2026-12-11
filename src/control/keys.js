// Key combinations for computer control ("ctrl+c", "alt+tab", "enter") and their names on each system:
// Windows virtual keys (through src/remote/keys.js), macOS key codes for System Events, xdotool keysyms
// and Linux input event codes for ydotool.
import { KEYS } from '../remote/keys.js';

const MOD_ALIASES = { ctrl: 'ctrl', control: 'ctrl', ctl: 'ctrl', shift: 'shift', alt: 'alt', option: 'alt', opt: 'alt', altgr: 'alt', win: 'meta', windows: 'meta', meta: 'meta', super: 'meta', cmd: 'meta', command: 'meta' };

const NAME_ALIASES = {
  return: 'enter', esc: 'escape', del: 'delete', bksp: 'backspace', back: 'backspace', ins: 'insert', pgup: 'pageup', pgdn: 'pagedown', page_up: 'pageup', page_down: 'pagedown',
  arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', spacebar: 'space', ' ': 'space', prtsc: 'printscreen', print: 'printscreen', menu: 'contextmenu',
  '-': 'minus', '=': 'equal', ',': 'comma', '.': 'period', '/': 'slash', ';': 'semicolon', "'": 'quote', '`': 'backquote', '[': 'bracketleft', ']': 'bracketright', '\\': 'backslash'
};

const NAMED = ['enter', 'escape', 'tab', 'space', 'backspace', 'delete', 'insert', 'home', 'end', 'pageup', 'pagedown', 'up', 'down', 'left', 'right', 'printscreen', 'capslock', 'contextmenu',
  'minus', 'equal', 'comma', 'period', 'slash', 'semicolon', 'quote', 'backquote', 'bracketleft', 'bracketright', 'backslash'];

/**
 * Parses "ctrl+shift+t" into { mods: ['ctrl', 'shift'], key: 't' }. Throws err.code 'bad_key' for unknown keys.
 * @returns {{ mods: string[], key: string | null }}
 */
export function parseCombo(combo) {
  const raw = String(combo || '').trim().toLowerCase();
  if (!raw || raw.length > 60) throw Object.assign(new Error('no key given'), { code: 'bad_key' });
  const parts = raw === '+' ? ['+'] : raw.split(/\s*\+\s*/).filter((p) => p !== '');
  const mods = [];
  let key = null;
  for (const p of parts) {
    if (MOD_ALIASES[p] && !mods.includes(MOD_ALIASES[p])) { mods.push(MOD_ALIASES[p]); continue; }
    if (key) throw Object.assign(new Error(`more than one key in "${combo}"`), { code: 'bad_key' });
    const k = NAME_ALIASES[p] || p;
    if (/^[a-z0-9]$/.test(k) || /^f([1-9]|1[0-2])$/.test(k) || NAMED.includes(k)) key = k;
    else throw Object.assign(new Error(`unknown key "${p}"`), { code: 'bad_key' });
  }
  if (!key && !mods.length) throw Object.assign(new Error('no key given'), { code: 'bad_key' });
  // A modifier alone ("win") is pressed as a key.
  return { mods: key ? mods : mods.slice(0, -1), key: key || mods[mods.length - 1] };
}

/** Combinations the loop never presses: the secure attention keys, lock, and the kill hotkey itself. */
export function blockedCombo({ mods, key }) {
  const m = new Set(mods);
  if (m.has('ctrl') && m.has('alt') && (key === 'delete' || key === 'end')) return true;
  if (m.has('ctrl') && m.has('alt') && m.has('shift') && key === 'k') return true;
  if (m.has('meta') && key === 'l' && !m.has('shift')) return true;
  return false;
}

// ---------- Windows (src/remote/keys.js entries: { vk, ext }) ----------

const WIN_NAMED = {
  enter: 'Enter', escape: 'Escape', tab: 'Tab', space: 'Space', backspace: 'Backspace', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', printscreen: 'PrintScreen', capslock: 'CapsLock',
  contextmenu: 'ContextMenu', minus: 'Minus', equal: 'Equal', comma: 'Comma', period: 'Period', slash: 'Slash', semicolon: 'Semicolon', quote: 'Quote',
  backquote: 'Backquote', bracketleft: 'BracketLeft', bracketright: 'BracketRight', backslash: 'Backslash',
  ctrl: 'ControlLeft', shift: 'ShiftLeft', alt: 'AltLeft', meta: 'MetaLeft'
};

export function winKey(name) {
  let code = WIN_NAMED[name];
  if (!code && /^[a-z]$/.test(name)) code = `Key${name.toUpperCase()}`;
  if (!code && /^[0-9]$/.test(name)) code = `Digit${name}`;
  if (!code && /^f\d+$/.test(name)) code = name.toUpperCase();
  return code ? KEYS[code] || null : null;
}

// ---------- macOS (System Events key codes) ----------

export const MAC_CODES = {
  enter: 36, tab: 48, space: 49, backspace: 51, escape: 53, delete: 117, home: 115, end: 119, pageup: 116, pagedown: 121,
  left: 123, right: 124, down: 125, up: 126, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111
};
export const MAC_CHARS = { minus: '-', equal: '=', comma: ',', period: '.', slash: '/', semicolon: ';', quote: "'", backquote: '`', bracketleft: '[', bracketright: ']', backslash: '\\' };
export const MAC_MODS = { ctrl: 'control down', shift: 'shift down', alt: 'option down', meta: 'command down' };

// ---------- xdotool keysyms ----------

const XDO = {
  enter: 'Return', escape: 'Escape', tab: 'Tab', space: 'space', backspace: 'BackSpace', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End',
  pageup: 'Prior', pagedown: 'Next', up: 'Up', down: 'Down', left: 'Left', right: 'Right', printscreen: 'Print', capslock: 'Caps_Lock', contextmenu: 'Menu',
  minus: 'minus', equal: 'equal', comma: 'comma', period: 'period', slash: 'slash', semicolon: 'semicolon', quote: 'apostrophe', backquote: 'grave',
  bracketleft: 'bracketleft', bracketright: 'bracketright', backslash: 'backslash', ctrl: 'ctrl', shift: 'shift', alt: 'alt', meta: 'super'
};

export function xdoCombo({ mods, key }) {
  const k = XDO[key] || (/^f\d+$/.test(key) ? key.toUpperCase() : key);
  return [...mods.map((m) => XDO[m]), k].join('+');
}

// ---------- ydotool (Linux input event codes) ----------

const EV = {
  escape: 1, minus: 12, equal: 13, backspace: 14, tab: 15, bracketleft: 26, bracketright: 27, enter: 28, ctrl: 29, semicolon: 39, quote: 40, backquote: 41,
  shift: 42, backslash: 43, comma: 51, period: 52, slash: 53, alt: 56, space: 57, capslock: 58, home: 102, up: 103, pageup: 104, left: 105, right: 106,
  end: 107, down: 108, pagedown: 109, insert: 110, delete: 111, meta: 125, printscreen: 99, contextmenu: 127, f11: 87, f12: 88
};
'1234567890'.split('').forEach((c, i) => { EV[c] = 2 + i; });
'qwertyuiop'.split('').forEach((c, i) => { EV[c] = 16 + i; });
'asdfghjkl'.split('').forEach((c, i) => { EV[c] = 30 + i; });
'zxcvbnm'.split('').forEach((c, i) => { EV[c] = 44 + i; });
for (let i = 1; i <= 10; i++) EV[`f${i}`] = 58 + i;

/** ydotool key arguments: every key down in order, then up in reverse ("29:1 46:1 46:0 29:0"). */
export function ydoKeys({ mods, key }) {
  const codes = [...mods, key].map((k) => EV[k]);
  if (codes.some((c) => !c)) throw Object.assign(new Error(`unknown key "${key}"`), { code: 'bad_key' });
  return [...codes.map((c) => `${c}:1`), ...codes.slice().reverse().map((c) => `${c}:0`)];
}
