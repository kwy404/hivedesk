// Thinking in the everyday chat: the effort plan frames, reasoning streamed apart (inline <think> text),
// "answer now" cutting the reasoning short, the speed numbers of a turn, the per turn router profile and
// the incremental markdown blocks of the window.
import { describe, it, expect } from 'vitest';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import { createChat, thinkingModel, answerNowMessages, turnStats } from '../../src/chat/index.js';
import { createThinkSplitter, splitThinking } from '../../ui/chat/think.js';
import { splitBlocks, createStreamRenderer } from '../../ui/chat/stream-render.js';
import { PROFILES } from '../../src/brain/catalog/router.js';

function setup(respond, brainOpts = {}, chatOpts = {}) {
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  const brain = createFakeBrain({ respond, ...brainOpts });
  scheduler.addBrain(brain);
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  const chat = createChat({ bus, scheduler, ctxSize: () => 8192, ...chatOpts });
  return { bus, scheduler, brain, chat, live };
}

const ask = (content) => [{ role: 'user', content }];

describe('think splitter', () => {
  it('separates an inline <think> block from the answer while it streams', () => {
    const s = createThinkSplitter();
    const parts = ['<thi', 'nk>Primeiro, 2+2', ' = 4.</th', 'ink>\n\nA resposta', ' e 4.'];
    let thought = '';
    let text = '';
    for (const p of parts) { const r = s.push(p); thought += r.thought; text += r.text; }
    const e = s.end();
    thought += e.thought;
    text += e.text;
    expect(thought).toBe('Primeiro, 2+2 = 4.');
    expect(text).toBe('A resposta e 4.');
  });

  it('passes a plain answer through untouched', () => {
    expect(splitThinking('Oi! Tudo bem?')).toEqual({ thought: '', text: 'Oi! Tudo bem?' });
  });

  it('keeps a thought that never closed (cut by the token limit)', () => {
    expect(splitThinking('<thinking>longo raciocinio')).toEqual({ thought: 'longo raciocinio', text: '' });
  });

  it('does not treat a tag in the middle of the answer as reasoning', () => {
    expect(splitThinking('Use a tag <think> no HTML').text).toBe('Use a tag <think> no HTML');
  });
});

describe('effort and thinking in the chat engine', () => {
  it('sends the plan of the turn and passes profile, reasoning and the cache key to the model', async () => {
    const seen = [];
    const { chat, live } = setup((m, opts) => { seen.push(opts); return 'ok'; }, {}, { models: () => ({ thinking: true }) });
    const r = await chat.send({ reqId: 'p1', convId: 'c1', effort: 'think', messages: ask('Prove que a raiz de 2 e irracional, passo a passo.') });
    const plan = live.find((f) => f.type === 'assist.plan')?.data;
    expect(plan.effort).toBe('think');
    expect(plan.summary).toMatch(/think/);
    expect(r.plan.effort).toBe('think');
    expect(seen[0].profile).toBe('think');
    expect(seen[0].cacheKey).toBe('chat:c1');
    expect(seen[0].reasoning).toBe(r.plan.reasoning);
  });

  it('auto picks fast for small talk and does not think', async () => {
    const seen = [];
    const { chat } = setup((m, opts) => { seen.push(opts); return 'Oi!'; });
    const r = await chat.send({ messages: ask('oi'), effort: 'auto' });
    expect(r.plan.effort).toBe('fast');
    expect(r.plan.reasoning).toBe(false);
    expect(seen[0].profile).toBe('chat');
  });

  it('streams an inline reasoning trace apart and returns it with its time', async () => {
    let t = 0;
    const { chat, live } = setup(() => '<think>Vou somar 2 e 2.</think>A resposta e 4.', {}, { clock: () => (t += 10), ttc: () => false });
    const r = await chat.send({ reqId: 't1', effort: 'think', messages: ask('quanto e 2+2?') });
    expect(r.text).toBe('A resposta e 4.');
    expect(r.thought).toBe('Vou somar 2 e 2.');
    expect(r.thoughtMs).toBeGreaterThan(0);
    const thought = live.filter((f) => f.type === 'assist.thought').map((f) => f.data.text).join('');
    expect(thought).toBe('Vou somar 2 e 2.');
    const streamed = live.filter((f) => f.type === 'assist.token').map((f) => f.data.text).join('');
    expect(streamed).toBe('A resposta e 4.');
    const phases = live.filter((f) => f.type === 'assist.phase').map((f) => f.data.phase);
    expect(phases).toEqual(['thinking', 'answering']);
  });

  it('answer now cuts the reasoning and answers from what was thought, without thinking again', async () => {
    const calls = [];
    const { chat, live } = setup((m, opts, n) => {
      calls.push({ n, reasoning: opts.reasoning, last: m[m.length - 1].content });
      return n === 0 ? `<think>${'pensando sobre o problema. '.repeat(40)}</think>nunca chega` : 'Resposta direta: 42.';
    }, { tokenDelayMs: 15 });
    const p = chat.send({ reqId: 'n1', effort: 'max', messages: ask('Qual o sentido da vida? Explique a fundo.') });
    await new Promise((r) => setTimeout(r, 60));
    expect(chat.answerNow('n1')).toBe(true);
    const r = await p;
    expect(r.answeredNow).toBe(true);
    expect(r.text).toBe('Resposta direta: 42.');
    expect(r.thought).toMatch(/pensando/);
    expect(calls[1].reasoning).toBe(false);
    expect(calls[1].last).toMatch(/Give the final answer now/);
    expect(live.some((f) => f.type === 'assist.phase' && f.data.cut)).toBe(true);
  });

  it('answer now is refused when the turn is not thinking', async () => {
    const { chat } = setup(() => 'ok');
    expect(chat.answerNow('nope')).toBe(false);
  });

  it('reports speed numbers of the turn', async () => {
    const { chat, live } = setup(() => 'Uma resposta curta para medir.');
    const r = await chat.send({ reqId: 's1', messages: ask('oi') });
    expect(r.stats.ttftMs).not.toBeNull();
    expect(r.stats.tokens).toBeGreaterThan(0);
    expect(live.some((f) => f.type === 'assist.stats' && f.data.reqId === 's1')).toBe(true);
  });

  it('plan() shows what Auto would do without running a turn', () => {
    const { chat, brain } = setup(() => 'never');
    const p = chat.plan({ effort: 'auto', text: 'Derive a formula de Bhaskara passo a passo e prove.' });
    expect(p.effort).toBe('think');
    expect(brain.calls.length).toBe(0);
  });

  it('warm() is a no op when the brain cannot warm, and asks the brain when it can', async () => {
    const { chat, scheduler } = setup(() => 'ok');
    expect(await chat.warm({ convId: 'c', messages: ask('oi') })).toEqual({ warmed: false });
    const slot = [...scheduler.brains.values()][0];
    let got = null;
    slot.brain.warm = async (msgs, o) => { got = { msgs, o }; return true; };
    expect(await chat.warm({ convId: 'c9', messages: ask('oi') })).toEqual({ warmed: true });
    expect(got.o.cacheKey).toBe('chat:c9');
    expect(got.msgs[0].role).toBe('system');
  });
});

