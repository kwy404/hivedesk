// Test-time compute: the strategy per effort and question, answer extraction and voting, tool verification of
// math and code, each strategy over a scripted model, and the chat engine running it for "Think more" and
// "Maximum" (steps on the reasoning line, the picked answer streamed, "answer now" keeping the best draft).
import { describe, it, expect } from 'vitest';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import { createChat, ttcLabel } from '../../src/chat/index.js';
import { planTurn } from '../../src/chat/effort.js';
import { chooseStrategy, extractAnswer, normalizeAnswer, vote, verifyMath, verifyCode, codeBlocks, runStrategy, judge } from '../../src/chat/ttc.js';
import { runAssisted } from '../../src/assist/run.js';

const plan = (effort, text, task) => planTurn({ effort, text, task });

describe('strategy choice', () => {
  it('spends nothing extra below Think more', () => {
    for (const e of ['fast', 'balanced']) expect(chooseStrategy(plan(e, 'quanto e 17 * 23?')).name).toBe('none');
  });
  it('picks by the kind of question', () => {
    expect(chooseStrategy(plan('think', 'quanto e 17 * 23?')).name).toBe('self_consistency');
    expect(chooseStrategy(plan('think', 'escreva uma funcao em javascript que inverte uma string')).name).toBe('critic');
    expect(chooseStrategy(plan('think', 'escreva uma redacao completa sobre o meio ambiente')).name).toBe('critic');
    expect(chooseStrategy(plan('max', 'Compare as estrategias de investimento e analise os trade-offs')).name).toBe('debate');
    expect(chooseStrategy(plan('think', 'Compare as estrategias de investimento e analise os trade-offs')).name).toBe('plan_solve');
    expect(chooseStrategy(plan('think', 'me conta uma curiosidade sobre polvos')).name).toBe('best_of_n');
    expect(chooseStrategy(plan('max', 'oi')).name).toBe('none');
  });
  it('spends more on Maximum than on Think more', () => {
    const t = chooseStrategy(plan('think', 'quanto e 17 * 23?'));
    const m = chooseStrategy(plan('max', 'quanto e 17 * 23?'));
    expect(m.n).toBeGreaterThan(t.n);
  });
});

describe('answers and votes', () => {
  it('reads the final answer in several notations', () => {
    expect(extractAnswer('passos...\nFinal answer: 391')).toBe('391');
    expect(extractAnswer('logo \\boxed{12}')).toBe('12');
    expect(extractAnswer('#### 7')).toBe('7');
    expect(extractAnswer('Resposta final: R$ 1.234,50.')).toBe('1234.5');
    expect(extractAnswer('so the total is 1,234.5 dollars')).toBe('1234.5');
    expect(extractAnswer('Resposta final: Brasília')).toBe('brasilia');
  });
  it('normalizes numbers in Brazilian and English notation alike', () => {
    expect(normalizeAnswer('3,5')).toBe(normalizeAnswer('3.5'));
  });
  it('counts a majority and flags ties', () => {
    expect(vote(['4', '4', '5'])).toMatchObject({ answer: '4', count: 2, total: 3, tie: false });
    expect(vote(['4', '5']).tie).toBe(true);
    expect(vote(['', '']).count).toBe(0);
  });
});

describe('tool verification', () => {
  it('recomputes arithmetic in an answer', () => {
    const ok = verifyMath('17 * 23 = 391');
    expect(ok.checked).toBe(1);
    expect(ok.wrong).toEqual([]);
    const bad = verifyMath('17 * 23 = 401');
    expect(bad.wrong[0]).toMatchObject({ said: '401', real: '391' });
  });
  it('ignores lines without an operation', () => {
    expect(verifyMath('x = 5 e 2024 = ano').checked).toBe(0);
  });
  it('runs JavaScript blocks and reports errors', async () => {
    const text = 'Codigo:\n```js\nconst a = 1;\nnope();\n```\nOutro:\n```python\nprint(1)\n```';
    expect(codeBlocks(text)).toHaveLength(1);
    const runJs = async (code) => (code.includes('nope') ? { ok: false, error: 'ReferenceError: nope is not defined' } : { ok: true });
    const r = await verifyCode(text, runJs);
    expect(r).toEqual({ checked: 1, errors: ['ReferenceError: nope is not defined'] });
    expect(await verifyCode(text)).toEqual({ checked: 0, errors: [] });
  });
});

/** A scripted turn: answer(messages, opts, n) returns the text. */
function scripted(answer) {
  const seen = [];
  return { seen, turn: async (m, opts) => { seen.push({ m, opts }); return { text: answer(m, opts, seen.length - 1) }; } };
}
const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'quanto e 17 * 23?' }];

