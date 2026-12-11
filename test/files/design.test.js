import { describe, it, expect } from 'vitest';
import { resolveTokens, designLayout, renderDesign, mix, contrast, inkOn } from '../../src/files/design.js';
import { niceScale, shortNumber, chartData } from '../../src/files/charts.js';
import { parseMarkdown } from '../../src/files/markdown.js';
import { pageSvg } from '../../src/files/svg.js';
import { checkPdf } from './validate.js';

describe('design tokens', () => {
  it('builds a type scale and colors from tokens', () => {
    const T = resolveTokens({ tokens: { colors: { primary: '#14213d' }, scale: { base: 10, ratio: 1.2 } } });
    expect(T.sizes.body).toBe(10);
    expect(T.sizes.h1).toBeGreaterThan(T.sizes.h2);
    expect(T.sizes.h2).toBeGreaterThan(T.sizes.h3);
    expect(T.colors.onPrimary).toBe('#ffffff');
    expect(T.colors.chart.length).toBeGreaterThan(3);
  });
  it('mixes colors and picks readable ink', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(inkOn('#fafafa')).toBe('#111111');
  });
});

describe('charts', () => {
  it('nice scales and short numbers', () => {
    expect(niceScale(0, 93)).toEqual({ min: 0, max: 100, step: 20 });
    expect(niceScale(-12, 30).min).toBeLessThan(-11);
    expect(shortNumber(12500)).toBe('12.5k');
    expect(chartData({ labels: ['a'], series: [{ values: ['3', 'x'] }] }).series[0].values).toEqual([3, 0]);
  });
});

describe('design rendering', () => {
  it('renders every block kind to a valid PDF and an SVG preview', async () => {
    const T = resolveTokens({ tokens: { colors: { primary: '#14213d' } }, layout: { headings: 'bar', table: 'solid' } });
    const L = designLayout(T);
    const doc = parseMarkdown('# Report\n\nHello **world** text.\n\n## Data\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
    renderDesign(L, T, [...doc.blocks,
      { type: 'callout', tone: 'tip', title: 'Tip', text: 'Do it.' },
      { type: 'chart', kind: 'bar', title: 'Sales', labels: ['Jan', 'Feb', 'Mar'], series: [{ name: 'A', values: [3, 5, 2] }, { name: 'B', values: [1, 4, 6] }] },
      { type: 'chart', kind: 'line', labels: ['a', 'b', 'c'], series: [{ values: [1, -2, 3] }] },
      { type: 'chart', kind: 'donut', labels: ['x', 'y'], series: [{ values: [2, 3] }] },
      { type: 'stats', items: [{ value: '42%', label: 'growth' }] },
      { type: 'columns', columns: [[{ type: 'paragraph', text: 'left side' }], [{ type: 'paragraph', text: 'right side' }]] }]);
    const r = await checkPdf(L.toPdf({ title: 'x' }));
    expect(r.text).toContain('Hello world text.');
    expect(r.text).toContain('Sales');
    expect(r.text).toContain('right side');
    const svg = pageSvg(L, 0, { width: 300 });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('Report');
    expect(svg).toContain('fill="#14213d"');
  });
});
