// File tree actions of Dev mode on an opened folder: new file, new folder, rename, duplicate, delete to the
// trash (the system Recycle Bin, Finder Trash or the freedesktop trash), reveal in Explorer or Finder or the Linux
// file manager, open a terminal there, open in the default app or in VS Code when it is installed.
// Paths always stay inside the opened folder. OS commands are planned by pure functions (osCommand) so the tests
// and the smoke stage can check the exact call without running it (dry).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { resolveInside } from '../code/repo.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

/** The absolute path of rel inside root; rel '' or '.' is the root itself. */
export function inside(root, rel) {
  const r = String(rel ?? '').replace(/\\/g, '/').replace(/^\.\/?/, '').replace(/\/+$/, '');
  return r ? resolveInside(root, r) : root;
}

/** The first free name for a copy: "a copy.txt", "a copy 2.txt", ... */
export function copyName(abs, exists = fs.existsSync) {
  const dir = path.dirname(abs);
  const ext = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? '' : path.extname(abs);
  const base = path.basename(abs, ext);
  for (let i = 1; i < 1000; i++) {
    const p = path.join(dir, `${base} copy${i > 1 ? ` ${i}` : ''}${ext}`);
    if (!exists(p)) return p;
  }
  throw fail('conflict', 'too many copies');
}

/** Finds a program on the PATH (null when missing). */
export function which(name, { platform = process.platform, env = process.env } = {}) {
  const exts = platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const e of exts) {
      const p = path.join(dir, name + e.toLowerCase());
      const q = path.join(dir, name + e);
      for (const c of [p, q]) { try { if (fs.statSync(c).isFile()) return c; } catch { /* not here */ } }
    }
  }
  return null;
}

const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * The command an OS action runs. Pure (which is passed in).
 * @param {'reveal'|'terminal'|'open'|'vscode'|'trash'} op
 * @param {string} abs absolute path
 * @param {{ platform?: string, which?: (name: string) => string|null, isDir?: boolean }} [o]
 * @returns {{ cmd: string, args: string[] } | null} null when nothing on this computer can do it
 */
