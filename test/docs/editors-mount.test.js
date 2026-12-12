// @vitest-environment happy-dom
// Documentos (ui/docs) opened the way Chat mode opens it, against the real documents plug-in (src/docs/index.js
// with a temporary home) in place of the engine connection: the start page, the three editors, typing into each,
// saving what was typed, presenting slides, the chat file chip's "Edit" button, and the page to model conversion
// of the document editor. Nothing throws and no raw translation key shows.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import docsPlugin from '../../src/docs/index.js';
import filesPlugin from '../../src/files/plugin.js';
import * as model from '../../src/docs/model.js';
import * as formula from '../../src/docs/formula.js';
import * as themes from '../../src/docs/themes.js';
import * as xlsx from '../../src/docs/xlsx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-docs-ui-'));
const commands = new Map();
docsPlugin({ server: { command: (n, fn) => commands.set(n, fn), route: () => {} }, config: { home } });
filesPlugin({ server: { command: (n, fn) => commands.set(n, fn), route: () => {} }, config: { home } });
const calls = [];

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => {
      calls.push({ type, data: structuredClone(data) });
      const fn = commands.get(type);
      if (!fn) throw Object.assign(new Error(`unknown command ${type}`), { code: 'unknown' });
      return JSON.parse(JSON.stringify(await fn(structuredClone(data))));
    },
    isOpen: () => true,
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const RAW = /\b(?:docs|cx)\.[a-zA-Z]+(?:\.[a-zA-Z0-9-]+)*/;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await tick(10); }
  throw new Error(`timed out: ${fn}`);
}
function shown() {
  const parts = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) parts.push(el.getAttribute(a));
  return parts.join('\n');
}
const btn = (label) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label);
const lastSave = () => [...calls].reverse().find((c) => c.type === 'docs.save')?.data;

