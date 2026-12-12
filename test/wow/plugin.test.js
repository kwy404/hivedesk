import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import wowPlugin from '../../src/wow/plugin.js';
import { writeWav, readWav } from '../../src/wow/audio.js';

function fakeServer() {
  const commands = new Map();
  const routes = new Map();
  return {
    commands, routes,
    command: (name, fn) => commands.set(name, fn),
    route: (m, p, fn) => routes.set(`${m} ${p}`, fn),
    call: (name, d = {}) => commands.get(name)(d),
    async request(m, p, body = null) {
      const url = new URL(`http://x${p}`);
      const req = Readable.from(body ? [body] : []);
      req.headers = { 'content-length': body ? String(body.length) : '0' };
      const chunks = [];
      let status = 0;
      let headers = {};
      await new Promise((resolve) => {
        const res = { writeHead: (s, h) => { status = s; headers = h; }, write: (c) => chunks.push(Buffer.from(c)), end: (c) => { if (c) chunks.push(Buffer.from(c)); resolve(); }, on() {}, once() {}, emit() {}, removeListener() {} };
        res.write = (c) => { chunks.push(Buffer.from(c)); return true; };
        routes.get(`${m} ${url.pathname}`)(req, res, url);
      });
      return { status, headers, body: Buffer.concat(chunks) };
    }
  };
}

const sine = (s, rate = 22050) => Float32Array.from({ length: Math.round(s * rate) }, (_, i) => (i % 2000 < 1000 ? 0.5 : 0.05) * Math.sin(i / 4));

describe('wow plug-in', () => {
  it('registers every command and route, local person only', async () => {
    const server = fakeServer();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wow-'));
    const voice = { status: async () => ({ stt: { ready: false }, tts: { voices: [], ready: [] } }), speak: async () => Buffer.from(writeWav(sine(1.5), 22050)), transcribe: async () => ({ text: '' }) };
    const w = wowPlugin({ server, config: { home, workspace: home }, voice, run: async () => ({}) });
    for (const c of ['wow.podcast.make', 'wow.podcast.ask', 'wow.course.make', 'wow.sketch.read', 'wow.sketch.build', 'wow.camera.explain', 'wow.tm.enable', 'wow.tm.search', 'wow.tm.erase', 'wow.voice.start', 'wow.voice.say', 'wow.voice.install', 'wow.avatar.track', 'wow.airplane.check', 'wow.airplane.set', 'wow.airplane.prepare']) expect(server.commands.has(c)).toBe(true);
    for (const r of ['POST /api/wow/source', 'POST /api/wow/voice/consent', 'GET /api/wow/podcast/audio', 'GET /api/wow/tm/shot', 'GET /api/wow/avatar/audio']) expect(server.routes.has(r)).toBe(true);
    await expect(server.call('wow.tm.status', { as: 'guest' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(server.call('wow.tm.erase', {})).rejects.toMatchObject({ code: 'bad_request' });
    // no camera and no vision model: a plain needs_install
    await expect(server.call('wow.camera.explain', { image: 'data:image/png;base64,AA' })).rejects.toMatchObject({ code: 'needs_install' });
    // the lip sync track follows the loudness of the real voice
    const t = await server.call('wow.avatar.track', { text: 'Hello there', lang: 'en' });
    expect(t.fps).toBe(30);
    expect(t.mouth.length).toBeGreaterThan(40);
    expect(Math.max(...t.mouth)).toBe(1);
    expect(Math.min(...t.mouth)).toBeLessThan(0.3);
    const a = await server.request('GET', `/api/wow/avatar/audio?id=${t.audioId}`);
    expect(a.status).toBe(200);
    expect(readWav(a.body).seconds).toBeGreaterThan(1.4);
    // a text file becomes a source for the podcast
    const s = await server.request('POST', '/api/wow/source?name=notes.txt', Buffer.from('The water cycle moves water between the oceans, the air and the land through evaporation and rain.'));
    expect(JSON.parse(s.body.toString()).chars).toBeGreaterThan(50);
    const bad = await server.request('POST', '/api/wow/source?name=x.bin', Buffer.from([0, 1, 2, 0, 0, 0, 3, 4, 0, 0, 0, 0, 0, 0, 5]));
    expect(bad.status).toBe(400);
    expect((await server.call('wow.airplane.status')).on).toBe(false);
    w.close();
  });
});
