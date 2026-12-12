// The CSS width check (scripts/check-css.mjs): no fixed width wider than a 320 px screen.
// The last test runs it over the real stylesheets, so `npm test` fails when one comes back.
import { describe, it, expect } from 'vitest';
import { scanCss, hardPx, mediaMinWidth, checkAll } from '../../scripts/check-css.mjs';

describe('hardPx', () => {
  it('keeps plain px and skips the ones a function can shrink', () => {
    expect(hardPx('400px')).toEqual([400]);
    expect(hardPx('min(400px, 100%)')).toEqual([]);
    expect(hardPx('clamp(200px, 50vw, 600px)')).toEqual([]);
    expect(hardPx('calc(100vw - 32px)')).toEqual([]);
    expect(hardPx('max(400px, 50%)')).toEqual([400]);
    expect(hardPx('minmax(180px, 640px) 1fr')).toEqual([180]);
    expect(hardPx('repeat(auto-fill, minmax(170px, 1fr))')).toEqual([170]);
    expect(hardPx('var(--w-400px)')).toEqual([]);
  });
});

describe('mediaMinWidth', () => {
  it('reads the width a media query guarantees', () => {
    expect(mediaMinWidth('@media (min-width: 900px)')).toBe(900);
    expect(mediaMinWidth('@media (width >= 1024px)')).toBe(1024);
    expect(mediaMinWidth('@media (max-width: 600px)')).toBe(0);
  });
});

describe('scanCss', () => {
  it('flags fixed widths, min-widths, flex bases and grid tracks wider than the screen', () => {
    const p = scanCss(`
.a { width: 480px; }
.b { min-width: 400px; }
.c { flex: 0 0 360px; }
.d { grid-template-columns: 200px 200px; }
.e { flex-basis: 330px; }`, { file: 'x.css' });
    expect(p.map((x) => [x.selector, x.prop, x.px])).toEqual([
      ['.a', 'width', 480], ['.b', 'min-width', 400], ['.c', 'flex', 360], ['.d', 'grid-template-columns', 400], ['.e', 'flex-basis', 330],
    ]);
    expect(p[0].line).toBe(2);
    expect(p[0].file).toBe('x.css');
  });

  it('accepts widths that are capped, relative, guarded by a media query or explained', () => {
    const p = scanCss(`
.a { width: 520px; max-width: 100%; }
.b { width: min(720px, 100%); }
.c { width: calc(100vw - 24px); }
@media (min-width: 900px) { .d { width: 640px; } }
.e { /* check-css: ok (scrolls inside its wrapper) */ min-width: 760px; }
/* check-css: ok (decoration) */
.f { width: 500px; }
.g { max-width: 900px; width: 100%; }
@keyframes k { from { width: 999px; } }
.h { --w: 999px; width: 320px; }`);
    expect(p).toEqual([]);
  });

  it('still flags a width capped by a max-width that is itself too wide', () => {
    expect(scanCss('.a { width: 600px; max-width: 500px; }')).toHaveLength(1);
  });

  it('follows nesting, strings and comments without losing its place', () => {
    const p = scanCss(`
@supports (display: grid) {
  .a::before { content: "{ width: 999px }"; }
  @media (max-width: 700px) {
    .b { width: 400px; }
  }
}`);
    expect(p.map((x) => [x.selector, x.line])).toEqual([['.b', 5]]);
  });
});

describe('the stylesheets of the app, the Android web app and the site', () => {
  it('fit a 320 px wide screen', () => {
    const problems = checkAll();
    expect(problems.map((p) => `${p.file}:${p.line} ${p.selector} ${p.prop}: ${p.value}`)).toEqual([]);
  });
});

describe('scanPrefixes', () => {
  it('flags mask and backdrop-filter without the -webkit- twin', async () => {
    const { scanPrefixes } = await import('../../scripts/check-css.mjs');
    const css = '.a { mask-image: url(x.svg); }\n.b { -webkit-mask-image: url(x.svg); mask-image: url(x.svg); }\n.c { backdrop-filter: blur(2px); }\n/* .d { mask: none; } */\n.e { -webkit-backdrop-filter: blur(1px); backdrop-filter: blur(1px); }';
    const out = scanPrefixes(css, { file: 'x.css' });
    expect(out.map((p) => [p.selector, p.prop, p.line])).toEqual([['.a', 'mask-image', 1], ['.c', 'backdrop-filter', 3]]);
  });
  it('finds none in the app stylesheets (vendored monsoon.css aside)', async () => {
    const { scanPrefixes, cssFiles } = await import('../../scripts/check-css.mjs');
    const fs = await import('node:fs');
    const bad = cssFiles().filter((f) => !f.split('\\').join('/').endsWith('docs/assets/monsoon.css')).flatMap((f) => scanPrefixes(fs.readFileSync(f, 'utf8'), { file: f }));
    expect(bad).toEqual([]);
  });
});
