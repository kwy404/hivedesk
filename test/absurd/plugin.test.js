// The absurd plug-in: every command and route is registered, only the person at this computer may call them,
// a debate runs end to end through the scheduler, the game plays in a sandbox, files are guarded and the
// phone hub gets the agent hook.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import absurdPlugin from '../../src/absurd/plugin.js';

const homes = [];
const plugins = [];
afterEach(() => {
  while (plugins.length) plugins.pop().close();
  while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true });
});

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
        const res = { writeHead: (s, h) => { status = s; headers = h || {}; }, setHeader() {}, end: (c) => { if (c) chunks.push(Buffer.from(c)); resolve(); }, on() {}, once() {}, emit() {}, removeListener() {} };
        res.write = (c) => { chunks.push(Buffer.from(c)); return true; };
        routes.get(`${m} ${url.pathname}`)(req, res, url);
      });
      return { status, headers, body: Buffer.concat(chunks) };
    }
  };
}

function fakeScheduler() {
  return {
    hasBrain: true,
    turn: async ({ messages, options }) => {
      const system = messages.find((x) => x.role === 'system')?.content || '';
      if (options?.schema && /Pick \d expert roles/.test(system)) return { text: '', json: { roles: [{ name: 'Economist', view: 'money' }, { name: 'Skeptic', view: 'doubts' }] } };
      if (options?.schema && /debate/i.test(system)) { const j = { winner: 'Skeptic', why: 'Clearer reasons.', answer: 'Go slowly.' }; return { text: JSON.stringify(j), json: j }; }
      if (options?.schema) return { text: '{}', json: {} };
      return { text: 'A short, clear point with a reason.' };
    }
  };
}

function setup(extra = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ab-'));
  homes.push(home);
  const server = fakeServer();
  const live = [];
  const p = absurdPlugin({ server, scheduler: fakeScheduler(), bus: { live: (t, d) => live.push([t, d]) }, config: { home, workspace: path.join(home, 'ws') }, run: async () => { throw Object.assign(new Error('no music here'), { code: 'unavailable' }); }, ...extra });
  plugins.push(p);
  return { home, server, live, p };
}

describe('absurd plug-in', () => {
  it('registers the commands of all nine features and refuses phones and remote callers', async () => {
    const { server } = setup();
    for (const name of ['overnight.add', 'overnight.start', 'overnight.report', 'teach.start', 'teach.run', 'phoneagent.set', 'exam.start', 'exam.answer', 'notebook.make', 'debate.start', 'game.make', 'wrap.make', 'wrap.github', 'nightly.run', 'nightly.download']) {
      expect(server.commands.has(name), name).toBe(true);
    }
    for (const r of ['POST /api/absurd/source', 'GET /api/absurd/file', 'GET /api/absurd/game/play']) expect(server.routes.has(r), r).toBe(true);
    await expect(server.call('debate.list', { as: 'phone' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(server.call('nightly.download', { id: 'x' })).rejects.toBeTruthy();
  });

  it('runs a debate through the local model and keeps it', async () => {
    const { server } = setup();
    const r = await server.call('debate.start', { question: 'Should cities ban cars downtown?', effort: 'fast', lang: 'en' });
    expect(r.promise).toBeUndefined();
    let d;
    for (let i = 0; i < 100; i++) { d = (await server.call('debate.get', { id: r.id })).debate; if (['done', 'error', 'stopped'].includes(d.state)) break; await new Promise((ok) => setTimeout(ok, 10)); }
    expect(d.state).toBe('done');
    expect(d.verdict.winner).toBe('Skeptic');
    expect((await server.call('debate.list')).debates[0].winner).toBe('Skeptic');
  });

  it('serves a made game in a sandbox and guards the file route', async () => {
    const { server } = setup();
    const g = await server.call('game.make', { prompt: 'make a 2D platform game about a cat', lang: 'en', difficulty: 1 });
    let game;
    for (let i = 0; i < 300; i++) { game = (await server.call('game.get', { id: g.id })).game; if (game.state !== 'making') break; await new Promise((ok) => setTimeout(ok, 20)); }
    expect(game.state).toBe('done');
    const play = await server.request('GET', `/api/absurd/game/play?id=${g.id}`);
    expect(play.status).toBe(200);
    expect(play.headers['content-security-policy']).toMatch(/sandbox allow-scripts/);
    expect(play.body.toString()).toMatch(/createElement\('canvas'\)/);
    const html = await server.request('GET', `/api/absurd/file?kind=game&id=${g.id}&name=index.html`);
    expect(html.status).toBe(403);
    const bad = await server.request('GET', `/api/absurd/file?kind=game&id=${g.id}&name=..%2Fitem.json`);
    expect(bad.status).toBe(400);
  });

  it('hands the phone hub the agent, which stays off until turned on here', async () => {
    const phone = { hub: {} };
    const { server } = setup({ phone });
    expect(typeof phone.hub.agent.run).toBe('function');
    await expect(phone.hub.agent.run('agent.task', { kind: 'ask', text: 'hi' }, { deviceId: 'd1', name: 'Phone' })).rejects.toBeTruthy();
    expect((await server.call('phoneagent.status')).enabled).toBe(false);
    await server.call('phoneagent.set', { enabled: true });
    expect((await server.call('phoneagent.status')).enabled).toBe(true);
  });

  it('lists Dev mode folders that have a page to wrap', async () => {
    const { server, home } = setup();
    fs.mkdirSync(path.join(home, 'ws', 'site', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(home, 'ws', 'site', 'dist', 'index.html'), '<h1>hi</h1>');
    fs.mkdirSync(path.join(home, 'ws', 'empty'), { recursive: true });
    const r = await server.call('wrap.workspace');
    expect(r.folders.map((f) => f.name)).toEqual(['site']);
  });
});
