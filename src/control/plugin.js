// The computer control plug-in of the engine: "faz pra mim" runs the vision loop on this computer.
//
// Commands (local user only; a peer or a Code together guest never reaches them):
//   control.start   { goal, display? }     starts a run; answers { id } at once, progress comes as live frames
//   control.stop    {}                     stops the run now
//   control.confirm { id, yes }            the answer to a confirmation request (id: the confirmId of the frame)
//   control.status  {}                     { running, id, goal, steps, support, pending }
// Live frames:
//   control.state   { running, id?, goal?, indicator }     indicator: true when the app must show its own "controlling" bar
//   control.step    { id, phase, action?, x?, y?, changed?, say?, stoppedBy? }
//   control.confirm { id, confirmId, kind, reason, say, target, type }
//   control.done    { id, done, stoppedBy?, reason?, say?, question?, error?, steps }
import { runControl } from './loop.js';
import { decideWithVision } from './decide.js';
import { captureScreen } from './screen.js';
import { createInput, inputSupport } from './input.js';
import { checkContent } from '../policy/content.js';

export class ControlError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const CONFIRM_TIMEOUT_MS = 120_000;

/**
 * The engine side of computer control, without the server (unit tested with fakes).
 * @param {{ bus?: { live: Function }, home?: string, vision?: object, platform?: string,
 *           capture?: Function, makeInput?: Function, support?: Function, loadVision?: () => Promise<object|null>,
 *           onStep?: (step: object) => void, maxSteps?: number, pointMs?: number, settleMs?: number, maxWidth?: number,
 *           indicatorText?: string }} o
 */
