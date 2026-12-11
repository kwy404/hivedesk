// Document search: chunking with page numbers, BM25 ranking and the personal knowledge base.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fold, terms, chunkText, createIndex, similarity } from '../../src/assist/bm25.js';
import { createKb, extractFile } from '../../src/learn/kb.js';

describe('bm25', () => {
  it('folds accents and trims plurals so "Células" meets "celula"', () => {
    expect(fold('Células Ação')).toBe('celulas acao');
    expect(terms('As células e o núcleo')).toEqual(['celula', 'nucleo']);
    expect(terms('the mitochondria of cells')).toEqual(['mitochondria', 'cell']);
  });

  it('keeps page numbers from [page N] markers and cuts long pages into overlapping chunks', () => {
    const text = `[page 1]\nIntro text.\n[page 2]\n${'Uma frase longa sobre fotossintese. '.repeat(60)}`;
    const chunks = chunkText(text, { size: 400, overlap: 60 });
    expect(chunks[0]).toEqual({ text: 'Intro text.', page: 1 });
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.slice(1).every((c) => c.page === 2 && c.text.length <= 400)).toBe(true);
  });

  it('ranks the matching chunk first and filters', () => {
    const ix = createIndex();
    ix.add({ id: 'a', text: 'A mitocondria produz energia para a celula (ATP).' });
    ix.add({ id: 'b', text: 'O Brasil foi descoberto em 1500 por Cabral.' });
    ix.add({ id: 'c', text: 'Receita de bolo de cenoura com cobertura de chocolate.' });
    expect(ix.search('quem produz energia na célula?')[0].item.id).toBe('a');
    expect(ix.search('cabral', { filter: (it) => it.id !== 'b' })).toEqual([]);
    expect(ix.remove('a')).toBe(true);
    expect(ix.size).toBe(2);
    expect(ix.search('mitocondria')).toEqual([]);
  });

  it('measures similarity of two requests', () => {
    expect(similarity('resumo sobre celulas', 'faz um resumo das células')).toBeGreaterThan(0.5);
    expect(similarity('bolo de cenoura', 'teorema de pitagoras')).toBe(0);
  });
});

describe('knowledge base', () => {
  it('adds texts and chats, searches with document and page, replaces by key and removes', () => {
    let t = 1000;
    const kb = createKb({ file: null, now: () => t++ });
    kb.addText({ name: 'Biologia.pdf', text: '[page 1]\nIntroducao.\n[page 7]\nA membrana plasmatica controla o que entra e sai da celula.' });
    kb.addChat({ chatId: 'c1', title: 'Viagem', messages: [{ role: 'user', content: 'Quero ir a Lisboa em maio' }, { role: 'assistant', content: 'Boa escolha.' }] });
    const hit = kb.search('o que controla a entrada na celula')[0];
    expect(hit).toMatchObject({ doc: 'Biologia.pdf', page: 7, kind: 'file' });
    expect(kb.search('lisboa', { kinds: ['chat'] })[0].doc).toBe('Viagem');
    expect(kb.search('lisboa', { kinds: ['file'] })).toEqual([]);
    expect(kb.hasChat('c1')).toBe(true);
    kb.addChat({ chatId: 'c1', title: 'Viagem', messages: [{ role: 'user', content: 'Mudei para Porto' }] });
    expect(kb.size).toBe(2);
    expect(kb.search('lisboa')).toEqual([]);
    expect(kb.removeChat('c1')).toBe(true);
    expect(kb.size).toBe(1);
    expect(() => kb.addText({ name: 'x', text: '  ' })).toThrow(/no text/);
  });

  it('persists to its file and clears', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-kb-'));
    const file = path.join(dir, 'kb.json');
    const a = createKb({ file });
    a.addText({ name: 'notes.md', text: 'Senha do wifi da casa da praia fica na geladeira.' });
    const b = createKb({ file });
    expect(b.search('wifi praia')[0].doc).toBe('notes.md');
    b.clear();
    expect(createKb({ file }).size).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads plain text and HTML files and refuses binary ones', async () => {
    expect((await extractFile('a.txt', Buffer.from('ola mundo'))).text).toBe('ola mundo');
    expect((await extractFile('a.html', Buffer.from('<p>Oi <b>voce</b></p>'))).text).toContain('Oi voce');
    expect((await extractFile('a.bin', Buffer.from([0, 1, 2, 0, 0, 255, 0, 3]))).error.code).toBe('unsupported');
    const kb = createKb({ file: null });
    await expect(kb.addFile({ name: 'a.bin', bytes: Buffer.from([0, 0, 0, 1, 0]) })).rejects.toThrow();
    const d = await kb.addFile({ name: 'receita.txt', bytes: Buffer.from('Bolo de fuba com goiabada.') });
    expect(d).toMatchObject({ name: 'receita.txt', kind: 'file', chunks: 1 });
  });
});
