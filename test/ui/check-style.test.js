// The design system check (scripts/check-style.mjs): colors, radii and motion come from the tokens.
// The last test runs it over the real stylesheets, so a new hardcoded color fails the suite.
import { describe, it, expect } from 'vitest';
import { scanStyle, literalColors, bigRadii, bouncy, bareValue, offScaleFonts, checkAll } from '../../scripts/check-style.mjs';

describe('value helpers', () => {
  it('drops var() fallbacks, urls and strings before looking for colors', () => {
    expect(bareValue('var(--panel, #fff) url(a#b.svg) "#000"')).toBe('var(--panel) url() ""');
    expect(literalColors('1px solid var(--line, rgb(0 0 0 / .2))')).toEqual([]);
    expect(literalColors('0 2px 8px rgb(0 0 0 / .2)')).toEqual(['rgb()']);
    expect(literalColors('#C2413A')).toEqual(['#C2413A']);
    expect(literalColors('white')).toEqual(['white']);
    expect(literalColors('nowrap')).toEqual([]);
    expect(literalColors('rgb(var(--shadow-rgb) / .5)')).toEqual([]);
    expect(literalColors('color-mix(in srgb, var(--text) 6%, transparent)')).toEqual([]);
  });
  it('finds bubbly radii but keeps pills, circles and tokens', () => {
    expect(bigRadii('16px 16px 4px 16px')).toEqual([16, 16, 16]);
    expect(bigRadii('12px')).toEqual([]);
    expect(bigRadii('999px')).toEqual([]);
    expect(bigRadii('50%')).toEqual([]);
    expect(bigRadii('var(--r-xl, 16px)')).toEqual([]);
  });
  it('flags an overshooting curve only', () => {
    expect(bouncy('transform .3s cubic-bezier(.34, 1.56, .64, 1)')).toBe(true);
    expect(bouncy('opacity .2s cubic-bezier(.2, 0, 0, 1)')).toBe(false);
    expect(bouncy('transform .2s ease-out')).toBe(false);
  });
  it('flags px font sizes off the type scale only', () => {
    expect(offScaleFonts('12.5px')).toEqual([12.5]);
    expect(offScaleFonts('13px')).toEqual([]);
    expect(offScaleFonts('var(--fs-13, 13.5px)')).toEqual([]);
    expect(offScaleFonts('clamp(24px, 7vw, 34px)')).toEqual([34]);
    expect(offScaleFonts('1.2em')).toEqual([]);
    expect(offScaleFonts('600 13px/18px var(--font-sans)', 'font')).toEqual([]);
    expect(offScaleFonts('600 17px/1.4 var(--font-sans)', 'font')).toEqual([17]);
  });
});

describe('scanStyle', () => {
  it('reports colors, radii and bounce with line numbers', () => {
    const p = scanStyle(`.a { color: #fff; }
.b { border-radius: 22px; }
.c { transition: transform .3s cubic-bezier(.3, 1.6, .6, 1); }
@keyframes pop-bounce { from { opacity: 0; } }`, { file: 'x.css' });
    expect(p.map((x) => [x.line, x.kind, x.prop])).toEqual([[1, 'color', 'color'], [2, 'radius', 'border-radius'], [3, 'bounce', 'transition'], [4, 'bounce', '@keyframes']]);
  });
  it('flags thick icon strokes but not chart lines', () => {
    expect(scanStyle('.x svg { stroke-width: 2.4; }').map((p) => p.kind)).toEqual(['icon']);
    expect(scanStyle('.x svg { stroke-width: 1.5; }')).toEqual([]);
    expect(scanStyle('.chart-edge { stroke-width: 3; }')).toEqual([]);
  });
  it('flags off-scale font sizes and accepts the tokens', () => {
    expect(scanStyle('.x { font-size: 12.5px; } .y { font: 600 18px/1.3 serif; }').map((p) => [p.kind, p.prop])).toEqual([['font', 'font-size'], ['font', 'font']]);
    expect(scanStyle('.x { font-size: var(--fs-13); } .y { font-size: 14px; } .z { font: inherit; }')).toEqual([]);
  });
  it('allows masks, forced colors, reasoned rules and tokens in token files', () => {
    expect(scanStyle('.m { -webkit-mask-image: linear-gradient(#000, transparent); mask-image: linear-gradient(#000, transparent); }')).toEqual([]);
    expect(scanStyle('@media (forced-colors: active) { .x { border: 1px solid black; } }')).toEqual([]);
    expect(scanStyle('.v { background: #000; /* check-style: ok (a video stage) */ }')).toEqual([]);
    expect(scanStyle('.t { --x: #123456; }', { file: 'ui/css/tokens.css' })).toEqual([]);
    expect(scanStyle('.t { --x: #123456; }', { file: 'ui/some/view.css' })).toHaveLength(1);
  });
});

describe('the real stylesheets', () => {
  it('have no design problems beyond scripts/style-baseline.json', () => {
    const r = checkAll();
    expect(r.failing.map((f) => `${f.file}: ${f.count} > ${f.allowed}: ${f.items.map((i) => `${i.line} ${i.kind} ${i.prop}`).join(', ')}`)).toEqual([]);
  });
});
