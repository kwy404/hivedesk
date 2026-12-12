import { describe as group, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import kitsPlugin from '../../src/kits/index.js';
import { createKitStore } from '../../src/kits/store.js';
import { kitFor, kitRef, kitSystemPrompt, kitWantsWeb, setKitSource } from '../../src/kits/prompt.js';
import { parsePackJson, normalizeGenerated, generateKit, createMessages } from '../../src/kits/create.js';
import { validatePack, slugId } from '../../src/kits/schema.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kits-'));
const user = { origin: { kind: 'user' } };

function fakeServer() {
  const cmds = new Map();
  return { cmds, command: (type, fn) => cmds.set(type, fn), run: (type, d = {}, ctx = user) => cmds.get(type)(d, null, ctx) };
}

const MODEL_KIT = {
  id: 'Engenharia de Pesca',
  category: 'Exatas',
  names: { 'pt-BR': 'Engenharia de Pesca', en: 'Fisheries Engineering' },
  summary: 'Aquicultura, pesca e beneficiamento do pescado.',
  note: null,
  system: 'Você é um professor de Engenharia de Pesca. Explique aquicultura, biologia pesqueira e tecnologia do pescado com exemplos brasileiros.',
  prompts: ['Explique o manejo de tilápia em tanque-rede.', { text: 'Calcule a densidade de estocagem.' }, 'Faça 5 questões de ENADE.'],
  exams: ['ENADE'],
  templates: [{ title: 'Relatório de despesca', content: '# Despesca\n[data] [tanque] [biomassa]' }],
  glossary: { Despesca: 'Retirada dos peixes do viveiro.', Alevino: 'Peixe jovem.', Biometria: 'Medição de peso e comprimento.' },
  tools: ['units', 'not-a-tool'],
  flows: [{ title: 'x' }],
  web: { when: '.*' }
};

afterEach(() => setKitSource(null));

group('kit store', () => {
  it('loads the bundled packs, saves and removes the person\'s own', () => {
    const home = tmp();
    const s = createKitStore({ home });
    expect(s.problems).toEqual([]);
    expect(s.get('medicina').names.en).toBe('Medicine');
    expect(s.isBundled('direito')).toBe(true);
    const own = validatePack(normalizeGenerated(MODEL_KIT, 'Engenharia de Pesca'), { custom: true }).pack;
    const saved = s.save(own);
    expect(saved.custom).toBe(true);
    expect(fs.existsSync(path.join(home, 'kits', `${saved.id}.json`))).toBe(true);
    // A new store reads it back from disk, after the bundled ones.
    const again = createKitStore({ home });
    expect(again.get(saved.id).names['pt-BR']).toBe('Engenharia de Pesca');
    expect(again.all().at(-1).id).toBe(saved.id);
    expect(again.freeId(saved.id)).toBe(`${saved.id}-2`);
    expect(() => again.save({ ...own, id: 'medicina' })).toThrow(/bundled/);
    expect(() => again.remove('medicina')).toThrow(/bundled/);
    expect(again.remove(saved.id)).toBe(true);
    expect(again.has(saved.id)).toBe(false);
  });

  it('skips a broken file and a file whose name differs from the id', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'bad.json'), '{ nope');
    fs.writeFileSync(path.join(dir, 'other.json'), fs.readFileSync(new URL('../../src/kits/packs/fisica.json', import.meta.url)));
    const s = createKitStore({ bundledDir: dir });
    expect(s.all()).toEqual([]);
    expect(s.problems.map((p) => p.file).sort()).toEqual(['bad.json', 'other.json']);
  });
});

