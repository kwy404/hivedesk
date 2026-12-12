// Share the preview on the local network: the phone opens it from a QR code and reloads by itself while the
// agents write files; a friend on the same network opens the same link and joins the page with a named cursor
// (multiplayer). One small server on this computer, read only, behind a random key in the path; the files come
// from the project like the preview (src/tools/preview.js), private folders are never served.
//
//   /s/<key>/...             the page and its files; HTML gets /s/<key>/__hd/live.js at the end of <body>
//   /s/<key>/__hd/live.js    reload, cursors, the name of a guest and, on this computer only, in place editing
//   /s/<key>/__hd/events     server sent events: reload { at }, cursor { id, name, color, x, y, page }, left { id }
//   POST /s/<key>/__hd/cursor { id, name, x, y, page }
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { safeParts } from '../canvas/frame-server.js';
import { previewRoot, previewType } from '../tools/preview.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIVE_FILE = path.resolve(HERE, '..', '..', 'ui', 'devchat', 'live.js');
const COLORS = ['#2563EB', '#DB2777', '#059669', '#D97706', '#7C3AED', '#0891B2', '#DC2626', '#4D7C0F'];

/** IPv4 addresses of this computer on its local networks, private ranges first. */
export function lanAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const list of Object.values(ifaces || {})) {
    for (const a of list || []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (v4 && !a.internal && !/^169\.254\./.test(a.address)) out.push(a.address);
    }
  }
  const rank = (ip) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Adds the live script at the end of <body> (after every element, so element paths stay the same). */
export function injectLive(html, key) {
  const tag = `<script src="/s/${key}/__hd/live.js" data-hd-live="1"></script>`;
  const s = String(html);
  if (s.includes('data-hd-live')) return s;
  const i = s.search(/<\/body\s*>/i);
  return i >= 0 ? s.slice(0, i) + tag + s.slice(i) : s + tag;
}

/**
 * @param {{ root: () => string, host?: string }} o root: the project folder (the preview root inside it is used)
 */
export function createShareServer(o) {
  const key = crypto.randomBytes(12).toString('hex');
  const clients = new Set();
  const cursors = new Map();
  const listeners = new Set();
  let server = null;
  let port = 0;
  let views = 0;

  const send = (res, ev, data) => { try { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* gone */ } };
  const broadcast = (ev, data, except) => { for (const c of clients) if (c !== except) send(c, ev, data); };
  const emit = (ev, data) => { for (const fn of listeners) { try { fn(ev, data); } catch { /* listener */ } } };

  function cursor(d, from = 'guest') {
    const id = String(d.id || '').slice(0, 40) || crypto.randomBytes(4).toString('hex');
    const prev = cursors.get(id);
    const c = {
      id, name: String(d.name || prev?.name || 'Guest').replace(/[<>]/g, '').slice(0, 32), from,
      color: prev?.color || COLORS[cursors.size % COLORS.length],
      x: Math.max(0, Math.min(1, Number(d.x) || 0)), y: Math.max(0, Number(d.y) || 0), page: String(d.page || '/').slice(0, 200), at: Date.now()
    };
    cursors.set(id, c);
    broadcast('cursor', c);
    emit('cursor', c);
    return c;
  }

  function serveFile(req, res, parts) {
    const base = previewRoot(o.root()).dir;
    let abs = path.join(base, ...parts);
    try {
      let st = fs.statSync(abs);
      if (st.isDirectory()) { abs = path.join(abs, 'index.html'); st = fs.statSync(abs); }
      const real = fs.realpathSync(abs);
      const rel = path.relative(fs.realpathSync(o.root()), real);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !st.isFile()) throw new Error('outside');
    } catch { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const type = previewType(abs);
    const head = { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    if (/text\/html/.test(type)) {
      views++;
      res.writeHead(200, head);
      res.end(injectLive(fs.readFileSync(abs, 'utf8'), key));
      return;
    }
    res.writeHead(200, head);
    fs.createReadStream(abs).pipe(res);
  }

  function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const prefix = `/s/${key}/`;
    if (!url.pathname.startsWith(prefix) && url.pathname !== `/s/${key}`) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const rest = url.pathname.slice(prefix.length);
    if (rest === '__hd/live.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(LIVE_FILE, 'utf8').replace('__HD_KEY__', key));
      return;
    }
    if (rest === '__hd/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': hello\n\n');
      clients.add(res);
      for (const c of cursors.values()) send(res, 'cursor', c);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 20000);
      ping.unref?.();
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (rest === '__hd/cursor' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let d = {};
        try { d = JSON.parse(body || '{}'); } catch { /* empty */ }
        if (d.left) { cursors.delete(String(d.id)); broadcast('left', { id: String(d.id) }); emit('left', { id: String(d.id) }); } else cursor(d);
        res.writeHead(204); res.end();
      });
      return;
    }
    const parts = safeParts(rest);
    if (!parts) { res.writeHead(404); res.end(); return; }
    serveFile(req, res, parts);
  }

  return {
    key,
    async listen(p = 0) {
      if (server) return port;
      server = http.createServer(handle);
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, o.host || '0.0.0.0', resolve); });
      port = server.address().port;
      return port;
    },
    get port() { return port; },
    /** The links: on this computer and on each local network address. */
    urls(page = '') {
      const p = String(page || '').replace(/^\/+/, '');
      const local = `http://127.0.0.1:${port}/s/${key}/${p}`;
      return { local, lan: lanAddresses().map((ip) => `http://${ip}:${port}/s/${key}/${p}`) };
    },
    reload(at = Date.now()) { broadcast('reload', { at }); },
    cursor,
    cursors: () => [...cursors.values()],
    stats: () => ({ viewers: clients.size, views, cursors: cursors.size }),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async close() {
      for (const c of clients) { try { c.end(); } catch { /* gone */ } }
      clients.clear();
      if (server) { await new Promise((r) => server.close(() => r())); server.closeAllConnections?.(); }
      server = null;
    }
  };
}
