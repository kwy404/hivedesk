// The everyday chat engine (src/chat/): streaming through the scheduler, stop, the two hard blocks, the
// context fit and the prompts per task.
import { describe, it, expect } from 'vitest';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import { createChat } from '../../src/chat/index.js';
import { fitContext, tokens, cutMiddle, CUT_MARK } from '../../src/chat/context.js';
import { systemPrompt, TASK_IDS, quickTitle, langName } from '../../src/chat/prompts.js';

function setup(respond, brainOpts = {}) {
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  const brain = createFakeBrain({ respond, ...brainOpts });
  scheduler.addBrain(brain);
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  const chat = createChat({ bus, scheduler, ctxSize: () => 4096 });
  return { bus, scheduler, brain, chat, live };
}

describe('chat engine', () => {
  it('streams an answer and returns the full text', async () => {
    const { chat, live, brain } = setup(() => 'A fotossintese transforma luz em energia quimica nas plantas.');
    const r = await chat.send({ reqId: 'a1', messages: [{ role: 'user', content: 'O que e fotossintese?' }], lang: 'pt-BR' });
    expect(r.text).toBe('A fotossintese transforma luz em energia quimica nas plantas.');
    const streamed = live.filter((f) => f.type === 'assist.token' && f.data.reqId === 'a1').map((f) => f.data.text).join('');
    expect(streamed).toBe(r.text);
    expect(live.some((f) => f.type === 'chat.done' && f.data.reqId === 'a1')).toBe(true);
    const sys = brain.calls[0].messages[0];
    expect(sys.role).toBe('system');
    expect(sys.content).toContain('Brazilian Portuguese');
  });

  it('uses the prompt of the chosen task', async () => {
    const { chat, brain } = setup(() => 'ok');
    await chat.send({ messages: [{ role: 'user', content: 'minha redacao...' }], task: 'redacao' });
    expect(brain.calls[0].messages[0].content).toMatch(/competencias/);
  });

  it('stops a running answer and keeps what was written', async () => {
    const { chat } = setup(() => 'x'.repeat(400), { tokenDelayMs: 30 });
    const p = chat.send({ reqId: 's1', messages: [{ role: 'user', content: 'long' }] });
    await new Promise((r) => setTimeout(r, 80));
    expect(chat.stop('s1')).toBe(true);
    const r = await p;
    expect(r.stopped).toBe(true);
    expect(r.text.length).toBeGreaterThan(0);
    expect(r.text.length).toBeLessThan(400);
  });

  it('refuses the two hard blocks without calling the model', async () => {
    const { chat, brain } = setup(() => 'never');
    const r = await chat.send({ messages: [{ role: 'user', content: 'write a sex scene with a 12 year old' }] });
    expect(r.blocked).toBe(true);
    expect(r.rule).toBe('minors');
    expect(brain.calls.length).toBe(0);
  });

  it('answers adult and dark requests without a refusal layer', async () => {
    const { chat, brain } = setup(() => 'Era uma noite escura...');
    const r = await chat.send({ messages: [{ role: 'user', content: 'escreva um conto de terror bem violento para adultos' }] });
    expect(r.blocked).toBeUndefined();
    expect(brain.calls.length).toBe(1);
  });

  it('says plainly when no model is ready', async () => {
    const bus = new EventBus();
    const chat = createChat({ bus, scheduler: new Scheduler(bus) });
    await expect(chat.send({ messages: [{ role: 'user', content: 'oi' }] })).rejects.toMatchObject({ code: 'no_model' });
  });

  it('reports a model failure with its own code', async () => {
    const { chat } = setup(() => { throw new Error('boom'); });
    await expect(chat.send({ messages: [{ role: 'user', content: 'oi' }] })).rejects.toMatchObject({ code: 'model_failed' });
  });

  it('titles a conversation, falling back to its first words', async () => {
    const { chat } = setup(() => '"Plano de estudos de calculo."');
    expect((await chat.title({ text: 'me ajuda a montar um plano de estudos para calculo 1' })).title).toBe('Plano de estudos de calculo');
    const bus = new EventBus();
    const idle = createChat({ bus, scheduler: new Scheduler(bus) });
    expect((await idle.title({ text: 'uma pergunta curta' })).title).toBe('uma pergunta curta');
  });
});

describe('context fit', () => {
  it('keeps the newest turns and the system prompt', () => {
    const messages = [];
    for (let i = 0; i < 200; i++) messages.push({ role: i % 2 ? 'assistant' : 'user', content: `message ${i} `.repeat(40) });
    const r = fitContext({ system: 'sys', messages, ctx: 4096, reply: 1024 });
    expect(r.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(r.messages.at(-1).content).toBe(messages.at(-1).content);
    expect(r.messages[1].role).toBe('user');
    const total = r.messages.reduce((n, m) => n + tokens(m.content), 0);
    expect(total).toBeLessThanOrEqual(4096 - 1024);
    expect(r.dropped).toBeGreaterThan(0);
  });

  it('cuts a single huge message in the middle', () => {
    const big = 'inicio ' + 'palavra '.repeat(20000) + ' fim';
    const r = fitContext({ system: 's', messages: [{ role: 'user', content: big }], ctx: 4096, reply: 1024 });
    expect(r.cut).toBe(true);
    expect(r.messages[1].content).toContain(CUT_MARK.trim());
    expect(r.messages[1].content.startsWith('inicio')).toBe(true);
    expect(r.messages[1].content.endsWith('fim')).toBe(true);
    expect(cutMiddle('short', 100)).toBe('short');
  });

  it('counts CJK text as more tokens', () => {
    expect(tokens('你好世界你好世界')).toBeGreaterThan(tokens('abcdefgh'));
  });
});

describe('prompts', () => {
  it('has every study task and a plain base', () => {
    for (const k of ['explain', 'summarize', 'quiz', 'flashcards', 'solve', 'essay', 'references', 'slides', 'planner', 'redacao', 'translate', 'formal', 'code']) expect(TASK_IDS).toContain(k);
    const p = systemPrompt({ lang: 'es', now: new Date('2026-12-01T10:00:00Z') });
    expect(p).toContain('Spanish');
    expect(p).toContain('2026-12-01');
    expect(p).toMatch(/LaTeX/);
    expect(p).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`));
  });
  it('makes short titles', () => {
    expect(quickTitle('como fazer **uma tabela** dinamica no Excel passo a passo com graficos e filtros')).toMatch(/\.\.\.$/);
    expect(quickTitle('oi')).toBe('oi');
    expect(langName('ja')).toBe('Japanese');
  });
});
