import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSession, parseJsonAnswer, normalizePlan } from '../../src/code/agent.js';
import { createTaskManager } from '../../src/code/tasks.js';
import { createFakeBrain } from '../../src/brain/fake.js';

let dir;
let home;
const write = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

/** A fake brain that plays a list of answers in order (a function gets the messages). */
function scripted(list) {
  const brain = createFakeBrain({ respond: (messages, opts, n) => { const x = list[n] ?? { thought: 'end', tool: 'done', args: { summary: 'Out of script.' } }; return typeof x === 'function' ? x(messages) : x; } });
  return { brain, chat: (m, op) => brain.chat(m, op) };
}

function sampleRepo() {
  write('package.json', JSON.stringify({ name: 'sample', type: 'module', scripts: { test: 'node test.js' } }));
  write('src/sum.js', 'export function sum(a, b) {\n  return a - b;\n}\n');
  write('test.js', "import { sum } from './src/sum.js';\nif (sum(2, 3) !== 5) { console.error('sum(2, 3) should be 5, got ' + sum(2, 3)); process.exit(1); }\nconsole.log('ok');\n");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-agent-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-agent-home-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('answers about the code', () => {
  it('answers with file:line sources from the index', async () => {
    sampleRepo();
    const { brain, chat } = scripted(['The sum function in src/sum.js:1 subtracts instead of adding.']);
    const s = await createSession({ root: dir, home, chat });
    const r = await s.ask('what does the sum function do?');
    expect(r.answer).toContain('src/sum.js:1');
    expect(r.sources[0]).toEqual({ path: 'src/sum.js', line: 1 });
    expect(brain.calls[0].messages[1].content).toContain('return a - b;');
  });
});

describe('plan mode and act mode', () => {
  it('shows a plan, lets the person edit it, then follows the approved plan', async () => {
    sampleRepo();
    const { brain, chat } = scripted([
      { summary: 'Fix sum', steps: [{ title: 'Change the operator', files: ['src/sum.js'], detail: 'use +' }, { title: 'Run the tests' }] },
      { thought: 'read', tool: 'read', args: { path: 'src/sum.js' } },
      { thought: 'fix', tool: 'edit', args: { path: 'src/sum.js', search: 'a - b', replace: 'a + b' } },
      { thought: 'finished', tool: 'done', args: { summary: 'sum adds now.' } }
    ]);
    const s = await createSession({ root: dir, home, chat });
    s.settings.patch({ checks: { test: 'node test.js' } });
    const plan = await s.makePlan('sum is wrong, fix it');
    expect(plan.state).toBe('proposed');
    expect(plan.steps.map((x) => x.title)).toEqual(['Change the operator', 'Run the tests']);
    expect(read('src/sum.js')).toContain('a - b');
    const edited = s.editPlan({ steps: [...plan.steps, { title: 'Say what changed' }] });
    expect(edited.state).toBe('edited');
    const r = await s.act('sum is wrong, fix it', { approvedPlan: edited });
    expect(brain.calls[1].messages[1].content).toContain('3. Say what changed');
    expect(r.summary).toBe('sum adds now.');
    expect(r.checks.ok).toBe(true);
    expect(read('src/sum.js')).toContain('a + b');
    expect(r.review.files[0]).toMatchObject({ path: 'src/sum.js', kind: 'modified', added: 1, removed: 1 });
    expect(s.plan.state).toBe('done');
  });

  it('runs the checks, feeds failures back and fixes them in a loop, then commits automatically', async () => {
    sampleRepo();
    g('init', '-q', '-b', 'work');
    g('config', 'user.name', 'T');
    g('config', 'user.email', 't@example.invalid');
    g('add', '-A');
    g('commit', '-q', '-m', 'start');
    const events = [];
    const { brain, chat } = scripted([
      { thought: 'wrong guess', tool: 'edit', args: { path: 'src/sum.js', search: 'a - b', replace: 'a * b' } },
      { thought: 'done', tool: 'done', args: { summary: 'fixed' } },
      (messages) => {
        expect(messages[messages.length - 1].content).toContain('sum(2, 3) should be 5, got 6');
        return { thought: 'real fix', tool: 'edit', args: { path: 'src/sum.js', search: 'a * b', replace: 'a + b' } };
      },
      { thought: 'done', tool: 'done', args: { summary: 'sum adds the two numbers.' } },
      'Fix the failing test'
    ]);
    const s = await createSession({ root: dir, home, chat, onEvent: (e) => events.push(e) });
    s.settings.patch({ checks: { test: 'node test.js' }, autoCommit: true });
    const r = await s.act('fix the failing test');
    expect(r.checks.ok).toBe(true);
    expect(events.filter((e) => e.type === 'fix')).toHaveLength(1);
    expect(r.git.committed.message).toBe('Fix the failing test');
    expect(g('log', '-1', '--format=%s')).toBe('Fix the failing test');
    expect(g('status', '--porcelain')).toBe('');
    expect(brain.calls).toHaveLength(5);
    expect(brain.calls[4].messages[1].content).toContain('-  return a - b;');
  });

  it('keeps changes for review without touching the disk, then writes only accepted hunks', async () => {
    write('a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n');
    const { chat } = scripted([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'two', replace: 'TWO' } },
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'six', replace: 'SIX' } },
      { thought: 'x', tool: 'read', args: { path: 'a.txt' } },
      { thought: 'x', tool: 'done', args: { summary: 'two edits' } }
    ]);
    const s = await createSession({ root: dir, home, chat });
    const r = await s.act('capitalize', { live: false });
    expect(read('a.txt')).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');
    expect(r.review.files[0].hunks).toHaveLength(2);
    await s.decide('a.txt', 0, 'accept', { live: false });
    await s.decide('a.txt', 1, 'reject', { live: false });
    const w = await s.applyReviewed();
    expect(w.written).toEqual(['a.txt']);
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\nfive\nsix\n');
    await s.undo(w.checkpoint);
    expect(read('a.txt')).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');
  });

  it('in live mode a rejected hunk goes back on disk, and any step can be undone', async () => {
    write('a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n');
    const { chat } = scripted([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'two', replace: 'TWO' } },
      { thought: 'x', tool: 'write', args: { path: 'b.txt', content: 'new\n' } },
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'six', replace: 'SIX' } },
      { thought: 'x', tool: 'done', args: { summary: 'ok' } }
    ]);
    const s = await createSession({ root: dir, home, chat });
    const r = await s.act('change things');
    expect(r.checkpoints).toHaveLength(3);
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\nfive\nSIX\n');
    await s.decide('a.txt', 1, 'reject');
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\nfive\nsix\n');
    // Undo from the second step: b.txt goes away, the first edit stays.
    await s.undo(r.checkpoints[1]);
    expect(fs.existsSync(path.join(dir, 'b.txt'))).toBe(false);
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\nfive\nsix\n');
  });
});

