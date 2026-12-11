import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openRepo, extractSymbols, parseRipgrepJson, resolveInside, languageOf } from '../../src/code/repo.js';
import { computeHunks, applyHunks, createChangeSet } from '../../src/code/review.js';
import { createCheckpoints } from '../../src/code/checkpoints.js';

let dir;
let home;
const write = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-code-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-home-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('symbols by language', () => {
  it('finds functions, classes, types and methods in JS and TS', () => {
    const src = [
      'export async function createUser(name) {',
      '  return name;',
      '}',
      'export class Store {',
      '  save(item) {',
      '    if (item) {',
      '    }',
      '  }',
      '}',
      'const add = (a, b) => a + b;',
      'export interface User { id: string }',
      'export type Id = string;',
      '// function notThis() {}'
    ].join('\n');
    const s = extractSymbols(src, 'ts');
    expect(s.map((x) => `${x.kind}:${x.name}:${x.line}`)).toEqual(['function:createUser:1', 'class:Store:4', 'method:save:5', 'function:add:10', 'interface:User:11', 'type:Id:12']);
  });
  it('covers Python, Go and Rust', () => {
    expect(extractSymbols('class A:\n    def run(self):\n        pass\nasync def main():\n', 'py').map((x) => x.name)).toEqual(['A', 'run', 'main']);
    expect(extractSymbols('func (s *Srv) Start() error {\n}\ntype Srv struct {\n}\n', 'go').map((x) => x.name)).toEqual(['Start', 'Srv']);
    expect(extractSymbols('pub fn parse(x: &str) {}\npub struct Token;\nimpl Display for Token {\n', 'rs').map((x) => x.name)).toEqual(['parse', 'Token', 'Token']);
    expect(languageOf('a/b.tsx')).toBe('ts');
    expect(languageOf('Makefile')).toBe('sh');
  });
});

describe('opening and indexing a folder', () => {
  it('builds the tree, symbols, search and relevant places, honoring .gitignore', async () => {
    write('src/auth/login.js', 'export function checkPassword(user, pass) {\n  return user.hash === hash(pass);\n}\n');
    write('src/db.js', 'export class Database {\n  connect() {\n  }\n}\n// TODO: pool\n');
    write('README.md', '# Demo\n\n## Login\nUsers sign in with a password.\n');
    write('.gitignore', 'dist/\n');
    write('dist/bundle.js', 'function checkPassword() {}\n');
    write('node_modules/x/index.js', 'function hidden() {}\n');
    const repo = await openRepo(dir, { rg: null });
    expect(repo.paths().sort()).toEqual(['.gitignore', 'README.md', 'src/auth/login.js', 'src/db.js']);
    expect(repo.stats.files).toBe(4);
    expect(repo.treeText()).toContain('src/\n  auth/\n    login.js');
    expect(repo.symbols('checkPassword')).toEqual([{ name: 'checkPassword', kind: 'function', line: 1, path: 'src/auth/login.js' }]);
    expect(repo.symbols('', { file: 'src/db.js' }).map((s) => s.name)).toEqual(['Database', 'connect']);
    const found = await repo.search('todo');
    expect(found.engine).toBe('js');
    expect(found.hits).toEqual([{ path: 'src/db.js', line: 5, col: 4, text: '// TODO: pool' }]);
    const rel = repo.relevant('where is the password checked at login?');
    expect(rel[0].path).toBe('src/auth/login.js');
    expect(repo.read('src/db.js', { from: 2, to: 3 })).toBe('  connect() {\n  }');
  });
  it('uses ripgrep output when ripgrep answers', async () => {
    write('a.js', 'x\n');
    const calls = [];
    const run = async (file, args) => {
      calls.push([file, ...args]);
      if (args[0] === '--version') return { code: 0, stdout: 'ripgrep 14', stderr: '' };
      return { code: 0, stdout: JSON.stringify({ type: 'match', data: { path: { text: './a.js' }, line_number: 1, lines: { text: 'x\n' }, submatches: [{ start: 0 }] } }) + '\n', stderr: '' };
    };
    const repo = await openRepo(dir, { run });
    const r = await repo.search('x', { glob: '*.js' });
    expect(r).toEqual({ engine: 'ripgrep', hits: [{ path: 'a.js', line: 1, col: 1, text: 'x' }] });
    expect(calls[1]).toContain('--fixed-strings');
    expect(calls[1]).toContain('*.js');
  });
  it('parses ripgrep json and refuses paths outside the root', () => {
    expect(parseRipgrepJson('{"type":"begin"}\nnot json\n')).toEqual([]);
    expect(() => resolveInside(dir, '../etc/passwd')).toThrow(/inside the project/);
    expect(() => resolveInside(dir, '.git/config')).toThrow(/off limits/);
  });
});

