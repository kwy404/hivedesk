// The shared placement math for tooltips, popovers and menus: flip, shift, size caps and the arrow.
import { describe, it, expect } from 'vitest';
import { computePosition, parsePlacement, spaceAround, pointRect } from '../../ui/js/position.js';

const VP = { width: 1000, height: 800 };
const box = (width, height) => ({ width, height });

describe('placement parsing', () => {
  it('reads side and align, with safe defaults', () => {
    expect(parsePlacement('top-start')).toEqual({ side: 'top', align: 'start' });
    expect(parsePlacement('right')).toEqual({ side: 'right', align: 'center' });
    expect(parsePlacement('nonsense-x')).toEqual({ side: 'bottom', align: 'center' });
    expect(parsePlacement()).toEqual({ side: 'bottom', align: 'center' });
  });

  it('measures the room around an anchor inside the margin', () => {
    expect(spaceAround({ x: 100, y: 200, width: 50, height: 20 }, VP, 8, 4)).toEqual({ top: 188, bottom: 568, left: 88, right: 838 });
  });
});

describe('computePosition', () => {
  it('places on the preferred side when it fits, centered on the anchor', () => {
    const p = computePosition({ anchor: { x: 400, y: 400, width: 100, height: 30 }, floating: box(200, 50), viewport: VP, placement: 'top', offset: 8 });
    expect(p.side).toBe('top');
    expect(p.y).toBe(400 - 8 - 50);
    expect(p.x).toBe(350);
    expect(p.arrowX).toBe(100);
  });

  it('aligns start and end on the cross axis', () => {
    const a = { x: 300, y: 100, width: 120, height: 30 };
    expect(computePosition({ anchor: a, floating: box(200, 50), viewport: VP, placement: 'bottom-start' }).x).toBe(300);
    expect(computePosition({ anchor: a, floating: box(200, 50), viewport: VP, placement: 'bottom-end' }).x).toBe(220);
    expect(computePosition({ anchor: a, floating: box(200, 50), viewport: VP, placement: 'right-start' }).y).toBe(100);
  });

  it('flips to the opposite side when the preferred one has no room', () => {
    const p = computePosition({ anchor: { x: 400, y: 20, width: 100, height: 30 }, floating: box(200, 80), viewport: VP, placement: 'top', offset: 8 });
    expect(p.side).toBe('bottom');
    expect(p.y).toBe(20 + 30 + 8);
  });

  it('flips a submenu from right to left at the right edge', () => {
    const p = computePosition({ anchor: { x: 880, y: 300, width: 100, height: 30 }, floating: box(220, 200), viewport: VP, placement: 'right-start', fallbacks: ['left-start'] });
    expect(p.side).toBe('left');
    expect(p.x).toBe(880 - 220);
  });

  it('tries the fallbacks in order', () => {
    // No room above or below (a tall anchor), room on the right.
    const a = { x: 100, y: 10, width: 50, height: 780 };
    const p = computePosition({ anchor: a, floating: box(150, 60), viewport: VP, placement: 'top', fallbacks: ['bottom', 'right', 'left'] });
    expect(p.side).toBe('right');
  });

  it('shifts along the cross axis to stay inside the margin', () => {
    const left = computePosition({ anchor: { x: 0, y: 400, width: 20, height: 20 }, floating: box(300, 40), viewport: VP, placement: 'bottom', margin: 8 });
    expect(left.x).toBe(8);
    const right = computePosition({ anchor: { x: 990, y: 400, width: 10, height: 20 }, floating: box(300, 40), viewport: VP, placement: 'bottom', margin: 8 });
    expect(right.x).toBe(1000 - 8 - 300);
    // The arrow still points at the anchor center after the shift, clamped inside the box.
    expect(right.arrowX).toBe(300 - 10);
  });

  it('never gets wider than the viewport minus the margins (320 px phone)', () => {
    const p = computePosition({ anchor: { x: 10, y: 100, width: 40, height: 20 }, floating: box(600, 100), viewport: { width: 320, height: 640 }, placement: 'bottom', margin: 8 });
    expect(p.maxWidth).toBe(304);
    expect(p.x).toBe(8);
    expect(p.x + p.maxWidth).toBeLessThanOrEqual(320 - 8);
  });

  it('honors a max width option', () => {
    const p = computePosition({ anchor: { x: 400, y: 100, width: 40, height: 20 }, floating: box(600, 100), viewport: VP, maxWidth: 300 });
    expect(p.maxWidth).toBe(300);
  });

  it('picks the side with the most room and caps the height when nothing fits (internal scroll)', () => {
    const p = computePosition({ anchor: { x: 100, y: 300, width: 80, height: 30 }, floating: box(200, 700), viewport: VP, placement: 'top', margin: 8, offset: 4 });
    // above: 300 - 4 - 8 = 288, below: 800 - 8 - 330 - 4 = 458
    expect(p.side).toBe('bottom');
    expect(p.maxHeight).toBe(458);
    expect(p.y).toBe(334);
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(800 - 8);
  });

  it('keeps the preferred side when it has the most room even if it does not fit whole', () => {
    const p = computePosition({ anchor: { x: 100, y: 600, width: 80, height: 30 }, floating: box(200, 900), viewport: VP, placement: 'top', margin: 8 });
    expect(p.side).toBe('top');
    expect(p.maxHeight).toBe(592);
    expect(p.y).toBe(8);
  });

  it('works for a point anchor (a context menu at the pointer)', () => {
    const p = computePosition({ anchor: pointRect(950, 780), floating: box(220, 300), viewport: VP, placement: 'bottom-start', fallbacks: ['top-start'] });
    expect(p.side).toBe('top');
    expect(p.x).toBe(1000 - 8 - 220);
    expect(p.y).toBe(480);
  });

  it('does not flip when flip is off, and does not shift when shift is off', () => {
    const a = { x: 400, y: 20, width: 100, height: 30 };
    expect(computePosition({ anchor: a, floating: box(200, 80), viewport: VP, placement: 'top', flip: false }).side).toBe('top');
    const p = computePosition({ anchor: { x: 0, y: 400, width: 20, height: 20 }, floating: box(300, 40), viewport: VP, placement: 'bottom', shift: false });
    expect(p.x).toBe(-140);
  });

  it('stays inside a tiny viewport', () => {
    const p = computePosition({ anchor: { x: 5, y: 5, width: 10, height: 10 }, floating: box(500, 500), viewport: { width: 100, height: 60 }, margin: 8 });
    expect(p.x).toBeGreaterThanOrEqual(8);
    expect(p.y).toBeGreaterThanOrEqual(8);
    expect(p.maxWidth).toBe(84);
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(60 - 8);
  });
});

