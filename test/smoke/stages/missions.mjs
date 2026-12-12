// Smoke stage "missions": a tiny Matrix mission (autonomous mode, src/matrix) run to the end by the packaged app
// with the model CI loads. Not only the window: the mission itself.
//   1. matrix.start with a small goal answers at once with the mission in planning;
//   2. progress comes as live frames: matrix.mission summaries whose steps move from pending to running to done,
//      and matrix.log entries (plan, start of a step, done of a step) in order;
//   3. while a step runs, matrix.pause stops the clock (elapsedMs does not grow while paused) and matrix.resume
//      goes on;
//   4. the mission ends (matrix.ended) as done, with every step done or a partial result said so, model turns
//      counted in its resources, and a result: the summary text, and each file it made readable through
//      matrix.file and GET /api/matrix/file;
//   5. matrix.remove takes it off the list.
import { tools, collect, waitUntil, sleep } from '../lib/stage.mjs';

const GOAL = 'Escreva uma lista curta com três dicas para dormir melhor e salve o texto no arquivo dicas.md.';
const MINUTES = 25;

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  const ws = await ctx.client.connect();
  let id = null;
  const frames = collect(ctx.client, (type, d) => (/^matrix\.(mission|log|ended)$/.test(type) && (!id || d.id === id) ? { type, d, at: Date.now() } : null));
  try {
    const st = await cmd('matrix.start', { goal: GOAL });
    id = st.mission?.id;
    if (!id) fail('matrix.start gave no mission', st);
    detail.start = { id, state: st.mission.state };
    if (!['planning', 'running'].includes(st.mission.state)) fail(`a new mission is ${st.mission.state}`, st.mission);

    /* pause and resume while a step runs */
    const running = await waitUntil(async () => {
      const m = (await cmd('matrix.get', { id })).mission;
      if (['done', 'failed', 'cancelled'].includes(m.state)) return { ended: m };
      return m.steps.some((s) => s.state === 'running') ? { m } : null;
    }, 10 * 60 * 1000, 500);
    if (!running) fail('no step of the mission started within 10 minutes', { frames: frames.list.slice(-10).map((f) => f.type) });
    if (running.m) {
      const p = await cmd('matrix.pause', { id });
      if (p.mission.state !== 'paused') fail(`after matrix.pause the mission is ${p.mission.state}`);
      const e1 = (await cmd('matrix.get', { id })).mission.elapsedMs;
      await sleep(2500);
      const e2 = (await cmd('matrix.get', { id })).mission.elapsedMs;
      const r = await cmd('matrix.resume', { id });
      detail.pause = { elapsedWhilePaused: e2 - e1, afterResume: r.mission.state };
      if (e2 - e1 > 300) fail(`the mission clock ran ${e2 - e1} ms while paused`, detail.pause);
      if (r.mission.state !== 'running') fail(`after matrix.resume the mission is ${r.mission.state}`, detail.pause);
    } else detail.pause = 'not checked: the mission ended before a step was seen running';

    /* the end */
    const ended = await ctx.client.waitFor({
      label: 'matrix.ended', ms: MINUTES * 60 * 1000, pollMs: 5000,
      test: (type, d) => (type === 'matrix.ended' && d.id === id ? d : null),
      poll: async () => { const m = (await cmd('matrix.get', { id })).mission; return ['done', 'failed', 'cancelled'].includes(m.state) ? { id, state: m.state } : null; }
    });
    const m = (await cmd('matrix.get', { id })).mission;
    const logs = m.logs || [];
    detail.end = {
      state: m.state, partial: m.partial, error: m.error, seconds: Math.round(m.elapsedMs / 1000), fallbackPlan: m.fallbackPlan,
      steps: m.steps.map((s) => `${s.id}:${s.role}:${s.state}`), resources: m.resources, files: m.files.map((f) => `${f.name} (${f.bytes} B)`),
      summary: String(m.summary || '').slice(0, 300), logKinds: [...new Set(logs.map((l) => l.kind))]
    };
    if (ended.state !== 'done' || m.state !== 'done') fail(`the mission ended ${m.state}: ${m.error || ''}`, detail.end);
    if (!m.steps.length) fail('the mission had no steps', detail.end);
    if (!(m.resources?.turns > 0)) fail('the mission counted no model turns', detail.end);

    /* progress frames */
    const missionFrames = frames.list.filter((f) => f.type === 'matrix.mission');
    const logFrames = frames.list.filter((f) => f.type === 'matrix.log').map((f) => f.d.entry?.kind);
    const stepStates = new Set(missionFrames.flatMap((f) => (f.d.steps || []).map((s) => s.state)));
    detail.progress = { websocket: ws, missionFrames: missionFrames.length, logFrames: logFrames.length, stepStatesSeen: [...stepStates], logKinds: [...new Set(logFrames)] };
    if (ws === 'open') {
      if (missionFrames.length < 3) fail(`only ${missionFrames.length} progress frames came during the mission`, detail.progress);
      for (const s of ['running', 'done']) if (!stepStates.has(s)) fail(`no progress frame showed a step ${s}`, detail.progress);
      for (const k of ['plan', 'start', 'done']) if (!logFrames.includes(k)) fail(`no "${k}" log line came live`, detail.progress);
      if (logFrames.indexOf('plan') > logFrames.lastIndexOf('done')) fail('the log came out of order', detail.progress);
    }

    /* the result */
    if (!String(m.summary || '').trim() && !m.files.length) fail('the mission ended with no summary and no file', detail.end);
    for (const f of m.files) {
      const r = await cmd('matrix.file', { id, name: f.name });
      if (!r.tooBig && !String(r.text || '').trim()) fail(`the mission file ${f.name} is empty`, r);
      const http = await ctx.client.getBytes(`/api/matrix/file?id=${encodeURIComponent(id)}&name=${encodeURIComponent(f.name)}`);
      if (http.bytes.length !== f.bytes) fail(`GET /api/matrix/file gave ${http.bytes.length} bytes of ${f.name}, the mission says ${f.bytes}`);
    }
    ctx.log(`mission ${m.state} in ${detail.end.seconds} s: ${m.steps.length} steps, ${m.resources.turns} turns, ${m.files.length} files, ${missionFrames.length} progress frames`);
    return { ok: true, detail };
  } finally {
    frames.off();
    if (id) {
      await cmd('matrix.cancel', { id }).catch(() => {});
      const rm = await cmd('matrix.remove', { id }).catch((err) => ({ error: err.message }));
      detail.removed = rm;
    }
  }
}
