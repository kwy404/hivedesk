// The packaged engine as a child process for the real smoke test: start it the way a user does
// (<node> <app>/src/cli.js --model <gguf> --no-open --yes --dir <project> --port <port>), log everything it
// prints, read the "open:" URL and its token, talk to it over REST (/api/command, /api/state) and the
// WebSocket (live frames such as image.download and video.done), and kill it with its whole process tree.
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';

/** A free TCP port on 127.0.0.1. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/** Kills a process and its children (taskkill /T on Windows, the process group elsewhere). */
export function killTree(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-child.pid, signal);
  } catch {
    try { child.kill(signal); } catch { /* already gone */ }
  }
}

/** Waits for a child to exit, up to ms. */
export function exited(child, ms) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    child.once('exit', () => { clearTimeout(t); resolve(true); });
  });
}

/**
 * Starts the engine. Resolves once it printed its "open:" URL.
 * @param {{ node: string, app: string, args: string[], env: object, logFile: string, timeoutMs?: number, onLine?: (l: string) => void }} o
 */
export function startEngine(o) {
  const log = fs.createWriteStream(o.logFile, { flags: 'a' });
  const stamp = () => new Date().toISOString().slice(11, 23);
  log.write(`[${stamp()}] $ ${o.node} ${[`${o.app}/src/cli.js`, ...o.args].join(' ')}\n`);
  const child = spawn(o.node, [`${o.app}/src/cli.js`, ...o.args], {
    cwd: o.app, env: o.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32'
  });
  const lines = [];
  let url = null;
  let resolveUrl;
  let rejectUrl;
  const urlP = new Promise((res, rej) => { resolveUrl = res; rejectUrl = rej; });
  const feed = (stream) => {
    let buf = '';
    child[stream].setEncoding('utf8');
    child[stream].on('data', (d) => {
      log.write(d.replace(/\r(?!\n)/g, '\n').split('\n').map((l, i, a) => (i === a.length - 1 && l === '' ? '' : `[${stamp()}] ${stream === 'stderr' ? 'E ' : ''}${l}`)).join('\n'));
      buf += d;
      const parts = buf.split(/\r?\n|\r/);
      buf = parts.pop();
      for (const l of parts) {
        lines.push(l);
        if (lines.length > 4000) lines.shift();
        const m = /\bopen:\s+(http:\/\/\S+)/.exec(l);
        if (m && !url) { url = m[1]; resolveUrl(url); }
        o.onLine?.(l);
      }
    });
  };
  feed('stdout');
  feed('stderr');
  child.on('exit', (code, sig) => {
    log.write(`[${stamp()}] engine exited: code ${code} signal ${sig}\n`);
    if (!url) rejectUrl(new Error(`the engine exited (code ${code}, signal ${sig}) before printing its URL; last lines:\n${lines.slice(-15).join('\n')}`));
  });
  child.on('error', (err) => rejectUrl(new Error(`could not start the engine: ${err.message}`)));
  const timer = setTimeout(() => rejectUrl(new Error(`no "open:" URL after ${(o.timeoutMs || 120000) / 1000} s; last lines:\n${lines.slice(-15).join('\n')}`)), o.timeoutMs || 120000);
  urlP.finally(() => clearTimeout(timer)).catch(() => {});
  return {
    child, lines, url: urlP,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        // SIGTERM lets the engine close its runtimes; then the whole tree goes.
        if (process.platform === 'win32') killTree(child);
        else { try { child.kill('SIGTERM'); } catch { /* gone */ } }
        if (!(await exited(child, 8000))) killTree(child, 'SIGKILL');
        await exited(child, 5000);
      }
      // Children it left behind (runtime servers, the picture engine) share its process group.
      if (process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* none left */ } }
      await new Promise((r) => log.end(r));
    }
  };
}