group('kit mode in the chat', () => {
  it('adds the kit to the system prompt and asks for the web in law questions', () => {
    const s = createKitStore({});
    setKitSource(s);
    expect(kitRef(' medicina ')).toEqual({ id: 'medicina', flow: null });
    expect(kitRef({ id: 'direito', flow: 'lei-seca' })).toEqual({ id: 'direito', flow: 'lei-seca' });
    expect(kitRef(5)).toBe(null);
    const m = kitFor({ id: 'medicina', flow: 'caso-clinico' }, { text: 'oi' });
    expect(m.extra).toContain('Modo de área: Medicina');
    expect(m.extra).toContain('Simulador de caso clínico');
    expect(m.extra).toContain('ENARE');
    expect(m.web).toBe(false);
    const d = kitFor('direito', { text: 'Qual a súmula 7 do STJ?' });
    expect(d.web).toBe(true);
    expect(d.extra).toMatch(/busca na web/);
    expect(kitFor('nao-existe')).toBe(null);
    // The brief prompt drops the glossary.
    expect(kitSystemPrompt(s.get('medicina'), { brief: true })).not.toContain('Termos da área');
    expect(kitWantsWeb(s.get('fisica'), 'lei de Newton')).toBe(false);
  });

  it('without a source the chat runs as usual', () => {
    expect(kitFor('medicina')).toBe(null);
  });
});

group('criar meu kit', () => {
  it('parses model answers with fences, text around and trailing commas', () => {
    expect(parsePackJson('Aqui está:\n```json\n{ "a": 1, "b": [1, 2,], }\n```')).toEqual({ a: 1, b: [1, 2] });
    expect(parsePackJson('{"a": {"b": "x}"}} fim')).toEqual({ a: { b: 'x}' } });
    expect(parsePackJson('{"a": [1, 2')).toEqual({ a: [1, 2] });
    expect(parsePackJson('nada')).toBe(null);
  });

  it('normalizes what the model gets slightly wrong and drops flows, links and web rules', () => {
    const p = normalizeGenerated(MODEL_KIT, 'Engenharia de Pesca', { taken: (id) => id === 'engenharia-de-pesca', freeId: (id) => `${id}-2` });
    expect(p.id).toBe('engenharia-de-pesca-2');
    expect(p.category).toBe('exatas');
    expect(p.tools).toEqual(['units']);
    expect(p.flows).toBeUndefined();
    expect(p.web).toBeUndefined();
    const v = validatePack(p, { custom: true });
    expect(v.ok).toBe(true);
    expect(v.pack.glossary).toHaveLength(3);
    expect(v.pack.exams[0].banca).toBe('generic');
    expect(slugId('Ciência da Computação!')).toBe('ciencia-da-computacao');
  });

  it('retries once with the problems, then gives up with bad_output', async () => {
    const seen = [];
    const ask = async (req) => { seen.push(req); return seen.length === 1 ? { text: '{"names": "X"}' } : { text: JSON.stringify(MODEL_KIT) }; };
    const r = await generateKit({ ask, field: 'Engenharia de Pesca' });
    expect(r.tries).toBe(2);
    expect(seen[1].messages.at(-1).content).toMatch(/não passou na verificação/);
    expect(seen[0].schema.required).toContain('system');
    await expect(generateKit({ ask: async () => ({ text: 'sem json' }), field: 'X' })).rejects.toMatchObject({ code: 'bad_output' });
    expect(createMessages('Oceanografia', { lang: 'en' })[1].content).toMatch(/English/);
  });
});

