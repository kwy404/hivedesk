// Smoke stage "evolve": one self-improvement cycle ("Evolucao", src/evolve) on the tiny real model, in a second
// PACKAGED engine whose home starts from a known state: the loop turned on, practice and turns capped so the
// cycle stays short (2 practice tasks, 18 model turns: the math part of the toy eval completes), and one earlier
// version v1 whose math instruction carries the marker SMOKE-EVOLVE-7 (as if a past cycle had promoted it).
//   1. the active version reaches the chat: a math question's answer turn has the v1 instruction in its system
//      prompt (turn.prompt)
//   2. one cycle runs (evolve.run): practice, then candidates for math scored on the toy eval with tool checks;
//      each candidate ends promoted (it beat the active score by the margin) or rejected with its score and why,
//      score points and the cycle's resources are recorded
//   3. rollback: back to v0 the chat's math turn has no extra instruction; back to v1 it has it again
// Skipped only when the driver has no model (--gguf).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tools, waitUntil } from '../lib/stage.mjs';
import { sideEngine, waitModel } from '../lib/side.mjs';

const MARK = 'SMOKE-EVOLVE-7';
const SEED_INSTRUCTION = `Solve step by step and end with the line "Answer: <number>". (${MARK})`;
const MARGIN = 0.02;

export function seedState(now = Date.now()) {
  const base = { tasks: {}, adapter: null, tools: [] };
  return {
    versions: [
      { id: 'v0', at: now - 86400e3, parent: null, setup: base, change: null, scores: {}, note: 'start' },
      { id: 'v1', at: now - 3600e3, parent: 'v0', setup: { ...base, tasks: { math: { instruction: SEED_INSTRUCTION } } }, change: { kind: 'prompt', taskType: 'math', set: { instruction: SEED_INSTRUCTION } }, scores: { math: { before: 0.3, after: 0.6 } }, note: 'math: 0.3 to 0.6' }
    ],
    active: 'v1', points: [], events: [], cycles: [], traces: 0,
    settings: { enabled: true, idleMinutes: 10, needPlugged: false, caps: { practicePerCycle: 2, turnsPerCycle: 18, cyclesPerDay: 1, cpuMinutesPerCycle: 30 }, areas: ['math'] }
  };
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const log = ctx.log || (() => {});
  if (!ctx.gguf) return { skipped: true, detail: { reason: 'the driver was given no model (--gguf)' } };
  const detail = {};
  const bad = [];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-evolve-'));
  fs.mkdirSync(path.join(home, 'evolve'), { recursive: true });
  fs.writeFileSync(path.join(home, 'evolve', 'state.json'), JSON.stringify(seedState()));
  let side = null;
  try {
    side = await sideEngine(ctx, { name: 'evolve', home, model: ctx.gguf });
    const cmd = (type, data = {}, ms = 120000) => side.client.command(type, data, { timeoutMs: ms });
    const ready = await waitModel(side.client);
    if (!ready) fail('the model of the second engine never became ready');

    /** The system prompt of the chat's answer turn for a math question. */
    const mathPrompt = async (tag) => {
      await cmd('assist.send', { reqId: `smoke-evolve-${tag}-${Date.now()}`, messages: [{ role: 'user', content: 'Quanto e 15% de 80?' }], lang: 'pt-BR', effort: 'fast' }, 600000);
      const turns = (await cmd('turn.recent', {})).turns || [];
      const t = turns.find((x) => x.workerId === 'assistant' && (!x.purpose || x.purpose === 'answer'));
      if (!t) return null;
      const rec = await cmd('turn.prompt', { turnId: t.turnId });
      return (rec.messages || []).filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
    };

    /* ---------- 1. the active version reaches the chat ---------- */
    const p1 = await mathPrompt('v1');
    detail.before = { hasMark: !!p1?.includes(MARK) };
    if (!p1?.includes(MARK)) bad.push('the chat answer turn does not carry the active version\'s math instruction');

    /* ---------- 2. one cycle ---------- */
    const s0 = await cmd('evolve.status');
    detail.start = { active: s0.active, versions: s0.versions.map((v) => v.id), enabled: s0.settings.enabled, caps: s0.limits?.caps };
    const steps = [];
    const off = side.client.on((type, d) => { if (type === 'evolve.step') steps.push(d.phase + (d.type ? `:${d.type}` : '')); });
    const t0 = Date.now();
    try { await cmd('evolve.run'); } catch (err) { if (err.code !== 'conflict') throw err; }
    let never = false;
    const end = await waitUntil(async () => {
      const s = await cmd('evolve.status').catch(() => null);
      if (s && !s.running && !s.cycles.length && Date.now() - t0 > 60_000) { never = true; return s; }
      return s && !s.running && s.cycles.length ? s : null;
    }, 30 * 60_000, 3000);
    if (never) fail('the cycle never started (evolve.run was refused by the engine)', { ...detail, gate: end.gate, events: end.events.slice(-5) });
    off();
    if (!end) fail('the cycle did not end within 30 minutes', { ...detail, steps });
    const cycle = end.cycles.at(-1);
    const decided = end.events.filter((e) => (e.type === 'promoted' || e.type === 'rejected') && e.at >= t0 - 1000);
    const math = decided.filter((e) => e.scores?.math);
    detail.cycle = { seconds: Math.round((Date.now() - t0) / 1000), steps, record: cycle, practice: end.events.find((e) => e.type === 'practice' && e.at >= t0 - 1000) || null, active: end.active, versions: end.versions.map((v) => `${v.id}<-${v.parent}`), points: end.points.filter((p) => p.at >= t0 - 1000) };
    detail.decisions = math.map((e) => ({ type: e.type, change: e.change?.kind, before: e.scores.math.before, after: e.scores.math.after, why: e.why || null, version: e.version || null }));
    if (!steps.includes('practice') || !steps.includes('optimize:math')) bad.push(`the cycle did not go through practice and math optimization (steps ${steps.join(', ')})`);
    if (!detail.cycle.practice) bad.push('no practice record');
    if (!math.length) bad.push('no math candidate was promoted or rejected');
    for (const e of math) {
      const { before, after } = e.scores.math;
      if (![before, after].every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) bad.push(`a decision has scores outside 0..1: ${JSON.stringify(e.scores)}`);
      if (e.type === 'promoted' && !(after > before + MARGIN)) bad.push(`promoted with ${after} against ${before}`);
      if (e.type === 'rejected' && !e.why) bad.push('a rejected candidate has no reason');
    }
    const promoted = math.find((e) => e.type === 'promoted');
    if (promoted && (end.active !== promoted.version || !end.versions.some((v) => v.id === promoted.version && v.parent === 'v1'))) bad.push(`promoted ${promoted.version} is not the active version built on v1 (active ${end.active})`);
    if (!promoted && end.active !== 'v1') bad.push(`nothing was promoted but the active version changed to ${end.active}`);
    if (!detail.cycle.points.some((p) => p.area === 'math')) bad.push('no math score point was recorded');
    if (!cycle || !(cycle.turns > 0)) bad.push('the cycle recorded no model turns');

    /* ---------- 3. rollback ---------- */
    const r0 = await cmd('evolve.rollback', { id: 'v0' });
    const p0 = await mathPrompt('v0');
    const r1 = await cmd('evolve.rollback', { id: 'v1' });
    const p2 = await mathPrompt('v1-again');
    const s1 = await cmd('evolve.status');
    detail.rollback = { toV0: r0.active, v0HasMark: !!p0?.includes(MARK), toV1: r1.active, v1HasMark: !!p2?.includes(MARK), active: s1.active, events: s1.events.filter((e) => e.type === 'rollback').slice(-2) };
    if (r0.active !== 'v0' || p0 == null || p0.includes(MARK)) bad.push('rolling back to v0 did not remove the instruction from the chat');
    if (r1.active !== 'v1' || !p2?.includes(MARK)) bad.push('rolling back to v1 did not bring the instruction back');
    if (s1.active !== 'v1') bad.push(`the dashboard says ${s1.active} is active after the rollback to v1`);

    if (bad.length) fail(`${bad.length} self-improvement checks failed: ${bad.join(' | ')}`, detail);
    log(`cycle in ${detail.cycle.seconds} s: ${math.length} math candidates (${promoted ? `promoted ${promoted.version}` : 'none promoted'}), rollback v0 and v1 restore the chat setup`);
    return { ok: true, detail };
  } finally {
    await side?.cleanup().catch(() => {});
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* temp */ }
  }
}
