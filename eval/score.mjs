// Scorers of the offline eval sets (eval/sets/*.json). Pure, no model: every score is a number from 0 to 1.
//   math       the final number of the answer against the expected one
//   reasoning  the final answer line against the accepted spellings
//   writing-pt a rubric checked by rules (Portuguese, length, required ideas, paragraphs, dashes, filler, banned)
//   coding     the first JavaScript block run in the sandbox with the item's tests appended
//   sloppy     how many expected words the understood request contains
import fs from 'node:fs';
import { extractAnswer, normalizeAnswer } from '../src/chat/ttc.js';

export const SETS = ['math', 'reasoning', 'writing-pt', 'coding', 'sloppy'];

/** Loads a set file: { set, about, items }. */
export function loadSet(name, dir = new URL('./sets/', import.meta.url)) {
  return JSON.parse(fs.readFileSync(new URL(`${name}.json`, dir), 'utf8'));
}

/** Lower case, no accents, single spaces. */
export function fold(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

/** Drops a closed or open reasoning block the model wrote before its answer. */
export function stripThinking(text) {
  return String(text || '').replace(/<(think|thinking)>[\s\S]*?(<\/\1>|$)/gi, '').trim();
}

/** Numbers as the answer wrote them ("1.061,21", "1,061.21", "7,5") to a JS number, else NaN. */
export function toNumber(s) {
  const n = Number(normalizeAnswer(String(s)));
  return Number.isFinite(n) ? n : NaN;
}

/** Math: 1 when the final answer equals the expected number (0.01 or 0.1% tolerance). */
export function scoreMath(text, item) {
  const got = toNumber(extractAnswer(stripThinking(text)));
  if (!Number.isFinite(got)) return 0;
  const want = Number(item.answer);
  return Math.abs(got - want) <= Math.max(0.01, Math.abs(want) * 1e-3) ? 1 : 0;
}

/** Reasoning: 1 when the final answer (or the last line) is one of the accepted spellings. */
export function scoreReasoning(text, item) {
  const body = stripThinking(text);
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  const finalLine = body.match(/(?:final answer|resposta final|resposta|answer)\s*[:=]\s*(.+)$/im)?.[1] || lines[lines.length - 1] || '';
  const cands = [extractAnswer(body), finalLine].map((c) => fold(c).replace(/[*_`"'.!]+/g, '').trim());
  for (const acc of item.accept || []) {
    const a = fold(acc);
    const word = new RegExp(`(^|[^\\p{L}\\p{N}])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u');
    if (cands.some((c) => c === a || (c.length <= 60 && word.test(c)))) return 1;
  }
  return 0;
}

const PT_WORDS = /\b(o|a|os|as|um|uma|de|do|da|dos|das|que|para|com|em|no|na|nos|nas|por|se|e|é|não|mais|como|ao|sua|seu)\b/g;
const EN_WORDS = /\b(the|and|of|to|is|are|with|for|this|that|in|on|it|you)\b/g;
const FILLER = /^(claro|com certeza|certamente|ótima pergunta|otima pergunta|excelente pergunta|sure|certainly|great question|of course)\b/i;

/**
 * Writing: share of rubric checks passed; `checks` names each one for the report.
 * @returns {{ score: number, checks: Record<string, boolean> }}
 */
export function scoreWriting(text, item) {
  const body = stripThinking(text);
  const words = body.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const low = ` ${fold(body)} `;
  const pt = (low.match(PT_WORDS) || []).length;
  const en = (low.match(EN_WORDS) || []).length;
  const paragraphs = body.split(/\n\s*\n/).filter((p) => p.trim() && !/^#/.test(p.trim())).length;
  const checks = {
    portuguese: words.length > 0 && pt >= Math.max(2, en * 2),
    length: words.length >= (item.minWords || 0) && words.length <= (item.maxWords || Infinity),
    noDashes: !/[–—]/.test(body),
    noFiller: !FILLER.test(body.replace(/^[#>*\s]+/, ''))
  };
  if (item.paragraphs) checks.paragraphs = paragraphs === item.paragraphs;
  (item.ideas || []).forEach((group, i) => { checks[`idea${i + 1}`] = group.some((w) => low.includes(fold(w))); });
  if (item.banned) checks.banned = !item.banned.some((w) => new RegExp(`\\b${fold(w)}\\b`).test(low));
  const vals = Object.values(checks);
  return { score: vals.filter(Boolean).length / vals.length, checks };
}

/** The first JavaScript (or untagged) code block of an answer, else the whole text when it looks like code. */
export function firstCode(text) {
  const body = stripThinking(text);
  const m = body.match(/```(?:js|javascript|mjs|node|ts|typescript)?[ \t]*\n([\s\S]*?)```/i);
  if (m) return m[1];
  return /\bfunction\b|=>/.test(body) ? body : '';
}

/** The program the sandbox runs: the answer's code, then each test, then the count of passed tests. */
export function codeHarness(code, item) {
  const tests = JSON.stringify(item.tests || []);
  return `${code}\n;(() => {\n  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);\n  let pass = 0;\n  for (const [args, want] of ${tests}) {\n    try { if (eq(${item.fn}(...JSON.parse(JSON.stringify(args))), want)) pass++; } catch { /* a failed test */ }\n  }\n  console.log('__pass=' + pass);\n})();`;
}

/**
 * Coding: share of tests passed. runJs is src/assist/sandbox.js runSandboxed (or a fake in tests).
 * @param {string} text @param {object} item
 * @param {(code: string) => Promise<{ ok: boolean, result?: any, error?: string }>} runJs
 */
export async function scoreCode(text, item, runJs) {
  const code = firstCode(text);
  const n = (item.tests || []).length;
  if (!code.trim() || !n) return { score: 0, error: 'no code' };
  const r = await runJs(codeHarness(code, item));
  if (!r?.ok) return { score: 0, error: String(r?.error || 'error').slice(0, 200) };
  const pass = Number(String(r.output || '').match(/__pass=(\d+)/)?.[1]);
  return { score: Number.isFinite(pass) ? Math.max(0, Math.min(1, pass / n)) : 0 };
}

/** Sloppy prompts: share of expected words found (accent and case free, whole words; an array is any of). */
export function scoreSloppy(text, item) {
  const low = ` ${fold(text).replace(/[^\p{L}\p{N} ]+/gu, ' ')} `;
  const exp = item.expect || [];
  const hit = exp.filter((w) => [].concat(w).some((x) => low.includes(` ${fold(x)} `)));
  return { score: exp.length ? hit.length / exp.length : 0, missing: exp.filter((w) => !hit.includes(w)) };
}

/** The fields of a model brief that are filled (goal, audience, format, length, style, constraints). */
export function briefFields(brief) {
  const keys = ['goal', 'audience', 'format', 'length', 'style', 'constraints'];
  if (!brief || typeof brief !== 'object') return { filled: 0, of: keys.length };
  const filled = keys.filter((k) => { const v = brief[k]; return Array.isArray(v) ? v.length > 0 : !!String(v ?? '').trim(); }).length;
  return { filled, of: keys.length };
}

/** One answer of a set item to a number from 0 to 1 (and details for the report). */
export async function scoreItem(set, item, text, o = {}) {
  if (set === 'math') return { score: scoreMath(text, item) };
  if (set === 'reasoning') return { score: scoreReasoning(text, item) };
  if (set === 'writing-pt') return scoreWriting(text, item);
  if (set === 'coding') return scoreCode(text, item, o.runJs);
  if (set === 'sloppy') return scoreSloppy(text, item);
  throw new Error(`unknown set ${set}`);
}
