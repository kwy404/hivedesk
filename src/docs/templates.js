// The templates gallery shared by the three editors: blank files, the files area's bundled templates
// (src/files/templates: reports, ABNT, APA and MLA papers, letters, ebooks, slides) turned into editor
// models with their colors and fonts as a theme, and a few spreadsheet starters. Isomorphic.
import { TEMPLATES } from '../files/templates/index.js';
import { newDoc, newBook, newDeck, normDoc, normDeck, titleSlide, runsOf } from './model.js';
import { readMarkdown, readMarkdownDeck } from './markup.js';
import { themeFromTemplate, THEMES } from './themes.js';

const DOC_CATEGORIES = new Set(['report', 'academic', 'ebook', 'letter']);

/** The spreadsheet starters: cells in the workbook model (formulas without "="). */
const SHEETS = {
  'sheet-budget': {
    name: 'Budget', theme: 'ocean',
    cells: {
      A1: { v: 'Item', s: { b: true, fill: '#eef5fa' } }, B1: { v: 'Planned', s: { b: true, fill: '#eef5fa' } }, C1: { v: 'Actual', s: { b: true, fill: '#eef5fa' } }, D1: { v: 'Difference', s: { b: true, fill: '#eef5fa' } },
      A2: { v: 'Rent' }, B2: { v: 1200 }, C2: { v: 1200 }, D2: { f: 'B2-C2' },
      A3: { v: 'Food' }, B3: { v: 600 }, C3: { v: 540 }, D3: { f: 'B3-C3' },
      A4: { v: 'Transport' }, B4: { v: 200 }, C4: { v: 260 }, D4: { f: 'B4-C4' },
      A5: { v: 'Other' }, B5: { v: 150 }, C5: { v: 90 }, D5: { f: 'B5-C5' },
      A6: { v: 'Total', s: { b: true } }, B6: { f: 'SUM(B2:B5)', s: { b: true } }, C6: { f: 'SUM(C2:C5)', s: { b: true } }, D6: { f: 'SUM(D2:D5)', s: { b: true } }
    },
    cols: { 0: 18, 1: 12, 2: 12, 3: 12 },
    charts: [{ type: 'col', title: 'Planned and actual', range: 'A1:C5', at: { c: 5, r: 1, w: 420, h: 260 } }]
  },
  'sheet-grades': {
    name: 'Grades', theme: 'academic',
    cells: {
      A1: { v: 'Subject', s: { b: true } }, B1: { v: 'Test 1', s: { b: true } }, C1: { v: 'Test 2', s: { b: true } }, D1: { v: 'Work', s: { b: true } }, E1: { v: 'Average', s: { b: true } }, F1: { v: 'Status', s: { b: true } },
      A2: { v: 'Math' }, B2: { v: 7.5 }, C2: { v: 8 }, D2: { v: 9 }, E2: { f: 'ROUND(AVERAGE(B2:D2),1)' }, F2: { f: 'IF(E2>=6,"Pass","Study more")' },
      A3: { v: 'History' }, B3: { v: 6 }, C3: { v: 5.5 }, D3: { v: 8 }, E3: { f: 'ROUND(AVERAGE(B3:D3),1)' }, F3: { f: 'IF(E3>=6,"Pass","Study more")' },
      A4: { v: 'Biology' }, B4: { v: 9 }, C4: { v: 8.5 }, D4: { v: 10 }, E4: { f: 'ROUND(AVERAGE(B4:D4),1)' }, F4: { f: 'IF(E4>=6,"Pass","Study more")' }
    },
    cols: { 0: 16, 5: 14 },
    charts: [{ type: 'bar', title: 'Average', range: 'A1:A4', at: { c: 7, r: 1, w: 380, h: 240 } }]
  },
  'sheet-schedule': {
    name: 'Week', theme: 'graphite',
    cells: Object.fromEntries([
      ['A1', 'Time'], ['B1', 'Mon'], ['C1', 'Tue'], ['D1', 'Wed'], ['E1', 'Thu'], ['F1', 'Fri'],
      ['A2', '08:00'], ['A3', '10:00'], ['A4', '14:00'], ['A5', '16:00'], ['A6', '19:00']
    ].map(([k, v]) => [k, { v, ...(k.endsWith('1') || k.startsWith('A') ? { s: { b: true, fill: '#f3f4f6' } } : {}) }])),
    cols: { 0: 10, 1: 16, 2: 16, 3: 16, 4: 16, 5: 16 }
  }
};

