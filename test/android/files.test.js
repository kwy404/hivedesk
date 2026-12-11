import { describe, it, expect } from 'vitest';
import { createMakeFile, mimeOf, forChat } from '../../android/web/files.js';
import { deckPptx } from '../../android/web/pptx.js';
import { zip, unzip } from '../../src/files/zip.js';

// The app imports '../src/files/<x>.js' and './pptx.js' relative to www/android; here they map to the repo.
const REAL = {
  '../src/files/markdown.js': () => import('../../src/files/markdown.js'),
  '../src/files/pdf.js': () => import('../../src/files/pdf.js'),
  '../src/files/docx.js': () => import('../../src/files/docx.js'),
  '../src/files/xlsx.js': () => import('../../src/files/xlsx.js'),
  '../src/files/zip.js': () => import('../../src/files/zip.js'),
  './pptx.js': () => import('../../android/web/pptx.js')
};
const load = (p) => (REAL[p] ? REAL[p]() : Promise.reject(new Error(`no ${p}`)));

const text = (b) => new TextDecoder().decode(b);

/** Every tag opened is closed in order (enough to catch broken XML from string building). */
function balanced(xml) {
  const stack = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(xml.replace(/<\?[^>]*\?>/g, ''))) !== null) {
    if (m[4] === '/') continue;
    if (m[1] === '/') { if (stack.pop() !== m[2]) return false; } else stack.push(m[2]);
  }
  return stack.length === 0;
}

const MD = '# Plano de estudos\n\nTexto com **negrito** e acentos: ação, coração.\n\n| Dia | Tema |\n|---|---|\n| Seg | Matemática |\n| Ter | História |\n';

describe('android files (makeFile on the phone)', () => {
  const makeFile = createMakeFile(load);

  it('makes a valid PDF with the shared writer', async () => {
    const f = await makeFile({ format: 'pdf', name: 'plano.pdf', content: MD });
    expect(f.mime).toBe('application/pdf');
    expect(text(f.bytes.subarray(0, 5))).toBe('%PDF-');
    expect(text(f.bytes.subarray(-6))).toMatch(/%%EOF/);
  });

  it('makes a DOCX zip with the document part', async () => {
    const f = await makeFile({ format: 'docx', name: 'plano.docx', content: MD });
    const names = unzip(f.bytes).map((e) => e.name);
    expect(names).toContain('word/document.xml');
    expect(names).toContain('[Content_Types].xml');
  });

  it('makes an XLSX from a table spec and from plain text', async () => {
    const a = await makeFile({ format: 'xlsx', name: 't.xlsx', content: { sheets: [{ name: 'S', columns: ['a', 'b'], rows: [[1, 2]] }] } });
    expect(unzip(a.bytes).map((e) => e.name)).toContain('xl/workbook.xml');
    const b = await makeFile({ format: 'xlsx', name: 'lista.xlsx', content: 'leite\novos\npao' });
    const sheet = unzip(b.bytes).find((e) => /xl\/worksheets\/sheet1\.xml/.test(e.name));
    expect(sheet).toBeTruthy();
  });

  it('makes a PPTX with one slide per section plus the title slide, all XML balanced', async () => {
    const deck = { title: 'Revolução Francesa', slides: [{ title: 'Causas', bullets: ['Crise fiscal', 'Ideias iluministas'], notes: 'Fale devagar' }, { title: 'Fases', bullets: ['Assembleia', 'Terror'] }] };
    const f = await makeFile({ format: 'pptx', name: 'aula.pptx', content: deck });
    expect(f.mime).toBe(mimeOf('pptx'));
    const entries = unzip(f.bytes);
    const names = entries.map((e) => e.name);
    for (const n of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide3.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/notesSlides/notesSlide2.xml']) expect(names).toContain(n);
    for (const e of entries) {
      expect(e.crcOk).toBe(true);
      expect(balanced(text(e.data)), e.name).toBe(true);
    }
    const types = text(entries.find((e) => e.name === '[Content_Types].xml').data);
    for (const n of names.filter((x) => x.endsWith('.xml') && x !== '[Content_Types].xml')) expect(types, n).toContain(`PartName="/${n}"`);
    const rels = text(entries.find((e) => e.name === 'ppt/_rels/presentation.xml.rels').data);
    expect(rels.match(/relationships\/slide"/g)).toHaveLength(3);
    expect(text(entries.find((e) => e.name === 'ppt/slides/slide2.xml').data)).toContain('Ideias iluministas');
  });

  it('escapes text in slides', () => {
    const bytes = deckPptx({ title: 'a < b & "c"', slides: [] }, zip);
    const s1 = text(unzip(bytes).find((e) => e.name === 'ppt/slides/slide1.xml').data);
    expect(s1).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(balanced(s1)).toBe(true);
  });

  it('makes a PPTX from plain bullet text', async () => {
    const f = await makeFile({ format: 'pptx', name: 'x.pptx', content: '- um\n- dois' });
    expect(text(unzip(f.bytes).find((e) => e.name === 'ppt/slides/slide2.xml').data)).toContain('dois');
  });

  it('writes plain text formats as UTF-8', async () => {
    for (const fmt of ['txt', 'md', 'csv', 'html']) {
      const f = await makeFile({ format: fmt, name: `a.${fmt}`, content: 'olá' });
      expect(text(f.bytes)).toBe('olá');
      expect(f.mime).toBe(mimeOf(fmt));
    }
    const j = await makeFile({ format: 'json', content: { a: 1 } });
    expect(JSON.parse(text(j.bytes))).toEqual({ a: 1 });
    expect(j.name).toBe('hivedesk.json');
  });

  it('prefers the shared makeFile and falls back when it cannot make a format', async () => {
    const shared = { makeFile: async ({ format }) => { if (format === 'pptx') throw new Error('no pptx'); return { name: 'x', mime: 'm', bytes: new Uint8Array([1]) }; } };
    const mf = createMakeFile((p) => (p === '../src/files/index.js' ? Promise.resolve(shared) : load(p)));
    expect((await mf({ format: 'pdf', content: 'x' })).bytes).toEqual(new Uint8Array([1]));
    const deck = await mf({ format: 'pptx', content: { slides: [{ title: 'a', bullets: [] }] } });
    expect(unzip(deck.bytes).length).toBeGreaterThan(5);
  });

  it('says plainly when a format cannot be made', async () => {
    const mf = createMakeFile(() => Promise.reject(new Error('none')));
    await expect(mf({ format: 'pdf', content: 'x' })).rejects.toMatchObject({ code: 'no_files' });
  });

  it('forChat keeps a blob of the bytes', async () => {
    const c = forChat({ name: 'a.txt', mime: 'text/plain', bytes: new Uint8Array([104, 105]) });
    expect(c.bytes).toBe(2);
    expect(await c.blob.text()).toBe('hi');
  });
});
