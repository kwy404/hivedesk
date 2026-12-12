// One MCP server connection: the initialize handshake with protocol version negotiation, tools/list with
// pagination, tools/call with timeouts, a log of what the server printed, and a restart when a stdio server
// crashes (a few times, with a growing pause).
import { EventEmitter } from 'node:events';
import { RpcPeer, RpcError } from './jsonrpc.js';
import { StdioTransport, HttpTransport, SseTransport } from './transports.js';

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const LATEST_PROTOCOL = PROTOCOL_VERSIONS[0];
export const CLIENT_INFO = { name: 'hivedesk', version: '1.2.0' };
const MAX_LOG = 300;
const MAX_TOOL_PAGES = 50;

export class McpClient extends EventEmitter {
  /**
   * @param {{ id: string, config: { transport: 'stdio' | 'http' | 'sse', command?: string, args?: string[], env?: object, cwd?: string, url?: string, headers?: object },
   *           spawn?: Function, fetch?: typeof fetch, platform?: string, timeoutMs?: number, initTimeoutMs?: number,
   *           maxRestarts?: number, restartDelayMs?: number, roots?: () => Array<{ uri: string, name?: string }> }} o
   */
  constructor(o) {
    super();
    this.id = o.id;
    this.o = o;
    this.config = o.config;
    this.state = 'idle';
    this.error = null;
    this.serverInfo = null;
    this.capabilities = null;
    this.protocolVersion = null;
    this.instructions = null;
    this.tools = null;
    this.logs = [];
    this.restarts = 0;
    this.transport = null;
    this.peer = null;
    this.closing = false;
    this.connecting = null;
    this.restartTimer = null;
  }