describe('strategies', () => {
  it('self-consistency stops early when the first answers agree', async () => {
    const s = scripted(() => '17 * 23 = 391\nFinal answer: 391');
    const r = await runStrategy({ strategy: { name: 'self_consistency', n: 5, rounds: 0, verify: 'math' }, turn: s.turn, messages: msgs });
    expect(r.calls).toBe(3);
    expect(r.detail.votes).toBe(3);
    expect(r.text).toMatch(/391/);
  });
  it('self-consistency drops candidates with wrong arithmetic', async () => {
    const outs = ['17 * 23 = 401\nFinal answer: 401', '17 * 23 = 391\nFinal answer: 391', '17 * 23 = 401\nFinal answer: 401'];
    const s = scripted((m, o, n) => outs[n]);
    const r = await runStrategy({ strategy: { name: 'self_consistency', n: 3, rounds: 0, verify: 'math' }, turn: s.turn, messages: msgs });
    expect(r.text).toMatch(/391/);
    expect(r.detail.wrongMath).toEqual([1, 0, 1]);
  });
  it('self-consistency asks a judge on a tie', async () => {
    const outs = ['Final answer: 3', 'Final answer: 4', '{"best": 2}'];
    const s = scripted((m, o, n) => outs[n]);
    const r = await runStrategy({ strategy: { name: 'self_consistency', n: 2, rounds: 0, verify: null }, turn: s.turn, messages: msgs });
    expect(r.text).toBe('Final answer: 4');
    expect(r.calls).toBe(3);
  });
  it('best-of-N samples with rising temperature and keeps the judged best', async () => {
    const s = scripted((m, o, n) => (n < 3 ? `candidato ${n + 1}` : 'the best is {"best": 3, "why": "clear"}'));
    const r = await runStrategy({ strategy: { name: 'best_of_n', n: 3, rounds: 0, verify: null }, turn: s.turn, messages: msgs, temperature: 0.5 });
    expect(r.text).toBe('candidato 3');
    expect(s.seen[1].opts.temperature).toBeGreaterThan(s.seen[0].opts.temperature);
    expect(s.seen[3].opts.reasoning).toBe(false);
  });
  it('best-of-N keeps the first candidate when the judge reply is unreadable', async () => {
    const s = scripted((m, o, n) => (n < 2 ? `c${n}` : 'nao sei'));
    const r = await runStrategy({ strategy: { name: 'best_of_n', n: 2, rounds: 0, verify: null }, turn: s.turn, messages: msgs });
    expect(r.text).toBe('c0');
  });
  it('plan-then-solve passes the plan to the solving turn', async () => {
    const s = scripted((m, o, n) => (n === 0 ? '1. ler\n2. calcular' : 'resposta'));
    const r = await runStrategy({ strategy: { name: 'plan_solve', n: 1, rounds: 0, verify: null }, turn: s.turn, messages: msgs });
    expect(r.text).toBe('resposta');
    expect(s.seen[1].m.at(-1).content).toMatch(/2\. calcular/);
  });
  it('critic revises with the problems the code run found and stops when the critic is happy', async () => {
    const outs = ['```js\nnope();\n```', '{"ok": false, "problems": []}', '```js\nconsole.log(1);\n```', '{"ok": true, "problems": []}'];
    const s = scripted((m, o, n) => outs[n]);
    const runJs = async (code) => (code.includes('nope') ? { ok: false, error: 'ReferenceError' } : { ok: true });
    const drafts = [];
    const r = await runStrategy({ strategy: { name: 'critic', n: 1, rounds: 2, verify: 'code' }, turn: s.turn, messages: msgs, runJs, onDraft: (t) => drafts.push(t) });
    expect(r.text).toMatch(/console\.log/);
    expect(s.seen[1].m[1].content).toMatch(/Running the code failed: ReferenceError/);
    expect(s.seen[2].m.at(-1).content).toMatch(/ReferenceError/);
    expect(r.detail.rounds).toEqual([{ ok: false, problems: ['Running the code failed: ReferenceError'] }, { ok: true, problems: [] }]);
    expect(drafts).toHaveLength(2);
  });
  it('debate runs two views, a round of replies and a judge', async () => {
    const s = scripted((m, o, n) => `v${n}`);
    const steps = [];
    const r = await runStrategy({ strategy: { name: 'debate', n: 2, rounds: 1, verify: null }, turn: s.turn, messages: msgs, onStep: (x) => steps.push(x.step) });
    expect(r.calls).toBe(5);
    expect(r.text).toBe('v4');
    expect(s.seen[2].m.at(-1).content).toMatch(/v1/);
    expect(steps).toEqual(['sample', 'sample', 'debate', 'debate', 'judge']);
  });
  it('stops when the signal is aborted', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(runStrategy({ strategy: { name: 'best_of_n', n: 2 }, turn: async () => ({ text: 'x' }), messages: msgs, signal: ctrl.signal })).rejects.toThrow(/stopped/);
  });
  it('the judge reads a bare number', async () => {
    expect(await judge(async () => 'Candidate 2', msgs, ['a', 'b'], 'x')).toBe(1);
    expect(await judge(async () => '{"best": 9}', msgs, ['a', 'b'], 'x')).toBe(-1);
  });
});