/** A client for one engine: REST commands with the token header, GET helpers and the live frames over /ws. */
export function engineClient(baseUrl, token, { log = () => {} } = {}) {
  const base = new URL(baseUrl);
  const listeners = new Set();
  let ws = null;
  let wsState = 'none';

  /** One HTTP request with no client side timeout (long commands such as image installs answer late). */
  function request(method, path, body, { timeoutMs = 0 } = {}) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = http.request({
        host: base.hostname, port: base.port, path, method,
        headers: { authorization: `Bearer ${token}`, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) }
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      });
      req.on('error', reject);
      if (timeoutMs) req.setTimeout(timeoutMs, () => req.destroy(new Error(`${method} ${path}: no answer after ${timeoutMs / 1000} s`)));
      if (data) req.write(data);
      req.end();
    });
  }

  /** Runs an engine command; rejects with err.code (the engine's error code) on { ok: false }. */
  async function command(type, data = {}, opts = {}) {
    const r = await request('POST', '/api/command', { type, data }, opts);
    let j;
    try { j = JSON.parse(r.body.toString('utf8')); } catch { throw Object.assign(new Error(`${type}: HTTP ${r.status}, not JSON: ${r.body.toString('utf8').slice(0, 200)}`), { code: 'bad_reply', status: r.status }); }
    if (!j.ok) throw Object.assign(new Error(`${type}: ${j.error?.code || 'error'}: ${j.error?.message || ''}`), { code: j.error?.code || 'error', status: r.status, engineMessage: j.error?.message || '' });
    return j.result;
  }

  async function getJson(path) {
    const r = await request('GET', path);
    if (r.status >= 400) throw Object.assign(new Error(`GET ${path}: HTTP ${r.status} ${r.body.toString('utf8').slice(0, 200)}`), { status: r.status });
    return JSON.parse(r.body.toString('utf8'));
  }

  async function getBytes(path) {
    const r = await request('GET', path);
    if (r.status >= 400) throw Object.assign(new Error(`GET ${path}: HTTP ${r.status} ${r.body.toString('utf8').slice(0, 200)}`), { status: r.status });
    return { bytes: r.body, type: r.headers['content-type'] || '' };
  }

  /** Opens the WebSocket for live frames (Node 22 has a global WebSocket; without it the callers poll). */
  function connect() {
    if (ws || typeof globalThis.WebSocket !== 'function') { wsState = ws ? wsState : 'unsupported'; return Promise.resolve(wsState); }
    return new Promise((resolve) => {
      ws = new globalThis.WebSocket(`ws://${base.host}/ws?t=${encodeURIComponent(token)}`);
      const done = (s) => { wsState = s; resolve(s); };
      const t = setTimeout(() => done('timeout'), 15000);
      ws.addEventListener('open', () => { clearTimeout(t); done('open'); });
      ws.addEventListener('error', () => { clearTimeout(t); if (wsState !== 'open') done('error'); });
      ws.addEventListener('close', () => { if (wsState === 'open') log('websocket closed'); wsState = 'closed'; });
      ws.addEventListener('message', (e) => {
        let f;
        try { f = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8')); } catch { return; }
        if (f?.kind === 'reply') { const p = replies.get(f.id); if (p) { replies.delete(f.id); clearTimeout(p.timer); if (f.ok) p.resolve(f.result ?? {}); else p.reject(Object.assign(new Error(`${p.type}: ${f.error?.code || 'error'}: ${f.error?.message || ''}`), { code: f.error?.code || 'error' })); } return; }
        if (f?.kind !== 'live' && f?.kind !== 'event') return;
        const type = f.kind === 'live' ? f.type : f.event?.type;
        const data = f.kind === 'live' ? f.data : f.event?.data;
        for (const fn of listeners) { try { fn(type, data || {}, f.kind); } catch { /* a listener must not stop the others */ } }
      });
    });
  }

  /**
   * Runs an engine command over the WebSocket, as a window does: commands that belong to a window (a phone pipe
   * rides on its socket) need this instead of REST. connect() must have opened the socket.
   */
  const replies = new Map();
  let wsSeq = 0;
  function wsCommand(type, data = {}, { timeoutMs = 120000 } = {}) {
    if (!ws || wsState !== 'open') return Promise.reject(Object.assign(new Error(`${type}: the WebSocket is not open (${wsState})`), { code: 'no_socket' }));
    const id = `s${++wsSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { replies.delete(id); reject(Object.assign(new Error(`${type}: no reply after ${Math.round(timeoutMs / 1000)} s`), { code: 'timeout' })); }, timeoutMs);
      replies.set(id, { resolve, reject, timer, type });
      ws.send(JSON.stringify({ kind: 'command', id, type, data }));
    });
  }

  /** Calls fn(type, data, kind) for every live frame and event; returns an off function. */
  function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  /**
   * Waits for the first frame that test() accepts (returns a value), polling poll() every pollMs as a backup
   * when the socket is down. Rejects after ms.
   */
  function waitFor({ test, poll, pollMs = 10000, ms, label }) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const end = (fn, v) => { if (finished) return; finished = true; off(); clearTimeout(timer); clearInterval(pt); fn(v); };
      const off = on((type, data, kind) => {
        let v;
        try { v = test(type, data, kind); } catch (err) { return end(reject, err); }
        if (v !== undefined && v !== null && v !== false) end(resolve, v);
      });
      const timer = setTimeout(() => end(reject, Object.assign(new Error(`${label || 'wait'}: nothing after ${Math.round(ms / 1000)} s`), { code: 'timeout' })), ms);
      const pt = poll ? setInterval(async () => {
        try { const v = await poll(); if (v !== undefined && v !== null && v !== false) end(resolve, v); } catch (err) { end(reject, err); }
      }, pollMs) : null;
    });
  }

  return {
    command, wsCommand, getJson, getBytes, request, connect, on, waitFor,
    get wsState() { return wsState; },
    close() { try { ws?.close(); } catch { /* closed */ } ws = null; }
  };
}
