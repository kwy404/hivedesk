// The self-improvement plug-in ("Evolucao"): loaded by src/index.js after learn and the chat.
//
// Commands (the person at this computer only):
//   evolve.status    {}                          the dashboard: settings, versions, score points, events, cycles,
//                                                tools, repairs, LoRA state, the hard limits, whether it can start now
//   evolve.settings  { enabled?, idleMinutes?, needPlugged?, caps?, areas? }
//   evolve.run       {}                          one cycle now (the loop must be on; skips only the idle wait)
//   evolve.stop      {}                          stops a running cycle (the off switch also does)
//   evolve.rollback  { id? }                     back to a version (the previous one by default)
//   evolve.tool.approve { id } / evolve.tool.reject { id }
//   evolve.repair.scan {}                        groups of the app's own errors
//   evolve.repair.propose { key }                a patch proposal with a test, as a diff (never applied)
// Live frames: evolve.step { phase, type?, area? }, evolve.changed {}.
import path from 'node:path';
import { createEvolveStore } from './store.js';
import { runCycle, traceFile, mayStart } from './cycle.js';
import { effectiveCaps, HARD_CAPS, TUNABLE, NETWORK_ALLOWED } from './limits.js';
import { withEvolve } from './setup.js';
import { createToolShop } from './tools.js';
import { readErrors, groupErrors, proposeRepair, listRepairs } from './repair.js';
import { trainStep } from './train.js';

export class EvolveError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const TICK_MS = 5 * 60_000;

/**
 * The engine side (unit tested without a server).
 * @param {{ home: string, scheduler: { turn: Function }, bus?: any, runJs?: Function, power?: () => Promise<any>, learn?: any, hardware?: () => Promise<any>, modelInfo?: () => any, now?: () => number, timer?: boolean, wrap?: boolean }} o
 */
export function createEvolve(o) {
  const dir = path.join(o.home, 'evolve');
  const store = createEvolveStore({ file: path.join(dir, 'state.json'), now: o.now });
  const traces = traceFile(dir);
  const runJs = o.runJs || (async () => ({ ok: false, error: 'no sandbox' }));
  const tools = createToolShop({ file: path.join(dir, 'tools.json'), runJs, now: o.now });
  const repairsDir = path.join(dir, 'repairs');
  const live = (type, data) => { try { o.bus?.live?.(type, data); } catch { /* no window */ } };
  let running = null;
  let lastGate = { ok: false, why: 'off' };
  // the chat's answer turns use the active version (a rollback to v0 removes every change)
  const unwrap = o.wrap === false ? () => {} : withEvolve(o.scheduler, { active: () => store.active(), enabled: () => true });

  async function gate() {
    let power = null;
    try { power = o.power ? await o.power() : null; } catch { power = null; }
    lastGate = mayStart({ settings: store.settings, power, cyclesToday: store.cyclesToday(), caps: effectiveCaps(store.settings.caps) });
    return lastGate;
  }

  async function train({ traces: list, meter }) {
    const adapters = o.learn?.adapters;
    if (!adapters) return { state: 'unavailable' };
    let hardware = null;
    try { hardware = o.hardware ? await o.hardware() : null; } catch { hardware = null; }
    const liked = (() => { try { return o.learn.feedback?.approved?.() || []; } catch { return []; } })();
    const info = o.modelInfo ? o.modelInfo() : null;
    return trainStep({ home: o.home, traces: list, liked, hardware, model: info, adapters, meter });
  }

  async function run({ auto = false } = {}) {
    if (running) throw new EvolveError('conflict', 'a cycle is already running');
    if (!store.settings.enabled) throw new EvolveError('off', 'turn the self-improvement on first');
    if (store.cyclesToday() >= effectiveCaps(store.settings.caps).cyclesPerDay) throw new EvolveError('cap', 'the daily limit of cycles is reached');
    const ctrl = new AbortController();
    running = ctrl;
    live('evolve.step', { phase: 'start', auto });
    try {
      const samples = (() => { try { return (o.learn?.feedback?.approved?.() || []).slice(-6).map((e) => e.prompt); } catch { return []; } })();
      return await runCycle({ store, turn: (req) => o.scheduler.turn(req), runJs, traces, samples, tools, train, signal: ctrl.signal, onStep: (s) => live('evolve.step', s) });
    } finally {
      running = null;
      live('evolve.changed', {});
    }
  }

  let timer = null;
  if (o.timer !== false) {
    timer = setInterval(async () => {
      if (running || !store.settings.enabled) return;
      if ((await gate()).ok) run({ auto: true }).catch(() => {});
    }, TICK_MS);
    timer.unref?.();
  }

  return {
    store, tools, traces,
    async status() {
      await gate();
      return {
        ...store.dashboard(),
        running: !!running, gate: lastGate,
        limits: { caps: effectiveCaps(store.settings.caps), hard: HARD_CAPS, tunable: Object.keys(TUNABLE), network: NETWORK_ALLOWED },
        tools: tools.list().map(({ code, ...t }) => ({ ...t, lines: String(code || '').split('\n').length, code: String(code || '').slice(0, 4000) })),
        repairs: listRepairs(repairsDir).map((r) => ({ ...r, diff: String(r.diff || '').slice(0, 20000), test: String(r.test || '').slice(0, 8000) })),
        adapters: o.learn?.adapters?.list?.() || []
      };
    },
    settings(d = {}) {
      const s = store.setSettings(d);
      // the off switch stops a running cycle at once
      if (s.enabled === false) running?.abort();
      live('evolve.changed', {});
      return s;
    },
    run,
    stop() { const r = !!running; running?.abort(); return { stopped: r }; },
    rollback(d = {}) { const id = store.rollback(d.id || null); live('evolve.changed', {}); return { active: id }; },
    approveTool(d = {}) { const t = tools.approve(String(d.id || '')); store.event({ type: 'tool_approved', id: t.id, name: t.name }); live('evolve.changed', {}); return t; },
    rejectTool(d = {}) { const t = tools.reject(String(d.id || '')); store.event({ type: 'tool_rejected', id: t.id, name: t.name, why: 'the person said no' }); live('evolve.changed', {}); return t; },
    scanErrors() { return { groups: groupErrors(readErrors(o.home)).slice(0, 20).map(({ record, ...g }) => g) }; },
    async proposeRepair(d = {}) {
      const g = groupErrors(readErrors(o.home)).find((x) => x.key === d.key);
      if (!g) throw new EvolveError('not_found', 'that error is no longer in the log');
      const r = await proposeRepair({ group: g, turn: (req) => o.scheduler.turn(req), dir: repairsDir });
      store.event({ type: 'repair', id: r.id, status: r.status, why: r.why || null });
      live('evolve.changed', {});
      return r;
    },
    close() { clearInterval(timer); running?.abort(); unwrap(); }
  };
}

