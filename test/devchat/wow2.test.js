import { describe, it, expect } from 'vitest';
import { applyEdit } from '../../src/devchat/html.js';
import { understand, scaledSize } from '../../src/devchat/say.js';

const PAGE = `<!doctype html>
<html lang="pt-BR">
<body>
  <header>
    <h1>Padaria Bella</h1>
  </header>
  <main>
    <section id="menu">
      <h2>Cardapio</h2>
      <p>Pao de queijo</p>
    </section>
    <section id="hours">
      <h2>Horario</h2>
      <p>7h as 19h</p>
    </section>
  </main>
</body>
</html>
`;

describe('drag, drop and resize on the preview change the file', () => {
  it('moves a part before, after or inside another one anywhere in the page', () => {
    const before = applyEdit(PAGE, { tag: 'section', text: 'Horario 7h as 19h' }, { move: { to: { tag: 'section', text: 'Cardapio Pao de queijo' }, where: 'before' } });
    expect(before.did).toBe('move before');
    expect(before.html.indexOf('Horario')).toBeLessThan(before.html.indexOf('Cardapio'));
    expect(before.html).toContain('    <section id="hours">\n      <h2>Horario</h2>\n      <p>7h as 19h</p>\n    </section>\n    <section id="menu">');
    const inside = applyEdit(PAGE, { tag: 'p', text: '7h as 19h' }, { move: { to: { tag: 'header', text: 'Padaria Bella' }, where: 'inside' } });
    expect(inside.html).toMatch(/<h1>Padaria Bella<\/h1>\n\s+<p>7h as 19h<\/p>\n\s+<\/header>/);
    expect(inside.html.match(/7h as 19h/g)).toHaveLength(1);
    const after = applyEdit(PAGE, { tag: 'h1', text: 'Padaria Bella' }, { move: { to: { tag: 'p', text: 'Pao de queijo' }, where: 'after' } });
    expect(after.html).toMatch(/<p>Pao de queijo<\/p>\n\s+<h1>Padaria Bella<\/h1>/);
    expect(() => applyEdit(PAGE, { tag: 'main', text: 'Cardapio Pao de queijo Horario 7h as 19h' }, { move: { to: { tag: 'p', text: 'Pao de queijo' }, where: 'after' } })).toThrow(/inside itself/);
  });

  it('a resize sets width and height on the part, never wider than the screen', () => {
    const r = applyEdit(PAGE, { tag: 'h1', text: 'Padaria Bella' }, { size: { width: 320.4, height: '4rem' } });
    expect(r.did).toBe('resize');
    expect(r.html).toContain('<h1 style="width: 320px; height: 4rem; max-width: 100%">Padaria Bella</h1>');
    expect(() => applyEdit(PAGE, { tag: 'h1', text: 'Padaria Bella' }, { size: { width: 'calc(1px)' } })).toThrow(/not a size/);
  });
});

describe('click and say', () => {
  it('turns typed or spoken words into the changes', () => {
    expect(understand('Deixa o título maior e azul.', { tag: 'h1' })).toEqual({ changes: [{ style: { 'font-size': '2.5em', color: '#2563eb' } }], understood: ['bigger', 'color #2563eb'] });
    expect(understand('make it bold, centered, with a green background', { tag: 'p' }).changes).toEqual([{ style: { 'font-weight': '700', 'text-align': 'center', 'background-color': '#16a34a' } }]);
    expect(understand('sobe isso', { tag: 'section' }).changes).toEqual([{ move: 'up' }]);
    expect(understand('tira isso daqui').changes).toEqual([{ remove: true }]);
    expect(understand('muda o texto para Promoção de hoje').changes).toEqual([{ text: 'Promoção de hoje' }]);
    expect(understand('faz um carrossel de fotos').changes).toEqual([]);
    expect(scaledSize('p', '20px', 1.25)).toBe('25px');
    expect(scaledSize('h2', '', 0.8)).toBe('1.2em');
  });
});
