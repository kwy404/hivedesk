import { describe, it, expect } from 'vitest';
import * as M from '../../src/docs/model.js';
import { THEMES, themeById, themeFromTemplate, inkOn, mix, themeCss, pdfFamily } from '../../src/docs/themes.js';
import { parseXml, kids, find, findAll, at, textOf, path, esc, unescape } from '../../src/docs/xml.js';

describe('editor models', () => {
  it('round trips inline markdown and runs', () => {
    const runs = M.markdownToRuns('Plain **bold** and *it* with [a link](https://x.org) and ~~gone~~');
    expect(runs.find((r) => r.b).text).toBe('bold');
    expect(runs.find((r) => r.i).text).toBe('it');
    expect(runs.find((r) => r.link).link).toBe('https://x.org');
    expect(runs.find((r) => r.s).text).toBe('gone');
    expect(M.markdownToRuns(M.runsToMarkdown(runs))).toEqual(runs);
  });

  it('merges neighbour runs with the same style', () => {
    expect(M.mergeRuns([{ text: 'a', b: true }, { text: 'b', b: true }, { text: '' }, { text: 'c' }])).toEqual([{ text: 'ab', b: true }, { text: 'c' }]);
  });

  it('normalizes documents, workbooks and decks', () => {
    const d = M.normalize({ kind: 'doc', blocks: [{ t: 'p', runs: '**x**' }, { t: 'bogus' }, { t: 'table', rows: [[{ text: 'a' }]] }] });
    expect(d.blocks).toHaveLength(2);
    expect(d.page).toMatchObject({ size: 'A4', margins: { t: 2.5 } });
    const b = M.normalize({ kind: 'sheet', sheets: [{ name: 'a/b', cells: { A1: { f: '=1+1' }, bad: { v: 1 } } }, { name: 'A B' }] });
    expect(b.sheets[0].name).toBe('a b');
    expect(b.sheets[0].cells).toEqual({ A1: { f: '1+1' } });
    expect(b.sheets[1].name).not.toBe(b.sheets[0].name);
    const k = M.normalize({ kind: 'deck', slides: [{ elements: [{ type: 'text', paras: [{ text: 'hi' }] }, { type: 'image' }] }] });
    expect(k.slides[0].elements).toHaveLength(1);
    expect(k.size).toEqual({ w: 960, h: 540 });
    expect(() => M.normalize({ kind: 'x' })).toThrow();
  });

  it('builds slides and an outline for round trip checks', () => {
    const deck = M.newDeck({ title: 'Plan', subtitle: 'Q3' });
    deck.slides.push(M.contentSlide('Goals', ['One', '**Two**'], 'say hi'));
    const s = M.structureOf(deck);
    expect(s[0].title).toBe('Plan');
    expect(s[1]).toMatchObject({ title: 'Goals', notes: 'say hi' });
    expect(s[1].text).toContain('One\nTwo');
    expect(M.structureOf(M.newDoc({ title: 'T' }))[0]).toBe('title:T');
  });
});

describe('themes', () => {
  it('has neutral built-in themes and falls back to classic', () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(6);
    expect(themeById('nope').id).toBe('classic');
    expect(themeById('slate').dark).toBe(true);
  });
  it('turns a gallery template into a theme', () => {
    const t = themeFromTemplate({ id: 'x', name: 'X', tokens: { colors: { primary: '#123456', accent: 'red' }, fonts: { heading: 'Georgia' } } });
    expect(t.id).toBe('tpl:x');
    expect(t.colors.primary).toBe('#123456');
    expect(t.colors.accent).toBe(THEMES[0].colors.accent);
    expect(t.fonts.heading).toBe('Georgia');
  });
  it('computes ink, mixes and css', () => {
    expect(inkOn('#000000')).toBe('#ffffff');
    expect(inkOn('#ffffff')).toBe('#111111');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(themeCss('ocean')['--dk-primary']).toBe('#0f4c75');
    expect(pdfFamily('Georgia')).toBe('Times');
  });
});

describe('xml', () => {
  it('parses namespaces, entities, CDATA and self closing tags', () => {
    const root = parseXml('<?xml version="1.0"?><w:doc xmlns:w="u"><w:p w:val="a&amp;b"><w:t>x &lt; y</w:t><w:br/></w:p><![CDATA[<raw>]]><!-- c --></w:doc>');
    const p = find(root, 'p');
    expect(at(p, 'val')).toBe('a&b');
    expect(textOf(p)).toBe('x < y');
    expect(kids(p)).toHaveLength(2);
    expect(findAll(root, 't')).toHaveLength(1);
    expect(path(root, 'w:doc/w:p/w:t').name).toBe('w:t');
    expect(textOf(root)).toContain('<raw>');
  });
  it('escapes and unescapes', () => {
    expect(esc('a<b & "c"\u0001')).toBe('a&lt;b &amp; &quot;c&quot;');
    expect(unescape('&#x41;&#66;&amp;&unknown;')).toBe('AB&&unknown;');
  });
});
