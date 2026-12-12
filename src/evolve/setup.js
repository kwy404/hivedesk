// How a version of the loop changes a model turn: per task type an extra instruction and examples in the
// system message, and routing settings (temperature, effort profile, reply limit). Pure, plus withEvolve(),
// which wraps the scheduler so the chat answer turns use the active version. The content hard blocks run
// before any of this (src/chat checks the message first), and nothing here can switch them off.

/** The task type of a request, from its words. */
export function taskTypeOf(text) {
  const s = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/```|\bfunction\b|\bcodigo\b|\bcode\b|\bjavascript\b|\bpython\b|\bscript\b|\bbug\b|\bfuncao\b/.test(s)) return 'code';
  if (/\d\s*[-+*/x^%]\s*\d|\bquanto (?:e|da|fica)\b|\bhow much\b|\bcalcul\w*|\bpercent\w*|\bporcent\w*|\bjuros\b|\binterest\b|\bequa\w*|\bsoma\b|\bmedia\b|\baverage\b/.test(s)) return 'math';
  if (/\b(?:escrev\w*|redacao|texto|email|e-mail|carta|resum\w*|write|essay|letter|summar\w*|rewrite|reescrev\w*)\b/.test(s)) return 'writing';
  if (/\b(?:o que e|quem foi|quando|onde fica|what is|who was|when did|where is|explain|explica\w*)\b/.test(s)) return 'facts';
  return 'chat';
}

/**
 * The messages of a turn with the version's instruction and examples for this task type.
 * @param {Array<{ role: string, content: any }>} messages
 * @param {string} taskType
 * @param {{ tasks?: Record<string, { instruction?: string, examples?: Array<{ q: string, a: string }> }> }} setup
 */
export function applySetup(messages, taskType, setup) {
  const t = setup?.tasks?.[taskType];
  if (!t || (!t.instruction && !t.examples?.length)) return messages;
  const extra = [
    t.instruction ? String(t.instruction) : '',
    ...(t.examples || []).slice(0, 3).map((e, i) => `Example ${i + 1}.\nQuestion: ${e.q}\nGood answer: ${e.a}`)
  ].filter(Boolean).join('\n\n');
  const list = messages.map((m) => ({ ...m }));
  const sys = list.findIndex((m) => m.role === 'system');
  if (sys >= 0 && typeof list[sys].content === 'string') list[sys].content = `${list[sys].content}\n\n${extra}`;
  else list.unshift({ role: 'system', content: extra });
  return list;
}

/** The routing settings of a version for a task type (only what it sets). */
export function routingFor(taskType, setup) {
  const r = setup?.tasks?.[taskType]?.routing || {};
  const out = {};
  if (Number.isFinite(r.temperature)) out.temperature = r.temperature;
  if (typeof r.profile === 'string') out.profile = r.profile;
  if (Number.isFinite(r.maxTokens)) out.maxTokens = r.maxTokens;
  return out;
}

/**
 * Wraps a scheduler: the chat's answer turns use the active version's setup for their task type. Other turns
 * (crew, titles, briefs, checks) are left alone. Returns a function that removes the wrap.
 * @param {{ turn: Function }} scheduler
 * @param {{ active: () => any, enabled: () => boolean }} o
 */
export function withEvolve(scheduler, o) {
  if (!scheduler || typeof scheduler.turn !== 'function') return () => {};
  const orig = scheduler.turn;
  scheduler.turn = function evolveTurn(req) {
    try {
      // the chat's answer turns run as worker 'assistant' (src/chat/index.js CHAT_WORKER); 'chat' is the older name
      if (req && (req.workerId === 'assistant' || req.workerId === 'chat') && (req.purpose || 'answer') === 'answer' && o.enabled()) {
        const setup = o.active();
        if (setup && Object.keys(setup.tasks || {}).length) {
          const lastUser = [...(req.messages || [])].reverse().find((m) => m.role === 'user');
          const type = taskTypeOf(typeof lastUser?.content === 'string' ? lastUser.content : '');
          if (setup.tasks[type]) {
            const r = routingFor(type, setup);
            req = { ...req, messages: applySetup(req.messages || [], type, setup), options: { ...(req.options || {}), ...(r.temperature != null ? { temperature: r.temperature } : {}), ...(r.maxTokens ? { maxTokens: r.maxTokens } : {}) } };
          }
        }
      }
    } catch { /* never break a turn */ }
    return orig.call(this, req);
  };
  return () => { if (scheduler.turn !== orig) scheduler.turn = orig; };
}
