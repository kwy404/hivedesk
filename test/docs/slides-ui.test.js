// @vitest-environment happy-dom
// The slide editor's table, chart data, transition, entrance animation and "Redesign this slide", used through
// its toolbar like a person would, against the real documents plug-in. Nothing throws and no raw key shows.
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
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-slides-ui-'));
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

describe('slide tools', () => {
  it('redesigns a slide and goes to another design on the next press', async () => {
    m.open({ kind: 'deck' });
    await until(() => document.querySelector('.dk-stage .dk-slide'));
    btn(EN['docs.slides.new']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent === EN['docs.layout.title-content']).click();
    const texts = () => [...document.querySelectorAll('.dk-stage .dk-tx')];
    // type a title and three points into the placeholders
    const fill = (box, lines) => {
      box.closest('.dk-el').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const tx = document.querySelector('.dk-stage .dk-tx[contenteditable="true"]');
      tx.replaceChildren(...lines.map((l) => { const p = document.createElement('p'); p.textContent = l; return p; }));
      tx.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    };
    fill(texts()[0], ['Results of 2026']);
    fill(texts()[1], ['Sales grew 43%', 'Costs fell 12%', 'Team of 9']);
    const redesign = [...document.querySelectorAll('.dc-btn')].find((b) => b.textContent === EN['docs.slides.redesign']);
    redesign.click();
    await until(() => calls.some((c) => c.type === 'docs.redesign') && !redesign.disabled);
    await until(() => document.querySelectorAll('.dk-stage .dk-el').length > 4);
    expect(document.querySelector('.dk-stage').textContent).toContain('Costs fell 12%');
    redesign.click();
    await until(() => calls.filter((c) => c.type === 'docs.redesign').length === 2 && !redesign.disabled);
    expect(calls.filter((c) => c.type === 'docs.redesign')[1].data.after).toBe('cards');
    expect(errors).toEqual([]);
  });

  it('adds a table and a chart, edits their data, sets a transition and an animation, and presents them', async () => {
    m.open({ kind: 'deck' });
    await until(() => document.querySelector('.dk-stage .dk-slide'));
    btn(EN['docs.slides.table']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent === EN['docs.slides.tableSize'].replace('{rows}', '3').replace('{cols}', '3')).click();
    const tbox = await until(() => document.querySelector('.dk-stage .dk-table')?.closest('.dk-el'));
    tbox.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const cells = tbox.querySelectorAll('th, td');
    expect(cells[0].contentEditable).toBe('true');
    cells[3].textContent = 'Recife';
    // a row more through the table menu (the table is selected)
    btn(EN['docs.slides.table']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent === EN['docs.slides.rowAdd']).click();
    expect(document.querySelectorAll('.dk-stage .dk-table tr').length).toBe(4);
    // a chart, with its data typed in the dialog
    btn(EN['docs.slides.chart']).click();
    const area = await until(() => document.querySelector('.dk-chart-data'));
    expect(area.value.split('\n')).toHaveLength(5);
    area.value = '\tVendas\nJan\t10\nFev\t20,5';
    [...document.querySelectorAll('.hd-dlg button')].find((b) => b.textContent === EN['docs.slides.chartSave']).click();
    // the chart gets an entrance animation, the slide a transition
    btn(EN['docs.slides.anim']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent.endsWith(EN['docs.slides.an.fade'])).click();
    btn(EN['docs.slides.transition']).click();
    [...document.querySelectorAll('.dc-mi')].find((b) => b.textContent.endsWith(EN['docs.slides.tr.push'])).click();
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    const s = lastSave().model.slides[0];
    const table = s.elements.find((e) => e.type === 'table');
    expect(table.rows).toHaveLength(4);
    expect(model.runsText(table.rows[1][0].runs)).toBe('Recife');
    const chart = s.elements.find((e) => e.type === 'chart');
    expect(chart.categories).toEqual(['Jan', 'Fev']);
    expect(chart.series[0]).toEqual({ name: 'Vendas', values: [10, 20.5] });
    expect(chart.anim.type).toBe('fade');
    expect(s.transition).toEqual({ type: 'push', dur: 500 });
    // presenting: the chart waits for a click, then appears
    btn(EN['docs.slides.present']).click();
    const view = document.querySelector('.dk-present');
    const node = () => view.querySelector(`[data-id="${chart.id}"]`);
    expect(node().style.visibility).toBe('hidden');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(node().style.visibility).toBe('');
    expect(node().classList.contains('dk-an-fade')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });
});
