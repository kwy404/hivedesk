#!/usr/bin/env node
// The offline eval: scores a brain on math, reasoning, Portuguese writing and coding through the real chat
// engine (src/chat: effort plan, reasoning, test-time compute), per effort level, and the sloppy prompt set
// through the request clean up and brief (src/learn/brief.js).
//   node eval/run.mjs                                   simulated model, efforts fast,balanced,think,max
//   node eval/run.mjs --brain gguf:/models/qwen3-1.7b.gguf --efforts fast,think
//   node eval/run.mjs --brain openai:http://127.0.0.1:11434/v1#qwen3:4b --sets math,coding
//   options: --sets math,reasoning,writing-pt,coding,sloppy  --efforts auto,fast,balanced,think,max
//            --limit <n items per set>  --tps <tokens per second for the time estimate, default 15>
//            --out <file.json>  --quiet
// "simulated" is a scripted noisy model (eval/simulated.mjs): its numbers show what the strategies do with a
// model of known accuracy, never how good a real model is. "fake" answers "ok" (checks the runner only).
import fs from 'node:fs';
import { EventBus } from '../src/bus.js';
import { Scheduler } from '../src/crew/scheduler.js';
import { createChat } from '../src/chat/index.js';
import { normalizePrompt, expandRequest } from '../src/learn/brief.js';
import { runSandboxed } from '../src/assist/sandbox.js';
import { SETS, loadSet, scoreItem, scoreSloppy, briefFields } from './score.mjs';
import { createSimulatedBrain } from './simulated.mjs';

const MODEL_SETS = ['math', 'reasoning', 'writing-pt', 'coding'];

/** Parses argv into options. */
export function parseArgs(argv) {
  const get = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
  return {
    brain: get('brain', 'simulated'),
    sets: get('sets', SETS.join(',')).split(',').map((s) => s.trim()).filter((s) => SETS.includes(s)),
    efforts: get('efforts', 'fast,balanced,think,max').split(',').map((s) => s.trim()).filter(Boolean),
    limit: Number(get('limit', 0)) || 0,
    tps: Number(get('tps', 15)) || 15,
    ctx: Number(get('ctx', 8192)) || 8192,
    out: get('out', ''),
    quiet: argv.includes('--quiet')
  };
}

const round = (x, n = 3) => Math.round(x * 10 ** n) / 10 ** n;
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/**
 * Runs the eval. `brain` may be passed directly (tests); else it is opened from opts.brain.
 * @param {ReturnType<typeof parseArgs> & { brainObj?: any, runJs?: Function, log?: (s: string) => void }} opts
 */
export async function runEval(opts) {
  const log = opts.log || (() => {});
  const sets = {};
  for (const s of opts.sets) {
    const data = loadSet(s);
    sets[s] = opts.limit ? data.items.slice(0, opts.limit) : data.items;
  }
  const all = MODEL_SETS.filter((s) => sets[s]).flatMap((s) => sets[s].map((item) => ({ set: s, item })));
  let brain = opts.brainObj;
  if (!brain) {
    if (opts.brain === 'simulated') brain = createSimulatedBrain({ items: all });
    else brain = await (await import('./brains.mjs')).openBrain(opts.brain);
  }
  // Counts model passes and generated tokens of every turn (the answer, judges, critiques, plans).
  const meter = { calls: 0, tokens: 0 };
  const chatFn = brain.chat.bind(brain);
  brain.chat = async (m, o) => {
    meter.calls++;
    const r = await chatFn(m, o);
    meter.tokens += Number(r?.completionTokens) || Math.round(String(r?.text || '').length / 4);
    return r;
  };
  const runJs = opts.runJs || ((code) => runSandboxed(code, { timeoutMs: 3000 }));
  const bus = new EventBus();
  const scheduler = new Scheduler(bus);
  scheduler.addBrain(brain);
  const chat = createChat({ bus, scheduler, ctxSize: () => opts.ctx, runJs, models: () => ({ small: true, large: true, thinking: true }) });
  const report = { brain: opts.brain, model: brain.info?.()?.model || null, date: new Date().toISOString(), tps: opts.tps, efforts: {}, sloppy: null };

  for (const effort of MODEL_SETS.some((s) => sets[s]) ? opts.efforts : []) {
    const per = {};
    for (const s of MODEL_SETS.filter((x) => sets[x])) {
      const rows = [];
      for (const item of sets[s]) {
        const before = meter.calls;
        const tokBefore = meter.tokens;
        const t0 = Date.now();
        let r;
        try {
          r = await chat.send({ reqId: `${effort}-${item.id}`, convId: `eval-${effort}-${item.id}`, effort, lang: /[ãçõé]|\b(qual|quanto|escreva|resolva|calcule|faca|um|uma)\b/i.test(item.q) ? 'pt-BR' : 'en', messages: [{ role: 'user', content: item.q }] });
        } catch (err) { r = { text: '', error: err.message }; }
        const ms = Date.now() - t0;
        const calls = meter.calls - before;
        const sc = await scoreItem(s, item, r.text || '', { runJs });
        const outTokens = meter.tokens - tokBefore;
        rows.push({ id: item.id, score: round(sc.score), calls, strategy: r.ttc?.strategy || 'none', ms, estSeconds: round(outTokens / opts.tps, 1), ...(r.error ? { error: r.error } : {}) });
        log(`${effort.padEnd(8)} ${s.padEnd(10)} ${item.id} score=${round(sc.score, 2)} calls=${calls} ${r.ttc?.strategy || ''}`);
      }
      per[s] = {
        score: round(mean(rows.map((x) => x.score))), calls: round(mean(rows.map((x) => x.calls)), 2),
        estSeconds: round(mean(rows.map((x) => x.estSeconds)), 1), ms: Math.round(mean(rows.map((x) => x.ms))), items: rows
      };
    }
    const scores = Object.values(per).map((p) => p.score);
    report.efforts[effort] = { overall: round(mean(scores)), calls: round(mean(Object.values(per).map((p) => p.calls)), 2), sets: per };
  }

  if (sets.sloppy) report.sloppy = await runSloppy(sets.sloppy, opts.brain === 'simulated' || opts.brain === 'fake' ? null : (m, o) => scheduler.turn({ workerId: 'assistant', messages: m, options: o }), log);
  await brain.close?.();
  return report;
}

