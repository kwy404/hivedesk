// Long projects of the coding agent (src/longrun): the plan becomes a board kept in the project folder, the
// board is worked one task at a time with progress after each change, a failing task is tried again then
// marked failed, pause and resume work, and after a restart a project that was running waits as interrupted
// and resumes from the first unfinished task. Also through the coding engine commands code.longrun.*.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLongRun, boardCounts, taskPrompt } from '../../src/longrun/index.js';
import codePlugin from '../../src/code/index.js';
import { createFakeBrain } from '../../src/brain/fake.js';

let root;
let home;
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-longrun-')));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-longrun-home-'));
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); });

const PLAN = {
  name: 'Pizza shop', summary: 'A small site with a menu and orders.', decisions: ['Plain HTML and Node'],
  milestones: [
    { title: 'Base', goal: 'It runs', tasks: [{ title: 'Project setup', detail: 'package.json and a server', test: 'npm test passes' }] },
    { title: 'Features', tasks: [{ title: 'Menu page', detail: 'list the pizzas' }, { title: 'Order form', detail: 'send an order' }] }
  ]
};
const planChat = (plan = PLAN) => async (messages, options) => {
  expect(options.schema?.properties?.milestones).toBeTruthy();
  return { text: JSON.stringify(plan), json: plan };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('long projects', () => {
  it('plans, keeps the board in the project folder, works every task in order and reports progress', async () => {
    const acted = [];
    const frames = [];
    const lr = createLongRun({ root, chat: planChat(), act: async (task) => { acted.push(task); return { summary: `did ${acted.length}`, changed: [`f${acted.length}.js`], checks: { ran: true, ok: true } }; }, live: (v) => frames.push(v) });
    const v = await lr.start({ request: 'a pizza shop with menu and orders' });
    expect(v.planSource).toBe('model');
    expect(v.counts.total).toBe(3);
    await lr.wait();
    const st = lr.status();
    expect(st.status).toBe('done');
    expect(st.counts).toEqual({ total: 3, done: 3, failed: 0, todo: 0 });
    expect(acted).toHaveLength(3);
    expect(acted[0]).toContain('Your task now (m1.t1): Project setup');
    expect(acted[0]).toContain('It is finished when: npm test passes');
    expect(acted[2]).toContain('Done so far:');
    expect(acted[2]).toContain('m2.t1 Menu page');
    // progress after each change, and the readable files next to the code
    const dones = frames.map((f) => f.counts?.done);
    expect(dones).toEqual(expect.arrayContaining([0, 1, 2, 3]));
    expect(frames.some((f) => f.current?.id === 'm2.t2')).toBe(true);
    const dir = path.join(root, '.hivedesk', 'longrun');
    for (const f of ['state.json', 'ARCHITECTURE.md', 'BOARD.md', 'MEMORY.md']) expect(fs.existsSync(path.join(dir, f)), f).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'BOARD.md'), 'utf8')).toContain('[x] m2.t2 Order form');
    expect(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')).toContain('m1.t1 Project setup: did 1');
  });

  it('tries a failing task again, then marks it failed and goes on with the board', async () => {
    let n = 0;
    const lr = createLongRun({ root, chat: planChat(), act: async (task) => { n++; return task.includes('Menu page') ? { summary: 'tests fail', checks: { ran: true, ok: false } } : { summary: 'ok', checks: null }; } });
    await lr.start({ request: 'pizza' });
    await lr.wait();
    const st = lr.status();
    expect(st.status).toBe('done_with_failures');
    expect(st.counts).toEqual({ total: 3, done: 2, failed: 1, todo: 0 });
    expect(n).toBe(4);
    expect(st.milestones[1].tasks[0]).toMatchObject({ status: 'failed', attempts: 2, tests: { ran: true, passed: false } });
    expect(st.log.map((l) => l.kind)).toEqual(expect.arrayContaining(['retry', 'failed', 'finished']));
  });

  it('pauses and resumes; after a restart a running project waits as interrupted and resumes where it stopped', async () => {
    const seen = [];
    let block = null;
    const act = async (task, { signal }) => {
      seen.push(task.match(/\(m\d\.t\d\)/)[0]);
      if (task.includes('Menu page') && block) {
        await new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }); block.release = resolve; });
        if (signal.aborted) return { summary: 'Stopped by the person.', stoppedBy: 'user' };
      }
      return { summary: 'ok' };
    };
    block = {};
    const lr = createLongRun({ root, chat: planChat(), act });
    await lr.start({ request: 'pizza' });
    for (let i = 0; i < 100 && lr.status().current?.id !== 'm2.t1'; i++) await wait(5);
    expect(lr.status().current.id).toBe('m2.t1');
    expect(lr.pause().status).toBe('paused');
    await lr.wait();
    expect(lr.status().milestones[1].tasks[0].status).toBe('todo');
    // resume, block again on the same task, then the app closes in the middle of it
    await lr.resume();
    for (let i = 0; i < 100 && lr.status().current?.id !== 'm2.t1'; i++) await wait(5);
    expect(lr.status().status).toBe('running');
    lr.close();
    await lr.wait();
    // the app starts again: the project is not pretended to go on
    block = null;
    const again = createLongRun({ root, chat: planChat(), act });
    const st = again.status();
    expect(st.status).toBe('interrupted');
    expect(st.counts).toMatchObject({ done: 1, todo: 2 });
    seen.length = 0;
    await again.resume();
    await again.wait();
    expect(seen).toEqual(['(m2.t1)', '(m2.t2)']);
    expect(again.status().status).toBe('done');
  });

  it('makes a plan without the model when its answer is unusable, and says so', async () => {
    const lr = createLongRun({ root: null, chat: async () => ({ text: 'sorry' }), act: async () => ({ summary: 'ok' }) });
    const v = await lr.start({ request: 'a blog with posts, comments, tags and search' });
    expect(v.planSource).toBe('fallback');
    expect(v.planError).toBeTruthy();
    expect(v.counts.total).toBeGreaterThan(4);
    await lr.wait();
    expect(lr.status().status).toBe('done');
    expect(taskPrompt({ plan: { name: 'x', summary: 'y', decisions: [] }, memory: [] }, { id: 'm1', title: 'Base' }, { id: 'm1.t1', title: 'Setup' })).toContain('Your task now (m1.t1): Setup');
    expect(boardCounts(null)).toEqual({ total: 0, done: 0, failed: 0, todo: 0 });
  });
});

