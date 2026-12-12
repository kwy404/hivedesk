import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import hfPlugin from '../../src/brain/hf/index.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const json = (v, status = 200) => ({ ok: status < 300, status, json: async () => v });

function setup({ gated = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-hfp-'));
  const body = Buffer.alloc(4096, 7);
  const url = 'https://huggingface.co/acme/Tiny-GGUF/resolve/main/Tiny-Q4_K_M.gguf';
  const fetchImpl = async (u, init = {}) => {
    if (u.startsWith('https://huggingface.co/api/models?')) return json([{ id: 'acme/Tiny-GGUF', downloads: 10, likes: 1, tags: ['gguf', 'license:apache-2.0'] }]);
    if (u.endsWith('/tree/main?recursive=true')) return json([{ type: 'file', path: 'Tiny-Q4_K_M.gguf', size: body.length, lfs: { oid: sha(body), size: body.length } }]);
    if (u === 'https://huggingface.co/api/models/acme/Tiny-GGUF') return json({ id: 'acme/Tiny-GGUF', gated, tags: ['license:apache-2.0'] });
    if (u === url) {
      const r = /bytes=(\d+)-(\d+)?/.exec(init.headers?.range || '');
      const a = r ? Number(r[1]) : 0;
      const b = r && r[2] ? Number(r[2]) : body.length - 1;
      const slice = body.subarray(a, b + 1);
      const headers = new Map([['content-range', `bytes ${a}-${b}/${body.length}`], ['content-length', String(slice.length)]]);
      return { ok: true, status: r ? 206 : 200, headers, body: (async function* () { yield slice; })() };
    }
    return json({ error: 'not found' }, 404);
  };
  const commands = new Map();
  const live = [];
  const hw = { os: 'linux', ramBytes: 16e9, freeRamBytes: 12e9, cpuCores: 8, gpus: [] };
  const plugin = hfPlugin({ bus: { live: (t, d) => live.push({ t, d }) }, server: { command: (t, fn) => commands.set(t, fn) }, config: { home }, fetchImpl, hardware: async () => hw });
  const run = (t, d = {}, origin = { kind: 'user' }) => commands.get(t)(d, null, { origin });
  return { home, plugin, run, live };
}

describe('giant model downloads from the app', () => {
  it('searches, plans each variant on this machine and downloads with progress', async () => {
    const t = setup();
    const s = await t.run('models.hf.search', { query: 'tiny' });
    expect(s.results[0]).toMatchObject({ id: 'acme/Tiny-GGUF', license: 'apache-2.0' });
    const v = await t.run('models.hf.variants', { repo: 'acme/Tiny-GGUF' });
    expect(v.variants).toHaveLength(1);
    expect(v.variants[0].plan).toBeTruthy();
    expect(v.variants[0].files[0]).toEqual({ file: 'Tiny-Q4_K_M.gguf', bytes: 4096, verified: true });
    const { job } = await t.run('models.hf.download', { repo: 'acme/Tiny-GGUF', variant: v.variants[0].id });
    await t.plugin.downloads.wait(job.id);
    const done = (await t.run('models.hf.jobs')).jobs[0];
    expect(done.state).toBe('done');
    expect(fs.existsSync(done.path)).toBe(true);
    expect(t.live.some((l) => l.t === 'models.hf.job')).toBe(true);
    t.plugin.close();
  });

  it('asks for a token before a gated model, keeps it local and refuses peers', async () => {
    const t = setup({ gated: true });
    await t.run('models.hf.variants', { repo: 'acme/Tiny-GGUF' });
    await expect(t.run('models.hf.download', { repo: 'acme/Tiny-GGUF', variant: 'Tiny-Q4_K_M' })).rejects.toMatchObject({ code: 'denied' });
    await expect(t.run('models.hf.token', { token: 'nope' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(await t.run('models.hf.token', { token: 'hf_abcdefghijklmnopqrstuvwxyz' })).toEqual({ hasToken: true });
    expect(JSON.parse(fs.readFileSync(path.join(t.home, 'hf-token.json'), 'utf8')).token).toMatch(/^hf_/);
    await expect(t.run('models.hf.jobs', {}, { kind: 'peer' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await t.run('models.hf.token', { token: '' })).toEqual({ hasToken: false });
    t.plugin.close();
  });
});
