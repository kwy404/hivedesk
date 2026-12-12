// The computer controls the phone (owner goal "Phone and PC control each other", part B): the Android screen
// in a HiveDesk window with the mouse and keyboard on it, files dragged to the phone, typing with the computer's
// keyboard. Android allows this only through its own debugging bridge (adb), after the person turns on
// Developer options and USB debugging (or Wireless debugging) on the phone and taps "Allow" on the phone's own
// prompt: that is the permission on the phone's side. The person at the computer starts each action here.
// When scrcpy is installed it opens the smooth, low latency mirror in its own window; without it the HiveDesk
// window shows screenshots (adb exec-out screencap) a few times per second and sends taps and keys.
// Nothing is downloaded: the guide says how to install the Android platform tools (and scrcpy).

import fs from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn, execFile } from 'node:child_process';

const err = (code, message, hint) => Object.assign(new Error(message), { code, ...(hint ? { hint } : {}) });

export const SETUP_STEPS = ['phonectl.adb.step.developer', 'phonectl.adb.step.usb', 'phonectl.adb.step.allow', 'phonectl.adb.step.wireless'];
export const KEYCODES = { home: 3, back: 4, call: 5, endcall: 6, up: 19, down: 20, left: 21, right: 22, volume_up: 24, volume_down: 25, power: 26, camera: 27, tab: 61, space: 62, enter: 66, backspace: 67, menu: 82, notifications: 83, search: 84, play_pause: 85, next_track: 87, prev_track: 88, page_up: 92, page_down: 93, escape: 111, delete: 112, app_switch: 187, brightness_down: 220, brightness_up: 221, wakeup: 224, sleep: 223 };

/** Parses `adb devices -l`: [{ serial, state, model, product, device, transport, wireless }]. */
export function parseDevices(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\S+)\s+(device|offline|unauthorized|recovery|sideload|bootloader|authorizing|no permissions[^\n]*?)(\s+.*)?$/.exec(line.trim());
    if (!m || line.startsWith('List of devices')) continue;
    const extra = {};
    for (const kv of (m[3] || '').trim().split(/\s+/)) { const i = kv.indexOf(':'); if (i > 0) extra[kv.slice(0, i)] = kv.slice(i + 1); }
    out.push({
      serial: m[1], state: m[2].startsWith('no permissions') ? 'no_permissions' : m[2],
      model: (extra.model || '').replace(/_/g, ' '), product: extra.product || '', device: extra.device || '', transport: extra.transport_id || '',
      wireless: /:\d+$/.test(m[1]) || m[1].includes('._adb-tls-')
    });
  }
  return out;
}

/** Text for `adb shell input text`: spaces as %s, shell characters escaped; null when it has characters adb cannot type. */
export function adbText(text) {
  const s = String(text ?? '');
  if (!s || s.length > 1000) return null;
  // adb's input text only types the basic Latin characters; anything else goes through the clipboard route.
  if (!/^[\x20-\x7e]+$/.test(s)) return null;
  return s.replace(/([\\'"`$&|;<>()*?!#~{}[\]^])/g, '\\$1').replace(/ /g, '%s');
}

/** A host:port for adb connect / pair, or null. */
export function cleanHostPort(v) {
  const s = String(v || '').trim();
  const m = /^([a-zA-Z0-9.-]{1,253}|\[[0-9a-fA-F:]+\]):(\d{1,5})$/.exec(s);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) return null;
  return s;
}

const cleanSerial = (v) => {
  const s = String(v || '');
  if (!/^[\w.:\-[\]]{1,120}$/.test(s)) throw err('bad_request', 'that is not a phone id');
  return s;
};

function which(name, env = process.env, platform = process.platform) {
  const exts = platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const e of exts) {
      const p = path.join(dir, name + e.toLowerCase());
      const q = path.join(dir, name + e);
      for (const c of [p, q]) { try { if (fs.statSync(c).isFile()) return c; } catch { /* next */ } }
    }
  }
  return null;
}

