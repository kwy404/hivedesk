// HTTP and WebSocket server: 127.0.0.1 only, a per run token on every request, static UI, REST and commands.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { acceptUpgrade, rejectUpgrade } from './ws.js';
import { createRelayBrain } from './brain/relay.js';
import { registerModelCommands } from './brain/catalog/commands.js';
import { registerPoolCommands } from './brain/pool/index.js';
import { PROTOCOL } from './replay/reduce.js';
import { marks } from './replay/index.js';
import { createRouter, CommandError } from './core/router.js';
import { USER } from './core/origin.js';
import { guestOf, checkGuest } from './collab/policy.js';
import { createPreviewServer, previewType } from './tools/preview.js';
import { VERSION } from './version.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = path.resolve(HERE, '..');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.webm': 'video/webm', '.mp4': 'video/mp4', '.map': 'application/json', '.webmanifest': 'application/manifest+json'
};

const PWA_FILES = new Set(['/manifest.webmanifest', '/sw.js', '/offline.html', '/pwa.js', '/icon-192.png', '/icon-512.png', '/favicon.svg']);
// Body types a cookie only POST may carry: none of them can be sent by a plain cross site form or a no-cors fetch.
const WRITE_TYPES = new Set(['application/json', 'application/octet-stream', 'audio/wav']);

export { CommandError };

function safeJoin(root, rel) {
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const abs = path.resolve(root, '.' + path.posix.normalize('/' + decoded.replace(/\\/g, '/')));
  const r = path.relative(root, abs);
  if (r.startsWith('..') || path.isAbsolute(r)) return null;
  return abs;
}

function tokenEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/**
 * @param {{
 *   bus: import('./bus.js').EventBus, hive: import('./crew/engine.js').Hive, scheduler: import('./crew/scheduler.js').Scheduler,
 *   approvals: import('./tools/approvals.js').Approvals, playbooks: import('./playbooks/index.js').PlaybookStore,
 *   toolbox: import('./tools/index.js').ToolBox, brains?: import('./brain/manager.js').BrainManager,
 *   doctor?: () => Promise<any>, token?: string, port?: number, host?: string, uiDir?: string, assetsDir?: string,
 *   demo?: boolean, lend?: boolean, version?: string, dir?: string
 * }} opts
 */
