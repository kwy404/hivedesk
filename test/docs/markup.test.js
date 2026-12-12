import { describe, it, expect } from 'vitest';
import { parseHtml, readHtml, writeHtml, readHtmlTables, readHtmlDeck, readMarkdown, writeMarkdown, readMarkdownTables, readMarkdownDeck, deckFromDoc } from '../../src/docs/markup.js';
import { normDoc, normBook, normDeck, structureOf, contentSlide, titleSlide } from '../../src/docs/model.js';

const doc = () => normDoc({
  title: 'Relatorio',
  blocks: [
    { t: 'p', style: 'title', runs: 'Relatorio anual' }, { t: 'p', style: 'subtitle', runs: '2026' },
    { t: 'p', style: 'h1', runs: 'Introducao' },
    { t: 'p', runs: 'Texto com **negrito**, *italico*, ~~riscado~~ e [um link](https://exemplo.org).' },
    { t: 'p', list: { type: 'bullet', level: 0 }, runs: 'um' }, { t: 'p', list: { type: 'bullet', level: 1 }, runs: 'dois' },
    { t: 'p', list: { type: 'number', level: 0 }, runs: 'tres' }, { t: 'p', list: { type: 'number', level: 0 }, runs: 'quatro' },
    { t: 'table', header: true, rows: [[{ runs: 'Item' }, { runs: 'a|b' }], [{ runs: '1' }, { runs: '2' }]] },
    { t: 'p', style: 'quote', runs: 'Uma citacao' },
    { t: 'p', style: 'code', runs: [{ text: 'const a = 1;\nconsole.log(a);' }] },
    { t: 'image', src: 'data:image/png;base64,iVBORw0KGgo=', alt: 'grafico' },
    { t: 'hr' }, { t: 'pagebreak' }, { t: 'p', style: 'h2', runs: 'Fim' }
  ]
});

describe('html parser', () => {
  it('handles void tags, implied ends and entities', () => {
    const r = parseHtml('<ul><li>a<li>b &amp; c&nbsp;<br>d</ul><p>x<p>y<script>if (a<b) {}</script>');
    const ul = r.children[0];
    expect(ul.children.map((c) => c.name)).toEqual(['li', 'li']);
    expect(ul.children[1].children[0]).toBe('b & c ');
    expect(r.children.filter((c) => c.name === 'p')).toHaveLength(2);
  });
});

describe('markdown', () => {
  it('round trips a document', () => {
    const d = doc();
    const md = writeMarkdown(d);
    expect(md).toContain('title: "Relatorio anual"');
    expect(md).toContain('# Introducao');
    expect(md).toContain('  - dois');
    expect(md).toContain('2. quatro');
    expect(md).toContain('a\\|b');
    expect(structureOf(readMarkdown(md))).toEqual(structureOf(d));
  });

  it('reads run formatting', () => {
    const p = readMarkdown('Texto **forte** e *leve* e `cod`').blocks[0];
    expect(p.runs.find((r) => r.text === 'forte').b).toBe(true);
    expect(p.runs.find((r) => r.text === 'leve').i).toBe(true);
    expect(p.runs.find((r) => r.text === 'cod').font).toBe('mono');
  });

  it('round trips workbook tables with formulas', () => {
    const b = normBook({ sheets: [{ name: 'Contas', cells: { A1: { v: 'Item' }, B1: { v: 'Valor' }, A2: { v: 'x' }, B2: { v: 3 }, B3: { f: 'SUM(B2:B2)' } } }, { name: 'Dois', cells: { A1: { v: 'ok' }, A2: { v: 2 } } }] });
    const md = writeMarkdown(b);
    expect(md).toContain('## Contas');
    expect(structureOf(readMarkdownTables(md))).toEqual(structureOf(b));
  });

  it('round trips a deck with notes', () => {
    const d = normDeck({ title: 'Plano', slides: [titleSlide('Plano 2027', 'Equipe'), contentSlide('Metas', ['crescer', 'contratar'], 'falar devagar'), contentSlide('Riscos', ['custos'])] });
    const md = writeMarkdown(d);
    expect(md.split('\n---\n').length).toBeGreaterThanOrEqual(3);
    expect(md).toContain('Note:\nfalar devagar');
    const back = readMarkdownDeck(md);
    expect(structureOf(back)).toEqual(structureOf(d));
    expect(back.title).toBe('Plano');
  });
});

describe('html', () => {
  it('round trips a document', () => {
    const d = doc();
    const html = writeHtml(d);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<h1 class="title">');
    const back = readHtml(html);
    expect(structureOf(back)).toEqual(structureOf(d));
    expect(back.blocks.find((b) => b.t === 'p' && b.runs.some((r) => r.link)).runs.find((r) => r.link).link).toBe('https://exemplo.org');
  });

  it('reads Google Docs exported HTML', () => {
    const g = '<html><head><style type="text/css">.c1{font-weight:700}.c2{font-style:italic}ol.lst-kix_a-0{}</style></head><body class="c5">'
      + '<p class="c3 title"><span>Meu doc</span></p><h1><span class="c1">Parte</span></h1>'
      + '<p><span class="c1">forte</span><span> e </span><span class="c2">leve</span> <a href="https://www.google.com/url?q=https://site.org/&amp;sa=D">site</a></p>'
      + '<ul class="lst-kix_a-0 start"><li><span>um</span></li></ul><ul class="lst-kix_a-1"><li><span>sub</span></li></ul>'
      + '<table><tr><td><p><span>A</span></p></td><td><p><span>B</span></p></td></tr></table></body></html>';
    const d = readHtml(g);
    expect(structureOf(d)).toEqual(['title:Meu doc', 'h1:Parte', 'p:forte e leve site', 'bullet0:p:um', 'bullet1:p:sub', 'table:1x2:A|B']);
    const p = d.blocks[2];
    expect(p.runs[0]).toMatchObject({ text: 'forte', b: true });
    expect(p.runs.find((r) => r.text === 'leve').i).toBe(true);
    expect(p.runs.find((r) => r.link).link).toBe('https://site.org/');
  });

  it('round trips workbooks and decks', () => {
    const b = normBook({ sheets: [{ name: 'Dados', cells: { A1: { v: 'Mes' }, B1: { v: 'Total' }, A2: { v: 'Jan' }, B2: { v: 12.5 } } }] });
    expect(structureOf(readHtmlTables(writeHtml(b)))).toEqual(structureOf(b));
    const d = normDeck({ slides: [titleSlide('Abertura', 'sub'), contentSlide('Pontos', ['a', 'b'], 'nota')] });
    d.slides[1].elements.push({ id: 'c1', type: 'chart', chart: 'bar', categories: ['x', 'y'], series: [{ name: 'S', values: [1, 2] }], x: 500, y: 130, w: 400, h: 300 });
    const back = readHtmlDeck(writeHtml(d));
    expect(structureOf(back)).toEqual(structureOf(normDeck(d)));
    expect(back.slides[1].elements.find((e) => e.type === 'chart').series[0].values).toEqual([1, 2]);
  });

  it('turns a document into slides', () => {
    const d = deckFromDoc(readMarkdown('# Capa\n\n## Um\n\n- a\n- b\n\n## Dois\n\ntexto'));
    expect(d.slides.map((s) => s.layout)).toEqual(['title', 'title-content', 'title-content']);
  });
});