/** Registers the commands. */
export function registerEvolve({ server, engine }) {
  const wrap = (fn) => async (d, _client, ctx) => {
    if (d && typeof d === 'object' && d.as) throw new EvolveError('forbidden', 'only the person at this computer');
    const kind = ctx?.origin?.kind;
    if (kind && kind !== 'user' && kind !== 'system') throw new EvolveError('forbidden', 'only the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      throw new EvolveError(['bad_request', 'not_found', 'conflict', 'forbidden', 'off', 'cap', 'hard_limit'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  };
  server.command('evolve.status', wrap(() => engine.status()));
  server.command('evolve.settings', wrap((d) => engine.settings(d)));
  // a cycle takes minutes: it runs on, the dashboard follows its evolve.step frames
  server.command('evolve.run', wrap(() => { engine.run().catch(() => {}); return { started: true }; }));
  server.command('evolve.stop', wrap(() => engine.stop()));
  server.command('evolve.rollback', wrap((d) => engine.rollback(d)));
  server.command('evolve.tool.approve', wrap((d) => engine.approveTool(d)));
  server.command('evolve.tool.reject', wrap((d) => engine.rejectTool(d)));
  server.command('evolve.repair.scan', wrap(() => engine.scanErrors()));
  server.command('evolve.repair.propose', wrap((d) => engine.proposeRepair(d)));
}

/** The plug-in entry. */
export default function evolvePlugin({ bus, scheduler, server, config = {}, learn = null, runJs = null, brain = null }) {
  if (!config.home || !scheduler) return null;
  const engine = createEvolve({
    home: config.home, scheduler, bus, learn, runJs: runJs || undefined,
    power: async () => (await import('../absurd/power.js')).readPower(),
    hardware: async () => (await import('../brain/hardware.js')).detectHardware({ home: config.home, dir: config.home }),
    modelInfo: () => { const p = brain?.currentPick; const file = brain?.loaded?.file || null; return p ? { id: p.id, paramsB: p.params, path: file } : null; }
  });
  registerEvolve({ server, engine });
  return engine;
}
