// MCP transports. Each one moves JSON-RPC objects and emits 'message', 'log' (a line for the server log),
// and 'close' ({ code?, error? }).
//   stdio:            a child process, one JSON object per line on stdin and stdout, stderr is the log.
//   Streamable HTTP:  POST each message with Accept: application/json, text/event-stream; the answer is JSON
//                     or an event stream; the Mcp-Session-Id header from initialize goes with every later request.
//   legacy SSE:       GET an event stream, wait for its "endpoint" event, POST messages there (servers from 2024).
import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createSseParser } from './jsonrpc.js';

const MAX_LINE = 16 * 1024 * 1024;

/** Quotes one argument for cmd.exe (npx.cmd and uvx.cmd on Windows need a shell). Refuses characters cmd would expand. */
export function winShellArg(a) {
  const s = String(a);
  if (/["%!^&|<>\r\n]/.test(s)) throw Object.assign(new Error(`this value cannot be passed to a Windows command safely: ${s.slice(0, 40)}`), { code: 'bad_argument' });
  return /[\s()]/.test(s) || s === '' ? `"${s}"` : s;
}

export class StdioTransport extends EventEmitter {
  /**
   * @param {{ command: string, args?: string[], env?: object, cwd?: string, spawn?: Function, platform?: string }} o
   */
  constructor(o) {
    super();
    this.o = o;
    this.child = null;
    this.closed = false;
  }

  start() {
    const o = this.o;
    const platform = o.platform || process.platform;
    const env = { ...process.env, ...(o.env || {}) };
    const spawn = o.spawn || nodeSpawn;
    let cmd = o.command;
    let args = (o.args || []).map(String);
    let shell = false;
    // npx, uvx and npm are .cmd scripts on Windows: they only start through a shell.
    if (platform === 'win32' && /^(npx|npm|uvx|uv|pnpm|yarn)$/i.test(cmd)) {
      args = [cmd, ...args].map(winShellArg);
      cmd = args.shift();
      shell = true;
    }
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(cmd, args, { cwd: o.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell });
      } catch (err) { reject(err); return; }
      this.child = child;
      let started = false;
      let buf = '';
      child.stdout.setEncoding?.('utf8');
      child.stdout.on('data', (d) => {
        buf += d;
        if (buf.length > MAX_LINE) { this.emit('log', 'a message from the server was too large and was dropped'); buf = ''; }
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { this.emit('log', `stdout: ${line.slice(0, 500)}`); continue; }
          this.emit('message', msg);
        }
      });
      child.stderr?.setEncoding?.('utf8');
      let ebuf = '';
      child.stderr?.on('data', (d) => {
        ebuf += d;
        let i;
        while ((i = ebuf.indexOf('\n')) >= 0) { this.emit('log', ebuf.slice(0, i).replace(/\r$/, '').slice(0, 2000)); ebuf = ebuf.slice(i + 1); }
        if (ebuf.length > 8192) { this.emit('log', ebuf.slice(0, 2000)); ebuf = ''; }
      });
      child.stdin.on('error', () => {});
      child.on('error', (err) => {
        if (!started) { started = true; reject(err); return; }
        this._gone({ error: err.message });
      });
      child.on('exit', (code, signal) => this._gone({ code, signal }));
      // A spawned process is running once the spawn event fires (or right away for test fakes without it).
      const ok = () => { if (!started) { started = true; resolve(); } };
      if (typeof child.once === 'function' && child.pid === undefined) child.once('spawn', ok);
      else ok();
    });
  }

  _gone(info) {
    if (this.gone) return;
    this.gone = true;
    this.emit('close', info);
  }

  send(msg) {
    if (!this.child || this.gone) throw Object.assign(new Error('the server is not running'), { code: 'not_running' });
    this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    const c = this.child;
    if (!c) return;
    try { c.stdin.end(); } catch { /* gone */ }
    const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 1500);
    t.unref?.();
  }
}

async function readStream(body, onText) {
  const dec = new TextDecoder();
  if (!body) return;
  if (typeof body.getReader === 'function') {
    const r = body.getReader();
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      onText(dec.decode(value, { stream: true }));
    }
  } else {
    for await (const chunk of body) onText(typeof chunk === 'string' ? chunk : dec.decode(chunk, { stream: true }));
  }
  onText(dec.decode());
}

export class HttpTransport extends EventEmitter {
  /**
   * @param {{ url: string, headers?: object, fetch?: typeof fetch, timeoutMs?: number }} o
   */
  constructor(o) {
    super();
    this.url = o.url;
    this.headers = o.headers || {};
    this.fetch = o.fetch || globalThis.fetch;
    this.timeoutMs = o.timeoutMs ?? 120_000;
    this.sessionId = null;
    this.protocolVersion = null;
    this.closed = false;
    this.ctrls = new Set();
  }

