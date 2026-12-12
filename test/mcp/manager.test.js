import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMcpManager, splitArgs, parsePairs } from '../../src/mcp/manager.js';
import { normalizeServer } from '../../src/mcp/store.js';
import { fakeSpawn, regItem } from './fakes.js';

let home;
const managers = [];
const make = (o = {}) => { const m = createMcpManager({ home, platform: 'linux', ...o }); managers.push(m); return m; };
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mcp-mgr-')); });
afterEach(async () => {
  for (const m of managers.splice(0)) await m.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('helpers', () => {
  it('splits a typed command line with quotes', () => {
    expect(splitArgs('npx -y "@a/b c" \'d e\' f')).toEqual(['npx', '-y', '@a/b c', 'd e', 'f']);
  });
  it('reads KEY=value lines and header lines', () => {
    expect(parsePairs('A=1\nB = two=2\nbad\n')).toEqual({ A: '1', B: 'two=2' });
    expect(parsePairs('Authorization: Bearer x', ':')).toEqual({ Authorization: 'Bearer x' });
  });
});

describe('servers added by hand', () => {
  it('adds a command server, keeps env apart, lists its tools with permissions', async () => {
    const spawn = fakeSpawn();
    const m = make({ spawn });
    const s = m.add({ name: 'Notes', command: 'npx -y notes-server', env: 'NOTES_TOKEN=abc' });
    expect(s).toMatchObject({ id: 'notes', transport: 'stdio', command: 'npx', args: ['-y', 'notes-server'], envNames: ['NOTES_TOKEN'], enabled: true, permission: 'auto' });
    const plain = fs.readFileSync(path.join(home, 'mcp', 'servers.json'), 'utf8');
    expect(plain).not.toContain('abc');
    const secrets = fs.readFileSync(path.join(home, 'mcp', 'secrets.json'), 'utf8');
    expect(secrets).toContain('abc');
    if (process.platform !== 'win32') expect(fs.statSync(path.join(home, 'mcp', 'secrets.json')).mode & 0o777).toBe(0o600);
    const tools = await m.tools('notes');
    expect(tools.map((t) => [t.name, t.mode])).toEqual([['list_notes', 'free'], ['create_note', 'ask'], ['send_email', 'ask'], ['delete_note', 'ask']]);
    expect(spawn.spawns[0].env.NOTES_TOKEN).toBe('abc');
  });
  it('adds an HTTP server and refuses a bad address or empty command', () => {
    const m = make();
    expect(m.add({ url: 'https://mcp.example.com/mcp', headers: 'Authorization: Bearer t' })).toMatchObject({ transport: 'http', headerNames: ['Authorization'], name: 'mcp.example.com' });
    expect(() => m.add({ transport: 'http', url: 'ftp://x' })).toThrow(expect.objectContaining({ code: 'bad_request' }));
    expect(() => m.add({ command: '' })).toThrow(expect.objectContaining({ code: 'bad_request' }));
  });
  it('gives unique ids and survives a restart from disk', () => {
    const m = make();
    m.add({ name: 'Same', command: 'a' });
    expect(m.add({ name: 'Same', command: 'b' }).id).toBe('same-2');
    const again = make();
    expect(again.list().map((s) => s.id)).toEqual(['same', 'same-2']);
  });
});

describe('the confirmation rule', () => {
  it('runs read tools freely and asks before writing or sending', async () => {
    const spawn = fakeSpawn();
    const m = make({ spawn });
    m.add({ name: 'Notes', command: 'notes' });
    expect((await m.callTool('notes__list_notes')).text).toBe('done list_notes');
    const asked = [];
    const no = await m.callTool('notes__send_email', { to: 'prof@uni.br' }, { confirm: (r) => { asked.push(r); return false; } });
    expect(no).toMatchObject({ ok: false, refused: true });
    expect(asked[0]).toMatchObject({ tool: 'send_email', kind: 'send', serverName: 'Notes' });
    const noConfirm = await m.callTool('notes__create_note', { text: 'x' });
    expect(noConfirm.refused).toBe(true);
    const yes = await m.callTool('notes__create_note', { text: 'x' }, { confirm: async () => true });
    expect(yes).toMatchObject({ ok: true, text: 'done create_note' });
    expect(spawn.calls.map((c) => c.name)).toEqual(['list_notes', 'create_note']);
  });
  it('per tool allow skips the question except for steps that cannot be undone', async () => {
    const m = make({ spawn: fakeSpawn() });
    m.add({ name: 'Notes', command: 'notes' });
    m.setToolPermission('notes', 'create_note', 'allow');
    m.setToolPermission('notes', 'delete_note', 'allow');
    expect((await m.callTool('notes__create_note', {})).ok).toBe(true);
    expect((await m.callTool('notes__delete_note', { id: '1' })).refused).toBe(true);
  });
  it('a read only server hides and blocks tools that change things; ask asks for every tool', async () => {
    const m = make({ spawn: fakeSpawn() });
    m.add({ name: 'Notes', command: 'notes' });
    m.setPermission('notes', 'readonly');
    const listed = await m.listEnabledTools();
    expect(listed.map((t) => t.name)).toEqual(['list_notes']);
    expect((await m.callTool('notes__create_note', {}, { confirm: () => true })).blocked).toBe(true);
    m.setPermission('notes', 'ask');
    expect((await m.callTool('notes__list_notes')).refused).toBe(true);
  });
  it('disabled servers are left out and refuse calls', async () => {
    const m = make({ spawn: fakeSpawn() });
    m.add({ name: 'Notes', command: 'notes' });
    await m.setEnabled('notes', false);
    expect(await m.listEnabledTools()).toEqual([]);
    await expect(m.callTool('notes__list_notes')).rejects.toMatchObject({ code: 'disabled' });
  });
  it('a server that cannot start is skipped with its reason', async () => {
    const m = make({ spawn: fakeSpawn({ fail: true }) });
    m.add({ name: 'Broken', command: 'npx broken' });
    expect(await m.listEnabledTools()).toEqual([]);
    expect(m.get('broken').error).toMatch(/Node\.js is not installed/);
  });
});

describe('store installs', () => {
  const entry = normalizeServer(regItem('io.github.acme/notes', {
    title: 'Acme Notes', version: '1.0.0',
    packages: [{ registryType: 'npm', identifier: '@acme/notes', version: '1.0.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'ACME_KEY', isRequired: true, isSecret: true }] }]
  }));
  it('installs with the filled values, refuses a duplicate, updates keeping the values', async () => {
    const spawn = fakeSpawn();
    const m = make({ spawn });
    expect(() => m.install(entry, {})).toThrow(expect.objectContaining({ code: 'missing_inputs' }));
    const s = m.install(entry, { values: { 'env:ACME_KEY': 'k1' } });
    expect(s).toMatchObject({ source: 'store', catalogId: 'io.github.acme/notes', optionKey: expect.any(String), version: '1.0.0', kind: 'npx', args: ['-y', '@acme/notes@1.0.0'], envNames: ['ACME_KEY'] });
    expect(() => m.install(entry, { values: { 'env:ACME_KEY': 'k1' } })).toThrow(expect.objectContaining({ code: 'exists' }));
    const newer = { ...entry, version: '1.1.0', packages: [{ ...entry.packages[0], version: '1.1.0' }] };
    const u = await m.update(s.id, newer);
    expect(u).toMatchObject({ version: '1.1.0', args: ['-y', '@acme/notes@1.1.0'] });
    await m.tools(s.id);
    expect(spawn.spawns[0].env.ACME_KEY).toBe('k1');
    await m.remove(s.id);
    expect(m.list()).toEqual([]);
    expect(fs.readFileSync(path.join(home, 'mcp', 'secrets.json'), 'utf8')).not.toContain('k1');
  });
});

describe('built in tools', () => {
  it('are listed first and use their own confirmation', async () => {
    const builtin = {
      id: 'hivedesk',
      listTools: () => [{ name: 'files_read', description: 'Reads a file.' }, { name: 'files_delete', description: 'Deletes a file.' }],
      confirmFor: (name) => (name === 'files_delete' ? { kind: 'delete', reason: 'deletes files' } : null),
      callTool: async (name) => ({ content: [{ type: 'text', text: `ran ${name}` }] })
    };
    const m = make({ builtin });
    const tools = await m.listEnabledTools();
    expect(tools.map((t) => [t.id, t.mode])).toEqual([['hivedesk__files_read', 'free'], ['hivedesk__files_delete', 'ask']]);
    expect((await m.callTool('hivedesk__files_read')).text).toBe('ran files_read');
    expect((await m.callTool('hivedesk__files_delete', {}, { confirm: () => false })).refused).toBe(true);
  });
});
