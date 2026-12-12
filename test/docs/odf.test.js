import { describe, it, expect } from 'vitest';
import { readOdt, writeOdt, readOds, writeOds, readOdp, writeOdp, toOpenFormula, fromOpenFormula, lengthPt } from '../../src/docs/odf.js';
import { normDoc, normBook, normDeck, structureOf, runsOf, titleSlide, contentSlide } from '../../src/docs/model.js';
import { unzipAsync } from '../../src/files/zip.js';
import { fromUtf8 } from '../../src/files/util.js';

const doc = () => normDoc({
  title: 'Relatorio',
  blocks: [
    { t: 'p', style: 'title', runs: runsOf('Relatorio') },
    { t: 'p', style: 'h1', runs: runsOf('Introducao') },
    { t: 'p', runs: [{ text: 'Texto ' }, { text: 'forte', b: true }, { text: ' e ' }, { text: 'italico', i: true }] },
    { t: 'p', list: { type: 'bullet', level: 0 }, runs: runsOf('um') },
    { t: 'p', list: { type: 'number', level: 0 }, runs: runsOf('primeiro') },
    { t: 'table', header: true, rows: [[{ runs: runsOf('A') }, { runs: runsOf('B') }], [{ runs: runsOf('c') }, { runs: runsOf('d') }]] },
    { t: 'p', style: 'h2', runs: runsOf('Fim') }
  ]
});

const book = () => normBook({
  title: 'Vendas',
  sheets: [
    { name: 'Dados', cells: { A1: { v: 'Mes', s: { b: true } }, B1: { v: 'Receita' }, A2: { v: 'Jan' }, B2: { v: 1200.5 }, A3: { v: 'Fev' }, B3: { v: 1500 }, B4: { f: 'SUM(B2:B3)' } }, merges: ['D1:E2'] },
    { name: 'Resumo', cells: { A1: { f: 'Dados!B4*2' } } }
  ]
});

describe('odf', () => {
  it('round trips the structure of a text document (ODT)', async () => {
    const d = doc();
    const bytes = await writeOdt(d);
    const names = (await unzipAsync(bytes)).map((e) => e.name);
    expect(names[0]).toBe('mimetype');
    expect(names).toEqual(expect.arrayContaining(['content.xml', 'styles.xml', 'meta.xml', 'META-INF/manifest.xml']));
    const back = await readOdt(bytes);
    expect(structureOf(back)).toEqual(structureOf(d));
    expect(back.title).toBe('Relatorio');
  });

  it('round trips values, formulas and merges of a spreadsheet (ODS)', async () => {
    const b = book();
    const bytes = await writeOds(b);
    const entries = await unzipAsync(bytes);
    expect(fromUtf8(entries.find((e) => e.name === 'mimetype').data)).toBe('application/vnd.oasis.opendocument.spreadsheet');
    const back = await readOds(bytes);
    expect(structureOf(back)).toEqual(structureOf(b));
    expect(back.sheets[0].cells.A1.s).toMatchObject({ b: true });
  });

  it('round trips the slides of a presentation (ODP)', async () => {
    const deck = normDeck({ title: 'Plano', slides: [titleSlide('Plano 2027', 'Equipe'), contentSlide('Metas', ['Crescer', 'Abrir lojas'], 'Falar devagar')] });
    const back = await readOdp(await writeOdp(deck));
    expect(structureOf(back)).toEqual(structureOf(deck));
  });

  it('converts formulas between OpenFormula and A1 syntax', () => {
    expect(toOpenFormula('SUM(B2:B3)')).toBe('of:=SUM([.B2:.B3])');
    expect(fromOpenFormula('of:=SUM([.B2:.B3])')).toBe('SUM(B2:B3)');
    expect(fromOpenFormula(toOpenFormula('Dados!B4*2'))).toBe('Dados!B4*2');
  });

  it('reads lengths in points', () => {
    expect(lengthPt('1in')).toBeCloseTo(72, 5);
    expect(lengthPt('12pt')).toBe(12);
    expect(lengthPt('2.54cm')).toBeCloseTo(72, 5);
  });
});
