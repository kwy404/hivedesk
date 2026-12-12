// PC events for routines, read with what each system already has (no native module, no binary of ours):
//   login          the computer started less than 10 minutes before the app (once per boot)
//   battery_low    Linux /sys/class/power_supply, macOS pmset, Windows Win32_Battery (PowerShell)
//   idle           Linux xprintidle (X11, when installed), macOS ioreg HIDIdleTime, Windows GetLastInputInfo (PowerShell)
//   usb            Linux /sys/bus/usb/devices, macOS ioreg, Windows Get-PnpDevice (PowerShell)
//   app_open/close the process list (ps, tasklist)
//   download_done  a finished file in Downloads (not .crdownload, .part, .download, .tmp), and file triggers on any folder
// Nothing runs unless a routine needs it: watch(needs) starts only the probes asked for, every 60 s (battery,
// USB, apps) or 30 s (idle). Each probe that fails on this system turns itself off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const PARTIAL = /\.(crdownload|part|partial|download|tmp|opdownload)$|^~\$|^\./i;

export const expandHome = (p) => String(p || '').replace(/^~(?=$|[\\/])/, os.homedir());
export const downloadsDir = () => path.join(os.homedir(), 'Downloads');

function run(cmd, args, { timeout = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}
const ps = (script) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000 });

/** { pct, charging } from the output of `pmset -g batt`. */
export function parsePmset(out) {
  const m = /(\d{1,3})%;\s*([a-z ]+);/i.exec(String(out));
  if (!m) return null;
  return { pct: Number(m[1]), charging: !/discharging/i.test(m[2]) };
}

/** Idle ms from `ioreg -c IOHIDSystem`. */
export function parseIoregIdle(out) {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(String(out));
  return m ? Math.round(Number(m[1]) / 1e6) : null;
}

/** Process names from `ps -A -o comm=` or `tasklist /fo csv /nh`. */
export function parseProcesses(out, platform = process.platform) {
  const names = new Set();
  for (const line of String(out).split(/\r?\n/)) {
    let n = platform === 'win32' ? (/^"([^"]+)"/.exec(line)?.[1] || '') : line.trim();
    n = path.basename(n).replace(/\.exe$/i, '').toLowerCase();
    if (n) names.add(n);
  }
  return names;
}

async function battery(platform) {
  if (platform === 'linux') {
    const base = '/sys/class/power_supply';
    const bat = fs.readdirSync(base).find((d) => /^BAT/i.test(d));
    if (!bat) return null;
    const pct = Number(fs.readFileSync(path.join(base, bat, 'capacity'), 'utf8'));
    const status = fs.readFileSync(path.join(base, bat, 'status'), 'utf8').trim();
    return { pct, charging: !/discharging/i.test(status) };
  }
  if (platform === 'darwin') return parsePmset(await run('pmset', ['-g', 'batt']));
  if (platform === 'win32') {
    const out = (await ps('$b=Get-CimInstance Win32_Battery; if($b){"$($b.EstimatedChargeRemaining);$($b.BatteryStatus)"}')).trim();
    if (!out) return null;
    const [pct, st] = out.split(';').map(Number);
    return { pct, charging: st !== 1 };
  }
  return null;
}

async function idleMs(platform) {
  if (platform === 'darwin') return parseIoregIdle(await run('ioreg', ['-c', 'IOHIDSystem', '-d', '4']));
  if (platform === 'linux') return Number((await run('xprintidle', [])).trim());
  if (platform === 'win32') {
    const out = await ps('Add-Type @"\nusing System;using System.Runtime.InteropServices;public static class I{[StructLayout(LayoutKind.Sequential)]public struct L{public uint s;public uint t;}[DllImport("user32.dll")]public static extern bool GetLastInputInfo(ref L l);public static uint Get(){L l=new L();l.s=8;GetLastInputInfo(ref l);return (uint)Environment.TickCount-l.t;}}\n"@; [I]::Get()');
    return Number(out.trim());
  }
  return null;
}

