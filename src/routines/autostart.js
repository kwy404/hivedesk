// Start HiveDesk with the computer (asked once, off until the person says yes), so routines run after a
// restart. No native code: Windows uses the per user Run key (reg.exe), macOS a LaunchAgent in
// ~/Library/LaunchAgents, Linux an XDG autostart entry in ~/.config/autostart. The app starts with
// --minimized: the window stays in the tray and routines catch up what they missed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const LABEL = 'io.github.kwy404.hivedesk';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

/** The command that starts this app: the package launcher when there is one, else node with the entry file. */
export function launchCommand({ env = process.env, execPath = process.execPath, argv = process.argv, platform = process.platform, exists = fs.existsSync } = {}) {
  if (env.APPIMAGE) return [env.APPIMAGE, '--minimized'];
  // Paths follow the target system, so a Mac or Windows entry reads the same on any machine.
  const P = platform === 'win32' ? path.win32 : path.posix;
  const entry = argv[1] ? P.resolve(argv[1]) : '';
  if (platform === 'darwin') {
    const m = /^(.*?\.app)\//.exec(entry);
    if (m) return [P.join(m[1], 'Contents', 'MacOS', 'hivedesk'), '--minimized'];
  }
  if (platform === 'win32') {
    // <install>\app\desktop\main.js next to <install>\hivedesk.exe
    const root = P.resolve(P.dirname(entry), '..', '..');
    const exe = P.join(root, 'hivedesk.exe');
    if (exists(exe)) return [exe, '--minimized'];
  }
  if (/desktop[\\/]main\.js$/.test(entry)) return [execPath, entry, '--minimized'];
  return [execPath, entry, '--open', '--minimized'];
}

const q = (s) => (/[\s"]/.test(s) ? `"${String(s).replace(/"/g, '\\"')}"` : s);

export function desktopEntry(cmd) {
  return ['[Desktop Entry]', 'Type=Application', 'Name=hivedesk', 'Comment=hivedesk in the tray, routines in the background', `Exec=${cmd.map(q).join(' ')}`, 'X-GNOME-Autostart-enabled=true', 'NoDisplay=false', 'Terminal=false', ''].join('\n');
}

export function launchAgent(cmd) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>${cmd.map((c) => `<string>${esc(c)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
`;
}

const reg = (args) => new Promise((resolve) => execFile('reg.exe', args, { windowsHide: true, timeout: 8000 }, (err, out) => resolve(err ? null : String(out))));

/**
 * @param {{ home?: string, platform?: string, homedir?: string }} [o]
 */
export function createAutostart(o = {}) {
  const platform = o.platform || process.platform;
  const homedir = o.homedir || os.homedir();
  const askedFile = o.home ? path.join(o.home, 'routines', 'autostart.json') : null;
  const linuxFile = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir, '.config'), 'autostart', 'hivedesk.desktop');
  const macFile = path.join(homedir, 'Library', 'LaunchAgents', `${LABEL}.plist`);
  const readAsked = () => { try { return JSON.parse(fs.readFileSync(askedFile, 'utf8')); } catch { return { asked: false }; } };
  const writeAsked = (v) => { if (!askedFile) return; try { fs.mkdirSync(path.dirname(askedFile), { recursive: true }); fs.writeFileSync(askedFile, JSON.stringify(v)); } catch { /* best effort */ } };
  const supported = ['win32', 'darwin', 'linux'].includes(platform);

  async function isOn() {
    if (platform === 'linux') return fs.existsSync(linuxFile);
    if (platform === 'darwin') return fs.existsSync(macFile);
    if (platform === 'win32') return !!(await reg(['query', RUN_KEY, '/v', 'hivedesk']));
    return false;
  }

  return {
    async status() { const a = readAsked(); return { supported, on: supported ? await isOn() : false, asked: !!a.asked, askedAt: a.at || null }; },
    /** on: true or false; also records that the person answered (so the app does not ask again). */
    async set(on, cmd = launchCommand()) {
      if (!supported) throw Object.assign(new Error('not supported on this system'), { code: 'unsupported' });
      if (platform === 'linux') {
        if (on) { fs.mkdirSync(path.dirname(linuxFile), { recursive: true }); fs.writeFileSync(linuxFile, desktopEntry(cmd)); } else fs.rmSync(linuxFile, { force: true });
      } else if (platform === 'darwin') {
        if (on) { fs.mkdirSync(path.dirname(macFile), { recursive: true }); fs.writeFileSync(macFile, launchAgent(cmd)); } else fs.rmSync(macFile, { force: true });
      } else if (platform === 'win32') {
        const ok = on ? await reg(['add', RUN_KEY, '/v', 'hivedesk', '/t', 'REG_SZ', '/d', cmd.map(q).join(' '), '/f']) : await reg(['delete', RUN_KEY, '/v', 'hivedesk', '/f']);
        if (on && ok == null) throw Object.assign(new Error('could not write the start entry'), { code: 'failed' });
      }
      writeAsked({ asked: true, at: Date.now(), on: !!on });
      return this.status();
    },
    dismiss() { writeAsked({ asked: true, at: Date.now(), on: false }); return this.status(); },
    paths: { linux: linuxFile, mac: macFile }
  };
}
