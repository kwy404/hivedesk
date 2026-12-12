// Self-generated practice: tasks in the person's own areas, solved with high effort and checked with tools.
// The model writes each task together with the check a tool can run (a calculator expression, unit tests, the
// words a good answer must have); a few tasks per area also come from fixed generators, so a small model
// still gets checkable practice. Only answers that pass their check become traces.
import { verify } from './verify.js';
import { applySetup, routingFor } from './setup.js';

/** The schema of the tasks the model writes. */
export const PRACTICE_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          area: { type: 'string' },
          type: { type: 'string', enum: ['math', 'code', 'writing', 'facts'] },
          prompt: { type: 'string' },
          check: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['calc', 'code', 'contains'] },
              expr: { type: 'string' },
              fn: { type: 'string' },
              tests: { type: 'array', items: { type: 'array' } },
              must: { type: 'array', items: { type: 'string' } }
            },
            required: ['kind']
          }
        },
        required: ['area', 'type', 'prompt', 'check']
      }
    }
  },
  required: ['tasks']
};

/** A small deterministic generator (seeded), so practice exists even when the model writes no usable task. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/**
 * Practice tasks that need no model to write: percentages, interest and unit prices for math; small
 * functions with tests for code.
 * @param {number} n
 * @param {{ seed?: number, areas?: string[] }} [o]
 */
export function builtinPractice(n, o = {}) {
  const r = seeded(o.seed ?? Date.now());
  const pick = (a) => a[Math.floor(r() * a.length)];
  const out = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 2 === 0 ? 'math' : 'code';
    if (kind === 'math') {
      const a = 50 + Math.floor(r() * 950);
      const p = pick([5, 8, 10, 12, 15, 20, 25]);
      const m = pick([2, 3, 4, 6, 12]);
      const v = pick([
        { prompt: `A product costs ${a} and gets a ${p}% discount. What is the new price?`, expr: `${a}*(1-${p}/100)` },
        { prompt: `${a} grows ${p}% per month, compounded, for ${m} months. What is the final value? Round to 2 decimals.`, expr: `${a}*(1+${p}/100)^${m}` },
        { prompt: `${m} people split a bill of ${a} and add a ${p}% tip. How much does each person pay?`, expr: `${a}*(1+${p}/100)/${m}` }
      ]);
      out.push({ id: `b${i}`, area: o.areas?.[0] || 'math', type: 'math', prompt: v.prompt, check: { kind: 'calc', expr: v.expr }, builtin: true });
    } else {
      const v = pick([
        { fn: 'clamp', prompt: 'Write a JavaScript function clamp(x, lo, hi) that limits x to the range lo..hi. Reply with one js code block.', tests: [[[5, 0, 10], 5], [[-1, 0, 10], 0], [[11, 0, 10], 10]] },
        { fn: 'countVowels', prompt: 'Write a JavaScript function countVowels(s) that counts a, e, i, o, u in s (any case). Reply with one js code block.', tests: [[['Hello'], 2], [['AEIOU'], 5], [['xyz'], 0]] },
        { fn: 'unique', prompt: 'Write a JavaScript function unique(arr) that returns the items of arr without repeats, in first seen order. Reply with one js code block.', tests: [[[[1, 2, 1, 3]], [1, 2, 3]], [[[]], []], [[['a', 'a']], ['a']]] },
        { fn: 'sumDigits', prompt: 'Write a JavaScript function sumDigits(n) that returns the sum of the decimal digits of a non negative integer n. Reply with one js code block.', tests: [[[123], 6], [[0], 0], [[9999], 36]] }
      ]);
      out.push({ id: `b${i}`, area: o.areas?.[1] || o.areas?.[0] || 'code', type: 'code', prompt: v.prompt, check: { kind: 'code', fn: v.fn, tests: v.tests }, builtin: true });
    }
  }
  return out;
}

/**
 * Asks the model for practice tasks in the person's areas.
 * @param {{ turn: Function, areas: string[], count: number, samples?: string[], meter?: any, signal?: AbortSignal }} o
 */