describe('hooks, MCP tools and sub-agents', () => {
  it('a failing before hook stops the tool, and its output reaches the model', async () => {
    write('a.txt', 'x\n');
    write('.hivedesk/hooks.json', JSON.stringify([{ when: 'before', tools: ['edit'], command: 'node -e "process.exit(3)"' }]));
    const { brain, chat } = scripted([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'x', replace: 'y' } },
      { thought: 'x', tool: 'done', args: { summary: 'blocked' } }
    ]);
    const s = await createSession({ root: dir, home, chat });
    // Untrusted project hooks do not run at all.
    let r = await s.act('edit');
    expect(read('a.txt')).toBe('y\n');
    write('a.txt', 'x\n');
    const { activeHooks } = await import('../../src/code/project.js');
    s.settings.patch({ trustedHooksHash: activeHooks(dir, s.settings.get()).hash });
    brain.calls.length = 0;
    const again = scripted([
      { thought: 'x', tool: 'edit', args: { path: 'a.txt', search: 'x', replace: 'y' } },
      { thought: 'x', tool: 'done', args: { summary: 'blocked' } }
    ]);
    const s2 = await createSession({ root: dir, home, chat: again.chat });
    r = await s2.act('edit');
    expect(read('a.txt')).toBe('x\n');
    expect(again.brain.calls[1].messages.some((m) => m.content.includes('A hook before edit stopped it'))).toBe(true);
    expect(r.changed).toEqual([]);
  });

  it('calls MCP tools and runs explore and review sub-agents in parallel, with implementers kept to their files', async () => {
    write('a.js', 'export const a = 1;\n');
    write('b.js', 'export const b = 2;\n');
    const mcpCalls = [];
    const mcp = { list: () => [{ name: 'issues.get', description: 'tracker: read an issue', params: { id: 'number' } }], has: (n) => n === 'issues.get', run: async (call) => { mcpCalls.push(call); return { text: 'Issue 4: rename a to alpha' }; } };
    const { brain, chat } = scripted((() => {
      const steps = [
        { thought: 'issue', tool: 'issues.get', args: { id: 4 } },
        { thought: 'split', tool: 'parallel', args: { tasks: [{ role: 'explore', task: 'where is a used?' }, { role: 'implement', task: 'rename in a.js', files: ['a.js'] }] } }
      ];
      // The two sub-agents share the brain; answer by role.
      const role = (m) => (m[0].content.startsWith('You are an explorer') ? 'explore' : m[0].content.startsWith('You are an implementer') ? 'implement' : 'main');
      const byRole = {
        explore: [{ thought: 'x', tool: 'search', args: { query: 'a =' } }, { thought: 'x', tool: 'done', args: { summary: 'a is defined in a.js:1' } }],
        implement: [{ thought: 'x', tool: 'edit', args: { path: 'b.js', search: 'b', replace: 'beta' } }, { thought: 'x', tool: 'edit', args: { path: 'a.js', search: 'const a', replace: 'const alpha' } }, { thought: 'x', tool: 'done', args: { summary: 'renamed' } }],
        main: [{ thought: 'x', tool: 'done', args: { summary: 'Renamed a to alpha.' } }]
      };
      const pos = { explore: 0, implement: 0, main: 0 };
      return Array.from({ length: 20 }, (_, i) => (m) => {
        if (i < steps.length) return steps[i];
        const r = role(m);
        return byRole[r][pos[r]++] || { thought: 'x', tool: 'done', args: { summary: 'end' } };
      });
    })());
    const s = await createSession({ root: dir, home, chat, mcp });
    const r = await s.act('do issue 4');
    expect(mcpCalls).toEqual([{ tool: 'issues.get', args: { id: 4 } }]);
    expect(read('a.js')).toBe('export const alpha = 1;\n');
    expect(read('b.js')).toBe('export const b = 2;\n');
    expect(r.changed).toEqual(['a.js']);
    expect(r.summary).toBe('Renamed a to alpha.');
    const implMsgs = brain.calls.find((c) => c.messages[0].content.startsWith('You are an implementer') && c.messages.some((m) => m.content.includes('You may only change')));
    expect(implMsgs).toBeTruthy();
    const overlap = await s.runSubagents([{ role: 'implement', task: 'x', files: ['a.js'] }, { role: 'implement', task: 'y', files: ['a.js'] }]);
    expect(overlap[0].summary).toContain('two implementers would both change a.js');
  });
});

