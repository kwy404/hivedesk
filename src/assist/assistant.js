// The assisted chat answer: everything that runs around the model turn of the everyday chat.
//   1. memory requests ("lembre que...", "esqueca que...") are stored or removed, style requests are learned;
//   2. a sloppy or short request is expanded into a brief (or one short question when truly ambiguous);
//   3. the system prompt gets what the assistant learned: memories, style, similar past feedback, the brief;
//   4. the person's knowledge base is searched up front (numbered sources) and is a tool too;
//   5. the tool loop (calculator, JS, documents, web) and the self-check pass run as the effort plan says;
//   6. the human writing style: a rule in the system prompt and the clean-up pass on the stream and the final text.
// The chat engine (src/chat/index.js) calls answer() for each turn when the learn plug-in is loaded.
import { runAssisted } from './run.js';
import { createToolset } from './tools.js';
import { combineToolsets } from '../mcp/chat-tools.js';
import { detectMemory, styleSignals } from '../learn/profile.js';
import { expandRequest, briefToPrompt } from '../learn/brief.js';
import { styleRule, humanizeStream, humanizeText } from '../style/humanize.js';

/**
 * @param {{
 *   profile: ReturnType<typeof import('../learn/profile.js').createProfile>,
 *   feedback: ReturnType<typeof import('../learn/feedback.js').createFeedback>,
 *   kb: ReturnType<typeof import('../learn/kb.js').createKb>,
 *   settings: () => { web?: 'on'|'off'|'auto', searxUrl?: string, memory?: boolean, learnStyle?: boolean, learnFeedback?: boolean, kbSearch?: boolean, brief?: boolean },
 *   fetch?: typeof fetch, runJs?: Function, toolset?: object
 * }} o
 */
