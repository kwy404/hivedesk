// Share the preview on the local network: the phone opens it from a QR code and reloads by itself while the
// agents write files; a friend on the same network opens the same link and joins the page with a named cursor
// (multiplayer). One small server on this computer, read only, behind a random key in the path; the files come
// from the project like the preview (src/tools/preview.js), private folders are never served.
//
//   /s/<key>/...             the page and its files; HTML gets /s/<key>/__hd/live.js at the end of <body>
//   /s/<key>/__hd/live.js    reload, cursors, the name of a guest and, on this computer only, in place editing
//   /s/<key>/__hd/events     server sent events: reload { at }, cursor { id, name, color, x, y, page }, left { id }
//   POST /s/<key>/__hd/cursor { id, name, x, y, page }
//
// End to end encryption: everyone who is not this computer (the phone, a friend) gets the page sealed with
// AES-256-GCM. The secret key is made here for each share and travels only in the link's fragment (#k=...),
// which a browser never sends in a request, so the network and anything between only see ciphertext. A guest
// first receives a small page with no content of the project; its script (gcm.js + live.js) reads the key from
// the fragment, asks for each file by a sealed path and opens the sealed answer, and seals its own cursor.
//   GET  /s/<key>/__hd/f?q=<sealed path>   sealed [2 byte type length][type][bytes] of one file
//   SSE  event m, data <sealed { t, d }>   reload, cursor and left for guests
//   POST /s/<key>/__hd/cursor <sealed { id, name, x, y, page }> (plain JSON is taken only from this computer)
// Sealed = base64url(12 byte IV + ciphertext + 16 byte tag); the extra data names what it is (hd1:frame,
// hd1:path, hd1:file:<path>) so a sealed piece cannot be passed off as another.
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
const GCM_FILE = path.resolve(HERE, '..', '..', 'ui', 'devchat', 'gcm.js');
const MAX_FILE = 64 * 1024 * 1024;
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

/** True for a request from this computer itself (the HiveDesk window's own preview). */
export function isLoopback(req) {
  const a = String(req?.socket?.remoteAddress || '');
  return a === '::1' || /^(::ffff:)?127\./.test(a);
}

/** Seals bytes with AES-256-GCM: IV + ciphertext + tag. */
export function seal(key, data, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]);
}

/** Opens sealed bytes, or null when the key or the extra data do not match. */
export function unseal(key, buf, aad) {
  if (!buf || buf.length < 28) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]);
  } catch { return null; }
}

const DEFAULT_LABELS = { opening: 'Opening the encrypted page...', noKey: 'This link is missing its secret key. Scan the QR code again or open the whole link.', badKey: 'This page could not be opened: the key does not match. Ask for a new link.', e2e: 'End-to-end encrypted', name: 'Your name' };

