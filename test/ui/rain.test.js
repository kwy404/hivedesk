// The digital rain of the Matrix look: when it may run, its frame budget per tier, and the drop math.
import { describe, it, expect } from 'vitest';
import { rainAllowed, rainBudget, rainGrid, stepDrops, seedDrops, GLYPHS, RAIN_SELECTOR } from '../../ui/js/rain.js';

const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };

describe('when the rain runs', () => {
  it('only with the Matrix look, never under reduced motion or the minimal tier', () => {
    expect(rainAllowed({ fx: 'matrix', tier: 'full' })).toBe(true);
    expect(rainAllowed({ fx: 'matrix', tier: 'light' })).toBe(true);
    expect(rainAllowed({ fx: undefined, tier: 'full' })).toBe(false);
    expect(rainAllowed({ fx: 'matrix', tier: 'minimal' })).toBe(false);
    expect(rainAllowed({ fx: 'matrix', tier: 'full', reducedMotion: true })).toBe(false);
    expect(rainAllowed()).toBe(false);
  });

  it('draws fewer columns, less often, on the light tier', () => {
    const full = rainBudget('full');
    const light = rainBudget('light');
    expect(light.fps).toBeLessThan(full.fps);
    expect(light.density).toBeLessThan(full.density);
    expect(rainBudget('minimal')).toEqual({ fps: 0, density: 0 });
    expect(full.fps).toBeLessThanOrEqual(30);
  });
});

describe('the grid', () => {
  it('fits whole columns in the width and covers the height', () => {
    expect(rainGrid(700, 300, { font: 14 })).toEqual({ cols: 50, rows: 22, step: 1, used: 50 });
  });

  it('spreads half the drops evenly across the width', () => {
    const g = rainGrid(700, 300, { font: 14, density: 0.5 });
    expect(g.used).toBe(25);
    expect(g.step).toBe(2);
    expect(Math.floor((g.used - 1) * g.step)).toBeLessThan(g.cols);
  });

  it('copes with a hidden or zero size host and bad input', () => {
    expect(rainGrid(0, 0)).toEqual({ cols: 0, rows: 0, step: 0, used: 0 });
    expect(rainGrid('x', null).used).toBe(0);
    expect(rainGrid(100, 100, { font: 1 }).cols).toBe(16);
  });
});

describe('the drops', () => {
  it('start above the top so the first frame is not a wall of glyphs', () => {
    const d = seedDrops(5, 20, seq(0.1, 0.5, 0.99));
    expect(d).toHaveLength(5);
    expect(d.every((y) => y <= 0 && y > -20)).toBe(true);
    expect(seedDrops(-1, 10)).toEqual([]);
  });

  it('fall one row a frame and restart at random after the bottom', () => {
    const d = stepDrops([0, 5, -3], 10, () => 0.5);
    expect(d).toEqual([1, 6, -2]);
    // past the bottom: a low roll keeps falling a little, a high roll restarts above the top
    expect(stepDrops([10], 10, () => 0.1)).toEqual([11]);
    expect(stepDrops([10], 10, seq(0.99, 0.5))[0]).toBeLessThanOrEqual(0);
    // never falls forever
    expect(stepDrops([15], 10, () => 0.1)).toEqual([0]);
  });

  it('uses glyphs and hosts the rest of the app agrees on', () => {
    expect(GLYPHS.length).toBeGreaterThan(40);
    expect(RAIN_SELECTOR).toContain('[data-rain]');
    expect(RAIN_SELECTOR).toContain('.wb-term-host');
  });
});