describe('scaled laptop screens (1280x720 at 125 % and 150 %)', () => {
  const S125 = { width: 1024, height: 576 };
  const S150 = { width: 853, height: 480 };

  it('a menu under a button in the top bar at the right edge shifts left and stays under the bar', () => {
    const p = computePosition({ anchor: { x: 820, y: 8, width: 32, height: 32 }, floating: box(260, 300), viewport: S150, placement: 'bottom-start', fallbacks: ['top-start'], offset: 8 });
    expect(p.side).toBe('bottom');
    expect(p.x).toBe(853 - 8 - 260);
    expect(p.y).toBe(48);
    expect(p.y + Math.min(300, p.maxHeight)).toBeLessThanOrEqual(480 - 8);
  });

  it('a menu over the chat box at the bottom flips above it', () => {
    const p = computePosition({ anchor: { x: 200, y: 520, width: 36, height: 36 }, floating: box(240, 280), viewport: S125, placement: 'bottom-start', fallbacks: ['top-start'], offset: 6 });
    expect(p.side).toBe('top');
    expect(p.y).toBe(520 - 6 - 280);
  });

  it('a list taller than the screen is capped to the room on the larger side and scrolls inside', () => {
    const p = computePosition({ anchor: { x: 400, y: 200, width: 40, height: 30 }, floating: box(300, 1200), viewport: S150, placement: 'bottom', fallbacks: ['top'], offset: 4 });
    // below: 480 - 8 - 230 - 4 = 238, above: 200 - 4 - 8 = 188
    expect(p.side).toBe('bottom');
    expect(p.maxHeight).toBe(238);
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(480 - 8);
  });

  it('a wide popover is never wider than the screen minus the margins', () => {
    const p = computePosition({ anchor: { x: 10, y: 10, width: 30, height: 30 }, floating: box(2000, 100), viewport: S150, placement: 'bottom-start' });
    expect(p.maxWidth).toBe(853 - 16);
    expect(p.x).toBe(8);
  });
});