/** The page a guest gets first: nothing of the project, only the script that opens the sealed page. */
export function guestPage(key, labels = {}) {
  const L = { ...DEFAULT_LABELS, ...labels };
  const json = JSON.stringify(L).replace(/</g, '\\u003c');
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${esc(L.e2e)}</title></head>`
    + `<body style="font:15px system-ui,sans-serif;color:#374151;margin:0;padding:24px"><p id="hd-boot">${esc(L.opening)}</p>`
    + `<script>window.__hdSealed=1;window.__hdLabels=${json};</script><script src="/s/${key}/__hd/live.js" data-hd-live="1"></script></body></html>`;
}

/**
 * @param {{ root: () => string, host?: string }} o root: the project folder (the preview root inside it is used)
 */
export function createShareServer(o) {
  const key = crypto.randomBytes(12).toString('hex');
  const secret = crypto.randomBytes(32);
  const secretText = secret.toString('base64url');
  let labels = {};
  const clients = new Map();
  const cursors = new Map();
  const listeners = new Set();
  let server = null;
  let port = 0;
  let views = 0;

  const send = (res, ev, data) => { try { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* gone */ } };
  const sealedFrame = (ev, data) => seal(secret, Buffer.from(JSON.stringify({ t: ev, d: data })), 'hd1:frame').toString('base64url');
  const sendTo = (res, sealed, ev, data) => { if (!sealed) send(res, ev, data); else { try { res.write(`event: m\ndata: ${sealedFrame(ev, data)}\n\n`); } catch { /* gone */ } } };
  const broadcast = (ev, data) => { for (const [res, sealed] of clients) sendTo(res, sealed, ev, data); };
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

  /** The file of the project behind a path, or null (outside, private or missing). */
  function fileOf(parts) {
    const base = previewRoot(o.root()).dir;
    let abs = path.join(base, ...parts);
    try {
      let st = fs.statSync(abs);
      if (st.isDirectory()) { abs = path.join(abs, 'index.html'); st = fs.statSync(abs); }
      const real = fs.realpathSync(abs);
      const rel = path.relative(fs.realpathSync(o.root()), real);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !st.isFile()) return null;
      return { abs, size: st.size };
    } catch { return null; }
  }

  /** One file sealed for a guest: the path comes sealed too, so file names do not show on the network. */
  function serveSealed(url, res) {
    const p = unseal(secret, Buffer.from(String(url.searchParams.get('q') || ''), 'base64url'), 'hd1:path');
    const name = p ? p.toString('utf8') : null;
    const parts = name !== null ? safeParts(name) : null;
    const f = parts ? fileOf(parts) : null;
    if (!p) { res.writeHead(403, { 'content-type': 'text/plain' }); res.end('forbidden'); return; }
    if (!f || f.size > MAX_FILE) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const type = previewType(f.abs);
    if (/text\/html/.test(type)) views++;
    const head = Buffer.from(type);
    const plain = Buffer.concat([Buffer.from([head.length >> 8, head.length & 0xff]), head, fs.readFileSync(f.abs)]);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    res.end(seal(secret, plain, `hd1:file:${name}`));
  }

  function serveFile(req, res, parts) {
    const f = fileOf(parts);
    if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const abs = f.abs;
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
    const local = isLoopback(req);
    if (rest === '__hd/live.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`${fs.readFileSync(GCM_FILE, 'utf8')}\n${fs.readFileSync(LIVE_FILE, 'utf8').replace('__HD_KEY__', key)}`);
      return;
    }
    if (rest === '__hd/f') { serveSealed(url, res); return; }
    if (rest === '__hd/events') {
      const sealed = !local || url.searchParams.get('sealed') === '1';
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': hello\n\n');
      clients.set(res, sealed);
      for (const c of cursors.values()) sendTo(res, sealed, 'cursor', c);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 20000);
      ping.unref?.();
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (rest === '__hd/cursor' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let d = null;
        const open = unseal(secret, Buffer.from(body.trim(), 'base64url'), 'hd1:frame');
        try { d = open ? JSON.parse(open.toString('utf8')) : local ? JSON.parse(body || '{}') : null; } catch { d = null; }
        if (!d || typeof d !== 'object') { res.writeHead(403); res.end(); return; }
        if (d.left) { cursors.delete(String(d.id)); broadcast('left', { id: String(d.id) }); emit('left', { id: String(d.id) }); } else cursor(d);
        res.writeHead(204); res.end();
      });
      return;
    }
    const parts = safeParts(rest);
    if (!parts) { res.writeHead(404); res.end(); return; }
    // anyone but this computer gets the sealed page; the project's files are never sent to them in the clear
    if (!local || url.searchParams.get('sealed') === '1') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      res.end(guestPage(key, labels));
      return;
    }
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
    /** The links: on this computer (plain, for the window's own preview) and on each local network address
     * (sealed: the key rides in the fragment, which browsers never send). */
    urls(page = '') {
      const p = String(page || '').replace(/^\/+/, '');
      const local = `http://127.0.0.1:${port}/s/${key}/${p}`;
      return { local, lan: lanAddresses().map((ip) => `http://${ip}:${port}/s/${key}/${p}#k=${secretText}`), sealed: true };
    },
    /** The secret part of the guest links (#k=...); this computer keeps it in memory only. */
    fragment: () => `#k=${secretText}`,
    /** The words of the guest page in the host's language. */
    setLabels(l) { if (l && typeof l === 'object') labels = Object.fromEntries(Object.entries(l).filter(([k, v]) => k in DEFAULT_LABELS && typeof v === 'string').map(([k, v]) => [k, v.slice(0, 300)])); },
    reload(at = Date.now()) { broadcast('reload', { at }); },
    cursor,
    cursors: () => [...cursors.values()],
    stats: () => ({ viewers: clients.size, views, cursors: cursors.size }),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async close() {
      for (const c of clients.keys()) { try { c.end(); } catch { /* gone */ } }
      clients.clear();
      if (server) { await new Promise((r) => server.close(() => r())); server.closeAllConnections?.(); }
      server = null;
    }
  };
}
