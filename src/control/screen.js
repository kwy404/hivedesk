// Screenshots for computer control, in physical pixels, one display or the whole virtual desktop.
//   Windows: PowerShell with per monitor DPI awareness and Graphics.CopyFromScreen (no shipped binary).
//   macOS:   screencapture -x (the person grants Screen Recording to hivedesk once).
//   Linux:   grim (Wayland), gnome-screenshot, import (ImageMagick) or scrot, whichever is installed.
// Everything that runs a program goes through `run`, so the tests use fakes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { parseMonitors } from '../remote/x11.js';
import { pngSize, decodePng, encodePng, cropImage, scaleDown } from './png.js';

/** Runs a program; resolves { stdout, stderr } as Buffers, rejects with err.code ENOENT when it is missing. */
export function defaultRun(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: 'buffer', maxBuffer: 128 * 1024 * 1024, timeout: opts.timeout ?? 20000, windowsHide: true, env: opts.env ? { ...process.env, ...opts.env } : process.env }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || ''); reject(err); return; }
      resolve({ stdout, stderr });
    });
  });
}

/** True when a program is on PATH (searches PATH, no shell). */
export function hasProgram(name, env = process.env, platform = process.platform) {
  if (!/^[\w.-]+$/.test(name)) return false;
  const exts = platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      try { fs.accessSync(path.join(dir, name + ext.toLowerCase()), fs.constants.X_OK); return true; } catch { /* next */ }
      if (ext) { try { fs.accessSync(path.join(dir, name + ext), fs.constants.X_OK); return true; } catch { /* next */ } }
    }
  }
  return false;
}

export function isWayland(env = process.env) {
  return env.XDG_SESSION_TYPE === 'wayland' || (!!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'x11');
}

const tmpFile = (dir = os.tmpdir()) => path.join(dir, `hd-shot-${randomBytes(6).toString('hex')}.png`);

function noCapture(message, hint) {
  return Object.assign(new Error(message), { code: 'no_capture', hint });
}

// ---------- Windows ----------

