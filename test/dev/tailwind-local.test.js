import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createTailwindCache, usesTailwindPlay, pointAtLocalTailwind, LOCAL_TAILWIND_PATH, TAILWIND_PLAY } from '../../src/tools/tailwind-local.js';
import { createPreviewServer } from '../../src/tools/preview.js';

const SCRIPT = 'window.__tw = true;\n';
const PIN = { version: 't', url: 'https://cdn.example/tw.js', sha256: crypto.createHash('sha256').update(SCRIPT).digest('hex'), size: Buffer.byteLength(SCRIPT), file: 'tw-test.js' };
const PAGE = '<!doctype html><html><head><script src="https://cdn.tailwindcss.com?plugins=forms"></script><script>tailwind.config = {}</script></head><body class="bg-slate-900"></body></html>';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hd-tw-'));
const fakeFetch = (body, status = 200) => {
  const calls = [];
  const fn = async (url) => { calls.push(url); return { ok: status === 200, status, arrayBuffer: async () => new TextEncoder().encode(body).buffer }; };
  fn.calls = calls;
  return fn;
};
function get(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: b }));
    }).on('error', reject);
  });
}

let servers = [];
afterEach(async () => { for (const s of servers) await s.close(); servers = []; });

describe('the Tailwind Play script on this machine', () => {
  it('is pinned to one version with its SHA-256', () => {
    expect(TAILWIND_PLAY.url).toMatch(/^https:\/\/cdn\.tailwindcss\.com\/3\.\d+\.\d+$/);
    expect(TAILWIND_PLAY.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('finds the Play script in a page and points it at the local copy', () => {
    expect(usesTailwindPlay(PAGE)).toBe(true);
    expect(usesTailwindPlay('<script src="/tailwind.js"></script>')).toBe(false);
    const out = pointAtLocalTailwind(PAGE);
    expect(out).toContain(`<script src="${LOCAL_TAILWIND_PATH}"></script>`);
    expect(out).toContain('tailwind.config = {}');
    expect(out).not.toContain('cdn.tailwindcss.com');
    expect(pointAtLocalTailwind("<script defer src='//cdn.tailwindcss.com/3.4.17'></script>")).toBe(`<script defer src='${LOCAL_TAILWIND_PATH}'></script>`);
  });

  it('downloads once, keeps only a copy that matches its SHA-256, and waits after a failure', async () => {
    const bad = createTailwindCache({ dir: tmp(), pin: PIN, fetch: fakeFetch('changed') });
    expect(await bad.ensure()).toBe(null);
    expect(bad.ready()).toBe(null);
    const offline = createTailwindCache({ dir: tmp(), pin: PIN, fetch: async () => { throw new Error('offline'); } });
    expect(await offline.ensure()).toBe(null);
    const f = fakeFetch(SCRIPT);
    const good = createTailwindCache({ dir: tmp(), pin: PIN, fetch: f });
    const [a, b] = await Promise.all([good.ensure(), good.ensure()]);
    expect(a).toBe(b);
    expect(fs.readFileSync(a, 'utf8')).toBe(SCRIPT);
    await good.ensure();
    expect(f.calls).toHaveLength(1);
  });
});

describe('the preview with a Tailwind page', () => {
  it('serves the page as written while the copy downloads, then with the local copy, offline', async () => {
    const ws = tmp();
    fs.writeFileSync(path.join(ws, 'index.html'), PAGE);
    const f = fakeFetch(SCRIPT);
    const tailwind = createTailwindCache({ dir: tmp(), pin: PIN, fetch: f });
    const srv = createPreviewServer({ workspace: () => ws, tailwind });
    servers.push(srv);
    const port = await srv.listen(0);
    const first = await get(port, '/');
    expect(first.body).toContain('cdn.tailwindcss.com');
    await tailwind.ensure();
    expect(f.calls).toHaveLength(1);
    const second = await get(port, '/');
    expect(second.body).toContain(LOCAL_TAILWIND_PATH);
    const script = await get(port, LOCAL_TAILWIND_PATH);
    expect(script.status).toBe(200);
    expect(script.type).toMatch(/^text\/javascript/);
    expect(script.body).toBe(SCRIPT);
    expect(fs.readFileSync(path.join(ws, 'index.html'), 'utf8')).toBe(PAGE);
  });

  it('leaves pages without the Play script alone and never downloads for them', async () => {
    const ws = tmp();
    fs.writeFileSync(path.join(ws, 'index.html'), '<link rel="stylesheet" href="style.css"><h1>Hi</h1>');
    const f = fakeFetch(SCRIPT);
    const srv = createPreviewServer({ workspace: () => ws, tailwind: createTailwindCache({ dir: tmp(), pin: PIN, fetch: f }) });
    servers.push(srv);
    const port = await srv.listen(0);
    expect((await get(port, '/')).body).toContain('style.css');
    expect((await get(port, LOCAL_TAILWIND_PATH)).status).toBe(404);
    expect(f.calls).toHaveLength(0);
  });
});
