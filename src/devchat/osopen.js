// "Open with HiveDesk" in the right click menu of folders and files: Windows Explorer (keys under
// HKCU\Software\Classes, no admin), macOS Finder (a Quick Action in ~/Library/Services) and the Linux file managers
// (a .desktop entry for folders that Nautilus, Dolphin and Thunar list under Open With, a Dolphin service menu and
// a Nautilus script). The installers register it (desktop/installer); Settings turns it off and on again with the
// same plans. Every plan is pure: what to write or which registry keys, from the command that starts HiveDesk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const LABEL = 'Open with HiveDesk';
const KEY = 'HiveDesk';

/**
 * The program that opens a folder: the installed launcher when there is one, else Node with desktop/main.js.
 * @returns {{ cmd: string, args: string[] }}
 */
export function launcher({ app = APP, platform = process.platform, env = process.env, exists = isFile, execPath = process.execPath } = {}) {
  if (env.HIVEDESK_LAUNCHER && exists(env.HIVEDESK_LAUNCHER)) return { cmd: env.HIVEDESK_LAUNCHER, args: [] };
  // packages: <install>/versions/<v>/app (Windows and the Linux folder), <bundle>.app/Contents/Resources/app (macOS)
  const names = platform === 'win32' ? ['hivedesk.exe'] : platform === 'darwin' ? [] : ['hivedesk'];
  let dir = path.dirname(app);
  for (let i = 0; i < 4; i++) {
    for (const n of names) { const p = path.join(dir, n); if (exists(p) && p !== path.join(app, n)) return { cmd: p, args: [] }; }
    dir = path.dirname(dir);
  }
  if (platform === 'darwin') {
    const m = /^(.*?\.app)\//.exec(app + '/');
    // the bundle's own launcher: a second run hands the path to the running app (desktop/instance.js)
    if (m && exists(path.join(m[1], 'Contents', 'MacOS', 'hivedesk'))) return { cmd: path.join(m[1], 'Contents', 'MacOS', 'hivedesk'), args: [] };
    if (m) return { cmd: '/usr/bin/open', args: ['-a', m[1], '--args'] };
  }
  return { cmd: execPath, args: [path.join(app, 'desktop', 'main.js')] };
}