export function createControl(o = {}) {
  const live = (type, data) => { try { o.bus?.live(type, data); } catch { /* a viewer must not break control */ } };
  const platform = o.platform || process.platform;
  let run = null;
  let seq = 0;
  const pending = new Map();
  let vision = o.vision || null;

  async function getVision() {
    if (vision) return vision;
    if (o.loadVision) vision = await o.loadVision();
    else {
      try {
        const mod = await import('../vision/index.js');
        if (typeof mod.createVision === 'function') vision = mod.createVision({ home: o.home, bus: o.bus });
      } catch { vision = null; }
    }
    if (!vision) throw new ControlError('needs_vision', 'The vision model is not available yet. Install it in Settings, then try again.');
    return vision;
  }

  function askConfirm(id, action, external) {
    if (external) return Promise.resolve(external(action)).then((v) => v === true).catch(() => false);
    const confirmId = `c${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(confirmId); resolve(false); }, o.confirmTimeoutMs ?? CONFIRM_TIMEOUT_MS);
      timer.unref?.();
      pending.set(confirmId, (yes) => { clearTimeout(timer); pending.delete(confirmId); resolve(yes === true); });
      live('control.confirm', { id, confirmId, kind: action.kind || 'other', reason: action.reason || '', say: action.say || '', target: action.target || '', type: action.type, text: action.type === 'type' ? String(action.text || '').slice(0, 200) : undefined });
    });
  }

  /**
   * Runs one goal to the end. Used by control.start and by voice or live mode directly.
   * @param {{ goal: string, display?: number, onStep?: Function, confirm?: (action: object) => Promise<boolean>, signal?: AbortSignal }} req
   */
  async function runGoal(req) {
    const goal = String(req.goal || '').trim().slice(0, 2000);
    if (!goal) throw new ControlError('bad_request', 'say what to do');
    const policy = checkContent(goal, { kind: 'text' });
    if (policy.blocked) throw Object.assign(new ControlError('refused', policy.message), { rule: policy.rule });
    if (run) throw new ControlError('conflict', 'computer control is already running');
    const support = (o.support || inputSupport)({ platform });
    if (!support.ok && !o.makeInput) throw new ControlError(support.code || 'unsupported', support.hint || 'computer control is not available here');
    const v = await getVision();
    const st = typeof v.status === 'function' ? await v.status() : null;
    if (st && st.ready === false) throw new ControlError('needs_vision', 'The vision model is not installed yet. Install it in Settings, then try again.');

    const id = `ctl_${Date.now().toString(36)}_${++seq}`;
    const ctrl = new AbortController();
    if (req.signal) req.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    let input;
    try {
      input = (o.makeInput || createInput)({ platform, indicatorText: o.indicatorText });
    } catch (err) {
      throw new ControlError(err.code || 'unsupported', err.hint || err.message);
    }
    run = { id, goal, ctrl, steps: 0, startedAt: Date.now(), input };
    live('control.state', { running: true, id, goal, indicator: !support.indicator });
    const capture = o.capture || captureScreen;
    const decide = decideWithVision(v, { platform, maxWidth: o.maxWidth });
    try {
      const result = await runControl({
        goal,
        look: () => capture({ display: Number.isInteger(req.display) ? req.display : undefined, platform }),
        decide,
        input,
        confirm: (action) => askConfirm(id, action, req.confirm),
        onStep: (step) => {
          if (step.phase === 'act') run.steps++;
          const frame = { id, ...step };
          if (frame.action) frame.action = { ...frame.action };
          live('control.step', frame);
          try { req.onStep?.(step); } catch { /* the overlay must not break control */ }
          try { o.onStep?.(step); } catch { /* same */ }
        },
        signal: ctrl.signal,
        maxSteps: o.maxSteps,
        pointMs: o.pointMs,
        settleMs: o.settleMs
      });
      live('control.done', { id, done: result.done, stoppedBy: result.stoppedBy, reason: result.reason, say: result.say, question: result.question, error: result.error, steps: result.steps.length });
      return { id, ...result };
    } finally {
      try { input.close(); } catch { /* closing anyway */ }
      for (const fn of pending.values()) fn(false);
      pending.clear();
      run = null;
      live('control.state', { running: false, id });
    }
  }

  return {
    runGoal,
    /** Starts a run in the background; resolves { id } once it started (or rejects when it cannot start). */
    async start(d = {}) {
      let started;
      const ready = new Promise((resolve) => { started = resolve; });
      const p = runGoal({ goal: d.goal, display: d.display, onStep: (s) => { if (s.phase === 'look') started(run?.id); } });
      p.then((r) => started(r.id), () => started(null));
      const id = await Promise.race([ready, p.then((r) => r.id)]);
      if (!id) await p; // it could not start: rethrow its error
      return { id, started: true };
    },
    stop() {
      if (!run) return { stopped: false };
      run.ctrl.abort();
      return { stopped: true };
    },
    confirm(d = {}) {
      const fn = pending.get(String(d.confirmId || d.id || ''));
      if (!fn) {
        // Without a confirmId, the oldest open question is answered.
        const first = pending.values().next().value;
        if (!first || d.confirmId) throw new ControlError('not_found', 'nothing is waiting for a yes');
        first(d.yes === true);
        return { answered: true };
      }
      fn(d.yes === true);
      return { answered: true };
    },
    status() {
      return { running: !!run, id: run?.id || null, goal: run?.goal || null, steps: run?.steps || 0, pending: [...pending.keys()], support: (o.support || inputSupport)({ platform }) };
    },
    close() { run?.ctrl.abort(); }
  };
}

/** Wraps a command handler so only the person at this computer may run it. */
export function localOnly(type, fn) {
  return async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user' || (d && typeof d === 'object' && d.as)) throw new ControlError('forbidden', `${type} is for the person at this computer`);
    try {
      return await fn(d && typeof d === 'object' ? d : {}, client, ctx);
    } catch (err) {
      if (err instanceof ControlError) throw err;
      throw new ControlError(typeof err?.code === 'string' && /^[a-z][a-z_]{1,40}$/.test(err.code) ? err.code : 'internal', String(err?.hint || err?.message || err));
    }
  };
}

/** The plug-in entry, same shape as src/voice/index.js. */
export default function controlPlugin({ bus, server, config = {}, vision, onStep } = {}) {
  const control = createControl({ bus, home: config.home, vision, onStep });
  const cmd = (type, fn) => server.command(type, localOnly(type, fn), { local: true });
  cmd('control.start', (d) => control.start(d));
  cmd('control.stop', () => control.stop());
  cmd('control.confirm', (d) => control.confirm(d));
  cmd('control.status', () => control.status());
  return control;
}
