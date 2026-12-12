// The text the person has selected in another app, for quick ask (Ctrl+Alt+Space): explain, translate,
// summarize or rewrite it without copying it by hand.
//   Linux:   the X11 primary selection (xclip, else xsel), or wl-paste --primary on Wayland. Nothing is pressed.
//   Windows: UI Automation asks the focused control for its selected text; when it has no text pattern, a Ctrl+C
//            is pressed (after the hotkey's own keys are let go) and the clipboard is put back as it was.
//   macOS:   Cmd+C through System Events (needs the Accessibility permission), read with pbpaste, and the
//            clipboard is put back.
// The clipboard is touched only on Windows and macOS, and only for text: a copied picture is not restored.
import { defaultRun, hasProgram, isWayland } from '../control/screen.js';

const MAX = 20000;
const SENTINEL = '⁣hd-sel⁣';

export const WIN_SELECTION = `$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
$text = ''
try {
  $el = [System.Windows.Automation.AutomationElement]::FocusedElement
  $pat = $null
  if ($el -and $el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pat)) {
    $ranges = $pat.GetSelection()
    if ($ranges -and $ranges.Length -gt 0) { $text = (($ranges | ForEach-Object { $_.GetText(${MAX}) }) -join [Environment]::NewLine) }
  }
} catch {}
$via = 'uia'
if (-not $text) {
  $via = 'copy'
  Add-Type -Namespace HD -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra); [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);'
  # the hotkey's own keys (Ctrl, Alt, Shift, Win, Space) up first, or Ctrl+C would arrive as Ctrl+Alt+C
  for ($i = 0; $i -lt 20; $i++) { if ((([HD.Keys]::GetAsyncKeyState(0x12) -band 0x8000) -eq 0) -and (([HD.Keys]::GetAsyncKeyState(0x20) -band 0x8000) -eq 0)) { break }; Start-Sleep -Milliseconds 25 }
  foreach ($vk in 0x12, 0x10, 0x5B, 0x5C) { [HD.Keys]::keybd_event([byte]$vk, 0, 2, [System.UIntPtr]::Zero) }
  $old = $null
  try { $old = [System.Windows.Forms.Clipboard]::GetText() } catch {}
  try { [System.Windows.Forms.Clipboard]::SetText('${SENTINEL}') } catch {}
  [HD.Keys]::keybd_event(0x11, 0, 0, [System.UIntPtr]::Zero)
  [HD.Keys]::keybd_event(0x43, 0, 0, [System.UIntPtr]::Zero)
  [HD.Keys]::keybd_event(0x43, 0, 2, [System.UIntPtr]::Zero)
  [HD.Keys]::keybd_event(0x11, 0, 2, [System.UIntPtr]::Zero)
  for ($i = 0; $i -lt 12; $i++) { Start-Sleep -Milliseconds 40; $now = ''; try { $now = [System.Windows.Forms.Clipboard]::GetText() } catch {}; if ($now -and $now -ne '${SENTINEL}') { $text = $now; break } }
  try { if ($old) { [System.Windows.Forms.Clipboard]::SetText($old) } else { [System.Windows.Forms.Clipboard]::Clear() } } catch {}
}
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output (ConvertTo-Json @{ text = [string]$text; via = $via } -Compress)
`;

const MAC_COPY = 'tell application "System Events" to keystroke "c" using command down';

const clean = (s) => String(s || '').replace(/\r\n/g, '\n').replace(/\0/g, '').trim().slice(0, MAX);

/**
 * Reads the selected text of the app in front.
 * @param {{ platform?: string, env?: object, run?: Function, has?: (name: string) => boolean, sleep?: (ms: number) => Promise<void> }} [o]
 * @returns {Promise<{ text: string, via: string | null, reason?: string }>}
 */
export async function readSelection(o = {}) {
  const platform = o.platform || process.platform;
  const env = o.env || process.env;
  const run = o.run || defaultRun;
  const has = o.has || ((n) => hasProgram(n, env, platform));
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const out = (r) => clean(Buffer.isBuffer(r?.stdout) ? r.stdout.toString('utf8') : r?.stdout);
  try {
    if (platform === 'linux') {
      if (isWayland(env)) {
        if (!has('wl-paste')) return { text: '', via: null, reason: 'no_wl_paste' };
        return { text: out(await run('wl-paste', ['--primary', '--no-newline'], { timeout: 2000 })), via: 'wl-paste' };
      }
      if (!env.DISPLAY) return { text: '', via: null, reason: 'no_display' };
      if (has('xclip')) return { text: out(await run('xclip', ['-o', '-selection', 'primary'], { timeout: 2000 })), via: 'xclip' };
      if (has('xsel')) return { text: out(await run('xsel', ['-o', '-p'], { timeout: 2000 })), via: 'xsel' };
      return { text: '', via: null, reason: 'no_xclip' };
    }
    if (platform === 'win32') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', WIN_SELECTION], { timeout: 8000 });
      const line = String(out(r)).split('\n').pop();
      const j = JSON.parse(line || '{}');
      const text = clean(j.text);
      return { text: text === SENTINEL ? '' : text, via: j.via || 'uia' };
    }
    if (platform === 'darwin') {
      const old = out(await run('pbpaste', [], { timeout: 2000 }).catch(() => ({ stdout: '' })));
      await setMacClipboard(run, SENTINEL);
      try {
        await run('osascript', ['-e', MAC_COPY], { timeout: 4000 });
      } catch (err) {
        await setMacClipboard(run, old);
        return { text: '', via: null, reason: /not allowed|1002|assistive/i.test(String(err.stderr || err.message)) ? 'needs_accessibility' : 'copy_failed' };
      }
      let text = '';
      for (let i = 0; i < 10; i++) {
        await sleep(40);
        const now = out(await run('pbpaste', [], { timeout: 2000 }).catch(() => ({ stdout: '' })));
        if (now && now !== SENTINEL) { text = now; break; }
      }
      await setMacClipboard(run, old);
      return { text, via: 'copy' };
    }
    return { text: '', via: null, reason: 'unsupported' };
  } catch (err) {
    return { text: '', via: null, reason: err.code === 'ENOENT' ? 'missing_tool' : 'failed' };
  }
}

/** pbcopy with stdin: osascript sets the clipboard from an argument instead (no shell, no stdin plumbing). */
function setMacClipboard(run, text) {
  return run('osascript', ['-e', 'on run argv', '-e', 'set the clipboard to (item 1 of argv)', '-e', 'end run', String(text || '')], { timeout: 3000 }).catch(() => {});
}
