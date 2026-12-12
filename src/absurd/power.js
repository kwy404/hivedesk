// Battery, wall power, temperature and idle time of this computer, read the way each OS allows without admin
// rights. Anything the OS does not tell is null ("unknown"), never a guess.
//   Linux:   /sys/class/power_supply (capacity, status, online), /sys/class/thermal (temp in millidegrees),
//            idle from xprintidle or the GNOME idle monitor (gdbus) when present.
//   Windows: Win32_Battery through PowerShell (EstimatedChargeRemaining, BatteryStatus 2 = on wall power),
//            MSAcpi_ThermalZoneTemperature when the OS allows it, GetLastInputInfo for idle.
//   macOS:   pmset -g batt, ioreg HIDIdleTime for idle; the CPU temperature needs admin rights, so it stays null.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

/** Runs a program, resolves its stdout ('' on any failure). */
export function runQuiet(cmd, args, { timeout = 8000 } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout || '')));
    } catch { resolve(''); }
  });
}

/** Linux: the batteries and wall power from /sys/class/power_supply. */
export function linuxPower(root = '/sys/class/power_supply', fsi = fs) {
  let names = [];
  try { names = fsi.readdirSync(root); } catch { return { battery: null, plugged: null }; }
  const read = (n, f) => { try { return String(fsi.readFileSync(path.join(root, n, f), 'utf8')).trim(); } catch { return null; } };
  let battery = null, plugged = null, charging = null;
  for (const n of names) {
    const type = read(n, 'type');
    if (type === 'Mains' || type === 'USB') {
      const on = read(n, 'online');
      if (on === '1') plugged = true; else if (on === '0' && plugged === null) plugged = false;
    } else if (type === 'Battery' && read(n, 'scope') !== 'Device') {
      const cap = Number(read(n, 'capacity'));
      if (Number.isFinite(cap)) battery = battery === null ? cap : Math.min(battery, cap);
      const st = read(n, 'status');
      if (st === 'Charging' || st === 'Full' || st === 'Not charging') charging = true;
      else if (st === 'Discharging') charging = false;
    }
  }
  if (plugged === null && charging !== null) plugged = charging;
  return { battery, plugged };
}

/** Linux: the hottest thermal zone in degrees Celsius, or null. */
export function linuxTemp(root = '/sys/class/thermal', fsi = fs) {
  let names = [];
  try { names = fsi.readdirSync(root).filter((n) => n.startsWith('thermal_zone')); } catch { return null; }
  let best = null;
  for (const n of names) {
    try {
      const v = Number(String(fsi.readFileSync(path.join(root, n, 'temp'), 'utf8')).trim()) / 1000;
      if (Number.isFinite(v) && v > 0 && v < 150) best = best === null ? v : Math.max(best, v);
    } catch { /* unreadable zone */ }
  }
  return best === null ? null : Math.round(best);
}

/** macOS: "pmset -g batt" output to { battery, plugged }. */
export function parsePmset(text) {
  const s = String(text || '');
  const pct = /(\d{1,3})%/.exec(s);
  const plugged = /AC Power/.test(s) ? true : /Battery Power/.test(s) ? false : null;
  return { battery: pct ? Number(pct[1]) : null, plugged };
}

/** macOS: HIDIdleTime (nanoseconds) from "ioreg -c IOHIDSystem" to seconds. */
export function parseIoregIdle(text) {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(String(text || ''));
  return m ? Math.floor(Number(m[1]) / 1e9) : null;
}

/** Windows: the JSON line our PowerShell prints, to { battery, plugged, tempC, idle }. */
export function parseWindows(text) {
  let j = null;
  try { j = JSON.parse(String(text || '').trim().split(/\r?\n/).filter(Boolean).pop() || 'null'); } catch { j = null; }
  if (!j) return { battery: null, plugged: null, tempC: null, idle: null };
  const battery = Number.isFinite(j.charge) ? j.charge : null;
  // No battery at all: a desktop on wall power. BatteryStatus 2 means "on AC".
  const plugged = j.hasBattery === false ? true : Number.isFinite(j.status) ? j.status === 2 || j.status >= 6 : null;
  const tempC = Number.isFinite(j.kelvin10) && j.kelvin10 > 0 ? Math.round(j.kelvin10 / 10 - 273.15) : null;
  const idle = Number.isFinite(j.idleMs) ? Math.floor(j.idleMs / 1000) : null;
  return { battery, plugged, tempC: tempC !== null && tempC > 0 && tempC < 150 ? tempC : null, idle };
}

