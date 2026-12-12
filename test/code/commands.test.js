import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSession } from '../../src/code/agent.js';
import { createController } from '../../src/code/commands.js';
import { createTaskManager } from '../../src/code/tasks.js';
import { createFakeBrain } from '../../src/brain/fake.js';

let dir;
let home;
const write = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

function scripted(list) {
  const brain = createFakeBrain({ respond: (messages, opts, n) => { const x = list[n] ?? { thought: 'end', tool: 'done', args: { summary: 'Out of script.' } }; return typeof x === 'function' ? x(messages) : x; } });
  return { brain, chat: (m, op) => brain.chat(m, op) };
}

function sampleRepo() {
  write('package.json', JSON.stringify({ name: 'sample', type: 'module', scripts: { test: 'node test.js' } }));
  write('src/sum.js', 'export function sum(a, b) {\n  return a - b;\n}\n');
  write('test.js', "import { sum } from './src/sum.js';\nif (sum(2, 3) !== 5) { console.error('sum(2, 3) should be 5, got ' + sum(2, 3)); process.exit(1); }\nconsole.log('ok');\n");
}

async function controller(list, extra = {}) {
  const { brain, chat } = scripted(list);
  const session = await createSession({ root: dir, home, chat });
  session.settings.patch({ checks: fs.existsSync(path.join(dir, 'test.js')) ? { test: 'node test.js' } : { test: null } });
  return { brain, session, c: createController({ session, ...extra }) };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cmd-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cmd-home-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('slash commands', () => {
  it('lists the built in and the project commands, and refuses unknown ones', async () => {
    sampleRepo();
    write('.hivedesk/commands/release.md', '# Prepare a release\nBump the version to $ARGUMENTS.\n');
    const { c } = await controller([]);
    const help = await c.run('/help');
    expect(help.text).toContain('/undo');
    expect(help.text).toContain('Prepare a release (project command)');
    expect((await c.run('/nope')).kind).toBe('error');
    expect((await c.run('   ')).kind).toBe('noop');
  });

  it('plan mode shows a plan and waits; /act approves it and the change is made with checks', async () => {
    sampleRepo();
    const { c, session } = await controller([
      { summary: 'Fix sum', steps: [{ title: 'Use +', files: ['src/sum.js'] }, { title: 'Run the tests' }] },
      { thought: 'fix', tool: 'edit', args: { path: 'src/sum.js', search: 'a - b', replace: 'a + b' } },
      { thought: 'done', tool: 'done', args: { summary: 'sum adds now.' } }
    ]);
    const plan = await c.run('sum is wrong');
    expect(plan.kind).toBe('plan');
    expect(plan.text).toContain('1. Use + [src/sum.js]');
    expect(read('src/sum.js')).toContain('a - b');
    const r = await c.run('/act');
    expect(r.kind).toBe('act');
    expect(r.text).toContain('Checks: passing');
    expect(read('src/sum.js')).toContain('a + b');
    expect(session.plan.state).toBe('done');
    // Mode stayed plan: a new request shows a plan again.
    expect(c.mode()).toBe('plan');
  });

  it('/act switches to act mode; /reject puts every change back and /undo brings back a step', async () => {
    write('a.txt', 'one\ntwo\n');
    const { c } = await controller([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'two', replace: 'TWO' } },
      { thought: 'x', tool: 'done', args: { summary: 'ok' } }
    ]);
    expect((await c.run('/act')).data).toEqual({ mode: 'act' });
    await c.run('capitalize two');
    expect(read('a.txt')).toBe('one\nTWO\n');
    const d = await c.run('/diff');
    expect(d.text).toContain('+TWO');
    await c.run('/reject');
    expect(read('a.txt')).toBe('one\ntwo\n');
    const list = await c.run('/checkpoints');
    expect(list.data.length).toBeGreaterThan(0);
    const u = await c.run('/undo');
    expect(u.kind).toBe('undo');
  });

  it('runs a project command with its arguments, and /test reports passing checks', async () => {
    sampleRepo();
    write('src/sum.js', 'export function sum(a, b) {\n  return a + b;\n}\n');
    write('.hivedesk/commands/bump.md', 'Bump the version to $ARGUMENTS.\n');
    const { c, brain } = await controller([{ thought: 'x', tool: 'done', args: { summary: 'nothing to do' } }]);
    await c.run('/bump 2.0.0');
    expect(brain.calls[0].messages[1].content).toBe('Bump the version to 2.0.0.\n');
    const t = await c.run('/test');
    expect(t.text).toBe('All passing: test.');
  });

  it('/settings turns commit automatico and push automatico on, and /status shows git', async () => {
    sampleRepo();
    g('init', '-q', '-b', 'main');
    const { c, session } = await controller([]);
    const r = await c.run('/settings commit=on push=on allow-push=main');
    expect(r.text).toContain('commit automatico: on');
    expect(r.text).toContain('push automatico: on');
    expect(session.settings.get()).toMatchObject({ autoCommit: true, autoPush: true, allowPushTo: ['main'] });
    const st = await c.run('/status');
    expect(st.text).toContain('On main');
    expect(st.text).toContain('package.json');
  });

  it('runs act in the background as a task with progress', async () => {
    write('a.txt', 'x\n');
    const tasks = createTaskManager({ home });
    const { c } = await controller([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'x', replace: 'y' } },
      { thought: 'x', tool: 'done', args: { summary: 'changed x' } }
    ], { tasks });
    await c.run('/act');
    const r = await c.run('change x', { background: true });
    expect(r.kind).toBe('task');
    const t = await tasks.wait(r.data.taskId);
    expect(t.state).toBe('done');
    expect(t.result.text).toContain('changed x');
    expect(read('a.txt')).toBe('y\n');
    expect((await c.run('/tasks')).text).toContain('done');
    tasks.close();
  });

  it('review mode keeps changes off the disk until /accept', async () => {
    write('a.txt', 'x\n');
    const { c } = await controller([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'x', replace: 'y' } },
      { thought: 'x', tool: 'done', args: { summary: 'ok' } }
    ]);
    await c.run('/act');
    await c.run('change x', { live: false });
    expect(read('a.txt')).toBe('x\n');
    await c.run('/accept');
    expect(read('a.txt')).toBe('y\n');
  });
});

