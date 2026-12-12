// The window side state of live mode (ui/live/state.js) and the floating assistant drag (ui/live/widget-drag.js).
import { describe, it, expect, vi } from 'vitest';
import { initialLive, reduceLive, orbFor, isActive, controlResultKey, matchCombo, comboLabel, MAX_TRANSCRIPT } from '../../ui/live/state.js';
import { widgetDrag, clickOrDrag } from '../../ui/live/widget-drag.js';

describe('live state from the engine frames', () => {
  it('turns live mode on and off and clears the step', () => {
    let s = reduceLive(initialLive(), 'live.state', { state: 'watching', weak: true, fps: 0.5 });
    expect(isActive(s)).toBe(true);
    expect(s).toMatchObject({ weak: true, fps: 0.5 });
    s = reduceLive(s, 'live.step', { n: 2, of: 3, label: 'Click Insert' });
    expect(s.step).toEqual({ n: 2, of: 3, label: 'Click Insert' });
    expect(orbFor({ ...s, state: 'waiting_for_user' })).toBe('pointing');
    s = reduceLive(s, 'live.state', { state: 'off' });
    expect(s.step).toBe(null);
    expect(isActive(s)).toBe(false);
    expect(orbFor(s)).toBe('idle');
  });

  it('keeps the transcript short and skips empty lines', () => {
    let s = initialLive();
    for (let i = 0; i < MAX_TRANSCRIPT + 5; i++) s = reduceLive(s, 'live.transcript', { who: i % 2 ? 'user' : 'x', text: `l${i}` });
    expect(s.transcript).toHaveLength(MAX_TRANSCRIPT);
    expect(s.transcript.at(-1)).toEqual({ who: 'assistant', text: `l${MAX_TRANSCRIPT + 4}` });
    expect(reduceLive(s, 'live.transcript', { text: '  ' })).toBe(s);
    expect(reduceLive(s, 'unknown.frame', {})).toBe(s);
  });

  it('follows computer control: the bar, its line and the end result', () => {
    let s = reduceLive(initialLive(), 'control.state', { running: true, goal: 'open notepad' });
    expect(isActive(s)).toBe(true);
    expect(orbFor(s)).toBe('thinking');
    s = reduceLive(s, 'control.step', { action: { say: 'Opening the Start menu' } });
    expect(s.control.say).toBe('Opening the Start menu');
    expect(orbFor(s)).toBe('pointing');
    s = reduceLive(s, 'control.confirm', { confirmId: 'c1', kind: 'delete', say: 'Delete 3 files' });
    expect(s.confirm).toMatchObject({ via: 'click', confirmId: 'c1', kind: 'delete' });
    s = reduceLive(s, 'control.state', { running: false });
    expect(s.confirm).toBe(null);
    s = reduceLive(s, 'control.done', { done: false, stoppedBy: 'user' });
    expect(controlResultKey(s.control.result)).toBe('live.ctl.stopped');
    expect(controlResultKey({ done: true })).toBe('live.ctl.done');
    expect(controlResultKey({ question: 'Which file?' })).toBe('live.ctl.question');
    expect(controlResultKey({ stoppedBy: 'error' })).toBe('live.ctl.failed');
    expect(controlResultKey(null)).toBe(null);
  });

  it('voice control frames start and end a run and drop its confirmation', () => {
    let s = reduceLive(initialLive(), 'live.control', { phase: 'start', goal: 'organize downloads', via: 'tools' });
    expect(s.control).toMatchObject({ running: true, via: 'tools' });
    s = reduceLive(s, 'live.confirm', { kind: 'other', what: 'move 4 files' });
    expect(s.confirm.via).toBe('voice');
    s = reduceLive(s, 'live.control', { phase: 'end', done: true });
    expect(s.control.running).toBe(false);
    expect(s.confirm).toBe(null);
  });

  it('reads the stop and talk shortcuts', () => {
    expect(matchCombo({ key: 'X', ctrlKey: true, shiftKey: true }, 'ctrl+shift+x')).toBe(true);
    expect(matchCombo({ key: 'x', ctrlKey: true }, 'ctrl+shift+x')).toBe(false);
    expect(matchCombo({ key: ' ', ctrlKey: true, shiftKey: true }, 'ctrl+shift+space')).toBe(true);
    expect(matchCombo({ key: 'Escape' }, 'esc')).toBe(true);
    expect(matchCombo({ key: 'a' }, '')).toBe(false);
    expect(comboLabel('ctrl+shift+space')).toBe('Ctrl+Shift+Space');
    expect(comboLabel('ctrl+alt+h')).toBe('Ctrl+Alt+H');
  });
});

describe('dragging the floating assistant', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('a press without moving is a click and never moves the window', async () => {
    const o = { start: vi.fn(), move: vi.fn(), end: vi.fn() };
    const d = widgetDrag(o);
    d.down(100, 100);
    d.move(102, 101);
    expect(clickOrDrag(d.up(102, 101))).toBe('click');
    await flush();
    expect(o.start).not.toHaveBeenCalled();
    expect(o.move).not.toHaveBeenCalled();
    expect(o.end).not.toHaveBeenCalled();
    expect(clickOrDrag(d.up(0, 0))).toBe(null);
  });

  it('a drag starts once, sends moves one at a time with the last place winning, then snaps', async () => {
    const calls = [];
    let release;
    const o = {
      start: () => { calls.push('start'); },
      move: (dx, dy) => { calls.push(`move ${dx},${dy}`); return new Promise((r) => { release = r; }); },
      end: () => { calls.push('end'); }
    };
    const d = widgetDrag(o);
    d.down(10, 10);
    d.move(30, 10);
    await flush();
    d.move(40, 15); // waits: one move is in flight
    d.move(50, 20); // replaces the waiting one
    expect(d.dragging).toBe(true);
    expect(clickOrDrag(d.up(60, 25))).toBe('drag');
    release();
    await flush(); await flush();
    release();
    await flush(); await flush();
    expect(calls).toEqual(['start', 'move 20,0', 'move 50,15', 'end']);
  });
});
