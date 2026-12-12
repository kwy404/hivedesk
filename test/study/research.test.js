import { describe as group, it, expect } from 'vitest';
import {
  splitPages, passages, search, groundedMessages, checkCitations, askDocuments, summarize, parts,
  buildMatrix, matrixMarkdown, matrixSheets, matrixRow, buildResearch, checkObjectives, sampleSize, powerTwoMeans,
  methodMessages, writeAbstract, checkAbstract, toneChecks, toneMessages, defesaDeck
} from '../../src/study/research.js';

const pdfText = '[page 1]\nIntroducao ao estudo sobre fotossintese em plantas de sombra.\n\n[page 2]\nMetodologia: amostra de 40 plantas medidas por 12 semanas com sensores de luz.\n\n[page 3]\nResultados: a taxa de fotossintese caiu 30% sob sombra densa. Limitacoes: apenas uma especie.';
const docs = [{ id: 'd1', name: 'Silva 2020.pdf', text: pdfText }, { id: 'd2', name: 'Souza 2021.pdf', text: '[page 1]\nO solo argiloso retem mais agua.\n\n[page 5]\nA irrigacao por gotejamento reduziu o consumo de agua em 40%.' }];

/** A fake model that returns what the test gives it and records the requests. */
function fakeAsk(reply) {
  const calls = [];
  const ask = async (req) => { calls.push(req); return typeof reply === 'function' ? reply(req, calls.length) : reply; };
  return { ask, calls };
}

group('pages and search', () => {
  it('splits pages by the markers of the PDF extractor', () => {
    const p = splitPages(pdfText);
    expect(p.map((x) => x.page)).toEqual([1, 2, 3]);
    expect(splitPages('plain text')).toEqual([{ page: 1, text: 'plain text' }]);
    expect(splitPages('')).toEqual([]);
  });
  it('keeps the page of every passage and finds the best one', () => {
    const list = passages(docs);
    expect(list.every((x) => x.page >= 1 && x.doc)).toBe(true);
    const hits = search(list, 'quanto a irrigacao reduziu o consumo de agua?');
    expect(hits[0]).toMatchObject({ doc: 'd2', page: 5 });
    expect(search(list, '')).toEqual([]);
  });
  it('splits a long page into passages that stay on that page', () => {
    const long = `[page 7]\n${'Frase longa sobre metodologia. '.repeat(200)}`;
    const list = passages([{ id: 'x', text: long }], { size: 300 });
    expect(list.length).toBeGreaterThan(5);
    expect(list.every((x) => x.page === 7 && x.text.length <= 480)).toBe(true);
  });
});

group('answers that cite document and page', () => {
  it('numbers the documents and checks the citations', () => {
    const hits = search(passages(docs), 'fotossintese sombra irrigacao agua', 6);
    const msgs = groundedMessages('?', hits);
    expect(msgs[0].content).toMatch(/\[1, p\. 12\]/);
    expect(msgs[1].content).toMatch(/\[\d, p\. \d\]/);
    const n1 = hits.find((h) => h.doc === 'd1');
    const idx = [...new Set(hits.map((h) => h.doc))].indexOf('d1') + 1;
    const r = checkCitations(`Caiu 30% [${idx}, p. ${n1.page}]. Invented [${idx}, p. 99]. Bad [9, p. 1].`, hits);
    expect(r.cited).toEqual([{ n: idx, doc: 'd1', name: 'Silva 2020.pdf', page: n1.page }]);
    expect(r.invalid).toEqual([`[${idx}, p. 99]`, '[9, p. 1]']);
  });
  it('answers through the model and reports empty searches', async () => {
    const { ask, calls } = fakeAsk({ text: 'Reduziu 40% [1, p. 5].' });
    const r = await askDocuments(ask, docs, 'irrigacao gotejamento consumo');
    expect(calls).toHaveLength(1);
    expect(r.cited[0]).toMatchObject({ doc: 'd2', page: 5 });
    expect((await askDocuments(ask, docs, 'xyzzy')).empty).toBe(true);
  });
});

