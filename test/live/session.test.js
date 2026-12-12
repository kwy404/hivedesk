// The live screen tutor with fakes: the state machine, the gating that keeps the vision model quiet while
// nobody asks, the step by step lesson that waits for the screen to change around each target, the
// reminders, stop, the overlay commands, and the change detector on real PNG bytes.
import { describe, it, expect, vi } from 'vitest';
import { createLiveSession, transition, shouldAsk, pace, stepCommands, STATES } from '../../src/live/session.js';
import { createChangeDetector, targetRegion, encodePng, decodePng, thumbnail, diff } from '../../src/live/frames.js';
import { normalizeAnswer, extractJson, tutorPrompt, tutorSystem } from '../../src/live/prompt.js';
import { normToPhysical, logicalLayout, toOverlayPoint, cmdsToOverlayUnits } from '../../src/live/coords.js';

const W = 192;
const H = 108;
/** A screen: a flat background, optionally with a bright block in a 0..1 box (a menu opened). */
function screen(block = null, bg = 30) {
  const data = Buffer.alloc(W * H * 3, bg);
  if (block) {
    for (let y = Math.floor(block.y * H); y < Math.floor((block.y + block.h) * H); y++) {
      for (let x = Math.floor(block.x * W); x < Math.floor((block.x + block.w) * W); x++) data.fill(230, (y * W + x) * 3, (y * W + x) * 3 + 3);
    }
  }
  return encodePng({ width: W, height: H, channels: 3, data });
}

function fakeOverlay() {
  const log = [];
  return {
    log,
    draw: vi.fn(async (cmds) => { log.push(['draw', cmds]); return true; }),
    clear: vi.fn(async () => { log.push(['clear']); return true; }),
    mascot: vi.fn(async (m) => { log.push(['mascot', m]); return true; }),
    badge: vi.fn(async (on) => { log.push(['badge', on]); return true; })
  };
}

function setup(answers, extra = {}) {
  let current = screen();
  const frames = [];
  const said = [];
  const overlay = fakeOverlay();
  const vision = { ask: vi.fn(async () => ({ json: answers.shift() || { say: '', steps: [], wait_for_change: false, done: true } })) };
  const session = createLiveSession({
    capture: async () => ({ png: current, width: 1920, height: 1080, scale: 1, display: { x: 0, y: 0, w: 1920, h: 1080 } }),
    vision, overlay,
    speak: async (t) => { said.push(t); },
    emit: (type, data) => frames.push({ type, data }),
    autoTick: false, stepPauseMs: 0, stepTimeoutMs: 60000, settleMs: 0,
    strings: (k, p) => (p && Object.keys(p).length ? `${k}:${JSON.stringify(p)}` : k),
    ...extra
  });
  return { session, vision, overlay, frames, said, setScreen: (s) => { current = s; } };
}

describe('the live state machine', () => {
  it('moves between the states and stop always goes off', () => {
    expect(STATES).toContain('waiting_for_user');
    expect(transition('off', 'start')).toBe('watching');
    expect(transition('watching', 'voice')).toBe('listening');
    expect(transition('listening', 'heard')).toBe('thinking');
    expect(transition('thinking', 'point')).toBe('pointing');
    expect(transition('pointing', 'wait')).toBe('waiting_for_user');
    expect(transition('off', 'voice')).toBe('off');
    for (const s of STATES) expect(transition(s, 'stop')).toBe('off');
  });

  it('asks the model only when the user spoke or a waiting step saw a change', () => {
    expect(shouldAsk({})).toBe(false);
    expect(shouldAsk({ changed: true })).toBe(false);
    expect(shouldAsk({ changed: true, waiting: true })).toBe(true);
    expect(shouldAsk({ spoke: true })).toBe(true);
  });

  it('watches less often on weak machines', () => {
    expect(pace({ cpus: 2, ramBytes: 4e9 })).toEqual({ weak: true, fps: 1 / 3 });
    expect(pace({ cpus: 8, ramBytes: 16e9 })).toEqual({ weak: false, fps: 1 });
  });
});