describe('helpers', () => {
  it('reads JSON from messy answers and normalizes plans', () => {
    expect(parseJsonAnswer('Sure:\n```json\n{"tool":"done","args":{"summary":"a } b"}}\n```')).toEqual({ tool: 'done', args: { summary: 'a } b' } });
    expect(parseJsonAnswer('nothing')).toBe(null);
    expect(normalizePlan(null, 'do x')).toEqual({ summary: 'do x', steps: [{ title: 'do x', files: [], detail: '' }] });
  });
  it('an invalid answer three times stops cleanly', async () => {
    write('a.txt', 'x\n');
    const { chat } = scripted(['no json', 'still no', 'nope']);
    const s = await createSession({ root: dir, home, chat });
    const r = await s.act('x');
    expect(r.summary).toContain('did not give a valid action');
  });
  it('writes a HIVEDESK.md once', async () => {
    sampleRepo();
    const s = await createSession({ root: dir, home, chat: async () => ({ text: '' }) });
    expect(await s.init()).toEqual({ created: true, file: 'HIVEDESK.md' });
    expect(read('HIVEDESK.md')).toContain('- Tests: `npm test`');
    expect((await s.init()).created).toBe(false);
  });
});

describe('background tasks', () => {
  it('runs a task in the background with progress, stops one, and marks running ones interrupted after a restart', async () => {
    const seen = [];
    const tm = createTaskManager({ home, onChange: (t) => seen.push(`${t.state}:${t.progress}`) });
    const id = tm.start('act', 'long job', async ({ progress }) => { progress('half', 50); return { ok: true }; });
    const done = await tm.wait(id);
    expect(done).toMatchObject({ state: 'done', progress: 100, result: { ok: true } });
    expect(done.log[0].text).toBe('half');
    const id2 = tm.start('act', 'forever', ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve('stopped'))));
    expect(tm.stop(id2)).toBe(true);
    expect((await tm.wait(id2)).state).toBe('stopped');
    tm.start('act', 'never ends', () => new Promise(() => {}));
    tm.close();
    const again = createTaskManager({ home });
    expect(again.list().map((t) => t.state)).toEqual(['interrupted', 'stopped', 'done']);
    expect(seen).toContain('running:50');
  });
});
