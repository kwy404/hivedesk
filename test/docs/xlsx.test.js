import { describe, it, expect } from 'vitest';
import { readXlsx, writeXlsx, unionRange, chartSeries } from '../../src/docs/xlsx.js';
import { normBook, structureOf } from '../../src/docs/model.js';
import { unzipAsync } from '../../src/files/zip.js';

const sample = () => normBook({
  title: 'Vendas',
  sheets: [
    {
      name: 'Dados',
      cells: {
        A1: { v: 'Mes', s: { b: true, fill: '#1f3a5f', color: '#ffffff', align: 'center' } },
        B1: { v: 'Receita', s: { b: true } },
        C1: { v: 'Custo', s: { b: true } },
        A2: { v: 'Jan' }, B2: { v: 1200.5, s: { fmt: '#,##0.00' } }, C2: { v: 800 },
        A3: { v: 'Fev' }, B3: { v: 1500 }, C3: { v: 900 },
        A4: { v: 'Total', s: { i: true, border: true } }, B4: { f: 'SUM(B2:B3)' }, C4: { f: 'SUM(C2:C3)' },
        D2: { f: 'B2-C2', s: { fmt: '0.0%' } }, E1: { v: true }, F1: { v: 'texto longo', s: { wrap: true } }
      },
      cols: { 0: 14, 5: 30 },
      rows: { 0: 24 },
      merges: ['G1:H2'],
      freeze: { rows: 1, cols: 1 },
      charts: [{ type: 'col', title: 'Receita x Custo', range: 'A1:C3', at: { c: 4, r: 5, w: 480, h: 288 } }, { type: 'pie', range: 'A1:B3', at: { c: 4, r: 22, w: 320, h: 240 } }]
    },
    { name: 'Resumo', cells: { A1: { f: 'Dados!B4*2' }, A2: { v: 'ok' } } }
  ]
});

describe('xlsx', () => {
  it('round trips sheets, values, formulas and merges', async () => {
    const book = sample();
    const back = await readXlsx(await writeXlsx(book));
    expect(structureOf(back)).toEqual(structureOf(book));
    expect(back.title).toBe('Vendas');
  });

  it('keeps formula results, styles, sizes, freeze and charts', async () => {
    const back = await readXlsx(await writeXlsx(sample()));
    const s = back.sheets[0];
    expect(s.cells.B4.v).toBeCloseTo(2700.5, 5);
    expect(back.sheets[1].cells.A1.v).toBeCloseTo(5401, 5);
    expect(s.cells.A1.s).toMatchObject({ b: true, fill: '#1f3a5f', color: '#ffffff', align: 'center' });
    expect(s.cells.B2.s.fmt).toBe('#,##0.00');
    expect(s.cells.D2.s.fmt).toBe('0.0%');
    expect(s.cells.A4.s).toMatchObject({ i: true, border: true });
    expect(s.cells.F1.s.wrap).toBe(true);
    expect(s.cells.E1.v).toBe(true);
    expect(s.cols[0]).toBe(14);
    expect(s.rows[0]).toBe(24);
    expect(s.freeze).toEqual({ rows: 1, cols: 1 });
    expect(s.charts.map((c) => c.type)).toEqual(['col', 'pie']);
    expect(s.charts[0].title).toBe('Receita x Custo');
    expect(s.charts[0].range).toBe('A1:C3');
    expect(s.charts[0].at).toMatchObject({ c: 4, r: 5 });
  });

  it('writes chart parts', async () => {
    const names = (await unzipAsync(await writeXlsx(sample()))).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['xl/charts/chart1.xml', 'xl/charts/chart2.xml', 'xl/drawings/drawing1.xml', 'xl/worksheets/_rels/sheet1.xml.rels']));
  });

  it('finds chart series with header row and category column', () => {
    const book = sample();
    const d = chartSeries(book.sheets[0].charts[0], book.sheets[0], book);
    expect(d.categories.values).toEqual(['Jan', 'Fev']);
    expect(d.series.map((x) => x.name)).toEqual(['Receita', 'Custo']);
    expect(d.series[1].values).toEqual([800, 900]);
  });

  it('unions references', () => {
    expect(unionRange(["'My Sheet'!$A$2:$A$5", "'My Sheet'!$C$1:$C$5"])).toBe('My Sheet!A1:C5');
    expect(unionRange([])).toBe(null);
  });

  it('rejects files that are not workbooks', async () => {
    await expect(readXlsx(new Uint8Array([80, 75, 3, 4]))).rejects.toMatchObject({ code: 'bad_file' });
  });
});
