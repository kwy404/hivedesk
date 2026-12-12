// The chat turn outside the assisted runner: the local clock, live data with cards, the human writing style on
// the fast answer, and the brief of a sloppy request (shown in the chat, a question when truly ambiguous).
import { describe, it, expect } from 'vitest';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import { createChat } from '../../src/chat/index.js';
import { createWorld } from '../../src/world/index.js';

const EM = '\u2014';
const EN = '\u2013';
const NOW = new Date(Date.UTC(2026, 11, 12, 17, 5, 0)); // a Saturday

function setup(respond, o = {}) {
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  const brain = createFakeBrain({ respond });
  scheduler.addBrain(brain);
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  const chat = createChat({ bus, scheduler, ctxSize: () => 8192, now: () => NOW, ...o });
  const events = (type) => live.filter((f) => f.type === 'assist.event' && f.data.type === type).map((f) => f.data);
  const streamed = (reqId) => live.filter((f) => f.type === 'assist.token' && f.data.reqId === reqId).map((f) => f.data.text).join('');
  return { chat, brain, live, events, streamed };
}

describe('the human writing style on the fast answer', () => {
  const RAW = `Claro! A mitose ${EM} a divisao celular ${EN} tem 4 fases: 10${EN}20 minutos cada, de 10-20 celulas. \u{1f9ec}\n\n\`\`\`js\nconst dash = '${EM}';\n\`\`\`\n\n$$a - b = c$$`;

  it('cleans the stream and the saved text the same way, and keeps code, math and ranges', async () => {
    const { chat, streamed } = setup(() => RAW);
    const r = await chat.send({ reqId: 'h1', effort: 'fast', messages: [{ role: 'user', content: 'Explique as fases da mitose em uma frase.' }], lang: 'pt-BR' });
    const prose = r.text.replace(/```[\s\S]*?```/g, '');
    expect(prose).not.toMatch(/[\u2013\u2014]/);
    expect(r.text).toContain(`const dash = '${EM}';`);
    expect(r.text).toContain('10-20 minutos');
    expect(r.text).toContain('de 10-20 celulas');
    expect(r.text).toContain('$$a - b = c$$');
    expect(r.text).not.toMatch(/^Claro/);
    expect(r.text).not.toContain('\u{1f9ec}');
    expect(streamed('h1')).toBe(r.text);
  });

  it('puts the style rule in the system prompt', async () => {
    const { chat, brain } = setup(() => 'ok');
    await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'Oi, tudo bem?' }] });
    expect(brain.calls[0].messages[0].content).toContain('Never use the em dash or en dash characters');
  });

  it('can be turned off, and emoji can be turned back on', async () => {
    const off = setup(() => RAW, { style: () => ({ humanize: false }) });
    expect((await off.chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'mitose em uma frase' }] })).text).toBe(RAW);
    const emoji = setup(() => `Pronto ${EM} feito \u{1f389}`, { style: () => ({ emoji: true }) });
    expect((await emoji.chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'diga pronto' }] })).text).toBe('Pronto, feito \u{1f389}');
  });

  it('leaves the assisted path to the assisted runner (no double pass)', async () => {
    let seen = null;
    const { chat } = setup(() => 'x', { assisted: async (a) => { seen = a; a.onToken(`A ${EM} B`); return { text: `A ${EM} B`, sources: [] }; } });
    const r = await chat.send({ effort: 'think', messages: [{ role: 'user', content: 'Prove que a raiz de 2 e irracional, passo a passo.' }] });
    expect(r.text).toBe(`A ${EM} B`);
    expect(seen.mode).toBe('chat');
    expect(seen.messages[0].content).not.toContain('Never use the em dash');
  });
});

describe('the clock and live data in the turn', () => {
  it('the system prompt has the local date, weekday, time zone and the hour', async () => {
    const { chat, brain } = setup(() => 'ok');
    const r = await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'Oi!' }] });
    const sys = brain.calls[0].messages[0].content;
    expect(sys).toMatch(/Today is Saturday, 2026-12-12 \(the user's local date\)\. The user's time zone is [\w/+-]+ \(UTC[+-]\d\d:\d\d\)/);
    expect(sys).toMatch(/The local time now is between \d\d:00 and \d\d:00\./);
    expect(r.world.clock).toContain('2026-12-12');
  });

  it('a time question gets the minute, and the time in the city asked for (offline)', async () => {
    const world = createWorld({ fetch: async () => { throw new TypeError('offline'); }, now: () => NOW.getTime() });
    const { chat, brain, events } = setup(() => 'Sao 02:05 de domingo em Toquio.', { world });
    const r = await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'que horas sao em Toquio?' }], lang: 'pt-BR' });
    const sys = brain.calls[0].messages[0].content;
    expect(sys).toMatch(/The local time now is \d\d:05 \(Saturday\)\./);
    expect(sys).toContain('Time in Toquio now: 02:05, Sunday 2026-12-13 (Asia/Tokyo, UTC+09:00).');
    expect(events('world')[0].cards[0]).toMatchObject({ kind: 'time' });
    expect(r.world.cards[0].places[0]).toMatchObject({ tz: 'Asia/Tokyo', time: '02:05' });
  });

  it('live data joins the prompt, and offline the model is told not to guess', async () => {
    const world = createWorld({ fetch: async () => { throw new TypeError('offline'); } });
    const { chat, brain } = setup(() => 'Nao consegui verificar agora.', { world });
    const r = await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'cotacao do dolar hoje' }], lang: 'pt-BR' });
    expect(brain.calls[0].messages[0].content).toContain('could not check the exchange rate now because there is no internet connection');
    expect(r.world.cards[0]).toMatchObject({ kind: 'currency', failed: true, code: 'offline' });
  });
});