  log(line) {
    const entry = { ts: Date.now(), line: String(line).slice(0, 2000) };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOG) this.logs.splice(0, this.logs.length - MAX_LOG);
    this.emit('log', entry);
  }

  _setState(state, error = null) {
    this.state = state;
    this.error = error;
    this.emit('state', this.status());
  }

  status() {
    return {
      id: this.id, state: this.state, error: this.error, serverInfo: this.serverInfo, protocolVersion: this.protocolVersion,
      restarts: this.restarts, tools: this.tools ? this.tools.length : null, instructions: this.instructions ? String(this.instructions).slice(0, 2000) : null
    };
  }

  _makeTransport(kind) {
    const c = this.config;
    if (kind === 'stdio') return new StdioTransport({ command: c.command, args: c.args, env: c.env, cwd: c.cwd, spawn: this.o.spawn, platform: this.o.platform });
    if (kind === 'sse') return new SseTransport({ url: c.url, headers: c.headers, fetch: this.o.fetch });
    return new HttpTransport({ url: c.url, headers: c.headers, fetch: this.o.fetch, timeoutMs: this.o.timeoutMs });
  }

  /** Connects and initializes once; concurrent calls share the same attempt. */
  connect() {
    if (this.state === 'ready') return Promise.resolve(this.status());
    if (this.connecting) return this.connecting;
    this.closing = false;
    this.connecting = this._connect().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async _connect() {
    this._setState('starting');
    const kind = this.config.transport === 'sse' ? 'sse' : this.config.transport === 'http' ? 'http' : 'stdio';
    try {
      await this._open(kind);
    } catch (err) {
      // A server from before Streamable HTTP answers the POST with 4xx: try the old event stream transport.
      if (kind === 'http' && err.status && [400, 404, 405].includes(err.status)) {
        this.log(`Streamable HTTP failed (HTTP ${err.status}), trying the older event stream transport`);
        try {
          await this._open('sse');
          this.config = { ...this.config, transport: 'sse' };
          return this.status();
        } catch (err2) { err = err2; }
      }
      this._teardown();
      const msg = plainStartError(err, this.config);
      this.log(`could not start: ${msg}`);
      this._setState('error', msg);
      throw Object.assign(new Error(msg), { code: err.code === 'ENOENT' ? 'not_installed' : err.code || 'start_failed' });
    }
    return this.status();
  }

  async _open(kind) {
    this._teardown();
    const t = this._makeTransport(kind);
    this.transport = t;
    const peer = new RpcPeer({
      send: (m) => t.send(m),
      timeoutMs: this.o.timeoutMs ?? 60_000,
      onRequest: (method) => {
        if (method === 'roots/list') return { roots: this.o.roots ? this.o.roots() : [] };
        return undefined;
      }
    });
    this.peer = peer;
    t.on('message', (m) => peer.handle(m));
    t.on('log', (l) => this.log(l));
    t.on('close', (info) => this._closed(t, info));
    peer.on('notification', (method, params) => {
      if (method === 'notifications/tools/list_changed') { this.tools = null; this.emit('tools_changed'); }
      else if (method === 'notifications/message') this.log(`${params?.level || 'info'}: ${typeof params?.data === 'string' ? params.data : JSON.stringify(params?.data ?? '')}`);
    });
    await t.start();
    const init = await peer.request('initialize', {
      protocolVersion: LATEST_PROTOCOL,
      capabilities: { roots: { listChanged: false } },
      clientInfo: CLIENT_INFO
    }, { timeoutMs: this.o.initTimeoutMs ?? 60_000 });
    const v = String(init?.protocolVersion || '');
    if (!PROTOCOL_VERSIONS.includes(v)) {
      throw Object.assign(new Error(`the server speaks MCP version ${v || 'unknown'}, which hivedesk does not support`), { code: 'unsupported_version' });
    }
    this.protocolVersion = v;
    if (t instanceof HttpTransport) t.protocolVersion = v;
    this.serverInfo = init.serverInfo ? { name: String(init.serverInfo.name || ''), version: String(init.serverInfo.version || '') } : null;
    this.capabilities = init.capabilities || {};
    this.instructions = init.instructions || null;
    await peer.notify('notifications/initialized');
    this.log(`connected: ${this.serverInfo?.name || 'server'} ${this.serverInfo?.version || ''}, MCP ${v}`);
    this._setState('ready');
  }

  _closed(t, info) {
    if (t !== this.transport) return;
    this.peer?.failAll(Object.assign(new Error(info?.error || 'the server stopped'), { code: 'server_exited' }));
    if (this.closing) return;
    const what = info?.error ? info.error : `exit code ${info?.code ?? info?.signal ?? 'unknown'}`;
    this.log(`the server stopped (${what})`);
    this.transport = null;
    this.peer = null;
    this.tools = null;
    this._setState('error', `the server stopped (${what})`);
    // Restart on crash, a few times, with a growing pause.
    const max = this.o.maxRestarts ?? 3;
    if (this.restarts < max) {
      const delay = (this.o.restartDelayMs ?? 1000) * 2 ** this.restarts;
      this.restarts++;
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (this.closing) return;
        this.log(`restarting (attempt ${this.restarts} of ${max})`);
        this.connect().catch(() => {});
      }, delay);
      this.restartTimer.unref?.();
    }
  }

  _teardown() {
    const t = this.transport;
    this.transport = null;
    this.peer?.failAll(Object.assign(new Error('closed'), { code: 'closed' }));
    this.peer = null;
    if (t) { t.removeAllListeners('close'); try { t.close(); } catch { /* gone */ } }
  }

  /** All tools of the server (follows nextCursor). */
  async listTools({ refresh = false } = {}) {
    if (this.tools && !refresh) return this.tools;
    await this.connect();
    const out = [];
    let cursor;
    for (let page = 0; page < MAX_TOOL_PAGES; page++) {
      const r = await this.peer.request('tools/list', cursor ? { cursor } : {});
      for (const t of Array.isArray(r?.tools) ? r.tools : []) {
        if (!t || typeof t.name !== 'string' || !t.name) continue;
        out.push({
          name: t.name, title: t.title || t.annotations?.title || '', description: String(t.description || '').slice(0, 4000),
          inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} },
          annotations: t.annotations && typeof t.annotations === 'object' ? t.annotations : null
        });
      }
      cursor = r?.nextCursor;
      if (!cursor) break;
    }
    this.tools = out;
    return out;
  }

  /**
   * Calls a tool.
   * @returns {Promise<{ content: any[], isError: boolean, structuredContent?: any }>}
   */
  async callTool(name, args = {}, { timeoutMs, signal } = {}) {
    await this.connect();
    try {
      const r = await this.peer.request('tools/call', { name, arguments: args || {} }, { timeoutMs: timeoutMs ?? this.o.callTimeoutMs ?? 120_000, signal });
      return { content: Array.isArray(r?.content) ? r.content : [], isError: r?.isError === true, ...(r?.structuredContent !== undefined ? { structuredContent: r.structuredContent } : {}) };
    } catch (err) {
      // A protocol error is the tool's answer for the model; the error itself goes along for the error log.
      if (err instanceof RpcError) return { content: [{ type: 'text', text: err.message }], isError: true, rpcError: err };
      throw err;
    }
  }

  async close() {
    this.closing = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this._teardown();
    this._setState('closed');
  }
}

/** A plain sentence for a server that would not start. */
export function plainStartError(err, config) {
  if (err?.code === 'ENOENT') {
    const cmd = String(config?.command || '');
    if (/^(npx|npm)$/i.test(cmd)) return 'Node.js is not installed. Install it from nodejs.org (it includes npx), then try again.';
    if (/^(uvx|uv)$/i.test(cmd)) return 'uv is not installed. Install it from docs.astral.sh/uv (it includes uvx), then try again.';
    if (/^docker$/i.test(cmd)) return 'Docker is not installed. Install Docker Desktop from docker.com, then try again.';
    return `The program "${cmd}" was not found on this computer.`;
  }
  if (err?.code === 'timeout') return 'The server did not answer in time. It may still be downloading; try again in a minute.';
  if (err?.status === 401 || err?.status === 403) return 'The server refused the key or token. Check it in the server settings.';
  return String(err?.message || err || 'unknown error').slice(0, 500);
}
