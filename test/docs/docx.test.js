import { describe, it, expect } from 'vitest';
import { readDocx, writeDocx, tableGrid, splitLines } from '../../src/docs/docx.js';
import { normDoc, structureOf, runsOf } from '../../src/docs/model.js';
import { unzipAsync } from '../../src/files/zip.js';
import { fromUtf8 } from '../../src/files/util.js';

// A 1x1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const sample = () => normDoc({
  title: 'Relatorio',
  page: { size: 'Letter', landscape: true, margins: { t: 2, r: 1.5, b: 2, l: 3 } },
  header: runsOf('Empresa'),
  footer: runsOf('Pagina'),
  blocks: [
    { t: 'p', style: 'title', runs: runsOf('Relatorio') },
    { t: 'p', style: 'subtitle', runs: runsOf('Resumo do ano') },
    { t: 'toc' },
    { t: 'p', style: 'h1', runs: runsOf('Introducao') },
    { t: 'p', align: 'justify', runs: [{ text: 'Texto ' }, { text: 'forte', b: true }, { text: ' e ' }, { text: 'italico', i: true, color: '#c00000' }, { text: ' link', link: 'https://example.org' }, { text: '2', sup: true }, { text: ' mark', hl: '#ffff00' }] },
    { t: 'p', list: { type: 'bullet', level: 0 }, runs: runsOf('um') },
    { t: 'p', list: { type: 'bullet', level: 1 }, runs: runsOf('dois') },
    { t: 'p', list: { type: 'number', level: 0 }, runs: runsOf('primeiro') },
    { t: 'p', style: 'quote', runs: runsOf('Uma citacao') },
    { t: 'p', style: 'code', runs: runsOf('let x = 1') },
    { t: 'table', header: true, widths: [30, 70], rows: [[{ runs: runsOf('A') }, { runs: runsOf('B'), fill: '#eeeeee' }], [{ runs: runsOf('c'), colspan: 2 }], [{ runs: runsOf('d'), rowspan: 2 }, { runs: runsOf('e') }], [{ runs: runsOf('f') }]] },
    { t: 'hr' },
    { t: 'image', src: PNG, w: 40, h: 40, alt: 'ponto' },
    { t: 'pagebreak' },
    { t: 'p', style: 'h2', runs: runsOf('Fim') }
  ]
});

describe('docx', () => {
  it('round trips the structure of a document', async () => {
    const doc = sample();
    const bytes = await writeDocx(doc);
    const back = await readDocx(bytes);
    expect(structureOf(back)).toEqual(structureOf(doc));
    expect(back.title).toBe('Relatorio');
    expect(back.page).toMatchObject({ size: 'Letter', landscape: true });
    expect(back.page.margins.l).toBeCloseTo(3, 1);
    expect(back.header[0].text).toBe('Empresa');
    expect(back.footer[0].text).toBe('Pagina');
  });

  it('keeps run formatting, links, fills and spans', async () => {
    const back = await readDocx(await writeDocx(sample()));
    const p = back.blocks.find((b) => b.align === 'justify');
    expect(p.runs.find((r) => r.text === 'forte').b).toBe(true);
    expect(p.runs.find((r) => r.text === 'italico')).toMatchObject({ i: true, color: '#c00000' });
    expect(p.runs.find((r) => r.link).link).toBe('https://example.org');
    expect(p.runs.find((r) => r.text === '2').sup).toBe(true);
    expect(p.runs.find((r) => r.text === ' mark').hl).toBe('#ffff00');
    const t = back.blocks.find((b) => b.t === 'table');
    expect(t.header).toBe(true);
    expect(t.rows[0][1].fill).toBe('#eeeeee');
    expect(t.rows[1][0].colspan).toBe(2);
    expect(t.rows[2][0].rowspan).toBe(2);
    expect(t.widths[0]).toBeCloseTo(30, 0);
    const im = back.blocks.find((b) => b.t === 'image');
    expect(im.src.startsWith('data:image/png;base64,')).toBe(true);
    expect(im.alt).toBe('ponto');
  });

  it('writes a valid package with styles from the theme', async () => {
    const bytes = await writeDocx(sample(), { theme: 'forest' });
    const names = (await unzipAsync(bytes)).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/header1.xml', 'word/footer1.xml', 'word/media/image1.png']));
    const styles = fromUtf8((await unzipAsync(bytes)).find((e) => e.name === 'word/styles.xml').data);
    expect(styles).toContain('1E4D3A');
  });

  it('rejects files that are not Word documents', async () => {
    await expect(readDocx(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ code: 'bad_file' });
  });

  it('builds a grid for merged table cells and splits lines', () => {
    const g = tableGrid([[{ colspan: 2 }], [{ rowspan: 2 }, {}], [{}]]);
    expect(g[0][1].origin).toBe(false);
    expect(g[2][0].top).toBe(false);
    expect(g[2][1]).toBeTruthy();
    expect(splitLines([{ text: 'a\nb', b: true }])).toEqual([[{ text: 'a', b: true }], [{ text: 'b', b: true }]]);
  });
});