const winQ = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
const shQ = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const deskQ = (s) => (/[\s"'\\$`]/.test(s) ? `"${String(s).replace(/(["\\$`])/g, '\\$1')}"` : s);

/** Windows: the registry keys (HKCU) of the Explorer menu entries for folders, the folder background and files. */
export function windowsPlan(l) {
  const run = (arg) => [winQ(l.cmd), ...l.args.map(winQ), `"${arg}"`].join(' ');
  const base = 'HKCU\\Software\\Classes';
  const entry = (where, arg) => ({ key: `${base}\\${where}\\shell\\${KEY}`, values: { '': LABEL, Icon: l.cmd.endsWith('.exe') ? l.cmd : '' }, command: run(arg) });
  return [entry('Directory', '%V'), entry('Directory\\Background', '%V'), entry('*', '%1')];
}

/** Linux: the files to write (path -> text) under the home folder. */
export function linuxPlan(l, { home = os.homedir(), env = process.env } = {}) {
  const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const exec = [l.cmd, ...l.args].map(deskQ).join(' ');
  const files = {};
  files[path.join(data, 'applications', 'hivedesk-open.desktop')] = ['[Desktop Entry]', 'Type=Application', `Name=${LABEL}`, 'Comment=Open this folder in HiveDesk Dev mode', `Exec=${exec} %F`, 'Icon=hivedesk', 'Terminal=false', 'NoDisplay=true', 'MimeType=inode/directory;text/plain;text/html;application/json;', 'Categories=Development;', ''].join('\n');
  files[path.join(data, 'kio', 'servicemenus', 'hivedesk-open.desktop')] = ['[Desktop Entry]', 'Type=Service', 'MimeType=inode/directory;application/octet-stream;text/plain;', 'X-KDE-ServiceTypes=KonqPopupMenu/Plugin', 'Actions=hivedeskOpen;', '', '[Desktop Action hivedeskOpen]', `Name=${LABEL}`, 'Icon=hivedesk', `Exec=${exec} %F`, ''].join('\n');
  files[path.join(data, 'nautilus', 'scripts', LABEL)] = ['#!/bin/sh', '# Added by HiveDesk (Settings, Open with HiveDesk).', 'IFS=\'', '\'', 'for p in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do', `  ${[l.cmd, ...l.args].map(shQ).join(' ')} "$p" &`, 'done', ''].join('\n');
  return files;
}

/** macOS: the Quick Action (an Automator service that runs a shell script on the selected items). */
export function macPlan(l, { home = os.homedir() } = {}) {
  const dir = path.join(home, 'Library', 'Services', `${LABEL}.workflow`, 'Contents');
  const script = `for f in "$@"; do ${[l.cmd, ...l.args].map(shQ).join(' ')} "$f" & done`;
  const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const info = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>NSServices</key><array><dict>
<key>NSMenuItem</key><dict><key>default</key><string>${LABEL}</string></dict>
<key>NSMessage</key><string>runWorkflowAsService</string>
<key>NSRequiredContext</key><dict><key>NSApplicationIdentifier</key><string>com.apple.finder</string></dict>
<key>NSSendFileTypes</key><array><string>public.item</string></array>
</dict></array>
</dict></plist>
`;
  const wflow = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>AMApplicationBuild</key><string>523</string>
<key>AMApplicationVersion</key><string>2.10</string>
<key>AMDocumentVersion</key><string>2</string>
<key>actions</key><array><dict><key>action</key><dict>
<key>AMAccepts</key><dict><key>Container</key><string>List</string><key>Optional</key><true/><key>Types</key><array><string>com.apple.cocoa.path</string></array></dict>
<key>AMActionVersion</key><string>2.0.3</string>
<key>AMParameterProperties</key><dict><key>COMMAND_STRING</key><dict/><key>CheckedForUserDefaultShell</key><dict/><key>inputMethod</key><dict/><key>shell</key><dict/><key>source</key><dict/></dict>
<key>AMProvides</key><dict><key>Container</key><string>List</string><key>Types</key><array><string>com.apple.cocoa.path</string></array></dict>
<key>ActionBundlePath</key><string>/System/Library/Automator/Run Shell Script.action</string>
<key>ActionName</key><string>Run Shell Script</string>
<key>ActionParameters</key><dict>
<key>COMMAND_STRING</key><string>${x(script)}</string>
<key>CheckedForUserDefaultShell</key><true/>
<key>inputMethod</key><integer>1</integer>
<key>shell</key><string>/bin/sh</string>
<key>source</key><string></string>
</dict>
<key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
<key>CFBundleVersion</key><string>2.0.3</string>
<key>CanShowSelectedItemsWhenRun</key><false/>
<key>CanShowWhenRun</key><true/>
<key>Class Name</key><string>RunShellScriptAction</string>
<key>InputUUID</key><string>5F4E1B9A-1D2C-4B7E-9A51-2C1E7D6B9A10</string>
<key>OutputUUID</key><string>7A2B3C4D-5E6F-4A1B-8C9D-0E1F2A3B4C5D</string>
<key>UUID</key><string>1B2C3D4E-5F6A-4B7C-8D9E-0F1A2B3C4D5E</string>
<key>isViewVisible</key><integer>1</integer>
</dict></dict></array>
<key>connectors</key><dict/>
<key>workflowMetaData</key><dict>
<key>serviceInputTypeIdentifier</key><string>com.apple.Automator.fileSystemObject</string>
<key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
<key>serviceProcessesInput</key><integer>0</integer>
<key>workflowTypeIdentifier</key><string>com.apple.Automator.servicesMenu</string>
</dict>
</dict></plist>
`;
  return { [path.join(dir, 'Info.plist')]: info, [path.join(dir, 'document.wflow')]: wflow };
}

function reg(args) {
  const r = spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return r.status === 0;
}

/**
 * Status, enable and disable of the menu entries on this computer.
 * @param {{ platform?: string, home?: string, launcher?: { cmd: string, args: string[] }, dry?: boolean }} [o]
 */
export function integration(o = {}) {
  const platform = o.platform || process.platform;
  const l = o.launcher || launcher({ platform });
  const home = o.home || os.homedir();
  const files = platform === 'linux' ? linuxPlan(l, { home }) : platform === 'darwin' ? macPlan(l, { home }) : null;
  return {
    platform,
    launcher: l,
    plan: files ? { files: Object.keys(files) } : { keys: windowsPlan(l) },
    status() {
      if (files) return { enabled: Object.keys(files).every((f) => fs.existsSync(f)), platform };
      return { enabled: platform === 'win32' && reg(['query', `HKCU\\Software\\Classes\\Directory\\shell\\${KEY}\\command`]), platform };
    },
    enable() {
      if (o.dry) return { enabled: true, dry: true, platform };
      if (files) {
        for (const [f, text] of Object.entries(files)) {
          fs.mkdirSync(path.dirname(f), { recursive: true });
          fs.writeFileSync(f, text, { mode: f.includes(`${path.sep}scripts${path.sep}`) ? 0o755 : 0o644 });
        }
        if (platform === 'linux') spawnSync('update-desktop-database', [path.dirname(Object.keys(files)[0])], { stdio: 'ignore', timeout: 15000 });
        if (platform === 'darwin') spawnSync('/System/Library/CoreServices/pbs', ['-update'], { stdio: 'ignore', timeout: 15000 });
        return { enabled: true, platform };
      }
      if (platform !== 'win32') return { enabled: false, platform, reason: 'unsupported' };
      let ok = true;
      for (const k of windowsPlan(l)) {
        ok = reg(['add', k.key, '/ve', '/d', k.values[''], '/f']) && ok;
        if (k.values.Icon) ok = reg(['add', k.key, '/v', 'Icon', '/d', k.values.Icon, '/f']) && ok;
        ok = reg(['add', `${k.key}\\command`, '/ve', '/d', k.command, '/f']) && ok;
      }
      return { enabled: ok, platform };
    },
    disable() {
      if (o.dry) return { enabled: false, dry: true, platform };
      if (files) {
        for (const f of Object.keys(files)) fs.rmSync(f, { force: true });
        if (platform === 'darwin') fs.rmSync(path.dirname(path.dirname(Object.keys(files)[0])), { recursive: true, force: true });
        return { enabled: false, platform };
      }
      if (platform === 'win32') for (const k of windowsPlan(l)) reg(['delete', k.key, '/f']);
      return { enabled: false, platform };
    }
  };
}
