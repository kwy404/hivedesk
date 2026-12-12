import { describe, it, expect } from 'vitest';
import { readPptx, writePptx, chartData } from '../../src/docs/pptx.js';
import { normDeck, structureOf, slideFromLayout, contentSlide, titleSlide, LAYOUTS } from '../../src/docs/model.js';
import { unzipAsync } from '../../src/files/zip.js';
import { fromUtf8 } from '../../src/files/util.js';
import { parseXml } from '../../src/docs/xml.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const sample = () => {
  const s1 = titleSlide('Plano 2027', 'Equipe de vendas');
  s1.transition = { type: 'fade', dur: 500 };
  const s2 = contentSlide('Metas', ['Crescer **20%**', 'Abrir duas lojas'], 'Falar devagar\nSorrir');
  s2.elements[1].anim = { type: 'fly', order: 1 };
  const s3 = slideFromLayout('title-only', ['Numeros']);
  s3.bg = '#f2f4f7';
  s3.elements.push(
    { id: 'sh', type: 'shape', shape: 'roundRect', x: 60, y: 140, w: 200, h: 100, fill: '#1f3a5f', line: { color: '#000000', width: 2 }, rot: 15, paras: [{ runs: [{ text: 'Caixa', b: true, color: '#ffffff' }], align: 'center' }], anim: { type: 'zoom', order: 2 } },
    { id: 'im', type: 'image', x: 300, y: 140, w: 100, h: 100, src: PNG, alt: 'logo', anim: { type: 'fade', order: 1 } },
    { id: 'tb', type: 'table', x: 60, y: 280, w: 400, h: 120, header: true, rows: [[{ runs: [{ text: 'Mes' }] }, { runs: [{ text: 'Valor' }] }], [{ runs: [{ text: 'Jan' }] }, { runs: [{ text: '10' }], fill: '#ffeeaa' }]] },
    { id: 'ch', type: 'chart', x: 500, y: 140, w: 400, h: 300, chart: 'line', title: 'Receita', categories: ['Jan', 'Fev', 'Mar'], series: [{ name: 'A', values: [1, 2, 3] }, { name: 'B', values: [3, 2, 1] }] },
    { id: 'tx', type: 'text', x: 60, y: 460, w: 300, h: 40, paras: [{ runs: [{ text: 'Fonte: ' }, { text: 'site', link: 'https://example.org', i: true }], size: 12 }, { runs: [{ text: 'item' }], bullet: 'number', level: 1, size: 12 }] }
  );
  return normDeck({ title: 'Plano', theme: 'ocean', slides: [s1, s2, s3, slideFromLayout('two-content', ['Dois lados', ['a', 'b'], ['c']])] });
};

describe('pptx', () => {
  it('round trips the structure of a deck', async () => {
    const deck = sample();
    const back = await readPptx(await writePptx(deck));
    expect(structureOf(back)).toEqual(structureOf(deck));
    expect(back.title).toBe('Plano');
    expect(back.size).toEqual({ w: 960, h: 540 });
    expect(back.slides.map((s) => s.layout)).toEqual(['title', 'title-content', 'title-only', 'two-content']);
  });

  it('keeps positions, formatting, transitions, animations and notes', async () => {
    const back = await readPptx(await writePptx(sample()));
    const [s1, s2, s3] = back.slides;
    expect(s1.transition).toMatchObject({ type: 'fade' });
    expect(s2.notes).toBe('Falar devagar\nSorrir');
    const body = s2.elements.find((e) => e.role === 'body');
    expect(body.paras[0].bullet).toBe(true);
    expect(body.paras[0].runs.find((r) => r.b).text).toBe('20%');
    expect(body.anim).toEqual({ type: 'fly', order: 1 });
    expect(s3.bg).toBe('#f2f4f7');
    const sh = s3.elements.find((e) => e.type === 'shape');
    expect(sh).toMatchObject({ shape: 'roundRect', x: 60, y: 140, w: 200, h: 100, rot: 15, fill: '#1f3a5f', anim: { type: 'zoom', order: 2 } });
    expect(sh.line.color).toBe('#000000');
    expect(sh.paras[0].runs[0]).toMatchObject({ text: 'Caixa', b: true, color: '#ffffff' });
    const im = s3.elements.find((e) => e.type === 'image');
    expect(im).toMatchObject({ alt: 'logo', anim: { type: 'fade', order: 1 } });
    const tb = s3.elements.find((e) => e.type === 'table');
    expect(tb.header).toBe(true);
    expect(tb.rows[1][1].fill).toBe('#ffeeaa');
    const ch = s3.elements.find((e) => e.type === 'chart');
    expect(ch).toMatchObject({ chart: 'line', title: 'Receita', categories: ['Jan', 'Fev', 'Mar'] });
    expect(ch.series[1]).toEqual({ name: 'B', values: [3, 2, 1] });
    const tx = s3.elements.find((e) => e.type === 'text' && !e.role);
    expect(tx.paras[0].size).toBe(12);
    expect(tx.paras[0].runs.find((r) => r.link)).toMatchObject({ link: 'https://example.org', i: true });
    expect(tx.paras[1]).toMatchObject({ bullet: 'number', level: 1 });
  });

  it('writes masters, one layout per model layout, a theme and notes', async () => {
    const entries = await unzipAsync(await writePptx(sample()));
    const names = entries.map((e) => e.name);
    expect(names.filter((n) => /slideLayouts\/slideLayout\d+\.xml$/.test(n))).toHaveLength(Object.keys(LAYOUTS).length);
    expect(names).toEqual(expect.arrayContaining(['ppt/slideMasters/slideMaster1.xml', 'ppt/theme/theme1.xml', 'ppt/notesSlides/notesSlide2.xml', 'ppt/charts/chart1.xml', 'ppt/media/image1.png']));
    const theme = fromUtf8(entries.find((e) => e.name === 'ppt/theme/theme1.xml').data);
    expect(theme).toContain('0F4C75');
    for (const e of entries.filter((x) => x.name.endsWith('.xml'))) expect(() => parseXml(fromUtf8(e.data))).not.toThrow();
  });

  it('scales 4:3 and wide decks onto the 960 px model', async () => {
    const deck = normDeck({ size: { h: 720 }, slides: [titleSlide('Quadrado')] });
    const back = await readPptx(await writePptx(deck));
    expect(back.size.h).toBe(720);
  });

  it('reads charts from their caches', () => {
    const cx = parseXml('<c:chartSpace><c:chart><c:plotArea><c:pieChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>S</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>x</c:v></c:pt><c:pt idx="1"><c:v>y</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>4</c:v></c:pt><c:pt idx="1"><c:v>6</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:pieChart></c:plotArea></c:chart></c:chartSpace>');
    expect(chartData(cx)).toEqual({ chart: 'pie', categories: ['x', 'y'], series: [{ name: 'S', values: [4, 6] }] });
  });

  it('rejects files that are not decks', async () => {
    await expect(readPptx(new Uint8Array([9, 9]))).rejects.toMatchObject({ code: 'bad_file' });
  });
});
