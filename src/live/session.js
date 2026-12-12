// The live screen tutor: the user turns live mode on and talks; the app watches the screen at a low frame
// rate, answers by voice and draws on the screen to teach, one step at a time, waiting until the user did
// each step (the screen changed around the target) before the next one.
//
// Cost control: a frame is a PNG decode and a 48 by 27 gray grid compared with the last one. The vision
// model is asked ONLY when the user spoke, or during a lesson when the screen changed meaningfully after
// a step. A still screen, or a screen that changes while nobody asked anything, never reaches the model.
//
// Everything outside is injected (capture, vision, overlay, speak, timers), so the machine, the gating and
// the step pacing are unit tested with fakes (test/live/session.test.js).
import { checkContent } from '../policy/content.js';
import { createChangeDetector, targetRegion } from './frames.js';
import { normToPhysical, normBoxToPhysical } from './coords.js';
import { TUTOR_SCHEMA, tutorSystem, tutorPrompt, normalizeAnswer } from './prompt.js';
import { sayer } from './strings.js';

export const STATES = Object.freeze(['off', 'watching', 'listening', 'thinking', 'pointing', 'talking', 'waiting_for_user']);

// state -> event -> next state. "stop" goes to off from everywhere; an event a state does not list is ignored.
const TABLE = Object.freeze({
  off: { start: 'watching' },
  watching: { voice: 'listening', heard: 'thinking', think: 'thinking', point: 'pointing', talk: 'talking', wait: 'waiting_for_user' },
  listening: { heard: 'thinking', silence: 'watching', idle: 'watching' },
  thinking: { talk: 'talking', point: 'pointing', fail: 'watching', idle: 'watching', voice: 'listening', heard: 'thinking' },
  talking: { point: 'pointing', wait: 'waiting_for_user', think: 'thinking', idle: 'watching', voice: 'listening', heard: 'thinking' },
  pointing: { talk: 'talking', wait: 'waiting_for_user', think: 'thinking', idle: 'watching', voice: 'listening', heard: 'thinking', point: 'pointing' },
  waiting_for_user: { think: 'thinking', point: 'pointing', talk: 'talking', idle: 'watching', voice: 'listening', heard: 'thinking' }
});

/** The next state for an event (the same state when the event does not apply). */
export function transition(state, event) {
  if (event === 'stop') return 'off';
  return TABLE[state]?.[event] || state;
}

/** Whether a frame should go to the model: the user spoke, or a lesson waits for this change. */
export function shouldAsk({ spoke = false, changed = false, waiting = false } = {}) {
  return !!spoke || (!!changed && !!waiting);
}

/** Frame rate and model speed for this machine: weak machines watch less often and answer slower. */
export function pace({ cpus = 4, ramBytes = 8e9, gpu = null } = {}) {
  const weak = cpus <= 2 || ramBytes < 6e9 || (!gpu && cpus <= 4 && ramBytes < 8e9);
  return { weak, fps: weak ? 1 / 3 : 1 };
}

/** The overlay commands of one step, in physical pixels. */
export function stepCommands(step, frame) {
  const scale = frame?.scale > 0 ? frame.scale : 1;
  const p = normToPhysical(step, frame);
  const cmds = [];
  let r = Math.round(26 * scale);
  if (step.box) {
    const b = normBoxToPhysical(step.box, frame);
    r = Math.max(r, Math.round(Math.max(b.w, b.h) / 2 + 8 * scale));
    if (step.shape === 'rect') {
      const pad = Math.round(6 * scale);
      cmds.push({ t: 'rect', x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 });
    }
  }
  if (step.shape === 'rect' && !step.box) cmds.push({ t: 'rect', x: p.x - r, y: p.y - Math.round(r * 0.7), w: r * 2, h: Math.round(r * 1.4) });
  if (step.shape === 'circle') cmds.push({ t: 'circle', x: p.x, y: p.y, r });
  if (step.shape === 'arrow') {
    const d = Math.round(120 * scale);
    const left = p.x - d > (frame?.display?.x ?? 0);
    cmds.push({ t: 'arrow', from: [left ? p.x - d : p.x + d, p.y - Math.round(d * 0.8)], to: [left ? p.x - Math.round(r * 0.6) : p.x + Math.round(r * 0.6), p.y - Math.round(r * 0.6)] });
  }
  cmds.push({ t: 'step', n: step.n, x: p.x + r, y: p.y - r, label: step.label });
  return { cmds, point: p };
}