let m;
let EN;
const errors = [];
beforeAll(async () => {
  // The app strings plus this stream's part (the coordinator merges parts into en.json).
  EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', 'docs.en.json'), 'utf8')) };
  globalThis.fetch = async (url) => (/\/i18n\/en\.json/.test(String(url)) ? new Response(JSON.stringify(EN), { status: 200 }) : new Response('{}', { status: 404 }));
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
  globalThis.hivedeskDocsLib = { model, formula, themes, xlsx };
  window.addEventListener('error', (e) => errors.push(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  (await import('../../ui/js/notify.js')).init();
  m = await import('../../ui/docs/index.js');
  m.install();
});
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
beforeEach(() => {
  for (const b of document.querySelectorAll('.mxs .ibtn')) b.click();
  document.body.replaceChildren();
  calls.length = 0;
  errors.length = 0;
});

describe('Documentos', () => {
  it('start page: new files, templates and my documents, all translated', async () => {
    m.open();
    await until(() => document.querySelector('.dc-tpl'));
    const text = shown();
    for (const k of ['docs.new.doc', 'docs.new.sheet', 'docs.new.deck', 'docs.home.templates', 'docs.home.mine']) expect(text).toContain(EN[k]);
    expect(document.querySelectorAll('.dc-tpl').length).toBeGreaterThan(10);
    expect(text.match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });

  it('document editor: typing is saved as headings, lists and tables, and ABNT sets the page', async () => {
    m.open({ kind: 'doc' });
    const page = await until(() => document.querySelector('.dd-page'));
    expect(page.getAttribute('contenteditable')).toBe('true');
    page.innerHTML = '<h1>Introducao</h1><p>Texto <b>forte</b> e <i>leve</i>.</p><ul><li>um<ul><li>dois</li></ul></li></ul><table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>';
    page.dispatchEvent(new Event('input', { bubbles: true }));
    btn(EN['docs.doc.abnt']).click();
    document.querySelector('.dc-title').value = 'Meu trabalho';
    document.querySelector('.dc-title').dispatchEvent(new Event('input'));
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    const saved = lastSave().model;
    expect(saved.title).toBe('Meu trabalho');
    expect(saved.page.margins).toEqual({ t: 3, r: 2, b: 2, l: 3 });
    expect(model.structureOf(saved)).toEqual(['h1:Introducao', 'p:Texto forte e leve.', 'bullet0:p:um', 'bullet1:p:dois', 'table:2x2:A|B/1|2']);
    expect(saved.blocks[1].runs.find((r) => r.text === 'forte').b).toBe(true);
    expect(page.style.width).toBe('21cm');
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });

  it('spreadsheet editor: a formula typed in a cell computes, and the cells are saved', async () => {
    m.open({ kind: 'sheet' });
    const grid = await until(() => document.querySelector('.ds-grid'));
    const cell = (c, r) => document.querySelector(`td[data-c="${c}"][data-r="${r}"]`);
    const type = (c, r, text) => {
      cell(c, r).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      grid.dispatchEvent(new KeyboardEvent('keydown', { key: text[0], bubbles: true }));
      const input = document.querySelector('.ds-edit');
      input.value = text;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };
    type(0, 0, '10');
    type(0, 1, '32');
    type(0, 2, '=SUM(A1:A2)');
    expect(cell(0, 2).textContent).toBe('42');
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    expect(lastSave().model.sheets[0].cells.A3.f).toBe('SUM(A1:A2)');
    // a chart from a range
    cell(0, 0).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    cell(0, 2).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true }));
    btn(EN['docs.sheet.chart']).click();
    expect(document.querySelectorAll('.ds-chart svg rect').length).toBeGreaterThan(0);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });

  it('slide editor: adds a text box and a slide, keeps notes, presents and ends with Esc', async () => {
    m.open({ kind: 'deck' });
    await until(() => document.querySelector('.dk-stage .dk-slide'));
    btn(EN['docs.slides.textBox']).click();
    expect(document.querySelectorAll('.dk-stage .dk-el').length).toBe(3);
    const notes = document.querySelector('.dk-notes');
    notes.value = 'Falar do Sol';
    notes.dispatchEvent(new Event('input'));
    btn(EN['docs.slides.new']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent === EN['docs.layout.title-content']).click();
    expect(document.querySelectorAll('.dk-thumb').length).toBe(2);
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    const d = lastSave().model;
    expect(d.slides).toHaveLength(2);
    expect(d.slides[0].notes).toBe('Falar do Sol');
    expect(d.slides[0].elements.some((e) => e.type === 'text' && model.parasText(e.paras) === EN['docs.slides.newText'])).toBe(true);
    btn(EN['docs.slides.present']).click();
    expect(document.querySelector('.dk-present')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.dk-present')).toBeNull();
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });

  it('opens a file the chat made from its "Edit" button', async () => {
    const f = await commands.get('docs.export')({ model: model.newDoc({ title: 'Do chat' }), format: 'docx' });
    const chip = m.fileCard({ name: f.name, url: f.url, bytes: f.bytes });
    document.body.append(chip);
    expect(chip.querySelector('.cx-file')).not.toBeNull();
    chip.querySelector('.cx-file-edit').click();
    await until(() => document.querySelector('.dd-page'));
    expect(calls.find((c) => c.type === 'docs.import').data.fileId).toBe(f.id);
    expect(document.querySelector('.dc-title').value).toBe('Do chat');
    expect(m.fileCard({ name: 'foto.png', url: '/x' }).querySelector('.cx-file-edit')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('document page and model convert both ways', async () => {
    const { blocksToDom, domToBlocks } = await import('../../ui/docs/doc.js');
    const doc = model.normDoc({ blocks: [
      { t: 'p', style: 'title', runs: model.runsOf('Capa') },
      { t: 'p', style: 'h2', runs: model.runsOf('Parte') },
      { t: 'p', align: 'justify', runs: [{ text: 'a ' }, { text: 'b', b: true, i: true }, { text: ' c', u: true, color: '#aa0000' }] },
      { t: 'p', list: { type: 'number', level: 0 }, runs: model.runsOf('um') },
      { t: 'p', list: { type: 'number', level: 1 }, runs: model.runsOf('um.um') },
      { t: 'p', list: { type: 'bullet', level: 0 }, runs: model.runsOf('ponto') },
      { t: 'p', style: 'quote', runs: model.runsOf('dito') },
      { t: 'p', style: 'code', runs: model.runsOf('x = 1') },
      { t: 'table', header: true, rows: [[{ runs: model.runsOf('h') }], [{ runs: model.runsOf('v'), fill: '#eeeeee' }]] },
      { t: 'image', src: 'data:image/png;base64,iVBORw0KGgo=', w: 150 },
      { t: 'pagebreak' }, { t: 'hr' }, { t: 'toc' }
    ] });
    const root = document.createElement('div');
    root.append(blocksToDom(doc.blocks));
    const back = model.normDoc({ blocks: domToBlocks(root) });
    expect(model.structureOf(back)).toEqual(model.structureOf(doc));
    expect(back.blocks[2]).toMatchObject({ align: 'justify', runs: [{ text: 'a ' }, { text: 'b', b: true, i: true }, { text: ' c', u: true, color: '#aa0000' }] });
    expect(back.blocks[8].rows[1][0].fill).toBe('#eeeeee');
    expect(back.blocks[9]).toMatchObject({ t: 'image', w: 150 });
  });
});
