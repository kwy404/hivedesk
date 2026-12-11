// The overlay of live mode: arrows, circles, highlights, numbered steps, labels and the mascot drawn over
// the whole screen in a transparent, always on top window that lets every click through.
//
// Native helpers, no compiled binaries (each one listed in NATIVE_HELPERS of desktop/native.js with its
// SHA-256 and started only after verifiedHelper() matched it, the same path as src/remote/helper.js):
//   Windows  desktop/helpers/win-overlay.ps1   PowerShell + inline C#, a layered GDI+ window, global hotkeys
//   macOS    desktop/helpers/mac-overlay.js    osascript -l JavaScript (JXA + Cocoa), a borderless clear NSWindow
//   Linux    desktop/helpers/linux-overlay.py  python3 + GTK 3 + a compositor, X11 only
// Everywhere else (Wayland, no GTK, no compositor, a helper that failed) available() is false and the
// commands go to onFallback, which draws them on a screenshot inside the chat (ui/live/annotate.js).
//
// Contract (docs: contracts.md "Overlay"): createOverlay({ platform? }) -> { available, draw, clear, mascot, close }.
// Every coordinate given to draw() and mascot() is in physical pixels of the virtual desktop.
import { spawn as nodeSpawn, execFile as nodeExecFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { verifiedHelper } from '../../desktop/native.js';
import { hasProgram } from '../remote/helper.js';
import { encodeLine, decodeLine, sanitizeCmd, MASCOT_STATES, parseHotkey } from './protocol.js';
import { logicalLayout, toOverlayPoint, cmdsToOverlayUnits } from './coords.js';

const KIND = { win32: 'win-overlay', darwin: 'mac-overlay', linux: 'linux-overlay' };

/**
 * What overlay this system can have, before anything is started.
 * @returns {{ native: boolean, kind: string | null, units: 'physical' | 'logical', reason: string | null, hotkeys: boolean, probe?: string }}
 */
export function overlaySupport({ platform = process.platform, env = process.env, has = hasProgram, verify = verifiedHelper } = {}) {
  const kind = KIND[platform] || null;
  const no = (reason) => ({ native: false, kind: null, units: 'physical', reason, hotkeys: false });
  if (!kind) return no('unsupported_os');
  if (platform === 'linux') {
    const wayland = env.XDG_SESSION_TYPE === 'wayland' || (!!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'x11');
    if (wayland) return no('wayland');
    if (!env.DISPLAY) return no('no_display');
    if (!has('python3')) return no('no_python');
  }
  const v = verify(kind);
  if (!v.ok) return no(`helper_${v.code}`);
  return {
    native: true, kind, path: v.path,
    units: platform === 'win32' ? 'physical' : 'logical',
    reason: null,
    hotkeys: platform === 'win32',
    probe: platform === 'linux' ? 'gtk' : undefined
  };
}

/** True when python3 can load GTK 3 through gi (the Linux helper needs it). */
export function probeGtk({ execFile = nodeExecFile } = {}) {
  return new Promise((resolve) => {
    try {
      execFile('python3', ['-I', '-c', "import gi; gi.require_version('Gtk', '3.0'); from gi.repository import Gtk"], { timeout: 8000, windowsHide: true }, (err) => resolve(!err));
    } catch { resolve(false); }
  });
}

/** The command line that runs one verified helper. */
export function helperCommand(kind, file) {
  if (kind === 'win-overlay') return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file] };
  if (kind === 'mac-overlay') return { cmd: '/usr/bin/osascript', args: ['-l', 'JavaScript', file] };
  if (kind === 'linux-overlay') return { cmd: 'python3', args: ['-I', file] };
  return null;
}

/** One helper process: JSON lines in, JSON lines out. Events: ready, hotkey, error, exit. */
export class OverlayHelper extends EventEmitter {
  constructor({ kind, file, spawn = nodeSpawn }) {
    super();
    const c = helperCommand(kind, file);
    if (!c) throw Object.assign(new Error('no overlay helper for this system'), { code: 'unsupported_os' });
    this.child = spawn(c.cmd, c.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.closed = false;
    this.info = null;
    let buf = '';
    this.child.stdout.setEncoding?.('utf8');
    this.child.stdout.on('data', (d) => {
      buf += d;
      if (buf.length > 1 << 16) buf = '';
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = decodeLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (!m) continue;
        if (m.t === 'ready') this.info = m;
        this.emit(m.t, m);
      }
    });
    this.child.stderr?.on('data', (d) => this.emit('stderr', String(d).slice(0, 2000)));
    this.child.on('error', (err) => this._gone(err.message));
    this.child.on('exit', (code) => this._gone(code));
    this.child.stdin.on('error', () => {});
  }

  _gone(code) {
    if (this.closed) return;
    this.closed = true;
    this.emit('exit', { code });
  }

  send(msg) {
    const line = encodeLine(msg);
    if (!line || this.closed) return false;
    try { return this.child.stdin.write(line); } catch { return false; }
  }

  close() {
    if (this.closed) return;
    this.send({ t: 'quit' });
    try { this.child.stdin.end(); } catch { /* gone */ }
    const t = setTimeout(() => { try { this.child.kill(); } catch { /* gone */ } }, 2000);
    t.unref?.();
  }
}

