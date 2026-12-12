// @vitest-environment happy-dom
// Favo writes money like a bank: two decimals, the sign before F$, no line break between F$ and the number.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));
vi.mock('../../../ui/js/i18n.js', () => ({
  t: (key, p = {}) => (key === 'favo.money' ? `F$ ${p.n}` : key),
  fmtNumber: (n, o) => new Intl.NumberFormat('en', o).format(n),
  fmtDate: (ts) => new Date(ts).toISOString(),
  onLocale: () => () => {},
  retranslate: () => {}
}));

const { money } = await import('../../../ui/chirp/favo/kit.js');

describe('Favo money', () => {
  it('writes amounts like a bank', () => {
    expect(money(1234.5)).toBe('F$ 1,234.50');
    expect(money(-12)).toBe('-F$ 12.00');
    expect(money(5, { sign: true })).toBe('+F$ 5.00');
    expect(money(0, { sign: true })).toBe('F$ 0.00');
    expect(money(-0.001)).toBe('F$ 0.00');
    expect(money('x')).toBe('F$ 0.00');
    expect(money(2500000, { compact: true })).toBe('F$ 2.5M');
  });
});
