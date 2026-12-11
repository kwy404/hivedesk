// Understanding sloppy requests (abbreviations, typos, the brief, at most one question) and the fine-tune plan.
import { describe, it, expect } from 'vitest';
import { normalizePrompt, needsBrief, parseBrief, briefToPrompt, askedLastTurn, expandRequest, briefMessages } from '../../src/learn/brief.js';
import { loraPlan, buildDataset, scoreModel, createAdapters } from '../../src/learn/lora.js';

describe('normalize', () => {
  it('expands Brazilian chat abbreviations and fixes typos, keeping the rest', () => {
    const r = normalizePrompt('faz um trab de bio sobre celula pra amanha');
    expect(r.text).toBe('faz um trabalho de biologia sobre célula para amanhã');
    expect(r.fixes).toContainEqual(['trab', 'trabalho']);
    expect(normalizePrompt('vc pode fazer um resuno q eu entenda?').text).toBe('você pode fazer um resumo que eu entenda?');
    expect(normalizePrompt('Img gato astronauta').text).toBe('Imagem gato astronauta');
    expect(normalizePrompt('how to write a summery').text).toBe('how to write a summary');
    expect(normalizePrompt('const q = 1; vc').fixes).toEqual([]);
    expect(normalizePrompt('veja https://x.y/vc').fixes).toEqual([]);
  });

  it('decides which requests get a brief', () => {
    expect(needsBrief('faz um trab de bio sobre celula pra amanha')).toBe(true);
    expect(needsBrief('img gato astronauta', { mode: 'image' })).toBe(true);
    expect(needsBrief('oi tudo bem')).toBe(false);
    expect(needsBrief('qual a capital da franca?')).toBe(false);
    expect(needsBrief('x')).toBe(false);
    expect(needsBrief('escreva ' + 'palavra '.repeat(30))).toBe(false);
  });
});

describe('brief', () => {
  const good = JSON.stringify({ request: 'Faça um trabalho de biologia sobre a célula para amanhã', goal: 'Trabalho escolar sobre a célula', audience: 'Professor do ensino médio', format: 'Documento com capa, introdução, desenvolvimento e conclusão', length: '3 a 5 páginas', style: 'Formal e didático', constraints: ['Entrega amanhã'], assumptions: ['Ensino médio'], question: null });

  it('parses the brief, tolerates text around the JSON, and renders it for the prompt', () => {
    const b = parseBrief(`Claro! ${good} pronto`);
    expect(b).toMatchObject({ goal: 'Trabalho escolar sobre a célula', length: '3 a 5 páginas', constraints: ['Entrega amanhã'], question: null });
    const p = briefToPrompt(b);
    expect(p).toContain('Audience: Professor do ensino médio');
    expect(p).toContain('Constraints: Entrega amanhã');
    expect(parseBrief('not json')).toBeNull();
    expect(parseBrief('{"question": "Qual texto?"}', 'traduz isso').question).toBe('Qual texto?');
  });

  it('asks at most one question, never twice in a row', () => {
    expect(askedLastTurn([{ role: 'user', content: 'traduz' }, { role: 'assistant', content: 'Qual texto você quer traduzir?' }])).toBe(true);
    expect(askedLastTurn([{ role: 'assistant', content: 'Aqui esta.' }])).toBe(false);
    expect(askedLastTurn([{ role: 'assistant', content: 'x', clarify: true }])).toBe(true);
  });

  it('runs one model turn for a sloppy request and skips clear ones', async () => {
    const calls = [];
    const turn = async (messages) => { calls.push(messages); return { text: good }; };
    const r = await expandRequest({ turn, text: 'faz um trab de bio sobre celula pra amanha', lang: 'pt-BR', history: [] });
    expect(r.used).toBe(true);
    expect(r.brief.goal).toBe('Trabalho escolar sobre a célula');
    expect(r.question).toBeNull();
    expect(calls[0][1].content).toContain('Request with abbreviations expanded: faz um trabalho de biologia sobre célula para amanhã');
    const skip = await expandRequest({ turn, text: 'qual a capital da franca?' });
    expect(skip.used).toBe(false);
    expect(calls).toHaveLength(1);
    // A question from the model, but the assistant asked last turn: no second question.
    const q = async () => ({ text: '{"request":"traduz","goal":"traduzir","question":"Qual texto?"}' });
    expect((await expandRequest({ turn: q, text: 'traduz isso pra mim pfv' })).question).toBe('Qual texto?');
    expect((await expandRequest({ turn: q, text: 'traduz isso pra mim pfv', history: [{ role: 'assistant', content: 'Qual texto?' }] })).question).toBeNull();
    // A failing model: the deterministic fixes still count.
    const bad = await expandRequest({ turn: async () => { throw new Error('busy'); }, text: 'faz um trab de bio pra amanha' });
    expect(bad).toMatchObject({ used: true, brief: null, normalized: 'faz um trabalho de biologia para amanhã' });
  });

  it('has fields per mode', () => {
    expect(briefMessages({ text: 'img gato', mode: 'image' })[0].content).toContain('lighting');
    expect(briefMessages({ text: 'site padaria', mode: 'dev' })[0].content).toContain('Vite and Tailwind');
  });
});

describe('lora', () => {
  it('says honestly when the machine cannot fine-tune', () => {
    expect(loraPlan({ hardware: { gpu: null }, examples: 10 })).toMatchObject({ eligible: false, reasons: ['no_gpu', 'few_examples'] });
    expect(loraPlan({ hardware: { gpu: { backend: 'cuda', vramBytes: 4e9 } }, examples: 80 }).reasons).toContain('gpu_too_small');
    const ok = loraPlan({ hardware: { gpu: { backend: 'cuda', vramBytes: 24e9, name: 'RTX 4090' }, diskFreeBytes: 100e9 }, examples: 120, model: { paramsB: 8 } });
    expect(ok).toMatchObject({ eligible: true, gpu: 'RTX 4090', reasons: [] });
    expect(ok.estimate.minutes).toBeGreaterThan(0);
  });

  it('builds a chat format dataset with a stable held out part and scores a model on it', async () => {
    const ex = Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, prompt: `pergunta ${i}`, answer: `resposta numero ${i}` }));
    const a = buildDataset(ex, { system: 'S' });
    const b = buildDataset(ex, { system: 'S' });
    expect(a.counts).toEqual({ train: 17, test: 3 });
    expect(a.test).toEqual(b.test);
    const line = JSON.parse(a.train.split('\n')[0]);
    expect(line.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant']);
    const perfect = await scoreModel(async (p) => a.test.find((t) => t.prompt === p).answer, a.test);
    const poor = await scoreModel(async () => 'nada a ver', a.test);
    expect(perfect.score).toBe(100);
    expect(poor.score).toBe(0);
  });

  it('activates adapters and rolls back with one call', () => {
    let t = 1;
    const reg = createAdapters({ file: null, now: () => (t += 1000) });
    const a1 = reg.register({ file: 'a1.gguf', base: 'qwen', before: 30, after: 42 });
    const a2 = reg.register({ file: 'a2.gguf', base: 'qwen' });
    reg.activate(a1.id);
    reg.activate(a2.id);
    expect(reg.active().id).toBe(a2.id);
    expect(reg.rollback().id).toBe(a1.id);
    reg.activate(null);
    expect(reg.active()).toBeNull();
    expect(() => reg.activate('zz')).toThrow();
    expect(reg.remove(a1.id)).toBe(true);
  });
});
