import { describe as group, it, expect } from 'vitest';
import { paperDocument, paperPdf, paperDocx, paperOutline, paperChecks, resolveCitations, paperFiles, natureText } from '../../src/study/paper.js';
import { latexFiles, latexZip, markdownToLatex, texEscape } from '../../src/study/latex.js';
import { unzip } from '../../src/files/zip.js';
import { checkPdf } from './pdfcheck.js';

const refs = [
  { type: 'book', authors: 'Gil, Antonio Carlos', title: 'Como elaborar projetos de pesquisa', edition: '6', place: 'São Paulo', publisher: 'Atlas', year: 2017 },
  { type: 'article', authors: 'Lima, Ana; Costa, Bruno', title: 'Ensino remoto', container: 'Revista Educação', volume: '3', issue: '1', pages: '1-20', year: 2021 }
];
const base = {
  kind: 'tcc', title: 'A educação a distância no Brasil', subtitle: 'desafios e perspectivas', authors: ['Maria da Silva'],
  institution: 'Universidade Federal de Exemplo', course: 'Pedagogia', city: 'Recife', year: 2026, advisor: 'Prof. Dr. João Souza',
  date: '2026-12-11', instructor: 'Dr. Smith',
  abstract: { text: 'Este trabalho analisa a educação a distância. '.repeat(30), keywords: ['educação', 'ensino remoto', 'tecnologia'] },
  abstractEn: { text: 'This work analyzes distance learning. '.repeat(30), keywords: ['education', 'remote teaching', 'technology'] },
  sections: [
    { title: 'Introdução', markdown: 'A pesquisa parte de Gil [@gil2017elaborar, p. 12] e de estudos recentes [@lima2021ensino].\n\n' + 'Texto do desenvolvimento. '.repeat(80) },
    { title: 'Contexto histórico', level: 2, markdown: '> Uma citação direta longa que ocupa mais de três linhas no texto e por isso vai recuada a quatro centímetros da margem.' },
    { title: 'Conclusão', markdown: 'Fim do trabalho.' }
  ],
  references: refs
};

group('citations in the text', () => {
  it('resolves keys with pages per style and reports missing keys', () => {
    const r = resolveCitations('Veja [@gil2017elaborar, p. 12] e [@lima2021ensino; @gil2017elaborar] e [@nada].', refs, 'abnt');
    expect(r.text).toContain('(Gil, 2017, p. 12)');
    expect(r.text).toContain('(Lima; Costa, 2021; Gil, 2017)');
    expect(r.text).toContain('[@nada]');
    expect(r.missing).toEqual(['nada']);
    expect(resolveCitations('[@gil2017elaborar, p. 5]', refs, 'apa').text).toBe('(Gil, 2017, p. 5)');
    expect(resolveCitations('[@gil2017elaborar, p. 5]', refs, 'mla').text).toBe('(Gil 5)');
  });
});

group('ABNT', () => {
  it('builds capa, folha de rosto, aprovacao, resumo, abstract, sumario, numbered text and references', () => {
    const d = paperDocument({ ...base, style: 'abnt' });
    const heads = d.blocks.filter((b) => b.type === 'heading').map((b) => b.text);
    expect(heads).toEqual(['RESUMO', 'ABSTRACT', '1 INTRODUÇÃO', '1.1 CONTEXTO HISTÓRICO', '2 CONCLUSÃO', 'REFERÊNCIAS']);
    expect(d.blocks.some((b) => b.type === 'toc')).toBe(true);
    expect(d.blocks.findIndex((b) => b.type === 'section')).toBeGreaterThan(d.blocks.findIndex((b) => b.type === 'toc'));
    expect(natureText({ ...base, kind: 'dissertacao', program: 'Educação', area: 'Educação' })).toContain('título de Mestre em Educação');
  });
  it('makes a valid PDF with page numbers from the text on, counted from the folha de rosto', () => {
    const r = paperPdf({ ...base, style: 'abnt' });
    const c = checkPdf(r.bytes);
    expect(c.problems).toEqual([]);
    expect(c.count).toBe(r.pages);
    expect(c.pages[0]).toContain('UNIVERSIDADE FEDERAL DE EXEMPLO');
    expect(c.pages[0]).toContain('RECIFE');
    expect(c.pages[1]).toContain('Trabalho de Conclusão de Curso apresentado');
    expect(c.text).toContain('SUMÁRIO');
    expect(c.text).toContain('(Gil, 2017, p. 12)');
    expect(c.text).toContain('GIL, Antonio Carlos.');
    // capa, rosto, aprovacao, resumo, abstract, sumario: the introduction is page 6
    expect(r.textStart).toBe(6);
    expect(r.toc[0]).toEqual({ text: '1 INTRODUÇÃO', level: 1, page: '6' });
    const introPage = c.pages.findIndex((p) => p.startsWith('1 INTRODUÇÃO'));
    expect(c.pages[introPage]).toMatch(/ 6$/);
    expect(c.pages[1]).not.toMatch(/ 1$/);
  });
  it('makes a DOCX with a restarted numbered section, the natureza indent and centered titles', () => {
    const r = paperDocx({ ...base, style: 'abnt' });
    const files = unzip(r.bytes);
    const doc = Buffer.from(files.find((f) => f.name === 'word/document.xml').data).toString('utf8');
    expect(doc).not.toMatch(/|/);
    expect(doc).toContain('<w:pgNumType w:start="6"/>');
    expect(doc).toMatch(/<w:ind w:left="4536" w:firstLine="0"\/>/);
    expect(doc).toMatch(/<w:jc w:val="center"\/><\/w:pPr><w:r>(?:<w:rPr>[^]*?<\/w:rPr>)?<w:t xml:space="preserve">REFERÊNCIAS/);
    expect(doc).toContain('Trabalho de Conclusão de Curso');
    expect((doc.match(/<w:p>/g) || []).length).toBe((doc.match(/<\/w:p>/g) || []).length);
  });
  it('lays out an article without capa (NBR 6022)', () => {
    const r = paperPdf({ ...base, style: 'abnt', kind: 'artigo' });
    const c = checkPdf(r.bytes);
    expect(c.ok).toBe(true);
    expect(c.pages[0]).toContain('A EDUCAÇÃO A DISTÂNCIA NO BRASIL');
    expect(c.pages[0]).toContain('RESUMO');
    expect(c.text).not.toContain('SUMÁRIO');
  });
});

