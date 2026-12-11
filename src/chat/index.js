// The everyday chat (Chat mode): one assistant turn at a time through the shared scheduler, streamed to the
// window as live 'assist.token' frames. The conversation list lives in the window (IndexedDB), so the engine
// keeps nothing but the turn in flight.
import { systemPrompt, TASK_IDS, quickTitle } from './prompts.js';
import { fitContext } from './context.js';
import { checkContent } from '../policy/content.js';

export const CHAT_WORKER = 'assistant';
const MAX_MESSAGES = 400;
const MAX_CHARS = 400000;

/**
 * @param {{ scheduler: any, bus: any, ctxSize?: () => number, brainInfo?: () => object, now?: () => Date }} o
 */
export function createChat(o) {
  const { scheduler, bus } = o;
  const running = new Map();
  const ctxSize = () => Math.max(2048, Number(o.ctxSize?.()) || 4096);

  function status() {
    const info = o.brainInfo?.() || {};
    return { ready: !!scheduler.hasBrain, ctx: ctxSize(), model: info.model || null, state: info.state || (scheduler.hasBrain ? 'ready' : 'none') };
  }

  /**
   * One assistant answer.
   * @param {{ reqId?: string, messages: Array<{role:string, content:string}>, task?: string, lang?: string, profile?: string, maxTokens?: number, temperature?: number }} d
   */
  async function send(d = {}) {
    const reqId = String(d.reqId || `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`).slice(0, 64);
    const list = Array.isArray(d.messages) ? d.messages.slice(-MAX_MESSAGES) : [];
    const messages = list
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, MAX_CHARS) }));
    const last = [...messages].reverse().find((m) => m.role === 'user');
    if (!last) throw Object.assign(new Error('no user message'), { code: 'bad_request' });
    const verdict = checkContent(last.content, { kind: 'text' });
    if (verdict.blocked) return { reqId, blocked: true, rule: verdict.rule, text: verdict.message };
    if (!scheduler.hasBrain) throw Object.assign(new Error('no model is ready yet'), { code: 'no_model' });
    const ctx = ctxSize();
    const small = ctx <= 4096;
    const reply = Math.min(Number(d.maxTokens) || (small ? 1536 : 3072), Math.floor(ctx / 2));
    const task = TASK_IDS.includes(d.task) ? d.task : 'chat';
    const system = systemPrompt({ task, lang: d.lang, profile: d.profile, now: o.now?.(), brief: ctx < 4096 });
    const fit = fitContext({ system, messages, ctx, reply });
    const ctrl = new AbortController();
    let text = '';
    running.set(reqId, ctrl);
    const started = Date.now();
    try {
      const r = await scheduler.turn({
        workerId: CHAT_WORKER,
        messages: fit.messages,
        noRetry: true,
        signal: ctrl.signal,
        options: {
          maxTokens: reply,
          temperature: typeof d.temperature === 'number' ? Math.min(1.5, Math.max(0, d.temperature)) : 0.6,
          onToken: (t) => { text += t; bus.live('assist.token', { reqId, text: t }); }
        }
      });
      text = String(r?.text ?? text);
      return { reqId, text, model: r?.model || null, ms: Date.now() - started, dropped: fit.dropped, cut: fit.cut, truncated: (r?.completionTokens || 0) >= reply - 2 };
    } catch (err) {
      if (ctrl.signal.aborted) return { reqId, text, stopped: true, ms: Date.now() - started, dropped: fit.dropped, cut: fit.cut };
      throw Object.assign(new Error(String(err?.message || err)), { code: err?.code === 'no_memory' ? 'no_memory' : 'model_failed', partial: text });
    } finally {
      running.delete(reqId);
      bus.live('chat.done', { reqId });
    }
  }

  function stop(reqId) {
    const c = running.get(String(reqId || ''));
    if (!c) return false;
    c.abort();
    return true;
  }

  /** A short title for a conversation, asked to the model; the first words when it is busy or fails. */
  async function title(d = {}) {
    const first = String(d.text || '').slice(0, 2000);
    const fallback = quickTitle(first);
    if (!scheduler.hasBrain || !first.trim()) return { title: fallback };
    try {
      const r = await scheduler.turn({
        workerId: CHAT_WORKER,
        noRetry: true,
        messages: [
          { role: 'system', content: `Give a short title (2 to 6 words) for a conversation that starts with the user message below. Answer with the title only, no quotes, no period, in ${d.lang === 'pt-BR' ? 'Brazilian Portuguese' : 'the language of the message'}.` },
          { role: 'user', content: first }
        ],
        options: { maxTokens: 24, temperature: 0.2 }
      });
      const t = String(r?.text || '').split('\n')[0].replace(/^["'*#\s]+|["'*.\s]+$/g, '').slice(0, 60);
      return { title: t || fallback };
    } catch {
      return { title: fallback };
    }
  }

  return { send, stop, title, status, running };
}

/** The plug-in: assist.* commands (chat.* belongs to the crew chat) for the person at this computer (never for peers). */
export default function chatPlugin({ bus, scheduler, server, ctxSize, brainInfo }) {
  const chat = createChat({ bus, scheduler, ctxSize, brainInfo });
  const local = (fn) => (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw Object.assign(new Error('the chat is for the person at this computer'), { code: 'forbidden' });
    return fn(d || {});
  };
  server.command('assist.send', local((d) => chat.send(d)), { local: true });
  server.command('assist.stop', local((d) => ({ stopped: chat.stop(d.reqId) })), { local: true });
  server.command('assist.title', local((d) => chat.title(d)), { local: true });
  server.command('assist.status', local(() => chat.status()), { local: true });
  return chat;
}
