// A simulated student model for measuring test-time compute with no real model: it knows the expected answer of
// each eval item and answers right with a fixed chance per call (seeded, so runs repeat exactly), plays the judge,
// the critic, the reviser and the debater with fixed hit rates. It measures the machinery (does voting, judging,
// critique and debate turn a noisy model into better answers, at how many model passes), not a real model's
// quality. Real numbers need a real brain (eval/brains.mjs gguf: or openai:).
import { createFakeBrain } from '../src/brain/fake.js';
import { fold } from './score.mjs';

/** Chances of the simulated model. Reasoning on adds `reasoningBonus` to a first answer. */
export const SIM_DEFAULTS = Object.freeze({
  correct: { math: 0.55, reasoning: 0.6, coding: 0.5, 'writing-pt': 0.5 },
  reasoningBonus: 0.1, planBonus: 0.1, judgeHit: 0.8, criticHit: 0.7, criticFalseAlarm: 0.1, reviseFix: 0.75, debateFix: 0.7
});

/** Small seeded hash to a number in [0, 1). */
export function chance(...parts) {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// Reference solutions of the coding set (the "right" answers the simulated model writes).
const CODE = {
  isPalindrome: 'function isPalindrome(s) {\n  const t = String(s).toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");\n  return t === [...t].reverse().join("");\n}',
  fizz: 'function fizz(n) {\n  const out = [];\n  for (let i = 1; i <= n; i++) out.push(i % 15 === 0 ? "FizzBuzz" : i % 3 === 0 ? "Fizz" : i % 5 === 0 ? "Buzz" : i);\n  return out;\n}',
  median: 'function median(arr) {\n  if (!arr.length) return null;\n  const s = [...arr].sort((a, b) => a - b);\n  const m = s.length >> 1;\n  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;\n}',
  validaCPF: 'function validaCPF(cpf) {\n  const d = String(cpf).replace(/\\D/g, "");\n  if (d.length !== 11 || /^(\\d)\\1+$/.test(d)) return false;\n  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };\n  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);\n}',
  chunk: 'function chunk(arr, size) {\n  const out = [];\n  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));\n  return out;\n}',
  romanToInt: 'function romanToInt(s) {\n  const v = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };\n  let t = 0;\n  for (let i = 0; i < s.length; i++) t += v[s[i]] < (v[s[i + 1]] || 0) ? -v[s[i]] : v[s[i]];\n  return t;\n}',
  contaPalavras: 'function contaPalavras(texto) {\n  const out = {};\n  for (const w of String(texto).toLowerCase().replace(/[^\\p{L}\\p{N}\\s]/gu, "").split(/\\s+/).filter(Boolean)) out[w] = (out[w] || 0) + 1;\n  return out;\n}',
  flatten: 'function flatten(arr) {\n  const out = [];\n  for (const x of arr) Array.isArray(x) ? out.push(...flatten(x)) : out.push(x);\n  return out;\n}'
};

/** A wrong version of a reference: a logic slip on some items, a syntax error on others (the code run sees those). */
function wrongCode(fn, seed) {
  const ok = CODE[fn] || `function ${fn}() { return null; }`;
  return seed < 0.5 ? ok.replace(/\n}$/, '\n') : ok.replace(/return /, 'return void ');
}

const sentences = (ideas, n) => {
  const words = ideas.map((g) => g[0]);
  const base = [`O tema envolve ${words.slice(0, 2).join(' e ')} de um jeito direto.`];
  for (const w of words.slice(2)) base.push(`Também é importante falar de ${w} para que o texto fique completo.`);
  while (base.join(' ').split(/\s+/).length < n) base.push('Isso ajuda a entender o assunto com clareza e a lembrar dos pontos principais.');
  return base.join(' ');
};

