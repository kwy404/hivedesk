// One improvement cycle: practice (verified traces), then per task type the optimization of prompts and
// routing on the held out eval, then LoRA training when this PC can, then self-made tools for areas that keep
// failing. Every step goes through the meter (model turns, time, the off switch) and every change through the
// hard limits. A cycle starts on its own only when the person turned the loop on, the PC is idle and plugged
// in, and the daily cap allows; "run now" skips only the idle and power wait.
import fs from 'node:fs';
import path from 'node:path';
import { createMeter, effectiveCaps, LimitError } from './limits.js';
import { practiceRound } from './practice.js';
import { optimizeType } from './optimize.js';

/** A small fixed eval for when there are too few verified traces to hold some out. */
export const TOY_EVAL = Object.freeze([
  { type: 'math', prompt: 'A jacket costs 240 and is 15% off. What do you pay?', check: { kind: 'calc', expr: '240*0.85' } },
  { type: 'math', prompt: 'You save 50 per month for 18 months and then spend 320. How much is left?', check: { kind: 'calc', expr: '50*18-320' } },
  { type: 'math', prompt: '1200 at 2% per month compound interest for 6 months: what is the final amount? Round to 2 decimals.', check: { kind: 'calc', expr: '1200*1.02^6' } },
  { type: 'code', prompt: 'Write a JavaScript function last(arr) that returns the last item of arr, or null when arr is empty. Reply with one js code block.', check: { kind: 'code', fn: 'last', tests: [[[[1, 2, 3]], 3], [[[]], null], [[['a']], 'a']] } },
  { type: 'code', prompt: 'Write a JavaScript function capitalize(s) that makes the first letter of s upper case. Reply with one js code block.', check: { kind: 'code', fn: 'capitalize', tests: [[['casa'], 'Casa'], [[''], ''], [['A'], 'A']] } }
]);

/** Splits traces into practice examples and a held out eval (every 4th trace). */
export function splitTraces(traces) {
  const train = [];
  const held = [];
  traces.forEach((t, i) => ((i % 4 === 3 && t.check) ? held : train).push(t));
  return { train, held: held.map((t) => ({ type: t.type, prompt: t.prompt, check: t.check })) };
}

/** Appends traces to <dir>/traces.jsonl and reads the last ones back. */
export function traceFile(dir) {
  const file = path.join(dir, 'traces.jsonl');
  return {
    add(list) { if (!list.length) return; fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(file, list.map((t) => JSON.stringify({ at: Date.now(), ...t })).join('\n') + '\n'); },
    read(max = 400) {
      try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-max).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
    }
  };
}

/**
 * Whether a cycle may start on its own now.
 * @param {{ settings: any, power: { plugged: boolean|null, idle: number|null } | null, cyclesToday: number, caps: any }} o
 * @returns {{ ok: boolean, why: string | null }}
 */
export function mayStart(o) {
  if (!o.settings.enabled) return { ok: false, why: 'off' };
  if (o.cyclesToday >= o.caps.cyclesPerDay) return { ok: false, why: 'daily_cap' };
  if (o.settings.needPlugged !== false && o.power && o.power.plugged === false) return { ok: false, why: 'unplugged' };
  if (o.power && o.power.idle != null && o.power.idle < (o.settings.idleMinutes || 10) * 60) return { ok: false, why: 'in_use' };
  return { ok: true, why: null };
}

/**
 * Runs one cycle.
 * @param {{ store: any, turn: Function, runJs?: Function, traces: ReturnType<typeof traceFile>, evalItems?: any[], areas?: string[], samples?: string[],
 *   train?: () => Promise<any>, tools?: any, signal?: AbortSignal, now?: () => number, onStep?: (s: object) => void, practice?: number, types?: string[] }} o
 */
export async function runCycle(o) {
  const settings = o.store.settings;
  const caps = effectiveCaps(settings.caps);
  const meter = createMeter({ caps, enabled: () => o.store.settings.enabled === true, now: o.now, signal: o.signal });
  const step = (s) => { try { o.onStep?.(s); } catch { /* the UI is optional */ } };
  // the scheduler turn, counted
  const turn = (req) => { meter.check(); return o.turn(req); };
  const report = { started: Date.now(), practice: null, types: [], train: null, tools: [], stoppedBy: null };
  try {
    meter.check();
    step({ phase: 'practice' });
    const pr = await practiceRound({ turn, runJs: o.runJs, areas: o.areas?.length ? o.areas : (settings.areas?.length ? settings.areas : ['math', 'code']), samples: o.samples, count: Math.min(caps.practicePerCycle, o.practice ?? 6), meter, signal: o.signal, seed: o.seed });
    o.traces.add(pr.kept);
    o.store.addTraces(pr.kept.length);
    report.practice = { tasks: pr.tasks, kept: pr.kept.length, failed: pr.failed.length };
    o.store.event({ type: 'practice', tasks: pr.tasks, kept: pr.kept.length, failed: pr.failed.slice(0, 6) });
    const all = o.traces.read();
    const { train, held } = splitTraces(all);
    const items = (o.evalItems && o.evalItems.length ? o.evalItems : held.length >= 4 ? held : TOY_EVAL).slice(0, 10);
    for (const type of o.types || [...new Set(items.map((i) => i.type))]) {
      step({ phase: 'optimize', type });
      report.types.push(await optimizeType({ type, store: o.store, items, turn, runJs: o.runJs, traces: train, meter, signal: o.signal, max: o.maxCandidates ?? 4 }));
    }
    if (o.train) {
      step({ phase: 'train' });
      report.train = await o.train({ traces: train, meter });
      o.store.event({ type: 'train', ...report.train });
    }
    // an area with three or more failed practice answers gets a tool proposal (it waits for the person)
    if (o.tools) {
      const byArea = new Map();
      for (const f of pr.failed) byArea.set(f.area, [...(byArea.get(f.area) || []), f.why]);
      for (const [area, why] of byArea) {
        if (why.length < 3) continue;
        step({ phase: 'tool', area });
        try { const t = await o.tools.propose({ turn, area, failures: why, meter, signal: o.signal }); report.tools.push({ id: t.id, name: t.name, status: t.status }); o.store.event({ type: 'tool', id: t.id, name: t.name, status: t.status, why: t.test?.why || null }); } catch (err) {
          if (err instanceof LimitError && err.code !== 'hard_limit') throw err;
          o.store.event({ type: 'tool_refused', area, why: String(err.message).slice(0, 200) });
        }
      }
    }
  } catch (err) {
    if (!(err instanceof LimitError)) throw err;
    report.stoppedBy = err.code === 'off' ? 'off' : 'cap';
    o.store.event({ type: 'stopped', why: err.message });
  } finally {
    const used = meter.used();
    report.used = used;
    o.store.cycle({ turns: used.turns, ms: used.ms, kept: report.practice?.kept || 0, promoted: report.types.filter((t) => t.promoted).length, stoppedBy: report.stoppedBy });
    step({ phase: 'done' });
  }
  return report;
}