/**
 * @param {{
 *   platform?: string, env?: object, spawn?: Function, has?: Function, verify?: Function, gtk?: () => Promise<boolean>,
 *   listDisplays?: () => Promise<any[]>, onFallback?: (state: { cmds: any[], mascot: any }) => void,
 *   onHotkey?: (id: string) => void, hotkeys?: Record<string, string>, readyMs?: number, log?: (s: string) => void
 * }} [o]
 */
export function createOverlay(o = {}) {
  const platform = o.platform || process.platform;
  const log = o.log || (() => {});
  const events = new EventEmitter();
  let support = null;
  let usable = null; // null: not decided yet
  let helper = null;
  let starting = null;
  let layout = [];
  let lastCmds = [];
  let lastMascot = null;
  let badge = null;
  let hotkeys = o.hotkeys || null;

  const fallback = () => { try { o.onFallback?.({ cmds: lastCmds, mascot: lastMascot }); } catch (err) { log(`overlay fallback: ${err.message}`); } };

  async function refreshLayout() {
    if (!o.listDisplays) return;
    try { layout = logicalLayout(await o.listDisplays()); } catch { /* keep the last one */ }
  }

  async function available() {
    if (usable !== null) return usable;
    support = overlaySupport({ platform, env: o.env, has: o.has, verify: o.verify });
    if (support.native && support.probe === 'gtk') {
      const ok = await (o.gtk ? o.gtk() : probeGtk());
      if (!ok) support = { ...support, native: false, reason: 'no_gtk' };
    }
    usable = !!support.native;
    return usable;
  }

  function hotkeyList() {
    if (!hotkeys) return [];
    return Object.entries(hotkeys).map(([id, combo]) => ({ id, ...(parseHotkey(combo) || {}) })).filter((h) => h.vk);
  }

  async function ensure() {
    if (helper && !helper.closed) return helper;
    if (!(await available())) return null;
    if (starting) return starting;
    starting = (async () => {
      await refreshLayout();
      let h;
      try { h = new OverlayHelper({ kind: support.kind, file: support.path, spawn: o.spawn }); } catch (err) {
        log(`overlay: ${err.message}`);
        usable = false;
        return null;
      }
      const ready = await new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), o.readyMs ?? 20000);
        t.unref?.();
        h.once('ready', (m) => { clearTimeout(t); resolve(m); });
        h.once('error', (m) => { clearTimeout(t); resolve(null); log(`overlay helper: ${m.code || 'error'}`); });
        h.once('exit', () => { clearTimeout(t); resolve(null); });
      });
      if (!ready) {
        h.close();
        usable = false;
        support = { ...support, native: false, reason: 'helper_failed' };
        return null;
      }
      h.on('hotkey', (m) => { events.emit('hotkey', m.id); o.onHotkey?.(m.id); });
      h.on('exit', () => { if (helper === h) helper = null; });
      helper = h;
      if (support.hotkeys && hotkeys) h.send({ t: 'hotkeys', list: hotkeyList() });
      if (badge) h.send({ t: 'badge', ...badge });
      return h;
    })();
    try { return await starting; } finally { starting = null; }
  }

  function mapMascot(m) {
    const p = toOverlayPoint({ x: m.x, y: m.y }, layout, support?.units);
    return { t: 'mascot', x: p.x, y: p.y, state: m.state };
  }

  return {
    events,
    /** Whether a native overlay can run here (decided once). */
    available,
    /** Why there is no native overlay (null when there is one). */
    reason: () => support?.reason ?? null,
    support: () => support,
    /** Replaces the drawings. Coordinates in physical pixels. */
    async draw(cmds) {
      lastCmds = (Array.isArray(cmds) ? cmds : []).map(sanitizeCmd).filter(Boolean);
      const h = await ensure();
      if (!h) { fallback(); return false; }
      await refreshLayout();
      return h.send({ t: 'draw', cmds: cmdsToOverlayUnits(lastCmds, layout, support.units) });
    },
    async clear() {
      lastCmds = [];
      if (helper && !helper.closed) return helper.send({ t: 'clear' });
      return false;
    },
    /** Moves the mascot (physical pixels) and sets its state; { hide: true } hides it. */
    async mascot(m = {}) {
      if (m.hide) { lastMascot = null; if (helper && !helper.closed) helper.send({ t: 'mascot', hide: true }); return true; }
      lastMascot = { x: Math.round(+m.x || 0), y: Math.round(+m.y || 0), state: MASCOT_STATES.includes(m.state) ? m.state : 'idle' };
      const h = await ensure();
      if (!h) { fallback(); return false; }
      return h.send(mapMascot(lastMascot));
    },
    /** The "live" pill at the top of the screen. */
    async badge(on, text = '') {
      badge = { on: !!on, text };
      if (!on && !helper) return false;
      const h = on ? await ensure() : helper;
      return h ? h.send({ t: 'badge', ...badge }) : false;
    },
    /** Global hotkeys (Windows helper only): { talk, stop, widget } as combos. */
    async setHotkeys(map) {
      hotkeys = map || null;
      const h = await ensure();
      if (!h || !support?.hotkeys) return false;
      return h.send({ t: 'hotkeys', list: hotkeyList() });
    },
    get state() { return { cmds: lastCmds, mascot: lastMascot }; },
    close() {
      helper?.close();
      helper = null;
    }
  };
}
