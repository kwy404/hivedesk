// The canvas reads the real files: layers of a page, what changed between two versions, the CSS rules
// and script lookups that say where a change lands, and the kind of every file.
import { describe, it, expect } from 'vitest';
import { outline, diffOutline, semanticClasses, cssFor } from '../../src/canvas/html.js';
import { cssRules, changedSelectors, pageSelector, scriptSelectors, addedLines } from '../../src/canvas/css.js';
import { focusOf, fileKind } from '../../src/canvas/focus.js';

const PAGE = `<!doctype html>
<html><head><title>Crumb</title><style>.hero{color:red}</style><script>const s = "<section>";</script></head>
<body class="bg-stone-50">
<header class="site-header px-6"><nav><a href="#menu">Menu</a></nav></header>
<section id="hero" class="hero py-24"><h1 class="text-4xl">Fresh bread</h1><p>Every morning.</p><button class="btn">Order</button></section>
<section class="menu grid gap-4"><div class="card p-4"><h3>Sourdough</h3></div><div class="card p-4"><h3>Rye</h3></div></section>
<img src="loaf.png" alt="A loaf">
<footer>Hi</footer>
</body></html>`;

describe('outline', () => {
  it('lists landmarks, sections, headings, media and named blocks with selectors the page can find', () => {
    const l = outline(PAGE);
    const sels = l.map((x) => `${x.css}|${x.n}`);
    expect(sels).toContain('header.site-header|0');
    expect(sels).toContain('#hero|0');
    expect(sels).toContain('section.menu|0');
    expect(sels).toContain('div.card|0');
    expect(sels).toContain('div.card|1');
    expect(sels).toContain('img|0');
    expect(sels).toContain('footer|0');
    // text in script and style is never parsed as markup
    expect(l.filter((x) => x.tag === 'section')).toHaveLength(2);
    const h1 = l.find((x) => x.tag === 'h1');
    expect(h1.label).toBe('Fresh bread');
    expect(l[h1.parent].css).toBe('#hero');
    expect(l.find((x) => x.css === '#hero').frame).toBe(true);
    expect(l.find((x) => x.tag === 'img').label).toBe('A loaf');
  });

  it('skips utility classes when naming a block', () => {
    expect(semanticClasses(['px-6', 'md:flex', 'hero', 'text-lg', 'card'])).toEqual(['hero', 'card']);
    expect(cssFor('div', { class: 'flex gap-2' })).toBe('div');
    expect(cssFor('div', { id: 'a b' })).toBe('[id="a b"]');
  });
});

describe('diffOutline', () => {
  it('finds the new section, the changed heading and the removed footer', () => {
    const after = PAGE.replace('Fresh bread', 'Warm bread').replace('<footer>Hi</footer>', '<section id="contact"><h2>Visit</h2><form><input name="e"></form></section>');
    const d = diffOutline(PAGE, after);
    expect(d.added.map((x) => x.css)).toEqual(['#contact']);
    expect(d.added[0].frame).toBe(true);
    expect(d.changed.map((x) => x.tag)).toEqual(['h1']);
    expect(d.removed.map((x) => x.css)).toEqual(['footer']);
  });

  it('matches moved layers by content, so a new card first does not mark the others changed', () => {
    const after = PAGE.replace('<div class="card p-4"><h3>Sourdough</h3></div>', '<div class="card p-4"><h3>Baguette</h3></div><div class="card p-4"><h3>Sourdough</h3></div>');
    const d = diffOutline(PAGE, after);
    expect(d.added).toHaveLength(1);
    expect(d.added[0].label).toBe('card');
    expect(d.changed).toEqual([]);
  });

  it('treats everything in a new page as added, outermost layers only', () => {
    const d = diffOutline('', PAGE);
    expect(d.added.map((x) => x.css)).toEqual(['header.site-header', '#hero', 'section.menu', 'img', 'footer']);
  });
});

describe('css', () => {
  it('flattens media queries and reads selector lists', () => {
    const r = cssRules('/* x */ .a, .b { color: red } @media (min-width: 600px) { .hero h1 { font-size: 3rem } } @keyframes k { from { opacity: 0 } }');
    expect(r.map((x) => x.selector)).toEqual(['.a', '.b', '.hero h1']);
  });

  it('reports the rules that changed, with pseudo classes removed and page wide rules as global', () => {
    const c = changedSelectors('.hero { color: red }\n.card { padding: 1rem }', '.hero { color: blue }\n.card { padding: 1rem }\n.btn:hover { opacity: .8 }\nbody { margin: 0 }');
    expect(c.selectors).toEqual(['.hero', '.btn']);
    expect(c.global).toBe(true);
    expect(c.count).toBe(3);
    expect(pageSelector('a::before')).toBe('a');
    expect(pageSelector(':root')).toBe(null);
  });

  it('reads the elements a script looks up', () => {
    expect(scriptSelectors('document.getElementById("cart"); el.querySelectorAll(".card h3"); <div className="price-tag text-sm" id="total">')).toEqual(['#cart', '.card h3', '#total', '.price-tag']);
    expect(addedLines('a\nb\n', 'a\nc\nb\n')).toEqual(['c']);
  });
});

describe('focusOf', () => {
  it('knows the kind of every file', () => {
    expect(fileKind('index.html')).toBe('page');
    expect(fileKind('src/styles.css')).toBe('style');
    expect(fileKind('src/App.jsx')).toBe('component');
    expect(fileKind('server.js')).toBe('server');
    expect(fileKind('api/orders.js')).toBe('server');
    expect(fileKind('script.js')).toBe('script');
    expect(fileKind('package.json')).toBe('config');
    expect(fileKind('README.md')).toBe('doc');
    expect(fileKind('test/app.test.js')).toBe('test');
  });

  it('turns a page write into pops, frames and targets, a style edit into selectors, a server into a card', () => {
    const p = focusOf({ path: 'index.html', op: 'create', before: null, after: PAGE });
    expect(p.zone).toBe('page');
    expect(p.frames.map((x) => x.css)).toEqual(['header.site-header', '#hero', 'section.menu', 'footer']);
    expect(p.pops.length).toBe(5);
    const s = focusOf({ path: 'styles.css', op: 'modify', before: '.hero{color:red}', after: '.hero{color:#222}' });
    expect(s.targets).toEqual([{ css: '.hero' }]);
    const b = focusOf({ path: 'server.js', op: 'create', before: null, after: 'require("http")' });
    expect(b.zone).toBe('files');
  });
});
