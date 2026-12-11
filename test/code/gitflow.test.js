import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createGitFlow, parseRemote, fallbackMessage, relatedIssues, branchName, pushAllowed } from '../../src/code/gitflow.js';
import { projectSettings, detectChecks, parseSlash, customCommands, activeHooks, runHooks, readInstructions } from '../../src/code/project.js';

const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
let base;
let work;
let bare;
let home;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-gitflow-'));
  home = path.join(base, 'home');
  bare = path.join(base, 'remote.git');
  work = path.join(base, 'work');
  g(base, 'init', '-q', '--bare', '-b', 'main', bare);
  const seed = path.join(base, 'seed');
  g(base, 'init', '-q', '-b', 'main', seed);
  g(seed, 'config', 'user.name', 'Test');
  g(seed, 'config', 'user.email', 't@example.invalid');
  fs.writeFileSync(path.join(seed, 'a.txt'), 'one\n');
  g(seed, 'add', '-A');
  g(seed, 'commit', '-q', '-m', 'first');
  g(seed, 'push', '-q', bare, 'main');
  g(base, 'clone', '-q', bare, work);
  g(work, 'config', 'user.name', 'Test');
  g(work, 'config', 'user.email', 't@example.invalid');
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe('git helpers', () => {
  it('parses remotes, writes plain messages, finds issues and branch names', () => {
    expect(parseRemote('git@github.com:acme/shop.git')).toEqual({ host: 'github.com', owner: 'acme', repo: 'shop', kind: 'github' });
    expect(parseRemote('https://gitlab.com/group/sub/proj.git')).toEqual({ host: 'gitlab.com', owner: 'group/sub', repo: 'proj', kind: 'gitlab' });
    expect(fallbackMessage([{ path: 'src/a.js', status: 'new' }, { path: 'b.js', status: 'modified' }])).toBe('Add a.js, update b.js');
    expect(fallbackMessage([], 'fix the login button.')).toBe('Fix the login button');
    expect(relatedIssues('fix #12 and issue 40', 'fix/#12')).toEqual([12, 40]);
    expect(branchName('Corrigir botão de login #12')).toBe('hivedesk/corrigir-botao-de-login-12');
    const s = { allowPushTo: [], protectedBranches: ['main', 'release'] };
    expect(pushAllowed({ branch: 'main', defaultBranch: 'main', settings: s }).ok).toBe(false);
    expect(pushAllowed({ branch: 'release', defaultBranch: 'main', settings: s }).ok).toBe(false);
    expect(pushAllowed({ branch: 'feat/x', defaultBranch: 'main', settings: s }).ok).toBe(true);
    expect(pushAllowed({ branch: 'main', defaultBranch: 'main', settings: { ...s, allowPushTo: ['main'] } }).ok).toBe(true);
    expect(pushAllowed({ branch: 'feat/x', defaultBranch: 'main', settings: s, force: true }).ok).toBe(false);
  });
});