describe('/watch: a CI-like command fixed in a loop', () => {
  it('runs the command, hands the failure to the agent, runs it again, and commits only once it passes', async () => {
    sampleRepo();
    write('ci.js', "import { sum } from './src/sum.js';\nif (sum(2, 3) !== 5) { console.error('CI: sum(2, 3) gave ' + sum(2, 3)); process.exit(1); }\nconsole.log('CI green');\n");
    g('init', '-q'); g('config', 'user.name', 't'); g('config', 'user.email', 't@t'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start');
    let seen = '';
    const { c, session } = await controller([
      (messages) => { seen = messages[1].content; return { thought: 'fix', tool: 'edit', args: { path: 'src/sum.js', search: 'a - b', replace: 'a + b' } }; },
      { thought: 'done', tool: 'done', args: { summary: 'sum adds now.' } },
      { summary: 'x', body: 'y' }
    ]);
    session.settings.patch({ autoCommit: true, checks: { test: null, ci: 'node ci.js' } });
    const before = Number(g('rev-list', '--count', 'HEAD'));
    const r = await c.run('/watch');
    expect(seen).toContain('CI: sum(2, 3) gave -1');
    expect(r.kind).toBe('watch');
    expect(r.data.ok).toBe(true);
    expect(r.data.rounds.map((x) => x.ok)).toEqual([false, true]);
    expect(r.data.changed).toEqual(['src/sum.js']);
    expect(read('src/sum.js')).toContain('a + b');
    expect(Number(g('rev-list', '--count', 'HEAD'))).toBe(before + 1);
  });

  it('says what to watch when no command is set, and stops after the fix rounds', async () => {
    sampleRepo();
    write('ci.js', "process.exit(2);\n");
    const { c, session } = await controller([
      { thought: 'try', tool: 'write', args: { path: 'note.txt', content: 'tried' } },
      { thought: 'done', tool: 'done', args: { summary: 'tried' } }
    ]);
    expect((await c.run('/watch')).kind).toBe('error');
    session.settings.patch({ maxFixRounds: 1, checks: { test: null } });
    const r = await c.run('/watch node ci.js');
    expect(r.data.ok).toBe(false);
    expect(r.data.rounds.length).toBe(2);
    expect(r.text).toMatch(/still fails after 1 fix round/);
  });
});
