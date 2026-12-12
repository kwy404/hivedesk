// @vitest-environment happy-dom
// Dev mode, chat first (ui/devchat/index.js) with a stub engine: it opens on the question, a request starts a
// build and splits the screen with the result pane, the pane follows the kind of project, the Advanced menu
// holds the old tools, the layout stacks under 1000 px, a pasted git link is taken by the chat route, and a
// folder dropped from a file manager gives its path.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8'));
const calls = [];
const live = new Set();
const DATA = {
  'job.create': { jobId: 'job_1' },
  'folder.recent': { recent: [{ root: '/home/ana/bakery', at: 1 }], pinned: [] },
  'folder.pending': { open: [] },
  'wow.share': { local: 'http://127.0.0.1:5000/s/k/', lan: [], qr: { text: 'x', svg: '<svg/>' }, stats: { viewers: 0 } },
  'devchat.scan': { kind: 'api', root: '/home/ana/api', endpoints: [{ method: 'GET', path: '/items' }] },
  'code.open': { root: '/home/ana/api', name: 'api' },
  'code.tree': { name: 'api', dir: true, children: [{ name: 'server.js' }] },
  'folder.open': { root: '/home/ana/api' },
  'git.clone': { root: '/home/ana/HiveDesk Projects/hello', project: { stack: 'Node.js', folders: ['src'], install: 'npm install', run: 'npm start' } }
};

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => { calls.push({ type, data }); return structuredClone(DATA[type] ?? {}); },
    on: (kind, fn) => { if (kind === 'live') live.add(fn); return () => live.delete(fn); },
    isOpen: () => true
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const tick = () => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };
let app;
let mod;
let route = null;

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m) return new Response(fs.readFileSync(path.join(ROOT, 'i18n', `${m[1]}.json`), 'utf8'), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'dev';
  app = document.createElement('div');
  app.className = 'app';
  app.dataset.mode = 'dev';
  app.innerHTML = '<header class="topbar"></header><main class="desk"></main><footer class="hdock"></footer>';
  document.body.append(app);
  window.hivedeskChat = { mode: () => 'dev', setMode: () => {}, onMode: () => {}, addFeatures: (m) => { route = m.route; } };
  const wm = await import('../../ui/js/wm.js');
  wm.init(app.querySelector('.desk'));
  (await import('../../ui/js/menu.js')).init();
  mod = await import('../../ui/devchat/index.js');
  mod.install({ app });
  await ticks();
});