export function createServer(opts) {
  const { bus, hive, scheduler, approvals, playbooks, toolbox } = opts;
  const token = opts.token || crypto.randomBytes(16).toString('hex');
  const host = opts.host || '127.0.0.1';
  const uiDir = opts.uiDir || path.join(PACKAGE_ROOT, 'ui');
  const assetsDir = opts.assetsDir || path.join(PACKAGE_ROOT, 'assets');
  const i18nDir = opts.i18nDir || path.join(PACKAGE_ROOT, 'i18n');
  const version = opts.version || VERSION;
  const clients = new Set();
  const routes = [];
  // Every command goes through the router (src/core/router.js): it checks who asks before the handler runs.
  const router = opts.router || createRouter();
  // Fields a plug-in adds to hello (the engine's peerId once src/p2p/ has an identity).
  let helloExtra = () => ({});
  let port = 0;
  let clientSeq = 0;

  // The live preview on its own origin (src/tools/preview.js): another 127.0.0.1 port, started next to this one.
  const preview = opts.previewServer === false ? null : createPreviewServer({ workspace: () => toolbox.ws.root, host, devServer: () => toolbox.processes?.server?.()?.url || null });
  const meta = () => ({ protocol: PROTOCOL, version, demo: !!opts.demo, lend: !!opts.lend, ...(opts.city ? { city: 1 } : {}), ...(preview?.port ? { previewOrigin: preview.origin() } : {}) });

  function allowedHost(req) {
    const h = String(req.headers.host || '');
    return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
  }

  const cookieName = () => `hivedesk_token_${port}`;

  function authed(req, url) {
    const q = url.searchParams.get('t');
    if (q && tokenEquals(q, token)) return 'query';
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ') && tokenEquals(auth.slice(7), token)) return 'header';
    // One cookie per engine port: two engines on this PC (two projects, or a lender and a borrower) share the
    // 127.0.0.1 cookie jar, and one name would make each window lose the other's. The 0.x name is still read.
    const c = readCookie(req, cookieName()) || readCookie(req, 'hivedesk_token');
    if (c && tokenEquals(c, token)) return 'cookie';
    return null;
  }

  /** A cookie only write: the exact engine Origin (same host and port) and a non form content type. */
  function sameOriginWrite(req) {
    const origin = String(req.headers.origin || '');
    if (!origin || origin !== `http://${String(req.headers.host || '')}`) return false;
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    return WRITE_TYPES.has(type);
  }

  function send(res, status, body, headers = {}) {
    const isBuf = Buffer.isBuffer(body);
    const text = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, {
      'content-type': isBuf || typeof body === 'string' ? headers['content-type'] || 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...headers
    });
    res.end(text);
  }

  function sendError(res, status, code, message) {
    send(res, status, { error: { code, message } });
  }

  function serveFile(res, abs, extraHeaders = {}) {
    let st;
    try { st = fs.statSync(abs); } catch { return false; }
    if (st.isDirectory()) {
      abs = path.join(abs, 'index.html');
      try { st = fs.statSync(abs); } catch { return false; }
    }
    if (!st.isFile()) return false;
    const type = TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...extraHeaders });
    fs.createReadStream(abs).pipe(res);
    return true;
  }

  function fallbackPage() {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>hivedesk</title>
<style>body{background:#141210;color:#F2E9DA;font:16px system-ui,sans-serif;margin:0;padding:40px 16px}main{max-width:640px;margin:0 auto}code{color:#FFB531}</style></head>
<body><main><h1>hivedesk engine is running</h1><p>The desktop UI files were not found in <code>ui/</code>. The engine API is up: <code>/api/state</code>, <code>/ws</code>.</p></main></body></html>`;
  }

  async function readBody(req, limit = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { reject(new CommandError('bad_request', 'body too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  // ---- commands ----
  /** @param {string} type @param {Function} handler @param {import('./core/router.js').CommandSpec} [spec] */
  function command(type, handler, spec) {
    router.register(type, handler, spec);
  }

  /**
   * Runs a command. Local token holders (the WebSocket and REST paths) are the user; src/p2p/ passes a verified peer origin.
   * @param {{ kind: string, peerId?: string }} [origin]
   */
  async function runCommand(type, data, client, origin = USER, extra = {}) {
    // A 0.2 Code together guest command (forwarded by the host's browser with `as`) is checked against its
    // role here, whatever the browser decided (src/collab/policy.js, 0.2.1). Peers come with a verified origin.
    if ((origin?.kind || 'user') === 'user' && data && typeof data === 'object') checkGuest(guestOf(data), type, (code, message) => new CommandError(code, message));
    return router.dispatch(type, data, { origin, client, ...extra });
  }

  const need = (cond, msg) => { if (!cond) throw new CommandError('bad_request', msg); };

  command('ping', () => ({ pong: true, ts: new Date().toISOString() }));
  command('job.create', (d) => {
    need(typeof d.request === 'string' && d.request.trim(), 'request is required');
    const guest = guestOf(d);
    // A guest's job runs with approval on, and every write or run in it waits for the host.
    const approval = guest ? true : typeof d.approval === 'boolean' ? d.approval : undefined;
    const { jobId } = hive.createJob({ request: d.request, approval, refine: typeof d.refine === 'boolean' ? d.refine : undefined, playbookId: d.playbookId, lang: guest ? undefined : typeof d.lang === 'string' ? d.lang : undefined });
    if (guest) toolbox.markOrigin?.(jobId, { kind: 'guest', id: guest.id, label: guest.name });
    return { jobId };
  });
  command('job.cancel', (d) => { hive.cancelJob(d.jobId); return {}; });
  // jobs: the host's desktop may start jobs from the chat. A Code together guest's chat.send is rebuilt
  // by ui/lend/collab/roles.js with only channel and text, so a viewer's message can never start one.
  // owner: only the person at this computer (no guest `as`, no peer origin) steers running jobs with chat.
  command('chat.send', (d, client, ctx) => ({ id: hive.userChat(d.channel, d.text, { lang: typeof d.lang === 'string' ? d.lang : undefined, jobs: d.jobs === true && !d.as, owner: !d.as && (ctx?.origin?.kind || 'user') === 'user' }) }));
  command('chat.choose', (d) => {
    need(typeof d.messageId === 'string', 'messageId is required');
    return hive.chooseChat(d.messageId, d.choice, { lang: typeof d.lang === 'string' ? d.lang : undefined });
  });
  command('approval.resolve', (d) => {
    need(typeof d.approvalId === 'string', 'approvalId is required');
    const guest = guestOf(d);
    // Actions that come from a guest or a friend's model are answered by the host only.
    const ap = approvals.get?.(d.approvalId);
    if (guest && (ap?.strict || ap?.origin || ap?.remoteOrigin)) throw new CommandError('forbidden', 'only the host can answer this approval');
    if (!approvals.resolve(d.approvalId, !!d.approved, d.note, guest ? 'guest' : 'user')) throw new CommandError('not_found', 'no pending approval with that id');
    return {};
  });
  command('crew.hire', (d) => ({ worker: hive.hire(d) }));
  command('crew.update', (d) => ({ worker: hive.updateWorker(d.workerId, d) }));
  command('crew.fire', (d) => { hive.fire(d.workerId); return {}; });
  command('task.retry', (d) => hive.retryTask(d.taskId));
  command('turn.recent', () => ({ turns: [...scheduler.prompts.values()].map(({ messages, response, ...rest }) => ({ ...rest, chars: messages.reduce((n, m) => n + m.content.length, 0) })).reverse() }));
  command('turn.prompt', (d) => {
    const rec = scheduler.prompts.get(String(d.turnId));
    if (!rec) throw new CommandError('not_found', 'that turn is no longer kept (the last 40 are)');
    return rec;
  });
  const mem = () => { if (!opts.memory) throw new CommandError('conflict', 'memory is not available'); return opts.memory; };
  command('memory.list', (d) => {
    const m = mem();
    const q = typeof d.q === 'string' ? d.q.trim() : '';
    const entries = q ? m.search(q, { limit: 50, min: 0 }).map((r) => ({ ...r.entry, score: r.score })) : m.all();
    return { entries, enabled: bus.state.settings.memory !== false };
  });
  const memEvent = () => bus.emit('memory.changed', { count: mem().all().length });
  command('memory.add', (d) => { const entry = mem().add(d); memEvent(); return { entry }; });
  command('memory.update', (d) => { const entry = mem().update(String(d.id), d); memEvent(); return { entry }; });
  command('memory.delete', (d) => { if (!mem().remove(String(d.id))) throw new CommandError('not_found', 'no memory with that id'); memEvent(); return {}; });
  command('memory.forget', (d) => { const gone = mem().forget(String(d.text || '')); if (!gone) throw new CommandError('not_found', 'nothing in memory matches that'); memEvent(); return { forgotten: gone }; });
  command('session.list', () => ({ sessions: mem().listSessions() }));
  command('session.get', (d) => {
    const records = mem().readSession(String(d.id));
    if (!records) throw new CommandError('not_found', 'no such session');
    return { id: String(d.id), records };
  });
  command('session.continue', (d) => ({ jobId: hive.continueSession(String(d.id), d.request).jobId }));
  command('brief.approve', (d) => hive.approveBrief(d.jobId, { use: d.use, text: d.text, answers: d.answers }));
  command('playbook.save', (d) => hive.savePlaybook(d.jobId));
  command('task.reassign', (d) => hive.reassignTask(d.taskId, d.workerId));
  command('task.cancel', (d) => hive.cancelTask(d.taskId));
  command('settings.set', (d) => {
    const settings = hive.setSettings(d);
    let problems = [];
    if (d.workerBrains && opts.brains) problems = opts.brains.applyWorkerBrains(settings.workerBrains).problems;
    return problems.length ? { settings, problems } : { settings };
  });
  const needBrains = () => { if (!opts.brains) throw new CommandError('conflict', 'providers are not available in this mode'); return opts.brains; };
  command('provider.list', () => ({ providers: needBrains().providers() }));
  command('provider.setKey', (d) => ({ provider: needBrains().setProvider(String(d.provider), { key: d.key, model: d.model, baseUrl: d.baseUrl }) }));
  command('provider.removeKey', (d) => ({ removed: needBrains().removeProvider(String(d.provider)) }));
  command('provider.test', async (d) => needBrains().testProvider(String(d.provider), d.model));
  command('provider.models', async (d) => {
    try { return { models: await needBrains().providerModels(String(d.provider)) }; } catch (err) { throw new CommandError('unauthorized', err.message); }
  });
  command('brain.probe', async () => {
    if (!opts.brains) return { hardware: null, options: [], recommended: null };
    return opts.brains.probe();
  });
  command('brain.select', (d) => {
    if (!opts.brains) throw new CommandError('conflict', 'the brain cannot be changed in this mode');
    return { status: opts.brains.select(d) };
  });
  command('brain.download', (d) => {
    if (!opts.brains) throw new CommandError('conflict', 'downloads are off in this mode');
    opts.brains.download(d.model);
    return {};
  });
  // models.*: the catalog, the analysis, consent before any download, switch and delete (src/brain/catalog/commands.js).
  registerModelCommands(command, () => opts.brains || null, CommandError, bus);
  // pool.*: pooled giant models over llama.cpp RPC, experimental and off by default (src/brain/pool/).
  const pool = opts.brains ? registerPoolCommands(command, { bus, scheduler, CommandError, home: opts.brains.home, brains: opts.brains, log: opts.brains.log }) : null;
  command('brain.attach', (d, client) => {
    if (!client) throw new CommandError('bad_request', 'brain.attach needs a WebSocket');
    const id = `b_remote_${++clientSeq}`;
    const brain = createRelayBrain({
      id,
      label: String(d.label || 'Friend').slice(0, 60),
      model: typeof d.model === 'string' ? d.model.slice(0, 120) : undefined,
      send: (frame) => { if (!client.conn.sendJson(frame)) throw new Error('the remote brain disconnected'); }
    });
    // Who lends it: a Code together guest (its building may use it), or a friend outside the city.
    const lender = typeof d.guest === 'string' ? d.guest.trim().slice(0, 24) : '';
    brain.owner = lender ? `peer:${lender}` : null;
    client.brains.set(id, brain);
    scheduler.addBrain(brain);
    return { brainId: id };
  });
  command('brain.respond', (d, client) => {
    for (const b of client?.brains.values() || []) if (b.respond(d.requestId, !!d.ok, d.result, d.error)) return {};
    throw new CommandError('not_found', 'no pending request with that id');
  });
  command('brain.token', (d, client) => {
    for (const b of client?.brains.values() || []) b.token(d.requestId, d.text);
    return undefined;
  });
  command('brain.detach', (d, client) => {
    if (!client?.brains.has(d.brainId)) throw new CommandError('not_found', 'no such brain on this connection');
    client.brains.delete(d.brainId);
    scheduler.removeBrain(d.brainId, 'detached');
    return {};
  });
  command('brain.chat', async (d, client) => {
    if (!opts.lend) throw new CommandError('not_lending', 'start hivedesk with --lend to serve model requests');
    need(Array.isArray(d.messages) && d.messages.length, 'messages are required');
    const messages = d.messages.filter((m) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string').map((m) => ({ role: m.role, content: m.content.slice(0, 200_000) }));
    const o = d.options || {};
    const options = {};
    if (o.schema && typeof o.schema === 'object') options.schema = o.schema;
    if (Number.isFinite(o.maxTokens)) options.maxTokens = Math.min(Math.max(1, o.maxTokens), 8192);
    if (Number.isFinite(o.temperature)) options.temperature = Math.min(Math.max(0, o.temperature), 2);
    const requestId = typeof d.requestId === 'string' ? d.requestId.slice(0, 64) : `lend_${Date.now().toString(36)}`;
    const promptChars = messages.reduce((n, m) => n + m.content.length, 0);
    const started = Date.now();
    const result = await scheduler.turn({ workerId: `lend:${client ? client.id : 'rest'}`, messages, options });
    bus.emit('brain.served', { requestId, promptChars, completionTokens: result.completionTokens, ms: Date.now() - started });
    return result;
  });
  command('events.since', (d) => {
    const events = bus.since(Number(d.seq) || 0, Math.min(Number(d.limit) || 1000, 5000));
    return { events, lastSeq: bus.seq };
  });
  command('replay.at', (d) => ({ state: bus.stateAt(Number(d.seq) || 0) }));
  command('replay.marks', () => ({ marks: marks(bus.events), lastSeq: bus.seq }));
  command('files.list', () => ({ files: toolbox.ws.list() }));
  command('files.read', (d) => {
    try { return { path: d.path, content: toolbox.ws.read(d.path) }; } catch (e) { throw new CommandError(e.code === 'not_found' ? 'not_found' : 'bad_request', e.message); }
  });
  command('playbook.list', () => ({ playbooks: playbooks.list() }));
  command('playbook.delete', (d) => {
    if (!playbooks.delete(d.playbookId)) throw new CommandError('not_found', 'no such playbook');
    bus.emit('playbook.deleted', { playbookId: d.playbookId });
    return {};
  });
  command('doctor', async () => (opts.doctor ? opts.doctor() : { ok: true, checks: [] }));
  // Where the desktop shows the live preview: its own origin, the folder at its root, a missing build, a dev server.
  command('preview.info', () => (preview?.port ? preview.info() : { origin: null, url: port ? `http://127.0.0.1:${port}/preview/` : null, root: '', project: '', needsBuild: false, devServer: toolbox.processes?.server?.()?.url || null }));

  // ---- REST ----
  function route(method, p, handler) {
    routes.push({ method, path: p, handler });
  }

  async function handleApi(req, res, url) {
    const p = url.pathname;
    const custom = routes.find((r) => r.method === req.method && r.path === p);
    if (custom) return custom.handler(req, res, url);
    if (req.method === 'GET') {
      switch (p) {
        case '/api/health': return send(res, 200, { ok: true, ...meta() });
        case '/api/state': return send(res, 200, bus.state);
        case '/api/events': {
          const since = Number(url.searchParams.get('since')) || 0;
          const limit = Math.min(Number(url.searchParams.get('limit')) || 500, 5000);
          return send(res, 200, { events: bus.since(since, limit), lastSeq: bus.seq });
        }
        case '/api/replay': return send(res, 200, bus.stateAt(Number(url.searchParams.get('seq')) || 0));
        case '/api/files': return send(res, 200, { files: toolbox.ws.list() });
        case '/api/file': {
          try {
            return send(res, 200, { path: url.searchParams.get('path'), content: toolbox.ws.read(url.searchParams.get('path') || '') });
          } catch (e) {
            return sendError(res, e.code === 'not_found' ? 404 : 400, e.code === 'not_found' ? 'not_found' : 'bad_request', e.message);
          }
        }
        case '/api/playbooks': return send(res, 200, { playbooks: playbooks.list() });
        case '/api/doctor': return send(res, 200, opts.doctor ? await opts.doctor() : { ok: true, checks: [] });
        default: return sendError(res, 404, 'not_found', `no route ${p}`);
      }
    }
    if (req.method === 'POST' && p === '/api/command') {
      let body;
      try { body = JSON.parse(await readBody(req) || '{}'); } catch { return sendError(res, 400, 'bad_request', 'invalid JSON'); }
      try {
        const result = await runCommand(String(body.type || ''), body.data, null);
        return send(res, 200, { ok: true, result: result === undefined ? {} : result });
      } catch (err) {
        return send(res, statusFor(err), { ok: false, error: { code: err.code && typeof err.code === 'string' ? mapCode(err.code) : 'internal', message: String(err.message || err) } });
      }
    }
    return sendError(res, 405, 'bad_request', 'method not allowed');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      if (!allowedHost(req)) return sendError(res, 403, 'forbidden', 'bad Host header');
      // The preview is read only and sandboxed (an opaque origin), so it works inside the iframe without the cookie.
      if (url.pathname === '/preview' || url.pathname.startsWith('/preview/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'bad_request', 'method not allowed');
        if (url.pathname === '/preview') return send(res, 302, '', { location: '/preview/' });
        const rel = url.pathname.slice('/preview/'.length);
        let abs;
        try { abs = rel ? toolbox.ws.resolve(decodeURIComponent(rel)) : toolbox.ws.root; } catch { return sendError(res, 403, 'forbidden', 'path not allowed'); }
        const csp = { 'content-security-policy': "sandbox allow-scripts allow-forms allow-popups allow-modals; connect-src 'none'" };
        // The preview's own content types (.jsx, .avif, .wasm, ...): with nosniff a wrong type does not load.
        let isDir = false;
        try { isDir = fs.statSync(abs).isDirectory(); } catch { /* missing: 404 below */ }
        if (serveFile(res, abs, { ...csp, 'content-type': previewType(isDir ? 'index.html' : abs) })) return;
        return send(res, 404, '<!doctype html><title>Nothing here yet</title><p style="font-family:system-ui">Nothing here yet. The crew has not written this file.</p>', { 'content-type': 'text/html; charset=utf-8', ...csp });
      }
      // The installable app shell (manifest, service worker, offline page, icons) holds no data: no token needed.
      if (PWA_FILES.has(url.pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
        const abs = safeJoin(uiDir, url.pathname.slice(1));
        if (abs && serveFile(res, abs, url.pathname === '/sw.js' ? { 'service-worker-allowed': '/' } : {})) return;
        return sendError(res, 404, 'not_found', 'no such file');
      }
      const how = authed(req, url);
      if (!how) return sendError(res, 401, 'unauthorized', 'missing or wrong token; open the URL printed by hivedesk');
      // A year long cookie, so an installed app window (PWA) opens without the token in the URL while the token stays the same.
      const cookie = how === 'query' ? { 'set-cookie': `${cookieName()}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` } : {};
      if (url.pathname.startsWith('/api/')) {
        // CSRF: the cookie alone never changes anything. A POST needs the token itself (header or query), or the
        // engine's exact Origin plus a content type a plain cross site form cannot send.
        if (req.method !== 'GET' && req.method !== 'HEAD' && how === 'cookie' && !sameOriginWrite(req)) {
          return sendError(res, 403, 'forbidden', 'this request needs the token header or the engine Origin with a JSON body');
        }
        for (const [k, v] of Object.entries(cookie)) res.setHeader(k, v);
        return await handleApi(req, res, url);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'bad_request', 'method not allowed');
      if (url.pathname === '/lib/reduce.js') return serveFile(res, path.join(HERE, 'replay', 'reduce.js'), cookie) || sendError(res, 404, 'not_found', 'missing');
      // The Hive City reducer (CITY-PROTOCOL.md section 1), pure and import free like reduce.js.
      if (url.pathname === '/lib/city.js') return serveFile(res, path.join(HERE, 'city', 'state.js'), cookie) || sendError(res, 404, 'not_found', 'missing');
      // The 1.0 task board reducer (src/tasks/state.js), pure and import free.
      if (url.pathname === '/lib/tasks.js') return serveFile(res, path.join(HERE, 'tasks', 'state.js'), cookie) || sendError(res, 404, 'not_found', 'missing');
      if (url.pathname.startsWith('/i18n/')) {
        // Shared UI strings and the message formatter (i18n/<locale>.json, i18n/index.js).
        const rel = url.pathname.slice('/i18n/'.length);
        const abs = /^[\w.-]+\.(json|js)$/.test(rel) ? safeJoin(i18nDir, rel) : null;
        if (abs && serveFile(res, abs, cookie)) return;
        return sendError(res, 404, 'not_found', 'no such language file');
      }
      if (url.pathname.startsWith('/assets/')) {
        const abs = safeJoin(assetsDir, url.pathname.slice('/assets/'.length));
        if (abs && serveFile(res, abs, cookie)) return;
        return sendError(res, 404, 'not_found', 'no such asset');
      }
      const abs = safeJoin(uiDir, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
      if (abs && serveFile(res, abs, cookie)) return;
      if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, fallbackPage(), { 'content-type': 'text/html; charset=utf-8', ...cookie });
      return sendError(res, 404, 'not_found', 'no such file');
    } catch (err) {
      if (!res.headersSent) sendError(res, 500, 'internal', String(err?.message || err));
      else res.end();
    }
  });
  // Every socket, upgraded ones included (WebSockets of plug-ins), so close() never waits on one left open.
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });

  // ---- WebSocket ----
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    if (url.pathname !== '/ws') return rejectUpgrade(socket, 403, 'unknown path');
    if (!allowedHost(req)) return rejectUpgrade(socket, 403, 'bad Host header');
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}` && origin !== `http://[::1]:${port}`) {
      return rejectUpgrade(socket, 403, 'bad Origin');
    }
    if (!authed(req, url)) return rejectUpgrade(socket, 401, 'missing or wrong token');
    const conn = acceptUpgrade(req, socket, head);
    if (!conn) return;
    const client = { id: `c${++clientSeq}`, conn, brains: new Map() };
    clients.add(client);
    let extra = {};
    try { extra = helloExtra() || {}; } catch { /* a plug-in must not break the hello */ }
    // A plug-in may add to the state in hello (the share settings, the last resource sample, the peers).
    const { state: extraState, ...extraTop } = extra;
    conn.sendJson({ kind: 'hello', ...meta(), ...extraTop, lastSeq: bus.seq, state: extraState && typeof extraState === 'object' ? { ...bus.state, ...extraState } : bus.state });
    conn.on('message', async (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch { return conn.sendJson({ kind: 'reply', id: null, ok: false, error: { code: 'bad_request', message: 'invalid JSON' } }); }
      if (!msg || msg.kind !== 'command') return conn.sendJson({ kind: 'reply', id: msg?.id ?? null, ok: false, error: { code: 'bad_request', message: 'expected { kind: "command" }' } });
      try {
        const result = await runCommand(String(msg.type || ''), msg.data, client);
        if (msg.type === 'brain.token') return;
        conn.sendJson({ kind: 'reply', id: msg.id ?? null, ok: true, result: result === undefined ? {} : result });
      } catch (err) {
        conn.sendJson({ kind: 'reply', id: msg.id ?? null, ok: false, error: { code: err.code && typeof err.code === 'string' ? mapCode(err.code) : 'internal', message: String(err.message || err) } });
      }
    });
    conn.on('close', () => {
      clients.delete(client);
      pool?.clientGone(client);
      for (const id of client.brains.keys()) scheduler.removeBrain(id, 'disconnected');
      client.brains.clear();
    });
    conn.on('error', () => {});
    opts.onClient?.(client);
  });

  const offEvent = bus.on((event) => {
    const frame = JSON.stringify({ kind: 'event', event });
    for (const c of clients) c.conn.send(frame);
  });
  const offLive = bus.onLive((type, data) => {
    const frame = JSON.stringify({ kind: 'live', type, data });
    for (const c of clients) c.conn.send(frame);
  });
  const pinger = setInterval(() => { for (const c of clients) c.conn.ping(); }, 20_000);
  pinger.unref?.();

  return {
    token,
    route,
    command,
    runCommand,
    router,
    /** Pooled models (src/brain/pool/): the engine attaches the p2p port once its node exists. */
    pool,
    /** @param {() => object} fn fields for every hello frame, for example { peerId } */
    setHelloExtra(fn) { helloExtra = typeof fn === 'function' ? fn : () => ({}); },
    clients,
    get port() { return port; },
    get url() { return `http://127.0.0.1:${port}/?t=${token}`; },
    previewUrl: () => (preview?.port ? preview.url() : port ? `http://127.0.0.1:${port}/preview/` : null),
    /** The preview server (src/tools/preview.js), or null. */
    preview,
    listen(p = opts.port || 0) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(p, host, () => {
          server.off('error', reject);
          port = server.address().port;
          // The preview starts next to the engine; without it the /preview/ route still serves the workspace.
          if (!preview) return resolve(port);
          preview.listen(0).then(() => resolve(port), () => resolve(port));
        });
      });
    },
    async close() {
      clearInterval(pinger);
      pool?.close();
      offEvent();
      offLive();
      for (const c of clients) c.conn.close(1001, 'server stopping');
      const closed = new Promise((resolve) => server.close(() => resolve()));
      server.closeAllConnections?.();
      for (const c of clients) c.conn.socket.destroy();
      for (const s of sockets) s.destroy();
      await closed;
      await preview?.close();
    },
    http: server
  };
}

// Known codes from PROTOCOL.md plus any short snake_case code a plug-in throws (rate_limited, stopped, ...).
function mapCode(code) {
  if (code === 'path_denied' || code === 'invalid_json') return 'bad_request';
  return typeof code === 'string' && /^[a-z][a-z_]{1,40}$/.test(code) ? code : 'internal';
}

function statusFor(err) {
  switch (mapCode(err.code)) {
    case 'bad_request': return 400;
    case 'not_found': return 404;
    case 'conflict': return 409;
    case 'not_lending': return 409;
    case 'busy': return 429;
    case 'unauthorized': return 401;
    case 'forbidden': return 403;
    case 'not_granted': return 403;
    case 'internal': return 500;
    case 'rate_limited': return 429;
    default: return 400;
  }
}
