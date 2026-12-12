// Round trips through the editors' import and export: files made by the chat (src/files) and by the editors
// (src/docs) are opened, saved again in their Office and OpenDocument formats, opened again, and must keep
// their structure (text, headings, lists, tables, cells and formulas, slides and notes). PDF, CSV, Markdown and
// HTML exports are checked for their content. Every template of the gallery exports to every format.
import { describe, it, expect } from 'vitest';
import { importFile, exportModel, kindOfName, SAVES } from '../../src/docs/convert.js';
import { listTemplates, fromTemplate } from '../../src/docs/templates.js';
import { structureOf, normDoc, normBook, normDeck, runsOf, contentSlide, titleSlide } from '../../src/docs/model.js';
import { docBlocks } from '../../src/docs/pdf.js';
import { makeFile } from '../../src/files/index.js';
import { pdfText } from '../smoke/lib/validate.mjs';

const MD = '# Relatorio anual\n\nTexto com **negrito** e *italico*.\n\n## Metas\n\n- Primeira meta\n- Segunda meta\n\n| Mes | Valor |\n|---|---|\n| Jan | 10 |\n| Fev | 20 |\n';
const again = async (m, fmt) => { const f = await exportModel(m, fmt); return importFile(f.name, f.bytes); };
const text = (bytes) => pdfText(Buffer.from(bytes));

