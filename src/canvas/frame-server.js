// The canvas frame: the page the crew is building, served from its own 127.0.0.1 origin (like the
// preview in src/tools/preview.js, so the page can never reach the engine's API) with the canvas
// bridge (ui/canvas/bridge.js) added to every HTML page. The bridge reports the layers and their
// boxes to the canvas window and hot reloads after each write.
//
//   /...                     the live workspace, with the same root as the preview (a subfolder project, dist/)
//   /__workspace/<path>      any workspace file as it is now
//   /__v/<seq>/<path>        a workspace file as it was right after event <seq> (timeline replay), from the
//                            versions the model kept; files the crew never touched come from the disk
//   /__canvas/bridge.js      the bridge
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { previewRoot, previewType, PREVIEW_CSP } from '../tools/preview.js';

const BRIDGE_TAG = '<script src="/__canvas/bridge.js"></script>';

function inside(base, abs) {
  const r = path.relative(base, abs);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/** Workspace relative parts of a URL path, or null when it tries to leave or names a private folder. */
export function safeParts(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const parts = path.posix.normalize('/' + decoded.replace(/\\/g, '/')).split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.git' || p === '.hivedesk' || p === 'node_modules')) return null;
  return parts;
}

function diskFile(base, root, parts) {
  let abs = path.join(base, ...parts);
  if (!inside(base, abs)) return null;
  try {
    let st = fs.statSync(abs);
    if (st.isDirectory()) { abs = path.join(abs, 'index.html'); st = fs.statSync(abs); }
    if (!st.isFile()) return null;
    if (!inside(fs.realpathSync(root), fs.realpathSync(abs))) return null;
    return abs;
  } catch { return null; }
}

/** Adds the bridge to an HTML page: right after <head>, else before the first tag. */
export function injectBridge(html) {
  const s = String(html);
  if (s.includes(BRIDGE_TAG)) return s;
  const head = s.match(/<head\b[^>]*>/i);
  if (head) return s.slice(0, head.index + head[0].length) + BRIDGE_TAG + s.slice(head.index + head[0].length);
  const html_ = s.match(/<html\b[^>]*>/i);
  if (html_) return s.slice(0, html_.index + html_[0].length) + BRIDGE_TAG + s.slice(html_.index + html_[0].length);
  const doctype = s.match(/^\s*<!doctype[^>]*>/i);
  if (doctype) return doctype[0] + BRIDGE_TAG + s.slice(doctype[0].length);
  return BRIDGE_TAG + s;
}

/**
 * Root relative links (href="/style.css", url(/img.png)) of a replayed version point into that version.
 * @param {string} text
 * @param {string} prefix like /__v/42/site/
 * @param {'html' | 'css'} kind
 */
export function rebase(text, prefix, kind) {
  const s = String(text);
  const fix = (u) => (u.startsWith('//') || u.startsWith('/__canvas/') ? u : prefix + u.slice(1));
  const css = (t) => t.replace(/url\(\s*(['"]?)(\/[^'")]*)\1\s*\)/g, (_m, q, u) => `url(${q}${fix(u)}${q})`);
  if (kind === 'css') return css(s);
  return css(s.replace(/\b(href|src|action|poster)=(["'])(\/[^"']*)\2/gi, (_m, a, q, u) => `${a}=${q}${fix(u)}${q}`));
}

/**
 * @param {{ workspace: () => string, model: { fileAt(path: string, seq: number): string | null | undefined }, bridgeFile: string, host?: string }} opts
 */
export function createFrameServer(opts) {
  const host = opts.host || '127.0.0.1';
  let port = 0;
  const allowed = (req) => {
    const h = String(req.headers.host || '');
    return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
  };
  const headers = (type, extra = {}) => ({
    'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': PREVIEW_CSP, 'cross-origin-resource-policy': 'same-origin', ...extra
  });
  const send = (req, res, status, type, body) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(status, headers(type, { 'content-length': buf.length }));
    res.end(req.method === 'HEAD' ? undefined : buf);
  };
  const notFound = (req, res) => send(req, res, 404, 'text/html; charset=utf-8', '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body style="font-family:system-ui;color:#666"><p>Not written yet.</p></body></html>');

  /** Streams a file from the disk; HTML and CSS are read whole so the bridge and the links can be fixed. */
  function serveDisk(req, res, abs, prefix) {
    const type = previewType(abs);
    if (/^text\/(html|css)/.test(type)) return serveBody(req, res, abs, fs.readFileSync(abs), prefix);
    const st = fs.statSync(abs);
    res.writeHead(200, headers(type, { 'content-length': st.size }));
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res);
  }

  /** Serves a file body, adding the bridge to HTML and rebasing links of a replayed version. */
  function serveBody(req, res, file, body, prefix) {
    const type = previewType(file);
    if (/^text\/html/.test(type)) {
      let html = typeof body === 'string' ? body : body.toString('utf8');
      if (prefix) html = rebase(html, prefix, 'html');
      return send(req, res, 200, type, injectBridge(html));
    }
    if (prefix && /^text\/css/.test(type)) return send(req, res, 200, type, rebase(typeof body === 'string' ? body : body.toString('utf8'), prefix, 'css'));
    return send(req, res, 200, type, body);
  }

  const server = http.createServer((req, res) => {
    try {
      if (!allowed(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('bad Host header'); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' }); res.end('method not allowed'); return; }
      const url = new URL(req.url || '/', `http://${req.headers.host}`);
      const root = opts.workspace();
      if (url.pathname === '/__canvas/bridge.js') {
        return send(req, res, 200, 'text/javascript; charset=utf-8', fs.readFileSync(opts.bridgeFile));
      }
      const ver = url.pathname.match(/^\/__v\/(\d+)\/(.*)$/);
      if (ver) {
        const seq = Number(ver[1]);
        const parts = safeParts(ver[2]);
        if (!parts) return notFound(req, res);
        const info = previewRoot(root);
        const prefix = `/__v/${seq}/${info.rel ? info.rel + '/' : ''}`;
        let rel = parts.join('/');
        let content = rel ? opts.model.fileAt(rel, seq) : undefined;
        if (content === undefined && (!rel || !path.posix.extname(rel))) {
          const idx = rel ? `${rel}/index.html` : 'index.html';
          const c = opts.model.fileAt(idx, seq);
          if (c !== undefined) { rel = idx; content = c; }
        }
        if (content === null) return notFound(req, res);
        if (typeof content === 'string') return serveBody(req, res, rel, content, prefix);
        const abs = diskFile(root, root, parts);
        if (!abs) return notFound(req, res);
        return serveDisk(req, res, abs, prefix);
      }
      let abs = null;
      if (url.pathname.startsWith('/__workspace/')) {
        const parts = safeParts(url.pathname.slice('/__workspace/'.length));
        abs = parts ? diskFile(root, root, parts) : null;
      } else {
        const parts = safeParts(url.pathname);
        if (parts) {
          const info = previewRoot(root);
          abs = diskFile(info.dir, root, parts);
          if (!abs && info.project) abs = diskFile(path.join(root, info.project, 'public'), root, parts) || diskFile(path.join(root, info.project), root, parts);
          if (!abs) abs = diskFile(root, root, parts);
          if (!abs && !path.posix.extname(url.pathname)) abs = diskFile(info.dir, root, ['index.html']);
        }
      }
      if (!abs) return notFound(req, res);
      return serveDisk(req, res, abs, null);
    } catch (err) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message || err));
    }
  });

  return {
    http: server,
    get port() { return port; },
    origin() { return port ? `http://127.0.0.1:${port}` : null; },
    /** The folder served at / (relative to the workspace), so the window can map a workspace path to a URL. */
    rootRel() { return previewRoot(opts.workspace()).rel; },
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
