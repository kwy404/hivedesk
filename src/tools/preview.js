// The live preview of the workspace, served from its own origin: a second small HTTP server on another
// 127.0.0.1 port. The page the crew built runs there at the root (/), so root relative links
// (href="/style.css"), module scripts, fetch of its own files and localStorage all work, while it can never
// use the engine's API: another origin, no token, and connect-src keeps fetch away from plain http hosts.
// A Vite or React project is shown from its build (dist/), a project in a subfolder from that folder.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createTailwindCache, usesTailwindPlay, pointAtLocalTailwind, LOCAL_TAILWIND_PATH } from './tailwind-local.js';

/** Content types of the preview. With nosniff a script or a style with the wrong type does not load. */
export const PREVIEW_TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.cjs': 'text/javascript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8', '.ts': 'text/javascript; charset=utf-8', '.tsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.xml': 'application/xml; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.mp4': 'video/mp4',
  '.pdf': 'application/pdf'
};

export function previewType(file) {
  return PREVIEW_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/**
 * The page may load anything (a CDN, images, fonts) and call https APIs, but fetch, XHR and WebSocket to
 * plain http hosts (the engine on another 127.0.0.1 port) are blocked; its own origin ('self') works.
 */
export const PREVIEW_CSP = "connect-src 'self' https: wss: data: blob:; base-uri 'self'; form-action 'self' https:; object-src 'none'";

const SKIP = new Set(['node_modules', '.git', '.hivedesk', '.venv', '__pycache__']);

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return ''; }
}

/** An index.html that the browser cannot run as it is: it loads JSX or TypeScript sources (a Vite project). */
const BUNDLER_CONFIGS = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts', 'webpack.config.js', 'rsbuild.config.ts', 'rsbuild.config.js'];

export function needsBuild(html) {
  return /<script[^>]+type=["']module["'][^>]*src=["'][^"']+\.(jsx|tsx|ts)["']/i.test(html)
    || /<script[^>]+src=["'][^"']+\.(jsx|tsx|ts)["'][^>]*type=["']module["']/i.test(html);
}

/**
 * Where the preview's root is: the workspace, a subfolder that holds the project, or the build output.
 * @param {string} root the workspace folder
 * @returns {{ dir: string, rel: string, needsBuild: boolean, project: string }} dir: absolute folder served at /;
 *   rel: that folder relative to the workspace ('' for the workspace); project: the project folder (relative).
 */
export function previewRoot(root) {
  const candidates = [''];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || SKIP.has(e.name) || e.name.startsWith('.')) continue;
      if (isFile(path.join(root, e.name, 'index.html')) || isFile(path.join(root, e.name, 'package.json'))) candidates.push(e.name);
    }
  } catch { /* an empty or missing workspace */ }
  const pick = (project) => {
    const base = path.join(root, project);
    const index = path.join(base, 'index.html');
    const built = ['dist', 'build', 'out'].map((d) => path.join(project, d)).find((d) => isFile(path.join(root, d, 'index.html')));
    // A bundler project (vite.config.*): its index.html is a source file even with plain .js modules (they import
    // CSS, which only the bundler turns into a stylesheet), so the built folder is what the preview shows.
    const bundled = BUNDLER_CONFIGS.some((f) => isFile(path.join(base, f)));
    if (isFile(index)) {
      if (!bundled && !needsBuild(readText(index))) return { rel: project, needsBuild: false, project };
      if (built) return { rel: built, needsBuild: false, project };
      return { rel: project, needsBuild: true, project };
    }
    if (built) return { rel: built, needsBuild: false, project };
    const pub = path.join(project, 'public');
    if (isFile(path.join(root, pub, 'index.html'))) return { rel: pub, needsBuild: false, project };
    return null;
  };
  // The workspace itself first; else the one subfolder that holds a page (two or more: the first by name).
  let found = pick('');
  if (!found) {
    for (const c of candidates.slice(1).sort()) { found = pick(c); if (found) break; }
  }
  if (!found) found = { rel: '', needsBuild: false, project: '' };
  const rel = found.rel.split(path.sep).join('/');
  return { dir: path.join(root, found.rel), rel, needsBuild: found.needsBuild, project: found.project.split(path.sep).join('/') };
}

