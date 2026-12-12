// @vitest-environment happy-dom
// The document editor's line spacing, first line indent, font size of a selection, ABNT button and the header,
// footer and page numbers dialog, against the real documents plug-in. Nothing throws and no raw key shows.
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
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-doc-ui-'));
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

describe('document layout tools', () => {
  it('sets line spacing, indent, a font size, ABNT and page numbers, and saves them', async () => {
    m.open({ kind: 'doc' });
    const page = await until(() => document.querySelector('.dd-page'));
    page.replaceChildren(...['Primeiro parágrafo.', 'Segundo parágrafo.'].map((x) => { const p = document.createElement('p'); p.textContent = x; return p; }));
    page.dispatchEvent(new Event('input', { bubbles: true }));
    const caretIn = (el, all = false) => { const r = document.createRange(); r.selectNodeContents(el); if (!all) r.collapse(false); const s = document.getSelection(); s.removeAllRanges(); s.addRange(r); };
    const [p1, p2] = page.querySelectorAll('p');
    caretIn(p1);
    const line = [...document.querySelectorAll('select')].find((s) => s.getAttribute('aria-label') === EN['docs.doc.line']);
    line.value = '2';
    line.dispatchEvent(new Event('change'));
    btn(EN['docs.doc.indent']).click();
    caretIn(p2.firstChild, true);
    const size = [...document.querySelectorAll('select')].find((s) => s.getAttribute('aria-label') === EN['docs.doc.fontSize']);
    size.value = '16';
    size.dispatchEvent(new Event('change'));
    // header, footer and page numbers
    btn(EN['docs.doc.headerFooter']).click();
    const inputs = await until(() => document.querySelectorAll('.dd-hf-in').length === 2 && document.querySelectorAll('.dd-hf-in'));
    inputs[1].value = 'Escola Estadual';
    const nums = document.querySelector('.dd-hf select');
    nums.value = 'bottom-center';
    [...document.querySelectorAll('.hd-dlg button')].find((b) => b.textContent === EN['docs.doc.hfSave']).click();
    expect(document.querySelector('.dd-hf-bottom').textContent).toContain('Escola Estadual');
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    const d = lastSave().model;
    const [b1, b2] = d.blocks;
    expect(b1).toMatchObject({ line: 2, indent: 1.25 });
    expect(b2.runs.some((r) => r.size === 16)).toBe(true);
    expect(d.footer.map((r) => r.text).join('')).toBe('Escola Estadual');
    expect(d.page.numbers).toBe('bottom-center');
    // ABNT sets 1.5 lines, the indent and numbers top right
    [...document.querySelectorAll('.dc-btn')].find((b) => b.textContent === EN['docs.doc.abnt']).click();
    calls.length = 0;
    btn(EN['docs.save']).click();
    await until(() => lastSave());
    expect(lastSave().model.blocks[1]).toMatchObject({ line: 1.5, indent: 1.25, align: 'justify' });
    expect(lastSave().model.page.numbers).toBe('top-right');
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });
});