group('kits plug-in', () => {
  it('lists, opens, computes, prompts, creates and removes kits for the person at this computer', async () => {
    const home = tmp();
    const server = fakeServer();
    const live = [];
    const scheduler = { turn: async () => ({ text: JSON.stringify(MODEL_KIT) }) };
    const plug = kitsPlugin({ bus: { live: (t, d) => live.push([t, d]) }, scheduler, server, config: { home } });
    const list = await server.run('kits.list');
    expect(list.kits.length).toBeGreaterThanOrEqual(36);
    expect(list.hasModel).toBe(true);
    const med = await server.run('kits.get', { id: 'medicina' });
    expect(med.tools.map((t) => t.id)).toContain('glasgow');
    const bmi = await server.run('kits.tool', { tool: 'bmi', input: { weight: '70', height: '175' } });
    expect(bmi.values[0].value).toBe(22.9);
    await expect(server.run('kits.tool', { tool: 'bmi', input: { weight: 'x', height: 175 } })).rejects.toMatchObject({ code: 'bad_input', field: 'weight', reason: 'number' });
    await expect(server.run('kits.get', { id: 'nope' })).rejects.toMatchObject({ code: 'not_found' });
    expect((await server.run('kits.prompt', { id: 'direito', flow: 'peca' })).system).toContain('Treino de peça');
    const made = await server.run('kits.create', { field: 'Engenharia de Pesca' });
    expect(made.kit.custom).toBe(true);
    expect(live.map((x) => x[1].step)).toEqual(['writing', 'done']);
    expect(kitFor(made.kit.id).extra).toContain('Engenharia de Pesca');
    await expect(server.run('kits.create', { field: '' })).rejects.toMatchObject({ code: 'bad_request' });
    expect((await server.run('kits.remove', { id: made.kit.id })).removed).toBe(true);
    await expect(server.run('kits.remove', { id: 'medicina' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(server.run('kits.list', {}, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    plug.close();
    expect(kitFor('medicina')).toBe(null);
  });

  it('says unavailable without a model', async () => {
    const server = fakeServer();
    kitsPlugin({ server, config: { home: tmp() } });
    expect((await server.run('kits.list')).hasModel).toBe(false);
    await expect(server.run('kits.create', { field: 'Oceanografia' })).rejects.toMatchObject({ code: 'unavailable' });
  });
});

group('the chat engine with a kit', () => {
  it('puts the kit into the system prompt of assist.send and leaves other turns alone', async () => {
    const { EventBus } = await import('../../src/bus.js');
    const { Scheduler } = await import('../../src/crew/scheduler.js');
    const { createFakeBrain } = await import('../../src/brain/fake.js');
    const { createChat } = await import('../../src/chat/index.js');
    const bus = new EventBus();
    const scheduler = new Scheduler(bus);
    const brain = createFakeBrain({ respond: () => 'ok' });
    scheduler.addBrain(brain);
    setKitSource(createKitStore({}));
    const chat = createChat({ bus, scheduler, ctxSize: () => 8192 });
    await chat.send({ messages: [{ role: 'user', content: 'Me dê um caso clínico' }], kit: { id: 'medicina', flow: 'caso-clinico' } });
    expect(brain.calls[0].messages[0].content).toContain('Modo de área: Medicina');
    await chat.send({ messages: [{ role: 'user', content: 'oi' }] });
    expect(brain.calls.at(-1).messages[0].content).not.toContain('Modo de área');
    await chat.send({ messages: [{ role: 'user', content: 'oi' }], kit: 'nao-existe' });
    expect(brain.calls.at(-1).messages[0].content).not.toContain('Modo de área');
  });

  it('marks the answer turn apart from the title turn the window asks for after it', async () => {
    const { EventBus } = await import('../../src/bus.js');
    const { Scheduler } = await import('../../src/crew/scheduler.js');
    const { createFakeBrain } = await import('../../src/brain/fake.js');
    const { createChat } = await import('../../src/chat/index.js');
    const bus = new EventBus();
    const scheduler = new Scheduler(bus);
    scheduler.addBrain(createFakeBrain({ respond: () => 'ok' }));
    setKitSource(createKitStore({}));
    const chat = createChat({ bus, scheduler, ctxSize: () => 8192 });
    await chat.send({ messages: [{ role: 'user', content: 'Como se calcula o IMC?' }], kit: 'medicina' });
    await chat.title({ text: 'Como se calcula o IMC?', lang: 'pt-BR' });
    const recent = [...scheduler.prompts.values()].reverse();
    expect(recent[0].purpose).toBe('title');
    const answer = recent.find((t) => t.workerId === 'assistant' && t.purpose === 'answer');
    expect(answer.messages[0].content).toContain('Modo de área: Medicina');
  });
});