describe('hunks', () => {
  const before = 'a\nb\nc\nd\ne\nf\ng\n';
  const after = 'a\nB\nc\nd\ne\nF\ng\nh\n';
  it('splits changes into separate hunks', () => {
    const h = computeHunks(before, after);
    expect(h.map((x) => [x.oldStart, x.removed, x.added])).toEqual([[2, ['b'], ['B']], [6, ['f'], ['F']], [8, [], ['h']]]);
  });
  it('applies only the accepted hunks', () => {
    expect(applyHunks(before, after, [0])).toBe('a\nB\nc\nd\ne\nf\ng\n');
    expect(applyHunks(before, after, [1, 2])).toBe('a\nb\nc\nd\ne\nF\ng\nh\n');
    expect(applyHunks(before, after, [])).toBe(before);
    expect(applyHunks(before, after, [0, 1, 2])).toBe(after);
  });
});

describe('change sets and checkpoints', () => {
  it('proposes edits across files, applies accepted hunks, and undoes them in one step', async () => {
    write('a.js', 'one\ntwo\nthree\nfour\nfive\n');
    write('b.js', 'keep\n');
    const cks = createCheckpoints({ root: dir, home });
    const set = createChangeSet({ root: dir, title: 'rename' });
    expect(set.proposeEdit('a.js', 'two', 'TWO')).toEqual({ ok: true });
    expect(set.proposeEdit('a.js', 'five', 'FIVE')).toEqual({ ok: true });
    expect(set.proposeEdit('a.js', 'missing', 'x').ok).toBe(false);
    set.propose('c.js', 'new file\n');
    set.propose('b.js', null);
    const v = set.view();
    expect(v.files.map((f) => `${f.path}:${f.kind}:${f.hunks.length}`)).toEqual(['a.js:modified:2', 'c.js:new:1', 'b.js:deleted:1']);
    set.decide('a.js', 0, 'accept');
    set.decide('a.js', 1, 'reject');
    set.decide('c.js', null, 'accept');
    const r = await set.apply({ checkpoints: cks });
    expect(r.written.sort()).toEqual(['a.js', 'c.js']);
    expect(r.skipped).toEqual(['b.js']);
    expect(read('a.js')).toBe('one\nTWO\nthree\nfour\nfive\n');
    expect(read('c.js')).toBe('new file\n');
    expect(fs.existsSync(path.join(dir, 'b.js'))).toBe(true);
    const list = cks.list();
    expect(list[0]).toMatchObject({ id: r.checkpoint, files: ['a.js', 'c.js'] });
    const u = await cks.undo(r.checkpoint);
    expect(u.restored).toEqual(['a.js']);
    expect(u.removed).toEqual(['c.js']);
    expect(read('a.js')).toBe('one\ntwo\nthree\nfour\nfive\n');
    expect(fs.existsSync(path.join(dir, 'c.js'))).toBe(false);
    // The undo can be undone.
    await cks.undo(u.redo);
    expect(read('a.js')).toBe('one\nTWO\nthree\nfour\nfive\n');
  });
  it('undo of an older checkpoint rolls back every later step too', async () => {
    write('a.txt', 'v1\n');
    const cks = createCheckpoints({ root: dir, home });
    const c1 = await cks.create(['a.txt'], { label: 'step 1' });
    write('a.txt', 'v2\n');
    await cks.create(['a.txt', 'b.txt'], { label: 'step 2' });
    write('a.txt', 'v3\n');
    write('b.txt', 'new\n');
    await cks.undo(c1.id);
    expect(read('a.txt')).toBe('v1\n');
    expect(fs.existsSync(path.join(dir, 'b.txt'))).toBe(false);
    const last = await cks.undoLast();
    expect(last.checkpoint.label).toBe('step 2');
  });
});
