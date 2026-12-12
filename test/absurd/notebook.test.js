// Notebook photo to notes: blocks from the vision model or from plain lines, math as LaTeX, drawings cut out as
// their own PNG, summary and flashcards from the text that was read, and a plain "install" answer without the
// vision model.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNotebooks, toLatex, linesToBlocks, cleanBlocks, notesMarkdown } from '../../src/absurd/notebook.js';
import { itemStore } from '../../src/absurd/common.js';
import { makePng, checkPng } from '../smoke/lib/validate.mjs';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const store = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-nb-')); homes.push(d); return itemStore(d, 'notebooks', 'nb'); };
const PAGE = `data:image/png;base64,${makePng(200, 100).toString('base64')}`;

describe('notebook helpers', () => {
  it('writes plain math as LaTeX', () => {
    expect(toLatex('x^2 + y^2 = r^2')).toBe('x^{2} + y^{2} = r^{2}');
    expect(toLatex('sqrt(b^2 - 4ac)')).toBe('\\sqrt{b^{2} - 4ac}');
    expect(toLatex('a/b <= pi')).toBe('\\frac{a}{b} \\le \\pi');
    expect(toLatex('(a+b)/(c+d)')).toBe('\\frac{a+b}{c+d}');
  });
  it('sorts plain lines into headings, lists, math, diagrams and text', () => {
    const b = linesToBlocks('FOTOSSINTESE\nAcontece nos cloroplastos.\n- luz\n- agua\n6CO2 + 6H2O = C6H12O6 + 6O2\n[diagram of a leaf]\nCausas:');
    expect(b.map((x) => x.kind)).toEqual(['heading', 'text', 'list', 'list', 'math', 'diagram', 'heading']);
    expect(cleanBlocks([{ kind: 'weird', text: 'x' }, { kind: 'math', text: 'E = mc^2' }, { kind: 'text', text: '' }])).toEqual([{ kind: 'text', text: 'x' }, { kind: 'math', text: 'E = mc^2', latex: 'E = mc^{2}' }]);
    expect(notesMarkdown('T', [{ kind: 'math', latex: 'x' }, { kind: 'diagram', text: 'Leaf' }], ['diagram-1.png'])).toContain('![Leaf](diagram-1.png)');
  });
});

describe('notebook photo to notes', () => {
  it('reads blocks, keeps the drawing as a picture, adds summary and flashcards', async () => {
    const s = store();
    const vision = {
      status: () => ({ ready: true, model: { id: 'smolvlm-256m' } }),
      ask: async ({ images, schema }) => {
        expect(Buffer.isBuffer(images[0])).toBe(true);
        expect(schema).toBeTruthy();
        return { text: '', json: { title: 'Fisica', blocks: [{ kind: 'heading', text: 'Energia' }, { kind: 'text', text: 'Energia nao se cria.' }, { kind: 'math', text: 'E = mc^2' }, { kind: 'diagram', text: 'Grafico', box: [100, 100, 600, 900] }] } };
      }
    };
    const ask = async () => ({ text: '', json: { summary: 'A energia se conserva.', cards: [{ front: 'O que diz E = mc2?', back: 'Massa e energia' }] } });
    const nb = createNotebooks({ store: s, vision, ask });
    const r = await nb.make({ image: PAGE, lang: 'pt-BR' });
    expect(r.notebook).toMatchObject({ state: 'done', title: 'Fisica', readBy: 'blocks', studyBy: 'model', diagrams: ['diagram-1.png'] });
    expect(r.markdown).toContain('## Energia');
    expect(r.markdown).toContain('$$E = mc^{2}$$');
    expect(r.markdown).toContain('![Grafico](diagram-1.png)');
    expect(r.markdown).toContain('A energia se conserva.');
    expect(checkPng(fs.readFileSync(s.file(r.id, 'diagram-1.png')))).toMatchObject({ ok: true, width: 100, height: 80 });
    expect(fs.readFileSync(s.file(r.id, 'notes.md'), 'utf8')).toContain('Flashcards');
  });

  it('falls back to plain lines and builds cards from the math without a chat model', async () => {
    const vision = { status: () => ({ ready: true }), ask: async () => ({ text: 'LEIS DE NEWTON\nF = m*a\nA forca muda o movimento.' }) };
    const r = await createNotebooks({ store: store(), vision, ask: null }).make({ image: PAGE });
    expect(r.notebook.readBy).toBe('lines');
    expect(r.notebook.cards[0]).toEqual({ front: 'F = m*a', back: '$F = m\\cdot a$' });
  });

  it('asks for the vision model when it is missing and for a photo when there is none', async () => {
    await expect(createNotebooks({ store: store(), vision: { status: () => ({ ready: false, download: { size: 300 } }), ask: async () => ({}) } }).make({ image: PAGE }))
      .rejects.toMatchObject({ code: 'needs_install', what: 'vision', size: 300 });
    await expect(createNotebooks({ store: store(), vision: null }).make({ image: 'nope' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
