// Runs a command inside the workspace: no shell, an allow list, a timeout, an output cap,
// Node permission flags when the runtime has them, and network blocked on a best effort basis.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const OUTPUT_CAP = 16 * 1024;
export const DEFAULT_TIMEOUT = 60_000;
const NPM_ALLOWED = new Set(['test', 't', 'run', 'run-script']);

/** Splits a command line into argv, honoring simple single and double quotes. */
export function splitArgs(line) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of String(line)) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
    }
  }
  if (quote) throw new Error('unclosed quote in command');
  if (cur || has) out.push(cur);
  return out;
}

let permFlag;
/** `--permission` (Node 22.13+ / 23.5+), `--experimental-permission` (Node 20), or null. */
export function permissionFlag() {
  if (permFlag !== undefined) return permFlag;
  permFlag = null;
  for (const f of ['--permission', '--experimental-permission']) {
    const r = spawnSync(process.execPath, [f, '-e', '0'], { stdio: 'ignore', timeout: 5000 });
    if (r.status === 0) { permFlag = f; break; }
  }
  return permFlag;
}

/** The only node flags allowed before the script (node --check app.js, node --test, ...). */
const NODE_FLAGS = [
  /^--check$/, /^-c$/, /^--test$/, /^--test-reporter=(spec|tap|dot|junit|lcov)$/, /^--test-name-pattern=[^=]{1,200}$/, /^--enable-source-maps$/,
  /^--trace-warnings$/, /^--trace-uncaught$/, /^--stack-trace-limit=\d{1,4}$/, /^--max-old-space-size=\d{1,5}$/, /^--input-type=(module|commonjs)$/
];

function npmCli() {
  const guess = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ];
  return guess.find((p) => fs.existsSync(p)) || null;
}

/**
 * Validates a command and returns how to spawn it.
 * @param {string} command
 * @param {string} cwd workspace root
 * @returns {{ file: string, args: string[], label: string }}
 */
