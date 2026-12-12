// Smoke stage "tuner": the speed test of this computer in the packaged app, with the tiny GGUF the CI passes
// (--gguf, loaded through HIVEDESK_MODEL_PATH / --model).
//   1. The model gets ready; any profile a cached home kept from an earlier run is forgotten.
//   2. Cancel: a speed test starts, is cancelled during its first tries, nothing is saved, and the model is
//      loaded again and answers.
//   3. A short speed test (40 s budget) runs to the end: a profile is saved with a measured speed above zero,
//      the run stays near its budget, and the model is loaded again with that profile (brain.status reports it).
//   4. The next chat answer comes from the model loaded with the profile (the reported config is the saved one).
//   5. The profile is forgotten again, so the next CI run starts from the defaults.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUDGET_MS = 40_000;

export default async function stage(ctx) {
  const { client, log } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const cmd = (type, data = {}, ms = 60_000) => client.command(type, data, { timeoutMs: ms });
  const detail = {};

  /** Polls until the chat model answers (or the engine says it will not). */
  async function ready(label, ms = 15 * 60_000) {
    const t0 = Date.now();
    let last = '';
    while (Date.now() - t0 < ms) {
      let s = null;
      try { s = await client.getJson('/api/assist/status'); } catch (err) { log(`${label}: status failed: ${err.message}`); }
      if (s?.ready) return { ...s, waitedMs: Date.now() - t0 };
      const line = `${s?.state || '?'} ${s?.model || ''}`;
      if (line !== last) { log(`${label}: ${line}`); last = line; }
      if (s && (s.state === 'needs_download' || s.state === 'none') && Date.now() - t0 > 30_000) return null;
      if (s?.state === 'error' && Date.now() - t0 > 60_000) fail(`${label}: the model did not start`, s);
      await sleep(1000);
    }
    fail(`${label}: the model was not ready after ${Math.round(ms / 1000)} s`);
  }

  /** Polls models.tune.status until test(status) is true. */
  async function until(test, ms, label) {
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < ms) {
      s = await cmd('models.tune.status', {}, 30_000);
      if (test(s)) return s;
      await sleep(250);
    }
    fail(`${label}: nothing after ${Math.round(ms / 1000)} s`, s);
  }

  /* ---------- 1. the model, a clean start ---------- */
  const first = await ready('model');
  if (!first) return { skipped: true, detail: { reason: 'no chat model was given to the engine (run with --gguf)' } };
  detail.model = first.model;
  await cmd('models.tune.forget');
  const s0 = await cmd('models.tune.status');
  if (!s0.model) fail('models.tune.status names no model while one is loaded', s0);
  if (s0.profile) fail('the profile was not forgotten', s0.profile);
  detail.disk = s0.disk;
  log(`model ${s0.model}, disk ${s0.disk}`);

  /* ---------- 2. cancel ---------- */
  const c0 = Date.now();
  const startC = await cmd('models.tune.run', { budgetMs: 60_000 });
  if (!startC?.started) fail('models.tune.run did not start', startC);
  await until((s) => s.running && (s.progress?.phase === 'try' || s.progress?.phase === 'result'), 120_000, 'cancel: first try');
  const cancelled = await cmd('models.tune.cancel');
  if (!cancelled?.cancelled) fail('models.tune.cancel did not stop the running test', cancelled);
  const afterCancel = await until((s) => !s.running, 180_000, 'cancel: the test to stop');
  if (afterCancel.last?.error !== 'cancelled') fail('the cancelled test did not end as cancelled', afterCancel.last);
  if (afterCancel.profile) fail('a cancelled test saved a profile', afterCancel.profile);
  const backAfterCancel = await ready('after cancel', 180_000);
  if (!backAfterCancel) fail('the model did not come back after the cancel');
  detail.cancel = { ms: Date.now() - c0, message: afterCancel.last?.message || null };
  log(`cancel: stopped and the model is back in ${((Date.now() - c0) / 1000).toFixed(1)} s`);

  /* ---------- 3. a short speed test ---------- */
  const t0 = Date.now();
  const run = await cmd('models.tune.run', { budgetMs: BUDGET_MS });
  if (!run?.started || run.budgetMs !== BUDGET_MS) fail('models.tune.run did not start with the budget asked', run);
  const end = await until((s) => !s.running, BUDGET_MS + 240_000, 'speed test: the end');
  const ms = Date.now() - t0;
  const prof = end.profile;
  if (!prof || !(prof.tps > 0)) fail('the speed test saved no profile with a measured speed', { last: end.last, profile: prof });
  if (!prof.best || typeof prof.best !== 'object') fail('the profile has no configuration', prof);
  if (!(prof.words > 0)) fail('the profile has no words per second for the plain sentence', prof);
  const tries = (prof.tried || []).length;
  if (tries < 1) fail('the profile lists no tries', prof);
  // The tries stop at the budget; loading the model back and the last try in flight may add a little.
  if (ms > BUDGET_MS + 120_000) fail(`the speed test took ${Math.round(ms / 1000)} s with a ${BUDGET_MS / 1000} s budget`, { ms });
  detail.test = { ms, tps: prof.tps, baseTps: prof.baseTps ?? null, words: prof.words, best: prof.best, tries, errors: (prof.tried || []).filter((x) => x.error).map((x) => x.error).slice(0, 4) };
  log(`speed test: ${prof.tps} tokens/s (default ${prof.baseTps}), about ${prof.words} words/s, best ${JSON.stringify(prof.best)}, ${tries} tries in ${(ms / 1000).toFixed(1)} s`);

  /* ---------- 4. the next chat uses the profile ---------- */
  const back = await ready('after the test', 180_000);
  if (!back) fail('the model did not come back after the speed test');
  const st = await client.getJson('/api/state');
  const tuned = st.brain?.tuned;
  if (!tuned) fail('the model was loaded again without the saved profile (brain.status has no tuned config)', st.brain);
  if (JSON.stringify(tuned.best) !== JSON.stringify(prof.best) || tuned.tps !== prof.tps) fail('the loaded config is not the saved profile', { loaded: tuned, saved: prof.best });
  const r = await client.request('POST', '/api/assist/ask', { text: 'In one short sentence: what is the capital of France?', lang: 'en', effort: 'fast' }, { timeoutMs: 300_000 });
  let answer = null;
  try { answer = JSON.parse(r.body.toString('utf8')); } catch { fail(`assist/ask answered HTTP ${r.status} without JSON`); }
  if (r.status !== 200 || !String(answer?.text || '').trim()) fail('the chat after the speed test gave no answer', { status: r.status, error: answer?.error });
  const after = (await client.getJson('/api/state')).brain?.tuned;
  if (!after || JSON.stringify(after.best) !== JSON.stringify(prof.best)) fail('the chat ran with another config than the saved profile', { after, saved: prof.best });
  detail.chat = { text: String(answer.text).slice(0, 160), tps: answer.stats?.tps ?? null, ttftMs: answer.stats?.ttftMs ?? null, config: after.best, detail: st.brain?.detail || null };
  log(`chat with the profile ${JSON.stringify(after.best)}: ${detail.chat.tps ?? '?'} tokens/s | ${detail.chat.text}`);

  /* ---------- 5. clean up ---------- */
  await cmd('models.tune.forget');
  return { ok: true, detail };
}