/** The usual install places of the Android platform tools, besides PATH. */
export function adbCandidates(env = process.env, platform = process.platform) {
  const home = env.HOME || env.USERPROFILE || '';
  const list = [env.HIVEDESK_ADB, env.ANDROID_HOME && path.join(env.ANDROID_HOME, 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb'), env.ANDROID_SDK_ROOT && path.join(env.ANDROID_SDK_ROOT, 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb')];
  if (platform === 'win32') list.push(env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
  else if (platform === 'darwin') list.push(path.join(home, 'Library', 'Android', 'sdk', 'platform-tools', 'adb'), '/opt/homebrew/bin/adb', '/usr/local/bin/adb');
  else list.push(path.join(home, 'Android', 'Sdk', 'platform-tools', 'adb'), '/usr/bin/adb', '/usr/local/bin/adb');
  return list.filter(Boolean);
}

function defaultRun(cmd, args, { timeoutMs = 20000, binary = false, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, encoding: binary ? 'buffer' : 'utf8', maxBuffer }, (e, stdout, stderr) => {
      if (e) reject(Object.assign(e, { stdout, stderr: String(stderr || '') }));
      else resolve({ stdout, stderr: String(stderr || '') });
    });
  });
}

/**
 * @param {{ run?: Function, spawn?: Function, env?: object, platform?: string, exists?: (p: string) => boolean }} [o]
 */