describe('the brief of a sloppy request on every path', () => {
  const BRIEF = { request: 'Faça um trabalho de biologia sobre a célula para amanhã', goal: 'trabalho escolar sobre a célula', audience: 'professor do ensino médio', format: 'documento com introdução, desenvolvimento e conclusão', length: '2 páginas', style: 'formal', constraints: ['entregar amanhã'], assumptions: ['ensino médio'], question: null };

  it('expands it first, shows it, and answers with it in the prompt', async () => {
    const { chat, brain, events } = setup((msgs, opts, n) => (n === 0 ? BRIEF : 'A célula é a unidade básica da vida.'));
    const r = await chat.send({ reqId: 'b1', effort: 'fast', messages: [{ role: 'user', content: 'faz um trab de bio sobre celula pra amanha' }], lang: 'pt-BR' });
    expect(brain.calls[0].messages[0].content).toMatch(/^You turn short, vague or misspelled requests/);
    expect(brain.calls[0].messages[1].content).toContain('Mode: chat');
    expect(brain.calls[1].messages[0].content).toContain('Request: Faça um trabalho de biologia sobre a célula para amanhã');
    expect(events('brief')[0]).toMatchObject({ phase: 'done', brief: { goal: 'trabalho escolar sobre a célula' } });
    expect(events('brief')[0].fixes).toContainEqual(['trab', 'trabalho']);
    expect(r.brief.length).toBe('2 páginas');
    expect(r.text).toBe('A célula é a unidade básica da vida.');
  });

  it('uses the mode of the task (study, files, dev)', async () => {
    const { chat, brain } = setup((msgs, opts, n) => (n === 0 ? BRIEF : 'ok'));
    await chat.send({ effort: 'fast', task: 'code', messages: [{ role: 'user', content: 'faz um site de pizzaria' }] });
    expect(brain.calls[0].messages[1].content).toContain('Mode: dev');
    const files = setup((msgs, opts, n) => (n === 0 ? BRIEF : 'ok'));
    await files.chat.send({ effort: 'fast', file: 'docx', messages: [{ role: 'user', content: 'faz uma planilha d gastos' }] });
    expect(files.brain.calls[0].messages[1].content).toContain('Mode: files');
  });

  it('asks one short question when truly ambiguous', async () => {
    const { chat, brain } = setup(() => ({ ...BRIEF, question: 'Traduzir qual texto' }));
    const r = await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'traduz pfv' }] });
    expect(r.text).toBe('Traduzir qual texto?');
    expect(r.clarify).toBe(true);
    expect(brain.calls.length).toBe(1);
  });

  it('a brief the person edited is used as it is, without the model turn', async () => {
    const { chat, brain } = setup(() => 'ok');
    await chat.send({ effort: 'fast', brief: { ...BRIEF, length: '5 páginas' }, messages: [{ role: 'user', content: 'faz um trab de bio sobre celula pra amanha' }] });
    expect(brain.calls.length).toBe(1);
    expect(brain.calls[0].messages[0].content).toContain('Length: 5 páginas');
  });

  it('clear requests, questions and material to work on go straight to the answer', async () => {
    const { chat, brain } = setup(() => 'ok');
    await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'O que e fotossintese?' }] });
    await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'Escreva um conto de terror bem violento para adultos sobre uma casa abandonada' }] });
    await chat.send({ effort: 'fast', task: 'redacao', messages: [{ role: 'user', content: 'minha redacao sobre trabalho' }] });
    expect(brain.calls.length).toBe(3);
  });

  it('assist.understand gives the brief of a request a feature runs (video, control)', async () => {
    const { chat, brain } = setup(() => ({ ...BRIEF, request: 'Um vídeo curto sobre o ciclo da água' }));
    const u = await chat.understand({ text: 'vid sobre ciclo da agua', mode: 'video', lang: 'pt-BR' });
    expect(u.request).toBe('Um vídeo curto sobre o ciclo da água');
    expect(brain.calls[0].messages[1].content).toContain('Mode: video');
    const clear = await chat.understand({ text: 'Abra o bloco de notas e escreva uma lista de compras com arroz, feijao, cafe e leite para a semana toda', mode: 'control' });
    expect(clear.brief).toBe(null);
    expect(brain.calls.length).toBe(1);
  });
});

describe('what the assistant learned on the fast answer', () => {
  it('joins memories and feedback guidance to the system prompt and names the examples used', async () => {
    const { chat, brain } = setup(() => 'ok', { learned: (text) => ({ text: `MEMO for ${text.slice(0, 10)}`, examples: ['f1'] }) });
    const r = await chat.send({ effort: 'fast', messages: [{ role: 'user', content: 'Oi, tudo bem?' }] });
    expect(brain.calls[0].messages[0].content).toContain('MEMO for Oi, tudo b');
    expect(r.examples).toEqual(['f1']);
  });

  it('is not added twice on the assisted path', async () => {
    let called = 0;
    const { chat } = setup(() => 'x', { learned: () => { called++; return { text: 'MEMO' }; }, assisted: async (a) => { a.onToken('A'); return { text: 'A', sources: [], examples: ['f2'] }; } });
    const r = await chat.send({ effort: 'think', messages: [{ role: 'user', content: 'Prove que a raiz de 2 e irracional, passo a passo.' }] });
    expect(called).toBe(0);
    expect(r.examples).toEqual(['f2']);
  });
});
