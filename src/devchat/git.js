// Clone from a git link in one step (a link pasted in any chat, or "Clone" on the Dev start), shallow first so a
// big repository opens fast, then what the project is (stack, install and run commands) in plain words.
// Private repositories use the person's own login through git's credential helper of the system (Git Credential
// Manager on Windows, the macOS keychain, libsecret on Linux): HiveDesk never writes a token into the project,
// its own files or the logs, and refuses links that carry one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { hasSecret, repoName, repoHost } from '../../ui/devchat/logic.js';
import { detectChecks } from '../code/project.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

/** A link without any user name or password, for messages and logs. */
export function redact(url) {
  return String(url || '').replace(/^([a-z+]+:\/\/)[^/@\s]*@/i, '$1');
}

/** The folder a clone goes to: <parent>/<name>, or <name>-2, -3 ... when taken. */
export function cloneTarget(parent, url, name) {
  const base = String(name || repoName(url)).replace(/[^\w.-]+/g, '-') || 'project';
  for (let i = 1; i < 100; i++) {
    const p = path.join(parent, i === 1 ? base : `${base}-${i}`);
    if (!fs.existsSync(p)) return p;
  }
  throw fail('conflict', 'that folder name is taken');
}

/** The default parent folder of clones: ~/HiveDesk Projects. */
export const defaultParent = () => path.join(os.homedir(), 'HiveDesk Projects');

/** Progress lines of `git clone --progress` ("Receiving objects:  42% (...)") as a phase and a percent. */
export function parseProgress(line) {
  const m = /(Counting|Compressing|Receiving|Resolving|Updating files|Checking out)[^:]*:\s+(\d+)%/i.exec(String(line));
  return m ? { phase: m[1].toLowerCase().split(' ')[0], pct: Number(m[2]) } : null;
}

/**
 * Clones a link. Shallow (depth 1, one branch) unless depth is 0.
 * @param {{ url: string, parent?: string, name?: string, depth?: number, interactive?: boolean, signal?: AbortSignal,
 *   onProgress?: (p: { phase: string, pct: number }) => void, git?: string }} o
 * @returns {Promise<{ root: string, name: string, shallow: boolean, ms: number }>}
 */
export function clone(o) {
  const url = String(o.url || '').trim();
  if (!url) return Promise.reject(fail('bad_request', 'a git link is required'));
  if (hasSecret(url)) return Promise.reject(fail('secret_in_link', 'this link carries a password or token; paste the link without it and sign in instead, so it is never written into the project'));
  if (/^-/.test(url) || /\s/.test(url)) return Promise.reject(fail('bad_request', 'that is not a git link'));
  const parent = path.resolve(o.parent || defaultParent());
  fs.mkdirSync(parent, { recursive: true });
  const target = cloneTarget(parent, url, o.name);
  const depth = o.depth === 0 ? 0 : Math.max(1, Number(o.depth) || 1);
  const args = ['clone', '--progress', ...(depth ? ['--depth', String(depth), '--single-branch'] : []), '--', url, target];
  // A local path or file:// link: depth needs file://, plain paths ignore it with a warning.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: o.interactive ? '1' : '0', GCM_INTERACTIVE: o.interactive ? 'auto' : 'never', GIT_ASKPASS: o.interactive ? process.env.GIT_ASKPASS || '' : '' };
  if (!o.interactive) env.SSH_ASKPASS = '';
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(o.git || 'git', args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let err = '';
    let buf = '';
    const onAbort = () => { try { child.kill(); } catch { /* gone */ } };
    o.signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      err = (err + d).slice(-8000);
      buf += d;
      const parts = buf.split(/\r|\n/);
      buf = parts.pop();
      for (const l of parts) { const p = parseProgress(l); if (p) { try { o.onProgress?.(p); } catch { /* listener */ } } }
    });
    child.stdout.resume();
    child.on('error', (e) => reject(fail(e.code === 'ENOENT' ? 'no_git' : 'clone_failed', e.code === 'ENOENT' ? 'git is not installed on this computer' : e.message)));
    child.on('close', (code) => {
      o.signal?.removeEventListener('abort', onAbort);
      if (code === 0) return resolve({ root: target, name: path.basename(target), shallow: !!depth, ms: Date.now() - t0 });
      try { fs.rmSync(target, { recursive: true, force: true }); } catch { /* nothing made */ }
      if (o.signal?.aborted) return reject(fail('cancelled', 'the clone was stopped'));
      const text = redact(err).split(/\r|\n/).filter((l) => l && !parseProgress(l)).slice(-4).join(' ');
      const auth = /authentication|could not read username|permission denied|403|401|terminal prompts disabled|repository not found/i.test(err);
      reject(Object.assign(fail(auth ? 'auth' : 'clone_failed', auth ? 'this repository needs your login (or it does not exist)' : text || `git clone ended with code ${code}`), { detail: text }));
    });
  });
}

