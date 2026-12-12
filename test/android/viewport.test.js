// android/web/viewport.js: the safe area and keyboard overlap written as CSS variables.
import { describe, it, expect } from 'vitest';
import { insetVars, keyboardOverlap } from '../../android/web/viewport.js';

describe('insetVars', () => {
  it('writes the bar overlaps and clamps nonsense', () => {
    expect(insetVars({ top: 24.4, left: 0, right: -3, bottom: 48 })).toEqual({
      '--hd-inset-t': '24px', '--hd-inset-r': '0px', '--hd-inset-l': '0px', '--hd-inset-b': '48px', '--hd-kb': '0px'
    });
    expect(insetVars(null)['--hd-inset-t']).toBe('0px');
    expect(insetVars({ top: 1e9 })['--hd-inset-t']).toBe('400px');
  });
  it('puts the composer on the keyboard, not on the navigation bar under it', () => {
    const v = insetVars({ bottom: 48, ime: 300 });
    expect(v['--hd-inset-b']).toBe('300px');
    expect(v['--hd-kb']).toBe('300px');
    expect(insetVars({ bottom: 48 }, 280)['--hd-inset-b']).toBe('280px');
  });
});

describe('keyboardOverlap', () => {
  it('reads the covered part of the layout viewport and ignores small differences', () => {
    expect(keyboardOverlap({ innerHeight: 800, visualViewport: { height: 500, offsetTop: 0 } })).toBe(300);
    expect(keyboardOverlap({ innerHeight: 800, visualViewport: { height: 760, offsetTop: 0 } })).toBe(0);
    expect(keyboardOverlap({ innerHeight: 800 })).toBe(0);
  });
});
