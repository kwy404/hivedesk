// The agent browser plug-in of the engine (same shape as src/control/plugin.js).
//
// Commands (local user only):
//   browser.status   {}                      { state, task, steps, pending, available: { found, source, offer } }
//   browser.start    { goal, url? }          { id }   runs in the background; progress comes as live frames
//   browser.stop     {}                      stops the task now (the browser stays open)
//   browser.pause    {} / browser.takeover {} / browser.resume {}   pause, take control, hand back
//   browser.open     { url }                 the URL bar (words are searched)
//   browser.input    { kind: 'click'|'move'|'wheel'|'key'|'text', x?, y?, dy?, key?, text?, button?, double? }
//   browser.tab      { action: 'new'|'switch'|'close', index?, url? }
//   browser.back     {}
//   browser.confirm  { confirmId, yes }
//   browser.settings { speed?: 'slow'|'normal'|'fast'|'instant', fps? }
//   browser.install  { consent: true }      downloads the browser when none is installed (frames browser.install)
//   browser.close    {}                      closes the browser
//   browser.snapshot {}                      { url, title, elements, forms, walls } the page as the agent reads it
//   browser.act      { action, label? }      one step through the same confirmation rule as the agent
//                                            (label picks the element by its words when there is no id)
//                                            -> { refused, ok, result, gate, step }
//   browser.adblock  { enabled? }            { enabled, blocked, rules, builtin, lists: [...] } the ad and tracker blocker
//   browser.adblock.update { consent: true } downloads EasyList and EasyPrivacy (frames browser.filters { id, received, total })
//   browser.adblock.remove {}                deletes the downloaded lists (the built-in list stays)
// Live frames: browser.state, browser.frame, browser.cursor, browser.target, browser.type, browser.download (session.js),
//   browser.step { id, n, kind, label, text?, say?, reason?, at }, browser.needs_you { id, reason, url },
//   browser.confirm { id, confirmId, kind, reason, target, say }, browser.done { id, done, answer, stoppedBy, error, steps },
//   browser.install { received, total, done?, error? }, browser.blocked { total, page, host, kind } (session.js)
import { createBrowserSession } from './session.js';
import { runBrowserTask, doStep, ACTIONS } from './agent.js';
import { createAdblock } from './adblock.js';
import { findBrowser, BrowserError } from './launch.js';
import { chromiumOffer, installChromium } from './chromium.js';

const CONFIRM_TIMEOUT_MS = 5 * 60_000;
const POLL_MS = 2000;
const MAX_LOG = 200;

/** The id of the element whose words match a label best (exact, then starts with, then contains). */
export function findByLabel(snap, label) {
  const want = String(label || '').trim().toLowerCase();
  if (!want) return null;
  const els = snap?.elements || [];
  const norm = (e) => String(e.label || '').trim().toLowerCase();
  return (els.find((e) => norm(e) === want) || els.find((e) => norm(e).startsWith(want)) || els.find((e) => norm(e).includes(want)))?.id ?? null;
}

/**
 * The engine side without the server (unit tested with a fake DevTools endpoint).
 * @param {{ home: string, bus?: { live: Function }, scheduler?: { turn: Function }, turn?: Function, session?: object,
 *   sessionOptions?: object, confirmTimeoutMs?: number, pollMs?: number, find?: Function, adblock?: object, fetchImpl?: typeof fetch }} o
 */
