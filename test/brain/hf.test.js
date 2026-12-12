import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { searchGguf, variantsFromTree, repoVariants, validRepo, validPath, splitName, fileUrl } from '../../src/brain/hf/search.js';
import { downloadChunked, createDownloads, checkVariant, repoDir, haveBytes } from '../../src/brain/hf/download.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hd-hf-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const json = (v, status = 200) => ({ ok: status < 300, status, json: async () => v });

/** A fake server for files: honours Range, can fail some requests, counts them. */
function fakeHost(files, { failEvery = 0, ignoreRange = false, delayMs = 0 } = {}) {
  let n = 0;
  const seen = [];
  const f = async (url, init = {}) => {
    n++;
    const body = files[url];
    if (!body) return { ok: false, status: 404, body: null, headers: new Map() };
    if (failEvery && n % failEvery === 0) return { ok: false, status: 503, body: { cancel: async () => {} }, headers: new Map() };
    const r = /bytes=(\d+)-(\d+)?/.exec(init.headers?.range || '');
    seen.push(init.headers?.range || 'all');
    if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (!r || ignoreRange) return { ok: true, status: 200, headers: new Map(), body: (async function* () { yield body; })() };
    const a = Number(r[1]);
    const b = r[2] ? Number(r[2]) : body.length - 1;
    const slice = body.subarray(a, b + 1);
    const headers = new Map([['content-range', `bytes ${a}-${b}/${body.length}`]]);
    headers.get = headers.get.bind(headers);
    return {
      ok: true, status: 206, headers,
      body: (async function* () {
        for (let i = 0; i < slice.length; i += 7) {
          if (delayMs) await new Promise((res) => setTimeout(res, delayMs));
          if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
          yield slice.subarray(i, i + 7);
        }
      })()
    };
  };
  return { f, seen, count: () => n };
}

