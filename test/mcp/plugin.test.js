import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mcpPlugin from '../../src/mcp/index.js';
import { createConfirmHub } from '../../src/mcp/confirm.js';
import { createMcpToolset, createLiveMcpToolset, combineToolsets, paramsOf } from '../../src/mcp/chat-tools.js';
import { fakeSpawn, fakeRegistry, regItem } from './fakes.js';

let home;
let plugin;
let frames;
let cmds;
const run = (type, data = {}, origin = { kind: 'user' }) => cmds.get(type)(data, null, { origin });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mcp-plugin-'));
  frames = [];
  cmds = new Map();
  const items = [
    regItem('io.test/weather', { title: 'Weather', description: 'Weather forecasts', packages: [{ registryType: 'npm', identifier: '@t/weather', version: '1.0.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'WEATHER_KEY', isRequired: true }] }] }),
    regItem('io.test/remote', { title: 'Remote', remotes: [{ type: 'streamable-http', url: 'https://r.test/mcp' }] })
  ];
  plugin = mcpPlugin({
    bus: { live: (type, data) => frames.push({ type, data }) },
    server: { command: (type, fn, spec) => { expect(spec.local).toBe(true); cmds.set(type, fn); }, route: () => {} },
    config: { home },
    fetch: fakeRegistry(items),
    spawn: fakeSpawn()
  });
});
afterEach(async () => { await plugin.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe('mcp plug-in commands', () => {
  it('registers the settings and store commands, local only', async () => {
    for (const c of ['mcp.list', 'mcp.add', 'mcp.call', 'mcp.confirm', 'mcp.store.list', 'mcp.store.install', 'mcp.store.update', 'mcp.builtin.set']) expect(cmds.has(c), c).toBe(true);
    await expect(run('mcp.list', {}, { kind: 'peer', peerId: 'p' })).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('browses the store, installs with a key, and lists the installed mark', async () => {
    const st = await run('mcp.store.refresh', { force: true });
    expect(st.registry).toBe(2);
    expect(frames.some((f) => f.type === 'mcp.store.progress' && f.data.state === 'done')).toBe(true);
    const found = await run('mcp.store.list', { query: 'weather' });
    expect(found.items[0]).toMatchObject({ id: 'io.test/weather', kinds: ['npx'], installed: null });
    const detail = await run('mcp.store.get', { id: 'io.test/weather' });
    expect(detail.options[0].inputs[0].key).toBe('env:WEATHER_KEY');
    await expect(run('mcp.store.install', { id: 'io.test/weather' })).rejects.toMatchObject({ code: 'missing_inputs', missing: ['env:WEATHER_KEY'] });
    const { server } = await run('mcp.store.install', { id: 'io.test/weather', values: { 'env:WEATHER_KEY': 'w1' } });
    expect(server.envNames).toEqual(['WEATHER_KEY']);
    expect((await run('mcp.store.list', { query: 'weather' })).items[0].installed).toBe(server.id);
    expect((await run('mcp.store.updates')).updates).toEqual([]);
    expect((await run('mcp.store.categories')).categories.length).toBeGreaterThan(0);
  });
  it('built in tools: choose a folder, refuse a missing one', async () => {
    await expect(run('mcp.builtin.set', { folder: path.join(home, 'nope') })).rejects.toMatchObject({ code: 'bad_request' });
    const r = await run('mcp.builtin.set', { folder: home, webSearch: true });
    expect(r.builtin.folder).toBe(home);
    expect(r.builtin.tools.map((t) => t.name)).toContain('files_list');
    expect(r.builtin.tools.map((t) => t.name)).toContain('web_search');
    const all = await run('mcp.tools.all');
    expect(all.tools.find((t) => t.id === 'hivedesk__files_delete').mode).toBe('ask');
  });
  it('a tool that writes asks the windows and runs only on yes', async () => {
    await run('mcp.add', { name: 'Notes', command: 'notes' });
    const p = run('mcp.call', { toolId: 'notes__create_note', args: { text: 'hi' } });
    await new Promise((r) => setTimeout(r, 50));
    const q = frames.find((f) => f.type === 'mcp.confirm');
    expect(q.data).toMatchObject({ tool: 'create_note', serverName: 'Notes', kind: 'write' });
    expect((await run('mcp.pending')).questions).toHaveLength(1);
    await run('mcp.confirm', { confirmId: q.data.confirmId, yes: true });
    expect(await p).toMatchObject({ ok: true, text: 'done create_note' });
    const p2 = run('mcp.call', { toolId: 'notes__send_email', args: {} });
    await new Promise((r) => setTimeout(r, 50));
    const q2 = frames.filter((f) => f.type === 'mcp.confirm')[1];
    await run('mcp.confirm', { confirmId: q2.data.confirmId, yes: false });
    expect(await p2).toMatchObject({ refused: true });
  });
});

describe('confirm hub', () => {
  it('times out to no and aborts to no', async () => {
    const live = [];
    const hub = createConfirmHub({ live: (t, d) => live.push([t, d]), frame: 'x.q', timeoutMs: 20 });
    expect(await hub.ask({ tool: 'a' })).toBe(false);
    const ctrl = new AbortController();
    const p = hub.ask({ tool: 'b' }, { signal: ctrl.signal });
    ctrl.abort();
    expect(await p).toBe(false);
    expect(live.filter(([t]) => t === 'x.q.closed')).toHaveLength(2);
    expect(hub.answer('nope', true)).toEqual({ answered: false });
  });
});

describe('chat toolset', () => {
  const mcp = {
    listEnabledTools: async () => [
      { id: 'n__list', server: 'n', serverName: 'Notes', name: 'list', title: 'List', description: 'Lists notes', inputSchema: { type: 'object', properties: { q: { type: 'string' }, n: { type: 'number' } }, required: ['q'] }, mode: 'free' },
      { id: 'n__send', server: 'n', serverName: 'Notes', name: 'send', title: 'Send', description: 'Sends', inputSchema: {}, mode: 'ask' }
    ],
    callTool: async (id, args, x) => {
      if (id === 'n__send') return (await x.confirm({ tool: 'send' })) ? { ok: true, text: 'sent' } : { ok: false, refused: true, isError: true, text: '' };
      return { ok: true, isError: false, text: `listed ${args.q}` };
    }
  };
  it('offers the tools with their parameters and runs them with the confirmation', async () => {
    expect(paramsOf({ properties: { a: { type: 'string' }, b: { type: ['number', 'null'] } }, required: ['a'] })).toEqual({ a: 'string', b: 'number|null?' });
    const ts = createMcpToolset({ mcp, confirm: async () => false });
    expect(await ts.prepare()).toBe(2);
    expect(ts.list()[0]).toMatchObject({ name: 'n__list', params: { q: 'string', n: 'number?' } });
    expect(ts.list()[1].description).toMatch(/asks the person/);
    expect(await ts.run({ tool: 'n__list', args: { q: 'x' } })).toEqual({ error: false, text: 'listed x' });
    expect((await ts.run({ tool: 'n__send', args: {} })).text).toMatch(/did not allow/);
    const base = { list: () => [{ name: 'calculator' }], run: async () => ({ text: '4' }) };
    const both = combineToolsets(base, ts);
    expect(both.list().map((t) => t.name)).toEqual(['calculator', 'n__list', 'n__send']);
    expect(await both.run({ tool: 'calculator' })).toEqual({ text: '4' });
    expect((await both.run({ tool: 'n__list', args: { q: 'y' } })).text).toBe('listed y');
    expect((await both.run({ tool: 'zzz' })).error).toBe(true);
  });
});

describe('live chat toolset', () => {
  it('reads the tools at once, again when stale, and looks up a new tool before it fails', async () => {
    let clock = 0;
    let tools = [{ id: 'a__read', serverName: 'A', name: 'read', description: 'reads', mode: 'free', inputSchema: {} }];
    let reads = 0;
    const mcp = { listEnabledTools: async () => { reads++; return tools; }, callTool: async (id) => ({ ok: true, text: `ran ${id}` }) };
    const ts = createLiveMcpToolset({ mcp, now: () => clock, maxAgeMs: 1000 });
    await ts.ready;
    expect(ts.list().map((t) => t.name)).toEqual(['a__read']);
    expect(reads).toBe(1);
    tools = [...tools, { id: 'b__send', serverName: 'B', name: 'send', mode: 'ask', inputSchema: {} }];
    // A tool the list does not know yet: read again once, then run it.
    expect((await ts.run({ tool: 'b__send', args: {} })).text).toBe('ran b__send');
    expect(reads).toBe(2);
    ts.stale();
    ts.list();
    await new Promise((r) => setTimeout(r, 0));
    expect(reads).toBe(3);
    clock = 500;
    ts.list();
    expect(reads).toBe(3);
  });
  it('the plug-in shares one live toolset with the built in tools', async () => {
    const a = plugin.chatToolset();
    expect(plugin.chatToolset()).toBe(a);
    await a.ready;
    expect(a.list().length).toBeGreaterThan(0);
  });
});