export function osCommand(op, abs, o = {}) {
  const platform = o.platform || process.platform;
  const has = o.which || ((n) => which(n, { platform }));
  const dir = o.isDir ? abs : path.dirname(abs);
  if (op === 'vscode') {
    const code = has('code') || has('code-insiders') || has('codium');
    return code ? { cmd: code, args: [abs] } : null;
  }
  if (platform === 'win32') {
    switch (op) {
      case 'reveal': return { cmd: 'explorer.exe', args: [`/select,${abs}`] };
      case 'open': return { cmd: 'cmd.exe', args: ['/c', 'start', '""', abs] };
      case 'terminal': return has('wt') ? { cmd: 'wt.exe', args: ['-d', dir] } : { cmd: 'cmd.exe', args: ['/c', 'start', '""', '/D', dir, 'cmd.exe'] };
      case 'trash': return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${o.isDir ? 'DeleteDirectory' : 'DeleteFile'}(${psq(abs)}, 'OnlyErrorDialogs', 'SendToRecycleBin')`] };
      default: return null;
    }
  }
  if (platform === 'darwin') {
    switch (op) {
      case 'reveal': return { cmd: 'open', args: ['-R', abs] };
      case 'open': return { cmd: 'open', args: [abs] };
      case 'terminal': return { cmd: 'open', args: ['-a', 'Terminal', dir] };
      case 'trash': return { cmd: 'osascript', args: ['-e', `tell application "Finder" to delete POSIX file ${JSON.stringify(abs)}`] };
      default: return null;
    }
  }
  switch (op) {
    case 'reveal':
      if (has('dbus-send')) return { cmd: 'dbus-send', args: ['--session', '--print-reply', '--dest=org.freedesktop.FileManager1', '--type=method_call', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1.ShowItems', `array:string:${fileUri(abs)}`, 'string:'] };
      return has('xdg-open') ? { cmd: 'xdg-open', args: [dir] } : null;
    case 'open': return has('xdg-open') ? { cmd: 'xdg-open', args: [abs] } : null;
    case 'terminal': {
      const list = [['x-terminal-emulator', ['--working-directory', dir]], ['gnome-terminal', ['--working-directory', dir]], ['konsole', ['--workdir', dir]], ['xfce4-terminal', ['--working-directory', dir]], ['kitty', ['--directory', dir]], ['alacritty', ['--working-directory', dir]], ['xterm', ['-e', `cd ${JSON.stringify(dir)} && exec "$SHELL"`]]];
      for (const [n, args] of list) { const p = has(n); if (p) return { cmd: p, args }; }
      return null;
    }
    case 'trash': return has('gio') ? { cmd: 'gio', args: ['trash', abs] } : null;
    default: return null;
  }
}

/** A file:// URI of an absolute path. */
export function fileUri(abs) {
  const p = String(abs).replace(/\\/g, '/');
  return `file://${p.startsWith('/') ? '' : '/'}${p.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * The freedesktop trash without any program: moves the item to <trash>/files and writes its .trashinfo.
 * @returns {string} where it went
 */
export function freedesktopTrash(abs, { trashDir, now = new Date() } = {}) {
  const base = trashDir || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'Trash');
  const files = path.join(base, 'files');
  const info = path.join(base, 'info');
  fs.mkdirSync(files, { recursive: true });
  fs.mkdirSync(info, { recursive: true });
  let name = path.basename(abs);
  for (let i = 2; fs.existsSync(path.join(files, name)) || fs.existsSync(path.join(info, `${name}.trashinfo`)); i++) name = `${path.basename(abs)}.${i}`;
  const stamp = now.toISOString().slice(0, 19);
  fs.writeFileSync(path.join(info, `${name}.trashinfo`), `[Trash Info]\nPath=${encodeURI(abs)}\nDeletionDate=${stamp}\n`);
  try { fs.renameSync(abs, path.join(files, name)); } catch (err) {
    if (err.code !== 'EXDEV') { fs.rmSync(path.join(info, `${name}.trashinfo`), { force: true }); throw err; }
    fs.cpSync(abs, path.join(files, name), { recursive: true });
    fs.rmSync(abs, { recursive: true, force: true });
  }
  return path.join(files, name);
}

function runDetached(c) {
  const child = spawn(c.cmd, c.args, { detached: true, stdio: 'ignore', windowsHide: c.cmd !== 'wt.exe' && c.cmd !== 'cmd.exe' });
  child.on('error', () => { /* reported by the caller's check */ });
  child.unref();
}

/**
 * One file tree action.
 * @param {string} root an opened folder (absolute, real)
 * @param {{ op: string, path?: string, to?: string, name?: string, dry?: boolean }} d
 * @param {{ platform?: string, run?: (c: { cmd: string, args: string[] }) => void, trashDir?: string, which?: (n: string) => string|null }} [o]
 */
export function fileAction(root, d, o = {}) {
  const op = String(d.op || '');
  const abs = inside(root, d.path);
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const run = o.run || runDetached;
  switch (op) {
    case 'newFile':
    case 'newFolder': {
      const name = String(d.name || '').trim();
      if (!name || /[\\/]/.test(name) || name === '.' || name === '..') throw fail('bad_request', 'give a name without slashes');
      const parent = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
      const target = inside(root, rel(path.join(parent, name)));
      if (fs.existsSync(target)) throw fail('conflict', `${name} already exists`);
      if (op === 'newFolder') fs.mkdirSync(target, { recursive: true });
      else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, ''); }
      return { op, path: rel(target) };
    }
    case 'rename': {
      if (abs === root) throw fail('bad_request', 'the project folder itself cannot be renamed here');
      const name = String(d.to || d.name || '').trim();
      if (!name || /[\\/]/.test(name)) throw fail('bad_request', 'give a new name without slashes');
      const target = inside(root, rel(path.join(path.dirname(abs), name)));
      if (fs.existsSync(target) && target.toLowerCase() !== abs.toLowerCase()) throw fail('conflict', `${name} already exists`);
      fs.renameSync(abs, target);
      return { op, path: rel(target), from: rel(abs) };
    }
    case 'duplicate': {
      if (abs === root) throw fail('bad_request', 'pick a file or folder inside the project');
      const target = copyName(abs);
      fs.cpSync(abs, target, { recursive: true });
      return { op, path: rel(target), from: rel(abs) };
    }
    case 'trash': {
      if (abs === root) throw fail('bad_request', 'the project folder itself is not moved to the trash from here');
      if (!fs.existsSync(abs)) throw fail('not_found', 'it is not there anymore');
      const platform = o.platform || process.platform;
      const c = osCommand('trash', abs, { platform, isDir: fs.statSync(abs).isDirectory(), which: o.which });
      if (d.dry) return { op, path: rel(abs), command: c || { cmd: 'freedesktop-trash', args: [abs] } };
      if (c) {
        const r = spawnSync(c.cmd, c.args, { stdio: 'ignore', windowsHide: true, timeout: 30000 });
        if (r.status === 0 && !fs.existsSync(abs)) return { op, path: rel(abs), via: path.basename(c.cmd) };
      }
      if (platform === 'win32' || platform === 'darwin') throw fail('trash_failed', 'the system trash did not take it; nothing was deleted');
      const where = freedesktopTrash(abs, { trashDir: o.trashDir });
      return { op, path: rel(abs), via: 'freedesktop', where };
    }
    case 'reveal':
    case 'terminal':
    case 'open':
    case 'vscode': {
      if (!fs.existsSync(abs)) throw fail('not_found', 'it is not there anymore');
      const c = osCommand(op, abs, { platform: o.platform, isDir: fs.statSync(abs).isDirectory(), which: o.which });
      if (!c) throw fail(op === 'vscode' ? 'no_vscode' : 'unsupported', op === 'vscode' ? 'VS Code is not installed (the "code" command was not found)' : 'nothing on this computer can do that');
      if (!d.dry) run(c);
      return { op, path: rel(abs), abs, command: c, ran: !d.dry };
    }
    case 'copyPath': return { op, path: rel(abs), abs };
    default: throw fail('bad_request', `unknown action: ${op}`);
  }
}

/** Which of the actions this computer has (VS Code installed, a terminal found). */
export function capabilities({ platform = process.platform } = {}) {
  const probe = path.join(os.tmpdir());
  return {
    vscode: !!osCommand('vscode', probe, { platform }),
    terminal: !!osCommand('terminal', probe, { platform, isDir: true }),
    reveal: !!osCommand('reveal', probe, { platform, isDir: true })
  };
}
