// The documents plug-in with a stand-in server: new from a template, save, list, open, remove, export to a file
// under <home>/files (and the files route serves it), import by base64 and by the id of a chat file, and the
// browser copies of the shared editor code.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import docsPlugin from '../../src/docs/index.js';
import filesPlugin from '../../src/files/plugin.js';
import { structureOf } from '../../src/docs/model.js';

let home;
const commands = new Map();
const routes = new Map();
const server = { command: (n, fn) => commands.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
const run = async (n, d) => commands.get(n)(d);

/** Calls a GET route and gives { status, headers, body }. */
function get(p) {
  const url = new URL(p, 'http://x');
  return new Promise((resolve) => {
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(b) { resolve({ status: this.status, headers: this.headers, body: Buffer.from(b || '') }); } };
    routes.get(`GET ${url.pathname}`)({}, res, url);
  });
}

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-docs-'));
  filesPlugin({ server, config: { home } });
  docsPlugin({ server, config: { home } });
});
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

describe('docs plug-in', () => {
  it('registers its commands', () => {
    for (const n of ['docs.import', 'docs.export', 'docs.new', 'docs.templates', 'docs.save', 'docs.list', 'docs.open', 'docs.remove']) expect(commands.has(n), n).toBe(true);
  });

  it('makes, saves, lists, opens and removes a document', async () => {
    const { model } = await run('docs.new', { kind: 'slides', title: 'Aula' });
    expect(model.kind).toBe('deck');
    const saved = await run('docs.save', { model });
    expect(saved.id).toMatch(/^d/);
    const again = await run('docs.save', { id: saved.id, model: { ...model, title: 'Aula 2' } });
    expect(again.id).toBe(saved.id);
    const { documents } = await run('docs.list', {});
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ id: saved.id, title: 'Aula 2', kind: 'deck' });
    const opened = await run('docs.open', { id: saved.id });
    expect(opened.model.title).toBe('Aula 2');
    expect((await run('docs.remove', { id: saved.id })).removed).toBe(true);
    expect((await run('docs.list', {})).documents).toHaveLength(0);
    await expect(run('docs.open', { id: '../../etc/passwd' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('exports to a file the files route serves, and imports it back by id and by bytes', async () => {
    const { model } = await run('docs.new', { template: 'sheet-budget' });
    const f = await run('docs.export', { model, format: 'xlsx' });
    expect(f.url).toMatch(/^\/api\/files\/file\?id=/);
    expect(f.name).toBe('Budget.xlsx');
    const got = await get(f.url);
    expect(got.status).toBe(200);
    expect(got.body.subarray(0, 2).toString()).toBe('PK');
    const byId = await run('docs.import', { fileId: f.id });
    expect(byId.kind).toBe('sheet');
    expect(structureOf(byId.model)).toEqual(structureOf(model));
    const byUrl = await run('docs.import', { url: f.url });
    expect(byUrl.name).toBe('Budget.xlsx');
    const byBytes = await run('docs.import', { name: 'b.xlsx', bytes: got.body.toString('base64') });
    expect(structureOf(byBytes.model)).toEqual(structureOf(model));
    await expect(run('docs.import', { name: 'x.exe', bytes: 'AAAA' })).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('lists templates, themes and formats', async () => {
    const r = await run('docs.templates', {});
    expect(r.templates.some((t) => t.id === 'abnt')).toBe(true);
    expect(r.themes.length).toBeGreaterThan(4);
    expect(r.formats.doc).toContain('docx');
  });

  it('serves the shared editor code to the browser', async () => {
    for (const p of ['/api/docs/lib/formula.js', '/api/docs/lib/model.js', '/api/docs/lib/themes.js', '/api/docs/lib/markup.js', '/api/docs/files/markdown.js']) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
      expect(r.headers['content-type']).toMatch(/javascript/);
    }
    expect(routes.has('GET /api/docs/lib/index.js')).toBe(false);
  });
});