const defaultTimers = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t), now: () => Date.now() };

/**
 * @param {{
 *   capture: () => Promise<{ png: Buffer, width: number, height: number, scale?: number, display?: object }>,
 *   vision: { ask: Function },
 *   overlay: { draw: Function, clear: Function, mascot: Function, badge?: Function },
 *   speak: (text: string) => Promise<void>, stopSpeaking?: () => void,
 *   emit?: (type: string, data: object) => void,
 *   lang?: string, fps?: number, weak?: boolean, autoTick?: boolean,
 *   stepTimeoutMs?: number, maxReminders?: number, maxRounds?: number, stepPauseMs?: number, settleMs?: number,
 *   detector?: object, timers?: object, log?: (s: string) => void, strings?: Function
 * }} o
 */
export function createLiveSession(o) {
  const timers = o.timers || defaultTimers;
  const emit = o.emit || (() => {});
  const log = o.log || (() => {});
  const s = o.strings || sayer(o.lang || 'en');
  const detector = o.detector || createChangeDetector();
  const fps = o.fps || (o.weak ? 1 / 3 : 1);
  const stepTimeoutMs = o.stepTimeoutMs ?? 25000;
  const maxReminders = o.maxReminders ?? 2;
  const maxRounds = o.maxRounds ?? 12;
  const stepPauseMs = o.stepPauseMs ?? 1200;
  const settleMs = o.settleMs ?? 900;

  let state = 'off';
  let lesson = 0;          // bumps when a lesson is replaced or stopped
  let ctrl = null;         // AbortController of the running model call
  let waiter = null;       // { region, resolve, timer, reminders, step }
  let tickTimer = null;
  let ticking = false;
  let lastFrame = null;
  let mascotAt = null;
  const stats = { frames: 0, changes: 0, asks: 0 };
  const transcript = [];

  function go(event, extra = {}) {
    const next = transition(state, event);
    if (next === state && event !== 'point') return state;
    state = next;
    emit('live.state', { state, ...extra });
    return state;
  }

  function say(text, kind = 'assistant') {
    const t = String(text || '').trim();
    if (!t) return Promise.resolve();
    transcript.push({ who: kind, text: t, at: timers.now() });
    if (transcript.length > 200) transcript.shift();
    emit('live.transcript', { who: kind, text: t });
    if (kind !== 'assistant') return Promise.resolve();
    return Promise.resolve(o.speak(t)).catch((err) => log(`live speak: ${err.message}`));
  }

  async function capture() {
    const f = await o.capture();
    lastFrame = f;
    return f;
  }

  const sleep = (ms) => new Promise((r) => timers.setTimeout(r, ms));

  function mascot(state2, at = mascotAt) {
    if (!at) return;
    mascotAt = at;
    Promise.resolve(o.overlay.mascot({ x: at.x, y: at.y, state: state2 })).catch(() => {});
  }

  /** One frame: capture, compare, and hand a change to a waiting step. Never asks the model itself. */
  async function tick() {
    if (ticking || state === 'off') return null;
    if (!['watching', 'waiting_for_user'].includes(state)) return null;
    ticking = true;
    try {
      const frame = await capture();
      stats.frames++;
      const w = waiter;
      const r = detector.check(frame.png, { region: w ? w.region : null });
      if (!r.changed) return r;
      stats.changes++;
      detector.accept(r.thumb);
      if (w && shouldAsk({ changed: true, waiting: true })) { finishWait(w, 'changed'); }
      else emit('live.screen', { changed: true });
      return r;
    } catch (err) {
      log(`live capture: ${err.message}`);
      if (err.code === 'no_capture') { emit('live.error', { code: 'no_capture', message: err.message }); stop(); }
      return null;
    } finally { ticking = false; }
  }

  function schedule() {
    if (o.autoTick === false || state === 'off') return;
    tickTimer = timers.setTimeout(async () => { await tick(); schedule(); }, Math.round(1000 / fps));
  }

  function finishWait(w, why) {
    if (waiter !== w) return;
    waiter = null;
    if (w.timer) timers.clearTimeout(w.timer);
    w.resolve(why);
  }

  /** Waits until the screen changes around the step; a gentle reminder after a while, then gives up. */
  function waitForChange(step, my) {
    return new Promise((resolve) => {
      const w = { region: targetRegion(step), resolve, reminders: 0, step, timer: null };
      const arm = () => {
        w.timer = timers.setTimeout(async () => {
          if (waiter !== w || my !== lesson) return;
          if (w.reminders >= maxReminders) { finishWait(w, 'timeout'); return; }
          w.reminders++;
          go('talk');
          mascot('talking');
          await say(s('live.say.reminder', { label: step.label || '' }));
          if (waiter !== w || my !== lesson) return;
          go('wait');
          mascot('pointing');
          arm();
        }, stepTimeoutMs);
      };
      waiter = w;
      arm();
    });
  }

  function cancelLesson() {
    lesson++;
    try { ctrl?.abort(); } catch { /* done */ }
    ctrl = null;
    if (waiter) finishWait(waiter, 'cancelled');
  }

  async function runLesson(goal) {
    const my = ++lesson;
    const history = [];
    // steps are numbered across the lesson: after the screen changes the model plans again from its own step 1
    let shownSteps = 0;
    let note = '';
    const alive = () => my === lesson && state !== 'off';
    for (let round = 0; round < maxRounds; round++) {
      if (!alive()) return 'cancelled';
      go('think');
      await o.overlay.clear();
      mascot('thinking');
      let frame;
      try { frame = await capture(); } catch (err) {
        if (!alive()) return 'cancelled';
        go('fail');
        emit('live.error', { code: err.code || 'no_capture', message: err.message });
        return 'error';
      }
      if (!mascotAt) mascotAt = normToPhysical({ x: 960, y: 900 }, frame);
      ctrl = new AbortController();
      let answer;
      try {
        stats.asks++;
        const res = await o.vision.ask({
          images: [frame.png], system: tutorSystem(o.lang), prompt: tutorPrompt({ goal, history, note }),
          schema: TUTOR_SCHEMA, maxTokens: 500, signal: ctrl.signal
        });
        answer = normalizeAnswer(res?.json ?? res?.text);
      } catch (err) {
        if (!alive()) return 'cancelled';
        log(`live vision: ${err.message}`);
        go('talk');
        await say(s('live.say.visionFailed'));
        go('idle');
        mascot('idle');
        return 'error';
      }
      if (!alive()) return 'cancelled';
      if (answer.say) {
        go('talk');
        mascot('talking');
        await say(answer.say);
        if (!alive()) return 'cancelled';
      }
      if (!answer.steps.length) { finish(); return 'done'; }
      let replan = false;
      for (let i = 0; i < answer.steps.length; i++) {
        const step = { ...answer.steps[i], n: ++shownSteps };
        const last = i === answer.steps.length - 1;
        const { cmds, point } = stepCommands(step, frame);
        go('point', { step: step.n });
        emit('live.step', { n: step.n, label: step.label, x: point.x, y: point.y, of: answer.steps.length });
        await o.overlay.draw(cmds);
        mascot('pointing', point);
        const mustWait = answer.wait_for_change || (last && !answer.done);
        if (!mustWait) { await sleep(stepPauseMs); if (!alive()) return 'cancelled'; continue; }
        // the reference frame is taken after drawing, so our own drawing never counts as a change; where the
        // overlay shows in screenshots (Linux X11) the mascot's flight to the spot must be over first
        if (settleMs) { await sleep(settleMs); if (!alive()) return 'cancelled'; }
        try { detector.reset((await capture()).png); } catch { /* the next tick sets it */ }
        go('wait', { step: step.n });
        if (!alive()) return 'cancelled';
        const why = await waitForChange(step, my);
        if (why !== 'changed') {
          if (why === 'timeout' && alive()) {
            go('talk');
            await say(s('live.say.giveUp'));
            finish();
          }
          return why;
        }
        history.push(step.label || `step ${step.n}`);
        await o.overlay.draw([{ t: 'fade', ms: 300 }]);
        // the screen changed: the positions of the next steps may be stale, so look again
        if (!last) { note = `Planned next: ${answer.steps.slice(i + 1).map((x) => x.label).join(', ')}.`; replan = true; break; }
      }
      if (answer.done && !replan) {
        go('talk');
        mascot('talking');
        await say(s('live.say.done'));
        finish();
        return 'done';
      }
      if (!replan) note = '';
    }
    finish();
    return 'limit';
  }

  function finish() {
    Promise.resolve(o.overlay.clear()).catch(() => {});
    if (state !== 'off') { go('idle'); mascot('idle'); }
  }

  async function start() {
    if (state !== 'off') return status();
    go('start');
    Promise.resolve(o.overlay.badge?.(true, s('live.ui.badge'))).catch(() => {});
    try {
      const f = await capture();
      detector.reset(f.png);
      mascotAt = normToPhysical({ x: 940, y: 880 }, f);
      mascot('idle');
    } catch (err) {
      emit('live.error', { code: err.code || 'no_capture', message: err.message });
    }
    if (o.weak) say(s('live.say.slow'));
    schedule();
    return status();
  }

  function stop() {
    if (state === 'off') return status();
    cancelLesson();
    if (tickTimer) timers.clearTimeout(tickTimer);
    tickTimer = null;
    try { o.stopSpeaking?.(); } catch { /* quiet already */ }
    go('stop');
    Promise.resolve(o.overlay.clear()).catch(() => {});
    Promise.resolve(o.overlay.mascot({ hide: true })).catch(() => {});
    Promise.resolve(o.overlay.badge?.(false)).catch(() => {});
    return status();
  }

  /**
   * What the user said (speech to text, or typed). Starts a lesson; replaces the running one.
   * @returns {Promise<string>} how the lesson ended: done, cancelled, timeout, error, refused, limit
   */
  async function heard(text) {
    const t = String(text || '').trim();
    if (!t) { go('silence'); return 'empty'; }
    if (state === 'off') await start();
    cancelLesson();
    try { o.stopSpeaking?.(); } catch { /* quiet */ }
    say(t, 'user');
    const policy = checkContent(t, { kind: 'text' });
    if (policy.blocked) {
      emit('live.refused', { rule: policy.rule, message: policy.message });
      go('heard');
      go('talk');
      await say(s(`live.say.refused`));
      finish();
      return 'refused';
    }
    go('heard');
    return runLesson(t);
  }

  /** The user started (true) or stopped (false) talking: the mascot listens, the tutor is quiet. */
  function voice(on) {
    if (state === 'off') return;
    if (on) { try { o.stopSpeaking?.(); } catch { /* quiet */ } go('voice'); mascot('listening'); }
    else if (state === 'listening') { go('silence'); mascot('idle'); }
  }

  function status() {
    return { state, fps, weak: !!o.weak, stats: { ...stats }, waiting: waiter ? { step: waiter.step.n, label: waiter.step.label, reminders: waiter.reminders } : null, transcript: transcript.slice(-20) };
  }

  return {
    start, stop, heard, voice, tick, status,
    get state() { return state; },
    get lastFrame() { return lastFrame; },
    get stats() { return { ...stats }; }
  };
}