function setup(respond, chatOpts = {}) {
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  const brain = createFakeBrain({ respond });
  scheduler.addBrain(brain);
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  const chat = createChat({ bus, scheduler, ctxSize: () => 8192, ...chatOpts });
  return { brain, chat, live };
}

describe('the chat engine with test-time compute', () => {
  it('Think more on a math question samples, votes and streams the picked answer', async () => {
    const { chat, live, brain } = setup(() => '17 * 23 = 391\nFinal answer: 391');
    const r = await chat.send({ reqId: 'm1', effort: 'think', lang: 'pt-BR', messages: [{ role: 'user', content: 'quanto e 17 * 23?' }] });
    expect(r.ttc.strategy).toBe('self_consistency');
    expect(brain.calls.length).toBe(r.ttc.calls);
    expect(r.ttc.calls).toBeGreaterThan(1);
    expect(r.text).toMatch(/391/);
    expect(live.filter((f) => f.type === 'assist.token').map((f) => f.data.text).join('')).toBe(r.text);
    expect(r.thought).toMatch(/tentativa 1\/3/);
    expect(r.stats.ttcCalls).toBe(r.ttc.calls);
    expect(live.some((f) => f.type === 'assist.event' && f.data.type === 'ttc')).toBe(true);
  });
  it('Balanced makes one model call', async () => {
    const { chat, brain } = setup(() => '391');
    const r = await chat.send({ effort: 'balanced', messages: [{ role: 'user', content: 'quanto e 17 * 23?' }] });
    expect(brain.calls.length).toBe(1);
    expect(r.ttc).toBeUndefined();
  });
  it('the setting can turn it off', async () => {
    const { chat, brain } = setup(() => '391', { ttc: () => false });
    await chat.send({ effort: 'max', messages: [{ role: 'user', content: 'quanto e 17 * 23?' }] });
    expect(brain.calls.length).toBe(1);
  });
  it('hands the strategy to the assisted runner, which uses it for the answer', async () => {
    let got = null;
    let listed = 0;
    const assisted = async (a) => {
      got = a;
      return runAssisted({ turn: a.turn, messages: a.messages, plan: a.plan, toolset: { list: () => { listed++; return [{ name: 'calc' }]; }, run: async () => ({ text: '' }) }, ttc: a.ttc, onToken: a.onToken });
    };
    const { chat, brain } = setup(() => 'Final answer: 391', { assisted });
    const r = await chat.send({ effort: 'think', messages: [{ role: 'user', content: 'quanto e 17 * 23?' }] });
    expect(got.ttc.name).toBe('self_consistency');
    expect(got.plan.selfCheck).toBe(false);
    expect(r.text).toMatch(/391/);
    expect(brain.calls.length).toBeGreaterThan(1);
    expect(listed).toBe(0);
  });
  it('questions about current facts keep the tool loop', async () => {
    let got = null;
    const assisted = async (a) => { got = a; return { text: 'ok' }; };
    const { chat } = setup(() => 'ok', { assisted });
    await chat.send({ effort: 'think', messages: [{ role: 'user', content: 'qual a cotacao do dolar hoje?' }] });
    expect(got.ttc).toBeUndefined();
  });
  it('answer now during the attempts keeps the latest whole candidate', async () => {
    let n = 0;
    const bus = new EventBus();
    const scheduler = new Scheduler(bus);
    scheduler.addBrain(createFakeBrain({ respond: () => (n++ === 0 ? 'primeira: Final answer: 391' : `<think>${'pensando. '.repeat(60)}</think>x`), tokenDelayMs: 15 }));
    const chat = createChat({ bus, scheduler, ctxSize: () => 8192 });
    const p = chat.send({ reqId: 'a1', effort: 'think', messages: [{ role: 'user', content: 'quanto e 17 * 23?' }] });
    await new Promise((r) => setTimeout(r, 200));
    expect(chat.answerNow('a1')).toBe(true);
    const r = await p;
    expect(r.answeredNow).toBe(true);
    expect(r.text).toBe('primeira: Final answer: 391');
  });
  it('labels the steps in the language of the chat', () => {
    expect(ttcLabel({ step: 'sample', i: 2, n: 3 }, 'pt-BR')).toBe('tentativa 2/3');
    expect(ttcLabel({ step: 'judge' }, 'de')).toBe('Antworten vergleichen');
    expect(ttcLabel({ step: 'judge' }, 'xx')).toBe('comparing the answers');
  });
});
