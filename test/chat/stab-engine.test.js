// The smoke hooks of a started engine (briefs/contracts.md "smoke hooks"): GET /api/assist/status and
// POST /api/assist/ask over real HTTP with the token, answered by a fake llama.cpp server, plus assist.resume
// through the engine's command router after the asking window went away.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHive } from '../../src/index.js';
import { createOpenAIBrain } from '../../src/brain/http.js';
import { fakeLlama } from '../brain/fake-llama.js';

let app;
let llama;
let base;
let token;
const dirs = [];

beforeAll(async () => {
  llama = await fakeLlama([
    { pieces: ['Olá! ', 'Tudo ', 'bem?'], splitBytes: true },
    { pieces: ['Hello ', 'there.'] },
    { pieces: ['um ', 'dois ', 'tres'], delayMs: 120 },
    { status: 500 }
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-'));
  dirs.push(dir);
  app = await startHive({ dir, home: path.join(dir, 'home'), memoryHome: null, city: false, name: null, brain: createOpenAIBrain({ url: `${llama.url}/v1`, model: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', backend: 'llama-server', id: 'local' }) });
  const u = new URL(app.url);
  base = u.origin;
  token = u.searchParams.get('t');
});
afterAll(async () => {
  await app?.close();
  await llama?.close();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

const auth = () => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });

describe('smoke hooks', () => {
  it('status says ready with the model, and needs the token', async () => {
    expect((await fetch(`${base}/api/assist/status`)).status).toBe(401);
    const s = await (await fetch(`${base}/api/assist/status`, { headers: auth() })).json();
    expect(s).toMatchObject({ ready: true, state: 'ready' });
  });

  it('ask answers in pt-BR as JSON, then in English as Server-Sent Events', async () => {
    const r = await fetch(`${base}/api/assist/ask`, { method: 'POST', headers: auth(), body: JSON.stringify({ text: 'Oi, tudo bem?', lang: 'pt-BR', effort: 'fast' }) });
    expect(r.status).toBe(200);
    expect((await r.json()).text).toBe('Olá! Tudo bem?');
    const sse = await (await fetch(`${base}/api/assist/ask?stream=1`, { method: 'POST', headers: auth(), body: JSON.stringify({ text: 'Hi', lang: 'en', effort: 'fast' }) })).text();
    const tokens = [...sse.matchAll(/event: token\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]).text);
    expect(tokens.join('')).toBe('Hello there.');
    expect(sse).toMatch(/event: done\ndata: .*"text":"Hello there\."/);
  });

  it('assist.resume returns the answer after the window that asked went away', async () => {
    const reqId = 'gone-window';
    const p = app.server.runCommand('assist.send', { reqId, messages: [{ role: 'user', content: 'Conte' }], effort: 'fast' }, null, { kind: 'user' });
    await new Promise((r) => setTimeout(r, 200));
    const mid = await app.server.runCommand('assist.resume', { reqId }, null, { kind: 'user' });
    expect(mid.state).toBe('running');
    await p;
    const end = await app.server.runCommand('assist.resume', { reqId }, null, { kind: 'user' });
    expect(end).toMatchObject({ state: 'done', result: { text: 'um dois tres' } });
  });

  it('a failing model server answers ask with a clear error code', async () => {
    const r = await fetch(`${base}/api/assist/ask`, { method: 'POST', headers: auth(), body: JSON.stringify({ text: 'Oi', effort: 'fast' }) });
    expect(r.status).toBe(500);
    expect((await r.json()).error.code).toBe('model_error');
  });
});
