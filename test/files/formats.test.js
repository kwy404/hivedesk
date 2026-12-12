import { describe, it, expect } from 'vitest';
import { documentHtml } from '../../src/files/html.js';
import { deckPptx, deckOf } from '../../src/files/pptx.js';
import { documentDocx } from '../../src/files/docx.js';
import { toDocument } from '../../src/files/markdown.js';
import { getTemplate } from '../../src/files/templates/index.js';
import { checkOoxml } from './validate.js';

const MD = `# Quarter Report

Sales grew **12%** this quarter, see [the site](https://example.com).

## Numbers

- North
  - city A
- South

| Region | Sales |
|---|---:|
| North | 120 |
| South | 80 |

> [!TIP] Next step
> Open two more shops.

\`\`\`chart
{"kind":"bar","title":"Sales","labels":["North","South"],"values":[120,80]}
\`\`\`

## Pie

\`\`\`chart
{"kind":"pie","labels":["A","B"],"values":[3,1]}
\`\`\`
`;

describe('html pages', () => {
  it('writes one standalone page with the design, charts as SVG and no scripts', () => {
    const { html } = documentHtml(MD, { template: getTemplate('report-navy'), lang: 'pt-BR' });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="pt-BR">');
    expect(html).toContain('<header class="cover"><h1>Quarter Report</h1>');
    expect(html).toContain('<table>');
    expect(html).toContain('<aside class="callout tip"><strong>Next step</strong>');
    expect((html.match(/<svg /g) || []).length).toBe(2);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\/(?!example\.com)/);
  });
  it('drops unsafe links and escapes text', () => {
    const { html } = documentHtml('# T\n\n[x](javascript:alert(1)) <b>raw</b>');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;b&gt;raw&lt;/b&gt;');
  });
});

describe('pptx decks', () => {
  it('builds a valid package with a title slide, one slide per section, a table, chart bars and notes', () => {
    const deck = { title: 'Plan', subtitle: 'Q3', slides: [{ title: 'One', bullets: ['a', 'b'], notes: 'say hi' }, { title: 'Two', text: 'Plain & <text>' }] };
    const r = deckPptx(deck, { template: getTemplate('report-emerald'), lang: 'pt-BR' });
    expect(r.slides).toBe(3);
    const z = checkOoxml(r.bytes, ['ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide3.xml', 'ppt/notesSlides/notesSlide2.xml', 'ppt/theme/theme1.xml']);
    expect(z.text('ppt/slides/slide1.xml')).toContain('<a:t>Plan</a:t>');
    expect(z.text('ppt/slides/slide3.xml')).toContain('Plain &amp; &lt;text&gt;');
    expect(z.text('ppt/notesSlides/notesSlide2.xml')).toContain('say hi');
    expect(z.text('[Content_Types].xml')).toContain('/ppt/slides/slide3.xml');
  });
  it('turns markdown into slides with tables and charts', () => {
    const r = deckPptx(MD, { template: getTemplate('report-navy') });
    const z = checkOoxml(r.bytes, ['ppt/presentation.xml']);
    const all = z.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map((n) => z.text(n)).join('');
    expect(all).toContain('<a:tbl>');
    expect(all).toContain('name="Bar 1.1"');
    expect(deckOf(MD).slides.length).toBe(r.slides - 1);
  });
});

describe('docx theme colors', () => {
  it('uses the theme colors for headings, table heads, links and grid lines', () => {
    const r = documentDocx(toDocument(MD), { theme: { colors: { heading: '#123456', tableHead: '#abcdef', tableHeadText: '#ffffff', accent: '#0a0b0c', line: '#cccccc' }, headingFont: 'Times' } });
    const z = checkOoxml(r.bytes, ['word/document.xml', 'word/styles.xml']);
    const styles = z.text('word/styles.xml');
    expect(styles).toContain('<w:color w:val="123456"/>');
    expect(styles).toContain('w:color="CCCCCC"');
    expect(styles).toContain('<w:color w:val="0A0B0C"/>');
    expect(z.text('word/document.xml')).toContain('w:fill="ABCDEF"');
  });
  it('keeps the neutral look without a theme', () => {
    const z = checkOoxml(documentDocx(toDocument(MD)).bytes, ['word/document.xml']);
    expect(z.text('word/document.xml')).toContain('w:fill="EDEDED"');
  });
});
