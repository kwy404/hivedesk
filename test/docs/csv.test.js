import { describe, it, expect } from 'vitest';
import { detectDelimiter, parseCsv, csvNumber, readCsv, writeCsv } from '../../src/docs/csv.js';
import { structureOf } from '../../src/docs/model.js';

describe('csv', () => {
  it('detects delimiters', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    expect(detectDelimiter('a|b\n1|2')).toBe('|');
  });

  it('parses quoted fields with line breaks and escaped quotes', () => {
    expect(parseCsv('a,"b\nc","d ""x"""\r\n1,2,3\n')).toEqual([['a', 'b\nc', 'd "x"'], ['1', '2', '3']]);
    expect(parseCsv('a,,c')).toEqual([['a', '', 'c']]);
  });

  it('reads numbers in both styles', () => {
    expect(csvNumber('1,234.5')).toBe(1234.5);
    expect(csvNumber('1.234,5')).toBe(1234.5);
    expect(csvNumber('1,5')).toBe(1.5);
    expect(csvNumber('12%')).toBeCloseTo(0.12);
    expect(csvNumber('1.234.567')).toBe(1234567);
    expect(csvNumber('abc')).toBe(null);
    expect(csvNumber('')).toBe(null);
  });

  it('reads a workbook with formulas and writes values back', () => {
    const book = readCsv('Item;Valor\nA;10\nB;2,5\nTotal;=SUM(B2:B3)\n', { name: 'contas.csv' });
    expect(book.sheets[0].name).toBe('contas');
    expect(book.sheets[0].cells.B3.v).toBe(2.5);
    expect(book.sheets[0].cells.B4.f).toBe('SUM(B2:B3)');
    const out = writeCsv(book);
    expect(out).toBe('Item,Valor\r\nA,10\r\nB,2.5\r\nTotal,12.5\r\n');
    expect(writeCsv(book, { values: false, delimiter: ';' })).toContain('Total;=SUM(B2:B3)');
  });

  it('round trips structure with formulas kept', () => {
    const book = readCsv('n,"x, y"\n1,"say ""hi"""\n2,=A2*2\n');
    const back = readCsv(writeCsv(book, { values: false }));
    expect(structureOf(back)).toEqual(structureOf(book));
    expect(writeCsv(book, { bom: true }).startsWith('﻿')).toBe(true);
  });
});
