// A small client for the DevTools protocol (CDP) over one WebSocket, in plain Node (src/ws.js). Commands
// get an id and resolve with their result; events go to listeners by method name. Flat sessions: a tab
// is addressed with its sessionId (Target.attachToTarget with flatten: true).
import { connect as wsConnect } from '../ws.js';

export class CdpError extends Error {
  constructor(message, code = 'cdp', data) { super(message); this.code = code; if (data) this.data = data; }
}

/**
 * @param {string} url ws://127.0.0.1:<port>/devtools/browser/<id>
 * @param {{ connect?: typeof wsConnect, timeoutMs?: number }} [o]
 */
export async function connectCdp(url, o = {}) {
  const conn = await (o.connect || wsConnect)(url);
  const timeoutMs = o.timeoutMs ?? 30_000;
  const waiting = new Map();
  const listeners = new Map();
  const any = new Set();
  let seq = 0;
  let closed = false;

  conn.on('message', (text) => {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.id != null) {
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      clearTimeout(w.timer);
      if (msg.error) w.reject(new CdpError(`${w.method}: ${msg.error.message || 'failed'}`, 'cdp', msg.error));
      else w.resolve(msg.result || {});
      return;
    }
    if (!msg.method) return;
    for (const fn of listeners.get(msg.method) || []) { try { fn(msg.params || {}, msg.sessionId); } catch { /* a listener must not break the others */ } }
    for (const fn of any) { try { fn(msg.method, msg.params || {}, msg.sessionId); } catch { /* same */ } }
  });
  conn.on('close', () => {
    closed = true;
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new CdpError('the browser closed', 'closed')); }
    waiting.clear();
    for (const fn of listeners.get('__close') || []) { try { fn(); } catch { /* closing anyway */ } }
  });
  conn.on('error', () => {});

  return {
    get closed() { return closed; },
    /**
     * Sends a command; resolves with its result.
     * @param {string} method
     * @param {object} [params]
     * @param {string} [sessionId] the tab (flat session)
     * @param {{ timeoutMs?: number }} [x]
     */
    send(method, params = {}, sessionId, x = {}) {
      if (closed) return Promise.reject(new CdpError('the browser closed', 'closed'));
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(new CdpError(`${method} took too long`, 'timeout')); }, x.timeoutMs ?? timeoutMs);
        timer.unref?.();
        waiting.set(id, { resolve, reject, timer, method });
        conn.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });
    },
    /** Listens to one event (or '__close'); returns a function that stops listening. */
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(fn);
      return () => listeners.get(method)?.delete(fn);
    },
    onAny(fn) { any.add(fn); return () => any.delete(fn); },
    /** Resolves with the params of the next matching event (or rejects after the timeout). */
    waitFor(method, pred = () => true, ms = timeoutMs) {
      return new Promise((resolve, reject) => {
        const off = this.on(method, (p, s) => { if (pred(p, s)) { off(); clearTimeout(t); resolve(p); } });
        const t = setTimeout(() => { off(); reject(new CdpError(`no ${method} in time`, 'timeout')); }, ms);
        t.unref?.();
      });
    },
    close() { if (!closed) { try { conn.close(); } catch { /* gone */ } } closed = true; }
  };
}
