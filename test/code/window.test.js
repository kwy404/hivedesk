// The commands the Dev mode project window (ui/devpro) uses on the coding engine: open a folder, the file tree,
// read and save a file (with a checkpoint, so undo puts it back), run a command in the project (asking before one
// that reaches outside it), and review a proposed change as a diff, accept it per hunk and apply it.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import codePlugin from '../../src/code/index.js';

let dir;
let home;
let server;
let frames;
let plugin;
const call = (type, data) => server.commands.get(type)({ root: dir, ...data }, null, { origin: { kind: 'user' } });
const write = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-devpro-')));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-devpro-home-'));
  write('main.js', "console.log('hello from ' + require('./name.js'));\n");
  write('name.js', "module.exports = 'the project';\n");
  write('src/util.js', 'export const one = 1;\n');
  const commands = new Map();
  server = { commands, command: (type, fn) => commands.set(type, fn) };
  frames = [];
  plugin = codePlugin({ bus: { live: (type, data) => frames.push({ type, data }) }, server, config: { home }, chat: async () => ({ text: '{}' }) });
});
afterEach(() => {
  plugin.close();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('the project window commands', () => {
  it('opens a folder and lists its tree', async () => {
    const o = await call('code.open', {});
    expect(fs.realpathSync.native(o.root)).toBe(fs.realpathSync.native(dir));
    expect(o.stats.files).toBe(3);
    const tree = await call('code.tree', { depth: 4 });
    expect(tree.children.map((c) => c.name).sort()).toEqual(['main.js', 'name.js', 'src']);
    expect(tree.children.find((c) => c.name === 'src').children).toEqual([{ name: 'util.js' }]);
  });

  it('saves an edit with a checkpoint, shows a new file in the tree, and undo puts it back', async () => {
    await call('code.open', {});
    const r = await call('code.write', { path: 'name.js', text: "module.exports = 'HiveDesk';\n" });
    expect(r).toMatchObject({ path: 'name.js', created: false });
    expect(read('name.js')).toBe("module.exports = 'HiveDesk';\n");
    expect((await call('code.read', { path: 'name.js' })).text).toContain('HiveDesk');
    const n = await call('code.write', { path: 'docs/notes.md', text: '# Notes\n' });
    expect(n.created).toBe(true);
    const tree = await call('code.tree', { depth: 4 });
    expect(tree.children.map((c) => c.name)).toContain('docs');
    expect((await call('code.checkpoints', {})).checkpoints.length).toBe(2);
    await call('code.undo', { id: r.checkpoint });
    expect(read('name.js')).toBe("module.exports = 'the project';\n");
    expect(fs.existsSync(path.join(dir, 'docs', 'notes.md'))).toBe(false);
    await expect(call('code.write', { path: '../outside.txt', text: 'x' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(call('code.write', { path: '.git/config', text: 'x' })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('runs a command in the project and streams its output', async () => {
    await call('code.open', {});
    await call('code.write', { path: 'name.js', text: "module.exports = 'HiveDesk';\n" });
    const r = await call('code.exec', { command: 'node main.js' });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('hello from HiveDesk');
    expect(frames.some((f) => f.type === 'code.event' && f.data.type === 'output' && f.data.text.includes('hello from HiveDesk'))).toBe(true);
    const bad = await call('code.exec', { command: 'node -e "process.exit(3)"' });
    expect(bad.exitCode).toBe(3);
  });

  it('asks before a command that reaches outside the project; a no does not run it', async () => {
    await call('code.open', {});
    const outside = path.join(os.tmpdir(), `hd-devpro-outside-${process.pid}.txt`);
    const p = call('code.exec', { command: `node -e "require('fs').writeFileSync(process.argv[1], 'x')" ${outside}` });
    let q;
    for (let i = 0; i < 200 && !q; i++) { q = frames.find((f) => f.type === 'code.confirm')?.data; if (!q) await new Promise((r) => setTimeout(r, 10)); }
    expect(q.kind).toBe('command');
    await call('code.answer', { id: q.id, yes: false });
    const r = await p;
    expect(r.refused).toBe(true);
    expect(fs.existsSync(outside)).toBe(false);
  });

  it('a proposed change shows as a diff with parts to accept or reject, and apply writes the accepted ones', async () => {
    await call('code.open', {});
    const before = read('main.js');
    const proposed = `// greets\n${before}console.log('bye');\n`;
    const r = await call('code.write', { path: 'main.js', text: proposed, review: true });
    expect(r.review).toBe(true);
    expect(read('main.js')).toBe(before);
    const view = await call('code.changes', {});
    expect(view.files).toHaveLength(1);
    const f = view.files[0];
    expect(f).toMatchObject({ path: 'main.js', kind: 'modified', added: 2, removed: 0 });
    expect(f.patch).toContain("+console.log('bye');");
    expect(f.hunks.length).toBe(2);
    await call('code.decide', { file: 'main.js', hunk: f.hunks[0].id, decision: 'accept' });
    await call('code.decide', { file: 'main.js', hunk: f.hunks[1].id, decision: 'reject' });
    const applied = await call('code.apply', {});
    expect(applied.written).toEqual(['main.js']);
    expect(read('main.js')).toBe(`// greets\n${before}`);
    await call('code.undo', { id: applied.checkpoint });
    expect(read('main.js')).toBe(before);
  });
});
