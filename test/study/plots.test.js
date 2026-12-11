import { describe, it, expect } from 'vitest';
import { histogram, scatter, bars, boxplot, ticks } from '../../src/study/plots.js';

const count = (s, re) => (s.match(re) || []).length;

describe('svg plots', () => {
  it('nice ticks cover the range', () => {
    const t = ticks(0.3, 9.7);
    expect(t[0]).toBeLessThanOrEqual(0.3);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(9.7);
    expect(ticks(5, 5).length).toBe(3);
  });
  it('histogram has one bar per class', () => {
    const s = histogram([1, 2, 2, 3, 3, 3, 4, 4, 5], { bins: 4, title: 'Notas <A>' });
    expect(s.startsWith('<svg')).toBe(true);
    expect(count(s, /<rect /g)).toBe(4);
    expect(s).toContain('Notas &lt;A&gt;');
  });
  it('scatter draws points and the fitted line', () => {
    const s = scatter([1, 2, 3, 4], [2, 4, 6, 8.5]);
    expect(count(s, /<circle /g)).toBe(4);
    expect(s).toMatch(/<line [^>]*stroke-width="2"/);
    expect(scatter([1, 2, 3], [1, 2, 3], { fit: false })).not.toMatch(/stroke-width="2"/);
  });
  it('bars and box plots', () => {
    const b = bars([{ label: 'A', value: 3 }, { label: 'B', value: -1 }]);
    expect(count(b, /<rect /g)).toBe(2);
    const x = boxplot([[1, 2, 3, 4, 100], [2, 3, 4]], ['g1', 'g2']);
    expect(x).toContain('g1');
    expect(count(x, /r="2.5"/g)).toBe(1);
    expect(histogram([])).toBe('');
  });
});
