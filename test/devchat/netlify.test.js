import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deployNetlify, folderEntries, saveToken, readToken } from '../../src/devchat/netlify.js';

function fakeApi() {
  const calls = [];
  let deployPolls = 0;
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init) => {
    calls.push({ url: String(url).replace('https://api.netlify.com/api/v1', ''), method: init.method, type: init.headers['content-type'], auth: init.headers.authorization, size: init.body?.length });
    const u = calls[calls.length - 1].url;
    if (init.headers.authorization !== 'Bearer tok_123456789012345678901') return json({}, 401);
    if (u === '/sites' && init.method === 'POST') return json({ id: 'site1', name: 'calm-fox', ssl_url: 'https://calm-fox.netlify.app' });
    if (u === '/sites/site1' && init.method === 'GET') return json({ id: 'site1' });
    if (u === '/sites/site1/deploys') return json({ id: 'dep1', state: 'uploading' });
    if (u === '/deploys/dep1') return json({ id: 'dep1', state: ++deployPolls > 1 ? 'ready' : 'processing', ssl_url: 'https://calm-fox.netlify.app' });
    return json({}, 404);
  };
  return { fetch, calls };
}

describe('publish to Netlify', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-netlify-'));
  const site = path.join(dir, 'site');
  fs.mkdirSync(path.join(site, 'img'), { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), '<h1>oi</h1>');
  fs.writeFileSync(path.join(site, 'img', 'a.svg'), '<svg/>');

  it('zips the folder, makes the site once, waits until it is live and reuses the site next time', async () => {
    expect(folderEntries(site).map((e) => e.name).sort()).toEqual(['img/a.svg', 'index.html']);
    const api = fakeApi();
    const o = { dir: site, root: path.join(dir, 'project'), home: dir, token: 'tok_123456789012345678901', fetch: api.fetch, wait: async () => {} };
    const r = await deployNetlify(o);
    expect(r).toMatchObject({ url: 'https://calm-fox.netlify.app', siteId: 'site1', created: true, ready: true });
    const up = api.calls.find((c) => c.url === '/sites/site1/deploys');
    expect(up.type).toBe('application/zip');
    expect(up.size).toBeGreaterThan(100);
    // the token is never written anywhere in HiveDesk's files
    expect(fs.readFileSync(path.join(dir, 'publish', 'netlify.json'), 'utf8')).not.toContain('tok_');
    const again = await deployNetlify({ ...o, fetch: fakeApi().fetch });
    expect(again.created).toBe(false);
  });

  it('says plainly when the token is refused and checks the token shape', async () => {
    await expect(deployNetlify({ dir: site, root: path.join(dir, 'p2'), home: dir, token: 'bad_token_xxxxxxxxxxxxxxxx', fetch: fakeApi().fetch, wait: async () => {} })).rejects.toMatchObject({ code: 'auth' });
    expect(() => saveToken('no')).toThrow(/Netlify token/);
    expect(readToken({ git: path.join(dir, 'no-such-git') })).toBeNull();
  });
});
