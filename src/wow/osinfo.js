// What the time machine asks the system: the app and window title in front (for the per-app and private window
// exclusions) and the text on a screenshot (OCR). OCR uses what the system already has: Windows OCR
// (Windows.Media.Ocr), the macOS Vision framework, or Tesseract when it is installed on Linux; the local vision
// model is the fallback when none is there. Every program runs through `run`, so the tests use fakes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { defaultRun, hasProgram } from '../control/screen.js';

const WIN_ACTIVE = `Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class HdWin { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); }
"@
$h = [HdWin]::GetForegroundWindow(); $sb = New-Object System.Text.StringBuilder 512; [void][HdWin]::GetWindowText($h, $sb, 512)
$p = 0; [void][HdWin]::GetWindowThreadProcessId($h, [ref]$p); $n = ''; try { $n = (Get-Process -Id $p).ProcessName } catch {}
[Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output ($n + [char]9 + $sb.ToString())`;

const MAC_ACTIVE = `tell application "System Events"
set p to first application process whose frontmost is true
set n to name of p
set t to ""
try
set t to name of front window of p
end try
end tell
return n & tab & t`;

export const WIN_OCR = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:HD_IN)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US')) }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$result.Lines | ForEach-Object { $_.Text }`;

export const MAC_OCR = `ObjC.import('Foundation'); ObjC.import('Vision');
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0;
  req.usesLanguageCorrection = true;
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({}));
  handler.performRequestsError($([req]), null);
  const res = req.results; const out = [];
  for (let i = 0; i < res.count; i++) { const c = res.objectAtIndex(i).topCandidates(1); if (c.count) out.push(c.objectAtIndex(0).string.js); }
  return out.join('\\n');
}`;

/** Window titles of private browsing windows, in the languages of the app. */
export const PRIVATE_TITLES = /(incognito|inprivate|private browsing|navega[cç][aã]o privada|an[oô]nima|navegaci[oó]n privada|inc[oó]gnito|navigation priv[ée]e|privates fenster|privater modus|inkognito|navigazione anonima|in incognito|シークレット|プライベート|시크릿|비공개|无痕|隐私浏览|инкогнито|приватн)/i;

/**
 * The app and window title in front. { app, title } with empty strings when the system does not say.
 * @param {{ platform?: string, run?: Function, has?: Function }} [o]
 */
export async function activeWindow(o = {}) {
  const platform = o.platform || process.platform;
  const run = o.run || defaultRun;
  const has = o.has || ((n) => hasProgram(n, process.env, platform));
  const split = (s) => { const [app = '', ...t] = String(s).trim().split('\t'); return { app: app.trim(), title: t.join('\t').trim() }; };
  try {
    if (platform === 'win32') return split((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_ACTIVE], { timeout: 15000 })).stdout);
    if (platform === 'darwin') return split((await run('osascript', ['-e', MAC_ACTIVE], { timeout: 10000 })).stdout);
    if (has('xdotool')) {
      const title = String((await run('xdotool', ['getactivewindow', 'getwindowname'], { timeout: 5000 })).stdout).trim();
      let app = '';
      try {
        const pid = String((await run('xdotool', ['getactivewindow', 'getwindowpid'], { timeout: 5000 })).stdout).trim();
        if (/^\d+$/.test(pid)) app = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
      } catch { /* no pid for this window */ }
      return { app, title };
    }
  } catch { /* the system did not say */ }
  return { app: '', title: '' };
}

/** Which OCR this computer has: 'windows' | 'macos' | 'tesseract' | null (then the vision model). */
export function systemOcr(o = {}) {
  const platform = o.platform || process.platform;
  const has = o.has || ((n) => hasProgram(n, process.env, platform));
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  return has('tesseract') ? 'tesseract' : null;
}

/**
 * The text of a PNG by the system's OCR. Resolves the text ('' when none); rejects when the OCR failed.
 * @param {Buffer} png
 * @param {{ platform?: string, run?: Function, has?: Function, langs?: string }} [o]
 */
export async function ocrPng(png, o = {}) {
  const run = o.run || defaultRun;
  const kind = systemOcr(o);
  if (!kind) throw Object.assign(new Error('no OCR on this computer'), { code: 'no_ocr' });
  const tmp = path.join(os.tmpdir(), `hd-ocr-${crypto.randomBytes(6).toString('hex')}.png`);
  fs.writeFileSync(tmp, png);
  try {
    let out;
    if (kind === 'windows') out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_OCR], { env: { HD_IN: tmp }, timeout: 60000 });
    else if (kind === 'macos') {
      const js = path.join(os.tmpdir(), `hd-ocr-${crypto.randomBytes(6).toString('hex')}.js`);
      fs.writeFileSync(js, MAC_OCR);
      try { out = await run('osascript', ['-l', 'JavaScript', js, tmp], { timeout: 60000 }); } finally { fs.rmSync(js, { force: true }); }
    } else out = await run('tesseract', [tmp, 'stdout', ...(o.langs ? ['-l', o.langs] : [])], { timeout: 60000 });
    return String(out.stdout).replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
