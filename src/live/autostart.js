// "Start with the system": hivedesk starts minimized to the tray with the floating widget when the user
// logs in. One small, plain entry per OS, written only when the user turns the option on and removed when
// they turn it off:
//   Windows  HKCU\Software\Microsoft\Windows\CurrentVersion\Run, value "hivedesk" (reg.exe, no admin)
//   macOS    ~/Library/LaunchAgents/io.github.kwy404.hivedesk.plist (RunAtLoad)
//   Linux    ~/.config/autostart/hivedesk.desktop (XDG autostart)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile as nodeExecFile } from 'node:child_process';

export const FLAG = '--minimized';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const LABEL = 'io.github.kwy404.hivedesk';

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const quote = (s) => (/[\s"]/.test(s) ? `"${String(s).replace(/"/g, '\\"')}"` : String(s));

/**
 * What would be written for this OS (pure, for tests and for the settings screen).
 * @param {{ platform?: string, home?: string, command: string[] }} o command: the program and its arguments
 */
export function autostartEntry({ platform = process.platform, home = os.homedir(), command }) {
  const argv = [...command.filter((a) => a !== FLAG), FLAG];
  if (platform === 'win32') {
    return { kind: 'registry', key: RUN_KEY, name: 'hivedesk', value: argv.map(quote).join(' ') };
  }
  if (platform === 'darwin') {
    const file = path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      `  <key>Label</key><string>${LABEL}</string>`,
      '  <key>ProgramArguments</key>',
      '  <array>',
      ...argv.map((a) => `    <string>${xml(a)}</string>`),
      '  </array>',
      '  <key>RunAtLoad</key><true/>',
      '  <key>ProcessType</key><string>Interactive</string>',
      '</dict>',
      '</plist>',
      ''
    ].join('\n');
    return { kind: 'file', file, body };
  }
  const file = path.join(home, '.config', 'autostart', 'hivedesk.desktop');
  const exec = argv.map((a) => (/[\s"'\\$`]/.test(a) ? `"${a.replace(/(["\\$`])/g, '\\$1')}"` : a)).join(' ');
  const body = ['[Desktop Entry]', 'Type=Application', 'Name=hivedesk', `Exec=${exec}`, 'X-GNOME-Autostart-enabled=true', 'NoDisplay=false', 'Terminal=false', ''].join('\n');
  return { kind: 'file', file, body };
}

/** The command that starts this desktop app again: the packaged executable, or node with the entry script. */
export function selfCommand({ execPath = process.execPath, argv = process.argv } = {}) {
  const script = argv[1];
  return script && /\.(m?js)$/.test(script) ? [execPath, script] : [execPath];
}

/**
 * Turns the entry on or off.
 * @returns {Promise<{ ok: boolean, on: boolean, error?: string }>}
 */
export async function setAutostart(on, { platform = process.platform, home = os.homedir(), command = selfCommand(), execFile = nodeExecFile, fsx = fs } = {}) {
  const e = autostartEntry({ platform, home, command });
  try {
    if (e.kind === 'registry') {
      const args = on ? ['add', e.key, '/v', e.name, '/t', 'REG_SZ', '/d', e.value, '/f'] : ['delete', e.key, '/v', e.name, '/f'];
      await new Promise((resolve, reject) => execFile('reg.exe', args, { windowsHide: true, timeout: 10000 }, (err) => (err && on ? reject(err) : resolve())));
    } else if (on) {
      fsx.mkdirSync(path.dirname(e.file), { recursive: true });
      fsx.writeFileSync(e.file, e.body);
    } else {
      fsx.rmSync(e.file, { force: true });
    }
    return { ok: true, on };
  } catch (err) {
    return { ok: false, on: !on, error: String(err.message || err) };
  }
}

/** Whether the entry is there (Windows asks reg.exe; macOS and Linux look for the file). */
export async function autostartOn({ platform = process.platform, home = os.homedir(), execFile = nodeExecFile, fsx = fs } = {}) {
  const e = autostartEntry({ platform, home, command: ['x'] });
  if (e.kind === 'file') return fsx.existsSync(e.file);
  return new Promise((resolve) => execFile('reg.exe', ['query', e.key, '/v', e.name], { windowsHide: true, timeout: 10000 }, (err) => resolve(!err)));
}