describe('import and export', () => {
  it('maps file names to editors', () => {
    expect(kindOfName('a.DOCX')).toBe('doc');
    expect(kindOfName('b.csv')).toBe('sheet');
    expect(kindOfName('c.pptx')).toBe('deck');
    expect(kindOfName('d.exe')).toBeNull();
  });

  it('opens a DOCX made by the chat and keeps it through DOCX and ODT', async () => {
    const f = await makeFile({ format: 'docx', name: 'r.docx', content: MD });
    const m = await importFile(f.name, f.bytes);
    expect(m.kind).toBe('doc');
    const s = structureOf(m);
    expect(s).toEqual(expect.arrayContaining(['h1:Relatorio anual', 'h2:Metas', 'bullet0:p:Primeira meta', 'table:3x2:Mes|Valor/Jan|10/Fev|20']));
    expect(structureOf(await again(m, 'docx'))).toEqual(s);
    expect(structureOf(await again(m, 'odt'))).toEqual(s);
    expect(structureOf(await again(m, 'md'))).toEqual(s);
  });

  it('opens an XLSX made by the chat and keeps values and formulas through XLSX and ODS', async () => {
    const f = await makeFile({ format: 'xlsx', name: 't.xlsx', content: { columns: ['Item', 'Valor'], rows: [['A', 10], ['B', 2.5]] } });
    const m = await importFile(f.name, f.bytes);
    expect(m.kind).toBe('sheet');
    m.sheets[0].cells.B4 = { f: 'SUM(B2:B3)' };
    const s = structureOf(m);
    expect(structureOf(await again(m, 'xlsx'))).toEqual(s);
    expect(structureOf(await again(m, 'ods'))).toEqual(s);
    const csv = new TextDecoder().decode((await exportModel(m, 'csv')).bytes);
    expect(csv).toContain('12.5');
  });

  it('opens a PPTX made by the chat and keeps slides and notes through PPTX and ODP', async () => {
    const f = await makeFile({ format: 'pptx', name: 's.pptx', content: '# Plano\n\n## Um\n\n- a\n- b\n\n## Dois\n\n- c\n' });
    const m = await importFile(f.name, f.bytes);
    expect(m.kind).toBe('deck');
    expect(m.slides.length).toBeGreaterThanOrEqual(2);
    m.slides[0].notes = 'Falar devagar';
    const s = structureOf(m);
    expect(structureOf(await again(m, 'pptx'))).toEqual(s);
    expect(structureOf(await again(m, 'odp'))).toEqual(s);
  });

  it('keeps an editor document, workbook and deck through their Office formats', async () => {
    const doc = normDoc({ title: 'T', blocks: [{ t: 'p', style: 'title', runs: runsOf('T') }, { t: 'p', list: { type: 'number', level: 0 }, runs: runsOf('um') }, { t: 'p', list: { type: 'number', level: 1 }, runs: runsOf('dois') }, { t: 'pagebreak' }, { t: 'p', align: 'justify', runs: [{ text: 'fim', u: true }] }] });
    const book = normBook({ sheets: [{ name: 'A', cells: { A1: { v: 1 }, A2: { v: 2 }, A3: { f: 'A1+A2' } }, merges: ['C1:D2'] }, { name: 'B', cells: { A1: { f: 'A!A3*10' } } }] });
    const deck = normDeck({ slides: [titleSlide('Capa', 'Sub'), { ...contentSlide('Lista', ['x', 'y'], 'nota'), elements: [...contentSlide('Lista', ['x', 'y']).elements, { type: 'shape', shape: 'ellipse', x: 10, y: 10, w: 50, h: 50, fill: '#336699' }] }] });
    expect(structureOf(await again(doc, 'docx'))).toEqual(structureOf(doc));
    expect(structureOf(await again(book, 'xlsx'))).toEqual(structureOf(book));
    const d2 = await again(deck, 'pptx');
    expect(structureOf(d2).map((x) => x.title)).toEqual(['Capa', 'Lista']);
    expect(d2.slides[1].elements.some((e) => e.type === 'shape' && e.shape === 'ellipse')).toBe(true);
  });

  it('prints each kind to PDF with its text', async () => {
    const doc = fromTemplate({ template: 'abnt', title: 'Meu trabalho' });
    expect(doc.page.margins).toEqual({ t: 3, r: 2, b: 2, l: 3 });
    expect(text((await exportModel(doc, 'pdf')).bytes)).toContain('Meu trabalho');
    const book = fromTemplate({ template: 'sheet-budget' });
    const t2 = text((await exportModel(book, 'pdf')).bytes);
    expect(t2).toContain('Transport');
    expect(t2).toContain('2150'); // SUM(B2:B5) computed, not the formula
    const deck = fromTemplate({ template: 'blank-deck', title: 'Aula de quimica' });
    deck.slides.push(contentSlide('Atomos', ['Protons', 'Eletrons']));
    const pdf = await exportModel(deck, 'pdf');
    const t3 = text(pdf.bytes);
    expect(t3).toContain('Aula de quimica');
    expect(t3).toContain('Eletrons');
    expect((new TextDecoder('latin1').decode(pdf.bytes).match(/\/Type\s*\/Page\b/g) || []).length).toBe(2);
  });

  it('nests list levels for the PDF', () => {
    const b = docBlocks(normDoc({ blocks: [{ t: 'p', list: { type: 'bullet', level: 0 }, runs: runsOf('a') }, { t: 'p', list: { type: 'bullet', level: 1 }, runs: runsOf('b') }, { t: 'p', list: { type: 'bullet', level: 0 }, runs: runsOf('c') }] }));
    expect(b).toHaveLength(1);
    expect(b[0].items.map((i) => i.text)).toEqual(['a', 'c']);
    expect(b[0].items[0].children[0].items[0].text).toBe('b');
  });

  it('exports every template to every format of its kind', async () => {
    const list = listTemplates();
    expect(list.filter((t) => t.kind === 'doc').length).toBeGreaterThan(5);
    expect(list.filter((t) => t.kind === 'sheet').length).toBeGreaterThan(2);
    expect(list.filter((t) => t.kind === 'deck').length).toBeGreaterThan(2);
    for (const t of list) {
      const m = fromTemplate({ template: t.id });
      expect(m.kind).toBe(t.kind);
      for (const fmt of SAVES[m.kind]) {
        const f = await exportModel(m, fmt);
        expect(f.bytes.length, `${t.id} ${fmt}`).toBeGreaterThan(fmt === 'md' || fmt === 'csv' ? 0 : 50);
      }
    }
  }, 60000);

  it('refuses what it cannot open or save', async () => {
    await expect(importFile('a.exe', new Uint8Array(4))).rejects.toMatchObject({ code: 'unsupported' });
    await expect(exportModel(normDoc({}), 'xlsx')).rejects.toMatchObject({ code: 'bad_request' });
  });
});
