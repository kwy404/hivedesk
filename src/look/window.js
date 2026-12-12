// The window in front: its rectangle on the screen (to capture only it) and whether a password field has the
// keyboard focus (then nothing is captured). Per OS with the system's own tools, no compiled helpers:
//   Windows  PowerShell + user32 GetWindowRect (DPI aware) and UI Automation IsPassword of the focused element
//   macOS    osascript: position and size of the front window, AXSecureTextField as the focused element's role
//   Linux    xdotool getwindowgeometry (X11); no password check (none is reliable there)
import { defaultRun, hasProgram } from '../control/screen.js';

export const WIN_RECT = `Add-Type @"
using System; using System.Runtime.InteropServices;
public class HdRect { [StructLayout(LayoutKind.Sequential)] public struct R { public int L; public int T; public int Ri; public int B; }
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); }
"@
[void][HdRect]::SetProcessDPIAware(); $r = New-Object HdRect+R; [void][HdRect]::GetWindowRect([HdRect]::GetForegroundWindow(), [ref]$r)
$pw = 'false'
try { Add-Type -AssemblyName UIAutomationClient; $f = [System.Windows.Automation.AutomationElement]::FocusedElement; if ($f -and $f.Current.IsPassword) { $pw = 'true' } } catch {}
Write-Output ("{0} {1} {2} {3} {4}" -f $r.L, $r.T, ($r.Ri - $r.L), ($r.B - $r.T), $pw)`;

export const MAC_RECT = `tell application "System Events"
set p to first application process whose frontmost is true
set pw to "false"
try
set fr to value of attribute "AXFocusedUIElement" of p
if role of fr is "AXSecureTextField" then set pw to "true"
end try
set {x, y} to position of front window of p
set {w, h} to size of front window of p
end tell
return (x as text) & " " & (y as text) & " " & (w as text) & " " & (h as text) & " " & pw`;

/** Parses "x y w h password" lines. */
export function parseRect(text) {
  const m = /(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)(?:\s+(true|false))?/.exec(String(text || ''));
  if (!m) return null;
  const r = { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) };
  return r.w > 0 && r.h > 0 ? { rect: r, password: m[5] === 'true' } : null;
}

/** xdotool --shell output: X=.. Y=.. WIDTH=.. HEIGHT=.. */
export function parseXdotool(text) {
  const g = (k) => Number((new RegExp(`${k}=(-?\\d+)`).exec(String(text || '')) || [])[1]);
  const r = { x: g('X'), y: g('Y'), w: g('WIDTH'), h: g('HEIGHT') };
  return [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 ? { rect: r, password: false } : null;
}

/**
 * The front window's rectangle (physical pixels on Windows, points on macOS: multiply by the display scale)
 * and whether a password field is focused. Null when the system does not say.
 * @param {{ platform?: string, run?: Function, has?: Function }} [o]
 * @returns {Promise<{ rect: { x: number, y: number, w: number, h: number }, password: boolean, units: 'physical'|'points' } | null>}
 */
export async function frontWindow(o = {}) {
  const platform = o.platform || process.platform;
  const run = o.run || defaultRun;
  const has = o.has || ((n) => hasProgram(n, process.env, platform));
  try {
    if (platform === 'win32') {
      const r = parseRect((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_RECT], { timeout: 15000 })).stdout);
      return r ? { ...r, units: 'physical' } : null;
    }
    if (platform === 'darwin') {
      const r = parseRect((await run('osascript', ['-e', MAC_RECT], { timeout: 10000 })).stdout);
      return r ? { ...r, units: 'points' } : null;
    }
    if (has('xdotool')) {
      const r = parseXdotool((await run('xdotool', ['getactivewindow', 'getwindowgeometry', '--shell'], { timeout: 5000 })).stdout);
      return r ? { ...r, units: 'physical' } : null;
    }
  } catch { /* the system did not say */ }
  return null;
}