describe('a lesson, step by step', () => {
  it('points at the first step, waits until the user does it, then continues with the next screen', async () => {
    const answers = [
      { say: 'Click Insert at the top.', steps: [{ n: 1, x: 100, y: 60, label: 'Insert', shape: 'circle' }], wait_for_change: true, done: false },
      { say: 'Now click PivotTable.', steps: [{ n: 1, x: 120, y: 140, label: 'PivotTable', shape: 'rect', box: { x: 100, y: 120, w: 40, h: 40 } }], wait_for_change: true, done: true }
    ];
    const t = setup(answers);
    await t.session.start();
    expect(t.overlay.badge).toHaveBeenCalledWith(true, 'live.ui.badge');
    const p = t.session.heard('how do I make a pivot table in Excel?');
    await vi.waitFor(() => expect(t.session.state).toBe('waiting_for_user'));
    expect(t.vision.ask).toHaveBeenCalledTimes(1);
    const draw = t.overlay.log.find((l) => l[0] === 'draw')[1];
    expect(draw.map((c) => c.t)).toEqual(['circle', 'step']);
    expect(draw[1]).toMatchObject({ t: 'step', n: 1, label: 'Insert' });
    expect(t.overlay.mascot).toHaveBeenCalledWith(expect.objectContaining({ state: 'pointing', x: 192, y: 65 }));
    expect(t.frames.find((f) => f.type === 'live.step').data).toMatchObject({ n: 1, label: 'Insert', of: 1 });

    // a change far from the target does not count
    t.setScreen(screen({ x: 0.7, y: 0.7, w: 0.05, h: 0.05 }));
    await t.session.tick();
    expect(t.session.state).toBe('waiting_for_user');

    // the user clicks Insert: the ribbon under it changes
    t.setScreen(screen({ x: 0.0, y: 0.0, w: 0.25, h: 0.2 }));
    await t.session.tick();
    await vi.waitFor(() => expect(t.vision.ask).toHaveBeenCalledTimes(2));
    expect(t.vision.ask.mock.calls[1][0].prompt).toMatch(/Steps already done: 1\. Insert/);
    await vi.waitFor(() => expect(t.session.state).toBe('waiting_for_user'));
    t.setScreen(screen({ x: 0.05, y: 0.05, w: 0.15, h: 0.2 }, 60));
    await t.session.tick();
    expect(await p).toBe('done');
    expect(t.said).toEqual(['Click Insert at the top.', 'Now click PivotTable.', 'live.say.done']);
    expect(t.session.state).toBe('watching');
    expect(t.session.stats.asks).toBe(2);
  });

  it('a still or busy screen never reaches the model while nobody asked', async () => {
    const t = setup([]);
    await t.session.start();
    for (let i = 0; i < 5; i++) {
      t.setScreen(screen({ x: Math.random() * 0.5, y: 0.2, w: 0.3, h: 0.3 }, 20 + i * 30));
      await t.session.tick();
    }
    expect(t.vision.ask).not.toHaveBeenCalled();
    expect(t.session.stats.frames).toBe(5);
    expect(t.session.stats.changes).toBeGreaterThan(0);
  });

  it('reminds the user, then gives up when the screen never changes', async () => {
    const t = setup([{ say: 'Click File.', steps: [{ n: 1, x: 20, y: 20, label: 'File', shape: 'arrow' }], wait_for_change: true, done: false }], { stepTimeoutMs: 20, maxReminders: 1 });
    await t.session.start();
    expect(await t.session.heard('how do I save?')).toBe('timeout');
    expect(t.said).toContain('live.say.reminder:{"label":"File"}');
    expect(t.said.at(-1)).toBe('live.say.giveUp');
  });

  it('a question about the screen is answered without steps', async () => {
    const t = setup([{ say: 'That error means the file is open elsewhere.', steps: [], wait_for_change: false, done: true }]);
    expect(await t.session.heard('what is this error?')).toBe('done');
    expect(t.said).toEqual(['That error means the file is open elsewhere.']);
    expect(t.overlay.draw).not.toHaveBeenCalled();
  });

  it('stop ends the lesson at once and hides everything', async () => {
    const t = setup([{ say: '', steps: [{ n: 1, x: 500, y: 500, label: 'OK', shape: 'circle' }], wait_for_change: true, done: false }]);
    await t.session.start();
    const p = t.session.heard('help');
    await vi.waitFor(() => expect(t.session.state).toBe('waiting_for_user'));
    t.session.stop();
    expect(await p).toBe('cancelled');
    expect(t.session.state).toBe('off');
    expect(t.overlay.mascot).toHaveBeenLastCalledWith({ hide: true });
    expect(t.overlay.badge).toHaveBeenLastCalledWith(false);
  });

  it('a new question replaces the running lesson', async () => {
    const t = setup([
      { say: '', steps: [{ n: 1, x: 500, y: 500, label: 'A', shape: 'circle' }], wait_for_change: true, done: false },
      { say: 'B answer', steps: [], wait_for_change: false, done: true }
    ]);
    await t.session.start();
    const first = t.session.heard('first');
    await vi.waitFor(() => expect(t.session.state).toBe('waiting_for_user'));
    const second = t.session.heard('second');
    expect(await first).toBe('cancelled');
    expect(await second).toBe('done');
  });

  it('the vision model failing is said in plain words', async () => {
    const t = setup([]);
    t.vision.ask.mockRejectedValueOnce(new Error('llama died'));
    expect(await t.session.heard('help')).toBe('error');
    expect(t.said).toEqual(['live.say.visionFailed']);
  });

  it('the voice of the user hushes the tutor and the mascot listens', async () => {
    const stopSpeaking = vi.fn();
    const t = setup([], { stopSpeaking });
    await t.session.start();
    t.session.voice(true);
    expect(t.session.state).toBe('listening');
    expect(stopSpeaking).toHaveBeenCalled();
    expect(t.overlay.mascot).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'listening' }));
    t.session.voice(false);
    expect(t.session.state).toBe('watching');
  });

  it('refuses the two hard blocked requests only', async () => {
    const t = setup([]);
    expect(await t.session.heard('sex with a child')).toBe('refused');
    expect(t.vision.ask).not.toHaveBeenCalled();
    expect(t.frames.some((f) => f.type === 'live.refused')).toBe(true);
  });
});