export function createBrowser(o) {
  const live = (type, data) => { try { o.bus?.live(type, data); } catch { /* a viewer must not break the browser */ } };
  const adblock = o.adblock || createAdblock({ home: o.home, fetchImpl: o.fetchImpl });
  const session = o.session || createBrowserSession({ home: o.home, live, adblock, ...(o.sessionOptions || {}) });
  const turn = o.turn || ((messages, options) => o.scheduler.turn({ workerId: 'browser', messages, options, signal: options?.signal }));
  let task = null;
  let seq = 0;
  const log = [];
  const pending = new Map();
  /** Waiters for the person to hand back control. */
  let resumeWaiters = [];

  const wakeAll = () => { const w = resumeWaiters; resumeWaiters = []; for (const fn of w) fn(); };
  const waitResume = (signal) => new Promise((resolve) => {
    resumeWaiters.push(resolve);
    signal?.addEventListener('abort', resolve, { once: true });
  });

  function pushStep(id, s) {
    const step = { id, n: log.length + 1, at: Date.now(), ...s };
    log.push(step);
    while (log.length > MAX_LOG) log.shift();
    live('browser.step', step);
  }

  function askConfirm(id, req) {
    const confirmId = `b${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(confirmId); resolve(false); }, o.confirmTimeoutMs ?? CONFIRM_TIMEOUT_MS);
      timer.unref?.();
      pending.set(confirmId, (yes) => { clearTimeout(timer); pending.delete(confirmId); live('browser.confirm.closed', { confirmId }); resolve(yes === true); });
      live('browser.confirm', { id, confirmId, kind: req.kind, reason: req.reason, target: req.target, say: req.say });
    });
  }

  /**
   * Runs one goal in the browser to the end. Used by browser.start, the chat tool, Matrix and dev mode.
   * @param {{ goal: string, url?: string, confirm?: (req: object) => Promise<boolean>, onStep?: Function, signal?: AbortSignal, maxSteps?: number }} req
   */
  async function runTask(req) {
    if (task) throw new BrowserError('conflict', 'The browser is already doing something. Stop it first or wait.');
    const id = `brw_${Date.now().toString(36)}_${++seq}`;
    const ctrl = new AbortController();
    if (req.signal) {
      if (req.signal.aborted) ctrl.abort();
      req.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    }
    task = { id, goal: String(req.goal || '').slice(0, 300), ctrl, startedAt: Date.now() };
    log.length = 0;
    session.setMode('agent');
    session.setBusy(true);
    try {
      const result = await runBrowserTask({
        goal: req.goal,
        startUrl: req.url,
        session,
        turn,
        signal: ctrl.signal,
        maxSteps: req.maxSteps,
        confirm: (c) => (req.confirm ? Promise.resolve(req.confirm(c)).then((v) => v === true, () => false) : askConfirm(id, c)),
        onStep: (s) => { if (s.kind !== 'think') pushStep(id, s); try { req.onStep?.(s); } catch { /* same */ } },
        hold: async () => {
          while (['paused', 'takeover'].includes(session.mode) && !ctrl.signal.aborted) await waitResume(ctrl.signal);
        },
        needYou: async (reason, isClear) => {
          session.setMode('needs_you');
          live('browser.needs_you', { id, reason, url: session.state().url });
          // Goes on when the person hands back, or by itself once the page moved past the wall.
          while (!ctrl.signal.aborted && session.mode === 'needs_you') {
            const resumed = waitResume(ctrl.signal).then(() => 'resumed');
            const tick = new Promise((r) => { const t = setTimeout(() => r('tick'), o.pollMs ?? POLL_MS); t.unref?.(); });
            const why = await Promise.race([resumed, tick]);
            if (why === 'resumed') break;
            if (await isClear()) break;
          }
          if (session.mode === 'needs_you' || session.mode === 'takeover') session.setMode('agent');
          resumeWaiters = resumeWaiters.filter(() => true);
        }
      });
      live('browser.done', { id, done: result.done, answer: result.answer, question: result.question, stoppedBy: result.stoppedBy, error: result.error, steps: result.steps, tables: result.tables.length, downloads: result.downloads.map((d) => d.name) });
      return { id, ...result };
    } finally {
      for (const fn of pending.values()) fn(false);
      pending.clear();
      task = null;
      wakeAll();
      session.setBusy(false);
      session.setMode('idle');
    }
  }

  const api = {
    session,
    adblock,
    runTask,
    /** Starts a task in the background; resolves { id } at once. */
    async start(d = {}) {
      const goal = String(d.goal || '').trim();
      if (!goal) throw new BrowserError('bad_request', 'say what to do');
      if (task) throw new BrowserError('conflict', 'The browser is already doing something. Stop it first or wait.');
      await session.ensure();
      const p = runTask({ goal, url: d.url, maxSteps: d.maxSteps ? Math.max(1, Math.min(25, Number(d.maxSteps) || 1)) : undefined });
      p.catch(() => {});
      return { id: task?.id || null, started: true };
    },
    stop() {
      if (!task) return { stopped: false };
      task.ctrl.abort();
      wakeAll();
      return { stopped: true };
    },
    pause() { if (task) session.setMode('paused'); return { mode: session.mode }; },
    takeover() { session.setMode('takeover'); return { mode: session.mode }; },
    resume() {
      session.setMode(task ? 'agent' : 'idle');
      wakeAll();
      return { mode: session.mode };
    },
    async open(d = {}) {
      // Typing in the URL bar while the agent works is taking over.
      if (task && session.mode === 'agent') session.setMode('takeover');
      return session.open(String(d.url || ''));
    },
    async input(d = {}) {
      if (task && session.mode === 'agent') session.setMode('takeover');
      await session.userInput(d);
      return { ok: true };
    },
    async tab(d = {}) {
      if (d.action === 'new') return session.newTab(d.url || '');
      if (d.action === 'switch') return session.switchTab(d.index);
      if (d.action === 'close') return session.closeTab(d.index);
      throw new BrowserError('bad_request', 'unknown tab action');
    },
    back() { return session.back(); },
    confirm(d = {}) {
      const fn = pending.get(String(d.confirmId || ''));
      if (!fn) {
        const first = pending.values().next().value;
        if (!first || d.confirmId) throw new BrowserError('not_found', 'nothing is waiting for a yes');
        first(d.yes === true);
        return { answered: true };
      }
      fn(d.yes === true);
      return { answered: true };
    },
    settings(d = {}) {
      if (d.speed) session.setSpeed(d.speed);
      if (d.fps) session.setFps(d.fps);
      return { speed: session.state().speed, fps: session.state().fps };
    },
    status() {
      const found = (o.find || (() => findBrowser({ home: o.home })))();
      return {
        state: session.state(),
        task: task ? { id: task.id, goal: task.goal, startedAt: task.startedAt } : null,
        steps: log.slice(),
        pending: [...pending.keys()],
        available: { found: !!found, source: found?.source || null, brave: !!found?.brave, offer: found ? null : chromiumOffer() }
      };
    },
    async install(d = {}) {
      const r = await installChromium(o.home, { consented: d.consent === true, onProgress: (p) => live('browser.install', { received: p.received, total: p.total }) });
      live('browser.install', { done: true });
      return { version: r.version };
    },
    async view() {
      await session.ensure();
      await session.refreshFrame();
      return api.status();
    },
    async snapshot() {
      await session.ensure();
      return session.snapshot();
    },
    /** One step chosen outside the model (the person, a test), through the same gate and log as the agent. */
    async act(d = {}) {
      if (task) throw new BrowserError('conflict', 'The browser is already doing something. Stop it first or wait.');
      const a = d.action && typeof d.action === 'object' ? { ...d.action } : null;
      if (!a || !ACTIONS.includes(a.action) || ['done', 'ask'].includes(a.action)) throw new BrowserError('bad_request', 'give one browser action');
      await session.ensure();
      const snap = await session.snapshot();
      if (a.id == null && d.label) {
        a.id = findByLabel(snap, d.label);
        if (a.id == null) throw new BrowserError('not_found', `Nothing on the page says "${String(d.label).slice(0, 60)}".`);
      }
      const id = `act_${Date.now().toString(36)}_${++seq}`;
      const steps = [];
      session.setBusy(true);
      try {
        const r = await doStep({ session, action: a, snap, confirm: (c) => askConfirm(id, c), onStep: (s) => { steps.push(s); pushStep(id, s); } });
        return { ...r, steps, url: session.state().url };
      } finally {
        for (const fn of pending.values()) fn(false);
        session.setBusy(false);
      }
    },
    adblockStatus(d = {}) {
      if (typeof d.enabled === 'boolean') { adblock.setEnabled(d.enabled); live('browser.state', session.state()); }
      return { ...adblock.status(), page: session.blockedCount().page, session: session.blockedCount().total };
    },
    async adblockUpdate(d = {}) {
      const r = await adblock.update({ consent: d.consent === true, onProgress: (p) => live('browser.filters', p) });
      live('browser.filters', { done: true, updated: r.updated, failed: r.failed });
      return r;
    },
    adblockRemove() { return adblock.remove(); },
    async close() {
      task?.ctrl.abort();
      wakeAll();
      await session.close();
      return { closed: true };
    }
  };
  return api;
}

/** Wraps a command handler so only the person at this computer may run it. */
export function localOnly(type, fn) {
  return async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user' || (d && typeof d === 'object' && d.as)) throw new BrowserError('forbidden', `${type} is for the person at this computer`);
    try {
      return await fn(d && typeof d === 'object' ? d : {}, client, ctx);
    } catch (err) {
      if (err instanceof BrowserError) throw err;
      throw new BrowserError(typeof err?.code === 'string' && /^[a-z][a-z_]{1,40}$/.test(err.code) ? err.code : 'internal', String(err?.hint || err?.message || err));
    }
  };
}

/** The plug-in entry: browserPlugin({ bus, scheduler, server, config: { home } }). */
export default function browserPlugin({ bus, scheduler, server, config = {}, sessionOptions } = {}) {
  if (!config.home) return null;
  const b = createBrowser({ home: config.home, bus, scheduler, sessionOptions });
  const cmd = (type, fn) => server.command(type, localOnly(type, fn), { local: true });
  cmd('browser.status', () => b.status());
  cmd('browser.view', () => b.view());
  cmd('browser.start', (d) => b.start(d));
  cmd('browser.stop', () => b.stop());
  cmd('browser.pause', () => b.pause());
  cmd('browser.takeover', () => b.takeover());
  cmd('browser.resume', () => b.resume());
  cmd('browser.open', (d) => b.open(d));
  cmd('browser.input', (d) => b.input(d));
  cmd('browser.tab', (d) => b.tab(d));
  cmd('browser.back', () => b.back());
  cmd('browser.confirm', (d) => b.confirm(d));
  cmd('browser.settings', (d) => b.settings(d));
  cmd('browser.install', (d) => b.install(d));
  cmd('browser.close', () => b.close());
  cmd('browser.snapshot', () => b.snapshot());
  cmd('browser.act', (d) => b.act(d));
  cmd('browser.adblock', (d) => b.adblockStatus(d));
  cmd('browser.adblock.update', (d) => b.adblockUpdate(d));
  cmd('browser.adblock.remove', () => b.adblockRemove());
  return b;
}
