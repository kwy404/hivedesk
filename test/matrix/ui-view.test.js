import { describe, it, expect } from 'vitest';
import {
  toneOf, isActive, controlsFor, stepTree, progressOf, activeRoles, mergeMission, mergeLogs, applyLog, logsFor,
  elapsedNow, clock, compact, fileKind, scheduleData, EXAMPLES
} from '../../ui/matrix/view.js';

describe('mission control view helpers', () => {
  it('maps states to tones and controls', () => {
    expect(toneOf('done')).toBe('ok');
    expect(toneOf('failed')).toBe('bad');
    expect(toneOf('paused')).toBe('warn');
    expect(toneOf('running')).toBe('info');
    expect(toneOf('pending')).toBe('quiet');
    expect(isActive({ state: 'planning' })).toBe(true);
    expect(isActive({ state: 'done' })).toBe(false);
    expect(controlsFor({ state: 'running' })).toEqual({ pause: true, resume: false, cancel: true, remove: false });
    expect(controlsFor({ state: 'paused' })).toEqual({ pause: false, resume: true, cancel: true, remove: false });
    expect(controlsFor({ state: 'done' })).toEqual({ pause: false, resume: false, cancel: false, remove: true });
    expect(controlsFor({ state: 'failed' })).toMatchObject({ resume: true, remove: true });
  });

  it('orders the task tree by what each step needs', () => {
    const steps = [
      { id: 'c', needs: ['a', 'b'] },
      { id: 'a' },
      { id: 'b', needs: ['a', 'missing'] },
      { id: 'd', needs: ['d'] }
    ];
    const tree = stepTree(steps);
    expect(tree.map((x) => [x.step.id, x.depth])).toEqual([['a', 0], ['d', 0], ['b', 1], ['c', 2]]);
    expect(tree.find((x) => x.step.id === 'b').parents).toEqual(['a']);
    expect(tree.find((x) => x.step.id === 'd').parents).toEqual([]);
  });

  it('survives a loop in the needs', () => {
    const tree = stepTree([{ id: 'a', needs: ['b'] }, { id: 'b', needs: ['a'] }]);
    expect(tree).toHaveLength(2);
  });

  it('counts progress and the active roles', () => {
    const steps = [
      { id: '1', state: 'done', role: 'researcher' }, { id: '2', state: 'running', role: 'writer' },
      { id: '3', state: 'waiting', role: 'coder' }, { id: '4', state: 'failed', role: 'reviewer' }, { id: '5', state: 'pending', role: 'writer' }
    ];
    expect(progressOf(steps)).toEqual({ total: 5, done: 1, running: 1, failed: 1, waiting: 1, pending: 1, ratio: 0.4 });
    expect(progressOf([]).ratio).toBe(0);
    expect(activeRoles({ steps })).toEqual(['writer', 'coder']);
    expect(activeRoles(null)).toEqual([]);
  });

  it('merges summaries newest first and keeps a full mission outputs and log', () => {
    let list = mergeMission([], { id: 'a', createdAt: 1, state: 'running' });
    list = mergeMission(list, { id: 'b', createdAt: 2, state: 'planning' });
    expect(list.map((m) => m.id)).toEqual(['b', 'a']);
    list[1] = { ...list[1], full: true, steps: [{ id: 's1', output: 'long text' }], logs: [{ ts: 1, kind: 'start', text: 'go' }] };
    list = mergeMission(list, { id: 'a', state: 'done', steps: [{ id: 's1', state: 'done' }], logs: [{ ts: 2, kind: 'done', text: 'ok' }] });
    const a = list.find((m) => m.id === 'a');
    expect(a.full).toBe(true);
    expect(a.state).toBe('done');
    expect(a.steps[0]).toEqual({ id: 's1', state: 'done', output: 'long text' });
    expect(a.logs.map((e) => e.ts)).toEqual([1, 2]);
    expect(mergeMission(list, null)).toBe(list);
  });

  it('adds log entries once, sorted, capped', () => {
    const e = (ts) => ({ ts, kind: 'note', text: `t${ts}` });
    expect(mergeLogs([e(2)], [e(1), e(2)]).map((x) => x.ts)).toEqual([1, 2]);
    expect(mergeLogs([], [e(1), e(2), e(3)], 2).map((x) => x.ts)).toEqual([2, 3]);
    const list = applyLog([{ id: 'm', logs: [] }], { id: 'm', entry: { ...e(5), step: 's' } });
    expect(list[0].logs).toHaveLength(1);
    expect(applyLog(list, { id: 'other', entry: e(1) })).toBe(list);
    expect(logsFor(list[0], 's')).toHaveLength(1);
    expect(logsFor(list[0], 'x')).toHaveLength(0);
    expect(logsFor(list[0])).toHaveLength(1);
  });

  it('formats time, counts and file kinds', () => {
    expect(elapsedNow({ state: 'running', elapsedMs: 1000 }, 5000, 7000)).toBe(3000);
    expect(elapsedNow({ state: 'done', elapsedMs: 1000 }, 5000, 7000)).toBe(1000);
    expect(clock(65_000)).toBe('1:05');
    expect(clock(3_723_000)).toBe('1:02:03');
    expect(clock(-5)).toBe('0:00');
    expect(compact(950)).toBe('950');
    expect(compact(1234)).toBe('1.2k');
    expect(compact(45_000)).toBe('45k');
    expect(compact(3_400_000)).toBe('3.4M');
    expect(fileKind('notes.md')).toBe('text');
    expect(fileKind('app.JS')).toBe('code');
    expect(fileKind('photo.png')).toBe('other');
  });

  it('checks the schedule form', () => {
    expect(scheduleData({ goal: ' ', every: 'daily', time: '08:00' })).toEqual({ ok: false, error: 'matrix.err.goal' });
    expect(scheduleData({ goal: 'x', every: 'daily', time: '25:00' })).toEqual({ ok: false, error: 'matrix.err.time' });
    expect(scheduleData({ goal: 'x', every: 'weekly', time: '8:30', weekday: '9' })).toEqual({ ok: false, error: 'matrix.err.weekday' });
    expect(scheduleData({ goal: ' plan ', every: 'daily', time: '8:30' })).toEqual({ ok: true, data: { goal: 'plan', every: 'daily', time: '08:30' } });
    expect(scheduleData({ goal: 'plan', every: 'weekly', time: '18:05', weekday: '1' })).toEqual({ ok: true, data: { goal: 'plan', every: 'weekly', time: '18:05', weekday: 1 } });
    expect(EXAMPLES.every((k) => k.startsWith('matrix.example.'))).toBe(true);
  });
});