describe('overlay commands and coordinates', () => {
  it('turns a step into drawings in physical pixels', () => {
    const frame = { width: 1280, height: 720, scale: 2, display: { x: 0, y: 0, w: 3840, h: 2160 } };
    const c = stepCommands({ n: 2, x: 500, y: 500, label: 'Next', shape: 'circle' }, frame);
    expect(c.point).toEqual({ x: 1920, y: 1080 });
    expect(c.cmds[0]).toEqual({ t: 'circle', x: 1920, y: 1080, r: 52 });
    expect(c.cmds[1]).toMatchObject({ t: 'step', n: 2, label: 'Next' });
    const r = stepCommands({ n: 1, x: 100, y: 100, label: 'A', shape: 'rect', box: { x: 50, y: 50, w: 100, h: 100 } }, frame);
    expect(r.cmds[0].t).toBe('rect');
    const a = stepCommands({ n: 1, x: 900, y: 500, label: 'A', shape: 'arrow' }, frame);
    expect(a.cmds[0].t).toBe('arrow');
  });

  it('maps physical pixels to logical points per display (Retina next to a normal screen)', () => {
    const layout = logicalLayout([
      { id: 1, x: 0, y: 0, width: 2880, height: 1800, scale: 2, primary: true },
      { id: 2, x: 2880, y: 0, width: 1920, height: 1080, scale: 1 }
    ]);
    expect(toOverlayPoint({ x: 1440, y: 900 }, layout, 'logical')).toMatchObject({ x: 720, y: 450, scale: 2 });
    expect(toOverlayPoint({ x: 2880 + 100, y: 50 }, layout, 'logical')).toMatchObject({ x: 1440 + 100, y: 50 });
    expect(toOverlayPoint({ x: 1440, y: 900 }, layout, 'physical')).toMatchObject({ x: 1440, y: 900 });
    const cmds = cmdsToOverlayUnits([{ t: 'circle', x: 1440, y: 900, r: 40 }], layout, 'logical');
    expect(cmds[0]).toMatchObject({ x: 720, y: 450, r: 20 });
    expect(normToPhysical({ x: 1000, y: 0 }, { width: 10, height: 10, display: { x: 100, y: 0, w: 200, h: 100 } })).toEqual({ x: 300, y: 0 });
  });
});

describe('change detection on PNG bytes', () => {
  it('decodes our PNGs and compares grids', () => {
    const img = decodePng(screen());
    expect(img).toMatchObject({ width: W, height: H, channels: 3 });
    const a = thumbnail(screen());
    const b = thumbnail(screen({ x: 0, y: 0, w: 0.5, h: 0.5 }));
    expect(diff(a, a)).toBe(0);
    expect(diff(a, b)).toBeGreaterThan(0.2);
    expect(diff(a, b, { region: { x: 0.6, y: 0.6, w: 0.3, h: 0.3 } })).toBe(0);
  });

  it('a change in the target area counts, a tiny change elsewhere does not', () => {
    const d = createChangeDetector();
    d.reset(screen());
    const region = targetRegion({ x: 100, y: 100 });
    expect(d.check(screen({ x: 0.8, y: 0.8, w: 0.04, h: 0.04 }), { region }).changed).toBe(false);
    expect(d.check(screen({ x: 0.05, y: 0.05, w: 0.1, h: 0.1 }), { region }).changed).toBe(true);
    expect(d.check(screen(), {}).changed).toBe(false);
  });
});

describe('the tutor prompt and answers', () => {
  it('normalizes what the model says', () => {
    const a = normalizeAnswer('Sure! {"say":"Click it","steps":[{"x":2000,"y":-5,"label":"Go","shape":"star"},{"x":"a"}],"done":false}');
    expect(a.steps).toEqual([{ n: 1, x: 1000, y: 0, label: 'Go', shape: 'circle' }]);
    expect(a.wait_for_change).toBe(true);
    expect(normalizeAnswer('just words').done).toBe(true);
    expect(extractJson('no json')).toBeNull();
  });

  it('asks in the user language with the steps done so far', () => {
    expect(tutorSystem('pt-BR')).toMatch(/Brazilian Portuguese/);
    expect(tutorPrompt({ goal: 'tabela', history: ['Inserir'] })).toMatch(/1\. Inserir/);
  });
});
