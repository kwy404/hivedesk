// CSV columns in pt-BR, money and accounting negatives read by numberparrot through the engine, and the
// isomorphic reader keeping its own rule without it.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { columnReader, candidatesFor, parseMoney } from '../../src/libs/numbers.js';
import { _setImporter, libsStatus } from '../../src/libs/index.js';
import { readCsv } from '../../src/docs/csv.js';
import docsPlugin from '../../src/docs/index.js';

afterEach(() => _setImporter(null));

const CSV = 'Produto;Qtd;Preço;Margem;Versão\nCafé;1,234;R$ 1.234,56;45%;v1.2\nPão;12,5;(R$ 10,00);5%;2.0\nLeite;3;R$ 7,90;-;3.1\n';
const v = (book, a) => book.sheets[0].cells[a]?.v;

describe('spreadsheet numbers with numberparrot', () => {
  it('the person locale goes first among the candidates', () => {
    expect(candidatesFor('pt-BR', ['en-US', 'pt-BR', 'de-DE'])).toEqual(['pt-BR', 'en-US', 'de-DE']);
    expect(candidatesFor('pt', ['en-US', 'pt-BR'])).toEqual(['pt-BR', 'en-US']);
    expect(candidatesFor('', ['en-US'])).toEqual(['en-US']);
  });

  it('reads a whole column: clear cells decide unclear ones, money and negatives in parentheses', async () => {
    const r = await columnReader({ lang: 'pt-BR' });
    const book = readCsv(CSV, { name: 'vendas.csv', delimiter: ';', column: r.column });
    expect(v(book, 'B2')).toBe(1.234);
    expect(v(book, 'B3')).toBe(12.5);
    expect(v(book, 'C2')).toBe(1234.56);
    expect(v(book, 'C3')).toBe(-10);
    expect(v(book, 'D2')).toBe(0.45);
    expect(v(book, 'E2')).toBe('v1.2');
    expect(v(book, 'A1')).toBe('Produto');
    expect((await libsStatus()).libs.find((l) => l.name === 'numberparrot').uses).toBeGreaterThan(0);
  });

  it('without the column reader the old rule stays (1,234 is a thousand, money stays text)', () => {
    const book = readCsv(CSV, { name: 'vendas.csv', delimiter: ';' });
    expect(v(book, 'B2')).toBe(1234);
    expect(v(book, 'C2')).toBe('R$ 1.234,56');
  });

  it('a reader that throws gives way to the old rule', () => {
    const book = readCsv('a;b\n1,5;2\n', { delimiter: ';', column: () => { throw new Error('x'); } });
    expect(v(book, 'A2')).toBe(1.5);
  });

  it('no reader when numberparrot cannot load', async () => {
    _setImporter(async () => { throw new Error('not installed'); });
    expect(await columnReader()).toBe(null);
    expect(await parseMoney('R$ 1,00')).toBe(null);
  });

  it('money with its currency', async () => {
    expect(await parseMoney('R$ 1.234,56')).toEqual({ amount: 1234.56, currency: 'BRL', symbol: 'R$' });
    expect(await parseMoney('abc')).toBe(null);
  });

  it('docs.import of a CSV uses it in the engine', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-num-'));
    try {
      const cmds = {};
      docsPlugin({ server: { command: (t, fn) => { cmds[t] = fn; }, route: () => {} }, config: { home } });
      const r = await cmds['docs.import']({ name: 'vendas.tsv', text: CSV.replace(/;/g, '\t'), lang: 'pt-BR' });
      expect(r.kind).toBe('sheet');
      expect(v(r.model, 'B2')).toBe(1.234);
      expect(v(r.model, 'C2')).toBe(1234.56);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});
