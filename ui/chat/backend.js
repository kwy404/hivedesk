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
     * @param {{ messages: any[], task?: string, lang?: string, profile?: string, effort?: string, convId?: string, signal?: AbortSignal,
     *   onToken?: (t: string) => void, onThought?: (t: string) => void, onPhase?: (p: { phase: string, cut?: boolean }) => void,
     *   onPlan?: (p: object) => void, onStats?: (s: object) => void, onReset?: () => void, onEvent?: (e: object) => void,
     *   control?: { answerNow?: () => Promise<boolean> } }} o
     *   control: filled in here; control.answerNow() stops the thinking of this answer and asks for the answer now
     */
    async chat(o) {
      const reqId = `q${Date.now().toString(36)}${++seq}`;
      const mine = (f) => f?.data?.reqId === reqId;
      const off = net.on('live', (f) => {
        if (!mine(f)) return;
        switch (f.type) {
          case 'assist.token': o.onToken?.(f.data.text || ''); break;
          case 'assist.thought': o.onThought?.(f.data.text || ''); break;
          case 'assist.phase': o.onPhase?.(f.data); break;
          case 'assist.plan': o.onPlan?.(f.data); break;
          case 'assist.stats': o.onStats?.(f.data); break;
          case 'assist.reset': o.onReset?.(); break;
          case 'assist.event': o.onEvent?.(f.data); break;
          default: break;
        }
      });
      const onAbort = () => { net.command('assist.stop', { reqId }).catch(() => {}); };
      o.signal?.addEventListener('abort', onAbort, { once: true });
      if (o.control) o.control.answerNow = () => net.command('assist.answerNow', { reqId }).then((r) => !!r?.ok).catch(() => false);
      try {
        return await net.command('assist.send', { reqId, messages: o.messages, task: o.task, lang: o.lang, profile: o.profile, effort: o.effort, convId: o.convId, kit: o.kit, agent: o.agent, instructions: o.instructions, file: o.file, brief: o.brief }, { timeout: 45 * 60 * 1000 });
      } finally {
        off();
        o.signal?.removeEventListener('abort', onAbort);
        if (o.control) o.control.answerNow = null;
      }
    },
    /** Puts the start of a conversation into the model's cache while the person types (best effort). */
    warm({ messages, task, lang, profile, convId }) {
      return net.command('assist.warm', { messages, task, lang, profile, convId }, { timeout: 60000 }).catch(() => ({ warmed: false }));
    },
    /** The brief of a request a chat feature runs (video, computer control): { brief, fixes, request }. */
    understand({ text, mode, lang }) {
      return net.command('assist.understand', { text, mode, lang }, { timeout: 120000 });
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
