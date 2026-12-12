// @vitest-environment happy-dom
// The floating assistant (ui/live/widget.html, the small always on top window of live mode) booted by its real
// code against a real engine in its own process (test/ui/demo-engine.mjs): it mounts with no console.error and
// nothing thrown, and its card (320x400, the open size of desktop/widget.js) and its orb (84x84) never have an
// element wider than the window or text cut without an ellipsis, in Portuguese and German.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { ROOT, UI, copyUi, clipped, layoutWindow } from './desk-harness.js';
import { overflowing } from '../android/layout-model.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(25); }
  throw new Error(`timed out waiting for ${fn}`);
}
// The window commands (/api/desktop/widget) belong to the desktop shell (desktop/controller.js), which is not
// running here: the page treats the missing route as "no floating window" (shell() returns null).
const ENVIRONMENT = /CSS file loading is disabled|Iframe page loading is disabled|JavaScript file loading is disabled|POST \S+\/api\/desktop\/widget 405/;
const LONG_WORD = `Pneumoultramicroscopicossilicovulcanoconiotico_${'semEspacos'.repeat(12)}`;

let www = '';
let tmp = '';
let engine = null;
const errors = [];
const shots = new Map();

afterAll(async () => {
  if (engine) { engine.stdin.end(); await new Promise((r) => { engine.on('exit', r); setTimeout(r, 3000); }); engine.kill(); }
  if (www) fs.rmSync(www, { recursive: true, force: true });
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

beforeAll(async () => {
  www = copyUi();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-widget-'));
  engine = spawn(process.execPath, [path.join(ROOT, 'test', 'ui', 'demo-engine.mjs'), tmp], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=256' } });
  const lines = [];
  let buf = '';
  engine.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const { url } = await until(() => lines.find((l) => l.url), 30000);
  const u = new URL(url);
  window.happyDOM.setURL(`${u.origin}/live/widget.html${u.search}`);
  await fetch(location.href);
  window.happyDOM.setViewport({ width: 320, height: 400 });

  console.error = (...a) => { const text = a.map((x) => (x && x.stack) || String(x)).join(' ').slice(0, 700); if (!ENVIRONMENT.test(text)) errors.push(text); };
  window.addEventListener('error', (e) => errors.push(`uncaught: ${e.error?.stack || e.message}`));
  window.addEventListener('unhandledrejection', (e) => errors.push(`unhandled rejection: ${e.reason?.stack || e.reason}`));

  new Function(fs.readFileSync(path.join(UI, 'vendor', 'voodoo-1.0.0.full.min.js'), 'utf8')).call(window);
  const page = fs.readFileSync(path.join(UI, 'live', 'widget.html'), 'utf8');
  document.documentElement.className = 'lv-float';
  document.head.innerHTML = /<head>([\s\S]*)<\/head>/.exec(page)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(page)[1];
  const load = (rel) => import(pathToFileURL(path.join(www, rel)).href);
  await load('live/widget.js');
  await wait(300);
  shots.set('orb', document.documentElement.outerHTML);
  const orb = document.querySelector('.lv-fl-orb');
  orb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await wait(300);
  document.querySelector('.lv-fl-said')?.append(Object.assign(document.createElement('p'), { textContent: `${LONG_WORD} https://example.com/${'caminho/'.repeat(20)}` }));
  const i18n = await load('js/i18n.js');
  for (const code of ['pt-BR', 'de']) {
    await i18n.setLocale(code, { save: false });
    await wait(100);
    shots.set(`card ${code}`, document.documentElement.outerHTML);
  }
}, 120000);

describe('floating assistant (live widget)', () => {
  it('mounts and opens with no console.error and nothing thrown', () => {
    expect(document.querySelector('.lv-fl-card')).toBeTruthy();
    expect(document.querySelector('.lv-fl-card').hidden).toBe(false);
    expect(errors.join('\n\n')).toBe('');
  });
  for (const [name, size] of [['orb', { width: 84, height: 84 }], ['card pt-BR', { width: 320, height: 400 }], ['card de', { width: 320, height: 400 }]]) {
    it(`${name} at ${size.width}x${size.height}: nothing wider than the window, no text cut`, async () => {
      const win = layoutWindow(shots.get(name), size, 'html, body { overflow: visible !important; }');
      const over = overflowing(win.document, win, size.width).map((o) => `${o.path} needs ${o.width}px`);
      const cut = clipped(win.document, win).map((c) => `${c.path} "${c.text}"`);
      await win.happyDOM.close();
      expect([...over, ...cut].join('\n')).toBe('');
    });
  }
});
