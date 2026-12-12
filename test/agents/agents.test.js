// Custom assistants: the knowledge search with citations, the store (save, files, export and import), the
// gallery built from the knowledge kits and the plug-in commands with what an assistant adds to a chat turn.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tokenize, chunkText, buildIndex, searchIndex, knowledgeBlock } from '../../src/agents/search.js';
import { createAgentStore, normalizeAgent } from '../../src/agents/store.js';
import { GALLERY, galleryList, galleryAgent } from '../../src/agents/gallery.js';
import agentsPlugin, { agentContext } from '../../src/agents/index.js';

const LONG = Array.from({ length: 40 }, (_, i) => `Frase número ${i} sobre um assunto qualquer da aula.`).join(' ');

describe('search', () => {
  it('folds accents and case and drops common words', () => {
    expect(tokenize('A Fotossíntese das PLANTAS')).toEqual(['fotossintese', 'plantas']);
  });
  it('cuts long texts into overlapping passages and keeps short ones whole', () => {
    expect(chunkText('curto')).toEqual(['curto']);
    const parts = chunkText(LONG, { size: 300, overlap: 50 });
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(300);
  });
  it('ranks the passage that has the words of the question first', () => {
    const idx = buildIndex([
      { id: 'a', name: 'receitas.txt', text: 'Bolo de cenoura leva cenoura, ovos e farinha.' },
      { id: 'b', name: 'manual.txt', text: 'O codigo secreto do cofre e ZEBRA-7731. Guarde bem.' }
    ]);
    const hits = searchIndex(idx, 'Qual é o código secreto do cofre?');
    expect(hits[0].file).toBe('manual.txt');
    expect(hits[0].text).toContain('ZEBRA-7731');
  });
  it('without shared words still gives the start of each file', () => {
    const idx = buildIndex([{ id: 'a', name: 'x.txt', text: 'alfa beta' }]);
    expect(searchIndex(idx, 'zzz')[0].file).toBe('x.txt');
  });
  it('numbers the sources once per file and says how to cite', () => {
    const kb = knowledgeBlock([{ file: 'a.txt', text: 'um' }, { file: 'a.txt', text: 'dois' }, { file: 'b.pdf', text: 'tres' }]);
    expect(kb.sources.map((s) => [s.n, s.file])).toEqual([[1, 'a.txt'], [2, 'b.pdf']]);
    expect(kb.text).toContain('[a.txt]');
    expect(kb.text).toContain('[2] (b.pdf)');
  });
});

describe('store', () => {
  let home;
  let store;
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-agents-')); store = createAgentStore({ home }); });

  it('needs a name and keeps only known tools, icons and efforts', () => {
    expect(() => normalizeAgent({ name: ' ' })).toThrow(/name/);
    const a = normalizeAgent({ name: 'Tutor', tools: ['web', 'rm -rf'], icon: 'nope', effort: 'max', starters: ['a', '', 'b'] });
    expect(a.tools).toEqual(['web']);
    expect(a.icon).toBe('spark');
    expect(a.effort).toBe('max');
    expect(a.starters).toEqual(['a', 'b']);
    expect(a.id).toMatch(/^ag_/);
  });

  it('saves, updates, lists, adds files, searches and removes', () => {
    const a = store.save({ name: 'Cofre', instructions: 'Responda curto.' });
    const b = store.save({ id: a.id, name: 'Cofre 2' });
    expect(b.id).toBe(a.id);
    expect(b.instructions).toBe('Responda curto.');
    store.addFile(a.id, { name: 'manual.txt', text: 'O codigo secreto do cofre e ZEBRA-7731.' });
    expect(store.list()).toHaveLength(1);
    expect(store.search(a.id, 'codigo do cofre')[0].text).toContain('ZEBRA');
    const f = store.must(a.id).files[0];
    expect(store.removeFile(a.id, f.id)).toBe(true);
    expect(store.search(a.id, 'cofre')).toEqual([]);
    expect(store.remove(a.id)).toBe(true);
    expect(store.list()).toEqual([]);
  });

  it('exports with the file texts and imports as a new assistant', () => {
    const a = store.save({ name: 'Partilhado', instructions: 'Seja gentil.', starters: ['Oi'] });
    store.addFile(a.id, { name: 'notas.md', text: '# Notas\nPalavra chave: GIRASSOL.' });
    const data = store.exportAgent(a.id);
    expect(data.format).toBe('hivedesk-agent');
    expect(data.files[0].text).toContain('GIRASSOL');
    const b = store.importAgent(JSON.stringify(data));
    expect(b.id).not.toBe(a.id);
    expect(b.files).toHaveLength(1);
    expect(store.search(b.id, 'palavra chave')[0].text).toContain('GIRASSOL');
    expect(() => store.importAgent('{"x":1}')).toThrow(/not a hivedesk/);
  });

  it('refuses ids that could leave the folder', () => {
    expect(() => store.get('../../etc/passwd')).toThrow();
  });
});