describe('Hugging Face search', () => {
  it('validates repository names and paths', () => {
    expect(validRepo('unsloth/Qwen3-30B-A3B-GGUF')).toBe(true);
    expect(validRepo('../etc')).toBe(false);
    expect(validRepo('a/../b')).toBe(false);
    expect(validPath('Q4_K_M/x-00001-of-00002.gguf')).toBe(true);
    expect(validPath('../x.gguf')).toBe(false);
    expect(validPath('/x.gguf')).toBe(false);
    expect(fileUrl('o/r', 'Q4 K/a.gguf')).toBe('https://huggingface.co/o/r/resolve/main/Q4%20K/a.gguf');
    expect(splitName('d/M-Q4_K_M-00002-of-00003.gguf')).toEqual({ base: 'd/M-Q4_K_M', part: 2, of: 3 });
  });

  it('searches GGUF repositories with the token when given', async () => {
    let seen;
    const fetchImpl = async (url, init) => { seen = { url, init }; return json([{ id: 'unsloth/Qwen3-30B-A3B-GGUF', downloads: 9, tags: ['gguf', 'license:apache-2.0', 'imatrix'], gated: false }, { id: 'bad id' }]); };
    const r = await searchGguf('qwen 30b', { fetchImpl, token: 'hf_x', limit: 5 });
    expect(seen.url).toContain('filter=gguf');
    expect(seen.url).toContain('search=qwen%2030b');
    expect(seen.init.headers.authorization).toBe('Bearer hf_x');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 'unsloth/Qwen3-30B-A3B-GGUF', license: 'apache-2.0', params: 30, activeParams: 3, imatrix: true });
  });

  it('explains a gated repository and a missing one', async () => {
    await expect(searchGguf('x', { fetchImpl: async () => json({}, 401) })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(repoVariants('o/r', { fetchImpl: async () => json({}, 404) })).rejects.toMatchObject({ code: 'not_found' });
    await expect(repoVariants('nope', { fetchImpl: async () => json([]) })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('groups multi-part files, keeps projectors apart and flags missing parts', () => {
    const lfs = (n, s) => ({ type: 'file', path: n, size: 100, lfs: { oid: s.repeat(64).slice(0, 64), size: s === 'a' ? 5e10 : 1e9 } });
    const tree = [
      { type: 'directory', path: 'Q4_K_M' },
      lfs('Q4_K_M/M-Q4_K_M-00001-of-00002.gguf', 'a'),
      lfs('Q4_K_M/M-Q4_K_M-00002-of-00002.gguf', 'a'),
      lfs('M-UD-IQ2_M.gguf', 'b'),
      lfs('Q8_0/M-Q8_0-00001-of-00003.gguf', 'c'),
      lfs('mmproj-F16.gguf', 'd'),
      { type: 'file', path: 'README.md', size: 10 },
      lfs('../evil.gguf', 'e')
    ];
    const r = variantsFromTree('o/M-GGUF', tree);
    expect(r.projectors.map((p) => p.file)).toEqual(['mmproj-F16.gguf']);
    const byQuant = Object.fromEntries(r.variants.map((v) => [v.quant, v]));
    expect(byQuant.Q4_K_M).toMatchObject({ parts: 2, bytes: 1e11, complete: true, verified: true });
    expect(byQuant.Q4_K_M.files[0].url).toBe('https://huggingface.co/o/M-GGUF/resolve/main/Q4_K_M/M-Q4_K_M-00001-of-00002.gguf');
    expect(byQuant.IQ2_M).toMatchObject({ parts: 1, dynamic: true });
    expect(byQuant.Q8_0.complete).toBe(false);
    expect(r.variants.some((v) => v.name.includes('evil'))).toBe(false);
  });
});

describe('chunked downloads', () => {
  const body = crypto.randomBytes(1000);
  const url = 'https://huggingface.co/o/r/resolve/main/m.gguf';
  const p = { file: 'm.gguf', bytes: body.length, sha256: sha(body), url };

  it('downloads in parallel ranges and verifies the SHA-256', async () => {
    const dir = tmp();
    const host = fakeHost({ [url]: body });
    let bytes = 0;
    const out = await downloadChunked(p, path.join(dir, 'm.gguf'), { fetchImpl: host.f, chunk: 128, segments: 3, onBytes: (n) => { bytes += n; } });
    expect(fs.readFileSync(out).equals(body)).toBe(true);
    expect(bytes).toBe(1000);
    expect(host.seen.every((r) => r.startsWith('bytes='))).toBe(true);
    expect(host.count()).toBe(8);
    expect(fs.existsSync(`${out}.part.json`)).toBe(false);
  });

  it('retries a 503 and still finishes', async () => {
    const dir = tmp();
    const host = fakeHost({ [url]: body }, { failEvery: 3 });
    const out = await downloadChunked(p, path.join(dir, 'm.gguf'), { fetchImpl: host.f, chunk: 256, segments: 2, retryDelayMs: 1 });
    expect(sha(fs.readFileSync(out))).toBe(p.sha256);
  });

  it('refuses a server without ranges and deletes a corrupt file', async () => {
    const dir = tmp();
    await expect(downloadChunked(p, path.join(dir, 'm.gguf'), { fetchImpl: fakeHost({ [url]: body }, { ignoreRange: true }).f, chunk: 256 })).rejects.toMatchObject({ code: 'http' });
    const bad = { ...p, sha256: 'f'.repeat(64) };
    await expect(downloadChunked(bad, path.join(dir, 'n.gguf'), { fetchImpl: fakeHost({ [url]: body }).f, chunk: 256 })).rejects.toMatchObject({ code: 'checksum' });
    expect(fs.existsSync(path.join(dir, 'n.gguf.part'))).toBe(false);
  });

  it('pauses, keeps finished chunks and resumes only the rest', async () => {
    const dir = tmp();
    const final = path.join(dir, 'm.gguf');
    const host = fakeHost({ [url]: body }, { delayMs: 1 });
    const ctrl = new AbortController();
    let got = 0;
    const run = downloadChunked(p, final, { fetchImpl: host.f, chunk: 100, segments: 2, signal: ctrl.signal, onBytes: (n) => { got += n; if (got >= 400 && !ctrl.signal.aborted) ctrl.abort(); } });
    await expect(run).rejects.toMatchObject({ code: 'aborted' });
    const kept = haveBytes(final, p, 100);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(1000);
    const host2 = fakeHost({ [url]: body });
    await downloadChunked(p, final, { fetchImpl: host2.f, chunk: 100, segments: 2 });
    expect(fs.readFileSync(final).equals(body)).toBe(true);
    expect(host2.count()).toBe(10 - kept / 100);
  });
});

describe('download queue', () => {
  const a = crypto.randomBytes(700);
  const b = crypto.randomBytes(500);
  const ua = 'https://huggingface.co/o/r/resolve/main/Q/M-Q4_K_M-00001-of-00002.gguf';
  const ub = 'https://huggingface.co/o/r/resolve/main/Q/M-Q4_K_M-00002-of-00002.gguf';
  const variant = {
    id: 'Q/M-Q4_K_M', name: 'M-Q4_K_M', quant: 'Q4_K_M', complete: true,
    files: [{ file: 'M-Q4_K_M-00001-of-00002.gguf', bytes: 700, sha256: sha(a), url: ua }, { file: 'M-Q4_K_M-00002-of-00002.gguf', bytes: 500, sha256: sha(b), url: ub }]
  };

  it('downloads every part of a multi-part model with progress and a final path', async () => {
    const dir = tmp();
    const events = [];
    const q = createDownloads({ modelsDir: dir, fetchImpl: fakeHost({ [ua]: a, [ub]: b }).f, chunk: 128, freeBytes: () => 1e12, onEvent: (e) => events.push(e) });
    const j = q.add('o/r', variant);
    expect(j.total).toBe(1200);
    await q.wait(j.id);
    const done = q.get(j.id);
    expect(done.state).toBe('done');
    expect(done.received).toBe(1200);
    expect(done.path).toBe(path.join(repoDir(dir, 'o/r'), 'M-Q4_K_M-00001-of-00002.gguf'));
    expect(fs.readFileSync(path.join(repoDir(dir, 'o/r'), 'M-Q4_K_M-00002-of-00002.gguf')).equals(b)).toBe(true);
    expect(events.some((e) => e.state === 'verifying')).toBe(true);
  });

  it('checks the disk before it starts', async () => {
    const q = createDownloads({ modelsDir: tmp(), fetchImpl: fakeHost({}).f, freeBytes: () => 1000 });
    const j = q.add('o/r', variant);
    await q.wait(j.id);
    expect(q.get(j.id)).toMatchObject({ state: 'error', error: { code: 'no_disk' } });
  });

  it('pauses, resumes and cancels', async () => {
    const dir = tmp();
    const q = createDownloads({ modelsDir: dir, fetchImpl: fakeHost({ [ua]: a, [ub]: b }, { delayMs: 2 }).f, chunk: 100, segments: 1, freeBytes: () => 1e12 });
    const j = q.add('o/r', variant);
    await new Promise((r) => setTimeout(r, 60));
    q.pause(j.id);
    await q.wait(j.id);
    expect(q.get(j.id).state).toBe('paused');
    q.resume(j.id);
    await q.wait(j.id);
    expect(q.get(j.id).state).toBe('done');
    const q2 = createDownloads({ modelsDir: tmp(), fetchImpl: fakeHost({ [ua]: a, [ub]: b }, { delayMs: 2 }).f, chunk: 100, segments: 1, freeBytes: () => 1e12 });
    const k = q2.add('o/r', variant);
    await new Promise((r) => setTimeout(r, 30));
    q2.cancel(k.id);
    await q2.wait(k.id);
    expect(q2.get(k.id)).toBe(null);
  });

  it('refuses files without a checksum or from another host', () => {
    expect(() => checkVariant({ ...variant, files: [{ ...variant.files[0], sha256: null }] })).toThrow(/SHA-256/);
    expect(() => checkVariant({ ...variant, files: [{ ...variant.files[0], url: 'https://evil.example/m.gguf' }] })).toThrow(/huggingface/);
    expect(() => checkVariant({ ...variant, complete: false })).toThrow(/missing parts/);
  });
});