describe('commit automatico and push automatico', () => {
  it('does nothing while commit automatico is off', async () => {
    const st = projectSettings({ root: work, home });
    const flow = createGitFlow({ root: work, settings: st.get });
    fs.writeFileSync(path.join(work, 'a.txt'), 'two\n');
    expect(await flow.afterStep({ task: 'change a' })).toEqual({ skipped: 'commit automatico is off' });
  });

  it('commits a passing step, never pushes to the default branch, and pushes a feature branch', async () => {
    const st = projectSettings({ root: work, home });
    st.patch({ autoCommit: true, autoPush: true });
    const flow = createGitFlow({ root: work, settings: st.get });
    fs.writeFileSync(path.join(work, 'a.txt'), 'two\n');
    expect(await flow.afterStep({ task: 'change a', passing: false })).toEqual({ skipped: 'the checks did not pass, so nothing was committed' });
    const r1 = await flow.afterStep({ task: 'update the first file' });
    expect(r1.committed.message).toBe('Update the first file');
    expect(r1.pushed).toEqual({ pushed: false, reason: 'main is the default branch; allow it for this project to push there' });
    expect(g(work, 'log', '-1', '--format=%s')).toBe('Update the first file');
    await flow.branch('feat/more');
    fs.writeFileSync(path.join(work, 'b.txt'), 'new\n');
    const r2 = await flow.afterStep({});
    expect(r2.committed.message).toBe('Add b.txt');
    expect(r2.pushed).toEqual({ pushed: true, branch: 'feat/more', remote: 'origin' });
    expect(g(bare, 'log', '-1', '--format=%s', 'feat/more')).toBe('Add b.txt');
    // Allowed for this project: main can be pushed too.
    st.patch({ allowPushTo: ['main'] });
    await flow.branch('main', { create: false });
    const p = await flow.push();
    expect(p.pushed).toBe(true);
    expect(g(bare, 'log', '-1', '--format=%s', 'main')).toBe('Update the first file');
  });

  it('opens a pull request on a feature branch through the API with an existing login', async () => {
    g(work, 'remote', 'set-url', '--push', 'origin', bare);
    g(work, 'remote', 'set-url', 'origin', 'https://github.com/acme/shop.git');
    g(work, 'remote', 'set-url', '--push', 'origin', bare);
    const st = projectSettings({ root: work, home });
    const calls = [];
    const fetch = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null, auth: init.headers.authorization });
      return new Response(JSON.stringify({ number: 7, title: 'x', html_url: 'https://github.com/acme/shop/pull/7', state: 'open', head: { ref: 'h' }, base: { ref: 'main' } }), { status: 201 });
    };
    const run = async (file, args) => (file === 'git' ? { code: 1, stdout: '', stderr: '' } : { code: -1, stdout: '', stderr: 'missing' });
    const flow = createGitFlow({ root: work, settings: st.get, fetch, run, env: { GITHUB_TOKEN: 'tok123' } });
    fs.writeFileSync(path.join(work, 'c.txt'), 'c\n');
    const r = await flow.openPr({ task: 'Add the c file for #5' });
    expect(r.opened).toBe(true);
    expect(r.via).toBe('api');
    expect(r.head).toBe('hivedesk/add-the-c-file-for-5');
    expect(r.body).toContain('Closes #5');
    expect(calls[0].url).toBe('https://api.github.com/repos/acme/shop/pulls');
    expect(calls[0].body).toMatchObject({ title: 'Add the c file for #5', head: 'hivedesk/add-the-c-file-for-5', base: 'main' });
    expect(calls[0].auth).toBe('Bearer tok123');
    expect(g(bare, 'log', '-1', '--format=%s', 'hivedesk/add-the-c-file-for-5')).toBe('Add the c file for #5');
  });
});

describe('project setup', () => {
  it('reads HIVEDESK.md, detects checks, parses slash commands and runs only trusted hooks', async () => {
    fs.writeFileSync(path.join(work, 'HIVEDESK.md'), 'Use tabs? No. Run npm test.\n');
    fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', lint: 'eslint .' } }));
    fs.writeFileSync(path.join(work, 'tsconfig.json'), '{}');
    fs.mkdirSync(path.join(work, '.hivedesk', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(work, '.hivedesk', 'commands', 'release.md'), '# Prepare a release\nBump to $ARGUMENTS.\n');
    fs.writeFileSync(path.join(work, '.hivedesk', 'hooks.json'), JSON.stringify({ hooks: [{ when: 'before', tools: ['edit'], command: 'npm run lint' }] }));
    expect(readInstructions(work)).toEqual({ file: 'HIVEDESK.md', text: 'Use tabs? No. Run npm test.\n', truncated: false });
    expect(detectChecks(work)).toEqual({ test: 'npm test', lint: 'npm run lint', typecheck: 'npx tsc --noEmit' });
    const custom = customCommands(work);
    expect(custom.release.summary).toBe('Prepare a release');
    expect(parseSlash('/release 2.0', custom)).toMatchObject({ kind: 'command', name: 'release', custom: { prompt: '# Prepare a release\nBump to 2.0.\n' } });
    expect(parseSlash('/commit')).toEqual({ kind: 'command', name: 'commit', args: '' });
    expect(parseSlash('/nope')).toEqual({ kind: 'unknown', name: 'nope' });
    expect(parseSlash('fix it')).toEqual({ kind: 'text', text: 'fix it' });
    const st = projectSettings({ root: work, home });
    let a = activeHooks(work, st.get());
    expect(a.hooks).toEqual([]);
    expect(a.untrusted).toHaveLength(1);
    st.patch({ trustedHooksHash: a.hash, hooks: [{ when: 'after', tools: ['*'], command: 'echo done' }] });
    a = activeHooks(work, st.get());
    expect(a.hooks.map((h) => `${h.source}:${h.when}:${h.command}`)).toEqual(['user:after:echo done', 'project:before:npm run lint']);
    const ran = [];
    const blocked = await runHooks(a.hooks, 'before', 'edit', async (c) => { ran.push(c); return { exitCode: 1, stdout: 'lint error', stderr: '' }; });
    expect(blocked.blocked).toBe(true);
    expect(blocked.output).toContain('lint error');
    const after = await runHooks(a.hooks, 'after', 'run', async (c) => { ran.push(c); return { exitCode: 0, stdout: 'done', stderr: '' }; });
    expect(after).toMatchObject({ blocked: false, ran: 1 });
    expect(ran).toEqual(['npm run lint', 'echo done']);
  });
});
