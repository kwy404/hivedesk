// @vitest-environment happy-dom
// The spreadsheet editor's sort, filter, merge and Ctrl+D fill, used through its toolbar like a person would,
// against the real documents plug-in. Nothing throws and no raw translation key shows.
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
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-sheet-ui-'));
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
  EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', 'docs.en.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', 'w13gaps.en.json'), 'utf8')) };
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

describe('spreadsheet tools', () => {
  it('sorts by a column under a header, filters rows, merges cells and fills down', async () => {
    m.open({ kind: 'sheet' });
    const grid = await until(() => document.querySelector('.ds-grid'));
    const cell = (c, r) => document.querySelector(`td[data-c="${c}"][data-r="${r}"]`);
    const pick = (c, r, shiftKey = false) => cell(c, r).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey }));
    const type = (c, r, text) => {
      pick(c, r);
      grid.dispatchEvent(new KeyboardEvent('keydown', { key: text[0], bubbles: true }));
      const input = document.querySelector('.ds-edit');
      input.value = text;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };
    type(0, 0, 'City'); type(1, 0, 'Sales');
    type(0, 1, 'Recife'); type(1, 1, '5');
    type(0, 2, 'Natal'); type(1, 2, '9');
    type(0, 3, 'Olinda'); type(1, 3, '1');
    // sort by Sales, largest first (one cell chosen: the whole used block, the header stays)
    pick(1, 1);
    btn(EN['docs.sheet.sort']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent === EN['docs.sheet.sortDesc']).click();
    expect([cell(0, 0), cell(0, 1), cell(0, 2), cell(0, 3)].map((x) => x.textContent)).toEqual(['City', 'Natal', 'Recife', 'Olinda']);
    // filter the City column to Recife only
    pick(0, 1);
    btn(EN['docs.sheet.filter']).click();
    const rows = [...document.querySelectorAll('.ds-filter-row')];
    expect(rows.map((r) => r.textContent)).toEqual(['Natal', 'Olinda', 'Recife']);
    for (const r of rows) if (r.textContent !== 'Recife') r.querySelector('input').click();
    [...document.querySelectorAll('.ds-filter button')].find((b) => b.textContent === EN['docs.sheet.filterApply']).click();
    const trs = [...document.querySelectorAll('.ds-table tbody tr')];
    expect(trs.slice(0, 4).map((tr) => tr.style.display)).toEqual(['', 'none', '', 'none']);
    document.querySelector('.ds-filter-note').click();
    expect(trs[1].style.display).toBe('');
    // merge A6:C6 and fill a series down with Ctrl+D
    type(0, 5, 'Total');
    pick(0, 5); pick(2, 5, true);
    btn(EN['docs.sheet.merge']).click();
    expect(cell(0, 5).colSpan).toBe(3);
    expect(cell(1, 5).hidden).toBe(true);
    type(3, 0, '=B1');
    type(3, 1, '=B2*2');
    pick(3, 1); pick(3, 3, true);
    grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true }));
    expect(cell(3, 3).textContent).toBe('2');
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    const sh = lastSave().model.sheets[0];
    expect(sh.merges).toEqual(['A6:C6']);
    expect(sh.cells.D4.f).toBe('B4*2');
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });

  it('suggests function names while a formula is typed', async () => {
    m.open({ kind: 'sheet' });
    await until(() => document.querySelector('.ds-grid'));
    const fx = document.querySelector('.ds-fx');
    fx.value = '=VLO';
    fx.setSelectionRange(4, 4);
    fx.dispatchEvent(new Event('input', { bubbles: true }));
    const hint = document.querySelector('.ds-hint');
    expect(hint?.textContent).toBe('VLOOKUP');
    hint.click();
    expect(fx.value).toBe('=VLOOKUP(');
  });
});
