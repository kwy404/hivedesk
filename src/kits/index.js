// The knowledge kits plug-in: one study mode per field (Medicina, Direito, Engenharias, Idiomas...), with its
// system prompt for the chat, suggested prompts, exam styles, templates, glossary and calculators, plus the
// kits the person creates with the chat model ("criar meu kit"). Bundled packs: src/kits/packs/*.json; the person's:
// <home>/kits/. Quizzes and flashcards of a kit go through the study plug-in (study.quiz.make, study.cards.add).
//
// Commands (the person at this computer only):
//   kits.list {}                         -> { categories, kits: packSummary[], hasModel }
//   kits.get { id }                      -> { kit, tools: toolSpec[] }
//   kits.tool { tool, input }            -> { tool, values, category?, warnings, notes }   (err.code bad_input: field, reason)
//   kits.prompt { id, flow? }            -> { system }   the text the kit adds to the chat's system prompt
//   kits.create { field, lang? }         the model writes a kit -> { kit, tries } (saved), or { refused, message, key }
//   kits.remove { id }                   -> { removed }  (the person's kits only)
// The chat: assist.send { kit: 'medicina' | { id, flow } } adds the kit to the system prompt (src/kits/prompt.js kitFor).
import { checkContent, refusalKey } from '../policy/content.js';
import { CATEGORIES } from './schema.js';
import { createKitStore } from './store.js';
import { generateKit } from './create.js';
import { kitSystemPrompt, setKitSource } from './prompt.js';
import { runTool, toolSpec, TOOLS } from './tools/index.js';

const PASS = ['bad_request', 'bad_input', 'bad_output', 'not_found', 'conflict', 'forbidden', 'unavailable', 'timeout'];

/** Wraps a handler: only the person at this computer, and errors with a plain code. */
function localOnly(type, fn) {
  return async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw Object.assign(new Error(`${type} is for the person at this computer`), { code: 'forbidden' });
    try {
      return await fn(d && typeof d === 'object' ? d : {});
    } catch (err) {
      const e = new Error(String(err?.message || err));
      e.code = PASS.includes(err?.code) ? err.code : 'internal';
      if (err?.field) { e.field = err.field; e.reason = err.reason; }
      throw e;
    }
  };
}

/**
 * @param {{ bus?: any, scheduler?: any, server: { command: Function, route?: Function }, config?: { home?: string, bundledDir?: string }, log?: (s: string) => void }} o
 * @returns {{ store: ReturnType<typeof createKitStore>, close: () => void }}
 */
export default function kitsPlugin({ bus, scheduler, server, config = {}, log } = {}) {
  const store = createKitStore({ home: config.home, bundledDir: config.bundledDir, log: log || (() => {}) });
  setKitSource(store);
  const ask = scheduler && typeof scheduler.turn === 'function'
    ? async ({ messages, schema, maxTokens, temperature, signal }) => {
      if (scheduler.hasBrain === false) throw Object.assign(new Error('no model is ready yet'), { code: 'unavailable' });
      return scheduler.turn({ workerId: 'chat', messages, signal, options: { maxTokens, temperature, schema } });
    }
    : null;
  const cmd = (type, fn) => server.command(type, localOnly(type, fn), { local: true });
  const kit = (id) => {
    const p = store.get(id);
    if (!p) throw Object.assign(new Error(`no kit "${String(id || '').slice(0, 60)}"`), { code: 'not_found' });
    return p;
  };

  cmd('kits.list', () => ({ categories: CATEGORIES, kits: store.list(), hasModel: !!ask && scheduler?.hasBrain !== false }));
  cmd('kits.get', (d) => {
    const p = kit(d.id);
    return { kit: p, tools: p.tools.filter((t) => TOOLS[t]).map(toolSpec) };
  });
  cmd('kits.tool', (d) => runTool(String(d.tool || ''), d.input && typeof d.input === 'object' ? d.input : {}));
  cmd('kits.prompt', (d) => ({ system: kitSystemPrompt(kit(d.id), { flow: d.flow }) }));
  cmd('kits.create', async (d) => {
    const field = String(d.field || '').trim().slice(0, 200);
    if (!field) throw Object.assign(new Error('name a field first'), { code: 'bad_request' });
    const c = checkContent(field, { kind: 'text' });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    if (!ask) throw Object.assign(new Error('no model is ready yet'), { code: 'unavailable' });
    bus?.live?.('kits.progress', { step: 'writing', field });
    const r = await generateKit({ ask, field, lang: d.lang, taken: (id) => store.has(id), freeId: (id) => store.freeId(id) });
    const saved = store.save(r.pack);
    bus?.live?.('kits.progress', { step: 'done', field, id: saved.id });
    return { kit: saved, tries: r.tries };
  });
  cmd('kits.remove', (d) => ({ removed: store.remove(d.id) }));

  return { store, close: () => setKitSource(null) };
}
