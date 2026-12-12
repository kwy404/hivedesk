import { describe, it, expect } from 'vitest';
import { readDocx, writeDocx } from '../../src/docs/docx.js';
import { docPdf } from '../../src/docs/pdf.js';
import { normDoc, runsOf } from '../../src/docs/model.js';

const doc = () => normDoc({ title: 'Trabalho', page: { size: 'A4', margins: { t: 3, r: 2, b: 2, l: 3 }, numbers: 'top-right' }, footer: runsOf('Universidade Federal'), blocks: [
  { t: 'p', style: 'h1', runs: runsOf('Introdução') },
  { t: 'p', align: 'justify', line: 1.5, indent: 1.25, runs: runsOf('Texto do corpo com espaçamento de um e meio.') },
  { t: 'p', line: 2, runs: runsOf('Linha dupla.') },
  { t: 'p', runs: runsOf('Normal.') }
] });

describe('document line spacing, indent and page numbers', () => {
  it('keep line spacing, first line indent, footer and page numbers through DOCX', async () => {
    const bytes = await writeDocx(doc());
    const back = await readDocx(bytes);
    const ps = back.blocks.filter((b) => b.t === 'p' && !b.style);
    expect(ps[0]).toMatchObject({ line: 1.5, indent: 1.25, align: 'justify' });
    expect(ps[1].line).toBe(2);
    expect(ps[2].line).toBeUndefined();
    expect(back.page.numbers).toBe('top-right');
    expect(back.footer.map((r) => r.text).join('')).toBe('Universidade Federal');
    expect(back.header).toBeUndefined();
  });

  it('bottom center numbers go in the footer next to its text', async () => {
    const d = doc();
    d.page.numbers = 'bottom-center';
    const back = await readDocx(await writeDocx(d));
    expect(back.page.numbers).toBe('bottom-center');
    expect(back.footer.map((r) => r.text).join('')).toBe('Universidade Federal');
  });

  it('drops unknown page number places and writes a PDF with the spacing', () => {
    expect(normDoc({ page: { numbers: 'left' } }).page.numbers).toBeUndefined();
    const pdf = docPdf(doc());
    expect(pdf.pages).toBeGreaterThan(0);
    expect(new TextDecoder('latin1').decode(pdf.bytes.slice(0, 5))).toBe('%PDF-');
  });
});