export function createAdb(o = {}) {
  const env = o.env || process.env;
  const platform = o.platform || process.platform;
  const run = o.run || defaultRun;
  const spawn = o.spawn || nodeSpawn;
  const exists = o.exists || ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  let adbPath;
  let mirrors = new Map();

  const find = () => {
    if (adbPath !== undefined) return adbPath;
    adbPath = adbCandidates(env, platform).find(exists) || which('adb', env, platform) || null;
    return adbPath;
  };
  const adb = async (args, opts) => {
    const bin = find();
    if (!bin) throw err('no_adb', 'the Android platform tools (adb) are not installed', 'phonectl.adb.install');
    try { return await run(bin, args, opts); } catch (e) {
      const text = `${e.stderr || ''} ${e.message || ''}`;
      if (/unauthorized/i.test(text)) throw err('unauthorized', 'the phone has not allowed this computer yet: tap Allow on the phone');
      if (/not found|no devices|offline/i.test(text)) throw err('no_device', 'the phone is not connected');
      throw err('adb_failed', String(e.stderr || e.message).trim().slice(0, 300));
    }
  };
  const shell = (serial, args, opts) => adb(['-s', cleanSerial(serial), 'shell', ...args], opts);

  return {
    find,
    async status() {
      const bin = find();
      const scrcpy = which('scrcpy', env, platform);
      if (!bin) return { adb: false, scrcpy: !!scrcpy, devices: [], steps: SETUP_STEPS };
      let devices = [];
      try { devices = parseDevices((await adb(['devices', '-l'])).stdout); } catch { devices = []; }
      return { adb: true, scrcpy: !!scrcpy, devices, steps: SETUP_STEPS };
    },
    async devices() { return parseDevices((await adb(['devices', '-l'])).stdout); },
    /** Wireless debugging (Android 11+): pair once with the six digit code, then connect. */
    async pair(hostPort, code) {
      const hp = cleanHostPort(hostPort);
      if (!hp) throw err('bad_request', 'type the address and port the phone shows, like 192.168.0.20:37099');
      if (!/^\d{6}$/.test(String(code || ''))) throw err('bad_request', 'the pairing code has six digits');
      const r = await adb(['pair', hp, String(code)], { timeoutMs: 30000 });
      if (!/success/i.test(r.stdout)) throw err('pair_failed', String(r.stdout || r.stderr).trim().slice(0, 200));
      return { paired: true };
    },
    async connect(hostPort) {
      const hp = cleanHostPort(hostPort);
      if (!hp) throw err('bad_request', 'type the address and port the phone shows, like 192.168.0.20:5555');
      const r = await adb(['connect', hp], { timeoutMs: 20000 });
      if (!/connected to/i.test(r.stdout)) throw err('connect_failed', String(r.stdout || r.stderr).trim().slice(0, 200));
      return { connected: true, serial: hp };
    },
    async disconnect(hostPort) {
      const hp = cleanHostPort(hostPort);
      await adb(hp ? ['disconnect', hp] : ['disconnect']);
      return { disconnected: true };
    },
    /** One PNG of the phone screen. */
    async screen(serial) {
      const r = await adb(['-s', cleanSerial(serial), 'exec-out', 'screencap', '-p'], { binary: true, timeoutMs: 15000 });
      const png = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(r.stdout || '');
      if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) throw err('no_screen', 'the phone did not send its screen (is it locked?)');
      return { png, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    },
    async tap(serial, x, y) {
      if (![x, y].every((v) => Number.isFinite(v) && v >= 0 && v < 20000)) throw err('bad_request', 'bad point');
      await shell(serial, ['input', 'tap', String(Math.round(x)), String(Math.round(y))]);
      return { ok: true };
    },
    async swipe(serial, x1, y1, x2, y2, ms = 200) {
      if (![x1, y1, x2, y2].every((v) => Number.isFinite(v) && v >= 0 && v < 20000)) throw err('bad_request', 'bad points');
      const d = Math.max(10, Math.min(5000, Math.round(Number(ms) || 200)));
      await shell(serial, ['input', 'swipe', ...[x1, y1, x2, y2].map((v) => String(Math.round(v))), String(d)]);
      return { ok: true };
    },
    async text(serial, text) {
      const t = adbText(text);
      if (t === null) throw err('bad_text', 'only basic Latin letters, numbers and symbols can be typed this way');
      await shell(serial, ['input', 'text', t]);
      return { ok: true };
    },
    async key(serial, name) {
      const code = KEYCODES[name] ?? (Number.isInteger(name) && name > 0 && name < 400 ? name : null);
      if (code == null) throw err('bad_key', 'unknown phone key');
      await shell(serial, ['input', 'keyevent', String(code)]);
      return { ok: true };
    },
    /** A file from this computer to the phone's Download folder. */
    async push(serial, file) {
      const abs = path.resolve(String(file || ''));
      let st;
      try { st = fs.statSync(abs); } catch { throw err('not_found', 'no such file'); }
      if (!st.isFile()) throw err('bad_request', 'only files can be sent');
      const name = path.basename(abs).replace(/[^\w. ()-]/g, '_').slice(0, 120) || 'file';
      await adb(['-s', cleanSerial(serial), 'push', abs, `/sdcard/Download/${name}`], { timeoutMs: 10 * 60_000 });
      return { pushed: true, to: `/sdcard/Download/${name}`, bytes: st.size };
    },
    /** The smooth mirror in scrcpy's own window (mouse and keyboard work there too). */
    scrcpy(serial, { title = 'HiveDesk phone' } = {}) {
      const bin = which('scrcpy', env, platform);
      if (!bin) throw err('no_scrcpy', 'scrcpy is not installed', 'phonectl.adb.scrcpyHint');
      const id = cleanSerial(serial);
      mirrors.get(id)?.kill?.();
      const child = spawn(bin, ['-s', id, '--window-title', String(title).slice(0, 60), '--stay-awake'], { stdio: 'ignore', windowsHide: false, env: { ...env, ...(find() ? { ADB: find() } : {}) } });
      child.on?.('error', () => mirrors.delete(id));
      child.on?.('exit', () => mirrors.delete(id));
      mirrors.set(id, child);
      return { started: true };
    },
    close() { for (const c of mirrors.values()) { try { c.kill(); } catch { /* gone */ } } mirrors = new Map(); }
  };
}
