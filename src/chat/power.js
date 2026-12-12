// The chat's power features on the engine side: deep research with a progress view and reminders (scheduled
// tasks) that run on this computer. One plug-in, loaded after the chat (src/index.js).
//
// Commands (the person at this computer only):
//   assist.research { reqId, question, lang?, files?: [{ name, text }], web?: boolean, heading? }
//        -> { text, report, sources, questions }  live: research.step { reqId, phase, ... }, research.token { reqId, text }
//   assist.research.stop { reqId } -> { stopped }
//   reminders.list {} -> { reminders }
//   reminders.parse { text } -> { when, title, ask }            what a sentence would schedule, without saving
//   reminders.add { text } | { title, when: { kind: 'once', at } | { kind: 'daily', hour, minute }, prompt?, ask?, convId?, lang? } -> { reminder }
//   reminders.update { id, enabled?, title?, when? } -> { reminder }
//   reminders.remove { id } -> { removed }
//   reminders.run { id } -> { fired }                           runs one now (the "Try now" button)
// Live: reminder.fired { id, title, text, error, at, convId, ask }, reminder.changed { id }.
import fs from 'node:fs';
import path from 'node:path';
import { runResearch, filesSource } from './research.js';
import { createReminders, parseWhen, stripWhen, wantsAnswer } from './reminders.js';
import { checkContent } from '../policy/content.js';

const NOTES_WORDS = /anota[cç]|\bnotas?\b|\bnotes?\b|apunte|notiz|appunt|メモ|노트|笔记|заметк/i;

/** The latest summaries of classes and meetings (src/notes) for a reminder that asks about the person's notes. */
export function recentNotes(home, max = 8) {
  const dir = path.join(home, 'notes');
  const out = [];
  let ids = [];
  try { ids = fs.readdirSync(dir); } catch { return ''; }
  for (const id of ids) {
    try {
      const n = JSON.parse(fs.readFileSync(path.join(dir, id, 'note.json'), 'utf8'));
      if (n?.notes?.summary) out.push({ at: n.created || 0, text: `${n.title || id}: ${n.notes.summary}` });
    } catch { /* not a note */ }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, max).map((x) => `- ${x.text}`).join('\n');
}

/**
 * @param {{ bus: any, scheduler: any, server: { command: Function }, config: { home: string }, chat?: { send: Function }, knowledge?: () => any, webSearch?: Function, log?: Function }} o
 */
export default function chatPowerPlugin({ bus, scheduler, server, config = {}, chat, knowledge, webSearch, log } = {}) {
  if (!config.home || !server) return null;
  const live = (type, data) => bus?.live?.(type, data);
  const cmd = (type, fn) => server.command(type, async (d, client, ctx) => {
    if ((ctx?.origin?.kind || 'user') !== 'user') throw Object.assign(new Error(`${type} is for the person at this computer`), { code: 'forbidden' });
    return fn(d && typeof d === 'object' ? d : {});
  }, { local: true });

  /** One model turn for research steps (the chat's worker, so it waits its turn like a chat answer). */
  const ask = async ({ messages, maxTokens, temperature, signal, onToken }) => {
    if (!scheduler?.hasBrain) throw Object.assign(new Error('no model is ready yet'), { code: 'no_model' });
    return scheduler.turn({ workerId: 'assistant', messages, signal, noRetry: true, options: { maxTokens, temperature, onToken } });
  };

  /* ---------- deep research ---------- */
  const researching = new Map();
  cmd('assist.research', async (d) => {
    const question = String(d.question || '').trim().slice(0, 2000);
    const verdict = checkContent(question, { kind: 'text' });
    if (verdict.blocked) return { blocked: true, rule: verdict.rule, text: verdict.message };
    const reqId = String(d.reqId || `rs${Date.now().toString(36)}`).slice(0, 64);
    const ctrl = new AbortController();
    researching.set(reqId, ctrl);
    const k = typeof knowledge === 'function' ? knowledge() : knowledge;
    const wiki = k && typeof k.search === 'function' ? {
      id: 'wiki',
      search: async (q) => {
        const { hits } = await k.search({ query: q, limit: 2 });
        const out = [];
        for (const h of (hits || []).slice(0, 2)) {
          try { const r = await k.read({ pack: h.pack, url: h.url, max: 2500 }); if (r.text) out.push({ title: `${r.title} (${r.packTitle})`, text: r.text }); } catch { /* next */ }
        }
        return out;
      }
    } : null;
    const web = d.web && typeof webSearch === 'function' ? { id: 'web', search: async (q) => ((await webSearch(q, { signal: ctrl.signal, max: 4 }))?.results || []).map((r) => ({ title: r.title, url: r.url, text: r.snippet })) } : null;
    try {
      return await runResearch({
        question, lang: d.lang || 'en', ask, signal: ctrl.signal, heading: typeof d.heading === 'string' ? d.heading.slice(0, 40) : undefined,
        sources: [filesSource(d.files), wiki, web],
        onStep: (s) => live('research.step', { reqId, ...s }),
        onToken: (t) => live('research.token', { reqId, text: t })
      });
    } catch (err) {
      if (ctrl.signal.aborted) return { stopped: true, text: '' };
      throw Object.assign(new Error(String(err?.message || err)), { code: err?.code || 'model_failed' });
    } finally { researching.delete(reqId); }
  });
  cmd('assist.research.stop', (d) => { const c = researching.get(String(d.reqId || '')); c?.abort(); return { stopped: !!c }; });

  /* ---------- reminders ---------- */
  const reminders = createReminders({
    home: config.home,
    live,
    log,
    run: async (r, signal) => {
      const notes = NOTES_WORDS.test(r.prompt) ? recentNotes(config.home) : '';
      const content = notes ? `${r.prompt}\n\nMy latest notes:\n${notes}` : r.prompt;
      if (chat?.send) {
        const res = await chat.send({ reqId: `rm-${r.id}-${Date.now().toString(36)}`, messages: [{ role: 'user', content }], lang: r.lang || undefined, effort: 'fast' });
        return res?.text || '';
      }
      const res = await ask({ messages: [{ role: 'user', content }], maxTokens: 800, temperature: 0.5, signal });
      return res?.text || '';
    }
  });
  cmd('reminders.list', () => ({ reminders: reminders.list() }));
  cmd('reminders.parse', (d) => {
    const text = String(d.text || '');
    const title = stripWhen(text);
    return { when: parseWhen(text), title, ask: wantsAnswer(title) };
  });
  cmd('reminders.add', (d) => ({ reminder: reminders.add(d) }));
  cmd('reminders.update', (d) => ({ reminder: reminders.update(d) }));
  cmd('reminders.remove', (d) => ({ removed: reminders.remove(String(d.id || '')) }));
  cmd('reminders.run', async (d) => ({ fired: await reminders.run(String(d.id || '')) }));

  return { reminders, close() { reminders.close(); for (const c of researching.values()) c.abort(); } };
}
