import { describe as group, it, expect } from 'vitest';
import { newProject, addChapter, moveChapter, updateChapter, projectProgress, outlineMarkdown, outlineMessages, draftMessages, draftChapter, projectToPaper, projectSummary, TARGET_WORDS } from '../../src/study/project.js';
import { paperPdf, paperDocx } from '../../src/study/paper.js';
import { unzip } from '../../src/files/zip.js';
import { checkPdf } from './pdfcheck.js';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const ref = { type: 'book', authors: 'Gil, Antonio Carlos', title: 'Como elaborar projetos de pesquisa', place: 'São Paulo', publisher: 'Atlas', year: 2017 };

group('thesis project', () => {
  it('starts with the chapters and sections of its kind and a word target', () => {
    const p = newProject({ title: 'Ensino remoto', kind: 'dissertacao' }, NOW);
    expect(p.level).toBe('mestrado');
    expect(p.chapters.length).toBeGreaterThanOrEqual(4);
    expect(p.chapters[0].title).toMatch(/Introdu/);
    expect(p.chapters[0].sections).toContain('Objetivos');
    const total = p.chapters.reduce((a, c) => a + c.target, 0);
    expect(Math.abs(total - TARGET_WORDS.dissertacao) / TARGET_WORDS.dissertacao).toBeLessThan(0.05);
    expect(newProject({ kind: 'nada' }).kind).toBe('trabalho');
  });

  it('adds, moves and updates chapters, and a real draft moves the status forward', () => {
    const p = newProject({ title: 'T', kind: 'tcc' }, NOW);
    const first = p.chapters[0].id;
    const c = addChapter(p, '  Estudo de caso ', first);
    expect(p.chapters[1].id).toBe(c.id);
    expect(c.title).toBe('Estudo de caso');
    expect(moveChapter(p, c.id, -1)).toBe(true);
    expect(p.chapters[0].id).toBe(c.id);
    expect(moveChapter(p, c.id, -1)).toBe(false);
    updateChapter(p, c.id, { markdown: 'palavra '.repeat(40), sections: [' a ', '', 'b'], status: 'bogus' });
    expect(c.status).toBe('draft');
    expect(c.sections).toEqual(['a', 'b']);
    expect(updateChapter(p, 'none', {})).toBe(null);
  });

  it('reports progress, words per day to the due date and chapters without citations', () => {
    const p = newProject({ title: 'T', kind: 'tcc', due: '2026-12-21' }, NOW);
    const mid = p.chapters[1];
    updateChapter(p, mid.id, { markdown: 'texto '.repeat(400) });
    updateChapter(p, p.chapters[0].id, { markdown: 'intro [@gil2017elaborar] '.repeat(10), status: 'done' });
    const pr = projectProgress(p, NOW);
    expect(pr.words).toBe(400 + 20);
    expect(pr.done).toBe(1);
    expect(pr.daysLeft).toBe(11);
    expect(pr.wordsPerDay).toBe(Math.ceil((TARGET_WORDS.tcc - 420) / 11));
    expect(pr.uncited).toEqual([mid.id]);
    expect(pr.chapters[0].citations).toBe(10);
    const s = projectSummary(p);
    expect(s).toMatchObject({ title: 'T', words: 420, done: 1 });
  });

  it('writes an ABNT numbered outline', () => {
    const p = newProject({ title: 'T', kind: 'tcc' }, NOW);
    const md = outlineMarkdown(p);
    expect(md).toMatch(/^## 1 INTRODUÇÃO/);
    expect(md).toContain('### 1.3 Objetivos');
  });

  it('drafts a chapter section by section with only the project sources and the notes', async () => {
    const p = newProject({ title: 'Ensino remoto', kind: 'tcc' }, NOW);
    p.references = [ref];
    p.research = { question: 'Como o ensino remoto afetou a aprendizagem?' };
    const c = p.chapters[0];
    c.sections = ['Contexto', 'Objetivos'];
    c.notes = 'minhas anotacoes sobre a pandemia';
    const seen = [];
    await draftChapter(async (req) => { seen.push(req.messages); return { text: `## Titulo repetido\nTexto da secao ${seen.length} [@gil2017elaborar].` }; }, p, c.id, { words: 800 });
    expect(seen).toHaveLength(2);
    expect(seen[0][0].content).toContain('gil2017elaborar');
    expect(seen[0][1].content).toContain('minhas anotacoes');
    expect(seen[0][1].content).toContain('Write the section: Contexto');
    expect(seen[1][1].content).toContain('Texto da secao 1');
    expect(c.markdown).toBe('## Contexto\n\nTexto da secao 1 [@gil2017elaborar].\n\n## Objetivos\n\nTexto da secao 2 [@gil2017elaborar].');
    expect(c.status).toBe('draft');
    expect(outlineMessages(p, c.id)[1].content).toContain('Research question');
    expect(() => draftMessages(p, 'x')).toThrow(/not found/);
  });

  it('exports to a valid PDF and DOCX with the chapters and the references', () => {
    const p = newProject({ title: 'Ensino remoto no Brasil', kind: 'tcc', authors: ['Maria Silva'], city: 'Recife', institution: 'UFX' }, NOW);
    p.references = [ref];
    updateChapter(p, p.chapters[0].id, { markdown: '## Contexto\n\nSegundo Gil [@gil2017elaborar, p. 3], pesquisar exige plano.' });
    const paper = projectToPaper(p);
    expect(paper.sections[0].markdown).toMatch(/^### Contexto/);
    const pdf = checkPdf(paperPdf(paper).bytes);
    expect(pdf.problems).toEqual([]);
    expect(pdf.ok).toBe(true);
    expect(pdf.text).toContain('Contexto');
    expect(pdf.text).toContain('GIL');
    const files = unzip(paperDocx(paper).bytes);
    expect(files.some((f) => f.name === 'word/document.xml')).toBe(true);
  });
});
