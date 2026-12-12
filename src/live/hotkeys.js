// Global hotkeys on Linux X11 (Windows has them in its overlay helper): desktop/helpers/linux-hotkeys.py grabs
// the combinations on the root window and prints one line per press. Started only after its SHA-256 matched
// the pinned one in desktop/native.js, like the overlay. Wayland does not let programs grab keys: there the
// desktop's own keyboard settings can run "hivedesk --ask" style shortcuts instead.
import { spawn as nodeSpawn } from 'node:child_process';
import { verifiedHelper } from '../../desktop/native.js';
import { hasProgram } from '../control/screen.js';

/** Whether this system can have the Linux hotkey helper. { ok, reason } */
export function linuxHotkeySupport({ platform = process.platform, env = process.env, has = (n) => hasProgram(n, env, platform), verify = verifiedHelper } = {}) {
  if (platform !== 'linux') return { ok: false, reason: 'not_linux' };
  if (env.XDG_SESSION_TYPE === 'wayland' || (!!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'x11')) return { ok: false, reason: 'wayland' };
  if (!env.DISPLAY) return { ok: false, reason: 'no_display' };
  if (!has('python3')) return { ok: false, reason: 'no_python' };
  const v = verify('linux-hotkeys');
  if (!v.ok) return { ok: false, reason: `helper_${v.code}` };
  return { ok: true, path: v.path };
}

/**
 * @param {{ onHotkey: (id: string) => void, spawn?: Function, support?: object, log?: (s: string) => void, readyMs?: number }} o
 * @returns {{ set: (map: Record<string, string>) => Promise<{ ok: boolean, ids: string[], failed: string[], reason?: string }>, close: () => void, support: () => object }}
 */
export function createLinuxHotkeys(o) {
  const log = o.log || (() => {});
  const support = o.support || linuxHotkeySupport();
  let child = null;
  let buf = '';
  let waiting = null;
  let dead = null;

  function start() {
    if (child) return child;
    child = (o.spawn || nodeSpawn)('python3', ['-I', support.path], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    child.on('error', (err) => { dead = err.code || 'spawn_failed'; log(`hotkeys: ${err.message}`); finish({ ok: false, ids: [], failed: [], reason: dead }); child = null; });
    child.on('exit', () => { child = null; finish({ ok: false, ids: [], failed: [], reason: dead || 'exited' }); });
    child.stdout.setEncoding?.('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.t === 'hotkey' && m.id) { try { o.onHotkey(String(m.id)); } catch { /* a listener must not stop the helper */ } }
        else if (m.t === 'grabbed') finish({ ok: true, ids: m.ids || [], failed: m.failed || [] });
        else if (m.t === 'error') { dead = m.code || 'error'; finish({ ok: false, ids: [], failed: [], reason: dead }); }
      }
    });
    return child;
  }

  function finish(r) {
    const w = waiting;
    waiting = null;
    if (w) { clearTimeout(w.timer); w.resolve(r); }
  }

  return {
    support: () => support,
    /** Grabs exactly these combinations ({ id: 'ctrl+alt+space' }); resolves which ones the X server gave us. */
    set(map) {
      if (!support.ok) return Promise.resolve({ ok: false, ids: [], failed: [], reason: support.reason });
      if (dead) return Promise.resolve({ ok: false, ids: [], failed: [], reason: dead });
      const c = start();
      if (!c) return Promise.resolve({ ok: false, ids: [], failed: [], reason: dead || 'spawn_failed' });
      const list = Object.entries(map || {}).filter(([, combo]) => combo).map(([id, combo]) => ({ id, combo: String(combo) }));
      finish({ ok: false, ids: [], failed: [], reason: 'replaced' });
      return new Promise((resolve) => {
        waiting = { resolve, timer: setTimeout(() => finish({ ok: false, ids: [], failed: [], reason: 'timeout' }), o.readyMs ?? 8000) };
        try { c.stdin.write(`${JSON.stringify({ t: 'hotkeys', list })}\n`); } catch (err) { finish({ ok: false, ids: [], failed: [], reason: err.code || 'write_failed' }); }
      });
    },
    close() {
      if (!child) return;
      try { child.stdin.write('{"t":"quit"}\n'); } catch { /* gone */ }
      const c = child;
      setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 500).unref?.();
      child = null;
    }
  };
}