group('long summaries', () => {
  it('summarizes part by part and then combines, keeping pages', async () => {
    const big = Array.from({ length: 12 }, (_, i) => `[page ${i + 1}]\n${'Conteudo da pagina. '.repeat(60)}`).join('\n\n');
    const ps = parts(splitPages(big), 3000);
    expect(ps.length).toBeGreaterThan(2);
    expect(ps[0].from).toBe(1);
    const { ask, calls } = fakeAsk((req, n) => ({ text: n <= ps.length ? `- ponto (p. ${n})` : '# Resumo final' }));
    const seen = [];
    const r = await summarize(ask, big, { partSize: 3000, length: 'short', onPart: (i) => seen.push(i) });
    expect(calls).toHaveLength(ps.length + 1);
    expect(r.parts).toHaveLength(ps.length);
    expect(r.text).toBe('# Resumo final');
    expect(calls.at(-1).messages[1].content).toMatch(/Pages 1 to/);
    expect(seen).toHaveLength(ps.length);
  });
  it('uses one call for a short text', async () => {
    const { ask, calls } = fakeAsk({ text: 'ok' });
    await summarize(ask, 'Texto curto.');
    expect(calls).toHaveLength(1);
  });
});

group('literature matrix', () => {
  it('fills one row per document and drops pages that do not exist', async () => {
    const { ask } = fakeAsk({ json: { authors: 'SILVA, A.', year: '2020', title: 'Fotossintese', objective: { text: 'Medir a fotossintese', page: 1 }, method: { text: '40 plantas, 12 semanas', page: 2 }, findings: { text: 'Queda de 30%', page: 3 }, limitations: { text: 'Uma especie', page: 42 } } });
    const rows = await buildMatrix(ask, [docs[0]]);
    expect(rows[0].reference).toBe('SILVA, A. (2020) Fotossintese');
    expect(rows[0].method).toEqual({ text: '40 plantas, 12 semanas', page: 2 });
    expect(rows[0].limitations.page).toBe(null);
    expect(matrixMarkdown(rows)).toMatch(/40 plantas, 12 semanas \(p\. 2\)/);
    expect(matrixSheets(rows, 'en').sheets[0].rows[0][0]).toBe('Reference');
    expect(matrixRow({}, docs[1]).reference).toBe('Souza 2021.pdf');
  });
});

group('research question and objectives', () => {
  it('builds and checks the plan', async () => {
    const { ask } = fakeAsk({ json: { question: 'Q?', general: 'Analisar o efeito', specific: ['Identificar fatores', 'Conhecer o tema', 'Comparar grupos'], hypotheses: [{ h0: 'sem efeito', h1: 'efeito' }] } });
    const r = await buildResearch(ask, { theme: 'sombra' });
    expect(r.hypotheses).toHaveLength(1);
    expect(r.issues).toEqual([{ code: 'vague_verb', index: 1, text: 'Conhecer o tema' }]);
    expect(checkObjectives('Avaliar x', ['Medir y']).map((i) => i.code)).toEqual(['too_few']);
    expect(checkObjectives('The study', ['Identify a', 'Compare b', 'Assess c']).map((i) => i.code)).toEqual(['general_verb']);
  });
});

