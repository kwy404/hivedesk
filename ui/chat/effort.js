// The thinking effort of a chat turn: the five choices of the selector next to the input and the pure plan
// that turns a choice (and, for 'auto', the difficulty of the question) into what the engine does: which
// model, reasoning on or off and its token budget, tools, the self-check pass and verification rounds.
// Isomorphic, no imports: the engine (src/chat), the desktop UI and the Android web app share it.

/** The order of the selector and of the shortcut that cycles it. */
export const EFFORTS = ['auto', 'fast', 'balanced', 'think', 'max'];
export const DEFAULT_EFFORT = 'auto';

/** What each fixed effort does. maxTokens and budgets are caps, cut further to the context window. */
export const EFFORT_TABLE = Object.freeze({
  fast: { model: 'small', reasoning: false, budget: 0, tools: false, selfCheck: false, verify: 0, maxTokens: 1024, temperature: 0.6, expand: false },
  balanced: { model: 'large', reasoning: false, budget: 0, tools: true, selfCheck: false, verify: 0, maxTokens: 2048, temperature: 0.6, expand: true },
  think: { model: 'large', reasoning: true, budget: 2048, tools: true, selfCheck: true, verify: 1, maxTokens: 3072, temperature: 0.5, expand: true },
  max: { model: 'large', reasoning: true, budget: 8192, tools: true, selfCheck: true, verify: 2, maxTokens: 4096, temperature: 0.4, expand: true }
});

/** The valid effort, or the default. */
export function normalizeEffort(e) {
  return EFFORTS.includes(e) ? e : DEFAULT_EFFORT;
}

/** The next effort for the keyboard shortcut. */
export function nextEffort(e, dir = 1) {
  const i = EFFORTS.indexOf(normalizeEffort(e));
  return EFFORTS[(i + (dir < 0 ? EFFORTS.length - 1 : 1)) % EFFORTS.length];
}

