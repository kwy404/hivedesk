// The line protocol between src/live/overlay.js and the overlay helpers (desktop/helpers/win-overlay.ps1,
// mac-overlay.js, linux-overlay.py). One JSON object per line on the helper's stdin:
//   {"t":"draw","cmds":[OverlayCmd, ...]}         replaces what is drawn (contracts.md OverlayCmd list)
//   {"t":"clear"}                                  removes every drawing (the mascot stays)
//   {"t":"mascot","x":0,"y":0,"state":"idle"}     moves the mascot (it glides there) and sets its state
//   {"t":"mascot","hide":true}                     hides the mascot
//   {"t":"badge","on":true,"text":"Live"}          the always visible "live" pill at the top of the screen
//   {"t":"hotkeys","list":[{"id":"stop","mods":6,"vk":88}, ...]}   global hotkeys (Windows only)
//   {"t":"quit"}
// The helper answers on stdout with JSON lines: {"t":"ready","units":"physical"|"logical",...},
// {"t":"hotkey","id":"stop"}, {"t":"error","code":"no_compositor"}.

export const MASCOT_STATES = Object.freeze(['idle', 'listening', 'thinking', 'pointing', 'talking']);
export const SHAPES = Object.freeze(['arrow', 'circle', 'rect', 'step', 'label', 'fade']);
export const MAX_CMDS = 40;
export const MAX_TEXT = 80;
const LIMIT = 100000;

const n = (v) => (Number.isFinite(+v) ? Math.max(-LIMIT, Math.min(LIMIT, Math.round(+v))) : null);
const pos = (v, max = LIMIT) => { const x = n(v); return x == null ? null : Math.max(1, Math.min(max, x)); };

/** Plain one line text: no control characters, at most MAX_TEXT characters. */
export function cleanText(s, max = MAX_TEXT) {
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
}

/** One overlay command checked and rounded, or null when it is not valid. */
export function sanitizeCmd(c) {
  if (!c || typeof c !== 'object') return null;
  switch (c.t) {
    case 'arrow': {
      const f = Array.isArray(c.from) ? c.from.map(n) : [];
      const to = Array.isArray(c.to) ? c.to.map(n) : [];
      if (f.length !== 2 || to.length !== 2 || f.includes(null) || to.includes(null)) return null;
      return { t: 'arrow', from: f, to };
    }
    case 'circle': {
      const x = n(c.x); const y = n(c.y); const r = pos(c.r, 4000);
      return x == null || y == null || r == null ? null : { t: 'circle', x, y, r };
    }
    case 'rect': {
      const x = n(c.x); const y = n(c.y); const w = pos(c.w); const h = pos(c.h);
      return [x, y, w, h].includes(null) ? null : { t: 'rect', x, y, w, h };
    }
    case 'step': {
      const x = n(c.x); const y = n(c.y); const k = n(c.n);
      if (x == null || y == null) return null;
      return { t: 'step', n: Math.max(1, Math.min(99, k ?? 1)), x, y, label: cleanText(c.label) };
    }
    case 'label': {
      const x = n(c.x); const y = n(c.y); const text = cleanText(c.text);
      return x == null || y == null || !text ? null : { t: 'label', x, y, text };
    }
    case 'fade': {
      const ms = n(c.ms);
      return { t: 'fade', ms: Math.max(0, Math.min(30000, ms ?? 600)) };
    }
    default: return null;
  }
}

/** The JSON lines for one protocol message (each ends with a newline). */
export function encodeLine(msg) {
  switch (msg?.t) {
    case 'draw': {
      const cmds = (Array.isArray(msg.cmds) ? msg.cmds : []).map(sanitizeCmd).filter(Boolean).slice(0, MAX_CMDS);
      return `${JSON.stringify({ t: 'draw', cmds })}\n`;
    }
    case 'mascot': {
      if (msg.hide) return '{"t":"mascot","hide":true}\n';
      const x = n(msg.x); const y = n(msg.y);
      const state = MASCOT_STATES.includes(msg.state) ? msg.state : 'idle';
      return `${JSON.stringify({ t: 'mascot', x: x ?? 0, y: y ?? 0, state })}\n`;
    }
    case 'badge': return `${JSON.stringify({ t: 'badge', on: !!msg.on, text: cleanText(msg.text, 40) })}\n`;
    case 'hotkeys': {
      const list = (msg.list || []).filter((h) => h && /^[a-z]{2,12}$/.test(h.id) && Number.isInteger(h.mods) && Number.isInteger(h.vk) && h.vk > 0 && h.vk < 255).slice(0, 8)
        .map((h) => ({ id: h.id, mods: h.mods & 0x400f, vk: h.vk }));
      return `${JSON.stringify({ t: 'hotkeys', list })}\n`;
    }
    case 'clear': return '{"t":"clear"}\n';
    case 'quit': return '{"t":"quit"}\n';
    default: return '';
  }
}

/** Parses one line from a helper; null when it is not a protocol message. */
export function decodeLine(line) {
  const s = String(line || '').trim();
  if (!s.startsWith('{') || s.length > 4096) return null;
  try {
    const m = JSON.parse(s);
    return m && typeof m.t === 'string' ? m : null;
  } catch { return null; }
}

const VK = { space: 0x20, enter: 0x0d, escape: 0x1b, esc: 0x1b, tab: 0x09, home: 0x24, end: 0x23, pause: 0x13, insert: 0x2d };
const MOD = { alt: 0x1, ctrl: 0x2, control: 0x2, shift: 0x4, win: 0x8, meta: 0x8, cmd: 0x8, super: 0x8 };

/**
 * A hotkey like "ctrl+shift+space" as the modifiers and virtual key code of RegisterHotKey.
 * Needs at least one modifier (a bare key would be taken from every app). null when not valid.
 */
export function parseHotkey(combo) {
  const parts = String(combo || '').toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  let mods = 0;
  for (const p of parts.slice(0, -1)) { if (!MOD[p]) return null; mods |= MOD[p]; }
  const k = parts[parts.length - 1];
  let vk = null;
  if (/^[a-z]$/.test(k)) vk = k.toUpperCase().charCodeAt(0);
  else if (/^[0-9]$/.test(k)) vk = k.charCodeAt(0);
  else if (/^f([1-9]|1[0-2])$/.test(k)) vk = 0x6f + Number(k.slice(1));
  else if (VK[k]) vk = VK[k];
  if (!vk) return null;
  return { mods: mods | 0x4000, vk };
}

/** The default global hotkeys: talk (push to talk / start), stop live mode at once, show or hide the widget, quick ask, and
 * look ("Olha essa tela": an opinion about the window in front, src/look). */
export const DEFAULT_HOTKEYS = Object.freeze({ talk: 'ctrl+shift+space', stop: 'ctrl+shift+x', widget: 'ctrl+alt+h', ask: 'ctrl+alt+space', look: 'ctrl+alt+o' });