describe('through the coding engine', () => {
  it('code.longrun.start plans and builds in the background with code.longrun frames, and code.open reports it', async () => {
    const brain = createFakeBrain({
      respond: (messages, options) => (options?.schema?.properties?.milestones ? PLAN : { thought: 'nothing to change', tool: 'done', args: { summary: 'Task looked after.' } })
    });
    const frames = [];
    const commands = new Map();
    const plugin = codePlugin({ bus: { live: (type, data) => frames.push({ type, data }) }, server: { command: (t, fn) => commands.set(t, fn) }, config: { home }, chat: (m, o) => brain.chat(m, o) });
    const call = (type, data = {}) => commands.get(type)({ root, ...data }, null, { origin: { kind: 'user' } });
    try {
      const v = await call('code.longrun.start', { request: 'a pizza shop with menu and orders' });
      expect(v.counts.total).toBe(3);
      let st;
      for (let i = 0; i < 200; i++) { st = await call('code.longrun.status'); if (st.status === 'done') break; await wait(10); }
      expect(st.status).toBe('done');
      expect(st.counts.done).toBe(3);
      expect(frames.filter((f) => f.type === 'code.longrun').length).toBeGreaterThan(3);
      expect(frames.find((f) => f.type === 'code.longrun').data.root).toBe(root);
      const o = await call('code.open');
      expect(o.longrun.status).toBe('done');
      await expect(commands.get('code.longrun.status')({ root }, null, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    } finally { plugin.close(); }
  });
});
