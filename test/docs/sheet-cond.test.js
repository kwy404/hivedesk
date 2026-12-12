import { describe, it, expect } from 'vitest';
import * as F from '../../src/docs/formula.js';
import { normBook } from '../../src/docs/model.js';
import { writeXlsx, readXlsx } from '../../src/docs/xlsx.js';
import { condStyles, condMatch, mixColor } from '../../ui/docs/sheet-ops.js';

describe('conditional formatting and frozen panes', () => {
  const book = normBook({ sheets: [{ name: 'Vendas', cells: { A1: { v: 10 }, A2: { v: 50 }, A3: { f: 'A1*9' }, B1: { v: 'Ana' }, B2: { v: 'Bia' }, B3: { v: 'ana' } }, freeze: { rows: 1, cols: 1 },
    cond: [{ range: 'A1:A3', rule: 'gt', a: 40, fill: '#FDE2E1', color: '#9B1C1C' }, { range: 'B1:B3', rule: 'dup', bold: true }, { range: 'A1:A3', rule: 'bar', fill: '#638EC6' }, { range: 'C1:C2', rule: 'empty', fill: '#FEF3C7' }] }] });

  it('colors the cells that meet each rule, formulas by their value', () => {
    const sh = book.sheets[0];
    const m = condStyles(sh, F, F.createCalc(book));
    expect(m.get('A1').fill).toBeFalsy();
    expect(m.get('A2')).toMatchObject({ fill: '#FDE2E1', color: '#9B1C1C' });
    expect(m.get('A3').fill).toBe('#FDE2E1');
    expect(m.get('A3').bar).toBe(1);
    expect(m.get('A1').bar).toBe(10 / 90);
    expect(m.get('B1').bold).toBe(true);
    expect(m.get('B2')).toBe(undefined);
    expect(m.get('C2').fill).toBe('#FEF3C7');
    expect(condMatch({ rule: 'between', a: 5, b: 1 }, 3)).toBe(true);
    expect(condMatch({ rule: 'contains', a: 'NA' }, 'Banana')).toBe(true);
    expect(condMatch({ rule: 'eq', a: '7' }, 7)).toBe(true);
    expect(mixColor('#000000', '#FFFFFF', 0.5)).toBe('#808080');
  });

  it('keeps the rules and the frozen panes in the XLSX file', async () => {
    const back = await readXlsx(await writeXlsx(book));
    const sh = back.sheets[0];
    expect(sh.freeze).toEqual({ rows: 1, cols: 1 });
    expect(sh.cond.map((c) => c.rule)).toEqual(['gt', 'dup', 'bar', 'empty']);
    expect(sh.cond[0]).toMatchObject({ range: 'A1:A3', a: 40 });
    expect(sh.cond[0].fill.toUpperCase()).toBe('#FDE2E1');
    expect(sh.cond[1].bold).toBe(true);
  });
});
