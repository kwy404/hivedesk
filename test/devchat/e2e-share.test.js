import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createShareServer, seal, unseal, guestPage } from '../../src/devchat/lan.js';
import '../../ui/devchat/gcm.js';

const G = globalThis.HdGcm;

describe('end to end encrypted live page', () => {
  it('gcm.js seals and opens exactly like node:crypto aes-256-gcm', () => {
    for (const n of [0, 1, 16, 17, 1000]) {
      const key = crypto.randomBytes(32);
      const iv = crypto.randomBytes(12);
      const pt = crypto.randomBytes(n);
      const aad = Buffer.from('hd1:frame');
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(aad);
      const ref = Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
      const g = G.create(new Uint8Array(key));
      expect(Buffer.from(g.seal(new Uint8Array(iv), new Uint8Array(pt), new Uint8Array(aad))).equals(ref)).toBe(true);
      expect(Buffer.from(g.open(new Uint8Array(iv), new Uint8Array(ref), new Uint8Array(aad))).equals(pt)).toBe(true);
      expect(g.open(new Uint8Array(iv), new Uint8Array(ref), new Uint8Array(Buffer.from('hd1:path')))).toBe(null);
    }
  });

  it('guests get only sealed bytes, the key stays in the link fragment, cursors come back named', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-e2e-'));
    fs.writeFileSync(path.join(root, 'index.html'), '<html><body><h1>Padaria secreta</h1></body></html>');
    const s = createShareServer({ root: () => root, host: '127.0.0.1' });
    const port = await s.listen(0);
    try {
      const u = s.urls('');
      expect(u.sealed).toBe(true);
      const base = `http://127.0.0.1:${port}/s/${s.key}/`;
      // a guest page holds nothing of the project
      const boot = await (await fetch(`${base}?sealed=1`)).text();
      expect(boot).not.toContain('Padaria');
      expect(boot).toContain('__hdSealed');
      expect(guestPage('k', { e2e: '<x>' })).toContain('&lt;x&gt;');
      const fake = fs.readFileSync(path.join(root, 'index.html'));
      expect(s.fragment()).toMatch(/^#k=[A-Za-z0-9_-]{43}$/);
      for (const l of u.lan) expect(l.endsWith(s.fragment())).toBe(true);
      expect(u.local).not.toContain('#k=');
      const key = Buffer.from(s.fragment().slice(3), 'base64url');
      const q = seal(key, Buffer.from('index.html'), 'hd1:path').toString('base64url');
      const res = await fetch(`${base}__hd/f?q=${q}`);
      const body = Buffer.from(await res.arrayBuffer());
      expect(body.includes(Buffer.from('Padaria'))).toBe(false);
      const open = unseal(key, body, 'hd1:file:index.html');
      const n = (open[0] << 8) | open[1];
      expect(open.subarray(2, 2 + n).toString()).toMatch(/text\/html/);
      expect(open.subarray(2 + n).equals(fake)).toBe(true);
      const seen = [];
      s.on((ev, c) => seen.push([ev, c.name]));
      const frame = seal(key, Buffer.from(JSON.stringify({ id: 'p1', name: 'Ana', x: 0.5, y: 10 })), 'hd1:frame').toString('base64url');
      expect((await fetch(`${base}__hd/cursor`, { method: 'POST', body: frame })).status).toBe(204);
      expect(seen).toEqual([['cursor', 'Ana']]);
      // a wrong key is refused
      const bad = seal(crypto.randomBytes(32), Buffer.from('index.html'), 'hd1:path').toString('base64url');
      expect((await fetch(`${base}__hd/f?q=${bad}`)).status).toBe(403);
    } finally { await s.close(); fs.rmSync(root, { recursive: true, force: true }); }
  });
});
