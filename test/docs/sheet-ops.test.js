import { describe, it, expect } from 'vitest';
import * as F from '../../src/docs/formula.js';
import { sortRange, fillRange, mergeRange, unmergeRange, mergeAt, columnValues, hiddenRows, functionHints, compareValues } from '../../ui/docs/sheet-ops.js';

const make = (cells) => { const sh = { name: 'Sheet1', cells, cols: {}, rows: {}, merges: [], charts: [] }; return { sh, book: { sheets: [sh] } }; };
const calcOf = (book) => F.createCalc(book);

describe('sheet operations', () => {
  it('compares numbers before text and keeps empty cells last', () => {
    const v = [null, 'b', 3, 'a', 1].sort((a, b) => compareValues(a, b));
    expect(v).toEqual([1, 3, 'a', 'b', null]);
    expect([1, null, 3].sort((a, b) => compareValues(a, b, true))).toEqual([3, 1, null]);
  });

  it('sorts rows by a column with a header and moves formulas with their row', () => {
    const { sh, book } = make({ A1: { v: 'Name' }, B1: { v: 'Score' }, A2: { v: 'Ana' }, B2: { v: 7 }, C2: { f: 'B2*2' }, A3: { v: 'Bia' }, B3: { v: 3 }, C3: { f: 'B3*2' }, A4: { v: 'Caio' }, B4: { v: 9 }, C4: { f: 'B4*2' } });
    expect(sortRange(sh, F, calcOf(book), { c1: 0, r1: 0, c2: 2, r2: 3 }, 1, { header: true })).toBe(true);
    expect(sh.cells.A1.v).toBe('Name');
    expect([sh.cells.A2.v, sh.cells.A3.v, sh.cells.A4.v]).toEqual(['Bia', 'Ana', 'Caio']);
    expect(sh.cells.C2.f).toBe('B2*2');
    expect(sh.cells.C4.f).toBe('B4*2');
    expect(calcOf(book).value(sh, 'C2')).toBe(6);
    sortRange(sh, F, calcOf(book), { c1: 0, r1: 0, c2: 2, r2: 3 }, 0, { header: true, desc: true });
    expect(sh.cells.A2.v).toBe('Caio');
  });

  it('fills a number series, a numbered text and formulas down and right', () => {
    const { sh } = make({ A1: { v: 1 }, A2: { v: 3 }, B1: { v: 'Item 1' }, C1: { f: 'A1*10' } });
    fillRange(sh, F, { c1: 0, r1: 0, c2: 0, r2: 1 }, { c1: 0, r1: 0, c2: 0, r2: 4 });
    expect([sh.cells.A3.v, sh.cells.A4.v, sh.cells.A5.v]).toEqual([5, 7, 9]);
    fillRange(sh, F, { c1: 1, r1: 0, c2: 1, r2: 0 }, { c1: 1, r1: 0, c2: 1, r2: 2 });
    expect([sh.cells.B2.v, sh.cells.B3.v]).toEqual(['Item 2', 'Item 3']);
    fillRange(sh, F, { c1: 2, r1: 0, c2: 2, r2: 0 }, { c1: 2, r1: 0, c2: 2, r2: 2 });
    expect(sh.cells.C3.f).toBe('A3*10');
    fillRange(sh, F, { c1: 2, r1: 0, c2: 2, r2: 0 }, { c1: 2, r1: 0, c2: 3, r2: 0 });
    expect(sh.cells.D1.f).toBe('B1*10');
  });

  it('repeats a single text and fills upward backwards', () => {
    const { sh } = make({ A3: { v: 'x' }, B3: { v: 5 }, B4: { v: 6 } });
    fillRange(sh, F, { c1: 0, r1: 2, c2: 0, r2: 2 }, { c1: 0, r1: 0, c2: 0, r2: 2 });
    expect([sh.cells.A1.v, sh.cells.A2.v]).toEqual(['x', 'x']);
    fillRange(sh, F, { c1: 1, r1: 2, c2: 1, r2: 3 }, { c1: 1, r1: 0, c2: 1, r2: 3 });
    expect([sh.cells.B1.v, sh.cells.B2.v]).toEqual([3, 4]);
  });

  it('merges keeping the top left value and unmerges', () => {
    const { sh } = make({ A1: { v: 'Title' }, B1: { v: 'gone' } });
    expect(mergeRange(sh, F, { c1: 0, r1: 0, c2: 2, r2: 0 })).toEqual({ merged: true, dropped: 1 });
    expect(sh.merges).toEqual(['A1:C1']);
    expect(sh.cells.B1).toBeUndefined();
    expect(mergeAt(sh, F, 1, 0)?.ref).toBe('A1:C1');
    mergeRange(sh, F, { c1: 1, r1: 0, c2: 3, r2: 1 });
    expect(sh.merges).toEqual(['B1:D2']);
    expect(unmergeRange(sh, F, { c1: 2, r1: 1, c2: 2, r2: 1 })).toBe(1);
    expect(sh.merges).toEqual([]);
  });

  it('lists column values and hides the rows a filter leaves out', () => {
    const { sh, book } = make({ A1: { v: 'City' }, A2: { v: 'Recife' }, A3: { v: 'Natal' }, A4: { v: 'Recife' }, A5: { f: '"Na"&"tal"' } });
    const calc = calcOf(book);
    expect(columnValues(sh, F, calc, 0, 1, 5, {})).toEqual(['Natal', 'Recife', '']);
    const hidden = hiddenRows(sh, F, calc, { col: 0, from: 1, to: 4, keep: new Set(['Natal']) }, {});
    expect([...hidden]).toEqual([1, 3]);
  });

  it('suggests function names while typing a formula', () => {
    expect(functionHints(F, '=SU')).toContain('SUM');
    expect(functionHints(F, '=A1+vlo')).toEqual(['VLOOKUP']);
    expect(functionHints(F, 'SU')).toEqual([]);
  });
});