const HARD_WORDS = /\b(passo a passo|step by step|demonstr|prove|provar|prova que|deduz|derive|deriv[ae]|integra[lr]|limite|otimiz|optimi[sz]|complexidade|algoritmo|algorithm|por que exatamente|justifique|justify|analise|analyze|analyse|compare .+ (e|and) |trade-?offs?|arquitetura|architecture|estrat[eé]gia|strategy|plano de neg[oó]cio|business plan|debug|depur|refator|refactor|race condition|deadlock|teorema|theorem|probabilidade|probability|estat[ií]stic|statistic|regress[aã]o|regression|hip[oó]tese|hypothesis|equa[cç][aã]o|equation|sistema linear|matriz|matrix|explique (detalhadamente|em detalhe|a fundo)|in depth|em profundidade|racioc[ií]nio|reasoning|l[oó]gica|logic puzzle|enigma|charada|quebra-cabe[cç]a)/i;
const MEDIUM_WORDS = /\b(explique|explain|resum[aoi]|summari[sz]e|escreva|write|reda[cç][aã]o|essay|texto sobre|artigo|article|crie|create|fa[cç]a um|faz (um|uma)|fazer (um|uma)|make a|traduz|translat|corrij|correct|revis[ae]|review|lista de|list of|como (fa[cç]o|funciona|fazer)|how (do|does|to)|diferen[cç]a entre|difference between|c[oó]digo|code|fun[cç][aã]o|function|script|planilha|spreadsheet|roteiro|plano de estudo|study plan)/i;
const SMALL_TALK = /^(oi+|ol[aá]|e a[ií]|opa|bom dia|boa tarde|boa noite|obrigad[oa]|valeu|vlw|tchau|ok+|blz|beleza|hi|hello|hey|thanks?( you)?|thx|bye|good (morning|afternoon|evening)|tudo bem\??|como vai\??|kk+|haha+|rs+)[\s!.?]*$/i;
const MATH = /(\d\s*[-+*/^x×÷=]\s*\d|\b\d+\s*%|√|∫|∑|\bsqrt\b|\braiz\b|\blog\s*\(|\bsen\s*\(|\bsin\s*\(|\bcos\s*\(|\bderivada\b|\bderivative\b|\bintegral\b|\bequa[cç][aã]o\b|\bequation\b|\bjuros\b|\binterest rate\b|\bporcentagem\b|\bpercent(age)?\b|\bm[eé]dia\b|\baverage\b|\bmean\b|\bdesvio padr[aã]o\b|\bstandard deviation\b|\bquanto (é|e|da|dá|custa|sobra|falta)\b|\bhow much\b|\bcalcul)/i;
const CODE = /(```|\bfunction\b|\bdef \w+\(|\bclass \w+|=>|;\s*$|\bconst \w+|\bimport \w+|\b(python|javascript|typescript|java|c\+\+|c#|rust|golang|sql|html|css|react|node|bash|powershell|regex)\b|\berro(r)? (no|in) (meu )?c[oó]digo\b|\bstack ?trace\b|\bexception\b|\bTraceback\b)/i;
const CURRENT = /\b(hoje|agora|atual(mente)?|[uú]ltim[oa]s? not[ií]cias?|news|latest|current(ly)?|pre[cç]o (do|da|de) |price of|cota[cç][aã]o|weather|previs[aã]o do tempo|placar|score of|quem ganhou|who won|20[2-9]\d)\b/i;
const LONG_OUTPUT = /\b(trabalho|monografia|tcc|relat[oó]rio|report|artigo|article|ensaio|essay|disserta|apostila|e-?book|cap[ií]tulo|chapter|plano completo|full plan|detalhad[oa]|detailed|com detalhes|in detail|com exemplos|with examples|complet[oa]|complete|\d{3,} palavras|\d{3,} words|\d+ p[aá]ginas|\d+ pages)\b/i;

/**
 * Cheap difficulty signals of a question (no model): length, math, code, "explain step by step" and the like.
 * @param {string} text the user message
 * @param {{ history?: Array<{ role: string, content: string }>, attachments?: number, task?: string }} [ctx]
 * @returns {{ level: 'easy'|'medium'|'hard', score: number, signals: string[] }}
 */
export function classify(text, ctx = {}) {
  const s = String(text || '').trim();
  const signals = [];
  let score = 0;
  if (!s) return { level: 'easy', score: 0, signals: ['empty'] };
  if (SMALL_TALK.test(s)) return { level: 'easy', score: 0, signals: ['smalltalk'] };
  const words = s.split(/\s+/).length;
  if (words > 120) { score += 2; signals.push('long'); } else if (words > 40) { score += 1; signals.push('medium_length'); }
  const hard = new Set((s.match(new RegExp(HARD_WORDS.source, 'gi')) || []).map((w) => w.toLowerCase()));
  if (hard.size) { score += 3 + Math.min(2, hard.size - 1); signals.push('hard_words'); }
  else if (MEDIUM_WORDS.test(s)) { score += 1; signals.push('task_words'); }
  if (MATH.test(s)) { score += 2; signals.push('math'); }
  if (CODE.test(s)) { score += 2; signals.push('code'); }
  if (LONG_OUTPUT.test(s)) { score += 1; signals.push('long_output'); }
  if (CURRENT.test(s)) signals.push('current_facts');
  const qs = (s.match(/\?/g) || []).length;
  if (qs >= 3) { score += 1; signals.push('many_questions'); }
  if (/\n\s*(\d+[.)]|[-*])\s+/.test(s) && words > 25) { score += 1; signals.push('structured'); }
  if ((ctx.attachments || 0) > 0) { score += 1; signals.push('attachments'); }
  if (['solve', 'redacao', 'code', 'essay'].includes(ctx.task)) { score += 2; signals.push(`task_${ctx.task}`); }
  else if (['explain', 'summarize', 'quiz', 'planner', 'slides', 'references', 'flashcards'].includes(ctx.task)) { score += 1; signals.push(`task_${ctx.task}`); }
  // A short follow up ("e o 3?", "por que?") in a hard conversation stays hard.
  const prev = [...(ctx.history || [])].reverse().find((m) => m.role === 'user' && m.content !== text);
  if (words <= 6 && prev && HARD_WORDS.test(prev.content || '')) { score += 2; signals.push('hard_thread'); }
  const level = score >= 4 ? 'hard' : score >= 2 ? 'medium' : 'easy';
  return { level, score, signals };
}

/**
 * The plan of one chat turn. Pure: the same input gives the same plan.
 * @param {{
 *   effort?: string,                 'auto'|'fast'|'balanced'|'think'|'max'
 *   text?: string,                   the user message (for 'auto' and the tool hints)
 *   history?: Array<{ role: string, content: string }>,
 *   attachments?: number, task?: string,
 *   ctx?: number,                    the context window of the model, tokens
 *   models?: { small?: boolean, large?: boolean, thinking?: boolean, draft?: boolean },
 *                                    what this machine has: a small fast model, a larger one, a model that can think, a draft
 *   maxTokens?: number               an explicit reply cap from the caller
 * }} input
 * @returns {TurnPlan}
 */
export function planTurn(input = {}) {
  const requested = normalizeEffort(input.effort);
  const text = String(input.text || '');
  const difficulty = classify(text, input);
  const reasons = [];
  let effort = requested;
  if (requested === 'auto') {
    effort = difficulty.level === 'hard' ? 'think' : difficulty.level === 'medium' ? 'balanced' : 'fast';
    reasons.push(`auto:${difficulty.level}`);
  }
  const base = EFFORT_TABLE[effort];
  const models = { small: true, large: true, thinking: true, draft: false, ...(input.models || {}) };
  const ctx = Math.max(2048, Number(input.ctx) || 8192);
  const plan = {
    requested, effort, difficulty: difficulty.level, signals: difficulty.signals,
    model: base.model,
    profile: 'chat',
    reasoning: base.reasoning,
    budget: base.budget,
    maxTokens: base.maxTokens,
    temperature: base.temperature,
    tools: base.tools,
    selfCheck: base.selfCheck,
    verify: base.verify,
    expand: base.expand,
    draft: !!models.draft,
    reasons
  };
  // 'auto' on an easy question that still needs a number: let the calculator answer it.
  if (requested === 'auto' && effort === 'fast' && difficulty.signals.includes('math')) { plan.tools = true; reasons.push('math_tools'); }
  // Current facts need sources: tools on at every effort but 'fast' chosen by hand.
  if (difficulty.signals.includes('current_facts') && !(requested === 'fast')) { plan.tools = true; reasons.push('current_facts'); }
  // Long documents want room to write.
  if (difficulty.signals.includes('long_output')) { plan.maxTokens = Math.max(plan.maxTokens, 4096); reasons.push('long_output'); }
  // What this machine has.
  if (plan.model === 'large' && !models.large) { plan.model = 'small'; reasons.push('no_large_model'); }
  if (plan.model === 'small' && !models.small) { plan.model = 'large'; reasons.push('no_small_model'); }
  if (plan.reasoning && !models.thinking) { plan.reasoning = false; plan.budget = 0; reasons.push('model_cannot_think'); }
  // The router profile: code and reasoning ask for a different model when automatic routing is on.
  plan.profile = plan.model === 'small' ? 'chat' : difficulty.signals.includes('code') || input.task === 'code' ? 'code' : plan.reasoning ? 'think' : 'write';
  // Fit the context window: reasoning plus answer at most half of it, the reasoning at most a third.
  const room = Math.floor(ctx / 2);
  if (input.maxTokens > 0) plan.maxTokens = Math.min(plan.maxTokens, Number(input.maxTokens));
  plan.budget = plan.reasoning ? Math.max(256, Math.min(plan.budget, Math.floor(ctx / 3))) : 0;
  plan.maxTokens = Math.max(256, Math.min(plan.maxTokens, room - (plan.reasoning ? Math.min(plan.budget, Math.floor(room / 2)) : 0)));
  if (plan.budget > room / 2 && plan.reasoning) { plan.budget = Math.floor(room / 2); reasons.push('small_context'); }
  return plan;
}

/**
 * @typedef {{
 *   requested: string, effort: 'fast'|'balanced'|'think'|'max', difficulty: 'easy'|'medium'|'hard', signals: string[],
 *   model: 'small'|'large', profile: 'chat'|'write'|'code'|'think',
 *   reasoning: boolean, budget: number, maxTokens: number, temperature: number,
 *   tools: boolean, selfCheck: boolean, verify: number, expand: boolean, draft: boolean, reasons: string[]
 * }} TurnPlan
 */

/** One line for logs and the debug panel: "think (auto:hard) large, thinking 2048, tools, check x1". */
export function describePlan(p) {
  if (!p) return '';
  const parts = [`${p.effort}${p.requested === 'auto' ? ` (auto:${p.difficulty})` : ''}`, p.model];
  if (p.reasoning) parts.push(`thinking ${p.budget}`);
  if (p.tools) parts.push('tools');
  if (p.selfCheck) parts.push(`check x${p.verify}`);
  return parts.join(', ');
}
