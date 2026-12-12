// Checks of a practice answer with tools, never with the model's own opinion:
//   calc      the final number of the answer against the calculator's value of an expression (src/assist/calc.js)
//   number    the final number against a known value
//   code      the first JavaScript block run in the sandbox (src/assist/sandbox.js) with unit tests appended
//   contains  every required word or phrase is in the answer (and no banned one)
//   source    every quoted sentence of the answer is in the local source text it was given
// Only answers that pass are kept as traces.
import { evaluate } from '../assist/calc.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

/** The last number of a text ("1.061,21" and "1,061.21" read as 1061.21). */
export function lastNumber(text) {
  const body = String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '');
  const m = body.match(/-?\d[\d.,]*/g);
  if (!m) return NaN;
  let s = m[m.length - 1].replace(/[.,]$/, '');
  if (/^\-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  return Number(s);
}

/** The first JavaScript code block (or the whole text when it is plainly code). */
export function firstCode(text) {
  const body = String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '');
  const m = body.match(/```(?:js|javascript|mjs|node)?[ \t]*\n([\s\S]*?)```/i);
  if (m) return m[1];
  return /\bfunction\b|=>/.test(body) ? body : '';
}

/** The program the sandbox runs: the code, each test, then the count of passed tests. */
export function harness(code, fn, tests) {
  const name = String(fn || '').replace(/[^\w$]/g, '');
  return `${code}\n;(() => {\n  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);\n  let pass = 0;\n  for (const [args, want] of ${JSON.stringify(tests || [])}) {\n    try { if (eq(${name}(...JSON.parse(JSON.stringify(args))), want)) pass++; } catch { /* a failed test */ }\n  }\n  console.log('__pass=' + pass);\n})();`;
}

const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 1e-3);

/**
 * Verifies one answer.
 * @param {string} answer
 * @param {{ kind: 'calc'|'number'|'code'|'contains'|'source', expr?: string, value?: number, fn?: string, tests?: any[], must?: string[], not?: string[], source?: string }} check
 * @param {{ runJs?: (code: string) => Promise<{ ok: boolean, output?: string, error?: string }> }} [tools]
 * @returns {Promise<{ ok: boolean, score: number, tool: string, why?: string }>}
 */
export async function verify(answer, check, tools = {}) {
  const kind = check?.kind;
  if (kind === 'calc' || kind === 'number') {
    let want;
    try { want = kind === 'calc' ? Number(evaluate(String(check.expr || ''))) : Number(check.value); } catch (err) { return { ok: false, score: 0, tool: 'calculator', why: `bad expression: ${err.message}` }; }
    if (!Number.isFinite(want)) return { ok: false, score: 0, tool: 'calculator', why: 'no expected value' };
    const got = lastNumber(answer);
    return near(got, want) ? { ok: true, score: 1, tool: 'calculator' } : { ok: false, score: 0, tool: 'calculator', why: `answer ${Number.isFinite(got) ? got : 'has no number'}, calculator ${want}` };
  }
  if (kind === 'code') {
    const code = firstCode(answer);
    const n = (check.tests || []).length;
    if (!code.trim() || !n || !check.fn) return { ok: false, score: 0, tool: 'tests', why: 'no code or no tests' };
    if (!tools.runJs) return { ok: false, score: 0, tool: 'tests', why: 'no sandbox' };
    const r = await tools.runJs(harness(code, check.fn, check.tests));
    if (!r?.ok) return { ok: false, score: 0, tool: 'tests', why: String(r?.error || 'error').slice(0, 160) };
    const pass = Number(String(r.output || '').match(/__pass=(\d+)/)?.[1]) || 0;
    return { ok: pass === n, score: pass / n, tool: 'tests', ...(pass === n ? {} : { why: `${pass} of ${n} tests passed` }) };
  }
  if (kind === 'contains') {
    const a = fold(answer);
    const must = (check.must || []).map(fold).filter(Boolean);
    const not = (check.not || []).map(fold).filter(Boolean);
    const hit = must.filter((w) => a.includes(w));
    const bad = not.filter((w) => a.includes(w));
    const score = must.length ? hit.length / must.length : 1;
    const ok = score === 1 && !bad.length;
    return { ok, score: bad.length ? 0 : score, tool: 'rules', ...(ok ? {} : { why: bad.length ? `says ${bad[0]}` : `misses ${must.filter((w) => !hit.includes(w)).slice(0, 3).join(', ')}` }) };
  }
  if (kind === 'source') {
    const src = fold(check.source);
    const quotes = [...String(answer || '').matchAll(/"([^"]{12,300})"/g)].map((m) => fold(m[1]));
    if (!quotes.length) return { ok: false, score: 0, tool: 'sources', why: 'no quote from the source' };
    const good = quotes.filter((q) => src.includes(q));
    return { ok: good.length === quotes.length, score: good.length / quotes.length, tool: 'sources', ...(good.length === quotes.length ? {} : { why: 'a quote is not in the source' }) };
  }
  return { ok: false, score: 0, tool: 'none', why: `no tool checks "${kind}"` };
}