describe('helpers', () => {
  it('knows which model families think', () => {
    expect(thinkingModel('Qwen3-8B-Q4_K_M.gguf')).toBe(true);
    expect(thinkingModel('DeepSeek-R1-Distill-Qwen-7B')).toBe(true);
    expect(thinkingModel('gemma-4-e4b')).toBe(true);
    expect(thinkingModel('Qwen3-Coder-30B')).toBe(false);
    expect(thinkingModel('llama-3.2-3b')).toBe(false);
  });

  it('answer now messages add the reasoning to the last question only', () => {
    const msgs = [{ role: 'system', content: 's' }, { role: 'user', content: 'q1' }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'q2' }];
    const out = answerNowMessages(msgs, 'pensei X');
    expect(out[1].content).toBe('q1');
    expect(out[3].content).toMatch(/^q2[\s\S]*pensei X[\s\S]*final answer now/);
    expect(msgs[3].content).toBe('q2');
  });

  it('turn stats: time to first token and tokens per second', () => {
    const s = turnStats({ started: 1000, first: 1500, end: 3500, completionTokens: 41, text: 'x' });
    expect(s.ttftMs).toBe(500);
    expect(s.tps).toBe(20);
    expect(s.totalMs).toBe(2500);
    expect(turnStats({ started: 0, first: 0, end: 10, text: '' }).ttftMs).toBeNull();
  });

  it('the router has a think profile for hard questions', () => {
    expect(PROFILES.think.task).toBe('reasoning');
  });
});

describe('incremental markdown', () => {
  it('splits at blank lines but keeps code fences and display math whole', () => {
    const md = 'Um paragrafo.\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n$$\nx^2\n\ny\n$$\n\nFim';
    expect(splitBlocks(md)).toEqual(['Um paragrafo.', '```js\nconst a = 1;\n\nconst b = 2;\n```', '$$\nx^2\n\ny\n$$', 'Fim']);
  });

  it('an open fence is the growing block', () => {
    expect(splitBlocks('Texto\n\n```py\nprint(1)')).toEqual(['Texto', '```py\nprint(1)']);
  });

  it('renders only new and changed blocks', () => {
    const nodes = [];
    const doc = { createElement: () => { const n = { className: '', innerHTML: '', remove() { nodes.splice(nodes.indexOf(n), 1); } }; return n; } };
    const root = { ownerDocument: doc, append: (n) => nodes.push(n), replaceChildren: () => { nodes.length = 0; } };
    const renders = [];
    const r = createStreamRenderer(root, (md, growing) => { renders.push(md); return `<p>${md}${growing ? '|' : ''}</p>`; });
    expect(r.update('Ola')).toBe(1);
    expect(r.update('Ola mundo.\n\nSegundo')).toBe(2);
    const first = nodes[0];
    expect(r.update('Ola mundo.\n\nSegundo paragrafo')).toBe(1);
    expect(nodes[0]).toBe(first);
    expect(nodes[1].innerHTML).toBe('<p>Segundo paragrafo|</p>');
    expect(r.update('Ola mundo.\n\nSegundo paragrafo')).toBe(0);
    expect(renders.length).toBe(4);
  });
});
