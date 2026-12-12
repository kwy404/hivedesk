// Test-time compute for the "Think more" and "Maximum" efforts: spend more local model turns to get a better
// answer from the same model. Strategies:
//   self_consistency  several independent reasoning paths, the majority final answer wins (tools break ties)
//   best_of_n         several candidates, a judge prompt picks the best (tool checked facts count)
//   plan_solve        a short plan of the steps first, then the solution that follows it
//   critic            draft, critique (JSON verdict), fix; repeated while the critic names concrete problems
//   debate            two answers that read each other and revise, then a judge writes the final answer
// and verification with tools: arithmetic in the answer is recomputed with the safe calculator, JavaScript
// code blocks are run in the sandbox (when the caller passes runJs).
// Pure apart from the turn function passed in; no node: imports, so the Android app can share it.
import { evaluate } from '../assist/calc.js';
import { looseJson } from '../assist/protocol.js';

/** How much each effort spends. Other efforts spend nothing extra. */
export const TTC_TABLE = Object.freeze({
  think: { samples: 3, rounds: 1, debate: false, budgetMs: 45_000 },
  max: { samples: 5, rounds: 2, debate: true, budgetMs: 90_000 }
});

/**
 * The time the extra passes of an effort may take (the first answer always finishes). On a slow computer
 * (a CPU only laptop, a virtual machine) five samples and two rounds used to take many minutes; past the budget
 * the strategy stops sampling and keeps the best answer it has.
 */
export function ttcBudgetMs(effort) {
  return TTC_TABLE[effort]?.budgetMs || 0;
}

export const STRATEGIES = ['none', 'self_consistency', 'best_of_n', 'plan_solve', 'critic', 'debate'];

/**
 * The strategy for a turn plan (src/chat/effort.js planTurn).
 * @param {{ effort: string, difficulty?: string, signals?: string[] }} plan
 * @param {{ task?: string }} [o]
 * @returns {{ name: string, n: number, rounds: number, verify: 'math'|'code'|null }}
 */
export function chooseStrategy(plan, o = {}) {
  const cfg = TTC_TABLE[plan?.effort];
  if (!cfg) return { name: 'none', n: 1, rounds: 0, verify: null };
  const sig = new Set(plan.signals || []);
  const task = o.task || '';
  const has = (...k) => k.some((x) => sig.has(x));
  if (has('smalltalk', 'empty')) return { name: 'none', n: 1, rounds: 0, verify: null };
  if (has('code', 'task_code') || task === 'code') return { name: 'critic', n: 1, rounds: cfg.rounds, verify: 'code' };
  if (has('math', 'task_solve') || task === 'solve') return { name: 'self_consistency', n: cfg.samples, rounds: 0, verify: 'math' };
  if (has('task_redacao', 'task_essay', 'long_output') || ['redacao', 'essay', 'formal'].includes(task)) return { name: 'critic', n: 1, rounds: cfg.rounds, verify: null };
  if (has('structured', 'many_questions')) return { name: 'plan_solve', n: 1, rounds: 0, verify: null };
  if (has('hard_words') && cfg.debate) return { name: 'debate', n: 2, rounds: 1, verify: null };
  if (has('hard_words')) return { name: 'plan_solve', n: 1, rounds: 0, verify: null };
  return { name: 'best_of_n', n: Math.max(2, Math.ceil(cfg.samples / 2)), rounds: 0, verify: null };
}

const FINAL_RE = /(?:final answer|resposta final|resultado final|respuesta final|r[eé]ponse finale|answer)\s*[:=]\s*(.+)$/im;

/**
 * The final answer of a text, normalized for voting: "Final answer: 42", \boxed{42}, "#### 42", else the
 * last number of the text, else its last line.
 * @param {string} text
 * @returns {string}
 */
