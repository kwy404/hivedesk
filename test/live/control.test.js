// Computer control with fakes: the look, act and check loop, the stop key and the hard mouse move, and the
// confirmation gate for steps that cannot be undone. No real screen, mouse or model is touched.
import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { runControl } from '../../src/control/loop.js';
import { classifyAction } from '../../src/control/gate.js';
import { createStopWatch } from '../../src/control/stop.js';
import { createInput, inputSupport } from '../../src/control/input.js';
import { parseAction, decideWithVision } from '../../src/control/decide.js';
import { toPixels, toNormalized } from '../../src/control/coords.js';
import { createControl, localOnly } from '../../src/control/plugin.js';
import { encodePng } from '../../src/live/frames.js';

/** A small solid PNG; `shade` changes the picture so the check step sees a change. */
function png(shade = 40, w = 32, h = 18) {
  const data = Buffer.alloc(w * h * 3, shade);
  return encodePng({ width: w, height: h, channels: 3, data });
}

function shot(shade) { return { png: png(shade), width: 1000, height: 500, display: { x: 0, y: 0, w: 1000, h: 500 }, scale: 1 }; }

/** A fake input that records calls; stop() fires its onStop listeners like Esc would. */
function fakeInput() {
  const calls = [];
  const listeners = new Set();
  return {
    calls,
    move: async (x, y) => { calls.push(['move', x, y]); },
    click: async (x, y, o) => { calls.push(['click', x, y, o.button, !!o.double]); },
    type: async (t) => { calls.push(['type', t]); },
    key: async (k) => { calls.push(['key', k]); },
    scroll: async (dx, dy) => { calls.push(['scroll', dx, dy]); },
    open: async (t) => { calls.push(['open', t]); },
    release: () => { calls.push(['release']); },
    onStop(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    stop(reason = 'esc') { for (const fn of [...listeners]) fn(reason); },
    get listeners() { return listeners.size; }
  };
}

/** A decide() that plays a fixed list of actions. */
function script(actions) {
  let i = 0;
  const seen = [];
  const fn = async (o) => { seen.push(o); return actions[Math.min(i++, actions.length - 1)]; };
  fn.seen = seen;
  return fn;
}

function looker() {
  let n = 0;
  const fn = async () => shot(40 + (n++ % 2) * 120);
  return fn;
}

const fast = { pointMs: 0, settleMs: 0 };

describe('runControl: look, act, check', () => {
  it('clicks where the model points, after showing the point, and ends when done', async () => {
    const input = fakeInput();
    const steps = [];
    const decide = script([
      { type: 'click', x: 500, y: 500, say: 'Open the menu' },
      { type: 'type', text: 'hello', say: 'Type' },
      { type: 'done', say: 'Finished' }
    ]);
    const r = await runControl({ goal: 'say hello', look: looker(), decide, input, confirm: async () => true, onStep: (s) => steps.push(s), ...fast });
    expect(r.done).toBe(true);
    expect(r.say).toBe('Finished');
    expect(input.calls[0]).toEqual(['click', 500, 250, 'left', false]);
    expect(input.calls[1]).toEqual(['type', 'hello']);
    const phases = steps.map((s) => s.phase);
    // the mascot gets the point before the click happens
    expect(phases.indexOf('point')).toBeLessThan(phases.indexOf('act'));
    expect(steps.find((s) => s.phase === 'point')).toMatchObject({ x: 500, y: 250 });
    expect(steps.filter((s) => s.phase === 'check').every((s) => s.changed === true)).toBe(true);
    // the model sees the history of what was done
    expect(decide.seen[2].history).toHaveLength(2);
    expect(input.listeners).toBe(0);
    expect(input.calls.at(-1)).toEqual(['release']);
  });

  it('stops at the step limit', async () => {
    const input = fakeInput();
    const r = await runControl({ goal: 'x', look: looker(), decide: script([{ type: 'scroll', dy: 3, say: '' }]), input, confirm: async () => true, maxSteps: 3, ...fast });
    expect(r).toMatchObject({ done: false, stoppedBy: 'limit' });
    expect(r.steps).toHaveLength(3);
  });

  it('a question from the model ends the run with the question', async () => {
    const r = await runControl({ goal: 'x', look: looker(), decide: script([{ type: 'ask', say: 'Which file?' }]), input: fakeInput(), confirm: async () => true, ...fast });
    expect(r).toMatchObject({ done: false, question: 'Which file?' });
  });

  it('an error in decide ends with stoppedBy error, never a crash', async () => {
    const r = await runControl({ goal: 'x', look: looker(), decide: async () => { throw Object.assign(new Error('boom'), { code: 'bad_answer' }); }, input: fakeInput(), confirm: async () => true, ...fast });
    expect(r).toMatchObject({ done: false, stoppedBy: 'error', reason: 'bad_answer' });
  });

  it('a missing permission stops the run instead of retrying', async () => {
    const input = fakeInput();
    input.click = async () => { throw Object.assign(new Error('no'), { code: 'needs_permission' }); };
    const r = await runControl({ goal: 'x', look: looker(), decide: script([{ type: 'click', x: 1, y: 1, say: '' }]), input, confirm: async () => true, ...fast });
    expect(r).toMatchObject({ stoppedBy: 'error', reason: 'needs_permission' });
  });
});

describe('the stop key and the hard mouse move', () => {
  it('Esc (input.onStop) during the point pause stops before the click', async () => {
    const input = fakeInput();
    const decide = script([{ type: 'click', x: 100, y: 100, say: '' }]);
    const p = runControl({ goal: 'x', look: looker(), decide, input, confirm: async () => true, pointMs: 200, settleMs: 0,
      onStep: (s) => { if (s.phase === 'point') setTimeout(() => input.stop('esc'), 10); } });
    const r = await p;
    expect(r).toMatchObject({ done: false, stoppedBy: 'user', reason: 'esc' });
    expect(input.calls.some((c) => c[0] === 'click')).toBe(false);
  });

  it('the abort signal (Stop button) ends the run at once', async () => {
    const ctrl = new AbortController();
    const decide = async () => { ctrl.abort(); return { type: 'type', text: 'never', say: '' }; };
    const input = fakeInput();
    const r = await runControl({ goal: 'x', look: looker(), decide, input, confirm: async () => true, signal: ctrl.signal, ...fast });
    expect(r.stoppedBy).toBe('user');
    expect(input.calls.some((c) => c[0] === 'type')).toBe(false);
  });

  it('the stop watch fires when the person moves the mouse far from where control put it', async () => {
    let now = 0;
    let cursor = { x: 100, y: 100 };
    const onStop = vi.fn();
    const w = createStopWatch({ readCursor: async () => cursor, onStop, now: () => now, quietMs: 300 });
    w.noteMove(100, 100);
    cursor = { x: 600, y: 600 };
    expect(await w.check()).toBe(false); // still in the quiet window after our own move
    now = 1000;
    cursor = { x: 130, y: 110 };
    expect(await w.check()).toBe(false); // a small jiggle is not a grab
    cursor = { x: 600, y: 600 };
    expect(await w.check()).toBe(true);
    expect(onStop).toHaveBeenCalledWith('mouse');
    expect(await w.check()).toBe(false); // fires once
  });

  it('createInput passes the backend stop (Esc, hotkey, indicator) to onStop only while armed', async () => {
    const events = new EventEmitter();
    const backend = {
      kind: 'fake', events,
      move: async () => {}, click: async () => {}, type: async () => {}, key: async () => {}, scroll: async () => {}, open: async () => {},
      cursor: async () => ({ x: 0, y: 0 }), watch: vi.fn(async () => {}), indicator: vi.fn(async () => {}), release: () => {}, close: () => {}
    };
    const input = createInput({ backend, watchMs: 100000 });
    const got = [];
    input.onStop((r) => got.push(r));
    events.emit('stop', 'esc');
    expect(got).toEqual([]); // nothing runs yet
    await input.click(10, 10);
    expect(backend.indicator).toHaveBeenCalledWith(true, expect.stringMatching(/Esc/));
    events.emit('stop', 'esc');
    events.emit('stop', 'hotkey');
    expect(got).toEqual(['esc', 'hotkey']);
    input.release();
    events.emit('stop', 'esc');
    expect(got).toHaveLength(2);
    await expect(input.key('ctrl+alt+delete')).rejects.toMatchObject({ code: 'blocked_key' });
    input.close();
    await expect(input.click(1, 1)).rejects.toMatchObject({ code: 'closed' });
  });

  it('inputSupport explains what is missing per system', () => {
    expect(inputSupport({ platform: 'win32' })).toMatchObject({ ok: true, indicator: true, esc: true });
    expect(inputSupport({ platform: 'darwin' })).toMatchObject({ ok: true, permission: 'accessibility' });
    expect(inputSupport({ platform: 'linux', env: { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }, has: () => false })).toMatchObject({ ok: false, code: 'no_input' });
    expect(inputSupport({ platform: 'linux', env: { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }, has: (n) => n === 'xdotool' })).toMatchObject({ ok: true, kind: 'x11-xdotool' });
    expect(inputSupport({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' }, has: (n) => n === 'ydotool' })).toMatchObject({ ok: true, kind: 'wayland-ydotool' });
    expect(inputSupport({ platform: 'freebsd' })).toMatchObject({ ok: false, code: 'unsupported' });
  });
});

describe('the confirmation gate', () => {
  it('classifies steps that cannot be undone', () => {
    expect(classifyAction({ type: 'click', target: 'Send', say: 'Click Send to send the email' })).toMatchObject({ irreversible: true, kind: 'send' });
    expect(classifyAction({ type: 'click', target: 'Delete', say: 'Delete the file' })).toMatchObject({ irreversible: true, kind: 'delete' });
    expect(classifyAction({ type: 'click', target: 'Buy now', say: 'Click buy now' })).toMatchObject({ irreversible: true, kind: 'payment' });
    expect(classifyAction({ type: 'open', target: 'C:\\Users\\a\\Downloads\\setup.exe' })).toMatchObject({ irreversible: true, kind: 'install' });
    expect(classifyAction({ type: 'type', text: 'rm -rf ~/docs' })).toMatchObject({ irreversible: true, kind: 'delete' });
    expect(classifyAction({ type: 'key', keys: 'shift+delete' })).toMatchObject({ irreversible: true, kind: 'delete' });
    expect(classifyAction({ type: 'click', target: 'Insert', say: 'Open the Insert tab' })).toEqual({ irreversible: false });
    expect(classifyAction({ type: 'type', text: 'pivot table' })).toEqual({ irreversible: false });
    expect(classifyAction({ type: 'done' })).toEqual({ irreversible: false });
    expect(classifyAction({ type: 'click', x: 1, y: 1, irreversible: true })).toMatchObject({ irreversible: true, kind: 'other' });
  });

  it('classifies MCP tool calls the same way', () => {
    expect(classifyAction({ name: 'send_email', arguments: { to: 'a@b.c' } })).toMatchObject({ irreversible: true, kind: 'send' });
    expect(classifyAction({ name: 'delete_file', arguments: { path: 'x' } })).toMatchObject({ irreversible: true, kind: 'delete' });
    expect(classifyAction({ name: 'list_files', arguments: {} })).toEqual({ irreversible: false });
    expect(classifyAction({ name: 'search_messages', arguments: {} })).toEqual({ irreversible: false });
    expect(classifyAction({ name: 'anything', annotations: { readOnlyHint: true } })).toEqual({ irreversible: false });
    expect(classifyAction({ name: 'run', arguments: { command: 'sudo apt install x' } })).toMatchObject({ irreversible: true, kind: 'install' });
  });

  it('asks before an irreversible click and acts on a yes', async () => {
    const input = fakeInput();
    const confirm = vi.fn(async () => true);
    const r = await runControl({ goal: 'send it', look: looker(), decide: script([{ type: 'click', x: 10, y: 10, target: 'Send', say: 'Send the email' }, { type: 'done', say: '' }]), input, confirm, ...fast });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatchObject({ kind: 'send', type: 'click' });
    expect(r.done).toBe(true);
    expect(input.calls.some((c) => c[0] === 'click')).toBe(true);
  });

  it('a no (or anything but a clear yes) stops before acting', async () => {
    for (const answer of [false, undefined, 'yes', null]) {
      const input = fakeInput();
      const r = await runControl({ goal: 'delete', look: looker(), decide: script([{ type: 'click', x: 10, y: 10, target: 'Delete', say: 'Delete the file' }]), input, confirm: async () => answer, ...fast });
      expect(r).toMatchObject({ done: false, stoppedBy: 'refused', reason: 'delete' });
      expect(input.calls.some((c) => c[0] === 'click')).toBe(false);
    }
  });

  it('a safe step never asks', async () => {
    const confirm = vi.fn(async () => true);
    await runControl({ goal: 'x', look: looker(), decide: script([{ type: 'click', x: 1, y: 1, target: 'Insert', say: 'Open Insert' }, { type: 'done', say: '' }]), input: fakeInput(), confirm, ...fast });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('decide: the model answer as one action', () => {
  it('parses and checks actions', () => {
    expect(parseAction('{"type":"click","x":2000,"y":5,"say":"a"}')).toMatchObject({ type: 'click', x: 1000, y: 5 });
    expect(parseAction('{"type":"click","say":"no point"}')).toBeNull();
    expect(parseAction('text before {"type":"key","keys":"Ctrl+C","say":""} after')).toMatchObject({ type: 'key', keys: 'ctrl+c' });
    expect(parseAction({ type: 'type', text: '' })).toBeNull();
    expect(parseAction({ type: 'fly' })).toBeNull();
    expect(parseAction({ type: 'scroll' })).toMatchObject({ dy: 3 });
  });

  it('asks the vision model again once after a bad answer', async () => {
    const answers = [{ text: 'I would click it' }, { text: '', json: { type: 'done', say: 'ok' } }];
    const vision = { ask: vi.fn(async () => answers.shift()) };
    const decide = decideWithVision(vision, { maxWidth: 0 });
    const a = await decide({ goal: 'x', screenshot: shot(10), history: [] });
    expect(a).toMatchObject({ type: 'done' });
    expect(vision.ask).toHaveBeenCalledTimes(2);
    expect(vision.ask.mock.calls[1][0].prompt).toMatch(/not a valid action/);
    const never = decideWithVision({ ask: async () => ({ text: 'no' }) }, { maxWidth: 0, retries: 1 });
    await expect(never({ goal: 'x', screenshot: shot(10) })).rejects.toMatchObject({ code: 'bad_answer' });
  });

  it('maps normalized points to physical pixels of the captured display and back', () => {
    const s = { width: 960, height: 540, display: { x: 1920, y: 0, w: 2560, h: 1440 } };
    expect(toPixels({ x: 0, y: 0 }, s)).toEqual({ x: 1920, y: 0 });
    expect(toPixels({ x: 1000, y: 1000 }, s)).toEqual({ x: 1920 + 2559, y: 1439 });
    expect(toNormalized(toPixels({ x: 250, y: 750 }, s), s)).toEqual({ x: 250, y: 750 });
  });
});

describe('the control plug-in', () => {
  function make(actions, extra = {}) {
    const frames = [];
    const bus = { live: (type, data) => frames.push({ type, data }) };
    const input = fakeInput();
    input.close = () => input.calls.push(['close']);
    let n = 0;
    const control = createControl({
      bus, platform: 'linux', vision: { ask: async () => ({ json: actions[Math.min(n++, actions.length - 1)] }), status: () => ({ ready: true }) },
      capture: async () => shot(30 + (n % 2) * 100), makeInput: () => input, support: () => ({ ok: true, indicator: false }),
      pointMs: 0, settleMs: 0, confirmTimeoutMs: 2000, ...extra
    });
    return { control, frames, input };
  }

  it('runs a goal, shows the indicator state and reports done', async () => {
    const { control, frames, input } = make([{ type: 'click', x: 500, y: 500, say: 'Click' }, { type: 'done', say: 'Done' }]);
    const r = await control.runGoal({ goal: 'open the menu' });
    expect(r.done).toBe(true);
    expect(frames[0]).toMatchObject({ type: 'control.state', data: { running: true, indicator: true } });
    expect(frames.at(-1)).toMatchObject({ type: 'control.state', data: { running: false } });
    expect(frames.some((f) => f.type === 'control.step' && f.data.phase === 'point')).toBe(true);
    expect(frames.find((f) => f.type === 'control.done').data).toMatchObject({ done: true, steps: 2 });
    expect(input.calls.at(-1)).toEqual(['close']);
  });

  it('waits for control.confirm before an irreversible step', async () => {
    const { control, frames, input } = make([{ type: 'click', x: 1, y: 1, target: 'Send', say: 'Send the message' }, { type: 'done', say: '' }]);
    const p = control.runGoal({ goal: 'send it' });
    await vi.waitFor(() => expect(frames.some((f) => f.type === 'control.confirm')).toBe(true));
    const ask = frames.find((f) => f.type === 'control.confirm').data;
    expect(ask).toMatchObject({ kind: 'send', say: 'Send the message' });
    expect(input.calls.some((c) => c[0] === 'click')).toBe(false);
    expect(control.status().pending).toEqual([ask.confirmId]);
    control.confirm({ confirmId: ask.confirmId, yes: true });
    const r = await p;
    expect(r.done).toBe(true);
    expect(input.calls.some((c) => c[0] === 'click')).toBe(true);
  });

  it('a confirmation nobody answers is a no', async () => {
    const { control } = make([{ type: 'click', x: 1, y: 1, target: 'Delete', say: 'Delete it' }], { confirmTimeoutMs: 30 });
    const r = await control.runGoal({ goal: 'delete it' });
    expect(r).toMatchObject({ stoppedBy: 'refused' });
  });

  it('control.stop ends a running goal and a second goal waits its turn', async () => {
    const { control } = make([{ type: 'wait', ms: 5000, say: '' }]);
    const p = control.runGoal({ goal: 'wait' });
    await vi.waitFor(() => expect(control.status().running).toBe(true));
    await expect(control.runGoal({ goal: 'another' })).rejects.toMatchObject({ code: 'conflict' });
    expect(control.stop()).toEqual({ stopped: true });
    expect((await p).stoppedBy).toBe('user');
    expect(control.status().running).toBe(false);
  });

  it('says when the vision model is not installed and refuses a blocked goal', async () => {
    const { control } = make([], { vision: { ask: async () => ({}), status: () => ({ ready: false }) } });
    await expect(control.runGoal({ goal: 'open x' })).rejects.toMatchObject({ code: 'needs_vision' });
    await expect(control.runGoal({ goal: '' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('commands are for the person at this computer only', async () => {
    const fn = localOnly('control.start', async () => 'ok');
    await expect(fn({}, null, { origin: { kind: 'user' } })).resolves.toBe('ok');
    await expect(fn({}, null, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(fn({ as: 'guest' }, null, {})).rejects.toMatchObject({ code: 'forbidden' });
  });
});
