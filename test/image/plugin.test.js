// The image plug-in: its commands on a server, the not installed answer, guests refused, the file route.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { createImageEngine } from '../../src/image/engine.js';
import { registerImage } from '../../src/image/plugin.js';
import { byId } from '../../src/image/catalog.js';
import { FAKE_SD, ROOT, freshHome, fakeBus, nodeSpawn, fakeInstall } from './helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

function fakeServer() {
  const commands = new Map();
  const routes = [];
  return { commands, routes, command: (t, fn) => commands.set(t, fn), route: (m, p, fn) => routes.push({ m, p, fn }) };
}

function fakeRes() {
  const res = { status: 0, headers: {}, chunks: [] };
  res.writeHead = (s, h) => { res.status = s; res.headers = h || {}; };
  res.end = (b) => { if (b) res.chunks.push(Buffer.from(b)); res.ended = true; res.done?.(); };
  res.write = (b) => { res.chunks.push(Buffer.from(b)); return true; };
  res.on = () => res; res.once = () => res; res.emit = () => true; res.removeListener = () => res;
  return res;
}

const hw = async () => ({ os: 'linux', arch: 'x64', gpu: null, ramBytes: 16e9, cpus: 4 });

describe('image plug-in', () => {
  it('registers every command and the file route', async () => {
    const server = fakeServer();
    const home = freshHome('plug');
    registerImage({ server, engine: createImageEngine({ home, hardware: hw, platformKey: 'linux-x64' }) });
    expect([...server.commands.keys()].sort()).toEqual(['image.addManual', 'image.cancel', 'image.edit', 'image.enhance', 'image.generate', 'image.install', 'image.list', 'image.remove', 'image.removeManual', 'image.select', 'image.status', 'image.upscale']);
    expect(server.routes.map((r) => `${r.m} ${r.p}`)).toEqual(['GET /api/image/file']);
    // nothing installed: an answer the window acts on, not an error
    expect(await server.commands.get('image.generate')({ prompt: 'a cat' })).toMatchObject({ needsInstall: true });
    await expect(server.commands.get('image.generate')({ prompt: 'a cat', as: 'guest1' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(server.commands.get('image.generate')({ prompt: '' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('serves a gallery picture by id and refuses bad ids; job answers carry no promise', async () => {
    const server = fakeServer();
    const home = freshHome('plug');
    fakeInstall(path.join(home, 'models', 'image'), byId('sd15-lcm'));
    const engine = createImageEngine({ home, bus: fakeBus(), hardware: hw, binary: '/fake/sd', platformKey: 'linux-x64', spawnImpl: nodeSpawn(FAKE_SD) });
    registerImage({ server, engine });
    const r = await server.commands.get('image.generate')({ prompt: 'a cat' });
    expect(r.promise).toBeUndefined();
    expect(JSON.parse(JSON.stringify(r)).jobId).toBe(r.jobId);
    await new Promise((resolve) => { const t = setInterval(() => { if (!engine.running && engine.list().total) { clearInterval(t); resolve(); } }, 20); });
    const [rec] = engine.list().items;
    const route = server.routes[0].fn;
    const res = fakeRes();
    const done = new Promise((resolve) => { res.done = resolve; });
    route({}, res, new URL(`http://x/api/image/file?id=${rec.id}`));
    await done;
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(Buffer.concat(res.chunks).subarray(1, 4).toString()).toBe('PNG');
    const bad = fakeRes();
    route({}, bad, new URL('http://x/api/image/file?id=../../etc/passwd'));
    expect(bad.status).toBe(400);
    const meta = fakeRes();
    route({}, meta, new URL(`http://x/api/image/file?id=${rec.id}&meta=1`));
    expect(JSON.parse(Buffer.concat(meta.chunks).toString())).toMatchObject({ id: rec.id, prompt: 'a cat' });
  });
});
