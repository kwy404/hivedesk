// The optional Matrix look: off by default, saved, and written on the root element.
import { describe, it, expect } from 'vitest';
import { normalizeFx, savedFx, applyFx, currentFx, FX_KEY } from '../../ui/js/look.js';

const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};

describe('the Matrix look switch', () => {
  it('is off unless matrix was saved', () => {
    expect(normalizeFx(undefined)).toBe('none');
    expect(normalizeFx('neon')).toBe('none');
    expect(normalizeFx('matrix')).toBe('matrix');
    expect(savedFx(memStore())).toBe('none');
    expect(savedFx(memStore({ [FX_KEY]: 'matrix' }))).toBe('matrix');
    expect(savedFx(null)).toBe('none');
  });

  it('writes data-fx on the root and saves the choice', () => {
    const root = { dataset: {} };
    const store = memStore();
    expect(applyFx('matrix', { root, store })).toBe('matrix');
    expect(root.dataset.fx).toBe('matrix');
    expect(currentFx(root)).toBe('matrix');
    expect(store.map.get(FX_KEY)).toBe('matrix');
    applyFx('none', { root, store });
    expect('fx' in root.dataset).toBe(false);
    expect(currentFx(root)).toBe('none');
    expect(store.map.get(FX_KEY)).toBe('none');
  });

  it('restores without saving again, and a broken storage does not throw', () => {
    const root = { dataset: {} };
    const store = memStore();
    applyFx('matrix', { root, store, save: false });
    expect(store.map.size).toBe(0);
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    expect(savedFx(broken)).toBe('none');
    expect(applyFx('matrix', { root, store: broken })).toBe('matrix');
  });
});