  async start() { /* nothing to open: every message is a POST */ }

  async send(msg) {
    if (this.closed) throw Object.assign(new Error('closed'), { code: 'not_running' });
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...this.headers };
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
    if (this.protocolVersion) headers['mcp-protocol-version'] = this.protocolVersion;
    const ctrl = new AbortController();
    this.ctrls.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      const res = await this.fetch(this.url, { method: 'POST', headers, body: JSON.stringify(msg), signal: ctrl.signal });
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      if (res.status === 202 || res.status === 204) { await res.body?.cancel?.().catch?.(() => {}); return; }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        if (res.status === 404 && this.sessionId && msg.method !== 'initialize') this.emit('close', { error: 'the server ended the session', code: 'session_expired' });
        throw Object.assign(new Error(`the server answered HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`), { code: 'http_error', status: res.status });
      }
      const type = String(res.headers.get('content-type') || '');
      if (type.includes('text/event-stream')) {
        const parse = createSseParser((ev) => {
          if (ev.event !== 'message') return;
          try { this.emit('message', JSON.parse(ev.data)); } catch { this.emit('log', `bad event: ${ev.data.slice(0, 200)}`); }
        });
        // The stream of one POST ends once the answer came; reading continues in the background.
        readStream(res.body, parse).catch((err) => { if (!ctrl.signal.aborted) this.emit('log', `stream ended: ${err.message}`); });
        return;
      }
      const text = await res.text();
      if (!text.trim()) return;
      let body;
      try { body = JSON.parse(text); } catch { throw Object.assign(new Error('the server did not answer with JSON'), { code: 'bad_response' }); }
      this.emit('message', body);
    } finally {
      clearTimeout(timer);
      this.ctrls.delete(ctrl);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const c of this.ctrls) c.abort();
    if (this.sessionId) {
      const headers = { ...this.headers, 'mcp-session-id': this.sessionId };
      if (this.protocolVersion) headers['mcp-protocol-version'] = this.protocolVersion;
      Promise.resolve(this.fetch(this.url, { method: 'DELETE', headers })).catch(() => {});
    }
  }
}

export class SseTransport extends EventEmitter {
  /**
   * @param {{ url: string, headers?: object, fetch?: typeof fetch, timeoutMs?: number }} o
   */
  constructor(o) {
    super();
    this.url = o.url;
    this.headers = o.headers || {};
    this.fetch = o.fetch || globalThis.fetch;
    this.timeoutMs = o.timeoutMs ?? 20_000;
    this.endpoint = null;
    this.ctrl = new AbortController();
    this.closed = false;
  }

  start() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.ctrl.abort(); reject(Object.assign(new Error('the server did not open its event stream'), { code: 'timeout' })); }, this.timeoutMs);
      timer.unref?.();
      const parse = createSseParser((ev) => {
        if (ev.event === 'endpoint') {
          let u;
          try { u = new URL(ev.data.trim(), this.url); } catch { return; }
          // Messages only go back to the same server.
          if (u.origin !== new URL(this.url).origin) { reject(Object.assign(new Error('the server sent an endpoint on another host'), { code: 'bad_response' })); return; }
          this.endpoint = u.href;
          clearTimeout(timer);
          resolve();
        } else if (ev.event === 'message') {
          try { this.emit('message', JSON.parse(ev.data)); } catch { this.emit('log', `bad event: ${ev.data.slice(0, 200)}`); }
        }
      });
      Promise.resolve(this.fetch(this.url, { method: 'GET', headers: { accept: 'text/event-stream', ...this.headers }, signal: this.ctrl.signal }))
        .then((res) => {
          if (!res.ok) throw Object.assign(new Error(`the server answered HTTP ${res.status}`), { code: 'http_error', status: res.status });
          return readStream(res.body, parse);
        })
        .then(() => { if (!this.closed) this.emit('close', { error: 'the event stream ended' }); })
        .catch((err) => {
          clearTimeout(timer);
          if (!this.endpoint) reject(err);
          else if (!this.closed) this.emit('close', { error: err.message });
        });
    });
  }

  async send(msg) {
    if (!this.endpoint || this.closed) throw Object.assign(new Error('the server is not connected'), { code: 'not_running' });
    const res = await this.fetch(this.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...this.headers }, body: JSON.stringify(msg) });
    if (!res.ok && res.status !== 202) throw Object.assign(new Error(`the server answered HTTP ${res.status}`), { code: 'http_error', status: res.status });
    await res.text?.().catch(() => '');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.ctrl.abort();
  }
}
