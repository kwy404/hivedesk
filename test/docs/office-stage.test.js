// The "office" smoke stage (test/smoke/stages/office.mjs) run against the documents and files plug-ins with a
// stand-in client, so a broken stage shows here before it runs against the packaged app in CI.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import docsPlugin from '../../src/docs/index.js';
import filesPlugin from '../../src/files/plugin.js';
import stage from '../smoke/stages/office.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-office-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function fakeClient(home) {
  const commands = new Map();
  const routes = new Map();
  const server = { command: (n, fn) => commands.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
  filesPlugin({ server, config: { home } });
  docsPlugin({ server, config: { home } });
  return {
    // Like the real client: the data goes through JSON both ways.
    command: async (type, data) => {
      if (!commands.has(type)) throw new Error(`unknown command ${type}`);
      return JSON.parse(JSON.stringify(await commands.get(type)(JSON.parse(JSON.stringify(data ?? {})))));
    },
    getBytes: (p) => new Promise((resolve, reject) => {
      const url = new URL(p, 'http://x');
      const fn = routes.get(`GET ${url.pathname}`);
      if (!fn) return reject(new Error(`no route ${url.pathname}`));
      const res = { writeHead(s, h) { this.s = s; this.h = h; }, end(b) { if (this.s !== 200) reject(new Error(`HTTP ${this.s}`)); else resolve({ bytes: Buffer.from(b), type: this.h['content-type'] }); } };
      fn({}, res, url);
    })
  };
}

describe('office smoke stage', () => {
  it('passes against the plug-ins and writes the files it checked', async () => {
    const lines = [];
    const out = path.join(tmp, 'out');
    const r = await stage({ client: fakeClient(path.join(tmp, 'home')), page: null, log: (l) => lines.push(l), out, fail: (msg, detail) => Object.assign(new Error(msg), { detail }) });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    for (const k of ['doc', 'sheet', 'deck']) expect(r.detail[k].reimport).toBe('ok');
    expect(r.detail.deck.pdf.pages).toBe(2);
    const files = fs.readdirSync(path.join(out, 'office'));
    for (const ext of ['docx', 'xlsx', 'pptx', 'pdf']) expect(files.some((f) => f.endsWith(`.${ext}`)), ext).toBe(true);
    expect(lines.filter((l) => /opened again ok/.test(l))).toHaveLength(3);
  }, 60000);
});