export function planCommand(command, cwd) {
  const argv = splitArgs(command);
  if (!argv.length) throw new Error('empty command');
  const [prog, ...rest] = argv;
  const name = prog.toLowerCase().replace(/\.(exe|cmd)$/, '');
  for (const a of rest) {
    if (/[;&|`$<>]/.test(a)) throw new Error(`shell operators are not allowed: ${a}`);
  }
  if (name === 'node') {
    const flags = [];
    const perm = permissionFlag();
    if (perm) flags.push(perm, `--allow-fs-read=${cwd}`, `--allow-fs-write=${cwd}`);
    // Before the script only an explicit list of harmless flags: no --no-* negations, no permission, loader or inspect flags.
    const script = rest.findIndex((a) => !a.startsWith('-'));
    const before = script === -1 ? rest : rest.slice(0, script);
    const bad = before.find((a) => !NODE_FLAGS.some((re) => re.test(a)));
    if (bad) throw new Error(`node flag not allowed: ${bad}`);
    return { file: process.execPath, args: [...flags, ...rest], label: command };
  }
  if (name === 'npm') {
    if (!NPM_ALLOWED.has(rest[0])) throw new Error('only "npm test" and "npm run <script>" are allowed (no installs)');
    const cli = npmCli();
    if (!cli) throw new Error('npm was not found next to node');
    return { file: process.execPath, args: [cli, '--offline', '--no-update-notifier', ...rest], label: command };
  }
  throw new Error(`command not allowed: ${prog}. Allowed: node <file>, npm test, npm run <script>`);
}

function safeEnv(cwd) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'TERM', 'COMSPEC', 'PATHEXT'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  const dead = 'http://127.0.0.1:9';
  Object.assign(env, {
    HTTP_PROXY: dead, HTTPS_PROXY: dead, http_proxy: dead, https_proxy: dead, NO_PROXY: '', no_proxy: '',
    npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false',
    CI: '1', HIVEDESK_WORKSPACE: cwd, FORCE_COLOR: '0'
  });
  return env;
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
  } else {
    try { child.kill('SIGKILL'); } catch { /* gone */ }
  }
}

/**
 * @param {string} command
 * @param {{ cwd: string, timeout?: number, onOutput?: (stream: string, text: string) => void, signal?: AbortSignal }} opts
 * @returns {Promise<{ command: string, exitCode: number | null, timedOut: boolean, ms: number, stdout: string, stderr: string }>}
 */
export function runCommand(command, opts) {
  const { cwd } = opts;
  const timeout = Math.min(Math.max(opts.timeout || DEFAULT_TIMEOUT, 1000), 300_000);
  const plan = planCommand(command, cwd);
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const child = spawn(plan.file, plan.args, { cwd, env: safeEnv(cwd), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const cap = (cur, chunk) => (cur.length >= OUTPUT_CAP ? cur : (cur + chunk).slice(0, OUTPUT_CAP));
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { stdout = cap(stdout, c); opts.onOutput?.('stdout', c); });
    child.stderr.on('data', (c) => { stderr = cap(stderr, c); opts.onOutput?.('stderr', c); });
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeout);
    const onAbort = () => killTree(child);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const done = (code, errText) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (errText) stderr = cap(stderr, errText);
      resolve({ command: plan.label, exitCode: code, timedOut, ms: Date.now() - started, stdout, stderr });
    };
    child.on('error', (err) => done(null, String(err.message)));
    child.on('close', (code) => done(code));
  });
}

// ---------------------------------------------------------------------------------------------------
// The developer terminal (the permission modes of src/tools/approvals.js): the crew's own jobs run real
// tools in the workspace (package managers, build tools, test runners, git, python), still without a shell.
// The working folder is locked to the workspace, `cd` may only move inside it, and `&&` chains run step by
// step. Anything that reaches outside the workspace (a path outside it, a global install, a publish or
// a push) is reported in `outside`, so the caller asks the user first.

/** Programs the crew may start (plus any program inside the workspace, like node_modules/.bin/vite). */
export const DEV_PROGRAMS = new Set([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'corepack', 'bun', 'deno',
  'python', 'python3', 'py', 'pip', 'pip3', 'uv', 'poetry', 'pytest',
  'git', 'tsc', 'vite', 'next', 'eslint', 'prettier', 'vitest', 'jest', 'tailwindcss', 'serve', 'http-server',
  'go', 'cargo', 'rustc', 'make', 'cmake', 'java', 'javac', 'mvn', 'gradle', 'dotnet', 'php', 'composer', 'ruby', 'gem', 'bundle',
  'ls', 'dir', 'echo', 'cat', 'mkdir', 'pwd', 'which', 'where', 'cd'
]);
/** Long installs and builds get more time than a quick script. */
export const DEV_TIMEOUT = 180_000;
export const INSTALL_TIMEOUT = 600_000;
const PM = new Set(['npm', 'pnpm', 'yarn', 'bun']);

/**
 * Splits a command line on `&&` (outside quotes). Other shell operators are refused: the crew runs one
 * command per step, and nothing goes through a shell.
 * @returns {string[]}
 */
export function splitChain(line) {
  const out = [];
  let cur = '';
  let quote = null;
  const s = String(line || '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '&' && s[i + 1] === '&') { out.push(cur.trim()); cur = ''; i++; continue; }
    if (';|<>&`'.includes(ch) || (ch === '$' && s[i + 1] === '(')) {
      throw new Error(`the shell operator "${ch}" is not supported: run one command per step (only && chains work)`);
    }
    cur += ch;
  }
  if (quote) throw new Error('unclosed quote in command');
  out.push(cur.trim());
  if (out.some((x) => !x)) throw new Error('empty command');
  return out;
}

function inside(root, abs) {
  const r = path.relative(root, abs);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/** An argument that names a path outside the workspace (absolute, home, or a .. escape). */
function outsidePath(arg, cwd, root) {
  let v = String(arg);
  const eq = v.startsWith('-') ? v.indexOf('=') : -1;
  if (eq !== -1) v = v.slice(eq + 1);
  if (!v || /^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^(git@|data:)/.test(v)) return null;
  if (v.startsWith('-')) return null;
  if (v.startsWith('~')) return v;
  const abs = /^[a-zA-Z]:[\\/]/.test(v) || v.startsWith('/') || v.startsWith('\\\\') ? path.resolve(v) : (v.includes('..') ? path.resolve(cwd, v) : null);
  if (!abs) return null;
  return inside(root, abs) ? null : v;
}

function findOnPath(prog) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : [''];
  for (const dir of String(process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const f = path.join(dir, prog + ext);
      try { if (fs.statSync(f).isFile()) return f; } catch { /* next */ }
    }
  }
  return null;
}

function npxCli() {
  const guess = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js')
  ];
  return guess.find((p) => fs.existsSync(p)) || null;
}

/** A program of the project (node_modules/.bin, .venv/bin), looked up from cwd up to the root. */
function localBin(prog, cwd, root) {
  const names = process.platform === 'win32' ? [`${prog}.cmd`, `${prog}.exe`, prog] : [prog];
  let dir = cwd;
  while (true) {
    for (const sub of [path.join('node_modules', '.bin'), path.join('.venv', 'bin'), path.join('.venv', 'Scripts')]) {
      for (const n of names) {
        const f = path.join(dir, sub, n);
        try { if (fs.statSync(f).isFile()) return f; } catch { /* next */ }
      }
    }
    if (dir === root || !inside(root, path.dirname(dir))) break;
    dir = path.dirname(dir);
  }
  return null;
}

/** On Windows a .cmd or .bat file only starts through cmd.exe: quote every argument, refuse the risky ones. */
function spawnSpec(file, args) {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
    for (const a of args) if (/["%^&|<>!\r\n]/.test(a)) throw new Error(`this argument cannot be passed safely on Windows: ${a}`);
    const line = [file, ...args].map((a) => `"${a}"`).join(' ');
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { file, args, verbatim: false };
}

/** Is this a long running server (a dev server, a static server, a preview)? It then runs in the background. */
export function isServerCommand(argv) {
  const [p0, ...rest] = argv.map((a) => String(a).toLowerCase());
  const prog = path.basename(p0 || '').replace(/\.(exe|cmd|bat)$/, '');
  const a = rest.filter((x) => !x.startsWith('-'));
  if (PM.has(prog)) {
    const script = ['run', 'run-script'].includes(a[0]) ? a[1] : a[0];
    return ['dev', 'start', 'serve', 'preview', 'watch'].includes(script);
  }
  if (prog === 'npx' || prog === 'pnpx' || prog === 'bunx') return isServerCommand(rest.filter((x) => !x.startsWith('-')));
  if (prog === 'vite') return !['build', 'optimize'].includes(a[0]);
  if (prog === 'next') return ['dev', 'start'].includes(a[0]);
  if (prog === 'serve' || prog === 'http-server') return true;
  if (['python', 'python3', 'py'].includes(prog)) return rest.includes('http.server') || (rest[0] === 'manage.py' && a.includes('runserver')) || (rest.includes('-m') && rest.includes('flask') && a.includes('run'));
  return false;
}

/** Package installs get the long timeout. */
export function isInstallCommand(argv) {
  const [p0, s1] = argv.map((a) => String(a).toLowerCase());
  const prog = path.basename(p0 || '').replace(/\.(exe|cmd|bat)$/, '');
  if (PM.has(prog)) return s1 === undefined ? prog === 'yarn' || prog === 'pnpm' : ['install', 'i', 'ci', 'add', 'create', 'init'].includes(s1);
  if (['pip', 'pip3', 'uv', 'poetry'].includes(prog)) return ['install', 'add', 'sync'].includes(s1);
  if (prog === 'npx') return true;
  return false;
}

/**
 * Plans a developer command line: the steps to spawn, and what reaches outside the workspace.
 * @param {string} command
 * @param {string} root the workspace root
 * @returns {{ steps: Array<{ file: string, args: string[], cwd: string, label: string, verbatim: boolean, argv: string[] }>, outside: string[], server: boolean, install: boolean }}
 */
export function planDevCommand(command, root) {
  const segments = splitChain(command);
  let cwd = root;
  const steps = [];
  const outside = [];
  for (const seg of segments) {
    const argv = splitArgs(seg);
    if (!argv.length) throw new Error('empty command');
    const [prog, ...rest] = argv;
    const name = path.basename(prog).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
    if (name === 'cd') {
      const target = path.resolve(cwd, rest[0] || '.');
      if (!inside(root, target)) throw new Error(`cd can only move inside the project folder: ${rest[0]}`);
      if (!fs.existsSync(target)) throw new Error(`no folder ${rest[0]} in the project`);
      cwd = target;
      continue;
    }
    for (const a of rest) {
      const o = outsidePath(a, cwd, root);
      if (o) outside.push(`uses a path outside the project folder: ${o}`);
    }
    const lower = rest.map((x) => String(x).toLowerCase());
    if (PM.has(name) && (lower.includes('-g') || lower.includes('--global') || lower.includes('--location=global'))) outside.push('installs a package for the whole computer');
    if (PM.has(name) && lower[0] === 'publish') outside.push('publishes a package to the internet');
    if (name === 'git') {
      if (lower[0] === '-c' || lower.some((x) => x.startsWith('--exec-path') || x.startsWith('--git-dir') || x.startsWith('--work-tree'))) throw new Error('these git options are not allowed');
      if (['config'].includes(lower[0])) throw new Error('git config is not allowed: the crew does not change git settings');
      if (['push', 'remote', 'submodule'].includes(lower[0])) outside.push(`git ${lower[0]} reaches outside this computer`);
    }
    if (['pip', 'pip3'].includes(name) && lower[0] === 'install' && !lower.some((x) => x === '-t' || x.startsWith('--target')) && !localBin(name, cwd, root)) {
      outside.push('installs Python packages for the whole computer (use a .venv in the project)');
    }
    let file;
    let args = rest;
    const own = /[\\/]/.test(prog) ? path.resolve(cwd, prog) : null;
    if (own) {
      if (!inside(root, own)) throw new Error(`programs outside the project folder are not allowed: ${prog}`);
      if (!fs.existsSync(own)) throw new Error(`no program ${prog} in the project`);
      file = own;
    } else if (!DEV_PROGRAMS.has(name)) {
      file = localBin(name, cwd, root);
      if (!file) throw new Error(`command not allowed: ${prog}. Allowed: ${[...DEV_PROGRAMS].filter((p) => p !== 'cd').join(', ')}, and the project's own tools (node_modules/.bin)`);
    } else if (name === 'node') {
      file = process.execPath;
    } else if (name === 'npm' || name === 'npx') {
      const cli = name === 'npm' ? npmCli() : npxCli();
      if (cli) { file = process.execPath; args = [cli, ...(name === 'npx' && !rest.includes('--yes') && !rest.includes('-y') ? ['--yes'] : []), ...rest]; }
      else file = findOnPath(name);
    } else {
      file = localBin(name, cwd, root) || findOnPath(name);
    }
    if (!file) throw new Error(`${prog} is not installed on this computer`);
    const spec = spawnSpec(file, args);
    steps.push({ ...spec, cwd, label: seg, argv });
  }
  if (!steps.length) throw new Error('nothing to run');
  const last = steps[steps.length - 1].argv;
  return { steps, outside, server: isServerCommand(last), install: steps.some((s) => isInstallCommand(s.argv)) };
}

function devEnv(root) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL', 'TERM',
    'COMSPEC', 'ComSpec', 'PATHEXT', 'SHELL', 'USER', 'USERNAME', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'NVM_DIR', 'JAVA_HOME', 'GOPATH', 'GOROOT',
    'CARGO_HOME', 'RUSTUP_HOME', 'PYTHONPATH', 'VIRTUAL_ENV', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'npm_config_registry',
    'npm_config_cache', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'SystemDrive', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  Object.assign(env, {
    CI: '1', BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1', npm_config_yes: 'true', npm_config_fund: 'false', npm_config_audit: 'false',
    npm_config_update_notifier: 'false', ADBLOCK: '1', DISABLE_OPENCOLLECTIVE: '1', NEXT_TELEMETRY_DISABLED: '1', HIVEDESK_WORKSPACE: root, PYTHONUNBUFFERED: '1'
  });
  return env;
}

/** Strips terminal color codes. */
export function plain(text) {
  // eslint-disable-next-line no-control-regex
  return String(text || '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r(?!\n)/g, '\n');
}

/** The first local URL a server printed (http://localhost:5173/), or null. */
export function serverUrl(text) {
  const m = plain(text).match(/\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d{2,5}[^\s"')]*/);
  return m ? m[0].replace('0.0.0.0', '127.0.0.1').replace(/[.,;]+$/, '') : null;
}

/** Keeps the start and the end of a long output: the error is usually at the end. */
export function keepEnds(text, cap = OUTPUT_CAP) {
  const s = String(text || '');
  if (s.length <= cap) return s;
  const head = Math.floor(cap / 8);
  return `${s.slice(0, head)}\n[... ${s.length - cap} characters cut ...]\n${s.slice(s.length - (cap - head))}`;
}

/**
 * Running processes of the developer terminal (foreground and background), so the UI can stop them and
 * the engine can stop them all on exit.
 */
export class ProcessTable {
  constructor() {
    /** @type {Map<string, { id: string, callId: string, command: string, child: any, background: boolean, url: string | null, startedAt: number, cwd: string }>} */
    this.items = new Map();
    this.seq = 0;
    this.onChange = null;
  }

  add(entry) {
    this.items.set(entry.id, entry);
    this.onChange?.();
    return entry;
  }

  remove(id) {
    if (this.items.delete(id)) this.onChange?.();
  }

  list() {
    return [...this.items.values()].map((p) => ({ id: p.id, callId: p.callId, command: p.command, background: p.background, url: p.url, startedAt: new Date(p.startedAt).toISOString(), pid: p.child?.pid || null }));
  }

  /** The background server with a URL that started last, or null. */
  server() {
    const all = [...this.items.values()].filter((p) => p.background && p.url);
    return all.length ? all[all.length - 1] : null;
  }

  find(idOrCall) {
    for (const p of this.items.values()) if (p.id === idOrCall || p.callId === idOrCall) return p;
    return null;
  }

  stop(idOrCall) {
    const p = this.find(idOrCall);
    if (!p) return false;
    p.stopped = true;
    killDevTree(p.child);
    return true;
  }

  stopAll() {
    for (const p of this.items.values()) { p.stopped = true; killDevTree(p.child); }
  }
}

function killDevTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
    return;
  }
  // The child leads its own process group: the whole tree (npm, then vite, then esbuild) stops.
  try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  const t = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } }, 2000);
  t.unref?.();
}

