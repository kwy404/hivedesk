// files.make: the desktop chat's "save as" under an answer. The packaged app smoke test found that no engine
// part answered it ("unknown command: files.make"), so every PDF or DOCX from an answer failed.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFile, FORMATS } from '../../src/files/index.js';
import filesPlugin from '../../src/files/plugin.js';
import { checkPdf, checkDocx, zipEntries } from '../smoke/lib/validate.mjs';

const MD = '# Relatório\n\nAção e coração. Código SMOKE-4821.\n\n| Nome | Nota |\n|---|---|\n| Ana | 9,5 |\n| Bruno | 7 |\n\n- item um\n- item dois\n';
const dirs = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('makeFile', () => {
  it('makes a valid file in every format', async () => {
    for (const format of FORMATS) {
      const content = format === 'zip' ? [{ name: 'a.md', content: MD }, { name: 'b.pdf', content: MD }] : MD;
      const f = await makeFile({ format, name: `t.${format}`, content });
      expect(f.bytes, format).toBeInstanceOf(Uint8Array);
      expect(f.bytes.length, format).toBeGreaterThan(10);
      const buf = Buffer.from(f.bytes);
      if (format === 'pdf') expect(checkPdf(buf, ['SMOKE-4821']).ok).toBe(true);
      if (format === 'docx') expect(checkDocx(buf, ['SMOKE-4821', 'Relatório']).ok).toBe(true);
      if (['xlsx', 'pptx', 'zip'].includes(format)) expect(buf.subarray(0, 2).toString()).toBe('PK');
      if (format === 'xlsx') expect(zipEntries(buf).map((e) => e.name).join(' ')).toMatch(/xl\/workbook\.xml/);
      if (format === 'zip') expect(zipEntries(buf).map((e) => e.name).sort()).toEqual(['a.md', 'b.pdf']);
    }
  });

  it('refuses an unknown format and cleans a bad name', async () => {
    await expect(makeFile({ format: 'exe', content: 'x' })).rejects.toMatchObject({ code: 'bad_request' });
    expect((await makeFile({ format: 'txt', name: '../a/b.txt', content: 'x' })).name).not.toMatch(/[\\/]/);
  });
});

describe('files.make command', () => {
  it('answers with a link that serves the same bytes, also after a restart', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-files-'));
    dirs.push(home);
    const cmds = {};
    const routes = {};
    const server = { command: (n, fn) => { cmds[n] = fn; }, route: (m, p, fn) => { routes[`${m} ${p}`] = fn; } };
    filesPlugin({ server, config: { home } });
    const r = await cmds['files.make']({ format: 'pdf', name: 'Relatório.pdf', content: MD });
    expect(r).toMatchObject({ name: 'Relatório.pdf', mime: 'application/pdf', url: expect.stringMatching(/^\/api\/files\/file\?id=/) });
    // A second engine on the same folder (the app restarted) still serves it.
    const routes2 = {};
    filesPlugin({ server: { command: () => {}, route: (m, p, fn) => { routes2[`${m} ${p}`] = fn; } }, config: { home } });
    const res = { head: null, body: null, writeHead(s, h) { this.head = { s, h }; }, end(b) { this.body = b; } };
    routes2['GET /api/files/file'](null, res, new URL(`http://x${r.url}`));
    expect(res.head.s).toBe(200);
    expect(res.head.h['content-type']).toBe('application/pdf');
    expect(checkPdf(Buffer.from(res.body), ['SMOKE-4821']).ok).toBe(true);
    const miss = { head: null, writeHead(s) { this.head = s; }, end() {} };
    routes['GET /api/files/file'](null, miss, new URL('http://x/api/files/file?id=../../etc'));
    expect(miss.head).toBe(404);
  });
});
