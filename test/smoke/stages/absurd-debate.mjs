// Smoke stage "absurd-debate": the expert debate in the packaged app, with the tiny real chat model. The effort
// picker sets the size: "fast" asks for 2 experts and 1 round (started, checked, stopped), "think" for 3 experts and
// 2 rounds, which runs to the end. The stage checks the visible rounds (every expert speaks once per round, in
// order, round 2 after round 1, live debate.turn frames as they happen) and the judge: the winner is one of the
// experts, with a reason and a final answer.
import fs from 'node:fs';
import path from 'node:path';
import { tools, sleep } from '../lib/stage.mjs';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-debate');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const frames = [];
  const off = client.on((type, data) => { if (String(type).startsWith('debate.')) frames.push({ type, id: data.id, round: data.round, role: data.role }); });
  try {
    const fast = await cmd('debate.start', { question: 'Is it better to study in the morning or at night?', effort: 'fast', lang: 'en' });
    if (fast.experts !== 2 || fast.rounds !== 1) fail(`effort fast gave ${fast.experts} experts and ${fast.rounds} rounds`, { ...detail, fast });
    await cmd('debate.stop', { id: fast.id });
    await cmd('debate.remove', { id: fast.id }).catch(() => {});

    const r = await cmd('debate.start', { question: 'Should a small town build a bike lane or more parking?', effort: 'think', lang: 'en' });
    if (r.refused) fail('the question was refused', { ...detail, r });
    if (r.experts !== 3 || r.rounds !== 2) fail(`effort think gave ${r.experts} experts and ${r.rounds} rounds`, { ...detail, r });
    const t0 = Date.now();
    let d;
    for (;;) {
      d = (await cmd('debate.get', { id: r.id })).debate;
      if (!d.running && ['done', 'failed', 'stopped'].includes(d.state)) break;
      if (Date.now() - t0 > 30 * 60 * 1000) fail('the debate did not end in 30 minutes', detail);
      await sleep(3000);
    }
    detail.ms = Date.now() - t0;
    fs.writeFileSync(path.join(dir, 'debate.json'), JSON.stringify(d, null, 2));
    if (d.state !== 'done') fail(`the debate ended as ${d.state}: ${d.error || ''}`, detail);
    const names = d.roles.map((x) => x.name);
    detail.roles = names;
    if (names.length !== 3 || new Set(names).size !== 3) fail('the debate does not have 3 different experts', detail);
    const want = [1, 2].flatMap((round) => names.map((role) => `${round}:${role}`));
    const got = d.turns.map((x) => `${x.round}:${x.role}`);
    if (got.join('|') !== want.join('|')) fail('the turns are not every expert once per round, in order', { ...detail, got, want });
    for (const x of d.turns) if (String(x.text || '').trim().length < 5) fail('an expert said nothing', { ...detail, turn: x });
    const liveTurns = frames.filter((f) => f.type === 'debate.turn' && f.id === r.id).length;
    detail.liveTurns = liveTurns;
    if (liveTurns !== 6) fail(`${liveTurns} live turn frames, not 6`, detail);
    const v = d.verdict || {};
    detail.winner = v.winner;
    if (!names.includes(v.winner)) fail('the judge picked someone who is not an expert', detail);
    if (String(v.why || '').trim().length < 10 || String(v.answer || '').trim().length < 10) fail('the judge gave no reason or no final answer', { ...detail, v });
  } finally { off?.(); }
  log(`absurd-debate: 3 experts x 2 rounds in ${Math.round(detail.ms / 1000)} s, winner ${detail.winner}`);
  return { ok: true, detail };
}
