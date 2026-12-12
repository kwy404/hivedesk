// Overnight queue and the power reader: tasks run in list order and leave their results and a morning report;
// low battery and heat make the queue wait and give up honestly; computer tasks need the night permission and
// never confirm a step that cannot be undone; the night start fires once a day at the chosen time.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOvernight } from '../../src/absurd/overnight.js';
import { linuxPower, linuxTemp, parsePmset, parseIoregIdle, parseWindows, powerAllows } from '../../src/absurd/power.js';

const homes = [];
const home = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ov-')); homes.push(d); return d; };
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });

function fakeFs(files) {
  return {
    readdirSync: (dir) => { const pre = `${dir}/`; const names = new Set(Object.keys(files).filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length).split('/')[0])); if (!names.size) throw new Error('ENOENT'); return [...names]; },
    // The reader joins with the host path module, so on Windows the names arrive with backslashes.
    readFileSync: (f) => { const k = String(f).replace(/\\/g, '/'); if (!(k in files)) throw new Error('ENOENT'); return files[k]; }
  };
}

describe('power reader', () => {
  it('reads Linux batteries, wall power and the hottest zone', () => {
    const fsi = fakeFs({ '/p/AC/type': 'Mains', '/p/AC/online': '0', '/p/BAT0/type': 'Battery', '/p/BAT0/capacity': '42', '/p/BAT0/status': 'Discharging' });
    expect(linuxPower('/p', fsi)).toEqual({ battery: 42, plugged: false });
    expect(linuxTemp('/t', fakeFs({ '/t/thermal_zone0/temp': '45000', '/t/thermal_zone1/temp': '71500' }))).toBe(72);
    expect(linuxPower('/none', fakeFs({}))).toEqual({ battery: null, plugged: null });
  });
  it('parses macOS and Windows answers', () => {
    expect(parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t87%; charging;")).toEqual({ battery: 87, plugged: true });
    expect(parseIoregIdle('"HIDIdleTime" = 125000000000')).toBe(125);
    expect(parseWindows('{"hasBattery":true,"charge":20,"status":1,"kelvin10":3330,"idleMs":61000}')).toEqual({ battery: 20, plugged: false, tempC: 60, idle: 61 });
    expect(parseWindows('{"hasBattery":false}').plugged).toBe(true);
    expect(parseWindows('garbage').battery).toBeNull();
  });
  it('decides from what is known only', () => {
    expect(powerAllows({ battery: null, plugged: null, tempC: null }).ok).toBe(true);
    expect(powerAllows({ battery: 10, plugged: false, tempC: 40 }, { minBattery: 30 })).toMatchObject({ ok: false, reason: 'battery' });
    expect(powerAllows({ battery: 90, plugged: false }, { needPlugged: true })).toMatchObject({ ok: false, reason: 'unplugged' });
    expect(powerAllows({ battery: 10, plugged: true, tempC: 90 }, { maxTempC: 85 })).toMatchObject({ ok: false, reason: 'hot' });
    expect(powerAllows({ battery: 10, plugged: true, tempC: 50 })).toMatchObject({ ok: true, checked: ['temperature', 'power', 'battery'] });
  });
});

describe('overnight queue', () => {
  it('runs two queued jobs in order and leaves results and a morning summary', async () => {
    const asked = [];
    let clock = 1000;
    const ask = async ({ user, system }) => {
      asked.push(user);
      clock += 10;
      if (/good morning summary/.test(system)) return { text: 'Good morning: both tasks are done.' };
      return { text: `RESULT for ${user}` };
    };
    const live = [];
    const q = createOvernight({ home: home(), ask, tickMs: 0, now: () => clock, live: (t, d) => live.push([t, d]) });
    q.add({ text: 'first: write a haiku' });
    q.add({ text: 'second: list three fruits' });
    const r = q.start();
    expect(r.started).toBe(true);
    expect(q.start().running).toBe(true);
    await r.promise;
    const v = q.view();
    expect(v.tasks.map((t) => t.state)).toEqual(['done', 'done']);
    expect(v.tasks[0].endedAt).toBeLessThanOrEqual(v.tasks[1].startedAt);
    expect(asked.slice(0, 2)).toEqual(['first: write a haiku', 'second: list three fruits']);
    const rep = q.report({});
    expect(rep.run.summary).toBe('Good morning: both tasks are done.');
    expect(rep.results.map((x) => x.result)).toEqual(['RESULT for first: write a haiku', 'RESULT for second: list three fruits']);
    expect(rep.markdown).toContain('# Morning report');
    expect(rep.markdown.indexOf('first: write')).toBeLessThan(rep.markdown.indexOf('second: list'));
    expect(live.map((x) => x[0])).toContain('overnight.done');
    q.close();
  });

  it('waits for power and gives up for the night with the reason', async () => {
    let clock = 0;
    const q = createOvernight({ home: home(), ask: async () => ({ text: 'x' }), tickMs: 0, now: () => clock, waitMs: 3000, recheckMs: 1000,
      power: async () => ({ battery: 5, plugged: false, tempC: null }), sleep: async (ms) => { clock += ms; } });
    q.add({ text: 'a task' });
    await q.start().promise;
    const rep = q.report({});
    expect(rep.run.stoppedFor).toBe('battery');
    expect(q.view().tasks[0].state).toBe('waiting');
    expect(rep.markdown).toContain('battery');
    q.close();
  });

  it('computer tasks need the night permission and refuse irreversible steps', async () => {
    const goals = [];
    const control = { runGoal: async ({ goal, confirm, onStep }) => {
      goals.push(goal);
      onStep({ phase: 'act', action: { say: 'Opened the mail app' } });
      const yes = await confirm({ type: 'click', irreversible: true });
      return yes ? { done: true } : { done: false, stoppedBy: 'refused' };
    } };
    const h = home();
    const q = createOvernight({ home: h, ask: async () => ({ text: 'ok' }), control, tickMs: 0 });
    q.add({ text: 'send the report by mail', kind: 'computer' });
    await q.start().promise;
    expect(q.view().tasks[0]).toMatchObject({ state: 'skipped', error: 'not_allowed' });
    expect(goals).toEqual([]);
    q.clearDone();
    q.settings({ allowControl: true });
    q.add({ text: 'send the report by mail', kind: 'computer' });
    await q.start().promise;
    expect(goals).toHaveLength(1);
    expect(q.view().tasks[0]).toMatchObject({ state: 'needs_you' });
    expect(q.report({}).results[0].result).toContain('Opened the mail app');
    q.close();
  });

  it('starts by itself once a day at the chosen time, and keeps the order edits', async () => {
    const d = new Date(2026, 11, 12, 23, 10).getTime();
    let clock = d;
    const q = createOvernight({ home: home(), ask: async ({ user }) => ({ text: user }), tickMs: 0, now: () => clock });
    q.settings({ at: '23:30' });
    const a = q.add({ text: 'A' }).task;
    q.add({ text: 'B' });
    q.move({ id: a.id, to: 1 });
    expect(q.view().tasks.map((t) => t.text)).toEqual(['B', 'A']);
    expect(q.tick()).toBe(false);
    clock = d + 25 * 60_000;
    expect(q.tick()).toBe(true);
    expect(q.tick()).toBe(false);
    q.close();
  });

  it('refuses the hard blocked content and empty tasks', () => {
    const q = createOvernight({ home: home(), tickMs: 0, check: (t) => ({ blocked: t.includes('BLOCK'), rule: 'r', key: 'k' }) });
    expect(q.add({ text: 'BLOCK me' })).toMatchObject({ refused: true });
    expect(() => q.add({ text: '  ' })).toThrow();
    q.close();
  });
});
