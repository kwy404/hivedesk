// Smoke stage "absurd-overnight": the overnight queue in the packaged app, with the tiny real chat model. Two tasks
// are queued (limits set so a CI runner on mains power passes: battery and heat are still read and recorded), the
// queue is started, and the stage checks that both ran in the order of the list (the second started after the first
// ended), each left a non empty result file, and the morning report names both, in order, with what was checked.
import fs from 'node:fs';
import path from 'node:path';
import { tools, sleep } from '../lib/stage.mjs';

const TASKS = ['Write one short sentence about the sun.', 'List three fruits, one per line.'];

export default async function stage(ctx) {
  const { log, out, home } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-overnight');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  detail.power = await cmd('overnight.power', {}).catch((err) => ({ error: err.message }));
  await cmd('overnight.settings', { needPlugged: false, minBattery: 5, maxTempC: 100, allowControl: false, at: null, lang: 'en' });
  const before = await cmd('overnight.list', {});
  for (const t of before.tasks || []) await cmd('overnight.remove', { id: t.id }).catch(() => {});
  const ids = [];
  for (const text of TASKS) {
    const r = await cmd('overnight.add', { text, kind: 'ask' });
    if (r.refused) fail('a plain task was refused', { ...detail, r });
    ids.push(r.task?.id || r.id);
  }
  const started = await cmd('overnight.start', {});
  if (!started.started) fail('the queue did not start', { ...detail, started });
  const t0 = Date.now();
  let v;
  for (;;) {
    v = await cmd('overnight.list', {});
    if (!v.running) break;
    if (Date.now() - t0 > 20 * 60 * 1000) fail('the queue did not finish in 20 minutes', { ...detail, v });
    await sleep(3000);
  }
  detail.ms = Date.now() - t0;
  const rep = await cmd('overnight.report', { runId: started.runId });
  fs.writeFileSync(path.join(dir, 'report.md'), rep.markdown || '');
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(rep, null, 2));
  const res = rep.results || [];
  detail.results = res.map((r) => ({ id: r.id, state: r.state, chars: (r.result || '').length, startedAt: r.startedAt, endedAt: r.endedAt }));
  if (res.length !== 2) fail(`the report has ${res.length} results, not 2`, detail);
  if (res.map((r) => r.text).join('|') !== TASKS.join('|')) fail('the results are not in the order of the list', detail);
  for (const r of res) {
    if (r.state !== 'done') fail(`a task ended as ${r.state}: ${r.error || ''}`, detail);
    if ((r.result || '').trim().length < 3) fail('a task left an empty result', detail);
  }
  if (!(res[1].startedAt >= res[0].endedAt)) fail('the second task started before the first ended', detail);
  const md = rep.markdown || '';
  const i1 = md.indexOf(TASKS[0].slice(0, 30));
  const i2 = md.indexOf(TASKS[1].slice(0, 30));
  if (i1 < 0 || i2 < 0 || i2 < i1) fail('the morning report does not list both tasks in order', detail);
  if (!/Checked before each task/.test(md)) fail('the morning report does not say what was checked', detail);
  const onDisk = path.join(home, 'absurd', 'overnight', started.runId, 'report.md');
  detail.reportFile = fs.existsSync(onDisk);
  if (!detail.reportFile) fail('report.md is not in the app folder', { ...detail, onDisk });
  log(`absurd-overnight: 2 tasks in order in ${Math.round(detail.ms / 1000)} s, report ${md.length} chars`);
  return { ok: true, detail };
}