export function extractAnswer(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  let a = '';
  const boxed = s.match(/\\boxed\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g);
  if (boxed) a = boxed[boxed.length - 1].replace(/^\\boxed\{|\}$/g, '');
  if (!a) { const m = s.match(FINAL_RE); if (m) a = m[1]; }
  if (!a) { const m = s.match(/####\s*(.+)$/m); if (m) a = m[1]; }
  if (!a) {
    const nums = s.match(/-?\d[\d.,]*(?:\s*%)?/g);
    a = nums ? nums[nums.length - 1] : s.split('\n').filter((l) => l.trim()).pop() || '';
  }
  return normalizeAnswer(a);
}

/** "R$ 1.234,50." and "1234.5" vote together; text answers compare case and accent free. */
export function normalizeAnswer(a) {
  let s = String(a || '').trim().replace(/\*\*/g, '').replace(/[.;]+$/, '').trim();
  const num = s.replace(/^[^\d-]*?(-?\d)/, '$1').replace(/\s*(%|[a-zA-Z$]+.*)$/, '');
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(num)) return String(Number(num.replace(/\./g, '').replace(',', '.')));
  if (/^-?\d+,\d+$/.test(num)) return String(Number(num.replace(',', '.')));
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(num)) return String(Number(num.replace(/,/g, '')));
  if (/^-?\d+(\.\d+)?$/.test(num)) return String(Number(num));
  s = s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
  return s.slice(0, 200);
}

/** Majority of answers: { answer, count, total, share, tie }. */
export function vote(answers) {
  const counts = new Map();
  for (const a of answers) if (a) counts.set(a, (counts.get(a) || 0) + 1);
  const sorted = [...counts.entries()].sort((x, y) => y[1] - x[1]);
  const total = answers.filter(Boolean).length;
  if (!sorted.length) return { answer: '', count: 0, total, share: 0, tie: false };
  const [answer, count] = sorted[0];
  return { answer, count, total, share: total ? count / total : 0, tie: sorted.length > 1 && sorted[1][1] === count };
}

/**
 * Recomputes "expression = value" lines of an answer with the safe calculator.
 * @returns {{ checked: number, wrong: Array<{ expr: string, said: string, real: string }> }}
 */
