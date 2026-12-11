import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import matrixPlugin from '../../src/matrix/index.js';

let home;
let mx;
let frames;
let cmds;
let routes;
const run = (type, data = {}, origin = { kind: 'user' }) => cmds.get(type)(data, null, { origin });

const scheduler = {
  turn: async (req) => {
    if (req.workerId === 'matrix-planner') return { text: JSON.stringify({ title: 'Site', steps: [{ id: 's1', title: 'Build', role: 'coder', task: 'page', file: 'index.html' }] }) };
    return { json: { action: 'finish', result: 'ok', files: [{ name: 'index.html', content: '<script>alert(1)</script><h1>Hi</h1>' }] }, text: '' };
  }
};

function waitFor(fn, ms = 3000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => { const v = fn(); if (v) return resolve(v); if (Date.now() - t0 > ms) return reject(new Error('timeout')); setTimeout(tick, 5); };
    tick();
  });
}

/** Calls a GET route and returns { status, headers, body }. */
async function get(url) {
  const u = new URL(url, 'http://x');
  const handler = routes.get(`GET ${u.pathname}`);
  const chunks = [];
  let status = 0;
  let headers = {};
  await new Promise((resolve) => {
    const res = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); }, final(cb) { cb(); resolve(); } });
    res.writeHead = (s, h) => { status = s; headers = h; };
    const origEnd = res.end.bind(res);
    res.end = (b) => { if (b) chunks.push(Buffer.from(b)); return origEnd(); };
    handler(Readable.from([]), res, u);
  });
  return { status, headers, body: Buffer.concat(chunks).toString('utf8') };
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-matrix-plugin-'));
  frames = [];
  cmds = new Map();
  routes = new Map();
  mx = matrixPlugin({
    bus: { live: (type, data) => frames.push({ type, data }) },
    scheduler,
    server: { command: (type, fn, spec) => { expect(spec.local).toBe(true); cmds.set(type, fn); }, route: (m, p, fn) => routes.set(`${m} ${p}`, fn) },
    config: { home }
  });
});
afterEach(async () => { await mx.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe('matrix plug-in', () => {
  it('needs a home folder', () => {
    expect(matrixPlugin({ server: { command() {}, route() {} }, config: {} })).toBeNull();
  });

  it('registers the mission control commands, for the local person only', async () => {
    for (const c of ['matrix.start', 'matrix.list', 'matrix.get', 'matrix.pause', 'matrix.resume', 'matrix.cancel', 'matrix.remove', 'matrix.confirm', 'matrix.pending', 'matrix.file', 'matrix.resources', 'matrix.schedule.list', 'matrix.schedule.add', 'matrix.schedule.update', 'matrix.schedule.remove']) expect(cmds.has(c), c).toBe(true);
    await expect(run('matrix.list', {}, { kind: 'peer', peerId: 'p' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(run('matrix.get', { id: 'nope' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(run('matrix.start', {})).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('runs a mission, lists it, reads its file and serves it as plain text', async () => {
    const { mission } = await run('matrix.start', { goal: 'cria meu site' });
    await waitFor(() => frames.find((f) => f.type === 'matrix.ended' && f.data.id === mission.id));
    const { missions } = await run('matrix.list');
    expect(missions[0]).toMatchObject({ id: mission.id, state: 'done', title: 'Site' });
    const f = await run('matrix.file', { id: mission.id, name: 'index.html' });
    expect(f.text).toContain('<h1>Hi</h1>');
    const shown = await get(`/api/matrix/file?id=${mission.id}&name=index.html`);
    expect(shown.status).toBe(200);
    expect(shown.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(shown.body).toContain('<h1>Hi</h1>');
    const dl = await get(`/api/matrix/file?id=${mission.id}&name=index.html&download=1`);
    expect(dl.headers['content-type']).toBe('text/html');
    expect(dl.headers['content-disposition']).toMatch(/attachment; filename="index.html"/);
    expect((await get(`/api/matrix/file?id=${mission.id}&name=../x`)).status).toBe(404);
    const res = await run('matrix.resources');
    expect(res).toMatchObject({ running: 0, turns: 2 });
    expect(res.cpus).toBeGreaterThan(0);
  });

  it('answers questions through matrix.confirm and lists the open ones', async () => {
    const p = mx.hub.ask({ tool: 'mail__send', title: 'Send' });
    const { questions } = await run('matrix.pending');
    expect(questions).toHaveLength(1);
    expect(frames.some((f) => f.type === 'matrix.confirm')).toBe(true);
    expect(await run('matrix.confirm', { confirmId: questions[0].confirmId, yes: true })).toEqual({ answered: true });
    expect(await p).toBe(true);
  });

  it('manages scheduled missions', async () => {
    const { schedule } = await run('matrix.schedule.add', { goal: 'resumo semanal', every: 'weekly', weekday: 1, time: '08:00' });
    expect((await run('matrix.schedule.list')).schedules).toHaveLength(1);
    const { schedule: up } = await run('matrix.schedule.update', { id: schedule.id, enabled: false });
    expect(up.enabled).toBe(false);
    await expect(run('matrix.schedule.add', { goal: 'x', time: 'noon' })).rejects.toMatchObject({ code: 'bad_request' });
    expect(await run('matrix.schedule.remove', { id: schedule.id })).toEqual({ removed: true });
  });
});
