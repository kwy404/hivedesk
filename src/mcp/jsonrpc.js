// JSON-RPC 2.0 for the MCP client: requests with ids and timeouts, notifications, answers to the few requests
// a server may send to us (ping, roots/list), and batches. The transport only moves JSON objects.
import { EventEmitter } from 'node:events';

export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

/** JSON-RPC error codes as short names for the UI and the logs. */
export function rpcCodeName(code) {
  return { [-32700]: 'parse_error', [-32600]: 'invalid_request', [-32601]: 'method_not_found', [-32602]: 'invalid_params', [-32603]: 'internal_error', [-32001]: 'request_timeout' }[code] || 'server_error';
}

export class RpcPeer extends EventEmitter {
  /**
   * @param {{ send: (msg: object) => void | Promise<void>, timeoutMs?: number, onRequest?: (method: string, params: any) => any }} o
   */
  constructor(o) {
    super();
    this.sendRaw = o.send;
    this.timeoutMs = o.timeoutMs ?? 60_000;
    this.onRequest = o.onRequest || null;
    this.nextId = 1;
    this.pending = new Map();
  }

  /**
   * Sends a request and resolves with its result.
   * @param {string} method
   * @param {object} [params]
   * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]
   */
  request(method, params, opts = {}) {
    const id = this.nextId++;
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    return new Promise((resolve, reject) => {
      const done = (err, value) => {
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        clearTimeout(p.timer);
        opts.signal?.removeEventListener('abort', p.onAbort);
        if (err) reject(err); else resolve(value);
      };
      const cancel = (reason) => {
        // Tell the server we no longer wait (MCP notifications/cancelled), then fail locally.
        try { Promise.resolve(this.sendRaw({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason } })).catch(() => {}); } catch { /* transport gone */ }
      };
      const onAbort = () => { cancel('cancelled by the person'); done(Object.assign(new Error('cancelled'), { code: 'cancelled' })); };
      const timer = setTimeout(() => { cancel('timeout'); done(Object.assign(new Error(`${method} took longer than ${Math.round(timeoutMs / 1000)} s`), { code: 'timeout' })); }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { method, timer, done, onAbort });
      if (opts.signal) {
        if (opts.signal.aborted) { onAbort(); return; }
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }
      const msg = { jsonrpc: '2.0', id, method };
      if (params !== undefined) msg.params = params;
      try {
        Promise.resolve(this.sendRaw(msg)).catch((err) => done(err));
      } catch (err) { done(err); }
    });
  }

  notify(method, params) {
    const msg = { jsonrpc: '2.0', method };
    if (params !== undefined) msg.params = params;
    return Promise.resolve(this.sendRaw(msg)).catch(() => {});
  }

  /** Feeds one incoming message (object or batch array). */
  handle(msg) {
    if (Array.isArray(msg)) { for (const m of msg) this.handle(m); return; }
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') { this.emit('invalid', msg); return; }
    const isResponse = msg.id !== undefined && msg.id !== null && !msg.method && ('result' in msg || 'error' in msg);
    if (isResponse) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.error) p.done(new RpcError(msg.error.code, String(msg.error.message || 'error'), msg.error.data));
      else p.done(null, msg.result);
      return;
    }
    if (msg.method && msg.id !== undefined && msg.id !== null) { this._answer(msg); return; }
    if (msg.method) this.emit('notification', msg.method, msg.params);
  }

  async _answer(msg) {
    const reply = (body) => Promise.resolve(this.sendRaw({ jsonrpc: '2.0', id: msg.id, ...body })).catch(() => {});
    try {
      if (msg.method === 'ping') return reply({ result: {} });
      const result = this.onRequest ? await this.onRequest(msg.method, msg.params) : undefined;
      if (result === undefined) return reply({ error: { code: -32601, message: `method not supported: ${msg.method}` } });
      return reply({ result });
    } catch (err) {
      return reply({ error: { code: -32603, message: String(err?.message || err) } });
    }
  }

  /** Fails every open request (the transport closed). */
  failAll(err) {
    for (const p of [...this.pending.values()]) p.done(err);
  }
}

/**
 * A parser for text/event-stream. Calls onEvent({ event, data, id }) for every complete event.
 * @param {(ev: { event: string, data: string, id?: string }) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buf = '';
  let event = '';
  let data = [];
  let id;
  const dispatch = () => {
    if (data.length) onEvent({ event: event || 'message', data: data.join('\n'), ...(id !== undefined ? { id } : {}) });
    event = '';
    data = [];
  };
  return (chunk) => {
    buf += chunk;
    if (buf.length > 32 * 1024 * 1024) throw new Error('event stream line too long');
    let i;
    while ((i = buf.search(/\r\n|\r|\n/)) >= 0) {
      if (buf[i] === '\r' && i === buf.length - 1) break; // maybe the first half of \r\n
      const line = buf.slice(0, i);
      buf = buf.slice(i + (buf[i] === '\r' && buf[i + 1] === '\n' ? 2 : 1));
      if (line === '') { dispatch(); continue; }
      if (line.startsWith(':')) continue;
      const c = line.indexOf(':');
      const field = c === -1 ? line : line.slice(0, c);
      let value = c === -1 ? '' : line.slice(c + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id') id = value;
    }
  };
}