/** The right and a wrong answer for an item of a set. */
export function answers(set, item, seed = 0) {
  if (set === 'math') {
    const off = [1, -1, 10, 2][Math.floor(seed * 4)];
    return { right: `Vamos por partes.\nFinal answer: ${item.answer}`, wrong: `Vamos por partes.\nFinal answer: ${Number(item.answer) + off}` };
  }
  if (set === 'reasoning') {
    const wrong = { r01: 'Ana', r02: 'domingo', r03: 'sim', r04: '0.10', r05: 'primeiro', r06: '40', r07: 'no', r08: '4', r09: '0', r10: 'iron', r11: '100', r12: '24' }[item.id] || 'nao sei';
    return { right: `Pensando passo a passo.\nFinal answer: ${item.accept[0]}`, wrong: `Pensando passo a passo.\nFinal answer: ${wrong}` };
  }
  if (set === 'coding') return { right: `\`\`\`js\n${CODE[item.fn]}\n\`\`\``, wrong: `\`\`\`js\n${wrongCode(item.fn, seed)}\n\`\`\`` };
  if (set === 'writing-pt') {
    const n = Math.max(item.minWords || 20, Math.min(item.maxWords || 120, (item.minWords || 20) + 20));
    const paras = item.paragraphs || 1;
    const body = (ideas) => {
      const t = sentences(ideas, n).split(/(?<=\.) /);
      if (paras < 2) return t.join(' ');
      const half = Math.ceil(t.length / 2);
      return `${t.slice(0, half).join(' ')}\n\n${t.slice(half).join(' ')}`;
    };
    // The weak draft opens with filler, uses a long dash and forgets the last idea.
    return { right: body(item.ideas || []), wrong: `Claro! ${body((item.ideas || []).slice(0, -1)).replace('. ', ' \u2014 ')}` };
  }
  return { right: 'ok', wrong: 'nao sei' };
}

/**
 * The simulated brain.
 * @param {{ items: Array<{ set: string, item: object }>, sim?: object, tokenDelayMs?: number }} o
 */
export function createSimulatedBrain(o) {
  const sim = { ...SIM_DEFAULTS, ...(o.sim || {}), correct: { ...SIM_DEFAULTS.correct, ...(o.sim?.correct || {}) } };
  const byQ = o.items.map((x) => ({ ...x, key: fold(x.item.q).slice(0, 60) }));
  const find = (text) => byQ.find((x) => fold(text).includes(x.key));
  const isRight = (set, item, text) => fold(text).includes(fold(answers(set, item).right));
  return createFakeBrain({
    model: 'simulated',
    tokenDelayMs: o.tokenDelayMs || 0,
    respond(messages, opts, n) {
      const sys = String(messages.find((m) => m.role === 'system')?.content || '');
      const user = String([...messages].reverse().find((m) => m.role === 'user')?.content || '');
      const all = messages.map((m) => m.content).join('\n');
      const hit = find(all);
      const r = chance(hit?.item.id || 'x', n, opts?.temperature ?? '');
      if (!hit) return 'ok';
      const { set, item } = hit;
      const a = answers(set, item, chance(item.id, n, 'w'));
      const base = sim.correct[set] ?? 0.5;
      if (/You judge answers/.test(sys)) {
        const cands = [...user.matchAll(/Candidate (\d+):\n"""\n([\s\S]*?)\n"""/g)].map((m) => ({ i: Number(m[1]), ok: isRight(set, item, m[2]) }));
        const good = cands.filter((c) => c.ok);
        const pick = good.length && r < sim.judgeHit ? good[Math.floor(chance(n, 'g') * good.length)] : cands[Math.floor(chance(n, 'p') * cands.length)];
        return JSON.stringify({ best: pick?.i || 1, why: 'simulated' });
      }
      if (/strict reviewer/.test(sys)) {
        const answer = user.split('Answer to review:\n')[1] || '';
        const wrong = !isRight(set, item, answer);
        const flag = wrong ? r < sim.criticHit : r < sim.criticFalseAlarm;
        return JSON.stringify(flag ? { ok: false, problems: ['the final answer is wrong'] } : { ok: true, problems: [] });
      }
      if (/Do not answer yet/.test(user)) return '1. Read the question.\n2. Work it out.\n3. Check the result.';
      if (/^Fix these problems/.test(user)) return r < sim.reviseFix ? a.right : a.wrong;
      if (/Another expert answered|Two experts answered/.test(user)) {
        const seen = isRight(set, item, user);
        return seen && r < sim.debateFix ? a.right : r < base ? a.right : a.wrong;
      }
      let p = base + (opts?.reasoning ? sim.reasoningBonus : 0) + (/Follow this plan/.test(user) ? sim.planBonus : 0);
      p = Math.min(0.97, p);
      return r < p ? a.right : a.wrong;
    }
  });
}
