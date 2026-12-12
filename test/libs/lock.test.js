// Two processes download the same model file at the same time: lockbadger makes the second wait, the file is
// downloaded once, verified, and never corrupted. Without lockbadger the in-process path still works.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { withFileLock } from '../../src/libs/lock.js';
import { _setImporter } from '../../src/libs/index.js';

const ROOT = path.resolve(__dirname, '..', '..');
const BYTES = 256 * 1024;
const DATA = crypto.randomBytes(BYTES);
const SHA = crypto.createHash('sha256').update(DATA).digest('hex');
let server;
let url;
let requests = 0;

beforeAll(async () => {
  // Slow on purpose (16 KB every 20 ms, about 0.3 s), so the two downloads overlap.
  server = http.createServer((req, res) => {
    requests++;
    res.writeHead(200, { 'content-length': BYTES, 'content-type': 'application/octet-stream' });
    let i = 0;
    const tick = () => { if (i >= BYTES) return res.end(); res.write(DATA.subarray(i, i + 16384)); i += 16384; setTimeout(tick, 20); };
    tick();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/tiny.gguf`;
});
afterAll(() => new Promise((r) => server.close(r)));
afterEach(() => _setImporter(null));

const CHILD = `
const [models, libs, home, url, sha, bytes] = process.argv.slice(2);
const { downloadModel } = await import(models);
const { libsStatus } = await import(libs);
let waited = false;
const file = await downloadModel({ name: 'tiny', file: 'tiny.gguf', url, sha256: sha, bytes: Number(bytes) }, { home, freeBytes: null, onLockWait: () => { waited = true; } });
const st = await libsStatus();
process.stdout.write(JSON.stringify({ file, waited, lockUses: st.libs.find((l) => l.name === 'lockbadger').uses }));
`;

function runChild(script, home) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [script, pathToFileURL(path.join(ROOT, 'src/brain/models.js')).href, pathToFileURL(path.join(ROOT, 'src/libs/index.js')).href, home, url, SHA, String(BYTES)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`child exit ${code}: ${err}`))));
  });
}

describe('cross-process download lock', () => {
  it('two processes downloading the same file: one waits, one download, a verified file', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-lock-'));
    const script = path.join(home, 'child.mjs');
    fs.writeFileSync(script, CHILD);
    try {
      requests = 0;
      const [a, b] = await Promise.all([runChild(script, home), runChild(script, home)]);
      expect(a.file).toBe(b.file);
      const got = fs.readFileSync(a.file);
      expect(crypto.createHash('sha256').update(got).digest('hex')).toBe(SHA);
      expect([a.waited, b.waited].filter(Boolean)).toHaveLength(1);
      expect(a.lockUses + b.lockUses).toBe(2);
      expect(requests).toBe(1);
      const left = fs.readdirSync(path.join(home, 'models'));
      expect(left).toEqual(['tiny.gguf']);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }, 60_000);

  it('a stop while waiting for the lock rejects with the stop reason', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-lock2-'));
    try {
      const target = path.join(dir, 'f.bin');
      let inner;
      const held = withFileLock(target, () => new Promise((r) => { inner = r; }));
      await new Promise((r) => setTimeout(r, 50));
      const ctrl = new AbortController();
      let waited = false;
      const second = withFileLock(target, async () => 'ran', { signal: ctrl.signal, onWait: () => { waited = true; } });
      await new Promise((r) => setTimeout(r, 50));
      ctrl.abort(new Error('stopped'));
      await expect(second).rejects.toThrow('stopped');
      expect(waited).toBe(true);
      inner('done');
      expect(await held).toBe('done');
      expect(fs.existsSync(`${target}.lock`)).toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('without lockbadger the work runs unlocked, as before', async () => {
    _setImporter(async () => { throw new Error('not installed'); });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-lock3-'));
    try {
      const r = await withFileLock(path.join(dir, 'x'), async (info) => info);
      expect(r).toEqual({ via: 'none', waited: false });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
