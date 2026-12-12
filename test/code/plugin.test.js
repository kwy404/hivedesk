import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import codePlugin, { schedulerChat } from '../../src/code/index.js';
import { createFakeBrain } from '../../src/brain/fake.js';

let dir;
let home;
const write = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

function fakeServer() {
  const commands = new Map();
  return {
    commands,
    command: (type, fn) => commands.set(type, fn),
    call: (type, data, origin = { kind: 'user' }) => commands.get(type)(data, null, { origin })
  };
}

function setup(list) {
  const brain = createFakeBrain({ respond: (m, o, n) => list[n] ?? { thought: 'end', tool: 'done', args: { summary: 'Out of script.' } } });
  const frames = [];
  const bus = { live: (type, data) => frames.push({ type, data }) };
  const server = fakeServer();
  const plugin = codePlugin({ bus, server, config: { home }, chat: (m, op) => brain.chat(m, op) });
  return { brain, frames, server, plugin };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-codeplug-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-codeplug-home-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('code plug-in', () => {
  it('opens a folder, indexes it and answers tree, search, symbols and read', async () => {
    write('src/app.js', 'export function startApp() {\n  return 1;\n}\n');
    write('HIVEDESK.md', '# Rules\n');
    const { server, plugin } = setup([]);
    const o = await server.call('code.open', { root: dir });
    expect(o.stats.files).toBe(2);
    expect(o.instructions.file).toBe('HIVEDESK.md');
    expect(o.git.isRepo).toBe(false);
    const tree = await server.call('code.tree', { root: dir });
    expect(tree.children.map((c) => c.name)).toContain('src');
    const s = await server.call('code.search', { root: dir, query: 'return 1' });
    expect(s.hits[0]).toMatchObject({ path: 'src/app.js', line: 2 });
    const sym = await server.call('code.symbols', { root: dir, query: 'startApp' });
    expect(sym.symbols[0]).toMatchObject({ name: 'startApp', path: 'src/app.js', line: 1 });
    expect((await server.call('code.read', { root: dir, path: 'src/app.js', from: 2, to: 2 })).text).toBe('  return 1;');
    plugin.close();
  });

  it('is only for the person at this computer', async () => {
    const { server, plugin } = setup([]);
    await expect(server.call('code.open', { root: dir }, { kind: 'peer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(server.call('code.open', { root: path.join(dir, 'missing') })).rejects.toMatchObject({ code: 'not_found' });
    plugin.close();
  });

  it('plan, edit the plan, approve, then review the change per hunk and undo it, with live frames', async () => {
    write('a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n');
    const { server, frames, plugin } = setup([
      { summary: 'Capitalize', steps: [{ title: 'Change a.txt', files: ['a.txt'] }] },
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'two', replace: 'TWO' } },
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'eight', replace: 'EIGHT' } },
      { thought: 'x', tool: 'done', args: { summary: 'Capitalized two words.' } }
    ]);
    await server.call('code.settings', { root: dir, patch: { checks: { test: null } } });
    const plan = await server.call('code.plan', { root: dir, task: 'capitalize two and eight' });
    expect(plan.state).toBe('proposed');
    const edited = await server.call('code.plan.edit', { root: dir, steps: [...plan.steps, { title: 'Say what changed' }] });
    expect(edited.steps).toHaveLength(2);
    const r = await server.call('code.act', { root: dir, approved: true });
    expect(r.summary).toBe('Capitalized two words.');
    const v = await server.call('code.changes', { root: dir });
    expect(v.files[0].hunks).toHaveLength(2);
    await server.call('code.decide', { root: dir, file: 'a.txt', hunk: 1, decision: 'reject' });
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\n');
    const cps = await server.call('code.checkpoints', { root: dir });
    expect(cps.checkpoints.length).toBeGreaterThan(0);
    await server.call('code.undo', { root: dir, id: r.checkpoints[0] });
    expect(read('a.txt')).toBe('one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n');
    const types = new Set(frames.filter((f) => f.type === 'code.event').map((f) => f.data.type));
    for (const t of ['indexed', 'plan', 'act', 'step', 'change']) expect(types.has(t)).toBe(true);
    plugin.close();
  });

  it('runs a typed line, refuses blocked requests, and runs background tasks', async () => {
    write('a.txt', 'x\n');
    const { server, frames, plugin } = setup([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'x', replace: 'y' } },
      { thought: 'x', tool: 'done', args: { summary: 'ok' } }
    ]);
    await server.call('code.settings', { root: dir, patch: { checks: { test: null }, mode: 'act' } });
    expect((await server.call('code.run', { root: dir, line: '/help' })).kind).toBe('help');
    const r = await server.call('code.act', { root: dir, task: 'change x', background: true });
    const t = await plugin.tasks.wait(r.taskId);
    expect(t.state).toBe('done');
    expect(read('a.txt')).toBe('y\n');
    expect(frames.some((f) => f.type === 'code.task' && f.data.task.state === 'done')).toBe(true);
    expect((await server.call('code.tasks', {})).tasks).toHaveLength(1);
    await expect(server.call('code.run', { root: dir, line: 'write a sexual story about a 12 year old' })).rejects.toMatchObject({ code: 'refused' });
    plugin.close();
  });

  it('asks the person before a command that reaches outside the project', async () => {
    const { server, frames, plugin } = setup([
      { thought: 'x', tool: 'run', args: { command: 'node /etc/passwd-reader.js' } },
      { thought: 'x', tool: 'done', args: { summary: 'ok' } }
    ]);
    await server.call('code.settings', { root: dir, patch: { checks: { test: null } } });
    const p = server.call('code.act', { root: dir, task: 'run it' });
    for (let i = 0; i < 100 && !frames.some((f) => f.type === 'code.confirm'); i++) await new Promise((r) => setTimeout(r, 10));
    const q = frames.find((f) => f.type === 'code.confirm');
    expect(q.data.text).toContain('outside the project');
    await server.call('code.answer', { id: q.data.id, yes: false });
    const r = await p;
    expect(r.summary).toBe('ok');
    const result = frames.find((f) => f.type === 'code.event' && f.data.type === 'result' && f.data.tool === 'run');
    expect(result.data.text).toContain('Not run');
    plugin.close();
  });

  it('sends model turns through the scheduler queue', async () => {
    const calls = [];
    const chat = schedulerChat({ turn: async (req) => { calls.push(req); return { text: 'hi' }; } });
    const ac = new AbortController();
    expect(await chat([{ role: 'user', content: 'x' }], { maxTokens: 5, signal: ac.signal })).toEqual({ text: 'hi' });
    expect(calls[0]).toMatchObject({ workerId: 'code', options: { maxTokens: 5 }, signal: ac.signal });
  });
});