describe('gallery', () => {
  it('has the ready-made assistants the owner listed, each from a kit that exists', () => {
    const ids = GALLERY.map((g) => g.id);
    for (const id of ['math-teacher', 'abnt-reviewer', 'medical-study', 'law-study', 'programmer', 'designer', 'translator', 'language-coach', 'screenwriter']) expect(ids).toContain(id);
    for (const g of galleryList()) expect(g.prompts.length).toBeGreaterThan(0);
  });
  it('builds instructions from the kit and the role', () => {
    const a = galleryAgent('math-teacher', { name: 'Professor de Matemática', starters: ['x'] });
    expect(a.instructions).toMatch(/Professor de Matemática/);
    expect(a.instructions.length).toBeGreaterThan(200);
    expect(a.starters).toEqual(['x']);
    expect(galleryAgent('nope')).toBeNull();
  });
});

describe('plug-in', () => {
  function fakeServer() {
    const cmds = new Map();
    return { cmds, command: (t, fn) => cmds.set(t, fn), run: (t, d, origin = 'user') => cmds.get(t)(d, null, { origin: { kind: origin } }) };
  }
  it('runs the commands for the local person only and gives the chat context with citations', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-agents-p-'));
    const server = fakeServer();
    const plug = agentsPlugin({ server, config: { home } });
    const { agent } = await server.run('agents.save', { agent: { name: 'Cofre', instructions: 'Sempre comece com OK.', tools: ['files'] } });
    await server.run('agents.file.add', { id: agent.id, name: 'manual.txt', text: 'O codigo secreto do cofre e ZEBRA-7731.' });
    await expect(server.run('agents.list', {}, 'peer')).rejects.toMatchObject({ code: 'forbidden' });
    const ctx = plug.context(agent.id, { text: 'qual o codigo do cofre?' });
    expect(ctx.extra).toContain('Sempre comece com OK.');
    expect(ctx.extra).toContain('ZEBRA-7731');
    expect(ctx.extra).toContain('Do not search the web');
    expect(ctx.cites).toEqual([expect.objectContaining({ n: 1, file: 'manual.txt' })]);
    expect(agentContext(plug.store, 'ag_missing0', {})).toBeNull();
    const exp = await server.run('agents.export', { id: agent.id });
    expect(exp.name).toMatch(/\.hivedesk-agent\.json$/);
    const imp = await server.run('agents.import', { data: exp.data });
    expect(imp.agent.files).toHaveLength(1);
    await expect(server.run('agents.import', { data: 'not json' })).rejects.toMatchObject({ code: 'bad_request' });
    const g = await server.run('agents.install', { id: 'translator', name: 'Tradutor' });
    expect(g.agent.from).toBe('translator');
    expect((await server.run('agents.install', { id: 'translator' })).existed).toBe(true);
  });
});