export const WIN_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HdDpi {
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(PT pt, uint flags);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int type, out uint x, out uint y);
}
"@
try { [void][HdDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { try { [void][HdDpi]::SetProcessDPIAware() } catch { } }
$all = [System.Windows.Forms.Screen]::AllScreens
$list = @()
for ($i = 0; $i -lt $all.Length; $i++) {
  $b = $all[$i].Bounds
  $dpi = 96
  try {
    $p = New-Object HdDpi+PT
    $p.X = $b.X + 1; $p.Y = $b.Y + 1
    $m = [HdDpi]::MonitorFromPoint($p, 2)
    $dx = [uint32]0; $dy = [uint32]0
    if ([HdDpi]::GetDpiForMonitor($m, 0, [ref]$dx, [ref]$dy) -eq 0) { $dpi = $dx }
  } catch { }
  $list += [pscustomobject]@{ id = $i; x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; scale = [math]::Round($dpi / 96, 3); primary = $all[$i].Primary }
}
if ($env:HD_MODE -eq 'list') { Write-Output (ConvertTo-Json -Compress -InputObject @($list)); exit 0 }
$v = [System.Windows.Forms.SystemInformation]::VirtualScreen
$rx = $v.X; $ry = $v.Y; $rw = $v.Width; $rh = $v.Height
if ($env:HD_DISPLAY -ne $null -and $env:HD_DISPLAY -ne '') { $d = $list[[int]$env:HD_DISPLAY]; $rx = $d.x; $ry = $d.y; $rw = $d.width; $rh = $d.height }
if ($env:HD_REGION) { $r = $env:HD_REGION.Split(','); $rx = [int]$r[0]; $ry = [int]$r[1]; $rw = [int]$r[2]; $rh = [int]$r[3] }
$bmp = New-Object System.Drawing.Bitmap $rw, $rh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($rx, $ry, 0, 0, (New-Object System.Drawing.Size $rw, $rh))
$g.Dispose()
$ow = $rw; $oh = $rh
if ($env:HD_MAXW -and [int]$env:HD_MAXW -gt 0 -and $rw -gt [int]$env:HD_MAXW) {
  $ow = [int]$env:HD_MAXW; $oh = [int][math]::Round($rh * $ow / $rw)
  $small = New-Object System.Drawing.Bitmap $ow, $oh
  $g2 = [System.Drawing.Graphics]::FromImage($small)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g2.DrawImage($bmp, 0, 0, $ow, $oh)
  $g2.Dispose(); $bmp.Dispose(); $bmp = $small
}
$bmp.Save($env:HD_OUT, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output (ConvertTo-Json -Compress -InputObject @{ displays = @($list); rect = @{ x = $rx; y = $ry; w = $rw; h = $rh }; width = $ow; height = $oh })
`;

const encoded = (script) => Buffer.from(script, 'utf16le').toString('base64');

async function winRun(run, env) {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded(WIN_SCRIPT)], { env, timeout: 30000 });
  const text = String(stdout).trim().split(/\r?\n/).filter(Boolean).pop() || '';
  return JSON.parse(text);
}

// ---------- macOS ----------

export const MAC_DISPLAYS_JXA = `
ObjC.import('AppKit');
var s = $.NSScreen.screens, n = s.count, out = [];
var main = s.objectAtIndex(0).frame;
for (var i = 0; i < n; i++) {
  var sc = s.objectAtIndex(i), f = sc.frame;
  out.push({ id: i, px: f.origin.x, py: main.size.height - (f.origin.y + f.size.height), pw: f.size.width, ph: f.size.height, scale: sc.backingScaleFactor, primary: i === 0 });
}
JSON.stringify(out);
`;

/**
 * Physical rectangles for macOS displays from their rectangles in points. Each display keeps its own scale for
 * its size; origins use the largest scale, so the rectangles never overlap (see coords.js toPoints).
 */
export function macLayout(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const S = Math.max(1, ...list.map((d) => Number(d.scale) || 1));
  return list.map((d) => {
    const scale = Number(d.scale) || 1;
    return {
      id: d.id, x: Math.round(d.px * S), y: Math.round(d.py * S), width: Math.round(d.pw * scale), height: Math.round(d.ph * scale),
      scale, primary: !!d.primary, points: { x: d.px, y: d.py, w: d.pw, h: d.ph }
    };
  });
}

// ---------- Linux ----------

const LINUX_TOOLS = {
  grim: (file) => ['grim', ['-t', 'png', file]],
  'gnome-screenshot': (file) => ['gnome-screenshot', ['-f', file]],
  import: (file) => ['import', ['-window', 'root', `png:${file}`]],
  scrot: (file) => ['scrot', [file]]
};

export function linuxToolOrder(env = process.env) {
  return isWayland(env) ? ['grim', 'gnome-screenshot'] : ['import', 'scrot', 'gnome-screenshot', 'grim'];
}

function linuxHint(env) {
  return isWayland(env)
    ? 'Install grim (for example: sudo apt install grim) so hivedesk can see the screen. On GNOME, gnome-screenshot also works.'
    : 'Install one screenshot program, for example: sudo apt install imagemagick (or scrot, or gnome-screenshot).';
}

/**
 * The displays, in physical pixels of the virtual desktop.
 * @param {{ platform?: string, run?: Function, env?: object, has?: (name: string) => boolean }} [o]
 * @returns {Promise<Array<{ id: number, x: number, y: number, width: number, height: number, scale: number, primary: boolean, points?: object }>>}
 */
export async function listDisplays(o = {}) {
  const platform = o.platform || process.platform;
  const run = o.run || defaultRun;
  const env = o.env || process.env;
  if (platform === 'win32') {
    const r = await winRun(run, { HD_MODE: 'list' });
    return (Array.isArray(r) ? r : [r]).map((d, i) => ({ id: d.id ?? i, x: d.x, y: d.y, width: d.width, height: d.height, scale: Number(d.scale) || 1, primary: !!d.primary }));
  }
  if (platform === 'darwin') {
    const { stdout } = await run('osascript', ['-l', 'JavaScript', '-e', MAC_DISPLAYS_JXA]);
    return macLayout(JSON.parse(String(stdout).trim()));
  }
  if (platform === 'linux') {
    if (!isWayland(env)) {
      try {
        const { stdout } = await run('xrandr', ['--listmonitors']);
        const mons = parseMonitors(String(stdout));
        if (mons.length) return mons.map((m, i) => ({ id: i, x: m.x, y: m.y, width: m.w, height: m.h, scale: 1, primary: m.primary }));
      } catch { /* no xrandr: fall back to the screenshot size */ }
    }
    const shot = await captureScreen({ ...o, display: undefined, _raw: true });
    return [{ id: 0, x: 0, y: 0, width: shot.width, height: shot.height, scale: 1, primary: true }];
  }
  throw noCapture('screen capture is not supported on this system', 'Computer control works on Windows, macOS and Linux.');
}

/**
 * A screenshot in physical pixels.
 * @param {{ display?: number, region?: { x: number, y: number, w: number, h: number }, maxWidth?: number,
 *           platform?: string, run?: Function, env?: object, has?: (name: string) => boolean, tmpdir?: string,
 *           readFile?: (f: string) => Buffer, removeFile?: (f: string) => void }} [opts]
 * @returns {Promise<{ png: Buffer, width: number, height: number, scale: number, display: { x: number, y: number, w: number, h: number } }>}
 */
export async function captureScreen(opts = {}) {
  const platform = opts.platform || process.platform;
  const run = opts.run || defaultRun;
  const env = opts.env || process.env;
  const has = opts.has || ((n) => hasProgram(n, env, platform));
  const readFile = opts.readFile || ((f) => fs.readFileSync(f));
  const removeFile = opts.removeFile || ((f) => { try { fs.rmSync(f, { force: true }); } catch { /* temp file */ } });
  const file = tmpFile(opts.tmpdir);

  if (platform === 'win32') {
    const e = { HD_OUT: file };
    if (Number.isInteger(opts.display)) e.HD_DISPLAY = String(opts.display);
    if (opts.region) e.HD_REGION = [opts.region.x, opts.region.y, opts.region.w, opts.region.h].map((v) => Math.round(v)).join(',');
    if (opts.maxWidth) e.HD_MAXW = String(opts.maxWidth | 0);
    let r;
    try { r = await winRun(run, e); } catch (err) {
      removeFile(file);
      throw noCapture(`the screenshot failed: ${String(err.stderr || err.message).slice(0, 300)}`, 'Windows PowerShell must be available. If the screen is locked, unlock it first.');
    }
    try {
      const png = readFile(file);
      const d = Number.isInteger(opts.display) ? r.displays[opts.display] : r.displays.find((m) => m.primary) || r.displays[0];
      return { png, width: r.width, height: r.height, scale: Number(d?.scale) || 1, display: { x: r.rect.x, y: r.rect.y, w: r.rect.w, h: r.rect.h } };
    } finally { removeFile(file); }
  }

  if (platform === 'darwin') {
    const displays = await listDisplays({ platform, run, env }).catch(() => []);
    const idx = Number.isInteger(opts.display) ? opts.display : 0;
    const d = displays[idx] || displays[0] || null;
    const args = ['-x', '-t', 'png'];
    let rect = d ? { x: d.x, y: d.y, w: d.width, h: d.height } : null;
    if (opts.region && d) {
      // The region is in physical pixels; screencapture -R takes points.
      const s = d.scale || 1;
      const px = d.points.x + (opts.region.x - d.x) / s, py = d.points.y + (opts.region.y - d.y) / s;
      args.push('-R', [px, py, opts.region.w / s, opts.region.h / s].map((v) => Math.round(v)).join(','));
      rect = { x: opts.region.x, y: opts.region.y, w: opts.region.w, h: opts.region.h };
    } else if (d) {
      args.push('-D', String(idx + 1));
    }
    args.push(file);
    try { await run('screencapture', args); } catch (err) {
      removeFile(file);
      throw noCapture(`the screenshot failed: ${String(err.stderr || err.message).slice(0, 300)}`, 'macOS needs your permission: open System Settings > Privacy and Security > Screen Recording and turn on hivedesk.');
    }
    let png;
    try { png = readFile(file); } catch { png = null; } finally { removeFile(file); }
    const size = pngSize(png);
    if (!size) throw noCapture('the screenshot is empty', 'macOS needs your permission: open System Settings > Privacy and Security > Screen Recording and turn on hivedesk.');
    let out = { png, width: size.width, height: size.height };
    if (opts.maxWidth && size.width > opts.maxWidth) out = shrink(png, opts.maxWidth) || out;
    return { ...out, scale: d?.scale || 1, display: rect || { x: 0, y: 0, w: size.width, h: size.height } };
  }

  if (platform === 'linux') {
    const order = linuxToolOrder(env).filter((t) => has(t));
    if (!order.length) throw noCapture('no screenshot program is installed', linuxHint(env));
    let png = null;
    let lastErr = null;
    for (const tool of order) {
      const [cmd, args] = LINUX_TOOLS[tool](file);
      try {
        await run(cmd, args);
        png = readFile(file);
        if (pngSize(png)) break;
        png = null;
      } catch (err) { lastErr = err; } finally { removeFile(file); }
    }
    if (!png) throw noCapture(`the screenshot failed: ${String(lastErr?.stderr || lastErr?.message || 'no image').slice(0, 300)}`, linuxHint(env));
    const size = pngSize(png);
    if (opts._raw) return { png, width: size.width, height: size.height, scale: 1, display: { x: 0, y: 0, w: size.width, h: size.height } };
    let rect = null;
    if (opts.region) rect = { ...opts.region };
    else if (Number.isInteger(opts.display)) {
      const displays = await listDisplays({ platform, run, env, has }).catch(() => []);
      const d = displays[opts.display];
      if (d) rect = { x: d.x, y: d.y, w: d.width, h: d.height };
    }
    let img = null;
    if ((rect && !(rect.x === 0 && rect.y === 0 && rect.w === size.width && rect.h === size.height)) || (opts.maxWidth && size.width > opts.maxWidth)) {
      try { img = decodePng(png); } catch { img = null; }
    }
    if (img) {
      if (rect) img = cropImage(img, rect);
      if (opts.maxWidth) img = scaleDown(img, opts.maxWidth);
      const out = encodePng(img);
      return { png: out, width: img.width, height: img.height, scale: 1, display: rect || { x: 0, y: 0, w: size.width, h: size.height } };
    }
    return { png, width: size.width, height: size.height, scale: 1, display: { x: 0, y: 0, w: size.width, h: size.height } };
  }

  throw noCapture('screen capture is not supported on this system', 'Computer control works on Windows, macOS and Linux.');
}

function shrink(png, maxWidth) {
  try {
    const img = scaleDown(decodePng(png), maxWidth);
    return { png: encodePng(img), width: img.width, height: img.height };
  } catch { return null; }
}