describe('Dev mode, chat first', () => {
  it('opens on the question, with Open folder and the recent projects', () => {
    const layer = app.querySelector('.dc-layer');
    expect(layer).not.toBeNull();
    expect(layer.querySelector('.dc-start').hidden).toBe(false);
    expect(layer.querySelector('.dc-h1').textContent).toBe(EN['devchat.ask']);
    expect(layer.querySelector('.dc-ask-in')).not.toBeNull();
    expect(layer.querySelector('.dc-open').textContent).toContain(EN['devchat.openFolder']);
    expect(layer.querySelector('.dc-rec-n').textContent).toBe('bakery');
    expect(layer.querySelector('.dc-split').hidden).toBe(true);
    expect(calls.map((c) => c.type)).toEqual(expect.arrayContaining(['folder.recent', 'folder.pending']));
  });

  it('a request starts a build and splits the screen; the pane fits the kind', async () => {
    const input = app.querySelector('.dc-ask-in');
    input.value = 'a site for my bakery with a menu page';
    app.querySelector('.dc-ask').dispatchEvent(new Event('submit', { cancelable: true }));
    await ticks(10);
    const job = calls.find((c) => c.type === 'job.create');
    expect(job.data.request).toContain('bakery');
    expect(app.querySelector('.dc-split').hidden).toBe(false);
    expect(app.querySelector('.dc-start').hidden).toBe(true);
    const st = window.hivedeskDevChat.state();
    expect(st.kind).toBe('web');
    const tabs = [...app.querySelectorAll('.dc-tab')].map((b) => b.textContent);
    expect(tabs).toEqual([EN['devchat.tab.preview'], EN['devchat.tab.code'], EN['devchat.tab.files']]);
    expect(app.querySelector('.dc-tab[aria-selected=true]').textContent).toBe(EN['devchat.tab.preview']);
    expect(app.querySelector('.dc-user .dc-text').textContent).toContain('bakery');
    expect(app.querySelector('.dc-working')).not.toBeNull();
  });

  it('the crew steps come into the chat in plain words, and the end says done', async () => {
    for (const fn of live) fn({ type: 'canvas.step', data: { step: { kind: 'write', op: 'create', path: 'site/index.html', jobId: 'job_1' }, agent: { name: 'Dev' } } });
    const stepsNow = () => [...app.querySelectorAll('.dc-step .dc-text')].map((n) => n.textContent);
    for (let i = 0; i < 100 && !stepsNow().some((s) => s.includes('index.html')); i++) await new Promise((r) => setTimeout(r, 20));
    const steps = stepsNow();
    expect(steps.some((s) => s.includes('index.html') && s.startsWith('Dev: ')), steps.join(' | ')).toBe(true);
    for (const fn of live) fn({ type: 'canvas.step', data: { step: { kind: 'end', status: 'done', jobId: 'job_1' } } });
    for (let i = 0; i < 100 && app.querySelector('.dc-working'); i++) await new Promise((r) => setTimeout(r, 20));
    expect(app.querySelector('.dc-working')).toBeNull();
    expect(app.textContent).toContain(EN['devchat.done']);
  });

  it('the Advanced menu holds the old tools and opens the desk', async () => {
    app.querySelector('.dc-adv').click();
    await ticks(3);
    const labels = [...document.querySelectorAll('.cmenu [role=menuitem]')].map((n) => n.textContent.trim()).filter(Boolean);
    for (const k of ['crew', 'terminal', 'git', 'diffs', 'checkpoints', 'autogit', 'prs', 'city', 'lend']) expect(labels.join('|')).toContain(EN[`devchat.adv.${k}`]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    window.hivedeskDevChat.setDesk(true);
    expect(app.hasAttribute('data-dev-desk')).toBe(true);
    expect(app.querySelector('.dc-back').hidden).toBe(false);
    window.hivedeskDevChat.setDesk(false);
    expect(app.hasAttribute('data-dev-desk')).toBe(false);
  });

  it('a folder adapts the pane to its kind (an API gets its addresses and logs)', async () => {
    await window.hivedeskDevChat.openFolder('/home/ana/api');
    await ticks(10);
    const st = window.hivedeskDevChat.state();
    expect(st.root).toBe('/home/ana/api');
    expect(st.kind).toBe('api');
    const tabs = [...app.querySelectorAll('.dc-tab')].map((b) => b.textContent);
    expect(tabs).toEqual([EN['devchat.tab.endpoints'], EN['devchat.tab.logs'], EN['devchat.tab.files']]);
    expect(app.querySelector('.dc-title').textContent).toBe('api');
  });

  it('stacks the chat and the result under 1000 px, side by side above', async () => {
    const layer = app.querySelector('.dc-layer');
    layer.getBoundingClientRect = () => ({ width: 768, height: 700, top: 0, left: 0, right: 768, bottom: 700 });
    window.dispatchEvent(new Event('resize'));
    expect(window.hivedeskDevChat.state().layout).toBe('stack');
    expect(app.querySelector('.dc-switch').children.length).toBe(2);
    layer.getBoundingClientRect = () => ({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800 });
    window.dispatchEvent(new Event('resize'));
    expect(window.hivedeskDevChat.state().layout).toBe('side');
  });

  it('a git link pasted in any chat is cloned and opened, other messages pass', async () => {
    expect(typeof route).toBe('function');
    expect(route({ text: 'how do I bake bread?' })).toBe(false);
    expect(route({ text: 'https://github.com/ana/hello' })).toBe(true);
    await ticks(12);
    const c = calls.find((x) => x.type === 'git.clone');
    expect(c.data.url).toBe('https://github.com/ana/hello');
    expect(app.textContent).toContain('Node.js');
  });

  it('a folder dropped from a file manager gives its path', () => {
    expect(mod.dropPath({ getData: () => 'file:///home/ana/My%20Site\n' })).toBe('/home/ana/My Site');
    expect(mod.dropPath({ getData: () => 'file:///C:/Users/ana/site' })).toBe('C:\\Users\\ana\\site');
    expect(mod.dropPath({ getData: () => '', files: [{ path: '/tmp/x' }] })).toBe('/tmp/x');
    expect(mod.dropPath({ getData: () => '', files: [] })).toBeNull();
  });
});
