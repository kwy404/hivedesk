import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deployCloudflare, folderFiles, fileHash, projectName, saveToken, readToken } from '../../src/devchat/cloudflare.js';
import { blake3Hex } from '../../src/devchat/blake3.js';

const TOKEN = 'cf_tok_12345678901234567890123456789';

function fakeApi() {
  const calls = [];
  const stored = new Set(['already']);
  let polls = 0;
  const json = (result, status = 200) => new Response(JSON.stringify({ success: status < 400, result, errors: [] }), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init) => {
    const u = String(url).replace('https://api.cloudflare.com/client/v4', '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ u, method: init.method, auth: init.headers.authorization, body });
    const jwt = init.headers.authorization === 'Bearer jwt1';
    if (!jwt && init.headers.authorization !== `Bearer ${TOKEN}`) return json(null, 401);
    if (u.startsWith('/accounts?')) return json([{ id: 'acc1' }]);
    if (u === '/accounts/acc1/pages/projects/my-shop' && init.method === 'GET') return calls.some((c) => c.method === 'POST' && c.u === '/accounts/acc1/pages/projects') ? json({ name: 'my-shop', subdomain: 'my-shop.pages.dev' }) : json(null, 404);
    if (u === '/accounts/acc1/pages/projects' && init.method === 'POST') return json({ name: body.name, subdomain: `${body.name}.pages.dev` });
    if (u === '/accounts/acc1/pages/projects/my-shop/upload-token') return json({ jwt: 'jwt1' });
    if (u === '/pages/assets/check-missing' && jwt) return json(body.hashes.filter((h) => !stored.has(h)));
    if (u === '/pages/assets/upload' && jwt) { for (const x of body) stored.add(x.key); return json(null); }
    if (u === '/pages/assets/upsert-hashes' && jwt) return json(null);
    if (u === '/accounts/acc1/pages/projects/my-shop/deployments' && init.method === 'POST') return json({ id: 'd1', url: 'https://abc.my-shop.pages.dev', latest_stage: { name: 'queued', status: 'active' } });
    if (u === '/accounts/acc1/pages/projects/my-shop/deployments/d1') return json({ id: 'd1', url: 'https://abc.my-shop.pages.dev', latest_stage: ++polls > 1 ? { name: 'deploy', status: 'success' } : { name: 'build', status: 'active' } });
    return json(null, 404);
  };
  return { fetch, calls };
}

describe('publish to Cloudflare Pages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cf-'));
  const site = path.join(dir, 'site');
  fs.mkdirSync(path.join(site, 'img'), { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), '<h1>oi</h1>');
  fs.writeFileSync(path.join(site, 'img', 'a.svg'), '<svg/>');

  it('names files with BLAKE3 like the official vectors', () => {
    expect(blake3Hex(new Uint8Array(0))).toBe('af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262');
    const b = (n) => Uint8Array.from({ length: n }, (_, i) => i % 251);
    expect(blake3Hex(b(1))).toBe('2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213');
    expect(blake3Hex(b(1025))).toBe('d00278ae47eb27b34faecf67b4fe263f82d5412916c1ffd97c8cb7fb814b8444');
    expect(blake3Hex(b(8193))).toBe('bab6c09cb8ce8cf459261398d2e7aef35700bf488116ceb94a36d0f5f1b7bc3b');
    expect(blake3Hex(b(102400))).toBe('bc3e3d41a1146b069abffad3c0d44860cf664390afce4d9661f7902e7943e085');
    expect(fileHash(Buffer.from('<h1>oi</h1>'), 'index.html')).toBe(blake3Hex(Buffer.from('PGgxPm9pPC9oMT4=html')).slice(0, 32));
    expect(projectName('My Shop!')).toBe('my-shop');
  });

  it('makes the project once, sends only missing files, deploys the manifest and waits until it is live', async () => {
    expect(folderFiles(site).map((x) => x.path).sort()).toEqual(['/img/a.svg', '/index.html']);
    const api = fakeApi();
    const o = { dir: site, root: path.join(dir, 'My Shop'), home: dir, token: TOKEN, fetch: api.fetch, wait: async () => {} };
    const r = await deployCloudflare(o);
    expect(r).toMatchObject({ url: 'https://my-shop.pages.dev', project: 'my-shop', account: 'acc1', created: true, sent: 2, files: 2, ready: true });
    const dep = api.calls.find((c) => c.u.endsWith('/deployments') && c.method === 'POST');
    expect(Object.keys(JSON.parse(dep.body.get('manifest'))).sort()).toEqual(['/img/a.svg', '/index.html']);
    expect(api.calls.find((c) => c.u === '/pages/assets/upload').auth).toBe('Bearer jwt1');
    expect(fs.readFileSync(path.join(dir, 'publish', 'cloudflare.json'), 'utf8')).not.toContain('cf_tok');
  });

  it('says plainly when the token is refused and checks the token shape', async () => {
    await expect(deployCloudflare({ dir: site, root: path.join(dir, 'p2'), home: dir, token: 'wrong_token_xxxxxxxxxxxxxxxxxxxxxxx', fetch: fakeApi().fetch, wait: async () => {} })).rejects.toMatchObject({ code: 'auth' });
    expect(() => saveToken('no')).toThrow(/Cloudflare API token/);
    expect(readToken({ git: path.join(dir, 'no-such-git') })).toBeNull();
  });
});
