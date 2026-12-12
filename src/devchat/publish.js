// Publish with one click: the site's files in a folder ready for any static host (404 page, sitemap, robots,
// .nojekyll), then GitHub Pages (pushed to the gh-pages branch of the project's own GitHub remote with the
// person's git login, which stays in the system keychain), or the exact command for Netlify and Cloudflare Pages,
// whose own tools keep their login. HiveDesk never stores a token in the project or in its files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { previewRoot } from '../tools/preview.js';
import { redact } from './git.js';

const SKIP = new Set(['node_modules', '.git', '.hivedesk', '.venv', '__pycache__', '.DS_Store']);
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The GitHub Pages address of a GitHub remote, or null. */
export function pagesUrl(remote) {
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(remote || ''));
  if (!m) return null;
  const [, owner, repo] = m;
  return repo.toLowerCase() === `${owner.toLowerCase()}.github.io` ? `https://${owner.toLowerCase()}.github.io/` : `https://${owner.toLowerCase()}.github.io/${repo}/`;
}

function copyTree(src, dst, list, base = src) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(e.name) || (e.name.startsWith('.') && e.name !== '.well-known')) continue;
    const a = path.join(src, e.name);
    const b = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(a, b, list, base);
    else if (e.isFile()) { fs.copyFileSync(a, b); list.push(path.relative(base, a).split(path.sep).join('/')); }
  }
}

/** A sitemap of the HTML pages. */
export function sitemap(pages, baseUrl) {
  const base = String(baseUrl || '').replace(/\/?$/, '/');
  const urls = pages.map((p) => `  <url><loc>${base}${p === 'index.html' ? '' : p.replace(/(^|\/)index\.html$/, '$1')}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

/**
 * Writes the deployable folder.
 * @param {{ root: string, out: string, baseUrl?: string }} o
 * @returns {{ dir: string, files: string[], pages: string[], bytes: number, added: string[] }}
 */
export function buildSite(o) {
  const pr = previewRoot(o.root);
  if (pr.needsBuild) throw fail('needs_build', 'this project must be built first (its page loads source files the browser cannot run); run its build, then publish');
  if (!fs.existsSync(path.join(pr.dir, 'index.html'))) throw fail('no_page', 'there is no index.html to publish yet');
  fs.rmSync(o.out, { recursive: true, force: true });
  const files = [];
  copyTree(pr.dir, o.out, files);
  const added = [];
  const put = (name, text) => { if (!fs.existsSync(path.join(o.out, name))) { fs.writeFileSync(path.join(o.out, name), text); added.push(name); files.push(name); } };
  put('.nojekyll', '');
  put('404.html', fs.readFileSync(path.join(o.out, 'index.html'), 'utf8'));
  const pages = files.filter((f) => /\.html?$/i.test(f) && f !== '404.html');
  if (o.baseUrl) put('sitemap.xml', sitemap(pages, o.baseUrl));
  put('robots.txt', `User-agent: *\nAllow: /\n${o.baseUrl ? `Sitemap: ${String(o.baseUrl).replace(/\/?$/, '/')}sitemap.xml\n` : ''}`);
  let bytes = 0;
  for (const f of files) { try { bytes += fs.statSync(path.join(o.out, f)).size; } catch { /* gone */ } }
  return { dir: o.out, files: files.sort(), pages, bytes, added };
}

const git = (args, cwd, env = {}) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 180000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...env } });

/** The project's remote URL (origin), or null. */
export function originOf(root) {
  const r = git(['remote', 'get-url', 'origin'], root);
  return r.status === 0 ? r.stdout.trim() || null : null;
}

/**
 * Pushes a built folder to the gh-pages branch of a remote, as one fresh commit. The login comes from git's own
 * credential helper (the OS keychain); nothing is written into the project.
 * @returns {{ pushed: boolean, branch: string, url: string|null, remote: string }}
 */
export function pushPages({ dir, remote, branch = 'gh-pages', message = 'Publish with HiveDesk' }) {
  if (!remote) throw fail('no_remote', 'this project has no GitHub remote yet; connect it to a GitHub repository first');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-pages-'));
  try {
    copyTree(dir, work, []);
    fs.writeFileSync(path.join(work, '.nojekyll'), '');
    const steps = [['init', '-q'], ['checkout', '-q', '-b', branch], ['add', '-A'], ['-c', 'user.name=HiveDesk', '-c', 'user.email=publish@hivedesk.local', 'commit', '-q', '-m', message]];
    for (const s of steps) { const r = git(s, work); if (r.status !== 0) throw fail('git_failed', redact(r.stderr || r.stdout).trim().slice(0, 300)); }
    const r = git(['push', '--force', remote, `HEAD:${branch}`], work);
    if (r.status !== 0) {
      const auth = /authentication|could not read username|permission denied|403|401|terminal prompts disabled/i.test(r.stderr);
      throw fail(auth ? 'auth' : 'push_failed', auth ? 'GitHub needs your login: sign in once (it stays in the system keychain) and publish again' : redact(r.stderr).trim().slice(0, 300));
    }
    return { pushed: true, branch, url: pagesUrl(remote), remote: redact(remote) };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

/** The commands for the hosts whose own tools keep the login (run in the published folder's parent). */
export function hostCommands(dir) {
  const q = JSON.stringify(dir);
  return {
    netlify: { command: `npx netlify-cli deploy --dir ${q} --prod`, drop: 'https://app.netlify.com/drop' },
    cloudflare: { command: `npx wrangler pages deploy ${q}` }
  };
}
