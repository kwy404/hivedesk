// The computer control loop: look at the screen, plan one action, show where it will click, act, check that
// the screen changed, and go on until the goal is done. Steps that cannot be undone wait for a yes.
// The person can stop it at any moment: Esc, the kill hotkey, the Stop button, or grabbing the mouse.
import { classifyAction } from './gate.js';
import { toPixels } from './coords.js';
import { screenDifference } from './png.js';

export const POINT_MS = 600;
export const SETTLE_MS = 450;

const CLICKS = { click: 'left', double_click: 'left', right_click: 'right' };

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * @param {{
 *   goal: string,
 *   look: () => Promise<{ png: Buffer, width: number, height: number, display?: { x: number, y: number, w: number, h: number }, scale?: number }>,
 *   decide: (o: { goal: string, screenshot: object, history: object[], signal?: AbortSignal }) => Promise<object>,
 *   input: { move: Function, click: Function, type: Function, key: Function, scroll: Function, open: Function, release?: Function, onStop?: (fn: (reason: string) => void) => (() => void) | void },
 *   confirm: (action: object) => Promise<boolean>,
 *   onStep?: (step: object) => void,
 *   signal?: AbortSignal,
 *   maxSteps?: number,
 *   pointMs?: number,
 *   settleMs?: number,
 *   changed?: (a: Buffer, b: Buffer) => boolean
 * }} o
 * @returns {Promise<{ done: boolean, steps: object[], stoppedBy?: 'user'|'limit'|'error'|'refused', reason?: string, error?: string, question?: string, say?: string }>}
 */
export async function runControl(o) {
  const { goal, look, decide, input, confirm } = o;
  const maxSteps = o.maxSteps ?? 30;
  const pointMs = o.pointMs ?? POINT_MS;
  const settleMs = o.settleMs ?? SETTLE_MS;
  const changed = o.changed || ((a, b) => screenDifference(a, b) >= 1);
  const emit = (s) => { try { o.onStep?.(s); } catch { /* a listener must not break control */ } };
  const ctrl = new AbortController();
  let stopReason = null;
  const stopNow = (reason) => { if (!stopReason) stopReason = reason || 'user'; ctrl.abort(); };
  const onAbort = () => stopNow('user');
  if (o.signal?.aborted) stopNow('user');
  o.signal?.addEventListener('abort', onAbort, { once: true });
  const off = input.onStop?.((reason) => stopNow(reason || 'user'));
  const signal = ctrl.signal;
  const steps = [];
  const history = [];

  const finish = (r) => {
    o.signal?.removeEventListener('abort', onAbort);
    if (typeof off === 'function') off();
    try { input.release?.(); } catch { /* releasing anyway */ }
    if (r.stoppedBy) emit({ phase: 'stopped', stoppedBy: r.stoppedBy, reason: r.reason, error: r.error });
    return { ...r, steps };
  };
  const stopped = () => finish({ done: false, stoppedBy: 'user', reason: stopReason || 'user' });

  try {
    emit({ phase: 'look', step: 0 });
    let shot = await look();
    for (let n = 0; n < maxSteps; n++) {
      if (signal.aborted) return stopped();
      emit({ phase: 'plan', step: n + 1 });
      const action = await decide({ goal, screenshot: shot, history, signal });
      if (signal.aborted) return stopped();
      if (!action || typeof action !== 'object') throw Object.assign(new Error('no action'), { code: 'bad_answer' });
      emit({ phase: 'plan', step: n + 1, action });

      if (action.type === 'done') {
        steps.push({ action });
        emit({ phase: 'done', action, say: action.say });
        return finish({ done: true, say: action.say });
      }
      if (action.type === 'ask') {
        steps.push({ action });
        emit({ phase: 'stopped', action, reason: 'ask', question: action.say || action.text });
        return finish({ done: false, question: action.say || action.text || '' });
      }

      // The gate: a step that cannot be undone needs a yes first; a no stops everything.
      const gate = classifyAction(action);
      if (gate.irreversible || action.irreversible === true) {
        const yes = await confirm({ ...action, kind: gate.kind || 'other', reason: gate.reason });
        if (signal.aborted) return stopped();
        if (yes !== true) {
          steps.push({ action, refused: true });
          return finish({ done: false, stoppedBy: 'refused', reason: gate.kind || 'other' });
        }
      }

      const record = { action };
      try {
        if (CLICKS[action.type]) {
          const p = toPixels(action, shot);
          emit({ phase: 'point', x: p.x, y: p.y, action });
          await sleep(pointMs, signal);
          if (signal.aborted) return stopped();
          emit({ phase: 'act', action, x: p.x, y: p.y });
          await input.click(p.x, p.y, { button: CLICKS[action.type], double: action.type === 'double_click' });
          record.at = p;
        } else if (action.type === 'type') {
          emit({ phase: 'act', action });
          await input.type(action.text);
        } else if (action.type === 'key') {
          emit({ phase: 'act', action });
          await input.key(action.keys);
        } else if (action.type === 'scroll') {
          if (action.x != null && action.y != null) {
            const p = toPixels(action, shot);
            await input.move(p.x, p.y);
          }
          emit({ phase: 'act', action });
          await input.scroll(action.dx || 0, action.dy || 0);
        } else if (action.type === 'open') {
          emit({ phase: 'act', action });
          await input.open(action.target);
        } else if (action.type === 'wait') {
          emit({ phase: 'act', action });
          await sleep(Math.min(5000, action.ms || 1000), signal);
        }
      } catch (err) {
        if (signal.aborted) return stopped();
        // A failed step goes back to the model once; a step that fails for a missing permission or tool stops.
        if (err?.code && ['needs_permission', 'no_input', 'unsupported'].includes(err.code)) throw err;
        record.error = String(err?.message || err);
      }
      if (signal.aborted) return stopped();

      // Check: did the screen change? The next look is also the next step's screenshot.
      await sleep(action.type === 'open' ? settleMs * 3 : settleMs, signal);
      if (signal.aborted) return stopped();
      const next = await look();
      record.changed = changed(shot.png, next.png);
      emit({ phase: 'check', action, changed: record.changed });
      steps.push(record);
      history.push(record);
      shot = next;
    }
    return finish({ done: false, stoppedBy: 'limit' });
  } catch (err) {
    if (signal.aborted) return stopped();
    return finish({ done: false, stoppedBy: 'error', error: String(err?.message || err), reason: err?.code || 'error' });
  }
}