export function createAssistant(o) {
  const settings = () => ({ memory: true, learnStyle: true, learnFeedback: true, kbSearch: true, brief: true, web: 'auto', humanize: true, emoji: false, ...(o.settings?.() || {}) });
  const kbFor = () => (settings().kbSearch !== false ? o.kb : null);
  const base = () => createToolset({ settings, kb: { search: (q, so) => kbFor()?.search(q, so) || [], get size() { return kbFor()?.size || 0; } }, fetch: o.fetch, runJs: o.runJs });
  // extra: more tools beside the built in ones (the MCP servers the person added), read when the answer starts
  const toolset = o.toolset || (o.extra ? combineToolsets(base(), lazyToolset(o.extra)) : base());

  /**
   * One answer.
   * @param {{
   *   turn: (messages: any[], o: { maxTokens?: number, temperature?: number, onToken?: Function, signal?: AbortSignal }) => Promise<{ text: string }>,
   *   messages: Array<{ role: string, content: string }>,   the fitted conversation, the system message first
   *   history?: Array<{ role: string, content: string, clarify?: boolean }>,   the whole conversation (for the brief)
   *   plan?: { tools?: boolean, selfCheck?: boolean, verify?: number, expand?: boolean, signals?: string[], maxTokens?: number, temperature?: number },
   *   mode?: string, lang?: string, chatId?: string, today?: string, brief?: object|null,
 *   ttc?: { name: string, run: Function },   test-time compute from the chat engine (src/chat/ttc.js), see src/assist/run.js
   *   onToken?: Function, onReset?: Function, onEvent?: Function, signal?: AbortSignal, maxTokens?: number, temperature?: number
   * }} a
   */
  async function answer(a) {
    const s = settings();
    const emit = (e) => { try { a.onEvent?.(e); } catch { /* the UI is optional */ } };
    const plan = a.plan || {};
    const msgs = a.messages.map((m) => ({ ...m }));
    const lastIdx = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = lastIdx >= 0 ? String(msgs[lastIdx].content || '') : '';
    const learned = { memory: null, style: [] };
    // 6. The writing style pass wraps the stream (the person sees clean text as it comes).
    const human = s.humanize !== false;
    const hopts = { emoji: s.emoji === true };
    const stream = human ? humanizeStream(a.onToken, hopts) : null;
    const onToken = stream ? (t) => stream.push(t) : a.onToken;
    const onReset = () => { stream?.reset(); a.onReset?.(); };
    const finish = (t) => { stream?.end(); return human ? humanizeText(t, hopts) : t; };

    // 1. Memory and style.
    const mem = s.memory !== false ? detectMemory(userText) : null;
    if (mem?.op === 'add') { try { learned.memory = { op: 'add', ...o.profile.add({ text: mem.text, kind: mem.kind, source: 'chat' }) }; } catch { /* full */ } }
    else if (mem?.op === 'forget') { const f = o.profile.forget(mem.text); learned.memory = f ? { op: 'forget', ...f } : { op: 'forget', missing: true, text: mem.text }; }
    if (learned.memory) emit({ type: 'memory', ...learned.memory });
    if (s.learnStyle !== false) learned.style = o.profile.learn(styleSignals(userText));
    if (learned.style.length) emit({ type: 'style', changed: learned.style, style: o.profile.style() });

    // 2. The brief (a brief edited by the person in the UI comes in a.brief and is used as is).
    const profileText = o.profile.forPrompt(userText).text;
    let brief = a.brief && typeof a.brief === 'object' ? a.brief : null;
    let fixes = [];
    if (!brief && s.brief !== false && plan.expand !== false && userText) {
      emit({ type: 'brief', phase: 'start' });
      const ex = await expandRequest({ turn: a.turn, text: userText, mode: a.mode, lang: a.lang, history: (a.history || []).slice(0, -1), profile: profileText, today: a.today, signal: a.signal });
      fixes = ex.fixes;
      if (ex.question) {
        emit({ type: 'brief', phase: 'question', question: ex.question, brief: ex.brief });
        onToken?.(ex.question);
        return { text: finish(ex.question), clarify: true, brief: ex.brief, fixes, sources: [], toolCalls: [], check: { rounds: 0, revised: false, problems: [] }, learned };
      }
      brief = ex.brief;
      emit({ type: 'brief', phase: 'done', brief, fixes });
      if (!brief && ex.normalized !== userText && lastIdx >= 0) msgs[lastIdx].content = `${userText}\n\n(Read as: ${ex.normalized})`;
    }

    // 3. The system prompt additions.
    const fb = s.learnFeedback !== false ? o.feedback.guidance(userText) : { text: '', ids: [] };
    const extra = [profileText, fb.text, briefToPrompt(brief), human ? styleRule(hopts) : ''].filter(Boolean).join('\n\n');
    if (extra) {
      if (msgs[0]?.role === 'system') msgs[0].content = `${msgs[0].content}\n\n${extra}`;
      else msgs.unshift({ role: 'system', content: extra });
    }

    // 4. Documents up front: only clear matches, so unrelated chats do not get noise.
    const kb = kbFor();
    const pre = kb && kb.size && userText ? kb.search(brief?.request || userText, { limit: 3 }).filter((h) => h.score >= 2.5 || (h.coverage >= 0.6 && h.score > 0.3)) : [];
    const sources = pre.map((h) => ({ kind: 'doc', title: h.doc, doc: h.doc, page: h.page, text: h.text }));
    if (sources.length) emit({ type: 'sources', phase: 'found', count: sources.length });

    // 5. Tools and self-check.
    const runPlan = {
      tools: plan.tools === true,
      selfCheck: plan.selfCheck === true,
      rounds: plan.verify ?? (plan.selfCheck ? 1 : 0),
      web: Array.isArray(plan.signals) && plan.signals.includes('current_facts')
    };
    const r = await runAssisted({
      turn: a.turn, messages: msgs, plan: runPlan, toolset, sources, ...(a.ttc ? { ttc: a.ttc } : {}),
      onToken, onReset, onEvent: emit, signal: a.signal,
      maxTokens: a.maxTokens ?? plan.maxTokens, temperature: a.temperature ?? plan.temperature
    });
    return { ...r, text: finish(r.text), brief, fixes, learned, examples: fb.ids };
  }

  /**
   * What the assistant learned that fits a request, for the answers that do not go through answer() (the fast
   * plan of the chat engine): the memories and style, and the feedback on similar past requests. Read only.
   * @param {string} text the person's request
   * @returns {{ text: string, memories: string[], examples: string[] }}
   */
  function context(text) {
    const s = settings();
    const p = s.memory !== false ? o.profile.forPrompt(String(text || '')) : { text: '', memories: [] };
    const fb = s.learnFeedback !== false ? o.feedback.guidance(String(text || '')) : { text: '', ids: [] };
    return { text: [p.text, fb.text].filter(Boolean).join('\n\n'), memories: p.memories || [], examples: fb.ids };
  }

  return { answer, context, toolset };
}

/** A toolset made on first use (the MCP plug-in may load after the assistant). */
function lazyToolset(get) {
  const cur = () => { try { return get() || null; } catch { return null; } };
  return {
    list: (plan) => cur()?.list(plan) || [],
    run: (call, ctx) => cur()?.run(call, ctx) ?? Promise.resolve({ error: true, text: 'This tool is not available now.' })
  };
}