group('sample size', () => {
  it('matches the textbook values', () => {
    expect(sampleSize('proportion').n).toBe(385);
    expect(sampleSize('proportion', { population: 1000 }).n).toBe(278);
    expect(sampleSize('mean', { sd: 10, margin: 2 }).n).toBe(97);
    const t = sampleSize('twoMeans', { d: 0.5 });
    expect(t.perGroup).toBeGreaterThanOrEqual(63);
    expect(t.perGroup).toBeLessThanOrEqual(65);
    expect(t.total).toBe(t.perGroup * 2);
    expect(sampleSize('correlation', { r: 0.3 }).n).toBe(85);
    expect(sampleSize('twoProportions', { p1: 0.5, p2: 0.3 }).perGroup).toBe(93);
    const a = sampleSize('anova', { f: 0.25, groups: 3 });
    expect(a.perGroup).toBeGreaterThanOrEqual(50);
    expect(a.perGroup).toBeLessThanOrEqual(56);
    expect(sampleSize('proportion', { dropout: 0.2 }).n).toBe(482);
    expect(() => sampleSize('mean', {})).toThrow();
    expect(() => sampleSize('nope')).toThrow();
  });
  it('gives the power of a two sample test', () => {
    expect(powerTwoMeans(64, 0.5)).toBeGreaterThan(0.79);
    expect(powerTwoMeans(64, 0.5)).toBeLessThan(0.82);
  });
  it('puts the sample size in the methodology prompt', () => {
    const m = methodMessages({ question: 'Q', sample: sampleSize('proportion') });
    expect(m[1].content).toMatch(/Computed sample size: 385/);
  });
});

group('abstract and tone', () => {
  it('writes the resumo and abstract and checks NBR 6028', async () => {
    const long = Array.from({ length: 160 }, () => 'palavra').join(' ');
    const { ask } = fakeAsk({ json: { resumo: long, palavrasChave: ['a', 'b', 'c'], abstract: 'Too short.', keywords: ['a'] } });
    const r = await writeAbstract(ask, 'texto', { kind: 'dissertacao' });
    expect(r.resumo.check.issues).toEqual([]);
    expect(r.abstract.check.issues.map((i) => i.code)).toEqual(['short', 'keywords']);
    expect(checkAbstract('a\n\nb', ['x', 'y', 'z'], 'evento').issues.map((i) => i.code)).toContain('paragraphs');
  });
  it('flags informal sentences and builds the review prompt', () => {
    const c = toneChecks('Eu acho que isso é muito legal! Os resultados indicam relação.');
    expect(c.map((x) => x.code)).toEqual(expect.arrayContaining(['first_person', 'colloquial', 'exclamation']));
    expect(c.every((x) => !/indicam/.test(x.sentence))).toBe(true);
    expect(toneMessages('Eu acho.')[1].content).toMatch(/first_person/);
  });
});

group('defesa deck', () => {
  it('builds the slides from the project with notes and timings', () => {
    const deck = defesaDeck({
      title: 'Fotossintese na sombra', author: 'Ana', advisor: 'Prof. B', program: 'PPG Botanica', year: 2026, minutes: 20,
      research: { problem: 'Pouco se sabe.', question: 'Como a sombra afeta?', general: 'Analisar', specific: ['Medir', 'Comparar'] },
      chapters: [{ title: 'Introdução', markdown: 'Intro.' }, { title: 'Metodologia', markdown: 'Usamos 40 plantas. Medimos por 12 semanas.' }, { title: 'Resultados e discussão', markdown: 'Caiu 30%. Foi significativo.' }, { title: 'Conclusão', markdown: 'A sombra reduz a fotossintese.' }],
      references: ['SILVA, A. **Livro**. 2020.']
    });
    const titles = deck.slides.map((s) => s.title);
    expect(titles).toEqual(['Problema e pergunta de pesquisa', 'Objetivos', 'Metodologia', 'Resultados e discussão', 'Conclusões', 'Limitações e trabalhos futuros', 'Referências principais', 'Obrigado(a)']);
    expect(deck.slides[2].bullets).toEqual(['Usamos 40 plantas.', 'Medimos por 12 semanas.']);
    expect(deck.slides[0].notes).toMatch(/\(3 min\)/);
    expect(deck.slides[6].bullets[0]).toBe('SILVA, A. Livro. 2020.');
    expect(deck.subtitle).toBe('PPG Botanica, 2026');
  });
});
