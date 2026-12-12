// Phone as remote control of the assistant: off until the computer turns it on, a live view small enough for one
// message, a computer task whose irreversible step waits for the phone's yes, a question answered by the model,
// a task for tonight, and stop from either side.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPhoneAgent } from '../../src/absurd/phoneagent.js';
import { encodePng } from '../../src/control/png.js';
import { checkPng } from '../smoke/lib/validate.mjs';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const mkHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-pa-')); homes.push(d); return d; };
const shot = () => { const W = 1600, H = 900, data = Buffer.alloc(W * H * 3); for (let i = 0; i < data.length; i++) data[i] = (i * 7) % 251; return { png: encodePng({ width: W, height: H, channels: 3, data }), width: W, height: H }; };
const until = (fn) => new Promise((res) => { const iv = setInterval(() => { if (fn()) { clearInterval(iv); res(); } }, 2); });
const who = { deviceId: 'd1', name: 'Ana phone' };

describe('phone agent', () => {
  it('is off until the computer turns it on', async () => {
    const a = createPhoneAgent({ home: mkHome() });
    await expect(a.run('agent.status', {}, who)).rejects.toMatchObject({ code: 'disabled' });
    a.set({ enabled: true });
    expect((await a.run('agent.status', {}, who)).enabled).toBe(true);
  });

  it('sends a live view that fits one message', async () => {
    const a = createPhoneAgent({ home: mkHome(), capture: async () => shot() });
    a.set({ enabled: true });
    const v = await a.run('agent.view', { width: 640 }, who);
    const png = Buffer.from(v.png, 'base64');
    expect(checkPng(png)).toMatchObject({ ok: true, width: v.width });
    expect(v.width).toBeLessThanOrEqual(640);
    expect(png.length).toBeLessThanOrEqual(700 * 1024);
    expect(v.screen).toEqual({ width: 1600, height: 900 });
  });

  it('runs a computer task, asks the phone before an irreversible step, and can be stopped', async () => {
    const live = [];
    let release;
    const control = { runGoal: async ({ goal, onStep, confirm, signal }) => {
      onStep({ phase: 'act', action: { say: `Opening mail for ${goal}` } });
      const yes = await confirm({ say: 'Send the email', kind: 'send' });
      if (!yes) return { done: false, stoppedBy: 'refused' };
      onStep({ phase: 'act', action: { say: 'Sent' } });
      await new Promise((r) => { release = r; signal.addEventListener('abort', r); });
      return signal.aborted ? { done: false, stoppedBy: 'user' } : { done: true, say: 'Email sent' };
    }, stop() {} };
    const a = createPhoneAgent({ home: mkHome(), control, live: (t, d) => live.push([t, d]) });
    a.set({ enabled: true });
    const r = await a.run('agent.task', { text: 'mail the report to Bia', kind: 'computer' }, who);
    expect(r.state).toBe('running');
    await expect(a.run('agent.task', { text: 'another' }, who)).rejects.toMatchObject({ code: 'busy' });
    await until(() => a.status().task?.pending);
    const st = await a.run('agent.status', {}, who);
    expect(st.task).toMatchObject({ phone: 'Ana phone', pending: { say: 'Send the email', kind: 'send' } });
    expect(await a.run('agent.answer', { confirmId: st.task.pending.confirmId, yes: true }, who)).toEqual({ answered: true });
    await until(() => a.status().task.steps.length === 2);
    release();
    await until(() => a.status().task.ended);
    expect(a.status().task).toMatchObject({ state: 'done', result: 'Email sent' });
    expect(live.some((x) => x[0] === 'phoneagent.state')).toBe(true);
    // a second task, stopped from the phone while it waits
    await a.run('agent.task', { text: 'mail again' }, who);
    await until(() => a.status().task?.pending);
    expect(await a.run('agent.stop', {}, who)).toEqual({ stopped: true });
    expect(a.status().task.state).toBe('stopped');
    expect(a.status().log.map((x) => x.state)).toEqual(['stopped', 'done']);
  });

  it('answers questions with the model and puts tasks on tonight\'s list', async () => {
    const added = [];
    const a = createPhoneAgent({ home: mkHome(), ask: async ({ user }) => ({ text: `Answer: ${user}` }), overnight: { add: (t) => { added.push(t.text); return { task: { id: 'ot_1' } }; } } });
    a.set({ enabled: true });
    await a.run('agent.task', { text: 'what is on my desk?', kind: 'ask' }, who);
    await until(() => a.status().task?.ended);
    expect(a.status().task).toMatchObject({ state: 'done', result: 'Answer: what is on my desk?' });
    expect(await a.run('agent.task', { text: 'summarize my notes', kind: 'tonight' }, who)).toMatchObject({ queued: true });
    expect(added).toEqual(['summarize my notes']);
    // turning it off on the computer stops everything
    a.set({ enabled: false });
    await expect(a.run('agent.status', {}, who)).rejects.toMatchObject({ code: 'disabled' });
  });
});