async function usbDevices(platform) {
  if (platform === 'linux') {
    const base = '/sys/bus/usb/devices';
    const out = new Set();
    for (const d of fs.readdirSync(base)) { try { out.add(fs.readFileSync(path.join(base, d, 'product'), 'utf8').trim()); } catch { /* a hub port */ } }
    return out;
  }
  if (platform === 'darwin') return new Set([...(await run('ioreg', ['-p', 'IOUSB', '-w0'])).matchAll(/\+-o ([^<@]+)[@<]/g)].map((m) => m[1].trim()));
  if (platform === 'win32') return new Set((await ps('Get-PnpDevice -PresentOnly -Class USB,DiskDrive,WPD | ForEach-Object { $_.FriendlyName }')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  return null;
}

async function processes(platform) {
  if (platform === 'win32') return parseProcesses(await run('tasklist', ['/fo', 'csv', '/nh']), platform);
  return parseProcesses(await run('ps', ['-A', '-o', 'comm=']), platform);
}

/**
 * @param {{ emit: (name: string, data: object) => void, log?: (s: string) => void, platform?: string, probes?: object, uptime?: () => number, now?: () => number }} o
 */
export function createPcMonitor(o) {
  const platform = o.platform || process.platform;
  const probes = { battery, idleMs, usbDevices, processes, ...(o.probes || {}) };
  const log = o.log || (() => {});
  const off = new Set();
  const timers = [];
  const watchers = new Map();
  let need = {};
  const last = { battery: null, idle: false, usb: null, apps: null };

  async function probe(name, fn) {
    if (off.has(name)) return null;
    try { return await fn(platform); } catch (err) { off.add(name); log(`routines: ${name} is not available here (${String(err.message || err).slice(0, 80)})`); return null; }
  }

  async function slow() {
    if (need.battery_low) {
      const b = await probe('battery', probes.battery);
      if (b && Number.isFinite(b.pct)) {
        const low = !b.charging && b.pct <= need.battery_low;
        if (low && !last.battery) o.emit('pc.battery_low', { pct: b.pct, value: b.pct, label: `${b.pct}%` });
        last.battery = low;
      }
    }
    if (need.usb) {
      const set = await probe('usb', probes.usbDevices);
      if (set) {
        if (last.usb) for (const d of set) if (!last.usb.has(d)) o.emit('pc.usb', { label: d, text: d });
        last.usb = set;
      }
    }
    if (need.apps) {
      const set = await probe('apps', probes.processes);
      if (set) {
        if (last.apps) {
          for (const a of set) if (!last.apps.has(a)) o.emit('pc.app_open', { app: a, label: a, text: a });
          for (const a of last.apps) if (!set.has(a)) o.emit('pc.app_close', { app: a, label: a, text: a });
        }
        last.apps = set;
      }
    }
  }

  async function fast() {
    if (!need.idle) return;
    const ms = await probe('idle', probes.idleMs);
    if (!Number.isFinite(ms)) return;
    const idle = ms >= need.idle * 60e3;
    if (idle && !last.idle) o.emit('pc.idle', { minutes: Math.round(ms / 60e3), value: Math.round(ms / 60e3) });
    last.idle = idle;
  }

  /** Watches a folder for new finished files: file triggers, and download_done for Downloads. */
  function watchDir(dir, kinds) {
    const abs = path.resolve(expandHome(dir));
    if (watchers.has(abs)) { watchers.get(abs).kinds = kinds; return; }
    let w;
    const seen = new Map();
    const settle = (name) => {
      const full = path.join(abs, name);
      let st;
      try { st = fs.statSync(full); } catch { return; }
      if (!st.isFile() || PARTIAL.test(name)) return;
      const key = `${name}:${st.size}`;
      if (seen.get(name) === key) return;
      setTimeout(() => {
        let st2;
        try { st2 = fs.statSync(full); } catch { return; }
        if (st2.size !== st.size) return settle(name);
        seen.set(name, `${name}:${st2.size}`);
        const entry = watchers.get(abs);
        if (!entry) return;
        if (entry.kinds.file) o.emit('file', { dir: entry.dir, name, path: full, on: 'add', size: st2.size, label: name });
        if (entry.kinds.download) o.emit('pc.download_done', { name, path: full, label: name, text: name });
      }, 2000).unref?.();
    };
    try {
      for (const f of fs.readdirSync(abs)) { try { seen.set(f, `${f}:${fs.statSync(path.join(abs, f)).size}`); } catch { /* gone */ } }
      w = fs.watch(abs, { persistent: false }, (ev, name) => { if (name) settle(String(name)); });
      w.on('error', () => {});
      watchers.set(abs, { w, kinds, dir });
    } catch (err) { log(`routines: cannot watch ${abs}: ${err.message}`); }
  }

  return {
    /**
     * What the routines need now: { login?, battery_low?: pct, idle?: minutes, usb?, apps?, folders?: [{ dir }], download? }
     */
    watch(n = {}, { uptimeMs } = {}) {
      need = n;
      for (const t of timers.splice(0)) clearInterval(t);
      if (need.battery_low || need.usb || need.apps) { const t = setInterval(() => { slow().catch(() => {}); }, 60e3); t.unref?.(); timers.push(t); slow().catch(() => {}); }
      if (need.idle) { const t = setInterval(() => { fast().catch(() => {}); }, 30e3); t.unref?.(); timers.push(t); }
      const dirs = new Map();
      for (const f of need.folders || []) dirs.set(path.resolve(expandHome(f.dir)), { dir: f.dir, kinds: { file: true } });
      if (need.download) { const d = downloadsDir(); const e = dirs.get(d) || { dir: '~/Downloads', kinds: {} }; e.kinds.download = true; dirs.set(d, e); }
      for (const [abs, w] of watchers) if (!dirs.has(abs)) { try { w.w.close(); } catch { /* closed */ } watchers.delete(abs); }
      for (const [, e] of dirs) watchDir(e.dir, e.kinds);
      if (need.login) {
        const up = uptimeMs ?? (o.uptime ? o.uptime() : os.uptime() * 1000);
        if (up < 10 * 60e3) return { loginNow: true };
      }
      return { loginNow: false };
    },
    /** For tests: run one round of the probes now. */
    async poll() { await slow(); await fast(); },
    close() { for (const t of timers.splice(0)) clearInterval(t); for (const w of watchers.values()) { try { w.w.close(); } catch { /* closed */ } } watchers.clear(); }
  };
}
