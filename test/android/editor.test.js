import { describe, it, expect } from 'vitest';
import { createHistory, toDoc, fitView, clampRect, pinchView, filterOf, COLORS } from '../../android/web/editor.js';

describe('android picture editor helpers', () => {
  it('undo and redo over snapshots, with a limit', () => {
    const h = createHistory(2);
    h.reset('a');
    expect(h.canUndo).toBe(false);
    h.push('b');
    h.push('c');
    h.push('d');
    expect(h.current).toBe('d');
    expect(h.undo()).toBe('c');
    expect(h.undo()).toBe('b');
    expect(h.canUndo).toBe(false); // 'a' fell off the limit of 2
    expect(h.undo()).toBe('b');
    expect(h.redo()).toBe('c');
    h.push('x');
    expect(h.canRedo).toBe(false);
  });

  it('fits the picture centered and maps screen points to picture pixels', () => {
    const v = fitView(1000, 500, 432, 432, 16);
    expect(v.scale).toBeCloseTo(0.4);
    expect(v.x).toBeCloseTo(16);
    expect(v.y).toBeCloseTo(116);
    const p = toDoc(v, 16 + 40, 116 + 20);
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(50);
  });

  it('keeps a crop inside the picture and at least the minimum size', () => {
    expect(clampRect({ x: 50, y: 60 }, { x: -20, y: 300 }, 200, 200)).toEqual({ x: 0, y: 60, w: 50, h: 140 });
    const tiny = clampRect({ x: 195, y: 10 }, { x: 196, y: 11 }, 200, 200, 16);
    expect(tiny.w).toBe(16);
    expect(tiny.x + tiny.w).toBeLessThanOrEqual(200);
  });

  it('pinch zooms around the fingers and respects the limits', () => {
    const view = { scale: 1, x: 0, y: 0 };
    const v = pinchView(view, { x: 90, y: 100 }, { x: 110, y: 100 }, { x: 80, y: 100 }, { x: 120, y: 100 });
    expect(v.scale).toBeCloseTo(2);
    // the point under the fingers stays under them
    const d = toDoc(v, 100, 100);
    expect(d.x).toBeCloseTo(100);
    expect(d.y).toBeCloseTo(100);
    const capped = pinchView(view, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1000, y: 0 });
    expect(capped.scale).toBe(12);
  });

  it('builds the light and color filter', () => {
    expect(filterOf({})).toBe('none');
    expect(filterOf({ brightness: 20, contrast: -10, saturation: 300, warmth: 40 })).toBe('brightness(120%) contrast(90%) saturate(200%) sepia(20%)');
    expect(COLORS.length).toBeGreaterThan(4);
  });
});
