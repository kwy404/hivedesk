import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contentOf, designsFor, designFor, redesign, parseWords, nextDesign } from '../../src/docs/redesign.js';
import { slideFromLayout, normDeck, parasText } from '../../src/docs/model.js';
import { themeById } from '../../src/docs/themes.js';
import docsPlugin from '../../src/docs/index.js';

const theme = themeById('graphite');
const textOf = (s) => s.elements.filter((e) => e.paras).map((e) => parasText(e.paras)).join('\n');
const inside = (s) => s.elements.every((e) => e.x >= 0 && e.y >= 0 && e.x + e.w <= 960 + 0.5 && e.y + e.h <= 540 + 0.5);

describe('redesign this slide', () => {
  const slide = slideFromLayout('title-content', ['Results of 2026', ['Sales grew 43% in the year', 'Costs fell 12%', 'Team of 9 people']]);

  it('reads the content and offers the designs that fit it', () => {
    const c = contentOf(slide);
    expect(c.title).toBe('Results of 2026');
    expect(c.points).toHaveLength(3);
    expect(designsFor(c)).toEqual(['cards', 'numbers']);
    expect(designsFor(contentOf(slideFromLayout('title', ['Only a title', ''])))).toEqual(['statement']);
  });

  it('lays out every design inside the slide and keeps every word', () => {
    for (const d of ['cards', 'numbers', 'columns', 'statement']) {
      const out = designFor(slide, theme, d);
      expect(inside(out)).toBe(true);
      expect(out.id).toBe(slide.id);
      expect(textOf(out)).toContain('Results of 2026');
      if (d !== 'statement') for (const w of ['Costs fell', 'Team of']) expect(textOf(out)).toContain(w);
    }
    const nums = designFor(slide, theme, 'numbers');
    expect(textOf(nums)).toMatch(/43%/);
    expect(normDeck({ slides: [nums] }).slides[0].elements.length).toBe(nums.elements.length);
  });

  it('puts a picture beside the points and keeps tables and charts', () => {
    const s = slideFromLayout('title-content', ['Our shop', ['Open every day', 'Fresh bread']]);
    s.elements.push({ id: 'i1', type: 'image', src: 'data:image/png;base64,AA', x: 0, y: 0, w: 100, h: 100 });
    s.elements.push({ id: 'c1', type: 'chart', chart: 'col', categories: ['a'], series: [{ name: 's', values: [1] }], x: 0, y: 0, w: 400, h: 300 });
    const c = contentOf(s);
    expect(designsFor(c)).toContain('picture');
    const out = designFor(s, theme, 'picture');
    expect(out.elements.filter((e) => e.type === 'image')).toHaveLength(1);
    expect(out.elements.filter((e) => e.type === 'chart')).toHaveLength(1);
    expect(inside(out)).toBe(true);
  });

  it('goes to the next design on each press and uses shorter words from the model', async () => {
    expect(nextDesign(slide)).toBe('cards');
    expect(nextDesign({ ...slide, design: 'cards' })).toBe('numbers');
    expect(nextDesign({ ...slide, design: 'numbers' })).toBe('cards');
    const turn = async () => ({ text: '{"title":"2026 results","points":["Sales up 43%","Costs down 12%","9 people"]}' });
    const r = await redesign(slide, theme, { turn });
    expect(r.rewritten).toBe(true);
    expect(textOf(r.slide)).toContain('Sales up 43%');
    const broken = await redesign(slide, theme, { turn: async () => { throw new Error('no model'); } });
    expect(broken.rewritten).toBe(false);
    expect(textOf(broken.slide)).toContain('Sales grew 43% in the year');
    expect(parseWords('{"points":["one"]}', { title: 't', points: ['a', 'b'] })).toBeNull();
  });

  it('is a command of the documents plug-in', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-redesign-'));
    const commands = new Map();
    docsPlugin({ server: { command: (n, fn) => commands.set(n, fn), route: () => {} }, config: { home } });
    const r = await commands.get('docs.redesign')({ slide, theme: 'ocean', after: 'cards' });
    expect(r.design).toBe('numbers');
    expect(r.slide.id).toBe(slide.id);
    expect(r.rewritten).toBe(false);
    await expect(commands.get('docs.redesign')({})).rejects.toMatchObject({ code: 'bad_request' });
    fs.rmSync(home, { recursive: true, force: true });
  });
});