/**
 * Runs a developer command line. A server (or any command that prints a local URL and keeps running, or
 * `background: true`) is left running in the background: the promise resolves with `background: true`,
 * its URL and its id, and its output keeps streaming through onOutput.
 * @param {string} command
 * @param {{ cwd: string, timeout?: number, onOutput?: (stream: string, text: string) => void, signal?: AbortSignal,
 *   background?: boolean, processes?: ProcessTable, callId?: string, onExit?: (r: any) => void, plan?: any, serverWaitMs?: number }} opts
 * @returns {Promise<{ command: string, exitCode: number | null, timedOut: boolean, ms: number, stdout: string, stderr: string, background?: boolean, url?: string | null, id?: string, cwd?: string }>}
 */
export async function runDevCommand(command, opts) {
  const root = opts.cwd;
  const plan = opts.plan || planDevCommand(command, root);
  const table = opts.processes || new ProcessTable();
  const started = Date.now();
  let stdout = '';
  let stderr = '';
  const cap = OUTPUT_CAP * 2;
  const add = (cur, chunk) => {
    const next = cur + chunk;
    return next.length > cap * 2 ? next.slice(0, cap / 4) + next.slice(next.length - cap) : next;
  };
  const serverWanted = opts.background === true || plan.server;
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    const lastStep = i === plan.steps.length - 1;
    const timeout = Math.min(Math.max(opts.timeout || (plan.install ? INSTALL_TIMEOUT : DEV_TIMEOUT), 1000), INSTALL_TIMEOUT);
    if (plan.steps.length > 1) opts.onOutput?.('stdout', `$ ${step.label}\n`);
    const r = await new Promise((resolve) => {
      let timedOut = false;
      let settled = false;
      let child;
      try {
        child = spawn(step.file, step.args, { cwd: step.cwd, env: devEnv(root), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsVerbatimArguments: step.verbatim });
      } catch (err) {
        resolve({ exitCode: null, timedOut: false, error: String(err.message) });
        return;
      }
      const id = `p${++table.seq}`;
      const entry = table.add({ id, callId: opts.callId || id, command: step.label, child, background: false, url: null, startedAt: Date.now(), cwd: step.cwd });
      let urlTimer = null;
      const finishBackground = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        entry.background = true;
        table.onChange?.();
        resolve({ background: true, id, url: entry.url });
      };
      // The address is read from the recent output of this step, so one split over two chunks is still found.
      const recent = { stdout: '', stderr: '' };
      const onData = (stream) => (c) => {
        if (stream === 'stdout') stdout = add(stdout, c); else stderr = add(stderr, c);
        opts.onOutput?.(stream, c);
        if (!entry.url) {
          recent[stream] = (recent[stream] + c).slice(-600);
          const url = serverUrl(recent[stream]);
          if (url) {
            entry.url = url;
            table.onChange?.();
            // A server that printed its address and keeps running goes to the background.
            if (lastStep && !settled) urlTimer = setTimeout(finishBackground, serverWanted ? 300 : 1500);
          }
        }
      };
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', onData('stdout'));
      child.stderr.on('data', onData('stderr'));
      // An explicit server with no URL yet still goes to the background after a while.
      const timer = setTimeout(() => {
        if (serverWanted && lastStep) return finishBackground();
        timedOut = true;
        killDevTree(child);
      }, serverWanted && lastStep ? Math.min(timeout, opts.serverWaitMs ?? 20_000) : timeout);
      const onAbort = () => { if (!entry.background) killDevTree(child); };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const exit = (code, errText) => {
        clearTimeout(timer);
        clearTimeout(urlTimer);
        opts.signal?.removeEventListener('abort', onAbort);
        if (errText) stderr = add(stderr, errText);
        table.remove(id);
        const out = { exitCode: code, timedOut, stopped: !!entry.stopped };
        if (settled) {
          // A background process ended: the caller hears it (run.finished).
          opts.onExit?.({ command: step.label, exitCode: code, timedOut: false, ms: Date.now() - started, stdout: keepEnds(plain(stdout)), stderr: keepEnds(plain(stderr)), background: true, id, url: entry.url, stopped: !!entry.stopped });
          return;
        }
        settled = true;
        resolve(out);
      };
      child.on('error', (err) => exit(null, String(err.message)));
      child.on('close', (code) => exit(code));
    });
    if (r.background) {
      return { command, exitCode: null, timedOut: false, ms: Date.now() - started, stdout: keepEnds(plain(stdout)), stderr: keepEnds(plain(stderr)), background: true, url: r.url, id: r.id, cwd: path.relative(root, step.cwd) || '.' };
    }
    if (r.error) stderr = add(stderr, r.error);
    if (r.exitCode !== 0 || r.timedOut || opts.signal?.aborted) {
      return { command, exitCode: r.exitCode, timedOut: !!r.timedOut, ms: Date.now() - started, stdout: keepEnds(plain(stdout)), stderr: keepEnds(plain(stderr)), cwd: path.relative(root, step.cwd) || '.', ...(r.stopped ? { stopped: true } : {}) };
    }
  }
  return { command, exitCode: 0, timedOut: false, ms: Date.now() - started, stdout: keepEnds(plain(stdout)), stderr: keepEnds(plain(stderr)) };
}
