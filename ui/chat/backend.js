// The engine backend of the chat: the hivedesk engine on this computer (or the PC the phone is paired with),
// through the WebSocket commands assist.* and the live assist.token frames. The Android on-device backend
// (backend-android.js) has the same shape.
import * as net from '../js/net.js';

let seq = 0;

/** @returns {import('./types.js').Backend} */
export function createEngineBackend() {
  const authHeaders = (extra = {}) => (net.token ? { ...extra, authorization: `Bearer ${net.token}` } : extra);
  return {
    kind: 'engine',
    async status() {
      try { return await net.command('assist.status', {}, { timeout: 8000 }); } catch (err) { return { ready: false, error: err.code || 'offline' }; }
    },
    /**
     * @param {{ messages: any[], task?: string, lang?: string, profile?: string, signal?: AbortSignal, onToken?: (t: string) => void }} o
     */
    async chat(o) {
      const reqId = `q${Date.now().toString(36)}${++seq}`;
      const off = net.on('live', (f) => { if (f?.type === 'assist.token' && f.data?.reqId === reqId) o.onToken?.(f.data.text || ''); });
      const onAbort = () => { net.command('assist.stop', { reqId }).catch(() => {}); };
      o.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        return await net.command('assist.send', { reqId, messages: o.messages, task: o.task, lang: o.lang, profile: o.profile }, { timeout: 45 * 60 * 1000 });
      } finally {
        off();
        o.signal?.removeEventListener('abort', onAbort);
      }
    },
    async title(text, lang) {
      try { return (await net.command('assist.title', { text, lang }, { timeout: 60000 })).title || ''; } catch { return ''; }
    },
    /** A file made from an answer (PDF, DOCX, XLSX, PPTX, CSV, TXT, MD, HTML, JSON, ZIP). */
    async makeFile({ format, name, content }) {
      return net.command('files.make', { format, name, content }, { timeout: 120000 });
    },
    /** Text of an attached document (PDF, DOCX, PPTX, XLSX, HTML and plain text), read by the engine. */
    async extract(file) {
      const r = await fetch(`/api/chat/extract?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: authHeaders({ 'content-type': 'application/octet-stream' }), body: file });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || body.error) throw Object.assign(new Error(body.error?.message || `extract ${r.status}`), { code: body.error?.code || 'extract_failed' });
      return body;
    },
    command: (type, data, opts) => net.command(type, data, opts),
    on: (kind, fn) => net.on(kind, fn),
  };
}
