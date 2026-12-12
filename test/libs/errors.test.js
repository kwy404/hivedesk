// Structured errors in the engine's error log (faultferry + stacktern) and the file:line hints of the coding
// agent's fix loop, with the libraries and with the fallbacks.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorRecord, errorFromRecord, errorLog, failurePlaces } from '../../src/libs/errors.js';
import { _setImporter, libsStatus } from '../../src/libs/index.js';

afterEach(() => _setImporter(null));

class HttpError extends Error {
  constructor(m, status, o) { super(m, o); this.name = 'HttpError'; this.status = status; }
}

describe('structured error records', () => {
  it('keeps the class, fields, cause and frames (faultferry and stacktern)', async () => {
    const err = new HttpError('checkout failed', 502, { cause: new TypeError('fetch failed') });
    const rec = await errorRecord(err, { where: 'test' });
    expect(rec.error).toMatchObject({ name: 'HttpError', message: 'checkout failed', props: { status: 502 }, cause: { name: 'TypeError', message: 'fetch failed' } });
    expect(rec.error.$error).toBeTruthy();
    expect(rec.frames[0].file).toMatch(/errors\.test\.js$/);
    expect(rec.frames[0].line).toBeGreaterThan(0);
    const back = await errorFromRecord(JSON.parse(JSON.stringify(rec)));
    expect(back).toBeInstanceOf(Error);
    expect(back.message).toBe('checkout failed');
    expect(back.cause).toBeInstanceOf(TypeError);
    const st = await libsStatus();
    for (const n of ['faultferry', 'stacktern']) expect(st.libs.find((l) => l.name === n).uses).toBeGreaterThan(0);
  });

  it('falls back to a plain copy when the libraries are missing', async () => {
    _setImporter(async () => { throw new Error('not installed'); });
    const rec = await errorRecord(Object.assign(new Error('boom'), { code: 'E_X' }), { where: 'x' });
    expect(rec.error).toMatchObject({ name: 'Error', message: 'boom', code: 'E_X' });
    expect(rec.frames[0].file).toMatch(/errors\.test\.js$/);
    expect((await errorRecord('a string')).error.message).toBe('a string');
  });

  it('the error log writes one JSON line per error and keeps the last ones', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-err-'));
    try {
      const lines = [];
      const log = errorLog({ home, line: (s) => lines.push(s) });
      await log.record('mcp tool', new RangeError('too far'), { toolId: 'a__b' });
      const cyclic = { a: 1 }; cyclic.self = cyclic;
      await log.record('other', Object.assign(new Error('with cycle'), { data: cyclic }));
      const file = fs.readFileSync(log.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(file).toHaveLength(2);
      expect(file[0]).toMatchObject({ where: 'mcp tool', error: { name: 'RangeError', message: 'too far' }, context: { toolId: 'a__b' } });
      expect(log.recent(1)[0].where).toBe('other');
      expect(lines[0]).toMatch(/^error in mcp tool: too far \(.*errors\.test\.js:\d+\)$/);
      expect(errorLog({ home })).toBe(log);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});

describe('where a failing check points', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-places-'));
  for (const f of ['src/math.js', 'src/app.ts', 'tool.py', 'test/math.test.js']) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), '\n'); }
  const out = [
    'FAIL test/math.test.js > adds',
    'AssertionError: expected 3 to be 4',
    `    at add (${path.join(root, 'src/math.js')}:12:9)`,
    `    at Object.<anonymous> (file://${path.join(root, 'test/math.test.js').split(path.sep).join('/')}:5:3)`,
    '    at node:internal/process/task_queues:95:5',
    `    at run (${path.join(root, 'node_modules/vitest/dist/x.js')}:1:1)`,
    'src/app.ts(7,3): error TS2322: Type string is not assignable to type number.',
    'src/app.ts:9:1  error  no-unused-vars',
    '  File "tool.py", line 4, in <module>',
    'see http://127.0.0.1:3000 and missing/file.js:3'
  ].join('\n');

  for (const mode of ['libraries', 'fallback']) {
    it(`finds stack frames, compiler, linter and Python lines inside the project (${mode})`, async () => {
      if (mode === 'fallback') _setImporter(async () => { throw new Error('not installed'); });
      const places = await failurePlaces(out, { root });
      expect(places.map((p) => `${p.file}:${p.line}`)).toEqual(['src/math.js:12', 'test/math.test.js:5', 'src/app.ts:9', 'src/app.ts:7', 'tool.py:4']);
      if (mode === 'libraries') expect(places[0]).toMatchObject({ fn: 'add', col: 9 });
    });
  }

  it('caps the list and works without a root', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `a${i}.js:${i + 1}:1 error`).join('\n');
    expect(await failurePlaces(many, { max: 3 })).toHaveLength(3);
    expect(await failurePlaces('')).toEqual([]);
  });
});

describe('MCP tool failures in the error log', () => {
  it('a protocol error of a server tool is recorded, the answer stays the tool error for the model', async () => {
    const { createMcpManager } = await import('../../src/mcp/manager.js');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-err-mcp-'));
    try {
      const fake = {
        on() {}, off() {}, status: () => ({ state: 'ready' }), logs: () => [], close: async () => {},
        listTools: async () => [{ name: 'lookup', description: 'Looks up a word.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }],
        callTool: async () => ({ content: [{ type: 'text', text: 'server exploded' }], isError: true, rpcError: Object.assign(new Error('server exploded'), { code: -32603 }) })
      };
      const m = createMcpManager({ home, platform: 'linux', clientFactory: () => fake });
      const s = m.add({ name: 'Words', command: 'words-server' });
      const r = await m.callTool(`${s.id}__lookup`);
      expect(r).toMatchObject({ ok: false, isError: true, text: 'server exploded' });
      expect(r.rpcError).toBeUndefined();
      const lines = fs.readFileSync(path.join(home, 'logs', 'errors.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(lines.at(-1)).toMatchObject({ where: 'tool lookup', error: { message: 'server exploded' }, context: { toolId: `${s.id}__lookup` } });
      await m.close();
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});