group('APA and MLA', () => {
  it('APA: title page, page numbers on every page, hanging references', () => {
    const p = { ...base, style: 'apa', lang: 'en', kind: 'trabalho' };
    const r = paperPdf(p);
    const c = checkPdf(r.bytes);
    expect(c.ok).toBe(true);
    expect(c.pages[0]).toContain('Universidade Federal de Exemplo');
    expect(c.pages[0]).toContain('December 11, 2026');
    expect(c.pages[0]).toMatch(/ 1$/);
    expect(c.text).toContain('References');
    expect(c.text).toContain('(Gil, 2017, p. 12)');
    const doc = Buffer.from(unzip(paperDocx(p).bytes).find((f) => f.name === 'word/document.xml').data).toString('utf8');
    expect(doc).toContain('w:hanging="720"');
  });
  it('MLA: header block, surname page header and Works Cited', () => {
    const r = paperPdf({ ...base, style: 'mla', lang: 'en', kind: 'trabalho' });
    const c = checkPdf(r.bytes);
    expect(c.ok).toBe(true);
    expect(c.pages[0].startsWith('Maria da Silva Dr. Smith Pedagogia 11 December 2026')).toBe(true);
    expect(c.pages[0]).toContain('Silva 1');
    expect(c.text).toContain('Works Cited');
  });
});

group('outline, checks and files', () => {
  it('gives chapter outlines per kind and language', () => {
    expect(paperOutline('tese').map((s) => s.title)).toContain('Referencial teórico');
    expect(paperOutline('artigo', 'en')[0].title).toBe('Introduction');
  });
  it('flags what ABNT asks for and is missing', () => {
    const c = paperChecks({ style: 'abnt', kind: 'dissertacao', title: 'X', authors: ['A'], sections: [{ title: 'Capítulo', markdown: '[@x]' }] });
    expect(c).toEqual(expect.arrayContaining(['no_city', 'no_resumo', 'no_abstract', 'no_advisor', 'no_references', 'no_introduction', 'missing_citations']));
    expect(paperChecks({ ...base, style: 'abnt' })).toEqual([]);
  });
  it('returns PDF, DOCX and a LaTeX ZIP', async () => {
    const files = await paperFiles({ ...base, style: 'abnt' }, ['pdf', 'docx', 'latex']);
    expect(files.map((f) => f.name)).toEqual(['a-educacao-a-distancia-no-brasil.pdf', 'a-educacao-a-distancia-no-brasil.docx', 'a-educacao-a-distancia-no-brasil-latex.zip']);
    expect(Buffer.from(files[1].bytes.subarray(0, 2)).toString()).toBe('PK');
  });
});

group('LaTeX', () => {
  it('escapes and converts Markdown with citations', () => {
    expect(texEscape('50% & $x_1$')).toBe('50\\% \\& \\$x\\_1\\$');
    const t = markdownToLatex('Texto **forte** [@k, p. 3].\n\n- a\n- b\n\n| A | B |\n|---|---|\n| 1 | 2 |', { keys: new Set(['k']) });
    expect(t).toContain('\\textbf{forte} \\cite[p.~3]{k}.');
    expect(t).toContain('\\begin{itemize}');
    expect(t).toContain('\\begin{tabular}{ll}');
  });
  it('makes an abnTeX2 project with the .bib file', () => {
    const files = latexFiles({ ...base, style: 'abnt' });
    const tex = files.find((f) => f.name === 'main.tex').data;
    expect(tex).toContain('\\documentclass[12pt,openright,oneside,a4paper,brazil,english]{abntex2}');
    expect(tex).toContain('\\imprimircapa');
    expect(tex).toContain('\\tipotrabalho{Trabalho de Conclusão de Curso (Graduação)}');
    expect(tex).toContain('\\chapter{Introdução}');
    expect(tex).toContain('\\section{Contexto histórico}');
    expect(tex).toContain('\\begin{citacao}');
    expect(tex).toContain('\\cite[p.~12]{gil2017elaborar}');
    expect(tex).toContain('\\bibliography{referencias}');
    expect(files.find((f) => f.name === 'referencias.bib').data).toContain('@book{gil2017elaborar,');
    expect(latexFiles({ ...base, style: 'apa' })[0].data).toContain('{apa7}');
    expect(latexFiles({ ...base, style: 'mla' })[0].data).toContain('\\rhead{Silva \\thepage}');
    expect(unzip(latexZip({ ...base, style: 'abnt' })).map((f) => f.name)).toEqual(['main.tex', 'referencias.bib', 'LEIAME.txt']);
  });
});