function inside(base, abs) {
  const r = path.relative(base, abs);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/** The file for a URL path inside a folder, or null. Refuses escapes, links that leave the workspace and skipped folders. */
function fileIn(base, root, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const parts = path.posix.normalize('/' + decoded.replace(/\\/g, '/')).split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.git' || p === '.hivedesk')) return null;
  let abs = path.join(base, ...parts);
  if (!inside(base, abs)) return null;
  try {
    let st = fs.statSync(abs);
    if (st.isDirectory()) { abs = path.join(abs, 'index.html'); st = fs.statSync(abs); }
    if (!st.isFile()) return null;
    const real = fs.realpathSync(abs);
    if (!inside(fs.realpathSync(root), real)) return null;
    return abs;
  } catch { return null; }
}

/** The page shown when a Vite or React project has no build yet. */
function buildPage(project) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not built yet</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f6f4;color:#222}main{max-width:460px;padding:24px}code{background:#e9e9e6;padding:1px 5px;border-radius:4px}</style></head>
<body><main><h1>This project needs a build</h1><p>Its page loads source files (JSX or TypeScript) that a browser cannot run directly. The crew runs <code>npm install</code> and <code>npm run build</code>${project ? ` in <code>${project.replace(/[<>&"]/g, '')}</code>` : ''}; the preview then shows the result. A running dev server (<code>npm run dev</code>) is shown instead when there is one.</p></main></body></html>`;
}

/**
 * The preview server. `workspace()` returns the folder to serve (read on every request, so a project switch
 * is followed); `devServer()` returns the URL of a running dev server, or null.
 * A page that loads the Tailwind Play script gets the local copy instead once it is on this machine
 * (src/tools/tailwind-local.js), so its classes render offline too; the first such page starts the download.
 * @param {{ workspace: () => string, host?: string, devServer?: () => string | null, tailwind?: ReturnType<typeof createTailwindCache> | false }} opts
 */
export function createPreviewServer(opts) {
  const host = opts.host || '127.0.0.1';
  const tailwind = opts.tailwind === false ? null : (opts.tailwind || createTailwindCache());
  let port = 0;
  const allowed = (req) => {
    const h = String(req.headers.host || '');
    return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
  };
  const headers = (type, extra = {}) => ({
    'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': PREVIEW_CSP, 'cross-origin-resource-policy': 'same-origin', ...extra
  });
  const server = http.createServer((req, res) => {
    try {
      if (!allowed(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('bad Host header'); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' }); res.end('method not allowed'); return; }
      const url = new URL(req.url || '/', `http://${req.headers.host}`);
      const root = opts.workspace();
      // /__workspace/<path>: any file of the workspace as it is, whatever the preview root is.
      let abs = null;
      let info = null;
      let spa = false;
      if (url.pathname === LOCAL_TAILWIND_PATH) {
        const local = tailwind?.ready();
        if (local) {
          res.writeHead(200, headers('text/javascript; charset=utf-8', { 'content-length': fs.statSync(local).size, 'cache-control': 'max-age=86400' }));
          if (req.method === 'HEAD') { res.end(); return; }
          fs.createReadStream(local).on('error', () => res.destroy()).pipe(res);
          return;
        }
      }
      if (url.pathname.startsWith('/__workspace/')) abs = fileIn(root, root, url.pathname.slice('/__workspace/'.length));
      else {
        info = previewRoot(root);
        if (info.needsBuild && (url.pathname === '/' || url.pathname === '/index.html')) {
          const body = buildPage(info.project);
          res.writeHead(200, headers('text/html; charset=utf-8'));
          res.end(req.method === 'HEAD' ? undefined : body);
          return;
        }
        abs = fileIn(info.dir, root, url.pathname);
        // A Vite project's public/ folder is served at the root too, and a root relative link that names a
        // workspace file from a subfolder project still finds it.
        if (!abs && info.project) abs = fileIn(path.join(root, info.project, 'public'), root, url.pathname) || fileIn(path.join(root, info.project), root, url.pathname);
        if (!abs) abs = fileIn(root, root, url.pathname);
        // A single page app answers its own routes (/about) with index.html.
        if (!abs && !path.posix.extname(url.pathname)) { abs = fileIn(info.dir, root, '/index.html'); spa = !!abs; }
      }
      // A folder asked without its final slash (/blog) goes to /blog/, so the relative links of its
      // index.html (style.css, img/a.png) resolve inside the folder, as on any web server.
      if (abs && !spa && !url.pathname.endsWith('/') && path.basename(abs) === 'index.html' && path.posix.basename(url.pathname) !== 'index.html') {
        res.writeHead(301, headers('text/plain; charset=utf-8', { location: `${url.pathname}/${url.search}` }));
        res.end();
        return;
      }
      if (!abs) {
        const body = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body style="font-family:system-ui"><p>Nothing here yet. The crew has not written this file.</p></body></html>';
        res.writeHead(404, headers('text/html; charset=utf-8'));
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      const st = fs.statSync(abs);
      if (tailwind && /\.html?$/i.test(abs) && st.size < 4 * 1024 * 1024) {
        const html = fs.readFileSync(abs, 'utf8');
        if (usesTailwindPlay(html)) {
          // The local copy when it is here; else the page as written (the CDN) while the copy downloads.
          if (tailwind.ready()) {
            const body = Buffer.from(pointAtLocalTailwind(html), 'utf8');
            res.writeHead(200, headers(previewType(abs), { 'content-length': body.length }));
            res.end(req.method === 'HEAD' ? undefined : body);
            return;
          }
          tailwind.ensure().catch(() => {});
        }
      }
      res.writeHead(200, headers(previewType(abs), { 'content-length': st.size }));
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res);
    } catch (err) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message || err));
    }
  });
  return {
    http: server,
    get port() { return port; },
    /** The preview's origin (http://127.0.0.1:<port>), or null before listen. */
    origin() { return port ? `http://127.0.0.1:${port}` : null; },
    url() { return port ? `http://127.0.0.1:${port}/` : null; },
    /** What the desktop needs: the origin, the root folder, whether a build is missing, a running dev server. */
    info() {
      const r = previewRoot(opts.workspace());
      const hasPage = isFile(path.join(r.dir, 'index.html'));
      return { origin: this.origin(), url: this.url(), root: r.rel, project: r.project, needsBuild: r.needsBuild, hasPage, devServer: opts.devServer?.() || null };
    },
    listen(p = 0) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(p, host, () => {
          server.off('error', reject);
          port = server.address().port;
          resolve(port);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        if (!server.listening) return resolve();
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    }
  };
}
