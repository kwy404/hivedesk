import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSchedules, nextRun, parseTime } from '../../src/matrix/schedule.js';

const tmp = [];
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function home() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-msch-')); tmp.push(d); return d; }

// Local times, so the tests pass in any time zone.
const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();

describe('matrix schedules', () => {
  it('reads times and finds the next daily and weekly run', () => {
    expect(parseTime('8:30')).toEqual([8, 30]);
    expect(parseTime('24:00')).toBeNull();
    expect(parseTime('x')).toBeNull();
    // Friday 2026-12-11 10:00.
    const fri10 = at(2026, 12, 11, 10, 0);
    expect(nextRun({ every: 'daily', time: '09:00' }, fri10)).toBe(at(2026, 12, 12, 9, 0));
    expect(nextRun({ every: 'daily', time: '11:00' }, fri10)).toBe(at(2026, 12, 11, 11, 0));
    expect(nextRun({ every: 'weekly', time: '08:00', weekday: 1 }, fri10)).toBe(at(2026, 12, 14, 8, 0));
    expect(nextRun({ every: 'weekly', time: '09:00', weekday: 5 }, fri10)).toBe(at(2026, 12, 18, 9, 0));
    expect(nextRun({ every: 'weekly', time: '11:00', weekday: 5 }, fri10)).toBe(at(2026, 12, 11, 11, 0));
  });

  it('adds, validates, updates, saves and removes schedules', () => {
    const h = home();
    let clock = at(2026, 12, 11, 10, 0);
    const frames = [];
    const s = createSchedules({ home: h, start: () => ({ id: 'm1' }), now: () => clock, live: (t, d) => frames.push(t) });
    expect(() => s.add({ goal: '' })).toThrow(/Say what/);
    expect(() => s.add({ goal: 'g', time: '25:00' })).toThrow(/time like/);
    expect(() => s.add({ goal: 'g', every: 'weekly', weekday: 9 })).toThrow(/day of the week/);
    const a = s.add({ goal: 'resumo das noticias', every: 'daily', time: '07:30' });
    expect(a.nextRun).toBe(at(2026, 12, 12, 7, 30));
    const b = s.update(a.id, { every: 'weekly', weekday: 1, time: '08:00' });
    expect(b).toMatchObject({ goal: 'resumo das noticias', every: 'weekly', weekday: 1, nextRun: at(2026, 12, 14, 8, 0) });
    expect(frames).toContain('matrix.schedules');
    const again = createSchedules({ home: h, start: () => null, now: () => clock });
    expect(again.list()).toHaveLength(1);
    expect(s.remove(a.id)).toEqual({ removed: true });
    expect(() => s.remove(a.id)).toThrow(/does not exist/);
  });

  it('starts a due mission once, even when several runs were missed, and skips disabled ones', () => {
    let clock = at(2026, 12, 11, 10, 0);
    const started = [];
    const s = createSchedules({ home: home(), start: (d) => { started.push(d); return { id: `m${started.length}` }; }, now: () => clock });
    const a = s.add({ goal: 'daily', every: 'daily', time: '09:00' });
    const off = s.add({ goal: 'off', every: 'daily', time: '09:00' });
    s.update(off.id, { enabled: false });
    s.tick();
    expect(started).toHaveLength(0);
    clock = at(2026, 12, 15, 12, 0); // four days later, the app was closed
    s.tick();
    s.tick();
    expect(started).toEqual([{ goal: 'daily', scheduleId: a.id }]);
    const after = s.list().find((x) => x.id === a.id);
    expect(after).toMatchObject({ lastMission: 'm1', lastRun: clock, nextRun: at(2026, 12, 16, 9, 0) });
  });

  it('keeps the error when a mission cannot start', () => {
    let clock = at(2026, 12, 11, 10, 0);
    const s = createSchedules({ home: home(), start: () => { throw new Error('refused'); }, now: () => clock });
    const a = s.add({ goal: 'x', time: '10:30' });
    clock = at(2026, 12, 11, 10, 31);
    s.tick();
    expect(s.list().find((x) => x.id === a.id).lastError).toBe('refused');
  });
});