export async function writePractice(o) {
  if (!o.areas?.length || o.count < 1) return [];
  o.meter?.turn();
  const r = await o.turn({
    workerId: 'evolve', purpose: 'practice', noRetry: true, signal: o.signal,
    messages: [
      { role: 'system', content: 'You write short practice tasks with a check a tool can run. For math give a calculator expression (only numbers, + - * / ^ and parentheses) whose value is the answer. For code give a JavaScript function name and tests as [[args], expected] pairs. For writing or facts give 2 to 4 words a correct answer must contain. Reply with JSON only.' },
      { role: 'user', content: `Areas: ${o.areas.join(', ')}.\n${o.samples?.length ? `Things the person asked before (for the level and topics):\n${o.samples.slice(0, 6).map((s) => `- ${String(s).slice(0, 200)}`).join('\n')}\n` : ''}Write ${o.count} tasks.` }
    ],
    options: { schema: PRACTICE_SCHEMA, maxTokens: 1600, temperature: 0.7 }
  });
  const list = Array.isArray(r?.json?.tasks) ? r.json.tasks : [];
  return list.slice(0, o.count).filter((t) => t && t.prompt && t.check?.kind && (t.check.kind !== 'calc' || /^[\d\s.+\-*/^()]+$/.test(String(t.check.expr || ''))))
    .map((t, i) => ({ id: `m${i}`, area: String(t.area || o.areas[0]).slice(0, 40), type: t.type, prompt: String(t.prompt).slice(0, 1200), check: t.check }));
}

/**
 * Solves one task with high effort (the strongest profile, a plan first) and checks it.
 * @param {{ task: object, turn: Function, runJs?: Function, setup?: object, meter?: any, signal?: AbortSignal }} o
 */
export async function solveAndCheck(o) {
  const t = o.task;
  o.meter?.turn();
  const end = t.type === 'math' ? ' Work it out step by step, then end with the line "Answer: <number>".' : t.type === 'code' ? '' : '';
  let messages = [{ role: 'system', content: `Solve the task carefully.${end}` }, { role: 'user', content: t.prompt }];
  if (o.setup) messages = applySetup(messages, t.type, o.setup);
  const route = o.setup ? routingFor(t.type, o.setup) : {};
  let answer = '';
  try {
    const r = await o.turn({ workerId: 'evolve', purpose: 'solve', noRetry: true, signal: o.signal, messages, options: { maxTokens: route.maxTokens || 1200, temperature: route.temperature ?? 0.2, profile: route.profile || 'think' } });
    answer = String(r?.text || '');
  } catch (err) {
    if (err?.code === 'off' || err?.code === 'cap') throw err;
    return { task: t, answer: '', check: { ok: false, score: 0, tool: 'none', why: 'the model failed' } };
  }
  const check = await verify(answer, t.check, { runJs: o.runJs });
  return { task: t, answer, check };
}

/**
 * One practice round: write tasks, solve them, keep the verified traces.
 * @returns {Promise<{ tasks: number, kept: Array<{ area, type, prompt, answer, tool }>, failed: Array<{ area, type, why }> }>}
 */
export async function practiceRound(o) {
  const n = Math.max(1, o.count || 6);
  let tasks = [];
  try { tasks = await writePractice({ ...o, count: Math.ceil(n / 2) }); } catch (err) { if (err?.code === 'off' || err?.code === 'cap') throw err; tasks = []; }
  tasks = [...tasks, ...builtinPractice(n - tasks.length, { seed: o.seed, areas: o.areas })];
  const kept = [];
  const failed = [];
  for (const task of tasks) {
    const r = await solveAndCheck({ ...o, task });
    if (r.check.ok) kept.push({ area: task.area, type: task.type, prompt: task.prompt, answer: r.answer, tool: r.check.tool, check: task.check });
    else failed.push({ area: task.area, type: task.type, why: r.check.why || 'failed' });
  }
  return { tasks: tasks.length, kept, failed };
}
