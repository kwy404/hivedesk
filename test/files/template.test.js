import { describe, it, expect } from 'vitest';
import { templatePdf, templatePreview, normalizeInput, enrichBlocks, invoiceTotals, splitResume, slidesFrom, labelsFor, kindOf, KINDS } from '../../src/files/template.js';
import { checkPdf } from './validate.js';

const MD = '# Annual report\n\n## Contact\n\n- ana@example.com\n\n## Results\n\nRevenue grew **12%** this year.\n\n> [!TIP] Next step\n> Hire two people.\n\n```chart\n{"kind":"bar","labels":["Q1","Q2"],"series":[{"name":"Sales","values":[3,5]}]}\n```\n\n```stats\n[{"value":"12%","label":"growth"}]\n```\n\n| Item | Value |\n|---|---|\n| A | 1 |\n';
const FIELDS = { items: [{ description: 'Design work', qty: 2, price: 150 }], taxRate: 0.1, nature: 'Trabalho de conclusao de curso', city: 'Sao Paulo', recipient: 'Ana Souza', closing: 'Best regards,', signature: 'Bruno', to: 'Client Inc.' };

describe('template content', () => {
  it('turns markdown extras into callouts, charts and key figures', () => {
    const c = normalizeInput(MD);
    expect(c.title).toBe('Annual report');
    const types = c.blocks.map((b) => b.type);
    expect(types).toContain('callout');
    expect(types).toContain('chart');
    expect(types).toContain('stats');
    expect(enrichBlocks([{ type: 'code', lang: 'chart', text: 'not json' }])[0].type).toBe('code');
  });
  it('computes invoice totals with tax and discount', () => {
    expect(invoiceTotals([{ qty: 2, price: 10 }, { price: 5 }], { taxRate: 0.1, discount: 5 })).toEqual({ subtotal: 25, discount: 5, tax: 2, total: 22 });
  });
  it('splits resume sidebar sections and slides', () => {
    const c = normalizeInput(MD);
    const { side, main } = splitResume(c.blocks);
    expect(side.some((b) => b.type === 'heading' && /Contact/.test(b.text))).toBe(true);
    expect(main.some((b) => b.type === 'heading' && /Results/.test(b.text))).toBe(true);
    expect(slidesFrom(c).map((s) => s.title)).toEqual(['Contact', 'Results']);
  });
  it('prints labels in the document language', () => {
    expect(labelsFor('pt-BR').invoice).toBe('Fatura');
    expect(labelsFor('ja').invoice).toBe('Invoice');
    expect(kindOf({ category: 'academic' })).toBe('document');
  });
});

describe('every kind renders a valid PDF', () => {
  for (const kind of KINDS) {
    const covers = kind === 'document' ? ['band', 'full', 'split', 'minimal', 'abnt', 'apa', 'none'] : ['none'];
    for (const cover of covers) {
      it(`${kind} ${cover}`, async () => {
        const tpl = { id: 't', kind, layout: { cover, headings: 'bar', columns: kind === 'document' && cover === 'none' ? 2 : 1, header: { left: '{title}', right: '{n}/{total}', rule: true } }, tokens: { colors: { primary: '#14213d' } } };
        const r = templatePdf(tpl, { markdown: MD, author: 'Ana Souza', org: 'Acme', date: '2026-12-11', fields: FIELDS });
        const pdf = await checkPdf(r.bytes);
        expect(pdf.pages).toBe(r.pages);
        expect(pdf.text.length).toBeGreaterThan(10);
        const p = templatePreview(tpl, MD);
        expect(p.svgs[0].startsWith('<svg')).toBe(true);
      });
    }
  }
});
