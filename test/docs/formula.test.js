import { describe, it, expect } from 'vitest';
import * as F from '../../src/docs/formula.js';

const book = (cells, extra = []) => ({ sheets: [{ name: 'Sheet1', cells }, ...extra] });
const run = (cells, extra) => { const b = book(cells, extra); F.recalc(b); return b.sheets[0].cells; };

describe('formula engine', () => {
  it('converts addresses and ranges', () => {
    expect(F.colName(0)).toBe('A');
    expect(F.colName(27)).toBe('AB');
    expect(F.colIndex('AB')).toBe(27);
    expect(F.parseAddr('$C$12')).toEqual({ c: 2, r: 11 });
    expect(F.parseRange('B5:A1')).toEqual({ c1: 0, r1: 0, c2: 1, r2: 4 });
  });

  it('computes arithmetic, ranges, whole columns and text', () => {
    const c = run({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B1: { f: 'SUM(A1:A3)' }, B2: { f: 'AVERAGE(A:A)*2' }, B3: { f: 'IF(B1>5,"big","small")' }, B4: { f: 'LEFT("hello",2)&LEN("abc")' }, B5: { f: '2^3+10%' } });
    expect(c.B1.v).toBe(6);
    expect(c.B2.v).toBe(4);
    expect(c.B3.v).toBe('big');
    expect(c.B4.v).toBe('he3');
    expect(c.B5.v).toBeCloseTo(8.1);
  });

  it('looks up, counts and works across sheets', () => {
    const c = run({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B1: { v: 10 }, B2: { v: 20 }, B3: { v: 30 },
      C1: { f: 'VLOOKUP(2,A1:B3,2,FALSE)' }, C2: { f: 'INDEX(B1:B3,MATCH(3,A1:A3,0))' }, C3: { f: 'SUMIF(A1:A3,">1",B1:B3)' }, C4: { f: 'COUNTIF(A1:A3,2)' }, C5: { f: 'Data!A1+1' }, C6: { f: 'XLOOKUP(2,A1:A3,B1:B3)' } },
    [{ name: 'Data', cells: { A1: { v: 41 } } }]);
    expect(c.C1.v).toBe(20);
    expect(c.C2.v).toBe(30);
    expect(c.C3.v).toBe(50);
    expect(c.C4.v).toBe(1);
    expect(c.C5.v).toBe(42);
    expect(c.C6.v).toBe(20);
  });

  it('reports errors and cycles without throwing', () => {
    const c = run({ A1: { f: '1/0' }, A2: { f: 'IFERROR(1/0,"x")' }, A3: { f: 'B3' }, B3: { f: 'A3' }, A4: { f: 'NOPE(1)' }, A5: { f: 'Missing!A1' } });
    expect(c.A1.v).toEqual({ err: '#DIV/0!' });
    expect(c.A2.v).toBe('x');
    expect(F.isErr(c.A3.v)).toBe(true);
    expect(c.A4.v).toEqual({ err: '#NAME?' });
    expect(F.isErr(c.A5.v)).toBe(true);
  });

  it('handles dates, finance and number formats', () => {
    const c = run({ A1: { f: 'DATE(2024,1,31)' }, A2: { f: 'ROUND(PMT(0.01,12,1000),2)' }, A3: { f: 'TEXT(0.5,"0%")' } });
    expect(F.dateOf(c.A1.v)).toMatchObject({ y: 2024, m: 1, d: 31 });
    expect(c.A2.v).toBe(-88.85);
    expect(c.A3.v).toBe('50%');
    expect(F.formatNumber(1234.5, '#,##0.00')).toBe('1,234.50');
    expect(Object.keys(F.FUNCTIONS).length).toBeGreaterThan(100);
  });

  it('reads typed input like a spreadsheet', () => {
    expect(F.parseInput('=SUM(A1)')).toEqual({ f: 'SUM(A1)' });
    expect(F.parseInput('12,5')).toEqual({ v: 12.5 });
    expect(F.parseInput('10%')).toMatchObject({ v: 0.1 });
    expect(F.parseInput('hello')).toEqual({ v: 'hello' });
  });

  it('moves references when copying and inserting rows', () => {
    expect(F.shiftFormula('A1+$B$2+Sheet2!C3', 1, 1)).toBe('B2+$B$2+Sheet2!D4');
    const b = { sheets: [{ name: 'S', cells: { A1: { v: 1 }, A2: { f: 'A1*2' }, B5: { f: 'SUM(A1:A2)' } } }] };
    F.insertLines(b, 'S', 'row', 0, 1);
    expect(b.sheets[0].cells).toEqual({ A2: { v: 1 }, A3: { f: 'A2*2' }, B6: { f: 'SUM(A2:A3)' } });
    expect(F.referencesOf('A1+Sheet2!B2:C3')[1]).toMatchObject({ sheet: 'Sheet2', c1: 1, r1: 1, c2: 2, r2: 2 });
  });
});