/**
 * Sloppy prompts: the raw text (before), the deterministic clean up, and with a real model the brief.
 * @param {any[]} items
 * @param {((messages: any[], o: object) => Promise<{ text: string }>)|null} turn
 */
export async function runSloppy(items, turn, log = () => {}) {
  const rows = [];
  for (const item of items) {
    const raw = scoreSloppy(item.prompt, item).score;
    const norm = normalizePrompt(item.prompt);
    const clean = scoreSloppy(norm.text, item);
    const row = { id: item.id, mode: item.mode, raw: round(raw), cleaned: round(clean.score), missing: clean.missing };
    if (turn) {
      try {
        const ex = await expandRequest({ turn, text: item.prompt, mode: item.mode, lang: 'pt-BR', force: true });
        const text = [ex.normalized, ex.brief ? JSON.stringify(ex.brief) : '', ex.question || ''].join('\n');
        row.brief = round(scoreSloppy(text, item).score);
        row.fields = briefFields(ex.brief);
        row.asked = !!ex.question;
      } catch (err) { row.error = err.message; }
    }
    rows.push(row);
    log(`sloppy ${item.id} raw=${row.raw} cleaned=${row.cleaned}${row.brief !== undefined ? ` brief=${row.brief}` : ''}`);
  }
  const withBrief = rows.filter((r) => r.brief !== undefined);
  return {
    raw: round(mean(rows.map((r) => r.raw))), cleaned: round(mean(rows.map((r) => r.cleaned))),
    ...(withBrief.length ? {
      brief: round(mean(withBrief.map((r) => r.brief))),
      fieldsFilled: round(mean(withBrief.map((r) => r.fields?.filled || 0)), 2),
      questions: withBrief.filter((r) => r.asked).length
    } : {}),
    items: rows
  };
}

/** The summary table printed at the end. */
export function summaryTable(report) {
  const lines = [];
  const efforts = Object.keys(report.efforts);
  if (efforts.length) {
    const sets = Object.keys(report.efforts[efforts[0]].sets);
    lines.push(['effort', ...sets, 'overall', 'passes', 'est. s'].join('\t'));
    for (const e of efforts) {
      const r = report.efforts[e];
      lines.push([e, ...sets.map((s) => r.sets[s].score.toFixed(2)), r.overall.toFixed(2), r.calls.toFixed(1), round(mean(sets.map((s) => r.sets[s].estSeconds)), 1)].join('\t'));
    }
  }
  if (report.sloppy) {
    const s = report.sloppy;
    lines.push(`sloppy prompts: raw ${s.raw.toFixed(2)}, cleaned ${s.cleaned.toFixed(2)}${s.brief !== undefined ? `, brief ${s.brief.toFixed(2)} (fields ${s.fieldsFilled}/6, questions ${s.questions})` : ' (brief needs a real brain)'}`);
  }
  return lines.join('\n');
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const report = await runEval({ ...opts, log: opts.quiet ? undefined : (s) => console.log(s) });
  console.log(`\n${summaryTable(report)}`);
  if (opts.out) fs.writeFileSync(opts.out, `${JSON.stringify(report, null, 1)}\n`);
}