export const WIN_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$o = @{}
$b = Get-CimInstance -ClassName Win32_Battery | Select-Object -First 1
if ($b) { $o.hasBattery = $true; $o.charge = [int]$b.EstimatedChargeRemaining; $o.status = [int]$b.BatteryStatus } else { $o.hasBattery = $false }
$t = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1
if ($t) { $o.kelvin10 = [int]$t.CurrentTemperature }
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class HdIdle { [StructLayout(LayoutKind.Sequential)] struct L { public uint cb; public uint t; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref L l);
 public static long Ms() { L l = new L(); l.cb = 8; if (!GetLastInputInfo(ref l)) return -1; return (long)((uint)Environment.TickCount - l.t); } }
'@
$ms = [HdIdle]::Ms(); if ($ms -ge 0) { $o.idleMs = $ms }
$o | ConvertTo-Json -Compress
`;

/**
 * Reads power, temperature and idle time.
 * @param {{ platform?: string, run?: typeof runQuiet, fsi?: typeof fs, env?: object }} [o]
 * @returns {Promise<{ battery: number|null, plugged: boolean|null, tempC: number|null, idle: number|null, source: string }>}
 */
export async function readPower(o = {}) {
  const platform = o.platform || process.platform;
  const run = o.run || runQuiet;
  const fsi = o.fsi || fs;
  if (platform === 'linux') {
    const p = linuxPower(undefined, fsi);
    let idle = null;
    const env = o.env || process.env;
    if (env.DISPLAY || env.WAYLAND_DISPLAY) {
      const x = (await run('xprintidle', [])).trim();
      if (/^\d+$/.test(x)) idle = Math.floor(Number(x) / 1000);
      else {
        const g = await run('gdbus', ['call', '--session', '--dest', 'org.gnome.Mutter.IdleMonitor', '--object-path', '/org/gnome/Mutter/IdleMonitor/Core', '--method', 'org.gnome.Mutter.IdleMonitor.GetIdletime']);
        const m = /uint64\s+(\d+)/.exec(g);
        if (m) idle = Math.floor(Number(m[1]) / 1000);
      }
    }
    return { ...p, tempC: linuxTemp(undefined, fsi), idle, source: 'linux' };
  }
  if (platform === 'darwin') {
    const p = parsePmset(await run('pmset', ['-g', 'batt']));
    const idle = parseIoregIdle(await run('ioreg', ['-c', 'IOHIDSystem', '-d', '4']));
    return { ...p, tempC: null, idle, source: 'macos' };
  }
  if (platform === 'win32') {
    const r = parseWindows(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_SCRIPT], { timeout: 15000 }));
    return { ...r, source: 'windows' };
  }
  return { battery: null, plugged: null, tempC: null, idle: null, source: 'unknown' };
}

/**
 * Whether heavy work may run now. Unknown values never block (a desktop has no battery to read), but they are
 * reported so the person sees what was checked.
 * @param {{ battery, plugged, tempC }} p
 * @param {{ minBattery?: number, needPlugged?: boolean, maxTempC?: number }} rules
 * @returns {{ ok: boolean, reason: null|'battery'|'unplugged'|'hot', checked: string[] }}
 */
export function powerAllows(p, rules = {}) {
  const minBattery = rules.minBattery ?? 30;
  const maxTempC = rules.maxTempC ?? 85;
  const checked = [];
  if (p?.tempC !== null && p?.tempC !== undefined) { checked.push('temperature'); if (p.tempC >= maxTempC) return { ok: false, reason: 'hot', checked }; }
  const knowsPlug = p?.plugged !== null && p?.plugged !== undefined;
  if (knowsPlug) checked.push('power');
  if (p?.battery !== null && p?.battery !== undefined) {
    checked.push('battery');
    if (!p.plugged && p.battery < minBattery) return { ok: false, reason: 'battery', checked };
  }
  if (knowsPlug && !p.plugged && rules.needPlugged) return { ok: false, reason: 'unplugged', checked };
  return { ok: true, reason: null, checked };
}