const ABNT = { size: 'A4', margins: { t: 3, r: 2, b: 2, l: 3 } };

/** Every template: { id, kind: 'doc'|'sheet'|'deck', name, category, theme: Theme|string }. */
export function listTemplates() {
  const out = [
    { id: 'blank-doc', kind: 'doc', name: 'Blank document', category: 'blank', theme: 'classic' },
    { id: 'abnt', kind: 'doc', name: 'ABNT paper', category: 'academic', theme: 'academic' },
    { id: 'blank-sheet', kind: 'sheet', name: 'Blank spreadsheet', category: 'blank', theme: 'classic' },
    ...Object.entries(SHEETS).map(([id, s]) => ({ id, kind: 'sheet', name: s.name, category: 'sheet', theme: s.theme })),
    { id: 'blank-deck', kind: 'deck', name: 'Blank presentation', category: 'blank', theme: 'graphite' }
  ];
  for (const t of TEMPLATES) {
    const kind = t.category === 'slides' ? 'deck' : DOC_CATEGORIES.has(t.category) ? 'doc' : null;
    if (kind) out.push({ id: t.id, kind, name: t.name, category: t.category, theme: themeFromTemplate(t) });
  }
  return out;
}

/** The themes the editors offer (built in), for the pickers. */
export const themes = () => THEMES;

const sampleText = (s) => (typeof s === 'string' ? s : s?.markdown || '');

/**
 * A new model from a template id (or a blank one of a kind).
 * @param {{ kind?: 'doc'|'sheet'|'deck', template?: string, title?: string, theme?: string }} o
 */
export function fromTemplate(o = {}) {
  const id = o.template || `blank-${o.kind === 'deck' || o.kind === 'slides' ? 'deck' : o.kind === 'sheet' ? 'sheet' : 'doc'}`;
  const title = o.title || '';
  if (id === 'blank-doc') return newDoc({ title, theme: o.theme });
  if (id === 'blank-sheet') return newBook({ title, theme: o.theme });
  if (id === 'blank-deck') return newDeck({ title, theme: o.theme || 'graphite' });
  if (id === 'abnt') {
    return normDoc({
      title, theme: 'academic', page: ABNT,
      blocks: [
        { t: 'p', style: 'title', align: 'center', runs: runsOf(title || 'TITLE OF THE WORK') },
        { t: 'p', style: 'h1', runs: runsOf('1 INTRODUCTION') },
        { t: 'p', align: 'justify', runs: [] }
      ]
    });
  }
  if (SHEETS[id]) {
    const s = SHEETS[id];
    return newBook({ title: title || s.name, theme: o.theme || s.theme, sheets: [{ name: s.name, cells: structuredClone(s.cells), cols: { ...s.cols }, charts: structuredClone(s.charts || []) }] });
  }
  const tpl = TEMPLATES.find((t) => t.id === id);
  if (!tpl) throw Object.assign(new Error(`no template ${id}`), { code: 'not_found' });
  const theme = o.theme || themeFromTemplate(tpl);
  const sample = tpl.sample || {};
  if (tpl.category === 'slides') {
    const deck = readMarkdownDeck(sampleText(sample).replace(/^##\s/gm, '---\n\n## ').replace(/^---\n\n/, ''));
    const first = titleSlide(title || sample.title || tpl.name, sample.subtitle || '');
    return normDeck({ title: title || sample.title || tpl.name, theme, slides: [first, ...deck.slides] });
  }
  const doc = readMarkdown(sampleText(sample));
  const blocks = doc.blocks;
  if ((title || sample.title) && !(blocks[0]?.t === 'p' && blocks[0].style === 'title')) blocks.unshift({ t: 'p', style: 'title', runs: runsOf(title || sample.title) });
  const m = tpl.tokens?.spacing?.margins;
  const page = Array.isArray(m) && m.length === 4 ? { size: tpl.page === 'Letter' ? 'Letter' : 'A4', landscape: tpl.orientation === 'landscape', margins: { t: m[0], r: m[1], b: m[2], l: m[3] } } : undefined;
  if (tpl.tokens?.align === 'justify') for (const b of blocks) if (b.t === 'p' && !b.style && !b.list) b.align = 'justify';
  return normDoc({ title: title || doc.title || sample.title || tpl.name, theme, page, blocks });
}
