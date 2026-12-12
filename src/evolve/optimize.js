// Prompt and strategy optimization per task type, by measured scores (in the spirit of DSPy): candidate
// setups are built from instruction variants, examples taken from verified traces and routing settings; each
// is scored on the held out eval items of that task type with the same tool checks as practice; the best one
// is promoted only when it beats the active setup by a margin, otherwise every candidate is recorded as
// rejected with its score.
import { guardChange } from './limits.js';
import { solveAndCheck } from './practice.js';

/** Instruction variants per task type (the search space; examples and routing multiply it). */
export const INSTRUCTIONS = Object.freeze({
  math: [
    'Solve step by step. Check the arithmetic once. End with the line "Answer: <number>".',
    'First write the formula, then put the numbers in, then compute. End with "Answer: <number>" rounded to 2 decimals when needed.'
  ],
  code: [
    'Reply with exactly one ```js code block that defines the function. No explanation outside the block.',
    'Think about edge cases (empty input, zero, repeats) before writing. Reply with one ```js code block only.'
  ],
  writing: [
    'Answer in short plain paragraphs. Cover every point the request names, in order.',
    'Start with the main point in one sentence, then give the details as a short list.'
  ],
  facts: [
    'Answer in two to four sentences with the key names and numbers. Say when you are not sure.',
    'Give the direct answer first, then one sentence of context.'
  ]
});

export const MARGIN = 0.02;

/**
 * The candidate changes for one task type.
 * @param {string} type
 * @param {{ traces?: Array<{ type: string, prompt: string, answer: string }>, current?: any, max?: number }} [o]
 * @returns {Array<{ kind: string, taskType: string, set: object }>}
 */
export function candidates(type, o = {}) {
  const out = [];
  const examples = (o.traces || []).filter((t) => t.type === type && t.answer && t.answer.length < 1200).slice(-2).map((t) => ({ q: t.prompt, a: t.answer }));
  for (const instruction of INSTRUCTIONS[type] || []) {
    out.push({ kind: 'prompt', taskType: type, set: { instruction } });
    if (examples.length) out.push({ kind: 'prompt', taskType: type, set: { instruction, examples } });
  }
  out.push({ kind: 'routing', taskType: type, set: { temperature: 0.1 } });
  out.push({ kind: 'routing', taskType: type, set: { effort: 'think', profile: 'think' } });
  const ok = [];
  for (const c of out) { try { ok.push(guardChange(c)); } catch { /* a candidate outside the limits is never tried */ } }
  return ok.slice(0, o.max ?? 6);
}

/** The setup with one change applied (a copy). */
export function withChange(setup, change) {
  const s = JSON.parse(JSON.stringify(setup || { tasks: {} }));
  s.tasks ||= {};
  const t = { ...(s.tasks[change.taskType] || {}) };
  if (change.kind === 'prompt') {
    if (change.set.instruction != null) t.instruction = change.set.instruction;
    if (change.set.examples) t.examples = change.set.examples;
  } else if (change.kind === 'routing') {
    t.routing = { ...(t.routing || {}) };
    for (const k of ['temperature', 'profile', 'maxTokens']) if (change.set[k] != null) t.routing[k] = change.set[k];
  } else if (change.kind === 'adapter') {
    s.adapter = change.set.id ?? null;
    return s;
  }
  s.tasks[change.taskType] = t;
  return s;
}

/**
 * Mean score of a setup on eval items (each item: { type, prompt, check }).
 * @param {{ setup: object, items: any[], turn: Function, runJs?: Function, meter?: any, signal?: AbortSignal }} o
 */
export async function scoreSetup(o) {
  if (!o.items.length) return { score: 0, n: 0 };
  let sum = 0;
  for (const task of o.items) {
    const r = await solveAndCheck({ task, turn: o.turn, runJs: o.runJs, setup: o.setup, meter: o.meter, signal: o.signal });
    sum += r.check.score || 0;
  }
  return { score: Math.round((sum / o.items.length) * 1000) / 1000, n: o.items.length };
}

/**
 * Optimizes one task type: scores the active setup and the candidates, keeps the best when it is better.
 * @param {{ type: string, store: any, items: any[], turn: Function, runJs?: Function, traces?: any[], meter?: any, signal?: AbortSignal, max?: number }} o
 * @returns {Promise<{ type: string, before: number, best: { change: object, score: number } | null, promoted: string | null, tried: number }>}
 */
export async function optimizeType(o) {
  const items = o.items.filter((i) => i.type === o.type);
  if (!items.length) return { type: o.type, before: 0, best: null, promoted: null, tried: 0 };
  const active = o.store.active();
  const before = (await scoreSetup({ setup: active, items, turn: o.turn, runJs: o.runJs, meter: o.meter, signal: o.signal })).score;
  o.store.point(o.type, before);
  let best = null;
  const tried = [];
  for (const change of candidates(o.type, { traces: o.traces, max: o.max })) {
    const setup = withChange(active, change);
    const { score } = await scoreSetup({ setup, items, turn: o.turn, runJs: o.runJs, meter: o.meter, signal: o.signal });
    tried.push({ change, score, setup });
    if (!best || score > best.score) best = { change, score, setup };
  }
  for (const t of tried) {
    if (t === best && best.score > before + MARGIN) continue;
    o.store.reject({ change: t.change, scores: { [o.type]: { before, after: t.score } }, why: t.score > before + MARGIN ? `another candidate scored higher (${best.score})` : `scored ${t.score} against ${before} now; a change must gain at least ${MARGIN}` });
  }
  if (best && best.score > before + MARGIN) {
    const id = o.store.promote({ setup: best.setup, change: best.change, scores: { [o.type]: { before, after: best.score } }, note: `${o.type}: ${before} to ${best.score}` });
    o.store.point(o.type, best.score, id);
    return { type: o.type, before, best: { change: best.change, score: best.score }, promoted: id, tried: tried.length };
  }
  return { type: o.type, before, best: best ? { change: best.change, score: best.score } : null, promoted: null, tried: tried.length };
}