export function verifyMath(text) {
  const out = { checked: 0, wrong: [] };
  const re = /([-+*/^().\d\s×÷,]{3,}?)\s*=\s*(-?\d[\d.,]*)/g;
  for (const m of String(text || '').matchAll(re)) {
    const expr = m[1].trim();
    if (!/[-+*/^×÷]/.test(expr.replace(/^-/, '')) || !/\d/.test(expr)) continue;
    let real;
    try { real = evaluate(expr.replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2')); } catch { continue; }
    const v = typeof real === 'object' ? real.value : real;
    if (!Number.isFinite(v)) continue;
    const said = Number(normalizeAnswer(m[2]));
    if (!Number.isFinite(said)) continue;
    out.checked++;
    const tol = Math.max(1e-6, Math.abs(v) * 1e-3, 0.01);
    if (Math.abs(said - v) > tol) out.wrong.push({ expr, said: m[2], real: String(Math.round(v * 1e6) / 1e6) });
    if (out.checked >= 20) break;
  }
  return out;
}

/** The JavaScript code blocks of an answer. */
export function codeBlocks(text) {
  return [...String(text || '').matchAll(/```(js|javascript|mjs|node)?[ \t]*\n([\s\S]*?)```/gi)]
    .filter((m) => m[1] || /\b(const|let|function|console\.log|=>)\b/.test(m[2]))
    .map((m) => m[2]);
}

/** Runs the JavaScript blocks of an answer (runJs from src/assist/sandbox.js); the errors found. */
export async function verifyCode(text, runJs) {
  if (typeof runJs !== 'function') return { checked: 0, errors: [] };
  const errors = [];
  let checked = 0;
  for (const code of codeBlocks(text).slice(0, 3)) {
    if (/\b(require|import|process|fetch|document|window)\b/.test(code)) continue;
    checked++;
    try {
      const r = await runJs(code);
      if (!r?.ok) errors.push(String(r?.error || 'error').slice(0, 400));
    } catch (err) { errors.push(String(err?.message || err).slice(0, 400)); }
  }
  return { checked, errors };
}

/** Adds an instruction to the last user message (the cached prefix of the conversation stays the same). */
function withNote(messages, note) {
  const out = messages.map((m) => ({ ...m }));
  const i = out.map((m) => m.role).lastIndexOf('user');
  if (i >= 0) out[i] = { ...out[i], content: `${out[i].content}\n\n${note}` };
  else out.push({ role: 'user', content: note });
  return out;
}

function lastUser(messages) {
  const m = [...messages].reverse().find((x) => x.role === 'user');
  return String(m?.content || '');
}

const clip = (s, n) => (String(s || '').length > n ? `${String(s).slice(0, n)}\n[...]` : String(s || ''));

/**
 * Runs a strategy.
 * @param {{
 *   strategy: { name: string, n: number, rounds: number, verify: 'math'|'code'|null },
 *   turn: (messages: any[], o?: { temperature?: number, maxTokens?: number, reasoning?: boolean }) => Promise<{ text: string }>,
 *   messages: Array<{ role: string, content: string }>,
 *   temperature?: number, maxTokens?: number, signal?: AbortSignal,
 *   runJs?: (code: string) => Promise<{ ok: boolean, error?: string }>,
 *   onStep?: (s: { step: string, i?: number, n?: number, note?: string }) => void,
 *   onDraft?: (text: string) => void   every finished candidate answer (the caller keeps the latest for "answer now")
 *   budgetMs?: number   time for the whole strategy: no new pass starts when it would end past it (step 'longer' says the
 *                       computer is slow once, step 'cut' says the passes stopped early); the first answer always runs
 *   now?: () => number
 * }} o
 * @returns {Promise<{ text: string, strategy: string, calls: number, detail: object }>}
 */
export async function runStrategy(o) {
  const s = o.strategy || { name: 'none', n: 1, rounds: 0, verify: null };
  const step = (x) => { try { o.onStep?.(x); } catch { /* the UI is optional */ } };
  let calls = 0;
  const now = o.now || Date.now;
  const t0 = now();
  const budget = Number(o.budgetMs) > 0 ? Number(o.budgetMs) : 0;
  let callMs = 0;
  let warned = false;
  let cut = false;
  /** One more pass, as long as the average one so far, would end past the budget. */
  const late = () => {
    if (!budget || !calls) return false;
    const over = now() - t0 + callMs / calls > budget;
    if (over && !cut) { cut = true; step({ step: 'cut' }); }
    return over;
  };
  const call = async (msgs, opts = {}) => {
    if (o.signal?.aborted) throw Object.assign(new Error('stopped'), { code: 'aborted' });
    calls++;
    const started = now();
    const r = await o.turn(msgs, { temperature: o.temperature, maxTokens: o.maxTokens, ...opts });
    callMs += now() - started;
    // The first pass alone took a good part of the budget: say once that this computer thinks longer.
    if (budget && !warned && calls === 1 && callMs > budget / 4) { warned = true; step({ step: 'longer', note: `~${Math.max(1, Math.round(budget / 60_000))} min` }); }
    return String(r?.text ?? '');
  };
  /** Extra candidates are kept near the length of the first one (a sample that loops stops early). */
  const capFrom = (first) => (budget && first ? Math.min(o.maxTokens || Infinity, Math.max(256, Math.ceil((String(first).length / 3) * 1.5))) : undefined);
  /** A candidate answer (not a plan, critique or verdict). */
  const draft = async (msgs, opts) => {
    const text = await call(msgs, opts);
    if (text.trim()) { try { o.onDraft?.(text); } catch { /* optional */ } }
    return text;
  };
  const T = Number.isFinite(o.temperature) ? o.temperature : 0.5;
  const sample = (i) => Math.min(1.1, T + 0.15 + i * 0.05);
  const done = (text, detail) => ({ text, strategy: s.name, calls, detail });

  switch (s.name) {
    case 'self_consistency': {
      const note = 'Solve it step by step. End with one last line exactly like: "Final answer: <answer>".';
      const texts = [];
      for (let i = 0; i < s.n; i++) {
        if (i > 0 && late()) break;
        step({ step: 'sample', i: i + 1, n: s.n });
        const cap = i > 0 ? capFrom(texts[0]) : undefined;
        texts.push(await draft(withNote(o.messages, note), { temperature: i === 0 ? T : sample(i), ...(cap ? { maxTokens: cap } : {}) }));
        // Stop early when the first answers already agree (saves time on easy questions).
        if (i >= 1 && i + 1 < s.n) {
          const v = vote(texts.map(extractAnswer));
          if (v.count >= Math.floor(s.n / 2) + 1) break;
        }
      }
      const answers = texts.map(extractAnswer);
      let v = vote(answers);
      const checks = s.verify === 'math' ? texts.map(verifyMath) : texts.map(() => ({ checked: 0, wrong: [] }));
      let pick = -1;
      // Tool verification: candidates whose arithmetic is wrong lose their vote.
      const valid = answers.map((a, i) => (checks[i].wrong.length ? '' : a));
      const vv = vote(valid);
      if (vv.count && (vv.answer !== v.answer || v.tie)) { v = { ...vv, tie: vv.tie }; }
      if (v.tie && texts.length > 1 && !late()) {
        step({ step: 'judge' });
        pick = await judge(call, o.messages, texts, 'correctness of the final answer');
      }
      if (pick < 0) pick = answers.findIndex((a, i) => a === v.answer && !checks[i].wrong.length);
      if (pick < 0) pick = Math.max(0, answers.indexOf(v.answer));
      step({ step: 'vote', note: `${v.count}/${texts.length}` });
      return done(texts[pick], { answers, votes: v.count, of: texts.length, wrongMath: checks.map((c) => c.wrong.length) });
    }
    case 'best_of_n': {
      const texts = [];
      for (let i = 0; i < s.n; i++) {
        if (i > 0 && late()) break;
        step({ step: 'sample', i: i + 1, n: s.n });
        const cap = i > 0 ? capFrom(texts[0]) : undefined;
        texts.push(await draft(o.messages, { temperature: i === 0 ? T : sample(i), ...(cap ? { maxTokens: cap } : {}) }));
      }
      if (texts.length < 2 || late()) return done(texts[0], { picked: 0, of: texts.length, cut });
      step({ step: 'judge' });
      const pick = await judge(call, o.messages, texts, 'accuracy, completeness and clarity');
      return done(texts[Math.max(0, pick)], { picked: Math.max(0, pick), of: texts.length });
    }
    case 'plan_solve': {
      step({ step: 'plan' });
      const plan = await call(withNote(o.messages, 'Do not answer yet. Write only a short numbered plan (at most 6 steps) of how to answer this well. No preamble.'), { temperature: 0.3, maxTokens: 400 });
      step({ step: 'solve' });
      const text = await draft(withNote(o.messages, `Follow this plan (do not show it as a plan, just answer well):\n${clip(plan, 1500)}`));
      return done(text, { plan: clip(plan, 1500) });
    }
    case 'critic': {
      step({ step: 'draft' });
      let text = await draft(o.messages);
      const history = [];
      for (let r = 0; r < Math.max(1, s.rounds); r++) {
        if (late()) break;
        const tool = s.verify === 'code' ? await verifyCode(text, o.runJs) : s.verify === 'math' ? verifyMath(text) : null;
        const toolNotes = tool ? [...(tool.errors || []).map((e) => `Running the code failed: ${e}`), ...(tool.wrong || []).map((w) => `${w.expr} is ${w.real}, not ${w.said}`)] : [];
        step({ step: 'critique', i: r + 1, n: s.rounds });
        const verdictText = await call([
          { role: 'system', content: 'You are a strict reviewer. Reply with JSON only: {"ok": true|false, "problems": ["..."]}. List only concrete errors (wrong facts, wrong math, bugs, missing parts of the request, wrong language or format). No style nitpicks.' },
          { role: 'user', content: `Request:\n${clip(lastUser(o.messages), 4000)}\n\nAnswer to review:\n${clip(text, 8000)}${toolNotes.length ? `\n\nTool checks:\n${toolNotes.join('\n')}` : ''}` }
        ], { temperature: 0.1, maxTokens: 500, reasoning: false });
        const j = looseJson(String(verdictText).replace(/^[\s\S]*?(\{)/, '$1')) || {};
        const problems = [...toolNotes, ...(Array.isArray(j.problems) ? j.problems.map((p) => String(p).slice(0, 400)) : [])].slice(0, 8);
        history.push({ ok: !problems.length, problems });
        if (!problems.length || late()) break;
        step({ step: 'revise', i: r + 1, n: s.rounds });
        text = await draft([...o.messages, { role: 'assistant', content: clip(text, 8000) }, { role: 'user', content: `Fix these problems and write the whole corrected answer (only the answer, no comments about the fixes):\n- ${problems.join('\n- ')}` }]);
      }
      return done(text, { rounds: history });
    }
    case 'debate': {
      const views = ['', 'Consider the strongest alternative view before you settle.'];
      const first = [];
      for (let i = 0; i < 2; i++) {
        if (i > 0 && late()) return done(first[0], { rounds: 0, cut });
        step({ step: 'sample', i: i + 1, n: 2 });
        first.push(await draft(views[i] ? withNote(o.messages, views[i]) : o.messages, { temperature: i === 0 ? T : sample(1) }));
      }
      let cur = first;
      for (let r = 0; r < Math.max(1, s.rounds); r++) {
        if (late()) break;
        const next = [];
        for (let i = 0; i < 2; i++) {
          if (late()) break;
          step({ step: 'debate', i: i + 1, n: 2 });
          next.push(await draft(withNote(o.messages, `Another expert answered:\n"""\n${clip(cur[1 - i], 5000)}\n"""\nYour earlier answer:\n"""\n${clip(cur[i], 5000)}\n"""\nPoint out where they are right or wrong, then write your improved full answer.`)));
        }
        if (next.length === 2) cur = next;
      }
      if (late()) return done(cur[0], { rounds: s.rounds, cut });
      step({ step: 'judge' });
      const text = await draft(withNote(o.messages, `Two experts answered after debating:\nA:\n"""\n${clip(cur[0], 5000)}\n"""\nB:\n"""\n${clip(cur[1], 5000)}\n"""\nWrite the single best final answer for the person, keeping what is right in each. Do not mention the experts.`), { temperature: 0.3 });
      return done(text, { rounds: s.rounds });
    }
    default: {
      const text = await call(o.messages);
      return done(text, {});
    }
  }
}

/** Asks the model which candidate is best; the index, or -1 when the reply is unreadable. */
export async function judge(call, messages, texts, criterion) {
  const list = texts.map((t, i) => `Candidate ${i + 1}:\n"""\n${clip(t, 4000)}\n"""`).join('\n\n');
  const reply = await call([
    { role: 'system', content: `You judge answers by ${criterion}. Reply with JSON only: {"best": <candidate number>, "why": "<short>"}.` },
    { role: 'user', content: `Request:\n${clip(lastUser(messages), 3000)}\n\n${list}` }
  ], { temperature: 0, maxTokens: 200, reasoning: false });
  const j = looseJson(String(reply).replace(/^[\s\S]*?(\{)/, '$1'));
  const n = Number(j?.best ?? String(reply).match(/\d+/)?.[0]);
  return Number.isInteger(n) && n >= 1 && n <= texts.length ? n - 1 : -1;
}