/**
 * What a project is: its stack, how to install and run it, and its main folders, in plain words.
 * @returns {{ stack: string, install: string|null, run: string|null, test: string|null, folders: string[], files: number, readme: string|null }}
 */
export function describeProject(root) {
  const has = (f) => fs.existsSync(path.join(root, f));
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { /* none */ }
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') ? 'bun' : 'npm';
  let stack = 'files';
  let install = null;
  let run = null;
  if (pkg) {
    stack = deps.next ? 'Next.js' : deps.vite ? 'Vite' : deps.react ? 'React' : deps.vue ? 'Vue' : deps.svelte ? 'Svelte' : deps.express ? 'Express (Node.js)' : deps['react-native'] || deps.expo ? 'React Native' : 'Node.js';
    install = `${pm} install`;
    const s = pkg.scripts || {};
    const pick = ['dev', 'start', 'serve', 'preview'].find((k) => s[k]);
    run = pick ? (pm === 'npm' ? (pick === 'start' ? 'npm start' : `npm run ${pick}`) : `${pm} ${pick}`) : null;
  } else if (has('requirements.txt') || has('pyproject.toml')) {
    stack = 'Python';
    install = has('requirements.txt') ? 'python -m pip install -r requirements.txt' : 'python -m pip install -e .';
    run = has('manage.py') ? 'python manage.py runserver' : has('app.py') ? 'python app.py' : has('main.py') ? 'python main.py' : null;
  } else if (has('go.mod')) { stack = 'Go'; install = 'go mod download'; run = 'go run .'; }
  else if (has('Cargo.toml')) { stack = 'Rust'; install = 'cargo build'; run = 'cargo run'; }
  else if (has('Gemfile')) { stack = 'Ruby'; install = 'bundle install'; run = has('config.ru') ? 'bundle exec rackup' : null; }
  else if (has('index.html')) { stack = 'static site (HTML, CSS, JavaScript)'; }
  let folders = [];
  let files = 0;
  try {
    const ents = fs.readdirSync(root, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules');
    folders = ents.filter((e) => e.isDirectory()).map((e) => e.name).slice(0, 12);
    files = ents.filter((e) => e.isFile()).length;
  } catch { /* unreadable */ }
  let readme = null;
  for (const f of ['README.md', 'readme.md', 'README.txt', 'README']) {
    try { readme = fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^[#!\[<]/.test(l.trim())).slice(0, 2).join(' ').slice(0, 300) || null; break; } catch { /* next */ }
  }
  return { stack, install, run, test: detectChecks(root).test, folders, files, readme };
}

/** The credential helper git uses here (the system one), or null. */
export function credentialHelper({ git = 'git', cwd } = {}) {
  const r = spawnSync(git, ['config', '--get-all', 'credential.helper'], { encoding: 'utf8', cwd, windowsHide: true, timeout: 10000 });
  const list = String(r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return list.length ? list[list.length - 1] : null;
}

/** The helper to suggest on this OS (the one that keeps logins in the OS keychain). */
export function suggestedHelper(platform = process.platform) {
  return platform === 'win32' ? 'manager' : platform === 'darwin' ? 'osxkeychain' : 'libsecret';
}

/** The text git credential reads (protocol, host, username, password), one key per line, a blank line last. */
export function credentialInput({ protocol = 'https', host, username, password }) {
  for (const v of [protocol, host, username, password]) if (/[\r\n\0]/.test(String(v ?? ''))) throw fail('bad_request', 'line breaks are not allowed');
  const lines = [`protocol=${protocol}`, `host=${host}`];
  if (username) lines.push(`username=${username}`);
  if (password) lines.push(`password=${password}`);
  return `${lines.join('\n')}\n\n`;
}

/**
 * Gives a login to the system credential helper (`git credential approve`): the OS keychain keeps it, HiveDesk
 * keeps nothing. Refused when git has no helper (the token would have nowhere safe to go).
 */
export function saveCredential({ url, host, username, token, git = 'git' }) {
  const h = host || repoHost(url);
  if (!h) throw fail('bad_request', 'which site is the login for?');
  if (!token) throw fail('bad_request', 'the token is empty');
  const helper = credentialHelper({ git });
  if (!helper || helper === 'store' || /^store\b/.test(helper)) throw fail('no_helper', `git has no keychain helper here; set one first: git config --global credential.helper ${suggestedHelper()}`);
  const r = spawnSync(git, ['credential', 'approve'], { input: credentialInput({ host: h, username: username || 'x-access-token', password: token }), encoding: 'utf8', windowsHide: true, timeout: 20000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.status !== 0) throw fail('helper_failed', 'the system keychain did not take the login');
  return { host: h, helper, saved: true };
}

/** Login status for a host: the helper in use, and the one to suggest. Never reads a token. */
export function credentialStatus({ url, host } = {}) {
  const helper = credentialHelper();
  return { host: host || repoHost(url) || null, helper, keychain: !!helper && !/^store\b/.test(helper), suggested: suggestedHelper() };
}
